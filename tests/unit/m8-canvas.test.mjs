// M8, the canvas (docs/BOARD.md, second round): src/app/board/actions-canvas.js against a real store in Node, and
// the two things of the shared model the canvas leans on when a filter is in force: what a drop between two cards
// that are in view does to the cards that are not, and what the count of a list is made of. Fourth round: how the
// canvas sorts the parts of a tile and of a list into their zones (arrangeParts of lists.js; docs/BOARD.md, "ctx.parts").
// Swimlanes (box X9): the lanes part for labels, what a part hands over made fit to draw, and the arithmetic of a
// move that crosses rows: where a drop into a lane lands in its list, and where Shift with an arrow takes a card.
// Rule 3: one user action is one labelled transaction; an action that changes nothing makes none.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { NO_LABEL, cleanLanes, labelLanes, laneDrop, lanePut, laneSide, laneStep, setListCollapsed } from '../../src/app/board/actions-canvas.js'
import { addCards, addList, createBoard, moveCard, moveCards } from '../../src/app/board/actions.js'
import { arrangeParts } from '../../src/app/board/lists.js'
import { cardsOf } from '../../src/app/board/model.js'

const t = suite('m8-canvas (unit)')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** A store with a clock that moves a second per reading, and a log of its change events. */
function open({ data = emptyData(SCHEMA), readonly = false } = {}) {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data, clock: createClock({ now, client: 'm8cv' }), now, rand, readonly })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  return { store, log, fresh: () => log.splice(0), now }
}

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-canvas.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-canvas.js never names window, document or browser storage, so it runs in Node')
  t.eq(code.match(/^import .*$/gm) || [], [], 'and it imports nothing: the store it is handed is all it needs')
}

// ---- setListCollapsed ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Garden')
  const list = addList(store, board, 'Seeds')
  const other = addList(store, board, 'Tools')
  const [card] = addCards(store, list, ['Peas'])
  fresh()
  const shut = (id) => store.value(store.get(id), 'collapsed')

  t.eq([shut(list), store.get(list).collapsed], [false, undefined], 'a list starts open: it holds no `collapsed` key at all')
  t.eq([setListCollapsed(store, list, true), shut(list), shut(other), fresh()], [true, true, false, ['local:Collapse list']], 'collapsing is one transaction labelled "Collapse list", on that list only')
  const version = store.version
  t.eq([setListCollapsed(store, list, true), store.version === version, fresh()], [false, true, []], 'collapsing a collapsed list changes nothing: no transaction, the same version')
  t.eq([setListCollapsed(store, list, false), shut(list), fresh()], [true, false, ['local:Expand list']], 'expanding is one transaction labelled "Expand list"')
  t.eq([setListCollapsed(store, list, false), fresh()], [false, []], 'expanding an open list makes no transaction')
  t.eq([setListCollapsed(store, list, undefined), setListCollapsed(store, list, 0), fresh()], [false, false, []], 'only `true` collapses: anything else asks for an open list')

  setListCollapsed(store, list, true)
  fresh()
  store.undo()
  t.eq([shut(list), fresh()], [false, ['undo:Collapse list']], 'one undo opens the list again')
  store.redo()
  t.eq([shut(list), fresh()], [true, ['redo:Collapse list']], 'and one redo collapses it')
  t.eq(cardsOf(store, list, null, Date.now()).map((c) => c.id), [card], 'a collapsed list keeps its cards: only how it is drawn changes')

  // a record that has gone, and a record that is no list
  t.eq([setListCollapsed(store, 'l_nope', true), setListCollapsed(store, card, true), setListCollapsed(store, board, true), setListCollapsed(store, undefined, true), fresh()], [false, false, false, false, []], 'a list that does not exist, a card and a board: false, no transaction, nothing thrown')
  store.tx('outside', (tx) => tx.remove(other))
  fresh()
  t.eq([setListCollapsed(store, other, true), setListCollapsed(store, other, false), fresh()], [false, false, []], 'a list that was deleted while its header was on screen: false, no transaction, nothing thrown')

  // an archived list can still be collapsed (the archive owner shows it; the canvas does not)
  store.tx('outside', (tx) => tx.update(list, { archived: true }))
  fresh()
  t.eq([setListCollapsed(store, list, false), shut(list), fresh()], [true, false, ['local:Expand list']], 'an archived list is still a list')
}

// ---- a read-only workspace ----
{
  const { store: source } = open()
  const board = createBoard(source, 'Garden')
  const list = addList(source, board, 'Seeds')
  const { store, log } = open({ data: source.data(), readonly: true })
  t.throws(() => setListCollapsed(store, list, true), 'E_READONLY', 'in a read-only workspace the action throws what the store throws (the canvas does not offer it there)')
  t.eq([store.value(store.get(list), 'collapsed'), log], [false, []], 'and nothing changed')
}

// ---- a drop while a filter is in force (moveCard and cardDrop of the shared model) ----
{
  const { store, fresh, now } = open()
  const board = createBoard(store, 'Garden')
  const list = addList(store, board, 'Seeds')
  const far = addList(store, board, 'Tools')
  const ids = addCards(store, list, ['red one', 'blue 1', 'blue 2', 'red two', 'blue 3', 'red three', 'blue 4'])
  const [r1, b1, b2, r2, b3, r3, b4] = ids
  const [t1, t2] = addCards(store, far, ['red spade', 'blue rake'])
  fresh()
  const filter = { text: 'red' }
  const order = (listId) => cardsOf(store, listId, null, now()).map((c) => c.title)
  const seen = (listId) => cardsOf(store, listId, filter, now()).map((c) => c.title)
  t.eq([seen(list), seen(far)], [['red one', 'red two', 'red three'], ['red spade']], 'the filter shows the red cards')

  // between two cards that are in view: directly in front of the second one, behind the hidden cards between them
  t.eq([moveCard(store, r3, list, r2, { filter, now }), fresh()], [true, ['local:Move card']], 'a card dropped between two visible cards moves, in one transaction')
  t.eq([seen(list), order(list)], [['red one', 'red three', 'red two'], ['red one', 'blue 1', 'blue 2', 'red three', 'red two', 'blue 3', 'blue 4']], 'it lands between them: behind the hidden cards that follow the first, directly in front of the second')
  // where it is seen already: nothing, although hidden cards lie in between
  t.eq([moveCard(store, r1, list, r3, { filter, now }), fresh()], [false, []], 'a card let go where it is seen already makes no transaction, although hidden cards lie between it and its neighbour')
  // at the end: the very end of the list, hidden cards included
  t.eq([moveCard(store, r1, list, null, { filter, now }), order(list)], [true, ['blue 1', 'blue 2', 'red three', 'red two', 'blue 3', 'blue 4', 'red one']], 'dropped at the end of what is seen, a card goes to the very end of the list')
  t.eq([moveCard(store, r1, list, null, { filter, now }), fresh()], [false, ['local:Move card']], 'and dropped there again it stays: one transaction for the first drop, none for the second')
  // into another list, in front of a card that is in view there
  t.eq([moveCard(store, r2, far, t1, { filter, now }), order(far), fresh()], [true, ['red two', 'red spade', 'blue rake'], ['local:Move card']], 'dropped in another list in front of a visible card, it lands in front of it')
  // in front of a card the filter hides: the canvas cannot ask for that, and the model reads it as the end
  t.eq([moveCard(store, r3, far, t2, { filter, now }), order(far)], [true, ['red two', 'red spade', 'blue rake', 'red three']], 'a drop in front of a card the filter hides is read as a drop at the end')
  // … which is why the canvas places a drop in front of a card it keeps in view (a card just typed under a filter
  // that would hide it) on the whole list, without the filter
  t.eq([moveCard(store, r3, far, t2, { filter: null, now }), order(far)], [true, ['red two', 'red spade', 'red three', 'blue rake']], 'without the filter the same drop lands directly in front of that card')
  // a card that is gone, a list that is gone
  fresh()
  store.tx('outside', (tx) => tx.remove(b4))
  fresh()
  t.eq([moveCard(store, b4, list, null, { filter, now }), moveCard(store, b1, 'l_nope', null, { filter, now }), fresh()], [false, false, []], 'moving a card that is gone, or into a list that is gone, does nothing and throws nothing')
  store.undo()
  t.ok(store.get(b4) && !store.get(b4).deleted, 'undo brings the outside deletion back (the store, not the canvas, owns history)')
  void b2
  void b3
}

// ---- the parts of a tile and of a list, zone by zone ----
{
  const paint = () => null
  const TILE = ['cover', 'flag', 'badge', 'face']
  const PIECES = { labels: { zone: 'flag', order: 10 }, due: { zone: 'badge', order: 20 }, desc: { zone: 'badge', order: 30 }, checks: { zone: 'badge', order: 40 } }
  /** The keys of a zone in the order they are shown; a built-in piece in brackets. */
  const keys = (plan, zone) => plan.zones[zone].map((item) => (item.part ? item.key : '[' + item.key + ']'))
  const all = (plan) => Object.fromEntries(Object.keys(plan.zones).map((zone) => [zone, keys(plan, zone)]))

  const none = arrangeParts([], TILE, PIECES)
  t.eq([all(none), none.count, none.sigs], [{ cover: [], flag: ['[labels]'], badge: ['[due]', '[desc]', '[checks]'], face: [] }, 0, []], 'without parts a tile is its built-in pieces: the labels, then the due date, the description mark and the checklist')

  const some = arrangeParts([
    { key: 'zz', order: 50, zone: 'badge', paint },
    { key: 'b', order: 25, zone: 'badge', paint },
    { key: 'a', order: 25, zone: 'badge', paint },
    { key: 'front', order: 5, zone: 'flag', paint },
    { key: 'tie', order: 10, zone: 'flag', paint },
    { key: 'loose', zone: 'badge', paint },
    { key: 'art', order: 0, zone: 'cover', paint },
    { key: 'who', order: 0, zone: 'face', sig: () => '', paint },
  ], TILE, PIECES)
  t.eq(all(some), { cover: ['art'], flag: ['front', '[labels]', 'tie'], badge: ['[due]', 'a', 'b', '[desc]', '[checks]', 'zz', 'loose'], face: ['who'] }, 'parts are sorted by order, then by key, among the built-in pieces (which count 10 to 40); a part at the very place of a piece goes by its key; a part that names no order comes after everything (100)')
  t.eq([some.count, some.sigs.map((part) => part.key)], [8, ['who']], 'the plan counts the parts that are shown and lists those that have a signature')

  const swap = arrangeParts([
    { key: 'second', replaces: 'due', paint },
    { key: 'first', replaces: 'due', sig: () => '', paint },
    { key: 'moved', replaces: 'desc', order: 90, paint },
    { key: 'chips', replaces: 'labels', zone: 'badge', paint },
  ], TILE, PIECES)
  t.eq([all(swap), swap.count, swap.sigs.map((part) => part.key)], [{ cover: [], flag: ['chips'], badge: ['first', '[checks]', 'moved'], face: [] }, 3, ['first']], 'a part that replaces a piece stands in its zone (whatever zone it names) and at its place, or at the order it gives; of two that replace the same piece the first by order and key is taken and the other is ignored, its signature too')
  const early = arrangeParts([{ key: 'a', replaces: 'due', order: 95, paint }, { key: 'z', replaces: 'due', order: 3, paint }], TILE, PIECES)
  t.eq(keys(early, 'badge'), ['z', '[desc]', '[checks]'], 'which of two is taken goes by order first: the one with the lower order, though its key is later')

  const odd = arrangeParts([
    null,
    { key: 'no-paint', order: 1, zone: 'badge' },
    { key: 'no-zone', order: 1, paint },
    { key: 'other-zone', order: 1, zone: 'head', paint },
    { key: 'no-piece', replaces: 'title', zone: 'badge', paint },
    { key: 'proto', replaces: 'constructor', zone: 'badge', paint },
    { key: 'proto-zone', zone: 'toString', paint },
    { key: 7, order: NaN, zone: 'badge', paint },
  ], TILE, PIECES)
  t.eq([all(odd), odd.count], [{ cover: [], flag: ['[labels]'], badge: ['[due]', '[desc]', '[checks]', '7'], face: [] }, 1], 'what is no part is left out: nothing to paint with, a zone or a piece this surface does not have (a name that every object answers to is no zone and no piece); an order that is no number counts as none')

  const list = arrangeParts([
    { key: 'foot-b', order: 2, zone: 'foot', paint },
    { key: 'head-a', order: 9, zone: 'head', paint },
    { key: 'foot-a', order: 2, zone: 'foot', paint },
    { key: 'due', replaces: 'due', paint },
    { key: 'tile-only', zone: 'badge', paint },
  ], ['head', 'foot'])
  t.eq([all(list), list.count], [{ head: ['head-a'], foot: ['foot-a', 'foot-b'] }, 3], 'a list has the zones head and foot and no built-in pieces: nothing can be replaced there')
}

// ---- swimlanes: the lanes part for labels ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Garden')
  const list = addList(store, board, 'Seeds')
  const other = addList(store, board, 'Tools')
  let [a, b, c, d] = []
  store.tx('labels', (t) => {
    a = t.create('label', { name: 'Bug', color: 'red' })
    b = t.create('label', { name: '', color: 'blue' })
    c = t.create('label', { name: 'Docs', color: 'green' })
    d = t.create('label', { name: 'Later', color: 'gray' })
  })
  const noted = [] // what the part notes: [card, the titles of the labels it lost besides the one it was shown under]
  const part = labelLanes(store, { note: (id, titles) => void noted.push([id, titles]) })
  const [one, two, three] = addCards(store, list, ['one', 'two', 'three'])
  const set = (id, labels) => store.tx('set', (t) => t.update(id, { labels }))
  const labels = (id) => store.value(store.get(id), 'labels')
  /** Put a card into a lane in a transaction of its own. → [what put said, the labels after] */
  const said = (id, lane) => {
    let out
    store.tx('Move card', (t) => (out = part.put(t, id, lane)))
    return out
  }
  const put = (id, lane) => [said(id, lane), labels(id)]
  /** What was noted since the last call. */
  const notes = () => noted.splice(0)
  t.eq([a < b && b < c && c < d, part.key, part.title, typeof part.order, NO_LABEL], [true, 'label', 'Label', 'number', 'none'], 'the lanes part for labels has the key "label" and the title "Label"')
  t.eq(part.lanes(), [{ id: a, title: 'Bug', color: 'red' }, { id: b, title: 'Blue label', color: 'blue' }, { id: c, title: 'Docs', color: 'green' }, { id: d, title: 'Later', color: 'gray' }, { id: 'none', title: 'No label', color: null }], 'X9: one lane for each label, in the order of the labels, then "No label"; a label without a name is called by its colour')
  set(two, [c, a])
  set(three, [d])
  t.eq([part.of(store.get(one)), labels(two), part.of(store.get(two)), part.of(store.get(three))], ['none', [a, c], a, d], 'X9: a card without a label is in "No label"; a card with several labels is in the lane of its first, whatever order they were given in')

  // put(t, cardId, laneId): the label of the lane in place of the one the card was shown under
  fresh()
  t.eq([put(one, c), fresh(), notes()], [[true, [c]], ['local:Move card'], [[one, []]]], 'X9: put into a lane, a card without a label gets the label of the lane, inside the transaction it is handed as the first argument (docs/BOARD.md, the part `lanes`)')
  const version = store.version
  t.eq([put(one, c), store.version === version, fresh(), notes()], [[false, [c]], true, [], []], 'put into the lane it is in, nothing is written: put says so, the transaction is none, and nothing is noted')
  set(one, [a, b])
  t.eq([put(one, c), notes()], [[true, [c]], [[one, ['Blue label']]]], 'X9: from [first, second] into the third lane: it gets the third label in place of the first, and loses the second as well, which would show it in the second lane. That one nobody saw go: the part notes it, by the title its lane has')
  set(one, [a, c])
  t.eq([put(one, b), notes()], [[true, [b, c]], [[one, []]]], 'X9: from [first, third] into the second lane: the second in place of the first; the third, which stands after it, is kept (as little is changed as shows the card in its lane), and nothing but the label it was shown under came off')
  set(one, [b, c])
  t.eq([put(one, a), notes()], [[true, [a, c]], [[one, []]]], 'from [second, third] into the first lane: the first in place of the second, under which it was shown; the third is kept')
  set(one, [a, b])
  t.eq([put(one, b), part.of(store.get(one)), notes()], [[true, [b]], b, [[one, []]]], 'from [first, second] into the second lane: the first goes, and the card is shown where it was put; the second, which it keeps, is not noted')
  set(one, [a, b])
  t.eq([put(one, a), notes()], [[false, [a, b]], []], 'from [first, second] into the first lane, where it is: nothing changes')
  set(one, [a, c, d])
  t.eq([put(one, 'none'), part.of(store.get(one)), notes()], [[true, []], 'none', [[one, ['Docs', 'Later']]]], 'X9: put into "No label", a card with three labels loses them all: the two it was not shown under are noted, in their order')
  t.eq([put(one, 'none'), notes()], [[false, []], []], 'and a card without a label stays as it is there')
  set(one, [a, b, c])
  t.eq([put(one, d), notes()], [[true, [d]], [[one, ['Blue label', 'Docs']]]], 'from [first, second, third] into the fourth lane: all three go, two of them besides the one it was shown under')
  t.eq(typeof labelLanes(store).put, 'function', 'the part works without anybody to note for')
  {
    const quiet = labelLanes(store)
    set(one, [a, b])
    let out
    store.tx('Move card', (tx) => (out = quiet.put(tx, one, c)))
    t.eq([out, labels(one), notes()], [true, [c], []], 'and puts the card as it does with one')
  }

  // labels that were deleted: their ids stay in the set (undoing the deletion brings them back)
  set(one, [a, b, c])
  store.tx('Delete label', (t) => t.remove(a))
  t.eq([labels(one), part.of(store.get(one)), part.lanes().map((lane) => lane.id)], [[a, b, c], b, [b, c, d, 'none']], 'a deleted label makes no lane, and a card that had it is in the lane of its first label that is still there')
  notes()
  t.eq([put(one, d), notes()], [[true, [a, d]], [[one, ['Docs']]]], 'put into another lane, the card keeps the id of the deleted label and loses the ones before that lane; the deleted one is not what it was shown under, and is never noted')
  t.eq([put(one, 'none'), part.of(store.get(one)), notes()], [[true, [a]], 'none', [[one, []]]], 'in "No label" too: only the id of the deleted label is left')
  const still = store.version
  t.eq([said(one, a), said('nobody', b), said(list, b), said(one, 'no such lane'), labels(one), store.version === still], [false, false, false, false, [a], true], 'a lane that is gone, a card that is gone, a record that is no card, a lane nobody knows: put writes nothing and says so')
  t.eq(notes(), [], 'and notes nothing')
  store.undo()
  store.undo()
  store.undo()
  t.eq([labels(one), part.of(store.get(one))], [[a, b, c], a], 'the deletion undone, the label is back on the card and the card back in its lane')

  // new cards made in a lane: the label is theirs in the transaction that makes them
  fresh()
  const made = addCards(store, list, ['four', 'five'], { each: (tx, id) => void part.put(tx, id, c) })
  t.eq([made.map(labels), made.map((id) => part.of(store.get(id))), fresh()], [[[c], [c]], [c, c], ['local:Add 2 cards']], 'X9: cards added in a lane get its label in the transaction that makes them (addCards, each)')
  store.undo()
  t.eq([made.map((id) => store.get(id)), fresh()], [[null, null], ['undo:Add 2 cards']], 'and one Undo takes them back, label and all')

  // a move into a lane: moveCards with what lanePut gives
  const asked = []
  const hand = { of: (card) => part.of(card), put: (tx, id, lane) => (asked.push(id), part.put(tx, id, lane)) }
  set(one, [a])
  set(two, [b])
  set(three, [b])
  fresh()
  t.eq(lanePut(store, [two, three], b, hand), null, 'lanePut: when every card is in the lane already there is nothing to put, and the move is a plain move')
  const each = lanePut(store, [one, two, 'nobody'], b, hand)
  t.eq([typeof each, moveCards(store, [one, two], other, null, { each }), asked, labels(one), labels(two), store.value(store.get(one), 'list'), fresh()], ['function', [one, two], [one], [b], [b], other, ['local:Move 2 cards']], 'X9: moved into a lane together, the cards go to their list and the one that was in another lane is put into this one, all in one transaction ("Move 2 cards"); a card that is in the lane already is not asked about')
  store.undo()
  t.eq([labels(one), store.value(store.get(one), 'list'), store.value(store.get(two), 'list'), fresh()], [[a], list, list, ['undo:Move 2 cards']], 'X9: one Undo takes the move and the label back')
  t.eq([moveCards(store, [one], list, one, { each: lanePut(store, [one], c, hand) }), labels(one), store.children(list, 'card').map((card) => card.id), fresh()], [[one], [c], [one, two, three], ['local:Move card']], 'X9: a card that keeps its place and changes its lane only is one "Move card" as well')
}

// ---- swimlanes: what a part hands over, made fit to draw ----
{
  t.eq([cleanLanes(null), cleanLanes('lanes'), cleanLanes([]), cleanLanes([null, 7, 'x', {}, { id: null, title: 'no id' }, { id: {}, title: 'no id' }])], [null, null, null, null], 'cleanLanes: nothing, something that is no list, and a list without one lane that has an id give no lanes')
  t.eq(cleanLanes([{ id: 'a', title: 'First', color: 'red' }, { id: 7, title: 'Seven' }, { id: 'a', title: 'Again' }, { id: 'b', title: '  ', color: 5 }, { id: '7', title: 'Seven again' }, { id: 'c' }]), [{ id: 'a', title: 'First', color: 'red' }, { id: '7', title: 'Seven', color: null }, { id: 'b', title: 'Untitled', color: null }, { id: 'c', title: 'Untitled', color: null }], 'cleanLanes: ids become text and the first of two that are the same wins; a lane without a title is "Untitled"; a colour that is no text is none')
}

// ---- swimlanes: where a move across rows lands ----
{
  // what a list shows, in order: three cards of lane x and two of lane y between them
  const shown = [{ id: '1', lane: 'x' }, { id: '2', lane: 'y' }, { id: '3', lane: 'x' }, { id: '4', lane: 'y' }, { id: '5', lane: 'x' }]
  t.eq([laneDrop(shown, ['9'], '3', '1', null), laneDrop(shown, ['1'], '3', null, '1')], ['3', '3'], 'laneDrop: a gap in front of a card of the cell: the cards go in front of that card')
  t.eq([laneDrop(shown, ['9'], null, '5', null), laneDrop(shown, ['9'], null, '3', null), laneDrop(shown, ['9'], null, '4', null)], [null, '4', '5'], 'X9: at the end of a cell the cards go right behind its last card: to the end of the list, or in front of whatever card of another lane follows there')
  t.eq([laneDrop(shown, ['4', '9'], null, '3', null), laneDrop(shown, ['3'], '3', '1', '3'), laneDrop(shown, ['1', '3'], '3', '1', '3')], ['5', '2', '3'], 'the cards that travel never count: the place is taken from the cards that stay')
  t.eq([laneDrop(shown, ['2'], null, null, '2'), laneDrop(shown, ['2', '9'], null, null, '2'), laneDrop(shown, ['9'], null, null, null)], ['2', '2', null], 'X9: in a cell that shows no card a card of this list keeps its place (its own id: the others gather there), and a card from another list goes to the end')

  const open = ['x', 'y', 'z']
  t.eq([laneStep(shown, open, '3', -1), laneStep(shown, open, '3', 1), laneStep(shown, open, '1', 1)], [{ lane: 'x', before: '1' }, { lane: 'x', before: null }, { lane: 'x', before: '4' }], 'laneStep: inside its lane a card changes places with its neighbour there, past the cards of other lanes that lie between them in the list')
  t.eq([laneStep(shown, open, '5', 1), laneStep(shown, open, '2', -1), laneStep(shown, open, '4', 1)], [{ lane: 'y', before: '2' }, { lane: 'x', before: null }, { lane: 'z', before: '4' }], 'X9: at the edge of its lane it goes on into the next: down, in front of the first card there; up, behind the last; into a lane that shows no card here it keeps its place in the list')
  t.eq([laneStep(shown, open, '1', -1), laneStep(shown, ['x', 'y'], '4', 1), laneStep(shown, open, '8', 1)], [null, null, null], 'at the edge of the board, and for a card the list does not show, there is nowhere to go')
  t.eq([laneStep(shown, ['x', 'z'], '5', 1), laneStep(shown, ['y', 'z'], '2', -1), laneStep(shown, ['y'], '1', 1)], [{ lane: 'z', before: '5' }, null, null], 'X9: folded lanes are passed over; a card in a folded lane has no neighbours to go to')

  const to = [{ id: 'a', lane: 'x' }, { id: 'b', lane: 'y' }, { id: 'c', lane: 'x' }, { id: 'd', lane: 'w' }]
  t.eq([laneSide(shown, to, '1'), laneSide(shown, to, '3'), laneSide(shown, to, '5'), laneSide(shown, to, '2'), laneSide(shown, to, '4')], ['a', 'c', 'd', 'b', 'c'], 'X9: laneSide: into the next list a card keeps its lane and its place in it: the first goes in front of the first there, one past the last goes right behind the last')
  t.eq([laneSide(shown, [{ id: 'd', lane: 'w' }], '1'), laneSide(shown, [], '1'), laneSide(shown, to, '8')], [null, null, undefined], 'a lane that shows no card in that list takes it at the end of the list; a card the list does not show is not moved')
}

t.done()
