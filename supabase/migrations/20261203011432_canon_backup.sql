-- G: one MVCC snapshot for export, and an operator-only empty-target install.
-- Storage files are read/written by the Storage API; SQL only checks metadata.
create function canon_internal.backup_timestamp(value timestamptz)
returns text language sql stable strict set search_path = '' as $$
  select case when value >= '0001-01-01T00:00:00Z'::timestamptz and value < '10000-01-01T00:00:00Z'::timestamptz
    then pg_catalog.to_char(value at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end;
$$;
revoke all on function canon_internal.backup_timestamp(timestamptz) from public, anon, authenticated, service_role;

create function canon_internal.backup_payload(actor uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  result jsonb;
begin
  -- Bound the payload before aggregation; fail rather than export a prefix.
  if (select count(*) from (select 1 from public.canon_seasons where owner_id = actor limit 2001) s) > 2000 or
    (select count(*) from (select 1 from public.canon_episodes where owner_id = actor and trashed_at is null limit 2001) e) > 2000 or
    (select count(*) from (select 1 from public.canon_episode_photos p join public.canon_episodes e
      on (p.episode_id,p.owner_id) = (e.id,e.owner_id) where e.owner_id = actor and e.trashed_at is null and p.state = 'ready' limit 2048) p) > 2047 or
    (select coalesce(sum(pg_catalog.octet_length(name)::bigint),0) from public.canon_seasons where owner_id = actor) +
    (select coalesce(sum(pg_catalog.octet_length(title)::bigint + coalesce(pg_catalog.octet_length(synopsis),0) + coalesce(pg_catalog.octet_length(storyline),0)),0)
      from public.canon_episodes where owner_id = actor and trashed_at is null) > 4194304 then
    raise exception 'Journal exceeds the Canon ZIP v1 limits' using errcode = '22023';
  end if;
  select pg_catalog.jsonb_build_object('journal', pg_catalog.jsonb_build_object('version', 1,
    'seasons', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', s.id, 'name', s.name,
      'created_at', canon_internal.backup_timestamp(s.created_at)) order by s.id) from public.canon_seasons s where s.owner_id = actor), '[]'::jsonb),
    'settings', (select pg_catalog.jsonb_build_object('current_season_id', s.current_season_id)
      from public.canon_journal_settings s where s.owner_id = actor),
    'episodes', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', e.id, 'title', e.title, 'synopsis', e.synopsis,
      'storyline', e.storyline, 'season_id', e.season_id, 'created_at', canon_internal.backup_timestamp(e.created_at), 'rating', e.rating,
      'period_kind', e.period_kind, 'period_start', e.period_start,
      'period_end', e.period_end, 'photos',
      coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', p.id, 'position', p.position,
        'is_cover', p.is_cover, 'created_at', canon_internal.backup_timestamp(p.created_at)) order by p.position)
        from public.canon_episode_photos p where p.episode_id = e.id and p.owner_id = actor and p.state = 'ready'), '[]'::jsonb)) order by e.id), '[]'::jsonb)),
    'revisions', coalesce(pg_catalog.jsonb_object_agg(e.id, e.version), '{}'::jsonb)) into result
    from public.canon_episodes e where e.owner_id = actor and e.trashed_at is null;
  return result;
end;
$$;
revoke all on function canon_internal.backup_payload(uuid) from public, anon, authenticated, service_role;

create function public.canon_backup_snapshot()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not canon_internal.is_journal_owner() then
    raise exception 'Journal owner required' using errcode = '42501';
  end if;
  return canon_internal.backup_payload(auth.uid());
end;
$$;
revoke all on function public.canon_backup_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.canon_backup_snapshot() to authenticated;

-- No migration seeds the opt-in. Only trusted SQL administration may change it.
create table canon_internal.backup_restore_destination (
  singleton boolean primary key default true check (singleton),
  project_ref text not null check (project_ref = 'woiydpfifrkxkgwikxbq'),
  opt_in_id uuid not null unique default gen_random_uuid(),
  owner_id uuid not null
);
create table canon_internal.backup_restore_runs (
  run_id uuid primary key,
  -- Never reuse an owner/prefix, even after recovery. A very late external
  -- request from an old run cannot hit paths belonging to the next run.
  owner_id uuid not null unique,
  destination_opt_in_id uuid not null,
  archive_sha256 text not null check (archive_sha256 ~ '^[0-9a-f]{64}$'),
  manifest_sha256 bytea not null,
  phase text not null check (phase in ('uploading', 'recovering', 'committed', 'recovered'))
);
create unique index canon_backup_one_active_run on canon_internal.backup_restore_runs ((true))
  where phase in ('uploading','recovering');
revoke all on canon_internal.backup_restore_destination, canon_internal.backup_restore_runs from public, anon, authenticated, service_role;

-- The CLI validates and decodes the full ZIP and verifies uploaded bytes.
-- Every decision is serialized on the same private opt-in row, including the
-- transition that irreversibly fences off commit before any Storage deletion.
create function public.canon_backup_restore(action text, operation_id uuid, target_owner uuid, archive_sha256 text, journal jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  expected text[];
  present text[];
  destination canon_internal.backup_restore_destination;
  run canon_internal.backup_restore_runs;
  manifest_hash bytea;
begin
  if action is null or action not in ('preflight','begin','status','commit','recover','recovered','verify') or
     operation_id is null or archive_sha256 is null or archive_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid restore action or receipt' using errcode = '22023';
  end if;
  select * into destination from canon_internal.backup_restore_destination d where singleton for update;
  if not found or destination.owner_id is distinct from target_owner then
    raise exception 'Destination staging opt-in required for this owner' using errcode = '42501';
  end if;
  perform 1 from canon_internal.journal_owner where user_id = target_owner for share;
  if not found then raise exception 'Target journal owner does not match allowlist' using errcode = '22023'; end if;
  if journal is null or (journal->'version') is distinct from '1'::jsonb or pg_catalog.octet_length(journal::text) > 8388608 or
    pg_catalog.jsonb_typeof(journal->'seasons') is distinct from 'array' or pg_catalog.jsonb_typeof(journal->'episodes') is distinct from 'array' or
    coalesce(pg_catalog.jsonb_typeof(journal->'settings'), '') not in ('object','null') then
    raise exception 'Invalid or unsupported restore manifest' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(journal->'seasons') > 2000 or pg_catalog.jsonb_array_length(journal->'episodes') > 2000 then
    raise exception 'Restore manifest exceeds v1 limits' using errcode = '22023';
  end if;

  manifest_hash := pg_catalog.sha256(pg_catalog.convert_to(journal::text, 'UTF8'));
  select * into run from canon_internal.backup_restore_runs r where r.run_id = operation_id;
  if action not in ('preflight','begin') then
    if not found then raise exception 'Restore receipt run was not begun' using errcode = '22023'; end if;
    if run.destination_opt_in_id is distinct from destination.opt_in_id then
      raise exception 'Restore destination opt-in has changed' using errcode = '42501';
    end if;
    if run.owner_id is distinct from target_owner or run.archive_sha256 is distinct from archive_sha256 or
       run.manifest_sha256 is distinct from manifest_hash then
      raise exception 'Restore receipt does not match this run' using errcode = '22023';
    end if;
    if action = 'status' then return pg_catalog.jsonb_build_object('phase', run.phase, 'paths', '[]'::jsonb); end if;
    if (action = 'commit' and run.phase <> 'uploading') or (action = 'verify' and run.phase <> 'committed') or
       (action = 'recover' and run.phase not in ('uploading','recovering','recovered')) or
       (action = 'recovered' and run.phase not in ('recovering','recovered')) then
      raise exception 'Restore action is not allowed in the current phase (%)', run.phase using errcode = '23514';
    end if;
  end if;

  -- All Canon row writers conflict with these locks. The check and inserts
  -- are one transaction. Assets are staged separately with no upsert.
  lock table public.canon_seasons, public.canon_journal_settings, public.canon_episodes, public.canon_episode_photos in share row exclusive mode;
  if action <> 'verify' and (exists (select 1 from public.canon_seasons) or exists (select 1 from public.canon_journal_settings) or
     exists (select 1 from public.canon_episodes) or exists (select 1 from public.canon_episode_photos)) then
    raise exception 'Restore requires an empty journal, including Trash, seasons, settings and photo metadata' using errcode = '23514';
  end if;
  if not exists (select 1 from storage.buckets where id = 'canon-episode-photos' and not public and
    file_size_limit = 5242880 and allowed_mime_types = array['image/webp']) then
    raise exception 'Unexpected Canon backup bucket configuration' using errcode = '23514';
  end if;
  select array(select target_owner::text || '/' || (e->>'id')::uuid::text || '/' || (p->>'id')::uuid::text || '/' || v
    from pg_catalog.jsonb_array_elements(journal->'episodes') e
    cross join lateral pg_catalog.jsonb_array_elements(e->'photos') p
    cross join (values ('display.webp'), ('thumbnail.webp')) variants(v) order by 1 limit 4095) into expected;
  if pg_catalog.cardinality(expected) > 4094 then raise exception 'Restore exceeds the photo limit' using errcode = '22023'; end if;
  select array(select o.name from storage.objects o where o.bucket_id = 'canon-episode-photos' order by o.name limit 4095) into present;
  if action in ('preflight','begin','recovered') then
    if pg_catalog.cardinality(present) <> 0 then raise exception 'Restore requires an empty photo bucket' using errcode = '23514'; end if;
    if action in ('preflight','begin') and (run.run_id is not null or
      exists (select 1 from canon_internal.backup_restore_runs r where r.owner_id = target_owner or r.phase in ('uploading','recovering'))) then
      raise exception 'Restore has an active run or this receipt/owner has already been used' using errcode = '23514';
    end if;
  elsif action = 'recover' then
    if not present <@ expected then raise exception 'Photo bucket contains files outside this fixture' using errcode = '23514'; end if;
  elsif present is distinct from expected then
    raise exception 'Stored photo variants must match the restore manifest exactly' using errcode = '23514';
  end if;

  if action = 'commit' then
    insert into public.canon_seasons (id, owner_id, name, created_at)
      select s.id, target_owner, s.name, s.created_at from pg_catalog.jsonb_to_recordset(journal->'seasons') s(id uuid, name text, created_at timestamptz);
    if journal->'settings' <> 'null'::jsonb then
      insert into public.canon_journal_settings (owner_id, current_season_id) values (target_owner, (journal->'settings'->>'current_season_id')::uuid);
    end if;
    insert into public.canon_episodes (id, owner_id, season_id, title, synopsis, storyline, rating, period_kind, period_start, period_end, created_at)
      select e.id, target_owner, e.season_id, e.title, e.synopsis, e.storyline, e.rating, e.period_kind, e.period_start, e.period_end, e.created_at
      from pg_catalog.jsonb_to_recordset(journal->'episodes') e(id uuid, season_id uuid, title text, synopsis text, storyline text,
        rating numeric, period_kind text, period_start date, period_end date, created_at timestamptz);
    insert into public.canon_episode_photos (id, episode_id, owner_id, position, is_cover, state, created_at)
      select p.id, (e->>'id')::uuid, target_owner, p.position, p.is_cover, 'ready', p.created_at
      from pg_catalog.jsonb_array_elements(journal->'episodes') e
      cross join lateral pg_catalog.jsonb_to_recordset(e->'photos') p(id uuid, position smallint, is_cover boolean, created_at timestamptz);
  end if;
  if action in ('commit','verify') and ((canon_internal.backup_payload(target_owner)->'journal') is distinct from journal or
      exists (select 1 from public.canon_episodes where trashed_at is not null) or
      exists (select 1 from public.canon_episode_photos where state <> 'ready')) then
    raise exception 'Restored journal does not match the manifest' using errcode = '23514';
  end if;
  if action = 'preflight' then
    return pg_catalog.jsonb_build_object('phase', 'available', 'paths', '[]'::jsonb);
  elsif action = 'begin' then
    insert into canon_internal.backup_restore_runs (run_id, owner_id, destination_opt_in_id, archive_sha256, manifest_sha256, phase)
      values (operation_id, target_owner, destination.opt_in_id, archive_sha256, manifest_hash, 'uploading')
      returning phase into run.phase;
  elsif action = 'commit' then
    update canon_internal.backup_restore_runs set phase = 'committed' where run_id = operation_id returning phase into run.phase;
  -- A recovered run can list late objects but never changes phase again.
  elsif action = 'recover' and run.phase = 'uploading' then
    update canon_internal.backup_restore_runs set phase = 'recovering' where run_id = operation_id returning phase into run.phase;
  elsif action = 'recovered' and run.phase = 'recovering' then
    update canon_internal.backup_restore_runs set phase = 'recovered' where run_id = operation_id returning phase into run.phase;
  end if;
  return pg_catalog.jsonb_build_object('phase', run.phase, 'paths', pg_catalog.to_jsonb(present));
end;
$$;
revoke all on function public.canon_backup_restore(text,uuid,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.canon_backup_restore(text,uuid,uuid,text,jsonb) to service_role;
