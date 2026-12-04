# Canon v1 — Product spec

Canon is a private journal that treats your life as one show. Its first user is the owner, and it is a creative project: success means wanting to tell and revisit your own stories, not hitting a growth or revenue target.

Canon borrows IMDb's information structure—season and episode navigation, thumbnails, titles, synopses, ratings, and an episode bar chart—not its branding, visual identity, or exact layout. Browsing should feel like opening a personal archive; writing should feel like opening a notebook. The app must be comfortable on both phone and desktop, including when episodes have no photos.

## Seasons and episodes

- A year per season and a month per episode are the owner's preferred rhythm, not calendar rules. Seasons are named and managed by the user. An episode can be undated or use a **Day**, **Week**, **Month**, or **Custom range** (under More). Backdating is allowed and there is no implied date for an undated episode.
- A week runs Monday–Sunday and displays its actual date range. A month displays its month and year, not an implied day. Resolve periods as inclusive calendar dates, not times, so another device's time zone cannot shift them.
- The period picker highlights dates already covered by saved episodes in the episode's selected season, or by other unassigned episodes if no season is selected. Ignore the episode being edited and anything in Trash. Distinguish partial from full coverage when choosing a week or month. If the choice overlaps, identify the overlapping episodes and allow Save anyway.
- Browse seasons from Home. Manage seasons creates, renames, and deletes empty seasons; it does not set a separate current season. An existing saved opening season remains the default while it exists. Otherwise Home opens the first named season, or shows unassigned episodes if no season has been created. Browsing or backfilling does not change the saved default.
- An episode belongs to at most one season. Moving or unassigning it preserves its details, rating, photos, and cover. A season must be empty before it can be deleted.
- Episode numbers follow period start date within each season (creation order breaks ties). Undated episodes appear after dated episodes, grouped under **Undated** and ordered by creation. Backfilling or assigning a period can renumber episodes; permanent episode links stay the same.
- **Title** is the only field required to save. Do not show an inline “Only a title is required to save” helper. **Episode Synopsis** is a separate short blurb, and **Storyline** is optional long-form plain text that preserves paragraph breaks. No separate publish step.
- The rating is optional and, when set, is a number from 1 to 10 inclusive, with up to one decimal place (for example, 7.5). Unrated is not zero.

## Browsing

- Home opens to the current season, with a season picker, a full-width ratings chart above the episode list, and a preview directly below the chart for the selected episode. Episode rows show the thumbnail, title, and synopsis where present.
- Vertical bars run left to right in episode order, not calendar spacing. Scroll the strip sideways when it outgrows the viewport; keep scores and episode labels readable and targets usable by touch, mouse, and keyboard. An unrated episode keeps its numbered slot and has a selectable dash labeled **Not rated**, with no bar or zero score.
- Selecting a bar or an unrated slot changes the preview **on the same page**. The preview shows the cover (or text-only treatment), episode number, title, period if set, rating or **Not rated**, and synopsis if present. Selecting the preview opens the permanent episode page; an episode list row still opens it directly.
- **Top-rated** ranks rated episodes across all seasons using their saved ratings. Link to it in the top navigation on phone and desktop; omit the duplicate link below the chart.

## Photos, saving, and deletion

- Each episode supports up to eight photos in its gallery. Canon resizes images for display and does not keep originals; make that clear on upload.
- The first photo in gallery order is the cover unless the user selects another. A text-only episode uses a placeholder. Removing the selected cover returns the episode to automatic cover selection.
- An episode with photos shows a **Photos** section below the storyline on Episode Detail, with a short thumbnail strip in gallery order and a **View all photos** link with the total count. Hide the section on text-only episodes rather than showing an empty gallery.
- **View all photos** opens an episode-specific gallery grid. Selecting a photo from the detail strip or gallery opens it larger at that position. Support previous/next buttons, keyboard navigation on desktop, and swipe on phones. Closing the viewer returns to the surface it opened from. This is for browsing; photo management stays in the episode editor. Gallery thumbnails and viewer images use the same private access rules as covers.
- **Save** confirms success and syncs across signed-in devices. An unsaved draft is recoverable on the same browser only.
- Reject a stale save if another device has already saved a newer version. Keep the local draft so the user can view the newer version and carry over their edits. Do not silently overwrite or automatically merge text.
- If a photo upload fails, keep saved text and successful uploads, identify what failed, and let the user retry only the failed upload without duplicating the others.
- Deleted episodes go to **Trash**, out of the episode list, chart, and rankings. Allow restoration and require an explicit action to delete permanently.

## Access, storage, and recovery

- One manually provisioned account under the owner's email; no public signup. Support password reset and test it from a signed-out browser.
- React, TypeScript, and Vite for the web app. Vercel hosts the frontend at its default `vercel.app` address. Supabase Free provides Auth, Postgres, and private photo storage. No separate app server for v1.
- Database and storage policies enforce ownership for entries, photos, and thumbnails. Signed-out visitors and other accounts must be unable to access the owner's data. Use synthetic data in development and previews. V1 is access-controlled, not end-to-end encrypted.
- A downloadable ZIP contains readable entries, structured data, and the image versions Canon stored. Preserve current season, episode details (including period type and dates, or undated), ratings, gallery order, and cover choices. Exclude Trash. An older ZIP may still contain an entry deleted after it was exported.
- Provide a documented restore command. Validate the ZIP before importing and restore only into an empty journal.

## Launch acceptance

Use a test journal first. Save an episode with photos from a phone, select it in the chart on desktop, open it from the inline preview, and verify that edits use the same saved record. Open its Photos section, browse the full gallery, and open and navigate individual photos on phone and desktop. Verify gallery order, the return path, and the absence of an empty Photos section on a text-only episode. Test an overlap between a whole month and a single day, a partly covered week, backfilling an undated episode, and selecting an unrated chart slot. Test stale saves, draft recovery, partial upload failures, access denial, and password reset. Restore a test export into an empty instance and verify seasons, episode periods, ratings, gallery order, and chosen covers. Run the live smoke checks and verify access controls before adding real entries.

## Out of scope for v1

Multiple shows, public signup or sharing, full offline sync, cross-device unsaved drafts, end-to-end encryption, a custom domain, dark mode, rich text, inline photos, and video. The delivery scheduler and coding agents are not part of the app.
