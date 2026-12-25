// M8, the board interface (docs/BOARD.md, "Fourth round"): src/app/board/actions-looks.js, the write side of covers
// and estimates and what both sides read by, against a real store in Node. Rule 3: one user action is one labelled
// transaction, a no-op makes none, one undo restores, and nothing throws on a record that has gone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { COLORS, fieldDef } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, createBoard, setCardDone } from '../../src/app/board/actions.js'
import { archiveDays, setArchiveDays } from '../../src/app/board/actions-archive.js'
import { ESTIMATE_MAX, UNITS, UNIT_DEFAULT, UNIT_MAX, closedUnit, coverOf, estimateOf, estimateUnit, parseEstimate, removeCover, setCover, setEstimate, setEstimateUnit, sumEstimates, withUnit } from '../../src/app/board/actions-looks.js'
import { listsOf } from '../../src/app/board/model.js'

const t = suite('m8-looks')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** A store with one board, its starter lists and four cards, a clock that moves a second per reading, and a log. */
function open(opts = {}) {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8lk' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  const fresh = () => log.splice(0)
  const board = createBoard(store, 'Board', { starter: true })
  const [todo] = listsOf(store, board).map((l) => l.id)
  const cards = addCards(store, todo, ['One', 'Two', 'Three', 'Four'])
  fresh()
  void opts
  return { store, fresh, board, todo, cards }
}

const cover = (store, id) => store.value(store.get(id), 'cover')
const est = (store, id) => store.value(store.get(id), 'estimate')

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-looks.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB|Intl)\b/g) || [], [], 'actions-looks.js never names window, document, browser storage or the locale, so it runs in Node and says the same everywhere')
  t.eq(Array.from(code.matchAll(/store\.tx\('([^']+)'|\? '([^']+)' : '([^']+)'/g)).flatMap((m) => [m[1], m[2], m[3]]).filter(Boolean).sort(), ['Change estimate unit', 'Clear estimate', 'Remove cover', 'Set cover', 'Set estimate'], 'rule 3: its transactions carry these five labels and no other')
  t.eq([fieldDef('card', 'cover'), fieldDef('card', 'estimate'), fieldDef('workspace', 'settings').kind], [{ kind: 'string', max: 20 }, { kind: 'number' }, 'json'], 'the registry holds what this module writes: a cover of 20 characters at most, a number, and the settings as one JSON value')
  t.ok(COLORS.every((color) => (color + ' full').length <= fieldDef('card', 'cover').max), 'every colour with " full" after it fits the cover field')
}

// ---- what a cover value means ----
{
  t.eq(COLORS.map((color) => coverOf(color)), COLORS.map((color) => ({ color, full: false })), 'coverOf: each of the nine colour names is a band of that colour')
  t.eq(COLORS.map((color) => coverOf(color + ' full')), COLORS.map((color) => ({ color, full: true })), 'coverOf: the name and " full" is the whole tile in that colour')
  const junk = [null, undefined, '', ' ', 'mauve', 'Green', 'GREEN', ' green', 'green ', 'green  full', 'green full ', 'green FULL', 'full', ' full', 'green full full', 'green;full', 'green\nfull', 'red" onload="x', '<img src=x>', 'javascript:1', 'url(x)', 'constructor', 'toString', '__proto__', 0, 1, true, {}, [], ['green'], { color: 'green' }]
  t.eq(junk.map((value) => coverOf(value)), junk.map(() => null), 'coverOf: anything else is no cover: another word, another case, space around it, two spaces, markup, an address, a number, an object, a name every object has')
}

// ---- setting and removing a cover ----
{
  const { store, fresh, cards } = open()
  const [one, two] = cards
  t.eq([setCover(store, one, { color: 'green' }), cover(store, one), fresh()], [true, 'green', ['local:Set cover']], 'setCover({ color }): the field holds the colour name, in one transaction labelled "Set cover"')
  t.eq([setCover(store, one, { full: true }), cover(store, one), fresh()], [true, 'green full', ['local:Set cover']], 'setCover({ full: true }) keeps the colour and makes it the whole tile: "green full"')
  t.eq([setCover(store, one, { color: 'red' }), cover(store, one)], [true, 'red full'], 'setCover({ color }) on a full cover keeps the size')
  t.eq([setCover(store, one, { full: false }), cover(store, one)], [true, 'red'], 'setCover({ full: false }) is the band again')
  t.eq([setCover(store, one, { color: 'blue', full: true }), cover(store, one)], [true, 'blue full'], 'both at once: one transaction')
  t.eq(fresh(), ['local:Set cover', 'local:Set cover', 'local:Set cover'], 'rule 3: one transaction for each')

  const v = store.version
  t.eq([setCover(store, one, { color: 'blue' }), setCover(store, one, { full: true }), setCover(store, one, { color: 'blue', full: true }), setCover(store, one, {}), setCover(store, one)], [false, false, false, false, false], 'the cover it has, in whole or in part, is nothing to do')
  t.eq([setCover(store, two, { full: true }), setCover(store, two, { full: false }), setCover(store, two, {})], [false, false, false], 'a size for a card without a cover is nothing to do: there is no colour to give it to')
  t.eq(['mauve', 'Green', 'green full', '', null, 7, '<b>', 'constructor'].map((color) => setCover(store, two, { color })), [false, false, false, false, false, false, false, false], 'a colour that is none of the nine is refused: nothing but the nine names ever reaches the field')
  t.eq([store.version, fresh(), cover(store, two)], [v, [], null], 'and none of these made a transaction')

  store.undo()
  t.eq([cover(store, one), fresh()], ['red', ['undo:Set cover']], 'one undo takes the last cover back')
  store.redo()
  t.eq([cover(store, one), fresh()], ['blue full', ['redo:Set cover']], 'and one redo sets it again')

  t.eq([removeCover(store, one), cover(store, one), store.get(one).cover, fresh()], [true, null, undefined, ['local:Remove cover']], 'removeCover clears the field in one transaction labelled "Remove cover"')
  t.eq([removeCover(store, one), removeCover(store, two), fresh()], [false, false, []], 'a card without a cover has nothing to remove: no transaction')
  store.undo()
  t.eq([cover(store, one), fresh()], ['blue full', ['undo:Remove cover']], 'one undo puts the cover back, colour and size')

  // what a hand edit or another version left in the field
  store.tx('by hand', (tx) => tx.update(two, { cover: 'mauve full' }))
  fresh()
  t.eq([coverOf(cover(store, two)), setCover(store, two, { full: false }), cover(store, two)], [null, false, 'mauve full'], 'a field that holds something else is no cover: a size has no colour to go with')
  t.eq([setCover(store, two, { color: 'teal' }), cover(store, two)], [true, 'teal'], 'a colour chosen over it starts as a band: nothing of the old text is carried on')
  store.tx('by hand', (tx) => tx.update(two, { cover: 'x'.repeat(20) }))
  t.eq([removeCover(store, two), cover(store, two)], [true, null], 'removeCover clears whatever the field held')
  fresh()

  // records that have gone, and ids that are none
  store.tx('elsewhere', (tx) => tx.remove(one))
  fresh()
  const gone = [one, 'c_nope', '', null, undefined, 7, 'ws', store.list('list')[0].id]
  t.eq(gone.map((id) => [setCover(store, id, { color: 'green' }), removeCover(store, id)]), gone.map(() => [false, false]), 'rule 2: a card that has gone, an id that is none, and a record that is no card: nothing happens and nothing throws')
  t.eq(fresh(), [], 'and no transaction is made for them')
}

// ---- reading an estimate as it was typed ----
{
  const ok = (value) => ({ ok: true, value })
  t.eq(['3', '0', '2.5', '2,5', '0.25', ',5', '.5', '5.', '5,', '007', '9999', '9999.0', '9999,00', ' 12 ', '12\n', '2\u066b5'].map(parseEstimate), [3, 0, 2.5, 2.5, 0.25, 0.5, 0.5, 5, 5, 7, 9999, 9999, 9999, 12, 12, 2.5].map(ok), 'parseEstimate: digits, with a point or a comma before the decimals as it was typed, space around them left out')
  t.eq(['', '   ', '\n', null, undefined].map(parseEstimate), [null, null, null, null, null].map(ok), 'an empty field means no estimate')
  const bad = ['abc', '3 points', '3h', '-1', '+1', '1e3', '0x10', 'Infinity', 'NaN', '.', ',', '1.2.3', '1,234.5', '1.234,5', '1 000', '१२', '<img src=x onerror=1>']
  t.eq(bad.map((text) => [parseEstimate(text).ok, typeof parseEstimate(text).reason]), bad.map(() => [false, 'string']), 'anything else is refused with a reason: words, a unit, a sign, an exponent, two marks, a space inside, markup. Nothing is guessed')
  t.eq(['1.234', '0,001', '2.500'].map((text) => parseEstimate(text)), [1, 2, 3].map(() => ({ ok: false, reason: 'Use at most two decimals' })), 'more than two decimals are refused, and said so (also "1,234", which one reader means as a thousand and another as a fraction)')
  t.eq(['10000', '9999.01', '9999,5', '123456789012345678901234567890'].map((text) => parseEstimate(text)), [1, 2, 3, 4].map(() => ({ ok: false, reason: 'An estimate can be ' + ESTIMATE_MAX + ' at most' })), 'more than 9999 is refused, and said so')
  t.eq(parseEstimate('x').reason, 'Type a number from 0 to 9999, like 3 or 2.5', 'what is no number at all gets an example')
}

// ---- setting and clearing an estimate ----
{
  const { store, fresh, cards } = open()
  const [one, two] = cards
  t.eq([setEstimate(store, one, 3), est(store, one), fresh()], [true, 3, ['local:Set estimate']], 'setEstimate: the number, in one transaction labelled "Set estimate"')
  t.eq([setEstimate(store, one, 2.25), est(store, one), setEstimate(store, two, 0), est(store, two), estimateOf(store, store.get(two))], [true, 2.25, true, 0, 0], 'decimals are kept as they are, and nought is an estimate like any other')
  fresh()
  const v = store.version
  t.eq([setEstimate(store, one, 2.25), setEstimate(store, two, 0), setEstimate(store, cards[2], null)], [false, false, false], 'the estimate it has, and none for a card that has none, is nothing to do')
  t.eq([-1, -0.01, 10000, 9999.01, NaN, Infinity, -Infinity, '3', '', undefined, true, {}, [3]].map((value) => setEstimate(store, one, value)), new Array(13).fill(false), 'what is no number from 0 to 9999 is refused: a negative one, one too large, no number, a text')
  t.eq([store.version, fresh(), est(store, one)], [v, [], 2.25], 'and none of these made a transaction')
  t.eq([setEstimate(store, one, 9999), setEstimate(store, one, null), est(store, one), store.get(one).estimate, estimateOf(store, store.get(one)), fresh()], [true, true, null, undefined, null, ['local:Set estimate', 'local:Clear estimate']], 'null clears it: one transaction labelled "Clear estimate"')
  store.undo()
  t.eq([est(store, one), fresh()], [9999, ['undo:Clear estimate']], 'one undo puts the number back')
  store.undo()
  t.eq([est(store, one), fresh()], [2.25, ['undo:Set estimate']], 'and one more the number before it')

  store.tx('elsewhere', (tx) => tx.remove(one))
  fresh()
  const gone = [one, 'c_nope', '', null, undefined, 7, 'ws']
  t.eq(gone.map((id) => setEstimate(store, id, 5)), gone.map(() => false), 'rule 2: a card that has gone, an id that is none, a record that is no card: nothing happens and nothing throws')
  t.eq([fresh(), estimateOf(store, null), estimateOf(store, undefined), estimateOf(store, store.get('ws'))], [[], null, null, null], 'no transaction is made for them; estimateOf answers null for no record')
}

// ---- sums ----
{
  const { store, cards } = open()
  const [one, two, three, four] = cards
  const all = () => cards.map((id) => store.get(id)).filter(Boolean)
  t.eq(sumEstimates(store, all()), { count: 0, sum: 0, done: 0 }, 'sumEstimates: no card has an estimate, so the count is 0 (and a list shows no sum)')
  setEstimate(store, one, 0.1)
  setEstimate(store, two, 0.2)
  t.eq([0.1 + 0.2, sumEstimates(store, all())], [0.30000000000000004, { count: 2, sum: 0.3, done: 0 }], '0.1 and 0.2 make 0.3, where plain addition gives 0.30000000000000004')
  setEstimate(store, three, 0.7)
  setCardDone(store, three, true)
  setCardDone(store, one, true)
  t.eq([0.1 + 0.7, sumEstimates(store, all())], [0.7999999999999999, { count: 3, sum: 1, done: 0.8 }], 'done cards count in the sum, and their share is added up as cleanly: 0.8 of 1')
  setEstimate(store, four, 0)
  t.eq(sumEstimates(store, all()), { count: 4, sum: 1, done: 0.8 }, 'an estimate of 0 counts as an estimate and adds nothing')
  const many = []
  store.tx('many', (tx) => {
    const list = store.value(store.get(one), 'list')
    for (let i = 0; i < 300; i++) many.push(tx.create('card', { list, title: 'n' + i, estimate: 0.01 }))
  })
  t.eq([many.reduce((sum) => sum + 0.01, 0) === 3, sumEstimates(store, many.map((id) => store.get(id)))], [false, { count: 300, sum: 3, done: 0 }], 'three hundred cards of 0.01 are 3, exactly')
  store.tx('by hand', (tx) => {
    tx.update(one, { estimate: 1.006 })
    tx.update(two, { estimate: 12345.678 })
  })
  const both = sumEstimates(store, [store.get(one), store.get(two)])
  t.eq([sumEstimates(store, [store.get(one)]).sum, estimateOf(store, store.get(two)), [both.count, both.sum], sumEstimates(store, [])], [1.01, null, [1, 1.01], { count: 0, sum: 0, done: 0 }], 'a number a file brought with more decimals is counted to the hundredth; one larger than the field takes (12345.678) is no estimate, as the field would have refused it: it is not counted')
  store.tx('by hand', (tx) => {
    tx.update(one, { estimate: 1.005 })
    tx.update(two, { estimate: -0.004 })
    tx.update(three, { estimate: 1.006 })
  })
  const read = [one, two, three].map((id) => estimateOf(store, store.get(id)))
  t.eq([read, Object.is(read[1], 0), sumEstimates(store, [one, two, three].map((id) => store.get(id))).sum], [[1, 0, 1.01], true, 2.01], 'estimateOf reads such a number to the hundredth too, so that a tile and the sum never disagree: 1.005, which a number format writes as 1.01, is 1 for both; and what rounds to nought is nought, without a sign')
  // (the text side of X11 found 1e308 from a file shown as the sign of infinity: on the tile, in the field, in the sum)
  store.tx('by hand', (tx) => {
    tx.update(one, { estimate: 1e308 })
    tx.update(two, { estimate: 1e308 })
    tx.update(three, { estimate: -1 })
    tx.update(many[0], { estimate: 9999.004 })
    tx.update(many[1], { estimate: 9999.006 })
  })
  const far = [one, two, three, many[0], many[1]].map((id) => store.get(id))
  t.eq([far.map((card) => estimateOf(store, card)), sumEstimates(store, far), sumEstimates(store, far.slice(0, 3)), far.map((card) => store.value(card, 'estimate'))], [[null, null, null, 9999, null], { count: 1, sum: 9999, done: 0 }, { count: 0, sum: 0, done: 0 }, [1e308, 1e308, -1, 9999.004, 9999.006]], 'what the field would refuse a file cannot bring in either: 1e308, a number below nought and one that is more than 9999 to the hundredth are no estimates. estimateOf answers null for them; a sum counts the others alone and stays a number (two cards of 1e308 added up were the sign of infinity, on the tile and in the sum); 9999.004 is 9999; and the records keep what the file brought, nothing is written to mend them')
  const junk = (value) => estimateOf({ value: () => value }, {})
  t.eq(['NaN', '12', '', NaN, Infinity, -Infinity, true, null, undefined, [3], { valueOf: () => 3 }].map(junk), [null, null, null, null, null, null, null, null, null, null, null], 'and whatever is no number is no estimate: a text (also one that reads as a number, or says NaN), NaN itself, the two infinities, true, nothing, a list, an object')
}

// ---- the unit ----
{
  const { store, fresh } = open()
  t.eq([UNIT_DEFAULT, UNITS, UNIT_MAX, estimateUnit(store), store.value(store.get('ws'), 'settings')], ['points', ['points', 'hours', 'days'], 20, 'points', null], 'a workspace that has chosen no unit counts in points, and holds no setting for it')
  t.eq([setEstimateUnit(store, 'points'), setEstimateUnit(store, ''), setEstimateUnit(store, '   '), setEstimateUnit(store, null), fresh()], [false, false, false, false, []], 'the unit in force, and an empty word (which means the default), is nothing to do: no transaction')
  t.eq([setEstimateUnit(store, '  hours '), estimateUnit(store), store.value(store.get('ws'), 'settings'), fresh()], [true, 'hours', { estimateUnit: 'hours' }, ['local:Change estimate unit']], 'setEstimateUnit: the word, trimmed, is ws.settings.estimateUnit, in one transaction labelled "Change estimate unit"')
  // settings is one JSON value: the keys of others are kept, in both directions
  setArchiveDays(store, 30)
  t.eq([setEstimateUnit(store, 'days'), store.value(store.get('ws'), 'settings'), archiveDays(store)], [true, { archiveDays: 30, estimateUnit: 'days' }, 30], 'the whole settings object is written back with every other key kept: the archive clean-up age stays 30')
  setArchiveDays(store, 90)
  t.eq([estimateUnit(store), store.value(store.get('ws'), 'settings')], ['days', { archiveDays: 90, estimateUnit: 'days' }], 'and the unit stays when another module writes its key the same way')
  fresh()
  store.undo()
  store.undo()
  t.eq([estimateUnit(store), fresh()], ['hours', ['undo:Change archive clean-up', 'undo:Change estimate unit']], 'one undo of the unit takes it back')
  t.eq([setEstimateUnit(store, ''), estimateUnit(store), store.value(store.get('ws'), 'settings').estimateUnit], [true, 'points', 'points'], 'an empty word sets the default again')
  t.eq([setEstimateUnit(store, 'story\n  points'), estimateUnit(store)], [true, 'story points'], 'a unit is one line: space of any kind inside it is one space')
  const long = 'x'.repeat(19) + '\ud83d\ude00' + 'tail'
  t.eq([setEstimateUnit(store, long), estimateUnit(store), estimateUnit(store).isWellFormed()], [true, 'x'.repeat(19), true], 'a longer word is cut to 20 characters, and never through the middle of a character')
  const hostile = '<img src=x onerror="window.__pwned=1">'
  t.eq([setEstimateUnit(store, hostile), estimateUnit(store)], [true, hostile.slice(0, 20)], 'markup is a word like any other: text, cut to length')

  // what a hand edit or another version left in the settings
  const held = (settings) => {
    store.tx('by hand', (tx) => tx.update('ws', { settings }))
    return estimateUnit(store)
  }
  t.eq([held({ estimateUnit: 7 }), held({ estimateUnit: '' }), held({ estimateUnit: '   ' }), held({ estimateUnit: null }), held({ estimateUnit: ['hours'] }), held({ estimateUnit: { a: 1 } }), held([1, 2]), held('hours'), held(7), held(null), held({})], new Array(11).fill('points'), 'settings that hold no usable word read as points: a number, an empty text, a list, an object; settings that are no object at all')
  t.eq([held({ estimateUnit: ' T-shirt\tsizes ' + 'y'.repeat(40) }), held({ estimateUnit: 'ünïts ✓' })], ['T-shirt sizes yyyyyy', 'ünïts ✓'], 'a word that came with a file is read the same way: one line, 20 characters at most')
  store.tx('by hand', (tx) => tx.update('ws', { settings: [1, 2] }))
  t.eq([setEstimateUnit(store, 'hours'), store.value(store.get('ws'), 'settings')], [true, { estimateUnit: 'hours' }], 'settings that are no object are replaced by one that holds the unit')
  t.eq(['5 points', '5 Ann \u202egnp.exe', '5 \u2067a\u202eb', '5 \u202ea\u202c', '5 \u2066\u202eab\u2069', '5 a\u202c\u2069b'].map(closedUnit), ['5 points', '5 Ann \u202egnp.exe\u202c', '5 \u2067a\u202eb\u202c\u2069', '5 \u202ea\u202c', '5 \u2066\u202eab\u2069', '5 a\u202c\u2069b'], 'closedUnit: a unit that leaves a mark open which turns the direction of writing (U+202E, an isolate) gets it closed where the unit ends, innermost first, so that the sentence after it is not turned; what the unit closed itself, and a closing mark that closes nothing, stay as they are; a unit without such marks comes back untouched')
  t.eq([withUnit('3', 3, 'points'), withUnit('1', 1, 'points'), withUnit('1', 1, 'hours'), withUnit('1', 1, 'days'), withUnit('0', 0, 'points'), withUnit('1.5', 1.5, 'hours'), withUnit('1', 1, 'story points'), withUnit('1', 1, 'kudos'), withUnit('1', 1, 's')], ['3 points', '1 point', '1 hour', '1 day', '0 points', '1.5 hours', '1 story points', '1 kudos', '1 s'], 'withUnit: "1 point", "1 hour", "1 day" for exactly one of the units offered; a word the workspace made up is never bent')
}

// ---- a read-only store ----
{
  let ms = Date.UTC(2026, 11, 24, 9)
  const now = () => (ms += 1000)
  const data = (() => {
    const { store, cards } = open()
    setCover(store, cards[0], { color: 'green', full: true })
    setEstimate(store, cards[0], 5)
    setEstimateUnit(store, 'hours')
    return { data: store.data(), id: cards[0] }
  })()
  const store = createStore({ data: data.data, clock: createClock({ now, client: 'm8ro' }), now, rand: () => 0.5, readonly: true })
  t.eq([coverOf(cover(store, data.id)), estimateOf(store, store.get(data.id)), estimateUnit(store), sumEstimates(store, [store.get(data.id)])], [{ color: 'green', full: true }, 5, 'hours', { count: 1, sum: 5, done: 0 }], 'a read-only store is read as any other: cover, estimate, unit and sum')
  t.throws(() => setCover(store, data.id, { color: 'red' }), 'E_READONLY', 'setCover on a read-only store throws what store.tx throws: E_READONLY (the interface says so in a toast)')
  t.throws(() => removeCover(store, data.id), 'E_READONLY', 'removeCover too')
  t.throws(() => setEstimate(store, data.id, 1), 'E_READONLY', 'setEstimate too')
  t.throws(() => setEstimateUnit(store, 'days'), 'E_READONLY', 'setEstimateUnit too')
  t.eq([setCover(store, data.id, { color: 'green' }), setEstimate(store, data.id, 5), setEstimateUnit(store, 'hours')], [false, false, false], 'what is nothing to do stays nothing to do there: no transaction is tried')
}

t.done()
