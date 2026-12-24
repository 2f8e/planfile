// M8, the canvas at its sizes (docs/BOARD.md, look and feel): the whole board at 2560 x 1285, 1920 x 1080,
// 1280 x 800, 768 x 1024 and 360 x 740, in both themes. Nothing overflows the page, the top bar fits, lists keep
// their 272 px above the phone breakpoint, every text on the page reaches AA against what lies behind it, and every
// control shows a focus ring that nothing cuts off.
//
// The colours are read from the page (getComputedStyle), never from the token file: what is measured is what a
// person sees. A background that is a gradient counts with every one of its stops, the worst one decides.
//
// The board is shown with everything the canvas can draw: all label colours, the four states of a due date, a list
// over its limit, a collapsed list, a filter with a list that has no match and a card that is kept in view, an open
// composer, the new-list form, a toast, the banners. Two things no gesture of this page can do yet are done through
// the board context, which the test reaches by serving the built file with one line added to mountLists (the
// canvas's own entry point): setting the filter (the filter control is another module) and standing in for the
// hooks openCard, cardMenu and listMenu, so that the controls that depend on them are drawn.
//
// With M8_SHOTS=<folder> a screenshot of every state is written there; with M8_ONLY=<text> only the sizes whose
// name ("1280x800-dark") holds that text are run.
import fs from 'node:fs'
import path from 'node:path'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { COLORS } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-sizes')
const startedAt = Date.now()
const q = (name) => '[data-test="' + name + '"]'
const SHOTS = process.env.M8_SHOTS || ''
const ONLY = process.env.M8_ONLY || ''
const SIZES = [[2560, 1285], [1920, 1080], [1280, 800], [768, 1024], [360, 740]]
const THEMES = ['dark', 'light']
const PHONE = 600 // the breakpoint of src/css/board.css

// ---- the built file with the board context handed to the page ----
const ANCHOR = 'function mountLists(ctx) {'
const TAP = ANCHOR + '\n  window.__ctx = ctx\n  for (const name of ["openCard", "cardMenu", "listMenu"]) Object.defineProperty(ctx.hooks, name, { configurable: true, enumerable: true, get: () => (window.__hooks && window.__hooks[name]) || undefined, set() {} })'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-sizes: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, TAP)
const HOOKS = 'window.__hooks = { openCard() {}, cardMenu() {}, listMenu() {} };'

// ---- the fixture: one board that shows everything ----
function fixture() {
  let ms = Date.now() - 3600000
  let seed = 21
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8sz' }), now, rand })
  const day = (offset) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  const ids = store.tx('fixture', (tx) => {
    tx.update('ws', { name: 'Harbour office' })
    const board = tx.create('board', { name: 'Autumn release' })
    const names = ['Ready', 'Design', '', 'Blocked', 'Research', 'Frontend', 'Backend', '', 'Someday']
    const labels = COLORS.map((color, i) => tx.create('label', { name: names[i], color }))
    const list = (name, extra = {}) => tx.create('list', { board, name, ...extra })
    const card = (listId, title, extra = {}) => tx.create('card', { list: listId, title, ...extra })
    const backlog = list('Backlog')
    const doing = list('In progress', { wip: 2 })
    const review = list('Review', { collapsed: true })
    const done = list('Done', { doneRule: true })
    const parked = list('Parked ideas with a name that is far too long for a strip of this height to show in full', { collapsed: true })
    const later = list('Later this year, or whenever there is time for the things nobody asked for')
    const first = card(backlog, 'Write the release notes', { labels: labels.slice(0, 5), due: day(-3) })
    const checked = card(backlog, 'Check the upgrade path from the last three versions', { labels: labels.slice(5), due: day(0), desc: 'With **notes**.' })
    for (const [text, isDone] of [['from 1.0', true], ['from 1.1', true], ['from 1.2', false]]) tx.create('check', { card: checked, text, done: isDone })
    card(backlog, 'Translate the new screens', { due: day(9) + 'T09:30' })
    const allDone = card(backlog, 'Tag the build', { done: true, doneAt: new Date(ms).toISOString(), due: day(-1), labels: [labels[0]] })
    for (const text of ['tag', 'push']) tx.create('check', { card: allDone, text, done: true })
    card(backlog, '<img src=x onerror=alert(1)> "quoted" & \'single\'')
    card(backlog, 'Averyveryverylongwordwithoutanyspacesinitthatmustwrapinsidethecardandneverwidenthelistbeyonditswidth')
    card(backlog, 'Plain card')
    card(doing, 'Fix the flaky sync test', { labels: [labels[3]], due: day(1) })
    card(doing, 'Review the pull requests', { desc: 'see the tracker' })
    card(doing, 'Measure the cold start', { labels: [labels[4], labels[5]] })
    card(doing, 'Update the screenshots')
    card(review, 'Hidden while collapsed 1')
    card(review, 'Hidden while collapsed 2')
    card(review, 'Hidden while collapsed 3')
    card(done, 'Design the icon', { done: true, doneAt: new Date(ms).toISOString() })
    card(done, 'Choose a name', { done: true, doneAt: new Date(ms).toISOString(), labels: [labels[1]] })
    for (let i = 1; i <= 14; i++) card(later, 'Idea number ' + i, i % 4 === 0 ? { labels: [labels[i % 9]] } : {})
    return { board, backlog, doing, review, done, parked, later, first, hot: labels[3] }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
const fx = fixture()

// ---- what is measured in the page ----

/** Sizes and places: the page, the screen, the lists, the top bar. */
function measure() {
  const one = (name, scope) => (scope || document).querySelector('[data-test="' + name + '"]')
  const all = (name, scope) => Array.from((scope || document).querySelectorAll('[data-test="' + name + '"]'))
  const vw = window.innerWidth
  const vh = window.innerHeight
  const r = (el) => el.getBoundingClientRect()
  const uniq = (list) => Array.from(new Set(list)).sort((a, b) => a - b)
  const seen = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
  const cols = all('list-column')
  const open = cols.filter((el) => !el.hasAttribute('data-collapsed'))
  const shut = cols.filter((el) => el.hasAttribute('data-collapsed'))
  const top = document.querySelector('.pf-top')
  const screen = one('board-screen')
  const canvas = one('canvas')
  const parts = Array.from(top.querySelectorAll('button, input')).filter(seen).sort((a, b) => r(a).left - r(b).left)
  const outside = parts.filter((el) => r(el).left < -0.5 || r(el).right > vw + 0.5 || r(el).top < r(top).top - 0.5 || r(el).bottom > r(top).bottom + 0.5 || r(el).width < 24)
  let overlaps = 0
  for (let i = 1; i < parts.length; i++) if (r(parts[i]).left < r(parts[i - 1]).right - 0.5) overlaps++
  // a control whose words run out of it, over its neighbour (one that cuts them short with an ellipsis is fine)
  const spills = parts.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible')
  const hang = cols.concat(all('new-list-open'), all('composer'), all('new-list')).filter((el) => r(el).bottom > vh + 0.5 || r(el).top < r(canvas).top - 0.5)
  const wide = all('card-tile').filter((el) => el.scrollWidth > el.clientWidth + 1 || r(el).right > r(el.parentNode).right + 0.5)
  return {
    page: [document.documentElement.scrollWidth <= vw, document.documentElement.scrollHeight <= vh, document.body.scrollWidth <= vw, document.body.scrollHeight <= vh],
    screen: [Math.round(r(screen).width), Math.round(r(screen).height)],
    canvas: [r(canvas).left >= 0, r(canvas).right <= vw + 0.5, r(canvas).bottom <= vh + 0.5],
    hang: hang.map((el) => el.getAttribute('data-test') + ' ' + Math.round(r(el).bottom)),
    wide: wide.map((el) => el.textContent.slice(0, 30)),
    widths: uniq(open.map((el) => Math.round(r(el).width * 10) / 10)),
    strips: uniq(shut.map((el) => Math.round(r(el).width * 10) / 10)),
    stripHeights: shut.map((el) => Math.round(r(el).height)),
    stripNames: shut.map((el) => getComputedStyle(one('list-name', el)).writingMode),
    top: { parts: parts.length, outside: outside.map((el) => el.getAttribute('data-test')), spills: spills.map((el) => el.getAttribute('data-test')), overlaps, height: Math.round(r(top).height), width: Math.round(r(top).width) },
    firstLeft: cols.length ? Math.round(r(cols[0]).left) : null,
  }
}

/**
 * The contrast of every text that is rendered against what lies behind it. → { texts, pairs, bad }.
 * `bad` lists what is below AA: 4.5 to 1, or 3 to 1 for large text (24 px, or 18.66 px bold). Text on a disabled
 * control is left out, as the rule leaves it out.
 */
function contrast() {
  const parse = (text) => {
    const m = /rgba?\(([^)]+)\)/.exec(text || '')
    if (!m) return null
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
  }
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
  const lum = (c) => {
    const f = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
  }
  const ratio = (a, b) => {
    const x = lum(a)
    const y = lum(b)
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
  }
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  const dedupe = (list) => {
    const seen = new Map()
    for (const c of list) seen.set(hex(c), c)
    return Array.from(seen.values())
  }
  /** The colours that can lie behind the content of `el`, and how much its ancestors fade it. */
  function behind(el) {
    const chain = []
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.unshift(n)
    let found = [[255, 255, 255, 1]]
    let fade = 1
    for (const n of chain) {
      const cs = getComputedStyle(n)
      fade *= Number(cs.opacity)
      const colour = parse(cs.backgroundColor)
      if (colour && colour[3] > 0) found = dedupe(found.map((under) => over([colour[0], colour[1], colour[2], colour[3] * fade], under)))
      if (cs.backgroundImage && cs.backgroundImage !== 'none') {
        // layers are listed top first: paint them bottom up, every stop of a gradient as an alternative
        const layers = cs.backgroundImage.split(/,\s*(?=(?:linear|radial|conic|repeating)[a-z-]*\()/).reverse()
        for (const layer of layers) {
          const stops = (layer.match(/rgba?\([^)]+\)/g) || []).map(parse)
          if (!stops.length) continue
          const next = []
          for (const under of found) for (const stop of stops) next.push(over([stop[0], stop[1], stop[2], stop[3] * fade], under))
          found = dedupe(next)
        }
      }
    }
    return { found, fade }
  }
  const rendered = (el) => el.getClientRects().length > 0 && el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })
  const naming = (el) => {
    const named = el.closest('[data-test]')
    return (named ? named.getAttribute('data-test') : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')
  }
  const pairs = new Map()
  const bad = []
  let texts = 0
  function judge(el, colour, label, sample) {
    const { found, fade } = behind(el)
    if (fade === 0) return
    const cs = getComputedStyle(el)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    const need = large ? 3 : 4.5
    let worst = Infinity
    let worstBg = null
    for (const bg of found) {
      const fg = over([colour[0], colour[1], colour[2], colour[3] * fade], bg)
      const got = ratio(fg, bg)
      if (got < worst) {
        worst = got
        worstBg = [hex(fg), hex(bg)]
      }
    }
    texts++
    const key = worstBg.join(' on ') + (large ? ' large' : '')
    if (pairs.has(key)) return
    pairs.set(key, worst)
    if (worst < need) bad.push(label + ' "' + sample.trim().slice(0, 24) + '": ' + key + ' is ' + worst.toFixed(2) + ', needs ' + need)
  }
  const root = document.getElementById('planfile-app')
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue
    const el = node.parentElement
    if (!el || !rendered(el) || el.closest(':disabled') || el.closest('svg')) continue
    const cs = getComputedStyle(el)
    if (cs.clipPath !== 'none' && el.getBoundingClientRect().width <= 1) continue // kept for screen readers only
    if (el.closest('[aria-hidden="true"]') && !/[\p{L}\p{N}]/u.test(node.nodeValue)) continue // a separator: decoration, no letter or digit
    judge(el, parse(cs.color), naming(el), node.nodeValue)
  }
  for (const el of root.querySelectorAll('input, textarea')) {
    if (!rendered(el) || el.disabled || /^(checkbox|radio|range|file|color)$/.test(el.type)) continue
    if (el.value) judge(el, parse(getComputedStyle(el).color), naming(el) + ' (typed)', el.value)
    else if (el.placeholder) judge(el, parse(getComputedStyle(el, '::placeholder').color), naming(el) + ' (placeholder)', el.placeholder)
  }
  return { texts, pairs: pairs.size, bad }
}

/**
 * Give every kind of control the focus, as the keyboard would, and look at its ring: there is one (an outline of at
 * least 2 px, or for a text field an inset frame of 2 px), it stands out against what it is drawn on (3 to 1), and
 * no scrolling or clipping ancestor, nor the edge of the window, cuts it off. → { kinds, bad }
 */
function rings() {
  const parse = (text) => {
    const m = /rgba?\(([^)]+)\)/.exec(text || '')
    if (!m) return null
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
  }
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
  const lum = (c) => {
    const f = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
  }
  const ratio = (a, b) => {
    const x = lum(a)
    const y = lum(b)
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
  }
  function behind(el) {
    const chain = []
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.unshift(n)
    let found = [[255, 255, 255, 1]]
    for (const n of chain) {
      const cs = getComputedStyle(n)
      const colour = parse(cs.backgroundColor)
      if (colour && colour[3] > 0) found = found.map((under) => over(colour, under))
      if (cs.backgroundImage && cs.backgroundImage !== 'none') {
        const layers = cs.backgroundImage.split(/,\s*(?=(?:linear|radial|conic|repeating)[a-z-]*\()/).reverse()
        for (const layer of layers) {
          const stops = (layer.match(/rgba?\([^)]+\)/g) || []).map(parse)
          if (!stops.length) continue
          const next = []
          for (const under of found) for (const stop of stops) next.push(over(stop, under))
          found = next
        }
      }
    }
    return found
  }
  const root = document.getElementById('planfile-app')
  const was = document.activeElement
  const seen = new Set()
  const bad = []
  let kinds = 0
  // A ring is judged as it stands, not on its way there: colours that fade in are taken at their end.
  const still = document.createElement('style')
  still.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'
  document.head.append(still)
  for (const el of root.querySelectorAll('button, [tabindex="0"], input, textarea, select, a[href]')) {
    if (el.disabled || el.closest('[inert]') || !el.getClientRects().length || !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue
    const name = el.getAttribute('data-test') || el.className
    const home = el.closest('[data-collapsed]') ? ' (collapsed)' : ''
    if (seen.has(name + home)) continue
    seen.add(name + home)
    el.focus()
    if (document.activeElement !== el) {
      bad.push(name + home + ': does not take the focus')
      continue
    }
    kinds++
    const cs = getComputedStyle(el)
    /** The ring an element is drawn with: an outline of 2 px or more, or an inset frame of 2 px or more. */
    const ringOf = (style) => {
      if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) return { colour: parse(style.outlineColor), grow: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset), text: style.outlineColor + style.outlineWidth }
      const m = /(rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+([\d.]+)px\s+inset/.exec(style.boxShadow)
      return m && parseFloat(m[2]) >= 2 ? { colour: parse(m[1]), grow: 0, text: style.boxShadow } : null
    }
    let ring = ringOf(cs)
    let host = el
    // A text field may leave its ring to the box drawn around it: that box then shows it while the field has the
    // focus, and not otherwise.
    for (let a = el.parentElement, depth = 0; !ring && a && depth < 2 && /^(INPUT|TEXTAREA)$/.test(el.tagName); a = a.parentElement, depth++) {
      const lit = ringOf(getComputedStyle(a))
      if (!lit) continue
      el.blur()
      const idle = ringOf(getComputedStyle(a))
      el.focus()
      if (!idle || idle.text !== lit.text) {
        ring = lit
        host = a
      }
    }
    const colour = ring ? ring.colour : null
    const grow = ring ? ring.grow : 0
    if (!colour || colour[3] < 1) {
      bad.push(name + home + ': no focus ring (outline ' + cs.outlineStyle + ' ' + cs.outlineWidth + ', shadow ' + cs.boxShadow.slice(0, 60) + ')')
      continue
    }
    // what the ring is drawn on: outside the control its surroundings, inside the control the control itself
    const grounds = grow > 0 && host.parentElement ? behind(host.parentElement) : behind(host)
    const worst = Math.min(...grounds.map((bg) => ratio(colour, bg)))
    if (worst < 3) bad.push(name + home + ': the ring stands out ' + worst.toFixed(2) + ' to 1 only')
    const r = host.getBoundingClientRect()
    const box = { left: r.left - Math.max(grow, 0), top: r.top - Math.max(grow, 0), right: r.right + Math.max(grow, 0), bottom: r.bottom + Math.max(grow, 0) }
    if (box.left < -0.5 || box.top < -0.5 || box.right > window.innerWidth + 0.5 || box.bottom > window.innerHeight + 0.5) bad.push(name + home + ': the ring leaves the window')
    for (let a = host.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a)
      const always = s.contentVisibility !== 'visible' || /paint|strict|content/.test(s.contain)
      const clipX = always || s.overflowX !== 'visible'
      const clipY = always || s.overflowY !== 'visible'
      if (!clipX && !clipY) continue
      const ar = a.getBoundingClientRect()
      const edge = { left: ar.left + a.clientLeft, top: ar.top + a.clientTop, right: ar.left + a.clientLeft + a.clientWidth, bottom: ar.top + a.clientTop + a.clientHeight }
      const cut = []
      if (clipX && box.left < edge.left - 0.5) cut.push('left ' + (edge.left - box.left).toFixed(1))
      if (clipX && box.right > edge.right + 0.5) cut.push('right ' + (box.right - edge.right).toFixed(1))
      if (clipY && box.top < edge.top - 0.5) cut.push('top ' + (edge.top - box.top).toFixed(1))
      if (clipY && box.bottom > edge.bottom + 0.5) cut.push('bottom ' + (box.bottom - edge.bottom).toFixed(1))
      if (cut.length) bad.push(name + home + ': the ring is cut by ' + (a.getAttribute('data-test') || a.className) + ' (' + cut.join(', ') + ' px)')
    }
  }
  if (was && was !== document.body && was.isConnected) was.focus()
  else if (document.activeElement) document.activeElement.blur()
  still.remove()
  return { kinds, names: Array.from(seen), bad }
}

// ---- the pages ----
const pages = []
const b = await launch()

async function open(ctx, url, init) {
  const page = await openApp(ctx, url, { view: 'board', init })
  page.setDefaultTimeout(8000)
  page.warnings = []
  page.on('console', (m) => {
    if (m.type() === 'warning' && m.text().startsWith('Planfile:')) page.warnings.push(m.text())
  })
  page.dialogs = []
  page.on('dialog', (dialog) => {
    if (dialog.type() !== 'beforeunload') page.dialogs.push(dialog.type() + ': ' + dialog.message())
    dialog.accept().catch(() => {})
  })
  pages.push([url, page])
  return page
}

const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

async function shot(page, name) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}

async function look(width, height, theme) {
  const at = width + ' x ' + height + ' ' + theme
  const tag = width + 'x' + height + '-' + theme
  const phone = width <= PHONE
  const url = '/m8-sizes-' + tag + '.html'
  b.server.put(url, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 1000 }), url, HOOKS)
  const T = (name) => page.locator(q(name))
  const col = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 6 && document.querySelectorAll('[data-test="card-tile"]').length > 20)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  t.eq(await page.evaluate(() => document.getElementById('planfile-app').getAttribute('data-theme')), theme, at + ': the board follows the device into the ' + theme + ' theme')

  // ---- the board as it opens ----
  await shot(page, tag + '-board')
  const g = await page.evaluate(measure)
  t.eq([g.page, g.screen, g.canvas, g.hang, g.wide], [[true, true, true, true], [width, height], [true, true, true], [], []], at + ': the page does not scroll, the screen fills the window, the canvas and every list end inside it, no card is wider than its list')
  t.eq([g.top.outside, g.top.spills, g.top.overlaps, g.top.height, g.top.width], [[], [], 0, 48, width], at + ': the top bar fits: its ' + g.top.parts + ' controls lie inside it, side by side, none squeezed under 24 px and none with its words running out of it')
  if (phone) {
    t.eq([g.widths, g.strips, g.stripHeights.every((h) => h >= 40 && h <= 56), g.stripNames, g.firstLeft], [[width - 40], [width - 40], true, ['horizontal-tb', 'horizontal-tb'], 20], at + ': a list takes the screen but for a peek of the next, and a collapsed list is a short bar with its name written across (' + g.stripHeights.join(', ') + ' px high)')
  } else {
    t.eq([g.widths, g.strips, g.stripNames], [[272], [44], ['vertical-rl', 'vertical-rl']], at + ': lists are 272 px wide and a collapsed list is a strip of 44 px with its name written top to bottom')
    t.ok(g.stripHeights.every((h) => h >= 96 && h <= height - 48), at + ': a strip is as tall as its name asks for and never taller than the canvas', JSON.stringify(g.stripHeights))
  }
  if (phone) {
    // the collapsed list, which is two swipes away
    await page.evaluate((id) => document.querySelector('[data-test="list-column"][data-id="' + id + '"]').scrollIntoView({ inline: 'center' }), fx.ids.review)
    await until(page, (id) => Math.abs(document.querySelector('[data-test="list-column"][data-id="' + id + '"]').getBoundingClientRect().left - 20) < 1, fx.ids.review, 3000)
    await shot(page, tag + '-bar')
    await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
  }
  const c1 = await page.evaluate(contrast)
  t.eq(c1.bad, [], at + ': every text of the board reaches AA against its background (' + c1.texts + ' texts, ' + c1.pairs + ' colour pairs)')
  await page.keyboard.press('Tab') // from here on the page is driven by the keyboard: rings show
  const f1 = await page.evaluate(rings)
  t.eq(f1.bad, [], at + ': every kind of control shows its focus ring whole (' + f1.kinds + ' kinds)')
  const expected = ['board-name', 'app-menu', 'file-connect', 'list-name', 'list-name (collapsed)', 'list-collapse', 'list-menu', 'list-menu (collapsed)', 'card-tile', 'card-done', 'card-menu', 'composer-open', 'new-list-open']
  t.eq(expected.filter((name) => !f1.names.includes(name)), [], at + ': the controls of the top bar, the banner, the lists, the strips and the cards were all looked at')
  await page.evaluate(() => document.activeElement && document.activeElement.blur())

  // ---- a filter in force, a card kept in view, the composer, the new-list form, a toast ----
  await page.evaluate((label) => window.__ctx.state.set({ filter: { labels: [label] } }), fx.ids.hot)
  await until(page, () => document.querySelectorAll('[data-test="list-note"]:not([hidden])').length > 0)
  await col(fx.ids.backlog).locator(q('composer-open')).click()
  await page.keyboard.type('Typed while the filter hides it')
  await page.keyboard.press('Enter')
  await until(page, () => document.querySelectorAll('[data-test="card-kept"]').length === 1)
  await T('undo').click()
  await T('redo').click()
  await until(page, () => document.querySelectorAll('[data-test="toast"]').length > 0 && document.querySelectorAll('[data-test="card-kept"]').length === 1)
  await col(fx.ids.backlog).locator(q('composer-input')).click() // the composer stays open after a card
  await page.keyboard.type('A draft in the composer')
  await page.mouse.move(2, height - 2)
  await shot(page, tag + '-filter')
  if (!phone) {
    await T('new-list-open').click()
    await page.keyboard.type('A new list')
  }
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const counts = await page.evaluate(() => Array.from(document.querySelectorAll('[data-test="list-count"]')).map((el) => el.textContent))
  t.eq(counts, ['2 of 8', '1 of 4', '0 of 3', '0 of 2', '0 of 0', '1 of 14'], at + ': with a filter every list says how many of its cards are shown (the first list: one that matches and the one just typed)')
  const g2 = await page.evaluate(measure)
  t.eq([g2.page, g2.canvas, g2.hang, g2.top.outside.concat(g2.top.spills), g2.top.overlaps], [[true, true, true, true], [true, true, true], [], [], 0], at + ': with the composer' + (phone ? '' : ', the new-list form') + ' and a toast open, still nothing leaves the window')
  const c2 = await page.evaluate(contrast)
  t.eq(c2.bad, [], at + ': the count of a filtered list, "No matching cards", the kept card, the inputs with their placeholders and the toast reach AA too (' + c2.texts + ' texts, ' + c2.pairs + ' colour pairs)')
  await page.keyboard.press('Shift+Tab')
  const f2 = await page.evaluate(rings)
  t.eq(f2.bad, [], at + ': the composer, the new-list form and the toast show their focus rings whole (' + f2.kinds + ' kinds)')
  if (!phone) {
    await T('new-list-input').focus() // the picture shows the form as it is while it is typed into
    await shot(page, tag + '-newlist')
  }

  // ---- a card in flight, over a list and over a collapsed list ----
  if (!phone) {
    await page.evaluate(() => {
      window.__ctx.state.set({ filter: null })
      document.querySelector('[data-test="canvas"]').scrollLeft = 0
    })
    await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length > 20 && document.querySelector('[data-test="canvas"]').scrollLeft === 0)
    const from = await col(fx.ids.backlog).locator(q('card-tile')).nth(1).boundingBox()
    const over = await col(fx.ids.doing).locator(q('card-tile')).nth(2).boundingBox()
    const strip = await col(fx.ids.review).boundingBox()
    await page.mouse.move(from.x + 120, from.y + 20)
    await page.mouse.down()
    await page.mouse.move(from.x + 126, from.y + 26)
    await page.mouse.move(over.x + 130, over.y + 4, { steps: 4 })
    const flying = await page.evaluate(() => {
      const ghost = document.querySelector('[data-test="drag-ghost"]')
      return ghost ? [Math.round(ghost.offsetWidth), document.documentElement.scrollWidth <= window.innerWidth, document.documentElement.scrollHeight <= window.innerHeight] : null
    })
    t.eq(flying, [Math.round(from.width), true, true], at + ': the copy of a card in flight keeps the width of its tile and does not make the page scroll')
    await shot(page, tag + '-drag')
    await page.mouse.move(strip.x + strip.width / 2, strip.y + 60, { steps: 3 })
    t.eq(await page.evaluate(() => Array.from(document.querySelectorAll('[data-test="list-column"][data-drop]')).map((el) => el.getAttribute('data-id'))), [fx.ids.review], at + ': a collapsed list under a card in flight shows that it would take it')
    await shot(page, tag + '-drag-strip')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    t.eq(await page.evaluate(() => [document.querySelectorAll('[data-test="drag-ghost"]').length, document.querySelectorAll('[data-drop]').length]), [0, 0], at + ': Escape ends the drag and takes the mark off the strip')
  }
}

try {
  // Two sizes at a time: the pages do not share anything, and ten of them in a row would take too long.
  const jobs = []
  for (const [width, height] of SIZES) for (const theme of THEMES) if ((width + 'x' + height + '-' + theme).includes(ONLY)) jobs.push([width, height, theme])
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const [width, height, theme] = jobs[next++]
      try {
        await look(width, height, theme)
      } catch (err) {
        t.ok(false, width + ' x ' + height + ' ' + theme + ': ran to the end', String((err && err.stack) || err))
      }
    }
  }
  await Promise.all([worker(), worker()])
  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
  }
} finally {
  await b.close()
}

console.log('# m8-sizes took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
