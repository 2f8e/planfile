// M6, browser test 18 (spec 16.3): undo after a merge. Rule T6 in the real app: undo restores a field's old value
// only if its current value is still the one the undone transaction wrote, so an outside change that arrived in
// between is never undone with it; the stack is not saved, not cleared by merges, and cleared when another
// workspace is loaded.
//
//   (a) a local title change is saved, then a hand edit of the file changes the same card's due date: undo
//       reverts the title only, the due date stays; redo brings the title back
//   (b) a local title change, then a hand edit of the SAME title: undo skips the field and leaves the outside
//       value. With two fields in one step, the untouched one is undone and the other is skipped
//   (c) the stack survives every merge (origin `external`); file.open() of another workspace clears it
//   (d) a card is created locally and renamed by a hand edit: undo deletes the card (undoing a create), the
//       deletion is saved and is still there after a reload
//   (e) canUndo and canRedo are right at each step, also inside the `change` listener, and the events of undo
//       and redo carry the origins `undo` and `redo`
//
// A hand edit here is what spec 16.3 test 7 describes: the file is rewritten from outside with one record's line
// changed, stamps and header untouched (G9: identical headers, so the app adopts the difference, G10).
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { SEED_STAMP, makeStamp } from '../../src/core/clock.js'
import { emptyData, extractDataText, locateDataBlock } from '../../src/core/format.js'
import { canonRecord, recordLine } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-undo-merge')
const html = distText()
const FILE = 'planfile.html'
const OTHER = 'other.html'

/** The file text after a hand edit of one record's line. Every other character stays as it is. */
function editLine(text, id, change) {
  const block = locateDataBlock(text)
  const lines = text.slice(block.start, block.end).split('\n')
  const at = lines.findIndex((line) => line.startsWith('{"id":"' + id + '",'))
  if (at < 0) throw new Error('editLine: the file has no line for ' + id)
  const comma = lines[at].endsWith(',')
  const rec = JSON.parse(comma ? lines[at].slice(0, -1) : lines[at])
  change(rec)
  lines[at] = recordLine(canonRecord(rec)) + (comma ? ',' : '')
  return text.slice(0, block.start) + lines.join('\n') + text.slice(block.end)
}

const headerLine = (text) => extractDataText(text).split('\n')[0]
const recordIn = (text, id) => JSON.parse(extractDataText(text)).records.find((r) => r.id === id)

// ---- functions that run in the page ----

/** Record every change event, with canUndo and canRedo as a listener reads them while the event goes out. */
const record = () => {
  const p = window.planfile
  window.__events = []
  p.on('change', (e) => window.__events.push({
    origin: e.origin,
    changes: e.changes.map((c) => c.kind + ' ' + c.id + ' ' + c.fields.join('+')),
    can: [p.store.canUndo, p.store.canRedo],
  }))
  /** The stacks, the events since the last look, and one record (tombstones included). */
  window.__snap = (id) => {
    const rec = id ? p.store.get(id, { deleted: true }) : undefined
    return {
      can: [p.store.canUndo, p.store.canRedo],
      events: window.__events.splice(0),
      live: id ? !!p.store.get(id) : null,
      rec: rec ? { title: rec.title || null, due: rec.due || null, desc: rec.desc || null, deleted: rec.deleted === true } : null,
      cardSeq: p.store.value(p.store.get('ws'), 'cardSeq'),
    }
  }
}

/** One local action. What the store says is read at once, before the save; then the save is awaited. */
const act = async ({ what, id, patch }) => {
  const p = window.planfile
  let result = null
  if (what === 'update') p.store.tx('edit', (tx) => tx.update(id, patch))
  else if (what === 'undo') result = p.store.undo()
  else if (what === 'redo') result = p.store.redo()
  const now = window.__snap(id)
  await window.__t.saved()
  return { result, ...now }
}

/** Wait for an outside edit to show in the store, look, and wait for the one save an adopted hand edit costs. */
const arrive = async ({ id, field, value }) => {
  const p = window.planfile
  await window.__t.until(() => {
    const rec = p.store.get(id, { deleted: true })
    return !!rec && p.store.value(rec, field) === value
  }, 5000, 'the outside edit of `' + field + '` arrived in the store')
  const now = window.__snap(id)
  await window.__t.saved()
  return now
}

/** A fresh page on the published file: is it linked again, and what is on its stacks? */
const settleIn = async (name) => {
  const p = window.planfile
  const booted = p.file.status.state
  if (booted !== 'linked') await window.__t.link(name) // rule P1 is another test's; this one needs a linked page
  return { booted, state: p.file.status.state, dirty: p.file.status.dirty, can: [p.store.canUndo, p.store.canRedo], undo: p.store.undo(), redo: p.store.redo() }
}

// ---- in Node ----

/** A hand edit of the linked file: only when the app is idle, so the file's header is the app's base header. */
async function outside(page, id, change) {
  await page.evaluate(() => window.__t.saved())
  const before = await page.evaluate((name) => window.__t.read(name), FILE)
  const after = editLine(before, id, change)
  await page.evaluate(({ name, text }) => window.__t.write(name, text), { name: FILE, text: after })
  return headerLine(before) === headerLine(after) && before.length !== after.length
}

const NOTHING = { applied: 0, skipped: 0 }

const b = await launch()
try {
  const ctx = await b.newContext()

  // ---- a workspace with three cards, saved and published ----
  const first = await openApp(ctx, '/planfile.html')
  const ids = await first.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    await window.__t.link(name)
    const made = p.store.tx('setup', (tx) => {
      tx.update('ws', { name: 'Undo after merge' })
      const board = tx.create('board', { name: 'Board' })
      const list = tx.create('list', { board, name: 'List' })
      return {
        list,
        a: tx.create('card', { list, title: 'Card A' }),
        b: tx.create('card', { list, title: 'Card B' }),
        m: tx.create('card', { list, title: 'Card M', desc: 'first words' }),
      }
    })
    await window.__t.saved()
    return { ...made, can: [p.store.canUndo, p.store.canRedo] }
  }, { html, name: FILE })
  t.eq(ids.can, [true, false], '(e) T6 a local transaction leaves a step to undo and nothing to redo')
  await publish(first, b.server)
  await first.close()

  // ---- a fresh page: the stack starts empty ----
  const page = await openApp(ctx, '/planfile.html')
  const start = await page.evaluate(settleIn, FILE)
  await page.evaluate(record)
  t.eq(start.booted, 'linked', 'P1 the page reloaded from its saved file is linked again without a picker')
  t.eq([start.state, start.dirty], ['linked', false], 'the page is linked and clean before the first step')
  t.eq(start.can, [false, false], '(e) T6 the undo stack is not saved: after a reload there is nothing to undo or redo')
  t.eq([start.undo, start.redo], [NOTHING, NOTHING], '(e) T6 undo() and redo() on empty stacks do nothing and report { applied: 0, skipped: 0 }')

  // ---- (a) local title, then an outside due date ----
  const a1 = await page.evaluate(act, { what: 'update', id: ids.a, patch: { title: 'Local title' } })
  t.eq([a1.can, a1.events], [[true, false], [{ origin: 'local', changes: ['update ' + ids.a + ' title'], can: [true, false] }]], '(e) after the local change: canUndo, not canRedo; one `local` change event')
  const handA = await outside(page, ids.a, (rec) => {
    rec.due = '2027-03-01'
  })
  t.ok(handA, 'G9 the hand edit rewrote the file with one line changed and the header untouched')
  const a2 = await page.evaluate(arrive, { id: ids.a, field: 'due', value: '2027-03-01' })
  t.eq(a2.rec, { title: 'Local title', due: '2027-03-01', desc: null, deleted: false }, '(a) G10 the outside due date arrived next to the local title')
  t.eq(a2.events, [{ origin: 'external', changes: ['update ' + ids.a + ' due'], can: [true, false] }], '(a) W5 it arrived as one `external` change of the due date only')
  t.eq(a2.can, [true, false], '(c) T6 the undo stack is not cleared by a merge: still canUndo, still nothing to redo')

  const a3 = await page.evaluate(act, { what: 'undo', id: ids.a })
  t.eq(a3.result, { applied: 1, skipped: 0 }, '(a) T6 undo after the merge reports { applied: 1, skipped: 0 }')
  t.eq(a3.rec, { title: 'Card A', due: '2027-03-01', desc: null, deleted: false }, '(a) test 18: undo reverts only the local title; the due date from outside stays')
  t.eq(a3.events, [{ origin: 'undo', changes: ['update ' + ids.a + ' title'], can: [false, true] }], '(e) T4 the undo is one change event with origin `undo`, touching the title only; its listener already reads canRedo')
  t.eq(a3.can, [false, true], '(e) after the undo: nothing to undo, one step to redo')
  const fileA = recordIn(await page.evaluate((name) => window.__t.read(name), FILE), ids.a)
  t.eq([fileA.title, fileA.due], ['Card A', '2027-03-01'], '(a) the undo was saved: the file has the old title and the outside due date')

  const a4 = await page.evaluate(act, { what: 'redo', id: ids.a })
  t.eq(a4.result, { applied: 1, skipped: 0 }, '(a) T6 redo reports { applied: 1, skipped: 0 }')
  t.eq(a4.rec, { title: 'Local title', due: '2027-03-01', desc: null, deleted: false }, '(a) redo restores the local title; the due date is still the outside one')
  t.eq([a4.events, a4.can], [[{ origin: 'redo', changes: ['update ' + ids.a + ' title'], can: [true, false] }], [true, false]], '(e) T4 the redo is one change event with origin `redo`; after it canUndo, not canRedo')

  // ---- (b) local title, then an outside edit of the same title ----
  const b1 = await page.evaluate(act, { what: 'update', id: ids.b, patch: { title: 'Local B' } })
  t.eq(b1.can, [true, false], '(e) a second local change: canUndo, not canRedo')
  const handB = await outside(page, ids.b, (rec) => {
    rec.title = 'Outside B'
  })
  const b2 = await page.evaluate(arrive, { id: ids.b, field: 'title', value: 'Outside B' })
  t.ok(handB && b2.rec.title === 'Outside B' && b2.events.length === 1 && b2.events[0].origin === 'external', '(b) G10 the outside edit of the same title replaced the local (saved) one, as one `external` change', JSON.stringify(b2))
  t.eq(b2.can, [true, false], '(c) T6 the undo stack survived this merge as well')
  const b3 = await page.evaluate(act, { what: 'undo', id: ids.b })
  t.eq(b3.result, { applied: 0, skipped: 1 }, '(b) T6 undo skips a field that no longer holds the value the step wrote: { applied: 0, skipped: 1 }')
  t.eq(b3.rec, { title: 'Outside B', due: null, desc: null, deleted: false }, '(b) T6 the outside value is left in place')
  t.eq(b3.events, [], '(b) T2 an undo that changes nothing emits no change event')
  t.eq(b3.can, [true, false], '(e) the skipped step is used up and left nothing to redo; the step before it is still there')
  const b4 = await page.evaluate(act, { what: 'undo', id: ids.a })
  t.eq([b4.result, b4.rec.title, b4.can], [{ applied: 1, skipped: 0 }, 'Card A', [false, true]], '(b) T6 the next undo goes on to the step before (card A\'s title), which still applies')
  const b5 = await page.evaluate(act, { what: 'redo', id: ids.a })
  t.eq([b5.result, b5.rec.title, b5.can], [{ applied: 1, skipped: 0 }, 'Local title', [true, false]], '(e) and redo brings that one back')

  // ---- (b) two fields in one step, one of them changed outside ----
  const m1 = await page.evaluate(act, { what: 'update', id: ids.m, patch: { title: 'Local M', desc: 'second words' } })
  t.eq(m1.events, [{ origin: 'local', changes: ['update ' + ids.m + ' desc+title'], can: [true, false] }], 'one local transaction changed the title and the description of a card')
  const handM = await outside(page, ids.m, (rec) => {
    rec.title = 'Outside M'
  })
  const m2 = await page.evaluate(arrive, { id: ids.m, field: 'title', value: 'Outside M' })
  t.ok(handM && m2.rec.desc === 'second words', 'the outside edit changed the title and left the description alone')
  const m3 = await page.evaluate(act, { what: 'undo', id: ids.m })
  t.eq(m3.result, { applied: 1, skipped: 1 }, '(b) T6 one step, two fields: the result counts the one undone and the one skipped')
  t.eq(m3.rec, { title: 'Outside M', due: null, desc: 'first words', deleted: false }, '(b) T6 the description went back, the title changed outside stayed')
  t.eq([m3.events, m3.can], [[{ origin: 'undo', changes: ['update ' + ids.m + ' desc'], can: [true, true] }], [true, true]], '(e) that undo touched the description only; now both canUndo and canRedo')
  const m4 = await page.evaluate(act, { what: 'redo', id: ids.m })
  t.eq([m4.result, m4.rec], [{ applied: 1, skipped: 0 }, { title: 'Outside M', due: null, desc: 'second words', deleted: false }], '(b) T6 redo re-applies what the undo did (the description) and nothing else')

  // ---- (d) a card created here, renamed outside, then the create is undone ----
  const d1 = await page.evaluate(async (list) => {
    const p = window.planfile
    const id = p.store.tx('new card', (tx) => tx.create('card', { list, title: 'Made here' }))
    const now = window.__snap(id)
    await window.__t.saved()
    return { id, ...now }
  }, ids.list)
  t.eq([d1.live, d1.can, d1.events.map((e) => e.origin)], [true, [true, false], ['local']], '(d) a card is created locally and saved')
  const handD = await outside(page, d1.id, (rec) => {
    rec.title = 'Renamed outside'
  })
  const d2 = await page.evaluate(arrive, { id: d1.id, field: 'title', value: 'Renamed outside' })
  t.ok(handD && d2.live && d2.events.length === 1 && d2.events[0].origin === 'external', '(d) an outside edit renames the new card', JSON.stringify(d2))
  const d3 = await page.evaluate(act, { what: 'undo', id: d1.id })
  t.eq(d3.result, { applied: 1, skipped: 0 }, '(d) T6 undoing the create still applies after the outside rename: { applied: 1, skipped: 0 }')
  t.eq([d3.live, d3.rec], [false, { title: 'Renamed outside', due: null, desc: null, deleted: true }], '(d) T6 undoing a create deletes the card: gone from store.get(), kept as a tombstone with the outside title')
  t.eq(d3.events, [{ origin: 'undo', changes: ['delete ' + d1.id + ' deleted'], can: [true, true] }], '(e) T4 it is one `undo` event of kind `delete`')
  t.eq(d3.cardSeq, d1.cardSeq, '7.8 undoing a create does not lower ws.cardSeq: the number is not handed out again')
  const d4 = await page.evaluate(act, { what: 'redo', id: d1.id })
  t.eq([d4.result, d4.live, d4.rec.title, d4.events], [{ applied: 1, skipped: 0 }, true, 'Renamed outside', [{ origin: 'redo', changes: ['restore ' + d1.id + ' deleted'], can: [true, false] }]], '(d) T6 redo restores the card, with the outside title (one `redo` event of kind `restore`)')
  const d5 = await page.evaluate(act, { what: 'undo', id: d1.id })
  t.eq([d5.result, d5.live, d5.can], [{ applied: 1, skipped: 0 }, false, [true, true]], '(d) and undo deletes it again')
  const savedText = await page.evaluate((name) => window.__t.read(name), FILE)
  const fileD = recordIn(savedText, d1.id)
  t.eq([fileD.deleted, fileD.title], [true, 'Renamed outside'], '(d) the deletion is saved: the file holds the card as a tombstone')
  t.eq(page.errors, [], 'no console errors while undoing after merges')

  // ---- (d) the deletion survives a reload ----
  await publish(page, b.server)
  await page.close()
  const again = await openApp(ctx, '/planfile.html')
  const reloaded = await again.evaluate(settleIn, FILE)
  await again.evaluate(record)
  const after = await again.evaluate((id) => {
    const s = window.planfile.store
    const tomb = s.get(id, { deleted: true })
    return { live: !!s.get(id), tomb: tomb ? [tomb.deleted, tomb.title] : null, cards: s.list('card').map((c) => c.title).sort() }
  }, d1.id)
  t.eq(after, { live: false, tomb: [true, 'Renamed outside'], cards: ['Local title', 'Outside B', 'Outside M'] }, '(d) after a reload from the published file the card is still deleted; the other cards are as they were left')
  t.eq([reloaded.state, reloaded.can], ['linked', [false, false]], '(e) T6 the reloaded page is linked and again has nothing to undo or redo')

  // ---- (c) file.open() of another workspace clears the stack ----
  const stamp = makeStamp(Date.now() - 60000, 0, 'oth1')
  const other = {
    ...emptyData(SCHEMA),
    docId: 'w_0another0workspace',
    rev: 1,
    hlc: stamp,
    records: [
      canonRecord({ id: 'ws', type: 'workspace', name: 'Other workspace', c: SEED_STAMP, fu: { name: stamp } }),
      canonRecord({ id: 'b_other', type: 'board', name: 'Other board', pos: 'a0', c: stamp }),
    ],
  }
  const c1 = await again.evaluate(async ({ id }) => {
    const p = window.planfile
    p.store.tx('one', (tx) => tx.update(id, { title: 'One' }))
    p.store.tx('two', (tx) => tx.update(id, { title: 'Two' }))
    const result = p.store.undo()
    const now = window.__snap(id)
    await window.__t.saved()
    return { result, ...now, docId: p.store.docId }
  }, { id: ids.a })
  t.eq([c1.result, c1.rec.title, c1.can], [{ applied: 1, skipped: 0 }, 'One', [true, true]], '(c) two local changes and one undo: a step to undo and a step to redo')
  const c2 = await again.evaluate(async ({ name, other, text }) => {
    const p = window.planfile
    const mine = await window.__t.read(name)
    await window.__t.seed(other, text)
    const status = await p.file.open(await window.__t.handle(other))
    const now = window.__snap(null)
    return {
      state: status.state,
      fileName: status.fileName,
      dirty: status.dirty,
      docId: p.store.docId,
      ws: p.store.get('ws').name,
      boards: p.store.list('board').map((x) => x.name),
      cards: p.store.list('card').length,
      can: now.can,
      events: now.events.map((e) => [e.origin, e.can]),
      undo: p.store.undo(),
      redo: p.store.redo(),
      untouched: (await window.__t.read(name)) === mine,
    }
  }, { name: FILE, other: OTHER, text: fileWith(html, other) })
  t.eq([c2.state, c2.fileName, c2.docId, c2.ws, c2.boards, c2.cards], ['linked', OTHER, other.docId, 'Other workspace', ['Other board'], 0], 'P4 file.open() replaced the workspace in this tab with the other file\'s and linked that file')
  t.ok(c2.docId !== c1.docId, 'P4 it is a different workspace: another docId')
  t.eq(c2.can, [false, false], '(c) T6 the undo stack is cleared when a different workspace is loaded: nothing to undo, nothing to redo')
  t.eq([c2.undo, c2.redo], [NOTHING, NOTHING], '(c) T6 undo() and redo() now do nothing, so no step of the old workspace can reach the new one')
  t.eq(c2.events, [['load', [false, false]]], '(e) T4 the other workspace arrived as one change event with origin `load`, the stacks already empty in its listener')
  t.ok(c2.untouched && c2.dirty === false, 'P4 opening another workspace wrote nothing to the first file and left nothing unsaved')
  t.eq(again.errors, [], 'no console errors after the reload and the open')
} catch (err) {
  t.ok(false, 'the undo-after-merge test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
