// M6, browser test 13 (spec 16.3): a half-written file. Rules W2 and W7, with K1 and S4 (the app never writes
// into a file it cannot read).
//   a. An outside writer leaves the file unreadable for about two seconds (cut in the middle of the records; the
//      data block's closing tag missing; empty), then writes a valid file with a real change: never `conflict`,
//      no error, no write by the app while the file is broken, and afterwards the change is merged.
//   b. Local edits made while the file is broken are not written into it; they are kept as a draft, and once the
//      file is valid again both the outside change and the local edits end up in it. The same when the old file
//      simply comes back: the save that was held back goes on.
//   c. Broken for longer than ten seconds: `conflict`, a `status` event, saving stopped.
//   d. Leaving conflict, way 1: polling goes on, and a valid file from the outside writer is merged.
//   g. A file that is valid HTML with a data block that is valid JSON of another format is unreadable as well.
//   e. Leaving conflict, way 2: overwrite() snapshots the unreadable text and writes the canonical file. Where
//      browser storage is not available it writes the file all the same (K5).
//   f. overwrite() outside `conflict`: the spec does not restrict it. As built it is allowed whenever a file is
//      linked (readable or not) and rejects with E_STATE when none is.
// The ten seconds of W2 are crossed with Playwright's clock (context.clock, installed before the app boots): the
// page's clock runs in real time, and once the app has seen the broken file fastForward() moves it to 8.6 seconds
// after the break. The tenth second and what follows pass in real time, so nothing here waits ten real seconds
// and the app still looks at the file just before and just after the limit.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { makeStamp, stampTime } from '../../src/core/clock.js'
import { contentKey, extractDataText, extractParts, locateDataBlock, parseDataText, renderFile, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { keyBetween } from '../../src/core/order.js'
import { canonRecord } from '../../src/core/record.js'

const t = suite('m6-half-written')
const html = distText()
const app = extractParts(html)
const FILE = 'planfile.html'
const CLOSE = '</scr' + 'ipt>'
const WORKSPACE = 'Half written'

// ---- Node side: reading file texts, and the outside writer ----

const dataOf = (text) => parseDataText(extractDataText(text))
const cardsIn = (text) => dataOf(text).records.filter((r) => r.type === 'card' && r.deleted !== true)
const titlesIn = (text) => cardsIn(text).map((r) => r.title)
const cardIn = (text, start) => cardsIn(text).find((r) => r.title.startsWith(start))
const sameStat = (a, b) => a.lastModified === b.lastModified && a.size === b.size

/** Can the text not be read as a workspace: no data block, or one that does not parse (W2)? */
function unreadable(text) {
  const found = extractDataText(text)
  if (found === null) return 'no data block'
  try {
    parseDataText(found)
  } catch (err) {
    return err.code
  }
  return null
}

/** The canonical file (spec 6.2) the running app makes for a data text: what overwrite() must leave. */
const canonical = (dataText) => renderFile({ css: app.css, js: app.js, build: app.build, schema: app.schema, title: titleOf(parseDataText(dataText)), dataText })

/** A stamp later than every stamp in the data, from a client of its own. */
function newerStamp(data) {
  let high = typeof data.hlc === 'string' ? data.hlc : ''
  for (const rec of data.records) {
    if (rec.c > high) high = rec.c
    for (const k of Object.keys(rec.fu || {})) if (rec.fu[k] > high) high = rec.fu[k]
  }
  return makeStamp(stampTime(high) + 1, 0, 'outr')
}

let outsideCards = 0
/**
 * What another Planfile writer leaves behind (G9, different headers): the file with `edit` applied, every change
 * stamped, the header moved on. `edit` gets `{ set(titleStart, field, value), addCard(title) }`.
 */
function writerSave(text, edit) {
  const data = dataOf(text)
  const stamp = newerStamp(data)
  const records = data.records.map((r) => ({ ...r, fu: { ...r.fu } }))
  const cards = () => records.filter((r) => r.type === 'card')
  edit({
    set(start, field, value) {
      const rec = cards().find((r) => r.title.startsWith(start))
      rec[field] = value
      rec.fu[field] = stamp
    },
    addCard(title) {
      const ws = records.find((r) => r.id === 'ws')
      const list = cards()[0].list
      const last = cards().filter((r) => r.list === list).map((r) => r.pos).sort().pop()
      ws.cardSeq = (ws.cardSeq || 0) + 1
      ws.fu.cardSeq = stamp
      records.push({ id: 'c_outside' + String(++outsideCards).padStart(5, '0'), type: 'card', list, num: ws.cardSeq, pos: keyBetween(last, null), title, c: stamp })
    },
  })
  const out = { ...data, rev: data.rev + 1, savedAt: new Date().toISOString(), savedBy: 'outr', hlc: stamp, records: records.map(canonRecord) }
  return spliceFile(text, serializeData(out), titleOf(out))
}

// ---- page side ----

// Links the origin-private file through its real handle. Two of the handle's methods are counted on that one
// handle object, so the test can tell how often the app looked at the file and how often it began a write.
async function install({ html, name }) {
  const p = window.planfile
  const __t = window.__t
  const log = []
  const note = (ev, more) => log.push({ ev, at: Date.now(), ...more })
  p.on('status', (s) => note('status', { state: s.state, dirty: s.dirty, error: s.error ? s.error.code : null }))
  p.on('error', (e) => note('error', { code: e.code }))
  p.on('change', (e) => note('change', { origin: e.origin }))
  p.on('app-changed', (e) => note('app-changed', { build: e ? e.build : null }))
  p.on('storage-unavailable', () => note('storage-unavailable', {}))
  await __t.seed(name, html)
  const handle = await __t.handle(name)
  const calls = { getFile: 0, createWritable: 0 }
  const getFile = handle.getFile
  const createWritable = handle.createWritable
  handle.getFile = function () {
    calls.getFile++
    return getFile.call(this)
  }
  handle.createWritable = function (options) {
    calls.createWritable++
    return createWritable.call(this, options)
  }
  const draftKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:'))
  window.h = {
    name,
    log,
    calls,
    draftKeys,
    /** The data text held in the draft, or '' when there is no draft. */
    draftText() {
      const keys = draftKeys()
      const item = keys.length ? JSON.parse(localStorage.getItem(keys[0])) : null
      return item && typeof item.text === 'string' ? item.text : ''
    },
    /** An outside write. Resolves with the file's lastModified and size afterwards. */
    async outside(text) {
      await __t.write(name, text)
      return __t.stat(name)
    },
    /** Resolves once `n` looks at the file that the app began after this call have finished. */
    async looked(n) {
      const from = calls.getFile
      await __t.until(() => calls.getFile > from + n, 5000, 'the app looks at the file ' + n + ' more time(s)')
    },
    card: (start) => p.store.list('card').find((c) => c.title.startsWith(start)),
    /** The text of a snapshot, straight from the IndexedDB database of rule K4. */
    snapshotText(id) {
      return new Promise((resolve, reject) => {
        const open = indexedDB.open('planfile-snapshots')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const store = db.objectStoreNames[0]
          const get = db.transaction(store).objectStore(store).get(id)
          get.onerror = () => reject(get.error)
          get.onsuccess = () => {
            db.close()
            resolve(get.result ? get.result.text : null)
          }
        }
      })
    },
  }
  const answer = await p.file.link(handle)
  p.store.tx('name', (tx) => tx.update('ws', { name: 'Half written' }))
  p.store.tx('fill', (tx) => {
    const board = tx.create('board', { name: 'Board' })
    const list = tx.create('list', { board, name: 'List' })
    for (const title of ['Alpha', 'Beta', 'Gamma']) tx.create('card', { list, title })
  })
  await __t.saved()
  return { state: answer.state, calls: { ...calls }, docId: p.store.data().docId }
}

// What the engine, the file and the draft say right now. `from`: where in the event log to start.
async function see(from) {
  const p = window.planfile
  const h = window.h
  const keys = h.draftKeys()
  const item = keys.length ? JSON.parse(localStorage.getItem(keys[0])) : null
  return {
    now: Date.now(),
    status: p.file.status,
    text: await window.__t.read(h.name),
    stat: await window.__t.stat(h.name),
    calls: { ...h.calls },
    log: h.log.slice(from || 0),
    mark: h.log.length,
    titles: p.store.list('card').map((c) => c.title),
    memory: p.core.serializeData(p.store.data()),
    content: p.store.contentKey(),
    journal: p.journal.length,
    draftKeys: keys,
    draft: item && { at: typeof item.at, baseHash: typeof item.baseHash, text: item.text },
  }
}

const settled = (s) => [s.state, s.dirty, s.saving, s.error]
const events = (log, ev) => log.filter((e) => e.ev === ev)
const states = (log) => events(log, 'status').map((e) => e.state)
/** Anything in the log that would show trouble: an error event, or a status that is not `linked` or carries an error. */
const trouble = (log) => log.filter((e) => e.ev === 'error' || e.ev === 'storage-unavailable' || (e.ev === 'status' && (e.state !== 'linked' || e.error !== null)))

const b = await launch()
try {
  const ctx = await b.newContext()
  await ctx.clock.install() // before the app boots; time keeps running until fastForward() moves it
  const page = await openApp(ctx, '/planfile.html')
  const look = (from) => page.evaluate(see, from)
  const current = () => page.evaluate(() => window.__t.read(window.h.name))

  const begun = await page.evaluate(install, { html, name: FILE })
  t.eq(begun.state, 'linked', 'the page is linked to its origin-private file through a counted handle')
  t.ok(begun.calls.createWritable === 1 && begun.calls.getFile >= 2, 'the app reads and writes through that handle: one save so far', JSON.stringify(begun.calls))
  t.eq(titlesIn(await current()).sort(), ['Alpha', 'Beta', 'Gamma'], 'the file holds the three cards the test starts with')

  // ---- a. broken for about two seconds, then valid with a real change (W2, W5) ----
  const variants = [
    ['cut in the middle of the records', (good) => good.slice(0, good.indexOf('"title":"Beta"') + 9), 'no data block', 'writer'],
    ['data block without its closing tag', (good) => good.slice(0, locateDataBlock(good).end) + good.slice(locateDataBlock(good).end + CLOSE.length), 'E_NOT_PLANFILE', 'hand'],
    ['empty file', () => '', 'no data block', 'writer'],
  ]
  for (const [index, [label, breakIt, why, kind]] of variants.entries()) {
    const n = (name) => 'a (' + label + '): ' + name
    const good = await current()
    const broken = breakIt(good)
    if (unreadable(broken) !== why) throw new Error('test bug: "' + label + '" is ' + unreadable(broken) + ', not ' + why)
    const start = await look()
    const brokenStat = await page.evaluate(async (text) => {
      const stat = await window.h.outside(text)
      await window.h.looked(2) // two whole looks at the broken file: about two seconds
      return stat
    }, broken)
    const during = await look(start.mark)
    t.ok(during.calls.getFile >= start.calls.getFile + 3, n('W2 the app looked at the broken file again, second after second'), JSON.stringify([start.calls, during.calls]))
    t.eq(settled(during.status), ['linked', false, false, null], n('W2 while the file is broken the state stays linked and no error is shown'))
    t.eq(during.log, [], n('W2 nothing is announced: no status change, no error event, no change to the store'))
    t.ok(during.text === broken && sameStat(during.stat, brokenStat), n('S4 the app did not write into the broken file: text, lastModified and size are the outside writer\'s'))
    t.eq(during.calls.createWritable, start.calls.createWritable, n('S4 the app did not even begin a write while the file was broken'))

    // the outside writer finishes: a valid file with a real change
    const outsideTitle = 'Outside ' + (index + 1)
    const handTitle = 'Gamma, edited by hand'
    const valid = kind === 'writer'
      ? writerSave(good, (w) => {
        w.set('Alpha', 'due', '2027-02-0' + (index + 1))
        w.addCard(outsideTitle)
      })
      : good.replace('"title":"Gamma"', '"title":"' + handTitle + '"') // a hand edit: header and stamps untouched
    if (valid === good || unreadable(valid) !== null) throw new Error('test bug: the valid text for "' + label + '" is not a changed, readable file')
    const expected = kind === 'writer' ? outsideTitle : handTitle
    await page.evaluate(async ({ text, title }) => {
      await window.h.outside(text)
      await window.__t.until(() => window.planfile.store.list('card').some((c) => c.title === title), 5000, 'the outside change is merged')
      await window.__t.saved()
    }, { text: valid, title: expected })
    const after = await look(start.mark)
    t.eq(trouble(after.log), [], n('W2 the state never became conflict and no error was shown, before or after the file became valid'))
    t.eq(events(after.log, 'change').map((e) => e.origin), ['external'], n('W5 the valid file was merged as one change with origin external'))
    t.ok(after.titles.includes(expected), n('W5 the store shows the outside change'), JSON.stringify(after.titles))
    t.eq(settled(after.status), ['linked', false, false, null], n('afterwards: linked, clean, no error'))
    t.ok(unreadable(after.text) === null && titlesIn(after.text).includes(expected), n('the file is valid again and holds the change'))
    if (kind === 'writer') {
      // the file is still the outside writer's save: its content is the store's, its bookkeeping is the writer's (F13)
      t.ok(after.text === valid && contentKey(dataOf(after.text)) === after.content, n('W5 the content in memory is now the content of the file'))
      t.eq(cardIn(after.text, 'Alpha').due, '2027-02-0' + (index + 1), n('W5 the field the outside writer changed is in the store\'s file'))
      t.eq(after.calls.createWritable, start.calls.createWritable, n('W5 the merge left memory equal to the file, so the app wrote nothing at all'))
    } else {
      t.eq(after.calls.createWritable, start.calls.createWritable + 1, n('G10 the adopted hand edit cost exactly one write, made after the file was readable again'))
      t.ok(extractDataText(after.text) === after.memory, n('S5 after that write the data text in the file is the data in memory'))
    }
  }

  // ---- b. local edits while the file is broken (W2, K1, S4) ----
  {
    const good = await current()
    const block = locateDataBlock(good)
    // the block is closed, but its JSON stops in the middle of a record
    const broken = good.slice(0, good.indexOf('"title":"Beta"') + 9) + '\n' + good.slice(block.end)
    if (unreadable(broken) !== 'E_NOT_PLANFILE') throw new Error('test bug: the cut data block is ' + unreadable(broken))
    const start = await look()
    const edited = await page.evaluate(async (text) => {
      const p = window.planfile
      const h = window.h
      const stat = await h.outside(text)
      // the first edit comes before the app has seen the broken file, the second after its save was held back
      p.store.tx('local 1', (tx) => tx.update(h.card('Beta').id, { title: 'Beta, edited while broken' }))
      // (a draft that never comes is reported by the assertions below, so these two waits do not throw)
      await window.__t.until(() => h.draftText().includes('Beta, edited while broken'), 5000).catch(() => {})
      const firstDrafted = h.draftText().includes('Beta, edited while broken')
      p.store.tx('local 2', (tx) => tx.create('card', { list: h.card('Beta').list, title: 'Made while broken' }))
      await window.__t.until(() => h.draftText().includes('Made while broken'), 5000).catch(() => {})
      await h.looked(1)
      return { stat, firstDrafted }
    }, broken)
    const brokenStat = edited.stat
    const during = await look(start.mark)
    t.ok(edited.firstDrafted, 'b: K1 the first local edit was in the draft before the second one was made: a held-back save drafts by itself')
    t.eq(settled(during.status), ['linked', true, false, null], 'b: W2 broken file and unsaved local edits: linked, dirty, no error')
    t.eq(trouble(during.log), [], 'b: W2 no conflict and no error while the edits wait')
    t.ok(during.text === broken && sameStat(during.stat, brokenStat), 'b: S4 the local edits were not written into the broken file')
    t.eq(during.calls.createWritable, start.calls.createWritable, 'b: S4 no write was begun for them')
    t.eq(during.draftKeys, ['planfile:draft:' + begun.docId], 'b: K1 the unsaved edits are kept as a draft, under planfile:draft:<docId>: the file has held a docId since its first save (DECISIONS 29)')
    const drafted = during.draft ? parseDataText(during.draft.text).records.filter((r) => r.type === 'card').map((r) => r.title) : []
    t.ok(during.draft && during.draft.at === 'string' && during.draft.baseHash === 'string' && drafted.includes('Beta, edited while broken') && drafted.includes('Made while broken'), 'b: K1 the draft is { at, baseHash, text } and its text holds both local edits', JSON.stringify(drafted))

    const valid = writerSave(good, (w) => {
      w.set('Alpha', 'desc', 'described from outside')
      w.addCard('Outside, while local edits waited')
    })
    await page.evaluate(async (text) => {
      await window.h.outside(text)
      await window.__t.until(() => window.planfile.store.list('card').some((c) => c.title === 'Outside, while local edits waited'), 5000, 'the outside change is merged')
      await window.__t.saved()
    }, valid)
    const after = await look(start.mark)
    const inFile = titlesIn(after.text)
    t.eq(trouble(after.log), [], 'b: W2 still no conflict and no error once the file is valid again')
    t.ok(inFile.includes('Outside, while local edits waited') && cardIn(after.text, 'Alpha').desc === 'described from outside', 'b: W5 the outside change is in the file', JSON.stringify(inFile))
    t.ok(inFile.includes('Beta, edited while broken') && inFile.includes('Made while broken') && !inFile.includes('Beta'), 'b: W5 the local edits made while the file was broken are in the file too', JSON.stringify(inFile))
    t.ok(extractDataText(after.text) === after.memory && after.calls.createWritable > start.calls.createWritable, 'b: the file holds what the store holds, written after the file became readable')
    t.eq([settled(after.status), after.journal], [['linked', false, false, null], 0], 'b: linked and clean; nothing was discarded (G12 journal empty)')
    t.eq(after.draftKeys, [], 'b: K2 the save removed the draft')
  }

  // ---- b, continued: the outside writer gives up and puts the old file back, byte for byte ----
  {
    const good = await current()
    const start = await look()
    const brokenStat = await page.evaluate(async () => {
      const p = window.planfile
      const h = window.h
      const stat = await h.outside('')
      p.store.tx('local 3', (tx) => tx.update(h.card('Made while broken').id, { title: 'Renamed while broken' }))
      await window.__t.until(() => h.draftText().includes('Renamed while broken'), 5000).catch(() => {})
      await h.looked(1)
      return stat
    })
    const during = await look(start.mark)
    t.ok(during.text === '' && sameStat(during.stat, brokenStat) && during.calls.createWritable === start.calls.createWritable && during.status.state === 'linked', 'b: S4 an emptied file and an unsaved local edit: linked, and the edit is not written into the empty file')
    t.ok(during.draft !== null && during.draft.text.includes('Renamed while broken'), 'b: K1 the edit is kept as a draft meanwhile', JSON.stringify(during.draftKeys))
    await page.evaluate(async (text) => {
      await window.h.outside(text)
      await window.__t.saved()
    }, good)
    const after = await look(start.mark)
    t.eq([trouble(after.log), events(after.log, 'change').map((e) => e.origin)], [[], ['local']], 'b: W2 the old file came back unchanged: no conflict, no error, and nothing to merge')
    t.ok(titlesIn(after.text).includes('Renamed while broken') && extractDataText(after.text) === after.memory, 'b: W2 the save that was held back went on by itself once the file was readable again')
    t.eq([after.calls.createWritable, settled(after.status), after.draftKeys], [start.calls.createWritable + 1, ['linked', false, false, null], []], 'b: one write; linked and clean; K2 the draft is gone')
  }

  // ---- c. broken for longer than ten seconds: conflict (W2) ----
  const goodC = await current()
  const brokenC = goodC.slice(0, goodC.indexOf('"records":[') + 30)
  if (unreadable(brokenC) !== 'no data block') throw new Error('test bug: the truncated file is ' + unreadable(brokenC))
  const startC = await look()
  const statC = await page.evaluate(async (text) => {
    // the state is sampled five times a second, each sample with the page's time, until the conflict is there
    const samples = (window.samples = [])
    window.sampler = setInterval(() => samples.push([Date.now(), window.planfile.file.status.state]), 200)
    const stat = await window.h.outside(text)
    await window.h.looked(1)
    return stat
  }, brokenC)
  // Jump to 8.6 seconds after the file broke and let the rest pass in real time, so that the app looks at the
  // file once more inside the ten seconds (at about 9.6) and then after them.
  const sofar = (await page.evaluate(() => Date.now())) - startC.now
  if (sofar < 8600) await page.clock.fastForward(8600 - sofar)
  const samples = await page.evaluate(async () => {
    await window.__t.until(() => window.planfile.file.status.state === 'conflict', 5000, 'state conflict')
    clearInterval(window.sampler)
    return window.samples
  })
  const hit = await look(startC.mark)
  const announced = events(hit.log, 'status').find((e) => e.state === 'conflict')
  // Whatever the load on the machine, the app cannot have seen the broken file before startC.now.
  const inTime = samples.filter(([at]) => at - startC.now < 10000)
  t.ok(inTime.some(([at]) => at - startC.now > 9000) && inTime.every(([, state]) => state === 'linked'), 'c: W2 for ten seconds the app only retries: every sample of the state in that time says linked, also those taken in the tenth second', JSON.stringify(inTime.filter(([at, state]) => state !== 'linked' || at - startC.now > 9000).map(([at, state]) => [at - startC.now, state])))
  t.eq(hit.log.filter((e) => e.at - startC.now < 10000), [], 'c: W2 nothing was announced in those ten seconds: no status change, no error')
  t.eq([hit.status.state, hit.status.dirty, hit.status.saving, hit.status.error && hit.status.error.code], ['conflict', false, false, 'E_NOT_PLANFILE'], 'c: W2 left broken for longer than ten seconds: state conflict, and status.error says the file is not readable')
  t.ok(announced && announced.error === 'E_NOT_PLANFILE', 'c: W2 a status event announced the conflict', JSON.stringify(hit.log))
  t.ok(announced && announced.at - startC.now >= 10000, 'c: W2 the conflict came no sooner than ten seconds after the file broke', announced ? 'after ' + (announced.at - startC.now) + ' ms' : 'never')
  t.eq(states(hit.log), ['conflict'], 'c: the state went from linked straight to conflict, once')
  t.ok(hit.text === brokenC && sameStat(hit.stat, statC) && hit.calls.createWritable === startC.calls.createWritable, 'c: S4 the app did not write on the way into conflict')

  // saving is stopped
  const stopped = await page.evaluate(async () => {
    const p = window.planfile
    const h = window.h
    p.store.tx('local in conflict', (tx) => tx.update(h.card('Alpha').id, { title: 'Alpha, edited in conflict' }))
    const answer = await p.file.saveNow()
    await window.__t.until(() => h.draftText().includes('Alpha, edited in conflict'), 5000).catch(() => {})
    await h.looked(2)
    return answer
  })
  const held = await look(startC.mark)
  t.eq([stopped.state, stopped.dirty], ['conflict', true], 'c: saveNow() in conflict resolves with the status and saves nothing')
  t.ok(held.text === brokenC && sameStat(held.stat, statC) && held.calls.createWritable === startC.calls.createWritable, 'c: W2 saving is stopped: a local change and saveNow() leave the unreadable file alone')
  t.ok(held.draftKeys.length === 1 && held.draft !== null && held.draft.text.includes('Alpha, edited in conflict'), 'c: K1 in conflict the unsaved change is kept as a draft', JSON.stringify(held.draftKeys))
  t.ok(held.calls.getFile >= hit.calls.getFile + 3, 'd: W7 polling continues in conflict', JSON.stringify([hit.calls, held.calls]))
  t.eq([held.status.state, states(held.log).filter((s) => s !== 'conflict'), events(held.log, 'error').map((e) => e.code)], ['conflict', [], ['E_NOT_PLANFILE']], 'c: the conflict is reported once (one error event), not again on every poll')

  // ---- d. leaving conflict, way 1: the outside writer restores a valid file (W7, W5) ----
  const restored = writerSave(goodC, (w) => {
    w.set('Gamma', 'due', '2027-04-01')
    w.addCard('Outside, after the conflict')
  })
  await page.evaluate(async (text) => {
    await window.h.outside(text)
    await window.__t.until(() => window.planfile.file.status.state === 'linked', 5000, 'state linked again')
    await window.__t.saved()
  }, restored)
  const healed = await look(startC.mark)
  const healedStates = states(healed.log)
  t.eq(settled(healed.status), ['linked', false, false, null], 'd: W7 a readable file ends the conflict: linked, clean, no error')
  t.ok(healedStates.indexOf('linked') > healedStates.indexOf('conflict') && !healedStates.slice(healedStates.indexOf('linked')).includes('conflict'), 'd: W7 a status event announced linked after conflict', JSON.stringify(healedStates))
  t.eq(events(healed.log.slice(held.log.length), 'change').map((e) => e.origin).filter((o) => o === 'external'), ['external'], 'd: W5 the restored file was merged as one change with origin external')
  t.ok(healed.titles.includes('Outside, after the conflict') && cardIn(healed.text, 'Gamma').due === '2027-04-01', 'd: W5 the outside writer\'s change is in the store and in the file', JSON.stringify(healed.titles))
  t.ok(titlesIn(healed.text).includes('Alpha, edited in conflict') && extractDataText(healed.text) === healed.memory, 'd: the change made during the conflict was saved into the restored file')
  t.eq([healed.draftKeys, healed.journal], [[], 0], 'd: K2 the draft is gone; nothing was discarded')

  // ---- g. valid HTML, valid JSON, another format: unreadable as a workspace (10.2, W2) ----
  // First the file gets another build of the app around the same data (W3). From here on the shell of the base is
  // not the running app's, so in part e only a canonical render, and no splice, can give the running app back.
  const OTHER_BUILD = '0.0.9+0123456789ab'
  const beforeG = await current()
  const otherApp = beforeG.replace('content="' + app.build + '"', 'content="' + OTHER_BUILD + '"').replace('<style id="planfile-css">', '<style id="planfile-css">/* another build */')
  if (extractParts(otherApp).build !== OTHER_BUILD || extractDataText(otherApp) !== extractDataText(beforeG)) throw new Error('test bug: the other build is not the same data in another shell')
  const startW3 = await look()
  await page.evaluate(async (text) => {
    await window.h.outside(text)
    await window.__t.until(() => window.h.log.some((e) => e.ev === 'app-changed'), 5000, 'app-changed')
    await window.h.looked(1)
  }, otherApp)
  const rebased = await look(startW3.mark)
  t.eq([events(rebased.log, 'app-changed').map((e) => e.build), settled(rebased.status), rebased.text === otherApp, rebased.calls.createWritable - startW3.calls.createWritable], [[OTHER_BUILD], ['linked', false, false, null], true, 0], 'W3 another build of the app around the same data: app-changed, still linked and clean, nothing written')
  const goodG = await current()
  const foreignData = '{"format":"something","schema":1,"docId":' + JSON.stringify(begun.docId) + ',"records":[{"id":"ws","type":"workspace"}],"quarantine":[]}'
  // a complete, valid page that is not this app: only a canonical render can turn it back into a Planfile file
  const foreign = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Something else</title>\n</head>\n<body>\n<script type="application/json" id="planfile-data">\n' + foreignData + '\n' + CLOSE + '\n</body>\n</html>\n'
  if (unreadable(foreign) !== 'E_NOT_PLANFILE' || JSON.parse(extractDataText(foreign)).format !== 'something') throw new Error('test bug: the foreign file is ' + unreadable(foreign))
  const startG = await look()
  const statG = await page.evaluate(async (text) => {
    const stat = await window.h.outside(text)
    await window.h.looked(1)
    return stat
  }, foreign)
  const duringG = await look(startG.mark)
  t.ok(duringG.status.state === 'linked' && duringG.log.length === 0 && duringG.text === foreign && duringG.calls.createWritable === startG.calls.createWritable, 'g: W2 a data block of another format is treated like a half-written file: linked, silent, not written', JSON.stringify([duringG.status, duringG.log]))
  const sofarG = (await page.evaluate(() => Date.now())) - startG.now
  if (sofarG < 8600) await page.clock.fastForward(8600 - sofarG) // as in part c: the tenth second passes in real time
  await page.evaluate(() => window.__t.until(() => window.planfile.file.status.state === 'conflict', 5000, 'state conflict'))
  const hitG = await look(startG.mark)
  const announcedG = events(hitG.log, 'status').find((e) => e.state === 'conflict')
  t.eq([hitG.status.state, hitG.status.error && hitG.status.error.code], ['conflict', 'E_NOT_PLANFILE'], 'g: 10.2 after ten seconds a file of another format is a conflict: it cannot be read as a workspace')
  t.ok(announcedG && announcedG.at - startG.now >= 10000, 'g: W2 no sooner than ten seconds after it appeared', announcedG ? 'after ' + (announcedG.at - startG.now) + ' ms' : 'never')
  t.ok(hitG.text === foreign && sameStat(hitG.stat, statG) && hitG.calls.createWritable === startG.calls.createWritable, 'g: S4 the app did not write into the foreign file')

  // ---- e. leaving conflict, way 2: overwrite() (W7) ----
  const over = await page.evaluate(async () => {
    const p = window.planfile
    const h = window.h
    p.store.tx('local in conflict', (tx) => tx.create('card', { list: h.card('Gamma').list, title: 'Made in conflict' }))
    const before = { content: p.store.contentKey(), rev: p.store.data().rev, snapshots: await p.file.snapshots(), dirty: p.file.status.dirty }
    const answer = await p.file.overwrite()
    const snapshots = await p.file.snapshots()
    const kept = snapshots.find((s) => s.reason === 'overwrite')
    return { before, answer, snapshots, kept: kept || null, keptText: kept ? await h.snapshotText(kept.id) : null, content: p.store.contentKey() }
  })
  const fixed = await look(startG.mark)
  const fixedData = dataOf(fixed.text)
  const fixedStates = states(fixed.log)
  t.eq([over.before.dirty, settled(over.answer)], [true, ['linked', false, false, null]], 'e: W7 overwrite() resolves with the status: linked, clean, no error')
  t.ok(fixedStates.lastIndexOf('linked') > fixedStates.indexOf('conflict') && fixed.status.state === 'linked', 'e: W7 a status event announced linked after the conflict', JSON.stringify(fixedStates))
  t.eq(unreadable(fixed.text), null, 'e: W7 the file is a valid Planfile file again')
  t.ok(fixed.text === canonical(extractDataText(fixed.text)), 'e: W7 the file is exactly the canonical render (6.2) of the running app and the data text', 'lengths ' + fixed.text.length + ' / ' + canonical(extractDataText(fixed.text)).length)
  t.eq([extractParts(fixed.text).build, extractParts(fixed.text).title], [app.build, WORKSPACE], 'e: W7 the app in the file is the running app, not the other build the file held before; the title is the workspace name')
  t.ok(extractDataText(fixed.text) === fixed.memory && over.content === over.before.content, 'e: W7 the data in the file is the data in memory, which overwrite() did not change')
  t.ok(titlesIn(fixed.text).includes('Made in conflict') && titlesIn(fixed.text).includes('Outside, after the conflict'), 'e: W7 that includes the change made during the conflict', JSON.stringify(titlesIn(fixed.text)))
  t.eq([fixedData.rev, fixedData.docId], [over.before.rev + 1, begun.docId], 'e: F13 the overwrite is a save: rev is one more; the docId is the workspace\'s')
  t.eq([over.snapshots.filter((s) => s.reason === 'overwrite').length, over.before.snapshots.filter((s) => s.reason === 'overwrite').length], [1, 0], 'e: W7 file.snapshots() shows one new snapshot, taken for the overwrite')
  t.ok(over.kept && over.kept.docId === begun.docId && over.kept.size === foreignData.length && over.keptText === foreignData, 'e: W7 the snapshot holds the unreadable text', JSON.stringify(over.kept))
  t.ok(over.kept && over.kept.at <= fixedData.savedAt, 'e: W7 the snapshot was taken first, before the file was written', JSON.stringify([over.kept && over.kept.at, fixedData.savedAt]))
  t.eq(fixed.draftKeys, [], 'e: K2 the overwrite saved everything, so no draft is left')

  // boots with the same data
  const published = await publish(page, b.server)
  const fresh = await openApp(await b.newContext(), '/planfile.html')
  const booted = await fresh.evaluate(() => {
    const p = window.planfile
    return { status: p.file.status, build: p.build, memory: p.core.serializeData(p.store.data()), titles: p.store.list('card').map((c) => c.title), problems: p.store.problems.length, title: document.title }
  })
  t.ok(published === fixed.text && booted.memory === fixed.memory, 'e: W7 the overwritten file, opened in a fresh context, boots with the same data')
  t.eq([booted.build, booted.title, booted.problems, booted.titles.length], [app.build, WORKSPACE, 0, fixed.titles.length], 'e: the fresh page runs the same build and shows the same cards, with no problems')
  t.eq([settled(booted.status), fresh.errors], [['unlinked', false, false, null], []], 'e: the fresh page is clean and has no console errors')

  // and saving in place works again
  await page.evaluate(async () => {
    const p = window.planfile
    p.store.tx('after', (tx) => tx.update(window.h.card('Made in conflict').id, { title: 'Saved after the overwrite' }))
    await window.__t.saved()
  })
  const going = await look(fixed.mark)
  t.ok(titlesIn(going.text).includes('Saved after the overwrite') && going.calls.createWritable === fixed.calls.createWritable + 1 && going.text === canonical(extractDataText(going.text)), 'e: after overwrite() the next change is saved in place as usual')

  // ---- e, continued: "if storage allows" (W7, K5). With IndexedDB switched off the overwrite still repairs the file ----
  const bare = await openApp(await b.newContext(), '/planfile.html', {
    init: () => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('IndexedDB is switched off for this test', 'SecurityError')
      }
      window.unavailable = 0
      let held
      Object.defineProperty(window, 'planfile', {
        configurable: true,
        get: () => held,
        set: (value) => {
          held = value
          if (value && value.on) value.on('storage-unavailable', () => window.unavailable++)
        },
      })
    },
  })
  const unkept = await bare.evaluate(async ({ text, name }) => {
    const p = window.planfile
    const __t = window.__t
    await __t.seed(name, text)
    await __t.link(name)
    p.store.tx('local', (tx) => tx.create('card', { list: p.store.list('list')[0].id, title: 'Made without storage' }))
    await __t.saved()
    const good = await __t.read(name)
    await __t.write(name, good.slice(0, 1500))
    await __t.sleep(1500) // the app has looked at the truncated file by now
    const state = p.file.status.state
    const answer = await p.file.overwrite()
    return { state, answer, snapshots: await p.file.snapshots(), text: await __t.read(name), memory: p.core.serializeData(p.store.data()), unavailable: window.unavailable }
  }, { text: published, name: FILE })
  t.eq([unkept.state, settled(unkept.answer)], ['linked', ['linked', false, false, null]], 'e: W7 without browser storage overwrite() still resolves linked and clean')
  t.ok(unkept.text === canonical(extractDataText(unkept.text)) && extractDataText(unkept.text) === unkept.memory && titlesIn(unkept.text).includes('Made without storage'), 'e: W7 "if storage allows": the unreadable file is repaired even though no snapshot could be kept')
  t.eq([unkept.snapshots, unkept.unavailable, bare.errors], [[], 1, []], 'e: K5 no snapshot is listed, storage-unavailable was emitted once, and there is no console error')

  // ---- f. overwrite() outside the conflict state ----
  // The spec (W7) does not restrict overwrite() to `conflict`. As built it is allowed whenever a file is linked
  // and rejects with E_STATE when there is no file to write.
  const startF = await look()
  const plain = await page.evaluate(async () => {
    const p = window.planfile
    const before = (await p.file.snapshots()).length
    const answer = await p.file.overwrite()
    return { answer, added: (await p.file.snapshots()).length - before }
  })
  const afterF = await look(startF.mark)
  t.eq(settled(plain.answer), ['linked', false, false, null], 'f: overwrite() while linked to a readable file is allowed and leaves the state linked')
  t.eq([afterF.calls.createWritable, dataOf(afterF.text).rev, plain.added], [startF.calls.createWritable + 1, dataOf(startF.text).rev + 1, 0], 'f: it writes once even though nothing was unsaved (rev + 1), and snapshots nothing: the file was readable and known')
  t.ok(afterF.text === canonical(extractDataText(afterF.text)) && extractDataText(afterF.text) === afterF.memory && afterF.memory.length > 0, 'f: the file is the canonical render of the data in memory')
  t.eq(trouble(afterF.log), [], 'f: no conflict and no error on the way')

  // linked, the file unreadable, but not for ten seconds yet: overwrite() repairs it without waiting for conflict
  const goodF = await current()
  const brokenF = goodF.slice(0, 2000)
  if (unreadable(brokenF) !== 'no data block') throw new Error('test bug: the truncated file is ' + unreadable(brokenF))
  const startF2 = await look()
  const early = await page.evaluate(async (text) => {
    const p = window.planfile
    const h = window.h
    await h.outside(text)
    await h.looked(1)
    const state = p.file.status.state
    const answer = await p.file.overwrite()
    const kept = (await p.file.snapshots()).find((s) => s.reason === 'overwrite')
    return { state, answer, kept, keptText: await h.snapshotText(kept.id) }
  }, brokenF)
  const afterF2 = await look(startF2.mark)
  t.eq([early.state, settled(early.answer), trouble(afterF2.log)], ['linked', ['linked', false, false, null], []], 'f: overwrite() while the file has been broken for less than ten seconds is allowed; the state never leaves linked')
  t.ok(afterF2.text === canonical(extractDataText(afterF2.text)) && extractDataText(afterF2.text) === afterF2.memory && titlesIn(afterF2.text).includes('Saved after the overwrite'), 'f: W7 it repairs the truncated file: the canonical render of the data in memory')
  t.ok(early.kept.size === brokenF.length && early.keptText === brokenF, 'f: W7 the snapshot of a file without a data block is the whole unreadable text', JSON.stringify(early.kept))

  // no file at all
  const refused = await fresh.evaluate(async () => {
    try {
      await window.planfile.file.overwrite()
      return 'resolved'
    } catch (err) {
      return err && err.code
    }
  })
  t.eq([refused, await fresh.evaluate(() => window.planfile.file.status.state)], ['E_STATE', 'unlinked'], 'f: overwrite() with no file linked rejects with E_STATE')

  const end = await look()
  t.eq(events(end.log, 'storage-unavailable'), [], 'K5 browser storage worked throughout: drafts and snapshots were really kept')
  t.eq(page.errors, [], 'a half-written file is not a console error')
} catch (err) {
  t.ok(false, 'the half-written test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
