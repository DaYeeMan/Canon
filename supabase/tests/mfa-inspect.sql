-- Read-only catalog inspection. No account, journal, or object rows are read.
-- Expect the definition to require both the allowlisted UID and aal2, and
-- every grant check to be true. This is not a hosted Auth or Storage test.
select
  pg_get_functiondef('canon_internal.is_journal_owner()'::regprocedure) as owner_gate_definition,
  (has_function_privilege('anon', 'canon_internal.is_journal_owner()', 'EXECUTE')
    and has_function_privilege('authenticated', 'canon_internal.is_journal_owner()', 'EXECUTE')) as owner_gate_available_to_policies,
  (has_function_privilege('authenticated', 'public.canon_can_backup()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.canon_backup_snapshot()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.canon_can_backup()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.canon_backup_snapshot()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.canon_can_backup()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.canon_backup_snapshot()', 'EXECUTE')) as backup_grants_restricted_to_authenticated,
  (has_function_privilege('service_role', 'public.canon_backup_restore(text,uuid,uuid,text,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.canon_backup_restore(text,uuid,uuid,text,jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.canon_backup_restore(text,uuid,uuid,text,jsonb)', 'EXECUTE')) as restore_grants_restricted_to_service_role;