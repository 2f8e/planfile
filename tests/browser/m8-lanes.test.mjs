// M8, swimlanes and dragging several cards as one (docs/BOARD.md, "Where the extras meet"; boxes X9 and X10 of
// docs/PROGRESS.md). The board is driven the way a person drives it: real pointer moves and real keys. What a
// gesture did is read from the store (window.planfile.store), from the change events of the page, and from the page.
//
// What no gesture of the canvas can do is done from the page, and each says so where it happens:
//   - the filter is set through the board context (the filter control is another module's);
//   - the selection of cards is a stand-in of the shape docs/BOARD.md gives (the module that owns it is another
//     owner's): it is put on the context after the canvas is mounted, as the real one is, and it notes every call;
//   - a second lanes part ("kind") is a made-up one, mounted before the first paint through window.__parts;
//   - "another tab" is store.tx from the page;
//   - `put` of the canvas's own label part is listened to by wrapping it in the page (scenario "template"): the
//     canvas asks the part for it at every call.
// The board context reaches the page through one line that this file adds to mountLists (the canvas's own entry
// point) in the text of the built file it serves.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-lanes')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()

const ANCHOR = 'function mountLists(ctx) {'
const TAP = ANCHOR + '\n  window.__ctx = ctx\n  if (window.__parts) window.__parts(ctx)'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-lanes: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, TAP)

const HOSTILE = '<img src=x onerror="window.__pwned=1"> "quoted" & \'single\''

// Runs in the page before its scripts: a log of every change event, and what the tests read from the board.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const col = (id) => document.querySelector(q('list-column') + '[data-id="' + id + '"]')
  const shown = (el) => !!el && el.getClientRects().length > 0
  const idOf = (el) => el.getAttribute('data-id')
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
  const live = (r) => window.planfile.store.value(r, 'archived') !== true
  const listsNow = () => {
    const s = window.planfile.store
    const board = window.__ctx.board()
    return board ? s.children(board.id, 'list').filter(live) : []
  }
  const cardsNow = (listId) => window.planfile.store.children(listId, 'card').filter(live)
  /** The lane of a card by label, worked out here and not by the board: the first of its labels that is still there. */
  const labelOf = (card) => {
    const s = window.planfile.store
    for (const id of s.value(card, 'labels')) {
      const label = s.get(id)
      if (label && label.type === 'label') return id
    }
    return 'none'
  }
  window.__b = {
    /** The rows as they are drawn: the lanes top to bottom, what their counts say, and the tiles of every cell. */
    grid() {
      const canvas = one('canvas')
      const cells = {}
      for (const el of all('list-column', canvas)) {
        const row = (cells[idOf(el)] = {})
        for (const cell of all('lane-cell', el)) row[cell.getAttribute('data-lane')] = all('card-tile', cell).map(idOf)
      }
      return { lanes: all('lane', canvas).map((el) => el.getAttribute('data-lane')), counts: all('lane', canvas).map((el) => text(one('lane-count', el))), cells }
    },
    /**
     * The same as the store has it, grouped by label: `folded` lanes have no cells, `hidden` cards no tile (a filter).
     * `counts`: what the header of each lane says, "3", or "1 of 3" when `hidden` is given as an array.
     */
    want(folded, hidden) {
      const s = window.planfile.store
      const lanes = s.list('label').map((label) => label.id).concat('none')
      const out = (id) => !!hidden && hidden.includes(id)
      const cells = {}
      for (const list of listsNow()) {
        const row = (cells[list.id] = {})
        for (const lane of lanes) if (!(folded || []).includes(lane)) row[lane] = cardsNow(list.id).filter((card) => labelOf(card) === lane && !out(card.id)).map((card) => card.id)
      }
      const everything = listsNow().flatMap((list) => cardsNow(list.id))
      const counts = lanes.map((lane) => {
        const mine = everything.filter((card) => labelOf(card) === lane)
        return hidden ? mine.filter((card) => !out(card.id)).length + ' of ' + mine.length : String(mine.length)
      })
      return { lanes, counts, cells }
    },
    /** The canvas with no grouping: [list id, the classes of its children, its tiles in order], and what the canvas element carries. */
    plain() {
      const canvas = one('canvas')
      return {
        attrs: canvas.getAttributeNames().sort(),
        kids: Array.from(canvas.children, (el) => el.className.split(' ')[0]),
        lists: all('list-column', canvas).map((el) => [idOf(el), Array.from(el.children, (kid) => kid.className), all('card-tile', el).map(idOf)]),
        store: listsNow().map((list) => [list.id, ['pf-list-head', 'pf-cards', 'pf-list-note', 'pf-list-foot'], cardsNow(list.id).map((card) => card.id)]),
      }
    },
    lane(id) {
      const el = document.querySelector(q('lane') + '[data-lane="' + id + '"]')
      if (!el) return null
      const btn = one('lane-fold', el)
      const dot = el.querySelector('.pf-lane-dot')
      const r = el.getBoundingClientRect()
      return {
        title: text(el.querySelector('.pf-lane-name')),
        name: btn.textContent,
        expanded: btn.getAttribute('aria-expanded'),
        folded: el.hasAttribute('data-folded'),
        empty: el.hasAttribute('data-empty'),
        drop: el.hasAttribute('data-drop'),
        count: text(one('lane-count', el)),
        says: one('lane-count', el).getAttribute('aria-label'),
        color: dot.hidden ? null : dot.getAttribute('data-color'),
        top: Math.round(r.top),
        height: Math.round(r.height),
      }
    },
    /** Where the cells of a lane are: [left, top, height] in every open list, left to right. */
    row(id) {
      return all('list-column', one('canvas'))
        .map((el) => el.querySelector(q('lane-cell') + '[data-lane="' + id + '"]'))
        .filter(shown)
        .map((cell) => {
          const r = cell.getBoundingClientRect()
          return [Math.round(r.left), Math.round(r.top), Math.round(r.height)]
        })
    },
    cell(listId, lane) {
      const el = col(listId) && col(listId).querySelector(q('lane-cell') + '[data-lane="' + lane + '"]')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { shown: shown(el), empty: el.hasAttribute('data-empty'), label: el.getAttribute('aria-label'), role: el.getAttribute('role'), tiles: all('card-tile', el).map(idOf), foot: shown(one('composer-open', el)) ? 'button' : shown(one('composer', el)) ? 'composer' : 'none', height: Math.round(r.height) }
    },
    col(id) {
      const el = col(id)
      if (!el) return null
      const r = el.getBoundingClientRect()
      const head = el.querySelector('.pf-list-head').getBoundingClientRect()
      return { collapsed: el.hasAttribute('data-collapsed'), drop: el.hasAttribute('data-drop'), count: text(one('list-count', el)), over: one('list-count', el).getAttribute('data-over'), tiles: all('card-tile', el).filter(shown).length, top: Math.round(r.top), bottom: Math.round(r.bottom), headTop: Math.round(head.top), left: Math.round(r.left) }
    },
    /** The cards of a list as the store has them: [title, the names or colours of its labels]. */
    cards(listId) {
      const s = window.planfile.store
      return cardsNow(listId).map((card) => [s.value(card, 'title'), s.value(card, 'labels').map((id) => (s.get(id) ? s.value(s.get(id), 'name') || s.value(s.get(id), 'color') : '(gone)'))])
    },
    order: (listId) => cardsNow(listId).map((card) => card.id),
    labels(cardId) {
      const s = window.planfile.store
      const card = s.get(cardId)
      return card ? s.value(card, 'labels').map((id) => (s.get(id) ? s.value(s.get(id), 'name') || s.value(s.get(id), 'color') : '(gone)')) : null
    },
    where(cardId) {
      const s = window.planfile.store
      const card = s.get(cardId)
      return card ? [s.value(card, 'list'), cardsNow(s.value(card, 'list')).findIndex((one) => one.id === cardId)] : null
    },
    /** Where the gap of a card in flight is: [list id, lane, its place among the tiles that show in that cell], or 'away' when it is out of sight. */
    gap() {
      const el = document.querySelector('.pf-card[data-dragging]')
      if (!el) return null
      if (el.hasAttribute('data-away')) return 'away'
      const cell = el.closest(q('lane-cell'))
      const tiles = Array.from(el.parentNode.children).filter((tile) => !tile.hasAttribute('data-away'))
      return [idOf(el.closest(q('list-column'))), cell ? cell.getAttribute('data-lane') : null, tiles.indexOf(el)]
    },
    ghost() {
      const el = one('drag-ghost')
      if (!el) return null
      const badge = one('drag-count', el)
      return { many: el.hasAttribute('data-many'), count: badge ? badge.textContent : null, width: Math.round(el.offsetWidth), height: Math.round(el.offsetHeight), title: text(el.querySelector('.pf-card-title')), hidden: el.getAttribute('aria-hidden') }
    },
    away: () => Array.from(document.querySelectorAll('.pf-card[data-away]'), idOf),
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const owner = el.closest('[data-id]')
      const cell = el.closest(q('lane-cell')) || el.closest(q('lane'))
      return [el.getAttribute('data-test'), owner ? idOf(owner) : null, cell ? cell.getAttribute('data-lane') : null]
    },
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), text(one('toast-text', el))]),
    state: (key) => window.__ctx.state.get(key),
    button() {
      const el = one('lanes-button')
      return el ? { shown: shown(el), text: el.textContent, on: el.getAttribute('data-on'), popup: el.getAttribute('aria-haspopup'), expanded: el.getAttribute('aria-expanded') } : null
    },
    /** The rows of the menu that is open: [text, role, aria-checked]. */
    rows: (name) => Array.from(one(name) ? one(name).querySelectorAll('[role^="menuitem"]') : [], (el) => [el.textContent, el.getAttribute('role'), el.getAttribute('aria-checked')]),
    scroll() {
      const canvas = one('canvas')
      return { top: Math.round(canvas.scrollTop), max: Math.round(canvas.scrollHeight - canvas.clientHeight), left: Math.round(canvas.scrollLeft), maxLeft: Math.round(canvas.scrollWidth - canvas.clientWidth) }
    },
    count: (name) => all(name).length,
    visible: (name) => shown(one(name)),
    /** The headers of the open lists: whether the canvas calls them tall, how high each is, how far under them the first lane starts, and whether its name can be pointed at. */
    heads() {
      const boxes = all('list-column').filter((el) => !el.hasAttribute('data-collapsed')).map((el) => el.querySelector('.pf-list-head').getBoundingClientRect())
      const lane = one('lane')
      const title = lane && lane.querySelector('.pf-lane-title').getBoundingClientRect()
      const at = title && document.elementFromPoint(title.left + title.width / 2, title.top + title.height / 2)
      return { tall: one('canvas').hasAttribute('data-tall'), high: boxes.map((box) => Math.round(box.height)), clear: lane ? Math.round(lane.getBoundingClientRect().top - Math.max(...boxes.map((box) => box.bottom))) : null, onTop: !!at && !!at.closest(q('lane')) }
    },
    inView(cardId) {
      const el = document.querySelector(q('card-tile') + '[data-id="' + cardId + '"]')
      if (!el) return null
      const r = el.getBoundingClientRect()
      const c = one('canvas').getBoundingClientRect()
      return r.top >= c.top && r.bottom <= c.bottom && r.left >= c.left && r.right <= c.right
    },
  }
}

const B = (page, method, ...args) => page.evaluate(([m, a]) => window.__b[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const frames = (page, n = 2) => page.evaluate((count) => new Promise((resolve) => (function step(left) { left ? requestAnimationFrame(() => step(left - 1)) : resolve() })(count)), n)
/** Hold back every animation frame the page asks for, until window.__go() lets them run (→ how many there were). */
const hold = (page) =>
  page.evaluate(() => {
    const real = window.requestAnimationFrame
    const held = []
    window.requestAnimationFrame = (fn) => held.push(fn) + 1e9
    window.__go = () => {
      window.requestAnimationFrame = real
      delete window.__go
      for (const fn of held) real(fn)
      return held.length
    }
  })

/** Wait until __b[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__b[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await B(page, method, ...args), want, name)
}

/** Wait for the rows on the page to hold what the store holds, grouped by label, and assert that they do. */
async function rows(page, name, folded = [], hidden = null) {
  await until(page, ([f, h]) => JSON.stringify(window.__b.grid()) === JSON.stringify(window.__b.want(f, h)), [folded, hidden])
  const [got, want] = [await B(page, 'grid'), await B(page, 'want', folded, hidden)]
  t.eq(got, want, name)
  return want
}

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}
/** "Another tab": a transaction that no gesture of this page made. */
const outside = (page, fn, arg) => page.evaluate('window.planfile.store.tx("outside", (tx) => (' + fn.toString() + ')(tx, ' + JSON.stringify(arg === undefined ? null : arg) + '))')
const errors = async (page) => (await B(page, 'toasts')).filter((x) => x[0] === 'error')
const setFilter = (page, filter) => inPage(page, (f) => window.__ctx.state.set({ filter: f }), filter)
/** Group the board through the interface state, where a scenario is not about the control itself. */
const group = (page, key) =>
  inPage(page, (k) => {
    const ctx = window.__ctx
    const all = { ...(ctx.state.get('lanes') || {}) }
    if (k) all[ctx.board().id] = k
    else delete all[ctx.board().id]
    ctx.state.set({ lanes: all })
  }, key)

const pages = []
const b = await launch()

async function open(ctx, url, { init = '' } = {}) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' + init })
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
  return page
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const list = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const lane = (id) => page.locator(q('lane') + '[data-lane="' + id + '"]')
  const cell = (listId, laneId) => list(listId).locator(q('lane-cell') + '[data-lane="' + laneId + '"]')
  const box = async (locator) => {
    const found = await locator.boundingBox()
    if (!found) throw new Error('nothing to point at: ' + locator)
    return found
  }
  const center = async (locator) => {
    const r = await box(locator)
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }
  /** Points to let a card go at. Each is asked again after the card is in flight: the rows shift when the gap moves. */
  const aim = {
    /** In front of the card `id`, or with `after` behind it. */
    card: (id, after = false) => async () => {
      const r = await box(card(id))
      return { x: r.x + r.width / 2, y: after ? r.y + r.height - 3 : r.y + 3 }
    },
    /** The foot of a cell: behind its last card. */
    cell: (listId, laneId) => async () => {
      const r = await box(cell(listId, laneId))
      return { x: r.x + r.width / 2, y: r.y + r.height - 5 }
    },
    /** The header of a lane, at the place of a list. */
    header: (listId, laneId) => async () => {
      const [l, h] = [await box(list(listId).locator('.pf-list-head')), await box(lane(laneId))]
      return { x: l.x + l.width / 2, y: h.y + h.height / 2 }
    },
    /** A list (a strip, say) at the height of a lane: just under the header of that lane. */
    under: (listId, laneId) => async () => {
      const [l, h] = [await box(list(listId).locator('.pf-list-head')), await box(lane(laneId))]
      return { x: l.x + l.width / 2, y: h.y + h.height + 14 }
    },
  }
  /**
   * Press on the card `id` and travel past the drag threshold. The card is looked for once the page has painted
   * whatever was changed before (a change is painted at the next frame: a tile above that grows by a row of labels
   * would move the card away from under the pointer between the look and the press), and the card that was picked
   * up is checked: a press that met another card is an error here, not a riddle further down.
   */
  async function pick(id) {
    await frames(page, 2)
    await page.evaluate((cardId) => document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"]').scrollIntoView({ block: 'nearest', inline: 'nearest' }), id)
    const from = await center(card(id))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 5)
    await page.waitForSelector(q('drag-ghost'))
    const got = await page.evaluate(() => {
      const el = document.querySelector('.pf-card[data-dragging]')
      return el ? el.getAttribute('data-id') : null
    })
    if (got !== id) throw new Error('pressed on the card ' + id + ' and picked up ' + got)
  }
  /** Carry the card that is in flight to where `to` points (asked twice: the rows shift under the first move). */
  async function carry(to) {
    for (let i = 0; i < 3; i++) {
      const at = await to()
      await page.mouse.move(at.x, at.y)
      await frames(page, 1)
    }
  }
  /** Pick the card up, carry it, run `during`, let go. */
  async function drag(id, to, during) {
    await pick(id)
    await carry(to)
    if (during) await during()
    await page.mouse.up()
  }
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  return { T, list, card, lane, cell, box, center, aim, pick, carry, drag, press }
}

const ONLY = process.env.M8_ONLY || '' // for work on one scenario: its name, or a part of it
async function scenario(name, fn) {
  if (ONLY && !name.includes(ONLY)) return
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err).replace(/\s*\n\s*/g, ' | '))
  }
}

// ---- the fixture ----
function newStore(client) {
  let ms = Date.now() - 3600000
  let seed = 31
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  return createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client }), now, rand })
}

/**
 * Five lists (one collapsed, one empty, one with a card limit) and four labels, made in this order: Bug, Feature,
 * Docs, and one that has a colour and no name, which no card carries. Cards carry one label, several, or none.
 */
function lanesFixture() {
  const store = newStore('m8ln')
  const ids = store.tx('fixture', (tx) => {
    const board = tx.create('board', { name: 'Lanes' })
    const other = tx.create('board', { name: 'Other board' })
    const [bug, feature, docs, purple] = [['red', 'Bug'], ['blue', 'Feature'], ['green', 'Docs'], ['purple', '']].map(([color, name]) => tx.create('label', { name, color }))
    const list = (name, extra = {}) => tx.create('list', { board, name, ...extra })
    const card = (listId, title, labels = []) => tx.create('card', { list: listId, title, labels })
    const alpha = list('Alpha')
    const beta = list('Beta', { wip: 2 })
    const gamma = list('Gamma', { collapsed: true })
    const delta = list('Delta')
    const epsilon = list('Epsilon')
    const a = [card(alpha, 'a1 bug', [bug]), card(alpha, 'a2 feature', [feature]), card(alpha, 'a3 docs', [docs]), card(alpha, 'a4 plain'), card(alpha, 'a5 bug and feature', [bug, feature]), card(alpha, 'a6 feature', [feature]), card(alpha, 'a7 bug', [bug])]
    const bb = [card(beta, 'b1 bug', [bug]), card(beta, 'b2 feature', [feature]), card(beta, 'b3 plain')]
    const g = [card(gamma, 'g1 docs', [docs]), card(gamma, 'g2 feature', [feature])]
    const d = [card(delta, 'd1 feature', [feature]), card(delta, 'd2 bug', [bug]), card(delta, 'd3 plain'), card(delta, 'd4 feature and docs', [feature, docs])]
    tx.create('list', { board: other, name: 'Elsewhere' })
    // (made last, so that every id above is what it was: three members, whom no card has until a scenario says so)
    const [alice, bob, dana] = [['Alice', 'red'], ['Bob', 'blue'], ['Dana', 'green']].map(([name, color]) => tx.create('member', { name, color }))
    return { board, other, bug, feature, docs, purple, alpha, beta, gamma, delta, epsilon, a, b: bb, g, d, alice, bob, dana }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

const fx = lanesFixture()
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')
const { board, bug, feature, docs, purple, alpha, beta, gamma, delta, epsilon, alice, bob, dana } = fx.ids
const [a1, a2, a3, a4, a5, a6, a7] = fx.ids.a
const [b1, b2, b3] = fx.ids.b
const [g1, g2] = fx.ids.g
const [d1, d2, d3, d4] = fx.ids.d
const desk = { viewport: { width: 1280, height: 800 } }
const tall = { viewport: { width: 1280, height: 1500 } } // the whole board in view, rows and all: a drag needs no scrolling there

// A made-up lanes part, mounted before the first paint: lanes by the first word of the title. Its title is hostile
// text, one of its lane ids is a number, and it says "nowhere" for some cards, which is no lane of its own.
const KIND =
  'window.__kind = { lanes: null, puts: [], gone: false };' +
  'window.__parts = (ctx) => {' +
  '  const s = ctx.store;' +
  '  const part = { key: "kind", order: 5, title: ' + JSON.stringify(HOSTILE) + ',' +
  '    lanes() { if (window.__kind.lanes === "throw") throw new Error("no lanes today"); return window.__kind.lanes || [{ id: "a1", title: ' + JSON.stringify(HOSTILE) + ', color: "red" }, { id: 7, title: "Seven", color: "teal" }, { id: "rest", title: "Rest" }] },' +
  '    of(card) { const title = s.value(card, "title") || ""; return title.startsWith("a1") ? "a1" : title.startsWith("7") ? 7 : title.includes("plain") ? "nowhere" : "rest" },' +
  '    put(t, cardId, laneId) { window.__kind.puts.push([cardId, laneId, typeof t.update]); const card = t.get(cardId); t.update(cardId, { title: (laneId === "rest" ? "moved" : laneId) + " " + (s.value(card, "title") || "").replace(/^\\S+ /, "") }) },' +
  '  };' +
  '  window.__kind.part = part;' +
  '  ctx.parts.lanes.push(part);' +
  '};'

// The stand-in for the selection (docs/BOARD.md): what the canvas may read, and a note of everything it calls.
const select = (page, ids) =>
  inPage(page, (list) => {
    window.__sel = { ids: list.slice(), calls: [] }
    const note = (name) => (...args) => void window.__sel.calls.push([name, ...args])
    window.__ctx.selection = { ids: () => window.__sel.ids.slice(), has: (id) => window.__sel.ids.includes(id), toggle: note('toggle'), set: note('set'), clear: note('clear'), onChange: note('onChange') }
  }, ids)

try {
  // =================================================================================================================
  // The grouping: the "Group" control, the rows, folding, and that all of it is remembered for the board.
  // =================================================================================================================
  await scenario('group', async () => {
    b.server.put('/m8-lanes.html', fx.text)
    const page = await open(await b.newContext(desk), '/m8-lanes.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    const plain = await B(page, 'plain')
    t.eq([plain.attrs, plain.kids, plain.lists], [['class', 'data-can-open', 'data-test', 'tabindex'], ['pf-list', 'pf-list', 'pf-list', 'pf-list', 'pf-list', 'pf-newlist'], plain.store], 'with no grouping the canvas is the lists and nothing else: no rows, no cells, no style of its own')
    t.eq(await B(page, 'button'), { shown: true, text: 'Group', on: 'false', popup: 'menu', expanded: 'false' }, 'X9: a "Group" control stands in the top bar, and says that nothing is grouped')
    t.eq(await inPage(page, () => {
      const kids = Array.from(window.__ctx.slot.children, (el) => el.getAttribute('data-test'))
      return kids.indexOf('lanes-button') - kids.indexOf('filter')
    }), 1, 'it stands right next to the filter')

    // by keyboard alone: open the menu, go down to "Label", choose it
    await d.T('lanes-button').focus()
    await d.press('Enter')
    await page.waitForSelector(q('lanes-pop'))
    t.eq(await B(page, 'rows', 'lanes-pop'), [['None', 'menuitemradio', 'true'], ['Label', 'menuitemradio', 'false'], ['Members', 'menuitemradio', 'false']], 'X9: its menu offers no grouping, then one row for every lanes part there is (by label, which is of the canvas itself, and by member, of the members module); the one in force is ticked')
    await d.press('ArrowDown', 'Enter')
    await rows(page, 'X9: grouped by label, every list has one cell for each label in the order of the labels, then "No label"; a card with several labels shows once, in the lane of its first')
    t.eq([await B(page, 'state', 'lanes'), await B(page, 'count', 'lanes-pop')], [{ [board]: 'label' }, 0], 'the choice is interface state, kept for this board; the menu is closed')
    t.eq([await B(page, 'focus'), await B(page, 'button')], [['lanes-button', null, null], { shown: true, text: 'Group: Label', on: 'true', popup: 'menu', expanded: 'false' }], 'the focus is back on the control, which now says what the cards are grouped by')
    t.eq(await log(page), [], 'grouping is no change to the file: nothing was written to the store')
    t.eq([await B(page, 'lane', bug), await B(page, 'lane', purple), await B(page, 'lane', 'none')].map((lane) => [lane.title, lane.color, lane.count, lane.says, lane.expanded, lane.empty]), [['Bug', 'red', '5', '5 cards', 'true', false], ['Purple label', 'purple', '0', '0 cards', 'true', true], ['No label', null, '3', '3 cards', 'true', false]], 'X9: the header of a lane has its name, its colour and the number of its cards; a label without a name is named by its colour')

    // the layout: rows are lined up across the lists, the headers of the lists stay on top
    const tops = async (lane) => (await B(page, 'row', lane)).map((r) => r[1])
    const heights = async (lane) => (await B(page, 'row', lane)).map((r) => r[2])
    t.ok((await tops(bug)).length === 4 && new Set(await tops(bug)).size === 1 && new Set(await heights(bug)).size === 1 && new Set(await tops('none')).size === 1, 'X9: the cells of a lane start at one height in every list and are as tall as the tallest of them', JSON.stringify([await B(page, 'row', bug), await B(page, 'row', 'none')]))
    const laneTops = []
    for (const lane of [bug, feature, docs, purple, 'none']) laneTops.push((await B(page, 'lane', lane)).top, (await tops(lane))[0])
    t.ok(laneTops.every((top, i) => i === 0 || top > laneTops[i - 1]), 'the lanes follow one another down the board, each header above its cells', JSON.stringify(laneTops))
    t.ok((await B(page, 'cell', alpha, purple)).height <= 48 && (await B(page, 'cell', alpha, purple)).empty && (await B(page, 'cell', alpha, purple)).foot === 'button', 'X9: a lane with no card in view is slim: its cells are "Add a card" and nothing else', JSON.stringify(await B(page, 'cell', alpha, purple)))
    t.eq([(await B(page, 'cell', alpha, bug)).role, (await B(page, 'cell', alpha, bug)).label, (await B(page, 'cell', alpha, purple)).label], ['group', 'Bug', 'Purple label'], 'a cell is a group named after its lane, for a screen reader that walks the cards')
    const strip = await B(page, 'col', gamma)
    const last = (await B(page, 'row', 'none'))[0]
    t.ok(strip.collapsed && strip.tiles === 0 && strip.top <= (await B(page, 'col', alpha)).top + 1 && strip.bottom >= last[1] + last[2] - 1, 'X9: a collapsed list stays a strip, through all the lanes', JSON.stringify([strip, last]))
    t.eq([(await B(page, 'col', beta)).count, (await B(page, 'col', beta)).over, (await B(page, 'col', alpha)).count], ['3/2', 'true', '7'], 'X9: the count of a list and its card limit read as they do without lanes')

    // scrolled down, the list headers stay and the lanes go under them
    const before = [(await B(page, 'col', alpha)).headTop, (await B(page, 'lane', docs)).top]
    await page.setViewportSize({ width: 1280, height: 420 })
    await until(page, () => window.__b.scroll().max > 200)
    await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollTop = 200))
    await until(page, () => window.__b.scroll().top === 200)
    const after = [(await B(page, 'col', alpha)).headTop, (await B(page, 'lane', docs)).top]
    t.eq([after[0], after[1]], [before[0], before[1] - 200], 'X9: the board scrolls up and down under the headers of the lists, which stay where they are')
    const cover = await inPage(page, (id) => {
      const head = document.querySelector('[data-test="list-column"][data-id="' + id + '"] .pf-list-head').getBoundingClientRect()
      const top = document.elementFromPoint(head.left + 30, head.top + head.height / 2)
      return !!top.closest('.pf-list-head')
    }, alpha)
    t.ok(cover, 'and lie over what scrolls under them')
    await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollTop = 0))
    await page.setViewportSize({ width: 1280, height: 800 })
    await until(page, () => window.__b.scroll().top === 0)

    // folding, by keyboard alone
    await d.lane(feature).locator(q('lane-fold')).focus()
    await d.press('Enter')
    await rows(page, 'X9: a folded lane has no cells in any list: its cards are out of sight, and its header still counts them', [feature])
    t.eq([(await B(page, 'lane', feature)).expanded, (await B(page, 'lane', feature)).count, await B(page, 'focus'), await B(page, 'state', 'lanesFolded')], ['false', '6', ['lane-fold', null, feature], { [board]: ['label:' + feature] }], 'the button of the header says that the lane is folded and keeps the focus; which lanes are folded is interface state of this board')
    t.ok((await B(page, 'lane', docs)).top - (await B(page, 'lane', feature)).top <= 56, 'a folded lane is its header and nothing else', JSON.stringify([await B(page, 'lane', feature), await B(page, 'lane', docs)]))
    await page.reload()
    await page.waitForSelector(q('lane'))
    await rows(page, 'X9: after a reload the board is grouped as it was, and the folded lane is still folded', [feature])
    t.eq(await B(page, 'button'), { shown: true, text: 'Group: Label', on: 'true', popup: 'menu', expanded: 'false' }, 'and the control says so')
    await d.lane(feature).locator(q('lane-fold')).focus()
    await d.press('Space')
    await rows(page, 'pressed again, the lane unfolds')
    t.eq(await B(page, 'state', 'lanesFolded'), { [board]: [] }, 'and is no longer remembered as folded')

    // another board is not grouped: the choice is per board
    await inPage(page, (id) => window.__ctx.state.set({ boardId: id }), fx.ids.other)
    await until(page, () => window.__b.button().text === 'Group' && window.__b.count('lane') === 0)
    t.eq([(await B(page, 'button')).text, await B(page, 'count', 'lane'), await B(page, 'count', 'lane-cell')], ['Group', 0, 0], 'X9: the grouping belongs to its board: another board of the workspace is not grouped')
    await inPage(page, (id) => window.__ctx.state.set({ boardId: id }), board)
    await rows(page, 'back on the first board the rows are there again')

    // and off again: the canvas is what it was
    await d.T('lanes-button').click()
    await page.waitForSelector(q('lanes-pop'))
    t.eq(await B(page, 'rows', 'lanes-pop'), [['None', 'menuitemradio', 'false'], ['Label', 'menuitemradio', 'true'], ['Members', 'menuitemradio', 'false']], 'the menu ticks the grouping in force')
    await page.locator(q('lanes-by-none')).click()
    await until(page, () => window.__b.count('lane') === 0)
    const back = await B(page, 'plain')
    t.eq([back.attrs, back.kids, back.lists], [plain.attrs, plain.kids, back.store], 'X9: with "None" the canvas is again the lists and nothing else, element for element')
    t.eq([await B(page, 'state', 'lanes'), await log(page), await errors(page)], [{}, [], []], 'nothing is remembered for the board any more; none of this wrote to the store or raised an error')
  })

  // =================================================================================================================
  // Cards in lanes: "Add a card" in a lane, dragging across lanes, the labels a drop gives and takes.
  // =================================================================================================================
  await scenario('cards', async () => {
    b.server.put('/m8-lanes-cards.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-cards.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await rows(page, 'the board is grouped by label')
    await log(page)

    // ---- "Add a card" in a lane ----
    await d.cell(beta, docs).locator(q('composer-open')).click()
    t.eq(await B(page, 'focus'), ['composer-input', beta, docs], 'X9: every cell has its own "Add a card": the composer opens in that cell')
    await page.keyboard.type('typed in docs')
    await d.press('Enter')
    await until(page, (id) => window.__b.cards(id).length === 4, beta)
    t.eq([(await B(page, 'cards', beta))[3], await log(page)], [['typed in docs', ['Docs']], ['local:Add card']], 'X9: a card typed there is made in that lane: it has the label of the lane, from the one transaction that makes it')
    await rows(page, 'and stands in the cell it was typed in')
    t.eq(await B(page, 'focus'), ['composer-input', beta, docs], 'the composer stays open in its cell for the next card')
    await inPage(page, () => {
      const data = new DataTransfer()
      data.setData('text/plain', 'pasted one\npasted two')
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await until(page, (id) => window.__b.cards(id).length === 6, beta)
    t.eq([(await B(page, 'cards', beta)).slice(4), await log(page)], [[['pasted one', ['Docs']], ['pasted two', ['Docs']]], ['local:Add 2 cards']], 'several lines pasted there are several cards of that lane, in one transaction')
    await d.press('Escape')
    await d.press('Control+z')
    await until(page, (id) => window.__b.cards(id).length === 4, beta)
    await d.press('Control+z')
    await until(page, (id) => window.__b.cards(id).length === 3, beta)
    t.eq([(await B(page, 'cards', beta)).length, await log(page)], [3, ['undo:Add 2 cards', 'undo:Add card']], 'X9: one Undo takes such a card back, label and all')
    await rows(page, 'and the rows are what they were')

    // by keyboard alone: "n" on a card opens the composer of that card's lane
    await d.card(a3).focus()
    await d.press('n')
    await see(page, 'focus', [], ['composer-input', alpha, docs], 'X9: by keyboard, "n" on a card opens "Add a card" in the lane of that card')
    await page.keyboard.type('by keyboard')
    await d.press('Enter', 'Escape')
    await until(page, (id) => window.__b.cards(id).length === 8, alpha)
    t.eq([(await B(page, 'cards', alpha))[7], await log(page), await B(page, 'focus')], [['by keyboard', ['Docs']], ['local:Add card'], ['composer-open', alpha, docs]], 'the card is made in that lane; Escape closes the composer and the focus is on "Add a card" of that cell')
    await d.cell(alpha, 'none').locator(q('composer-open')).click()
    await page.keyboard.type('no label at all')
    await d.press('Enter', 'Escape')
    await until(page, (id) => window.__b.cards(id).length === 9, alpha)
    t.eq([(await B(page, 'cards', alpha))[8], await log(page)], [['no label at all', []], ['local:Add card']], 'a card typed in "No label" has none')
    await d.press('Control+z', 'Control+z')
    await until(page, (id) => window.__b.cards(id).length === 7, alpha)
    await log(page)

    // ---- dragging a card to another lane ----
    await d.pick(a1)
    await d.carry(d.aim.card(a6))
    t.eq(await B(page, 'gap'), [alpha, feature, 1], 'X9: a card in flight shows its gap in the cell under the pointer: in that list, in that lane, between the cards there')
    await page.mouse.up()
    await until(page, (id) => window.__b.labels(id).join() === 'Feature', a1)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page)], [['Feature'], [a2, a3, a4, a5, a1, a6, a7], ['local:Move card']], 'X9: dropped in another lane, the card is given the label of that lane in place of the one it was shown under, and lands in its list where the cards around it in that lane are: one transaction')
    await rows(page, 'the rows show it there')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a1)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page)], [['Bug'], [a1, a2, a3, a4, a5, a6, a7], ['undo:Move card']], 'X9: one Undo takes back the move and the label together')

    // at the end of a cell: right behind its last card, whatever follows in the list
    await d.drag(a7, d.aim.cell(alpha, docs))
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a7)
    t.eq([await B(page, 'labels', a7), await B(page, 'order', alpha), await log(page)], [['Docs'], [a1, a2, a3, a7, a4, a5, a6], ['local:Move card']], 'let go at the end of a cell, the card lands right behind the last card of that cell, in front of whatever follows it in the list')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a7)
    await log(page)

    // into a cell that shows no card: the card keeps its place in its list
    await d.drag(a4, d.aim.cell(alpha, purple))
    await until(page, (id) => window.__b.labels(id).join() === 'purple', a4)
    t.eq([await B(page, 'labels', a4), await B(page, 'order', alpha), await log(page)], [['purple'], [a1, a2, a3, a4, a5, a6, a7], ['local:Move card']], 'X9: a slim lane takes a drop: the card gets its label and, with no card of that lane to stand by, keeps its place in its list')
    await rows(page, 'the card is shown in that lane')
    t.eq((await B(page, 'lane', purple)).empty, false, 'which is slim no longer')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 0, a4)
    await log(page)

    // a card that already has the label of the lane it goes to, and one with two labels that goes to "No label"
    await d.drag(a5, d.aim.card(a2))
    await until(page, (id) => window.__b.labels(id).join() === 'Feature', a5)
    t.eq([await B(page, 'labels', a5), await B(page, 'order', alpha), await log(page)], [['Feature'], [a1, a5, a2, a3, a4, a6, a7], ['local:Move card']], 'X9: a card that had the label of its new lane already loses the one it was shown under, and is then shown where it was put')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    await d.drag(a5, d.aim.card(a4))
    await until(page, (id) => window.__b.labels(id).length === 0, a5)
    t.eq([await B(page, 'labels', a5), await B(page, 'order', alpha), await log(page)], [[], [a1, a2, a3, a5, a4, a6, a7], ['undo:Move card', 'local:Move card']], 'a card with two labels dropped in "No label" loses both')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    // from an early lane to a later one, past a label the card also has: it must not stay behind in that lane
    await d.drag(a5, d.aim.cell(alpha, docs))
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a5)
    t.eq(await B(page, 'labels', a5), ['Docs'], 'a card of Bug and Feature dropped in Docs keeps neither: with Feature left it would be shown in Feature, not where it was put')
    await rows(page, 'it is shown in the lane it was dropped in')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    await log(page)

    // to another list and another lane at once
    await d.drag(a2, d.aim.card(d2))
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a2, delta])
    t.eq([await B(page, 'where', a2), await B(page, 'labels', a2), await log(page)], [[delta, 1], ['Bug'], ['local:Move card']], 'X9: a drop can change the list and the lane at once: still one transaction')
    await rows(page, 'the card is in the cell of that list and that lane')
    await d.press('Control+z')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a2, alpha])
    // into an empty cell of another list: at the end of that list
    await d.drag(a3, d.aim.cell(beta, docs))
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a3, beta])
    t.eq([await B(page, 'where', a3), await B(page, 'labels', a3)], [[beta, 3], ['Docs']], 'into a cell of another list that shows no card: at the end of that list, and it keeps its lane')
    await d.press('Control+z')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a3, alpha])
    await log(page)

    // let go where it was picked up, and Escape
    await d.drag(a6, d.aim.card(a6))
    await d.pick(a2)
    await d.carry(d.aim.cell(delta, bug))
    t.eq((await B(page, 'gap')).slice(0, 2), [delta, bug], '(the card is in flight over another list and lane)')
    await d.press('Escape')
    await page.mouse.up()
    await rows(page, 'X9: Escape puts the card back: every card is where it was')
    t.eq([await log(page), await B(page, 'labels', a2), await B(page, 'away')], [[], ['Feature'], []], 'a card let go where it was picked up, and one put back with Escape, change nothing')

    // ---- a folded lane and a collapsed list take a drop ----
    await d.lane(docs).locator(q('lane-fold')).click()
    await rows(page, 'the lane Docs is folded', [docs])
    await d.pick(a1)
    await d.carry(d.aim.header(alpha, docs))
    t.eq([await B(page, 'gap'), (await B(page, 'lane', docs)).drop, (await B(page, 'lane', bug)).drop], ['away', true, false], 'X9: over a folded lane the gap has nowhere to show: the header of the lane is marked as what takes the card')
    await page.mouse.up()
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a1)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page)], [['Docs'], [a1, a2, a3, a4, a5, a6, a7], ['local:Move card']], 'X9: dropped there, the card is put into the folded lane and keeps its place in its list: one transaction')
    await rows(page, 'it has no tile while its lane is folded, and the header of the lane counts it', [docs])
    t.eq([(await B(page, 'lane', docs)).count, (await B(page, 'lane', docs)).drop], ['3', false], 'the mark on the header is gone')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a1)
    await d.lane(docs).locator(q('lane-fold')).click()
    await rows(page, 'unfolded again')
    await log(page)
    await d.pick(a1)
    await d.carry(d.aim.under(gamma, feature))
    t.eq([await B(page, 'gap'), (await B(page, 'col', gamma)).drop, (await B(page, 'lane', feature)).drop], ['away', true, true], 'over the strip of a collapsed list the strip is marked, and the lane at that height')
    await page.mouse.up()
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a1, gamma])
    t.eq([await B(page, 'where', a1), await B(page, 'labels', a1), await log(page), (await B(page, 'col', gamma)).drop, (await B(page, 'lane', feature)).drop], [[gamma, 2], ['Feature'], ['local:Move card'], false, false], 'X9: dropped on the strip, the card goes to the end of that list and into the lane at that height')
    await d.press('Control+z')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a1, alpha])
    await log(page)

    // ---- a list is dragged as a whole column ----
    const head = await d.center(d.list(alpha).locator('.pf-list-name'))
    await page.mouse.move(head.x, head.y)
    await page.mouse.down()
    await page.mouse.move(head.x + 4, head.y + 4)
    await page.waitForSelector(q('drag-ghost'))
    t.ok((await B(page, 'ghost')).height <= 60 && (await B(page, 'ghost')).width > 200, 'X9: in lanes a list is picked up as its header alone, however tall the board is', JSON.stringify(await B(page, 'ghost')))
    const to = await d.box(d.list(delta))
    await page.mouse.move(to.x + to.width - 20, head.y + 6, { steps: 4 })
    await page.mouse.up()
    await until(page, ([id]) => window.__b.grid().cells && Object.keys(window.__b.grid().cells)[3] === id, [alpha])
    t.eq([Object.keys((await B(page, 'grid')).cells), await log(page)], [[beta, gamma, delta, alpha, epsilon], ['local:Move list']], 'X9: a list that is dragged moves as a whole column, through all the lanes: one "Move list"')
    await rows(page, 'and its cells went with it')
    await d.press('Control+z')
    await rows(page, 'undone, the column is back')
    t.eq([Object.keys((await B(page, 'grid')).cells), await errors(page), await inPage(page, () => window.__pwned)], [[alpha, beta, gamma, delta, epsilon], [], undefined], 'no error toast in all of this')
  })

  // =================================================================================================================
  // What a card lost besides the label it was shown under: said by the label part, in a toast with Undo.
  // =================================================================================================================
  await scenario('also removed', async () => {
    b.server.put('/m8-lanes-also.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-also.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await rows(page, 'the board is grouped by label')
    // "another tab" gives the label Feature a hostile name, a7 the label without a name, and a1 all four labels
    await outside(page, (tx, [label, name, seven, one, all, two]) => {
      tx.update(label, { name })
      tx.update(seven, { labels: two })
      tx.update(one, { labels: all })
    }, [feature, HOSTILE, a7, a1, [bug, feature, docs, purple], [bug, purple]])
    const drawn = await until(page, ([label, name, one, seven]) => {
      const chips = (id) => document.querySelectorAll('[data-test="card-tile"][data-id="' + id + '"] [data-test="card-label"]').length
      return window.__b.lane(label).title === name && chips(one) === 4 && chips(seven) === 2
    }, [feature, HOSTILE, a1, a7])
    t.eq([drawn, (await B(page, 'lane', feature)).title, await inPage(page, () => document.querySelectorAll('img').length)], [true, HOSTILE, 0], 'the lanes follow a change from outside: the label has its new name, as text, and the cards show their new labels')
    await log(page)
    const CUT = '“' + HOSTILE.slice(0, 30) + '…”' // a name in a list of names is cut after 30 characters
    /** The toasts that say what else came off: [kind, text, the words of its button]. */
    const said = () =>
      inPage(page, () =>
        Array.from(document.querySelectorAll('[data-test="toast"]'))
          .map((el) => [el.getAttribute('data-kind'), el.querySelector('[data-test="toast-text"]').textContent, (el.querySelector('[data-test="toast-action"]') || { textContent: null }).textContent])
          .filter((x) => x[1].startsWith('Also removed')),
      )
    const comes = (text) => until(page, (want) => Array.from(document.querySelectorAll('[data-test="toast-text"]')).some((el) => el.textContent === want), text)
    const gone = () => until(page, () => !Array.from(document.querySelectorAll('[data-test="toast-text"]')).some((el) => el.textContent.startsWith('Also removed')))
    const undoInToast = () => page.locator(q('toast')).filter({ hasText: 'Also removed' }).locator(q('toast-action')).click()
    const unharmed = () => inPage(page, () => [window.__pwned === undefined, document.querySelectorAll('img').length])

    // ---- one card, by the pointer ----
    const one = 'Also removed the label ' + CUT + ' from this card.'
    await d.drag(a5, d.aim.cell(alpha, docs))
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a5)
    t.eq([await comes(one), await said(), await B(page, 'labels', a5), await log(page), await unharmed()], [true, [['info', one, 'Undo']], ['Docs'], ['local:Move card'], [true, 0]], 'X9: a card of Bug and Feature dropped in Docs lost Feature too, which nobody saw go: one toast says so and offers Undo. The name of the label is text, cut where it is long')
    await undoInToast()
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    t.eq([await gone(), await B(page, 'labels', a5), await B(page, 'order', alpha), await log(page)], [true, ['Bug', HOSTILE], [a1, a2, a3, a4, a5, a6, a7], ['undo:Move card']], 'X9: a click on Undo in that toast takes the whole step back, the move and both labels: one undo, and the toast is gone')
    await rows(page, 'the card is back in its lane')

    // only the label it was shown under comes off: there is nothing more to say
    await d.drag(a5, d.aim.card(a2))
    await until(page, ([id, want]) => window.__b.labels(id).join() === want, [a5, HOSTILE])
    await frames(page, 4)
    t.eq([await said(), await log(page)], [[], ['local:Move card']], 'X9: a card that lost only the label it was shown under (Bug and Feature, dropped in Feature): nothing more is said')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    await log(page)

    // a label without a name is called as its lane is; several are listed
    const nameless = 'Also removed the label “Purple label” from this card.'
    await d.drag(a7, d.aim.cell(alpha, 'none'))
    await until(page, (id) => window.__b.labels(id).length === 0, a7)
    t.eq([await comes(nameless), await said(), await log(page)], [true, [['info', nameless, 'Undo']], ['local:Move card']], 'dropped in "No label", a card loses all its labels; a label without a name is called what its lane is called')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a7)
    t.eq([await gone(), await log(page)], [true, ['undo:Move card']], 'Ctrl+Z takes the step back as well, and the toast goes with it')
    const three = 'Also removed the labels ' + CUT + ', “Docs” and “Purple label” from this card.'
    await d.drag(a1, d.aim.cell(alpha, 'none'))
    await until(page, (id) => window.__b.labels(id).length === 0, a1)
    t.eq([await comes(three), await said(), await unharmed()], [true, [['info', three, 'Undo']], [true, 0]], 'three labels besides the one it was shown under: all three are named, the last after "and"')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 4, a1)
    await gone()
    await log(page)

    // ---- by keyboard alone: Shift+Down across the edge of a lane, past a folded one ----
    await d.lane(feature).locator(q('lane-fold')).focus()
    await d.press('Enter')
    await rows(page, 'the lane Feature is folded (by the keyboard)', [feature])
    await d.card(a5).focus()
    await d.press('Shift+ArrowDown')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a1, a2, a3, a4, a6, a7, a5].join()])
    // (the second key is pressed once the page shows the first move: the card is the last of its cell and has the focus)
    await until(page, ([list, lane, id]) => {
      const tiles = document.querySelectorAll('[data-test="list-column"][data-id="' + list + '"] [data-test="lane-cell"][data-lane="' + lane + '"] [data-test="card-tile"]')
      return tiles.length === 3 && tiles[2].getAttribute('data-id') === id && document.activeElement === tiles[2]
    }, [alpha, bug, a5])
    await d.press('Shift+ArrowDown')
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a5)
    t.eq([await comes(one), await said(), await B(page, 'labels', a5), await log(page), (await B(page, 'focus')).slice(0, 2)], [true, [['info', one, 'Undo']], ['Docs'], ['local:Move card', 'local:Move card'], ['card-tile', a5]], 'X9: by keyboard alone: Shift+Down at the edge of the lane Bug takes the card past the folded lane Feature into Docs, and the toast says that Feature came off too')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    t.eq([await gone(), await B(page, 'labels', a5), await log(page)], [true, ['Bug', HOSTILE], ['undo:Move card']], 'X9: one Ctrl+Z takes that step back, labels and all')

    // another change made here before the toast is up: Undo would not mean the step any more
    const made = await inPage(page, async ([card, list, other]) => {
      const ok = await window.__ctx.lists.carry(card, list, 1)
      window.planfile.store.tx('Something else', (tx) => void tx.update(other, { title: 'a4 plain, renamed' }))
      return ok
    }, [a5, alpha, a4])
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a5)
    await frames(page, 4)
    t.eq([made, await said(), await B(page, 'labels', a5), await log(page)], [true, [], ['Docs'], ['local:Move card', 'local:Something else']], 'X9: when another change was made here before the toast came up, its Undo would not mean that step any more: nothing is said')
    await d.press('Control+z', 'Control+z', 'Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a1, a2, a3, a4, a5, a6, a7].join()])
    await d.lane(feature).locator(q('lane-fold')).click()
    await rows(page, 'all of it undone, and the lane unfolded')
    await log(page)

    // ---- several cards in one step: one toast, which counts the cards ----
    await select(page, [a1, a2, a5, d4])
    const many = 'Also removed other labels from 3 cards.'
    await d.drag(a2, d.aim.cell(alpha, 'none'))
    await until(page, (ids) => ids.every((id) => window.__b.labels(id).length === 0), [a1, a2, a5, d4])
    t.eq([await comes(many), await said(), await log(page), await B(page, 'where', d4).then((at) => at[0])], [true, [['info', many, 'Undo']], ['local:Move 4 cards'], alpha], 'X10: four selected cards dropped in "No label" as one, three of which lost more than the label they were shown under: ONE toast, which counts those cards')
    await undoInToast()
    await until(page, (id) => window.__b.labels(id).length === 4, a1)
    t.eq([await gone(), await B(page, 'labels', a1), await B(page, 'labels', a2), await B(page, 'labels', a5), await B(page, 'labels', d4), await B(page, 'where', d4).then((at) => at[0]), await log(page)], [true, ['Bug', HOSTILE, 'Docs', 'purple'], [HOSTILE], ['Bug', HOSTILE], [HOSTILE, 'Docs'], delta, ['undo:Move 4 cards']], 'X10: a click on Undo in it takes the whole step back: every card has its labels and its list again. One undo')
    await select(page, [a2, a5])
    const single = 'Also removed other labels from 1 card.'
    await d.drag(a2, d.aim.cell(alpha, 'none'))
    await until(page, (ids) => ids.every((id) => window.__b.labels(id).length === 0), [a2, a5])
    t.eq([await comes(single), await said(), await log(page)], [true, [['info', single, 'Undo']], ['local:Move 2 cards']], 'two cards in one step, one of which lost a label besides: the toast counts the one card, for "this card" would not say which')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).length === 2, a5)
    await gone()
    t.eq([await errors(page), await unharmed(), page.dialogs], [[], [true, 0], []], 'no error toast and no dialog in all of this; nothing of the hostile name ran')
  })

  // =================================================================================================================
  // Lanes by member: the part of the members module (src/app/board/members.js), drawn and moved by this canvas.
  // =================================================================================================================
  await scenario('by member', async () => {
    b.server.put('/m8-lanes-members.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-members.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    const whose = (id) => inPage(page, (card) => window.planfile.store.value(window.planfile.store.get(card), 'assignees'), id)
    /** Wait until the page shows the card in that cell (a change is painted at the next frame). */
    const lands = (cardId, listId, laneId) => until(page, ([c, l, lane]) => !!document.querySelector('[data-test="list-column"][data-id="' + l + '"] [data-test="lane-cell"][data-lane="' + lane + '"] [data-test="card-tile"][data-id="' + c + '"]'), [cardId, listId, laneId])
    const inCell = (listId, laneId) => inPage(page, ([l, lane]) => Array.from(document.querySelectorAll('[data-test="list-column"][data-id="' + l + '"] [data-test="lane-cell"][data-lane="' + lane + '"] [data-test="card-tile"]'), (el) => el.getAttribute('data-id')), [listId, laneId])
    // "another tab" gives a1 to Alice and Dana, a2 to Bob, a3 to Dana
    await outside(page, (tx, [one, two, three, a, bb, dd]) => {
      tx.update(one, { assignees: [a, dd] })
      tx.update(two, { assignees: [bb] })
      tx.update(three, { assignees: [dd] })
    }, [a1, a2, a3, alice, bob, dana])
    await group(page, 'member')
    await lands(a1, alpha, alice)
    const lanes = await inPage(page, () => Array.from(document.querySelectorAll('[data-test="lane"]'), (el) => [el.getAttribute('data-lane'), el.querySelector('.pf-lane-name').textContent, el.querySelector('[data-test="lane-count"]').textContent]))
    t.eq([alice < bob && bob < dana, await inPage(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes')), (await B(page, 'button')).text, lanes], [true, 'member', 'Group: Members', [[alice, 'Alice', '1'], [bob, 'Bob', '1'], [dana, 'Dana', '1'], ['none', 'No members', '13']]], 'X9: grouped by member, the board has a lane for every member, in their order, then "No members"; each counts its cards, and a card of two members is counted once')
    t.eq([await inCell(alpha, alice), await inCell(alpha, bob), await inCell(alpha, dana), await inCell(alpha, 'none')], [[a1], [a2], [a3], [a4, a5, a6, a7]], 'X9: a card is shown once, in the lane of its first member')
    await log(page)

    // a card of Alice and Dana, dragged from the lane of Alice into the lane of Bob
    await d.drag(a1, d.aim.cell(alpha, bob))
    t.eq([await lands(a1, alpha, bob) && (await whose(a1)), await inCell(alpha, bob), await B(page, 'order', alpha), await log(page)], [[bob, dana], [a2, a1], [a2, a1, a3, a4, a5, a6, a7], ['local:Move card']], 'X9: a card of Alice and Dana dragged from the lane of Alice into the lane of Bob is Bob’s and Dana’s (the part of the members module puts it, handed the transaction of the move): it lands behind the card of that cell, in one "Move card"')
    await d.press('Control+z')
    t.eq([await lands(a1, alpha, alice) && (await whose(a1)), await B(page, 'order', alpha), await log(page)], [[alice, dana], [a1, a2, a3, a4, a5, a6, a7], ['undo:Move card']], 'X9: one Undo takes back the move and the members together')

    // a card typed in a lane is that member's, from the transaction that makes it
    await d.cell(beta, dana).locator(q('composer-open')).click()
    await page.keyboard.type('for Dana')
    await d.press('Enter', 'Escape')
    await until(page, (id) => window.__b.cards(id).length === 4, beta)
    const made = (await B(page, 'order', beta))[3]
    t.eq([await lands(made, beta, dana) && (await whose(made)), await inCell(beta, dana), await log(page)], [[dana], [made], ['local:Add card']], 'X9: a card typed in the lane of Dana is hers, from the one transaction that makes it')
    await d.press('Control+z')
    await until(page, (id) => window.__b.cards(id).length === 3, beta)
    await log(page)

    // by keyboard alone: Shift+Down across the edge of the lane
    await d.card(a2).focus()
    await d.press('Shift+ArrowDown')
    t.eq([await lands(a2, alpha, dana) && (await whose(a2)), await inCell(alpha, dana), await log(page), (await B(page, 'focus')).slice(0, 2)], [[dana], [a2, a3], ['local:Move card'], ['card-tile', a2]], 'X9: by keyboard alone: Shift+Down at the edge of the lane of Bob takes his card into the lane of Dana, in front of the card there: it is hers, in one "Move card", and keeps the focus')
    await d.press('Control+z')
    await lands(a2, alpha, bob)
    await log(page)

    // into "No members"
    await d.drag(a3, d.aim.card(a4))
    t.eq([await lands(a3, alpha, 'none') && (await whose(a3)), (await inCell(alpha, 'none'))[0], await log(page)], [[], a3, ['local:Move card']], 'X9: dropped in "No members", the card has nobody')
    await d.press('Control+z')
    await lands(a3, alpha, dana)
    t.eq([await errors(page), page.dialogs], [[], []], 'no error toast and no dialog in all of this')
  })

  // =================================================================================================================
  // The keyboard in lanes: the arrows walk on from lane to lane, Shift with an arrow carries the card across.
  // =================================================================================================================
  await scenario('keys', async () => {
    b.server.put('/m8-lanes-keys.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-keys.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await rows(page, 'the board is grouped by label')
    await log(page)
    const walk = async (key, times) => {
      const seen = []
      for (let i = 0; i < times; i++) {
        await d.press(key)
        seen.push((await B(page, 'focus'))[1])
      }
      return seen
    }
    await d.card(a1).focus()
    t.eq(await walk('ArrowDown', 7), [a5, a7, a2, a6, a3, a4, a4], 'X9: Down goes through the cards of a lane and on into the next lane of that list, to the last card of the list')
    t.eq(await walk('ArrowUp', 7), [a3, a6, a2, a7, a5, a1, a1], 'X9: Up goes back the same way, lane by lane')
    await d.card(a2).focus()
    await d.press('ArrowRight')
    t.eq(await B(page, 'focus'), ['card-tile', b2, feature], 'Right lands on the card at that height in the next list: in lanes, the card of the same lane')
    await d.cell(alpha, feature).locator(q('composer-open')).focus()
    await d.press('ArrowUp')
    t.eq(await B(page, 'focus'), ['card-tile', a6, feature], 'from "Add a card" of a cell, Up is the last card of that cell')
    await d.cell(alpha, feature).locator(q('composer-open')).focus()
    await d.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['card-tile', a3, docs], 'and Down the first card of the next lane')
    await d.list(epsilon).locator(q('list-name')).focus()
    await d.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['composer-open', epsilon, bug], 'in a list without cards, Down from its name is the first "Add a card"')

    // Shift with Up and Down
    await d.card(a1).focus()
    await d.press('Shift+ArrowDown')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a2, a3, a4, a5, a1, a6, a7].join()])
    t.eq([await B(page, 'order', alpha), await B(page, 'labels', a1), await log(page), await B(page, 'focus')], [[a2, a3, a4, a5, a1, a6, a7], ['Bug'], ['local:Move card'], ['card-tile', a1, bug]], 'X9: Shift+Down moves the card one place down in its lane, past the cards of other lanes that lie between in the list; it keeps its lane and the focus')
    await d.press('Shift+ArrowDown')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a2, a3, a4, a5, a6, a7, a1].join()])
    await rows(page, 'it is the last card of its lane now')
    await log(page)
    await d.press('Shift+ArrowDown')
    await until(page, (id) => window.__b.labels(id).join() === 'Feature', a1)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page)], [['Feature'], [a1, a2, a3, a4, a5, a6, a7], ['local:Move card']], 'X9: at the lower edge of its lane, Shift+Down carries the card into the next lane: it gets that label and stands in front of the first card there, in one transaction')
    await rows(page, 'the rows show it at the top of the next lane')
    await until(page, ([id, lane]) => JSON.stringify(window.__b.focus()) === JSON.stringify(['card-tile', id, lane]), [a1, feature])
    t.eq(await B(page, 'focus'), ['card-tile', a1, feature], 'the focus goes with the card into its new lane')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a1)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page)], [['Bug'], [a2, a3, a4, a5, a6, a7, a1], ['undo:Move card']], 'X9: one Undo takes that step back, the label with it')
    await d.card(a2).focus()
    await d.press('Shift+ArrowUp')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a2)
    await until(page, ([id, lane]) => JSON.stringify(window.__b.focus()) === JSON.stringify(['card-tile', id, lane]), [a2, bug])
    t.eq([await B(page, 'labels', a2), await B(page, 'order', alpha), await log(page), await B(page, 'focus')], [['Bug'], [a3, a4, a5, a6, a7, a1, a2], ['local:Move card'], ['card-tile', a2, bug]], 'X9: at the upper edge, Shift+Up carries it into the lane above, behind the last card there')
    await d.press('Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a3, a4, a2, a5, a6, a7, a1].join()])
    t.eq([await B(page, 'order', alpha), await log(page)], [[a3, a4, a2, a5, a6, a7, a1], ['local:Move card', 'local:Move card', 'local:Move card']], 'three more steps up take it to the top of that lane, one transaction each; the cards of other lanes that stand before it in the list stay there')
    await d.press('Shift+ArrowUp')
    await frames(page, 3)
    t.eq([await B(page, 'order', alpha), await B(page, 'labels', a2), await log(page), await errors(page)], [[a3, a4, a2, a5, a6, a7, a1], ['Bug'], [], []], 'X9: at the top of the first lane Shift+Up does nothing, and says nothing')

    // into a lane that shows no card in this list, and past a folded lane
    await d.card(a3).focus()
    await d.press('Shift+ArrowDown')
    await until(page, (id) => window.__b.labels(id).join() === 'purple', a3)
    await until(page, ([id, lane]) => JSON.stringify(window.__b.focus()) === JSON.stringify(['card-tile', id, lane]), [a3, purple])
    t.eq([await B(page, 'labels', a3), await B(page, 'order', alpha), await log(page), await B(page, 'focus')], [['purple'], [a3, a4, a2, a5, a6, a7, a1], ['local:Move card'], ['card-tile', a3, purple]], 'into a lane that shows no card in this list the card keeps its place in the list: only its lane changes')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a3)
    await d.lane(purple).locator(q('lane-fold')).click()
    await rows(page, 'the purple lane is folded', [purple])
    await log(page)
    await d.card(a3).focus()
    await d.press('Shift+ArrowDown')
    await until(page, (id) => window.__b.labels(id).length === 0, a3)
    t.eq([await B(page, 'labels', a3), await B(page, 'order', alpha), await log(page)], [[], [a3, a4, a2, a5, a6, a7, a1], ['local:Move card']], 'X9: a folded lane is passed over: the card goes into the next lane that is open, in front of its first card')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a3)
    await d.lane(purple).locator(q('lane-fold')).click()
    await rows(page, 'unfolded')
    await log(page)

    // Shift with Left and Right keeps the lane
    await d.card(a5).focus()
    await d.press('Shift+ArrowRight')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a5, beta])
    t.eq([await B(page, 'where', a5), await B(page, 'labels', a5), await log(page)], [[beta, 1], ['Bug', 'Feature'], ['local:Move card']], 'X9: Shift+Right moves the card into the next list and keeps its lane and its labels: second in its lane it was, and second it is there, behind the last card of that lane')
    await until(page, ([id, lane]) => JSON.stringify(window.__b.focus()) === JSON.stringify(['card-tile', id, lane]), [a5, bug])
    t.eq(await B(page, 'focus'), ['card-tile', a5, bug], 'the focus goes with it')
    await d.press('Shift+ArrowRight')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a5, delta])
    t.eq([await B(page, 'where', a5), await B(page, 'labels', a5)], [[delta, 2], ['Bug', 'Feature']], 'the next list that is open is two to the right (the one between is collapsed): again behind the last card of its lane')
    await d.press('Control+z', 'Control+z')
    await until(page, ([id, list]) => window.__b.where(id)[0] === list, [a5, alpha])
    await rows(page, 'undone twice, every card is back')

    // Tab right after the key. The paint that follows the step comes a frame later and brings the card into view; it
    // must leave the keyboard where Tab has taken it since: one Tab on (the tick of the same card) or three (another
    // control altogether). The frames are held back, so that Tab is sure to come before that paint. In lanes, where
    // the canvas moves the card, and on the plain board, where the keys module does and never did otherwise.
    const tiles = (list) => Array.from(document.querySelectorAll('[data-test="list-column"][data-id="' + list + '"] [data-test="card-tile"]')).map((el) => el.getAttribute('data-id')).join()
    const tabbing = async (where, times) => {
      await d.card(a1).focus()
      for (let i = 0; i < times; i++) await d.press('Tab')
      const next = await B(page, 'focus')
      await d.card(a1).focus()
      await log(page)
      const stood = await B(page, 'order', alpha)
      const shown = await inPage(page, tiles, alpha)
      await hold(page)
      await d.press('Shift+ArrowUp')
      for (let i = 0; i < times; i++) await d.press('Tab')
      const early = [await B(page, 'focus'), (await B(page, 'order', alpha)).join() !== stood.join(), (await inPage(page, tiles, alpha)) === shown]
      const held = await inPage(page, () => window.__go())
      await until(page, ([list, was]) => Array.from(document.querySelectorAll('[data-test="list-column"][data-id="' + list + '"] [data-test="card-tile"]')).map((el) => el.getAttribute('data-id')).join() !== was, [alpha, shown])
      await frames(page, 3)
      t.eq(
        [early, await B(page, 'focus'), (await inPage(page, tiles, alpha)) !== shown, await log(page), held > 0, next !== null && next.join() !== ['card-tile', a1, where === 'in lanes' ? bug : null].join()],
        [[next, true, true], next, true, ['local:Move card'], true, true],
        where + ', Tab pressed ' + (times === 1 ? 'once' : times + ' times') + ' before the paint that follows Shift+Up: the card has moved and is drawn in its new place, and the keyboard is still on the control Tab went to (' + (next && next[0]) + '), not back on the card',
      )
      await d.card(a1).focus()
      await d.press('Control+z')
      await until(page, ([list, want, was]) => window.__b.order(list).join() === want && Array.from(document.querySelectorAll('[data-test="list-column"][data-id="' + list + '"] [data-test="card-tile"]')).map((el) => el.getAttribute('data-id')).join() === was, [alpha, stood.join(), shown])
    }
    await tabbing('in lanes', 1)
    await tabbing('in lanes', 3)
    await rows(page, 'each of those steps is undone')
    await group(page, null)
    await until(page, () => !document.querySelector('[data-test="canvas"]').hasAttribute('data-lanes') && window.__b.count('lane') === 0)
    await tabbing('on the plain board', 1)
    await tabbing('on the plain board', 3)
    t.eq([await errors(page), page.errors], [[], []], 'no error in all of this')
  })

  // =================================================================================================================
  // A board taller than the window: the focus and a card in flight bring the rows into view.
  // =================================================================================================================
  await scenario('scroll', async () => {
    b.server.put('/m8-lanes-scroll.html', fx.text)
    const page = await open(await b.newContext({ viewport: { width: 1280, height: 560 } }), '/m8-lanes-scroll.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await rows(page, 'the board is grouped by label')
    t.ok((await B(page, 'scroll')).max > 300 && (await B(page, 'inView', a4)) === false, '(the board is taller than the window: its last lane is out of sight)', JSON.stringify(await B(page, 'scroll')))
    await d.card(a1).focus()
    await d.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
    await until(page, (id) => window.__b.inView(id) === true, a4)
    const head = (await B(page, 'col', alpha)).headTop
    const under = await inPage(page, (id) => {
      const tile = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]').getBoundingClientRect()
      const bar = document.querySelector('[data-test="list-column"] .pf-list-head').getBoundingClientRect()
      return tile.top >= bar.bottom
    }, a4)
    t.eq([await B(page, 'focus'), await B(page, 'inView', a4), under, (await B(page, 'scroll')).top > 0], [['card-tile', a4, 'none'], true, true, true], 'X9: the arrows walk down the lanes and the board scrolls with the focus: the card it lands on is in view, clear of the list headers')
    await d.press('Home')
    await until(page, (id) => window.__b.inView(id) === true, a1)
    t.eq([await B(page, 'focus'), await B(page, 'inView', a1), (await B(page, 'col', alpha)).headTop], [['card-tile', a1, bug], true, head], 'and back up to the first card, the list headers where they were')
    await d.card(a3).focus()
    await d.press('Shift+ArrowDown', 'Shift+ArrowDown')
    await until(page, (id) => window.__b.labels(id).length === 0 && window.__b.inView(id) === true && JSON.stringify(window.__b.focus()) === JSON.stringify(['card-tile', id, 'none']), a3)
    t.eq([await B(page, 'labels', a3), await B(page, 'inView', a3), await B(page, 'focus')], [[], true, ['card-tile', a3, 'none']], 'X9: a card carried down with Shift+Down stays in view and keeps the focus, lane after lane')
    await d.press('Control+z', 'Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a3)
    await rows(page, 'undone twice, the card is back in its lane')
    // … and with Tab pressed before the steps are drawn (the frames are held back): the keyboard is on the tick of
    // that card by then and stays there, and the card still comes into view. Here it goes from the last lane, at the
    // foot of the board, up into the first one, which is out of sight above: seven steps.
    const whole = await B(page, 'order', alpha)
    await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollTop = 1e6))
    await until(page, () => window.__b.scroll().top >= window.__b.scroll().max - 1)
    await d.card(a4).focus()
    await until(page, (id) => window.__b.inView(id) === true, a4)
    await log(page)
    await hold(page)
    await d.press('Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Tab')
    const tabbed = [await B(page, 'focus'), await B(page, 'labels', a4), await B(page, 'inView', a4)]
    const stoodAt = (await B(page, 'scroll')).top
    await inPage(page, () => window.__go())
    await rows(page, 'the steps are drawn once the frames run')
    await until(page, (id) => window.__b.inView(id) === true, a4)
    await frames(page, 3)
    const clear = await inPage(page, () => {
      const at = document.activeElement.getBoundingClientRect()
      const c = document.querySelector('[data-test="canvas"]').getBoundingClientRect()
      const bar = document.querySelector('[data-test="list-column"] .pf-list-head').getBoundingClientRect()
      return at.top >= bar.bottom && at.bottom <= c.bottom && at.left >= c.left && at.right <= c.right
    })
    t.eq(
      [tabbed, await B(page, 'focus'), await B(page, 'inView', a4), clear, (await B(page, 'scroll')).top < stoodAt, await B(page, 'order', alpha), (await log(page)).join()],
      [[['card-done', a4, 'none'], ['Bug'], true], ['card-done', a4, bug], true, true, true, [a1, a2, a3, a5, a6, a7, a4], Array(7).fill('local:Move card').join()],
      'Tab pressed before the steps are drawn leaves the keyboard on the tick of the card, and the card is still brought into view with it: carried from the last lane into the first, which was out of sight, the board has scrolled up and the tick is in sight, clear of the list headers',
    )
    await d.card(a4).focus()
    await d.press('Control+z', 'Control+z', 'Control+z', 'Control+z', 'Control+z', 'Control+z', 'Control+z')
    await until(page, ([id, list, want]) => window.__b.labels(id).length === 0 && window.__b.order(list).join() === want, [a4, alpha, whole.join()])
    await rows(page, 'undone seven times, the card is back in its lane')
    // the pointer: near the lower edge the board scrolls under a card in flight
    await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollTop = 0))
    await until(page, () => window.__b.scroll().top === 0)
    await log(page)
    await d.pick(a1)
    const view = page.viewportSize()
    const col = await d.box(d.list(alpha).locator('.pf-list-head'))
    await page.mouse.move(col.x + col.width / 2, view.height - 14, { steps: 3 })
    await until(page, () => window.__b.scroll().top >= window.__b.scroll().max - 1, null, 15000)
    t.ok((await B(page, 'scroll')).top >= (await B(page, 'scroll')).max - 1 && (await B(page, 'col', alpha)).headTop === head, 'X9: with a card in flight near the lower edge, the board scrolls down under it to its end; the list headers stay', JSON.stringify(await B(page, 'scroll')))
    await page.mouse.move(col.x + col.width / 2, view.height - 15)
    const gap = await B(page, 'gap')
    await page.mouse.up()
    await until(page, (id) => window.__b.labels(id).join() !== 'Bug', a1)
    t.eq([gap.slice(0, 2), await B(page, 'labels', a1), await log(page)], [[alpha, 'none'], [], ['local:Move card']], 'X9: let go there, the card is in the lane that scrolled under the pointer')
    await rows(page, 'and the rows hold what the store holds')
    await d.press('Control+z')
    await until(page, (id) => window.__b.labels(id).join() === 'Bug', a1)
    t.eq([await errors(page), page.errors], [[], []], 'no error in all of this')
  })

  // =================================================================================================================
  // The filter, changes from elsewhere, records that are deleted while their lane is on screen.
  // =================================================================================================================
  await scenario('filter and outside', async () => {
    b.server.put('/m8-lanes-outside.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-outside.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await rows(page, 'the board is grouped by label')

    // the filter (set through the context: its control is another module's)
    await setFilter(page, { text: 'feature' })
    const hidden = [a1, a3, a4, a7, b1, b3, g1, d2, d3]
    await rows(page, 'X9: under a filter every cell shows the cards of its lane that pass, and the header of a lane says how many of how many', [], hidden)
    t.eq([(await B(page, 'lane', feature)).says, (await B(page, 'lane', docs)).empty, (await B(page, 'cell', alpha, docs)).height <= 48, (await B(page, 'col', alpha)).count, (await B(page, 'col', beta)).count], ['6 of 6 cards shown by the filter', true, true, '3 of 7', '1 of 3'], 'X9: a lane of which the filter shows no card is slim; the counts of the lists read as they do without lanes')
    await d.cell(alpha, docs).locator(q('composer-open')).click()
    await page.keyboard.type('kept in view')
    await d.press('Enter', 'Escape')
    await until(page, (id) => window.__b.cards(id).length === 8, alpha)
    const made = (await B(page, 'order', alpha))[7]
    await until(page, ([list, lane]) => window.__b.cell(list, lane).tiles.length === 1, [alpha, docs])
    t.eq([(await B(page, 'cell', alpha, docs)).tiles, await B(page, 'labels', made)], [[made], ['Docs']], 'a card typed in a lane under a filter that would hide it stays in view there, as it does without lanes')
    await d.drag(a2, d.aim.cell(alpha, docs))
    await until(page, (id) => window.__b.labels(id).join() === 'Docs', a2)
    t.eq([await B(page, 'labels', a2), await B(page, 'order', alpha)], [['Docs'], [a1, a3, a4, a5, a6, a7, made, a2]], 'X9: a drop under a filter lands behind the card that shows before the gap, on the whole list')
    await d.press('Control+z', 'Control+z')
    await until(page, (id) => window.__b.cards(id).length === 7, alpha)
    await setFilter(page, null)
    await rows(page, 'with the filter off the rows are whole again')
    await log(page)

    // another tab gives a card a label, takes one away, moves a card
    await outside(page, (tx, [card, label]) => tx.update(card, { labels: [label] }), [a4, bug])
    await rows(page, 'X9: a card that is given a label elsewhere moves into the lane of that label')
    await outside(page, (tx, card) => tx.update(card, { labels: [] }), a4)
    await rows(page, 'and back when the label is taken away')
    // a composer is open in a lane whose label is deleted elsewhere
    await d.cell(alpha, docs).locator(q('composer-open')).click()
    await page.keyboard.type('half typed')
    await outside(page, (tx, label) => tx.remove(label), docs)
    await rows(page, 'X9: a label that is deleted elsewhere takes its lane with it: its cards go to the lane of their next label, or to "No label"')
    t.eq([(await B(page, 'grid')).lanes.includes(docs), await B(page, 'count', 'composer'), await errors(page)], [false, 0, []], 'the composer that was open in that lane is closed with it, without an error')
    await d.cell(alpha, 'none').locator(q('composer-open')).click()
    t.eq(await inPage(page, () => document.activeElement.value), 'half typed', 'what was typed there is in the next composer that opens in that list')
    await d.press('Control+a', 'Delete', 'Escape')
    // the focus is on the fold button of a lane that goes
    await d.lane(purple).locator(q('lane-fold')).focus()
    await outside(page, (tx, label) => tx.remove(label), purple)
    await rows(page, 'another label goes while the focus is on the header of its lane')
    t.eq((await B(page, 'focus'))[0], 'lane-fold', 'the focus goes to the header that took its place, not to the page')
    // a card, and a list, deleted elsewhere
    await outside(page, (tx, card) => tx.remove(card), a2)
    await rows(page, 'a card deleted elsewhere leaves its cell')
    await outside(page, (tx, list) => tx.remove(list), beta)
    await rows(page, 'a list deleted elsewhere leaves with all its cells')
    // a card is in flight when its lane is deleted
    await log(page)
    await d.pick(a6)
    await d.carry(d.aim.cell(delta, bug))
    await outside(page, (tx, label) => tx.remove(label), bug)
    await page.mouse.up()
    await rows(page, 'a drop into a lane that was deleted meanwhile is a drag given up: the rows hold what the store holds')
    t.eq(
      [await B(page, 'where', a6), await B(page, 'labels', a6).then((l) => l.filter((x) => x !== '(gone)')), (await B(page, 'toasts')).filter((x) => x[1] === 'That lane is gone.'), (await log(page)).filter((x) => x.startsWith('local:') && x !== 'local:outside'), await errors(page), page.errors],
      [[alpha, 4], ['Feature'], [['note', 'That lane is gone.']], [], [], []],
      'the card is back in its list where it was, its own label untouched; a note says "That lane is gone." and nothing was written but the deletion itself (which this test makes in the page); no error',
    )
  })

  // =================================================================================================================
  // The headers of the lists are one row in lanes: as high as one line, or as two when a name has no room beside
  // the tools of its list and takes the line under them. The first lane starts under that row, whichever it is.
  // =================================================================================================================
  await scenario('heads', async () => {
    b.server.put('/m8-lanes-heads.html', fx.text)
    const page = await open(await b.newContext(desk), '/m8-lanes-heads.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    const LONG = 'Waiting for the customer' // 24 characters: more than a header has beside its count and its two buttons
    const name = (id) => d.list(id).locator(q('list-name'))
    const tall = (on) => until(page, (want) => window.__b.heads().tall === want, on)
    await d.T('lanes-button').click()
    await page.locator(q('lanes-by-label')).click()
    await until(page, () => window.__b.count('lane') === 5)
    await frames(page)
    t.eq(await B(page, 'heads'), { tall: false, high: [44, 44, 44, 44], clear: 8, onTop: true }, 'while every name fits beside its tools the headers of the lists are a row of 44 px, and the first lane starts 8 px under it')
    await log(page)

    // by the keyboard: the name of a list is made longer than the room beside its tools
    await name(alpha).focus()
    await d.press('Enter')
    await until(page, () => document.activeElement && document.activeElement.getAttribute('data-test') === 'list-name-input')
    await page.keyboard.type(LONG)
    await d.press('Enter')
    await tall(true)
    await frames(page)
    t.eq([await B(page, 'heads'), await name(alpha).textContent(), await name(alpha).evaluate((el) => [el.scrollWidth <= el.clientWidth, el.title]), await log(page)], [{ tall: true, high: [76, 76, 76, 76], clear: 8, onTop: true }, LONG, [true, LONG], ['local:Rename list']], 'a list is renamed to a name of 24 characters: it is shown whole, on the line under the tools, and the row of the headers is 76 px for every list; the first lane starts 8 px under it and no header covers its name; one transaction')
    t.eq(await inPage(page, (id) => {
      const col = document.querySelector('[data-test="list-column"][data-id="' + id + '"]')
      const [head, cell, canvas] = [col.querySelector('.pf-list-head').getBoundingClientRect(), col.querySelector('[data-test="lane-cell"]').getBoundingClientRect(), document.querySelector('[data-test="canvas"]')]
      const pad = parseFloat(getComputedStyle(canvas).scrollPaddingTop)
      return [cell.top >= head.bottom + 40, Math.round(pad - head.height)]
    }, alpha), [true, 44], 'the cells of the first lane start under the header of the lane, and what the canvas keeps clear when it scrolls to a card is that row and the header of a lane')
    await d.press('Control+z')
    await tall(false)
    await frames(page)
    t.eq([await B(page, 'heads'), await name(alpha).textContent(), await log(page)], [{ tall: false, high: [44, 44, 44, 44], clear: 8, onTop: true }, 'Alpha', ['undo:Rename list']], 'Undo: the name is short again and the row of the headers is 44 px again')

    // from outside: another tab renames a list
    await outside(page, (tx, [id, text]) => tx.update(id, { name: text }), [delta, LONG])
    await tall(true)
    await frames(page)
    t.eq([await B(page, 'heads'), await name(delta).textContent()], [{ tall: true, high: [76, 76, 76, 76], clear: 8, onTop: true }, LONG], 'a list renamed from outside: the row of the headers follows')
    // that list is collapsed: a strip has no header of two lines
    await d.list(delta).locator(q('list-collapse')).click()
    await tall(false)
    await frames(page)
    t.eq(await B(page, 'heads'), { tall: false, high: [44, 44, 44], clear: 8, onTop: true }, 'the list with the long name is collapsed: the headers of the open lists are a row of 44 px again')
    await name(delta).click()
    await tall(true)
    await frames(page)
    t.eq((await B(page, 'heads')).high, [76, 76, 76, 76], 'and expanded again: 76 px')
    // without lanes every header is as high as its own lines, and the canvas says nothing
    await d.T('lanes-button').click()
    await page.locator(q('lanes-by-none')).click()
    await until(page, () => window.__b.count('lane') === 0)
    await frames(page)
    t.eq([await B(page, 'heads'), (await B(page, 'plain')).attrs], [{ tall: false, high: [44, 44, 76, 44], clear: null, onTop: false }, ['class', 'data-can-open', 'data-test', 'tabindex']], 'without lanes a header is as high as its own lines (the long name: 76 px, the others 44), and the canvas carries no mark of it')
    t.eq([await errors(page), page.errors], [[], []], 'nothing complained')
  })

  // =================================================================================================================
  // A card made from a template while the board is grouped: it is not put. It carries the labels of its template
  // and is shown where they say.
  // =================================================================================================================
  await scenario('template', async () => {
    b.server.put('/m8-lanes-template.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-template.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    const tpl = await outside(page, (tx, [list, labels]) => tx.create('card', { list, title: 'Release checklist', labels, template: true }), [delta, [feature, docs]])
    await d.T('lanes-button').click()
    await page.locator(q('lanes-by-label')).click()
    await until(page, () => window.__b.count('lane') === 5)
    await inPage(page, () => {
      const part = window.__ctx.parts.lanes.find((one) => one.key === 'label')
      const put = part.put
      window.__puts = []
      part.put = (t, cardId, laneId) => (window.__puts.push(laneId), put.call(part, t, cardId, laneId))
    })
    // (the listening works: "Add a card" in a cell puts its card)
    await d.cell(alpha, docs).locator(q('composer-open')).click()
    await page.keyboard.type('Typed in Docs')
    await d.press('Enter', 'Escape')
    await until(page, (id) => window.__b.order(id).length === 8, alpha)
    t.eq(await inPage(page, () => window.__puts.splice(0)), [docs], '(put of the label part is listened to: "Add a card" in the cell of a lane calls it once, with that lane)')
    await log(page)
    await d.list(alpha).locator(q('template-open')).click()
    await page.waitForSelector(q('template-picker'))
    await page.locator(q('template-row') + '[data-id="' + tpl + '"] ' + q('template-pick')).click()
    await until(page, ([list, lane]) => window.__b.grid().cells[list][lane].length === 3, [alpha, feature])
    t.eq([await inPage(page, () => window.__puts), (await B(page, 'cards', alpha)).filter((card) => card[0] === 'Release checklist'), (await B(page, 'grid')).cells[alpha][feature].length, await log(page), await errors(page)], [[], [['Release checklist', ['Feature', 'Docs']]], 3, ['local:Create card from template'], []], 'X9: a card made from a template while the board is grouped is not put: put of the lanes part is not called, the card has the labels of its template and is shown in the lane they give it (the first of them), in the list whose button was pressed; one transaction')
  })

  // =================================================================================================================
  // A second lanes part: hostile text, ids that are numbers, cards it cannot place, a part that goes away.
  // =================================================================================================================
  await scenario('parts', async () => {
    b.server.put('/m8-lanes-parts.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-parts.html', { init: KIND })
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await d.T('lanes-button').click()
    await page.waitForSelector(q('lanes-pop'))
    t.eq(await B(page, 'rows', 'lanes-pop'), [['None', 'menuitemradio', 'true'], [HOSTILE, 'menuitemradio', 'false'], ['Label', 'menuitemradio', 'false'], ['Members', 'menuitemradio', 'false']], 'X9: the menu has a row for every lanes part, by their order; the title of a part is shown as text')
    await page.locator(q('lanes-by-kind')).click()
    await until(page, () => window.__b.count('lane') === 3)
    const grid = await B(page, 'grid')
    t.eq([grid.lanes, grid.counts, grid.cells[alpha], grid.cells[delta]], [['a1', '7', 'rest'], ['1', '0', '15'], { a1: [a1], 7: [], rest: [a2, a3, a4, a5, a6, a7] }, { a1: [], 7: [], rest: [d1, d2, d3, d4] }], 'X9: the board is drawn in the lanes of that part: a lane id may be a number, and a card the part places nowhere is in the last lane')
    t.eq([(await B(page, 'lane', 'a1')).title, (await B(page, 'lane', 'a1')).color, (await B(page, 'button')).text, await inPage(page, () => document.querySelectorAll('img').length), await inPage(page, () => window.__pwned)], [HOSTILE, 'red', 'Group: ' + HOSTILE, 0, undefined], 'hostile text in the title of a part and of a lane is text: no markup was made and nothing ran')
    await log(page)
    await d.drag(a3, d.aim.cell(alpha, '7'))
    await until(page, () => window.__kind.puts.length > 0)
    t.eq([await inPage(page, () => window.__kind.puts), await B(page, 'cards', alpha).then((cards) => cards[2]), await log(page)], [[[a3, '7', 'function']], ['7 docs', ['Docs']], ['local:Move card']], 'X9: a drop in another lane calls put of the part once, inside the transaction of the move: one "Move card"')
    await until(page, (list) => window.__b.grid().cells[list]['7'].length === 1, alpha)
    t.eq((await B(page, 'grid')).cells[alpha], { a1: [a1], 7: [a3], rest: [a2, a4, a5, a6, a7] }, 'and the card is shown where the part now says it is')
    await d.press('Control+z')
    await until(page, (id) => window.__b.cards(id)[2][0] === 'a3 docs', alpha)
    t.eq(await log(page), ['undo:Move card'], 'one Undo takes it back')

    // the part goes away, and comes back
    await inPage(page, () => {
      const parts = window.__ctx.parts.lanes
      parts.splice(parts.indexOf(window.__kind.part), 1)
      window.__ctx.schedule()
    })
    await until(page, () => window.__b.count('lane') === 0)
    t.eq([await B(page, 'count', 'lane-cell'), (await B(page, 'button')).text, await B(page, 'state', 'lanes'), await errors(page)], [0, 'Group', { [board]: 'kind' }, []], 'X9: when the part of the grouping goes away the board falls back to no grouping, without an error; what was chosen is not forgotten')
    await inPage(page, () => {
      window.__ctx.parts.lanes.push(window.__kind.part)
      window.__ctx.schedule()
    })
    await until(page, () => window.__b.count('lane') === 3)
    t.eq((await B(page, 'button')).text, 'Group: ' + HOSTILE, 'and holds again when the part is back')
    // a part that fails
    await inPage(page, () => {
      window.__kind.lanes = 'throw'
      window.__ctx.schedule()
    })
    await until(page, () => window.__b.count('lane') === 0)
    await inPage(page, () => window.__ctx.schedule())
    await frames(page, 3)
    t.eq([await B(page, 'count', 'lane'), await errors(page)], [0, [['error', 'Part of the board could not be shown (kind): no lanes today']]], 'a part that throws gives no lanes: the board is drawn without grouping, and one toast names the part, once')
    t.eq(page.errors, [], 'nothing reached the console')
  })

  // =================================================================================================================
  // A lane that goes while a card is in flight: its label, or its member, is deleted in a second tab on the same
  // file (a real page of the same browser, which is told what to delete and to save; this tab hears it through the
  // file). The canvas is not repainted during a drag, so the lane is still drawn: a drop into it is a drag given up.
  // =================================================================================================================
  await scenario('lane gone', async () => {
    for (const [key, gone, word] of [['label', docs, 'label'], ['member', bob, 'member']]) {
      const name = 'm8-lanes-gone-' + key + '.html'
      b.server.put('/' + name, fx.text)
      const ctx = await b.newContext(tall)
      const page = await open(ctx, '/' + name)
      await page.waitForSelector(q('list-column'))
      await inPage(page, async (file) => {
        await window.__t.seed(file, await (await fetch(location.href)).text())
        await window.__t.link(file)
        await window.__t.saved()
      }, name)
      const other = await open(ctx, '/' + name)
      await inPage(other, async (file) => {
        await window.__t.link(file)
        await window.__t.saved()
      }, name)
      await page.bringToFront() // the tab under test is the one in front: a tab behind gets one frame a second
      const d = drive(page)
      const drawn = () => inPage(page, () => Array.from(document.querySelectorAll('[data-test="lane"]'), (el) => el.getAttribute('data-lane')))
      const flight = () => inPage(page, () => [document.querySelectorAll('[data-test="drag-ghost"]').length, document.querySelectorAll('.pf-card[data-dragging]').length])
      await group(page, key)
      await until(page, ([k, id]) => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === k && !!document.querySelector('[data-test="lane"][data-lane="' + id + '"]'), [key, gone])
      const before = await drawn()
      const stood = await B(page, 'order', alpha)
      const home = await B(page, 'where', a4)
      // both tabs hold what the file holds
      await inPage(page, () => window.__t.saved())
      const held = await inPage(page, () => window.planfile.store.contentKey())
      await inPage(other, async (k) => {
        await window.__t.until(() => window.planfile.store.contentKey() === k, 20000, 'the other tab holds what the file holds')
        await window.__t.saved()
      }, held)
      await log(page)
      // the card is picked up and held over the cell of that lane in another list
      await d.pick(a4)
      await d.carry(d.aim.cell(beta, gone))
      const gap = await B(page, 'gap')
      // the other tab deletes the label (the member) and saves; this tab looks at its file once a second
      await inPage(other, async (id) => {
        window.planfile.store.tx('In the other tab', (tx) => tx.remove(id))
        await window.planfile.file.saveNow()
      }, gone)
      const heard = await until(page, (id) => !window.planfile.store.get(id), gone, 20000)
      await frames(page, 3)
      t.eq(
        [gap.slice(0, 2), heard, await flight(), await drawn(), (await B(page, 'gap')).slice(0, 2)],
        [[beta, gone], true, [1, 1], before, [beta, gone]],
        'a card is in flight over a ' + word + ' lane when that ' + word + ' is deleted in a second tab: the drag goes on, and the lane is still drawn under it (the canvas is not repainted during a drag)',
      )
      await page.mouse.up()
      await until(page, (id) => !document.querySelector('.pf-card[data-dragging]') && !document.querySelector('[data-test="lane"][data-lane="' + id + '"]'), gone)
      await until(page, (id) => !!document.querySelector('[data-test="list-column"] [data-test="lane-cell"][data-lane="none"] [data-test="card-tile"][data-id="' + id + '"]'), a4)
      const wrote = (await log(page)).filter((entry) => entry.startsWith('local:') || entry.startsWith('undo:') || entry.startsWith('redo:'))
      const cell = await inPage(page, (id) => {
        const tile = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]')
        const at = tile && tile.closest('[data-test="lane-cell"]')
        return at ? [at.closest('[data-test="list-column"]').getAttribute('data-id'), at.getAttribute('data-lane')] : null
      }, a4)
      t.eq(
        [await B(page, 'toasts'), wrote, [await B(page, 'order', alpha), await B(page, 'order', beta)], await B(page, 'where', a4), cell, await drawn(), await flight(), await inPage(page, () => document.querySelectorAll('.pf-sheet, .pf-pop').length)],
        [[['note', 'That lane is gone.']], [], [stood, [b1, b2, b3]], home, [alpha, 'none'], before.filter((id) => id !== gone), [0, 0], 0],
        'let go over a ' + word + ' lane that is gone, the drag is given up: a note says "That lane is gone.", nothing is written, the card is back in its list where it was, the lanes that are left are drawn, and the release opens nothing',
      )
      t.eq([await errors(page), page.errors, other.errors], [[], [], []], 'no error in either tab (' + word + ' lane)')
    }
  })

  // =================================================================================================================
  // A list collapsed to a strip goes through all the lanes, and the headers of the lanes pass behind it. With the
  // FIRST list collapsed the button of every lane lay under that strip, and the strip took the press meant for it
  // (a finding of the sizes side). The header of a lane begins where the first open list does. A real pointer
  // presses the arrow of a lane: with one strip before the open lists, with three, and with no list open at all.
  // =================================================================================================================
  await scenario('strip', async () => {
    b.server.put('/m8-lanes-strip.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-strip.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    await group(page, 'label')
    await until(page, () => window.__b.count('lane') === 5)
    await frames(page)
    /**
     * Every lane header: how far from the left edge of the list `from` (null: of "Add another list") it begins,
     * what a pointer meets at the middle of its arrow, and how many strips lie over its button.
     */
    const look = (from) =>
      inPage(page, (id) => {
        const first = id ? document.querySelector('[data-test="list-column"][data-id="' + id + '"]') : document.querySelector('.pf-newlist')
        const strips = Array.from(document.querySelectorAll('[data-test="list-column"][data-collapsed]'), (el) => el.getBoundingClientRect())
        return Array.from(document.querySelectorAll('[data-test="lane"]'), (lane) => {
          const btn = lane.querySelector('[data-test="lane-fold"]')
          const [r, a, n] = [lane.getBoundingClientRect(), btn.querySelector('svg').getBoundingClientRect(), btn.getBoundingClientRect()]
          const [x, y] = [a.left + a.width / 2, a.top + a.height / 2]
          const met = document.elementFromPoint(x, y)
          return { lane: lane.getAttribute('data-lane'), x, y, start: Math.round((r.left - first.getBoundingClientRect().left) * 10) / 10, met: met && btn.contains(met) ? 'lane-fold' : met ? met.getAttribute('data-test') || met.getAttribute('class') : null, under: strips.filter((s) => n.left < s.right && n.right > s.left).length }
        })
      }, from)
    const clear = (seen) => seen.map((one) => [one.start, one.met, one.under])
    const CLEAR = Array(5).fill([0, 'lane-fold', 0])
    const strips = () => inPage(page, () => Array.from(document.querySelectorAll('[data-test="list-column"]'), (el) => el.hasAttribute('data-collapsed')))
    const collapse = async (id) => {
      await d.list(id).locator(q('list-collapse')).click()
      await until(page, (listId) => window.__b.col(listId).collapsed, id)
      await frames(page)
    }
    /** A real pointer presses the middle of the arrow of the lane, wherever that is and whatever lies there. */
    const arrow = async (laneId, from, expanded) => {
      const at = (await look(from)).find((one) => one.lane === laneId)
      await page.mouse.click(at.x, at.y)
      await until(page, ([id, want]) => window.__b.lane(id).expanded === want, [laneId, expanded])
      await frames(page)
      return [(await B(page, 'lane', laneId)).expanded, await B(page, 'state', 'lanesFolded'), await strips(), await log(page)]
    }

    t.eq([await strips(), clear(await look(alpha))], [[false, false, true, false, false], CLEAR], 'while the first list is open the header of every lane begins at its left edge; the strip of the third list lies over no lane button, and a pointer on an arrow meets the button')
    await log(page)

    await collapse(alpha)
    t.eq([await strips(), clear(await look(beta)), await log(page)], [[true, false, true, false, false], CLEAR, ['local:Collapse list']], 'the first list is collapsed: the header of every lane begins at the left edge of the second list, beside the strip; the strip lies over no lane button, and a pointer on an arrow meets the button')
    t.eq(await arrow(feature, beta, 'false'), ['false', { [board]: ['label:' + feature] }, [true, false, true, false, false], []], 'a real press on the arrow of a lane folds it: the strip of the first list does not take the press (the list stays collapsed, nothing is written)')
    t.eq(await arrow(feature, beta, 'true'), ['true', { [board]: [] }, [true, false, true, false, false], []], 'and a second press unfolds it')

    await collapse(beta)
    t.eq([await strips(), clear(await look(delta)), await log(page)], [[true, true, true, false, false], CLEAR, ['local:Collapse list']], 'the first three lists collapsed: the header of every lane begins at the left edge of the fourth, beside the three strips')
    t.eq([await arrow('none', delta, 'false'), await arrow('none', delta, 'true')].map((got) => [got[0], got[2], got[3]]), [['false', [true, true, true, false, false], []], ['true', [true, true, true, false, false], []]], 'a real press on the arrow of the last lane folds it there, and a second one unfolds it: no strip takes the press')

    await collapse(delta)
    await collapse(epsilon)
    t.eq([await strips(), clear(await look(null))], [[true, true, true, true, true], CLEAR], 'every list collapsed: the header of every lane begins where "Add another list" does, beside the five strips')
    t.eq((await arrow(bug, null, 'false')).slice(0, 3), ['false', { [board]: ['label:' + bug] }, [true, true, true, true, true]], 'and a real press on an arrow folds the lane there too')
    await arrow(bug, null, 'true')
    await log(page)

    // a press on the strip is still what expands the list, and the headers are back at the left edge
    await d.list(alpha).locator(q('list-name')).click()
    await until(page, (listId) => !window.__b.col(listId).collapsed, alpha)
    await frames(page)
    t.eq([await strips(), clear(await look(alpha)), await log(page)], [[false, true, true, true, true], CLEAR, ['local:Expand list']], 'the first list is expanded by a press on its strip: the header of every lane begins at its left edge again')
    t.eq([await errors(page), page.errors], [[], []], 'nothing complained')
  })

  // =================================================================================================================
  // A read-only workspace: the rows can be looked at, folded and unfolded; nothing can be moved or added.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8-lanes-newer.html', newerText)
    const page = await open(await b.newContext(tall), '/m8-lanes-newer.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    t.eq(await inPage(page, () => window.planfile.store.readonly), true, '(the workspace is read-only)')
    await d.T('lanes-button').focus()
    await d.press('Enter')
    await page.waitForSelector(q('lanes-pop'))
    await d.press('ArrowDown', 'Enter')
    await until(page, () => window.__b.count('lane') === 5)
    const grid = await B(page, 'grid')
    t.eq([grid.lanes, grid.counts, Object.keys(grid.cells[gamma])], [[bug, feature, docs, purple, 'none'], ['5', '6', '2', '0', '3'], [bug, feature, docs, purple, 'none']], 'X9: a read-only workspace can be grouped (the grouping is not content): every list is open there, the collapsed one too')
    t.eq([await B(page, 'count', 'composer-open'), (await B(page, 'cell', alpha, purple)).height <= 16], [0, true], 'no cell offers "Add a card", and an empty lane is slimmer still')
    await d.lane(bug).locator(q('lane-fold')).click()
    await until(page, (id) => window.__b.lane(id).folded, bug)
    t.eq([(await B(page, 'lane', bug)).expanded, Object.keys((await B(page, 'grid')).cells[alpha])], ['false', [feature, docs, purple, 'none']], 'a lane can be folded')
    await d.lane(bug).locator(q('lane-fold')).click()
    await until(page, (id) => !window.__b.lane(id).folded, bug)
    const from = await d.center(d.card(a1))
    const to = await d.aim.cell(alpha, docs)()
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 5)
    await page.mouse.move(to.x, to.y, { steps: 3 })
    t.eq(await B(page, 'count', 'drag-ghost'), 0, 'no card can be picked up')
    await page.mouse.up()
    await d.press('Escape')
    await d.card(a1).focus()
    await d.press('Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown')
    await frames(page, 3)
    t.eq([await B(page, 'labels', a1), await B(page, 'order', alpha), await log(page), await errors(page), page.errors], [['Bug'], [a1, a2, a3, a4, a5, a6, a7], [], [], []], 'X9: nothing was changed by the pointer or the keys, and nothing complained')
  })

  // =================================================================================================================
  // A phone: the choice is in the "⋯" menu, the lanes stack, and the board scrolls sideways as one.
  // =================================================================================================================
  await scenario('phone', async () => {
    b.server.put('/m8-lanes-phone.html', fx.text)
    const page = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8-lanes-phone.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    t.eq((await B(page, 'button')).shown, false, 'X9: on a phone the top bar has no "Group" control')
    await d.T('app-menu').click()
    await page.waitForSelector(q('app-menu-list'))
    const menu = await inPage(page, () => {
      const box = document.querySelector('[data-test="app-menu-list"]')
      const kids = Array.from(box.children)
      const at = (name) => kids.findIndex((el) => el.getAttribute('data-test') === name)
      const mine = kids.filter((el) => (el.getAttribute('data-test') || '').startsWith('menu-lanes-'))
      return [mine.map((el) => [el.textContent, el.getAttribute('role'), el.getAttribute('aria-checked')]), at('menu-boards') < kids.indexOf(mine[0]) && kids.indexOf(mine[2]) < at('menu-archive')]
    })
    t.eq(menu, [[['Group cards: None', 'menuitemradio', 'true'], ['Group cards: Label', 'menuitemradio', 'false'], ['Group cards: Members', 'menuitemradio', 'false']], true], 'X9: the choice is in the "⋯" menu there, between "Boards…" and "Archive"')
    await page.locator(q('menu-lanes-label')).click()
    await rows(page, 'X9: chosen there, the board is grouped by label')
    t.eq([await B(page, 'count', 'app-menu-list'), (await B(page, 'focus'))[0]], [0, 'app-menu'], 'the menu is closed and the focus is back on its button')
    const fits = await inPage(page, () => {
      const top = document.querySelector('.pf-top')
      return [top.scrollWidth <= top.clientWidth, document.documentElement.scrollWidth <= window.innerWidth]
    })
    t.eq(fits, [true, true], 'the top bar and the page are no wider than the screen')
    // a lane whose name is longer than its header: cut with an ellipsis, and whole in the title of the name
    const LONGNAME = 'A label with a name far longer than a phone is wide \u202eabc' // (a label name holds 60 characters at most)
    const tips = () =>
      inPage(page, (ids) => ids.map((id) => {
        const lane = document.querySelector('[data-test="lane"][data-lane="' + id + '"]')
        const name = lane.querySelector('.pf-lane-name')
        return [name.scrollWidth > name.clientWidth, name.getAttribute('title'), getComputedStyle(name).textOverflow, lane.querySelector('[data-test="lane-fold"]').getAttribute('title')]
      }), [feature, bug])
    const titled = (id, yes) => until(page, ([lane, want]) => document.querySelector('[data-test="lane"][data-lane="' + lane + '"] .pf-lane-name').hasAttribute('title') === want, [id, yes])
    const short = await tips()
    await outside(page, (tx, [id, name]) => tx.update(id, { name }), [feature, LONGNAME])
    await titled(feature, true)
    const long = await tips()
    await outside(page, (tx, id) => tx.update(id, { name: 'Feature' }), feature)
    await titled(feature, false)
    const FITS = [false, null, 'ellipsis', 'Fold this lane']
    t.eq(
      [short, long, await tips()],
      [[FITS, FITS], [[true, LONGNAME + '\u202c', 'ellipsis', 'Fold this lane'], FITS], [FITS, FITS]],
      'a lane name that is cut with an ellipsis is whole in the title of the name, with the direction mark it leaves open closed; a name that fits has no title, before and after; the button says "Fold this lane" throughout',
    )
    await rows(page, 'the label has its name again')
    const lefts = async () => [(await B(page, 'row', bug))[0][0], (await B(page, 'row', 'none'))[0][0], (await B(page, 'col', alpha)).left, (await B(page, 'lane', bug)).top < (await B(page, 'lane', 'none')).top]
    const start = await lefts()
    t.ok(start[0] === start[1] && start[0] === start[2] && start[3], 'X9: the lanes are stacked, each cell under the header of its list', JSON.stringify(start))
    await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollLeft = 2 * (window.innerWidth - 40)))
    await until(page, () => window.__b.scroll().left > 300)
    await frames(page, 4)
    const moved = await lefts()
    t.ok(moved[0] === moved[1] && moved[0] === moved[2] && moved[0] < start[0] - 300, 'X9: the lanes scroll sideways together: the board has one scroll position', JSON.stringify([start, moved]))
    await d.T('app-menu').click()
    await page.waitForSelector(q('app-menu-list'))
    await page.locator(q('menu-lanes-none')).click()
    await until(page, () => window.__b.count('lane') === 0)
    t.eq([await B(page, 'count', 'lane-cell'), await errors(page), page.errors], [0, [], []], 'and "None" there takes the rows away again')
  })

  // =================================================================================================================
  // X10: several selected cards are dragged as one.
  // =================================================================================================================
  await scenario('several', async () => {
    b.server.put('/m8-lanes-several.html', fx.text)
    const page = await open(await b.newContext(tall), '/m8-lanes-several.html')
    const d = drive(page)
    await page.waitForSelector(q('list-column'))
    const plainOrder = async () => [await B(page, 'order', alpha), await B(page, 'order', beta), await B(page, 'order', delta)]
    const start = await plainOrder()
    // without a selection module nothing is different
    await d.pick(a2)
    t.eq([await B(page, 'ghost').then((g) => [g.many, g.count]), await B(page, 'away')], [[false, null], []], 'X10: with no selection on the board a card is picked up alone, as ever')
    await d.carry(d.aim.card(a5))
    await page.mouse.up()
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a1, a3, a4, a2, a5, a6, a7].join()])
    t.eq(await log(page), ['local:Move card'], 'and dropped alone: "Move card"')
    await d.press('Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, start[0].join()])
    await log(page)

    // the selection arrives after the canvas was mounted, as the real one does
    await select(page, [d2, a6, b1, a2])
    await d.pick(a4)
    t.eq([await B(page, 'ghost').then((g) => [g.many, g.count]), await B(page, 'away')], [[false, null], []], 'X10: a card that is not one of the selected ones is picked up alone, whatever is selected')
    await d.carry(d.aim.card(a1))
    await page.mouse.up()
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, [a4, a1, a2, a3, a5, a6, a7].join()])
    t.eq(await log(page), ['local:Move card'], 'and moves alone')
    await d.press('Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, start[0].join()])
    await log(page)

    await d.pick(a6)
    const ghost = await B(page, 'ghost')
    t.eq([ghost.many, ghost.count, ghost.title, ghost.hidden, (await B(page, 'away')).sort()], [true, '4', 'a6 feature', 'true', [a2, b1, d2].sort()], 'X10: picked up by one of several selected cards, all of them travel: the copy that follows the pointer says how many, and the others are out of sight until they land')
    await d.carry(d.aim.card(d3))
    t.eq((await B(page, 'gap')).slice(0, 1), [delta], '(the gap is in the list under the pointer)')
    await page.mouse.up()
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [delta, [d1, a2, a6, b1, d2, d3, d4].join()])
    t.eq([await plainOrder(), await log(page), await B(page, 'away')], [[[a1, a3, a4, a5, a7], [b2, b3], [d1, a2, a6, b1, d2, d3, d4]], ['local:Move 4 cards'], []], 'X10: they land together where the gap was, in the order they had on the board (list by list, top to bottom), in one transaction that says how many')
    t.eq([await inPage(page, () => window.__sel.ids), await inPage(page, () => window.__sel.calls)], [[d2, a6, b1, a2], []], 'X10: they stay selected: the canvas reads the selection and never writes it')
    await d.press('Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [alpha, start[0].join()])
    t.eq([await plainOrder(), await log(page)], [start, ['undo:Move 4 cards']], 'X10: one Undo puts all of them back')

    // Escape, and a drop that changes nothing
    await d.pick(b1)
    await d.carry(d.aim.card(a3))
    await d.press('Escape')
    await page.mouse.up()
    await frames(page, 3)
    t.eq([await plainOrder(), await log(page), await B(page, 'away'), await B(page, 'count', 'drag-ghost')], [start, [], [], 0], 'X10: Escape puts every one of them back where it was, in sight again')
    await select(page, [a2, a3])
    await d.pick(a3)
    await d.carry(d.aim.card(a4))
    await page.mouse.up()
    await frames(page, 3)
    t.eq([await plainOrder(), await log(page)], [start, []], 'cards that already lie together in that order, let go where they lie, make no transaction')
    // a selected card that has left the board meanwhile does not travel
    await select(page, [a1, a3, 'c_nosuchcard00000', g1])
    await outside(page, (tx, card) => tx.update(card, { archived: true }), a3)
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), a3)
    await log(page)
    await d.pick(a1)
    t.eq((await B(page, 'ghost')).count, '2', 'a selected card that is archived or gone does not travel; one in a collapsed list does')
    await d.carry(d.aim.card(b2))
    await page.mouse.up()
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [beta, [b1, a1, g1, b2, b3].join()])
    t.eq([await B(page, 'order', beta), await log(page)], [[b1, a1, g1, b2, b3], ['local:Move 2 cards']], 'the two that are left land together')
    await d.press('Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [beta, start[1].join()])
    await log(page)

    // in lanes: all of them get the lane they are dropped in
    await group(page, 'label')
    await page.waitForSelector(q('lane'))
    await select(page, [a1, a4, d1])
    await d.pick(a4)
    t.eq([(await B(page, 'ghost')).count, (await B(page, 'away')).sort()], ['3', [a1, d1].sort()], 'X10: on a board in lanes the selected cards travel together too')
    await d.carry(d.aim.card(b2))
    t.eq(await B(page, 'gap'), [beta, feature, 0], '(the gap is in the cell under the pointer)')
    await page.mouse.up()
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [beta, [b1, a1, a4, d1, b2, b3].join()])
    t.eq([await B(page, 'order', beta), [await B(page, 'labels', a1), await B(page, 'labels', a4), await B(page, 'labels', d1)], await log(page)], [[b1, a1, a4, d1, b2, b3], [['Feature'], ['Feature'], ['Feature']], ['local:Move 3 cards']], 'X10: dropped in a lane, all of them land there together and each is put into that lane, in the one transaction')
    await d.press('Control+z')
    await until(page, ([list, want]) => window.__b.order(list).join() === want, [beta, start[1].join()])
    t.eq([[await B(page, 'labels', a1), await B(page, 'labels', a4), await B(page, 'labels', d1)], await log(page), await inPage(page, () => window.__sel.calls), await errors(page), page.errors], [[['Bug'], [], ['Feature']], ['undo:Move 3 cards'], [], [], []], 'X10: and one Undo takes back the moves and the labels of all of them; the selection was never written')
  })

  // =================================================================================================================
  // Every page: no console error, no warning, no browser dialog.
  // =================================================================================================================
  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning, no browser dialog')
  }
} finally {
  await b.close()
}

// =====================================================================================================================
// What can be read off the sources.
// =====================================================================================================================
{
  const dir = path.join(ROOT, 'src/app/board')
  const sources = ['lists.js', 'drag.js', 'actions-canvas.js'].map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')])
  const code = (src) => src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const hits = (re) => sources.filter(([, src]) => re.test(code(src))).map(([name]) => name)
  t.eq(hits(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/), [], 'rule 5: the rows are built without HTML strings')
  t.eq(hits(/selection\.(toggle|set|clear|onChange)\b/), [], 'X10: the canvas calls nothing of the selection but what reads it')
  t.eq(hits(/getBoundingClientRect|offset(Top|Height)|clientHeight/).filter((name) => name === 'actions-canvas.js'), [], 'the arithmetic of the lanes runs without a page')
}

console.log('# m8-lanes took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
