// Merge (spec section 9): mergeData joins two copies of a workspace (G1 to G8), adoptExternal stamps a hand edit
// made on top of the base (G10), diffData lists what turns one copy into another. Pure: data in, new data out.
//
// How one record held by both sides merges (G2 to G4, in mergerecord.js), and why any number of copies converge (G7):
//
//   A copy SPEAKS about a field when it holds a value for it, or stamps it in `fu` later than its own `c`
//   (a cleared field). What it says is the pair (effective stamp, value). About every other field it is SILENT.
//
//   - silent with silent stays silent; silent with a statement gives the statement, whatever its stamp
//   - two statements: the later stamp stands; at equal stamps the larger canonical JSON text of the value (G3)
//     (and for two values equal there but written with their keys in another order, the larger written text)
//   - a `max` field keeps the larger value and the later stamp, each on its own
//   - `c` is the smaller of the two; each kept stamp is written into `fu` when it differs from it
//
//   Every line above is a join in an order that does not depend on the other fields or on `c`, so the whole
//   merge is commutative, associative and idempotent.
//
//   G2 says "an omitted field counts as its default value". Read as "default, written at this copy's `c`", that
//   cannot converge once two copies of a record have different `c` (hand-written records each loader filled in):
//   with stamps 1, 2, 3 take A {c:1}, B {c:3}, C {c:1, note:"v" stamped 2}. A with B is {c:1}, and with C keeps
//   the note. B with C first lets B's unwritten default at 3 clear the note, and A cannot bring it back. The
//   merged `c` is the smaller one, so "nothing else was written before 3" cannot be kept in the result. Hence
//   silence: a field nobody wrote never overrides a field somebody wrote. The value of a silent field is still
//   its default, and whenever both copies have the same `c` and stamps as the engine issues them (never before
//   `c`) the result is the one G2 describes. A clear stamped at or before its own record's `c` is silence too:
//   the format cannot tell it from an untouched field once `c` drops to that stamp (F11).
import { PlanfileError } from './errors.js'
import { cmp, sameValue } from './json.js'
import { cmpJson, mergeRecord, textOf, unionNames } from './mergerecord.js'
import { fillMissing } from './normalise.js'
import { canonRecord, fieldNames, recordLine, stampOf, valueOf } from './record.js'
import { compareRecords } from './registry.js'

/** Header keys with a rule of their own (G5, F13). Every other header key is content merged by text. */
const HEADER_RULED = Object.freeze(['schema', 'docId', 'rev', 'savedAt', 'savedBy', 'hlc'])
const HEADER_FIRST = Object.freeze(['format', 'schema', 'docId', 'rev', 'savedAt', 'savedBy', 'hlc'])

const missing = (x) => x === undefined || x === null
const isHeaderKey = (k) => k !== 'records' && k !== 'quarantine'

/** id → record, in first-seen order. An id that repeats on one side (never in normalised data) is merged, not dropped. */
function indexById(records) {
  const map = new Map()
  for (const rec of records) {
    const first = map.get(rec.id)
    map.set(rec.id, first === undefined ? rec : mergeRecord(first, rec, null))
  }
  return map
}

function inOrder(records) {
  for (let i = 1; i < records.length; i++) if (compareRecords(records[i - 1], records[i]) > 0) return false
  return true
}

/** G6: both quarantines as one, without exact duplicates, sorted by JSON text. The entries themselves are kept. */
function mergeQuarantine(qa, qb) {
  const byText = new Map()
  for (const list of [qa, qb]) {
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      const s = textOf(entry)
      if (!byText.has(s)) byText.set(s, entry)
    }
  }
  return Array.from(byText.keys()).sort().map((s) => byText.get(s))
}

/** G5 and F13. Throws before any record work when the two copies must not be merged. */
function mergeHeader(a, b, force) {
  if (a.schema !== b.schema) {
    throw new PlanfileError('E_MIGRATION', 'the two copies have different schemas (' + a.schema + ' and ' + b.schema + '): migrate the older one first', { a: a.schema, b: b.schema })
  }
  const da = missing(a.docId) ? null : a.docId
  const db = missing(b.docId) ? null : b.docId
  let docId = da === null ? db : da
  if (da !== null && db !== null && da !== db) {
    if (!force) throw new PlanfileError('E_DIFFERENT_DOC', 'the two copies are different workspaces (' + da + ' and ' + db + ')', { a: da, b: db })
    docId = cmp(da, db) > 0 ? da : db
  }
  const revA = typeof a.rev === 'number' ? a.rev : 0
  const revB = typeof b.rev === 'number' ? b.rev : 0
  const hlcA = typeof a.hlc === 'string' ? a.hlc : ''
  const hlcB = typeof b.hlc === 'string' ? b.hlc : ''
  const hlc = hlcA > hlcB ? hlcA : hlcB
  // who saved last: the larger rev; at equal revs the pair whose text is larger, so the two keys stay together
  const saver = revA !== revB ? (revA > revB ? a : b) : cmpJson([a.savedAt, a.savedBy], [b.savedAt, b.savedBy]) >= 0 ? a : b
  const ruled = {
    schema: a.schema,
    docId,
    rev: revA > revB ? revA : revB,
    savedAt: missing(saver.savedAt) ? null : saver.savedAt,
    savedBy: missing(saver.savedBy) ? null : saver.savedBy,
    hlc: hlc === '' ? null : hlc,
  }
  const names = new Set()
  for (const k of Object.keys(a)) if (isHeaderKey(k) && a[k] !== undefined) names.add(k)
  for (const k of Object.keys(b)) if (isHeaderKey(k) && b[k] !== undefined) names.add(k)
  const out = {}
  for (const k of HEADER_FIRST.concat(Array.from(names).sort())) {
    if (Object.hasOwn(out, k)) continue
    if (HEADER_RULED.includes(k)) out[k] = ruled[k]
    else if (!names.has(k)) continue
    else {
      // any other content key: kept when one side has it, the larger canonical JSON text when both do
      const va = Object.hasOwn(a, k) ? a[k] : undefined
      const vb = Object.hasOwn(b, k) ? b[k] : undefined
      out[k] = va === undefined ? vb : vb === undefined ? va : cmpJson(va, vb) >= 0 ? va : vb
    }
  }
  return out
}

/**
 * Join two copies of a workspace (filled data). Returns `{ data, report }`.
 * `report = { changes: [{ id, field, winner: 'a' | 'b', tie, a, b }], onlyA: [id], onlyB: [id] }`: one entry in
 * `changes` for every field whose values differed on a record both sides hold (`a` and `b` are the two values,
 * `tie` is true when their stamps were equal), plus one with `field: 'type'` when the two sides disagree on a
 * record's type. Card numbers are not repaired here (R14): that is the store's job after applying the result.
 * Throws E_MIGRATION when the schemas differ and E_DIFFERENT_DOC for two different workspaces without `force`.
 */
export function mergeData(a, b, { force = false } = {}) {
  const header = mergeHeader(a, b, force)
  const changes = []
  const onlyA = []
  const onlyB = []
  const inA = indexById(a.records)
  const inB = indexById(b.records)
  const records = []
  for (const ra of inA.values()) {
    const rb = inB.get(ra.id)
    if (rb === undefined) {
      onlyA.push(ra.id) // G1
      records.push(ra)
    } else records.push(mergeRecord(ra, rb, changes))
  }
  for (const rb of inB.values()) {
    if (inA.has(rb.id)) continue
    onlyB.push(rb.id) // G1
    records.push(rb)
  }
  if (!inOrder(records)) records.sort(compareRecords)
  return { data: { ...header, records, quarantine: mergeQuarantine(a.quarantine, b.quarantine) }, report: { changes, onlyA, onlyB } }
}

/** One disk record that the base also holds: stamp every field that changed in value while its stamp did not. */
function adoptRecord(base, disk, stamp) {
  let rec = disk
  if (missing(disk.c)) {
    // a line rewritten by hand without its stamps: it is still the base's record, so start from the base's stamps
    rec = { ...disk, c: base.c, fu: { ...base.fu, ...disk.fu } }
  }
  let fu = null
  for (const field of unionNames(fieldNames(rec), fieldNames(base))) {
    if (sameValue(valueOf(rec, field), valueOf(base, field)) || stampOf(rec, field) !== stampOf(base, field)) continue
    if (fu === null) fu = { ...rec.fu }
    fu[field] = stamp
  }
  const out = fu === null && rec === disk ? disk : canonRecord(fu === null ? rec : { ...rec, fu })
  return recordLine(out) === recordLine(base) ? base : out
}

/**
 * Ids of the entries that are in disk's quarantine and were not in the base's: lines a hand edit broke. Such a
 * record is not "missing from disk" (G10); its line waits in quarantine for a person to repair it.
 */
function newlyQuarantinedIds(base, disk) {
  const ids = new Set()
  if (!Array.isArray(disk.quarantine) || disk.quarantine.length === 0) return ids
  const before = new Set(Array.isArray(base.quarantine) ? base.quarantine.map(textOf) : [])
  for (const entry of disk.quarantine) {
    if (entry !== null && typeof entry === 'object' && typeof entry.id === 'string' && !before.has(textOf(entry))) ids.add(entry.id)
  }
  return ids
}

/**
 * G10: `disk` (normalised data, read from a file whose header equals the base's, so a hand edit on top of
 * `base`) with a stamp on every difference that has none. `stamp` is newer than every stamp in both. Returns
 * filled data with disk's header and quarantine, records in F9 order.
 * - a field whose value differs from the base while its effective stamp does not gets `fu[field] = stamp`
 * - a disk record the base holds, written without `c`, first takes the base's `c` and `fu` (its own `fu`
 *   entries, if it kept any, laid over them)
 * - a disk record the base does not hold gets `c = stamp` when it has none
 * - a base record missing from disk comes back deleted at `stamp`; one already deleted comes back unchanged,
 *   and so does one whose line is still on disk but went to quarantine on this read (broken, not removed)
 * - an ordered record left without `pos` gets a key after its siblings, as fillMissing does
 * Only call this when G9 says so: against a copy saved by another writer it would delete every record that
 * copy has not seen yet.
 */
export function adoptExternal(base, disk, stamp) {
  const inBase = new Map()
  for (const rec of base.records) inBase.set(rec.id, rec)
  const onDisk = new Set()
  const records = []
  for (const rec of disk.records) {
    onDisk.add(rec.id)
    const old = inBase.get(rec.id)
    records.push(old === undefined ? rec : adoptRecord(old, rec, stamp))
  }
  let parked = null
  for (const old of base.records) {
    if (onDisk.has(old.id)) continue
    if (parked === null) parked = newlyQuarantinedIds(base, disk)
    // gone from disk: deleted now. Not when it was deleted before, and not when its line is still there but broken.
    const keep = valueOf(old, 'deleted') === true || parked.has(old.id)
    records.push(keep ? old : canonRecord({ ...old, deleted: true, fu: { ...old.fu, deleted: stamp } }))
  }
  // R10 for what is still missing: `c` on new records, `pos` on ordered ones
  const filled = fillMissing({ ...disk, records, quarantine: Array.isArray(disk.quarantine) ? disk.quarantine : [] }, stamp).data
  return { ...filled, records: inOrder(filled.records) ? filled.records : filled.records.slice().sort(compareRecords) }
}

/** Fields whose value (as written) or effective stamp differs between two versions of a record. */
function changedFields(before, after) {
  const out = []
  for (const field of unionNames(fieldNames(before), fieldNames(after))) {
    const x = valueOf(before, field)
    const y = valueOf(after, field)
    if (stampOf(before, field) !== stampOf(after, field) || (x !== y && textOf(x) !== textOf(y))) out.push(field)
  }
  return out
}

/**
 * The record changes that turn `from` into `to`: `[{ id, type, kind, fields, before, after }]`, records compared
 * by their line. `kind` is `create` (absent → present), `delete` (`deleted` became true), `restore` (`deleted`
 * became false), `update` (anything else) or `purge` (present → absent). `fields` names the fields whose value
 * or stamp changed; for `create` and `purge` it names every field of the record. `before` and `after` are the
 * records, or null. Changes come in `to`'s record order, purges last in `from`'s order.
 */
export function diffData(from, to) {
  const old = new Map()
  for (const rec of from.records) old.set(rec.id, rec)
  const kept = new Set()
  const changes = []
  for (const after of to.records) {
    const id = after.id
    kept.add(id)
    const before = old.get(id)
    if (before === undefined) {
      changes.push({ id, type: after.type, kind: 'create', fields: fieldNames(after), before: null, after })
      continue
    }
    if (before === after || recordLine(before) === recordLine(after)) continue
    const was = valueOf(before, 'deleted') === true
    const is = valueOf(after, 'deleted') === true
    const kind = !was && is ? 'delete' : was && !is ? 'restore' : 'update'
    changes.push({ id, type: after.type, kind, fields: changedFields(before, after), before, after })
  }
  for (const before of from.records) {
    if (kept.has(before.id)) continue
    kept.add(before.id)
    changes.push({ id: before.id, type: before.type, kind: 'purge', fields: fieldNames(before), before, after: null })
  }
  return changes
}
