// The write side of the board (docs/BOARD.md rule 3): every user action is one store transaction with a label a
// person can read. Pure apart from the store it is handed: no window, no document, so it runs in Node. Each
// function throws what store.tx throws (a PlanfileError with a code); a failed transaction changes nothing.
//
// The functions that can find nothing to do (a rename to the same name, a drop where the card already lies) make no
// transaction then and answer false.
import { cardDrop, listDrop } from './model.js'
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
 * completes its cards (`doneRule`) they start done. → the card ids, in order; [] when there is no title.
 */
export function addCards(store, listId, titles, { now = Date.now } = {}) {
  const names = titles.map(clean).filter(Boolean)
  if (!names.length) return []
  return store.tx(names.length === 1 ? 'Add card' : 'Add ' + names.length + ' cards', (t) => {
    const list = t.get(listId)
    const done = !!list && store.value(list, 'doneRule') === true
    const stamp = done ? instant(now) : null
    return names.map((title) => t.create('card', done ? { list: listId, title, done: true, doneAt: stamp } : { list: listId, title }))
  })
}

/** "Mark card done" or "Mark card not done"; `doneAt` follows. → false when the card already is as asked. */
export function setCardDone(store, cardId, done, { now = Date.now } = {}) {
  const patch = done ? { done: true, doneAt: instant(now) } : { done: false, doneAt: null }
  const card = store.get(cardId)
  if (card && (store.value(card, 'done') === true) === !!done) return false
  return changed(store, () => store.tx(done ? 'Mark card done' : 'Mark card not done', (t) => t.update(cardId, patch)))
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
  return changed(store, () =>
    store.tx('Move card', (t) => {
      t.move(cardId, drop.before === null ? { parent: drop.parent } : { before: drop.before })
      if (drop.from && drop.from.id === drop.to.id) return
      const done = store.value(t.get(cardId), 'done') === true
      if (store.value(drop.to, 'doneRule') === true) {
        if (!done) t.update(cardId, { done: true, doneAt: instant(now) })
      } else if (drop.from && store.value(drop.from, 'doneRule') === true && done) {
        t.update(cardId, { done: false, doneAt: null })
      }
    }),
  )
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
