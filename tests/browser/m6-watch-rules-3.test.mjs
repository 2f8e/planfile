// M6: the status and the events (spec 10.2 and section 15), third part of m6-watch-rules.test.mjs.
//   - every state transition that can be provoked emits `status`, with a fresh plain object
//   - two reads of file.status are different objects with equal content, and changing one changes nothing
//   - a listener that throws, for each of the ten event types, does not break the engine and is reported with
//     a console warning
//   - on() returns an unsubscribe function that works
// The transitions run on Playwright's clock (ten seconds of an unreadable file, the retry after three). Time
// is advanced in 100 ms steps with a wait for the engine after each, and waits are made from Node: see the
// note at the top of m6-watch-rules.test.mjs.
// Events raised during boot are held and delivered right after `ready` (docs/INTERNALS.md), so the listeners
// are attached by hooking window.planfile in `init`.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { SEED_STAMP, makeStamp, stampTime } from '../../src/core/clock.js'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-watch-rules-3')
const html = distText()
const FILE = 'planfile.html'
const HOUR = 3600000
const STEP = 100
const EVENTS = ['ready', 'change', 'status', 'error', 'conflict', 'app-changed', 'reload-required', 'draft-found', 'clock-skew', 'storage-unavailable']

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const dataOf = (text) => parseDataText(extractDataText(text))
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
const CLEAN = ['linked', false, false, null]

// Runs in the page before any page script: hears every event from the moment window.planfile exists.
function hook(options) {
  const names = options.events
  window.heard = [] // [event, payload as plain data]
  window.statuses = [] // the payload objects of the status events themselves
  window.statusLog = [] // { json, live }: each status payload and file.status as read at that moment
  window.warned = []
  window.unhandled = []
  window.addEventListener('unhandledrejection', (e) => window.unhandled.push(String((e.reason && e.reason.message) || e.reason)))
  const warn = console.warn
  console.warn = function (...args) {
    window.warned.push(args.map((a) => String((a && a.message) || a)).join(' '))
    return warn.apply(console, args)
  }
  // Web Lock requests in flight: zero means the engine's queue has finished what it was doing (W6).
  window.__busy = 0
  const locks = navigator.locks
  const request = locks.request.bind(locks)
  const done = () => {
    window.__busy--
  }
  locks.request = (...args) => {
    window.__busy++
    const held = request(...args)
    held.then(done, done)
    return held
  }
  const plain = (name, payload) => {
    if (name === 'change') return { origin: payload.origin, label: payload.label, changes: payload.changes.length }
    if (name === 'error') return { code: payload.code, message: payload.message, cause: !!payload.cause }
    return payload === undefined ? null : JSON.parse(JSON.stringify(payload))
  }
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || typeof value.on !== 'function') return
      for (const name of names) {
        // with `throwing`, a listener that throws is registered first: the one after it must still be called
        if (options.throwing) {
          value.on(name, () => {
            throw new Error('the listener for ' + name + ' throws')
          })
        }
        value.on(name, (payload) => {
          window.heard.push([name, plain(name, payload)])
          if (name !== 'status') return
          window.statuses.push(payload)
          window.statusLog.push({ json: JSON.stringify(payload), live: JSON.stringify(value.file.status) })
        })
      }
    },
  })
}
/** The init script: the hook, then any number of `[function, ...arguments]` to run after it. */
const hookInit = (options = {}, ...more) =>
  ['(' + hook.toString() + ')(' + JSON.stringify({ events: EVENTS, ...options }) + ')']
    .concat(more.map(([fn, ...args]) => '(' + fn.toString() + ')(' + args.map((arg) => JSON.stringify(arg)).join(',') + ')'))
    .join(';\n')

// In the page: what was heard of one event.
const heardOf = (page, name) => page.evaluate((name) => window.heard.filter((e) => e[0] === name).map((e) => e[1]), name)

/** Wait, from Node and in real time, until `fn(arg)` is truthy in the page. Works whatever the page's clock does. */
async function until(page, fn, arg, label, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await page.evaluate(fn, arg)
    if (value) return value
    if (Date.now() >= deadline) throw new Error(label + ' (not true after ' + timeoutMs + ' ms)')
    await pause(15)
  }
}
const quiet = (page) => until(page, () => window.__busy === 0, null, 'the queue goes quiet')
/** Let `ms` of the page's controlled time pass in small steps: a save or a poll waits for a real Web Lock. */
async function advance(page, ms) {
  for (let left = ms; left > 0; left -= STEP) {
    await page.clock.runFor(Math.min(STEP, left))
    await quiet(page)
  }
}

/** A saved workspace written by client `futr` whose stamps lie `aheadMs` in the future of this machine's clock. */
function fileAhead(aheadMs, docId) {
  const now = Date.now()
  const made = makeStamp(now + aheadMs, 0, 'futr')
  const hlc = makeStamp(now + aheadMs + 10, 7, 'futr')
  const records = [
    { id: 'ws', type: 'workspace', name: 'Ahead', cardSeq: 1, c: SEED_STAMP, fu: { name: made, cardSeq: made } },
    { id: 'b_ahead', type: 'board', name: 'Board', pos: 'a0', c: made },
    { id: 'l_ahead', type: 'list', board: 'b_ahead', name: 'List', pos: 'a0', c: made },
    { id: 'c_ahead', type: 'card', list: 'l_ahead', num: 1, pos: 'a0', title: 'Written ahead', c: made },
  ].map(canonRecord)
  const data = { format: 'planfile', schema: SCHEMA, docId, rev: 3, savedAt: new Date(now).toISOString(), savedBy: 'futr', hlc, records, quarantine: [] }
  return { text: fileWith(html, data), hlc }
}

const b = await launch()
/** A new context that boots the pristine built file. */
const fresh = () => {
  b.server.put('/planfile.html', html)
  return b.newContext()
}

try {
  // ---- every state transition emits status, with a fresh plain object ----
  const ctx = await fresh()
  await ctx.clock.install({ time: Date.now() })
  const page = await openApp(ctx, '/planfile.html', { init: hookInit() })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 3000) // a jump ahead: pauseAt() cannot go back
  /** Run `act`, wait for the engine to finish, and return the status events it caused and file.status after. */
  const run = async (act) => {
    const from = await page.evaluate(() => window.statusLog.length)
    await act()
    await quiet(page)
    return page.evaluate((from) => ({ list: window.statusLog.slice(from).map((e) => JSON.parse(e.json)), live: window.planfile.file.status }), from)
  }
  const code = (s) => (s.error ? s.error.code : null)
  const brief = (s) => [s.state, s.dirty, s.saving, s.fileName, code(s)]
  /** The transition was announced by a status event, and file.status agrees. */
  const announced = (seen, want) => seen.list.some((s) => JSON.stringify(brief(s)) === JSON.stringify(want)) && JSON.stringify(brief(seen.live)) === JSON.stringify(want)
  const show = (seen) => JSON.stringify(seen.list.map(brief)) + ' then ' + JSON.stringify(brief(seen.live))
  const edit = (label) => page.evaluate((label) => {
    const from = window.statusLog.length
    window.planfile.store.tx(label, (tx) => tx.update('ws', { name: label }))
    return { list: window.statusLog.slice(from).map((e) => JSON.parse(e.json)), live: window.planfile.file.status }
  }, label)

  t.eq((await heardOf(page, 'ready')).map((s) => s.state), ['unlinked'], 'ready carries the status: unlinked')
  const linked = await run(() => page.evaluate(async (html) => {
    window.fake = window.__t.fake('planfile.html', html)
    await window.planfile.file.link(window.fake)
  }, html))
  t.ok(announced(linked, ['linked', false, false, FILE, null]), 'status: unlinked → linked', show(linked))
  const dirtied = await edit('first edit')
  t.ok(dirtied.list.length === 1 && announced(dirtied, ['linked', true, false, FILE, null]), 'status: clean → dirty, announced in the same tick as the transaction', show(dirtied))
  const saved = await run(() => advance(page, 400))
  t.ok(saved.list.some((s) => s.saving === true && s.dirty === true) && announced(saved, ['linked', false, false, FILE, null]) && typeof saved.live.lastSavedAt === 'string', 'status: saving while the write is in flight, then clean with lastSavedAt', show(saved))

  await page.evaluate(() => {
    window.fake.fail = 'close'
  })
  await edit('edit that cannot be saved')
  const failed = await run(() => advance(page, 400))
  t.ok(announced(failed, ['error', true, false, FILE, 'NoModificationAllowedError']) && typeof failed.live.error.message === 'string', 'status: linked → error, with error { code, message }', show(failed))

  // two reads, and what mutating them does
  const reads = await page.evaluate(() => {
    const p = window.planfile
    const one = p.file.status
    const two = p.file.status
    const truth = JSON.stringify(one)
    const out = { different: one !== two, equal: JSON.stringify(two) === truth, plain: Object.getPrototypeOf(one) === Object.prototype, keys: Object.keys(one).sort() }
    Object.assign(one, { state: 'hacked', dirty: false, saving: true, fileName: 'hacked', lastSavedAt: 'hacked' })
    one.error.code = 'HACKED'
    one.error.message = 'HACKED'
    out.afterRead = JSON.stringify(p.file.status) === truth
    const emitted = window.statuses.at(-1) // the object the last status event carried
    out.emitted = emitted.state
    emitted.state = 'hacked'
    emitted.error.code = 'HACKED'
    out.afterEvent = JSON.stringify(p.file.status) === truth
    return out
  })
  t.eq([reads.different, reads.equal, reads.plain, reads.keys], [true, true, true, ['dirty', 'error', 'fileName', 'lastSavedAt', 'saving', 'state']], 'file.status: two reads are different plain objects with equal content')
  t.ok(reads.afterRead, 'file.status: mutating an object that was read, its error included, does not affect the engine')
  t.ok(reads.emitted === 'error' && reads.afterEvent, 'status event: mutating the object an event carried, its error included, does not affect the engine')

  await page.evaluate(() => {
    window.fake.fail = null
  })
  const healed = await run(() => advance(page, 3000)) // S8: the first retry
  t.ok(announced(healed, ['linked', false, false, FILE, null]), 'status: error → linked when the retry succeeds', show(healed))

  await page.evaluate(() => {
    window.fake.fail = 'NotAllowedError'
  })
  await edit('edit without permission')
  const refused = await run(() => advance(page, 400))
  t.ok(announced(refused, ['needs-permission', true, false, FILE, 'NotAllowedError']), 'status: linked → needs-permission', show(refused))
  const granted = await run(() => page.evaluate(async () => {
    window.fake.fail = null
    await window.planfile.file.reconnect()
  }))
  t.ok(announced(granted, ['linked', false, false, FILE, null]), 'status: needs-permission → linked after reconnect()', show(granted))

  await page.evaluate(() => {
    window.good = window.fake.text
    window.fake.text = 'no longer a workspace file'
  })
  const broken = await run(() => advance(page, 12000)) // W2: ten seconds of retries
  t.ok(announced(broken, ['conflict', false, false, FILE, 'E_NOT_PLANFILE']), 'status: linked → conflict when the file stays unreadable', show(broken))
  await page.evaluate(() => {
    window.fake.text = window.good
  })
  const mended = await run(() => advance(page, 1000))
  t.ok(announced(mended, ['linked', false, false, FILE, null]), 'status: conflict → linked when the file is readable again (W7)', show(mended))

  const unlinked = await run(() => page.evaluate(() => window.planfile.file.unlink()))
  t.ok(announced(unlinked, ['unlinked', false, false, null, null]), 'status: linked → unlinked', show(unlinked))
  const relinked = await run(() => page.evaluate(() => window.planfile.file.link(window.fake)))
  t.ok(announced(relinked, ['linked', false, false, FILE, null]), 'status: unlinked → linked again', show(relinked))

  await page.evaluate((schema) => {
    const header = '"schema":' + schema + ','
    if (!window.good.includes(header)) throw new Error('no schema in the header')
    window.fake.text = window.good.replace(header, '"schema":' + (schema + 1) + ',')
  }, SCHEMA)
  const newer = await run(() => advance(page, 1000))
  t.ok(announced(newer, ['readonly-newer', false, false, FILE, 'E_NEWER_SCHEMA']), 'status: linked → readonly-newer when the file\'s schema becomes newer (W4)', show(newer))
  t.eq(await heardOf(page, 'reload-required'), [{ reason: 'newer-schema' }], 'W4 reload-required is emitted with it')

  const all = await page.evaluate(() => {
    const keys = JSON.stringify(['dirty', 'error', 'fileName', 'lastSavedAt', 'saving', 'state'])
    const list = window.statuses
    return {
      count: list.length,
      distinct: new Set(list).size === list.length && new Set(list.map((s) => s.error).filter(Boolean)).size === list.filter((s) => s.error).length,
      plain: list.every((s) => Object.getPrototypeOf(s) === Object.prototype && JSON.stringify(Object.keys(s).sort()) === keys),
      truthful: window.statusLog.every((e) => e.json === e.live),
      news: window.statusLog.every((e, i, log) => i === 0 || e.json !== log[i - 1].json),
      states: Array.from(new Set(window.statusLog.map((e) => JSON.parse(e.json).state))).sort(),
    }
  })
  t.eq(all.states, ['conflict', 'error', 'linked', 'needs-permission', 'readonly-newer', 'unlinked'], 'status events were seen for every state that can be provoked on one page')
  t.ok(all.count >= 15 && all.distinct && all.plain, 'every status event carries a fresh plain object { state, dirty, saving, fileName, lastSavedAt, error }', JSON.stringify(all))
  t.ok(all.truthful && all.news, 'every status event carries file.status as it is at that moment, and none repeats the one before', JSON.stringify(all))
  t.eq(page.errors, [], 'status: no console errors')

  // ---- unsupported: a browser without pickers (10.2). Entered at boot, and again after unlink() ----
  const noPickers = () => {
    delete window.showOpenFilePicker
    delete window.showSaveFilePicker
  }
  const bare = await openApp(await fresh(), '/planfile.html', { init: hookInit({}, [noPickers]) })
  const states = await bare.evaluate(async (html) => {
    const p = window.planfile
    await p.file.link(window.__t.fake('planfile.html', html))
    await p.file.unlink()
    return { ready: window.heard.filter((e) => e[0] === 'ready').map((e) => e[1].state), events: window.statusLog.map((e) => JSON.parse(e.json).state), live: p.file.status.state }
  }, html)
  t.eq([states, bare.errors], [{ ready: ['unsupported'], events: ['linked', 'unsupported'], live: 'unsupported' }, []], 'status: without pickers the page is unsupported at ready, linked once it is given a handle, and unsupported again after unlink()')

  // ---- a listener that throws, for every event type ----
  const docId = 'w_throwing00000001'
  const made = fileAhead(25 * HOUR, docId) // clock-skew at boot
  b.server.put('/throw.html', made.text)
  const drafted = dataOf(made.text)
  drafted.records.push({ id: 'c_drafted', type: 'card', list: 'l_ahead', pos: 'a1', title: 'From the draft', c: makeStamp(stampTime(made.hlc) + 1, 0, 'drft') })
  const draft = { at: new Date().toISOString(), baseHash: 'none', text: serializeData({ ...drafted, records: drafted.records.map(canonRecord) }) }
  const plant = (key, value) => localStorage.setItem(key, JSON.stringify(value)) // draft-found at boot
  const noIndexedDB = () => Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined }) // storage-unavailable at boot
  const rough = await openApp(await b.newContext(), '/throw.html', { init: hookInit({ throwing: true }, [plant, 'planfile:draft:' + docId, draft], [noIndexedDB]) })
  const r = await rough.evaluate(async ({ text, html }) => {
    const p = window.planfile
    const out = { boot: window.heard.map((e) => e[0]) }
    const fake = (window.fake = window.__t.fake('throw.html', text))
    await p.file.restoreDraft()
    await p.file.link(fake)
    await window.__t.saved() // change, status
    out.firstSave = [fake.writes, fake.text.includes('From the draft')]
    fake.fail = 'close' // error
    p.store.tx('edit', (tx) => tx.update('c_ahead', { desc: 'while the disk fails' }))
    await window.__t.until(() => p.file.status.state === 'error', 4000, 'state error')
    fake.fail = null
    await p.file.saveNow()
    // conflict (G12): one field edited here, unsaved, and by hand on disk
    p.store.tx('local title', (tx) => tx.update('c_ahead', { title: 'Local title' }))
    fake.text = fake.text.replace('"title":"Written ahead"', '"title":"Hand title"')
    await window.__t.until(() => p.journal.length > 0, 4000, 'the conflict is journalled')
    await window.__t.saved()
    out.journal = p.journal.map((e) => [e.field, e.kept, e.discarded, e.source])
    // app-changed
    fake.text = fake.text.replace('<style id="planfile-css">', '<style id="planfile-css">/* outside */')
    await window.__t.until(() => window.heard.some((e) => e[0] === 'app-changed'), 4000, 'app-changed')
    // reload-required (12.3)
    await p.file.updateApp(html, { force: true })
    // and the engine still works
    const writes = fake.writes
    p.store.tx('last', (tx) => tx.update('ws', { name: 'Still saving' }))
    await window.__t.saved()
    out.lastSave = [fake.writes - writes, window.__t.dataOf(fake.text).records.find((x) => x.id === 'ws').name, p.file.status]
    out.heard = Array.from(new Set(window.heard.map((e) => e[0])))
    out.reload = window.heard.filter((e) => e[0] === 'reload-required').map((e) => e[1])
    out.warned = window.warned.slice()
    out.unhandled = window.unhandled.slice()

    // on() returns an unsubscribe function that works
    const count = { a: 0, b: 0 }
    const offA = p.on('change', () => count.a++)
    const offB = p.on('change', () => count.b++)
    const bump = (n) => p.store.tx('bump', (tx) => tx.update('ws', { name: 'Bump ' + n }))
    bump(1)
    const returned = offA()
    bump(2)
    offA() // a second call changes nothing
    bump(3)
    offB()
    bump(4)
    out.off = { types: [typeof offA, typeof offB], returned: returned === undefined, counts: [count.a, count.b] }
    await window.__t.saved()
    return out
  }, { text: made.text, html })
  const expected = EVENTS.slice().sort()
  const warnedFor = EVENTS.filter((name) => r.warned.some((line) => line.includes('a listener for "' + name + '" threw'))).sort()
  t.eq(r.boot.slice().sort(), ['clock-skew', 'draft-found', 'ready', 'storage-unavailable'], '(the page boots with a draft, a skewed stamp and no IndexedDB: four events before anything is done)')
  t.eq(r.heard.slice().sort(), expected, 'every event type of section 15 was emitted, and reached the listener registered after the one that throws')
  t.eq(warnedFor, expected, 'a listener that throws is reported with a console warning, for every event type')
  t.eq([r.firstSave, r.journal, r.reload], [[1, true], [['title', 'Hand title', 'Local title', 'disk']], [{ reason: 'app-updated' }]], 'with throwing listeners the engine still restores the draft, saves, journals the conflict and replaces the app')
  t.eq([r.lastSave[0], r.lastSave[1], settled(r.lastSave[2])], [1, 'Still saving', CLEAN], 'a throwing listener for each event type does not break the engine: a later save still works')
  t.eq([rough.errors, r.unhandled], [[], []], 'throwing listeners cause no console errors and no unhandled rejections')
  t.eq(r.off, { types: ['function', 'function'], returned: true, counts: [1, 3] }, 'on() returns an unsubscribe function: it stops that listener only, and calling it again changes nothing')
} catch (err) {
  t.ok(false, 'the third watch-rules test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
