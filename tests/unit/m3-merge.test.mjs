// mergeData (rules G1 to G6, G8) and diffData on small hand-built cases. G7 is in m3-fuzz, G10 in m3-adopt.
import { suite } from '../lib/assert.mjs'
import { SEED_STAMP, makeStamp } from '../../src/core/clock.js'
import { contentKey, serializeData } from '../../src/core/format.js'
import { freezeDeep } from '../../src/core/json.js'
import { diffData, mergeData } from '../../src/core/merge.js'
import { canonRecord, recordLine, stampOf, valueOf } from '../../src/core/record.js'

const t = suite('m3-merge')

/** Stamp number n: T(1) is earlier than T(2), whatever the client. */
const T = (n, client = 'aaaa') => makeStamp(n * 1000, 0, client)
const rec = canonRecord
const data = (records, extra = {}) => ({ format: 'planfile', schema: 1, docId: 'w_doc', rev: 1, savedAt: null, savedBy: null, hlc: SEED_STAMP, ...extra, records, quarantine: extra.quarantine || [] })
const get = (d, id) => d.records.find((r) => r.id === id)
const WS = rec({ id: 'ws', type: 'workspace', c: SEED_STAMP })
const card = (o = {}) => rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'Fix login', pos: 'a0', c: T(1), ...o })

// Every pair merged here is also merged the other way round; the two results must be the same record.
let pairs = 0
const lopsided = []
function merge2(ra, rb) {
  const ab = mergeData(data([ra]), data([rb]))
  const ba = mergeData(data([rb]), data([ra]))
  pairs++
  if (recordLine(ab.data.records[0]) !== recordLine(ba.data.records[0])) lopsided.push(recordLine(ra) + ' + ' + recordLine(rb))
  return ab
}
const one = (ra, rb) => merge2(ra, rb).data.records[0]

// --- G1 -------------------------------------------------------------------------------------------------
{
  const onlyA = card({ id: 'c_a' })
  const tomb = card({ id: 'c_b', deleted: true, fu: { deleted: T(4) } })
  const odd = rec({ id: 'x_1', type: 'widget', zeta: { k: [1, 2] }, alpha: 'x', c: T(2), fu: { alpha: T(3), gone: T(5) } })
  const { data: m, report } = mergeData(data([WS, onlyA]), data([WS, tomb, odd]))
  t.ok(get(m, 'c_a') === onlyA, 'G1 a record only side a holds is taken as is (the same object)')
  t.ok(get(m, 'c_b') === tomb && valueOf(get(m, 'c_b'), 'deleted') === true, 'G1 a record only side b holds is taken as is, a tombstone stays a tombstone')
  t.ok(get(m, 'x_1') === odd, 'G1 R1 a one-sided record of an unknown type is taken as is, cleared-field stamp included')
  t.eq(m.records.map((r) => r.id), ['ws', 'c_a', 'c_b', 'x_1'], 'G1 F9 the result holds the records of both sides in file order')
  t.eq(report.onlyA, ['c_a'], 'G8 report.onlyA lists the ids only side a holds')
  t.eq(report.onlyB, ['c_b', 'x_1'], 'G8 report.onlyB lists the ids only side b holds')
  t.eq(report.changes, [], 'G8 no changes are reported when no shared record differs')
}

// --- G2 -------------------------------------------------------------------------------------------------
{
  const a = card({ title: 'From A', fu: { title: T(3) } })
  const b = card({ title: 'From B', fu: { title: T(5, 'bbbb') } })
  const m = one(a, b)
  t.eq(valueOf(m, 'title'), 'From B', 'G2 the later stamp wins a field')
  t.eq(stampOf(m, 'title'), T(5, 'bbbb'), 'G2 the kept value keeps its stamp')
  t.ok(m === b, 'G2 a result that equals side b is side b\'s object')
  t.ok(one(b, a) === b, 'G2 and the same with the sides swapped')
}
{
  const a = card({ title: 'New title', fu: { title: T(3) } })
  const b = card({ desc: 'New desc', due: '2027-01-01', fu: { desc: T(4, 'bbbb'), due: T(4, 'bbbb') } })
  const { data: m, report } = merge2(a, b)
  const r = m.records[0]
  t.eq([valueOf(r, 'title'), valueOf(r, 'desc'), valueOf(r, 'due')], ['New title', 'New desc', '2027-01-01'], 'G2 both sides changing different fields of one card keeps both changes')
  t.eq(r.fu, { desc: T(4, 'bbbb'), due: T(4, 'bbbb'), title: T(3) }, 'G2 every kept value keeps its own stamp in fu')
  t.eq(r.c, T(1), 'G2 c stays when both sides agree on it')
  t.eq(Object.keys(r), ['id', 'type', 'desc', 'due', 'list', 'pos', 'title', 'c', 'fu'], 'F10 a merged record has its keys in canonical order')
  t.ok(Object.isFrozen(r) && Object.isFrozen(r.fu), 'T3 a merged record is frozen')
  t.eq(report.changes.map((ch) => ch.field + ':' + ch.winner), ['desc:b', 'due:b', 'title:a'], 'G8 one report entry per differing field, naming the side that won')
}
{
  const set = card()
  const cleared = card({ title: null, fu: { title: T(5, 'bbbb') } })
  const { data: m, report } = merge2(set, cleared)
  const r = m.records[0]
  t.eq(valueOf(r, 'title'), null, 'G2 omitted against set: the newer clear wins')
  t.ok(!Object.hasOwn(r, 'title') && r.fu.title === T(5, 'bbbb'), 'G2 F11 the cleared field is omitted and keeps the stamp of the clear in fu')
  t.eq(report.changes, [{ id: 'c_1', field: 'title', winner: 'b', tie: false, a: 'Fix login', b: null }], 'G8 a clear that wins is reported with both values')
  const again = card({ title: 'Set again', fu: { title: T(6) } })
  const r2 = one(again, cleared)
  t.eq([valueOf(r2, 'title'), stampOf(r2, 'title')], ['Set again', T(6)], 'G2 omitted against set: the older clear loses')
  t.ok(r2 === again, 'G2 the result is the winning side\'s object when nothing else differs')
}
{
  const on = card({ done: true, fu: { done: T(3) } })
  const off = card({ done: false, fu: { done: T(4, 'bbbb') } })
  t.ok(!Object.hasOwn(off, 'done') && off.fu.done === T(4, 'bbbb'), 'F11 a field set back to its default is stored as a stamp only')
  t.eq(valueOf(one(on, off), 'done'), false, 'G2 a field set back to its default later wins as the default')
  t.eq(valueOf(one(card({ done: true, fu: { done: T(5) } }), off), 'done'), true, 'G2 and loses to a later write')
  const red = rec({ id: 't_1', type: 'label', name: 'Bug', color: 'red', c: T(1), fu: { color: T(2) } })
  const gray = rec({ id: 't_1', type: 'label', name: 'Bug', color: 'gray', c: T(1), fu: { color: T(3) } })
  t.eq(valueOf(one(red, gray), 'color'), 'gray', 'G2 an omitted enum field counts as its default value (gray), not as null')
}
{
  const plain = card()
  const dated = card({ due: '2027-03-01', fu: { due: T(2, 'bbbb') } })
  t.eq(valueOf(one(plain, dated), 'due'), '2027-03-01', 'G2 a field written on one side after the record was made is kept')
  const handAdded = card({ due: '2027-03-01' })
  const { data: m, report } = merge2(plain, handAdded)
  t.eq(valueOf(m.records[0], 'due'), '2027-03-01', 'G2 a value added by hand without a stamp is kept: a field nobody wrote does not override it')
  t.eq(report.changes, [{ id: 'c_1', field: 'due', winner: 'b', tie: true, a: null, b: '2027-03-01' }], 'G8 and the report marks it as a tie, because the two stamps are equal')
}
{
  const a = rec({ id: 'ws', type: 'workspace', cardSeq: 7, c: SEED_STAMP, fu: { cardSeq: T(3) } })
  const b = rec({ id: 'ws', type: 'workspace', cardSeq: 5, c: SEED_STAMP, fu: { cardSeq: T(9, 'bbbb') } })
  const { data: m, report } = merge2(a, b)
  t.eq(valueOf(m.records[0], 'cardSeq'), 7, 'G2 max rule: cardSeq takes the larger value although its stamp is older')
  t.eq(stampOf(m.records[0], 'cardSeq'), T(9, 'bbbb'), 'G2 max rule: and the later stamp')
  t.eq(report.changes, [{ id: 'ws', field: 'cardSeq', winner: 'a', tie: false, a: 7, b: 5 }], 'G8 max rule: the side with the larger value is the winner')
  t.eq(valueOf(one(WS, rec({ id: 'ws', type: 'workspace', cardSeq: 3, c: SEED_STAMP, fu: { cardSeq: T(2) } })), 'cardSeq'), 3, 'G2 max rule: no value counts as smaller than any number')
  const wiped = rec({ id: 'ws', type: 'workspace', c: SEED_STAMP, fu: { cardSeq: T(9, 'bbbb') } })
  const kept = one(a, wiped)
  t.eq([valueOf(kept, 'cardSeq'), stampOf(kept, 'cardSeq')], [7, T(9, 'bbbb')], 'G2 max rule: a later clear does not lower the counter')
  const same = one(a, rec({ id: 'ws', type: 'workspace', cardSeq: 7, c: SEED_STAMP, fu: { cardSeq: T(4, 'bbbb') } }))
  t.eq([valueOf(same, 'cardSeq'), stampOf(same, 'cardSeq')], [7, T(4, 'bbbb')], 'G2 max rule: equal values keep the later stamp')
}
{
  // the same hand-written card filled in by two loaders: different c on the two sides
  const a = rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'A', due: '2027-05-05', pos: 'a0', c: T(2) })
  const b = rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'B', desc: 'only b', pos: 'a0', c: T(1, 'bbbb') })
  const r = one(a, b)
  t.eq(r.c, T(1, 'bbbb'), 'G2 differing c: the merged c is the smaller of the two')
  t.eq(valueOf(r, 'title'), 'A', 'G2 differing c: a value written at the later c beats the one written at the earlier c')
  t.eq(r.fu, { due: T(2), list: T(2), pos: T(2), title: T(2) }, 'G2 differing c: each kept stamp that is not the merged c lands in fu')
  t.ok(valueOf(r, 'desc') === 'only b' && stampOf(r, 'desc') === T(1, 'bbbb'), 'G2 differing c: a value stamped with the merged c needs no fu entry')
}
{
  const late = rec({ id: 'x_1', type: 'widget', c: T(3) })
  const early = rec({ id: 'x_1', type: 'widget', note: 'v', c: T(1), fu: { note: T(2) } })
  const r = one(late, early)
  t.eq([valueOf(r, 'note'), r.c], ['v', T(1)], 'G2 G7 a field one copy never wrote is no write: it cannot clear another copy\'s value, even with a later c')
  const clearedEarly = rec({ id: 'c_1', type: 'card', list: 'l_1', pos: 'a0', c: T(5), fu: { title: T(2) } })
  const titled = rec({ id: 'c_1', type: 'card', list: 'l_1', pos: 'a0', title: 'X', c: T(5), fu: { title: T(1) } })
  t.eq(valueOf(one(clearedEarly, titled), 'title'), 'X', 'G2 F11 a clear stamped before its own record\'s c says nothing more than the record\'s creation')
}

// --- G3 -------------------------------------------------------------------------------------------------
{
  const a = card({ title: 'Apple' })
  const b = card({ title: 'Banana' })
  const ab = merge2(a, b)
  const ba = merge2(b, a)
  t.eq(valueOf(ab.data.records[0], 'title'), 'Banana', 'G3 equal stamps with different values resolve to the larger canonical JSON text')
  t.eq(ab.report.changes, [{ id: 'c_1', field: 'title', winner: 'b', tie: true, a: 'Apple', b: 'Banana' }], 'G3 G8 the tie is reported')
  t.eq(ba.report.changes, [{ id: 'c_1', field: 'title', winner: 'a', tie: true, a: 'Banana', b: 'Apple' }], 'G3 G8 the same value wins whichever side holds it')
  t.eq(valueOf(one(card({ estimate: 2 }), card({ estimate: 10 })), 'estimate'), 2, 'G3 a tie compares JSON text, not numbers: "2" is larger than "10"')
  const x = card({ title: null, fu: { title: T(5) } })
  const y = card({ title: 'Zed', fu: { title: T(5) } })
  t.eq(valueOf(one(x, y), 'title'), null, 'G3 a tie between a clear and a value at one stamp: "null" is the larger text')
  const s9 = rec({ id: 'ws', type: 'workspace', cardSeq: 9, c: SEED_STAMP, fu: { cardSeq: T(2) } })
  const s10 = rec({ id: 'ws', type: 'workspace', cardSeq: 10, c: SEED_STAMP, fu: { cardSeq: T(2) } })
  const m = merge2(s9, s10)
  t.eq(valueOf(m.data.records[0], 'cardSeq'), 10, 'G3 a max field in a tie still takes the larger number')
  t.eq(m.report.changes[0].tie, true, 'G3 G8 and the tie is reported')
}
{
  const p = card({ recur: { every: 2, unit: 'w' } })
  const q = card({ recur: { unit: 'w', every: 2 } })
  const ab = merge2(p, q)
  t.eq(ab.report.changes, [], 'G3 two json values with the same canonical text are the same value: nothing is reported')
  t.eq(recordLine(one(q, p)), recordLine(ab.data.records[0]), 'G3 G7 and the same written form is kept whichever side comes first')
  const s = card({ recur: { every: 2, unit: 'w' }, fu: { recur: T(3) } })
  const l = card({ recur: { every: 3 }, fu: { recur: T(3) } })
  t.eq(valueOf(one(s, l), 'recur'), { every: 3 }, 'G3 json values tie by their canonical text')
}

// --- G4 -------------------------------------------------------------------------------------------------
{
  const gone = card({ deleted: true, fu: { deleted: T(3) } })
  const edited = card({ title: 'Edited later', fu: { title: T(8, 'bbbb') } })
  const r = one(gone, edited)
  t.eq(valueOf(r, 'deleted'), true, 'G4 a later edit to another field does not bring a deleted record back')
  t.eq(valueOf(r, 'title'), 'Edited later', 'G4 the edit is kept in the tombstone, for a later restore')
  const restored = card({ fu: { deleted: T(6, 'bbbb') } })
  const back = one(gone, restored)
  t.eq(valueOf(back, 'deleted'), false, 'G4 a LATER restore wins over the delete')
  t.ok(!Object.hasOwn(back, 'deleted') && back.fu.deleted === T(6, 'bbbb'), 'G4 the restore keeps its stamp, so it still beats the delete in the next merge')
  t.eq(valueOf(one(back, gone), 'deleted'), false, 'G4 G7 merging the delete in again changes nothing')
  const goneLater = card({ deleted: true, fu: { deleted: T(7) } })
  t.eq(valueOf(one(goneLater, restored), 'deleted'), true, 'G4 an EARLIER restore loses to the delete')
  const both = one(gone, card({ deleted: true, fu: { deleted: T(4, 'bbbb') } }))
  t.eq([valueOf(both, 'deleted'), stampOf(both, 'deleted')], [true, T(4, 'bbbb')], 'G4 deleted on both sides: deleted, with the later stamp')
  const m = merge2(gone, edited)
  t.eq(m.report.changes.map((ch) => [ch.field, ch.winner]), [['deleted', 'a'], ['title', 'b']], 'G4 G8 the report shows the delete and the edit as two fields')
}

// --- G5 -------------------------------------------------------------------------------------------------
{
  const A = data([WS], { docId: 'w_aaa' })
  const B = data([WS], { docId: 'w_bbb' })
  t.throws(() => mergeData(A, B), 'E_DIFFERENT_DOC', 'G5 two different non-null docIds throw E_DIFFERENT_DOC')
  t.throws(() => mergeData(B, A, {}), 'E_DIFFERENT_DOC', 'G5 and with the sides swapped')
  let info = null
  try {
    mergeData(A, B)
  } catch (err) {
    info = [err.name, err.info]
  }
  t.eq(info, ['PlanfileError', { a: 'w_aaa', b: 'w_bbb' }], 'G5 the error is a PlanfileError carrying both ids')
  t.eq(mergeData(A, B, { force: true }).data.docId, 'w_bbb', 'G5 with force the larger docId is taken')
  t.eq(mergeData(B, A, { force: true }).data.docId, 'w_bbb', 'G5 with force, the same from either side')
  const N = data([WS], { docId: null })
  t.eq(mergeData(N, A).data.docId, 'w_aaa', 'G5 a null docId takes the other side\'s')
  t.eq(mergeData(A, N).data.docId, 'w_aaa', 'G5 a null docId takes the other side\'s (swapped)')
  t.eq(mergeData(N, N).data.docId, null, 'G5 two null docIds stay null')
  const U = data([WS])
  delete U.docId
  t.eq(mergeData(U, A).data.docId, 'w_aaa', 'G5 a missing docId counts as null')
  t.eq(mergeData(A, A).data.docId, 'w_aaa', 'G5 equal docIds merge')
  t.throws(() => mergeData(data([WS], { schema: 1 }), data([WS], { schema: 2 })), 'E_MIGRATION', 'G5 differing schemas throw E_MIGRATION: migrate first')
  t.throws(() => mergeData(data([WS], { schema: 2 }), data([WS], { schema: 1 }), { force: true }), 'E_MIGRATION', 'G5 force does not allow differing schemas')
}
{
  const A = data([WS], { rev: 4, hlc: T(9), savedAt: '2026-12-24T03:00:00.000Z', savedBy: 'aaaa', theme: 'dark', onlyA: [1, 2] })
  const B = data([WS], { rev: 7, hlc: T(5, 'bbbb'), savedAt: '2026-12-20T00:00:00.000Z', savedBy: 'bbbb', theme: 'light', onlyB: { x: 1 } })
  const ab = mergeData(A, B).data
  const ba = mergeData(B, A).data
  t.eq([ab.rev, ab.hlc], [7, T(9)], 'G5 rev and hlc are each the larger of the two')
  t.eq([ba.rev, ba.hlc], [7, T(9)], 'G5 rev and hlc are each the larger of the two (swapped)')
  t.eq([ab.savedAt, ab.savedBy, ba.savedAt, ba.savedBy], ['2026-12-20T00:00:00.000Z', 'bbbb', '2026-12-20T00:00:00.000Z', 'bbbb'], 'G5 savedAt and savedBy come from the side with the larger rev')
  t.eq([ab.onlyA, ab.onlyB, ba.onlyA, ba.onlyB], [[1, 2], { x: 1 }, [1, 2], { x: 1 }], 'G5 an unknown header key that one side has is kept')
  t.eq([ab.theme, ba.theme], ['light', 'light'], 'G5 an unknown header key on both sides takes the larger canonical JSON text')
  t.eq(Object.keys(ab), ['format', 'schema', 'docId', 'rev', 'savedAt', 'savedBy', 'hlc', 'onlyA', 'onlyB', 'theme', 'records', 'quarantine'], 'F12 the merged header has the known keys first, then the unknown ones in code-unit order')
  t.eq([ab.format, ab.schema], ['planfile', 1], 'G5 format and schema are kept')
  const C = data([WS], { rev: 7, savedAt: '2026-12-21T00:00:00.000Z', savedBy: 'cccc' })
  const bc = mergeData(B, C).data
  const cb = mergeData(C, B).data
  t.eq([bc.savedAt, bc.savedBy, cb.savedAt, cb.savedBy], ['2026-12-21T00:00:00.000Z', 'cccc', '2026-12-21T00:00:00.000Z', 'cccc'], 'G5 equal revs: savedAt and savedBy stay a pair, taken from the side whose pair has the larger text')
  t.eq(contentKey(ab), contentKey(ba), 'G5 G7 header content is the same from either side')
}

// --- G6 -------------------------------------------------------------------------------------------------
{
  const bad = { id: 'bad id', type: 'card' }
  const A = data([WS], { quarantine: [bad, 'zzz', 7] })
  const B = data([WS], { quarantine: ['zzz', { id: 'bad id', type: 'card' }, { b: 2, a: 1 }, null, { a: 1, b: 2 }, 7] })
  const ab = mergeData(A, B).data
  const ba = mergeData(B, A).data
  t.eq(ab.quarantine.map((e) => JSON.stringify(e)), ['"zzz"', '7', 'null', '{"a":1,"b":2}', '{"b":2,"a":1}', '{"id":"bad id","type":"card"}'], 'G6 the quarantines are united without exact duplicates and sorted by their JSON text')
  t.eq(ba.quarantine.map((e) => JSON.stringify(e)), ab.quarantine.map((e) => JSON.stringify(e)), 'G6 the same from either side')
  t.ok(ab.quarantine.includes(bad), 'G6 R8 entries are kept verbatim: the very object that came in')
  t.eq([A.quarantine.length, B.quarantine.length], [3, 6], 'G6 the input arrays are not touched')
  t.eq(mergeData(A, A).data.quarantine.length, 3, 'G6 G7 a quarantine merged with itself keeps its entries once')
  t.eq(mergeData(data([WS]), data([WS])).data.quarantine, [], 'G6 two empty quarantines give an empty one')
}

// --- G8 -------------------------------------------------------------------------------------------------
{
  const card2 = (o) => card({ id: 'c_2', ...o })
  const A = data([
    rec({ id: 'ws', type: 'workspace', cardSeq: 4, c: SEED_STAMP, fu: { cardSeq: T(2) } }),
    card({ title: 'A1', fu: { title: T(3) } }),
    card2({ deleted: true, fu: { deleted: T(4) } }),
    card({ id: 'c_3' }),
  ])
  const B = data([
    rec({ id: 'ws', type: 'workspace', cardSeq: 6, c: SEED_STAMP, fu: { cardSeq: T(3, 'bbbb') } }),
    card({ title: 'B1', desc: 'd', fu: { desc: T(5, 'bbbb'), title: T(5, 'bbbb') } }),
    card2({ title: 'kept', fu: { title: T(6, 'bbbb') } }),
    card({ id: 'c_3' }),
  ])
  const { report } = mergeData(A, B)
  t.eq(report.changes, [
    { id: 'ws', field: 'cardSeq', winner: 'b', tie: false, a: 4, b: 6 },
    { id: 'c_1', field: 'desc', winner: 'b', tie: false, a: null, b: 'd' },
    { id: 'c_1', field: 'title', winner: 'b', tie: false, a: 'A1', b: 'B1' },
    { id: 'c_2', field: 'deleted', winner: 'a', tie: false, a: true, b: false },
    { id: 'c_2', field: 'title', winner: 'b', tie: false, a: 'Fix login', b: 'kept' },
  ], 'G8 the report lists, per record and field, both values and which side won')
  t.eq([report.onlyA, report.onlyB], [[], []], 'G8 nothing is one-sided here')
  const lost = report.changes.filter((ch) => ch.winner === 'b').map((ch) => ch.id + '.' + ch.field + ' discarded ' + JSON.stringify(ch.a))
  t.eq(lost, ['ws.cardSeq discarded 4', 'c_1.desc discarded null', 'c_1.title discarded "A1"', 'c_2.title discarded "Fix login"'], 'G8 G12 the entries side a lost are what a conflict journal needs')
  t.eq(mergeData(A, A).report, { changes: [], onlyA: [], onlyB: [] }, 'G8 a copy merged with itself reports nothing')
}

// --- identity, order, purity ----------------------------------------------------------------------------
{
  const shared = card({ id: 'c_s' })
  const twinA = card({ id: 'c_t' })
  const twinB = card({ id: 'c_t' })
  const mineA = card({ id: 'c_m', title: 'older', fu: { title: T(2) } })
  const mineB = card({ id: 'c_m', title: 'newer', fu: { title: T(3) } })
  const mixA = card({ id: 'c_x', title: 'a', fu: { title: T(3) } })
  const mixB = card({ id: 'c_x', desc: 'b', fu: { desc: T(3) } })
  const widget = rec({ id: 'a_w', type: 'widget', c: T(1) })
  const gadget = rec({ id: 'a_g', type: 'gadget', c: T(1) })
  const label = rec({ id: 'zz_label', type: 'label', name: 'L', c: T(1) })
  const A = freezeDeep(data([widget, mixA, shared, mineA, WS, twinA]))
  const B = freezeDeep(data([gadget, label, mineB, twinB, mixB, WS, shared]))
  // freezeDeep copies, so put the original record objects back and freeze the arrays again
  const fa = Object.freeze({ ...A, records: Object.freeze([widget, mixA, shared, mineA, WS, twinA]) })
  const fb = Object.freeze({ ...B, records: Object.freeze([gadget, label, mineB, twinB, mixB, WS, shared]) })
  const textA = serializeData(fa)
  const textB = serializeData(fb)
  const { data: m } = mergeData(fa, fb)
  t.ok(get(m, 'c_s') === shared, 'identity: a record that is the same object on both sides is that object')
  t.ok(get(m, 'c_t') === twinA, 'identity: equal lines in two objects give side a\'s object')
  t.ok(get(m, 'c_m') === mineB, 'identity: a merged record that equals side b\'s line is side b\'s object')
  const mixed = get(m, 'c_x')
  t.ok(mixed !== mixA && mixed !== mixB && Object.isFrozen(mixed) && recordLine(canonRecord(mixed)) === recordLine(mixed), 'identity: a record that mixes both sides is a new canonical frozen record')
  t.eq(m.records.map((r) => r.id), ['ws', 'zz_label', 'c_m', 'c_s', 'c_t', 'c_x', 'a_g', 'a_w'], 'F9 the result is in file order: registry order of types, unknown types last by name, ids within a type')
  t.ok(serializeData(fa) === textA && serializeData(fb) === textB, 'mergeData does not change its (frozen) inputs')
  t.ok(m.records !== fa.records && m.quarantine !== fa.quarantine && m !== fa, 'mergeData returns new data, never an input array')
}

// --- R1, R14, type clash, records that are not filled ---------------------------------------------------
{
  const a = card({ xtra: { n: 1 }, constructor: 'Acme', fu: { constructor: T(4), xtra: T(2) } })
  const b = card({ xtra: 'changed', toString: 'shown', fu: { toString: T(3, 'bbbb'), xtra: T(3, 'bbbb') } })
  const r = one(a, b)
  t.eq([valueOf(r, 'xtra'), valueOf(r, 'constructor'), valueOf(r, 'toString')], ['changed', 'Acme', 'shown'], 'R1 unknown fields merge like known ones, even ones named like Object methods')
  const wa = rec({ id: 'x_1', type: 'widget', foo: 1, bar: 'keep', c: T(1), fu: { foo: T(2) } })
  const wb = rec({ id: 'x_1', type: 'widget', foo: 2, deleted: true, c: T(1), fu: { deleted: T(4), foo: T(3) } })
  const w = one(wa, wb)
  t.eq([valueOf(w, 'foo'), valueOf(w, 'bar'), valueOf(w, 'deleted')], [2, 'keep', true], 'R1 records of unknown types merge field by field, deletion included')
  const wc = rec({ id: 'x_1', type: 'widget', bar: null, c: T(1), fu: { bar: T(5) } })
  t.eq(valueOf(one(wa, wc), 'bar'), null, 'R1 an unknown field cleared later merges as null, its default')
}
{
  const a = card({ id: 'c_a', num: 12 })
  const b = card({ id: 'c_b', num: 12 })
  const wsA = rec({ id: 'ws', type: 'workspace', cardSeq: 12, c: SEED_STAMP, fu: { cardSeq: T(2) } })
  const wsB = rec({ id: 'ws', type: 'workspace', cardSeq: 12, c: SEED_STAMP, fu: { cardSeq: T(2, 'bbbb') } })
  const { data: m } = mergeData(data([wsA, a]), data([wsB, b]))
  t.eq([valueOf(get(m, 'c_a'), 'num'), valueOf(get(m, 'c_b'), 'num'), valueOf(get(m, 'ws'), 'cardSeq')], [12, 12, 12], 'R14 mergeData does not repair card numbers: two cards may leave it with the same num')
}
{
  const asCard = rec({ id: 'h_1', type: 'card', title: 'as a card', c: T(1), fu: { title: T(9) } })
  const asList = rec({ id: 'h_1', type: 'list', name: 'as a list', c: T(1) })
  const { data: m, report } = merge2(asCard, asList)
  t.ok(recordLine(asList) > recordLine(asCard) && m.records[0] === asList, 'G2 same id with different types: the record whose line is larger wins whole')
  t.eq(report.changes, [{ id: 'h_1', field: 'type', winner: 'b', tie: true, a: 'card', b: 'list' }], 'G8 a type clash is reported as one entry for the field `type`')
  t.ok(one(asList, asCard) === asList, 'G7 a type clash resolves the same from either side')
}
{
  const bare = rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'no stamps', pos: 'a0' })
  const full = card({ title: 'stamped', desc: 'd', fu: { desc: T(2) } })
  const r = one(bare, full)
  t.eq([valueOf(r, 'title'), valueOf(r, 'desc'), typeof r.c], ['stamped', 'd', 'string'], 'a record without c (data that was not filled) still merges; its values count as the oldest')
}
{
  // input that normalised data never holds; the merge must still not lose or damage anything
  const stray = rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'A', pos: 'a0', c: T(3), fu: { c: T(9), title: T(4) } })
  const r = one(stray, card({ title: 'B', fu: { title: T(2) } }))
  t.eq([r.c, valueOf(r, 'title')], [T(1), 'A'], 'an fu entry named like a reserved key is not taken for a field: c stays the smaller c')
  const twice = data([card({ title: 'first line', fu: { title: T(5) } }), card({ desc: 'second line', fu: { desc: T(6) } })])
  const { data: m } = mergeData(twice, data([card()]))
  t.eq([m.records.length, valueOf(m.records[0], 'title'), valueOf(m.records[0], 'desc')], [1, 'first line', 'second line'], 'an id that repeats on one side is merged into one record, not dropped')
  t.eq(contentKey(mergeData(data([card()]), twice).data), contentKey(m), 'G7 and the same from the other side')
}
t.eq(lopsided, [], 'G7 all ' + pairs + ' record pairs in this file merge to the same record from either side')

// --- diffData -------------------------------------------------------------------------------------------
{
  const c1 = card()
  const c2 = card({ id: 'c_2' })
  const c3 = card({ id: 'c_3', deleted: true, fu: { deleted: T(2) } })
  const c4 = card({ id: 'c_4' })
  const c1b = card({ title: 'Renamed', fu: { title: T(5) } })
  const c2b = card({ id: 'c_2', deleted: true, fu: { deleted: T(5) } })
  const c3b = card({ id: 'c_3', fu: { deleted: T(5) } })
  const c5 = card({ id: 'c_5', desc: 'new', fu: { due: T(6) } })
  const from = data([WS, c1, c2, c3, c4])
  const to = data([WS, c1b, c2b, c3b, c5])
  const changes = diffData(from, to)
  t.eq(changes.map((ch) => ch.id + ' ' + ch.kind), ['c_1 update', 'c_2 delete', 'c_3 restore', 'c_5 create', 'c_4 purge'], 'diffData kinds: update, delete, restore, create, purge')
  t.eq(changes.map((ch) => ch.fields), [['title'], ['deleted'], ['deleted'], ['desc', 'due', 'list', 'pos', 'title'], ['list', 'pos', 'title']], 'diffData fields: the fields whose value or stamp changed; every field for a create or a purge')
  t.ok(changes[0].before === c1 && changes[0].after === c1b, 'diffData update: before and after are the two records')
  t.ok(changes[3].before === null && changes[3].after === c5, 'diffData create: before is null')
  t.ok(changes[4].before === c4 && changes[4].after === null, 'diffData purge: after is null')
  t.eq(changes.map((ch) => ch.type), ['card', 'card', 'card', 'card', 'card'], 'diffData every change carries the record type')
  t.eq(Object.keys(changes[0]), ['id', 'type', 'kind', 'fields', 'before', 'after'], 'diffData change shape')
  t.eq(diffData(to, from).map((ch) => ch.id + ' ' + ch.kind), ['c_1 update', 'c_2 restore', 'c_3 delete', 'c_4 create', 'c_5 purge'], 'diffData the other way round turns each change into its opposite')
}
{
  const same = data([WS, card(), card({ id: 'c_2' })])
  const twin = data([rec({ id: 'ws', type: 'workspace', c: SEED_STAMP }), card(), card({ id: 'c_2' })])
  t.eq(diffData(same, twin), [], 'diffData compares by line: equal records in other objects are no change')
  t.eq(diffData(same, same), [], 'diffData of a copy with itself is empty')
  const stampOnly = diffData(data([card({ fu: { title: T(2) } })]), data([card({ fu: { title: T(3) } })]))
  t.eq(stampOnly.map((ch) => [ch.kind, ch.fields]), [['update', ['title']]], 'diffData a field whose stamp changed while its value did not is listed')
  const cOnly = diffData(data([card({ desc: 'd', fu: { desc: T(4) } })]), data([card({ desc: 'd', c: T(2), fu: { desc: T(4) } })]))
  t.eq(cOnly.map((ch) => [ch.kind, ch.fields]), [['update', ['list', 'pos', 'title']]], 'diffData a changed c changes the stamp of every field without its own fu entry')
  const two = diffData(data([card()]), data([card({ title: 'Bye', deleted: true, fu: { deleted: T(3), title: T(3) } })]))
  t.eq(two.map((ch) => [ch.kind, ch.fields]), [['delete', ['deleted', 'title']]], 'diffData a delete that also changes a field is one delete change with both fields')
  const cleared = diffData(data([card({ desc: 'd' })]), data([card({ fu: { desc: T(3) } })]))
  t.eq(cleared.map((ch) => [ch.kind, ch.fields]), [['update', ['desc']]], 'diffData a cleared field is an update of that field')
  const born = diffData(data([]), data([card({ deleted: true, fu: { deleted: T(3) } })]))
  t.eq(born.map((ch) => [ch.kind, ch.fields]), [['create', ['deleted', 'list', 'pos', 'title']]], 'diffData a record that arrives already deleted is a create')
  const reordered = diffData(data([card({ recur: { every: 2, unit: 'w' } })]), data([card({ recur: { unit: 'w', every: 2 } })]))
  t.eq(reordered.map((ch) => [ch.kind, ch.fields]), [['update', ['recur']]], 'diffData a json value written with its keys in another order changes the line, so it is listed')
  const retyped = diffData(data([rec({ id: 'h_1', type: 'card', title: 'x', c: T(1) })]), data([rec({ id: 'h_1', type: 'list', name: 'x', c: T(1) })]))
  t.eq(retyped.map((ch) => [ch.kind, ch.type, ch.fields]), [['update', 'list', ['name', 'title']]], 'diffData a record whose type changed is an update carrying the new type')
}
{
  const A = data([WS, card({ title: 'A1', fu: { title: T(3) } }), card({ id: 'c_2' })])
  const B = data([WS, card({ desc: 'from b', fu: { desc: T(4) } }), card({ id: 'c_2' }), card({ id: 'c_9', title: 'new in b' })])
  const merged = mergeData(A, B).data
  t.eq(diffData(A, merged).map((ch) => [ch.id, ch.kind, ch.fields]), [['c_1', 'update', ['desc']], ['c_9', 'create', ['list', 'pos', 'title']]], 'diffData from a side to the merge result lists exactly what the other side brought')
  t.eq(diffData(merged, mergeData(merged, B).data), [], 'diffData G7 merging the same side again brings nothing')
}

t.done()
