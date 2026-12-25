// Selecting several cards and acting on them as one (src/app/board/select.js; box X10 of docs/PROGRESS.md), in a
// real browser. The built file is opened on its board; the cards are selected with real clicks (Ctrl, Cmd, Shift),
// real keys (x, Shift+x, Ctrl+a, Escape) and real taps, and the bar is worked with the pointer and with the keyboard
// alone. What a gesture did is read from `window.planfile.store`, from the change events of the engine (one
// `origin:label` per transaction) and from the page, never from the module.
//
// Nothing in a page can reach the board context, so every page of this test is served the built file with ONE
// statement added by withContext(): the context is also kept in window.__ctx, as the first thing mountSelect does.
// Nothing else differs; the file that ships carries no such hook. The context is used to read `ctx.selection` (it
// is what the module offers to others) and to set the scene. The other modules are the real ones: the members are
// made in the sheet "Members", the repeat rules are those of src/app/board/actions-dates.js, the swimlanes are
// switched on with the "Group" button, and a drag is a press, a way and a release of the mouse.
//
// `outside()` is a change that no gesture of this page makes: another writer. A native select cannot be opened
// with the mouse in a headless browser: where the pointer would pick an option the test uses selectOption (which
// sets the value and fires the events a pick fires); the keyboard runs use real keys. A date field is filled with
// fill() for the same reason (its parts are the browser's own).
//
// An assertion that proves a claim of box X10 begins with "X10: ". Dragging several selected cards as one is the
// canvas's (docs/BOARD.md, "Several cards as one"): here it is done with the real selection, on the plain board and
// in swimlanes; how the gap moves and where a drop lands is tested where the canvas is (m8-canvas, m8-lanes).
//
// For work on the test: M8_ONLY=<text> runs only the scenarios whose name holds the text; M8_SHOTS=<folder> writes
// the screenshots there (the scenarios "sizes …" and "covers …", and one or two of "drag in swimlanes", "members",
// "names", "low window", "repeating" and "due dates by the rule of the dates module").
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { REPEATS } from '../../src/app/board/actions-dates.js'

const t = suite('m8-select')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ANCHOR = 'function mountSelect(ctx) {'
function withContext(text) {
  if (text.split(ANCHOR).length !== 2) throw new Error('the built file does not hold the entry of the selection exactly once: ' + ANCHOR)
  return text.replace(ANCHOR, ANCHOR + '\n  window.__ctx = ctx')
}
const html = withContext(distText())
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const SHOTS = process.env.M8_SHOTS || ''
const ONLY = process.env.M8_ONLY || ''

// Runs in the page before its scripts: what the test reads, by data-test and data-id alone, and a log of every
// change event from the moment the engine surface exists.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const tile = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const shown = (el) => !!el && el.getClientRects().length > 0
  const rect = (el) => {
    if (!shown(el)) return null
    const r = el.getBoundingClientRect()
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }
  }
  const store = () => window.planfile.store
  const face = (el, hidden) => (el ? [el.textContent, el.getAttribute('data-color'), ...(hidden ? [el.getAttribute('aria-hidden')] : [])] : null)
  window.__log = []
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) value.on('change', (e) => window.__log.push(e.origin + ':' + e.label))
    },
  })
  window.__s = {
    api: () => Object.keys(window.__ctx.selection).sort(),
    ids: () => window.__ctx.selection.ids(),
    has: (id) => window.__ctx.selection.has(id),
    /** The tiles that carry the mark, in page order. */
    marked: () => Array.from(document.querySelectorAll('.pf-card[data-selected]'), (el) => el.getAttribute('data-id') + (el.getAttribute('data-selected') === 'true' ? '' : '?')),
    name: (id) => (tile(id) ? tile(id).getAttribute('aria-label') : null),
    count: (name) => all(name).filter(shown).length,
    text: (name) => text(one(name)),
    value: (name) => (one(name) ? one(name).value : null),
    /** The bar: what it says, and the buttons it offers in page order; null when there is none. */
    bar: () => (shown(one('select-bar')) ? [text(one('select-count')), Array.from(one('select-bar').querySelectorAll('button')).filter(shown).map((el) => el.getAttribute('data-test'))] : null),
    word: (name) => (shown(one(name)) ? one(name).textContent : null),
    /** The toasts on show: [kind, text, what its button says]; not the ones that say what Undo or Redo did. */
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), text(one('toast-text', el)), text(one('toast-action', el))]).filter((toast) => !/^(Undone|Redone): /.test(toast[1])),
    /** Where the keyboard is: the data-test (and the id) of the element, "body" when it is nowhere. */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) return 'body'
      return (el.getAttribute('data-test') || el.localName) + (el.getAttribute('data-id') ? ':' + el.getAttribute('data-id') : '')
    },
    /** The rows of a picker of the bar: id → what the box says ("true", "false", "mixed") and whether a sign is drawn in it. */
    states: (name) => Object.fromEntries(all(name).map((el) => [el.getAttribute('data-id'), el.getAttribute('aria-checked') + (el.querySelector('.pf-sel-box svg') ? '+sign' : '')])),
    rowTexts: (name) => all(name).map((el) => el.textContent),
    /**
     * The rows of a picker of the bar, top to bottom: [id, the name the row shows, the title on that name (null: it
     * has none), whether the name is cut where it stands, the title of the row itself].
     */
    rowNames: (name) =>
      all(name).map((el) => {
        const label = el.querySelector('.pf-menu-label')
        const part = label.firstElementChild || label
        return [el.getAttribute('data-id'), label.textContent, label.getAttribute('title'), label.scrollWidth > label.clientWidth || part.scrollWidth > part.clientWidth, el.getAttribute('title')]
      }),
    /** The faces in the rows of "Members…" of the bar: id → [its letters, its colour, what it says of being hidden from a screen reader]; null for a row without a face. */
    rowFaces: (name) => Object.fromEntries(all(name).map((el) => [el.getAttribute('data-id'), face(el.querySelector('.pf-face'), true)])),
    /** The picker of the members module, for one card, top to bottom: [member id, the name its row shows, [the letters of its face, its colour]]. */
    pickerRows: () => all('member-row').map((el) => [el.getAttribute('data-id'), text(one('member-name', el)), face(el.querySelector('.pf-face'))]),
    /**
     * The window, the canvas and the bar, top to bottom: how tall the canvas is; how many of the selected tiles show
     * at least 24 px of themselves in it; how tall the bar is, in how many rows its buttons stand, and the smallest
     * of them; how much is left under the bar; where the newest toast begins, counted from the foot of the bar
     * (null: there is no toast); how tall the dock of the bar is (the bar and the room it keeps), and the banners
     * over the canvas.
     */
    low() {
      const box = (el) => el.getBoundingClientRect()
      const canvas = box(one('canvas'))
      const bar = box(one('select-bar'))
      const buttons = Array.from(one('select-bar').querySelectorAll('button')).filter(shown).map(box)
      const toasts = all('toast').filter(shown).map(box)
      return {
        canvas: Math.round(canvas.height),
        seen: Array.from(document.querySelectorAll('.pf-card[data-selected]'), box).filter((r) => Math.min(r.bottom, canvas.bottom) - Math.max(r.top, canvas.top) >= 24).length,
        bar: Math.round(bar.height),
        rows: new Set(buttons.map((r) => Math.round(r.top))).size,
        least: Math.round(Math.min(...buttons.map((r) => r.height))),
        under: Math.round(window.innerHeight - bar.bottom),
        toast: toasts.length ? Math.round(Math.min(...toasts.map((r) => r.top)) - bar.bottom) : null,
        dock: Math.round(box(one('select-dock')).height),
        banners: Math.round(box(one('banners')).height),
      }
    },
    /** Whether a button of the bar stands whole in what the row of the actions shows (the row scrolls sideways in a low window). */
    inRow(name) {
      const row = document.querySelector('.pf-sel-acts').getBoundingClientRect()
      const r = one(name).getBoundingClientRect()
      return r.left >= row.left - 1 && r.right <= row.right + 1
    },
    /** The middle of an element, as a point of the window. */
    middle(name) {
      const r = (name.charAt(0) === '.' ? document.querySelector(name) : one(name)).getBoundingClientRect()
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]
    },
    /** What a pointer meets at the middle of an element: the name of the nearest named thing there (the element's own, when nothing lies over it). */
    meets(name) {
      const r = one(name).getBoundingClientRect()
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const near = at && at.closest('[data-test]')
      return near ? near.getAttribute('data-test') : null
    },
    /** A tile as it is painted: its ground, the ground of its quick-edit button, and the colour of the ring of its tick (null: the tick has none). */
    tilePaint(id) {
      const el = tile(id)
      const ring = /^(rgba?\([^)]*\))\s+0px 0px 0px 1\.5px inset/.exec(getComputedStyle(el.querySelector('.pf-tick .pf-i')).boxShadow)
      return { fill: getComputedStyle(el).backgroundColor, edit: getComputedStyle(one('card-menu', el)).backgroundColor, ring: ring ? ring[1] : null }
    },
    /** The first face on the tile of a card, as the members module draws it: [its letters, its colour]. */
    tileFace: (id) => face(tile(id) ? one('card-face', tile(id)) : null),
    options: (name) => Array.from(one(name).options, (o) => o.textContent),
    /** The cards of a list as the store has them, archived ones left out. */
    cards: (listId) => store().children(listId, 'card').filter((c) => store().value(c, 'archived') !== true).map((c) => c.id),
    fields: (ids, names) => ids.map((id) => names.map((f) => (store().get(id) ? store().value(store().get(id), f) : 'gone'))),
    rect: (name, id) => rect(id ? document.querySelector(q(name) + '[data-id="' + id + '"]') : one(name)),
    within: (listId, name) => rect(one(name, document.querySelector(q('list-column') + '[data-id="' + listId + '"]'))),
    /** The groups of the shortcut sheet: [group, title, [[row id, [its keys as the sheet reads them]]]]. */
    sheet: () => all('shortcut-group').map((g) => [g.getAttribute('data-group'), text(g.querySelector('h3')), all('shortcut-row', g).map((r) => [r.getAttribute('data-key'), Array.from(r.querySelectorAll('.pf-keys-combo'), (c) => Array.from(c.querySelectorAll('kbd'), text).join('+'))])]),
    pwned: () => [window.__pwned === undefined, document.querySelectorAll('.pf-layers img, .pf-sel-dock img, .pf-layers b, .pf-sel-dock b').length],
    /** A drag in flight: [what the copy under the pointer says how many cards travel (null: nothing), the tiles that wait out of sight]; null when nothing is in flight. */
    flight() {
      const ghost = one('drag-ghost')
      if (!ghost) return null
      return [text(one('drag-count', ghost)), all('card-tile').filter((el) => el.hasAttribute('data-away')).map((el) => el.getAttribute('data-id')).sort()]
    },
    /** What the tile of a card says of its members (the members module draws that); null when it shows none. */
    faces(id) {
      const el = tile(id) ? one('card-members', tile(id)) : null
      return el ? el.getAttribute('aria-label') : null
    },
    /** The swimlanes of the page, top to bottom: [lane id, whether it is folded]. */
    lanes: () => all('lane').map((el) => [el.getAttribute('data-lane'), el.hasAttribute('data-folded')]),
    /** The picker of the members module, for one card: member id → whether the row is pressed. */
    picker: () => Object.fromEntries(all('member-row').map((el) => [el.getAttribute('data-id'), one('member-toggle', el).getAttribute('aria-pressed')])),
  }
}

const S = (page, method, ...args) => page.evaluate(([m, a]) => window.__s[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) =>
  page.waitForFunction(fn, arg, { timeout }).then(
    () => true,
    () => false,
  )
/** Wait until __s[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__s[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await S(page, method, ...args), want, name)
}
/** The same for one row of a picker of the bar: the bar follows the store when the board paints, a frame later. */
async function shows(page, name, id, want, text) {
  await until(page, ([n, i, w]) => window.__s.states(n)[i] === w, [name, id, want])
  return t.eq((await S(page, 'states', name))[id], want, text)
}
/** Wait until nothing above the board is still moving: a popover grows in, a toast comes in. */
const settled = (page) => until(page, () => document.getAnimations().every((a) => a.playState !== 'running'))
async function shot(page, name) {
  if (!SHOTS) return
  await settled(page)
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}
/** A change that this page did not make through its interface: another writer. */
const outside = (page, fn, arg) => inPage(page, ([src, a]) => window.planfile.store.tx('outside', (tx) => new Function('tx', 'a', 'return (' + src + ')(tx, a)')(tx, a)), [fn.toString(), arg])

const pages = []
const b = await launch()
async function open(ctx, url) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' })
  page.setDefaultTimeout(8000)
  page.warnings = []
  page.on('console', (m) => {
    if (m.type() === 'warning') page.warnings.push(m.text())
  })
  page.dialogs = []
  page.on('dialog', (dialog) => {
    if (dialog.type() !== 'beforeunload') page.dialogs.push(dialog.type() + ': ' + dialog.message())
    dialog.accept().catch(() => {})
  })
  pages.push([url, page])
  page.logged = (await inPage(page, () => window.__log.length)) || 0
  return page
}
/** The change events since the last look, as `origin:label`. */
async function log(page) {
  const got = await inPage(page, (from) => window.__log.slice(from), page.logged)
  page.logged += got.length
  return got
}
/** One action of a person: run `gesture`, then assert the change events it made (as `origin:label`): one transaction, or none. */
async function step(page, name, gesture, want) {
  await log(page)
  await gesture()
  if (want.length) await until(page, (n) => window.__log.length >= n, page.logged + want.length)
  t.eq(await log(page), want, name)
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const list = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const row = (name, id) => page.locator(q(name) + '[data-id="' + id + '"]')
  const toast = (words) => page.locator(q('toast')).filter({ hasText: words })
  const ctrl = (id) => card(id).click({ modifiers: ['Control'] })
  const shift = (id) => card(id).click({ modifiers: ['Shift'] })
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  /** Press `key` until the keyboard is on the element named `test` (at most `most` times). → whether it got there */
  async function walk(key, test, most = 40) {
    const there = async () => {
      const at = await S(page, 'focus')
      return at === test || at.split(':')[0] === test
    }
    for (let i = 0; i < most; i++) {
      if (await there()) return true
      await page.keyboard.press(key)
    }
    return there()
  }
  /** Point at the card and press its quick-edit button, as a mouse does. */
  async function cardMenu(id) {
    await card(id).hover()
    await card(id).locator(q('card-menu')).click()
  }
  const frames = (n = 2) => page.evaluate((count) => new Promise((resolve) => (function step(left) { left ? requestAnimationFrame(() => step(left - 1)) : resolve() })(count)), n)
  const box = async (locator, what) => {
    const found = await locator.boundingBox()
    if (!found) throw new Error('nothing to point at: ' + what)
    return found
  }
  /** Points to let a card go at. Each is asked again while the card is in flight: the tiles shift when the gap moves. */
  const aim = {
    /** In front of the card `id`. */
    head: (id) => async () => {
      const r = await box(card(id), 'the card ' + id)
      return { x: r.x + r.width / 2, y: r.y + 3 }
    },
    /** The foot of the cell a list has for a lane, on a board drawn in swimlanes. */
    cell: (listId, laneId) => async () => {
      const r = await box(list(listId).locator(q('lane-cell') + '[data-lane="' + laneId + '"]'), 'the cell of the lane ' + laneId + ' in the list ' + listId)
      return { x: r.x + r.width / 2, y: r.y + r.height - 5 }
    },
  }
  /**
   * Press on the card with the mouse and travel past the threshold of a drag. The card is looked for once the page
   * has painted what was changed before, and the card that was picked up is checked: a press that met another card
   * is an error here, not a riddle further down.
   */
  async function pick(id) {
    await frames(2)
    await card(id).scrollIntoViewIfNeeded()
    const r = await box(card(id), 'the card ' + id)
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width / 2 + 3, r.y + r.height / 2 + 5)
    await page.waitForSelector(q('drag-ghost'))
    const got = await page.evaluate(() => {
      const el = document.querySelector('.pf-card[data-dragging]')
      return el ? el.getAttribute('data-id') : null
    })
    if (got !== id) throw new Error('pressed on the card ' + id + ' and picked up ' + got)
  }
  /** Carry what is in flight to where `to` points (asked again after each move: the tiles shift under the first). */
  async function carry(to) {
    for (let i = 0; i < 3; i++) {
      const at = await to()
      await page.mouse.move(at.x, at.y)
      await frames(1)
    }
  }
  /** Pick the card up with the mouse, carry it to where `to` points, run `during`, let go. */
  async function drag(id, to, during) {
    await pick(id)
    await carry(to)
    if (during) await during()
    await page.mouse.up()
  }
  return { T, list, card, row, toast, ctrl, shift, press, walk, cardMenu, frames, aim, pick, carry, drag }
}

async function scenario(name, fn) {
  if (ONLY && !name.includes(ONLY)) return
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: a board with a short list, a list that completes its cards, a long list and a folded one; a
// second board; three labels (one without a name) and two members. Three smaller ones follow it: a board for
// swimlanes in a workspace without members, a board of repeating cards, and a board of covered cards ----
const EVIL = '<img src=x onerror="window.__pwned=1">'
const clip = (text) => (text.length > 40 ? text.slice(0, 39) + '…' : text) // as a toast names a record
// (Counted from the moment the test started, not from the moment of the call: a run that goes on past midnight
// still means the same days by `day(2)` in a scenario as the fixtures did when they were made.)
const day = (n) => new Date(startedAt + n * 86400000).toISOString().slice(0, 10)
// The repeat rules are the ones the dates module offers under "Repeat" (src/app/board/actions-dates.js).
const WEEKLY = REPEATS.find((choice) => choice.key === 'weekly').rule
const FORTNIGHTLY = REPEATS.find((choice) => choice.key === 'two-weeks').rule
const RECUR = WEEKLY
/** The date `n` days after a date value (`YYYY-MM-DD`, or that with `THH:MM`: the time is kept as it is written). */
const later = (value, n) => new Date(Date.parse(value.slice(0, 10) + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10) + value.slice(10)
function newStore() {
  let ms = Date.now() - 3600000
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  return createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8sl' }), now, rand })
}
function fixture(hostile) {
  const store = newStore()
  const ids = store.tx('fixture', (tx) => {
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    const bug = tx.create('label', { name: hostile ? EVIL : 'bug', color: 'red' })
    const ui = tx.create('label', { name: 'ui', color: 'blue' })
    const plain = tx.create('label', { name: '', color: 'green' })
    const ann = tx.create('member', { name: hostile ? EVIL : 'Ann Lee', color: 'green' })
    const bo = tx.create('member', { name: 'Bo', color: 'red' })
    const alpha = tx.create('board', { name: 'Alpha' })
    const todo = tx.create('list', { board: alpha, name: 'Todo' })
    const doing = tx.create('list', { board: alpha, name: hostile ? EVIL : 'Doing' })
    const done = tx.create('list', { board: alpha, name: 'Done', doneRule: true })
    const long = tx.create('list', { board: alpha, name: 'Long' })
    const folded = tx.create('list', { board: alpha, name: 'Folded', collapsed: true })
    const t1 = card(todo, hostile ? EVIL : 'Write the brief', { labels: [bug], due: day(3) })
    const t2 = card(todo, 'Second card', { labels: [bug, ui], assignees: [ann] })
    const t3 = card(todo, 'Third card', { assignees: [ann, bo], due: day(-1) })
    const t4 = card(todo, 'Four')
    const t5 = card(todo, 'Five', { done: true })
    const t6 = card(todo, 'Six', { labels: [plain] })
    const hidden = card(todo, 'Archived card', { archived: true })
    const d1 = card(doing, 'Doing one')
    const d2 = card(doing, 'Doing two', { assignees: [bo] })
    const d3 = card(doing, 'Doing three', { due: day(5), start: day(1), recur: RECUR }) // (not marked done on this board: the scenario "repeating" has a board of its own for that)
    const x1 = card(done, 'Shipped', { done: true })
    const l = Array.from({ length: 30 }, (_, i) => card(long, 'Long ' + (i + 1)))
    const f1 = card(folded, 'Put away')
    const beta = tx.create('board', { name: hostile ? 'A "quoted" <b>board</b> & more' : 'Beta' })
    const inbox = tx.create('list', { board: beta, name: 'Inbox' })
    const later = tx.create('list', { board: beta, name: 'Later', doneRule: true })
    const b1 = card(inbox, 'Beta one')
    return { bug, ui, plain, ann, bo, alpha, beta, todo, doing, done, long, folded, inbox, later, t1, t2, t3, t4, t5, t6, hidden, d1, d2, d3, x1, l, f1, b1 }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
/** A small board for swimlanes, in a workspace without members: three lists, two labels, cards with one label or none. */
function lanesFixture() {
  const store = newStore()
  const ids = store.tx('fixture', (tx) => {
    const card = (list, title, labels = []) => tx.create('card', { list, title, labels })
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const ui = tx.create('label', { name: 'ui', color: 'blue' })
    const board = tx.create('board', { name: 'Lanes' })
    const [one, two, three] = ['One', 'Two', 'Three'].map((name) => tx.create('list', { board, name }))
    const [a1, a2, a3, a4] = [card(one, 'a1 bug', [bug]), card(one, 'a2 plain'), card(one, 'a3 ui', [ui]), card(one, 'a4 plain')]
    const [b1, b2] = [card(two, 'b1 bug', [bug]), card(two, 'b2 plain')]
    const c1 = card(three, 'c1 ui', [ui])
    return { bug, ui, board, one, two, three, a1, a2, a3, a4, b1, b2, c1 }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
/**
 * A board of repeating cards: weekly, due in three days; every two weeks, due in five days at half past nine, with
 * a start date the day before. (Both are due after today wherever the browser thinks it is, so the next card is due
 * one step of the rule later.) Between and behind them a plain card each, and a list that completes its cards.
 */
function repeatFixture() {
  const store = newStore()
  const dates = { r1: { due: day(3) }, r2: { start: day(4), due: day(5) + 'T09:30' } }
  const ids = store.tx('fixture', (tx) => {
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    const board = tx.create('board', { name: 'Repeats' })
    const doing = tx.create('list', { board, name: 'Doing' })
    const done = tx.create('list', { board, name: 'Done', doneRule: true })
    const r1 = card(doing, 'Water the plants', { ...dates.r1, recur: WEEKLY })
    const p1 = card(doing, 'A plain card')
    const r2 = card(doing, 'Team meeting', { ...dates.r2, recur: FORTNIGHTLY })
    const p2 = card(doing, 'The last card')
    const x1 = card(done, 'Shipped', { done: true })
    return { board, doing, done, r1, p1, r2, p2, x1 }
  })
  return { ids, dates, text: fileWith(html, serializeData(store.data())) }
}
/** A board of covered cards: two whose cover fills the tile (a light colour and a dark one), one with a band, one plain. */
function coverFixture() {
  const store = newStore()
  const ids = store.tx('fixture', (tx) => {
    const board = tx.create('board', { name: 'Covers' })
    const list = tx.create('list', { board, name: 'Covered' })
    const card = (title, extra) => tx.create('card', { list, title, ...extra })
    const yellow = card('Filled with yellow', { cover: 'yellow full' })
    const blue = card('Filled with blue', { cover: 'blue full' })
    const band = card('A band of green', { cover: 'green' })
    const plain = card('No cover')
    return { board, list, yellow, blue, band, plain }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
/** A family of four: four emoji that three joiners hold together (eleven UTF-16 units, one character to a reader). */
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'
const LONG = 'Maximiliane Alexandra von Hohenstaufen-Oberlahnstein' // too long for a row of a picker of the bar
const WIDE = 'Waiting for an answer from the people who asked for this' // a label's name, as long for its row
const JOINED = 'Z'.repeat(36) + FAMILY.repeat(2) // its fortieth character lies inside the first family: a cut by the count goes through it
/**
 * A board for what the pickers of the bar show. Five members, made in an order that is not the order of their names:
 * one without a name, one whose name is too long for its row, one whose name a toast must cut at an emoji; each is
 * on a card of its own. Labels and a list with such names, and two cards of nobody.
 */
function namesFixture() {
  const store = newStore()
  const ids = store.tx('fixture', (tx) => {
    const zed = tx.create('member', { name: 'Zed', color: 'red' })
    const none = tx.create('member', { name: '', color: 'blue' })
    const long = tx.create('member', { name: LONG, color: 'purple' })
    const ann = tx.create('member', { name: 'ann lee', color: 'green' })
    const joined = tx.create('member', { name: JOINED, color: 'teal' })
    const ui = tx.create('label', { name: 'ui', color: 'blue' })
    const wide = tx.create('label', { name: WIDE, color: 'red' })
    const fam = tx.create('label', { name: JOINED, color: 'yellow' })
    const board = tx.create('board', { name: 'Names' })
    const people = tx.create('list', { board, name: 'People' })
    const far = tx.create('list', { board, name: JOINED })
    const card = (title, assignees = []) => tx.create('card', { list: people, title, assignees })
    const cards = { zed: card('Of Zed', [zed]), none: card('Of the one without a name', [none]), long: card('Of the long name', [long]), ann: card('Of ann', [ann]), joined: card('Of the family', [joined]) }
    const [free1, free2] = [card('Free one'), card('Free two')]
    return { zed, none, long, ann, joined, ui, wide, fam, board, people, far, cards, free1, free2 }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
/** Two lists of a thousand cards and an empty one. */
function bigFixture() {
  const store = newStore()
  const ids = store.tx('fixture', (tx) => {
    const board = tx.create('board', { name: 'Big' })
    const a = tx.create('list', { board, name: 'A' })
    const bb = tx.create('list', { board, name: 'B' })
    const c = tx.create('list', { board, name: 'C' })
    const cards = []
    for (let i = 0; i < 2000; i++) cards.push(tx.create('card', { list: i < 1000 ? a : bb, title: 'Card ' + (i + 1) }))
    return { board, a, b: bb, c, cards }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

const fix = fixture(false)
const ids = fix.ids
const TODO = [ids.t1, ids.t2, ids.t3, ids.t4, ids.t5, ids.t6]
const DOING = [ids.d1, ids.d2, ids.d3]
const IN_VIEW = [...TODO, ...DOING, ids.x1, ...ids.l] // board order; the card of the folded list is not in view
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fix.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
b.server.put('/m8-select.html', fix.text)
b.server.put('/m8-select-newer.html', fix.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', '))
const lane = lanesFixture()
const again = repeatFixture()
b.server.put('/m8-select-lanes.html', lane.text)
b.server.put('/m8-select-members.html', lane.text)
b.server.put('/m8-select-repeat.html', again.text)
const covered = coverFixture()
b.server.put('/m8-select-covers.html', covered.text)
const named = namesFixture()
b.server.put('/m8-select-names.html', named.text)
const wide = () => b.newContext({ viewport: { width: 1280, height: 800 } })
const sorted = (list) => (Array.isArray(list) ? list.slice().sort() : list)
/** The bar as it stands with `n` cards selected: Members… is offered when the members module is there. */
const barOf = (n, members, done = 'select-done') => [n === 1 ? '1 card selected' : n + ' cards selected', ['select-move', 'select-labels', ...(members ? ['select-members'] : []), 'select-due', done, 'select-archive', 'select-clear']]
const hasMembers = (page) => inPage(page, () => typeof window.__ctx.hooks.memberPicker === 'function')
/** A point of the bare canvas: under the list "Done", which is short. */
async function barePoint(page) {
  const r = await S(page, 'rect', 'list-column', ids.done)
  return { x: Math.round((r.left + r.right) / 2), y: r.bottom + 40 }
}

try {
  // ---- the pointer: Ctrl, Cmd and Shift with a click; a plain click; the bare canvas ----
  await scenario('pointer', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    const members = await hasMembers(p)
    t.eq(await S(p, 'api'), ['clear', 'has', 'ids', 'onChange', 'set', 'toggle'], 'the board context offers `selection` with ids, has, toggle, set, clear and onChange')
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'bar')], [[], [], null], 'at first nothing is selected: no tile is marked and there is no bar')
    const plain = await S(p, 'name', ids.t2)
    const plainFirst = await S(p, 'name', ids.t1)
    const plainThird = await S(p, 'name', ids.t3)
    await inPage(p, () => {
      window.__heard = []
      window.__off = window.__ctx.selection.onChange((list) => window.__heard.push(list))
    })

    await d.ctrl(ids.t2)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'count', 'card-dialog'), await log(p)], [[ids.t2], [ids.t2], 0, []], 'X10: Ctrl+click selects a card: its tile is marked, the card is not opened, nothing is written')
    t.eq([await S(p, 'name', ids.t2), await S(p, 'bar')], [plain + ', selected', barOf(1, members)], 'X10: the name of the tile says "selected" as well, and the bar comes up: "1 card selected" and its actions')
    await d.card(ids.d1).click({ modifiers: ['Meta'] })
    await d.ctrl(ids.t1)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'text', 'select-count')], [[ids.t1, ids.t2, ids.d1], [ids.t1, ids.t2, ids.d1], '3 cards selected'], 'X10: Cmd+click selects like Ctrl+click; ids() answers in board order, whatever the order of the clicks')
    await d.ctrl(ids.t2)
    t.eq([await S(p, 'ids'), await S(p, 'name', ids.t2), await S(p, 'has', ids.t2), await S(p, 'has', ids.t1)], [[ids.t1, ids.d1], plain, false, true], 'X10: Ctrl+click on a selected card takes it out again, and its tile has its plain name back')

    // Shift: from the card selected last to this one, in board order, across lists and backwards
    await d.T('select-clear').click()
    await d.ctrl(ids.t5)
    await d.shift(ids.d2)
    t.eq([await S(p, 'ids'), await S(p, 'count', 'card-dialog')], [[ids.t5, ids.t6, ids.d1, ids.d2], 0], 'X10: Shift+click selects from the card selected last to this one, across two lists, in board order')
    await d.shift(ids.t3)
    t.eq(await S(p, 'ids'), [ids.t3, ids.t4, ids.t5, ids.t6, ids.d1, ids.d2], 'X10: Shift+click on a card further up selects backwards from the one selected last; what was selected stays')
    await d.ctrl(ids.l[1])
    await d.shift(ids.l[3])
    t.eq(await S(p, 'ids'), [ids.t3, ids.t4, ids.t5, ids.t6, ids.d1, ids.d2, ids.l[1], ids.l[2], ids.l[3]], 'X10: and within one list')
    t.eq(await S(p, 'marked'), await S(p, 'ids'), 'the marked tiles are the selected cards')

    // a plain click is the canvas's
    await d.card(ids.t1).click()
    await see(p, 'count', ['card-dialog'], 1, 'X10: a plain click still opens the card')
    t.eq((await S(p, 'ids')).length, 9, 'X10: and leaves the selection alone')
    await d.press('Escape')
    await see(p, 'count', ['card-dialog'], 0, 'Escape closes the card first')
    t.eq((await S(p, 'ids')).length, 9, 'X10: and the cards are still selected')
    await d.card(ids.t3).locator(q('card-done')).click()
    t.eq([await log(p), (await S(p, 'ids')).length, await S(p, 'fields', [ids.t3], ['done'])], [['local:Mark card done'], 9, [[true]]], 'the tick of a selected tile is still the tick of that one card')
    await d.press('Control+z')
    await log(p)

    // the listeners
    t.eq(await inPage(p, () => [window.__heard.length, window.__heard[0], window.__heard[window.__heard.length - 1].length]), [10, [ids.t2], 9], 'onChange is told the ids after every change of the selection, and at no other time')
    await outside(p, (tx, id) => tx.update(id, { title: 'Shipped at last' }), ids.x1)
    await inPage(p, () => window.__off())
    await d.ctrl(ids.l[3])
    t.eq([await inPage(p, () => window.__heard.length), (await S(p, 'ids')).length], [10, 8], 'a change elsewhere on the board is not told; what onChange gave back ends the listening')
    await log(p)

    // the bare canvas, and Escape
    const bare = await barePoint(p)
    await p.keyboard.down('Control')
    await p.mouse.click(bare.x, bare.y)
    await p.keyboard.up('Control')
    t.eq((await S(p, 'ids')).length, 8, 'a Ctrl+click that misses its card does not cost the selection')
    await d.list(ids.todo).locator(q('list-menu')).click()
    await see(p, 'count', ['list-menu-pop'], 1, 'a menu is open')
    await p.mouse.click(bare.x, bare.y)
    t.eq([await S(p, 'count', 'list-menu-pop'), (await S(p, 'ids')).length], [0, 8], 'the click that closes a menu closes the menu and nothing else')
    await p.mouse.click(bare.x, bare.y)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'bar'), await S(p, 'name', ids.t3)], [[], [], null, plainThird], 'X10: a click on the bare canvas clears the selection: no mark, no bar, the plain names')
    await d.ctrl(ids.t4)
    await d.ctrl(ids.d3)
    await d.press('Escape')
    t.eq([await S(p, 'ids'), await S(p, 'bar')], [[], null], 'X10: Escape clears the selection')

    // what ctx.selection takes from another module
    await inPage(p, (list) => window.__ctx.selection.set(list), [ids.d2, 'nothing', ids.hidden, ids.b1, ids.f1, ids.t6, ids.d2])
    t.eq(await S(p, 'ids'), [ids.t6, ids.d2], 'set() selects the cards that are on the open board and in view: not an archived card, one of another board, one of a folded list, or no card at all')
    await inPage(p, (list) => list.forEach((id) => window.__ctx.selection.toggle(id)), ['nothing', ids.hidden, ids.b1, ids.t6, ids.t1])
    t.eq([await S(p, 'ids'), await S(p, 'marked')], [[ids.t1, ids.d2], [ids.t1, ids.d2]], 'toggle() the same; the tiles follow')

    // a tile that is drawn again keeps its mark
    await outside(p, (tx, id) => tx.update(id, { title: 'Renamed elsewhere' }), ids.d2)
    await see(p, 'name', [ids.d2], 'Renamed elsewhere, selected', 'X10: a selected tile that is drawn again (its card was renamed elsewhere) keeps the mark and says "selected"')
    await inPage(p, () => window.__ctx.schedule())
    await until(p, () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))
    t.eq([await S(p, 'marked'), await S(p, 'name', ids.t1)], [[ids.t1, ids.d2], plainFirst + ', selected'], 'and after a repaint of the whole board the marks are as they were, and "selected" is said once')
    await inPage(p, () => window.__ctx.selection.clear())
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'bar')], [[], [], null], 'clear() selects nothing')
  })

  // ---- the keyboard alone ----
  await scenario('keyboard', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    await d.press('ArrowDown')
    t.eq(await S(p, 'focus'), 'card-tile:' + ids.t1, 'an arrow key puts the keyboard on the first card')
    await d.press('x')
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'focus')], [[ids.t1], [ids.t1], 'card-tile:' + ids.t1], 'X10: the key x selects the card the keyboard is on')
    await d.press('ArrowDown', 'ArrowDown', 'Shift+x')
    t.eq([await S(p, 'ids'), await S(p, 'text', 'select-count')], [[ids.t1, ids.t2, ids.t3], '3 cards selected'], 'X10: Shift+x selects from the card selected last to this one')
    await d.press('x')
    t.eq([await S(p, 'ids'), await S(p, 'name', ids.t3)], [[ids.t1, ids.t2], 'Third card' + (await S(p, 'name', ids.t3)).slice('Third card'.length)], 'X10: x on a selected card takes it out')
    t.ok(!(await S(p, 'name', ids.t3)).endsWith(', selected'), 'and its tile does not say "selected" any more', await S(p, 'name', ids.t3))
    await d.press('ArrowRight', 'End', 'Shift+x')
    t.eq([await S(p, 'focus'), await S(p, 'ids')], ['card-tile:' + ids.d3, [ids.t1, ids.t2, ids.d3]], 'Shift+x after the card selected last was taken out selects the card alone, and keeps the rest')
    await d.press('Control+a')
    t.eq(await S(p, 'ids'), [ids.t1, ids.t2, ...DOING], 'X10: Ctrl+A selects the cards of the list the keyboard is in')
    await d.press('Control+a')
    t.eq([await S(p, 'ids'), await S(p, 'text', 'select-count'), await S(p, 'focus')], [IN_VIEW, '40 cards selected', 'card-tile:' + ids.d3], 'X10: a second Ctrl+A selects the cards of the board (a folded list has none in view); the keyboard stays on its card')
    t.eq([(await S(p, 'marked')).length, await log(p)], [40, []], 'all of them are marked, and nothing was written')

    // Escape: what is on top first, then the selection, then the card
    await d.press('e')
    await see(p, 'count', ['card-menu-pop'], 1, 'the card menu opens with its key')
    t.eq([await S(p, 'text', 'card-menu-select'), await S(p, 'text', 'card-menu-selected')], ['Deselect', '40 cards selected…'], 'X10: on a selected card the menu has "Deselect", and the way to the bar: "40 cards selected…"')
    await d.press('Escape')
    t.eq([await S(p, 'count', 'card-menu-pop'), (await S(p, 'ids')).length, await S(p, 'focus')], [0, 40, 'card-tile:' + ids.d3], 'Escape closes the menu first')
    await d.press('Escape')
    t.eq([await S(p, 'ids'), await S(p, 'focus')], [[], 'card-tile:' + ids.d3], 'X10: then Escape clears the selection, and the keyboard is still on the card')
    await d.press('Escape')
    t.eq(await S(p, 'focus'), 'body', 'and a third Escape lets go of the card')

    // from a card to the bar and through its actions, never touching the pointer
    await d.press('ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Home', 'x', 'ArrowDown', 'x', 'ArrowRight', 'Home', 'ArrowDown', 'x')
    t.eq([await S(p, 'ids'), await S(p, 'focus')], [[ids.t1, ids.t2, ids.d2], 'card-tile:' + ids.d2], 'three cards selected with the keys')
    const members = await hasMembers(p)
    await d.press('a')
    t.eq(await S(p, 'focus'), 'select-move', 'X10: the key a puts the keyboard on the first action of the bar')
    await d.press('Tab', 'a')
    t.eq([await S(p, 'focus'), (await S(p, 'ids')).length, await S(p, 'toasts')], ['card-tile:' + ids.d2, 3, []], 'X10: pressed again in the bar (on "Labels…" here), it puts the keyboard back on the card it came from')
    await d.press('e')
    t.ok(await d.walk('ArrowDown', 'card-menu-selected'), 'the arrow keys reach "3 cards selected…" in the card menu')
    await d.press('Enter')
    t.eq([await S(p, 'focus'), await S(p, 'count', 'card-menu-pop')], ['select-move', 0], 'X10: Enter on it puts the keyboard on the first action of the bar')
    await d.press('Tab')
    t.eq(await S(p, 'focus'), 'select-labels', 'Tab goes on to "Labels…"')
    await d.press('Enter')
    await see(p, 'count', ['select-labels-pop'], 1, 'Enter opens its picker')
    t.eq([await S(p, 'states', 'select-label'), (await S(p, 'focus')).split(':')[0]], [{ [ids.bug]: 'mixed+sign', [ids.ui]: 'mixed+sign', [ids.plain]: 'false' }, 'select-label'], 'X10: a label some of the cards have shows a dash, one none has shows an empty box; the keyboard is on a row')
    t.ok(await d.walk('ArrowDown', 'select-label:' + ids.ui, 4), 'the arrow keys walk the rows')
    await step(p, 'X10: Enter on the row of a label adds it to all the cards in one transaction', () => d.press('Enter'), ['local:Label 2 cards'])
    await shows(p, 'select-label', ids.ui, 'true+sign', 'X10: the row shows a tick now')
    t.eq([(await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['labels'])).map((f) => f[0].includes(ids.ui)), await S(p, 'focus'), await S(p, 'toasts'), await S(p, 'count', 'select-labels-pop')], [[true, true, true], 'select-label:' + ids.ui, [['info', 'Label “ui” added to 2 cards', 'Undo']], 1], 'the three cards have the label, the picker is still open with the keyboard on the row, and a toast says what was done')
    await d.press('Escape')
    t.eq([await S(p, 'count', 'select-labels-pop'), await S(p, 'focus'), (await S(p, 'ids')).length], [0, 'select-labels', 3], 'Escape closes the picker: the keyboard is back on "Labels…" and the cards are still selected')
    await step(p, 'X10: Ctrl+Z takes the label off all of them again: one step', () => d.press('Control+z'), ['undo:Label 2 cards'])
    t.eq((await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['labels'])).map((f) => f[0].includes(ids.ui)), [false, true, false], 'as it was before')

    // Move… with the keys: the list, the position, Enter on "Move"
    await d.press('Shift+Tab', 'Enter')
    await see(p, 'count', ['select-move-pop'], 1, 'Enter on "Move…" opens its picker')
    t.eq([await S(p, 'focus'), await S(p, 'text', 'select-move-title'), await S(p, 'value', 'select-move-board'), await S(p, 'value', 'select-move-list'), await S(p, 'value', 'select-move-position')], ['select-move-list', 'Move 3 cards', ids.alpha, ids.todo, 'bottom'], 'the keyboard is on the list: this board, the list of the first card, the bottom')
    await d.press('ArrowDown', 'ArrowDown')
    t.eq(await S(p, 'value', 'select-move-list'), ids.done, 'the arrow keys pick another list')
    await d.press('Tab', 'ArrowUp')
    t.eq([await S(p, 'focus'), await S(p, 'value', 'select-move-position')], ['select-move-position', 'top'], 'Tab goes to the position, an arrow key picks "Top"')
    await d.press('Tab')
    t.eq(await S(p, 'focus'), 'select-move-go', 'Tab goes to "Move"')
    await step(p, 'X10: Enter moves the three cards in one transaction', () => d.press('Enter'), ['local:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.done), await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['done']), await S(p, 'ids'), await S(p, 'focus'), await S(p, 'toasts')], [[ids.t1, ids.t2, ids.d2, ids.x1], [[true], [true], [true]], [ids.t1, ids.t2, ids.d2], 'select-move', [['info', 'Moved 3 cards to “Done”', 'Undo']]], 'X10: they lie at the top of "Done" in board order, done by the rule of that list in the same transaction, still selected; the keyboard is on "Move…" and a toast says it')
    await step(p, 'X10: one Undo takes the move and the done marks back', () => d.press('Control+z'), ['undo:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['done']), await S(p, 'ids')], [TODO, DOING, [[false], [false], [false]], [ids.t1, ids.t2, ids.d2]], 'every card is where it was, not done, and still selected')

    // Due date…
    t.ok(await d.walk('Tab', 'select-due', 6), 'Tab reaches "Due date…"')
    await d.press('Enter')
    await see(p, 'count', ['select-due-pop'], 1, 'Enter opens its picker')
    t.eq([await S(p, 'focus'), await S(p, 'text', 'select-due-title'), await S(p, 'value', 'select-due-date'), await S(p, 'count', 'select-due-remove')], ['select-due-date', 'Due date of 3 cards', '', 1], 'the keyboard is on the date; the cards have different dates, so the field is empty; "Remove due date" is offered since one has a date')
    await d.T('select-due-date').fill(day(10))
    await step(p, 'X10: Enter in the date field sets the due date of all three in one transaction', () => d.press('Enter'), ['local:Set due date of 3 cards'])
    t.eq([await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['due']), await S(p, 'focus'), await S(p, 'toasts'), await S(p, 'count', 'select-due-pop')], [[[day(10)], [day(10)], [day(10)]], 'select-due', [['info', 'Due date set for 3 cards', 'Undo']], 0], 'X10: each has the date; the picker is closed, the keyboard on "Due date…"')
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Set due date of 3 cards'])

    // Mark done, Archive
    await d.press('Tab')
    t.eq([await S(p, 'focus'), await S(p, 'word', 'select-done')], ['select-done', 'Mark done'], 'Tab goes to "Mark done"')
    await step(p, 'X10: Enter marks the three done in one transaction', () => d.press('Enter'), ['local:Mark 3 cards done'])
    await see(p, 'word', ['select-done'], 'Mark not done', 'the button now offers "Mark not done"')
    t.eq([await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['done']), await S(p, 'focus'), await S(p, 'toasts')], [[[true], [true], [true]], 'select-done', [['info', '3 cards marked done', 'Undo']]], 'all are done, the keyboard is still on the button, and a toast says it')
    await step(p, 'Enter again marks them not done', () => d.press('Enter'), ['local:Mark 3 cards not done'])
    t.eq([await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['done', 'doneAt']), await S(p, 'toasts')], [[[false, null], [false, null], [false, null]], [['info', '3 cards marked not done', 'Undo']]], 'none is done')
    await d.press('Tab')
    t.eq(await S(p, 'focus'), 'select-archive', 'Tab goes to "Archive"')
    await step(p, 'X10: Enter archives the three in one transaction', () => d.press('Enter'), ['local:Archive 3 cards'])
    t.eq([await S(p, 'fields', [ids.t1, ids.t2, ids.d2], ['archived']), await S(p, 'ids'), await S(p, 'bar'), await S(p, 'toasts')], [[[true], [true], [true]], [], null, [['info', '3 cards archived', 'Undo']]], 'X10: they are archived, nothing is selected any more, the bar is gone and a toast offers Undo')
    await until(p, () => (document.activeElement.getAttribute('data-test') || '') === 'card-tile')
    t.eq((await S(p, 'focus')).split(':')[0], 'card-tile', 'the keyboard went from the bar to a card that is still there, not to the page')
    await step(p, 'X10: one Undo brings the three back', () => d.press('Control+z'), ['undo:Archive 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'ids')], [TODO, []], 'they are on the board again, and not selected')

    // Clear, from the bar
    // (a key pressed before the canvas has drawn what Undo brought back waits for that repaint, and a key pressed
    // behind one that opens a menu is dropped with it, `drain()` of src/app/board/keys.js: so the menu is asked for
    // when the card is selected, and walked when it is open)
    await d.press('Home', 'x')
    await until(p, () => window.__s.ids().length === 1)
    await d.press('e')
    await until(p, () => window.__s.count('card-menu-pop') === 1)
    await d.walk('ArrowDown', 'card-menu-selected')
    await d.press('Enter')
    t.ok(await d.walk('Tab', 'select-clear', 8), 'Tab reaches "Clear"')
    await d.press('Enter')
    t.eq([await S(p, 'ids'), await S(p, 'bar'), (await S(p, 'focus')).split(':')[0]], [[], null, 'card-tile'], 'X10: Enter on "Clear" clears the selection, and the keyboard is back on the card it came from')

    // a with the keyboard on no card: the bar, and back to the first selected card
    await d.press('x')
    const one = (await S(p, 'ids'))[0]
    await d.press('?')
    await see(p, 'count', ['shortcuts'], 1, 'the sheet of shortcuts opens')
    t.eq((await S(p, 'sheet')).find((g) => g[0] === 'select'), ['select', 'Selecting cards', [['select', ['X']], ['select-to', ['Shift+X']], ['select-all', ['Ctrl+A']], ['select-bar', ['A']]]], 'X10: the sheet of shortcuts lists the four keys under "Selecting cards"')
    await d.press('Escape')
    t.eq([await S(p, 'count', 'shortcuts'), await S(p, 'ids'), await S(p, 'focus')], [0, [one], 'card-tile:' + one], 'Escape closes the sheet; the card is still selected and has the keyboard')
    await inPage(p, () => document.activeElement.blur())
    t.eq([await S(p, 'focus'), (await S(p, 'ids')).length], ['body', 1], 'one card is selected and the keyboard is on nothing')
    await d.press('a')
    t.eq(await S(p, 'focus'), 'select-move', 'X10: the key a reaches the bar with the keyboard on no card')
    await d.press('a')
    t.eq(await S(p, 'focus'), 'card-tile:' + one, 'X10: and from there it goes back to the first selected card')
    await d.press('Escape')
    t.eq([await S(p, 'ids'), await S(p, 'focus')], [[], 'card-tile:' + one], 'Escape clears the selection')

    // with nothing selected the sheet lists the same four, and the key a says why it goes nowhere
    await d.press('?')
    await see(p, 'count', ['shortcuts'], 1, 'the sheet of shortcuts opens')
    t.eq((await S(p, 'sheet')).find((g) => g[0] === 'select'), ['select', 'Selecting cards', [['select', ['X']], ['select-to', ['Shift+X']], ['select-all', ['Ctrl+A']], ['select-bar', ['A']]]], 'X10: with nothing selected it lists the same four keys')
    await d.press('Escape')
    const before = await S(p, 'toasts')
    await d.press('a')
    await see(p, 'toasts', [], [...before, ['note', 'No card is selected: X selects the card the keyboard is on', null]], 'X10: with nothing selected the key a says so in a note')
    t.eq([await S(p, 'focus'), await S(p, 'bar'), await log(p)], ['card-tile:' + one, null, []], 'the keyboard stays on its card, there is no bar, and nothing was written')
  })

  // ---- the bar with the pointer: every action is one transaction and one Undo ----
  await scenario('bar', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    const three = [ids.t1, ids.t2, ids.d3] // (the third has a start date and a repeat rule)
    for (const id of three) await d.ctrl(id)

    // Labels…
    await d.T('select-labels').click()
    await see(p, 'states', ['select-label'], { [ids.bug]: 'mixed+sign', [ids.ui]: 'mixed+sign', [ids.plain]: 'false' }, 'X10: "Labels…" lists every label: a dash where only some of the cards have it, an empty box where none has')
    await step(p, 'X10: a click on a label that none has adds it to all three in one transaction', () => d.row('select-label', ids.plain).click(), ['local:Label 3 cards'])
    await shows(p, 'select-label', ids.plain, 'true+sign', 'X10: its row shows a tick')
    t.eq([(await S(p, 'fields', three, ['labels'])).map((f) => f[0].includes(ids.plain)), await S(p, 'toasts'), await S(p, 'count', 'select-labels-pop')], [[true, true, true], [['info', 'A green label added to 3 cards', 'Undo']], 1], 'all have it, a toast says so (a label without a name by its colour), and the picker stays open')
    await step(p, 'a click on a label that some have adds it to the rest', () => d.row('select-label', ids.bug).click(), ['local:Add label'])
    await shows(p, 'select-label', ids.bug, 'true+sign', 'the dash becomes a tick')
    t.eq([(await S(p, 'fields', three, ['labels'])).map((f) => f[0].includes(ids.bug)), await S(p, 'toasts')], [[true, true, true], [['info', 'Label “bug” added to 1 card', 'Undo']]], 'the one card that lacked it has it now')
    await step(p, 'X10: a click on a label that all have takes it from all in one transaction', () => d.row('select-label', ids.bug).click(), ['local:Unlabel 3 cards'])
    await shows(p, 'select-label', ids.bug, 'false', 'the box is empty')
    t.eq([(await S(p, 'fields', three, ['labels'])).map((f) => f[0].includes(ids.bug)), await S(p, 'toasts')], [[false, false, false], [['info', 'Label “bug” removed from 3 cards', 'Undo']]], 'none has it; the toast says so')
    await step(p, 'X10: Ctrl+Z gives it back to all three: one step', () => d.press('Control+z'), ['undo:Unlabel 3 cards'])
    await shows(p, 'select-label', ids.bug, 'true+sign', 'the picker shows it')
    t.eq([(await S(p, 'fields', three, ['labels'])).map((f) => f[0].includes(ids.bug)), (await S(p, 'ids')).length, await S(p, 'count', 'select-labels-pop')], [[true, true, true], 3, 1], 'all three have it again, the cards are still selected and the picker is still open')
    await d.press('Escape')

    // Members…: offered when the members module is there (its hook is how the bar knows). It is built in.
    t.ok(await hasMembers(p), 'the members module is built in: its hook memberPicker is there')
    await inPage(p, () => {
      const hooks = window.__ctx.hooks
      window.__real = hooks.memberPicker
      delete hooks.memberPicker
      window.__ctx.schedule()
    })
    await see(p, 'bar', [], barOf(3, false), 'X10: without the hook of the members module the bar has no "Members…"')
    await inPage(p, () => {
      window.__ctx.hooks.memberPicker = window.__real
      window.__ctx.schedule()
    })
    await see(p, 'bar', [], barOf(3, true), 'X10: with it "Members…" is offered')
    await d.T('select-members').click()
    await see(p, 'states', ['select-member'], { [ids.ann]: 'mixed+sign', [ids.bo]: 'false' }, 'X10: "Members…" lists the members: a dash for one whom some of the cards have')
    await step(p, 'X10: a click assigns all the cards to the member in one transaction', () => d.row('select-member', ids.ann).click(), ['local:Assign 2 cards'])
    await shows(p, 'select-member', ids.ann, 'true+sign', 'the dash becomes a tick')
    t.eq([await S(p, 'fields', three, ['assignees']), await S(p, 'toasts')], [[[[ids.ann]], [[ids.ann]], [[ids.ann]]], [['info', '2 cards assigned to “Ann Lee”', 'Undo']]], 'each card has the member in `assignees`; a toast says so')
    await step(p, 'X10: a click on a member whom all have takes the member from all', () => d.row('select-member', ids.ann).click(), ['local:Unassign 3 cards'])
    t.eq([await S(p, 'fields', three, ['assignees']), await S(p, 'toasts')], [[[[]], [[]], [[]]], [['info', '“Ann Lee” removed from 3 cards', 'Undo']]], 'nobody is assigned')
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Unassign 3 cards'])
    await d.press('Escape')
    t.eq([await S(p, 'count', 'select-members-pop'), await S(p, 'focus')], [0, 'select-members'], 'Escape closes the picker and the keyboard is on "Members…"')

    // Due date…
    await d.T('select-due').click()
    await d.T('select-due-date').fill(day(10))
    await d.T('select-due-time').fill('14:30')
    await step(p, 'X10: "Set" gives all three the day and the time in one transaction', () => d.T('select-due-save').click(), ['local:Set due date of 3 cards'])
    t.eq([await S(p, 'fields', three, ['due']), await S(p, 'fields', [ids.d3], ['start', 'recur']), await S(p, 'toasts')], [[[day(10) + 'T14:30'], [day(10) + 'T14:30'], [day(10) + 'T14:30']], [[day(1), RECUR]], [['info', 'Due date set for 3 cards', 'Undo']]], 'X10: the start date and the repeat rule of a card stay')
    await d.T('select-due').click()
    t.eq([await S(p, 'value', 'select-due-date'), await S(p, 'value', 'select-due-time')], [day(10), '14:30'], 'opened again, the picker shows the date they share')
    await step(p, 'the same date again writes nothing', () => d.T('select-due-save').click(), [])
    t.eq(await S(p, 'toasts'), [['note', 'Those cards have this due date already', null]], 'and a note says why')
    await d.T('select-due').click()
    await step(p, 'X10: "Remove due date" takes the date from all three in one transaction', () => d.T('select-due-remove').click(), ['local:Remove due date of 3 cards'])
    t.eq([await S(p, 'fields', three, ['due']), await S(p, 'fields', [ids.d3], ['start', 'recur']), await S(p, 'toasts')], [[[null], [null], [null]], [[day(1), null]], [['info', 'Due date removed from 3 cards. 1 of them no longer repeats.', 'Undo']]], 'X10: no card has a due date, and the repeat rule of the card that had one went with its date, as the dates module has it; the toast says so; the start date is still there')
    await d.T('select-due').click()
    t.eq(await S(p, 'count', 'select-due-remove'), 0, 'with no date among the cards "Remove due date" is not offered')
    await step(p, '"Set" without a date writes nothing', () => d.T('select-due-save').click(), [])
    t.eq([await S(p, 'text', 'select-due-note'), await S(p, 'count', 'select-due-pop'), await S(p, 'focus')], ['Pick a date first.', 1, 'select-due-date'], 'the picker says what is missing, stays, and the keyboard is on the date')
    await d.press('Escape')

    // Move…
    await d.T('select-move').click()
    t.eq([await S(p, 'options', 'select-move-board'), await S(p, 'options', 'select-move-list'), await S(p, 'options', 'select-move-position')], [['Alpha', 'Beta'], ['Todo', 'Doing', 'Done', 'Long', 'Folded'], ['Top', 'Bottom']], 'X10: "Move…" offers the boards, the lists of the board, and top or bottom')
    await d.T('select-move-list').selectOption(ids.doing)
    await d.T('select-move-position').selectOption('top')
    await step(p, 'X10: "Move" moves the three cards in one transaction', () => d.T('select-move-go').click(), ['local:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.doing), await S(p, 'cards', ids.todo), await S(p, 'ids'), await S(p, 'marked'), await S(p, 'toasts')], [[ids.t1, ids.t2, ids.d3, ids.d1, ids.d2], [ids.t3, ids.t4, ids.t5, ids.t6], three, three, [['info', 'Moved 3 cards to “Doing”', 'Undo']]], 'X10: they lie at the top of "Doing" together, in board order, still selected and marked')
    await step(p, 'X10: Undo in the toast takes the whole move back', () => d.toast('Moved 3 cards').locator(q('toast-action')).click(), ['undo:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), await S(p, 'ids')], [TODO, DOING, three], 'every card is where it was')
    await d.T('select-move').click()
    await d.T('select-move-board').selectOption(ids.beta)
    t.eq([await S(p, 'options', 'select-move-list'), await S(p, 'value', 'select-move-list')], [['Inbox', 'Later'], ids.inbox], 'another board: its lists')
    await step(p, 'X10: to a list of another board: one transaction', () => d.T('select-move-go').click(), ['local:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.inbox), await S(p, 'ids'), await S(p, 'bar'), await S(p, 'toasts')], [[ids.b1, ...three], [], null, [['info', 'Moved 3 cards to “Inbox” on “Beta”', 'Undo']]], 'X10: the cards are at the bottom of that list; they left the board, so nothing is selected and the bar is gone')
    await until(p, () => document.activeElement !== document.body)
    t.ok((await S(p, 'focus')) !== 'body', 'the keyboard is not left on the page', await S(p, 'focus'))
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), await S(p, 'ids')], [TODO, DOING, []], 'the cards are back on the board, not selected')

    // where they are already: nothing to do
    await d.ctrl(ids.t1)
    await d.ctrl(ids.t2)
    await d.T('select-move').click()
    await d.T('select-move-position').selectOption('top')
    await step(p, 'a move to where the cards lie writes nothing', () => d.T('select-move-go').click(), [])
    t.eq(await S(p, 'toasts'), [['note', 'Those cards are there already, in that order', null]], 'and a note says so')

    // Mark done: the cards that are not; when all are, not done
    await d.ctrl(ids.t5)
    t.eq(await S(p, 'word', 'select-done'), 'Mark done', 'one of three is done: the bar offers "Mark done"')
    await step(p, 'X10: "Mark done" marks the two that are not, in one transaction', () => d.T('select-done').click(), ['local:Mark 2 cards done'])
    await see(p, 'word', ['select-done'], 'Mark not done', 'X10: with all of them done the bar offers "Mark not done"')
    t.eq([await S(p, 'fields', [ids.t1, ids.t2, ids.t5], ['done']), await S(p, 'toasts')], [[[true], [true], [true]], [['info', '2 cards marked done', 'Undo']]], 'all three are done; a toast says how many were marked')
    await step(p, 'X10: "Mark not done" for all three', () => d.T('select-done').click(), ['local:Mark 3 cards not done'])
    await step(p, 'and Undo', () => d.press('Control+z'), ['undo:Mark 3 cards not done'])

    // Archive, then Clear
    await step(p, 'X10: "Archive" archives the selected cards in one transaction', () => d.T('select-archive').click(), ['local:Archive 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'ids'), await S(p, 'bar'), await S(p, 'toasts')], [[ids.t3, ids.t4, ids.t6], [], null, [['info', '3 cards archived', 'Undo']]], 'X10: they are off the board, nothing is selected, the bar is gone')
    await step(p, 'X10: Undo in the toast brings them back', () => d.toast('3 cards archived').locator(q('toast-action')).click(), ['undo:Archive 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'ids')], [TODO, []], 'on the board again, not selected')
    await d.ctrl(ids.t4)
    await d.ctrl(ids.t6)
    await d.T('select-clear').click()
    t.eq([await S(p, 'ids'), await S(p, 'bar'), await S(p, 'marked'), await log(p)], [[], null, [], []], 'X10: "Clear" clears the selection and writes nothing')
    await until(p, () => document.activeElement !== document.body)
    t.eq((await S(p, 'focus')).split(':')[0], 'card-tile', 'the keyboard goes from "Clear" to a card that was selected, not to the page')
  })

  // ---- staying true: what leaves the board, the view or the store leaves the selection ----
  await scenario('outside', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    for (const id of [ids.t1, ids.t2, ids.t3, ids.d1]) await d.ctrl(id)
    await d.T('select-labels').click()
    await see(p, 'count', ['select-labels-pop'], 1, 'four cards are selected and "Labels…" is open')

    await outside(p, (tx, id) => tx.update(id, { name: 'defect' }), ids.bug)
    await until(p, () => Array.from(document.querySelectorAll('[data-test="select-label"]')).some((el) => el.textContent === 'defect'))
    t.eq(sorted(await S(p, 'rowTexts', 'select-label')), ['', 'defect', 'ui'], 'a label renamed elsewhere is renamed in the open picker')
    await outside(p, (tx, id) => tx.remove(id), ids.ui)
    await see(p, 'states', ['select-label'], { [ids.bug]: 'mixed+sign', [ids.plain]: 'false' }, 'a label deleted elsewhere leaves the open picker')
    const made = await outside(p, (tx) => tx.create('label', { name: 'fresh', color: 'purple' }))
    await see(p, 'states', ['select-label'], { [ids.bug]: 'mixed+sign', [ids.plain]: 'false', [made]: 'false' }, 'one made elsewhere joins it')
    await outside(p, (tx, a) => a.cards.forEach((id) => tx.update(id, { labels: [a.bug] })), { cards: [ids.t3, ids.d1], bug: ids.bug })
    await see(p, 'states', ['select-label'], { [ids.bug]: 'true+sign', [ids.plain]: 'false', [made]: 'false' }, 'cards labelled elsewhere: the dash becomes a tick')

    await outside(p, (tx, id) => tx.update(id, { archived: true }), ids.t1)
    await see(p, 'ids', [], [ids.t2, ids.t3, ids.d1], 'X10: a selected card that is archived elsewhere drops out of the selection')
    t.eq([await S(p, 'text', 'select-count'), await S(p, 'count', 'select-labels-pop')], ['3 cards selected', 1], 'the bar counts three; the picker is still open')
    await outside(p, (tx, id) => tx.remove(id), ids.t2)
    await see(p, 'ids', [], [ids.t3, ids.d1], 'X10: one that is deleted elsewhere drops out')
    await outside(p, (tx, a) => tx.move(a.card, { parent: a.list }), { card: ids.t3, list: ids.inbox })
    await see(p, 'ids', [], [ids.d1], 'X10: one that is moved to another board elsewhere drops out')
    t.eq([await S(p, 'text', 'select-count'), await S(p, 'marked')], ['1 card selected', [ids.d1]], 'one card is left, and marked')
    await d.row('select-label', made).focus()
    await outside(p, (tx, id) => tx.remove(id), ids.d1)
    await see(p, 'ids', [], [], 'the last one deleted elsewhere: nothing is selected')
    await see(p, 'bar', [], null, 'the bar is gone')
    await until(p, () => document.activeElement !== document.body && !document.querySelector('[data-test="select-labels-pop"]'))
    t.eq([await S(p, 'count', 'select-labels-pop'), (await S(p, 'focus')) !== 'body'], [0, true], 'its picker is closed, and the keyboard that was in it is not left on the page')

    // the move picker follows the store too
    await d.ctrl(ids.t4)
    await d.ctrl(ids.d2)
    await d.T('select-move').click()
    await d.T('select-move-list').selectOption(ids.done)
    await outside(p, (tx, id) => tx.update(id, { name: 'Finished' }), ids.done)
    await until(p, () => Array.from(document.querySelector('[data-test="select-move-list"]').options).some((o) => o.textContent === 'Finished'))
    t.eq([await S(p, 'options', 'select-move-list'), await S(p, 'value', 'select-move-list')], [['Todo', 'Doing', 'Finished', 'Long', 'Folded'], ids.done], 'a list renamed elsewhere is renamed in the open move picker, and stays chosen')
    await outside(p, (tx, id) => tx.remove(id), ids.done)
    await until(p, () => document.querySelector('[data-test="select-move-list"]').options.length === 4)
    t.eq([await S(p, 'options', 'select-move-list'), await S(p, 'value', 'select-move-list')], [['Todo', 'Doing', 'Long', 'Folded'], ids.todo], 'the chosen list deleted elsewhere: the picker falls back to the list of the first card')
    await d.press('Escape')
    await log(p)

    // the filter
    await d.ctrl(ids.l[0])
    await d.ctrl(ids.l[1])
    t.eq(await S(p, 'ids'), [ids.t4, ids.d2, ids.l[0], ids.l[1]], 'four cards selected')
    await d.T('filter-text').click()
    await p.keyboard.type('Long 2')
    await see(p, 'ids', [], [ids.l[1]], 'X10: a card that the filter hides leaves the selection')
    t.eq([await S(p, 'text', 'select-count'), await S(p, 'marked')], ['1 card selected', [ids.l[1]]], 'the bar counts the one that is in view (it does not speak of hidden ones)')
    await d.press('Escape')
    await until(p, () => document.querySelector('[data-test="filter-text"]').value === '')
    t.eq([await S(p, 'value', 'filter-text'), await S(p, 'ids')], ['', [ids.l[1]]], 'Escape in the filter field takes the text off, as it does without a selection, and the selection stays; the cards that were hidden do not come back into it')
    await d.press('Escape')
    // (the field is left once the canvas has painted what the first Escape did: `leave()` of src/app/board/filter.js)
    await until(p, () => document.activeElement !== document.querySelector('[data-test="filter-text"]'))
    t.eq([await S(p, 'ids'), (await S(p, 'focus')) !== 'filter-text'], [[ids.l[1]], true], 'a second Escape leaves the field, and the selection stays')

    // a new card typed while cards are selected; Escape in its field
    await d.list(ids.doing).locator(q('composer-open')).click()
    await p.keyboard.type('Typed')
    await d.press('Escape')
    t.eq([await S(p, 'ids'), await S(p, 'count', 'composer-input')], [[ids.l[1]], 0], 'Escape in the field of a new card closes that field and leaves the selection')

    // a list that is folded
    await d.ctrl(ids.d2)
    t.eq(await S(p, 'ids'), [ids.d2, ids.l[1]], 'two cards selected, one of them in the list "Long"')
    await d.list(ids.long).locator(q('list-collapse')).click()
    await see(p, 'ids', [], [ids.d2], 'X10: the cards of a list that is folded away leave the selection')
    await log(p)

    // another board
    await d.T('board-picker').click()
    await p.locator(q('board-option') + '[data-id="' + ids.beta + '"]').click()
    await see(p, 'ids', [], [], 'X10: switching boards clears the selection')
    t.eq([await S(p, 'bar'), await S(p, 'marked')], [null, []], 'no bar, no mark')
    await d.T('board-picker').click()
    await p.locator(q('board-option') + '[data-id="' + ids.alpha + '"]').click()
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.d2)
    t.eq([await S(p, 'ids'), await S(p, 'marked')], [[], []], 'and back on the first board nothing is selected')
  })

  // ---- a read-only workspace offers no selecting ----
  await scenario('read-only', async () => {
    const p = await open(await wide(), '/m8-select-newer.html')
    const d = drive(p)
    t.ok(await inPage(p, () => window.__ctx.frozen()), 'the workspace is read-only (written by a newer version)')
    for (const [id, key] of [[ids.d1, 'Control'], [ids.d3, 'Shift']]) {
      await d.card(id).click({ modifiers: [key] })
      await see(p, 'count', ['card-dialog'], 1, 'a click with ' + key + ' is a click like any other here: it opens the card')
      await d.press('Escape')
      await see(p, 'count', ['card-dialog'], 0, 'Escape closes it')
    }
    await d.press('ArrowDown', 'x', 'ArrowDown', 'Shift+x', 'Control+a', 'a')
    await inPage(p, (list) => {
      window.__ctx.selection.toggle(list[0])
      window.__ctx.selection.set(list)
    }, [ids.t1, ids.t2])
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'bar'), await S(p, 'has', ids.t1), await S(p, 'toasts'), await log(p)], [[], [], null, false, [], []], 'X10: a read-only workspace offers no selecting: not with Ctrl or Shift and a click, not with the keys, not through ctx.selection; no bar, no note of the key a, nothing written')
    await d.press('?')
    await see(p, 'count', ['shortcuts'], 1, 'the sheet of shortcuts opens')
    t.eq((await S(p, 'sheet')).map((g) => g[0]).includes('select'), false, 'X10: and lists no key for selecting')
    await d.press('Escape')
    await d.card(ids.t1).hover()
    const pen = d.card(ids.t1).locator(q('card-menu'))
    if (await pen.isVisible()) await pen.click()
    t.eq([await S(p, 'count', 'card-menu-select'), await S(p, 'count', 'card-menu-selected')], [0, 0], 'X10: and the card menu, where it opens at all, has no "Select"')
    await d.press('Escape')
  })

  // ---- hostile text is text ----
  await scenario('hostile', async () => {
    const evil = fixture(true)
    b.server.put('/m8-select-evil.html', evil.text)
    const p = await open(await wide(), '/m8-select-evil.html')
    const d = drive(p)
    const e = evil.ids
    await d.ctrl(e.t1)
    await d.ctrl(e.t4)
    t.eq(await S(p, 'name', e.t1), (await S(p, 'name', e.t1)).replace(/, selected$/, '') + ', selected', 'a selected card with markup in its title')
    await d.T('select-labels').click()
    t.ok((await S(p, 'rowTexts', 'select-label')).includes(EVIL), 'the picker shows the name of a label as text', JSON.stringify(await S(p, 'rowTexts', 'select-label')))
    await step(p, 'a label with markup in its name is added to the cards', () => d.row('select-label', e.bug).click(), ['local:Add label'])
    t.eq(await S(p, 'toasts'), [['info', 'Label “' + clip(EVIL) + '” added to 1 card', 'Undo']], 'the toast names it as text, cut short')
    await d.press('Escape')
    await d.T('select-members').click()
    t.ok((await S(p, 'rowTexts', 'select-member')).some((x) => x.includes(EVIL)), 'the picker shows the name of a member as text')
    await step(p, 'a member with markup in the name is assigned', () => d.row('select-member', e.ann).click(), ['local:Assign 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', '2 cards assigned to “' + clip(EVIL) + '”', 'Undo']], 'and named as text')
    await d.press('Escape')
    await d.T('select-move').click()
    t.eq([await S(p, 'options', 'select-move-list'), await S(p, 'options', 'select-move-board')], [['Todo', EVIL, 'Done', 'Long', 'Folded'], ['Alpha', 'A "quoted" <b>board</b> & more']], 'the move picker shows the names of lists and boards as text')
    await d.T('select-move-list').selectOption(e.doing)
    await step(p, 'a move to a list with markup in its name', () => d.T('select-move-go').click(), ['local:Move 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', 'Moved 2 cards to “' + clip(EVIL) + '”', 'Undo']], 'the toast names the list as text')
    await d.T('select-move').click()
    await d.T('select-move-board').selectOption(e.beta)
    await step(p, 'and to a board with markup in its name', () => d.T('select-move-go').click(), ['local:Move 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', 'Moved 2 cards to “Inbox” on “A "quoted" <b>board</b> & more”', 'Undo']], 'named as text')
    t.eq(await S(p, 'pwned'), [true, 0], 'no markup of a name became an element, and none of it ran')
  })

  // ---- a finger: the card menu starts it, then a tap selects ----
  await scenario('touch', async () => {
    const p = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8-select.html')
    const d = drive(p)
    await d.card(ids.t2).locator(q('card-menu')).tap()
    await see(p, 'text', ['card-menu-select'], 'Select', 'X10: on a touch screen the card menu has the row "Select"')
    t.eq(await S(p, 'count', 'card-menu-selected'), 0, 'and no way to a bar that is not there')
    await d.T('card-menu-select').tap()
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'count', 'card-menu-pop'), await S(p, 'text', 'select-count')], [[ids.t2], [ids.t2], 0, '1 card selected'], 'X10: a tap on it selects the card: marked, the menu closed, the bar up')
    await d.card(ids.t4).tap()
    await d.card(ids.t1).tap()
    t.eq([await S(p, 'ids'), await S(p, 'count', 'card-dialog')], [[ids.t1, ids.t2, ids.t4], 0], 'X10: while anything is selected a tap on a card selects it and does not open it')
    await d.card(ids.t4).tap()
    t.eq(await S(p, 'ids'), [ids.t1, ids.t2], 'X10: a tap on a selected card takes it out')
    // (measured when the bar has risen: while it still moves, a button of 40 px measures a hair less)
    await settled(p)
    const bar = await S(p, 'rect', 'select-bar')
    const fits = await inPage(p, () => Array.from(document.querySelectorAll('[data-test="select-bar"] button')).filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect()).every((r) => r.left >= 0 && r.right <= window.innerWidth && r.height >= 40))
    t.ok(bar.left >= 0 && bar.right <= 360 && fits, 'X10: the bar and every action of it fit the width of a phone, each big enough for a finger', JSON.stringify(bar))
    await d.card(ids.t1).locator(q('card-menu')).tap()
    t.eq([await S(p, 'text', 'card-menu-select'), await S(p, 'text', 'card-menu-selected')], ['Deselect', '2 cards selected…'], 'the menu of a selected card: "Deselect", and "2 cards selected…"')
    await d.T('card-menu-select').tap()
    t.eq(await S(p, 'ids'), [ids.t2], 'a tap on "Deselect" takes the card out')
    await step(p, 'X10: a tap on "Mark done" marks the selected card', () => d.T('select-done').tap(), ['local:Mark card done'])
    // a picker of the bar opened while that toast is up. On a phone the bar has two rows, and a short picker would
    // fit under a button of the first: it opens upwards all the same, so the toast keeps its place under the bar
    // (the layers put a toast above a popover it would lie on) and the button can be pressed again
    await see(p, 'toasts', [], [['info', '1 card marked done', 'Undo']], 'the toast of that step is up')
    await settled(p)
    const rests = await S(p, 'rect', 'toast')
    for (const [button, pop, name] of [['select-members', 'select-members-pop', '"Members…"'], ['select-labels', 'select-labels-pop', '"Labels…"']]) {
      await d.T(button).tap()
      await see(p, 'count', [pop], 1, name + ' opens with the toast up')
      await settled(p)
      const lie = { bar: await S(p, 'rect', 'select-bar'), from: await S(p, 'rect', button), picker: await S(p, 'rect', pop), toast: await S(p, 'rect', 'toast'), meets: await S(p, 'meets', button) }
      t.ok(lie.toast && lie.picker.bottom <= lie.from.top && lie.toast.top >= lie.bar.bottom && lie.toast.top === rests.top && lie.meets === button, 'X10: on a phone, ' + name + ' opened while a toast is up: the picker stands above its button, the toast stays where it was, under the bar, and nothing lies over the button', JSON.stringify([lie, rests]))
      await d.T(button).tap()
      await see(p, 'count', [pop], 0, 'X10: so a tap on the same button closes ' + name + ' again')
    }
    await d.T('select-clear').tap()
    t.eq([await S(p, 'ids'), await S(p, 'bar')], [[], null], 'a tap on "Clear" clears the selection')
    await d.card(ids.t4).tap({ position: { x: 150, y: 20 } })
    await see(p, 'count', ['card-dialog'], 1, 'X10: with nothing selected a tap opens the card again')
  })

  // ---- a phone on its side (740 by 360, and a banner over the board): the bar is one row and keeps no room under
  // itself, so that cards can be seen above it; a toast gets its room when it comes ----
  await scenario('low window', async () => {
    const p = await open(await b.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true }), '/m8-select.html')
    const d = drive(p)
    const plain = await S(p, 'tilePaint', ids.t2)
    await d.card(ids.t2).locator(q('card-menu')).tap()
    await d.T('card-menu-select').tap()
    await d.card(ids.t3).tap()
    await see(p, 'text', ['select-count'], '2 cards selected', 'two cards are selected with a finger, in a window of 740 by 360')
    await d.card(ids.t2).scrollIntoViewIfNeeded()
    await settled(p)
    const up = await S(p, 'low')
    t.ok(up.canvas >= 120 && up.seen >= 1, 'X10: in a window as low as a phone on its side the canvas keeps 120 px and more above the bar, and a selected card can be seen in it', JSON.stringify(up))
    t.eq([up.rows, up.least >= 40, up.under <= 12], [1, true, true], 'X10: the bar is one row there, each button big enough for a finger, and no room is kept under it while there is no toast')
    // (The banner of a page that is not connected to its file cannot be put away in a test. It stands over the canvas
    // and gives it its height when it goes: so the two are counted together for the page that has none.)
    t.ok(up.dock <= 60 && up.canvas + up.banners >= 180, 'X10: the bar takes a sixth of that window at most, and the canvas with the banner over it keeps half the height and more: on a page without that banner the canvas alone has it', JSON.stringify(up))
    await shot(p, 'x10-low-bar')

    // a toast comes: the bar makes room for it, and gives the room back when the toast has gone
    await step(p, 'a tap on "Mark done" marks the two', () => d.T('select-done').tap(), ['local:Mark 2 cards done'])
    await until(p, () => (window.__s.low().toast || -1) >= 0)
    const said = await S(p, 'low')
    t.ok(said.toast !== null && said.toast >= 0 && said.rows === 1, 'X10: the toast of that step comes up under the bar: the bar went up to make room for it, and the two do not meet', JSON.stringify(said))
    await shot(p, 'x10-low-toast')
    await d.T('toast-close').tap()
    await until(p, () => window.__s.low().toast === null && window.__s.low().under <= 12)
    const back = await S(p, 'low')
    t.eq([back.toast, back.under <= 12, back.canvas >= 120], [null, true, true], 'X10: when the toast is closed the bar is back at the foot of the window and the canvas has its room again')

    // a tile that is selected, where nothing hovers: the quick-edit button stands in the row of the title and has no ground
    const marked = await S(p, 'tilePaint', ids.t2)
    t.eq([marked.edit, marked.fill !== plain.fill], [plain.edit, true], 'X10: on a touch screen the quick-edit button of a selected tile has no ground of its own, as on a tile that is not selected: nothing is painted over what stands beside it')

    // narrower still: the actions scroll sideways between the count and "Clear"
    await p.setViewportSize({ width: 600, height: 340 })
    await until(p, () => window.innerWidth === 600)
    const narrow = await S(p, 'low')
    const ends = await inPage(p, () => ['select-count', 'select-clear'].map((name) => document.querySelector('[data-test="' + name + '"]').getBoundingClientRect()).every((r) => r.left >= 0 && r.right <= window.innerWidth))
    t.eq([narrow.rows, ends], [1, true], 'X10: where the row is too short for all the actions it stays one row: the count and "Clear" are in the window at its two ends')
    const more = await inPage(p, () => {
      const row = document.querySelector('.pf-sel-acts')
      return [row.scrollWidth > row.clientWidth, row.scrollLeft, getComputedStyle(row).backgroundAttachment]
    })
    t.eq(more, [true, 0, 'local, local, scroll, scroll'], 'X10: the row of the actions holds more than it shows there, and says so: the edge behind which more lies is shaded (two shades that stay at the edges, two covers that scroll with the row)')
    await shot(p, 'x10-low-narrow')

    // a finger: a swipe to the left over the actions brings the last of them into sight, and a tap where it then stands does it
    t.eq([await S(p, 'inRow', 'select-move'), await S(p, 'inRow', 'select-archive')], [true, false], 'the first action is in sight there and the last is not')
    const cdp = await p.context().newCDPSession(p)
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y, id: 1 })) })
    const from = await S(p, 'middle', 'select-due')
    await touch('touchStart', [from])
    for (let x = from[0] - 16; x >= 24; x -= 16) await touch('touchMove', [[x, from[1]]])
    await touch('touchEnd', [])
    await until(p, () => window.__s.inRow('select-archive'))
    await settled(p)
    t.eq([await S(p, 'inRow', 'select-archive'), await S(p, 'inRow', 'select-move')], [true, false], 'X10: a swipe over the row of the actions moves it: "Archive" is in sight, "Move…" has left')
    await shot(p, 'x10-low-swiped')
    const at = await S(p, 'middle', 'select-archive')
    await step(p, 'X10: a tap where "Archive" now stands archives the two', () => p.touchscreen.tap(at[0], at[1]), ['local:Archive 2 cards'])

    // the same window with a mouse and a keyboard: Tab brings each action into sight, and so does a wheel that only turns up and down
    const m = await open(await b.newContext({ viewport: { width: 600, height: 340 } }), '/m8-select.html')
    const dm = drive(m)
    await dm.ctrl(ids.t4)
    await dm.ctrl(ids.t5)
    await see(m, 'text', ['select-count'], '2 cards selected', 'two cards are selected with the mouse, in a window of 600 by 340')
    const small = await S(m, 'low')
    t.eq([small.rows, await S(m, 'inRow', 'select-move'), await S(m, 'inRow', 'select-archive')], [1, true, false], 'the bar is one row for a mouse too, and its last action is out of sight')
    await dm.press('a')
    t.ok(await dm.walk('Tab', 'select-archive', 8), 'Tab walks the actions to the last of them')
    t.eq([await S(m, 'inRow', 'select-archive'), await S(m, 'inRow', 'select-move')], [true, false], 'X10: the row follows the keyboard: the action the keyboard is on is in sight, at the far end too')
    t.ok(await dm.walk('Shift+Tab', 'select-move', 8), 'Shift+Tab walks back to the first')
    t.eq([await S(m, 'inRow', 'select-move'), await S(m, 'inRow', 'select-archive')], [true, false], 'and the row has come back with it')
    const over = await S(m, 'middle', '.pf-sel-acts')
    await m.mouse.move(over[0], over[1])
    await m.mouse.wheel(0, 400)
    await until(m, () => window.__s.inRow('select-archive'))
    t.eq([await S(m, 'inRow', 'select-archive'), await S(m, 'focus')], [true, 'select-move'], 'X10: a wheel turned down over the row moves it sideways: "Archive" is in sight (the keyboard stays where it was)')
    await shot(m, 'x10-low-wheel')
    const there = await S(m, 'middle', 'select-archive')
    await step(m, 'X10: a click where "Archive" now stands archives the two', () => m.mouse.click(there[0], there[1]), ['local:Archive 2 cards'])
  })

  // ---- several selected cards are dragged as one with the mouse (the drag is the canvas's: it reads the selection
  // when a card is picked up, and never writes it) ----
  await scenario('drag', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    const still = async () => [await S(p, 'ids'), await S(p, 'marked'), await S(p, 'text', 'select-count'), await S(p, 'count', 'card-dialog')]
    const TWO = [[ids.t1, ids.t3], [ids.t1, ids.t3], '2 cards selected', 0]
    await d.ctrl(ids.t1)
    await d.ctrl(ids.t3)
    t.eq(await still(), TWO, 'two cards are selected')

    // a card that is not one of them travels alone
    await d.pick(ids.t5)
    t.eq(await S(p, 'flight'), [null, []], 'X10: a card that is not selected is picked up alone, whatever is selected: the copy under the pointer names no number and no other tile is taken away')
    await d.carry(d.aim.head(ids.d2))
    await step(p, 'dropped in another list it moves alone, in one transaction', () => p.mouse.up(), ['local:Move card'])
    await see(p, 'cards', [ids.doing], [ids.d1, ids.t5, ids.d2, ids.d3], 'it lies where it was dropped')
    await d.frames(2)
    t.eq(await still(), TWO, 'X10: after the drop of another card the two are still selected and marked, the bar is up, and no card was opened by the click that ends a drag')

    // one of the selected cards is picked up: all of them travel, and land in one step
    await d.pick(ids.t3)
    t.eq(await S(p, 'flight'), ['2', [ids.t1]], 'X10: a selected card that is picked up with the mouse takes the other selected card along: the copy under the pointer says "2", and the tile of the other one is out of the way')
    await d.carry(d.aim.head(ids.d1))
    await step(p, 'X10: dropped in another list, the selected cards are moved in ONE transaction: "Move 2 cards"', () => p.mouse.up(), ['local:Move 2 cards'])
    await see(p, 'cards', [ids.doing], [ids.t1, ids.t3, ids.d1, ids.t5, ids.d2, ids.d3], 'X10: they lie together where the card was dropped, in the order they had on the board')
    await d.frames(2)
    t.eq([await S(p, 'cards', ids.todo), await still(), await S(p, 'flight')], [[ids.t2, ids.t4, ids.t6], TWO, null], 'X10: after the drop they are still selected and marked, where they lie now; the bar is up and no card was opened')
    await step(p, 'X10: one Undo takes the whole move back', () => d.press('Control+z'), ['undo:Move 2 cards'])
    await d.frames(2)
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), await still()], [[ids.t1, ids.t2, ids.t3, ids.t4, ids.t6], [ids.d1, ids.t5, ids.d2, ids.d3], TWO], 'X10: every card is where it was, and the two are still selected')

    // given up with Escape
    await d.pick(ids.t3)
    await d.carry(d.aim.head(ids.d1))
    t.eq(await S(p, 'flight'), ['2', [ids.t1]], 'the two are in flight again')
    await step(p, 'X10: a drag of the selected cards that is given up with Escape moves nothing', async () => {
      await d.press('Escape')
      await p.mouse.up()
      await d.frames(3)
    }, [])
    t.eq([await S(p, 'flight'), await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), await still()], [null, [ids.t1, ids.t2, ids.t3, ids.t4, ids.t6], [ids.d1, ids.t5, ids.d2, ids.d3], TWO], 'X10: and that Escape was the drag\'s: every card is back in sight where it was, and the two are still selected')
    await d.press('Escape')
    t.eq([await S(p, 'ids'), await S(p, 'bar')], [[], null], 'the next Escape clears the selection')

    // three cards of three lists, dropped into the list one of them is in
    for (const id of [ids.l[0], ids.t2, ids.d2]) await d.ctrl(id)
    t.eq(await S(p, 'ids'), [ids.t2, ids.d2, ids.l[0]], 'three cards of three lists are selected')
    await d.pick(ids.d2)
    t.eq(await S(p, 'flight'), ['3', [ids.t2, ids.l[0]].sort()], 'X10: picked up by the one in the middle, the three travel')
    await d.carry(d.aim.head(ids.t4))
    await step(p, 'X10: dropped into the list of one of them: ONE transaction, "Move 3 cards"', () => p.mouse.up(), ['local:Move 3 cards'])
    await see(p, 'cards', [ids.todo], [ids.t1, ids.t3, ids.t2, ids.d2, ids.l[0], ids.t4, ids.t6], 'X10: the three lie together in front of the card they were dropped at, in board order, the one of that list among them')
    await d.frames(2)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'text', 'select-count'), await S(p, 'count', 'card-dialog')], [[ids.t2, ids.d2, ids.l[0]], [ids.t2, ids.d2, ids.l[0]], '3 cards selected', 0], 'X10: and are still selected')
    await step(p, 'X10: one Undo', () => d.press('Control+z'), ['undo:Move 3 cards'])
    t.eq([await S(p, 'cards', ids.todo), await S(p, 'cards', ids.doing), (await S(p, 'cards', ids.long))[0]], [[ids.t1, ids.t2, ids.t3, ids.t4, ids.t6], [ids.d1, ids.t5, ids.d2, ids.d3], ids.l[0]], 'every card is in its list again')
  })

  // ---- the same on a board drawn in swimlanes: what can be selected is what the page shows, in its order, and a
  // drop puts every card into the lane ----
  await scenario('drag in swimlanes', async () => {
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 1000 } }), '/m8-select-lanes.html')
    const d = drive(p)
    const { bug, ui, one, two, three, a1, a2, a3, a4, b1, b2, c1 } = lane.ids
    const START = [[a1, a2, a3, a4], [b1, b2], [c1]]
    const lists = async () => [await S(p, 'cards', one), await S(p, 'cards', two), await S(p, 'cards', three)]
    const labels = async (...cards) => (await S(p, 'fields', cards, ['labels'])).map((f) => f[0])
    const fold = (laneId) => p.locator(q('lane') + '[data-lane="' + laneId + '"] ' + q('lane-fold')).click()
    await d.T('lanes-button').click()
    await d.T('lanes-by-label').click()
    await see(p, 'lanes', [], [[bug, false], [ui, false], ['none', false]], 'the "Group" button draws the board in swimlanes by label: "bug", "ui", "No label"')

    // selecting there: the order of the page
    for (const id of [a2, b2, a3]) await d.ctrl(id)
    await d.frames(2)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'text', 'select-count')], [[a3, a2, b2], [a3, a2, b2], '3 cards selected'], 'X10: on a board drawn in swimlanes cards are selected and marked as ever, and ids() answers in the order of the page: in a list its lanes top to bottom')
    await d.press('Escape')
    await d.ctrl(a1)
    await d.shift(a3)
    t.eq(await S(p, 'ids'), [a1, a3], 'X10: there Shift+click selects what lies between the two cards on the page, and not a card of another lane that lies between them in the list')
    await d.shift(a4)
    t.eq(await S(p, 'ids'), [a1, a3, a2, a4], 'and on into the next lane')
    await p.locator(q('lane') + '[data-lane="' + ui + '"] ' + q('lane-count')).click()
    t.eq(await S(p, 'ids'), [a1, a3, a2, a4], 'X10: a click on the header of a lane, beside its button, is no click on the bare canvas: the cards stay selected')
    const empty = await d.aim.cell(three, bug)()
    await p.mouse.click(empty.x, empty.y)
    t.eq([await S(p, 'ids'), await S(p, 'bar'), await S(p, 'count', 'composer-input'), await log(p)], [[], null, 0, []], 'X10: a click in a cell, beside its cards and its "Add a card", is one: it clears the selection and does nothing else; nothing was written so far')

    // three selected cards, of two lists and two lanes, are dragged into the lane "bug" of the third list
    for (const id of [a2, a3, b2]) await d.ctrl(id)
    await d.pick(a2)
    t.eq(await S(p, 'flight'), ['3', [a3, b2].sort()], 'X10: in swimlanes too a selected card that is picked up with the mouse takes the others along: the copy under the pointer says "3"')
    await d.carry(d.aim.cell(three, bug))
    await shot(p, 'x10-lanes-1-in-flight')
    await step(p, 'X10: dropped in a lane, the selected cards are moved in ONE transaction: "Move 3 cards"', () => p.mouse.up(), ['local:Move 3 cards'])
    await d.frames(3)
    t.eq([await lists(), await labels(a2, a3, b2)], [[[a1, a4], [b1], [c1, a2, a3, b2]], [[bug], [bug], [bug]]], 'X10: they lie together in the list of the drop, and each of them was put into the lane of the drop (it has the label "bug") in that transaction')
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'text', 'select-count'), await S(p, 'count', 'card-dialog'), await S(p, 'flight'), await S(p, 'toasts')], [[a2, a3, b2], [a2, a3, b2], '3 cards selected', 0, null, []], 'X10: after the drop they are still selected and marked, in the lane they are in now; no card was opened')
    await shot(p, 'x10-lanes-2-dropped')
    await step(p, 'X10: one Undo takes back the move and the labels of all three', () => d.press('Control+z'), ['undo:Move 3 cards'])
    await d.frames(3)
    t.eq([await lists(), await labels(a2, a3, b2), await S(p, 'ids'), await S(p, 'marked')], [START, [[], [ui], []], [a3, a2, b2], [a3, a2, b2]], 'X10: every card is in its list and in its lane again, and the three are still selected')

    // given up with Escape
    await d.pick(a3)
    await d.carry(d.aim.cell(two, ui))
    t.eq(await S(p, 'flight'), ['3', [a2, b2].sort()], 'the three are in flight again')
    await step(p, 'X10: given up with Escape, the drag moves no card and puts none into a lane', async () => {
      await d.press('Escape')
      await p.mouse.up()
      await d.frames(3)
    }, [])
    t.eq([await S(p, 'flight'), await lists(), await labels(a2, a3, b2), await S(p, 'ids'), await S(p, 'marked'), await S(p, 'count', 'card-dialog')], [null, START, [[], [ui], []], [a3, a2, b2], [a3, a2, b2], 0], 'X10: and that Escape was the drag\'s: the three are still selected')

    // a lane that is folded away
    await fold('none')
    await see(p, 'ids', [], [a3], 'X10: the cards of a lane that is folded away have no tile, and leave the selection')
    t.eq([await S(p, 'lanes'), await S(p, 'marked'), await S(p, 'text', 'select-count')], [[[bug, false], [ui, false], ['none', true]], [a3], '1 card selected'], 'the bar counts the card that can be seen')
    await d.card(a3).focus()
    await d.press('Control+a', 'Control+a')
    t.eq(await S(p, 'ids'), [a1, a3, b1, c1], 'X10: Ctrl+A, pressed twice, selects the cards the board shows: none of the folded lane')
    await fold('none')
    await see(p, 'lanes', [], [[bug, false], [ui, false], ['none', false]], 'the lane is unfolded again')
    await d.frames(2)
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await log(p)], [[a1, a3, b1, c1], [a1, a3, b1, c1], []], 'the cards that left the selection do not come back by themselves; folding wrote nothing')
  })

  // ---- members that were made in the sheet "Members" are assigned through the bar ----
  await scenario('members', async () => {
    const p = await open(await wide(), '/m8-select-members.html')
    const d = drive(p)
    const { a1, a2, a4, b1 } = lane.ids
    const three = [a1, a2, b1]
    for (const id of three) await d.ctrl(id)
    t.eq([await S(p, 'bar'), await inPage(p, () => window.planfile.store.list('member').length)], [barOf(3, true), 0], 'a workspace without members: the members module is there, so the bar offers "Members…"')
    await d.T('select-members').click()
    await see(p, 'word', ['select-member-none'], 'No members yet. They are made under “⋯”, “Members…”.', 'X10: with no member in the workspace the picker of the bar says where members are made')
    await d.press('Escape')

    // the sheet "Members", from the "⋯" menu: two members are typed in
    await d.T('app-menu').click()
    await d.T('menu-members').click()
    await see(p, 'count', ['members-sheet'], 1, 'the sheet "Members" opens from the "⋯" menu')
    const name = p.locator(q('members-add') + ' ' + q('members-name'))
    await name.click()
    await p.keyboard.type('Cy Young')
    await step(p, 'a member is typed in and added with Enter', () => d.press('Enter'), ['local:Add member'])
    await name.click()
    await p.keyboard.type('Dee')
    await step(p, 'another with the button "Add member"', () => d.T('members-add-go').click(), ['local:Add member'])
    await d.T('members-close').click()
    await see(p, 'count', ['members-sheet'], 0, 'the sheet is closed')
    const who = await inPage(p, () => Object.fromEntries(window.planfile.store.list('member').map((m) => [window.planfile.store.value(m, 'name'), m.id])))
    const [cy, dee] = [who['Cy Young'], who.Dee]
    t.eq([Object.keys(who).sort(), await S(p, 'ids'), await S(p, 'bar')], [['Cy Young', 'Dee'], three, barOf(3, true)], 'the workspace has the two members, and the three cards are still selected: the sheet did not cost the selection')

    // "Members…" of the bar
    await d.T('select-members').click()
    await see(p, 'states', ['select-member'], { [cy]: 'false', [dee]: 'false' }, 'X10: "Members…" of the bar lists the members that were made in the sheet')
    await step(p, 'X10: a click on one of them assigns the three selected cards to that member in ONE transaction', () => d.row('select-member', cy).click(), ['local:Assign 3 cards'])
    await shows(p, 'select-member', cy, 'true+sign', 'the row shows a tick')
    t.eq([await S(p, 'fields', three, ['assignees']), await S(p, 'toasts')], [[[[cy]], [[cy]], [[cy]]], [['info', '3 cards assigned to “Cy Young”', 'Undo']]], 'each of the three has the member in `assignees`; a toast says so')
    await until(p, (id) => !!window.__s.faces(id), b1)
    t.eq([await S(p, 'faces', a1), await S(p, 'faces', a2), await S(p, 'faces', b1), await S(p, 'faces', a4)], ['Member: Cy Young', 'Member: Cy Young', 'Member: Cy Young', null], 'X10: the tiles of the three show the face of that member (the members module draws it), and another tile shows none')
    await shot(p, 'x10-members-assigned')
    await d.press('Escape')
    await d.card(a2).focus()
    await d.press('m')
    await see(p, 'picker', [], { [cy]: 'true', [dee]: 'false' }, 'X10: the picker of the members module, opened on one of the three with its key, shows that member as assigned: the bar wrote what that module reads')
    await d.press('Escape')
    await see(p, 'count', ['member-picker'], 0, 'Escape closes it')
    t.eq(await S(p, 'ids'), three, 'and the three are still selected')
    await step(p, 'X10: one Undo takes the member from all three again', () => d.press('Control+z'), ['undo:Assign 3 cards'])
    await until(p, (id) => !window.__s.faces(id), b1)
    t.eq([await S(p, 'fields', three, ['assignees']), await S(p, 'faces', a1), await S(p, 'faces', a2), await S(p, 'faces', b1)], [[[[]], [[]], [[]]], null, null, null], 'nobody is assigned, and the faces are gone from the tiles')
  })

  // ---- the rows of "Members…" and "Labels…": the order, the faces and the names of the members module; a name that
  // is cut in its row, and a name that a toast cuts ----
  await scenario('names', async () => {
    const p = await open(await wide(), '/m8-select-names.html')
    const d = drive(p)
    const n = named.ids
    const KEYS = ['zed', 'none', 'long', 'ann', 'joined'] // as they were made: the order of their ids
    const HINT = 'Press to add it to all the selected cards'
    const SAID = '“' + 'Z'.repeat(36) + '…”' // the name with the families, as a toast quotes it: cut in front of the first family
    t.eq(KEYS.map((key) => n[key]), KEYS.map((key) => n[key]).sort(), '(the five members of the fixture, in the order of their ids)')

    // the picker of the members module, for one card: how members are listed, named and drawn everywhere
    await d.card(n.free1).focus()
    await d.press('m')
    await see(p, 'count', ['member-picker'], 1, 'the picker of the members module opens on a card with its key')
    const theirs = await S(p, 'pickerRows')
    await d.press('Escape')
    await see(p, 'count', ['member-picker'], 0, 'Escape closes it')
    const listed = theirs.map((row) => row[0])
    t.ok(listed.length === 5 && listed.join() !== KEYS.map((key) => n[key]).join() && listed.indexOf(n.ann) < listed.indexOf(n.zed), 'the members module lists the five by name, which is not the order of their ids here: "ann lee", made fourth, stands before "Zed", made first', JSON.stringify(theirs))

    // "Members…" of the bar
    await d.ctrl(n.free1)
    await d.ctrl(n.free2)
    await d.T('select-members').click()
    await see(p, 'count', ['select-members-pop'], 1, '"Members…" of the bar opens')
    const mine = await S(p, 'rowNames', 'select-member')
    const faces = await S(p, 'rowFaces', 'select-member')
    t.eq(mine.map((row) => row[0]), listed, 'X10: "Members…" of the bar lists the members in the order the members module lists them in: by name, not by id')
    t.eq([mine.map((row) => row[1]), mine.find((row) => row[0] === n.none)[1]], [theirs.map((row) => row[1]), '(no name)'], 'X10: each row names its member as the members module names it: the one without a name is "(no name)" here as there')
    t.eq(listed.map((id) => faces[id]), theirs.map((row) => [...row[2], 'true']), 'X10: the face in a row is the face the member has in the picker of the members module, letter for letter and in its colour; it is hidden from a screen reader, for the name beside it says who it is')
    t.eq(await Promise.all(KEYS.map((key) => S(p, 'tileFace', n.cards[key]))), KEYS.map((key) => faces[n[key]].slice(0, 2)), 'X10: and it is the face on the tile of a card of that member')
    const row = Object.fromEntries(mine.map((one) => [one[0], one.slice(2)]))
    t.eq([row[n.long], row[n.zed], row[n.none]], [[LONG, true, HINT], [null, false, HINT], [null, false, HINT]], 'X10: a name that is cut in its row is whole in a title on the name; a name that fits has no title of its own; the title of the row says what a press does, as before')
    await shot(p, 'x10-names-members')
    await step(p, 'a click assigns the two selected cards to the member whose name holds the families', () => d.row('select-member', n.joined).click(), ['local:Assign 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', '2 cards assigned to ' + SAID, 'Undo']], 'X10: the toast quotes that name cut in front of the family that does not fit whole: never through an emoji that joiners hold together (of a family of four, a man would be left)')
    await shot(p, 'x10-names-toast')
    await step(p, 'a second click takes that member from the two', () => d.row('select-member', n.joined).click(), ['local:Unassign 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', SAID + ' removed from 2 cards', 'Undo']], 'X10: and so does the toast of taking the member off')
    await d.press('Escape')

    // "Labels…"
    await d.T('select-labels').click()
    await see(p, 'count', ['select-labels-pop'], 1, '"Labels…" of the bar opens')
    const labels = Object.fromEntries((await S(p, 'rowNames', 'select-label')).map((one) => [one[0], one.slice(1)]))
    t.eq([labels[n.wide], labels[n.ui]], [[WIDE, WIDE, true, HINT], ['ui', null, false, HINT]], 'X10: "Labels…": a label whose name is cut in its row has the whole of it in a title on the name; one that fits has none')
    await shot(p, 'x10-names-labels')
    await step(p, 'a click gives the two cards the label whose name holds the families', () => d.row('select-label', n.fam).click(), ['local:Label 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', 'Label ' + SAID + ' added to 2 cards', 'Undo']], 'X10: the toast of a label quotes its name cut in front of the family')
    await d.press('Escape')

    // "Move…" to the list of that name
    await d.T('select-move').click()
    await d.T('select-move-list').selectOption(n.far)
    await step(p, 'the two cards are moved to the list whose name holds the families', () => d.T('select-move-go').click(), ['local:Move 2 cards'])
    t.eq(await S(p, 'toasts'), [['info', 'Moved 2 cards to ' + SAID, 'Undo']], 'X10: and the toast of a move quotes the name of the list in the same way')
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], 'no error, no warning and no browser dialog')
  })

  // ---- "Move…" and "Due date…" are dialogs: Tab stays inside them, Escape closes them ----
  await scenario('dialogs of the bar', async () => {
    const p = await open(await wide(), '/m8-select.html')
    const d = drive(p)
    const at = async (pop) => [await S(p, 'focus'), await S(p, 'count', pop)]
    const TWO = [ids.t4, ids.d1] // neither has a due date
    await d.ctrl(ids.t4)
    await d.ctrl(ids.d1)
    await d.card(ids.d1).focus()
    await log(p)

    // "Move…": the board, the list, the position, "Move"
    await d.press('a', 'Enter')
    await see(p, 'count', ['select-move-pop'], 1, 'the key a and Enter open "Move…"')
    t.eq(await at('select-move-pop'), ['select-move-list', 1], 'the keyboard is on the list')
    await d.press('Shift+Tab')
    t.eq(await at('select-move-pop'), ['select-move-board', 1], 'Shift+Tab goes back to the board, the first control of the picker')
    await d.press('Shift+Tab')
    t.eq(await at('select-move-pop'), ['select-move-go', 1], 'X10: Shift+Tab from the first control of "Move…" goes round to its last, "Move": the picker stays open')
    await d.press('Tab')
    t.eq(await at('select-move-pop'), ['select-move-board', 1], 'X10: Tab from the last control of "Move…" goes round to its first: the picker stays open, and the keyboard is not on the page under it')
    const stops = []
    for (let i = 0; i < 4; i++) {
      await d.press('Tab')
      stops.push(await at('select-move-pop'))
    }
    t.eq(stops, [['select-move-list', 1], ['select-move-position', 1], ['select-move-go', 1], ['select-move-board', 1]], 'X10: Tab walks the list, the position and "Move", and comes round to the board again')
    await d.press('Escape')
    t.eq([await at('select-move-pop'), await S(p, 'ids')], [['select-move', 0], TWO], 'X10: Escape closes "Move…": the keyboard is back on its button and the two cards are still selected')

    // "Due date…": the button that closes it, the date, the time, "Set"
    t.ok(await d.walk('Tab', 'select-due', 6), 'Tab reaches "Due date…"')
    await d.press('Enter')
    await see(p, 'count', ['select-due-pop'], 1, 'Enter opens "Due date…"')
    t.eq([await at('select-due-pop'), await S(p, 'count', 'select-due-remove')], [['select-due-date', 1], 0], 'the keyboard is on the date; neither card has a due date, so "Remove due date" is not offered and "Set" is the last control')
    await d.press('Shift+Tab')
    t.eq(await at('select-due-pop'), ['select-due-close', 1], 'Shift+Tab from the date goes to the button that closes the picker, its first control')
    await d.press('Shift+Tab')
    t.eq(await at('select-due-pop'), ['select-due-save', 1], 'X10: Shift+Tab from the first control of "Due date…" goes round to its last, "Set": the picker stays open')
    await d.press('Tab')
    t.eq(await at('select-due-pop'), ['select-due-close', 1], 'X10: Tab from the last control of "Due date…" goes round to its first: the picker stays open, and the keyboard is not on the page under it')
    // (a date field and a time field take a Tab for each of their parts: how many is the browser's)
    t.ok(await d.walk('Tab', 'select-due-save', 14), 'X10: from there Tab walks the date and the time, part by part, to "Set", which is in the picker: it was open all the way')
    await d.press('Escape')
    t.eq([await at('select-due-pop'), await S(p, 'ids')], [['select-due', 0], TWO], 'X10: Escape closes "Due date…": the keyboard is back on its button and the two cards are still selected')

    // with a card that has a due date, "Remove due date" is the last control
    await d.ctrl(ids.t1)
    await d.card(ids.t1).focus()
    await d.press('a')
    t.ok(await d.walk('Tab', 'select-due', 6), 'with a third card, which has a due date: the key a and Tab reach "Due date…" again')
    await d.press('Enter')
    await see(p, 'count', ['select-due-remove'], 1, '"Remove due date" is offered now')
    await d.press('Shift+Tab', 'Shift+Tab')
    t.eq(await at('select-due-pop'), ['select-due-remove', 1], 'X10: Shift+Tab from the first control goes round to "Remove due date", which is the last now')
    await d.press('Tab')
    t.eq(await at('select-due-pop'), ['select-due-close', 1], 'X10: and Tab from it to the first')
    await d.press('Enter')
    t.eq([await at('select-due-pop'), await S(p, 'ids')], [['select-due', 0], [ids.t1, ids.t4, ids.d1]], 'X10: Enter on the button that closes it closes "Due date…": the keyboard is back on "Due date…" and the three cards are still selected')
    t.eq([await log(p), await S(p, 'toasts'), p.errors, p.warnings, p.dialogs], [[], [], [], [], []], 'none of this wrote anything or said anything; no error, no warning, no browser dialog')
  })

  // ---- repeating cards: "Mark done" for several makes the next card of each one, in that one step ----
  await scenario('repeating', async () => {
    const p = await open(await wide(), '/m8-select-repeat.html')
    const d = drive(p)
    const { doing, done, r1, p1, r2, p2, x1 } = again.ids
    const three = [r1, p1, r2]
    const known = Object.values(again.ids)
    /** The cards of a list, a card that the fixture did not make written as "next". */
    const told = (list) => list.map((id) => (known.includes(id) ? id : 'next'))
    const fresh = (list) => list.filter((id) => !known.includes(id))
    const count = (listId, n) => until(p, ([id, want]) => window.__s.cards(id).length === want, [listId, n])
    // what the next card of each repeating one must be: [title, done, start, due, recur]
    const NEXT = [
      ['Water the plants', false, null, later(again.dates.r1.due, 7), WEEKLY],
      ['Team meeting', false, later(again.dates.r2.start, 14), later(again.dates.r2.due, 14), FORTNIGHTLY],
    ]
    for (const id of three) await d.ctrl(id)
    t.eq([await S(p, 'ids'), await S(p, 'word', 'select-done'), await S(p, 'fields', [r1, r2], ['due', 'recur'])], [three, 'Mark done', [[again.dates.r1.due, WEEKLY], [again.dates.r2.due, FORTNIGHTLY]]], 'three cards are selected: one that repeats weekly, a plain one, and one that repeats every two weeks')

    await step(p, 'X10: "Mark done" marks the three in ONE transaction', () => d.T('select-done').click(), ['local:Mark 3 cards done'])
    await count(doing, 6)
    const after = await S(p, 'cards', doing)
    t.eq(told(after), [r1, 'next', p1, r2, 'next', p2], 'X10: in that step each of the two repeating cards made its next card, which lies right behind it')
    t.eq([await S(p, 'fields', three, ['done']), await S(p, 'fields', [r1, r2], ['recur']), await S(p, 'fields', fresh(after), ['title', 'done', 'start', 'due', 'recur'])], [[[true], [true], [true]], [[null], [null]], NEXT], 'X10: the three are done, and the rule went on with the next cards: each is not done and due one step of its rule later (a week; two weeks at the same time of day, its start date moved along)')
    // (The bar says "3 cards marked done"; a frame later the dates module says that cards were made, and there is one
    // Undo toast at a time, the last that was said: render.js, sayUndo.)
    await see(p, 'toasts', [], [['info', 'Done. The next 2 cards were made.', 'Undo']], 'X10: ONE toast offers Undo for the step: the one of the dates module, which tells of the cards that were made, in place of the one of the bar')
    t.eq([await S(p, 'ids'), await S(p, 'marked'), await S(p, 'word', 'select-done'), (await Promise.all(fresh(after).map((id) => S(p, 'name', id)))).map((said) => typeof said === 'string' && !said.endsWith(', selected'))], [three, three, 'Mark not done', [true, true]], 'X10: the three are still what is selected (the next cards have tiles and are not among them), and the bar offers "Mark not done"')
    await shot(p, 'x10-repeat-done')
    await step(p, 'X10: Undo in that toast takes the whole step back', () => d.toast('The next 2 cards were made').locator(q('toast-action')).click(), ['undo:Mark 3 cards done'])
    await count(doing, 4)
    t.eq([await S(p, 'cards', doing), await S(p, 'fields', three, ['done']), await S(p, 'fields', [r1, r2], ['recur']), await S(p, 'ids')], [[r1, p1, r2, p2], [[false], [false], [false]], [[WEEKLY], [FORTNIGHTLY]], three], 'X10: the next cards are gone, the three are not done, the two repeat as before, and the three are still selected')

    // moved into a list that completes its cards: the same step, and the next cards stay where the cards lay
    await d.T('select-move').click()
    await d.T('select-move-list').selectOption(done)
    await d.T('select-move-position').selectOption('top')
    await step(p, 'X10: "Move" into a list that completes its cards is ONE transaction for the three', () => d.T('select-move-go').click(), ['local:Move 3 cards'])
    await count(doing, 3)
    const left = await S(p, 'cards', doing)
    t.eq([await S(p, 'cards', done), told(left), await S(p, 'fields', three, ['done']), await S(p, 'fields', fresh(left), ['title', 'done', 'start', 'due', 'recur'])], [[r1, p1, r2, x1], ['next', 'next', p2], [[true], [true], [true]], NEXT], 'X10: they lie at the top of that list, done by its rule, and each repeating one left its next card where it lay: in front of the card that followed the three')
    await see(p, 'toasts', [], [['info', 'Done. The next 2 cards were made.', 'Undo']], 'here too ONE toast offers Undo: the one that tells of the cards that were made, in place of "Moved 3 cards to “Done”"')
    t.eq([await S(p, 'ids'), await S(p, 'marked')], [three, three], 'the three are still selected, in the list they are in now')
    await step(p, 'X10: one Undo takes all of it back', () => d.press('Control+z'), ['undo:Move 3 cards'])
    await count(doing, 4)
    t.eq([await S(p, 'cards', doing), await S(p, 'cards', done), await S(p, 'fields', [r1, r2], ['done', 'recur'])], [[r1, p1, r2, p2], [x1], [[false, WEEKLY], [false, FORTNIGHTLY]]], 'every card is where it was, and the two repeat as before')
  })

  // ---- "Due date…" writes what the popover "Dates" would write to each card (src/app/board/actions-dates.js): a
  // due date is not set before the start date of a card, and a repeat rule goes with its due date ----
  await scenario('due dates by the rule of the dates module', async () => {
    const p = await open(await wide(), '/m8-select-repeat.html')
    const d = drive(p)
    const { r1, p1, r2 } = again.ids
    const three = [r1, p1, r2]
    const dates = (list) => S(p, 'fields', list, ['start', 'due', 'recur'])
    const HAD = [[null, again.dates.r1.due, WEEKLY], [null, null, null], [again.dates.r2.start, again.dates.r2.due, FORTNIGHTLY]]
    const early = later(again.dates.r2.start, -2) // two days before the third card starts; none of the three is due that day
    t.eq(await dates(three), HAD, 'a card that repeats weekly, a plain one, and one that repeats every two weeks and starts in four days')
    for (const id of three) await d.ctrl(id)

    // a day before the start date of one of the three, with the pointer
    await d.T('select-due').click()
    await d.T('select-due-date').fill(early)
    await step(p, 'X10: "Set" with a day before the start date of one of three cards gives it to the two others in ONE transaction', () => d.T('select-due-save').click(), ['local:Set due date of 2 cards'])
    await see(p, 'toasts', [], [['info', 'Due date set for 2 cards. 1 was left out: it starts after that date.', 'Undo']], 'X10: ONE toast says how many cards got the date, how many were left out and why, and offers Undo')
    t.eq([await dates(three), await S(p, 'ids'), await S(p, 'count', 'select-due-pop')], [[[null, early, WEEKLY], [null, early, null], HAD[2]], three, 0], 'X10: the two are due that day (the weekly one keeps its rule); the card that starts later is as it was, start date, due date and rule; the three are still selected')
    await shot(p, 'x10-due-left-out')
    await step(p, 'X10: Undo in that toast takes the date from both again: one step', () => d.toast('Due date set for 2 cards').locator(q('toast-action')).click(), ['undo:Set due date of 2 cards'])
    t.eq(await dates(three), HAD, 'every card has the dates it had')

    // a day before the start date of the only card that is selected, by the keyboard alone
    await d.T('select-clear').click()
    await d.card(r2).focus()
    await d.press('x')
    await see(p, 'ids', [], [r2], 'X selects the card that starts in four days')
    await d.press('a')
    await see(p, 'focus', [], 'select-move', 'A goes to the bar')
    t.ok(await d.walk('Tab', 'select-due', 6), 'Tab reaches "Due date…"')
    await d.press('Enter')
    await see(p, 'count', ['select-due-pop'], 1, 'Enter opens its picker')
    t.eq([await S(p, 'focus'), await S(p, 'text', 'select-due-title'), await S(p, 'value', 'select-due-date'), await S(p, 'value', 'select-due-time')], ['select-due-date', 'Due date of 1 card', again.dates.r2.due.slice(0, 10), again.dates.r2.due.slice(11)], 'the keyboard is on the date, which is the due date of the card, with its time of day')
    await d.T('select-due-date').fill(early)
    await step(p, 'X10: Enter with a day before the start date of the card writes nothing', () => d.press('Enter'), [])
    await see(p, 'toasts', [], [['note', 'No due date was set: 1 card starts after that date', null]], 'X10: a note says why nothing was set, and offers no Undo')
    t.eq([await dates([r2]), await S(p, 'count', 'select-due-pop'), await S(p, 'focus')], [[HAD[2]], 0, 'select-due'], 'X10: the card is as it was; the keyboard is on "Due date…"')
    await d.press('Enter')
    await see(p, 'count', ['select-due-pop'], 1, 'Enter opens the picker again')
    await d.T('select-due-date').fill(again.dates.r2.start)
    await step(p, 'X10: the day the card starts on is no day before its start: Enter sets it', () => d.press('Enter'), ['local:Set due date'])
    t.eq([await dates([r2]), await S(p, 'toasts')], [[[again.dates.r2.start, again.dates.r2.start + again.dates.r2.due.slice(10), FORTNIGHTLY]], [['info', 'Due date set for 1 card', 'Undo']]], 'the card is due on the day it starts, at the time of day it had, and repeats as before')
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Set due date'])

    // "Remove due date": the repeat rule of a card goes with its due date, in the same step
    await d.ctrl(r1)
    await d.ctrl(p1)
    t.eq([await S(p, 'ids'), await dates(three)], [three, HAD], 'the three are selected again, with the dates they had')
    await d.T('select-due').click()
    await step(p, 'X10: "Remove due date" takes the date from the two cards that have one, in ONE transaction', () => d.T('select-due-remove').click(), ['local:Remove due date of 2 cards'])
    await see(p, 'toasts', [], [['info', 'Due date removed from 2 cards. They no longer repeat.', 'Undo']], 'X10: ONE toast says it, and that the cards no longer repeat, with Undo')
    t.eq(await dates(three), [[null, null, null], [null, null, null], [again.dates.r2.start, null, null]], 'X10: in that step the repeat rule of each went with its due date, as the popover "Dates" has it for one card; the start date stays')
    await step(p, 'X10: one Undo gives each card its due date and its rule back together', () => d.press('Control+z'), ['undo:Remove due date of 2 cards'])
    t.eq([await dates(three), await S(p, 'ids')], [HAD, three], 'every card is as it was, and the three are still selected')

    // a due value that names no day of the calendar, or no minute of a day (a file can hold one): no date to the bar
    // either, as to the dates module (`isDate` of actions-dates.js): it shows none and offers none to remove
    await d.T('select-clear').click()
    await d.ctrl(p1)
    const pane = async () => [await S(p, 'value', 'select-due-date'), await S(p, 'value', 'select-due-time'), await S(p, 'count', 'select-due-remove')]
    for (const [junk, what] of [['2027-02-31', 'the 31st of February'], ['2027-01-05T25:00', '25 o\u2019clock']]) {
      await outside(p, (tx, a) => tx.update(a.card, { due: a.due }), { card: p1, due: junk })
      await d.T('select-due').click()
      await see(p, 'count', ['select-due-pop'], 1, '"Due date…" opens for a card whose due value is ' + what)
      t.eq([await dates([p1]), await pane()], [[[null, junk, null]], ['', '', 0]], 'X10: ' + what + ' is no date to the bar: the fields are empty and "Remove due date" is not offered (the value is kept as it came)')
      await d.press('Escape')
      await see(p, 'count', ['select-due-pop'], 0, 'Escape closes it')
    }
    // the same card with a real date, written from elsewhere while the picker is open: shown, and it can be removed
    await d.T('select-due').click()
    await outside(p, (tx, a) => tx.update(a, { due: '2027-01-05T23:59' }), p1)
    await see(p, 'count', ['select-due-remove'], 1, 'a real date written from elsewhere while the picker is open: "Remove due date" is offered')
    t.eq(await pane(), ['2027-01-05', '23:59', 1], 'and the fields show it: the last minute of a day is a date')
    await step(p, '"Remove due date" takes it off', () => d.T('select-due-remove').click(), ['local:Remove due date'])

    // a card whose due value is no date, selected together with one that has a real date
    await outside(p, (tx, a) => tx.update(a, { due: '2027-02-31' }), p1)
    await d.ctrl(r1)
    await see(p, 'ids', [], [r1, p1], 'the weekly card and the one with the 31st of February are selected (in the order of the board)')
    await d.T('select-due').click()
    await see(p, 'count', ['select-due-pop'], 1, '"Due date…" opens for the two')
    t.eq(await pane(), ['', '', 1], 'X10: the two share no date, so the fields are empty; one of them has a date, so "Remove due date" is offered')
    await step(p, 'X10: "Remove due date" writes only the card that has a date: a step named after one card', () => d.T('select-due-remove').click(), ['local:Remove due date'])
    await see(p, 'toasts', [], [['info', 'Due date removed from 1 card. It no longer repeats.', 'Undo']], 'X10: the toast counts that one card')
    t.eq(await dates([p1, r1]), [[null, '2027-02-31', null], [null, null, null]], 'X10: what is no date stays on its card as it came, as "Remove due date" of the popover "Dates" leaves it')
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Remove due date'])
    await d.T('select-due').click()
    await d.T('select-due-date').fill(early)
    await step(p, 'X10: "Set" gives the day to both, over what was no date: ONE transaction', () => d.T('select-due-save').click(), ['local:Set due date of 2 cards'])
    t.eq([await dates([p1, r1]), await S(p, 'toasts')], [[[null, early, null], [null, early, WEEKLY]], [['info', 'Due date set for 2 cards', 'Undo']]], 'X10: both are due that day (the weekly one keeps its rule), and the toast counts two')
    await step(p, 'one Undo', () => d.press('Control+z'), ['undo:Set due date of 2 cards'])
    t.eq(await dates([p1, r1]), [[null, '2027-02-31', null], HAD[0]], 'Undo gives each card what it held, the value that is no date too')
  })

  // ---- a cover that fills its tile (the covers module): the tile keeps its fill, and the mark can still be seen ----
  for (const scheme of ['light', 'dark']) {
    await scenario('covers ' + scheme, async () => {
      const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme }), '/m8-select-covers.html')
      const d = drive(p)
      const { yellow, blue, band, plain } = covered.ids
      const four = [yellow, blue, band, plain]
      /** How each tile is painted: its fill and text, whether a tick is drawn in its corner, the colour of its ring, and its quick-edit button. */
      const paint = async () => {
        await settled(p)
        return inPage(p, (list) => list.map((id) => {
          const el = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]')
          const cs = getComputedStyle(el)
          const ring = /^(rgba?\([^)]*\))\s+0px 0px 0px 2px inset/.exec(cs.boxShadow)
          const edit = getComputedStyle(el.querySelector('[data-test="card-menu"]'))
          return { fill: cs.backgroundColor, text: cs.color, tick: cs.backgroundImage.includes('gradient'), ring: ring ? ring[1] : null, edit: edit.backgroundColor, sign: edit.color }
        }), four)
      }
      /** The contrast of two colours as the page computes them (`rgb(r, g, b)`), 1 to 21. */
      const contrast = (a, b) => {
        const light = (value) => {
          const [r, g, bl] = value.match(/[\d.]+/g).slice(0, 3).map((n) => Number(n) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * bl
        }
        const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      }
      /** How the ring of the tick of a card that is not done stands out from its tile, 1 to 21 (0: it has no ring). */
      const ringOf = async (id) => {
        const look = await S(p, 'tilePaint', id)
        return look.ring ? Math.round(contrast(look.ring, look.fill) * 10) / 10 : 0
      }
      const bare = await ringOf(plain)
      const before = await paint()
      t.eq([before.map((look) => [look.tick, look.ring]), before[0].fill !== before[3].fill, before[1].fill !== before[3].fill, before[0].fill !== before[1].fill, before[2].fill === before[3].fill], [[[false, null], [false, null], [false, null], [false, null]], true, true, true, true], scheme + ': four tiles without a mark: two that their cover fills, each in its colour, one with a band and one plain')
      await d.card(yellow).focus()
      await d.press('Control+a')
      await see(p, 'ids', [], four, scheme + ': Ctrl+A selects the four')
      await d.card(yellow).hover()
      const after = await paint()
      t.eq([after[0].fill, after[1].fill], [before[0].fill, before[1].fill], 'X10: ' + scheme + ': a selected tile that its cover fills keeps the colour of its cover')
      t.eq([after[2].fill !== before[2].fill, after[3].fill !== before[3].fill, after[2].fill === after[3].fill], [true, true, true], scheme + ': a tile with a band and a plain tile are tinted')
      t.eq(after.map((look) => [look.tick, look.ring !== null]), [[true, true], [true, true], [true, true], [true, true]], 'X10: ' + scheme + ': each of the four has the ring and the tick in its corner, the filled ones too')
      t.eq([after[0].ring, after[1].ring], [after[0].text, after[1].text], 'X10: ' + scheme + ': on a filled tile the ring is in the colour of the text of the tile')
      const rings = after.map((look) => (look.ring ? Math.round(contrast(look.ring, look.fill) * 10) / 10 : 0))
      t.ok(rings.every((ratio) => ratio >= 3), 'X10: ' + scheme + ': the ring stands out from the tile it is drawn on, 3 to 1 or more, on every one of the four', JSON.stringify(rings))
      t.eq(after.map((look) => look.edit === look.fill), [true, true, true, true], 'X10: ' + scheme + ': the quick-edit button of a selected tile is in the colour of its tile, the filled ones too', JSON.stringify(after.map((look) => [look.edit, look.fill])))
      const signs = after.map((look) => Math.round(contrast(look.sign, look.edit) * 10) / 10)
      t.ok(signs.every((ratio) => ratio >= 3), 'X10: ' + scheme + ': and its sign can be read on it, 3 to 1 or more', JSON.stringify(signs))
      const ticks = [bare, await ringOf(plain), await ringOf(band), await ringOf(blue)]
      t.ok(ticks.every((ratio) => ratio >= 3), 'X10: ' + scheme + ': the ring of the tick of a card that is not done stands out from its tile, 3 to 1 or more: on a plain tile that is not selected, and selected on the tint, under a band and on a filled tile', JSON.stringify(ticks))
      await shot(p, 'x10-covers-' + scheme)
    })
  }

  // ---- three sizes: the mark, the bar and what it must not cover ----
  for (const [width, height, scheme] of [[2560, 1285, 'dark'], [1280, 800, 'light'], [360, 740, 'dark']]) {
    await scenario('sizes ' + width, async () => {
      const touch = width < 600
      const p = await open(await b.newContext({ viewport: { width, height }, colorScheme: scheme, hasTouch: touch }), '/m8-select.html')
      const d = drive(p)
      const at = width + '×' + height + ', ' + scheme
      const tag = (name) => 'x10-' + width + '-' + name
      const freeBottom = (await S(p, 'rect', 'canvas')).bottom
      if (touch) {
        await d.card(ids.t1).locator(q('card-menu')).tap()
        await shot(p, tag('1-card-menu'))
        await d.T('card-menu-select').tap()
        await d.card(ids.t3).tap()
        await d.card(ids.l[29]).scrollIntoViewIfNeeded()
        await d.card(ids.l[29]).tap()
      } else {
        await d.ctrl(ids.t1)
        await d.ctrl(ids.t3)
        await d.ctrl(ids.l[29])
      }
      t.eq(await S(p, 'ids'), [ids.t1, ids.t3, ids.l[29]], at + ': three cards are selected, the last card of the long list among them')
      // the mark: a ring and a tick in a corner, not a colour alone
      const look = await inPage(p, (list) => list.map((id) => {
        const cs = getComputedStyle(document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'))
        return [cs.backgroundImage.includes('gradient'), cs.boxShadow.includes('inset')]
      }), [ids.t1, ids.t2])
      t.eq(look, [[true, true], [false, false]], 'X10: ' + at + ': a selected tile has a ring and a tick drawn in its corner, another tile neither')
      // the bar: in view, centred, above the toasts, and nothing of a list under it
      await step(p, at + ': "Mark done"', () => (touch ? d.T('select-done').tap() : d.T('select-done').click()), ['local:Mark 3 cards done'])
      await settled(p)
      await d.card(ids.l[29]).scrollIntoViewIfNeeded()
      const bar = await S(p, 'rect', 'select-bar')
      const toast = await S(p, 'rect', 'toast')
      const canvas = await S(p, 'rect', 'canvas')
      const last = await S(p, 'rect', 'card-tile', ids.l[29])
      const addLong = await S(p, 'within', ids.long, 'composer-open')
      const addShort = await S(p, 'within', ids.doing, 'composer-open')
      t.ok(bar.left >= 0 && bar.right <= width && bar.bottom <= height && Math.abs((bar.left + bar.right) / 2 - width / 2) <= 1, 'X10: ' + at + ': the bar is in view, at the bottom centre', JSON.stringify(bar))
      t.ok(toast && toast.top >= bar.bottom && toast.bottom <= height, 'X10: ' + at + ': the toast of an action comes up under the bar: they do not cover each other', JSON.stringify([bar, toast]))
      t.ok(canvas.bottom <= bar.top && canvas.bottom < freeBottom, 'X10: ' + at + ': the canvas ends above the bar (it got room at its foot)', JSON.stringify([canvas, bar, freeBottom]))
      t.ok(last && last.bottom <= bar.top, 'X10: ' + at + ': the last card of a long list can be seen above the bar', JSON.stringify([last, bar]))
      await inPage(p, (id) => document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="composer-open"]').scrollIntoView({ block: 'nearest' }), ids.long)
      const addLongNow = await S(p, 'within', ids.long, 'composer-open')
      t.ok(addLongNow && addLongNow.bottom <= bar.top, 'X10: ' + at + ': so can "Add a card" of the long list', JSON.stringify([addLong, addLongNow, bar]))
      if (touch) await d.list(ids.doing).scrollIntoViewIfNeeded()
      const addShortNow = await S(p, 'within', ids.doing, 'composer-open')
      t.ok(addShortNow && addShortNow.bottom <= bar.top, 'X10: ' + at + ': and "Add a card" of a short list', JSON.stringify([addShort, addShortNow, bar]))
      if (touch) await d.list(ids.todo).scrollIntoViewIfNeeded()
      await shot(p, tag('2-selected-bar-toast'))
      const press = (name) => (touch ? d.T(name).tap() : d.T(name).click())
      for (const [button, pop, name] of [['select-move', 'select-move-pop', '3-move'], ['select-labels', 'select-labels-pop', '4-labels'], ['select-members', 'select-members-pop', '5-members'], ['select-due', 'select-due-pop', '6-due']]) {
        await press(button)
        await see(p, 'count', [pop], 1, at + ': ' + button + ' opens its picker')
        await settled(p)
        const box = await S(p, 'rect', pop)
        t.ok(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height, 'X10: ' + at + ': the picker of ' + button + ' lies within the page', JSON.stringify(box))
        const from = await S(p, 'rect', button)
        t.ok(box.bottom <= from.top, 'X10: ' + at + ': the picker of ' + button + ' opens above its button, where neither the rest of the bar nor the toast under it covers it', JSON.stringify([box, from]))
        await shot(p, tag(name))
        await press(button)
        await see(p, 'count', [pop], 0, at + ': the same button closes it')
      }
      if (!touch) {
        await d.card(ids.t1).focus()
        await d.press('?')
        await see(p, 'count', ['shortcuts'], 1, at + ': the sheet of shortcuts')
        await p.locator(q('shortcut-group') + '[data-group="select"]').scrollIntoViewIfNeeded()
        await shot(p, tag('7-shortcuts'))
        await d.press('Escape')
        await d.cardMenu(ids.t3)
        await see(p, 'count', ['card-menu-selected'], 1, at + ': the card menu of a selected card')
        await shot(p, tag('1-card-menu'))
        await d.press('Escape')
      }
      await step(p, at + ': "Archive"', () => press('select-archive'), ['local:Archive 3 cards'])
      await see(p, 'bar', [], null, at + ': the bar is gone')
      t.eq((await S(p, 'rect', 'canvas')).bottom, freeBottom, 'X10: ' + at + ': and the canvas has its whole height again')
      await shot(p, tag('8-archived'))
    })
  }

  // ---- 2,000 cards ----
  await scenario('2,000 cards', async () => {
    const big = bigFixture()
    b.server.put('/m8-select-big.html', big.text)
    const p = await open(await wide(), '/m8-select-big.html')
    const d = drive(p)
    const g = big.ids
    await inPage(p, () => {
      // by the clock of the page: from the key or the click to the answer
      window.__m = { t0: 0, selected: [], wrote: [] }
      document.addEventListener('keydown', () => (window.__m.t0 = performance.now()), true)
      document.addEventListener('click', () => (window.__m.t0 = performance.now()), true)
      window.__ctx.selection.onChange((list) => window.__m.selected.push([list.length, Math.round(performance.now() - window.__m.t0)]))
      window.planfile.on('change', (e) => window.__m.wrote.push([e.label, Math.round(performance.now() - window.__m.t0)]))
    })
    await d.card(g.cards[0]).focus()
    await d.press('Control+a')
    t.eq((await S(p, 'ids')).length, 1000, 'Ctrl+A on a card of a list of a thousand selects the thousand')
    await d.press('Control+a')
    const all = await S(p, 'ids')
    t.eq([all.length, all[0], all[1999], await S(p, 'text', 'select-count'), (await S(p, 'marked')).length], [2000, g.cards[0], g.cards[1999], '2000 cards selected', 2000], 'X10: a second Ctrl+A selects the 2,000 cards of the board, in board order, each marked')
    const selecting = await inPage(p, () => window.__m.selected)
    t.ok(selecting.every(([, ms]) => ms < 500), 'X10: selecting 2,000 cards takes well under a second by the clock of the page', JSON.stringify(selecting))
    const took = []
    for (let round = 0; round < 3 && !(took.length && Math.min(...took) < 1000); round++) {
      if (round) await step(p, 'Undo, to move them once more', () => d.press('Control+z'), ['undo:Move 2000 cards'])
      await d.T('select-move').click()
      await d.T('select-move-list').selectOption(g.c)
      await inPage(p, () => (window.__m.wrote = []))
      await step(p, 'X10: 2,000 selected cards are moved to another list in one transaction', () => d.T('select-move-go').click(), ['local:Move 2000 cards'])
      took.push((await inPage(p, () => window.__m.wrote))[0][1])
    }
    console.log('# moving 2,000 cards took ' + took.join(', ') + ' ms from the click to the end of the transaction, by the clock of the page; selecting them ' + selecting.map((x) => x[1]).join(' and ') + ' ms')
    t.ok(Math.min(...took) < 1000, 'X10: and that takes well under a second by the clock of the page', took.join(', ') + ' ms')
    const landed = await S(p, 'cards', g.c)
    t.eq([landed.length, landed[0], landed[999], landed[1000], landed[1999], (await S(p, 'cards', g.a)).length, (await S(p, 'ids')).length, await S(p, 'toasts')], [2000, g.cards[0], g.cards[999], g.cards[1000], g.cards[1999], 0, 2000, [['info', 'Moved 2000 cards to “C”', 'Undo']]], 'the cards lie in the list in board order, still selected, and a toast says so')
    await step(p, 'X10: one Undo takes the 2,000 back', () => d.press('Control+z'), ['undo:Move 2000 cards'])
    t.eq([(await S(p, 'cards', g.a)).length, (await S(p, 'cards', g.b)).length, (await S(p, 'cards', g.c)).length], [1000, 1000, 0], 'every card is in its list again')
  })

  // ---- what holds for the source and for every page ----
  for (const file of ['src/app/board/select.js', 'src/app/board/actions-select.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    t.eq(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval('].filter((word) => source.includes(word)), [], file + ' builds what it shows from elements and text: no markup is ever parsed')
  }
  for (const [url, p] of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning, no browser dialog')
} finally {
  await b.close()
}

console.log('# m8-select took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
