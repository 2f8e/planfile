// M8, the board interface (docs/BOARD.md): src/app/board/actions-archive.js against a real store in Node. Rule 3:
// every action is ONE labelled transaction, an action with nothing to do makes none, one undo takes it back, and
// nothing throws on a record that has gone. The data rules are those of the archive: docs/SPEC.md R12 and R13, and
// docs/API.md 4.6 for the clean-up setting.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { DAY_MS, createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, addList, createBoard, moveCard, setCardDone } from '../../src/app/board/actions.js'
import { CLEANUP_DAYS, RESTORED_LIST, ageText, agoText, archiveCards, archiveCompleted, archiveDays, archiveList, archiveView, archivedWhen, completedCards, deleteCard, deleteList, expiredCards, listContents, restoreCard, restoreList, setArchiveDays } from '../../src/app/board/actions-archive.js'
import { archiveOf, cardsOf, listsOf } from '../../src/app/board/model.js'

const t = suite('m8-archive')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const T0 = Date.UTC(2026, 11, 24, 9)

/** A store on `data` with a clock that moves a second per reading, and a log of its change events. */
function open(data = emptyData(SCHEMA), { readonly = false } = {}) {
  let ms = T0
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data, clock: createClock({ now, client: 'm8ar' }), now, rand, readonly })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  const fresh = () => log.splice(0)
  return { store, fresh, now, skip: (by) => (ms += by), time: () => ms }
}

/** A board with To do, Doing and Done (which completes its cards), and cards A to F in To do. */
function board() {
  const w = open()
  const id = createBoard(w.store, 'Board', { starter: true })
  const [todo, doing, done] = listsOf(w.store, id).map((l) => l.id)
  const cards = addCards(w.store, todo, ['A', 'B', 'C', 'D', 'E', 'F'])
  w.fresh()
  return { ...w, id, todo, doing, done, cards }
}

const titles = (store, listId) => cardsOf(store, listId).map((c) => c.title)
const names = (store, boardId) => listsOf(store, boardId).map((l) => l.name)
const arch = (store, boardId) => {
  const a = archiveOf(store, boardId)
  return [a.cards.map((c) => c.title).sort(), a.lists.map((l) => l.name).sort()]
}

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-archive.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-archive.js never names window, document or browser storage, so it runs in Node')
  t.eq(code.match(/from\s+['"][^'"]*platform\//g) || [], [], 'rule 1: it imports nothing from src/platform')
}

// ---- archiving cards ----
{
  const { store, fresh, todo, id, cards } = board()
  const [a, b, c, d] = cards
  const at = Date.UTC(2026, 11, 24, 10)

  t.eq([archiveCards(store, [a], { now: () => at }), fresh()], [[a], ['local:Archive card']], 'archiveCards with one card is one transaction labelled "Archive card" and answers the id')
  t.eq([store.get(a).archived, store.get(a).archivedAt], [true, '2026-12-24T10:00:00.000Z'], 'the card gets archived: true and archivedAt, an instant')
  t.eq([titles(store, todo), arch(store, id)], [['B', 'C', 'D', 'E', 'F'], [['A'], []]], 'the canvas no longer has it and the archive of the board does')
  t.eq([store.undo().applied, store.value(store.get(a), 'archived'), store.get(a).archivedAt, titles(store, todo)[0], fresh()], [2, false, undefined, 'A', ['undo:Archive card']], 'one undo takes both fields back and the card is where it was')
  store.redo()
  fresh()

  t.eq([archiveCards(store, [b, c, d], { now: () => at }), fresh()], [[b, c, d], ['local:Archive 3 cards']], 'several cards are ONE transaction, labelled with their number')
  t.eq(new Set([b, c, d].map((x) => store.get(x).archivedAt)).size, 1, 'and they carry the same archivedAt')
  store.undo()
  t.eq([titles(store, todo), fresh()], [['B', 'C', 'D', 'E', 'F'], ['undo:Archive 3 cards']], 'one undo brings all of them back')
  store.redo()
  fresh()

  const v = store.version
  t.eq([archiveCards(store, [a]), archiveCards(store, []), archiveCards(store, [b, c]), store.version, fresh(), store.canRedo], [[], [], [], v, [], false], 'a no-op makes no transaction: cards already archived, or no card at all')
  t.eq([archiveCards(store, ['c_nope', todo, null, 7, undefined]), fresh()], [[], []], 'ids of cards that are gone, of records that are no card, and things that are no id are left out, and nothing throws')
  t.eq([archiveCards(store, cards[4]), fresh()], [[cards[4]], ['local:Archive card']], 'a single id that is not in an array is taken as one card')
  t.eq([archiveCards(store, [cards[5], cards[5], a, 'c_nope']), fresh()], [[cards[5]], ['local:Archive card']], 'a card named twice is archived once, and only what could be archived is counted')
  store.tx('Delete', (tx) => tx.remove(a))
  fresh()
  t.eq([archiveCards(store, [a]), fresh()], [[], []], 'a deleted card is not archived')
}

// ---- restoring cards ----
{
  const { store, fresh, id, todo, doing, done, cards } = board()
  const [a, b, c, d, e] = cards

  // in place
  archiveCards(store, [b])
  fresh()
  t.eq([restoreCard(store, b), fresh()], [{ list: todo, moved: false, made: false }, ['local:Restore card']], 'restoreCard is one transaction labelled "Restore card"')
  t.eq([store.get(b).archived, store.get(b).archivedAt, titles(store, todo)], [undefined, undefined, ['A', 'B', 'C', 'D', 'E', 'F']], 'both fields are cleared and the card is back where its order key puts it')
  store.undo()
  t.eq([store.get(b).archived, typeof store.get(b).archivedAt, fresh()], [true, 'string', ['undo:Restore card']], 'one undo archives it again, with the time it had')
  store.redo()
  fresh()
  t.eq([restoreCard(store, b), restoreCard(store, 'c_nope'), restoreCard(store, todo), restoreCard(store, null), fresh()], [null, null, null, null, []], 'a no-op makes no transaction: a card that is not archived, one that is gone, an id that is no card')

  // its list is archived: the first list of the board, at the end
  moveCard(store, c, doing, null)
  archiveCards(store, [c])
  archiveList(store, doing)
  fresh()
  t.eq([restoreCard(store, c), fresh()], [{ list: todo, moved: true, made: false }, ['local:Restore card']], 'a card whose list is archived goes to the first list of its board, in the same single transaction')
  t.eq([titles(store, todo), store.get(c).list, store.value(store.get(c), 'archived')], [['A', 'B', 'D', 'E', 'F', 'C'], todo, false], 'at the end of that list, and no longer archived')
  store.undo()
  t.eq([store.get(c).list, store.get(c).archived, titles(store, todo)], [doing, true, ['A', 'B', 'D', 'E', 'F']], 'one undo puts it back in its archived list, archived')
  fresh()

  // a list that completes its cards does not complete a restored card, and a done card stays done elsewhere
  archiveList(store, todo) // the first list on the canvas is now Done
  t.eq(names(store, id), ['Done'], 'only the Done list is left on the canvas')
  t.eq([restoreCard(store, c), store.get(c).list, store.value(store.get(c), 'done'), store.get(c).doneAt], [{ list: done, moved: true, made: false }, done, false, undefined], 'restoring into a list with a done rule does not mark the card done')
  restoreList(store, todo)
  setCardDone(store, d, true)
  const doneAt = store.get(d).doneAt
  moveCard(store, d, done, null)
  archiveCards(store, [d])
  archiveList(store, done)
  t.eq([restoreCard(store, d), store.get(d).list, store.get(d).done, store.get(d).doneAt === doneAt], [{ list: todo, moved: true, made: false }, todo, true, true], 'and a done card that lands in an ordinary list stays done')
  fresh()

  // no list at all on the canvas: "Restored" is made in the same transaction
  archiveCards(store, [e])
  archiveList(store, todo)
  t.eq(names(store, id), [], 'every list of the board is archived')
  fresh()
  const got = restoreCard(store, e)
  const made = listsOf(store, id)
  t.eq([got.moved, got.made, made.map((l) => l.name), made[0].id === got.list, titles(store, got.list), fresh()], [true, true, [RESTORED_LIST], true, ['E'], ['local:Restore card']], 'with no list on the canvas a list "Restored" is made for the card, in the same single transaction')
  store.undo()
  t.eq([names(store, id), store.get(e).archived, store.get(e).list, store.get(got.list)], [[], true, todo, undefined], 'one undo takes the card back and the list "Restored" away again')
  store.redo()
  archiveCards(store, [a]) // a is in the archived list To do
  t.eq([restoreCard(store, a).list, titles(store, got.list)], [got.list, ['E', 'A']], 'the next card restored goes into that same list, at the end: a second "Restored" is not made')
  fresh()

  // its list is gone: the card is an orphan (a list deleted elsewhere without its cards)
  const lost = addCards(store, got.list, ['Lost'])[0]
  const temp = addList(store, id, 'Temp')
  moveCard(store, lost, temp, null)
  archiveCards(store, [lost])
  store.tx('Delete list', (tx) => tx.remove(temp))
  store.tx('Bring the card back alone', (tx) => tx.restore(lost))
  t.eq([store.orphans().map((r) => r.id), store.get(lost).archived], [[lost], true], 'an archived card whose list is deleted (an orphan)')
  fresh()
  t.eq([restoreCard(store, lost), titles(store, got.list), store.orphans(), fresh()], [{ list: got.list, moved: true, made: false }, ['E', 'A', 'Lost'], [], ['local:Restore card']], 'goes to the first list of the board its list belonged to')

  // no trace of a board: the board named by the caller is used, else nothing happens
  const other = createBoard(store, 'Other')
  const far = addList(store, other, 'Far')
  const stray = addCards(store, far, ['Stray'])[0]
  archiveCards(store, [stray])
  store.tx('Delete board', (tx) => tx.remove(other))
  store.tx('Bring the card back alone', (tx) => tx.restore(stray))
  fresh()
  t.eq([restoreCard(store, stray), fresh()], [null, []], 'a card whose list and board are both gone is left alone when no board is named')
  t.eq([restoreCard(store, stray, { boardId: id }), store.get(stray).list, fresh()], [{ list: got.list, moved: true, made: false }, got.list, ['local:Restore card']], 'and goes to the first list of the board the caller names')
}

// ---- deleting cards for good ----
{
  const { store, fresh, todo, cards } = board()
  const [a, b] = cards
  const checks = store.tx('Checklist', (tx) => [tx.create('check', { card: a, text: 'one' }), tx.create('check', { card: a, text: 'two' })])
  archiveCards(store, [a])
  fresh()
  t.eq([deleteCard(store, a), fresh()], [true, ['local:Delete card']], 'deleteCard is one transaction labelled "Delete card"')
  t.eq([store.get(a), store.get(a, { deleted: true }).deleted, checks.map((k) => store.get(k)), checks.map((k) => store.get(k, { deleted: true }).deleted)], [undefined, true, [undefined, undefined], [true, true]], 'the card is a tombstone, and its checklist items went with it')
  t.eq([store.undo().applied > 0, store.get(a).archived, store.children(a, 'check').map((k) => k.text), fresh()], [true, true, ['one', 'two'], ['undo:Delete card']], 'one undo brings the card back, still archived, with its checklist')
  store.redo()
  fresh()
  t.eq([deleteCard(store, a), deleteCard(store, 'c_nope'), deleteCard(store, todo), deleteCard(store, undefined), fresh()], [false, false, false, false, []], 'a no-op makes no transaction and does not throw: a card already deleted, an unknown id, an id that is no card')
  t.eq([deleteCard(store, b), store.get(b), fresh()], [true, undefined, ['local:Delete card']], 'a card that is not archived can be deleted too (the card menu may ask)')
}

// ---- lists ----
{
  const { store, fresh, id, todo, doing, done, cards } = board()
  const [a, b, c] = cards
  store.tx('Checklist', (tx) => tx.create('check', { card: b, text: 'item' }))
  archiveCards(store, [a]) // archived one by one, before its list
  fresh()

  t.eq([archiveList(store, todo), fresh()], [true, ['local:Archive list']], 'archiveList is one transaction labelled "Archive list"')
  t.eq([names(store, id), store.get(todo).archived, store.children(todo, 'card').length, store.get(b).archived], [['Doing', 'Done'], true, 6, undefined], 'the list leaves the canvas with its cards kept inside it; the cards themselves are not marked archived')
  t.eq(arch(store, id), [['A'], ['To do']], 'the archive holds the list, and the one card that was archived by itself')
  t.eq(listContents(store, todo), { cards: 5, archived: 1 }, 'listContents: five cards come back with the list, one was archived separately')
  t.eq([archiveList(store, todo), archiveList(store, 'l_nope'), archiveList(store, a), fresh()], [false, false, false, []], 'a no-op makes no transaction: already archived, gone, not a list')
  store.undo()
  t.eq([names(store, id), fresh()], [['To do', 'Doing', 'Done'], ['undo:Archive list']], 'one undo puts the list back')
  store.redo()
  fresh()

  t.eq([restoreList(store, todo), fresh()], [true, ['local:Restore list']], 'restoreList is one transaction labelled "Restore list"')
  t.eq([names(store, id), titles(store, todo), store.get(a).archived], [['To do', 'Doing', 'Done'], ['B', 'C', 'D', 'E', 'F'], true], 'the list is back where its order key puts it, with its cards; the card archived one by one stays archived')
  t.eq([restoreList(store, todo), restoreList(store, 'l_nope'), restoreList(store, a), fresh()], [false, false, false, []], 'a no-op makes no transaction: not archived, gone, not a list')
  store.undo()
  t.eq([names(store, id), fresh()], [['Doing', 'Done'], ['undo:Restore list']], 'one undo archives it again')

  // a list restored between its neighbours
  archiveList(store, doing)
  restoreList(store, todo)
  restoreList(store, doing)
  t.eq(names(store, id), ['To do', 'Doing', 'Done'], 'lists restored in any order come back in their own order')
  fresh()

  // delete for good
  archiveList(store, todo)
  fresh()
  t.eq([deleteList(store, todo), fresh()], [{ cards: 6 }, ['local:Delete list']], 'deleteList is one transaction labelled "Delete list" and says how many cards went with it')
  t.eq([store.get(todo), store.list('card').length, store.list('check').length, arch(store, id)], [undefined, 0, 0, [[], []]], 'the list, its cards (the separately archived one too) and their checklist items are gone')
  t.eq([store.undo().applied > 0, store.get(todo).archived, store.children(todo, 'card').length, store.children(b, 'check').length, store.get(a).archived, fresh()], [true, true, 6, 1, true, ['undo:Delete list']], 'one undo brings the list back, still archived, with every card and item')
  store.redo()
  fresh()
  t.eq([deleteList(store, todo), deleteList(store, 'l_nope'), deleteList(store, c), deleteList(store, null), fresh()], [null, null, null, null, []], 'a no-op makes no transaction and does not throw')
  t.eq([deleteList(store, done), names(store, id)], [{ cards: 0 }, ['Doing']], 'an empty list on the canvas can be deleted as well')
}

// ---- archive all completed cards ----
{
  const { store, fresh, id, todo, doing, done, cards } = board()
  const [a, b, c, d, e] = cards
  t.eq([completedCards(store, id), archiveCompleted(store, id), fresh()], [[], [], []], 'nothing completed: nothing to archive, and no transaction')
  setCardDone(store, a, true)
  setCardDone(store, c, true)
  moveCard(store, d, done, null) // completed by the list
  setCardDone(store, e, true)
  moveCard(store, e, doing, null)
  archiveCards(store, [c]) // already archived
  archiveList(store, doing) // e is put away with its list
  const other = createBoard(store, 'Other', { starter: true })
  const theirs = addCards(store, listsOf(store, other)[2].id, ['Elsewhere'])[0]
  fresh()
  t.eq(completedCards(store, id).sort(), [a, d].sort(), 'completedCards: done cards on the canvas of this board; not the archived one, not the one in an archived list, not those of another board')
  const at = Date.UTC(2026, 11, 24, 12)
  t.eq([archiveCompleted(store, id, { now: () => at }).sort(), fresh()], [[a, d].sort(), ['local:Archive 2 completed cards']], 'archiveCompleted is ONE transaction, labelled with the count')
  t.eq([store.get(a).archivedAt, store.get(d).archivedAt, store.get(e).archived, store.get(theirs).archived, store.get(b).archived], ['2026-12-24T12:00:00.000Z', '2026-12-24T12:00:00.000Z', undefined, undefined, undefined], 'they are archived with the time; nothing else is touched')
  t.eq([archiveCompleted(store, id), fresh()], [[], []], 'a second time there is nothing left: no transaction')
  store.undo()
  t.eq([titles(store, todo).includes('A'), titles(store, done), fresh()], [true, ['D'], ['undo:Archive 2 completed cards']], 'one undo brings them all back')
  t.eq([archiveCompleted(store, other), fresh()], [[theirs], ['local:Archive 1 completed card']], 'a single completed card reads "1 completed card"')
  t.eq([archiveCompleted(store, 'b_nope'), archiveCompleted(store, null), fresh()], [[], [], []], 'a board that is gone has nothing to archive, and nothing throws')
}

// ---- the clean-up setting ----
{
  const { store, fresh } = board()
  t.eq([archiveDays(store), store.value(store.get('ws'), 'settings')], [0, null], 'a workspace without settings never cleans up: 0')
  t.eq(CLEANUP_DAYS.slice(), [0, 30, 90, 365], 'the choices are never, 30 days, 90 days and a year')
  t.eq([setArchiveDays(store, 30), store.get('ws').settings, archiveDays(store), fresh()], [true, { archiveDays: 30 }, 30, ['local:Change archive clean-up']], 'setArchiveDays is one transaction labelled "Change archive clean-up"')
  t.eq([setArchiveDays(store, 30), setArchiveDays(store, -1), setArchiveDays(store, NaN), setArchiveDays(store, '90'), setArchiveDays(store, null), fresh()], [false, false, false, false, false, []], 'a no-op makes no transaction: the age in force, or something that is no number of 0 or more')
  store.undo()
  t.eq([store.value(store.get('ws'), 'settings'), archiveDays(store), fresh()], [null, 0, ['undo:Change archive clean-up']], 'one undo puts the settings back as they were')
  t.eq([setArchiveDays(store, 0), fresh()], [false, []], 'choosing "never" where nothing is set changes nothing')

  // the whole object is written and keys this module does not know are kept
  store.tx('Other settings', (tx) => tx.update('ws', { settings: { purgeDays: 30, theme: { accent: 'teal' }, archiveDays: 90 } }))
  fresh()
  t.eq([archiveDays(store), setArchiveDays(store, 365), store.get('ws').settings, fresh()], [90, true, { purgeDays: 30, theme: { accent: 'teal' }, archiveDays: 365 }, ['local:Change archive clean-up']], 'settings merge as one value: the whole object is written and the other keys are kept')
  t.eq([setArchiveDays(store, 0), store.get('ws').settings, archiveDays(store)], [true, { purgeDays: 30, theme: { accent: 'teal' }, archiveDays: 0 }, 0], '"never" is written as 0, the other keys still kept')
  store.undo()
  t.eq(store.get('ws').settings, { purgeDays: 30, theme: { accent: 'teal' }, archiveDays: 365 }, 'and can be undone like any other change')

  // settings that are not what they should be read as the engine reads them
  for (const [held, want] of [[{ archiveDays: '30' }, 0], [{ archiveDays: -5 }, 0], [[30], 0], ['thirty', 0], [{ archiveDays: 60 }, 60], [{ archiveDays: 0.5 }, 0.5]]) {
    store.tx('Odd settings', (tx) => tx.update('ws', { settings: held }))
    t.eq(archiveDays(store), want, 'archiveDays reads ' + JSON.stringify(held) + ' as ' + want + ', as the engine does')
  }
  store.tx('Odd settings', (tx) => tx.update('ws', { settings: ['a list'] }))
  t.eq([setArchiveDays(store, 30), store.get('ws').settings], [true, { archiveDays: 30 }], 'settings that are no object have no keys to keep')
}

// ---- the count that is shown before the age is applied is what the engine then deletes (R13) ----
{
  const w = board()
  const { store, id, todo, doing, cards } = w
  const [a, b, c, d, e, f] = cards
  const ago = (days) => () => w.time() - days * DAY_MS
  archiveCards(store, [a], { now: ago(100) })
  archiveCards(store, [b], { now: ago(40) })
  archiveCards(store, [c], { now: ago(10) })
  store.tx('Archived by hand, without a time', (tx) => tx.update(d, { archived: true }))
  moveCard(store, e, doing, null)
  archiveList(store, doing) // e sits in an archived list and is not archived itself
  const other = createBoard(store, 'Other', { starter: true })
  const theirs = addCards(store, listsOf(store, other)[0].id, ['Old, on another board'])[0]
  archiveCards(store, [theirs], { now: ago(200) })
  const gone = addCards(store, todo, ['Deleted'])[0]
  archiveCards(store, [gone], { now: ago(300) })
  deleteCard(store, gone)
  const now = w.time()
  t.eq([expiredCards(store, 0, now), expiredCards(store, 30, now), expiredCards(store, 90, now), expiredCards(store, 365, now)], [0, 3, 2, 0], 'expiredCards counts the archived cards older than the age, on every board; never means none')
  t.eq(archiveOf(store, id).cards.length, 4, 'the board itself has four archived cards')
  for (const days of [365, 90, 30]) {
    const said = expiredCards(store, days, w.time())
    setArchiveDays(store, days)
    const before = store.list('card', { deleted: 'only' }).length
    const purged = store.maintain()
    const deleted = store.list('card', { deleted: 'only' }).length - before
    t.eq([said, purged], [deleted, deleted], 'R13 with ' + days + ' days: store.maintain() deletes exactly the cards expiredCards counted (' + said + ')')
  }
  t.eq([store.get(a), store.get(b), store.get(theirs), !!store.get(c), store.get(d).archived, !!store.get(e), !!store.get(f)], [undefined, undefined, undefined, true, true, true, true], 'the old cards are gone, on the other board too; a younger card, a card archived without a time and a card inside an archived list are kept')
  t.eq(expiredCards(store, 30, w.time()), 0, 'and nothing is left to expire')
}

// ---- reading the archive: order, search, times ----
{
  const w = board()
  const { store, id, todo, doing, done, cards } = w
  const [a, b, c, d] = cards
  const day = (n) => () => Date.UTC(2026, 11, n, 8)
  store.tx('Texts', (tx) => {
    tx.update(a, { title: 'Alpha report', desc: 'About the INVOICE export' })
    tx.update(b, { title: 'beta Invoice' })
    tx.update(c, { title: 'Gamma' })
  })
  archiveCards(store, [a], { now: day(1) })
  archiveCards(store, [c], { now: day(20) })
  archiveCards(store, [b], { now: day(10) })
  store.tx('Archived by hand, without a time', (tx) => tx.update(d, { archived: true }))
  w.skip(3600000)
  archiveList(store, doing)
  w.skip(3600000)
  archiveList(store, done)
  const view = (q) => {
    const v = archiveView(store, id, q)
    return [v.cards.map((x) => x.title), v.lists.map((x) => x.name), v.allCards, v.allLists]
  }
  t.eq(view(''), [['D', 'Gamma', 'beta Invoice', 'Alpha report'], ['Done', 'Doing'], 4, 2], 'archiveView: newest archived first, for cards (by archivedAt, or by the stamp when a hand edit left none) and for lists (by the stamp)')
  t.eq([view('invoice')[0], view('  GAMMA ')[0], view('#' + store.get(a).num)[0], view('zzz')[0]], [['beta Invoice', 'Alpha report'], ['Gamma'], ['Alpha report'], []], 'the search looks at title, description and #number, whatever the case')
  t.eq([view('do'), view(null)[2]], [[[], ['Done', 'Doing'], 4, 2], 4], 'lists are searched by name; the totals count the whole archive, whatever the search')
  t.eq(archiveView(store, 'b_nope', ''), { cards: [], lists: [], allCards: 0, allLists: 0 }, 'the archive of a board that is gone is empty')
  t.eq([archivedWhen(store, store.get(a)), archivedWhen(store, store.get(d)) > T0, archivedWhen(store, store.get(doing)) > T0, archivedWhen(store, { id: 'c_x', type: 'card', archived: true })], [Date.UTC(2026, 11, 1, 8), true, true, null], 'archivedWhen: archivedAt, else the time of the stamp on "archived", else null')
  void todo

  const min = 60000
  const at = Date.UTC(2026, 11, 24, 12)
  const say = (ms) => agoText(at - ms, at)
  t.eq([say(0), say(59000), say(min), say(59 * min), say(60 * min), say(23 * 60 * min), say(DAY_MS), say(3 * DAY_MS), say(29 * DAY_MS), say(30 * DAY_MS), say(364 * DAY_MS), say(365 * DAY_MS), say(800 * DAY_MS)], ['just now', 'just now', '1 minute ago', '59 minutes ago', '1 hour ago', '23 hours ago', '1 day ago', '3 days ago', '29 days ago', '1 month ago', '12 months ago', '1 year ago', '2 years ago'], 'agoText says how long ago in a few words')
  t.eq([agoText(at + 5 * min, at), agoText(NaN, at)], ['just now', 'just now'], 'a time ahead of the clock (another device) or no time reads "just now"')
  t.eq(CLEANUP_DAYS.filter(Boolean).map(ageText).concat(ageText(60), ageText(1)), ['30 days', '90 days', '1 year', '60 days', '1 day'], 'ageText: 30 days, 90 days, 1 year')
}

// ---- a read-only store: the reads work, the actions throw E_READONLY and change nothing ----
{
  const made = board()
  archiveCards(made.store, [made.cards[0]])
  setCardDone(made.store, made.cards[1], true)
  archiveList(made.store, made.doing)
  const { store, fresh } = open(made.store.data(), { readonly: true })
  const [a, b] = made.cards
  t.eq([archiveView(store, made.id, '').cards.length, archiveView(store, made.id, '').lists.length, archiveDays(store), expiredCards(store, 30, T0)], [1, 1, 0, 0], 'the reads work on a read-only store')
  t.throws(() => archiveCards(store, [b]), 'E_READONLY', 'archiveCards on a read-only store throws E_READONLY')
  t.throws(() => archiveCompleted(store, made.id), 'E_READONLY', 'archiveCompleted throws E_READONLY')
  t.throws(() => restoreCard(store, a), 'E_READONLY', 'restoreCard throws E_READONLY')
  t.throws(() => deleteCard(store, a), 'E_READONLY', 'deleteCard throws E_READONLY')
  t.throws(() => archiveList(store, made.todo), 'E_READONLY', 'archiveList throws E_READONLY')
  t.throws(() => restoreList(store, made.doing), 'E_READONLY', 'restoreList throws E_READONLY')
  t.throws(() => deleteList(store, made.doing), 'E_READONLY', 'deleteList throws E_READONLY')
  t.throws(() => setArchiveDays(store, 30), 'E_READONLY', 'setArchiveDays throws E_READONLY')
  t.eq([fresh(), !!store.get(a), store.get(a).archived], [[], true, true], 'and nothing changed')
}

// ---- a workspace of the fixture generator ----
{
  const { store, fresh } = open(smallWorkspace(3))
  const b = store.list('board')[0]
  const lists = listsOf(store, b.id)
  const cards = cardsOf(store, lists[0].id)
  const kept = store.value(store.get('ws'), 'settings')
  t.eq([archiveCards(store, cards.slice(0, 3).map((c) => c.id)).length, archiveView(store, b.id, '').cards.length, fresh()], [3, 3, ['local:Archive 3 cards']], 'cards of the fixture are archived in one transaction and show in the archive')
  t.eq([setArchiveDays(store, 90), store.get('ws').settings], [true, { ...kept, archiveDays: 90 }], 'the fixture keeps its purgeDays when the clean-up age is set')
}

t.done()
