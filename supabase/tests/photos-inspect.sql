-- Read-only F inspection, for the operator's isolated test project after migration.
select
  (select not public and file_size_limit = 5242880 and allowed_mime_types = array['image/webp']
    from storage.buckets where id = 'canon-episode-photos') as private_webp_bucket,
  not has_table_privilege('authenticated','public.canon_episode_photos','INSERT,UPDATE,DELETE') as rpc_only_photo_metadata,
  not has_column_privilege('authenticated','public.canon_episodes','photo_purge_started','INSERT,UPDATE') as guarded_purge_marker,
  not has_function_privilege('anon','public.canon_change_photos(uuid,uuid,text,uuid,uuid[],uuid)','EXECUTE') as no_anon_photo_rpc,
  (select count(*) = 4 from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
      and policyname in ('canon_photo_private_boundary','canon_photo_insert_state','canon_photo_delete_state','canon_photo_immutable')) as restrictive_storage_policies,
  (select confdeltype = 'r' from pg_constraint where conrelid = 'public.canon_episode_photos'::regclass
    and conname = 'canon_episode_photos_episode_id_owner_id_fkey') as restrictive_episode_fk;
