// M6, browser test 8 (spec 16.3): both changed. The tab holds an unsaved local change when a hand edit of the
// same file lands (headers identical, so it is adopted: G9, G10).
//
//   (a) local title, hand due date, same card: both survive, in the store and in the saved file
//   (b) the same field on both sides: the hand edit wins (G11), the journal records the local value (G12) and a
//       `conflict` event fires; also when the hand edit clears the field
//   (S2) the same two cases with polling out of the way: the save path itself notices the changed file
//       immediately before its write, merges, and only then writes
//   (c) the journal keeps the last 200 entries
//   (d) local change + hand DELETION of the record: the record ends up deleted, the local change stays in the
//       tombstone, and the journal says that the card went away under an unsaved edit
//   (e) local deletion + hand edit of the record: the record stays deleted (G4), nothing is journalled
//
// "Before the save fires" is made certain, not likely: the local change and the outside write happen while the
// test holds the lock the engine takes around every read-merge-write (W6), so no poll and no save can run in
// between. The proof that it worked is in the file: `rev` goes up by exactly one per scenario.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText } from '../lib/browser.mjs'
import { extractDataText, locateDataBlock, parseDataText } from '../../src/core/format.js'

const t = suite('m6-both-changed')
const html = distText()
const FILE = 'planfile.html'
const BULK = 110 // cards in the journal-cap scenario: two lost fields each

// ---- Node side: what the text editor does to the file ----

/** The file text with another data block body. Nothing else is touched. */
function withDataText(fileText, dataText) {
  const { start, end } = locateDataBlock(fileText)
  return fileText.slice(0, start) + '\n' + dataText + '\n' + fileText.slice(end)
}

/**
 * A hand edit of a canonical data text, line by line. `change`: [id, find, replace] applied to that record's
 * line. `remove`: ids whose line is deleted. The header line and every stamp stay as they are.
 */
function handEdit(dataText, { change = [], remove = [] }) {
  const lines = dataText.split('\n')
  const from = lines.indexOf('"records":[') + 1
  const to = lines.indexOf('],', from)
  let records = lines.slice(from, to).map((l) => (l.endsWith(',') ? l.slice(0, -1) : l))
  const at = new Map(records.map((l, i) => [JSON.parse(l).id, i]))
  for (const [id, find, replace] of change) {
    const i = at.get(id)
    if (i === undefined || !records[i].includes(find)) throw new Error('nothing to edit in ' + id + ': ' + find)
    records[i] = records[i].replace(find, replace)
  }
  for (const id of remove) {
    if (!at.has(id)) throw new Error('no line for ' + id)
    records[at.get(id)] = null
  }
  records = records.filter((l) => l !== null)
  return lines.slice(0, from).concat(records.map((l, i) => (i < records.length - 1 ? l + ',' : l)), lines.slice(to)).join('\n')
}
/** The file as a person edits it: the same header, the same stamps, some lines changed. */
const edited = (fileText, edit) => withDataText(fileText, handEdit(extractDataText(fileText), edit))

const dataOf = (fileText) => parseDataText(extractDataText(fileText))
const recOf = (data, id) => data.records.find((r) => r.id === id)
const clientOf = (stamp) => (typeof stamp === 'string' && stamp.length === 15 ? stamp.slice(11) : null)
/** The client id of a field's own stamp (its fu entry), or null when the record or the entry is missing. */
const by = (rec, field) => clientOf(rec && rec.fu && rec.fu[field])
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
/** The changes of one change event as { id: [kind, fields] } ({} when there was no such event). */
const byId = (event) => Object.fromEntries(((event && event.changes) || []).map(([id, kind, fields]) => [id, [kind, fields]]))
const isIso = (at) => typeof at === 'string' && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at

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
  /**
   * One "both changed" round: the local change, then the outside write, as one step (see `held`). The engine
   * answers with a write of its own (the merged result); wait for that write, whatever it holds, and for the tab
   * to be saved and clean. `local(tx)` runs in a transaction. Returns what was heard meanwhile.
   */
  h.both = async (name, text, local) => {
    const p = window.planfile
    const rev = window.__t.dataOf(await window.__t.read(name)).rev
    const from = { heard: h.heard.length, conflicts: h.conflicts.length }
    await h.held(async () => {
      p.store.tx('local', local)
      await window.__t.write(name, text)
    })
    const dirty = p.file.status.dirty
    await window.__t.until(async () => window.__t.dataOf(await window.__t.read(name)).rev > rev, 5000, 'the app writes the file after the hand edit')
    await window.__t.saved()
    return { dirty, heard: h.heard.slice(from.heard), conflicts: h.conflicts.slice(from.conflicts) }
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
    return {
      status: p.file.status,
      text: await window.__t.read(name),
      memory: p.core.serializeData(p.store.data()),
      recs,
      live,
      journal: JSON.parse(JSON.stringify(p.journal)),
      journalIsArray: Array.isArray(p.journal),
    }
  }
}

const b = await launch()
try {
  const page = await openApp(await b.newContext(), '/planfile.html', { init: pageHelpers })

  const made = await page.evaluate(async ({ html, name, bulk }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    await window.__t.link(name)
    const ids = p.store.tx('fill', (tx) => {
      tx.update('ws', { name: 'Both changed' })
      const board = tx.create('board', { name: 'Board' })
      const todo = tx.create('list', { board, name: 'To do' })
      const many = tx.create('list', { board, name: 'Many' })
      const out = { board, todo, many }
      const titles = ['Fix login', 'Write docs', 'Ship it', 'Plan sprint', 'Call Ann', 'Buy cake', 'Book room', 'Send notes']
      titles.forEach((title, i) => (out['c' + (i + 1)] = tx.create('card', i === 2 ? { list: todo, title, due: '2027-02-15' } : { list: todo, title })))
      out.bulk = []
      for (let i = 0; i < bulk; i++) out.bulk.push(tx.create('card', { list: many, title: 'Bulk ' + i }))
      return out
    })
    await window.__t.saved()
    window.__h.hook()
    return { ids, client: p.store.data().savedBy }
  }, { html, name: FILE, bulk: BULK })
  const { bulk, ...ids } = made.ids
  const ME = made.client
  const look = () => page.evaluate(({ name, ids }) => window.__h.look(name, ids), { name: FILE, ids })
  /** The file as it is now, hand-edited. */
  const handText = async (edit) => edited(await page.evaluate((name) => window.__t.read(name), FILE), edit)

  let prev = await look()
  let rev = dataOf(prev.text).rev
  t.eq([settled(prev.status), prev.journal, prev.journalIsArray, ME.length], [['linked', false, false, null], [], true, 4], 'setup: linked and saved; planfile.journal is an empty list')

  // ================================================================================================
  // (a) local title, hand due date
  // ================================================================================================
  let text = await handText({ change: [[ids.c1, '"type":"card",', '"type":"card","due":"2027-03-03",']] })
  const a = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.update(id, { title: 'Local title' })), { name: FILE, text, id: ids.c1 })
  let now = await look()
  let data = dataOf(now.text)
  t.eq(a.dirty, true, '(a) the local change was still unsaved when the hand edit landed')
  t.eq([now.recs.c1.title, now.recs.c1.due], ['Local title', '2027-03-03'], 'G10 G11 (a) local title and hand due date on one card: both survive in the store')
  t.eq([a.heard.map((e) => e.origin), byId(a.heard[1])], [['local', 'external'], { [ids.c1]: ['update', ['due']] }], 'W5 (a) the hand edit is ONE external change, of the due date only')
  t.eq([recOf(data, ids.c1).title, recOf(data, ids.c1).due], ['Local title', '2027-03-03'], 'G10 G11 (a) both survive in the saved file')
  t.eq([by(recOf(data, ids.c1), 'title'), by(recOf(data, ids.c1), 'due')], [ME, '0ext'], 'G10 (a) the title is stamped by this tab, the due date by the adoption (0ext)')
  t.eq(data.rev, rev + 1, 'F13 (a) one write: the hand edit was on disk before the save of the local change fired')
  t.eq([now.journal, a.conflicts], [[], []], 'G12 (a) different fields: nothing was discarded, the journal stays empty and no conflict event fires')
  rev = data.rev

  // ================================================================================================
  // (b) the same field on both sides
  // ================================================================================================
  const before = Date.now()
  text = await handText({ change: [[ids.c2, '"title":"Write docs"', '"title":"Hand wins"']] })
  const bb = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.update(id, { title: 'Local loses' })), { name: FILE, text, id: ids.c2 })
  now = await look()
  data = dataOf(now.text)
  t.eq(now.recs.c2.title, 'Hand wins', 'G11 (b) the same field changed on both sides: the hand edit wins in the store')
  t.eq([recOf(data, ids.c2).title, by(recOf(data, ids.c2), 'title'), now.text.includes('Local loses')], ['Hand wins', '0ext', false], 'G11 (b) and in the saved file, stamped 0ext; the local value is not written')
  t.eq([bb.heard.map((e) => e.origin), byId(bb.heard[1])], [['local', 'external'], { [ids.c2]: ['update', ['title']] }], 'W5 (b) one external change of that one field')
  t.eq(now.journal.length, 1, 'G12 (b) planfile.journal gained one entry')
  const entry = now.journal[0] || {}
  t.eq(Object.keys(entry).sort(), ['at', 'discarded', 'field', 'id', 'kept', 'source'], 'G12 (b) the entry is { at, id, field, kept, discarded, source }')
  t.eq([entry.id, entry.field, entry.kept, entry.discarded], [ids.c2, 'title', 'Hand wins', 'Local loses'], 'G12 (b) discarded is the local value, kept is the hand value')
  t.ok(isIso(entry.at) && Date.parse(entry.at) >= before - 1000 && Date.parse(entry.at) <= Date.now() + 1000, 'G12 (b) at is the time of the merge', String(entry.at))
  t.eq(entry.source, 'disk', 'G12 (b) source says where the kept value came from: the file on disk')
  t.eq(bb.conflicts, [entry], 'G12 (b) one conflict event fired, carrying that entry')
  t.eq(data.rev, rev + 1, 'F13 (b) one write')
  rev = data.rev

  // ---- the hand edit CLEARS a field the tab changed ----
  text = await handText({ change: [[ids.c3, '"due":"2027-02-15",', '']] })
  const cleared = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.update(id, { due: '2027-05-05' })), { name: FILE, text, id: ids.c3 })
  now = await look()
  data = dataOf(now.text)
  t.eq([now.recs.c3.due, Object.hasOwn(recOf(data, ids.c3), 'due'), by(recOf(data, ids.c3), 'due')], [undefined, false, '0ext'], 'G10 G11 (b) a field removed by hand beats the unsaved local value: cleared in the store and in the file')
  t.eq(cleared.conflicts.map((e) => [e.id, e.field, e.kept, e.discarded, e.source]), [[ids.c3, 'due', null, '2027-05-05', 'disk']], 'G12 (b) the journal records the local value that the clear discarded')
  t.eq([now.journal.length, dataOf(now.text).rev], [2, rev + 1], 'G12 F13 (b) the journal has two entries now; one write')
  rev = data.rev

  // ---- an edit typed AFTER the adoption is newer again ----
  const later = await page.evaluate(async ({ id }) => {
    const p = window.planfile
    const n = window.__h.conflicts.length
    p.store.tx('retype', (tx) => tx.update(id, { title: 'Typed after the hand edit' }))
    await window.__t.saved()
    return { conflicts: window.__h.conflicts.length - n, title: p.store.get(id).title }
  }, { id: ids.c2 })
  now = await look()
  data = dataOf(now.text)
  t.eq([later.title, recOf(data, ids.c2).title, by(recOf(data, ids.c2), 'title'), later.conflicts], ['Typed after the hand edit', 'Typed after the hand edit', ME, 0], 'G11 a local edit made after the adoption has the newer stamp: it is saved, nothing is journalled')
  rev = data.rev

  // ================================================================================================
  // (S2) The save path notices the changed file itself. Polling is taken out of the way (the engine polls only
  // while the page is visible, W1), so the merge below can only come from the check before the write.
  // ================================================================================================
  text = await handText({
    change: [
      [ids.c4, '"type":"card",', '"type":"card","due":"2027-09-09",'], // another field than the tab changes
      [ids.c5, '"title":"Call Ann"', '"title":"Call Ann (hand)"'], // the same field as the tab changes
    ],
  })
  const s2 = await page.evaluate(async ({ name, text, ids }) => {
    const p = window.planfile
    const h = window.__h
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      await window.__t.sleep(1200) // a poll that was already under way has finished
      const from = { heard: h.heard.length, conflicts: h.conflicts.length }
      await window.__t.write(name, text) // the outside write: on disk, and nobody looks
      await window.__t.sleep(1500)
      const unseen = { heard: h.heard.length - from.heard, due: p.store.get(ids.c4).due || null, title: p.store.get(ids.c5).title, dirty: p.file.status.dirty }
      p.store.tx('local', (tx) => {
        tx.update(ids.c4, { title: 'Plan sprint (local)' })
        tx.update(ids.c5, { title: 'Call Ann (local)' })
      })
      const answer = await p.file.saveNow() // S2: getFile() first; the stamp differs; merge; then write
      return {
        unseen,
        answer,
        heard: h.heard.slice(from.heard),
        conflicts: h.conflicts.slice(from.conflicts),
        c4: p.store.get(ids.c4),
        c5: p.store.get(ids.c5),
        text: await window.__t.read(name),
      }
    } finally {
      delete document.visibilityState
    }
  }, { name: FILE, text, ids })
  data = dataOf(s2.text)
  t.eq(s2.unseen, { heard: 0, due: null, title: 'Call Ann', dirty: false }, 'S2 (setup) with polling out of the way the outside write sits on disk unnoticed')
  t.eq([s2.answer.state, s2.answer.dirty, s2.answer.error], ['linked', false, null], 'S2 saveNow() right after an outside write resolves saved and clean')
  t.eq([s2.heard.map((e) => e.origin), byId(s2.heard[1])], [['local', 'external'], { [ids.c4]: ['update', ['due']], [ids.c5]: ['update', ['title']] }], 'S2 W5 the save path noticed the changed stamp and merged the file before writing: one external change inside saveNow()')
  t.eq([s2.c4.title, s2.c4.due, s2.c5.title], ['Plan sprint (local)', '2027-09-09', 'Call Ann (hand)'], 'S2 G11 nothing was overwritten: local title and hand due date both survive, and the hand edit wins the shared field')
  t.eq([recOf(data, ids.c4).title, recOf(data, ids.c4).due, recOf(data, ids.c5).title, by(recOf(data, ids.c5), 'title')], ['Plan sprint (local)', '2027-09-09', 'Call Ann (hand)', '0ext'], 'S2 the file written by that save holds the merged result, not the tab\'s view alone')
  t.eq(data.rev, rev + 1, 'S2 F13 the merge and the local change went out in one write')
  t.eq(s2.conflicts.map((e) => [e.id, e.field, e.kept, e.discarded, e.source]), [[ids.c5, 'title', 'Call Ann (hand)', 'Call Ann (local)', 'disk']], 'S2 G12 the conflict found by the pre-write check is journalled like any other')
  rev = data.rev
  // polling is back: a plain hand edit is noticed again
  text = await handText({ change: [[ids.c4, '"due":"2027-09-09"', '"due":"2027-09-10"']] })
  const back = await page.evaluate(async ({ name, text, id }) => {
    await window.__t.write(name, text)
    await window.__t.until(() => window.planfile.store.get(id).due === '2027-09-10', 4000, 'polling is back')
    await window.__t.saved()
    return document.visibilityState
  }, { name: FILE, text, id: ids.c4 })
  now = await look()
  t.eq([back, now.recs.c4.due, dataOf(now.text).rev, now.journal.length], ['visible', '2027-09-10', rev + 1, 3], 'W1 with the page visible again polling picks up the next hand edit')
  rev = dataOf(now.text).rev

  // ================================================================================================
  // (c) the journal keeps the last 200 entries
  // ================================================================================================
  const change = []
  bulk.forEach((id, i) => {
    change.push([id, '"type":"card",', '"type":"card","due":"2027-07-07",'])
    change.push([id, '"title":"Bulk ' + i + '"', '"title":"Hand ' + i + '"'])
  })
  text = await handText({ change })
  const flood = await page.evaluate(async ({ name, text, bulk }) => {
    const out = await window.__h.both(name, text, (tx) => bulk.forEach((id, i) => tx.update(id, { title: 'Local ' + i, due: '2027-06-01' })))
    const p = window.planfile
    out.cards = bulk.map((id) => [p.store.get(id).title, p.store.get(id).due])
    out.all = window.__h.conflicts.slice()
    return out
  }, { name: FILE, text, bulk })
  now = await look()
  data = dataOf(now.text)
  t.eq([flood.heard.map((e) => e.origin), Object.keys(byId(flood.heard[1])).length], [['local', 'external'], BULK], '(c) ' + BULK + ' cards changed in two fields on both sides: one local change, one external change')
  t.eq(flood.conflicts.length, 2 * BULK, 'G12 (c) every lost field fired a conflict event: ' + 2 * BULK + ' of them')
  t.ok(flood.conflicts.every((e) => e.source === 'disk' && ((e.field === 'title' && /^Hand \d+$/.test(e.kept) && /^Local \d+$/.test(e.discarded)) || (e.field === 'due' && e.kept === '2027-07-07' && e.discarded === '2027-06-01'))), 'G12 (c) each names the hand value as kept and the local value as discarded')
  t.eq(new Set(flood.conflicts.map((e) => e.id + ' ' + e.field)).size, 2 * BULK, 'G12 (c) one entry per record and field')
  t.eq(now.journal.length, 200, 'G12 (c) the journal is capped at 200 entries')
  t.eq(now.journal, flood.all.slice(-200), 'G12 (c) they are the LAST 200: the oldest entries were dropped, the order is kept')
  t.eq(flood.cards, bulk.map((id, i) => ['Hand ' + i, '2027-07-07']), 'G11 (c) every one of the ' + 2 * BULK + ' hand values won in the store')
  t.ok(bulk.every((id, i) => recOf(data, id).title === 'Hand ' + i && recOf(data, id).due === '2027-07-07' && by(recOf(data, id), 'title') === '0ext' && by(recOf(data, id), 'due') === '0ext'), 'G10 G11 (c) and in the saved file, stamped 0ext')
  t.eq(data.rev, rev + 1, 'F13 (c) one write')
  rev = data.rev

  // ---- a few more lost fields, in another hand edit: still 200, the newest at the end ----
  text = await handText({ change: [[ids.c7, '"title":"Book room"', '"title":"Book room (hand)"'], [ids.c8, '"title":"Send notes"', '"title":"Send notes (hand)"']] })
  const more = await page.evaluate(({ name, text, ids }) => window.__h.both(name, text, (tx) => {
    tx.update(ids.c7, { title: 'Book room (local)' })
    tx.update(ids.c8, { title: 'Send notes (local)' })
  }), { name: FILE, text, ids })
  const afterMore = await look()
  t.eq([afterMore.journal.length, afterMore.journal.slice(-2), afterMore.journal[0]], [200, more.conflicts, now.journal[2]], 'G12 (c) two more lost fields in a later hand edit: still 200 entries, the two new ones last, the two oldest gone')
  // (entries come in record order, and these two ids differ only in their random part: compare them sorted)
  t.eq(more.conflicts.map((e) => [e.kept, e.discarded, e.id, e.field]).sort(), [['Book room (hand)', 'Book room (local)', ids.c7, 'title'], ['Send notes (hand)', 'Send notes (local)', ids.c8, 'title']], 'G12 (c) and they say what was kept and what was discarded')
  rev = dataOf(afterMore.text).rev

  // ================================================================================================
  // (d) local change + hand DELETION of the same record
  // The hand edit removed the record's line; adopting it stamps `deleted` with a fresh 0ext stamp (G10), newer
  // than anything in memory, so the record ends up deleted. The unsaved local title is not discarded field by
  // field: it stays in the tombstone, and restoring the card brings it back. But the card the user was editing
  // is gone from view, and the merge did discard a value that was in memory: `deleted: false` lost to `true`
  // (G12 "whenever a merge discards a value that was in memory"; W5 "the conflict journal records what lost").
  // So the journal must say that the card went away under an unsaved edit: one entry for `deleted`, kept true,
  // discarded false, and nothing about the title, which was not discarded.
  // ================================================================================================
  text = await handText({ remove: [ids.c6] })
  const d = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.update(id, { title: 'Edited here, deleted there' })), { name: FILE, text, id: ids.c6 })
  now = await look()
  data = dataOf(now.text)
  t.eq([now.live.c6, now.recs.c6 && now.recs.c6.deleted, by(now.recs.c6, 'deleted')], [false, true, '0ext'], 'G10 G11 (d) a local change and a hand deletion of the same record: the record ends up deleted, the hand edit being newer')
  t.eq([d.heard.map((e) => e.origin), byId(d.heard[1])], [['local', 'external'], { [ids.c6]: ['delete', ['deleted']] }], 'W5 (d) the deletion is one external change of kind delete')
  t.eq([now.recs.c6.title, by(now.recs.c6, 'title')], ['Edited here, deleted there', ME], 'G4 (d) the unsaved local title is kept in the tombstone, so restoring the card brings the work back')
  t.eq([recOf(data, ids.c6).deleted, by(recOf(data, ids.c6), 'deleted'), recOf(data, ids.c6).title, data.rev], [true, '0ext', 'Edited here, deleted there', rev + 1], 'G10 F13 (d) the saved file holds the tombstone with the local title; one write')
  t.ok(d.conflicts.every((e) => e.field !== 'title') && now.journal.every((e) => !(e.id === ids.c6 && e.field === 'title')), 'G12 (d) the journal does not claim that the local title was discarded: it was not')
  t.eq([d.conflicts.map((e) => [e.id, e.field, e.kept, e.discarded, e.source]), now.journal.filter((e) => e.id === ids.c6).map((e) => e.field)], [[[ids.c6, 'deleted', true, false, 'disk']], ['deleted']], 'G12 (d) the journal records that the card was deleted under an unsaved local edit: one conflict event and one entry, for `deleted`')
  rev = data.rev
  const restored = await page.evaluate(async ({ id }) => {
    const p = window.planfile
    p.store.tx('restore', (tx) => tx.restore(id))
    await window.__t.saved()
    return p.store.get(id) || null
  }, { id: ids.c6 })
  now = await look()
  t.eq([restored && restored.title, recOf(dataOf(now.text), ids.c6).title, recOf(dataOf(now.text), ids.c6).deleted], ['Edited here, deleted there', 'Edited here, deleted there', undefined], '(d) nothing was lost for good: restoring the card brings it back with the local title, in the store and in the file')
  rev = dataOf(now.text).rev

  // ---- a hand deletion of a card the tab did NOT change is no conflict ----
  text = await handText({ remove: [ids.c8] })
  const plain = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.update(id, { title: 'Unrelated local edit' })), { name: FILE, text, id: ids.c7 })
  now = await look()
  t.eq([now.live.c8, now.recs.c7.title, plain.conflicts, dataOf(now.text).rev], [false, 'Unrelated local edit', [], rev + 1], 'G12 (d) a hand deletion of a card without unsaved edits is not journalled; the unrelated local edit survives')
  rev = dataOf(now.text).rev

  // ================================================================================================
  // (e) local deletion + hand edit of that record's title, the file still holding the record
  // What must happen: the headers are identical, so the hand edit is adopted (G9). The title differs from the
  // base while its stamp does not, so it gets a fresh 0ext stamp; the record is still on disk, so adoption says
  // nothing about `deleted` (G10). In the merge the title is the hand edit's (its stamp is the newest, G11) and
  // `deleted` is the tab's: only the tab speaks about that field (G2). Deletion is a field like any other, and a
  // later edit to another field does not bring a deleted record back (G4). So the record stays deleted, the
  // tombstone carries the hand-written title, and the tombstone is what gets saved. No value that was in memory
  // was discarded (the tab never changed the title), so the journal gains nothing (G12). Neither side's work is
  // gone for good: undoing the local deletion brings the card back with the title written by hand.
  // ================================================================================================
  const journalBefore = now.journal
  text = await handText({ change: [[ids.c1, '"title":"Local title"', '"title":"Retitled by hand"']] })
  const e = await page.evaluate(({ name, text, id }) => window.__h.both(name, text, (tx) => tx.remove(id)), { name: FILE, text, id: ids.c1 })
  now = await look()
  data = dataOf(now.text)
  t.eq([now.live.c1, now.recs.c1 && now.recs.c1.deleted, by(now.recs.c1, 'deleted')], [false, true, ME], 'G4 (e) a local deletion and a hand edit of the record\'s title: the record stays deleted, by the tab\'s own stamp')
  t.eq([now.recs.c1.title, by(now.recs.c1, 'title')], ['Retitled by hand', '0ext'], 'G10 G11 (e) the tombstone carries the title written by hand, stamped 0ext')
  t.eq([e.heard.map((x) => x.origin), byId(e.heard[1])], [['local', 'external'], { [ids.c1]: ['update', ['title']] }], 'G4 W5 (e) the hand edit arrives as an update of the title, not as a restore')
  t.eq([recOf(data, ids.c1).deleted, by(recOf(data, ids.c1), 'deleted'), recOf(data, ids.c1).title, by(recOf(data, ids.c1), 'title'), data.rev], [true, ME, 'Retitled by hand', '0ext', rev + 1], 'G4 F13 (e) the file is saved with the record deleted and the hand title inside the tombstone; one write')
  t.eq([e.conflicts, now.journal], [[], journalBefore], 'G12 (e) no value that was in memory was discarded: the journal gains nothing')
  const undone = await page.evaluate(async ({ id }) => {
    const p = window.planfile
    const result = p.store.undo()
    await window.__t.saved()
    return { result, card: p.store.get(id) || null }
  }, { id: ids.c1 })
  now = await look()
  t.eq([undone.result, undone.card && undone.card.title, recOf(dataOf(now.text), ids.c1).deleted], [{ applied: 1, skipped: 0 }, 'Retitled by hand', undefined], 'T6 (e) undoing the local deletion brings the card back with the hand-written title: neither side\'s work is gone')

  t.eq(settled(now.status), ['linked', false, false, null], 'the tab is linked and clean at the end')
  t.eq(extractDataText(now.text), now.memory, 'S5 file and memory agree at the end')
  t.eq(page.errors, [], 'no console errors')
} catch (err) {
  t.ok(false, 'the both-changed test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
