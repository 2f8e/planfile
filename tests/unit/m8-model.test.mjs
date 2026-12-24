// M8, the board interface, fourth round (docs/BOARD.md, "ctx.parts"): what other modules hand to the filter, against
// a real store in Node. FACETS and TEXTS of src/app/board/model.js are the arrays the screen offers as
// `ctx.parts.filter` and `ctx.parts.text`; `matches()` asks them, so everything that reads the filter (cardsOf, a
// drop, the canvas, the keys) follows; `cleanFilter` of src/app/board/filter.js keeps what was picked in the facets
// (`filter.more`) in line with what they offer. The facets and the text parts here are made up for the test: a
// facet that keeps the cards with an even number, one that offers the lists of the store, texts kept beside the store.
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, createBoard, moveCard } from '../../src/app/board/actions.js'
import { cleanFilter, filterCount } from '../../src/app/board/filter.js'
import { FACETS, TEXTS, cardDrop, cardsOf, facetsOf, listsOf, matches, optionsOf } from '../../src/app/board/model.js'

const t = suite('m8-model')
const NOW = Date.UTC(2026, 11, 24, 12)

/** A store with a clock that moves a second per reading, a board with its three starter lists, and a log of its change events. */
function open() {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 5
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8mo' }), now, rand })
  const board = createBoard(store, 'Board', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  return { store, board, todo, doing, done, fresh: () => log.splice(0) }
}

/** The parts are module state: every block starts and ends with none. */
function noParts() {
  FACETS.length = 0
  TEXTS.length = 0
}
const nums = (store, listId, filter) => cardsOf(store, listId, filter, NOW).map((card) => card.num)
const calm = (fn) => {
  try {
    return [fn(), null]
  } catch (err) {
    return [undefined, String(err)]
  }
}

/** A facet that keeps the cards with an even number (or with an odd one); `asked` counts how often it is asked. */
function parity(store, extra) {
  const facet = {
    key: 'parity',
    order: 40,
    title: 'Number',
    asked: 0,
    offered: 0,
    options() {
      facet.offered++
      return [
        { value: 'even', label: 'Even' },
        { value: 'odd', label: 'Odd' },
      ]
    },
    test(card, values) {
      facet.asked++
      return values.includes(store.value(card, 'num') % 2 === 0 ? 'even' : 'odd')
    },
    ...extra,
  }
  return facet
}
/** A facet whose options come from the store: the lists there are, by name. */
const home = (store, extra) => ({ key: 'home', order: 15, title: 'List', options: () => store.list('list').map((list) => ({ value: list.id, label: store.value(list, 'name') })), test: (card, values) => values.includes(store.value(card, 'list')), ...extra })

// ---- with no parts the filter is what it was, and a filter that names a facet nobody offers hides nothing ----
{
  noParts()
  const { store, todo, fresh } = open()
  addCards(store, todo, ['one', 'two', 'three', 'four'])
  fresh()
  t.eq([FACETS, TEXTS, facetsOf()], [[], [], []], 'model.js exports FACETS and TEXTS, empty until a module adds to them')
  t.eq([nums(store, todo, null), nums(store, todo, { text: 'T' }), nums(store, todo, { more: { parity: ['even'] } })], [[1, 2, 3, 4], [2, 3], [1, 2, 3, 4]], 'without parts: the text filters as before, and values picked in a facet that is not there hide nothing')
  for (const more of [1, 'members', true, [], [['x']], { parity: 'even' }, { parity: [] }, { parity: null }, { toString: ['x'] }]) {
    const [shown, threw] = calm(() => nums(store, todo, { more }))
    t.eq([shown, threw], [[1, 2, 3, 4], null], 'matches() takes a `more` that is ' + JSON.stringify(more) + ' (a remembered state can hold anything): nothing is hidden, nothing throws')
  }
  t.eq([cleanFilter(store, { more: { parity: ['even'] } }), cleanFilter(store, { text: 'x', more: { parity: ['even'] } })], [null, { text: 'x' }], 'cleanFilter drops what was picked in a facet that is not there, and with it the empty `more`')
  t.eq(fresh(), [], 'none of this writes')
}

// ---- facets: "or" within one, "and" between them and with the rest of the filter ----
{
  noParts()
  const { store, todo, doing, done, fresh } = open()
  const [c1, c2, c3, c4] = addCards(store, todo, ['one', 'two', 'three', 'four'])
  const [c5, c6] = addCards(store, doing, ['five', 'six'])
  const bug = store.tx('Set up', (tx) => {
    const label = tx.create('label', { name: 'bug', color: 'red' })
    tx.update(c2, { labels: [label] })
    tx.update(c3, { labels: [label] })
    tx.update(c4, { labels: [label], done: true })
    tx.update(c6, { due: '2026-12-20' })
    return label
  })
  fresh()
  const even = parity(store)
  FACETS.push(even, home(store))
  t.eq(FACETS.length, 2, 'a module adds a facet by pushing it onto FACETS (ctx.parts.filter)')

  t.eq([nums(store, todo, { more: { parity: ['even'] } }), nums(store, doing, { more: { parity: ['even'] } }), nums(store, todo, { more: { parity: ['odd'] } })], [[2, 4], [6], [1, 3]], 'the facet that keeps even numbers: cardsOf shows the cards its test lets through')
  t.eq(nums(store, todo, { more: { parity: ['odd', 'even'] } }), [1, 2, 3, 4], 'two values of one facet: a card that passes for either is shown ("or" within a facet; the facet is handed both)')
  t.eq([nums(store, todo, { more: { parity: ['even'], home: [doing] } }), nums(store, doing, { more: { parity: ['even'], home: [doing] } }), nums(store, doing, { more: { parity: ['odd'], home: [todo, done] } })], [[], [6], []], 'two facets: a card must pass both ("and" between facets)')
  t.eq([nums(store, todo, { labels: [bug], more: { parity: ['even'] } }), nums(store, todo, { labels: [bug], hideDone: true, more: { parity: ['even'] } }), nums(store, todo, { text: 'tw', more: { parity: ['even'] } }), nums(store, todo, { text: 'tw', more: { parity: ['odd'] } }), nums(store, doing, { due: 'overdue', more: { parity: ['even'] } }), nums(store, doing, { due: 'overdue', more: { parity: ['odd'] } })], [[2, 4], [2], [2], [], [6], []], 'and the labels, "hide completed", the due date and the text as well: every part of the filter must let the card through')
  t.eq(matches(store, store.get(c1), null, NOW), true, 'no filter: every card passes')

  even.asked = 0
  even.offered = 0
  nums(store, todo, { labels: [bug], hideDone: true, text: 'o' })
  nums(store, todo, { more: { home: [todo] } })
  nums(store, todo, { more: { parity: [] } })
  t.eq([even.asked, even.offered], [0, 0], 'a facet in which nothing is picked is not asked at all, and matches() never reads what a facet offers')
  nums(store, todo, { hideDone: true, more: { parity: ['even'] } })
  t.eq(even.asked, 3, 'a facet with picked values is asked once for each card the cheaper parts of the filter let through')

  // a drop under such a filter is placed among the cards in view
  const filter = { more: { parity: ['even'] } }
  t.eq([cardDrop(store, c6, todo, c4, filter, NOW).before, cardDrop(store, c2, todo, c4, filter, NOW), cardDrop(store, c2, todo, c3, filter, NOW).before], [c4, null, null], 'cardDrop reads the same filter: in front of a card in view; a card that already lies there has nothing to do; a card the facet hides is no place to drop in front of (the end)')
  t.eq([moveCard(store, c6, todo, c4, { filter, now: () => NOW }), store.children(todo, 'card').map((card) => card.num), fresh()], [true, [1, 2, 3, 6, 4], ['local:Move card']], 'moveCard with that filter: one "Move card", and the card lies right in front of the card it was dropped before')
  store.undo()
  fresh()

  // two facets with one key, and things that are no facets
  const second = parity(store, { title: 'Second', test: () => false })
  FACETS.push(second, null, 'x', { key: 'broken' }, { key: 'nooptions', test: () => false }, { key: 7, options: () => [], test: () => false })
  const [shown, threw] = calm(() => nums(store, todo, { more: { parity: ['even'], broken: ['x'], nooptions: ['x'], 7: ['x'] } }))
  t.eq([shown, threw, facetsOf().map((facet) => facet.title)], [[2, 4], null, ['List', 'Number']], 'of two facets with one key the first that was added counts; what lacks a key, a test or options is no facet: it is not asked, not shown, and nothing throws')
  noParts()
  FACETS.push({ ...home(store), key: 'zeta', order: 5 }, { ...home(store), key: 'beta', order: undefined }, { ...home(store), key: 'delta', order: 20 }, { ...home(store), key: 'alpha', order: 20 }, { ...home(store), key: 'gamma', order: NaN })
  t.eq(facetsOf().map((facet) => facet.key), ['zeta', 'alpha', 'delta', 'beta', 'gamma'], 'facetsOf: by `order`, then by `key`; a facet that names no order comes last')
  t.eq(FACETS.map((facet) => facet.key), ['zeta', 'beta', 'delta', 'alpha', 'gamma'], 'and the array itself is left in the order the modules added to it')
  t.eq(fresh(), [], 'reading through a facet writes nothing')
  noParts()
}

// ---- what a facet offers ----
{
  noParts()
  const { store, todo, doing, done } = open()
  t.eq(optionsOf(home(store)).map((option) => [option.value, option.label]), [[todo, 'To do'], [doing, 'Doing'], [done, 'Done']], 'optionsOf: what the facet offers as the store has it now')
  const odd = { key: 'odd', options: () => [{ value: 'a', label: 'A', color: 'red', icon: 'user' }, { value: 'a', label: 'again' }, null, 'x', {}, { value: null }, { value: {} }, { value: NaN }, { value: 3 }, { value: '3' }, { value: false }, { value: '' }], test: () => true }
  t.eq(optionsOf(odd).map((option) => option.value), ['a', 3, '3', false, ''], 'each value once; a value is a text, a number or true or false, and anything else is no option')
  t.eq(optionsOf(odd)[0], { value: 'a', label: 'A', color: 'red', icon: 'user' }, 'an option keeps its label, its colour and its icon')
  t.eq([optionsOf({ options: () => null }), optionsOf({ options: () => 'abc' }), optionsOf({ options: () => ({ length: 2 }) })], [[], [], []], 'a facet that gives no array offers nothing')
}

// ---- cleanFilter and filterCount with facets ----
{
  noParts()
  const { store, todo, doing, done, fresh } = open()
  const [c1, c2] = addCards(store, todo, ['one', 'two'])
  fresh()
  const even = parity(store)
  FACETS.push(even, home(store), { key: 'kinds', order: 60, title: 'Kinds', options: () => [{ value: 1 }, { value: 2 }, { value: true }, { value: '' }], test: () => true })

  t.eq(cleanFilter(store, { more: { parity: ['even'] } }), { more: { parity: ['even'] } }, 'cleanFilter keeps what is picked in a facet as `more[key] = [values]`')
  t.eq(JSON.stringify(cleanFilter(store, { more: { parity: ['odd', 'even'], home: [done, todo] }, due: 'none', text: ' x ' })), JSON.stringify({ text: 'x', due: 'none', more: { home: [done, todo], parity: ['odd', 'even'] } }), '`more` comes last and its keys in the order of the facets, so that the same filter is the same text in the interface state; the values stay in the order they were picked')
  t.eq([cleanFilter(store, { more: { parity: ['even', 'prime', 'even', 7, null, ['even']], home: ['l_gone000000000'] } }), cleanFilter(store, { more: { parity: ['prime'] }, hideDone: true }), cleanFilter(store, { more: { parity: ['prime'], ghost: ['x'] } })], [{ more: { parity: ['even'] } }, { hideDone: true }, null], 'a value the facet does not offer (or names twice) is dropped; a facet left with none is dropped; a `more` left with none is dropped, and the filter with it')
  for (const more of [1, 'parity', true, null, [], [['even']], { parity: 'even' }, { parity: { 0: 'even' } }, { parity: [] }]) {
    t.eq(cleanFilter(store, { more, hideDone: true }), { hideDone: true }, 'a `more` of the wrong shape is dropped: ' + JSON.stringify(more))
  }
  t.eq(cleanFilter(store, { more: { kinds: [2, '2', true, 'true', '', 0, 1] } }), { more: { kinds: [2, true, '', 1] } }, 'values are compared as they are: the number 2 is not the text "2"')

  // a value goes when the store no longer has what it stood for
  const picked = cleanFilter(store, { more: { home: [doing, todo] } })
  store.tx('Delete list', (tx) => tx.remove(doing))
  t.eq([picked, cleanFilter(store, picked), nums(store, todo, cleanFilter(store, picked))], [{ more: { home: [doing, todo] } }, { more: { home: [todo] } }, [1, 2]], 'an option that goes from the store (a list is deleted) takes its picked value out of the filter')
  store.tx('Delete list', (tx) => tx.remove(todo))
  t.eq(cleanFilter(store, picked), null, 'and when the last one goes, no filter is left')
  store.undo()
  store.undo()
  fresh()

  t.eq([filterCount({ more: { parity: ['even', 'odd'], home: [todo] } }), filterCount({ text: 'x', labels: ['a'], hideDone: true, due: 'week', more: { parity: ['even'] } }), filterCount({ more: 3 }), filterCount({ more: { parity: 'even' } }), filterCount({ more: {} })], [3, 4, 0, 0, 0], 'filterCount counts each value picked in a facet, with the labels, the due date and "hide completed"')
  for (const bad of [{ more: 1 }, { more: { parity: [{}] } }, { more: { parity: 'x', home: [7] }, labels: 3 }]) {
    const [, threw] = calm(() => matches(store, store.get(c1), cleanFilter(store, bad), NOW))
    t.eq(threw, null, 'matches() takes what cleanFilter makes of ' + JSON.stringify(bad))
  }
  even.asked = 0
  cleanFilter(store, { more: { parity: ['even'] } })
  t.eq([even.asked, matches(store, store.get(c2), cleanFilter(store, { more: { parity: ['even'] } }), NOW), fresh()], [0, true, []], 'cleanFilter asks a facet what it offers, never whether a card passes; and it writes nothing')
  noParts()
}

// ---- text parts: more text of a card for the filter field to find ----
{
  noParts()
  const { store, todo, fresh } = open()
  const [c1, c2, c3] = addCards(store, todo, ['one', 'two', 'three'])
  fresh()
  const said = { [c1]: ['Ship it on Friday', 'No, on MONDAY'], [c2]: ['<img src=x onerror=alert(1)>'] }
  const comments = { key: 'comments', asked: 0, strings: (card) => (comments.asked++, said[card.id] || null) }
  const people = { key: 'people', strings: (card) => (card.id === c3 ? ['Ada Lovelace', 7, null, undefined, { name: 'Friday' }] : []) }
  TEXTS.push(comments, people)
  t.eq([nums(store, todo, { text: 'friday' }), nums(store, todo, { text: 'MONDAY' }), nums(store, todo, { text: ' ada ' }), nums(store, todo, { text: 'onerror' })], [[1], [1], [3], [2]], 'the filter field finds a card by the strings of a text part, whatever the capitals, and markup in them is text')
  t.eq([nums(store, todo, { text: 'tw' }), nums(store, todo, { text: 'zzz' })], [[2], []], 'along with what it searched before (the titles here); a text that is nowhere shows nothing')
  comments.asked = 0
  nums(store, todo, { hideDone: true })
  nums(store, todo, { text: '   ' })
  nums(store, todo, { text: 't' }) // "two" and "three" have it in the title; "one" has it nowhere
  t.eq(comments.asked, 1, 'a text part is asked only when there is a text and the card itself does not hold it')
  FACETS.push(parity(store))
  t.eq([nums(store, todo, { text: 'on', more: { parity: ['odd'] } }), nums(store, todo, { text: 'on', more: { parity: ['even'] } })], [[1], [2]], 'a text part and a facet apply together')
  TEXTS.push(null, 'x', { key: 'empty' }, { key: 'text', strings: () => 'xyzzy' }, { key: 'none', strings: () => null })
  const [shown, threw] = calm(() => [nums(store, todo, { text: 'lovelace' }), nums(store, todo, { text: 'xyzzy' })])
  t.eq([shown, threw], [[[3], []], null], 'what is no text part, and a part that gives no array, is passed over: nothing throws')
  t.eq(fresh(), [], 'reading through a text part writes nothing')
  noParts()
}

t.done()
