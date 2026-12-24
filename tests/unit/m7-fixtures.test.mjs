// M7: the fixture generator (tests/lib/fixtures.mjs) that the scale test (spec 16.3 test 22) and other tests use.
// Proves that what it generates is filled, canonical data that loading leaves alone (R8 to R10: nothing to
// normalise, nothing quarantined, nothing to fill), that it has the promised shape, and that one seed always
// gives the same data.
import { suite } from '../lib/assert.mjs'
import { bigWorkspace, mergeVariant, smallWorkspace } from '../lib/fixtures.mjs'
import { createClock, isStamp, makeStamp, stampTime } from '../../src/core/clock.js'
import { contentKey, parseDataText, serializeData } from '../../src/core/format.js'
import { mergeData } from '../../src/core/merge.js'
import { fillMissing, normaliseData } from '../../src/core/normalise.js'
import { recordLine } from '../../src/core/record.js'
import { compareRecords } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m7-fixtures')
const HEADER_KEYS = ['docId', 'format', 'hlc', 'quarantine', 'records', 'rev', 'savedAt', 'savedBy', 'schema']
const NOW = Date.UTC(2026, 11, 1)

const count = (data, type, deleted) => data.records.filter((rec) => rec.type === type && (rec.deleted === true) === deleted).length
const live = (data, type) => data.records.filter((rec) => rec.type === type && rec.deleted !== true)

function storeOf(data, at = NOW + 1000) {
  let n = 0
  const rand = () => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648)
  const now = () => at
  return createStore({ data, clock: createClock({ now, client: 'test' }), now, rand })
}

/** Every stamp of a record: `c` and the values of `fu`. */
function stampsOf(rec) {
  return [rec.c].concat(rec.fu ? Object.values(rec.fu) : [])
}

/** What loading must leave alone, checked on any generated workspace. */
function checkLoads(name, data, latest = NOW) {
  const text = serializeData(data)
  const raw = parseDataText(text)
  const res = normaliseData(raw)
  t.eq([res.changed, res.problems.length, res.data.quarantine.length], [false, 0, 0], name + ': R8, R9 normaliseData accepts it with changed false and nothing quarantined')
  t.eq(fillMissing(res.data, makeStamp(NOW + 1000, 0, 'test')).changed, false, name + ': R10 fillMissing has nothing to fill (every record has c, every ordered record has pos)')
  t.ok(serializeData(res.data) === text, name + ': F8 to F12 the data text survives parse, normalise and serialise character for character')
  t.ok(contentKey(res.data) === contentKey(data), name + ': F13 the content read back from the text is the content generated')
  t.eq(Object.keys(data).sort(), HEADER_KEYS, name + ': the data has the header keys, records and quarantine and nothing else')
  t.eq([data.format, data.schema, typeof data.docId, Number.isInteger(data.rev), isStamp(data.hlc)], ['planfile', SCHEMA, 'string', true, true], name + ': F12 the header is a saved workspace\'s: format, schema, a docId, a rev, an hlc')
  let ordered = true
  for (let i = 1; i < data.records.length; i++) if (compareRecords(data.records[i - 1], data.records[i]) >= 0) ordered = false
  t.ok(ordered, name + ': F9 records are in registry order, then by id, without repeats')
  t.ok(data.records.every((rec) => Object.isFrozen(rec) && recordLine(rec) === JSON.stringify(rec).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')), name + ': F10, F11 every record is a canonical frozen record')
  let high = ''
  let allStamps = true
  for (const rec of data.records) {
    for (const s of stampsOf(rec)) {
      if (!isStamp(s)) allStamps = false
      else if (s > high) high = s
    }
  }
  t.ok(allStamps && data.hlc === high, name + ': R2 every stamp is a stamp and hlc is the highest of them', high + ' / ' + data.hlc)
  t.ok(stampTime(high) <= latest, name + ': no stamp is later than the fixture\'s point in time (R4: no clock skew)', new Date(stampTime(high)).toISOString())
  return text
}

/** The promises about cards, numbers and tombstones. */
function checkShape(name, data, want) {
  const store = storeOf(data)
  const cards = live(data, 'card')
  const lists = live(data, 'list')
  t.eq([count(data, 'board', false), lists.length, cards.length, count(data, 'label', false), count(data, 'check', false)], [want.boards, want.lists, want.cards, want.labels, want.checks], name + ': ' + want.boards + ' boards, ' + want.lists + ' lists, ' + want.cards + ' live cards, ' + want.labels + ' labels, ' + want.checks + ' live checklist items')
  const tombstones = data.records.filter((rec) => rec.deleted === true)
  t.eq([tombstones.length, tombstones.every((rec) => rec.type === 'card' || rec.type === 'check')], [want.tombstones, true], name + ': ' + want.tombstones + ' tombstones, all of them cards and checklist items')
  t.eq([store.list('card').length, store.list('check').length, store.orphans().length, store.problems.length], [want.cards, want.checks, 0, 0], name + ': R11 a store built from it lists every live card and checklist item: no orphans, no problems')
  const perList = lists.map((l) => store.children(l.id, 'card').length)
  const floor = Math.floor(want.cards / want.lists)
  const even = want.uneven || perList.every((n) => n === floor || n === floor + 1)
  t.ok(even && perList.reduce((a, b) => a + b, 0) === want.cards, name + ': the live cards are spread ' + (want.uneven ? '' : 'evenly ') + 'over the lists', JSON.stringify(perList.slice(0, 12)))
  const boards = store.list('board').map((b) => store.children(b.id, 'list').length)
  t.ok(boards.every((n) => n >= 1) && boards.reduce((a, b) => a + b, 0) === want.lists, name + ': every board has lists')
  const nums = data.records.filter((rec) => rec.type === 'card').map((rec) => rec.num)
  const ws = data.records.find((rec) => rec.id === 'ws')
  t.eq([new Set(nums).size, Math.max(...nums), ws.cardSeq], [nums.length, nums.length, nums.length], name + ': 7.8 card numbers are 1 to n without repeats and ws.cardSeq is the last one handed out')
  t.eq(store.repairNumbers(), 0, name + ': R14 there are no duplicate numbers to repair')
  const pos = lists.every((l) => {
    const kids = store.children(l.id, 'card')
    return kids.every((c, i) => i === 0 || kids[i - 1].pos < c.pos)
  })
  t.ok(pos, name + ': 7.3 the cards of a list have distinct ordering keys')
  const labelIds = new Set(live(data, 'label').map((l) => l.id))
  const labelled = cards.every((c) => !c.labels || (c.labels.length >= 1 && c.labels.length <= 3 && c.labels.every((id) => labelIds.has(id))))
  t.ok(labelled, name + ': a card has 0 to 3 labels, all of them existing label records')
  const deadCards = new Set(data.records.filter((rec) => rec.type === 'card' && rec.deleted === true).map((rec) => rec.id))
  const liveCards = new Set(cards.map((c) => c.id))
  t.ok(data.records.every((rec) => rec.type !== 'check' || (rec.deleted === true ? liveCards.has(rec.card) || deadCards.has(rec.card) : liveCards.has(rec.card))), name + ': 7.7 a live checklist item is on a live card; a deleted card took its items with it')
  return store
}

// ---- the small workspace ----
const small = smallWorkspace(1)
checkLoads('small', small)
checkShape('small', small, { boards: 2, lists: 5, cards: 30, labels: 6, checks: 12, tombstones: 4 })
t.ok(serializeData(smallWorkspace(1)) === serializeData(small), 'small: the same seed gives the same data text')
t.ok(serializeData(smallWorkspace(2)) !== serializeData(small), 'small: another seed gives other data')
t.ok(serializeData(smallWorkspace()) === serializeData(small), 'small: the seed defaults to 1')
t.eq(Array.from(new Set([3, 4, 5, 6, 7].map((seed) => normaliseData(parseDataText(serializeData(smallWorkspace(seed)))).changed))), [false], 'small: seeds 3 to 7 load unchanged as well')

// ---- the scale workspace of spec 16.3 test 22 ----
const started = Date.now()
const big = bigWorkspace()
const madeIn = Date.now() - started
const bigText = checkLoads('big', big)
checkShape('big', big, { boards: 20, lists: 200, cards: 20000, labels: 20, checks: 5000, tombstones: 300 })
console.log('# big: generated in ' + madeIn + ' ms; ' + big.records.length + ' records; data text ' + bigText.length + ' characters, ' + Buffer.byteLength(bigText) + ' bytes as UTF-8')
t.ok(bigText === serializeData(bigWorkspace({ boards: 20, lists: 200, cards: 20000, seed: 1 })), 'big: deterministic: the defaults are 20 boards, 200 lists, 20,000 cards, seed 1, and give the same text every time')
t.ok(bigText !== serializeData(bigWorkspace({ seed: 2 })), 'big: another seed gives other data')

const bigCards = live(big, 'card')
const titles = bigCards.map((c) => c.title.length)
t.eq([Math.min(...titles) >= 20, Math.max(...titles) <= 80, bigCards.every((c) => c.title === c.title.trim())], [true, true, true], 'big: titles are 20 to 80 characters, without surrounding whitespace')
const descs = bigCards.filter((c) => c.desc !== undefined).map((c) => c.desc.length)
t.ok(descs.length > 20000 * 0.3 && descs.length < 20000 * 0.37 && Math.min(...descs) >= 100 && Math.max(...descs) <= 600, 'big: about a third of the cards have a description of 100 to 600 characters', descs.length + ' descriptions, ' + Math.min(...descs) + ' to ' + Math.max(...descs))
const share = (fn) => bigCards.filter(fn).length / bigCards.length
const shares = { labels: share((c) => c.labels), due: share((c) => c.due), done: share((c) => c.done === true), edited: share((c) => c.fu) }
t.ok(shares.labels > 0.5 && shares.labels < 0.7 && shares.due > 0.2 && shares.due < 0.3 && shares.done > 0.25 && shares.done < 0.35 && shares.edited > 0.3, 'big: labels on most cards, due dates on some, done flags on some, later edits (fu) on many', JSON.stringify(shares))
t.ok(bigCards.every((c) => (c.done === true) === (typeof c.doneAt === 'string')), 'big: a done card says when (doneAt), and only a done card does')
t.ok(/\\u003c/.test(bigText) && /[^\u0000-\u007f]/.test(bigText), 'big: F4 the text holds escaped `<` and characters outside ASCII')
const withChecks = new Set(live(big, 'check').map((k) => k.card)).size
t.ok(withChecks > 1000 && withChecks < 2500, 'big: the 5,000 checklist items are spread over many cards', String(withChecks))

// ---- other sizes, and the knobs the scale test uses ----
const heavy = bigWorkspace({ boards: 3, lists: 12, cards: 600, seed: 5, desc: { share: 1, min: 900, max: 1000 } })
checkLoads('heavy', heavy)
const heavyDescs = live(heavy, 'card').map((c) => (c.desc || '').length)
t.ok(heavyDescs.length === 600 && Math.min(...heavyDescs) >= 900 && Math.max(...heavyDescs) <= 1000, 'desc: { share, min, max } sets how many cards have a description and how long it is')
const uneven = bigWorkspace({ boards: 3, lists: 7, cards: 100, seed: 9 })
checkLoads('uneven', uneven)
checkShape('uneven', uneven, { boards: 3, lists: 7, cards: 100, labels: 20, checks: 25, tombstones: 2 })
const moved = bigWorkspace({ boards: 1, lists: 1, cards: 5, seed: 1, now: NOW + 86400000 })
t.ok(stampTime(moved.hlc) > NOW - 86400000 * 60 && serializeData(moved) !== serializeData(bigWorkspace({ boards: 1, lists: 1, cards: 5, seed: 1 })), '`now` moves every stamp')
// R12: the tombstones of a fixture must not come and go with the calendar
const YEAR = 365 * 86400000
const kept = storeOf(bigWorkspace({ boards: 2, lists: 4, cards: 200, seed: 4 }), NOW + 10 * YEAR)
const dropped = storeOf(bigWorkspace({ boards: 2, lists: 4, cards: 200, seed: 4, purgeDays: 0 }), NOW)
const dated = bigWorkspace({ boards: 2, lists: 4, cards: 200, seed: 4, purgeDays: null })
t.eq([kept.get('ws').settings, kept.maintain(), kept.data().records.filter((rec) => rec.deleted === true).length], [{ purgeDays: 36500 }, 0, 3], 'R12 by default ws.settings.purgeDays is 36,500: maintenance ten years on still purges no tombstone')
t.eq([dropped.get('ws').settings, dropped.maintain(), dropped.data().records.filter((rec) => rec.deleted === true).length, dropped.list('card').length], [{ purgeDays: 0 }, 3, 0, 200], 'R12 with purgeDays 0 maintenance purges every tombstone at once, and no live card')
t.eq([dated.records.find((rec) => rec.id === 'ws').settings, storeOf(dated, NOW).maintain(), storeOf(dated, NOW + YEAR).maintain()], [undefined, 0, 3], 'R12 with purgeDays null there is no setting: the engine\'s 90 days decide, by the date')
checkLoads('purgeDays 0', bigWorkspace({ boards: 2, lists: 4, cards: 200, seed: 4, purgeDays: 0 }))
const empty = bigWorkspace({ boards: 0, lists: 0, cards: 0, labels: 0 })
t.eq([empty.records.length, normaliseData(parseDataText(serializeData(empty))).changed], [1, false], 'no boards, lists, cards or labels: only the workspace record, and it loads unchanged')

// ---- mergeVariant: the same workspace as another device left it ----
const other = mergeVariant(big)
checkLoads('variant', other, NOW + 3600000) // its 1,000 changes come one a second, starting a minute after the original's hlc
const otherStore = checkShape('variant', other, { boards: 20, lists: 200, cards: 20500, labels: 20, checks: 5000, tombstones: 300, uneven: true })
t.eq(otherStore.header.rev, big.rev + 1, 'variant: the header is a later save\'s (rev one higher)')
const before = new Map(big.records.map((rec) => [rec.id, rec]))
const edited = other.records.filter((rec) => rec.type === 'card' && before.has(rec.id) && before.get(rec.id) !== rec)
const fresh = other.records.filter((rec) => !before.has(rec.id))
t.eq([edited.length, fresh.length, fresh.every((rec) => rec.type === 'card' && rec.c > big.hlc)], [500, 500, true], 'variant: 500 cards edited and 500 added, the rest are the very same record objects')
t.ok(edited.every((rec) => Object.values(rec.fu).some((s) => s > big.hlc)), 'variant: every edit is stamped later than anything in the original')
const merged = mergeData(big, other)
const flipped = mergeData(other, big)
t.ok(contentKey(merged.data) === contentKey(other) && contentKey(flipped.data) === contentKey(other), 'variant: G7 merging the original and the variant, either way round, gives the variant\'s content')
t.ok(serializeData(merged.data) === serializeData(other), 'variant: G5 with its larger rev and hlc, the merged data text is the variant\'s data text')
t.eq([merged.report.onlyB.length, merged.report.onlyA.length, new Set(merged.report.changes.map((c) => c.id)).size], [500, 0, 501], 'variant: G8 the report names the 500 new cards and the 500 edited ones (and the workspace record\'s counter)')
t.ok(serializeData(mergeVariant(big)) === serializeData(other) && serializeData(mergeVariant(big, { seed: 3 })) !== serializeData(other), 'variant: deterministic for a seed')
const tiny = mergeVariant(small, { changed: 3, added: 2 })
checkLoads('small variant', tiny, NOW + 3600000)
t.eq([live(tiny, 'card').length, tiny.records.find((rec) => rec.id === 'ws').cardSeq], [32, small.records.find((rec) => rec.id === 'ws').cardSeq + 2], 'variant of the small workspace: 2 cards more and the counter follows')

t.done()
