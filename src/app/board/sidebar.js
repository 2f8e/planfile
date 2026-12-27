// The boards at the side of the look "Panels" (docs/BOARD.md, "The two looks"): the workspace, all boards at once, and
// each board with the number of its open cards. Where the window is too narrow for it the style sheet leaves it out, and
// the names in the top bar open the switcher as they always do.
import { button, fill, h, icon } from './dom.js'
import { boardsOf } from './model.js'
import { clip } from './text.js'
import { openCounts } from './times.js'

const REST = 150 // ms without a change before the cards are counted anew: a count is a walk over all of them
const GRID = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'

/** Mount it. → `{ el, paint(board) }` */
export function mountSidebar(ctx) {
  const { store, state, hooks } = ctx
  let counts = new Map() // board id → { open, go }
  let countedAt = -1
  let timer = 0
  let seen = ''

  const list = h('div', { class: 'pf-side-list' })
  const foot = h('div', { class: 'pf-side-foot' })
  const el = h('nav', { class: 'pf-side', test: 'sidebar', 'aria-label': 'Boards', hidden: true }, list, foot)

  function count() {
    timer = 0
    counts = new Map(openCounts(store).map((one) => [one.board.id, one]))
    countedAt = store.version
    ctx.schedule()
  }

  const item = (id, name, glyph, here, one, press) =>
    h('button', { type: 'button', class: 'pf-side-item', test: 'sidebar-item', id, 'aria-current': here ? 'true' : undefined, title: name, onclick: () => press() }, icon(glyph), h('span', { class: 'pf-side-name' }, clip(name, 80)), one && one.go > 0 && h('i', { class: 'pf-side-dot', title: one.go === 1 ? '1 card in progress' : one.go + ' cards in progress' }), one && h('span', { class: 'pf-side-count', title: one.open === 1 ? '1 open card' : one.open + ' open cards' }, one.open.toLocaleString()))

  function paint(board) {
    const live = !!board && state.get('look') === 'panels'
    el.hidden = !live
    if (!live) return
    if (countedAt < 0) {
      counts = new Map(openCounts(store).map((one) => [one.board.id, one]))
      countedAt = store.version
    } else if (countedAt !== store.version) {
      clearTimeout(timer)
      timer = setTimeout(count, REST)
    }
    const boards = boardsOf(store)
    const all = state.get('view') === 'timeline' && state.get('scope') === 'all'
    const sum = { open: 0, go: 0 }
    for (const one of counts.values()) sum.open += one.open
    const sig = JSON.stringify([all ? null : board.id, boards.map((one) => [one.id, store.value(one, 'name'), counts.has(one.id) ? [counts.get(one.id).open, counts.get(one.id).go] : null]), Object.keys(hooks).length])
    if (sig === seen) return
    seen = sig
    const held = document.activeElement && el.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null
    const at = list.scrollTop
    fill(
      list,
      item('all', 'All boards', GRID, all, sum, () => state.set({ view: 'timeline', scope: 'all' })),
      h('p', { class: 'pf-side-cap' }, 'Boards'),
      boards.map((one) => item(one.id, store.value(one, 'name') || 'Untitled board', 'board', !all && one.id === board.id, counts.get(one.id), () => state.set({ boardId: one.id, scope: null }))),
      hooks.openBoards && button('Manage boards', { class: 'pf-side-item pf-side-more', test: 'sidebar-boards', id: 'more', icon: 'settings', onclick: (event) => hooks.openBoards(event.currentTarget) }),
    )
    fill(foot, hooks.openArchive && button('Archive', { class: 'pf-side-item', test: 'sidebar-archive', id: 'archive', icon: 'archive', onclick: () => hooks.openArchive() }), hooks.openSettings && button('Settings', { class: 'pf-side-item', test: 'sidebar-settings', id: 'settings', icon: 'gear', onclick: () => hooks.openSettings() }))
    list.scrollTop = at
    if (held) {
      const back = el.querySelector('[data-id="' + CSS.escape(held) + '"]')
      if (back) back.focus({ preventScroll: true })
    }
  }

  return { el, paint }
}
