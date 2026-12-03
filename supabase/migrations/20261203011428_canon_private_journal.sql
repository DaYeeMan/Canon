-- Canon B: a single-owner private journal. No account or sample data is created.
create schema canon_internal;
revoke all on schema canon_internal from public, anon, authenticated;
grant usage on schema canon_internal to anon, authenticated;

create table canon_internal.journal_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete restrict
);
revoke all on canon_internal.journal_owner from public, anon, authenticated;

create function canon_internal.is_journal_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from canon_internal.journal_owner where user_id = (select auth.uid())
  );
$$;
revoke all on function canon_internal.is_journal_owner() from public;
grant execute on function canon_internal.is_journal_owner() to anon, authenticated;

create table public.canon_seasons (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references canon_internal.journal_owner(user_id),
  name text not null check (name ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table public.canon_journal_settings (
  owner_id uuid primary key default auth.uid() references canon_internal.journal_owner(user_id),
  current_season_id uuid,
  foreign key (current_season_id, owner_id) references public.canon_seasons (id, owner_id) on delete restrict
);

create table public.canon_episodes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references canon_internal.journal_owner(user_id),
  season_id uuid,
  title text not null check (title ~ '[^[:space:]]'),
  synopsis text,
  storyline text,
  rating smallint check (rating between 1 and 10),
  period_kind text not null default 'undated',
  period_start date,
  period_end date,
  trashed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (season_id, owner_id) references public.canon_seasons (id, owner_id) on delete restrict,
  constraint canon_episode_period_check check (
    case when period_kind = 'undated' then period_start is null and period_end is null
    when period_start is null or period_end is null then false
    when not isfinite(period_start) or not isfinite(period_end) then false
    when period_start > period_end then false
    when period_kind = 'day' then period_start = period_end
    when period_kind = 'week' then extract(isodow from period_start) = 1 and period_end - period_start = 6
    when period_kind = 'month' then extract(day from period_start) = 1
      and period_end = (period_start + interval '1 month - 1 day')::date
    when period_kind = 'custom' then true
    else false end
  )
);
create index canon_episodes_season_fk_idx on public.canon_episodes (season_id, owner_id);
create index canon_episodes_live_order_idx on public.canon_episodes
  (owner_id, season_id, period_start, created_at, id) where trashed_at is null;

create table public.canon_episode_photos (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null,
  owner_id uuid not null default auth.uid(),
  position smallint not null check (position between 1 and 8),
  is_cover boolean not null default false,
  display_path text generated always as
    (owner_id::text || '/' || episode_id::text || '/' || id::text || '/display.webp') stored,
  thumbnail_path text generated always as
    (owner_id::text || '/' || episode_id::text || '/' || id::text || '/thumbnail.webp') stored,
  created_at timestamptz not null default now(),
  foreign key (episode_id, owner_id) references public.canon_episodes (id, owner_id) on delete cascade,
  constraint canon_photo_gallery_position unique (episode_id, position) deferrable initially immediate,
  unique (display_path),
  unique (thumbnail_path)
);
create unique index canon_selected_cover_per_episode
  on public.canon_episode_photos (episode_id) where is_cover;

-- Named policies and explicit grants; the allowlist is never a public API table.
do $policies$
declare table_name text;
begin
  foreach table_name in array array['canon_seasons','canon_journal_settings','canon_episodes','canon_episode_photos']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
    execute format('create policy canon_owner_access on public.%I for all to authenticated
      using (owner_id = (select auth.uid()) and (select canon_internal.is_journal_owner()))
      with check (owner_id = (select auth.uid()) and (select canon_internal.is_journal_owner()))', table_name);
  end loop;
end
$policies$;

-- Bucket creation and policies only; file writes/deletes use the Storage API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('canon-episode-photos', 'canon-episode-photos', false, 5242880, array['image/webp']);

create function canon_internal.can_access_photo(object_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select canon_internal.is_journal_owner()) and exists (
    select 1 from public.canon_episode_photos as p
    where p.owner_id = (select auth.uid()) and object_path in (p.display_path, p.thumbnail_path)
  );
$$;
revoke all on function canon_internal.can_access_photo(text) from public;
grant execute on function canon_internal.can_access_photo(text) to anon, authenticated;

create policy canon_photo_owner_access on storage.objects for all to authenticated
  using (bucket_id = 'canon-episode-photos' and canon_internal.can_access_photo(name))
  with check (bucket_id = 'canon-episode-photos' and canon_internal.can_access_photo(name));

-- An unrelated permissive bucket policy must not broaden access to Canon media.
create policy canon_photo_private_boundary on storage.objects as restrictive for all to public
  using (bucket_id <> 'canon-episode-photos' or canon_internal.can_access_photo(name))
  with check (bucket_id <> 'canon-episode-photos' or canon_internal.can_access_photo(name));
