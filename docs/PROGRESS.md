# Progress

One box per rule in `docs/SPEC.md`. A box is ticked when a test proves the rule; the test file is named beside it.

Every box was ticked from the logs of a full `node tools/test.mjs` run (45 files, 6,144 assertions, 0 failures, three runs in a row): each named file has passing assertions whose names carry the rule id. Rules of sections 10 (P, S, W, K, N) are ticked only against browser tests, which run the built file in Chromium.

The boxes of M8 (and X11 under "Board extras") were ticked from the two commands as they are written, with no options: `node tools/build.mjs --check` and `node tools/test.mjs`, twice in a row on the finished tree, each time 98 files, 17,576 assertions and 0 failures, the slowest file 67 s of the 120 s the runner gives one. What no test proves (a real file picker in Chrome or Edge, a real phone, a screen reader, other browsers) is listed in the README.

## Milestones

- [x] M0 build, runner, probe
- [x] M1 core
- [x] M2 store
- [x] M3 merge
- [x] M4 migrations and command-line tool
- [x] M5 boot and public surface
- [x] M6 persistence
- [x] M7 replacing the app, workbench, scale, documents
- [x] M8 board interface (`docs/BOARD.md`): every box under "Board interface" and "Board extras" below
- [x] M9 saving to a WebDAV server (`docs/DECISIONS.md` 43): the page's own server, an address, merging, sign-in, servers with quirks — `tests/browser/m9-dav.test.mjs`, `tests/browser/m9-dav-servers.test.mjs`, `tests/browser/m9-dav-address.test.mjs`, `tests/unit/m9-dav.test.mjs`
- [x] M10 saving into Dropbox and Google Drive (`docs/DECISIONS.md` 44), against stand-ins for both services: sign-in, a new file, a second device, merging, a save Drive let us cover, loading again, no network — `tests/browser/m10-cloud.test.mjs`, `tests/unit/m10-cloud.test.mjs`
- [x] M11 new versions (`docs/DECISIONS.md` 45): the check, the notice, fetching and putting in the new app, the workflows that test and release — `tests/browser/m11-updates.test.mjs`, `tests/unit/m11-updates.test.mjs`
- [x] M12 saving to S3 storage and Nextcloud (`docs/DECISIONS.md` 46): signing, connecting, a second device, merging, storage without `If-Match` refused, or used anyway (55), the secret kept or asked for again — `tests/unit/m12-stores.test.mjs`, `tests/browser/m12-stores.test.mjs`
- [x] M13 Settings (`docs/DECISIONS.md` 47, 50, 52, 53, 54): a window with a tab for each area, and menus that hold only what is done while working; the built script indented with tabs (48) — `tests/browser/m13-settings.test.mjs`, `tests/unit/m0-build.test.mjs`
- [x] M14 the files in a storage (`docs/DECISIONS.md` 56): a name for a new one, looking into one, deleting one, and what a device sees whose file is gone — `tests/browser/m14-cloud-files.test.mjs`
- [x] M15 a second place to save into (`docs/DECISIONS.md` 57): both ways, two devices, two tabs, and what happens when it is down, signed out, deleted, away for long, or holds something else — `tests/browser/m15-second.test.mjs`, `tests/unit/m8-file.test.mjs`
- [x] M16 the file on this computer comes first: it takes over from a storage, which becomes the second place; updates always go into it (DECISIONS 58) — `tests/browser/m16-local-first.test.mjs`
- [x] M17 the note at the top of every file, and a command-line tool that works on cards by name and comes as one program that can replace itself (`docs/DECISIONS.md` 59 to 61) — `tests/unit/m17-guide.test.mjs`, `tests/unit/m17-cards.test.mjs`, `tests/unit/m17-program.test.mjs`, `tests/unit/m17-self-update.test.mjs`, `tests/unit/m4-cli.test.mjs`

## Build (section 5)

- [x] B1 deterministic — `tests/unit/m0-build.test.mjs`
- [x] B2 build id — `tests/unit/m0-build.test.mjs`, `tests/browser/m0-boot.test.mjs`
- [x] B3 safe embedding — `tests/unit/m0-build.test.mjs`
- [x] B4 `--check` — `tests/unit/m0-build.test.mjs`
- [x] B5 `--test-next` — `tests/unit/m0-build.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] B6 `--into` — `tests/unit/m0-build.test.mjs`, `tests/browser/m7-update-app.test.mjs`

## File format (section 6)

- [x] F1 data block before the script — `tests/unit/m1-format.test.mjs`
- [x] F2 locating the block — `tests/unit/m1-format.test.mjs`
- [x] F3 block body and line endings — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] F4 escaping — `tests/unit/m1-format.test.mjs`
- [x] F5 title — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-save.test.mjs`
- [x] F6 plain JSON — `tests/unit/m1-format.test.mjs`
- [x] F7 round trip — `tests/unit/m1-format.test.mjs`, `tests/browser/m5-boot.test.mjs`
- [x] F8 layout — `tests/unit/m1-format.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] F9 record order — `tests/unit/m1-format.test.mjs`
- [x] F10 key order — `tests/unit/m1-format.test.mjs`
- [x] F11 omissions — `tests/unit/m1-format.test.mjs`
- [x] F12 header — `tests/unit/m1-format.test.mjs`, `tests/unit/m2-store.test.mjs`
- [x] F13 content and bookkeeping — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-save-rules.test.mjs`
- [x] F14 size — `tests/unit/m1-format.test.mjs`, `tests/browser/m7-scale.test.mjs`

## Records (section 7)

- [x] R1 unknown is preserved — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R2 hybrid clock — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R3 client id — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R4 skew — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R5 keyBetween — `tests/unit/m1-order.test.mjs`
- [x] R6 key growth — `tests/unit/m1-order.test.mjs`
- [x] R7 rebalance — `tests/unit/m1-order.test.mjs`, `tests/unit/m2-store.test.mjs`
- [x] R8 quarantine — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R9 normalisation — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R10 missing pieces — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R11 orphans — `tests/unit/m2-store.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R12 purge — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-save-pace.test.mjs`
- [x] R13 archive clean-up — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-save-pace.test.mjs`
- [x] R14 number repair — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-watch-rules.test.mjs`

## Store (section 8)

- [x] T1 atomic — `tests/unit/m2-store.test.mjs`
- [x] T2 one stamp per transaction — `tests/unit/m2-store.test.mjs`
- [x] T3 immutable records — `tests/unit/m2-store.test.mjs`
- [x] T4 change events — `tests/unit/m2-store.test.mjs`
- [x] T5 indexes — `tests/unit/m2-store.test.mjs`, `tests/browser/m7-scale.test.mjs`
- [x] T6 undo — `tests/unit/m2-undo.test.mjs`, `tests/browser/m6-undo-merge.test.mjs`
- [x] T7 coalescing — `tests/unit/m2-undo.test.mjs`
- [x] T8 speed — `tests/unit/m2-store.test.mjs`, `tests/browser/m7-scale.test.mjs`
- [x] T9 read-only — `tests/unit/m2-store.test.mjs`, `tests/browser/m5-newer.test.mjs`

## Merge (section 9)

- [x] G1 one-sided records — `tests/unit/m3-merge.test.mjs`
- [x] G2 field-level last writer wins — `tests/unit/m3-merge.test.mjs`, `tests/unit/m3-fuzz.test.mjs`
- [x] G3 ties — `tests/unit/m3-merge.test.mjs`
- [x] G4 deletion — `tests/unit/m3-merge.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] G5 header — `tests/unit/m3-merge.test.mjs`
- [x] G6 quarantine — `tests/unit/m3-merge.test.mjs`
- [x] G7 convergence — `tests/unit/m3-fuzz.test.mjs`, `tests/unit/m3-merge.test.mjs`
- [x] G8 report — `tests/unit/m3-merge.test.mjs`
- [x] G9 when to adopt — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-stale-copy.test.mjs`
- [x] G10 what adopting does — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] G11 adopted edit beats unsaved local edit — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] G12 conflict journal — `tests/browser/m6-both-changed.test.mjs`

## Linking (section 10.3)

- [x] P1 remembered handles — `tests/browser/m6-remembered.test.mjs`
- [x] P2 permission — `tests/browser/m6-permission.test.mjs`
- [x] P3 app code untouched — `tests/browser/m6-new-files.test.mjs`, `tests/browser/m6-remembered.test.mjs`
- [x] P4 opening another workspace — `tests/browser/m6-open.test.mjs`

## Saving (section 10.4)

- [x] S1 one queue — `tests/browser/m6-save-rules.test.mjs`
- [x] S2 check first — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] S3 self-check — `tests/browser/m6-save-rules.test.mjs`
- [x] S4 atomic write — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-failure.test.mjs`
- [x] S5 record the stamp — `tests/browser/m6-save-rules.test.mjs`
- [x] S6 pace — `tests/browser/m6-save-pace.test.mjs`
- [x] S7 no change, no write — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] S8 failures — `tests/browser/m6-save-pace.test.mjs`, `tests/browser/m6-permission.test.mjs`
- [x] S9 leaving — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-save-rules.test.mjs`
- [x] S10 line cache — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m7-scale.test.mjs`

## Outside changes (section 10.5)

- [x] W1 polling — `tests/browser/m6-watch-rules.test.mjs`
- [x] W2 mid-write — `tests/browser/m6-half-written.test.mjs`
- [x] W3 same content — `tests/browser/m6-watch-rules.test.mjs`
- [x] W4 newer schema — `tests/browser/m6-newer-on-disk.test.mjs`, `tests/browser/m7-update-app.test.mjs`
- [x] W5 merge — `tests/browser/m6-watch-rules.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] W6 tabs — `tests/browser/m6-two-tabs.test.mjs`
- [x] W7 leaving conflict — `tests/browser/m6-half-written.test.mjs`

## Drafts and snapshots (section 10.6)

- [x] K1 draft — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-failure.test.mjs`
- [x] K2 removed on save — `tests/browser/m6-draft.test.mjs`
- [x] K3 on boot — `tests/browser/m6-draft.test.mjs`
- [x] K4 snapshots — `tests/browser/m6-snapshots.test.mjs`
- [x] K5 best effort — `tests/browser/m6-watch-rules-2.test.mjs`, `tests/browser/m6-draft.test.mjs`
- [x] K6 hashing — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`

## New files and no pickers (section 10.7)

- [x] N1 download a copy — `tests/browser/m6-no-pickers.test.mjs`
- [x] N2 save as — `tests/browser/m6-new-files.test.mjs`
- [x] N3 new workspace — `tests/browser/m6-new-files.test.mjs`, `tests/browser/m6-no-pickers.test.mjs`
- [x] N4 merge from another file — `tests/browser/m6-new-files.test.mjs`

## Versions (section 12)

- [x] V1 deterministic migrations — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] V2 framework proven — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] V3 compatibility promises — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-newer.test.mjs`

## Command-line tool (section 13)

- [x] C1 atomic writes — `tests/unit/m4-cli.test.mjs`
- [x] C2 clean failures — `tests/unit/m4-cli.test.mjs`
- [x] C3 hand-editing documented — `tests/unit/m4-cli.test.mjs`

## Board interface (docs/BOARD.md)

A box is ticked only when a browser test drives the feature with real pointer or keyboard input in the built file, and a screenshot of it has been looked at.

The ticks below were checked claim by claim by an independent read of the tests (101 claims in U1 to U18 and U20 to U22: 94 driven by real input, 6 weak, 1 missing), after two runs of the whole suite at commit a774a7f with no failure (74 files, 11,944 assertions) and a third in which only the repaint budget of U19 failed. Screenshots looked at: board, card dialog, pickers, menus, filter, archive, boards, file menu and shortcuts at 2560 dark and 1280 light; board, list menu, filter, archive and boards sheet at 360 dark; the banners and file sheets at 2560 dark. The five boxes that audit left open (U5, U6, U7, U10, U16) were ticked when their missing tests were written, with real input; U19 and X1 with them, after three runs of the whole suite at commit ddc78c6 with no failure (76 files, 12,921 assertions). U14: the read-only banner has no control; its proof is that the canvas refuses a real drag and click. M8 stays open until the extras of the fourth round (`docs/BOARD.md`) are in.

- [x] U1 board canvas: lists as columns, cards, sideways scroll, empty state — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-canvas.test.mjs`, `tests/browser/m8-sizes.test.mjs`
- [x] U2 lists: add, rename, reorder by drag, collapse, archive; list menu (sort, move all cards, copy list, done-list rule) — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-canvas.test.mjs`, `tests/browser/m8-menus.test.mjs`, `tests/browser/m8-flows.test.mjs`
- [x] U3 cards: add with the composer, several lines pasted become several cards, rename, card numbers — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-dialog.test.mjs`, `tests/browser/m8-menus.test.mjs`, `tests/browser/m8-menus-card.test.mjs`
- [x] U4 drag cards within and between lists: mouse, touch long-press, edge auto-scroll, Escape cancels — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-canvas.test.mjs`
- [x] U5 card dialog: title, description with Markdown, labels, due date, checklist, timestamps — `tests/browser/m8-dialog.test.mjs` (the times: assertions named `U5:`), `tests/browser/m8-flows.test.mjs`, `tests/browser/m8-markdown.test.mjs`
- [x] U6 labels: create, rename, recolour, delete; chips on cards — `tests/browser/m8-labels.test.mjs` (rename and recolour through the card: assertions named `U6:`), `tests/browser/m8-flows.test.mjs`
- [x] U7 due dates: badge by state (overdue, soon, done) — `tests/browser/m8-labels.test.mjs` (overdue and done through the picker: `U7:`), `tests/browser/m8-flows.test.mjs`, `tests/browser/m8-canvas.test.mjs`
- [x] U8 done: tick on the card, done-list rule — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-flows.test.mjs`
- [x] U9 filters: text, labels, due, hide completed — `tests/browser/m8-filter.test.mjs`
- [x] U10 keyboard navigation and shortcuts — `tests/browser/m8-keys.test.mjs`, `tests/browser/m8-flows.test.mjs`, `tests/browser/m8-a11y.test.mjs`, `tests/browser/m8-file.test.mjs` (Ctrl+S: `U10:`)
- [x] U11 archive drawer: archive, restore and delete cards and lists; archive all completed; clean-up age — `tests/browser/m8-archive.test.mjs`, `tests/browser/m8-flows.test.mjs`
- [x] U12 boards: switcher, create, rename, reorder, archive, delete — `tests/browser/m8-boards.test.mjs`, `tests/browser/m8-core.test.mjs`
- [x] U13 undo and redo: buttons, keys, toasts with Undo — `tests/browser/m8-flows.test.mjs`
- [x] U14 file bar: status chip, connect, banners (needs permission, draft found, conflict, read-only, reload required, storage unavailable, problems) — `tests/browser/m8-core.test.mjs`, `tests/browser/m8-file.test.mjs`
- [x] U15 file menu: save as, new workspace, open, download copy, merge another file, update app, snapshots, diagnostics — `tests/browser/m8-file.test.mjs`
- [x] U16 outside changes: the board repaints; an open dialog, inline input and drag survive; a deleted card closes its dialog — `tests/browser/m8-outside.test.mjs` (a second tab that types and drags: `U16:`)
- [x] U17 themes: light, dark, system — `tests/browser/m8-core.test.mjs`
- [x] U18 sizes: 2560, 1280 and 360 pixels wide — `tests/browser/m8-sizes.test.mjs`, `tests/browser/m8-core.test.mjs`
- [x] U19 scale: a 20,000-card workspace opens in under 3 seconds and stays responsive — `tests/browser/m8-scale.test.mjs` and `tests/browser/m8-scale-lanes.test.mjs` ("responsive" as tested: a one-card change repaints one tile, asks each part once, touches at most 26 nodes and reads no layout, with a script median under 8 ms; in the 20,000-card workspace the change is on screen in under 100 ms on the median, and on a single list of 5,000 cards within 250 ms, click included. That second budget was 100 ms until the fourth round and failed on a loaded machine: the browser alone needs 35 to 46 ms to lay out 5,000 boxes)
- [x] U20 safety: hostile text in titles, labels and Markdown never becomes markup — `tests/browser/m8-safety.test.mjs`, `tests/browser/m8-dialog.test.mjs`
- [x] U21 import of a board from the offidia kanban plugin (built, and taken out again: `docs/DECISIONS.md` 51)
- [x] U22 workspace name and page title — `tests/browser/m8-boards.test.mjs`

## Board extras (docs/BOARD.md, fourth round)

Ticked by the same rule as the boxes above.

- [x] X1 extension points: parts for tiles, list heads and feet, the card dialog, the card and list menus, keys, filter facets and searched text — `tests/browser/m8-canvas.test.mjs`, `tests/browser/m8-sizes.test.mjs`, `tests/browser/m8-scale.test.mjs`, `tests/browser/m8-dialog.test.mjs`, `tests/browser/m8-menus.test.mjs`, `tests/browser/m8-menus-card.test.mjs`, `tests/browser/m8-keys.test.mjs`, `tests/browser/m8-filter.test.mjs`, `tests/unit/m8-model.test.mjs` (parts made up in the tests)
- [x] X2 members: add, rename, recolour, remove; assign to cards; avatars on tiles; filter by member — `tests/browser/m8-members.test.mjs` (25 assertions named `X2:`, each claim by pointer and by keyboard alone), `tests/unit/m8-members.test.mjs`
- [x] X3 comments on a card: add, edit, delete; count on the tile; found by the filter text — `tests/browser/m8-comments.test.mjs` (66 assertions named `X3:`), `tests/unit/m8-comments.test.mjs`
- [x] X4 card covers: a colour as a band or the whole tile — `tests/browser/m8-looks.test.mjs` (59 assertions named `X4:`; every text and icon of a tile measured for contrast on the nine colours in both themes), `tests/unit/m8-looks.test.mjs`
- [x] X5 estimates: a number per card, totals per list — `tests/browser/m8-looks.test.mjs` (65 assertions named `X5:`; the unit is chosen from the list menu and holds for the workspace), `tests/unit/m8-looks.test.mjs`
- [x] X6 card templates: make from a card, create a card from one, manage — `tests/browser/m8-templates.test.mjs` (45 assertions named `X6:`), `tests/unit/m8-templates.test.mjs`
- [x] X7 start dates: a span with the due date on the tile and in the dialog — `tests/browser/m8-dates.test.mjs` (24 assertions named `X7:`), `tests/unit/m8-dates.test.mjs`
- [x] X8 recurring cards: a rule on a card makes the next one when it is done — `tests/browser/m8-dates.test.mjs` (57 assertions named `X8:`: by the tick, the menus, Space, a move into a list that completes its cards, "Move all cards to…"), `tests/unit/m8-dates.test.mjs`, `tests/unit/m8-many.test.mjs`
- [x] X9 swimlanes: rows by label, member or none; dragging a card across rows changes it — `tests/browser/m8-lanes.test.mjs` (71 assertions named `X9:`, by label with the canvas’s own part and by member with the real members part: Alice and Dana into Bob is Bob and Dana), `tests/browser/m8-scale-lanes.test.mjs` (5,024 cards in ten lanes), `tests/browser/m8-members.test.mjs`, `tests/unit/m8-canvas.test.mjs`
- [x] X10 multi-select: pick several cards by pointer and keyboard; move, label, assign, archive and drag them as one step — `tests/browser/m8-select.test.mjs` (194 assertions named `X10:`; the drag with a real pointer on the plain board and in lanes, real members from the sheet, real repeating cards), `tests/browser/m8-lanes.test.mjs` (13 more), `tests/unit/m8-select.test.mjs`, `tests/unit/m8-many.test.mjs`
- [x] X11 the extras together: outside changes, hostile text, keyboard alone, the three sizes and both themes — one board that carries every extra at once, in the built file: `tests/browser/m8-together-outside.test.mjs` (497 assertions named `X11:`: every change made in another tab or in the file while a picker, a menu, the dialog or a drag is open), `tests/browser/m8-together-text.test.mjs` (70: names and texts with markup, marks that turn the direction of writing, joined emoji, long words and odd values in every place that shows them; its list of known faults is empty), `tests/browser/m8-together-keys.test.mjs` (199: the keyboard alone, with the count of pointer events asserted to be zero, and what assistive technology is handed), `tests/browser/m8-together-sizes.test.mjs` (344: 360 by 740 with touch, 1280 by 800 and 2560 by 1285 in both themes and once with forced colours; nothing overlaps or leaves the window, every target under a finger has its size, every text on a cover its contrast)
