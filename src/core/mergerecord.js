// One record held by two sides (rules G2 to G4), apart from merge.js because loading needs it too (normalise.js).
import { cmp, sameValue, stableStringify } from './json.js'
import { canonRecord, fieldNames, recordLine } from './record.js'
import { RESERVED, defaultOf, fieldDef } from './registry.js'

/** The lowest stamp there is. It stands in for a missing `c`, which filled data never has. */
const ZERO_STAMP = '000000000000000'

const missing = (x) => x === undefined || x === null

/** The JSON text of a value as it is written (object keys in their own order). */
export function textOf(v) {
  const s = JSON.stringify(v)
  return s === undefined ? 'null' : s
}

/**
 * G3: order two values by canonical JSON text. Two values that are equal there can still be written differently
 * (the keys of a `json` value in another order); their written text then decides, so that the order is total
 * and a merge keeps the same characters whichever side comes first.
 */
export function cmpJson(x, y) {
  if (x === y) return 0
  const o = cmp(stableStringify(x), stableStringify(y))
  return o !== 0 ? o : cmp(textOf(x), textOf(y))
}

/**
 * What a copy of a record says about one field: `s` the effective stamp, `v` the value, `d` whether the value is
 * the default, `silent` whether this is no statement at all. `c` is the record's own creation stamp.
 */
function statement(rec, field, c) {
  const dflt = defaultOf(rec.type, field)
  const raw = Object.hasOwn(rec, field) ? rec[field] : undefined
  const fu = rec.fu
  const own = fu && Object.hasOwn(fu, field) ? fu[field] : undefined
  const s = missing(own) ? c : own
  if (missing(raw) || sameValue(raw, dflt)) return { s, v: dflt, d: true, silent: !(s > c) }
  return { s, v: raw, d: false, silent: false }
}

/** Order of values for `max` fields: no value, then numbers by size, then anything else by its JSON text. */
function cmpMax(x, y) {
  const rx = missing(x) ? 0 : typeof x === 'number' ? 1 : 2
  const ry = missing(y) ? 0 : typeof y === 'number' ? 1 : 2
  if (rx !== ry) return rx - ry
  if (rx === 0) return 0
  if (rx === 1) return x < y ? -1 : x > y ? 1 : 0
  return cmpJson(x, y)
}

/** Two sorted name lists as one sorted list without repeats. */
export function unionNames(a, b) {
  if (b.length === 0) return a
  if (a.length === 0) return b
  const names = new Set(a)
  for (const k of b) names.add(k)
  return Array.from(names).sort()
}

/**
 * One record held by both sides (G2 to G4). Returns `ra` or `rb` itself whenever the result is line-identical to
 * it, so a line cache keyed by object keeps working. `changes`, when given, collects the report entries (G8).
 */
export function mergeRecord(ra, rb, changes) {
  if (ra === rb) return ra
  const la = recordLine(ra)
  const lb = recordLine(rb)
  if (la === lb) return ra
  if (ra.type !== rb.type) {
    // Hand edits only. The larger type name wins whole: for two canonical records with one id that is the record
    // whose line is larger, and unlike any mixing of fields it stays associative with the field merge below.
    const aWins = cmp(ra.type, rb.type) > 0
    if (changes) changes.push({ id: ra.id, field: 'type', winner: aWins ? 'a' : 'b', tie: true, a: ra.type, b: rb.type })
    return aWins ? ra : rb
  }
  const ca = missing(ra.c) ? ZERO_STAMP : ra.c
  const cb = missing(rb.c) ? ZERO_STAMP : rb.c
  const c = ca < cb ? ca : cb
  const out = { id: ra.id, type: ra.type, c }
  const fu = {}
  for (const field of unionNames(fieldNames(ra), fieldNames(rb))) {
    if (RESERVED.includes(field)) continue // an `fu` entry named like a reserved key is not a field
    const x = statement(ra, field, ca)
    const y = statement(rb, field, cb)
    if (x.silent && y.silent) continue
    let keep
    let aWins
    if (y.silent) {
      keep = x
      aWins = true
    } else if (x.silent) {
      keep = y
      aWins = false
    } else {
      const def = fieldDef(ra.type, field)
      if (def !== null && def.rule === 'max') {
        aWins = cmpMax(x.v, y.v) >= 0
        const top = aWins ? x : y
        keep = { s: x.s > y.s ? x.s : y.s, v: top.v, d: top.d }
      } else {
        aWins = x.s !== y.s ? x.s > y.s : cmpJson(x.v, y.v) >= 0
        keep = aWins ? x : y
      }
    }
    if (!keep.d) out[field] = keep.v
    if (keep.s !== c) fu[field] = keep.s
    if (changes && !(x.d && y.d) && !sameValue(x.v, y.v)) {
      changes.push({ id: ra.id, field, winner: aWins ? 'a' : 'b', tie: x.s === y.s, a: x.v, b: y.v })
    }
  }
  out.fu = fu
  const rec = canonRecord(out)
  const line = recordLine(rec)
  return line === la ? ra : line === lb ? rb : rec
}
