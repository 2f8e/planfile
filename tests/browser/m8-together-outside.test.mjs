// The extras together, outside changes (docs/PROGRESS.md box X11; docs/BOARD.md rule 2).
//
// Each extra was proven by its owner alone, with `store.tx` in the page standing in for "elsewhere". Here they are
// on ONE board, next to each other, and "elsewhere" is real wherever the harness allows it, with the instrument of
// tests/browser/m8-outside.test.mjs (copied here: nothing new goes into tests/lib this round):
//   tab     a second tab on the same file changes the workspace and saves; this page hears it through the file
//   disk    the file is edited by hand: the same header and stamps, other record lines
//   writer  another program loads the file, changes it and saves it: a new header
//   page    `store.tx(…, { origin: 'external' })` in the page itself, for the long tail of cases
// Every assertion says which one it used: [tab], [disk], [writer], [page].
//
// What is held to:
//   1. for every surface of an extra that can be open with something typed or chosen in it (the member picker, the
//      sheet "Members", a comment being written and one being edited, the popover "Dates", the cover picker, the
//      estimate field, the popover "Estimate unit", the template picker, the card dialog itself, the popover
//      "Group", "Add a card" of a lane, the pickers of the bar of the selection):
//      (a) a change from elsewhere changes what the surface shows, and what was typed stays, in the same field;
//      (b) what the surface stands on is taken away (its card archived or deleted, a member deleted, its list
//          archived, the board archived or deleted): it shows the new truth or closes; at most one toast; the focus
//          is somewhere a keyboard user can go on from; no error; this page writes nothing by itself.
//          A picker or popover that held at most a short value (a search, a rename, typed dates, a unit, a
//          number) closes quietly (docs/BOARD.md rule 2): no toast of its own. Text that was WRITTEN (a comment, a
//          description, a title in "Add a card") does not go without a word: it is kept, and the page says so or
//          offers it again.
//      Where a surface does neither today, or stays open on a card that left the screen, a comment says "left
//      open": that is in the report of the round, not pinned here.
//   2. Undo and redo across extras after an outside change: a step made here is undone alone, and theirs stays.
//   3. Two changes to one card, from here and from elsewhere, in different extras: both hold, in both tabs and in
//      the file.
//   4. In lanes by member and by label: a card under the pointer that is changed elsewhere moves to its new lane and
//      the counts follow; a card in flight that is changed elsewhere is written, at the drop, as it is now. Selected
//      cards that are archived, deleted or moved away elsewhere leave the selection, the bar and its pickers count
//      what is left, and a step for many cards (a picker of the bar, a drag of all as one, its Undo) leaves alone
//      what went elsewhere.
// And the store validates at the end of every scenario.
//
// Set M8_ONLY to a part of a scenario's name to run only the scenarios that match, M8_LANES=1 to run them one
// after the other, M8_SAY=1 to print what was seen where the file only looks, M8_SHOTS to a folder for a picture
// of the board in lanes.

import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith, toSettings } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, extractDataText, locateDataBlock, parseDataText, serializeData, spliceFile, titleOf } from '../../src/core/format.js'
import { fillMissing, normaliseData } from '../../src/core/normalise.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8 the extras together: outside changes (browser)')
const html = distText()
const ONLY = process.env.M8_ONLY || ''
const SAY = !!process.env.M8_SAY // for whoever tunes this file: print what was seen where the file only looks
const SHOTS = process.env.M8_SHOTS || '' // a folder: pictures of the board in lanes are put there

// ---------------------------------------------------------------------------------------------------------------
// The fixture: ONE board that carries every extra at once, and a second board.
//   labels; six members (one card with five of them); comments (one card with twenty-five); nine templates, so
//   that the picker has its search field; a start date, a due date with a time and a repeat rule; a band cover and
//   a whole-card cover; estimates, with a sum in the head of the list; a card limit; a list that completes its
//   cards. Six cards of "Inbox" and two of "Spare" carry everything at once: a scenario opens a surface on one of
//   them and has it taken away.
// ---------------------------------------------------------------------------------------------------------------

const DAY = 86400000
const TODAY = Date.now() // read once: a run that crosses midnight goes on meaning the same days
const pad = (n) => String(n).padStart(2, '0')
/** The day `n` days from today, as a date of the workspace: 2027-01-05. */
const day = (n) => {
  const d = new Date(TODAY + n * DAY)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}
/** The same day as the keys a date field takes them in this browser (en-US): 01052027. */
const keysOf = (date) => date.slice(5, 7) + date.slice(8, 10) + date.slice(0, 4)

function fixture() {
  let ms = Date.now() - 40 * DAY
  let seed = 20261224
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'fxt1' }), now, rand })
  const ids = store.tx('fixture', (tx) => {
    tx.update('ws', { name: 'Together Works' })
    const label = { red: tx.create('label', { name: 'Urgent', color: 'red' }), blue: tx.create('label', { name: 'Later', color: 'blue' }), green: tx.create('label', { name: 'Fine', color: 'green' }) }
    const member = {}
    for (const [key, name, color] of [['ann', 'Ann Bell', 'green'], ['bob', 'Bob Stone', 'blue'], ['cy', 'Cy Young', 'teal'], ['dee', 'Dee Ray', 'pink'], ['eve', 'Eve Moss', 'yellow'], ['fay', 'Fay Wren', 'orange']]) member[key] = tx.create('member', { name, color })
    const notes = {}
    const checks = {}
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    /** A card with every extra at once: labels, two members, a start, a due date with a time, a rule, a band, an estimate, a checklist, three comments. */
    const full = (list, title, extra) => {
      const id = card(list, title, { desc: 'What **this** is about.', labels: [label.red, label.blue], assignees: [member.ann, member.bob], start: day(2), due: day(5) + 'T09:30', recur: { unit: 'week', every: 1 }, cover: 'green', estimate: 3, ...extra })
      checks[id] = ['Freeze the list', 'Write the guide'].map((text) => tx.create('check', { card: id, text }))
      notes[id] = [['First **bold** thought', member.ann], ['Second thought', member.bob], ['Third, by Fay', member.fay]].map(([body, author]) => tx.create('comment', { card: id, body, author }))
      return id
    }

    const board = tx.create('board', { name: 'Together' })
    const list = (name, extra) => tx.create('list', { board, name, ...extra })
    const inbox = list('Inbox')
    const doing = list('Doing', { wip: 3 })
    const done = list('Done', { doneRule: true })
    const patterns = list('Patterns')
    const spare = list('Spare')
    const v = ['Card A', 'Card B', 'Card C', 'Card D', 'Card E', 'Card F'].map((title) => full(inbox, title))
    const five = card(inbox, 'Five of us', { assignees: [member.ann, member.bob, member.cy, member.dee, member.eve], estimate: 2 })
    const talk = card(inbox, 'Much said')
    notes[talk] = Array.from({ length: 25 }, (_, i) => tx.create('comment', { card: talk, body: 'Said, number ' + (i + 1), author: i % 2 ? member.ann : member.bob }))
    const whole = card(inbox, 'Whole cover', { cover: 'blue full', estimate: 8 })
    const plain = card(inbox, 'Plain card')
    const d = [full(doing, 'Doing one'), card(doing, 'Doing two')]
    const finished = card(done, 'Finished', { done: true, doneAt: new Date(ms).toISOString(), estimate: 1 })
    const tpl = [full(patterns, 'Bug report', { template: true, start: null, due: null, recur: null })]
    for (const title of ['Release checklist', 'Retro', 'Onboarding', 'Incident', 'Interview', 'Weekly review']) tpl.push(card(patterns, title, { template: true }))
    const s = [full(spare, 'Spare one'), full(spare, 'Spare two')]

    const other = tx.create('board', { name: 'Elsewhere' })
    const shelf = tx.create('list', { board: other, name: 'Shelf' })
    const otherTpl = ['Customer call', 'Meeting notes'].map((title) => card(shelf, title, { template: true }))
    const otherCards = [full(shelf, 'Over there'), card(shelf, 'Over there too')]
    return { label, member, board, inbox, doing, done, patterns, spare, v, five, talk, whole, plain, d, finished, tpl, s, notes, checks, other: { id: other, shelf, tpl: otherTpl, c: otherCards } }
  })
  const data = store.data()
  return { ids, data, text: fileWith(html, serializeData(data)) }
}
const fx = fixture()
const ids = fx.ids
const M = ids.member

// ---------------------------------------------------------------------------------------------------------------
// In the page: readers (window.__b), the log of changes, and the count of repaints per frame.
// ---------------------------------------------------------------------------------------------------------------

function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, root) => Array.from((root || document).querySelectorAll(q(name)))
  const first = (name, root) => (root || document).querySelector(q(name))
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const one = (name, root) => all(name, root).find(seen) || null
  const store = () => window.planfile.store
  const words = (el) => (el ? el.textContent : null)

  // Changes: every one is logged as origin:label; an outside change is counted.
  window.__log = []
  window.__ext = 0
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) {
        value.on('change', (e) => {
          window.__log.push(e.origin + ':' + e.label)
          if (e.origin !== 'local' && e.origin !== 'undo' && e.origin !== 'redo') window.__ext++
        })
      }
    },
  })

  // Repaints (rule 7): the board's `paint` is the only function of that name that is handed to requestAnimationFrame.
  // `most` is the highest number of paints that were waiting for a frame at one time.
  window.__paint = { n: 0, most: 0 }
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
    }
    return id
  }
  window.cancelAnimationFrame = (id) => {
    waiting.delete(id)
    return unraf(id)
  }

  // A toast leaves by itself after a few seconds. Here every toast stays until the test closes it, so that "at most
  // one toast" counts what was said and not what a slow machine left of it: timers of three seconds and more are
  // not started. (The engine looks at the file once a second: that goes on.)
  window.__hold = true
  const later = window.setTimeout.bind(window)
  window.setTimeout = (fn, ms, ...rest) => (window.__hold && ms >= 3000 ? 0 : later(fn, ms, ...rest))

  const nameOf = (el) => {
    if (!el || el === document.body) return 'BODY'
    if (el === document.documentElement) return 'HTML'
    const own = el.closest('[data-test]')
    const rec = el.closest('[data-id]')
    return [own ? own.getAttribute('data-test') : el.tagName, rec ? rec.getAttribute('data-id') : null]
  }
  const tileOf = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const field = (el) => (el ? { value: el.value, caret: [el.selectionStart, el.selectionEnd], focused: document.activeElement === el, same: el.__marked === true } : null)
  const within = (inside) => (inside ? one(inside) || document.createElement('div') : document)

  window.__b = {
    count: (name) => all(name).filter(seen).length,
    text: (name, id) => {
      const el = all(name).find((x) => seen(x) && (!id || x.closest('[data-id="' + id + '"]')))
      return el ? el.textContent : null
    },
    attr: (name, attr) => (one(name) ? one(name).getAttribute(attr) : null),
    value: (name) => (one(name) ? one(name).value : null),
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
    /** A text field (inside the surface `inside`, when two carry one name): what it holds, the caret, the focus, and whether it is still the node that was marked. */
    field: (name, inside) => field(one(name, within(inside))),
    mark: (name, inside) => {
      const el = one(name, within(inside))
      if (el) el.__marked = true
      return !!el
    },
    pop: () => {
      const pops = Array.from(document.querySelectorAll('.pf-pop')).filter(seen)
      return pops.length ? pops[pops.length - 1].getAttribute('data-test') : null
    },
    sheets: () => Array.from(document.querySelectorAll('.pf-sheet')).filter(seen).map((el) => el.getAttribute('data-test')),
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind') || '', first('toast-text', el) ? first('toast-text', el).textContent : el.textContent]),
    board: () => (first('board-name') ? first('board-name').textContent : first('board-name-input') ? '(being renamed)' : null),
    lists: () => all('list-column').map((el) => (first('list-name', el) ? first('list-name', el).textContent : null)),
    cards: (listId) => all('card-tile', document.querySelector(q('list-column') + '[data-id="' + listId + '"]') || document.createElement('div')).map((el) => el.getAttribute('data-id')),
    tile: (id) => (tileOf(id) ? first('card-title', tileOf(id)).textContent : null),
    rows: (name) => all(name).filter(seen).map((el) => el.getAttribute('data-id') || el.textContent),

    // ---- what the extras show ----
    /** A tile: its faces, the count of its comments, its dates, its cover, its estimate, its template flag. */
    face: (id) => {
      const el = tileOf(id)
      if (!el) return null
      const cover = first('cover-tile', el)
      const repeat = first('card-repeat', el)
      return {
        members: first('card-members', el) ? first('card-members', el).getAttribute('title') : null,
        more: words(first('card-face-more', el)),
        comments: words(first('comments-badge', el)),
        dates: words(first('card-due', el) || first('card-start', el)),
        repeat: repeat ? repeat.getAttribute('title') : null,
        cover: cover ? cover.getAttribute('data-color') + ' ' + cover.getAttribute('data-size') : null,
        estimate: words(first('card-estimate', el)),
        template: !!first('template-flag', el),
      }
    },
    /** The head of a list: its count as it is read out, and the sum of its estimates. */
    head: (id) => {
      const el = document.querySelector(q('list-column') + '[data-id="' + id + '"]')
      if (!el) return null
      return { count: first('list-count', el) ? first('list-count', el).getAttribute('aria-label') : null, sum: first('list-estimate', el) ? first('list-estimate', el).getAttribute('title') : null }
    },
    /** The card dialog: whose it is, and what each extra shows in it. */
    dlg: () => {
      const d = one('card-dialog')
      if (!d) return null
      const band = first('cover-band', d)
      return {
        id: d.getAttribute('data-id'),
        title: words(first('dialog-title', d)),
        members: first('members-value', d) ? first('members-value', d).getAttribute('aria-label') : null,
        dates: words(first('dialog-due', d)),
        cover: band && seen(band) ? band.getAttribute('data-color') + ' ' + band.getAttribute('data-size') : null,
        estimate: first('estimate-input', d) ? first('estimate-input', d).value : null,
        unit: words(first('estimate-unit', d)),
        template: seen(first('template-notice', d)),
        archived: seen(first('dialog-archived', d)),
        comments: all('comments-item', d).map((x) => x.getAttribute('data-id')),
      }
    },
    /** The comments of the open dialog: [id, who, body] of each row. */
    comments: () => all('comments-item').filter(seen).map((el) => [el.getAttribute('data-id'), seen(first('comments-author', el)) ? words(first('comments-author', el)) : null, words(first('comments-body', el))]),
    /** The member picker: [id, name, ticked] of each row that shows. */
    picker: () => all('member-row').filter(seen).map((el) => [el.getAttribute('data-id'), words(first('member-name', el)), first('member-toggle', el).getAttribute('aria-pressed')]),
    /** The sheet "Members": [id, name, colour of the face] of each row. */
    sheet: () => all('members-row').filter(seen).map((el) => [el.getAttribute('data-id'), words(first('members-row-name', el)) || '(being edited)', el.querySelector('.pf-face') ? el.querySelector('.pf-face').getAttribute('data-color') : null]),
    /** The popover "Dates": what its fields hold. */
    dates: () => (one('due-picker') ? { start: first('dates-start').value, date: first('due-date').value, time: first('due-time').value, repeat: first('dates-repeat').value, note: seen(first('due-note')) ? first('due-note').textContent : '', done: first('due-done') ? first('due-done').checked : null } : null),
    /** The cover picker: the colour and the size that are chosen. */
    chosen: () => {
      if (!one('cover-picker')) return null
      const on = (name, attr) => all(name).filter((el) => seen(el) && el.getAttribute('aria-checked') === 'true').map((el) => el.getAttribute(attr))[0] || null
      return [on('cover-color', 'data-color'), on('cover-size', 'data-size')]
    },
    /** The colour or the size of the cover picker that the keyboard is on. */
    walked: () => {
      const at = document.activeElement
      return at && at.closest('[data-test="cover-picker"]') ? at.getAttribute('data-color') || at.getAttribute('data-size') || at.getAttribute('data-test') : null
    },
    /** The template picker: the ids of its rows, in order. */
    templates: () => (one('template-picker') ? all('template-row').filter(seen).map((el) => el.getAttribute('data-id')) : null),

    // ---- lanes ----
    /** What the board is grouped by, and its lanes: { by, lanes: [[id, name, count]] }. */
    lanes: () => ({ by: first('canvas') ? first('canvas').getAttribute('data-lanes') : null, lanes: all('lane').map((el) => [el.getAttribute('data-lane'), words(el.querySelector('.pf-lane-name')), words(first('lane-count', el))]) }),
    /** How many cards a lane says it has. */
    lane: (id) => {
      const el = all('lane').find((x) => x.getAttribute('data-lane') === id)
      return el ? words(first('lane-count', el)) : null
    },
    /** Where the page shows a card: [list, lane]. */
    where: (id) => {
      const el = tileOf(id)
      if (!el) return null
      const cell = el.closest(q('lane-cell'))
      return [el.closest(q('list-column')).getAttribute('data-id'), cell ? cell.getAttribute('data-lane') : null]
    },
    /** The card that is in flight under the pointer. */
    flying: () => {
      const el = document.querySelector('.pf-card[data-dragging]')
      return [first('drag-ghost') ? 'ghost' : null, el ? el.getAttribute('data-id') : null]
    },

    // ---- the selection ----
    /** The tiles that are marked as selected, and what the bar says (null: no bar). */
    selected: () => ({ ids: all('card-tile').filter((el) => el.getAttribute('data-selected') === 'true').map((el) => el.getAttribute('data-id')), bar: one('select-bar') ? words(first('select-count')) : null }),
    /** The rows of "Labels…" or "Members…" of the bar: { id: its box, "true", "false" or "mixed" }. */
    shares: (name) => Object.fromEntries(all(name).filter(seen).map((el) => [el.getAttribute('data-id'), el.getAttribute('aria-checked')])),
    /** A select: what is chosen, and what it offers. */
    options: (name) => (one(name) ? { value: one(name).value, ids: Array.from(one(name).options, (o) => o.value) } : null),

    // ---- the store ----
    rec: (id, fields) => {
      const r = store().get(id)
      return r ? fields.map((f) => store().value(r, f)) : null
    },
    unit: () => (store().value(store().get('ws'), 'settings') || {}).estimateUnit || null,
    notes: (cardId) => store().children(cardId, 'comment').map((c) => c.body).sort(),
    me: () => {
      try {
        return JSON.parse(localStorage.getItem('planfile:ui:' + store().docId)).me || null
      } catch {
        return null
      }
    },
    health: () => {
      const s = store()
      const data = s.data()
      return { problems: (s.problems || []).length, orphans: s.orphans().length, quarantine: (data.quarantine || []).length, errors: all('toast').filter((el) => el.getAttribute('data-kind') === 'error').map((el) => el.textContent) }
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
/** Wait until a reader gives a value that has these keys with these values (a part of what a surface shows). */
async function seePart(page, method, args, want, name) {
  const part = (got) => (got ? Object.fromEntries(Object.keys(want).map((key) => [key, got[key]])) : got)
  const ok = await until(page, ([m, a, w]) => {
    const got = window.__b[m](...a)
    return !!got && JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(w)).map((key) => [key, got[key]]))) === w
  }, [method, args, JSON.stringify(want)], 8000)
  t.eq(ok ? want : part(await B(page, method, ...args)), want, name)
}
const log = (page) => inPage(page, () => window.__log.splice(0))
const locals = (entries) => entries.filter((x) => x.startsWith('local:'))
const frames = (page, n = 2) => inPage(page, (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step() }), n)
const say = (...args) => SAY && console.log('#', ...args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))))

// Scenarios are independent (each opens its own pages on its own file), so two run side by side.
const LANES = Math.max(1, Number(process.env.M8_LANES) || 2)
const scenarios = []
function scenario(name, fn) {
  if (!ONLY || name.includes(ONLY)) scenarios.push([name, fn])
}
async function runScenarios() {
  const lane = async () => {
    while (scenarios.length) {
      const [name, fn] = scenarios.shift()
      const from = Date.now()
      try {
        await fn()
      } catch (err) {
        t.ok(false, name + ': ran to the end', err && err.stack ? err.stack : String(err))
      }
      console.log('# ' + ((Date.now() - from) / 1000).toFixed(1) + ' s  ' + name)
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
async function world({ tab = false, viewport = { width: 1440, height: 900 } } = {}) {
  const file = 'together-' + ++worlds + '.html'
  const url = '/' + file
  b.server.put(url, fx.text)
  const ctx = await b.newContext({ viewport })
  const init = '(' + installReaders.toString() + ')();'
  const A = await openPage(ctx, url, { view: 'board', init })
  await A.waitForSelector(q('canvas'))
  await inPage(A, async (name) => {
    await window.__t.seed(name, await (await fetch(location.href)).text())
    await window.__t.link(name)
    await window.__t.saved()
  }, file)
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
  await until(A, () => window.__b.attr('file-chip', 'data-state') === 'linked')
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

//   ['delete-member', id]   the member comes off every card and is deleted, as "Delete member" of the sheet does it
//   ['unit', word]           the estimate unit of the workspace, the other settings kept
const APPLY = [
  'for (const [kind, a, b] of ops) {',
  '  if (kind === "update") tx.update(a, b)',
  '  else if (kind === "remove") tx.remove(a)',
  '  else if (kind === "move") tx.move(a, b)',
  '  else if (kind === "create") tx.create(a, b)',
  '  else if (kind === "delete-member") { for (const c of store.list("card", { where: { assignees: a } })) tx.update(c.id, { assignees: store.value(c, "assignees").filter((id) => id !== a) }); tx.remove(a) }',
  '  else if (kind === "unit") tx.update("ws", { settings: { ...store.value(store.get("ws"), "settings"), estimateUnit: a } })',
  '  else throw new Error("unknown step " + kind)',
  '}',
].join('\n')
const apply = new Function('tx', 'ops', 'store', APPLY)

/**
 * Wait until the page holds the outside change and has painted it: every record the steps update, move or remove
 * is as they left it (a field that is an object is compared key by key, whatever the order of its keys); steps
 * that only create wait for an outside change to be heard at all.
 */
async function landed(w, from, how, ops = []) {
  const ok = await until(w.A, ([from, ops]) => {
    const s = window.planfile.store
    const plain = (x) => (Array.isArray(x) ? x.slice().sort() : x === undefined || x === false ? null : x) // a field that is not set reads as its default
    const flat = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? JSON.stringify(Object.keys(x).sort().map((key) => [key, x[key]])) : JSON.stringify(plain(x)))
    const checks = ops.filter((op) => op[0] !== 'create' && !(op[0] === 'move' && !op[2].parent))
    if (!checks.length) return window.__ext > from
    return checks.every(([kind, id, patch]) => {
      if (kind === 'unit') return (s.value(s.get('ws'), 'settings') || {}).estimateUnit === id
      const rec = s.get(id)
      if (kind === 'remove' || kind === 'delete-member') return !rec
      if (!rec) return false
      if (kind === 'move') return (rec.list || rec.board || rec.card) === patch.parent
      return Object.keys(patch).every((key) => flat(rec[key]) === flat(patch[key]))
    })
  }, [from, ops], 20000)
  if (!ok) throw new Error('the outside change [' + how + '] never arrived in the page: ' + JSON.stringify(ops))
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
/** Nobody is about to write the file: a second tab that is just saving would overwrite a hand edit (m8-outside). */
async function quietFile(w) {
  if (w.B) await caughtUp(w)
  await settled(w)
}
const settled = (w) => Promise.all([w.A, w.B].filter(Boolean).map((p) => inPage(p, () => window.__t.saved())))

const outside = {
  /** A second tab on the same file makes the change and saves it. */
  async tab(w, ops, { told = true } = {}) {
    if (!w.B) throw new Error('this world has no second tab')
    await caughtUp(w)
    const from = await mark(w)
    await inPage(w.B, async ([src, ops]) => {
      window.planfile.store.tx('In the other tab', (tx) => new Function('tx', 'ops', 'store', src)(tx, ops, window.planfile.store))
      await window.planfile.file.saveNow()
    }, [APPLY, ops])
    if (told) await nudge(w, 'tab') // `told: false`: nothing is sent to the page (a drag is in flight); the engine's own look at the file finds it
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
  /** The second tab takes its last step back (Undo there) and saves: the record `id`, which that step deleted, is here again. */
  async undone(w, id) {
    await inPage(w.B, async () => {
      window.planfile.store.undo()
      await window.planfile.file.saveNow()
    })
    await inPage(w.A, () => window.dispatchEvent(new Event('focus')))
    if (!(await until(w.A, (id) => !!window.planfile.store.get(id), id, 20000))) throw new Error('what the other tab brought back never arrived in the page: ' + id)
    await frames(w.A, 2)
  },
  /** The stand-in: a transaction in the page itself that says it came from outside. Not undoable, like the real ones. */
  async page(w, ops) {
    const from = await mark(w)
    await inPage(w.A, ([src, ops]) => window.planfile.store.tx('From outside', (tx) => new Function('tx', 'ops', 'store', src)(tx, ops, window.planfile.store), { origin: 'external' }), [APPLY, ops])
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
    } else if (kind === 'delete-member') {
      find(a)
      recs = recs.filter((r) => r.id !== a)
      for (const r of recs) {
        if (r.type === 'card' && Array.isArray(r.assignees)) r.assignees = r.assignees.filter((id) => id !== a)
      }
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
  store.tx('Another program', (tx) => apply(tx, ops, store))
  store.setBookkeeping({ rev: (store.header.rev || 0) + 1, savedAt: new Date().toISOString(), savedBy: clock.client, hlc: clock.peek() })
  const data = store.data()
  return spliceFile(fileText, serializeData(data), titleOf(data))
}

// ---------------------------------------------------------------------------------------------------------------
// What every scenario holds to.
// ---------------------------------------------------------------------------------------------------------------

/** Type into the field that has the focus, leave the caret two characters before the end, and mark the node. */
async function typeInto(w, name, text, inside) {
  await w.A.keyboard.type(text)
  await w.A.keyboard.press('ArrowLeft')
  await w.A.keyboard.press('ArrowLeft')
  await B(w.A, 'mark', name, inside)
  const now = await B(w.A, 'field', name, inside)
  if (!now || !now.value.endsWith(text) || !now.focused) throw new Error('could not type into ' + name + ': ' + JSON.stringify(now) + '; the focus is on ' + JSON.stringify(await B(w.A, 'focus')))
  return now
}
/** X11: the field is the same node, with the same text, caret and focus as before the outside change. */
async function kept(w, name, before, words, inside) {
  t.eq(await B(w.A, 'field', name, inside), { ...before, same: true }, 'X11: ' + words + ': what was typed is kept, in the same field, with its caret and the focus')
}
/** Put the toasts away, so that the next count is of what the next change made the page say. */
async function noToasts(w) {
  await inPage(w.A, () => document.querySelectorAll('[data-test="toast-close"]').forEach((el) => el.click()))
  if (!(await until(w.A, () => window.__b.toasts().length === 0, null, 8000))) throw new Error('the toasts did not close')
}
/**
 * X11, after an outside change: one line for each thing that is held to. At most one toast (the toasts were put
 * away before the change); the focus is somewhere a keyboard user can go on from; no error is shown or logged; and
 * this page wrote nothing of its own (`wrote: null` leaves that open). → what the toasts say.
 */
async function calm(w, words, { wrote = [] } = {}) {
  await until(w.A, () => window.__b.adrift() === '', null, 5000) // a surface that closed hands the focus on with the next repaint
  const said = await B(w.A, 'toasts')
  t.ok(said.length <= 1, 'X11: ' + words + ': at most one toast', JSON.stringify(said))
  t.eq(await B(w.A, 'adrift'), '', 'X11: ' + words + ': the focus is somewhere a keyboard user can go on from', JSON.stringify(await B(w.A, 'focus')))
  t.eq([(await B(w.A, 'health')).errors, w.A.errors], [[], []], 'X11: ' + words + ': no error is shown and none is in the console')
  const entries = locals(await log(w.A))
  if (wrote !== null) t.eq(entries, wrote, words + ': this page wrote ' + (wrote.length ? 'only that' : 'nothing of its own'))
  else say(words, 'this page wrote', entries)
  return said.map((x) => x[1])
}
const CLEAN = { problems: 0, orphans: 0, quarantine: 0, errors: [] }

/** What a person does on the page, by pointer and keys. */
function drive(w) {
  const A = w.A
  const T = w.T
  const d = {
    /** A click on the title of a tile opens the card. */
    async open(id) {
      await w.card(id).locator(q('card-title')).click()
      await A.waitForSelector(q('card-dialog', id))
    },
    /** The sheet "Members", from the "⋯" menu of the top bar. */
    async sheet() {
      await toSettings(A, 'members')
      await T('settings').waitFor()
    },
    /** "This is me" on a row of the sheet "Members". */
    async me(id) {
      await d.sheet()
      await T('members-row', id).locator(q('members-me')).click()
      await A.keyboard.press('Escape')
      await T('settings').waitFor({ state: 'detached' })
    },
    /** The pencil of a row of the sheet "Members", and a new name half typed. */
    async rename(id, text) {
      await T('members-row', id).locator(q('members-edit')).click()
      return typeInto(w, 'members-name', text, 'members-editor')
    },
    /** The menu of a card, from its tile. */
    async cardMenu(id) {
      await w.card(id).hover()
      await w.card(id).locator(q('card-menu')).click()
      await T('card-menu-pop').waitFor()
    },
    /** A row of the card menu that opens a picker on the tile. */
    async pick(id, row, picker) {
      await d.cardMenu(id)
      await T(row).click()
      await T(picker).waitFor()
    },
    picker: (id) => d.pick(id, 'card-menu-members', 'member-picker'),
    dates: (id) => d.pick(id, 'card-menu-due', 'due-picker'),
    cover: (id) => d.pick(id, 'card-menu-cover', 'cover-picker'),
    /** "Estimate unit…" in the menu of a list, and a word typed over the unit. */
    async unit(listId, text) {
      await w.list(listId).locator(q('list-menu')).click()
      await T('list-menu-estimate-unit').click()
      await T('estimate-unit-pop').waitFor()
      return typeInto(w, 'estimate-unit-input', text)
    },
    /** The templates, from the foot of a list, and a search typed. */
    async templates(listId, text) {
      await w.list(listId).locator(q('template-open')).click()
      await T('template-picker').waitFor()
      return typeInto(w, 'template-search', text)
    },
    /** A date typed into a date field of the popover "Dates". */
    async date(name, value) {
      await T(name).click({ position: { x: 8, y: 10 } })
      await A.keyboard.type(keysOf(value))
    },
    /** A comment written and posted in the open dialog. */
    async comment(text) {
      await T('comments-open').click()
      await A.keyboard.type(text)
      await A.keyboard.press('Control+Enter')
      await T('comments-input').waitFor({ state: 'hidden' })
    },
    /** Back to the board: every layer closed with Escape. */
    async home() {
      for (let i = 0; i < 8 && ((await B(A, 'sheets')).length > 0 || (await B(A, 'pop')) !== null); i++) {
        await A.keyboard.press('Escape')
        await frames(A)
      }
    },
    /** The board was archived elsewhere: it is brought back from there, and chosen again in the switcher. */
    async back() {
      await outside.page(w, [['update', ids.board, { archived: false }]])
      await d.home()
      await noToasts(w)
      if ((await B(A, 'board')) !== 'Together') {
        await T('board-picker').click()
        await A.locator('.pf-bs-row[data-id="' + ids.board + '"] ' + q('board-option')).click()
      }
      if (!(await until(A, () => window.__b.board() === 'Together'))) throw new Error('the board did not come back')
      await d.home()
      await log(A)
    },
  }
  return d
}

const cardArchived = (id) => [['update', id, { archived: true, archivedAt: new Date().toISOString() }]]
const listArchived = (id) => [['update', id, { archived: true }]]
const boardArchived = () => [['update', ids.board, { archived: true }]]
const GONE = 'The card you had open was deleted'

/**
 * (b): what a surface stands on is taken away. The toasts are put away first, so that the count after it is of
 * what this change made the page say. → { said, pop, sheets, board }: what the toasts say and what is on the screen.
 */
async function gone(w, how, ops, words, options) {
  await noToasts(w)
  await log(w.A)
  await outside[how](w, ops)
  const said = await calm(w, '[' + how + '] ' + words, options)
  const now = { said, pop: await B(w.A, 'pop'), sheets: await B(w.A, 'sheets'), board: await B(w.A, 'board') }
  say('[' + how + '] ' + words, now, 'focus', await B(w.A, 'focus'))
  return now
}
/** X11: the board on screen went: the page shows the other board and says so, once. */
function elsewhere(now, how, words, what) {
  t.eq([now.board, now.said.length, new RegExp('was ' + what).test(now.said[0] || '')], ['Elsewhere', 1, true], 'X11: [' + how + '] ' + words + ': the page shows the other board and says once that this one was ' + what, JSON.stringify(now.said))
}
/** The end of a scenario: both tabs have saved, and the store validates. */
async function sound(w, name) {
  await settled(w)
  t.eq(await B(w.A, 'health'), CLEAN, name + ': after everything the store validates')
}

try {
  // =================================================================================================================
  // The fixture is what it says: every extra shows on one board.
  // =================================================================================================================
  scenario('the board', async () => {
    const w = await world()
    const A = w.A
    t.eq([await B(A, 'board'), await B(A, 'lists'), await B(A, 'health')], ['Together', ['Inbox', 'Doing', 'Done', 'Patterns', 'Spare'], CLEAN], 'the fixture opens on its board "Together" with five lists, and the store validates')
    const a = await B(A, 'face', ids.v[0])
    t.eq([a.members, a.comments, a.repeat, a.cover, a.estimate, a.template, typeof a.dates], ['Ann Bell, Bob Stone', '3', 'Repeats weekly', 'green band', '3', false, 'string'], 'one tile carries every extra at once: two faces, the count of its comments, its dates with the repeat mark, a band, an estimate', JSON.stringify(a))
    t.eq([(await B(A, 'face', ids.five)).members, (await B(A, 'face', ids.five)).more, (await B(A, 'face', ids.talk)).comments, (await B(A, 'face', ids.whole)).cover, (await B(A, 'face', ids.tpl[0])).template], ['Ann Bell, Bob Stone, Cy Young, Dee Ray, Eve Moss', '+2', '25', 'blue full', true], 'a card with five members shows three faces and "+2"; a card with twenty-five comments counts them; one has a whole-card cover; a template has its flag')
    const heads = [await B(A, 'head', ids.inbox), await B(A, 'head', ids.doing)]
    t.eq([/^Estimates: 28 points/.test(heads[0].sum || ''), /limit 3/.test(heads[1].count || '')], [true, true], 'the head of "Inbox" sums its estimates, and "Doing" has a card limit', JSON.stringify(heads))
  })

  // =================================================================================================================
  // The member picker, with a search typed.
  // =================================================================================================================
  scenario('member picker', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    const search = async (id, text) => {
      await d.picker(id)
      return typeInto(w, 'member-search', text)
    }
    let typed = await search(a, 'Bo')
    await see(A, 'picker', [], [[M.bob, 'Bob Stone', 'true']], 'the member picker of a card with a search typed: the one member that matches, ticked')
    await log(A)

    await outside.tab(w, [['update', M.bob, { name: 'Bobby Stone', color: 'red' }], ['create', 'member', { name: 'Boris', color: 'gray' }]])
    const rows = await B(A, 'picker')
    const boris = rows[1] ? rows[1][0] : null
    t.eq([rows, (await B(A, 'face', a)).members], [[[M.bob, 'Bobby Stone', 'true'], [boris, 'Boris', 'false']], 'Ann Bell, Bobby Stone'], 'X11: [tab] member picker with a search typed: a member is renamed and recoloured and another is added elsewhere; the rows that match the search follow, and so does the tile behind')
    await kept(w, 'member-search', typed, '[tab] member picker, a member renamed and one added')
    await outside.disk(w, [['update', a, { assignees: [M.ann] }]])
    await see(A, 'picker', [], [[M.bob, 'Bobby Stone', 'false'], [boris, 'Boris', 'false']], 'X11: [disk] member picker with a search typed: the member is taken off the card by hand; its row loses the tick')
    await kept(w, 'member-search', typed, '[disk] member picker, the card\u2019s members changed by hand')
    await outside.writer(w, [['update', a, { cover: 'purple full', estimate: 21, due: day(9), start: null, recur: null }], ['create', 'comment', { card: a, body: 'Meanwhile', author: M.cy }]])
    await seePart(A, 'face', [a], { members: 'Ann Bell', cover: 'purple full', estimate: '21', comments: '4', repeat: null }, 'X11: [writer] member picker open: another program changes the card\u2019s cover, estimate and dates and adds a comment; the tile under the picker shows them')
    t.eq(await B(A, 'pop'), 'member-picker', 'and the picker stays open on it')
    await kept(w, 'member-search', typed, '[writer] member picker, the card changed in four other extras')
    await calm(w, 'member picker through three outside changes')

    // ---- (b) ----
    let now = await gone(w, 'tab', [['delete-member', M.bob]], 'member picker with a search typed, a member it shows deleted')
    t.eq([now.pop, await B(A, 'picker')], ['member-picker', [[boris, 'Boris', 'false']]], 'X11: [tab] member picker with a search typed, a member it shows deleted: the row goes, and the picker stays with the row that still matches')
    await kept(w, 'member-search', typed, '[tab] member picker, a member it shows deleted')
    // (Its card archived, the list of its card archived, the board archived: what the picker does then is left open here.)
    await gone(w, 'page', cardArchived(a), 'member picker, its card archived')
    await d.home()
    await search(b2, 'An')
    now = await gone(w, 'tab', [['remove', b2]], 'member picker with a search typed, its card deleted')
    t.eq([now.pop, now.said], [null, []], 'X11: [tab] member picker, its card deleted: the picker closes quietly, without a toast')
    await search(ids.s[0], 'An')
    await gone(w, 'disk', listArchived(ids.spare), 'member picker, the list of its card archived')
    await d.home()
    await search(c, 'An')
    now = await gone(w, 'page', boardArchived(), 'member picker, the board archived')
    elsewhere(now, 'page', 'member picker open, the board archived', 'archived')
    await d.back()
    await search(e, 'An')
    now = await gone(w, 'writer', [['remove', ids.board]], 'member picker, the board deleted')
    t.eq(now.pop, null, 'X11: [writer] member picker, the board deleted: the picker closes')
    elsewhere(now, 'writer', 'member picker open, the board deleted', 'deleted')
    await sound(w, 'member picker')
  })

  // =================================================================================================================
  // The sheet "Members", with a rename half typed.
  // =================================================================================================================
  scenario('members sheet', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const picked = () => inPage(A, () => Array.from(document.querySelectorAll('[data-test="members-editor"] [aria-checked="true"]')).map((el) => el.getAttribute('aria-label')))
    await d.sheet()
    let typed = await d.rename(M.bob, 'Robert')
    await log(A)
    await outside.tab(w, [['update', M.bob, { color: 'red' }], ['update', M.cy, { name: 'Cyrus Young' }], ['create', 'member', { name: 'Gus', color: 'gray' }]])
    let rows = await B(A, 'sheet')
    t.eq([rows.length, rows.find((r) => r[0] === M.cy), rows[6] && rows[6].slice(1), await picked()], [7, [M.cy, 'Cyrus Young', 'teal'], ['Gus', 'gray'], ['Red']], 'X11: [tab] the sheet "Members" with a rename half typed: that member is recoloured, another renamed and one added elsewhere; the rows follow, and the form shows the new colour, which was not touched here')
    await kept(w, 'members-name', typed, '[tab] the sheet "Members", members recoloured, renamed and added', 'members-editor')
    await outside.disk(w, [['update', M.bob, { name: 'Bobby Stone' }]])
    await kept(w, 'members-name', typed, '[disk] the sheet "Members", the member being renamed here renamed by hand', 'members-editor')
    await outside.writer(w, [['update', ids.v[0], { assignees: [M.cy] }], ['update', ids.v[1], { cover: 'pink' }]])
    await kept(w, 'members-name', typed, '[writer] the sheet "Members", cards changed behind it', 'members-editor')
    await calm(w, 'the sheet "Members" through three outside changes')

    // ---- (b): the sheet stands on the workspace, not on a board ----
    let now = await gone(w, 'page', boardArchived(), 'the sheet "Members" with a rename half typed, the board archived')
    t.eq(now.sheets, ['settings'], 'X11: [page] the sheet "Members", the board behind it archived: the sheet stays')
    elsewhere(now, 'page', 'the sheet "Members" open, the board archived', 'archived')
    await kept(w, 'members-name', typed, '[page] the sheet "Members", the board archived', 'members-editor')
    await d.back()
    await d.sheet()
    typed = await d.rename(M.bob, 'Robert')
    now = await gone(w, 'tab', [['delete-member', M.bob]], 'the sheet "Members" with a rename half typed, that member deleted')
    rows = await B(A, 'sheet')
    t.eq([now.sheets, rows.some((r) => r[0] === M.bob), await B(A, 'count', 'members-editor'), now.said], [['settings'], false, 0, []], 'X11: [tab] the sheet "Members", the member being renamed deleted elsewhere: its row and its form go quietly, without a toast, and the sheet stays')
    typed = await d.rename(M.cy, 'Cy the Younger')
    now = await gone(w, 'writer', [['remove', ids.board]], 'the sheet "Members" with a rename half typed, the board deleted')
    t.eq(now.sheets, ['settings'], 'X11: [writer] the sheet "Members", the board behind it deleted: the sheet stays')
    elsewhere(now, 'writer', 'the sheet "Members" open, the board deleted', 'deleted')
    await kept(w, 'members-name', typed, '[writer] the sheet "Members", the board deleted', 'members-editor')
    await sound(w, 'members sheet')
  })

  // =================================================================================================================
  // Comments: one being written, one being edited.
  // =================================================================================================================
  scenario('comments', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    const [n1, n2, n3] = ids.notes[a]
    const write = async (id, text) => {
      await d.open(id)
      await w.T('comments-open').click()
      return typeInto(w, 'comments-input', text)
    }
    const edit = async (id, note, text) => {
      await d.open(id)
      await w.T('comments-item', note).locator(q('comments-edit')).click()
      return typeInto(w, 'comments-edit-input', text)
    }
    await d.me(M.ann)
    t.eq(await B(A, 'me'), M.ann, 'I am Ann: "This is me" in the sheet "Members"')

    // ---- a comment being written ----
    let typed = await write(a, 'Half a thought')
    await log(A)
    await outside.tab(w, [['create', 'comment', { card: a, body: 'Theirs, from the other tab', author: M.bob }], ['update', n2, { body: 'Second thought, changed there' }], ['remove', n3]])
    const rows = await B(A, 'comments')
    t.eq([rows.length, rows.map((r) => r[2]).includes('Theirs, from the other tab'), rows.find((r) => r[0] === n2), rows.some((r) => r[0] === n3), (await B(A, 'face', a)).comments], [3, true, [n2, 'Bob Stone', 'Second thought, changed there'], false, '3'], 'X11: [tab] a comment being written: another adds a comment, edits one and deletes one; the rows and the count on the tile show all three')
    await kept(w, 'comments-input', typed, '[tab] a comment being written, the comments changed by another')
    await outside.disk(w, [['update', M.ann, { name: 'Ann Marie Bell', color: 'purple' }]])
    t.eq([(await B(A, 'comments')).find((r) => r[0] === n1)[1], await B(A, 'text', 'comments-as'), (await B(A, 'dlg')).members], ['Ann Marie Bell', 'Posting as Ann Marie Bell', 'Members: Ann Marie Bell, Bob Stone'], 'X11: [disk] a comment being written: its author-to-be is renamed and recoloured by hand; the rows, "Posting as" and the box "Members" follow')
    await kept(w, 'comments-input', typed, '[disk] a comment being written, a member renamed by hand')
    await outside.writer(w, [['update', a, { cover: 'red full', estimate: 13, due: day(9), start: null, recur: null, template: true }]])
    await seePart(A, 'dlg', [], { cover: 'red full', estimate: '13', template: true }, 'X11: [writer] a comment being written: another program changes the card\u2019s dates, cover, estimate and template flag; the dialog shows them')
    await kept(w, 'comments-input', typed, '[writer] a comment being written, the card changed in four extras')
    await calm(w, 'a comment being written through three outside changes')
    let now = await gone(w, 'tab', [['delete-member', M.ann]], 'a comment being written, the member that is me deleted')
    t.eq([await B(A, 'count', 'comments-as'), await B(A, 'me'), (await B(A, 'comments')).find((r) => r[0] === n1)[1], (await B(A, 'dlg')).members], [0, null, 'Ann Marie Bell', 'Members: Bob Stone'], 'X11: [tab] a comment being written, the member that is me deleted elsewhere: nobody is me, "Posting as" goes, the comments of that member keep the name, and the box "Members" shows who is left')
    await kept(w, 'comments-input', typed, '[tab] a comment being written, the member that is me deleted')

    // ---- a comment being edited ----
    await A.keyboard.press('Escape')
    await w.T('comments-item', n1).locator(q('comments-edit')).click()
    typed = await typeInto(w, 'comments-edit-input', ' and more')
    await log(A)
    await outside.tab(w, [['update', n1, { body: 'Changed there meanwhile' }]])
    t.eq(await B(A, 'count', 'comments-conflict'), 1, 'X11: [tab] a comment being edited: another edits the same comment; a line says so', await B(A, 'text', 'comments-conflict'))
    await kept(w, 'comments-edit-input', typed, '[tab] a comment being edited, the same comment edited by another')
    now = await gone(w, 'page', [['remove', n1]], 'a comment being edited, that comment deleted')
    t.eq([await B(A, 'count', 'comments-orphan'), (await B(A, 'field', 'comments-input')).value, await B(A, 'focus'), await B(A, 'count', 'comments-edit-input'), now.said], [1, 'Half a thought\n\nFirst **bold** thought and more', ['comments-input', a], 0, []], 'X11: [page] a comment being edited is deleted by another: a line says so, and what was typed is in the field for a new comment, under what was written there before, with the focus: nothing typed is lost, and no toast is needed')

    // ---- (b) ----
    typed = await B(A, 'field', 'comments-input')
    await B(A, 'mark', 'comments-input')
    now = await gone(w, 'page', cardArchived(a), 'a comment being written, its card archived')
    t.eq([now.sheets, (await B(A, 'dlg')).archived], [['card-dialog'], true], 'X11: [page] a comment being written, its card archived elsewhere: the dialog stays and says that the card is archived')
    await kept(w, 'comments-input', typed, '[page] a comment being written, its card archived')
    await d.home()
    await write(b2, 'For a card that goes')
    now = await gone(w, 'tab', [['remove', b2]], 'a comment being written, its card deleted')
    t.eq([now.sheets, now.said], [[], [GONE]], 'X11: [tab] a comment being written, its card deleted elsewhere: the dialog closes and one toast says why')
    await noToasts(w)
    await outside.undone(w, b2)
    await d.open(b2)
    t.eq(await B(A, 'count', 'comments-draft'), 1, 'X11: [tab] and when the card is back (the other tab took its step back) and is opened again, a line says that a comment was not posted')
    await w.T('comments-resume').click()
    t.eq((await B(A, 'field', 'comments-input')).value, 'For a card that goes', 'X11: "Keep writing" brings back what was typed: nothing typed was lost with the card')
    await A.keyboard.press('Escape')
    await w.T('comments-item', ids.notes[b2][0]).locator(q('comments-edit')).click()
    await typeInto(w, 'comments-edit-input', ', edited')
    now = await gone(w, 'tab', [['remove', b2]], 'a comment being edited, its card deleted')
    t.eq([now.sheets, now.said], [[], [GONE]], 'X11: [tab] a comment being edited, its card deleted elsewhere: the dialog closes and one toast says why')
    await noToasts(w)
    await outside.undone(w, b2)
    await d.open(b2)
    t.eq(await B(A, 'count', 'comments-edit-draft'), 1, 'X11: [tab] and when the card is back and is opened again, a line under that comment says that its changes were not saved: nothing typed was lost')
    await d.home()
    await log(A)
    typed = await edit(ids.s[0], ids.notes[ids.s[0]][0], ', edited')
    now = await gone(w, 'disk', listArchived(ids.spare), 'a comment being edited, the list of its card archived')
    t.eq(now.sheets, ['card-dialog'], 'X11: [disk] a comment being edited, the list of its card archived by hand: the dialog stays')
    await kept(w, 'comments-edit-input', typed, '[disk] a comment being edited, the list of its card archived')
    await d.home()
    await write(c, 'For a board that is archived')
    now = await gone(w, 'page', boardArchived(), 'a comment being written, the board archived')
    t.eq(now.sheets, [], 'X11: [page] a comment being written, the board archived elsewhere: the dialog closes')
    elsewhere(now, 'page', 'a comment being written, the board archived', 'archived')
    await d.back()
    await d.open(c)
    t.eq(await B(A, 'count', 'comments-draft'), 1, 'X11: and when the board is back and the card is opened again, a line says that a comment was not posted')
    await w.T('comments-resume').click()
    t.eq((await B(A, 'field', 'comments-input')).value, 'For a board that is archived', 'X11: "Keep writing" brings back what was typed: nothing typed was lost with the dialog that closed')
    await d.home()
    await edit(e, ids.notes[e][1], ', edited')
    now = await gone(w, 'writer', [['remove', ids.board]], 'a comment being edited, the board deleted')
    t.eq(now.sheets, [], 'X11: [writer] a comment being edited, the board deleted: the dialog closes')
    elsewhere(now, 'writer', 'a comment being edited, the board deleted', 'deleted')
    await sound(w, 'comments')
  })

  // =================================================================================================================
  // The popover "Dates", with typed values and a repeat chosen.
  // =================================================================================================================
  scenario('dates', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    /** The popover on the tile of a card; another due date typed and another rule chosen. */
    const fill = async (id) => {
      await d.dates(id)
      await d.date('due-date', day(7))
      await w.T('dates-repeat').selectOption('two-weeks')
    }
    await d.dates(a)
    t.eq(await B(A, 'dates'), { start: day(2), date: day(5), time: '09:30', repeat: 'weekly', note: '', done: false }, 'the popover "Dates" of a card shows its start, its due date with the time, and its rule')
    await A.keyboard.press('Escape')
    await fill(a)
    t.eq([await B(A, 'dates'), await log(A)], [{ start: day(2), date: day(7), time: '09:30', repeat: 'two-weeks', note: '', done: false }, []], 'another due date is typed and another rule chosen: nothing is written yet')
    await outside.tab(w, [['update', a, { start: day(1) }]])
    await see(A, 'dates', [], { start: day(1), date: day(7), time: '09:30', repeat: 'two-weeks', note: '', done: false }, 'X11: [tab] the popover "Dates" with a typed date and a chosen rule: the start date changes elsewhere; the field that was not touched follows, what was typed and chosen stays')
    await outside.disk(w, [['update', a, { due: day(6) + 'T08:00' }]])
    await see(A, 'dates', [], { start: day(1), date: day(7), time: '08:00', repeat: 'two-weeks', note: '', done: false }, 'X11: [disk] the due date and its time are changed by hand: the time, not touched here, follows; the typed date stays')
    await outside.writer(w, [['update', a, { cover: 'purple full', estimate: 21, assignees: [M.cy] }]])
    await seePart(A, 'face', [a], { members: 'Cy Young', cover: 'purple full', estimate: '21' }, 'X11: [writer] the popover "Dates" open: another program changes the card\u2019s members, cover and estimate; the tile under the popover shows them')
    t.eq([await B(A, 'pop'), await B(A, 'dates')], ['due-picker', { start: day(1), date: day(7), time: '08:00', repeat: 'two-weeks', note: '', done: false }], 'X11: [writer] and the popover stays, with what was typed and chosen')
    await calm(w, 'the popover "Dates" through three outside changes')

    // ---- (b) ----
    // (Its card archived, the list of its card archived, the board archived: what the popover does then is left open here.)
    await gone(w, 'page', cardArchived(a), 'the popover "Dates" with typed values, its card archived')
    await d.home()
    await fill(b2)
    let now = await gone(w, 'tab', [['remove', b2]], 'the popover "Dates" with typed values, its card deleted')
    t.eq([now.pop, now.said], [null, []], 'X11: [tab] the popover "Dates", its card deleted: the popover closes quietly, without a toast')
    await fill(ids.s[0])
    await gone(w, 'disk', listArchived(ids.spare), 'the popover "Dates" with typed values, the list of its card archived')
    await d.home()
    await fill(c)
    now = await gone(w, 'page', boardArchived(), 'the popover "Dates" with typed values, the board archived')
    elsewhere(now, 'page', 'the popover "Dates" open, the board archived', 'archived')
    await d.back()
    t.eq(await B(A, 'rec', c, ['due', 'recur']), [day(5) + 'T09:30', { unit: 'week', every: 1 }], 'X11: nothing that was only typed into a popover was written to the card')
    await fill(e)
    now = await gone(w, 'writer', [['remove', ids.board]], 'the popover "Dates" with typed values, the board deleted')
    t.eq(now.pop, null, 'X11: [writer] the popover "Dates", the board deleted: the popover closes')
    elsewhere(now, 'writer', 'the popover "Dates" open, the board deleted', 'deleted')
    await sound(w, 'dates')
  })

  // =================================================================================================================
  // The cover picker.
  // =================================================================================================================
  scenario('cover picker', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    /** The picker on the tile of a card; the keyboard walks to another colour without choosing it. */
    const walk = async (id) => {
      await d.cover(id)
      await A.keyboard.press('ArrowRight')
      await A.keyboard.press('ArrowRight')
      return B(A, 'walked')
    }
    const at = await walk(a)
    t.eq([await B(A, 'chosen'), typeof at === 'string' && at !== 'green', await log(A)], [['green', 'band'], true, []], 'the cover picker of a card with a green band shows green and "Band" chosen; the arrow keys walk to another colour without choosing it: nothing is written', String(at))
    await outside.tab(w, [['update', a, { cover: 'red full' }]])
    await see(A, 'chosen', [], ['red', 'full'], 'X11: [tab] cover picker open: the cover is changed elsewhere, colour and size; the picker shows the new ones chosen')
    t.eq([await B(A, 'walked'), (await B(A, 'face', a)).cover], [at, 'red full'], 'X11: [tab] and the keyboard is on the colour it had walked to; the tile shows the cover')
    await outside.disk(w, [['update', a, { cover: null }]])
    await see(A, 'chosen', [], [null, null], 'X11: [disk] the cover is taken off by hand: nothing is chosen in the picker')
    t.eq([await B(A, 'walked'), (await B(A, 'face', a)).cover], [at, null], 'X11: [disk] the keyboard is where it was, and the tile is plain')
    await outside.writer(w, [['update', a, { estimate: 21, assignees: [M.cy], due: day(9), start: null, recur: null }]])
    await seePart(A, 'face', [a], { members: 'Cy Young', estimate: '21', repeat: null }, 'X11: [writer] cover picker open: another program changes the card\u2019s members, estimate and dates; the tile under the picker shows them')
    t.eq([await B(A, 'pop'), await B(A, 'walked')], ['cover-picker', at], 'X11: [writer] and the picker stays, with the keyboard where it was')
    await calm(w, 'cover picker through three outside changes')

    // ---- (b) ----
    let now = await gone(w, 'page', cardArchived(a), 'cover picker, its card archived')
    t.eq([now.pop, now.said], [null, []], 'X11: [page] cover picker, its card archived elsewhere: the tile leaves the board and the picker closes quietly, without a toast')
    await walk(b2)
    now = await gone(w, 'tab', [['remove', b2]], 'cover picker, its card deleted')
    t.eq([now.pop, now.said], [null, []], 'X11: [tab] cover picker, its card deleted: the picker closes quietly, without a toast')
    await walk(ids.s[0])
    now = await gone(w, 'disk', listArchived(ids.spare), 'cover picker, the list of its card archived')
    t.eq([now.pop, now.said], [null, []], 'X11: [disk] cover picker, the list of its card archived by hand: the picker closes quietly, without a toast')
    await walk(c)
    now = await gone(w, 'page', boardArchived(), 'cover picker, the board archived')
    t.eq(now.pop, null, 'X11: [page] cover picker, the board archived: the picker closes')
    elsewhere(now, 'page', 'cover picker open, the board archived', 'archived')
    await d.back()
    await walk(e)
    now = await gone(w, 'writer', [['remove', ids.board]], 'cover picker, the board deleted')
    t.eq(now.pop, null, 'X11: [writer] cover picker, the board deleted: the picker closes')
    elsewhere(now, 'writer', 'cover picker open, the board deleted', 'deleted')
    await sound(w, 'cover picker')
  })

  // =================================================================================================================
  // The estimate field of the dialog, with a typed number.
  // =================================================================================================================
  scenario('estimate field', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    const number = async (id) => {
      await d.open(id)
      await w.T('estimate-input').click()
      await A.keyboard.press('Control+a')
      return typeInto(w, 'estimate-input', '42')
    }
    let typed = await number(a)
    await log(A)
    await outside.tab(w, [['update', a, { estimate: 13 }]])
    t.eq([(await B(A, 'face', a)).estimate, await B(A, 'rec', a, ['estimate'])], ['13', [13]], 'X11: [tab] estimate field with a typed number: the estimate is changed elsewhere; the tile behind the dialog shows the new number')
    await kept(w, 'estimate-input', typed, '[tab] estimate field, the estimate changed by another')
    await outside.writer(w, [['unit', 'hours']])
    await seePart(A, 'dlg', [], { unit: 'hours' }, 'X11: [writer] estimate field with a typed number: another program changes the unit; the word next to the field follows')
    t.eq(/hours/.test((await B(A, 'head', ids.inbox)).sum), true, 'X11: [writer] and the sums of the lists say hours')
    await kept(w, 'estimate-input', typed, '[writer] estimate field, the unit changed by another program')
    await outside.disk(w, [['update', a, { cover: 'purple full', assignees: [M.cy] }]])
    await seePart(A, 'dlg', [], { cover: 'purple full', members: 'Members: Cy Young' }, 'X11: [disk] estimate field with a typed number: the card\u2019s cover and members are changed by hand; the dialog shows them')
    await kept(w, 'estimate-input', typed, '[disk] estimate field, the card changed in two other extras')
    await calm(w, 'estimate field through three outside changes')

    // ---- (b) ----
    let now = await gone(w, 'page', cardArchived(a), 'estimate field with a typed number, its card archived')
    t.eq([now.sheets, (await B(A, 'dlg')).archived], [['card-dialog'], true], 'X11: [page] estimate field with a typed number, its card archived elsewhere: the dialog stays and says that the card is archived')
    await kept(w, 'estimate-input', typed, '[page] estimate field, its card archived')
    await d.home()
    t.eq([await B(A, 'rec', a, ['estimate']), locals(await log(A))], [[13], []], 'Escape gives the typed number up: the card keeps the estimate that came from elsewhere')
    await number(b2)
    now = await gone(w, 'tab', [['remove', b2]], 'estimate field with a typed number, its card deleted')
    t.eq([now.sheets, now.said], [[], [GONE]], 'X11: [tab] estimate field with a typed number, its card deleted elsewhere: the dialog closes and one toast says why')
    typed = await number(ids.s[0])
    now = await gone(w, 'disk', listArchived(ids.spare), 'estimate field with a typed number, the list of its card archived')
    t.eq(now.sheets, ['card-dialog'], 'X11: [disk] estimate field with a typed number, the list of its card archived by hand: the dialog stays')
    await kept(w, 'estimate-input', typed, '[disk] estimate field, the list of its card archived')
    await d.home()
    await log(A)
    await number(c)
    // (Whether the dialog that closes may save the half-typed number on its way is left open here.)
    now = await gone(w, 'page', boardArchived(), 'estimate field with a typed number, the board archived', { wrote: null })
    t.eq(now.sheets, [], 'X11: [page] estimate field with a typed number, the board archived elsewhere: the dialog closes')
    elsewhere(now, 'page', 'estimate field with a typed number, the board archived', 'archived')
    await d.back()
    await number(e)
    now = await gone(w, 'writer', [['remove', ids.board]], 'estimate field with a typed number, the board deleted')
    t.eq(now.sheets, [], 'X11: [writer] estimate field with a typed number, the board deleted: the dialog closes')
    elsewhere(now, 'writer', 'estimate field with a typed number, the board deleted', 'deleted')
    await sound(w, 'estimate field')
  })

  // =================================================================================================================
  // The popover "Estimate unit", with a word typed.
  // =================================================================================================================
  scenario('estimate unit', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const typed = await d.unit(ids.doing, 'moons')
    await log(A)
    await outside.tab(w, [['unit', 'hours']])
    t.eq([/hours/.test((await B(A, 'head', ids.inbox)).sum), await B(A, 'unit')], [true, 'hours'], 'X11: [tab] the popover "Estimate unit" with a word typed: the unit is changed elsewhere; the sums of the lists behind it say the new unit')
    await kept(w, 'estimate-unit-input', typed, '[tab] the popover "Estimate unit", the unit changed by another')
    await outside.writer(w, [['update', ids.d[0], { estimate: 40 }], ['update', ids.v[0], { estimate: null }]])
    t.eq([/^Estimates: 25 hours/.test((await B(A, 'head', ids.inbox)).sum), /^Estimates: 40 hours/.test((await B(A, 'head', ids.doing)).sum)], [true, true], 'X11: [writer] the popover "Estimate unit" with a word typed: estimates are changed by another program; the sums of the lists follow')
    await kept(w, 'estimate-unit-input', typed, '[writer] the popover "Estimate unit", estimates changed by another program')
    await calm(w, 'the popover "Estimate unit" through two outside changes')

    // ---- (b) ----
    let now = await gone(w, 'disk', listArchived(ids.doing), 'the popover "Estimate unit" with a word typed, the list it hangs on archived')
    t.eq([now.pop, now.said], [null, []], 'X11: [disk] the popover "Estimate unit", the list it hangs on archived by hand: the popover closes quietly, without a toast')
    await d.unit(ids.spare, 'moons')
    now = await gone(w, 'tab', [['remove', ids.spare]], 'the popover "Estimate unit" with a word typed, the list it hangs on deleted')
    t.eq([now.pop, now.said], [null, []], 'X11: [tab] the popover "Estimate unit", the list it hangs on deleted: the popover closes quietly, without a toast')
    await d.unit(ids.inbox, 'moons')
    now = await gone(w, 'page', boardArchived(), 'the popover "Estimate unit" with a word typed, the board archived')
    t.eq(now.pop, null, 'X11: [page] the popover "Estimate unit", the board archived: the popover closes')
    elsewhere(now, 'page', 'the popover "Estimate unit" open, the board archived', 'archived')
    await d.back()
    await d.unit(ids.inbox, 'moons')
    now = await gone(w, 'writer', [['remove', ids.board]], 'the popover "Estimate unit" with a word typed, the board deleted')
    t.eq(now.pop, null, 'X11: [writer] the popover "Estimate unit", the board deleted: the popover closes')
    elsewhere(now, 'writer', 'the popover "Estimate unit" open, the board deleted', 'deleted')
    t.eq(await B(A, 'unit'), 'hours', 'X11: the unit is the one that came from elsewhere: a popover that went saved nothing that was only typed')
    await sound(w, 'estimate unit')
  })

  // =================================================================================================================
  // The template picker, with a search typed.
  // =================================================================================================================
  scenario('template picker', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [bug, release, retro, , , , weekly] = ids.tpl
    const typed = await d.templates(ids.doing, 're')
    await see(A, 'templates', [], [bug, release, retro, weekly], 'the template picker with a search typed: the four templates that match')
    await log(A)
    await outside.tab(w, [['update', retro, { title: 'Retrospective' }], ['create', 'card', { list: ids.patterns, title: 'Reading list', template: true }], ['create', 'card', { list: ids.patterns, title: 'Stand-up', template: true }], ['remove', release]])
    let rows = await B(A, 'templates')
    t.eq([rows.length, rows.includes(bug), rows.includes(retro), rows.includes(release), rows.includes(weekly), /Retrospective/.test(await B(A, 'text', 'template-row', retro)), /Reading list/.test(await B(A, 'text', 'template-list'))], [4, true, true, false, true, true, true], 'X11: [tab] template picker with a search typed: a template is renamed, two are added and one is deleted elsewhere; the rows that match the search follow')
    await kept(w, 'template-search', typed, '[tab] template picker, templates renamed, added and deleted')
    await outside.disk(w, [['update', bug, { template: null }]])
    rows = await B(A, 'templates')
    t.eq([rows.length, rows.includes(bug), (await B(A, 'face', bug)).template], [3, false, false], 'X11: [disk] template picker with a search typed: a card stops being a template by hand; its row goes, and the flag leaves its tile')
    await kept(w, 'template-search', typed, '[disk] template picker, a template unmarked by hand')
    await outside.writer(w, [['update', retro, { archived: true, archivedAt: new Date().toISOString() }], ['update', ids.d[0], { cover: 'pink', estimate: 9 }]])
    rows = await B(A, 'templates')
    t.eq([rows.length, rows.includes(retro), (await B(A, 'face', ids.d[0])).cover], [2, false, 'pink band'], 'X11: [writer] template picker with a search typed: a template is archived by another program and a card of the list it hangs on changes; the row goes and the tile shows')
    await kept(w, 'template-search', typed, '[writer] template picker, a template archived')
    await calm(w, 'template picker through three outside changes')

    // ---- (b) ----
    let now = await gone(w, 'disk', listArchived(ids.doing), 'template picker with a search typed, the list it hangs on archived')
    t.eq([now.pop, now.said], [null, []], 'X11: [disk] template picker, the list it hangs on archived by hand: the picker closes quietly, without a toast')
    await d.templates(ids.spare, 'in')
    now = await gone(w, 'tab', [['remove', ids.spare]], 'template picker with a search typed, the list it hangs on deleted')
    t.eq([now.pop, now.said], [null, []], 'X11: [tab] template picker, the list it hangs on deleted: the picker closes quietly, without a toast')
    await d.templates(ids.inbox, 'in')
    now = await gone(w, 'page', boardArchived(), 'template picker with a search typed, the board archived')
    t.eq(now.pop, null, 'X11: [page] template picker, the board archived: the picker closes')
    elsewhere(now, 'page', 'template picker open, the board archived', 'archived')
    await d.back()
    await d.templates(ids.inbox, 'in')
    now = await gone(w, 'writer', [['remove', ids.board]], 'template picker with a search typed, the board deleted')
    t.eq(now.pop, null, 'X11: [writer] template picker, the board deleted: the picker closes')
    elsewhere(now, 'writer', 'template picker open, the board deleted', 'deleted')
    await sound(w, 'template picker')
  })

  // =================================================================================================================
  // The card dialog itself, with its title being edited, on a card that carries every extra.
  // =================================================================================================================
  scenario('card dialog', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e] = ids.v
    const title = async (id) => {
      await d.open(id)
      await w.T('dialog-title').click()
      return typeInto(w, 'dialog-title-input', 'Mine')
    }
    let typed = await title(a)
    const was = await B(A, 'dlg')
    await log(A)
    await outside.tab(w, [['update', a, { assignees: [M.cy, M.dee], cover: 'blue full', estimate: 21, due: day(9) + 'T10:00', start: null, recur: { unit: 'day', every: 1 }, template: true }], ['create', 'comment', { card: a, body: 'Theirs', author: M.cy }]])
    const is = await B(A, 'dlg')
    t.eq([is.members, is.cover, is.estimate, is.template, is.comments.length, is.dates !== was.dates, /Repeats daily/.test(is.dates)], ['Members: Cy Young, Dee Ray', 'blue full', '21', true, 4, true, true], 'X11: [tab] the card dialog with its title being edited: every extra of the card is changed elsewhere at once (members, cover, estimate, dates and rule, template flag, a comment); the dialog shows all of it', JSON.stringify(is))
    await kept(w, 'dialog-title-input', typed, '[tab] the card dialog, every extra of its card changed')
    await outside.disk(w, [['delete-member', M.cy]])
    await seePart(A, 'dlg', [], { members: 'Members: Dee Ray' }, 'X11: [disk] the card dialog with its title being edited: a member of the card is deleted by hand; the box "Members" shows who is left')
    t.eq((await B(A, 'comments'))[0].slice(1), ['Cy Young', 'Theirs'], 'X11: [disk] and the comment of that member keeps the name')
    await kept(w, 'dialog-title-input', typed, '[disk] the card dialog, a member of its card deleted')
    await outside.writer(w, [['unit', 'days'], ['update', M.dee, { name: 'Dee Dee Ray' }]])
    await seePart(A, 'dlg', [], { members: 'Members: Dee Dee Ray', unit: 'days' }, 'X11: [writer] the card dialog with its title being edited: the unit changes and a member is renamed by another program; the dialog shows both')
    await kept(w, 'dialog-title-input', typed, '[writer] the card dialog, the unit changed and a member renamed')
    await calm(w, 'the card dialog through three outside changes')

    // ---- (b) ----
    let now = await gone(w, 'page', cardArchived(a), 'the card dialog with its title being edited, its card archived')
    t.eq([now.sheets, (await B(A, 'dlg')).archived], [['card-dialog'], true], 'X11: [page] the card dialog with its title being edited, its card archived elsewhere: the dialog stays and says that the card is archived')
    await kept(w, 'dialog-title-input', typed, '[page] the card dialog, its card archived')
    await d.home()
    await title(b2)
    now = await gone(w, 'tab', [['remove', b2]], 'the card dialog with its title being edited, its card deleted')
    t.eq([now.sheets, now.said], [[], [GONE]], 'X11: [tab] the card dialog with its title being edited, its card deleted elsewhere: the dialog closes and one toast says why')
    typed = await title(ids.s[0])
    now = await gone(w, 'disk', listArchived(ids.spare), 'the card dialog with its title being edited, the list of its card archived')
    t.eq(now.sheets, ['card-dialog'], 'X11: [disk] the card dialog with its title being edited, the list of its card archived by hand: the dialog stays')
    await kept(w, 'dialog-title-input', typed, '[disk] the card dialog, the list of its card archived')
    await d.home()
    await log(A)
    await title(c)
    // (Whether the dialog that closes may save the half-typed title on its way is left open here.)
    now = await gone(w, 'page', boardArchived(), 'the card dialog with its title being edited, the board archived', { wrote: null })
    t.eq(now.sheets, [], 'X11: [page] the card dialog with its title being edited, the board archived elsewhere: the dialog closes')
    elsewhere(now, 'page', 'the card dialog with its title being edited, the board archived', 'archived')
    await d.back()
    await title(e)
    now = await gone(w, 'writer', [['remove', ids.board]], 'the card dialog with its title being edited, the board deleted')
    t.eq(now.sheets, [], 'X11: [writer] the card dialog with its title being edited, the board deleted: the dialog closes')
    elsewhere(now, 'writer', 'the card dialog with its title being edited, the board deleted', 'deleted')
    await sound(w, 'card dialog')
  })

  // =================================================================================================================
  // Text that was WRITTEN, in the surfaces the extras stand next to: a description being edited, a checklist item
  // being typed, a title in "Add a card". It does not go without a word: what each does today is held to here.
  // (A comment being written or edited: the scenario "comments".)
  // =================================================================================================================
  scenario('written text', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e, f] = ids.v
    const desc = async (id) => {
      await d.open(id)
      await w.T('dialog-desc-edit').click()
      await A.keyboard.press('Control+End')
      return typeInto(w, 'dialog-desc-input', ' My words.')
    }

    // ---- a description being edited ----
    let typed = await desc(a)
    await log(A)
    await outside.tab(w, [['update', a, { desc: 'Theirs now.' }], ['update', a, { cover: 'red full', estimate: 21, assignees: [M.cy] }]])
    t.eq([await B(A, 'count', 'dialog-desc-conflict'), (await B(A, 'dlg')).cover], [1, 'red full'], 'X11: [tab] a description being edited on a card with every extra: the description, the cover, the estimate and the members are changed elsewhere; a line says that the description was changed, and the dialog shows the rest')
    await kept(w, 'dialog-desc-input', typed, '[tab] a description being edited, the description and three extras changed by another')
    let now = await gone(w, 'page', cardArchived(a), 'a description being edited, its card archived')
    t.eq([now.sheets, (await B(A, 'dlg')).archived], [['card-dialog'], true], 'X11: [page] a description being edited, its card archived elsewhere: the dialog stays and says that the card is archived')
    await kept(w, 'dialog-desc-input', typed, '[page] a description being edited, its card archived')
    await d.home()
    await desc(b2)
    now = await gone(w, 'tab', [['remove', b2]], 'a description being edited, its card deleted')
    t.eq([now.sheets, now.said], [[], [GONE]], 'X11: [tab] a description being edited, its card deleted elsewhere: the dialog closes and one toast says why')
    await noToasts(w)
    await outside.undone(w, b2)
    await d.open(b2)
    t.eq(await B(A, 'count', 'dialog-desc-draft'), 1, 'X11: [tab] and when the card is back (the other tab took its step back) and is opened again, a line says that the description has changes that were not saved: nothing written was lost')
    await d.home()
    await log(A)
    await desc(c)
    now = await gone(w, 'page', boardArchived(), 'a description being edited, the board archived')
    t.eq(now.sheets, [], 'X11: [page] a description being edited, the board archived elsewhere: the dialog closes')
    elsewhere(now, 'page', 'a description being edited, the board archived', 'archived')
    await d.back()
    await d.open(c)
    t.eq([await B(A, 'count', 'dialog-desc-draft'), await B(A, 'rec', c, ['desc'])], [1, ['What **this** is about.']], 'X11: and when the board is back and the card is opened again, a line says that the description has changes that were not saved; the card has the description it had')
    await d.home()

    // ---- a checklist item being typed ----
    await d.open(e)
    await w.T('dialog-check-add').click()
    typed = await typeInto(w, 'dialog-check-new', 'An item of mine')
    await log(A)
    now = await gone(w, 'page', cardArchived(e), 'a checklist item being typed, its card archived')
    t.eq(now.sheets, ['card-dialog'], 'X11: [page] a checklist item being typed, its card archived elsewhere: the dialog stays')
    await kept(w, 'dialog-check-new', typed, '[page] a checklist item being typed, its card archived')
    await d.home()
    await log(A)
    await d.open(f)
    await w.T('dialog-check-add').click()
    await typeInto(w, 'dialog-check-new', 'An item of mine')
    now = await gone(w, 'page', boardArchived(), 'a checklist item being typed, the board archived')
    t.eq(now.sheets, [], 'X11: [page] a checklist item being typed, the board archived elsewhere: the dialog closes')
    elsewhere(now, 'page', 'a checklist item being typed, the board archived', 'archived')
    await d.back()

    // ---- a title in "Add a card" ----
    await w.list(ids.spare).locator(q('composer-open')).click()
    typed = await typeInto(w, 'composer-input', 'A card of mine')
    await log(A)
    await outside.tab(w, [['create', 'card', { list: ids.spare, title: 'Theirs', cover: 'pink', estimate: 5 }], ['update', ids.s[0], { assignees: [M.cy], cover: 'red full' }]])
    t.eq((await B(A, 'face', ids.s[0])).cover, 'red full', 'X11: [tab] a title in "Add a card": a card is added to that list elsewhere and another gets a cover and a member; the list shows them')
    await kept(w, 'composer-input', typed, '[tab] a title in "Add a card", cards of its list added and changed')
    now = await gone(w, 'tab', listArchived(ids.spare), 'a title in "Add a card", its list archived')
    const heir = (/of \u201c(.+)\u201d$/.exec(now.said[0] || '') || [])[1]
    t.eq([now.said.length, /what you typed there is now in/.test(now.said[0] || ''), (await B(A, 'lists')).includes(heir)], [1, true, true], 'X11: [tab] a title in "Add a card", its list archived elsewhere: one toast says that the list is gone and in which list what was typed is now', JSON.stringify(now.said))
    await noToasts(w)
    await A.locator(q('list-column')).filter({ has: A.locator(q('list-name'), { hasText: heir }) }).locator(q('composer-open')).first().click()
    t.eq((await B(A, 'field', 'composer-input')).value, 'A card of mine', 'X11: and it is there, in "Add a card" of that list: nothing written was lost')
    // The board goes with a title typed: the canvas says two things, which board shows instead and what became of
    // the text. Two toasts, pinned by its owner (tests/browser/m8-canvas.test.mjs, m8-outside.test.mjs): "at most
    // one toast" is not held to here.
    await noToasts(w)
    await log(A)
    await outside.page(w, boardArchived())
    const said = (await B(A, 'toasts')).map((x) => x[1])
    t.eq([await B(A, 'board'), said.some((x) => /was archived/.test(x)), said.some((x) => /what you typed there is kept/.test(x)), (await B(A, 'health')).errors], ['Elsewhere', true, true, []], 'X11: [page] a title in "Add a card", the board archived elsewhere: the page shows the other board and says so, and a note says that what was typed is kept for the next card', JSON.stringify(said))
    await noToasts(w)
    await w.list(ids.other.shelf).locator(q('composer-open')).click()
    t.eq((await B(A, 'field', 'composer-input')).value, 'A card of mine', 'X11: and it is in the next "Add a card" that is opened: nothing written was lost')
    await d.home()
    await sound(w, 'written text')
  })

  // =================================================================================================================
  // The pickers of the extras over the card dialog: what the dialog stands on is taken away under both.
  // =================================================================================================================
  scenario('pickers on the dialog', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const cards = ids.v.concat(ids.s, [ids.d[0]])
    /** The dialog of a card, and a picker of an extra opened from it with something typed or walked to. */
    const SURFACES = {
      'member picker': async (id) => {
        await d.open(id)
        await w.T('members-value').click()
        await w.T('member-picker').waitFor()
        await typeInto(w, 'member-search', 'An')
      },
      'the popover "Dates"': async (id) => {
        await d.open(id)
        await w.T('dialog-due').click()
        await w.T('due-picker').waitFor()
        await d.date('due-date', day(7))
      },
      'cover picker': async (id) => {
        await d.open(id)
        await w.T('dialog-act-cover').click()
        await w.T('cover-picker').waitFor()
        await A.keyboard.press('ArrowRight')
      },
    }
    const POP = { 'member picker': 'member-picker', 'the popover "Dates"': 'due-picker', 'cover picker': 'cover-picker' }
    let n = 0
    for (const [name, open] of Object.entries(SURFACES)) {
      const [x, y, z] = [cards[n++], cards[n++], cards[n++]]
      await open(x)
      let now = await gone(w, 'page', cardArchived(x), name + ' over the card dialog, its card archived')
      t.eq([now.sheets, now.pop, (await B(A, 'dlg')).archived], [['card-dialog'], POP[name], true], 'X11: [page] ' + name + ' over the card dialog, its card archived elsewhere: the dialog says that the card is archived, and the picker stays on the card that the dialog still shows')
      await d.home()
      await open(y)
      now = await gone(w, 'tab', [['remove', y]], name + ' over the card dialog, its card deleted')
      t.eq([now.sheets, now.pop, now.said], [[], null, [GONE]], 'X11: [tab] ' + name + ' over the card dialog, its card deleted elsewhere: both close, and one toast says why')
      await d.home()
      await open(z)
      now = await gone(w, 'page', boardArchived(), name + ' over the card dialog, the board archived')
      t.eq([now.sheets, now.pop], [[], null], 'X11: [page] ' + name + ' over the card dialog, the board archived elsewhere: both close')
      elsewhere(now, 'page', name + ' over the card dialog, the board archived', 'archived')
      await d.back()
    }
    await sound(w, 'pickers on the dialog')
  })

  // =================================================================================================================
  // Undo and redo across extras after an outside change: a step made here is undone alone, and theirs stays.
  // =================================================================================================================
  scenario('undo', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c] = ids.v
    const mine = () => B(A, 'rec', a, ['assignees', 'cover', 'estimate', 'due']).then(async (r) => [r[0].slice().sort(), r[1], r[2], r[3], (await B(A, 'notes', a)).includes('Mine, before theirs')])
    const WAS = [[M.ann, M.bob].sort(), 'green', 3, day(5) + 'T09:30', false]
    const NOW = [[M.ann, M.bob, M.cy].sort(), 'yellow', 8, day(7) + 'T09:30', true]

    // five steps here, one in each extra, by pointer and keys
    await d.picker(a)
    await w.T('member-row', M.cy).locator(q('member-toggle')).click()
    await d.home()
    await d.open(a)
    await d.comment('Mine, before theirs')
    await w.T('dialog-act-cover').click()
    await A.locator(q('cover-color') + '[data-color="yellow"]').click()
    await A.keyboard.press('Escape')
    await w.T('estimate-input').click()
    await A.keyboard.press('Control+a')
    await A.keyboard.type('8')
    await A.keyboard.press('Enter')
    await w.T('dialog-due').click()
    await w.T('due-picker').waitFor()
    await d.date('due-date', day(7))
    await w.T('due-save').click()
    await w.T('due-picker').waitFor({ state: 'detached' })
    await d.home()
    const STEPS = ['Assign member', 'Add comment', 'Set cover', 'Set estimate', 'Set due date']
    t.eq([locals(await log(A)), await mine()], [STEPS.map((s) => 'local:' + s), NOW], 'five steps are made here on one card, one in each extra: a member, a comment, a cover, an estimate, a due date; five transactions')

    // elsewhere, meanwhile: the same card in other fields, a comment on it, its neighbour, a member
    const THEIRS = [['Card A, renamed there', [ids.label.green]], ['pink full', 99], ['Ann Marie Bell'], true]
    const theirs = async () => [await B(A, 'rec', a, ['title', 'labels']), await B(A, 'rec', b2, ['cover', 'estimate']), await B(A, 'rec', M.ann, ['name']), (await B(A, 'notes', a)).includes('Theirs, meanwhile')]
    await outside.tab(w, [['update', a, { title: 'Card A, renamed there', labels: [ids.label.green] }], ['update', b2, { cover: 'pink full', estimate: 99 }], ['update', M.ann, { name: 'Ann Marie Bell' }], ['create', 'comment', { card: a, body: 'Theirs, meanwhile', author: M.bob }]])
    t.eq([await theirs(), await mine()], [THEIRS, NOW], '[tab] then the other tab renames and relabels the same card, comments on it, changes its neighbour and renames a member: this page has theirs and mine')
    await log(A)

    // Undo, step by step: each takes back one step made here, alone
    const back = [
      [[M.ann, M.bob, M.cy].sort(), 'yellow', 8, day(5) + 'T09:30', true],
      [[M.ann, M.bob, M.cy].sort(), 'yellow', 3, day(5) + 'T09:30', true],
      [[M.ann, M.bob, M.cy].sort(), 'green', 3, day(5) + 'T09:30', true],
      [[M.ann, M.bob, M.cy].sort(), 'green', 3, day(5) + 'T09:30', false],
      WAS,
    ]
    for (let i = 0; i < 5; i++) {
      const label = STEPS[4 - i]
      await A.keyboard.press('Control+z')
      await until(A, () => window.__log.length > 0)
      t.eq([await log(A), await mine(), await theirs()], [['undo:' + label], back[i], THEIRS], 'X11: [tab] Ctrl+Z number ' + (i + 1) + ' after the outside change takes back "' + label + '" made here before it, alone; what came from elsewhere stays')
    }
    await seePart(A, 'face', [a], { members: 'Ann Marie Bell, Bob Stone', cover: 'green band', estimate: '3', comments: '4' }, 'X11: the tile shows the card as it was here, with what came from elsewhere: the renamed member and their comment')
    const forth = back.slice(0, 4).reverse().concat([NOW])
    for (let i = 0; i < 5; i++) {
      await A.keyboard.press('Control+Shift+z')
      await until(A, () => window.__log.length > 0)
      t.eq([await log(A), await mine(), await theirs()], [['redo:' + STEPS[i]], forth[i], THEIRS], 'X11: [tab] redo number ' + (i + 1) + ' brings back "' + STEPS[i] + '", alone; what came from elsewhere stays')
    }

    // Undo in a toast, after an outside change: a comment deleted here, a card made from a template here
    await noToasts(w)
    await d.open(c)
    const first = (await B(A, 'comments'))[0]
    await w.T('comments-item', first[0]).locator(q('comments-delete')).click()
    await until(A, (id) => !window.planfile.store.get(id), first[0])
    await outside.tab(w, [['create', 'comment', { card: c, body: 'Theirs, while my toast is up', author: M.bob }], ['update', c, { cover: 'orange full' }]])
    t.eq([(await B(A, 'toasts')).map((x) => x[1]), (await B(A, 'dlg')).cover], [['Comment deleted'], 'orange full'], '[tab] a comment is deleted here; its toast with Undo is up while the other tab comments on the card and changes its cover: the toast stays, the dialog shows theirs')
    await w.T('toast-action').click()
    await until(A, (id) => window.__b.comments().some((r) => r[0] === id), first[0])
    t.eq([(await B(A, 'comments')).map((r) => r[0]).includes(first[0]), (await B(A, 'notes', c)).includes('Theirs, while my toast is up'), await B(A, 'rec', c, ['cover'])], [true, true, ['orange full']], 'X11: [tab] Undo in the toast after the outside change brings back the comment deleted here, alone; their comment and their cover stay')
    await d.home()
    await noToasts(w)
    await w.list(ids.doing).locator(q('template-open')).click()
    await w.T('template-row', ids.tpl[1]).locator(q('template-pick')).click()
    await until(A, (list) => window.planfile.store.children(list, 'card').some((x) => x.title === 'Release checklist'), ids.doing)
    const made = await inPage(A, (list) => window.planfile.store.children(list, 'card').find((x) => x.title === 'Release checklist').id, ids.doing)
    await outside.tab(w, [['update', ids.tpl[1], { title: 'Release checklist, changed there' }], ['update', ids.d[0], { estimate: 77 }]])
    await w.T('toast-action').click()
    await until(A, (id) => !window.planfile.store.get(id), made)
    t.eq([await B(A, 'rec', made, ['title']), await B(A, 'rec', ids.tpl[1], ['title']), await B(A, 'rec', ids.d[0], ['estimate']), /^Estimates: 77 points/.test((await B(A, 'head', ids.doing)).sum)], [null, ['Release checklist, changed there'], [77], true], 'X11: [tab] a card is made from a template here; the other tab renames the template and changes an estimate of the list; Undo in the toast takes the new card away, alone, and the sum of the list is theirs')
    await noToasts(w)
    // The same field, here and then there: Undo does not take theirs away
    const p = ids.plain
    await d.picker(p)
    await w.T('member-row', M.cy).locator(q('member-toggle')).click()
    await d.home()
    await outside.tab(w, [['update', p, { assignees: [M.cy, M.dee] }]])
    await log(A)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__b.toasts().length > 0, null, 5000)
    t.eq([await log(A), (await B(A, 'rec', p, ['assignees']))[0].slice().sort(), (await B(A, 'toasts')).length], [[], [M.cy, M.dee].sort(), 1], 'X11: [tab] a member is assigned here and the members of the same card are then changed elsewhere: Ctrl+Z does not take theirs away; it changes nothing, and one toast says so', JSON.stringify(await B(A, 'toasts')))
    await noToasts(w)
    await d.open(p)
    await w.T('estimate-input').click()
    await A.keyboard.type('4')
    await A.keyboard.press('Enter')
    await d.home()
    await outside.tab(w, [['update', p, { estimate: 6 }]])
    await log(A)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__b.toasts().length > 0, null, 5000)
    t.eq([await log(A), await B(A, 'rec', p, ['estimate']), (await B(A, 'toasts')).length], [[], [6], 1], 'X11: [tab] an estimate is set here and changed elsewhere: Ctrl+Z leaves theirs, and one toast says so', JSON.stringify(await B(A, 'toasts')))
    await noToasts(w)
    await calm(w, 'undo and redo across the extras', { wrote: null })
    await sound(w, 'undo')
  })

  // =================================================================================================================
  // Two changes to one card, from here and from elsewhere, in different extras: both hold.
  // =================================================================================================================
  scenario('both hold', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c] = ids.v
    /** The other tab changes a card on what it has, and saves, without being told to look at the file first. */
    const there = (id, patch) => inPage(w.B, async ([id, patch]) => {
      window.planfile.store.tx('In the other tab', (tx) => tx.update(id, patch))
      await window.planfile.file.saveNow()
    }, [id, patch])
    /** Both tabs and the file hold these fields of the card. → [here, there, in the file] */
    const hold = async (id, want) => {
      const fields = Object.keys(want)
      const flat = (x) => JSON.stringify(Array.isArray(x) ? x.slice().sort() : x)
      const wanted = fields.map((f) => flat(want[f]))
      const probe = ([id, fields, wanted]) => {
        const s = window.planfile.store
        const r = s.get(id)
        const flat = (x) => JSON.stringify(Array.isArray(x) ? x.slice().sort() : x)
        return !!r && fields.every((f, i) => flat(s.value(r, f)) === wanted[i])
      }
      const here = await until(A, probe, [id, fields, wanted], 20000)
      const other = await inPage(w.B, async ([src, id, fields, wanted]) => {
        window.dispatchEvent(new Event('focus'))
        const probe = new Function('return (' + src + ')')()
        return window.__t.until(() => probe([id, fields, wanted]), 20000, 'the other tab holds both').then(() => true, () => false)
      }, [probe.toString(), id, fields, wanted])
      await settled(w)
      const rec = await inPage(A, async ([name, id]) => (window.__t.dataOf(await window.__t.read(name)).records || []).find((r) => r.id === id) || null, [w.file, id])
      const inFile = !!rec && fields.every((f, i) => flat(rec[f]) === wanted[i])
      return [here, other, inFile]
    }
    await caughtUp(w)

    // a cover there, and at once a member here
    await there(a, { cover: 'red full' })
    await d.picker(a)
    await w.T('member-row', M.cy).locator(q('member-toggle')).click()
    t.eq(await hold(a, { cover: 'red full', assignees: [M.ann, M.bob, M.cy] }), [true, true, true], 'X11: [tab] a cover is set in the other tab and, at once, a member is assigned here to the same card: both tabs and the file hold both')
    await seePart(A, 'face', [a], { cover: 'red full', members: 'Ann Bell, Bob Stone, Cy Young' }, 'X11: [tab] and the tile shows the cover and the three faces')
    await d.home()

    // an estimate here, saved; then dates and a rule there, on what that tab had
    await d.open(b2)
    await w.T('estimate-input').click()
    await A.keyboard.press('Control+a')
    await A.keyboard.type('5')
    await A.keyboard.press('Enter')
    await inPage(A, () => window.__t.saved())
    await there(b2, { due: day(8) + 'T12:00', start: day(6), recur: { unit: 'day', every: 1 } })
    t.eq(await hold(b2, { estimate: 5, due: day(8) + 'T12:00', start: day(6) }), [true, true, true], 'X11: [tab] an estimate is typed here and saved, and the other tab, which has not looked at the file since, sets dates and a rule on the same card: both tabs and the file hold both')
    await seePart(A, 'dlg', [], { estimate: '5' }, 'X11: [tab] the open dialog shows the estimate')
    await until(A, () => /Repeats daily/.test(window.__b.dlg().dates)) // (the dialog shows them with its next paint)
    t.eq(/Repeats daily/.test((await B(A, 'dlg')).dates), true, 'X11: [tab] and their dates, with the rule', (await B(A, 'dlg')).dates)

    // a comment here; the template flag, a cover and the members there
    await d.comment('Mine, while theirs comes')
    await there(b2, { template: true, cover: 'teal', assignees: [M.dee] })
    t.eq([await hold(b2, { template: true, cover: 'teal', assignees: [M.dee], estimate: 5 }), (await B(A, 'notes', b2)).includes('Mine, while theirs comes'), await inPage(w.B, (id) => window.planfile.store.children(id, 'comment').some((x) => x.body === 'Mine, while theirs comes'), b2)], [[true, true, true], true, true], 'X11: [tab] a comment is posted here while the other tab makes the card a template and changes its cover and its members: both tabs and the file hold all of it')
    await seePart(A, 'dlg', [], { template: true, cover: 'teal band', members: 'Members: Dee Ray', estimate: '5' }, 'X11: [tab] and the dialog shows it')
    await d.home()
    await calm(w, 'two changes to one card', { wrote: null })
    await settled(w)
    t.eq([await B(A, 'health'), await inPage(w.B, () => window.__b.health()), (await inPage(A, () => window.planfile.store.contentKey())) === (await inPage(w.B, () => window.planfile.store.contentKey()))], [CLEAN, CLEAN, true], 'both hold: both stores validate and hold the same')
  })


  // =================================================================================================================
  // Lanes: a card is changed elsewhere so that it belongs to another lane, under the pointer and in flight.
  // =================================================================================================================
  const TALL = { width: 1440, height: 2600 } // the whole board in view, rows and all: a drag needs no scrolling
  /** The pointer on a board in lanes: a card picked up, carried over a cell, let go. */
  function pointer(w) {
    const A = w.A
    const cell = (listId, laneId) => w.list(listId).locator(q('lane-cell') + '[data-lane="' + laneId + '"]')
    const p = {
      cell,
      /** The button "Group" and a row of its popover. */
      async group(key) {
        await w.T('lanes-button').click()
        await w.T('lanes-by-' + key).click()
        await A.waitForSelector(q('lane'))
        await frames(A, 2)
      },
      /** Press on a card and travel past the threshold of a drag. */
      async pick(id) {
        await frames(A, 2)
        const r = await w.card(id).boundingBox()
        await A.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
        await A.mouse.down()
        await A.mouse.move(r.x + r.width / 2 + 3, r.y + r.height / 2 + 5)
        await A.waitForSelector(q('drag-ghost'))
        const got = (await B(A, 'flying'))[1]
        if (got !== id) throw new Error('pressed on the card ' + id + ' and picked up ' + got)
      },
      /** Over the foot of a cell (asked three times: the rows shift under the first move). */
      async over(listId, laneId) {
        for (let i = 0; i < 3; i++) {
          const r = await cell(listId, laneId).boundingBox()
          await A.mouse.move(r.x + r.width / 2, r.y + r.height - 5)
          await frames(A, 1)
        }
      },
      /** Let go, and wait for what the drop writes (`writes: false`: for the frames in which it would have). */
      async drop({ writes = true } = {}) {
        await A.mouse.up()
        if (writes) await until(A, () => window.__log.some((x) => x.startsWith('local:')), null, 5000)
        await frames(A, 3)
      },
      /** Where the page shows a card, once it shows it in that lane. */
      async sits(id, laneId) {
        await until(A, ([id, lane]) => (window.__b.where(id) || [])[1] === lane, [id, laneId], 5000)
        return B(A, 'where', id)
      },
      counts: (...lanes) => Promise.all(lanes.map((id) => B(A, 'lane', id))),
      /** A set of a card, sorted. */
      set: async (id, field) => (await B(A, 'rec', id, [field]))[0].slice().sort(),
    }
    return p
  }

  scenario('lanes by member', async () => {
    const w = await world({ tab: true, viewport: TALL })
    const A = w.A
    const d = drive(w)
    const p = pointer(w)
    const [a, b2, c, e, f, g] = ids.v
    await p.group('member')
    const first = await B(A, 'lanes')
    t.eq([first.by, first.lanes.map((x) => x[1]), await p.counts(M.ann, M.cy, 'none')], ['member', ['Ann Bell', 'Bob Stone', 'Cy Young', 'Dee Ray', 'Eve Moss', 'Fay Wren', 'No members'], ['11', '0', '11']], 'the button "Group" groups the board by member: a lane for each of the six and "No members"; every card that has members is in the lane of Ann')
    if (SHOTS) await A.screenshot({ path: SHOTS + '/lanes-by-member.png' })
    await log(A)

    // ---- a card under the pointer ----
    await w.card(a).hover()
    await outside.tab(w, [['update', a, { assignees: [M.cy] }]])
    t.eq([await p.sits(a, M.cy), await p.counts(M.ann, M.cy)], [[ids.inbox, M.cy], ['10', '1']], 'X11: [tab] in lanes by member, a card under the pointer is given to another member elsewhere: its tile moves to the lane of that member, and the counts of both lanes follow')
    await outside.disk(w, [['update', a, { assignees: null }]])
    t.eq([await p.sits(a, 'none'), await p.counts(M.cy, 'none')], [[ids.inbox, 'none'], ['0', '12']], 'X11: [disk] its members are taken off by hand: it moves to "No members", and the counts follow')
    await outside.writer(w, [['update', a, { assignees: [M.eve] }]])
    t.eq([await p.sits(a, M.eve), await p.counts(M.eve, 'none')], [[ids.inbox, M.eve], ['1', '11']], 'X11: [writer] another program gives it to Eve: it moves to her lane, and the counts follow')
    await calm(w, 'a card under the pointer changes its lane three times')

    // ---- the popover "Group" open ----
    await w.T('lanes-button').click()
    await w.T('lanes-pop').waitFor()
    await outside.disk(w, [['update', M.cy, { name: 'Cyrus Young' }]])
    await outside.writer(w, [['create', 'member', { name: 'Gus', color: 'gray' }]])
    const names = (await B(A, 'lanes')).lanes.map((x) => x[1])
    t.eq([await B(A, 'pop'), names.includes('Cyrus Young'), names.includes('Gus'), names.length], ['lanes-pop', true, true, 8], 'X11: [disk] [writer] the popover "Group" open: a member is renamed by hand and one is added by another program; the lanes behind it follow (the new name, a new lane) and the popover stays')
    await calm(w, 'the popover "Group" through two outside changes')
    await d.home()

    // ---- a card in flight ----
    await p.pick(b2)
    await p.over(ids.inbox, M.eve)
    await outside.tab(w, [['update', b2, { assignees: [M.cy, M.dee] }]], { told: false })
    t.eq(await B(A, 'flying'), ['ghost', b2], 'X11: [tab] a card of Ann and Bob is in flight over the lane of Eve when it is given to Cy and Dee elsewhere: the drag goes on')
    await p.drop()
    let who = await p.set(b2, 'assignees')
    t.eq([who.includes(M.eve), who.includes(M.ann), who.includes(M.bob), await p.sits(b2, M.eve)], [true, false, false, [ids.inbox, M.eve]], 'X11: [tab] dropped there, it is Eve\u2019s, on the page and in the store: the lane of the drop is written on the card as it is now, and Ann and Bob, whom it had when it was picked up, are not written back', JSON.stringify(who))
    await calm(w, 'a card in flight that changed its lane elsewhere, dropped', { wrote: ['local:Move card'] })
    await noToasts(w)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__log.length > 0)
    t.eq([await log(A), await p.set(b2, 'assignees'), await p.sits(b2, M.cy)], [['undo:Move card'], [M.cy, M.dee].sort(), [ids.inbox, M.cy]], 'X11: [tab] Ctrl+Z takes that drop back, alone: the card is Cy\u2019s and Dee\u2019s, as it came from elsewhere, and not Ann\u2019s and Bob\u2019s, as it was picked up')
    await noToasts(w)

    await p.pick(c)
    await p.over(ids.inbox, M.ann)
    await outside.tab(w, [['update', c, { assignees: [M.dee] }]], { told: false })
    await p.drop()
    who = await p.set(c, 'assignees')
    t.eq([who.includes(M.ann), who.includes(M.bob), await p.sits(c, M.ann)], [true, false, [ids.inbox, M.ann]], 'X11: [tab] a card is in flight over the lane it was picked up from, Ann\u2019s, when it is given to Dee elsewhere; dropped where it came from, it is Ann\u2019s: the page shows it where it was dropped, and the store says the same', JSON.stringify(who))
    await calm(w, 'a card in flight that changed its lane elsewhere, dropped where it came from', { wrote: ['local:Move card'] })
    await noToasts(w)

    await p.pick(e)
    await p.over(ids.inbox, M.fay)
    await outside.tab(w, [['delete-member', M.fay]], { told: false })
    await p.drop({ writes: false })
    await until(A, (id) => window.__b.lane(id) === null, M.fay, 5000)
    t.eq([await p.set(e, 'assignees'), await p.sits(e, M.ann), await B(A, 'lane', M.fay), await B(A, 'health')], [[M.ann, M.bob].sort(), [ids.inbox, M.ann], null, CLEAN], 'X11: [tab] a card is in flight over the lane of Fay when Fay is deleted elsewhere: dropped, it gets no member that is not there: it keeps its members and its lane, the lane of Fay is gone, and the store validates')
    // (Whether a drop on a lane that went may write anything at all, and whether a word is owed, is left open here.)
    await calm(w, 'a card dropped on a lane that went while it was in flight', { wrote: null })
    await noToasts(w)

    await p.pick(f)
    await p.over(ids.doing, M.bob)
    await outside.tab(w, cardArchived(f), { told: false })
    t.eq(await B(A, 'flying'), [null, null], 'X11: [tab] a card in flight is archived elsewhere: the drag ends')
    await p.drop({ writes: false })
    t.eq(await B(A, 'rec', f, ['list', 'archived']), [ids.inbox, true], 'X11: [tab] and letting go writes nothing: the card is archived, in its list, as it came from elsewhere')
    await calm(w, 'a card archived elsewhere while it was in flight')

    // ---- "Add a card" of a lane, with a title typed ----
    await p.cell(ids.doing, M.bob).locator(q('composer-open')).click()
    const typed = await typeInto(w, 'composer-input', 'For Bob')
    await log(A)
    await outside.tab(w, [['update', g, { assignees: [M.bob] }]])
    t.eq([await p.sits(g, M.bob), await B(A, 'lane', M.bob)], [[ids.inbox, M.bob], '1'], 'X11: [tab] "Add a card" of the lane of Bob with a title typed: a card is given to Bob elsewhere and comes into his lane')
    await kept(w, 'composer-input', typed, '[tab] "Add a card" of a lane, a card given to the member of that lane')
    await outside.tab(w, [['delete-member', M.bob]])
    t.eq([await B(A, 'lane', M.bob), await p.sits(g, 'none')], [null, [ids.inbox, 'none']], 'X11: [tab] Bob is deleted elsewhere: his lane goes, and his card is in "No members"')
    await calm(w, '"Add a card" of a lane with a title typed, the member of that lane deleted')
    await p.cell(ids.doing, M.dee).locator(q('composer-open')).click()
    t.eq((await B(A, 'field', 'composer-input')).value, 'For Bob', 'X11: and what was typed is in "Add a card" of that list when it is opened again, in another lane: nothing typed is lost')
    await A.keyboard.press('Enter')
    await until(A, (list) => window.planfile.store.children(list, 'card').some((x) => x.title === 'For Bob'), ids.doing)
    await d.home()
    await noToasts(w)

    // ---- the board archived ----
    const now = await gone(w, 'page', boardArchived(), 'the board in lanes by member, archived', { wrote: null })
    elsewhere(now, 'page', 'the board in lanes by member', 'archived')
    t.eq((await B(A, 'lanes')).by, null, 'the board that shows in its place is not grouped')
    await sound(w, 'lanes by member')
  })

  scenario('lanes by label', async () => {
    const w = await world({ tab: true, viewport: TALL })
    const A = w.A
    const p = pointer(w)
    const [a, b2, c, e] = ids.v
    const L = ids.label
    await p.group('label')
    const first = await B(A, 'lanes')
    t.eq([first.by, first.lanes.map((x) => x[1]), await p.counts(L.red, L.green, 'none')], ['label', ['Urgent', 'Later', 'Fine', 'No label'], ['10', '0', '12']], 'the button "Group" groups the board by label: a lane for each of the three and "No label"; every card that has labels is in the lane "Urgent"')
    await log(A)

    // ---- a card under the pointer ----
    await w.card(a).hover()
    await outside.tab(w, [['update', a, { labels: [L.green] }]])
    t.eq([await p.sits(a, L.green), await p.counts(L.red, L.green)], [[ids.inbox, L.green], ['9', '1']], 'X11: [tab] in lanes by label, a card under the pointer gets another label elsewhere in place of its own: its tile moves to the lane of that label, and the counts of both lanes follow')
    await outside.writer(w, [['update', L.green, { name: 'Fine by me' }], ['create', 'label', { name: 'Brand new', color: 'purple' }], ['update', a, { labels: null }]])
    const names = (await B(A, 'lanes')).lanes.map((x) => x[1])
    t.eq([names.includes('Fine by me'), names.includes('Brand new'), await p.sits(a, 'none'), await p.counts(L.green, 'none')], [true, true, [ids.inbox, 'none'], ['0', '13']], 'X11: [writer] another program renames that label, adds a label and takes the labels off the card: the lanes follow, the card is in "No label"')
    await calm(w, 'a card under the pointer changes its label lane')

    // ---- a card in flight ----
    await p.pick(b2)
    await p.over(ids.inbox, L.blue)
    await outside.tab(w, [['update', b2, { labels: [L.green] }]], { told: false })
    t.eq(await B(A, 'flying'), ['ghost', b2], 'X11: [tab] a card labelled "Urgent" and "Later" is in flight over the lane "Later" when its labels become "Fine by me" alone elsewhere: the drag goes on')
    await p.drop()
    let has = await p.set(b2, 'labels')
    t.eq([has.includes(L.blue), has.includes(L.red), await p.sits(b2, L.blue)], [true, false, [ids.inbox, L.blue]], 'X11: [tab] dropped there, it is labelled "Later", on the page and in the store: the lane of the drop is written on the card as it is now, and "Urgent", which it had when it was picked up, is not written back', JSON.stringify(has))
    await calm(w, 'a card in flight that changed its label lane elsewhere, dropped', { wrote: ['local:Move card'] })
    await noToasts(w)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__log.length > 0)
    t.eq([await log(A), await p.set(b2, 'labels'), await p.sits(b2, L.green)], [['undo:Move card'], [L.green], [ids.inbox, L.green]], 'X11: [tab] Ctrl+Z takes that drop back, alone: the card has the label that came from elsewhere, and not the two it was picked up with')
    await noToasts(w)

    await p.pick(c)
    await p.over(ids.inbox, L.green)
    await outside.tab(w, [['remove', L.green]], { told: false })
    await p.drop({ writes: false })
    await until(A, (id) => window.__b.lane(id) === null, L.green, 5000)
    has = await p.set(c, 'labels')
    t.eq([has.includes(L.green), await p.sits(c, L.red), await B(A, 'lane', L.green), await B(A, 'health')], [false, [ids.inbox, L.red], null, CLEAN], 'X11: [tab] a card is in flight over the lane of a label when that label is deleted elsewhere: dropped, it gets no label that is not there, it is shown in the lane it has, the lane of the label is gone, and the store validates', JSON.stringify(has))
    // (Whether a drop on a lane that went may write anything at all, and whether a word is owed, is left open here.)
    await calm(w, 'a card dropped on a label lane that went while it was in flight', { wrote: null })
    await noToasts(w)

    await p.pick(e)
    await p.over(ids.doing, L.blue)
    await outside.tab(w, [['remove', e]], { told: false })
    t.eq(await B(A, 'flying'), [null, null], 'X11: [tab] a card in flight is deleted elsewhere: the drag ends')
    await p.drop({ writes: false })
    await calm(w, 'a card deleted elsewhere while it was in flight')
    await sound(w, 'lanes by label')
  })


  // =================================================================================================================
  // The selection: selected cards that are archived, deleted or moved away elsewhere leave it, and the bar counts.
  // =================================================================================================================
  scenario('selection', async () => {
    const w = await world({ tab: true })
    const A = w.A
    const d = drive(w)
    const [a, b2, c, e, f, g] = ids.v
    const [s1, s2] = ids.s
    const L = ids.label
    const ctrl = (id) => w.card(id).click({ modifiers: ['Control'] })
    const shares = async (name, ...of) => {
      const all = await B(A, 'shares', name)
      return of.map((id) => (id in all ? all[id] : null))
    }
    await ctrl(a)
    await ctrl(b2)
    await ctrl(c)
    await w.card(e).focus()
    await A.keyboard.press('x')
    await w.card(g).click({ modifiers: ['Shift'] })
    t.eq([await B(A, 'selected'), await log(A)], [{ ids: [a, b2, c, e, f, g], bar: '6 cards selected' }, []], 'six cards are selected by pointer and keys (Ctrl+click on three, X on a fourth, Shift+click two further down): the bar counts six, and nothing is written')

    // ---- selected cards go, one by one ----
    await outside.tab(w, cardArchived(a))
    t.eq(await B(A, 'selected'), { ids: [b2, c, e, f, g], bar: '5 cards selected' }, 'X11: [tab] a selected card is archived elsewhere: it leaves the selection, and the bar counts five')
    await outside.disk(w, [['remove', b2]])
    t.eq(await B(A, 'selected'), { ids: [c, e, f, g], bar: '4 cards selected' }, 'X11: [disk] a selected card is deleted by hand: it leaves the selection, and the bar counts four')
    await outside.writer(w, [['move', c, { parent: ids.other.shelf }]])
    t.eq(await B(A, 'selected'), { ids: [e, f, g], bar: '3 cards selected' }, 'X11: [writer] a selected card is moved to another board by another program: it leaves the selection, and the bar counts three')
    await outside.tab(w, [['update', e, { title: 'Card D, renamed there', cover: 'pink full', assignees: [M.cy] }]])
    t.eq([await B(A, 'selected'), await B(A, 'tile', e), (await B(A, 'face', e)).cover], [{ ids: [e, f, g], bar: '3 cards selected' }, 'Card D, renamed there', 'pink full'], 'X11: [tab] a selected card is renamed, covered and given to another member elsewhere: its tile shows it and is still marked; the bar counts three')
    await calm(w, 'a selection through four outside changes')

    // ---- "Members…" of the bar ----
    await w.T('select-members').click()
    await w.T('select-members-pop').waitFor()
    t.eq(await shares('select-member', M.ann, M.cy, M.dee), ['mixed', 'mixed', 'false'], '"Members…" of the bar: a dash for a member whom some of the three have, an empty box for one whom none has')
    await outside.tab(w, [['update', e, { assignees: [M.ann, M.bob, M.cy] }], ['update', M.dee, { name: 'Dee Dee Ray' }]])
    t.eq([await shares('select-member', M.ann, M.cy, M.dee), /Dee Dee Ray/.test(await B(A, 'text', 'select-member', M.dee)), await B(A, 'pop')], [['true', 'mixed', 'false'], true, 'select-members-pop'], 'X11: [tab] "Members…" of the bar open: a selected card gets members elsewhere and a member is renamed; the boxes follow (a tick for the member all three have now), the row has the new name, and the picker stays')
    await outside.disk(w, [['delete-member', M.cy]])
    t.eq([await shares('select-member', M.ann, M.cy), await B(A, 'pop')], [['true', null], 'select-members-pop'], 'X11: [disk] a member is deleted by hand: its row goes, the picker stays')
    await outside.writer(w, cardArchived(g))
    t.eq([await B(A, 'selected'), await shares('select-member', M.ann), await B(A, 'pop')], [{ ids: [e, f], bar: '2 cards selected' }, ['true'], 'select-members-pop'], 'X11: [writer] one of the selected cards is archived by another program while the picker is open: it leaves the selection, the bar counts two, and the picker stays, on the two')
    await calm(w, '"Members…" of the bar through three outside changes')
    await A.keyboard.press('Escape')

    // ---- "Due date…" of the bar, with a date typed ----
    await w.T('select-due').click()
    await w.T('select-due-pop').waitFor()
    await d.date('select-due-date', day(7))
    const due = async () => [await B(A, 'value', 'select-due-date'), await B(A, 'value', 'select-due-time'), await B(A, 'text', 'select-due-title')]
    t.eq(await due(), [day(7), '09:30', 'Due date of 2 cards'], '"Due date…" of the bar shows the time both cards have; another day is typed')
    await log(A)
    await outside.tab(w, [['update', e, { due: day(9) + 'T10:00' }], ['update', f, { due: day(9) + 'T10:00' }]])
    t.eq([await due(), await B(A, 'pop')], [[day(7), '10:00', 'Due date of 2 cards'], 'select-due-pop'], 'X11: [tab] "Due date…" of the bar with a date typed: the due date of both cards changes elsewhere; the time, not touched here, follows, and the typed date stays')
    await outside.tab(w, [['remove', f]])
    t.eq([await B(A, 'selected'), await due(), await B(A, 'pop')], [{ ids: [e], bar: '1 card selected' }, [day(7), '10:00', 'Due date of 1 card'], 'select-due-pop'], 'X11: [tab] one of the two is deleted elsewhere: the bar and the picker count one, and the typed date stays')
    await calm(w, '"Due date…" of the bar through two outside changes')
    await outside.tab(w, [['remove', e]])
    t.eq([await B(A, 'selected'), await B(A, 'pop')], [{ ids: [], bar: null }, null], 'X11: [tab] the last selected card is deleted elsewhere: nothing is selected, the bar goes, and its picker with it')
    await calm(w, 'the last selected card deleted elsewhere, a picker of the bar open')

    // ---- "Move…" of the bar, with a list chosen ----
    await ctrl(s1)
    await ctrl(s2)
    await w.T('select-move').click()
    await w.T('select-move-pop').waitFor()
    await w.T('select-move-list').selectOption(ids.doing)
    await log(A)
    await outside.tab(w, listArchived(ids.doing))
    let lists = await B(A, 'options', 'select-move-list')
    t.eq([lists.ids.includes(ids.doing), lists.ids.includes(lists.value), lists.value !== ids.doing, await B(A, 'pop')], [false, true, true, 'select-move-pop'], 'X11: [tab] "Move…" of the bar with a list chosen: that list is archived elsewhere; it is no longer offered, a list that is there is shown as chosen, and the picker stays', JSON.stringify(lists))
    await outside.tab(w, cardArchived(s2))
    t.eq([await B(A, 'selected'), await B(A, 'text', 'select-move-title')], [{ ids: [s1], bar: '1 card selected' }, 'Move 1 card'], 'X11: [tab] one of the two is archived elsewhere: the bar and the picker count one')
    await calm(w, '"Move…" of the bar through two outside changes')
    await w.T('select-move-list').selectOption(ids.patterns)
    await w.T('select-move-go').click()
    await until(A, () => window.__log.some((x) => x.startsWith('local:')), null, 5000)
    t.eq([locals(await log(A)), await B(A, 'rec', s1, ['list']), await B(A, 'rec', s2, ['list', 'archived'])], [['local:Move card'], [ids.patterns], [ids.spare, true]], 'X11: [tab] "Move" then moves the one card that is left, in one step; the card that was archived elsewhere stays where it was')
    await noToasts(w)

    // ---- a step for many, one of them goes elsewhere, then Undo ----
    await ctrl(ids.five)
    await ctrl(ids.plain)
    await w.T('select-labels').click()
    await w.T('select-labels-pop').waitFor()
    await A.locator(q('select-label', L.green)).click()
    await until(A, () => window.__log.some((x) => x.startsWith('local:')), null, 5000)
    await A.keyboard.press('Escape')
    t.eq([(await B(A, 'selected')).bar, locals(await log(A))], ['3 cards selected', ['local:Label 3 cards']], 'three cards are selected and get a label from "Labels…" of the bar: one step')
    await noToasts(w)
    await outside.tab(w, [['remove', ids.plain]])
    t.eq((await B(A, 'selected')).bar, '2 cards selected', 'X11: [tab] one of the three is deleted elsewhere: the bar counts two')
    await log(A)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__log.length > 0 || window.__b.toasts().length > 0, null, 5000)
    const has = async (id) => ((await B(A, 'rec', id, ['labels'])) || [[null]])[0].includes(L.green)
    t.eq([await log(A), await has(ids.five), await has(s1), await B(A, 'rec', ids.plain, ['title']), (await B(A, 'selected')).bar, await B(A, 'health')], [['undo:Label 3 cards'], false, false, null, '2 cards selected', CLEAN], 'X11: [tab] Ctrl+Z then takes the label off the two that are left, in one step: the card that was deleted elsewhere stays deleted, the two stay selected, and the store validates')
    await noToasts(w)

    // ---- the board archived, with a selection and a picker of the bar open ----
    await w.T('select-labels').click()
    await w.T('select-labels-pop').waitFor()
    const now = await gone(w, 'page', boardArchived(), 'a selection with "Labels…" of the bar open, the board archived')
    t.eq([await B(A, 'selected'), now.pop], [{ ids: [], bar: null }, null], 'X11: [page] the board is archived elsewhere with cards selected and a picker of the bar open: nothing is selected on the board that shows in its place, the bar and its picker are gone')
    elsewhere(now, 'page', 'a selection, the board archived', 'archived')
    await sound(w, 'selection')
  })

  scenario('selection in lanes', async () => {
    const w = await world({ tab: true, viewport: TALL })
    const A = w.A
    const p = pointer(w)
    const [a, b2, c, e] = ids.v
    const ctrl = (id) => w.card(id).click({ modifiers: ['Control'] })
    await p.group('member')
    await ctrl(a)
    await ctrl(b2)
    await ctrl(c)
    t.eq(await B(A, 'selected'), { ids: [a, b2, c], bar: '3 cards selected' }, 'three cards of the lane of Ann are selected')
    await log(A)
    await outside.tab(w, [['update', a, { assignees: [M.fay] }]])
    t.eq([await p.sits(a, M.fay), (await B(A, 'selected')).ids.slice().sort(), (await B(A, 'selected')).bar], [[ids.inbox, M.fay], [a, b2, c].sort(), '3 cards selected'], 'X11: [tab] a selected card is given to another member elsewhere: its tile moves to the lane of that member and is still marked; the bar counts three')
    // in flight as one
    await p.pick(b2)
    await p.over(ids.inbox, M.eve)
    await outside.tab(w, [['remove', c], ['update', a, { assignees: [M.dee] }]], { told: false })
    t.eq([await B(A, 'flying'), (await B(A, 'selected')).bar], [['ghost', b2], '2 cards selected'], 'X11: [tab] the three selected cards are in flight as one over the lane of Eve when one of them is deleted elsewhere and another is given to Dee: the drag goes on, and the bar counts two')
    await p.drop()
    const who = [await p.set(a, 'assignees'), await p.set(b2, 'assignees')]
    t.eq([locals(await log(A)), who, await B(A, 'rec', c, ['title']), await p.sits(a, M.eve), await p.sits(b2, M.eve), (await B(A, 'selected')).ids.slice().sort()], [['local:Move 2 cards'], [[M.eve], [M.eve]], null, [ids.inbox, M.eve], [ids.inbox, M.eve], [a, b2].sort()], 'X11: [tab] dropped there, the two that are left are Eve\u2019s, in one step for two cards: the card that was deleted elsewhere is not written, the member that came from elsewhere is not kept under a lane that is not his, and the two are still selected')
    await calm(w, 'selected cards in flight as one, changed elsewhere, dropped', { wrote: null })
    await noToasts(w)
    await A.keyboard.press('Control+z')
    await until(A, () => window.__log.length > 0, null, 5000)
    t.eq([await log(A), await p.set(a, 'assignees'), await p.set(b2, 'assignees'), await B(A, 'rec', c, ['title']), await B(A, 'health')], [['undo:Move 2 cards'], [M.dee], [M.ann, M.bob].sort(), null, CLEAN], 'X11: [tab] Ctrl+Z takes that drop back, alone: one card is Dee\u2019s, as it came from elsewhere, the other Ann\u2019s and Bob\u2019s, the deleted one stays deleted, and the store validates')
    await noToasts(w)
    await outside.tab(w, cardArchived(a))
    t.eq(await B(A, 'selected'), { ids: [b2], bar: '1 card selected' }, 'X11: [tab] in lanes too, a selected card that is archived elsewhere leaves the selection, and the bar counts one')
    await calm(w, 'a selected card in lanes archived elsewhere')
    await sound(w, 'selection in lanes')
  })

  await runScenarios()
  // Rule 7, over everything above: no board repainted twice inside one frame.
  for (const w of all) {
    const paint = await inPage(w.A, () => window.__paint).catch((err) => ({ n: 0, most: String(err) }))
    t.ok(paint.most <= 1, w.file + ': the board never repainted twice inside one frame', JSON.stringify(paint))
  }
} finally {
  await b.close()
}

for (const p of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], p.label + ': no console error, no warning and no browser dialog')
t.done()
