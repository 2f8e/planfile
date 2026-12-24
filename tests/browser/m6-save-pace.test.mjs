// M6: the pace of saving (spec 10.4 rules S6 and S8) and of maintenance (spec 7.7), on a controlled clock.
// Playwright's clock stands still from before the app boots; the test moves it to each boundary and reads the
// times the fake handle's operations were started at. Nothing here sleeps or depends on the machine's speed.
//   S6   one change is written 400 ms later; continuous changes force a write every 2,000 ms; a change that
//        arrives during a write is written 250 ms after that write finished; saveNow() flushes at once
//   S8   a failed write is retried after 3, 6, 12, 24, 48 and then every 60 seconds; a success at any retry ends
//        it; NotAllowedError and SecurityError do not retry
//   7.7  maintenance runs before the first save of a session and at most once every 24 hours after that
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { installProbe, pausedContext, begin, look, idle, advance, jump, afterPoll } from '../lib/save-probe.mjs'
import { DAY_MS, SEED_STAMP, makeStamp } from '../../src/core/clock.js'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-save-pace')
const html = distText()
const T0 = Date.parse('2026-12-24T10:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()

/** When the operations named `op` were started, from operation number `from` on. */
const starts = (s, op, from = 0) => s.ops.slice(from).filter((o) => o.op === op).map((o) => o.start)
const settled = (s) => [s.status.state, s.status.dirty, s.status.saving, s.status.error && s.status.error.code]
const cardOf = (s, id) => s.data.records.find((r) => r.id === id)

/** A board, a list and a card; the ids stay in the page as window.listId and window.cardId. */
const setup = (page) =>
  page.evaluate(() => {
    const p = window.planfile
    p.store.tx('setup', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      window.listId = tx.create('list', { board, name: 'List' })
      window.cardId = tx.create('card', { list: window.listId, title: 'first' })
    })
    return { at: Date.now(), cardId: window.cardId, listId: window.listId }
  })

/** One local change to the card. Returns the page's time. */
const edit = (page, patch) =>
  page.evaluate((patch) => {
    window.planfile.store.tx('edit', (tx) => tx.update(window.cardId, patch))
    return Date.now()
  }, patch)

const b = await launch()
try {
  // ================= S6: pace =================
  {
    const page = await openApp(await pausedContext(b, T0), '/planfile.html', { init: installProbe })
    t.eq([await begin(page, 'planfile.html', html), await page.evaluate(() => Date.now())], ['linked', T0], 'the app boots and links on a clock that stands still')

    // ---- one change ----
    const made = await setup(page)
    await advance(page, 300)
    const at300 = await look(page)
    await advance(page, 99)
    const at399 = await look(page)
    await advance(page, 1)
    const at400 = await look(page)
    await advance(page, 50)
    const at450 = await look(page)
    t.eq([at300.calls.createWritable, at300.status.dirty], [0, true], 'S6 one change: nothing is written 300 ms later')
    t.eq(at399.calls.createWritable, 0, 'S6 one change: nothing is written 399 ms later')
    t.eq(starts(at400, 'createWritable').map((x) => x - made.at), [400], 'S6 one change: the write starts exactly 400 ms later')
    t.eq([at400.writes, at400.status.lastSavedAt], [1, iso(made.at + 400)], 'S6 that write is complete, and status.lastSavedAt is its time')
    t.eq([at450.writes, settled(at450), at450.data.rev], [1, ['linked', false, false, null], 1], 'S6 by 450 ms the save is done: one write, linked, clean, rev 1')

    // ---- continuous changes, one every 100 ms for 5 seconds ----
    const typing = at450.now
    for (let i = 0; i < 50; i++) {
      await page.evaluate((i) => window.planfile.store.tx('type', (tx) => tx.update(window.cardId, { title: 'typing ' + i }), { coalesce: 'title' }), i)
      await advance(page, 100)
    }
    const typed = await look(page)
    const forced = starts(typed, 'createWritable', at450.ops.length).map((x) => x - typing)
    const gaps = forced.map((x, i) => x - (i === 0 ? 0 : forced[i - 1]))
    t.ok(forced.length >= 2 && gaps.every((g) => g <= 2250), 'S6 continuous changes for 5 s: at least two writes, never more than about 2,000 ms apart', 'writes at ' + JSON.stringify(forced))
    t.eq(forced, [2000, 4000], 'S6 continuous changes: a write is forced exactly 2,000 ms after the first unsaved change')
    t.eq([typed.now - typing, cardOf(typed, made.cardId).title, typed.status.dirty], [5000, 'typing 39', true], 'S6 a forced write holds what had been typed by then; later typing is still unsaved')
    await advance(page, 299)
    const stillTyped = await look(page)
    await advance(page, 1)
    const rested = await look(page)
    t.eq([stillTyped.writes - typed.writes, starts(rested, 'createWritable', typed.ops.length).map((x) => x - typing)], [0, [5300]], 'S6 when the changes stop, the last one is written 400 ms after it')
    t.eq([cardOf(rested, made.cardId).title, settled(rested)], ['typing 49', ['linked', false, false, null]], 'S6 and then everything is saved')

    // ---- a change that arrives during a write ----
    // The write is held open at close() for 100 ms of the page's clock. `lead` is how long after the last poll the
    // first change is made: the next poll is due 1,000 ms after that poll, the save 400 ms after the change.
    const duringWrite = async (lead, titles) => {
      await afterPoll(page)
      await advance(page, lead, 50)
      const held = await page.evaluate((title) => {
        window.probe.hold('close')
        window.planfile.store.tx('first', (tx) => tx.update(window.cardId, { title }))
        return { at: Date.now(), writes: window.fake.writes, ops: window.probe.ops.length }
      }, titles[0])
      await page.clock.runFor(400)
      await page.waitForFunction(() => window.probe.ops.some((o) => o.op === 'close' && o.end === null), null, { timeout: 5000 })
      const during = await page.evaluate((desc) => {
        const p = window.planfile
        const saving = p.file.status.saving
        p.store.tx('second', (tx) => tx.update(window.cardId, { desc }))
        return { saving, at: Date.now() }
      }, titles[1])
      await page.clock.runFor(100)
      await page.evaluate(() => window.probe.release('close'))
      await idle(page)
      const first = await look(page)
      await advance(page, 249)
      const before250 = await look(page)
      await advance(page, 1)
      const second = await look(page)
      const closed = second.ops.slice(held.ops).find((o) => o.op === 'close') // the write that was held open
      return { held, during, first, finished: closed.end, before250, second, again: starts(second, 'createWritable', closed.n) }
    }
    const calm = await duringWrite(0, ['written first', 'arrived during the write'])
    t.eq([calm.during.saving, calm.during.at - calm.held.at], [true, 400], 'S6 status.saving is true while a write is in flight')
    t.eq([calm.first.writes - calm.held.writes, calm.finished - calm.held.at, cardOf(calm.first, made.cardId).title, cardOf(calm.first, made.cardId).desc, calm.first.status.dirty], [1, 500, 'written first', undefined, true], 'S6 the write that was under way finishes with what it started with; the later change is still unsaved')
    t.eq(calm.before250.calls.createWritable, calm.first.calls.createWritable, 'S6 a change during a write: nothing is written 249 ms after that write finished')
    t.eq(calm.again.map((x) => x - calm.finished), [250], 'S6 a change during a write triggers another write exactly 250 ms after the first finished')
    t.eq([calm.again[0] - calm.during.at, cardOf(calm.second, made.cardId).desc, settled(calm.second)], [350, 'arrived during the write', ['linked', false, false, null]], 'S6 that is 350 ms after the change (the 250 ms rule, not the 400 ms one), and it saves the change')
    // The same when the poll (W1) falls due in the very millisecond the save does: the poll is then the task that
    // writes, and the save task queued behind it must not write the later change at once.
    // RED against the engine as built (reported, not weakened): pollTask() in src/platform/file.js saves by itself
    // when the save timer has just fired (`saveTimer === null && !settle()`), and the save task that flush() queued
    // behind it then writes the later change 0 ms after the first write instead of 250 ms.
    const crowded = await duringWrite(600, ['written first again', 'arrived during the second write'])
    t.eq([cardOf(crowded.second, made.cardId).desc, settled(crowded.second), crowded.second.writes - crowded.held.writes], ['arrived during the second write', ['linked', false, false, null], 2], 'S6 a poll due in the same millisecond as the save: both changes are saved, in two writes')
    t.eq(crowded.again.map((x) => x - crowded.finished), [250], 'S6 a change during a write triggers another write 250 ms after the first finished, also when a poll was due together with that save')
    const second = crowded.second

    // ---- saveNow() ----
    const flushed = await page.evaluate(async () => {
      const p = window.planfile
      const at = Date.now()
      const writes = window.fake.writes
      p.store.tx('now', (tx) => tx.update(window.cardId, { title: 'flushed at once' }))
      const dirty = p.file.status.dirty
      const status = await p.file.saveNow()
      return { waited: Date.now() - at, wrote: window.fake.writes - writes, onDisk: window.__t.dataOf(window.fake.text).records.some((r) => r.title === 'flushed at once'), dirty, status }
    })
    t.eq([flushed.dirty, flushed.waited, flushed.wrote], [true, 0, 1], 'S6 saveNow() writes at once: the clock did not move, let alone 400 ms')
    t.eq([flushed.onDisk, flushed.status.state, flushed.status.dirty, flushed.status.saving], [true, 'linked', false, false], 'S6 saveNow() resolves when the data is on disk, with the status')
    await advance(page, 3000, 500)
    const afterFlush = await look(page)
    t.eq([afterFlush.calls.createWritable - second.calls.createWritable, afterFlush.overlaps], [1, []], 'S6 the timer the change had set does not write a second time')
    t.eq(page.errors, [], 'no console errors while pacing saves')
  }

  // ================= S8: failures and retries =================
  {
    const page = await openApp(await pausedContext(b, T0), '/planfile.html', { init: installProbe })
    await begin(page, 'planfile.html', html)
    const made = await setup(page)
    await advance(page, 400)
    const good = await look(page)
    const goodText = await page.evaluate(() => window.fake.text)
    t.eq([good.writes, settled(good)], [1, ['linked', false, false, null]], 'a first save, before anything fails')

    await page.evaluate(() => {
      window.fake.fail = 'close'
    })
    const failedEdit = await edit(page, { title: 'made while the disk was failing' })
    await advance(page, 400)
    const failed = await look(page)
    t.eq([settled(failed), failed.calls.createWritable - good.calls.createWritable], [['error', true, false, 'NoModificationAllowedError'], 1], 'S8 close() fails: state error, still dirty, status.error names the cause')
    t.eq(failed.errors, [{ code: 'NoModificationAllowedError', cause: 'NoModificationAllowedError', isError: true, at: failedEdit + 400 }], 'S8 the failure emits one error event carrying the cause')
    t.ok(failed.drafts.length === 1 && (await page.evaluate(() => window.fake.text)) === goodText, 'S8 the draft is kept and the file is untouched')

    // every retry: nothing one millisecond before it is due, one attempt when it is
    const delays = [3000, 6000, 12000, 24000, 48000, 60000, 60000, 60000]
    const early = []
    const onTime = []
    let last = failed
    for (const delay of delays) {
      await advance(page, delay - 1)
      const before = await look(page)
      await advance(page, 1)
      const after = await look(page)
      early.push(before.calls.createWritable - last.calls.createWritable)
      onTime.push(after.calls.createWritable - before.calls.createWritable)
      last = after
    }
    const attempts = starts(last, 'createWritable', good.ops.length)
    t.eq(early, delays.map(() => 0), 'S8 no retry comes a millisecond early')
    t.eq(onTime, delays.map(() => 1), 'S8 one attempt at each retry time')
    t.eq(attempts.slice(1).map((x, i) => x - attempts[i]), delays, 'S8 a failing write is retried after 3, 6, 12, 24, 48 and then every 60 seconds')
    t.eq([last.errors.length, last.errors.every((e) => e.code === 'NoModificationAllowedError' && e.isError), settled(last)], [9, true, ['error', true, false, 'NoModificationAllowedError']], 'S8 every failed attempt emits an error event with the cause; the state stays error and dirty')
    t.ok(last.writes === 1 && last.drafts.length === 1 && (await page.evaluate(() => window.fake.text)) === goodText, 'S8 after nine failed attempts the file is still intact and the draft still kept')
    const aborted = last.ops.slice(good.ops.length).filter((o) => o.op === 'abort').length
    t.eq(aborted, 9, 'S4 every failed attempt called abort()')

    // a success at a retry
    await page.evaluate(() => {
      window.fake.fail = null
    })
    await advance(page, 59999)
    const waiting = await look(page)
    await advance(page, 1)
    const healed = await look(page)
    t.eq([waiting.calls.createWritable - last.calls.createWritable, settled(waiting)], [0, ['error', true, false, 'NoModificationAllowedError']], 'S8 a disk that works again is only found out at the next retry')
    t.eq([healed.writes, settled(healed), healed.drafts, healed.errors.length], [2, ['linked', false, false, null], [], 9], 'S8 success at a retry: linked, clean, the error and the draft gone')
    t.eq(cardOf(healed, made.cardId).title, 'made while the disk was failing', 'S8 the retried save wrote the pending change')
    await advance(page, 180000, 60000)
    const quiet = await look(page)
    t.eq([quiet.calls.createWritable - healed.calls.createWritable, quiet.errors.length], [0, 9], 'S8 after a success the retries stop')

    // the back-off starts again, and a success at an early retry
    await page.evaluate(() => {
      window.fake.fail = 'write'
    })
    await edit(page, { title: 'second failure' })
    await advance(page, 400)
    const again = await look(page)
    await advance(page, 2999)
    const again2999 = await look(page)
    await advance(page, 1)
    const again3000 = await look(page)
    await page.evaluate(() => {
      window.fake.fail = null
    })
    await advance(page, 5999)
    const again5999 = await look(page)
    await advance(page, 1)
    const again6000 = await look(page)
    t.eq([settled(again), again.calls.createWritable - quiet.calls.createWritable], [['error', true, false, 'QuotaExceededError'], 1], 'S8 write() fails: state error again')
    t.eq([again2999.calls.createWritable - again.calls.createWritable, again3000.calls.createWritable - again2999.calls.createWritable], [0, 1], 'S8 after a success the back-off starts again at 3 seconds')
    t.eq([again5999.calls.createWritable - again3000.calls.createWritable, again6000.writes - again.writes, settled(again6000), again6000.drafts], [0, 1, ['linked', false, false, null], []], 'S8 success at the second retry, 6 seconds later: linked, clean, no draft')

    // NotAllowedError and SecurityError do not retry
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const before = await look(page)
      await page.evaluate((name) => {
        window.fake.fail = name
      }, name)
      await edit(page, { title: 'refused: ' + name })
      await advance(page, 400)
      const refused = await look(page)
      await advance(page, 200000, 50000)
      const later = await look(page)
      t.eq([settled(refused), refused.calls.createWritable - before.calls.createWritable, refused.errors.length - before.errors.length, refused.errors.pop().code], [['needs-permission', true, false, name], 1, 1, name], 'S8 ' + name + ': needs-permission, one error event')
      t.eq([later.calls.createWritable - refused.calls.createWritable, later.status.state, later.drafts.length], [0, 'needs-permission', 1], 'S8 ' + name + ' stops retrying: no attempt in the next 200 seconds, the draft kept')
      const back = await page.evaluate(async () => {
        window.fake.fail = null
        return (await window.planfile.file.reconnect()).state
      })
      await idle(page)
      const mended = await look(page)
      t.eq([back, settled(mended), mended.writes - later.writes, mended.drafts], ['linked', ['linked', false, false, null], 1, []], 'P2 reconnect() after ' + name + ' saves what was pending')
    }
    const end = await look(page)
    t.eq([end.overlaps, page.errors], [[], []], 'S1 no two disk operations overlapped while failing and retrying; no console errors')
  }

  // ================= 7.7: maintenance before the first save, then at most once every 24 hours =================
  {
    const stamp = (ms, n = 0) => makeStamp(ms, n, 'seed')
    const created = T0 - 60 * DAY_MS
    const card = (id, num, pos, extra) => canonRecord({ id, type: 'card', list: 'l_maint_list', num, pos, title: id, c: stamp(created, num), ...extra })
    const records = [
      canonRecord({ id: 'ws', type: 'workspace', cardSeq: 5, name: 'Maintenance', settings: { archiveDays: 7, purgeDays: 30 }, c: SEED_STAMP, fu: { cardSeq: stamp(created, 5), name: stamp(created), settings: stamp(created) } }),
      canonRecord({ id: 'b_maint_board', type: 'board', name: 'Board', pos: 'a0', c: stamp(created) }),
      canonRecord({ id: 'l_maint_list', type: 'list', board: 'b_maint_board', name: 'List', pos: 'a0', c: stamp(created) }),
      card('c_live', 1, 'a0'),
      card('c_tomb_old', 2, 'a1', { deleted: true, fu: { deleted: stamp(T0 - 40 * DAY_MS) } }),
      card('c_tomb_young', 3, 'a2', { deleted: true, fu: { deleted: stamp(T0 - 10 * DAY_MS) } }),
      card('c_arch_old', 4, 'a3', { archived: true, archivedAt: iso(T0 - 10 * DAY_MS), fu: { archived: stamp(T0 - 10 * DAY_MS), archivedAt: stamp(T0 - 10 * DAY_MS) } }),
      card('c_arch_new', 5, 'a4', { archived: true, archivedAt: iso(T0 - 2 * DAY_MS), fu: { archived: stamp(T0 - 2 * DAY_MS), archivedAt: stamp(T0 - 2 * DAY_MS) } }),
    ]
    const seedData = { format: 'planfile', schema: SCHEMA, docId: 'w_maintenance_test', rev: 5, savedAt: iso(T0 - DAY_MS), savedBy: 'seed', hlc: stamp(T0 - 2 * DAY_MS), records, quarantine: [] }
    const seedText = fileWith(html, seedData)
    b.server.put('/maint.html', seedText)

    const page = await openApp(await pausedContext(b, T0), '/maint.html', { init: installProbe })
    const linked = await begin(page, 'maint.html', seedText)
    const ids = () => page.evaluate(() => window.planfile.store.list('card', { deleted: true }).map((c) => c.id + (c.deleted === true ? ' (deleted)' : '')).sort())
    const fileIds = (s) => s.data.records.filter((r) => r.type === 'card').map((r) => r.id + (r.deleted === true ? ' (deleted)' : '')).sort()
    const ALL = ['c_arch_new', 'c_arch_old', 'c_live', 'c_tomb_old (deleted)', 'c_tomb_young (deleted)']
    const KEPT = ['c_arch_new', 'c_arch_old (deleted)', 'c_live', 'c_tomb_young (deleted)']
    /** One more local change, saved at once: a save that maintenance may or may not come before. */
    const saveOne = (title) =>
      page.evaluate(async (title) => {
        const p = window.planfile
        p.store.tx('edit', (tx) => tx.update('c_live', { title }))
        await p.file.saveNow()
        return Date.now()
      }, title)
    /** Another writer puts a card into the file that was deleted 40 days ago; the next poll merges it. */
    const lateTombstone = async (id, num, pos) => {
      const current = await page.evaluate(() => window.fake.text)
      const data = parseDataText(extractDataText(current))
      data.records.push(card(id, num, pos, { deleted: true, fu: { deleted: stamp(T0 - 40 * DAY_MS, num) } }))
      data.rev += 1
      data.savedBy = 'othr'
      const text = fileWith(current, serializeData(data))
      await page.evaluate((text) => {
        window.fake.text = text
      }, text)
      await advance(page, 1000, 250)
      return page.evaluate((id) => {
        const rec = window.planfile.store.get(id, { deleted: true })
        return !!rec && rec.deleted === true
      }, id)
    }
    const maintenance = (s) => s.changes.filter((c) => c.origin === 'maintenance').map((c) => c.kinds.slice().sort())

    await advance(page, 5000, 1000)
    const idleLook = await look(page)
    t.eq([linked, idleLook.writes, settled(idleLook), await ids()], ['linked', 0, ['linked', false, false, null], ALL], '7.7 linking an idle workspace runs no maintenance and writes nothing, however old its tombstones (S7)')

    // the first save of the session
    const firstEdit = await page.evaluate(() => {
      window.planfile.store.tx('edit', (tx) => tx.update('c_live', { title: 'the first change of the session' }))
      return Date.now()
    })
    await advance(page, 400)
    const first = await look(page)
    const M = firstEdit + 400 // when maintenance ran
    t.eq([first.writes, first.data.rev, settled(first)], [1, 6, ['linked', false, false, null]], '7.7 the first change of the session is saved with one write')
    t.eq(fileIds(first), KEPT, 'R12, R13 after the first save the 40-day-old tombstone is gone from the file and the card archived 10 days ago is deleted; the younger ones stay')
    t.eq([await ids(), maintenance(first)], [KEPT, [['delete:c_arch_old', 'purge:c_tomb_old']]], '7.7 maintenance ran once, before the first save, as one change with origin maintenance')

    // a tombstone that is old enough from the moment it arrives is still not purged before 24 hours have passed
    const merged = await lateTombstone('c_tomb_late', 6, 'a5')
    const arrived = await look(page)
    t.eq([merged, arrived.writes, arrived.changes.filter((c) => c.origin === 'external').length], [true, 1, 1], 'a 40-day-old tombstone arrives from another writer and is merged without a write')
    await jump(page, 3600000)
    await saveOne('one hour later')
    const hour = await look(page)
    t.eq([hour.writes, fileIds(hour).includes('c_tomb_late (deleted)'), maintenance(hour).length], [2, true, 1], '7.7 a save one hour later runs no maintenance: the old tombstone is still in the file')
    await jump(page, M + DAY_MS - 1 - hour.now)
    const lastMs = await saveOne('a millisecond before 24 hours')
    const almost = await look(page)
    t.eq([lastMs - M, almost.writes, fileIds(almost).includes('c_tomb_late (deleted)'), maintenance(almost).length], [DAY_MS - 1, 3, true, 1], '7.7 nor does a save 24 hours less one millisecond after the last maintenance')
    await advance(page, 1)
    const dayMs = await saveOne('24 hours later')
    const day = await look(page)
    t.eq([dayMs - M, day.writes, fileIds(day), await ids()], [DAY_MS, 4, KEPT, KEPT], '7.7 the save 24 hours after the last maintenance purges it')
    t.eq(maintenance(day), [['delete:c_arch_old', 'purge:c_tomb_old'], ['purge:c_tomb_late']], '7.7 that was the second maintenance of the session')

    // and once more, 24 hours after the second one
    const mergedAgain = await lateTombstone('c_tomb_later', 7, 'a6')
    const M2 = M + DAY_MS
    await jump(page, M2 + DAY_MS - 1 - (await look(page)).now)
    await saveOne('a millisecond before 48 hours')
    const almost2 = await look(page)
    await advance(page, 1)
    await saveOne('48 hours later')
    const day2 = await look(page)
    t.eq([mergedAgain, fileIds(almost2).includes('c_tomb_later (deleted)'), maintenance(almost2).length], [true, true, 2], '7.7 at most once every 24 hours: a later old tombstone waits for the next round')
    t.eq([fileIds(day2), maintenance(day2).length, settled(day2)], [KEPT, 3, ['linked', false, false, null]], '7.7 and is purged by the first save 24 hours after the second maintenance')
    t.eq([day2.overlaps, page.errors], [[], []], 'no overlapping disk operations and no console errors across two days of maintenance')
  }
} catch (err) {
  t.ok(false, 'the pace test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
