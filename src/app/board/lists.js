// The canvas of the open board (docs/BOARD.md rule 7): list columns, cards, the card composer and "add another
// list". Elements are kept by record id and reused: a card is redrawn only when its record object, the labels it
// shows, its checklist or the day changed. Open inputs (a composer, a list being renamed, the new-list field) are
// elements that paint() never rebuilds, so their text, caret and focus survive every repaint; they close quietly
// when their list is gone.
//
// Class names other modules rely on (src/app/board/drag.js): .pf-canvas, .pf-list[data-id], .pf-list-head,
// .pf-cards, .pf-card[data-id], .pf-newlist.
import { addCards, addList, renameList, setCardDone } from './actions.js'
import { button, fill, h, icon, isTextField, place, setCaret } from './dom.js'
import { cardsOf, checkProgress, dueInfo, labelsOf, listsOf, titlesFrom } from './model.js'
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

/** Let a textarea be as tall as its text. */
function grow(field) {
  field.style.height = 'auto'
  field.style.height = field.scrollHeight + 2 + 'px'
}

/**
 * The canvas of one page. `ctx` is the board context of src/app/board/render.js.
 * → { el, paint(board), touch(event), openComposer(listId), startRename(listId), openNewList(), closeInputs() }
 *   el                     the scrolling canvas element
 *   paint(board)           bring the canvas in line with the store for this board record (null: clear it)
 *   touch(event)           tell the canvas about a change event before the next paint (which cards to redraw)
 *   openComposer(listId)   open "add a card" in that list and focus it
 *   startRename(listId)    turn that list's name into an input
 *   openNewList()          open "add another list" and focus it
 *   closeInputs()          close whatever inline input is open, without saving it
 */
export function mountLists(ctx) {
  const { store } = ctx
  const cols = new Map() // list id → column
  const cards = new Map() // card id → { el, rec, sig, seen }
  const drafts = new Map() // list id → text left in a composer that was closed
  const touched = new Set() // cards whose checklist changed since the last paint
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

  const newListEl = h('div', { class: 'pf-newlist' })
  const el = h('div', { class: 'pf-canvas', test: 'canvas' }, newListEl)

  // ---- cards ----

  function chip(label) {
    const name = store.value(label, 'name') || ''
    return h('span', { class: 'pf-chip', test: 'card-label', 'data-color': store.value(label, 'color'), title: name || null }, name)
  }

  /** What a card's look depends on besides its own record: the labels and the day (for the due badge). */
  const sigOf = (card, day) => (card.labels ? labelEpoch : '') + '|' + (card.due ? day : '')

  function drawCard(entry, card, day) {
    const now = ctx.now()
    const done = store.value(card, 'done') === true
    const labels = labelsOf(store, card)
    const due = dueInfo(store.value(card, 'due'), done, now)
    const checks = checkProgress(store, card.id)
    const num = store.value(card, 'num')
    const title = store.value(card, 'title') || ''
    const frozen = ctx.frozen()
    if (!entry.el) entry.el = h('article', { class: 'pf-card', test: 'card-tile', id: card.id, tabindex: 0 })
    entry.el.setAttribute('data-done', String(done))
    const badges = [
      due && h('span', { class: 'pf-badge', test: 'card-due', 'data-due': due.state, title: DUE_WORDS[due.state] }, icon('clock'), dueText(due, now)),
      store.value(card, 'desc') && h('span', { class: 'pf-badge', test: 'card-desc', title: 'This card has a description' }, icon('text')),
      checks.total > 0 && h('span', { class: 'pf-badge', test: 'card-checks', 'data-all': String(checks.done === checks.total), title: 'Checklist' }, icon('checks'), checks.done + '/' + checks.total),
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
        ctx.hooks.cardMenu && !frozen && button('', { class: 'pf-icon-btn pf-card-edit', test: 'card-menu', icon: 'pen', label: 'Card actions' }),
      ),
      badges.length > 0 && h('div', { class: 'pf-card-meta' }, badges),
    )
    entry.rec = card
    entry.sig = sigOf(card, day)
  }

  // ---- the composer at the foot of a list ----

  function closeComposer(refocus) {
    const col = cols.get(ui.composer)
    ui.composer = null
    if (!col) return
    if (col.composer && col.composer.input.value.trim()) drafts.set(col.id, col.composer.input.value)
    else drafts.delete(col.id)
    paintFoot(col)
    if (refocus && col.foot.firstChild) col.foot.firstChild.focus()
  }

  function openComposer(listId) {
    if (ctx.frozen() || !cols.has(listId)) return
    if (ui.composer && ui.composer !== listId) closeComposer(false)
    ui.composer = listId
    const col = cols.get(listId)
    paintFoot(col)
    col.composer.input.focus()
    col.box.scrollTop = col.box.scrollHeight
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
      .act(titles.length === 1 ? 'Add card' : 'Add cards', () => addCards(store, col.id, titles, { now: ctx.now }))
      .then((ok) => {
        if (!ok && col.composer && col.composer.input === input && !input.value) {
          input.value = before // nothing was added: give the text back
          grow(input)
        } else if (ok && titles.length > 1) {
          ctx.layers.toast(titles.length + ' cards added', { key: 'added', action: 'Undo', onAction: () => ctx.act('Undo', () => store.undo()) })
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
    const want = ctx.frozen() ? 'none' : ui.composer === col.id ? 'composer' : 'button'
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

  // ---- the list header ----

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
    if (!col || ctx.frozen()) return
    ui.renaming = listId
    paintHead(col)
    col.nameInput.focus()
    col.nameInput.select()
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
    col.nameBtn.title = name
    if (col.title.firstChild !== col.nameBtn) fill(col.title, col.nameBtn)
  }

  function makeColumn(list) {
    const col = { id: list.id, rec: null, composer: null, footShown: '', nameInput: null, toBottom: false, count: -1 }
    col.nameBtn = h('button', { type: 'button', class: 'pf-list-name', test: 'list-name', onclick: () => startRename(col.id) })
    col.title = h('h2', { class: 'pf-list-title' }, col.nameBtn)
    col.countEl = h('span', { class: 'pf-count', test: 'list-count' })
    col.menuBtn = ctx.hooks.listMenu && button('', { class: 'pf-icon-btn', test: 'list-menu', icon: 'more', label: 'List actions', 'aria-haspopup': 'menu', onclick: () => ctx.hooks.listMenu(col.id, col.menuBtn) })
    col.head = h('header', { class: 'pf-list-head' }, col.title, col.countEl, col.menuBtn)
    col.box = h('div', { class: 'pf-cards', test: 'list-cards' })
    col.foot = h('footer', { class: 'pf-list-foot' })
    col.el = h('section', { class: 'pf-list', test: 'list-column', id: list.id }, col.head, col.box, col.foot)
    cols.set(list.id, col)
    return col
  }

  function paintColumn(col, list, day) {
    if (col.rec !== list) {
      col.rec = list
      paintHead(col)
    }
    const shown = cardsOf(store, list.id, ctx.filter(), ctx.now())
    let at = 0
    for (const card of shown) {
      let entry = cards.get(card.id)
      if (!entry) cards.set(card.id, (entry = { el: null, rec: null, sig: '', seen: 0 }))
      if (entry.rec !== card || touched.has(card.id) || entry.sig !== sigOf(card, day)) drawCard(entry, card, day)
      entry.seen = round
      const here = col.box.children[at]
      if (here !== entry.el) place(col.box, entry.el, here || null)
      at++
    }
    const limit = store.value(list, 'wip')
    const count = limit ? shown.length + '/' + limit : String(shown.length)
    if (col.count !== count) {
      col.count = count
      col.countEl.textContent = count
      col.countEl.title = shown.length === 1 ? '1 card' : shown.length + ' cards' + (limit ? ', limit ' + limit : '')
    }
    col.countEl.setAttribute('data-over', String(!!limit && shown.length > limit))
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
    ui.composer = null
    ui.renaming = null
    ui.adding = false
    fresh = true
  }

  function touch(event) {
    for (const change of event.changes) {
      if (change.type !== 'check') continue
      const rec = change.after || change.before
      if (rec && rec.card) touched.add(rec.card)
    }
  }

  function paint(board) {
    if (!board) {
      reset()
      boardId = null
      return
    }
    painting++
    try {
      // What had the focus: an element that is rebuilt (a card's tick) gets it back by its data-test and data-id.
      const active = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null
      const caret = active && isTextField(active) ? [active.selectionStart, active.selectionEnd] : null
      const owner = active && active.closest('[data-id]')
      const trail = active && owner ? [owner.getAttribute('data-id'), active.getAttribute('data-test')] : null

      if (board.id !== boardId) {
        reset()
        boardId = board.id
      }
      const labels = store.list('label')
      if (labels.length !== labelsSeen.length || labels.some((label, i) => label !== labelsSeen[i])) {
        labelsSeen = labels
        labelEpoch++
      }
      const day = new Date(ctx.now()).toDateString()
      round++

      const lists = listsOf(store, board.id)
      listCount = lists.length
      const wanted = new Set(lists.map((list) => list.id))
      for (const col of Array.from(cols.values())) {
        if (wanted.has(col.id)) continue
        if (ui.composer === col.id) ui.composer = null
        if (ui.renaming === col.id) ui.renaming = null
        drafts.delete(col.id)
        col.el.remove()
        cols.delete(col.id)
      }
      let at = 0
      for (const list of lists) {
        const col = cols.get(list.id) || makeColumn(list)
        paintColumn(col, list, day)
        const here = el.children[at]
        if (here !== col.el) {
          const top = col.box.scrollTop
          place(el, col.el, here || null)
          if (col.box.scrollTop !== top) col.box.scrollTop = top
        }
        if (col.toBottom) {
          col.toBottom = false
          col.box.scrollTop = col.box.scrollHeight
        }
        at++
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

      if (active && active.isConnected && document.activeElement !== active) {
        active.focus({ preventScroll: true })
        if (caret) setCaret(active, caret[0], caret[1])
      } else if (active && !active.isConnected && trail && trail[1]) {
        const again = el.querySelector('[data-id="' + trail[0] + '"] [data-test="' + trail[1] + '"]')
        if (again && !again.disabled) again.focus({ preventScroll: true })
      }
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

  return { el, paint, touch, openComposer, startRename, openNewList, closeInputs }
}
