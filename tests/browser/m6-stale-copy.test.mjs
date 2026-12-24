// M6, browser test 9 (spec 16.3): a stale copy, and the reasoning under rule G12 "Why G9 matters".
//
// A file whose header differs from the base's was saved by another Planfile writer (another tab, another device
// through a sync tool, or an older copy put back). It stamped its own changes, so the app runs a plain merge:
// NOTHING missing from that file is treated as deleted (G9). Adopting it as a hand edit instead would delete
// every card the tab has made since.
//
//   1. the file is replaced by an earlier saved copy: no card is deleted, the tab saves everything back
//   2. the file is replaced by a NEWER copy from "another device" while the tab has unsaved work: the tab takes
//      those changes in as one external change, loses nothing of its own, and both files converge
//   3. the earlier copy is put back again while the tab has unsaved local changes
//   4. an editor saves a second time from a buffer that is older than the app's last save
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { contentKey, extractDataText, locateDataBlock, parseDataText } from '../../src/core/format.js'
import { normaliseData } from '../../src/core/normalise.js'

const t = suite('m6-stale-copy')
const html = distText()
const FILE = 'planfile.html'

const dataOf = (fileText) => parseDataText(extractDataText(fileText))
const recOf = (data, id) => data.records.find((r) => r.id === id)
const headerLine = (fileText) => extractDataText(fileText).split('\n')[0]
/** F13: stands for the content of a file, bookkeeping left out. */
const contentOf = (fileText) => contentKey(normaliseData(dataOf(fileText)).data)
const clientOf = (stamp) => (typeof stamp === 'string' && stamp.length === 15 ? stamp.slice(11) : null)
/** The client id of a field's own stamp (its fu entry), or null when the record or the entry is missing. */
const by = (rec, field) => clientOf(rec && rec.fu && rec.fu[field])
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
/** The changes of one change event as { id: [kind, fields] } ({} when there was no such event). */
const byId = (event) => Object.fromEntries(((event && event.changes) || []).map(([id, kind, fields]) => [id, [kind, fields]]))
/** What became of each record of a look(), by name: live, deleted (a tombstone) or missing. */
const fate = (seen, names) => names.map((n) => (seen.recs[n] === null ? 'missing' : seen.live[n] ? 'live' : seen.recs[n].deleted === true ? 'deleted' : 'hidden'))

// ---- page side, installed before the app as window.__h ----

function pageHelpers() {
  const h = (window.__h = { heard: [], conflicts: [] })
  h.hook = () => {
    const p = window.planfile
    p.on('change', (e) => h.heard.push({ origin: e.origin, changes: e.changes.map((c) => [c.id, c.kind, c.fields.slice()]) }))
    p.on('conflict', (e) => h.conflicts.push(JSON.parse(JSON.stringify(e))))
  }
  /** W6: run `fn` while holding the engine's lock, so neither a poll nor a save runs in the middle of it. */
  h.held = (fn) => navigator.locks.request('planfile:' + window.planfile.store.docId, fn)
  /** Resolves once the file's rev is above `rev` (the app has written since) and the tab is saved and clean. */
  h.writtenAfter = async (name, rev, timeoutMs = 5000) => {
    const t0 = Date.now()
    await window.__t.until(async () => window.__t.dataOf(await window.__t.read(name)).rev > rev, timeoutMs, 'the app saves the file back')
    const ms = Date.now() - t0
    await window.__t.saved()
    return ms
  }
  /** What the engine and the file say right now. `ids`: { name: record id } of the records to return. */
  h.look = async (name, ids) => {
    const p = window.planfile
    const recs = {}
    const live = {}
    for (const key of Object.keys(ids || {})) {
      recs[key] = p.store.get(ids[key], { deleted: true }) || null
      live[key] = p.store.get(ids[key]) !== undefined
    }
    const stat = await window.__t.stat(name)
    const cards = p.store.list('card')
    return {
      status: p.file.status,
      text: await window.__t.read(name),
      lastModified: stat.lastModified,
      memory: p.core.serializeData(p.store.data()),
      memoryRev: p.store.data().rev,
      content: p.store.contentKey(),
      recs,
      live,
      liveCards: cards.length,
      nums: cards.map((c) => c.num).sort((x, y) => x - y),
      cardSeq: p.store.get('ws').cardSeq,
      heard: h.heard.slice(),
      conflicts: h.conflicts.slice(),
      journal: JSON.parse(JSON.stringify(p.journal)),
    }
  }
}

const b = await launch()
try {
  const ctxA = await b.newContext()
  const page = await openApp(ctxA, '/planfile.html', { init: pageHelpers })

  // ---- a linked, saved workspace. Its file text is kept: this is the OLD copy ----
  const made = await page.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    await window.__t.link(name)
    const ids = p.store.tx('fill', (tx) => {
      tx.update('ws', { name: 'Stale copy' })
      const board = tx.create('board', { name: 'Board' })
      const todo = tx.create('list', { board, name: 'To do' })
      const done = tx.create('list', { board, name: 'Done' })
      const o1 = tx.create('card', { list: todo, title: 'Old one' })
      const o2 = tx.create('card', { list: todo, title: 'Old two' })
      const o3 = tx.create('card', { list: todo, title: 'Old three' })
      const o4 = tx.create('card', { list: todo, title: 'Old four' })
      return { board, todo, done, o1, o2, o3, o4 }
    })
    await window.__t.saved()
    window.__h.hook()
    return { ids, client: p.store.data().savedBy, old: await window.__t.read(name) }
  }, { html, name: FILE })
  const OLD = made.old
  const A = made.client
  let ids = { ...made.ids }
  const look = (target = page) => target.evaluate(({ name, ids }) => window.__h.look(name, ids), { name: FILE, ids })
  const oldData = dataOf(OLD)
  t.eq([oldData.rev, oldData.records.filter((r) => r.type === 'card').length, oldData.savedBy], [1, 4, A], 'setup: the OLD copy is a saved file: rev 1, four cards')

  // ---- newer work: five cards, a list renamed, an old card deleted; saved ----
  const newer = await page.evaluate(async ({ ids }) => {
    const p = window.planfile
    const out = {}
    p.store.tx('five', (tx) => {
      for (let i = 1; i <= 5; i++) out['n' + i] = tx.create('card', { list: ids.todo, title: 'New ' + i })
    })
    p.store.tx('rename', (tx) => tx.update(ids.todo, { name: 'Doing' }))
    p.store.tx('drop', (tx) => tx.remove(ids.o2))
    await window.__t.saved()
    return out
  }, { ids })
  ids = { ...ids, ...newer }
  const NEW5 = ['n1', 'n2', 'n3', 'n4', 'n5']
  const s0 = await look()
  const d0 = dataOf(s0.text)
  t.ok(d0.rev > oldData.rev && NEW5.every((n) => recOf(d0, ids[n])) && recOf(d0, ids.o2).deleted === true && recOf(d0, ids.todo).name === 'Doing', 'setup: the newer work is saved: five more cards, the list renamed, one old card deleted', 'rev ' + d0.rev)
  t.ok(headerLine(OLD) !== headerLine(s0.text) && oldData.rev < d0.rev && oldData.hlc < d0.hlc && oldData.docId === d0.docId, 'G9 (setup) the OLD copy\'s header differs from the base\'s: rev, hlc and savedAt are older; the docId is the same')
  t.ok(NEW5.every((n) => recOf(oldData, ids[n]) === undefined) && recOf(oldData, ids.o2).deleted === undefined && recOf(oldData, ids.todo).name === 'To do', 'G9 (setup) the OLD copy has none of the five cards, still has the deleted card alive and the old list name')

  // ================================================================================================
  // 1. The file is replaced from outside by the OLD copy
  // ================================================================================================
  const first = await page.evaluate(async ({ name, text, rev }) => {
    const from = window.__h.heard.length
    await window.__t.write(name, text)
    const ms = await window.__h.writtenAfter(name, rev)
    return { ms, heard: window.__h.heard.slice(from) }
  }, { name: FILE, text: OLD, rev: d0.rev })
  const s1 = await look()
  const d1 = dataOf(s1.text)
  t.ok(first.ms <= 3000, 'W1 the stale copy is noticed and answered within about 2 seconds', 'after ' + first.ms + ' ms')
  t.eq(fate(s1, NEW5), ['live', 'live', 'live', 'live', 'live'], 'G9 stale copy: NO card is deleted in the store, all five new cards are still live')
  t.eq([s1.recs.todo.name, fate(s1, ['o2']), fate(s1, ['o1', 'o3', 'o4']), s1.liveCards], ['Doing', ['deleted'], ['live', 'live', 'live'], 8], 'G9 the rename survives, the deleted card stays deleted, the other old cards are untouched')
  t.eq(first.heard.flatMap((e) => e.changes), [], 'G9 the stale copy changed no record in the store: memory already held everything it has')
  t.eq(d1.rev, d0.rev + 1, 'F13 G9 the app saved everything back: rev is one more than the larger of memory (' + d0.rev + ') and disk (' + oldData.rev + ')')
  t.ok(NEW5.every((n, i) => recOf(d1, ids[n]) && recOf(d1, ids[n]).title === 'New ' + (i + 1) && recOf(d1, ids[n]).deleted === undefined), 'G9 the file again contains all five new cards, alive')
  t.eq([recOf(d1, ids.todo).name, recOf(d1, ids.o2).deleted, d1.savedBy], ['Doing', true, A], 'G9 and the rename and the deletion, saved by this tab')
  t.eq([extractDataText(s1.text) === s1.memory, contentOf(s1.text) === contentOf(s0.text)], [true, true], 'G9 S5 the file holds exactly what memory holds, which is the content from before the stale copy arrived')
  t.eq(d1.records.map((r) => r.c + JSON.stringify(r.fu || {})), d0.records.map((r) => r.c + JSON.stringify(r.fu || {})), 'G9 no stamp was added: a copy saved by a Planfile is merged, not adopted (no 0ext stamp, no fresh deletion)')
  t.eq([s1.journal, s1.conflicts], [[], []], 'G12 no journal entry claims a conflict: there was none')
  await page.evaluate(() => window.__t.sleep(2500))
  const q1 = await look()
  t.ok(q1.text === s1.text && q1.lastModified === s1.lastModified && q1.heard.length === s1.heard.length, 'S7 after saving back the tab is quiet: 2.5 seconds without a write or a change event')
  t.eq(settled(q1.status), ['linked', false, false, null], 'the tab is linked and clean')

  // ================================================================================================
  // 2. The reverse: a NEWER copy made by another device. A second context is that device: it boots from the
  // published file, links its own origin-private file, changes things (its own client id) and saves. Its file
  // text is then written over the first tab's file, as a sync tool would, while the first tab has unsaved work.
  // ================================================================================================
  const published = await publish(page, b.server)
  const pageB = await openApp(await b.newContext(), '/planfile.html', { init: pageHelpers })
  const deviceB = await pageB.evaluate(async ({ name, text, ids }) => {
    const p = window.planfile
    const before = p.file.status.state
    await window.__t.seed(name, text)
    await window.__t.link(name)
    window.__h.hook()
    const out = {}
    p.store.tx('device B', (tx) => {
      for (let i = 1; i <= 3; i++) out['b' + i] = tx.create('card', { list: ids.done, title: 'From B ' + i })
      tx.update(ids.o1, { title: 'Old one (device B)' })
      tx.remove(ids.n5) // a deletion made by a Planfile writer is stamped, so it does travel
    })
    await window.__t.saved()
    return { before, made: out, client: p.store.data().savedBy, text: await window.__t.read(name) }
  }, { name: FILE, text: published, ids })
  const B = deviceB.client
  ids = { ...ids, ...deviceB.made }
  const dB = dataOf(deviceB.text)
  t.eq([deviceB.before, B !== A, B.length, dB.rev, dB.savedBy, dB.docId], ['unlinked', true, 4, d1.rev + 1, B, d1.docId], 'setup: the other device has another client id; its save is rev ' + (d1.rev + 1) + ' of the same workspace')
  t.ok(headerLine(deviceB.text) !== headerLine(s1.text) && dB.rev > d1.rev, 'G9 (setup) the newer copy\'s header differs from the first tab\'s base')

  const second = await page.evaluate(async ({ name, text, ids }) => {
    const p = window.planfile
    const from = window.__h.heard.length
    let a1 = null
    // the first tab's unsaved work, and before its save fires the sync tool replaces the file
    await window.__h.held(async () => {
      p.store.tx('unsaved in A', (tx) => {
        a1 = tx.create('card', { list: ids.todo, title: 'A unsaved card' })
        tx.update(ids.n2, { title: 'New 2 (A, unsaved)' })
        tx.update(ids.o1, { desc: 'Described in A' }) // another field of the card device B retitled
      })
      await window.__t.write(name, text)
    })
    const dirty = p.file.status.dirty
    await window.__t.until(() => window.__h.heard.slice(from).some((e) => e.origin === 'external'), 5000, 'the newer copy is taken in')
    await window.__t.saved()
    return { a1, dirty, heard: window.__h.heard.slice(from) }
  }, { name: FILE, text: deviceB.text, ids })
  ids = { ...ids, a1: second.a1 }
  const s2 = await look()
  const d2 = dataOf(s2.text)
  const external = second.heard.filter((e) => e.origin === 'external')
  t.eq([second.dirty, second.heard[0].origin, external.length], [true, 'local', 1], 'G9 W5 the first tab had unsaved work; the newer copy arrives as ONE change with origin external')
  t.eq(byId(external[0]), {
    [ids.b1]: ['create', ['list', 'num', 'pos', 'title']],
    [ids.b2]: ['create', ['list', 'num', 'pos', 'title']],
    [ids.b3]: ['create', ['list', 'num', 'pos', 'title']],
    [ids.o1]: ['update', ['title']],
    [ids.n5]: ['delete', ['deleted']],
    ws: ['update', ['cardSeq']],
  }, 'G9 W5 that change is exactly what the other device did: three cards, a title, a deletion (and the card counter)')
  t.eq([fate(s2, ['b1', 'b2', 'b3']), s2.recs.o1.title, fate(s2, ['n5'])], [['live', 'live', 'live'], 'Old one (device B)', ['deleted']], 'G9 G4 the first tab picked up the other device\'s cards, its edit and its (stamped) deletion')
  t.eq([fate(s2, ['a1']), s2.recs.a1.title, s2.recs.n2.title, s2.recs.o1.desc], [['live'], 'A unsaved card', 'New 2 (A, unsaved)', 'Described in A'], 'G9 G2 the first tab lost nothing of its own unsaved work, not even on the card the other device edited')
  t.eq([fate(s2, ['n1', 'n2', 'n3', 'n4']), s2.recs.todo.name, fate(s2, ['o2']), s2.liveCards], [['live', 'live', 'live', 'live'], 'Doing', ['deleted'], 11], 'G9 and nothing it had saved before: 11 live cards')
  t.eq([new Set(s2.nums).size, s2.nums.length, s2.cardSeq >= Math.max(...s2.nums)], [11, 11, true], 'R14 W5 both devices handed out the same card number; after the merge every live card has its own', JSON.stringify(s2.nums))
  t.eq(d2.rev, dB.rev + 1, 'F13 the merged result is saved as rev = the larger (the other device\'s ' + dB.rev + ') + 1')
  t.eq([extractDataText(s2.text) === s2.memory, d2.savedBy, clientOf(recOf(d2, ids.b1).c), clientOf(recOf(d2, ids.a1).c), by(recOf(d2, ids.n5), 'deleted')], [true, A, B, A, B], 'G9 the saved file holds both devices\' work, each record stamped by the device that made it')
  t.eq(d2.records.concat(dB.records).flatMap((r) => [r.c, ...Object.values(r.fu || {})]).filter((s) => clientOf(s) === '0ext'), [], 'G9 nothing was adopted: no 0ext stamp anywhere')
  t.eq([s2.journal, s2.conflicts], [[], []], 'G12 nothing the first tab held was discarded: the journal is empty')

  // ---- the sync tool carries the first tab's file back to the other device: both converge ----
  const back = await pageB.evaluate(async ({ name, text, a1 }) => {
    const p = window.planfile
    const from = window.__h.heard.length
    await window.__t.write(name, text)
    await window.__t.until(() => p.store.get(a1) !== undefined, 5000, 'the other device takes the first tab\'s work in')
    await window.__t.saved()
    await window.__t.sleep(1500) // a poll goes by: would it write again?
    return { heard: window.__h.heard.slice(from).map((e) => e.origin) }
  }, { name: FILE, text: s2.text, a1: ids.a1 })
  const sB = await look(pageB)
  const sA = await look()
  t.eq(back.heard, ['external'], 'W5 the other device takes the first tab\'s unsaved-then-saved work in as one external change')
  t.eq([sB.content === sA.content, contentOf(sB.text) === contentOf(sA.text), contentOf(sA.text) === contentOf(s2.text)], [true, true, true], 'G7 G9 both tabs and both files converge to equal content')
  t.eq([sB.recs.a1.title, sB.recs.n2.title, sB.recs.o1.desc, sB.recs.o1.title, fate(sB, ['n5', 'b1']), sB.liveCards], ['A unsaved card', 'New 2 (A, unsaved)', 'Described in A', 'Old one (device B)', ['deleted', 'live'], 11], 'G9 the other device holds the same eleven live cards with both sides\' edits')
  t.eq([dataOf(sB.text).rev, sB.text === s2.text, settled(sB.status), sB.journal], [d2.rev, true, ['linked', false, false, null], []], 'F13 S7 a tab whose merge leaves it with exactly what the file holds does not write again; no conflict there either')

  // ================================================================================================
  // 3. The OLD copy is put back once more, now while the tab has unsaved local changes
  // ================================================================================================
  const third = await page.evaluate(async ({ name, text, ids, rev }) => {
    const p = window.planfile
    const from = window.__h.heard.length
    let u1 = null
    await window.__h.held(async () => {
      p.store.tx('unsaved', (tx) => {
        u1 = tx.create('card', { list: ids.todo, title: 'Unsaved when the old copy came back' })
        tx.update(ids.n1, { title: 'New 1 (edited, unsaved)' })
        tx.remove(ids.o3) // the OLD copy still has this card alive
      })
      await window.__t.write(name, text)
    })
    const dirty = p.file.status.dirty
    await window.__h.writtenAfter(name, rev)
    return { u1, dirty, heard: window.__h.heard.slice(from) }
  }, { name: FILE, text: OLD, ids, rev: d2.rev })
  ids = { ...ids, u1: third.u1 }
  const s3 = await look()
  const d3 = dataOf(s3.text)
  t.eq([third.dirty, third.heard.map((e) => e.origin), third.heard.slice(1).flatMap((e) => e.changes)], [true, ['local'], []], 'G9 the OLD copy over unsaved local changes: the only change the store saw is the local one')
  t.eq([fate(s3, ['u1']), s3.recs.n1.title, fate(s3, ['o3'])], [['live'], 'New 1 (edited, unsaved)', ['deleted']], 'G9 the unsaved local changes survive: the new card, the edit, and the deletion of a card the OLD copy still has')
  t.eq([fate(s3, ['n1', 'n2', 'n3', 'n4', 'n5']), fate(s3, ['b1', 'b2', 'b3', 'a1']), fate(s3, ['o1', 'o2', 'o4'])], [['live', 'live', 'live', 'live', 'deleted'], ['live', 'live', 'live', 'live'], ['live', 'deleted', 'live']], 'G9 no card is deleted that was not deleted before, and no deleted card comes back')
  t.eq([s3.recs.todo.name, s3.recs.o1.title, s3.recs.o1.desc, s3.recs.n2.title, s3.liveCards], ['Doing', 'Old one (device B)', 'Described in A', 'New 2 (A, unsaved)', 11], 'G9 every edit made since the OLD copy is still there')
  t.eq(d3.rev, d2.rev + 1, 'F13 saved back as rev = the larger (memory\'s ' + d2.rev + ', the OLD copy has ' + oldData.rev + ') + 1')
  t.eq([extractDataText(s3.text) === s3.memory, recOf(d3, ids.u1).title, recOf(d3, ids.n1).title, recOf(d3, ids.o3).deleted, by(recOf(d3, ids.o3), 'deleted')], [true, 'Unsaved when the old copy came back', 'New 1 (edited, unsaved)', true, A], 'G9 the file again contains all of it, the unsaved changes included')
  t.ok(['n1', 'n2', 'n3', 'n4', 'b1', 'b2', 'b3', 'a1', 'u1', 'o1', 'o4'].every((n) => recOf(d3, ids[n]) && recOf(d3, ids[n]).deleted === undefined), 'G9 all eleven live cards are in the file, alive')
  t.eq([s3.journal, s3.conflicts], [[], []], 'G12 the newer local values won everywhere: no journal entry')

  // ================================================================================================
  // 4. An editor saves again from a buffer that is older than the app's last save: the OLD copy with a line
  // removed and a record added by hand. Its header is not the base's, so this is NOT adopted (G9): the removed
  // line deletes nothing (spec 19, "Hand deletions"). A record only the file has is taken as it is (G1).
  // ================================================================================================
  const lines = extractDataText(OLD).split('\n')
  const cut = lines.findIndex((l) => l.startsWith('{"id":"' + ids.o4 + '"'))
  const last = lines.indexOf('],', cut)
  t.ok(cut > 0 && last > cut, 'the OLD copy has a line for the card to remove')
  lines.splice(last, 0, '{"id":"c_stale","type":"card","list":"' + ids.done + '","title":"Written into the old copy"}')
  lines[last - 1] = lines[last - 1].replace(/,?$/, ',')
  lines.splice(cut, 1)
  const { start, end } = locateDataBlock(OLD)
  const staleHand = OLD.slice(0, start) + '\n' + lines.join('\n') + '\n' + OLD.slice(end)
  t.ok(headerLine(staleHand) === headerLine(OLD) && recOf(dataOf(staleHand), ids.o4) === undefined && recOf(dataOf(staleHand), 'c_stale').c === undefined, 'setup: the hand-edited old copy keeps the OLD header, lacks one old card and holds one hand-written record')
  ids = { ...ids, stale: 'c_stale' }
  const fourth = await page.evaluate(async ({ name, text, rev }) => {
    const from = window.__h.heard.length
    await window.__t.write(name, text)
    await window.__h.writtenAfter(name, rev)
    return { heard: window.__h.heard.slice(from) }
  }, { name: FILE, text: staleHand, rev: d3.rev })
  const s4 = await look()
  const d4 = dataOf(s4.text)
  t.eq([fate(s4, ['o4']), s4.recs.o4.fu], [['live'], undefined], 'G9 a line removed in a stale copy deletes nothing: the card is alive and unstamped')
  t.eq([fourth.heard.map((e) => e.origin), byId(fourth.heard[0])], [['external'], { c_stale: ['create', ['list', 'pos', 'title']] }], 'G1 W5 the record written into the stale copy arrives, as one external change; nothing else changes')
  t.eq([fate(s4, ['stale']), clientOf(s4.recs.stale.c), s4.liveCards], [['live'], '0ext', 12], 'R10 the hand-written record got a c with client 0ext; twelve live cards now')
  t.eq([d4.rev, extractDataText(s4.text) === s4.memory, recOf(d4, ids.o4).deleted, recOf(d4, 'c_stale').title], [d3.rev + 1, true, undefined, 'Written into the old copy'], 'F13 G9 saved back with everything: rev + 1, the card alive, the new record in')
  t.eq(fate(s4, ['n1', 'n2', 'n3', 'n4', 'n5', 'b1', 'b2', 'b3', 'a1', 'u1', 'o1', 'o2', 'o3']), ['live', 'live', 'live', 'live', 'deleted', 'live', 'live', 'live', 'live', 'live', 'live', 'deleted', 'deleted'], 'G9 every other card is as it was')
  t.eq([s4.journal, s4.conflicts], [[], []], 'G12 the journal is still empty: none of this was a conflict')

  await page.evaluate(() => window.__t.sleep(2500))
  const q4 = await look()
  t.ok(q4.text === s4.text && q4.lastModified === s4.lastModified, 'S7 the tab is quiet at the end: 2.5 seconds without a write')
  t.eq([settled(q4.status), page.errors, pageB.errors], [['linked', false, false, null], [], []], 'linked, clean, and no console errors on either device')
} catch (err) {
  t.ok(false, 'the stale-copy test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
