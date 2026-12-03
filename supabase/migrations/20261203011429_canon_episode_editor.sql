-- Canon D: an opaque revision changes on every UPDATE, including Trash/restore.
-- Clients match id + revision + expected Trash state in the same mutation.
alter table public.canon_episodes add column version uuid not null default gen_random_uuid();

create function canon_internal.rotate_episode_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.version := pg_catalog.gen_random_uuid();
  return new;
end;
$$;
revoke all on function canon_internal.rotate_episode_version() from public, anon, authenticated;
create trigger canon_episode_version before update on public.canon_episodes
for each row execute function canon_internal.rotate_episode_version();

create function canon_internal.require_episode_in_trash()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if old.trashed_at is null then
    raise exception 'Only episodes in Trash can be deleted' using errcode = '23514';
  end if;
  return old;
end;
$$;
revoke all on function canon_internal.require_episode_in_trash() from public, anon, authenticated;
create trigger canon_episode_delete_guard before delete on public.canon_episodes
for each row execute function canon_internal.require_episode_in_trash();

-- Storage policies need the metadata row to authorize object removal. Do not
-- cascade it away. F must remove both variants through the Storage API before
-- dropping metadata. The FK guard also covers a concurrent photo attachment.
alter table public.canon_episode_photos
  drop constraint canon_episode_photos_episode_id_owner_id_fkey,
  add constraint canon_episode_photos_episode_id_owner_id_fkey
    foreign key (episode_id, owner_id) references public.canon_episodes (id, owner_id) on delete restrict;
