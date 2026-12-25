// M8, the board interface (docs/BOARD.md, "Fourth round", step B): card covers (box X4 of docs/PROGRESS.md) and
// estimates (box X5), in the built file, driven with real pointer, keyboard and touch input. An assertion that
// proves a claim of a box begins with the box's id and a colon.
//
// The pieces are parts on the surfaces of other modules: the card tile, the list header, the card dialog, the card
// menu and the list menu. They are reached the way a person reaches them. The board's context is needed twice: to
// read which parts were registered under which names, and to call the hook `coverPicker` as another module would.
// The modules have no test seam, so the file this test serves carries one statement more, put in by text at the
// start of mountCovers (`window.__ctx = ctx`); the test stops when that anchor is not found exactly once.
//
// `store.tx` from the page stands in for another tab where a scenario needs a change from outside, and sets a scene.
// M8_SHOTS=<folder> writes the screenshots of both boxes in three windows; M8_TIMES=1 prints how long each scenario took.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { createClock } from '../../src/core/clock.js'
import { serializeData } from '../../src/core/format.js'
import { COLORS } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-looks')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SHOTS = process.env.M8_SHOTS || ''
const built = distText()
const ANCHOR = 'function mountCovers(ctx) {'
if (built.split(ANCHOR).length !== 2) throw new Error('m8-looks: the built file does not hold "' + ANCHOR + '" exactly once, so the test cannot reach the board context')
const html = built.replace(ANCHOR, ANCHOR + '\n  window.__ctx = ctx')
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()

const COLOR_NAMES = COLORS.map((color) => color.charAt(0).toUpperCase() + color.slice(1))
const HOSTILE_COVER = 'x" onclick="alert(1)' // twenty characters: all a cover field takes
const STYLE_COVER = 'red full;color:red'
const HOSTILE_UNIT = '<img src=x onerror=1' // twenty characters: all a unit takes

// Runs in the page before its scripts: a log of every change event, and what the tests read from the page.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const seen = (el) => !!el && el.getClientRects().length > 0
  const tile = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const col = (id) => document.querySelector(q('list-column') + '[data-id="' + id + '"]')
  const lum = (rgb) => {
    const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => {
    const pair = [lum(a), lum(b)].sort((x, y) => y - x)
    return Math.round(((pair[0] + 0.05) / (pair[1] + 0.05)) * 100) / 100
  }
  const clear = (color) => color === 'transparent' || /^rgba\(.*, 0\)$/.test(color)
  /** A colour of a computed style as [r, g, b, alpha]. A form this does not know stops the test: no guess is measured. */
  const rgba = (color) => {
    const plain = color.match(/^rgba?\(([^)]+)\)$/)
    if (plain) {
      const v = plain[1].split(/[\s,/]+/).filter(Boolean).map(Number)
      return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]
    }
    const wide = color.match(/^color\(srgb ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)(?: \/ ([\d.e+-]+))?\)$/)
    if (wide) return [wide[1] * 255, wide[2] * 255, wide[3] * 255, wide[4] === undefined ? 1 : Number(wide[4])]
    throw new Error('a colour this test cannot read: ' + color)
  }
  /** One colour painted over another: a background that lets what is behind it through is measured as it is seen. */
  const mix = (top, base) => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1)
  const lum3 = (c) => {
    const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio3 = (a, b) => {
    const pair = [lum3(a), lum3(b)].sort((x, y) => y - x)
    return Math.round(((pair[0] + 0.05) / (pair[1] + 0.05)) * 100) / 100
  }
  /** What is painted behind the content of `node`: the backgrounds from `stop` down to it, each over the one before. */
  const behind = (node, stop) => {
    const chain = []
    for (let el = node; el; el = el.parentElement) {
      chain.unshift(rgba(getComputedStyle(el).backgroundColor))
      if (el === stop) break
    }
    return chain.reduce((base, top) => mix(top, base), [255, 255, 255, 1])
  }
  /** How much of `node` is let through: the opacity of it and of what it is in, up to `stop`. */
  const strength = (node, stop) => {
    let all = 1
    for (let el = node; el; el = el.parentElement) {
      all *= Number(getComputedStyle(el).opacity)
      if (el === stop) break
    }
    return all
  }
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
  window.__p = {
    /** The parts and the hook as the board context has them: [zone, whether it gives an order] under each name. */
    parts() {
      const c = window.__ctx
      const pick = (list, key) => list.filter((part) => part.key === key).map((part) => [part.zone || null, typeof part.order === 'number']).sort()
      return { tile: { cover: pick(c.parts.tile, 'cover'), estimate: pick(c.parts.tile, 'estimate') }, dialog: { cover: pick(c.parts.dialog, 'cover'), estimate: pick(c.parts.dialog, 'estimate') }, cardMenu: pick(c.parts.cardMenu, 'cover'), list: pick(c.parts.list, 'estimate'), listMenu: pick(c.parts.listMenu, 'estimate'), hook: typeof c.hooks.coverPicker }
    },
    /** The hook, called as another module would call it. */
    hook: (cardId, anchor) => window.__ctx.hooks.coverPicker(cardId, anchor ? document.querySelector(anchor) : tile(cardId)),
    globals: () => ['coverPicker', 'mountCovers', 'mountEstimates', 'coverOf', 'setCover', 'setEstimate'].filter((name) => name in window),
    /** What a tile shows of the two: its cover [colour, size, role, name] and its estimate [text, title, has an icon]. */
    face(id) {
      const el = tile(id)
      if (!el) return null
      const cover = one('cover-tile', el)
      const est = one('card-estimate', el)
      return { cover: cover ? [cover.getAttribute('data-color'), cover.getAttribute('data-size'), cover.getAttribute('role'), cover.getAttribute('aria-label')] : null, est: est ? [est.textContent, est.getAttribute('title'), !!est.querySelector('svg')] : null }
    },
    /** Where the band of a tile is: [its height, as wide as the tile, at the tile's top edge, above the title]. */
    band(id) {
      const el = tile(id)
      const cover = one('cover-tile', el)
      if (!cover) return null
      const c = cover.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return [Math.round(c.height), Math.round(c.width) === Math.round(r.width), Math.round(c.top - r.top), c.bottom <= one('card-title', el).getBoundingClientRect().top]
    },
    /** How a tile is filled: [it has the colour of its cover, it differs from a plain tile, the cover takes no room]. */
    filled(id, plainId) {
      const el = tile(id)
      const cover = one('cover-tile', el)
      const bg = getComputedStyle(el).backgroundColor
      return [!!cover && bg === getComputedStyle(cover).backgroundColor, bg !== getComputedStyle(tile(plainId)).backgroundColor, !!cover && one('card-cover', el).getBoundingClientRect().height <= 1 && one('card-title', el).getBoundingClientRect().top - el.getBoundingClientRect().top < 16]
    },
    /** The least contrast of a text of the tile against what is behind it, and how many texts were measured. */
    contrast(id) {
      const el = tile(id)
      const bg = getComputedStyle(el).backgroundColor
      const texts = [one('card-title', el), one('card-num', el), ...el.querySelectorAll('.pf-badge')].filter(seen)
      const ratios = texts.map((node) => {
        const style = getComputedStyle(node)
        return style.opacity === '1' ? ratio(style.color, clear(style.backgroundColor) ? bg : style.backgroundColor) : 0
      })
      // the tick: a ring drawn as a shadow while the card is open, a filled disc with a mark in it once it is done
      const ring = getComputedStyle(one('card-done', el).querySelector('svg'))
      const mark = clear(ring.backgroundColor) ? ratio(ring.boxShadow, bg) : Math.min(ratio(ring.backgroundColor, bg), ratio(ring.color, ring.backgroundColor))
      return [Math.min(...ratios), ratios.length, mark]
    },
    /**
     * Everything a tile shows, measured against what is painted behind it: each element that holds a text of its own
     * (4.5 to 1 or better) and each icon (3 to 1). → { texts, icons, low: [[what, 'text' | 'icon', ratio]], has: what
     * the tile holds, by data-test, a due badge with its state }. What is not shown is not measured: the quick-edit
     * button until the pointer is over the tile, the cover that is there for a screen reader. The tick is measured
     * by `contrast`. Anything half let through (an opacity between 0 and 1) counts as not readable.
     */
    legible(id) {
      const el = tile(id)
      const out = { texts: 0, icons: 0, low: [], has: [] }
      const named = (node) => node.getAttribute('data-test') + (node.getAttribute('data-due') ? ':' + node.getAttribute('data-due') : '')
      const what = (node) => {
        for (let at = node; at && at !== el; at = at.parentElement) if (at.getAttribute('data-test')) return named(at)
        return String(node.getAttribute('class'))
      }
      const measure = (node, kind, least) => {
        const through = strength(node, el)
        const box = node.getBoundingClientRect()
        if (!seen(node) || through === 0 || box.width <= 1 || box.height <= 1) return
        const back = behind(node, el)
        const found = through === 1 ? ratio3(mix(rgba(getComputedStyle(node).color), back), back) : 0
        out[kind === 'text' ? 'texts' : 'icons']++
        if (!(found >= least)) out.low.push([what(node), kind, found])
      }
      const texts = new Set()
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) texts.add(walker.currentNode.parentElement)
      texts.forEach((node) => measure(node, 'text', 4.5))
      el.querySelectorAll('svg').forEach((node) => node.closest('[data-test="card-done"]') || measure(node, 'icon', 3))
      out.has = Array.from(new Set(Array.from(el.querySelectorAll('[data-test]')).map(named))).sort()
      return out
    },
    /** The sum in the header of a list: [text, title, the title is its name for a screen reader, role, has an icon]. */
    sum(listId) {
      const el = one('list-estimate', col(listId))
      return el ? [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label') === el.getAttribute('title'), el.getAttribute('role'), !!el.querySelector('svg')] : null
    },
    /** What the header of a list holds that can be operated: the data-test of every button, link and field in its parts. */
    headControls: (listId) => Array.from(one('list-head-parts', col(listId)).querySelectorAll('button, a, input, select, textarea, [tabindex]')).map((el) => el.getAttribute('data-test')),
    count: (listId) => one('list-count', col(listId)).textContent,
    /** The open popover: what it is, and whether all of it is inside the window. */
    pop() {
      const el = document.querySelector('.pf-pop')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { test: el.getAttribute('data-test'), card: el.getAttribute('data-card'), role: el.getAttribute('role'), label: el.getAttribute('aria-label'), inView: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight }
    },
    settled: () => !!document.querySelector('.pf-pop') && getComputedStyle(document.querySelector('.pf-pop')).opacity === '1',
    /** Where the open popover is: its left and top, to the pixel. */
    popAt() {
      const el = document.querySelector('.pf-pop')
      return el ? [Math.round(el.getBoundingClientRect().left), Math.round(el.getBoundingClientRect().top)] : null
    },
    /** How the popover hangs on an element: 4 px under it, or 4 px over it where there is no room underneath. */
    under(anchor, cardId) {
      const el = document.querySelector('.pf-pop')
      const a = anchor ? document.querySelector(anchor) : tile(cardId)
      if (!el || !a) return null
      const pop = el.getBoundingClientRect()
      const on = a.getBoundingClientRect()
      const below = Math.round(pop.top - on.bottom)
      return below === 4 ? 'under' : Math.round(on.top - pop.bottom) === 4 ? 'over' : below
    },
    /** The rows of the open menu, by data-test, and the text of one of them. */
    rows: () => Array.from(document.querySelectorAll('.pf-pop [role="menuitem"], .pf-pop [role="menuitemcheckbox"]')).filter(seen).map((el) => el.getAttribute('data-test')),
    text: (name) => (seen(one(name)) ? one(name).textContent : null),
    visible: (name) => seen(one(name)),
    attr: (name, attr) => (one(name) ? one(name).getAttribute(attr) : null),
    /** The colours of the picker: [name, role, aria-checked, tab stop, the tick shows]. */
    colors: () => all('cover-color').map((el) => [el.getAttribute('aria-label'), el.getAttribute('role'), el.getAttribute('aria-checked'), el.tabIndex, getComputedStyle(el.querySelector('svg')).visibility === 'visible']),
    /** What the picker has chosen: [colour, size, whether the sizes show, whether "Remove cover" shows]. */
    picked() {
      if (!one('cover-picker')) return null
      const on = (name, attr) => all(name).filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.getAttribute(attr)).join()
      const sizes = seen(one('cover-size-field'))
      return [on('cover-color', 'data-color') || null, sizes ? on('cover-size', 'data-size') : null, sizes, seen(one('cover-remove'))]
    },
    groups: () => ['cover-colors', 'cover-sizes'].map((name) => [one(name).getAttribute('role'), one(name).getAttribute('aria-label'), all(name === 'cover-colors' ? 'cover-color' : 'cover-size', one(name)).map((el) => el.textContent || el.getAttribute('aria-label')).join('|')]),
    /** The card dialog: its band [colour, size, height], the estimate field, its unit, its note, and the read-only value. */
    dialog() {
      const d = one('card-dialog')
      if (!d) return null
      const band = one('cover-band', d)
      const input = one('estimate-input', d)
      const note = one('estimate-note', d)
      const value = one('estimate-value', d)
      return { band: seen(band) ? [band.getAttribute('data-color'), band.getAttribute('data-size'), Math.round(band.getBoundingClientRect().height)] : null, est: input ? input.value : null, unit: one('estimate-unit', d) ? one('estimate-unit', d).textContent : null, note: seen(note) ? note.textContent : '', invalid: input ? input.getAttribute('aria-invalid') : null, value: seen(value) ? value.textContent : null }
    },
    /** The box of a part in the dialog: [zone, its heading, whether it can be seen]. */
    box(key, zone) {
      const el = document.querySelector(q('dialog-part') + '[data-key="' + key + '"][data-zone="' + zone + '"]')
      if (!el) return null
      const head = el.querySelector('h3, h4, .pf-dlg-label')
      return [el.getAttribute('data-zone'), head ? head.textContent : null, seen(el)]
    },
    /** Where the estimate field is in the window: [left, top]. */
    spot() {
      const r = one('estimate-input').getBoundingClientRect()
      return [Math.round(r.left), Math.round(r.top)]
    },
    field() {
      const el = one('estimate-input')
      return el ? [el.tagName, el.type, el.getAttribute('inputmode'), el.getAttribute('aria-label'), el.placeholder, one('estimate-note').getAttribute('role')] : null
    },
    /** What has the focus: its data-test, and which colour, size, card or list it is (in). */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const owner = el.closest(q('card-tile')) || el.closest(q('list-column'))
      const more = el.getAttribute('data-color') || el.getAttribute('data-size') || (owner && !el.closest('.pf-pop') ? owner.getAttribute('data-id') : '')
      return el.getAttribute('data-test') + (more ? ':' + more : '')
    },
    selected: () => (document.activeElement && 'selectionStart' in document.activeElement ? document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) : null),
    /** The toasts, but for the note the first slice shows after Ctrl+Z and Ctrl+Y ("Undone: …", "Redone: …"). */
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), one('toast-text', el).textContent, one('toast-action', el) ? one('toast-action', el).textContent : null]).filter((toast) => !/^(Undone|Redone): /.test(toast[1])),
    theme: () => document.getElementById('planfile-app').getAttribute('data-theme'),
    /**
     * Where a text that came from a file or a field ended up: [elements whose class or style holds a piece of it,
     * elements that have an attribute the text tried to make, whether a script of it ran].
     */
    stray(pieces, attrs) {
      const els = Array.from(document.querySelectorAll('*'))
      const held = els.filter((el) => pieces.some((piece) => String(el.getAttribute('class') || '').includes(piece) || String(el.getAttribute('style') || '').includes(piece) || String(el.getAttribute('data-color') || '').includes(piece)))
      return [held.length, els.filter((el) => attrs.some((attr) => el.hasAttribute(attr))).length, window.__pwned === undefined && document.querySelectorAll('img[src="x"]').length === 0]
    },
  }
}

const P = (page, method, ...args) => page.evaluate(([m, a]) => window.__p[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

/** Wait until __p[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__p[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await P(page, method, ...args), want, name)
}

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

/** A card as the store has it: [cover, estimate], or null when it is gone. */
const card = (page, id) =>
  inPage(page, (cardId) => {
    const s = window.planfile.store
    const c = s.get(cardId)
    return c ? [s.value(c, 'cover'), s.value(c, 'estimate')] : null
  }, id)
const settings = (page) => inPage(page, () => window.planfile.store.value(window.planfile.store.get('ws'), 'settings'))
/** A change made elsewhere: a transaction that no gesture of this page made. `fn` is the text of a function `(tx, store, arg)`. */
/**
 * What the other modules put on a tile, on five cards: a template with two comments, a description and five members
 * (three faces and "+2") that is overdue, a done card with a due date, one that is due soon, repeats and has a
 * member without a colour, one with a span that ends later, one with a start alone. (The days are counted from the
 * clock of the page.) → what the cards had, and the comments and the members made.
 */
const badged = (page, cards) =>
  elsewhere(page, (tx, s, five) => {
    const day = (n) => {
      const d = new Date(Date.now() + n * 86400000)
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    const was = five.map((id) => Object.fromEntries(['due', 'start', 'recur', 'template', 'done', 'doneAt', 'desc', 'assignees'].map((key) => [key, s.value(s.get(id), key) ?? null])))
    const members = [['Ann Bell', 'green'], ['Bob Stone', 'blue'], ['Cy Dale', 'red'], ['Di Eng', 'yellow'], ['Ed Fay', null]].map(([name, color]) => tx.create('member', color ? { name, color } : { name }))
    tx.update(five[0], { template: true, due: day(-3), start: null, recur: null, done: false, desc: 'Said in full.', assignees: members })
    tx.update(five[1], { template: false, due: day(-3), start: null, recur: null, done: true, assignees: [] })
    tx.update(five[2], { template: false, due: day(1), start: null, recur: { unit: 'week', every: 1 }, done: false, assignees: [members[4]] })
    tx.update(five[3], { template: false, due: day(30), start: day(-2), recur: null, done: false, assignees: [] })
    tx.update(five[4], { template: false, due: null, start: day(5), recur: null, done: false, assignees: [] })
    return { was, members, comments: ['One', 'Two'].map((body) => tx.create('comment', { card: five[0], body })) }
  }, cards)
/** What a tile of that scene holds, by data-test (a due badge with its state): each has to be on one of the five. */
const BADGES = ['card-desc', 'card-due:done', 'card-due:later', 'card-due:overdue', 'card-due:soon', 'card-estimate', 'card-face', 'card-face-more', 'card-members', 'card-num', 'card-repeat', 'card-start', 'card-title', 'comments-badge', 'template-flag']
const elsewhere = (page, fn, arg) => inPage(page, ([source, a]) => window.planfile.store.tx('From elsewhere', (tx) => new Function('return (' + source + ')')()(tx, window.planfile.store, a)), [fn.toString(), arg])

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
  return page
}

async function scenario(name, fn) {
  const from = Date.now()
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  if (process.env.M8_TIMES) console.log('# ' + name + ': ' + (Date.now() - from) + ' ms')
}

async function shot(page, name) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await until(page, () => !document.querySelector('.pf-pop') || window.__p.settled(), null, 2000)
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}

// ---- the fixture: the small workspace, with every cover and estimate of it taken away and these put in ----
// The first list holds seven cards whose faces are known; the second has no estimate at all; the third has one.
function fixture() {
  let ms = Date.UTC(2026, 11, 20, 12)
  let seed = 5
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: smallWorkspace(3), clock: createClock({ now, client: 'm8lk' }), now, rand })
  const board = store.list('board')[0]
  const lists = store.children(board.id, 'list').filter((l) => store.value(l, 'archived') !== true)
  const live = (list) => store.children(list.id, 'card').filter((c) => store.value(c, 'archived') !== true)
  if (lists.length < 3 || live(lists[0]).length < 3 || live(lists[1]).length < 2 || live(lists[2]).length < 2) throw new Error('the small workspace is not what this fixture expects: ' + lists.map((l) => live(l).length).join('/') + ' cards on its lists')
  const ids = store.tx('fixture', (tx) => {
    for (const c of store.list('card')) tx.update(c.id, { cover: null, estimate: null })
    const first = live(lists[0])
    const titles = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta']
    const plain = { done: false, doneAt: null, labels: [], due: null, desc: null }
    const made = titles.map((title, i) => {
      const id = first[i] ? first[i].id : tx.create('card', { list: lists[0].id, title })
      tx.update(id, { ...plain, title })
      return id
    })
    for (const c of first.slice(titles.length)) tx.remove(c.id)
    for (const c of store.list('check')) if (made.includes(store.value(c, 'card'))) tx.remove(c.id)
    const [a, bb, c, d, e, f, g] = made
    tx.update(bb, { cover: 'blue' })
    tx.update(c, { cover: 'red full', estimate: 0.2, done: true })
    tx.update(d, { cover: 'mauve' })
    tx.update(e, { cover: HOSTILE_COVER })
    tx.update(f, { cover: STYLE_COVER })
    const third = live(lists[2])
    tx.update(third[0].id, { ...plain, title: 'Theta', estimate: 1 })
    tx.update('ws', { settings: { archiveDays: 30 } })
    return { a, b: bb, c, d, e, f, g, l1: lists[0].id, l2: lists[1].id, l3: lists[2].id, second: live(lists[1]).map((x) => x.id), theta: third[0].id, iota: third[1].id }
  })
  return { ids, text: fileWith(html, serializeData(store.data())), store }
}

const fx = fixture()
const { ids } = fx
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')

const desk = (extra = {}) => b.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Berlin', locale: 'en-US', colorScheme: 'light', ...extra })

try {
  // =================================================================================================================
  // The main page: linked to its stand-in file, so that every action can be seen to be saved once.
  // =================================================================================================================
  const FILE = 'm8-looks.html'
  b.server.put('/' + FILE, fx.text)
  const page = await open(await desk(), '/' + FILE)
  const T = (name) => page.locator(q(name))
  const tileOf = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const colOf = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const colorBtn = (color) => page.locator(q('cover-color') + '[data-color="' + color + '"]')
  const sizeBtn = (size) => page.locator(q('cover-size') + '[data-size="' + size + '"]')
  /** The save counter in the file once the page has nothing left to save. One more than before: one write. */
  const rev = () =>
    inPage(page, async (name) => {
      await window.__t.saved()
      return window.__t.dataOf(await window.__t.read(name)).rev
    }, FILE)
  /** Run a gesture and say what it cost: the change events it made, and how many times the file was written. */
  async function cost(gesture) {
    await log(page)
    const before = await rev()
    await gesture()
    await page.waitForTimeout(80)
    const events = await log(page)
    return [events, (await rev()) - before]
  }
  const openCard = async (id) => {
    await tileOf(id).locator(q('card-title')).click()
    await T('card-dialog').waitFor()
  }
  const shutCard = async () => {
    await T('dialog-close').click()
    await T('card-dialog').waitFor({ state: 'detached' })
  }
  /** Press a key until the focus is on `want`; → how many presses it took (0 when it never came). */
  async function walk(key, want, most = 20) {
    for (let n = 1; n <= most; n++) {
      await page.keyboard.press(key)
      if ((await P(page, 'focus')) === want) return n
    }
    return 0
  }

  await scenario('boot', async () => {
    await inPage(page, async (name) => {
      await window.__t.seed(name, await (await fetch(location.href)).text())
      await window.__t.link(name)
      await window.__t.saved()
    }, FILE)
    t.eq(await P(page, 'parts'), { tile: { cover: [['cover', true]], estimate: [['badge', true]] }, dialog: { cover: [['action', true], ['top', true]], estimate: [['meta', true]] }, cardMenu: [[null, true]], list: [['head', true]], listMenu: [[null, true]], hook: 'function' }, 'the two modules register under the names of "Where the extras meet": tile parts `cover` (zone cover) and `estimate` (zone badge), dialog parts `cover` (band and action) and `estimate` (box), the card-menu part `cover`, the list part `estimate` (zone head), each with an order; and the hook coverPicker')
    t.eq([await P(page, 'globals'), await log(page), await P(page, 'pop'), await inPage(page, () => window.planfile.store.canUndo)], [[], [], null, false], 'nothing of them is a global; mounting them changed nothing and opened nothing')
    const sources = ['covers.js', 'estimates.js', 'actions-looks.js'].map((name) => fs.readFileSync(path.join(ROOT, 'src/app/board', name), 'utf8'))
    t.eq(sources.map((src) => /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.style\b|className|eval\(/.test(src)), [false, false, false], 'the three modules never write markup, an inline style or a class name of their own making')
  })

  // =================================================================================================================
  // X4: what a cover looks like on the canvas, and what is no cover.
  // =================================================================================================================
  await scenario('covers on the canvas', async () => {
    t.eq([(await P(page, 'face', ids.b)).cover, await P(page, 'band', ids.b)], [['blue', 'band', 'img', 'Blue cover'], [32, true, 0, true]], 'X4: a cover is a band across the top of its tile: 32 px high, as wide as the tile, at its top edge, above the title; it says its colour in words to a screen reader')
    t.eq([(await P(page, 'face', ids.c)).cover, await P(page, 'filled', ids.c, ids.a)], [['red', 'full', 'img', 'Red cover'], [true, true, true]], 'X4: or the whole tile: the tile itself has the colour of its cover, a plain tile has not, and the band takes no room; the colour is still said in words')
    t.eq([(await P(page, 'face', ids.a)).cover, (await P(page, 'face', ids.d)).cover, (await P(page, 'face', ids.e)).cover, (await P(page, 'face', ids.f)).cover, await page.locator(q('card-cover')).count()], [null, null, null, null, 2], 'X4: a value that is none of the nine colours is shown as no cover: "mauve", a text with quotes in it and "red full;color:red" leave their tiles plain (two tiles of the board have a cover, and no other)')
    t.eq([await card(page, ids.e), await card(page, ids.f), await P(page, 'stray', ['mauve', 'onclick', 'alert', 'color:red', ';'], ['onclick'])], [[HOSTILE_COVER, null], [STYLE_COVER, null], [0, 0, true]], 'X4: and it is never written into a class name, a style or an attribute: the store still holds the texts, and no element of the page carries a piece of them')
    await shot(page, 'x4-1280-light-board')
  })

  // =================================================================================================================
  // X4: the picker, opened from the card dialog, with the mouse.
  // =================================================================================================================
  await scenario('cover picker from the dialog', async () => {
    await openCard(ids.a)
    t.eq([await P(page, 'text', 'dialog-act-cover'), await P(page, 'attr', 'dialog-act-cover', 'aria-expanded'), (await P(page, 'dialog')).band, await P(page, 'box', 'cover', 'top')], ['Cover', null, null, ['top', null, false]], 'X4: the card dialog has the action "Cover"; a card without a cover has no band in its dialog')
    await T('dialog-act-cover').click()
    await see(page, 'pop', [], { test: 'cover-picker', card: ids.a, role: 'dialog', label: 'Cover', inView: true }, 'X4: a click on it opens the cover picker: a popover that is a dialog called "Cover", all of it inside the window')
    await see(page, 'under', [q('dialog-act-cover')], 'under', 'it hangs under the button')
    t.eq([await P(page, 'attr', 'dialog-act-cover', 'aria-expanded'), await P(page, 'focus')], ['true', 'cover-color:green'], 'which says that it is expanded, and the focus is on the first colour')
    t.eq(await P(page, 'colors'), COLOR_NAMES.map((name, i) => [name, 'radio', 'false', i === 0 ? 0 : -1, false]), 'X4: the nine colours of the registry are radio buttons, each named for a screen reader; none is chosen, and one is the stop of the Tab key')
    t.eq([await P(page, 'groups'), await P(page, 'picked')], [[['radiogroup', 'Colour', COLOR_NAMES.join('|')], ['radiogroup', 'Size', 'Band|Whole card']], [null, null, false, false]], 'X4: they are one radio group, "Colour"; the sizes are a second one, "Size", which does not show before a colour is chosen, and neither does "Remove cover"')

    let spent = await cost(() => colorBtn('yellow').click())
    t.eq(spent, [['local:Set cover'], 1], 'X4: a click on a colour is one transaction, "Set cover", and one write of the file')
    await see(page, 'face', [ids.a], { cover: ['yellow', 'band', 'img', 'Yellow cover'], est: null }, 'X4: the tile behind gets the band')
    t.eq([await card(page, ids.a), await P(page, 'picked'), (await P(page, 'pop')).test, await P(page, 'focus'), (await P(page, 'colors'))[1]], [['yellow', null], ['yellow', 'band', true, true], 'cover-picker', 'cover-color:yellow', ['Yellow', 'radio', 'true', 0, true]], 'X4: the store has "yellow"; the picker stays open with yellow chosen (a tick, not the colour alone, says so), and now offers the two sizes, "Band" chosen, and "Remove cover"')
    await see(page, 'dialog', [], { band: ['yellow', 'band', 48], est: '', unit: 'points', note: '', invalid: null, value: null }, 'X4: the dialog shows the same band across its top')
    t.eq(await P(page, 'box', 'cover', 'top'), ['top', null, true], 'it is the dialog part `cover` in the zone `top`')

    spent = await cost(() => sizeBtn('full').click())
    t.eq([spent, await card(page, ids.a)], [[['local:Set cover'], 1], ['yellow full', null]], 'X4: a click on "Whole card" is one transaction, "Set cover", and one write: the field holds "yellow full"')
    await see(page, 'filled', [ids.a, ids.g], [true, true, true], 'X4: the whole tile is yellow now')
    t.eq([await P(page, 'picked'), (await P(page, 'dialog')).band, await P(page, 'focus')], [['yellow', 'full', true, true], ['yellow', 'full', 96], 'cover-size:full'], 'the picker shows "Whole card" chosen, and the band of the dialog is the taller one of a whole-card cover')
    spent = await cost(() => colorBtn('blue').click())
    t.eq([spent, await card(page, ids.a), await P(page, 'picked')], [[['local:Set cover'], 1], ['blue full', null], ['blue', 'full', true, true]], 'X4: another colour keeps the size: "blue full", one transaction')
    spent = await cost(() => colorBtn('blue').click())
    t.eq([spent, (await P(page, 'pop')).test], [[[], 0], 'cover-picker'], 'a click on the colour it has changes nothing: no transaction, no write')

    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.a)], [[['undo:Set cover'], 1], ['yellow full', null]], 'X4: one Ctrl+Z takes one choice back, with the picker open')
    await see(page, 'picked', [], ['yellow', 'full', true, true], 'and the picker follows: yellow is chosen again')
    t.eq(await P(page, 'focus'), 'cover-color:blue', 'the focus is where it was')

    spent = await cost(() => T('cover-remove').click())
    t.eq([spent, await card(page, ids.a)], [[['local:Remove cover'], 1], [null, null]], 'X4: "Remove cover" is one transaction, "Remove cover", and one write')
    await see(page, 'pop', [], null, 'it closes the picker')
    t.eq([await P(page, 'focus'), await P(page, 'attr', 'dialog-act-cover', 'aria-expanded'), (await P(page, 'face', ids.a)).cover, (await P(page, 'dialog')).band], ['dialog-act-cover', 'false', null, null], 'X4: the focus is back on the button that opened it; the tile and the dialog have no cover')
    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.a)], [[['undo:Remove cover'], 1], ['yellow full', null]], 'X4: one Undo puts the cover back, colour and size')
    await see(page, 'dialog', [], { band: ['yellow', 'full', 96], est: '', unit: 'points', note: '', invalid: null, value: null }, 'and the dialog shows it again')

    // the button is a toggle, and Escape closes the picker alone
    await T('dialog-act-cover').click()
    await see(page, 'picked', [], ['yellow', 'full', true, true], 'the picker opens on a card with a cover with its colour and size chosen')
    t.eq(await P(page, 'focus'), 'cover-color:yellow', 'and the focus on the chosen colour')
    await shot(page, 'x4-1280-light-picker')
    await T('dialog-act-cover').click()
    await see(page, 'pop', [], null, 'a second click on the button closes it')
    await T('dialog-act-cover').click()
    await see(page, 'picked', [], ['yellow', 'full', true, true], 'a third opens it')
    await page.keyboard.press('Escape')
    await see(page, 'pop', [], null, 'Escape closes the picker')
    t.eq([await P(page, 'focus'), await P(page, 'visible', 'card-dialog')], ['dialog-act-cover', true], 'X4: with the focus back on its button; the dialog under it stays open')
    await T('dialog-act-cover').click()
    await T('cover-close').click()
    await see(page, 'pop', [], null, 'its close button closes it')
    t.eq([await P(page, 'focus'), await P(page, 'attr', 'cover-close', 'aria-label')], ['dialog-act-cover', null], 'with the focus back on the button as well')
    await shutCard()
    await log(page)
  })

  // =================================================================================================================
  // X4: the same picker from the card menu, where it hangs on the tile.
  // =================================================================================================================
  await scenario('cover picker from the card menu', async () => {
    await tileOf(ids.b).hover()
    await tileOf(ids.b).locator(q('card-menu')).click()
    await T('card-menu-pop').waitFor()
    const rows = await P(page, 'rows')
    t.eq([['card-menu-due', 'card-menu-cover', 'card-menu-move'].map((name) => rows.indexOf(name) >= 0), rows.indexOf('card-menu-cover') > rows.indexOf('card-menu-due'), rows.indexOf('card-menu-cover') < rows.indexOf('card-menu-move'), await P(page, 'text', 'card-menu-due'), await P(page, 'text', 'card-menu-cover')], [[true, true, true], true, true, 'Dates…', 'Cover…'], 'X4: the card menu has the row "Cover…" (with the mark of a row that opens something more), after "Dates…" and before "Move…", both of which are there')
    await shot(page, 'x4-1280-light-card-menu')
    await T('card-menu-cover').click()
    await see(page, 'pop', [], { test: 'cover-picker', card: ids.b, role: 'dialog', label: 'Cover', inView: true }, 'X4: it opens the same picker, for that card')
    await see(page, 'under', [null, ids.b], 'under', 'it hangs under the tile')
    t.eq([await P(page, 'picked'), await P(page, 'focus')], [['blue', 'band', true, true], 'cover-color:blue'], 'with the card\'s blue band chosen and the focus on it')
    let spent = await cost(() => sizeBtn('full').click())
    t.eq([spent, await card(page, ids.b)], [[['local:Set cover'], 1], ['blue full', null]], 'X4: "Whole card" from here: one transaction, one write')
    await see(page, 'filled', [ids.b, ids.g], [true, true, true], 'the tile is filled')
    await see(page, 'under', [null, ids.b], 'under', 'the tile was drawn again under the picker, and the picker still hangs on it')
    t.eq([(await P(page, 'pop')).test, await P(page, 'picked')], ['cover-picker', ['blue', 'full', true, true]], 'with what it shows brought in line')
    spent = await cost(() => sizeBtn('band').click())
    t.eq([spent, await card(page, ids.b)], [[['local:Set cover'], 1], ['blue', null]], 'X4: and "Band" is the band again')
    await see(page, 'band', [ids.b], [32, true, 0, true], 'on the tile too')
    await see(page, 'under', [null, ids.b], 'under', 'the tile grew by its band, and the picker went with it')
    await page.keyboard.press('Escape')
    await see(page, 'pop', [], null, 'Escape closes it')
    t.eq(await P(page, 'focus'), 'card-tile:' + ids.b, 'X4: the focus goes to the tile it hung on')

    // the hook, as another module calls it
    await P(page, 'hook', ids.b)
    await see(page, 'pop', [], { test: 'cover-picker', card: ids.b, role: 'dialog', label: 'Cover', inView: true }, 'the hook coverPicker(cardId, anchorEl) opens the picker on a tile')
    await P(page, 'hook', ids.b)
    await see(page, 'pop', [], null, 'a second call for the same card on the same anchor closes it, as a second press on a button does')
    await P(page, 'hook', 'c_nope')
    await P(page, 'hook', ids.b, '#no-such-element')
    t.eq([await P(page, 'pop'), page.errors], [null, []], 'a card that is none and an anchor that is none: nothing opens and nothing throws')
    await log(page)
  })

  // =================================================================================================================
  // X4: the keyboard alone.
  // =================================================================================================================
  await scenario('covers by keyboard alone', async () => {
    await tileOf(ids.d).focus()
    await page.keyboard.press('e')
    await T('card-menu-pop').waitFor()
    t.ok((await walk('ArrowDown', 'card-menu-cover')) > 0, 'X4: keyboard alone: "e" on a card opens its menu, and the arrow keys reach "Cover…"')
    await page.keyboard.press('Enter')
    await see(page, 'pop', [], { test: 'cover-picker', card: ids.d, role: 'dialog', label: 'Cover', inView: true }, 'X4: Enter opens the picker')
    t.eq([await P(page, 'focus'), await P(page, 'picked')], ['cover-color:green', [null, null, false, false]], 'a card whose field holds "mauve" has no colour chosen; the focus is on the first one')
    await log(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    t.eq([await P(page, 'focus'), await log(page), await card(page, ids.d)], ['cover-color:orange', [], ['mauve', null]], 'X4: the arrow keys walk the colours and choose nothing: no transaction while walking')
    await page.keyboard.press('End')
    t.eq(await P(page, 'focus'), 'cover-color:gray', 'End goes to the last colour')
    await page.keyboard.press('ArrowRight')
    t.eq(await P(page, 'focus'), 'cover-color:green', 'and the next arrow goes round to the first')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowLeft')
    t.eq(await P(page, 'focus'), 'cover-color:pink', 'Home, then two steps back: round to pink')
    let spent = await cost(() => page.keyboard.press('Space'))
    t.eq([spent, await card(page, ids.d), await P(page, 'picked'), await P(page, 'focus')], [[['local:Set cover'], 1], ['pink', null], ['pink', 'band', true, true], 'cover-color:pink'], 'X4: Space chooses the colour the focus is on: one transaction, one write; nothing of the old text is kept, and the cover starts as a band')
    await page.keyboard.press('Tab')
    t.eq(await P(page, 'focus'), 'cover-size:band', 'X4: Tab leaves the colours for the sizes: a radio group is one stop, and the stop is the chosen one')
    await page.keyboard.press('ArrowRight')
    t.eq([await P(page, 'focus'), await log(page)], ['cover-size:full', []], 'an arrow key walks the sizes without choosing')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.d), await P(page, 'picked')], [[['local:Set cover'], 1], ['pink full', null], ['pink', 'full', true, true]], 'X4: Enter chooses "Whole card": one transaction, one write')
    await page.keyboard.press('Tab')
    t.eq(await P(page, 'focus'), 'cover-remove', 'Tab goes on to "Remove cover"')
    await page.keyboard.press('Tab')
    t.eq(await P(page, 'focus'), 'cover-close', 'the close button of the picker comes first in it: Tab goes round from the last control')
    await page.keyboard.press('Shift+Tab')
    t.eq([await P(page, 'focus'), (await P(page, 'pop')).test], ['cover-remove', 'cover-picker'], 'X4: and Shift+Tab back: the Tab key stays inside the picker, so the focus cannot end up underneath it')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.d)], [[['local:Remove cover'], 1], [null, null]], 'X4: Enter on "Remove cover": one transaction, one write')
    await see(page, 'pop', [], null, 'the picker closes')
    t.eq(await P(page, 'focus'), 'card-tile:' + ids.d, 'X4: and the focus is on the tile, not lost')
    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.d)], [[['undo:Remove cover'], 1], ['pink full', null]], 'X4: Ctrl+Z puts the cover back')
    await see(page, 'filled', [ids.d, ids.g], [true, true, true], 'on the tile')
    await log(page)
  })

  // =================================================================================================================
  // X4: a change from outside while the picker is open, and its card deleted.
  // =================================================================================================================
  await scenario('covers changed from outside', async () => {
    await P(page, 'hook', ids.g)
    await see(page, 'picked', [], [null, null, false, false], 'the picker is open on a card without a cover')
    await elsewhere(page, (tx, s, id) => tx.update(id, { cover: 'teal full' }), ids.g)
    await see(page, 'picked', [], ['teal', 'full', true, true], 'X4: another tab gives the card a cover: the open picker follows, colour and size')
    await see(page, 'filled', [ids.g, ids.f], [true, true, true], 'and so does the tile')
    await see(page, 'under', [null, ids.g], 'under', 'the picker, taller now, still hangs on its tile')
    await sizeBtn('full').focus()
    await elsewhere(page, (tx, s, id) => tx.update(id, { cover: 'not a colour' }), ids.g)
    await see(page, 'picked', [], [null, null, false, false], 'X4: another tab writes something that is no colour: nothing is chosen, and the sizes and "Remove cover" go')
    t.eq([await P(page, 'focus'), (await P(page, 'face', ids.g)).cover, (await P(page, 'pop')).test], ['cover-color:green', null, 'cover-picker'], 'X4: the focus was on a size, which is gone: it is on a colour now, not lost; the tile is plain')
    const spent = await cost(() => page.keyboard.press('Space'))
    t.eq([spent, await card(page, ids.g)], [[['local:Set cover'], 1], ['green', null]], 'and the picker goes on working: Space sets green')
    await log(page)
    await elsewhere(page, (tx, s, id) => tx.remove(id), ids.g)
    await see(page, 'pop', [], null, 'X4: another tab deletes the card: the picker closes')
    t.eq([await inPage(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement)), await P(page, 'toasts'), page.errors, await log(page)], [true, [], [], ['local:From elsewhere']], 'X4: quietly: no toast, no error, no transaction of its own, and the focus is not lost: the canvas has it (which keeps it on the card the keyboard was last on)')
    await page.keyboard.press('Control+z')
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    await log(page)

    // The card stays, but its tile leaves the board: the picker has nothing to hang on any more.
    await P(page, 'hook', ids.g)
    await see(page, 'picked', [], ['green', 'band', true, true], 'the picker is open on the card that came back, with its green band')
    await elsewhere(page, (tx, s, id) => tx.update(id, { archived: true }), ids.g)
    await see(page, 'pop', [], null, 'X4: another tab archives the card, which is off the board now, and its tile with it: the picker that hung on it closes')
    t.eq([await inPage(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement)), await P(page, 'toasts'), page.errors, await log(page)], [true, [], [], ['local:From elsewhere']], 'X4: quietly too, and the focus is in the canvas, not lost')
    await page.keyboard.press('Control+z')
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    await log(page)

    // Only the tile leaves: a filter hides the card, which is on the board as before. The picker stays (as the pickers
    // of the members and of the dates do): it closes on what the store says, not on what the canvas shows.
    await T('filter-text').click()
    await page.keyboard.type('eta')
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.a)
    await tileOf(ids.g).hover()
    await tileOf(ids.g).locator(q('card-menu')).click()
    await T('card-menu-cover').click()
    await see(page, 'picked', [], ['green', 'band', true, true], 'the filter "eta" is on; the picker is opened from the menu of "Eta", which the filter shows')
    await until(page, () => window.__p.settled())
    const hungAt = await P(page, 'popAt')
    await log(page)
    await elsewhere(page, (tx, s, id) => tx.update(id, { title: 'Omega' }), ids.g)
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    t.eq(
      [await tileOf(ids.g).count(), ((await P(page, 'pop')) || {}).card, await P(page, 'popAt'), await P(page, 'picked'), await P(page, 'focus'), await P(page, 'toasts'), page.errors, await log(page)],
      [0, ids.g, hungAt, ['green', 'band', true, true], 'cover-color:green', [], [], ['local:From elsewhere']],
      'X4: another tab renames the card, and the filter hides it now: the card is on the board as before, so the picker stays, where it was, with the keyboard on its colour',
    )
    const underFilter = await cost(() => colorBtn('teal').click())
    t.eq([underFilter, await card(page, ids.g), await P(page, 'picked'), await P(page, 'popAt'), await P(page, 'focus')], [[['local:Set cover'], 1], ['teal', null], ['teal', 'band', true, true], hungAt, 'cover-color:teal'], 'X4: and it goes on working there: a press on teal gives the card that the filter hides a teal band, in one step')
    await log(page)
    await elsewhere(page, (tx, s, id) => tx.update(id, { archived: true }), ids.l1)
    await see(page, 'pop', [], null, 'X4: another tab archives the list of that card: now the card is off the board, and the picker closes')
    t.eq([await inPage(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement)), await P(page, 'toasts'), page.errors, await log(page)], [true, [], [], ['local:From elsewhere']], 'X4: quietly, and the focus is in the canvas, not lost')
    // back to the scene: the list, the green band and the name, one step each; then the filter is taken off
    const stored = (id) => inPage(page, (it) => ((s) => [s.value(s.get(it), 'archived') === true, s.value(s.get(it), 'title') || s.value(s.get(it), 'name'), s.value(s.get(it), 'cover') || null])(window.planfile.store), id)
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'archived') !== true, ids.l1)
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'cover') === 'green', ids.g)
    await page.keyboard.press('Control+z')
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    t.eq([(await stored(ids.l1))[0], (await stored(ids.g)).slice(1)], [false, ['Eta', 'green']], '(three steps of Ctrl+Z bring the list, the green band and the name "Eta" back, and the tile with them)')
    // Escape there: the tile that the keyboard came from is not on the page
    await tileOf(ids.g).hover()
    await tileOf(ids.g).locator(q('card-menu')).click()
    await T('card-menu-cover').click()
    await see(page, 'picked', [], ['green', 'band', true, true], '(the picker is opened on "Eta" once more)')
    await elsewhere(page, (tx, s, id) => tx.update(id, { title: 'Omega' }), ids.g)
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    t.eq(((await P(page, 'pop')) || {}).card, ids.g, '(and the card is renamed elsewhere as before: the filter hides it, the picker stays)')
    await page.keyboard.press('Escape')
    await see(page, 'pop', [], null, 'X4: Escape closes the picker of a card that the filter hides')
    // (the layers have no tile to give the keyboard back to; the board takes it once the picker is gone)
    await until(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement))
    t.eq([await inPage(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement)), await card(page, ids.g), page.errors], [true, ['green', null], []], 'X4: and the keyboard is in the canvas, not lost, though the tile it came from is not there')
    await page.keyboard.press('Control+z')
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    // "Remove cover" there: the picker closes as it does after that anywhere, and again there is no tile to go back to
    await tileOf(ids.g).hover()
    await tileOf(ids.g).locator(q('card-menu')).click()
    await T('card-menu-cover').click()
    await see(page, 'picked', [], ['green', 'band', true, true], '(the picker is opened on "Eta" a third time)')
    await elsewhere(page, (tx, s, id) => tx.update(id, { title: 'Omega' }), ids.g)
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    const removedHidden = await cost(() => T('cover-remove').click())
    await see(page, 'pop', [], null, 'X4: "Remove cover" on a card that the filter hides closes the picker, as it does anywhere')
    await until(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement))
    t.eq([removedHidden, await card(page, ids.g), await inPage(page, () => document.querySelector('[data-test="canvas"]').contains(document.activeElement)), page.errors], [[['local:Remove cover'], 1], [null, null], true, []], 'X4: the cover is gone in one step, and the keyboard is in the canvas')
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'cover') === 'green', ids.g)
    await page.keyboard.press('Control+z')
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.g)
    await T('filter-text-clear').click()
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.a)
    await log(page)
  })

  // =================================================================================================================
  // X4: the text of a whole-card cover can be read on each of the nine colours, in both themes.
  // =================================================================================================================
  await scenario('whole-card covers can be read', async () => {
    const seconds = ids.second.slice(0, 2)
    // Each colour is measured with all that the other modules put on a tile, on five cards of the second list.
    const five = ids.second.slice(0, 5)
    const kept = await badged(page, five)
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme })
      await until(page, (want) => window.__p.theme() === want, theme)
      const found = []
      const dressed = []
      for (const color of COLORS) {
        await elsewhere(page, (tx, s, [cards, value]) => {
          tx.update(cards[0], { cover: value, estimate: 3, done: false })
          tx.update(cards[1], { cover: value, estimate: 5, done: true })
        }, [seconds, color + ' full'])
        await until(page, ([id, value]) => (window.__p.face(id).cover || [])[0] === value, [seconds[1], color])
        const open = await P(page, 'contrast', seconds[0])
        const done = await P(page, 'contrast', seconds[1])
        found.push([color, Math.min(open[0], done[0]), open[1] >= 3 && done[1] >= 3, Math.min(open[2], done[2]), (await P(page, 'filled', seconds[0], ids.f))[0]])
        // the same colour on all five, with what the other modules show on a tile
        await elsewhere(page, (tx, s, [cards, value]) => cards.forEach((id) => tx.update(id, { cover: value, estimate: 3 })), [five, color + ' full'])
        await until(page, ([id, value]) => (window.__p.face(id).cover || [])[0] === value, [five[4], color])
        const tiles = []
        for (const id of five) tiles.push(await P(page, 'legible', id))
        dressed.push([color, tiles.flatMap((tile) => tile.low), tiles.reduce((n, tile) => n + tile.texts, 0), tiles.reduce((n, tile) => n + tile.icons, 0), BADGES.filter((name) => !tiles.some((tile) => tile.has.includes(name)))])
      }
      t.eq(dressed.filter((row) => row[1].length > 0).map((row) => [row[0], row[1]]), [], 'X4: ' + theme + ' theme: on each of the nine colours everything else a tile shows can be read on a whole-card cover: the flag of a template, the comment count, the date badges in each of their states (overdue, due soon, later, done, a start alone), the repeat mark, the mark of a description and the faces of the members with their "+2" stand 4.5 to 1 or better as text and 3 to 1 as icons against what is behind them')
      t.eq(dressed.map((row) => [row[0], row[4], row[2] >= 15, row[3] >= 10]), COLORS.map((color) => [color, [], true, true]), 'each of these was on a tile and was measured, on every colour (' + dressed[0][2] + ' texts and ' + dressed[0][3] + ' icons each)')
      if (theme === 'light') {
        // one picture with the colours side by side: five of the nine, one on each card
        await elsewhere(page, (tx, s, cards) => ['blue', 'red', 'yellow', 'green', 'purple'].forEach((color, i) => tx.update(cards[i], { cover: color + ' full' })), five)
        await until(page, ([id, value]) => (window.__p.face(id).cover || [])[0] === value, [five[4], 'purple'])
        await shot(page, 'x4-1280-light-dressed')
      }
      t.eq(found.filter((row) => !(row[1] >= 4.5 && row[2] && row[3] >= 3 && row[4])), [], 'X4: ' + theme + ' theme: on each of the nine colours the title, the number and the badges of a whole-card cover stand 4.5 to 1 or better against the tile, on an open card and on a done one, and the ring of the tick 3 to 1')
      t.eq([found.length, await P(page, 'theme')], [9, theme], 'nine colours were measured in the ' + theme + ' theme: ' + found.map((row) => row[0] + ' ' + row[1] + ' (tick ' + row[3] + ')').join(', '))
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await elsewhere(page, (tx, s, [cards, back]) => {
      cards.forEach((id, i) => tx.update(id, { ...back.was[i], cover: null, estimate: null }))
      back.comments.concat(back.members).forEach((id) => tx.remove(id))
    }, [five, kept])
    await elsewhere(page, (tx, s, cards) => cards.forEach((id) => tx.update(id, { cover: null, estimate: null, done: false })), seconds)
    await until(page, (id) => window.__p.face(id).est === null, seconds[0])
    await log(page)
  })

  // =================================================================================================================
  // X4: forced colours take every fill away, and a cover is nothing but a fill. It is still told.
  // =================================================================================================================
  await scenario('forced colours', async () => {
    b.server.put('/m8-looks-fc.html', fx.text)
    const p = await open(await desk({ forcedColors: 'active' }), '/m8-looks-fc.html')
    const edges = (id) =>
      inPage(p, (cardId) => {
        const tile = document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"]')
        const band = tile.querySelector('[data-test="cover-tile"]:not(.pf-cover-full)')
        const of = (el) => [getComputedStyle(el).borderTopStyle, parseFloat(getComputedStyle(el).borderTopWidth), parseFloat(getComputedStyle(el).borderBottomWidth)]
        return [of(tile), band ? of(band) : null]
      }, id)
    t.eq([await inPage(p, () => matchMedia('(forced-colors: active)').matches), await edges(ids.a), await edges(ids.b), await edges(ids.c)], [true, [['solid', 1, 1], null], [['solid', 1, 1], ['solid', 1, 1]], [['solid', 6, 1], null]], 'X4: nothing is told by colour alone. With forced colours a band is an outlined block on its tile, and a whole-card cover, whose fill is gone, is a heavy top edge: 6 px where a plain tile has 1')
    await shot(p, 'x4-1280-forced-colours')
    await p.context().close()
  })

  // =================================================================================================================
  // X5: the estimate of a card: the field in the dialog, the badge on the tile, the sum in the list header.
  // =================================================================================================================
  await scenario('the estimate field', async () => {
    t.eq([await P(page, 'sum', ids.l1), await P(page, 'sum', ids.l2), await P(page, 'sum', ids.l3)], [['0.2', 'Estimates: 0.2 points, all done', true, 'img', true], null, ['1', 'Estimates: 1 point, none done', true, 'img', true]], 'X5: the header of a list shows the sum of its cards\' estimates with an icon, and says in its title, which is also its name for a screen reader, how much of it is done; a list none of whose cards has an estimate shows no sum')
    t.eq([await P(page, 'headControls', ids.l1), (await P(page, 'face', ids.c)).est, (await P(page, 'face', ids.a)).est], [[], ['0.2', 'Estimate: 0.2 points', true], null], 'X5: the sum is shown, not operated: the header gets no control. A card with an estimate shows the number on its tile with an icon and the title "Estimate"; a card without one shows nothing')
    await openCard(ids.a)
    t.eq([await P(page, 'box', 'estimate', 'meta'), await P(page, 'field')], [['meta', 'Estimate', true], ['INPUT', 'text', 'decimal', 'Estimate in points', 'None', 'alert']], 'X5: the card dialog has the box "Estimate": a field for a number, named "Estimate in points" for a screen reader, with a place under it for what is wrong')
    await T('estimate-input').click()
    await page.keyboard.type('0.1')
    t.eq([await log(page), await card(page, ids.a)], [[], ['yellow full', null]], 'typing alone saves nothing')
    let spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.a)], [[['local:Set estimate'], 1], ['yellow full', 0.1]], 'X5: Enter saves the number: one transaction, "Set estimate", and one write of the file')
    await see(page, 'face', [ids.a], { cover: ['yellow', 'full', 'img', 'Yellow cover'], est: ['0.1', 'Estimate: 0.1 points', true] }, 'X5: the tile shows the number as a badge, with an icon and the title "Estimate: 0.1 points"')
    await see(page, 'sum', [ids.l1], ['0.3', 'Estimates: 0.3 points, 0.2 done', true, 'img', true], 'X5: the list adds its cards up without the dust of binary fractions: 0.1 and 0.2 are 0.3; the done card counts, and the title says how much of the sum is done')
    t.eq([(await P(page, 'dialog')).est, await P(page, 'selected'), await P(page, 'focus')], ['0.1', '0.1', 'estimate-input'], 'the field keeps the focus, with its number selected: the next digits typed replace it')

    // Ctrl+Z in the field is the field's own undo (a text field keeps that key). It takes back what was typed since
    // the number was saved, and no more: behind that stands the text from before, and leaving the field with it wrote
    // a second step. (Found by the keyboard side of X11: Enter, Ctrl+Z, Tab wrote "Clear estimate".)
    spent = await cost(() => page.keyboard.press('Control+z'))
    const kept = [spent, (await P(page, 'dialog')).est, await P(page, 'selected'), await card(page, ids.a)]
    spent = await cost(() => page.keyboard.press('Tab'))
    t.eq([kept, spent, await card(page, ids.a)], [[[[], 0], '0.1', '0.1', ['yellow full', 0.1]], [[], 0], ['yellow full', 0.1]], 'X5: Ctrl+Z in the field right after Enter does not reach behind the number that was saved: the field keeps it, selected, and leaving the field then writes nothing (no "Clear estimate")')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.type('9')
    await page.keyboard.press('Control+z')
    const back = [(await P(page, 'dialog')).est, await P(page, 'focus')]
    await page.keyboard.press('Control+z')
    t.eq([back, (await P(page, 'dialog')).est, await P(page, 'selected'), await log(page)], [['0.1', 'estimate-input'], '0.1', '0.1', []], 'X5: a digit typed after that the field\'s own Ctrl+Z does take back, as far as the saved number and no further; nothing is written')

    await page.keyboard.type('2,5')
    spent = await cost(() => page.keyboard.press('Tab'))
    t.eq([spent, await card(page, ids.a), (await P(page, 'dialog')).est], [[['local:Set estimate'], 1], ['yellow full', 2.5], '2.5'], 'X5: leaving the field saves too, in one transaction and one write; a comma is read as it was typed, and the field then shows the number the way this browser\'s locale writes it: 2.5')
    await see(page, 'sum', [ids.l1], ['2.7', 'Estimates: 2.7 points, 0.2 done', true, 'img', true], 'the sum follows')
    await T('estimate-input').click()
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq(spent, [[], 0], 'Enter on a number that was not changed is nothing to do: no transaction, no write')
    await T('estimate-input').fill('2.50')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, (await P(page, 'dialog')).est], [[[], 0], '2.5'], 'the same number written another way is nothing to do either; the field shows it in its usual form')

    await T('estimate-input').fill('')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.a)], [[['local:Clear estimate'], 1], ['yellow full', null]], 'X5: an empty field means none: one transaction, "Clear estimate", and one write')
    await see(page, 'face', [ids.a], { cover: ['yellow', 'full', 'img', 'Yellow cover'], est: null }, 'the badge leaves the tile')
    await page.keyboard.press('Tab')
    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.a)], [[['undo:Clear estimate'], 1], ['yellow full', 2.5]], 'X5: one Undo puts the number back')
    await see(page, 'dialog', [], { band: ['yellow', 'full', 96], est: '2.5', unit: 'points', note: '', invalid: null, value: null }, 'and the field, which was not being typed in, follows')
    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.a)], [[['undo:Set estimate'], 1], ['yellow full', 0.1]], 'X5: and one more Undo the number before it')
    await see(page, 'sum', [ids.l1], ['0.3', 'Estimates: 0.3 points, 0.2 done', true, 'img', true], 'in the sum too')

    // what is no estimate is said under the field, and not saved
    const refused = []
    const spot = await P(page, 'spot')
    for (const text of ['abc', '-1', '1e3', '3 points', '1.234', '0,001', '10000', '9999.01', '1,234.5']) {
      await T('estimate-input').fill(text)
      const made = await cost(() => page.keyboard.press('Enter'))
      const d = await P(page, 'dialog')
      refused.push([text, d.note, d.est === text && d.invalid === 'true' && made[0].length === 0 && made[1] === 0])
    }
    const SAY = { number: 'Type a number from 0 to 9999, like 3 or 2.5', decimals: 'Use at most two decimals', most: 'An estimate can be 9999 at most' }
    t.eq(refused, [['abc', SAY.number, true], ['-1', SAY.number, true], ['1e3', SAY.number, true], ['3 points', SAY.number, true], ['1.234', SAY.decimals, true], ['0,001', SAY.decimals, true], ['10000', SAY.most, true], ['9999.01', SAY.most, true], ['1,234.5', SAY.number, true]], 'X5: anything else is said under the field and not saved: words, a sign, an exponent, a unit, more than two decimals, more than 9999. The text stays in the field, marked invalid; no transaction, no write')
    t.eq([await card(page, ids.a), await P(page, 'toasts'), await P(page, 'focus')], [['yellow full', 0.1], [], 'estimate-input'], 'the card keeps its estimate, no toast is shown for it, and the focus stays in the field')
    t.eq(await P(page, 'spot'), spot, 'X5: the note is said under the field, which stays where it was: a long note does not push the box to another row of the dialog')
    await shot(page, 'x5-1280-light-refused')
    await page.keyboard.type('7')
    t.eq([(await P(page, 'dialog')).note, (await P(page, 'dialog')).invalid], ['', null], 'typing on takes the note away')

    // leaving the field with such a text, and Escape
    await T('estimate-input').fill('12 h')
    spent = await cost(() => page.keyboard.press('Tab'))
    let d = await P(page, 'dialog')
    t.eq([spent, d.est, d.note, await card(page, ids.a)], [[[], 0], '12 h', SAY.number, ['yellow full', 0.1]], 'X5: leaving the field with a text that is no estimate saves nothing either: it is said, and the text stays to be put right')
    await T('estimate-input').click()
    await page.keyboard.press('Escape')
    await see(page, 'dialog', [], { band: ['yellow', 'full', 96], est: '0.1', unit: 'points', note: '', invalid: null, value: null }, 'X5: Escape in a field that holds a text of its own puts back the number the card has, and takes the note away')
    t.eq([await P(page, 'visible', 'card-dialog'), await P(page, 'focus'), await log(page)], [true, 'estimate-input', []], 'that Escape leaves the dialog open and the focus in the field, and saves nothing')
    await page.keyboard.press('Escape')
    await T('card-dialog').waitFor({ state: 'detached' })
    t.eq([await P(page, 'focus'), await card(page, ids.a)], ['card-tile:' + ids.a, ['yellow full', 0.1]], 'the next Escape closes the dialog, with the focus back on the tile')
    await log(page)
  })

  // =================================================================================================================
  // X5: the sum under a filter.
  // =================================================================================================================
  await scenario('the sum under a filter', async () => {
    await T('filter-text').click()
    await page.keyboard.type('alpha')
    await see(page, 'sum', [ids.l1], ['0.1', 'Estimates: 0.1 of 0.3 points shown by the filter; of the whole list, 0.2 done', true, 'img', true], 'X5: with a filter in force the sum shows what the cards in view add up to, "0.1", and its title, which is also its name for a screen reader, says it of the whole: "0.1 of 0.3 points shown by the filter", and how much of the whole list is done')
    t.eq([await P(page, 'count', ids.l1), await P(page, 'sum', ids.l2), await P(page, 'sum', ids.l3)], ['1 of 7', null, null], 'the card count next to it reads "1 of 7"; a list whose cards with an estimate are all filtered out shows no sum, as a list without estimates does: a sum is shown only when a card in view has one')
    const names = await inPage(page, (lists) => lists.map((id) => {
      const el = document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-name"]')
      return [el.textContent, el.scrollWidth <= el.clientWidth]
    }), [ids.l1, ids.l2, ids.l3])
    t.eq(names, [['Backlog', true], ['To do', true], ['In progress', true]], 'X5: with the filter on, the sum and the count leave the name of each list whole at 1280 px: "Backlog" is not cut')
    await inPage(page, () => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))))
    await shot(page, 'x5-1280-light-filter')
    await T('filter-text-clear').click()
    await T('filter-text').click()
    await page.keyboard.type('theta')
    await see(page, 'sum', [ids.l3], ['1', 'Estimates: 1 of 1 point shown by the filter; of the whole list, none done', true, 'img', true], 'X5: a filter that keeps the one card of the third list that has an estimate: that list shows its sum, "1", and says "1 of 1 point shown by the filter" in its title')
    t.eq([await P(page, 'count', ids.l3), await P(page, 'sum', ids.l1)], ['1 of 6', null], 'next to the card count "1 of 6"; the first list, none of whose cards is in view now, shows no sum')
    await T('filter-text-clear').click()
    await see(page, 'sum', [ids.l1], ['0.3', 'Estimates: 0.3 points, 0.2 done', true, 'img', true], 'without the filter it is the plain sum again')
    t.eq(await log(page), [], 'a filter is no transaction')
  })

  // =================================================================================================================
  // X5: the unit, chosen for the workspace from the menu of a list.
  // =================================================================================================================
  await scenario('the estimate unit', async () => {
    const menuOf = (id) => colOf(id).locator(q('list-menu'))
    const openUnit = async (id) => {
      await menuOf(id).click()
      await T('list-menu-pop').waitFor()
      await T('list-menu-estimate-unit').click()
      await T('estimate-unit-pop').waitFor()
    }
    await menuOf(ids.l1).click()
    await T('list-menu-pop').waitFor()
    const rows = await P(page, 'rows')
    const follows = (first, then) => inPage(page, ([x, y]) => !!(document.querySelector('[data-test="' + x + '"]').compareDocumentPosition(document.querySelector('[data-test="' + y + '"]')) & Node.DOCUMENT_POSITION_FOLLOWING), [first, then])
    t.eq([await follows('list-menu-limit', 'list-menu-estimate-unit'), rows.indexOf('list-menu-done-rule') - rows.indexOf('list-menu-estimate-unit'), await P(page, 'text', 'list-menu-estimate-unit')], [true, 1, 'Estimate unit: points…'], 'X5: the menu of a list has the row "Estimate unit: points…", between the card limit and the done rule: it names the unit in force, so the menu tells it without opening anything, and carries the mark of a row that opens something more')
    await shot(page, 'x5-1280-light-list-menu')
    await T('list-menu-estimate-unit').click()
    await see(page, 'pop', [], { test: 'estimate-unit-pop', card: null, role: 'dialog', label: 'Estimate unit', inView: true }, 'X5: it opens a popover that is a dialog called "Estimate unit", all of it inside the window')
    t.eq([await P(page, 'focus'), await T('estimate-unit-input').inputValue(), await P(page, 'selected'), await page.locator(q('estimate-unit-pick')).allTextContents(), await menuOf(ids.l1).getAttribute('aria-expanded')], ['estimate-unit-input', 'points', 'points', ['points', 'hours', 'days'], 'true'], 'the focus is in its field, which holds the unit in force, selected; "points", "hours" and "days" are offered at a press; the "⋯" of the list says that it is expanded')
    t.eq(await P(page, 'text', 'estimate-unit-note'), 'Used on every board of this workspace', 'X5: the unit is one for the whole workspace although the row sits in the menu of one list: a quiet line in the popover says so')
    await shot(page, 'x5-1280-light-unit')
    let spent = await cost(() => page.locator(q('estimate-unit-pick') + '[data-id="hours"]').click())
    t.eq([spent, await settings(page)], [[['local:Change estimate unit'], 1], { archiveDays: 30, estimateUnit: 'hours' }], 'X5: a press on "hours" is one transaction, "Change estimate unit", and one write: ws.settings.estimateUnit is "hours", and the other settings of the workspace are kept')
    await see(page, 'pop', [], null, 'the popover closes')
    t.eq([await P(page, 'focus'), await P(page, 'toasts')], ['list-menu:' + ids.l1, [['info', 'Estimates are now counted in “hours”', 'Undo']]], 'X5: with the focus back on the "⋯" it hung on; a toast says what was done and offers Undo')
    await see(page, 'face', [ids.a], { cover: ['yellow', 'full', 'img', 'Yellow cover'], est: ['0.1', 'Estimate: 0.1 hours', true] }, 'X5: the unit shows in the title of every badge')
    t.eq([await P(page, 'sum', ids.l1), await P(page, 'sum', ids.l3)], [['0.3', 'Estimates: 0.3 hours, 0.2 done', true, 'img', true], ['1', 'Estimates: 1 hour, none done', true, 'img', true]], 'X5: and in the title of every sum ("1 hour" for exactly one)')
    spent = await cost(() => page.locator(q('toast-action')).click())
    t.eq([spent, await settings(page)], [[['undo:Change estimate unit'], 1], { archiveDays: 30 }], 'X5: Undo on the toast takes the unit back in one step')
    await see(page, 'sum', [ids.l1], ['0.3', 'Estimates: 0.3 points, 0.2 done', true, 'img', true], 'and the titles say points again')

    // a word of the workspace's own, typed
    await openUnit(ids.l2)
    await page.keyboard.type('story  points')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await settings(page)], [[['local:Change estimate unit'], 1], { archiveDays: 30, estimateUnit: 'story points' }], 'X5: a unit of the workspace\'s own is typed over the selected one and saved with Enter: one transaction, one write')
    await see(page, 'face', [ids.c], { cover: ['red', 'full', 'img', 'Red cover'], est: ['0.2', 'Estimate: 0.2 story points', true] }, 'the titles follow')
    t.eq(await P(page, 'focus'), 'list-menu:' + ids.l2, 'the focus is back on the "⋯" of the list the popover was opened from')
    await menuOf(ids.l2).click()
    await T('list-menu-pop').waitFor()
    t.eq([await P(page, 'sum', ids.l2), await P(page, 'text', 'list-menu-estimate-unit')], [null, 'Estimate unit: story points…'], 'X5: the row is in the menu of every list, also of one that shows no sum (the unit is chosen before the first estimate as well as after), and it now reads "Estimate unit: story points…"')
    await page.keyboard.press('Escape')
    await T('list-menu-pop').waitFor({ state: 'detached' })
    await openUnit(ids.l2)
    spent = await cost(() => T('estimate-unit-save').click())
    t.eq([spent, await P(page, 'pop'), (await P(page, 'toasts')).length], [[[], 0], null, 1], '"Save" on the unit in force changes nothing: no transaction, no write, no second toast; the popover closes')

    // markup typed as a unit is a word
    await openUnit(ids.l1)
    await page.keyboard.type(HOSTILE_UNIT + ' onload=x')
    t.eq(await T('estimate-unit-input').inputValue(), HOSTILE_UNIT, 'the field takes twenty characters')
    spent = await cost(() => T('estimate-unit-save').click())
    t.eq([spent, (await settings(page)).estimateUnit], [[['local:Change estimate unit'], 1], HOSTILE_UNIT], 'the "Save" button saves what the field holds: one transaction, one write')
    await menuOf(ids.l1).click()
    await T('list-menu-pop').waitFor()
    t.eq([await P(page, 'text', 'list-menu-estimate-unit'), await T('list-menu-estimate-unit').evaluate((el) => el.querySelectorAll('img, script, iframe, a').length)], ['Estimate unit: ' + HOSTILE_UNIT + '…', 0], 'X5: the row of the menu names that unit as the text it is: no element is made of it')
    await page.keyboard.press('Escape')
    await T('list-menu-pop').waitFor({ state: 'detached' })
    await see(page, 'face', [ids.a], { cover: ['yellow', 'full', 'img', 'Yellow cover'], est: ['0.1', 'Estimate: 0.1 ' + HOSTILE_UNIT, true] }, 'X5: a unit that looks like markup is shown as the text it is, in the title of the badge')
    await openCard(ids.a)
    t.eq([(await P(page, 'dialog')).unit, await T('estimate-unit').evaluate((el) => el.children.length), await P(page, 'field'), await P(page, 'stray', ['onerror', 'onload'], ['onerror', 'onload', 'src']), (await P(page, 'toasts')).at(-1)], [HOSTILE_UNIT, 0, ['INPUT', 'text', 'decimal', 'Estimate in ' + HOSTILE_UNIT, 'None', 'alert'], [0, 0, true], ['info', 'Estimates are now counted in “' + HOSTILE_UNIT + '”', 'Undo']], 'X5: next to the field, in the field\'s name and in the toast too: no element was made of it, no attribute, and nothing of it ran')
    await shutCard()
    await tileOf(ids.a).focus()
    await page.keyboard.press('Control+z')
    await see(page, 'sum', [ids.l1], ['0.3', 'Estimates: 0.3 story points, 0.2 done', true, 'img', true], 'Ctrl+Z takes that unit back')
    await log(page)

    // the keyboard alone
    await menuOf(ids.l3).focus()
    await page.keyboard.press('Enter')
    await T('list-menu-pop').waitFor()
    t.ok((await walk('ArrowDown', 'list-menu-estimate-unit')) > 0, 'X5: keyboard alone: Enter on the "⋯" of a list opens its menu, and the arrow keys reach "Estimate unit…"')
    await page.keyboard.press('Enter')
    await see(page, 'pop', [], { test: 'estimate-unit-pop', card: null, role: 'dialog', label: 'Estimate unit', inView: true }, 'X5: Enter opens the popover')
    t.eq([await P(page, 'focus'), await P(page, 'selected')], ['estimate-unit-input', 'story points'], 'with the focus in the field and the unit selected')
    await page.keyboard.press('Shift+Tab')
    const first = await P(page, 'focus')
    await page.keyboard.press('Shift+Tab')
    t.eq([first, await P(page, 'focus'), (await P(page, 'pop')).test], ['estimate-unit-close', 'estimate-unit-save', 'estimate-unit-pop'], 'X5: the Tab key stays inside the popover: back from its first control it goes round to its last')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    t.eq(await P(page, 'focus'), 'estimate-unit-input', 'and forward again to the field')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('days')
    spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, (await settings(page)).estimateUnit, await P(page, 'pop'), await P(page, 'focus')], [[['local:Change estimate unit'], 1], 'days', null, 'list-menu:' + ids.l3], 'X5: typing "days" and Enter: one transaction, one write; the popover closes and the focus is back on the "⋯"')
    await see(page, 'sum', [ids.l3], ['1', 'Estimates: 1 day, none done', true, 'img', true], 'the sum of that list says "1 day"')
    await page.keyboard.press('Enter')
    await T('list-menu-pop').waitFor()
    await walk('ArrowDown', 'list-menu-estimate-unit')
    await page.keyboard.press('Enter')
    await T('estimate-unit-pop').waitFor()
    await page.keyboard.type('weeks')
    await page.keyboard.press('Escape')
    await see(page, 'pop', [], null, 'Escape closes the popover')
    t.eq([await P(page, 'focus'), (await settings(page)).estimateUnit, await log(page)], ['list-menu:' + ids.l3, 'days', []], 'X5: without saving what was typed, and with the focus back on the "⋯"')
  })

  // =================================================================================================================
  // X5: the keyboard alone, from the canvas to the number and back.
  // =================================================================================================================
  await scenario('estimates by keyboard alone', async () => {
    await tileOf(ids.b).focus()
    await page.keyboard.press('Enter')
    await T('card-dialog').waitFor()
    t.ok((await walk('Tab', 'estimate-input', 30)) > 0, 'X5: keyboard alone: Enter on a card opens it, and Tab reaches the estimate field')
    await page.keyboard.type('8')
    let spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.b)], [[['local:Set estimate'], 1], ['blue', 8]], 'X5: a digit and Enter: one transaction, one write')
    await see(page, 'face', [ids.b], { cover: ['blue', 'band', 'img', 'Blue cover'], est: ['8', 'Estimate: 8 days', true] }, 'the tile shows it')
    await page.keyboard.type('13')
    spent = await cost(() => page.keyboard.press('Shift+Tab'))
    t.eq([spent, await card(page, ids.b)], [[['local:Set estimate'], 1], ['blue', 13]], 'X5: typing over it and Shift+Tab out of the field saves as well')
    spent = await cost(() => page.keyboard.press('Control+z'))
    t.eq([spent, await card(page, ids.b)], [[['undo:Set estimate'], 1], ['blue', 8]], 'X5: Ctrl+Z, from the next control, takes it back')
    await page.keyboard.press('Escape')
    await T('card-dialog').waitFor({ state: 'detached' })
    t.eq(await P(page, 'focus'), 'card-tile:' + ids.b, 'Escape closes the dialog, and the focus is on the tile again')
    await log(page)
  })

  // =================================================================================================================
  // X5: a change from outside while the field or the popover is open, and its record deleted.
  // =================================================================================================================
  await scenario('estimates changed from outside', async () => {
    /** The dialog of Beta, with that number in its field (the keys in the order the page gives them: `see` compares texts). */
    const shows = (est, unit = 'days') => ({ band: ['blue', 'band', 48], est, unit, note: '', invalid: null, value: null })
    await openCard(ids.b)
    await see(page, 'dialog', [], shows('8'), 'the dialog of a card with an estimate shows it in the field')
    await elsewhere(page, (tx, s, id) => tx.update(id, { estimate: 13 }), ids.b)
    await see(page, 'dialog', [], shows('13'), 'X5: another tab changes the estimate: a field that is not being typed in follows')
    await T('estimate-input').fill('4')
    await elsewhere(page, (tx, s, id) => tx.update(id, { estimate: 21 }), ids.b)
    await see(page, 'face', [ids.b], { cover: ['blue', 'band', 'img', 'Blue cover'], est: ['21', 'Estimate: 21 days', true] }, 'another tab changes it again while a number is being typed: the tile follows')
    t.eq([(await P(page, 'dialog')).est, await P(page, 'focus')], ['4', 'estimate-input'], 'X5: the field keeps what is being typed')
    await log(page)
    let spent = await cost(() => page.keyboard.press('Enter'))
    t.eq([spent, await card(page, ids.b)], [[['local:Set estimate'], 1], ['blue', 4]], 'X5: and Enter saves it: the person who typed last wins, in one transaction')
    await elsewhere(page, (tx, s) => tx.update('ws', { settings: { ...s.value(s.get('ws'), 'settings'), estimateUnit: 'weeks' } }))
    await see(page, 'dialog', [], shows('4', 'weeks'), 'X5: another tab changes the unit: the word next to the field follows')
    t.eq((await P(page, 'field'))[3], 'Estimate in weeks', 'and the name of the field')
    await T('estimate-input').fill('zz')
    await page.keyboard.press('Tab')
    t.eq([(await P(page, 'dialog')).est, (await P(page, 'dialog')).invalid], ['zz', 'true'], 'a text that was refused stays in the field after it was left')
    await elsewhere(page, (tx, s, id) => tx.update(id, { estimate: 6 }), ids.b)
    await see(page, 'dialog', [], shows('6', 'weeks'), 'X5: until the estimate changes from outside: then the field shows the number, and the note is gone')
    await T('estimate-input').fill('5')
    await log(page)
    await elsewhere(page, (tx, s, id) => tx.remove(id), ids.b)
    await T('card-dialog').waitFor({ state: 'detached' })
    await page.waitForTimeout(80)
    t.eq([await P(page, 'focus') !== null, page.errors, await log(page), (await P(page, 'toasts')).filter((toast) => !/counted in/.test(toast[1]))], [true, [], ['local:From elsewhere'], [['note', 'The card you had open was deleted', null]]], 'X5: another tab deletes the card while a number is being typed: the dialog closes and says why, nothing is saved for the card that is gone, nothing throws, and the focus is not lost')
    await page.keyboard.press('Escape')
    await page.locator(q('undo')).click()
    await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.b)
    t.eq(await card(page, ids.b), ['blue', 6], 'the card is back with one Undo, as it was deleted')
    await page.keyboard.press('Escape')
    t.eq(await P(page, 'visible', 'card-dialog'), false, 'Escape, once the field has gone, is not held back by it')

    // numbers that a file brought with more decimals than the field takes
    const odd = ids.second.slice(0, 4)
    await elsewhere(page, (tx, s, a) => {
      for (const c of s.children(a.list, 'card')) tx.update(c.id, { estimate: a.odd.includes(c.id) ? (c.id === a.odd[3] ? 1.005 : 1.006) : null })
    }, { list: ids.l2, odd })
    await until(page, (id) => !!document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-estimate"]'), ids.l2)
    const tiles = []
    for (const id of odd) tiles.push((await P(page, 'face', id)).est[0])
    t.eq([tiles, (await P(page, 'sum', ids.l2))[0]], [['1.01', '1.01', '1.01', '1'], '4.03'], 'X5: the sum is the sum of the numbers the tiles show. Three cards that a file brought as 1.006 show 1.01 each, one brought as 1.005 shows 1, and the list says 4.03: not 4.02, which the numbers as they are stored would add up to')
    await page.keyboard.press('Control+z')
    await until(page, (id) => !document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-estimate"]'), ids.l2)
    await log(page)

    // What the text side of X11 found. A number a file brought that the field would have refused (1e308) was shown
    // as the sign of infinity on the tile, in the field and in the sum. And a unit that leaves a mark open which turns
    // the direction of writing (U+202E) turned the words after it in the title of a sum, and took the three dots of
    // the row of the list menu to its front.
    const RLO_UNIT = 'Ann \u202egnp.exe'
    await elsewhere(page, (tx, s, a) => {
      tx.update(a.odd[0], { estimate: 1e308 })
      tx.update(a.odd[1], { estimate: -1 })
      tx.update(a.odd[2], { estimate: 12345.678 })
      tx.update(a.odd[3], { estimate: 2 })
      tx.update('ws', { settings: { ...s.value(s.get('ws'), 'settings'), estimateUnit: a.unit } })
    }, { odd, unit: RLO_UNIT })
    await until(page, (id) => !!document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-estimate"]'), ids.l2)
    const far = []
    for (const id of odd) far.push((await P(page, 'face', id)).est)
    t.eq([far, await P(page, 'sum', ids.l2)], [[null, null, null, ['2', 'Estimate: 2 ' + RLO_UNIT, true]], ['2', 'Estimates: 2 ' + RLO_UNIT + '\u202c, all done', true, 'img', true]], 'X5: what the field would refuse a file cannot bring in either: 1e308, a number below nought and 12345.678 are no estimates: their tiles show no number and the sum is that of the fourth card alone, where tile and sum said "\u221e". And in the title of the sum a unit that leaves U+202E open is closed where the unit ends, so that ", all done" after it reads from left to right')
    await openCard(odd[0])
    t.eq([(await P(page, 'dialog')).est, (await P(page, 'dialog')).unit, (await P(page, 'field'))[4]], ['', RLO_UNIT, 'None'], 'X5: the dialog of that card shows an empty field, "None", and not "\u221e"')
    await page.keyboard.press('Escape')
    await T('card-dialog').waitFor({ state: 'detached' })
    await colOf(ids.l2).locator(q('list-menu')).click()
    await T('list-menu-estimate-unit').waitFor()
    t.eq(await inPage(page, () => {
      const label = document.querySelector('[data-test="list-menu-estimate-unit"] .pf-menu-label')
      const whole = document.createRange()
      whole.selectNodeContents(label)
      const dots = document.createRange()
      dots.setStart(label.lastChild, label.lastChild.length - 1)
      dots.setEnd(label.lastChild, label.lastChild.length)
      return [label.textContent, dots.toString(), Math.abs(dots.getBoundingClientRect().right - whole.getBoundingClientRect().right) <= 1]
    }), ['Estimate unit: ' + RLO_UNIT + '\u2026', '\u2026', true], 'X5: the row of the list menu names that unit as the text it is, and its three dots stand at the end of the row, after the unit: the unit turns nothing but itself')
    await page.keyboard.press('Escape')
    await T('list-menu-estimate-unit').waitFor({ state: 'detached' })
    await page.keyboard.press('Control+z')
    await until(page, (id) => !document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-estimate"]'), ids.l2)
    await log(page)

    // the unit popover
    await colOf(ids.l3).locator(q('list-menu')).click()
    await T('list-menu-estimate-unit').click()
    await T('estimate-unit-pop').waitFor()
    await elsewhere(page, (tx, s) => tx.update('ws', { settings: { ...s.value(s.get('ws'), 'settings'), estimateUnit: 'sprints' } }))
    await until(page, () => document.querySelector('[data-test="estimate-unit-input"]').value === 'sprints')
    t.eq([await T('estimate-unit-input').inputValue(), (await P(page, 'pop')).test], ['sprints', 'estimate-unit-pop'], 'X5: another tab changes the unit while the popover is open: its field, not typed in yet, follows')
    await T('estimate-unit-input').fill('moons')
    await elsewhere(page, (tx, s) => tx.update('ws', { settings: { ...s.value(s.get('ws'), 'settings'), estimateUnit: 'days' } }))
    await see(page, 'sum', [ids.l3], ['1', 'Estimates: 1 day, none done', true, 'img', true], 'and once more while a word is being typed: the board follows')
    t.eq(await T('estimate-unit-input').inputValue(), 'moons', 'X5: the field keeps what is being typed')
    await log(page)
    await elsewhere(page, (tx, s, id) => {
      for (const c of s.children(id, 'card')) tx.remove(c.id)
      tx.remove(id)
    }, ids.l3)
    await see(page, 'pop', [], null, 'X5: another tab deletes the list the popover hangs on: it closes')
    t.eq([await P(page, 'focus'), page.errors, await log(page), (await settings(page)).estimateUnit], ['list-menu:' + ids.l1, [], ['local:From elsewhere'], 'days'], 'X5: quietly: nothing saved, nothing thrown, and the focus is on the "⋯" of the first list, not lost')
    await log(page)
  })

  // =================================================================================================================
  // A read-only workspace: covers and numbers are shown, and nothing that writes is offered.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8-looks-ro.html', newerText)
    const p = await open(await desk(), '/m8-looks-ro.html')
    const tile = (id) => p.locator(q('card-tile') + '[data-id="' + id + '"]')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.c)
    t.eq([await inPage(p, () => window.planfile.store.readonly), (await P(p, 'face', ids.b)).cover, await P(p, 'band', ids.b), (await P(p, 'face', ids.c)).cover, await P(p, 'filled', ids.c, ids.a)], [true, ['blue', 'band', 'img', 'Blue cover'], [32, true, 0, true], ['red', 'full', 'img', 'Red cover'], [true, true, true]], 'X4: read-only: the covers are shown, the band and the whole tile')
    t.eq([(await P(p, 'face', ids.c)).est, await P(p, 'sum', ids.l1), await P(p, 'sum', ids.l2), await P(p, 'sum', ids.l3)], [['0.2', 'Estimate: 0.2 points', true], ['0.2', 'Estimates: 0.2 points, all done', true, 'img', true], null, ['1', 'Estimates: 1 point, none done', true, 'img', true]], 'X5: read-only: the numbers and the sums are shown')
    await tile(ids.c).locator(q('card-title')).click()
    await p.locator(q('card-dialog')).waitFor()
    t.eq([await P(p, 'dialog'), await p.locator(q('estimate-input')).count(), await P(p, 'box', 'estimate', 'meta')], [{ band: ['red', 'full', 96], est: null, unit: null, note: '', invalid: null, value: '0.2 points' }, 0, ['meta', 'Estimate', true]], 'X5: read-only: the dialog shows the estimate in words under its heading, and has no field to type in. X4: it shows the band of the cover')
    t.eq([await p.locator(q('dialog-act-cover')).count(), await p.locator(q('cover-picker')).count()], [0, 0], 'X4: read-only: the dialog offers no "Cover" action')
    await p.keyboard.press('Escape')
    await p.locator(q('card-dialog')).waitFor({ state: 'detached' })
    await tile(ids.a).locator(q('card-title')).click()
    await p.locator(q('card-dialog')).waitFor()
    t.eq([(await P(p, 'dialog')).band, (await P(p, 'dialog')).value, await P(p, 'box', 'estimate', 'meta')], [null, null, ['meta', 'Estimate', false]], 'read-only: a card without a cover and without an estimate shows no band, and its "Estimate" box is hidden, as an empty due date is')
    await p.keyboard.press('Escape')
    await p.locator(q('card-dialog')).waitFor({ state: 'detached' })
    await P(p, 'hook', ids.b)
    await p.waitForTimeout(60)
    t.eq(await P(p, 'pop'), null, 'X4: read-only: the hook coverPicker opens nothing')
    await tile(ids.b).hover()
    await tile(ids.b).locator(q('card-menu')).click()
    await p.locator(q('card-menu-pop')).waitFor()
    t.eq([(await P(p, 'rows')).includes('card-menu-cover'), (await P(p, 'rows')).includes('card-menu-open')], [false, true], 'X4: read-only: the card menu, which can still open the card, has no "Cover…" row')
    await p.keyboard.press('Escape')
    t.eq([await inPage(p, () => window.__log.slice()), await inPage(p, () => window.planfile.store.canUndo), await P(p, 'toasts')], [[], false, []], 'read-only: nothing was written, and nothing was said')
    // The menu of a list has nothing to offer in a read-only workspace, and says so instead of opening (menus.js).
    await p.locator(q('list-column') + '[data-id="' + ids.l1 + '"] ' + q('list-menu')).click()
    await see(p, 'toasts', [], [['note', 'This workspace is read-only here, so there is nothing to change', null]], 'read-only: a press on the "⋯" of a list opens no menu: a note says why')
    t.eq([await p.locator(q('list-menu-estimate-unit')).count(), await p.locator(q('estimate-unit-pop')).count(), await P(p, 'pop')], [0, 0, null], 'X5: read-only: so no "Estimate unit…" is offered, and no popover of it')
    await p.context().close()
  })

  // =================================================================================================================
  // X5: numbers are written the way the browser's locale writes them.
  // =================================================================================================================
  await scenario('another locale', async () => {
    b.server.put('/m8-looks-de.html', fx.text)
    const p = await open(await desk({ locale: 'de-DE' }), '/m8-looks-de.html')
    const tile = (id) => p.locator(q('card-tile') + '[data-id="' + id + '"]')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.c)
    t.eq([(await P(p, 'face', ids.c)).est, (await P(p, 'sum', ids.l1)).slice(0, 2)], [['0,2', 'Estimate: 0,2 points', true], ['0,2', 'Estimates: 0,2 points, all done']], 'X5: in a browser set to German the badge and the sum write 0.2 as "0,2"')
    await tile(ids.a).locator(q('card-title')).click()
    await p.locator(q('estimate-input')).click()
    await p.keyboard.type('1234.5')
    await p.keyboard.press('Enter')
    await until(p, (id) => window.__p.face(id).est !== null, ids.a)
    t.eq([(await P(p, 'dialog')).est, (await P(p, 'face', ids.a)).est, (await P(p, 'sum', ids.l1)).slice(0, 2), await card(p, ids.a)], ['1234,5', ['1.234,5', 'Estimate: 1.234,5 points', true], ['1.234,7', 'Estimates: 1.234,7 points, 0,2 done'], [null, 1234.5]], 'X5: a point typed there is read as it was typed, and the number is then written the German way: "1234,5" in the field (no grouping, so it reads back), "1.234,5" on the tile, "1.234,7" in the sum')
    await p.keyboard.press('Enter')
    t.eq([await inPage(p, () => window.__log.slice()), (await P(p, 'dialog')).note], [['local:Set estimate'], ''], 'X5: what the field shows reads back as the number it is: Enter on it is nothing to do, and nothing is refused')
    await p.keyboard.type('0,25')
    await p.keyboard.press('Enter')
    await until(p, (id) => window.__p.face(id).est[0] === '0,25', ids.a)
    t.eq([(await P(p, 'dialog')).est, await card(p, ids.a)], ['0,25', [null, 0.25]], 'X5: and a comma typed there is read the same way: 0.25')
    await p.context().close()
  })

  // =================================================================================================================
  // The two wider scenes: 2560 px dark with a mouse, 360 px dark with a finger.
  // =================================================================================================================
  /** A scene that shows both boxes: every colour as a band on the second list and as a whole card on the third. */
  const dress = (p) =>
    elsewhere(p, (tx, s, [l2, l3, colors]) => {
      const live = (id) => s.children(id, 'card').filter((c) => s.value(c, 'archived') !== true)
      const fill = (listId, full) => {
        const have = live(listId)
        colors.forEach((color, i) => {
          const id = have[i] ? have[i].id : tx.create('card', { list: listId, title: 'A ' + color + ' card' })
          tx.update(id, { cover: color + (full ? ' full' : ''), estimate: [0.5, 1, 2, 3, 5, 8, 13, null, 2.25][i], done: i % 4 === 3 })
        })
      }
      fill(l2, false)
      fill(l3, true)
    }, [ids.l2, ids.l3, COLORS])

  await scenario('2560 px, dark', async () => {
    b.server.put('/m8-looks-wide.html', fx.text)
    const p = await open(await desk({ viewport: { width: 2560, height: 1285 }, colorScheme: 'dark' }), '/m8-looks-wide.html')
    const tile = (id) => p.locator(q('card-tile') + '[data-id="' + id + '"]')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.c)
    await dress(p)
    await until(p, (id) => (window.__p.sum(id) || [])[0] === '34.75', ids.l2)
    t.eq([await P(p, 'theme'), await P(p, 'sum', ids.l2), await P(p, 'sum', ids.l3), await p.locator(q('cover-tile')).count()], ['dark', ['34.75', 'Estimates: 34.75 points, 3 done', true, 'img', true], ['34.75', 'Estimates: 34.75 points, 3 done', true, 'img', true], 20], 'X5: 2560 px, dark: each list adds up its nine cards, done ones included: 34.75 points, 3 of them done. X4: every colour shows as a band and as a whole card')
    await shot(p, 'x4-x5-2560-dark-board')
    await tile(ids.second[1]).locator(q('card-title')).click()
    await p.locator(q('dialog-act-cover')).click()
    await see(p, 'pop', [], { test: 'cover-picker', card: ids.second[1], role: 'dialog', label: 'Cover', inView: true }, 'X4: 2560 px, dark: the picker opens from the dialog, inside the window')
    await see(p, 'under', [q('dialog-act-cover')], 'under', 'under its button')
    t.eq([await P(p, 'picked'), (await P(p, 'dialog')).band, (await P(p, 'dialog')).est], [['yellow', 'band', true, true], ['yellow', 'band', 48], '1'], 'with the cover of the card chosen; the dialog shows the band and the estimate')
    await shot(p, 'x4-2560-dark-picker')
    await p.locator(q('cover-size') + '[data-size="full"]').click()
    await until(p, (id) => window.__p.filled(id, id)[0], ids.second[1])
    t.eq([await card(p, ids.second[1]), (await P(p, 'dialog')).band], [['yellow full', 1], ['yellow', 'full', 96]], 'X4: 2560 px, dark: a click on "Whole card" fills the tile and makes the band of the dialog the tall one')
    await p.keyboard.press('Escape')
    await p.locator(q('estimate-input')).fill('1.5.')
    await p.keyboard.press('Enter')
    t.eq((await P(p, 'dialog')).note, 'Type a number from 0 to 9999, like 3 or 2.5', 'X5: 2560 px, dark: a text that is no number is said under the field')
    await shot(p, 'x5-2560-dark-dialog')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    await p.locator(q('card-dialog')).waitFor({ state: 'detached' })
    await p.locator(q('list-column') + '[data-id="' + ids.l2 + '"] ' + q('list-menu')).click()
    await p.locator(q('list-menu-estimate-unit')).click()
    await see(p, 'pop', [], { test: 'estimate-unit-pop', card: null, role: 'dialog', label: 'Estimate unit', inView: true }, 'X5: 2560 px, dark: the unit popover opens from the menu of a list, inside the window')
    await shot(p, 'x5-2560-dark-unit')
    await p.context().close()
  })

  await scenario('360 px, dark, a finger', async () => {
    b.server.put('/m8-looks-phone.html', fx.text)
    const p = await open(await desk({ viewport: { width: 360, height: 740 }, colorScheme: 'dark', hasTouch: true }), '/m8-looks-phone.html')
    const tile = (id) => p.locator(q('card-tile') + '[data-id="' + id + '"]')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.c)
    t.eq([(await P(p, 'face', ids.b)).cover, (await P(p, 'band', ids.b)).slice(1), await P(p, 'filled', ids.c, ids.a), await P(p, 'sum', ids.l1)], [['blue', 'band', 'img', 'Blue cover'], [true, 0, true], [true, true, true], ['0.2', 'Estimates: 0.2 points, all done', true, 'img', true]], 'X4, X5: 360 px: the band, the whole-card cover and the sum show as on a desk')
    await shot(p, 'x4-x5-360-dark-board')
    await tile(ids.a).locator(q('card-title')).tap()
    await p.locator(q('card-dialog')).waitFor()
    await p.locator(q('dialog-act-cover')).scrollIntoViewIfNeeded()
    await p.locator(q('dialog-act-cover')).tap()
    await see(p, 'pop', [], { test: 'cover-picker', card: ids.a, role: 'dialog', label: 'Cover', inView: true }, 'X4: 360 px: a tap on "Cover" opens the picker, all of it inside the window')
    await p.locator(q('cover-color') + '[data-color="purple"]').tap()
    await until(p, (id) => (window.__p.face(id).cover || [])[0] === 'purple', ids.a)
    await p.locator(q('cover-size') + '[data-size="full"]').tap()
    await until(p, (id) => window.__p.filled(id, id)[0], ids.a)
    const sizes = await inPage(p, () => ['cover-color', 'cover-size', 'cover-remove', 'cover-close'].map((name) => Math.round(document.querySelector('[data-test="' + name + '"]').getBoundingClientRect().height) >= 40))
    t.eq([await card(p, ids.a), await inPage(p, () => window.__log.slice()), (await P(p, 'pop')).inView, sizes], [['purple full', null], ['local:Set cover', 'local:Set cover'], true, [true, true, true, true]], 'X4: 360 px: a tap on a colour and a tap on "Whole card" are one transaction each; the picker stays inside the window, and what a finger presses in it is 40 px high or more')
    await shot(p, 'x4-360-dark-picker')
    await p.locator(q('cover-close')).tap()
    await see(p, 'pop', [], null, 'a tap on its close button closes the picker')
    await p.locator(q('estimate-input')).scrollIntoViewIfNeeded()
    await p.locator(q('estimate-input')).tap()
    await p.keyboard.type('2,5')
    await p.locator(q('dialog-title')).tap()
    await until(p, (id) => window.__p.face(id).est !== null, ids.a)
    t.eq([await card(p, ids.a), (await P(p, 'dialog')).est, await inPage(p, () => window.__log.slice(2)), await inPage(p, () => Math.round(document.querySelector('[data-test="estimate-input"]').getBoundingClientRect().height) >= 40)], [['purple full', 2.5], '2.5', ['local:Set estimate'], true], 'X5: 360 px: a number typed into the field is saved when a finger taps elsewhere: one transaction; the field is 40 px high')
    await p.locator(q('estimate-input')).fill('seven')
    await p.keyboard.press('Enter')
    await p.locator(q('estimate-input')).scrollIntoViewIfNeeded()
    await shot(p, 'x5-360-dark-dialog')
    await p.keyboard.press('Escape')
    await p.locator(q('dialog-close')).tap()
    await p.locator(q('card-dialog')).waitFor({ state: 'detached' })
    await see(p, 'sum', [ids.l1], ['2.7', 'Estimates: 2.7 points, 0.2 done', true, 'img', true], 'X5: 360 px: the sum of the list follows')
    await dress(p)
    await p.locator(q('list-column') + '[data-id="' + ids.l1 + '"] ' + q('list-menu')).tap()
    await p.locator(q('list-menu-estimate-unit')).tap()
    await see(p, 'pop', [], { test: 'estimate-unit-pop', card: null, role: 'dialog', label: 'Estimate unit', inView: true }, 'X5: 360 px: the unit popover opens from the menu of a list, all of it inside the window')
    await shot(p, 'x5-360-dark-unit')
    // (the popover grows into place: its controls are measured once it is at rest)
    await p.waitForFunction(() => document.querySelector('[data-test="estimate-unit-pop"]').getAnimations({ subtree: true }).every((one) => one.playState !== 'running'))
    const fingers = await inPage(p, () => Array.from(document.querySelectorAll('[data-test="estimate-unit-pop"] button, [data-test="estimate-unit-pop"] input')).map((el) => [el.getAttribute('data-test'), Math.round(Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height))]))
    t.eq([fingers.filter((one) => one[1] < 40), fingers.filter((one) => one[0] === 'estimate-unit-pick').length], [[], 3], 'X5: 360 px: the field, "Save", "Close" and the three common units of the unit popover are targets of 40 px or more')
    await p.locator(q('estimate-unit-pick') + '[data-id="hours"]').tap()
    await see(p, 'sum', [ids.l1], ['2.7', 'Estimates: 2.7 hours, 0.2 done', true, 'img', true], 'X5: 360 px: a tap on "hours" changes the unit')
    // what the other modules show on a tile, on whole-card covers, in the dark and with the quick-edit button in view
    const five = [ids.a, ids.b, ids.c, ids.d, ids.e]
    await badged(p, five)
    await elsewhere(p, (tx, s, cards) => ['blue', 'red', 'yellow', 'green', 'purple'].forEach((color, i) => tx.update(cards[i], { cover: color + ' full', estimate: 3 })), five)
    await until(p, ([id, value]) => (window.__p.face(id).cover || [])[0] === value, [five[4], 'purple'])
    const tiles = []
    for (const id of five) tiles.push(await P(p, 'legible', id))
    t.eq([tiles.flatMap((tile) => tile.low), BADGES.filter((name) => !tiles.some((tile) => tile.has.includes(name))), tiles.every((tile) => tile.has.includes('card-menu'))], [[], [], true], 'X4: 360 px, dark: the flag of a template, the comment count, the date badges in each state, the repeat mark, the faces of the members and the quick-edit button can be read on whole-card covers (4.5 to 1 as text, 3 to 1 as icons)')
    await shot(p, 'x4-360-dark-dressed')
    await p.context().close()
  })

  // The band of a cover goes across the top of the card dialog and moves what is under it down. How high the dialog is
  // depends on what the other modules put in it, so the scene is made to measure: the dialog at its top, in a window
  // that ends just under the action "Cover". The band then moves that button out of the window, twice.
  await scenario('360 px: the band moves the opener of the picker', async () => {
    b.server.put('/m8-looks-phone-band.html', fx.text)
    const p = await open(await desk({ viewport: { width: 360, height: 740 }, colorScheme: 'dark', hasTouch: true }), '/m8-looks-phone-band.html')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.a)
    await p.locator(q('card-tile') + '[data-id="' + ids.a + '"] ' + q('card-title')).tap()
    await p.locator(q('card-dialog')).waitFor()
    const under = await inPage(p, () => {
      const el = document.querySelector('[data-test="dialog-act-cover"]')
      for (let at = el.parentElement; at; at = at.parentElement) at.scrollTop = 0
      return Math.ceil(el.getBoundingClientRect().bottom) + 12
    })
    await p.setViewportSize({ width: 360, height: under })
    /** [the opener is inside the window, how far its lower edge is from the window's, the picker is inside the window, the height of the band] */
    const place = () =>
      inPage(p, () => {
        const r = document.querySelector('[data-test="dialog-act-cover"]').getBoundingClientRect()
        const band = document.querySelector('[data-test="cover-band"]')
        const pop = window.__p.pop()
        return [r.top >= 0 && r.bottom <= window.innerHeight, Math.round(window.innerHeight - r.bottom), pop ? pop.inView : null, band ? Math.round(band.getBoundingClientRect().height) : 0]
      })
    await until(p, (h) => window.innerHeight === h, under)
    const scene = await place()
    t.eq([scene[0], scene[1] >= 11 && scene[1] <= 13, scene[2], scene[3]], [true, true, null, 0], 'the scene: the dialog is at its top and the action "Cover" ends 12 px above the lower edge of the window (' + scene[1] + '); the card has no cover')
    await p.locator(q('dialog-act-cover')).tap()
    await see(p, 'pop', [], { test: 'cover-picker', card: ids.a, role: 'dialog', label: 'Cover', inView: true }, 'a tap on "Cover" opens the picker, over the button, inside the window')
    await p.locator(q('cover-color') + '[data-color="purple"]').tap()
    await until(p, () => Math.round(document.querySelector('[data-test="cover-band"]').getBoundingClientRect().height) === 48 && window.__p.pop().inView, null, 3000)
    const band = await place()
    await p.locator(q('cover-size') + '[data-size="full"]').tap()
    await until(p, () => Math.round(document.querySelector('[data-test="cover-band"]').getBoundingClientRect().height) === 96 && window.__p.pop().inView, null, 3000)
    const whole = await place()
    t.eq([band[0], band[2], band[3], whole[0], whole[2], whole[3], await inPage(p, () => window.__log.slice())], [true, true, 48, true, true, 96, ['local:Set cover', 'local:Set cover']], 'X4: 360 px: a colour puts a band of 48 px across the top of the dialog and "Whole card" one of 96 px, which moves the button the picker hangs on down and out of the window: the button is brought back into the window each time, and the picker stays inside it')
    await p.context().close()
  })

  for (const [url, p] of pages) {
    t.eq(p.errors, [], url + ': no console errors and no uncaught page errors')
    t.eq(p.warnings, [], url + ': no console warnings')
    t.eq(p.dialogs, [], url + ': no browser dialog was shown')
  }
} finally {
  await b.close()
}

console.log('# m8-looks: ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
