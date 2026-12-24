// Working the board from the keyboard (docs/BOARD.md rule 11): the arrow keys move the focus between cards and
// lists, Shift with an arrow moves the focused card, single keys act on it, and "?" lists them all.
//
// The canvas is drawn by src/app/board/lists.js and this module only reads it. What it counts on: a list is a
// `[data-test="list-column"][data-id]`; its cards are the `[data-test="card-tile"][data-id]` children of its
// `[data-test="list-cards"]`, in order, and can take the focus; "Add a card" is `[data-test="composer-open"]`. A
// collapsed list (it carries `data-collapsed`, or its card box is not laid out) is passed over.
//
// The focused card is simply the card that has the browser's focus: there is no cursor of its own here. The one
// thing remembered is where the keyboard last was (`last`), so that the focus can go to a neighbour when its card
// leaves the canvas. Moves are worked out on the store (model.js), not on the page, which may be a frame behind.
//
// One table (KEYS) holds every shortcut. The key handler and the shortcuts sheet both read it, so a key that is
// not available now (its hook is missing, the workspace is read-only, no board is open) neither acts nor is listed.
import { moveCard, setCardDone } from './actions.js'
import { button, fill, h } from './dom.js'
import { cardsOf, listsOf, matches } from './model.js'
import { menuItem } from './popover.js'

const COL = '[data-test="list-column"]'
const BOX = '[data-test="list-cards"]'
const TILE = '[data-test="card-tile"]'
const FOOT = '[data-test="composer-open"]'
const FIELD = 'input, textarea, select'
const EDGE = 8 // the room kept between the focused card and the edge of its list
const SIDE = 16 // … and between its list and the edge of the canvas
const TOP = -Infinity // "from above": the height that lands on the first card of a list

const GROUPS = [
  ['around', 'Moving around'],
  ['move', 'Moving cards'],
  ['card', 'Card actions'],
  ['board', 'Board'],
]
const CAPS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' }
const CAP_NAMES = { ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', Escape: 'Escape' }

/**
 * The name a key press goes by in the table: 'ArrowUp', 'Shift+ArrowUp', 'Space', 'e', '?'. Letters and symbols are
 * taken from what the key types (`event.key`), not from where it sits, so "?" and "/" are found wherever a layout
 * keeps them; a symbol may need Shift to be typed, a letter is not a shortcut with Shift held (Caps Lock is fine).
 */
function nameOf(event) {
  let key = event.key
  if (key === ' ') return event.shiftKey ? '' : 'Space'
  if (key.length !== 1) return (event.shiftKey ? 'Shift+' : '') + key
  // A layout that has no Latin letters (Cyrillic, Greek, Hebrew, …) can type none of the letter shortcuts: there a
  // letter key counts by its place, as the letter a Latin layout has on it. Not with AltGr, which types something else.
  if (key > '\u007f' && /^Key[A-Z]$/.test(event.code || '') && !(event.getModifierState && event.getModifierState('AltGraph'))) key = event.code.slice(3)
  const low = key.toLowerCase()
  if (low === key.toUpperCase()) return key
  return event.shiftKey ? '' : low
}

const laidOut = (el) => !!el && el.getClientRects().length > 0
const boxOf = (col) => col.querySelector(BOX)
const isOpen = (col) => !col.hasAttribute('data-collapsed') && laidOut(boxOf(col))
const tilesOf = (col) => Array.from(col.querySelectorAll(BOX + ' > ' + TILE))
const idOf = (el) => el.getAttribute('data-id')

/**
 * Where the focus lands in a list when it comes from the height `y` (a screen position): the card drawn at that
 * height, else the last card, else "Add a card". → an element, or null for a list with nothing to land on.
 */
function landing(col, y) {
  if (!isOpen(col)) return null
  const all = tilesOf(col)
  return all.find((el) => el.getBoundingClientRect().bottom > y) || all[all.length - 1] || col.querySelector(FOOT)
}

/** Called once with the board context, after the screen is built and before its first paint. */
export function mountKeys(ctx) {
  const { store, layers } = ctx
  const canvas = ctx.lists.el
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '')
  let last = null // the card the keyboard is on: { board, list, card, at, col }
  let goal = null // where an arrow to the side landed and the height it set out from: { el, y } (see travel)
  let moved = null // the id of the card a key just moved: it is brought into view after the paint
  let keyed = false // whether the last thing a person did was press a key (and not the pointer)
  let held = false // whether the pointer is down: keys pressed meanwhile (Escape in a drag) belong to it
  let sheet = null // the shortcuts sheet while it is open: { list, shown }
  let stale = false // the store has changed and the canvas has not been painted since
  let paints = 0 // how many times the canvas was painted
  let backstop = false // whether a frame is asked for that looks after the keys that wait (see wait)
  const waiting = [] // the names of keys pressed meanwhile that are read off the canvas: they act after the repaint

  const columns = () => Array.from(canvas.querySelectorAll(COL))
  /** Whether the focus is on nothing: on the page itself, or on the bare canvas (which a press on it may focus). */
  const adrift = () => !document.activeElement || [document.body, document.documentElement, canvas].includes(document.activeElement)
  const colOf = (listId) => columns().find((col) => idOf(col) === listId) || null
  const tileOf = (cardId) => canvas.querySelector(TILE + '[data-id="' + CSS.escape(cardId) + '"]')
  const hook = (name) => typeof ctx.hooks[name] === 'function'
  const onBoard = () => !!ctx.board()
  const writable = () => !ctx.frozen()
  const editable = () => onBoard() && writable()

  /** Where the keyboard focus is on the canvas: `{ col, tile, el }` (`tile` is null off a card), or null. */
  function where() {
    const el = document.activeElement
    const col = el && canvas.contains(el) ? el.closest(COL) : null
    return col ? { col, tile: el.closest(TILE), el } : null
  }

  // ---- the focus: moving it, keeping it in view, and not losing it ----

  /** Scroll the list (up or down) and the canvas (sideways) just far enough for `el` to be seen whole. */
  function show(el) {
    const col = el.closest(COL)
    const box = col && boxOf(col)
    if (box && box.contains(el)) {
      const b = box.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      if (r.top < b.top + EDGE) box.scrollTop -= b.top + EDGE - r.top
      else if (r.bottom > b.bottom - EDGE) box.scrollTop += r.bottom - b.bottom + EDGE
    }
    const c = canvas.getBoundingClientRect()
    const r = (col || el).getBoundingClientRect()
    const pad = Math.max(0, Math.min(SIDE, (c.width - r.width) / 2))
    if (r.left < c.left + pad) canvas.scrollLeft -= c.left + pad - r.left
    else if (r.right > c.right - pad) canvas.scrollLeft += r.right - c.right + pad
  }

  function remember(tile) {
    const col = tile.closest(COL)
    const board = ctx.board()
    last = col && board ? { board: board.id, list: idOf(col), card: idOf(tile), at: tilesOf(col).indexOf(tile), col: columns().indexOf(col) } : null
  }

  /** Put the focus on a card or on "Add a card", and bring it into view. Nothing happens without an element. */
  function go(el) {
    if (!el) return
    const card = el.matches(TILE)
    if (card && hook('focusCard')) ctx.hooks.focusCard(idOf(el))
    if (document.activeElement !== el) el.focus({ preventScroll: true })
    if (card) remember(el)
    else last = null
    show(el)
  }

  /** The first place to land on from the list at `index` rightwards, else from the one before it leftwards. */
  function near(index) {
    const cols = columns()
    for (let i = Math.max(0, index); i < cols.length; i++) {
      const to = landing(cols[i], TOP)
      if (to) return to
    }
    for (let i = Math.min(index, cols.length) - 1; i >= 0; i--) {
      const to = landing(cols[i], TOP)
      if (to) return to
    }
    return null
  }

  /**
   * Keep the keyboard on the canvas when the browser drops the focus. A repaint that takes the focused card away
   * (it was archived, deleted elsewhere, or the filter hides it now) leaves the focus on nothing: it goes to the
   * card that took its place in the list (the next one), else to the one before, else to "Add a card", else to
   * the nearest list. Never to the top of the page. While a popover or a sheet is open this waits for it to close.
   */
  function settle() {
    if (!last || layers.isOpen() || layers.modalOpen() || ctx.drag.active()) return
    const board = ctx.board()
    if (!board || board.id !== last.board) {
      last = null
      return
    }
    const active = document.activeElement
    const own = active && canvas.contains(active) ? active.closest(TILE) : null
    const tile = own && idOf(own) === last.card ? own : tileOf(last.card)
    if (tile && tile.contains(active)) {
      remember(tile) // its place may have changed
      if (moved === last.card) show(tile)
      moved = null
      return
    }
    moved = null
    if (!adrift()) return // the focus is somewhere real
    if (tile) {
      // The card is still there and only the focus was dropped (a menu closed without giving it back, say): the
      // keyboard gets it back. After the pointer (a drag moves the element and blurs it) there is nothing to keep.
      if (keyed) go(tile)
      else last = null
      return
    }
    const col = colOf(last.list)
    const all = col && isOpen(col) ? tilesOf(col) : []
    const to = all[Math.max(0, Math.min(last.at, all.length - 1))] || (col && isOpen(col) && col.querySelector(FOOT)) || near(col ? columns().indexOf(col) : last.col)
    if (to) go(to)
    else last = null
  }

  // ---- the arrow keys ----

  /** The place to land on in the next list in the direction `step` (1 or -1) that has one. */
  function beside(col, step, y) {
    const cols = columns()
    for (let i = cols.indexOf(col) + step; i >= 0 && i < cols.length; i += step) {
      const to = landing(cols[i], y)
      if (to) return to
    }
    return null
  }

  /**
   * An arrow, Home or End. → false when there was nowhere to go from nothing.
   * Sideways the focus lands at the height it is at. Through a run of Left and Right that is the height the run
   * set out from, as a caret keeps its column going down a text: a short or an empty list on the way does not pull
   * the focus up, and going back the same way ends on the card it started from.
   */
  function travel(at, key) {
    if (!at) {
      const to = key === 'Home' || key === 'End' ? null : near(0)
      go(to)
      return !!to
    }
    const all = tilesOf(at.col)
    const from = at.tile || at.el
    const i = at.tile ? all.indexOf(at.tile) : -1
    // Off a card the focus is on the list itself: on its name above the cards, or on "Add a card" below them.
    const box = boxOf(at.col)
    const below = !at.tile && !!box && !!(box.compareDocumentPosition(at.el) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (key === 'ArrowUp') go(at.tile ? all[i - 1] : below ? all[all.length - 1] : null)
    else if (key === 'ArrowDown') go(at.tile ? all[i + 1] : below ? null : all[0] || at.col.querySelector(FOOT))
    else if (key === 'Home') go(all[0])
    else if (key === 'End') go(all[all.length - 1])
    else {
      const r = from.getBoundingClientRect()
      const y = goal && goal.el === from ? goal.y : r.top + r.height / 2
      const to = beside(at.col, key === 'ArrowLeft' ? -1 : 1, y)
      go(to)
      if (to) goal = { el: to, y }
    }
    return true
  }

  // ---- moving the focused card ----

  /** Whether a list is drawn open, as the canvas shows it; before it is drawn, as its record says. */
  function shownOpen(list) {
    const col = colOf(list.id)
    return col ? isOpen(col) : store.value(list, 'collapsed') !== true
  }

  /**
   * The cards of a list that the canvas shows, in order, read from the store: those the filter in force lets
   * through, and those it does not but which stay in view all the same (lists.js keeps a card that was typed while
   * the filter was on, marked `data-kept` and "Not in the filter", until the filter changes).
   */
  function shownCards(listId, filter) {
    const all = cardsOf(store, listId, null, ctx.now())
    if (!filter) return all
    return all.filter((rec) => {
      if (matches(store, rec, filter, ctx.now())) return true
      const tile = tileOf(rec.id)
      return !!tile && tile.hasAttribute('data-kept')
    })
  }

  /**
   * Move the focused card one place up or down (`dy`), or to the same place in the next open list (`dx`), capped
   * at its end: one "Move card" transaction, as a drop makes it. Places are counted on the cards the canvas shows
   * (see shownCards), and read from the store; the card then goes right in front of the shown card it lands before,
   * wherever the hidden ones lie. At an edge nothing happens; when lists lie that way but every one of them is
   * collapsed, a toast says why the card stays (nothing is moved into a list that shows no cards).
   */
  function carry(at, dx, dy) {
    const board = ctx.board()
    const id = idOf(at.tile)
    const card = store.get(id)
    if (!board || !card) return
    const filter = ctx.filter()
    const from = store.value(card, 'list')
    const mine = shownCards(from, filter)
    const i = mine.findIndex((rec) => rec.id === id)
    if (i < 0) return
    let to = from
    let before = null
    if (dy) {
      const j = i + dy
      if (j < 0 || j >= mine.length) return
      before = dy < 0 ? mine[j].id : mine[j + 1] ? mine[j + 1].id : null
    } else {
      const lists = listsOf(store, board.id)
      let k = lists.findIndex((list) => list.id === from)
      if (k < 0) return
      k += dx
      const there = dx < 0 ? k + 1 : lists.length - k // how many lists lie that way
      while (lists[k] && !shownOpen(lists[k])) k += dx
      if (!lists[k]) {
        const side = dx < 0 ? 'left' : 'right'
        if (there > 0) layers.toast((there === 1 ? 'The list on the ' + side + ' is collapsed' : 'The lists on the ' + side + ' are collapsed') + ', so the card stays here. Expand a list to move the card into it.', { key: 'keys-move' })
        return
      }
      to = lists[k].id
      const theirs = shownCards(to, filter)
      before = theirs[i] ? theirs[i].id : null
    }
    moved = id
    // `before` is a card of the whole list already, so the place needs no filter (and a card that is only kept in
    // view is not among the cards a filter knows).
    ctx.act('Move card', () => moveCard(store, id, to, before, { now: ctx.now })).then((ok) => {
      if (!ok && moved === id) moved = null
    })
  }

  function toggleDone(at) {
    const id = idOf(at.tile)
    const card = store.get(id)
    if (!card) return
    const done = store.value(card, 'done') === true
    ctx.act(done ? 'Mark card not done' : 'Mark card done', () => setCardDone(store, id, !done, { now: ctx.now }))
  }

  /** "n": the composer of the list the focus is in, else of the first open list. */
  function compose(at) {
    const col = (at && at.col) || columns().find(isOpen)
    if (!col) return false
    ctx.lists.openComposer(idOf(col))
    if (col.contains(document.activeElement)) show(document.activeElement)
    return true
  }

  /** What the board switcher opens on: the control of the top bar that switches or names the board. */
  function boardAnchor() {
    for (const name of ['board-picker', 'workspace-name', 'board-name', 'app-menu']) {
      const el = ctx.root.querySelector('[data-test="' + name + '"]')
      if (laidOut(el)) return el
    }
    return ctx.root
  }

  // ---- the table ----
  //   id, group, text   what the sheet shows (`data-key` is the id)
  //   keys              the names of its keys (see nameOf); 'Ctrl+…' is only shown: those keys are render.js's
  //   can()             whether it is available now
  //   on                'tile': the focus has to be on a card itself (Enter and Space on a button inside a card
  //                     are the button's); 'card': on a card or inside one; left out: anywhere
  //   repeat            whether a key held down keeps acting
  //   store             true when it reads its place from the store alone: it need not wait for a repaint
  //   run(at, name)     do it; `at` is where() gave. → false when there was nothing to do (the key is not taken)
  const onCard = (name) => (at) => ctx.hooks[name](idOf(at.tile), at.tile)
  const KEYS = [
    { id: 'up-down', group: 'around', text: 'The card above or below', keys: ['ArrowUp', 'ArrowDown'], can: onBoard, repeat: true, run: travel },
    { id: 'left-right', group: 'around', text: 'The list on the left or right', keys: ['ArrowLeft', 'ArrowRight'], can: onBoard, repeat: true, run: travel },
    { id: 'home-end', group: 'around', text: 'The first or last card of the list', keys: ['Home', 'End'], can: onBoard, run: travel },
    {
      id: 'escape',
      group: 'around',
      text: 'Let go of the card',
      keys: ['Escape'],
      can: onBoard,
      on: 'card',
      run() {
        last = null
        document.activeElement.blur()
      },
    },
    { id: 'move-up-down', group: 'move', text: 'Move the card up or down', keys: ['Shift+ArrowUp', 'Shift+ArrowDown'], can: editable, on: 'card', repeat: true, store: true, run: (at, name) => carry(at, 0, name === 'Shift+ArrowUp' ? -1 : 1) },
    { id: 'move-left-right', group: 'move', text: 'Move the card to the list on the left or right', keys: ['Shift+ArrowLeft', 'Shift+ArrowRight', ',', '.'], can: editable, on: 'card', repeat: true, store: true, run: (at, name) => carry(at, name === 'Shift+ArrowLeft' || name === ',' ? -1 : 1, 0) },
    { id: 'open', group: 'card', text: 'Open the card', keys: ['Enter'], can: () => onBoard() && hook('openCard'), on: 'tile', run: onCard('openCard') },
    { id: 'done', group: 'card', text: 'Mark it done, or not done', keys: ['Space'], can: editable, on: 'tile', run: toggleDone },
    { id: 'menu', group: 'card', text: 'Card menu', keys: ['e'], can: () => editable() && hook('cardMenu'), on: 'card', run: onCard('cardMenu') },
    { id: 'labels', group: 'card', text: 'Labels', keys: ['l'], can: () => editable() && hook('labelPicker'), on: 'card', run: onCard('labelPicker') },
    { id: 'due', group: 'card', text: 'Due date', keys: ['d'], can: () => editable() && hook('duePicker'), on: 'card', run: onCard('duePicker') },
    { id: 'archive', group: 'card', text: 'Archive the card', keys: ['c'], can: () => editable() && hook('archiveCards'), on: 'card', run: (at) => ctx.hooks.archiveCards([idOf(at.tile)]) },
    { id: 'new-card', group: 'board', text: 'Add a card to this list, or to the first one', keys: ['n'], can: editable, run: compose },
    { id: 'filter', group: 'board', text: 'Filter the cards', keys: ['/', 'f'], can: () => onBoard() && hook('focusFilter'), run: () => ctx.hooks.focusFilter() },
    { id: 'boards', group: 'board', text: 'Switch boards', keys: ['b'], can: () => hook('openBoards'), run: () => ctx.hooks.openBoards(boardAnchor()) },
    { id: 'undo', group: 'board', text: 'Undo', keys: ['Ctrl+z'], can: writable },
    { id: 'redo', group: 'board', text: 'Redo', keys: ['Ctrl+Shift+z', 'Ctrl+y'], can: writable },
    { id: 'save', group: 'board', text: 'Save now', keys: ['Ctrl+s'], can: () => /^(linked|error)$/.test(ctx.planfile.file.status.state) },
    { id: 'shortcuts', group: 'board', text: 'Show this list', keys: ['?'], can: () => true, run: openShortcuts },
  ]
  const byName = new Map()
  for (const entry of KEYS) if (entry.run) for (const name of entry.keys) byName.set(name, entry)

  // A shortcut that is one character (e, l, d, c, n, /, f, b, ?, comma, full stop) fires for somebody who dictates
  // text or brushes the keyboard: WCAG 2.1.4 asks for a way to turn those off. The switch is in the shortcuts
  // sheet; the choice is interface state, kept like the theme. Arrow keys, Enter, Space, Escape and every key with
  // Shift, Ctrl or Alt are not single characters and are not touched by it.
  const isSingle = (name) => name.length === 1
  const singleOn = () => ctx.state.get('singleKeys') !== false

  // ---- the key handler ----

  /**
   * Whether the shortcuts rest for this key press: another handler took it, text is being composed, a modifier
   * that makes it somebody else's is held (AltGr, which reports as Ctrl+Alt on Windows, only types a character),
   * a popover or a sheet is open, a drag is in flight, the diagnostics screen is showing, or the focus is in a
   * form control.
   */
  function resting(event) {
    if (event.defaultPrevented || event.isComposing || event.metaKey) return true
    if ((event.ctrlKey || event.altKey) && !(event.getModifierState && event.getModifierState('AltGraph'))) return true
    if (layers.isOpen() || layers.modalOpen() || ctx.drag.active()) return true
    if (!canvas.parentElement || canvas.parentElement.closest('[hidden]')) return true
    const target = event.target
    return !!target && target.nodeType === 1 && (target.isContentEditable || target.matches(FIELD))
  }

  /** Whether the focus is where `entry` asks for it: on a card itself ('tile'), on or in a card ('card'), anywhere. */
  const placed = (entry, at) => !entry.on || (!!at && !!at.tile && (entry.on !== 'tile' || at.tile === document.activeElement))

  /**
   * A key that arrives before the canvas has caught up with a change (two presses within one frame, or while the
   * page was busy: a card moved with Shift+Right, then Down) would be read off a canvas that still shows the card at
   * its old place, and take the focus, a menu or a new card there. It waits for the repaint, and every key of the
   * table pressed after it waits behind it: a key does the same whether or not a repaint fell between it and the
   * change before it. The keys that move a card read the store, so a burst of them alone does not wait. (Undo and
   * redo are render.js's keys and act at once, on the store.)
   */
  function wait(name) {
    waiting.push(name)
    watch()
  }

  /** Should the repaint the keys wait for not come (after a change it always does), they are not kept for ever. */
  function watch() {
    if (backstop) return
    backstop = true
    const then = paints
    requestAnimationFrame(() => {
      backstop = false
      if (!waiting.length) return
      if (paints === then) {
        stale = false
        drain()
      }
      if (waiting.length) watch() // a key that waited has changed the board: the rest waits for the next repaint
    })
  }

  /**
   * The keys that waited, in the order they were pressed, once the canvas is painted. One that changes the board
   * makes the rest wait for the next repaint; one that opens a menu, a dialog or a field ends the run: what was
   * pressed after it within the same moment is dropped rather than done to the canvas behind it.
   */
  function drain() {
    while (waiting.length && !stale) {
      const field = document.activeElement && (document.activeElement.isContentEditable || document.activeElement.matches(FIELD))
      if (layers.isOpen() || layers.modalOpen() || ctx.drag.active() || field || !canvas.parentElement || canvas.parentElement.closest('[hidden]')) {
        waiting.length = 0
        return
      }
      const name = waiting.shift()
      const entry = byName.get(name)
      const at = where()
      if (entry && entry.can() && placed(entry, at)) entry.run(at, name)
    }
    if (waiting.length) watch()
  }

  /**
   * A key press: do what the table says, or let it wait its turn. `early` is the capture phase, where a key is only
   * taken to wait and never to act. → whether it is kept back behind a repaint
   */
  function press(event, early) {
    if (typeof event.key !== 'string' || resting(event)) return false
    const name = nameOf(event)
    if (name && isSingle(name) && !singleOn()) return false // turned off in the shortcuts sheet (WCAG 2.1.4)
    const entry = name ? byName.get(name) : null
    if (!entry || !entry.can()) return false
    const at = where()
    if (!placed(entry, at)) return false
    const late = waiting.length > 0 || (stale && !entry.store)
    if (early && !late) return false
    if (event.repeat && !entry.repeat) {
      event.preventDefault()
      return late
    }
    if (late) {
      event.preventDefault()
      wait(name)
      return true
    }
    if (entry.run(at, name) !== false) event.preventDefault()
    return false
  }

  // Bubble phase, on the document: whatever handles a key closer to its element (the canvas opens a card on Enter,
  // an input keeps its own keys, a menu its arrows) has had it first, and a key it took is left alone. The one
  // exception is a key that has to wait for a repaint: the capture listener below takes it before anything else.
  document.addEventListener('keydown', (event) => {
    press(event, false)
  })

  // These only watch. The card that gets the focus is where the keyboard is; the focus going elsewhere on the page,
  // or a press of the pointer off the cards, ends that. The layers (a menu or a dialog opened from the card, a
  // toast) are not "elsewhere": the focus comes back from them.
  const inCard = (el) => canvas.contains(el) && !!el.closest(TILE)
  const lift = () => (held = false)
  document.addEventListener(
    'keydown',
    (event) => {
      if (!held) keyed = true
      if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.shiftKey) goal = null
      // A key that has to wait for a repaint is taken here, before anything closer to its element has it: Enter is
      // the canvas's own key, and would open the card the focus is still on (one that was archived a moment ago,
      // or the one a Down that waits has yet to leave).
      if ((stale || waiting.length) && press(event, true)) event.stopPropagation()
    },
    true,
  )
  document.addEventListener(
    'pointerdown',
    (event) => {
      held = true
      keyed = false
      goal = null
      waiting.length = 0 // the pointer has taken over: keys still waiting for a repaint are not acted on after it
      if (!layers.el.contains(event.target) && !inCard(event.target)) last = null
    },
    true,
  )
  window.addEventListener('pointerup', lift, true)
  window.addEventListener('pointercancel', lift, true)
  window.addEventListener('blur', lift)
  // Nor is the bare canvas: a module whose tile has gone parks the focus there (the card dialog does when its card
  // was archived), and settle() takes it on to the card that took the place. A press on the canvas has let go already.
  document.addEventListener('focusin', (event) => {
    if (goal && goal.el !== event.target) goal = null
    if (inCard(event.target)) remember(event.target.closest(TILE))
    else if (event.target !== canvas && !layers.el.contains(event.target)) last = null
  })
  // A popover or a sheet that closes without giving the focus back (its card has gone meanwhile) leaves it on nothing.
  new MutationObserver(settle).observe(layers.el, { childList: true })

  // ---- the shortcuts sheet ----

  function cap(part) {
    const text = part === 'Ctrl' && mac ? '⌘' : CAPS[part] || (part.length === 1 ? part.toUpperCase() : part)
    return h('kbd', { class: 'pf-kbd', title: CAP_NAMES[part] }, text)
  }

  function paintSheet() {
    const rows = KEYS.filter((entry) => entry.can())
    const on = singleOn()
    const shown = rows.map((entry) => entry.id).join(' ') + (on ? '' : ' single-off')
    if (shown === sheet.shown) return
    sheet.shown = shown
    sheet.single.setAttribute('aria-checked', String(on))
    sheet.singleState.textContent = on ? 'On' : 'Off'
    sheet.singleNote.textContent = on
      ? 'Shortcuts that are a single character (E, L, D, C, N, B, F, /, ?, comma and full stop) can be turned off here.'
      : 'Single-key shortcuts are off: the keys marked “off” below do nothing. Arrow keys, Enter, Space, Escape and keys with Shift or Ctrl work as before.'
    fill(
      sheet.list,
      GROUPS.map(([group, title]) => {
        const mine = rows.filter((entry) => entry.group === group)
        if (!mine.length) return null
        return h(
          'section',
          { class: 'pf-keys-group', test: 'shortcut-group', 'data-group': group },
          h('h3', null, title),
          h(
            'dl',
            null,
            mine.map((entry) => h('div', { class: 'pf-keys-row', test: 'shortcut-row', 'data-key': entry.id }, h('dt', null, entry.text), h('dd', null, entry.keys.map((name) => h('span', { class: 'pf-keys-combo', 'data-off': !on && isSingle(name) ? 'true' : null }, name.split('+').map(cap), !on && isSingle(name) && h('span', { class: 'pf-keys-off' }, 'off')))))),
          ),
        )
      }),
    )
  }

  /** The hook `openShortcuts()`: the keys that work right now, grouped, in a small sheet. */
  function openShortcuts() {
    if (sheet) return
    layers.sheet(
      (body, close) => {
        sheet = { list: h('div', { class: 'pf-keys-list' }), shown: null }
        // The switch for single-character shortcuts: a button that says whether it is on, in words as well.
        sheet.singleState = h('span', { class: 'pf-keys-state', 'aria-hidden': 'true' })
        sheet.single = button('Single-key shortcuts', { class: 'pf-btn pf-keys-switch', test: 'shortcuts-single', role: 'switch', 'aria-checked': 'true', onclick: () => ctx.state.set({ singleKeys: !singleOn() }) })
        sheet.single.append(sheet.singleState)
        sheet.singleNote = h('p', { class: 'pf-keys-note pf-keys-single-note', test: 'shortcuts-single-note' })
        body.classList.add('pf-keys')
        body.append(
          h('header', { class: 'pf-keys-head' }, h('h2', null, 'Keyboard shortcuts'), button('', { class: 'pf-icon-btn', test: 'shortcuts-close', icon: 'x', label: 'Close', onclick: close })),
          sheet.single,
          sheet.singleNote,
          sheet.list,
          h('p', { class: 'pf-keys-note' }, 'Card keys act on the card that has the focus. Keys rest while you type and while a menu or a dialog is open.'),
        )
        paintSheet()
      },
      {
        test: 'shortcuts',
        label: 'Keyboard shortcuts',
        size: 'small',
        focus: '[data-test="shortcuts-close"]',
        onClose: () => (sheet = null), // the sheet itself gives the focus back to what opened it
      },
    )
  }

  ctx.hooks.openShortcuts = openShortcuts
  ctx.menu.push((close) => {
    const row = menuItem(
      'Keyboard shortcuts',
      () => {
        close(true) // the focus goes back to the menu button first: closing the sheet returns it there
        openShortcuts()
      },
      { test: 'menu-shortcuts', icon: 'keyboard' },
    )
    row.append(h('kbd', { class: 'pf-kbd' }, '?'))
    return row
  })
  ctx.planfile.on('change', () => (stale = true))
  ctx.onPaint(() => {
    if (sheet) paintSheet() // what is available can change underneath: the board deleted elsewhere, say
    settle()
    paints++
    stale = false
    // The keys that waited for this go when the whole paint is over (other modules may paint after this one), and
    // still before the browser draws the frame.
    if (waiting.length) Promise.resolve().then(drain)
  })
}
