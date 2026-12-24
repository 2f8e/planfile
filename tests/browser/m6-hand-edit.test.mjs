// M6, browser test 7 (spec 16.3): a hand edit.
//
// The file is rewritten from outside the way a person with a text editor does it: the header and every stamp
// are left alone. Identical headers tell the app that this was a hand edit made on top of its base (G9), so it
// adopts it: every difference gets a fresh stamp with client `0ext` (G10), the result is merged into the store
// as ONE change with origin `external` (W5), and the stamps are saved back with exactly one write, after which
// the file is stable (S7). A rewrite that only changes the layout is no change at all (W3).
//
//   1. a hand edit while the tab has nothing unsaved: (a) a value changed, (b) a line removed, (c) a record added
//      without `c` and without `pos`, (d) a field removed, (e) an unknown field added
//   2. the same again with the data block pretty-printed and with \r\n line endings
//   3. a rewrite that changes only the layout: no merge, no save
//   4. a hand edit on top of that hand-made layout
//   5. a hand edit while the tab has unrelated unsaved changes: both sets survive, in one write
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { extractDataText, extractParts, locateDataBlock, parseDataText, spliceFile } from '../../src/core/format.js'

const t = suite('m6-hand-edit')
const html = distText()
const FILE = 'planfile.html'

// ---- Node side: what the text editor does to the file ----

/** The file text with another data block body. Nothing else is touched: not the title, not the app. */
function withDataText(fileText, dataText, eol = '\n') {
  const { start, end } = locateDataBlock(fileText)
  return fileText.slice(0, start) + eol + dataText + eol + fileText.slice(end)
}

/**
 * A hand edit of a canonical data text, line by line. `change`: [id, find, replace] applied to that record's
 * line. `remove`: ids whose line is deleted. `add`: record lines appended to the records. The header line and
 * every stamp stay as they are.
 */
function handEdit(dataText, { change = [], remove = [], add = [] }) {
  const lines = dataText.split('\n')
  const from = lines.indexOf('"records":[') + 1
  const to = lines.indexOf('],', from)
  let records = lines.slice(from, to).map((l) => (l.endsWith(',') ? l.slice(0, -1) : l))
  for (const [id, find, replace] of change) {
    const i = records.findIndex((l) => l.startsWith('{"id":"' + id + '"'))
    if (i < 0 || !records[i].includes(find)) throw new Error('nothing to edit in ' + id + ': ' + find)
    records[i] = records[i].replace(find, replace)
  }
  for (const id of remove) {
    const n = records.length
    records = records.filter((l) => !l.startsWith('{"id":"' + id + '"'))
    if (records.length !== n - 1) throw new Error('no line for ' + id)
  }
  records = records.concat(add)
  return lines.slice(0, from).concat(records.map((l, i) => (i < records.length - 1 ? l + ',' : l)), lines.slice(to)).join('\n')
}

/** The data text as an editor's "format document" leaves it: indented, one key per line. `edit(data)` changes it first. */
function pretty(dataText, edit) {
  const data = JSON.parse(dataText)
  if (edit) edit(data)
  return JSON.stringify(data, null, 2).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}
const crlf = (text) => text.replace(/\n/g, '\r\n')

const dataOf = (fileText) => parseDataText(extractDataText(fileText))
const recOf = (data, id) => data.records.find((r) => r.id === id)
const clientOf = (stamp) => (typeof stamp === 'string' && stamp.length === 15 ? stamp.slice(11) : null)
/** The client id of a field's own stamp (its fu entry), or null when the record or the entry is missing. */
const by = (rec, field) => clientOf(rec && rec.fu && rec.fu[field])
/** Every stamp in a data object. */
function stampsOf(data) {
  const all = []
  for (const r of data.records) {
    all.push(r.c)
    for (const s of Object.values(r.fu || {})) all.push(s)
  }
  return all
}
/** The file text with its data block body and its title blanked: everything a save must leave alone. */
const shellOf = (text) => spliceFile(text, '', 'x')
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
/** The changes of one change event as { id: [kind, fields] } ({} when there was no such event). */
const byId = (event) => Object.fromEntries(((event && event.changes) || []).map(([id, kind, fields]) => [id, [kind, fields]]))

// ---- page side, installed before the app as window.__h ----

function pageHelpers() {
  const h = (window.__h = { heard: [], conflicts: [], statuses: [], appChanged: 0 })
  /** Record every change, conflict, status and app-changed event from now on. */
  h.hook = () => {
    const p = window.planfile
    p.on('change', (e) => h.heard.push({ origin: e.origin, changes: e.changes.map((c) => [c.id, c.kind, c.fields.slice()]) }))
    p.on('conflict', (e) => h.conflicts.push(JSON.parse(JSON.stringify(e))))
    p.on('status', (s) => h.statuses.push([s.state, s.dirty, s.saving]))
    p.on('app-changed', () => h.appChanged++)
  }
  h.reset = () => {
    h.heard.length = 0
    h.statuses.length = 0
  }
  /**
   * Run `fn` while holding the lock the engine takes around every read-merge-write (W6), so that neither a poll
   * nor a save can run in the middle of it. What `fn` does (a local change, then an outside write) is then one
   * step as far as the engine is concerned: the outside write is on disk before the save of the local change fires.
   */
  h.held = (fn) => navigator.locks.request('planfile:' + window.planfile.store.docId, fn)
  /** An outside write, then wait for the engine to take it in. Returns how long that took. */
  h.outside = async (name, text, timeoutMs = 5000) => {
    const before = h.heard.length
    await window.__t.write(name, text)
    const t0 = Date.now()
    await window.__t.until(() => h.heard.slice(before).some((e) => e.origin === 'external'), timeoutMs, 'an external change')
    return Date.now() - t0
  }
  /** What the engine and the file say right now. `ids`: { name: record id } of the records to return. */
  h.look = async (name, ids) => {
    const p = window.planfile
    const store = p.store
    const recs = {}
    for (const key of Object.keys(ids || {})) recs[key] = store.get(ids[key], { deleted: true }) || null
    const live = {}
    for (const key of Object.keys(ids || {})) live[key] = store.get(ids[key]) !== undefined
    const stat = await window.__t.stat(name)
    return {
      status: p.file.status,
      text: await window.__t.read(name),
      lastModified: stat.lastModified,
      size: stat.size,
      memory: p.core.serializeData(store.data()),
      memoryRev: store.data().rev,
      recs,
      live,
      heard: h.heard.slice(),
      statuses: h.statuses.slice(),
      conflicts: h.conflicts.slice(),
      journal: JSON.parse(JSON.stringify(p.journal)),
      appChanged: h.appChanged,
    }
  }
  /** The store's view of some records, without touching the file. */
  h.peek = (ids) => {
    const store = window.planfile.store
    const recs = {}
    const live = {}
    for (const key of Object.keys(ids)) {
      recs[key] = store.get(ids[key], { deleted: true }) || null
      live[key] = store.get(ids[key]) !== undefined
    }
    return { recs, live, heard: h.heard.slice() }
  }
}

const b = await launch()
try {
  const page = await openApp(await b.newContext(), '/planfile.html', { init: pageHelpers })

  // ---- a linked, saved workspace: two boards, three lists, seven cards, a label and a checklist item ----
  const made = await page.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    await window.__t.link(name)
    const ids = p.store.tx('fill', (tx) => {
      tx.update('ws', { name: 'Hand edit' })
      const label = tx.create('label', { name: 'bug', color: 'red' })
      const alpha = tx.create('board', { name: 'Alpha' })
      const beta = tx.create('board', { name: 'Beta' })
      const todo = tx.create('list', { board: alpha, name: 'To do' })
      const done = tx.create('list', { board: alpha, name: 'Done' })
      const backlog = tx.create('list', { board: beta, name: 'Backlog' })
      const c1 = tx.create('card', { list: todo, title: 'Fix login', desc: 'first', due: '2027-01-31', labels: [label] })
      const c2 = tx.create('card', { list: todo, title: 'Write docs' })
      const c3 = tx.create('card', { list: todo, title: 'Ship it', due: '2027-02-15' })
      const c4 = tx.create('card', { list: todo, title: 'Plan sprint' })
      const c5 = tx.create('card', { list: todo, title: 'Call Ann' })
      const c6 = tx.create('card', { list: backlog, title: 'Idea one' })
      const c7 = tx.create('card', { list: backlog, title: 'Idea two' })
      const k1 = tx.create('check', { card: c1, text: 'step one' })
      return { label, alpha, beta, todo, done, backlog, c1, c2, c3, c4, c5, c6, c7, k1 }
    })
    p.store.tx('estimate', (tx) => tx.update(ids.c4, { estimate: 3 })) // a field with a stamp of its own
    await window.__t.saved()
    window.__h.hook()
    return { ids, client: p.store.data().savedBy }
  }, { html, name: FILE })
  const ids = { ...made.ids, hand1: 'c_hand1', hand2: 'c_hand2', hand3: 'c_hand3' }
  const look = () => page.evaluate(({ name, ids }) => window.__h.look(name, ids), { name: FILE, ids })

  const s0 = await look()
  const d0 = dataOf(s0.text)
  t.eq([settled(s0.status), d0.records.filter((r) => r.type === 'card').length, d0.rev > 0], [['linked', false, false, null], 7, true], 'setup: a linked, saved workspace with several boards, lists and cards')

  // ================================================================================================
  // 1. A hand edit while the tab has nothing unsaved
  // ================================================================================================
  const text1 = withDataText(s0.text, handEdit(extractDataText(s0.text), {
    change: [
      [ids.c1, '"title":"Fix login"', '"title":"Fix login page"'], // (a) one field's value changed
      [ids.c3, '"due":"2027-02-15",', ''], // (d) a field removed (it was written when the card was made)
      [ids.c4, '"estimate":3,', ''], // (d) a field removed (it has an fu stamp, which stays in the line)
      [ids.c5, '"type":"card",', '"type":"card","priority":"high",'], // (e) an unknown field added
    ],
    remove: [ids.c2], // (b) one record's line removed
    add: ['{"id":"c_hand1","type":"card","list":"' + ids.todo + '","title":"Added by hand"}'], // (c) no c, no pos
  }))
  const h1 = dataOf(text1)
  t.ok(extractDataText(text1).split('\n')[0] === extractDataText(s0.text).split('\n')[0], 'the hand edit leaves the header line exactly as it was')
  t.ok(recOf(h1, 'c_hand1').c === undefined && recOf(h1, 'c_hand1').pos === undefined && recOf(h1, ids.c2) === undefined && recOf(h1, ids.c1).fu === undefined && stampsOf(h1).every((s) => s === undefined || clientOf(s) !== '0ext'), 'the hand edit carries no stamp for anything it changed')

  const first = await page.evaluate(async ({ name, text, ids }) => {
    window.__h.reset()
    const ms = await window.__h.outside(name, text)
    const seen = window.__h.peek(ids)
    seen.todoOrder = window.planfile.store.list('card', { where: { list: ids.todo } }).map((c) => c.id)
    return { ms, seen }
  }, { name: FILE, text: text1, ids })
  const r1 = first.seen.recs
  t.ok(first.ms <= 2500, 'W1 the outside write is noticed by polling within about 2 seconds', 'after ' + first.ms + ' ms')
  t.eq(r1.c1.title, 'Fix login page', 'G9 G10 (a) the store shows the value changed by hand')
  t.eq([first.seen.live.c2, r1.c2 && r1.c2.deleted], [false, true], 'G10 (b) the record whose line was removed is a tombstone: get() gives nothing, get(id, { deleted: true }).deleted is true')
  t.eq([r1.c2.title, r1.c2.list, typeof r1.c2.pos], ['Write docs', ids.todo, 'string'], 'G10 (b) the tombstone keeps its fields, so the card can be restored')
  t.eq([first.seen.live.hand1, r1.hand1 && r1.hand1.title, r1.hand1 && r1.hand1.list], [true, 'Added by hand', ids.todo], 'G10 (c) the record added by hand is in the store')
  t.eq([clientOf(r1.hand1.c), typeof r1.hand1.pos], ['0ext', 'string'], 'R10 G10 (c) its missing c was filled with a stamp of client 0ext, and its missing pos with a key')
  t.eq(first.seen.todoOrder, [ids.c1, ids.c3, ids.c4, ids.c5, 'c_hand1'], 'R10 (c) the new card is placed after its siblings; the removed card is gone from the list')
  t.eq([r1.c3.due, r1.c4.estimate, r1.c3.title, r1.c4.title], [undefined, undefined, 'Ship it', 'Plan sprint'], 'G10 (d) the fields removed by hand are cleared, the rest of those cards is untouched')
  t.eq(r1.c5.priority, 'high', 'R1 G10 (e) the unknown field added by hand is in the store')
  t.eq([r1.c1.desc, r1.c1.due, r1.c1.labels, r1.c6.title, r1.c7.title, r1.k1.text], ['first', '2027-01-31', [ids.label], 'Idea one', 'Idea two', 'step one'], 'what the hand edit did not touch is as it was')
  t.eq(first.seen.heard.map((e) => e.origin), ['external'], 'W5 the whole hand edit arrives as ONE change event with origin external')
  t.eq(byId(first.seen.heard[0]), {
    [ids.c1]: ['update', ['title']],
    [ids.c2]: ['delete', ['deleted']],
    [ids.c3]: ['update', ['due']],
    [ids.c4]: ['update', ['estimate']],
    [ids.c5]: ['update', ['priority']],
    c_hand1: ['create', ['list', 'pos', 'title']],
  }, 'W5 T4 that event lists exactly the five edits: two updates, a delete, two clears and a create')

  // ---- the app saves the adoption back: stamps added, rev raised, one write ----
  await page.evaluate(() => window.__t.saved())
  const s1 = await look()
  const d1 = dataOf(s1.text)
  const f1 = (key) => recOf(d1, ids[key])
  t.eq([d1.rev, d1.savedBy, d1.docId], [d0.rev + 1, made.client, d0.docId], 'F13 G10 the app saved the file back: rev raised by exactly one (a hand edit costs one write), savedBy this tab')
  t.eq([f1('c1').title, clientOf(f1('c1').fu && f1('c1').fu.title)], ['Fix login page', '0ext'], 'G10 (a) in the file the changed field now has an fu stamp with client 0ext')
  t.eq([f1('c2') && f1('c2').deleted, clientOf(f1('c2').fu && f1('c2').fu.deleted), f1('c2').title], [true, '0ext', 'Write docs'], 'G10 (b) the removed line is back as a tombstone, deleted with a 0ext stamp')
  t.eq([clientOf(f1('hand1').c), f1('hand1').pos, f1('hand1').fu], ['0ext', r1.hand1.pos, undefined], 'G10 R10 (c) the hand-written record got its c (client 0ext) and its pos written into the file')
  t.eq([Object.hasOwn(f1('c3'), 'due'), clientOf(f1('c3').fu && f1('c3').fu.due)], [false, '0ext'], 'G10 F11 (d) the cleared field is omitted and carries a 0ext stamp, so the clear can merge')
  t.eq([Object.hasOwn(f1('c4'), 'estimate'), clientOf(f1('c4').fu && f1('c4').fu.estimate)], [false, '0ext'], 'G10 (d) the same for a field that had a stamp of its own before')
  t.eq([f1('c5').priority, clientOf(f1('c5').fu && f1('c5').fu.priority)], ['high', '0ext'], 'R1 G10 (e) the unknown field is written back, stamped 0ext')
  const ext1 = [f1('c1').fu.title, f1('c2').fu.deleted, f1('hand1').c, f1('c3').fu.due, f1('c4').fu.estimate, f1('c5').fu.priority]
  t.ok(new Set(ext1).size === 1 && stampsOf(d0).every((s) => s < ext1[0]) && d0.hlc < ext1[0], 'G10 G11 one fresh stamp for the whole adoption, newer than every stamp the file had', JSON.stringify(ext1))
  t.eq(stampsOf(d1).filter((s) => clientOf(s) === '0ext').length, 6, 'G10 exactly the six differences were stamped, nothing else')
  t.ok(d1.hlc >= ext1[0], 'F13 the saved header\'s hlc covers the adoption stamp', d1.hlc + ' / ' + ext1[0])
  t.eq(extractDataText(s1.text), s1.memory, 'S5 the file holds exactly the data in memory')
  t.ok(shellOf(s1.text) === shellOf(html) && extractParts(s1.text).title === 'Hand edit', 'P3 F5 the save-back left the app code alone and kept the title')
  t.eq([s1.journal, s1.conflicts, s1.appChanged], [[], [], 0], 'G12 a hand edit with nothing unsaved in the tab is no conflict: the journal stays empty')
  t.eq(s1.heard.map((e) => e.origin), ['external'], 'W5 saving the adoption back raised no further change event')

  // ---- then it is stable ----
  await page.evaluate(() => window.__t.sleep(3000))
  const q1 = await look()
  t.eq([q1.lastModified, q1.size, dataOf(q1.text).rev, q1.memoryRev], [s1.lastModified, s1.size, d1.rev, d1.rev], 'S7 after that one write the file is stable: 3 seconds without a write')
  t.ok(q1.text === s1.text && q1.heard.length === 1, 'S7 W5 no further write, no further change event')
  t.eq(settled(q1.status), ['linked', false, false, null], 'the tab is linked and clean')

  // ================================================================================================
  // 2. The same kind of edit, saved by an editor that pretty-prints and writes \r\n
  // ================================================================================================
  const text2 = withDataText(s1.text, crlf(pretty(extractDataText(s1.text), (data) => {
    const of = (id) => data.records.find((r) => r.id === id)
    of(ids.c1).title = 'Fix login page, v2' // (a) a field that already carries a 0ext stamp
    delete of(ids.c1).desc // (d)
    of(ids.label).color = 'blue' // (a) an enum field
    of(ids.alpha).owner = { name: 'Ann', since: 2027 } // (e) an unknown field holding an object
    data.records = data.records.filter((r) => r.id !== ids.c6 && r.id !== ids.c2) // (b) a live card's line, and a tombstone's
    data.records.push({ title: 'Second by hand', type: 'card', id: 'c_hand2', list: ids.backlog }) // (c), keys in a person's order
    // two lines retyped without their stamps: one with the same values, one with a new title
    delete of(ids.c3).c
    delete of(ids.c3).fu
    delete of(ids.c4).c
    delete of(ids.c4).fu
    of(ids.c4).title = 'Plan sprint, retyped'
  })), '\r\n')
  t.ok(text2.includes('\r\n  "format": "planfile",\r\n') && extractDataText(text2).split('\n').length > 100, 'the second hand edit is pretty-printed and uses \\r\\n line endings')
  const second = await page.evaluate(async ({ name, text, ids }) => {
    window.__h.reset()
    const ms = await window.__h.outside(name, text)
    return { ms, seen: window.__h.peek(ids) }
  }, { name: FILE, text: text2, ids })
  const r2 = second.seen.recs
  t.ok(second.ms <= 2500, 'W1 F8 the pretty-printed \\r\\n file is noticed and read within about 2 seconds', 'after ' + second.ms + ' ms')
  t.eq(second.seen.heard.map((e) => e.origin), ['external'], 'G9 W5 F3 a pretty-printed hand edit with \\r\\n endings is adopted as ONE external change')
  t.eq(byId(second.seen.heard[0]), {
    [ids.c1]: ['update', ['desc', 'title']],
    [ids.label]: ['update', ['color']],
    [ids.alpha]: ['update', ['owner']],
    [ids.c6]: ['delete', ['deleted']],
    [ids.c4]: ['update', ['title']],
    c_hand2: ['create', ['list', 'pos', 'title']],
  }, 'G10 that event lists exactly what was edited (the layout is not a change, and neither is a line retyped without its stamps)')
  t.eq([r2.c1.title, r2.c1.desc, r2.label.color, r2.alpha.owner], ['Fix login page, v2', undefined, 'blue', { name: 'Ann', since: 2027 }], 'G10 the store shows the changed values, the cleared field and the unknown field')
  t.eq([second.seen.live.c6, r2.c6.deleted, second.seen.live.hand2, clientOf(r2.hand2.c), typeof r2.hand2.pos], [false, true, true, '0ext', 'string'], 'G10 R10 the removed line is a tombstone and the new record has c (0ext) and pos')
  t.eq([second.seen.live.c2, r2.c2 && r2.c2.deleted, r2.c2 && r2.c2.fu.deleted], [false, true, f1('c2').fu.deleted], 'G10 removing a tombstone\'s line changes nothing: the card stays deleted, with its old stamp')

  await page.evaluate(() => window.__t.saved())
  const s2 = await look()
  const d2 = dataOf(s2.text)
  const f2 = (key) => recOf(d2, ids[key])
  const body2 = s2.text.slice(locateDataBlock(s2.text).start, locateDataBlock(s2.text).end)
  t.eq([d2.rev, d2.savedBy], [d1.rev + 1, made.client], 'F13 the adoption was saved back with one write')
  t.ok(!body2.includes('\r') && body2 === '\n' + s2.memory + '\n', 'F3 F8 the app wrote the data block back in the canonical layout: one record per line, \\n endings')
  t.ok(by(f2('c1'), 'title') === '0ext' && f2('c1').fu.title > f1('c1').fu.title, 'G10 a second hand edit of the same field gets a newer 0ext stamp', f2('c1').fu.title + ' / ' + f1('c1').fu.title)
  t.eq([Object.hasOwn(f2('c1'), 'desc'), by(f2('c1'), 'desc'), f2('label').color, by(f2('label'), 'color'), f2('alpha').owner, by(f2('alpha'), 'owner')], [false, '0ext', 'blue', '0ext', { name: 'Ann', since: 2027 }, '0ext'], 'G10 R1 the file carries the edits with 0ext stamps')
  t.eq([f2('c6').deleted, by(f2('c6'), 'deleted'), clientOf(f2('hand2').c), f2('hand2').title], [true, '0ext', '0ext', 'Second by hand'], 'G10 the tombstone and the new record are in the file')
  t.eq([f2('c2') && f2('c2').deleted, f2('c2') && f2('c2').fu.deleted, f2('c2') && f2('c2').title], [true, f1('c2').fu.deleted, 'Write docs'], 'G10 the tombstone whose line was removed is written back unchanged')
  t.eq([f2('c3').c, f2('c3').fu, Object.hasOwn(f2('c3'), 'due')], [f1('c3').c, f1('c3').fu, false], 'G10 a line retyped without c and fu, values unchanged, is still the base\'s record: it keeps its stamps, and the field cleared earlier stays cleared')
  t.eq([f2('c4').title, by(f2('c4'), 'title'), f2('c4').c, f2('c4').fu && f2('c4').fu.estimate, Object.hasOwn(f2('c4'), 'estimate')], ['Plan sprint, retyped', '0ext', f1('c4').c, f1('c4').fu.estimate, false], 'G10 a retyped line with one new value: that field is stamped 0ext, everything else keeps the base\'s stamps')
  t.eq([f2('hand1').title, f2('c5').priority, f2('c3').title, f2('c7').title, f2('k1').text], ['Added by hand', 'high', 'Ship it', 'Idea two', 'step one'], 'nothing else was lost on the way through the pretty-printed file')
  t.eq([s2.journal, s2.conflicts, s2.appChanged], [[], [], 0], 'G12 still no conflict, and the app code did not change')

  // ================================================================================================
  // 3. A rewrite that changes only the layout: no merge, no save (W3)
  // ================================================================================================
  const text3 = withDataText(s2.text, crlf(pretty(extractDataText(s2.text), (data) => {
    // the same content: records in the opposite order, each with its keys in the opposite order
    data.records = data.records.reverse().map((r) => Object.fromEntries(Object.entries(r).reverse()))
  })), '\r\n')
  t.ok(text3 !== s2.text && extractDataText(text3) !== extractDataText(s2.text), 'the layout-only rewrite is another text')
  const third = await page.evaluate(async ({ name, text }) => {
    window.__h.reset()
    await window.__t.write(name, text)
    const stat = await window.__t.stat(name)
    await window.__t.sleep(2600) // two polls go by
    return { stat }
  }, { name: FILE, text: text3 })
  const s3 = await look()
  t.eq(s3.heard, [], 'W3 a hand edit that only changes the layout causes no change event: nothing was merged')
  t.ok(s3.text === text3 && s3.lastModified === third.stat.lastModified && s3.size === third.stat.size, 'W3 S7 and no save: the file still holds exactly what the editor wrote')
  t.eq([s3.statuses, settled(s3.status), s3.memoryRev, s3.memory === s2.memory], [[], ['linked', false, false, null], d2.rev, true], 'W3 the tab stayed linked and clean throughout; memory is untouched')
  t.eq([s3.journal, s3.appChanged], [[], 0], 'W3 no conflict and no app-changed: only the data block\'s layout differs')

  // ================================================================================================
  // 4. A hand edit on top of that hand-made layout: the pretty text is the base now (W3), so it is adopted
  // ================================================================================================
  t.ok(text3.includes('"title": "Idea two"'), 'the pretty text holds the title to edit')
  const text4 = text3.replace('"title": "Idea two"', '"title": "Idea two, by hand"')
  const fourth = await page.evaluate(async ({ name, text, ids }) => {
    window.__h.reset()
    const ms = await window.__h.outside(name, text)
    const seen = window.__h.peek(ids)
    await window.__t.saved()
    return { ms, seen }
  }, { name: FILE, text: text4, ids })
  const s4 = await look()
  const d4 = dataOf(s4.text)
  t.eq([fourth.seen.heard.map((e) => e.origin), byId(fourth.seen.heard[0])], [['external'], { [ids.c7]: ['update', ['title']] }], 'W3 G9 after a layout-only rewrite the disk text is the base: an edit on top of it is adopted, as one external change of one field')
  t.eq([recOf(d4, ids.c7).title, by(recOf(d4, ids.c7), 'title'), d4.rev], ['Idea two, by hand', '0ext', d2.rev + 1], 'G10 F13 it is saved back stamped 0ext; rev counts one write since the last save (the layout rewrite cost none)')
  const body4 = s4.text.slice(locateDataBlock(s4.text).start, locateDataBlock(s4.text).end)
  t.ok(body4 === '\n' + s4.memory + '\n' && shellOf(s4.text) === shellOf(html), 'F8 P3 the save replaced the hand-made layout by the canonical one and left every other byte alone')
  t.eq(d4.records.length, d2.records.length, 'no record was lost or duplicated by the layout round trip')

  // ================================================================================================
  // 5. A hand edit while the tab has unrelated unsaved changes: both sets survive
  // ================================================================================================
  const text5 = withDataText(s4.text, handEdit(extractDataText(s4.text), {
    change: [
      [ids.c5, '"priority":"high"', '"priority":"low"'],
      [ids.c1, '"due":"2027-01-31"', '"due":"2027-04-01"'],
    ],
    remove: [ids.c4],
    add: ['{"id":"c_hand3","type":"card","list":"' + ids.done + '","title":"Third by hand"}'],
  }))
  const fifth = await page.evaluate(async ({ name, text, ids, rev }) => {
    const p = window.planfile
    window.__h.reset()
    let localId = null
    // The tab changes three records; before its save fires, the editor saves the file it loaded earlier.
    await window.__h.held(async () => {
      p.store.tx('local work', (tx) => {
        tx.update(ids.c3, { title: 'Ship it (local)' })
        tx.update(ids.k1, { done: true })
        localId = tx.create('card', { list: ids.done, title: 'Local new card' })
      })
      await window.__t.write(name, text)
    })
    const dirty = p.file.status.dirty
    // the engine answers with a write of its own; wait for it, whatever it holds
    await window.__t.until(async () => window.__t.dataOf(await window.__t.read(name)).rev > rev, 5000, 'the app writes the file after the hand edit')
    await window.__t.saved()
    const seen = window.__h.peek({ ...ids, local: localId })
    seen.doneCards = p.store.list('card', { where: { list: ids.done } }).map((c) => c.title).sort()
    return { dirty, localId, seen }
  }, { name: FILE, text: text5, ids, rev: d4.rev })
  const r5 = fifth.seen.recs
  t.eq(fifth.dirty, true, 'the tab had unsaved changes when the hand edit landed')
  t.eq(fifth.seen.heard.map((e) => e.origin), ['local', 'external'], 'W5 the local work is one change, the hand edit ONE external change after it')
  t.eq(byId(fifth.seen.heard[1]), {
    [ids.c5]: ['update', ['priority']],
    [ids.c1]: ['update', ['due']],
    [ids.c4]: ['delete', ['deleted']],
    c_hand3: ['create', ['list', 'pos', 'title']],
  }, 'G10 the external change holds the hand edit only: the unsaved local work is not undone by it')
  t.eq([r5.c3.title, r5.k1.done, fifth.seen.live.local, r5.local && r5.local.title], ['Ship it (local)', true, true, 'Local new card'], 'G11 the unrelated unsaved local changes survive the hand edit')
  t.eq([r5.c5.priority, r5.c1.due, fifth.seen.live.c4, r5.c4.deleted, fifth.seen.live.hand3, clientOf(r5.hand3.c)], ['low', '2027-04-01', false, true, true, '0ext'], 'G10 and the hand edit arrives in full next to them')
  t.eq(fifth.seen.doneCards, ['Local new card', 'Third by hand'], 'G1 the card made in the tab and the card written by hand are both in the list')

  const s5 = await page.evaluate(({ name, ids }) => window.__h.look(name, ids), { name: FILE, ids: { ...ids, local: fifth.localId } })
  const d5 = dataOf(s5.text)
  const f5 = (id) => recOf(d5, id)
  t.eq(d5.rev, d4.rev + 1, 'F13 S2 one write carried both: the hand edit was on disk before the tab\'s save fired, and that save did not overwrite it')
  t.eq([f5(ids.c3).title, by(f5(ids.c3), 'title'), f5(ids.k1).done, f5(fifth.localId).title, clientOf(f5(fifth.localId).c)], ['Ship it (local)', made.client, true, 'Local new card', made.client], 'the saved file holds the local changes, stamped by this tab')
  t.eq([f5(ids.c5).priority, by(f5(ids.c5), 'priority'), f5(ids.c1).due, by(f5(ids.c1), 'due'), f5(ids.c4).deleted, by(f5(ids.c4), 'deleted'), f5('c_hand3').title, clientOf(f5('c_hand3').c)], ['low', '0ext', '2027-04-01', '0ext', true, '0ext', 'Third by hand', '0ext'], 'G10 and the hand edit, stamped 0ext')
  t.eq(extractDataText(s5.text), s5.memory, 'S5 file and memory agree')
  t.eq([s5.journal, s5.conflicts], [[], []], 'G12 unrelated changes on both sides are no conflict: nothing was discarded, nothing is journalled')

  await page.evaluate(() => window.__t.sleep(3000))
  const q5 = await look()
  t.ok(q5.text === s5.text && q5.lastModified === s5.lastModified && q5.heard.length === 2, 'S7 stable again: 3 seconds without a write or a change event')
  t.eq(settled(q5.status), ['linked', false, false, null], 'the tab is linked and clean at the end')

  // ---- the file the app wrote after all these hand edits boots, and holds the same data ----
  await publish(page, b.server)
  const fresh = await openApp(await b.newContext(), '/planfile.html')
  const reloaded = await fresh.evaluate(() => {
    const p = window.planfile
    return { memory: p.core.serializeData(p.store.data()), problems: p.store.problems.length, orphans: p.store.orphans().length, dirty: p.file.status.dirty }
  })
  t.eq([reloaded.memory === q5.memory, reloaded.problems, reloaded.orphans, reloaded.dirty], [true, 0, 0, false], 'a fresh page booted from the saved file holds the same data, with nothing in quarantine and nothing to repair')
  t.eq([page.errors, fresh.errors], [[], []], 'no console errors')
} catch (err) {
  t.ok(false, 'the hand-edit test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
