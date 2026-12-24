// Rule G7: on content, mergeData is commutative, associative and idempotent.
//   1. Exhaustive small domains: one record id, one field, three stamps, every state a copy can be in
//      (absent, value at `c`, value with its own stamp, cleared with a stamp), every triple of copies.
//   2. Random workspaces from a seeded generator: a common ancestor and three copies that diverge by engine-style
//      and hand-style operations.
//   3. A timing check on two 20,000-card workspaces.
// Reproduce a random failure with PLANFILE_FUZZ_SEED=<seed printed> PLANFILE_FUZZ_CASES=1.
import { suite } from '../lib/assert.mjs'
import { SEED_STAMP, makeStamp } from '../../src/core/clock.js'
import { contentKey } from '../../src/core/format.js'
import { freezeDeep, stableStringify } from '../../src/core/json.js'
import { diffData, mergeData } from '../../src/core/merge.js'
import { keyBetween } from '../../src/core/order.js'
import { canonRecord, fieldNames, recordLine, valueOf } from '../../src/core/record.js'
import { compareRecords, defaultOf, fieldDef } from '../../src/core/registry.js'

const t = suite('m3-fuzz')

const BOOKKEEPING = ['rev', 'savedAt', 'savedBy', 'hlc']
const wrap = (records, extra = {}) => ({ format: 'planfile', schema: 1, docId: null, rev: 0, savedAt: null, savedBy: null, hlc: SEED_STAMP, ...extra, records, quarantine: extra.quarantine || [] })
const bookkeeping = (data) => stableStringify(BOOKKEEPING.map((k) => data[k]))

/** Content as a set of record lines, a set of quarantine texts and the content header: order does not count. */
function looseKey(data) {
  const header = {}
  for (const k of Object.keys(data)) if (k !== 'records' && k !== 'quarantine' && !BOOKKEEPING.includes(k)) header[k] = data[k]
  const lines = data.records.map(recordLine).sort()
  const held = Array.from(new Set(data.quarantine.map((e) => JSON.stringify(e)))).sort()
  return stableStringify(header) + '\n' + lines.join('\n') + '\n--\n' + held.join('\n')
}

// ---------------------------------------------------------------------------------------------------------
// A second, deliberately plain implementation of the record rule, used as an oracle.
// A copy says something about a field when it holds a value, or stamps the field later than its own `c`.
// ---------------------------------------------------------------------------------------------------------
function says(rec, field) {
  const held = Object.hasOwn(rec, field)
  const stamp = rec.fu && Object.hasOwn(rec.fu, field) ? rec.fu[field] : rec.c
  if (!held && !(stamp > rec.c)) return null
  const value = held ? rec[field] : defaultOf(rec.type, field)
  return { stamp, value, text: stableStringify(value), raw: JSON.stringify(value) }
}
const maxValue = (x, y) => (x === null ? y : y === null ? x : x > y ? x : y)
const order = (x, y) => (x < y ? -1 : x > y ? 1 : 0)
function oracle(ra, rb) {
  if (recordLine(ra) === recordLine(rb)) return ra
  if (ra.type !== rb.type) return ra.type > rb.type ? ra : rb
  const out = { id: ra.id, type: ra.type, c: ra.c < rb.c ? ra.c : rb.c, fu: {} }
  for (const field of new Set([...fieldNames(ra), ...fieldNames(rb)])) {
    const said = [says(ra, field), says(rb, field)].filter(Boolean)
    if (said.length === 0) continue
    const def = fieldDef(ra.type, field)
    if (def && def.rule === 'max') {
      out[field] = said.map((s) => s.value).reduce(maxValue)
      out.fu[field] = said.map((s) => s.stamp).sort().pop()
    } else {
      // later stamp, then larger canonical JSON, then (same value, keys written in another order) larger written text
      said.sort((x, y) => order(x.stamp, y.stamp) || order(x.text, y.text) || order(x.raw, y.raw))
      const top = said.pop()
      out[field] = top.value
      out.fu[field] = top.stamp
    }
  }
  return canonRecord(out) // drops default values and stamps equal to `c`
}

// ---------------------------------------------------------------------------------------------------------
// 1. Exhaustive small domains
// ---------------------------------------------------------------------------------------------------------
const S1 = makeStamp(1000, 0, 'aaaa')
const S2 = makeStamp(2000, 0, 'bbbb')
const S3 = makeStamp(3000, 0, 'cccc')
const THREE = [S1, S2, S3]

/** Every state of one field on one record: per `c`: absent, each value at `c`, each value with `fu`, cleared with `fu`. */
function states(type, field, values) {
  const out = []
  for (const c of THREE) {
    out.push({ c })
    for (const v of values) out.push({ c, [field]: v })
    for (const s of THREE) {
      if (s === c) continue
      for (const v of values) out.push({ c, [field]: v, fu: { [field]: s } })
      out.push({ c, fu: { [field]: s } })
    }
  }
  return out.map((o) => canonRecord({ id: 'one', type, ...o }))
}

/** Two fields at once: the product of their states for each `c`. */
function product(type, f1, v1, f2, v2) {
  const out = []
  const one = (c, field, values) => {
    const list = [{}]
    for (const v of values) list.push({ [field]: v })
    for (const s of THREE) {
      if (s === c) continue
      for (const v of values) list.push({ [field]: v, fu: { [field]: s } })
      list.push({ fu: { [field]: s } })
    }
    return list
  }
  for (const c of THREE) {
    for (const x of one(c, f1, v1)) for (const y of one(c, f2, v2)) out.push(canonRecord({ id: 'one', type, c, ...x, ...y, fu: { ...x.fu, ...y.fu } }))
  }
  return out
}

const pair = (ra, rb) => mergeData(wrap([ra]), wrap([rb])).data.records[0]

function exhaustive(name, recs, { triples = 'all', seed = 1 } = {}) {
  const n = recs.length
  const lines = recs.map(recordLine)
  t.eq(new Set(lines).size, n, name + ': the ' + n + ' states are all different records')
  const table = recs.map((ra) => recs.map((rb) => pair(ra, rb)))
  const bad = { model: [], comm: [], idem: [], absorb: [], assoc: [] }
  const note = (list, text) => {
    if (list.length < 3) list.push(text)
    else list.count = (list.count || 3) + 1
  }
  for (let i = 0; i < n; i++) {
    if (table[i][i] !== recs[i]) note(bad.idem, lines[i] + ' merged with itself gave ' + recordLine(table[i][i]))
    for (let j = 0; j < n; j++) {
      const got = recordLine(table[i][j])
      const want = recordLine(oracle(recs[i], recs[j]))
      if (got !== want) note(bad.model, lines[i] + ' + ' + lines[j] + ' gave ' + got + ' want ' + want)
      if (got !== recordLine(table[j][i])) note(bad.comm, lines[i] + ' + ' + lines[j] + ' gave ' + got + ' but swapped ' + recordLine(table[j][i]))
      if (recordLine(pair(table[i][j], recs[j])) !== got || recordLine(pair(recs[i], table[i][j])) !== got) note(bad.absorb, lines[i] + ' + ' + lines[j])
    }
  }
  let checked = 0
  const check = (i, j, k) => {
    checked++
    const left = recordLine(pair(table[i][j], recs[k]))
    const right = recordLine(pair(recs[i], table[j][k]))
    if (left !== right) note(bad.assoc, 'A ' + lines[i] + ' B ' + lines[j] + ' C ' + lines[k] + ' :: (AB)C ' + left + ' A(BC) ' + right)
  }
  if (triples === 'all') {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) check(i, j, k)
  } else {
    const rand = mulberry32(seed)
    for (let m = 0; m < triples; m++) check(Math.floor(rand() * n), Math.floor(rand() * n), Math.floor(rand() * n))
  }
  const show = (list) => (list.length ? (list.count || list.length) + ' failed, e.g. ' + list.join(' | ') : undefined)
  t.ok(bad.model.length === 0, 'G2 G3 ' + name + ': all ' + n * n + ' pairs give what the plain rule gives', show(bad.model))
  t.ok(bad.comm.length === 0, 'G7 ' + name + ': commutative over all ' + n * n + ' pairs', show(bad.comm))
  t.ok(bad.idem.length === 0, 'G7 ' + name + ': idempotent, and a record merged with itself is that same object (' + n + ' states)', show(bad.idem))
  t.ok(bad.absorb.length === 0, 'G7 ' + name + ': merging a side in again changes nothing (' + n * n + ' pairs, both ways)', show(bad.absorb))
  t.ok(bad.assoc.length === 0, 'G7 ' + name + ': associative over ' + checked + (triples === 'all' ? ' triples (all)' : ' random triples'), show(bad.assoc))
}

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

exhaustive('lww string field (workspace.name)', states('workspace', 'name', ['p', 'q']))
exhaustive('max field (workspace.cardSeq)', states('workspace', 'cardSeq', [1, 2]))
exhaustive('deletion (card.deleted, default false)', states('card', 'deleted', [true]))
exhaustive('set field (card.labels, default [])', states('card', 'labels', [['t_1'], ['t_1', 't_2']]))
exhaustive('enum field with a default (label.color)', states('label', 'color', ['red', 'blue']))
exhaustive('unknown field on an unknown type (widget.foo)', states('widget', 'foo', [7, { k: [1] }]))
exhaustive('json values that differ only in key order (card.recur)', states('card', 'recur', [{ every: 2, unit: 'w' }, { unit: 'w', every: 2 }]))
exhaustive('field named like an Object method (card.constructor)', states('card', 'constructor', ['Acme', 'Bolt']))
exhaustive('two fields at once (workspace.name and cardSeq)', product('workspace', 'name', ['p'], 'cardSeq', [1, 2]), { triples: 60000, seed: 7 })
exhaustive('deletion next to an edit (card.deleted and title)', product('card', 'deleted', [true], 'title', ['p', 'q']), { triples: 60000, seed: 8 })

// The case that decides how an omitted field is read. Taking it as "default, written at this copy's c" fails here.
{
  const A = canonRecord({ id: 'one', type: 'widget', c: S1 })
  const B = canonRecord({ id: 'one', type: 'widget', c: S3 })
  const C = canonRecord({ id: 'one', type: 'widget', note: 'v', c: S1, fu: { note: S2 } })
  const left = pair(pair(A, B), C)
  const right = pair(A, pair(B, C))
  t.eq(recordLine(left), recordLine(right), 'G7 three copies with different c: (AB)C equals A(BC)')
  t.eq(valueOf(left, 'note'), 'v', 'G2 G7 a field one copy never wrote does not clear what another copy wrote, even when its c is later')
  t.eq(left.c, S1, 'G2 the merged c is the smallest of the three')
}

// ---------------------------------------------------------------------------------------------------------
// 2. Random workspaces
// ---------------------------------------------------------------------------------------------------------
const POOL = []
for (let i = 0; i < 12; i++) {
  POOL.push(makeStamp(1000 + i * 100, 0, ['aaaa', 'bbbb', 'cccc'][i % 3]))
  POOL.push(makeStamp(1000 + i * 100, i % 2, ['bbbb', 'cccc', '0ext'][i % 3]))
}
POOL.sort()

const KINDS = {
  workspace: { ids: ['ws'], fields: { name: ['W', 'WS'], cardSeq: [1, 2, 3, 5, 8], keyPrefix: ['PF'], settings: [{ purgeDays: 30 }, { archiveDays: 7, purgeDays: 90 }] } },
  board: { ids: ['b_1'], fields: { name: ['Board', 'Brd'], desc: ['d'], pos: ['a0'], archived: [true] } },
  list: { ids: ['l_1', 'l_2', 'h_1'], fields: { board: ['b_1'], name: ['Todo', 'Done'], wip: [1, 3], collapsed: [true], pos: ['a0', 'a1'] } },
  label: { ids: ['t_1', 't_2'], fields: { name: ['red one', 'blue one'], color: ['red', 'blue', 'gray'] } },
  card: {
    ids: ['c_1', 'c_2', 'c_3', 'c_4', 'h_1', 'h_2'],
    fields: {
      list: ['l_1', 'l_2'], title: ['A', 'B', 'C'], desc: ['x', 'y'], done: [true, false], labels: [['t_1'], ['t_1', 't_2'], ['t_2'], []],
      due: ['2027-01-01', '2027-02-02'], estimate: [1, 2.5], num: [1, 2, 3], pos: ['a0', 'a1', 'a2'], recur: [{ every: 1 }, { every: 2, unit: 'w' }, { unit: 'w', every: 2 }],
      archived: [true], xtra: ['u', 7, { k: [1, 2] }], constructor: ['Acme', 'Bolt'],
    },
  },
  widget: { ids: ['x_1', 'x_2', 'h_2'], fields: { foo: ['f', 1, true], bar: [[1], [2], { p: 1, q: 2 }, { q: 2, p: 1 }], pos: ['zz'], toString: ['s'] } }, // unknown type
  gadget: { ids: ['y_1', 'h_1'], fields: { foo: [true, 0, 'g'] } }, // unknown type
}
const KIND_NAMES = Object.keys(KINDS)
const JUNK = [{ id: 'bad id!', type: 'card' }, 'junk', 42, { id: 'q1', type: 'card', title: { a: 1 } }, { a: 1, b: 2 }, { b: 2, a: 1 }, null, [1, 2]]
const THEMES = ['dark', 'light', { accent: 'red', mode: 1 }, { mode: 1, accent: 'red' }, null]

function makeGen(rand) {
  const int = (n) => Math.floor(rand() * n)
  const pick = (list) => list[int(list.length)]
  const chance = (p) => rand() < p

  /** A stamp for an operation: mostly the copy's clock moving forward, sometimes any stamp at all (hand style). */
  const stamp = (copy) => {
    if (chance(0.3)) return pick(POOL)
    copy.clock = Math.min(POOL.length - 1, copy.clock + int(3))
    return POOL[copy.clock]
  }
  const anyRecord = (copy) => (copy.records.size ? pick(Array.from(copy.records.values())) : null)
  const anyField = (rec) => (chance(0.15) ? 'deleted' : pick(Object.keys(KINDS[rec.type].fields)))
  const anyValue = (rec, field) => (field === 'deleted' ? true : pick(KINDS[rec.type].fields[field]))

  const ops = {
    create(copy) {
      const type = pick(KIND_NAMES)
      const id = pick(KINDS[type].ids)
      if (copy.records.has(id)) return
      const rec = { id, type, c: type === 'workspace' && chance(0.7) ? SEED_STAMP : stamp(copy), fu: {} }
      for (let i = int(4); i > 0; i--) {
        const field = pick(Object.keys(KINDS[type].fields))
        rec[field] = anyValue(rec, field)
        if (chance(0.2)) rec.fu[field] = pick(POOL) // may be earlier than c
      }
      copy.records.set(id, rec)
    },
    update(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      const field = anyField(rec)
      rec[field] = anyValue(rec, field)
      rec.fu[field] = stamp(copy)
    },
    clear(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      const field = anyField(rec)
      delete rec[field]
      rec.fu[field] = stamp(copy)
    },
    backToDefault(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      const field = anyField(rec)
      rec[field] = defaultOf(rec.type, field)
      rec.fu[field] = stamp(copy)
    },
    remove(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      rec.deleted = true
      rec.fu.deleted = stamp(copy)
    },
    restore(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      delete rec.deleted
      rec.fu.deleted = stamp(copy)
    },
    bumpSeq(copy) {
      const ws = copy.records.get('ws')
      if (!ws || ws.type !== 'workspace') return
      ws.cardSeq = (ws.cardSeq || 0) + 1 + int(3)
      ws.fu.cardSeq = stamp(copy)
    },
    // hand style: a value changes and no stamp does, so another copy holds the same stamp with another value
    handValue(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      const field = anyField(rec)
      if (chance(0.3)) delete rec[field]
      else rec[field] = anyValue(rec, field)
    },
    // hand style: a stamp that exists elsewhere is written onto a field, with or without a new value
    handStamp(copy) {
      const rec = anyRecord(copy)
      if (!rec) return
      const field = anyField(rec)
      rec.fu[field] = pick(POOL)
      if (chance(0.5)) rec[field] = anyValue(rec, field)
    },
    handCreated(copy) {
      const rec = anyRecord(copy)
      if (rec) rec.c = pick(POOL)
    },
    // a record written by hand under an id that other copies may also pick, with their own `c` and perhaps another type
    handRecord(copy) {
      const id = pick(['h_1', 'h_2'])
      if (copy.records.has(id)) return
      const type = pick(KIND_NAMES.filter((name) => KINDS[name].ids.includes(id)))
      const rec = { id, type, c: pick(POOL), fu: {} }
      for (let i = int(3); i > 0; i--) {
        const field = pick(Object.keys(KINDS[type].fields))
        rec[field] = anyValue(rec, field)
      }
      copy.records.set(id, rec)
    },
    purge(copy) {
      const rec = anyRecord(copy)
      if (rec && rec.id !== 'ws') copy.records.delete(rec.id)
    },
    quarantine(copy) {
      copy.quarantine.push(pick(JUNK))
    },
    header(copy) {
      if (chance(0.3)) delete copy.header.theme
      else copy.header.theme = pick(THEMES)
      if (chance(0.3)) copy.header['7'] = pick([1, 2, 'x'])
    },
    saved(copy) {
      copy.header.rev = int(4)
      copy.header.hlc = pick(POOL)
      copy.header.savedAt = pick([null, '2026-12-24T00:00:00.000Z', '2026-12-25T00:00:00.000Z'])
      copy.header.savedBy = pick([null, 'aaaa', 'bbbb'])
    },
  }
  const WEIGHTED = [
    ['create', 6], ['update', 8], ['clear', 4], ['backToDefault', 2], ['remove', 3], ['restore', 3], ['bumpSeq', 2], ['handValue', 4],
    ['handStamp', 3], ['handCreated', 1], ['handRecord', 2], ['purge', 1], ['quarantine', 1], ['header', 1], ['saved', 1],
  ]
  const TOTAL = WEIGHTED.reduce((sum, w) => sum + w[1], 0)
  const step = (copy) => {
    let at = rand() * TOTAL
    for (const [name, weight] of WEIGHTED) {
      at -= weight
      if (at < 0) return ops[name](copy)
    }
  }
  const clone = (copy) => ({
    clock: copy.clock,
    header: { ...copy.header },
    quarantine: copy.quarantine.slice(),
    records: new Map(Array.from(copy.records.values(), (rec) => [rec.id, { ...rec, fu: { ...rec.fu } }])),
  })
  /** Filled data in normal form: canonical records in F9 order, quarantine sorted without duplicates, all frozen. */
  const toData = (copy) => {
    const records = Array.from(copy.records.values(), canonRecord).sort(compareRecords)
    const texts = Array.from(new Set(copy.quarantine.map((e) => JSON.stringify(e)))).sort()
    return Object.freeze({ format: 'planfile', schema: 1, ...copy.header, records: Object.freeze(records), quarantine: freezeDeep(texts.map((s) => JSON.parse(s))) })
  }
  /** The same content the way a careless writer leaves it: records shuffled, quarantine in any order with repeats. */
  const toLooseData = (copy) => {
    const records = Array.from(copy.records.values(), canonRecord)
    for (let i = records.length - 1; i > 0; i--) {
      const j = int(i + 1)
      const x = records[i]
      records[i] = records[j]
      records[j] = x
    }
    return Object.freeze({ format: 'planfile', schema: 1, ...copy.header, records: Object.freeze(records), quarantine: freezeDeep(copy.quarantine.concat(copy.quarantine.slice(0, 1)).reverse()) })
  }
  return {
    scenario() {
      const root = { clock: 0, header: { docId: chance(0.2) ? null : 'w_doc', rev: 0, savedAt: null, savedBy: null, hlc: SEED_STAMP }, quarantine: [], records: new Map() }
      root.records.set('ws', { id: 'ws', type: 'workspace', c: SEED_STAMP, fu: {} })
      for (let i = 3 + int(10); i > 0; i--) (chance(0.6) ? ops.create : step)(root)
      const copies = [clone(root), clone(root), clone(root)]
      for (const copy of copies) {
        if (chance(0.15)) copy.header.docId = null // a copy that never learnt the workspace id
        if (chance(0.4)) ops.handRecord(copy)
        for (let i = int(11); i > 0; i--) step(copy)
      }
      return { copies, data: copies.map(toData), loose: copies.map(toLooseData) }
    },
  }
}

/** A short description of the first difference between two results, with the three inputs for that record. */
function firstDifference(x, y, inputs) {
  if (stableStringify({ ...x, records: 0, quarantine: 0, rev: 0, hlc: 0, savedAt: 0, savedBy: 0 }) !== stableStringify({ ...y, records: 0, quarantine: 0, rev: 0, hlc: 0, savedAt: 0, savedBy: 0 })) return 'content header differs'
  if (stableStringify(x.quarantine) !== stableStringify(y.quarantine)) return 'quarantine differs: ' + stableStringify(x.quarantine) + ' vs ' + stableStringify(y.quarantine)
  const lineOf = (data, id) => {
    const rec = data.records.find((r) => r.id === id)
    return rec ? recordLine(rec) : '(absent)'
  }
  const ids = new Set(x.records.concat(y.records).map((r) => r.id))
  for (const id of ids) {
    if (lineOf(x, id) === lineOf(y, id)) continue
    return 'record ' + id + ': ' + lineOf(x, id) + ' vs ' + lineOf(y, id) + ' :: inputs A ' + lineOf(inputs[0], id) + ' B ' + lineOf(inputs[1], id) + ' C ' + lineOf(inputs[2], id)
  }
  return 'record order differs'
}

function checkShape(result, a, b) {
  const records = result.records
  const ids = new Set()
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (ids.has(rec.id)) return 'id ' + rec.id + ' appears twice'
    ids.add(rec.id)
    if (i > 0 && compareRecords(records[i - 1], rec) >= 0) return 'records are not in F9 order at ' + rec.id
    if (!Object.isFrozen(rec) || recordLine(canonRecord(rec)) !== recordLine(rec)) return 'record ' + rec.id + ' is not canonical'
  }
  for (const rec of a.records.concat(b.records)) if (!ids.has(rec.id)) return 'record ' + rec.id + ' was lost (G1)'
  if (ids.size !== new Set(a.records.concat(b.records).map((r) => r.id)).size) return 'a record appeared from nowhere'
  const texts = result.quarantine.map((e) => JSON.stringify(e))
  for (let i = 1; i < texts.length; i++) if (!(texts[i - 1] < texts[i])) return 'quarantine is not sorted without duplicates (G6)'
  for (const e of a.quarantine.concat(b.quarantine)) if (!texts.includes(JSON.stringify(e))) return 'a quarantine entry was lost (G6)'
  return null
}

/** Every both-sided record must be what the plain rule gives, every one-sided record the input object itself. */
function checkAgainstOracle(result, a, b) {
  const inA = new Map(a.records.map((r) => [r.id, r]))
  const inB = new Map(b.records.map((r) => [r.id, r]))
  for (const rec of result.records) {
    const ra = inA.get(rec.id)
    const rb = inB.get(rec.id)
    if (!ra || !rb) {
      if (rec !== (ra || rb)) return 'one-sided record ' + rec.id + ' was not taken as is (G1)'
      continue
    }
    const want = recordLine(oracle(ra, rb))
    if (recordLine(rec) !== want) return 'record ' + rec.id + ': ' + recordLine(ra) + ' + ' + recordLine(rb) + ' gave ' + recordLine(rec) + ' want ' + want
    const same = recordLine(rec) === recordLine(ra) ? ra : recordLine(rec) === recordLine(rb) ? rb : rec
    if (rec !== same) return 'record ' + rec.id + ' equals an input record but is a new object'
  }
  return null
}

/** G8: every report entry names a real difference and the side whose value was kept. */
function checkReport(merged, a, b) {
  const inA = new Map(a.records.map((r) => [r.id, r]))
  const inB = new Map(b.records.map((r) => [r.id, r]))
  const out = new Map(merged.data.records.map((r) => [r.id, r]))
  const seen = new Set()
  for (const ch of merged.report.changes) {
    const ra = inA.get(ch.id)
    const rb = inB.get(ch.id)
    if (!ra || !rb) return 'report names ' + ch.id + ' which is not on both sides'
    if (seen.has(ch.id + ' ' + ch.field)) return 'report lists ' + ch.id + '.' + ch.field + ' twice'
    seen.add(ch.id + ' ' + ch.field)
    if (ch.field === 'type') {
      if (ch.a !== ra.type || ch.b !== rb.type || out.get(ch.id).type !== (ch.winner === 'a' ? ra.type : rb.type)) return 'wrong type entry for ' + ch.id
      continue
    }
    const va = stableStringify(valueOf(ra, ch.field))
    const vb = stableStringify(valueOf(rb, ch.field))
    if (stableStringify(ch.a) !== va || stableStringify(ch.b) !== vb || va === vb) return 'report values wrong for ' + ch.id + '.' + ch.field
    const kept = stableStringify(valueOf(out.get(ch.id), ch.field))
    if (kept !== (ch.winner === 'a' ? va : vb)) return 'report winner wrong for ' + ch.id + '.' + ch.field
  }
  // and nothing is missing: every field that differs on a both-sided record of one type is listed
  for (const ra of a.records) {
    const rb = inB.get(ra.id)
    if (!rb) continue
    if (ra.type !== rb.type) {
      if (!seen.has(ra.id + ' type')) return 'type conflict on ' + ra.id + ' is not reported'
      continue
    }
    for (const field of new Set([...fieldNames(ra), ...fieldNames(rb)])) {
      const differs = stableStringify(valueOf(ra, field)) !== stableStringify(valueOf(rb, field))
      if (differs !== seen.has(ra.id + ' ' + field)) return 'report ' + (differs ? 'misses ' : 'invents ') + ra.id + '.' + field
    }
  }
  const onlyA = a.records.filter((r) => !inB.has(r.id)).map((r) => r.id)
  const onlyB = b.records.filter((r) => !inA.has(r.id)).map((r) => r.id)
  if (stableStringify(merged.report.onlyA) !== stableStringify(onlyA) || stableStringify(merged.report.onlyB) !== stableStringify(onlyB)) return 'onlyA / onlyB wrong'
  return null
}

const SEED = Number(process.env.PLANFILE_FUZZ_SEED || 20261224)
const CASES = Number(process.env.PLANFILE_FUZZ_CASES || 3000)
const LAWS = ['commutative', 'associative', 'idempotent', 'absorbing', 'order-blind', 'shape', 'oracle', 'report', 'pure']
const failures = Object.fromEntries(LAWS.map((law) => [law, 0]))
const fail = (law, seed, text) => {
  failures[law]++
  if (failures[law] <= 3) console.log('# ' + law + ' failed, seed ' + seed + ': ' + text)
}
const stats = { records: 0, both: 0, typeClash: 0, differentC: 0, threeC: 0, ties: 0, changes: 0, belowC: 0, nullDoc: 0 }
const started = performance.now()

for (let n = 0; n < CASES; n++) {
  const seed = SEED + n
  const { data, loose } = makeGen(mulberry32(seed)).scenario()
  const [A, B, C] = data
  const before = data.map((d) => contentKey(d) + bookkeeping(d))
  const m = (x, y) => mergeData(x, y)
  const AB = m(A, B)
  const BA = m(B, A)
  const BC = m(B, C)
  const left = m(AB.data, C)
  const right = m(A, BC.data)
  const AA = m(A, A)

  if (contentKey(AB.data) !== contentKey(BA.data) || bookkeeping(AB.data) !== bookkeeping(BA.data)) fail('commutative', seed, firstDifference(AB.data, BA.data, data))
  if (contentKey(left.data) !== contentKey(right.data) || bookkeeping(left.data) !== bookkeeping(right.data)) fail('associative', seed, firstDifference(left.data, right.data, data))
  if (contentKey(AA.data) !== contentKey(A) || bookkeeping(AA.data) !== bookkeeping(A) || AA.data.records.some((r, i) => r !== A.records[i]) || AA.report.changes.length) fail('idempotent', seed, firstDifference(AA.data, A, data))
  for (const [x, y] of [[AB.data, B], [AB.data, A], [A, AB.data], [B, AB.data], [left.data, AB.data], [left.data, C]]) {
    const again = m(x, y).data
    if (contentKey(again) !== contentKey(x === A || x === B ? y : x)) fail('absorbing', seed, firstDifference(again, x === A || x === B ? y : x, data))
  }
  // input order and repeats do not matter: shuffled records and an unsorted quarantine give the same content
  const looseAB = m(loose[0], loose[1]).data
  if (contentKey(looseAB) !== contentKey(AB.data)) fail('order-blind', seed, firstDifference(looseAB, AB.data, data))
  if (looseKey(m(loose[0], loose[0]).data) !== looseKey(A)) fail('order-blind', seed, 'a loose copy merged with itself is not itself')
  for (const [res, x, y] of [[AB, A, B], [BC, B, C], [left, AB.data, C], [right, A, BC.data]]) {
    const shape = checkShape(res.data, x, y)
    if (shape) fail('shape', seed, shape)
    const model = checkAgainstOracle(res.data, x, y)
    if (model) fail('oracle', seed, model)
    const report = checkReport(res, x, y)
    if (report) fail('report', seed, report)
  }
  if (data.some((d, i) => contentKey(d) + bookkeeping(d) !== before[i])) fail('pure', seed, 'an input changed')

  // what the generator actually covered
  stats.records += A.records.length + B.records.length + C.records.length
  stats.changes += AB.report.changes.length
  stats.ties += AB.report.changes.filter((ch) => ch.tie).length
  if (data.some((d) => d.docId === null)) stats.nullDoc++
  const inB = new Map(B.records.map((r) => [r.id, r]))
  const inC = new Map(C.records.map((r) => [r.id, r]))
  for (const ra of A.records) {
    const rb = inB.get(ra.id)
    const rc = inC.get(ra.id)
    if (!rb) continue
    stats.both++
    if (ra.type !== rb.type) stats.typeClash++
    if (ra.c !== rb.c) stats.differentC++
    if (rc && ra.c !== rb.c && rb.c !== rc.c && ra.c !== rc.c) stats.threeC++
    if (ra.fu && Object.values(ra.fu).some((s) => s < ra.c)) stats.belowC++
  }
}
const fuzzMs = Math.round(performance.now() - started)
console.log('# fuzz: ' + CASES + ' cases from seed ' + SEED + ' in ' + fuzzMs + ' ms; ' + stableStringify(stats))

t.ok(CASES >= 2000 || process.env.PLANFILE_FUZZ_CASES !== undefined, 'G7 the fuzz runs at least 2,000 cases (' + CASES + ')')
t.eq(failures.commutative, 0, 'G7 merge(A,B) = merge(B,A) on content, and on bookkeeping, in ' + CASES + ' random cases')
t.eq(failures.associative, 0, 'G7 merge(merge(A,B),C) = merge(A,merge(B,C)) in ' + CASES + ' random cases')
t.eq(failures.idempotent, 0, 'G7 merge(A,A) = A, with the very same record objects and an empty report, in ' + CASES + ' random cases')
t.eq(failures.absorbing, 0, 'G7 merge(merge(A,B),B) = merge(A,B), also for A and from the left, in ' + CASES + ' random cases')
t.eq(failures['order-blind'], 0, 'G7 shuffled records and an unsorted quarantine with repeats merge to the same content')
t.eq(failures.shape, 0, 'G1 G6 F9 every result keeps every record and quarantine entry, sorted, canonical and frozen')
t.eq(failures.oracle, 0, 'G1 G2 G3 G4 every merged record is what the plain per-field rule gives; one-sided records are taken as is')
t.eq(failures.report, 0, 'G8 the report lists exactly the fields whose values differed, with both values and the side that was kept')
t.eq(failures.pure, 0, 'mergeData never changes its inputs (they are frozen here)')
t.ok(stats.typeClash > 0 && stats.differentC > 0 && stats.threeC > 0 && stats.ties > 0 && stats.belowC > 0 && stats.nullDoc > 0, 'G7 the generator covers type clashes, differing c on two and on three copies, ties, stamps below c and null docIds', stableStringify(stats))

// ---------------------------------------------------------------------------------------------------------
// 3. Timing: two 20,000-card workspaces that differ in 500 cards
// ---------------------------------------------------------------------------------------------------------
{
  const N = 20000
  const stampAt = (i, client) => makeStamp(1700000000000 + i, 0, client)
  const plain = [{ id: 'ws', type: 'workspace', name: 'Big', cardSeq: N, c: SEED_STAMP, fu: { cardSeq: stampAt(N, 'aaaa'), name: stampAt(0, 'aaaa') } }]
  plain.push({ id: 'b_000000001board', type: 'board', name: 'Board', pos: 'a0', c: stampAt(1, 'aaaa') })
  const lists = []
  let pos = null
  for (let i = 0; i < 20; i++) {
    pos = keyBetween(pos, null)
    lists.push('l_' + (1000 + i).toString(36).padStart(9, '0') + 'listx')
    plain.push({ id: lists[i], type: 'list', board: 'b_000000001board', name: 'List ' + i, pos, c: stampAt(2 + i, 'aaaa') })
  }
  const last = lists.map(() => null)
  const cardId = (i) => 'c_' + (100000 + i).toString(36).padStart(9, '0') + 'cardx'
  for (let i = 0; i < N; i++) {
    const li = i % 20
    last[li] = keyBetween(last[li], null)
    const card = { id: cardId(i), type: 'card', list: lists[li], title: 'Card number ' + i + ' with a title of ordinary length', num: i + 1, pos: last[li], c: stampAt(100 + i, 'aaaa') }
    if (i % 3 === 0) card.desc = 'Some description text for card ' + i + '.\nA second line with <b>markup</b> in it.'
    if (i % 5 === 0) {
      card.labels = ['t_000000001label']
      card.fu = { labels: stampAt(50000 + i, 'bbbb') }
    }
    plain.push(card)
  }
  // two separate object graphs, the way a parsed file and the memory copy are
  const build = () => JSON.parse(JSON.stringify(plain))
  const pa = build()
  const pb = build()
  const edit = (list, i, patch, stamp) => {
    const rec = list[22 + i]
    Object.assign(rec, patch)
    rec.fu = { ...rec.fu }
    for (const k of Object.keys(patch)) rec.fu[k] = stamp
  }
  // 200 cards edited only in A, 175 only in B, 50 in both, 25 deleted in B, 25 new on each side: 500 cards differ
  for (let k = 0; k < 200; k++) edit(pa, k * 50, { title: 'Edited in A ' + k }, stampAt(900000 + k, 'aaaa'))
  for (let k = 0; k < 175; k++) edit(pb, k * 50 + 25, { desc: 'Edited in B ' + k, done: true }, stampAt(900000 + k, 'bbbb'))
  for (let k = 0; k < 50; k++) {
    // the same 50 cards changed on both sides, half of them in the same field
    edit(pa, 15000 + k * 31, k % 2 ? { title: 'Both A ' + k } : { due: '2027-01-01' }, stampAt(950000 + k * 2, 'aaaa'))
    edit(pb, 15000 + k * 31, { title: 'Both B ' + k }, stampAt(950001 + k * 2, 'bbbb'))
  }
  for (let k = 0; k < 25; k++) edit(pb, 19000 + k * 13, { deleted: true }, stampAt(960000 + k, 'bbbb'))
  for (let k = 0; k < 25; k++) {
    pa.push({ id: cardId(N + k), type: 'card', list: lists[0], title: 'New in A ' + k, num: N + 1 + k, pos: 'zA' + k.toString(36).padStart(2, '0'), c: stampAt(970000 + k, 'aaaa') })
    pb.push({ id: cardId(N + 100 + k), type: 'card', list: lists[1], title: 'New in B ' + k, num: N + 1 + k, pos: 'zB' + k.toString(36).padStart(2, '0'), c: stampAt(970000 + k, 'bbbb') })
  }
  const A = wrap(pa.map(canonRecord), { docId: 'w_big', rev: 7, hlc: stampAt(980000, 'aaaa') })
  const B = wrap(pb.map(canonRecord), { docId: 'w_big', rev: 8, hlc: stampAt(980000, 'bbbb') })
  const linesDiffer = (() => {
    const inA = new Set(A.records.map((r) => r.id))
    const inB = new Map(B.records.map((r) => [r.id, JSON.stringify(r)]))
    let n = B.records.filter((r) => !inA.has(r.id)).length
    for (const r of A.records) if (inB.get(r.id) !== JSON.stringify(r)) n++
    return n
  })()

  const t0 = performance.now()
  const cold = mergeData(A, B)
  const coldMs = performance.now() - t0
  const t1 = performance.now()
  const warm = mergeData(A, B)
  const warmMs = performance.now() - t1
  const t2 = performance.now()
  const back = mergeData(B, A)
  const backMs = performance.now() - t2
  const t3 = performance.now()
  const changes = diffData(A, cold.data)
  const diffMs = performance.now() - t3
  console.log('# timing: ' + A.records.length + ' + ' + B.records.length + ' records, ' + linesDiffer + ' differ; mergeData first call ' + coldMs.toFixed(1) + ' ms, again ' + warmMs.toFixed(1) + ' ms, swapped ' + backMs.toFixed(1) + ' ms; diffData ' + diffMs.toFixed(1) + ' ms')

  t.eq(linesDiffer, 500, 'timing: the two workspaces differ in exactly 500 cards')
  t.ok(coldMs < 3000, 'timing: two 20,000-card workspaces that differ in 500 cards merge in under 3 s (' + coldMs.toFixed(1) + ' ms, nothing cached)', coldMs.toFixed(1) + ' ms')
  t.ok(warmMs < 3000 && backMs < 3000, 'timing: and again with the lines cached (' + warmMs.toFixed(1) + ' ms)')
  t.eq(cold.data.records.length, 22 + N + 50, 'G1 timing: the result holds every card of both sides')
  t.eq(contentKey(cold.data), contentKey(back.data), 'G7 timing: the big merge is commutative')
  t.eq(contentKey(mergeData(cold.data, B).data), contentKey(cold.data), 'G7 timing: merging B in again changes nothing')
  const fromA = new Set(A.records)
  const same = cold.data.records.filter((r) => fromA.has(r)).length
  t.ok(same >= N + 22 - 500, 'timing: unchanged records are the very objects of side a, so their cached lines are reused (' + same + ' of ' + cold.data.records.length + ')', String(same))
  t.eq([cold.report.onlyA.length, cold.report.onlyB.length], [25, 25], 'G8 timing: the report names the 25 new cards of each side')
  t.eq(cold.report.changes.length, 200 + 175 * 2 + 25 + 25 * 2 + 25, 'G8 timing: one report entry per field that differed')
  t.eq(changes.length, 175 + 50 + 25 + 25, 'diffData timing: from A to the result: B\'s 175 edits, the 50 shared cards, 25 deletions and 25 new cards')
  t.eq(changes.filter((ch) => ch.kind === 'delete').length, 25, 'diffData timing: 25 deletions')
  t.eq(warm.data.records.every((r, i) => r === cold.data.records[i] || recordLine(r) === recordLine(cold.data.records[i])), true, 'timing: the second merge gives the same records')
}

t.done()
