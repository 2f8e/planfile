// M6: the rules the watching of a file leans on, one group of assertions per rule (second half of
// m6-watch-rules.test.mjs).
//   R3   a new random client id for each page load, never starting with `0`; adopted outside edits carry `0ext`
//   R2   after loading stamps that are ahead of the wall clock, local stamps are still the newest
//   R4   a stamp more than 24 hours ahead is accepted and reported through `clock-skew`, at boot and on a merge
//   K5   browser storage is best effort: without IndexedDB, without localStorage, without both
//   K6   change detection is synchronous and never needs crypto.subtle
// The status and the events themselves (10.2 and 15) are in m6-watch-rules-3.test.mjs.
// Events raised during boot are held and delivered right after `ready` (docs/INTERNALS.md), before
// planfile.whenReady resolves, so a listener that wants them hooks window.planfile in `init`.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { SEED_STAMP, makeStamp, stampClient, stampCounter, stampTime } from '../../src/core/clock.js'
import { extractDataText, parseDataText, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-watch-rules-2')
const html = distText()
const FILE = 'planfile.html'
const HOUR = 3600000
const EVENTS = ['ready', 'change', 'status', 'error', 'conflict', 'app-changed', 'reload-required', 'draft-found', 'clock-skew', 'storage-unavailable']
const CLIENT = /^[1-9a-z][0-9a-z]{3}$/

const dataOf = (text) => parseDataText(extractDataText(text))
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error('the text to replace is not there: ' + from)
  return text.replace(from, to)
}
const settled = (s) => [s.state, s.dirty, s.saving, s.error]
const CLEAN = ['linked', false, false, null]

// Runs in the page before any page script: hears every event from the moment window.planfile exists.
function hook(options) {
  const names = options.events
  window.heard = [] // [event, payload as plain data]
  window.unhandled = []
  window.addEventListener('unhandledrejection', (e) => window.unhandled.push(String((e.reason && e.reason.message) || e.reason)))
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
      for (const name of names) value.on(name, (payload) => window.heard.push([name, plain(name, payload)]))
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
const notices = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-test="notice-event"]')).map((el) => el.textContent))

/**
 * A saved workspace written by client `futr` whose stamps lie `aheadMs` in the future of this machine's clock.
 * With `onlyHlc` the records are a minute old and only the header's `hlc` is ahead.
 */
function fileAhead(aheadMs, docId, { onlyHlc = false } = {}) {
  const now = Date.now()
  const old = makeStamp(now - 60000, 0, 'past')
  const made = onlyHlc ? old : makeStamp(now + aheadMs, 0, 'futr')
  const titled = onlyHlc ? makeStamp(now - 50000, 0, 'past') : makeStamp(now + aheadMs + 5, 3, 'futr')
  const hlc = makeStamp(now + aheadMs + 10, 7, 'futr')
  const records = [
    { id: 'ws', type: 'workspace', name: 'Ahead', cardSeq: 1, c: SEED_STAMP, fu: { name: made, cardSeq: made } },
    { id: 'b_ahead', type: 'board', name: 'Board', pos: 'a0', c: made },
    { id: 'l_ahead', type: 'list', board: 'b_ahead', name: 'List', pos: 'a0', c: made },
    { id: 'c_ahead', type: 'card', list: 'l_ahead', num: 1, pos: 'a0', title: 'Written ahead', c: made, fu: { title: titled } },
  ].map(canonRecord)
  const data = { format: 'planfile', schema: SCHEMA, docId, rev: 3, savedAt: new Date(now).toISOString(), savedBy: 'futr', hlc, records, quarantine: [] }
  return { text: fileWith(html, data), data, hlc, stamps: [made, titled, hlc] }
}

/** `text` as another Planfile writer leaves it after adding one card stamped `aheadMs` in the future. */
function writtenAhead(text, client, aheadMs, id, title, pos) {
  const data = dataOf(text)
  const stamp = makeStamp(Date.now() + aheadMs, 0, client)
  const ws = data.records.find((r) => r.id === 'ws')
  ws.cardSeq += 1
  ws.fu = { ...ws.fu, cardSeq: stamp }
  data.records.push({ id, type: 'card', list: data.records.find((r) => r.type === 'list').id, num: ws.cardSeq, pos, title, c: stamp })
  const out = { ...data, rev: data.rev + 1, savedAt: new Date().toISOString(), savedBy: client, hlc: stamp, records: data.records.map(canonRecord) }
  return { text: spliceFile(text, serializeData(out), titleOf(out)), stamp }
}

// In the page: link a fake handle holding `html` and save a small workspace into it.
const linkFake = async ({ html, name }) => {
  const p = window.planfile
  window.fake = window.__t.fake(name, html)
  await p.file.link(window.fake)
  window.ids = p.store.tx('setup', (tx) => {
    const board = tx.create('board', { name: 'Board' })
    const list = tx.create('list', { board, name: 'List' })
    return { board, list, card: tx.create('card', { list, title: 'A card' }) }
  })
  await window.__t.saved()
  return window.fake.text
}

const b = await launch()
/** A new context that boots the pristine built file. */
const fresh = () => {
  b.server.put('/planfile.html', html)
  return b.newContext()
}

try {
  // =====================================================================================================
  // R3: client ids
  // =====================================================================================================
  {
    const ctx = await fresh()
    const loads = []
    let page = null
    for (let load = 1; load <= 3; load++) {
      if (page) {
        await publish(page, b.server) // a reload boots from what was saved (spec 16.1)
        await page.close()
      }
      page = await openApp(ctx, '/planfile.html')
      loads.push(await page.evaluate(async ({ html, name, load }) => {
        const p = window.planfile
        const out = { atBoot: p.file.status.state }
        if (load === 1) {
          await window.__t.seed(name, html)
          await window.__t.link(name)
        }
        const card = p.store.tx('add', (tx) => {
          const lists = p.store.list('list')
          const list = lists.length ? lists[0].id : tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' })
          return tx.create('card', { list, title: 'Made by load ' + load })
        })
        p.store.tx('retitle', (tx) => tx.update(card, { title: 'Load ' + load + ', retitled' }))
        await window.__t.saved()
        const disk = window.__t.dataOf(await window.__t.read(name))
        const rec = disk.records.find((r) => r.id === card)
        out.card = card
        out.clients = [p.store.get(card).c.slice(11), p.store.get(card).fu.title.slice(11), rec.c.slice(11), rec.fu.title.slice(11), disk.hlc.slice(11), disk.savedBy]
        out.earlier = disk.records.filter((r) => r.type === 'card').map((r) => r.c.slice(11))
        return out
      }, { html, name: FILE, load }))
    }
    const ids = loads.map((load) => load.clients[5])
    t.ok(loads.every((load) => load.clients.every((id) => id === load.clients[5])), 'R3 every stamp a page issues (c, fu, the header hlc) ends with that page\'s client id, which is the file\'s savedBy', JSON.stringify(loads.map((load) => load.clients)))
    t.ok(ids.every((id) => CLIENT.test(id)), 'R3 the client id is 4 characters of [0-9a-z] and never starts with the reserved 0', JSON.stringify(ids))
    t.ok(new Set(ids).size >= 2, 'R3 each page load has a fresh random client id (at least 2 distinct in 3 loads; ' + new Set(ids).size + ' here)', JSON.stringify(ids))
    t.eq([loads[1].atBoot, loads[2].atBoot], ['linked', 'linked'], 'P1 each reload linked its remembered file again without being asked')
    t.eq(loads[2].earlier.slice().sort(), ids.slice().sort(), 'R3 the file keeps each load\'s own stamps: three cards, made by the three clients')

    // ---- adopted outside edits carry 0ext ----
    const text = await page.evaluate((name) => window.__t.read(name), FILE)
    const listId = dataOf(text).records.find((r) => r.type === 'list').id
    const byHand = swap(swap(text, '"title":"Load 3, retitled"', '"title":"Edited by hand"'), '"records":[\n', '"records":[\n{"id":"c_byhand","type":"card","list":"' + listId + '","title":"Made by hand"},\n')
    const adopted = await page.evaluate(async ({ name, text, card }) => {
      const p = window.planfile
      const before = p.store.get(card)
      await window.__t.write(name, text) // header and stamps untouched: a hand edit (G9)
      await window.__t.until(() => p.store.get(card).title === 'Edited by hand', 4000, 'the hand edit is adopted')
      await window.__t.saved()
      const disk = window.__t.dataOf(await window.__t.read(name))
      const find = (id) => disk.records.find((r) => r.id === id)
      return {
        before: before.fu.title,
        c: [before.c, p.store.get(card).c],
        memory: [p.store.get(card).fu.title, p.store.get('c_byhand').c],
        disk: [find(card).fu.title, find('c_byhand').c],
        savedBy: disk.savedBy,
      }
    }, { name: FILE, text: byHand, card: loads[2].card })
    t.eq(adopted.memory.map(stampClient), ['0ext', '0ext'], 'R3, G10 an adopted outside edit is stamped with client 0ext: the edited field and the record made by hand')
    t.ok(adopted.memory[0] > adopted.before && adopted.c[0] === adopted.c[1], 'G11 the 0ext stamp is newer than the field\'s old stamp; the record\'s own c is untouched')
    t.eq([adopted.disk, adopted.savedBy], [adopted.memory, ids[2]], 'R3 the 0ext stamps reach the file; the save itself is the page\'s (savedBy is its client id, not 0ext)')
    t.eq(page.errors, [], 'R3 no console errors')
  }

  // =====================================================================================================
  // R2: stamps ahead of the wall clock
  // =====================================================================================================
  {
    const ahead = fileAhead(HOUR, 'w_ahead00000000001')
    b.server.put('/ahead.html', ahead.text)
    const ctx = await b.newContext()
    const page = await openApp(ctx, '/ahead.html', { init: hookInit() })
    const r = await page.evaluate(async ({ text, name }) => {
      const p = window.planfile
      const out = { boot: p.file.status, skew: window.heard.filter((e) => e[0] === 'clock-skew').length, wall: Date.now() }
      p.store.tx('retitle', (tx) => tx.update('c_ahead', { title: 'Edited now' }))
      out.title = p.store.get('c_ahead').fu.title
      const made = p.store.tx('add', (tx) => tx.create('card', { list: 'l_ahead', title: 'Made now' }))
      out.made = p.store.get(made).c
      // N4: the original copy with its stamps from the future, merged back in. An older local stamp would lose here.
      out.merge = await p.file.mergeFrom(text)
      out.afterMerge = p.store.get('c_ahead').title
      await window.__t.seed(name, text)
      await window.__t.link(name)
      await window.__t.saved()
      const saved = window.__t.dataOf(await window.__t.read(name))
      out.saved = { hlc: saved.hlc, savedBy: saved.savedBy, title: saved.records.find((x) => x.id === 'c_ahead').title }
      // G9: an outside writer puts that original copy back. The tab merges it and saves its own state again.
      await window.__t.write(name, text)
      await window.__t.until(async () => window.__t.dataOf(await window.__t.read(name)).rev > saved.rev, 5000, 'the tab saves its state back')
      await window.__t.saved()
      const back = window.__t.dataOf(await window.__t.read(name))
      out.back = [back.records.find((x) => x.id === 'c_ahead').title, back.records.filter((x) => x.type === 'card').length, p.store.get('c_ahead').title]
      return out
    }, { text: ahead.text, name: 'ahead.html' })
    t.eq([r.boot.state, r.boot.dirty, r.skew], ['unlinked', false, 0], '(a file stamped one hour ahead boots clean and is no clock skew)')
    t.ok(ahead.stamps.every((stamp) => r.title > stamp), 'R2 after loading a file whose hlc and stamps are one hour ahead, the next local stamp is greater than every stamp in the file', r.title + ' against ' + JSON.stringify(ahead.stamps))
    t.eq([stampTime(r.title) === stampTime(ahead.hlc), stampCounter(r.title) > stampCounter(ahead.hlc), stampTime(r.title) > r.wall + 59 * 60000], [true, true, true], 'R2 its time part is the later of the wall clock and the last stamp seen, and the counter goes up from there')
    t.eq([stampClient(r.title) === r.saved.savedBy, CLIENT.test(stampClient(r.title)), r.made > r.title], [true, true, true], 'R2 the stamp is the page\'s own (its client id), and the following transaction\'s is greater again')
    t.eq([r.merge.changes, r.afterMerge], [0, 'Edited now'], 'R2 merging the future-stamped original back in changes nothing: the local edit is not lost to it')
    t.ok(r.saved.title === 'Edited now' && r.saved.hlc >= r.made, 'R2 the save writes the local edit, and an hlc that covers the new stamps')
    t.eq(r.back, ['Edited now', 2, 'Edited now'], 'R2, G9 the future-stamped original put back from outside does not win either: the tab saves its edit and its new card back')
    await publish(page, b.server, 'ahead.html')
    const reloaded = await openApp(ctx, '/ahead.html')
    const next = await reloaded.evaluate(() => {
      const p = window.planfile
      const hlc = p.store.data().hlc
      p.store.tx('again', (tx) => tx.update('c_ahead', { desc: 'after the reload' }))
      return { title: p.store.get('c_ahead').title, newer: p.store.get('c_ahead').fu.desc > hlc }
    })
    t.eq([next.title, next.newer], ['Edited now', true], 'R2 after a reload the edit is still there and the next stamp is again greater than the file\'s hlc')

    const hlcOnly = fileAhead(HOUR, 'w_ahead00000000002', { onlyHlc: true })
    b.server.put('/ahead-hlc.html', hlcOnly.text)
    const other = await openApp(await b.newContext(), '/ahead-hlc.html')
    const stamp = await other.evaluate(() => {
      const p = window.planfile
      p.store.tx('retitle', (tx) => tx.update('c_ahead', { title: 'Edited now' }))
      return p.store.get('c_ahead').fu.title
    })
    t.ok(stamp > hlcOnly.hlc, 'R2 on load the clock observes the header\'s hlc too: with only hlc ahead, the next stamp is still greater than it', stamp + ' against ' + hlcOnly.hlc)
    t.eq([page.errors, reloaded.errors, other.errors], [[], [], []], 'R2 no console errors')
  }

  // =====================================================================================================
  // R4: clock skew
  // =====================================================================================================
  {
    // ---- at boot ----
    for (const hours of [25, 23]) {
      const made = fileAhead(hours * HOUR, 'w_skew' + hours + '0000000001')
      b.server.put('/skew' + hours + '.html', made.text)
      const page = await openApp(await b.newContext(), '/skew' + hours + '.html', { init: hookInit() })
      const skew = await heardOf(page, 'clock-skew')
      const seen = await page.evaluate(async () => {
        const p = window.planfile
        await window.__t.sleep(300)
        return { title: p.store.get('c_ahead').title, problems: p.store.problems.length, status: p.file.status, order: window.heard.map((e) => e[0]) }
      })
      const shown = (await notices(page)).filter((text) => text.includes('Clock skew'))
      if (hours === 25) {
        t.eq([skew.length, skew[0] && skew[0].stamp], [1, made.hlc], 'R4 loading data with a stamp 25 hours ahead emits clock-skew once, naming the stamp')
        t.ok(skew[0] && !Number.isNaN(Date.parse(skew[0].at)) && stampTime(skew[0].stamp) - Date.parse(skew[0].at) > 24 * HOUR, 'R4 the event says when it was noticed: the stamp is more than 24 hours ahead of that', JSON.stringify(skew))
        t.ok(seen.order.indexOf('ready') !== -1 && seen.order.indexOf('ready') < seen.order.indexOf('clock-skew'), 'R4 the boot-time event is delivered after ready, to a listener hooked in before boot', JSON.stringify(seen.order))
        t.eq([shown.length, shown[0] && shown[0].includes(made.hlc)], [1, true], 'R4 the workbench, which listens from its mount on, shows the boot-time skew as a notice with the stamp')
      } else {
        t.eq([skew, shown], [[], []], 'R4 a stamp 23 hours ahead emits no clock-skew, and no notice')
      }
      t.eq([seen.title, seen.problems, seen.status.state, seen.status.dirty], ['Written ahead', 0, 'unlinked', false], 'R4 ' + hours + ' hours ahead: the data is accepted as it is (nothing quarantined, nothing changed)')
      t.eq(page.errors, [], 'R4 ' + hours + ' hours ahead at boot: no console errors')
    }

    // ---- an outside Planfile writer brings the stamp ----
    const page = await openApp(await fresh(), '/planfile.html', { init: hookInit() })
    const start = await page.evaluate(linkFake, { html, name: FILE })
    const take = (text, id) => page.evaluate(async ({ text, id }) => {
      const p = window.planfile
      window.fake.text = text
      await window.__t.until(() => !!p.store.get(id), 4000, 'the outside card arrives')
      await window.__t.sleep(300)
      return { title: p.store.get(id).title, c: p.store.get(id).c, problems: p.store.problems.length, status: p.file.status, text: window.fake.text }
    }, { text, id })
    const near = writtenAhead(start, 'near', 23 * HOUR, 'c_near', '23 hours ahead', 'a5')
    const afterNear = await take(near.text, 'c_near')
    t.eq([await heardOf(page, 'clock-skew'), afterNear.title, afterNear.c], [[], '23 hours ahead', near.stamp], 'R4 an outside write with a stamp 23 hours ahead is merged without a clock-skew event')
    const far = writtenAhead(afterNear.text, 'farr', 25 * HOUR, 'c_far', '25 hours ahead', 'a6')
    const afterFar = await take(far.text, 'c_far')
    const skew = await heardOf(page, 'clock-skew')
    t.eq([skew.length, skew[0] && skew[0].stamp], [1, far.stamp], 'R4 an outside write carrying a stamp 25 hours ahead emits clock-skew once, naming the stamp')
    t.ok(skew[0] && !Number.isNaN(Date.parse(skew[0].at)) && stampTime(skew[0].stamp) - Date.parse(skew[0].at) > 24 * HOUR, 'R4 the detail is useful: the stamp, and the time it was noticed, more than 24 hours earlier', JSON.stringify(skew))
    t.eq([afterFar.title, afterFar.c, afterFar.problems, settled(afterFar.status), afterFar.text === far.text], ['25 hours ahead', far.stamp, 0, CLEAN, true], 'R4 the skewed data is accepted either way: merged, nothing quarantined, nothing written back')
    t.ok((await notices(page)).some((text) => text.includes('Clock skew') && text.includes(far.stamp)), 'R4 the workbench shows the skew as a notice')
    const local = await page.evaluate(async () => {
      const p = window.planfile
      p.store.tx('edit', (tx) => tx.update('c_far', { title: 'Edited here' }))
      await window.__t.saved()
      return { stamp: p.store.get('c_far').fu.title, onDisk: window.__t.dataOf(window.fake.text).records.find((r) => r.id === 'c_far').title }
    })
    t.ok(local.stamp > far.stamp && local.onDisk === 'Edited here', 'R2 after that merge a local edit is still stamped later than the skewed stamp, and is saved', local.stamp + ' against ' + far.stamp)
    t.eq((await heardOf(page, 'clock-skew')).length, 1, 'R4 the skew is reported once, not again for the edits that follow')
    t.eq(page.errors, [], 'R4 outside writer: no console errors')

    // ---- a hand edit brings the stamp ----
    const hand = await openApp(await fresh(), '/planfile.html', { init: hookInit() })
    const saved = await hand.evaluate(linkFake, { html, name: FILE })
    const handStamp = makeStamp(Date.now() + 25 * HOUR, 0, 'hand')
    const listId = dataOf(saved).records.find((r) => r.type === 'list').id
    const edited = swap(saved, '"records":[\n', '"records":[\n{"id":"c_hand","type":"card","list":"' + listId + '","title":"By hand, 25 hours ahead","c":"' + handStamp + '"},\n')
    const got = await hand.evaluate(async (text) => {
      const p = window.planfile
      window.fake.text = text
      await window.__t.until(() => !!p.store.get('c_hand'), 4000, 'the hand-made card arrives')
      await window.__t.saved()
      return { c: p.store.get('c_hand').c, problems: p.store.problems.length }
    }, edited)
    const handSkew = await heardOf(hand, 'clock-skew')
    t.eq([handSkew.length, handSkew[0] && stampTime(handSkew[0].stamp) === stampTime(handStamp), got.c, got.problems], [1, true, handStamp, 0], 'R4 a hand edit that carries a stamp 25 hours ahead is adopted, and reported through clock-skew as well')
    t.eq(hand.errors, [], 'R4 hand edit: no console errors')
  }

  // =====================================================================================================
  // K5: browser storage is best effort
  // =====================================================================================================
  {
    const noIndexedDB = () => Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined })
    const openThrows = () => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('storage is disabled', 'SecurityError')
      }
    }
    const noLocalStorage = () => Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('storage is disabled', 'SecurityError')
      },
    })
    const localCallsThrow = () => {
      for (const method of ['getItem', 'setItem', 'removeItem', 'key', 'clear']) {
        Storage.prototype[method] = () => {
          throw new DOMException('storage is disabled', 'SecurityError')
        }
      }
    }
    const CONFIGS = [
      { label: 'indexedDB removed', name: 'k5-a.html', breakers: [[noIndexedDB]], idb: false, local: true },
      { label: 'indexedDB.open throws', name: 'k5-b.html', breakers: [[openThrows]], idb: false, local: true },
      { label: 'localStorage throws on every access', name: 'k5-c.html', breakers: [[noLocalStorage]], idb: true, local: false },
      { label: 'every localStorage call throws', name: 'k5-e.html', breakers: [[localCallsThrow]], idb: true, local: false },
      { label: 'all storage broken at once', name: 'k5-d.html', breakers: [[openThrows], [noIndexedDB], [noLocalStorage]], idb: false, local: false },
    ]
    // In the page, first load: boot, edit, link, save.
    const firstLoad = async ({ html, name }) => {
      const p = window.planfile
      const works = (fn) => {
        try {
          fn()
          return true
        } catch (err) {
          return false
        }
      }
      const drafts = () => {
        try {
          window.localStorage.getItem('k5-probe')
          return Object.keys(window.localStorage).filter((key) => key.startsWith('planfile:draft:')).length
        } catch (err) {
          return null
        }
      }
      const out = { idb: works(() => window.indexedDB.open('k5-probe')), local: works(() => window.localStorage.getItem('k5-probe')), boot: p.file.status.state }
      const list = p.store.tx('edit while unlinked', (tx) => {
        const made = tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' })
        tx.create('card', { list: made, title: 'Made while unlinked' })
        return made
      })
      out.dirty = p.file.status.dirty
      await window.__t.sleep(1300) // K1: the draft is written at most once a second
      out.drafted = drafts()
      await window.__t.seed(name, html)
      out.link = (await window.__t.link(name)).state // 10.3 row 3, and a save because the workspace is dirty
      await window.__t.saved()
      p.store.tx('edit while linked', (tx) => tx.create('card', { list, title: 'Made while linked' }))
      out.dirtyAgain = p.file.status.dirty
      await window.__t.saved()
      out.undrafted = drafts()
      out.snapshots = (await p.file.snapshots()).length
      out.memory = p.core.serializeData(p.store.data())
      out.onDisk = p.core.extractDataText(await window.__t.read(name)) === out.memory
      out.status = p.file.status
      out.storage = window.heard.filter((e) => e[0] === 'storage-unavailable').map((e) => e[1])
      out.unhandled = window.unhandled.slice()
      out.notice = Array.from(document.querySelectorAll('[data-test="notice-event"]')).filter((el) => el.textContent.includes('storage is unavailable')).length
      return out
    }
    // In the page, after a reload from the published file.
    const secondLoad = async (name) => {
      const p = window.planfile
      const out = { state: p.file.status.state, dirty: p.file.status.dirty, memory: p.core.serializeData(p.store.data()), draft: p.file.draft }
      out.cards = p.store.list('card').map((c) => c.title)
      if (out.state !== 'linked') out.relinked = (await window.__t.link(name)).state
      p.store.tx('after the reload', (tx) => tx.update('ws', { name: 'After the reload' }))
      await window.__t.saved()
      out.name = window.__t.dataOf(await window.__t.read(name)).records.find((r) => r.id === 'ws').name
      out.storage = window.heard.filter((e) => e[0] === 'storage-unavailable').length
      out.drafts = window.heard.filter((e) => e[0] === 'draft-found').length
      out.unhandled = window.unhandled.slice()
      return out
    }
    const results = await Promise.all(CONFIGS.map(async (config) => {
      b.server.put('/' + config.name, html)
      const ctx = await b.newContext()
      const init = hookInit({}, ...config.breakers)
      const page = await openApp(ctx, '/' + config.name, { init })
      const first = await page.evaluate(firstLoad, { html, name: config.name })
      await publish(page, b.server, config.name)
      const errors = page.errors.slice()
      await page.close()
      const again = await openApp(ctx, '/' + config.name, { init })
      const second = await again.evaluate(secondLoad, config.name)
      return { first, second, errors: errors.concat(again.errors) }
    }))
    CONFIGS.forEach((config, i) => {
      const { first, second, errors } = results[i]
      const n = (text) => 'K5 ' + config.label + ': ' + text
      t.eq([first.idb, first.local], [config.idb, config.local], n('(the storage really is broken as set up)'))
      t.eq([first.boot, first.dirty, first.link, first.dirtyAgain, settled(first.status), first.onDisk], ['unlinked', true, 'linked', true, CLEAN, true], n('the app boots, edits, links and saves: the file holds the data in memory'))
      t.eq([first.storage.length, typeof (first.storage[0] && first.storage[0].message), first.notice], [1, 'string', 1], n('storage-unavailable is emitted exactly once in the page load, with a message'))
      t.eq([second.memory === first.memory, second.cards, second.dirty, second.draft, second.drafts], [true, ['Made while unlinked', 'Made while linked'], false, null, 0], n('a reload from the saved file holds the same data, clean, with no draft left over'))
      if (config.idb) t.eq([second.state, first.snapshots >= 1], ['linked', true], n('IndexedDB still works: the handle is remembered and snapshots are kept'))
      else t.eq([second.state, second.relinked, first.snapshots], ['unlinked', 'linked', 0], n('the link is for the session only: after the reload the file is unlinked, and links again when asked; no snapshots'))
      if (config.local) t.eq([first.drafted, first.undrafted], [1, 0], n('localStorage still works: the unlinked edit was drafted there, and the save removed the draft (K1, K2)'))
      else t.eq([first.drafted, first.undrafted], [null, null], n('(no localStorage to hold a draft)'))
      t.eq([second.name, second.storage], ['After the reload', 1], n('the reloaded page saves too, and emits storage-unavailable exactly once itself'))
      t.eq([errors, first.unhandled, second.unhandled], [[], [], []], n('no console errors and no unhandled rejections'))
    })

    // the control: with storage working, nothing is reported
    const healthy = await openApp(await fresh(), '/planfile.html', { init: hookInit() })
    await healthy.evaluate(async ({ html, name }) => {
      const p = window.planfile
      p.store.tx('edit', (tx) => tx.update('ws', { name: 'Healthy' }))
      await window.__t.sleep(1300)
      await window.__t.seed(name, html)
      await window.__t.link(name)
      await window.__t.saved()
    }, { html, name: FILE })
    t.eq([await heardOf(healthy, 'storage-unavailable'), healthy.errors], [[], []], 'K5 with working storage the same cycle emits no storage-unavailable')
  }

  // =====================================================================================================
  // K6: change detection is synchronous and does not use crypto.subtle
  // =====================================================================================================
  {
    const noSubtle = () => {
      window.subtleReads = 0
      Object.defineProperty(Crypto.prototype, 'subtle', {
        configurable: true,
        get() {
          window.subtleReads++
          return undefined
        },
      })
    }
    b.server.put('/k6.html', html)
    const ctx = await b.newContext()
    const init = hookInit({}, [noSubtle])
    const page = await openApp(ctx, '/k6.html', { init })
    const first = await page.evaluate(async () => {
      const p = window.planfile
      const dirty = () => p.file.status.dirty
      const ticks = [dirty()]
      p.store.tx('nothing', (tx) => tx.update('ws', { name: null })) // T2: changes nothing
      ticks.push(dirty())
      p.store.tx('name', (tx) => tx.update('ws', { name: 'K6' }))
      ticks.push(dirty()) // the same tick: nothing was awaited
      const key = 'planfile:draft:new:' + location.href
      const draft = JSON.parse(await window.__t.until(() => localStorage.getItem(key), 4000, 'K1 the draft'))
      return { ticks, baseHash: [typeof draft.baseHash, String(draft.baseHash).length > 0], drafted: draft.text.includes('"name":"K6"'), reads: window.subtleReads }
    })
    t.eq(first.ticks, [false, false, true], 'K6 file.status.dirty is right in the same tick: false at boot, false after a transaction that changed nothing, true after one that did')
    t.eq([first.baseHash, first.drafted], [['string', true], true], 'K6, K1 the draft carries the hash of its base, made synchronously')
    await page.close()

    const again = await openApp(ctx, '/k6.html', { init })
    const second = await again.evaluate(async ({ html, name }) => {
      const p = window.planfile
      const dirty = () => p.file.status.dirty
      const out = { found: window.heard.filter((e) => e[0] === 'draft-found').map((e) => e[1]), draft: p.file.draft }
      const ticks = [dirty()]
      await p.file.restoreDraft()
      ticks.push(dirty()) // true: the draft's change is in memory
      await window.__t.seed(name, html)
      await window.__t.link(name)
      await window.__t.saved()
      ticks.push(dirty()) // false
      out.draftLeft = localStorage.getItem('planfile:draft:new:' + location.href)
      const card = p.store.tx('fill', (tx) => tx.create('card', { list: tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' }), title: 'K6 card' }))
      ticks.push(dirty()) // true, the same tick
      await window.__t.saved()
      ticks.push(dirty()) // false
      // an outside change: a hand edit
      const saved = await window.__t.read(name)
      await window.__t.write(name, saved.replace('"title":"K6 card"', '"title":"K6 card, edited outside"'))
      await window.__t.until(() => p.store.get(card).title === 'K6 card, edited outside', 4000, 'the outside edit is merged')
      await window.__t.saved()
      ticks.push(dirty()) // false
      // the same content in another layout: recognised as no change (W3)
      const now = await window.__t.read(name)
      const dataText = p.core.extractDataText(now)
      const pretty = now.replace(dataText, () => JSON.stringify(JSON.parse(dataText), null, 2))
      await window.__t.write(name, pretty)
      const written = await window.__t.stat(name)
      await window.__t.sleep(1500)
      const later = await window.__t.stat(name)
      out.layout = [pretty !== now, (await window.__t.read(name)) === pretty, later.lastModified === written.lastModified, dirty()]
      out.ticks = ticks
      out.title = p.store.get(card).title
      out.name = p.store.get('ws').name
      out.status = p.file.status
      out.reads = window.subtleReads
      out.subtle = typeof crypto.subtle
      out.unhandled = window.unhandled.slice()
      return out
    }, { html, name: 'k6.html' })
    t.eq([second.found.length, second.found[0] && second.found[0].baseMatches, second.draft && second.draft.baseMatches], [1, true, true], 'K6, K3 after a reload the draft is found and its base hash matches the file\'s, without crypto.subtle')
    t.eq(second.ticks, [false, true, false, true, false, false], 'K6 dirty follows a full cycle at once: draft restored, linked and saved, edited, saved, outside change merged and saved')
    t.eq([second.name, second.title, second.draftLeft, settled(second.status)], ['K6', 'K6 card, edited outside', null, CLEAN], 'K6 the cycle did its work: the draft is restored and then removed by the save, the outside edit is in')
    t.eq(second.layout, [true, true, true, false], 'K6, W3 the same content in another layout is recognised as no change: not dirty, nothing written')
    t.eq([first.reads, second.reads, second.subtle], [0, 0, 'undefined'], 'K6 crypto.subtle is gone and was never even looked at, in either page load')
    t.eq([page.errors, again.errors, second.unhandled], [[], [], []], 'K6 no console errors and no unhandled rejections')
  }

} catch (err) {
  t.ok(false, 'the second watch-rules test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
