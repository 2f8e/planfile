// M6: watching the linked file, one group of assertions per rule (spec 10.5 and section 19).
//   W1   polling: getFile() every 1,000 ms while linked and visible, none while hidden or unlinked, a check at
//        once when the page becomes visible and on every window focus, and all of it on the queue of S1.
//   W3   an outside write that leaves the content alone (app code, layout, bookkeeping): no change event, no
//        save, the disk text is the new base, and `app-changed` only when the app code changed.
//   W5   an outside stamped change arrives as ONE change event with origin `external`, repairNumbers() runs,
//        and the app saves only when its content then differs from the file.
//   §19  "Unseen changes": a same-size edit under an unchanged lastModified is not noticed. What that costs.
// The clock (R2 to R4), K5 and K6 are in m6-watch-rules-2.test.mjs; the status and the events in m6-watch-rules-3.test.mjs.
//
// W1 runs on Playwright's clock. Two things about it (playwright-core 1.66) shape this file:
//   - one big runFor() does not drive the polling: a poll waits for a Web Lock, which is real asynchronous work,
//     and runFor() only yields one task per timer. Time is therefore advanced in 100 ms steps, each followed by
//     a wait until no lock request is in flight.
//   - the clock is installed before openApp's helpers, so __t.sleep, __t.until and __t.saved run on the
//     controlled clock too and stand still while it is paused. Waits on that page are made from Node.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { makeStamp, stampTime } from '../../src/core/clock.js'
import { extractDataText, extractParts, parseDataText, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'

const t = suite('m6-watch-rules')
const html = distText()
const BUILD = extractParts(html).build
const FILE = 'planfile.html'
const STEP = 100

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const dataOf = (text) => parseDataText(extractDataText(text))
/** The file text with its data block body and its title blanked: the app code, which a save must leave alone. */
const shellOf = (text) => spliceFile(text, '', 'x')
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error('the text to replace is not there: ' + from)
  return text.replace(from, to)
}

// Runs in the page before any page script.
function pageTools() {
  // Web Lock requests in flight. The engine wraps every task that touches the file in one (W6), so zero means
  // its queue has finished what it was doing.
  window.__busy = 0
  const locks = navigator.locks
  const request = locks.request.bind(locks)
  const settled = () => {
    window.__busy--
  }
  locks.request = (...args) => {
    window.__busy++
    const held = request(...args)
    held.then(settled, settled)
    return held
  }

  // W1: what the page says about its visibility is the test's to decide.
  window.__visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__visibility })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__visibility !== 'visible' })
  window.__show = (state) => {
    window.__visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  }

  /**
   * A fake handle with a probe on it:
   *   probe.log    'getFile>' 'getFile<' 'write>' 'write<': every disk operation entering and leaving
   *   probe.at     the page time of every getFile()
   *   probe.texts  how often a file's text() was read
   *   probe.gate   a promise that close() waits for: a write held in flight
   *   probe.pin    a lastModified to report whatever the content does (a file system with coarse timestamps);
   *                the app's own next write lifts it
   */
  window.__watched = (name, text) => {
    const fake = window.__t.fake(name, text)
    const probe = { log: [], at: [], texts: 0, gate: null, open: null, pin: null }
    const getFile = fake.getFile.bind(fake)
    fake.getFile = async () => {
      probe.log.push('getFile>')
      probe.at.push(Date.now())
      try {
        const file = await getFile()
        const read = file.text
        return {
          name: file.name,
          size: file.size,
          lastModified: probe.pin === null ? file.lastModified : probe.pin,
          text: () => {
            probe.texts++
            return read()
          },
        }
      } finally {
        probe.log.push('getFile<')
      }
    }
    const createWritable = fake.createWritable.bind(fake)
    fake.createWritable = async (options) => {
      probe.log.push('write>')
      let open = true
      const leave = () => {
        if (open) probe.log.push('write<')
        open = false
      }
      let writable
      try {
        writable = await createWritable(options)
      } catch (err) {
        leave()
        throw err
      }
      return {
        write: (data) => writable.write(data),
        close: async () => {
          try {
            if (probe.gate) await probe.gate
            await writable.close()
            probe.pin = null
          } finally {
            leave()
          }
        },
        abort: async () => {
          try {
            await writable.abort()
          } finally {
            leave()
          }
        },
      }
    }
    fake.probe = probe
    return fake
  }

  /**
   * Real-time pages only. The engine looks at the file now (W1: a window focus is a check), gets `ms` to act on
   * what it found, and has finished when this resolves.
   */
  window.__noticed = async (ms = 600) => {
    const before = window.fake.calls.getFile
    window.dispatchEvent(new Event('focus'))
    await window.__t.until(() => window.fake.calls.getFile > before, 3000, 'the engine looks at the file')
    await window.__t.sleep(ms)
    await window.__t.until(() => window.__busy === 0 && !window.planfile.file.status.saving, 3000, 'the engine is done with the file')
  }
}
const INIT = '(' + pageTools.toString() + ')()'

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
/** The engine's queue has gone quiet. */
const quiet = (page) => until(page, () => window.__busy === 0, null, 'the queue goes quiet')

/** Let `ms` of the page's controlled time pass in small steps (see the note at the top). */
async function advance(page, ms, { settle = true } = {}) {
  for (let left = ms; left > 0; left -= STEP) {
    await page.clock.runFor(Math.min(STEP, left))
    if (settle) await quiet(page)
  }
}

// In the page: the engine and the fake handle, as plain values.
const look = () => {
  const p = window.planfile
  const fake = window.fake
  return {
    now: Date.now(),
    status: p.file.status,
    calls: fake.calls.getFile,
    opens: fake.calls.createWritable,
    texts: fake.probe.texts,
    writes: fake.writes,
    at: fake.probe.at.slice(),
    log: fake.probe.log.slice(),
    text: fake.text,
    heard: (window.heard || []).slice(),
    memory: p.core.serializeData(p.store.data()),
    cards: p.store.list('card').map((c) => ({ id: c.id, title: c.title, num: c.num, due: c.due || null })),
    cardSeq: p.store.get('ws').cardSeq,
    journal: p.journal.length,
    client: p.store.data().savedBy,
  }
}
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
const CLEAN = ['linked', false, false, null]

/** Every disk operation left before the next one entered. */
function strictlyPaired(log) {
  if (log.length % 2 !== 0) return false
  for (let i = 0; i < log.length; i += 2) {
    if (!log[i].endsWith('>') || log[i + 1] !== log[i].slice(0, -1) + '<') return false
  }
  return true
}

/**
 * `text` as another Planfile writer would leave it: `change(data, stamp)` edits the parsed data with a stamp newer
 * than everything in the file, and the header is the other writer's (G9: a different header means a plain merge).
 */
function rewritten(text, client, change) {
  const data = dataOf(text)
  const stamp = makeStamp(stampTime(data.hlc) + 1000, 0, client)
  change(data, stamp)
  const out = { ...data, rev: data.rev + 1, savedAt: new Date(stampTime(stamp)).toISOString(), savedBy: client, hlc: stamp, records: data.records.map(canonRecord) }
  return spliceFile(text, serializeData(out), titleOf(out))
}
/** A card added by that other writer. `num` is the number its copy of the workspace would hand out next. */
const addCard = (id, title) => (data, stamp) => {
  const ws = data.records.find((r) => r.id === 'ws')
  const list = data.records.find((r) => r.type === 'list')
  ws.cardSeq += 1
  ws.fu = { ...ws.fu, cardSeq: stamp }
  data.records.push({ id, type: 'card', list: list.id, num: ws.cardSeq, pos: 'a9', title, c: stamp })
}

const b = await launch()

/** A new context that boots the pristine built file. */
const fresh = () => {
  b.server.put('/planfile.html', html)
  return b.newContext()
}

/** A page linked to a watched fake handle that holds a small saved workspace. Change events are in window.heard. */
async function linkedPage(ctx, name) {
  const page = await openApp(ctx, '/planfile.html', { init: INIT })
  await page.evaluate(async ({ html, name, file }) => {
    const p = window.planfile
    window.heard = []
    p.on('change', (e) => window.heard.push(['change', e.origin]))
    p.on('app-changed', (e) => window.heard.push(['app-changed', e && e.build]))
    p.on('conflict', (e) => window.heard.push(['conflict', e.field]))
    p.on('error', (e) => window.heard.push(['error', e.code]))
    window.fake = window.__watched(file, html)
    await p.file.link(window.fake)
    window.ids = p.store.tx('setup', (tx) => {
      tx.update('ws', { name })
      const board = tx.create('board', { name: 'Board' })
      const list = tx.create('list', { board, name: 'List' })
      const one = tx.create('card', { list, title: 'Card aaaa' })
      const two = tx.create('card', { list, title: 'Second card' })
      return { board, list, one, two }
    })
    await window.__t.saved()
    window.heard.length = 0
  }, { html, name, file: FILE })
  return page
}

try {
  // =====================================================================================================
  // W1: polling
  // =====================================================================================================
  {
    const ctx = await fresh()
    await ctx.clock.install({ time: Date.now() })
    const page = await openApp(ctx, '/planfile.html', { init: INIT })
    await page.evaluate(async ({ html, file }) => {
      window.fake = window.__watched(file, html)
      await window.planfile.file.link(window.fake)
    }, { html, file: FILE })
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 3000) // a jump ahead: pauseAt() cannot go back
    await quiet(page)
    const stopped = await page.evaluate(look)
    await pause(300)
    const still = await page.evaluate(look)
    t.eq([still.now - stopped.now, still.calls - stopped.calls], [0, 0], 'clock control: with the page clock paused no time passes for the app and nothing polls')

    // ---- linked and visible: once every 1,000 ms ----
    await advance(page, 10000)
    const polled = await page.evaluate(look)
    const polls = polled.calls - still.calls
    const times = polled.at.slice(still.at.length)
    const gaps = times.slice(1).map((at, i) => at - times[i])
    t.ok(polls >= 9 && polls <= 11, 'W1 linked and visible: getFile() once every 1,000 ms (9 to 11 calls in 10 s)', polls + ' calls')
    t.ok(gaps.length >= 8 && gaps.every((gap) => gap >= 1000 && gap <= 1000 + STEP), 'W1 consecutive polls are 1,000 ms apart, never closer', JSON.stringify(gaps))
    t.eq(polled.texts - still.texts, 0, 'W1 a poll that finds lastModified and size unchanged never reads the text')
    t.eq([polled.writes, polled.opens, settled(polled.status)], [0, 0, CLEAN], 'S7 ten seconds of polling an untouched file write nothing')

    // ---- hidden: polling stops ----
    await page.evaluate(() => window.__show('hidden'))
    await advance(page, 5000)
    const hidden = await page.evaluate(look)
    t.eq(hidden.calls - polled.calls, 0, 'W1 hidden page: zero getFile() calls in 5 s')

    // ---- visible again, and every window focus: a check at once ----
    // The clock stays paused while the check is awaited, so no timer can be what makes it happen.
    const checkAfter = async (what) => {
      const before = await page.evaluate((what) => {
        const seen = { now: Date.now(), calls: window.fake.calls.getFile }
        if (what === 'visible') window.__show('visible')
        else window.dispatchEvent(new Event('focus'))
        return seen
      }, what)
      const started = Date.now()
      await until(page, (calls) => window.fake.calls.getFile > calls, before.calls, 'a check after ' + what, 2000)
      const real = Date.now() - started
      await quiet(page)
      const after = await page.evaluate(look)
      return { extra: after.calls - before.calls, pageMs: after.now - before.now, real }
    }
    const shown = await checkAfter('visible')
    t.eq([shown.extra, shown.pageMs], [1, 0], 'W1 visible again: one check at once, in 0 ms of page time (no timer involved)')
    const focused = [await checkAfter('focus'), await checkAfter('focus'), await checkAfter('focus')]
    t.eq(focused.map((f) => [f.extra, f.pageMs]), [[1, 0], [1, 0], [1, 0]], 'W1 every window focus is one check at once, in 0 ms of page time')
    const slowest = Math.max(shown.real, ...focused.map((f) => f.real))
    t.ok(slowest <= 1000, 'W1 those checks came promptly in real time as well', 'slowest: ' + slowest + ' ms')
    const resumed = await page.evaluate(look)
    await advance(page, 3000)
    const going = await page.evaluate(look)
    t.ok(going.calls - resumed.calls >= 2 && going.calls - resumed.calls <= 4, 'W1 polling goes on once the page is visible again', (going.calls - resumed.calls) + ' calls in 3 s')
    t.eq(going.texts - still.texts, 0, 'W1 none of those checks read the text: the stamp never changed')

    // ---- S1: polls go through the same queue as saves ----
    // A write is held open at close(). Until it is let go nothing else may touch the file.
    await page.evaluate(() => {
      const probe = window.fake.probe
      probe.gate = new Promise((resolve) => {
        probe.open = resolve
      })
      probe.log.length = 0
      window.planfile.store.tx('edit', (tx) => tx.update('ws', { name: 'W1 queue' }))
    })
    await advance(page, 400, { settle: false }) // S6: the save starts
    await until(page, () => window.fake.probe.log.at(-1) === 'write>' && window.planfile.file.status.saving === true, null, 'the write is in flight')
    const flying = await page.evaluate(look)
    await page.evaluate(() => {
      for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('focus'))
      window.__show('visible')
    })
    await advance(page, 3000, { settle: false }) // three poll timers' worth
    await pause(150)
    const held = await page.evaluate(look)
    t.eq([held.calls - flying.calls, held.log.at(-1), held.status.saving], [0, 'write>', true], 'S1 while a write is in flight no poll reads the file: three focus events, a visibility change and 3 s of timers all wait')
    await page.evaluate(() => {
      window.fake.probe.open()
      window.fake.probe.gate = null
    })
    await quiet(page)
    const landed = await page.evaluate(look)
    t.ok(strictlyPaired(landed.log) && landed.log.includes('write<'), 'S1 every disk operation leaves before the next one enters: polls and the save never overlap', JSON.stringify(landed.log))
    t.eq(landed.log.slice(landed.log.indexOf('write<') + 1), ['getFile>', 'getFile<', 'getFile>', 'getFile<'], 'S1, S5 after the write: its read-back, then the one poll that had been waiting in the queue')
    t.eq([landed.writes, settled(landed.status), dataOf(landed.text).records.find((r) => r.id === 'ws').name], [1, CLEAN, 'W1 queue'], 'the held write landed: one write, linked and clean')

    // ---- after its own write the engine compares the text for two polls (docs/INTERNALS.md), then not again ----
    await advance(page, 5000)
    const verified = await page.evaluate(look)
    t.eq(verified.texts - held.texts, 3, 'S5 as built: the write is read back and the next two polls compare the text although the stamp is unchanged')
    await advance(page, 5000)
    const calm = await page.evaluate(look)
    t.eq([calm.texts - verified.texts, calm.calls - verified.calls >= 4, calm.writes], [0, true, 1], 'W1 after those two, a poll that finds the stamp unchanged does not read the text')

    // ---- unlinked: no polling ----
    await page.evaluate(() => window.planfile.file.unlink())
    const cut = await page.evaluate(look)
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      window.__show('hidden')
      window.__show('visible')
    })
    await advance(page, 5000)
    const loose = await page.evaluate(look)
    t.eq([loose.status.state, loose.calls - cut.calls], ['unlinked', 0], 'W1 unlinked: no polling, zero getFile() calls in 5 s, focus and visibility events included')
    await page.evaluate(() => window.planfile.file.link(window.fake))
    const again = await page.evaluate(look)
    await advance(page, 3000)
    const back = await page.evaluate(look)
    t.ok(back.status.state === 'linked' && back.calls - again.calls >= 2, 'W1 linking again starts the polling again', (back.calls - again.calls) + ' calls in 3 s')
    t.eq(page.errors, [], 'W1 no console errors')
  }

  // =====================================================================================================
  // W3: the same content
  // =====================================================================================================
  {
    const page = await linkedPage(await fresh(), 'W3')
    const outside = async (text) => {
      await page.evaluate(async (text) => {
        window.heard.length = 0
        window.fake.text = text
        await window.__noticed()
      }, text)
      return page.evaluate(look)
    }
    const localSave = async (title) => {
      await page.evaluate(async (title) => {
        window.heard.length = 0
        window.planfile.store.tx('retitle', (tx) => tx.update(window.ids.one, { title }))
        await window.__t.saved()
      }, title)
      return page.evaluate(look)
    }
    const start = await page.evaluate(look)

    // ---- (a) the app code: a harmless character inside the CSS block ----
    const cssText = swap(start.text, '<style id="planfile-css">', '<style id="planfile-css">/* outside */')
    const a = await outside(cssText)
    t.eq(a.heard, [['app-changed', BUILD]], 'W3 (a) app code changed: no change event; app-changed is emitted, once, with the build')
    t.ok(a.writes === start.writes && a.opens === start.opens && a.text === cssText, 'W3 (a) no save by the app: the file is what the outside writer left, byte for byte')
    t.eq([settled(a.status), a.memory === start.memory], [CLEAN, true], 'W3 (a) linked and clean; memory untouched')
    const a2 = await localSave('Card a2')
    t.ok(a2.writes === a.writes + 1 && a2.text.includes('<style id="planfile-css">/* outside */') && shellOf(a2.text) === shellOf(cssText), 'W3 (a) the disk text became the base: the next local save splices into the NEW text and the altered CSS survives')
    t.eq([a2.heard, extractDataText(a2.text) === a2.memory, dataOf(a2.text).rev], [[['change', 'local']], true, dataOf(start.text).rev + 1], 'W3 (a) that save is one ordinary write: no external change, no second app-changed, rev + 1')

    // ---- (b) the layout of the data block: pretty-printed, same content ----
    const pretty = spliceFile(a2.text, JSON.stringify(JSON.parse(extractDataText(a2.text)), null, 2), 'W3')
    t.ok(pretty !== a2.text && shellOf(pretty) === shellOf(a2.text), '(the pretty-printed file differs from the saved one inside the data block only)')
    const bb = await outside(pretty)
    t.eq(bb.heard, [], 'W3 (b) layout changed: no change event and no app-changed')
    t.ok(bb.writes === a2.writes && bb.opens === a2.opens && bb.text === pretty, 'W3 (b) no save by the app: the pretty-printed file stays as it is')
    t.eq([settled(bb.status), bb.memory === a2.memory], [CLEAN, true], 'W3 (b) linked and clean; memory untouched')
    const b2 = await localSave('Card b2')
    t.ok(b2.writes === bb.writes + 1 && shellOf(b2.text) === shellOf(pretty) && extractDataText(b2.text) === b2.memory, 'W3 (b) the next local save is one write into that text; the data block is in the canonical layout again (F8)')
    t.eq([b2.heard, dataOf(b2.text).rev], [[['change', 'local']], dataOf(a2.text).rev + 1], 'W3 (b) no external change at the save; rev + 1')

    // ---- (c) only the bookkeeping: rev and savedAt ----
    const was = dataOf(b2.text)
    const stamped = swap(swap(b2.text, '"rev":' + was.rev + ',', '"rev":' + (was.rev + 40) + ','), '"savedAt":"' + was.savedAt + '"', '"savedAt":"2031-01-01T00:00:00.000Z"')
    const c = await outside(stamped)
    t.eq(c.heard, [], 'W3 (c) bookkeeping changed (rev, savedAt): no change event and no app-changed')
    t.ok(c.writes === b2.writes && c.opens === b2.opens && c.text === stamped, 'W3 (c) no save by the app: the file keeps the outside header')
    t.eq([settled(c.status), c.memory === b2.memory], [CLEAN, true], 'W3 (c) linked and clean; memory untouched (F13: bookkeeping is not content)')
    const c2 = await localSave('Card c2')
    const now = dataOf(c2.text)
    t.eq([c2.writes, now.rev, now.savedBy === c2.client, now.savedAt !== '2031-01-01T00:00:00.000Z'], [c.writes + 1, was.rev + 41, true, true], 'W3 (c) the disk header became the base: the next local save is rev (outside rev) + 1 (F13)')
    t.eq([c2.heard, c2.cards.map((card) => card.title)], [[['change', 'local']], ['Card c2', 'Second card']], 'W3 through all three cases only the local edits changed the data')

    // ---- (c) again, with hlc: an outside writer whose clock has seen a stamp one hour ahead ----
    const raised = makeStamp(stampTime(now.hlc) + 3600000, 0, 'othr')
    const hlcText = swap(c2.text, '"hlc":"' + now.hlc + '"', '"hlc":"' + raised + '"')
    const d = await outside(hlcText)
    t.eq([d.heard, d.writes - c2.writes, d.text === hlcText, settled(d.status)], [[], 0, true, CLEAN], 'W3 (c) hlc raised: no change event, no save, linked and clean')
    const d2 = await localSave('Card d2')
    const after = dataOf(d2.text)
    const edit = after.records.find((r) => r.id === d2.cards[0].id).fu.title
    t.ok(after.hlc >= raised, 'F13 hlc is the highest stamp the file has seen: the next save does not write a lower one than the file had', after.hlc + ' after ' + raised)
    t.ok(edit > raised, 'R2 the new base\'s hlc was observed: the next local stamp is greater than it', edit + ' against ' + raised)

    // ---- and an hlc more than a day ahead: accepted as bookkeeping, and reported (R4) ----
    await page.evaluate(() => {
      window.skews = []
      window.planfile.on('clock-skew', (e) => window.skews.push(e))
    })
    const far = makeStamp(Date.now() + 25 * 3600000, 0, 'othr')
    const farText = swap(d2.text, '"hlc":"' + after.hlc + '"', '"hlc":"' + far + '"')
    const e = await outside(farText)
    const skews = await page.evaluate(() => window.skews)
    t.eq([e.heard, e.writes - d2.writes, e.text === farText, settled(e.status)], [[], 0, true, CLEAN], 'W3 (c) hlc 25 hours ahead: no change event, no save, linked and clean')
    t.ok(skews.length === 1 && stampTime(skews[0].stamp) === stampTime(far), 'R4 an hlc more than 24 hours ahead that arrives as bookkeeping is reported through one clock-skew event', JSON.stringify(skews))
    t.eq(page.errors, [], 'W3 no console errors')

    // ---- (a) once more with a real origin-private file ----
    const real = await openApp(await fresh(), '/planfile.html')
    const seen = await real.evaluate(async ({ html, file }) => {
      const p = window.planfile
      const heard = []
      p.on('change', (e) => heard.push(['change', e.origin]))
      p.on('app-changed', (e) => heard.push(['app-changed', e && e.build]))
      await window.__t.seed(file, html)
      await window.__t.link(file)
      p.store.tx('setup', (tx) => tx.update('ws', { name: 'W3 real' }))
      await window.__t.saved()
      heard.length = 0
      const saved = await window.__t.read(file)
      const cssText = saved.replace('<style id="planfile-css">', '<style id="planfile-css">/* outside */')
      await window.__t.write(file, cssText)
      const written = await window.__t.stat(file)
      await window.__t.until(() => heard.length > 0, 4000, 'app-changed')
      await window.__t.sleep(1500) // a poll and any save it might have wanted
      const later = await window.__t.stat(file)
      const untouched = later.lastModified === written.lastModified && (await window.__t.read(file)) === cssText
      const first = heard.slice()
      p.store.tx('edit', (tx) => tx.update('ws', { name: 'W3 real, edited' }))
      await window.__t.saved()
      const text = await window.__t.read(file)
      return { first, untouched, heard, kept: text.includes('<style id="planfile-css">/* outside */'), name: window.__t.dataOf(text).records[0].name, status: p.file.status }
    }, { html, file: FILE })
    t.eq([seen.first, seen.untouched], [[['app-changed', BUILD]], true], 'W3 (a) real file: app-changed, no change event, and the file is not written (lastModified and text as the outside writer left them)')
    t.eq([seen.kept, seen.name, settled(seen.status), seen.heard], [true, 'W3 real, edited', CLEAN, [['app-changed', BUILD], ['change', 'local']]], 'W3 (a) real file: the next local save keeps the altered CSS')
    t.eq(real.errors, [], 'W3 real file: no console errors')
  }

  // =====================================================================================================
  // W5: an outside stamped change
  // =====================================================================================================
  {
    const page = await linkedPage(await fresh(), 'W5')
    const start = await page.evaluate(look)

    // ---- case 1: the tab has nothing unsaved ----
    const first = rewritten(start.text, 'zzzz', addCard('c_outside000000001', 'From outside'))
    await page.evaluate(async (text) => {
      window.fake.text = text
      await window.__t.until(() => window.planfile.store.list('card').length === 3, 4000, 'the outside card arrives')
      await window.__noticed()
    }, first)
    const one = await page.evaluate(look)
    t.eq(one.heard, [['change', 'external']], 'W5 an outside stamped change arrives as ONE change event, origin external')
    t.eq(one.cards.map((card) => [card.title, card.num]), [['Card aaaa', 1], ['Second card', 2], ['From outside', 3]], 'W5 the store holds the outside card')
    t.ok(one.writes === start.writes && one.opens === start.opens && one.text === first, 'W5 case 1, nothing unsaved: zero writes after the merge; the file is the outside writer\'s, byte for byte')
    t.eq([settled(one.status), one.cardSeq, one.journal], [CLEAN, 3, 0], 'W5 case 1: linked and clean, the disk data is the base, nothing in the journal')

    // ---- case 2: the tab has unsaved work, and the outside copy handed out the same card number ----
    const second = rewritten(one.text, 'yyyy', addCard('c_outside000000002', 'From outside too'))
    const duplicate = await page.evaluate(async (text) => {
      const p = window.planfile
      window.heard.length = 0
      const local = p.store.tx('local card', (tx) => tx.create('card', { list: window.ids.list, title: 'Local, unsaved' }))
      const num = p.store.get(local).num
      window.fake.text = text // before the save timer of S6 fires: the local card is still unsaved
      await window.__t.until(() => p.store.list('card').length === 5, 4000, 'both new cards are in the store')
      await window.__t.saved()
      await window.__noticed()
      return { local: num, outside: window.__t.dataOf(text).records.find((r) => r.id === 'c_outside000000002').num }
    }, second)
    const two = await page.evaluate(look)
    const nums = two.cards.map((card) => card.num).sort((x, y) => x - y)
    t.eq([duplicate.local, duplicate.outside], [4, 4], '(the local unsaved card and the outside card were both given number 4)')
    t.eq(two.heard, [['change', 'local'], ['change', 'external'], ['change', 'maintenance']], 'W5 case 2: the outside change is again ONE external change event; repairNumbers() follows as its own maintenance change')
    t.eq([nums, two.cardSeq], [[1, 2, 3, 4, 5], 5], 'R14 repairNumbers() ran after the merge: the card numbers are unique and cardSeq covers them')
    t.eq(two.cards.map((card) => card.title).sort(), ['Card aaaa', 'From outside', 'From outside too', 'Local, unsaved', 'Second card'], 'W5 case 2: no card lost on either side')
    t.eq([two.writes - one.writes, two.opens - one.opens], [1, 1], 'W5 case 2, unsaved work: exactly one write after the merge')
    const disk = dataOf(two.text)
    t.eq([extractDataText(two.text) === two.memory, disk.rev, disk.savedBy === two.client, settled(two.status)], [true, dataOf(second).rev + 1, true, CLEAN], 'W5 case 2: the file holds the merged result, saved by this tab as rev (outside rev) + 1')
    t.eq(page.errors, [], 'W5 no console errors')

    // ---- the outside writer is a second page on the same real file ----
    const ctx = await fresh()
    const tabA = await openApp(ctx, '/planfile.html')
    await tabA.evaluate(async ({ html, file }) => {
      const p = window.planfile
      await window.__t.seed(file, html)
      await window.__t.link(file)
      p.store.tx('setup', (tx) => {
        const board = tx.create('board', { name: 'Board' })
        const list = tx.create('list', { board, name: 'List' })
        tx.create('card', { list, title: 'First' })
      })
      await window.__t.saved()
      window.heard = []
      p.on('change', (e) => window.heard.push(e.origin))
    }, { html, file: FILE })
    await publish(tabA, b.server)
    const tabB = await openApp(ctx, '/planfile.html')
    const revB = await tabB.evaluate(async (file) => {
      const p = window.planfile
      await window.__t.link(file)
      window.heard = []
      p.on('change', (e) => window.heard.push(e.origin))
      p.store.tx('add', (tx) => tx.create('card', { list: p.store.list('list')[0].id, title: 'From the second page' }))
      await window.__t.saved()
      return window.__t.dataOf(await window.__t.read(file)).rev
    }, FILE)
    const inA = await tabA.evaluate(async (file) => {
      const p = window.planfile
      await window.__t.until(() => p.store.list('card').length === 2, 4000, 'the second page\'s card arrives')
      await window.__t.sleep(1500) // a poll and any save it might have wanted
      return { heard: window.heard.slice(), rev: window.__t.dataOf(await window.__t.read(file)).rev, status: p.file.status }
    }, FILE)
    t.eq([inA.heard, inA.rev, settled(inA.status)], [['external'], revB, CLEAN], 'W5 second page, nothing unsaved here: one external change event, and this page does not write (rev stays the other page\'s)')

    // both pages add a card in the same moment: each hands out number 3
    const state = (page) => page.evaluate(() => {
      const p = window.planfile
      const s = p.file.status
      return { key: p.store.contentKey(), clean: s.state === 'linked' && !s.dirty && !s.saving, cards: p.store.list('card').map((c) => [c.title, c.num]), heard: window.heard.slice() }
    })
    const add = (page, title) => page.evaluate((title) => {
      const p = window.planfile
      window.heard.length = 0
      return p.store.get(p.store.tx('add', (tx) => tx.create('card', { list: p.store.list('list')[0].id, title }))).num
    }, title)
    const handed = await Promise.all([add(tabA, 'A in the same moment'), add(tabB, 'B in the same moment')])
    let both = []
    const deadline = Date.now() + 8000
    for (;;) {
      both = await Promise.all([state(tabA), state(tabB)])
      if (both[0].clean && both[1].clean && both[0].key === both[1].key && both[0].cards.length === 4) break
      if (Date.now() > deadline) break
      await pause(100)
    }
    const numbers = both[0].cards.map((card) => card[1]).sort((x, y) => x - y)
    t.eq(handed, [3, 3], '(both pages handed out card number 3)')
    t.eq([both[0].clean && both[1].clean, both[0].key === both[1].key, numbers], [true, true, [1, 2, 3, 4]], 'W5, R14 two pages on one file: both converge on the same content and the card numbers are unique')
    t.eq(both.map((tab) => tab.heard.filter((origin) => origin === 'external').length >= 1), [true, true], 'W5 each page took the other\'s card in as an external change')
    const final = dataOf(await tabA.evaluate((file) => window.__t.read(file), FILE))
    t.eq(final.records.filter((r) => r.type === 'card').map((r) => r.num).sort((x, y) => x - y), [1, 2, 3, 4], 'W5 the file holds all four cards with unique numbers')
    t.eq([tabA.errors, tabB.errors], [[], []], 'W5 two pages: no console errors')
  }

  // =====================================================================================================
  // Section 19, "Unseen changes"
  // =====================================================================================================
  {
    const page = await linkedPage(await fresh(), 'Unseen')
    // Well after the save: the two polls that compare the text after the app's own write have gone by.
    const idlePolls = () => page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await window.__noticed(0)
    })
    await idlePolls()
    const start = await page.evaluate(look)

    // ---- a same-size edit while the file system reports the same lastModified ----
    const unseenText = swap(start.text, 'Card aaaa', 'Card bbbb')
    t.ok(Buffer.byteLength(unseenText) === Buffer.byteLength(start.text) && unseenText !== start.text, '(the outside edit keeps the file size)')
    await page.evaluate(async (text) => {
      window.fake.probe.pin = window.fake.lastModified
      window.fake.text = text
      for (let i = 0; i < 3; i++) await window.__noticed(0)
      await window.__t.sleep(1200) // and a timer poll
    }, unseenText)
    const unseen = await page.evaluate(look)
    t.ok(unseen.calls - start.calls >= 4 && unseen.texts === start.texts, '§19 the polls went on and compared lastModified and size only', (unseen.calls - start.calls) + ' polls, ' + (unseen.texts - start.texts) + ' text reads')
    t.eq([unseen.cards[0].title, unseen.heard, unseen.writes - start.writes, unseen.text === unseenText, settled(unseen.status)], ['Card aaaa', [], 0, true, CLEAN], '§19 a same-size outside edit under an unchanged lastModified is NOT seen: the store, the file and the status stay as they were')

    // ---- the next real change brings it along ----
    const bothText = swap(unseenText, '"title":"Second card"', '"title":"Second card","due":"2027-03-01"')
    await page.evaluate(async (text) => {
      window.fake.probe.pin = null
      window.fake.text = text
      await window.__t.until(() => window.planfile.store.list('card')[1].due === '2027-03-01', 4000, 'the next outside change is seen')
      await window.__t.saved()
    }, bothText)
    const late = await page.evaluate(look)
    t.eq([late.cards.map((card) => [card.title, card.due]), late.heard], [[['Card bbbb', null], ['Second card', '2027-03-01']], [['change', 'external']]], '§19 the next real change is seen and brings the earlier edit with it: it was late, not lost')
    t.eq([late.writes - unseen.writes, settled(late.status), extractDataText(late.text) === late.memory], [1, CLEAN, true], '§19 the two hand edits are adopted and saved with one write')

    // ---- the documented risk: the app saves before any real change shows the edit ----
    await idlePolls()
    const before = await page.evaluate(look)
    const lostText = swap(before.text, 'Card bbbb', 'Card cccc')
    await page.evaluate(async (text) => {
      const p = window.planfile
      window.heard.length = 0
      window.fake.probe.pin = window.fake.lastModified
      window.fake.text = text
      await window.__noticed(0) // a poll: nothing seen
      p.store.tx('local edit', (tx) => tx.update(window.ids.two, { desc: 'a local edit' }))
      await window.__t.saved()
      await window.__noticed(0)
    }, lostText)
    const after = await page.evaluate(look)
    const onDisk = after.cards.map((card) => dataOf(after.text).records.find((r) => r.id === card.id)) // in the store's order
    t.eq([after.writes - before.writes, after.heard, after.journal - before.journal], [1, [['change', 'local']], 0], '§19 the app\'s next save passes the S2 check (the stamp is equal) and writes: no merge, no external change, nothing in the conflict journal')
    t.eq([onDisk.map((r) => r.title), after.cards[0].title, after.text.includes('Card cccc')], [['Card bbbb', 'Second card'], 'Card bbbb', false], '§19 the documented risk, exactly: that save OVERWRITES the unseen outside edit, which is gone from the file and never reached the store')
    t.eq([extractDataText(after.text) === after.memory, onDisk.map((r) => [r.desc || null, r.due || null]), settled(after.status)], [true, [[null, null], ['a local edit', '2027-03-01']], CLEAN], '§19 nothing the app held is lost: the file is exactly the data in memory, earlier edits included')

    // ---- as built: right after the app's own save the text is compared, so the window is closed for two polls ----
    const caught = await page.evaluate(async () => {
      const p = window.planfile
      p.store.tx('another local edit', (tx) => tx.update(window.ids.two, { desc: 'another local edit' }))
      await window.__t.saved()
      window.heard.length = 0
      window.fake.probe.pin = window.fake.lastModified
      window.fake.text = window.fake.text.replace('Card bbbb', 'Card dddd')
      await window.__noticed(0)
      await window.__t.until(() => p.store.list('card')[0].title === 'Card dddd', 3000, 'the same-stamp edit is seen right after a save').catch(() => null)
      await window.__t.saved()
      return { title: p.store.list('card')[0].title, heard: window.heard.slice() }
    })
    t.eq([caught.title, caught.heard], ['Card dddd', [['change', 'external']]], '§19 as built (S5 read-back): within the two polls after the app\'s own save even a same-stamp, same-size edit is seen')
    t.eq(page.errors, [], '§19 no console errors')
  }
} catch (err) {
  t.ok(false, 'the watch-rules test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
