# Canon v1 — Delivery graph

The approved product behavior is in [PRODUCT.md](PRODUCT.md). This document defines the proposed execution graph and release gates, not live task status. When authorized, use a Canon-specific Hermes Kanban board for live state and GitHub PRs for code review and CI evidence. Nothing in this document authorizes a worker to start or a deployment to go live.

## Graph

Each row is a task with a stable ID. A dependency means the parent must be verified complete before the child starts. For a coding task, complete means its acceptance checks passed, its evidence was recorded, and its PR was merged.

| ID | Outcome | Depends on | Acceptance evidence |
| --- | --- | --- | --- |
| A | App shell, CI, and first preview | — | A neutral React/TypeScript/Vite shell shows one synthetic season, a short episode list, and a clickable episode detail on phone and desktop. CI runs lint, type checks, tests, and build. An actual GitHub PR produces a working Vercel preview with no Supabase connection. An interrupted run resumes the same branch and PR before handoff. This is not visual sign-off. |
| UI | Clickable prototype and owner approval | — | The owner selected Archive Index with Contact Sheet’s wider bars. Approve a phone and desktop prototype covering chart → inline preview → episode detail, plus the period picker and photo browsing. Record the approved design in `docs/DESIGN.md`. |
| B | Data model and private storage | A | Versioned migrations apply to a fresh dev database. Store optional episode periods with their precision and inclusive calendar dates. Authorization tests cover owner access and denial to signed-out and unrelated accounts for journal data and media, including thumbnails. |
| C | Sign-in and password recovery | A, UI | A provisioned test user can sign in and reset a password from a signed-out browser; direct links to the reset page work. Public signup is disabled in the test configuration. |
| D | Episode editor, sync, and Trash | B, C | A title-only episode saves and reopens undated on a second browser session. Verify Day, Week, Month, and Custom range; test partial and full coverage, same-season or unassigned scope, and an allowed overlap. Exclude the edited episode and Trash from overlap checks. Verify same-browser draft recovery, stale-save rejection, Trash restoration, and explicit permanent deletion. |
| E | Seasons, episode detail, and ratings | D | Choosing the current season persists. Verify date order, the Undated group, and stable links after moving or backfilling. Test the full-width left-to-right chart with a long season and an unrated slot: mouse, touch, or keyboard changes the inline preview without navigating; selecting the preview opens the permanent Episode Detail page. Verify thumbnail rows and all-season Top-rated. Cover rendering can use synthetic fixtures until F connects private media. |
| F | Photo management, gallery, and covers | D, E | On Episode Detail, verify the Photos strip, link to the episode gallery, and larger viewer. Check gallery order, navigating by keyboard or touch, return to the originating view, and no Photos section on text-only episodes. Verify the eight-photo cap, resizing, default and selected covers, signed-out and unrelated-account denial for gallery thumbnails and viewer images, and recovery from a partial upload without duplicating successful photos or losing saved text. |
| G | ZIP export and validated restore | E, F | Export to a ZIP and restore into an empty test journal. Compare season selection, episode periods (including undated entries), episode details, ratings, gallery order, and covers. Reject invalid exports and nonempty targets; omit Trash. |
| H | Launch rehearsal and integrated UI sign-off | E, G | On the working app with a test journal, write an episode with photos on a phone, select its chart slot on desktop, then open its permanent page from the inline preview. Review the period picker, browse the photo gallery and viewer on phone and desktop, and check a text-only episode. Verify password reset, privacy, and full restore. Record results, fix release-blocking issues, and obtain owner sign-off before I. |
| I | Owner-approved production launch | H | The owner explicitly approves production activation. Verify the live app, exact production auth redirect, sign-in, access rules, and private media before adding real entries. |

A and UI have no prerequisites and do not block each other. B can start after A even if UI is still in review. C waits for both A and UI, so D, E, and F inherit the UI approval gate. F adds photo browsing to the Episode Detail page delivered by E; G verifies the browsing data and media delivered by both. The pilot still uses one coding worker.

## H rehearsal follow-up (operator)

- Confirm on a physical handset that Close works immediately after a real swipe in the mobile gallery viewer. Chromium mobile emulation selected the next photo via a CDP synthetic swipe, but an immediate synthetic close tap did not dispatch. Regular mobile tap-close, swipe selection, pointer fallback, and desktop Escape worked. No touch code changed on this evidence.
- Password recovery callback worked via an admin-generated link. Verify actual message delivery and recovery end to end with a separate synthetic inbox under operator control. This is not evidence of inbox delivery and does not authorize mail configuration changes.
- Record the exact candidate build and migration evidence in the operator draft. Staging access and migration, recovery and restore evidence, H sign-off, and production authorization remain separate gates.

## UI design and implementation

1. **Selected direction:** Archive Index is the base; use Contact Sheet’s wider chart bars. This is direction approval, not final UI sign-off. Borrow IMDb's chart-to-preview and photo-browsing patterns, not its visual identity. Dark mode is deferred.
2. **Prototype the selected direction.** Use synthetic data and test two flows on phone and desktop: chart → inline preview → episode detail → editor → period picker with an overlapping date; and episode detail → Photos → gallery grid → larger photo → back. Include an episode with photos and a text-only episode. Keep the story primary in the editor. Record the approved layouts, navigation, typography, color and spacing tokens, and shared components in `docs/DESIGN.md`, with references to the approved screens.
3. **Build the final UI in the feature PRs.** C owns sign-in and password reset; D owns the editor, save and recovery states, and Trash; E owns season browsing, Episode Detail, the chart, and rankings; F owns the photo strip, gallery, viewer, and editor photo and cover controls. For visible changes, include phone and desktop screenshots and relevant empty and error states in PR review. H is the final review of the integrated UI, not a separate redesign task.

## Pilot operation

1. Review the two plans before seeding the board. Keep the stable task IDs, dependency edges, and acceptance tests when creating tasks. Record the related PR, tested commit, CI result, and preview URL where applicable.
2. Manually start A with one coding worker in an isolated worktree. Use a dedicated branch per coding task and reconcile existing work before opening anything new. A worker submits a PR for review; the owner controls merges during the pilot. Review-ready is not complete and does not unlock dependent tasks.
3. Interrupt A after its PR exists but before handoff. Verify from persistent state that the resumed worker uses the same branch and PR without duplicating either. If recovery fails, keep A open and pause before B or C. Do not enable unattended dispatch until recovery passes and the owner explicitly approves it. Limit retries and runtimes; block after repeated failure or when a human decision is needed. When no approved work is ready, idle.
4. If running unattended is approved, host the Hermes gateway under supervision on an always-on machine with persistent board storage. A desktop chat is not the execution service. Keep a manual pause path and surface blocked tasks to the owner.

## Unattended operation and improvement

- Keep the approved graph fixed. A worker may report blockers, submit evidence, and propose changes in a PR. It must not add cards, change dependencies or its permissions, bypass owner approvals, or access production. Disable automatic decomposition, and verify worker isolation before arming dispatch; prompt instructions alone are not isolation.
- Begin with one worker and bounded retries for ordinary failures. If Codex quota runs out, pause new dispatch, send one actionable Telegram alert, and wait for the owner to confirm reset and rearm. No paid fallback or credit auto-reload in unattended operation. The alert monitor must be independent of the coding model.
- Convert recurring failures into regression tests or runbook changes in reviewable PRs. Do not apply policy or workflow changes from an agent proposal without review. Keep a short record of what failed, the check that now catches it, and how to roll back.
- Notify only for review, unresolved blockers, triage, or quota that requires a human. Leave normal runs, successful retries and completion evidence on the board. Owner review, merge and launch gates remain in force.

## Environment and release boundaries

- **Local/CI/preview:** synthetic data only. A works without a live Supabase connection. Use isolated development Supabase for later auth, storage, and end-to-end checks. No production secrets or real journal content in worker environments, CI, previews, fixtures, or agent prompts.
- **Production:** only I authorizes initial release to the live journal, after the owner approves H. Configure preview and production boundaries so an ordinary merge cannot bypass that gate. Keep the live account and production secrets out of the worker's reach.
- **Verification:** check the actual PR, CI result, and deployment URL; a worker's report is not enough. A preview is proof of the deployment path, not proof of production readiness.
