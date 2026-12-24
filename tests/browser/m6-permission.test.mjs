// M6, browser test 12 (spec 16.3): permission (rules P2 and S8, with K1 and K2).
//   1. A linked fake handle starts refusing writes with NotAllowedError (or its permission falls back to `prompt`,
//      or SecurityError): state `needs-permission`, no retries, an `error` event with the cause, still dirty, a
//      draft, the old file text intact. reconnect() denied: stays. reconnect() granted: linked, written, no draft.
//   2. Boot with a remembered fake handle (the handleStore seam of spec 10.1) answering `prompt`, `granted`,
//      `denied`, or having no queryPermission at all.
//   3. On the page's clock (Playwright clock control): a write that fails for another reason is retried after
//      3, 6, 12, 24, 48 and then every 60 seconds (tests/browser/m6-failure.test.mjs proves the first 3 seconds in
//      real time); a retry that is refused with NotAllowedError, and a SecurityError, are never retried.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText } from '../lib/browser.mjs'
import { extractDataText, parseDataText } from '../../src/core/format.js'

const t = suite('m6-permission')
const html = distText()
const FILE = 'planfile.html'
const SEP = '\u001f'

const dataIn = (text) => parseDataText(extractDataText(text))
const titlesIn = (text) => dataIn(text).records.filter((r) => r.type === 'card').map((r) => r.title)
/** P1: the key a handle for the page booted from `text` is remembered under. */
const keyOf = (text) => String(dataIn(text).docId) + SEP + FILE

// Runs in the page before the app, on every load. Hears `error` events from the moment window.planfile is set
// (boot events are held until after `ready`), and with `seam` puts a fake handle into the handleStore seam.
function hook(options) {
  if (!window.__t) throw new Error('the page helpers must be installed before this script')
  window.heard = [] // every `error` event: its code, the name of its cause, and when (the page's clock)
  window.asked = [] // the mode of every permission request that was answered
  window.answer = (state) => (descriptor) => {
    window.asked.push(descriptor && descriptor.mode)
    return state
  }
  let held
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => held,
    set: (value) => {
      held = value
      if (!value || !value.on) return
      value.on('error', (e) => window.heard.push({ code: e.code, cause: e.cause instanceof DOMException ? e.cause.name : String(e.cause), at: Date.now() }))
    },
  })
  window.addCard = (title) => {
    const p = window.planfile
    p.store.tx('add card', (tx) => {
      const lists = p.store.list('list')
      let list = lists.length ? lists[0].id : null
      if (list === null) list = tx.create('list', { board: tx.create('board', { name: 'Board' }), name: 'List' })
      tx.create('card', { list, title })
    })
  }
  const seam = options.seam
  if (!seam) return
  const fake = window.__t.fake(seam.name, seam.text, { permission: seam.permission, readPermission: seam.readPermission })
  if (seam.bare) {
    delete fake.queryPermission
    delete fake.requestPermission
  }
  const handles = new Map([[seam.key, fake]])
  const log = []
  window.fake = fake
  window.seam = { log, keys: () => Array.from(handles.keys()).sort() }
  window.__planfileTest = {
    handleStore: {
      get: (key) => {
        log.push('get ' + key)
        return handles.get(key)
      },
      put: (key, handle) => {
        log.push('put ' + key)
        handles.set(key, handle)
      },
      delete: (key) => {
        log.push('delete ' + key)
        handles.delete(key)
      },
    },
  }
}
const initOf = (options = {}) => '(' + hook.toString() + ')(' + JSON.stringify(options) + ')'

// In the page: the engine, the fake handle and the drafts, as plain values.
const look = () => {
  const p = window.planfile
  const fake = window.fake
  const drafts = {}
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith('planfile:draft:')) continue
    try {
      const draft = JSON.parse(localStorage.getItem(key))
      drafts[key] = typeof draft.at === 'string' && typeof draft.baseHash === 'string' ? JSON.parse(draft.text).records.filter((r) => r.type === 'card').map((r) => r.title) : 'not { at, baseHash, text }'
    } catch (err) {
      drafts[key] = 'unreadable'
    }
  }
  return {
    status: p.file.status,
    text: fake.text,
    writes: fake.writes,
    calls: { ...fake.calls },
    heard: window.heard.map((e) => ({ code: e.code, cause: e.cause })),
    drafts,
    cards: p.store.list('card').map((c) => c.title),
    docId: p.store.data().docId,
    href: location.href,
    now: Date.now(),
    failedAt: window.heard.length ? window.heard[window.heard.length - 1].at : null,
    attempts: (window.attempts || []).slice(),
    seam: window.seam ? { log: window.seam.log.slice(), keys: window.seam.keys() } : null,
  }
}
/** What the handle was asked to do that reads or writes the file, or prompts. */
const touched = (seen) => [seen.calls.getFile, seen.calls.createWritable, seen.calls.requestPermission]
const stateOf = (seen) => [seen.status.state, seen.status.fileName, seen.status.dirty]

// In the page: change something, then wait for a state.
const changeUntil = async ({ title, state, set }) => {
  Object.assign(window.fake, set || {})
  window.addCard(title)
  await window.__t.until(() => window.planfile.file.status.state === state, 5000, 'state ' + state)
}
// In the page: reconnect() with the given answer to the permission request, then what came of it.
const reconnect = async ({ say, saved }) => {
  const p = window.planfile
  if (say) window.fake.onRequest = window.answer(say)
  const before = { ...window.fake.calls }
  const outcome = await p.file.reconnect().then((status) => status.state, (err) => 'rejected: ' + (err.code || err.name))
  if (saved) await window.__t.saved()
  const calls = window.fake.calls
  return { outcome, asked: window.asked.splice(0), requests: calls.requestPermission - before.requestPermission, reads: calls.getFile - before.getFile, opens: calls.createWritable - before.createWritable }
}

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Polls from Node, on Node's clock: for pages whose own clock is paused. `fn` runs in the page. */
async function waitFor(page, fn, arg, label, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await page.evaluate(fn, arg)
    if (value) return value
    if (Date.now() >= deadline) throw new Error(label + ' (not true after ' + timeoutMs + ' ms)')
    await realSleep(20)
  }
}

const b = await launch()

/** A page booted from `pageText` whose handleStore seam holds a fake handle for it (spec 10.1). */
async function bootWith(pageText, seam) {
  b.server.put('/planfile.html', pageText)
  return openApp(await b.newContext(), '/planfile.html', { init: initOf({ seam: { name: FILE, text: pageText, key: keyOf(pageText), ...seam } }) })
}

try {
  // ================= 1. a linked handle loses its permission =================
  b.server.put('/planfile.html', html)
  const page = await openApp(await b.newContext(), '/planfile.html', { init: initOf() })
  const linked = await page.evaluate(async (html) => {
    window.fake = window.__t.fake('planfile.html', html)
    const answer = await window.planfile.file.link(window.fake)
    window.addCard('saved before the trouble')
    await window.__t.saved()
    return answer.state
  }, html)
  const good = await page.evaluate(look)
  t.eq([linked, good.writes, good.heard], ['linked', 1, []], 'setup: a fake handle seeded with the built file is linked and the first change is saved')
  // K1 as amended (DECISIONS 29): the draft's key follows the file, and the file holds a docId since that first save
  const draftKey = 'planfile:draft:' + good.docId

  // ---- (a) NotAllowedError on write ----
  await page.evaluate(changeUntil, { title: 'made without permission', state: 'needs-permission', set: { fail: 'NotAllowedError' } })
  const refused = await page.evaluate(look)
  t.eq(stateOf(refused), ['needs-permission', FILE, true], 'test 12 / S8: a write refused with NotAllowedError: state needs-permission, and the workspace is still dirty')
  t.eq([refused.status.saving, refused.status.error && refused.status.error.code], [false, 'NotAllowedError'], 'S8 status.error names the cause')
  t.eq(refused.heard, [{ code: 'NotAllowedError', cause: 'NotAllowedError' }], 'S8 one error event fired, with the DOMException as its cause')
  t.ok(refused.text === good.text && refused.writes === 1, 'S4 the old file text is intact')
  t.eq(refused.drafts, { [draftKey]: ['saved before the trouble', 'made without permission'] }, 'test 12 / K1: a draft { at, baseHash, text } holds the unsaved data')
  const quiet = await page.evaluate(async () => {
    const p = window.planfile
    const before = JSON.stringify(window.fake.calls)
    await window.__t.sleep(2000)
    window.dispatchEvent(new Event('focus')) // W1 polls on focus, while linked
    const saveNow = await p.file.saveNow()
    await window.__t.sleep(2200)
    return { before, after: JSON.stringify(window.fake.calls), saveNow: saveNow.state, state: p.file.status.state, events: window.heard.length }
  })
  t.eq(quiet.after, quiet.before, 'test 12 / S8: no retries: for 4.2 seconds (a retry would come after 3) nothing was asked of the handle, not even on focus or saveNow()')
  t.eq([quiet.state, quiet.saveNow, quiet.events], ['needs-permission', 'needs-permission', 1], 'P2 the state waits for reconnect(); no further error event')
  await page.evaluate(async (key) => {
    window.addCard('second card without permission')
    await window.__t.until(() => (localStorage.getItem(key) || '').includes('second card without permission'), 3000, 'the draft follows the changes')
  }, draftKey)

  // ---- (b) reconnect(): the user says no, there was no click, the user says yes ----
  const no = await page.evaluate(reconnect, { say: 'denied' })
  const afterNo = await page.evaluate(look)
  t.eq([no.outcome, stateOf(afterNo)], ['needs-permission', ['needs-permission', FILE, true]], 'P2 reconnect() when the user denies: resolves with the status and stays needs-permission')
  t.eq([no.asked, no.requests, no.reads, no.opens], [['readwrite'], 1, 0, 0], 'P2 reconnect() asked once, for readwrite, and did nothing else with the handle')
  t.ok(afterNo.text === good.text && Object.keys(afterNo.drafts).length === 1, 'K1 after a denied reconnect() the file is intact and the draft is kept')
  const noClick = await page.evaluate(async () => {
    window.fake.onRequest = () => {
      throw new DOMException('User activation is required to request permissions.', 'SecurityError')
    }
    await window.planfile.file.reconnect().catch(() => null) // settling either way is fine
    return { state: window.planfile.file.status.state, dirty: window.planfile.file.status.dirty, writes: window.fake.writes, drafts: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).length }
  })
  t.eq([noClick.state, noClick.dirty, noClick.writes, noClick.drafts], ['needs-permission', true, 1, 1], 'P2 a permission request that throws (no click) leaves the state, the file and the draft alone')
  // granted, but the failure is still set: the answer alone does not make the disk writable
  const yes = await page.evaluate(reconnect, { say: 'granted' })
  const stillFailing = await page.evaluate(look)
  t.eq([yes.outcome, stillFailing.status.state, stillFailing.status.dirty], ['needs-permission', 'needs-permission', true], 'S8 reconnect() while writes are still refused ends in needs-permission again')
  t.eq([stillFailing.heard.length, stillFailing.text === good.text, Object.keys(stillFailing.drafts)], [2, true, [draftKey]], 'S8, K1 that refused write emitted its own error event; the file is intact and the draft is kept')
  await page.evaluate(() => {
    window.fake.fail = null
  })
  const healedBy = await page.evaluate(reconnect, { say: 'granted', saved: true })
  const healed = await page.evaluate(look)
  t.eq([healedBy.outcome, healedBy.asked], ['linked', ['readwrite']], 'test 12 / P2: reconnect() with permission granted and the failure cleared: state linked')
  t.eq([stateOf(healed), healed.status.error], [['linked', FILE, false], null], 'P2 linked, clean, no error')
  t.eq([healed.writes, titlesIn(healed.text)], [2, ['saved before the trouble', 'made without permission', 'second card without permission']], 'P2 the pending changes were written, in one write')
  t.eq(healed.drafts, {}, 'K2 the successful save removed the draft')
  t.eq(await page.evaluate(() => window.planfile.file.reconnect().then(() => 'resolved', (err) => err.code)), 'E_STATE', 'reconnect() outside needs-permission rejects with E_STATE')

  // ---- (a) the permission falls back to `prompt` ----
  await page.evaluate(changeUntil, { title: 'made after the permission lapsed', state: 'needs-permission', set: { permission: 'prompt' } })
  const lapsed = await page.evaluate(look)
  t.eq([stateOf(lapsed), lapsed.status.error.code], [['needs-permission', FILE, true], 'NotAllowedError'], 'P2 a handle whose permission fell back to prompt: the next save enters needs-permission')
  t.eq([lapsed.heard.length, lapsed.heard[2]], [3, { code: 'NotAllowedError', cause: 'NotAllowedError' }], 'S8 with an error event carrying the cause')
  t.ok(lapsed.text === healed.text && lapsed.writes === 2 && Object.keys(lapsed.drafts).length === 1, 'S4, K1 the file is intact and the draft is back')
  const regranted = await page.evaluate(reconnect, { say: 'granted', saved: true })
  const afterGrant = await page.evaluate(look)
  t.eq([regranted.outcome, regranted.requests, afterGrant.writes, afterGrant.drafts], ['linked', 1, 3, {}], 'P2, K2 reconnect() asks, links, writes the pending change and drops the draft')
  t.ok(titlesIn(afterGrant.text).includes('made after the permission lapsed'), 'the pending change is in the file')

  // ---- (a) SecurityError ----
  await page.evaluate(changeUntil, { title: 'made under a security error', state: 'needs-permission', set: { fail: 'SecurityError' } })
  const secured = await page.evaluate(look)
  t.eq([stateOf(secured), secured.status.error.code], [['needs-permission', FILE, true], 'SecurityError'], 'S8 a write refused with SecurityError: state needs-permission, still dirty')
  t.eq([secured.heard.length, secured.heard[3]], [4, { code: 'SecurityError', cause: 'SecurityError' }], 'S8 with an error event carrying the cause')
  t.ok(secured.text === afterGrant.text && secured.writes === 3, 'S4 the old file text is intact')
  t.eq(Object.keys(secured.drafts), [draftKey], 'K1 a draft exists')
  await page.evaluate(() => {
    window.fake.fail = null
  })
  const unsecured = await page.evaluate(reconnect, { say: 'granted', saved: true })
  const afterSecurity = await page.evaluate(look)
  t.eq([unsecured.outcome, afterSecurity.writes, afterSecurity.drafts], ['linked', 4, {}], 'P2, K2 reconnect() after the SecurityError: linked, written, no draft')

  // ---- the permission is withdrawn while nothing is unsaved: the poll (W1) is refused ----
  const idle = await page.evaluate(async () => {
    const p = window.planfile
    window.fake.permission = 'prompt'
    window.fake.readPermission = 'prompt'
    await window.__t.until(() => p.file.status.state === 'needs-permission', 3000, 'the poll finds out')
    const status = p.file.status
    const before = JSON.stringify(window.fake.calls)
    await window.__t.sleep(2300)
    return { status, quiet: JSON.stringify(window.fake.calls) === before }
  })
  const withdrawn = await page.evaluate(look)
  t.eq([idle.status.state, idle.status.dirty, idle.status.error.code], ['needs-permission', false, 'NotAllowedError'], 'P2 permission withdrawn while idle: the next look at the file enters needs-permission')
  t.eq([withdrawn.heard.length, withdrawn.heard[4], withdrawn.drafts], [5, { code: 'NotAllowedError', cause: 'NotAllowedError' }, {}], 'S8 one error event with the cause; nothing unsaved, so no draft')
  t.ok(idle.quiet, 'S8 and the file is not looked at again until reconnect()')
  const returned = await page.evaluate(reconnect, { say: 'granted', saved: true })
  const afterReturn = await page.evaluate(look)
  t.eq([returned.outcome, afterReturn.writes, afterReturn.text === afterSecurity.text], ['linked', 4, true], 'P2, S7 reconnect() links again and, with nothing changed, writes nothing')

  // ---- (d) a handle without the permission methods counts as granted ----
  await page.evaluate(() => {
    delete window.fake.queryPermission
    delete window.fake.requestPermission
  })
  await page.evaluate(changeUntil, { title: 'made on a handle without permission methods', state: 'needs-permission', set: { fail: 'NotAllowedError' } })
  await page.evaluate(() => {
    window.fake.fail = null
  })
  const plain = await page.evaluate(reconnect, { saved: true })
  const afterPlain = await page.evaluate(look)
  t.eq([plain.outcome, afterPlain.writes, afterPlain.drafts], ['linked', 5, {}], 'P2 a handle without requestPermission counts as granted: reconnect() links and saves')
  t.eq(afterPlain.cards.length, 6, 'nothing was lost along the way')
  t.eq(titlesIn(afterPlain.text), afterPlain.cards, 'and the file holds every card')
  t.eq(page.errors, [], 'a refused permission is not a console error')
  const saved = afterPlain.text // a workspace with a docId, for the boot tests below
  const savedKey = keyOf(saved)

  // ================= 2. a remembered handle at boot (the handleStore seam) =================
  // ---- (c) prompt, on a pristine page: its docId is null ----
  const p1 = await bootWith(html, { permission: 'prompt', readPermission: 'prompt' })
  const waiting = await p1.evaluate(look)
  t.eq(stateOf(waiting), ['needs-permission', FILE, false], 'test 12 / P2: a remembered fake handle answering prompt at boot: needs-permission')
  t.eq(waiting.seam.log, ['get null' + SEP + FILE], 'P1 boot asked the seam\'s handleStore for <docId>\\u001f<file name> (docId null), and stored nothing')
  t.ok(waiting.calls.queryPermission >= 1, 'P2 boot asked queryPermission')
  t.eq(touched(waiting), [0, 0, 0], 'P2 boot did not read, write or request anything through a handle that would prompt')
  t.eq([waiting.heard, waiting.drafts], [[], {}], 'waiting for a click is not an error and needs no draft')
  const meanwhile = await p1.evaluate(async () => {
    const p = window.planfile
    window.addCard('made while waiting for the click')
    await window.__t.until(() => (localStorage.getItem('planfile:draft:new:' + location.href) || '').includes('made while waiting for the click'), 3000, 'the change reaches the draft')
    const saveNow = await p.file.saveNow()
    await window.__t.sleep(1300) // longer than the save delay and a poll
    return saveNow.state
  })
  const drafted = await p1.evaluate(look)
  t.eq([meanwhile, stateOf(drafted)], ['needs-permission', ['needs-permission', FILE, true]], 'P2 a change and a saveNow() while waiting leave the state needs-permission')
  t.eq(drafted.drafts, { ['planfile:draft:new:' + drafted.href]: ['made while waiting for the click'] }, 'K1 while waiting for permission the change is kept as a draft (under new:<href>: neither the page nor a linked file has a docId)')
  t.eq(touched(drafted), [0, 0, 0], 'P2 and the handle is still untouched')
  const bootNo = await p1.evaluate(reconnect, { say: 'denied' })
  t.eq([bootNo.outcome, bootNo.asked, bootNo.reads, bootNo.opens], ['needs-permission', ['readwrite'], 0, 0], 'P2 reconnect() denied at boot time: still needs-permission, nothing read')
  const bootYes = await p1.evaluate(reconnect, { say: 'granted', saved: true })
  const joined = await p1.evaluate(look)
  t.eq([bootYes.outcome, bootYes.asked], ['linked', ['readwrite']], 'test 12 / P2: reconnect() granted: linked')
  t.eq([stateOf(joined), joined.writes, titlesIn(joined.text)], [['linked', FILE, false], 1, ['made while waiting for the click']], 'P2 the change made while waiting was written into the file')
  t.eq(joined.drafts, {}, 'K2 and the draft is gone')
  t.eq(joined.seam.keys, [joined.docId + SEP + FILE], 'P1 the handle is now remembered under the docId minted since, and only there')
  t.eq(p1.errors, [], '(c) prompt: no console errors')

  // ---- (c) granted: links at boot ----
  const p2 = await bootWith(saved, { permission: 'granted' })
  const atBoot = await p2.evaluate(look)
  t.eq(stateOf(atBoot), ['linked', FILE, false], 'P2 a remembered handle answering granted links at boot, without asking')
  t.eq([atBoot.seam.log[0], atBoot.calls.requestPermission, atBoot.calls.createWritable], ['get ' + savedKey, 0, 0], 'P1, P2 found under <docId>\\u001f<file name>; no permission request, and boot wrote nothing')
  t.ok(atBoot.calls.getFile >= 1 && atBoot.text === saved && atBoot.writes === 0, 'P1 the file was read (to compare its data text) and is untouched')
  await p2.evaluate(async () => {
    window.addCard('saved through the remembered handle')
    await window.__t.saved()
  })
  const through = await p2.evaluate(look)
  t.eq([through.writes, titlesIn(through.text).pop(), through.heard], [1, 'saved through the remembered handle', []], 'P2 the page saves through the remembered handle')
  t.eq(p2.errors, [], '(c) granted: no console errors')

  // ---- (c) denied ----
  const p3 = await bootWith(saved, { permission: 'denied' })
  const barred = await p3.evaluate(look)
  t.eq([stateOf(barred), touched(barred)], [['needs-permission', FILE, false], [0, 0, 0]], 'P2 a remembered handle answering denied at boot: needs-permission, nothing read, written or requested')
  const barredNo = await p3.evaluate(reconnect, { say: 'denied' })
  t.eq([barredNo.outcome, barredNo.reads, barredNo.opens], ['needs-permission', 0, 0], 'P2 reconnect() still denied: stays needs-permission')
  const barredYes = await p3.evaluate(reconnect, { say: 'granted', saved: true })
  const admitted = await p3.evaluate(look)
  t.eq([barredYes.outcome, stateOf(admitted), admitted.writes, admitted.text === saved], ['linked', ['linked', FILE, false], 0, true], 'P2 reconnect() granted: linked, and with nothing changed nothing is written')
  t.eq(p3.errors, [], '(c) denied: no console errors')

  // ---- (d) no queryPermission at all ----
  const p4 = await bootWith(saved, { permission: 'granted', bare: true })
  const bare = await p4.evaluate(async () => ({ has: typeof window.fake.queryPermission, status: window.planfile.file.status, calls: { ...window.fake.calls } }))
  t.eq([bare.has, bare.status.state, bare.status.fileName], ['undefined', 'linked', FILE], 'P2 a remembered handle without queryPermission counts as granted: linked at boot')
  await p4.evaluate(async () => {
    window.addCard('saved through a handle without queryPermission')
    await window.__t.saved()
  })
  t.eq(titlesIn(await p4.evaluate(() => window.fake.text)).pop(), 'saved through a handle without queryPermission', 'P2 and it saves')
  t.eq(p4.errors, [], '(d) no console errors')

  // ---- P1 after the click: the file must still hold what the page booted with ----
  const p5 = await bootWith(saved, { permission: 'prompt' })
  const moved = await p5.evaluate(async (other) => {
    const p = window.planfile
    const before = p.file.status.state
    window.fake.text = other // the file changed while the page waited for its click
    await p.file.reconnect().catch(() => null) // the engine rejects with E_DIFFERENT_DOC; what matters is below
    await window.__t.sleep(700)
    return { before, status: p.file.status, writes: window.fake.writes, opens: window.fake.calls.createWritable, same: window.fake.text === other }
  }, good.text)
  t.eq([moved.before, moved.status.state === 'linked', moved.status.state === 'needs-permission'], ['needs-permission', false, false], 'P1 a remembered file that no longer holds the page\'s data text is not linked by reconnect()')
  t.eq([moved.writes, moved.opens, moved.same], [0, 0, true], 'P1 and it is not written')
  t.eq(p5.errors, [], 'P1 after the click: no console errors')

  // ---- P2 for a handle given to link(): not granted means needs-permission at once, before anything is read ----
  b.server.put('/planfile.html', html)
  const p6 = await openApp(await b.newContext(), '/planfile.html', { init: initOf() })
  const cold = await p6.evaluate(async (html) => {
    window.fake = window.__t.fake('planfile.html', html, { permission: 'prompt', readPermission: 'prompt' })
    window.addCard('made before linking')
    return (await window.planfile.file.link(window.fake)).state
  }, html)
  const unasked = await p6.evaluate(look)
  t.eq([cold, stateOf(unasked)], ['needs-permission', ['needs-permission', FILE, true]], 'P2 link() of a handle whose permission is prompt enters needs-permission straight away')
  t.ok(unasked.calls.queryPermission >= 1, 'P2 link() asked queryPermission')
  t.eq([touched(unasked), unasked.heard], [[0, 0, 0], []], 'P2 and read, wrote and requested nothing through it; waiting for a click is not an error')
  const coldNo = await p6.evaluate(reconnect, { say: 'denied' })
  t.eq([coldNo.outcome, coldNo.asked, coldNo.reads, coldNo.opens], ['needs-permission', ['readwrite'], 0, 0], 'P2 reconnect() denied: still needs-permission, nothing read')
  const coldYes = await p6.evaluate(reconnect, { say: 'granted', saved: true })
  const warm = await p6.evaluate(look)
  t.eq([coldYes.outcome, coldYes.asked], ['linked', ['readwrite']], 'P2 reconnect() granted: the file is linked, as link() links it')
  t.eq([stateOf(warm), warm.writes, titlesIn(warm.text), warm.drafts], [['linked', FILE, false], 1, ['made before linking'], {}], 'P2, K2 the change made meanwhile was written into the file, and its draft is gone')
  t.eq(p6.errors, [], 'P2 link() of a prompting handle: no console errors')

  // the same for a handle that can be read but not written (the open picker's, when the write prompt was dismissed)
  const p7 = await openApp(await b.newContext(), '/planfile.html', { init: initOf() })
  const halfway = await p7.evaluate(async (html) => {
    window.fake = window.__t.fake('planfile.html', html, { permission: 'prompt' })
    return (await window.planfile.file.link(window.fake)).state
  }, html)
  t.eq([halfway, touched(await p7.evaluate(look))], ['needs-permission', [0, 0, 0]], 'P2 link() of a handle that may be read but not written: needs-permission as well, nothing read')
  const opened = await p7.evaluate(async (other) => {
    const p = window.planfile
    window.fake = window.__t.fake('other.html', other, { permission: 'prompt' })
    const answer = await p.file.open(window.fake)
    return { state: answer.state, fileName: answer.fileName, cards: p.store.list('card').map((c) => c.title), opens: window.fake.calls.createWritable }
  }, good.text)
  t.eq([opened.state, opened.fileName, opened.cards, opened.opens], ['needs-permission', 'other.html', ['saved before the trouble'], 0], 'P2, P4 open() of such a handle loads the file it can read and says needs-permission at once, not after a first failed save')
  const openedYes = await p7.evaluate(reconnect, { say: 'granted' })
  t.eq([openedYes.outcome, p7.errors], ['linked', []], 'P2 reconnect() granted after open(): linked')

  // ================= 3. the retry schedule, on the page's clock =================
  b.server.put('/planfile.html', html)
  const ctx = await b.newContext()
  await ctx.clock.install() // before the app boots; time flows until pauseAt()
  const cp = await openApp(ctx, '/planfile.html', { init: initOf() })
  await cp.evaluate(async (html) => {
    window.fake = window.__t.fake('planfile.html', html)
    await window.planfile.file.link(window.fake)
    window.addCard('saved while the disk worked')
    await window.__t.saved()
    window.attempts = [] // when each write was begun, on the page's clock
    const createWritable = window.fake.createWritable
    window.fake.createWritable = (...args) => {
      window.attempts.push(Date.now())
      return createWritable(...args)
    }
  }, html)
  // From here the page's clock stands still unless this test moves it: nothing may wait inside the page.
  await cp.clock.pauseAt((await cp.evaluate(() => Date.now())) + 1000)
  const SLACK = 100
  const inState = (state) => (window.planfile.file.status.state === state && !window.planfile.file.status.saving ? true : null)
  const failedSince = (n) => (window.heard.length > n && !window.planfile.file.status.saving ? true : null)
  const last = (list) => list[list.length - 1]
  /**
   * Moves the clock in small steps until the engine has just looked at the file (W1): its next look is then a
   * second away, so what follows cannot fall together with one unless the test wants it to.
   */
  async function afterPoll() {
    const before = (await cp.evaluate(look)).calls.getFile
    for (let i = 0; i < 60; i++) {
      await cp.clock.runFor(50)
      await realSleep(20)
      if ((await cp.evaluate(look)).calls.getFile > before) {
        await realSleep(60)
        return
      }
    }
    throw new Error('the linked page did not look at its file in three seconds')
  }
  /** Change something while the handle fails with `fail`, and move the clock past the save delay (S6). */
  async function failWith(fail, title, state) {
    await cp.evaluate(({ fail, title }) => {
      window.fake.fail = fail
      window.addCard(title)
    }, { fail, title })
    await cp.clock.runFor(450)
    await waitFor(cp, inState, state, 'state ' + state + ' after a ' + fail + ' failure')
    return cp.evaluate(look)
  }
  /**
   * Moves the clock to SLACK before `ms` after the last failure, notes whether the handle was left alone until
   * then, and moves on to SLACK after it.
   */
  async function approach(ms) {
    const before = await cp.evaluate(look)
    if (before.failedAt === null) before.failedAt = before.now // no failure was heard: the assertions say so
    await cp.clock.runFor(Math.max(0, before.failedAt + ms - SLACK - before.now))
    await realSleep(150)
    const close = await cp.evaluate(look)
    await cp.clock.runFor(2 * SLACK)
    return { before, early: JSON.stringify(close.calls) !== JSON.stringify(before.calls) }
  }
  /** In the page, with nothing waiting on a timer: the failure cleared, then `how` ('reconnect' or 'saveNow'). */
  const mend = (how) =>
    cp.evaluate(async (how) => {
      window.fake.fail = null
      const status = await window.planfile.file[how]()
      return [status.state, status.dirty]
    }, how)

  // ---- a failing save that falls together with a look at the file is still one attempt ----
  await afterPoll()
  await cp.clock.runFor(700) // the next look is due in 300 ms, the save 400 ms after the change: one stretch of 450
  const start0 = await cp.evaluate(look)
  const together = await failWith('close', 'made as a look at the file was due', 'error')
  t.eq([together.status.state, together.heard.length - start0.heard.length, together.attempts.length - start0.attempts.length], ['error', 1, 1], 'S8 a failing save that falls together with a look at the file (W1) is one attempt and one error event')
  const soon = await approach(3000)
  const soonAfter = await waitFor(cp, failedSince, soon.before.heard.length, 'the first retry', 2000).then(() => cp.evaluate(look), () => null)
  t.ok(!soon.early && soonAfter !== null && last(soonAfter.attempts) - soon.before.failedAt <= 3000 + SLACK, 'S8 and its first retry comes 3 seconds after it', soonAfter === null ? 'no retry within 3.1 s; attempts so far ' + together.attempts.length : 'early ' + soon.early)
  t.eq(await mend('saveNow'), ['linked', false], 'S8 saveNow() once the disk works again: linked and saved')

  // ---- 3, 6, 12, 24, 48, 60, 60 ----
  await afterPoll()
  const start = await cp.evaluate(look)
  const first = await failWith('close', 'made while close() fails', 'error')
  t.eq([first.status.state, first.heard.length - start.heard.length, first.attempts.length - start.attempts.length], ['error', 1, 1], 'setup: a failing close() gives state error after one attempt')
  const SCHEDULE = [3000, 6000, 12000, 24000, 48000, 60000, 60000]
  const early = []
  const delays = []
  for (const ms of SCHEDULE) {
    const step = await approach(ms)
    early.push(step.early)
    await waitFor(cp, failedSince, step.before.heard.length, 'the retry ' + ms + ' ms after the failure before it')
    delays.push(last((await cp.evaluate(look)).attempts) - step.before.failedAt)
  }
  t.eq(early, SCHEDULE.map(() => false), 'S8 no retry comes sooner than 3, 6, 12, 24, 48, 60 and 60 seconds after the failure before it')
  t.ok(delays.every((d, i) => d >= SCHEDULE[i] && d <= SCHEDULE[i] + SLACK), 'S8 a failing write is retried after 3, 6, 12, 24, 48 and then every 60 seconds', 'ms after each failure: ' + JSON.stringify(delays))
  const worn = await cp.evaluate(look)
  t.eq([worn.status.state, worn.status.dirty, worn.attempts.length - start.attempts.length, worn.heard.length - start.heard.length], ['error', true, 8, 8], 'S8 eight attempts, eight error events, still state error and dirty')
  t.ok(worn.heard.slice(start.heard.length).every((e) => e.code === 'NoModificationAllowedError' && e.cause === 'NoModificationAllowedError'), 'S8 every failure emitted an error event with its cause')
  t.ok(worn.text === start.text && worn.writes === start.writes && Object.keys(worn.drafts).length === 1, 'S4, K1 the file is intact and the draft kept through all of them')

  // ---- the next retry is refused: that ends the schedule ----
  await cp.evaluate(() => {
    window.fake.fail = 'NotAllowedError'
  })
  await cp.clock.runFor(60000 + SLACK)
  await waitFor(cp, inState, 'needs-permission', 'the refused retry')
  const stopped = await cp.evaluate(look)
  await cp.clock.runFor(600000)
  await realSleep(200)
  const muchLater = await cp.evaluate(look)
  t.eq([stopped.status.state, stopped.heard.length - worn.heard.length, last(stopped.heard).code], ['needs-permission', 1, 'NotAllowedError'], 'S8 a retry refused with NotAllowedError enters needs-permission')
  t.eq(muchLater.calls, stopped.calls, 'test 12 / S8: NotAllowedError stops retrying: ten minutes later nothing more was asked of the handle')
  t.eq([muchLater.status.state, muchLater.status.dirty, muchLater.heard.length, muchLater.now - stopped.now], ['needs-permission', true, stopped.heard.length, 600000], 'S8 ten minutes on: still needs-permission, still dirty, no further error event')
  t.eq(await mend('reconnect'), ['linked', false], 'P2 reconnect() ends it: linked and saved')

  // ---- SecurityError is never retried either ----
  await afterPoll()
  const sec = await failWith('SecurityError', 'made under a security error', 'needs-permission')
  await cp.clock.runFor(600000)
  await realSleep(200)
  const secLater = await cp.evaluate(look)
  t.eq([sec.heard.length - muchLater.heard.length, last(sec.heard), sec.status.error.code], [1, { code: 'SecurityError', cause: 'SecurityError' }, 'SecurityError'], 'S8 a write refused with SecurityError enters needs-permission with an error event')
  t.eq(secLater.calls, sec.calls, 'S8 SecurityError stops retrying: ten minutes later nothing more was asked of the handle')
  t.eq([secLater.status.state, secLater.status.dirty, secLater.heard.length, Object.keys(secLater.drafts).length], ['needs-permission', true, sec.heard.length, 1], 'S8, K1 still needs-permission and dirty, with a draft and no further error event')
  t.eq(await mend('reconnect'), ['linked', false], 'P2 reconnect() ends that too')

  // ---- after a success the schedule starts again at 3 seconds ----
  await afterPoll()
  await failWith('close', 'made while close() fails again', 'error')
  const again = await approach(3000)
  await waitFor(cp, failedSince, again.before.heard.length, 'the retry after 3 s')
  const retried = await cp.evaluate(look)
  t.eq([again.early, last(retried.attempts) - again.before.failedAt <= 3000 + SLACK, retried.status.state], [false, true, 'error'], 'S8 after a successful save the schedule starts again at 3 seconds')
  await cp.evaluate(() => {
    window.fake.fail = null
  })
  await cp.clock.runFor(6000 + SLACK)
  await waitFor(cp, () => (window.planfile.file.status.state === 'linked' && !window.planfile.file.status.dirty ? true : null), null, 'the retry that succeeds')
  const mended = await cp.evaluate(look)
  t.eq([mended.status.state, mended.status.error, mended.drafts], ['linked', null, {}], 'S8, K2 the retry 6 seconds later succeeds: linked, no error, the draft gone')
  t.eq([titlesIn(mended.text), mended.cards.length], [mended.cards, 5], 'and the file holds every card made along the way')
  t.eq(cp.errors, [], 'no console errors on the paused clock')
} catch (err) {
  t.ok(false, 'the permission test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
