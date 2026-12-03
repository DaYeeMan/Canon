# Canon v1 — Approved UI direction

Owner approved the clickable Archive Index prototype with Contact Sheet’s wider rating bars. Kanban: `t_393cba6a`, attachment `canon-clickable-prototype.html`. The prototype uses fictional data and is a design reference, not production UI. V1 is light mode.

## Browse and read

- Season Home leads with a compact, flat `Season` selector: S1, S2, and so on in creation order, with the active tab underlined and Unassigned unnumbered. Do not add a separate current-season banner, season title, or episode count above it. Below, a full-width strip of wide vertical rating bars runs left to right, without visible 0/5/10 scale labels. Both strips scroll sideways when needed; put chevrons outside the content and avoid cutting off the leading bar after an arrow press. Selecting a bar or unrated dash updates the preview in place; opening the preview navigates to the episode. Keep unrated episodes in their original slots. Put Top-rated in the top navigation only, with Trash and Manage seasons in the archive footer.
- Episode Detail puts title, synopsis, and storyline first. Follow with a Photos strip, count and gallery link when photos exist; omit the section on text-only episodes. Opening a photo starts at that image. Support keyboard, touch/swipe, and previous/next buttons; closing returns to the strip or grid that opened it.
- The editor gives title and storyline the main column. Keep period, rating, and photos secondary; on phones they stack beneath the writing area. No title-only helper. Period is optional. Support Day, Monday–Sunday Week, Month, and Custom range. Highlight covered dates and describe overlaps without disallowing saves.

## Visual reference

- Light paper background `#fbf9f3`, secondary surface `#f2eee4`, text `#232a24`, secondary text `#535a50`, rule `#d8d2c5`, selection accent `#9c3a2c`, action background `#304235`, action text `#fffdf8`.
- Newsreader for editorial headings and story; Manrope for controls and interface; IBM Plex Mono sparingly for episode identifiers and metadata. Use system fallbacks. Prefer thin rules, square-to-slightly-rounded corners, and one primary accent. Main desktop content maximum about 968px, with compact mobile gutters and a single column.
- Use native controls with visible focus, readable labels, and a non-color selected/covered cue. Verify on phone and desktop with both illustrated and text-only episodes. Prototype flow checks passed at 390px and 1280px; production needs the product acceptance checks in `PRODUCT.md`.
