// M6: rules N2, N3, N4 (spec 10.7) and P3 (spec 10.3), through the handle-taking forms of the picker methods.
//   P3   linking and saving never change the app code in the file: a stand-in file whose CSS and build id
//        differ from the running app keeps both, byte for byte; only the data block and the title change
//   N2   saveAs({ handle }) writes the canonical file (renderFile of the running app's parts and the current
//        data) and links to it; with { separate: true } the copy gets a new docId and the original keeps its own
//   N3   newWorkspace(name, { handle }) writes an empty workspace with a new docId, loads it and links to it;
//        the previous workspace's file is untouched and its unsaved work is drafted (K1). Without a picker and
//        without a handle it downloads the new file instead.
//   N4   mergeFrom(handle or text) merges a diverged copy of the same workspace: a snapshot first (K4), fields
//        by stamp (G2), numbers repaired (R14), one change with origin merge, the result saved; another docId
//        rejects with E_DIFFERENT_DOC, a text that is no workspace with E_NOT_PLANFILE, and neither changes
//        anything
import fs from 'node:fs'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, renderFile, spliceFile } from '../../src/core/format.js'

const t = suite('m6-new-files')
const html = distText()
const nextHtml = distText('planfile-next.html')
const app = extractParts(html) // what the running app captures from its own page at boot (spec 6.2)
const FILE = 'planfile.html'

/** The file text with its data block body and its title blanked: the app, which no link or save may change. */
const shellOf = (text) => spliceFile(text, '', 'x')
const dataOf = (text) => parseDataText(extractDataText(text))
const liveCards = (data) => data.records.filter((r) => r.type === 'card' && r.deleted !== true)
const titlesOf = (data) => liveCards(data).map((r) => r.title).sort()
const titlesIn = (text) => titlesOf(dataOf(text))
const settled = (s) => [s.state, s.fileName, s.dirty, s.saving, s.error]
/** The canonical file (spec 6.2) of the running app for a title and a data text. */
const canonical = (title, dataText) => renderFile({ css: app.css, js: app.js, build: app.build, schema: app.schema, title, dataText })
/** The effective stamp of a field of a record in parsed data. */
const stampIn = (data, id, field) => {
  const rec = data.records.find((r) => r.id === id)
  return (rec.fu && rec.fu[field]) || rec.c
}

// A file with the same data and another app: a comment at the start of the CSS block and another build id.
const CSS_OPEN = '<style id="planfile-css">'
const CSS_MARK = '/* a stand-in: not the CSS of the running app */'
const OTHER_BUILD = '0.0.9+0123456789ab'
const BUILD_META = '<meta name="planfile-build" content="' + OTHER_BUILD + '">'
function withOtherApp(text) {
  const at = text.indexOf(CSS_OPEN) + CSS_OPEN.length
  return (text.slice(0, at) + CSS_MARK + text.slice(at)).replace('content="' + app.build + '"', 'content="' + OTHER_BUILD + '"')
}

// Runs in every page before the app boots: listeners, and the small readers and writers the steps below share.
function init() {
  window.heard = [] // the origin of every change event
  window.appChanged = 0 // app-changed events
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || !value.store) return
      value.on('change', (e) => window.heard.push(e.origin))
      value.on('app-changed', () => window.appChanged++)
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
    fill: (titles) =>
      store().tx('fill', (tx) => {
        const board = tx.create('board', { name: 'Board' })
        const list = tx.create('list', { board, name: 'List' })
        return titles.map((title) => tx.create('card', { list, title }))
      }),
    /** The code a promise rejects with, or 'resolved'. */
    code: (promise) => promise.then(() => 'resolved', (err) => (err && err.code) || String(err)),
    /** K4: the data text a snapshot holds, read from the IndexedDB database `planfile-snapshots`. */
    snapshotText: (id) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open('planfile-snapshots')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const asking = db.transaction('snapshots').objectStore('snapshots').get(id)
          asking.onerror = () => reject(asking.error)
          asking.onsuccess = () => {
            db.close()
            resolve(asking.result ? asking.result.text : null)
          }
        }
      }),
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
    build: p.build,
    docId: p.store.docId,
    name: p.store.get('ws').name || null,
    seq: p.store.get('ws').cardSeq || 0,
    ids: p.store.data().records.map((r) => r.id),
    key: p.store.contentKey(),
    version: p.store.version,
    memory: p.core.serializeData(p.store.data()),
    cards: p.store.list('card').map((c) => c.title).sort(),
    undo: [p.store.canUndo, p.store.canRedo],
    draft: p.file.draft,
    drafts,
    files,
    heard: window.heard.slice(),
    appChanged: window.appChanged,
    journal: p.journal.map((j) => ({ id: j.id, field: j.field, kept: j.kept, discarded: j.discarded, source: j.source })),
    snapshots: (await p.file.snapshots()).map((s) => ({ id: s.id, reason: s.reason, size: s.size })),
  }
}

const b = await launch()
try {
  // ================= P3: a stand-in file with another app =================
  const ctx = await b.newContext()
  const standIn = withOtherApp(html)
  const NAME = 'Kept & <sound>'
  const page = await openApp(ctx, '/planfile.html', { init })
  const link = await page.evaluate(async ({ name, text }) => {
    await window.__t.seed(name, text)
    const answer = await window.__t.link(name)
    return { answer, untouched: (await window.__t.read(name)) === text }
  }, { name: FILE, text: standIn })
  t.ok(extractDataText(standIn) === extractDataText(html) && standIn !== html && extractParts(standIn).build === OTHER_BUILD && extractParts(standIn).css === CSS_MARK + app.css, 'P3 setup: the stand-in holds the same data text and differs in its CSS block and its build id')
  t.eq([[link.answer.state, link.answer.fileName, link.answer.dirty], link.untouched], [['linked', FILE, false], true], 'P3 a file whose build differs from the running app links normally, and linking writes nothing')
  await page.evaluate(async (name) => {
    window.planfile.store.tx('name', (tx) => tx.update('ws', { name }))
    window.x.fill(['One', 'Two'])
    await window.__t.saved()
    window.x.add('Three') // a second save, onto the text the first one wrote
    await window.__t.saved()
  }, NAME)
  const kept = await page.evaluate(look, [FILE])
  const keptParts = extractParts(kept.files[FILE])
  t.eq([settled(kept.status), dataOf(kept.files[FILE]).rev, titlesIn(kept.files[FILE])], [['linked', FILE, false, false, null], 2, ['One', 'Three', 'Two']], 'P3 setup: two saves went into the stand-in')
  t.ok(kept.files[FILE] === spliceFile(standIn, kept.memory, NAME), 'P3 after linking and saving, only the data block and the title of the file have changed')
  t.ok(shellOf(kept.files[FILE]) === shellOf(standIn) && shellOf(kept.files[FILE]) !== shellOf(html), 'P3 the app code in the file is the stand-in\'s, byte for byte, not the running app\'s')
  t.eq([keptParts.css === CSS_MARK + app.css, kept.files[FILE].includes(BUILD_META), keptParts.build, keptParts.js === app.js], [true, true, OTHER_BUILD, true], 'P3 the altered CSS and the altered build meta are still in the file')
  t.eq([keptParts.title, kept.build, kept.appChanged], [NAME, app.build, 0], 'F5, P3 the title is the workspace name; the running app keeps its own build id and reports no app change')

  // ================= N2: saveAs({ handle }) =================
  const docId = kept.docId
  const saveAs = await page.evaluate(async (name) => {
    const p = window.planfile
    const handle = await window.__t.handle(name)
    const empty = (await window.__t.read(name)) === ''
    window.x.add('Unsaved at save-as')
    return { empty, dirty: p.file.status.dirty, answer: await p.file.saveAs({ handle }) } // in the turn of the change
  }, 'copy.html')
  const copied = await page.evaluate(look, [FILE, 'copy.html'])
  t.eq([saveAs.empty, saveAs.dirty, settled(saveAs.answer)], [true, true, ['linked', 'copy.html', false, false, null]], 'N2 saveAs({ handle }) to an empty file resolves linked to that file, clean')
  t.ok(copied.files['copy.html'] === canonical(NAME, copied.memory), 'N2 the file is the canonical file: renderFile of the running app\'s parts and the current data')
  t.ok(shellOf(copied.files['copy.html']) === shellOf(html) && !copied.files['copy.html'].includes(CSS_MARK), '6.2 the canonical file carries the running app, not the app of the file that was linked before')
  t.eq([copied.docId, dataOf(copied.files['copy.html']).docId, titlesIn(copied.files['copy.html'])], [docId, docId, ['One', 'Three', 'Two', 'Unsaved at save-as']], 'N2 the same docId, and the current data including what was not saved yet')
  t.ok(copied.files[FILE] === kept.files[FILE], 'N2 the file that was linked before is left as it was')
  await page.evaluate(async () => {
    window.x.add('After save-as')
    await window.__t.saved()
    await window.__t.sleep(1200) // a poll goes by as well
  })
  const onCopy = await page.evaluate(look, [FILE, 'copy.html'])
  t.eq([settled(onCopy.status), titlesIn(onCopy.files['copy.html']).includes('After save-as'), onCopy.files['copy.html'] === canonical(NAME, onCopy.memory)], [['linked', 'copy.html', false, false, null], true, true], 'N2 the page is linked to the new file: a further edit is saved there')
  t.ok(onCopy.files[FILE] === kept.files[FILE], 'N2 a further edit is not saved into the old file')

  // ================= N2: saveAs({ separate: true, handle }) =================
  const separate = await page.evaluate(async (name) => {
    const handle = await window.__t.handle(name)
    window.x.add('Unsaved at separate')
    return window.planfile.file.saveAs({ separate: true, handle })
  }, 'separate.html')
  const apart = await page.evaluate(look, [FILE, 'copy.html', 'separate.html'])
  const apartData = dataOf(apart.files['separate.html'])
  t.eq(settled(separate), ['linked', 'separate.html', false, false, null], 'N2 separate: resolves linked to the copy, clean')
  t.ok(typeof apart.docId === 'string' && apart.docId !== docId && apartData.docId === apart.docId, 'N2 separate: the copy gets a new docId, in the file and in memory', docId + ' / ' + apart.docId + ' / ' + apartData.docId)
  t.ok(apart.files['separate.html'] === canonical(NAME, apart.memory), 'N2 separate: the copy is the canonical file of the current data')
  t.eq(titlesOf(apartData), ['After save-as', 'One', 'Three', 'Two', 'Unsaved at save-as', 'Unsaved at separate'], 'N2 separate: the copy holds the whole workspace, including what was not saved yet')
  t.ok(apart.files['copy.html'] === onCopy.files['copy.html'] && dataOf(apart.files['copy.html']).docId === docId, 'N2 separate: the original file keeps its docId and its content')
  await page.evaluate(async () => {
    window.x.add('After separate')
    await window.__t.saved()
    await window.__t.sleep(1200)
  })
  const onSeparate = await page.evaluate(look, [FILE, 'copy.html', 'separate.html'])
  t.eq([settled(onSeparate.status), titlesIn(onSeparate.files['separate.html']).includes('After separate'), dataOf(onSeparate.files['separate.html']).docId], [['linked', 'separate.html', false, false, null], true, apart.docId], 'N2 separate: later edits go to the copy')
  t.ok(onSeparate.files['copy.html'] === onCopy.files['copy.html'] && onSeparate.files[FILE] === kept.files[FILE], 'N2 separate: later edits go to the copy only: the original and the first file are untouched')
  t.eq([onSeparate.drafts, page.errors], [{}, []], 'no draft is left behind and there are no console errors')

  // ================= N3: newWorkspace(name, { handle }) =================
  // A page that booted from a saved workspace file (it has a docId), linked to it.
  const saved = onCopy.files['copy.html']
  const ctx3 = await b.newContext()
  b.server.put('/planfile.html', saved)
  const old = await openApp(ctx3, '/planfile.html', { init })
  const fresh = await old.evaluate(async ({ name, text, target }) => {
    const p = window.planfile
    await window.__t.seed(name, text)
    await window.__t.link(name)
    window.x.add('Saved before')
    await window.__t.saved()
    const oldText = await window.__t.read(name)
    const handle = await window.__t.handle(target)
    window.heard.length = 0
    window.x.add('Unsaved before new')
    const pending = p.file.newWorkspace('Brand new', { handle }) // in the turn of the change
    const atCall = { dirty: p.file.status.dirty, undo: p.store.canUndo }
    return { oldText, atCall, answer: await pending }
  }, { name: FILE, text: saved, target: 'fresh.html' })
  const born = await old.evaluate(look, [FILE, 'fresh.html'])
  const bornData = dataOf(born.files['fresh.html'])
  const oldKey = 'planfile:draft:' + docId
  const parked = born.drafts[oldKey]
  t.eq([fresh.atCall, settled(fresh.answer)], [{ dirty: true, undo: true }, ['linked', 'fresh.html', false, false, null]], 'N3 newWorkspace(name, { handle }) resolves linked to the new file, clean')
  t.eq([born.name, born.ids, born.cards], ['Brand new', ['ws'], []], 'N3 the page now shows an empty workspace with that name')
  t.ok(typeof born.docId === 'string' && born.docId !== docId && bornData.docId === born.docId, 'N3 the new workspace has a new docId, in the file and in memory', docId + ' / ' + born.docId)
  t.eq([bornData.records.map((r) => [r.id, r.type, r.name]), bornData.quarantine], [[['ws', 'workspace', 'Brand new']], []], 'N3 the file holds an empty workspace named as asked')
  t.ok(born.files['fresh.html'] === canonical('Brand new', born.memory), 'N3 the file is the canonical file of the running app with that empty workspace')
  t.eq([born.heard, born.undo], [['local', 'load'], [false, false]], 'N3 the workspace was replaced by one change with origin load, and undo is cleared')
  t.ok(born.files[FILE] === fresh.oldText && !titlesIn(born.files[FILE]).includes('Unsaved before new'), 'N3 the previous workspace\'s file is untouched')
  t.eq(Object.keys(born.drafts), [oldKey], 'N3, K1 the previous workspace\'s unsaved work is kept as a draft under its own key')
  t.eq(parked && [parseDataText(parked.text).docId, titlesOf(parseDataText(parked.text)).includes('Unsaved before new'), titlesOf(parseDataText(parked.text)).includes('Saved before')], [docId, true, true], 'N3, K1 the draft holds the previous workspace with the unsaved card')
  t.eq(born.draft, null, 'K3 the old workspace\'s draft is not offered to the new workspace')
  await old.evaluate(async () => {
    window.x.fill(['First card of the new workspace'])
    await window.__t.saved()
  })
  const grown = await old.evaluate(look, [FILE, 'fresh.html'])
  t.eq([titlesIn(grown.files['fresh.html']), dataOf(grown.files['fresh.html']).docId, grown.files[FILE] === fresh.oldText], [['First card of the new workspace'], born.docId, true], 'N3 later edits are saved into the new file, never into the previous one')
  t.eq(old.errors, [], 'no console errors while making a new workspace')

  // ---- N3 without a picker: the new workspace is a download, and this page keeps its own ----
  const bare = await openApp(await b.newContext(), '/planfile.html', { init: '(' + init + ')(); delete window.showOpenFilePicker; delete window.showSaveFilePicker' })
  const downloading = bare.waitForEvent('download', { timeout: 5000 })
  const offline = await bare.evaluate(async () => {
    const p = window.planfile
    const before = { state: p.file.status.state, key: p.store.contentKey(), version: p.store.version }
    const text = await p.file.newWorkspace('Offline')
    return { before, text, after: { state: p.file.status.state, key: p.store.contentKey(), version: p.store.version }, heard: window.heard.slice() }
  })
  const download = await downloading
  const downloaded = fs.readFileSync(await download.path(), 'utf8')
  const offlineData = dataOf(offline.text)
  t.eq([offline.before.state, offline.after, offline.heard], ['unsupported', offline.before, []], 'N3 with no picker: the page keeps its own workspace and state')
  t.eq([download.suggestedFilename(), downloaded === offline.text], ['Offline.html', true], 'N3 with no picker: the new workspace is downloaded instead, named after it')
  t.ok(offline.text === canonical('Offline', extractDataText(offline.text)), 'N3 with no picker: the download is a canonical file of the running app')
  t.eq([offlineData.records.map((r) => [r.id, r.name]), typeof offlineData.docId], [[['ws', 'Offline']], 'string'], 'N3 with no picker: it holds an empty workspace with that name and a docId')
  t.eq(bare.errors, [], 'no console errors without pickers')

  // ================= N4: mergeFrom(handle or text) =================
  // "Mine" is the linked workspace; "theirs" is the conflict copy a sync tool leaves beside it: the same docId,
  // made on another device (another context) from the same saved file.
  for (const mode of ['handle', 'text']) {
    const n = (name) => 'N4 (' + mode + '): ' + name
    const mineCtx = await b.newContext()
    const theirsCtx = await b.newContext()
    b.server.put('/planfile.html', html)
    const mine = await openApp(mineCtx, '/planfile.html', { init })
    const ids = await mine.evaluate(async ({ name, text }) => {
      await window.__t.seed(name, text)
      await window.__t.link(name)
      window.planfile.store.tx('name', (tx) => tx.update('ws', { name: 'Shared' }))
      const [one, two, three] = window.x.fill(['One', 'Two', 'Three'])
      await window.__t.saved()
      return { one, two, three }
    }, { name: FILE, text: html })
    const common = await publish(mine, b.server) // both devices have this file
    // mine, first: a title that theirs is about to overrule
    await mine.evaluate(async () => {
      window.x.set('Three', { title: 'Three (mine, earlier)' })
      await window.__t.saved()
    })
    // theirs: an extra card (it takes number 4), two titles and a description
    const theirs = await openApp(theirsCtx, '/planfile.html', { init })
    const theirText = await theirs.evaluate(async ({ name, text }) => {
      await window.__t.seed(name, text)
      await window.__t.link(name)
      window.x.set('Three', { title: 'Three (theirs, later)' })
      window.x.set('One', { title: 'One (theirs, earlier)' })
      window.x.set('Two', { desc: 'their notes' })
      window.x.add('Theirs')
      await window.__t.saved()
      return window.__t.read(name)
    }, { name: FILE, text: common })
    await theirsCtx.close()
    // mine, later: the other title again, and an extra card that takes number 4 as well
    await mine.evaluate(async ({ name, text }) => {
      window.x.set('One', { title: 'One (mine, later)' })
      window.x.add('Mine')
      await window.__t.saved()
      await window.__t.seed(name, text) // the conflict copy arrives beside the linked file
    }, { name: 'planfile (conflict).html', text: theirText })
    const before = await mine.evaluate(look, [FILE])
    const mineData = dataOf(before.files[FILE])
    const theirData = dataOf(theirText)
    const numOf = (data, title) => (liveCards(data).find((r) => r.title === title) || {}).num
    t.ok(theirData.docId === mineData.docId && typeof mineData.docId === 'string' && extractDataText(theirText) !== extractDataText(before.files[FILE]), n('setup: the conflict copy has the same docId and other content'))
    t.eq([numOf(mineData, 'Mine'), numOf(theirData, 'Theirs'), before.seq], [4, 4, 4], n('setup: each side made a card, and both cards got number 4'))
    t.ok(stampIn(mineData, ids.one, 'title') > stampIn(theirData, ids.one, 'title') && stampIn(mineData, ids.three, 'title') < stampIn(theirData, ids.three, 'title'), n('setup: "One" was retitled later here, "Three" later there'))

    const merge = await mine.evaluate(async ({ mode, name }) => {
      const p = window.planfile
      const source = mode === 'handle' ? await window.__t.handle(name) : await window.__t.read(name)
      window.heard.length = 0
      const answer = await p.file.mergeFrom(source)
      const atReturn = { heard: window.heard.slice(), cards: p.store.list('card').map((c) => c.title).sort() }
      await window.__t.saved()
      return { answer, atReturn }
    }, { mode, name: 'planfile (conflict).html' })
    const after = await mine.evaluate(look, [FILE, 'planfile (conflict).html'])
    const afterData = dataOf(after.files[FILE])
    const ALL = ['Mine', 'One (mine, later)', 'Theirs', 'Three (theirs, later)', 'Two']
    const taken = after.snapshots.filter((s) => !before.snapshots.some((old) => old.id === s.id))
    const snapshotText = taken.length === 1 ? await mine.evaluate((id) => window.x.snapshotText(id), taken[0].id) : null
    const firstMade = stampIn(mineData, liveCards(mineData).find((r) => r.title === 'Mine').id, 'num') < stampIn(theirData, liveCards(theirData).find((r) => r.title === 'Theirs').id, 'num') ? 'Mine' : 'Theirs'
    t.eq(merge.atReturn.cards, ALL, n('the store has both sides\' cards, and each title is the one with the later stamp (G2)'))
    t.eq(liveCards(afterData).find((r) => r.id === ids.two).desc, 'their notes', n('a field only the copy wrote is taken from the copy (G2)'))
    t.eq(merge.atReturn.heard.filter((o) => o === 'merge').length, 1, n('one change event with origin merge'))
    t.eq(merge.atReturn.heard, ['merge', 'maintenance'], n('the number repair that follows the merge is its own maintenance change (R14)'))
    t.eq([liveCards(afterData).map((r) => r.num).sort(), numOf(afterData, firstMade), numOf(afterData, firstMade === 'Mine' ? 'Theirs' : 'Mine'), after.seq], [[1, 2, 3, 4, 5], 4, 5, 5], n('R14 card numbers are unique again: the card made first keeps 4, the other takes cardSeq + 1'))
    t.eq([taken.map((s) => s.reason), snapshotText === before.memory], [['merge'], true], n('K4 a snapshot of the data as it was before the merge was taken first'))
    t.eq([typeof merge.answer.changes, merge.answer.conflicts], ['number', 1], n('mergeFrom() resolves { changes, conflicts }'))
    t.eq(after.journal, [{ id: ids.three, field: 'title', kept: 'Three (theirs, later)', discarded: 'Three (mine, earlier)', source: 'merge' }], n('G12 the value in memory that lost is in the conflict journal'))
    t.eq([settled(after.status), extractDataText(after.files[FILE]) === after.memory, titlesOf(afterData), afterData.rev], [['linked', FILE, false, false, null], true, ALL, mineData.rev + 1], n('the merged result is saved to the linked file'))
    t.ok(after.files['planfile (conflict).html'] === theirText, n('the copy that was merged in is not written'))

    // ---- another workspace, and things that are no workspace: rejected, nothing changes ----
    const otherDoc = theirText.replace('"docId":"' + theirData.docId + '"', '"docId":"w_someoneelse00001"').replace('"title":"Theirs"', '"title":"Zzz from another workspace"')
    const strangers = [
      ['other.html', otherDoc, 'E_DIFFERENT_DOC', 'a copy with a different docId'],
      ['notes.html', '<!DOCTYPE html>\n<html lang="en">\n<head>\n<title>Notes</title>\n</head>\n<body>\n<p>Not a workspace.</p>\n</body>\n</html>\n', 'E_NOT_PLANFILE', 'a text that is not a Planfile file'],
      ['notes.txt', 'Buy milk. Call the plumber.', 'E_NOT_PLANFILE', 'a plain text'],
      ['next.html', nextHtml, 'E_NEWER_SCHEMA', 'a file with a newer schema'],
    ]
    const codes = await mine.evaluate(async ({ mode, strangers }) => {
      window.heard.length = 0
      const out = []
      for (const [name, text] of strangers) {
        await window.__t.seed(name, text)
        out.push(await window.x.code(window.planfile.file.mergeFrom(mode === 'handle' ? await window.__t.handle(name) : text)))
      }
      await window.__t.sleep(600) // longer than the save delay: nothing may be on its way to the file
      return out
    }, { mode, strangers })
    const unmoved = await mine.evaluate(look, [FILE])
    t.ok(dataOf(otherDoc).docId === 'w_someoneelse00001' && titlesIn(otherDoc).includes('Zzz from another workspace'), n('setup: the foreign copy has another docId and something to merge'))
    t.eq(codes, strangers.map((s) => s[2]), n('a different docId rejects with E_DIFFERENT_DOC, no workspace with E_NOT_PLANFILE, a newer schema with E_NEWER_SCHEMA'))
    t.eq([unmoved.version, unmoved.key, unmoved.heard, settled(unmoved.status), unmoved.journal.length], [after.version, after.key, [], ['linked', FILE, false, false, null], 1], n('a rejected mergeFrom() changes nothing in memory'))
    t.eq([unmoved.files[FILE] === after.files[FILE], unmoved.snapshots.length], [true, after.snapshots.length], n('a rejected mergeFrom() writes nothing and takes no snapshot'))
    t.eq(mine.errors, [], n('no console errors'))
    await mineCtx.close()
  }
} catch (err) {
  t.ok(false, 'the new-files test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
