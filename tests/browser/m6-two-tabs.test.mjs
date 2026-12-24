// M6, browser test 10 (spec 16.3): two tabs on one file. Rule W6: two tabs editing one file MUST converge to the
// same content with no edit lost, with or without `navigator.locks`. Along the way: S1, S2, S7, F13, R3, R14, G12.
//
// Two pages of ONE browser context are both served /planfile.html and both link the origin-private file
// planfile.html (the probe in m0 shows that such pages share the file and the Web Locks, and are both `visible`).
// Everything runs twice: once as the browser is, and once with `navigator.locks` removed before the app boots.
//
//   start  both tabs link the pristine file, then each makes its first change at the same instant: each mints a
//          docId (F12) and the two settle on the one that reached the file
//   (a)    each tab adds 20 cards, first in interleaved calls, then in a burst in both at once: 40 cards in both,
//          equal content in both tabs and in the file, card numbers unique and the same everywhere (R14)
//   (e)    converged and idle for 4 seconds: nobody writes (S7, F13: no ping-pong)
//   (b)    the tabs edit different fields of one card at the same instant: both edits survive (G2)
//   (c)    the tabs edit the same field: both end with the value that has the later stamp; the tab whose unsaved
//          edit lost has it in its journal (G12)
//   (d)    one tab deletes a list while the other adds a card to it: the list stays deleted and the card lives on
//          as an orphan in both tabs (G1, G4, R11), from where adoptOrphans() brings it back
//   S2     a tab whose base is stale does not write over the other tab's save
//   (f)    `savedBy` in the file alternates between the two tabs' client ids (R3); every save is one `rev`
//   W6     with locks: the lock is `planfile:<docId>`, and a save waits while another tab holds it
//   end    the file parses, is in canonical layout, and outside the data block and title it is the built file
//
// Timing. Nothing here asserts how long something takes. Where a scenario only means something in one
// interleaving (two edits that must not have seen each other; a save that must land before another tab's 400 ms
// save timer fires), each tab reports what it had seen, and an attempt that came out in another interleaving is
// made again on fresh records, a bounded number of times. The assertions are made on the attempt that counts.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText } from '../lib/browser.mjs'
import { contentKey, extractDataText, extractParts, parseDataText, serializeData, spliceFile } from '../../src/core/format.js'
import { normaliseData } from '../../src/core/normalise.js'

const t = suite('m6-two-tabs')
const html = distText()
const FILE = 'planfile.html'
const CONVERGE_MS = 10000
const TRIES = 5
const CLIENT = /^[1-9a-z][0-9a-z]{3}$/ // R3: four characters, never the reserved leading 0
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pad = (n) => String(n).padStart(2, '0')
/** The file text with its data block body and its title blanked: everything a save must leave alone. */
const shellOf = (text) => spliceFile(text, '', 'x')

// ---- init scripts: they run in the page before the app boots ----

/** The run without locks: this browser has no Web Locks. `navigator.locks` is a getter on Navigator.prototype. */
function removeLocks() {
  delete Navigator.prototype.locks
  if ('locks' in navigator) Object.defineProperty(Navigator.prototype, 'locks', { value: undefined, configurable: true })
}

/** The run with locks: remember the name of every lock the page asks for. */
function recordLocks() {
  const names = (window.__lockNames = [])
  const manager = navigator.locks
  const request = manager.request
  manager.request = function (name, ...rest) {
    names.push(name)
    return request.call(this, name, ...rest)
  }
}

// ---- functions that run in a page ----

/** Keep what the engine says from now on. */
const record = () => {
  const p = window.planfile
  const log = (window.__log = { changes: [], conflicts: [], errors: [], states: [p.file.status.state] })
  p.on('change', (e) => log.changes.push({ origin: e.origin, label: e.label }))
  p.on('conflict', (e) => log.conflicts.push(e))
  p.on('error', (e) => log.errors.push(e.code + ': ' + e.message))
  p.on('status', (s) => {
    if (log.states[log.states.length - 1] !== s.state) log.states.push(s.state)
  })
  window.__flushes = []
}

/** What this tab and the file say right now. */
const look = async (name) => {
  const p = window.planfile
  const file = await (await window.__t.handle(name)).getFile()
  const text = await file.text()
  const s = p.file.status
  return {
    state: s.state,
    dirty: s.dirty,
    saving: s.saving,
    error: s.error,
    key: p.store.contentKey(),
    version: p.store.version,
    docId: p.store.docId,
    cards: p.store.list('card').length,
    events: window.__log.changes.length,
    dataText: p.core.extractDataText(text),
    lastModified: file.lastModified,
    size: file.size,
  }
}

/** The first change of a tab, made at the instant `at`: a board with its lists. */
const firstChange = async ({ at, name, board, lists }) => {
  const p = window.planfile
  await window.__t.sleep(Math.max(0, at - Date.now()))
  const ids = p.store.tx('first change', (tx) => {
    if (name) tx.update('ws', { name })
    const id = tx.create('board', { name: board })
    return { board: id, lists: lists.map((title) => tx.create('list', { board: id, name: title })) }
  })
  return { ...ids, minted: p.store.docId, boards: p.store.list('board').length }
}

const addCard = ({ list, title }) => window.planfile.store.tx('add', (tx) => tx.create('card', { list, title }))

/** Ten cards in a row with uneven pauses, flushing every other one without waiting for the save. */
const burst = async ({ list, prefix, from, to, pace }) => {
  const p = window.planfile
  for (let i = from; i <= to; i++) {
    p.store.tx('add', (tx) => tx.create('card', { list, title: prefix + String(i).padStart(2, '0') }))
    if (i % 2 === 0) window.__flushes.push(p.file.saveNow().then(() => null, (err) => String(err)))
    await window.__t.sleep((i * pace) % 90)
  }
}

/** One update, at the instant `at` when given. Returns the stamp the first field of the patch got. */
const editAt = async ({ at, wait, id, patch, flush }) => {
  const p = window.planfile
  if (at) await window.__t.sleep(Math.max(0, at - Date.now()))
  if (wait) await window.__t.sleep(wait)
  const field = Object.keys(patch)[0]
  const was = p.store.value(p.store.get(id), field)
  p.store.tx('edit', (tx) => tx.update(id, patch))
  const out = { was, stamp: p.store.get(id).fu[field], at: Date.now() }
  if (flush) {
    await p.file.saveNow()
    out.savedAt = Date.now()
  }
  return out
}

const census = () => {
  const p = window.planfile
  const s = p.store
  const cards = s.list('card')
  const clients = { A: new Set(), B: new Set() }
  for (const c of cards) if (/^[AB]-\d\d$/.test(c.title)) clients[c.title.slice(0, 1)].add(c.c.slice(11))
  const log = window.__log
  return {
    titles: cards.map((c) => c.title).sort(),
    byTitle: Object.fromEntries(cards.map((c) => [c.title, c.id])),
    nums: Object.fromEntries(cards.map((c) => [c.id, c.num])),
    cardSeq: s.value(s.get('ws'), 'cardSeq'),
    clients: { A: Array.from(clients.A), B: Array.from(clients.B) },
    repairs: log.changes.filter((e) => e.origin === 'maintenance' && e.label === 'Repair card numbers').length,
    externals: log.changes.filter((e) => e.origin === 'external').length,
    orphans: s.orphans().length,
    problems: s.problems.length,
  }
}

/** Has anything gone wrong in this tab? */
const health = async () => ({
  errors: window.__log.errors.slice(),
  states: window.__log.states.slice(),
  flushes: (await Promise.all(window.__flushes)).filter((x) => x !== null),
})

const journalFor = ({ id, field }) => ({
  journal: window.planfile.journal.filter((e) => e.id === id && e.field === field).map((e) => ({ kept: e.kept, discarded: e.discarded, source: e.source, at: typeof e.at })),
  heard: window.__log.conflicts.filter((e) => e.id === id && e.field === field).map((e) => ({ kept: e.kept, discarded: e.discarded, source: e.source })),
})

const externalsSeen = () => window.__log.changes.filter((e) => e.origin === 'external').length

// ---- in Node ----

function describe(views, trouble) {
  if (!views) return 'the file could not be read (' + trouble + ')'
  return views.map((v, i) => {
    let file = 'unreadable'
    try {
      const data = parseDataText(v.dataText)
      file = 'rev ' + data.rev + ' by ' + data.savedBy + ' docId ' + data.docId + (contentKey(data) === v.key ? ' = memory' : ' ≠ memory')
    } catch {
      // keep 'unreadable'
    }
    return 'tab ' + 'AB'[i] + ': ' + v.state + (v.dirty ? ' dirty' : ' clean') + (v.saving ? ' saving' : '') + (v.error ? ' error ' + JSON.stringify(v.error) : '') +
      ', docId ' + v.docId + ', ' + v.cards + ' cards, version ' + v.version + ', file ' + file
  }).join(' | ') + (views.length > 1 ? ' | memory ' + (views.every((v) => v.key === views[0].key) ? 'equal' : 'DIFFERENT') + ' in the tabs' : '')
}

/**
 * Wait, for at most ten seconds, until the tabs have converged: every tab linked, clean and not saving, the same
 * `store.contentKey()` in all of them, the file holding that same content (F13: bookkeeping aside), and all of it
 * seen twice in a row with the file untouched in between. Resolves with what was seen; throws with the details.
 */
async function converge(pages, what) {
  const deadline = Date.now() + CONVERGE_MS
  let previous = null
  let views = null
  let trouble = ''
  for (;;) {
    try {
      views = await Promise.all(pages.map((page) => page.evaluate(look, FILE)))
    } catch (err) {
      views = null // the file was replaced under the read: look again
      trouble = String((err && err.message) || err).split('\n')[0]
    }
    let now = null
    if (views && views.every((v) => v.state === 'linked' && !v.dirty && !v.saving)) {
      let fileKey = null
      try {
        fileKey = contentKey(parseDataText(views[0].dataText))
      } catch {
        fileKey = null
      }
      if (fileKey !== null && views.every((v) => v.key === fileKey && v.dataText === views[0].dataText)) now = views[0].dataText
    }
    if (now !== null && now === previous) return { views, key: views[0].key, dataText: now, data: parseDataText(now) }
    previous = now
    if (Date.now() >= deadline) throw new Error(what + ': the tabs did not converge within ' + CONVERGE_MS / 1000 + ' s. ' + describe(views, trouble))
    await sleep(100)
  }
}

/**
 * A fresh context with two pages on the pristine file, both linked, and then the first change of each tab at the
 * same instant. `separate` says whether that is what happened: each tab changed before it had seen the other.
 */
async function begin(b, init) {
  b.server.put('/planfile.html', html)
  const ctx = await b.newContext()
  const A = await openApp(ctx, '/planfile.html', { init })
  const B = await openApp(ctx, '/planfile.html', { init })
  const tabs = [A, B]
  const both = (fn, arg) => Promise.all(tabs.map((page) => page.evaluate(fn, arg)))
  const env = await both(() => ({
    visible: document.visibilityState,
    locks: typeof navigator.locks,
    inNavigator: 'locks' in navigator,
    request: navigator.locks ? typeof navigator.locks.request : 'none',
  }))
  await both(record)
  const linked = [
    await A.evaluate(async ({ html, name }) => {
      await window.__t.seed(name, html)
      return (await window.__t.link(name)).state
    }, { html, name: FILE }),
    await B.evaluate(async (name) => (await window.__t.link(name)).state, FILE),
  ]
  const pristine = await both(look, FILE)
  const at = Date.now() + 250
  const [setA, setB] = await Promise.all([
    A.evaluate(firstChange, { at, name: 'Two tabs', board: 'Board A', lists: ['Main'] }),
    B.evaluate(firstChange, { at, name: null, board: 'Board B', lists: ['B list'] }),
  ])
  const separate = !!setA.minted && !!setB.minted && setA.minted !== setB.minted && setA.boards === 1 && setB.boards === 1
  return { ctx, A, B, tabs, both, env, linked, pristine, setA, setB, separate }
}

async function run(b, mode) {
  const tag = mode.locks ? '[locks] ' : '[no locks] '
  let made = null
  try {
    // ---- start: two tabs on the pristine file, and the first change of each at the same instant ----
    for (let attempt = 1; attempt <= 3; attempt++) {
      made = await begin(b, mode.locks ? recordLocks : removeLocks)
      if (made.separate || attempt === 3) break
      await made.ctx.close()
    }
    const { A, B, tabs, both, env, linked, pristine, setA, setB } = made
    t.eq(env.map((e) => e.visible), ['visible', 'visible'], tag + 'W1 document.visibilityState is `visible` in both tabs, so both poll')
    if (mode.locks) t.eq(env.map((e) => e.request), ['function', 'function'], tag + 'W6 navigator.locks.request is there in both tabs')
    else t.eq(env.map((e) => [e.locks, e.inNavigator, e.request]), [['undefined', false, 'none'], ['undefined', false, 'none']], tag + 'W6 navigator.locks is really gone in both tabs')
    t.eq([linked, pristine.map((v) => [v.docId, v.dirty])], [['linked', 'linked'], [[null, false], [null, false]]], tag + '10.3 row 3: both tabs link the same pristine file: linked, clean, no docId yet')
    t.ok(made.separate, tag + 'F12 each tab minted its own docId with its first change, before it had seen the other\'s (3 attempts)', JSON.stringify([setA, setB]))
    const first = await converge(tabs, tag + 'the first changes')
    const docId = first.data.docId
    t.ok([setA.minted, setB.minted].includes(docId) && first.views.every((v) => v.docId === docId), tag + 'W6 two docIds minted from one pristine file settle on the one that reached the file, in both tabs', JSON.stringify([setA.minted, setB.minted, docId, first.views.map((v) => v.docId)]))
    const shape = await both(() => {
      const s = window.planfile.store
      return { ws: s.get('ws').name, boards: s.list('board').map((x) => x.name).sort(), lists: s.list('list').map((x) => x.name).sort() }
    })
    const wantShape = { ws: 'Two tabs', boards: ['Board A', 'Board B'], lists: ['B list', 'Main'] }
    t.eq(shape, [wantShape, wantShape], tag + 'W6 no edit lost: both tabs hold both boards, both lists and the workspace name')

    // ---- (a) 20 cards from each tab ----
    // First in interleaved calls that never wait for a save: some back to back, some far enough apart for the
    // 400 ms save timer and the one-second poll to run in between.
    const main = setA.lists[0]
    const GAPS = [0, 0, 150, 0, 480, 60, 0, 520, 0, 200]
    for (let i = 1; i <= 10; i++) {
      await A.evaluate(addCard, { list: main, title: 'A-' + pad(i) })
      await B.evaluate(addCard, { list: main, title: 'B-' + pad(i) })
      if (GAPS[i - 1]) await sleep(GAPS[i - 1])
    }
    // Then a burst in both at once.
    await Promise.all([
      A.evaluate(burst, { list: main, prefix: 'A-', from: 11, to: 20, pace: 37 }),
      B.evaluate(burst, { list: main, prefix: 'B-', from: 11, to: 20, pace: 53 }),
    ])
    const forty = await converge(tabs, tag + '(a) 20 + 20 cards')
    const [ca, cb] = await both(census)
    const expected = Array.from({ length: 20 }, (_, i) => ['A-' + pad(i + 1), 'B-' + pad(i + 1)]).flat().sort()
    t.eq([ca.titles.length, cb.titles.length], [40, 40], tag + '(a) test 10: each tab added 20 cards and both end with 40')
    t.eq([ca.titles, cb.titles], [expected, expected], tag + '(a) W6 no card lost, none duplicated: both tabs hold exactly A-01 to A-20 and B-01 to B-20')
    t.ok(forty.views[0].key === forty.views[1].key, tag + '(a) W6 store.contentKey() is equal in both tabs')
    t.ok(contentKey(forty.data) === forty.views[0].key, tag + '(a) W6 the file holds that same content')
    const fileCards = forty.data.records.filter((r) => r.type === 'card' && r.deleted !== true)
    t.eq([fileCards.length, new Set(fileCards.map((r) => r.id)).size, fileCards.map((r) => r.title).sort()], [40, 40, expected], tag + '(a) W6 the file holds the same 40 cards, each id once')
    const numsA = Object.values(ca.nums)
    const numsB = Object.values(cb.nums)
    t.ok(new Set(numsA).size === 40 && new Set(numsB).size === 40 && numsA.concat(numsB).every((n) => Number.isInteger(n) && n > 0), tag + '(a) R14 card numbers are unique in both tabs once things settle', JSON.stringify([numsA.slice().sort((x, y) => x - y), numsB.slice().sort((x, y) => x - y)]))
    t.eq(ca.nums, cb.nums, tag + '(a) R14 every card has the same number in both tabs')
    t.eq(Object.fromEntries(fileCards.map((r) => [r.id, r.num])), ca.nums, tag + '(a) R14 and the same number in the file')
    t.ok(ca.cardSeq === cb.cardSeq && ca.cardSeq >= Math.max(...numsA), tag + '(a) R14 ws.cardSeq is the same in both tabs and not below the highest number', JSON.stringify([ca.cardSeq, cb.cardSeq, Math.max(...numsA)]))
    t.ok(ca.repairs + cb.repairs >= 1, tag + '(a) R14 the tabs handed out the same numbers and repairNumbers() ran after a merge', JSON.stringify([ca.repairs, cb.repairs]))
    t.ok(ca.externals >= 1 && cb.externals >= 1, tag + '(a) W5 each tab took the other\'s saves in as `external` changes', JSON.stringify([ca.externals, cb.externals]))
    t.eq([ca.orphans, cb.orphans, ca.problems, cb.problems], [0, 0, 0, 0], tag + '(a) no orphan and nothing in quarantine in either tab')
    const clientA = ca.clients.A[0]
    const clientB = ca.clients.B[0]
    t.eq([ca.clients, cb.clients], [{ A: [clientA], B: [clientB] }, { A: [clientA], B: [clientB] }], tag + '(a) R3 every card of one tab carries one client id in its stamp')
    t.ok(clientA !== clientB && CLIENT.test(clientA) && CLIENT.test(clientB), tag + '(a) R3 the two tabs are two clients: different 4-character ids, neither reserved', JSON.stringify([clientA, clientB]))
    const fine = { errors: [], states: ['unlinked', 'linked'], flushes: [] }
    t.eq(await both(health), [fine, fine], tag + '(a) neither tab left `linked`, raised an error event or had a saveNow() reject')

    // ---- (e) converged and idle: nobody writes ----
    const idleFrom = await both(look, FILE)
    await A.evaluate(() => window.__t.sleep(4000))
    const idleTo = await both(look, FILE)
    const fileOf = (v) => [v.lastModified, v.size, parseDataText(v.dataText).rev]
    t.eq(idleTo.map(fileOf), idleFrom.map(fileOf), tag + '(e) S7 two converged, idle tabs write nothing for 4 seconds: lastModified, size and rev unchanged')
    t.ok(idleTo.every((v) => v.dataText === forty.dataText), tag + '(e) F13 no ping-pong: the data text is still the one the tabs converged on')
    const quiet = (v) => [v.state, v.dirty, v.saving, v.version, v.events, v.key]
    t.eq(idleTo.map(quiet), idleFrom.map(quiet), tag + '(e) S7, W1 polling an unchanged file changes nothing: no change event, no new store version, no status change in either tab')

    // ---- (b) different fields of one card, edited at the same instant ----
    const cardB = ca.byTitle['A-01']
    const atB = Date.now() + 200
    const [titled, dated] = await Promise.all([
      A.evaluate(editAt, { at: atB, id: cardB, patch: { title: 'Renamed in A' } }),
      B.evaluate(editAt, { at: atB, id: cardB, patch: { due: '2027-02-03' } }),
    ])
    const afterB = await converge(tabs, tag + '(b) different fields')
    const seenB = await both((id) => {
      const c = window.planfile.store.get(id)
      return [c.title, c.due]
    }, cardB)
    t.eq(seenB, [['Renamed in A', '2027-02-03'], ['Renamed in A', '2027-02-03']], tag + '(b) G2 both tabs edited different fields of one card: both edits survive in both tabs')
    const fileB = afterB.data.records.find((r) => r.id === cardB)
    t.eq([fileB.title, fileB.due, fileB.fu.title, fileB.fu.due], ['Renamed in A', '2027-02-03', titled.stamp, dated.stamp], tag + '(b) G2 and in the file, each with the stamp its own tab gave it')

    // ---- (c) the same field: tab A edits and does not save; tab B edits a moment later and saves at once ----
    // G12 as built (docs/INTERNALS.md): the journal takes an unsaved local edit that lost. So the losing edit must
    // still be unsaved when the winning one arrives: tab A's save timer (400 ms) must not have fired before tab
    // B's save landed. An attempt in which the pair took too long proves nothing either way and is made again.
    let same = null
    for (let attempt = 1; attempt <= TRIES && same === null; attempt++) {
      const id = ca.byTitle['B-' + pad(attempt + 1)]
      const from = await converge(tabs, tag + '(c) before attempt ' + attempt)
      const lose = await A.evaluate(editAt, { id, patch: { title: 'loser ' + attempt } })
      const win = await B.evaluate(editAt, { id, wait: 5, patch: { title: 'winner ' + attempt }, flush: true })
      const to = await converge(tabs, tag + '(c) the same field, attempt ' + attempt)
      if (win.savedAt - lose.at < 300) same = { id, attempt, lose, win, from, to }
    }
    if (t.ok(same !== null, tag + '(c) tab B\'s save landed while tab A\'s edit of the same field was still unsaved (' + TRIES + ' attempts)')) {
      const { id, attempt, lose, win, from, to } = same
      const kept = 'winner ' + attempt
      const lost = 'loser ' + attempt
      t.ok(win.stamp > lose.stamp, tag + '(c) R2 the later edit carries the later stamp', JSON.stringify([lose.stamp, win.stamp]))
      t.eq(await both((x) => window.planfile.store.get(x).title, id), [kept, kept], tag + '(c) G2 both tabs edited the same field: both end with the value that has the later stamp')
      const fileC = to.data.records.find((r) => r.id === id)
      t.eq([fileC.title, fileC.fu.title], [kept, win.stamp], tag + '(c) G2 and so does the file')
      const [ja, jb] = await both(journalFor, { id, field: 'title' })
      t.eq(ja.journal, [{ kept, discarded: lost, source: 'disk', at: 'string' }], tag + '(c) G12 the losing tab has its own value in planfile.journal: { at, id, field, kept, discarded, source }')
      t.eq(ja.heard, [{ kept, discarded: lost, source: 'disk' }], tag + '(c) G12 and heard one `conflict` event for it')
      t.eq([jb.journal, jb.heard], [[], []], tag + '(c) G12 the winning tab discarded nothing: no journal entry, no conflict event')
      t.eq([to.data.rev - from.data.rev, to.data.savedBy], [1, clientB], tag + '(c) S7 the losing tab merged and had nothing left to write: one save, by the winning tab')
    }

    // The same field at the same instant: who saves first is not decided, the value is.
    const cardC = ca.byTitle['B-10']
    const atC = Date.now() + 200
    const [da, db] = await Promise.all([
      A.evaluate(editAt, { at: atC, id: cardC, patch: { desc: 'desc from A' } }),
      B.evaluate(editAt, { at: atC, id: cardC, patch: { desc: 'desc from B' } }),
    ])
    await converge(tabs, tag + '(c) the same field at the same instant')
    const aWins = da.stamp > db.stamp
    const keptDesc = aWins ? 'desc from A' : 'desc from B'
    const lostDesc = aWins ? 'desc from B' : 'desc from A'
    t.eq(await both((x) => window.planfile.store.get(x).desc, cardC), [keptDesc, keptDesc], tag + '(c) G2 the same field edited at the same instant: both tabs end with the value of the later stamp')
    const descJournals = await both(journalFor, { id: cardC, field: 'desc' })
    const winnerJournal = descJournals[aWins ? 0 : 1].journal
    const loserJournal = descJournals[aWins ? 1 : 0].journal
    t.ok(winnerJournal.length === 0 && loserJournal.length <= 1 && loserJournal.every((e) => e.kept === keptDesc && e.discarded === lostDesc && e.source === 'disk'), tag + '(c) G12 only the losing tab can have journalled it, and then as kept: the winner\'s, discarded: its own', JSON.stringify(descJournals))

    // ---- (d) one tab deletes a list while the other adds a card to it ----
    // Only meaningful when neither tab had seen the other's edit: had the deleting tab seen the card, the
    // deletion would have taken it along; had the adding tab seen the deletion, it could not add (E_REF).
    let gone = null
    for (let attempt = 1; attempt <= TRIES && gone === null; attempt++) {
      const names = ['doomed ' + attempt + ' a', 'doomed ' + attempt + ' b']
      const late = 'late card ' + attempt
      const list = await A.evaluate(({ board, names, attempt }) => window.planfile.store.tx('fill', (tx) => {
        const id = tx.create('list', { board, name: 'Doomed ' + attempt })
        for (const title of names) tx.create('card', { list: id, title })
        return id
      }), { board: setA.board, names, attempt })
      await converge(tabs, tag + '(d) a list with two cards, attempt ' + attempt)
      const at = Date.now() + 200
      const [removed, added] = await Promise.all([
        A.evaluate(async ({ at, list, late }) => {
          const s = window.planfile.store
          await window.__t.sleep(Math.max(0, at - Date.now()))
          const sawCard = s.list('card', { orphans: true }).some((c) => c.title === late)
          s.tx('delete list', (tx) => tx.remove(list))
          return { sawCard }
        }, { at, list, late }),
        B.evaluate(async ({ at, list, late }) => {
          const s = window.planfile.store
          await window.__t.sleep(Math.max(0, at - Date.now()))
          const sawList = !!s.get(list)
          return { sawList, id: sawList ? s.tx('late card', (tx) => tx.create('card', { list, title: late })) : null }
        }, { at, list, late }),
      ])
      const to = await converge(tabs, tag + '(d) delete a list / add a card to it, attempt ' + attempt)
      if (!removed.sawCard && added.sawList) gone = { list, names, late, id: added.id, to }
    }
    if (t.ok(gone !== null, tag + '(d) the two edits were concurrent: the deleting tab had not seen the card, the adding tab still saw the list (' + TRIES + ' attempts)')) {
      const seenD = await both(({ list, late }) => {
        const s = window.planfile.store
        const tomb = s.get(list, { deleted: true })
        const card = s.get(late)
        return {
          listLive: !!s.get(list),
          listDeleted: !!tomb && tomb.deleted === true,
          cascaded: s.list('card', { deleted: 'only', where: { list } }).map((c) => c.title).sort(),
          cardLive: !!card && card.deleted !== true,
          cardList: card ? card.list : null,
          listed: s.list('card').some((c) => c.id === late),
          children: s.children(list, 'card').length,
          orphans: s.orphans().map((o) => o.id),
          live: s.list('card').length,
        }
      }, { list: gone.list, late: gone.id })
      // The converged result, and why. The deletion is the list's `deleted` field with the deleting tab's stamp;
      // the other tab said nothing about that field, so it stands (G2, G4). It cascaded to the two cards the
      // deleting tab knew. The new card exists on one side only and is taken as it is (G1): a live card whose
      // required `list` names a deleted list, which is an orphan (R11): kept in the data and in the file, left
      // out of ordinary queries, listed by store.orphans(). Nothing was lost and nothing came back from the dead.
      const wantD = { listLive: false, listDeleted: true, cascaded: gone.names, cardLive: true, cardList: gone.list, listed: false, children: 0, orphans: [gone.id], live: 40 }
      t.eq(seenD, [wantD, wantD], tag + '(d) G1, G4, R11 both tabs converge on: the list deleted with the cards it had, the new card alive as an orphan')
      const fileList = gone.to.data.records.find((r) => r.id === gone.list)
      const fileCard = gone.to.data.records.find((r) => r.id === gone.id)
      t.ok(fileList.deleted === true && !!fileCard && fileCard.deleted !== true && fileCard.list === gone.list && fileCard.title === gone.late, tag + '(d) the file holds the same: the list\'s tombstone and the live card')
      const adopted = await A.evaluate(() => window.planfile.store.adoptOrphans())
      await converge(tabs, tag + '(d) adoptOrphans')
      const home = await both((late) => {
        const s = window.planfile.store
        const card = s.get(late)
        const list = card ? s.get(card.list) : undefined
        const board = list ? s.get(list.board) : undefined
        return { list: list ? list.name : null, board: board ? board.name : null, listed: s.list('card').some((c) => c.id === late), orphans: s.orphans().length }
      }, gone.id)
      const wantHome = { list: 'Recovered', board: 'Board A', listed: true, orphans: 0 }
      t.eq([adopted, home], [1, [wantHome, wantHome]], tag + '(d) R11 adoptOrphans() in one tab moves the card to "Recovered" on its last known board, in both tabs')
    }

    // ---- S2: a tab whose base is stale does not write over the other tab's save ----
    // Tab B saves. Tab A, which has not looked at the file since, changes another card and saves at once. Without
    // the check before the write, A's file would be `rev + 1` without B's change. An attempt in which A's poll had
    // already brought B's change in is made again.
    const cardS = ca.byTitle['B-20']
    const cardT = ca.byTitle['A-20']
    let stale = null
    for (let attempt = 1; attempt <= TRIES && stale === null; attempt++) {
      const from = await converge(tabs, tag + 'S2 before attempt ' + attempt)
      await B.evaluate(async ({ id, n }) => {
        const p = window.planfile
        p.store.tx('estimate', (tx) => tx.update(id, { estimate: n }))
        await p.file.saveNow()
      }, { id: cardS, n: attempt })
      const got = await A.evaluate(async ({ name, mine, theirs, n }) => {
        const p = window.planfile
        const logged = window.__log.changes.length
        const knew = p.store.get(theirs).estimate
        p.store.tx('cover', (tx) => tx.update(mine, { cover: 'cover ' + n }))
        await p.file.saveNow()
        const data = window.__t.dataOf(await window.__t.read(name))
        const rec = (id) => data.records.find((r) => r.id === id)
        return { knew, rev: data.rev, savedBy: data.savedBy, mine: rec(mine).cover, theirs: rec(theirs).estimate, origins: window.__log.changes.slice(logged).map((e) => e.origin) }
      }, { name: FILE, mine: cardT, theirs: cardS, n: attempt })
      if (got.knew !== attempt) stale = { attempt, from, got }
    }
    if (t.ok(stale !== null, tag + 'S2 tab A saved while its base was older than the file (' + TRIES + ' attempts)')) {
      const { attempt, from, got } = stale
      t.eq([got.mine, got.theirs], ['cover ' + attempt, attempt], tag + 'S2 the file changed since the tab last looked: its save does not write over the other tab\'s change')
      t.eq(got.origins, ['local', 'external'], tag + 'S2 the outside change was taken in (origin `external`) before the write')
      t.eq([got.rev - from.data.rev, got.savedBy], [2, clientA], tag + 'S2, F13 the merged result was saved as one more than the rev on disk')
    }

    // ---- (f) R3: savedBy alternates between the two tabs' client ids ----
    let rev = (await converge(tabs, tag + '(f) start')).data.rev
    const turns = []
    for (const [i, page] of [A, B, A, B].entries()) {
      const logged = await both(externalsSeen)
      const saved = await page.evaluate(async ({ name, id, n }) => {
        const p = window.planfile
        p.store.tx('turn', (tx) => tx.update(id, { estimate: n }))
        await p.file.saveNow()
        const data = window.__t.dataOf(await window.__t.read(name))
        return { rev: data.rev, savedBy: data.savedBy }
      }, { name: FILE, id: cardT, n: 10 + i })
      const settled = await converge(tabs, tag + '(f) turn ' + (i + 1))
      const externals = await both(externalsSeen)
      const saver = i % 2
      turns.push({ savedBy: saved.savedBy, step: saved.rev - rev, echo: settled.data.rev - saved.rev, own: externals[saver] - logged[saver], other: externals[1 - saver] - logged[1 - saver] })
      rev = settled.data.rev
    }
    t.eq(turns.map((x) => x.savedBy), [clientA, clientB, clientA, clientB], tag + '(f) R3 `savedBy` in the file alternates between the two tabs\' client ids')
    t.eq(turns.map((x) => [x.step, x.echo]), [[1, 0], [1, 0], [1, 0], [1, 0]], tag + '(f) F13, S7 each save is exactly one rev, and the other tab merges it without writing back')
    t.eq(turns.map((x) => [x.own, x.other]), [[0, 1], [0, 1], [0, 1], [0, 1]], tag + '(f) S1 the saving tab never takes its own write for an outside change; the other tab sees exactly one')

    // ---- W6: the lock ----
    if (mode.locks) {
      const lockName = 'planfile:' + docId
      const names = await both(() => Array.from(new Set(window.__lockNames)))
      t.ok(names.every((list) => list.includes(lockName)), tag + 'W6 both tabs hold the lock planfile:<docId> around their reads and writes', JSON.stringify(names))
      t.ok(names.every((list) => list.every((n) => n === lockName || n === 'planfile:file:' + FILE)), tag + 'W6 no other lock is asked for (planfile:file:<name> stands in until the file has a docId)', JSON.stringify(names))
      // tab B holds the lock; tab A's save has to wait for it
      await B.evaluate((name) => new Promise((held) => {
        navigator.locks.request(name, () => new Promise((release) => {
          window.__release = release
          held()
        }))
      }), lockName)
      const waited = await A.evaluate(async ({ name, id }) => {
        const p = window.planfile
        const before = await window.__t.stat(name)
        p.store.tx('held', (tx) => tx.update(id, { cover: 'held back' }))
        window.__pending = p.file.saveNow()
        await window.__t.sleep(800)
        const during = await window.__t.stat(name)
        return { untouched: before.lastModified === during.lastModified && before.size === during.size, dirty: p.file.status.dirty, state: p.file.status.state }
      }, { name: FILE, id: cardT })
      await B.evaluate(() => window.__release())
      const released = await A.evaluate(async (name) => {
        await window.__pending
        await window.__t.saved()
        return window.__t.dataOf(await window.__t.read(name)).records.some((r) => r.cover === 'held back')
      }, FILE)
      t.eq(waited, { untouched: true, dirty: true, state: 'linked' }, tag + 'W6 the tabs take turns: while another tab holds planfile:<docId>, a save waits and the file is not touched')
      t.ok(released, tag + 'W6 and the save goes through as soon as the lock is released')
    }

    // ---- the end: both tabs once more, and the file ----
    const last = await converge(tabs, tag + 'the end')
    const [ea, eb] = await both(census)
    t.ok(ea.titles.length === 41 && eb.titles.length === 41 && new Set(Object.values(ea.nums)).size === 41, tag + 'the end: 41 live cards with 41 different numbers in both tabs', JSON.stringify([ea.titles.length, eb.titles.length]))
    t.eq(ea.nums, eb.nums, tag + 'the end: R14 the numbers are the same in both tabs')
    t.eq(await both(health), [fine, fine], tag + 'the end: neither tab ever left `linked`, raised an error event or had a saveNow() reject')
    const text = await A.evaluate((name) => window.__t.read(name), FILE)
    const dataText = extractDataText(text)
    let parsed = null
    try {
      parsed = parseDataText(dataText)
    } catch (err) {
      parsed = null
    }
    if (t.ok(parsed !== null && dataText === last.dataText, tag + 'the end: the file parses')) {
      const normal = normaliseData(parsed)
      t.ok(!normal.changed && normal.problems.length === 0, tag + 'the end: R8, R9 nothing in the file needs repair or quarantine')
      t.ok(serializeData(normal.data) === dataText, tag + 'the end: F8 to F12 the data text is in canonical layout (parsing and serialising it again gives the same text)')
      t.ok(text.includes('>\n' + dataText + '\n</scr' + 'ipt>'), tag + 'the end: F3 the data block body is newline, data text, newline')
      t.eq([parsed.docId, parsed.format, extractParts(text).title], [docId, 'planfile', 'Two tabs'], tag + 'the end: F5, F12 one docId, and the title is the workspace name')
    }
    t.ok(shellOf(text) === shellOf(html), tag + 'the end: P3 outside the data block and the title, the file is byte for byte the built file')
    t.eq([A.errors, B.errors], [[], []], tag + 'no console error in either tab')
  } finally {
    if (made) await made.ctx.close().catch(() => {})
  }
}

const b = await launch()
try {
  for (const mode of [{ locks: true }, { locks: false }]) {
    try {
      await run(b, mode)
    } catch (err) {
      t.ok(false, (mode.locks ? '[locks] ' : '[no locks] ') + 'the two-tab run got to its end', String((err && err.stack) || err))
    }
  }
} finally {
  await b.close()
}
t.done()
