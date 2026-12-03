-- F: the episode revision serializes text, Trash and photo metadata mutations.
-- Pending reservations authorize upload; removing rows authorize Storage API cleanup.
alter table public.canon_episode_photos
  alter column position drop not null,
  add column state text not null default 'ready',
  add constraint canon_photo_lifecycle check (
    (state = 'ready' and position is not null) or
    (state = 'pending' and position is not null and not is_cover) or
    (state = 'removing' and position is null and not is_cover)
  );
revoke insert, update, delete on public.canon_episode_photos from public, anon, authenticated;

alter table public.canon_episodes add column photo_purge_started boolean not null default false;
revoke insert, update on public.canon_episodes from public, anon, authenticated;
grant insert (id,owner_id,season_id,title,synopsis,storyline,rating,period_kind,period_start,period_end,trashed_at,created_at,version),
      update (id,owner_id,season_id,title,synopsis,storyline,rating,period_kind,period_start,period_end,trashed_at,created_at,version)
  on public.canon_episodes to authenticated;

create function canon_internal.guard_photo_purge_restore()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.photo_purge_started and new.trashed_at is null then
    raise exception 'Permanent photo cleanup has started' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function canon_internal.guard_photo_purge_restore() from public, anon, authenticated;
create trigger canon_photo_purge_restore before update on public.canon_episodes
  for each row execute function canon_internal.guard_photo_purge_restore();

create function canon_internal.can_mutate_photo_object(object_path text, required_state text)
returns boolean language sql volatile security definer set search_path = '' as $$
  select (select canon_internal.is_journal_owner()) and exists (
    select 1 from public.canon_episode_photos p join public.canon_episodes e
      on (e.id, e.owner_id) = (p.episode_id, p.owner_id)
    where p.owner_id = (select auth.uid()) and object_path in (p.display_path, p.thumbnail_path)
      and p.state = required_state and (required_state = 'removing' or e.trashed_at is null)
    for share of e
  );
$$;
revoke all on function canon_internal.can_mutate_photo_object(text,text) from public, anon, authenticated;
grant execute on function canon_internal.can_mutate_photo_object(text,text) to anon, authenticated;

create policy canon_photo_insert_state on storage.objects as restrictive for insert to public
  with check (bucket_id <> 'canon-episode-photos' or canon_internal.can_mutate_photo_object(name, 'pending'));
create policy canon_photo_delete_state on storage.objects as restrictive for delete to public
  using (bucket_id <> 'canon-episode-photos' or canon_internal.can_mutate_photo_object(name, 'removing'));
create policy canon_photo_immutable on storage.objects as restrictive for update to public
  using (bucket_id <> 'canon-episode-photos') with check (bucket_id <> 'canon-episode-photos');

create function public.canon_change_photos(
  episode uuid, revision uuid, operation text, photo uuid default null,
  gallery_order uuid[] default null, cover uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry public.canon_episodes;
  target public.canon_episode_photos;
  slot smallint;
  present bigint;
  result jsonb;
  actor uuid := auth.uid();
begin
  if not canon_internal.is_journal_owner() then return null; end if;
  select * into entry from public.canon_episodes e where e.id = episode and e.owner_id = actor
    and e.version = revision for update;
  if not found then return null; end if;
  if operation = 'purge' then
    if entry.trashed_at is null then return null; end if;
  elsif entry.trashed_at is not null and not (operation = 'sweep' and entry.photo_purge_started) then
    return null;
  end if;

  select * into target from public.canon_episode_photos p where p.id = photo and p.episode_id = episode and p.owner_id = actor;
  if operation = 'reserve' then
    if target.id is not null then
      if target.state <> 'pending' then return null; end if;
    else
      select s into slot from pg_catalog.generate_series(1,8) s
      where not exists (select 1 from public.canon_episode_photos p where p.episode_id = episode and p.position = s)
      order by s limit 1;
      if slot is null then raise exception 'Eight photos maximum' using errcode = '23514'; end if;
      insert into public.canon_episode_photos (id, episode_id, owner_id, position, state) values (photo, episode, actor, slot, 'pending');
    end if;
  elsif operation = 'publish' then
    if target.state is distinct from 'pending' then return null; end if;
    select count(*) into present from storage.objects o where o.bucket_id = 'canon-episode-photos'
      and o.name in (target.display_path, target.thumbnail_path);
    if present <> 2 then raise exception 'Both photo variants are required' using errcode = '23514'; end if;
    -- Move a newly published photo to the back, including when a middle slot was free.
    set constraints public.canon_photo_gallery_position deferred;
    update public.canon_episode_photos p set position = positions.position, state = case when p.id = photo then 'ready' else p.state end
    from (select id, row_number() over (order by (id = photo), position) as position
          from public.canon_episode_photos where episode_id = episode and position is not null) positions
    where p.id = positions.id;
  elsif operation = 'layout' then
    if gallery_order is null or pg_catalog.cardinality(gallery_order) <> (
      select count(*) from public.canon_episode_photos p where p.episode_id = episode and p.state = 'ready'
    ) or pg_catalog.cardinality(gallery_order) <> (
      select count(*) from public.canon_episode_photos p where p.episode_id = episode and p.state = 'ready' and p.id = any(gallery_order)
    ) or (cover is not null and not (cover = any(gallery_order))) then
      raise exception 'Gallery order or cover does not match the episode' using errcode = '23514';
    end if;
    set constraints public.canon_photo_gallery_position deferred;
    update public.canon_episode_photos p set is_cover = false where p.episode_id = episode and p.is_cover;
    update public.canon_episode_photos p set position = slots.position, is_cover = coalesce(p.id = cover, false)
    from pg_catalog.unnest(gallery_order) with ordinality ids(id, n)
    join (select position, row_number() over (order by position) as n from public.canon_episode_photos
          where episode_id = episode and state = 'ready') slots using (n)
    where p.id = ids.id;
  elsif operation = 'remove' then
    if target.id is null then return null; end if;
    update public.canon_episode_photos set state = 'removing', position = null, is_cover = false where id = photo;
  elsif operation = 'purge' then
    update public.canon_episode_photos set state = 'removing', position = null, is_cover = false where episode_id = episode;
  elsif operation = 'sweep' then
    if target.state is distinct from 'removing' then return null; end if;
    if exists (select 1 from storage.objects o where o.bucket_id = 'canon-episode-photos'
      and o.name in (target.display_path, target.thumbnail_path)) then
      raise exception 'Remove photo files through the Storage API first' using errcode = '23514';
    end if;
    delete from public.canon_episode_photos where id = photo;
  else
    raise exception 'Invalid photo operation' using errcode = '22023';
  end if;

  update public.canon_episodes e set photo_purge_started = e.photo_purge_started or operation = 'purge'
    where e.id = episode and e.owner_id = actor returning * into entry;
  select pg_catalog.jsonb_build_object('version', entry.version, 'photo_purge_started', entry.photo_purge_started,
    'photos', coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) - 'owner_id' - 'episode_id' - 'created_at'
      order by p.position nulls last, p.id), '[]'::jsonb)) into result
    from public.canon_episode_photos p where p.episode_id = episode and p.owner_id = actor;
  return result;
end;
$$;
revoke all on function public.canon_change_photos(uuid,uuid,text,uuid,uuid[],uuid) from public, anon, authenticated;
grant execute on function public.canon_change_photos(uuid,uuid,text,uuid,uuid[],uuid) to authenticated;
