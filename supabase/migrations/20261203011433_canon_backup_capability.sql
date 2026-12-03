-- H: expose only the caller's Backup UI capability, not the owner allowlist.
-- The existing internal predicate does the privileged lookup; this wrapper
-- needs no elevation. Snapshot authorization and all RLS stay unchanged.
create function public.canon_can_backup()
returns boolean language sql stable security invoker set search_path = '' as $$
  select canon_internal.is_journal_owner();
$$;
revoke all on function public.canon_can_backup() from public, anon, authenticated, service_role;
grant execute on function public.canon_can_backup() to authenticated;
