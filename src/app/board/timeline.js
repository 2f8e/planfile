// The timeline: the second way to look at a board (docs/BOARD.md, "The timeline"). One row for each card with a bar that
// says where it has been and since when it is where it is; above it four numbers. It stands in the place of the canvas,
// which stays as it is behind it. What it shows is worked out in times.js.
//
// It also makes the row above both views, with the switch between them (`bar`). In the classic look that row is there
// only while the timeline is: the way in is the "⋯" menu, or the key `t`.
import { addCards, moveCard } from './actions.js'
import { setCheckDone } from './actions-card.js'
import { button, fill, h, icon } from './dom.js'
import { renderMarkdown } from './markdown.js'
import { listsOf } from './model.js'
import { menuItem } from './popover.js'
import { clip, quoted } from './text.js'
import { RANGES, latestOf, numbersOf, openCounts, partsOf, spanWords, ticksOf, timelineOf, windowOf } from './times.js'

const FEW = 8 // rows of a group before "Show more"
const MORE = 200 // and how many come with each press
const RANGE_WORDS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['all', 'All']]
const KIND_WORDS = { go: 'In progress', todo: 'To do', none: 'Not known' }
const KIND_ICONS = { go: 'clock', todo: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z', done: 'check' }
const LINES = 'M4 6h9M8 12h9M5 18h15'
const DAY = 86400000

/** Mount it. → `{ el, bar, strip, on(), paint(board) }`: the view, the row above both views, and the numbers. */
export function mountTimeline(ctx) {
  const { store, state, layers } = ctx
  const more = new Map() // group key → how many rows it shows
  let open = null // the id of the card whose row is open
  let seen = '' // what the last drawing was made of
  let adding = null // the field for a new card, while it is open
  let shownFor = null // the board, or 'all', the rows were drawn for
  let timer = 0
  let from = null // the card the keyboard was on when the view was changed: it is given the focus there too
  let up = false // whether the timeline was on screen when it was painted last
  let turn = false // whether the view was just changed and that is still to be done

  const on = () => state.get('view') === 'timeline'
  const everything = () => on() && state.get('scope') === 'all'
  const when = (ms) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

  // ---- the row above: board or timeline, and what the timeline is of ----

  const pick = (view) => () => {
    const at = document.activeElement && document.activeElement.closest('.pf-card, .pf-tl-row')
    if (at) from = at.getAttribute('data-id')
    turn = (view === 'timeline') !== on() && !bar.contains(document.activeElement)
    state.set(view === 'board' ? { view, scope: null } : { view })
  }
  const toBoard = button('Board', { class: 'pf-seg-btn', test: 'view-board', icon: 'board', onclick: pick('board') })
  const toTime = button('Timeline', { class: 'pf-seg-btn', test: 'view-timeline', icon: LINES, onclick: pick('timeline') })
  const scope = h('select', { class: 'pf-input pf-tl-scope', test: 'timeline-scope', 'aria-label': 'Which cards', onchange: () => state.set({ scope: scope.value === 'all' ? 'all' : null }) }, h('option', { value: '' }, 'This board'), h('option', { value: 'all' }, 'All boards'))
  const addBtn = button('New card', { class: 'pf-btn pf-tl-new', test: 'timeline-add', icon: 'plus', onclick: () => startAdd() })
  const bar = h('div', { class: 'pf-viewbar', test: 'viewbar' }, h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'View' }, toBoard, toTime), scope, h('span', { class: 'pf-grow' }), addBtn)

  // ---- the numbers ----

  const strip = h('div', { class: 'pf-nums', test: 'numbers' })

  function number(test, name, count, unit, note, title, tone) {
    return h('div', { class: 'pf-num-box', test }, h('p', null, name), h('p', { class: 'pf-num-big', 'data-tone': tone }, h('b', null, count.toLocaleString()), ' ' + unit), h('p', { title }, note))
  }

  function drawNumbers(groups, now) {
    const n = numbersOf(store, groups, now)
    const cards = (count) => (count === 1 ? 'card' : 'cards')
    const top = (one, none) => {
      if (!one.top) return [none, undefined]
      const title = store.value(one.top.card, 'title') || 'Untitled card'
      return ['Longest: ' + spanWords(now - one.top.since) + ', ' + clip(title, 60), title]
    }
    const next = n.late.next && n.late.next.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
    fill(
      strip,
      number('number-go', 'In progress', n.go.count, cards(n.go.count), ...top(n.go, 'Nothing is being worked on'), n.go.count ? 'go' : undefined),
      number('number-todo', 'To do', n.todo.count, cards(n.todo.count), ...top(n.todo, 'All clear')),
      number('number-week', 'Done in 7 days', n.week.count, cards(n.week.count), n.week.half === null ? (n.week.count ? 'How long they took is not known' : 'Nothing yet') : 'Half of them within ' + spanWords(n.week.half)),
      number('number-late', 'Overdue', n.late.count, cards(n.late.count), next ? 'Next is due ' + next : 'No other date is set', undefined, n.late.count ? 'warn' : undefined),
    )
  }

  // ---- the timeline ----

  const box = h('div', { class: 'pf-tl-body', test: 'timeline-body' })
  const ranges = h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'How far back' }, RANGE_WORDS.map(([key, word]) => h('button', { type: 'button', class: 'pf-seg-btn', test: 'timeline-range-' + key, onclick: () => state.set({ range: key }) }, word)))
  const key = (kind, word) => h('span', null, h('i', { class: 'pf-tl-part', 'data-kind': kind }), word)
  const legend = h('div', { class: 'pf-tl-key' }, key('todo', KIND_WORDS.todo), key('go', KIND_WORDS.go), key('none', 'Steps not known'))
  const form = h('div', { class: 'pf-tl-form' })
  const panel = h('section', { class: 'pf-tl', test: 'timeline', 'aria-label': 'Timeline' }, h('div', { class: 'pf-tl-head' }, h('h2', null, 'Where each card spends its time'), ranges), legend, box)
  const rail = h('div', { class: 'pf-tl-rail', test: 'timeline-rail' })
  const el = h('div', { class: 'pf-tl-view', test: 'timeline-view', tabindex: '-1', hidden: true }, form, h('div', { class: 'pf-tl-cols' }, panel, rail))

  const rangeNow = () => (Object.hasOwn(RANGES, state.get('range')) ? state.get('range') : 'week')

  /** The words for a kind of stay in a list: its own name where the list is known. */
  const stayWords = (part) => {
    const list = part.list && store.get(part.list, { deleted: true })
    return (list && store.value(list, 'name')) || KIND_WORDS[part.kind]
  }

  function track(row, win, ticks, now) {
    const all = win.to - win.from
    const at = (ms) => Math.max(0, Math.min(100, ((ms - win.from) / all) * 100))
    const out = h('span', { class: 'pf-tl-track', 'aria-hidden': 'true' })
    for (const tick of ticks) {
      const line = h('u')
      line.style.left = at(tick) + '%'
      out.append(line)
    }
    for (const part of partsOf(row, now)) {
      if (part.end <= win.from) continue
      const one = h('i', { class: 'pf-tl-part', 'data-kind': part.sure ? part.kind : 'none', title: (part.sure ? stayWords(part) : 'Not known step by step') + ': ' + spanWords(part.end - part.start) })
      one.style.left = at(part.start) + '%'
      one.style.width = at(part.end) - at(part.start) + '%'
      out.append(one)
    }
    if (row.kind === 'done' && row.since > win.from) {
      const tick = h('span', { class: 'pf-tl-tick', title: 'Done ' + when(row.since) }, icon('check'))
      tick.style.left = at(row.since) + '%'
      out.append(tick)
    }
    return out
  }

  function rowEl(row, win, ticks, now) {
    const id = row.card.id
    const title = store.value(row.card, 'title') || 'Untitled card'
    const num = store.value(row.card, 'num')
    const all = everything()
    const span = spanWords(now - row.since)
    const isOpen = open === id
    const line = h(
      'button',
      { type: 'button', class: 'pf-tl-row', test: 'timeline-row', id, 'data-kind': row.kind, 'aria-expanded': String(isOpen), onclick: () => {
        open = isOpen ? null : id
        ctx.schedule()
      } },
      h('span', { class: 'pf-tl-name' }, h('span', { title }, clip(title, 200)), h('small', null, all ? clip(store.value(row.board, 'name') || 'Untitled board', 40) : num === null ? '' : '#' + num)),
      track(row, win, ticks, now),
      h('span', { class: 'pf-tl-span' }, h('span', { class: 'pf-sr' }, row.kind === 'done' ? 'Done, for ' : 'In ' + (store.value(row.list, 'name') || 'this list') + ' for '), span),
    )
    return isOpen ? h('div', { class: 'pf-tl-open', test: 'timeline-open' }, line, detail(row, now)) : line
  }

  /** The row that is open: the checklist, what the time says, and what can be done next. */
  function detail(row, now) {
    const { card, list, board } = row
    const frozen = ctx.frozen()
    const items = store.children(card.id, 'check')
    const done = items.filter((item) => store.value(item, 'done') === true).length
    const said = row.kind === 'done' ? 'Done ' + when(row.since) + '.' : 'In ' + quoted(store.value(list, 'name') || 'Untitled list') + ' for ' + spanWords(now - row.since) + ', since ' + when(row.since) + '.'
    const desc = String(store.value(card, 'desc') || '').trim()
    const lists = listsOf(store, board.id)
    const place = lists.findIndex((one) => one.id === list.id)
    const next = row.kind === 'done' ? null : lists[place + 1]
    const finish = row.kind === 'done' ? null : lists.find((one) => row.kinds.get(one.id) === 'done')
    const name = (one) => clip(store.value(one, 'name') || 'Untitled list', 30)
    const go = (one, test, primary) => one && !frozen && button('Move to ' + name(one), { class: 'pf-btn' + (primary ? ' pf-primary' : ''), test, onclick: () => ctx.act('Move card', () => {
      if (moveCard(store, card.id, one.id, null, { now: ctx.now })) ctx.sayUndo('Moved to ' + quoted(store.value(one, 'name') || 'Untitled list'), 'timeline')
    }) })
    return h(
      'div',
      { class: 'pf-tl-detail' },
      h('div', null, items.length ? [h('p', { class: 'pf-tl-dim' }, done + ' of ' + items.length + ' done'), h('ul', { class: 'pf-tl-steps' }, items.map((item) => {
        const ticked = store.value(item, 'done') === true
        return h('li', null, h('button', { type: 'button', role: 'checkbox', test: 'timeline-check', id: item.id, 'aria-checked': String(ticked), disabled: frozen, onclick: () => ctx.act('Tick item', () => setCheckDone(store, item.id, !ticked)) }, icon(ticked ? 'check' : KIND_ICONS.todo), h('span', null, store.value(item, 'text') || '')))
      }))] : h('p', { class: 'pf-tl-dim' }, 'No checklist')),
      h('div', null, h('p', { test: 'timeline-said' }, said), desc && h('div', { class: 'pf-tl-desc pf-md', test: 'timeline-desc' }, renderMarkdown(desc, { headingBase: 4 })), h('div', { class: 'pf-tl-acts' }, go(next, 'timeline-next', true), finish !== next && go(finish, 'timeline-finish', false), ctx.hooks.openCard && button('Open card', { class: 'pf-btn', test: 'timeline-card', onclick: (event) => ctx.hooks.openCard(card.id, event.currentTarget) }))),
    )
  }

  function axis(win, ticks) {
    const all = win.to - win.from
    const days = all / DAY
    const out = h('div', { class: 'pf-tl-dates' })
    ticks.forEach((tick, i) => {
      const left = ((tick - win.from) / all) * 100
      if (left > 88 || left < 4) return
      const d = new Date(tick)
      const word = days <= 2 ? d.toLocaleTimeString(undefined, { hour: 'numeric' }) : d.toLocaleDateString(undefined, days <= 9 ? { weekday: 'short', day: 'numeric' } : days > 90 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })
      const one = h('span', { 'data-odd': (ticks.length - i) % 2 === 1 }, word)
      one.style.left = left + '%'
      out.append(one)
    })
    out.append(h('span', { class: 'pf-tl-now' }, 'Now'))
    return h('div', { class: 'pf-tl-axis', 'aria-hidden': 'true' }, h('span'), out, h('span', null, 'In list'))
  }

  function draw(groups, now) {
    const win = windowOf(rangeNow(), groups, now)
    const ticks = ticksOf(win.from, win.to)
    const kids = []
    for (const group of groups) {
      const held = group.rows.findIndex((row) => row.card.id === open)
      const most = Math.max(more.get(group.key) || FEW, held + 1) // (a row that is open is always there)
      const left = group.rows.length - most
      kids.push(h('h3', { class: 'pf-tl-group', test: 'timeline-group', id: group.key }, icon(KIND_ICONS[group.kind]), h('span', null, clip(group.name, 80)), h('b', null, group.rows.length.toLocaleString()), h('small', null, group.kind === 'done' ? 'Time since it was done' : 'Time in this list')))
      for (const row of group.rows.slice(0, most)) kids.push(rowEl(row, win, ticks, now))
      if (left > 0) kids.push(h('button', { type: 'button', class: 'pf-tl-more', test: 'timeline-more', id: group.key, onclick: () => {
        more.set(group.key, most + MORE)
        ctx.schedule()
      } }, 'Show ' + Math.min(left, MORE).toLocaleString() + ' more' + (left > MORE ? ' of ' + left.toLocaleString() : '')))
    }
    if (!groups.length) kids.push(h('p', { class: 'pf-tl-none', test: 'timeline-none' }, ctx.filter() ? 'No card passes the filter.' : 'No cards yet. What you add shows here with the time it spends in each list.'))
    // the element that has the focus is made anew: the one in its place gets it, or the view when there is none
    const was = document.activeElement
    const mine = was && box.contains(was) ? was : null
    const at = mine && '[data-test="' + mine.getAttribute('data-test') + '"]' + (mine.getAttribute('data-id') ? '[data-id="' + CSS.escape(mine.getAttribute('data-id')) + '"]' : '')
    fill(box, groups.length ? axis(win, ticks) : null, kids)
    if (mine) (box.querySelector(at) || (open && box.querySelector('[data-test="timeline-row"][data-id="' + CSS.escape(open) + '"]')) || el).focus({ preventScroll: true })
  }

  // ---- the column at the side: what is being worked on, the boards, and what happened last ----

  const WHAT = { made: () => 'Added', done: () => 'Done', moved: (one) => 'Moved to ' + ((one.list && clip(store.value(one.list, 'name'), 30)) || 'another list') }

  /** Open the row of a card, wherever it is in the timeline. */
  const openRow = (id) => () => {
    open = id
    ctx.schedule()
  }

  function drawRail(groups, now, boardId) {
    const going = []
    for (const group of groups) for (const row of group.rows) if (row.kind === 'go') going.push(row)
    going.sort((a, b) => a.since - b.since)
    const boards = openCounts(store).filter((one) => one.open).sort((a, b) => b.open - a.open)
    const most = boards.length ? boards[0].open : 1
    const box = (test, title, note, ...kids) => h('section', { class: 'pf-tl-side', test }, h('h3', null, h('span', null, title), h('small', null, note)), ...kids)
    fill(
      rail,
      box('rail-now', 'Now', going.length ? going.length.toLocaleString() + ' in progress' : '', going.length ? h('ul', null, going.slice(0, 5).map((row) => h('li', null, h('button', { type: 'button', class: 'pf-tl-line', test: 'rail-card', id: row.card.id, onclick: openRow(row.card.id) }, h('span', null, clip(store.value(row.card, 'title') || 'Untitled card', 80)), h('small', null, spanWords(now - row.since)))))) : h('p', { class: 'pf-tl-dim' }, 'Nothing is being worked on.')),
      boards.length > 1 && box('rail-boards', 'Open cards by board', '', h('ul', null, boards.slice(0, 12).map((one) => {
        const bar = h('i')
        bar.style.width = Math.max(2, (one.open / most) * 100) + '%'
        return h('li', null, h('button', { type: 'button', class: 'pf-tl-line pf-tl-board', test: 'rail-board', id: one.board.id, onclick: () => state.set({ boardId: one.board.id, scope: null }) }, h('span', null, clip(store.value(one.board, 'name') || 'Untitled board', 60)), h('span', { class: 'pf-tl-meter', 'aria-hidden': 'true' }, bar), h('small', null, one.open.toLocaleString())))
      }))),
      box('rail-latest', 'Latest changes', '', h('ul', { class: 'pf-tl-log' }, latestOf(store, boardId, 6).map((one) => h('li', null, h('span', null, clip(store.value(one.card, 'title') || 'Untitled card', 80)), h('small', null, WHAT[one.what](one) + ', ' + when(one.at)))))),
    )
  }

  // ---- a new card, into the first list of the board ----

  function endAdd() {
    const back = adding && adding.contains(document.activeElement)
    adding = null
    fill(form)
    if (back) addBtn.focus()
  }
  function startAdd() {
    const board = ctx.board()
    const first = board && listsOf(store, board.id)[0]
    if (!first || ctx.frozen()) return
    if (adding) return void adding.querySelector('input').focus()
    const input = h('input', { class: 'pf-input', test: 'timeline-add-input', type: 'text', autocomplete: 'off', placeholder: 'What is to be done?', 'aria-label': 'Title of the new card' })
    adding = h('form', { class: 'pf-tl-adding', onsubmit: (event) => {
      event.preventDefault()
      const title = input.value.trim()
      if (!title) return endAdd()
      const now = ctx.board()
      const to = now && listsOf(store, now.id)[0] // (the lists may have changed since the field was opened)
      ctx.act('Add card', () => {
        if (!to) throw new Error('the board has no list')
        addCards(store, to.id, [title], { now: ctx.now })
        input.value = ''
        ctx.sayUndo('Added to ' + quoted(store.value(to, 'name') || 'Untitled list'), 'timeline')
      })
    }, onkeydown: (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      endAdd()
    } }, input, button('Add', { class: 'pf-btn pf-primary', test: 'timeline-add-save', type: 'submit' }), button('', { class: 'pf-icon-btn', test: 'timeline-add-close', icon: 'x', label: 'Close', onclick: endAdd }))
    fill(form, adding)
    input.focus()
  }

  // ---- painting ----

  /** After the view was changed: the focus goes to the same card in the other one, unless it is somewhere real. */
  function land(live) {
    if (!turn) return
    turn = false
    const at = document.activeElement
    if (layers.isOpen() || layers.modalOpen() || (at && at !== document.body && at.isConnected && at.checkVisibility())) return
    if (live) ctx.hooks.focusTimeline(from)
    else {
      const tile = from && ctx.lists.el.querySelector('.pf-card[data-id="' + CSS.escape(from) + '"]')
      ;(tile || ctx.lists.el).focus({ preventScroll: true })
      if (tile && ctx.hooks.focusCard) ctx.hooks.focusCard(from)
    }
  }

  /** Bring the row above, the numbers and the timeline up to date. `board` is the board on screen, or null. */
  function paint(board) {
    const panels = state.get('look') === 'panels'
    const live = on() && !!board
    if (el.hidden === live) el.hidden = !live
    // whichever way led here: a bar over the timeline would act on cards that nobody can see
    if (live && !up && ctx.hooks.clearSelection) ctx.hooks.clearSelection()
    up = live
    bar.hidden = !board || !(live || panels)
    strip.hidden = !board || !(live || panels)
    for (const one of [bar, strip]) one.setAttribute('data-over', live ? 'timeline' : 'board')
    clearTimeout(timer)
    if (!board || !(live || panels)) {
      seen = ''
      if (board) land(live)
      return
    }
    toBoard.setAttribute('aria-pressed', String(!live))
    toTime.setAttribute('aria-pressed', String(live))
    scope.hidden = !live
    scope.value = everything() ? 'all' : ''
    addBtn.hidden = !live || everything() || ctx.frozen() || !listsOf(store, board.id).length
    if (adding && addBtn.hidden) endAdd()
    for (const one of ranges.children) one.setAttribute('aria-pressed', String(one.getAttribute('data-test') === 'timeline-range-' + rangeNow()))
    const of = everything() ? 'all' : board.id
    if (shownFor !== of) {
      shownFor = of
      open = null
      more.clear()
      el.scrollTop = 0
      if (el.parentNode) el.parentNode.scrollTop = 0 // (on a small screen the whole stage scrolls)
    }
    const now = ctx.now()
    const sig = JSON.stringify([store.version, of, live, rangeNow(), open, Array.from(more), ctx.filter(), Math.floor(now / 60000), ctx.frozen()])
    if (sig !== seen) {
      seen = sig
      const groups = timelineOf(store, everything() ? null : board.id, ctx.filter(), now)
      drawNumbers(groups, now)
      if (live) {
        draw(groups, now)
        drawRail(groups, now, everything() ? null : board.id)
      } else fill(box)
    }
    land(live)
    // the bars grow while nothing else happens: once a minute, and not in a tab nobody looks at
    timer = setTimeout(() => {
      if (!document.hidden) ctx.schedule()
    }, 60000)
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !bar.hidden) ctx.schedule()
  })

  // ---- the ways in ----

  const row = (close) => {
    if (!ctx.board()) return null
    const live = on()
    return menuItem(live ? 'Show the board' : 'Show the timeline', () => {
      close(true)
      pick(live ? 'board' : 'timeline')()
    }, { test: 'menu-timeline', icon: live ? 'board' : LINES })
  }
  row.group = 'board'
  ctx.menu.push(row)
  /** Give the focus to the row of a card, or to the view. → false while the timeline is not on screen. */
  ctx.hooks.focusTimeline = (cardId) => {
    if (el.hidden) return false
    const row = box.querySelector('[data-test="timeline-row"][data-id="' + CSS.escape(cardId || '') + '"]')
    ;(row || el).focus({ preventScroll: true })
    return true
  }
  ctx.hooks.toggleView = () => pick(on() ? 'board' : 'timeline')()

  // Escape closes the row that is open, once nothing lies on top
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !open || layers.isOpen() || layers.modalOpen()) return
    open = null
    ctx.schedule()
  })

  return { el, bar, strip, on, paint }
}
