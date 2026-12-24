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
// Class names other modules rely on (src/app/board/drag.js): .pf-canvas, .pf-list[data-id] (with data-collapsed
// while it is a strip), .pf-list-head, .pf-cards, .pf-card[data-id] (with data-kept while only the composer keeps
// it in view), .pf-newlist.
import { setListCollapsed } from './actions-canvas.js'
import { addCards, addList, renameList, setCardDone } from './actions.js'
import { button, fill, h, icon, isTextField, place, setCaret } from './dom.js'
import { cardsOf, checkProgress, dueInfo, labelsOf, listsOf, matches, titlesFrom } from './model.js'
import { fieldDef } from '../../core/registry.js'

/** A due date in a few characters: "Dec 31", with the year when it is not this one and the time when it has one. */
function dueText(info, now) {
  const opts = { month: 'short', day: 'numeric' }
  if (info.date.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric'
  if (info.timed) {
    opts.hour = 'numeric'
    opts.minute = '2-digit'
  }
  return info.date.toLocaleString(undefined, opts)
}

const DUE_WORDS = { done: 'Done', overdue: 'Overdue', soon: 'Due soon', later: 'Due' }
// Each state of a due date has a badge of its own shape: the colour is not the only thing that tells them apart.
const DUE_ICONS = { done: 'check', overdue: 'warn', soon: 'clock', later: 'calendar' }
const WAKE_SLACK_MS = 50 // the day timer rings this long after midnight, never before it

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
  const cards = new Map() // card id → { el, rec, sig, seen, flipAt }
  const drafts = new Map() // list id → text left in a composer that was closed
  const touched = new Set() // cards whose checklist changed since the last paint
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

  const newListEl = h('div', { class: 'pf-newlist' })
  const el = h('div', { class: 'pf-canvas', test: 'canvas', tabindex: -1 }, newListEl)

  /** What every column is painted with: the time, the day and the filter in force. */
  function scene() {
    const now = ctx.now()
    return { now, day: new Date(now).toDateString(), filter: ctx.filter() }
  }

  // ---- cards ----

  function chip(label) {
    const name = store.value(label, 'name') || ''
    const color = store.value(label, 'color')
    // A label without a name is a colour and nothing else: it says which one in words, as a tooltip and to a screen reader.
    return h('span', { class: 'pf-chip', test: 'card-label', 'data-color': color, title: name || color + ' label', role: name ? null : 'img', 'aria-label': name ? null : color + ' label' }, name)
  }

  /** Whether the card menu has anything to offer: read-only, all it can do is open the card. */
  const canMenu = () => !!ctx.hooks.cardMenu && (!ctx.frozen() || !!ctx.hooks.openCard)

  /** What a card's look depends on besides its own record: the labels, the day (for the due badge), the filter. */
  const sigOf = (card, day, odd) => (card.labels ? labelEpoch : '') + '|' + (card.due ? day : '') + (odd ? '|kept' : '')

  /** Draw a card. `odd`: the filter in force would hide it, and it is in view because it was just made here. */
  function drawCard(entry, card, sig, now, odd) {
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
    const badges = [
      due && h('span', { class: 'pf-badge', test: 'card-due', 'data-due': due.state, title: DUE_WORDS[due.state] }, icon(DUE_ICONS[due.state] || 'clock'), dueText(due, now)),
      store.value(card, 'desc') && h('span', { class: 'pf-badge', test: 'card-desc', title: 'This card has a description' }, icon('text')),
      checks.total > 0 && h('span', { class: 'pf-badge', test: 'card-checks', 'data-all': String(checks.done === checks.total), title: 'Checklist' }, icon('checks'), checks.done + '/' + checks.total),
      odd && h('span', { class: 'pf-badge', test: 'card-kept', title: 'It stays in view until the filter changes' }, icon('eyeoff'), 'Not in the filter'),
    ].filter(Boolean)
    fill(
      entry.el,
      labels.length > 0 && h('div', { class: 'pf-chips', test: 'card-labels' }, labels.map(chip)),
      h(
        'div',
        { class: 'pf-card-main' },
        button('', { class: 'pf-tick', test: 'card-done', icon: 'check', label: done ? 'Mark as not done' : 'Mark as done', 'aria-pressed': String(done), disabled: frozen }),
        h('span', { class: 'pf-card-title', test: 'card-title' }, title),
        num !== null && h('span', { class: 'pf-num', test: 'card-num' }, '#' + num),
        canMenu() && button('', { class: 'pf-icon-btn pf-card-edit', test: 'card-menu', icon: 'pen', label: 'Card actions' }),
      ),
      badges.length > 0 && h('div', { class: 'pf-card-meta' }, badges),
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
    if (refocus) (col.foot.firstChild || col.nameBtn).focus()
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
    input.value = drafts.get(col.id) || ''
    const node = h(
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
    return { el: node, input }
  }

  function paintFoot(col) {
    const want = ctx.frozen() || col.shut ? 'none' : ui.composer === col.id ? 'composer' : 'button'
    if (col.footShown === want) return
    col.footShown = want
    col.composer = null
    if (want === 'composer') {
      col.composer = composerEl(col)
      fill(col.foot, col.composer.el)
      grow(col.composer.input)
    } else {
      fill(col.foot, want === 'button' && button('Add a card', { class: 'pf-btn pf-quiet pf-wide', test: 'composer-open', icon: 'plus', onclick: () => openComposer(col.id) }))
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
    const col = { id: list.id, rec: null, shut: null, composer: null, footShown: '', nameInput: null, toBottom: false, count: null }
    col.nameBtn = h('button', { type: 'button', class: 'pf-list-name', test: 'list-name', onclick: () => (col.shut ? fold(col, false) : startRename(col.id)) })
    col.title = h('h2', { class: 'pf-list-title' }, col.nameBtn)
    col.countEl = h('span', { class: 'pf-count', test: 'list-count', role: 'img' }) // read as its aria-label: "4 cards, limit 2, over the limit"
    col.foldBtn = !ctx.frozen() && button('', { class: 'pf-icon-btn pf-list-fold', test: 'list-collapse', icon: 'collapse', label: 'Collapse list', onclick: () => fold(col, true) })
    col.menuBtn = ctx.hooks.listMenu && button('', { class: 'pf-icon-btn pf-list-menu', test: 'list-menu', icon: 'more', label: 'List actions', 'aria-haspopup': 'menu', onclick: () => ctx.hooks.listMenu(col.id, col.menuBtn) })
    // A strip is one target: a press anywhere on it but on its menu button expands the list.
    const onStrip = (event) => {
      if (col.shut && !event.target.closest('button, input')) fold(col, false)
    }
    col.head = h('header', { class: 'pf-list-head', onclick: onStrip }, col.title, h('span', { class: 'pf-list-open', 'aria-hidden': 'true' }, icon('expand')), col.countEl, col.foldBtn, col.menuBtn)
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
      // composer is kept for the next time it opens; a half-typed name is dropped.
      if (ui.composer === col.id) {
        ui.composer = null
        if (col.composer && col.composer.input.value.trim()) drafts.set(col.id, col.composer.input.value)
      }
      if (ui.renaming === col.id) ui.renaming = null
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
    let shown = 0
    let at = col.box.firstElementChild
    for (const card of all) {
      let odd = false
      if (view.filter && !matches(store, card, view.filter, view.now)) {
        if (!kept.has(card.id)) continue
        odd = true
      }
      shown++
      let entry = cards.get(card.id)
      if (!entry) cards.set(card.id, (entry = { el: null, rec: null, sig: '', seen: 0, flipAt: 0 }))
      const sig = sigOf(card, view.day, odd)
      if (entry.rec !== card || entry.sig !== sig || touched.has(card.id) || (entry.flipAt && entry.flipAt <= view.now)) drawCard(entry, card, sig, view.now, odd)
      entry.seen = round
      if (entry.flipAt && entry.flipAt < nextFlip) nextFlip = entry.flipAt
      if (at === entry.el) at = at.nextElementSibling
      else place(col.box, entry.el, at)
    }
    const limit = store.value(list, 'wip')
    const count = view.filter ? shown + ' of ' + all.length : limit ? all.length + '/' + limit : String(all.length)
    if (col.count !== count) {
      col.count = count
      col.countEl.textContent = count
      col.countEl.title = (view.filter ? shown + ' of ' + all.length + (all.length === 1 ? ' card' : ' cards') + ' shown by the filter' : all.length === 1 ? '1 card' : all.length + ' cards') + (limit ? ', limit ' + limit : '')
      col.countEl.toggleAttribute('data-long', count.length > 4)
    }
    col.countEl.setAttribute('data-over', String(!!limit && all.length > limit))
    col.countEl.setAttribute('aria-label', col.countEl.title + (limit && all.length > limit ? ', over the limit' : ''))
    const none = !!view.filter && !shut && shown === 0 && all.length > 0
    if (col.note.hidden === none) col.note.hidden = !none
    paintFoot(col)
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

  function touch(event) {
    stale = true
    for (const change of event.changes) {
      if (change.type !== 'check') continue
      const rec = change.after || change.before
      if (rec && rec.card) touched.add(rec.card)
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
      ctx.schedule()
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
      ctx.schedule()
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

  function paint(board) {
    if (!board) {
      reset()
      boardId = null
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
        reset()
        boardId = board.id
      }
      const labels = store.list('label')
      if (labels.length !== labelsSeen.length || labels.some((label, i) => label !== labelsSeen[i])) {
        labelsSeen = labels
        labelEpoch++
      }
      const view = scene()
      const key = view.filter ? JSON.stringify(view.filter) : ''
      if (key !== filterKey) {
        filterKey = key
        kept.clear()
      }
      round++
      nextFlip = Infinity

      const lists = listsOf(store, board.id)
      listCount = lists.length
      const wanted = new Set(lists.map((list) => list.id))
      let orphan = null
      for (const col of Array.from(cols.values())) {
        if (wanted.has(col.id)) continue
        // The menu of this list may be open and hold the keyboard. It closes when it sees that its list is gone,
        // after this paint, and has no button left to hand the focus back to.
        const held = document.activeElement && document.activeElement.closest('.pf-pop')
        if (!orphan && held && col.el.querySelector('.pf-list-head [aria-expanded="true"]')) orphan = { at: Array.prototype.indexOf.call(el.children, col.el), head: true }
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
      touched.clear()
      paintNewList()
      el.toggleAttribute('data-can-open', !!ctx.hooks.openCard)
      if (fresh) {
        // A board starts at its first list. Set after the lists are in: where lists snap (small screens), the
        // browser would otherwise stay with what it had snapped to, the "add a list" button at the far end.
        fresh = false
        el.scrollLeft = 0
      } else if (toEnd) el.scrollLeft = el.scrollWidth
      toEnd = false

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
