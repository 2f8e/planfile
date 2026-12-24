// M0 probe. Needs no app. Proves, in the browser the tests run in:
//   1. the facts of spec section 3 that the persistence tests rely on (origin-private file handles
//      behave like picked ones for createWritable / close / abort / permission / IndexedDB), and
//   2. that the harness works: test server, openApp, the in-page __t helpers and the fake handle.
import { suite } from '../lib/assert.mjs'
import { launch, openApp } from '../lib/browser.mjs'
import { makeFakeHandle } from '../lib/fake-handle.mjs'

const t = suite('m0-probe')

// Runs in the page and in Node against the same fake-handle source. Returns plain observations.
async function exerciseFake(make) {
  const out = {}
  const failure = async (promise) => {
    try {
      await promise
      return 'resolved'
    } catch (err) {
      return (err instanceof DOMException ? 'DOMException:' : 'other:') + err.name
    }
  }
  const stamp = async (handle) => {
    const file = await handle.getFile()
    return { m: file.lastModified, s: file.size, text: await file.text(), name: file.name }
  }

  const h = make('plan.html', 'one')
  out.shape = [typeof h.getFile, typeof h.createWritable, typeof h.queryPermission, typeof h.requestPermission, typeof h.isSameEntry].join()
  out.name = h.name
  out.first = await stamp(h)
  out.sameEntry = [await h.isSameEntry(h), await h.isSameEntry(make('plan.html', 'one'))]

  // a write in two chunks (string, Blob); nothing changes before close
  let w = await h.createWritable()
  await w.write('tw')
  await w.write(new Blob(['o é✓']))
  out.beforeClose = h.text
  await w.close()
  out.second = await stamp(h)
  out.writesAfterClose = h.writes
  out.closedTwice = await failure(w.close())

  // abort discards
  w = await h.createWritable()
  await w.write('never')
  await w.abort()
  out.afterAbort = await stamp(h)
  out.writesAfterAbort = h.writes

  // an outside write through .text, twice within the same millisecond
  const earlier = await h.getFile()
  h.text = 'three'
  const m1 = h.lastModified
  h.text = 'three'
  out.outside = { text: h.text, moved: m1 > out.second.m, movedAgain: h.lastModified > m1, writes: h.writes }
  out.snapshot = [await earlier.text(), earlier.lastModified === out.second.m, earlier.size]

  // fail = 'close': rejects, text and stamp stay, and it keeps failing until reset
  h.fail = 'close'
  const before = await stamp(h)
  w = await h.createWritable()
  await w.write('lost')
  out.closeFail = await failure(w.close())
  out.closeFailAbort = await failure(w.abort())
  w = await h.createWritable()
  await w.write('lost again')
  out.closeFailAgain = await failure(w.close())
  const after = await stamp(h)
  out.closeFailKept = { text: h.text, sameStamp: after.m === before.m && after.s === before.s, writes: h.writes }
  h.fail = null
  w = await h.createWritable()
  await w.write('four')
  await w.close()
  out.afterReset = { text: h.text, writes: h.writes }

  // fail = 'write'
  h.fail = 'write'
  w = await h.createWritable()
  out.writeFail = await failure(w.write('lost'))
  out.writeFailClose = await failure(w.close())
  await w.abort()
  out.writeFailKept = h.text

  // fail = 'getFile'
  h.fail = 'getFile'
  out.getFileFail = await failure(h.getFile())

  // fail = 'NotAllowedError' (or any other DOMException name): createWritable rejects
  h.fail = 'NotAllowedError'
  out.notAllowed = await failure(h.createWritable())
  h.fail = 'SecurityError'
  out.security = await failure(h.createWritable())
  h.fail = null
  out.keepExisting = await failure(h.createWritable({ keepExistingData: true }))

  // permission
  const p = make('p.html', 'x', { permission: 'prompt' })
  out.prompt = {
    query: await p.queryPermission({ mode: 'readwrite' }),
    queryBare: await p.queryPermission(),
    write: await failure(p.createWritable()),
    read: await failure(p.getFile()),
  }
  let asked = null
  p.onRequest = (descriptor) => {
    asked = descriptor && descriptor.mode
    return 'denied'
  }
  out.denied = { answer: await p.requestPermission({ mode: 'readwrite' }), asked, now: p.permission }
  p.onRequest = () => 'granted'
  out.granted = {
    answer: await p.requestPermission({ mode: 'readwrite' }),
    query: await p.queryPermission({ mode: 'readwrite' }),
    read: await failure(p.getFile()),
    write: await failure(p.createWritable()),
  }
  // the strict model of a handle restored in a new browser session: reads need permission too
  const restored = make('restored.html', 'x', { permission: 'prompt', readPermission: 'prompt' })
  out.restored = {
    read: await failure(restored.getFile()),
    queryRead: await restored.queryPermission({ mode: 'read' }),
    queryWrite: await restored.queryPermission({ mode: 'readwrite' }),
    write: await failure(restored.createWritable()),
    answer: await restored.requestPermission({ mode: 'readwrite' }),
    readAfter: await failure(restored.getFile()),
    writeAfter: await failure(restored.createWritable()),
  }
  out.defaultRequest = await make('d.html', '', { permission: 'prompt' }).requestPermission({ mode: 'readwrite' })

  // two writables at once: both work, the last close wins
  const two = make('two.html', 'base')
  const a = await two.createWritable()
  const b = await two.createWritable()
  await a.write('from a')
  await b.write('from b')
  await b.close()
  const afterB = two.text
  await a.close()
  out.two = { afterB, afterA: two.text, writes: two.writes }

  out.calls = p.calls
  return out
}

function checkFake(where, f) {
  const n = (name) => 'fake handle (' + where + '): ' + name
  t.eq(f.shape, 'function,function,function,function,function', n('has getFile, createWritable, queryPermission, requestPermission, isSameEntry'))
  t.eq(f.name, 'plan.html', n('has the name it was made with'))
  t.eq([f.first.text, f.first.s, f.first.name], ['one', 3, 'plan.html'], n('getFile gives name, size and text()'))
  t.ok(Number.isFinite(f.first.m), n('getFile gives a numeric lastModified'), 'got ' + f.first.m)
  t.eq(f.sameEntry, [true, false], n('isSameEntry is true only for itself'))
  t.eq(f.beforeClose, 'one', n('nothing changes before close()'))
  t.eq(f.second.text, 'two é✓', n('close() replaces the text with the written chunks (string and Blob)'))
  t.eq(f.second.s, 9, n('size is the UTF-8 byte length'))
  t.ok(f.second.m > f.first.m, n('lastModified strictly increases on close()'), f.first.m + ' → ' + f.second.m)
  t.eq(f.writesAfterClose, 1, n('.writes counts successful closes'))
  t.eq(f.closedTwice, 'other:TypeError', n('a closed writable cannot be closed again'))
  t.eq([f.afterAbort.text, f.afterAbort.m, f.afterAbort.s], [f.second.text, f.second.m, f.second.s], n('abort() leaves text, lastModified and size alone'))
  t.eq(f.writesAfterAbort, 1, n('abort() does not count as a write'))
  t.eq(f.outside, { text: 'three', moved: true, movedAgain: true, writes: 1 }, n('setting .text is an outside write: lastModified moves every time, .writes does not'))
  t.eq(f.snapshot, ['two é✓', true, 9], n('a getFile() result is a snapshot: later changes do not show in it'))
  t.eq(f.closeFail, 'DOMException:NoModificationAllowedError', n("fail='close' rejects close() with a DOMException"))
  t.eq(f.closeFailAbort, 'resolved', n('abort() after a failed close() resolves'))
  t.eq(f.closeFailAgain, 'DOMException:NoModificationAllowedError', n("fail='close' stays in force until reset"))
  t.eq(f.closeFailKept, { text: 'three', sameStamp: true, writes: 1 }, n("fail='close' leaves .text, the stamp and .writes unchanged"))
  t.eq(f.afterReset, { text: 'four', writes: 2 }, n('fail=null: the next write succeeds'))
  t.eq(f.writeFail, 'DOMException:QuotaExceededError', n("fail='write' rejects write() with a DOMException"))
  t.eq(f.writeFailClose, 'other:TypeError', n('a writable whose write failed cannot be closed'))
  t.eq(f.writeFailKept, 'four', n("fail='write' leaves .text unchanged"))
  t.eq(f.getFileFail, 'DOMException:NotFoundError', n("fail='getFile' rejects getFile() with a DOMException"))
  t.eq(f.notAllowed, 'DOMException:NotAllowedError', n("fail='NotAllowedError' rejects createWritable() with that DOMException"))
  t.eq(f.security, 'DOMException:SecurityError', n("fail='SecurityError' rejects createWritable() with that DOMException"))
  t.eq(f.keepExisting, 'other:TypeError', n('keepExistingData is refused (S4)'))
  t.eq(f.prompt, { query: 'prompt', queryBare: 'prompt', write: 'DOMException:NotAllowedError', read: 'resolved' }, n("permission='prompt': queryPermission says so, createWritable rejects with NotAllowedError, reads still work"))
  t.eq(f.denied, { answer: 'denied', asked: 'readwrite', now: 'denied' }, n('requestPermission() asks onRequest and stores its answer'))
  t.eq(f.granted, { answer: 'granted', query: 'granted', read: 'resolved', write: 'resolved' }, n('after a granted request, reads and writes work'))
  t.eq(
    f.restored,
    { read: 'DOMException:NotAllowedError', queryRead: 'prompt', queryWrite: 'prompt', write: 'DOMException:NotAllowedError', answer: 'granted', readAfter: 'resolved', writeAfter: 'resolved' },
    n("readPermission='prompt' makes getFile reject too, until a request is granted"),
  )
  t.eq(f.defaultRequest, 'granted', n('onRequest defaults to granting'))
  t.eq(f.two, { afterB: 'from b', afterA: 'from a', writes: 2 }, n('two writables at once: the last close wins'))
  t.eq(f.calls, { getFile: 2, createWritable: 2, write: 0, close: 0, abort: 0, queryPermission: 3, requestPermission: 2 }, n('.calls counts attempts, failed ones included'))
}

checkFake('node', await exerciseFake(makeFakeHandle))

const b = await launch()
try {
  console.log('# Chromium ' + b.browser.version())
  const ctx = await b.newContext()
  const page = await openApp(ctx, '/blank.html', { wait: false })

  // ---- spec section 3: the environment ----
  const env = await page.evaluate(() => ({
    origin: location.origin,
    secure: window.isSecureContext,
    openPicker: typeof window.showOpenFilePicker,
    savePicker: typeof window.showSaveFilePicker,
    locks: typeof (navigator.locks && navigator.locks.request),
    opfs: typeof (navigator.storage && navigator.storage.getDirectory),
    visible: document.visibilityState,
  }))
  t.eq(env.origin, b.server.origin, 'the page is served from the test server on http://127.0.0.1')
  t.ok(env.secure, 'http://127.0.0.1 is a secure context')
  t.eq(env.openPicker, 'function', 'showOpenFilePicker exists')
  t.eq(env.savePicker, 'function', 'showSaveFilePicker exists')
  t.eq(env.locks, 'function', 'navigator.locks exists')
  t.eq(env.opfs, 'function', 'navigator.storage.getDirectory exists')
  t.eq(env.visible, 'visible', 'a headless page is visible (W1 polls only while visible)')

  // ---- spec section 3: an origin-private handle and its writable ----
  const w = await page.evaluate(async () => {
    const out = {}
    const stamp = async (handle) => {
      const file = await handle.getFile()
      return { m: file.lastModified, s: file.size, text: await file.text() }
    }
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('probe.html', { create: true })
    out.kind = handle.kind + ':' + handle.name
    out.createWritable = typeof handle.createWritable
    out.permission = await handle.queryPermission({ mode: 'readwrite' })

    let writable = await handle.createWritable()
    await writable.write('first')
    await writable.close()
    out.first = await stamp(handle)

    await window.__t.sleep(40)
    writable = await handle.createWritable()
    await writable.write(new Blob(['second, longer é✓'], { type: 'text/html' }))
    out.beforeClose = await stamp(handle)
    await writable.close()
    out.second = await stamp(handle)

    await window.__t.sleep(40)
    writable = await handle.createWritable()
    await writable.write('never')
    await writable.abort()
    out.afterAbort = await stamp(handle)

    await window.__t.sleep(40)
    writable = await handle.createWritable()
    await writable.write('SECOND, LONGER é✓')
    await writable.close()
    out.sameSize = await stamp(handle)
    return out
  })
  t.eq(w.kind, 'file:probe.html', 'an origin-private handle is a file handle with a name')
  t.eq(w.createWritable, 'function', 'an origin-private handle supports createWritable')
  t.eq(w.permission, 'granted', "queryPermission({ mode: 'readwrite' }) returns 'granted'")
  t.eq([w.first.text, w.first.s], ['first', 5], 'write + close stores the text; size is its byte length')
  t.eq(w.beforeClose, w.first, 'before close() the file is unchanged (text, lastModified, size)')
  t.eq(w.second.text, 'second, longer é✓', 'close() replaces the content (written as a Blob)')
  t.eq(w.second.s, 20, 'size is the UTF-8 byte length after a write')
  t.ok(w.second.m > w.first.m, 'lastModified increases after a write', w.first.m + ' → ' + w.second.m)
  t.ok(w.second.s !== w.first.s, 'size changes after a write of a different length')
  t.eq(w.afterAbort.text, w.second.text, 'abort() leaves the file unchanged')
  t.eq([w.afterAbort.m, w.afterAbort.s], [w.second.m, w.second.s], 'abort() leaves lastModified and size unchanged')
  t.ok(w.sameSize.s === w.second.s && w.sameSize.m > w.second.m, 'a same-size write still changes lastModified', JSON.stringify([w.second, w.sameSize]))

  // ---- two writables on one file ----
  const two = await page.evaluate(async () => {
    const out = { opened: 0 }
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('two.html', { create: true })
    const read = async () => (await handle.getFile()).text()
    await window.__t.seed('two.html', 'base')
    try {
      const a = await handle.createWritable()
      out.opened++
      const b = await handle.createWritable()
      out.opened++
      await a.write('from a')
      await b.write('from b')
      await b.close()
      out.afterB = await read()
      await a.close()
      out.afterA = await read()
      // an outside writer (its own handle) while a writable is open
      const mine = await handle.createWritable()
      await mine.write('mine')
      await window.__t.write('two.html', 'outside')
      out.afterOutside = await read()
      await mine.close()
      out.afterMine = await read()
    } catch (err) {
      out.error = err.name + ': ' + err.message
    }
    return out
  })
  t.eq(two.error, undefined, 'two writables on one file raise no error')
  t.eq(two.opened, 2, 'two writables opened on the same file at once both succeed')
  t.eq([two.afterB, two.afterA], ['from b', 'from a'], 'with two writables the last close wins')
  t.eq([two.afterOutside, two.afterMine], ['outside', 'mine'], 'an outside write lands while a writable is open; the later close replaces it')

  // ---- a handle through IndexedDB, in this document and after a reload ----
  const idbGet =
    "new Promise((resolve, reject) => { const open = indexedDB.open('probe-handles', 1);" +
    " open.onupgradeneeded = () => open.result.createObjectStore('handles');" +
    ' open.onerror = () => reject(open.error); open.onsuccess = () => resolve(open.result) })'
  const idb = await page.evaluate(async (openDb) => {
    const handle = await window.__t.handle('probe.html')
    const db = await eval(openDb)
    await new Promise((resolve, reject) => {
      const tx = db.transaction('handles', 'readwrite')
      tx.objectStore('handles').put(handle, 'remembered')
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    const back = await new Promise((resolve, reject) => {
      const request = db.transaction('handles').objectStore('handles').get('remembered')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return {
      isHandle: back instanceof FileSystemFileHandle,
      distinct: back !== handle,
      same: await handle.isSameEntry(back),
      other: await back.isSameEntry(await window.__t.handle('two.html')),
      name: back.name,
      text: await (await back.getFile()).text(),
    }
  }, idbGet)
  t.ok(idb.isHandle && idb.distinct, 'IndexedDB gives back a FileSystemFileHandle (a new object)')
  t.eq([idb.same, idb.other], [true, false], 'a handle survives a round trip through IndexedDB (isSameEntry true)')
  t.eq([idb.name, idb.text], ['probe.html', 'SECOND, LONGER é✓'], 'the handle read back from IndexedDB reads the file')

  await page.reload()
  const remembered = await page.evaluate(async (openDb) => {
    const db = await eval(openDb)
    const back = await new Promise((resolve, reject) => {
      const request = db.transaction('handles').objectStore('handles').get('remembered')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    const permission = await back.queryPermission({ mode: 'readwrite' })
    const writable = await back.createWritable()
    await writable.write('written after reload')
    await writable.close()
    return {
      helpers: typeof window.__t.seed,
      same: await back.isSameEntry(await window.__t.handle('probe.html')),
      permission,
      text: await window.__t.read('probe.html'),
    }
  }, idbGet)
  t.eq(remembered.helpers, 'function', '__t is installed again after a reload')
  t.eq(remembered, { helpers: 'function', same: true, permission: 'granted', text: 'written after reload' }, 'after a reload the remembered handle is the same entry, still granted, and writable')

  // ---- the __t helpers ----
  const h = await page.evaluate(async () => {
    const out = {}
    const failure = async (promise) => {
      try {
        await promise
        return 'resolved'
      } catch (err) {
        return err.name + ': ' + err.message
      }
    }
    const tt = window.__t
    out.api = ['seed', 'read', 'write', 'handle', 'link', 'fake', 'saved', 'until', 'dataOf', 'sleep'].filter((k) => typeof tt[k] !== 'function')

    await tt.seed('h.html', 'seeded é✓')
    out.seeded = await tt.read('h.html')
    out.stat1 = await tt.stat('h.html')
    await tt.seed('h.html', 'again')
    out.reseeded = await tt.read('h.html')

    const held = await tt.handle('h.html')
    await tt.sleep(40)
    await tt.write('h.html', 'outside write')
    out.written = await tt.read('h.html')
    out.seenByHeld = await (await held.getFile()).text()
    out.stat2 = await tt.stat('h.html')
    out.writeMissing = await failure(tt.write('missing.html', 'x'))
    out.readMissing = await failure(tt.read('missing.html'))

    const again = await tt.handle('h.html')
    out.handle = [held instanceof FileSystemFileHandle, held.name, held !== again, await held.isSameEntry(again)]
    const fresh = await tt.handle('fresh.html')
    out.fresh = [fresh.name, await tt.read('fresh.html')]
    await tt.remove('fresh.html')
    out.removed = await failure(tt.read('fresh.html'))

    let t0 = performance.now()
    await tt.sleep(120)
    out.slept = performance.now() - t0

    t0 = performance.now()
    let polls = 0
    out.untilValue = await tt.until(() => (++polls >= 4 ? { polls } : null), 5000, 'fourth poll')
    out.untilTook = performance.now() - t0
    out.untilAsync = await tt.until(async () => 'yes')
    t0 = performance.now()
    out.untilTimeout = await failure(tt.until(() => false, 300, 'never true'))
    out.untilTimeoutTook = performance.now() - t0
    out.untilThrows = await failure(tt.until(() => { throw new Error('not yet') }, 150, 'throwing check'))

    out.data = tt.dataOf('<!DOCTYPE html>\n<title>x</title>\n<script type="application/planfile+json" id="planfile-data">\r\n{"format":"planfile","records":[{"id":"ws"}]}\r\n</scr' + 'ipt>\n<script id="planfile-js">1</scr' + 'ipt>\n')
    out.noData = await failure((async () => tt.dataOf('<html></html>'))())

    const fake = tt.fake('f.html', 'fake text', { permission: 'prompt' })
    out.fake = [fake.name, fake.text, fake.permission, fake === window.__makeFakeHandle('f.html', 'fake text')]

    // link and saved against a stand-in for the app
    const status = { state: 'linked', dirty: true, saving: true }
    let linked = null
    window.planfile = {
      file: {
        get status() {
          return { ...status }
        },
        async link(handle) {
          linked = handle
          return 'linked ' + handle.name
        },
      },
    }
    out.link = [await tt.link('h.html'), linked instanceof FileSystemFileHandle, await linked.isSameEntry(held)]
    out.savedEarly = await failure(tt.saved(200))
    setTimeout(() => {
      status.dirty = false
    }, 100)
    setTimeout(() => {
      status.saving = false
    }, 200)
    t0 = performance.now()
    out.saved = await tt.saved()
    out.savedTook = performance.now() - t0
    delete window.planfile
    return out
  })
  t.eq(h.api, [], '__t has seed, read, write, handle, link, fake, saved, until, dataOf, sleep')
  t.eq(h.seeded, 'seeded é✓', '__t.seed creates a file and __t.read returns its text')
  t.eq(h.reseeded, 'again', '__t.seed overwrites an existing file')
  t.eq([h.written, h.seenByHeld], ['outside write', 'outside write'], '__t.write replaces the text, and a handle obtained earlier sees it')
  t.eq([h.stat1.size, h.stat2.size], [12, 13], '__t.stat gives the byte size')
  t.ok(h.stat2.lastModified > h.stat1.lastModified, 'an outside write changes lastModified', JSON.stringify([h.stat1, h.stat2]))
  t.ok(h.writeMissing.startsWith('NotFoundError'), '__t.write does not create a missing file', h.writeMissing)
  t.ok(h.readMissing.startsWith('NotFoundError'), '__t.read of a missing file rejects', h.readMissing)
  t.eq(h.handle, [true, 'h.html', true, true], '__t.handle returns a FileSystemFileHandle; each call a new object for the same entry')
  t.eq(h.fresh, ['fresh.html', ''], '__t.handle creates an empty file when there is none')
  t.ok(h.removed.startsWith('NotFoundError'), '__t.remove deletes the file', h.removed)
  t.ok(h.slept >= 115 && h.slept < 3000, '__t.sleep waits about the time asked', 'took ' + h.slept + ' ms')
  t.eq(h.untilValue, { polls: 4 }, '__t.until resolves with the first truthy value')
  t.ok(h.untilTook >= 140 && h.untilTook < 3000, '__t.until polls every 50 ms', 'four polls took ' + h.untilTook + ' ms')
  t.eq(h.untilAsync, 'yes', '__t.until accepts an async check')
  t.ok(h.untilTimeout.startsWith('Error: never true'), '__t.until rejects with the label on timeout', h.untilTimeout)
  t.ok(h.untilTimeoutTook >= 290 && h.untilTimeoutTook < 3000, '__t.until gives up after the timeout', 'took ' + h.untilTimeoutTook + ' ms')
  t.ok(h.untilThrows.startsWith('Error: throwing check') && h.untilThrows.includes('not yet'), '__t.until treats a throwing check as not yet and reports its last error', h.untilThrows)
  t.eq(h.data, { format: 'planfile', records: [{ id: 'ws' }] }, '__t.dataOf parses the data block of a file text')
  t.ok(h.noData.includes('no data block'), '__t.dataOf throws when there is no data block', h.noData)
  t.eq(h.fake, ['f.html', 'fake text', 'prompt', false], '__t.fake makes a fake handle synchronously')
  t.eq(h.link, ['linked h.html', true, true], '__t.link passes the origin-private handle to planfile.file.link')
  t.ok(h.savedEarly.includes('saved') && h.savedEarly.includes('"saving":true'), '__t.saved rejects on timeout and shows file.status', h.savedEarly)
  t.eq(h.saved, { state: 'linked', dirty: false, saving: false }, '__t.saved resolves once linked, not dirty and not saving')
  t.ok(h.savedTook >= 150, '__t.saved waited for both flags', 'took ' + h.savedTook + ' ms')

  // ---- the fake handle in the page (same checks as in Node) ----
  checkFake('page', await page.evaluate('(' + exerciseFake.toString() + ')(window.__t.fake)'))

  // ---- the server ----
  t.eq(page.errors, [], 'the blank page logged no errors (its favicon request included)')
  b.server.put('/replace.html', 'one')
  b.server.put('/data.json', '{"a":1}', 'application/json')
  const s = await page.evaluate(async () => {
    const out = {}
    const missing = await fetch('/nope.html')
    out.missing = [missing.status, missing.headers.get('cache-control')]
    const blank = await fetch('/blank.html?x=1')
    out.blank = [blank.status, blank.headers.get('content-type'), blank.headers.get('cache-control')]
    const put = await fetch('/put me.html', { method: 'PUT', body: 'put from the page é✓' })
    out.put = put.status
    const back = await fetch('/put%20me.html')
    out.back = [back.status, back.headers.get('content-type'), await back.text()]
    out.replaced = [await (await fetch('/replace.html')).text()]
    await fetch('/replace.html', { method: 'PUT', body: 'two' })
    out.replaced.push(await (await fetch('/replace.html')).text())
    await fetch('/data.json', { method: 'PUT', body: '{"a":2}' })
    const json = await fetch('/data.json')
    out.json = [json.headers.get('content-type'), await json.text()]
    out.post = (await fetch('/blank.html', { method: 'POST', body: 'x' })).status
    return out
  })
  t.eq(s.missing, [404, 'no-store'], 'server: an unknown path is 404, with Cache-Control: no-store')
  t.eq(s.blank, [200, 'text/html; charset=utf-8', 'no-store'], 'server: GET serves an entry as text/html; charset=utf-8, no-store')
  t.ok(s.put >= 200 && s.put < 300, 'server: PUT is accepted', 'status ' + s.put)
  t.eq(s.back, [200, 'text/html; charset=utf-8', 'put from the page é✓'], 'server: PUT creates an entry that GET then serves')
  t.eq(s.replaced, ['one', 'two'], 'server: PUT replaces an entry made with server.put')
  t.eq(s.json, ['application/json', '{"a":2}'], 'server: an entry keeps its content type when replaced')
  t.eq(b.server.get('/put me.html'), 'put from the page é✓', 'server.get(path) returns what was PUT over HTTP')
  t.eq(b.server.get('/nope.html'), undefined, 'server.get(path) is undefined for an unknown path')
  t.eq(b.server.url('/a.html'), b.server.origin + '/a.html', 'server.url(path) is origin + path')
  t.eq(s.post, 404, 'server: anything but GET and PUT is 404')
  t.ok(page.errors.length >= 1 && page.errors.some((line) => line.includes('/nope.html')), 'page.errors records a failed load with its URL', JSON.stringify(page.errors))

  // ---- openApp: helpers and init before page scripts, page.errors ----
  b.server.put(
    '/early.html',
    '<!DOCTYPE html><title>early</title><script>window.early = [typeof window.__t, typeof window.__t.fake, window.initRan, window.stringInit];' +
      ' console.error("logged on purpose"); throw new Error("thrown on purpose")</script>',
  )
  const early = await openApp(ctx, '/early.html', {
    wait: false,
    init: () => {
      window.initRan = typeof window.__t
    },
  })
  t.eq(await early.evaluate(() => window.early.slice(0, 3)), ['object', 'function', 'object'], 'openApp installs __t, then init (a function), before any page script runs')
  t.ok(early.errors.length === 2 && early.errors[0].includes('logged on purpose') && early.errors[1].includes('thrown on purpose'), 'page.errors records console errors and uncaught page errors', JSON.stringify(early.errors))
  const early2 = await openApp(ctx, b.server.url('/early.html'), { wait: false, init: 'window.stringInit = "from a string"' })
  t.eq(await early2.evaluate(() => window.early[3]), 'from a string', 'openApp accepts init as a string and an absolute URL')

  b.server.put('/app.html', '<!DOCTYPE html><title>app</title><script>setTimeout(() => { let done; window.planfile = { whenReady: new Promise((r) => { done = r }) }; setTimeout(() => { window.planfile.ready = true; done() }, 150) }, 150)</script>')
  const app = await openApp(ctx, '/app.html')
  t.eq(await app.evaluate(() => window.planfile.ready), true, 'openApp waits for window.planfile and planfile.whenReady')
  let refused = ''
  try {
    await openApp(ctx, '/not-there.html')
  } catch (err) {
    refused = err.message
  }
  t.ok(refused.includes('404'), 'openApp with wait rejects when the page is missing', refused)

  // ---- two pages in one context (what the two-tab tests rely on) ----
  const second = await openApp(ctx, '/blank.html', { wait: false })
  const pair = await second.evaluate(async () => ({
    text: await window.__t.read('h.html'),
    visible: document.visibilityState,
  }))
  t.eq(pair.text, 'outside write', 'two pages in one context share origin-private files')
  t.eq([pair.visible, await page.evaluate(() => document.visibilityState)], ['visible', 'visible'], 'two pages in one context are both visible')
  await page.evaluate(() => {
    window.lockHeld = new Promise((resolve) => {
      navigator.locks.request('planfile:probe', () => new Promise((release) => {
        window.releaseLock = release
        resolve()
      }))
    })
    return window.lockHeld
  })
  const busy = await second.evaluate(() => navigator.locks.request('planfile:probe', { ifAvailable: true }, (lock) => lock === null))
  await page.evaluate(() => window.releaseLock())
  const free = await second.evaluate(() => navigator.locks.request('planfile:probe', { ifAvailable: true }, (lock) => lock !== null))
  t.eq([busy, free], [true, true], 'a lock held by one page is unavailable to the other until released')

  const other = await b.newContext()
  const isolated = await (await openApp(other, '/blank.html', { wait: false })).evaluate(async () => {
    try {
      await window.__t.read('h.html')
      return 'shared'
    } catch (err) {
      return err.name
    }
  })
  t.eq(isolated, 'NotFoundError', 'a fresh context starts with empty origin-private storage')
} catch (err) {
  t.ok(false, 'the probe ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
await b.close()
const serverDown = await fetch(b.server.url('/blank.html')).then(() => false, () => true)
t.ok(!b.browser.isConnected() && serverDown, 'close() stops the browser and the server, and may be called again')
t.done()
