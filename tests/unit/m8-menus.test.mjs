// M8, the board interface (docs/BOARD.md): src/app/board/actions-list.js, the write side of the list menu and the
// card menu, and the pure part of the card filter (cleanFilter in src/app/board/filter.js), against a real store in
// Node. Rule 3: one user action is one labelled transaction, an action with nothing to do makes none, one undo takes
// it back. Nothing throws for a record that has gone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, addList, createBoard, moveCard, setCardDone } from '../../src/app/board/actions.js'
import { LIMIT_MAX, SORTS, copyList, duplicateCard, limitOf, moveAllCards, setDoneRule, setListCollapsed, setListLimit, sortList } from '../../src/app/board/actions-list.js'
import { cleanFilter, filterCount } from '../../src/app/board/filter.js'
import { cardsOf, listsOf, matches } from '../../src/app/board/model.js'

const t = suite('m8-menus')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** A store with a clock that moves a second (or `step` ms) per reading, and a log of its change events. */
function open(step = 1000) {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 11
  const now = () => (ms += step)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8me' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  return { store, fresh: () => log.splice(0) }
}

const titles = (store, listId) => cardsOf(store, listId).map((c) => c.title)
const names = (store, boardId) => listsOf(store, boardId).map((l) => l.name)
const checks = (store, cardId) => store.children(cardId, 'check').map((k) => [k.text, store.value(k, 'done')])
const AT = () => Date.UTC(2026, 11, 24, 15)

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-list.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-list.js never names window, document or browser storage, so it runs in Node')
  t.eq(code.match(/\.(pos|num)\s*=[^=]|\b(pos|num|id|c|fu):\s/g) || [], [], 'it never writes a position, a card number, an id or a stamp of its own: the engine makes them')
}

// ---- copy list ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  const [a, b, c, d] = addCards(store, todo, ['Alpha', 'Beta', 'Gamma', 'Delta'])
  const ids = store.tx('Set up', (tx) => {
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const old = tx.create('label', { name: 'old', color: 'gray' })
    tx.update(a, { labels: [bug, old], due: '2027-01-15', desc: 'About **alpha**', estimate: 3, flavour: 'an unknown field' })
    tx.update(b, { done: true, doneAt: '2026-12-01T10:00:00Z' })
    tx.update(d, { archived: true, archivedAt: '2026-12-02T10:00:00Z' })
    const k1 = tx.create('check', { card: a, text: 'first step' })
    tx.create('check', { card: a, text: 'second step' })
    tx.update(k1, { done: true })
    tx.update(todo, { wip: 5, doneRule: true, collapsed: true })
    tx.remove(old) // the card still names it
    return { bug, old }
  })
  t.eq(store.get(a).labels.includes(ids.old), true, 'the fixture: a card still names a label that was deleted')
  const seq = store.get('ws').cardSeq
  const before = [store.get(todo), store.get(a), store.get(b), store.get(c)]
  fresh()

  const copy = copyList(store, todo)
  t.eq(fresh(), ['local:Copy list'], 'copyList: the list, its cards and their checklists are ONE transaction labelled "Copy list"')
  t.eq(names(store, board), ['To do', 'To do (copy)', 'Doing', 'Done'], 'the copy is named "<name> (copy)" and stands right behind the original')
  t.eq(titles(store, copy), ['Alpha', 'Beta', 'Gamma'], 'it holds the cards of the list in their order; the archived card is not copied')
  const made = cardsOf(store, copy)
  t.eq([made.map((x) => x.num), store.get('ws').cardSeq], [[seq + 1, seq + 2, seq + 3], seq + 3], 'the copied cards get the next card numbers, in order, as cards that are added do')
  t.eq(made.every((x) => ![a, b, c, d].includes(x.id) && x.list === copy), true, 'they are records of their own, in the copy')
  t.eq([made[0].labels, made[0].due, made[0].desc, made[0].estimate, made[0].flavour], [[ids.bug], '2027-01-15', 'About **alpha**', 3, 'an unknown field'], 'a copied card keeps labels, due date, description, estimate and fields this app does not know; a label that is gone is left out')
  t.eq([made[1].done, made[1].doneAt, store.value(made[0], 'done')], [true, '2026-12-01T10:00:00Z', false], 'done and its date are copied as they are')
  t.eq([checks(store, made[0].id), checks(store, made[1].id)], [[['first step', true], ['second step', false]], []], 'the checklist comes along, ticks and order included')
  t.eq(store.children(made[0].id, 'check').every((k) => !store.children(a, 'check').some((orig) => orig.id === k.id)), true, 'as items of their own')
  const copied = store.get(copy)
  t.eq([copied.wip, copied.doneRule, store.value(copied, 'collapsed'), store.value(copied, 'archived'), copied.board], [5, true, false, false, board], 'the copy keeps the card limit and the done rule, and is neither collapsed nor archived')
  t.eq([store.get(todo), store.get(a), store.get(b), store.get(c)].every((rec, i) => rec === before[i]), true, 'the original list and its cards are untouched: the very same record objects')
  store.undo()
  t.eq([names(store, board), store.get(copy), store.list('card').length, store.list('check').length], [['To do', 'Doing', 'Done'], undefined, 4, 2], 'one undo takes the copy back, cards and checklists included')
  store.redo()
  t.eq([names(store, board)[1], titles(store, copy).length, store.get('ws').cardSeq], ['To do (copy)', 3, seq + 3], 'and one redo brings it back, with the numbers it had')
  fresh()

  store.tx('Long name', (tx) => tx.update(doing, { name: 'n'.repeat(200) }))
  const long = store.get(copyList(store, doing)).name
  t.eq([long.length, long.endsWith(' (copy)'), long.startsWith('n'.repeat(193))], [200, true, true], 'a name of 200 characters is cut so that "(copy)" still fits into the 200 a list name holds')
  const empty = copyList(store, done)
  t.eq([titles(store, empty), store.get(empty).name, store.get(empty).doneRule], [[], 'Done (copy)', true], 'an empty list is copied as an empty list')
  fresh()
  t.eq([copyList(store, 'l_nope'), copyList(store, a), copyList(store, null), fresh()], [null, null, null, []], 'copyList of a list that is gone, or of something that is no list, answers null and makes no transaction')
  store.tx('Delete list', (tx) => tx.remove(todo))
  fresh()
  t.eq([copyList(store, todo), fresh()], [null, []], 'nor does it throw for a list that was deleted')
}

// ---- duplicate card ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const [todo] = listsOf(store, board).map((l) => l.id)
  const [a, b] = addCards(store, todo, ['Alpha', 'Beta'])
  const gone = store.tx('Set up', (tx) => {
    const label = tx.create('label', { name: 'gone', color: 'blue' })
    tx.update(a, { labels: [label], due: '2027-02-01T09:30', done: true, doneAt: '2026-12-01T10:00:00Z', desc: 'text' })
    tx.create('check', { card: a, text: 'one' })
    tx.update(tx.create('check', { card: a, text: 'two' }), { done: true })
    tx.remove(label)
    return label
  })
  const seq = store.get('ws').cardSeq
  fresh()
  const copy = duplicateCard(store, a)
  t.eq(fresh(), ['local:Duplicate card'], 'duplicateCard: the card and its checklist are ONE transaction labelled "Duplicate card"')
  t.eq([cardsOf(store, todo).map((x) => x.id), store.get(copy).num], [[a, copy, b], seq + 1], 'the copy lies right below the card and has the next card number')
  const rec = store.get(copy)
  t.eq([rec.title, rec.due, rec.done, rec.doneAt, rec.desc, store.value(rec, 'labels'), checks(store, copy)], ['Alpha', '2027-02-01T09:30', true, '2026-12-01T10:00:00Z', 'text', [], [['one', false], ['two', true]]], 'it has the title, the dates, the description and the checklist of the card; the label that is gone is left out')
  t.eq(store.get(a).labels, [gone], 'the card itself is untouched')
  store.undo()
  t.eq([titles(store, todo), store.list('check').length], [['Alpha', 'Beta'], 2], 'one undo takes the duplicate and its checklist back')
  fresh()
  const last = duplicateCard(store, b)
  t.eq(cardsOf(store, todo).map((x) => x.id), [a, b, last], 'the duplicate of the last card is the new last card')
  fresh()
  t.eq([duplicateCard(store, 'c_nope'), duplicateCard(store, todo), duplicateCard(store, undefined), fresh()], [null, null, null, []], 'duplicateCard of a card that is gone answers null and makes no transaction')
  store.tx('Delete', (tx) => tx.remove(a))
  fresh()
  t.eq([duplicateCard(store, a), fresh()], [null, []], 'nor does it throw for a card that was deleted')
}

// ---- move all cards ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const other = createBoard(store, 'Other')
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  const far = addList(store, other, 'Elsewhere')
  const [a, b, c, d] = addCards(store, todo, ['A', 'B', 'C', 'D'])
  addCards(store, doing, ['X', 'Y'])
  setCardDone(store, b, true)
  store.tx('Archive', (tx) => tx.update(d, { archived: true }))
  fresh()

  t.eq([moveAllCards(store, todo, doing), fresh()], [3, ['local:Move 3 cards']], 'moveAllCards: every card of the list in ONE transaction labelled with their number')
  t.eq([titles(store, doing), titles(store, todo)], [['X', 'Y', 'A', 'B', 'C'], []], 'the cards land at the end of the target, in the order they had')
  t.eq([store.get(d).list, store.get(b).done, store.value(store.get(a), 'done')], [todo, true, false], 'an archived card stays in its list; between two ordinary lists done stays as it was')
  store.undo()
  t.eq([titles(store, todo), titles(store, doing)], [['A', 'B', 'C'], ['X', 'Y']], 'one undo puts every card back, in its order')
  fresh()

  const doneAt = store.get(b).doneAt
  t.eq([moveAllCards(store, todo, done, { now: AT }), fresh()], [3, ['local:Move 3 cards']], 'into a list that completes its cards: still one transaction')
  t.eq([a, b, c].map((id) => [store.get(id).done, store.get(id).doneAt]), [[true, '2026-12-24T15:00:00.000Z'], [true, doneAt], [true, '2026-12-24T15:00:00.000Z']], 'the cards that were not done are marked done, with the time; one that was done already keeps the time it had')
  t.eq([moveAllCards(store, done, far), fresh(), titles(store, far)], [3, ['local:Move 3 cards'], ['A', 'B', 'C']], 'out of it again, into a list of another board')
  t.eq([a, b, c].map((id) => [store.value(store.get(id), 'done'), store.get(id).doneAt]), [[false, undefined], [false, undefined], [false, undefined]], 'leaving a list that completes its cards marks them not done, as a single card that is moved is')
  store.undo()
  t.eq([titles(store, done), [a, b, c].every((id) => store.get(id).done === true)], [['A', 'B', 'C'], true], 'one undo takes back the move and the marks together')
  fresh()

  moveCard(store, a, todo, null)
  t.eq([moveAllCards(store, todo, doing), fresh()], [1, ['local:Move card', 'local:Move 1 card']], 'one card is "Move 1 card"')
  const v = store.version
  t.eq([moveAllCards(store, todo, doing), moveAllCards(store, doing, doing), moveAllCards(store, 'l_nope', doing), moveAllCards(store, doing, 'l_nope'), moveAllCards(store, doing, board), moveAllCards(store, a, doing)], [0, 0, 0, 0, 0, 0], 'an empty list, the list itself as the target, a list that is gone, a target that is gone or no list: nothing to do')
  t.eq([store.version, fresh(), store.canRedo], [v, [], false], 'and no transaction')
}

// ---- sort ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const [todo, doing] = listsOf(store, board).map((l) => l.id)
  const [c1] = addCards(store, todo, ['item 10'])
  const [c2] = addCards(store, todo, ['Item 2'])
  const [c3, c4, c5] = addCards(store, todo, ['beta', 'Alpha', 'alpha']) // one transaction: one stamp, three numbers
  const [c6] = addCards(store, todo, ['Zed'])
  store.tx('Dates', (tx) => {
    tx.update(c1, { due: '2027-03-01' })
    tx.update(c3, { due: '2026-12-31T18:00' })
    tx.update(c4, { due: '2026-12-31' })
    tx.update(c6, { due: '2026-01-05', archived: true })
  })
  const order = () => titles(store, todo)
  t.eq([order(), Object.keys(SORTS)], [['item 10', 'Item 2', 'beta', 'Alpha', 'alpha'], ['due', 'title', 'newest', 'oldest']], 'the fixture, and the four orders there are')
  fresh()

  t.eq([sortList(store, todo, 'title'), order(), fresh()], [true, ['Alpha', 'alpha', 'beta', 'Item 2', 'item 10'], ['local:Sort list']], 'by title: A to Z whatever the case, numbers by their value (2 before 10), equal titles in the order they had; ONE transaction "Sort list"')
  const v = store.version
  t.eq([sortList(store, todo, 'title'), store.version, fresh(), store.canRedo], [false, v, [], false], 'sorting a list that is in that order already makes no transaction')
  t.eq([sortList(store, todo, 'due'), order(), fresh()], [true, ['Alpha', 'beta', 'item 10', 'alpha', 'Item 2'], ['local:Sort list']], 'by due date: soonest first (a day before a time on that day), cards without a date last and in the order they had')
  t.eq([sortList(store, todo, 'newest'), order()], [true, ['alpha', 'Alpha', 'beta', 'Item 2', 'item 10']], 'newest first: by when the card was made; cards of one paste by their number')
  t.eq([sortList(store, todo, 'oldest'), order()], [true, ['item 10', 'Item 2', 'beta', 'Alpha', 'alpha']], 'oldest first is the order the cards were made in')
  t.eq(fresh(), ['local:Sort list', 'local:Sort list'], 'one transaction each')
  t.eq([store.get(c6).list, store.value(store.get(c6), 'archived')], [todo, true], 'an archived card is not touched by a sort')
  sortList(store, todo, 'title')
  store.undo()
  t.eq(order(), ['item 10', 'Item 2', 'beta', 'Alpha', 'alpha'], 'one undo puts the whole list back in the order it had')
  fresh()
  // only what has to move is moved: the cards in front that already lie right keep their position
  const pos = [c1, c2].map((id) => store.get(id).pos)
  moveCard(store, c5, todo, c3)
  t.eq([sortList(store, todo, 'oldest'), [c1, c2].map((id) => store.get(id).pos), order()], [true, pos, ['item 10', 'Item 2', 'beta', 'Alpha', 'alpha']], 'cards that already lie right at the front are not moved')
  fresh()
  t.eq([sortList(store, doing, 'title'), sortList(store, todo, 'colour'), sortList(store, todo), sortList(store, 'l_nope', 'title'), sortList(store, c1, 'title'), fresh()], [false, false, false, false, false, []], 'an empty list, an order there is not, a list that is gone: nothing to do, no transaction, nothing thrown')
}

// ---- card limit, done rule, collapse ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const [todo] = listsOf(store, board).map((l) => l.id)
  fresh()
  t.eq([limitOf('5'), limitOf(12), limitOf('0'), limitOf(''), limitOf(null), limitOf(undefined), limitOf('-3'), limitOf('abc'), limitOf('2.9'), limitOf('5000'), LIMIT_MAX], [5, 12, null, null, null, null, null, null, 2, 999, 999], 'limitOf: a whole number from 1 to 999; nothing, 0 and anything else mean no limit')
  t.eq([setListLimit(store, todo, '3'), store.get(todo).wip, fresh()], [true, 3, ['local:Set card limit']], 'setListLimit sets the limit in one transaction labelled "Set card limit"')
  t.eq([setListLimit(store, todo, 3), setListLimit(store, todo, '3.4'), fresh()], [false, false, []], 'the limit it has already: no transaction')
  t.eq([setListLimit(store, todo, ''), store.get(todo).wip, store.value(store.get(todo), 'wip'), fresh()], [true, undefined, null, ['local:Remove card limit']], 'an empty value removes the limit: "Remove card limit"')
  t.eq([setListLimit(store, todo, 0), fresh()], [false, []], '0 on a list without a limit is nothing to do')
  store.undo()
  store.undo()
  t.eq([store.value(store.get(todo), 'wip'), store.canUndo], [null, true], 'a limit set and a limit removed in separate actions are undone one by one')
  fresh()
  // typing 1, then 12: one undo step (the transactions coalesce when they follow each other within 1.5 s)
  const s2 = open(10).store
  const l2 = listsOf(s2, createBoard(s2, 'B', { starter: true }))[0].id
  setListLimit(s2, l2, '1')
  setListLimit(s2, l2, '12')
  t.eq(s2.get(l2).wip, 12, 'typed digit by digit the limit follows')
  s2.undo()
  t.eq([s2.value(s2.get(l2), 'wip'), listsOf(s2, s2.get(l2).board).length], [null, 3], 'and ONE undo takes the whole typed number back (and nothing else)')

  t.eq([setDoneRule(store, todo, true), store.get(todo).doneRule, fresh()], [true, true, ['local:Complete cards moved here']], 'setDoneRule turns the rule on in one labelled transaction')
  t.eq([setDoneRule(store, todo, true), fresh()], [false, []], 'on when it is on: nothing to do')
  t.eq([setDoneRule(store, todo, false), store.value(store.get(todo), 'doneRule'), fresh()], [true, false, ['local:Stop completing cards moved here']], 'and off again')
  t.eq([setListCollapsed(store, todo, true), store.get(todo).collapsed, setListCollapsed(store, todo, true), fresh()], [true, true, false, ['local:Collapse list']], 'setListCollapsed collapses once, labelled "Collapse list"')
  t.eq([setListCollapsed(store, todo, false), store.value(store.get(todo), 'collapsed'), fresh()], [true, false, ['local:Expand list']], 'and expands, labelled "Expand list"')
  store.undo()
  t.eq(store.get(todo).collapsed, true, 'one undo collapses it again')
  fresh()
  t.eq([setListLimit(store, 'l_nope', 3), setDoneRule(store, 'l_nope', true), setListCollapsed(store, 'l_nope', true), setListLimit(store, board, 3), setDoneRule(store, undefined, true), fresh()], [false, false, false, false, false, []], 'on a list that is gone none of them does or throws anything')
}

// ---- the filter as it is kept in the interface state ----
{
  const { store, fresh } = open()
  const board = createBoard(store, 'Board', { starter: true })
  const [todo] = listsOf(store, board).map((l) => l.id)
  const [a] = addCards(store, todo, ['Alpha'])
  const ids = store.tx('Labels', (tx) => ({ bug: tx.create('label', { name: 'bug', color: 'red' }), ux: tx.create('label', { name: 'ux', color: 'blue' }), old: tx.create('label', { name: 'old' }) }))
  store.tx('Delete label', (tx) => tx.remove(ids.old))
  fresh()
  t.eq([cleanFilter(store, null), cleanFilter(store, undefined), cleanFilter(store, {}), cleanFilter(store, 'text'), cleanFilter(store, 7), cleanFilter(store, []), cleanFilter(store, { text: '   ', labels: [], hideDone: false, due: '' })], [null, null, null, null, null, null, null], 'cleanFilter: nothing set is null, never an empty object; what is no filter at all is null too')
  t.eq(cleanFilter(store, { due: 'week', hideDone: true, labels: [ids.ux, ids.bug], text: '  login ' }), { text: 'login', labels: [ids.ux, ids.bug], hideDone: true, due: 'week' }, 'a filter keeps its four parts: the text trimmed, the labels in the order they were ticked')
  t.eq(JSON.stringify(cleanFilter(store, { due: 'none', text: 'x' })), '{"text":"x","due":"none"}', 'the parts come in one fixed order, so that the same filter is the same text in the interface state')
  t.eq([cleanFilter(store, { labels: [ids.old, 't_never', ids.bug, ids.bug, 5, null, todo] }), cleanFilter(store, { labels: [ids.old, 't_never'] })], [{ labels: [ids.bug] }, null], 'a label that no longer exists (or is no label, or is named twice) is dropped; when none is left the filter is off')
  t.eq([cleanFilter(store, { labels: 'x', text: 5, hideDone: 'yes', due: 'tomorrow' }), cleanFilter(store, { labels: { 0: ids.bug }, due: 'overdue', extra: 1 })], [null, { due: 'overdue' }], 'parts of the wrong shape (a remembered state can hold anything) are dropped, unknown parts too')
  t.eq(cleanFilter(store, { text: 'x'.repeat(500) }).text.length, 200, 'the text is cut to 200 characters')
  for (const bad of [{ labels: 'x' }, { labels: 7, text: {} }, { due: [], hideDone: 1 }, 'x', 3]) {
    let threw = null
    try {
      matches(store, store.get(a), cleanFilter(store, bad), 0)
    } catch (err) {
      threw = String(err)
    }
    t.eq(threw, null, 'matches() takes what cleanFilter makes of ' + JSON.stringify(bad))
  }
  t.eq([filterCount(null), filterCount({ text: 'x' }), filterCount({ text: 'x', labels: [ids.bug, ids.ux], hideDone: true, due: 'week' }), filterCount({ due: 'none' })], [0, 0, 4, 1], 'filterCount: the conditions of the filter menu that are on (each label, the due date, hide completed); the text has its own field')
  t.eq(fresh(), [], 'reading a filter writes nothing')
}

t.done()
