// M6, DECISIONS 68: the file is not where it was. A drive was pulled, the file was moved or renamed, or the drive
// has another letter now: the handle the browser gave no longer finds the file (getFile() rejects, NotFoundError).
//   1. Found by a look (W1) while nothing is unsaved: the state is `error` and says why; no retry calls the page
//      saved before the file was read again; when the file is back the page carries on by itself.
//   2. The file comes back while the tab was away: coming back to the tab looks at once.
//   3. The file comes back half-written: the page is not left in `error` with nothing looking any more.
//   4. Work made while the file is away is in the draft, and goes into the file where it is picked now (link()).
//      A file of another workspace is refused, and nothing is let go.
//   5. A remembered handle that points at a place the file has left (P1 keys by name, not by place): "Allow saving"
//      lets the page go of it and forgets it, so that the next click is a picker and not the same dead end.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { emptyData } from '../../src/core/format.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-gone')
const html = distText()
const FILE = 'planfile.html'

const look = () => {
  const p = window.planfile
  const fake = window.fake
  const key = 'planfile:draft:' + p.store.docId
  return {
    state: p.file.status.state,
    dirty: p.file.status.dirty,
    fileName: p.file.status.fileName,
    code: p.file.status.error && p.file.status.error.code,
    writes: fake ? fake.writes : -1,
    reads: fake ? fake.calls.getFile : -1,
    drafted: localStorage.getItem(key) || '',
    heard: window.heard ? window.heard.slice() : [],
    cards: p.store.list('card').map((c) => c.title),
  }
}

/** In the page: link a fake of the fresh file, and save one card into it. */
const setUp = async (html) => {
  const p = window.planfile
  window.heard = []
  p.on('error', (e) => window.heard.push(e.code))
  window.fake = window.__t.fake('planfile.html', html)
  await p.file.link(window.fake)
  p.store.tx('setup', (tx) => {
    const board = tx.create('board', { name: 'Board' })
    window.listId = tx.create('list', { board, name: 'List' })
    tx.create('card', { list: window.listId, title: 'saved before the file went' })
  })
  await window.__t.saved()
  window.firstText = window.fake.text
  return p.file.status.state
}

const b = await launch()
try {
  // ================= 1. a look finds the file gone, with nothing unsaved =================
  {
    const page = await openApp(await b.newContext(), '/planfile.html')
    t.eq(await page.evaluate(setUp, html), 'linked', '(set-up) linked, and one card saved')
    await page.evaluate(async () => {
      window.fake.fail = 'getFile'
      window.goneAt = Date.now()
      await window.__t.until(() => window.planfile.file.status.state === 'error', 4000, 'the look that finds the file gone')
    })
    const gone = await page.evaluate(look)
    t.eq([gone.state, gone.code, gone.dirty], ['error', 'NotFoundError', false], 'a look that cannot find the file: the state is error and names the cause, though nothing is unsaved')
    t.eq([gone.heard, gone.drafted], [['NotFoundError'], ''], 'one error event; nothing is unsaved, so there is no draft')
    // S8: the first retry comes 3 seconds after the failure. It must read the file, and not call the page saved.
    const retried = await page.evaluate(async () => {
      const before = window.fake.calls.getFile
      const states = []
      window.planfile.on('status', (st) => states.push(st.state))
      await window.__t.until(() => window.fake.calls.getFile > before, 6000, 'a retry reads the file')
      await window.__t.sleep(300)
      return { waited: Date.now() - window.goneAt, states, state: window.planfile.file.status.state }
    })
    t.ok(retried.waited >= 2900 && retried.waited < 5000, 'S8 the file is looked for again about 3 seconds later', 'after ' + retried.waited + ' ms')
    t.eq([retried.state, retried.states.includes('linked')], ['error', false], 'and while it is still away, the page never says "linked": nothing is called saved before the file was read')
    await page.evaluate(async () => {
      window.fake.fail = null
      await window.__t.until(() => window.planfile.file.status.state === 'linked', 9000, 'the retry that finds the file again')
    })
    const back = await page.evaluate(look)
    t.eq([back.state, back.code, back.dirty, back.writes], ['linked', null, false, gone.writes], 'the file is back: linked again by itself, and nothing had to be written')

    // ================= 2. coming back to the tab looks at once =================
    const focus = await page.evaluate(async () => {
      const p = window.planfile
      window.fake.fail = 'getFile'
      await window.__t.until(() => p.file.status.state === 'error', 4000, 'gone again')
      window.fake.fail = null
      const at = Date.now()
      window.dispatchEvent(new Event('focus'))
      await window.__t.until(() => p.file.status.state === 'linked', 1500, 'coming back to the tab finds the file')
      return Date.now() - at
    })
    t.ok(focus < 1500, 'coming back to the tab looks for the file at once, and does not wait for the next retry', focus + ' ms')

    // ================= 3. the file comes back half-written =================
    const half = await page.evaluate(async () => {
      const p = window.planfile
      const good = window.fake.text
      window.fake.fail = 'getFile'
      await window.__t.until(() => p.file.status.state === 'error', 4000, 'gone a third time')
      window.fake.text = 'somebody is half-way through writing this'
      window.fake.fail = null
      window.dispatchEvent(new Event('focus'))
      await window.__t.until(() => p.file.status.state !== 'error', 2000, 'the file is there, though not readable yet')
      const meanwhile = p.file.status.state
      const reads = window.fake.calls.getFile
      await window.__t.sleep(2500)
      const looking = window.fake.calls.getFile > reads
      window.fake.text = good
      await window.__t.until(() => p.file.status.state === 'linked' && window.fake.calls.getFile > reads + 2, 4000, 'the readable file is taken up')
      return { meanwhile, looking, state: p.file.status.state, dirty: p.file.status.dirty, text: window.fake.text === good }
    })
    t.eq([half.meanwhile, half.looking], ['linked', true], 'a file that is back but half-written: the page leaves "error" and goes on looking at it (W2)')
    t.eq([half.state, half.dirty, half.text], ['linked', false, true], 'and carries on once it is readable')

    t.eq(page.errors, [], '1 to 3: a file that is away is not a console error')
  }
  {
    // ---- and a file that held another workspace before it went is not "linked" when it is back ----
    // (a page that was loaded with a docId: a fresh file's is still open to whoever saves first)
    const mine = fileWith(html, { ...emptyData(SCHEMA), docId: 'w_0thegoneworkspc' })
    b.server.put('/gone-doc.html', mine)
    const page = await openApp(await b.newContext(), '/gone-doc.html')
    await page.evaluate(setUp, mine)
    const foreign = await page.evaluate(async (otherHtml) => {
      const p = window.planfile
      const writes = window.fake.writes
      window.fake.text = otherHtml
      await window.__t.until(() => p.file.status.state === 'conflict', 4000, 'the file holds another workspace')
      window.fake.fail = 'getFile'
      await window.__t.until(() => p.file.status.state === 'error', 4000, 'and is gone')
      const states = []
      p.on('status', (st) => states.push(st.state))
      window.fake.fail = null
      window.dispatchEvent(new Event('focus'))
      await window.__t.until(() => p.file.status.state !== 'error', 2000, 'and is back')
      await window.__t.sleep(1500)
      return { states: Array.from(new Set(states)), state: p.file.status.state, code: p.file.status.error && p.file.status.error.code, untouched: window.fake.text === otherHtml && window.fake.writes === writes }
    }, fileWith(html, { ...emptyData(SCHEMA), docId: 'w_0anotherworkspc' }))
    t.eq(foreign, { states: ['conflict'], state: 'conflict', code: 'E_DIFFERENT_DOC', untouched: true }, 'a file that held another workspace when it went away is a conflict again when it is back, never "linked", and nothing is written into it')
    t.eq(page.errors, [], 'a conflict that went away: no console errors')
  }

  // ================= 4. work made while the file is away goes into the file where it is now =================
  {
    const OTHER = 'w_0anotherworkspc'
    const page = await openApp(await b.newContext(), '/planfile.html')
    await page.evaluate(setUp, html)
    const away = await page.evaluate(async () => {
      const p = window.planfile
      p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'saved later, into the old place' }))
      await window.__t.saved()
      window.fake.fail = 'getFile'
      p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'made while the file was away' }))
      await window.__t.until(() => p.file.status.state === 'error' && (localStorage.getItem('planfile:draft:' + p.store.docId) || '').includes('made while the file was away'), 5000, 'error, and the draft')
    }).then(() => page.evaluate(look))
    t.eq([away.state, away.code, away.dirty], ['error', 'NotFoundError', true], 'a save that cannot find the file: error, still dirty')
    t.ok(away.drafted.includes('made while the file was away'), 'K1 the work is in the draft')

    const wrong = await page.evaluate(async (otherHtml) => {
      const p = window.planfile
      const other = window.__t.fake('planfile.html', otherHtml)
      const said = await p.file.link(other).then(() => 'linked', (err) => (typeof err.code === 'string' ? err.code : err.name))
      return { said, state: p.file.status.state, writes: other.writes, drafted: (localStorage.getItem('planfile:draft:' + p.store.docId) || '').includes('made while the file was away') }
    }, fileWith(html, { ...emptyData(SCHEMA), docId: OTHER }))
    t.eq(wrong, { said: 'E_DIFFERENT_DOC', state: 'error', writes: 0, drafted: true }, 'picking a file of another workspace is refused: nothing is written into it, and the page and its draft stay as they were')

    // The file where it is now: the same workspace as it was one save earlier (the stick was last written elsewhere).
    const found = await page.evaluate(async () => {
      const p = window.planfile
      const dead = window.fake
      window.fake = window.__t.fake('planfile.html', window.firstText)
      const answer = await p.file.link(window.fake)
      await window.__t.saved()
      const reads = dead.calls.getFile
      await window.__t.sleep(4000) // longer than the retry that was waiting for the old place
      return { answer: answer.state, deadReads: dead.calls.getFile - reads, deadWrites: dead.writes }
    })
    const here = await page.evaluate(look)
    t.eq([found.answer, here.state, here.dirty, here.code], ['linked', 'linked', false, null], 'link() of the file where it is now: linked and saved')
    t.eq(here.cards.slice().sort(), ['made while the file was away', 'saved before the file went', 'saved later, into the old place'], 'nothing was lost on the way')
    const text = await page.evaluate(() => window.fake.text)
    t.eq(['saved before the file went', 'saved later, into the old place', 'made while the file was away'].map((title) => text.includes(title)), [true, true, true], 'the file holds what it held, what was saved into the old place since, and what was made while the file was away')
    t.eq([here.drafted, found.deadReads], ['', 0], 'K2 the draft is gone, and the old place is not asked again')
    t.eq(page.errors, [], '4: no console errors')
  }

  // ================= 5. a remembered handle that points at a place the file has left =================
  const seam = (opts) => '(' + ((name, text, opts) => {
    const log = []
    window.fake = window.__makeFakeHandle(name, text, opts)
    window.seamLog = log
    window.__planfileTest = {
      handleStore: {
        get: (key) => (log.push('get'), window.fake),
        put: (key, handle) => void log.push('put ' + (handle === window.fake ? 'the old one' : 'another')),
        delete: (key) => void log.push('delete ' + key),
      },
    }
  }).toString() + ')(' + JSON.stringify(FILE) + ', ' + JSON.stringify(html) + ', ' + JSON.stringify(opts) + ')'
  const KEY = 'null\u001f' + FILE
  {
    // The browser wants a click first (a new session): only the click finds out that the file is not there.
    b.server.put('/planfile.html', html)
    const page = await openApp(await b.newContext(), '/planfile.html', { init: seam({ permission: 'prompt', readPermission: 'prompt', fail: 'getFile' }) })
    const waiting = await page.evaluate(look)
    t.eq([waiting.state, waiting.fileName, waiting.reads], ['needs-permission', FILE, 0], '(set-up) a remembered handle the browser wants a click for: needs-permission, and nothing was read')
    const clicked = await page.evaluate(async () => {
      const p = window.planfile
      const said = await p.file.reconnect().then(() => 'resolved', (err) => (typeof err.code === 'string' ? err.code : err.name))
      const again = await p.file.reconnect().then(() => 'resolved', (err) => (typeof err.code === 'string' ? err.code : err.name))
      return { said, again, asked: window.fake.calls.requestPermission, log: window.seamLog.slice() }
    })
    const after = await page.evaluate(look)
    t.eq([clicked.said, after.state, after.fileName], ['NotFoundError', 'unlinked', null], 'reconnect() on a remembered file that is not there: it rejects with the cause, and the page is let go of the file')
    t.eq([clicked.again, clicked.asked], ['E_STATE', 1], 'so a second click does not ask the browser for the same dead place again')
    t.eq(clicked.log, ['get', 'delete ' + KEY], 'and the handle is forgotten: the next load does not offer it')
    const picked = await page.evaluate(async (html) => {
      const p = window.planfile
      const now = window.__t.fake('planfile.html', html)
      const answer = await p.file.link(now)
      p.store.tx('add', (tx) => tx.create('board', { name: 'made after the file was found' }))
      await window.__t.saved()
      return { state: answer.state, saved: now.text.includes('made after the file was found'), log: window.seamLog.slice(2) }
    }, html)
    t.eq([picked.state, picked.saved, picked.log.includes('put another')], ['linked', true, true], 'the file picked where it is now is linked, saved into, and remembered in its place')
    t.eq(page.errors, [], '5: no console errors')
  }
  {
    // The browser still grants the handle: boot itself finds out.
    const page = await openApp(await b.newContext(), '/planfile.html', { init: seam({ fail: 'getFile' }) })
    const booted = await page.evaluate(() => ({ state: window.planfile.file.status.state, log: window.seamLog.slice() }))
    t.eq([booted.state, booted.log], ['unlinked', ['get', 'delete ' + KEY]], 'a granted remembered handle whose file is not there: the page boots unlinked, and the handle is forgotten')
    // S7: a page that has saved nothing yet, whose file was away for a moment, does not tidy up or write when it is back.
    const idle = await openApp(await b.newContext(), '/planfile.html', { init: seam({}) })
    const quiet = await idle.evaluate(async () => {
      const p = window.planfile
      const linked = p.file.status.state
      let tidied = 0
      const real = p.store.maintain
      p.store.maintain = (...args) => (tidied++, real.apply(p.store, args))
      window.fake.fail = 'getFile'
      await window.__t.until(() => p.file.status.state === 'error', 4000, 'the idle page finds its file gone')
      window.fake.fail = null
      window.dispatchEvent(new Event('focus'))
      await window.__t.until(() => p.file.status.state === 'linked', 2000, 'and back')
      await window.__t.sleep(500)
      return { linked, spied: p.store.maintain !== real, tidied, writes: window.fake.writes, opened: window.fake.calls.createWritable }
    })
    t.eq(quiet, { linked: 'linked', spied: true, tidied: 0, writes: 0, opened: 0 }, 'S7 an idle page whose file was away and is back: linked again without tidying up, and without opening the file for writing')
    t.eq(idle.errors, [], 'S7: no console errors')
    // A file that is only locked for a moment is not forgotten.
    const locked = await openApp(await b.newContext(), '/planfile.html', { init: seam({ readPermission: 'denied' }) })
    const kept = await locked.evaluate(() => window.seamLog.slice())
    t.eq(kept, ['get'], 'a remembered handle that fails for another reason is kept')
    t.eq(page.errors.concat(locked.errors), [], '5 (granted): no console errors')
  }
} catch (err) {
  t.ok(false, 'the test of a file that is gone ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
