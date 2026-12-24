// M8, the board interface (docs/BOARD.md, "Fourth round"): the rules of src/app/board/actions.js that several
// modules share, against a real store in Node. `markDone` is the one place a card becomes done or not done;
// `placeCard` the one place a card enters or leaves a list; `setCardsDone` and `moveCards` are the same for several
// cards in one transaction. The single-card actions are built on them and behave as they did (m8-actions).
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, addList, createBoard, markDone, moveCard, moveCards, placeCard, placeOf, setCardDone, setCardsDone } from '../../src/app/board/actions.js'
import { cardDrop, cardsOf, listsOf } from '../../src/app/board/model.js'

const t = suite('m8-many')

function open() {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8mn' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  const board = createBoard(store, 'Sprint', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  const [a, b, c, d, e] = addCards(store, todo, ['A', 'B', 'C', 'D', 'E'])
  const [f, g] = addCards(store, doing, ['F', 'G'])
  log.splice(0)
  return { store, log, fresh: () => log.splice(0), now, board, todo, doing, done, a, b, c, d, e, f, g }
}
const titles = (store, listId, filter) => cardsOf(store, listId, filter || null, 0).map((card) => card.title).join('')
const isDone = (store, ...ids) => ids.map((id) => (store.value(store.get(id), 'done') === true ? 'y' : 'n')).join('')

// ---- placeOf ----
{
  const { store, todo, a, c, d, e } = open()
  t.eq([placeOf(store, a), placeOf(store, e), placeOf(store, 'c_nope')], [{ list: todo, before: store.get(a) && cardsOf(store, todo, null, 0)[1].id }, { list: todo, before: null }, null], 'placeOf: the list and the next card on the canvas; null as the neighbour of the last card; null for a card that is gone')
  t.eq(placeOf(store, c, new Set([d])), { list: todo, before: e }, 'placeOf: a card that is skipped is no neighbour (it is being moved too)')
  t.eq(placeOf(store, c, new Set([d, e])), { list: todo, before: null }, 'placeOf: with every later card skipped it is the last')
  store.tx('Archive card', (tx) => tx.update(d, { archived: true }))
  t.eq(placeOf(store, c), { list: todo, before: e }, 'placeOf: an archived card is no neighbour')
  t.eq(placeOf(store, d), { list: todo, before: null }, 'placeOf: an archived card itself has no place among the cards on the canvas')
}

// ---- markDone, setCardDone, setCardsDone ----
{
  const { store, fresh, a, b, c } = open()
  const seen = []
  store.tx('By hand', (tx) => {
    seen.push(markDone(tx, store, a, true), markDone(tx, store, a, true), markDone(tx, store, b, false))
  })
  t.eq([seen, isDone(store, a, b), typeof store.get(a).doneAt], [[true, false, false], 'yn', 'string'], 'markDone: marks inside the caller\u2019s transaction, with doneAt; says false when the card already is as asked')
  t.eq(fresh(), ['local:By hand'], 'markDone makes no transaction of its own')
  store.undo()
  fresh()

  t.eq([setCardDone(store, a, true), setCardDone(store, a, true), isDone(store, a)], [true, false, 'y'], 'setCardDone as before: once true, then nothing to do')
  t.eq([setCardsDone(store, [a, b, c, b, 'c_nope'], true), isDone(store, a, b, c)], [[b, c], 'yyy'], 'setCardsDone: the cards that were not done become done; one that is, one named twice and one that is gone are passed over')
  t.eq(fresh(), ['local:Mark card done', 'local:Mark 2 cards done'], 'one transaction for all of them, labelled with their number')
  store.undo()
  t.eq(isDone(store, a, b, c), 'ynn', 'and one undo takes all of them back')
  store.redo()
  fresh()
  t.eq([setCardsDone(store, [a, b, c], true), fresh()], [[], []], 'setCardsDone with nothing to do makes no transaction')
  t.eq([setCardsDone(store, [c], false), fresh()], [[c], ['local:Mark card not done']], 'one card left to change: the label of the single action')
  t.eq([setCardsDone(store, [a, b, c], false), fresh(), isDone(store, a, b, c), store.get(a).doneAt], [[a, b], ['local:Mark 2 cards not done'], 'nnn', null], 'and not done again, doneAt cleared')
}

// ---- placeCard ----
{
  const { store, fresh, now, todo, done, a, b } = open()
  store.tx('By hand', (tx) => placeCard(tx, store, a, cardDrop(store, a, done, null, null, 0), { now }))
  t.eq([titles(store, todo), titles(store, done), isDone(store, a), fresh()], ['BCDE', 'A', 'y', ['local:By hand']], 'placeCard: into a list that completes its cards, done on the way in, inside the caller\u2019s transaction')
  store.tx('By hand', (tx) => placeCard(tx, store, a, cardDrop(store, a, todo, b, null, 0), { now }))
  t.eq([titles(store, todo), isDone(store, a)], ['ABCDE', 'n'], 'placeCard: out of it again, in front of a card, not done on the way out')
}

// ---- moveCards ----
{
  const { store, fresh, todo, doing, done, a, b, c, d, e, f, g } = open()
  t.eq([moveCards(store, [b, d], doing, g), titles(store, todo), titles(store, doing), fresh()], [[b, d], 'ACE', 'FBDG', ['local:Move 2 cards']], 'moveCards: two cards land together, in the order given, in front of a card of another list: one transaction, "Move 2 cards"')
  store.undo()
  t.eq([titles(store, todo), titles(store, doing)], ['ABCDE', 'FG'], 'one undo puts both back where they were')
  store.redo()
  fresh()
  t.eq([moveCards(store, [d, b], doing, null), titles(store, doing)], [[d, b], 'FGDB'], 'to the end, in the order given (not in the order they had)')
  t.eq([moveCards(store, [d, b], doing, null), moveCards(store, [d, b], doing, d), fresh()], [[], [], ['local:Move 2 cards']], 'dropped where they already lie, also when the place is named by one of them: no transaction')
  t.eq([moveCards(store, [g, b], doing, g), titles(store, doing)], [[g, b], 'FGBD'], 'a place named by one of the cards means: in front of the next card that is not one of them')
  fresh()
  t.eq([moveCards(store, [a], doing, f), titles(store, doing), fresh()], [[a], 'AFGBD', ['local:Move card']], 'one card: the label of the single action')
  t.eq([moveCards(store, [a, a, 'c_nope'], todo, c), titles(store, todo), titles(store, doing)], [[a], 'ACE', 'FGBD'], 'a card named twice counts once, one that is gone is passed over')
  t.eq([moveCards(store, [], doing, null), moveCards(store, [a], 'l_nope', null), moveCards(store, ['c_nope'], doing, null)], [[], [], []], 'no cards, no list, or only cards that are gone: nothing')
  fresh()

  t.eq([moveCards(store, [a, f, c], done, null), titles(store, done), isDone(store, a, f, c, e)], [[a, f, c], 'AFC', 'yyyn'], 'into a list that completes its cards: every one of them is done on the way in')
  t.eq([moveCards(store, [f, e], doing, null), isDone(store, f, e), titles(store, doing)], [[f, e], 'nn', 'GBDFE'], 'and out of it: the done card is not done on the way out, the other one stays as it was')
  t.eq(fresh(), ['local:Move 3 cards', 'local:Move 2 cards'], 'each of them one transaction')

  const seen = []
  t.eq([moveCards(store, [g, d], doing, g, { each: (tx, id) => seen.push([typeof tx.update, id]) }), seen, fresh()], [[g, d], [['function', g], ['function', d]], ['local:Move 2 cards']], 'each(t, id) is called for every card inside the transaction, which is then made even when no card changes its place')
}

// ---- moveCards and repeating cards ----
{
  const { store, fresh, now, todo, done, a, b, c, d, e } = open()
  const daily = { unit: 'day', every: 1 }
  const rule = (id) => store.value(store.get(id), 'recur')
  store.tx('Set up', (tx) => {
    for (const id of [a, b, e]) tx.update(id, { due: '2026-12-24', recur: daily })
    tx.update(c, { archived: true })
    tx.update(d, { template: true })
  })
  fresh()
  const picked = new Set([a, b])
  t.eq([placeOf(store, a, picked), placeOf(store, b, picked)], [{ list: todo, before: d }, { list: todo, before: d }], 'two repeating neighbours, an archived card and a template behind them: each lay in front of the template (the other one is moved too, the archived card is no neighbour)')
  // Given the later one first: when the first is moved, the card that followed it in the list (the second) is no
  // neighbour to come back to, as it is moved too. A place found without the cards that are moved (`placeOf` with
  // the third argument) is what puts both next cards in front of the template.
  t.eq([moveCards(store, [b, a], done, null, { now }), fresh(), titles(store, done), isDone(store, a, b)], [[b, a], ['local:Move 2 cards'], 'BA', 'yy'], 'moved together, the later one named first, into the list that completes its cards: both done, in the order given, one transaction')
  const left = cardsOf(store, todo, null, 0)
  t.eq([left.map((card) => card.title).join(''), left.slice(0, 2).some((card) => card.id === a || card.id === b), left.slice(0, 2).map((card) => store.value(card, 'done') === true), left.slice(0, 2).map((card) => store.value(card, 'recur')), [rule(a), rule(b)]], ['BADE', false, [false, false], [daily, daily], [null, null]], 'each left its next card where it lay, in the order given and in front of the template (none at the end of the list, behind it): new cards, not done, that carry the rule on; the done ones repeat no more')
  store.undo()
  t.eq([titles(store, todo), titles(store, done), store.list('card').length, [rule(a), rule(b)]], ['ABDE', '', 7, [daily, daily]], 'one undo takes the move and both next cards back (the seven cards of the two lists, as before)')
  fresh()
  t.eq([moveCards(store, [e, a], done, null, { now }), titles(store, done), titles(store, todo), fresh()], [[e, a], 'EA', 'ABDE', ['local:Move 2 cards']], 'two that were not neighbours, the last card of the list among them: the next card of each is where its own card lay, at the front and at the end')
}

// ---- moveCards and what is in view ----
{
  const { store, todo, doing, a, b, c, d, e, f } = open()
  store.tx('Archive card', (tx) => tx.update(c, { archived: true }))
  t.eq([moveCards(store, [f], todo, d), titles(store, todo)], [[f], 'ABFDE'], 'the place is judged on the cards on the canvas')
  t.eq([moveCards(store, [f], todo, c), titles(store, todo)], [[f], 'ABDEF'], 'a place named by a card that is not on the canvas means the end')
  const onlyE = { text: 'e' }
  t.eq(titles(store, todo, onlyE), 'E', 'a filter on the text "e" leaves one card of the list in view')
  t.eq([moveCards(store, [a, b], todo, e, { filter: onlyE }), titles(store, todo)], [[a, b], 'DABEF'], 'with a filter the place is judged on the cards in view: in front of the one card that is seen')
  void [doing]
}

// ---- addCards and each ----
{
  const { store, fresh, todo } = open()
  const made = addCards(store, todo, ['X', 'Y'], { each: (tx, id) => tx.update(id, { desc: 'put by a lane' }) })
  t.eq([made.map((id) => store.get(id).desc), fresh()], [['put by a lane', 'put by a lane'], ['local:Add 2 cards']], 'addCards: each(t, id) is called for every card inside the transaction that makes it')
  store.undo()
  t.eq(titles(store, todo), 'ABCDE', 'and one undo takes the cards back, with what each did')
}

// ---- the single-card actions still make what they made ----
{
  const { store, fresh, todo, done, a, b } = open()
  t.eq([moveCard(store, a, done, null), moveCard(store, a, done, null), isDone(store, a), fresh()], [true, false, 'y', ['local:Move card']], 'moveCard as before: one transaction, done by the list\u2019s rule, and nothing for a drop where the card lies')
  t.eq([moveCard(store, a, todo, b), isDone(store, a), titles(store, todo)], [true, 'n', 'ABCDE'], 'and back')
}

t.done()
