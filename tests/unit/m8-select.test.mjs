// M8, the board interface (docs/BOARD.md, "Fourth round", box X10): src/app/board/actions-select.js against a real
// store in Node. What the selection can hold (the cards in view, in board order; a range of them), how several
// cards stand (labels and members all, some or none of them have; done; due), and the actions of the bar that are
// not in actions.js: a label, a member, a due date for all of them, each ONE labelled transaction that one undo
// takes back, none when there is nothing to do, and nothing thrown for a record that has gone. Moving and marking
// done are `moveCards` and `setCardsDone` of actions.js (tests/unit/m8-many.test.mjs); the last block here holds
// what the bar relies on when it calls them with a selection.
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, addList, createBoard, moveCards, setCardsDone } from '../../src/app/board/actions.js'
import { datesPatch, setDates } from '../../src/app/board/actions-dates.js'
import { cardsInView, cardsWord, clip, dueFrom, dueOf, duePlan, everyDone, rangeOf, rowsOf, setCardsDue, setCardsLabel, setCardsMember, sharesOf } from '../../src/app/board/actions-select.js'
import { cardsOf, listsOf } from '../../src/app/board/model.js'

const t = suite('m8-select')

function open() {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8sl' }), now, rand })
  const log = []
  // (beside each card that changes lists stands the record of its move: not counted)
  store.subscribe((event) => log.push(event.origin + ':' + event.label + ':' + event.changes.filter((change) => change.type !== 'move').length))
  const board = createBoard(store, 'Sprint', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  const [a, b, c, d, e] = addCards(store, todo, ['A', 'B', 'C', 'D', 'E'])
  const [f, g] = addCards(store, doing, ['F', 'G'])
  const other = createBoard(store, 'Other')
  const far = addList(store, other, 'Far')
  const [z] = addCards(store, far, ['Z'])
  const made = store.tx('Fixture', (tx) => ({
    bug: tx.create('label', { name: 'bug', color: 'red' }),
    ui: tx.create('label', { name: 'ui', color: 'blue' }),
    ann: tx.create('member', { name: 'Ann', color: 'green' }),
    bo: tx.create('member', { name: 'Bo', color: 'red' }),
  }))
  log.splice(0)
  return { store, log, fresh: () => log.splice(0), now, board, other, far, todo, doing, done, a, b, c, d, e, f, g, z, ...made }
}
const titles = (store, listId) => cardsOf(store, listId, null, 0).map((card) => card.title).join('')
const field = (store, name, ...ids) => ids.map((id) => store.value(store.get(id), name))
// (a set is kept in the order of its ids, whatever order it was written in)
const sets = (...lists) => lists.map((list) => list.slice().sort())
const setsOf = (store, name, ...ids) => sets(...field(store, name, ...ids))
const names = (cards) => cards.map((card) => card.title).join('')

// ---- the cards in view, in board order ----
{
  const { store, board, other, todo, doing, a, c, d, f, g, z, bug } = open()
  t.eq(names(cardsInView(store, board)), 'ABCDEFG', 'X10: cardsInView: the cards of the board, lists left to right, cards top to bottom')
  t.eq([names(cardsInView(store, other)), names(cardsInView(store, 'b_nope'))], ['Z', ''], 'cardsInView: of that board only; nothing for a board that is not there')
  t.eq(names(cardsInView(store, board, { only: new Set([g, a, d, z, 'c_nope']) })), 'ADG', 'X10: cardsInView with `only`: those of them that are in view, in board order, whatever order they were named in; a card of another board and one that is gone are not among them')
  t.eq(names(cardsInView(store, board, { only: new Set() })), '', 'cardsInView: nothing for an empty `only`')
  store.tx('Archive card', (tx) => tx.update(c, { archived: true }))
  t.eq(names(cardsInView(store, board)), 'ABDEFG', 'X10: cardsInView: an archived card is not in view')
  store.tx('Collapse list', (tx) => tx.update(doing, { collapsed: true }))
  t.eq(names(cardsInView(store, board)), 'ABDE', 'X10: cardsInView: the cards of a collapsed list are not in view')
  store.tx('Expand list', (tx) => tx.update(doing, { collapsed: false }))
  store.tx('Label', (tx) => {
    tx.update(a, { labels: [bug] })
    tx.update(f, { labels: [bug] })
  })
  t.eq(names(cardsInView(store, board, { filter: { labels: [bug] } })), 'AF', 'X10: cardsInView: a card the filter hides is not in view')
  t.eq(names(cardsInView(store, board, { filter: { labels: [bug] }, kept: (id) => id === d })), 'ADF', 'cardsInView: but one the canvas keeps in view (typed while the filter was on) is')
  t.eq(names(cardsInView(store, board, { filter: { text: 'e' } })), 'E', 'cardsInView: the text of the filter counts too')
  store.tx('Archive list', (tx) => tx.update(todo, { archived: true }))
  t.eq(names(cardsInView(store, board)), 'FG', 'cardsInView: nor are the cards of an archived list')
  store.tx('Delete card', (tx) => tx.remove(g))
  t.eq(names(cardsInView(store, board, { only: new Set([f, g]) })), 'F', 'cardsInView: a deleted card is not in view')
}

// ---- the cards in view on a board that is drawn in swimlanes ----
{
  const { store, board, todo, a, b, c, d, e, f, g, bug, ui } = open()
  store.tx('Label', (tx) => {
    tx.update(b, { labels: [ui] })
    tx.update(d, { labels: [bug] })
    tx.update(e, { labels: [ui, bug] })
    tx.update(g, { labels: [bug] })
  })
  // lanes as the canvas tells them (lists.js, `lanes()`): by the first label of a card, then the cards with none
  const asked = []
  const shut = new Set()
  const lanes = {
    ids: [bug, ui, 'none'],
    folded: (id) => shut.has(id),
    of(card) {
      asked.push(card.title)
      const mine = [bug, ui].filter((id) => (store.value(card, 'labels') || []).includes(id))
      return mine.length ? mine[0] : 'none'
    },
  }
  t.eq(names(cardsInView(store, board, { lanes })), 'DEBACGF', 'X10: cardsInView in swimlanes: a list shows its cards lane by lane, so that is their order (the cards of a lane as they lie in the list)')
  t.eq(asked.join(''), 'ABCDEFG', 'the lanes are asked once for every card that is looked at')
  t.eq(names(cardsInView(store, board, { lanes, only: new Set([a, e, g, b]) })), 'EBAG', 'X10: with `only` the same order')
  t.eq(rangeOf(cardsInView(store, board, { lanes }).map((card) => card.id), d, b), [d, e, b], 'X10: so a range from one card to another holds what lies between them on the page, not what lies between them in the list')
  shut.add('none')
  t.eq([names(cardsInView(store, board, { lanes })), names(cardsInView(store, board, { lanes, only: new Set([a, c, d, f]) }))], ['DEBG', 'D'], 'X10: cardsInView in swimlanes: the cards of a folded lane have no tile, and are not in view')
  shut.add(bug)
  shut.add(ui)
  t.eq(names(cardsInView(store, board, { lanes })), '', 'with every lane folded no card is in view')
  shut.clear()
  t.eq(names(cardsInView(store, board, { lanes, filter: { labels: [bug] } })), 'DEG', 'the filter counts in swimlanes as it does without')
  store.tx('Collapse list', (tx) => tx.update(todo, { collapsed: true }))
  t.eq(names(cardsInView(store, board, { lanes })), 'GF', 'and so does a collapsed list')
  store.tx('Expand list', (tx) => tx.update(todo, { collapsed: false }))
  const odd = { ids: ['x', 'rest'], folded: () => false, of: (card) => (card.title === 'C' ? 'x' : card.title === 'A' ? 'nowhere' : card.title === 'B' ? undefined : 'rest') }
  t.eq(names(cardsInView(store, board, { lanes: odd })), 'CABDEFG', 'a card whose lane is none of the lanes counts as one of the last lane')
  t.eq([names(cardsInView(store, board, { lanes: null })), names(cardsInView(store, board, { lanes: { ids: [], folded: () => true, of: () => 'x' } }))], ['ABCDEFG', 'ABCDEFG'], 'without swimlanes (none, or a grouping that gives no lane) the order is that of the lists')
}

// ---- a range ----
{
  const order = ['a', 'b', 'c', 'd', 'e']
  t.eq([rangeOf(order, 'b', 'd'), rangeOf(order, 'd', 'b'), rangeOf(order, 'c', 'c')], [['b', 'c', 'd'], ['b', 'c', 'd'], ['c']], 'X10: rangeOf: from one card to the other, both included, in board order whichever comes first')
  t.eq([rangeOf(order, null, 'd'), rangeOf(order, 'gone', 'd'), rangeOf(order, 'b', 'gone'), rangeOf([], 'a', 'b')], [['d'], ['d'], [], []], 'rangeOf: with no card to start from, the card alone; nothing when the card is not in view')
}

// ---- how the cards stand ----
{
  const { store, fresh, a, b, c, bug, ui, ann } = open()
  store.tx('Fixture', (tx) => {
    tx.update(a, { labels: [bug, ui], assignees: [ann], due: '2027-01-05', done: true })
    tx.update(b, { labels: [bug], due: '2027-01-05' })
  })
  const shares = sharesOf(store, [a, b, c, a, 'c_nope'], 'labels')
  t.eq([shares.total, shares.counts.get(bug), shares.counts.get(ui), shares.counts.get('l_nope')], [3, 2, 1, undefined], 'sharesOf: how many of the cards hold each label; a card named twice counts once, one that is gone not at all')
  t.eq([sharesOf(store, [a, b], 'labels').counts.get(bug), sharesOf(store, [a, b], 'assignees').counts.get(ann), sharesOf(store, [], 'labels').total], [2, 1, 0], 'sharesOf: all of them, some of them; nothing for no cards')
  t.eq([everyDone(store, [a]), everyDone(store, [a, b]), everyDone(store, []), everyDone(store, ['c_nope']), everyDone(store, [a, 'c_nope'])], [true, false, false, false, true], 'everyDone: only when each card that is there is done')
  t.eq([dueOf(store, [a, b]), dueOf(store, [a, c]), dueOf(store, [c]), dueOf(store, [])], [{ any: true, same: '2027-01-05' }, { any: true, same: null }, { any: false, same: null }, { any: false, same: null }], 'dueOf: the date all of them share, and whether one of them has a date')
  t.eq([cardsWord(1), cardsWord(3)], ['card', '3 cards'], 'cardsWord')
  // a due value that names no day of the calendar or no minute of a day (it can come from a file) is no date
  store.tx('Fixture', (tx) => {
    tx.update(a, { due: '2027-02-31' })
    tx.update(b, { due: '2027-01-05T25:00' })
  })
  t.eq([field(store, 'due', a, b), dueOf(store, [a]), dueOf(store, [b]), dueOf(store, [a, b, c])], [['2027-02-31', '2027-01-05T25:00'], { any: false, same: null }, { any: false, same: null }, { any: false, same: null }], 'X10: dueOf: the 31st of February and 25 o\u2019clock are kept as they came and are no date: none of the cards has one')
  store.tx('Fixture', (tx) => tx.update(c, { due: '2027-01-05T23:59' }))
  t.eq([dueOf(store, [a, c]), dueOf(store, [c]), dueOf(store, [a, b])], [{ any: true, same: null }, { any: true, same: '2027-01-05T23:59' }, { any: false, same: null }], 'dueOf: a card with a real date beside one without: one of them has a date, and they share none')
  // removing takes the date from the card that has one and leaves what is no date as it came; setting goes over it
  fresh()
  t.eq([duePlan(store, [a, b, c], null).todo.map((pair) => pair[0]), duePlan(store, [a, b], null), setCardsDue(store, [a, b], null), fresh()], [[c], { todo: [], late: [] }, [], []], 'X10: duePlan, setCardsDue null: a card whose due value is no date has none to remove: nothing is planned for it and no transaction is made')
  t.eq([setCardsDue(store, [a, b, c], null), fresh(), field(store, 'due', a, b, c)], [[c], ['local:Remove due date:1'], ['2027-02-31', '2027-01-05T25:00', null]], 'X10: setCardsDue null among them: the card with a real date loses it, in a step named after one card; the two values that are no date stay as they came')
  t.eq([setCardsDue(store, [a, b, c], '2027-03-01'), fresh(), field(store, 'due', a, b, c)], [[a, b, c], ['local:Set due date of 3 cards:3'], ['2027-03-01', '2027-03-01', '2027-03-01']], 'X10: setCardsDue with a date: it goes over what was no date, as onto a card without one')
}

// ---- a due value ----
{
  t.eq([dueFrom('2027-01-05', ''), dueFrom('2027-01-05', '09:30'), dueFrom('2027-01-05', '09:30:15'), dueFrom('2028-02-29', '')], ['2027-01-05', '2027-01-05T09:30', '2027-01-05T09:30', '2028-02-29'], 'dueFrom: a day, or a day and a minute of it; seconds are dropped')
  t.eq([dueFrom('', ''), dueFrom('', '09:30'), dueFrom('2027-02-30', ''), dueFrom('2027-13-01', ''), dueFrom('2027-01-05', '24:00'), dueFrom('27-1-5', ''), dueFrom(null, null), dueFrom('2027-02-29', '')], [null, null, null, null, null, null, null, null], 'dueFrom: null for no day, a day there is not, a time there is not')
}

// ---- a label for all of them ----
{
  const { store, fresh, a, b, c, z, bug, ui } = open()
  store.tx('Fixture', (tx) => tx.update(a, { labels: [ui] }))
  fresh()
  t.eq([setCardsLabel(store, [a, b, c], bug, true), fresh()], [[a, b, c], ['local:Label 3 cards:3']], 'X10: setCardsLabel: every card gets the label in ONE transaction, labelled with their number')
  t.eq(setsOf(store, 'labels', a, b, c), sets([ui, bug], [bug], [bug]), 'the label is added to what each card had')
  t.eq([setCardsLabel(store, [a, b, c], bug, true), fresh()], [[], []], 'X10: setCardsLabel with nothing to do makes no transaction')
  store.undo()
  t.eq([field(store, 'labels', a, b, c), fresh()], [[[ui], [], []], ['undo:Label 3 cards:3']], 'X10: one undo takes the label off all of them again')
  store.redo()
  fresh()
  t.eq([setCardsLabel(store, [a, b], ui, true), fresh(), setsOf(store, 'labels', a, b)], [[b], ['local:Add label:1'], sets([ui, bug], [bug, ui])], 'only the cards without it are written; one card left to change: the label of the single action')
  t.eq([setCardsLabel(store, [a, b, c, b, 'c_nope', z], bug, false), fresh()], [[a, b, c], ['local:Unlabel 3 cards:3']], 'X10: setCardsLabel off: taken from all that have it, in one transaction; a card named twice, one that is gone and one without the label are passed over')
  t.eq(field(store, 'labels', a, b, c), [[ui], [ui], []], 'and the other labels stay')
  store.undo()
  t.eq(setsOf(store, 'labels', a, b, c), sets([ui, bug], [bug, ui], [bug]), 'one undo puts it back on all of them')
  fresh()
  t.eq([setCardsLabel(store, [c], bug, false), fresh()], [[c], ['local:Remove label:1']], 'one card: "Remove label"')
  t.eq([setCardsLabel(store, [a, b], 'l_nope', true), setCardsLabel(store, [a, b], null, true), setCardsLabel(store, [], bug, true), setCardsLabel(store, ['c_nope'], bug, true), fresh()], [[], [], [], [], []], 'nothing thrown and no transaction for a label that is gone, no cards, a card that is gone')

  // a deleted label stays on the cards (one undo of the delete brings it back everywhere): a write keeps it
  store.tx('Delete label', (tx) => tx.remove(bug))
  fresh()
  t.eq(setsOf(store, 'labels', a, b), sets([ui, bug], [bug, ui]), '(the id of a deleted label stays in the raw set of its cards)')
  t.eq([setCardsLabel(store, [a, b], ui, false), field(store, 'labels', a, b)], [[a, b], [[bug], [bug]]], 'a write to the labels keeps the id of a deleted label, so undoing the delete brings it back on every card')
  t.eq([setCardsLabel(store, [a, b], bug, true), setCardsLabel(store, [a, b], bug, false).length], [[], 2], 'a deleted label cannot be added; it can be taken off')
}

// ---- a member for all of them ----
{
  const { store, fresh, a, b, c, ann, bo } = open()
  store.tx('Fixture', (tx) => tx.update(a, { assignees: [bo] }))
  fresh()
  t.eq([setCardsMember(store, [a, b, c], ann, true), fresh(), setsOf(store, 'assignees', a, b, c)], [[a, b, c], ['local:Assign 3 cards:3'], sets([bo, ann], [ann], [ann])], 'X10: setCardsMember: every card gets the member in ONE transaction, next to whom it had')
  t.eq([setCardsMember(store, [a, b, c], ann, true), fresh()], [[], []], 'X10: setCardsMember with nothing to do makes no transaction')
  store.undo()
  t.eq(field(store, 'assignees', a, b, c), [[bo], [], []], 'X10: one undo takes the member off all of them')
  store.redo()
  fresh()
  t.eq([setCardsMember(store, [a, b, c, 'c_nope'], ann, false), fresh(), field(store, 'assignees', a, b, c)], [[a, b, c], ['local:Unassign 3 cards:3'], [[bo], [], []]], 'X10: setCardsMember off: taken from all of them in one transaction')
  t.eq([setCardsMember(store, [a, b], bo, true), fresh()], [[b], ['local:Assign card:1']], 'one card left to change: "Assign card"')
  t.eq([setCardsMember(store, [b], bo, false), fresh()], [[b], ['local:Unassign card:1']], 'and "Unassign card"')
  t.eq([setCardsMember(store, [a, b], 'u_nope', true), setCardsMember(store, [a, b], a, true), setCardsMember(store, ['c_nope'], ann, true), fresh()], [[], [], [], []], 'nothing thrown and no transaction for a member that is gone, a record that is no member, a card that is gone')
}

// ---- a due date for all of them ----
{
  const { store, fresh, a, b, c } = open()
  store.tx('Fixture', (tx) => {
    tx.update(a, { due: '2027-01-05', start: '2027-01-02', recur: { every: 1, unit: 'week' } })
    tx.update(b, { start: '2027-01-03' })
  })
  fresh()
  t.eq([setCardsDue(store, [a, b, c], '2027-02-01T09:30'), fresh(), field(store, 'due', a, b, c)], [[a, b, c], ['local:Set due date of 3 cards:3'], ['2027-02-01T09:30', '2027-02-01T09:30', '2027-02-01T09:30']], 'X10: setCardsDue: a day and a time for all of them in ONE transaction')
  t.eq([field(store, 'start', a, b, c), store.value(store.get(a), 'recur')], [['2027-01-02', '2027-01-03', null], { every: 1, unit: 'week' }], 'X10: a later due date leaves the start dates, and the repeat rule of a card that has one, as they are')
  t.eq([setCardsDue(store, [a, b, c], '2027-02-01T09:30'), fresh()], [[], []], 'X10: setCardsDue with nothing to do makes no transaction')
  store.undo()
  t.eq(field(store, 'due', a, b, c), ['2027-01-05', null, null], 'X10: one undo gives each card the date it had')
  store.redo()
  fresh()
  t.eq([setCardsDue(store, [a, b], '2027-02-01'), fresh(), field(store, 'due', a, b, c)], [[a, b], ['local:Set due date of 2 cards:2'], ['2027-02-01', '2027-02-01', '2027-02-01T09:30']], 'a day without a time')
  t.eq([setCardsDue(store, [a, b, c], '2027-02-01'), fresh()], [[c], ['local:Set due date:1']], 'only the cards with another date are written; one card: "Set due date"')
  t.eq([setCardsDue(store, [a, b, c, 'c_nope', a], null), fresh(), field(store, 'due', a, b, c)], [[a, b, c], ['local:Remove due date of 3 cards:3'], [null, null, null]], 'X10: setCardsDue null: no date for any of them, one transaction')
  t.eq([setCardsDue(store, [a, b, c], null), fresh()], [[], []], 'removing what is not there makes no transaction')
  t.eq(field(store, 'start', a, b), ['2027-01-02', '2027-01-03'], 'and the start dates are still there')
  store.tx('Fixture', (tx) => tx.update(c, { due: '2027-03-03' }))
  fresh()
  t.eq([setCardsDue(store, [c], null), fresh()], [[c], ['local:Remove due date:1']], 'one card: "Remove due date"')
  t.eq([setCardsDue(store, [a], '2027-02-30'), setCardsDue(store, [a], 'soon'), setCardsDue(store, [a], '2027-02-01T25:00'), setCardsDue(store, [a], undefined), setCardsDue(store, [a], 20270201), setCardsDue(store, ['c_nope'], '2027-02-01'), setCardsDue(store, [], '2027-02-01'), fresh()], [[], [], [], [], [], [], [], []], 'nothing thrown and no transaction for a date there is not, a card that is gone, no cards')
}

// ---- the due date of several cards is written as the dates module writes one (src/app/board/actions-dates.js) ----
const WEEK = { unit: 'week', every: 1 }
const MONTH_31 = { unit: 'month', every: 1, day: 31 }
/** Five cards: monthly on the 31st and stopped short in February; weekly with a start date; a start date alone; a due date alone; a rule without a due date. */
function dated() {
  const made = open()
  made.store.tx('Fixture', (tx) => {
    tx.update(made.a, { due: '2027-02-28', recur: MONTH_31 })
    tx.update(made.b, { start: '2027-03-10', due: '2027-03-12', recur: WEEK })
    tx.update(made.c, { start: '2027-03-10' })
    tx.update(made.d, { due: '2027-03-01' })
    tx.update(made.e, { recur: WEEK })
  })
  made.fresh()
  return made
}
const datesOf = (store, ...ids) => ids.map((id) => ['start', 'due', 'recur'].map((name) => store.value(store.get(id), name)))

// datesPatch says what setDates writes, and writes nothing
{
  const cases = [
    ['a', { due: null }, 'the due date goes: the rule goes with it'],
    ['a', { due: '2027-03-15' }, 'the due date moves to another day of the month: the rule forgets the day it aimed at'],
    ['a', { due: '2027-02-28T10:00' }, 'the same day with a time of day: the rule keeps its day'],
    ['b', { due: '2027-03-20' }, 'a later due date: nothing but the date'],
    ['b', { due: '2027-03-05' }, 'a due date before the start date: refused'],
    ['b', { due: '2027-03-12' }, 'the due date the card has: nothing to write'],
    ['b', { start: '2027-03-20' }, 'a start date after the due date: refused'],
    ['b', { recur: null }, '"Never"'],
    ['c', { due: '2027-03-09' }, 'a card without a due date, a day before its start date: refused'],
    ['c', { due: '2027-03-10' }, 'the day it starts on'],
    ['e', { due: null }, 'a rule without a due date goes when the due date is "removed"'],
    ['e', { due: '2027-04-01' }, 'a rule without a due date stays when a due date comes'],
    ['d', { due: 'soon' }, 'no date'],
    ['d', {}, 'nothing asked'],
    ['nope', { due: '2027-04-01' }, 'a card that is gone'],
  ]
  const told = []
  const want = []
  for (const [key, dates, why] of cases) {
    const made = dated()
    const { store, fresh } = made
    const id = made[key] || 'c_nope'
    const version = store.version
    const plan = datesPatch(store, id, dates)
    const quiet = [store.version === version, fresh()]
    const before = store.get(id) ? datesOf(store, id)[0] : null
    const did = setDates(store, id, dates)
    const said = fresh()
    const after = store.get(id) ? datesOf(store, id)[0] : null
    // what setDates did, read from the store: the label of its transaction and the fields that are not what they were
    const wrote = did ? { label: said[0].split(':')[1], patch: Object.fromEntries(['start', 'due', 'recur'].map((name, i) => [name, after[i]]).filter((pair, i) => JSON.stringify(pair[1]) !== JSON.stringify(before[i]))) } : null
    told.push([why, quiet, plan])
    want.push([why, [true, []], wrote])
  }
  t.eq(told, want, 'X10: datesPatch gives the label and the fields that setDates writes for a card, null where it writes nothing, and writes nothing itself (' + cases.length + ' cases)')
  t.eq(
    [told[0][2], told[1][2], told[4][2], told[8][2], told[10][2]],
    [{ label: 'Remove due date', patch: { due: null, recur: null } }, { label: 'Set due date', patch: { due: '2027-03-15', recur: { unit: 'month', every: 1 } } }, null, null, { label: 'Remove repeat', patch: { recur: null } }],
    'and those are: the rule goes with the due date, forgets its day when the date moves, and no due date before a start date',
  )
}

// set: the cards that start after the day are left out, the others are written as setDates writes them
{
  const { store, fresh, a, b, c, d, e } = dated()
  const all = [a, b, c, d, e]
  const had = datesOf(store, ...all)
  t.eq([duePlan(store, all, '2027-03-05').late, duePlan(store, all, '2027-03-05').todo.map((pair) => pair[0]), fresh()], [[b, c], [a, d, e], []], 'X10: duePlan: the cards that start after the day are told apart from the cards that get it; nothing is written')
  t.eq([setCardsDue(store, all, '2027-03-05'), fresh()], [[a, d, e], ['local:Set due date of 3 cards:3']], 'X10: setCardsDue: a day before the start date of two of five cards is set on the three others in ONE transaction')
  t.eq(datesOf(store, ...all), [[null, '2027-03-05', { unit: 'month', every: 1 }], had[1], had[2], [null, '2027-03-05', null], [null, '2027-03-05', WEEK]], 'X10: the two that start later are as they were, start date, due date and rule; the monthly card forgot the 31st it aimed at, as setDates has it')
  t.eq([setCardsDue(store, [b, c], '2027-03-05'), duePlan(store, [b, c], '2027-03-05').late, fresh()], [[], [b, c], []], 'X10: a day before the start date of every card makes no transaction')
  store.undo()
  t.eq(datesOf(store, ...all), had, 'X10: one undo gives every card the dates and the rule it had')
  fresh()
  t.eq([setCardsDue(store, [b, c], '2027-03-10'), fresh(), datesOf(store, b, c)], [[b, c], ['local:Set due date of 2 cards:2'], [['2027-03-10', '2027-03-10', WEEK], ['2027-03-10', '2027-03-10', null]]], 'the day a card starts on is no day before its start')
  // a card whose start date lies after the due date it has (a file edited by hand): it is not "left out" of the date it has
  store.tx('Fixture', (tx) => tx.update(d, { start: '2027-05-10', due: '2027-05-01' }))
  fresh()
  t.eq([setCardsDue(store, [d], '2027-05-01'), duePlan(store, [d], '2027-05-01').late, setCardsDue(store, [d], '2027-05-05'), duePlan(store, [d], '2027-05-05').late, fresh()], [[], [], [], [d], []], 'a card that has the date already is not left out of it; another day before its start date is refused')
}

// remove: the rule of a card goes with its due date, in the same transaction
{
  const { store, fresh, a, b, c, d, e } = dated()
  const all = [a, b, c, d, e]
  const had = datesOf(store, ...all)
  t.eq([setCardsDue(store, [...all, 'c_nope', a], null), fresh()], [[a, b, d], ['local:Remove due date of 3 cards:3']], 'X10: setCardsDue null: the cards that have a due date lose it in ONE transaction')
  t.eq(datesOf(store, ...all), [[null, null, null], ['2027-03-10', null, null], had[2], [null, null, null], had[4]], 'X10: the repeat rule of each went with its due date in that step, as setDates has it; start dates stay, and a card without a due date is not written at all')
  t.eq(duePlan(store, all, null), { todo: [], late: [] }, 'nothing is left to remove, and removing leaves no card out')
  store.undo()
  t.eq(datesOf(store, ...all), had, 'X10: one undo gives each card its due date and its rule back together')
  fresh()
  t.eq([setCardsDue(store, [b], null), fresh(), datesOf(store, b)], [[b], ['local:Remove due date:1'], [['2027-03-10', null, null]]], 'one card: "Remove due date", the label of the single action')
}

// ---- the rows of a picker of the bar ----
{
  const { store, fresh, bug, ui, ann, bo } = open()
  const idsOf = (recs) => recs.map((rec) => rec.id)
  const members = idsOf(store.list('member'))
  const labels = idsOf(store.list('label'))
  fresh()
  t.eq([idsOf(rowsOf(store, 'assignees', [store.get(bo), store.get(ann)])), idsOf(rowsOf(store, 'assignees', [store.get(ann), store.get(bo)]))], [[bo, ann], [ann, bo]], 'X10: rowsOf: the members stand in the order of the list it is given, which is the order of the members module')
  t.eq([idsOf(rowsOf(store, 'assignees')), idsOf(rowsOf(store, 'assignees', null)), idsOf(rowsOf(store, 'labels')), idsOf(rowsOf(store, 'labels', [store.get(ui), store.get(bug)]))], [members, members, labels, labels], 'rowsOf: given no list, the members as the store lists them; the labels always so')
  const given = [store.get(bo), { id: 'u_nope' }, store.get(bug), null, store.get(bo)]
  t.eq([idsOf(rowsOf(store, 'assignees', given)), given.length, idsOf(rowsOf(store, 'assignees', [])).slice().sort()], [[bo, ann], 5, members.slice().sort()], 'X10: rowsOf: a row for each member that is there and one row each: a record that is gone, a label and a second naming get none; a member the list leaves out comes last')
  t.eq([members.length, members.includes(ann) && members.includes(bo), fresh()], [2, true, []], 'rowsOf reads: nothing is written')
}

// ---- a name as a toast quotes it ----
{
  const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}' // four emoji held together by three joiners: eleven units, one character to a reader
  const forty = 'N'.repeat(40)
  t.eq([clip(''), clip('Ann'), clip(forty), clip('N'.repeat(29) + FAMILY)], ['', 'Ann', forty, 'N'.repeat(29) + FAMILY], 'clip: a name of up to forty characters is quoted whole')
  t.eq(clip(forty + 'N'), 'N'.repeat(39) + '…', 'clip: a longer one is its first thirty-nine and the mark that it was cut')
  t.eq([clip('N'.repeat(36) + FAMILY.repeat(2)), clip('N'.repeat(28) + FAMILY.repeat(2)), clip('N'.repeat(30) + FAMILY)], ['N'.repeat(36) + '…', 'N'.repeat(28) + FAMILY + '…', 'N'.repeat(30) + '…'], 'X10: clip never cuts through an emoji that joiners hold together: a family of four that does not fit whole is left out whole (cut after its first part, it would be quoted as a man)')
  t.eq([clip('N'.repeat(38) + '\u{1F600}\u{1F600}'), clip('N'.repeat(38) + 'e\u0301' + 'NN')], ['N'.repeat(38) + '…', 'N'.repeat(38) + '…'], 'clip: nor through half a character, nor between a letter and the accent that stands on it')
  const cuts = ['N'.repeat(36) + FAMILY.repeat(2), 'N'.repeat(38) + '\u{1F600}\u{1F600}', FAMILY.repeat(9), '\u{1F1E9}\u{1F1EA}'.repeat(12)].map((name) => clip(name))
  t.ok(cuts.every((said) => said.length <= 40 && said.endsWith('…') && said.isWellFormed()), 'clip: what is quoted is never longer than forty characters and never ends in half a character', JSON.stringify(cuts))
}

// ---- what the bar relies on in actions.js ----
{
  const { store, fresh, board, other, far, todo, doing, done, a, c, e, f, g, z } = open()
  // a selection is handed over in board order, whatever order it was made in
  const picked = cardsInView(store, board, { only: new Set([g, e, a, c]) }).map((card) => card.id)
  t.eq(picked, [a, c, e, g], '(the selection, in board order)')
  t.eq([moveCards(store, picked, doing, cardsOf(store, doing, null, 0)[0].id), fresh(), titles(store, todo), titles(store, doing)], [[a, c, e, g], ['local:Move 4 cards:4'], 'BD', 'ACEGF'], 'X10: "Move… to the top": the cards land together in board order in front of the first card that is not one of them, one transaction')
  store.undo()
  t.eq([titles(store, todo), titles(store, doing)], ['ABCDE', 'FG'], 'X10: one undo puts every card back where it lay')
  fresh()
  t.eq([moveCards(store, picked, far, null), fresh(), titles(store, far), names(cardsInView(store, board, { only: new Set(picked) }))], [[a, c, e, g], ['local:Move 4 cards:4'], 'ZACEG', ''], 'X10: "Move… to another board": one transaction, and none of them is in view on this board any more')
  store.undo()
  fresh()
  t.eq([moveCards(store, [a, c, e], done, null), store.value(store.get(a), 'done'), fresh()], [[a, c, e], true, ['local:Move 3 cards:3']], 'into a list that completes its cards: done on the way in, the same transaction')
  store.undo()
  fresh()
  t.eq([setCardsDone(store, picked, true), fresh(), everyDone(store, picked)], [[a, c, e, g], ['local:Mark 4 cards done:4'], true], 'X10: "Mark done": one transaction for all of them')
  t.eq([setCardsDone(store, picked, false).length, everyDone(store, picked)], [4, false], 'and "Mark not done"')
  void other
  void f
  void z
}

// ---- 2,000 cards ----
{
  const { store, fresh, board, todo, doing, bug } = open()
  const many = addCards(store, todo, Array.from({ length: 2000 }, (_, i) => 'Card ' + i))
  fresh()
  const picked = cardsInView(store, board, { only: new Set(many) }).map((card) => card.id)
  t.eq([picked.length, picked[0], picked[1999]], [2000, many[0], many[1999]], 'X10: 2,000 cards in view, in board order')
  t.eq([moveCards(store, picked, doing, null).length, fresh(), cardsOf(store, doing, null, 0).length], [2000, ['local:Move 2000 cards:2000'], 2002], 'X10: moving 2,000 cards is one transaction')
  store.undo()
  t.eq([cardsOf(store, todo, null, 0).length, cardsOf(store, todo, null, 0)[5].id, cardsOf(store, todo, null, 0)[2004].id], [2005, many[0], many[1999]], 'X10: and one undo puts all 2,000 back in their order')
  fresh()
  t.eq([setCardsLabel(store, picked, bug, true).length, setCardsDue(store, picked, '2027-01-01').length, fresh()], [2000, 2000, ['local:Label 2000 cards:2000', 'local:Set due date of 2000 cards:2000']], 'X10: a label and a date for 2,000 cards: one transaction each')
}

t.done()
