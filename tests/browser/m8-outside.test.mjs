// Outside changes, for the whole board with every real module (checklist item U16; docs/BOARD.md rule 2):
// the board repaints; an open dialog, an inline input and a drag survive; a surface whose record is gone closes.
//
// "Outside" is real wherever the harness allows it. Each group below first passes with
//   tab     a second tab on the same file changes the workspace and saves; this page hears it through the file
//   disk    the file is edited by hand: the same header and stamps, other record lines (lines removed, fields changed)
//   writer  another program (what `tools/planfile.mjs` does) loads the file, changes it and saves it: a new header
// and only then uses
//   page    `store.tx(…, { origin: 'external' })` in the page itself, for the long tail of cases.
// Every scenario says which one it used in its assertion names: [tab], [disk], [writer], [page].
//
// What is held to (rule 2): the board repaints at most once per frame; what was typed is never lost, in the same
// input, with its caret; the focus stays or moves to a sensible neighbour, never to <body>; a surface whose record
// is gone closes quietly; nothing writes to a record that is gone; a drag ends cleanly; no console error or
// warning, no browser dialog, no error toast; and in the end the store validates.
//
// The second tab is a real page of the same browser context, connected to the same file; it is only told what to
// change and to save. The file is real too (the browser's own private file system), read and written from outside
// the app.
//
// Four assertions hold other owners' modules to this and fail until those are changed; each is marked "NEEDS" where
// it stands: three about the board's name input when its board leaves the screen (render.js), one about Undo in a
// menu's toast after an outside change (menus.js).
//
// Set M8_ONLY to a part of a scenario's name to run only the scenarios that match, M8_LANES=1 to run them one
// after the other, M8_TIMES=1 to print the seconds since the start in front of every line.

import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith, toSettings } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, extractDataText, locateDataBlock, parseDataText, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { fillMissing, normaliseData } from '../../src/core/normalise.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8 outside changes (browser)')
const html = distText()
const ONLY = process.env.M8_ONLY || ''
if (process.env.M8_TIMES) {
  // for whoever tunes this file: every line with the seconds since the start
  const print = console.log.bind(console)
  const t0 = Date.now()
  console.log = (...args) => print(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...args)
}

// ---------------------------------------------------------------------------------------------------------------
// The fixture: five boards of the same shape, so that a scenario can lose a card, a list or a whole board and the
// next one still finds what it needs. Labels belong to the workspace.
// ---------------------------------------------------------------------------------------------------------------

const BOARDS = 5
function fixture(boards = BOARDS) {
  let ms = Date.UTC(2026, 10, 2, 9, 0, 0)
  let seed = 20261224
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'fxt1' }), now, rand })
  const ids = store.tx('fixture', (tx) => {
    tx.update('ws', { name: 'Outside Works' })
    const labels = { red: tx.create('label', { name: 'Urgent', color: 'red' }), blue: tx.create('label', { name: 'Later', color: 'blue' }), green: tx.create('label', { name: 'Fine', color: 'green' }), spare: tx.create('label', { name: 'Spare', color: 'gray' }) }
    const out = { labels, boards: [] }
    for (let n = 1; n <= boards; n++) {
      const board = tx.create('board', { name: 'Board ' + n })
      const list = (name, extra) => tx.create('list', { board, name, ...extra })
      const todo = list('Todo')
      const doing = list('Doing')
      const later = list('Later')
      const spare = list('Spare')
      const old = list('Old list', { archived: true })
      const card = (where, title, extra) => tx.create('card', { list: where, title, ...extra })
      const c = [1, 2, 3, 4, 5, 6].map((i) => card(todo, 'Todo ' + n + '.' + i, i === 1 ? { desc: 'What it is about.', labels: [labels.red, labels.blue], due: '2027-01-15' } : i === 2 ? { labels: [labels.green] } : {}))
      const e = [1, 2, 3, 4].map((i) => card(doing, 'Doing ' + n + '.' + i))
      const f = [1, 2, 3].map((i) => card(later, 'Later ' + n + '.' + i))
      const g = [1, 2].map((i) => card(spare, 'Spare ' + n + '.' + i))
      const a = [1, 2, 3].map((i) => card(todo, 'Old thing ' + n + '.' + i, { archived: true, archivedAt: new Date(ms - i * 86400000).toISOString() }))
      const o = card(old, 'In the old list ' + n)
      const k = c.slice(0, 3).map((id) => ['First', 'Second', 'Third'].map((text) => tx.create('check', { card: id, text })))
      out.boards.push({ id: board, todo, doing, later, spare, old, c, e, f, g, a, o, k })
    }
    return out
  })
  const data = store.data()
  return { ids, data, text: fileWith(html, serializeData(data)) }
}
const fx = fixture()
const ids = fx.ids
const [b1, b2, b3, b4] = ids.boards
const one = fixture(1) // a workspace with one board: the last board can go
const DOC = fx.data.docId
const newerText = (text) => text.replace('"schema":' + SCHEMA + ',', '"schema":' + (SCHEMA + 1) + ',')
const otherDocText = (text) => text.replace('"docId":"' + DOC + '"', '"docId":"' + DOC.slice(0, -4) + 'zzzz"')

// ---------------------------------------------------------------------------------------------------------------
// In the page: readers (window.__b), the log of changes, and the count of repaints per frame.
// ---------------------------------------------------------------------------------------------------------------

function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, root) => Array.from((root || document).querySelectorAll(q(name)))
  const first = (name, root) => (root || document).querySelector(q(name))
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const store = () => window.planfile.store

  // Changes: every one is logged as origin:label; an outside change also notes the repaint count it met.
  window.__log = []
  window.__ext = 0
  window.__extPaint = 0
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) {
        value.on('change', (e) => {
          window.__log.push(e.origin + ':' + e.label)
          if (e.origin !== 'local' && e.origin !== 'undo' && e.origin !== 'redo') {
            window.__ext++
            window.__extPaint = window.__paint.n
          }
        })
      }
    },
  })

  // Repaints (rule 7): the board's `paint` is the only function of that name that is handed to requestAnimationFrame.
  // `n` counts its runs. `most` is the highest number of paints that were waiting for a frame at one time: two
  // waiting at once would both run in the next frame. `twice` keeps who asked for the second. (An earlier count went
  // by the frame's time stamp; under load it once read two paints in one frame, which could not be reproduced and
  // could not be traced. This count needs no time stamp and says who asked.)
  window.__paint = { n: 0, most: 0, twice: [] }
  const raf = window.requestAnimationFrame.bind(window)
  const unraf = window.cancelAnimationFrame.bind(window)
  const waiting = new Set()
  window.requestAnimationFrame = (fn) => {
    const counts = !!fn && fn.name === 'paint'
    const id = raf((ts) => {
      if (counts) {
        waiting.delete(id)
        window.__paint.n++
      }
      return fn(ts)
    })
    if (counts) {
      waiting.add(id)
      if (waiting.size > window.__paint.most) window.__paint.most = waiting.size
      if (waiting.size > 1) window.__paint.twice.push(new Error('a second paint was asked for').stack)
    }
    return id
  }
  window.cancelAnimationFrame = (id) => {
    waiting.delete(id)
    return unraf(id)
  }

  // A toast leaves by itself after a few seconds. A scenario that is about a toast sets window.__hold: timers of
  // three seconds and more are then not started, so that a slow machine cannot take the toast away before the
  // scenario has pressed its button. (The engine looks at the file once a second: that goes on.)
  const later = window.setTimeout.bind(window)
  window.setTimeout = (fn, ms, ...rest) => (window.__hold && ms >= 3000 ? 0 : later(fn, ms, ...rest))

  const nameOf = (el) => {
    if (!el || el === document.body) return 'BODY'
    if (el === document.documentElement) return 'HTML'
    const own = el.closest('[data-test]')
    const rec = el.closest('[data-id]')
    return [own ? own.getAttribute('data-test') : el.tagName, rec ? rec.getAttribute('data-id') : null]
  }

  window.__b = {
    count: (name) => all(name).filter(seen).length,
    text: (name, id) => {
      const el = all(name).find((x) => seen(x) && (!id || x.closest('[data-id="' + id + '"]')))
      return el ? el.textContent : null
    },
    attr: (name, attr) => (first(name) ? first(name).getAttribute(attr) : null),
    focus: () => nameOf(document.activeElement),
    /** Where the keyboard is, in words a test can hold to: never <body>, and inside the top sheet when one is open. */
    adrift: () => {
      const at = document.activeElement
      if (!at || at === document.body || at === document.documentElement || !at.isConnected) return 'on <body>'
      const sheets = Array.from(document.querySelectorAll('.pf-sheet')).filter(seen)
      const top = sheets[sheets.length - 1]
      if (top && !top.contains(at) && !at.closest('.pf-pop') && !at.closest('.pf-toasts, [data-test="toast"]')) return 'behind the sheet, on ' + JSON.stringify(nameOf(at))
      return ''
    },
    /** A text field: what it holds, the caret, whether it has the focus, and whether it is still the node that was marked. */
    field: (name) => {
      const el = all(name).find(seen)
      return el ? { value: el.value, caret: [el.selectionStart, el.selectionEnd], focused: document.activeElement === el, same: el.__marked === true } : null
    },
    mark: (name) => {
      const el = all(name).find(seen)
      if (el) el.__marked = true
      return !!el
    },
    pop: () => {
      const el = Array.from(document.querySelectorAll('.pf-pop')).find(seen)
      return el ? el.getAttribute('data-test') : null
    },
    sheets: () => Array.from(document.querySelectorAll('.pf-sheet')).filter(seen).map((el) => el.getAttribute('data-test')),
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind') || '', first('toast-text', el) ? first('toast-text', el).textContent : el.textContent]),
    banners: () => (first('banners') ? Array.from(first('banners').children).map((el) => el.getAttribute('data-test')) : []),
    chip: () => (first('file-chip') ? first('file-chip').getAttribute('data-state') : null),
    board: () => (first('board-name') ? first('board-name').textContent : first('board-name-input') ? '(being renamed)' : null),
    lists: () => all('list-column').map((el) => [el.getAttribute('data-id'), first('list-name', el) ? first('list-name', el).textContent : null]),
    cards: (listId) => all('card-tile', document.querySelector(q('list-column') + '[data-id="' + listId + '"]') || document.createElement('div')).map((el) => el.getAttribute('data-id')),
    tile: (id) => {
      const el = document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
      return el ? first('card-title', el).textContent : null
    },
    drag: () => ({ ghost: all('drag-ghost').length, canvas: first('canvas') ? first('canvas').getAttribute('data-drag') : null, lifted: document.querySelectorAll('[data-dragging]').length }),
    rows: (name) => all(name).filter(seen).map((el) => el.getAttribute('data-id') || el.textContent),
    // the store
    rec: (id, fields) => {
      const r = store().get(id)
      return r ? fields.map((f) => store().value(r, f)) : null
    },
    where: (id) => {
      const s = store()
      const r = s.get(id)
      if (!r) return null
      const parent = r.type === 'card' ? r.list : r.type === 'list' ? r.board : null
      const among = s.children(parent, r.type).filter((x) => r.type !== 'card' || x.archived !== true).map((x) => x.id)
      return [parent, among.indexOf(id), among.length]
    },
    health: () => {
      const s = store()
      const data = s.data()
      const problems = (s.problems || []).length
      return { problems, orphans: s.orphans().length, quarantine: (data.quarantine || []).length, errors: all('toast').filter((el) => el.getAttribute('data-kind') === 'error').map((el) => el.textContent) }
    },
  }
}

const q = (name, id) => '[data-test="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '')
const B = (page, method, ...args) => page.evaluate(([m, a]) => window.__b[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
/** Wait until a reader gives the value, then assert it (the last value seen is the detail of a failure). */
async function see(page, method, args, want, name) {
  const ok = await until(page, ([m, a, w]) => JSON.stringify(window.__b[m](...a)) === w, [method, args, JSON.stringify(want)], 8000)
  t.eq(ok ? want : await B(page, method, ...args), want, name)
}
const log = (page) => inPage(page, () => window.__log.splice(0))
const locals = (entries) => entries.filter((x) => x.startsWith('local:'))
const frames = (page, n = 2) => inPage(page, (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step() }), n)

// Scenarios are independent (each opens its own pages on its own file), so two run side by side: the file then
// takes half the time, without weighing on the files that run next to it as a third lane would. M8_LANES=1 runs
// them one after the other, in the order they are written.
const LANES = Math.max(1, Number(process.env.M8_LANES) || 2)
const scenarios = []
function scenario(name, fn) {
  if (!ONLY || name.includes(ONLY)) scenarios.push([name, fn])
}
async function runScenarios() {
  const lane = async () => {
    while (scenarios.length) {
      const [name, fn] = scenarios.shift()
      try {
        await fn()
      } catch (err) {
        t.ok(false, name + ': ran to the end', err && err.stack ? err.stack : String(err))
      }
    }
  }
  await Promise.all(Array.from({ length: LANES }, lane))
}

// ---------------------------------------------------------------------------------------------------------------
// Worlds: a page on the board, connected to its file; with `tab`, a second tab on the same file.
// ---------------------------------------------------------------------------------------------------------------

const b = await launch()
const pages = []

async function openPage(ctx, url, opts) {
  const page = await openApp(ctx, url, opts)
  page.setDefaultTimeout(10000)
  page.warnings = []
  page.dialogs = []
  page.on('console', (msg) => {
    if (msg.type() === 'warning') page.warnings.push(msg.text())
  })
  page.on('dialog', (dialog) => {
    page.dialogs.push(dialog.type() + ': ' + dialog.message())
    dialog.dismiss().catch(() => {})
  })
  pages.push(page)
  return page
}

let worlds = 0
const all = []
async function world({ tab = false, fake = false, source = fx, viewport = { width: 1440, height: 900 } } = {}) {
  const file = 'outside-' + ++worlds + '.html'
  const url = '/' + file
  b.server.put(url, source.text)
  const ctx = await b.newContext({ viewport })
  // `fake`: the page's file is a handle the test can make refuse (tests/lib/fake-handle.mjs), remembered by the engine.
  const init = '(' + installReaders.toString() + ')();' + (fake ? 'window.__fake = window.__makeFakeHandle(' + JSON.stringify(file) + ', ' + JSON.stringify(source.text) + ', {}); window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };' : '')
  const A = await openPage(ctx, url, { view: 'board', init })
  await A.waitForSelector(q('canvas'))
  if (!fake) {
    await inPage(A, async (name) => {
      await window.__t.seed(name, await (await fetch(location.href)).text())
      await window.__t.link(name)
      await window.__t.saved()
    }, file)
  }
  let other = null
  if (tab) {
    other = await openPage(ctx, url, { init })
    await inPage(other, async (name) => {
      await window.__t.link(name)
      await window.__t.saved()
    }, file)
  }
  // The second tab was opened last and would be the one in front: the tab under test must be, or the browser
  // gives it one frame a second. The other tab needs no frames: it is only told what to change.
  if (other) await A.bringToFront()
  await until(A, () => window.__b.chip() === 'linked')
  await log(A)
  A.label = file
  if (other) other.label = file + ' (the other tab)'
  const w = { A, B: other, file, ctx }
  all.push(w)
  w.T = (name, id) => A.locator(q(name, id))
  w.card = (id) => A.locator(q('card-tile', id))
  w.list = (id) => A.locator(q('list-column', id))
  return w
}

// ---------------------------------------------------------------------------------------------------------------
// The ways in for an outside change. All take the same list of steps:
//   ['update', id, patch]   ['remove', id]   ['move', id, { parent, before, after }]   ['create', type, fields]
// ---------------------------------------------------------------------------------------------------------------

const APPLY = 'for (const [kind, a, b] of ops) { if (kind === "update") tx.update(a, b); else if (kind === "remove") tx.remove(a); else if (kind === "move") tx.move(a, b); else if (kind === "create") tx.create(a, b); else throw new Error("unknown step " + kind) }'
const apply = new Function('tx', 'ops', APPLY)

/**
 * Wait until the page holds the outside change and has painted it. The page may hear other things from the file on
 * the way (the other tab saving what it merged), so the wait is for these very steps: every record they update,
 * move or remove is as they left it; steps that only create wait for an outside change to be heard at all.
 */
async function landed(w, from, how, ops = []) {
  const ok = await until(w.A, ([from, ops]) => {
    const s = window.planfile.store
    const plain = (x) => (Array.isArray(x) ? x.slice().sort() : x === undefined || x === false ? null : x) // a field that is not set reads as its default
    const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b))
    const checks = ops.filter((op) => op[0] !== 'create' && !(op[0] === 'move' && !op[2].parent))
    if (!checks.length) return window.__ext > from
    return checks.every(([kind, id, patch]) => {
      const rec = s.get(id)
      if (kind === 'remove') return !rec
      if (!rec) return false
      if (kind === 'move') return (rec.list || rec.board || rec.card) === patch.parent
      return Object.keys(patch).every((key) => same(rec[key], patch[key]))
    })
  }, [from, ops], 20000)
  if (!ok) throw new Error('the outside change [' + how + '] never arrived in the page')
  await frames(w.A, 2) // the repaint that the change asked for has run
}
const mark = (w) => inPage(w.A, () => window.__ext)
/** The first change of each kind waits for the engine's own look at the file (once a second); later ones say
 *  "look now", as the engine does when its tab gets the attention. Either way the change comes through the file. */
const waited = new Set()
async function nudge(w, how) {
  if (waited.has(how)) await inPage(w.A, () => window.dispatchEvent(new Event('focus')))
  waited.add(how)
}
/** The other tab holds what the file holds: it does not change a workspace it has not caught up with. */
async function caughtUp(w) {
  await inPage(w.A, () => window.__t.saved())
  const key = await inPage(w.A, () => window.planfile.store.contentKey())
  await inPage(w.B, async (key) => {
    window.dispatchEvent(new Event('focus'))
    await window.__t.until(() => window.planfile.store.contentKey() === key, 20000, 'the other tab catches up')
    await window.__t.saved()
  }, key)
}
/**
 * Nobody is about to write the file. A second tab that has not caught up may be in the middle of its own save, and what
 * a hand or another program puts into the file in that moment is lost: no lock reaches them. That is not tested here.
 */
async function quietFile(w) {
  if (w.B) await caughtUp(w)
  await settled(w)
}
const settled = (w) => Promise.all([w.A, w.B].filter(Boolean).map((p) => inPage(p, () => window.__t.saved())))

const outside = {
  /** A second tab on the same file makes the change and saves it. */
  async tab(w, ops) {
    if (!w.B) throw new Error('this world has no second tab')
    await caughtUp(w)
    const from = await mark(w)
    await inPage(w.B, async ([src, ops]) => {
      window.planfile.store.tx('In the other tab', (tx) => new Function('tx', 'ops', src)(tx, ops))
      await window.planfile.file.saveNow()
    }, [APPLY, ops])
    await nudge(w, 'tab')
    await landed(w, from, 'tab', ops)
  },
  /** The file is edited by hand: record lines are changed or deleted; the header and every stamp stay as they are. */
  async disk(w, ops) {
    await quietFile(w)
    const text = await inPage(w.A, (name) => window.__t.read(name), w.file)
    const from = await mark(w)
    await inPage(w.A, ([name, text]) => window.__t.write(name, text), [w.file, handEdit(text, ops)])
    await nudge(w, 'disk')
    await landed(w, from, 'disk', ops)
  },
  /** Another program loads the file, changes the workspace and saves: a new revision by another client. */
  async writer(w, ops) {
    await quietFile(w)
    const text = await inPage(w.A, (name) => window.__t.read(name), w.file)
    const from = await mark(w)
    await inPage(w.A, ([name, text]) => window.__t.write(name, text), [w.file, otherWriter(text, ops)])
    await nudge(w, 'writer')
    await landed(w, from, 'writer', ops)
  },
  /** The stand-in: a transaction in the page itself that says it came from outside. Not undoable, like the real ones. */
  async page(w, ops) {
    const from = await mark(w)
    await inPage(w.A, ([src, ops]) => window.planfile.store.tx('From outside', (tx) => new Function('tx', 'ops', src)(tx, ops), { origin: 'external' }), [APPLY, ops])
    await landed(w, from, 'page', ops)
  },
}

const PARENT = { card: 'list', list: 'board', check: 'card', comment: 'card', view: 'board' }
function withDataText(fileText, dataText) {
  const { start, end } = locateDataBlock(fileText)
  return fileText.slice(0, start) + '\n' + dataText + '\n' + fileText.slice(end)
}
/** A hand edit, line by line. Deleting a record deletes the lines of what it contains too, as a careful hand would. */
function handEdit(fileText, ops) {
  const lines = extractDataText(fileText).split('\n')
  const from = lines.indexOf('"records":[') + 1
  const to = lines.indexOf('],', from)
  let recs = lines.slice(from, to).map((l) => JSON.parse(l.endsWith(',') ? l.slice(0, -1) : l))
  const find = (id) => {
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('no line for ' + id)
    return rec
  }
  for (const [kind, a, patch] of ops) {
    if (kind === 'update') {
      const rec = find(a)
      for (const key of Object.keys(patch)) {
        if (patch[key] === null) delete rec[key]
        else rec[key] = patch[key]
      }
    } else if (kind === 'move') {
      const rec = find(a)
      if (patch.before || patch.after) throw new Error('a hand edit moves a record to another parent only')
      rec[PARENT[rec.type]] = patch.parent
    } else if (kind === 'remove') {
      const gone = new Set([find(a).id])
      for (let grew = true; grew; ) {
        grew = false
        for (const r of recs) {
          if (!gone.has(r.id) && PARENT[r.type] && gone.has(r[PARENT[r.type]])) grew = gone.add(r.id) && true
        }
      }
      recs = recs.filter((r) => !gone.has(r.id))
    } else throw new Error('a hand edit cannot ' + kind)
  }
  const out = recs.map((r) => JSON.stringify(r).replace(/</g, '\\u003c'))
  return withDataText(fileText, lines.slice(0, from).concat(out.map((l, i) => (i < out.length - 1 ? l + ',' : l)), lines.slice(to)).join('\n'))
}
/** What the command-line tool does with a file: read, normalise, change through a store, save with a new header. */
let writers = 0
function otherWriter(fileText, ops) {
  const norm = normaliseData(parseDataText(extractDataText(fileText)))
  const clock = createClock({ now: Date.now, client: 'cl' + String(10 + ++writers) })
  clock.observe(norm.data.hlc)
  for (const rec of norm.data.records) {
    clock.observe(rec.c)
    if (rec.fu) for (const key of Object.keys(rec.fu)) clock.observe(rec.fu[key])
  }
  let seed = 77 + writers
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: fillMissing(norm.data, clock.tick('0ext')).data, clock, now: Date.now, rand })
  store.tx('Another program', (tx) => apply(tx, ops))
  store.setBookkeeping({ rev: (store.header.rev || 0) + 1, savedAt: new Date().toISOString(), savedBy: clock.client, hlc: clock.peek() })
  const data = store.data()
  return spliceFile(fileText, serializeData(data), titleOf(data))
}

// ---------------------------------------------------------------------------------------------------------------
// What every scenario holds to.
// ---------------------------------------------------------------------------------------------------------------

/** Type into the field that has the focus, leave the caret two characters before the end, and mark the node. */
async function typeInto(w, name, text, { arrows = true } = {}) {
  await w.A.keyboard.type(text)
  if (arrows) {
    await w.A.keyboard.press('ArrowLeft')
    await w.A.keyboard.press('ArrowLeft')
  }
  await B(w.A, 'mark', name)
  const now = await B(w.A, 'field', name)
  if (!now || !now.value.endsWith(text) || !now.focused) throw new Error('could not type into ' + name + ': ' + JSON.stringify(now))
  return now
}
/** The field is the same node, with the same text, caret and focus as before the outside change. */
async function kept(w, name, before, words) {
  t.eq(await B(w.A, 'field', name), { ...before, same: true }, words + ': what was typed is kept, in the same input, with its caret and the focus')
}
/** The keyboard is somewhere sensible, nothing complained, and nothing was written by this page. */
async function calm(w, words, { wrote = [], pointer = false } = {}) {
  if (!pointer) await until(w.A, () => window.__b.adrift() === '', null, 5000) // a surface that closed hands the focus on with the next repaint
  const [adrift, health, entries] = [await B(w.A, 'adrift'), await B(w.A, 'health'), await log(w.A)]
  // After a press of the mouse on a card or a list's head the keyboard was nowhere to begin with: nothing to keep.
  if (pointer) t.eq([health.errors, locals(entries)], [[], wrote], words + ': no error is shown, and this page wrote ' + (wrote.length ? 'only that' : 'nothing'))
  else t.eq([adrift, health.errors, locals(entries)], ['', [], wrote], words + ': the focus is not lost, no error is shown, and this page wrote ' + (wrote.length ? 'only that' : 'nothing'))
}

/** Twenty changes at once on one board: nine cards renamed, four ticked, seven new ones. Not for a hand edit. */
const twenty = (bd, tag) => [
  ...[...bd.e, ...bd.f, ...bd.g].map((id, i) => ['update', id, { title: tag + ' ' + (i + 1) }]),
  ...bd.e.map((id) => ['update', id, { done: true }]),
  ...[1, 2, 3, 4, 5, 6, 7].map((i) => ['create', 'card', { list: bd.later, title: tag + ' new ' + i }]),
]
const paintsOf = (page) => inPage(page, () => window.__paint.n)
/** Put the toasts away (they also leave by themselves, so a pointer could miss them). */
async function noToasts(w) {
  await inPage(w.A, () => document.querySelectorAll('[data-test="toast-close"]').forEach((el) => el.click()))
  if (!(await until(w.A, () => window.__b.toasts().length === 0, null, 8000))) throw new Error('the toasts did not close')
}

try {
  // =================================================================================================================
  // (b) Inline inputs on the canvas: the composer, a list being renamed, "add another list", the board's name and
  // the workspace's name.
  // =================================================================================================================
  scenario('inline inputs', async () => {
    const w = await world({ tab: true })
    const A = w.A

    // ---- the composer ----
    await w.list(b1.todo).locator(q('composer-open')).click()
    let typed = await typeInto(w, 'composer-input', 'Half a card')
    await outside.tab(w, [['update', b1.e[0], { title: 'Renamed in the other tab' }], ['create', 'card', { list: b1.doing, title: 'Made in the other tab' }]])
    t.eq([await B(A, 'tile', b1.e[0]), (await B(A, 'cards', b1.doing)).length], ['Renamed in the other tab', 5], '[tab] composer open: the board repaints with what the other tab did')
    await kept(w, 'composer-input', typed, '[tab] composer, cards changed in another list')
    await outside.disk(w, [['update', b1.todo, { name: 'Todo, by hand' }], ['remove', b1.c[5]], ['update', b1.c[4], { title: 'Retitled by hand' }]])
    t.eq([(await B(A, 'lists'))[0], (await B(A, 'cards', b1.todo)).includes(b1.c[5]), await B(A, 'tile', b1.c[4])], [[b1.todo, 'Todo, by hand'], false, 'Retitled by hand'], '[disk] composer open: its own list is renamed by hand, a card in it deleted and one retitled; the column shows all three')
    await kept(w, 'composer-input', typed, '[disk] composer, its own list changed by hand')
    let paints = await paintsOf(A)
    await outside.writer(w, twenty(b1, 'Twenty'))
    t.eq([await B(A, 'tile', b1.g[1]), (await B(A, 'cards', b1.later)).length, (await paintsOf(A)) - paints > 0], ['Twenty 9', 10, true], '[writer] composer open: twenty changes saved by another program all show')
    await kept(w, 'composer-input', typed, '[writer] composer, twenty changes at once')
    await outside.tab(w, [['move', b1.todo, { after: b1.spare }]])
    t.eq((await B(A, 'lists')).map((x) => x[0]), [b1.doing, b1.later, b1.spare, b1.todo], '[tab] composer open: its list is moved to the end of the board')
    await kept(w, 'composer-input', typed, '[tab] composer, its list moved along the board')
    await outside.page(w, [['remove', ids.labels.spare], ['update', ids.labels.red, { color: 'purple', name: 'Very urgent' }]])
    await kept(w, 'composer-input', typed, '[page] composer, a label deleted and one recoloured')
    await calm(w, 'composer through five outside changes')
    const before = (await B(A, 'cards', b1.todo)).length
    await outside.page(w, [['update', b1.todo, { archived: true }]])
    t.eq([await B(A, 'count', 'composer-input'), (await B(A, 'lists')).map((x) => x[0])], [0, [b1.doing, b1.later, b1.spare]], '[page] composer: its list is archived outside; the column and the composer go')
    await calm(w, '[page] composer, its list archived')
    await A.keyboard.press('Enter')
    await frames(A)
    t.eq([await inPage(A, (id) => window.planfile.store.children(id, 'card').length, b1.todo) >= before, locals(await log(A)).filter((x) => x.includes('Add card'))], [true, []], 'Enter after that adds no card to the list that left')
    await A.keyboard.press('Escape')
    await w.list(b1.doing).locator(q('composer-open')).click()
    typed = await typeInto(w, 'composer-input', 'For a list that goes')
    await outside.page(w, [['remove', b1.doing]])
    t.eq([await B(A, 'count', 'composer-input'), (await B(A, 'lists')).map((x) => x[0])], [0, [b1.later, b1.spare]], '[page] composer: its list is deleted outside; the composer goes with it')
    await calm(w, '[page] composer, its list deleted')
    await w.list(b1.later).locator(q('composer-open')).click()
    typed = await typeInto(w, 'composer-input', 'For a list that moves away')
    await outside.tab(w, [['move', b1.later, { parent: b2.id }]])
    t.eq([await B(A, 'count', 'composer-input'), (await B(A, 'lists')).map((x) => x[0])], [0, [b1.spare]], '[tab] composer: its list is moved to another board; the composer goes with it')
    await calm(w, '[tab] composer, its list moved to another board')

    // ---- a list being renamed ----
    await w.list(b1.spare).locator(q('list-name')).click()
    typed = await typeInto(w, 'list-name-input', ' mine')
    await outside.disk(w, [['update', b1.spare, { name: 'Theirs, by hand' }], ['update', b1.g[0], { title: 'Also by hand' }]])
    t.eq(await B(A, 'tile', b1.g[0]), 'Also by hand', '[disk] list being renamed: the same list is renamed by hand and a card in it retitled; the card shows')
    await kept(w, 'list-name-input', typed, '[disk] list rename, the same list renamed outside')
    await outside.tab(w, [['create', 'list', { board: b1.id, name: 'Arrived' }], ['update', b1.g[1], { done: true }]])
    t.eq((await B(A, 'lists')).length, 2, '[tab] list being renamed: a list arrives next to it')
    await kept(w, 'list-name-input', typed, '[tab] list rename, a list added')
    await outside.page(w, [['remove', b1.spare]])
    t.eq([await B(A, 'count', 'list-name-input'), (await B(A, 'lists')).length], [0, 1], '[page] list being renamed: the list is deleted outside; the input goes with it')
    await calm(w, '[page] list rename, the list deleted')
    await A.keyboard.press('Enter')
    await frames(A)
    t.eq(locals(await log(A)).filter((x) => x.includes('Rename')), [], 'Enter after that renames nothing')
    await A.keyboard.press('Escape')

    // ---- "add another list" ----
    await w.T('new-list-open').click()
    typed = await typeInto(w, 'new-list-input', 'A list of mine')
    await outside.tab(w, [['create', 'list', { board: b1.id, name: 'Theirs' }]])
    t.eq((await B(A, 'lists')).map((x) => x[1]), ['Arrived', 'Theirs'], '[tab] "add another list" open: a list made in the other tab takes its place before the form')
    await kept(w, 'new-list-input', typed, '[tab] new list, a list added outside')
    await outside.disk(w, [['update', b1.id, { name: 'Board 1, by hand' }]])
    await kept(w, 'new-list-input', typed, '[disk] new list, the board renamed by hand')
    await outside.page(w, twenty(b2, 'Elsewhere'))
    await kept(w, 'new-list-input', typed, '[page] new list, twenty changes on another board')
    await calm(w, 'new list through three outside changes')
    await outside.page(w, [['update', b1.id, { archived: true }]])
    await see(A, 'board', [], 'Board 2', '[page] "add another list" open: the board is archived outside; the next board takes the screen')
    // (The canvas adds what became of the text: the name typed for a new list, and the drafts that the composers of
    // the lists above left behind, which went from list to list as each of them left the board.)
    t.eq(
      [await B(A, 'count', 'new-list-input'), (await B(A, 'toasts')).map((x) => x[1]).filter((text) => text.includes('Board 1, by hand'))],
      [0, ['\u201cBoard 1, by hand\u201d was archived. Showing \u201cBoard 2\u201d instead.', 'The board \u201cBoard 1, by hand\u201d is gone, so the list \u201cA list of mine\u201d was not added', 'The board \u201cBoard 1, by hand\u201d is gone: what you typed there is kept for the next card you add']],
      'the form for the board that left is closed, and toasts say what happened and what became of what was typed',
    )
    await calm(w, '[page] new list, its board archived')

    // ---- the board's name ----
    await w.T('board-name').click()
    typed = await typeInto(w, 'board-name-input', ' is mine')
    await outside.tab(w, [['update', b2.id, { name: 'Theirs' }], ['update', b2.c[0], { title: 'Touched' }]])
    t.eq(await B(A, 'tile', b2.c[0]), 'Touched', '[tab] board name being edited: the board is renamed in the other tab and a card changed; the card shows')
    await kept(w, 'board-name-input', typed, '[tab] board name, the same board renamed outside')
    await outside.disk(w, [['remove', b2.spare], ['update', b2.c[1], { title: 'By hand' }]])
    await kept(w, 'board-name-input', typed, '[disk] board name, a list deleted by hand')
    await calm(w, 'board name through two outside changes')
    await outside.page(w, [['remove', b2.id]])
    await see(A, 'lists', [], [[b3.todo, 'Todo'], [b3.doing, 'Doing'], [b3.later, 'Later'], [b3.spare, 'Spare']], '[page] board name being edited: the board is deleted outside; the next board takes the screen')
    // NEEDS render.js to tie the name input to the board it was opened for (it now renames whichever board is on
    // screen when Enter is pressed or the input loses the focus): the next three assertions.
    t.eq([await B(A, 'count', 'board-name-input'), await B(A, 'focus')], [0, ['board-name', null]], 'the name input of the board that is gone is closed; the keyboard is on the name of the board now shown')
    await A.keyboard.press('Enter') // on the name button this opens a fresh input for Board 3; Escape closes it again
    await frames(A)
    await A.keyboard.press('Escape')
    t.eq([await B(A, 'rec', b3.id, ['name']), await B(A, 'board')], [['Board 3'], 'Board 3'], 'what was typed for the deleted board does not rename the board that took its place')
    await calm(w, '[page] board name, the board deleted')
    await A.keyboard.press('Escape')

    // ---- the workspace's name ----
    await w.T('board-picker').click()
    await w.T('workspace-rename').click()
    typed = await typeInto(w, 'workspace-name-input', ' of mine')
    await outside.tab(w, [['update', 'ws', { name: 'Theirs' }], ['update', b4.id, { name: 'Board four' }]])
    t.eq((await B(A, 'rows', 'board-option')).length, 3, '[tab] workspace name being edited: the workspace and a board are renamed in the other tab')
    await kept(w, 'workspace-name-input', typed, '[tab] workspace name, the workspace renamed outside')
    await outside.disk(w, [['remove', b4.id]])
    t.eq(await B(A, 'rows', 'board-option'), [b3.id, ids.boards[4].id], '[disk] workspace name being edited: a board is deleted by hand; the switcher lists what is left')
    await kept(w, 'workspace-name-input', typed, '[disk] workspace name, a board deleted by hand')
    await outside.page(w, [['update', b3.id, { archived: true }]])
    await kept(w, 'workspace-name-input', typed, '[page] workspace name, the board on screen archived')
    await A.keyboard.press('End')
    await A.keyboard.press('Enter')
    await see(A, 'rec', ['ws', ['name']], ['of mine'], 'Enter then saves what was typed onto the workspace, which is still there')
    await calm(w, 'workspace name', { wrote: ['local:Rename workspace'] })
    await A.keyboard.press('Escape')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'inline inputs: after everything the store validates')
  })

  // =================================================================================================================
  // (a) The card dialog: its title being edited, the description editor with unsaved text, a checklist item half
  // typed, and a picker open on top of it.
  // =================================================================================================================
  scenario('card dialog', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const GONE = 'The card you had open was deleted'
    const openCard = async (id) => {
      await w.card(id).locator(q('card-title')).click()
      await A.waitForSelector(q('card-dialog'))
    }
    const [c1, c2, c3, c4, c5, c6] = b1.c

    // ---- the title being edited ----
    await openCard(c1)
    await w.T('dialog-title').click()
    let typed = await typeInto(w, 'dialog-title-input', 'Mine')
    await outside.tab(w, [['update', c1, { title: 'Theirs', desc: 'Theirs too.' }], ['update', b1.k[0][0], { done: true }]])
    t.eq([await B(A, 'tile', c1), await B(A, 'text', 'dialog-desc'), await B(A, 'text', 'dialog-check-count')], ['Theirs', 'Theirs too.', '1/3'], '[tab] title being edited: the other tab renames the same card, rewrites its description and ticks an item; tile and dialog show it')
    await kept(w, 'dialog-title-input', typed, '[tab] dialog title, the same card renamed outside')
    await outside.disk(w, [['move', c1, { parent: b1.doing }], ['update', c2, { title: 'Neighbour, by hand' }]])
    t.eq([(await B(A, 'cards', b1.doing)).includes(c1), await B(A, 'text', 'dialog-list'), await B(A, 'tile', c2)], [true, 'Doing', 'Neighbour, by hand'], '[disk] title being edited: the card is moved to another list by hand; the dialog names the new list')
    await kept(w, 'dialog-title-input', typed, '[disk] dialog title, the card moved to another list by hand')
    await outside.writer(w, twenty(b1, 'Twenty'))
    t.eq(await B(A, 'tile', b1.g[1]), 'Twenty 9', '[writer] title being edited: twenty changes by another program show behind the dialog')
    await kept(w, 'dialog-title-input', typed, '[writer] dialog title, twenty changes at once')
    await outside.page(w, [['remove', ids.labels.red], ['update', ids.labels.blue, { color: 'pink', name: 'Much later' }]])
    t.eq([await B(A, 'rows', 'dialog-label'), await B(A, 'text', 'dialog-label')], [[ids.labels.blue], 'Much later'], '[page] title being edited: one of the card\u2019s labels is deleted and the other renamed and recoloured; the dialog shows what is left')
    await kept(w, 'dialog-title-input', typed, '[page] dialog title, a label deleted and one recoloured')
    await outside.page(w, [['update', c1, { archived: true, archivedAt: new Date().toISOString() }]])
    t.eq([await B(A, 'sheets'), await B(A, 'count', 'dialog-archived'), await B(A, 'tile', c1)], [['card-dialog'], 1, null], '[page] title being edited: the card is archived outside; the dialog stays and says that the card is archived')
    await kept(w, 'dialog-title-input', typed, '[page] dialog title, the card archived')
    await outside.page(w, [['move', c1, { parent: b2.todo }]])
    t.eq([await B(A, 'sheets'), await B(A, 'text', 'dialog-board')], [['card-dialog'], '(on board Board 2)'], '[page] title being edited: the card is moved to another board; the dialog stays with it and names the board')
    await kept(w, 'dialog-title-input', typed, '[page] dialog title, the card moved to another board')
    await calm(w, 'dialog title through six outside changes')
    await outside.tab(w, [['remove', c1]])
    await see(A, 'sheets', [], [], '[tab] title being edited: the card is deleted in the other tab; the dialog closes')
    t.eq((await B(A, 'toasts')).map((x) => x[1]), [GONE], 'and a toast says why')
    await calm(w, '[tab] dialog title, the card deleted')
    await noToasts(w)

    // ---- the description editor with unsaved text ----
    await openCard(c2)
    await w.T('dialog-desc-add').click()
    typed = await typeInto(w, 'dialog-desc-input', 'Unsaved words')
    await outside.tab(w, [['update', c2, { desc: 'Theirs, from the other tab.' }]])
    await kept(w, 'dialog-desc-input', typed, '[tab] description editor, the same description changed outside')
    t.eq(await B(A, 'count', 'dialog-desc-conflict'), 1, 'and a line says that the description was changed elsewhere')
    await outside.disk(w, [['update', c2, { title: 'Retitled by hand' }], ['remove', b1.k[1][2]]])
    t.eq([await B(A, 'text', 'dialog-title'), await B(A, 'text', 'dialog-check-count')], ['Retitled by hand', '0/2'], '[disk] description editor open: the card is retitled by hand and an item deleted; the dialog shows both')
    await kept(w, 'dialog-desc-input', typed, '[disk] description editor, the card changed by hand')
    await outside.page(w, [['move', c2, { parent: b1.spare }]])
    await kept(w, 'dialog-desc-input', typed, '[page] description editor, the card moved to another list')
    await calm(w, 'description editor through three outside changes')
    await outside.page(w, [['remove', b1.spare]])
    await see(A, 'sheets', [], [], '[page] description editor open: the card\u2019s list is deleted outside; the dialog closes')
    t.eq((await B(A, 'toasts')).map((x) => x[1]), [GONE], 'and a toast says why')
    await calm(w, '[page] description editor, its list deleted')
    await noToasts(w)

    // ---- a checklist item half typed ----
    await openCard(c3)
    await w.T('dialog-check-add').click()
    typed = await typeInto(w, 'dialog-check-new', 'Half an item')
    await outside.tab(w, [['create', 'check', { card: c3, text: 'Theirs' }], ['update', b1.k[2][0], { done: true, text: 'First, done' }]])
    t.eq([await B(A, 'text', 'dialog-check-count'), (await B(A, 'rows', 'dialog-check-item')).length], ['1/4', 4], '[tab] new item half typed: the other tab adds an item and ticks one; the checklist shows it')
    await kept(w, 'dialog-check-new', typed, '[tab] new checklist item, items changed outside')
    await outside.disk(w, [['remove', b1.k[2][1]]])
    t.eq((await B(A, 'rows', 'dialog-check-item')).length, 3, '[disk] new item half typed: an item is deleted by hand')
    await kept(w, 'dialog-check-new', typed, '[disk] new checklist item, an item deleted by hand')
    await A.keyboard.press('Escape')
    await w.T('dialog-check-item', b1.k[2][2]).locator(q('dialog-check-text')).click()
    typed = await typeInto(w, 'dialog-check-input', 'Third of mine')
    await outside.page(w, [['update', b1.k[2][2], { text: 'Third of theirs', done: true }]])
    await kept(w, 'dialog-check-input', typed, '[page] checklist item being edited, the same item changed outside')
    await outside.page(w, [['remove', b1.k[2][2]]])
    t.eq([await B(A, 'count', 'dialog-check-input'), await B(A, 'sheets'), (await B(A, 'rows', 'dialog-check-item')).length], [0, ['card-dialog'], 2], '[page] checklist item being edited: the item is deleted outside; its input goes, the dialog stays')
    t.eq(await inPage(A, () => Array.from(document.querySelectorAll('[data-test="dialog-check-draft"]')).map((el) => el.firstElementChild.textContent)), ['The item you were editing was deleted. What you typed is kept.'], 'what was typed into the item does not go with it: a line offers it as a new item')
    await calm(w, '[page] checklist item, the item deleted')
    await w.T('dialog-check-add').click()
    typed = await typeInto(w, 'dialog-check-new', 'x')
    await outside.page(w, [['update', b1.id, { archived: true }]])
    await see(A, 'board', [], 'Board 2', '[page] dialog open: its board is archived outside; the next board takes the screen')
    await see(A, 'sheets', [], [], 'the dialog does not stay behind over a board its card is not on: it closes')
    t.eq([await B(A, 'count', 'dialog-check-new'), (await B(A, 'toasts')).map((x) => x[1]), await inPage(A, (id) => !!window.planfile.store.get(id), c3)], [0, ['\u201cBoard 1\u201d was archived. Showing \u201cBoard 2\u201d instead.'], true], 'the input goes with it; ONE toast says what happened, the board\u2019s; the card is still there, on its board')
    await calm(w, '[page] dialog, its board archived')
    await noToasts(w)

    // ---- a picker on top of the dialog ----
    const [d1, d2, d3] = b2.e
    await openCard(d1)
    await w.T('dialog-act-labels').click()
    await A.waitForSelector(q('label-picker'))
    await w.T('label-search').click()
    typed = await typeInto(w, 'label-search', 'late')
    await outside.tab(w, [['update', ids.labels.blue, { name: 'Later on', color: 'teal' }], ['update', d1, { labels: [ids.labels.blue] }]])
    t.eq([await B(A, 'pop'), await B(A, 'sheets'), await B(A, 'text', 'label-name'), await B(A, 'text', 'dialog-label')], ['label-picker', ['card-dialog'], 'Later on', 'Later on'], '[tab] label picker over the dialog: a label is renamed and put on the card in the other tab; picker and dialog show it')
    await kept(w, 'label-search', typed, '[tab] label picker over the dialog')
    await outside.disk(w, [['remove', ids.labels.green], ['update', d1, { title: 'By hand' }]])
    t.eq([await B(A, 'pop'), await B(A, 'text', 'dialog-title')], ['label-picker', 'By hand'], '[disk] label picker over the dialog: a label is deleted by hand and the card retitled')
    await kept(w, 'label-search', typed, '[disk] label picker over the dialog')
    await outside.page(w, [['remove', d1]])
    await see(A, 'sheets', [], [], '[page] label picker over the dialog: the card is deleted outside; the dialog closes')
    t.eq([await B(A, 'pop'), (await B(A, 'toasts')).map((x) => x[1])], [null, [GONE]], 'the picker closes with it, and one toast says why')
    await calm(w, '[page] label picker over the dialog, the card deleted')
    await noToasts(w)

    await openCard(d2)
    await w.T('dialog-act-due').click()
    await A.waitForSelector(q('due-picker'))
    await w.T('due-date').fill('2027-03-04')
    await outside.tab(w, [['update', d2, { due: '2027-09-09', title: 'Dated elsewhere' }]])
    t.eq([await B(A, 'pop'), await B(A, 'text', 'dialog-title'), (await B(A, 'field', 'due-date')).value], ['due-picker', 'Dated elsewhere', '2027-03-04'], '[tab] due picker over the dialog: the other tab gives the card a date; the date being chosen here is kept')
    await outside.page(w, [['update', d2, { archived: true, archivedAt: new Date().toISOString() }]])
    t.eq([await B(A, 'pop'), await B(A, 'sheets'), await B(A, 'count', 'dialog-archived')], ['due-picker', ['card-dialog'], 1], '[page] due picker over the dialog: the card is archived outside; both stay, the dialog says archived')
    await outside.page(w, [['remove', d2]])
    await see(A, 'sheets', [], [], '[page] due picker over the dialog: the card is deleted outside; the dialog closes')
    t.eq([await B(A, 'pop'), (await B(A, 'toasts')).map((x) => x[1])], [null, [GONE]], 'the picker closes with it, and one toast says why')
    await calm(w, '[page] due picker over the dialog, the card deleted')
    await noToasts(w)

    await openCard(d3)
    await w.T('dialog-act-move').click()
    await A.waitForSelector(q('move-pop'))
    await outside.page(w, [['create', 'list', { board: b2.id, name: 'Arrived' }], ['update', d3, { title: 'Moving' }]])
    t.eq([await B(A, 'pop'), await B(A, 'text', 'dialog-title'), await inPage(A, () => Array.from(document.querySelector('[data-test="move-to-list"]').options).map((o) => o.textContent))], ['move-pop', 'Moving', ['Todo', 'Doing', 'Later', 'Spare', 'Arrived']], '[page] move picker over the dialog: a list arrives; the picker offers it')
    await calm(w, '[page] move picker over the dialog')
    await outside.tab(w, [['remove', b2.id]])
    await see(A, 'sheets', [], [], '[tab] move picker over the dialog: the board on screen is deleted in the other tab; the dialog closes')
    await see(A, 'board', [], 'Board 3', 'the next board takes the screen')
    t.eq([await B(A, 'pop'), (await B(A, 'toasts')).map((x) => x[1])], [null, ['\u201cBoard 2\u201d was deleted. Showing \u201cBoard 3\u201d instead.']], 'the picker is closed; ONE toast says what happened to the board, and none besides it that the open card went too')
    await calm(w, '[tab] dialog, the board on screen deleted')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'card dialog: after everything the store validates')
  })

  // =================================================================================================================
  // (a2) The card dialog has to close under a checklist item that is being typed, a new one or one being edited: the
  // board is archived elsewhere, or the card is deleted elsewhere. What was typed is kept for the card while the page
  // lives, nothing of it is written, and a line offers it when the card is opened again.
  // =================================================================================================================
  scenario('card dialog: checklist text when the dialog closes under it', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const GONE = 'The card you had open was deleted'
    const NEW = 'You have a checklist item that was not added.'
    const EDITED = 'You were editing this item when the card closed.'
    const ORPHAN = 'The item you were editing was deleted. What you typed is kept.'
    const [c1, c2] = b1.c
    const [k1, k2] = b1.k
    const openCard = async (id) => {
      await w.card(id).locator(q('card-title')).click()
      await A.waitForSelector(q('card-dialog', id))
    }
    const texts = (card) => inPage(A, (card) => window.planfile.store.children(card, 'check').map((rec) => rec.text), card)
    /** The lines that offer text again: [for a new item, under items], each as [item id or null, its words]. */
    const lines = () =>
      inPage(A, () =>
        ['dialog-check-draft', 'dialog-check-kept'].map((name) =>
          Array.from(document.querySelectorAll('[data-test="' + name + '"]'))
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => [el.closest('[data-test="dialog-check-item"]') ? el.closest('[data-test="dialog-check-item"]').getAttribute('data-id') : null, el.querySelector('span').textContent]),
        ),
      )
    const at = () => inPage(A, () => [document.activeElement.getAttribute('data-test'), (document.activeElement.closest('[data-test="dialog-check-item"]') || document.activeElement.closest('[data-test="card-dialog"]')).getAttribute('data-id')])
    /** The board comes back onto the screen through the switcher. */
    const toBoard1 = async () => {
      await w.T('board-picker').click()
      await w.T('board-option', b1.id).click()
      if (!(await until(A, () => window.__b.board() === 'Board 1'))) throw new Error('Board 1 did not come onto the screen')
    }
    /** Both at once: a new item half typed, and the item `itemId` being edited. */
    const typeBoth = async (itemId, fresh, edited) => {
      await w.T('dialog-check-add').click()
      await typeInto(w, 'dialog-check-new', fresh, { arrows: false })
      await w.T('dialog-check-item', itemId).locator(q('dialog-check-text')).click()
      await typeInto(w, 'dialog-check-input', edited, { arrows: false })
    }

    // ---- the board is archived in the other tab, and brought back there ----
    await openCard(c1)
    await typeBoth(k1[1], 'Half an item', 'Second of mine')
    await outside.tab(w, [['update', b1.id, { archived: true }]])
    await see(A, 'sheets', [], [], '[tab] a new item half typed and an item being edited: the board is archived in the other tab; the dialog closes')
    t.eq([await B(A, 'board'), (await B(A, 'toasts')).length, await texts(c1)], ['Board 2', 1, ['First', 'Second', 'Third']], 'the next board takes the screen and one toast says so; the items of the card are as they were')
    await calm(w, '[tab] checklist text, the board archived')
    await noToasts(w)
    await outside.tab(w, [['update', b1.id, { archived: false }]])
    await toBoard1()
    await openCard(c1)
    t.eq([await lines(), await B(A, 'count', 'dialog-check-new'), await B(A, 'count', 'dialog-check-input'), await w.T('dialog-check-item', k1[1]).locator(q('dialog-check-text')).textContent()], [[[[null, NEW]], [[k1[1], EDITED]]], 0, 0, 'Second'], 'the board is brought back and the card opened again: a line says that a new item was not added, and a line under the item that it was being edited; no field is open by itself, and the item shows what the store holds')
    await w.T('dialog-check-resume').click()
    t.eq(await B(A, 'field', 'dialog-check-new'), { value: 'Half an item', caret: [12, 12], focused: true, same: false }, '"Keep writing": the field for a new item holds what was typed, word for word, the caret at its end')
    await A.keyboard.press('Enter')
    if (!(await until(A, (card) => window.planfile.store.children(card, 'check').length === 4, c1))) throw new Error('the new item was not added')
    await w.T('dialog-check-kept-resume').click()
    t.eq(await B(A, 'field', 'dialog-check-input'), { value: 'Second of mine', caret: [14, 14], focused: true, same: false }, '"Keep editing": the field of the item holds what was typed into it')
    await A.keyboard.press('Enter')
    if (!(await until(A, (id) => window.planfile.store.get(id).text === 'Second of mine', k1[1]))) throw new Error('the item was not saved')
    t.eq([await texts(c1), await lines()], [['First', 'Second of mine', 'Third', 'Half an item'], [[], []]], 'Enter in each writes it; no line is left')
    await calm(w, 'checklist text taken up again', { wrote: ['local:Add checklist item', 'local:Edit checklist item'] })
    await w.T('dialog-close').click()
    await see(A, 'sheets', [], [], 'the dialog is closed')

    // ---- the item that was being edited is itself deleted before the card is opened again ----
    await openCard(c1)
    await w.T('dialog-check-item', k1[2]).locator(q('dialog-check-text')).click()
    await typeInto(w, 'dialog-check-input', 'Third of mine', { arrows: false })
    await outside.page(w, [['update', b1.id, { archived: true }]])
    await see(A, 'sheets', [], [], '[page] an item being edited: the board is archived; the dialog closes')
    await calm(w, '[page] an item being edited, the board archived')
    await noToasts(w)
    await outside.page(w, [['remove', k1[2]], ['update', b1.id, { archived: false }]])
    await toBoard1()
    await openCard(c1)
    t.eq(await lines(), [[[null, ORPHAN]], []], 'the item is deleted outside and the board brought back: what was typed into the item is offered as a new item, and the line says why')
    await w.T('dialog-check-resume').click()
    t.eq([(await B(A, 'field', 'dialog-check-new')).value, await B(A, 'count', 'dialog-check-orphan')], ['Third of mine', 1], 'the field for a new item holds it, under a line that says where it comes from')
    await w.T('dialog-check-cancel').click()
    await w.T('dialog-check-discard').click()
    t.eq([await lines(), await at(), await texts(c1)], [[[], []], ['dialog-check-add', c1], ['First', 'Second of mine', 'Half an item']], '"Discard" drops it: no line, the focus on "Add an item", the card as it was')
    await calm(w, 'an orphaned item text discarded')
    await w.T('dialog-close').click()
    await see(A, 'sheets', [], [], 'the dialog is closed again')

    // ---- the card is deleted in the other tab, and brought back there ----
    await openCard(c2)
    await typeBoth(k2[0], 'New while it lasted', 'First of mine')
    await outside.tab(w, [['remove', c2]])
    await see(A, 'sheets', [], [], '[tab] a new item half typed and an item being edited: the card is deleted in the other tab; the dialog closes')
    t.eq((await B(A, 'toasts')).map((x) => x[1]), [GONE], 'and a toast says why')
    await calm(w, '[tab] checklist text, the card deleted')
    await noToasts(w)
    await inPage(w.B, async () => {
      window.planfile.store.undo()
      await window.planfile.file.saveNow()
    })
    await nudge(w, 'tab')
    if (!(await until(A, (id) => !!window.planfile.store.get(id) && !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), c2, 20000))) throw new Error('the card never came back from the other tab')
    t.eq(await texts(c2), ['First', 'Second', 'Third'], 'the other tab takes the deletion back: the card is there again, with its items as they were')
    await openCard(c2)
    t.eq([await lines(), await B(A, 'count', 'dialog-check-new'), await B(A, 'count', 'dialog-check-input')], [[[[null, NEW]], [[k2[0], EDITED]]], 0, 0], 'opened again, it offers both texts: the new item, and the one that was being typed into the first item')
    await w.T('dialog-check-kept-resume').click()
    t.eq((await B(A, 'field', 'dialog-check-input')).value, 'First of mine', 'the item\u2019s field holds what was typed')
    await A.keyboard.press('Escape')
    await w.T('dialog-check-resume').click()
    t.eq((await B(A, 'field', 'dialog-check-new')).value, 'New while it lasted', 'and so does the field for a new item')
    await A.keyboard.press('Escape')
    t.eq([await lines(), await at(), await texts(c2)], [[[[null, NEW]], []], ['dialog-check-add', c2], ['First', 'Second', 'Third']], 'Escape in the item\u2019s field cancels that edit, as it always did; Escape in the new item keeps it for later, and the line is back')
    await w.T('dialog-check-discard').click()
    await calm(w, 'checklist text of a card that was deleted and brought back')
    await w.T('dialog-close').click()
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'checklist text: after everything the store validates')
  })

  // =================================================================================================================
  // (c) A card drag and a list drag in flight. The real mouse holds the button down while the outside change lands.
  // =================================================================================================================
  scenario('drags', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const IDLE = { ghost: 0, canvas: null, lifted: 0 }
    /** Press on `from` (a point), move to where `to()` points, and hold; `there()` says when the gap is where it should be. */
    const lift = async (from, to, there) => {
      await A.mouse.move(from.x, from.y)
      await A.mouse.down()
      await A.mouse.move(from.x + 4, from.y + 6, { steps: 2 })
      for (let i = 0; i < 10; i++) {
        const at = await to() // the layout shifts as the gap moves: aim again
        await A.mouse.move(at.x, at.y, { steps: 5 })
        await A.mouse.move(at.x + 1, at.y + 1)
        await frames(A)
        if ((await B(A, 'drag')).ghost === 1 && (!there || (await there()))) return
      }
      throw new Error('the drag did not start, or could not be held where the scenario wants it')
    }
    /** Lift a card and hold it in front of another card. */
    const liftCard = (id, beforeId) => lift2(id, beforeId)
    const box = async (locator) => {
      const r = await locator.boundingBox()
      if (!r) throw new Error('nothing to point at')
      return r
    }
    const onCard = async (id) => {
      const r = await box(w.card(id))
      return { x: r.x + 30, y: r.y + r.height / 2 }
    }
    /** The point that drops in front of a card: its upper edge. */
    const before = async (id) => {
      const r = await box(w.card(id))
      return { x: r.x + r.width / 2, y: r.y + 3 }
    }
    const onHead = async (id) => {
      const r = await box(w.list(id).locator('.pf-list-head'))
      return { x: r.x + 150, y: r.y + r.height / 2 }
    }
    const leftOf = async (id) => {
      const r = await box(w.list(id))
      return { x: r.x + 20, y: r.y + 20 }
    }
    const lift2 = async (id, beforeId) => lift(await onCard(id), () => before(beforeId), () => inPage(A, ([id, next]) => { const el = document.querySelector('[data-test="card-tile"][data-id="' + next + '"]'); return !!el && !!el.previousElementSibling && el.previousElementSibling.getAttribute('data-id') === id }, [id, beforeId]))
    /** Lift a list by its head and hold it in front of another list. */
    const liftList = async (id, beforeId) => lift(await onHead(id), () => leftOf(beforeId), () => inPage(A, ([id, next]) => { const el = document.querySelector('[data-test="list-column"][data-id="' + next + '"]'); return !!el && !!el.previousElementSibling && el.previousElementSibling.getAttribute('data-id') === id }, [id, beforeId]))
    const [c1, c2, c3, c4, c5, c6] = b1.c
    const [e1, e2, e3, e4] = b1.e

    // ---- a card in flight: the drag goes on through changes from a tab, a hand and another program ----
    await liftCard(c1, e2)
    t.eq([await B(A, 'drag'), await B(A, 'cards', b1.doing)], [{ ghost: 1, canvas: 'card', lifted: 1 }, [e1, c1, e2, e3, e4]], 'a card is held over another list, in front of its second card')
    await outside.tab(w, [['update', b1.f[0], { title: 'Renamed in the other tab' }], ['create', 'card', { list: b1.later, title: 'Made in the other tab' }]])
    t.eq(await B(A, 'drag'), { ghost: 1, canvas: 'card', lifted: 1 }, '[tab] card in flight: the other tab changes other cards; the drag goes on')
    await outside.disk(w, [['update', c1, { title: 'Retitled by hand in flight' }], ['update', b1.todo, { name: 'Todo, by hand' }]])
    t.eq(await B(A, 'drag'), { ghost: 1, canvas: 'card', lifted: 1 }, '[disk] card in flight: the card itself is retitled by hand; the drag goes on')
    await outside.writer(w, twenty(b1, 'Twenty'))
    t.eq([await B(A, 'drag'), await B(A, 'cards', b1.doing)], [{ ghost: 1, canvas: 'card', lifted: 1 }, [e1, c1, e2, e3, e4]], '[writer] card in flight: twenty changes by another program; the drag goes on, the card is held where it was')
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, 'the button is let go: the drag ends')
    await see(A, 'tile', [b1.g[1]], 'Twenty 9', 'and the board now shows everything that came in meanwhile')
    t.eq([await B(A, 'where', c1), await B(A, 'tile', c1), await B(A, 'tile', b1.f[0]), (await B(A, 'lists'))[0][1], await B(A, 'sheets')], [[b1.doing, 1, 5], 'Retitled by hand in flight', 'Twenty 5', 'Todo, by hand', []], 'the card landed where it was dropped, under its new title; the release opened nothing')
    await calm(w, 'a card dropped after three outside changes', { wrote: ['local:Move card'], pointer: true })

    // ---- the card it would land in front of is deleted ----
    await liftCard(c2, e3)
    t.eq(await B(A, 'cards', b1.doing), [e1, c1, e2, c2, e3, e4], 'a card is held in front of the fourth card of another list')
    await outside.page(w, [['remove', e3]])
    t.eq((await B(A, 'drag')).ghost, 1, '[page] card in flight: the card it is held in front of is deleted outside; the drag goes on')
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, 'the button is let go')
    await see(A, 'cards', [b1.doing], [e1, c1, e2, c2, e4], 'the card lands where it was dropped: after the card above it, in front of the next card that is still there')
    await calm(w, '[page] a card dropped in front of a card that was deleted', { wrote: ['local:Move card'], pointer: true })

    // ---- the card in flight goes ----
    await liftCard(c3, e2)
    await outside.tab(w, [['remove', c3]])
    t.eq([await B(A, 'drag'), await B(A, 'cards', b1.doing), (await B(A, 'cards', b1.todo)).includes(c3)], [IDLE, [e1, c1, e2, c2, e4], false], '[tab] card in flight: the card is deleted in the other tab; the drag ends at once, with the button still down')
    await A.mouse.up()
    await frames(A)
    t.eq([await B(A, 'drag'), await B(A, 'sheets'), await B(A, 'pop')], [IDLE, [], null], 'letting go then moves nothing and opens nothing')
    await calm(w, '[tab] the card in flight deleted', { pointer: true })
    await liftCard(c4, e2)
    await outside.page(w, [['update', c4, { archived: true, archivedAt: new Date().toISOString() }]])
    t.eq([await B(A, 'drag'), await B(A, 'cards', b1.doing)], [IDLE, [e1, c1, e2, c2, e4]], '[page] card in flight: the card is archived outside; the drag ends')
    await A.mouse.up()
    await frames(A)
    await calm(w, '[page] the card in flight archived', { pointer: true })
    await liftCard(e1, b1.g[0])
    await outside.page(w, [['move', e1, { parent: b1.later }]])
    t.eq((await B(A, 'drag')).ghost, 1, '[page] card in flight: the card is moved to another list outside (it is still on the board); the drag goes on')
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, 'the button is let go')
    await see(A, 'where', [e1], [b1.spare, 0, 3], 'the card lands where it was dropped')
    await calm(w, '[page] the card in flight moved outside', { wrote: ['local:Move card'], pointer: true })

    // ---- the list it is held over goes ----
    await liftCard(c5, b1.f[1])
    t.eq((await B(A, 'cards', b1.later)).includes(c5), true, 'a card is held over a list')
    await outside.page(w, [['update', b1.later, { archived: true }]])
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, '[page] card in flight: the list it is held over is archived outside, and the button is let go')
    await frames(A)
    t.eq([await B(A, 'rec', c5, ['list']), (await B(A, 'lists')).map((x) => x[0]), (await B(A, 'cards', b1.todo)).includes(c5)], [[b1.todo], [b1.todo, b1.doing, b1.spare], true], 'the card is not dropped into a list that left the board: it stays where it was')
    await calm(w, '[page] a card dropped on a list that was archived', { pointer: true })
    await liftCard(c5, b1.g[0])
    await outside.page(w, [['remove', b1.spare]])
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, '[page] card in flight: the list it is held over is deleted outside, and the button is let go')
    await frames(A)
    t.eq([await B(A, 'rec', c5, ['list']), (await B(A, 'lists')).map((x) => x[0])], [[b1.todo], [b1.todo, b1.doing]], 'the card stays where it was')
    await calm(w, '[page] a card dropped on a list that was deleted', { pointer: true })
    await liftCard(e2, c5)
    await outside.page(w, [['remove', b1.doing]])
    t.eq([await B(A, 'drag'), (await B(A, 'cards', b1.todo)).includes(e2)], [IDLE, false], '[page] card in flight: its own list is deleted outside, and the card with it; the drag ends')
    await A.mouse.up()
    await frames(A)
    await calm(w, '[page] the list of the card in flight deleted', { pointer: true })
    await liftCard(c5, c6)
    await outside.disk(w, [['remove', b1.id]])
    await see(A, 'board', [], 'Board 2', '[disk] card in flight: the whole board is deleted by hand; the next board takes the screen')
    t.eq(await B(A, 'drag'), IDLE, 'the drag ended')
    await A.mouse.up()
    await frames(A)
    t.eq([await B(A, 'sheets'), await B(A, 'pop')], [[], null], 'letting go over the other board opens nothing')
    await calm(w, '[disk] the board of the card in flight deleted', { pointer: true })
    await noToasts(w)

    // ---- a list in flight ----
    await liftList(b2.later, b2.todo)
    t.eq([await B(A, 'drag'), (await B(A, 'lists')).map((x) => x[0])], [{ ghost: 1, canvas: 'list', lifted: 1 }, [b2.later, b2.todo, b2.doing, b2.spare]], 'a list is held in front of the first list')
    await outside.tab(w, [['update', b2.c[0], { title: 'Renamed in the other tab' }]])
    t.eq((await B(A, 'drag')).ghost, 1, '[tab] list in flight: the other tab renames a card; the drag goes on')
    await outside.disk(w, [['update', b2.later, { name: 'Later, by hand' }], ['remove', b2.c[5]]])
    t.eq((await B(A, 'drag')).ghost, 1, '[disk] list in flight: the list itself is renamed by hand and a card of another list deleted; the drag goes on')
    await outside.writer(w, twenty(b2, 'Twenty'))
    t.eq([await B(A, 'drag'), (await B(A, 'lists')).map((x) => x[0])], [{ ghost: 1, canvas: 'list', lifted: 1 }, [b2.later, b2.todo, b2.doing, b2.spare]], '[writer] list in flight: twenty changes by another program; the drag goes on')
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, 'the button is let go')
    await see(A, 'lists', [], [[b2.later, 'Later, by hand'], [b2.todo, 'Todo'], [b2.doing, 'Doing'], [b2.spare, 'Spare']], 'the list landed where it was dropped, under its new name')
    t.eq([await B(A, 'tile', b2.c[0]), await B(A, 'tile', b2.g[1]), (await B(A, 'cards', b2.later)).length, (await B(A, 'cards', b2.todo)).includes(b2.c[5])], ['Renamed in the other tab', 'Twenty 9', 10, false], 'and the board shows everything that came in meanwhile')
    await calm(w, 'a list dropped after three outside changes', { wrote: ['local:Move list'], pointer: true })
    await liftList(b2.spare, b2.todo)
    t.eq((await B(A, 'lists')).map((x) => x[0]), [b2.later, b2.spare, b2.todo, b2.doing], 'a list is held in front of the second list')
    await outside.page(w, [['remove', b2.todo]])
    await A.mouse.up()
    await see(A, 'drag', [], IDLE, '[page] list in flight: the list it is held in front of is deleted outside, and the button is let go')
    await see(A, 'lists', [], [[b2.later, 'Later, by hand'], [b2.spare, 'Spare'], [b2.doing, 'Doing']], 'the list lands where it was dropped: in front of the next list that is still there')
    await calm(w, '[page] a list dropped in front of a list that was deleted', { wrote: ['local:Move list'], pointer: true })
    await liftList(b2.later, b2.doing)
    await outside.page(w, [['remove', b2.later]])
    t.eq([await B(A, 'drag'), (await B(A, 'lists')).map((x) => x[0])], [IDLE, [b2.spare, b2.doing]], '[page] list in flight: the list is deleted outside; the drag ends')
    await A.mouse.up()
    await frames(A)
    await calm(w, '[page] the list in flight deleted', { pointer: true })
    await liftList(b2.doing, b2.spare)
    await outside.tab(w, [['update', b2.id, { archived: true }]])
    await see(A, 'board', [], 'Board 3', '[tab] list in flight: its board is archived in the other tab; the next board takes the screen')
    t.eq(await B(A, 'drag'), IDLE, 'the drag ended')
    await A.mouse.up()
    await frames(A)
    t.eq([(await B(A, 'lists')).map((x) => x[0]), await B(A, 'rec', b2.doing, ['board']), await B(A, 'where', b2.doing)], [[b3.todo, b3.doing, b3.later, b3.spare], [b2.id], [b2.id, 1, 3]], 'letting go moves nothing: the list is where it was, on its archived board')
    await calm(w, '[tab] the board of the list in flight archived', { pointer: true })
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'drags: after everything the store validates')
  })

  // =================================================================================================================
  // (d) Popovers: the card menu, the list menu (its second view and the limit field), the move picker, the label
  // picker and its editor, the due picker, the filter, the board switcher and the file menu.
  // =================================================================================================================
  scenario('popovers', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const openMenu = async (id) => {
      await w.card(id).hover()
      await w.card(id).locator(q('card-menu')).click()
      await A.waitForSelector(q('card-menu-pop'))
    }
    const options = (name) => inPage(A, (name) => Array.from(document.querySelector('[data-test="' + name + '"]').options).map((o) => o.textContent), name)
    const [c1, c2, c3] = b1.c

    // ---- the card menu ----
    await openMenu(c1)
    await A.keyboard.press('ArrowDown')
    let at = await B(A, 'focus')
    await outside.tab(w, [['update', c1, { title: 'Renamed in the other tab', done: true }], ['update', c2, { title: 'Neighbour' }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus'), await B(A, 'tile', c1), await B(A, 'text', 'card-menu-done')], ['card-menu-pop', at, 'Renamed in the other tab', 'Mark as not done'], '[tab] card menu: its card is renamed and ticked in the other tab; the menu stays, on the same row, and its words follow (the row now reads "Mark as not done")')
    await outside.disk(w, [['move', c1, { parent: b1.later }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus'), (await B(A, 'cards', b1.later)).includes(c1)], ['card-menu-pop', at, true], '[disk] card menu: its card is moved to another list by hand; the menu follows it')
    await outside.writer(w, twenty(b1, 'Twenty'))
    t.eq([await B(A, 'pop'), await B(A, 'focus'), await B(A, 'tile', b1.g[1])], ['card-menu-pop', at, 'Twenty 9'], '[writer] card menu: twenty changes by another program; the menu stays')
    await outside.page(w, [['remove', ids.labels.red], ['update', ids.labels.blue, { color: 'pink' }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus')], ['card-menu-pop', at], '[page] card menu: a label of its card is deleted and one recoloured; the menu stays')
    await calm(w, 'card menu through four outside changes')
    await outside.page(w, [['update', c1, { archived: true, archivedAt: new Date().toISOString() }]])
    t.eq([await B(A, 'pop'), await B(A, 'tile', c1)], [null, null], '[page] card menu: its card is archived outside; the menu closes')
    await calm(w, '[page] card menu, the card archived')
    await openMenu(c2)
    await outside.page(w, [['remove', c2]])
    t.eq(await B(A, 'pop'), null, '[page] card menu: its card is deleted outside; the menu closes')
    await calm(w, '[page] card menu, the card deleted')
    await openMenu(c3)
    await outside.tab(w, [['move', b1.todo, { parent: b2.id }]])
    t.eq([await B(A, 'pop'), (await B(A, 'lists')).map((x) => x[0])], [null, [b1.doing, b1.later, b1.spare]], '[tab] card menu: the list of its card is moved to another board in the other tab; the menu closes')
    await calm(w, '[tab] card menu, its list moved to another board')
    await openMenu(b1.e[0])
    await outside.page(w, [['update', b1.id, { archived: true }]])
    await see(A, 'board', [], 'Board 2', '[page] card menu: its board is archived outside; the next board takes the screen')
    t.eq(await B(A, 'pop'), null, 'and the menu is closed')
    await calm(w, '[page] card menu, its board archived')
    await noToasts(w)

    // ---- the list menu: the limit field, and its second view ----
    await w.list(b2.doing).locator(q('list-menu')).click()
    await A.waitForSelector(q('list-menu-pop'))
    await w.T('list-menu-limit').click()
    let typed = await typeInto(w, 'list-menu-limit', '7', { arrows: false })
    await outside.tab(w, [['create', 'card', { list: b2.doing, title: 'Arrived' }], ['update', b2.doing, { name: 'Doing, renamed' }]])
    t.eq([await B(A, 'pop'), (await B(A, 'cards', b2.doing)).length, await B(A, 'lists').then((x) => x[1][1])], ['list-menu-pop', 5, 'Doing, renamed'], '[tab] list menu, a limit half typed: the list is renamed and gets a card in the other tab; the menu stays')
    await kept(w, 'list-menu-limit', typed, '[tab] list menu, the limit field')
    await outside.disk(w, [['remove', b2.e[3]], ['update', b2.e[0], { title: 'By hand' }]])
    t.eq([await B(A, 'pop'), (await B(A, 'cards', b2.doing)).length], ['list-menu-pop', 4], '[disk] list menu: a card of the list is deleted by hand; the menu stays')
    await kept(w, 'list-menu-limit', typed, '[disk] list menu, the limit field')
    await calm(w, 'list menu through two outside changes', { wrote: ['local:Set card limit'] }) // the field writes as it is typed in
    await outside.page(w, [['update', b2.doing, { archived: true }]])
    t.eq([await B(A, 'pop'), (await B(A, 'lists')).map((x) => x[0]).includes(b2.doing)], [null, false], '[page] list menu: the list is archived outside; the menu closes')
    await calm(w, '[page] list menu, the list archived')
    await w.list(b2.later).locator(q('list-menu')).click()
    await A.waitForSelector(q('list-menu-pop'))
    await w.T('list-menu-move-all').click()
    await A.waitForSelector(q('list-menu-target'))
    const targets = await B(A, 'rows', 'list-menu-target')
    await outside.tab(w, [['create', 'list', { board: b2.id, name: 'Arrived list' }], ['remove', b2.spare]])
    const after = await B(A, 'rows', 'list-menu-target')
    t.eq([await B(A, 'pop'), targets.includes(b2.spare), after.includes(b2.spare), after.length], ['list-menu-pop', true, false, targets.length], '[tab] list menu, "move all cards": a list is made and one deleted in the other tab; the choices follow')
    await calm(w, '[tab] list menu, second view')
    await outside.page(w, [['remove', b2.later]])
    t.eq(await B(A, 'pop'), null, '[page] list menu, second view: the list is deleted outside; the menu closes')
    await calm(w, '[page] list menu, the list deleted')
    await outside.page(w, [['remove', b2.id]])
    await see(A, 'board', [], 'Board 3', 'the board is deleted outside; the next board takes the screen')
    await noToasts(w)

    // ---- the move picker ----
    await openMenu(b3.c[0])
    await w.T('card-menu-move').click()
    await A.waitForSelector(q('move-pop'))
    await w.T('move-to-list').selectOption(b3.later)
    await outside.tab(w, [['create', 'list', { board: b3.id, name: 'Arrived' }], ['update', b4.id, { name: 'Board four' }]])
    t.eq([await B(A, 'pop'), await options('move-to-list'), await w.T('move-to-list').inputValue(), await options('move-to-board')], ['move-pop', ['Todo', 'Doing', 'Later', 'Spare', 'Arrived'], b3.later, ['Board 3', 'Board four', 'Board 5']], '[tab] move picker: a list arrives and a board is renamed in the other tab; the choices follow, what was chosen stays chosen')
    await outside.disk(w, [['remove', b3.later]])
    t.eq([await B(A, 'pop'), await options('move-to-list'), await w.T('move-to-list').inputValue()], ['move-pop', ['Todo', 'Doing', 'Spare', 'Arrived'], b3.todo], '[disk] move picker: the chosen list is deleted by hand; the picker falls back to the list the card is in')
    await calm(w, 'move picker through two outside changes')
    await outside.page(w, [['remove', b3.c[0]]])
    t.eq(await B(A, 'pop'), null, '[page] move picker: its card is deleted outside; the picker closes')
    await calm(w, '[page] move picker, the card deleted')

    // ---- the label picker and its editor ----
    await openMenu(b3.c[1])
    await w.T('card-menu-labels').click()
    await A.waitForSelector(q('label-picker'))
    await w.T('label-search').click()
    typed = await typeInto(w, 'label-search', 'fine')
    await outside.tab(w, [['update', ids.labels.green, { name: 'Fine by them', color: 'teal' }], ['update', b3.c[1], { labels: [ids.labels.green] }]])
    t.eq([await B(A, 'pop'), await B(A, 'rows', 'label-row'), await B(A, 'text', 'label-name')], ['label-picker', [ids.labels.green], 'Fine by them'], '[tab] label picker, a search typed: the label is renamed, recoloured and put on the card in the other tab; the row follows')
    await kept(w, 'label-search', typed, '[tab] label picker, the search')
    await w.T('label-row', ids.labels.green).locator(q('label-edit')).click()
    await A.waitForSelector(q('label-name-input'))
    typed = await typeInto(w, 'label-name-input', 'Mine')
    await outside.disk(w, [['update', ids.labels.green, { name: 'Theirs, by hand', color: 'orange' }]])
    t.eq(await B(A, 'pop'), 'label-picker', '[disk] label editor: the label being edited is renamed and recoloured by hand; the editor stays')
    await kept(w, 'label-name-input', typed, '[disk] label editor, the name being typed')
    await outside.writer(w, twenty(b4, 'Twenty'))
    await kept(w, 'label-name-input', typed, '[writer] label editor, twenty changes at once')
    await calm(w, 'label editor through two outside changes')
    await outside.page(w, [['remove', ids.labels.green]])
    t.eq([await B(A, 'pop'), await B(A, 'count', 'label-name-input'), (await B(A, 'rows', 'label-row')).includes(ids.labels.green)], ['label-picker', 0, false], '[page] label editor: the label being edited is deleted outside; the editor closes, the picker stays and lists what is left')
    await calm(w, '[page] label editor, the label deleted')
    await outside.page(w, [['remove', b3.c[1]]])
    t.eq(await B(A, 'pop'), null, '[page] label picker: its card is deleted outside; the picker closes')
    await calm(w, '[page] label picker, the card deleted')

    // ---- the due picker ----
    await openMenu(b3.c[2])
    await w.T('card-menu-due').click()
    await A.waitForSelector(q('due-picker'))
    await w.T('due-date').fill('2027-03-04')
    await outside.tab(w, [['update', b3.c[2], { due: '2027-09-09', title: 'Dated elsewhere' }]])
    t.eq([await B(A, 'pop'), await B(A, 'tile', b3.c[2]), (await B(A, 'field', 'due-date')).value], ['due-picker', 'Dated elsewhere', '2027-03-04'], '[tab] due picker: the other tab gives the card another date; the date being chosen here is kept')
    await outside.disk(w, [['update', b3.c[2], { title: 'By hand' }], ['update', b3.c[3], { due: '2027-02-02' }]])
    t.eq([await B(A, 'pop'), (await B(A, 'field', 'due-date')).value], ['due-picker', '2027-03-04'], '[disk] due picker: the card is retitled by hand; the picker stays with its date')
    await calm(w, 'due picker through two outside changes')
    await outside.page(w, [['remove', b3.todo]])
    t.eq(await B(A, 'pop'), null, '[page] due picker: the list of its card is deleted outside; the picker closes')
    await calm(w, '[page] due picker, the list deleted')

    // ---- the filter ----
    await w.T('filter-button').click()
    await A.waitForSelector(q('filter-pop'))
    await w.T('filter-label', ids.labels.blue).click()
    at = await B(A, 'focus')
    await outside.tab(w, [['update', ids.labels.blue, { name: 'Later on', color: 'purple' }], ['update', b3.e[0], { labels: [ids.labels.blue] }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus'), await B(A, 'text', 'filter-label', ids.labels.blue), await B(A, 'cards', b3.doing)], ['filter-pop', at, 'Later on', [b3.e[0]]], '[tab] filter open, a label ticked: the label is renamed and put on a card in the other tab; the row and the board follow')
    await outside.disk(w, [['remove', ids.labels.blue]])
    t.eq([await B(A, 'pop'), await B(A, 'rows', 'filter-label'), (await B(A, 'cards', b3.doing)).length], ['filter-pop', [ids.labels.spare], 4], '[disk] filter open: the ticked label is deleted by hand; its row goes, and the filter that named it no longer hides anything')
    await calm(w, 'filter through two outside changes')
    await outside.page(w, [['remove', b3.id]])
    await see(A, 'board', [], 'Board four', '[page] filter open: the board is deleted outside; the next board takes the screen')
    t.eq(await B(A, 'pop'), 'filter-pop', 'the filter belongs to the screen, not to a board: it stays')
    await calm(w, '[page] filter, the board deleted')
    await A.keyboard.press('Escape')
    await noToasts(w)

    // ---- the board switcher ----
    await w.T('board-picker').click()
    await A.waitForSelector(q('board-menu'))
    at = await B(A, 'focus')
    await outside.tab(w, [['update', ids.boards[4].id, { name: 'Board five' }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus'), await B(A, 'rows', 'board-option'), await B(A, 'text', 'board-option', ids.boards[4].id)], ['board-menu', at, [b4.id, ids.boards[4].id], 'Board five'], '[tab] board switcher: a board is renamed in the other tab; its row follows, the keyboard stays on its row')
    await outside.disk(w, [['update', b4.c[0], { title: 'By hand' }], ['update', 'ws', { name: 'Works, by hand' }]])
    t.eq([await B(A, 'pop'), await B(A, 'focus'), await B(A, 'text', 'workspace-row-name')], ['board-menu', at, 'Works, by hand'], '[disk] board switcher: the workspace is renamed by hand; the switcher shows it')
    await A.locator('.pf-bs-row[data-id="' + ids.boards[4].id + '"]').hover()
    await A.locator('.pf-bs-row[data-id="' + ids.boards[4].id + '"] ' + q('board-option-menu')).click()
    await w.T('board-rename').click()
    typed = await typeInto(w, 'board-option-input', 'Mine')
    await outside.page(w, [['update', ids.boards[4].id, { name: 'Theirs' }]])
    await kept(w, 'board-option-input', typed, '[page] board switcher, a board being renamed in it and renamed outside')
    await outside.page(w, [['remove', ids.boards[4].id]])
    t.eq([await B(A, 'pop'), await B(A, 'count', 'board-option-input'), await B(A, 'rows', 'board-option')], ['board-menu', 0, [b4.id]], '[page] board switcher: the board being renamed in it is deleted outside; the input goes, the switcher stays')
    await calm(w, '[page] board switcher, the board being renamed deleted')
    await A.keyboard.press('Escape')

    // ---- the file menu ----
    await w.T('file-chip').click()
    await A.waitForSelector(q('file-menu'))
    await outside.tab(w, [['update', b4.c[1], { title: 'While the file menu is open' }]])
    t.eq([await B(A, 'pop'), await B(A, 'tile', b4.c[1])], ['file-menu', 'While the file menu is open'], '[tab] file menu: the other tab changes a card; the menu stays')
    await w.T('fm-create').click()
    await A.waitForSelector(q('fm-create-name'))
    await w.T('fm-create-name').click()
    typed = await typeInto(w, 'fm-create-name', 'A new space')
    await outside.disk(w, [['update', b4.c[2], { title: 'By hand' }]])
    await kept(w, 'fm-create-name', typed, '[disk] file menu, the name of a new workspace half typed')
    await outside.page(w, twenty(b4, 'Twenty'))
    await kept(w, 'fm-create-name', typed, '[page] file menu, twenty changes at once')
    await calm(w, 'file menu through three outside changes')
    await A.keyboard.press('Escape')
    await A.keyboard.press('Escape')
    await settled(w)
    t.eq([await B(A, 'pop'), await B(A, 'health')], [null, { problems: 0, orphans: 0, quarantine: 0, errors: [] }], 'popovers: after everything the store validates')
  })

  // =================================================================================================================
  // (e) Sheets: the shortcuts, the file sheets (snapshots, conflict journal), Settings, the archive drawer with a
  // search typed, and the boards sheet.
  // =================================================================================================================
  scenario('sheets', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const shut = async () => {
      for (let i = 0; i < 3 && (await B(A, 'sheets')).length; i++) await A.keyboard.press('Escape')
      if ((await B(A, 'sheets')).length) throw new Error('the sheet did not close')
    }
    const [a1, a2, a3] = b1.a

    // ---- the shortcuts ----
    await A.keyboard.press('?')
    await A.waitForSelector(q('shortcuts'))
    let at = await B(A, 'focus')
    await outside.tab(w, [['update', b1.c[0], { title: 'Renamed in the other tab' }]])
    t.eq([await B(A, 'sheets'), await B(A, 'focus'), await B(A, 'tile', b1.c[0])], [['shortcuts'], at, 'Renamed in the other tab'], '[tab] shortcuts open: the other tab renames a card; the sheet stays, the board behind it follows')
    await outside.disk(w, [['update', b1.spare, { archived: true }]])
    t.eq([await B(A, 'sheets'), await B(A, 'focus'), (await B(A, 'lists')).length], [['shortcuts'], at, 3], '[disk] shortcuts open: a list is archived by hand; the sheet stays')
    await calm(w, 'shortcuts through two outside changes')
    await shut()

    // ---- the file sheets ----
    await toSettings(A, 'history')
    await outside.tab(w, [['update', b1.c[1], { title: 'While snapshots are open' }]])
    t.eq([await B(A, 'sheets'), await B(A, 'tile', b1.c[1])], [['settings'], 'While snapshots are open'], '[tab] snapshots open: the other tab renames a card; the sheet stays')
    await outside.page(w, twenty(b1, 'Twenty'))
    t.eq(await B(A, 'sheets'), ['settings'], '[page] snapshots open: twenty changes at once; the sheet stays')
    await calm(w, 'snapshots through two outside changes')
    await shut()
    await toSettings(A, 'history')
    await outside.disk(w, [['update', b1.c[2], { title: 'While the journal is open' }]])
    t.eq([await B(A, 'sheets'), await B(A, 'tile', b1.c[2])], [['settings'], 'While the journal is open'], '[disk] conflict journal open: a card is retitled by hand; the sheet stays')
    await calm(w, 'conflict journal through an outside change')
    await shut()
    await w.T('app-menu').click()
    await w.T('menu-settings').click()
    await w.T('set-tab-workspace').click()
    await w.T('set-name').click()
    let typed = await typeInto(w, 'set-name', 'A name being typed')
    await outside.tab(w, [['update', b1.c[3], { title: 'While Settings is open' }]])
    await kept(w, 'set-name', typed, '[tab] Settings, a name typed and not yet kept')
    await outside.disk(w, [['update', b1.id, { name: 'Board 1, by hand' }]])
    await kept(w, 'set-name', typed, '[disk] Settings, the board renamed by hand')
    await outside.writer(w, twenty(b2, 'Elsewhere'))
    await kept(w, 'set-name', typed, '[writer] Settings, twenty changes at once')
    await outside.page(w, [['remove', ids.labels.spare], ['update', ids.labels.red, { color: 'purple' }]])
    await kept(w, 'set-name', typed, '[page] Settings, a label deleted and one recoloured')
    t.eq([await B(A, 'sheets'), await B(A, 'board')], [['settings'], 'Board 1, by hand'], 'the sheet stayed open through all four')
    await calm(w, 'Settings through four outside changes')
    await shut()

    // ---- the archive drawer, a search typed ----
    await w.T('app-menu').click()
    await w.T('menu-archive').click()
    await A.waitForSelector(q('archive-drawer'))
    typed = await typeInto(w, 'archive-search', 'old thing')
    t.eq((await B(A, 'rows', 'archive-card')).slice().sort(), [a1, a2, a3].sort(), 'the archive drawer lists the three archived cards that match the search')
    await outside.tab(w, [['update', a1, { title: 'Old thing, renamed' }], ['update', b1.c[5], { title: 'Another old thing', archived: true, archivedAt: new Date().toISOString() }]])
    t.eq([(await B(A, 'rows', 'archive-card')).slice().sort(), await B(A, 'text', 'archive-card-title', a1)], [[a1, a2, a3, b1.c[5]].sort(), 'Old thing, renamed'], '[tab] archive drawer: an archived card is renamed and another card archived in the other tab; the rows follow')
    await kept(w, 'archive-search', typed, '[tab] archive drawer, the search')
    await outside.disk(w, [['remove', a2]])
    t.eq((await B(A, 'rows', 'archive-card')).includes(a2), false, '[disk] archive drawer: an archived card is deleted by hand; its row goes')
    await kept(w, 'archive-search', typed, '[disk] archive drawer, the search')
    await outside.writer(w, twenty(b3, 'Elsewhere'))
    await kept(w, 'archive-search', typed, '[writer] archive drawer, twenty changes at once')
    await outside.page(w, [['update', a3, { archived: false, archivedAt: null }]])
    t.eq([(await B(A, 'rows', 'archive-card')).slice().sort(), await B(A, 'tile', a3)], [[a1, b1.c[5]].sort(), 'Old thing 1.3'], '[page] archive drawer: a card is restored outside; its row goes and its tile is back on the board')
    await kept(w, 'archive-search', typed, '[page] archive drawer, the search')
    await calm(w, 'archive drawer through four outside changes')
    await w.T('archive-card', a1).locator(q('archive-restore')).focus()
    await outside.page(w, [['remove', a1]])
    t.eq([await B(A, 'sheets'), await B(A, 'rows', 'archive-card')], [['archive-drawer'], [b1.c[5]]], '[page] archive drawer: the row that has the keyboard is deleted outside; the drawer stays')
    await calm(w, '[page] archive drawer, the focused row deleted')
    await outside.page(w, [['update', b1.id, { archived: true }]])
    await see(A, 'board', [], 'Board 2', '[page] archive drawer: its board is archived outside; the next board takes the screen')
    t.eq(await B(A, 'sheets'), [], 'the drawer of the board that left is closed')
    await calm(w, '[page] archive drawer, its board archived')
    await noToasts(w)

    // ---- the boards sheet ----
    await w.T('app-menu').click()
    await w.T('menu-boards').click()
    await A.waitForSelector(q('boards-sheet'))
    await w.T('board-row', b3.id).locator(q('board-row-name')).click()
    typed = await typeInto(w, 'board-row-input', 'Mine')
    await outside.tab(w, [['update', b3.id, { name: 'Theirs' }], ['update', b4.id, { name: 'Board four', desc: 'With words.' }]])
    t.eq([await B(A, 'sheets'), await B(A, 'text', 'board-row-name', b4.id)], [['boards-sheet'], 'Board four'], '[tab] boards sheet, a board being renamed: that board and another are renamed in the other tab; the other row follows')
    await kept(w, 'board-row-input', typed, '[tab] boards sheet, the same board renamed outside')
    await outside.disk(w, [['remove', b4.id]])
    t.eq((await B(A, 'rows', 'board-row')).includes(b4.id), false, '[disk] boards sheet: a board is deleted by hand; its row goes')
    await kept(w, 'board-row-input', typed, '[disk] boards sheet, another board deleted by hand')
    await calm(w, 'boards sheet through two outside changes')
    await outside.page(w, [['remove', b3.id]])
    t.eq([await B(A, 'sheets'), await B(A, 'count', 'board-row-input'), (await B(A, 'rows', 'board-row')).includes(b3.id)], [['boards-sheet'], 0, false], '[page] boards sheet: the board being renamed is deleted outside; its row and input go, the sheet stays')
    await calm(w, '[page] boards sheet, the board being renamed deleted')
    await w.T('board-row', ids.boards[4].id).locator(q('board-row-archive')).focus()
    await outside.page(w, [['remove', ids.boards[4].id]])
    t.eq([await B(A, 'sheets'), (await B(A, 'rows', 'board-row')).slice().sort()], [['boards-sheet'], [b1.id, b2.id].sort()], '[page] boards sheet: the row that has the keyboard is deleted outside; the sheet stays')
    await calm(w, '[page] boards sheet, the focused row deleted')
    await outside.tab(w, [['remove', b2.id]])
    t.eq([await B(A, 'sheets'), await B(A, 'rows', 'board-row'), (await B(A, 'toasts')).map((x) => x[1])], [['boards-sheet'], [b1.id], ['\u201cBoard 2\u201d was deleted. No board is open now.']], '[tab] boards sheet: the board on screen, the last open one, is deleted in the other tab; the sheet stays and a toast says so')
    await calm(w, '[tab] boards sheet, the last open board deleted')
    await shut()
    t.eq([await B(A, 'count', 'empty-state'), await B(A, 'count', 'canvas')], [1, 0], 'behind the sheet the page says that no board is open')
    await calm(w, 'the sheet closed over a page with no board')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'sheets: after everything the store validates')
  })

  // =================================================================================================================
  // The file layer speaks up while something is open: the file holds another workspace (conflict), a newer Planfile
  // saved into it (this page becomes read-only until it is reloaded), the browser wants permission again.
  // =================================================================================================================
  scenario('file banners', async () => {
    const read = (w) => inPage(w.A, (name) => window.__t.read(name), w.file)
    const write = (w, text) => inPage(w.A, ([name, text]) => window.__t.write(name, text), [w.file, text])

    // ---- conflict, with the card dialog open and its title half typed ----
    let w = await world()
    let A = w.A
    await w.card(b1.c[0]).locator(q('card-title')).click()
    await w.T('dialog-title').click()
    let typed = await typeInto(w, 'dialog-title-input', 'Mine')
    await write(w, otherDocText(await read(w)))
    await see(A, 'chip', [], 'conflict', '[disk] dialog open, title half typed: the file now holds another workspace; the page says so')
    await see(A, 'banners', [], ['banner-conflict'], 'the conflict banner shows')
    t.eq(await B(A, 'sheets'), ['card-dialog'], 'the dialog is still open')
    await kept(w, 'dialog-title-input', typed, '[disk] dialog title, a conflict banner appearing')
    await calm(w, '[disk] dialog, conflict')
    await A.keyboard.press('End')
    await A.keyboard.press('Enter')
    await see(A, 'rec', [b1.c[0], ['title']], ['Mine'], 'Enter still saves what was typed into the workspace this page holds')
    t.eq([await B(A, 'sheets'), await B(A, 'text', 'dialog-title'), locals(await log(A))], [['card-dialog'], 'Mine', ['local:Rename card']], 'the dialog goes on working under the banner')

    // ---- a newer Planfile saves into the file: the composer, then the dialog, then a sheet ----
    w = await world()
    A = w.A
    await w.list(b1.todo).locator(q('composer-open')).click()
    typed = await typeInto(w, 'composer-input', 'Half a card')
    await write(w, newerText(await read(w)))
    await see(A, 'chip', [], 'readonly-newer', '[disk] composer open: a newer Planfile saved into the file; saving has stopped')
    await see(A, 'banners', [], ['banner-reload'], 'the banner asks for a reload')
    t.eq(await inPage(A, () => window.planfile.store.readonly === true), false, 'the workspace in the page is not read-only: what is typed now is kept in this browser')
    await kept(w, 'composer-input', typed, '[disk] composer, the file became newer')
    await calm(w, '[disk] composer, the file became newer')
    await A.keyboard.press('Escape')
    await w.card(b1.c[1]).locator(q('card-title')).click()
    await w.T('dialog-desc-add').click()
    typed = await typeInto(w, 'dialog-desc-input', 'Words under a banner')
    await outside.page(w, [['update', b1.c[1], { title: 'Changed while saving has stopped' }]])
    t.eq([await B(A, 'sheets'), await B(A, 'text', 'dialog-title'), await B(A, 'banners')], [['card-dialog'], 'Changed while saving has stopped', ['banner-reload']], '[page] description editor under the reload banner: an outside change still repaints the dialog')
    await kept(w, 'dialog-desc-input', typed, '[page] description editor under the reload banner')
    await calm(w, '[page] dialog under the reload banner')

    // ---- the browser takes the permission back, with Settings open and a name half typed ----
    w = await world({ fake: true })
    A = w.A
    await see(A, 'chip', [], 'linked', 'a page connected to a file the browser may refuse')
    await w.T('app-menu').click()
    await w.T('menu-settings').click()
    await w.T('set-tab-workspace').click()
    await w.T('set-name').click()
    typed = await typeInto(w, 'set-name', 'Typed and not yet kept')
    await inPage(A, () => {
      window.__fake.permission = 'prompt'
    })
    await outside.page(w, [['update', b1.c[0], { title: 'Needs saving' }]])
    await see(A, 'chip', [], 'needs-permission', '[page] Settings open: a change needs saving and the browser wants permission again; saving is paused')
    await see(A, 'banners', [], ['banner-permission'], 'the permission banner shows')
    t.eq(await B(A, 'sheets'), ['settings'], 'the sheet is still open')
    await kept(w, 'set-name', typed, '[page] Settings, a permission banner appearing')
    await calm(w, '[page] Settings, permission needed')
    // (The engine looks at the file only while it is linked, docs/API.md 5.4; while it waits for permission it does
    // not use the file at all, 5.1. A change on disk is seen once the user has allowed saving again. So the further
    // change here is one made in the page.)
    await outside.page(w, [['update', b1.c[1], { title: 'Changed while paused' }]])
    t.eq([await B(A, 'tile', b1.c[1]), await B(A, 'sheets'), await B(A, 'banners')], ['Changed while paused', ['settings'], ['banner-permission']], '[page] Settings under the permission banner: a further outside change repaints the board behind it')
    await kept(w, 'set-name', typed, '[page] Settings, an outside change while saving is paused')
    await calm(w, '[page] Settings under the permission banner')
  })

  // =================================================================================================================
  // "Undo" after my action stays my action's undo when something changes outside meanwhile.
  // =================================================================================================================
  scenario('undo', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const [c1, c2, c3] = b1.c
    const undoShown = () => inPage(A, () => Array.from(document.querySelectorAll('[data-test="toast"]')).filter((el) => el.querySelector('[data-test="toast-action"]')).map((el) => el.querySelector('[data-test="toast-text"]').textContent))
    const pressUndo = () => inPage(A, () => document.querySelector('[data-test="toast-action"]').click())
    await inPage(A, () => {
      window.__hold = true // toasts stay until they are pressed or closed
    })

    // a card archived from its menu
    await w.card(c1).hover()
    await w.card(c1).locator(q('card-menu')).click()
    await w.T('card-menu-archive').click()
    await see(A, 'tile', [c1], null, 'a card is archived from its menu')
    const said = await undoShown()
    t.eq(said.length, 1, 'a toast offers Undo', JSON.stringify(said))
    await outside.tab(w, [['update', c2, { title: 'Theirs, meanwhile' }]])
    t.eq([await undoShown(), await B(A, 'tile', c2)], [said, 'Theirs, meanwhile'], '[tab] my Undo toast is up: the other tab renames another card; the toast stays')
    await pressUndo()
    await see(A, 'tile', [c1], 'Todo 1.1', 'Undo brings my card back')
    t.eq([await B(A, 'tile', c2), await B(A, 'rec', c2, ['title'])], ['Theirs, meanwhile', ['Theirs, meanwhile']], 'and leaves their change alone')
    await noToasts(w)

    // a list archived from its menu
    await w.list(b1.spare).locator(q('list-menu')).click()
    await w.T('list-menu-archive-list').click()
    await see(A, 'lists', [], [[b1.todo, 'Todo'], [b1.doing, 'Doing'], [b1.later, 'Later']], 'a list is archived from its menu')
    const said2 = await undoShown()
    t.eq(said2.length, 1, 'a toast offers Undo', JSON.stringify(said2))
    await outside.disk(w, [['update', c3, { title: 'By hand, meanwhile' }], ['update', b1.later, { name: 'Later, by hand' }]])
    t.eq([await undoShown(), await B(A, 'tile', c3)], [said2, 'By hand, meanwhile'], '[disk] my Undo toast is up: the file is edited by hand; the toast stays')
    await pressUndo()
    await see(A, 'lists', [], [[b1.todo, 'Todo'], [b1.doing, 'Doing'], [b1.later, 'Later, by hand'], [b1.spare, 'Spare']], 'Undo brings my list back and leaves the hand edit alone')
    await noToasts(w)

    // a list sorted from its menu
    await outside.page(w, [['update', b1.e[0], { title: 'Zebra' }], ['update', b1.e[1], { title: 'Apple' }]])
    const order = await B(A, 'cards', b1.doing)
    await w.list(b1.doing).locator(q('list-menu')).click()
    await w.T('list-menu-sort').click()
    await w.T('list-menu-sort-title').click()
    await see(A, 'cards', [b1.doing], [order[1], order[2], order[3], order[0]], 'a list is sorted by title from its menu')
    const said3 = await undoShown()
    t.eq(said3.length, 1, 'a toast offers Undo', JSON.stringify(said3))
    await outside.writer(w, [['update', b1.f[0], { title: 'By another program, meanwhile' }]])
    t.eq([await undoShown(), await B(A, 'tile', b1.f[0])], [said3, 'By another program, meanwhile'], '[writer] my Undo toast is up: another program saves a change; the toast stays')
    await pressUndo()
    // (The menus say this through ctx.sayUndo: the toast goes at a change made here, not at one from outside.)
    await see(A, 'cards', [b1.doing], order, 'Undo puts my list back in its order')
    t.eq(await B(A, 'tile', b1.f[0]), 'By another program, meanwhile', 'and leaves their change alone')
    await noToasts(w)

    // a card deleted from the archive drawer
    await w.T('app-menu').click()
    await w.T('menu-archive').click()
    await A.waitForSelector(q('archive-drawer'))
    await w.T('archive-card', b1.a[0]).locator(q('archive-delete')).click()
    await see(A, 'rec', [b1.a[0], ['title']], null, 'an archived card is deleted in the drawer')
    const said4 = await undoShown()
    t.eq(said4.length, 1, 'a toast offers Undo', JSON.stringify(said4))
    await outside.page(w, [['update', b1.a[1], { title: 'Old thing, theirs' }]])
    t.eq([await undoShown(), await B(A, 'text', 'archive-card-title', b1.a[1])], [said4, 'Old thing, theirs'], '[page] my Undo toast is up over the drawer: an outside change renames another archived card; the toast stays')
    await pressUndo()
    await see(A, 'rec', [b1.a[0], ['title']], ['Old thing 1.1'], 'Undo brings my card back')
    t.eq(await B(A, 'rec', b1.a[1], ['title']), ['Old thing, theirs'], 'and leaves their change alone')
    await A.keyboard.press('Escape')
    await noToasts(w)

    // the board archived from the switcher
    await w.T('board-picker').click()
    await A.locator('.pf-bs-row[data-id="' + b1.id + '"]').hover()
    await A.locator('.pf-bs-row[data-id="' + b1.id + '"] ' + q('board-option-menu')).click()
    await w.T('board-archive').click()
    await see(A, 'board', [], 'Board 2', 'the board on screen is archived from the switcher')
    await A.keyboard.press('Escape')
    const said5 = await undoShown()
    t.eq(said5.length, 1, 'a toast offers Undo', JSON.stringify(said5))
    await outside.tab(w, [['update', b2.c[0], { title: 'Theirs, on the next board' }]])
    t.eq([await undoShown(), await B(A, 'tile', b2.c[0])], [said5, 'Theirs, on the next board'], '[tab] my Undo toast is up: the other tab changes the board now shown; the toast stays')
    await pressUndo()
    await see(A, 'board', [], 'Board 1', 'Undo brings my board back, onto the screen')
    t.eq(await B(A, 'rec', b2.c[0], ['title']), ['Theirs, on the next board'], 'and leaves their change alone')
    await noToasts(w)

    // the keyboard's Undo
    await w.card(c1).locator(q('card-title')).click()
    await w.T('dialog-title').click()
    await A.keyboard.type('Mine')
    await A.keyboard.press('Enter')
    await A.keyboard.press('Escape')
    await see(A, 'tile', [c1], 'Mine', 'a card is renamed in its dialog')
    await see(A, 'sheets', [], [], 'and the dialog closed')
    await outside.tab(w, [['update', c2, { title: 'Theirs, again' }]])
    await A.keyboard.press('Control+z')
    await see(A, 'tile', [c1], 'Todo 1.1', '[tab] Ctrl+Z after an outside change undoes my last step')
    t.eq(await B(A, 'tile', c2), 'Theirs, again', 'not theirs')
    await noToasts(w)
    await log(A)

    // twenty outside changes in one go are one repaint (rule 7): counted inside the page, from before the first of
    // them to a frame callback that is asked for after the last (it runs after the board's paint, in the same frame)
    const twentyCards = [...b1.c, ...b1.e, ...b1.f, ...b1.g, ...b2.c.slice(0, 5)]
    const once = await inPage(A, ([cards, shown]) => new Promise((done) => {
      const before = window.__paint.n
      cards.forEach((id, i) => window.planfile.store.tx('From outside', (tx) => tx.update(id, { title: 'One of twenty ' + i }), { origin: 'external' }))
      requestAnimationFrame(() => done([cards.length, window.__paint.n - before, window.__b.tile(shown)]))
    }), [twentyCards, b1.g[1]])
    t.eq(once, [20, 1, 'One of twenty 14'], '[page] twenty separate outside changes in one go: the board repaints once, and shows them')
    await calm(w, 'undo and twenty changes')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'undo: after everything the store validates')
  })

  // =================================================================================================================
  // U16: two tabs on one file, and the change is made by hand. Everywhere else in this file the other tab is told
  // what to change; here a person works in it, with the keyboard and the mouse, and the tab that is watched is set
  // up once and then never touched again: it is not even brought to the front.
  // =================================================================================================================
  scenario('two tabs, real input', async () => {
    const w = await world()
    const here = w.A // the tab that is watched
    await here.setViewportSize({ width: 700, height: 420 }) // small, so that the board scrolls sideways and a list down
    const there = await openPage(w.ctx, '/' + w.file, { view: 'board', init: '(' + installReaders.toString() + ')();' })
    there.label = w.file + ' (the tab that is worked in)'
    await there.waitForSelector(q('canvas'))
    await inPage(there, async (name) => {
      await window.__t.link(name)
      await window.__t.saved()
    }, w.file)
    await until(there, () => window.__b.chip() === 'linked')
    await log(there)

    // the tab that is watched: a composer with a half typed title, a list scrolled down, the board scrolled sideways
    await here.bringToFront()
    await w.list(b1.doing).locator(q('composer-open')).click()
    await here.keyboard.type('Half typed here')
    const box = await w.list(b1.todo).locator(q('list-cards')).boundingBox()
    await here.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await here.mouse.wheel(0, 70)
    await until(here, (todo) => document.querySelector('[data-test="list-column"][data-id="' + todo + '"] [data-test="list-cards"]').scrollTop > 0, b1.todo)
    await here.mouse.wheel(90, 0)
    await until(here, () => document.querySelector('[data-test="canvas"]').scrollLeft > 0)
    await B(here, 'mark', 'composer-input')
    const view = () => inPage(here, (todo) => ({ board: document.querySelector('[data-test="canvas"]').scrollLeft, list: document.querySelector('[data-test="list-column"][data-id="' + todo + '"] [data-test="list-cards"]').scrollTop }), b1.todo)
    const before = { field: await B(here, 'field', 'composer-input'), view: await view() }
    t.eq([before.field, before.view.board > 0, before.view.list > 0], [{ value: 'Half typed here', caret: [15, 15], focused: true, same: true }, true, true], 'U16: the tab that is watched, set up by hand: a composer is open with a half typed title, the caret at its end and the focus; its first list is scrolled down and the board sideways', JSON.stringify(before))
    await log(here)

    // the other tab, by hand: a card is typed into the composer of "Todo", and the first card of "Doing" is dragged
    // onto the next list with the mouse
    await there.bringToFront()
    const L = (name, id) => there.locator(q(name, id))
    await L('list-column', b1.todo).locator(q('composer-open')).click()
    await there.keyboard.type('Typed in the other tab')
    await there.keyboard.press('Enter')
    await until(there, () => window.planfile.store.list('card').some((c) => c.title === 'Typed in the other tab'))
    await there.keyboard.press('Escape')
    const made = await inPage(there, () => window.planfile.store.list('card').find((c) => c.title === 'Typed in the other tab').id)
    const mid = async (locator) => {
      const r = await locator.boundingBox()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }
    const from = await mid(L('card-tile', b1.e[0]))
    await there.mouse.move(from.x, from.y)
    await there.mouse.down()
    await there.mouse.move(from.x + 4, from.y + 6, { steps: 2 })
    for (let i = 0; i < 10; i++) {
      const at = await mid(L('card-tile', b1.f[0])) // the layout shifts as the gap moves: aim again
      await there.mouse.move(at.x, at.y, { steps: 5 })
      await there.mouse.move(at.x + 1, at.y + 1)
      await frames(there)
      if ((await B(there, 'drag')).ghost === 1) break
    }
    await there.mouse.up()
    await until(there, ([id, list]) => window.planfile.store.get(id).list === list, [b1.e[0], b1.later])
    t.eq([locals(await log(there)), await B(there, 'rec', made, ['title', 'list']), await B(there, 'rec', b1.e[0], ['list']), (await B(there, 'cards', b1.later)).includes(b1.e[0])], [['local:Add card', 'local:Move card'], ['Typed in the other tab', b1.todo], [b1.later], true], 'U16: in the other tab, by hand: a title typed into the composer and Enter adds a card, and the mouse drags another card onto the next list; two transactions there')

    // the tab that was never touched since: it shows both, and what the person had there is as it was
    const shown = await until(here, ([made, moved, todo, doing, later]) => {
      const s = window.planfile.store
      return !!s.get(made) && s.get(made).list === todo && s.get(moved).list === later && window.__b.cards(todo).includes(made) && window.__b.cards(later).includes(moved) && !window.__b.cards(doing).includes(moved)
    }, [made, b1.e[0], b1.todo, b1.doing, b1.later], 30000)
    t.eq([shown, await B(here, 'tile', made), (await B(here, 'cards', b1.todo)).slice(-1), (await B(here, 'cards', b1.later)).includes(b1.e[0]), (await B(here, 'cards', b1.doing)).includes(b1.e[0])], [true, 'Typed in the other tab', [made], true, false], 'U16: the tab that was never touched shows both: the card typed in the other tab, on a tile at the end of its list, and the dragged card in the next list and no longer in its own')
    const entries = await log(here)
    t.eq([await B(here, 'field', 'composer-input'), await view(), locals(entries), entries.length > 0, await B(here, 'toasts')], [before.field, before.view, [], true, []], 'U16: and what the person had there is as it was: the composer is the same field, with the half typed title, its caret and the focus; the list and the board are scrolled as they were; the changes came from outside, this tab made none of its own, and no toast was needed', JSON.stringify(entries))
    await settled({ A: here, B: there })
    t.eq([await B(here, 'health'), await B(there, 'health'), await inPage(here, () => window.planfile.store.contentKey()) === (await inPage(there, () => window.planfile.store.contentKey()))], [{ problems: 0, orphans: 0, quarantine: 0, errors: [] }, { problems: 0, orphans: 0, quarantine: 0, errors: [] }, true], 'U16: two tabs, real input: both stores validate and hold the same')
  })

  // =================================================================================================================
  // The last board goes.
  // =================================================================================================================
  scenario('last board', async () => {
    const only = one.ids.boards[0]
    let w = await world({ tab: true, source: one })
    let A = w.A
    await w.list(only.todo).locator(q('composer-open')).click()
    await typeInto(w, 'composer-input', 'For a board that goes')
    await outside.tab(w, [['remove', only.id]])
    await see(A, 'count', ['empty-state'], 1, '[tab] composer open: the only board is deleted in the other tab; the page says that no board is open')
    t.eq([await B(A, 'count', 'composer-input'), (await B(A, 'toasts')).map((x) => x[1])], [0, ['\u201cBoard 1\u201d was deleted. No board is open now.', 'The board \u201cBoard 1\u201d is gone: what you typed there is kept for the next card you add']], 'the composer went with its board, and toasts say what happened and that what was typed is kept')
    await calm(w, '[tab] composer, the last board deleted')
    t.eq(await inPage(A, () => document.activeElement.tagName), 'BUTTON', 'the keyboard is on a button of the empty page, not in a text field: Ctrl+Z and the other keys go on working')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'last board [tab]: the store validates')

    w = await world({ source: one })
    A = w.A
    await w.card(only.c[0]).locator(q('card-title')).click()
    await w.T('dialog-title').click()
    await typeInto(w, 'dialog-title-input', 'Mine')
    await outside.disk(w, [['remove', only.id]])
    await see(A, 'count', ['empty-state'], 1, '[disk] dialog open, title half typed: the only board is deleted by hand; the page says that no board is open')
    await see(A, 'sheets', [], [], 'the dialog of a card that went with it is closed')
    t.eq((await B(A, 'toasts')).map((x) => x[1]), ['\u201cBoard 1\u201d was deleted. No board is open now.'], 'ONE toast says what happened: the board\u2019s; the dialog adds none of its own')
    await calm(w, '[disk] dialog, the last board deleted')
    await settled(w)
    t.eq(await B(A, 'health'), { problems: 0, orphans: 0, quarantine: 0, errors: [] }, 'last board [disk]: the store validates')
  })

  await runScenarios()
  // Rule 7, over everything above: each board repainted, and never twice inside one frame.
  for (const w of all) {
    const paint = await inPage(w.A, () => window.__paint).catch((err) => ({ n: 0, most: String(err) }))
    t.ok(paint.n > 0 && paint.most === 1, w.file + ': the board repainted, and never twice inside one frame', JSON.stringify(paint))
  }
} finally {
  await b.close()
}

for (const p of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], p.label + ': no console error, no warning and no browser dialog')
t.done()
