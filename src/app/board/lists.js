// The canvas of the open board (docs/BOARD.md rule 7): list columns, cards, the card composer and "add another
// list". Elements are kept by record id and reused: a card is redrawn only when its record object, the labels it
// shows, its checklist, the day or its standing with the filter changed. Open inputs (a composer, a list being
// renamed, the new-list field) are elements that paint() never rebuilds, so their text, caret and focus survive
// every repaint; they close quietly when their list is gone.
//
// Every card that an open list shows has its tile in the page, in the order of the store: the keyboard walks the
// tiles in DOM order and a drop can land between any two of them. What keeps a list of thousands of cards quick is
// the style sheet: it lets the browser skip the drawing of tiles that are out of view (content-visibility in
// src/css/board.css; tests/browser/m8-scale.test.mjs holds the numbers). A collapsed list is a strip with its name
// and its count: its tiles stay in the page, put away by the style sheet, so the page always holds what the store
// holds. In a read-only workspace no list is drawn collapsed: nobody should have cards out of sight behind a change
// they cannot make.
//
// Parts (docs/BOARD.md, "ctx.parts"): other modules hand the canvas what to show on a tile (`ctx.parts.tile`) and
// on a list (`ctx.parts.list`). The arrays are read at every paint. A tile is drawn again when its card record is
// another object or when its signature has changed, and the `sig` of every tile part is a piece of that signature.
//
// Which tiles a paint looks at: after changes that concern single cards only (a card's own fields but its place,
// or a record that hangs on a card: a checklist item, a comment) only those tiles are looked at, however long the
// lists are. Every other paint looks at every tile of the board and asks every `sig`: a change to any other record,
// to the filter or the interface state, a new day, new parts, the end of a drag, and any ctx.schedule() that did
// not follow such a change (that is how a part says that something outside the store has changed).
//
// Class names other modules rely on (src/app/board/drag.js): .pf-canvas, .pf-list[data-id] (with data-collapsed
// while it is a strip), .pf-list-head, .pf-list-name, .pf-cards, .pf-card[data-id] (with data-kept while only the
// composer keeps it in view), .pf-newlist. The tiles of a list are the children of its .pf-cards and nothing else is.
import { setListCollapsed } from './actions-canvas.js'
import { addCards, addList, renameList, setCardDone } from './actions.js'
import { button, fill, h, icon, isTextField, place, setCaret } from './dom.js'
import { cardsOf, checkProgress, dueInfo, labelsOf, listsOf, matches, titlesFrom } from './model.js'
import { TYPES, fieldDef } from '../../core/registry.js'

// The four ways a due date is written, made when first needed. (To ask the date itself, toLocaleString with options,
// sets a formatter up at every call, some 40 µs each: in the list of 5,000 cards of m8-scale that was a good quarter
// of the script of a whole paint.) The canvas forgets them before it paints a whole board, so that a time zone the
// machine has changed to is taken up.
const DUE_FORMATS = new Map()

/** A due date in a few characters: "Dec 31", with the year when it is not this one and the time when it has one. */
function dueText(info, now) {
  const year = info.date.getFullYear() !== new Date(now).getFullYear()
  const key = (year ? 'y' : '') + (info.timed ? 't' : '')
  let format = DUE_FORMATS.get(key)
  if (!format) {
    const opts = { month: 'short', day: 'numeric' }
    if (year) opts.year = 'numeric'
    if (info.timed) {
      opts.hour = 'numeric'
      opts.minute = '2-digit'
    }
    format = new Intl.DateTimeFormat(undefined, opts)
    DUE_FORMATS.set(key, format)
  }
  return format.format(info.date)
}

const DUE_WORDS = { done: 'Done', overdue: 'Overdue', soon: 'Due soon', later: 'Due' }
// Each state of a due date has a badge of its own shape: the colour is not the only thing that tells them apart.
const DUE_ICONS = { done: 'check', overdue: 'warn', soon: 'clock', later: 'calendar' }
const WAKE_SLACK_MS = 50 // the day timer rings this long after midnight, never before it

const TILE_ZONES = ['cover', 'flag', 'badge', 'face']
const LIST_ZONES = ['head', 'foot']
// The built-in pieces of a tile by the keys a part names in `replaces`: the zone each is shown in and its place there.
const TILE_PIECES = { labels: { zone: 'flag', order: 10 }, due: { zone: 'badge', order: 20 }, desc: { zone: 'badge', order: 30 }, checks: { zone: 'badge', order: 40 } }
const AFTER = 100 // the place of a part that names none: behind the built-in pieces
// A card whose change touches one of these fields has moved or left; any other field changes its own tile only.
const MOVES = new Set(['list', 'pos', 'archived', 'deleted'])
// The records that hang on a card (a checklist item, a comment): a change to one concerns that card alone.
const ON_CARD = new Set(Object.keys(TYPES).filter((type) => TYPES[type].parent === 'card'))
const SAID_MAX = 60 // how much of a name or of a typed text a toast quotes

const byPlace = (a, b) => a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/**
 * Sort the parts of a surface into its zones (docs/BOARD.md, "ctx.parts"): by `order`, then `key`, the built-in
 * `pieces` (`{ key: { zone, order } }`) among them. A part that `replaces` a piece takes its zone, and its place
 * too unless it has an `order` of its own; the piece is then left out. One part at most replaces a piece: the first
 * by order and key, and any other that names the same piece is left out altogether, as is a part that names a piece
 * this surface does not have, a zone it does not have, or that cannot paint.
 * → { zones: { name: [{ key, order, part }] } (`part` is null for a built-in piece), sigs: [parts that have a sig],
 *     count: how many parts are shown }
 */
export function arrangeParts(parts, zones, pieces = {}) {
  const out = { zones: {}, sigs: [], count: 0 }
  for (const zone of zones) out.zones[zone] = []
  const items = []
  for (const part of parts) {
    if (!part || typeof part.paint !== 'function') continue
    const swaps = part.replaces !== undefined && part.replaces !== null
    const piece = swaps && Object.hasOwn(pieces, part.replaces) ? pieces[part.replaces] : null
    if (swaps && !piece) continue
    const zone = piece ? piece.zone : part.zone
    if (!Object.hasOwn(out.zones, zone)) continue
    items.push({ key: String(part.key), order: Number.isFinite(part.order) ? part.order : piece ? piece.order : AFTER, zone, part, replaces: piece ? part.replaces : null })
  }
  items.sort(byPlace)
  const replaced = new Set()
  for (const item of items) {
    if (item.replaces !== null) {
      if (replaced.has(item.replaces)) continue
      replaced.add(item.replaces)
    }
    out.zones[item.zone].push(item)
    out.count++
    if (typeof item.part.sig === 'function') out.sigs.push(item.part)
  }
  for (const key of Object.keys(pieces)) if (!replaced.has(key)) out.zones[pieces[key].zone].push({ key, order: pieces[key].order, zone: pieces[key].zone, part: null, replaces: null })
  for (const zone of zones) out.zones[zone].sort(byPlace)
  return out
}

/** A name or a typed text as a toast quotes it: on one line, cut where it gets long, in curly quotes. */
function quoted(text, unnamed) {
  const line = String(text || '').replace(/\s+/g, ' ').trim()
  return '“' + (line.length > SAID_MAX ? line.slice(0, SAID_MAX).replace(/[\uD800-\uDBFF]$/, '') + '…' : line || unnamed || '') + '”'
}

/** Let a textarea be as tall as its text. */
function grow(field) {
  field.style.height = 'auto'
  field.style.height = field.scrollHeight + 2 + 'px'
}

/**
 * The canvas of one page. `ctx` is the board context of src/app/board/render.js. It sets the hook
 * `ctx.hooks.focusCard(cardId)`: scroll that card into view, in its list and on the canvas, and give its tile the
 * keyboard focus. Nothing is expanded for it: a card in a collapsed list hands the focus to the strip of that list,
 * and a card that is not on the canvas (filtered out, archived, on another board, gone) leaves the focus alone.
 * The canvas itself can take the focus (it is no tab stop): a module whose tile is gone can leave the focus there.
 * It also puts itself in front of `ctx.schedule`, to know who asked for a paint (see the head of this file).
 * → { el, paint(board), touch(event), openComposer(listId), startRename(listId), openNewList(), closeInputs() }
 *   el                     the scrolling canvas element
 *   paint(board)           bring the canvas in line with the store for this board record (null: clear it)
 *   touch(event)           tell the canvas about a change event before the next paint (which cards to redraw)
 *   openComposer(listId)   open "add a card" in that list and focus it (a collapsed list is expanded first)
 *   startRename(listId)    turn that list's name into an input (a collapsed list is expanded first)
 *   openNewList()          open "add another list" and focus it
 *   closeInputs()          close whatever inline input is open, without saving it
 */
export function mountLists(ctx) {
  const { store } = ctx
  const cols = new Map() // list id → column
  const cards = new Map() // card id → { el, rec, sig, seen, flipAt, list }
  const drafts = new Map() // list id → text left in a composer that was closed
  const touched = new Set() // cards whose checklist changed since the last paint
  const dirty = new Set() // cards that a change since the last paint concerns (see touch)
  const blamed = new Set() // parts that threw: each is named in a toast once
  let threw = false // whether the last call of a part's function failed (see ask)
  const kept = new Set() // cards made in the composer while a filter was in force: in view until the filter changes
  const ui = { composer: null, renaming: null, adding: false }
  let boardId = null
  let labelsSeen = []
  let labelEpoch = 0
  let round = 0
  let painting = 0
  let listCount = 0
  let newList = null // { input } while "add another list" is open
  let newListShown = '' // what newListEl holds: '', 'none', 'form', or the label of its button
  let toEnd = false
  let fresh = true // the board was just opened: no list is on the canvas yet
  let filterKey = '' // the filter the canvas was last painted with, as text
  let stale = false // the store changed and the canvas has not been painted since
  let wantFocus = null // the card focusCard() was asked for while the canvas was stale
  let nextFlip = Infinity // the time at which the next due badge with a time of day turns overdue
  let wakeAt = 0 // the time the wake-up timer is set for
  let wakeTimer = 0
  let keyed = false // the page is being driven with the keyboard: the last input was a key, not a pointer
  let broad = true // the next paint looks at every tile, not only at the cards in `dirty`
  let heard = false // touch() has just read a change that concerns single cards: the ctx.schedule() that follows is its own
  let paintedDay = '' // the day the tiles were last looked at, all of them
  let boardName = '' // the name of the board on screen, for the toast that says it is gone
  let stray = '' // text typed into a composer that has no list to go to: it is in the next composer that opens
  let tileSeen = [] // ctx.parts.tile and ctx.parts.list as the last paint found them
  let listSeen = []
  let tilePlan = arrangeParts(tileSeen, TILE_ZONES, TILE_PIECES)
  let listPlan = arrangeParts(listSeen, LIST_ZONES)
  let redraw = false // the parts are not the ones the tiles were drawn with: this paint draws every tile again

  // Who asks for a paint: the screen, right after it has told touch() about a change, or anybody else. Only a paint
  // that nobody else asked for may look at single cards.
  const askPaint = ctx.schedule
  ctx.schedule = () => {
    if (heard) heard = false
    else broad = true
    askPaint()
  }

  const newListEl = h('div', { class: 'pf-newlist' })
  const el = h('div', { class: 'pf-canvas', test: 'canvas', tabindex: -1 }, newListEl)

  /** What every column is painted with: the time, the day and the filter in force; `part` is what a part is handed. */
  function scene() {
    const now = ctx.now()
    const day = new Date(now).toDateString()
    return { now, day, filter: ctx.filter(), part: { now, day, frozen: ctx.frozen() } }
  }

  // ---- parts ----

  /** Read ctx.parts, at a paint and never earlier. → whether they are not the parts of the last paint */
  function readParts() {
    const now = (name) => (ctx.parts && Array.isArray(ctx.parts[name]) ? ctx.parts[name] : [])
    const same = (a, b) => a.length === b.length && a.every((part, i) => part === b[i])
    const tile = now('tile')
    const list = now('list')
    if (same(tile, tileSeen) && same(list, listSeen)) return false
    tileSeen = tile.slice()
    listSeen = list.slice()
    tilePlan = arrangeParts(tileSeen, TILE_ZONES, TILE_PIECES)
    listPlan = arrangeParts(listSeen, LIST_ZONES)
    return true
  }

  /**
   * Call a function of a part. One that throws has said nothing, and the canvas is painted all the same; an error
   * toast names the part, once (as the menus and the card dialog say it of theirs). `threw` tells the caller that
   * this call failed.
   */
  function ask(part, name, a, b, c, d) {
    threw = false
    try {
      return part[name](a, b, c, d)
    } catch (err) {
      threw = true
      if (!blamed.has(part)) {
        blamed.add(part)
        ctx.layers.toast('Part of the board could not be shown (' + part.key + ')' + (err && err.message ? ': ' + err.message : ''), { kind: 'error', key: 'board-part:' + part.key })
      }
      return null
    }
  }

  /** What a part painted, if it is something to show. */
  const node = (made) => (made && typeof made === 'object' && made.nodeType > 0 ? made : null)

  // ---- cards ----

  function chip(label) {
    const name = store.value(label, 'name') || ''
    const color = store.value(label, 'color')
    // A label without a name is a colour and nothing else: it says which one in words, as a tooltip and to a screen reader.
    return h('span', { class: 'pf-chip', test: 'card-label', 'data-color': color, title: name || color + ' label', role: name ? null : 'img', 'aria-label': name ? null : color + ' label' }, name)
  }

  /** Whether the card menu has anything to offer: read-only, all it can do is open the card. */
  const canMenu = () => !!ctx.hooks.cardMenu && (!ctx.frozen() || !!ctx.hooks.openCard)

  /**
   * What a card's look depends on besides its own record: the labels, the day (for the due badge), the filter, and
   * what the `sig` of every tile part says.
   */
  function sigOf(card, day, odd) {
    let sig = (card.labels ? labelEpoch : '') + '|' + (card.due ? day : '') + (odd ? '|kept' : '')
    for (const part of tilePlan.sigs) sig += '\u001f' + ask(part, 'sig', card)
    return sig
  }

  /**
   * Draw a card. `odd`: the filter in force would hide it, and it is in view because it was just made here.
   * The tile holds, top to bottom: the cover (zone `cover`), the row of label chips (zone `flag`), the title row, the
   * row of badges (zone `badge`) with the faces at its right end (zone `face`). A row with nothing in it is not made:
   * a tile that no part adds to is the tile it always was.
   */
  function drawCard(entry, card, sig, view, odd) {
    const now = view.now
    const done = store.value(card, 'done') === true
    const labels = labelsOf(store, card)
    const due = dueInfo(store.value(card, 'due'), done, now)
    const checks = checkProgress(store, card.id)
    const num = store.value(card, 'num')
    const title = store.value(card, 'title') || ''
    const frozen = ctx.frozen()
    if (!entry.el) entry.el = h('article', { class: 'pf-card', test: 'card-tile', id: card.id, tabindex: 0 })
    entry.el.setAttribute('data-done', String(done))
    entry.el.toggleAttribute('data-kept', odd)
    // What a screen reader says when the keyboard lands on the tile (an article has no name of its own): the title,
    // and in words what the tile tells by colour.
    entry.el.setAttribute('aria-label', [title || 'Untitled card', done && 'done', due && (due.state === 'overdue' || due.state === 'soon') && DUE_WORDS[due.state].toLowerCase()].filter(Boolean).join(', '))
    const piece = (key) =>
      key === 'labels'
        ? labels.map(chip)
        : key === 'due'
          ? due && h('span', { class: 'pf-badge', test: 'card-due', 'data-due': due.state, title: DUE_WORDS[due.state] }, icon(DUE_ICONS[due.state] || 'clock'), dueText(due, now))
          : key === 'desc'
            ? store.value(card, 'desc') && h('span', { class: 'pf-badge', test: 'card-desc', title: 'This card has a description' }, icon('text'))
            : checks.total > 0 && h('span', { class: 'pf-badge', test: 'card-checks', 'data-all': String(checks.done === checks.total), title: 'Checklist' }, icon('checks'), checks.done + '/' + checks.total)
    const zone = (name) => {
      const out = []
      for (const item of tilePlan.zones[name]) {
        let made = item.part ? node(ask(item.part, 'paint', card, view.part)) : piece(item.key)
        // (A part that failed on this card does not take the piece it stood in for with it.)
        if (item.part && threw && item.replaces !== null) made = piece(item.replaces)
        if (Array.isArray(made)) out.push(...made)
        else if (made) out.push(made)
      }
      return out
    }
    const cover = zone('cover')
    const flags = zone('flag')
    const badges = zone('badge')
    const faces = zone('face')
    // (Not a piece a part could replace or go behind: it says how the card stands with the filter, and says it last.)
    if (odd) badges.push(h('span', { class: 'pf-badge', test: 'card-kept', title: 'It stays in view until the filter changes' }, icon('eyeoff'), 'Not in the filter'))
    fill(
      entry.el,
      cover.length > 0 && h('div', { class: 'pf-card-cover', test: 'card-cover' }, cover),
      flags.length > 0 && h('div', { class: 'pf-chips', test: 'card-flags' }, flags),
      h(
        'div',
        { class: 'pf-card-main' },
        button('', { class: 'pf-tick', test: 'card-done', icon: 'check', label: done ? 'Mark as not done' : 'Mark as done', 'aria-pressed': String(done), disabled: frozen }),
        h('span', { class: 'pf-card-title', test: 'card-title' }, title),
        num !== null && h('span', { class: 'pf-num', test: 'card-num' }, '#' + num),
        canMenu() && button('', { class: 'pf-icon-btn pf-card-edit', test: 'card-menu', icon: 'pen', label: 'Card actions' }),
      ),
      (badges.length > 0 || faces.length > 0) && h('div', { class: 'pf-card-meta' }, badges, faces.length > 0 && h('div', { class: 'pf-card-faces', test: 'card-faces' }, faces)),
    )
    entry.rec = card
    entry.sig = sig
    // A due date with a time of day turns overdue at that time, not at midnight.
    entry.flipAt = due && due.timed && !done && due.date.getTime() > now ? due.date.getTime() : 0
  }

  /**
   * Bring a whole column into view sideways. The browser does that for the control that takes the focus only when
   * none of it was in view, so a list that hangs over the edge of the canvas would stay cut off, and the focus ring
   * with it. Called where typing starts, and for the keyboard's focus; never under a press.
   */
  function whole(part) {
    const frame = el.getBoundingClientRect()
    const r = part.getBoundingClientRect()
    if (r.left < frame.left || r.right > frame.right) part.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  // ---- the composer at the foot of a list ----

  /** Scroll a list to its end. Tiles that were never drawn have an estimated height, so look again once they are. */
  function toFoot(col, again = 2) {
    col.box.scrollTop = col.box.scrollHeight
    if (again < 1) return
    requestAnimationFrame(() => {
      if (col.el.isConnected && col.box.scrollTop + col.box.clientHeight < col.box.scrollHeight - 1) toFoot(col, again - 1)
    })
  }

  function closeComposer(refocus) {
    const col = cols.get(ui.composer)
    ui.composer = null
    if (!col) return
    if (col.composer && col.composer.input.value.trim()) drafts.set(col.id, col.composer.input.value)
    else drafts.delete(col.id)
    paintFoot(col)
    if (refocus) (col.foot.firstChild !== col.footParts ? col.foot.firstChild : col.nameBtn).focus()
  }

  /**
   * The inputs of a list need the list open: a collapsed one is expanded first, in one transaction, and drawn at
   * once so that the input is there to take the focus. → false when the list is gone or could not be expanded
   */
  function unfold(col) {
    const here = () => {
      const rec = store.get(col.id)
      return rec && rec.type === 'list' && store.value(rec, 'board') === boardId && store.value(rec, 'archived') !== true ? rec : null
    }
    if (here() && store.value(here(), 'collapsed') === true) ctx.act('Expand list', () => setListCollapsed(store, col.id, false)) // a failure is said in a toast
    const rec = here()
    if (!rec || store.value(rec, 'collapsed') === true) return false
    if (col.shut || col.rec !== rec) paintColumn(col, rec, scene())
    return true
  }

  function openComposer(listId) {
    const col = cols.get(listId)
    if (ctx.frozen() || !col || !unfold(col)) return
    if (ui.composer && ui.composer !== listId) closeComposer(false)
    ui.composer = listId
    paintFoot(col)
    col.composer.input.focus()
    toFoot(col)
    whole(col.el)
  }

  /** Add the titles as cards, in one transaction; the composer stays open for the next one. */
  function submit(col, titles) {
    if (!titles.length) return
    const input = col.composer.input
    const before = input.value
    input.value = ''
    grow(input)
    col.toBottom = true
    ctx
      .act(titles.length === 1 ? 'Add card' : 'Add cards', () => {
        const ids = addCards(store, col.id, titles, { now: ctx.now })
        // Under a filter, a card that was just typed must not vanish: it stays in view until the filter changes.
        if (ctx.filter()) for (const id of ids) kept.add(id)
        return ids
      })
      .then((ok) => {
        if (!ok && col.composer && col.composer.input === input && !input.value) {
          input.value = before // nothing was added: give the text back
          grow(input)
        } else if (ok && titles.length > 1) {
          ctx.sayUndo(titles.length + ' cards added', 'added')
        }
      })
  }

  function composerEl(col) {
    const input = h('textarea', {
      class: 'pf-input pf-composer-input',
      test: 'composer-input',
      rows: 2,
      placeholder: 'Enter a title, or paste a list',
      'aria-label': 'Title of the new card',
      oninput: () => grow(input),
      onkeydown: (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault()
          submit(col, titlesFrom(input.value))
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeComposer(true)
        }
      },
      // Several lines pasted into an empty composer: one card per line, at once and in one transaction.
      onpaste: (event) => {
        const text = event.clipboardData ? event.clipboardData.getData('text') : ''
        const lines = titlesFrom(text)
        const whole = input.selectionStart === 0 && input.selectionEnd === input.value.length
        if (lines.length < 2 || (input.value.trim() && !whole)) return
        event.preventDefault()
        submit(col, lines)
      },
    })
    // What was put aside in this list, and under it what was typed for a list that is gone (see rehome).
    input.value = [drafts.get(col.id), stray].filter(Boolean).join('\n')
    stray = ''
    const form = h(
      'div',
      { class: 'pf-composer', test: 'composer' },
      input,
      h(
        'div',
        { class: 'pf-row' },
        button('Add card', {
          class: 'pf-btn pf-primary',
          test: 'composer-add',
          onclick: () => {
            submit(col, titlesFrom(input.value))
            input.focus()
          },
        }),
        button('', { class: 'pf-icon-btn', test: 'composer-cancel', icon: 'x', label: 'Cancel', onclick: () => closeComposer(true) }),
      ),
    )
    return { el: form, input }
  }

  function paintFoot(col) {
    const want = ctx.frozen() || col.shut ? 'none' : ui.composer === col.id ? 'composer' : 'button'
    if (col.footShown === want) return
    col.footShown = want
    col.composer = null
    if (want === 'composer') {
      col.composer = composerEl(col)
      fill(col.foot, col.composer.el, col.footParts)
      grow(col.composer.input)
    } else {
      fill(col.foot, want === 'button' && button('Add a card', { class: 'pf-btn pf-quiet pf-wide', test: 'composer-open', icon: 'plus', onclick: () => openComposer(col.id) }), col.footParts)
    }
  }

  // ---- the list header, and the strip of a collapsed list ----

  /** Whether the list is drawn as a strip: it is collapsed in the store, and the workspace can be written to. */
  const folded = (col) => !ctx.frozen() && store.value(col.rec, 'collapsed') === true

  /** Collapse or expand a list: one transaction. */
  function fold(col, shut) {
    if (!ctx.frozen()) ctx.act(shut ? 'Collapse list' : 'Expand list', () => setListCollapsed(store, col.id, shut))
  }

  function endRename(col, save) {
    if (ui.renaming !== col.id) return
    ui.renaming = null
    const value = col.nameInput ? col.nameInput.value : ''
    const hadFocus = col.nameInput && document.activeElement === col.nameInput
    paintHead(col)
    if (hadFocus) col.nameBtn.focus()
    if (save) ctx.act('Rename list', () => renameList(store, col.id, value))
  }

  function startRename(listId) {
    const col = cols.get(listId)
    if (!col || ctx.frozen() || !unfold(col)) return
    ui.renaming = listId
    paintHead(col)
    col.nameInput.focus()
    col.nameInput.select()
    whole(col.el)
  }

  function paintHead(col) {
    const name = store.value(col.rec, 'name') || ''
    col.el.setAttribute('aria-label', name || 'List')
    if (ui.renaming === col.id) {
      if (col.nameInput) return
      col.nameInput = h('input', {
        class: 'pf-input pf-list-name-input',
        test: 'list-name-input',
        type: 'text',
        maxlength: fieldDef('list', 'name').max,
        'aria-label': 'List name',
        onkeydown: (event) => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault()
            endRename(col, true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            endRename(col, false)
          }
        },
        // Leaving the field keeps the name, as a click elsewhere on a board would be expected to.
        onblur: () => {
          if (!painting && col.nameInput && col.nameInput.isConnected) endRename(col, true)
        },
      })
      col.nameInput.value = name
      fill(col.title, col.nameInput)
      return
    }
    col.nameInput = null
    col.nameBtn.textContent = name || 'Untitled list'
    col.nameBtn.title = col.shut ? (name || 'Untitled list') + ' (collapsed: press to expand)' : name
    // On a strip the name is the control that expands the list; on an open list it renames.
    if (col.shut) col.nameBtn.setAttribute('aria-expanded', 'false')
    else col.nameBtn.removeAttribute('aria-expanded')
    if (col.title.firstChild !== col.nameBtn) fill(col.title, col.nameBtn)
  }

  function makeColumn(list) {
    const col = { id: list.id, rec: null, shut: null, composer: null, footShown: '', nameInput: null, toBottom: false, count: null, all: [], shown: [], partRec: null, partSig: '', partsShown: 0 }
    col.nameBtn = h('button', { type: 'button', class: 'pf-list-name', test: 'list-name', onclick: () => (col.shut ? fold(col, false) : startRename(col.id)) })
    col.title = h('h2', { class: 'pf-list-title' }, col.nameBtn)
    col.countEl = h('span', { class: 'pf-count', test: 'list-count', role: 'img' }) // read as its aria-label: "4 cards, limit 2, over the limit"
    col.foldBtn = !ctx.frozen() && button('', { class: 'pf-icon-btn pf-list-fold', test: 'list-collapse', icon: 'collapse', label: 'Collapse list', onclick: () => fold(col, true) })
    col.menuBtn = ctx.hooks.listMenu && button('', { class: 'pf-icon-btn pf-list-menu', test: 'list-menu', icon: 'more', label: 'List actions', 'aria-haspopup': 'menu', onclick: () => ctx.hooks.listMenu(col.id, col.menuBtn) })
    // A strip is one target: a press anywhere on it but on its menu button expands the list.
    const onStrip = (event) => {
      if (col.shut && !event.target.closest('button, input')) fold(col, false)
    }
    // Where the parts of other modules go (zones `head` and `foot`): next to the count, and next to "Add a card".
    col.headParts = h('div', { class: 'pf-list-parts', test: 'list-head-parts', hidden: true })
    col.footParts = h('div', { class: 'pf-list-parts', test: 'list-foot-parts', hidden: true })
    col.head = h('header', { class: 'pf-list-head', onclick: onStrip }, col.title, h('span', { class: 'pf-list-open', 'aria-hidden': 'true' }, icon('expand')), col.headParts, col.countEl, col.foldBtn, col.menuBtn)
    col.box = h('div', { class: 'pf-cards', test: 'list-cards' })
    col.note = h('p', { class: 'pf-list-note', test: 'list-note', hidden: true }, 'No matching cards')
    col.foot = h('footer', { class: 'pf-list-foot' })
    col.el = h('section', { class: 'pf-list', test: 'list-column', id: list.id }, col.head, col.box, col.note, col.foot)
    cols.set(list.id, col)
    return col
  }

  /** Bring one column in line with the store. `view` is the scene() it is painted in. */
  function paintColumn(col, list, view) {
    const renamed = col.rec !== list
    if (col.rec && store.value(col.rec, 'collapsed') !== true && store.value(list, 'collapsed') === true) {
      // The list was collapsed just now, here or elsewhere: its open inputs go with it. What was typed into the
      // composer is kept for the next time it opens; a half-typed name is not saved, and a toast says so.
      if (ui.composer === col.id) {
        ui.composer = null
        if (col.composer && col.composer.input.value.trim()) drafts.set(col.id, col.composer.input.value)
      }
      if (ui.renaming === col.id) {
        ui.renaming = null
        unnamed('The list ' + quoted(store.value(col.rec, 'name'), 'Untitled list') + ' was collapsed', col)
      }
    }
    col.rec = list
    const shut = folded(col)
    if (renamed || shut !== col.shut) {
      const inside = shut && col.shut === false && col.el.contains(document.activeElement) ? document.activeElement : null
      col.shut = shut
      col.el.toggleAttribute('data-collapsed', shut)
      paintHead(col)
      // What had the focus in a list that turns into a strip and is not part of the strip (a card, "Collapse list",
      // the composer) hands the focus to the name on the strip; the menu button keeps it.
      if (inside && (!inside.isConnected || inside.getClientRects().length === 0)) col.nameBtn.focus({ preventScroll: true })
    }
    const all = cardsOf(store, list.id, null, view.now)
    const seen = view.filter ? [] : all // the cards in view: with no filter, all of them
    let at = col.box.firstElementChild
    for (const card of all) {
      let odd = false
      if (view.filter) {
        if (!matches(store, card, view.filter, view.now)) {
          if (!kept.has(card.id)) continue
          odd = true
        }
        seen.push(card)
      }
      let entry = cards.get(card.id)
      if (!entry) cards.set(card.id, (entry = { el: null, rec: null, sig: '', seen: 0, flipAt: 0, list: '' }))
      const sig = sigOf(card, view.day, odd)
      if (redraw || entry.rec !== card || entry.sig !== sig || touched.has(card.id) || (entry.flipAt && entry.flipAt <= view.now)) drawCard(entry, card, sig, view, odd)
      entry.seen = round
      entry.list = col.id
      if (entry.flipAt && entry.flipAt < nextFlip) nextFlip = entry.flipAt
      if (at === entry.el) at = at.nextElementSibling
      else place(col.box, entry.el, at)
    }
    col.all = all
    col.shown = seen
    const shown = seen.length
    const limit = store.value(list, 'wip')
    const count = view.filter ? shown + ' of ' + all.length : limit ? all.length + '/' + limit : String(all.length)
    if (col.count !== count) {
      col.count = count
      col.countEl.textContent = count
      col.countEl.title = (view.filter ? shown + ' of ' + all.length + (all.length === 1 ? ' card' : ' cards') + ' shown by the filter' : all.length === 1 ? '1 card' : all.length + ' cards') + (limit ? ', limit ' + limit : '')
      col.countEl.toggleAttribute('data-long', count.length > 4)
    }
    // (Only what is not there already is written: a paint that finds nothing changed touches no element.)
    const over = !!limit && all.length > limit
    if (col.countEl.getAttribute('data-over') !== String(over)) col.countEl.setAttribute('data-over', String(over))
    const label = col.countEl.title + (over ? ', over the limit' : '')
    if (col.countEl.getAttribute('aria-label') !== label) col.countEl.setAttribute('aria-label', label)
    const none = !!view.filter && !shut && shown === 0 && all.length > 0
    if (col.note.hidden === none) col.note.hidden = !none
    paintFoot(col)
    paintParts(col, view)
  }

  /**
   * The parts of a list, in its header and at its foot: drawn again when the list record is another object or when
   * what their `sig` says has changed. `col.shown` and `col.all` are the cards a part is handed.
   */
  function paintParts(col, view) {
    if (!listPlan.count && !col.partsShown) return
    let sig = ''
    for (const part of listPlan.sigs) sig += '\u001f' + ask(part, 'sig', col.rec, col.shown, col.all)
    if (!redraw && col.partRec === col.rec && col.partSig === sig) return
    col.partRec = col.rec
    col.partSig = sig
    col.partsShown = 0
    for (const [zone, box] of [['head', col.headParts], ['foot', col.footParts]]) {
      const made = listPlan.zones[zone].map((item) => node(ask(item.part, 'paint', col.rec, col.shown, col.all, view.part))).filter(Boolean)
      fill(box, made)
      box.hidden = made.length === 0
      col.partsShown += made.length
    }
  }

  // ---- "add another list" ----

  function closeNewList(refocus) {
    ui.adding = false
    paintNewList()
    if (refocus && newListEl.firstChild) newListEl.firstChild.focus()
  }

  function openNewList() {
    if (ctx.frozen() || !boardId) return
    ui.adding = true
    paintNewList()
    newList.input.focus()
    whole(newListEl)
  }

  function submitList() {
    const input = newList.input
    const name = input.value.trim()
    input.focus()
    if (!name) return
    input.value = ''
    toEnd = true
    ctx.act('Add list', () => addList(store, boardId, name)).then((ok) => {
      if (!ok && newList && newList.input === input && !input.value) input.value = name
    })
  }

  function paintNewList() {
    const want = ctx.frozen() ? 'none' : ui.adding ? 'form' : listCount ? 'Add another list' : 'Add a list'
    if (newListShown === want) return
    newListShown = want
    newList = null
    if (want !== 'form') {
      fill(newListEl, want !== 'none' && button(want, { class: 'pf-btn pf-on-board pf-wide', test: 'new-list-open', icon: 'plus', onclick: openNewList }))
      return
    }
    const input = h('input', {
      class: 'pf-input',
      test: 'new-list-input',
      type: 'text',
      maxlength: fieldDef('list', 'name').max,
      placeholder: 'Enter list name',
      'aria-label': 'Name of the new list',
      onkeydown: (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          submitList()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeNewList(true)
        }
      },
    })
    newList = { input }
    fill(
      newListEl,
      h(
        'div',
        { class: 'pf-composer pf-newlist-form', test: 'new-list' },
        input,
        h('div', { class: 'pf-row' }, button('Add list', { class: 'pf-btn pf-primary', test: 'new-list-add', onclick: submitList }), button('', { class: 'pf-icon-btn', test: 'new-list-cancel', icon: 'x', label: 'Cancel', onclick: () => closeNewList(true) })),
      ),
    )
  }

  // ---- the whole canvas ----

  function closeInputs() {
    if (ui.composer) closeComposer(false)
    for (const col of cols.values()) if (ui.renaming === col.id) endRename(col, false)
    if (ui.adding) closeNewList(false)
  }

  function reset() {
    for (const col of cols.values()) col.el.remove()
    cols.clear()
    cards.clear()
    drafts.clear()
    kept.clear()
    ui.composer = null
    ui.renaming = null
    ui.adding = false
    fresh = true
  }

  // ---- what was typed and has nowhere to go ----
  // Text in a composer, a half-typed list name and the name in the form for a new list used to vanish without a
  // word when their list or their board left the screen. What happens now:
  // - the text of a composer, open or put aside, goes to the composer of the list that took the place, and a toast
  //   says where it is. With no list left on the board, or when the board itself is gone, it waits for the next
  //   composer that is opened, and the toast says that;
  // - a list name is short, and there is nothing left to give it to: the toast itself holds it.
  // A board the user has left for another is not gone: what was typed there goes quietly, as it always did.

  /** The text of a list's composer, open or put aside. */
  const typedIn = (col) => (ui.composer === col.id && col.composer ? col.composer.input.value : drafts.get(col.id) || '')

  /** Say that the name being typed for this list was not saved. `why` begins the sentence: what happened to the list. */
  function unnamed(why, col) {
    const name = col.nameInput ? col.nameInput.value.trim() : ''
    if (name && name !== (store.value(col.rec, 'name') || '')) ctx.layers.toast(why + ', so it was not renamed to ' + quoted(name), { kind: 'note', key: 'lost-name' })
  }

  /**
   * Lists have left the canvas with text in their composers (`gone`: [{ at, name, text }], at least one): hand it on,
   * and say so in one toast. Several lists that went in one step hand their text to the same list, the one that took
   * the place of the first of them.
   */
  function rehome(gone) {
    const left = Array.from(el.children, (child) => cols.get(child.getAttribute('data-id'))).filter(Boolean)
    const heir = left[Math.min(gone[0].at, left.length - 1)]
    const text = gone.map((lost) => lost.text).join('\n')
    const why = gone.length === 1 ? 'The list ' + quoted(gone[0].name, 'Untitled list') + ' is gone' : gone.length + ' lists are gone'
    if (!heir) {
      stray = [stray, text].filter(Boolean).join('\n')
      ctx.layers.toast(why + ': what you typed there is kept for the next card you add', { kind: 'note', key: 'lost-text' })
      return
    }
    if (ui.composer === heir.id && heir.composer) {
      const input = heir.composer.input
      input.value = [input.value.trim() && input.value, text].filter(Boolean).join('\n')
      grow(input)
    } else drafts.set(heir.id, [drafts.get(heir.id), text].filter(Boolean).join('\n'))
    ctx.layers.toast(why + ': what you typed there is now in “Add a card” of ' + quoted(store.value(heir.rec, 'name'), 'Untitled list'), { kind: 'note', key: 'lost-text' })
  }

  /** The board on screen is going. When it is gone for good (deleted, archived), say what becomes of what was typed. */
  function farewell() {
    const old = store.get(boardId)
    if (old && old.type === 'board' && store.value(old, 'archived') !== true) return
    const why = 'The board ' + quoted(boardName, 'Untitled board') + ' is gone'
    const texts = []
    for (const col of cols.values()) {
      if (typedIn(col).trim()) texts.push(typedIn(col))
      if (ui.renaming === col.id) unnamed(why + ' and its list ' + quoted(store.value(col.rec, 'name'), 'Untitled list') + ' with it', col)
    }
    const name = ui.adding && newList ? newList.input.value.trim() : ''
    if (name) ctx.layers.toast(why + ', so the list ' + quoted(name) + ' was not added', { kind: 'note', key: 'lost-list' })
    if (!texts.length) return
    stray = [stray, ...texts].filter(Boolean).join('\n')
    ctx.layers.toast(why + ': what you typed there is kept for the next card you add', { kind: 'note', key: 'lost-text' })
  }

  /**
   * A change event, before the paint it leads to. Changes that concern single cards (a card's own fields, but not
   * its place, its list or whether it is on the board; a checklist item or a comment of a card) are noted by card:
   * the paint looks at those tiles alone. Anything else, and the next paint looks at every tile.
   */
  function touch(event) {
    stale = true
    const changes = (event && event.changes) || []
    let few = changes.length > 0
    for (const change of changes) {
      if (change.type === 'card') {
        if (change.kind === 'update' && change.fields && !change.fields.some((field) => MOVES.has(field))) dirty.add(change.id)
        else few = false
      } else if (ON_CARD.has(change.type)) {
        for (const rec of [change.before, change.after]) {
          if (!rec || !rec.card) continue
          dirty.add(rec.card)
          if (change.type === 'check') touched.add(rec.card)
        }
      } else few = false
    }
    if (!few) broad = true
    else if (!heard) {
      heard = true
      Promise.resolve().then(() => (heard = false)) // (should no ctx.schedule() follow, the next one is not mistaken for it)
    }
  }

  /**
   * Due badges read differently once the local day has changed or a due time has passed: wake up then and repaint.
   * A machine that slept through the moment is caught when the page is shown again (below).
   */
  function arm(now) {
    const midnight = new Date(now)
    midnight.setHours(24, 0, 0, 0)
    const at = Math.min(midnight.getTime(), nextFlip)
    if (at === wakeAt) return
    wakeAt = at
    clearTimeout(wakeTimer)
    wakeTimer = setTimeout(() => {
      wakeAt = 0
      ctx.schedule() // every tile is looked at: the day, or the standing of a due time, has changed
    }, Math.max(0, at - now) + WAKE_SLACK_MS)
  }

  /** Scroll a card into view, in its list and on the canvas, and focus its tile (see mountLists). */
  function reveal(cardId) {
    const card = store.get(cardId)
    const col = card ? cols.get(store.value(card, 'list')) : null
    const entry = cards.get(cardId)
    if (!col || !col.el.isConnected) return
    if (col.shut) {
      col.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      col.nameBtn.focus({ preventScroll: true })
      return
    }
    if (!entry || !entry.el.isConnected) return
    const show = () => {
      col.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      entry.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    show()
    entry.el.focus({ preventScroll: true })
    // Far down a long list the way there was measured on estimated heights: look again once the tiles are drawn.
    requestAnimationFrame(() => {
      if (entry.el.isConnected && document.activeElement === entry.el) show()
    })
  }

  ctx.hooks.focusCard = (cardId) => {
    if (stale) {
      wantFocus = cardId // the card may not have its tile, or its place, yet: after the repaint
      askPaint()
    } else reveal(cardId)
  }

  /** What takes the focus of a control whose list is gone: the like control of the list now in its place. */
  function heir(seat) {
    const columns = Array.from(el.children).filter((child) => child !== newListEl)
    const column = seat.at < 0 ? null : columns[Math.min(seat.at, columns.length - 1)] // not in a list: it was the "add a list" form
    const wanted = seat.head ? ['list-name', 'composer-open'] : ['composer-open', 'list-name']
    const found = column && wanted.map((name) => column.querySelector('[data-test="' + name + '"]')).find((node) => node && !node.disabled && node.getClientRects().length > 0)
    return found || newListEl.querySelector('button, input') || el
  }

  /**
   * The paint after changes that concern single cards only (see touch): those tiles are looked at, then the parts
   * of their lists, and nothing is read from the page. → false when a card turns out to need more than that (it has
   * no tile yet, or is not where its tile is): the whole canvas is painted then.
   */
  function paintFew(view) {
    const lists = new Set()
    for (const id of dirty) {
      const card = store.get(id)
      const entry = cards.get(id)
      const col = card && card.type === 'card' && store.value(card, 'archived') !== true ? cols.get(store.value(card, 'list')) : null
      if (!entry) {
        if (col) return false
        continue // a card of another board, or one in the archive
      }
      if (!col || col.id !== entry.list) return false
      const sig = sigOf(card, view.day, false)
      if (entry.rec !== card || entry.sig !== sig || touched.has(id) || (entry.flipAt && entry.flipAt <= view.now)) {
        if (entry.rec !== card) {
          const at = col.all.indexOf(entry.rec) // the cards a list part is handed: this one is another object now
          if (at < 0) return false
          col.all[at] = card
        }
        drawCard(entry, card, sig, view, false)
        if (entry.flipAt && entry.flipAt < nextFlip) nextFlip = entry.flipAt
      }
      lists.add(col)
    }
    for (const col of lists) paintParts(col, view)
    return true
  }

  /** Every list and every tile of the board, brought in line with the store. → the seat of a menu left without its list, or null */
  function paintAll(board, view) {
    DUE_FORMATS.clear()
    const labels = store.list('label')
    if (labels.length !== labelsSeen.length || labels.some((label, i) => label !== labelsSeen[i])) {
      labelsSeen = labels
      labelEpoch++
    }
    const key = view.filter ? JSON.stringify(view.filter) : ''
    if (key !== filterKey) {
      filterKey = key
      kept.clear()
    }
    round++
    nextFlip = Infinity
    boardName = store.value(board, 'name') || ''

    const lists = listsOf(store, board.id)
    listCount = lists.length
    const wanted = new Set(lists.map((list) => list.id))
    const gone = []
    let orphan = null
    for (const col of Array.from(cols.values())) {
      if (wanted.has(col.id)) continue
      const at = Array.prototype.indexOf.call(el.children, col.el)
      // The menu of this list may be open and hold the keyboard. It closes when it sees that its list is gone,
      // after this paint, and has no button left to hand the focus back to.
      const held = document.activeElement && document.activeElement.closest('.pf-pop')
      if (!orphan && held && col.el.querySelector('.pf-list-head [aria-expanded="true"]')) orphan = { at, head: true }
      // What was typed in it is not dropped without a word (see rehome).
      const name = store.value(col.rec, 'name')
      if (typedIn(col).trim()) gone.push({ at, name, text: typedIn(col) })
      if (ui.renaming === col.id) unnamed('The list ' + quoted(name, 'Untitled list') + ' is gone', col)
      if (ui.composer === col.id) ui.composer = null
      if (ui.renaming === col.id) ui.renaming = null
      drafts.delete(col.id)
      col.el.remove()
      cols.delete(col.id)
    }
    let at = el.firstElementChild
    for (const list of lists) {
      const col = cols.get(list.id) || makeColumn(list)
      paintColumn(col, list, view)
      if (at === col.el) at = at.nextElementSibling
      else {
        const top = col.box.scrollTop
        place(el, col.el, at)
        if (col.box.scrollTop !== top) col.box.scrollTop = top
      }
      if (col.toBottom) {
        col.toBottom = false
        if (!col.shut) toFoot(col)
      }
    }
    for (const [id, entry] of cards) {
      if (entry.seen === round) continue
      entry.el.remove()
      cards.delete(id)
    }
    if (gone.length) rehome(gone)
    paintNewList()
    el.toggleAttribute('data-can-open', !!ctx.hooks.openCard)
    if (fresh) {
      // A board starts at its first list. Set after the lists are in: where lists snap (small screens), the
      // browser would otherwise stay with what it had snapped to, the "add a list" button at the far end.
      fresh = false
      el.scrollLeft = 0
    } else if (toEnd) el.scrollLeft = el.scrollWidth
    toEnd = false
    return orphan
  }

  function paint(board) {
    if (!board) {
      if (boardId) farewell()
      reset()
      boardId = null
      broad = true
      dirty.clear()
      touched.clear()
      stale = false
      wantFocus = null
      return
    }
    painting++
    try {
      // What had the focus: an element that is rebuilt (a card's tick) gets it back by its data-test and data-id.
      const active = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null
      const caret = active && isTextField(active) ? [active.selectionStart, active.selectionEnd] : null
      const owner = active && active.closest('[data-id]')
      const trail = active && owner ? [owner.getAttribute('data-id'), active.getAttribute('data-test')] : null
      // Where it sat, should it leave with its list or its board (a card that leaves is the keys' to follow).
      const seat = active && active !== el && !active.closest('.pf-card') ? { at: Array.prototype.indexOf.call(el.children, active.closest('.pf-list')), head: !!active.closest('.pf-list-head') } : null

      if (board.id !== boardId) {
        if (boardId) farewell()
        reset()
        boardId = board.id
        broad = true
      }
      if (readParts()) redraw = true
      const view = scene()
      // Single cards, when that is all that has changed since every tile was last looked at; else all of them.
      const few = !broad && !redraw && !fresh && !view.filter && filterKey === '' && view.day === paintedDay && nextFlip > view.now && dirty.size > 0
      let orphan = null
      if (!few || !paintFew(view)) {
        orphan = paintAll(board, view)
        paintedDay = view.day
        redraw = false
      }
      broad = false
      dirty.clear()
      touched.clear()

      // The focus goes back to what had it, unless the paint itself has handed it on inside the canvas.
      const now = document.activeElement
      if (active && now !== active && !(now && el.contains(now))) {
        if (active.isConnected) {
          active.focus({ preventScroll: true })
          if (caret) setCaret(active, caret[0], caret[1])
        } else {
          const where = trail && trail[1] ? '[data-id="' + trail[0] + '"]' : ''
          const what = where ? '[data-test="' + trail[1] + '"]' : ''
          let again = where ? el.querySelector(where + what + ', ' + where + ' ' + what) : null
          if (again && again.disabled) again = null
          // Its list was deleted, archived or moved away, or its board left the screen (an input in a list, a
          // button in a list's head): the keyboard goes to the list that took the place, or to "add a list". It is
          // never left on <body>.
          if (!again && seat) again = heir(seat)
          if (again) again.focus({ preventScroll: true })
        }
      }
      if (orphan) {
        // Once everything that follows this paint has closed what it closes: a keyboard left on nothing goes to the
        // list that took the place.
        Promise.resolve().then(() => {
          const at = document.activeElement
          if (!at || at === document.body || at === document.documentElement || at === el || !at.isConnected) heir(orphan).focus({ preventScroll: true })
        })
      }
      stale = false
      if (wantFocus) {
        const id = wantFocus
        wantFocus = null
        reveal(id)
      }
      arm(view.now)
    } finally {
      painting--
    }
  }

  // One listener for all the cards: there can be thousands.
  el.addEventListener('click', (event) => {
    const cardEl = event.target.closest('.pf-card')
    if (!cardEl || !el.contains(cardEl)) return
    const id = cardEl.getAttribute('data-id')
    const card = store.get(id)
    if (!card) return
    if (event.target.closest('.pf-tick')) {
      if (!ctx.frozen()) ctx.act(store.value(card, 'done') === true ? 'Mark card not done' : 'Mark card done', () => setCardDone(store, id, store.value(card, 'done') !== true, { now: ctx.now }))
      return
    }
    const edit = event.target.closest('.pf-card-edit')
    if (edit) {
      if (ctx.hooks.cardMenu) ctx.hooks.cardMenu(id, edit)
    } else if (ctx.hooks.openCard) ctx.hooks.openCard(id, cardEl)
  })
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !event.target.classList || !event.target.classList.contains('pf-card') || !ctx.hooks.openCard) return
    event.preventDefault()
    ctx.hooks.openCard(event.target.getAttribute('data-id'), event.target)
  })
  // The right mouse button and the context-menu key (the browser makes one event of both) open the menu of the card
  // or of the list under them, where another module offers one. Otherwise, and in a text field, the browser's own
  // menu shows. A finger held down picks a card up instead (src/app/board/drag.js).
  el.addEventListener('contextmenu', (event) => {
    if (event.pointerType === 'touch' || isTextField(event.target) || (ctx.drag && ctx.drag.active())) return
    const cardEl = event.target.closest('.pf-card')
    if (cardEl) {
      const id = cardEl.getAttribute('data-id')
      if (!canMenu() || !store.get(id)) return
      event.preventDefault()
      ctx.hooks.cardMenu(id, cardEl)
      return
    }
    const head = event.target.closest('.pf-list-head')
    const col = head && cols.get(head.parentNode.getAttribute('data-id'))
    if (!col || !ctx.hooks.listMenu) return
    event.preventDefault()
    ctx.hooks.listMenu(col.id, col.menuBtn || col.nameBtn)
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) ctx.schedule() // the day may have changed while the page was out of sight
  })
  // With the keyboard, the column of the control that takes the focus comes into view whole. (Not with a pointer:
  // the canvas must not move under a press.)
  document.addEventListener('keydown', () => (keyed = true), true)
  document.addEventListener('pointerdown', () => (keyed = false), true)
  el.addEventListener('focusin', (event) => {
    if (!keyed || painting) return
    const part = event.target.closest('.pf-list, .pf-newlist')
    if (part && part.parentNode === el) whole(part)
  })

  return { el, paint, touch, openComposer, startRename, openNewList, closeInputs }
}
