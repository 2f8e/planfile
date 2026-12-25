// M8, the canvas at scale (docs/BOARD.md rule 7). Three generated files are opened on the board:
//   - a board with one list of 5,000 cards beside three small lists;
//   - the workspace of 20 boards, 200 lists and 20,000 cards (tests/lib/fixtures.mjs), of which one board is open;
//   - the board of 5,000 cards again, drawn in ten swimlanes (nine labels and "No label"): the same budgets and the
//     same counts hold there, where the board scrolls as one and a card can be carried from one lane into another.
// The budgets, each an assertion that fails when it is missed:
//   the board is on screen in under 3 s (navigation start to the second frame after the first card, median of
//   three cold loads) · a one-card change is repainted in under 100 ms (median; by a transaction and by a real
//   click on a tick) and is the work of one card whatever the size of its list: one tile is drawn again, every part
//   is asked about one card, a tile's worth of nodes is made and the page reads no layout (counted, not timed: these
//   hold on any machine) · a list scrolls without blank gaps (set scroll positions of more
//   than a screen a frame, and a real wheel turned briskly; a leap and a fling, where the browser draws a card one
//   frame after it comes into reach, are measured and bounded) · a card in flight keeps up with the pointer (the
//   page's work per pointer move, and where the copy is)
// And what must stay true at this size: every card of the open board has its tile in the page and only the open
// board is drawn; the keyboard reaches tiles that were never drawn, in the order of the page; a drop deep in a long
// list lands where the gap was.
// Every measured number is printed, in the name of its assertion or on a `# ` line. Timings are medians of several
// samples; the slowest sample is printed beside each. A `# NEAR LIMIT` line marks a budget passed within 30%.
// What is counted (tiles drawn, parts asked, nodes made, layout read, blank probes) does not depend on how busy the
// machine is, and nothing here waits for a set time: the wheel is paced by the frames of the page (see scrolls()).
//
// Both boards carry parts (docs/BOARD.md, "ctx.parts"), made up here the way the modules of the next step will mount
// them: ten on every tile (a cover, two flags, five badges, two faces; each with a signature, each showing on some
// cards and not on others) and two on every list. All numbers are measured with them, and at the end every tile is
// drawn again without them and with them, which says what they cost per tile. (None of them replaces a built-in
// piece here, so that the cost is theirs alone; m8-canvas has parts that do.)
//
// As in m8-canvas, the board context reaches the page through one line added to mountLists in the text of the built
// file that is served, and the hooks openCard, cardMenu and listMenu are stand-ins: with them every tile carries its
// quick-edit button and every list its menu button, as on the finished board.
//
// This is the body of two test files, which hand it their name and their share of the three boards
// (`globalThis.__m8scale`) and then import it: tests/browser/m8-scale.test.mjs (the list of 5,000 cards and the
// workspace of 20,000) and tests/browser/m8-scale-lanes.test.mjs (the 5,000 cards in ten lanes). One file held all
// three at first, and took 114 s of the 120 s the runner gives a file when four files run at once.
import { suite } from './assert.mjs'
import { launch, openApp, distText, fileWith } from './browser.mjs'
import { bigWorkspace } from './fixtures.mjs'
import { createClock } from '../../src/core/clock.js'
import { createStore } from '../../src/core/store.js'

const PART = globalThis.__m8scale // { name, boards: ['long' | 'big' | 'lanes'] }
const BOARDS = ['long', 'big', 'lanes']
if (!PART || typeof PART.name !== 'string' || !Array.isArray(PART.boards) || !PART.boards.length || PART.boards.some((name) => !BOARDS.includes(name))) throw new Error('tests/lib/m8-scale.mjs is the body of tests/browser/m8-scale*.test.mjs: run one of those')
const NAME = PART.name
const mine = (name) => PART.boards.includes(name)
const t = suite(NAME)
const startedAt = Date.now()
// `own` is the canvas's script in the frame that repaints one card, `made` the nodes it may make for it: a tile with
// all ten parts showing is some 40 nodes.
// `long` is the budget of a repaint in the list of 5,000 cards, where the browser's own bookkeeping for 5,000 boxes
// (which of them are near the screen, and their layout) is most of a frame whatever the page does: see repaints().
const LIMIT = { open: 3000, repaint: 100, long: 250, move: 8, pickup: 100, own: 8, made: 80 }
// M8_BARE=1 runs the file without the made-up parts, to compare the timings (the assertions that count what the
// parts were asked fail then: there are none).
const BARE = process.env.M8_BARE === '1'
const TILE_PARTS = BARE ? 0 : 10
const LIST_PARTS = BARE ? 0 : 2
const q = (name) => '[data-test="' + name + '"]'
const note = (text) => console.log('# ' + text)
const ms = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + ' ms'
const sorted = (list) => list.slice().sort((a, b) => a - b)
function median(list) {
  const s = sorted(list)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const p95 = (list) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * 0.95))]
const show = (list) => 'median ' + ms(median(list)) + ', p95 ' + ms(p95(list)) + ', slowest ' + ms(Math.max(...list)) + ' of ' + list.length
/**
 * A budget is pass or fail. One that passes within 30% of its limit is pointed out in the log. PLANFILE_SLOWER is what
 * the limits are multiplied by on a machine that is known to be slow: .github/workflows/tests.yml sets it for the
 * shared machines of GitHub. Without it the limits are the ones above.
 */
const SLOWER = Math.max(1, Number(process.env.PLANFILE_SLOWER) || 1)
function budget(value, strict, name) {
  const limit = strict * SLOWER
  if (value >= limit * 0.7 && value < limit) note('NEAR LIMIT: ' + name + ' is within 30% of its limit of ' + limit + ' ms')
  return t.ok(value < limit, name, 'measured ' + ms(value) + ', the limit is ' + limit + ' ms')
}

const ANCHOR = 'function mountLists(ctx) {'
const TAP = ANCHOR + '\n  window.__ctx = ctx\n  if (window.__parts) window.__parts(ctx)\n  for (const name of ["openCard", "cardMenu", "listMenu"]) Object.defineProperty(ctx.hooks, name, { configurable: true, enumerable: true, get: () => (window.__hooks && window.__hooks[name]) || undefined, set() {} })'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-scale: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, TAP)

/**
 * One board: a list of `n` cards (labels, due dates and checklists among them) and three lists of eight.
 * `labels`: how many labels the workspace has (a card carries none to three of them); the fixture's own number when 0.
 */
function longList(n, labels = 0) {
  const data = bigWorkspace({ boards: 1, lists: 1, cards: n, checks: Math.round(n / 4), seed: 5, ...(labels ? { labels } : {}) })
  let at = Date.UTC(2026, 11, 2)
  let seed = 7
  const now = () => (at += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data, clock: createClock({ now, client: 'm8sc' }), now, rand })
  const board = store.list('board')[0]
  store.tx('more lists', (tx) => {
    for (const name of ['Next', 'Doing', 'Done']) {
      const list = tx.create('list', { board: board.id, name })
      for (let i = 1; i <= 8; i++) tx.create('card', { list, title: name + ' card ' + i })
    }
  })
  return store.data()
}

// Runs in the page before its scripts: the made-up parts; when the board came on screen, what a frame costs, what a
// pointer move costs; and what the page does while it handles a change and paints it.
function probes() {
  window.__hooks = { openCard() {}, cardMenu() {}, listMenu() {} }
  // ---- ten parts on a tile, two on a list; every call is counted (window.__n) ----
  window.__n = {}
  window.__parts = window.__bare ? null : (ctx) => {
    const s = ctx.store
    const count = (name) => (window.__n[name] = (window.__n[name] || 0) + 1)
    const el = (tag, cls, text, attrs) => {
      const node = document.createElement(tag)
      node.className = cls
      if (text !== undefined) node.textContent = text
      for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key])
      return node
    }
    const num = (card) => s.value(card, 'num') || 0
    const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'gray']
    // key, zone, order, what its signature reads, what it shows (null: nothing on this card)
    const tile = [
      ['cover', 'cover', 0, (card) => num(card) % 9, (card) => (num(card) % 9 === 0 ? el('div', 'pf-cover', undefined, { 'data-color': COLORS[num(card) % 8], role: 'img', 'aria-label': 'Cover' }) : null)],
      ['urgent', 'flag', 5, (card) => num(card) % 7, (card) => (num(card) % 7 === 0 ? el('span', 'pf-flag', 'Urgent', { 'data-tone': 'danger' }) : null)],
      ['blocked', 'flag', 60, (card) => num(card) % 11, (card) => (num(card) % 11 === 0 ? el('span', 'pf-flag', 'Blocked', { 'data-tone': 'warn' }) : null)],
      ['start', 'badge', 15, (card) => s.value(card, 'due') || '', (card) => (s.value(card, 'due') ? el('span', 'pf-badge', 'from ' + String(s.value(card, 'due')).slice(5, 10)) : null)],
      ['said', 'badge', 45, (card) => s.children(card.id, 'comment').length, (card) => (num(card) % 4 === 0 ? el('span', 'pf-badge', s.children(card.id, 'comment').length + ' said') : null)],
      ['links', 'badge', 50, (card) => num(card) % 5, (card) => (num(card) % 5 === 0 ? el('span', 'pf-badge', (num(card) % 3) + 1 + ' links') : null)],
      ['size', 'badge', 55, (card) => (s.value(card, 'title') || '').length, (card) => (num(card) % 6 === 0 ? el('span', 'pf-badge', (s.value(card, 'title') || '').length + ' pt') : null)],
      ['age', 'badge', 70, (card) => num(card) % 10, (card, view) => (num(card) % 10 === 0 ? el('span', 'pf-badge', typeof view.now === 'number' ? 'new' : '?') : null)],
      ['owner', 'face', 10, (card) => num(card) % 3, (card) => (num(card) % 3 === 0 ? el('span', 'pf-face', 'AB', { 'data-color': COLORS[num(card) % 8], title: 'Ada B.' }) : null)],
      ['helper', 'face', 20, (card) => num(card) % 8, (card) => (num(card) % 8 === 0 ? el('span', 'pf-face', 'CD', { title: 'Cy D.' }) : null)],
    ]
    for (const [key, zone, order, sig, paint] of tile) {
      ctx.parts.tile.push({ key, zone, order, sig: (card) => (count(key + '.sig'), String(sig(card))), paint: (card, view) => (count(key + '.paint'), paint(card, view)) })
    }
    ctx.parts.list.push(
      { key: 'load', zone: 'head', order: 10, sig: (list, shown) => (count('load.sig'), String(shown.length)), paint: (list, shown) => (count('load.paint'), shown.length > 100 ? el('span', 'pf-badge', 'long') : null) },
      { key: 'ticked', zone: 'foot', order: 10, sig: (list, shown) => (count('ticked.sig'), String(shown.reduce((sum, card) => sum + (s.value(card, 'done') === true ? 1 : 0), 0))), paint: (list, shown) => (count('ticked.paint'), el('span', '', shown.reduce((sum, card) => sum + (s.value(card, 'done') === true ? 1 : 0), 0) + ' done')) },
    )
  }
  // ---- what the page does while it handles a change and while it paints: nodes made, layout read ----
  // Counted while window.__work.on is set: by the test around a transaction, and around every frame callback of the
  // app (below). A read of layout in there would make the browser lay out a list of 5,000 cards before the paint.
  const work = (window.__work = { on: 0, made: 0, reads: [] })
  const wrap = (proto, name, kind, note) => {
    const d = Object.getOwnPropertyDescriptor(proto, name)
    if (!d) return
    const tell = function (fn) {
      return function (...args) {
        if (work.on > 0) note(name)
        return fn.apply(this, args)
      }
    }
    if (kind === 'call') Object.defineProperty(proto, name, { ...d, value: tell(d.value) })
    else Object.defineProperty(proto, name, { ...d, get: tell(d.get), set: d.set && kind === 'both' ? tell(d.set) : d.set })
  }
  const read = (name) => work.reads.push(name)
  const made = () => work.made++
  for (const name of ['createElement', 'createElementNS', 'createTextNode', 'createDocumentFragment', 'createComment']) wrap(Document.prototype, name, 'call', made)
  wrap(Node.prototype, 'cloneNode', 'call', made)
  for (const name of ['getBoundingClientRect', 'getClientRects', 'scrollIntoView', 'scrollIntoViewIfNeeded', 'scrollTo', 'scrollBy', 'scroll', 'checkVisibility', 'computedStyleMap']) wrap(Element.prototype, name, 'call', read)
  for (const name of ['clientWidth', 'clientHeight', 'clientTop', 'clientLeft', 'scrollWidth', 'scrollHeight']) wrap(Element.prototype, name, 'get', read)
  for (const name of ['scrollTop', 'scrollLeft']) wrap(Element.prototype, name, 'both', read)
  for (const name of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft', 'offsetParent', 'innerText']) wrap(HTMLElement.prototype, name, 'get', read)
  wrap(HTMLElement.prototype, 'focus', 'call', read)
  for (const name of ['getBoundingClientRect', 'getClientRects']) wrap(Range.prototype, name, 'call', read)
  for (const name of ['elementFromPoint', 'elementsFromPoint', 'caretRangeFromPoint']) wrap(Document.prototype, name, 'call', read)
  const styleOf = window.getComputedStyle
  window.getComputedStyle = function (...args) {
    if (work.on > 0) read('getComputedStyle')
    return styleOf.apply(window, args)
  }
  const raf = window.requestAnimationFrame.bind(window)
  window.__frame = () => new Promise((resolve) => raf(resolve))
  window.__shown = null
  ;(function look() {
    if (document.querySelector('[data-test="card-tile"]')) {
      const first = performance.now()
      raf(() => raf(() => (window.__shown = { first, painted: performance.now() })))
    } else raf(look)
  })()
  // what the app does in its own frame callbacks
  window.__raf = []
  window.requestAnimationFrame = (fn) =>
    raf((time) => {
      const t0 = performance.now()
      work.on++
      try {
        fn(time)
      } finally {
        work.on--
      }
      window.__raf.push(performance.now() - t0)
    })
  // a pointer move: the app's handlers, then the layout they made necessary; and where the copy in flight is
  window.__moves = []
  let moveAt = 0
  let layers = null
  window.addEventListener('pointermove', () => (moveAt = performance.now()), true)
  window.addEventListener('pointermove', (event) => {
    void document.body.offsetHeight
    const cost = performance.now() - moveAt
    layers = layers || document.querySelector('.pf-layers')
    const ghost = layers && Array.prototype.find.call(layers.children, (el) => el.classList.contains('pf-ghost'))
    const at = ghost && /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(ghost.style.transform)
    window.__moves.push([cost, at ? Math.round(event.clientX) - Number(at[1]) : null, at ? Math.round(event.clientY) - Number(at[2]) : null])
  })
  // a click on a tick: from the click to the frame after the one that painted it
  window.__clicks = []
  window.addEventListener('click', (event) => {
    if (!event.target.closest || !event.target.closest('[data-test="card-done"]')) return
    const t0 = performance.now()
    raf(() => raf(() => window.__clicks.push(performance.now() - t0)))
  }, true)
  // The box that scrolls the cards of the first list up and down: the list's own, or, in swimlanes, the canvas.
  window.__box = () => {
    const canvas = document.querySelector('[data-test="canvas"]')
    return canvas.hasAttribute('data-lanes') ? canvas : document.querySelector('[data-test="list-cards"]')
  }
  // Where the cards of the first list can be seen: the middle of its column, and from where to where down the page
  // (in swimlanes the list headers stay on top of the canvas: the cards show below them).
  window.__view = () => {
    const box = window.__box()
    const first = document.querySelector('[data-test="list-cards"]')
    const [r, c] = [box.getBoundingClientRect(), first.getBoundingClientRect()]
    const lanes = box !== first
    const top = lanes ? document.querySelector('[data-test="list-column"] .pf-list-head').getBoundingClientRect().bottom : r.top
    return { lanes, x: c.left + c.width / 2, top, bottom: lanes ? r.top + box.clientHeight : r.bottom }
  }
  // Whether what is seen at five heights of the first list is a drawn card (or the list's own ground between two:
  // in swimlanes also the header of a lane or the foot of a cell, whatever of the canvas is not a card).
  window.__blank = () => {
    const box = window.__box()
    const view = window.__view()
    let blank = 0
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const el = document.elementFromPoint(view.x, view.top + (view.bottom - view.top) * f)
      const tile = el && el.closest('[data-test="card-tile"]')
      const title = tile && tile.querySelector('[data-test="card-title"]')
      const ground = view.lanes ? !!el && !tile && box.contains(el) : el === box
      if (!ground && !(title && title.checkVisibility({ contentVisibilityAuto: true }))) blank++
    }
    return blank
  }
  // The tiles of the first list, in the order of the page.
  window.__tiles = () => document.querySelector('[data-test="list-column"]').querySelectorAll('[data-test="card-tile"]')
}

const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const seedAndLink = (page, name) =>
  inPage(page, async (n) => {
    await window.__t.seed(n, await (await fetch(location.href)).text())
    await window.__t.link(n)
    await window.__t.saved(20000)
  }, name)

/** What is drawn against what the store holds for the open board. */
const census = (page) =>
  inPage(page, () => {
    const s = window.planfile.store
    const live = (r) => s.value(r, 'archived') !== true
    const board = window.__ctx.board()
    const lists = s.children(board.id, 'list').filter(live)
    const tiles = Array.from(document.querySelectorAll('[data-test="card-tile"]'))
    const order = lists.flatMap((l) => s.children(l.id, 'card').filter(live).map((c) => c.id))
    return {
      lists: lists.length,
      columns: document.querySelectorAll('[data-test="list-column"]').length,
      cards: order.length,
      tiles: tiles.length,
      inOrder: tiles.every((el, i) => el.getAttribute('data-id') === order[i]),
      drawn: tiles.filter((el) => el.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })).length,
      all: s.list('card').length,
      elements: document.getElementsByTagName('*').length,
      asked: { ...window.__n },
    }
  })

/** How often the tile parts and the list parts were asked, by the counts `asked`: each a sorted list without repeats. */
function askedOf(asked) {
  const LIST = ['load', 'ticked']
  const pick = (end, list) => Array.from(new Set(Object.keys(asked).filter((name) => name.endsWith(end) && LIST.includes(name.split('.')[0]) === list).map((name) => asked[name]))).sort((a, b) => a - b)
  return { tileSig: pick('.sig', false), tilePaint: pick('.paint', false), listSig: pick('.sig', true), listPaint: pick('.paint', true), parts: [Object.keys(asked).filter((name) => name.endsWith('.sig') && !LIST.includes(name.split('.')[0])).length, Object.keys(asked).filter((name) => name.endsWith('.sig') && LIST.includes(name.split('.')[0])).length] }
}

/** Opening the board asked every part once for every tile and every list: no tile was drawn twice. */
function firstPaint(c, what) {
  if (BARE) return
  const a = askedOf(c.asked)
  t.eq([a.parts, a.tileSig, a.tilePaint, a.listSig, a.listPaint], [[TILE_PARTS, LIST_PARTS], [c.tiles], [c.tiles], [c.columns], [c.columns]], what + ': to open the board each of the ' + TILE_PARTS + ' tile parts gave one signature for every tile and painted every tile once (' + c.tiles + '), each of the ' + LIST_PARTS + ' list parts once for every list (' + c.columns + ')')
}

/** Three cold loads of `url`; the third page is kept. → { page, opened: [ms], first: [ms] } */
async function coldLoads(ctx, url, what) {
  const opened = []
  const first = []
  const errors = []
  let page = null
  for (let i = 0; i < 3; i++) {
    if (page) {
      errors.push(...page.errors)
      await page.close()
    }
    page = await openApp(ctx, url, { view: 'board', init: (BARE ? 'window.__bare = true;' : '') + '(' + probes.toString() + ')()' })
    await page.waitForFunction(() => window.__shown !== null, null, { timeout: 30000 })
    const shown = await inPage(page, () => window.__shown)
    opened.push(shown.painted)
    first.push(shown.first)
  }
  note(what + ': on screen after ' + opened.map(ms).join(', ') + ' (the first card was in the page after ' + first.map(ms).join(', ') + ')')
  t.eq(errors, [], what + ': the first two loads made no console error')
  return { page, opened }
}

/**
 * One-card changes on the open board: by a transaction from the page, then by real clicks on ticks.
 * What a repaint is made of is counted, and those counts are the proof that it is the work of one card whatever the
 * size of the list: they are the same on a busy machine. The time is a budget on the median beside them.
 */
async function repaints(page, what, limit) {
  const within = limit === LIMIT.repaint ? 'in under 100 ms' : 'within ' + limit + ' ms (in a list this long the browser itself needs most of a frame to keep track of 5,000 boxes; that is not the page\'s work, which is counted above and timed below)'
  const byTx = await inPage(page, async () => {
    const s = window.planfile.store
    const canvas = document.querySelector('[data-test="canvas"]')
    const tiles = Array.from(document.querySelectorAll('[data-test="card-tile"]'))
    // (Seven changes: each waits for the save of the one before, half a second and more with this many cards, and
    // what is counted is the same for every one of them; the timings are judged by their median.)
    const ids = Array.from({ length: 7 }, (_, i) => tiles[i * 2].getAttribute('data-id'))
    const work = window.__work
    const [painted, callback, drawn, asked, made, reads] = [[], [], [], [], [], []]
    for (let i = 0; i < ids.length; i++) {
      await window.__t.saved(20000) // the change before this one is in the file: no save runs into the measurement
      await window.__frame()
      window.__raf.length = 0
      // which tiles the paint touches: every change to the page under the canvas is noted with the tile it is in
      const touched = new Set()
      const noted = (records) => {
        for (const record of records) {
          const at = record.target.nodeType === 1 ? record.target : record.target.parentElement
          const tile = at && at.closest('[data-test="card-tile"]')
          touched.add(tile ? tile.getAttribute('data-id') : '(' + ((at && (at.getAttribute('data-test') || at.className)) || 'gone') + ')')
        }
      }
      const watcher = new MutationObserver(noted)
      watcher.observe(canvas, { subtree: true, childList: true, attributes: true, characterData: true })
      const before = { ...window.__n }
      work.made = 0
      work.reads = []
      const title = 'Repainted ' + i + (i % 2 ? ', with a much longer title that wraps over several lines of its card, so that the height of the card changes and every card under it moves' : '')
      const t0 = performance.now()
      work.on++
      s.tx('Retitle', (tx) => tx.update(ids[i], { title }))
      work.on--
      await window.__frame() // the canvas paints in this frame
      noted(watcher.takeRecords())
      watcher.disconnect()
      void document.body.offsetHeight
      await window.__frame() // and this one begins when that frame is done
      painted.push(performance.now() - t0)
      callback.push(Math.max(0, ...window.__raf))
      drawn.push(Array.from(touched).map((id) => (id === ids[i] ? 'it' : id)))
      const calls = {}
      for (const name of Object.keys(window.__n)) if (window.__n[name] !== (before[name] || 0)) calls[name] = window.__n[name] - (before[name] || 0)
      asked.push(calls)
      made.push(work.made)
      reads.push(work.reads.slice())
    }
    const shown = ids.map((id) => document.querySelector('[data-test="card-tile"][data-id="' + id + '"] [data-test="card-title"]').textContent)
    return { painted, callback, drawn, asked, made, reads, right: shown.every((text, i) => text.startsWith('Repainted ' + i)) }
  })
  const n = byTx.painted.length
  t.ok(byTx.right, what + ': each of the ' + n + ' changed cards shows its new title')
  // ---- counted: the same on any machine ----
  t.eq(byTx.drawn, Array.from({ length: n }, () => ['it']), what + ': a change to one card draws one tile again: nothing else under the canvas is touched, not another tile, not the list')
  const sigs = (calls) => Object.keys(calls).filter((name) => name.endsWith('.sig')).map((name) => calls[name])
  const paints = (calls) => Object.keys(calls).filter((name) => name.endsWith('.paint')).map((name) => calls[name])
  const once = (count) => Array.from({ length: count }, () => 1)
  t.ok(byTx.asked.every((calls) => JSON.stringify([sigs(calls), paints(calls)]) === JSON.stringify([once(TILE_PARTS + LIST_PARTS), once(TILE_PARTS)])), what + ': and asks every part about that card only: each of the ' + TILE_PARTS + ' tile parts gives one signature and paints once, each of the ' + LIST_PARTS + ' list parts gives one signature and, as it says what it said before, does not paint', JSON.stringify(byTx.asked[0]))
  t.ok(Math.max(...byTx.made) <= LIMIT.made && Math.min(...byTx.made) > 0, what + ': it makes the nodes of one tile (' + Math.min(...byTx.made) + ' to ' + Math.max(...byTx.made) + ' nodes, parts included; the limit is ' + LIMIT.made + ')', byTx.made.join(', '))
  t.eq(byTx.reads.flat(), [], what + ': and the page reads no layout while it handles the change and paints it (no box, no scroll position, no computed style, no focus moved): the browser lays the list out once, when it draws the frame')
  // ---- timed: the budget is the median ----
  budget(median(byTx.painted), limit, what + ': a one-card change is repainted ' + within + ' (from the transaction to the frame after the paint: ' + show(byTx.painted) + ')')
  budget(median(byTx.callback), LIMIT.own, what + ': of which the page\'s own script in the frame of the paint is under ' + LIMIT.own + ' ms (' + show(byTx.callback) + '); the rest is two frames of the screen and the browser\'s layout')

  // ---- a paint that is asked for and finds nothing changed ----
  // (ctx.schedule() is what a module calls when something outside the store has changed: every tile is asked.)
  const idle = await inPage(page, async () => {
    const work = window.__work
    const [script, touched, made, reads] = [[], [], [], []]
    let asked = null
    for (let i = 0; i < 5; i++) {
      await window.__frame()
      window.__raf.length = 0
      let records = 0
      const watcher = new MutationObserver((list) => (records += list.length))
      watcher.observe(document.querySelector('[data-test="canvas"]'), { subtree: true, childList: true, attributes: true, characterData: true })
      const before = { ...window.__n }
      work.made = 0
      work.reads = []
      window.__ctx.schedule()
      await window.__frame()
      records += watcher.takeRecords().length
      watcher.disconnect()
      script.push(Math.max(0, ...window.__raf))
      touched.push(records)
      made.push(work.made)
      reads.push(work.reads.slice())
      asked = {}
      for (const name of Object.keys(window.__n)) if (window.__n[name] !== (before[name] || 0)) asked[name] = window.__n[name] - (before[name] || 0)
    }
    return { script, touched, made, reads, asked, tiles: document.querySelectorAll('[data-test="card-tile"]').length, lists: document.querySelectorAll('[data-test="list-column"]').length }
  })
  const whole = askedOf(idle.asked)
  t.eq([idle.touched, idle.made, idle.reads.flat(), whole.tileSig, whole.tilePaint, whole.listSig, whole.listPaint], [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [], BARE ? [] : [idle.tiles], [], BARE ? [] : [idle.lists], []], what + ': a paint that is asked for and finds nothing changed asks every part for its signature once for each of the ' + idle.tiles + ' tiles and paints nothing: no element under the canvas is touched, no node is made, no layout is read')
  // (Counted above; the time is a wide net, for the day a paint that has nothing to do starts doing something long.)
  budget(median(idle.script), limit, what + ': and its script takes well under ' + limit + ' ms (' + show(idle.script) + ')')

  // real clicks on the ticks of cards in view
  const states = () => inPage(page, () => Array.from(document.querySelectorAll('[data-test="card-tile"]')).slice(0, 6).map((el) => el.getAttribute('data-done')))
  const before = await states()
  await inPage(page, () => (window.__clicks.length = 0))
  const ticks = page.locator(q('card-tile')).locator(q('card-done'))
  for (let i = 0; i < 6; i++) {
    await inPage(page, () => window.__t.saved(20000))
    await ticks.nth(i).click()
    await page.waitForFunction((n) => window.__clicks.length > n, i)
  }
  const took = await inPage(page, () => window.__clicks.slice())
  t.eq(await states(), before.map((done) => String(done !== 'true')), what + ': six ticks were clicked and each of the six cards changed its state')
  budget(median(took), limit, what + ': a click on a tick is on screen ' + (limit === LIMIT.repaint ? 'in under 100 ms' : 'within ' + limit + ' ms') + ' (from the click to the frame after the paint: ' + show(took) + ')')
}

/**
 * Scroll the first list (in swimlanes: the board): set positions down it (up to 50 steps of more than a screen), a
 * leap to its end, then a real wheel. `from`: where down the box all of it starts, so that in swimlanes the way leads
 * over the borders of lanes.
 */
async function scrolls(page, what, from = 0) {
  const set = await inPage(page, async (start) => {
    const box = window.__box()
    if (start) {
      box.scrollTop = start // a leap to where it starts: it gets its frames, as every leap here
      for (let i = 0; i < 4; i++) await window.__frame()
      start = box.scrollTop
    }
    const gaps = []
    let blank = 0
    let last = performance.now()
    let steps = 0
    const end = box.scrollHeight - box.clientHeight
    for (let y = start; y < Math.min(end, start + 35000); y += 700) {
      box.scrollTop = y
      await window.__frame()
      const now = performance.now()
      gaps.push(now - last)
      last = now
      steps++
      blank += window.__blank()
    }
    // And one leap to the far end, where no card was ever drawn. The browser decides at the end of a frame which
    // cards to draw in the next: after a leap the cards show as empty tiles for one frame, then they are drawn.
    box.scrollTop = box.scrollHeight
    const leap = []
    for (let i = 0; i < 6; i++) {
      await window.__frame()
      leap.push(window.__blank())
    }
    box.scrollTop = box.scrollHeight // their heights are known now: the end is where it is
    await window.__frame()
    await window.__frame()
    const tiles = window.__tiles()
    const lastTile = tiles[tiles.length - 1]
    const atEnd = window.__blank() === 0 && box.scrollTop >= box.scrollHeight - box.clientHeight - 1 && lastTile.getBoundingClientRect().bottom <= window.__view().bottom + 1 && lastTile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })
    return { gaps, blank, steps, leap, atEnd, height: box.scrollHeight }
  }, from)
  t.eq(set.blank, 0, what + ': scrolled in ' + set.steps + ' steps of 700 px, a screen and more per frame, the list shows drawn cards at every probe (five heights a step): no blank gaps')
  const filled = set.leap.findIndex((n, i) => set.leap.slice(i).every((x) => x === 0))
  t.ok(filled >= 0 && filled <= 2 && set.atEnd, what + ': after one leap to the far end, to cards that were never drawn, the cards are drawn by the second frame, and the list comes to rest on its last card', JSON.stringify([set.leap, set.atEnd]))
  note(what + ': blank probes in the six frames after the leap: ' + set.leap.join(', ') + '; time between two frames while scrolling by set positions: ' + show(set.gaps) + '; the list is ' + set.height + ' px high')

  /** Back to where it started, and drawn there: a leap again, which gets its frames. */
  const back = () =>
    inPage(page, async (start) => {
      window.__box().scrollTop = start
      for (let i = 0; i < 4; i++) await window.__frame()
    }, from)
  await back()
  const over = await inPage(page, () => window.__view())
  await page.mouse.move(over.x, (over.top + over.bottom) / 2)
  /**
   * Turn a real wheel `notches` times by `by` pixels and look at every frame meanwhile.
   * The page sets the pace, not the clock: a notch is sent when the page has taken the one before (that is when
   * the browser answers) and has drawn a frame since. So no two notches ever fall into one frame, on a quiet machine
   * and on a busy one alike, and how far the list goes in a frame is a matter of the notch alone. (Paced by the
   * clock, 8 ms a notch, two notches of the fling shared a frame now and then, 1,800 px at once: those frames were
   * its blank probes, 0 to 13 of some 450 on a quiet machine, and past the limit on a busy one.) Nor does it wait a
   * set time at the end: it waits until the list is where the wheel sent it.
   */
  const wheel = async (notches, by) => {
    await inPage(page, () => {
      const w = (window.__wheel = { on: true, gaps: [], blank: 0, frames: 0, last: performance.now() })
      const step = () => {
        const now = performance.now()
        w.gaps.push(now - w.last)
        w.last = now
        w.frames++
        w.blank += window.__blank()
        if (w.on) window.__frame().then(step)
      }
      window.__frame().then(step)
    })
    const t0 = Date.now()
    for (let i = 0; i < notches; i++) {
      await page.mouse.wheel(0, by)
      await inPage(page, () => window.__frame())
    }
    const took = Date.now() - t0
    const turning = await inPage(page, () => window.__wheel.frames)
    const there = await page.waitForFunction(([start, far]) => {
      const box = window.__box()
      return box.scrollTop >= Math.min(start + far, box.scrollHeight - box.clientHeight) - 1
    }, [from, notches * by], { timeout: 30000 }).then(() => true, () => false)
    const seen = await inPage(page, async (start) => {
      await window.__frame() // the frame in which it arrived is looked at as well
      await window.__frame()
      window.__wheel.on = false
      return { ...window.__wheel, top: window.__box().scrollTop - start }
    }, from)
    await back()
    return { ...seen, there, turning, speed: Math.round((seen.top / took) * 1000), each: Math.round((notches * by) / turning) }
  }
  // a brisk turn of the wheel: about a screen of cards every tenth of a second
  const brisk = await wheel(60, 120)
  t.ok(brisk.blank === 0 && brisk.top > 5000 && brisk.there, what + ': turned briskly with a real wheel (60 notches of 120 px, to ' + Math.round(brisk.top) + ' px at about ' + brisk.speed + ' px a second), the list shows drawn cards in every frame (' + brisk.frames + ' frames, five probes each): no blank gaps', JSON.stringify([brisk.blank, brisk.top, brisk.there]))
  note(what + ': the brisk wheel turned through ' + brisk.turning + ' frames of the page, ' + brisk.each + ' px a frame; time between two frames: ' + show(brisk.gaps))
  // a fling far beyond that, a screen and a half a notch: the browser draws the cards a frame after they come into
  // reach, so some frames may show the outline of a card before its content. It must stay the exception.
  const fling = await wheel(30, 1200)
  const share = fling.blank / (fling.frames * 5)
  t.ok(share < 0.05 && fling.top > 5000 && fling.there, what + ': flung with the wheel (30 notches of 1,200 px, about ' + fling.speed + ' px a second), ' + fling.blank + ' of ' + fling.frames * 5 + ' probes met a card that was not drawn yet: under one in twenty', JSON.stringify([fling.blank, fling.frames, fling.top, fling.there]))
  note(what + ': the fling turned through ' + fling.turning + ' frames of the page, ' + fling.each + ' px a frame; time between two frames: ' + show(fling.gaps))
  await inPage(page, async () => {
    window.__box().scrollTop = 0
    for (let i = 0; i < 4; i++) await window.__frame()
  })
}

/** Pick a card up at `from` and carry it along `path`; → the cost of every pointer move and where the copy was. */
async function carry(page, from, path) {
  await inPage(page, () => (window.__moves.length = 0))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await inPage(page, () => (window.__moves.length = 0))
  await page.mouse.move(from.x + 3, from.y + 5) // past the threshold: this move picks the card up
  for (const [x, y] of path) await page.mouse.move(x, y)
  const moves = await inPage(page, () => window.__moves.slice())
  const offs = moves.slice(1).filter((m) => m[1] !== null)
  const spread = (i) => (offs.length ? Math.max(...offs.map((m) => m[i])) - Math.min(...offs.map((m) => m[i])) : -1)
  return { pickup: moves[0][0], costs: moves.slice(1).map((m) => m[0]), flying: offs.length, drift: [spread(1), spread(2)] }
}

async function drags(page, what, deep) {
  const first = await page.locator(q('card-tile')).first().boundingBox()
  const from = { x: first.x + first.width / 2, y: first.y + first.height / 2 }
  const path = []
  for (let i = 0; i < 60; i++) path.push([from.x + (i % 7), from.y + 8 + i * 8]) // down the list
  for (let i = 0; i < 40; i++) path.push([from.x + i * 12, from.y + 300 - i * 4]) // and across the lists
  // picked up three times: the budget is the median, as for every other timing here
  const pickups = []
  for (let i = 0; i < 2; i++) {
    pickups.push((await carry(page, from, [[from.x + 5, from.y + 9]])).pickup)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await inPage(page, () => window.__frame().then(window.__frame))
  }
  const top = await carry(page, from, path)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  pickups.push(top.pickup)
  budget(median(top.costs), LIMIT.move, what + ': a card in flight keeps up with the pointer: the page\'s work for one pointer move takes under 8 ms, half a frame (' + show(top.costs) + ')')
  budget(median(pickups), LIMIT.pickup, what + ': picking a card up takes under 100 ms (' + show(pickups) + ')')
  t.ok(top.flying === path.length && top.drift[0] <= 1 && top.drift[1] <= 1, what + ': on every one of the ' + path.length + ' moves the copy is where the pointer is, to the pixel, within the handling of that move', JSON.stringify([top.flying, top.drift]))
  if (!deep) return

  // deep in the list, among cards that were never drawn: pick one up, carry it down, let it go
  await inPage(page, () => {
    const box = document.querySelector('[data-test="list-cards"]')
    box.scrollTop = box.scrollHeight / 2
  })
  // (the cards there are drawn a frame or two after the leap, and their heights move the list once more: wait
  // until the card under the point is drawn and has stayed where it is for two frames)
  await page.waitForFunction(() => {
    const box = document.querySelector('[data-test="list-cards"]')
    const r = box.getBoundingClientRect()
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + 160)
    const tile = el && el.closest('[data-test="card-tile"]')
    const drawn = !!tile && tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })
    const now = drawn ? tile.getAttribute('data-id') + '@' + Math.round(tile.getBoundingClientRect().top) + '@' + Math.round(box.scrollTop) : null
    const seen = (window.__still = window.__still && window.__still.at === now ? window.__still : { at: now, frames: 0 })
    seen.frames++
    return drawn && seen.frames > 2
  }, null, { polling: 'raf', timeout: 30000 })
  const mid = await inPage(page, () => {
    const box = document.querySelector('[data-test="list-cards"]')
    const r = box.getBoundingClientRect()
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + 160).closest('[data-test="card-tile"]')
    const b = el.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, id: el.getAttribute('data-id'), index: Array.prototype.indexOf.call(box.children, el) }
  })
  const down = []
  for (let i = 0; i < 60; i++) down.push([mid.x + (i % 7), mid.y + 8 + i * 5])
  const picked = []
  for (let i = 0; i < 2; i++) {
    picked.push((await carry(page, mid, [[mid.x + 5, mid.y + 9]])).pickup)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await inPage(page, () => window.__frame().then(window.__frame))
  }
  const there = await carry(page, mid, down)
  picked.push(there.pickup)
  const gap = await inPage(page, () => {
    const el = document.querySelector('.pf-card[data-dragging]')
    return el ? Array.prototype.indexOf.call(el.parentNode.children, el) : -1
  })
  await page.mouse.up()
  await page.waitForFunction((id) => !document.querySelector('[data-test="drag-ghost"]') && !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), mid.id)
  const landed = await inPage(page, (id) => {
    const s = window.planfile.store
    const card = s.get(id)
    const order = s.children(s.value(card, 'list'), 'card').filter((c) => s.value(c, 'archived') !== true).map((c) => c.id)
    const tile = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]')
    return { store: order.indexOf(id), page: Array.prototype.indexOf.call(tile.parentNode.children, tile) }
  }, mid.id)
  budget(median(there.costs), LIMIT.move, what + ': in the middle of the list a pointer move costs no more (' + show(there.costs) + ')')
  budget(median(picked), LIMIT.pickup, what + ': and a card there is picked up in under 100 ms (' + show(picked) + ')')
  t.ok(mid.index > 2000 && gap > mid.index && landed.store === gap && landed.page === gap, what + ': let go there, the card (number ' + (mid.index + 1) + ' of the list) lands where the gap was (place ' + (gap + 1) + '): in the store and on the page', JSON.stringify([mid.index, gap, landed]))
  await inPage(page, () => window.planfile.store.undo())
  await inPage(page, () => (document.querySelector('[data-test="list-cards"]').scrollTop = 0))
}

/** The keyboard and focusCard reach cards that were never drawn. */
async function reach(page, what) {
  const far = await inPage(page, async () => {
    const tiles = window.__tiles()
    // (four fifths down the list; in swimlanes not the last card of its lane, where "Add a card" is the next stop)
    let n = Math.floor(tiles.length * 0.8)
    while (tiles[n + 1].parentNode !== tiles[n].parentNode) n++
    const tile = tiles[n]
    const before = tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })
    tile.focus()
    await window.__frame()
    await window.__frame()
    const r = tile.getBoundingClientRect()
    const b = window.__view()
    return { n, before, focused: document.activeElement === tile, drawn: tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true }), inView: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, next: tiles[n + 1].getAttribute('data-id'), id: tile.getAttribute('data-id') }
  })
  t.eq([far.before, far.focused, far.drawn, far.inView], [false, true, true, true], what + ': card ' + (far.n + 1) + ', which was never drawn, takes the focus: it is scrolled into view and drawn')
  const focus = () =>
    inPage(page, () => {
      const el = document.activeElement
      const owner = el.closest('[data-id]')
      return [el.getAttribute('data-test'), owner ? owner.getAttribute('data-id') : null]
    })
  const walk = []
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    walk.push(await focus())
  }
  t.eq(walk, [['card-done', far.id], ['card-menu', far.id], ['card-tile', far.next]], what + ': Tab goes on from there in the order of the page: its tick, its quick-edit button, the next card')
  const hook = await inPage(page, async () => {
    const tiles = window.__tiles()
    const tile = tiles[Math.floor(tiles.length * 0.35)]
    const t0 = performance.now()
    window.__ctx.hooks.focusCard(tile.getAttribute('data-id'))
    const took = performance.now() - t0
    await window.__frame()
    await window.__frame()
    const r = tile.getBoundingClientRect()
    const b = window.__view()
    return { took, focused: document.activeElement === tile, inView: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, drawn: tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true }) }
  })
  t.eq([hook.focused, hook.inView, hook.drawn], [true, true, true], what + ': the hook focusCard brings a card from another part of the list into view, drawn and focused (' + ms(hook.took) + ')')
  await inPage(page, () => {
    document.activeElement.blur()
    window.__box().scrollTop = 0
  })
}

/** In swimlanes: what is drawn against what the store holds and where the lanes part says each card belongs. */
const laneCensus = (page) =>
  inPage(page, () => {
    const s = window.planfile.store
    const live = (r) => s.value(r, 'archived') !== true
    const rows = window.__ctx.lists.lanes()
    const lists = s.children(window.__ctx.board().id, 'list').filter(live)
    const sizes = {}
    let [cards, right] = [0, 0]
    for (const list of lists) {
      const want = {}
      for (const card of s.children(list.id, 'card').filter(live)) {
        const lane = rows.of(card)
        ;(want[lane] = want[lane] || []).push(card.id)
        sizes[lane] = (sizes[lane] || 0) + 1
        cards++
      }
      const col = document.querySelector('[data-test="list-column"][data-id="' + list.id + '"]')
      for (const cell of col.querySelectorAll('[data-test="lane-cell"]')) {
        const ids = Array.from(cell.querySelectorAll('[data-test="card-tile"]'), (el) => el.getAttribute('data-id'))
        const mine = want[cell.getAttribute('data-lane')] || []
        if (ids.length === mine.length && ids.every((id, i) => id === mine[i])) right += ids.length
      }
    }
    const tiles = Array.from(document.querySelectorAll('[data-test="card-tile"]'))
    return {
      key: rows.key,
      lanes: Array.from(document.querySelectorAll('[data-test="lane"]'), (el) => el.getAttribute('data-lane')),
      ids: rows.ids,
      counts: Array.from(document.querySelectorAll('[data-test="lane-count"]'), (el) => el.textContent),
      sizes: rows.ids.map((id) => String(sizes[id] || 0)),
      columns: document.querySelectorAll('[data-test="list-column"]').length,
      cells: document.querySelectorAll('[data-test="lane-cell"]').length,
      cards,
      tiles: tiles.length,
      right,
      drawn: tiles.filter((el) => el.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })).length,
      elements: document.getElementsByTagName('*').length,
      asked: { ...window.__n },
    }
  })

/**
 * In swimlanes, deep down the board: a card near the foot of one lane is carried over the header of the next lane
 * and let go among the cards there. → what a pointer move cost on the way, and where the card went.
 */
async function laneDrop(page, what, above, lane) {
  // The header of that lane to the middle of what is in view. (Its place moves as the cards above it are drawn and
  // take their heights: it is brought there until it stays, and the last card of the lane above it is drawn.)
  await inPage(page, () => (window.__still = 0))
  await page.waitForFunction(([up, id]) => {
    const view = window.__view()
    const tiles = document.querySelector('[data-test="list-column"] [data-test="lane-cell"][data-lane="' + up + '"]').querySelectorAll('[data-test="card-tile"]')
    const bar = document.querySelector('[data-test="lane"][data-lane="' + id + '"]').getBoundingClientRect()
    const off = Math.round(bar.top - (view.top + view.bottom) / 2)
    if (off !== 0 || !tiles[tiles.length - 1].querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })) {
      window.__still = 0
      if (off !== 0) window.__box().scrollTop += off
      return false
    }
    return ++window.__still > 2
  }, [above, lane], { polling: 'raf', timeout: 30000 })
  const mid = await inPage(page, ([up, id]) => {
    const rows = window.__ctx.lists.lanes()
    const s = window.planfile.store
    const tiles = document.querySelector('[data-test="list-column"] [data-test="lane-cell"][data-lane="' + up + '"]').querySelectorAll('[data-test="card-tile"]')
    const el = tiles[tiles.length - 1]
    const b = el.getBoundingClientRect()
    const card = s.get(el.getAttribute('data-id'))
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, bar: Math.round(document.querySelector('[data-test="lane"][data-lane="' + id + '"]').getBoundingClientRect().top), id: card.id, lane: rows.of(card), index: Array.prototype.indexOf.call(window.__tiles(), el), place: s.children(s.value(card, 'list'), 'card').map((c) => c.id).indexOf(card.id), labels: s.value(card, 'labels').join() }
  }, [above, lane])
  // down over the header of the lane and some 150 px into its cards
  const down = []
  const far = mid.bar - mid.y + 150
  for (let i = 1; i <= 50; i++) down.push([mid.x + (i % 7), mid.y + 5 + Math.round((far * i) / 50)])
  const there = await carry(page, mid, down)
  const gap = await inPage(page, () => {
    const el = document.querySelector('.pf-card[data-dragging]')
    if (!el) return null
    let next = el.nextElementSibling
    while (next && (!next.matches('[data-test="card-tile"]') || next.hasAttribute('data-away'))) next = next.nextElementSibling
    return { lane: el.closest('[data-test="lane-cell"]').getAttribute('data-lane'), next: next ? next.getAttribute('data-id') : null }
  })
  await page.mouse.up()
  await page.waitForFunction(() => !document.querySelector('[data-test="drag-ghost"]') && !document.querySelector('.pf-card[data-dragging]'))
  const where = (id) =>
    inPage(page, (cardId) => {
      const s = window.planfile.store
      const rows = window.__ctx.lists.lanes()
      const card = s.get(cardId)
      const lane = rows.of(card)
      const order = s.children(s.value(card, 'list'), 'card').filter((c) => s.value(c, 'archived') !== true)
      const after = order.slice(order.findIndex((c) => c.id === cardId) + 1).find((c) => rows.of(c) === lane)
      const tile = document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"]')
      const next = tile.nextElementSibling
      return { lane, next: after ? after.id : null, cell: tile.closest('[data-test="lane-cell"]').getAttribute('data-lane'), tileNext: next && next.matches('[data-test="card-tile"]') ? next.getAttribute('data-id') : null, place: order.findIndex((c) => c.id === cardId), labels: s.value(card, 'labels').join() }
    }, id)
  const landed = await where(mid.id)
  await inPage(page, () => window.planfile.store.undo())
  await page.waitForFunction(([id, lane]) => {
    const tile = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]')
    return !!tile && tile.closest('[data-test="lane-cell"]').getAttribute('data-lane') === lane
  }, [mid.id, mid.lane])
  const undone = await where(mid.id)
  await inPage(page, () => (window.__box().scrollTop = 0))
  return { mid, gap, landed, undone, costs: there.costs, pickup: there.pickup, flying: there.flying, moves: down.length, drift: there.drift }
}

/**
 * What the parts cost: every tile of the board is drawn again, in turn without parts and with them, and the script
 * of that paint is timed. (A paint draws every tile again when the parts are not the ones it saw last.)
 */
async function partsCost(page, what) {
  const cost = await inPage(page, async () => {
    const parts = window.__ctx.parts
    const kept = { tile: parts.tile.slice(), list: parts.list.slice() }
    const tiles = document.querySelectorAll('[data-test="card-tile"]').length
    const redraw = async (on) => {
      parts.tile.length = 0
      parts.list.length = 0
      if (on) {
        parts.tile.push(...kept.tile)
        parts.list.push(...kept.list)
      }
      await window.__frame()
      window.__raf.length = 0
      const before = { ...window.__n }
      window.__ctx.schedule()
      await window.__frame() // the canvas paints in this frame
      const script = Math.max(0, ...window.__raf)
      void document.body.offsetHeight
      await window.__frame()
      const asked = {}
      for (const name of Object.keys(window.__n)) asked[name] = window.__n[name] - (before[name] || 0)
      return { script, asked, shown: document.querySelectorAll('.pf-canvas .pf-face, .pf-canvas .pf-flag, .pf-canvas .pf-cover').length }
    }
    const [bare, full] = [[], []]
    for (let i = 0; i < 3; i++) {
      bare.push(await redraw(false))
      full.push(await redraw(true))
    }
    return { tiles, lists: document.querySelectorAll('[data-test="list-column"]').length, bare, full }
  })
  const [without, withParts] = [median(cost.bare.map((x) => x.script)), median(cost.full.map((x) => x.script))]
  const each = ((withParts - without) * 1000) / cost.tiles
  const a = askedOf(cost.full[2].asked)
  t.eq([cost.bare.map((x) => x.shown), cost.bare.map((x) => Object.values(x.asked).reduce((sum, k) => sum + k, 0)), a.tileSig, a.tilePaint, a.listSig, a.listPaint, cost.full[2].shown > cost.tiles / 4], [[0, 0, 0], [0, 0, 0], [cost.tiles], [cost.tiles], [cost.lists], [cost.lists], true], what + ': parts that are taken away are gone from every tile at the next paint and are not asked again; put back, each is asked once for every tile (' + cost.tiles + ') and every list, and shows again')
  note(what + ': WHAT THE PARTS COST: to draw all ' + cost.tiles + ' tiles again takes ' + ms(withParts) + ' of script with the ' + TILE_PARTS + ' tile parts and ' + LIST_PARTS + ' list parts and ' + ms(without) + ' without them (medians of three): ' + each.toFixed(1) + ' µs a tile for all of them, ' + (each / TILE_PARTS).toFixed(2) + ' µs a tile and part; they make ' + cost.full[2].shown + ' covers, flags and faces')
  t.ok(each < 200, what + ': ten parts on a tile cost well under a fifth of a millisecond of script a tile (' + each.toFixed(1) + ' µs)', String(each))
}

const b = await launch()
try {
  // =================================================================================================================
  // A list of 5,000 cards.
  // =================================================================================================================
  if (mine('long')) {
    const what = 'a list of 5,000 cards'
    const FILE = 'm8-scale-long.html'
    b.server.put('/' + FILE, fileWith(html, longList(5000)))
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
    const { page, opened } = await coldLoads(ctx, '/' + FILE, what)
    budget(median(opened), LIMIT.open, what + ': the board is on screen in under 3 s (median of three cold loads: ' + ms(median(opened)) + '; slowest ' + ms(Math.max(...opened)) + ')')
    const c = await census(page)
    t.eq([c.columns, c.tiles, c.inOrder], [4, 5024, true], what + ': every card of the board has its tile in the page, in the order of the store (' + c.tiles + ' tiles in ' + c.columns + ' lists, ' + c.elements + ' elements)')
    t.ok(c.drawn > 20 && c.drawn < 200, what + ': the browser draws only the cards near the part of the list that is in view (' + c.drawn + ' of ' + c.tiles + ')', String(c.drawn))
    firstPaint(c, what)
    await seedAndLink(page, FILE)
    await repaints(page, what, LIMIT.long)
    await scrolls(page, what)
    await drags(page, what, true)
    await reach(page, what)
    if (!BARE) await partsCost(page, what)
    t.eq(page.errors, [], what + ': no console error')
  }

  // =================================================================================================================
  // 20 boards, 200 lists, 20,000 cards.
  // =================================================================================================================
  if (mine('big')) {
    const what = '20 boards, 200 lists, 20,000 cards'
    const FILE = 'm8-scale-big.html'
    b.server.put('/' + FILE, fileWith(html, bigWorkspace({ boards: 20, lists: 200, cards: 20000, seed: 1 })))
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
    const { page, opened } = await coldLoads(ctx, '/' + FILE, what)
    budget(median(opened), LIMIT.open, what + ': the board is on screen in under 3 s (median of three cold loads: ' + ms(median(opened)) + '; slowest ' + ms(Math.max(...opened)) + ')')
    const c = await census(page)
    t.eq([c.all, c.columns, c.tiles, c.inOrder], [20000, c.lists, c.cards, true], what + ': only the open board is drawn, and all of it: ' + c.tiles + ' tiles in ' + c.columns + ' lists for its ' + c.cards + ' cards, of 20,000 in the workspace (' + c.elements + ' elements)')
    t.ok(c.cards > 500 && c.cards < 2000 && c.drawn < c.tiles, what + ': about a twentieth of the cards are on the open board, and of those the browser draws the ones in view (' + c.drawn + ')', JSON.stringify({ ...c, asked: null }))
    firstPaint(c, what)
    await seedAndLink(page, FILE)
    await repaints(page, what, LIMIT.repaint)
    await scrolls(page, what)
    await drags(page, what, false)

    // another board of the same workspace, and back
    const other = await inPage(page, async () => {
      const s = window.planfile.store
      const live = (r) => s.value(r, 'archived') !== true
      const here = window.__ctx.board().id
      const next = s.list('board').filter(live).find((board) => board.id !== here)
      const want = s.children(next.id, 'list').filter(live).flatMap((l) => s.children(l.id, 'card').filter(live).map((card) => card.id))
      const t0 = performance.now()
      window.__ctx.state.set({ boardId: next.id })
      await window.__frame()
      void document.body.offsetHeight
      await window.__frame()
      const took = performance.now() - t0
      const tiles = Array.from(document.querySelectorAll('[data-test="card-tile"]')).map((el) => el.getAttribute('data-id'))
      return { took, same: tiles.length === want.length && tiles.every((id, i) => id === want[i]), tiles: tiles.length, left: document.querySelector('[data-test="canvas"]').scrollLeft }
    })
    t.ok(other.same && other.left === 0, what + ': another board of the workspace is drawn in place of the first, from its first list: its ' + other.tiles + ' cards and no others', JSON.stringify(other))
    budget(other.took, LIMIT.open, what + ': and is on screen in under 3 s (' + ms(other.took) + ' from the switch to the frame after the paint)')
    t.eq(page.errors, [], what + ': no console error')
  }

  // =================================================================================================================
  // 5,000 cards in ten swimlanes.
  // =================================================================================================================
  if (mine('lanes')) {
    const what = '5,000 cards in ten lanes'
    const FILE = 'm8-scale-lanes.html'
    b.server.put('/' + FILE, fileWith(html, longList(5000, 9)))
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
    // The grouping is interface state, remembered with the browser: it is chosen once, on a page that is then
    // closed, and every load after that opens the board in its lanes.
    const first = await openApp(ctx, '/' + FILE, { view: 'board', init: (BARE ? 'window.__bare = true;' : '') + '(' + probes.toString() + ')()' })
    await first.waitForFunction(() => window.__shown !== null, null, { timeout: 30000 })
    const grouped = await inPage(first, async () => {
      const t0 = performance.now()
      window.__ctx.state.set({ lanes: { [window.__ctx.board().id]: 'label' } })
      await window.__frame() // the canvas paints in this frame
      void document.body.offsetHeight
      await window.__frame()
      return { took: performance.now() - t0, lanes: document.querySelectorAll('[data-test="lane"]').length, tiles: document.querySelectorAll('[data-test="lane-cell"] [data-test="card-tile"]').length }
    })
    t.eq([grouped.lanes, grouped.tiles], [10, 5024], what + ': grouped by label, the board of 5,024 cards is drawn in ten lanes (nine labels and "No label"), every tile in a cell of its list')
    budget(grouped.took, LIMIT.open, what + ': and is on screen in under 3 s (' + ms(grouped.took) + ' from the choice to the frame after the paint)')
    t.eq(first.errors, [], what + ': the page on which the grouping was chosen made no console error')
    await first.close()

    const { page, opened } = await coldLoads(ctx, '/' + FILE, what)
    budget(median(opened), LIMIT.open, what + ': the board is on screen in its lanes in under 3 s (median of three cold loads: ' + ms(median(opened)) + '; slowest ' + ms(Math.max(...opened)) + ')')
    const c = await laneCensus(page)
    t.eq([c.key, c.lanes, c.columns, c.cells, c.tiles, c.right], ['label', c.ids, 4, 40, 5024, 5024], what + ': every card of the board has its tile in the page, in the cell of its lane and there in the order of the store (' + c.tiles + ' tiles in ' + c.cells + ' cells of ' + c.columns + ' lists, ' + c.elements + ' elements)')
    t.eq(c.counts, c.sizes, what + ': the header of every lane says how many cards it holds (' + c.counts.join(', ') + ')')
    t.ok(c.drawn > 10 && c.drawn < 200, what + ': the browser draws only the cards near the part of the board that is in view (' + c.drawn + ' of ' + c.tiles + ')', String(c.drawn))
    if (!BARE) {
      // (A board that opens with interface state to remember, here its grouping, is painted twice: render.js asks
      // for a paint when it reads what is remembered, and paints at once as well. The paint that follows asks every
      // part again and finds nothing to do. So every signature is asked for once or twice, and nothing is drawn twice.)
      const a = askedOf(c.asked)
      t.eq([a.parts, a.tilePaint, a.listPaint, a.tileSig.length, a.listSig.length], [[TILE_PARTS, LIST_PARTS], [c.tiles], [c.columns], 1, 1], what + ': to open the board in its lanes each of the ' + TILE_PARTS + ' tile parts painted every tile once (' + c.tiles + '), each of the ' + LIST_PARTS + ' list parts once for every list (' + c.columns + '): no tile was drawn twice')
      t.ok([1, 2].includes(a.tileSig[0] / c.tiles) && a.listSig[0] / c.columns === a.tileSig[0] / c.tiles, what + ': and gave its signature for every tile ' + (a.tileSig[0] === c.tiles ? 'once' : 'once to draw it and once more in the paint that the remembered grouping asks for at the start, which finds nothing to do'), JSON.stringify([a.tileSig, a.listSig]))
    }
    await seedAndLink(page, FILE)
    await repaints(page, what, LIMIT.long)
    // from a little above the sixth lane on: the way down leads over the headers of the lanes that follow
    const from = await inPage(page, (id) => {
      const box = window.__box()
      return Math.round(document.querySelector('[data-test="lane"][data-lane="' + id + '"]').getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop) - 300
    }, c.ids[5])
    await scrolls(page, what, from)
    await drags(page, what, false)
    const drop = await laneDrop(page, what, c.ids[4], c.ids[5])
    budget(median(drop.costs), LIMIT.move, what + ': deep down the board, carried from one lane into the next, a pointer move costs no more (' + show(drop.costs) + ')')
    t.ok(drop.flying === drop.moves && drop.drift[0] <= 1 && drop.drift[1] <= 1, what + ': and on every one of those ' + drop.moves + ' moves the copy is where the pointer is, to the pixel', JSON.stringify([drop.flying, drop.drift]))
    t.ok(drop.mid.index > 1000 && drop.mid.lane === c.ids[4] && drop.gap !== null && drop.gap.lane === c.ids[5] && drop.gap.next !== null, what + ': the card (tile ' + (drop.mid.index + 1) + ' of the list, in the fifth lane) was carried over the header of the sixth lane: its gap stood among the cards there', JSON.stringify([drop.mid, drop.gap]))
    t.eq([drop.landed.lane, drop.landed.next, drop.landed.cell, drop.landed.tileNext], [c.ids[5], drop.gap && drop.gap.next, c.ids[5], drop.gap && drop.gap.next], 'X9: ' + what + ': let go deep down the board, a card carried over the header of the next lane is in that lane, by the store (it has the label of the lane) and on the page, in front of the card its gap stood before')
    t.eq([drop.undone.lane, drop.undone.cell, drop.undone.place, drop.undone.labels], [drop.mid.lane, drop.mid.lane, drop.mid.place, drop.mid.labels], 'X9: ' + what + ': one Undo takes it back to its lane, its place in the list and its labels: the move and the label were one transaction')
    await reach(page, what)
    t.eq(page.errors, [], what + ': no console error')
  }
} finally {
  await b.close()
}

console.log('# ' + NAME + ' took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
