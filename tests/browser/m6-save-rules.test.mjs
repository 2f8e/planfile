// M6: what one save does (spec 10.4 rules S1 to S5, S7, S9, S10; rule F13). The pace of saving (S6), the retries
// after a failure (S8) and the timing of maintenance are in m6-save-pace.test.mjs.
//
// Everything but S10 runs on a clock that stands still (tests/lib/save-probe.mjs): a save happens when the test
// moves the clock or calls saveNow(), never by itself. A fake handle with a probe around it records every disk
// operation, so the rules are read off that record:
//   S1  no disk operation ever starts while another is in flight; the app never takes its own write for an
//       outside change. Run twice: as the browser is, where the Web Lock of rule W6 covers every save and poll as
//       well, and with navigator.locks removed, where the one promise chain is all that keeps them apart
//   S2  every write is preceded by a getFile() that is compared; an outside change found there is merged first
//   S3  a text that would not give its data text back is not written: E_SERIALIZE, the file untouched, the draft
//       kept. Forced from outside, without a test seam: see the S3 block
//   S4  createWritable(), one write() of a Blob, close(); abort() on any failure; never keepExistingData
//   S5  after close() the engine looks at the file again and remembers what it saw
//   S7  equal content is never written; a real save raises rev by one and sets savedAt, savedBy and hlc (F13)
//   S9  leaving the page flushes the save
//   S10 a save serialises through the line cache: one changed card costs one record's serialisation
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { bigWorkspace } from '../lib/fixtures.mjs'
import { installProbe, pausedContext, begin, look, idle, advance, afterPoll } from '../lib/save-probe.mjs'
import { DAY_MS, isStamp, makeStamp, stampClient } from '../../src/core/clock.js'
import { extractDataText, extractParts, parseDataText, renderFile, serializeData, spliceFile } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'

const t = suite('m6-save-rules')
const html = distText()
const T0 = Date.parse('2026-12-24T10:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()
const CLEAN = ['linked', false, false, null]

const settled = (s) => [s.status.state, s.status.dirty, s.status.saving, s.status.error && s.status.error.code]
const cardOf = (s, id) => s.data.records.find((r) => r.id === id)
/** The names of the disk operations from number `from` on. */
const names = (s, from = 0) => s.ops.slice(from).map((o) => o.op)
const origins = (s, from = 0) => s.changes.slice(from).map((c) => c.origin)
const fileText = (page) => page.evaluate(() => window.fake.text)
/** The highest stamp among the records of a file's data. */
const highest = (data) => data.records.reduce((top, r) => [r.c, ...Object.values(r.fu || {})].reduce((a, x) => (x > a ? x : a), top), '')

/** One local change to the card. Returns the page's time. */
const edit = (page, patch) =>
  page.evaluate((patch) => {
    window.planfile.store.tx('edit', (tx) => tx.update(window.cardId, patch))
    return Date.now()
  }, patch)

/**
 * `rounds` rounds of everything at once. In each: a change, two saveNow() calls and a poll (a window focus, W1) are
 * fired together; once the write is under way, another change, two more saveNow() calls and another poll. With
 * `outside`, another writer saves a label into the file at the start of every round. That makes two writes a
 * round. The probe spends a real task inside every disk operation, so that the operations of two tasks would
 * interleave if anything let them. The clock is not needed and does not move.
 */
const burst = (page, rounds, outside) =>
  page.evaluate(async ({ rounds, outside }) => {
    const p = window.planfile
    const probe = window.probe
    const creates = () => probe.ops.reduce((n, o) => n + (o.op === 'createWritable' ? 1 : 0), 0)
    const until = async (fn) => {
      for (let i = 0; !fn(); i++) {
        if (i > 20000) throw new Error('burst: the write never started')
        await window.__hop()
      }
    }
    const stamp = Date.now().toString(36).padStart(9, '0') + '00othr'
    probe.slow = 1
    for (let round = 0; round < rounds; round++) {
      await window.__idle()
      const seen = creates()
      if (outside) {
        window.__outside(window.fake, (data) => {
          data.records.push({ id: 't_outside_' + round, type: 'label', name: 'outside ' + round, c: stamp })
        })
      }
      p.store.tx('burst', (tx) => tx.update(window.cardId, { title: 'burst ' + round }))
      const pending = [p.file.saveNow(), p.file.saveNow()]
      window.dispatchEvent(new Event('focus'))
      await until(() => creates() > seen)
      p.store.tx('burst', (tx) => tx.update(window.cardId, { desc: 'during write ' + round }))
      pending.push(p.file.saveNow(), p.file.saveNow())
      window.dispatchEvent(new Event('focus'))
      await Promise.all(pending)
    }
    await window.__idle()
    probe.slow = 0
  }, { rounds, outside })

const b = await launch()
try {
  const page = await openApp(await pausedContext(b, T0), '/planfile.html', { init: installProbe })
  await begin(page, 'planfile.html', html)
  const made = await page.evaluate(() => {
    const p = window.planfile
    p.store.tx('setup', (tx) => {
      // purgeDays 0: a tombstone is purged by the next store.maintain(), which the S7 block uses
      tx.update('ws', { name: 'Save rules', settings: { purgeDays: 0 } })
      const board = tx.create('board', { name: 'Board' })
      window.listId = tx.create('list', { board, name: 'List' })
      window.cardId = tx.create('card', { list: window.listId, title: 'first' })
    })
    return { at: Date.now(), cardId: window.cardId }
  })
  await advance(page, 400)
  const s0 = await look(page)
  const client = stampClient(cardOf(s0, made.cardId).c) // R3: the client part of a stamp this tab issued
  t.eq([s0.writes, s0.data.rev, settled(s0)], [1, 1, CLEAN], 'the first save: one write, rev 1, linked and clean')

  // ================= S7 and F13: no change, no write; what a real save writes into the header =================
  {
    const saves = []
    for (let i = 0; i < 3; i++) {
      const at = await edit(page, { title: 'save ' + i })
      await advance(page, 400)
      saves.push({ at, s: await look(page) })
    }
    t.eq(saves.map((x) => [x.s.data.rev, x.s.writes]), [[2, 2], [3, 3], [4, 4]], 'F13 each real save raises rev by exactly 1, with one write')
    t.eq(saves.map((x) => x.s.data.savedAt), saves.map((x) => iso(x.at + 400)), 'F13 a save sets savedAt to the time of the write')
    t.ok(/^[1-9a-z][0-9a-z]{3}$/.test(client) && saves.every((x) => x.s.data.savedBy === client), 'F13 a save sets savedBy to the tab\'s 4-character client id', JSON.stringify([client, saves.map((x) => x.s.data.savedBy)]))
    t.ok(saves.every((x) => isStamp(x.s.data.hlc) && x.s.data.hlc >= highest(x.s.data)), 'F13 a save sets hlc, and it is not below any stamp in the file', JSON.stringify(saves.map((x) => [x.s.data.hlc, highest(x.s.data)])))
    t.eq(saves.map((x) => x.s.memory), saves.map((x) => ({ rev: x.s.data.rev, savedAt: x.s.data.savedAt, savedBy: x.s.data.savedBy, hlc: x.s.data.hlc })), 'S5 after a save the bookkeeping in memory is the file\'s')
    const base = saves[2].s
    const baseText = await fileText(page)

    // saveNow() with nothing changed
    const answers = await page.evaluate(async () => {
      const out = []
      for (let i = 0; i < 3; i++) out.push((await window.planfile.file.saveNow()).state)
      return out
    })
    const afterNow = await look(page)
    t.eq([answers, afterNow.calls.createWritable - base.calls.createWritable, afterNow.data.rev, afterNow.memory.rev], [['linked', 'linked', 'linked'], 0, 4, 4], 'S7 saveNow() with nothing changed: zero writes, rev unchanged')

    // a transaction that changes nothing
    const noop = await page.evaluate(() => {
      const p = window.planfile
      const version = p.store.version
      const title = p.store.get(window.cardId).title
      p.store.tx('nothing', (tx) => tx.update(window.cardId, { title }))
      return { sameVersion: p.store.version === version, dirty: p.file.status.dirty }
    })
    await advance(page, 3000, 500)
    const afterNoop = await look(page)
    t.eq([noop, afterNoop.calls.createWritable - base.calls.createWritable, afterNoop.data.rev], [{ sameVersion: true, dirty: false }, 0, 4], 'S7, T2 a transaction that changes nothing: not dirty, and nothing is written in the next 3 seconds')

    // the content comes back to what is saved: a label is made, deleted and purged again
    const there = await page.evaluate(() => {
      const p = window.planfile
      const key = p.store.contentKey()
      let label
      p.store.tx('add', (tx) => {
        label = tx.create('label', { name: 'short-lived' })
      })
      p.store.tx('drop', (tx) => tx.remove(label))
      return { key, dirty: p.file.status.dirty, differs: p.store.contentKey() !== key }
    })
    await page.clock.runFor(1)
    const back = await page.evaluate((key) => {
      const p = window.planfile
      const purged = p.store.maintain()
      return { purged, same: p.store.contentKey() === key, dirty: p.file.status.dirty }
    }, there.key)
    await advance(page, 399)
    const notYet = await look(page)
    await advance(page, 2)
    const compared = await look(page)
    t.eq([there.dirty, there.differs, back], [true, true, { purged: 1, same: true, dirty: true }], 'S7 a change and its exact reversal: the content is the saved content again; dirty stays true until the engine has compared')
    t.eq([notYet.status.dirty, compared.status.dirty, compared.calls.createWritable - base.calls.createWritable, compared.data.rev, (await fileText(page)) === baseText], [true, false, 0, 4, true], 'S7 content equal to the saved content: nothing is written, and dirty turns false once the engine has compared')

    // change + undo is NOT that case: undo is a new transaction (T6) with a new stamp (T2), and stamps are content (F13)
    const undone = await page.evaluate(() => {
      const p = window.planfile
      const before = p.store.get(window.cardId)
      p.store.tx('retitle', (tx) => tx.update(window.cardId, { title: 'changed and undone' }))
      const result = p.store.undo()
      const after = p.store.get(window.cardId)
      return { result, titles: [before.title, after.title], newer: after.fu.title > before.fu.title, dirty: p.file.status.dirty }
    })
    await advance(page, 400)
    const afterUndo = await look(page)
    t.eq(undone, { result: { applied: 1, skipped: 0 }, titles: ['save 2', 'save 2'], newer: true, dirty: true }, 'T6 change + undo: the value is back, but under a newer stamp, so the content differs from the saved content')
    t.eq([afterUndo.writes - base.writes, afterUndo.data.rev, cardOf(afterUndo, made.cardId).title, cardOf(afterUndo, made.cardId).fu.title > cardOf(base, made.cardId).fu.title, settled(afterUndo)], [1, 5, 'save 2', true, CLEAN], 'F13 so change + undo costs exactly one write (the newer stamp must reach the file), and then the workspace is clean')

    // the file already holds the content in memory: another writer saved the very same change
    await edit(page, { title: 'saved by someone else as well' })
    const equal = await page.evaluate(() => {
      const p = window.planfile
      const mine = JSON.parse(p.core.serializeData(p.store.data()))
      window.__outside(window.fake, (data) => {
        data.records = mine.records
      })
      return { dirty: p.file.status.dirty, externals: window.heard.changes.filter((c) => c.origin === 'external').length }
    })
    await advance(page, 400)
    const afterEqual = await look(page)
    t.eq([equal.dirty, afterEqual.calls.createWritable - afterUndo.calls.createWritable, settled(afterEqual), afterEqual.data.rev, afterEqual.memory.rev, cardOf(afterEqual, made.cardId).title], [true, 0, CLEAN, 6, 6, 'saved by someone else as well'], 'S7, W5 the file already holds exactly the content in memory: the save finds that out and writes nothing')
    t.eq(origins(afterEqual).filter((o) => o === 'external').length - equal.externals, 0, 'W5 a file whose content is memory\'s changes nothing in the store')
  }

  // ================= S2: check first =================
  {
    await advance(page, 3000, 250) // past the two polls that follow a write (S5)
    const before = await look(page)
    const current = await fileText(page)
    const theirs = parseDataText(extractDataText(current))
    const stamp = makeStamp(before.now, 0, 'othr')
    theirs.records = theirs.records.map((r) => (r.id === made.cardId ? canonRecord({ ...r, due: '2027-02-03', fu: { ...r.fu, due: stamp } }) : r))
    theirs.rev += 1
    theirs.savedAt = iso(before.now)
    theirs.savedBy = 'othr'
    theirs.hlc = stamp > theirs.hlc ? stamp : theirs.hlc
    const answer = await page.evaluate(async (outside) => {
      const p = window.planfile
      window.fake.text = outside // another writer saves a due date
      p.store.tx('local', (tx) => tx.update(window.cardId, { title: 'changed here' })) // a title is changed here
      return p.file.saveNow() // and the save starts right away
    }, fileWith(current, serializeData(theirs)))
    const after = await look(page)
    const card = cardOf(after, made.cardId)
    t.eq(names(after, before.ops.length), ['getFile', 'text', 'getFile', 'createWritable', 'write', 'close', 'getFile', 'text'], 'S2 the save looks first: getFile() finds the outside change, the text is read and merged, getFile() again, and only then createWritable()')
    t.eq([card.due, card.title, after.writes - before.writes], ['2027-02-03', 'changed here', 1], 'S2 the one text that is written holds BOTH the outside change and the local one')
    t.eq(after.changes.slice(before.changes.length).map((c) => [c.origin, c.kinds]), [['local', ['update:' + made.cardId]], ['external', ['update:' + made.cardId]]], 'S2 the outside change was merged into the store (origin external) before anything was written')
    t.eq([after.data.rev, theirs.rev, after.data.savedBy, answer.state, answer.dirty, after.journal], [theirs.rev + 1, before.data.rev + 1, client, 'linked', false, 0], 'F13 the merged save is rev + 1 of the outside writer\'s; nothing was lost, nothing journalled')

    // F13 with the disk ahead of memory: another writer saves the same content again, forty revs on. Only the
    // bookkeeping moved, so the file becomes the new base and memory is left alone (W3).
    await page.evaluate(() => {
      window.__outside(window.fake, (data) => {
        data.rev += 40
      })
    })
    await advance(page, 1000, 250)
    const rebased = await look(page)
    await edit(page, { title: 'after the file ran ahead' })
    await advance(page, 400)
    const ahead = await look(page)
    t.eq([rebased.data.rev - after.data.rev, rebased.memory.rev - after.memory.rev, rebased.writes - after.writes, origins(rebased, after.changes.length), settled(rebased)], [41, 0, 0, [], CLEAN], 'W3 the same content saved by another writer with a higher rev: a new base, memory untouched, nothing written')
    t.eq([ahead.data.rev - rebased.data.rev, ahead.memory.rev - rebased.data.rev, ahead.writes - rebased.writes], [1, 1, 1], 'F13 a save sets rev to one more than the larger of the rev in memory and on disk: here the disk\'s')
  }

  // ================= S5: after close(), look again =================
  {
    await afterPoll(page) // the next poll is a second away: the save below has the file to itself
    const before = await look(page)
    await edit(page, { title: 'for rule S5' })
    await advance(page, 400)
    const saved = await look(page)
    await advance(page, 6000, 250)
    const later = await look(page)
    const polls = names(later, saved.ops.length)
    t.eq(names(saved, before.ops.length).slice(-4), ['write', 'close', 'getFile', 'text'], 'S5 after close() the engine calls getFile() again, and reads the text back (DECISIONS 17)')
    t.eq(polls.slice(0, 4), ['getFile', 'text', 'getFile', 'text'], 'S5 (as amended) the two polls after a write compare the text even though the stamp is unchanged')
    t.ok(polls.length >= 7 && polls.slice(4).every((op) => op === 'getFile'), 'S5 after those two, a poll reads only the stamp: the engine holds the stamp its own write left on the file', JSON.stringify(polls))
    t.eq([later.writes - saved.writes, origins(later, saved.changes.length), later.journal, settled(later)], [0, [], 0, CLEAN], 'S5 no external change, no merge and no extra write follow a save')
  }

  // ================= S4: atomic write =================
  {
    const before = await look(page)
    const run = (fail, title) =>
      page.evaluate(async ({ fail, title }) => {
        const p = window.planfile
        const keep = window.fake.text
        const from = window.probe.ops.length
        window.fake.fail = fail
        if (title) p.store.tx('edit', (tx) => tx.update(window.cardId, { title }))
        const status = await p.file.saveNow()
        window.fake.fail = null
        return { status, untouched: window.fake.text === keep, ops: window.probe.ops.slice(from).map((o) => o.op + (o.ok ? '' : ' ✗ ' + o.error)) }
      }, { fail, title })
    const failedWrite = await run('write', 'written in the end')
    const failedClose = await run('close', null)
    const mended = await run(null, null)
    const after = await look(page)
    t.eq(failedWrite.ops, ['getFile', 'createWritable', 'write ✗ QuotaExceededError', 'abort'], 'S4 write() fails: abort() is called, and close() is not')
    t.eq([failedWrite.untouched, failedWrite.status.state, failedWrite.status.error.code, failedWrite.status.dirty], [true, 'error', 'QuotaExceededError', true], 'S4 a failed write() leaves the old file intact; saveNow() resolves with state error (DECISIONS 24)')
    t.eq(failedClose.ops, ['getFile', 'createWritable', 'write', 'close ✗ NoModificationAllowedError', 'abort'], 'S4 close() fails: abort() is called')
    t.eq([failedClose.untouched, failedClose.status.state, failedClose.status.error.code], [true, 'error', 'NoModificationAllowedError'], 'S4 a failed close() leaves the old file intact')
    t.eq(mended.ops, ['getFile', 'createWritable', 'write', 'close', 'getFile', 'text'], 'S4 a save is createWritable(), one write(), close()')
    t.eq([after.writes - before.writes, cardOf(after, made.cardId).title, settled(after), after.drafts], [1, 'written in the end', CLEAN, []], 'S8, K2 the next save succeeds: linked, clean, the draft gone')
  }

  // ================= S1: one queue =================
  {
    // 20 saves under a burst: see burst() above. Here the browser has Web Locks, so every save and poll also takes
    // the lock of rule W6; the same burst runs without them further down, where the queue is all there is.
    const before = await look(page)
    await burst(page, 10, false)
    const after = await look(page)
    const card = cardOf(after, made.cardId)
    t.eq([after.writes - before.writes, after.data.rev - before.data.rev], [20, 20], 'S1 twenty saves under a burst of changes, saveNow() calls and polls: twenty writes, rev + 20')
    t.eq(after.overlaps, [], 'S1 no disk operation ever started while another was in flight')
    t.eq([origins(after, before.changes.length).filter((o) => o !== 'local'), after.journal, after.changes.length - before.changes.length], [[], 0, 20], 'S1 across those 20 saves the app never took its own write for an outside change: no external change, no merge')
    t.eq([card.title, card.desc, settled(after)], ['burst 9', 'during write 9', CLEAN], 'S1 the file ends with the last change, and the workspace is clean')

    // The same with another writer saving into the file at the start of every round.
    await burst(page, 8, true)
    const mixed = await look(page)
    const labels = await page.evaluate(() => window.planfile.store.list('label').map((l) => l.name))
    const wanted = Array.from({ length: 8 }, (_, i) => 'outside ' + i)
    const merges = mixed.changes.slice(after.changes.length).filter((c) => c.origin !== 'local')
    t.eq(mixed.overlaps, [], 'S1 with outside writes mixed in: still no two disk operations at once')
    t.eq(merges.map((c) => [c.origin, c.kinds]), wanted.map((_, i) => ['external', ['create:t_outside_' + i]]), 'S1 every outside write was merged exactly once: no write of the app\'s own was taken for one')
    t.eq([labels, mixed.data.records.filter((r) => r.type === 'label').map((r) => r.name)], [wanted, wanted], 'S2 nothing an outside writer saved was overwritten: all of it is in memory and in the file')
    t.eq([cardOf(mixed, made.cardId).title, cardOf(mixed, made.cardId).desc, mixed.writes - after.writes, settled(mixed), mixed.journal], ['burst 7', 'during write 7', 16, CLEAN, 0], 'S1 and every local change is in the file too, in two writes a round')
  }

  // ================= S9: leaving =================
  {
    const before = await look(page)
    const left = await page.evaluate(() => {
      window.planfile.store.tx('edit', (tx) => tx.update(window.cardId, { title: 'written on pagehide' }))
      window.dispatchEvent(new PageTransitionEvent('pagehide'))
      return Date.now()
    })
    await idle(page) // the clock does not move: the 400 ms of S6 never pass
    const flushed = await look(page)
    const hidden = await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      window.planfile.store.tx('edit', (tx) => tx.update(window.cardId, { title: 'written when hidden' }))
      document.dispatchEvent(new Event('visibilitychange'))
      return Date.now()
    })
    await idle(page)
    const flushedHidden = await look(page)
    await page.evaluate(() => {
      delete document.visibilityState
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await idle(page)
    const write = (s, from) => s.ops.slice(from).filter((o) => o.op === 'createWritable').map((o) => o.start)
    t.eq([write(flushed, before.ops.length), cardOf(flushed, made.cardId).title, settled(flushed)], [[left], 'written on pagehide', CLEAN], 'S9 pagehide while linked and dirty flushes the save: the write starts at once, not 400 ms later')
    t.eq([write(flushedHidden, flushed.ops.length), cardOf(flushedHidden, made.cardId).title, flushedHidden.now - left], [[hidden], 'written when hidden', 0], 'S9 so does the page becoming hidden')
    t.eq(flushedHidden.drafts, [], 'K2 the flushed save removed the draft that leaving wrote')
  }

  // ================= the whole run of this page: S1, S2 and S4 once more, over every operation =================
  {
    const all = await look(page)
    const creates = all.ops.filter((o) => o.op === 'createWritable')
    const lookedFirst = creates.every((c) => {
      let i = c.n - 1
      while (i >= 0 && all.ops[i].op === 'text') i--
      return i >= 0 && all.ops[i].op === 'getFile' && all.ops[i].ok === true
    })
    // what follows each createWritable(): write, close for a save; a failure ends in abort
    const shapes = new Set(creates.map((c) => {
      const out = []
      for (let i = c.n + 1; i < all.ops.length && ['write', 'close', 'abort'].includes(all.ops[i].op); i++) out.push(all.ops[i].op + (all.ops[i].ok ? '' : '!'))
      return out.join(' ')
    }))
    const writes = all.ops.filter((o) => o.op === 'write')
    t.ok(creates.length >= 45 && lookedFirst, 'S2 every createWritable() of the run comes straight after a getFile() (and, at most, the reading of its text)', creates.length + ' writes')
    t.eq(Array.from(shapes).sort(), ['write close', 'write close! abort', 'write! abort'], 'S4 every write of the run is createWritable(), exactly one write(), close(); the two failures ended in abort()')
    t.ok(writes.length === creates.length && writes.every((o) => o.blob === true), 'S4 every write() was given a Blob')
    t.eq([creates.filter((c) => c.options !== null).map((c) => c.options), all.ops.filter((o) => o.error === 'TypeError').length], [[], 0], 'S4 createWritable() was never called with keepExistingData (or any option): the fake threw no TypeError')
    t.eq([all.overlaps, all.writes, creates.length - 2], [[], all.calls.close - 1, all.writes], 'S1 in the whole run no two disk operations overlapped; every write but the two failures was closed once')
    t.eq(page.errors, [], 'no console errors')
  }

  // ================= S1 once more, in a browser without Web Locks: the queue alone =================
  {
    const noLocks = '(' + installProbe.toString() + ')();\ndelete Navigator.prototype.locks;\nif ("locks" in navigator) Object.defineProperty(Navigator.prototype, "locks", { value: undefined, configurable: true })'
    const bare = await openApp(await pausedContext(b, T0), '/planfile.html', { init: noLocks })
    const linked = await begin(bare, 'planfile.html', html)
    const locks = await bare.evaluate(() => {
      const p = window.planfile
      p.store.tx('setup', (tx) => {
        const board = tx.create('board', { name: 'Board' })
        const list = tx.create('list', { board, name: 'List' })
        window.cardId = tx.create('card', { list, title: 'first' })
      })
      return typeof navigator.locks
    })
    await advance(bare, 400)
    const before = await look(bare)
    await burst(bare, 10, false)
    const after = await look(bare)
    await burst(bare, 5, true)
    const mixed = await look(bare)
    t.eq([linked, locks, before.writes, settled(before)], ['linked', 'undefined', 1, CLEAN], 'a page without navigator.locks links and saves')
    t.eq([after.writes - before.writes, after.data.rev - before.data.rev, origins(after, before.changes.length).filter((o) => o !== 'local')], [20, 20, []], 'S1 without Web Locks: twenty saves under the same burst, no write taken for an outside change')
    t.eq([after.overlaps, mixed.overlaps], [[], []], 'S1 without Web Locks: the one promise chain alone keeps every disk operation apart')
    t.eq([mixed.changes.slice(after.changes.length).filter((c) => c.origin !== 'local').map((c) => c.kinds), mixed.writes - after.writes, settled(mixed)], [[0, 1, 2, 3, 4].map((i) => ['create:t_outside_' + i]), 10, CLEAN], 'S1, S2 without Web Locks: every outside write is merged exactly once and nothing is lost')
    t.eq(bare.errors, [], 'no console errors without Web Locks')
  }

  // ================= S3: self-check =================
  // The check cannot fail for an ordinary linked save: a spliced text always gives its data text back (shown below
  // with the core functions). It can fail for the canonical render, which puts the page's own CSS in front of the
  // data block: a file whose CSS spells the data-block marker (F2) boots, because the browser finds the block by
  // its element, but the text rendered from it would be read as having its data block inside the CSS. overwrite()
  // and saveAs() render through planSave(), newWorkspace() through freshWorkspace(): both selfCheck() calls.
  {
    const MARK = ' id="planfile' + '-data"'
    const cssEnd = html.indexOf('</sty' + 'le>')
    const marked = html.slice(0, cssEnd) + '\n/* a note that spells' + MARK + ' */\n' + html.slice(cssEnd)
    const dataText = extractDataText(html)
    const parts = extractParts(marked)
    t.ok(parts !== null && parts.css.includes(MARK) && extractDataText(renderFile({ ...parts, dataText })) !== dataText, 'S3 (core) the canonical render of an app whose CSS spells the marker does not give its data text back: this is what the check exists to catch')
    const awkward = ['plain', '</title>', MARK + '>', '<script' + MARK + '>x</scr' + 'ipt>', '</scr' + 'ipt><title>', 'a\r\nb', ' padded ', '\u2028', '&quot;' + MARK]
    const texts = awkward.map((s) => serializeData({ ...parseDataText(dataText), docId: 'w_s3', records: [canonRecord({ id: 'ws', type: 'workspace', name: s, c: makeStamp(T0, 0, 'seed') })] }))
    t.ok(awkward.every((title) => texts.every((text) => extractDataText(spliceFile(html, text, title)) === text)), 'S3 (core) a spliced file gives its data text back whatever the title and the data hold: an ordinary linked save cannot fail the check')

    b.server.put('/s3.html', marked)
    const page3 = await openApp(await pausedContext(b, T0), '/s3.html', { init: installProbe })
    const booted = await page3.evaluate(() => window.planfile.file.status.state)
    const linked = await begin(page3, 's3.html', html) // the file is a whole one and holds the page's data text
    await page3.evaluate(() => {
      const p = window.planfile
      p.store.tx('setup', (tx) => {
        const board = tx.create('board', { name: 'Board' })
        const list = tx.create('list', { board, name: 'List' })
        window.cardId = tx.create('card', { list, title: 'first' })
      })
    })
    await advance(page3, 400)
    const first = await look(page3)
    t.eq([booted, linked, first.writes, settled(first)], ['unlinked', 'linked', 1, CLEAN], 'a page whose CSS spells the marker boots, links a whole file and saves into it by splicing')

    await edit(page3, { title: 'not yet written' })
    const over = await page3.evaluate(async () => {
      const p = window.planfile
      const keep = window.fake.text
      const calls = window.fake.calls.createWritable
      const status = await p.file.overwrite() // W7: the canonical file
      const drafts = Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:'))
      return {
        status,
        created: window.fake.calls.createWritable - calls,
        untouched: window.fake.text === keep,
        writes: window.fake.writes,
        errors: window.heard.errors.map((e) => [e.code, e.cause, e.isError]),
        drafts: drafts.length,
        draft: drafts.length === 1 && JSON.parse(localStorage.getItem(drafts[0])).text.includes('not yet written'),
      }
    })
    t.eq([over.status.state, over.status.error && over.status.error.code, over.status.dirty, over.status.saving], ['error', 'E_SERIALIZE', true, false], 'S3 a text that fails the self-check is not written: state error with E_SERIALIZE, still dirty')
    t.eq([over.created, over.untouched, over.writes], [0, true, 1], 'S3 the write is aborted before createWritable(): the file is untouched')
    t.eq(over.errors, [['E_SERIALIZE', 'PlanfileError', true]], 'S3 an error event with code E_SERIALIZE carries the cause')
    t.eq([over.drafts, over.draft], [1, true], 'S3 the draft is kept: it holds the change that could not be written')

    const others = await page3.evaluate(async () => {
      const p = window.planfile
      const out = {}
      const copy = window.__t.fake('copy.html', 'untouched')
      out.saveAs = await p.file.saveAs({ handle: copy }).then(() => 'resolved', (err) => err.code)
      out.copy = [copy.calls.createWritable, copy.text]
      const fresh = window.__t.fake('fresh.html', 'untouched')
      out.newWorkspace = await p.file.newWorkspace('Fresh', { handle: fresh }).then(() => 'resolved', (err) => err.code)
      out.fresh = [fresh.calls.createWritable, fresh.text]
      out.still = [p.file.status.state, p.file.status.fileName, p.store.list('card').map((c) => c.title)]
      return out
    })
    t.eq([others.saveAs, others.copy], ['E_SERIALIZE', [0, 'untouched']], 'S3 saveAs() rejects with E_SERIALIZE and never opens the target for writing')
    t.eq([others.newWorkspace, others.fresh, others.still], ['E_SERIALIZE', [0, 'untouched'], ['error', 's3.html', ['not yet written']]], 'S3 newWorkspace() rejects with E_SERIALIZE the same way; this tab keeps its workspace and its file')

    await advance(page3, 400) // the ordinary save of that change falls due
    const healed = await look(page3)
    t.eq([healed.writes, cardOf(healed, await page3.evaluate(() => window.cardId)).title, settled(healed), healed.drafts, healed.errors.length], [2, 'not yet written', CLEAN, [], 1], 'S3, K2 only the text that failed the check was refused: the ordinary save then writes the change and removes the draft')
    t.eq([healed.overlaps, page3.errors], [[], []], 'no console errors on the page whose CSS spells the marker')
  }

  // ================= S10: the line cache =================
  // Real time and a real origin-private file: durations cannot be measured on a clock that stands still.
  {
    const big = bigWorkspace({ boards: 2, lists: 10, cards: 5000, checks: 0, tombstones: 0, desc: { share: 1, min: 500, max: 900 }, now: Date.now() - DAY_MS })
    const bigText = fileWith(html, big)
    b.server.put('/s10.html', bigText)
    const page10 = await openApp(await b.newContext(), '/s10.html')
    const r = await page10.evaluate(async (text) => {
      const p = window.planfile
      await window.__t.seed('s10.html', text)
      const state = (await window.__t.link('s10.html')).state
      const ids = p.store.list('card').map((c) => c.id)
      const others = ['ws'].concat(p.store.list('board').map((x) => x.id), p.store.list('list').map((x) => x.id))
      const out = { state, cards: ids.length, clean: !p.file.status.dirty }
      const copyOf = (data) => ({ ...data, records: data.records.map((rec) => ({ ...rec })) }) // the same content in other objects

      p.store.tx('before', (tx) => tx.update(ids[0], { title: 'changed before the save' }))
      await window.__t.saved()
      const before = ids.map((id) => p.store.get(id))
      const othersBefore = others.map((id) => p.store.get(id))

      // how many records does JSON.stringify see? (it is how a record becomes its line)
      const real = JSON.stringify
      let seen = 0
      JSON.stringify = function (value) {
        if (value !== null && typeof value === 'object' && typeof value.id === 'string' && typeof value.type === 'string') seen++
        return real.apply(this, arguments)
      }
      try {
        p.store.tx('one', (tx) => tx.update(ids[2500], { title: 'the one changed card' }))
        await window.__t.saved()
        out.duringSave = seen
        seen = 0
        const warmText = p.core.serializeData(p.store.data())
        out.warm = seen
        seen = 0
        const coldText = p.core.serializeData(copyOf(p.store.data()))
        out.cold = seen
        out.sameText = warmText === coldText
        out.onDisk = (await window.__t.read('s10.html')).includes('\n' + warmText + '\n')
      } finally {
        JSON.stringify = real
      }
      out.unchangedKept = ids.every((id, i) => i === 2500 || p.store.get(id) === before[i]) && others.every((id, i) => p.store.get(id) === othersBefore[i])
      out.changedIsNew = p.store.get(ids[2500]) !== before[2500] && p.store.get(ids[2500]).title === 'the one changed card'

      // and the time serialising takes, one card changed each round: the best of 25. Both are given their data
      // beforehand, so that only serializeData() is timed: once for records it has never seen, once for the store's.
      const coldMs = []
      const warmMs = []
      const copy = copyOf(p.store.data())
      for (let i = 0; i < 25; i++) {
        let from = performance.now()
        p.core.serializeData(copy)
        coldMs.push(performance.now() - from)
        p.store.tx('round', (tx) => tx.update(ids[100 + i], { title: 'round ' + i }))
        const data = p.store.data()
        from = performance.now()
        p.core.serializeData(data)
        warmMs.push(performance.now() - from)
      }
      out.coldMs = Math.min(...coldMs)
      out.warmMs = Math.min(...warmMs)
      await window.__t.saved()
      out.rev = window.__t.dataOf(await window.__t.read('s10.html')).rev
      return out
    }, bigText)
    t.eq([r.state, r.cards, r.clean], ['linked', 5000, true], 'a 5,000-card workspace boots, links its own file and is clean')
    t.eq([r.duringSave, r.warm], [1, 0], 'S10 one card changed and saved: the engine serialised one record, the changed one; serialising again costs none')
    t.ok(r.cold >= 5000 && r.sameText && r.onDisk, 'S10 the same content in other objects costs every record again and gives the same text: the cache goes by identity, and what it gives is what was written', JSON.stringify([r.cold, r.sameText, r.onDisk]))
    t.ok(r.unchangedKept && r.changedIsNew, 'T3 across the change and the save the 4,999 other cards, the lists, the boards and the workspace record are the same objects; the changed card is a new one')
    // Best of 25 each. Measured here: about 14 ms cold and 2 ms after a change (6 to 7 times faster). What is left
    // is joining 4.8 MB of lines, which no cache saves; the limit is set at 3 times.
    t.ok(r.warmMs * 3 < r.coldMs, 'S10 serialising after a one-card change is several times faster than serialising cold', 'cold ' + r.coldMs.toFixed(2) + ' ms, after one change ' + r.warmMs.toFixed(2) + ' ms')
    console.log('# S10 serialising 5,000 cards: cold ' + r.coldMs.toFixed(2) + ' ms, after one change ' + r.warmMs.toFixed(2) + ' ms')
    t.eq([r.rev, page10.errors], [big.rev + 3, []], 'the 5,000-card file took three saves in all; no console errors')
  }
} catch (err) {
  t.ok(false, 'the save rules test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
