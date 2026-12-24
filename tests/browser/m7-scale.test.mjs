// M7, browser test 22 (spec 16.3): scale. A generated workspace of 20 boards, 200 lists and 20,000 cards
// (tests/lib/fixtures.mjs) is placed in the built file and served. The budgets are pass or fail (spec 16.5):
//   boot under 3 s · median one-field transaction under 10 ms (T8) · serialise after one change under 150 ms (S10)
//   a full save under 3 s (S6 included) · mergeData of two such workspaces under 3 s
// Also here, because they only show at this size: T5 (children() does not scan all records), an outside change to
// the big file (W5: in the store within 3 s, the page stays responsive), a workbench that does not freeze, and
// F14 (10 MB of data text boots, saves and reloads).
// Every measured number is printed, in the assertion's name or on a `# ` line. Timings are medians of several
// samples; a `# NEAR LIMIT` line marks any that comes within 30% of its limit.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { bigWorkspace, mergeVariant } from '../lib/fixtures.mjs'
import { extractDataText, parseDataText, serializeData, spliceFile } from '../../src/core/format.js'

const t = suite('m7-scale')
const html = distText()
const FILE = 'planfile.html'
const MB = 1024 * 1024
const LIMIT = { boot: 3000, tx: 10, serialise: 150, save: 3000, merge: 3000, outside: 3000, children: 1, frameGap: 3000 }
const SIZE = { boards: 20, lists: 200, cards: 20000, labels: 20, checks: 5000 }

const note = (text) => console.log('# ' + text)
const ms = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + ' ms'
const mb = (n) => (n / MB).toFixed(2) + ' MiB'
const sorted = (list) => list.slice().sort((a, b) => a - b)
function median(list) {
  const s = sorted(list)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const stats = (list) => ({ n: list.length, median: median(list), mean: list.reduce((a, b) => a + b, 0) / list.length, p95: sorted(list)[Math.min(list.length - 1, Math.floor(list.length * 0.95))], max: Math.max(...list), min: Math.min(...list) })
const show = (s) => 'median ' + ms(s.median) + ', mean ' + ms(s.mean) + ', p95 ' + ms(s.p95) + ', max ' + ms(s.max) + ' (' + s.n + ' samples)'
/** A budget is pass or fail (spec 16.5). One that passes within 30% of its limit is pointed out in the log. */
function budget(value, limit, name) {
  if (value >= limit * 0.7 && value < limit) note('NEAR LIMIT: ' + name + ' is within 30% of its limit of ' + limit + ' ms')
  return t.ok(value < limit, name, 'measured ' + ms(value) + ', the limit is ' + limit + ' ms')
}
/** The file text with its data block body and its title blanked: everything a save must leave alone (P3). */
const shellOf = (text) => spliceFile(text, '', 'x')
const settled = (s) => [s.state, s.dirty, s.saving, s.error]

// Runs in the page before any page script: the boot probe, a long-task log, and what the phases below share.
function probes() {
  const boot = (window.__boot = { set: null, ready: null, frame: null })
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    enumerable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || boot.set !== null) return
      boot.set = performance.now() // boot steps 1 to 5 are done: the store exists
      if (!value.whenReady) return
      value.whenReady.then(() => {
        boot.ready = performance.now() // step 7 and the first render of the workbench
        requestAnimationFrame(() => requestAnimationFrame(() => (boot.frame = performance.now())))
      })
    },
  })
  const long = (window.__long = [])
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) long.push([entry.startTime, entry.duration])
    }).observe({ type: 'longtask', buffered: true })
  } catch (err) {
    // no long-task timing in this browser: the frame probe still answers
  }
  const status = () => window.planfile.file.status
  const isClean = () => {
    const s = status()
    return s.state === 'linked' && s.dirty === false && s.saving === false
  }
  window.__s = {
    /** Resolves with performance.now() at the `status` event that says linked, not dirty, not saving. */
    clean(timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        if (isClean()) return resolve(performance.now())
        const done = () => {
          if (!isClean()) return
          clearTimeout(timer)
          clearInterval(net)
          off()
          resolve(performance.now())
        }
        const off = window.planfile.on('status', done)
        const net = setInterval(done, 250) // should a status event ever be missed, the number comes out too high, never too low
        const timer = setTimeout(() => {
          clearInterval(net)
          off()
          reject(new Error('not saved after ' + timeoutMs + ' ms; file.status = ' + JSON.stringify(status())))
        }, timeoutMs)
      })
    },
    frame: () => new Promise((resolve) => requestAnimationFrame(resolve)),
    /** Watches animation frames until stop(): the longest gap between two of them, and how many there were. */
    frames() {
      const state = { worst: 0, count: 0, last: performance.now(), on: true }
      const step = () => {
        const now = performance.now()
        state.worst = Math.max(state.worst, now - state.last)
        state.last = now
        state.count++
        if (state.on) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
      return () => {
        state.on = false
        return { worst: Math.max(state.worst, performance.now() - state.last), frames: state.count }
      }
    },
    /** The longest main-thread task that began at or after `since` (0: since the page loaded). */
    longest(since = 0) {
      let worst = 0
      for (const [start, duration] of long) if (start >= since && duration > worst) worst = duration
      return worst
    },
    /** `text` with the line of record `id` rewritten by `change(record)`: what an editor or a script does (F4 kept). */
    editLine(text, id, change) {
      const at = text.indexOf('{"id":"' + id + '",')
      if (at < 0) throw new Error('the file has no line for ' + id)
      const end = text.indexOf('\n', at)
      let line = text.slice(at, end)
      const comma = line.endsWith(',')
      if (comma) line = line.slice(0, -1)
      const rec = JSON.parse(line)
      change(rec)
      const out = JSON.stringify(rec).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
      return text.slice(0, at) + out + (comma ? ',' : '') + text.slice(end)
    },
    /** `text` with the header line rewritten by `change(header)`: what another Planfile writer does (F13). */
    editHeader(text, change) {
      const mark = text.indexOf(' id="planfile-data"')
      const start = text.indexOf('{', text.indexOf('>', mark))
      const end = text.indexOf('\n', start)
      const header = JSON.parse(text.slice(start, end - 1) + '}')
      change(header)
      return text.slice(0, start) + JSON.stringify(header).slice(0, -1) + ',' + text.slice(end)
    },
    counts() {
      const store = window.planfile.store
      const n = (type) => store.list(type).length
      return { boards: n('board'), lists: n('list'), cards: n('card'), labels: n('label'), checks: n('check') }
    },
  }
}

/** Boot numbers of a page opened with `probes`: all in ms since navigation start (performance.timeOrigin). */
async function bootOf(page) {
  return page.evaluate(async () => {
    await window.__t.until(() => window.__boot.frame !== null, 5000, 'two frames after ready')
    const nav = performance.getEntriesByType('navigation')[0]
    return { ...window.__boot, responseEnd: nav.responseEnd, domInteractive: nav.domInteractive, loadEnd: nav.loadEventEnd, longest: window.__s.longest() }
  })
}
const bootLine = (b) => 'response ' + ms(b.responseEnd) + ', store built ' + ms(b.set) + ', ready ' + ms(b.ready) + ', second frame after ready ' + ms(b.frame) + ', longest task ' + ms(b.longest)

/** Seed the origin-private stand-in file with the page's own file text and link it. Nothing may be written. */
const seedAndLink = async (name) => {
  const text = await (await fetch(location.href)).text()
  await window.__t.seed(name, text)
  const before = await window.__t.stat(name)
  const t0 = performance.now()
  const answer = await window.__t.link(name)
  const linkMs = performance.now() - t0
  const after = await window.__t.stat(name)
  return { answer, linkMs, untouched: before.lastModified === after.lastModified && before.size === after.size, status: window.planfile.file.status, fileChars: text.length }
}

const startedAt = Date.now()
const b = await launch()
try {
  // ---- the fixtures: built in Node, deterministic ----
  let t0 = Date.now()
  const big = bigWorkspace({ ...SIZE, seed: 1 })
  const bigText = serializeData(big)
  const variant = mergeVariant(big, { changed: 500, added: 500, seed: 2 })
  const variantText = serializeData(variant)
  note('fixture: ' + big.records.length + ' records; data text ' + bigText.length + ' characters (' + mb(bigText.length) + '), ' + mb(Buffer.byteLength(bigText)) + ' as UTF-8; generated and serialised with its merge variant in ' + (Date.now() - t0) + ' ms')
  b.server.put('/planfile.html', fileWith(html, big))
  b.server.put('/variant.txt', variantText, 'text/plain; charset=utf-8')

  // ---- (a) boot: three cold boots of the 20,000-card file, the median counts ----
  const ctx = await b.newContext()
  const boots = []
  const earlier = [] // console errors of the first two boots, whose pages are closed again
  let page = null
  for (let i = 0; i < 3; i++) {
    if (page) {
      earlier.push(...page.errors)
      await page.close()
    }
    t0 = Date.now()
    page = await openApp(ctx, '/planfile.html', { init: probes })
    const boot = await bootOf(page)
    boots.push(boot)
    note('boot ' + (i + 1) + ': ' + bootLine(boot) + '; openApp took ' + (Date.now() - t0) + ' ms' + (page.errors.length ? '; errors ' + JSON.stringify(page.errors) : ''))
  }
  const bootMs = median(boots.map((x) => x.ready))
  budget(bootMs, LIMIT.boot, 'test 22: boot with 20,000 cards under 3 s, navigation start to whenReady (median of 3: ' + ms(bootMs) + ')')
  budget(median(boots.map((x) => x.frame)), LIMIT.boot, 'test 22: the workbench is on screen under 3 s too, second frame after ready (median ' + ms(median(boots.map((x) => x.frame))) + ')')

  const booted = await page.evaluate(async () => {
    const p = window.planfile
    const fileText = await (await fetch(location.href)).text()
    let step = Infinity // the resolution of performance.now() in this page
    for (let i = 0, last = performance.now(); i < 200000; i++) {
      const now = performance.now()
      if (now !== last) {
        step = Math.min(step, now - last)
        last = now
      }
    }
    return {
      counts: window.__s.counts(),
      status: p.file.status,
      version: p.store.version,
      problems: p.store.problems.length,
      orphans: p.store.orphans().length,
      sameText: p.core.serializeData(p.store.data()) === p.core.extractDataText(fileText),
      shownCards: document.querySelectorAll('[data-test="card"]').length,
      shownLists: document.querySelectorAll('[data-test="list"]').length,
      more: document.querySelectorAll('[data-test="more"]').length,
      elements: document.getElementsByTagName('*').length,
      title: document.title,
      step,
    }
  })
  note('page: performance.now() steps by ' + ms(booted.step) + '; the workbench shows ' + booted.shownCards + ' of 20,000 cards in ' + booted.shownLists + ' lists, ' + booted.elements + ' elements in all')
  t.eq(booted.counts, SIZE, 'test 22: the store holds 20 boards, 200 lists, 20,000 cards, 20 labels and 5,000 checklist items')
  t.eq([settled(booted.status), booted.version, booted.problems, booted.orphans], [['unlinked', false, false, null], 0, 0, 0], 'spec 11: the big file boots clean: unlinked, not dirty, nothing normalised, no problems, no orphans')
  t.ok(booted.sameText, 'F8 the data in memory serialises to the very data text the page was served')
  t.ok(booted.shownCards > 0 && booted.shownCards <= 500 && booted.more > 0, 'spec 14: the workbench caps what it renders (' + booted.shownCards + ' cards on the page) and says how many it left out', JSON.stringify(booted))
  t.eq(booted.title, big.records.find((rec) => rec.id === 'ws').name, 'F5 the page title is the workspace name')

  // ---- link the stand-in file before anything changes: no drafts, no write ----
  const linked = await page.evaluate(seedAndLink, FILE)
  note('link: ' + ms(linked.linkMs) + ' for a file of ' + linked.fileChars + ' characters')
  t.eq([settled(linked.status), linked.untouched], [['linked', false, false, null], true], '10.3 row 3, S7: linking the page\'s own 20,000-card file gives linked, not dirty, and writes nothing')

  // ---- (h) T5: children() of a 100-card list ----
  const kids = await page.evaluate(() => {
    const store = window.planfile.store
    const lists = store.list('list')
    let right = true
    for (const l of lists) {
      const cards = store.children(l.id, 'card')
      if (cards.length !== 100 || cards.some((c, i) => c.list !== l.id || (i > 0 && cards[i - 1].pos >= c.pos))) right = false
    }
    const per = [] // ms per call, each sample the mean of 200 calls: one call is below the timer's resolution
    for (let round = 0; round < 25; round++) {
      const t0 = performance.now()
      for (const l of lists) store.children(l.id, 'card')
      per.push((performance.now() - t0) / lists.length)
    }
    const scans = [] // the same answer by looking at every card
    let scanRight = true
    for (let i = 0; i < 15; i++) {
      const id = lists[i * 13].id
      const t0 = performance.now()
      const found = store.list('card', { where: (c) => c.list === id })
      scans.push(performance.now() - t0)
      if (found.length !== 100) scanRight = false
    }
    return { right, scanRight, per, scans, lists: lists.length }
  })
  const perChild = stats(kids.per)
  const perScan = stats(kids.scans)
  note('T5 children(list, card) on 100-card lists: ' + show(perChild) + ', each sample the mean of ' + kids.lists + ' calls; a scan of all cards for the same answer: ' + show(perScan))
  t.ok(kids.right && kids.scanRight, 'T5 children() returns each list\'s 100 cards in order')
  budget(perChild.median, LIMIT.children, 'T5 children() of a 100-card list among 20,000 cards takes well under 1 ms (median ' + ms(perChild.median) + ')')
  t.ok(perChild.median * 10 < perScan.median, 'T5 children() does not scan all records: it is ' + Math.round(perScan.median / perChild.median) + ' times faster than a scan of the cards', ms(perChild.median) + ' against ' + ms(perScan.median))

  // ---- (e) mergeData of two such workspaces: this one, and the same with 500 cards changed and 500 added ----
  const merge = await page.evaluate(async () => {
    const p = window.planfile
    const textB = (await (await fetch('/variant.txt')).text()).trim()
    let t0 = performance.now()
    const other = p.core.parseDataText(textB)
    const parseMs = performance.now() - t0
    const mine = p.store.data()
    const time = (fn) => {
      const from = performance.now()
      const out = fn()
      return [performance.now() - from, out]
    }
    // as parsed: plain records, every line of the other side is written out again on each merge
    const raw = []
    let merged = null
    for (let i = 0; i < 3; i++) {
      const [took, out] = time(() => p.core.mergeData(mine, other))
      raw.push(took)
      merged = out
    }
    const report = { onlyA: merged.report.onlyA.length, onlyB: merged.report.onlyB.length, records: new Set(merged.report.changes.map((c) => c.id)).size }
    const sameAsOther = p.core.serializeData(merged.data) === textB
    const cards = merged.data.records.filter((rec) => rec.type === 'card' && rec.deleted !== true).length
    // as the engine holds a copy: frozen records, whose lines are cached once written (S10)
    for (const rec of other.records) Object.freeze(rec)
    const [cold] = time(() => p.core.mergeData(mine, other))
    const warm = []
    for (let i = 0; i < 5; i++) warm.push(time(() => p.core.mergeData(mine, other))[0])
    const [flipMs, flipped] = time(() => p.core.mergeData(other, mine))
    const flippedSame = p.core.serializeData(flipped.data) === textB
    return { parseMs, raw, cold, warm, flipMs, report, sameAsOther, flippedSame, cards, chars: textB.length, version: p.store.version, status: p.file.status }
  })
  const rawMerge = median(merge.raw)
  const warmMerge = median(merge.warm)
  note('mergeData(this, variant of ' + merge.chars + ' characters): parsed records ' + ms(rawMerge) + ' (median of 3: ' + merge.raw.map(ms).join(', ') + '); frozen records first call ' + ms(merge.cold) + ', then ' + ms(warmMerge) + ' (median of 5); the other way round ' + ms(merge.flipMs) + '; parseDataText of the variant alone ' + ms(merge.parseMs))
  budget(Math.max(rawMerge, merge.cold, warmMerge, merge.flipMs), LIMIT.merge, 'test 22: mergeData of two 20,000-card workspaces under 3 s (slowest way of calling it: ' + ms(Math.max(rawMerge, merge.cold, warmMerge, merge.flipMs)) + ')')
  t.eq([merge.report, merge.cards], [{ onlyA: 0, onlyB: 500, records: 501 }, 20500], 'G1, G8 the merge has the 500 added cards and reports the 500 changed ones (and the card counter)')
  t.ok(merge.sameAsOther && merge.flippedSame, 'G2, G7 the merged data text is the variant\'s, whichever side comes first')
  t.eq([merge.version, settled(merge.status)], [0, ['linked', false, false, null]], 'mergeData is pure: the store and the file state are untouched')

  // ---- (b) T8: 250 one-field transactions on different cards, then the first save of the session ----
  const tx = await page.evaluate(async () => {
    const p = window.planfile
    const store = p.store
    const cards = store.list('card')
    const ids = []
    for (let i = 0; i < 250; i++) ids.push(cards[i * 80].id)
    const tombstones = () => store.list('card', { deleted: 'only' }).length + store.list('check', { deleted: 'only' }).length
    const before = { version: store.version, rev: store.data().rev, tombstones: tombstones() }
    const each = []
    const from = performance.now()
    for (let i = 0; i < ids.length; i++) {
      const t0 = performance.now()
      store.tx('Retitle', (t) => t.update(ids[i], { title: 'Retitled at scale, number ' + i }))
      each.push(performance.now() - t0)
    }
    const total = performance.now() - from
    const dirty = p.file.status.dirty
    const applied = ids.every((id, i) => store.get(id).title === 'Retitled at scale, number ' + i)
    const savedAt = await window.__s.clean(10000)
    return { each, total, dirty, applied, different: new Set(ids).size, versions: store.version - before.version, firstSaveMs: savedAt - from, revs: store.data().rev - before.rev, purged: before.tombstones - tombstones(), rev: store.data().rev }
  })
  const perTx = stats(tx.each)
  note('T8 store.tx, one field of one card: ' + show(perTx) + '; ' + tx.different + ' transactions took ' + ms(tx.total) + ' in all, ' + ms(tx.total / tx.different) + ' each, the workbench and the file engine listening')
  note('first save of the session (maintenance, snapshot, ' + tx.different + ' changed cards' + (tx.purged ? ', ' + tx.purged + ' tombstones purged by R12' : '') + '): ' + ms(tx.firstSaveMs) + ' from the first transaction to saved')
  t.eq([tx.different, tx.applied, tx.versions >= 250, tx.dirty], [250, true, true, true], 'T8 250 one-field transactions on 250 different cards all took effect')
  budget(perTx.median, LIMIT.tx, 'T8 a one-field transaction with 20,000 cards loaded takes under 10 ms at the median (median ' + ms(perTx.median) + ', mean ' + ms(tx.total / tx.different) + ', max ' + ms(perTx.max) + ')')
  budget(tx.firstSaveMs, LIMIT.save, 'test 22: the first save of a session, with maintenance and a snapshot, is under 3 s (' + ms(tx.firstSaveMs) + ')')
  t.eq([tx.revs, tx.purged], [1, 0], 'S6 250 transactions in one burst are one write (and the fixture\'s purgeDays keeps its tombstones, whatever the date)')

  // ---- (d) a full save: from the transaction to linked, not dirty, not saving; and saveNow() alone ----
  const save = await page.evaluate(async (name) => {
    const p = window.planfile
    const store = p.store
    const cards = store.list('card')
    const full = []
    const waited = [] // from the transaction to the `status` event that says the write has begun
    const since = performance.now()
    for (let i = 0; i < 5; i++) {
      const id = cards[1 + i * 997].id
      let began = null
      const off = p.on('status', () => {
        if (began === null && p.file.status.saving) began = performance.now()
      })
      const t0 = performance.now()
      store.tx('Retitle', (t) => t.update(id, { title: 'Saved in full, number ' + i }))
      full.push((await window.__s.clean()) - t0)
      off()
      waited.push(began === null ? -1 : began - t0)
    }
    const now = []
    const answers = []
    for (let i = 0; i < 5; i++) {
      const id = cards[2 + i * 997].id
      store.tx('Retitle', (t) => t.update(id, { title: 'Saved at once, number ' + i }))
      const t0 = performance.now()
      const answer = await p.file.saveNow()
      now.push(performance.now() - t0)
      answers.push([answer.state, answer.dirty, answer.saving])
    }
    const longest = window.__s.longest(since) // between its transactions this phase only waits: these tasks are the engine's
    const text = await window.__t.read(name)
    return { full, waited, now, answers, longest, rev: store.data().rev, onDisk: p.core.extractDataText(text) === p.core.serializeData(store.data()), fileChars: text.length, status: p.file.status }
  }, FILE)
  const fullSave = stats(save.full)
  const saveNow = stats(save.now)
  note('full save (transaction, 400 ms debounce, write, read back): ' + show(fullSave) + ': ' + save.full.map(ms).join(', ') + '; the write began ' + save.waited.map(ms).join(', ') + ' after the transaction')
  note('saveNow() alone after a one-card change: ' + show(saveNow) + ': ' + save.now.map(ms).join(', ') + '; longest main-thread task during the ten saves ' + ms(save.longest))
  budget(fullSave.median, LIMIT.save, 'test 22: a full save of the 20,000-card file under 3 s, from the transaction to saved, debounce included (median ' + ms(fullSave.median) + ', max ' + ms(fullSave.max) + ')')
  budget(fullSave.max, LIMIT.save, 'test 22: and so is the slowest of the five')
  t.ok(Math.min(...save.waited) >= 399, 'S6 a change is not written sooner than 400 ms later, also at this size: the earliest write began ' + ms(Math.min(...save.waited)) + ' after its transaction (1 ms allowed for the timer)', save.waited.map(ms).join(', '))
  budget(saveNow.median, LIMIT.save, 'S6 saveNow() writes the 20,000-card file under 3 s (median ' + ms(saveNow.median) + ', max ' + ms(saveNow.max) + ')')
  t.eq(save.answers, Array(5).fill(['linked', false, false]), 'saveNow() resolves once the file holds the change')
  t.eq([save.rev - tx.rev, save.onDisk, settled(save.status)], [10, true, ['linked', false, false, null]], 'S5, S7 ten changes, ten writes, and the file holds exactly the data in memory')

  // ---- (c) S10: serialise right after a one-card change ----
  const ser = await page.evaluate(async (name) => {
    const p = window.planfile
    const store = p.store
    const cards = store.list('card')
    const warm = []
    let chars = 0
    let last = ''
    let replaced = 0 // records that are another object after a one-card change (T3)
    for (let i = 0; i < 15; i++) {
      const id = cards[3 + i * 997].id
      const before = store.data().records
      store.tx('Retitle', (t) => t.update(id, { title: 'Serialised, number ' + i }))
      const t0 = performance.now()
      last = p.core.serializeData(store.data())
      warm.push(performance.now() - t0)
      chars = last.length
      const after = store.data().records
      replaced = Math.max(replaced, after.length === before.length ? after.filter((rec, at) => rec !== before[at]).length : Infinity)
    }
    // S10: the line of a frozen record is written once. This one counts how often it is read.
    let reads = 0
    const counted = Object.freeze(Object.defineProperty({ id: 'c_counted', type: 'card' }, 'title', { enumerable: true, get: () => (reads++, 'Counted') }))
    const holder = { format: 'planfile', schema: p.schema, docId: null, rev: 0, savedAt: null, savedBy: null, hlc: null, records: [counted], quarantine: [] }
    const once = p.core.serializeData(holder)
    const twice = p.core.serializeData({ ...holder, rev: 1 })
    const cache = { reads, written: once.includes('{"id":"c_counted","type":"card","title":"Counted"}') && twice.includes('{"id":"c_counted","type":"card","title":"Counted"}') }
    // the same text without the line cache: records as parsed, every line written out again
    const raw = p.core.parseDataText(last)
    const cold = []
    let same = true
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now()
      const text = p.core.serializeData(raw)
      cold.push(performance.now() - t0)
      if (text !== last) same = false
    }
    await window.__s.clean()
    return { warm, cold, chars, same, replaced, cache, records: store.data().records.length, onDisk: p.core.extractDataText(await window.__t.read(name)) === p.core.serializeData(store.data()) }
  }, FILE)
  const warmSer = stats(ser.warm)
  const coldSer = stats(ser.cold)
  note('S10 serializeData(store.data()) after a one-card change, ' + ser.chars + ' characters: ' + show(warmSer) + '; without the line cache (records as parsed): ' + show(coldSer))
  budget(warmSer.median, LIMIT.serialise, 'S10 serialising 20,000 cards after a one-card change takes under 150 ms (median ' + ms(warmSer.median) + ', max ' + ms(warmSer.max) + ')')
  t.ok(ser.same && ser.onDisk, 'F8 serialising parsed records gives the same text as serialising the store, and the save that follows writes it')
  t.eq([ser.replaced, ser.cache], [1, { reads: 1, written: true }], 'T3, S10 a one-card change replaces 1 of ' + ser.records + ' record objects, and a record object\'s line is written once and then reused')

  // ---- the workbench: from a transaction to the repainted tree ----
  const paint = await page.evaluate(async () => {
    const p = window.planfile
    const ids = Array.from(document.querySelectorAll('[data-test="card"]')).slice(0, 12).map((el) => el.getAttribute('data-id'))
    const dom = []
    const painted = []
    const alone = []
    let shown = ids.length > 0
    for (let i = 0; i < ids.length; i++) {
      const title = 'Repainted, number ' + i
      const t0 = performance.now()
      p.store.tx('Retitle', (t) => t.update(ids[i], { title }))
      alone.push(performance.now() - t0)
      await window.__s.frame() // asked for after the workbench asked for its own frame: the tree has been rebuilt
      const label = document.querySelector('[data-test="card"][data-id="' + ids[i] + '"] [data-test="label"]')
      if (!label || label.textContent !== title) shown = false
      void document.body.offsetHeight // layout
      dom.push(performance.now() - t0)
      await window.__s.frame() // the frame after: the rebuilt tree has been painted
      painted.push(performance.now() - t0)
    }
    await window.__s.clean()
    return { dom, painted, alone, shown, cards: document.querySelectorAll('[data-test="card"]').length }
  })
  const domMs = stats(paint.dom)
  const paintMs = stats(paint.painted)
  note('workbench repaint after a one-card transaction: tree rebuilt and laid out ' + show(domMs) + '; painted (the frame after) ' + show(paintMs) + '; store.tx alone, one per repaint instead of in a burst: ' + show(stats(paint.alone)))
  budget(median(paint.alone), LIMIT.tx, 'T8 a one-field transaction made on its own, between two repaints, takes under 10 ms as well (median ' + ms(median(paint.alone)) + ', max ' + ms(Math.max(...paint.alone)) + ')')
  t.ok(paint.shown && paint.cards <= 500, 'spec 14: the workbench shows each change on the next frame and still renders at most 500 cards (rebuilt in ' + ms(domMs.median) + ', painted in ' + ms(paintMs.median) + ' at the median)')
  budget(paintMs.median, 1000, 'the workbench does not freeze the page at this size: a change is painted in under 1 s (median ' + ms(paintMs.median) + ')')

  // ---- (f) outside changes to the 20,000-card file: another Planfile writer, then a hand edit ----
  const outside = async (how) =>
    page.evaluate(async ({ name, how }) => {
      const p = window.planfile
      const store = p.store
      await window.__s.clean()
      const card = store.list('card')[how === 'writer' ? 15000 : 16000]
      const title = how === 'writer' ? 'Changed by another Planfile writer' : 'Changed by hand, with a < in it'
      const before = { rev: store.data().rev, text: await window.__t.read(name) }
      // the outside text is made before the clock starts: making it is this test's work, not the engine's
      let next = window.__s.editLine(before.text, card.id, (rec) => {
        rec.title = title
        if (how === 'writer') rec.fu = { ...rec.fu, title: Date.now().toString(36).padStart(9, '0') + '00zzzz' }
      })
      if (how === 'writer') {
        next = window.__s.editHeader(next, (header) => {
          header.rev += 1
          header.savedAt = new Date().toISOString()
          header.savedBy = 'zzzz'
          header.hlc = Date.now().toString(36).padStart(9, '0') + '00zzzz'
        })
      }
      let seenAt = null
      let origin = null
      const off = p.on('change', (event) => {
        if (seenAt !== null || store.get(card.id).title !== title) return
        seenAt = performance.now()
        origin = event.origin
      })
      const stop = window.__s.frames()
      const t0 = performance.now()
      await window.__t.write(name, next)
      const t1 = performance.now()
      await window.__t.until(() => seenAt !== null, 5000, 'the store shows the outside change')
      off()
      const cleanAt = await window.__s.clean()
      for (let i = 0; i < 3; i++) await window.__s.frame()
      const frames = stop()
      const now = store.get(card.id)
      const text = await window.__t.read(name)
      return {
        writeMs: t1 - t0,
        latency: seenAt - t1,
        cleanMs: cleanAt - t1,
        origin,
        worstGap: frames.worst,
        frames: frames.frames,
        longest: window.__s.longest(t0),
        stamp: (now.fu && now.fu.title) || '',
        revs: store.data().rev - before.rev,
        fileIsTheirs: text === next,
        onDisk: p.core.extractDataText(text) === p.core.serializeData(store.data()),
        cards: store.list('card').length,
        status: p.file.status,
      }
    }, { name: FILE, how })
  const writer = await outside('writer')
  const hand = await outside('hand')
  for (const [how, o] of [['another Planfile writer', writer], ['a hand edit', hand]]) {
    note('outside change by ' + how + ': in the store ' + ms(o.latency) + ' after the write ended (the write itself took ' + ms(o.writeMs) + '), settled after ' + ms(o.cleanMs) + '; worst frame gap ' + ms(o.worstGap) + ' over ' + o.frames + ' frames, longest task ' + ms(o.longest))
  }
  budget(writer.latency, LIMIT.outside, 'W1, W5 a change by another Planfile writer to the 20,000-card file is in the store within 3 s of the write (' + ms(writer.latency) + ')')
  budget(hand.latency, LIMIT.outside, 'W1, W5 a hand edit of the 20,000-card file is in the store within 3 s of the write (' + ms(hand.latency) + ')')
  t.eq([writer.origin, writer.revs, writer.fileIsTheirs, writer.cards, settled(writer.status)], ['external', 1, true, 20000, ['linked', false, false, null]], 'G9, W5 the other writer\'s change is merged with origin external and nothing is written back')
  t.eq([hand.origin, hand.stamp.slice(11), hand.revs, hand.onDisk, hand.cards, settled(hand.status)], ['external', '0ext', 1, true, 20000, ['linked', false, false, null]], 'G9, G10 the hand edit is adopted with a 0ext stamp and saved once')
  const worstGap = Math.max(writer.worstGap, hand.worstGap)
  if (worstGap > 1500) note('SLOW FRAME: an outside change kept the page from painting for ' + ms(worstGap) + ' (informational above 1.5 s, a failure above 3 s)')
  t.ok(Math.min(writer.frames, hand.frames) >= 5, 'the frame probe ran while the outside changes were taken in (' + writer.frames + ' and ' + hand.frames + ' frames)')
  budget(worstGap, LIMIT.frameGap, 'the page stays responsive while an outside change to 20,000 cards is taken in (worst gap between two frames ' + ms(worstGap) + ')')

  // ---- (i) after all that: the page still answers and the store is right ----
  const end = await page.evaluate(async (name) => {
    const p = window.planfile
    const t0 = performance.now()
    await window.__s.frame()
    const frameMs = performance.now() - t0
    const memory = performance.memory ? performance.memory.usedJSHeapSize : null
    return { counts: window.__s.counts(), frameMs, memory, rev: p.store.data().rev, version: p.store.version, canUndo: p.store.canUndo, orphans: p.store.orphans().length, problems: p.store.problems.length, elements: document.getElementsByTagName('*').length, status: p.file.status }
  }, FILE)
  note('after ' + end.version + ' store versions, the file\'s rev ' + (end.rev - big.rev) + ' higher than at boot: a frame comes after ' + ms(end.frameMs) + ', ' + end.elements + ' elements on the page' + (end.memory === null ? '' : ', JS heap ' + mb(end.memory)))
  t.eq(end.counts, SIZE, 'after more than 200 transactions and 5 saves the store still lists 20,000 cards, 200 lists and 20 boards')
  t.ok(end.version >= 200 && end.rev - big.rev >= 5 && end.frameMs < 1000 && end.canUndo, 'the page still responds: a frame within 1 s (' + ms(end.frameMs) + ') after ' + end.version + ' store versions and ' + (end.rev - big.rev) + ' revs of the file', JSON.stringify(end))
  t.eq([end.orphans, end.problems, settled(end.status)], [0, 0, ['linked', false, false, null]], 'nothing was orphaned or quarantined on the way, and the file is saved')

  // ---- N4 at this size: the other copy merged into the running, linked app ----
  const merged = await page.evaluate(async (name) => {
    const p = window.planfile
    const textB = await (await fetch('/variant.txt')).text()
    const t0 = performance.now()
    const result = await p.file.mergeFrom(textB)
    const mergeMs = performance.now() - t0
    const cleanAt = await window.__s.clean(10000)
    return { result, mergeMs, savedMs: cleanAt - t0, counts: window.__s.counts(), seq: p.store.get('ws').cardSeq, onDisk: p.core.extractDataText(await window.__t.read(name)) === p.core.serializeData(p.store.data()), status: p.file.status }
  }, FILE)
  note('file.mergeFrom(the variant) in the linked app: ' + ms(merged.mergeMs) + ' (snapshot, read, merge, apply, number repair), saved after ' + ms(merged.savedMs) + '; ' + merged.result.changes + ' record changes, ' + merged.result.conflicts + ' conflicts')
  budget(merged.mergeMs, LIMIT.merge, 'N4 merging another copy of the 20,000-card workspace into the running app takes under 3 s (' + ms(merged.mergeMs) + ')')
  t.eq([merged.counts.cards, merged.seq, merged.onDisk, settled(merged.status)], [20500, 20650, true, ['linked', false, false, null]], 'N4, R14 the 500 added cards are in, the counter follows, and the merged workspace is saved')
  t.eq([earlier, page.errors], [[], []], 'no console errors with 20,000 cards: none in the first two boots, none from the third boot to the last save')
  await ctx.close()

  // ---- (g) F14: 10 MB of data text boots, saves and reloads ----
  t0 = Date.now()
  const heavy = bigWorkspace({ ...SIZE, seed: 3, desc: { share: 0.5, min: 200, max: 900 }, purgeDays: 0 })
  const heavyText = serializeData(heavy)
  note('F14 fixture: ' + heavy.records.length + ' records; data text ' + heavyText.length + ' characters (' + mb(heavyText.length) + '), ' + mb(Buffer.byteLength(heavyText)) + ' as UTF-8; generated in ' + (Date.now() - t0) + ' ms')
  t.ok(heavyText.length >= 10 * MB, 'F14 the heavier fixture has more than 10 MiB of data text (' + mb(heavyText.length) + '; the 20,000-card fixture above has ' + mb(bigText.length) + ')')
  b.server.put('/planfile.html', fileWith(html, heavy))
  const ctx2 = await b.newContext()
  const heavyPage = await openApp(ctx2, '/planfile.html', { init: probes })
  const heavyBoot = await bootOf(heavyPage)
  note('F14 boot: ' + bootLine(heavyBoot))
  const heavyLinked = await heavyPage.evaluate(seedAndLink, FILE)
  const heavySaved = await heavyPage.evaluate(async (name) => {
    const p = window.planfile
    const store = p.store
    const card = store.list('card')[12345]
    const list = store.list('list')[7].id
    const tombstones = () => store.list('card', { deleted: 'only' }).length + store.list('check', { deleted: 'only' }).length
    const dead = [tombstones()]
    // the first save of the session: a snapshot and maintenance go with it, and this fixture's purgeDays of 0
    // has maintenance purge every tombstone (R12)
    let t0 = performance.now()
    store.tx('Retitle', (t) => t.update(card.id, { title: 'Ten megabytes, saved' }))
    const first = (await window.__s.clean(10000)) - t0
    dead.push(tombstones())
    const later = []
    for (let i = 0; i < 3; i++) {
      t0 = performance.now()
      store.tx('Add card', (t) => t.create('card', { list, title: 'Added to ten megabytes, number ' + i, desc: 'x < y\n'.repeat(50) }))
      later.push((await window.__s.clean(10000)) - t0)
    }
    const t1 = performance.now()
    const memory = p.core.serializeData(store.data())
    const serMs = performance.now() - t1
    const text = await window.__t.read(name)
    return { first, later, serMs, dead, chars: memory.length, bytes: new Blob([memory]).size, onDisk: p.core.extractDataText(text) === memory, counts: window.__s.counts(), status: p.file.status, card: card.id }
  }, FILE)
  note('F14 saves of ' + mb(heavySaved.chars) + ' of data text (' + mb(heavySaved.bytes) + ' as UTF-8): first ' + ms(heavySaved.first) + ' (it purged ' + (heavySaved.dead[0] - heavySaved.dead[1]) + ' tombstones), then ' + heavySaved.later.map(ms).join(', ') + ', from the transaction to saved; serialise ' + ms(heavySaved.serMs) + '; link ' + ms(heavyLinked.linkMs))
  t.eq([settled(heavyLinked.status), heavyLinked.untouched], [['linked', false, false, null], true], 'F14 the 10 MB file links without a write')
  t.eq([heavySaved.onDisk, heavySaved.counts.cards, settled(heavySaved.status)], [true, 20003, ['linked', false, false, null]], 'F14 changes to 10 MB of data are saved: the file holds exactly the data in memory')
  t.ok(heavySaved.chars >= 10 * MB, 'F14 the saved data text is above 10 MiB (' + mb(heavySaved.chars) + ')')
  t.eq(heavySaved.dead, [300, 0], 'R12 at this size: the first save of the session purged the 300 tombstones (purgeDays 0 in this fixture)')

  const published = await publish(heavyPage, b.server)
  const onDisk = parseDataText(extractDataText(published))
  t.ok(shellOf(published) === shellOf(html), 'P3 after saves of 10 MB the file\'s bytes outside the data block and the title are the built file\'s')
  t.eq([onDisk.rev - heavy.rev, onDisk.records.filter((rec) => rec.type === 'card' && rec.deleted !== true).length, onDisk.records.filter((rec) => rec.deleted === true).length], [4, 20003, 0], 'F14, R12 the published file holds the four saves, 20,003 cards and no tombstone')
  const again = await openApp(await b.newContext(), '/planfile.html', { init: probes })
  const againBoot = await bootOf(again)
  note('F14 boot of the saved file in a fresh context: ' + bootLine(againBoot))
  const reloaded = await again.evaluate(async (id) => {
    const p = window.planfile
    const fileText = await (await fetch(location.href)).text()
    return { same: p.core.serializeData(p.store.data()) === p.core.extractDataText(fileText), counts: window.__s.counts(), title: p.store.get(id).title, added: p.store.list('card', { where: (c) => String(c.title).startsWith('Added to ten megabytes') }).length, problems: p.store.problems.length, orphans: p.store.orphans().length, status: p.file.status }
  }, heavySaved.card)
  t.ok(reloaded.same, 'F14 a fresh context that boots from the saved 10 MB file holds the very data that was saved')
  t.eq([reloaded.counts.cards, reloaded.title, reloaded.added, reloaded.problems, reloaded.orphans, settled(reloaded.status)], [20003, 'Ten megabytes, saved', 3, 0, 0, ['unlinked', false, false, null]], 'F14, F13 the reloaded store has the changes, no problems, and is clean')
  const heavyBootMs = Math.max(heavyBoot.ready, againBoot.ready)
  const heavySaveMs = Math.max(heavySaved.first, ...heavySaved.later)
  budget(heavyBootMs, LIMIT.boot, 'F14 10 MB of data text boots under 3 s (slower of two boots: ' + ms(heavyBootMs) + ')')
  budget(heavySaveMs, LIMIT.save, 'F14 10 MB of data text saves under 3 s, debounce included (slowest of four: ' + ms(heavySaveMs) + ')')
  t.eq([heavyPage.errors, again.errors], [[], []], 'F14 no console errors with 10 MB of data text')
  note('the whole file took ' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' s')
} catch (err) {
  t.ok(false, 'the scale test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
