// adoptExternal (rule G10), what it buys (G11), and the stale-copy scenario that G9 exists for.
// The disk side is made the way the app gets it: the base's data text, edited as text, parsed and normalised.
import { suite } from '../lib/assert.mjs'
import { SEED_STAMP, isStamp, makeStamp } from '../../src/core/clock.js'
import { contentKey, parseDataText, sameHeader, serializeData } from '../../src/core/format.js'
import { sameValue } from '../../src/core/json.js'
import { adoptExternal, diffData, mergeData } from '../../src/core/merge.js'
import { fillMissing, normaliseData } from '../../src/core/normalise.js'
import { canonRecord, fieldNames, recordLine, stampOf, valueOf } from '../../src/core/record.js'
import { compareRecords, isOrdered } from '../../src/core/registry.js'

const t = suite('m3-adopt')

const T = (n, client = 'aaaa') => makeStamp(n * 1000, 0, client)
/** The stamp the app makes for an adoption: newer than everything in memory and on disk, client 0ext. */
const EXT = T(100, '0ext')
const rec = canonRecord
const get = (d, id) => d.records.find((r) => r.id === id)
const HEADER = { format: 'planfile', schema: 1, docId: 'w_doc', rev: 5, savedAt: '2026-12-24T03:00:00.000Z', savedBy: 'aaaa', hlc: T(40) }
const data = (records, extra = {}) => ({ ...HEADER, ...extra, records, quarantine: extra.quarantine || [] })

const ws = rec({ id: 'ws', type: 'workspace', name: 'Plan', cardSeq: 3, c: SEED_STAMP, fu: { cardSeq: T(12), name: T(1) } })
const board = rec({ id: 'b_1', type: 'board', name: 'Board', pos: 'a0', c: T(2) })
const list = rec({ id: 'l_1', type: 'list', board: 'b_1', name: 'Todo', pos: 'a0', c: T(3) })
const c1 = rec({ id: 'c_1', type: 'card', list: 'l_1', title: 'Fix login', num: 1, pos: 'a0', due: '2027-01-15', c: T(10), fu: { due: T(11) } })
const c2 = rec({ id: 'c_2', type: 'card', list: 'l_1', title: 'Write docs', num: 2, pos: 'a1', c: T(11) })
const c3 = rec({ id: 'c_3', type: 'card', list: 'l_1', title: 'Ship it', num: 3, pos: 'a2', desc: 'soon', c: T(12), fu: { desc: T(13) } })
const BASE = data([ws, board, list, c1, c2, c3])

/**
 * A hand edit of a data text. `change`: [find, replace] pairs applied to the record line that holds `find`.
 * `remove`: ids whose record line is deleted. `add`: record lines put first in the records array.
 */
function handEdit(text, { change = [], remove = [], add = [] }) {
  const lines = text.split('\n')
  const from = lines.indexOf('"records":[') + 1
  const to = lines.indexOf('],', from)
  let records = lines.slice(from, to).map((l) => (l.endsWith(',') ? l.slice(0, -1) : l))
  for (const [find, replace] of change) {
    const i = records.findIndex((l) => l.includes(find))
    if (i < 0) throw new Error('nothing to edit: ' + find)
    records[i] = records[i].replace(find, replace)
  }
  for (const id of remove) {
    const n = records.length
    records = records.filter((l) => !l.startsWith('{"id":"' + id + '"'))
    if (records.length !== n - 1) throw new Error('no line for ' + id)
  }
  records = add.concat(records)
  return lines.slice(0, from).concat(records.map((l, i) => (i < records.length - 1 ? l + ',' : l)), lines.slice(to)).join('\n')
}
/** What the app holds after reading a file: normalised data (records may lack c and pos). */
const read = (text) => normaliseData(parseDataText(text)).data
const stampsOf = (d) => {
  const all = new Set()
  for (const r of d.records) {
    all.add(r.c)
    for (const s of Object.values(r.fu || {})) all.add(s)
  }
  return all
}
const isFilled = (d) => d.records.every((r) => isStamp(r.c) && (!isOrdered(r.type) || typeof r.pos === 'string'))
const inFileOrder = (d) => d.records.every((r, i) => i === 0 || compareRecords(d.records[i - 1], r) < 0)

// --- (1) a hand edit on top of the base -------------------------------------------------------------------
{
  const baseText = serializeData(BASE)
  const disk = read(handEdit(baseText, {
    change: [['"title":"Fix login"', '"title":"Fix login page"']],
    remove: ['c_2'],
    add: ['{"id":"c_new","type":"card","list":"l_1","title":"Added by hand"}'],
  }))
  t.ok(sameHeader(disk, BASE), 'G9 a hand edit leaves the header as it was, which is how the app knows to adopt')
  t.ok(get(disk, 'c_new').c === undefined && get(disk, 'c_2') === undefined && stampOf(get(disk, 'c_1'), 'title') === T(10), 'the edited file has no stamp for any of the three changes')

  const adopted = adoptExternal(BASE, disk, EXT)
  const a1 = get(adopted, 'c_1')
  t.eq(valueOf(a1, 'title'), 'Fix login page', 'G10 the changed field keeps the value from disk')
  t.eq([a1.c, a1.fu], [T(10), { due: T(11), title: EXT }], 'G10 the changed field gets the fresh stamp; c and the other stamps stay')
  const a2 = get(adopted, 'c_2')
  t.eq([valueOf(a2, 'deleted'), stampOf(a2, 'deleted')], [true, EXT], 'G10 a record whose line was removed is marked deleted with the fresh stamp')
  t.eq([valueOf(a2, 'title'), a2.c, valueOf(a2, 'pos')], ['Write docs', T(11), 'a1'], 'G10 the tombstone keeps all its fields, so it can be restored')
  const an = get(adopted, 'c_new')
  t.eq([an.c, an.fu], [EXT, undefined], 'G10 a new record without c gets the fresh stamp as its c')
  t.ok(typeof an.pos === 'string' && an.pos > 'a2', 'R10 the new card gets a pos after its siblings', an.pos)
  t.ok(get(adopted, 'c_3') === c3 && get(adopted, 'ws') === ws && get(adopted, 'b_1') === board && get(adopted, 'l_1') === list, 'G10 untouched records are the base\'s own objects')
  t.eq(diffData(BASE, adopted).map((ch) => [ch.id, ch.kind, ch.fields]), [['c_1', 'update', ['title']], ['c_2', 'delete', ['deleted']], ['c_new', 'create', ['list', 'pos', 'title']]], 'G10 adoptExternal stamps exactly those three differences and nothing else')
  const fresh = Array.from(stampsOf(adopted)).filter((s) => !stampsOf(BASE).has(s))
  t.eq(fresh, [EXT], 'G10 the only new stamp anywhere is the one passed in')
  t.ok(isFilled(adopted) && inFileOrder(adopted), 'G10 the result is filled data in file order')
  t.ok(sameHeader(adopted, disk) && adopted.quarantine.length === 0, 'G10 the result carries disk\'s header and quarantine')
  t.ok(serializeData(BASE) === baseText && get(disk, 'c_new').c === undefined, 'adoptExternal changes neither the base nor the disk data')

  // The memory copy: an OLDER unsaved edit to the same field, plus unrelated unsaved work.
  const memory = data([
    rec({ ...ws, cardSeq: 4, fu: { ...ws.fu, cardSeq: T(53, 'mmmm') } }),
    board,
    list,
    rec({ ...c1, title: 'Local title', desc: 'local desc', fu: { ...c1.fu, desc: T(51, 'mmmm'), title: T(50, 'mmmm') } }),
    rec({ ...c2, title: 'Docs, edited locally', fu: { title: T(54, 'mmmm') } }),
    rec({ ...c3, done: true, fu: { ...c3.fu, done: T(52, 'mmmm') } }),
    rec({ id: 'c_local', type: 'card', list: 'l_1', title: 'Unsaved new card', num: 4, pos: 'a3', c: T(53, 'mmmm') }),
  ])
  const { data: merged, report } = mergeData(memory, adopted)
  t.eq(valueOf(get(merged, 'c_1'), 'title'), 'Fix login page', 'G11 the adopted hand edit beats the older unsaved local edit to the same field')
  t.eq(report.changes.filter((ch) => ch.id === 'c_1' && ch.field === 'title'), [{ id: 'c_1', field: 'title', winner: 'b', tie: false, a: 'Local title', b: 'Fix login page' }], 'G8 G12 the report names the local value that was discarded')
  t.eq(valueOf(get(merged, 'c_1'), 'desc'), 'local desc', 'G11 an unsaved local edit to another field of the same card survives')
  t.eq([valueOf(get(merged, 'c_3'), 'done'), valueOf(get(merged, 'ws'), 'cardSeq')], [true, 4], 'G11 unsaved local edits to other records survive')
  t.ok(get(merged, 'c_local') === memory.records[6] && valueOf(get(merged, 'c_local'), 'deleted') === false, 'G1 G11 the unsaved new card survives')
  t.eq([valueOf(get(merged, 'c_new'), 'title'), valueOf(get(merged, 'c_new'), 'deleted')], ['Added by hand', false], 'G1 the record added by hand arrives')
  t.eq([valueOf(get(merged, 'c_2'), 'deleted'), valueOf(get(merged, 'c_2'), 'title')], [true, 'Docs, edited locally'], 'G4 G11 the line removed by hand stays deleted although the card was edited locally before; the edit is kept in the tombstone')
  t.eq([report.onlyA, report.onlyB], [['c_local'], ['c_new']], 'G8 the report lists the records only one side had')
  t.eq(contentKey(mergeData(adopted, memory).data), contentKey(merged), 'G7 the same result with the sides swapped')

  // Why adopting is needed: without a stamp the hand edit has no way to win.
  const notAdopted = mergeData(memory, fillMissing(disk, EXT).data).data
  t.eq([valueOf(get(notAdopted, 'c_1'), 'title'), valueOf(get(notAdopted, 'c_2'), 'deleted')], ['Local title', false], 'G10 (why) merged without adopting, the hand edit would lose to the local edit and the removed line would come back')

  // A local edit made after the adoption is newer again, and wins the next merge.
  const later = data([rec({ ...get(merged, 'c_1'), title: 'Typed after the reload', fu: { ...get(merged, 'c_1').fu, title: T(101, 'mmmm') } })])
  t.eq(valueOf(get(mergeData(later, adopted).data, 'c_1'), 'title'), 'Typed after the reload', 'G11 an edit made after the adoption has a newer stamp and wins')

  // Once the merge result is saved it is the new base: reading it back, there is nothing left to adopt.
  const saved = { ...merged, rev: 6 }
  const again = adoptExternal(saved, read(serializeData(saved)), T(200, '0ext'))
  t.ok(again.records.length === saved.records.length && again.records.every((r, i) => r === saved.records[i]), 'G10 adopting an unchanged file stamps nothing: every record is the base\'s own object')
  t.eq(contentKey(again), contentKey(saved), 'G10 and the content is the base\'s content')
}

// --- (2) the stale copy behind G9 -------------------------------------------------------------------------
{
  // rev 5 is an old save. This tab then made five cards and saved rev 6, so its base and its memory hold them.
  const old = BASE
  const five = [0, 1, 2, 3, 4].map((i) => rec({ id: 'c_n' + i, type: 'card', list: 'l_1', title: 'New card ' + i, num: 4 + i, pos: 'a' + (3 + i), c: T(60 + i, 'mmmm') }))
  const base = data([rec({ ...ws, cardSeq: 8, fu: { ...ws.fu, cardSeq: T(64, 'mmmm') } }), board, list, c1, c2, c3, ...five], { rev: 6, savedBy: 'mmmm', hlc: T(64, 'mmmm') })
  const memory = base
  // A sync tool (or a restore, or a slow second device) then puts the old copy back on disk.
  const disk = read(serializeData(old))
  t.ok(!sameHeader(disk, base), 'G9 a stale copy written by a Planfile has another header (rev, hlc), so the app does not adopt')

  // What the app does when the headers differ: a plain merge. Nothing missing from disk is treated as deleted.
  const { data: merged, report } = mergeData(memory, fillMissing(disk, EXT).data)
  t.eq(five.map((r) => get(merged, r.id) === r), [true, true, true, true, true], 'G9 G1 mergeData(memory, oldCopy) without adoptExternal keeps all 5 new cards, untouched')
  t.eq(report.onlyA, five.map((r) => r.id), 'G8 the report lists them as held by memory only')
  t.eq(contentKey(merged), contentKey(memory), 'G9 the stale copy changes nothing: memory already holds everything it has')
  t.eq([merged.rev, merged.hlc], [6, T(64, 'mmmm')], 'G5 and the newer bookkeeping stays')

  // Calling adoptExternal here would be wrong, and this is what it would do: the five cards are in the base and
  // not on disk, so they would count as lines removed by hand, be stamped deleted with a stamp newer than
  // anything in memory, and the merge would then delete them. That is the bug G9 prevents.
  const wrong = mergeData(memory, adoptExternal(base, disk, EXT)).data
  t.eq(five.map((r) => valueOf(get(wrong, r.id), 'deleted')), [true, true, true, true, true], 'G9 (why) adopting the stale copy would delete the 5 new cards')
}

// --- (3) a base record already deleted and missing from disk ----------------------------------------------
{
  const gone = rec({ id: 'c_gone', type: 'card', list: 'l_1', title: 'Deleted long ago', num: 9, pos: 'a9', deleted: true, c: T(5), fu: { deleted: T(20) } })
  const base = data([ws, board, list, c1, gone])
  const disk = read(handEdit(serializeData(base), { remove: ['c_gone'] }))
  const adopted = adoptExternal(base, disk, EXT)
  t.ok(get(adopted, 'c_gone') === gone, 'G10 a base record that was already deleted and is missing from disk comes back unchanged')
  t.eq(stampOf(get(adopted, 'c_gone'), 'deleted'), T(20), 'G10 its deletion keeps the old stamp: no fresh stamp is spent on it')
  t.eq(diffData(base, adopted), [], 'G10 so nothing at all changed')
}

// --- (4) a disk record without c that the base holds ------------------------------------------------------
{
  const text = serializeData(BASE)
  const rewritten = read(handEdit(text, {
    remove: ['c_1', 'c_2', 'c_3'],
    add: [
      '{"id":"c_1","type":"card","title":"Fix login (urgent)","list":"l_1","num":1,"pos":"a0","due":"2027-01-15"}',
      '{"id":"c_2","type":"card","list":"l_1","title":"Write docs","num":2,"pos":"a1"}',
      '{"id":"c_3","type":"card","list":"l_1","title":"Ship it","num":3,"pos":"a2","fu":{"title":"' + T(70, 'tool') + '"}}',
    ],
  }))
  t.ok(rewritten.records.filter((r) => r.c === undefined).length === 3, 'the three rewritten lines have no c')
  const adopted = adoptExternal(BASE, rewritten, EXT)
  const a1 = get(adopted, 'c_1')
  t.eq([a1.c, a1.fu], [T(10), { due: T(11), title: EXT }], 'G10 a disk record without c takes the base\'s c and fu; unchanged fields keep the base\'s stamps, the changed one gets the fresh stamp')
  t.eq([valueOf(a1, 'title'), valueOf(a1, 'due'), stampOf(a1, 'pos')], ['Fix login (urgent)', '2027-01-15', T(10)], 'G10 its values are the ones on disk')
  t.ok(get(adopted, 'c_2') === c2, 'G10 a line rewritten without stamps but with the same values is the base\'s record again')
  const a3 = get(adopted, 'c_3')
  t.eq([valueOf(a3, 'desc'), stampOf(a3, 'desc')], [null, EXT], 'G10 a field the rewritten line left out is cleared with the fresh stamp')
  t.eq([a3.c, stampOf(a3, 'title')], [T(12), T(70, 'tool')], 'G10 an fu entry the rewritten line did carry is laid over the base\'s stamps')
  t.ok(isFilled(adopted) && inFileOrder(adopted), 'G10 the result is filled data in file order')
  const memory = data([ws, board, list, rec({ ...c1, due: '2027-02-01', fu: { due: T(50, 'mmmm') } }), c2, c3])
  const merged = mergeData(memory, adopted).data
  t.eq([valueOf(get(merged, 'c_1'), 'title'), valueOf(get(merged, 'c_1'), 'due')], ['Fix login (urgent)', '2027-02-01'], 'G10 G11 because the base\'s stamps were kept, the rewritten line does not undo a local edit to a field it did not change')
}

// --- more of G10 ------------------------------------------------------------------------------------------
{
  // a tool that maintains stamps itself is left alone
  const disk = read(handEdit(serializeData(BASE), { change: [['"desc":"soon"', '"desc":"stamped by a tool"'], ['"fu":{"desc":"' + T(13) + '"}', '"fu":{"desc":"' + T(30, 'tool') + '"}']] }))
  const adopted = adoptExternal(BASE, disk, EXT)
  t.eq([valueOf(get(adopted, 'c_3'), 'desc'), stampOf(get(adopted, 'c_3'), 'desc')], ['stamped by a tool', T(30, 'tool')], 'G10 a field whose stamp changed with its value is not restamped')
  t.ok(get(adopted, 'c_3') === get(disk, 'c_3'), 'G10 such a record is passed through as it was read')
}
{
  // a field with no stamp of its own (written when the record was made) taken out of the line by hand
  const disk = read(handEdit(serializeData(BASE), { change: [['"num":3,', ''], ['"due":"2027-01-15",', '']] }))
  const adopted = adoptExternal(BASE, disk, EXT)
  t.eq([valueOf(get(adopted, 'c_3'), 'num'), get(adopted, 'c_3').fu], [null, { desc: T(13), num: EXT }], 'G10 a field removed from a line is a clear with the fresh stamp, also when the field had no fu entry before')
  t.eq([valueOf(get(adopted, 'c_1'), 'due'), get(adopted, 'c_1').fu], [null, { due: EXT }], 'G10 and when it had one, the fresh stamp replaces it')
  const memory = data([ws, board, list, rec({ ...c1, due: '2027-03-03', fu: { due: T(50, 'mmmm') } }), c2, c3])
  t.eq(valueOf(get(mergeData(memory, adopted).data, 'c_1'), 'due'), null, 'G11 the hand-made clear beats the older local edit')
}
{
  // pos removed by hand, and a new record that brings its own c
  const disk = read(handEdit(serializeData(BASE), {
    change: [['"num":2,"pos":"a1",', '"num":2,']],
    add: ['{"id":"c_own","type":"card","list":"l_1","title":"Has its own c","pos":"a5","c":"' + T(33, 'tool') + '"}', '{"id":"x_1","type":"widget","anything":{"at":"all"}}'],
  }))
  const adopted = adoptExternal(BASE, disk, EXT)
  const a2 = get(adopted, 'c_2')
  t.ok(a2.pos > 'a5' && stampOf(a2, 'pos') === EXT, 'G10 R10 an ordered record left without pos gets a key after its siblings, stamped fresh', a2.pos)
  t.eq([get(adopted, 'c_own').c, get(adopted, 'c_own').fu], [T(33, 'tool'), undefined], 'G10 a new record that has a c keeps it')
  t.eq([get(adopted, 'x_1').c, valueOf(get(adopted, 'x_1'), 'anything')], [EXT, { at: 'all' }], 'G10 R1 a new record of an unknown type gets a c and keeps its fields')
  t.eq(adopted.records.map((r) => r.id), ['ws', 'b_1', 'l_1', 'c_1', 'c_2', 'c_3', 'c_own', 'x_1'], 'G10 F9 the result is in file order')
}
{
  // a tombstone restored by hand, and unknown fields edited by hand
  const dead = rec({ ...c2, deleted: true, extra: 'x', fu: { deleted: T(20), extra: T(21) } })
  const base = data([ws, board, list, c1, dead, c3])
  const disk = read(handEdit(serializeData(base), { change: [['"deleted":true,', ''], ['"extra":"x"', '"extra":{"now":"an object"}']] }))
  const adopted = adoptExternal(base, disk, EXT)
  const a2 = get(adopted, 'c_2')
  t.eq([valueOf(a2, 'deleted'), stampOf(a2, 'deleted')], [false, EXT], 'G10 removing "deleted":true by hand is a restore with the fresh stamp')
  t.eq([valueOf(a2, 'extra'), stampOf(a2, 'extra')], [{ now: 'an object' }, EXT], 'G10 R1 an unknown field changed by hand is stamped like any other')
  const memory = data([ws, board, list, c1, rec({ ...dead, fu: { deleted: T(25, 'mmmm'), extra: T(21) } }), c3])
  t.eq(valueOf(get(mergeData(memory, adopted).data, 'c_2'), 'deleted'), false, 'G11 the hand restore beats the older local delete')
}
{
  // a line broken by hand goes to quarantine: its record is not "missing from disk"
  const disk = read(handEdit(serializeData(BASE), { change: [['"title":"Write docs"', '"title":{"not":"a string"}']] }))
  t.eq([get(disk, 'c_2'), disk.quarantine.length], [undefined, 1], 'R8 the broken line is quarantined by the loader')
  const adopted = adoptExternal(BASE, disk, EXT)
  t.ok(get(adopted, 'c_2') === c2, 'G10 a record whose line went to quarantine on this read is kept as the base has it, not deleted')
  t.eq(adopted.quarantine, disk.quarantine, 'R8 and the broken line stays in quarantine for a person to repair')
  // the same id in quarantine from an earlier read does not protect a line that is removed now
  const base = data(BASE.records, { quarantine: disk.quarantine })
  const removed = read(handEdit(serializeData(base), { remove: ['c_2'] }))
  t.eq(valueOf(get(adoptExternal(base, removed, EXT), 'c_2'), 'deleted'), true, 'G10 an old quarantine entry with the same id does not stop a removed line from counting as deleted')
}
{
  // the ws line removed by hand: the loader puts a bare one back, adoption stamps what that changes
  const disk = read(handEdit(serializeData(BASE), { remove: ['ws'] }))
  const adopted = adoptExternal(BASE, disk, EXT)
  const merged = mergeData(BASE, adopted).data
  t.eq([valueOf(get(merged, 'ws'), 'name'), valueOf(get(merged, 'ws'), 'cardSeq')], ['Plan', 3], 'G10 a removed ws line does not wipe the workspace name or lower cardSeq: their stamps differ from the bare record\'s')
  t.eq(recordLine(get(merged, 'ws')), recordLine(ws), 'G10 the workspace record comes out as the base had it')
}

// --- G10 and G11 as a property, on random bases, random unsaved local edits and random hand edits ------------
// For every field of every record the base holds:
//   after adoptExternal: its stamp is the fresh one if the hand edit changed its value, else the base's stamp
//   after mergeData(memory, adopted): its value is disk's if the hand edit changed it, else memory's
{
  function mulberry32(seed) {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let x = a
      x = Math.imul(x ^ (x >>> 15), x | 1)
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296
    }
  }
  const POOL = { title: ['A', 'B', 'C'], desc: ['x', 'y'], due: ['2027-01-01', '2027-02-02'], done: [true], estimate: [1, 2], labels: [['t_1'], ['t_2']], xtra: ['u', { k: 1 }], deleted: [true] }
  const FIELDS = Object.keys(POOL)
  const CASES = 400
  const bad = { stamps: [], values: [], records: [], shape: [] }
  const note = (list, seed, text) => list.length < 3 && list.push('seed ' + seed + ': ' + text)
  let handChanges = 0
  let localEdits = 0
  let overridden = 0
  for (let n = 0; n < CASES; n++) {
    const seed = 4242 + n
    const rand = mulberry32(seed)
    const int = (k) => Math.floor(rand() * k)
    const pick = (l) => l[int(l.length)]
    const chance = (p) => rand() < p
    const cards = []
    for (let i = 0; i < 6; i++) {
      const o = { id: 'c_' + i, type: i === 5 ? 'widget' : 'card', list: 'l_1', pos: 'a' + i, title: pick(POOL.title), c: T(1 + int(20)), fu: {} }
      for (const f of FIELDS) {
        if (f === 'title' || !chance(0.4)) continue
        if (chance(0.8)) o[f] = pick(POOL[f])
        if (chance(0.6)) o.fu[f] = T(21 + int(20)) // with no value: a field cleared earlier
      }
      cards.push(rec(o))
    }
    const base = data([ws, board, list, ...cards])
    const copy = () => new Map(cards.map((r) => [r.id, { ...r, fu: { ...r.fu } }]))

    // memory: unsaved local edits, all older than the adoption stamp
    const mem = copy()
    const touched = []
    for (let k = int(7); k > 0; k--) {
      const r = mem.get('c_' + int(6))
      const f = pick(FIELDS)
      if (chance(0.3)) delete r[f]
      else r[f] = pick(POOL[f])
      r.fu[f] = T(41 + int(50), 'mmmm')
      touched.push([r.id, f])
      localEdits++
    }
    if (chance(0.5)) mem.set('c_local', { id: 'c_local', type: 'card', list: 'l_1', pos: 'a8', title: 'local', c: T(95, 'mmmm') })
    const memory = data([ws, board, list, ...Array.from(mem.values(), rec)])

    // disk: hand edits, none of them stamped
    const dsk = copy()
    for (let k = 1 + int(6); k > 0; k--) {
      // half of the time the hand edit goes for a field that also has an unsaved local edit
      const [id, f] = touched.length > 0 && chance(0.5) ? pick(touched) : ['c_' + int(6), pick(FIELDS)]
      const r = dsk.get(id)
      if (!r) continue
      const what = rand()
      if (what < 0.12) dsk.delete(id) // the line is removed
      else if (what < 0.25) {
        delete r.c // the line is rewritten without its stamps
        delete r.fu
      } else if (chance(0.3)) delete r[f]
      else r[f] = pick(POOL[f])
    }
    if (chance(0.5)) dsk.set('c_hand', { id: 'c_hand', type: 'card', list: 'l_1', title: 'by hand' })
    const disk = read(serializeData(data([ws, board, list, ...Array.from(dsk.values(), rec)])))

    const adopted = adoptExternal(base, disk, EXT)
    const merged = mergeData(memory, adopted).data
    if (!adopted.records.every((r, i) => isStamp(r.c) && (!isOrdered(r.type) || typeof r.pos === 'string') && (i === 0 || compareRecords(adopted.records[i - 1], r) < 0))) note(bad.shape, seed, 'adopted data is not filled or not in file order')
    for (const b of cards) {
      const d = get(disk, b.id)
      const a = get(adopted, b.id)
      const m = get(memory, b.id)
      const out = get(merged, b.id)
      if (!a || !out) {
        note(bad.records, seed, b.id + ' is missing')
        continue
      }
      for (const f of new Set([...FIELDS, ...fieldNames(b), ...fieldNames(m), ...(d ? fieldNames(d) : [])])) {
        // what the file says now: a removed line says "deleted", unless the record was deleted already
        const onDisk = d ? valueOf(d, f) : f === 'deleted' ? true : valueOf(b, f)
        const byHand = !sameValue(onDisk, valueOf(b, f))
        if (byHand) handChanges++
        if (byHand && !sameValue(valueOf(m, f), valueOf(b, f))) overridden++
        const wantStamp = byHand ? EXT : stampOf(b, f)
        if (stampOf(a, f) !== wantStamp || !sameValue(valueOf(a, f), onDisk)) note(bad.stamps, seed, b.id + '.' + f + ' adopted as ' + JSON.stringify(valueOf(a, f)) + ' @' + stampOf(a, f) + ', want ' + JSON.stringify(onDisk) + ' @' + wantStamp + ' :: base ' + recordLine(b) + ' disk ' + (d ? recordLine(d) : '(removed)'))
        const want = byHand ? onDisk : valueOf(m, f)
        if (!sameValue(valueOf(out, f), want)) note(bad.values, seed, b.id + '.' + f + ' merged to ' + JSON.stringify(valueOf(out, f)) + ', want ' + JSON.stringify(want) + ' :: base ' + recordLine(b) + ' memory ' + recordLine(m) + ' disk ' + (d ? recordLine(d) : '(removed)'))
      }
    }
    for (const [id, source] of [['c_local', mem], ['c_hand', dsk]]) {
      if (!source.has(id)) continue
      const out = get(merged, id)
      if (!out || valueOf(out, 'deleted') !== false || valueOf(out, 'title') !== source.get(id).title) note(bad.records, seed, id + ' did not arrive')
    }
    const hand = get(adopted, 'c_hand')
    if (hand && (hand.c !== EXT || hand.fu !== undefined)) note(bad.stamps, seed, 'the hand-written record did not get c = the fresh stamp')
  }
  console.log('# adopt property: ' + CASES + ' cases, ' + handChanges + ' fields changed by hand (' + overridden + ' of them against a local edit), ' + localEdits + ' local edits')
  t.eq(bad.stamps, [], 'G10 in ' + CASES + ' random cases every field changed by hand gets the fresh stamp, and no other field of a base record changes its stamp')
  t.eq(bad.values, [], 'G11 in ' + CASES + ' random cases the merged value is the hand edit where there was one, and memory\'s value everywhere else')
  t.eq(bad.records, [], 'G1 G10 records made by hand or made locally all arrive, and no base record is lost')
  t.eq(bad.shape, [], 'G10 every adopted result is filled data in file order')
  t.ok(handChanges > 500 && overridden > 100, 'G10 G11 the generator produced hand edits, many of them against a local edit', handChanges + ' / ' + overridden)
}

t.done()
