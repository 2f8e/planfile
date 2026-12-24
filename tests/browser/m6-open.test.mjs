// M6, browser test 19 (spec 16.3), "Another workspace": rule P4 and the linking table of spec 10.3.
//   row 3   a page links its own file after editing while unlinked (a docId in memory, none on disk): it links
//           without merging and saves
//   row 5   link() to a file that holds another docId rejects with E_DIFFERENT_DOC and changes nothing
//   rows 1, 2   a file that is not Planfile's, or has a newer schema, is rejected by link() and by open() alike
//   P4      open() loads the other workspace (origin `load`, undo cleared) and links to its file; unsaved work of
//           the workspace that was open is kept as a draft under that workspace's key (K1) and is offered when
//           its own page boots again (K3). open() of the workspace's own file is "revert to the file": the
//           unsaved work is parked the same way and, the key being this workspace's, offered at once.
//   row 4   link() to a diverged copy of the same workspace merges the file into memory, links, and saves the
//           merged result (G12 journals the unsaved local value that lost; K4 snapshot before the merge; R14)
//   P3      a file whose app differs from the running app is opened and saved without its app code changing
//   decision 18   the linked file turning into another workspace is a conflict, never a merge or an overwrite
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, spliceFile } from '../../src/core/format.js'

const t = suite('m6-open')
const html = distText()
const nextHtml = distText('planfile-next.html')
const A = 'planfile.html'
const B = 'b.html'
const COPY = 'a-copy.html'

/** The file text with its data block body and its title blanked: the app, which no link or save may change. */
const shellOf = (text) => spliceFile(text, '', 'x')
const dataOf = (text) => parseDataText(extractDataText(text))
const liveCards = (data) => data.records.filter((r) => r.type === 'card' && r.deleted !== true)
const titlesOf = (data) => liveCards(data).map((r) => r.title).sort()
const titlesIn = (text) => titlesOf(dataOf(text))
const settled = (s) => [s.state, s.fileName, s.dirty, s.saving, s.error]
/** What must not move when a link() or an open() is refused. */
const standing = (seen) => [settled(seen.status), seen.docId, seen.version, seen.key, seen.undo, seen.heard, seen.draft, seen.snapshots]

// A file with the same data and another app: a comment at the start of the CSS block and another build id (P3).
const CSS_OPEN = '<style id="planfile-css">'
const CSS_MARK = '/* another build of the app */'
const OTHER_BUILD = '0.0.9+0123456789ab'
function withOtherApp(text) {
  const at = text.indexOf(CSS_OPEN) + CSS_OPEN.length
  const build = 'content="' + extractParts(text).build + '"'
  return (text.slice(0, at) + CSS_MARK + text.slice(at)).replace(build, 'content="' + OTHER_BUILD + '"')
}

// Runs in every page before the app boots: listeners that hear the events of boot step 6 as well (they are
// delivered before whenReady resolves), and the small readers and writers the steps below share.
function init() {
  window.heard = [] // the origin of every change event
  window.found = [] // draft-found payloads
  window.said = [] // the code of every error event
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || !value.store) return
      value.on('change', (e) => window.heard.push(e.origin))
      value.on('draft-found', (d) => window.found.push(d))
      value.on('error', (e) => window.said.push(e.code))
    },
  })
  const store = () => window.planfile.store
  window.x = {
    card: (title) => store().list('card').find((c) => c.title === title),
    add: (title) => {
      const list = store().list('list')[0].id
      return store().tx('add', (tx) => tx.create('card', { list, title }))
    },
    set: (title, patch) => {
      const id = window.x.card(title).id
      store().tx('edit', (tx) => tx.update(id, patch))
      return id
    },
    fill: (name) => {
      store().tx('name', (tx) => tx.update('ws', { name: 'Workspace ' + name }))
      store().tx('fill', (tx) => {
        const board = tx.create('board', { name: 'Board ' + name })
        const list = tx.create('list', { board, name: 'List ' + name })
        for (const n of [1, 2, 3]) tx.create('card', { list, title: name + n })
      })
    },
    /** The code a promise rejects with, or 'resolved'. */
    code: (promise) => promise.then(() => 'resolved', (err) => (err && err.code) || String(err)),
  }
}

// In the page: what the engine, the named files and the draft storage hold right now.
const look = async (names) => {
  const p = window.planfile
  const files = {}
  for (const name of names) files[name] = await window.__t.read(name)
  const drafts = {}
  for (const key of Object.keys(localStorage)) if (key.startsWith('planfile:draft:')) drafts[key] = JSON.parse(localStorage.getItem(key))
  return {
    status: p.file.status,
    docId: p.store.docId,
    name: p.store.get('ws').name,
    key: p.store.contentKey(),
    version: p.store.version,
    memory: p.core.serializeData(p.store.data()),
    cards: p.store.list('card').map((c) => c.title).sort(),
    undo: [p.store.canUndo, p.store.canRedo],
    draft: p.file.draft,
    drafts,
    files,
    heard: window.heard.slice(),
    found: window.found.slice(),
    said: window.said.slice(),
    journal: p.journal.map((j) => ({ id: j.id, field: j.field, kept: j.kept, discarded: j.discarded, source: j.source })),
    snapshots: (await p.file.snapshots()).map((s) => ({ reason: s.reason, size: s.size })),
  }
}

const b = await launch()
try {
  const ctx = await b.newContext()

  // ---- row 3: a page that was edited while unlinked links its own file ----
  const first = await openApp(ctx, '/planfile.html', { init })
  const own = await first.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    window.x.fill('A')
    const draftKey = 'planfile:draft:new:' + location.href
    await window.__t.until(() => localStorage.getItem(draftKey) !== null, 3000, 'the draft of the unlinked page (K1)')
    const before = { status: p.file.status, docId: p.store.docId, version: p.store.version, key: p.store.contentKey(), heard: window.heard.slice(), onDisk: window.__t.dataOf(await window.__t.read(name)).docId }
    const answer = await window.__t.link(name)
    return { before, answer, draftLeft: localStorage.getItem(draftKey) !== null }
  }, { html, name: A })
  const linked = await first.evaluate(look, [A])
  const aDoc = linked.docId
  t.eq([own.before.status.state, own.before.status.dirty, typeof own.before.docId, own.before.onDisk], ['unlinked', true, 'string', null], 'row 3: edited while unlinked: dirty, a docId minted in memory, null in the file')
  t.eq(settled(own.answer), ['linked', A, false, false, null], 'row 3: link() of the page\'s own file resolves linked and clean: the save is part of the link')
  t.eq([linked.docId, linked.version, linked.key, linked.heard], [own.before.docId, own.before.version, own.before.key, own.before.heard], 'row 3: linked without merging: no change event, the store is what it was')
  t.eq([dataOf(linked.files[A]).docId, dataOf(linked.files[A]).rev, titlesIn(linked.files[A])], [aDoc, 1, ['A1', 'A2', 'A3']], 'row 3: the save put the minted docId and the cards into the file, as rev 1')
  t.ok(extractDataText(linked.files[A]) === linked.memory && shellOf(linked.files[A]) === shellOf(html), 'row 3: the file is the old file with the data in memory spliced in')
  t.eq(linked.snapshots.map((s) => s.reason), ['save'], 'row 3: no merge, so no merge snapshot: only the first save of the session (K4)')
  t.eq([own.draftLeft, linked.drafts], [false, {}], 'K2 the draft written while unlinked is removed by the save that follows the link')
  t.eq(first.errors, [], 'no console errors while linking the page\'s own file')
  await publish(first, b.server) // from here on /planfile.html serves workspace A
  await first.close()

  // ---- workspace B: another docId, in a file whose app differs from the running one ----
  b.server.put('/b.html', html)
  const maker = await openApp(ctx, '/b.html', { init })
  const made = await maker.evaluate(async ({ name, text }) => {
    const p = window.planfile
    window.x.fill('B')
    await window.__t.seed(name, text)
    await window.__t.link(name)
    await window.__t.saved()
    return { docId: p.store.docId, text: await window.__t.read(name) }
  }, { name: B, text: withOtherApp(html) })
  await maker.close()
  const bDoc = made.docId
  t.ok(typeof bDoc === 'string' && bDoc !== aDoc && dataOf(made.text).docId === bDoc, 'two workspace files with different docIds', aDoc + ' / ' + bDoc)
  t.ok(shellOf(made.text) === shellOf(withOtherApp(html)) && shellOf(made.text) !== shellOf(html), 'P3 a file whose app differs from the running app links normally and keeps its own app')

  // ---- a page running A: booted from A's saved file, linked to it, with undo steps ----
  const page = await openApp(ctx, '/planfile.html', { init })
  await page.evaluate(async (name) => {
    if (window.planfile.file.status.state !== 'linked') await window.__t.link(name)
    window.x.add('A4')
    await window.__t.saved()
  }, A)
  const before = await page.evaluate(look, [A, B])
  t.eq([settled(before.status), before.docId, before.undo, before.cards], [['linked', A, false, false, null], aDoc, [true, false], ['A1', 'A2', 'A3', 'A4']], 'a page running A: linked to its file, clean, with an undo step')

  // ---- row 5: link() to B ----
  const refused = await page.evaluate(async (name) => window.x.code(window.planfile.file.link(await window.__t.handle(name))), B)
  const afterLink = await page.evaluate(look, [A, B])
  t.eq(refused, 'E_DIFFERENT_DOC', 'row 5: link() to a file with a different docId rejects with E_DIFFERENT_DOC')
  t.eq(standing(afterLink), standing(before), 'row 5: A\'s state and store are unchanged: still linked to its own file, same content, undo intact, no snapshot taken')
  t.ok(afterLink.files[A] === before.files[A] && afterLink.files[B] === made.text, 'row 5: neither A\'s file nor B\'s was written')

  // ---- rows 1 and 2: link() and open() reject a file that is not Planfile's, and one with a newer schema ----
  const strangers = [
    ['notes.html', '<!DOCTYPE html>\n<html lang="en">\n<head>\n<title>Notes</title>\n</head>\n<body>\n<p>Not a workspace.</p>\n</body>\n</html>\n', 'E_NOT_PLANFILE', 'row 1 (no data block)'],
    ['broken.html', fileWith(html, '{"format":"planfile","schema":1,"records":[{"id":"ws"'), 'E_NOT_PLANFILE', 'row 1 (a data block that does not parse)'],
    ['foreign.html', fileWith(html, '{"format":"other","schema":1,"records":[]}'), 'E_NOT_PLANFILE', 'row 1 (another format)'],
    ['next.html', nextHtml, 'E_NEWER_SCHEMA', 'row 2 (a newer schema)'],
  ]
  for (const [name, text, code, label] of strangers) {
    const codes = await page.evaluate(async ({ name, text }) => {
      await window.__t.seed(name, text)
      const file = window.planfile.file
      return [await window.x.code(file.open(await window.__t.handle(name))), await window.x.code(file.link(await window.__t.handle(name)))]
    }, { name, text })
    const after = await page.evaluate(look, [A, name])
    t.eq(codes, [code, code], 'P4 ' + label + ': open() rejects with ' + code + ', the same way link() does')
    t.eq(standing(after), standing(before), 'P4 ' + label + ': the current workspace stays as it was, still linked to its own file')
    t.ok(after.files[A] === before.files[A] && after.files[name] === text, 'P4 ' + label + ': neither file was written')
  }
  await page.evaluate(async () => {
    window.x.add('A5')
    await window.__t.saved()
  })
  const stillA = await page.evaluate(look, [A, B])
  t.eq([titlesIn(stillA.files[A]), stillA.files[B] === made.text], [['A1', 'A2', 'A3', 'A4', 'A5'], true], 'after every refusal the next edit is saved into A\'s own file, and B is untouched')

  // ---- P4: open(B) with unsaved work in A ----
  const opening = await page.evaluate(async (name) => {
    const p = window.planfile
    const handle = await window.__t.handle(name)
    window.heard.length = 0
    window.x.add('A6 unsaved')
    const pending = p.file.open(handle) // in the same turn as the change: the 400 ms save has not run
    const atCall = { status: p.file.status, undo: [p.store.canUndo, p.store.canRedo] }
    return { atCall, answer: await pending }
  }, B)
  const inB = await page.evaluate(look, [A, B])
  const aDraftKey = 'planfile:draft:' + aDoc
  const parked = inB.drafts[aDraftKey]
  t.eq([settled(opening.atCall.status), opening.atCall.undo], [['linked', A, true, false, null], [true, false]], 'P4 setup: A has unsaved work and undo steps when open() is called')
  t.eq(settled(opening.answer), ['linked', B, false, false, null], 'P4 open() resolves linked to the other file, clean')
  t.eq([inB.docId, inB.name, inB.cards], [bDoc, 'Workspace B', ['B1', 'B2', 'B3']], 'P4 the store now holds B\'s records')
  t.ok(inB.memory === extractDataText(made.text), 'P4 the data in memory is exactly what B\'s file holds, bookkeeping included')
  t.eq(inB.heard, ['local', 'load'], 'P4 the workspace was replaced by one change event with origin load')
  t.eq(inB.undo, [false, false], 'P4, T6 undo and redo are cleared although A had undo steps')
  t.ok(inB.files[B] === made.text, 'S7 opening wrote nothing into B\'s file')
  t.ok(inB.files[A] === stillA.files[A], 'P4 A\'s unsaved work did not go into A\'s file')
  t.eq(Object.keys(inB.drafts), [aDraftKey], 'P4, K1 the unsaved work is kept as a draft under A\'s key, planfile:draft:<A\'s docId>')
  t.ok(parked && typeof parked.at === 'string' && typeof parked.baseHash === 'string' && typeof parked.text === 'string', 'K1 the draft is { at, baseHash, text }', String(JSON.stringify(parked)).slice(0, 200))
  t.eq(parked && [parseDataText(parked.text).docId, titlesOf(parseDataText(parked.text))], [aDoc, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6 unsaved']], 'P4, K1 the draft holds A\'s data with the unsaved card')
  t.eq([inB.draft, inB.found], [null, []], 'K3 A\'s draft is not offered to workspace B')

  // ---- edits now save into B, never into A ----
  await page.evaluate(async () => {
    window.x.add('B4 after open')
    window.planfile.store.tx('name', (tx) => tx.update('ws', { name: 'Workspace B, renamed' }))
    await window.__t.saved()
    await window.__t.sleep(1200) // a poll of the linked file goes by as well
  })
  const later = await page.evaluate(look, [A, B])
  const bParts = extractParts(later.files[B])
  t.eq([settled(later.status), titlesIn(later.files[B]), dataOf(later.files[B]).docId], [['linked', B, false, false, null], ['B1', 'B2', 'B3', 'B4 after open'], bDoc], 'P4 an edit after open() is saved into B\'s file')
  t.ok(extractDataText(later.files[B]) === later.memory, 'S5 B\'s file holds the data in memory')
  t.ok(later.files[A] === stillA.files[A], 'P4 nothing is ever saved into A\'s file from the tab that opened B')
  t.ok(later.files[B] === spliceFile(made.text, later.memory, 'Workspace B, renamed'), 'P3 the save changed the data block and the title of B\'s file and nothing else')
  t.eq([bParts.build, bParts.css.startsWith(CSS_MARK), bParts.title, shellOf(later.files[B]) === shellOf(made.text)], [OTHER_BUILD, true, 'Workspace B, renamed', true], 'P3 B\'s file still carries its own build id and CSS, byte for byte')
  t.eq(page.errors, [], 'no console errors in the tab that opened B')

  // ---- A's page boots again: the draft is offered, and restorable ----
  const aText = await publish(page, b.server, A)
  t.ok(aText === stillA.files[A], 'A\'s file is still what A last saved')
  const again = await openApp(ctx, '/planfile.html', { init })
  const offered = await again.evaluate(look, [A])
  t.eq([offered.docId, offered.cards], [aDoc, ['A1', 'A2', 'A3', 'A4', 'A5']], 'K3 A\'s page boots with what its file holds: a draft is never restored unasked')
  t.eq([offered.draft && typeof offered.draft.at, offered.draft && offered.draft.baseMatches, offered.found.length], ['string', true, 1], 'P4, K3 when A\'s page boots again the parked work is offered: file.draft and one draft-found, base matching')
  const restored = await again.evaluate(async (name) => {
    const p = window.planfile
    const answer = await p.file.restoreDraft()
    const cards = p.store.list('card').map((c) => c.title).sort()
    if (p.file.status.state !== 'linked') await window.__t.link(name)
    await window.__t.saved()
    return { answer, cards }
  }, A)
  const back = await again.evaluate(look, [A])
  t.eq([restored.cards, typeof restored.answer.changes], [['A1', 'A2', 'A3', 'A4', 'A5', 'A6 unsaved'], 'number'], 'P4, K3 restoreDraft() brings the unsaved card back')
  t.eq([settled(back.status), titlesIn(back.files[A]), back.draft, back.drafts], [['linked', A, false, false, null], ['A1', 'A2', 'A3', 'A4', 'A5', 'A6 unsaved'], null, {}], 'K2 once saved into A\'s file the restored work is no longer a draft')

  // ---- P4: open() of the workspace's own file ----
  // Clean: nothing to load and nothing to write; undo is cleared as for any open().
  const same = await again.evaluate(async (name) => {
    const p = window.planfile
    window.x.add('A7')
    await window.__t.saved()
    window.heard.length = 0
    const before = { stat: await window.__t.stat(name), undo: [p.store.canUndo, p.store.canRedo] }
    const answer = await p.file.open(await window.__t.handle(name))
    return { before, answer, stat: await window.__t.stat(name) }
  }, A)
  const reopened = await again.evaluate(look, [A])
  t.eq([settled(same.answer), reopened.docId, reopened.cards], [['linked', A, false, false, null], aDoc, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6 unsaved', 'A7']], 'P4 open() of the workspace\'s own file, clean: still linked to it, the same workspace')
  t.eq([same.stat, reopened.memory === extractDataText(reopened.files[A])], [same.before.stat, true], 'P4, S7 open() of the own file, clean: memory is the file and nothing was written')
  t.eq([same.before.undo, reopened.undo, reopened.heard.filter((o) => o !== 'load'), reopened.draft], [[true, false], [false, false], [], null], 'P4 open() of the own file, clean: undo is cleared, no record changes, no draft')

  // Dirty: the file wins in memory, and the unsaved work is parked under this same workspace's key, so it is
  // offered at once instead of on the next boot. Restoring it brings everything back and saves it.
  const revert = await again.evaluate(async (name) => {
    const p = window.planfile
    const handle = await window.__t.handle(name)
    window.heard.length = 0
    window.found.length = 0
    p.store.tx('unsaved', (tx) => {
      tx.create('card', { list: p.store.list('list')[0].id, title: 'A8 unsaved' })
      tx.update(window.x.card('A1').id, { title: 'A1 retitled' })
    })
    return p.file.open(handle)
  }, A)
  const reverted = await again.evaluate(look, [A])
  t.eq(settled(revert), ['linked', A, false, false, null], 'P4 open() of the own file with unsaved work resolves linked and clean')
  t.eq([reverted.key, reverted.cards, reverted.files[A] === reopened.files[A]], [reopened.key, reopened.cards, true], 'P4 open() of the own file reverts memory to what the file holds, and writes nothing')
  t.eq([reverted.heard, reverted.undo], [['local', 'load'], [false, false]], 'P4 the revert is one change with origin load, and undo is cleared')
  t.eq([Object.keys(reverted.drafts), reverted.draft && reverted.draft.baseMatches, reverted.found.length], [[aDraftKey], true, 1], 'P4, K1, K3 the unsaved work is parked under the workspace\'s own key and offered at once')
  const unreverted = await again.evaluate(async () => {
    const answer = await window.planfile.file.restoreDraft()
    await window.__t.saved()
    return answer
  })
  const whole = await again.evaluate(look, [A])
  const ALL_A = ['A1 retitled', 'A2', 'A3', 'A4', 'A5', 'A6 unsaved', 'A7', 'A8 unsaved']
  t.eq([typeof unreverted.changes, whole.cards, titlesIn(whole.files[A]), whole.draft, whole.drafts], ['number', ALL_A, ALL_A, null, {}], 'P4, K2 restoreDraft() after the revert brings the work back, saves it and clears the draft')
  t.eq(again.errors, [], 'no console errors in A\'s page')

  // ---- row 4: a page running A, with unsaved changes, links a diverged copy of A ----
  // A fresh context is another device's browser: same files, nothing remembered, no drafts.
  const aFinal = whole.files[A]
  const ctx2 = await b.newContext()
  b.server.put('/planfile.html', aFinal)
  b.server.put('/' + COPY, aFinal)
  const other = await openApp(ctx2, '/' + COPY, { init })
  await other.evaluate(async ({ name, text }) => {
    await window.__t.seed(name, text)
    await window.__t.link(name)
  }, { name: COPY, text: aFinal })
  const local = await openApp(ctx2, '/planfile.html', { init })
  // 1. an unsaved local edit that the copy is about to overrule with a later one
  const localStart = await local.evaluate(() => {
    const id = window.x.set('A3', { title: 'A3 (local, earlier)' })
    return { id, stamp: window.planfile.store.get(id).fu.title, status: window.planfile.file.status }
  })
  // 2. the copy diverges and is saved
  await other.evaluate(async () => {
    window.x.set('A3', { title: 'A3 (copy, later)' })
    window.x.set('A2', { title: 'A2 (copy, earlier)' })
    window.x.set('A4', { title: 'A4 (copy)' })
    window.x.add('copy only')
    await window.__t.saved()
  })
  const copyText = await other.evaluate((name) => window.__t.read(name), COPY)
  await other.close()
  // 3. more unsaved local edits, and the link
  const merging = await local.evaluate(async (name) => {
    const p = window.planfile
    const handle = await window.__t.handle(name)
    window.heard.length = 0
    const a2 = window.x.set('A2', { title: 'A2 (local, later)' })
    window.x.set('A4', { desc: 'local notes' })
    window.x.add('local only')
    const before = { status: p.file.status, a2, stamp: p.store.get(a2).fu.title, memory: p.core.serializeData(p.store.data()), cards: p.store.list('card').map((c) => c.title).sort() }
    return { before, answer: await p.file.link(handle) }
  }, COPY)
  const merged = await local.evaluate(look, [COPY])
  const copyData = dataOf(copyText)
  const mergedData = dataOf(merged.files[COPY])
  const byTitle = (title) => liveCards(mergedData).find((r) => r.title === title) || {}
  const nums = liveCards(mergedData).map((r) => r.num)
  const EVERYTHING = ['A1 retitled', 'A2 (local, later)', 'A3 (copy, later)', 'A4 (copy)', 'A5', 'A6 unsaved', 'A7', 'A8 unsaved', 'copy only', 'local only']
  t.eq([localStart.status.state, merging.before.status.state, merging.before.status.dirty], ['unlinked', 'unlinked', true], 'row 4 setup: the page running A is unlinked and has unsaved changes')
  t.ok(copyData.docId === aDoc && extractDataText(copyText) !== extractDataText(aFinal) && !merging.before.cards.includes('copy only'), 'row 4 setup: the copy has the same docId and has diverged from what the page booted with')
  const copyStamp = (id) => copyData.records.find((r) => r.id === id).fu.title
  t.ok(localStart.stamp < copyStamp(localStart.id) && merging.before.stamp > copyStamp(merging.before.a2), 'row 4 setup: A3 was retitled later in the copy, A2 later in the page', [localStart.stamp, copyStamp(localStart.id), merging.before.stamp, copyStamp(merging.before.a2)].join(' '))
  t.eq(settled(merging.answer), ['linked', COPY, false, false, null], 'row 4: link() resolves linked to the copy and clean: the merged result is saved as part of the link')
  t.eq(merged.cards, EVERYTHING, 'row 4: the file was merged into memory: no card and no edit of either side is lost')
  t.eq([byTitle('A4 (copy)').desc, byTitle('A2 (local, later)').id === undefined, byTitle('A3 (copy, later)').id], ['local notes', false, localStart.id], 'row 4, G2 fields merge one by one: the copy\'s title and the local description on one card; the later title wins on the others')
  t.eq(merged.heard.filter((o) => o === 'merge').length, 1, 'row 4: the merge is one change event with origin merge')
  t.eq([merged.heard, new Set(nums).size, nums.length], [['local', 'local', 'local', 'merge', 'maintenance'], 10, 10], 'R14 the two cards that got the same number on the two sides were renumbered after the merge')
  t.ok(extractDataText(merged.files[COPY]) === merged.memory && merged.files[COPY] !== copyText, 'row 4: the merged result was saved into the copy, because it differs from what the file held')
  t.eq([titlesOf(mergedData), mergedData.docId, mergedData.rev], [EVERYTHING, aDoc, copyData.rev + 1], 'row 4, F13 the copy now holds everything, as one more rev than it had')
  t.eq(merged.journal, [{ id: localStart.id, field: 'title', kept: 'A3 (copy, later)', discarded: 'A3 (local, earlier)', source: 'link' }], 'G12 the one unsaved local value that lost to the file is in the conflict journal')
  t.ok(merged.snapshots.some((s) => s.reason === 'merge' && s.size === merging.before.memory.length), 'K4 a snapshot of the data in memory was taken before merging the other file', JSON.stringify(merged.snapshots))
  t.eq(merged.drafts, {}, 'K2 the unsaved changes are saved, so no draft is left')

  // ---- decision 18: the linked file turns into another workspace ----
  const swapped = await local.evaluate(async ({ name, text }) => {
    const p = window.planfile
    window.heard.length = 0
    await window.__t.write(name, text)
    await window.__t.until(() => p.file.status.state === 'conflict', 4000, 'state conflict').catch(() => null)
    await window.__t.sleep(1500) // further polls must leave the file alone
    return { status: p.file.status, text: await window.__t.read(name) }
  }, { name: COPY, text: made.text })
  const stuck = await local.evaluate(look, [COPY])
  t.eq([swapped.status.state, swapped.status.error && swapped.status.error.code, stuck.said], ['conflict', 'E_DIFFERENT_DOC', ['E_DIFFERENT_DOC']], 'decision 18: the linked file now holding another docId is a conflict with E_DIFFERENT_DOC, said once')
  t.eq([stuck.docId, stuck.key, stuck.heard, swapped.text === made.text], [aDoc, merged.key, [], true], 'decision 18: nothing was merged into memory and the other workspace\'s file was not written over')
  await local.evaluate(async ({ name, text }) => {
    await window.__t.write(name, text)
    await window.__t.saved(4000)
  }, { name: COPY, text: merged.files[COPY] })
  const healed = await local.evaluate(look, [COPY])
  t.eq([settled(healed.status), healed.key, healed.files[COPY] === merged.files[COPY]], [['linked', COPY, false, false, null], merged.key, true], 'W7 the workspace\'s own file coming back ends the conflict')
  t.eq(local.errors, [], 'no console errors while merging the copy')
} catch (err) {
  t.ok(false, 'the open test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
