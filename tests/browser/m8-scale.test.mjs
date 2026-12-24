// M8, the canvas at scale (docs/BOARD.md rule 7). Two generated files are opened on the board:
//   - a board with one list of 5,000 cards beside three small lists;
//   - the workspace of 20 boards, 200 lists and 20,000 cards (tests/lib/fixtures.mjs), of which one board is open.
// The budgets, each an assertion that fails when it is missed:
//   the board is on screen in under 3 s (navigation start to the second frame after the first card, median of
//   three cold loads) · a one-card change is repainted in under 100 ms (median, and three of four samples; by a
//   transaction and by a real click on a tick) · a list scrolls without blank gaps (set scroll positions of more
//   than a screen a frame, and a real wheel turned briskly; a leap and a fling, where the browser draws a card one
//   frame after it comes into reach, are measured and bounded) · a card in flight keeps up with the pointer (the
//   page's work per pointer move, and where the copy is)
// And what must stay true at this size: every card of the open board has its tile in the page and only the open
// board is drawn; the keyboard reaches tiles that were never drawn, in the order of the page; a drop deep in a long
// list lands where the gap was.
// Every measured number is printed, in the name of its assertion or on a `# ` line. Timings are medians of several
// samples; the slowest sample is printed beside each. A `# NEAR LIMIT` line marks a budget passed within 30%.
//
// As in m8-canvas, the board context reaches the page through one line added to mountLists in the text of the built
// file that is served, and the hooks openCard, cardMenu and listMenu are stand-ins: with them every tile carries its
// quick-edit button and every list its menu button, as on the finished board.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { bigWorkspace } from '../lib/fixtures.mjs'
import { createClock } from '../../src/core/clock.js'
import { createStore } from '../../src/core/store.js'

const t = suite('m8-scale')
const startedAt = Date.now()
const LIMIT = { open: 3000, repaint: 100, move: 8, pickup: 100 }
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
/** A budget is pass or fail. One that passes within 30% of its limit is pointed out in the log. */
function budget(value, limit, name) {
  if (value >= limit * 0.7 && value < limit) note('NEAR LIMIT: ' + name + ' is within 30% of its limit of ' + limit + ' ms')
  return t.ok(value < limit, name, 'measured ' + ms(value) + ', the limit is ' + limit + ' ms')
}

const ANCHOR = 'function mountLists(ctx) {'
const TAP = ANCHOR + '\n  window.__ctx = ctx\n  for (const name of ["openCard", "cardMenu", "listMenu"]) Object.defineProperty(ctx.hooks, name, { configurable: true, enumerable: true, get: () => (window.__hooks && window.__hooks[name]) || undefined, set() {} })'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-scale: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, TAP)

/** One board: a list of `n` cards (labels, due dates and checklists among them) and three lists of eight. */
function longList(n) {
  const data = bigWorkspace({ boards: 1, lists: 1, cards: n, checks: Math.round(n / 4), seed: 5 })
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

// Runs in the page before its scripts: when the board came on screen, what a frame costs, what a pointer move costs.
function probes() {
  window.__hooks = { openCard() {}, cardMenu() {}, listMenu() {} }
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
      fn(time)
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
  // Whether what is seen at five heights of the first list is a drawn card (or the list's own ground between two).
  window.__blank = () => {
    const box = document.querySelector('[data-test="list-cards"]')
    const r = box.getBoundingClientRect()
    let blank = 0
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * f)
      const tile = el && el.closest('[data-test="card-tile"]')
      const title = tile && tile.querySelector('[data-test="card-title"]')
      if (el !== box && !(title && title.checkVisibility({ contentVisibilityAuto: true }))) blank++
    }
    return blank
  }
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
    }
  })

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
    page = await openApp(ctx, url, { view: 'board', init: probes })
    await page.waitForFunction(() => window.__shown !== null, null, { timeout: 30000 })
    const shown = await inPage(page, () => window.__shown)
    opened.push(shown.painted)
    first.push(shown.first)
  }
  note(what + ': on screen after ' + opened.map(ms).join(', ') + ' (the first card was in the page after ' + first.map(ms).join(', ') + ')')
  t.eq(errors, [], what + ': the first two loads made no console error')
  return { page, opened }
}

/** One-card changes on the open board: by a transaction from the page, then by real clicks on ticks. */
async function repaints(page, what) {
  const byTx = await inPage(page, async () => {
    const s = window.planfile.store
    const tiles = Array.from(document.querySelectorAll('[data-test="card-tile"]'))
    const ids = Array.from({ length: 12 }, (_, i) => tiles[i * 2].getAttribute('data-id'))
    const painted = []
    const callback = []
    for (let i = 0; i < ids.length; i++) {
      await window.__t.saved(20000) // the change before this one is in the file: no save runs into the measurement
      await window.__frame()
      window.__raf.length = 0
      const title = 'Repainted ' + i + (i % 2 ? ', with a much longer title that wraps over several lines of its card, so that the height of the card changes and every card under it moves' : '')
      const t0 = performance.now()
      s.tx('Retitle', (tx) => tx.update(ids[i], { title }))
      await window.__frame() // the canvas paints in this frame
      void document.body.offsetHeight
      await window.__frame() // and this one begins when that frame is done
      painted.push(performance.now() - t0)
      callback.push(Math.max(0, ...window.__raf))
    }
    const shown = ids.map((id) => document.querySelector('[data-test="card-tile"][data-id="' + id + '"] [data-test="card-title"]').textContent)
    return { painted, callback, right: shown.every((text, i) => text.startsWith('Repainted ' + i)) }
  })
  t.ok(byTx.right, what + ': each of the ' + byTx.painted.length + ' changed cards shows its new title')
  budget(median(byTx.painted), LIMIT.repaint, what + ': a one-card change is repainted in under 100 ms (from the transaction to the frame after the paint: ' + show(byTx.painted) + ')')
  // The median is the budget. The slowest samples are whatever else the machine was doing (this file runs beside
  // others): they are printed, and three of four must still be within the limit.
  const within = byTx.painted.filter((x) => x < LIMIT.repaint).length
  t.ok(within >= Math.ceil(byTx.painted.length * 0.75), what + ': and at least three of four such repaints are under 100 ms (' + within + ' of ' + byTx.painted.length + ' were)', byTx.painted.map(ms).join(', '))
  note(what + ': the canvas\'s own work in that frame: ' + show(byTx.callback))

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
  budget(median(took), LIMIT.repaint, what + ': a click on a tick is on screen in under 100 ms (from the click to the frame after the paint: ' + show(took) + ')')
}

/** Scroll the first list: set positions down it (up to 50 steps of more than a screen), a leap to its end, then a real wheel. */
async function scrolls(page, what) {
  const set = await inPage(page, async () => {
    const box = document.querySelector('[data-test="list-cards"]')
    const gaps = []
    let blank = 0
    let last = performance.now()
    let steps = 0
    const end = box.scrollHeight - box.clientHeight
    for (let y = 0; y < Math.min(end, 35000); y += 700) {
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
    const lastTile = box.lastElementChild
    const atEnd = window.__blank() === 0 && lastTile.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1 && lastTile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })
    return { gaps, blank, steps, leap, atEnd, height: box.scrollHeight }
  })
  t.eq(set.blank, 0, what + ': scrolled in ' + set.steps + ' steps of 700 px, a screen and more per frame, the list shows drawn cards at every probe (five heights a step): no blank gaps')
  const filled = set.leap.findIndex((n, i) => set.leap.slice(i).every((x) => x === 0))
  t.ok(filled >= 0 && filled <= 2 && set.atEnd, what + ': after one leap to the far end, to cards that were never drawn, the cards are drawn by the second frame, and the list comes to rest on its last card', JSON.stringify([set.leap, set.atEnd]))
  note(what + ': blank probes in the six frames after the leap: ' + set.leap.join(', ') + '; time between two frames while scrolling by set positions: ' + show(set.gaps) + '; the list is ' + set.height + ' px high')

  await inPage(page, async () => {
    document.querySelector('[data-test="list-cards"]').scrollTop = 0 // a leap again: give it its frames
    for (let i = 0; i < 4; i++) await window.__frame()
  })
  const box = await page.locator(q('list-cards')).first().boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  /** Turn a real wheel `notches` times by `by` pixels, one notch every `every` ms, and look at every frame meanwhile. */
  const wheel = async (notches, by, every) => {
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
      await page.waitForTimeout(every)
    }
    const took = Date.now() - t0
    await page.waitForTimeout(300)
    const seen = await inPage(page, () => {
      window.__wheel.on = false
      return { ...window.__wheel, top: document.querySelector('[data-test="list-cards"]').scrollTop }
    })
    await inPage(page, async () => {
      document.querySelector('[data-test="list-cards"]').scrollTop = 0
      for (let i = 0; i < 4; i++) await window.__frame()
    })
    return { ...seen, speed: Math.round((seen.top / took) * 1000) }
  }
  // a brisk turn of the wheel: about a screen of cards every tenth of a second
  const brisk = await wheel(60, 120, 16)
  t.ok(brisk.blank === 0 && brisk.top > 5000, what + ': turned briskly with a real wheel (60 notches of 120 px, to ' + Math.round(brisk.top) + ' px at about ' + brisk.speed + ' px a second), the list shows drawn cards in every frame (' + brisk.frames + ' frames, five probes each): no blank gaps', JSON.stringify([brisk.blank, brisk.top]))
  note(what + ': time between two frames under the brisk wheel: ' + show(brisk.gaps))
  // a fling far beyond that: the browser draws the cards a frame after they come into reach, so some frames may
  // show the outline of a card before its content. It must stay the exception.
  const fling = await wheel(40, 900, 8)
  const share = fling.blank / (fling.frames * 5)
  t.ok(share < 0.05 && fling.top > 5000, what + ': flung with the wheel (40 notches of 900 px, about ' + fling.speed + ' px a second), ' + fling.blank + ' of ' + fling.frames * 5 + ' probes met a card that was not drawn yet: under one in twenty', JSON.stringify([fling.blank, fling.frames, fling.top]))
  note(what + ': time between two frames under the fling: ' + show(fling.gaps))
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
  const top = await carry(page, from, path)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  budget(median(top.costs), LIMIT.move, what + ': a card in flight keeps up with the pointer: the page\'s work for one pointer move takes under 8 ms, half a frame (' + show(top.costs) + ')')
  budget(top.pickup, LIMIT.pickup, what + ': picking a card up takes under 100 ms (' + ms(top.pickup) + ')')
  t.ok(top.flying === path.length && top.drift[0] <= 1 && top.drift[1] <= 1, what + ': on every one of the ' + path.length + ' moves the copy is where the pointer is, to the pixel, within the handling of that move', JSON.stringify([top.flying, top.drift]))
  if (!deep) return

  // deep in the list, among cards that were never drawn: pick one up, carry it down, let it go
  await inPage(page, () => {
    const box = document.querySelector('[data-test="list-cards"]')
    box.scrollTop = box.scrollHeight / 2
  })
  await page.waitForTimeout(200)
  const mid = await inPage(page, () => {
    const box = document.querySelector('[data-test="list-cards"]')
    const r = box.getBoundingClientRect()
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + 160).closest('[data-test="card-tile"]')
    const b = el.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, id: el.getAttribute('data-id'), index: Array.prototype.indexOf.call(box.children, el) }
  })
  const down = []
  for (let i = 0; i < 60; i++) down.push([mid.x + (i % 7), mid.y + 8 + i * 5])
  const there = await carry(page, mid, down)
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
  budget(median(there.costs), LIMIT.move, what + ': in the middle of the list a pointer move costs no more (' + show(there.costs) + '; picked up in ' + ms(there.pickup) + ')')
  budget(there.pickup, LIMIT.pickup, what + ': and a card there is picked up in under 100 ms')
  t.ok(mid.index > 2000 && gap > mid.index && landed.store === gap && landed.page === gap, what + ': let go there, the card (number ' + (mid.index + 1) + ' of the list) lands where the gap was (place ' + (gap + 1) + '): in the store and on the page', JSON.stringify([mid.index, gap, landed]))
  await inPage(page, () => window.planfile.store.undo())
  await inPage(page, () => (document.querySelector('[data-test="list-cards"]').scrollTop = 0))
}

/** The keyboard and focusCard reach cards that were never drawn. */
async function reach(page, what) {
  const far = await inPage(page, async () => {
    const box = document.querySelector('[data-test="list-cards"]')
    const tiles = box.children
    const n = Math.floor(tiles.length * 0.8)
    const tile = tiles[n]
    const before = tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true })
    tile.focus()
    await window.__frame()
    await window.__frame()
    const r = tile.getBoundingClientRect()
    const b = box.getBoundingClientRect()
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
    const box = document.querySelector('[data-test="list-cards"]')
    const tile = box.children[Math.floor(box.children.length * 0.35)]
    const t0 = performance.now()
    window.__ctx.hooks.focusCard(tile.getAttribute('data-id'))
    const took = performance.now() - t0
    await window.__frame()
    await window.__frame()
    const r = tile.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    return { took, focused: document.activeElement === tile, inView: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, drawn: tile.querySelector('[data-test="card-title"]').checkVisibility({ contentVisibilityAuto: true }) }
  })
  t.eq([hook.focused, hook.inView, hook.drawn], [true, true, true], what + ': the hook focusCard brings a card from another part of the list into view, drawn and focused (' + ms(hook.took) + ')')
  await inPage(page, () => {
    document.activeElement.blur()
    document.querySelector('[data-test="list-cards"]').scrollTop = 0
  })
}

const b = await launch()
try {
  // =================================================================================================================
  // A list of 5,000 cards.
  // =================================================================================================================
  {
    const what = 'a list of 5,000 cards'
    const FILE = 'm8-scale-long.html'
    b.server.put('/' + FILE, fileWith(html, longList(5000)))
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
    const { page, opened } = await coldLoads(ctx, '/' + FILE, what)
    budget(median(opened), LIMIT.open, what + ': the board is on screen in under 3 s (median of three cold loads: ' + ms(median(opened)) + '; slowest ' + ms(Math.max(...opened)) + ')')
    const c = await census(page)
    t.eq([c.columns, c.tiles, c.inOrder], [4, 5024, true], what + ': every card of the board has its tile in the page, in the order of the store (' + c.tiles + ' tiles in ' + c.columns + ' lists, ' + c.elements + ' elements)')
    t.ok(c.drawn > 20 && c.drawn < 200, what + ': the browser draws only the cards near the part of the list that is in view (' + c.drawn + ' of ' + c.tiles + ')', String(c.drawn))
    await seedAndLink(page, FILE)
    await repaints(page, what)
    await scrolls(page, what)
    await drags(page, what, true)
    await reach(page, what)
    t.eq(page.errors, [], what + ': no console error')
  }

  // =================================================================================================================
  // 20 boards, 200 lists, 20,000 cards.
  // =================================================================================================================
  {
    const what = '20 boards, 200 lists, 20,000 cards'
    const FILE = 'm8-scale-big.html'
    b.server.put('/' + FILE, fileWith(html, bigWorkspace({ boards: 20, lists: 200, cards: 20000, seed: 1 })))
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
    const { page, opened } = await coldLoads(ctx, '/' + FILE, what)
    budget(median(opened), LIMIT.open, what + ': the board is on screen in under 3 s (median of three cold loads: ' + ms(median(opened)) + '; slowest ' + ms(Math.max(...opened)) + ')')
    const c = await census(page)
    t.eq([c.all, c.columns, c.tiles, c.inOrder], [20000, c.lists, c.cards, true], what + ': only the open board is drawn, and all of it: ' + c.tiles + ' tiles in ' + c.columns + ' lists for its ' + c.cards + ' cards, of 20,000 in the workspace (' + c.elements + ' elements)')
    t.ok(c.cards > 500 && c.cards < 2000 && c.drawn < c.tiles, what + ': about a twentieth of the cards are on the open board, and of those the browser draws the ones in view (' + c.drawn + ')', JSON.stringify(c))
    await seedAndLink(page, FILE)
    await repaints(page, what)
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
} finally {
  await b.close()
}

console.log('# m8-scale took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
