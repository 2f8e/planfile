// The read side of the board (docs/BOARD.md): what is on a board, in which order, and how a card reads. Pure: every
// function takes the store (and the time, where it matters) and never touches window or document, so it runs in
// Node. Nothing here writes; src/app/board/actions.js does.
//
// "Visible" means live and not archived. store.list and store.children already leave out deleted records and
// orphans; archived ones are left out here.

import { fieldDef } from '../../core/registry.js'

const DAY_MS = 86400000
const PASTE_MAX = 200 // cards made from one paste

const shown = (store) => (rec) => store.value(rec, 'archived') !== true

/**
 * Parts that other modules hand to the filter (docs/BOARD.md, "Fourth round"): the screen offers these two arrays
 * as `ctx.parts.filter` and `ctx.parts.text`. FACETS: `{ key, order, title, options(), test(card, values) }`.
 * TEXTS: `{ key, strings(card) }`.
 */
export const FACETS = []
export const TEXTS = []

/** The boards a person can open, in order. */
export function boardsOf(store) {
  return store.list('board').filter(shown(store))
}

/** The board to show: the one with `wantedId` when it can be opened, else the first one, else null. */
export function pickBoard(store, wantedId) {
  const wanted = wantedId ? store.get(wantedId) : undefined
  if (wanted && wanted.type === 'board' && shown(store)(wanted)) return wanted
  return boardsOf(store)[0] || null
}

/** The lists of a board that are on the canvas, in order. */
export function listsOf(store, boardId) {
  return store.children(boardId, 'list').filter(shown(store))
}

/** The labels of a card that still exist, in the order the card holds them. */
export function labelsOf(store, card) {
  const out = []
  for (const id of store.value(card, 'labels')) {
    const label = store.get(id)
    if (label && label.type === 'label') out.push(label)
  }
  return out
}

/** { done, total } of a card's checklist. */
export function checkProgress(store, cardId) {
  const items = store.children(cardId, 'check')
  return { done: items.filter((item) => store.value(item, 'done') === true).length, total: items.length }
}

/**
 * How a due date reads at the time `now` (milliseconds), in local time. `due` is `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`.
 * → { state, date, timed, days } or null when there is no usable date. `state` is 'done' (the card is done),
 * 'overdue', 'soon' (today or tomorrow) or 'later'; `date` is a Date; `days` counts calendar days from today.
 */
export function dueInfo(due, done, now) {
  const m = typeof due === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(due) : null
  if (!m) return null
  const timed = m[4] !== undefined
  const date = new Date(+m[1], +m[2] - 1, +m[3], timed ? +m[4] : 0, timed ? +m[5] : 0)
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const day = new Date(+m[1], +m[2] - 1, +m[3])
  const days = Math.round((day.getTime() - today.getTime()) / DAY_MS)
  const late = timed ? date.getTime() < now : days < 0
  return { state: done ? 'done' : late ? 'overdue' : days <= 1 ? 'soon' : 'later', date, timed, days }
}

/**
 * Whether a card passes a filter. `filter` is null (everything passes) or
 * `{ text, labels: [labelId], hideDone, due: 'overdue' | 'week' | 'none' }`, each part optional.
 */
export function matches(store, card, filter, now) {
  if (!filter) return true
  const done = store.value(card, 'done') === true
  if (filter.hideDone && done) return false
  if (filter.labels && filter.labels.length) {
    const mine = store.value(card, 'labels')
    if (!filter.labels.some((id) => mine.includes(id))) return false
  }
  if (filter.due) {
    const info = dueInfo(store.value(card, 'due'), done, now)
    if (filter.due === 'none' ? info !== null : filter.due === 'overdue' ? !(info && info.state === 'overdue') : !(info && info.days >= 0 && info.days <= 7)) return false
  }
  const text = typeof filter.text === 'string' ? filter.text.trim().toLowerCase() : ''
  if (!text) return true
  const num = store.value(card, 'num')
  const hay = [store.value(card, 'title'), store.value(card, 'desc'), num === null ? '' : '#' + num]
  for (const label of labelsOf(store, card)) hay.push(store.value(label, 'name'))
  for (const item of store.children(card.id, 'check')) hay.push(store.value(item, 'text'))
  return hay.some((s) => typeof s === 'string' && s.toLowerCase().includes(text))
}

/** The cards of a list that are on the canvas, in order: not archived, and passing `filter` (see `matches`). */
export function cardsOf(store, listId, filter, now) {
  const all = store.children(listId, 'card').filter(shown(store))
  return filter ? all.filter((card) => matches(store, card, filter, now)) : all
}

/** What a board's archive holds: `{ lists, cards }`, archived lists of the board and archived cards of its lists. */
export function archiveOf(store, boardId) {
  const lists = store.children(boardId, 'list')
  const cards = []
  for (const list of lists) for (const card of store.children(list.id, 'card')) if (!shown(store)(card)) cards.push(card)
  return { lists: lists.filter((list) => !shown(store)(list)), cards }
}

/** The card titles in a pasted or typed text: one per line that is not blank, trimmed and cut to what a title holds. */
export function titlesFrom(text) {
  const out = []
  const max = fieldDef('card', 'title').max
  for (const line of String(text).split(/\r?\n/)) {
    const title = line.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '').trim() // a cut never leaves half a character
    if (title && out.length < PASTE_MAX) out.push(title)
  }
  return out
}

/**
 * Where a drop puts a record among the `visible` siblings of its new container: `before` is the id of the visible
 * sibling it lands in front of, or null for the end. → 'same' when it already sits there, else the sibling id to
 * move in front of, or null for the end. A `before` that is not (or no longer) among the siblings means the end.
 */
function placeAmong(visible, id, before, sameContainer) {
  if (before === id) return sameContainer ? 'same' : null
  const target = before !== null && visible.some((rec) => rec.id === before) ? before : null
  if (sameContainer) {
    const at = visible.findIndex((rec) => rec.id === id)
    const next = at < 0 || at + 1 >= visible.length ? null : visible[at + 1].id
    if (at >= 0 && next === target) return 'same'
  }
  return target
}

/**
 * The move a card drop asks for: the card `cardId` let go in list `listId` in front of the visible card `beforeId`
 * (null: at the end). → null when there is nothing to do (the card or the list is gone, or the card already sits
 * there), else `{ parent, before, from, to }`: `before` is a card id or null, `from` and `to` are the list records.
 */
export function cardDrop(store, cardId, listId, beforeId, filter, now) {
  const card = store.get(cardId)
  const to = store.get(listId)
  if (!card || card.type !== 'card' || !to || to.type !== 'list') return null
  const from = store.get(store.value(card, 'list'))
  const before = placeAmong(cardsOf(store, listId, filter, now), cardId, beforeId === undefined ? null : beforeId, !!from && from.id === listId)
  if (before === 'same') return null
  return { parent: listId, before, from: from || null, to }
}

/**
 * The move a list drop asks for: the list `listId` let go in front of the visible list `beforeId` of its own board
 * (null: at the end). → null when there is nothing to do, else `{ parent, before }`.
 */
export function listDrop(store, listId, beforeId) {
  const list = store.get(listId)
  if (!list || list.type !== 'list') return null
  const board = store.value(list, 'board')
  const before = placeAmong(listsOf(store, board), listId, beforeId === undefined ? null : beforeId, true)
  if (before === 'same') return null
  return { parent: board, before }
}
