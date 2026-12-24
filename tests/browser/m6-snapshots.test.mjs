// M6, browser test 20 (spec 16.3): snapshots. Rule K4, and K5 for the database they live in.
//   K4  data texts are kept in the IndexedDB database `planfile-snapshots`: at the first save of a session, at
//       most once every 10 minutes after that, before merging another file, before replacing the app and before
//       a migration; the newest 20 per docId are kept; file.snapshots() lists them; file.restoreSnapshot(id)
//       makes the store's live records equal the snapshot's in one undoable transaction
//   K5  without IndexedDB snapshots() is an empty list, saving still works, storage-unavailable is said once
// Time passes through Playwright's clock (spec 16.1): ten minutes are a jump, not a wait.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { emptyData, extractDataText, extractParts } from '../../src/core/format.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-snapshots')
const html = distText()
const nextHtml = distText('planfile-next.html')
const FILE = 'planfile.html'

// Runs in the page before the app, on every load.
function install(opts) {
  window.__heard = []
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (value && value.on) for (const name of ['storage-unavailable', 'reload-required']) value.on(name, (payload) => window.__heard.push([name, payload]))
    },
  })
  if (opts.idb === 'throw') {
    IDBFactory.prototype.open = function () {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
  }
  /** One request against the snapshot store, opened as the engine opens it. */
  const ask = (make) =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open('planfile-snapshots', 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('snapshots')) request.result.createObjectStore('snapshots')
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('snapshots', 'readonly')
        const made = make(tx.objectStore('snapshots'))
        tx.oncomplete = () => {
          db.close()
          resolve(made.result)
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      }
    })
  window.__s = {
    /** The data text a snapshot holds, read straight from IndexedDB, or null. */
    async textOf(id) {
      const value = await ask((store) => store.get(id))
      return value && typeof value.text === 'string' ? value.text : null
    },
    /** Every key in the snapshot store. */
    keys() {
      return ask((store) => store.getAllKeys())
    },
    /**
     * The live records as plain values: every record that is not deleted, with its fields and without its
     * stamps. `ws.cardSeq` is left out: a counter never goes down (docs/DECISIONS.md 11) and is checked apart.
     */
    view(records) {
      const out = {}
      for (const rec of records || window.planfile.store.data().records) {
        if (rec.deleted === true) continue
        const fields = {}
        for (const key of Object.keys(rec)) {
          if (key === 'c' || key === 'fu' || (rec.id === 'ws' && key === 'cardSeq')) continue
          fields[key] = rec[key]
        }
        out[rec.id] = fields
      }
      return out
    },
    seq() {
      const p = window.planfile
      return p.store.value(p.store.get('ws'), 'cardSeq')
    },
    async disk(name) {
      const data = window.__t.dataOf(await window.__t.read(name))
      return { rev: data.rev, view: window.__s.view(data.records), seq: data.records.find((r) => r.id === 'ws').cardSeq }
    },
  }
}
const init = (opts = {}) => '(' + install.toString() + ')(' + JSON.stringify(opts) + ')'

const isIso = (x) => typeof x === 'string' && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString() === x
/** A data text without its header line (docId and bookkeeping): the records and the quarantine. */
const body = (dataText) => dataText.slice(dataText.indexOf('\n') + 1)

async function reload(page) {
  await page.reload()
  await page.waitForFunction(() => !!window.planfile && !!window.planfile.whenReady, null, { timeout: 10000 })
  await page.evaluate(() => window.planfile.whenReady)
}

const b = await launch()
try {
  // ================= one workspace, over several hours =================
  const ctx = await b.newContext()
  await ctx.clock.install() // time flows as usual until the test jumps ahead
  const page = await openApp(ctx, '/planfile.html', { init: init() })

  // ---- (a) the first save of a session ----
  const first = await page.evaluate(async ({ html, name }) => {
    const p = window.planfile
    await window.__t.seed(name, html)
    await window.__t.link(name)
    const none = await p.file.snapshots()
    window.ids = p.store.tx('setup', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      const todo = tx.create('list', { board, name: 'To do' })
      const done = tx.create('list', { board, name: 'Done' })
      const a = tx.create('card', { list: todo, title: 'A' })
      const b = tx.create('card', { list: todo, title: 'B', desc: 'deleted later' })
      const c = tx.create('card', { list: todo, title: 'C' })
      const step = tx.create('check', { card: a, text: 'a step' })
      return { board, todo, done, a, b, c, step }
    })
    await window.__t.saved()
    const list = await p.file.snapshots()
    return {
      none,
      list,
      ids: window.ids,
      docId: p.store.docId,
      view: window.__s.view(),
      seq: window.__s.seq(),
      now: Date.now(),
      written: p.core.extractDataText(await window.__t.read(name)),
      held: list.length ? await window.__s.textOf(list[0].id) : null,
      keys: await window.__s.keys(),
    }
  }, { html, name: FILE })
  const ids = first.ids
  const one = first.list[0] || {}
  console.log('# a snapshot as file.snapshots() lists it: ' + JSON.stringify(one))
  t.eq(first.none, [], 'K4 linking an unchanged file saves nothing, so there is no snapshot yet')
  t.eq(first.list.length, 1, 'K4 after the first save of a session a snapshot exists')
  t.eq(Object.keys(one).sort(), ['at', 'docId', 'id', 'reason', 'size'], 'K4 snapshots() lists { id, docId, at, reason, size }')
  t.ok(typeof one.id === 'string' && one.id !== '' && first.keys.includes(one.id), 'K4 the id names an entry of the IndexedDB database planfile-snapshots', JSON.stringify(first.keys))
  t.eq([one.docId, one.reason, one.size], [first.docId, 'save', first.written.length], 'K4 the entry says which workspace, why (save) and how large the data text is')
  t.ok(isIso(one.at) && Math.abs(Date.parse(one.at) - first.now) < 10000, 'K4 the entry says when it was taken', one.at + ' vs ' + new Date(first.now).toISOString())
  t.ok(first.held !== null && first.held === first.written, 'K4 the first-save snapshot holds the data text that save wrote (docs/DECISIONS.md 22)')
  t.eq(Object.keys(first.view).length, 8, 'the snapshot state: ws, a board, two lists, three cards, a checklist item')

  // ---- (b) more changes and saves: nothing within ten minutes ----
  const step = (act) => page.evaluate(async ({ act, name }) => {
    const p = window.planfile
    const ids = window.ids
    if (act === 'edit') {
      p.store.tx('edit', (tx) => tx.update(ids.a, { title: 'A renamed', due: '2027-03-01' }))
      p.store.tx('drop', (tx) => tx.remove(ids.b))
    } else if (act === 'grow') {
      p.store.tx('grow', (tx) => {
        window.ids.d = tx.create('card', { list: ids.done, title: 'D, made after the snapshot' })
        tx.move(ids.c, { parent: ids.done })
      })
    } else {
      p.store.tx('more', (tx) => {
        tx.update(ids.step, { done: true })
        tx.update(ids.board, { name: 'Board renamed' })
        tx.update('ws', { name: 'Named later' })
      })
    }
    await window.__t.saved()
    const list = await p.file.snapshots()
    return { list, rev: (await window.__s.disk(name)).rev, d: window.ids.d, now: Date.now(), written: p.core.extractDataText(await window.__t.read(name)), held: await window.__s.textOf(list[0].id) }
  }, { act, name: FILE })
  const soon = await step('edit')
  await ctx.clock.fastForward('09:00')
  const nine = await step('grow')
  t.eq([soon.rev, soon.list.map((s) => s.id)], [2, [one.id]], 'K4 a second save moments later adds no snapshot')
  t.eq([nine.rev, nine.list.map((s) => s.id)], [3, [one.id]], 'K4 nor does a save nine minutes after the first: at most one periodic snapshot in 10 minutes')
  t.ok(nine.now - first.now >= 540000 && nine.now - first.now < 600000, 'the page\'s clock really is nine minutes on', String(nine.now - first.now))
  await ctx.clock.fastForward('01:05')
  const ten = await step('more')
  ids.d = ten.d
  t.eq([ten.rev, ten.list.length, ten.list[1] && ten.list[1].id], [4, 2, one.id], 'K4 past ten minutes the next save adds a snapshot; the list is newest first')
  t.ok(ten.list[0].reason === 'save' && Date.parse(ten.list[0].at) - Date.parse(one.at) >= 600000, 'K4 the periodic snapshot was taken more than ten minutes after the first', ten.list[0].at + ' after ' + one.at)
  t.ok(ten.held === ten.written && ten.list[0].size === ten.written.length, 'K4 the periodic snapshot holds the data text of the save that made it')

  // ---- (c) restoreSnapshot: one undoable transaction, saved to the file ----
  const back = await page.evaluate(async ({ id, name }) => {
    const p = window.planfile
    const ids = window.ids
    const get = (recId) => p.store.get(recId)
    const out = { newer: window.__s.view(), seqBefore: window.__s.seq(), revBefore: (await window.__s.disk(name)).rev, undoBefore: p.store.canUndo }
    const events = []
    const off = p.on('change', (e) => events.push({ origin: e.origin, label: e.label, changes: e.changes.length }))
    const versionBefore = p.store.version
    out.result = await p.file.restoreSnapshot(id)
    out.events = events.slice()
    out.versions = p.store.version - versionBefore
    out.view = window.__s.view()
    out.seq = window.__s.seq()
    out.dirty = p.file.status.dirty
    out.created = { live: get(ids.d) === undefined, tombstone: (p.store.get(ids.d, { deleted: true }) || {}).deleted === true }
    out.deleted = get(ids.b) ? [get(ids.b).title, get(ids.b).desc] : null
    out.changed = [get(ids.a).title, get(ids.a).due === undefined ? null : get(ids.a).due, get(ids.c).list === ids.todo, get(ids.step).done === true, get(ids.board).name, get('ws').name === undefined ? null : get('ws').name]
    await window.__t.saved()
    out.disk = await window.__s.disk(name)

    events.length = 0
    out.undo = p.store.undo()
    out.undoEvents = events.map((e) => e.origin)
    out.afterUndo = window.__s.view()
    out.seqUndo = window.__s.seq()
    out.redo = p.store.redo()
    out.afterRedo = window.__s.view()
    p.store.undo()
    off()
    await window.__t.saved()
    out.diskAfterUndo = await window.__s.disk(name)
    out.next = p.store.get(p.store.tx('next', (tx) => tx.create('card', { list: ids.todo, title: 'E, the next card' }))).num
    await window.__t.saved()
    out.count = (await p.file.snapshots()).length
    return out
  }, { id: one.id, name: FILE })
  t.eq(back.events, [{ origin: 'local', label: 'Restore snapshot', changes: back.result }], 'K4 restoreSnapshot(id) is ONE transaction: one change event, origin local; it resolves the number of changes')
  t.ok(back.result >= 7 && back.versions === 1, 'K4 that one transaction carries every change', back.result + ' changes, ' + back.versions + ' versions')
  t.eq(back.view, first.view, 'K4 after restoreSnapshot the store\'s live records equal the snapshot\'s')
  t.eq(back.created, { live: true, tombstone: true }, 'K4 a record created since the snapshot is deleted (a tombstone, so the deletion merges)')
  t.eq(back.deleted, ['B', 'deleted later'], 'K4 a record deleted since the snapshot is back, with its fields')
  t.eq(back.changed, ['A', null, true, false, 'Board', null], 'K4 changed fields are reverted: a title, a date set since, a move, a checkbox, a board name, the workspace name')
  t.eq([first.seq, back.seqBefore, back.seq], [3, 4, 4], 'K4 the counter ws.cardSeq does not go down with the restore (docs/DECISIONS.md 11)')
  t.eq([back.dirty, back.disk.rev, back.disk.seq], [true, back.revBefore + 1, 4], 'K4 the restore makes the workspace dirty and is then saved to the file, with one write')
  t.eq(back.disk.view, first.view, 'K4 the file\'s live records now equal the snapshot\'s too')
  t.eq([back.undoBefore, back.undo, back.undoEvents], [true, { applied: back.undo.applied, skipped: 0 }, ['undo']], 'K4 the restore is undoable: one undo, nothing skipped')
  t.ok(back.undo.applied >= 7, 'K4 the undo step holds the restore\'s field changes', JSON.stringify(back.undo))
  t.eq([back.afterUndo, back.seqUndo], [back.newer, 4], 'K4 store.undo() brings the newer state back, all of it')
  t.eq(back.afterRedo, first.view, 'K4 store.redo() restores the snapshot again')
  t.eq(back.diskAfterUndo.view, back.newer, 'the undone restore is saved as well: the file is back at the newer state')
  t.eq(back.next, 5, 'K4 after restoring and undoing, the next card still gets the next number')
  t.eq(back.count, 2, 'K4 a restore, its undo and three more saves within ten minutes add no snapshot')

  // ---- (d) before merging another copy ----
  const merged = await page.evaluate(async () => {
    const p = window.planfile
    const before = p.core.serializeData(p.store.data())
    const other = JSON.parse(before)
    const model = other.records.find((r) => r.id === window.ids.a)
    other.records.push({ id: 'c_fromtheothercopy', type: 'card', list: window.ids.todo, title: 'from the other copy', pos: 'zz', c: model.c })
    const result = await p.file.mergeFrom(JSON.stringify(other))
    const list = await p.file.snapshots()
    const out = { result, list, before, held: await window.__s.textOf(list[0].id), has: p.store.get('c_fromtheothercopy') !== undefined }
    await window.__t.saved()
    return out
  })
  t.eq([merged.has, merged.result.changes >= 1], [true, true], 'N4 mergeFrom(text) merged the other copy\'s card')
  t.eq([merged.list.length, merged.list[0].reason, merged.list[0].size], [3, 'merge', merged.before.length], 'K4 mergeFrom takes a snapshot (reason merge), whatever the ten-minute pace')
  t.ok(merged.held === merged.before && !merged.held.includes('from the other copy'), 'K4 that snapshot holds the data as it was before the merge')
  const mainSaved = await publish(page, b.server, FILE, '/main-saved.html')

  // ---- (e) only the newest 20 per docId are kept ----
  const made = []
  for (let i = 1; i <= 25; i++) {
    await ctx.clock.fastForward('10:01')
    made.push(await page.evaluate(async (i) => {
      const p = window.planfile
      p.store.tx('tick', (tx) => tx.update('ws', { name: 'tick ' + i }))
      await p.file.saveNow()
      await window.__t.saved()
      const list = await p.file.snapshots()
      return { id: list[0].id, reason: list[0].reason, count: list.length }
    }, i))
  }
  const kept = await page.evaluate(async ({ docId, oldest }) => {
    const p = window.planfile
    const list = await p.file.snapshots()
    let code = 'resolved'
    try {
      await p.file.restoreSnapshot(oldest)
    } catch (err) {
      code = err.code
    }
    return { ids: list.map((s) => s.id), stored: (await window.__s.keys()).filter((k) => k.startsWith(docId + '~')).length, code }
  }, { docId: first.docId, oldest: one.id })
  t.eq([new Set(made.map((m) => m.id)).size, made.every((m) => m.reason === 'save')], [25, true], 'K4 25 saves, each more than ten minutes after the last, take 25 snapshots')
  t.eq(made.map((m) => m.count), made.map((_, i) => Math.min(3 + i + 1, 20)), 'K4 the list grows to 20 and then stays at 20')
  t.eq(kept.ids, made.slice(-20).map((m) => m.id).reverse(), 'K4 the 20 that are kept are the newest 20, newest first')
  t.eq(kept.stored, 20, 'K4 the older ones are deleted from IndexedDB, not just left out of the list')
  t.eq(kept.code, 'E_NOT_FOUND', 'K4 restoreSnapshot() of a snapshot that has been dropped rejects with E_NOT_FOUND')

  // ---- (f) another workspace in the same browser ----
  const OTHER = 'w_0anotherworkspc'
  const otherHtml = fileWith(html, { ...emptyData(SCHEMA), docId: OTHER })
  b.server.put('/other.html', otherHtml)
  const other = await openApp(ctx, '/other.html', { init: init() })
  const apart = await other.evaluate(async ({ text, foreign }) => {
    const p = window.planfile
    await window.__t.seed('other.html', text)
    await window.__t.link('other.html')
    const before = await p.file.snapshots()
    p.store.tx('name', (tx) => tx.update('ws', { name: 'Another workspace' }))
    await window.__t.saved()
    const list = await p.file.snapshots()
    let code = 'resolved'
    try {
      await p.file.restoreSnapshot(foreign)
    } catch (err) {
      code = err.code
    }
    return { docId: p.store.docId, before, list, code, name: p.store.get('ws').name, stored: (await window.__s.keys()).length }
  }, { text: otherHtml, foreign: kept.ids[0] })
  const mine = await page.evaluate(async () => (await window.planfile.file.snapshots()).map((s) => s.id))
  t.eq([apart.docId, apart.before, apart.stored], [OTHER, [], 21], 'K4 snapshots of another workspace (another docId) are not listed, though the database holds 20 of them')
  t.eq(apart.list.map((s) => [s.docId, s.reason]), [[OTHER, 'save']], 'K4 the other workspace lists only its own snapshot')
  t.eq([apart.code, apart.name], ['E_DIFFERENT_DOC', 'Another workspace'], 'K4 restoreSnapshot() of another workspace\'s snapshot rejects with E_DIFFERENT_DOC and changes nothing')
  t.eq(mine, kept.ids, 'K4 "newest 20" is per docId: the other workspace\'s snapshot pushed none of these out')
  t.eq(other.errors, [], 'no console errors in the other workspace')

  // ---- (d) before replacing the app ----
  const updated = await page.evaluate(async ({ next, name }) => {
    const p = window.planfile
    p.store.tx('name', (tx) => tx.update('ws', { name: 'Renamed just before the update' })) // in no snapshot yet
    const before = p.core.serializeData(p.store.data())
    const status = await p.file.updateApp(next)
    const list = await p.file.snapshots()
    return { state: status.state, list, before, held: await window.__s.textOf(list[0].id), heard: window.__heard.slice(), disk: await window.__t.read(name) }
  }, { next: nextHtml, name: FILE })
  t.eq([updated.state, extractParts(updated.disk).build, body(extractDataText(updated.disk))], ['linked', extractParts(nextHtml).build, body(updated.before)], '12.3 updateApp() put the other build into the file and kept the data')
  t.eq([updated.list[0].reason, updated.list[0].size, updated.list.length], ['update-app', updated.before.length, 20], 'K4 updateApp takes a snapshot (reason update-app); still only 20 are kept')
  t.ok(updated.held === updated.before, 'K4 that snapshot holds the data text from before the app was replaced')
  t.eq(updated.heard, [['reload-required', { reason: 'app-updated' }]], '12.3 reload-required follows; storage was never reported unavailable')
  t.eq(page.errors, [], 'no console errors in the long-running workspace')

  // ================= a second session; linking a file that moved on =================
  {
    b.server.put('/planfile.html', html)
    const tab = await openApp(await b.newContext(), '/planfile.html', { init: init() })
    const session1 = await tab.evaluate(async ({ html, name }) => {
      const p = window.planfile
      await window.__t.seed(name, html)
      await window.__t.link(name)
      window.listId = p.store.tx('setup', (tx) => tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' }))
      await window.__t.saved()
      return (await p.file.snapshots()).map((s) => s.reason)
    }, { html, name: FILE })
    await publish(tab, b.server)
    await tab.evaluate(async () => {
      window.planfile.store.tx('later', (tx) => tx.create('card', { list: window.listId, title: 'saved after the page was published' }))
      await window.__t.saved()
    })
    await reload(tab) // boots from the published text; the file has moved on, so it is not linked again (P1)
    const session2 = await tab.evaluate(async (name) => {
      const p = window.planfile
      const earlier = await p.file.snapshots()
      const out = { state: p.file.status.state, listed: earlier.map((s) => s.reason), listedIds: earlier.map((s) => s.id) }
      p.store.tx('name', (tx) => tx.update('ws', { name: 'Edited before linking' }))
      const before = p.core.serializeData(p.store.data())
      out.link = (await window.__t.link(name)).state // 10.3 row 4: the same docId, another state: merge, then save
      await window.__t.saved()
      const list = await p.file.snapshots()
      const merge = list.find((s) => s.reason === 'merge')
      const save = list.find((s) => s.reason === 'save' && !out.listedIds.includes(s.id))
      out.reasons = list.map((s) => s.reason).sort()
      out.mergeHeld = merge ? (await window.__s.textOf(merge.id)) === before : null
      out.saveHeld = save ? (await window.__s.textOf(save.id)) === p.core.extractDataText(await window.__t.read(name)) : null
      out.cards = p.store.list('card').length
      out.name = p.store.get('ws').name
      return out
    }, FILE)
    t.eq([session1, session2.state, session2.listed], [['save'], 'unlinked', ['save']], 'K4 snapshots outlive the page: a reloaded page lists the earlier session\'s snapshot')
    t.eq([session2.link, session2.cards, session2.name], ['linked', 1, 'Edited before linking'], '10.3 row 4: linking the file that moved on merged it with the unsaved edit')
    t.eq([session2.reasons, session2.mergeHeld], [['merge', 'save', 'save'], true], 'K4 link() takes a snapshot of memory before it merges the file (reason merge)')
    t.eq(session2.saveHeld, true, 'K4 the first save of a new session takes a snapshot, ten minutes or not, of the text it writes')
    t.eq(tab.errors, [], 'no console errors across the two sessions')
  }

  // ================= before a migration (boot step 4) =================
  {
    const oldData = extractDataText(mainSaved) // schema-1 data with a docId
    b.server.put('/next.html', fileWith(nextHtml, oldData))
    const tab = await openApp(await b.newContext(), '/next.html', { init: init() })
    const migrated = await tab.evaluate(async () => {
      const p = window.planfile
      const list = await p.file.snapshots()
      return { schema: p.schema, note: p.store.get('ws').note, list, held: list.length ? await window.__s.textOf(list[0].id) : null, dirty: p.file.status.dirty }
    })
    t.eq([migrated.schema, migrated.note, migrated.dirty], [SCHEMA + 1, 'migrated', true], 'the next build migrated the schema-' + SCHEMA + ' data at boot')
    t.eq(migrated.list.map((s) => [s.docId, s.reason, s.size]), [[first.docId, 'migration', oldData.length]], 'K4 a snapshot is taken before a migration (reason migration)')
    t.ok(migrated.held === oldData, 'K4 that snapshot holds the data text as it was before the migration')
    t.eq(tab.errors, [], 'no console errors after the migration')
  }

  // ================= (g) K5: IndexedDB unavailable =================
  {
    b.server.put('/planfile.html', html)
    const tab = await openApp(await b.newContext(), '/planfile.html', { init: init({ idb: 'throw' }) })
    const bare = await tab.evaluate(async ({ html, name }) => {
      const p = window.planfile
      const out = {}
      try {
        indexedDB.open('probe', 1)
        out.broken = 'indexedDB works'
      } catch (err) {
        out.broken = err.name
      }
      await window.__t.seed(name, html)
      out.link = (await window.__t.link(name)).state
      const list = p.store.tx('setup', (tx) => tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' }))
      p.store.tx('add', (tx) => tx.create('card', { list, title: 'saved without snapshots' }))
      await window.__t.saved()
      out.first = await p.file.snapshots()
      p.store.tx('add', (tx) => tx.create('card', { list, title: 'and again' }))
      await p.file.saveNow()
      await window.__t.saved()
      out.second = await p.file.snapshots()
      try {
        await p.file.restoreSnapshot('w_0nosuchsnapshot~2026-12-24T00:00:00.000Z~save~10')
        out.restore = 'resolved'
      } catch (err) {
        out.restore = err.code
      }
      const disk = window.__t.dataOf(await window.__t.read(name))
      out.disk = disk.records.filter((r) => r.type === 'card').map((r) => r.title).sort()
      out.rev = disk.rev
      out.status = p.file.status
      out.heard = window.__heard.map((e) => [e[0], typeof (e[1] && e[1].message)])
      return out
    }, { html, name: FILE })
    t.eq(bare.broken, 'SecurityError', 'K5 indexedDB.open throws in this page')
    t.eq([bare.first, bare.second], [[], []], 'K5 without IndexedDB snapshots() resolves to an empty list')
    t.eq([bare.link, bare.disk, bare.rev], ['linked', ['and again', 'saved without snapshots'], 2], 'K5 without IndexedDB linking and saving still work')
    t.eq([bare.status.state, bare.status.dirty, bare.status.error], ['linked', false, null], 'K5 the page is linked and clean, with no error')
    t.eq(bare.restore, 'E_NOT_FOUND', 'K5 restoreSnapshot() has nothing to restore: E_NOT_FOUND')
    t.eq(bare.heard, [['storage-unavailable', 'string']], 'K5 storage-unavailable was emitted exactly once')
    t.eq(tab.errors, [], 'K5 no console errors without IndexedDB')
  }
} catch (err) {
  t.ok(false, 'the snapshot test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
