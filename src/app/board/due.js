// Due dates (docs/BOARD.md): the picker on a card. A popover with four quick choices (today, tomorrow, the coming
// Monday, in two weeks), a date field and a time field with Save, "Remove due date" when the card has one, and a
// tick that mirrors the card's `done`.
//
// A due date is a calendar day in local time, with or without a minute of that day: the two forms the registry's
// `date` kind keeps as they are (`2026-12-27`, `2026-12-27T16:30`). The values come from the two native fields and
// from local calendar arithmetic (src/app/board/actions-labels.js), never from a UTC instant, so a day picked late in
// the evening is that day in every time zone. A quick choice keeps the time of day the card's due date has.
//
// On a read-only workspace the hook does nothing: there is nothing here that does not write.
import { setCardDone } from './actions.js'
import { dueParts, dueValue, quickDays, removeDue, setDue } from './actions-labels.js'
import { button, h } from './dom.js'
import { attempt, isArrow, openPicker, pickerHead } from './labels.js'
import { dueInfo } from './model.js'

/** A due value as people read it: "Thu, Dec 24", with the year when it is not this one and the time when it has one. */
function readable(due, now) {
  const info = dueInfo(due, false, now)
  if (!info) return ''
  const opts = { weekday: 'short', month: 'short', day: 'numeric' }
  if (info.date.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric'
  if (info.timed) {
    opts.hour = 'numeric'
    opts.minute = '2-digit'
  }
  return info.date.toLocaleString(undefined, opts)
}

/** Called once with the board context, after the screen is built and before its first paint. */
export function mountDue(ctx) {
  const { store } = ctx
  let view = null // the open picker

  const cardOf = (id) => {
    const card = store.get(id)
    return card && card.type === 'card' ? card : null
  }

  /** The value each quick choice gives now: its day, at the time of day the card's due date has (if it has one). */
  function choices(card) {
    const time = dueParts(store.value(card, 'due')).time
    return quickDays(ctx.now()).map((choice) => ({ key: choice.key, label: choice.label, value: dueValue(choice.day, time) }))
  }

  /** Set the date and close: the focus goes back to what opened the picker. A failure leaves the picker open under its toast. */
  function commit(label, fn) {
    const pop = view.pop
    if (attempt(ctx, label, fn)) pop.close(true)
  }

  function pick(key) {
    const card = cardOf(view.cardId)
    const choice = card && choices(card).find((c) => c.key === key)
    if (choice) commit('Set due date', () => setDue(store, view.cardId, choice.value))
  }

  function save() {
    const value = dueValue(view.date.value, view.time.value)
    if (value) return commit('Set due date', () => setDue(store, view.cardId, value))
    view.note.textContent = view.time.value && !view.date.value ? 'A time needs a date: pick the date first.' : 'Pick a date first.'
    view.note.hidden = false
    fit()
    view.date.focus()
  }

  function keys(event) {
    const field = event.target === view.date || event.target === view.time
    if (event.key === 'Enter' && field && !event.isComposing) {
      event.preventDefault()
      return save()
    }
    if (!isArrow(event)) return
    event.stopPropagation() // in the two fields the arrows are the browser's: they change the part of the date under the caret
    const at = view.quick.indexOf(event.target)
    if (field || at < 0) return
    event.preventDefault()
    const last = view.quick.length - 1
    const key = event.key
    view.quick[key === 'Home' ? 0 : key === 'End' ? last : key === 'ArrowDown' || key === 'ArrowRight' ? (at === last ? 0 : at + 1) : at === 0 ? last : at - 1].focus()
  }

  /** Put the popover back under its anchor when its height changed, and after a paint of the canvas (`moved`): the tile may be somewhere else now. */
  function fit(moved) {
    const height = view.pop.box.offsetHeight
    if (height === view.height && !moved) return
    view.height = height
    view.pop.place()
  }

  /** Bring the open picker in line with the store. Called after every paint, and at once after an action of its own. */
  function refresh(painted) {
    if (!view) return
    if (!view.pop.isOpen()) return void (view = null)
    const card = cardOf(view.cardId)
    if (!card) {
      const gone = view.pop
      view = null
      return gone.close(false) // the card was deleted elsewhere
    }
    const now = ctx.now()
    choices(card).forEach((choice, i) => {
      const row = view.quick[i]
      const text = readable(choice.value, now)
      if (row.getAttribute('data-value') === choice.value && view.days[i].textContent === text) return
      row.setAttribute('data-value', choice.value)
      view.days[i].textContent = text
    })
    const due = store.value(card, 'due')
    if (due !== view.due) {
      // Set here or changed elsewhere: a field that has not been touched follows, one that has been is kept.
      view.due = due
      const parts = dueParts(due)
      if (!view.touched.date) view.date.value = parts.day
      if (!view.touched.time) view.time.value = parts.time
    }
    view.remove.hidden = due === null
    const done = store.value(card, 'done') === true
    if (view.done.checked !== done) view.done.checked = done
    fit(painted === true)
  }

  function open(cardId, anchorEl) {
    const card = cardOf(cardId)
    if (ctx.frozen() || !anchorEl || !card) return
    const opened = openPicker(ctx, anchorEl, { test: 'due-picker', label: 'Due date', card: cardId, focus: '[data-test="due-today"]' }, (pop) => {
      const next = { pop, cardId, due: undefined, touched: { date: false, time: false }, height: 0 }
      const days = []
      next.quick = choices(card).map((choice) => {
        const day = h('span', { class: 'pf-due-day' })
        days.push(day)
        return h('button', { type: 'button', class: 'pf-menu-item', test: 'due-' + choice.key, onclick: () => pick(choice.key) }, h('span', { class: 'pf-menu-label' }, choice.label), day)
      })
      next.days = days
      const touch = (field) => () => {
        next.touched[field] = true
        if (next.note.hidden) return
        next.note.hidden = true
        fit()
      }
      next.date = h('input', { class: 'pf-input', test: 'due-date', type: 'date', min: '0001-01-01', max: '9999-12-31', oninput: touch('date') })
      next.time = h('input', { class: 'pf-input', test: 'due-time', type: 'time', oninput: touch('time') })
      next.note = h('p', { class: 'pf-picker-note', test: 'due-note', role: 'alert', hidden: true })
      next.remove = button('Remove due date', { class: 'pf-btn pf-quiet pf-danger', test: 'due-remove', onclick: () => commit('Remove due date', () => removeDue(store, cardId)) })
      next.done = h('input', {
        type: 'checkbox',
        test: 'due-done',
        onchange: () => {
          const on = next.done.checked
          attempt(ctx, on ? 'Mark card done' : 'Mark card not done', () => setCardDone(store, cardId, on, { now: ctx.now }))
          refresh() // a refused change takes the tick back
        },
      })
      pop.box.append(
        pickerHead('due', 'Due date', null, () => pop.close(true)).el,
        h(
          'div',
          { class: 'pf-picker-pane', onkeydown: keys },
          h('div', { class: 'pf-due-quick', test: 'due-quick' }, next.quick),
          h('div', { class: 'pf-due-fields' }, h('label', { class: 'pf-picker-field' }, h('span', { class: 'pf-picker-label' }, 'Date'), next.date), h('label', { class: 'pf-picker-field' }, h('span', { class: 'pf-picker-label' }, 'Time (optional)'), next.time)),
          next.note,
          h('div', { class: 'pf-picker-foot' }, button('Save', { class: 'pf-btn pf-primary', test: 'due-save', onclick: save }), next.remove),
          h('label', { class: 'pf-check pf-due-done' }, next.done, h('span', null, 'Mark as done')),
        ),
      )
      view = next
      refresh()
    })
    if (opened) view.height = opened.box.offsetHeight
  }

  ctx.hooks.duePicker = (cardId, anchorEl) => open(cardId, anchorEl)
  ctx.onPaint(() => refresh(true))
}
