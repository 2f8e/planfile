// Card templates (docs/BOARD.md, "Fourth round", step B): the write side and the reads that go with it. A template is
// an ordinary card that lies in a list like any other, with `template` set: a pattern to make cards from. Every
// action is one store transaction with a label a person can read; an action that finds nothing to do (the card is
// gone, or already is as asked) makes no transaction and says so in what it returns. Pure apart from the store it is
// handed: no window, no document, so it runs in Node. Nothing here throws on a record that has gone; what store.tx
// throws for other reasons (a read-only store) reaches the caller.
import { cardPlan, makeCard, markDone } from './actions.js'
import { boardsOf, cardsOf, listsOf } from './model.js'

/**
 * What a card made from a template does not take over from it: it is no template itself, the done mark of the
 * template is not its own (the list it is made in decides, see `createFromTemplate`), it has no dates, and it does
 * not repeat. Everything else a card holds is copied by the one rule for copies (`cardPlan`), so a field that cards
 * gain later comes along without a word here.
 */
const NOT_TAKEN = Object.freeze({ template: false, done: false, doneAt: null, due: null, start: null, recur: null })

/** The live record with that id when it is of that type, else null. */
function find(store, id, type) {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

const away = (store, rec) => store.value(rec, 'archived') === true

/** Whether the card is a template. */
export function isTemplate(store, card) {
  return !!card && store.value(card, 'template') === true
}

/** The list a card can be made in: it is there and on the canvas of its board. Else null. */
export function openList(store, listId) {
  const list = find(store, listId, 'list')
  return list && !away(store, list) ? list : null
}

/**
 * The card with that id when cards can be made from it: it is a template, it is on the canvas (not archived, in a
 * list that is not archived) and its board can be opened. Else null. These are the templates `templatesOf` lists.
 */
export function usableTemplate(store, cardId) {
  const card = find(store, cardId, 'card')
  if (!isTemplate(store, card) || away(store, card)) return null
  const list = openList(store, store.value(card, 'list'))
  const board = list && find(store, store.value(list, 'board'), 'board')
  return board && !away(store, board) ? card : null
}

/**
 * "Make template" (`on`) or "Stop being a template": the card is marked as a pattern to make cards from, or is an
 * ordinary card again. Nothing else about it changes. → false when the card is gone or already is as asked.
 */
export function setTemplate(store, cardId, on) {
  const card = find(store, cardId, 'card')
  if (!card || isTemplate(store, card) === !!on) return false
  store.tx(on ? 'Make template' : 'Stop being a template', (t) => t.update(cardId, { template: !!on }))
  return true
}

/**
 * "Create card from template": a card in list `listId`, below its last card, made from the template `templateId`.
 * It takes over the title, the description, the labels, the members, the estimate, the cover and the checklist with
 * every item unticked; it gets a number of its own; it is no template, it has no dates, it does not repeat, and the
 * comments of the template stay with the template. Whether the template is done is not taken over either: the card
 * follows the list it is made in, as a card typed into "Add a card" there does. In a list that completes its cards
 * (`doneRule`) it starts done, anywhere else not done.
 * → the id of the new card; null, and no transaction, when the template is gone, is no template any more or is not
 * on the canvas, or when the list is gone or archived.
 */
export function createFromTemplate(store, templateId, listId, { now = Date.now } = {}) {
  const template = usableTemplate(store, templateId)
  const list = openList(store, listId)
  if (!template || !list) return null
  const plan = cardPlan(store, template, NOT_TAKEN, () => ({ done: false }))
  return store.tx('Create card from template', (t) => {
    const id = makeCard(t, plan, listId)
    if (store.value(list, 'doneRule') === true) markDone(t, store, id, true, { now }) // the one place a card becomes done
    return id
  })
}

/**
 * The templates cards can be made from, by board: `[{ board, cards }]`, the board `boardId` first when it has any,
 * then the other boards in their order; within a board the lists left to right and the cards top to bottom. Only
 * what can be opened counts: an archived board, list or card holds no template to make cards from.
 */
export function templatesOf(store, boardId) {
  const groups = []
  for (const board of boardsOf(store)) {
    const cards = []
    for (const list of listsOf(store, board.id)) for (const card of cardsOf(store, list.id, null, 0)) if (isTemplate(store, card)) cards.push(card)
    if (!cards.length) continue
    if (board.id === boardId) groups.unshift({ board, cards })
    else groups.push({ board, cards })
  }
  return groups
}

/** How many templates the groups of `templatesOf` hold. */
export function countTemplates(groups) {
  return groups.reduce((sum, group) => sum + group.cards.length, 0)
}

/**
 * The groups of `templatesOf` under a search text: the templates whose title or `#number` holds it, whatever the
 * case; a board left without one is left out. An empty text keeps everything.
 */
export function searchTemplates(store, groups, query) {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (!needle) return groups
  const has = (card) => {
    const num = store.value(card, 'num')
    return (store.value(card, 'title') || '').toLowerCase().includes(needle) || (num !== null && ('#' + num).includes(needle))
  }
  const out = []
  for (const group of groups) {
    const cards = group.cards.filter(has)
    if (cards.length) out.push({ board: group.board, cards })
  }
  return out
}
