# Canon G: backup and restore (staging operator only)

In the signed-in archive footer, open **Backup → Download backup ZIP**. Keep the unencrypted ZIP private. `Journal.txt` is readable without Canon, `journal.json` is the canonical v1 manifest, and `photos/` contains exact stored display and thumbnail WebPs, not originals. The export includes live entries only, ready gallery photos, all seasons, and the current-season setting (including the distinction between absent and explicitly cleared). Trash, pending uploads, removed photos, drafts, credentials, owner IDs, storage URLs and revision tokens are not exported. User-written text is exported as written; do not store credentials in the journal. A prior backup may still include subsequently deleted material.

The database reads the export in one snapshot and checks it again after the immutable photo downloads; a changed live episode revision or different manifest aborts the download. Missing or invalid media aborts the whole export. Creation timestamps retain microseconds so sorting ties and stable links survive. New revision tokens are generated on restore. The ZIP reader accepts only Canon's stored v1 profile (no ZIP64, compression, encryption, extra fields, comments, or duplicate/extra members). Limits: 128 MiB archive, 4,096 members, 8 MiB per text member, 4 MiB aggregate source text, 2,000 seasons, 2,000 live episodes, 2,047 photos total, 8 per episode, 5 MiB per variant and maximum edge 1,920/384 respectively. Validation checks both ZIP directories, CRCs, canonical UTF-8 text and schema/references, calendar/rating constraints, gallery/cover semantics, and static WebP container/header/dimension constraints. Bounded static WebP ancillary chunks (including ICC profiles, EXIF, and XMP) in stored files are preserved verbatim, not added or rewritten. Animation is not accepted. The restore CLI then independently decodes every stored variant. These checks are not a signature; restore only a ZIP of known provenance.

## Operator prerequisites

Use Node 24 or 26 and this checkout's locked dependencies. The pinned operator environment is Linux `/usr/bin/convert`, ImageMagick 7.1.1-43 with libwebp 1.5.0, exercised offline here. The CLI does not require that exact version string: a vetted distro build (including ImageMagick 6) must support the checked-in policy, resource limits, and full WebP decode, and pass `npm test -- --maxWorkers=1 scripts/canon-restore.test.js` before use. CI provisions the runner's `imagemagick` package, checks `/usr/bin/convert -list format` for readable WebP, then runs the decoder tests in the normal suite. Its checked-in policy forbids delegates and filters and allows only WebP input and null output. The CLI invokes it directly, not through a shell, with a sanitized environment and fixed `WEBP:-` / `NULL:` arguments. It decodes sequentially without producing image files or capturing pixel data. Per variant: one thread, 64 MiB pixel cache, no map or disk cache, 1,920/384 maximum edge by variant, four-second decoder limit, five-second hard process timeout, and 4 KiB output cap; 120 seconds total for decoding one archive. Any missing or failing decoder or exceeded limit refuses the archive before network/receipt writes. Validate offline before acquiring credentials:

    node scripts/canon-restore.mjs validate "$ZIP"

The only approved hosted target is the shared `canon-staging` project `woiydpfifrkxkgwikxbq`. Use separate synthetic source and destination Auth UUIDs **sequentially** in that project. Never point this workflow at another project or production. Verify the exact ref in the staging dashboard before any migration, SQL, credential, or frontend configuration. Review the migration through `20261203011432_canon_backup.sql`; this is its pre-merge version. Stop if an older G migration or the old three-argument restore function is present; have the operator reconcile before using G. Keep `canon_internal` out of the exposed API schemas. Never paste the staging service-role secret into a browser, app env file, command argument, artifact, or chat.

### H: owner-only Backup screen (`20261203011433`)

`public.canon_can_backup()` returns only the current caller's existing allowlist predicate, even if the owner's journal is empty. The wrapper is security invoker with an empty search path: only `authenticated` can execute it, and the existing internal definer still performs the private lookup. The migration does not change journal or Storage RLS, the owner check in `public.canon_backup_snapshot()`, or restore authority.

`src/episodes.ts` accepts only a successful scalar `true` for the capability. `src/EpisodeJournal.tsx` uses the result for both the archive footer and the exact `#/backup` route; a pending, failed, or stale request grants nothing. The direct route does not load the journal to decide. `src/App.tsx` drops the journal on account or project changes and sign-out. An unavailable capability RPC (including an older database behind the new client) hides Backup for everyone; deploy the migration before testing the new build. The migration alone does not hide the link in an older build.

After separate approval for staging access and migration, the operator should check the exact staging project, apply the approved migration, and inspect the function as a trusted administrator before the browser rerun:

```sql
select p.oid::regprocedure as capability, p.prorettype::regtype as result,
       p.prosecdef as security_definer, p.provolatile, p.proconfig,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_can_execute
from pg_catalog.pg_proc p
where p.oid = pg_catalog.to_regprocedure('public.canon_can_backup()');
```

Expect one row: boolean, not security definer, stable (`s`), empty search path, and execute flags true/false/false. Once the exact candidate build and PostgREST schema are current, verify an empty synthetic owner gets true, sees the footer link and can download from `#/backup`; an unrelated signed-in account gets false, sees no link and sees only `Backup unavailable.` at that route; signed-out gets sign-in and cannot execute the RPC. Repeat after sign-out/account switch and verify unrelated snapshot, journal, and Storage denial still hold. A `Backup unavailable.` page is the expected rejection, not the export screen. No service credential belongs in this browser test.

### Private destination opt-in (`20261203011432`)

As trusted SQL administrator on that exact staging project, inspect before enabling. Expect `legacy_restore` null, `current_restore` present, `service_can_opt_in` false, no opt-in row, no active run, zero Canon rows (including Trash, settings and photo metadata), an empty private Canon bucket, and an allowlist containing only the newly provisioned synthetic **destination** owner. Inspect exact IDs and counts before cleanup (counts below are global intentionally).

```sql
select to_regprocedure('public.canon_backup_restore(text,uuid,jsonb)') as legacy_restore,
       to_regprocedure('public.canon_backup_restore(text,uuid,uuid,text,jsonb)') as current_restore,
       has_table_privilege('service_role','canon_internal.backup_restore_destination','INSERT,UPDATE,DELETE,TRUNCATE') as service_can_opt_in;
select user_id from canon_internal.journal_owner;
select project_ref, owner_id, opt_in_id from canon_internal.backup_restore_destination;
select run_id, owner_id, destination_opt_in_id, archive_sha256, phase from canon_internal.backup_restore_runs where phase in ('uploading','recovering');
select (select count(*) from public.canon_seasons) as seasons,
       (select count(*) from public.canon_journal_settings) as settings,
       (select count(*) from public.canon_episodes) as episodes_including_trash,
       (select count(*) from public.canon_episode_photos) as photos,
       (select count(*) from storage.objects where bucket_id = 'canon-episode-photos') as variants;
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'canon-episode-photos';
```

Use `psql` variable `destination_owner` set to the exact synthetic destination UUID (or substitute a trusted UUID literal for `:'destination_owner'` in the dashboard). Require exactly the expected row in `RETURNING`; stop on zero rows or any error. There is no opt-in on migration, and neither the authenticated owner nor `service_role` can set it. Keep it unchanged until the run is terminal and the final delayed-object read-back is complete. Removing and recreating the opt-in produces a different ID and does not reauthorize old receipts. Do not delete run-history rows, reset phases, or reuse a destination owner UUID after any begun run, even after successful recovery.

```sql
insert into canon_internal.backup_restore_destination (project_ref, owner_id)
select 'woiydpfifrkxkgwikxbq', j.user_id
from canon_internal.journal_owner j
where j.user_id = :'destination_owner'::uuid
  and not exists (select 1 from canon_internal.backup_restore_runs
                  where owner_id = j.user_id or phase in ('uploading','recovering'))
returning project_ref, owner_id, opt_in_id;
select project_ref, owner_id, opt_in_id from canon_internal.backup_restore_destination;
```

### Restore commands

Pause all other writers, tabs, jobs, and operators before preflight and until verification or recovery finishes. Use one private local filesystem directory for the unchanged ZIP and receipt, shared by no other operator. Set `CANON_STAGING_SERVICE_KEY` through the operator's secret manager and explicitly confirm the staging ref:

    export CANON_CONFIRM_STAGING=woiydpfifrkxkgwikxbq
    STAGING_REF=woiydpfifrkxkgwikxbq
    node scripts/canon-restore.mjs restore "$ZIP" "$STAGING_REF" "$OWNER_UUID" "$RECEIPT"
    node scripts/canon-restore.mjs verify  "$ZIP" "$STAGING_REF" "$OWNER_UUID" "$RECEIPT"

Preflight refuses a nonempty destination before creating a receipt. A mode-0600 receipt contains a random operation UUID and the ZIP SHA-256 and is persisted before RPC `begin`. SQL permits only one active run, binds it to the target owner, ZIP and exact manifest, and rechecks the empty journal/bucket at `begin`. A second begin never authorizes more uploads. The CLI stages only derived fixture paths via Storage with overwrite disabled, checks exact bytes, then commits atomically under the same SQL fence that recovery uses. The `committed` phase and journal rows appear in the same transaction. `verify` reads the committed metadata and media back. No journal or Storage RLS changes are required.

### Interrupted or ambiguous requests

First stop and wait for **all delayed SQL and Storage requests to settle**. A client timeout is not proof that an upload/delete was canceled. Do not open another writer. If the CLI was killed and left `RECEIPT.lock`, remove only that exact local lock file after verifying no operator process or in-flight request is still active. Never recreate a receipt or clear private SQL state to get past a refusal. As trusted staging SQL administrator, read the exact run row by `run_id` from the receipt and compare owner and SHA-256.

- No run row: after quiescence, retry `restore` with the same receipt and ZIP. The receipt precedes begin and replay of an already-begun run cannot authorize uploads.
- `uploading` or `committed`, with all expected variants staged: `node scripts/canon-restore.mjs finish "$ZIP" "$STAGING_REF" "$OWNER_UUID" "$RECEIPT"`. It checks staged bytes before attempting commit, or only verifies if already committed. Repeating finish after an ambiguous commit is safe. It does not upload.
- `uploading` with incomplete uploads, or `recovering`: `node scripts/canon-restore.mjs recover "$ZIP" "$STAGING_REF" "$OWNER_UUID" "$RECEIPT"`. The RPC first durably moves the same run out of `uploading`; no delayed commit can then succeed. The CLI deletes only listed paths whose bytes it verified; unexpected files, wrong bytes, nonempty tables, or wrong receipt stop it. It reads back empty tables/bucket before recording `recovered`. Retry recovery with the same receipt if a delete or completion response is lost, after quiescence. For `recovered` with the original opt-in still in place, rerun the same command to drain any late arrivals: the RPC lists only exact expected fixture paths from the receipt, the CLI downloads and compares their bytes before any delete, and then checks the empty journal/bucket again. The run stays `recovered`; it can never commit or upload again. Stop on unknown paths, a byte mismatch, changed opt-in, or failed read-back. Use a fresh synthetic destination owner and receipt for another run.
- `committed` can never enter recovery. If finish/verify disagrees with the actual bytes or rows, stop and inspect; do not invoke a destructive fallback.
- If a later owner was already provisioned and an old object arrives, pause the later run and all writers. Do not switch the allowlist back, recreate the old opt-in, reuse the old owner, or run broad cleanup. A trusted operator must inspect the old private run by the exact operation UUID; require `recovered`, the receipt's old owner and archive SHA-256, and a manifest SHA-256 match (PostgreSQL `sha256(convert_to(manifest_jsonb::text, 'UTF8'))` as stored in `manifest_sha256`). After offline validation of that exact ZIP, enumerate the old UUID's exact `owner/episode/photo/{display,thumbnail}.webp` paths from its manifest and compare with a **read-only** inspection of `storage.objects` in the private Canon bucket. Stop on any unrecognized old-prefix path or any remaining journal/photo metadata for the old owner. With the existing staging operator credential, download only those old paths through Storage, require each payload to be byte-identical to the corresponding ZIP member, and remove only those explicitly verified paths through the Storage API. Never mutate `storage.objects` directly. Read back absence of those exact paths and the old prefix, and verify the later owner's recorded rows and paths were unchanged before resuming. Stop on any ambiguous result and wait for delayed requests again; do not touch another owner's objects.

### Staging smoke and fixture cleanup

1. Before enabling restore, use a synthetic source owner. Seed two seasons (one empty), a text-only undated episode, all four dated period types, a decimal rating, paragraph breaks, an unassigned episode, an explicit non-first cover, a fallback cover, and an independent trashed episode with photos. Record exact season, episode, and photo IDs (including Trash), dates, positions, covers, and owner-prefix paths. Ensure signed-out and unrelated users cannot export or read media, and ordinary clients cannot call restore. Export as source owner, inspect the text and ZIP members, and validate offline; Trash and its variants must be absent. Confirm a live edit during export forces a retry and sign-out prevents a partial download.
2. Clean the source fixture before changing the allowlist. Through the app, trash/purge only the recorded fixture episode IDs (including already trashed ones), which removes their exact variants through Storage. Read back those episode IDs and paths as absent, with SQL reading only `storage.objects` metadata. Clear current season, delete only the recorded fixture seasons, and remove only the synthetic owner's known cleared settings row as trusted SQL administrator (`delete from public.canon_journal_settings where owner_id = :'source_owner'::uuid and current_season_id is null returning owner_id;`, only if that row exists). Sign the source owner out and revoke its staging sessions. Require all five counts in the inspection to be zero before switching the allowlist to the exact separate synthetic destination UUID. Never reset, truncate, or bulk-delete the bucket. Stop if any unrelated row or object appears.
3. Check default deny even with the staging service-role key before enabling opt-in. Enable only the destination UUID using the SQL above. Run restore and verify. As the destination owner check saved links, seasons/current choice, periods, rating, text, gallery order, chosen and fallback covers, both image variants, and re-export equality. Attempt a repeat restore and confirm refusal without writes. Validate a truncated ZIP copy offline and confirm refusal. To exercise recovery hosted, use a separate fresh synthetic destination owner **after** cleaning the successful fixture and turning off its opt-in; use only the same shared staging project. Confirm committed recovery refusal before cleaning the successful fixture.
4. After a committed smoke, clean only the recorded restored fixture IDs and their target-owner paths as in step 2, with equivalent exact-owner settings cleanup. Read back all five zero counts and exact absence of fixture IDs/paths. Disable the exact terminal run owner's opt-in with `delete from canon_internal.backup_restore_destination where project_ref = 'woiydpfifrkxkgwikxbq' and owner_id = :'destination_owner'::uuid returning owner_id;` after inspecting terminal phase, and read the singleton back as absent. Keep run history. Remove only the allowlist entry and synthetic Auth users you provisioned after checking the exact UUIDs and fixture absence. Do not delete the project. Remove this smoke run's private ZIPs and receipt, unset both credential/confirmation env variables, and revoke any temporary key used.

## Offline evidence

- Original G red: `npm test -- src/backup.test.ts` (module absent); `npm test -- supabase/tests/backup.test.js` (RPCs absent); `npm test -- src/App.test.tsx -t 'gates the backup'` (download control absent). The subsequent G suites passed.
- Review-fix red: `npm test -- --maxWorkers=1 --hookTimeout=60000 scripts/canon-restore.test.js supabase/tests/backup.test.js` reported 5 failures: corrupt but structurally accepted WebP was accepted by the CLI, and new RPC/private state guards did not exist. The focused rerun passed 6/6, exercising both image variants, approved-ref gating, and real PGlite phase/authorization checks. PGlite uses fixture-only Storage metadata plus in-memory bytes; hosted Storage HTTP has not been exercised.

- Follow-up red: `npm test -- --maxWorkers=1 --hookTimeout=60000 src/backup.test.ts supabase/tests/backup.test.js` failed on extended static metadata and late objects in the recovered phase. The runner WebP preflight was also absent. The focused rerun exercised both variants, exact-byte checks with an offline fetch stub, and real PGlite run/opt-in guards.
- Offline browser probe (requires the already-installed Chromium binary and should be run in the loopback-only worker): `node scripts/check-backup-canvas.mjs /absolute/path/to/chromium`. It drives the real canvas uploader for opaque and transparent synthetic photos, verifies 1920/384 dimensions and alpha, writes a temporary ZIP, and runs the restore CLI against all four variants. No hosted requests or real data are used.
