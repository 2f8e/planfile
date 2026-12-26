// Versions (spec section 12) at the core level.
//   V1  migrations are deterministic: two devices that migrate the same file get the same data, so merging changes nothing
//   V2  the framework is proven with the test migration of rule B5 (tests/lib/next-migration.js)
//   V3  a newer app reads older schemas, an older app never writes a newer one, unknown fields and types survive
//   12.3  replaceApp and compareVersions (src/core/upgrade.js), every branch
// The test migration is registered on the real `migrations` object only inside withMigrations(), which removes it
// again in a finally block: no other code ever sees the registry changed.
import { suite } from '../lib/assert.mjs'
import { nextMigration } from '../lib/next-migration.js'
import { buildHtml } from '../../tools/build.mjs'
import { CLIENT_MIGRATION, SEED_STAMP, createClock, isStamp, makeStamp, stampClient, stampTime, withClient } from '../../src/core/clock.js'
import { contentKey, extractDataText, extractParts, parseDataText, serializeData, spliceFile } from '../../src/core/format.js'
import { freezeDeep } from '../../src/core/json.js'
import { mergeData } from '../../src/core/merge.js'
import { migrateData, migrations } from '../../src/core/migrate.js'
import { fillMissing, normaliseData } from '../../src/core/normalise.js'
import { canonRecord, stampOf, valueOf } from '../../src/core/record.js'
import { createStore } from '../../src/core/store.js'
import { compareVersions, replaceApp } from '../../src/core/upgrade.js'
import { APP_VERSION, SCHEMA } from '../../src/core/version.js'

const t = suite('m4-migrate')

const NEXT = SCHEMA + 1
const T0 = Date.UTC(2026, 10, 1)
const stamp = (seconds, client) => makeStamp(T0 + seconds * 1000, 0, client)

/** Run `fn` with the given migrations registered, and take them out again whatever happens. */
function withMigrations(map, fn) {
  const keys = Object.keys(map)
  for (const k of keys) {
    if (Object.hasOwn(migrations, k)) throw new Error('migrations[' + k + '] is already registered')
    migrations[k] = map[k]
  }
  try {
    return fn()
  } finally {
    for (const k of keys) delete migrations[k]
  }
}

/** A deterministic random source, so two "devices" differ in a repeatable way. */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * A schema-1 data text in canonical layout. It holds what a real file holds (stamps, a cleared field, a
 * tombstone) plus things this registry does not know: a field on a card, a field on the workspace, a record of an
 * unknown type, a header key and a quarantine entry.
 */
function fixtureText(wsCreated) {
  const c1 = stamp(10, 'aaaa')
  const c2 = stamp(20, 'bbbb')
  const records = [
    { id: 'ws', type: 'workspace', cardSeq: 2, name: 'Demo', theme: { dark: true, accent: '<teal>' }, c: wsCreated, fu: { cardSeq: c2, name: c1 } },
    { id: 't_bug', type: 'label', name: 'bug', color: 'red', c: c1 },
    { id: 'b_main', type: 'board', name: 'Main', pos: 'a0', c: c1 },
    { id: 'l_todo', type: 'list', board: 'b_main', name: 'To do', pos: 'a0', c: c1 },
    { id: 'c_one', type: 'card', list: 'l_todo', num: 1, pos: 'a0', title: 'First', labels: ['t_bug'], zeta: 'a field nobody knows', extra: { k: [1, 2, { deep: null }] }, c: c1, fu: { desc: c2, zeta: c2 } },
    { id: 'c_two', type: 'card', list: 'l_todo', num: 2, pos: 'a1', title: 'Second', deleted: true, c: c2, fu: { deleted: stamp(30, 'aaaa') } },
    { id: 'x_1', type: 'widget', shape: 'round', weight: 3, parts: ['a', 'b'], c: c2, fu: { weight: stamp(40, 'bbbb') } },
  ].map(canonRecord)
  return serializeData({
    format: 'planfile', schema: SCHEMA, docId: 'w_fixture0000001', rev: 7, savedAt: '2026-11-01T00:00:40.000Z', savedBy: 'bbbb', hlc: stamp(40, 'bbbb'),
    // the quarantine is in the order mergeData leaves it in (G6: by JSON text), so that a merge of equal copies is a no-op
    appNote: 'a header key nobody knows', records, quarantine: ['loose text', { id: 'not a valid id', type: 'card', title: 'kept as it is' }],
  })
}

/** What an app does when it opens a file: parse, migrate, normalise, fill, build the store. */
function device(text, { target, client, at, seed }) {
  let wall = at
  const now = () => wall++
  const rand = seeded(seed)
  const clock = createClock({ now, client })
  const raw = parseDataText(text)
  const step = migrateData(raw, target)
  const norm = normaliseData(step.data)
  clock.observe(norm.data.hlc)
  const filled = fillMissing(norm.data, clock.tick('0ext'))
  const store = createStore({ data: filled.data, clock, now, rand })
  return { raw, step, norm, filled, store, clock }
}

const recordOf = (data, id) => data.records.find((r) => r.id === id)

// ---------------------------------------------------------------------------------------------------------------------
// The registry as shipped.

t.eq(Object.keys(migrations), [], 'V2 schema 1 ships with no real migration registered')
t.ok(Number.isInteger(SCHEMA) && SCHEMA >= 1, 'V2 SCHEMA is a whole number of 1 or more')

const TEXT = fixtureText(SEED_STAMP)
const RAW = freezeDeep(parseDataText(TEXT))
const RAW_JSON = JSON.stringify(RAW)

// ---------------------------------------------------------------------------------------------------------------------
// migrateData without any migration.

{
  const same = migrateData(RAW, SCHEMA)
  t.ok(same.data === RAW && same.migrated === false, 'migrateData at the target schema returns the data itself, migrated false')
  t.throws(() => migrateData({ ...RAW, schema: NEXT }, SCHEMA), 'E_NEWER_SCHEMA', 'V3 data newer than the app is refused with E_NEWER_SCHEMA')
  t.throws(() => migrateData({ ...RAW, schema: SCHEMA + 5 }, SCHEMA), 'E_NEWER_SCHEMA', 'V3 any newer schema is refused, however far ahead')
  t.throws(() => migrateData(RAW, NEXT), 'E_MIGRATION', 'a missing migration step throws E_MIGRATION')
  t.throws(() => migrateData({ ...RAW, schema: '1' }, SCHEMA), 'E_NOT_PLANFILE', 'a schema that is not a whole number throws E_NOT_PLANFILE')
  t.throws(() => migrateData({ ...RAW, schema: 1.5 }, SCHEMA), 'E_NOT_PLANFILE', 'a fractional schema throws E_NOT_PLANFILE')
  t.throws(() => migrateData(null, SCHEMA), 'E_NOT_PLANFILE', 'no data at all throws E_NOT_PLANFILE')
  t.eq(JSON.stringify(RAW), RAW_JSON, 'a refused migration leaves its input as it was')
}

// ---------------------------------------------------------------------------------------------------------------------
// V2: the framework, proven with the test migration.

withMigrations({ [SCHEMA]: nextMigration }, () => {
  const { data, migrated } = migrateData(RAW, NEXT) // RAW is deep-frozen: a migration that wrote into it would throw
  const ws = recordOf(data, 'ws')
  const before = recordOf(RAW, 'ws')
  t.ok(migrated === true, 'V2 migrateData reports that it migrated')
  t.eq(data.schema, NEXT, 'V2 the migrated data carries the next schema number')
  t.eq(ws.note, 'migrated', 'V2 the test migration adds note: "migrated" to the workspace record (B5)')
  t.eq(JSON.stringify(RAW), RAW_JSON, 'V1 a migration is pure: the input is unchanged')
  t.ok(data !== RAW && data.records !== RAW.records, 'V1 a migration returns new data, not the input')

  // V1: a field with no source uses the record's `c` with the client part replaced by 0mig
  t.eq(ws.fu.note, withClient(before.c, CLIENT_MIGRATION), 'V1 the new field is stamped with the record\'s c, client 0mig')
  t.ok(isStamp(ws.fu.note) && stampClient(ws.fu.note) === '0mig', 'V1 the migration stamp is a stamp of client 0mig')
  t.eq(stampTime(ws.fu.note), stampTime(before.c), 'V1 the migration stamp has the time of the record\'s creation, not of the migration')
  t.eq({ ...ws.fu, note: undefined }, before.fu, 'V1 the stamps of the other fields are untouched')
  t.eq({ ...ws, note: undefined, fu: undefined }, { ...before, fu: undefined }, 'V2 the other fields of the migrated record are untouched')

  // everything the migration has no business with is passed on as it is
  t.ok(data.records.every((r, i) => r.id === 'ws' || r === RAW.records[i]), 'V2 records the migration does not touch are the same objects')
  t.eq(data.quarantine, RAW.quarantine, 'R8 a migration passes the quarantine on verbatim')
  t.eq({ ...data, schema: undefined, records: undefined }, { ...RAW, schema: undefined, records: undefined }, 'V2 header keys other than schema are untouched, unknown ones included')
  t.eq(recordOf(data, 'x_1'), recordOf(RAW, 'x_1'), 'V3 a record of an unknown type passes through a migration untouched')
  t.eq(recordOf(data, 'c_one').zeta, 'a field nobody knows', 'V3 an unknown field passes through a migration untouched')

  // the result is ordinary data for the rest of the pipeline
  const norm = normaliseData(data)
  t.eq(valueOf(recordOf(norm.data, 'ws'), 'note'), 'migrated', 'V2 the migrated field survives normalisation (an unknown field to this registry, R1)')
  t.eq(stampOf(recordOf(norm.data, 'ws'), 'note'), withClient(SEED_STAMP, '0mig'), 'V2 its stamp survives normalisation')

  // idempotent at the target, and a second run from the source gives the same thing
  const again = migrateData(data, NEXT)
  t.ok(again.data === data && again.migrated === false, 'V2 data already at the target is not migrated again')
  t.eq(migrateData(RAW, NEXT).data, data, 'V1 migrating the same input twice gives equal data')
})
t.eq(Object.keys(migrations), [], 'the test migration is gone from the registry after the block')

// A record whose client id sorts after 0mig: the migration stamp is then EARLIER than `c`, and still kept.
withMigrations({ [SCHEMA]: nextMigration }, () => {
  const created = stamp(5, 'zzzz')
  const raw = freezeDeep(parseDataText(fixtureText(created)))
  const ws = recordOf(migrateData(raw, NEXT).data, 'ws')
  t.eq(ws.fu.note, withClient(created, '0mig'), 'V1 the stamp is derived from c whatever the client of c is')
  t.ok(ws.fu.note < created, 'V1 (here the derived stamp sorts before c: client 0mig < zzzz)')
  const canon = canonRecord(ws)
  t.eq(canon.fu.note, ws.fu.note, 'F11 a field stamp that differs from c is kept in fu even when it is earlier')
})

// A chain: migrations run in sequence, each from its own schema, and the framework sets the schema number.
withMigrations(
  {
    [SCHEMA]: nextMigration,
    // derives a field from `note`: it carries the stamp of the field it came from (V1)
    [NEXT]: (raw) => ({
      ...raw,
      schema: 999, // ignored: the framework numbers the result
      records: raw.records.map((r) => (r.id === 'ws' ? { ...r, noteUpper: String(r.note).toUpperCase(), fu: { ...r.fu, noteUpper: r.fu.note } } : r)),
    }),
  },
  () => {
    const two = migrateData(RAW, SCHEMA + 2)
    const ws = recordOf(two.data, 'ws')
    t.eq(two.data.schema, SCHEMA + 2, 'V2 two migrations in a row end at the target schema (the step cannot choose its own number)')
    t.eq([ws.note, ws.noteUpper], ['migrated', 'MIGRATED'], 'V2 migrations are applied in sequence, each seeing the previous one\'s result')
    t.eq(ws.fu.noteUpper, ws.fu.note, 'V1 a derived field carries the stamp of the field it was derived from')
    const one = migrateData(RAW, NEXT)
    const rest = migrateData(one.data, SCHEMA + 2)
    t.eq(rest.data, two.data, 'V2 migrating in two sittings gives the same data as migrating at once')
    t.throws(() => migrateData(RAW, SCHEMA + 3), 'E_MIGRATION', 'V2 a chain that stops short of the target throws E_MIGRATION')
    t.eq(JSON.stringify(RAW), RAW_JSON, 'V1 a chain of migrations leaves the input unchanged')
  },
)

// ---------------------------------------------------------------------------------------------------------------------
// V1: two devices migrate the same file. Their merge changes nothing.

for (const [name, wsCreated] of [['seed-stamped workspace', SEED_STAMP], ['workspace created by client zzzz', stamp(5, 'zzzz')]]) {
  withMigrations({ [SCHEMA]: nextMigration }, () => {
    const text = fixtureText(wsCreated)
    // different client ids, different wall clocks (a day apart), different random numbers
    const a = device(text, { target: NEXT, client: 'dev1', at: T0 + 86400000, seed: 1 })
    const b = device(text, { target: NEXT, client: 'dev2', at: T0 + 2 * 86400000, seed: 2 })
    const da = a.store.data()
    const db = b.store.data()
    t.eq(serializeData(da), serializeData(db), 'V1 two devices that migrate the same file hold the same data text (' + name + ')')
    t.eq(valueOf(a.store.get('ws'), 'note'), 'migrated', 'V1 each device sees the migrated field in its store (' + name + ')')

    const ab = mergeData(da, db)
    const ba = mergeData(db, da)
    t.eq(contentKey(ab.data), contentKey(da), 'V1 merging the two migrated copies changes nothing (' + name + ')')
    t.eq(contentKey(ba.data), contentKey(da), 'V1 nor does merging them the other way round (' + name + ')')
    t.eq([ab.report.changes, ab.report.onlyA, ab.report.onlyB], [[], [], []], 'V1 the merge report is empty: no field differed (' + name + ')')
    t.ok(ab.data.records.every((r, i) => r === da.records[i]), 'V1 every merged record is the very record device A holds (' + name + ')')

    // each device goes on working; the migrated field never conflicts
    a.store.tx('rename', (tx) => tx.update('c_one', { title: 'First, renamed on device 1' }))
    b.store.tx('add', (tx) => tx.create('card', { list: 'l_todo', title: 'Added on device 2' }, { id: 'c_three' }))
    const m1 = mergeData(a.store.data(), b.store.data())
    const m2 = mergeData(b.store.data(), a.store.data())
    t.eq(contentKey(m1.data), contentKey(m2.data), 'V1 after more work on both devices the merge is still the same either way (' + name + ')')
    t.eq(m1.report.changes.filter((c) => c.field === 'note'), [], 'V1 the migrated field is not among the differences (' + name + ')')
    t.eq(
      [valueOf(recordOf(m1.data, 'ws'), 'note'), valueOf(recordOf(m1.data, 'c_one'), 'title'), valueOf(recordOf(m1.data, 'c_three'), 'title')],
      ['migrated', 'First, renamed on device 1', 'Added on device 2'],
      'V1 the merge holds the migrated field and both devices\' work (' + name + ')',
    )
    t.eq(stampOf(recordOf(m1.data, 'ws'), 'note'), withClient(wsCreated, '0mig'), 'V1 the migrated field keeps its 0mig stamp through the merge (' + name + ')')

    // a real edit of the migrated field, made after the migration, beats a fresh migration on another device
    a.store.tx('note', (tx) => tx.update('ws', { note: 'edited by hand' }))
    const late = device(text, { target: NEXT, client: 'dev3', at: T0 + 3 * 86400000, seed: 3 })
    const m3 = mergeData(late.store.data(), a.store.data())
    t.eq(valueOf(recordOf(m3.data, 'ws'), 'note'), 'edited by hand', 'V1 a later edit of the migrated field wins over another device\'s migration (' + name + ')')
  })
}

// A device that has not migrated yet cannot be merged with one that has (G5); once it migrates, nothing is lost.
withMigrations({ [SCHEMA]: nextMigration }, () => {
  const text = fixtureText(SEED_STAMP)
  const old = device(text, { target: SCHEMA, client: 'old1', at: T0 + 86400000, seed: 4 })
  old.store.tx('edit', (tx) => tx.update('c_one', { title: 'Edited before migrating' }))
  const oldText = serializeData(old.store.data())
  const migratedDevice = device(text, { target: NEXT, client: 'new1', at: T0 + 86400000, seed: 5 })
  t.throws(() => mergeData(old.store.data(), migratedDevice.store.data()), 'E_MIGRATION', 'G5 copies with different schemas are not merged: migrate first')
  const caughtUp = device(oldText, { target: NEXT, client: 'old2', at: T0 + 2 * 86400000, seed: 6 })
  const merged = mergeData(caughtUp.store.data(), migratedDevice.store.data())
  t.eq(contentKey(merged.data), contentKey(caughtUp.store.data()), 'V1 a copy migrated later merges with one migrated earlier without any change')
  t.eq(valueOf(recordOf(merged.data, 'c_one'), 'title'), 'Edited before migrating', 'V3 work done on the old schema survives the migration and the merge')
})
t.eq(Object.keys(migrations), [], 'the registry is as it was after the V1 blocks')

// ---------------------------------------------------------------------------------------------------------------------
// V3: unknown fields, unknown types and unknown header keys survive parse → normalise → store → serialise.

{
  const dev = device(TEXT, { target: SCHEMA, client: 'dev1', at: T0 + 86400000, seed: 7 })
  t.ok(dev.step.migrated === false && dev.norm.changed === false, 'the fixture needs no migration and no repair')
  t.eq(dev.filled.changed, false, 'R10 nothing was missing in the fixture')
  t.eq(serializeData(dev.store.data()), TEXT, 'V3 parse → normalise → fill → store → serialise gives back the data text byte for byte')
  t.eq(dev.store.data().appNote, 'a header key nobody knows', 'F12 an unknown header key is still in the store\'s data')
  t.eq(dev.store.get('x_1'), recordOf(RAW, 'x_1'), 'R1 a record of an unknown type is in the store as it was written')
  t.eq(dev.store.get('c_one').extra, { k: [1, 2, { deep: null }] }, 'R1 an unknown field with a nested value is in the store as it was written')
  t.eq(dev.store.get('ws').theme, { dark: true, accent: '<teal>' }, 'R1 an unknown field on the workspace record is kept')
  t.eq(dev.store.data().quarantine, RAW.quarantine, 'R8 quarantine entries are kept verbatim')
  t.eq(dev.store.problems.length, 2, 'R8 both quarantine entries are listed as problems')

  // the app changes things around the unknown data: the unknown data stays exactly as it was
  const line = (text, id) => text.split('\n').find((l) => l.startsWith('{"id":"' + id + '"'))
  dev.store.tx('edit', (tx) => {
    tx.update('c_one', { title: 'Renamed', due: '2027-01-15' })
    tx.create('card', { list: 'l_todo', title: 'New' })
    tx.update('b_main', { name: 'Main board' })
  })
  const after = serializeData(dev.store.data())
  t.eq(line(after, 'x_1'), line(TEXT, 'x_1'), 'V3 the unknown-type record\'s line is unchanged after other records were edited')
  t.ok(after.includes('"appNote":"a header key nobody knows"'), 'V3 the unknown header key is written back')
  t.ok(after.includes('"zeta":"a field nobody knows"') && after.includes('"extra":{"k":[1,2,{"deep":null}]}'), 'V3 unknown fields are written back on a record whose known fields were edited')
  t.ok(after.includes('"theme":{"dark":true,"accent":"\\u003cteal>"}'), 'V3 the unknown workspace field is written back verbatim, inner key order included (with F4 escaping)')
  t.ok(after.endsWith('"quarantine":[\n"loose text",\n{"id":"not a valid id","type":"card","title":"kept as it is"}\n]}'), 'R8 the quarantine is written back verbatim, in its original order')
  const reread = device(after, { target: SCHEMA, client: 'dev2', at: T0 + 2 * 86400000, seed: 8 })
  t.eq(serializeData(reread.store.data()), after, 'V3 a second app with the same schema reads and writes the same text again')

  // unknown fields and types can be written through the store and merge like any other (R1)
  const other = device(TEXT, { target: SCHEMA, client: 'dev3', at: T0 + 3 * 86400000, seed: 9 })
  other.store.tx('unknown', (tx) => {
    tx.update('c_one', { zeta: 'changed on device 3' })
    tx.update('x_1', { weight: 4 })
  })
  const merged = mergeData(dev.store.data(), other.store.data()).data
  t.eq([valueOf(recordOf(merged, 'c_one'), 'zeta'), valueOf(recordOf(merged, 'x_1'), 'weight')], ['changed on device 3', 4], 'R1 unknown fields and unknown types merge by the same last-writer rule')
  t.eq(valueOf(recordOf(merged, 'c_one'), 'title'), 'Renamed', 'R1 and the known field edited on the other device is kept beside them')
}

// Unknown data also survives a migration followed by the round trip (a newer app reading an older file).
withMigrations({ [SCHEMA]: nextMigration }, () => {
  const dev = device(TEXT, { target: NEXT, client: 'dev1', at: T0 + 86400000, seed: 10 })
  const out = serializeData(dev.store.data())
  const lines = (text) => text.split('\n').filter((l) => l.startsWith('{"id":') && !l.startsWith('{"id":"ws"'))
  t.ok(out.startsWith('{"format":"planfile","schema":' + NEXT + ','), 'V3 a newer app writes the file at its own schema')
  t.eq(lines(out).slice(0, 6), lines(TEXT).slice(0, 6), 'V3 a newer app reads an older schema: every record but the migrated one is written back unchanged')
  t.ok(out.includes('"appNote":"a header key nobody knows"') && out.includes('"loose text"'), 'V3 unknown header keys and the quarantine survive the migration')

  // the older app meets that file: it must not write it (T9), and it still shows what it understands
  t.throws(() => migrateData(parseDataText(out), SCHEMA), 'E_NEWER_SCHEMA', 'V3 an older app does not take a newer file through its pipeline')
  const norm = normaliseData(parseDataText(out))
  const filled = fillMissing(norm.data, makeStamp(T0 + 4 * 86400000, 0, '0ext'))
  const now = () => T0 + 4 * 86400000
  const readonly = createStore({ data: filled.data, clock: createClock({ now, client: 'old1' }), now, rand: seeded(11), readonly: true })
  t.throws(() => readonly.tx('edit', (tx) => tx.update('c_one', { title: 'no' })), 'E_READONLY', 'V3 an older app never writes a newer schema: its store is read-only (T9)')
  t.eq(valueOf(readonly.get('ws'), 'note'), 'migrated', 'V3 the read-only store still shows the newer data, unknown fields included')
  t.eq(serializeData(readonly.data()), out, 'V3 and holds it unchanged')
})

// ---------------------------------------------------------------------------------------------------------------------
// compareVersions

{
  const cases = [
    ['1.2.3', '1.2.3', 0],
    ['1.2.3', '1.2.3+abcdef012345', 0],
    ['1.2.3+aaaaaaaaaaaa', '1.2.3+ffffffffffff', 0],
    ['0.1.0', '0.2.0', -1],
    ['0.2.0', '0.1.0', 1],
    ['1.9.0', '1.10.0', -1],
    ['1.10.0', '1.9.0', 1],
    ['2.0.0', '1.99.99', 1],
    ['1.2', '1.2.0', 0],
    ['1.2', '1.2.1', -1],
    ['1.2.1', '1.2', 1],
    ['0.1.0+3fa9c1d2e4b6', '9999.0.0+000000000000', -1],
    ['9999.0.0+000000000000', '0.1.0+3fa9c1d2e4b6', 1],
    ['1.x.3', '1.0.3', 0],
    ['', '0', 0],
  ]
  for (const [a, b, want] of cases) t.eq(compareVersions(a, b), want, 'compareVersions(' + JSON.stringify(a) + ', ' + JSON.stringify(b) + ') is ' + want)
  t.eq(compareVersions(APP_VERSION, APP_VERSION + '+0123456789ab'), 0, 'compareVersions: a build id equals its own version (the hash is not compared)')
}

// ---------------------------------------------------------------------------------------------------------------------
// replaceApp (spec 12.3), with real built files.

{
  const current = await buildHtml()
  const next = await buildHtml({ testNext: true })
  t.ok(next.schema === NEXT && next.build.startsWith('9999.0.0+'), 'B5 the --test-next build is version 9999.0.0 at schema + 1')
  t.ok(next.js.includes('nextMigration') && !current.js.includes('nextMigration'), 'B5 only the --test-next build carries the test migration')
  t.eq(Object.keys(migrations), [], 'building the --test-next variant does not register anything in this process')

  const title = 'Ünï <b> & "co"'
  const dataText = TEXT
  const mine = spliceFile(current.html, dataText, title) // a workspace file running the current app
  const nextSeed = extractDataText(next.html) // schema + 1 data

  // success: the source's app, this workspace's data text and title
  const out = replaceApp(next.html, dataText, title, { currentBuild: current.build })
  const parts = extractParts(out)
  const src = extractParts(next.html)
  t.eq([parts.build, parts.schema], [next.build, NEXT], '12.3 the result has the source\'s build id and schema')
  t.ok(parts.js === src.js && parts.css === src.css, '12.3 the result has the source\'s app code, script and styles')
  t.ok(parts.js !== extractParts(mine).js, '12.3 (which is not the code the file had)')
  t.eq(extractDataText(out), dataText, '12.3 the data text is kept character for character')
  t.eq(parseDataText(extractDataText(out)).schema, SCHEMA, '12.3 the data keeps its own schema: the new app migrates it when it boots')
  t.eq(parts.title, title, '12.3 the title is kept')
  t.ok(out.includes('<title>Ünï &lt;b&gt; &amp; &quot;co&quot;</title>'), 'F5 the title is written HTML-escaped')
  t.eq(out, spliceFile(next.html, dataText, title), '12.3 the result is the source\'s shell with the data and title spliced in, nothing else')
  t.ok(!out.includes(nextSeed.split('\n')[0]), '12.3 nothing of the source\'s own data is left')

  // same schema and same build: allowed, and it reproduces the file
  t.eq(replaceApp(current.html, dataText, title, { currentBuild: current.build }), mine, '12.3 replacing the app with the same build gives the same file')
  t.eq(replaceApp(current.html, dataText, title), mine, '12.3 with no current build known, nothing is compared')
  t.eq(replaceApp(next.html, dataText, title, { currentBuild: null }), out, '12.3 currentBuild null means nothing to compare')
  t.eq(replaceApp(next.html, dataText, undefined), spliceFile(next.html, dataText, 'Planfile'), 'F5 an absent title is written as Planfile')

  // not a Planfile source
  t.throws(() => replaceApp('<!DOCTYPE html><html><head><title>x</title></head><body>hello</body></html>', dataText, title), 'E_NOT_PLANFILE', '12.3 a source that is not a Planfile file is refused')
  t.throws(() => replaceApp('', dataText, title), 'E_NOT_PLANFILE', '12.3 an empty source is refused')
  t.throws(() => replaceApp(null, dataText, title), 'E_NOT_PLANFILE', '12.3 a source that is not text is refused')
  t.throws(() => replaceApp(current.html.replace('<meta name="planfile-build"', '<meta name="other"'), dataText, title), 'E_NOT_PLANFILE', '12.3 a source without a build id is refused')
  t.throws(() => replaceApp(current.html.replace('<script id="planfile-js">', '<script id="other">'), dataText, title), 'E_NOT_PLANFILE', '12.3 a source without the app script is refused')
  t.throws(() => replaceApp(current.html.replace('<style id="planfile-css">', '<style>'), dataText, title), 'E_NOT_PLANFILE', '12.3 a source without the app styles is refused')
  t.throws(() => replaceApp(current.html.replace(' id="planfile-data"', ' id="other-data"'), dataText, title), 'E_NOT_PLANFILE', '12.3 a source with no data block to splice into is refused')
  t.throws(() => replaceApp(current.html.replace('<meta name="planfile-schema"', '<meta name="other"'), dataText, title), 'E_NOT_PLANFILE', '12.3 a source without a schema number is refused')
  // The five refusals above hold only while the app script does not spell the markers itself: a damaged source
  // would otherwise find its missing marker again inside the app code, and the data would be spliced in there.
  const markers = [' id="planfile-data"', '<meta name="planfile-build" content="', '<meta name="planfile-schema" content="', '<style id="planfile-css">', '<script id="planfile-js">']
  const spelled = markers.filter((m) => current.js.includes(m) || next.js.includes(m))
  t.ok(spelled.length === 0, '12.3 the app script does not spell the markers a file is searched for', 'found in the bundle: ' + JSON.stringify(spelled) + ' (write them in two halves, as src/core/format.js does)')

  // A source that spells the data block marker a second time is not a file Planfile wrote. In its styles, say:
  // the block is then looked for from there, so the splice cuts away the mount element and the data element's
  // opening tag, and the result still gives back the data text, so no self-check would notice.
  const MARK = ' id="planfile-data"'
  const count = (text) => text.split(MARK).length - 1
  const twice = current.html.replace('</style>', '/* a note that spells' + MARK + ' */</style>')
  const cut = spliceFile(twice, dataText, title)
  t.eq([count(current.html), count(next.html), count(twice)], [1, 1, 2], '(set-up) a built file spells the data block marker once; the hand-made source spells it again in its styles')
  t.ok(extractParts(twice) !== null && extractDataText(cut) === dataText && count(cut) === 1 && cut.includes('</style>\n' + dataText + '\n'), '(why it matters) a splice into that source puts the data text straight after the styles, the data element\'s own tag is gone, and the data text still extracts')
  t.throws(() => replaceApp(twice, dataText, title), 'E_NOT_PLANFILE', '12.3 a source that spells the data block marker more than once is refused')
  t.throws(() => replaceApp(twice, dataText, title, { force: true, currentBuild: current.build }), 'E_NOT_PLANFILE', '12.3 force does not override that')
  t.throws(() => replaceApp(current.html.replace('</body>', '<p' + MARK + '></p></body>'), dataText, title), 'E_NOT_PLANFILE', '12.3 wherever the second one stands')
  // no workspace can make a file Planfile wrote spell it twice: JSON escapes the quotes of a value, HTML those of the title
  const named = parseDataText(dataText)
  const sly = serializeData({ ...named, records: named.records.map((r) => (r.id === 'ws' ? canonRecord({ ...r, name: 'ws' + MARK }) : r)) })
  const slyFile = spliceFile(current.html, sly, 'ws' + MARK)
  t.eq([count(sly), count(slyFile), extractParts(slyFile).title], [0, 1, 'ws' + MARK], '12.3 a workspace named like the marker does not spell it: not in its data text (JSON-escaped), not in the title (HTML-escaped)')
  t.eq(extractDataText(replaceApp(slyFile, sly, 'ws' + MARK)), sly, '12.3 so a file that holds such a workspace is still accepted as a source')

  // the data must be readable
  t.throws(() => replaceApp(next.html, '{"format":"planfile",', title), 'E_NOT_PLANFILE', '12.3 a data text that does not parse is refused')
  t.throws(() => replaceApp(next.html, '{"format":"other","schema":1,"records":[]}', title), 'E_NOT_PLANFILE', '12.3 a data text of another format is refused')

  // the source app must understand the data's schema
  t.throws(() => replaceApp(current.html, nextSeed, title), 'E_NEWER_SCHEMA', '12.3 a source whose schema is older than the data is refused with E_NEWER_SCHEMA')
  t.throws(() => replaceApp(current.html, nextSeed, title, { force: true }), 'E_NEWER_SCHEMA', '12.3 force does not override the schema check (V3)')
  t.eq(extractDataText(replaceApp(next.html, nextSeed, title)), nextSeed, '12.3 a source at the data\'s own schema is accepted')

  // an older build needs force
  t.throws(() => replaceApp(current.html, dataText, title, { currentBuild: next.build }), 'E_OLDER_BUILD', '12.3 a source build older than the current one is refused with E_OLDER_BUILD')
  t.throws(() => replaceApp(current.html, dataText, title, { currentBuild: next.build, force: false }), 'E_OLDER_BUILD', '12.3 force: false is the default')
  t.eq(replaceApp(current.html, dataText, title, { currentBuild: next.build, force: true }), mine, '12.3 with force an older build is installed')
  t.eq(replaceApp(next.html, dataText, title, { currentBuild: current.build }), out, '12.3 a newer build needs no force')
  t.eq(replaceApp(current.html, dataText, title, { currentBuild: APP_VERSION + '+000000000000' }), mine, '12.3 the same version with another hash is not older')
}

t.eq(Object.keys(migrations), [], 'the migration registry is left as it was found')
t.done()
