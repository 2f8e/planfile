// The archive (docs/BOARD.md rule 3): putting cards and lists away, bringing them back, deleting them for good, and
// the clean-up setting. Every action is one store transaction with a label a person can read; an action that finds
// nothing to do (the record is gone, or already is as asked) makes no transaction and says so in what it returns.
// Pure apart from the store it is handed: no window, no document, so it runs in Node. Nothing here throws on a
// record that has gone; what store.tx throws for other reasons (a read-only store) reaches the caller.
//
// The reads at the foot (what the archive holds, in which order, under which search) are here too, so that the
// drawer in src/app/board/archive.js only draws.
import { archiveOf, completedOf, listsOf } from './model.js'
import { DAY_MS, isStamp, stampTime } from '../../core/clock.js'
import { stampOf } from '../../core/record.js'

/** The list that is made for a restored card when its board has no list left to take it. */
export const RESTORED_LIST = 'Restored'

/** The ages the clean-up setting offers, in days; 0 is never. */
export const CLEANUP_DAYS = Object.freeze([0, 30, 90, 365])

const instant = (now) => new Date(now()).toISOString()
const away = (store, rec) => store.value(rec, 'archived') === true

/** The live record with that id when it is of that type, else null. */
function find(store, id, type) {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

// ---- cards ----

/**
 * "Archive card" or "Archive 3 cards": the cards get `archived` and `archivedAt`, all in one transaction. Cards
 * that are gone or already archived are left out. → the ids that were archived; [] when there was nothing to do.
 */
export function archiveCards(store, cardIds, { now = Date.now } = {}) {
  const ids = new Set()
  for (const id of Array.isArray(cardIds) ? cardIds : [cardIds]) {
    const card = find(store, id, 'card')
    if (card && !away(store, card)) ids.add(id)
  }
  const out = Array.from(ids)
  if (!out.length) return out
  const at = instant(now)
  store.tx(out.length === 1 ? 'Archive card' : 'Archive ' + out.length + ' cards', (t) => {
    for (const id of out) t.update(id, { archived: true, archivedAt: at })
  })
  return out
}

/**
 * The completed cards of a board: done and on the canvas (not archived, in a list that is not archived), and no
 * template. `completedOf` of model.js says which cards a bulk archive of done cards takes.
 */
export function completedCards(store, boardId) {
  const out = []
  for (const list of listsOf(store, boardId)) for (const card of completedOf(store, list.id)) out.push(card.id)
  return out
}

/** "Archive 4 completed cards": every completed card on the canvas of the board, in one transaction. → the ids, [] when there is none. */
export function archiveCompleted(store, boardId, { now = Date.now } = {}) {
  const ids = completedCards(store, boardId)
  if (!ids.length) return ids
  const at = instant(now)
  store.tx(ids.length === 1 ? 'Archive 1 completed card' : 'Archive ' + ids.length + ' completed cards', (t) => {
    for (const id of ids) t.update(id, { archived: true, archivedAt: at })
  })
  return ids
}

/**
 * "Restore card": `archived` and `archivedAt` are cleared and the card is back where its order key puts it. A card
 * whose list is archived or gone goes to the end of the first list on the canvas of its board instead; when that
 * board has no such list, a list "Restored" is made for it in the same transaction. The card's done state is left
 * alone, whatever the list it lands in. `boardId` names the board for a card whose list has left no trace.
 * → null when there was nothing to do (the card is gone or not archived, or no board can be found for it), else
 * `{ list, moved, made }`: the id of the list the card is in now, whether it had to change lists, and whether that
 * list was made for it.
 */
export function restoreCard(store, cardId, { boardId = null } = {}) {
  const card = find(store, cardId, 'card')
  if (!card || !away(store, card)) return null
  const home = find(store, store.value(card, 'list'), 'list')
  if (home && !away(store, home)) {
    store.tx('Restore card', (t) => t.update(cardId, { archived: false, archivedAt: null }))
    return { list: home.id, moved: false, made: false }
  }
  const was = home || store.get(store.value(card, 'list'), { deleted: true })
  const board = find(store, was && was.type === 'list' ? store.value(was, 'board') : null, 'board') || find(store, boardId, 'board')
  if (!board) return null
  const first = listsOf(store, board.id)[0]
  const list = store.tx('Restore card', (t) => {
    const to = first ? first.id : t.create('list', { board: board.id, name: RESTORED_LIST })
    t.move(cardId, { parent: to })
    t.update(cardId, { archived: false, archivedAt: null })
    return to
  })
  return { list, moved: true, made: !first }
}

/** "Delete card": the store's delete, which takes the card's checklist items with it. One undo brings all of it back. → false when the card is gone. */
export function deleteCard(store, cardId) {
  if (!find(store, cardId, 'card')) return false
  store.tx('Delete card', (t) => t.remove(cardId))
  return true
}

// ---- lists ----

/** "Archive list": the list leaves the canvas and keeps its cards inside it. → false when it is gone or already archived. */
export function archiveList(store, listId) {
  const list = find(store, listId, 'list')
  if (!list || away(store, list)) return false
  store.tx('Archive list', (t) => t.update(listId, { archived: true }))
  return true
}

/**
 * "Restore list": the list is back where its order key puts it, with the cards that were in it. Cards that were
 * archived one by one stay archived. → false when it is gone or not archived.
 */
export function restoreList(store, listId) {
  const list = find(store, listId, 'list')
  if (!list || !away(store, list)) return false
  store.tx('Restore list', (t) => t.update(listId, { archived: false }))
  return true
}

/**
 * "Delete list": the store's delete, which takes the cards of the list and their checklist items with it. One undo
 * brings all of it back. → null when the list is gone, else `{ cards }`: how many cards went with it.
 */
export function deleteList(store, listId) {
  if (!find(store, listId, 'list')) return null
  const cards = store.children(listId, 'card').length
  store.tx('Delete list', (t) => t.remove(listId))
  return { cards }
}

// ---- the clean-up setting ----

/** After how many days the engine deletes archived cards: `archiveDays` of the workspace settings, 0 for never. Read as the engine reads it. */
export function archiveDays(store) {
  const ws = store.get('ws')
  const held = ws ? store.value(ws, 'settings') : null
  const days = held !== null && typeof held === 'object' && !Array.isArray(held) && Object.hasOwn(held, 'archiveDays') ? held.archiveDays : 0
  return typeof days === 'number' && Number.isFinite(days) && days >= 0 ? days : 0
}

/**
 * How many archived cards of the whole workspace the engine's maintenance would delete at the time `now`
 * (milliseconds) if the clean-up age were `days`: those with an `archivedAt` older than that. Counted as
 * store.maintain() judges it (rule R13): every board, cards without `archivedAt` never, cards that merely sit in an
 * archived list never.
 */
export function expiredCards(store, days, now) {
  if (!(days > 0)) return 0
  const limit = now - days * DAY_MS
  let n = 0
  for (const card of store.list('card', { archived: true, orphans: true })) {
    const at = store.value(card, 'archivedAt')
    if (typeof at === 'string' && Date.parse(at) < limit) n++
  }
  return n
}

/**
 * "Change archive clean-up": set `archiveDays` (0: never). `settings` merges as one value, so the whole object is
 * written, with every other key it holds kept. → false when `days` is no number of 0 or more, or is the age in force.
 */
export function setArchiveDays(store, days) {
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 0 || days === archiveDays(store)) return false
  const ws = store.get('ws')
  const held = ws ? store.value(ws, 'settings') : null
  const kept = held !== null && typeof held === 'object' && !Array.isArray(held) ? held : {}
  store.tx('Change archive clean-up', (t) => t.update('ws', { settings: { ...kept, archiveDays: days } }))
  return true
}

// ---- reading the archive ----

/**
 * When a card or list was archived, in milliseconds: a card's `archivedAt`; without one (a list has none, a card
 * archived by a hand edit may lack it) the time of the stamp on its `archived` field. null when neither tells.
 */
export function archivedWhen(store, rec) {
  const at = store.value(rec, 'archivedAt')
  const ms = typeof at === 'string' ? Date.parse(at) : NaN
  if (!Number.isNaN(ms)) return ms
  const stamp = stampOf(rec, 'archived')
  const time = isStamp(stamp) ? stampTime(stamp) : 0
  return time > 0 ? time : null
}

/** Newest first; records whose time is unknown come last; the id settles a tie, so the order never flickers. */
function newestFirst(store, recs) {
  const keyed = recs.map((rec) => ({ rec, at: archivedWhen(store, rec) }))
  keyed.sort((a, b) => (b.at === null ? -Infinity : b.at) - (a.at === null ? -Infinity : a.at) || (a.rec.id < b.rec.id ? -1 : a.rec.id > b.rec.id ? 1 : 0))
  return keyed.map((entry) => entry.rec)
}

const has = (text, needle) => typeof text === 'string' && text.toLowerCase().includes(needle)

/**
 * What the archive of a board shows under a search text: `{ cards, lists, allCards, allLists }`. `cards` are the
 * archived cards whose title, description or `#number` holds the text, `lists` the archived lists whose name does,
 * both newest archived first; `allCards` and `allLists` count what the archive holds without the search.
 */
export function archiveView(store, boardId, query) {
  const all = archiveOf(store, boardId)
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
  const card = (rec) => has(store.value(rec, 'title'), needle) || has(store.value(rec, 'desc'), needle) || (store.value(rec, 'num') !== null && ('#' + store.value(rec, 'num')).includes(needle))
  const cards = needle ? all.cards.filter(card) : all.cards
  const lists = needle ? all.lists.filter((rec) => has(store.value(rec, 'name'), needle)) : all.lists
  return { cards: newestFirst(store, cards), lists: newestFirst(store, lists), allCards: all.cards.length, allLists: all.lists.length }
}

/** What an archived list holds: `{ cards, archived }`, the cards that come back with it and the ones that were archived one by one and stay so. */
export function listContents(store, listId) {
  const all = store.children(listId, 'card')
  const archived = all.filter((card) => away(store, card)).length
  return { cards: all.length - archived, archived }
}

const count = (n, unit) => (n === 1 ? '1 ' + unit : n + ' ' + unit + 's') + ' ago'

/** How long ago `then` was at the time `now` (both in milliseconds), in a few words: "just now", "3 days ago". */
export function agoText(then, now) {
  const min = Math.floor((now - then) / 60000)
  if (!(min >= 1)) return 'just now'
  if (min < 60) return count(min, 'minute')
  if (min < 1440) return count(Math.floor(min / 60), 'hour')
  const days = Math.floor(min / 1440)
  if (days < 30) return count(days, 'day')
  if (days < 365) return count(Math.floor(days / 30), 'month')
  return count(Math.floor(days / 365), 'year')
}

/** A clean-up age in words: "30 days", "1 year". */
export function ageText(days) {
  return days === 365 ? '1 year' : days === 1 ? '1 day' : days + ' days'
}
