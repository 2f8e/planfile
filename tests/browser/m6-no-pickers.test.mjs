// M6, browser test 15 (spec 16.3): a browser without file pickers. Rules N1 and N3, state `unsupported` (10.2).
//   With showOpenFilePicker and showSaveFilePicker removed before boot the state is `unsupported`: editing works
//   and goes to a draft, the picker-using methods reject, and the only way to save is downloadCopy(), which hands
//   out the canonical file (6.2, F7) named after the workspace. That file boots with the same data and build.
//   newWorkspace(name) downloads an empty workspace instead of asking for a file. The handle-taking variants of
//   the same methods still work, because they need no picker (10.7, last line).
import fs from 'node:fs'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText } from '../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, renderFile } from '../../src/core/format.js'

const t = suite('m6-no-pickers')
const html = distText()
const app = extractParts(html) // the running app's parts: every page in this test is served the built file's app
const FILE = 'planfile.html'

const noPickers = () => {
  delete window.showOpenFilePicker
  delete window.showSaveFilePicker
}

/** F7: the text is exactly the canonical render of the built app with this title and the text's own data text. */
const isCanonical = (text, title) => text === renderFile({ css: app.css, js: app.js, build: app.build, schema: app.schema, title, dataText: extractDataText(text) })
/** A data text without its header line: the records and the quarantine, which is everything but docId and bookkeeping. */
const body = (dataText) => dataText.slice(dataText.indexOf('\n') + 1)

/** Run `act` in the page and catch the download it starts: `{ value, name, text }`. */
async function downloading(page, act, arg) {
  const coming = page.waitForEvent('download', { timeout: 5000 })
  const value = await page.evaluate(act, arg)
  const download = await coming
  return { value, name: download.suggestedFilename(), text: fs.readFileSync(await download.path(), 'utf8') }
}

// In the page: what the engine says right now.
const look = () => {
  const p = window.planfile
  const key = 'planfile:draft:new:' + location.href // K1: the page booted without a docId
  const item = localStorage.getItem(key)
  return {
    status: p.file.status,
    pickers: [typeof window.showOpenFilePicker, typeof window.showSaveFilePicker],
    build: p.build,
    docId: p.store.docId,
    content: p.store.contentKey(),
    memory: p.core.serializeData(p.store.data()),
    name: p.store.value(p.store.get('ws'), 'name'),
    cards: p.store.list('card').map((c) => c.title).sort(),
    records: p.store.data().records.map((r) => r.id),
    draft: p.file.draft,
    draftKeys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')),
    draftTitles: item ? JSON.parse(JSON.parse(item).text).records.filter((r) => r.type === 'card').map((r) => r.title).sort() : null,
    isOwnKey: item !== null,
  }
}

// In the page: call a file method and say how it ended.
const attempt = async ([method, args]) => {
  try {
    const value = await window.planfile.file[method](...args)
    return { resolved: true, value: typeof value }
  } catch (err) {
    return { resolved: false, code: err && err.code, name: err && err.name, isError: err instanceof Error, message: String(err && err.message) }
  }
}

const b = await launch()
try {
  const ctx = await b.newContext()
  const page = await openApp(ctx, '/planfile.html', { init: noPickers })

  // ---- state `unsupported` ----
  const boot = await page.evaluate(look)
  t.eq(boot.pickers, ['undefined', 'undefined'], 'both pickers were removed before the app booted')
  t.eq([boot.status.state, boot.status.dirty, boot.status.fileName, boot.status.error], ['unsupported', false, null, null], '10.2 without pickers the state is unsupported: clean, no file, no error')

  // ---- N1 on a pristine page: the copy is the built file itself ----
  const pristine = await downloading(page, () => window.planfile.file.downloadCopy())
  t.ok(pristine.value === html, 'N1, F7 downloadCopy() of an untouched page returns the built file, byte for byte', 'lengths ' + String(pristine.value).length + ' / ' + html.length)
  t.ok(pristine.text === html, 'N1 the downloaded file holds the same bytes as the returned text')
  t.eq(pristine.name, 'Planfile.html', 'N1 an unnamed workspace downloads as Planfile.html')
  t.eq((await page.evaluate(look)).status, boot.status, 'N1 a download changes nothing in file.status')

  // ---- editing works and goes to a draft ----
  const NAME = 'Road trip: plan/2027? <draft> & "more"'
  const SAFE_NAME = 'Road trip plan 2027 draft & more.html' // what a file name cannot hold is left out
  const edited = await page.evaluate(async (name) => {
    const p = window.planfile
    p.store.tx('name', (tx) => tx.update('ws', { name }))
    window.ids = p.store.tx('fill', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      const list = tx.create('list', { board, name: 'To do' })
      const first = tx.create('card', { list, title: 'Unsaved card one' })
      const second = tx.create('card', { list, title: 'Unsaved </scr' + 'ipt> card two' })
      return { board, list, first, second }
    })
    const dirtyAtOnce = p.file.status.dirty
    await window.__t.until(() => {
      const item = localStorage.getItem('planfile:draft:new:' + location.href)
      return item && item.includes('Unsaved card one')
    }, 3000, 'a draft with the edits')
    return { dirtyAtOnce }
  }, NAME)
  const dirty = await page.evaluate(look)
  t.eq([edited.dirtyAtOnce, dirty.status.state, dirty.status.dirty, dirty.cards.length], [true, 'unsupported', true, 2], 'unsupported: editing works; the workspace is dirty and the state stays unsupported')
  t.eq([dirty.draftKeys.length, dirty.isOwnKey, dirty.draftTitles], [1, true, dirty.cards], 'K1 unsupported: the edits go to the draft planfile:draft:new:<location.href>')
  t.eq(typeof dirty.docId, 'string', 'F12 the first change minted a docId')

  // ---- the picker-using methods reject ----
  const calls = [['pickAndLink', []], ['saveAs', []], ['saveAs', [{ separate: true }]], ['open', []]]
  const refused = []
  for (const call of calls) refused.push(await page.evaluate(attempt, call))
  const codes = refused.map((r) => (r.resolved ? 'resolved' : r.code))
  console.log('# without a picker: ' + calls.map((c, i) => 'file.' + c[0] + '(' + (c[1].length ? JSON.stringify(c[1][0]) : '') + ') → ' + codes[i] + ' "' + refused[i].message + '"').join('; '))
  t.eq(codes[0], 'E_STATE', 'unsupported: file.pickAndLink() rejects with the PlanfileError code E_STATE')
  t.eq(codes[1], 'E_STATE', 'unsupported: file.saveAs() without a handle rejects with E_STATE')
  t.eq(codes[2], 'E_STATE', 'unsupported: file.saveAs({ separate: true }) without a handle rejects with E_STATE')
  t.eq(codes[3], 'E_STATE', 'unsupported: file.open() without a handle rejects with E_STATE')
  t.ok(refused.every((r) => !r.resolved && r.name === 'PlanfileError' && r.isError), 'each rejection is a PlanfileError', JSON.stringify(refused))
  const afterRefusal = await page.evaluate(look)
  t.eq([afterRefusal.status, afterRefusal.docId, afterRefusal.content], [dirty.status, dirty.docId, dirty.content], 'a refused picker call leaves the state, the docId (also with separate: true) and the data alone')

  // ---- N1 with unsaved edits ----
  const copy = await downloading(page, () => {
    const result = window.planfile.file.downloadCopy()
    return { text: result, type: typeof result }
  })
  const copyData = parseDataText(extractDataText(copy.value.text))
  t.eq(copy.value.type, 'string', 'N1 downloadCopy() returns the file text, synchronously')
  t.ok(copy.text === copy.value.text, 'N1 downloadCopy() yields a download whose content is the returned text')
  t.eq(copy.name, SAFE_NAME, 'N1 the download is named after the workspace')
  t.ok(isCanonical(copy.value.text, NAME), 'N1, F7 the copy is the canonical file: renderFile of the running app\'s parts, the workspace name and the data text')
  t.ok(copy.value.text.includes('<title>Road trip: plan/2027? &lt;draft&gt; &amp; &quot;more&quot;</title>'), 'F5 the copy\'s title is the workspace name, HTML-escaped')
  t.eq(extractParts(copy.value.text).build, boot.build, 'N1 the copy carries the running app\'s build id')
  t.eq([copyData.docId, body(extractDataText(copy.value.text))], [dirty.docId, body(dirty.memory)], 'N1 the copy\'s data is the current data: same docId, same records line for line')
  t.eq(copyData.records.filter((r) => r.type === 'card').map((r) => r.title).sort(), ['Unsaved </scr' + 'ipt> card two', 'Unsaved card one'], 'N1 a copy downloaded from a page with unsaved edits contains them')
  const afterCopy = await page.evaluate(look)
  t.eq([afterCopy.status, afterCopy.content, afterCopy.draftKeys.length], [dirty.status, dirty.content, 1], 'N1 downloading is not saving: still unsupported, still dirty, the draft is kept')

  // ---- the copy boots in a fresh context ----
  b.server.put('/copy.html', copy.text)
  const fresh = await openApp(await b.newContext(), '/copy.html')
  const booted = await fresh.evaluate(look)
  t.eq(booted.content, dirty.content, 'test 15: the downloaded copy boots in a fresh context with the same store content')
  t.eq(booted.memory, extractDataText(copy.text), 'test 15: the booted copy holds exactly the copy\'s data text')
  t.eq([booted.build, booted.name, booted.cards], [boot.build, NAME, dirty.cards], 'test 15: the same build id, workspace name and cards')
  t.eq([booted.status.state, booted.status.dirty, booted.status.fileName, booted.draft], ['unlinked', false, null, null], 'test 15: the booted copy is not linked, clean, and has no draft')
  t.eq(await fresh.evaluate(() => document.title), NAME, 'F5 the booted copy\'s page title is the workspace name')
  t.eq(fresh.errors, [], 'no console errors in the booted copy')

  // ---- N3: newWorkspace(name) without a picker downloads an empty workspace ----
  const FRESH = 'Fresh start'
  const made = await downloading(page, (name) => window.planfile.file.newWorkspace(name), FRESH)
  const madeData = parseDataText(extractDataText(made.text))
  t.ok(typeof made.value === 'string' && made.value === made.text, 'N3 without a picker newWorkspace(name) downloads a file and resolves with its text')
  t.eq(made.name, 'Fresh start.html', 'N3 the download is named after the new workspace')
  t.ok(isCanonical(made.text, FRESH), 'N3, F7 the new workspace is a canonical file made from the running app')
  t.eq(madeData.records.map((r) => [r.id, r.type, r.name]), [['ws', 'workspace', FRESH]], 'N3 the new workspace holds no record but ws, with the given name')
  t.ok(typeof madeData.docId === 'string' && /^w_[0-9a-z]{14}$/.test(madeData.docId) && madeData.docId !== dirty.docId, 'N3 the new workspace has a new docId of its own', String(madeData.docId))
  t.eq(madeData.quarantine, [], 'N3 the new workspace has an empty quarantine')
  const afterNew = await page.evaluate(look)
  t.eq([afterNew.status, afterNew.docId, afterNew.content], [dirty.status, dirty.docId, dirty.content], 'N3 the download leaves this tab\'s workspace, docId and state alone')
  b.server.put('/fresh.html', made.text)
  const second = await openApp(await b.newContext(), '/fresh.html', { init: noPickers })
  const empty = await second.evaluate(look)
  t.eq([empty.records, empty.name, empty.docId, empty.build], [['ws'], FRESH, madeData.docId, boot.build], 'N3 the downloaded workspace boots: only ws, the given name, its docId, the same build')
  t.eq([empty.status.state, empty.status.dirty, empty.memory === extractDataText(made.text)], ['unsupported', false, true], 'N3 the downloaded workspace boots clean (unsupported here: no pickers either)')
  t.eq(second.errors, [], 'no console errors in the new workspace')

  // ---- handle-taking methods still work: link ----
  const linked = await page.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    const answer = await window.__t.link(name)
    await window.__t.saved()
    return { answer: answer.state, disk: await window.__t.read(name) }
  }, { html, name: FILE })
  const afterLink = await page.evaluate(look)
  t.eq([linked.answer, afterLink.status.state, afterLink.status.dirty, afterLink.status.fileName], ['linked', 'linked', false, FILE], 'unsupported: file.link(handle) still links, and saves the unsaved edits')
  t.eq(extractDataText(linked.disk), afterLink.memory, 'the linked file holds the data in memory')
  t.eq(afterLink.draftKeys, [], 'K2 the save removed the draft')

  // ---- N1 from a linked page ----
  const linkedCopy = await downloading(page, () => window.planfile.file.downloadCopy())
  t.eq(extractDataText(linkedCopy.value), extractDataText(linked.disk), 'N1 downloadCopy() from a linked, saved page gives the same data as the file on disk')
  t.ok(linkedCopy.value === linked.disk && linkedCopy.text === linked.disk, 'N1, F7 that copy is the file on disk, byte for byte (the file is the built app with this data)')
  t.eq(linkedCopy.name, SAFE_NAME, 'N1 the copy of a linked workspace is still named after the workspace, not the file')
  const moreDisk = await page.evaluate(async (name) => {
    const p = window.planfile
    p.store.tx('more', (tx) => tx.create('card', { list: window.ids.list, title: 'Saved while linked' }))
    await window.__t.saved()
    return window.__t.read(name)
  }, FILE)
  const laterCopy = await downloading(page, () => window.planfile.file.downloadCopy())
  t.ok(laterCopy.value === moreDisk && moreDisk.includes('Saved while linked'), 'N1 after another save the copy again equals the file on disk')

  // ---- unlink returns to unsupported; saveAs({ handle }) needs no picker ----
  const unlinked = await page.evaluate(async () => (await window.planfile.file.unlink()).state)
  t.eq([unlinked, (await page.evaluate(look)).status.fileName], ['unsupported', null], 'unsupported: unlink() returns to unsupported, not unlinked')
  const savedAs = await page.evaluate(async () => {
    const p = window.planfile
    const answer = await p.file.saveAs({ handle: await window.__t.handle('elsewhere.html') })
    return { answer: answer.state, status: p.file.status, disk: await window.__t.read('elsewhere.html'), memory: p.core.serializeData(p.store.data()) }
  })
  t.eq([savedAs.answer, savedAs.status.state, savedAs.status.fileName, savedAs.status.dirty], ['linked', 'linked', 'elsewhere.html', false], 'N2 unsupported: saveAs({ handle }) writes the file and links to it')
  t.ok(isCanonical(savedAs.disk, NAME) && extractDataText(savedAs.disk) === savedAs.memory, 'N2 the file saveAs wrote is the canonical file with the data in memory')
  t.eq(page.errors, [], 'no console errors without pickers')
} catch (err) {
  t.ok(false, 'the no-pickers test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
