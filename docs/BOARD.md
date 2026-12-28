# The board interface: contract

The engine (everything under `src/core` and `src/platform`) is finished and tested. This document fixes how the
product interface is built on top of it: a kanban board in the style of Trello. `docs/API.md` describes the engine
surface the interface uses; `docs/SPEC.md` section 18 lists what carries over from the earlier offidia plugin
(`/home/necro/code/offidia/plugins/kanban/main.js`, read-only reference, about 1,000 dense lines).

## Two screens

- **Board** (`src/app/board/render.js`, `mountBoard(planfile, root)`): the default screen for people.
- **Diagnostics** (`src/app/workbench.js`, `mountWorkbench`): the engine's test bench. Reached from Settings
  ("Troubleshooting"), with a control that leads back there, or to the board when a notice opened it.
- `src/app/main.js` picks the screen: `window.__planfileView === 'workbench'` mounts the workbench, anything else
  the board. The address (`location.href`) is never used for this: it is part of the draft key (K1) and of the
  remembered-handle check (P1).
- Tests: `tests/lib/browser.mjs` sets `window.__planfileView = 'workbench'` for every page by default, so the
  engine tests keep the screen they were written against. Board tests open with `openApp(ctx, url, { view: 'board' })`.

## Rules for every board module

1. **Engine surface only.** Use `planfile.store`, `planfile.file`, `planfile.on`, `planfile.core`, `planfile.journal`
   as `docs/API.md` describes them. Do not import from `src/platform`. Importing pure helpers from `src/core` is fine.
2. **The store is the only source of truth, and it changes underneath you.** Another tab, a hand edit, the
   command-line tool or a merge can change, add or delete any record at any moment. Listen with
   `planfile.on('change', …)`. An open dialog, an inline input, a popover or a drag in flight must survive a
   re-render, and must cope with its card, list or board having been deleted (close quietly).
3. **One user action is one `store.tx` with a label** a person can read ("Move card", "Rename list"); typing into
   a field uses `coalesce` so undo takes the whole edit. All writes go through an actions module: pure functions
   `(store, …)` that run in Node and are tested there. `actions.js` holds the shared ones; an owner adds
   `actions-<topic>.js` for its own.
   Undo and redo are the store's (`store.undo()`, `store.redo()`); the interface keeps no history of its own.
4. **Read records with `store.value(rec, field)`** (default-valued fields are omitted from records). Never mutate
   a record. Compare records by identity to skip work: an unchanged record is the same object.
5. **No HTML strings.** Build DOM with `h()` from `dom.js` and `textContent`. No `innerHTML`, `outerHTML`,
   `insertAdjacentHTML` or `document.write` anywhere, Markdown included: text in a workspace can come from a hand
   edit or a merged file, and this page holds a writable file handle.
6. **No browser dialogs** (`alert`, `confirm`, `prompt`): use popovers and inline inputs. Destructive actions are
   undoable instead of confirmed; say "Undo" in a toast.
7. **Draw only the open board.** Keep list and card elements keyed by record id and reuse the element when the
   record object is unchanged. A change repaints at most once per animation frame. A workspace of 20 boards,
   200 lists and 20,000 cards must open in under 3 seconds and stay responsive.
8. **Interface state is not content.** Which board is open, filters, the theme, collapsed panels live in
   `state.js`, remembered best-effort in `localStorage` under `planfile:ui:<docId>` (never in the file, never
   required: storage may be unavailable). Fields that the registry defines (`list.collapsed`, `card.archived`, …)
   are content and go through the store.
9. **Module rules of the build** (`docs/INTERNALS.md`): single-line named relative imports, declaration exports
   only, no top-level side effects except in `main.js`. Never spell a file-format marker (` id="planfile-…"`) as
   one literal. `node tools/build.mjs --check` must pass. There is no size limit (DECISIONS 63), but every save rewrites the whole file, so do not carry dead code or duplicate helpers.
10. **Every control has a stable `data-test`** attribute (kebab-case; records also carry `data-id`). Tests drive
    the interface with real pointer and keyboard events through Playwright, never by calling module functions.
11. **Keyboard and focus.** Everything reachable by keyboard; visible focus ring; Escape closes the topmost layer
    and returns focus to what opened it; dialogs trap focus; `aria-label` on icon-only buttons.
12. **Own your files.** One owner per module (below). Need something from another owner's module: say so in your
    report, do not edit it. Scratch work goes in a private folder of its own outside the repository, never in the
    repository and never in a folder that another owner works in.
13. **Modules meet through the context, not through imports.** A module offers what others may call as a hook on
    `ctx.hooks` (table below) and calls another module's hook only when it is there: `ctx.hooks.openCard &&
    ctx.hooks.openCard(id, el)`; a control whose hook is missing is not shown. A module imports only the shared
    modules (`dom`, `popover`, `state`, `model`, `actions`, `markdown`, `text`, `src/core`) and its own files.

## Modules and owners

| File | What it holds |
| --- | --- |
| `src/app/board/dom.js` | `h(tag, attrs, ...kids)`, `fill`, `icon(name)` (inline SVG built with `createElementNS`), small DOM helpers |
| `src/app/board/state.js` | interface state: `{ boardId, filter, openCardId, theme, look, palette, own, view, scope, range, … }`, `get`, `set`, `subscribe`, load and save per docId |
| `src/app/board/palette.js` | the colour themes, pure and Node-testable: `PALETTES`, and `recolour(base, pair, { look, dark })`, which works out every colour from two |
| `src/app/board/model.js` | read side, pure and Node-testable: boards, lists of a board, cards of a list under a filter, labels, due state, checklist progress, archive contents |
| `src/app/board/actions.js` | write side, pure and Node-testable: every action as one labelled `store.tx` |
| `src/app/board/render.js` | `mountBoard`: the frame (top bar, banner slot, canvas, layer root), render scheduling, board switching |
| `src/app/board/lists.js` | list columns, cards, the card composer, "add another list" |
| `src/app/board/drag.js` | pointer drag engine for cards and lists: mouse, long-press touch, edge auto-scroll, Escape cancels |
| `src/app/board/popover.js` | popover and menu primitives, toasts, focus return, layering |
| `src/app/board/filebar.js` | file status chip, the banners (not connected, needs permission, a failed save, a file that is not where it was and can be found again (DECISIONS 68), draft found, conflict, read-only, reload required, storage unavailable, problems), the file menu; `connections.js` and `filecloud.js`: the page "Connections" of Settings with the forms for a WebDAV server and cloud storage, beside the file on this computer (DECISIONS 58) or as the main place where there is none |
| `src/app/board/menus.js` | list menu, card menu, board menu, filter menu |
| `src/app/board/dialog.js` | card dialog: title, description, labels, due date, checklist, timestamps |
| `src/app/board/markdown.js` | Markdown to DOM nodes (rule 5), Node-testable with a tiny DOM stand-in or tested in the browser |
| `src/app/board/text.js` | a text of the data inside the app's own words, pure and Node-testable: `cut` and `clip` (between two characters as a reader sees them, never through an emoji that joiners hold together), `shut` and `closed` (a mark that turns the direction of writing is closed behind the text), `quoted`, `listed`. Every module cuts, closes and quotes with these; none keeps a copy of its own (`tests/unit/m8-text.test.mjs`) |
| `src/app/board/archive.js` | archive drawer: archived cards and lists, restore, delete, clean-up setting |
| `src/app/board/keys.js` | keyboard navigation and shortcuts |
| `src/app/board/boards.js` | board switcher, create, rename, reorder, archive and delete boards |
| `src/app/board/times.js` | what the timeline shows, pure and Node-testable: the kind of a list, the groups and rows, the parts of a bar, the numbers, the latest changes, the dates above |
| `src/app/board/timeline.js` | the timeline, the numbers and the row above both views, with the switch between them |
| `src/app/board/sidebar.js` | the boards at the side of the look "Panels" |
| `src/css/panels.css` | the look "Panels": other values for the names of `tokens.css`, and the sidebar. Last in `order.txt` |
| `src/css/tokens.css` | design tokens: colours for light and dark, spacing, radii, shadows, type scale |
| `src/css/board.css`, `dialog.css`, … | one CSS file per owner, listed in `src/css/order.txt`, classes prefixed `pf-` |

## Second round: who owns what

The first slice (frame, canvas, drag, file bar) is built. Every module below already exists as a place holder that
is wired into `render.js` (`FEATURES`) and `src/css/order.txt`: an owner fills in its own files and touches nothing else.

| Owner | Files | Sets these hooks |
| --- | --- | --- |
| canvas | `lists.js`, `drag.js`, `src/css/board.css` | `focusCard(cardId)` |
| keys | `keys.js`, `src/css/keys.css` | `openShortcuts()` |
| dialog | `dialog.js`, `actions-card.js`, `src/css/dialog.css` | `openCard(cardId, fromEl)` |
| labels | `labels.js`, `due.js`, `actions-labels.js`, `src/css/labels.css` | `labelPicker(cardId, anchorEl)`, `duePicker(cardId, anchorEl)` |
| menus | `menus.js`, `filter.js`, `actions-list.js`, `src/css/menus.css` | `cardMenu(cardId, anchorEl)`, `listMenu(listId, anchorEl)`, `movePicker(cardId, anchorEl)`, `focusFilter()` |
| archive | `archive.js`, `actions-archive.js`, `src/css/archive.css` | `openArchive()`, `archiveCards(cardIds)`, `archiveList(listId)` |
| boards | `render.js`, `boards.js`, `actions-board.js`, `src/css/boards.css` | `openBoards(anchorEl)` |
| file | `filebar.js`, `filemenu.js`, `filecloud.js`, `src/css/filemenu.css` | `openFileMenu(anchorEl)`, `openStore(id)`, `updater(tools)`, `historyPage(tools)`, `saveNow()` |
| settings | `settings.js`, `settingstabs.js`, `src/css/settings.css` | `openSettings(tab)`, `openAbout()` |

Shared and frozen (the coordinator changes them on request): `dom.js`, `popover.js`, `state.js`, `model.js`,
`actions.js`, `markdown.js`, `src/css/tokens.css`, `tests/lib/*`, `tests/browser/m8-core.test.mjs`.
`icon(name)` in `dom.js` also takes path data (a string starting with `M`) for an icon the table lacks. A colour
the tokens lack is defined in the owner's own CSS file, for both themes, in the pattern of `tokens.css`.

What the hooks do (all take effect at once and report failures as toasts; none returns anything):

- `openCard(cardId, fromEl)`: open the card dialog; the focus returns to `fromEl` when it closes.
- `cardMenu(cardId, anchorEl)`, `listMenu(listId, anchorEl)`: open that menu as a popover on the anchor.
- `labelPicker(cardId, anchorEl)`: popover to tick labels on the card, and to create and edit labels.
- `duePicker(cardId, anchorEl)`: the popover "Dates", to set, change or remove the start date, the due date and the
  repeat rule of the card. The card menu offers it as "Dates…", the list of shortcuts as "Dates" (`d`).
- `movePicker(cardId, anchorEl)`: popover to move the card to another board, list or position.
- `focusFilter()`: put the focus in the filter's text field (the `/` key).
- `openArchive()`: open the archive drawer. `archiveCards(cardIds)` (an array, one card or many) and
  `archiveList(listId)`: archive in one transaction, with "Undo" in a toast.
- `openBoards(anchorEl)`: open the board switcher. `openFileMenu(anchorEl)`: open the file menu.
- `openStore(id)`: open Settings, "Connections", at the form for one storage: the id of a cloud service, or `webdav`.
- `updater(tools)`, `historyPage(tools)`, `membersPage(tools)`, `labelsPage(tools)`: pages of Settings that other modules make, `{ kids, draw, show, hide }`; the head of `settingstabs.js` says what each of them is for.
- `openSettings(tab, what)`: open Settings at that tab, and there at the part `what` when the page has a `go()` (`general`, `connections`, `workspace`,
  `members`, `labels`, `archive`, `history`, `about`, `trouble`), or at the
  one that was open last. `openAbout()`: the same, at `about`. A new page is one entry of `TABS` in `settingstabs.js`.
- `saveNow()`: what Ctrl+S does (the canvas takes the key and calls it), exactly as the button of that name does:
  "Save now" for a connected file, "Connect file" where there is no file yet, "Allow saving" where the browser wants
  its OK; in every other state a note says what to do.
- `openShortcuts()`: show the list of keyboard shortcuts. `focusCard(cardId)`: move the keyboard focus to that card on the canvas.

Other meeting points on the context: `ctx.slot` (top bar, left of the file chip: the filter control lives there),
`ctx.menu` (functions `(close) => element` that add a row to the "⋯" menu. That menu holds what is done while
working (DECISIONS 53): a setting, or a list that is looked after now and then, is a page of Settings instead. The rows
stand in the order of `fn.group`: `'workspace'`, `'board'` (what a function without one gets), `'help'`. A row whose
`data-test` is `menu-archive` or `menu-shortcuts` replaces the plain row `render.js` makes from that hook. Returning
nothing means no row), `ctx.emptySlot` (an element under the form of the
empty state; `boards.js` lists the archived boards there), `ctx.workspace()` (the workspace name, "Planfile" when it
has none), `ctx.onPaint(fn)`, `ctx.act(label, fn)`, `ctx.sayUndo(text, key)` (a toast with Undo that goes at the next
change made here, so that Undo never takes back a later action: every "done, Undo" toast is made with it or
follows the same rule),
`ctx.layers` (`open` for popovers, `sheet` for dialogs and drawers, `toast`, `onEscape`, `modalOpen`).

What the layers see to themselves, so that no module has to (`popover.js`):

- **Where a popover opens.** Under its anchor with a gap of 4 px where it fits, else above it, else beside it (right
  before left), and where no side has room, whole in the window and over its anchor. A popover that hangs on the
  board never lies over the top bar; one of the bar stays under its button. A module whose popover has to stand
  on one side whatever would fit says so when it opens it (`side: 'above'`, the one side there is: the pickers of
  the bar of selected cards); the layers put it there and keep it there, a module never moves the box itself, and
  so the layers know where it stands when they place the toasts. `place()`, after its contents changed
  size, goes by the same rule. One that is taller than its room is cut to the room and scrolls inside itself, and a
  mark at its edge (`.pf-more`: a fade towards a line) says where more lies. While it is cut it says so
  (`data-cut`), and a list inside it that scrolls by itself (the members of a picker) hands a drag on to it at its
  own end: a finger on the rows reaches what lies under the cut.
- **What a popover is called.** Every popover has an accessible name, and no module has to pass one. A popover
  that names itself in `build` (`aria-label`: the pickers) keeps that name. Any other is named after the control
  that opened it, by reference (`aria-labelledby`; a control without an id is lent one while the popover is open):
  the menu of "More" is "More", and the menu of "Group: Label" says so. The same words stand beside the reference
  (`aria-label`), for a control that leaves the page under its open popover. Where no control opened it (the card
  menu, asked for on a tile by a key or the right mouse button), the popover has the name its module passes
  (`opts.label`: "Card actions", as the pencil of the tile is called).
- **Toasts.** A toast stays 4 s, and 60 ms more for every character over 40, 12 s at most; with a button, 8 s at
  least; its clock stands while the pointer is over it or the focus in it. An error stays until it is closed. Three
  are up at most, two at 600 px and under: the oldest that is no error goes when another comes. The limit takes no
  error off the screen: errors alone can be four, and only a fifth takes the oldest. From 601 px up a toast is as
  wide as its words, up to 560 px.
- **What a toast never lies over.** The sheet on top ends above the toasts (one rule for every sheet, beside
  `.pf-scrim` in `board.css`). The toasts sit above the open popover (held there by a `transform` on `.pf-toasts`:
  who asks where the toasts rest reads the layout, `offsetTop`, not the painted box); where there is no room for
  that (a menu as tall as a phone), the popover ends above them. The bar of selected cards keeps its own room
  under itself (`select.js`). A press on a toast is no press outside the popover: the popover stays open, and the
  keyboard goes back into it when the toast has gone.
- **Undo and Redo say which step.** In the top bar each button tells the pointer what it would do, "Undo: Move
  card (Ctrl+Z)" (`store.undoLabel`, `store.redoLabel`); its name stays "Undo (Ctrl+Z)". At 480 px and under the
  two leave the bar and are the first two rows of the "⋯" menu, in the same words ("Undo: Move card"), switched
  off when there is nothing to take back.
- **Who gives way in a tight bar.** The name of the file in its chip first of all, from its 26 characters down to 60
  px (the title of the chip has it whole, and the words of the chip, "Saving paused", are never cut); then the
  description of the board; then the filter field, from its 200 px down to 140 (the "Filter" button beside it keeps
  its words: its column is `max-content`, since a button with a least width, the 40 px of a finger, would shrink to
  that in a column left to itself); then the name of the workspace,
  which is cut short and, under 64 px, taken out; then the word of the "Group" control; the name of the board last.
  The first four are the style sheets' (`boards.css`, and the top-bar part of `board.css` for the chip and the
  field; the shrink factors are a million apart, because a name that loses a hundredth of a pixel shows its
  ellipsis). The "Group" control does not shrink: its word is whole, or it is folded away (`pf-folded`, set by
  `fitTop` in `render.js`) and the control is its icon in 42 px, the word still its name. It is folded when the
  workspace has left the bar and nothing has room left to give, and it is the first to come back, once the free room
  holds all of it with 20 px to spare. (As a shrinking item it took a share of what the description gave up, a hair,
  and that hair cut its word: "Gro…".) With the file not connected, "Group: Members" is whole from 1024 px up. The
  widest chip there is (a connected file with a long name, saving paused) leaves the name of the board whole at 1024
  px, "Group" and "Group: Label" whole too, and "Group: Members" as its icon. Under 901 px the word is out of sight
  by the style sheet, the same way: clipped, never `display: none`, so that it stays what the control is called.
  `fitTop` looks when a width has changed, a layout after the style sheets have: for that one layout the box of the
  workspace keeps a least width (28 px in `boards.css`: what cannot shrink in it), so that the name of the board
  gives way and nothing lies over it, whatever takes the room (the text spacing of WCAG 1.4.12 too).

### Working in parallel

Several owners build at the same time, and a build bundles every module: a half-written file of one owner breaks
the build of all the others. So nobody builds in the repo.

1. Copy the repo to your private folder: `/bin/cp -rf <repo> <private>/repo`, then delete
   `<private>/repo/.git`. Edit, build (`node tools/build.mjs`) and test there.
2. Run your own tests and `m8-core` (it must keep passing unchanged) with `node tools/test.mjs <name> …` in the
   copy. Do not run the whole suite: the coordinator does, after putting everyone's work together.
3. When you are done, copy your own files, and only those, back into the repository with
   `/bin/cp -f`, and list them in your report.

### What every second-round owner does

Read, in this order: this document; `docs/API.md` (the engine surface); "Rules for everyone" in
`docs/INTERNALS.md` (never pipe output through `head` or `tail`: it hangs on this machine; `cat` is aliased, use
the Read tool; absolute paths; no state-changing git commands; the build's module rules); then the first slice as
built: `src/app/board/render.js` (the context), `dom.js`, `popover.js`, `model.js`, `actions.js`, `state.js`,
`lists.js`, `src/css/tokens.css` and `src/css/board.css` (reuse its classes: `pf-btn`, `pf-primary`, `pf-quiet`,
`pf-icon-btn`, `pf-input`, `pf-menu-item`, `pf-chip`, `pf-badge`, …), and `tests/browser/m8-core.test.mjs` (its
first 300 lines hold the helpers a board test needs: copy the patterns into your own test file). The earlier
plugin, `/home/necro/code/offidia/plugins/kanban/main.js`, is a read-only reference for behaviour worth keeping.

Deliver:

- Your modules, built to the twelve rules above and rule 13, looking like they belong to the first slice: same
  type scale, spacing, radii, shadows and tokens, in light and dark.
- A Node test `tests/unit/m8-<topic>.test.mjs` for your actions module against a real store (see
  `tests/unit/m8-actions.test.mjs`): every action is one labelled transaction, a no-op makes none, one undo
  restores, nothing throws on a record that has gone.
- A browser test `tests/browser/m8-<topic>.test.mjs` that opens the built file with `{ view: 'board' }`, linked to
  the stand-in file, and drives every feature of yours with real pointer and keyboard input. It also covers: the
  same feature by keyboard alone; an outside change while your surface is open (`store.tx` from the page stands
  in for another tab) and its record being deleted; a read-only workspace (nothing that writes is offered);
  hostile text (`<img src=x onerror=…>`, quotes, very long words) shown as text; no console errors, no browser
  dialogs, no `innerHTML` in your sources; the file saved once per action.
- Screenshots of every surface of yours in your private folder, at 2560×1285 dark, 1280×800 light and 360×740
  dark. Look at each one with the Read tool and fix what looks wrong before you report.
- Proof that your tests can fail: break your module in a second scratch copy and show the red lines.

Report: files with line counts; the hooks you set and the hooks you call; your `data-test` names; what you could
not build and why; every change you need in a frozen or foreign file (exact text); the screenshot paths with
what each shows; test counts from three runs in a row.

## Third round: the modules together

The second round built each module against stand-ins for the others. This round proves them together, in the built
file with every module in it, and fixes what that turns up. Same way of working as before ("Working in
parallel"): a private copy, your own tests there, and only your own files copied back.

| Owner | Writes | May also change (to fix what its tests find) |
| --- | --- | --- |
| flows | `tests/browser/m8-flows.test.mjs` | `keys.js`, `menus.js`, `filter.js`, `labels.js`, `due.js`, `dialog.js`, `actions-card.js`, `actions-labels.js`, `actions-list.js`, `keys.css`, `menus.css`, `labels.css`, `dialog.css` |
| outside | `tests/browser/m8-outside.test.mjs` | `lists.js`, `drag.js`, `archive.js`, `boards.js`, `actions-archive.js`, `actions-board.js`, `actions-canvas.js`, `board.css`, `archive.css`, `boards.css` |
| safety | `tests/browser/m8-safety.test.mjs`, `tests/unit/m8-safety.test.mjs` | `markdown.js`, `markdown.css`, `filesheets.js`, `filemenu.js`, `filebar.js`, `filewords.js`, `actions-file.js`, `filemenu.css` |
| a11y | `tests/browser/m8-a11y.test.mjs` | nothing: fixes are handed over as patches |
| look | nothing in the repo: a report with screenshots | nothing: fixes are handed over as patches |
| build | `tools/build.mjs`, `tests/unit/m0-build.test.mjs` | nothing else |

The coordinator keeps `render.js`, `dom.js`, `popover.js`, `state.js`, `model.js`, `actions.js`,
`src/css/tokens.css`, `src/css/order.txt`, `tests/lib/*`, `tests/browser/m8-core.test.mjs` and the documents.

A fix in a file that is not yours is handed over as a patch: `diff -u` of the file in the repo against the file
in your copy, saved as `<private>/patches/<file name>.patch`, with one line in your report saying what it fixes
and which of your assertions fails without it. Keep such patches small: another owner may be changing the same
file.

A test of this round uses no stand-ins: real pointer and keyboard input on the built file, what happened read from
`window.planfile.store` and from the page. Speeds and durations are measured by the clock of the page
(`performance.now()` inside `page.evaluate`), never by the clock of the test, and nothing is asserted about a fixed
sleep: the whole suite runs these files side by side on a busy machine, and a test that passes alone and fails
there is a broken test.

## Fourth round: extension points, then the extras

The extras (members, comments, estimates, covers, templates, repeating cards, start dates, swimlanes, selecting
several cards) all want room on the same surfaces: the card tile, the list header, the card dialog, the card menu,
the shortcut table, the filter. So that each can be built by its own owner without eight people editing
`lists.js`, those surfaces first learn to show **parts** that other modules hand them.

### `ctx.parts`

The screen makes `ctx.parts = { tile: [], list: [], dialog: [], cardMenu: [], listMenu: [], keys: [], filter, text: [],
lanes: [] }` before any module is mounted. A module adds its parts once, when it is mounted: `ctx.parts.tile.push({ … })`. The
surface that shows them reads the array when it paints or opens, never earlier, so the order in which modules are
mounted does not matter (the same idea as `ctx.menu`).

Every part is a plain object with a `key` (unique in its array, lower case, the module's own word) and an `order`
(a number; parts are shown by `order`, then `key`; the built-in pieces of a surface count as 0 to 100 in steps of
10, so 15 goes between the first and the second). The functions of a part are called during a paint: they are
quick, they never write to the store, they never throw for a record that has gone (they return `null`), and they
build nodes with `dom.js` like everything else (rule 5).

The built-in pieces of a surface have keys too (the tile: `labels`, `due`, `desc`, `checks`; the dialog: `labels`,
`due`, `description`, `checklist` and its actions `labels`, `due`, `move`, `duplicate`, `archive`). A part that says
`replaces: 'due'` is shown in place of the built-in piece of that key, in its zone and at its place unless it gives
an `order` of its own: that is how the module for start dates and repeating cards draws the due badge as a range.
One part at most may replace a piece; a second one is ignored and a test says so.

| Array | Shown by | A part is |
| --- | --- | --- |
| `tile` | `lists.js` | `{ key, order, zone, sig(card), paint(card, view) }`. `zone`: `cover` (a band across the top of the tile, above the labels), `flag` (in the row of label chips), `badge` (in the row under the title, with the built-in badges), `face` (at the right end of that row). Within a zone the parts and the built-in pieces stand by `order`: see "Tile and list parts as built" below. `sig(card)` gives a short string of everything the part's look depends on besides the card record itself (for example the ids and stamps of the members it shows); the canvas draws the tile again only when the card record or a `sig` changes. `paint` gives a node or `null`. `view` is `{ now, day, frozen }`. |
| `list` | `lists.js` | `{ key, order, zone, sig(list, shown, all), paint(list, shown, all, view) }`. `zone`: `head` (next to the card count) or `foot` (next to "Add a card"). `shown` are the cards of the list in view, `all` the cards on it whatever the filter. A collapsed list shows its `head` parts on the strip. |
| `dialog` | `dialog.js` | Zone `top` (a band across the top of the dialog, above the title: a cover, a notice), zone `meta` (a labelled box in the row of Labels and Due date) and zone `main` (a section with a heading, below the description): `{ key, order, zone, title, icon, build(api) }`, where `build` gives `{ el, update() }` or `null`; it is called once when a card is opened, `update()` after every paint while it stays open, and `api` is `{ cardId, card(), frozen(), close() }`. Zone `action` (a button in the Actions column): `{ key, order, zone: 'action', label, icon, popup, can(card), run(cardId, buttonEl) }`. |
| `cardMenu`, `listMenu` | `menus.js` | `{ key, order, rows(id, menu), rule, readOnly }`. `rows` gives a row, an array of rows, or `null`, made with `menuItem` of `popover.js`. It is called when the menu opens and again whenever the open menu is brought in line with the store, so a row reads as the store has the record now; give every row a `data-test` of its own, because that is how the keyboard stays on a row that is made again. `order` among the built-in rows: in the card menu Open card is 10, Labels… 20, Due date… 30, Move… 40, Move to top 50, Move to bottom 60, Duplicate 70, Mark as done 80, Archive 90 (under a line); in the list menu Add a card is 10, Rename list 20, Copy list 30, Move all cards to… 40 (under a line), Sort by… 50, Card limit 60, the done rule 70, Move list left and right 80, Collapse list 90, the three archive rows 100 (under a line). A part with the number of a built-in row comes after it, and nothing comes between the rows of one number; a part without an `order` comes last, as in the dialog and the filter menu; the second views of the list menu ("Move all cards to…", "Sort by…") show no parts. `rule: true` draws a line above the part's rows, unless they are the first of the menu. `menu` is `{ anchor, close(refocus) }`: `menu.close(true)` closes the menu and gives the focus back to its button; it closes nothing when the menu is closed already. A row that opens a popover of its own in place of the menu ("Members…") does `const at = menu.anchor; menu.close(false); ctx.layers.open(at, build, opts)`: `menu.anchor` is the element that outlives a redraw (the tile of the card, the "⋯" of the list). The popover hangs under it, where the label picker opens from the card menu (under the left edge of the tile, not under the quick-edit button the menu hung on), it stays through a redraw of the card, and Escape there gives the focus back to the card or the list button. In a read-only workspace a part is asked only if it says `readOnly: true` (a menu left without a row does not open; a toast says why). A part that throws is left out and named once in an error toast; the rest of the menu works. |
| `keys` | `keys.js` | A row of the shortcut table, in the shape the built-in rows have: `{ id, group, text, keys, on, can(), run(cardId, tileEl) }`. `group` is `card` or `board`; `on: 'card'` means it needs a focused card. It appears in the shortcuts sheet. No two rows share a key: a test holds that for the table with every module mounted. |
| `filter` | `filter.js`, `model.js` | A facet: `{ key, order, title, options(), test(card, values) }`. `options()` gives `[{ value, label, color, icon, el }]` as the store has them now; what the user picked is kept in the filter as `filter.more[key] = [values]`; `test` says whether a card passes for those values. `ctx.parts.filter` is the array `FACETS` that `model.js` exports, and `matches()` asks every facet with picked values, so the canvas, the keys and the counts follow without knowing about it. A value that is no longer among the options is dropped. |
| `text` | `model.js` | `{ key, strings(card) }`: more text of a card for the filter field to search (the bodies of its comments, the names of its members). `ctx.parts.text` is the array `TEXTS` that `model.js` exports. |
| `lanes` | `lists.js` (step B) | A way to group the board into rows: `{ key, order, title, lanes(), of(card), put(t, cardId, laneId) }`. `lanes()` gives `[{ id, title, color }]` in order, the last one being the lane for cards that belong to none; `of(card)` the id of the one lane the card is shown in; `put` is called inside the transaction of a drop into another lane, or of a card made in a lane, with that transaction as `t` (the first argument, as in `markDone(t, …)` and `each(t, id)`: a transaction cannot be opened inside another), and makes the card belong there (sets the label, the member) by `t.update`; it reads the card with `t.get`. A `put` changes as little as shows the card in that lane: it takes off what the card was shown under and whatever of the card stands before the new lane in the order of the lanes, adds the new one and leaves the rest (a card of Alice and Dana dragged from Alice's lane into Bob's is Bob's and Dana's); into the last lane it takes off all of them. When it took off more than the one thing the card was shown under, the module of the part says so itself, in one toast with Undo (`ctx.sayUndo`) raised a frame after the step, as the dates module does for the next card of a repeating one; several cards in one step make one toast that counts them. The id of the last lane is the part's own choice. |

For the author of a part of the card dialog (`ctx.parts.dialog`):

- **When.** The dialog reads the array each time it goes on show for a card: when a card is opened (also from
  inside an open dialog) and when Duplicate hands the dialog to the copy. Every part is then built afresh for that
  card; `update()` runs right after `build` and after every paint. A part pushed while a card is open is there from
  the next opening.
- **Order.** The built-in pieces count per zone: the boxes `labels` 10, `due` 20; the sections `description` 10,
  `checklist` 20; the actions `labels` 10, `due` 20, `move` 30, `duplicate` 40, `archive` 50. A part with the order
  of a piece stands right after it, one without a number last. A key stands once in a zone (a box and an action
  may share one, as `labels` and `due` do); a second part of that key is left out.
- **`replaces`** names a piece of the part's own zone. A part that gives no zone stands in for the action of that
  key if it has `run`, for the box or section if it has `build`. The piece is then not in the page at all, so the
  part may carry its `data-test` names. An action cannot, because the dialog makes its button: so the button of an
  action that stands in has the name of the action it replaces (`dialog-act-due` for `replaces: 'due'`, whatever
  the part's key, which is its `data-key`), and what presses the built-in action presses the part. No other button
  can have that name: the key of a piece stays taken in its zone while a part stands in for it. The first part in
  the array that names a piece gets it.
- **`api`**: `cardId`; `card()`, the record as the store has it now, or `null`; `frozen()`, whether the workspace
  is read-only; `close()`, which closes the dialog (and does nothing once the dialog shows another card).
- **What stands around `el`.** Zone `meta`: `div.pf-dlg-field`, the part's `title` as its quiet heading. Zone
  `main`: `section.pf-dlg-sec` with `icon` and `title` in its head and `el` set in under them; `build` may also
  give `tools`, a node or nodes for the right end of the head (buttons of class `pf-btn pf-quiet pf-dlg-small`).
  Zone `top`: `div.pf-dlg-band`, edge to edge above the title, cut to the round corners of the sheet. Each of the
  three carries `data-test="dialog-part"`, `data-zone` and `data-key`; an action is the button
  `dialog-act-<key>` (one that stands in: see `replaces`). A part hides its box by setting `el.hidden`; the row of boxes, the band and the Actions
  column go when nothing in them shows.
- **Classes for `el`** (`dialog.css`). In a box: `pf-dlg-value` on a `button` that shows what the card has there,
  as chips (`pf-chip`) or inside a `pf-badge`, and opens what changes it, with `data-empty="true"` for the quiet
  "Add …" target; on a `span` for a value that cannot be pressed; a field typed into in place is a `pf-input`
  (dimmed while `disabled`). In
  the band: `pf-dlg-notice` for a notice (a `span` of text, then its buttons); a cover needs a height and a
  background and nothing more. In a section: `pf-dlg-note` for a quiet line, `pf-dlg-link` for a button that
  reads as a link.
- **Focus.** `el` is never taken out of the page or moved while its card is on show: a field in it keeps its
  text, focus and caret through every paint. A popover hangs from the part's own button
  (`ctx.layers.open(buttonEl, …)`; an action is handed its button): closing it with `close(true)`, and Escape,
  give the focus back to that button, and the dialog stays open. When the button is hidden or gone by then (`can`
  turned false, the part threw), the dialog closes the popover and takes the focus itself; it never falls to the
  page.
- **What a button opens.** An action whose `run` opens a popover says so with `popup`: `'dialog'` for a picker,
  `'menu'` for a menu, which is the role of that popover. The dialog puts the word on the button it makes
  (`aria-haspopup`); an action that just acts gives none. A box that opens a popover sets `aria-haspopup` on its
  own button, with the same two words and never `"true"`, which announces a menu. The dialog's own openers (the
  list in the head, Labels, Due date, Move) say `dialog`.
- **Read-only.** Bands, boxes and sections are built in a read-only workspace too: they disable what writes
  (`api.frozen()`) or give `null`. An action is offered there only when its part says `readOnly: true`.
- **Text that was typed.** What is typed in the dialog and neither written nor thrown away by the one who typed
  it is kept for its card while the page lives, and a quiet line offers it when the card is opened again
  ("Keep editing", "Keep writing", "Discard"): a description, a comment, a new checklist item. A checklist
  item that is being edited is saved when the dialog closes; but when the dialog has to close under it (the
  card was deleted, its board archived) nothing is written: the text is kept for that item, and offered under
  it when the card is back. Text for an item that is gone by then is offered as a new item. A title or another
  short value that is half typed is saved by the closing dialog as a blur saves it, also then, and goes with a
  card that was deleted (left so by decision).
- **Failures.** A part whose `build`, `update` or `can` throws is left out of the dialog, and an error toast says
  so once; a piece it stood in for comes back in its place. A `run` that throws or rejects is said in an error
  toast like any failed action; the button stays.

Selecting several cards is state of its own, kept by `select.js` and offered as `ctx.selection`:
`{ ids(), has(id), toggle(id), set(ids), clear(), onChange(fn) }`, with `ids()` in board order. Nothing else
keeps a selection. A module that acts on "the card" from the keyboard or a menu acts on that card only; the bar
that `select.js` shows is what acts on all of them.

#### Where the extras meet (step B)

Seven modules are built at the same time and meet only when they are put together. What one needs of another is
written here, and nowhere else; a module works whether or not the other one is there.

**Names.** Every part gives an `order` (the defaults differ from surface to surface). The keys are given out:

| Module | Part keys | Shortcut rows (id: key) | Hooks, state |
| --- | --- | --- | --- |
| members | tile `members` (zone `face`), dialog `members` (box and action), cardMenu `members`, filter `members`, text `members`, lanes `member` | `members`: `m` | `openMembers()`, `memberPicker(cardId, anchorEl)`, `memberFace(memberOrId, { size })`, `memberName(memberOrId)`, `membersOf()`; `ctx.state` key `me`: the id of the member this browser is, or null |
| comments | dialog `comments` (zone `main`), tile `comments` (zone `badge`), text `comments` | | reads `me`; calls `memberName(id)` and `memberFace(id)` |
| covers | tile `cover` (zone `cover`), dialog `cover` (band and action), cardMenu `cover` | | `coverPicker(cardId, anchorEl)` |
| estimates | dialog `estimate` (box), tile `estimate` (zone `badge`), list `estimate` (zone `head`), listMenu `estimate` (order 65: "Estimate unit…") | | `ws.settings.estimateUnit` |
| templates | tile `template` (zone `flag`), dialog `template` (band and action), cardMenu `template`, list `template` (zone `foot`), filter `templates` | | `templatePicker(listId, anchorEl)` |
| dates | tile `dates` and dialog `dates` (box and action), each `replaces: 'due'` | | `duePicker(cardId, anchorEl)` stays the hook, and opens "Dates"; the row of the card menu (`card-menu-due`) reads "Dates…" and the shortcut row `due` (`d`) "Dates", under the names they had |
| lanes | lanes `label` | | `ctx.state` keys `lanes` and `lanesFolded`; the "Group" button; `ctx.lists.lanes()`, `ctx.lists.carry(cardId, listId, dy)` |
| select | cardMenu `select` (order 78, between Duplicate and the done row: the rows `card-menu-select`, and on a selected card `card-menu-selected`) | `select`: `x`; `select-to`: `Shift+x`; `select-all`: `Ctrl+a`; `select-bar`: `a` (to the bar of actions and back, while cards are selected; the row is always listed, and with nothing selected a note says so) | `ctx.selection` |

No other module takes a shortcut key this round. A test that makes up parts or rows uses keys and ids that begin
with `made-`.

**One rule for done, one for a move** (`actions.js`, the coordinator's; unit tests in `tests/unit/m8-many.test.mjs`):

- `markDone(t, store, cardId, done, { now, was })`, inside a transaction, is the ONE place a card becomes done or
  not done. The dates module fills in there what follows from it (the next card of a repeating one, made with
  `cardPlan` and `makeCard`), and so every way of finishing a card behaves the same without any module knowing:
  the tick, the menus and Space (`setCardDone`), a move into a list that completes its cards (`placeCard`), and
  several cards at once. `was` is where the card lay before the transaction moved it (`placeOf`: `{ list, before }`),
  or null when it was not moved: the next card of a repeating one goes there.
- `placeCard(t, store, cardId, drop, { now, was })`, inside a transaction, is the ONE place a card enters or leaves a
  list: it moves the card and applies the done rule of the two lists through `markDone`.
- `setCardsDone(store, ids, done, { now })`: "Mark 3 cards done", one transaction. The bar of `select.js` calls it.
- `moveCards(store, ids, listId, beforeId, { filter, now, each })`: "Move 3 cards", one transaction; the cards land
  together in the order of `ids`, in front of the visible card `beforeId` (null: the end). The bar of `select.js`
  calls it ("Move…"), and so does the canvas when several selected cards are dragged; `each(t, id)` is how the
  canvas calls a lane's `put` in the same transaction. Nobody writes a second one.
- A module that marks or moves cards in a transaction of its own (archive, a list's "Move all cards") calls
  `markDone` and `placeCard` there too, never `t.update(id, { done })` by hand.
- A card made from another card is made with `cardPlan` and `makeCard`. What a copy must not take over is said by
  the one who copies, in `over`: a card made from a template is no template, not done, has no dates and no repeat
  rule; the next card of a repeating one keeps the rule, which the done one loses. A template never repeats:
  `markDone` makes no next card for a card whose `template` is true.

**Dates** (`due.js`, `actions-dates.js`). `start` and `due` of a card are dates of the registry. Its repeat rule is
the small object in `recur`: `{ unit: 'day' | 'weekday' | 'week' | 'month' | 'year', every: 1 or more }`, to which the
module adds `day` (29 to 31) for `month` and `year` while a due date had to stop short of the day the series aims at
(monthly on the 31st: February's card is due on the 28th and carries `day: 31`). Anything else in `recur` reads as
"Never" (`ruleOf`) and is left as it is until the user chooses.

- `setDates(store, cardId, { start, due, recur })` writes them in one transaction; a key that is left out is left
  alone. It writes nothing, and answers false, for a start after the due date. The rule hangs on the due date: it
  goes when the due date is removed, and a rule on a card without a due date does nothing.
- `nextOf(store, card, now)` is what `markDone` asks: the fields of the next card, or null (no rule, no due date, a
  template, an archived card). The next due date is the first of the series after the old one that lies after
  today; the start date keeps its distance; the done card keeps its dates and loses the rule.
- The next card is told in a toast with Undo ("Done. The next one is due Jan 3."), from the change event, whoever
  finished the card. It is said a frame after the step: after what the action itself says ("Card moved to …"), so
  that it is the Undo toast that stays, and not at all when another change was made here in between.
- A date is the day its text names, or none. A file may hold the 31st of February or 25 o'clock (the registry takes
  a day up to the 31st in every month and does not look at the time): `dueInfo` of `model.js` and `isDate` agree
  that such a text is no date, so the tile, the dialog, the picker, the filter, the sort and `nextOf` read the card
  as one without that date, and nothing is written to mend it ("Save" writes the fields that were touched, "Remove"
  what the picker shows). A real day in a year below 100 is that year (not 19xx); `due.js` writes a year below 1000
  with four digits ("Dec 27, 0026"), as a date field does: a year typed with two digits is kept as that year.
- The picker opened on a tile (card menu, the key d) closes when its card is no longer on the board in view:
  deleted, archived, its list archived, moved to another board, or the board itself archived. What was typed in it
  goes as Escape lets it go, no toast is said, and a keyboard that was in it goes to the card that took the place.
  A filter that hides the card does not close it. Opened from the card dialog, it stays as long as the dialog does.

**The selection** is `ctx.selection = { ids(), has(id), toggle(id), set(ids), clear(), onChange(fn) }`, made by
`select.js` when it is mounted; `ids()` answers in board order (lists left to right, cards top to bottom), and holds
only cards that are on the open board, on the canvas and in view. On a board drawn in swimlanes it asks
`ctx.lists.lanes()`: the order is that of the page (a list's cards lane by lane, which is also what Shift with a
click or with `x` goes by), and the cards of a folded lane, which have no tile, are not in view and leave the
selection as those of a collapsed list do.

- The canvas reads it and never writes it: when the card that is picked up `has()` and `ids().length > 1`, all of
  `ids()` travel (the ghost shows the count) and land through `moveCards`. After the drop they are still selected.
- `select.js` marks tiles after each paint (`ctx.onPaint`): `data-selected="true"` on the tile, which `select.css`
  shows as a ring, a tint and a tick in the lower right corner (a tile that its cover fills keeps its fill: it gets
  the ring and the corner in the colour of its text). It hears a click with Ctrl, Cmd or Shift on `ctx.lists.el`
  in the capture phase and stops it there, so the canvas never opens the card for such a click; a plain click is
  the canvas's and opens the card.
- Touch: a long press picks a card up (350 ms; that is the canvas's and stays so). Selecting on touch starts from
  the card menu, with the row "Select" (`cardMenu` part `select`); while anything is selected, a tap on a card
  toggles it and does not open it.
- The bar of `select.js` stands under the canvas, which is shorter while the bar is up, and keeps room under
  itself for the toasts; its pickers open upwards. In a window up to 440 px high (a phone on its side) the bar is
  one row, its actions scrolling sideways between the count and "Clear" with a shade at the edge that has more
  behind it (a swipe moves the row, Tab brings the action it reaches into sight, and so does a wheel that only
  turns up and down), and room is made only while a toast is up, so that cards can be seen above the bar. The
  keyboard gets to it with the key `a` (and back to its card
  with the same key), or, on a selected card, by the second row of the part in the card menu, "N cards selected…"
  (`card-menu-selected`): with the single-key shortcuts switched off that row is the way there, since every card
  is a stop for Tab. A known limit: with the single-key shortcuts switched off the keyboard selects card by card (the
  row "Select" of the card menu) and all cards of the view (`Ctrl+a`), and has no range: "from the card selected
  last to this one" is the key `Shift+x`, one character, which the switch turns off with the others (the sheet
  marks it "off").
- For several cards the bar of `select.js` has pickers of its own, built from the store's records: "Labels…",
  "Members…" (offered when `ctx.hooks.memberPicker` exists; it reads `member` records and writes `assignees`; its
  rows stand in the order of `ctx.hooks.membersOf()`, each with the face of `memberFace` and the name of
  `memberName`) and "Due date…" (a day and a time for all of them, or none). It never drives a single-card picker.
  "Move…" and "Due date…" are dialogs: Tab stays inside them, and Escape closes a picker with the keyboard back on
  its button. A name that is cut in a row is whole in a title on the name; a name that a toast quotes is cut
  between two characters as a reader sees them (`clip` of `actions-select.js`). A due date is
  written to each card as `setDates` would write it to one (`datesPatch` of `actions-dates.js` says what that is,
  without writing), all in one transaction: a card that starts after the day is left as it is, and the toast says
  how many were left out and why; a repeat rule goes with its due date; start dates stay. What a card holds as its
  due date and is no date (`isDate` of `actions-dates.js`: the 31st of February, 25 o'clock) is none to the bar:
  it is not shown, "Remove due date" is not offered for it and leaves it as it came, and a date that is set goes
  over it.

**Swimlanes**, as built (`lists.js`, `drag.js`; the rules that need no page are in `actions-canvas.js`, with unit
tests in `tests/unit/m8-canvas.test.mjs`; the browser tests are `tests/browser/m8-lanes.test.mjs`).

- **The choice** is interface state, per board: `ctx.state` key `lanes` is `{ [boardId]: part key }` (no entry:
  none). It is made with the "Group" button right of the filter in `ctx.slot` (`lanes-button`; it reads
  "Group: Label" while a grouping is on; popover `lanes-pop` with the rows `lanes-by-none` and `lanes-by-<key>`).
  At 600 px and under the button is gone and the choice is rows of the "⋯" menu
  (`menu-lanes-none`, `menu-lanes-<key>`: "Group cards: Label"). The choices are "None" and one row for every
  part of `ctx.parts.lanes`, by `order`. A chosen part that is not there, or gives no lanes, leaves the plain
  board; what was chosen stays remembered and holds again when the part is back. Which lanes are folded is the
  key `lanesFolded`: `{ [boardId]: ['<part key>:<lane id>'] }`.
- **What the canvas does with a lanes part** (its shape is in the table of the parts above). `lanes()` gives
  `[{ id, title, color }]` in order (`id` text, each once; `color` a label colour or null); the LAST one is the
  lane of the cards that belong to no other, whatever its id. `of(card)` gives the id of the one lane the card is
  shown in (anything else counts as the last lane). `put(t, cardId, laneId)` is called INSIDE the transaction
  `t` of a move or of "Add card", and only for a card that `of` puts in another lane (every card that is made in
  a lane is put); after it, `of` must answer `laneId`. `lanes()` and `of` are asked at every paint that looks
  at every tile, so they must be cheap and must not write. A part that throws counts as giving nothing.
- **The part `label`** is the canvas's own: one lane for each label in the order of the labels, then "No label"
  (id `none`). A card with several labels is shown once, under its first. `put` gives the card the label of the
  lane in place of the one it was shown under; so that it is then shown where it was put, it also loses every
  other label that stands before that lane, and keeps those after it (labels A, B, C in that order: a card with
  A and C put into B has B and C; one with A and B put into C has C; one with B and C put into A has A and C).
  "No label" takes every label off. The ids of deleted labels stay in the set. When a card lost more than the
  label it was shown under, the canvas says so a frame after the step, in one toast with Undo (key
  `labels-put`): "Also removed the label “Feature” from this card." (several are listed, each cut after 30
  characters; a label without a name is called as its lane is, “Purple label”), or, when the step moved several
  cards, "Also removed other labels from 2 cards.", which counts the cards that lost some. Nothing is said when
  another change was made here before the toast came up: its Undo would not mean that step any more.
- **The page.** The canvas carries `data-lanes="<key>"`. A lane has a header across the lists
  (`[data-test="lane"][data-lane]`, a child of the canvas, before the lists) with one button, `lane-fold` (the
  name, the colour as a dot; `aria-expanded`), and `lane-count`: the cards of the lane on the board ("2 of 5"
  under a filter). The name is one line, cut with an ellipsis where it is long; while it is cut, the whole of
  it is the `title` of the name (`pf-lane-name`), a direction mark that it leaves open closed there (by
  `closed` of `text.js`); a name that
  fits has no title, and the button says "Fold this lane" all over. Every open
  list has a cell for every lane that is not folded
  (`[data-test="lane-cell"][data-lane]`, `role="group"`, named after the lane) with its own `list-cards` box and
  its own "Add a card". The headers of the lists stay on top while the lanes scroll under them: in lanes the
  canvas scrolls both ways and a list does not scroll by itself. They are one row, as high as a header of one
  line, or of two while the canvas carries `data-tall` ("The header of a list", below); the first lane starts
  8 px under it. A lane that shows no card is slim
  (`data-empty`) and still takes a drop. A folded lane (`data-folded`) is its header alone: its cards have no
  tile, and the header takes a drop. A collapsed list stays a strip through all the lanes (on a phone: its bar
  on top, its column empty, and still a place the canvas comes to rest on). The headers of the lanes pass behind
  a strip, so the header of a lane begins where the first open list does (where no list is open: at "Add
  another list"): under the strips of the lists collapsed before that one its button could not be pressed. The
  style sheet ties the header to that list by itself (`anchor-name` on the first open list, `anchor()` for the
  left edge of `pf-lane`); nothing is counted or measured for it. A strip BETWEEN open lists still passes over
  the name of a lane, which stays at the left edge while the board is scrolled sideways, for the 44 px of
  travel the strip is wide. Tile parts, list parts, the filter,
  the counts and the card limit are what they are without lanes; "No matching cards" is not shown in lanes (the
  counts of the lanes say it). The rows are lined up by the style sheet alone, from three inline values
  that are worked out from counts (`grid-template-rows` and `grid-template-columns` on the canvas: how many lanes
  and lists there are; `grid-row-start` on headers and cells: which row): no paint measures anything.
- **Adding.** "Add a card" of a cell makes its cards in that lane: `addCards(store, listId, titles, { now, each })`
  with the part's `put` in `each(t, id)`, one "Add card". `n` on a card opens the one of that card's cell;
  `ctx.lists.openComposer(listId, laneId)`. A card made from a template is NOT put (its button stands in the bar
  under the last lane, one for each list, and names no lane): the card carries the labels and the members of its
  template and is shown in the lane they give it.
- **Dragging a card.** The gap stands in the cell under the pointer: the list nearest sideways, the lane whose row
  the pointer is in. A drop is ONE "Move card" (`moveCards`, with the part's `put` in `each`), so one Undo takes
  back the move and the label. In its list the card goes in front of the next card of that cell; at the end of
  the cell, right behind its last card, whatever cards of other lanes follow in the list; where the lane shows
  no card in that list (an empty cell, a folded lane, a strip), a card of that list keeps its place and one from
  another list goes to the end. Dropped where it was picked up, nothing is written. Near the upper and lower edge
  the canvas scrolls under the pointer. A list is dragged by its header and moves through all the lanes. A lane
  can go while a card is in flight (its label or its member is deleted elsewhere); the canvas is not repainted
  during a drag, so the lane is still drawn. A drop into it, with a label lane and a member lane alike, is a drag
  given up: nothing is written, the note "That lane is gone." says why, and the repaint that follows shows the
  lanes that are left and the card where it was.
- **Several cards as one.** When the card that is picked up is one of several that are selected, all of
  `ctx.selection.ids()` travel: the copy under the pointer carries `[data-test="drag-count"]` with their number
  (and `data-many`), the other tiles are taken out of the way (`data-away`), and they land together, in board
  order, through `moveCards`: "Move 4 cards", one Undo, in lanes each one `put` into the lane of the drop. The
  selection is read when the drag starts and never written; without `ctx.selection` nothing changes.
- **Keys** (`keys.js`, which asks `ctx.lists.carry`). Up and Down walk the tiles of a list in the order of the
  page, so they go on from one lane into the next (a folded lane is passed over); Left and Right go to the next
  list as always. Shift+Up and Shift+Down change places with the neighbour INSIDE the lane; at the edge of its
  lane the card goes into the next lane that is not folded (down: in front of the first card that lane shows in
  this list; up: behind its last; into an empty cell: the card keeps its place in the list), with the part's
  `put`, as one "Move card". Shift+Left and Shift+Right keep the lane, and the place in it. At the edge of the
  board nothing happens. No new shortcut key. The card that moved is brought into view when the step is drawn, a
  frame later, and has the keyboard if the keyboard is still on its tile then (or on nothing). After Tab the
  keyboard stays where Tab took it: on a control of that card (its tick) the card still comes into view, anywhere
  else nothing is done.
- **For other modules.** `ctx.lists.lanes()` is null without a grouping, else
  `{ key, ids, folded(laneId), has(laneId), of(card), put(t, cardId, laneId), shown(listId) }` (`shown`: the cards
  that list shows, in order, as `[{ id, lane }]`; `has`: whether the part still gives that lane, asked at that
  moment, where `ids` are the lanes of the last paint). `ctx.lists.carry(cardId, listId, dy)` is the keyboard
  move above (null without a grouping).

**The header of a list**, as built (`lists.js`, `board.css`; measured in `tests/browser/m8-sizes.test.mjs`, "list
headers", and in the scenario "heads" of `m8-lanes`). The name keeps its room first.

- The tools of a header (the parts of zone `head`, `list-count`, `list-collapse`, `list-menu`) stand in one box,
  `pf-list-tools`, at the right end of the first line, at the same height in every list.
- A name that fits beside them stands there: one line, 44 px (48 where a finger points: the buttons are 40 px).
  A name that does not fit takes the line under them, from the left edge, the whole width of the list: two lines,
  76 px (88). Only what does not fit on that line is cut, with an ellipsis; the whole name is the `title` of
  `list-name`. A header is never more than two lines.
- In a list of 272 px that line holds 244 px of text. As the tests measure it, "Waiting for the customer" (24
  characters) needs 198 px: it is whole under a sum of estimates, "1 of 6" and the two buttons. Beside them a
  name has 57 px there, which is why it is not broken into that room: two lines of it hold 113 px.
- The field a list is renamed in takes the place the name had (`data-edit` on the `h2`: `own` for the line under
  the tools, `beside`): nothing moves when it opens.
- A collapsed list is laid out as before (on a strip and on the bar of a phone the box of the tools is no box:
  `display: contents`).
- All of it is the style sheet's: the header is a flex box that wraps upwards, so the name, first for a reader and
  for the Tab key, is the lower line. Swimlanes alone need the script: there the headers are one row of the grid,
  as high as a rule says (`--pf-head-h`), so the canvas carries `data-tall` while the name of an OPEN list stands
  on its second line, and every header is then two lines high (one of a single line has it at the top). No paint
  measures for it: a `ResizeObserver` on the names tells when one has moved to the other line.
- In forced colours the edge of a header in lanes is an outline drawn inside it, which takes no room from its lines.

**Who this browser is** (`me`) is interface state, set in the Members sheet ("This is me"), or by the name that is
picked under "Who are you?", which the member picker of a card asks when "Assign to me" is pressed and this browser
is nobody yet. The comments module reads it when a comment is posted (`author`) and shows a comment's author by the
member record; with no `me`, a comment has no author and shows none. Neither module imports the other.

**A member on the surface of another module** (the author of a comment, the rows of the bar of the selected cards)
looks and is called as the members module shows it, through three hooks of `members.js`; each reads the store when
it is called, and takes a member record or an id. `ctx.hooks.memberFace(memberOrId, { size = 24 })` gives a new
element: the face as a tile shows it (the initials on the colour of the member, the name in its `title`), 20, 24 or
32 px wide, hidden from assistive technology, so the caller puts the name beside it as text; for whoever is no
member now (a deleted one, an id that never was one) it is the neutral face, a plain person.
`ctx.hooks.memberName(memberOrId)` gives the name as it is shown: the name, "(no name)" for a member without one,
the name a deleted member had for as long as its record is kept, `null` when nothing is known.
`ctx.hooks.membersOf()` gives the live member records in the order members are listed in everywhere (by name,
case and accents ignored, two of one name by id). A name that goes into a sentence or a tooltip of a module's own
is that module's to cut and to close (a name can leave a mark open that turns the writing around).

**The author of a comment** is shown through two of those hooks, asked by the id: `memberName` gives the name,
`memberFace` the face, which stands in front of the name. The comments module makes the face again whenever the
record of the author is another one (renamed, recoloured, deleted, brought back). Beside the name of a deleted
member a tooltip says "…, no longer a member"; what the name left open of the marks that turn the writing is closed
in front of the comma. A comment without an author, or of whose author nothing is known (the deleted record was
purged; the id never was a member), shows no name and no face. Without the two hooks (rule 13) a comment shows the
name on the record of its author, and no face.

**"edited" on a comment** means that its text was written again after the comment was made, an Undo of an edit
included: the old text is back and the comment still says "edited", with the time of the Undo (`commentTimes` in
`actions-comments.js` reads the stamps, and the record holds nothing that tells the two apart). Left so by
decision; both `m8-comments` tests pin it.

#### Tile and list parts as built (`lists.js`)

- **Where it stands.** The built-in pieces count: label chips 10 (zone `flag`); due badge 20, description mark 30,
  checklist 40 (zone `badge`). A part with `order: 25` stands between the due badge and the description mark, one
  with no `order` counts as 100, behind them. A part that `replaces` a piece needs no `zone`; of two that
  replace the same piece the first by `order` and `key` is shown and the other is left out, its `sig` too. The mark
  "Not in the filter" is always last.
- **Its box.** Each zone has a wrapper with a `data-test`; a tile zone with nothing in it has none, so a tile on
  which no part shows anything is, element for element, the tile it was (`m8-sizes` compares the pictures).

  | Zone | Wrapper | What a node may count on | Class to use |
  | --- | --- | --- | --- |
  | `cover` | `card-cover` | the full width of the tile (256 px in a list of 272), flush with its top, clipped to its corners; covers stack | `pf-cover`: a block 32 px high, an `img.pf-cover` 96 px (cropped to fill), `data-color` for a label colour |
  | `flag` | `card-flags` (the row of label chips) | a row that wraps, 20 px a line, 4 px apart | `pf-flag`: a pill 20 px high, 12 px bold, cut with an ellipsis at the width of the tile; `data-tone` `danger`, `warn` or `ok` |
  | `badge` | the row under the title | a row that wraps, 12 px text in the muted colour, 20 px a line | `pf-badge`, the box of the built-in badges (an `icon()` and a text) |
  | `face` | `card-faces` | the right end of the badge row; more faces than fit wrap, still at the right | `pf-face`: a circle of 24 px with one or two initials, `data-color` for a label colour; give it a `title` |
  | `head` | `list-head-parts` | one line of 20 px left of the count, on the first line of the header: room for a number and a word. It has what that line has left beside the count and the buttons and is cut beyond that; the wider it is, the sooner the name of the list takes the line under it ("The header of a list"). On a strip it is written top to bottom like the name (`pf-badge`, `pf-flag` and plain text turn with it), on the bar of a phone across | `pf-badge` |
  | `foot` | `list-foot-parts` | one line of 20 px at the right of "Add a card", at most half the foot; under the composer while that is open; alone in the foot of a read-only workspace | plain text, `pf-badge` |

  A part shows, it is not operated: a tile is one control (it opens the card) and the header is the handle of its
  list, so a part puts no button, link or field there. What it offers to do goes into the menu or the dialog.
  Nothing is told by colour alone: a flag carries words, a face initials and a `title`, a cover a `role="img"` with
  an `aria-label` when it means something.
- **When it is asked.** A change to single cards (fields of a card other than its list, place or archived flag; its
  checklist items and comments) asks every `sig` for those cards only, and the list parts of their lists. Any other
  change, `ctx.schedule()`, a new day, and a change of the filter ask every `sig` once for every tile; `paint` is
  called for a tile only when its card record or a `sig` is not what it was. So a part whose look depends on
  anything else (a member's name, a setting, state kept outside the store) names it in `sig`, and a module whose own
  state changed calls `ctx.schedule()`. When the arrays hold other parts than at the last paint, every tile is drawn
  again. `shown` and `all` are the canvas's own arrays (the same one when no filter is set): read them, do not keep
  or change them. `view` is `{ now: ms, day: today as toDateString(), frozen: read-only }`.
- **When it fails.** A function that throws has said nothing (no signature, no node); the part is named once in an
  error toast ("Part of the board could not be shown (key): …"), as the menus and the dialog name theirs, and where
  its `paint` failed in place of a built-in piece, that piece is shown. What `paint` gives that is no node is
  ignored. Left out altogether: a part without `paint`, with a zone or a `replaces` its surface does not have.
- **What it costs.** `m8-scale` mounts ten tile parts and two list parts on 5,000 cards and prints the cost. To ask
  them is cheap: a few µs of script a tile, within the noise of a whole paint (some 170 ms), and a change to one
  card asks each part once, for that card. What they show is what costs: their 4,000 covers, flags and faces make
  the page a fifth larger (70,905 elements to 84,350), and the browser's own work for a frame grows with it (38 to
  46 ms a frame under the wheel in that list).

Also new on the canvas in this round: after a drop with the pointer the focus is on the card that was dropped (on
the name of its list when that is collapsed, on the name of a list that was dropped), without a ring; and text
that was typed and has nowhere left to go is not dropped silently. The text of a composer whose list is gone moves
to the composer of the list that took its place, or waits for the next composer that is opened when no list or
the whole board is gone; a half-typed list name is quoted in the toast that says it was not saved. A board the
user leaves by their own choice still takes its drafts with it quietly.

#### The filter's parts as built (`filter.js`, `model.js`)

- A facet is a section of the Filter menu: its `title` as a heading, then one tick box for each option. The
  built-in pieces count as `labels` 10, `due` 20 and `done` (the row "Hide done cards") 90, and "Clear filter"
  is always last: an `order` from 21 to 89 puts a facet after Due date and above that row, which is where a facet
  belongs. A facet without an `order` comes last; of two with one `key` the first that was added counts; a facet
  whose `options()` is empty has no section.
- An option is `{ value, label, color, icon, el }`. `value` is a string, a number or a boolean, unique in its facet
  (it is remembered as JSON and compared with `===`). `color` (a colour name of the registry) shows the label as a
  chip of that colour, the way a label is shown; `icon` (a name of `dom.js`, or path data) stands in front. `el` is
  for what neither can show (the face of a member): a function that gives an element made with `dom.js`, into which
  the text of a file goes as text only. It is asked for whenever the row is drawn, and its element stands in front
  of the label in place of icon and chip (a row has one such thing: `el` wins over `icon` and `color`), hidden from
  assistive technology, for the label says the name. A function that throws, or gives anything but an element,
  leaves the row with its label alone. Give every option of a facet something of one width in front, or nothing, so
  that the texts line up.
- More than eight options fold: the first six and the picked ones show, then "Show n more". Put first what is asked
  for most ("Assigned to me", "No members").
- `test(card, values)` is called for every card of the open board at every paint while something is picked in the
  facet; `values` is the picked values, never empty. Answer true when the card passes for any of them. Facets are
  combined with "and", with each other and with the rest of the filter. Keep it quick: no walk through the store
  for each card.
- `options()` is called whenever the menu is drawn and, while values are picked in the facet, at every change of the
  store or of the interface state. A picked value it no longer gives is dropped from the filter at once, quietly.
- What is picked is remembered with the filter (`filter.more`). It survives a reload for a facet that is added
  while its module is mounted; a facet that is added after the first paint starts with nothing picked.
- A text part's `strings(card)` gives an array of strings, or null. It is asked only while the field holds a text
  that the card's own text does not have, once for each such card at every paint.
- `model.js` also exports `facetsOf()` (the facets in the order they are shown) and `optionsOf(facet)`.
- `data-test`: the heading `filter-facet` (`data-id` is the key), a row `filter-option-<key>` (`data-id` is the
  value as text, `aria-checked`), the row that folds `filter-fold` (`data-id` is the key).
- A test reaches the context by adding a line to a module's own mount function in the text of the built file it
  serves (`m8-filter` does so at `function mountFilter(ctx) {` and, for parts added by a later module, at
  `function mountKeys(ctx) {`).

#### Key rows as built (`parts.keys`)

`keys.js` reads the array at every key press and every time the shortcuts sheet is drawn, so a row may be handed in
at any time. A row is `{ id, group, text, keys, on, can(), run(cardId, tileEl) }` (`key` will do for `id`), and
optionally `order`, `groupTitle`, `repeat`:

- **`keys`** are names as a key press has them: a letter in lower case (`'m'`: what the key types, or the place of
  the key on a layout without Latin letters); a symbol as it is typed, never with Shift (`'+'`, `'?'`); or one of
  `Enter`, `Space`, `Escape`, `Backspace`, `Delete`, `Insert`, `Home`, `End`, `PageUp`, `PageDown`, the four
  `Arrow…` and `F1` to `F12`. `Shift+` goes in front of a letter or a named key (`'Shift+x'`), `Ctrl+` in front of
  any of these (`'Ctrl+a'`, `'Ctrl+Shift+a'`; Cmd counts on a Mac). There is no `Alt+`.
- **`on: 'card'`** means the keyboard has to be on a card or inside one, and `run` gets that card's id and its
  tile (`on: 'tile'`: on the card itself, not on a button inside it). Without `on` the row works anywhere, and
  `run` gets the focused card when there is one, else `null, null`. The name of the key that was pressed is its
  third argument. What it returns is ignored and the key counts as taken. A throw, or a promise that fails, becomes
  one error toast, and so does a `can()` that throws (once). A row that writes makes its one labelled transaction
  in `run`.
- **`can()`** says whether the row is available now (left out: always). A row that is not neither acts nor is
  listed, so a row that writes asks `!ctx.frozen()` there, and `ctx.board()` if it needs a board.
- **For free:** the key rests while somebody types, while a popover or a sheet is open, during a drag and on the
  diagnostics screen (a key with Ctrl too: in a text field `Ctrl+a` selects the text); pressed before the canvas
  has repainted after a change, it waits for the repaint behind the keys pressed before it; held down, it acts once
  unless the row says `repeat: true`; a key that is one character (with or without Shift: `'m'`, `'+'`,
  `'Shift+x'`) obeys the switch "Single-key shortcuts" of the sheet (interface state `singleKeys`, WCAG 2.1.4), and
  a named key or a key with Ctrl does not. A key is taken from the browser only when its row runs: while the row
  is not available, or the keyboard is not where `on` asks, `Ctrl+a` selects the page as ever.
- **In the sheet** the row is listed in its `group`: `card` or `board`, or a word of the module's own together with
  a `groupTitle`, which makes a group after the built-in four. Within a group rows go by `order` (the built-in
  rows count 10, 20, 30, …; a row without one counts 100), then by `id`.
- **No two rows share a key.** The built-in rows come first, then the handed-in ones by `order` and `id`: a key
  that an earlier row has stays with that row whether or not it is available now, and is left out of the later
  one, as is a name that is none of the above (`'M'`, `'Alt+m'`, `'Shift+?'`, `'Esc'`, `'Tab'`), a second row with
  the same `id`, and whatever lacks `id`, `keys` or `run`. Each is said once as an error on the console
  (`console.error('Planfile: the shortcut row "…" asks for the key …')`): for the rows handed in while the modules
  mount, as soon as all have mounted, whether or not a key is ever pressed; for a row pushed later, the next time a
  key of the board is pressed or the sheet is drawn. The test library listens for console errors from the first
  moment of a page, so a clash in the build turns every browser test red, and `m8-keys` checks the table of the
  build with every module mounted. Hand rows in when the module is mounted, not later, so that the check at
  mounting sees them.
- **Taken:** the four arrows, the same with `Shift+`, `Home`, `End`, `Escape`, `Space`, `Enter` (with Shift or Ctrl
  too: the canvas opens the card), `,` `.` `/` `?`, `e` `l` `d` `c` `n` `f` `b` `t`, and `Ctrl+z`, `Ctrl+y`, `Ctrl+s`,
  each with Shift too. `Tab` is the browser's, as are `Ctrl+f`, `Ctrl+p`, `Ctrl+r`, `Ctrl+t`, `Ctrl+w`, `F5` and
  their like: leave them alone. `Escape` stays the built-in row's (it lets go of the card) and cannot be a part's
  key: a module that has something of its own for Escape uses `ctx.layers.onEscape(fn)`, which is asked first. A
  module with a passing state, like a selection, registers it while that state lasts and takes it off after (with
  the function `onEscape` returns): as long as one is registered, Escape does not reach the board.

### Step A: the surfaces learn to show parts

| Owner | Files | Delivers |
| --- | --- | --- |
| canvas | `lists.js`, `drag.js`, `board.css`, `actions-canvas.js`, `tests/browser/m8-canvas.test.mjs`, `m8-scale`, `m8-sizes` | `parts.tile` and `parts.list` |
| dialog | `dialog.js`, `dialog.css`, `actions-card.js`, `tests/*/m8-dialog.test.mjs` | `parts.dialog` |
| menus | `menus.js`, `menus.css`, `actions-list.js`, `tests/*/m8-menus.test.mjs`, `tests/browser/m8-menus-card.test.mjs`, `tests/lib/m8-menus.mjs` | `parts.cardMenu`, `parts.listMenu` |
| keys | `keys.js`, `keys.css`, `tests/browser/m8-keys.test.mjs` | `parts.keys` |
| filter | `filter.js`, `model.js`, `tests/browser/m8-filter.test.mjs`, `tests/unit/m8-model.test.mjs` | `parts.filter`, `FACETS`, `filter.more` |

Each proves its side with parts made up in the test (a tile part that shows the card's number twice, a facet that
keeps cards with an even number), including: a part that returns `null`; a part that is added after the first
paint; two parts in one zone in the right order; a part whose `sig` changes while the card record does not; the
board at the three sizes with parts in every zone; and that a board with no parts looks and measures exactly as it
did (the scale numbers of `m8-scale` hold with ten tile parts mounted).

### Step B: the extras

Each is a module of its own, mounted in `FEATURES`, that adds parts and hooks; none edits a surface it does not
own. Its box in `docs/PROGRESS.md` is named beside it: every assertion that proves a claim of the box begins with
that id.

| Owner | Box | Files | Adds |
| --- | --- | --- | --- |
| members | X2 | `members.js`, `actions-members.js`, `members.css`, `tests/*/m8-members.test.mjs` | hooks `openMembers()`, `memberPicker(cardId, anchorEl)`, `memberFace()`, `memberName()`, `membersOf()`; state `me`; tile part (faces), dialog part and action, card-menu row, key `m`, facet `members`, text, lanes part `member` |
| comments | X3 | `comments.js`, `actions-comments.js`, `comments.css`, `tests/*/m8-comments.test.mjs` | dialog part "Comments" (zone `main`), tile badge, text |
| looks | X4, X5 | `covers.js`, `estimates.js`, `actions-looks.js`, `looks.css`, `tests/*/m8-looks.test.mjs` | hook `coverPicker(cardId, anchorEl)`; tile part `cover`, dialog part `top` and action, card-menu row; estimate box in the dialog, tile badge, list sum in the head; `ws.settings.estimateUnit` |
| templates | X6 | `templates.js`, `actions-templates.js`, `templates.css`, `tests/*/m8-templates.test.mjs` | hook `templatePicker(listId, anchorEl)`; tile flag, dialog notice and action, card-menu rows, list foot button, facet `templates` |
| dates | X7, X8 | `due.js`, `actions.js` (`markDone` only), `actions-dates.js`, `dates.css`, `tests/*/m8-dates.test.mjs` | the due picker becomes "Dates" (start, due, repeat); tile and dialog parts that say `replaces: 'due'`; the next card of a repeating one, made in the transaction that completes it, and the toast that says so |
| lanes | X9 | `lists.js`, `drag.js`, `actions-canvas.js`, `board.css`, `tests/*/m8-canvas.test.mjs`, `m8-scale`, `m8-sizes`, `tests/browser/m8-lanes.test.mjs` | `parts.lanes` read by the canvas, state `lanes`, the "Group" button, the lanes part `label`; dragging several selected cards as one (`moveCards`) |
| select | X10 | `select.js`, `actions-select.js`, `select.css`, `tests/*/m8-select.test.mjs` | `ctx.selection`; keys `x`, `Shift+x`, `Ctrl+a`, `a`; the bar with Move, Labels, Members, Due date, done, Archive |

A copy of a card is made with `cardPlan` and `makeCard` of `actions.js`, by every module. The coordinator adds each
mount to `FEATURES` (after the built-in ones, in the order of the table) and each stylesheet to
`src/css/order.txt`, and settles what two modules need of each other.

## Look and feel

- Trello's layout, not its artwork: a slim top bar; a board canvas that scrolls sideways; lists as columns
  272 px wide with a header (name, count, menu), a stack of cards that scrolls inside the column, and
  "Add a card" at the foot; "Add another list" after the last column.
- Cards: title, coloured label chips, badges (due date coloured by state, checklist n/m, description mark,
  `#number`), a done tick. Hover shows a quick-edit affordance. Dragged card tilts slightly; the gap shows where it lands.
- Light and dark from `tokens.css`: follows `prefers-color-scheme`, with a manual switch (light, dark, system).
  The person who asked for this works in dark mode on a very wide screen (2560 px): the canvas must not look
  empty or stretched there, and must also work at 1280 px and on a phone (360 px, lists snap one per screen).
- System font stack, 14 px base, 4 px spacing grid, AA contrast in both themes, motion under 200 ms and
  disabled under `prefers-reduced-motion`.
- A finger's target: under `pointer: coarse` every button, select and field of the screen and of the layers is
  40 px or more each way, by one rule in `board.css`. The rule is a floor and weighs nothing (`:where`): a module
  that gives a control of its own a greater least size keeps it, and no module writes a smaller one for a coarse
  pointer. Tick boxes are outside the rule by design: the browser draws them at the size they are given (24 px in
  a checklist, with room around them; 22 px for a task in a description). `m8-together-sizes` walks the phone for
  it, the board itself and every layer of the extras, and names its exceptions.
- The file is the product's special trait: make saving state legible at all times (a quiet "Saved" chip; a clear,
  friendly banner with one button when the page is not connected to its file yet).

### The timeline

The second way to look at a board (DECISIONS 66), in the place of the canvas: `timeline.el` stands beside `ctx.lists.el`
in the stage (`.pf-stage`), and one of the two is hidden.

- One row for each card, in groups: the lists of the board, or the three kinds when it is of all boards. A row is a
  button; it opens in place, with the checklist, the description and what can be done next. A group shows eight rows and
  a way to more; the row that is open is always among them.
- The bar is made of `staysOf(store, card)` (`model.js`). The kinds differ in form as well as in colour: dotted (to do),
  solid (in progress), hollow (not known).
- `times.js` works everything out and writes nothing. `timeline.js` draws anew when the store, the filter, the state or
  the minute has changed, and gives the focus back to the element that took the place of the one that had it.
- Hooks: `ctx.hooks.toggleView()`; `ctx.hooks.focusTimeline(cardId)`, false while the timeline is not on screen (the card
  dialog uses it on closing); `ctx.hooks.clearSelection()` of `select.js`, called when the canvas goes out of sight.
- A module that acts on the canvas from the keyboard asks whether `ctx.lists.el` is hidden first.

### The two looks

`state.look` is `classic` or `panels` and stands on the root as `data-look`, beside `data-theme`. A module needs nothing
of its own for it: it uses the names of `tokens.css`. A colour of its own, with its own rule for the dark theme, needs a
value for Panels too, in `panels.css`, light and dark. `tests/unit/m20-colours.test.mjs` works out the contrast of the
pairs in both looks and themes.

### Colours

`state.palette` is an id of `PALETTES` in `palette.js`, or `own` with the two colours of `state.own` (DECISIONS 67). For
anything but `standard`, `render.js` reads the values of `NAMES` from the style sheets, lets `recolour()` work out new ones
and sets them on the root, over those of the look and the theme. A module needs nothing of its own for it as long as it uses
the names of the tokens. A new colour that should follow a theme goes into `NAMES`, and the pairs it makes into
`tests/lib/colours.mjs`, which both tests of colours use. A new ready theme is one line in `PALETTES`. Styles are written with
`setPaint(el, name, value)` of `dom.js`, which takes colours only.

## Features and tests

`docs/PROGRESS.md` has one box per feature under "Board interface". A box is ticked only when a browser test
drives that feature with real pointer or keyboard input in the built file (`tests/browser/m8-<topic>.test.mjs`; the board is milestone 8 for the test runner;
`openApp(…, { view: 'board' })`) and a screenshot of it has been looked at by the coordinator.
