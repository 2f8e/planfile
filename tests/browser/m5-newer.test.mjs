// M5, browser test 3 (spec 16.3): "Newer schema". Data written by the `--test-next` variant (schema + 1) is placed
// in the NORMAL shell, as when an old copy of the app meets a file a newer app has saved.
//   Spec 11 step 3: state `readonly-newer`; the store is built from what this registry understands; the engine
//                   MUST NOT link, save or draft
//   T9  every store method that would change anything throws E_READONLY, and nothing changes
//   V3  an older app never writes a newer schema: every writing method of `file` refuses, the real file, a
//       remembered file and a stored draft are left exactly as they were
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { DAY_MS, makeStamp } from '../../src/core/clock.js'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'
import { normaliseData } from '../../src/core/normalise.js'
import { canonRecord } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m5-newer')
const html = distText()
const next = distText('planfile-next.html')
const FILE = 'planfile.html'
const COPY = 'copy.html'
const NEXT = SCHEMA + 1
const json = (x) => JSON.stringify(x)
const REFUSALS = ['E_READONLY', 'E_STATE', 'E_NEWER_SCHEMA']

// ---- in the page ----

// Runs before the app: a remembered handle for this very file (the seam of spec 10.1), and every event.
const prepare = () => {
  const given = window.__given
  window.fake = window.__t.fake(given.name, given.text)
  window.seam = { gets: [], puts: [], deletes: [] }
  window.__planfileTest = {
    handleStore: {
      get: (key) => {
        window.seam.gets.push(key)
        return key === given.key ? window.fake : undefined
      },
      put: (key) => {
        window.seam.puts.push(key)
      },
      delete: (key) => {
        window.seam.deletes.push(key)
      },
    },
  }
  window.heard = []
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || !value.on) return
      for (const name of ['ready', 'error', 'conflict', 'app-changed', 'reload-required', 'draft-found', 'clock-skew', 'storage-unavailable']) {
        value.on(name, (payload) => window.heard.push(name === 'ready' ? name + ':' + payload.state + ':' + payload.dirty : name))
      }
      value.on('change', (event) => window.heard.push('change:' + event.origin))
    },
  })
}

// Everything outside the page's memory that the engine could have written to.
const outside = async ({ file, copy }) => {
  const drafts = {}
  for (const key of Object.keys(localStorage)) if (key.startsWith('planfile:draft')) drafts[key] = localStorage.getItem(key)
  // K1: large drafts go to the IndexedDB database planfile-drafts. It is only opened here when it exists:
  // opening it would create it, without the engine's object store.
  let inDatabase = 0
  if ((await indexedDB.databases()).some((d) => d.name === 'planfile-drafts')) {
    const ask = (request) => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const db = await ask(indexedDB.open('planfile-drafts'))
    try {
      for (const name of Array.from(db.objectStoreNames)) inDatabase += await ask(db.transaction(name, 'readonly').objectStore(name).count())
    } finally {
      db.close()
    }
  }
  const fake = window.fake
  return {
    drafts,
    inDatabase,
    file: { ...(await window.__t.stat(file)), text: await window.__t.read(file) },
    copy: copy ? await window.__t.stat(copy) : null,
    fake: fake ? { writes: fake.writes, opened: fake.calls.createWritable, untouched: fake.text === window.__given.text } : null,
  }
}

const b = await launch()
try {
  // ---- schema-(n+1) data, made and saved by the variant itself ----
  b.server.put('/planfile-next.html', next)
  const maker = await openApp(await b.newContext(), '/planfile-next.html')
  const made = await maker.evaluate(async ({ next, name }) => {
    const p = window.planfile
    const store = p.store
    await window.__t.seed(name, next)
    await window.__t.link(name)
    const ids = store.tx('fill', (tx) => {
      tx.update('ws', { name: 'From the future', note: 'written by schema ' + p.schema })
      const board = tx.create('board', { name: 'Board' })
      const todo = tx.create('list', { board, name: 'To do' })
      const done = tx.create('list', { board, name: 'Done' })
      const one = tx.create('card', { list: todo, title: 'One', due: '2027-02-01', points: 5, tags: ['b', 'a'] })
      const two = tx.create('card', { list: done, title: 'Two', done: true })
      tx.create('check', { card: one, text: 'a step' })
      tx.create('widget', { label: 'a record type from the future', size: 3 }, { id: 'x_widget' })
      return { board, todo, done, one, two }
    })
    await window.__t.saved()
    return { ids, text: await window.__t.read(name), schema: p.schema, version: p.version, status: p.file.status }
  }, { next, name: 'planfile-next.html' })
  const madeData = parseDataText(extractDataText(made.text))
  t.eq([made.schema, made.version, madeData.schema, made.status.state, made.status.dirty, maker.errors], [NEXT, '9999.0.0', NEXT, 'linked', false, []], 'the starting point: the --test-next variant made and saved a schema-' + NEXT + ' workspace through its own store')

  // Added in Node, so that each refused maintenance call would have had something to do: an orphan card
  // (adoptOrphans), two live cards with one number (repairNumbers), a card deleted 200 days ago (maintain),
  // and a card whose `due` holds a value only a later registry could read.
  const hour = makeStamp(Date.now() - 3600000, 0, 'zz9a')
  const old = makeStamp(Date.now() - 200 * DAY_MS, 0, 'zz9a')
  const fromTheFuture = canonRecord({ id: 'c_range', type: 'card', list: made.ids.todo, title: 'Due is a range', due: { from: '2027-03-01', to: '2027-03-05' }, num: 93, pos: 'zD', c: hour })
  const added = [
    { id: 'c_orphan', type: 'card', list: 'l_never', title: 'An orphan', num: 90, pos: 'a0', c: hour },
    { id: 'c_twin1', type: 'card', list: made.ids.todo, title: 'Twin one', num: 91, pos: 'zA', c: hour },
    { id: 'c_twin2', type: 'card', list: made.ids.todo, title: 'Twin two', num: 91, pos: 'zB', c: hour },
    { id: 'c_purge', type: 'card', list: made.ids.todo, title: 'Deleted long ago', num: 92, pos: 'zC', deleted: true, c: old },
    fromTheFuture,
  ]
  const newer = { ...madeData, records: madeData.records.concat(added).map(canonRecord) }
  const newerText = serializeData(newer)
  const newerFile = fileWith(html, newerText) // the newer data in the normal shell
  const understood = normaliseData(parseDataText(newerText)) // what the schema-1 registry makes of it
  const understoodText = serializeData(understood.data)
  t.eq([understood.data.records.length, understood.data.quarantine], [newer.records.length - 1, [fromTheFuture]], 'the fixture: ' + newer.records.length + ' schema-' + NEXT + ' records, one of which this registry cannot read')

  // A draft another session left behind for this workspace (K1): it must not be restored, replaced or removed.
  const DRAFT_KEY = 'planfile:draft:' + newer.docId
  const draftRecords = newer.records.concat(canonRecord({ id: 'c_drafted', type: 'card', list: made.ids.todo, title: 'Only in the draft', num: 94, pos: 'zE', c: hour }))
  const DRAFT = json({ at: '2026-12-01T10:00:00.000Z', baseHash: 'someone-elses', text: serializeData({ ...newer, records: draftRecords }) })
  const HANDLE_KEY = newer.docId + '\u001f' + FILE // P1

  b.server.put('/planfile.html', newerFile)
  const ctx = await b.newContext()
  const blank = await openApp(ctx, '/blank.html', { wait: false })
  await blank.evaluate(async ({ file, copy, text, key, draft }) => {
    await window.__t.seed(file, text) // the real file (spec 16.1)
    await window.__t.seed(copy, '') // a file for saveAs to refuse
    localStorage.setItem(key, draft)
  }, { file: FILE, copy: COPY, text: newerFile, key: DRAFT_KEY, draft: DRAFT })
  const before = await blank.evaluate(outside, { file: FILE, copy: COPY })
  await blank.close()

  const init = 'window.__given = ' + json({ name: FILE, text: newerFile, key: HANDLE_KEY }) + ';\n(' + prepare.toString() + ')()'
  const page = await openApp(ctx, '/planfile.html', { init })
  let downloads = 0
  page.on('download', () => downloads++)

  // ---- step 3: read-only ----
  const seen = await page.evaluate((ids) => {
    const p = window.planfile
    const store = p.store
    const data = store.data()
    const one = store.get(ids.one)
    return {
      schema: p.schema,
      version: p.version,
      metaSchema: document.querySelector('meta[name="planfile-schema"]').content,
      status: p.file.status,
      draft: p.file.draft,
      heard: window.heard.slice(),
      storeVersion: store.version,
      undo: [store.canUndo, store.canRedo],
      dataSchema: data.schema,
      text: p.core.serializeData(data),
      content: store.contentKey(),
      boards: store.list('board').map((r) => r.name),
      lists: store.list('list').map((r) => r.name),
      cards: store.list('card').map((r) => r.title).sort(),
      deletedCards: store.list('card', { deleted: 'only' }).map((r) => r.title),
      todo: store.children(ids.todo, 'card').map((r) => r.title),
      steps: store.children(ids.one, 'check').map((r) => r.text),
      widgets: store.list('widget').map((r) => [r.id, r.label, r.size]),
      one: one && { title: one.title, due: one.due, points: one.points, tags: one.tags, frozen: Object.isFrozen(one) },
      ws: store.get('ws'),
      missing: store.get('c_never_made'),
      orphans: store.orphans().map((r) => r.id),
      problems: store.problems.map((x) => ({ where: x.where, id: x.id, reason: x.reason, entry: JSON.stringify(x.entry) })),
    }
  }, made.ids)

  t.eq(page.errors, [], 'schema-' + NEXT + ' data in the schema-' + SCHEMA + ' shell boots with no console errors')
  t.eq([seen.schema, seen.metaSchema, seen.dataSchema], [SCHEMA, String(SCHEMA), NEXT], 'the app understands schema ' + SCHEMA + ', the data is schema ' + NEXT)
  t.eq(seen.status, { state: 'readonly-newer', dirty: false, saving: false, fileName: null, lastSavedAt: null, error: null }, 'spec 11 step 3: the state is readonly-newer; not dirty, not saving, no file')
  t.eq([seen.heard, seen.draft], [['ready:readonly-newer:false'], null], 'spec 11 step 3: `ready` says readonly-newer; as built, a stored draft is not announced (no draft-found, file.draft is null)')

  // ---- T9: the store can be read ----
  t.eq([seen.boards, seen.lists, seen.cards, seen.deletedCards], [['Board'], ['To do', 'Done'], ['One', 'Twin one', 'Twin two', 'Two'], ['Deleted long ago']], 'T9 store.list() works: boards, lists, the live cards (no orphan, no deleted card, not the unreadable one), and the deleted card on request')
  t.eq([seen.todo, seen.steps, seen.orphans, seen.missing], [['One', 'Twin one', 'Twin two'], ['a step'], ['c_orphan'], undefined], 'T9 store.children() and store.orphans() work; store.get() of an unknown id is undefined')
  t.eq(seen.one, { title: 'One', due: '2027-02-01', points: 5, tags: ['b', 'a'], frozen: true }, 'T9, R1 store.get() returns the frozen record, its unknown fields kept as written')
  t.eq([seen.ws.name, seen.ws.note, seen.widgets], ['From the future', 'written by schema ' + NEXT, [['x_widget', 'a record type from the future', 3]]], 'T9, R1 a field and a record type this registry does not know are there to read')
  t.ok(seen.text === understoodText, 'spec 11 step 3: store.data() is the newer data as this registry understands it, schema number and all', 'browser ' + seen.text.length + ' characters, Node ' + understoodText.length)
  t.eq(seen.problems.map((x) => [x.where, x.id, x.entry]), [['quarantine', 'c_range', json(fromTheFuture)]], 'spec 11 step 3: the one record this registry cannot read is listed in store.problems, verbatim, and is not a card')
  t.ok(/due/.test(seen.problems[0] && seen.problems[0].reason), 'R8 with a reason that names the field', json(seen.problems[0]))
  t.eq([seen.storeVersion, seen.undo], [0, [false, false]], 'T9 nothing has changed and there is nothing to undo')

  // ---- T9: nothing in the store can be changed ----
  const refusedByStore = await page.evaluate((ids) => {
    const p = window.planfile
    const store = p.store
    const events = []
    const off = store.subscribe((e) => events.push(e.origin))
    const other = p.core.parseDataText(p.core.serializeData(store.data()))
    other.records = other.records.filter((r) => r.type !== 'card')
    const calls = {
      'store.tx (an update)': () => store.tx('edit', (tx) => tx.update('ws', { name: 'Changed by the old app' })),
      'store.tx (a create)': () => store.tx('add', (tx) => tx.create('card', { list: ids.todo, title: 'Made by the old app' })),
      'store.tx (a delete)': () => store.tx('drop', (tx) => tx.remove(ids.one)),
      'store.tx (a function that does nothing)': () => store.tx('nothing', () => undefined),
      'store.undo': () => store.undo(),
      'store.redo': () => store.redo(),
      'store.applyData': () => store.applyData(other, 'external'),
      'store.load': () => store.load(other),
      'store.maintain': () => store.maintain(),
      'store.repairNumbers': () => store.repairNumbers(),
      'store.adoptOrphans': () => store.adoptOrphans(),
      // beyond spec section 8: the store's other changing methods (docs/INTERNALS.md)
      'store.replaceLive': () => store.replaceLive(other, 'replace'),
      'store.setDocId': () => store.setDocId('w_someoneelse001'),
      'store.setBookkeeping': () => store.setBookkeeping({ rev: 999, savedBy: 'old1' }),
    }
    const out = { codes: {} }
    for (const name of Object.keys(calls)) {
      try {
        out.codes[name] = 'returned ' + JSON.stringify(calls[name]())
      } catch (err) {
        out.codes[name] = (err && err.code) || 'threw ' + String(err)
      }
    }
    off()
    out.events = events
    out.version = store.version
    out.undo = [store.canUndo, store.canRedo]
    out.text = p.core.serializeData(store.data())
    out.status = p.file.status
    return out
  }, made.ids)
  for (const name of Object.keys(refusedByStore.codes)) {
    t.eq(refusedByStore.codes[name], 'E_READONLY', 'T9 ' + name + ' throws E_READONLY')
  }
  t.eq([refusedByStore.events, refusedByStore.version, refusedByStore.undo], [[], 0, [false, false]], 'T9 none of it emitted a change, raised store.version or left an undo step')
  t.ok(refusedByStore.text === seen.text, 'T9, V3 store.data() is exactly what it was, bookkeeping included')

  // ---- spec 11 step 3, V3: the file engine refuses to link, save, merge or draft ----
  const refusedByFile = await page.evaluate(async ({ file, copy, nextText }) => {
    const p = window.planfile
    const f = p.file
    const real = await window.__t.handle(file)
    const other = await window.__t.handle(copy)
    const text = await window.__t.read(file)
    const calls = {
      'file.link(handle)': () => f.link(real),
      'file.link(the remembered handle)': () => f.link(window.fake),
      'file.saveNow()': () => f.saveNow(),
      'file.saveAs({ handle })': () => f.saveAs({ handle: other }),
      'file.saveAs({ handle, separate: true })': () => f.saveAs({ handle: other, separate: true }),
      'file.open(handle) of the same newer file': () => f.open(real),
      'file.mergeFrom(handle)': () => f.mergeFrom(real),
      'file.mergeFrom(text)': () => f.mergeFrom(text),
      'file.restoreDraft()': () => f.restoreDraft(),
      // the other writing methods (docs/INTERNALS.md, "Booted read-only")
      'file.discardDraft()': () => f.discardDraft(),
      'file.downloadCopy()': () => f.downloadCopy(),
      'file.overwrite()': () => f.overwrite(),
      'file.newWorkspace(name, { handle })': () => f.newWorkspace('Fresh', { handle: other }),
      'file.updateApp(text of the newer app)': () => f.updateApp(nextText),
      'file.restoreSnapshot(id)': () => f.restoreSnapshot('no-such-snapshot'),
      'file.pickAndLink()': () => f.pickAndLink(),
    }
    const out = { codes: {} }
    for (const name of Object.keys(calls)) {
      try {
        out.codes[name] = 'resolved with ' + JSON.stringify(await calls[name]())
      } catch (err) {
        out.codes[name] = (err && typeof err.code === 'string' && err.code) || 'rejected with ' + ((err && err.name) || String(err))
      }
    }
    // S9: leaving the page is when a dirty app writes its draft. This one must not.
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    window.dispatchEvent(new Event('pagehide'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await window.__t.sleep(2000) // longer than the save delay, a poll and the draft pace put together
    out.status = f.status
    out.draft = f.draft
    out.heard = window.heard.slice()
    out.text = p.core.serializeData(p.store.data())
    return out
  }, { file: FILE, copy: COPY, nextText: next })
  const spec = ['file.link(handle)', 'file.saveNow()', 'file.saveAs({ handle })', 'file.open(handle) of the same newer file', 'file.mergeFrom(handle)', 'file.mergeFrom(text)', 'file.restoreDraft()']
  for (const name of Object.keys(refusedByFile.codes)) {
    const code = refusedByFile.codes[name]
    t.ok(REFUSALS.includes(code), (spec.includes(name) ? 'spec 11 step 3: ' : 'V3 ') + name + ' refuses, rejecting with ' + code, 'it ' + code)
  }
  t.eq(Object.values(refusedByFile.codes).filter((code) => code !== 'E_READONLY'), [], 'as built (docs/INTERNALS.md): booted read-only, every writing method rejects with E_READONLY')
  t.eq([refusedByFile.status, refusedByFile.draft, refusedByFile.heard], [seen.status, null, seen.heard], 'spec 11 step 3: after all that and 2 seconds the status is what it was: readonly-newer, no file, no error; no event was emitted')
  t.ok(refusedByFile.text === seen.text && downloads === 0, 'V3 the data in memory is untouched and nothing was downloaded')

  // ---- nothing outside the page was touched ----
  const after = await page.evaluate(outside, { file: FILE, copy: COPY })
  t.eq([Object.keys(after.drafts), after.drafts[DRAFT_KEY] === DRAFT, after.inDatabase], [[DRAFT_KEY], true, 0], 'spec 11 step 3: MUST NOT draft: after 2 seconds localStorage holds only the draft that was already there, byte for byte, and IndexedDB holds none')
  t.ok(after.file.text === newerFile && after.file.lastModified === before.file.lastModified && after.file.size === before.file.size, 'V3 the real file was never written: the same text, the same lastModified')
  t.eq([after.copy.size, after.copy.lastModified === before.copy.lastModified], [0, true], 'V3 the file offered to saveAs and newWorkspace is still empty')
  t.eq(after.fake, { writes: 0, opened: 0, untouched: true }, 'spec 11 step 3: MUST NOT link or save: the remembered handle for this very file was never written, nor opened for writing')
  t.ok(b.server.get('/planfile.html') === newerFile, 'the served file is unchanged')
  t.eq(page.errors, [], 'no console errors at any point: a refusal is not an error in the console')

  // ---- the plain case of spec 16.3: the variant's untouched seed data in the normal shell ----
  b.server.put('/seed.html', fileWith(html, extractDataText(next)))
  const plain = await openApp(await b.newContext(), '/seed.html')
  const plainSeen = await plain.evaluate(async () => {
    const p = window.planfile
    let code = 'did not throw'
    try {
      p.store.tx('edit', (tx) => tx.update('ws', { name: 'no' }))
    } catch (err) {
      code = err.code
    }
    window.dispatchEvent(new Event('pagehide'))
    await window.__t.sleep(1200)
    return { state: p.file.status.state, dirty: p.file.status.dirty, schema: p.store.data().schema, docId: p.store.data().docId, records: p.store.data().records.length, code, stored: Object.keys(localStorage).filter((k) => k.startsWith('planfile:')), list: p.store.list('workspace').length }
  })
  t.eq([plainSeen.state, plainSeen.dirty, plainSeen.schema, plainSeen.records, plainSeen.list], ['readonly-newer', false, NEXT, 1, 1], 'test 3: the --test-next variant\'s seed data in the normal shell: readonly-newer, and readable')
  t.eq([plainSeen.code, plainSeen.docId, plainSeen.stored, plain.errors], ['E_READONLY', null, [], []], 'test 3, T9: store.tx throws E_READONLY; no docId is minted, nothing is stored, no console errors')
} catch (err) {
  t.ok(false, 'the newer-schema test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
