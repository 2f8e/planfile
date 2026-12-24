// Labels and due dates, the write side (docs/BOARD.md rule 3): every user action is one store transaction with a
// label a person can read. Pure apart from the store it is handed: no window, no document, so it runs in Node.
//
// An action that finds nothing to do (the card already has the label, the date is the one it has) makes no
// transaction and answers false. So does an action on a card or a label that has gone: a picker can stay open while
// another tab deletes what it shows, and a click that arrives too late must not throw.
//
// Deleting a label deletes the label record and nothing else. The cards that carried it keep its id in their
// `labels` set: the store never checks again a member that a set already had, and `labelsOf` in model.js leaves out
// a label that no longer exists, so the chip is gone everywhere at once. One undo (or a restore that a merge brings)
// puts the label back on every card that had it, whatever happened to those cards in between. Taking the id out of
// each card instead would stamp the `labels` field of every tagged card, would lose against any edit made to one of
// them since when it is undone (undo is per field and conditional), and would beat label edits made on another
// device in a merge. This is why a card's labels are always written from the raw set, dead ids included.
import { COLORS } from '../../core/registry.js'

const DUE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/

const clean = (text) => (typeof text === 'string' ? text.trim() : '')
const pad = (n, width = 2) => String(n).padStart(width, '0')

/** The live record with that id when it is of that type, else null. */
const live = (store, id, type) => {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

/** Whether `fn`, which makes one transaction, changed anything. */
function changed(store, fn) {
  const before = store.version
  fn()
  return store.version !== before
}

// ---- labels ----

/**
 * "Add label" or "Remove label": the card gets the label (`on`) or loses it. → false when the card already is as
 * asked, when the card has gone, or when a label that has gone was to be added.
 */
export function setCardLabel(store, cardId, labelId, on) {
  const card = live(store, cardId, 'card')
  if (!card) return false
  const mine = store.value(card, 'labels')
  if (mine.includes(labelId) === !!on) return false
  if (on && !live(store, labelId, 'label')) return false
  const next = on ? mine.concat(labelId) : mine.filter((id) => id !== labelId)
  return changed(store, () => store.tx(on ? 'Add label' : 'Remove label', (t) => t.update(cardId, { labels: next })))
}

/** The colour a new label starts with: the first one that no label uses yet, else the first of all. */
export function freeColor(store) {
  const used = new Set(store.list('label').map((label) => store.value(label, 'color')))
  return COLORS.find((color) => !used.has(color)) || COLORS[0]
}

/**
 * "Create label": a label with that name (it may be empty: a colour alone is a label) and colour. With `cardId` the
 * card gets the new label in the same transaction; a card that has gone is left out. → the label id.
 */
export function createLabel(store, { name, color } = {}, cardId = null) {
  const tint = color || freeColor(store)
  return store.tx('Create label', (t) => {
    const id = t.create('label', { name: clean(name) || null, color: tint })
    const card = typeof cardId === 'string' ? t.get(cardId) : undefined
    if (card && card.type === 'card') t.update(cardId, { labels: store.value(card, 'labels').concat(id) })
    return id
  })
}

/** "Edit label": a new name, a new colour, or both (a key left out is left alone). → false when nothing changed or the label has gone. */
export function editLabel(store, labelId, { name, color } = {}) {
  if (!live(store, labelId, 'label')) return false
  const patch = {}
  if (name !== undefined) patch.name = clean(name) || null
  if (color !== undefined) patch.color = color
  return changed(store, () => store.tx('Edit label', (t) => t.update(labelId, patch)))
}

/** "Delete label": the label is deleted; the cards keep its id (see the head of this file). → false when it has gone already. */
export function deleteLabel(store, labelId) {
  if (!live(store, labelId, 'label')) return false
  return changed(store, () => store.tx('Delete label', (t) => t.remove(labelId)))
}

/** How many cards carry the label, archived ones included. */
export function cardsWithLabel(store, labelId) {
  return store.list('card', { where: { labels: labelId } }).length
}

// ---- due dates ----
// A due date is a calendar day in local time, `YYYY-MM-DD`, or a day and a minute of it, `YYYY-MM-DDTHH:MM`: the two
// forms the `date` kind of the registry holds as they are. No time zone is ever attached, and none of this goes
// through UTC, so a day picked at 23:30 is that day wherever the device is.

const daysIn = (year, month) => (month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31)

/** The local calendar day of a Date, as `YYYY-MM-DD`. */
export function dayOf(date) {
  return pad(date.getFullYear(), 4) + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

/**
 * The due value of a day (`YYYY-MM-DD`, what a date input holds) and an optional time of day (`HH:MM`, what a time
 * input holds; seconds are dropped). → the value, or null when the day is no real date or the time no real time.
 */
export function dueValue(day, time) {
  const d = typeof day === 'string' ? DAY.exec(day) : null
  if (!d || +d[1] < 1 || +d[2] < 1 || +d[2] > 12 || +d[3] < 1 || +d[3] > daysIn(+d[1], +d[2])) return null
  if (time === undefined || time === null || time === '') return day
  const m = typeof time === 'string' ? TIME.exec(time) : null
  if (!m || +m[1] > 23 || +m[2] > 59) return null
  return day + 'T' + m[1] + ':' + m[2]
}

/** A due value taken apart for a date and a time input: `{ day, time }`, each '' when there is none. */
export function dueParts(due) {
  const m = typeof due === 'string' ? DUE.exec(due) : null
  return { day: m ? m[1] + '-' + m[2] + '-' + m[3] : '', time: m && m[4] !== undefined ? m[4] + ':' + m[5] : '' }
}

/**
 * The quick choices at the time `now` (milliseconds), by the local calendar: today, tomorrow, the coming Monday
 * (on a Monday: the one a week later) and the day two weeks from today. → [{ key, label, day }]
 */
export function quickDays(now) {
  const today = new Date(now)
  const ahead = (days) => dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days))
  return [
    { key: 'today', label: 'Today', day: ahead(0) },
    { key: 'tomorrow', label: 'Tomorrow', day: ahead(1) },
    { key: 'next-week', label: 'Next week', day: ahead((8 - today.getDay()) % 7 || 7) },
    { key: 'two-weeks', label: 'In two weeks', day: ahead(14) },
  ]
}

/**
 * "Set due date": `due` is `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM` (see `dueValue`). → false when the card has that date
 * already, when the card has gone, or when `due` is no such value.
 */
export function setDue(store, cardId, due) {
  const parts = dueParts(due)
  if (!live(store, cardId, 'card') || !parts.day || dueValue(parts.day, parts.time) !== due) return false
  return changed(store, () => store.tx('Set due date', (t) => t.update(cardId, { due })))
}

/** "Remove due date". → false when the card has none or has gone. */
export function removeDue(store, cardId) {
  const card = live(store, cardId, 'card')
  if (!card || store.value(card, 'due') === null) return false
  return changed(store, () => store.tx('Remove due date', (t) => t.update(cardId, { due: null })))
}
