-- Read-only inspection; run after applying the migration on the empty test project.
select
  (select count(*) = 4 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relrowsecurity
     and c.relname in ('canon_seasons','canon_journal_settings','canon_episodes','canon_episode_photos')) as journal_rls_enabled,
  (select coalesce((select not public and file_size_limit = 5242880
       and allowed_mime_types = array['image/webp'] from storage.buckets where id = 'canon-episode-photos'), false)) as private_webp_bucket,
  (select count(*) = 2 from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('canon_photo_owner_access', 'canon_photo_private_boundary')) as storage_policies_installed,
  (select count(*) = 0 from canon_internal.journal_owner) as no_owner_provisioned;
