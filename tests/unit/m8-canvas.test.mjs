// M8, the canvas (docs/BOARD.md, second round): src/app/board/actions-canvas.js against a real store in Node, and
// the two things of the shared model the canvas leans on when a filter is in force: what a drop between two cards
// that are in view does to the cards that are not, and what the count of a list is made of.
// Rule 3: one user action is one labelled transaction; an action that changes nothing makes none.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { setListCollapsed } from '../../src/app/board/actions-canvas.js'
import { addCards, addList, createBoard, moveCard } from '../../src/app/board/actions.js'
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

t.done()
