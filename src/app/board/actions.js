// The write side of the board (docs/BOARD.md rule 3): every user action is one store transaction with a label a
// person can read. Pure apart from the store it is handed: no window, no document, so it runs in Node. Each
// function throws what store.tx throws (a PlanfileError with a code); a failed transaction changes nothing.
//
// The functions that can find nothing to do (a rename to the same name, a drop where the card already lies) make no
// transaction then and answer false.
import { nextOf } from './actions-dates.js'
import { cardDrop, cardsOf, listDrop } from './model.js'
import { refFields } from '../../core/registry.js'

/** The lists a first board can start with; the last one completes the cards dropped into it. */
export const STARTER_LISTS = Object.freeze(['To do', 'Doing', 'Done'])

const clean = (text) => (typeof text === 'string' ? text.trim() : '')
const instant = (now) => new Date(now()).toISOString()

/** Whether `fn`, which makes one transaction, changed anything. */
function changed(store, fn) {
  const before = store.version
  fn()
  return store.version !== before
}

/** "Create board": a board named `name`, with the starter lists when `starter`. → the board id. */
export function createBoard(store, name, { starter = false } = {}) {
  return store.tx('Create board', (t) => {
    const board = t.create('board', { name: clean(name) || 'My board' })
    if (starter) STARTER_LISTS.forEach((list, i) => t.create('list', { board, name: list, doneRule: i === STARTER_LISTS.length - 1 }))
    return board
  })
}

/** "Rename board". → false when the name is empty or the one it has. */
export function renameBoard(store, boardId, name) {
  const next = clean(name)
  if (!next) return false
  return changed(store, () => store.tx('Rename board', (t) => t.update(boardId, { name: next })))
}

/** "Add list": a list named `name` at the end of the board. → the list id, or null for an empty name. */
export function addList(store, boardId, name) {
  const next = clean(name)
  if (!next) return null
  return store.tx('Add list', (t) => t.create('list', { board: boardId, name: next }))
}

/** "Rename list". → false when the name is empty or the one it has. */
export function renameList(store, listId, name) {
  const next = clean(name)
  if (!next) return false
  return changed(store, () => store.tx('Rename list', (t) => t.update(listId, { name: next })))
}

/**
 * "Add card" or "Add 3 cards": one card per title at the end of the list, all in one transaction. In a list that
 * completes its cards (`doneRule`) they start done. `each(t, id)`, when given, is called for every card inside the
 * transaction, right after it is made (a lane puts the card where it belongs). → the card ids, in order; [] when
 * there is no title.
 */
export function addCards(store, listId, titles, { now = Date.now, each = null } = {}) {
  const names = titles.map(clean).filter(Boolean)
  if (!names.length) return []
  return store.tx(names.length === 1 ? 'Add card' : 'Add ' + names.length + ' cards', (t) => {
    const list = t.get(listId)
    const done = !!list && store.value(list, 'doneRule') === true
    const stamp = done ? instant(now) : null
    return names.map((title) => {
      const id = t.create('card', done ? { list: listId, title, done: true, doneAt: stamp } : { list: listId, title })
      if (each) each(t, id)
      return id
    })
  })
}

/**
 * Where a card lies: `{ list, before }`, `before` being the id of the card on the canvas (not archived) that it
 * stands in front of, or null when it is the last. Cards whose ids are in `skip` do not count as neighbours.
 * → null for a card that is gone.
 */
export function placeOf(store, cardId, skip = null) {
  const card = live(store, cardId, 'card')
  if (!card) return null
  const list = store.value(card, 'list')
  const cards = cardsOf(store, list, null, 0)
  let at = cards.findIndex((rec) => rec.id === cardId)
  if (at < 0) return { list, before: null }
  do at++
  while (at < cards.length && skip && skip.has(cards[at].id))
  return { list, before: at < cards.length ? cards[at].id : null }
}

/**
 * Inside a transaction: the card becomes done, or not done, and with that happens whatever follows from it (the
 * next card of a repeating one: the dates module fills that in HERE and nowhere else). Every way a card becomes done
 * or not done comes through this function: the tick, the menus and the keys (`setCardDone`), a move into or out of
 * a list that completes its cards (`placeCard`), several cards at once (`setCardsDone`, `moveCards`). `was` is where
 * the card lay before this transaction moved it, as `placeOf` gives it; null when the transaction has not moved it.
 * → whether the card changed.
 */
export function markDone(t, store, cardId, done, { now = Date.now, was = null } = {}) {
  const card = t.get(cardId)
  if (card && (store.value(card, 'done') === true) === !!done) return false
  if (!done) {
    t.update(cardId, { done: false, doneAt: null })
    return true
  }
  const at = now() // one reading of the clock: the stamp and the day the next card is counted from
  const doneAt = instant(() => at)
  // A repeating card (src/app/board/actions-dates.js): the next one is a copy with the next dates, every item of its
  // checklist unticked, where this card lay before it was finished; the rule goes on with the copy. Without a list
  // on the canvas to put it in, no card is made and this one keeps its rule.
  const next = card ? nextOf(store, card, at) : null
  const lay = next ? was || placeOf(store, cardId) : null
  const home = lay ? t.get(lay.list) : null
  if (!home || home.type !== 'list' || store.value(home, 'archived') === true) {
    t.update(cardId, { done: true, doneAt })
    return true
  }
  t.update(cardId, { done: true, doneAt, recur: null })
  const copy = makeCard(t, cardPlan(store, card, next, () => ({ done: false })), home.id)
  const before = lay.before ? t.get(lay.before) : null
  if (before && before.type === 'card' && store.value(before, 'list') === home.id && store.value(before, 'archived') !== true) t.move(copy, { before: before.id })
  return true
}

/**
 * Inside a transaction: the card goes where `drop` says (`{ parent, before, from, to }`, as `cardDrop` of model.js
 * answers), and a list that completes its cards marks it done on the way in and not done on the way out. `was`:
 * where the card lay before, when the caller knows better than `placeOf` (it is moving the neighbours too).
 */
export function placeCard(t, store, cardId, drop, { now = Date.now, was = undefined } = {}) {
  const moved = !(drop.from && drop.from.id === drop.to.id)
  const lay = moved ? (was === undefined ? placeOf(store, cardId) : was) : null
  t.move(cardId, drop.before === null ? { parent: drop.parent } : { before: drop.before })
  if (!moved) return
  if (store.value(drop.to, 'doneRule') === true) markDone(t, store, cardId, true, { now, was: lay })
  else if (drop.from && store.value(drop.from, 'doneRule') === true) markDone(t, store, cardId, false, { now })
}

/** "Mark card done" or "Mark card not done"; `doneAt` follows. → false when the card already is as asked. */
export function setCardDone(store, cardId, done, { now = Date.now } = {}) {
  const card = store.get(cardId)
  if (card && (store.value(card, 'done') === true) === !!done) return false
  return changed(store, () => store.tx(done ? 'Mark card done' : 'Mark card not done', (t) => void markDone(t, store, cardId, done, { now })))
}

/**
 * "Mark 3 cards done" or "Mark 3 cards not done" (for one card: the label of `setCardDone`): one transaction for
 * all of them. → the ids of the cards that changed, in the order given; [] when every card already is as asked.
 */
export function setCardsDone(store, ids, done, { now = Date.now } = {}) {
  const todo = [...new Set(ids)].filter((id) => {
    const card = live(store, id, 'card')
    return !!card && (store.value(card, 'done') === true) !== !!done
  })
  if (!todo.length) return []
  store.tx('Mark ' + (todo.length === 1 ? 'card' : todo.length + ' cards') + (done ? ' done' : ' not done'), (t) => {
    for (const id of todo) markDone(t, store, id, done, { now })
  })
  return todo
}

/**
 * "Move card": the card goes into list `listId`, in front of the visible card `beforeId` (null: to the end). The
 * place is judged on the cards that are on the canvas (not archived, passing `filter`), so a drop that would leave
 * the card where it is seen makes no transaction. A list that completes its cards marks the card done on the way
 * in and not done on the way out, in the same transaction. → false when there was nothing to do.
 */
export function moveCard(store, cardId, listId, beforeId, { filter = null, now = Date.now } = {}) {
  const drop = cardDrop(store, cardId, listId, beforeId, filter, now())
  if (!drop) return false
  return changed(store, () => store.tx('Move card', (t) => placeCard(t, store, cardId, drop, { now })))
}

/**
 * "Move 3 cards" (for one card: "Move card"): the cards `ids` go into list `listId` together, in the order given,
 * in front of the visible card `beforeId` (null: to the end), in one transaction, each with the done rule of the
 * lists it leaves and enters. A `beforeId` that is one of the cards means: in front of the next visible card that
 * is not one of them. `each(t, id)`, when given, is called for every card inside the transaction, after its move
 * (a lane puts the card where it belongs); the transaction is then made even when no card changes its place.
 * → the ids that were moved, in order; [] when the cards already lie there in that order, or nothing is left of
 * them or of the list.
 */
export function moveCards(store, ids, listId, beforeId, { filter = null, now = Date.now, each = null } = {}) {
  const to = live(store, listId, 'list')
  const cards = [...new Set(ids)].filter((id) => live(store, id, 'card'))
  if (!to || !cards.length) return []
  const picked = new Set(cards)
  const visible = cardsOf(store, listId, filter, now()).map((rec) => rec.id)
  let at = beforeId === null || beforeId === undefined ? -1 : visible.indexOf(beforeId)
  while (at >= 0 && at < visible.length && picked.has(visible[at])) at++
  const before = at >= 0 && at < visible.length ? visible[at] : null
  if (!each && cards.every((id) => store.value(store.get(id), 'list') === listId)) {
    const after = []
    for (const id of visible) {
      if (id === before) after.push(...cards)
      if (!picked.has(id)) after.push(id)
    }
    if (before === null) after.push(...cards)
    if (after.length === visible.length && after.every((id, i) => id === visible[i])) return []
  }
  // Where each card lay, as `placeOf(store, id, picked)` says it, found in one walk per list the cards come from
  // (asking `placeOf` card by card reads and sorts a whole list for every card: 2,000 cards took as long again).
  const lay = new Map(cards.map((id) => [id, { list: store.value(store.get(id), 'list'), before: null }]))
  for (const list of new Set(Array.from(lay.values(), (place) => place.list))) {
    const all = cardsOf(store, list, null, 0)
    for (let i = all.length - 1, next = null; i >= 0; i--) {
      if (picked.has(all[i].id)) lay.get(all[i].id).before = next
      else next = all[i].id
    }
  }
  const from = new Map(cards.map((id) => [id, live(store, store.value(store.get(id), 'list'), 'list')]))
  store.tx(cards.length === 1 ? 'Move card' : 'Move ' + cards.length + ' cards', (t) => {
    for (const id of cards) {
      placeCard(t, store, id, { parent: listId, before, from: from.get(id), to }, { now, was: lay.get(id) })
      if (each) each(t, id)
    }
  })
  return cards
}

/** "Move list": the list goes in front of the visible list `beforeId` of its board (null: to the end). → false when it already lies there. */
export function moveList(store, listId, beforeId) {
  const drop = listDrop(store, listId, beforeId)
  if (!drop) return false
  return changed(store, () => store.tx('Move list', (t) => t.move(listId, drop.before === null ? { parent: drop.parent } : { before: drop.before })))
}

/** Fields a copy of a card does not take over: what it is, where it lies, its number, and whether it was put away. */
const NOT_COPIED = ['id', 'type', 'c', 'fu', 'deleted', 'pos', 'num', 'list', 'card', 'archived', 'archivedAt']

const live = (store, id, type) => {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

/** The fields of `rec` a copy takes over, with the ones in `over` put in their place. */
function copyOf(store, rec, over) {
  const fields = {}
  for (const key of Object.keys(rec)) if (!NOT_COPIED.includes(key)) fields[key] = rec[key]
  // A copy may only name records that still exist: the store refuses a new record that points at a deleted one.
  for (const { field, kind, of } of refFields(rec.type)) {
    if (fields[field] === undefined) continue
    if (kind === 'set') fields[field] = fields[field].filter((id) => live(store, id, of))
    else if (!live(store, fields[field], of)) delete fields[field]
  }
  return { ...fields, ...over }
}

/**
 * What a copy of a card is made from: the fields it takes over (with those of `over` in place of its own) and the
 * fields of its checklist items (each with what `eachCheck(item)` answers in place of its own). EVERY copy of a card
 * is made from this plan and `makeCard` — "Duplicate", "Copy list", and any module that makes a card from another —
 * so that a field a card gains later is copied everywhere at once. The plan is read before the transaction;
 * `makeCard` writes it inside one. The copy gets a number of its own and is not archived.
 */
export function cardPlan(store, card, over = {}, eachCheck = null) {
  return {
    fields: copyOf(store, card, over),
    checks: store.children(card.id, 'check').map((item) => copyOf(store, item, eachCheck ? eachCheck(item) : {})),
  }
}

/** Inside a transaction: the card of `plan` in list `listId`, with its checklist. → the id of the new card. */
export function makeCard(t, plan, listId) {
  const id = t.create('card', { ...plan.fields, list: listId })
  for (const item of plan.checks) t.create('check', { ...item, card: id })
  return id
}

/**
 * "Duplicate card": a copy of the card right below it in its list, with everything the card holds (title,
 * description, labels, dates, done) and a copy of its checklist. The copy is a new card: the store gives it the next
 * card number, as it does for a card typed into the composer, and it is not archived whatever the original is. The
 * card menu and the card dialog both duplicate through this one function: the two cards are told apart by their
 * numbers.
 * → the id of the copy, or null when the card or its list is gone.
 */
export function duplicateCard(store, cardId) {
  const card = live(store, cardId, 'card')
  const list = card && live(store, store.value(card, 'list'), 'list')
  if (!list) return null
  const plan = cardPlan(store, card)
  return store.tx('Duplicate card', (t) => {
    const copy = makeCard(t, plan, list.id)
    t.move(copy, { after: cardId })
    return copy
  })
}
