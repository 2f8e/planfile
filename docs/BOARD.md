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
   a field uses `coalesce` so undo takes the whole edit. All writes go through `src/app/board/actions.js`.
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
   one literal. `node tools/build.mjs --check` must stay under 400 KB (the engine alone is 232 KB).
10. **Every control has a stable `data-test`** attribute (kebab-case; records also carry `data-id`). Tests drive
    the interface with real pointer and keyboard events through Playwright, never by calling module functions.
11. **Keyboard and focus.** Everything reachable by keyboard; visible focus ring; Escape closes the topmost layer
    and returns focus to what opened it; dialogs trap focus; `aria-label` on icon-only buttons.
12. **Own your files.** One owner per module (below). Need something from another owner's module: ask the
    coordinator, do not edit it. Scratch work goes in a private folder
    `/tmp/claude-1000/s/776075737255/scratchpad/ui-<your-topic>/`, never in the scratchpad root.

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
