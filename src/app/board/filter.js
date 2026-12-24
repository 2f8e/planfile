// The card filter (docs/BOARD.md): a search field and a "Filter" menu in the top bar. The filter is interface
// state, never content: `ctx.state.set({ filter })`, in the shape `matches()` of src/app/board/model.js reads,
// `{ text, labels, hideDone, due }`, and null when nothing is set. The canvas takes anything but null for "a filter
// is on", so the state is kept in exactly that shape here: what is remembered from another time (a label that is
// gone, a value of the wrong kind, an empty object) is put right before the canvas paints with it, and whenever a
// filter is on, the control shows it.
import { button, h, icon } from './dom.js'
import { menuRow, menuRule, refill } from './menus.js'
import { menuLabel } from './popover.js'

const DUE_ROWS = [
  ['overdue', 'Overdue'],
  ['week', 'Due this week'],
  ['none', 'No due date'],
]
const TEXT_MAX = 200

/**
 * The filter in the one shape the board keeps: `{ text, labels, hideDone, due }` with only the parts that are set,
 * in that order, or null when none is. `filter` may be anything a remembered state can hold. A label that does not
 * exist (any more) is dropped; so is every part of the wrong kind. Pure: it reads the store and nothing else.
 */
export function cleanFilter(store, filter) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return null
  const out = {}
  const text = typeof filter.text === 'string' ? filter.text.slice(0, TEXT_MAX).trim() : ''
  if (text) out.text = text
  const isLabel = (id, at, all) => {
    const rec = typeof id === 'string' && all.indexOf(id) === at ? store.get(id) : null
    return !!rec && rec.type === 'label'
  }
  const labels = Array.isArray(filter.labels) ? filter.labels.filter(isLabel) : []
  if (labels.length) out.labels = labels
  if (filter.hideDone === true) out.hideDone = true
  if (DUE_ROWS.some((row) => row[0] === filter.due)) out.due = filter.due
  return Object.keys(out).length ? out : null
}

/** How many conditions of the filter menu are on: each label, the due date, "hide completed". The text has its own field. */
export function filterCount(filter) {
  return filter ? (filter.labels ? filter.labels.length : 0) + (filter.hideDone ? 1 : 0) + (filter.due ? 1 : 0) : 0
}

/** Called once with the board context, after the screen is built and before its first paint. */
export function mountFilter(ctx) {
  const { store, state, layers } = ctx
  let menu = null // the box of the filter menu while it is open
  let doc = store.docId // the workspace the remembered filter was last checked against

  /** Set parts of the filter (`text`, `labels`, `hideDone`, `due`); a part set to nothing is taken off. */
  const change = (patch) => state.set({ filter: cleanFilter(store, { ...state.get('filter'), ...patch }) })
  const tidy = () => state.set({ filter: cleanFilter(store, state.get('filter')) })

  // ---- the control in the top bar ----

  let cameFrom = null
  const input = h('input', {
    class: 'pf-filter-input',
    test: 'filter-text',
    type: 'text',
    maxlength: TEXT_MAX,
    placeholder: 'Filter cards',
    'aria-label': 'Filter cards',
    autocomplete: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    oninput: () => change({ text: input.value }),
    onfocus: (event) => {
      el.setAttribute('data-open', '')
      // Where the keyboard came from (a card, after "/"): Escape in the empty field goes back there.
      if (event.relatedTarget && !el.contains(event.relatedTarget)) cameFrom = event.relatedTarget
    },
    onkeydown: (event) => {
      if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return
      event.preventDefault()
      event.stopPropagation()
      // Escape takes the text off first; the second one (like Enter) leaves the field.
      if (event.key === 'Escape' && input.value) {
        input.value = ''
        change({ text: null })
      } else leave()
    },
  })
  const clearBtn = button('', {
    class: 'pf-icon-btn pf-filter-x',
    test: 'filter-text-clear',
    icon: 'x',
    label: 'Clear the text',
    onclick: () => {
      input.value = ''
      change({ text: null })
      input.focus()
    },
  })
  const field = h('label', { class: 'pf-filter-field' }, icon('search'), input, clearBtn)
  const badge = h('span', { class: 'pf-filter-count', test: 'filter-count' })
  const menuBtn = button('Filter', { class: 'pf-btn pf-filter-btn', test: 'filter-button', icon: 'filter', 'aria-haspopup': 'menu', onclick: openMenu })
  menuBtn.append(badge)
  // On a small screen only this button is in the top bar; it lays the field and the menu button over the bar.
  const openBtn = button('', { class: 'pf-icon-btn pf-filter-open', test: 'filter-open', icon: 'search', label: 'Filter cards', onclick: focusFilter })
  const el = h('div', { class: 'pf-filter', test: 'filter', role: 'search' }, openBtn, h('div', { class: 'pf-filter-bar' }, field, menuBtn))

  function focusFilter() {
    if (el.hidden) return
    el.setAttribute('data-open', '')
    input.focus()
    input.select()
  }

  /** Leave the field: on a small screen the bar folds away and the focus goes back to the button that opened it. */
  function leave() {
    el.removeAttribute('data-open')
    const back = cameFrom && cameFrom.isConnected && !cameFrom.disabled && cameFrom.getClientRects().length ? cameFrom : menuBtn
    cameFrom = null
    if (openBtn.getClientRects().length) openBtn.focus()
    else back.focus() // never input.blur(): that leaves the focus on the page itself
  }

  // The bar that lies over the top bar of a small screen folds away when the focus or a press goes elsewhere.
  const outside = (event) => {
    if (el.hasAttribute('data-open') && !el.contains(event.target) && !(menu && menu.contains(event.target))) el.removeAttribute('data-open')
  }
  document.addEventListener('focusin', outside)
  document.addEventListener('pointerdown', outside, true)

  // ---- the filter menu ----

  function chip(label) {
    return h('span', { class: 'pf-chip', 'data-color': store.value(label, 'color') }, store.value(label, 'name') || '')
  }

  function drawMenu() {
    const filter = cleanFilter(store, state.get('filter')) || {}
    const on = filter.labels || []
    const labels = store.list('label')
    const toggle = (id) => () => change({ labels: on.includes(id) ? on.filter((other) => other !== id) : on.concat(id) })
    refill(
      menu,
      menuLabel('Labels'),
      labels.map((label) => {
        const row = menuRow(chip(label), toggle(label.id), { test: 'filter-label', id: label.id, checked: on.includes(label.id), check: true })
        if (!store.value(label, 'name')) row.setAttribute('aria-label', 'A ' + store.value(label, 'color') + ' label without a name')
        return row
      }),
      !labels.length && h('p', { class: 'pf-menu-note', test: 'filter-no-labels' }, 'This workspace has no labels yet.'),
      menuLabel('Due date'),
      DUE_ROWS.map(([key, text]) => menuRow(text, () => change({ due: filter.due === key ? null : key }), { test: 'filter-due-' + key, checked: filter.due === key })),
      menuRule(),
      menuRow('Hide completed cards', () => change({ hideDone: !filter.hideDone }), { test: 'filter-hide-done', icon: 'eyeoff', checked: !!filter.hideDone, check: true }),
      menuRule(),
      menuRow(
        'Clear filter',
        () => {
          layers.close(true)
          state.set({ filter: null })
        },
        { test: 'filter-clear', icon: 'x', off: !state.get('filter') },
      ),
    )
    layers.place()
  }

  function openMenu() {
    layers.open(
      menuBtn,
      (box) => {
        menu = box
        drawMenu()
      },
      { test: 'filter-pop', align: 'end' },
    )
  }

  // ---- keeping the control in line with the state ----

  function paint() {
    const filter = state.get('filter')
    const text = (filter && filter.text) || ''
    const count = filterCount(filter)
    if (input.value.trim() !== text) input.value = text // what is being typed (it may end in a space) is left alone
    clearBtn.hidden = !input.value
    el.setAttribute('data-on', String(!!filter))
    field.setAttribute('data-on', String(!!text))
    menuBtn.setAttribute('data-on', String(count > 0))
    menuBtn.setAttribute('aria-label', count ? 'Filter: ' + count + (count === 1 ? ' condition is on' : ' conditions are on') : 'Filter')
    badge.textContent = count ? String(count) : ''
    badge.hidden = !count
    if (menu && menu.isConnected) drawMenu()
    else menu = null
  }

  state.subscribe((keys) => {
    if (!keys.includes('filter')) return
    tidy()
    paint()
  })
  // A label can be deleted, renamed or recoloured at any moment, here or elsewhere.
  ctx.planfile.on('change', () => {
    if (store.docId !== doc) return // another workspace is coming in: its own state is loaded at the next paint
    tidy()
    if (menu) paint()
  })
  ctx.onPaint((board) => {
    el.hidden = !board
    if (store.docId === doc) return
    doc = store.docId
    tidy()
  })

  ctx.slot.append(el)
  ctx.hooks.focusFilter = focusFilter
  tidy()
  paint()
}
