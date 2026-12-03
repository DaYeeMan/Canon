# Canon Supabase setup (B)

Use this only for the empty, synthetic project **DaYeeMan's Project** (`auckeigvcubsovumxnnl`). This migration creates the journal tables, owner allowlist, row-level security policies, and a private photo bucket. It creates no users, data, or credentials. It does not change hosted Auth settings.

## Apply from your authenticated terminal

1. Review the migration. On the linked Supabase dashboard, confirm the exact project ref and that it contains no real journal data. Confirm there are no custom storage policies you expect to apply to the Canon bucket. Use the installed CLI 3.5.0 syntax below. All hosted commands name the exact test target; do not substitute a different ref.
2. From the root of this branch, check the plan first. It should show only `20261203011428_canon_private_journal.sql`. Stop on extra migrations or a target mismatch.

```sh
npx --yes supabase@3.5.0 db push --remote=auckeigvcubsovumxnnl --skip-vault --dry-run
```

3. If the plan matches, apply it and run the read-only inspection. The four output flags should all be `true` on the fresh project.

```sh
npx --yes supabase@3.5.0 db push --remote=auckeigvcubsovumxnnl --skip-vault
npx --yes supabase@3.5.0 db query --remote=auckeigvcubsovumxnnl --read-only --file supabase/tests/hosted-inspect.sql
```

If the CLI asks for authentication or a database password, use your terminal’s authorized login. Do not paste secrets into chat or commit them. Do not use `db reset` or change migration history as a workaround.

## Access and ownership

The migration denies journal access to every client until an administrator explicitly allowlists one Auth user UUID. C will verify hosted signup is disabled, provision a synthetic owner, and test auth. To provision later, the database administrator adds the existing synthetic Auth UUID to `canon_internal.journal_owner` (`user_id` column). This is not a client operation. Do not expose `canon_internal` as an API schema or place a service-role key in a browser, preview, or worker environment.

- `canon_seasons`, `canon_journal_settings`, `canon_episodes`, and `canon_episode_photos` all enforce ownership; the allowlist itself has no client read/write grants. Clear the current season explicitly before deleting it. Episodes in Trash still count as entries when checking whether a season is empty.
- Episode identity is its UUID. A period is `undated`, `day`, `week`, `month`, or `custom`. Both endpoints are inclusive PostgreSQL `date` values, and overlap is allowed. Use `(period_start NULLS LAST, created_at, id)` for stable chronological ordering. Normal listings exclude `trashed_at IS NOT NULL`.
- `canon-episode-photos` is private. Store resized WebP display and thumbnail variants only, not originals. Each variant is capped at 5 MiB. Reserve the photo metadata row first. Upload via the Storage API at its generated paths, retry failures using the same row and paths, and remove both objects via the API **before** removing the row or permanently deleting the episode. Episode moves do not change these paths. Manual cover selection is a flag; use the lowest gallery position as the fallback. Do not write directly to `storage.objects` outside rollback-only SQL fixtures.
- Stale save handling, permanent-delete orchestration, resizing, and signed URL handling are downstream features, not implemented here. For production, never use a public bucket or share signed photo URLs outside the authorized session.

## Verification scope

`npm test -- supabase/tests/schema.test.js` runs the migration in an embedded PostgreSQL engine with minimal Auth and Storage fixtures. It exercises database and object-metadata RLS for owner, signed-out, and unrelated accounts, plus period, season, and gallery constraints. This is not a hosted Storage HTTP test. The read-only inspection checks the installed configuration; keep the actual hosted signed-in/signed-out/unrelated Storage API checks as a separate acceptance step with synthetic accounts and files. `fixture.sql` is local only and must never be applied to a hosted project.
