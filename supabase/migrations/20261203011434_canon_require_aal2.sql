-- Require both the allowlisted owner and an AAL2 request for browser access.
-- Keep this function's existing grants: the restrictive Storage policies also
-- call it for anonymous requests. The service-role restore RPC is independent.
create or replace function canon_internal.is_journal_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  -- EXISTS returns false (never NULL) for a missing JWT, AAL or subject.
  -- The photo and backup RPCs negate this result to deny access.
  select exists (
    select 1 from canon_internal.journal_owner
    where user_id = (select auth.uid())
      and (select auth.jwt()->>'aal') = 'aal2'
  );
$$;
