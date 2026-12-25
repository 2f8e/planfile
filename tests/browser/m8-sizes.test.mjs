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
// Parts (docs/BOARD.md, "ctx.parts"): at three of the sizes (2560 x 1285 dark, 1280 x 800 light, 360 x 740 dark) the
// board is opened a second time with parts made up here in every zone of a tile and of a list. While those parts
// show nothing the two pages are the same picture, pixel for pixel, and the same elements: a zone with nothing in
// it leaves no trace. Then they show, and the board is measured again: nothing leaves its tile or its list, every
// text reaches AA, a cover runs from edge to edge, a face is a circle of 24 px, a flag a pill of 20 px.
//
// Swimlanes (docs/BOARD.md, "Swimlanes"): at the same three sizes the board is opened a third time and grouped by
// label, the way a person does it (the "Group" control of the top bar; on a phone the row of the "⋯" menu). The top
// bar still fits, the page still does not scroll (the board does, inside the canvas, both ways), every lane has its
// header across the lists and its row of cells in line under them, the list headers stay on top while the lanes
// scroll, the names of the lanes stay in view while the board is scrolled sideways, and every text and every focus
// ring of the lanes is measured as on the plain board.
//
// The headers of the lists (docs/BOARD.md, "The header of a list"): at the same three sizes a board of its own is
// opened whose lists carry what crowds a header: a sum of estimates (the real part of estimates.js), a card limit
// ("9/6"), and under a filter "1 of 6". The widths are read from the page: what a name needs as one line, what it
// has beside the tools and on the line under them. Plain and in lanes, and both again in forced colours.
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
const WITH_PARTS = ['2560x1285-dark', '1280x800-light', '360x740-dark']

// ---- the built file with the board context handed to the page ----
const ANCHOR = 'function mountLists(ctx) {'
const TAP = ANCHOR + '\n  window.__ctx = ctx\n  if (window.__parts) window.__parts(ctx)\n  for (const name of ["openCard", "cardMenu", "listMenu"]) Object.defineProperty(ctx.hooks, name, { configurable: true, enumerable: true, get: () => (window.__hooks && window.__hooks[name]) || undefined, set() {} })'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-sizes: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, TAP)
const HOOKS = 'window.__hooks = { openCard() {}, cardMenu() {}, listMenu() {} };'

// Runs in the page before its scripts: parts in every zone. They show nothing until window.__show is set, and their
// signature says which of the two it is, so that a paint asked for with ctx.schedule() draws the tiles again.
function madeUpParts() {
  window.__show = false
  window.__parts = (ctx) => {
    const s = ctx.store
    const el = (tag, cls, test, text, attrs) => {
      const node = document.createElement(tag)
      if (cls) node.className = cls
      node.setAttribute('data-test', test)
      if (text !== undefined) node.textContent = text
      for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key])
      return node
    }
    const title = (card) => s.value(card, 'title') || ''
    const num = (card) => s.value(card, 'num') || 0
    const sig = () => String(window.__show)
    const when = (paint) => (...args) => (window.__show ? paint(...args) : null)
    const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#2a6f97"/><circle cx="250" cy="40" r="22" fill="#ffd166"/><path d="M0 120 L90 50 L150 95 L210 60 L320 120 Z" fill="#1b4965"/></svg>')
    const face = (name, color) => el('span', 'pf-face', 'part-face', name.split(' ').map((word) => word[0]).join(''), color ? { title: name, 'data-color': color } : { title: name })
    const FACES = [['Ada Byron', 'red'], ['Cy Dent', 'blue'], ['Eve Fox', ''], ['Gus Hale', 'green'], ['Ida Jung', 'purple'], ['Kit Lowe', 'teal'], ['Mo Nash', 'yellow'], ['Oz Pine', 'orange'], ['Qi Rao', 'pink']]
    ctx.parts.tile.push(
      { key: 'band', order: 0, zone: 'cover', sig, paint: when((card) => (title(card).startsWith('Write') || /number (4|9)$/.test(title(card)) ? el('div', 'pf-cover', 'part-cover', undefined, { 'data-color': ['teal', 'pink', 'yellow'][num(card) % 3], role: 'img', 'aria-label': 'Cover colour' }) : null)) },
      { key: 'picture', order: 1, zone: 'cover', sig, paint: when((card) => (/number 2$|^Measure/.test(title(card)) ? el('img', 'pf-cover', 'part-cover', undefined, { src: PICTURE, alt: 'Hills under a sun' }) : null)) },
      { key: 'risk', order: 5, zone: 'flag', sig, paint: when((card) => (title(card).startsWith('Fix') ? el('span', 'pf-flag', 'part-flag', 'Blocked by 2', { 'data-tone': 'danger' }) : title(card).startsWith('Check') ? el('span', 'pf-flag', 'part-flag', 'At risk', { 'data-tone': 'warn' }) : null)) },
      { key: 'epic', order: 60, zone: 'flag', sig, paint: when((card) => (title(card).startsWith('Check') ? el('span', 'pf-flag', 'part-flag', 'On track', { 'data-tone': 'ok' }) : title(card) === 'Plain card' ? el('span', 'pf-flag part-flag-long', 'part-flag', 'Epic: a flag whose words are far too many for the width of one tile') : /number (1|6)$/.test(title(card)) ? el('span', 'pf-flag', 'part-flag', 'Epic: launch') : null)) },
      { key: 'points', order: 25, zone: 'badge', sig, paint: when((card) => (num(card) % 2 ? el('span', 'pf-badge', 'part-badge', (num(card) % 5) + 1 + ' pts') : null)) },
      { key: 'links', order: 50, zone: 'badge', sig, paint: when((card) => (num(card) % 3 === 0 ? el('span', 'pf-badge', 'part-badge', (num(card) % 4) + 1 + ' links') : null)) },
      { key: 'people', order: 0, zone: 'face', sig, paint: when((card) => (title(card).startsWith('Write') ? face(...FACES[0]) : title(card).startsWith('Fix') ? face(...FACES[2]) : num(card) % 4 === 0 ? face(...FACES[num(card) % 9]) : null)) },
      { key: 'more', order: 1, zone: 'face', sig, paint: when((card) => (title(card).startsWith('Write') || title(card) === 'Plain card' ? face(...FACES[1]) : null)) },
      { key: 'most', order: 2, zone: 'face', sig, paint: when((card) => (title(card).startsWith('Write') ? face(...FACES[3]) : null)) },
      ...FACES.slice(3).map((who, i) => ({ key: 'crowd' + i, order: 10 + i, zone: 'face', sig, paint: when((card) => (title(card).startsWith('Avery') ? face(...who) : null)) })),
    )
    ctx.parts.list.push(
      { key: 'points', order: 10, zone: 'head', sig: (list, shown) => sig() + shown.length, paint: when((list, shown) => el('span', 'pf-badge', 'part-head', shown.length * 3 + ' pts')) },
      { key: 'ticked', order: 10, zone: 'foot', sig: (list, shown) => sig() + shown.filter((card) => s.value(card, 'done') === true).length, paint: when((list, shown) => el('span', '', 'part-foot', shown.filter((card) => s.value(card, 'done') === true).length + ' of ' + shown.length + ' done')) },
    )
  }
}
const PARTS = '(' + madeUpParts.toString() + ')();'

/** With parts in every zone: where they are, and whether each keeps to its tile or its list. → what is wrong, and counts. */
function partsLook() {
  const r = (el) => el.getBoundingClientRect()
  const all = (sel, scope) => Array.from((scope || document).querySelectorAll(sel))
  const bad = []
  const say = (what, el) => bad.push(what + ': ' + (el.closest('[data-test="card-tile"], [data-test="list-column"]') || el).textContent.slice(0, 40))
  const inside = (a, b, slack = 0.5) => a.left >= b.left - slack && a.right <= b.right + slack && a.top >= b.top - slack && a.bottom <= b.bottom + slack
  const seen = (el) => el.getClientRects().length > 0 && el.checkVisibility({ contentVisibilityAuto: true })
  const tiles = all('[data-test="card-tile"]').filter(seen)
  let [covers, flags, faces] = [0, 0, 0]
  for (const tile of tiles) {
    const box = r(tile)
    const edge = parseFloat(getComputedStyle(tile).borderTopWidth) || 0
    if (tile.scrollWidth > tile.clientWidth + 1) say('a tile is wider than its box', tile)
    for (const cover of all('.pf-cover', tile)) {
      covers++
      const c = r(cover)
      const band = all('.pf-cover', tile)
      if (Math.abs(c.left - (box.left + edge)) > 0.5 || Math.abs(c.right - (box.right - edge)) > 0.5) say('a cover does not run from edge to edge', cover)
      if (cover === band[0] && Math.abs(c.top - (box.top + edge)) > 0.5) say('the first cover is not at the top of its tile', cover)
      if (Math.round(c.height) !== (cover.tagName === 'IMG' ? 96 : 32)) say('a cover is ' + c.height + ' px high', cover)
    }
    for (const flag of all('.pf-flag', tile)) {
      flags++
      const f = r(flag)
      if (Math.round(f.height) !== 20 || !inside(f, box)) say('a flag is not a pill of 20 px inside its tile', flag)
    }
    for (const face of all('.pf-face', tile)) {
      faces++
      const f = r(face)
      if (Math.round(f.width) !== 24 || Math.round(f.height) !== 24 || getComputedStyle(face).borderRadius !== '50%' || !inside(f, box)) say('a face is not a circle of 24 px inside its tile', face)
    }
    const row = tile.querySelector('[data-test="card-faces"]')
    if (row && Math.abs(r(row).right - r(row.parentNode).right) > 0.5) say('the faces do not end at the right of their row', row)
  }
  const long = document.querySelector('.part-flag-long')
  // (An ellipsis is drawn for the text of a block, not for the text of a flex box: the display is part of the proof.)
  const cut = long ? [long.scrollWidth > long.clientWidth, getComputedStyle(long).textOverflow, getComputedStyle(long).display, r(long).right <= r(long.closest('[data-test="card-tile"]')).right] : null
  const lists = all('[data-test="list-column"]').map((col) => {
    const strip = col.hasAttribute('data-collapsed')
    const head = col.querySelector('[data-test="list-head-parts"]')
    const foot = col.querySelector('[data-test="list-foot-parts"]')
    const [name, count] = [col.querySelector('[data-test="list-name"]'), col.querySelector('[data-test="list-count"]')]
    const h = r(head)
    if (head.hidden || !inside(h, r(col))) say('the header parts are not inside their list', head)
    if (head.scrollWidth > head.clientWidth + 1 || head.scrollHeight > head.clientHeight + 1 || all('*', head).some((node) => !inside(r(node), h, 1))) say('a short header part is cut off', head)
    const apart = (a, b) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5
    if (!apart(h, r(name)) || !apart(h, r(count))) say('the header parts lie over the name or the count', head)
    if (!strip && (foot.hidden || !inside(r(foot), r(col)) || foot.scrollWidth > foot.clientWidth + 1)) say('the foot parts are not inside their list, or cut off', foot)
    return [strip ? 'strip' : 'list', head.textContent, strip ? getComputedStyle(head).writingMode : foot.textContent, Math.round(r(col).width)]
  })
  return { bad, covers, flags, faces, cut, lists, tiles: tiles.length }
}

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

/** The board in swimlanes: where the headers of the lanes, the cells and the strips lie. → { bad, ... } */
function lanesLook() {
  const all = (name, scope) => Array.from((scope || document).querySelectorAll('[data-test="' + name + '"]'))
  const r = (el) => el.getBoundingClientRect()
  const seen = (el) => el.getClientRects().length > 0
  const canvas = document.querySelector('[data-test="canvas"]')
  const lanes = all('lane')
  const cols = all('list-column')
  const open = cols.filter((el) => !el.hasAttribute('data-collapsed'))
  const shut = cols.filter((el) => el.hasAttribute('data-collapsed'))
  const heads = open.map((col) => r(col.querySelector('.pf-list-head')))
  const bad = []
  let under = Math.max(...heads.map((box) => box.bottom))
  let cards = 0
  let last = 0
  lanes.forEach((lane, i) => {
    const id = lane.getAttribute('data-lane')
    const name = 'lane ' + (i + 1)
    const bar = r(lane)
    const cells = open.map((col) => col.querySelector('[data-test="lane-cell"][data-lane="' + id + '"]'))
    if (cells.some((cell) => !cell || !seen(cell))) return void bad.push(name + ': a list has no cell for it')
    const boxes = cells.map(r)
    if (boxes.some((box) => Math.abs(box.top - boxes[0].top) > 0.6 || Math.abs(box.bottom - boxes[0].bottom) > 0.6)) bad.push(name + ': its cells do not stand in line')
    if (boxes.some((box, k) => Math.abs(box.left - r(open[k]).left) > 0.6 || Math.abs(box.width - r(open[k]).width) > 0.6)) bad.push(name + ': a cell is not as wide as its list')
    if (bar.top < under - 0.6) bad.push(name + ': its header lies over the row above it')
    if (bar.bottom > boxes[0].top + 0.6) bad.push(name + ': its header lies over its cells')
    if (bar.left > r(cols[0]).left + 0.6 || bar.right < r(cols[cols.length - 1]).right - 0.6) bad.push(name + ': its header does not reach across the lists')
    if (bar.height < 32 || bar.height > 40) bad.push(name + ': its header is ' + bar.height + ' px high')
    for (const cell of cells) {
      const box = r(cell)
      for (const tile of all('card-tile', cell)) {
        cards++
        const tb = r(tile)
        if (tb.left < box.left - 0.6 || tb.right > box.right + 0.6 || tb.top < box.top - 0.6 || tb.bottom > box.bottom + 0.6) bad.push(name + ': a card leaves its cell')
      }
    }
    under = boxes[0].bottom
    last = boxes[0].bottom
  })
  const titles = lanes.map((lane) => r(lane.querySelector('.pf-lane-title')))
  return {
    bad,
    lanes: lanes.length,
    cells: all('lane-cell').filter(seen).length,
    cards,
    slim: lanes.filter((lane) => lane.hasAttribute('data-empty')).length,
    counts: all('lane-count').map((el) => el.textContent),
    titlesIn: titles.every((box) => box.left >= -0.5 && box.right <= window.innerWidth + 0.5 && box.width > 60),
    heads: heads.map((box) => Math.round(box.top)),
    high: Array.from(new Set(heads.map((box) => Math.round(box.height)))),
    firstBar: lanes.length ? Math.round(r(lanes[0]).top) : null,
    tall: canvas.hasAttribute('data-tall'),
    // a strip goes through all the lanes; on a phone its bar lies on top with the headers of the lists
    strips: shut.map((el) => [r(el).top <= heads[0].top + 0.6, r(el).bottom >= last - 0.6, Math.round(r(el.querySelector('.pf-list-head')).height)]),
    scroll: [canvas.scrollTop, canvas.scrollHeight - canvas.clientHeight, canvas.scrollLeft, canvas.scrollWidth - canvas.clientWidth],
  }
}

// ---- the headers of the lists: a board of its own ----
const NAMES = ['To do', 'In progress', 'Waiting for the customer', 'Later this year, or whenever there is time for the things nobody asked for, and then some more words', 'Done']

/** Five open lists and a collapsed one. All but "Done" carry estimates; the first card of every list has the label. */
function headsFixture() {
  let ms = Date.now() - 3600000
  let seed = 5
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8hd' }), now, rand })
  const ids = store.tx('fixture', (tx) => {
    const board = tx.create('board', { name: 'Heads' })
    const hot = tx.create('label', { name: 'Hot', color: 'red' })
    const list = (name, estimates, extra = {}) => {
      const id = tx.create('list', { board, name, ...extra })
      estimates.forEach((estimate, i) => tx.create('card', { list: id, title: 'Card ' + (i + 1), ...(estimate === null ? {} : { estimate }), ...(i === 0 ? { labels: [hot] } : {}) }))
      return id
    }
    const lists = [
      list(NAMES[0], [2, 3, 2, 3, 2, 3]),
      list(NAMES[1], [3.75, 4, 3.5, 4.5, 3, 4, 4, 4, 4], { wip: 6 }),
      list(NAMES[2], [5.75, 6, 6, 6, 6, 5]),
      list(NAMES[3], [5.75, 6, 6, 6, 6, 5]),
      list(NAMES[4], [null, null], { doneRule: true }),
    ]
    list('Parked', [1, 2], { collapsed: true })
    return { board, hot, lists }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
const hx = headsFixture()

/**
 * The headers of the open lists, as they are laid out now. For each: what the name needs as one line (its text,
 * measured as text whether it is cut or not, and the padding of its button), what it has beside the tools and what
 * a line of the header is, on which line it stands, whether it is cut. `bad` is everything that breaks the rule.
 */
function headsLook() {
  const r = (el) => el.getBoundingClientRect()
  const seen = (el) => !!el && el.getClientRects().length > 0
  const canvas = document.querySelector('[data-test="canvas"]')
  const bad = []
  const rows = []
  const open = Array.from(document.querySelectorAll('[data-test="list-column"]')).filter((col) => !col.hasAttribute('data-collapsed'))
  for (const col of open) {
    const q = (name) => col.querySelector('[data-test="' + name + '"]')
    const head = col.querySelector('.pf-list-head')
    const field = q('list-name-input')
    const name = field || q('list-name')
    const text = field ? field.value : name.textContent
    const say = (what) => bad.push('"' + text.slice(0, 24) + '": ' + what)
    const [hb, nb, cs] = [r(head), r(name), getComputedStyle(head)]
    // a line of the header: what its padding leaves (an edge that is drawn inside it takes nothing)
    const left = hb.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)
    const right = hb.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)
    const top = hb.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop)
    const gap = parseFloat(cs.columnGap)
    let needs = null
    if (!field) {
      const range = document.createRange()
      range.selectNodeContents(name)
      const ns = getComputedStyle(name)
      needs = range.getBoundingClientRect().width + parseFloat(ns.paddingLeft) + parseFloat(ns.paddingRight)
    }
    const tools = ['list-head-parts', 'list-count', 'list-collapse', 'list-menu'].map(q).filter(seen)
    const tb = tools.map(r)
    const line = Math.max(...tb.map((box) => box.height)) // the buttons: 32 px, 40 px for a finger
    const start = Math.min(...tb.map((box) => box.left))
    const has = start - gap - left
    // the tools: on the first line, in their order and apart, ending where the line ends
    if (tb.some((box) => box.top < top - 0.6 || box.bottom > top + line + 0.6)) say('a tool is not on the first line')
    if (tb.some((box, i) => i > 0 && box.left < tb[i - 1].right - 0.6)) say('two tools lie over each other')
    if (Math.abs(tb[tb.length - 1].right - right) > 0.6) say('the tools do not end at the right end of the line')
    const part = q('list-head-parts')
    if (seen(part) && part.scrollWidth > part.clientWidth + 1) say('a part is cut')
    // the name: beside the tools or on the line under them, from the left edge
    const under = nb.top >= top + line - 0.6
    const beside = nb.bottom <= top + line + 0.6 && nb.right <= start - gap + 0.6
    if (!under && !beside) say('the name lies over the tools')
    if (Math.abs(nb.left - left) > 0.6 || nb.right > right + 0.6 || nb.bottom > hb.bottom + 0.6) say('the name does not start at the left edge, or leaves the header')
    if (nb.height > line + 0.6) say('the name is more than one line')
    const cut = !field && name.scrollWidth > name.clientWidth
    if (needs !== null) {
      // (a name within a pixel of its room may stand on either line: the widths of letters are not whole pixels)
      if (Math.abs(needs - has) >= 1 && needs < has === under) say(under ? 'the name fits beside the tools (' + needs + ' of ' + has + ' px) and is not there' : 'the name does not fit beside the tools (' + needs + ' of ' + has + ' px) and is there')
      if (Math.abs(needs - (right - left)) >= 1 && cut !== needs > right - left) say(cut ? 'the name is cut though the line has room for it (' + needs + ' of ' + (right - left) + ' px)' : 'the name is longer than the line and not cut')
      if (cut && getComputedStyle(name).textOverflow !== 'ellipsis') say('the name is cut without an ellipsis')
      if (name.title !== text) say('the title of the name is not the whole name')
    }
    const next = col.querySelector('[data-test="list-cards"]')
    if (next && r(next).top < hb.bottom - 0.6) say('the header lies over the cards')
    const one = (n) => Math.round(n * 10) / 10
    rows.push({ name: text, needs: needs === null ? null : one(needs), has: one(has), line: one(right - left), lines: under ? 2 : 1, cut, head: one(hb.height), tools: one(tb[0].top - hb.top), field: !!field, box: [one(nb.left - left), one(right - nb.right)], count: q('list-count').textContent, sum: seen(part) ? part.textContent : null })
  }
  const lane = document.querySelector('[data-test="lane"]')
  let lanes = null
  if (lane) {
    const title = lane.querySelector('.pf-lane-title').getBoundingClientRect()
    const at = document.elementFromPoint(title.left + title.width / 2, title.top + title.height / 2)
    const heads = open.map((col) => r(col.querySelector('.pf-list-head')))
    lanes = { tall: canvas.hasAttribute('data-tall'), heads: Array.from(new Set(heads.map((box) => Math.round(box.height)))), clear: Math.round(r(lane).top - Math.max(...heads.map((box) => box.bottom))), onTop: !!at && !!at.closest('[data-test="lane"]') }
  }
  return { bad, rows, lanes, width: open.length ? Math.round(r(open[0]).width) : 0 }
}

/**
 * The tick of every card in view: whether its card is done, how much of the colour of its mark is there (0: the
 * mark is not drawn), whether its icon draws a ring of its own (a shadow, in a colour of the theme), and how wide
 * its edge is where that is a line in the colour of text all around (0: no such edge).
 */
function ticksLook() {
  const probe = document.createElement('span')
  probe.style.color = 'CanvasText'
  document.body.append(probe)
  const ink = getComputedStyle(probe).color
  probe.remove()
  const alpha = (color) => {
    const m = /^rgba?\(([^)]*)\)$/.exec(color)
    const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean).map(Number) : null
    return !parts ? null : parts.length > 3 ? parts[3] : 1
  }
  return Array.from(document.querySelectorAll('[data-test="card-done"]'))
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => {
      const cs = getComputedStyle(el)
      const edged = ['Top', 'Right', 'Bottom', 'Left'].every((side) => cs['border' + side + 'Style'] === 'solid' && cs['border' + side + 'Color'] === ink && cs['border' + side + 'Width'] === cs.borderTopWidth)
      return { id: el.closest('[data-test="card-tile"]').getAttribute('data-id'), done: el.getAttribute('aria-pressed') === 'true', mark: alpha(getComputedStyle(el.querySelector('svg')).color), ring: getComputedStyle(el.querySelector('svg')).boxShadow !== 'none', edge: edged ? parseFloat(cs.borderTopWidth) : 0, hover: el.matches(':hover') }
    })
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
  // (Where the picture is compared further down it is taken once, and that picture is the one that is written.)
  const plain = WITH_PARTS.includes(tag) ? await still(page) : null
  if (plain && SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, tag + '-board.png'), plain.picture)
  } else await shot(page, tag + '-board')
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
  // (At 480 px and under, Undo and Redo are the first two rows of the "⋯" menu: tests/browser/m8-shell.test.mjs.)
  for (const name of ['undo', 'redo']) {
    if (width <= 480) {
      await T('app-menu').click()
      await T('menu-' + name).click()
    } else await T(name).click()
  }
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
  if (plain) await lookParts(width, height, theme, plain)
  if (plain) await lookLanes(width, height, theme)
  if (plain) await lookHeads(width, height, theme)
  if (width === 1280) await lookTicks(width, height, theme)
}

const twoFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))

/** The board as it stands: its picture, the elements of the canvas as text, and its measures. */
async function still(page) {
  return { picture: await page.screenshot(), canvas: await page.evaluate(() => document.querySelector('[data-test="canvas"]').outerHTML), measures: JSON.stringify(await page.evaluate(measure)) }
}

/** The same board opened again with parts in every zone: first while they show nothing, then while they show. */
async function lookParts(width, height, theme, plain) {
  const at = width + ' x ' + height + ' ' + theme
  const tag = width + 'x' + height + '-' + theme
  const phone = width <= PHONE
  const url = '/m8-sizes-' + tag + '-parts.html'
  b.server.put(url, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 1000 }), url, HOOKS + PARTS)
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 6 && document.querySelectorAll('[data-test="card-tile"]').length > 20)
  await twoFrames(page)
  const mounted = await page.evaluate(() => [window.__ctx.parts.tile.length, window.__ctx.parts.list.length])
  const show = async (on) => {
    await page.evaluate((value) => {
      window.__show = value
      window.__ctx.schedule()
    }, on)
    await until(page, (value) => (document.querySelectorAll('[data-test="part-head"]').length === 6) === value && document.querySelectorAll('[data-test="part-face"]').length > 3 === value, on)
    await until(page, () => Array.from(document.querySelectorAll('img.pf-cover')).every((img) => img.complete && img.naturalWidth > 0))
    await twoFrames(page)
  }

  // ---- parts that show nothing leave no trace ----
  const quiet = await still(page)
  // (list parts: one more than before is the sum of estimates of the product, which is in both pictures alike)
  t.ok(mounted[0] >= 10 && mounted[1] === 4 && quiet.picture.equals(plain.picture), at + ': with ' + mounted[0] + ' tile parts and ' + mounted[1] + ' list parts mounted that show nothing, the board is the picture it is without any part, pixel for pixel', mounted + '; the two pictures have ' + plain.picture.length + ' and ' + quiet.picture.length + ' bytes')
  t.ok(quiet.canvas === plain.canvas && quiet.measures === plain.measures, at + ': and it is made of the same elements and has the same measures: no zone that is empty leaves a wrapper behind', quiet.measures === plain.measures ? 'the canvas differs from character ' + Array.from(quiet.canvas).findIndex((ch, i) => ch !== plain.canvas[i]) + ': ' + quiet.canvas.slice(Math.max(0, Array.from(quiet.canvas).findIndex((ch, i) => ch !== plain.canvas[i]) - 80)).slice(0, 240) : quiet.measures)

  // ---- parts in every zone ----
  await show(true)
  await shot(page, tag + '-parts')
  const g = await page.evaluate(measure)
  t.eq([g.page, g.screen, g.canvas, g.hang, g.wide], [[true, true, true, true], [width, height], [true, true, true], [], []], at + ': with parts in every zone the page does not scroll, every list ends inside the window and no card is wider than its list')
  t.eq([g.widths, g.strips], phone ? [[width - 40], [width - 40]] : [[272], [44]], at + ': and the lists and the strips keep their widths')
  const look = await page.evaluate(partsLook)
  t.eq(look.bad, [], at + ': every cover runs from edge to edge at the top of its tile (32 px, a picture 96 px), every flag is a pill of 20 px and every face a circle of 24 px inside its tile, the faces end at the right of their row; the parts of a list lie inside it, beside its name and its count and not over them (' + look.covers + ' covers, ' + look.flags + ' flags, ' + look.faces + ' faces on ' + look.tiles + ' tiles in view)')
  t.ok(look.covers >= 2 && look.flags >= 4 && look.faces >= 10, at + ': covers, flags and faces were all in view to be measured', JSON.stringify([look.covers, look.flags, look.faces]))
  t.eq(look.cut, [true, 'ellipsis', 'block', true], at + ': a flag with more words than a tile is wide is cut with an ellipsis and stays inside the tile')
  const mode = phone ? 'horizontal-tb' : 'vertical-rl'
  const [open_, strip] = phone ? [width - 40, width - 40] : [272, 44]
  t.eq(look.lists, [['list', '21 pts', '1 of 7 done', open_], ['list', '12 pts', '0 of 4 done', open_], ['strip', '9 pts', mode, strip], ['list', '6 pts', '2 of 2 done', open_], ['strip', '0 pts', mode, strip], ['list', '42 pts', '0 of 14 done', open_]], at + ': every list shows its header part and its foot part, a collapsed list its header part on the strip, written ' + (phone ? 'across like its name' : 'top to bottom like its name'))
  const c = await page.evaluate(contrast)
  t.eq(c.bad, [], at + ': every text of the parts reaches AA against its background: flags in their three tones and plain, faces in the label colours, badges, the parts of the lists (' + c.texts + ' texts, ' + c.pairs + ' colour pairs)')
  if (phone) {
    await page.evaluate((id) => document.querySelector('[data-test="list-column"][data-id="' + id + '"]').scrollIntoView({ inline: 'center' }), fx.ids.review)
    await until(page, (id) => Math.abs(document.querySelector('[data-test="list-column"][data-id="' + id + '"]').getBoundingClientRect().left - 20) < 1, fx.ids.review, 3000)
    await shot(page, tag + '-parts-bar')
    const bar = await page.evaluate(partsLook)
    t.eq(bar.bad, [], at + ': on the bar of a collapsed list the header part lies beside the name and the count, inside the bar')
    await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
    await until(page, () => document.querySelector('[data-test="canvas"]').scrollLeft === 0)
  }

  // ---- and taken back, they are gone without a trace ----
  // (The elements and the measures are compared, not the picture: a tile that the browser draws a second time may
  // differ from its first drawing by a shade in a pixel or two of a rounded corner.)
  await show(false)
  const again = await still(page)
  t.ok(again.canvas === plain.canvas && again.measures === plain.measures, at + ': when the parts show nothing again (their signature says so, no record changed) the board is made of the elements it had at first and has the same measures', JSON.stringify([again.canvas === plain.canvas, again.measures === plain.measures]))

  // ---- the keyboard ----
  await show(true)
  await page.keyboard.press('Tab')
  const f = await page.evaluate(rings)
  t.eq(f.bad, [], at + ': with parts on the tiles and the lists every kind of control still shows its focus ring whole (' + f.kinds + ' kinds)')
}

/** The same board opened once more and grouped by label: nine labels and "No label" are ten lanes. */
async function lookLanes(width, height, theme) {
  const at = width + ' x ' + height + ' ' + theme + ', in lanes'
  const tag = width + 'x' + height + '-' + theme
  const phone = width <= PHONE
  const url = '/m8-sizes-' + tag + '-lanes.html'
  b.server.put(url, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 1000 }), url, HOOKS)
  const T = (name) => page.locator(q(name))
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 6 && document.querySelectorAll('[data-test="card-tile"]').length > 20)
  await twoFrames(page)

  // ---- the choice: in the top bar, on a phone in the "⋯" menu ----
  const g0 = await page.evaluate(measure)
  const inBar = await page.evaluate(() => {
    const el = document.querySelector('[data-test="lanes-button"]')
    return [!!el && el.getClientRects().length > 0, el ? el.textContent : null, el ? el.getAttribute('aria-label') || el.textContent : null]
  })
  if (phone) {
    t.eq([inBar[0], g0.top.outside, g0.top.spills, g0.top.overlaps, g0.top.height, g0.top.width], [false, [], [], 0, 48, width], at + ': on a phone the "Group" control is not in the top bar, which fits as before: its ' + g0.top.parts + ' controls lie inside it, side by side')
    await T('app-menu').click()
    await until(page, () => document.querySelector('[data-test="app-menu-list"]').getAnimations().every((a) => a.playState === 'finished'))
    const row = await T('menu-lanes-label').boundingBox()
    t.ok(!!row && row.height >= 40 && row.x >= 0 && row.x + row.width <= width, at + ': the choice is a row of the "⋯" menu there, 40 px high for a finger, inside the window', JSON.stringify(row))
    await T('menu-lanes-label').click()
  } else {
    t.eq([inBar, g0.top.outside, g0.top.spills, g0.top.overlaps, g0.top.height, g0.top.width], [[true, 'Group', 'Group'], [], [], 0, 48, width], at + ': the "Group" control stands in the top bar, and the bar fits with it: its ' + g0.top.parts + ' controls lie inside it, side by side, none squeezed under 24 px and none with its words running out of it')
    await T('lanes-button').click()
    await T('lanes-by-label').click()
  }
  await until(page, () => document.querySelectorAll('[data-test="lane"]').length === 10)
  await twoFrames(page)
  await page.mouse.move(2, height - 2)
  await shot(page, tag + '-lanes')

  // ---- the board in its lanes ----
  const g = await page.evaluate(measure)
  t.eq([g.page, g.screen, g.canvas, g.wide], [[true, true, true, true], [width, height], [true, true, true], []], at + ': the page does not scroll (the board does, inside the canvas), the screen fills the window, the canvas ends inside it and no card is wider than its list')
  t.eq([g.top.outside, g.top.spills, g.top.overlaps, g.top.height, g.top.width], [[], [], 0, 48, width], at + ': the top bar fits with the grouping named on its control ("' + (await T('lanes-button').textContent()) + '"): its ' + g.top.parts + ' controls lie inside it, side by side')
  t.eq([g.widths, g.strips], phone ? [[width - 40], [width - 40]] : [[272], [44]], at + ': the lists and the collapsed lists keep their widths')
  const l = await page.evaluate(lanesLook)
  t.eq(l.bad, [], at + ': every lane has its header across the lists, above its row of cells and clear of the row before; the cells of a row stand in line, each as wide as its list; no card leaves its cell (' + l.lanes + ' lanes, ' + l.cells + ' cells, ' + l.cards + ' cards)')
  t.eq([l.lanes, l.cells, l.cards, l.counts], [10, 40, 27, ['2', '1', '0', '2', '2', '1', '0', '0', '1', '21']], at + ': ten lanes, a cell for each in every open list, every card of the open lists in one of them, and every header with the number of its cards (those of the collapsed lists among them)')
  t.eq([l.slim, l.titlesIn], [3, true], at + ': the three lanes without a card are slim, and the name of every lane lies inside the window')
  t.eq(l.strips.map((strip) => strip.slice(0, 2)), [[true, true], [true, true]], at + ': a collapsed list stays a strip through all the lanes' + (phone ? ' (on a phone: its column, with its bar on top)' : ''))
  // (a list of this board has a name that takes the line under its tools: the headers are a row of two lines)
  t.eq([l.high, l.tall], [[width < 1000 ? 88 : 76], true], at + ': the headers of the lists are one row, as high as the one with a name on its second line')
  if (phone) t.ok(l.strips.every((strip) => strip[2] === l.high[0]), at + ': the bar of a collapsed list is as high as the headers of the lists', JSON.stringify([l.strips, l.high]))
  t.ok(l.scroll[1] > 100, at + ': the board is taller than the window: it scrolls up and down inside the canvas', JSON.stringify(l.scroll))

  // ---- scrolled: the list headers stay, the names of the lanes stay ----
  const moved = await page.evaluate(async (look) => {
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const canvas = document.querySelector('[data-test="canvas"]')
    const measureNow = new Function('return (' + look + ')()')
    canvas.scrollTop = 120
    await frames()
    const down = measureNow()
    canvas.scrollTop = 0
    await frames()
    // sideways: as far as the board goes; on a phone to the second list (the canvas comes to rest on a list there)
    if (window.innerWidth <= 600) document.querySelectorAll('[data-test="list-column"]')[1].scrollIntoView({ inline: 'center', block: 'nearest' })
    else canvas.scrollLeft = canvas.scrollWidth
    await frames()
    const side = measureNow()
    canvas.scrollLeft = 0
    await frames()
    return { down, side }
  }, lanesLook.toString())
  t.eq([moved.down.scroll[0], moved.down.heads, moved.down.firstBar], [120, l.heads, l.firstBar - 120], at + ': scrolled down by 120 px, the headers of the lists stay where they are and the lanes move up under them')
  if (l.scroll[3] > 0) t.ok(moved.side.scroll[2] > 0 && moved.side.titlesIn && moved.side.bad.length === 0, at + ': scrolled sideways (by ' + moved.side.scroll[2] + ' px), all the lanes move as one and the name of every lane stays in view', JSON.stringify([moved.side.scroll, moved.side.titlesIn, moved.side.bad]))
  else t.eq(moved.side.scroll[2], 0, at + ': the board is no wider than the window: it does not scroll sideways')

  if (phone) {
    // every list, a collapsed one too, and "Add another list" is a place the canvas comes to rest on
    const stops = await page.evaluate(async () => {
      const canvas = document.querySelector('[data-test="canvas"]')
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const rest = async () => {
        for (let same = 0, last = -1; same < 4; last = canvas.scrollLeft, await frame()) same = canvas.scrollLeft === last ? same + 1 : 0
      }
      const found = []
      for (const el of document.querySelectorAll('[data-test="list-column"], .pf-newlist')) {
        el.scrollIntoView({ inline: 'center', block: 'nearest' })
        await rest()
        found.push(Math.round(el.getBoundingClientRect().left))
      }
      canvas.scrollLeft = 0
      await rest()
      return found
    })
    t.eq(stops, [20, 20, 20, 20, 20, 20, 20], at + ': scrolled sideways, the canvas comes to rest on every list (a collapsed one too) and on "Add another list", each 20 px from the edge')
  }

  // ---- colours and rings ----
  const c = await page.evaluate(contrast)
  t.eq(c.bad, [], at + ': the names and the counts of the lanes and every other text of the board in lanes reach AA against their background (' + c.texts + ' texts, ' + c.pairs + ' colour pairs)')
  await page.keyboard.press('Tab')
  const f = await page.evaluate(rings)
  t.eq(f.bad, [], at + ': every kind of control shows its focus ring whole in lanes too (' + f.kinds + ' kinds)')
  t.eq(['lane-fold', 'list-name', 'list-name (collapsed)', 'card-tile', 'card-done', 'composer-open'].concat(phone ? [] : ['lanes-button']).filter((name) => !f.names.includes(name)), [], at + ': the button of a lane, the lists, the strips, the cards and "Add a card" in a cell were all looked at' + (phone ? '' : ', and the "Group" control'))
  await page.evaluate(() => document.activeElement && document.activeElement.blur())

  // ---- a folded lane, and "Add a card" in a lane ----
  await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollTop = 0))
  await T('lane-fold').first().click()
  await until(page, () => document.querySelectorAll('[data-test="lane"][data-folded]').length === 1)
  await twoFrames(page)
  const folded = await page.evaluate(lanesLook)
  t.ok(folded.cells === 36 && folded.firstBar === l.firstBar && folded.scroll[1] < l.scroll[1], at + ': a folded lane is its header and nothing else: its cells are gone and the lanes under it move up', JSON.stringify([folded.cells, folded.firstBar, folded.scroll, l.scroll]))
  await shot(page, tag + '-lanes-folded')
  await T('lane-fold').first().click()
  await until(page, () => document.querySelectorAll('[data-test="lane"][data-folded]').length === 0)
  await page.locator(q('lane-cell')).first().locator(q('composer-open')).click()
  await page.keyboard.type('Typed in a lane')
  await twoFrames(page)
  const typing = await page.evaluate(() => {
    const form = document.querySelector('[data-test="lane-cell"] [data-test="composer"]')
    const cell = form.closest('[data-test="lane-cell"]')
    const [a, b] = [form.getBoundingClientRect(), cell.getBoundingClientRect()]
    return [a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.bottom <= b.bottom + 0.5, document.documentElement.scrollWidth <= window.innerWidth, document.documentElement.scrollHeight <= window.innerHeight]
  })
  t.eq(typing, [true, true, true], at + ': "Add a card" opens inside the cell of its lane, and the page still does not scroll')
  const c2 = await page.evaluate(contrast)
  const f2 = await page.evaluate(rings)
  t.eq([c2.bad, f2.bad], [[], []], at + ': the composer in a cell reaches AA and shows its focus ring whole')
  await shot(page, tag + '-lanes-composer')
  await page.keyboard.press('Escape')
}

/** The headers of the lists: the name keeps its room first, the tools stay on the first line. Plain, under a filter, in lanes; in forced colours too. */
/**
 * Forced colours (the contrast themes of Windows; the emulation m8-a11y uses): the system paints every colour
 * itself, the see-through one of a check mark too, so every card looked ticked. The tick of a card that is not done
 * reads as empty there (a circle in the colour of text and nothing in it), under the pointer as well, and as
 * marked only when the card is done. What is drawn is asked of the picture: that of a tick with no mark is the
 * picture of the same tick with the lines of its icon taken out of sight.
 */
async function lookTicks(width, height, theme) {
  const at = width + ' x ' + height + ' ' + theme + ' with forced colours'
  const tag = width + 'x' + height + '-' + theme
  const url = '/m8-sizes-' + tag + '-ticks.html'
  b.server.put(url, hx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, forcedColors: 'active' }), url, HOOKS)
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 6 && document.querySelectorAll('[data-test="card-tile"]').length >= 29)
  await twoFrames(page)
  const tick = page.locator(q('list-column') + '[data-id="' + hx.ids.lists[0] + '"] ' + q('card-done')).first()
  const id = await tick.evaluate((el) => el.closest('[data-test="card-tile"]').getAttribute('data-id'))
  const mine = async () => (await page.evaluate(ticksLook)).find((one) => one.id === id)
  const lab = await page.context().newPage() // an empty page of the same browser: it reads the pictures
  /**
   * The picture of that tick as it is, and with the lines of its icon out of sight (the circle alone): the two are
   * compared dot by dot. A dot counts when it differs by more than a shade: the engine draws the dots of a curved
   * edge a shade differently from one frame to the next (1 of 255), and a mark is whole dots. Taken when no colour
   * of the page is on its way any more.
   */
  const pictures = async () => {
    await until(page, () => document.getAnimations().length === 0)
    await twoFrames(page)
    const r = await tick.boundingBox()
    const clip = { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }
    const take = async () => (await page.screenshot({ clip })).toString('base64')
    const whole = await take()
    await tick.evaluate((el) => Array.from(el.querySelector('svg').children, (line) => (line.style.visibility = 'hidden')))
    const bare = await take()
    await tick.evaluate((el) => Array.from(el.querySelector('svg').children, (line) => line.removeAttribute('style')))
    const dots = await lab.evaluate(async (pair) => {
      const [a, b] = await Promise.all(
        pair.map(async (png) => {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0))], { type: 'image/png' }))
          const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
          pen.drawImage(bitmap, 0, 0)
          return pen.getImageData(0, 0, bitmap.width, bitmap.height).data
        }),
      )
      if (a.length !== b.length || !a.length) return -1
      let n = 0
      for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) > 40)) n++
      return n
    }, [whole, bare])
    return dots === 0 ? 'the circle alone' : dots >= 8 ? 'a mark' : 'unclear: ' + dots + ' dots differ'
  }
  const all = await page.evaluate(ticksLook)
  t.eq([await page.evaluate(() => matchMedia('(forced-colors: active)').matches), all.length, all.filter((one) => one.done).length, all.filter((one) => one.mark !== 0).length, all.filter((one) => one.ring).length, all.filter((one) => one.edge !== 1).length], [true, 29, 0, 0, 0, 0], at + ': the check mark is drawn in the tick of none of the 29 cards that are not done (its colour is still see-through); every tick is one circle, an edge of 1 px in the colour of text all around, with no ring in a colour of the theme inside it')
  t.eq(await pictures(), 'the circle alone', at + ': the picture of the tick of a card that is not done is the picture of its circle alone')
  const c = await tick.boundingBox()
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await until(page, (cardId) => document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"] [data-test="card-done"]').matches(':hover'), id)
  t.eq([(await mine()).hover, (await mine()).mark, (await mine()).ring, await pictures()], [true, 0, false, 'the circle alone'], at + ': with the pointer over it the tick of a card that is not done still shows no mark and no ring')
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
  await until(page, (cardId) => document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"] [data-test="card-done"]').getAttribute('aria-pressed') === 'true', id)
  const done = await mine()
  t.eq([done.done, done.mark > 0, done.edge, await pictures(), (await page.evaluate(ticksLook)).filter((one) => one.mark !== 0).map((one) => one.id)], [true, true, 3, 'a mark', [id]], at + ': a real press marks the card done: its tick, and no other, shows the mark, inside an edge of 3 px')
  await shot(page, tag + '-ticks-forced')
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
  await until(page, (cardId) => document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"] [data-test="card-done"]').getAttribute('aria-pressed') === 'false', id)
  const again = await mine()
  t.eq([again.done, again.mark, again.edge, await pictures()], [false, 0, 1, 'the circle alone'], at + ': a second press: the card is not done and its tick is empty again')
  await lab.close()
}

async function lookHeads(width, height, theme) {
  const at = width + ' x ' + height + ' ' + theme + ', list headers'
  const tag = width + 'x' + height + '-' + theme
  const phone = width <= PHONE
  const [one, two] = width < 1000 ? [48, 88] : [44, 76] // a header of one line and of two; a finger has lines of 40 px
  const url = '/m8-sizes-' + tag + '-heads.html'
  b.server.put(url, hx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 1000 }), url, HOOKS)
  const T = (name) => page.locator(q(name))
  const col = (i) => page.locator(q('list-column') + '[data-id="' + hx.ids.lists[i] + '"]')
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 6 && document.querySelectorAll('[data-test="list-estimate"]').length === 5)
  await twoFrames(page)
  const by = (h) => Object.fromEntries(h.rows.map((row) => [NAMES.indexOf(row.name), row]))
  const RULE = 'in every open list the tools (the sum of the estimates, the count, the two buttons) stand on the first line, apart, ending at its right end; a name that fits beside them stands there, one that does not has the line under them from the left edge; only a name longer than that line is cut, with an ellipsis; every name is its own title; no header lies over its cards'
  const heights = (h) => h.rows.every((row) => row.head === (row.lines === 2 ? two : one)) && new Set(h.rows.map((row) => row.tools)).size === 1
  const group = async (to) => {
    if (phone) {
      await T('app-menu').click()
      await until(page, () => document.querySelector('[data-test="app-menu-list"]').getAnimations().every((a) => a.playState === 'finished'))
      await T('menu-lanes-' + to).click()
    } else {
      await T('lanes-button').click()
      await T('lanes-by-' + to).click()
    }
    await until(page, (n) => document.querySelectorAll('[data-test="lane"]').length === n, to === 'none' ? 0 : 2)
    await twoFrames(page)
  }
  // (a picture of a phone shows one list: the one with the name of 24 characters)
  const show = async (name) => {
    if (!SHOTS) return
    if (phone) {
      await col(2).evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }))
      await until(page, (id) => Math.abs(document.querySelector('[data-test="list-column"][data-id="' + id + '"]').getBoundingClientRect().left - 20) < 1, hx.ids.lists[2])
    }
    await shot(page, name)
  }

  // ---- as the board opens: a sum and a count beside every name, "9/6" in the list with a limit ----
  const h = await page.evaluate(headsLook)
  const r = by(h)
  t.eq([h.bad, h.rows.length, h.width], [[], 5, phone ? width - 40 : 272], at + ': ' + RULE + ' (lists of ' + h.width + ' px, a line of ' + h.rows[0].line + ' px)')
  t.eq([r[0].lines, r[0].cut, r[4].lines, r[4].cut, [r[0].sum, r[0].count], [r[1].sum, r[1].count]], [1, false, 1, false, ['15', '6'], ['34.75', '9/6']], at + ': "To do" stands beside "15" and "6", "Done" beside its count: one line')
  if (!phone) t.eq([r[1].lines, r[1].cut, r[1].needs > r[1].has], [2, false, true], at + ': "In progress" does not fit beside "34.75" and "9/6" in a list of 272 px (it needs ' + r[1].needs + ' px and has ' + r[1].has + '): it stands whole on the line under them')
  else t.eq([r[1].cut, r[1].needs <= r[1].line], [false, true], at + ': "In progress" is whole beside "34.75" and "9/6" or under them (it needs ' + r[1].needs + ' px and has ' + r[1].has + ' beside them)')
  t.eq([r[2].lines, r[2].cut, r[2].name.length, r[2].needs <= r[2].line], [2, false, 24, true], at + ': a name of 24 characters ("' + r[2].name + '", ' + r[2].needs + ' px) is whole on the line under "34.75", "6" and the two buttons (' + r[2].line + ' px; beside them it had ' + r[2].has + ')')
  t.eq([r[3].lines, r[3].cut, r[3].box[1] < 0.6, r[3].name.length], [2, true, true, NAMES[3].length], at + ': a name of ' + NAMES[3].length + ' characters has the whole second line and is cut at its end; it is not broken into a third')
  t.ok(heights(h), at + ': a header of one line is ' + one + ' px high and one of two lines ' + two + ' px, and the tools stand at the same height in all of them', JSON.stringify(h.rows.map((row) => [row.lines, row.head, row.tools])))
  await show(tag + '-heads')

  // ---- under a filter: "1 of 6" beside the sum of the cards in view ----
  await page.evaluate((label) => window.__ctx.state.set({ filter: { labels: [label] } }), hx.ids.hot)
  await until(page, () => Array.from(document.querySelectorAll('[data-test="list-count"]')).every((el) => el.textContent.includes(' of ')))
  await twoFrames(page)
  const f = await page.evaluate(headsLook)
  const fr = by(f)
  t.eq(f.bad, [], at + ', under a filter: ' + RULE)
  t.eq([[fr[2].sum, fr[2].count], fr[2].lines, fr[2].cut, fr[2].needs <= fr[2].line, fr[2].has < r[2].has], [['5.75', '1 of 6'], 2, false, true, true], at + ', under a filter: the name of 24 characters is whole beside a sum ("5.75"), "1 of 6" and the two buttons: it needs ' + fr[2].needs + ' px, has ' + fr[2].has + ' beside them and ' + fr[2].line + ' on the line under them')
  if (!phone) t.eq([[fr[1].sum, fr[1].count], fr[1].lines, fr[1].cut], [['3.75', '1 of 9'], 2, false], at + ', under a filter: "In progress" (' + fr[1].needs + ' px, with ' + fr[1].has + ' beside "3.75" and "1 of 9") is whole on the line under them')
  t.ok(heights(f) && fr[0].lines === 1 && fr[4].lines === 1, at + ', under a filter: the headers are ' + one + ' or ' + two + ' px high as before, "To do" and "Done" still of one line', JSON.stringify(f.rows.map((row) => [row.lines, row.head, row.tools, row.needs, row.has])))
  await show(tag + '-heads-filter')

  // ---- the nearest miss: "In progress" beside a sum of one figure and "1 of 6" (it was cut to "In prog…" there) ----
  const rename = async (to) => {
    await col(0).locator(q('list-name')).click()
    await until(page, () => document.activeElement && document.activeElement.getAttribute('data-test') === 'list-name-input')
    await page.keyboard.type(to)
    await page.keyboard.press('Enter')
    await until(page, ([id, want]) => document.querySelector('[data-test="list-column"][data-id="' + id + '"] [data-test="list-name"]').textContent === want && !document.querySelector('[data-test="list-name-input"]'), [hx.ids.lists[0], to])
    await twoFrames(page)
    return page.evaluate(headsLook)
  }
  const nh = await rename(NAMES[1])
  const near = nh.rows[0]
  if (!phone) t.eq([nh.bad, near.name, [near.sum, near.count], near.lines, near.cut, near.needs > near.has && near.needs - near.has < 24], [[], NAMES[1], ['2', '1 of 6'], 2, false, true], at + ', under a filter: "In progress" beside "2" and "1 of 6" misses its room by a little (it needs ' + near.needs + ' px and has ' + near.has + '): it is whole on the line under them, not cut to "In prog…"')
  else t.eq([nh.bad, near.name, [near.sum, near.count], near.cut, near.lines === (near.needs > near.has ? 2 : 1)], [[], NAMES[1], ['2', '1 of 6'], false, true], at + ', under a filter: "In progress" beside "2" and "1 of 6" is whole (it needs ' + near.needs + ' px and has ' + near.has + ' beside them)')
  const back = await rename(NAMES[0])
  t.eq(back.rows.map((row) => [row.name, row.lines, row.cut, row.head]), f.rows.map((row) => [row.name, row.lines, row.cut, row.head]), at + ', under a filter: named "To do" again, every header is as it was')

  // ---- renaming: the field takes the place the name had ----
  for (const [i, lines] of [[2, 2], [0, 1]]) {
    await col(i).locator(q('list-name')).click()
    await until(page, () => document.activeElement && document.activeElement.getAttribute('data-test') === 'list-name-input')
    await twoFrames(page)
    const e = by(await page.evaluate(headsLook))[i]
    if (lines === 2) {
      t.eq([e.field, e.lines, e.head, e.box[0] < 0.6 && e.box[1] < 0.6], [true, 2, two, true], at + ': a name on the line under the tools is renamed there: the field has that whole line and the header keeps its height')
      await show(tag + '-heads-rename')
    } else t.eq([e.field, e.lines, e.head, e.box[0] < 0.6, e.box[1] > 100], [true, 1, one, true, true], at + ': a name beside the tools is renamed there: the header keeps its one line')
    await page.keyboard.press('Escape')
    await until(page, () => !document.querySelector('[data-test="list-name-input"]'))
  }
  t.eq((await page.evaluate(headsLook)).rows.map((row) => [row.lines, row.head]), f.rows.map((row) => [row.lines, row.head]), at + ': after Escape every header is as it was')

  // ---- in lanes: the headers are one row, as high as the highest; the first lane starts under it ----
  await group('label')
  const l = await page.evaluate(headsLook)
  t.eq(l.bad, [], at + ', in lanes under a filter: ' + RULE)
  t.eq([l.lanes.tall, l.lanes.heads, l.lanes.clear >= 8, l.lanes.onTop, l.rows.map((row) => row.lines), new Set(l.rows.map((row) => row.tools)).size], [true, [two], true, true, f.rows.map((row) => row.lines), 1], at + ', in lanes: every header is as high as one of two lines (' + two + ' px), with its tools on the first line; the header of the first lane lies ' + l.lanes.clear + ' px under them, and no header covers it')
  t.eq([by(l)[2].cut, by(l)[2].lines, by(l)[2].count], [false, 2, '1 of 6'], at + ', in lanes: the name of 24 characters is whole there too, beside "5.75" and "1 of 6"')
  await show(tag + '-heads-lanes')

  // ---- forced colours: every edge is a line, and the lines take no room from the names ----
  await page.emulateMedia({ forcedColors: 'active' })
  await until(page, () => matchMedia('(forced-colors: active)').matches)
  await twoFrames(page)
  const fl = await page.evaluate(headsLook)
  const edges = () => {
    const edged = (el) => {
      const cs = getComputedStyle(el)
      return ['Top', 'Right', 'Bottom', 'Left'].every((side) => cs['border' + side + 'Style'] !== 'none' && parseFloat(cs['border' + side + 'Width']) >= 1) || (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1)
    }
    const lanes = document.querySelector('[data-test="canvas"]').hasAttribute('data-lanes')
    const open = Array.from(document.querySelectorAll('[data-test="list-column"]:not([data-collapsed])'))
    return [open.every((el) => edged(lanes ? el.querySelector('.pf-list-head') : el)), Array.from(document.querySelectorAll('[data-test="list-foot-parts"]')).filter((el) => el.getClientRects().length).every((el) => !lanes || edged(el.parentNode))]
  }
  t.eq([fl.bad, fl.lanes.tall, fl.lanes.heads, fl.lanes.clear >= 8, fl.lanes.onTop, fl.rows.map((row) => [row.lines, row.cut, row.line])], [[], true, [two], true, true, l.rows.map((row) => [row.lines, row.cut, row.line])], at + ', in lanes in forced colours: the same headers, each name with the same room on the same line: ' + RULE)
  t.eq(await page.evaluate(edges), [true, true], at + ', in lanes in forced colours: every header has an edge, and so has the bar under the last lane')
  await show(tag + '-heads-lanes-forced')
  await group('none')
  const fp = await page.evaluate(headsLook)
  t.eq([fp.bad, fp.lanes, fp.rows.map((row) => [row.lines, row.cut, row.head])], [[], null, f.rows.map((row) => [row.lines, row.cut, row.head])], at + ', in forced colours without lanes: the same headers as in the theme: ' + RULE)
  await show(tag + '-heads-forced')
  await page.emulateMedia({ forcedColors: null })

  // ---- without the filter, in lanes ----
  await page.evaluate(() => window.__ctx.state.set({ filter: null }))
  await until(page, () => Array.from(document.querySelectorAll('[data-test="list-count"]')).every((el) => !el.textContent.includes(' of ')))
  await group('label')
  const pl = await page.evaluate(headsLook)
  t.eq([pl.bad, pl.lanes.tall, pl.lanes.heads, pl.lanes.clear >= 8, pl.lanes.onTop, pl.rows.map((row) => [row.lines, row.cut])], [[], true, [two], true, true, h.rows.map((row) => [row.lines, row.cut])], at + ', in lanes without a filter: ' + RULE + '; the headers are one row of ' + two + ' px and the first lane starts under it')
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
