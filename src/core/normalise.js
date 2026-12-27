// Loading (spec 7.6): quarantine what cannot be a record (R8), make the lossless repairs (R9) and fill in
// what a hand-written record may leave out (R10). Nothing here drops or rewrites data it does not understand (R1).
import { SEED_STAMP, isStamp } from './clock.js'
import { PlanfileError } from './errors.js'
import { isId } from './ids.js'
import { cmp, stableStringify } from './json.js'
import { mergeRecord } from './mergerecord.js'
import { keyBetween } from './order.js'
import { canonRecord } from './record.js'
import { POS_RE, RESERVED, fieldDef, isFieldName, isOrdered, isTypeName, normaliseValue, parentField } from './registry.js'

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const POS_MAX = 64
const OLD_REASON = 'quarantined earlier'

/**
 * How long a value could be up to 2026.12.5. Nothing is too long now (DECISIONS 64), but a copy of that age still sets
 * a record with a longer one aside, and this table tells such an entry from one that is there for another reason.
 */
const HELD = { workspace: { name: 200, keyPrefix: 8 }, member: { name: 100 }, label: { name: 60 }, sprint: { name: 200 }, board: { name: 200 }, list: { name: 200 }, card: { title: 500, cover: 20 }, check: { text: 500 }, view: { name: 200 } }
const HELD_TEXT = 100000
const HELD_JSON = 20000

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)
const missing = (x) => x === undefined || x === null

/** A short printable form of any value, for a reason text. */
function show(x) {
  const s = String(JSON.stringify(x))
  return s.length > 40 ? s.slice(0, 40) + '...' : s
}

function kindOf(x) {
  if (x === null || x === undefined) return String(x)
  return Array.isArray(x) ? 'a list' : 'a ' + typeof x
}

/**
 * Why `entry` cannot be a record (R8), or null when it can. The checks run in the order of the contract in
 * docs/INTERNALS.md. `seen` is the set of ids already taken, or null to judge the entry on its own.
 * `fixes`, when given, collects the lossless repairs (R9) as a flat list: field, value, field, value.
 * A `c`, an `fu` or an `fu` entry that is null counts as absent, the way a null field does.
 */
function faultOf(entry, seen, fixes) {
  if (!isObject(entry)) return 'not an object (' + kindOf(entry) + ')'
  const id = entry.id
  if (!isId(id)) return id === undefined ? 'no id' : 'invalid id ' + show(id)
  const type = entry.type
  if (!isTypeName(type)) return type === undefined ? 'no type' : 'invalid type ' + show(type)
  if (seen !== null && seen.has(id)) return 'duplicate id ' + id + ': an earlier record has it'
  const keys = Object.keys(entry)
  for (const key of keys) {
    if (!RESERVED.includes(key) && !isFieldName(key)) return 'invalid field name ' + show(key)
  }
  const c = entry.c
  if (!missing(c) && !isStamp(c)) return 'c is not a stamp: ' + show(c)
  const fu = entry.fu
  if (!missing(fu)) {
    if (!isObject(fu)) return 'fu is not an object of field stamps (' + kindOf(fu) + ')'
    for (const key of Object.keys(fu)) {
      if (!isFieldName(key)) return 'fu names an invalid field ' + show(key)
      const stamp = fu[key]
      if (stamp !== null && !isStamp(stamp)) return 'fu.' + key + ' is not a stamp: ' + show(stamp)
    }
  }
  for (const key of keys) {
    if (RESERVED.includes(key)) continue
    const def = fieldDef(type, key)
    if (def === null) continue
    const res = normaliseValue(def, entry[key])
    if (!res.ok) return 'field ' + key + ': ' + res.reason
    if (res.fixed && fixes !== null) fixes.push(key, res.value)
  }
  return null
}

function problemOf(entry, reason) {
  return { where: 'quarantine', id: isObject(entry) && typeof entry.id === 'string' ? entry.id : null, reason, entry }
}

/** Why an entry would be quarantined on its own, or null when it looks like a valid record. */
export function quarantineReason(entry) {
  return faultOf(entry, null, null)
}

/** Was `entry`, a valid record by now, set aside by an older version because something in it was too long for that one? */
function wasTooLong(entry) {
  const names = Object.hasOwn(HELD, entry.type) ? HELD[entry.type] : {}
  return Object.keys(entry).some((key) => {
    const def = RESERVED.includes(key) ? null : fieldDef(entry.type, key)
    const v = entry[key]
    if (def === null || missing(v)) return false
    if (def.kind === 'json') return stableStringify(v).length > HELD_JSON
    if (typeof v !== 'string') return false
    return def.kind === 'text' ? v.length > HELD_TEXT : Object.hasOwn(names, key) && v.trim().length > names[key]
  })
}

/**
 * Take back what an older version set aside for its length: `entry` becomes a record again, or, where the older
 * version went on with the record as it knew it, the two merge like any two copies (G2 to G4). → false when the
 * entry has to stay where it is: it is there for another reason, or the merge could not tell which value is newer.
 */
function takeBack(entry, records, at) {
  const fixes = []
  if (faultOf(entry, null, fixes) !== null || !wasTooLong(entry)) return false
  let rec = entry
  if (fixes.length > 0) {
    rec = { ...entry }
    for (let i = 0; i < fixes.length; i += 2) rec[fixes[i]] = fixes[i + 1]
  }
  rec = canonRecord(rec)
  const i = at.get(rec.id)
  if (i === undefined) {
    at.set(rec.id, records.length)
    records.push(rec)
    return true
  }
  if (missing(rec.c) || missing(records[i].c)) return false
  const changes = []
  const both = mergeRecord(records[i], rec, changes)
  if (changes.some((change) => change.tie)) return false
  records[i] = both
  return true
}

/**
 * R8 and R9. Returns `{ data, problems, changed }`. `raw` is read, never modified: records come out as new
 * canonical frozen objects in their original order, quarantined entries are the very objects that came in.
 * Only a record that was accepted claims its id; a quarantined one does not make a later record a duplicate.
 * What an older version set aside for its length is a record again (`takeBack`). `changed` does not say so: a copy
 * of that version would set it aside anew, and the two would write the file in turns for ever.
 */
export function normaliseData(raw) {
  if (!isObject(raw) || !Array.isArray(raw.records)) throw new PlanfileError('E_NOT_PLANFILE', 'records is not a list')
  const old = raw.quarantine
  // a quarantine that is not a list is kept as one entry, so nothing is dropped
  const oldList = Array.isArray(old) ? old : missing(old) ? [] : [old]
  let changed = oldList.length > 0 && oldList !== old
  const quarantine = []
  const problems = []
  const records = []
  const seen = new Set()
  const fixes = []
  for (const entry of raw.records) {
    fixes.length = 0
    const reason = faultOf(entry, seen, fixes)
    if (reason !== null) {
      quarantine.push(entry)
      problems.push(problemOf(entry, reason))
      changed = true
      continue
    }
    seen.add(entry.id)
    let rec = entry
    if (fixes.length > 0) {
      rec = { ...entry }
      for (let i = 0; i < fixes.length; i += 2) rec[fixes[i]] = fixes[i + 1]
      changed = true
    }
    records.push(canonRecord(rec))
  }
  const at = new Map()
  if (oldList.length > 0) records.forEach((rec, i) => at.set(rec.id, i))
  const kept = oldList.filter((entry) => !takeBack(entry, records, at))
  quarantine.unshift(...kept)
  problems.unshift(...kept.map((entry) => problemOf(entry, faultOf(entry, null, null) || OLD_REASON)))
  if (!seen.has('ws') && !at.has('ws')) {
    records.unshift(canonRecord({ id: 'ws', type: 'workspace', c: SEED_STAMP }))
    changed = true
  }
  return { data: { ...raw, records, quarantine }, problems, changed }
}

/** `keyBetween(prev, null)`, or null when the scheme refuses `prev` or its answer cannot serve as a `pos` above it. */
function keyAfter(prev) {
  let key
  try {
    key = keyBetween(prev, null)
  } catch (err) {
    if (err && err.code === 'E_ORDER') return null
    throw err
  }
  return typeof key === 'string' && POS_RE.test(key) && (prev === null || key > prev) ? key : null
}

/** `n` appends after `from`, or null as soon as one of them fails. */
function chainAfter(from, n) {
  const keys = []
  let prev = from
  for (let i = 0; i < n; i++) {
    prev = keyAfter(prev)
    if (prev === null) return null
    keys.push(prev)
  }
  return keys
}

/** Keys of the scheme's own shape that sort after a hand-written `last`. They are guesses: `keyBetween` judges them. */
function schemeKeysAbove(last) {
  const out = []
  const first = keyAfter(null)
  if (first !== null) out.push(first)
  const head = last.charCodeAt(0)
  // the head letter fixes the length of the integer part: a → 2 … z → 27, Z → 2 … A → 27
  const len = head >= 97 ? head - 95 : head >= 65 ? 92 - head : 0
  if (last.length < len) out.push(last.padEnd(len, '0'))
  out.push(last + 'V')
  return out.filter((key) => key > last && POS_RE.test(key))
}

/** `v` as exactly `width` base 62 digits. */
function digits(v, width) {
  let s = ''
  let rest = v
  for (let i = 0; i < width; i++) {
    s = DIGITS[rest % 62] + s
    rest = Math.floor(rest / 62)
  }
  return s
}

/**
 * `n` ascending keys of no particular scheme: a prefix and a counter. They sort after `last` whenever the key
 * space has room above it; only when `last` sits at the very top do they start again from `z`.
 */
function plainKeysAbove(last, n) {
  let width = 1
  while (62 ** width <= n) width++
  const room = POS_MAX - width
  let prefix = 'z'
  if (last === null) prefix = 'a'
  else if (last.length <= room) prefix = last
  else {
    for (let i = room - 1; i >= 0; i--) {
      if (last[i] === 'z') continue
      prefix = last.slice(0, i) + DIGITS[DIGITS.indexOf(last[i]) + 1]
      break
    }
  }
  const keys = []
  for (let i = 1; i <= n; i++) keys.push(prefix + digits(i, width))
  return keys
}

/**
 * `n` ascending keys after `last`, the largest `pos` among the siblings (null when there is none). Never throws
 * for a hand-written key: when the scheme cannot extend `last`, look for a key it can extend that still sorts
 * after it, and failing that use plain keys. The keys of other records are never touched.
 */
function keysAfter(last, n) {
  const keys = chainAfter(last, n)
  if (keys !== null) return keys
  if (last !== null) {
    for (const base of schemeKeysAbove(last)) {
      // `base` is the first key only if the scheme can extend it; with n === 1 the chain alone would not ask
      if (keyAfter(base) === null) continue
      const more = chainAfter(base, n - 1)
      if (more !== null) return [base].concat(more)
    }
  }
  return plainKeysAbove(last, n)
}

/** Siblings share a type and a container. No valid type name or id holds a space. */
function groupOf(rec) {
  const field = parentField(rec.type)
  const parent = field === null ? null : rec[field]
  return rec.type + ' ' + (typeof parent === 'string' ? parent : '')
}

/**
 * R10. Returns `{ data, changed }`. A record without `c` gets `c = stamp`. An ordered record without `pos` gets
 * a key after the last sibling that has one (several of them: in id order), with `fu.pos = stamp` when the record
 * already had a `c`. Deleted records are filled like any other. Records that needed nothing keep their identity,
 * and when nothing was missing the result is the `data` object that came in.
 */
export function fillMissing(data, stamp) {
  if (!isStamp(stamp)) throw new PlanfileError('E_VALIDATION', 'fillMissing needs a stamp, got ' + show(stamp))
  const records = data.records
  let anyC = false
  let groups = null
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (missing(rec.c)) anyC = true
    if (missing(rec.pos) && isOrdered(rec.type)) {
      if (groups === null) groups = new Map()
      const name = groupOf(rec)
      const group = groups.get(name)
      if (group === undefined) groups.set(name, { last: null, todo: [i] })
      else group.todo.push(i)
    }
  }
  if (!anyC && groups === null) return { data, changed: false }
  const keyFor = new Map()
  if (groups !== null) {
    for (const rec of records) {
      if (missing(rec.pos) || !isOrdered(rec.type)) continue
      const group = groups.get(groupOf(rec))
      if (group !== undefined && (group.last === null || rec.pos > group.last)) group.last = rec.pos
    }
    for (const group of groups.values()) {
      const todo = group.todo.sort((a, b) => cmp(records[a].id, records[b].id))
      const keys = keysAfter(group.last, todo.length)
      for (let j = 0; j < todo.length; j++) keyFor.set(todo[j], keys[j])
    }
  }
  const out = records.slice()
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    const key = keyFor.get(i)
    const noC = missing(rec.c)
    if (key === undefined && !noC) continue
    const next = { ...rec }
    if (noC) next.c = stamp
    if (key !== undefined) {
      next.pos = key
      // canonRecord drops the entry again when it equals `c`, which is the case for a record that had no `c`
      next.fu = { ...rec.fu, pos: stamp }
    }
    out[i] = canonRecord(next)
  }
  return { data: { ...data, records: out }, changed: true }
}
