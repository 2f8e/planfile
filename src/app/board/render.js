// The board screen (docs/BOARD.md): the frame around the canvas. It builds the top bar, the empty state and the
// switch to the diagnostics screen, makes the one context object every board module works with, and repaints at
// most once per animation frame when the store, the file or the interface state changes.
//
// The store is the only source of truth (rule 2): nothing here remembers records. What is on screen is drawn from
// the store on every paint, and elements are reused where the record is the same object (rule 7).
import { createBoard, renameBoard } from './actions.js'
import { mountArchive } from './archive.js'
import { mountBoards } from './boards.js'
import { mountDialog } from './dialog.js'
import { button, fill, h, icon, isTextField } from './dom.js'
import { mountDrag } from './drag.js'
import { mountDue } from './due.js'
import { mountFilebar } from './filebar.js'
import { mountFileMenu } from './filemenu.js'
import { mountFilter } from './filter.js'
import { mountKeys } from './keys.js'
import { mountLabels } from './labels.js'
import { mountLists } from './lists.js'
import { mountMenus } from './menus.js'
import { boardsOf, pickBoard } from './model.js'
import { createLayers, menuItem, menuLabel } from './popover.js'
import { browserStorage, createState } from './state.js'
import { mountWorkbench } from '../workbench.js'
import { fieldDef } from '../../core/registry.js'

/**
 * The modules that add to the board (menus, the card dialog, the archive, more keys, …): each entry is a function
 * `(ctx)` that is called once, after the screen is built and before its first paint. See the context below for
 * what a module may use.
 */
const FEATURES = [mountBoards, mountFilter, mountMenus, mountDialog, mountLabels, mountDue, mountArchive, mountFileMenu, mountKeys]

const THEME_ROWS = [
  ['light', 'Light', 'sun'],
  ['dark', 'Dark', 'moon'],
  ['system', 'Match the device', 'screen'],
]

/** What a failed action says in its toast. A picker that was closed without a choice is no failure: null. */
function failure(label, err, explain) {
  if (err && err.name === 'AbortError') return null
  const own = explain && explain(err)
  if (own) return own
  if (err && err.code === 'E_READONLY') return 'This workspace is read-only here, so nothing was changed.'
  const what = label.charAt(0).toLowerCase() + label.slice(1)
  return 'Could not ' + what + (err && err.message ? ': ' + err.message : '.')
}

/**
 * Mount the board screen into `root` (the app element) for the engine surface `planfile`. Call it once, after the
 * engine has started. It reads; it never changes the store by itself.
 * → the board context `ctx`, which every board module is handed:
 *   planfile, store      the engine surface and its store
 *   state                the interface state (src/app/board/state.js)
 *   layers               popovers, toasts and the Escape stack (src/app/board/popover.js)
 *   root                 the app element; `data-theme` on it is 'light' or 'dark'
 *   lists                the canvas (src/app/board/lists.js)
 *   drag                 drag and drop (src/app/board/drag.js)
 *   slot                 an element in the top bar, left of the file chip, for controls a module adds
 *   hooks                set by modules, all optional: openCard(cardId, cardEl), cardMenu(cardId, anchorEl),
 *                        listMenu(listId, anchorEl). The canvas shows a control only when its hook is there.
 *   menu                 an array of functions `(close) => element` whose elements head the "⋯" menu
 *   board()              the board record on screen, or null
 *   now()                the time in milliseconds
 *   frozen()             whether the workspace is read-only (its schema is newer than this app)
 *   filter()             the card filter in force, or null (see `matches` in src/app/board/model.js)
 *   act(label, fn, explain)  run a user action. `fn` may be async. A failure becomes a toast (`explain(err)` may
 *                        give the words) and the promise resolves to false; otherwise it resolves to what `fn` gave
 *   schedule()           ask for a repaint at the next animation frame
 *   onPaint(fn)          call `fn(board)` after every paint
 *   showDiagnostics(on)  swap between the board and the diagnostics screen
 */
export function mountBoard(planfile, root) {
  const store = planfile.store
  const state = createState(browserStorage())
  const layers = createLayers()
  const painters = []
  let frame = 0
  let shown = null // the board record on screen
  let renaming = null // the input while the board name is being edited
  let diagMounted = false
  let diagOpen = false
  let emptyBuilt = false

  const ctx = {
    planfile,
    store,
    state,
    layers,
    root,
    lists: null,
    drag: null,
    slot: h('div', { class: 'pf-slot' }),
    hooks: {},
    menu: [],
    board: () => shown,
    now: () => Date.now(),
    frozen: () => store.readonly === true,
    filter: () => state.get('filter') || null,
    act(label, fn, explain) {
      const fail = (err) => {
        const text = failure(label, err, explain)
        if (text) layers.toast(text, { kind: 'error' })
        return false
      }
      try {
        return Promise.resolve(fn()).catch(fail)
      } catch (err) {
        return Promise.resolve(fail(err))
      }
    },
    schedule() {
      if (!frame) frame = requestAnimationFrame(paint)
    },
    onPaint(fn) {
      painters.push(fn)
    },
    showDiagnostics,
  }

  // ---- the top bar ----

  const nameBtn = h('button', { type: 'button', class: 'pf-board-name', test: 'board-name', title: 'Rename this board', onclick: startRename })
  const nameBox = h('h1', { class: 'pf-board-title' }, nameBtn)
  const brand = h('span', { class: 'pf-brand' }, 'Planfile') // shown while there is no board to name
  const pickerBtn = button('', { class: 'pf-icon-btn', test: 'board-picker', icon: 'down', label: 'Switch board', 'aria-haspopup': 'menu', onclick: openPicker })
  const undoBtn = button('', { class: 'pf-icon-btn', test: 'undo', icon: 'undo', label: 'Undo (Ctrl+Z)', onclick: () => undo() })
  const redoBtn = button('', { class: 'pf-icon-btn', test: 'redo', icon: 'redo', label: 'Redo (Ctrl+Shift+Z)', onclick: () => redo() })
  const menuBtn = button('', { class: 'pf-icon-btn', test: 'app-menu', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: openMenu })
  const filebar = mountFilebar(ctx)
  const top = h(
    'header',
    { class: 'pf-top' },
    h('span', { class: 'pf-mark', 'aria-hidden': 'true' }, icon('board')),
    brand,
    nameBox,
    pickerBtn,
    h('span', { class: 'pf-grow' }),
    ctx.slot,
    filebar.chip,
    h('div', { class: 'pf-group' }, undoBtn, redoBtn),
    menuBtn,
  )

  function endRename(save) {
    const input = renaming
    if (!input) return
    renaming = null
    const hadFocus = document.activeElement === input
    fill(nameBox, nameBtn)
    if (hadFocus) nameBtn.focus()
    if (save && shown) ctx.act('Rename board', () => renameBoard(store, shown.id, input.value))
  }

  function startRename() {
    if (!shown || ctx.frozen() || renaming) return
    renaming = h('input', {
      class: 'pf-input pf-board-name-input',
      test: 'board-name-input',
      type: 'text',
      maxlength: fieldDef('board', 'name').max,
      'aria-label': 'Board name',
      onkeydown: (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          endRename(true)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          endRename(false)
        }
      },
      onblur: () => endRename(true),
    })
    renaming.value = store.value(shown, 'name') || ''
    fill(nameBox, renaming)
    renaming.focus()
    renaming.select()
  }

  function openPicker() {
    layers.open(
      pickerBtn,
      (box, close) => {
        box.append(menuLabel('Boards'))
        for (const board of boardsOf(store)) {
          const row = menuItem(
            store.value(board, 'name') || 'Untitled board',
            () => {
              close(true)
              state.set({ boardId: board.id })
            },
            { test: 'board-option', checked: !!shown && board.id === shown.id },
          )
          row.setAttribute('data-id', board.id)
          box.append(row)
        }
      },
      { test: 'board-menu', focus: '[aria-checked="true"]' },
    )
  }

  function openMenu() {
    layers.open(
      menuBtn,
      (box, close) => {
        for (const build of ctx.menu) box.append(build(close))
        box.append(menuLabel('Theme'))
        for (const [value, label, glyph] of THEME_ROWS) {
          box.append(
            menuItem(
              label,
              () => {
                close(true)
                state.set({ theme: value })
              },
              { test: 'theme-' + value, icon: glyph, checked: state.get('theme') === value },
            ),
          )
        }
        box.append(h('hr', { class: 'pf-menu-rule' }))
        box.append(
          menuItem(
            'Diagnostics',
            () => {
              close(false)
              showDiagnostics(true)
            },
            { test: 'menu-diagnostics', icon: 'pulse' },
          ),
        )
      },
      { test: 'app-menu-list', align: 'end' },
    )
  }

  // ---- undo and redo ----

  function step(label, run) {
    if (ctx.frozen()) return
    ctx.act(label, () => {
      const result = run()
      if (result.skipped && !result.applied) layers.toast('Nothing to ' + label.toLowerCase() + ' there: it was changed again since.', { key: 'undo' })
      else if (result.skipped) layers.toast('Part of it was changed again since, and was left as it is.', { key: 'undo-part' })
    })
  }
  const undo = () => step('Undo', () => store.undo())
  const redo = () => step('Redo', () => store.redo())

  // Capture phase, and the event stops here: the diagnostics screen, once it has been opened, listens for the same
  // keys on the document and would undo a second time.
  document.addEventListener(
    'keydown',
    (event) => {
      if (diagOpen || event.altKey || !(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y' && key !== 's') return
      event.stopPropagation()
      if (key === 's') {
        event.preventDefault() // the browser's own "save page" would write a stale copy
        const st = planfile.file.status.state
        if (st === 'linked' || st === 'error') ctx.act('Save', () => planfile.file.saveNow())
        else if (st === 'unlinked') layers.toast('Connect the file first, then every change is saved into it.', { key: 'save-hint' })
        return
      }
      if (isTextField(event.target)) return // the field undoes its own typing
      event.preventDefault()
      if (key === 'y' || event.shiftKey) redo()
      else undo()
    },
    true,
  )

  // ---- the empty state ----

  const emptyEl = h('div', { class: 'pf-empty', test: 'empty-state' })

  function buildEmpty() {
    if (ctx.frozen()) {
      fill(emptyEl, h('div', { class: 'pf-empty-card' }, h('span', { class: 'pf-empty-mark' }, icon('board')), h('h2', null, 'Nothing here yet'), h('p', null, 'This workspace has no boards, and it is read-only in this version of Planfile.')))
      return
    }
    const name = h('input', { class: 'pf-input', test: 'first-board-name', type: 'text', maxlength: fieldDef('board', 'name').max, placeholder: 'My board', 'aria-label': 'Board name', autocomplete: 'off' })
    const starter = h('input', { type: 'checkbox', test: 'first-board-starter', checked: true })
    const create = (event) => {
      event.preventDefault()
      ctx.act('Create board', () => {
        const id = createBoard(store, name.value, { starter: starter.checked })
        name.value = ''
        state.set({ boardId: id })
      })
    }
    fill(
      emptyEl,
      h(
        'form',
        { class: 'pf-empty-card', onsubmit: create },
        h('span', { class: 'pf-empty-mark' }, icon('board')),
        h('h2', null, 'Create your first board'),
        h('p', null, 'A board holds lists, and lists hold cards. Name it after whatever you are planning.'),
        name,
        h('label', { class: 'pf-check' }, starter, h('span', null, 'Start with To do, Doing and Done')),
        h('button', { type: 'submit', class: 'pf-btn pf-primary pf-wide', test: 'first-board-create' }, 'Create board'),
      ),
    )
  }

  // ---- the two screens ----

  ctx.lists = mountLists(ctx)
  ctx.drag = mountDrag(ctx, ctx.lists)
  const main = h('main', { class: 'pf-main' }, ctx.lists.el, emptyEl)
  const screen = h('div', { class: 'pf-screen', test: 'board-screen' }, top, filebar.banners, main)
  const diagBody = h('div', { class: 'pf-diag-body' })
  const backBtn = button('Back to board', { class: 'pf-btn pf-quiet', test: 'diag-back', icon: 'back', onclick: () => showDiagnostics(false) })
  const diag = h('div', { class: 'pf-diag', test: 'diag-screen', hidden: true }, h('header', { class: 'pf-diag-bar' }, backBtn, h('h1', null, 'Diagnostics'), h('p', null, 'The plain view of everything in this file, for looking into problems.')), diagBody)

  function showDiagnostics(on) {
    if (on === diagOpen) return
    if (ctx.drag.active()) ctx.drag.cancel()
    layers.close(false)
    if (on && !diagMounted) {
      diagMounted = true
      try {
        mountWorkbench(planfile, diagBody)
      } catch (err) {
        layers.toast(failure('Open diagnostics', err), { kind: 'error' })
      }
    }
    diagOpen = on
    screen.hidden = on
    diag.hidden = !on
    if (on) backBtn.focus()
    else {
      menuBtn.focus()
      ctx.schedule()
    }
  }

  // ---- themes ----

  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)')

  function paintTheme() {
    const choice = state.get('theme')
    root.setAttribute('data-theme', choice === 'system' ? (prefersDark.matches ? 'dark' : 'light') : choice)
    root.setAttribute('data-theme-choice', choice)
  }

  // ---- painting ----

  function paintTop(board) {
    const frozen = ctx.frozen()
    const name = board ? store.value(board, 'name') || 'Untitled board' : ''
    if (!board && renaming) endRename(false)
    nameBox.hidden = !board
    brand.hidden = !!board
    if (nameBtn.textContent !== name) nameBtn.textContent = name
    nameBtn.disabled = frozen
    pickerBtn.hidden = !board || boardsOf(store).length < 2
    undoBtn.disabled = frozen || !store.canUndo
    redoBtn.disabled = frozen || !store.canRedo
  }

  function paint() {
    frame = 0
    state.use(store.docId) // the workspace gets its id with its first change
    const board = pickBoard(store, state.get('boardId'))
    shown = board
    paintTop(board)
    filebar.paint()
    emptyEl.hidden = !!board
    ctx.lists.el.hidden = !board
    if (!board && !emptyBuilt) {
      emptyBuilt = true
      buildEmpty()
    }
    ctx.drag.check() // a drag does not outlive its board
    if (!ctx.drag.active()) ctx.lists.paint(board)
    for (const fn of painters) fn(board)
  }

  planfile.on('change', (event) => {
    ctx.lists.touch(event)
    ctx.drag.check()
    if (event.origin === 'undo' || event.origin === 'redo') layers.toast((event.origin === 'undo' ? 'Undone: ' : 'Redone: ') + event.label, { key: 'undo' })
    ctx.schedule()
  })
  planfile.on('ready', ctx.schedule)
  state.subscribe(() => {
    paintTheme()
    ctx.schedule()
  })
  prefersDark.addEventListener('change', paintTheme)

  root.classList.add('pf-app')
  fill(root, screen, diag, layers.el)
  state.use(store.docId)
  paintTheme()
  for (const mount of FEATURES) mount(ctx)
  paint()
  return ctx
}
