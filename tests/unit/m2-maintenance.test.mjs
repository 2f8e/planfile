// M2: maintenance and card numbers. Rules R12 (purge), R13 (archive clean-up), R14 (number repair) and
// spec 7.8 (numbering on create).
import { suite } from '../lib/assert.mjs'
import { DAY_MS, createClock, makeStamp } from '../../src/core/clock.js'
import { contentKey, emptyData, serializeData } from '../../src/core/format.js'
import { diffData, mergeData } from '../../src/core/merge.js'
import { canonRecord, stampOf } from '../../src/core/record.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m2-maintenance')
const T0 = Date.UTC(2026, 11, 24)
const LONG_AGO = makeStamp(T0 - 400 * DAY_MS, 0, 'bbbb')

/** mulberry32: a seeded stand-in for Math.random. */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = Math.imul(s ^ (s >>> 15), s | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** A store with a clock the test controls and a list of every event it emitted. */
function world(opts = {}) {
  const time = { ms: opts.at === undefined ? T0 : opts.at }
  const now = () => time.ms
  const clock = createClock({ now, client: opts.client || 'aaaa' })
  const store = createStore({ data: opts.data || emptyData(SCHEMA), clock, now, rand: seeded(opts.seed === undefined ? 3 : opts.seed) })
  const events = []
  store.subscribe((ev) => events.push(ev))
  return { store, clock, time, events }
}

const ids = (list) => list.map((r) => r.id)
const rec = (fields) => canonRecord({ c: LONG_AGO, ...fields })
const ago = (days, extraMs = 0) => makeStamp(T0 - days * DAY_MS - extraMs, 0, 'bbbb')
const iso = (daysAgo, extraMs = 0) => new Date(T0 - daysAgo * DAY_MS - extraMs).toISOString()
/** A workspace with one board and one list, the given settings, and the given records. */
function workspace(settings, ...records) {
  const data = emptyData(SCHEMA)
  data.docId = 'w_maintain'
  data.records = [
    rec({ id: 'ws', type: 'workspace', name: 'W', cardSeq: 50, settings }),
    rec({ id: 'b_1', type: 'board', name: 'B', pos: 'a0' }),
    rec({ id: 'l_1', type: 'list', board: 'b_1', name: 'L', pos: 'a0' }),
    ...records,
  ]
  return data
}
let posCount = 0
const card = (id, fields) => rec({ id, type: 'card', list: 'l_1', title: id, pos: 'a' + (posCount++ % 10), ...fields })
/** A card deleted `days` (and `extraMs`) ago. */
const tomb = (id, days, extraMs) => card(id, { deleted: true, fu: { deleted: ago(days, extraMs) } })
const has = (w, id) => w.store.get(id, { deleted: true }) !== undefined
const live = (w, id) => w.store.get(id) !== undefined

// ---------------------------------------------------------------------------------------------------------
// R12: purge
// ---------------------------------------------------------------------------------------------------------
{
  const data = workspace(
    null,
    card('c_live', {}),
    tomb('c_91', 91),
    tomb('c_90_and_a_bit', 90, 1),
    tomb('c_90_exactly', 90),
    tomb('c_89', 89),
    tomb('c_10', 10),
    card('c_born_deleted_old', { deleted: true, c: ago(100) }),
    card('c_born_deleted_new', { deleted: true, c: ago(10) }),
    card('c_old_but_deleted_lately', { c: ago(300), deleted: true, fu: { deleted: ago(5) } }),
    card('c_edited_lately_deleted_long_ago', { deleted: true, title: 'edited', fu: { deleted: ago(200), title: ago(1) } }),
    rec({ id: 'l_old', type: 'list', board: 'b_1', name: 'old tombstone', pos: 'a1', deleted: true, fu: { deleted: ago(120) } }),
    rec({ id: 'c_under', type: 'card', list: 'l_old', title: 'live under a purged list', pos: 'a0' }),
    rec({ id: 'k_old', type: 'check', card: 'c_91', text: 'check of a purged card', pos: 'a0', deleted: true, fu: { deleted: ago(91) } }),
    rec({ id: 't_old', type: 'label', name: 'old label', deleted: true, fu: { deleted: ago(95) } }),
    rec({ id: 'q_old', type: 'quux', anything: 1, deleted: true, fu: { deleted: ago(1000) } }),
    rec({ id: 'q_new', type: 'quux', anything: 2, deleted: true, fu: { deleted: ago(1) } }),
    rec({ id: 'q_live', type: 'quux', anything: 3 }),
  )
  const purged = ['c_91', 'c_90_and_a_bit', 'c_born_deleted_old', 'c_edited_lately_deleted_long_ago', 'l_old', 'k_old', 't_old', 'q_old']
  const kept = ['c_live', 'c_90_exactly', 'c_89', 'c_10', 'c_born_deleted_new', 'c_old_but_deleted_lately', 'c_under', 'q_new', 'q_live', 'ws', 'b_1', 'l_1']
  const w = world({ data })
  const before = w.store.data()
  const victims = new Map(purged.map((id) => [id, w.store.get(id, { deleted: true })]))
  const peek = w.clock.peek()
  const n = w.store.maintain()
  t.eq(n, purged.length, 'R12 maintain returns the number of records it purged')
  t.eq(purged.map((id) => has(w, id)), purged.map(() => false), 'R12 a record deleted more than purgeDays ago (default 90) is removed from the data')
  t.eq(kept.map((id) => has(w, id)), kept.map(() => true), 'R12 everything else stays: live records of any age and younger tombstones')
  t.eq([has(w, 'c_90_and_a_bit'), has(w, 'c_90_exactly')], [false, true], 'R12 "more than": a tombstone of 90 days and 1 ms goes, one of exactly 90 days stays')
  t.eq([has(w, 'c_born_deleted_old'), has(w, 'c_born_deleted_new')], [false, true], 'R12 a deletion without its own stamp is as old as the record (the effective stamp is c)')
  t.eq([has(w, 'c_old_but_deleted_lately'), has(w, 'c_edited_lately_deleted_long_ago')], [true, false], 'R12 the age is that of the `deleted` stamp, not of the record or of its other fields')
  t.eq([has(w, 'q_old'), has(w, 'q_new'), has(w, 'q_live')], [false, true, true], 'R12 R1 records of unknown types are purged by the same rule')
  t.eq([has(w, 'l_old'), live(w, 'c_under'), ids(w.store.orphans())], [false, true, ['c_under']], 'R12 a purge takes the tombstone only; a live record under it stays, as an orphan')
  t.eq(w.events.length, 1, 'R12 the purge is one event')
  t.eq([w.events[0].origin, w.events[0].changes.map((c) => c.kind).every((k) => k === 'purge')], ['maintenance', true], 'R12 T4 with origin maintenance and kind purge for every record')
  t.eq(w.events[0].changes, diffData(before, w.store.data()), 'R12 the event is exactly diffData(before, after)')
  const ch = w.events[0].changes.find((c) => c.id === 'c_91')
  t.ok(ch.before === victims.get('c_91') && ch.after === null && ch.type === 'card', 'R12 a purge change carries the record that went and no after')
  t.eq(w.store.data().records.map((r) => r.id).filter((id) => purged.includes(id)), [], 'R12 data() no longer holds the purged records')
  t.ok(!serializeData(w.store.data()).includes('"c_91"'), 'R12 nor does the data text')
  t.eq(ids(w.store.list('card', { deleted: 'only' })).sort(), ['c_10', 'c_89', 'c_90_exactly', 'c_born_deleted_new', 'c_old_but_deleted_lately'], 'R12 T5 the type index forgets purged records')
  t.eq(ids(w.store.list('card', { where: { list: 'l_1' }, deleted: 'only' })).length, 5, 'R12 T5 the ref index forgets them too')
  t.eq(ids(w.store.list('check', { where: { card: 'c_91' }, deleted: true, orphans: true })), [], 'R12 T5 no index entry is left behind')
  t.eq(w.clock.peek(), peek, 'R12 T2 a purge writes no field, so it issues no stamp')
  t.eq([w.store.version, w.store.canUndo, w.store.canRedo], [1, false, false], 'R12 a purge raises the version and is not undoable')
  t.eq(w.store.contentKey(), contentKey(w.store.data()), 'R12 the content key follows')

  w.events.length = 0
  t.eq([w.store.maintain(), w.events.length, w.store.version], [0, 0, 1], 'R12 T2 maintain with nothing to do returns 0, emits nothing and raises no version')
  w.time.ms += 2 * DAY_MS
  t.eq(w.store.maintain(), 2, 'R12 two days later the tombstones of 89 and of exactly 90 days are old enough')
  t.eq([has(w, 'c_89'), has(w, 'c_90_exactly'), has(w, 'c_10')], [false, false, true], 'R12 and only those')
}
{
  // settings.purgeDays
  const tombs = () => [tomb('c_8', 8), tomb('c_6', 6), tomb('c_100', 100), tomb('c_400', 400), card('c_live', {})]
  const run = (settings) => {
    const w = world({ data: workspace(settings, ...tombs()) })
    const n = w.store.maintain()
    return [n, ['c_6', 'c_8', 'c_100', 'c_400', 'c_live'].filter((id) => has(w, id))]
  }
  t.eq(run({ purgeDays: 7 }), [3, ['c_6', 'c_live']], 'R12 settings.purgeDays = 7: tombstones older than a week go')
  t.eq(run({ purgeDays: 365 }), [1, ['c_6', 'c_8', 'c_100', 'c_live']], 'R12 settings.purgeDays = 365: only the tombstone of 400 days goes')
  t.eq(run({ purgeDays: 7.5 }), [3, ['c_6', 'c_live']], 'R12 purgeDays may be a fraction of a day')
  t.eq(run({ purgeDays: 0 }), [4, ['c_live']], 'R12 purgeDays = 0 purges every tombstone older than now')
  t.eq(run(null), [2, ['c_6', 'c_8', 'c_live']], 'R12 without settings the default is 90 days')
  t.eq(run({ archiveDays: 5 }), [2, ['c_6', 'c_8', 'c_live']], 'R12 settings without purgeDays use the default')
  t.eq(run({ purgeDays: 'soon' }), [2, ['c_6', 'c_8', 'c_live']], 'R12 a purgeDays that is not a number counts as unset')
  t.eq(run({ purgeDays: -1 }), [2, ['c_6', 'c_8', 'c_live']], 'R12 a negative purgeDays counts as unset')
  t.eq(run([7]), [2, ['c_6', 'c_8', 'c_live']], 'R12 settings that are not an object count as unset')
  t.eq(run({ purgeDays: 7, somethingElse: true }), [3, ['c_6', 'c_live']], 'R12 unknown settings do no harm')
}
{
  // the whole life of a deletion made through the store, cascade included
  const w = world()
  const f = w.store.tx('seed', (x) => {
    const b = x.create('board', { name: 'B' })
    const l = x.create('list', { board: b, name: 'L' })
    const c = x.create('card', { list: l, title: 'C' })
    const k = x.create('check', { card: c, text: 'K' })
    const keep = x.create('card', { list: l, title: 'keep' })
    return { b, l, c, k, keep }
  })
  w.time.ms += DAY_MS
  w.store.tx('Remove card', (x) => x.remove(f.c))
  t.eq(w.store.maintain(), 0, 'R12 a fresh tombstone is not purged')
  w.time.ms += 89 * DAY_MS
  t.eq(w.store.maintain(), 0, 'R12 nor after 89 days')
  w.time.ms += DAY_MS + 1
  w.events.length = 0
  t.eq(w.store.maintain(), 2, 'R12 after more than 90 days the card and the check deleted with it are purged')
  t.eq([has(w, f.c), has(w, f.k), live(w, f.keep)], [false, false, true], 'R12 both are gone, the other card is not')
  t.eq(w.events[0].changes.map((c) => [c.type, c.kind]), [['card', 'purge'], ['check', 'purge']], 'R12 T4 the changes come in file order')
  t.eq(w.store.canUndo, true, '(set-up) the removal is still on the undo stack')
  t.eq(w.store.undo(), { applied: 0, skipped: 2 }, 'R12 T6 undoing the removal of records that were purged since skips them')
  t.eq([has(w, f.c), has(w, f.k)], [false, false], 'R12 a purged record does not come back through undo')
  t.eq(w.store.undo(), { applied: 3, skipped: 2 }, 'R12 T6 the step that made them still undoes the rest: board, list and the other card')
  t.eq([live(w, f.b), live(w, f.l), live(w, f.keep), w.store.get('ws').cardSeq], [false, false, false, 2], 'R12 T6 those are undone; the card counter is no part of the step and stays')

  // a deleted workspace record is never purged: without it the workspace has no name and no counter
  const data = workspace(null)
  data.records[0] = rec({ id: 'ws', type: 'workspace', name: 'W', cardSeq: 50, deleted: true, fu: { deleted: ago(500) } })
  const w2 = world({ data })
  t.eq([w2.store.maintain(), has(w2, 'ws')], [0, true], 'R12 the workspace record is never purged, even when a hand edit marked it deleted')
}

// ---------------------------------------------------------------------------------------------------------
// R13: archive clean-up
// ---------------------------------------------------------------------------------------------------------
{
  const cards = () => [
    card('c_old', { archived: true, archivedAt: iso(31), desc: 'kept in the tombstone' }),
    card('c_edge', { archived: true, archivedAt: iso(30) }),
    card('c_edge_plus', { archived: true, archivedAt: iso(30, 1) }),
    card('c_new', { archived: true, archivedAt: iso(29) }),
    card('c_no_date', { archived: true }),
    card('c_not_archived', { archivedAt: iso(500) }),
    card('c_plain', {}),
    card('c_dead', { archived: true, archivedAt: iso(500), deleted: true, fu: { deleted: ago(10) } }),
    rec({ id: 'k_old', type: 'check', card: 'c_old', text: 'goes with its card', pos: 'a0' }),
    rec({ id: 'm_old', type: 'comment', card: 'c_old', body: 'goes with its card' }),
    rec({ id: 'n_old', type: 'link', from: 'c_plain', to: 'c_old' }),
    rec({ id: 'k_new', type: 'check', card: 'c_new', text: 'stays', pos: 'a0' }),
  ]
  const w = world({ data: workspace({ archiveDays: 30 }, ...cards()) })
  const dead = w.store.get('c_dead', { deleted: true })
  const before = w.store.data()
  const n = w.store.maintain()
  const s = w.clock.peek()
  t.eq(n, 5, 'R13 maintain returns the number of records it deleted: two cards and what three of them contained')
  t.eq(['c_old', 'c_edge_plus', 'k_old', 'm_old', 'n_old'].map((id) => [live(w, id), has(w, id)]), [[false, true], [false, true], [false, true], [false, true], [false, true]], 'R13 with archiveDays above 0, a card archived longer ago than that is deleted, with its checks, comments and links')
  t.eq([live(w, 'c_edge'), live(w, 'c_edge_plus')], [true, false], 'R13 "older than": archived exactly 30 days ago stays, 30 days and 1 ms goes')
  t.eq(['c_edge', 'c_new', 'c_no_date', 'c_not_archived', 'c_plain', 'k_new'].map((id) => live(w, id)), [true, true, true, true, true, true], 'R13 younger archived cards, cards without archivedAt and cards that are not archived stay')
  t.ok(w.store.get('c_dead', { deleted: true }) === dead, 'R13 a card that is already deleted is left as it is')
  const gone = w.store.get('c_old', { deleted: true })
  t.eq([gone.deleted, gone.title, gone.desc, gone.archived, stampOf(gone, 'deleted')], [true, 'c_old', 'kept in the tombstone', true, s], 'R13 the card is deleted like any other: a tombstone with all its fields and a fresh stamp')
  t.eq(stampOf(w.store.get('k_old', { deleted: true }), 'deleted'), s, 'R13 T2 the cascade carries the same stamp')
  t.eq([w.events.length, w.events[0].origin, w.events[0].changes.map((c) => c.kind)], [1, 'maintenance', ['delete', 'delete', 'delete', 'delete', 'delete']], 'R13 T4 one event with origin maintenance and kind delete')
  t.eq(w.events[0].changes, diffData(before, w.store.data()), 'R13 the event is exactly diffData(before, after)')
  t.eq([w.store.canUndo, w.store.canRedo], [false, false], 'R13 the clean-up is not undoable')
  w.events.length = 0
  t.eq([w.store.maintain(), w.events.length], [0, 0], 'R13 a second run finds nothing more')
  w.store.tx('Restore', (x) => x.restore('c_old'))
  t.eq(['c_old', 'k_old', 'm_old', 'n_old'].map((id) => live(w, id)), [true, true, true, true], 'R13 7.7 a card deleted by the clean-up can be restored, with what went with it')
}
{
  const old = () => [card('c_ancient', { archived: true, archivedAt: iso(5000) }), card('c_old', { archived: true, archivedAt: iso(31) }), card('c_week', { archived: true, archivedAt: iso(8) })]
  const run = (settings) => {
    const w = world({ data: workspace(settings, ...old()) })
    const n = w.store.maintain()
    return [n, ['c_ancient', 'c_old', 'c_week'].filter((id) => live(w, id)), w.events.length]
  }
  t.eq(run(null), [0, ['c_ancient', 'c_old', 'c_week'], 0], 'R13 archiveDays defaults to 0, which means never: no archived card is deleted, however old')
  t.eq(run({ archiveDays: 0 }), [0, ['c_ancient', 'c_old', 'c_week'], 0], 'R13 archiveDays = 0 means never')
  t.eq(run({ archiveDays: 7 }), [3, [], 1], 'R13 archiveDays = 7 deletes cards archived more than a week ago')
  t.eq(run({ archiveDays: 30 }), [2, ['c_week'], 1], 'R13 archiveDays = 30')
  t.eq(run({ archiveDays: 365 }), [1, ['c_old', 'c_week'], 1], 'R13 archiveDays = 365')
  t.eq(run({ archiveDays: '30' }), [0, ['c_ancient', 'c_old', 'c_week'], 0], 'R13 an archiveDays that is not a number counts as unset')
  t.eq(run({ archiveDays: -3 }), [0, ['c_ancient', 'c_old', 'c_week'], 0], 'R13 a negative archiveDays counts as unset')
}
{
  // both rules in one run, and the purge of what the clean-up deleted
  const w = world({ data: workspace({ archiveDays: 10, purgeDays: 20 }, card('c_archived', { archived: true, archivedAt: iso(11) }), tomb('c_tomb', 21), card('c_live', {})) })
  const before = w.store.data()
  t.eq(w.store.maintain(), 2, 'R12 R13 one run applies both rules and counts both')
  t.eq([w.events.length, w.events[0].changes.map((c) => [c.id, c.kind])], [1, [['c_archived', 'delete'], ['c_tomb', 'purge']]], 'R12 R13 as one event: the deletes, then the purges')
  t.eq(w.events[0].changes, diffData(before, w.store.data()), 'R12 R13 which is diffData(before, after)')
  t.eq([has(w, 'c_archived'), live(w, 'c_archived')], [true, false], 'R13 a card deleted by the clean-up is a tombstone first')
  w.time.ms += 19 * DAY_MS
  t.eq(w.store.maintain(), 0, 'R12 it is not purged before purgeDays have passed since the clean-up')
  w.time.ms += 2 * DAY_MS
  t.eq([w.store.maintain(), has(w, 'c_archived')], [1, false], 'R12 and is purged after that')

  // the app changes the settings through the store
  const w2 = world({ data: workspace(null, card('c_a', { archived: true, archivedAt: iso(40) }), tomb('c_t', 40)) })
  t.eq(w2.store.maintain(), 0, '(set-up) nothing to do under the default settings')
  w2.store.tx('Settings', (x) => x.update('ws', { settings: { archiveDays: 30, purgeDays: 30 } }))
  t.eq(w2.store.maintain(), 2, 'R12 R13 settings changed through the store take effect on the next run')
  t.eq(w2.store.canUndo, true, 'maintenance leaves the undo stack alone')
  t.eq(w2.store.undo(), { applied: 1, skipped: 0 }, 'T6 and the step under it still undoes')
}

// ---------------------------------------------------------------------------------------------------------
// 7.8: numbering on create
// ---------------------------------------------------------------------------------------------------------
{
  const w = world()
  const f = w.store.tx('seed', (x) => {
    const b = x.create('board', { name: 'B' })
    const l = x.create('list', { board: b, name: 'L' })
    const c1 = x.create('card', { list: l, title: 'one' })
    const c2 = x.create('card', { list: l, title: 'two' })
    const c3 = x.create('card', { list: l, title: 'three' })
    return { b, l, c1, c2, c3 }
  })
  const num = (id) => w.store.get(id, { deleted: true }).num
  t.eq([num(f.c1), num(f.c2), num(f.c3), w.store.get('ws').cardSeq], [1, 2, 3, 3], '7.8 cards made in one transaction get consecutive numbers and cardSeq ends at the last')
  t.eq(stampOf(w.store.get('ws'), 'cardSeq'), w.store.get(f.c1).c, '7.8 T2 the counter is raised in the same transaction, with the same stamp')
  t.eq(w.events[0].changes.filter((c) => c.id === 'ws').map((c) => [c.kind, c.fields]), [['update', ['cardSeq']]], '7.8 T4 the raise of the counter is part of the same event')
  const c4 = w.store.tx('next', (x) => x.create('card', { list: f.l, title: 'four' }))
  t.eq([num(c4), w.store.get('ws').cardSeq], [4, 4], '7.8 the next card gets cardSeq + 1')
  w.store.tx('remove', (x) => x.remove(c4))
  const c5 = w.store.tx('after a removal', (x) => x.create('card', { list: f.l, title: 'five' }))
  t.eq([num(c5), num(c4)], [5, 4], '7.8 the number of a deleted card is not given out again')
  t.throws(() => w.store.tx('fails', (x) => {
    x.create('card', { list: f.l, title: 'never' })
    x.create('card', { list: f.l })
  }), 'E_REQUIRED', '(set-up) a transaction that creates a card and then fails')
  const c6 = w.store.tx('after a failure', (x) => x.create('card', { list: f.l, title: 'six' }))
  t.eq(num(c6), 6, '7.8 T1 a failed transaction uses up no number')
  w.store.tx('other records', (x) => {
    x.create('list', { board: f.b, name: 'no number' })
    x.create('label', { name: 'no number' })
  })
  t.eq(w.store.get('ws').cardSeq, 6, '7.8 only cards count')
  t.eq(w.store.list('list')[1].num, undefined, '7.8 only cards get a number')

  // a number given by the caller
  const c100 = w.store.tx('own number', (x) => x.create('card', { list: f.l, title: 'hundred', num: 100 }))
  t.eq([num(c100), w.store.get('ws').cardSeq], [100, 100], '7.8 a card created with a number keeps it and the counter follows')
  const c101 = w.store.tx('next', (x) => x.create('card', { list: f.l, title: 'next' }))
  t.eq(num(c101), 101, '7.8 numbering continues above it')
  const c7 = w.store.tx('own lower number', (x) => x.create('card', { list: f.l, title: 'seven', num: 7 }))
  t.eq([num(c7), w.store.get('ws').cardSeq], [7, 101], '7.8 a given number below the counter leaves the counter alone')

  // the counter never goes down: undo does not give a number back
  const c102 = w.store.tx('Add', (x) => x.create('card', { list: f.l, title: 'undone' }))
  t.eq(num(c102), 102, '(set-up) card 102')
  t.eq(w.store.undo(), { applied: 1, skipped: 0 }, '7.8 T6 undoing the create deletes the card and nothing else')
  t.eq([live(w, c102), w.store.get('ws').cardSeq], [false, 102], '7.8 T6 undoing the create does not lower cardSeq')
  const again = w.store.tx('Add', (x) => x.create('card', { list: f.l, title: 'takes the next number' }))
  t.eq([num(c102), num(again)], [102, 103], '7.8 T6 create card, undo, create card: the two cards have different numbers')
  t.eq(w.store.get('ws').cardSeq, 103, '7.8 and the counter is at the later one')
  w.store.undo()
  t.eq(w.store.redo(), { applied: 1, skipped: 0 }, '7.8 T6 redo brings the card back')
  t.eq([num(again), w.store.get('ws').cardSeq], [103, 103], '7.8 T6 with its number, and without touching the counter')

  // nor does a return to an older snapshot (K4)
  const older = w.store.data()
  const late = w.store.tx('Add', (x) => x.create('card', { list: f.l, title: 'made after the snapshot' }))
  t.eq([num(late), older.records.find((r) => r.id === 'ws').cardSeq], [104, 103], '(set-up) card 104 is made after a snapshot whose counter is 103')
  w.store.replaceLive(older, 'Restore snapshot')
  t.eq([live(w, late), num(late), w.store.get('ws').cardSeq], [false, 104, 104], '7.8 K4 replaceLive to an older snapshot deletes the later card and keeps cardSeq')
  const fresh = w.store.tx('Add', (x) => x.create('card', { list: f.l, title: 'after the restore' }))
  t.eq(num(fresh), 105, '7.8 K4 so the next card does not take the number the deleted card still holds')
  w.store.undo()
  w.store.undo()
  t.eq([live(w, late), live(w, fresh), w.store.get('ws').cardSeq], [true, false, 105], '7.8 T6 undoing the restore brings the later card back and leaves the counter')
  const all = w.store.list('card', { deleted: true, orphans: true }).map((r) => r.num)
  t.eq([all.length, new Set(all).size], [13, 13], '7.8 after all of it no two cards, live or deleted, share a number')
  // a snapshot whose counter is ahead raises ours
  const ahead = { ...w.store.data(), records: w.store.data().records.map((r) => (r.id === 'ws' ? canonRecord({ ...r, cardSeq: 500 }) : r)) }
  w.store.replaceLive(ahead, 'Restore snapshot')
  t.eq(w.store.get('ws').cardSeq, 500, '7.8 K4 replaceLive takes a counter that is larger in the target')
  w.store.undo()
  t.eq([w.store.get('ws').cardSeq, live(w, late)], [500, false], '7.8 T6 the raise is no undo step: undo takes back the step before it (the later card) and the counter stays')
}
{
  const w = world({ data: workspace(null) })
  const id = w.store.tx('first', (x) => x.create('card', { list: 'l_1', title: 'continues' }))
  t.eq([w.store.get(id).num, w.store.get('ws').cardSeq], [51, 51], '7.8 numbering continues from the cardSeq in the data')
  // a workspace whose `ws` record is missing (normalise adds it; the store copes without)
  const data = emptyData(SCHEMA)
  data.records = [rec({ id: 'b_1', type: 'board', pos: 'a0' }), rec({ id: 'l_1', type: 'list', board: 'b_1', pos: 'a0' })]
  const w2 = world({ data })
  const first = w2.store.tx('first', (x) => x.create('card', { list: 'l_1', title: 'first' }))
  t.eq([w2.store.get(first).num, w2.store.get('ws').type, w2.store.get('ws').cardSeq], [1, 'workspace', 1], '7.8 without a workspace record the first card makes one')
}

// ---------------------------------------------------------------------------------------------------------
// R14: number repair
// ---------------------------------------------------------------------------------------------------------
{
  const at = (n) => makeStamp(T0 - 100000 + n * 1000, 0, 'bbbb')
  const dupes = () => {
    const data = workspace(
      null,
      card('c_a', { num: 1, c: at(1) }),
      card('c_b', { num: 2, c: at(2) }),
      card('c_c', { num: 2, c: at(3) }),
      card('c_d', { num: 2, c: at(2) }),
      card('c_e', { num: 3, c: at(1) }),
      card('c_f', { num: 3, c: at(4) }),
      card('c_g', { num: 1, c: at(0), deleted: true }),
      card('c_h', { c: at(0) }),
      card('c_i', { num: 3, c: at(0), deleted: true }),
    )
    data.records[0] = rec({ id: 'ws', type: 'workspace', name: 'W', cardSeq: 3 })
    return data
  }
  const nums = (w) => Object.fromEntries(w.store.list('card', { deleted: true }).map((r) => [r.id, r.num === undefined ? null : r.num]))
  const w = world({ data: dupes() })
  const before = w.store.data()
  const untouched = ['c_a', 'c_b', 'c_e', 'c_g', 'c_h', 'c_i'].map((id) => w.store.get(id, { deleted: true }))
  w.time.ms += 1000
  const n = w.store.repairNumbers()
  const s = w.clock.peek()
  t.eq(n, 3, 'R14 repairNumbers returns the number of cards it renumbered')
  t.eq(nums(w), { c_a: 1, c_b: 2, c_c: 5, c_d: 4, c_e: 3, c_f: 6, c_g: 1, c_h: null, c_i: 3 }, 'R14 the card with the smallest (c, id) keeps the number; the others, in (c, id) order, take cardSeq + 1 onward')
  t.eq([nums(w).c_b, nums(w).c_d], [2, 4], 'R14 at equal c the smaller id keeps the number')
  t.eq(w.store.get('ws').cardSeq, 6, 'R14 cardSeq is raised to the last number given out')
  t.eq(untouched.map((r) => w.store.get(r.id, { deleted: true }) === r), [true, true, true, true, true, true], 'R14 T3 the keepers, the deleted cards and the card without a number are not touched')
  t.eq([nums(w).c_g, nums(w).c_a], [1, 1], 'R14 only live cards count: a deleted card may share a number with a live one')
  t.eq([w.events.length, w.events[0].origin], [1, 'maintenance'], 'R14 the repair is one event with origin maintenance')
  t.eq(w.events[0].changes.map((c) => [c.id, c.kind, c.fields]), [['ws', 'update', ['cardSeq']], ['c_c', 'update', ['num']], ['c_d', 'update', ['num']], ['c_f', 'update', ['num']]], 'R14 T4 it changes num on the renumbered cards and cardSeq on the workspace, nothing else')
  t.eq(w.events[0].changes, diffData(before, w.store.data()), 'R14 the event is exactly diffData(before, after)')
  t.eq(['c_c', 'c_d', 'c_f'].map((id) => stampOf(w.store.get(id), 'num')).concat(stampOf(w.store.get('ws'), 'cardSeq')), [s, s, s, s], 'R14 T2 one stamp for the whole repair')
  t.eq([w.store.canUndo, w.store.canRedo], [false, false], 'R14 the repair is not undoable')
  const live = w.store.list('card').map((r) => r.num).filter((x) => x !== undefined)
  t.eq(new Set(live).size, live.length, 'R14 afterwards no two live cards share a number')

  const version = w.store.version
  const peek = w.clock.peek()
  w.events.length = 0
  t.eq(w.store.repairNumbers(), 0, 'R14 with no duplicates repairNumbers returns 0')
  t.eq([w.store.version, w.events.length, w.clock.peek()], [version, 0, peek], 'R14 T2 and changes nothing: no version, no event, no stamp')

  // deterministic: another store, another client, another time, another random sequence
  const w2 = world({ data: dupes(), client: 'zzzz', seed: 99, at: T0 + 5 * DAY_MS })
  t.eq(w2.store.repairNumbers(), 3, 'R14 a second store given the same data repairs the same number of cards')
  t.eq([nums(w2), w2.store.get('ws').cardSeq], [nums(w), 6], 'R14 two stores given the same data produce the same numbers')
  const w3 = world({ data: { ...dupes(), records: dupes().records.slice().reverse() } })
  w3.store.repairNumbers()
  t.eq(nums(w3), nums(w), 'R14 the order of the records in the data does not matter')

  // nothing to repair
  const clean = world({ data: workspace(null, card('c_1', { num: 1 }), card('c_2', { num: 2 }), card('c_3', { num: 2, deleted: true }), card('c_4', { num: 2, deleted: true }), card('c_5', {}), card('c_6', {})) })
  t.eq([clean.store.repairNumbers(), clean.store.version, clean.events.length], [0, 0, 0], 'R14 deleted cards with equal numbers and cards without a number are no duplicates')
  t.eq(world().store.repairNumbers(), 0, 'R14 an empty workspace has nothing to repair')

  // a counter that fell behind (hand edit): the new numbers still collide with nothing
  const behind = workspace(null, card('c_1', { num: 7, c: at(1) }), card('c_2', { num: 7, c: at(2) }), card('c_3', { num: 9, c: at(3) }), card('c_4', { num: 4, c: at(4) }))
  behind.records[0] = rec({ id: 'ws', type: 'workspace', cardSeq: 3 })
  const w4 = world({ data: behind })
  t.eq(w4.store.repairNumbers(), 1, 'R14 one duplicate under a counter that is behind the numbers in use')
  t.eq([nums(w4), w4.store.get('ws').cardSeq], [{ c_1: 7, c_2: 10, c_3: 9, c_4: 4 }, 10], 'R14 the new number goes above every number a live card has, so one pass always leaves no duplicates')
  t.eq(w4.store.repairNumbers(), 0, 'R14 and a second pass has nothing to do')
}
{
  // the real case: two copies hand out the same number, the merge is applied, the numbers are repaired
  const w0 = world()
  const f = w0.store.tx('seed', (x) => {
    const b = x.create('board', { name: 'B' })
    const l = x.create('list', { board: b, name: 'L' })
    const c = x.create('card', { list: l, title: 'shared' })
    return { b, l, c }
  })
  const base = w0.store.data()
  const a = world({ data: base, client: 'aaaa', seed: 1, at: T0 + 10000 })
  const b = world({ data: base, client: 'cccc', seed: 2, at: T0 + 20000 })
  const a1 = a.store.tx('on A', (x) => x.create('card', { list: f.l, title: 'from A' }))
  const b1 = b.store.tx('on B', (x) => x.create('card', { list: f.l, title: 'from B' }))
  b.time.ms += 1000
  const b2 = b.store.tx('on B', (x) => x.create('card', { list: f.l, title: 'from B too' }))
  t.eq([a.store.get(a1).num, b.store.get(b1).num, b.store.get(b2).num], [2, 2, 3], '(set-up) two copies hand out number 2')

  a.time.ms += 1000
  a.store.tx('local work on A', (x) => x.update(a1, { desc: 'undoable' }))
  const merged = mergeData(a.store.data(), b.store.data()).data
  t.eq(merged.records.filter((r) => r.type === 'card').map((r) => r.num).sort(), [1, 2, 2, 3], '(set-up) mergeData leaves the duplicate, as it must (R14)')
  a.time.ms = b.time.ms = T0 + 60000
  a.events.length = 0
  a.store.applyData(merged, 'merge')
  t.eq(a.store.repairNumbers(), 1, 'R14 after the merge is applied one card has to change its number')
  b.store.applyData(merged, 'merge')
  t.eq(b.store.repairNumbers(), 1, 'R14 the other copy repairs the same merge on its own')
  const numsOf = (w) => Object.fromEntries(w.store.list('card').map((r) => [r.title, r.num]))
  t.eq(numsOf(a), { shared: 1, 'from A': 2, 'from B': 4, 'from B too': 3 }, 'R14 the earlier card keeps number 2, the later one takes cardSeq + 1')
  t.eq([numsOf(b), b.store.get('ws').cardSeq, a.store.get('ws').cardSeq], [numsOf(a), 4, 4], 'R14 both copies arrive at the same numbers and the same counter without talking to each other')
  t.eq(a.events.map((e) => e.origin), ['merge', 'maintenance'], 'R14 applying the merge and repairing are two events: merge, then maintenance')
  t.eq(a.store.undo(), { applied: 1, skipped: 0 }, 'R14 T6 neither of them disturbs the undo stack')

  // the two repaired copies merge into one and the same content, and stay repaired
  a.store.redo()
  const again = mergeData(a.store.data(), b.store.data()).data
  a.store.applyData(again, 'merge')
  b.store.applyData(again, 'merge')
  t.eq([a.store.repairNumbers(), b.store.repairNumbers()], [0, 0], 'R14 after the repaired copies are merged there is nothing left to repair')
  t.eq(a.store.contentKey(), b.store.contentKey(), 'R14 G7 and the two copies have the same content')
}

t.done()
