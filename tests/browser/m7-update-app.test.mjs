// M7, browser test 21 (spec 16.3): replacing the app in a file (spec 12.3), with the three tools that share its
// code: `file.updateApp` in the app, `update-app` of the command-line tool, and `build.mjs --into` (rule B6).
//   12.3 step 1  refusals: not a Planfile file, a schema older than the data's, an older build without force
//   12.3 step 2  K4: a snapshot of the data is taken before the app is replaced
//   12.3 step 3  the file is the source's shell with this workspace's data text and title; the data stays as it is
//   12.3 step 4  `reload-required`; the new app migrates the data when it boots (V2, K4), and a remembered handle
//                links it again and saves the migrated data (P1, spec 11)
//   P3, V3       until the reload the old app keeps saving into the new shell and never lowers a schema: once the
//                new app has saved, the old page stops writing (W4)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, distDir, fileWith } from '../lib/browser.mjs'
import { emptyData, extractDataText, extractParts, parseDataText, spliceFile } from '../../src/core/format.js'
import { replaceApp } from '../../src/core/upgrade.js'
import { APP_VERSION, SCHEMA } from '../../src/core/version.js'
import { buildHtml } from '../../tools/build.mjs'

const t = suite('m7-update-app')
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUILD = path.join(REPO, 'tools', 'build.mjs')
const CLI = path.join(REPO, 'tools', 'planfile.mjs')
const FILE = 'planfile.html'
const html = distText()
const nextHtml = distText('planfile-next.html')
const app = extractParts(html)
const nextApp = extractParts(nextHtml)

/** The file text with its data block body and its title blanked: the app, and nothing of the workspace. */
const shellOf = (text) => spliceFile(text, '', 'x')
const dataIn = (text) => parseDataText(extractDataText(text))
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
const oneLine = (s) => s.endsWith('\n') && s.indexOf('\n') === s.length - 1
const node = (args, cwd) => spawnSync(process.execPath, args, { encoding: 'utf8', cwd })

// ---- the fixture ----

// The page boots from a workspace file that already has a docId and one entry in quarantine (a transaction cannot
// make one). Everything else is made in the page, through the store.
const DOC = 'w_0mxk3v9q2m7app'
const QUARANTINED = { id: 'c_broken', type: 'card', list: 'l_nowhere', title: 'kept <verbatim> & untouched', due: 'someday', c: '0mxk3v9q200a7fz' }
const seedText = fileWith(html, { ...emptyData(SCHEMA), docId: DOC, quarantine: [QUARANTINED] })
const NAME = 'Upgrade <me> & "keep" ✓'
const NAME2 = NAME + ' (renamed by the old app)'
const TRICKY = 'closing </scr' + 'ipt> tag, <!' + '-- comment, ünïcødé'
const PLAIN = '<!DOCTYPE html>\n<html><head><title>x</title></head><body>hello</body></html>\n'
// The 9999.0.0 app under an older version number: older than the running build, with a schema the migrated data fits.
const olderNext = nextHtml.replace('content="' + nextApp.build + '"', 'content="9998.0.0+' + nextApp.build.split('+')[1] + '"')
const olderNextApp = extractParts(olderNext)
if (!olderNextApp || !olderNextApp.build.startsWith('9998.0.0+') || olderNextApp.schema !== SCHEMA + 1 || app.schema !== SCHEMA || !nextApp.build.startsWith('9999.0.0+')) {
  throw new Error('fixture: dist/planfile.html and dist/planfile-next.html are not the builds this test expects; run both builds')
}

// Runs in every page before its own script: what `ready` said (boot events fire before a test can listen), the
// file as boot left it, and the events that matter here.
const init = () => {
  const seen = { ready: null, atReady: null, events: [] }
  window.__seen = seen
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || typeof value.on !== 'function') return
      value.on('ready', (status) => {
        seen.ready = status
        seen.atReady = window.__t.read('planfile.html').catch(() => null)
      })
      for (const name of ['reload-required', 'app-changed', 'error', 'conflict', 'draft-found', 'storage-unavailable']) {
        value.on(name, (payload) => seen.events.push(name + ':' + ((payload && (payload.reason || payload.code || payload.build)) || '')))
      }
    },
  })
}

// In the page: what the engine and the file say right now.
const look = async (name) => {
  const p = window.planfile
  const text = await window.__t.read(name).catch(() => null)
  const stat = await window.__t.stat(name).catch(() => ({ lastModified: null, size: null }))
  const data = p.store.data()
  return {
    status: p.file.status,
    text,
    stamp: [stat.lastModified, stat.size],
    memory: p.core.serializeData(data),
    records: JSON.parse(JSON.stringify(data.records)),
    quarantine: JSON.parse(JSON.stringify(data.quarantine)),
    problems: p.store.problems.map((x) => [x.where, x.id]),
    app: [p.build, p.version, p.schema],
    title: document.title,
    events: window.__seen.events.slice(),
    snapshots: await p.file.snapshots(),
    draft: p.file.draft,
  }
}

// In the page: call updateApp and say what came of it, and whether the file is byte for byte what it was.
const tryUpdate = async ({ source, options, name }) => {
  const p = window.planfile
  const stat = () => window.__t.stat(name).then((s) => s.lastModified + '/' + s.size, () => 'no file')
  const before = [await window.__t.read(name).catch(() => null), await stat()]
  let outcome
  try {
    outcome = { ok: true, answer: await p.file.updateApp(source, options) }
  } catch (err) {
    outcome = { ok: false, code: err && err.code, error: (err && err.name) + ': ' + (err && err.message) }
  }
  const after = [await window.__t.read(name).catch(() => null), await stat()]
  return { ...outcome, untouched: before[0] === after[0] && before[1] === after[1], status: p.file.status, events: window.__seen.events.slice() }
}

// In the page: the text of one snapshot, read from the database rule K4 names.
const snapshotText = (id) =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('planfile-snapshots')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction('snapshots').objectStore('snapshots').get(id)
      get.onerror = () => {
        db.close()
        reject(get.error)
      }
      get.onsuccess = () => {
        db.close()
        resolve(get.result ? get.result.text : null)
      }
    }
  })

const b = await launch()
let tmp = null
try {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m7-update-'))
  const at = (name) => path.join(tmp, name)
  b.server.put('/planfile.html', seedText)
  const ctx = await b.newContext()
  const old = await openApp(ctx, '/planfile.html', { init })

  // ---- (c) while nothing is linked ----
  const unlinked = await old.evaluate(tryUpdate, { source: nextHtml, name: FILE })
  t.eq([unlinked.ok, unlinked.code, unlinked.status.state, unlinked.events], [false, 'E_STATE', 'unlinked', []], '12.3 updateApp while no file is linked rejects with the PlanfileError code E_STATE; nothing is emitted')

  // ---- a linked workspace with real data, saved by the normal build ----
  const made = await old.evaluate(async ({ name, seedText, wsName, tricky }) => {
    const p = window.planfile
    await window.__t.seed(name, seedText)
    const linked = await window.__t.link(name)
    const ids = p.store.tx('fill', (tx) => {
      tx.update('ws', { name: wsName })
      const board = tx.create('board', { name: 'Roadmap' })
      const other = tx.create('board', { name: 'Backlog' })
      const todo = tx.create('list', { board, name: 'To do' })
      const done = tx.create('list', { board, name: 'Done' })
      const later = tx.create('list', { board: other, name: 'Later' })
      const first = tx.create('card', { list: todo, title: tricky, desc: 'line one\nline two', due: '2027-01-31' })
      const second = tx.create('card', { list: todo, title: 'Second', flavour: 'a field this app does not know' })
      tx.create('card', { list: done, title: 'Third', done: true })
      tx.create('card', { list: later, title: 'Fourth' })
      tx.create('check', { card: first, text: 'a step' })
      tx.create('gadget', { size: 3 }, { id: 'x_gadget' })
      return { todo, done, first, second }
    })
    await window.__t.saved()
    return { linked: linked.state, ids }
  }, { name: FILE, seedText, wsName: NAME, tricky: TRICKY })
  const ids = made.ids
  const w1 = await old.evaluate(look, FILE)
  const count = (records, type) => records.filter((r) => r.type === type).length
  t.eq([made.linked, settled(w1.status), w1.app], ['linked', ['linked', false, false, null], [app.build, APP_VERSION, SCHEMA]], 'the page runs the normal build, linked to its stand-in file, everything saved')
  t.eq(
    [count(w1.records, 'board'), count(w1.records, 'list'), count(w1.records, 'card'), count(w1.records, 'check'), count(w1.records, 'gadget'), w1.records.find((r) => r.id === ids.second).flavour, w1.quarantine, w1.problems],
    [2, 3, 4, 1, 1, 'a field this app does not know', [QUARANTINED], [['quarantine', 'c_broken']]],
    'the workspace holds boards, lists, cards, a checklist item, an unknown type, an unknown field and a quarantine entry',
  )
  t.ok(shellOf(w1.text) === shellOf(html) && extractDataText(w1.text) === w1.memory, 'the file holds the normal build\'s app and the data in memory')

  // ---- (c) a source that is not a Planfile file ----
  for (const [what, source] of [
    ['a plain HTML page', PLAIN],
    ['an empty text', ''],
    ['a value that is not text', null],
    ['the next build without its app script', nextHtml.replace('<script id="planfile-js">', '<script id="other">')],
    ['the next build without its build id', nextHtml.replace('<meta name="planfile-build"', '<meta name="other"')],
  ]) {
    const res = await old.evaluate(tryUpdate, { source, name: FILE })
    t.eq([res.ok, res.code, res.untouched, settled(res.status), res.events], [false, 'E_NOT_PLANFILE', true, ['linked', false, false, null], []], '12.3 step 1: ' + what + ' is refused with E_NOT_PLANFILE; the file is byte-identical')
  }

  // ---- (a) updateApp with the next build ----
  const up = await old.evaluate(tryUpdate, { source: nextHtml, name: FILE })
  const r1 = await old.evaluate(look, FILE)
  t.eq([up.ok, up.answer && settled(up.answer), settled(r1.status)], [true, ['linked', false, false, null], ['linked', false, false, null]], '12.3 updateApp with the next build resolves with the status: linked, nothing unsaved')
  t.eq(r1.events, ['reload-required:app-updated'], '12.3 step 4: reload-required is emitted, once')
  {
    const parts = extractParts(r1.text)
    const disk = dataIn(r1.text)
    const was = dataIn(w1.text)
    t.eq([parts.build, parts.schema], [nextApp.build, SCHEMA + 1], '12.3 step 3: the file now carries the next build\'s build id and schema number')
    t.ok(parts.css === nextApp.css && parts.js === nextApp.js, '12.3 step 3: the css and the js in the file are dist/planfile-next.html\'s')
    t.ok(shellOf(r1.text) === shellOf(nextHtml), '12.3 step 3: every byte outside the data block and the title is the source\'s')
    t.ok(extractDataText(r1.text) === r1.memory, '12.3 step 3: the data block holds this workspace\'s data text, as the app serialises it')
    t.ok(parts.title === NAME && r1.text.includes('<title>Upgrade &lt;me&gt; &amp; &quot;keep&quot; ✓</title>'), '12.3 step 3 (F5): the title is this workspace\'s name, HTML-escaped', parts.title)
    t.ok(r1.text === replaceApp(nextHtml, r1.memory, NAME), '12.3 the file is exactly replaceApp(source, data text, title): the code the CLI and the build share')
    t.eq(disk.schema, SCHEMA, '12.3 step 4: the data in the file is still schema ' + SCHEMA + '; the new app migrates it when it boots')
    t.eq([disk.records, disk.quarantine, disk.docId], [was.records, was.quarantine, DOC], '12.3 the records, the quarantine and the docId in the file are what they were')
    t.eq([disk.rev, disk.savedBy], [was.rev + 1, was.savedBy], 'S1 to S5: the write went through the save path: rev + 1 (F13), saved by this client')
    t.eq(r1.app, [app.build, APP_VERSION, SCHEMA], 'until it is reloaded the page is still the old app')

    // K4: before replacing the app
    const snap = r1.snapshots.find((s) => s.reason === 'update-app')
    const kept = snap ? await old.evaluate(snapshotText, snap.id) : null
    t.eq(r1.snapshots.map((s) => s.reason), ['update-app', 'save'], 'K4 step 2: updateApp took a snapshot (after the one of the first save)')
    t.ok(kept === w1.memory && parseDataText(kept).rev === disk.rev - 1, 'K4 step 2: the snapshot holds the data text from before the write')
    t.ok(snap && snap.docId === DOC && snap.at <= disk.savedAt, 'K4 step 2: the snapshot was taken first: its time is not after the file\'s savedAt', JSON.stringify([snap, disk.savedAt]))
  }

  // ---- (f) the command-line tool, for the same data text and title ----
  const withOldApp = spliceFile(html, extractDataText(r1.text), NAME)
  {
    fs.writeFileSync(at('cli.html'), withOldApp)
    const res = node([CLI, 'update-app', 'cli.html', '--from', path.join(distDir(), 'planfile-next.html')], tmp)
    t.ok(res.status === 0 && res.stderr === '' && withOldApp !== r1.text, 'planfile.mjs update-app <file> --from dist/planfile-next.html exits 0', JSON.stringify(res))
    t.ok(fs.readFileSync(at('cli.html'), 'utf8') === r1.text, '12.3 the CLI\'s update-app gives, for the same data text and title, the very text the app\'s updateApp wrote')
  }
  {
    // B6 with the variant: the build tool gives what replaceApp gives for the app it builds
    fs.writeFileSync(at('into-next.html'), withOldApp)
    const res = node([BUILD, '--test-next', '--into', at('into-next.html')], tmp)
    const builtNext = await buildHtml({ testNext: true })
    t.ok(res.status === 0 && fs.readFileSync(at('into-next.html'), 'utf8') === replaceApp(builtNext.html, extractDataText(r1.text), NAME), 'B6 build.mjs --test-next --into gives the same text for the same data: the built variant with the file\'s data text and title', JSON.stringify(res))
  }

  // ---- (d) before the reload: the old app goes on saving, into the new shell ----
  await old.evaluate(async ({ ids, wsName }) => {
    const p = window.planfile
    p.store.tx('after the update', (tx) => {
      tx.create('card', { list: ids.done, title: 'Made by the old app after updateApp' })
      tx.update(ids.first, { done: true })
      tx.update('ws', { name: wsName })
    })
    await window.__t.saved()
    await window.__t.sleep(1300) // a poll goes by as well
  }, { ids, wsName: NAME2 })
  const r2 = await old.evaluate(look, FILE)
  {
    const disk = dataIn(r2.text)
    t.eq(settled(r2.status), ['linked', false, false, null], 'after updateApp the old page still saves: linked, nothing unsaved')
    t.ok(shellOf(r2.text) === shellOf(nextHtml) && extractParts(r2.text).build === nextApp.build, 'P3 a save by the old app splices into the text on disk: the file still has the NEW app code, byte for byte')
    t.ok(extractDataText(r2.text) === r2.memory && disk.schema === SCHEMA && disk.rev === dataIn(r1.text).rev + 1, 'V3 the data the old app wrote is valid and still schema ' + SCHEMA + ': nothing is downgraded, the new app will migrate it')
    t.ok(disk.records.some((r) => r.title === 'Made by the old app after updateApp') && disk.records.some((r) => r.id === ids.first && r.done === true), 'the change made after updateApp is in the file')
    t.eq([disk.quarantine, disk.records.find((r) => r.id === ids.second).flavour, extractParts(r2.text).title], [[QUARANTINED], 'a field this app does not know', NAME2], 'R1, R8, F5: quarantine and unknown field are still there, and the title follows the rename')
    t.eq(r2.events, ['reload-required:app-updated'], 'the old page\'s own writes raise no app-changed and no second reload-required')
  }

  // ---- (c) an older build: compared with the app in the file ----
  const refused = await old.evaluate(tryUpdate, { source: html, name: FILE })
  t.eq([refused.ok, refused.code, refused.untouched, settled(refused.status)], [false, 'E_OLDER_BUILD', true, ['linked', false, false, null]], '12.3 step 1: a build older than the app now in the file is refused with E_OLDER_BUILD; the file is byte-identical')
  const forced = await old.evaluate(tryUpdate, { source: html, options: { force: true }, name: FILE })
  const r2n = await old.evaluate(look, FILE)
  t.ok(forced.ok && shellOf(r2n.text) === shellOf(html) && r2n.text === replaceApp(html, r2n.memory, NAME2), '12.3 with { force: true } the older build is installed (its schema is not older than the data\'s)', forced.error)
  t.eq([dataIn(r2n.text).records, dataIn(r2n.text).quarantine, dataIn(r2n.text).schema], [dataIn(r2.text).records, [QUARANTINED], SCHEMA], '12.3 the forced replacement kept the data')
  const upAgain = await old.evaluate(tryUpdate, { source: nextHtml, name: FILE })
  const r3 = await old.evaluate(look, FILE)
  t.ok(upAgain.ok && r3.text === replaceApp(nextHtml, r3.memory, NAME2) && dataIn(r3.text).schema === SCHEMA, '12.3 updateApp with the next build again: the file is the next shell with the data, still schema ' + SCHEMA, upAgain.error)
  t.eq(r3.events, ['reload-required:app-updated', 'reload-required:app-updated', 'reload-required:app-updated'], '12.3 step 4: every replacement emitted reload-required')
  t.eq(old.errors, [], 'no console errors in the old page')

  // ---- (b) publish and reload: the 9999.0.0 app boots, migrates, links again and saves ----
  const published = await publish(old, b.server)
  const fresh = await openApp(ctx, '/planfile.html', { init })
  const boot = await fresh.evaluate(async () => ({ ready: window.__seen.ready, atReady: await window.__seen.atReady, meta: document.querySelector('meta[name="planfile-build"]').content }))
  await fresh.evaluate(() => window.__t.saved())
  const r4 = await fresh.evaluate(look, FILE)
  const migrated = r3.records.map((r) => (r.id === 'ws' ? { ...r, note: 'migrated', fu: { ...r.fu, note: r.c.slice(0, 11) + '0mig' } } : r))
  {
    const disk = dataIn(r4.text)
    t.ok(published === r3.text, 'the reload boots from what updateApp left in the file')
    t.eq([r4.app, boot.meta], [[nextApp.build, '9999.0.0', SCHEMA + 1], nextApp.build], 'test 21: the published file boots as the 9999.0.0 app: planfile.build is the next build\'s id')
    t.eq(boot.ready && [boot.ready.state, boot.ready.dirty, boot.ready.fileName], ['linked', true, FILE], 'P1, spec 11: at `ready` the remembered handle is linked again (the boot text equals the file) and the workspace is dirty from the migration')
    t.ok(boot.atReady === r3.text, 'spec 11: boot wrote nothing: at `ready` the file is still what updateApp left')
    t.eq(r4.records, migrated, 'test 21 (V2, V1): the store shows the same records plus the migration\'s note on ws, stamped by 0mig')
    t.eq([r4.quarantine, r4.problems, r4.title], [[QUARANTINED], [['quarantine', 'c_broken']], NAME2], 'V3, R1, R8: quarantine, problems and title came through the new app unchanged')
    t.eq(settled(r4.status), ['linked', false, false, null], 'the migrated data is saved through the remembered handle: linked, nothing unsaved')
    t.eq([disk.schema, disk.records, disk.rev, disk.docId], [SCHEMA + 1, migrated, dataIn(r3.text).rev + 1, DOC], 'the file now holds the migrated data: schema ' + (SCHEMA + 1) + ', the note on ws, rev + 1')
    t.ok(extractDataText(r4.text) === r4.memory && shellOf(r4.text) === shellOf(nextHtml), 'P3 the save of the migrated data left the new app code as it was')
    const snap = r4.snapshots.find((s) => s.reason === 'migration')
    const kept = snap ? await fresh.evaluate(snapshotText, snap.id) : null
    t.ok(kept === extractDataText(r3.text), 'K4 a snapshot of the schema-' + SCHEMA + ' data text was taken before the migration', JSON.stringify(r4.snapshots.map((s) => s.reason)))
    t.eq([r4.events, fresh.errors], [[], []], 'test 21: the new app boots without console errors and asks for nothing')
  }

  // ---- (d) once the new app has saved, the old page stops writing (W4) ----
  await old.evaluate(() => window.__t.until(() => window.planfile.file.status.state === 'readonly-newer', 5000, 'the old page notices the newer schema').catch(() => null))
  const stale = await old.evaluate(look, FILE)
  t.eq([stale.status.state, stale.status.error && stale.status.error.code, stale.events.slice(3)], ['readonly-newer', 'E_NEWER_SCHEMA', ['reload-required:newer-schema']], 'W4 the old page sees schema ' + (SCHEMA + 1) + ' in its file: readonly-newer, and reload-required again')
  t.ok(stale.text === r4.text && stale.stamp[0] === r4.stamp[0], 'W4 the old page wrote nothing over the migrated file')

  // ---- (b) a second reload is clean ----
  await publish(fresh, b.server)
  await fresh.close()
  const again = await openApp(ctx, '/planfile.html', { init })
  const boot2 = await again.evaluate(() => window.__seen.ready)
  await again.evaluate(() => window.__t.sleep(1500)) // time for a save and a poll, if there were anything to do
  const r5 = await again.evaluate(look, FILE)
  t.eq([boot2 && [boot2.state, boot2.dirty], settled(r5.status), r5.app[0]], [['linked', false], ['linked', false, false, null], nextApp.build], 'a second reload links again and is not dirty')
  t.ok(r5.text === r4.text && r5.stamp[0] === r4.stamp[0] && r5.stamp[1] === r4.stamp[1], 'S7 the second reload writes nothing: the file is byte-identical and its lastModified is unchanged')
  t.eq([r5.memory === extractDataText(r4.text), r5.records, r5.draft, r5.events, again.errors], [true, migrated, null, [], []], 'the second reload holds the migrated data, has no draft, no events and no console errors')

  // ---- (d) a change made in the old page after that is kept as a draft, not written ----
  const late = await old.evaluate(async ({ ids, name, doc }) => {
    const p = window.planfile
    p.store.tx('too late', (tx) => tx.create('card', { list: ids.todo, title: 'Made by the old app after the new app saved' }))
    const save = await p.file.saveNow().then(() => 'resolved', (err) => err.code)
    const update = await p.file.updateApp('whatever').then(() => 'resolved', (err) => err.code)
    const drafted = await window.__t.until(() => (localStorage.getItem('planfile:draft:' + doc) || '').includes('after the new app saved'), 3000, 'the draft').then(() => true, () => false)
    await window.__t.sleep(1300)
    const stat = await window.__t.stat(name)
    return { save, update, drafted, state: p.file.status.state, dirty: p.file.status.dirty, text: await window.__t.read(name), stamp: [stat.lastModified, stat.size] }
  }, { ids, name: FILE, doc: DOC })
  t.eq([late.save, late.update, late.state, late.dirty], ['E_READONLY', 'E_READONLY', 'readonly-newer', true], 'V3 an older app never writes a newer schema: in the old page saveNow() and updateApp() reject with E_READONLY')
  t.ok(late.text === r4.text && late.stamp[0] === r4.stamp[0] && late.stamp[1] === r4.stamp[1], 'V3, W4 the old page\'s late change did not touch the file: it still holds the new app and the migrated data')
  t.ok(late.drafted, 'W4, K1 the late change is kept as a draft under planfile:draft:<docId>: nothing is lost')
  t.eq(old.errors, [], 'no console errors in the old page, to the end')

  // ---- (c) from the 9999.0.0 page, whose data is schema 2 ----
  for (const [what, source, options, code] of [
    ['the normal build (its schema is older than the data\'s; that check comes before the build check)', html, undefined, 'E_NEWER_SCHEMA'],
    ['the normal build with { force: true } (force never overrides the schema check)', html, { force: true }, 'E_NEWER_SCHEMA'],
    ['a build older than the running one, schema ' + (SCHEMA + 1) + ', without force', olderNext, undefined, 'E_OLDER_BUILD'],
    ['a plain HTML page, even with { force: true }', PLAIN, { force: true }, 'E_NOT_PLANFILE'],
  ]) {
    const res = await again.evaluate(tryUpdate, { source, options, name: FILE })
    t.eq([res.ok, res.code, res.untouched, settled(res.status), res.events], [false, code, true, ['linked', false, false, null], []], '12.3 step 1, from the 9999.0.0 page: ' + what + ' is refused with ' + code + '; the file is byte-identical')
  }
  await again.evaluate(() => window.__t.sleep(1300))
  const r6 = await again.evaluate(look, FILE)
  t.ok(r6.text === r4.text && r6.stamp[0] === r4.stamp[0] && r6.snapshots.length === r5.snapshots.length, '12.3 a refused updateApp writes nothing later either, and takes no snapshot')
  t.eq(again.errors, [], 'a refused updateApp is not a console error')

  // ---- (e) build.mjs --into on a copy of the saved file, then served ----
  // The copy holds the 9999.0.0 app and schema-1 data (what updateApp left), so the current build is older: --force.
  {
    fs.writeFileSync(at('into.html'), r3.text)
    const no = node([BUILD, '--into', at('into.html')], tmp)
    t.ok(no.status === 1 && oneLine(no.stderr) && no.stderr.includes('E_OLDER_BUILD') && fs.readFileSync(at('into.html'), 'utf8') === r3.text, 'B6 build.mjs --into refuses to put an older build into the saved file: exit 1, one line, file untouched', JSON.stringify(no))
    const yes = node([BUILD, '--into', at('into.html'), '--force'], tmp)
    const current = await buildHtml()
    const text = fs.readFileSync(at('into.html'), 'utf8')
    t.ok(yes.status === 0 && oneLine(yes.stdout) && yes.stdout.includes(nextApp.build + ' → ' + current.build), 'B6 build.mjs --into --force exits 0 and names the old and the new build', JSON.stringify(yes))
    t.ok(text !== r3.text && text === replaceApp(current.html, extractDataText(r3.text), NAME2), 'B6 the file is now the current build with the copy\'s data text and title')
    t.eq(fs.readdirSync(tmp).sort(), ['cli.html', 'into-next.html', 'into.html'], 'B6, C1 neither tool left a temp file')

    b.server.put('/into.html', text)
    const served = await openApp(await b.newContext(), '/into.html', { init })
    const seen = await served.evaluate(look, 'into.html')
    t.eq(seen.app, [current.build, APP_VERSION, SCHEMA], 'B6 the file made by --into boots with the current build id')
    t.eq([seen.records, seen.quarantine, seen.problems, seen.title], [r3.records, [QUARANTINED], [['quarantine', 'c_broken']], NAME2], 'B6 it boots with the same data: records, quarantine, problems and title')
    t.eq([seen.memory === extractDataText(r3.text), settled(seen.status), seen.events, served.errors], [true, ['unlinked', false, false, null], [], []], 'B6 it boots clean: the data text is unchanged, nothing is dirty, no console errors')
  }
} catch (err) {
  t.ok(false, 'the update-app test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
}
t.done()
