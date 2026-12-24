# The board interface: contract

The engine (everything under `src/core` and `src/platform`) is finished and tested. This document fixes how the
product interface is built on top of it: a kanban board in the style of Trello. `docs/API.md` describes the engine
surface the interface uses; `docs/SPEC.md` section 18 lists what carries over from the earlier offidia plugin
(`/home/necro/code/offidia/plugins/kanban/main.js`, read-only reference, about 1,000 dense lines).

## Two screens

- **Board** (`src/app/board/render.js`, `mountBoard(planfile, root)`): the default screen for people.
- **Diagnostics** (`src/app/workbench.js`, `mountWorkbench`): the engine's test bench. Reached from the board's
  menu ("Diagnostics"), with a "Back to board" control. Nothing about it changes.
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
   one literal. `node tools/build.mjs --check` must stay under 1 MB (B4 as amended; the engine alone is 232 KB). Size still matters: every save rewrites the whole file, so do not carry dead code or duplicate helpers.
10. **Every control has a stable `data-test`** attribute (kebab-case; records also carry `data-id`). Tests drive
    the interface with real pointer and keyboard events through Playwright, never by calling module functions.
11. **Keyboard and focus.** Everything reachable by keyboard; visible focus ring; Escape closes the topmost layer
    and returns focus to what opened it; dialogs trap focus; `aria-label` on icon-only buttons.
12. **Own your files.** One owner per module (below). Need something from another owner's module: say so in your
    report, do not edit it. Scratch work goes in a private folder
    `/tmp/claude-1000/s/776075737255/scratchpad/ui-<your-topic>/`, never in the scratchpad root.
13. **Modules meet through the context, not through imports.** A module offers what others may call as a hook on
    `ctx.hooks` (table below) and calls another module's hook only when it is there: `ctx.hooks.openCard &&
    ctx.hooks.openCard(id, el)`; a control whose hook is missing is not shown. A module imports only the shared
    modules (`dom`, `popover`, `state`, `model`, `actions`, `markdown`, `src/core`) and its own files.

## Modules and owners

| File | What it holds |
| --- | --- |
| `src/app/board/dom.js` | `h(tag, attrs, ...kids)`, `fill`, `icon(name)` (inline SVG built with `createElementNS`), small DOM helpers |
| `src/app/board/state.js` | interface state: `{ boardId, filter, openCardId, theme, … }`, `get`, `set`, `subscribe`, load and save per docId |
| `src/app/board/model.js` | read side, pure and Node-testable: boards, lists of a board, cards of a list under a filter, labels, due state, checklist progress, archive contents |
| `src/app/board/actions.js` | write side, pure and Node-testable: every action as one labelled `store.tx` |
| `src/app/board/render.js` | `mountBoard`: the frame (top bar, banner slot, canvas, layer root), render scheduling, board switching |
| `src/app/board/lists.js` | list columns, cards, the card composer, "add another list" |
| `src/app/board/drag.js` | pointer drag engine for cards and lists: mouse, long-press touch, edge auto-scroll, Escape cancels |
| `src/app/board/popover.js` | popover and menu primitives, toasts, focus return, layering |
| `src/app/board/filebar.js` | file status chip, the banners (not connected, needs permission, draft found, conflict, read-only, reload required, storage unavailable, problems), the file menu |
| `src/app/board/menus.js` | list menu, card menu, board menu, filter menu |
| `src/app/board/dialog.js` | card dialog: title, description, labels, due date, checklist, timestamps |
| `src/app/board/markdown.js` | Markdown to DOM nodes (rule 5), Node-testable with a tiny DOM stand-in or tested in the browser |
| `src/app/board/archive.js` | archive drawer: archived cards and lists, restore, delete, clean-up setting |
| `src/app/board/keys.js` | keyboard navigation and shortcuts |
| `src/app/board/boards.js` | board switcher, create, rename, reorder, archive and delete boards |
| `src/app/board/import.js` | import of a board exported from the offidia kanban plugin |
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
| labels | `labels.js`, `due.js`, `actions-labels.js`, `src/css/labels.css` | `labelPicker(cardId, anchorEl)`, `duePicker(cardId, anchorEl)`, `editLabels(anchorEl)` |
| menus | `menus.js`, `filter.js`, `actions-list.js`, `src/css/menus.css` | `cardMenu(cardId, anchorEl)`, `listMenu(listId, anchorEl)`, `movePicker(cardId, anchorEl)`, `focusFilter()` |
| archive | `archive.js`, `actions-archive.js`, `src/css/archive.css` | `openArchive()`, `archiveCards(cardIds)`, `archiveList(listId)` |
| boards | `render.js`, `boards.js`, `actions-board.js`, `src/css/boards.css` | `openBoards(anchorEl)` |
| file | `filebar.js`, `filemenu.js`, `src/css/filemenu.css` | `openFileMenu(anchorEl)`, `openImport()` |

Shared and frozen (the coordinator changes them on request): `dom.js`, `popover.js`, `state.js`, `model.js`,
`actions.js`, `markdown.js`, `import.js`, `src/css/tokens.css`, `tests/lib/*`, `tests/browser/m8-core.test.mjs`.
`icon(name)` in `dom.js` also takes path data (a string starting with `M`) for an icon the table lacks. A colour
the tokens lack is defined in the owner's own CSS file, for both themes, in the pattern of `tokens.css`.

What the hooks do (all take effect at once and report failures as toasts; none returns anything):

- `openCard(cardId, fromEl)`: open the card dialog; the focus returns to `fromEl` when it closes.
- `cardMenu(cardId, anchorEl)`, `listMenu(listId, anchorEl)`: open that menu as a popover on the anchor.
- `labelPicker(cardId, anchorEl)`: popover to tick labels on the card, and to create and edit labels.
- `duePicker(cardId, anchorEl)`: popover to set, change or remove the due date of the card.
- `editLabels(anchorEl)`: popover to rename, recolour, create and delete the labels of the workspace.
- `movePicker(cardId, anchorEl)`: popover to move the card to another board, list or position.
- `focusFilter()`: put the focus in the filter's text field (the `/` key).
- `openArchive()`: open the archive drawer. `archiveCards(cardIds)` (an array, one card or many) and
  `archiveList(listId)`: archive in one transaction, with "Undo" in a toast.
- `openBoards(anchorEl)`: open the board switcher. `openFileMenu(anchorEl)`: open the file menu.
- `openImport()`: start the import of a board from an offidia file.
- `openShortcuts()`: show the list of keyboard shortcuts. `focusCard(cardId)`: move the keyboard focus to that card on the canvas.

Other meeting points on the context: `ctx.slot` (top bar, left of the file chip: the filter control lives there),
`ctx.menu` (functions `(close) => element` that add a row to the "⋯" menu. The menu has groups: Workspace, This
board, Appearance, Help. A row goes to the group in `fn.group` (`'workspace'`, `'board'` or `'help'`); without it, by
its `data-test`: `menu-labels`, `menu-file`, `menu-import` go to Workspace, `menu-archive` to This board,
`menu-shortcuts` to Help, anything else to This board. A row with one of these five names replaces the plain row
`render.js` makes from the hook. Returning nothing means no row), `ctx.emptySlot` (an element under the form of the
empty state; `boards.js` lists the archived boards there), `ctx.workspace()` (the workspace name, "Planfile" when it
has none), `ctx.onPaint(fn)`, `ctx.act(label, fn)`, `ctx.sayUndo(text, key)` (a toast with Undo that goes at the next
change made here, so that Undo never takes back a later action: every "done, Undo" toast is made with it or
follows the same rule),
`ctx.layers` (`open` for popovers, `sheet` for dialogs and drawers, `toast`, `onEscape`, `modalOpen`).

### Working in parallel

Several owners build at the same time, and a build bundles every module: a half-written file of one owner breaks
the build of all the others. So nobody builds in the repo.

1. Copy the repo to your private folder: `/bin/cp -rf /home/necro/code/planfile <private>/repo`, then delete
   `<private>/repo/.git`. Edit, build (`node tools/build.mjs`) and test there.
2. Run your own tests and `m8-core` (it must keep passing unchanged) with `node tools/test.mjs <name> …` in the
   copy. Do not run the whole suite: the coordinator does, after putting everyone's work together.
3. When you are done, copy your own files, and only those, back into `/home/necro/code/planfile` with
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
| safety | `tests/browser/m8-safety.test.mjs`, `tests/unit/m8-safety.test.mjs` | `markdown.js`, `markdown.css`, `import.js`, `fileimport.js`, `filesheets.js`, `filemenu.js`, `filebar.js`, `filewords.js`, `actions-file.js`, `filemenu.css` |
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
| `tile` | `lists.js` | `{ key, order, zone, sig(card), paint(card, view) }`. `zone`: `cover` (a band across the top of the tile, above the labels), `flag` (in the row of label chips, after them), `badge` (in the row under the title, after the built-in badges), `face` (at the right end of that row). `sig(card)` gives a short string of everything the part's look depends on besides the card record itself (for example the ids and stamps of the members it shows); the canvas draws the tile again only when the card record or a `sig` changes. `paint` gives a node or `null`. `view` is `{ now, day, frozen }`. |
| `list` | `lists.js` | `{ key, order, zone, sig(list, shown, all), paint(list, shown, all, view) }`. `zone`: `head` (next to the card count) or `foot` (next to "Add a card"). `shown` are the cards of the list in view, `all` the cards on it whatever the filter. A collapsed list shows its `head` parts on the strip. |
| `dialog` | `dialog.js` | Zone `top` (a band across the top of the dialog, above the title: a cover, a notice), zone `meta` (a labelled box in the row of Labels and Due date) and zone `main` (a section with a heading, below the description): `{ key, order, zone, title, icon, build(api) }`, where `build` gives `{ el, update() }` or `null`; it is called once when a card is opened, `update()` after every paint while it stays open, and `api` is `{ cardId, card(), frozen(), close() }`. Zone `action` (a button in the Actions column): `{ key, order, zone: 'action', label, icon, can(card), run(cardId, buttonEl) }`. |
| `cardMenu`, `listMenu` | `menus.js` | `{ key, order, rows(id, menu) }`: gives a row, an array of rows, or `null`, made with `menuItem` of `popover.js`; `menu.close(refocus)` closes the menu. Called again whenever the open menu is brought in line with the store. |
| `keys` | `keys.js` | A row of the shortcut table, in the shape the built-in rows have: `{ id, group, text, keys, on, can(), run(cardId, tileEl) }`. `group` is `card` or `board`; `on: 'card'` means it needs a focused card. It appears in the shortcuts sheet. No two rows share a key: a test holds that for the table with every module mounted. |
| `filter` | `filter.js`, `model.js` | A facet: `{ key, order, title, options(), test(card, values) }`. `options()` gives `[{ value, label, color, icon }]` as the store has them now; what the user picked is kept in the filter as `filter.more[key] = [values]`; `test` says whether a card passes for those values. `ctx.parts.filter` is the array `FACETS` that `model.js` exports, and `matches()` asks every facet with picked values, so the canvas, the keys and the counts follow without knowing about it. A value that is no longer among the options is dropped. |
| `text` | `model.js` | `{ key, strings(card) }`: more text of a card for the filter field to search (the bodies of its comments, the names of its members). `ctx.parts.text` is the array `TEXTS` that `model.js` exports. |
| `lanes` | `lists.js` (step B) | A way to group the board into rows: `{ key, order, title, lanes(), of(card), put(cardId, laneId) }`. `lanes()` gives `[{ id, title, color }]` in order, the last one being the lane for cards that belong to none; `of(card)` the id of the one lane the card is shown in; `put` is called inside the transaction of a drop into another lane and makes the card belong there (sets the label, the member). |

Selecting several cards is state of its own, kept by `select.js` and offered as `ctx.selection`:
`{ ids(), has(id), toggle(id), set(ids), clear(), onChange(fn) }`, with `ids()` in board order. Nothing else
keeps a selection. A module that acts on "the card" from the keyboard or a menu acts on that card only; the bar
that `select.js` shows is what acts on all of them.

### Step A: the surfaces learn to show parts

| Owner | Files | Delivers |
| --- | --- | --- |
| canvas | `lists.js`, `drag.js`, `board.css`, `actions-canvas.js`, `tests/browser/m8-canvas.test.mjs`, `m8-scale`, `m8-sizes` | `parts.tile` and `parts.list` |
| dialog | `dialog.js`, `dialog.css`, `actions-card.js`, `tests/*/m8-dialog.test.mjs` | `parts.dialog` |
| menus | `menus.js`, `menus.css`, `actions-list.js`, `tests/*/m8-menus.test.mjs` | `parts.cardMenu`, `parts.listMenu` |
| keys | `keys.js`, `keys.css`, `tests/browser/m8-keys.test.mjs` | `parts.keys` |
| filter | `filter.js`, `model.js`, `tests/browser/m8-filter.test.mjs`, `tests/unit/m8-model.test.mjs` | `parts.filter`, `FACETS`, `filter.more` |

Each proves its side with parts made up in the test (a tile part that shows the card's number twice, a facet that
keeps cards with an even number), including: a part that returns `null`; a part that is added after the first
paint; two parts in one zone in the right order; a part whose `sig` changes while the card record does not; the
board at the three sizes with parts in every zone; and that a board with no parts looks and measures exactly as it
did (the scale numbers of `m8-scale` hold with ten tile parts mounted).

### Step B: the extras

Each is a module of its own, mounted in `FEATURES`, that adds parts and hooks; none edits a surface it does not
own. The table is filled in when step A has landed.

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
- The file is the product's special trait: make saving state legible at all times (a quiet "Saved" chip; a clear,
  friendly banner with one button when the page is not connected to its file yet).

## Features and tests

`docs/PROGRESS.md` has one box per feature under "Board interface". A box is ticked only when a browser test
drives that feature with real pointer or keyboard input in the built file (`tests/browser/m8-<topic>.test.mjs`; the board is milestone 8 for the test runner;
`openApp(…, { view: 'board' })`) and a screenshot of it has been looked at by the coordinator.
