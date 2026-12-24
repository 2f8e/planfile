// The write side of the card dialog (docs/BOARD.md rule 3): what a person does to one card and to its checklist,
// each as one store transaction with a label a person can read. Pure apart from the store it is handed: no window,
// no document, so it runs in Node.
//
// An action that finds nothing to do makes no transaction and answers false (or [] or null where it would have
// answered ids). That includes a record that has gone: the card or the item may have been deleted elsewhere a
// moment ago, and none of these throws for that. A value the store refuses (a text that is too long) still throws
// what store.tx throws, and changes nothing.
import { toggleTask } from './markdown.js'
import { fieldDef, refFields } from '../../core/registry.js'

/** Fields a copy of a card does not take over: what it is, where it lies, its number, and whether it was put away. */
const NOT_COPIED = ['id', 'type', 'c', 'fu', 'deleted', 'pos', 'num', 'list', 'card', 'archived', 'archivedAt']
const COPY_MARK = ' (copy)'

const oneLine = (text) => (typeof text === 'string' ? text.replace(/\s*[\r\n]+\s*/g, ' ').trim() : '')
const found = (store, id, type) => {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

/** Whether `fn`, which makes one transaction, changed anything. */
function changed(store, fn) {
  const before = store.version
  fn()
  return store.version !== before
}

/** "Rename card". A title is one line. → false when the title is empty or the one the card has, or the card is gone. */
export function renameCard(store, cardId, title) {
  const card = found(store, cardId, 'card')
  const next = oneLine(title)
  if (!card || !next || next === store.value(card, 'title')) return false
  return changed(store, () => store.tx('Rename card', (t) => t.update(cardId, { title: next })))
}

/** "Edit description": the Markdown text of the card; nothing but blanks clears it. → false when it is what the card has. */
export function setDescription(store, cardId, text) {
  const card = found(store, cardId, 'card')
  const next = typeof text === 'string' && text.trim() ? text : null
  if (!card || next === store.value(card, 'desc')) return false
  return changed(store, () => store.tx('Edit description', (t) => t.update(cardId, { desc: next })))
}

/**
 * "Tick task": flip task box number `index` of the description (numbered as renderMarkdown numbers them). `from`
 * is the text the box was drawn from: when the card holds another text by now, nothing is written, because the
 * number may name another box there. → false when nothing was written.
 */
export function tickTask(store, cardId, index, from) {
  const card = found(store, cardId, 'card')
  if (!card) return false
  const text = store.value(card, 'desc') || ''
  if (typeof from === 'string' && from !== text) return false
  const next = toggleTask(text, index)
  if (next === text) return false
  return changed(store, () => store.tx('Tick task', (t) => t.update(cardId, { desc: next })))
}

/**
 * "Add checklist item" or "Add 3 checklist items": one item per text at the end of the card's checklist, all in
 * one transaction. A text is cut to what an item holds. → the item ids, in order; [] when there is no text.
 */
export function addCheckItems(store, cardId, texts) {
  const max = fieldDef('check', 'text').max
  const names = (Array.isArray(texts) ? texts : []).map((text) => oneLine(text).slice(0, max).trim()).filter(Boolean)
  if (!names.length || !found(store, cardId, 'card')) return []
  return store.tx(names.length === 1 ? 'Add checklist item' : 'Add ' + names.length + ' checklist items', (t) => names.map((text) => t.create('check', { card: cardId, text })))
}

/** "Tick checklist item" or "Untick checklist item". → false when the item already is as asked. */
export function setCheckDone(store, itemId, done) {
  const item = found(store, itemId, 'check')
  if (!item || (store.value(item, 'done') === true) === !!done) return false
  return changed(store, () => store.tx(done ? 'Tick checklist item' : 'Untick checklist item', (t) => t.update(itemId, { done: !!done })))
}

/** "Edit checklist item". → false when the text is empty or the one the item has. */
export function renameCheckItem(store, itemId, text) {
  const item = found(store, itemId, 'check')
  const next = oneLine(text)
  if (!item || !next || next === store.value(item, 'text')) return false
  return changed(store, () => store.tx('Edit checklist item', (t) => t.update(itemId, { text: next })))
}

/** "Delete checklist item". → false when it is gone already. */
export function removeCheckItem(store, itemId) {
  if (!found(store, itemId, 'check')) return false
  return changed(store, () => store.tx('Delete checklist item', (t) => t.remove(itemId)))
}

/**
 * Where one step up (`delta` -1) or down (1) takes `itemId` among the ids `shown`, in the terms of moveCheckItem:
 * the id it lands in front of, or null for the end. → undefined when it is at that edge already, or not among them.
 */
export function stepTarget(shown, itemId, delta) {
  const at = shown.indexOf(itemId)
  const to = at + delta
  if (at < 0 || to < 0 || to >= shown.length) return undefined
  if (delta < 0) return shown[to]
  return to + 1 < shown.length ? shown[to + 1] : null
}

/**
 * "Move checklist item": the item goes in front of the item `beforeId` of its card (null: to the end). `shown`
 * are the ids of the items on screen, in order, when some are hidden: the place is judged on those, so a drop
 * that leaves the item where it is seen makes no transaction. `coalesce` folds steps made in quick succession
 * (a key held down) into one undo step. → false when there was nothing to do.
 */
export function moveCheckItem(store, itemId, beforeId, { shown = null, coalesce } = {}) {
  const item = found(store, itemId, 'check')
  if (!item || beforeId === itemId) return false
  const cardId = store.value(item, 'card')
  const all = store.children(cardId, 'check')
  const seen = shown ? all.filter((rec) => shown.includes(rec.id)) : all
  const target = typeof beforeId === 'string' && seen.some((rec) => rec.id === beforeId) ? beforeId : null
  const at = seen.findIndex((rec) => rec.id === itemId)
  if (at >= 0 && (at + 1 < seen.length ? seen[at + 1].id : null) === target) return false
  return changed(store, () => store.tx('Move checklist item', (t) => t.move(itemId, target === null ? { parent: cardId } : { before: target }), coalesce ? { coalesce } : {}))
}

/** "Delete checklist": every item of the card, in one transaction. → false when the card has none. */
export function deleteChecklist(store, cardId) {
  const items = found(store, cardId, 'card') ? store.children(cardId, 'check') : []
  if (!items.length) return false
  return changed(store, () => store.tx('Delete checklist', (t) => items.forEach((item) => t.remove(item.id))))
}

/** The fields of `rec` a copy takes over, with the ones in `over` put in their place. */
function copyOf(store, rec, over) {
  const fields = {}
  for (const key of Object.keys(rec)) if (!NOT_COPIED.includes(key)) fields[key] = rec[key]
  // A copy may only name records that still exist: the store refuses a new record that points at a deleted one.
  for (const { field, kind, of } of refFields(rec.type)) {
    if (fields[field] === undefined) continue
    if (kind === 'set') fields[field] = fields[field].filter((id) => found(store, id, of))
    else if (!found(store, fields[field], of)) delete fields[field]
  }
  return { ...fields, ...over }
}

/**
 * "Duplicate card": a copy of the card right below it in its list, with everything the card holds (description,
 * labels, dates, done) and a copy of its checklist. The copy is a new card: the store gives it the next card
 * number, as it does for a card typed into the composer, and it is not archived whatever the original is. Its
 * title says "(copy)". → the id of the copy, or null when the card or its list is gone.
 */
export function duplicateCard(store, cardId) {
  const card = found(store, cardId, 'card')
  const list = card && found(store, store.value(card, 'list'), 'list')
  if (!list) return null
  const max = fieldDef('card', 'title').max
  const title = (store.value(card, 'title') || 'Untitled').slice(0, max - COPY_MARK.length).trim() + COPY_MARK
  const items = store.children(cardId, 'check')
  return store.tx('Duplicate card', (t) => {
    const copy = t.create('card', copyOf(store, card, { list: list.id, title }))
    t.move(copy, { after: cardId })
    for (const item of items) t.create('check', copyOf(store, item, { card: copy }))
    return copy
  })
}
