// M6, browser test 16 (spec 16.3): a newer schema on disk. Rule W4, rows 1 and 2 of the linking table (10.3), and
// what follows from them: V3 (an older app never writes a newer schema), K1 and K3 (the unsaved work survives as a
// draft and the newer app merges it back).
//   a. link() to a file whose data is one schema ahead rejects with E_NEWER_SCHEMA; nothing changes.
//   b. link() to a file that is not a Planfile file rejects with E_NOT_PLANFILE; nothing changes.
//   c. A linked file that becomes one schema ahead (another tab replaced the app and the new app saved): saving
//      stops, `readonly-newer`, `reload-required`, the unsaved change is kept as a draft, the file is never
//      written by this tab again, saveNow() refuses. A tab with nothing unsaved just stops and drafts nothing.
//   d. After a reload from that file the page is the newer app. It offers the draft, and restoreDraft() migrates
//      the old-schema draft and merges it into the migrated data without losing either side.
// The tab of c and d booted from the pristine file, without a docId: its draft is found after the reload because
// the draft's key follows the file (K1 as amended, DECISIONS 29).
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { makeStamp, stampTime } from '../../src/core/clock.js'
import { emptyData, extractDataText, extractParts, parseDataText, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'
import { nextMigration } from '../lib/next-migration.js'

const t = suite('m6-newer-on-disk')
const html = distText()
const nextHtml = distText('planfile-next.html') // rule B5: version 9999.0.0, SCHEMA + 1, the test migration
const NEXT = SCHEMA + 1
const FILE = 'planfile.html'
const WORKSPACE = 'Newer on disk'

const dataOf = (text) => parseDataText(extractDataText(text))
const shellOf = (text) => spliceFile(text, '', 'x')
const cardsIn = (data) => data.records.filter((r) => r.type === 'card' && r.deleted !== true)
const settled = (s) => [s.state, s.dirty, s.saving, s.error]

/** A stamp later than every stamp in the data, from a client of its own. */
function newerStamp(data) {
  let high = typeof data.hlc === 'string' ? data.hlc : ''
  for (const rec of data.records) {
    if (rec.c > high) high = rec.c
    for (const k of Object.keys(rec.fu || {})) if (rec.fu[k] > high) high = rec.fu[k]
  }
  return makeStamp(stampTime(high) + 1, 0, 'next')
}

// Files that link() must refuse. [name, text, what it is, the code, the row of the table in 10.3]
const foreignBlock = (schema) => '{"format":"something","schema":' + schema + ',"records":[],"quarantine":[]}'
const REFUSED = [
  ['next-seed.html', nextHtml, 'the freshly built --test-next file (schema ' + NEXT + ', no docId)', 'E_NEWER_SCHEMA', 2],
  ['next-other.html', fileWith(nextHtml, { ...emptyData(NEXT), docId: 'w_0someoneelse000' }), 'a schema ' + NEXT + ' file of another workspace (row 2 comes before row 5)', 'E_NEWER_SCHEMA', 2],
  ['plain.html', '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Just a page</title>\n</head>\n<body>\n<p>Not a workspace.</p>\n</body>\n</html>\n', 'a plain HTML page', 'E_NOT_PLANFILE', 1],
  ['not-json.html', fileWith(html, 'this is not JSON {'), 'a Planfile shell whose data block is not JSON', 'E_NOT_PLANFILE', 1],
  ['empty.html', '', 'an empty file', 'E_NOT_PLANFILE', 1],
  ['other-format.html', fileWith(html, foreignBlock(SCHEMA)), 'a data block that is JSON of another format', 'E_NOT_PLANFILE', 1],
  ['other-format-newer.html', fileWith(nextHtml, foreignBlock(NEXT)), 'another format with a newer schema number (row 1 comes before row 2)', 'E_NOT_PLANFILE', 1],
]

// In the page: try file.link() or file.open() on an origin-private file and say what happened to everything.
async function attempt({ method, name }) {
  const p = window.planfile
  const before = await window.__t.stat(name)
  const text = await window.__t.read(name)
  const content = p.store.contentKey()
  let outcome = 'resolved'
  try {
    await p.file[method](await window.__t.handle(name))
  } catch (err) {
    outcome = (err && err.code) || String(err)
  }
  const after = await window.__t.stat(name)
  return {
    outcome,
    status: p.file.status,
    untouched: before.lastModified === after.lastModified && before.size === after.size && (await window.__t.read(name)) === text,
    memory: p.store.contentKey() === content,
  }
}

// In the page: the draft in localStorage, as plain values.
function draftNow() {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:'))
  const item = keys.length ? JSON.parse(localStorage.getItem(keys[0])) : null
  return { keys, at: item ? typeof item.at : null, baseHash: item ? typeof item.baseHash : null, text: item && typeof item.text === 'string' ? item.text : null }
}

const b = await launch()
try {
  const ctx = await b.newContext()

  // ---- a and b: the first two rows of the linking table ----
  const first = await openApp(ctx, '/planfile.html')
  await first.evaluate(async ({ files, name }) => {
    for (const [file, text] of files) await window.__t.seed(file, text)
    // some unsaved work, so that "nothing changes" has something to protect
    window.planfile.store.tx('name', (tx) => tx.update('ws', { name }))
  }, { files: REFUSED.map(([file, text]) => [file, text]), name: WORKSPACE })
  t.eq([dataOf(nextHtml).schema, extractParts(nextHtml).schema, extractParts(html).schema], [NEXT, NEXT, SCHEMA], 'B5 dist/planfile-next.html is one schema ahead of dist/planfile.html, in its data and in its meta tag')

  for (const [name, , label, code, row] of REFUSED) {
    const r = await first.evaluate(attempt, { method: 'link', name })
    t.eq(r.outcome, code, '10.3 row ' + row + ': link() to ' + label + ' rejects with ' + code)
    t.eq([r.status.state, r.status.fileName, r.status.dirty, r.status.error, r.untouched, r.memory], ['unlinked', null, true, null, true, true], '10.3 row ' + row + ' (' + name + '): the state stays unlinked, the file is untouched, the unsaved work is still there')
  }
  for (const [name, code, row] of [['next-seed.html', 'E_NEWER_SCHEMA', 2], ['plain.html', 'E_NOT_PLANFILE', 1]]) {
    const r = await first.evaluate(attempt, { method: 'open', name })
    t.eq([r.outcome, r.status.state, r.untouched, r.memory], [code, 'unlinked', true, true], 'P4 open() rejects row ' + row + ' the same way (' + code + ') and loads nothing')
  }
  t.eq(first.errors, [], 'a refused link is not a console error')

  // ---- the workspace of parts c and d: linked, saved, published ----
  const made = await first.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    const answer = await window.__t.link(name)
    p.store.tx('fill', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      const list = tx.create('list', { board, name: 'List' })
      tx.create('card', { list, title: 'Alpha' })
      tx.create('card', { list, title: 'Beta' })
    })
    await window.__t.saved()
    return { state: answer.state, docId: p.store.data().docId }
  }, { html, name: FILE })
  const again = await first.evaluate(attempt, { method: 'link', name: 'next-seed.html' })
  t.eq([made.state, again.outcome, settled(again.status), again.status.fileName, again.untouched], ['linked', 'E_NEWER_SCHEMA', ['linked', false, false, null], FILE, true], '10.3 row 2 while linked: the rejection leaves the existing link as it was')
  const saved = await publish(first, b.server)

  // What another tab would have left after updateApp() and a save by the new app: the --test-next app holding
  // this workspace's data migrated to the next schema (the `note` field of rule B5), one change of its own, and
  // the header moved on.
  const old = dataOf(saved)
  const stamp = newerStamp(old)
  const newer = {
    ...old,
    schema: NEXT,
    rev: old.rev + 1,
    savedAt: new Date().toISOString(),
    savedBy: 'next',
    hlc: stamp,
    records: nextMigration(old).records.map((r) => canonRecord(r.type === 'card' && r.title === 'Beta' ? { ...r, due: '2027-03-01', fu: { ...r.fu, due: stamp } } : r)),
  }
  const nextText = spliceFile(nextHtml, serializeData(newer), titleOf(newer))
  const wsNewer = dataOf(nextText).records.find((r) => r.id === 'ws')
  t.eq([dataOf(nextText).schema, extractParts(nextText).build, wsNewer.note, dataOf(nextText).docId], [NEXT, extractParts(nextHtml).build, 'migrated', made.docId], 'the outside file is the --test-next app with this workspace migrated to schema ' + NEXT)

  // ---- c. the linked file becomes newer (W4) ----
  // First a tab with nothing unsaved: it only has to stop. It runs in a context of its own (own storage, own
  // files) on a copy of the saved file, so the tab of the main case shares nothing with it.
  b.server.put('/idle.html', saved)
  const idleCtx = await b.newContext()
  const idleTab = await openApp(idleCtx, '/idle.html')
  const idle = await idleTab.evaluate(async ({ nextText, saved }) => {
    const p = window.planfile
    const __t = window.__t
    const name = 'idle.html'
    const reasons = []
    p.on('reload-required', (e) => reasons.push(e ? e.reason : null))
    await __t.seed(name, saved)
    const linked = await __t.link(name)
    await __t.write(name, nextText)
    const stat = await __t.stat(name)
    await __t.until(() => p.file.status.state === 'readonly-newer', 5000, 'state readonly-newer')
    await __t.sleep(1500)
    const after = await __t.stat(name)
    const seen = { status: p.file.status, drafts: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')), untouched: (await __t.read(name)) === nextText && after.lastModified === stat.lastModified && after.size === stat.size }
    // the file changes once more: this tab has stopped looking
    await __t.write(name, saved)
    await __t.sleep(1500)
    return { linked: [linked.state, linked.dirty], ...seen, reasons, later: p.file.status.state, left: (await __t.read(name)) === saved }
  }, { nextText, saved })
  t.eq([idle.linked, idle.status.state, idle.status.dirty, idle.reasons, idle.untouched], [['linked', false], 'readonly-newer', false, ['newer-schema'], true], 'c: W4 a linked tab with nothing unsaved: readonly-newer, reload-required once, the newer file left alone')
  t.eq(idle.drafts, [], 'c: W4 with nothing unsaved there is nothing to keep: no draft is written')
  t.eq([idle.later, idle.left, idleTab.errors], ['readonly-newer', true, []], 'c: W4 that tab has stopped for good: it stays readonly-newer and writes nothing when the file changes again')
  await idleCtx.close()

  // The main case, in the tab that booted from the pristine file: its workspace had no docId at boot, the file
  // has held one since the first save (K1 as amended, DECISIONS 29: the draft's key follows the file).
  const turned = await first.evaluate(async ({ name, nextText }) => {
    const p = window.planfile
    const __t = window.__t
    const heard = (window.heard = [])
    p.on('status', (s) => heard.push({ ev: 'status', state: s.state }))
    p.on('error', (e) => heard.push({ ev: 'error', code: e.code }))
    p.on('reload-required', (e) => heard.push({ ev: 'reload-required', reason: e ? e.reason : null }))
    const alpha = p.store.list('card').find((c) => c.title === 'Alpha')
    // The outside writer has its text in a writable before the local change is made and closes it right after,
    // so the change is made BEFORE the outside write lands and is certainly still unsaved when it does.
    const writable = await (await __t.handle(name)).createWritable()
    await writable.write(nextText)
    p.store.tx('local', (tx) => {
      tx.update(alpha.id, { title: 'Alpha, edited locally' })
      tx.create('card', { list: alpha.list, title: 'Made locally, never saved' })
    })
    await writable.close()
    const unsaved = p.file.status.dirty
    const stat = await __t.stat(name)
    await __t.until(() => p.file.status.state === 'readonly-newer', 5000, 'state readonly-newer')
    return { unsaved, stat, status: p.file.status, heard: heard.slice() }
  }, { name: FILE, nextText })
  const draftKey = 'planfile:draft:' + made.docId
  const drafted = await first.evaluate(draftNow)
  const draftData = drafted.text === null ? null : parseDataText(drafted.text)
  const draftTitles = draftData === null ? [] : cardsIn(draftData).map((r) => r.title).sort()
  t.eq(turned.unsaved, true, 'c: the local change was still unsaved when the outside write landed')
  t.eq([turned.status.state, turned.status.dirty, turned.status.saving, turned.status.fileName], ['readonly-newer', true, false, FILE], 'c: W4 the linked file turned schema ' + NEXT + ': state readonly-newer')
  t.eq(turned.status.error && turned.status.error.code, 'E_NEWER_SCHEMA', 'c: W4 status.error says why')
  t.eq(turned.heard.filter((e) => e.ev === 'reload-required'), [{ ev: 'reload-required', reason: 'newer-schema' }], 'c: W4 reload-required was emitted, once')
  t.ok(turned.heard.some((e) => e.ev === 'status' && e.state === 'readonly-newer') && !turned.heard.some((e) => e.ev === 'status' && (e.state === 'conflict' || e.state === 'error')), 'c: W4 a status event announced readonly-newer; the state was never conflict or error', JSON.stringify(turned.heard))
  t.eq(drafted.keys, [draftKey], 'c: K1 the unsaved change is kept as a draft under planfile:draft:<docId>, the docId the file has held since its first save')
  t.ok(drafted.at === 'string' && drafted.baseHash === 'string' && draftData !== null && draftData.schema === SCHEMA, 'c: K1 the draft is { at, baseHash, text } and its text is this app\'s schema ' + SCHEMA + ' data')
  t.eq(draftTitles, ['Alpha, edited locally', 'Beta', 'Made locally, never saved'], 'c: W4 the draft holds the unsaved local change')

  // saving has stopped
  const stopped = await first.evaluate(async (name) => {
    const p = window.planfile
    const refusal = async (method) => {
      try {
        await p.file[method]()
        return 'resolved'
      } catch (err) {
        return (err && err.code) || String(err)
      }
    }
    // a change made after the file turned newer
    let later = 'made'
    try {
      p.store.tx('later', (tx) => tx.create('card', { list: p.store.list('list')[0].id, title: 'Made after the file turned newer' }))
    } catch (err) {
      later = (err && err.code) || String(err)
    }
    const codes = { saveNow: await refusal('saveNow'), overwrite: await refusal('overwrite') }
    await window.__t.sleep(3000)
    const item = localStorage.getItem(Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:'))[0] || '')
    return { later, codes, status: p.file.status, stat: await window.__t.stat(name), text: await window.__t.read(name), inDraft: !!item && item.includes('Made after the file turned newer'), heard: window.heard.slice() }
  }, FILE)
  t.eq(stopped.codes.saveNow, 'E_READONLY', 'c: W4 saveNow() refuses (E_READONLY)')
  t.eq(stopped.codes.overwrite, 'E_READONLY', 'c: V3 overwrite() refuses as well: an older app never writes a newer schema')
  t.ok(stopped.text === nextText && stopped.stat.lastModified === turned.stat.lastModified && stopped.stat.size === turned.stat.size, 'c: W4 saving stopped: three seconds later the file is still exactly what the outside writer wrote')
  // As built, the store itself stays writable after W4 (only a page that BOOTS with newer data is read-only, T9):
  // a later change is possible, is not saved, and joins the draft.
  t.eq([stopped.later, stopped.inDraft], ['made', true], 'c: K1 a change made after the file turned newer is not lost: it joins the draft')
  t.eq([stopped.status.state, stopped.heard.filter((e) => e.ev === 'reload-required').length, stopped.heard.filter((e) => e.ev === 'error').length], ['readonly-newer', 1, 0], 'c: the state stays readonly-newer; reload-required is not repeated; no error event')
  t.eq(first.errors, [], 'c: a newer file on disk is not a console error')

  // ---- d. reload from the newer file: the page is the newer app, and the draft comes back (K3) ----
  const published = await publish(first, b.server)
  await first.close()
  const next = await openApp(ctx, '/planfile.html', {
    init: () => {
      window.found = []
      let held
      Object.defineProperty(window, 'planfile', {
        configurable: true,
        get: () => held,
        set: (value) => {
          held = value
          if (value && value.on) value.on('draft-found', (d) => window.found.push(d))
        },
      })
    },
  })
  const offered = await next.evaluate(async (name) => {
    const p = window.planfile
    const value = (id, field) => p.store.value(p.store.get(id), field)
    const beta = p.store.list('card').find((c) => c.title === 'Beta')
    return {
      app: [p.version, p.schema, p.build],
      bootError: p.bootError || null,
      state: p.file.status.state,
      found: window.found,
      draft: p.file.draft,
      titles: p.store.list('card').map((c) => c.title).sort(),
      note: value('ws', 'note'),
      due: beta ? beta.due : null,
      text: await window.__t.read(name),
    }
  }, FILE)
  t.ok(published === nextText && offered.text === nextText, 'd: W4, S9 the old tab never wrote: the published file, and the file after that tab closed, are the outside writer\'s')
  t.eq(offered.app, ['9999.0.0', NEXT, extractParts(nextHtml).build], 'd: the reloaded page is the --test-next app, schema ' + NEXT)
  t.ok(offered.state === 'linked' || offered.state === 'unlinked', 'd: V3 the newer app reads the file normally: not read-only', offered.state)
  t.eq([offered.found.length, offered.found[0] && typeof offered.found[0].at, offered.found[0] && offered.found[0].baseMatches], [1, 'string', false], 'd: K3 draft-found was emitted once, with the draft\'s time; its base is the old schema ' + SCHEMA + ' text, not this file')
  t.eq(offered.draft, offered.found[0], 'd: K3 file.draft says the same to a late listener')
  t.eq([offered.titles, offered.note, offered.due], [['Alpha', 'Beta'], 'migrated', '2027-03-01'], 'd: K3 nothing is restored unasked: the store holds the file\'s data, migrated, with the newer app\'s own change')

  const restored = await next.evaluate(async (name) => {
    const p = window.planfile
    const value = (id, field) => p.store.value(p.store.get(id), field)
    const settledNow = () => {
      const s = p.file.status
      return [s.state, s.dirty, s.saving, s.error]
    }
    await window.__t.link(name) // whether or not the remembered handle has linked it already
    const before = settledNow()
    const origins = []
    const off = p.on('change', (e) => origins.push(e.origin))
    const result = await p.file.restoreDraft()
    off()
    const beta = p.store.list('card').find((c) => c.title === 'Beta')
    const now = {
      titles: p.store.list('card').map((c) => c.title).sort(),
      note: value('ws', 'note'),
      due: beta ? beta.due : null,
      schema: p.store.data().schema,
      draft: p.file.draft,
      journal: p.journal.length,
    }
    await window.__t.saved()
    return { before, result, origins, now, status: settledNow(), text: await window.__t.read(name), memory: p.core.serializeData(p.store.data()), draftKeys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')) }
  }, FILE)
  const ALL = ['Alpha, edited locally', 'Beta', 'Made after the file turned newer', 'Made locally, never saved']
  t.eq(restored.before, ['linked', false, false, null], 'd: the newer app links the file; the waiting draft makes nothing dirty')
  t.ok(restored.result && restored.result.changes >= 3 && restored.result.conflicts === 0, 'd: K3 restoreDraft() resolves { changes, conflicts }: the changes of the draft, nothing discarded', JSON.stringify(restored.result))
  t.eq(restored.origins, ['merge'], 'd: K3 the draft was applied as one change')
  t.eq(restored.now.titles, ALL, 'd: K3 the local change of the old tab is present after the restore: the schema ' + SCHEMA + ' draft was migrated and merged')
  t.eq([restored.now.note, restored.now.due, restored.now.schema], ['migrated', '2027-03-01', NEXT], 'd: K3 the other side is not lost: the migrated field and the newer app\'s own change are still there, schema ' + NEXT)
  t.eq([restored.now.draft, restored.now.journal], [null, 0], 'd: K3 the draft is no longer offered; the merge discarded nothing (G12)')

  // and it reaches the file
  const final = dataOf(restored.text)
  const wsFinal = final.records.find((r) => r.id === 'ws')
  t.eq(restored.status, ['linked', false, false, null], 'd: the restored work is saved: linked, clean')
  t.ok(extractDataText(restored.text) === restored.memory && shellOf(restored.text) === shellOf(nextHtml), 'd: P3 the file holds the data in memory, in the newer app\'s shell')
  t.eq([final.schema, final.docId, cardsIn(final).map((r) => r.title).sort()], [NEXT, made.docId, ALL], 'd: the file is schema ' + NEXT + ' and holds every card of both sides')
  t.eq([wsFinal.note, wsFinal.fu.note, cardsIn(final).find((r) => r.title === 'Beta').due], ['migrated', wsNewer.fu.note, '2027-03-01'], 'd: V1 the migrated field kept its stamp: migrating the draft produced the same field, so the merge changed nothing there')
  t.eq(restored.draftKeys, [], 'd: K2 the save removed the draft')
  t.eq(next.errors, [], 'd: no console errors in the newer app')
} catch (err) {
  t.ok(false, 'the newer-on-disk test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
