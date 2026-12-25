// M8, the extras together (box X11 of docs/PROGRESS.md), the side "the three sizes and both themes": ONE board that
// carries every extra at once (labels, members, comments, a template, start and due dates with a time and a repeat
// rule, a band cover and whole-card covers, estimates with their sums, a card limit, a list that completes its
// cards, a second board), opened at 360 x 740 with touch, 1280 x 800 and 2560 x 1285, in both themes, and once with
// forced colours. An assertion that proves a claim of the box begins with "X11:".
//
// What is claimed is measured, not judged by eye:
//   1. a tile with everything on it: no two of its parts overlap, none lies outside the tile, the tile is no wider
//      than its list, and every text and icon on it has the contrast it needs on each of the nine cover colours;
//   2. the head of a list with a sum, a count and a limit, with and without a filter: nothing overlaps;
//   3. every popover, picker and sheet of the extras, opened from a tile, from the card menu and from the card
//      dialog: inside the window, nothing over its controls, scrolling inside itself where it is taller than its
//      room, and on the phone every control a target of 40 px or more each way (the general rule of board.css for
//      a coarse pointer), but for the exceptions named in SMALL_BY_DESIGN below, which are asked for room instead;
//   4. the card dialog with every extra's box and action at once: all of it reachable on a phone, in an order that
//      reads sensibly;
//   5. the board in lanes, by label and by member, with covers, faces and sums on its tiles: the heads of the lists,
//      which stick to the top there, cover the button of no lane header that is at rest under them, brought into
//      view by the keyboard, or just folded.
//   6. with several cards selected, the tiles with everything and the nine filled ones among them: the mark on a
//      selected tile covers no part of it and costs no text its contrast; the bar under the canvas and its four
//      pickers are layers like the others (claim 3): inside the window, above a toast, in lanes too, and on the
//      phone turned on its side.
//
// Everything is opened the way a person opens it: the pointer at the two desks, touches on the phone (taps, and
// scroll gestures sent through the browser's own input pipeline), keys. The store is read for nothing here: the
// fixture is built through it before the page loads, and `page.evaluate` only reads what the page shows.
//
// A fault of another module is not asserted here, neither as right nor as wrong: what was measured of it is printed
// as a line that begins with "# finding", on every run, and the assertion around it names what it leaves out (the
// lists KNOWN_… below). When the module is mended the line goes quiet and the name can be taken off the list.
//
// M8_SHOTS=<folder> writes a picture of every state at every size; M8_ONLY=<text> runs the windows whose name
// ("360x740", "forced") holds that text.
import fs from 'node:fs'
import path from 'node:path'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { COLORS } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-together-sizes')
const startedAt = Date.now()
const SHOTS = process.env.M8_SHOTS || ''
const ONLY = process.env.M8_ONLY || ''
const q = (name) => '[data-test="' + name + '"]'
const html = distText()
const FINGER = 40 // px: what board.css asks for whatever a finger presses or types in (its general rule)
const FLOOR = 24 // px: the least an exception to that rule may be
const r1 = (v) => Math.round(v * 10) / 10

// ---- what an assertion leaves out, by name ----
/**
 * The exceptions to the 40 px of a finger's target, by layer, as [data-test, why]: a control that stays smaller
 * because of what it is. An exception is asked for two things instead: FLOOR px or more each way, and room, which
 * is that the square of 40 px around its middle meets no other control. The list is read both ways: a control
 * under 40 px that is not named here fails, and so does a name that is not found under 40 px any more.
 */
const SMALL_BY_DESIGN = {
  dialog: [['dialog-check-tick', 'the tick box of a checklist item: the browser draws it at the size it is given, and the row it stands in is its own']],
}
const LINK_LINE = 'comments.css, under "pointer: coarse": "min-height: 32px" for the .pf-dlg-link of a comment and of the note of a draft'
/**
 * Controls that a module's own least size keeps under 40 px against the rule, by layer, as [data-test, the line that
 * does it]: known of another module, each a finding. When the line is gone the name can be taken off this list.
 */
const KNOWN_SMALL = {
  dialog: [['comments-edit', LINK_LINE], ['comments-delete', LINK_LINE], ['comments-resume', LINK_LINE], ['comments-discard', LINK_LINE]],
}
/** Parts of a tile that lie over one another by the canvas's own design, as "a over b" (known of another module: each a finding). */
const KNOWN_OVER = []

// ---- the fixture: one board that carries every extra ----
const LONG_TITLE = 'Prepare the autumn release notes for every platform and every language we ship them in'
const MEMBERS = [['Ada Byron', 'green'], ['Cy Dent', 'blue'], ['Eve Fox', 'red'], ['Gus Hale', 'yellow'], ['Ida Jung', null], ['Kit Lowe', 'purple'], ['Mo Nash', 'teal'], ['Oz Pine', 'orange'], ['Qi Rao', 'pink']]
const LABEL_NAMES = ['Ready', 'Design', '', 'Blocked', 'Research', 'Frontend', 'Backend', '', 'Someday']
const WORD = 'theta' // the text the filter is given: one card of two lists has it

function fixture() {
  let ms = Date.now() - 3600000
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'x11s' }), now, rand })
  const day = (offset) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  const ids = store.tx('fixture', (tx) => {
    tx.update('ws', { name: 'Harbour office' })
    const members = MEMBERS.map(([name, color]) => tx.create('member', color ? { name, color } : { name }))
    const board = tx.create('board', { name: 'Autumn release' })
    const labels = COLORS.map((color, i) => tx.create('label', { name: LABEL_NAMES[i], color }))
    const list = (name, extra = {}, on = board) => tx.create('list', { board: on, name, ...extra })
    const card = (listId, title, extra = {}) => tx.create('card', { list: listId, title, ...extra })
    const checks = (cardId, done, of) => {
      for (let i = 0; i < of; i++) tx.create('check', { card: cardId, text: 'Step ' + (i + 1), done: i < done })
    }
    const said = (cardId, count) => {
      for (let i = 0; i < count; i++) tx.create('comment', { card: cardId, body: i % 5 === 4 ? 'A longer word on this, with **marks** and a list:\n\n- one\n- two' : 'Comment ' + (i + 1) + ' of ' + count, author: members[i % members.length] })
    }
    const backlog = list('Backlog')
    const doing = list('In progress', { wip: 2 })
    const waiting = list('Waiting for an answer from the people upstairs', { wip: 4 })
    const done = list('Done', { doneRule: true })
    const covers = list('Covers')

    // The two tiles with everything on them: one filled by its cover, one with a band.
    const everything = { labels: [labels[0], labels[3], labels[4]], template: true, start: day(-2), recur: { unit: 'week', every: 1 }, assignees: members.slice(0, 5), desc: 'Said in **full**.' }
    const full = card(backlog, LONG_TITLE, { ...everything, due: day(1) + 'T09:30', cover: 'blue full', estimate: 13 })
    checks(full, 2, 3)
    said(full, 23)
    const band = card(backlog, 'Check the upgrade path from each of the last three versions, on every platform', { ...everything, start: day(-9), due: day(-3) + 'T17:00', cover: 'green', estimate: 2.5, assignees: members.slice(4, 9) })
    checks(band, 2, 2)
    said(band, 2)
    const plain = card(backlog, 'Translate the new screens', { estimate: 1, assignees: [members[1]] })
    card(backlog, 'Plain card')
    const repeat = card(backlog, 'Tag the build', { due: day(9), labels: [labels[1]], recur: { unit: 'month', every: 1 } })

    const theta1 = card(doing, 'Measure the cold start (' + WORD + ')', { estimate: 1, labels: [labels[5]] })
    card(doing, 'Fix the flaky sync test', { estimate: 2, due: day(1), assignees: [members[2]] })
    card(doing, 'Review the pull requests', { estimate: 3 })
    card(doing, 'Update the screenshots', { estimate: 0.5 })
    card(doing, 'Write to the translators')
    card(doing, 'Plan the launch day', { estimate: 8, cover: 'purple' })

    const theta2 = card(waiting, 'Legal review of the licence text (' + WORD + ')', { estimate: 21, assignees: [members[0], members[5]] })
    for (const [title, estimate] of [['Budget for the launch', 5], ['Room for the launch party', 8], ['New laptops for the team', 13], ['Access to the build server', 3], ['A name for the next release', 2]]) card(waiting, title, { estimate })

    card(done, 'Design the icon', { done: true, doneAt: new Date(ms).toISOString(), due: day(-1), estimate: 5, assignees: [members[3]] })
    card(done, 'Choose a name', { done: true, doneAt: new Date(ms).toISOString(), labels: [labels[1]], cover: 'teal full' })

    // Nine tiles dressed alike, each filled by one of the nine colours.
    const nine = COLORS.map((color, i) => {
      const id = card(covers, 'A card in ' + color + ' with all there is to show on it', {
        labels: [labels[i], labels[(i + 4) % 9]],
        template: true,
        start: day(i % 3 === 0 ? -5 : -2),
        due: day(i % 3 === 0 ? -3 : i % 3 === 1 ? 1 : 30),
        recur: { unit: 'month', every: 1 },
        cover: color + ' full',
        estimate: 3,
        assignees: [0, 1, 2, 3, 4].map((n) => members[(i + n + 2) % 9]),
        desc: 'With a description.',
      })
      checks(id, 1, 2)
      said(id, 2)
      return id
    })

    const board2 = tx.create('board', { name: 'Second board' })
    const ideas = list('Ideas', {}, board2)
    card(ideas, 'A bug report, as we like them', { template: true })
    card(ideas, 'A request from a customer', { template: true })
    card(ideas, 'Somebody should look at this')
    return { board, board2, backlog, doing, waiting, done, covers, full, band, plain, repeat, theta1, theta2, nine, members, labels }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}
const fx = fixture()

// ---- what is read from the page: runs before its scripts ----
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const R = (el) => {
    const r = el.getBoundingClientRect()
    return [r.left, r.top, r.right, r.bottom]
  }
  const r1 = (v) => Math.round(v * 10) / 10
  /** Two rectangles share more than a hair of room. */
  const meet = (a, b, slack = 0.5) => a[0] < b[2] - slack && b[0] < a[2] - slack && a[1] < b[3] - slack && b[1] < a[3] - slack
  const within = (a, b, slack = 0.5) => a[0] >= b[0] - slack && a[1] >= b[1] - slack && a[2] <= b[2] + slack && a[3] <= b[3] + slack
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
  const frames = (n = 2) =>
    new Promise((resolve) => {
      const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve())
      step()
    })
  const tileEl = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const colEl = (id) => document.querySelector(q('list-column') + '[data-id="' + id + '"]')
  const nameOf = (el) => el.getAttribute('data-test') || el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '')

  // ---- colours (the instruments of m8-looks): a colour this cannot read stops the test, no guess is measured ----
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
  const mix = (top, base) => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1)
  const lum = (c) => {
    const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => {
    const pair = [lum(a), lum(b)].sort((x, y) => y - x)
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
    let through = 1
    for (let el = node; el; el = el.parentElement) {
      through *= Number(getComputedStyle(el).opacity)
      if (el === stop) break
    }
    return through
  }

  // ---- a tile ----
  /** The parts of a tile as rectangles: [name, 'drawn' | 'control', rect]. A control counts twice: what is drawn of it, and where a press lands. */
  function parts(el) {
    const out = []
    const add = (name, kind, node) => {
      if (!shown(node) || strength(node, el) === 0) return
      const r = R(node)
      if (r[2] - r[0] > 1 && r[3] - r[1] > 1) out.push([name, kind, r]) // (a cover that is there for a screen reader only is 1 px)
    }
    add('cover', 'drawn', one('cover-tile', el))
    all('template-flag', el).forEach((node) => add('template flag', 'drawn', node))
    all('card-label', el).forEach((node, i) => add('label ' + (i + 1), 'drawn', node))
    const title = one('card-title', el)
    if (shown(title)) {
      // the lines of the title as they are set, not the box the title is given
      const range = document.createRange()
      range.selectNodeContents(title)
      Array.from(range.getClientRects()).forEach((r, i) => out.push(['title line ' + (i + 1), 'drawn', [r.left, r.top, r.right, r.bottom]]))
    }
    add('number', 'drawn', one('card-num', el))
    el.querySelectorAll('.pf-badge').forEach((node) => add(node.getAttribute('data-test') || 'badge', 'drawn', node))
    el.querySelectorAll('.pf-face').forEach((node, i) => add('face ' + (i + 1), 'drawn', node))
    all('card-kept', el).forEach((node) => add('kept mark', 'drawn', node))
    const tick = one('card-done', el)
    if (tick) {
      add('tick', 'drawn', tick.querySelector('svg'))
      add('tick', 'control', tick)
    }
    const edit = one('card-menu', el)
    if (edit && shown(edit) && strength(edit, el) > 0) {
      add('quick-edit', 'drawn', rgba(getComputedStyle(edit).backgroundColor)[3] > 0 ? edit : edit.querySelector('svg'))
      add('quick-edit', 'control', edit)
    }
    return out
  }
  /** Where the parts of a tile are: what lies over what, what leaves the tile, how wide the tile is in its list. */
  function tileLook(el) {
    const T = R(el)
    const cards = el.closest(q('list-cards'))
    const C = R(cards)
    const found = parts(el)
    const over = []
    for (let i = 0; i < found.length; i++) {
      for (let j = i + 1; j < found.length; j++) {
        const [a, b] = [found[i], found[j]]
        if (a[1] === b[1] && a[0] !== b[0] && meet(a[2], b[2])) over.push(a[0] + ' over ' + b[0])
      }
    }
    return {
      parts: Array.from(new Set(found.map((part) => part[0]))),
      over,
      out: Array.from(new Set(found.filter((part) => !within(part[2], T)).map((part) => part[0] + ' (' + part[1] + ')'))),
      wide: [el.scrollWidth > el.clientWidth + 1, T[0] < C[0] - 0.5 || T[2] > C[0] + cards.clientLeft + cards.clientWidth + 0.5],
      width: [r1(T[2] - T[0]), cards.clientWidth],
    }
  }
  /**
   * Everything a tile shows, measured against what is painted behind it: each element that holds a text of its own
   * (4.5 to 1 or better) and each icon (3 to 1), the tick among them. → { texts, icons, low: [[what, kind, ratio]],
   * has: what the tile holds, by data-test, a due badge with its state }. What is not shown is not measured (the
   * quick-edit button until the pointer is over the tile, the cover that is there for a screen reader). Anything
   * half let through (an opacity between 0 and 1) counts as not readable.
   */
  function legible(el) {
    const out = { texts: 0, icons: 0, low: [], has: [] }
    const named = (node) => node.getAttribute('data-test') + (node.getAttribute('data-due') ? ':' + node.getAttribute('data-due') : '')
    const what = (node) => {
      for (let at = node; at && at !== el; at = at.parentElement) if (at.getAttribute('data-test')) return named(at)
      return String(node.getAttribute('class'))
    }
    const measure = (node, kind, least) => {
      const through = strength(node, el)
      const box = node.getBoundingClientRect()
      if (!shown(node) || through === 0 || box.width <= 1 || box.height <= 1) return
      const back = behind(node, el)
      const found = through === 1 ? ratio(mix(rgba(getComputedStyle(node).color), back), back) : 0
      out[kind === 'text' ? 'texts' : 'icons']++
      if (!(found >= least)) out.low.push([what(node), kind, found])
    }
    const texts = new Set()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) texts.add(walker.currentNode.parentElement)
    texts.forEach((node) => measure(node, 'text', 4.5))
    el.querySelectorAll('svg').forEach((node) => node.closest(q('card-done')) || measure(node, 'icon', 3))
    // the tick: a ring drawn as a shadow while the card is open, a filled disc with a mark in it once it is done
    const mark = one('card-done', el).querySelector('svg')
    const ring = getComputedStyle(mark)
    const back = behind(mark.parentElement, el)
    const fill = rgba(ring.backgroundColor)
    const line = ring.boxShadow.match(/^(rgba?\([^)]+\)|color\([^)]+\))/)
    const tick = fill[3] > 0 ? Math.min(ratio(mix(fill, back), back), ratio(mix(rgba(ring.color), mix(fill, back)), mix(fill, back))) : line ? ratio(mix(rgba(line[1]), back), back) : 0
    out.icons++
    if (!(tick >= 3)) out.low.push(['card-done', 'icon', tick])
    out.has = Array.from(new Set(Array.from(el.querySelectorAll('[data-test]')).map(named))).sort()
    return out
  }

  // ---- a layer: a popover, a picker, a sheet ----
  /** The room in which `node` can be seen: the window, cut by every box around it that scrolls or clips. */
  function roomOf(node) {
    let clip = [0, 0, window.innerWidth, window.innerHeight]
    for (let a = node.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const r = a.getBoundingClientRect()
      const box = [r.left + a.clientLeft, r.top + a.clientTop, r.left + a.clientLeft + a.clientWidth, r.top + a.clientTop + a.clientHeight]
      clip = [Math.max(clip[0], box[0]), Math.max(clip[1], box[1]), Math.min(clip[2], box[2]), Math.min(clip[3], box[3])]
    }
    return clip
  }
  /** The controls of `root` that are on show: where each is, how big its target is, whether it is in view and what lies over it. */
  function controls(root) {
    return Array.from(root.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]'))
      .filter((node) => shown(node) && !node.disabled)
      .map((node) => {
        // a tick box is pressed on its label
        const target = (/^(checkbox|radio)$/.test(node.type || '') && node.closest('label')) || node
        const r = R(target)
        const room = roomOf(target)
        const part = r[0] < room[2] - 1 && r[2] > room[0] + 1 && r[1] < room[3] - 1 && r[3] > room[1] + 1
        let over = null
        if (part) {
          const top = document.elementFromPoint((Math.max(r[0], room[0]) + Math.min(r[2], room[2])) / 2, (Math.max(r[1], room[1]) + Math.min(r[3], room[3])) / 2)
          if (!top || !(target.contains(top) || node.contains(top))) over = top ? nameOf(top.closest('[data-test]') || top) : 'nothing'
        }
        // (what of it can be seen: a control that is scrolled out of its room is under nothing)
        return { name: nameOf(node), rect: r, seen: part ? [Math.max(r[0], room[0]), Math.max(r[1], room[1]), Math.min(r[2], room[2]), Math.min(r[3], room[3])] : null, w: r1(r[2] - r[0]), h: r1(r[3] - r[1]), whole: within(r, room, 1), part, over }
      })
  }
  const frameOf = (el) => (el.classList.contains('pf-sheet') ? el.parentElement : el) // what scrolls a sheet is the scrim around it
  /** The boxes of a layer that scroll up and down and have more than they show, the layer's own frame first. */
  const scrollersOf = (el) => [frameOf(el), ...el.querySelectorAll('*')].filter((node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1)

  window.__x = {
    frames,
    theme: () => document.getElementById('planfile-app').getAttribute('data-theme'),
    coarse: () => [window.matchMedia('(pointer: coarse)').matches, window.matchMedia('(hover: none)').matches],
    forced: () => window.matchMedia('(forced-colors: active)').matches,
    /** Nothing under the layers is still on its way: a popover that rises, a toast, a sheet that fades in. */
    calm: () => document.getAnimations().every((a) => a.playState !== 'running' || !(a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.pf-layers'))),
    lists: () => all('list-column').map((el) => el.getAttribute('data-id')),
    /** Tiles brought into view one after the other and looked at: where their parts are, and how they read. */
    async tiles(ids, colours) {
      const out = []
      for (const id of ids) {
        const el = tileEl(id)
        if (!el) {
          out.push(null)
          continue
        }
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        await frames(2)
        // (a tile that was out of view takes the colours of a new theme only now, and fades into them)
        for (let i = 0; i < 40 && el.getAnimations({ subtree: true }).some((a) => a.playState === 'running'); i++) await frames(1)
        out.push({ look: tileLook(el), read: colours ? legible(el) : null })
      }
      return out
    },
    tile: (id) => tileLook(tileEl(id)),
    read: (id) => legible(tileEl(id)),
    /** The head of a list: what is in it, what overlaps, what leaves it, and how much of the name is shown. */
    head(listId) {
      const col = colEl(listId)
      const head = col.querySelector('.pf-list-head')
      const H = R(head)
      const name = one('list-name', col)
      const sum = one('list-estimate', col)
      const count = one('list-count', col)
      const found = [['name', name], ['sum', sum], ['count', count], ['collapse', one('list-collapse', col)], ['menu', one('list-menu', col)]].filter((part) => shown(part[1])).map(([key, node]) => [key, R(node)])
      const over = []
      for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) if (meet(found[i][1], found[j][1])) over.push(found[i][0] + ' over ' + found[j][0])
      const cut = name.scrollWidth > name.clientWidth
      let shows = name.textContent
      if (cut) {
        // what is left of the name: the letters that end before the room the ellipsis takes
        const cs = getComputedStyle(name)
        const pen = document.createElement('canvas').getContext('2d')
        pen.font = cs.font
        const edge = R(name)[2] - parseFloat(cs.paddingRight) - pen.measureText('…').width
        const text = name.firstChild
        const range = document.createRange()
        let kept = 0
        for (let i = 1; i <= text.length; i++) {
          range.setStart(text, 0)
          range.setEnd(text, i)
          if (range.getBoundingClientRect().right > edge + 0.01) break
          kept = i
        }
        shows = name.textContent.slice(0, kept).trimEnd() + '…'
      }
      return { width: r1(R(col)[2] - R(col)[0]), name: name.textContent, need: name.scrollWidth, has: name.clientWidth, cut, shows, sum: sum ? sum.textContent : null, count: count.textContent, limit: count.getAttribute('data-over'), over, out: found.filter((part) => !within(part[1], H)).map((part) => part[0]), parts: found.map((part) => part[0]) }
    },
    /**
     * A layer as it stands: whether all of it is inside the window (a sheet: from side to side, and what it has
     * more than the window holds scrolls in the scrim around it), its controls, what scrolls in it, the toasts.
     */
    layer(sel) {
      const el = document.querySelector(sel)
      if (!el) return null
      const sheet = el.classList.contains('pf-sheet')
      const frame = frameOf(el)
      const L = R(el)
      const win = [0, 0, window.innerWidth, window.innerHeight]
      const toasts = all('toast').map(R)
      const ctl = controls(el)
      const uniq = (list) => Array.from(new Set(list))
      const low = L[3] > win[3] + 0.5
      return {
        test: el.getAttribute('data-test'),
        rect: L.map(r1),
        inside: sheet ? L[0] >= -0.5 && L[2] <= win[2] + 0.5 && frame.scrollWidth <= frame.clientWidth && within(R(frame), win) && (!low || /auto|scroll/.test(getComputedStyle(frame).overflowY)) : within(L, win),
        taller: sheet ? frame.scrollHeight > frame.clientHeight + 1 : el.scrollHeight > el.clientHeight + 1,
        controls: ctl.length,
        names: uniq(ctl.map((c) => c.name)),
        sideways: uniq(ctl.filter((c) => c.rect[0] < -0.5 || c.rect[2] > win[2] + 0.5).map((c) => c.name)),
        covered: uniq(ctl.filter((c) => c.part && c.over).map((c) => c.name + ' under ' + c.over)),
        away: ctl.filter((c) => !c.whole).length,
        // the controls under 40 px: how big each is, and which other controls the 40 px around its middle meet
        tight: ctl
          .filter((c) => Math.min(c.w, c.h) < 40)
          .map((c) => {
            const [x, y] = [(c.rect[0] + c.rect[2]) / 2, (c.rect[1] + c.rect[3]) / 2]
            return { name: c.name, size: c.w + ' x ' + c.h, least: Math.min(c.w, c.h), near: uniq(ctl.filter((other) => other !== c && meet([x - 20, y - 20, x + 20, y + 20], other.rect)).map((other) => other.name)) }
          }),
        least: ctl.length ? Math.min(...ctl.map((c) => Math.min(c.w, c.h))) : 0,
        toasts: toasts.map((r) => r.map(r1)),
        under: uniq(ctl.filter((c) => c.seen && toasts.some((toast) => meet(c.seen, toast))).map((c) => c.name)),
        scrollers: scrollersOf(el).map((node, i) => {
          const r = R(node)
          const room = roomOf(node)
          const box = [Math.max(r[0], room[0]), Math.max(r[1], room[1]), Math.min(r[2], room[2]), Math.min(r[3], room[3])]
          return { i, name: node === frame ? 'itself' : nameOf(node), top: node.scrollTop, max: node.scrollHeight - node.clientHeight, x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, height: box[3] - box[1] }
        }),
      }
    },
    /** One box of a layer that scrolls: how far it is, and whether the last control in it is in view with nothing over it. */
    scroller(sel, i) {
      const el = document.querySelector(sel)
      const node = el && scrollersOf(el)[i]
      if (!node) return null
      const inside = controls(node === frameOf(el) ? el : node)
      const last = inside[inside.length - 1]
      return { top: node.scrollTop, max: node.scrollHeight - node.clientHeight, last: last ? [last.name, last.whole, last.over] : null }
    },
    /** The controls of a layer by their place in it: which can be pressed as it stands now (in view, nothing over them). */
    reach(sel) {
      const el = document.querySelector(sel)
      const frame = frameOf(el)
      const ctl = controls(el)
      const toasts = all('toast').map(R)
      const under = (c) => !!c.seen && toasts.some((toast) => meet(c.seen, toast))
      const low = ctl.filter((c) => c.seen).sort((a, b) => b.seen[3] - a.seen[3])[0]
      return { names: ctl.map((c) => c.name), hit: ctl.map((c, i) => (c.part && !c.over && !under(c) ? i : -1)).filter((i) => i >= 0), under: Array.from(new Set(ctl.filter(under).map((c) => c.name))), toasts: toasts.length, lowest: low ? [low.name, low.whole && !low.over, r1(low.seen[3]), toasts.length ? r1(Math.min(...toasts.map((toast) => toast[1]))) : null] : null, top: frame.scrollTop, max: frame.scrollHeight - frame.clientHeight, x: window.innerWidth / 2, y: window.innerHeight / 2 }
    },
    /** The card dialog: where its bands, boxes, sections and actions are, in the order of the page; what leaves it sideways. */
    dialog() {
      const d = one('card-dialog')
      if (!d) return null
      const scrim = d.parentElement
      const want = ['cover-band', 'template-notice', 'dialog-title', 'dialog-labels', 'members-value', 'dialog-due', 'estimate-input', 'dialog-desc', 'dialog-check-list', 'comments']
      const items = want.map((name) => [name, one(name, d)]).filter((item) => shown(item[1])).concat(Array.from(d.querySelectorAll('[data-test^="dialog-act-"]')).filter(shown).map((node) => [node.getAttribute('data-test'), node]))
      const order = items.slice().sort((a, b) => (a[1].compareDocumentPosition(b[1]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).map((item) => item[0])
      const where = {}
      for (const [name, node] of items) where[name] = R(node).map(r1)
      const everything = Array.from(d.querySelectorAll('*')).filter(shown)
      return {
        id: d.getAttribute('data-id'),
        order,
        where,
        sideways: Array.from(new Set(everything.filter((node) => R(node)[0] < -0.5 || R(node)[2] > window.innerWidth + 0.5).map(nameOf))),
        wider: [scrim.scrollWidth > scrim.clientWidth, d.scrollWidth > d.clientWidth],
        sheet: R(d).map(r1),
        top: scrim.scrollTop,
        max: scrim.scrollHeight - scrim.clientHeight,
        comments: [all('comments-item', d).length, shown(one('comments-older', d))],
      }
    },
    /** Every text of the layers and lists that match `sel` against what is painted behind it: 4.5 to 1, large text 3 to 1. */
    texts(sel) {
      const out = { roots: 0, texts: 0, low: [] }
      const seenAt = (node) => node.getClientRects().length > 0 && node.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })
      for (const root of document.querySelectorAll(sel)) {
        if (!seenAt(root)) continue
        if (rgba(getComputedStyle(root).backgroundColor)[3] < 1) throw new Error('texts: ' + nameOf(root) + ' has no ground of its own to measure against')
        out.roots++
        const judge = (node, colour, sample) => {
          const through = strength(node, root)
          if (through === 0) return
          const back = behind(node, root)
          const cs = getComputedStyle(node)
          const size = parseFloat(cs.fontSize)
          const need = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5
          const ink = rgba(colour)
          const found = ratio(mix([ink[0], ink[1], ink[2], ink[3] * through], back), back)
          out.texts++
          if (!(found >= need)) out.low.push([nameOf(node.closest('[data-test]') || node), sample.trim().slice(0, 24), found])
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const node = text.parentElement
          if (!text.nodeValue.trim() || !node || !seenAt(node) || node.closest(':disabled') || node.closest('svg') || node.closest('option')) continue
          const cs = getComputedStyle(node)
          if (cs.clipPath !== 'none' && node.getBoundingClientRect().width <= 1) continue // kept for a screen reader only
          if (node.closest('[aria-hidden="true"]') && !/[\p{L}\p{N}]/u.test(text.nodeValue)) continue // a separator: no letter, no digit
          judge(node, cs.color, text.nodeValue)
        }
        for (const node of root.querySelectorAll('input, textarea, select')) {
          if (!seenAt(node) || node.disabled || /^(checkbox|radio|range|file|color)$/.test(node.type)) continue
          if (node.value) judge(node, getComputedStyle(node).color, String(node.value))
          else if (node.placeholder) judge(node, getComputedStyle(node, '::placeholder').color, node.placeholder)
        }
      }
      return out
    },
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), one('toast-text', el).textContent]),
    /**
     * The room of every toast on show: `high`, how high it is; `needs`, how high its words and its "Undo" make it
     * (the higher of the two and the padding of the toast); `shut`, the size of the button that closes it;
     * `inside`, whether that button ends inside the toast; `clear`, whether it reaches neither the words nor "Undo".
     */
    toastRoom: () =>
      all('toast').filter(shown).map((el) => {
        const [text, act, shut] = [one('toast-text', el), one('toast-action', el), one('toast-close', el)]
        const [box, words, cross, undo] = [R(el), R(text), R(shut), act ? R(act) : null]
        const style = getComputedStyle(el)
        const needs = Math.max(words[3] - words[1], undo ? undo[3] - undo[1] : 0) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        return { says: text.textContent.slice(0, 24), action: !!act, high: r1(box[3] - box[1]), needs: r1(needs), shut: [r1(cross[2] - cross[0]), r1(cross[3] - cross[1])], inside: within(cross, box), clear: cross[0] >= (undo || words)[2] - 0.5 }
      }),
    /** Whether the first element of that name on show lies wholly inside the window, and how high it is. */
    inView(name) {
      const el = all(name).find(shown)
      if (!el) return null
      const r = R(el)
      return [within(r, [0, 0, window.innerWidth, window.innerHeight]), r1(r[3] - r[1])]
    },
    counts: () => all('list-count').map((el) => el.textContent),
    canvasBox: () => R(one('canvas')).map(r1),
    /** The tiles that carry the mark of a selected card, in the order of the page. */
    selected: () => all('card-tile').filter((el) => el.getAttribute('data-selected') === 'true').map((el) => el.getAttribute('data-id')),
    /** The bar of the selected cards as it stands: where it is, where the canvas ends, what it says, and the toasts. */
    dock() {
      const bar = one('select-bar')
      if (!shown(bar)) return null
      return { bar: R(bar).map(r1), canvas: R(one('canvas')).map(r1), count: one('select-count').textContent, toasts: all('toast').map((el) => R(el).map(r1)), window: [window.innerWidth, window.innerHeight] }
    },
    /**
     * The mark of a selected tile: `ring`, the ring around it against the ground of the tile (3 to 1 for a sign
     * that is no text); `corner`, the size of the corner in which the tick of the mark is painted (as a background:
     * it is no element, so it is found by its place); and `into`, the parts of the tile that reach into that corner
     * (a face is a circle and is taken as one), with how far; `bitten`, the parts of the tile that the quick-edit
     * button reaches while it has a ground of its own colour: [part, px wide, px tall] of what that ground lies over.
     */
    async marks(ids) {
      const out = []
      for (const id of ids) {
        const el = tileEl(id)
        if (!el) {
          out.push(null)
          continue
        }
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        await frames(2)
        for (let i = 0; i < 40 && el.getAnimations({ subtree: true }).some((a) => a.playState === 'running'); i++) await frames(1)
        const cs = getComputedStyle(el)
        const T = R(el)
        const ground = rgba(cs.backgroundColor)
        const inset = cs.boxShadow.split(/,(?![^(]*\))/).find((part) => /\binset\b/.test(part))
        const ink = inset ? inset.match(/rgba?\([^)]+\)|color\([^)]+\)/) : null
        const sizes = cs.backgroundImage.includes('gradient') ? cs.backgroundSize.split(/,\s*/) : []
        const corner = sizes.length ? parseFloat(sizes[sizes.length - 1]) : 0
        const into = []
        if (corner) {
          for (const [name, kind, r] of parts(el)) {
            if (kind !== 'drawn') continue
            const clear = /^face /.test(name) ? T[2] - (r[0] + r[2]) / 2 + (T[3] - (r[1] + r[3]) / 2) - ((r[2] - r[0]) / 2) * Math.SQRT2 - corner : T[2] - Math.min(r[2], T[2]) + (T[3] - Math.min(r[3], T[3])) - corner
            if (clear < 0) into.push([name, r1(-clear / Math.SQRT2)])
          }
        }
        const edit = one('card-menu', el)
        const square = edit && shown(edit) && strength(edit, el) > 0 && rgba(getComputedStyle(edit).backgroundColor)[3] > 0 ? R(edit) : null
        const bitten = []
        if (square) {
          for (const [name, kind, r] of parts(el)) {
            if (kind !== 'drawn' || name === 'quick-edit' || !meet(r, square)) continue
            bitten.push([name, r1(Math.min(r[2], square[2]) - Math.max(r[0], square[0])), r1(Math.min(r[3], square[3]) - Math.max(r[1], square[1]))])
          }
        }
        out.push({ selected: el.getAttribute('data-selected') === 'true', ring: ink ? ratio(mix(rgba(ink[0]), ground), ground) : 0, corner, into, bitten, square: square ? square.map(r1) : null, rect: T.map(r1) })
      }
      return out
    },
    /** The ticks of the cards that are not done: how many there are, and in how many the check mark is drawn (its colour is not transparent). */
    ticks() {
      const open = all('card-done').filter((el) => el.getAttribute('aria-pressed') === 'false' && shown(el))
      return [open.length, open.filter((el) => rgba(getComputedStyle(el.querySelector('svg')).color)[3] > 0).length]
    },
    /** The canvas has come to rest: it is where it was two frames ago. */
    async still() {
      const canvas = one('canvas')
      let was = [NaN, NaN]
      for (let i = 0; i < 90; i++) {
        const now = [canvas.scrollLeft, canvas.scrollTop]
        if (now[0] === was[0] && now[1] === was[1]) return true
        was = now
        await frames(2)
      }
      return false
    },
    /**
     * The board drawn in lanes: how far the canvas is scrolled, the band that the heads of the lists make along its
     * top, and the header of every lane: where its button is, whether all of it is in the canvas (`whole`) and under
     * that band (`below`), and whether a press lands on it at its middle and near both its ends (`hit`; else
     * `over`: what lies there, and at which of the three places).
     * With `listId`: where the foot of that list is, against the cell of its last lane.
     */
    lanes(listId) {
      const canvas = one('canvas')
      const C = R(canvas)
      const view = [C[0] + canvas.clientLeft, C[1] + canvas.clientTop, C[0] + canvas.clientLeft + canvas.clientWidth, C[1] + canvas.clientTop + canvas.clientHeight]
      const heads = Array.from(canvas.querySelectorAll('.pf-list:not([data-collapsed]) > .pf-list-head')).filter(shown).map(R)
      const band = heads.length ? Math.max(...heads.map((r) => r[3])) : view[1]
      const pressed = (node, r) => {
        const missed = [['left end', r[0] + 6], ['middle', (r[0] + r[2]) / 2], ['right end', r[2] - 6]]
          .map(([place, x]) => [place, document.elementFromPoint(x, (r[1] + r[3]) / 2)])
          .filter((at) => !at[1] || !node.contains(at[1]))
          .map((at) => (at[1] ? nameOf(at[1].closest('[data-test]') || at[1]) : 'nothing') + ' (at its ' + at[0] + ')')
        return [missed.length === 0, missed.length ? missed.join(', ') : null]
      }
      let foot = null
      if (listId) {
        const col = colEl(listId)
        const btn = one('template-open', col)
        const cells = all('lane-cell', col).filter(shown)
        const last = cells[cells.length - 1]
        if (shown(btn) && last) {
          const r = R(btn)
          const whole = within(r, view) && r[1] >= band - 0.5
          foot = { rect: r.map(r1), cell: R(last).map(r1), clear: !meet(r, R(last)), whole, hit: whole && pressed(btn, r)[0] }
        }
      }
      return {
        key: canvas.getAttribute('data-lanes'),
        view: view.map(r1),
        band: r1(band),
        top: canvas.scrollTop,
        max: canvas.scrollHeight - canvas.clientHeight,
        left: canvas.scrollLeft,
        wide: canvas.scrollWidth - canvas.clientWidth,
        foot,
        lanes: all('lane', canvas).map((el) => {
          const btn = one('lane-fold', el)
          const r = R(btn)
          const whole = within(r, view)
          const [hit, over] = whole ? pressed(btn, r) : [false, null]
          const count = one('lane-count', el)
          return { id: el.getAttribute('data-lane'), name: btn.textContent, count: count ? count.textContent : null, expanded: btn.getAttribute('aria-expanded'), rect: r.map(r1), w: r1(r[2] - r[0]), h: r1(r[3] - r[1]), whole, below: r[1] >= band - 0.5, hit, over, focus: document.activeElement === btn }
        }),
      }
    },
    /**
     * The texts and icons of what stands on the board itself (the header of a lane, a control of the top bar). The
     * board is a gradient: every one of its stops counts as what may lie behind, and the worst decides (the way of
     * m8-sizes). 4.5 to 1 for a text, 3 to 1 for an icon. `grounds`: how many colours were found behind one of them.
     */
    onBoard(sel) {
      const out = { roots: 0, texts: 0, icons: 0, grounds: 0, low: [] }
      const grounds = (el) => {
        const chain = []
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.unshift(n)
        let found = [[255, 255, 255, 1]]
        for (const n of chain) {
          const cs = getComputedStyle(n)
          const colour = rgba(cs.backgroundColor)
          if (colour[3] > 0) found = found.map((under) => mix(colour, under))
          if (cs.backgroundImage === 'none') continue
          // layers are listed top first: painted bottom up, every stop of a gradient as an alternative
          for (const layer of cs.backgroundImage.split(/,\s*(?=(?:linear|radial|conic|repeating)[a-z-]*\()/).reverse()) {
            const stops = (layer.match(/rgba?\([^)]+\)|color\(srgb [^)]+\)/g) || []).map(rgba)
            if (stops.length) found = found.flatMap((under) => stops.map((stop) => mix(stop, under)))
          }
        }
        return found
      }
      const judge = (node, need, kind, sample) => {
        const through = strength(node, null)
        if (through === 0 || !shown(node)) return
        const ink = rgba(getComputedStyle(node).color)
        const backs = grounds(node)
        const found = Math.min(...backs.map((back) => ratio(mix([ink[0], ink[1], ink[2], ink[3] * through], back), back)))
        out[kind]++
        out.grounds = Math.max(out.grounds, backs.length)
        if (!(found >= need)) out.low.push([nameOf(node.closest('[data-test]') || node), sample, found])
      }
      for (const root of document.querySelectorAll(sel)) {
        if (!shown(root)) continue
        out.roots++
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const node = text.parentElement
          if (!text.nodeValue.trim() || !node || !shown(node) || node.closest('svg')) continue
          if (getComputedStyle(node).clipPath !== 'none' && node.getBoundingClientRect().width <= 1) continue // kept for a screen reader only
          judge(node, 4.5, 'texts', text.nodeValue.trim().slice(0, 24))
        }
        root.querySelectorAll('svg').forEach((node) => judge(node, 3, 'icons', 'icon'))
      }
      return out
    },
    focus() {
      const el = document.activeElement
      return el && el !== document.body ? nameOf(el) + (el.getAttribute('data-id') ? ':' + el.getAttribute('data-id') : '') : null
    },
  }
}
const READERS = '(' + installReaders.toString() + ')();'

// ---- the pages ----
const pages = []
const b = await launch()
const tall = [] // the layers that had more than their room held, and were scrolled by real input: "360 x 740: template-picker (template-list)"
const findings = new Set()
/** Something measured of another module that is not as it should be: printed, not asserted. */
const finding = (text) => {
  if (findings.has(text)) return
  findings.add(text)
  console.log('# finding: ' + text)
}

const X = (page, method, ...args) => page.evaluate(([m, a]) => window.__x[m](...a), [method, args])
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

async function open(ctx, url) {
  const page = await openApp(ctx, url, { view: 'board', init: READERS })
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

const ZOOM = Number(process.env.M8_ZOOM) || 1
async function shot(page, name) {
  if (!SHOTS) return
  if (ZOOM !== 1) name += '-x' + ZOOM
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}

const LAYER = {
  members: '.pf-pop[data-test="member-picker"]',
  dates: '.pf-pop[data-test="due-picker"]',
  cover: '.pf-pop[data-test="cover-picker"]',
  unit: '.pf-pop[data-test="estimate-unit-pop"]',
  templates: '.pf-pop[data-test="template-picker"]',
  cardMenu: '.pf-pop[data-test="card-menu-pop"]',
  listMenu: '.pf-pop[data-test="list-menu-pop"]',
  sheet: '.pf-sheet[data-test="members-sheet"]',
  dialog: '.pf-sheet[data-test="card-dialog"]',
  toast: '.pf-toast:last-child',
  group: '.pf-pop[data-test="lanes-pop"]',
  appMenu: '.pf-pop[data-test="app-menu-list"]',
  bar: '[data-test="select-bar"]',
  selMove: '.pf-pop[data-test="select-move-pop"]',
  selLabels: '.pf-pop[data-test="select-labels-pop"]',
  selMembers: '.pf-pop[data-test="select-members-pop"]',
  selDue: '.pf-pop[data-test="select-due-pop"]',
}
const WORDS = { bar: 'the bar of the selected cards', selMove: 'the picker "Move…" of the bar', selLabels: 'the picker "Labels…" of the bar', selMembers: 'the picker "Members…" of the bar', selDue: 'the picker "Due date…" of the bar', group: 'the popover "Group"', appMenu: 'the menu of the app', toast: 'the toast', members: 'the member picker', dates: 'the picker "Dates"', cover: 'the cover picker', unit: 'the popover of the estimate unit', templates: 'the template picker', sheet: 'the sheet "Members"', dialog: 'the card dialog', cardMenu: 'the card menu', listMenu: 'the list menu' }

/**
 * One window: the board at one size, in one theme first and then in the other. The window of the part 'extras' goes
 * through the tiles, the heads, the layers and the dialog (claims 1 to 4); the one of the part 'lanes' draws the
 * board in lanes (claim 5), the one of the part 'select' selects cards (claim 6). They are windows of their own so
 * that they can run side by side, and because a bar under the canvas and a tap that selects would change the rest.
 */
async function look(width, height, theme, part = 'extras') {
  const at = width + ' x ' + height
  const tag = width + 'x' + height
  const touch = width < 1000
  const phone = width <= 600
  const url = '/m8-together-sizes-' + tag + (part === 'extras' ? '' : '-' + part) + '.html'
  const own = part === 'lanes' ? ' (the window in which it is drawn in lanes)' : part === 'select' ? ' (the window in which cards are selected)' : ''
  b.server.put(url, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: touch, locale: 'en-US', deviceScaleFactor: ZOOM }), url)
  const cdp = touch ? await page.context().newCDPSession(page) : null
  const T = (name) => page.locator(q(name))
  const tile = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const col = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const press = (target) => (touch ? target.tap() : target.click())
  const pic = (name, mode = theme) => shot(page, tag + '-' + mode + '-' + name)
  const calm = () => until(page, () => window.__x.calm())
  const escape = async (sel) => {
    await page.keyboard.press('Escape')
    await until(page, (s) => !document.querySelector(s), sel)
  }
  /**
   * A scroll by real input over the point x, y, down by `by` px (up when negative; with `sideways`, to the right):
   * the wheel at a desk, a finger that drags on the phone.
   */
  const scrollBy = async (x, y, by, sideways = false) => {
    if (touch) {
      // the finger goes down, moves against the scroll in small steps, rests (so that nothing is flung) and lifts
      const room = sideways ? (by > 0 ? x - 24 : width - 24 - x) : by > 0 ? y - 24 : height - 24 - y
      const far = Math.sign(by) * Math.min(Math.abs(by), room)
      const steps = Math.max(4, Math.ceil(Math.abs(far) / 30))
      const send = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(sideways ? x - d : x), y: Math.round(sideways ? y : y - d), id: 1 }] })
      await send('touchStart', 0)
      for (let i = 1; i <= steps; i++) await send('touchMove', (far * i) / steps)
      await X(page, 'frames', 4)
      await send('touchMove', far)
      await send('touchEnd')
    } else {
      await page.mouse.move(x, y)
      await page.mouse.wheel(sideways ? by : 0, sideways ? 0 : by)
    }
    await X(page, 'frames', 3)
  }

  // ---- what the claims are measured with; the flows that use it follow ----
  // the tiles
  const dressed = [fx.ids.full, fx.ids.band, ...fx.ids.nine]
  const called = (id) => (id === fx.ids.full ? 'the filled tile with everything' : id === fx.ids.band ? 'the banded tile with everything' : 'the tile in ' + COLORS[fx.ids.nine.indexOf(id)])
  const tilesIn = async (mode, colours, ids = dressed) => {
    const seen = await X(page, 'tiles', ids, colours)
    const placed = [] // what lies over something, leaves its tile, or is too wide
    const dim = [] // what has less contrast than it needs
    let [texts, icons] = [0, 0]
    seen.forEach((one, i) => {
      const name = called(ids[i])
      if (!one) return placed.push(name + ': not on the board')
      for (const pair of one.look.over) if (!KNOWN_OVER.includes(pair)) placed.push(name + ': ' + pair)
      for (const part of one.look.out) placed.push(name + ': ' + part + ' leaves the tile')
      if (one.look.wide[0] || one.look.wide[1]) placed.push(name + ': wider than its list (' + one.look.width.join(' in ') + ')')
      if (!colours) return
      texts += one.read.texts
      icons += one.read.icons
      for (const low of one.read.low) dim.push(name + ': ' + low.join(' '))
    })
    return { seen, placed, dim, texts, icons }
  }
  // the heads of the lists
  const heads = async (state) => {
    const out = {}
    for (const key of ['doing', 'waiting', 'backlog']) {
      await col(fx.ids[key]).scrollIntoViewIfNeeded()
      out[key] = await X(page, 'head', fx.ids[key])
    }
    const bad = []
    for (const key of Object.keys(out)) {
      for (const pair of out[key].over) bad.push(key + ': ' + pair)
      for (const part of out[key].out) bad.push(key + ': ' + part + ' leaves the head')
      if (out[key].cut) console.log('# ' + at + ', ' + state + ': the name "' + out[key].name + '" is cut to "' + out[key].shows + '" (it needs ' + out[key].need + ' px and has ' + out[key].has + '), beside the sum "' + out[key].sum + '" and the count "' + out[key].count + '" in a list of ' + out[key].width + ' px')
    }
    return { out, bad }
  }
  // the layers
  /** Look at a layer that has just been opened. → what was read of it. */
  const check = async (key, from, picture) => {
    const sel = LAYER[key]
    const there = await until(page, (s) => !!document.querySelector(s), sel)
    if (!there) {
      t.ok(false, 'X11: ' + at + ': ' + WORDS[key] + ' opens from ' + from, 'no ' + sel + ' in the page; the focus is on ' + (await X(page, 'focus')))
      return null
    }
    await calm()
    const seen = await X(page, 'layer', sel)
    t.eq([seen.inside, seen.sideways, seen.covered], [true, [], []], 'X11: ' + at + ': ' + WORDS[key] + ', opened from ' + from + ', lies inside the window and nothing lies over one of its ' + seen.controls + ' controls')
    if (phone) {
      const allowed = (SMALL_BY_DESIGN[key] || []).map((entry) => entry[0])
      const known = KNOWN_SMALL[key] || []
      const uniq = (list) => Array.from(new Set(list))
      for (const c of seen.tight) for (const entry of known) if (entry[0] === c.name) finding(WORDS[key] + ', ' + at + ': the target ' + c.name + ' ' + c.size + ' px is smaller than the ' + FINGER + ' px a finger needs: ' + entry[1] + ', stands against the general rule of board.css')
      t.eq(
        uniq(seen.tight.filter((c) => !allowed.includes(c.name) && !known.some((entry) => entry[0] === c.name)).map((c) => c.name + ' ' + c.size)),
        [],
        'X11: ' + at + ': every control of ' + WORDS[key] + ' (from ' + from + ') is a target of ' + FINGER + ' px or more each way' + (allowed.length ? ', but for ' + allowed.join(', ') + ' (an exception by design)' : '') + (known.length ? (allowed.length ? ' and' : ', but') + ' for ' + known.map((entry) => entry[0]).join(', ') + ' (a finding)' : ''),
      )
      for (const name of allowed) {
        const those = seen.tight.filter((c) => c.name === name)
        t.eq([those.length > 0, uniq(those.filter((c) => c.least < FLOOR).map((c) => c.size)), uniq(those.flatMap((c) => c.near))], [true, [], []], 'X11: ' + at + ': ' + WORDS[key] + ' (from ' + from + '): the exception ' + name + ' is there and under ' + FINGER + ' px, it is ' + FLOOR + ' px or more each way, and the ' + FINGER + ' px around its middle meet no other control')
      }
    }
    if (picture) await pic(picture)
    return seen
  }
  /** Scroll every box of a layer that has more than it shows, to its end, by real input; the last control must come into view. */
  const scrollAll = async (key, from) => {
    const sel = LAYER[key]
    const seen = await X(page, 'layer', sel)
    for (const box of seen.scrollers) {
      let now = await X(page, 'scroller', sel, box.i)
      for (let step = 0; step < 12 && now && now.top < now.max - 1; step++) {
        const fresh = (await X(page, 'layer', sel)).scrollers[box.i]
        await scrollBy(fresh.x, touch ? fresh.y + Math.min(fresh.height / 2 - 12, 200) : fresh.y, Math.min(now.max - now.top + 40, touch ? Math.max(48, Math.min(400, fresh.height - 40)) : 600))
        const next = await X(page, 'scroller', sel, box.i)
        if (!next || next.top === now.top) break
        now = next
      }
      t.ok(!!now && now.top >= now.max - 1 && (!now.last || (now.last[1] === true && now.last[2] === null)), 'X11: ' + at + ': ' + WORDS[key] + ' (from ' + from + ') has more than its room holds' + (box.name === 'itself' ? '' : ' in ' + box.name) + ' and scrolls inside itself under ' + (touch ? 'a finger' : 'the wheel') + ', to its last control', JSON.stringify([box, now]))
      tall.push(at + ': ' + key + ' (' + box.name + ')')
    }
    return seen.scrollers.length
  }
  const cardMenu = async (id) => {
    if (!touch) await tile(id).hover()
    await press(tile(id).locator(q('card-menu')))
    await until(page, (s) => !!document.querySelector(s), LAYER.cardMenu)
    await calm()
  }
  // the board in lanes
  const canvasHome = async () => {
    await page.evaluate(() => document.querySelector('[data-test="canvas"]').scrollTo(0, 0))
    await X(page, 'still')
  }
  let offered = false
  /** Group the cards by 'label', by 'member', or not at all (null), the way this window offers it. */
  const group = async (key) => {
    const row = key || 'none'
    if (phone) {
      // (at this width "Group" is no button of the top bar: the choice is rows of the menu of the app)
      await press(T('app-menu'))
      if (!offered) {
        const menu = await check('appMenu', 'the button "More" of the top bar' + own, part === 'select' ? 'select-app-menu' : 'app-menu')
        if (menu) t.eq(['menu-lanes-none', 'menu-lanes-label', 'menu-lanes-member', 'menu-members'].filter((name) => !menu.names.includes(name)), [], 'X11: ' + at + ': on the phone the menu of the app has the rows of the extras among its own: "Group cards" by nothing, by label and by member, and "Members…"' + own)
      } else await until(page, (s) => !!document.querySelector(s), LAYER.appMenu)
      await press(T('menu-lanes-' + row))
    } else {
      await press(T('lanes-button'))
      if (!offered) {
        const pop = await check('group', 'the button "Group" beside the filter' + own, part === 'select' ? 'select-group' : 'group')
        if (pop) t.eq(['lanes-by-none', 'lanes-by-label', 'lanes-by-member'].filter((name) => !pop.names.includes(name)), [], 'X11: ' + at + ': "Group" offers no grouping, the labels, and the members' + own)
      } else await until(page, (s) => !!document.querySelector(s), LAYER.group)
      await press(T('lanes-by-' + row))
    }
    offered = true
    await until(page, (k) => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === k, key)
    await X(page, 'still')
    await X(page, 'frames', 2)
  }
  /** The board in lanes by that part, in the theme that is on: the headers of the lanes against the heads of the lists, and what the tiles carry. */
  const inLanes = async (key, mode) => {
    const by = key === 'label' ? 'by label' : 'by member'
    const where = at + ' ' + mode + ', lanes ' + by
    const named = key === 'label' ? fx.ids.labels : fx.ids.members
    const clear = (lane) => lane.whole && lane.below && lane.hit
    const say = (lane) => lane.name + ' ' + JSON.stringify(lane.rect) + (lane.over ? ' under ' + lane.over : lane.whole ? (lane.below ? '' : ' behind the heads') : ' not whole in the canvas')
    await group(key)
    let L = await X(page, 'lanes')
    const ids = L.lanes.map((lane) => lane.id)
    const lastId = ids[ids.length - 1]
    t.eq([L.key, ids.includes(named[0]), ids.indexOf(named[0]) < ids.indexOf(named[3]), ids.includes(lastId) && !named.includes(lastId), L.top], [key, true, true, true, 0], 'X11: ' + where + ': the board is drawn in lanes, one for each ' + (key === 'label' ? 'label' : 'member') + ' in their order and a last one for the cards that have none')
    const inView = L.lanes.filter((lane) => lane.whole)
    t.eq([L.lanes[0].whole, inView.filter((lane) => !clear(lane)).map(say), L.band > L.view[1] + 40], [true, [], true], 'X11: ' + where + ': at rest at the top the header of the first lane stands under the heads of the lists, and the button of each of the ' + inView.length + ' lane headers in view takes a press at its middle and at both its ends: no head lies over one')
    if (phone) t.eq(L.lanes.filter((lane) => Math.min(lane.w, lane.h) < FINGER).map((lane) => lane.name + ' ' + lane.w + ' x ' + lane.h), [], 'X11: ' + where + ': the button of every lane header is a target of ' + FINGER + ' px or more')
    await pic('lanes-' + key, mode)

    // what the tiles carry, in a cell of a lane as in a list
    const four = [fx.ids.full, fx.ids.band, fx.ids.nine[3], fx.ids.nine[0]]
    const seen = await tilesIn(mode, true, four)
    t.eq([seen.placed, seen.dim, seen.texts >= 4 * 12], [[], [], true], 'X11: ' + where + ': on the tiles of the lanes (the two with everything, the filled ones in ' + COLORS[3] + ' and ' + COLORS[0] + ') the cover, the faces, the estimate and the rest lie as they do without lanes: nothing over anything, nothing outside its tile, no tile wider than its cell, and every text and icon with its contrast (' + seen.texts + ' texts, ' + seen.icons + ' icons)')
    await pic('lanes-' + key + '-tiles', mode)
    const sums = await heads('lanes ' + by)
    t.eq([sums.bad, [sums.out.doing.sum, sums.out.doing.count], [sums.out.waiting.sum, sums.out.waiting.count]], [[], ['14.5', '6/2'], ['52', '6/4']], 'X11: ' + where + ': the heads of the lists, of a fixed height there, still hold the name, the sum of the estimates, the count over its limit and the two buttons side by side')
    await until(page, () => document.getAnimations().every((a) => a.playState !== 'running'), null, 2000)
    const ground = await X(page, 'texts', '.pf-canvas[data-lanes] .pf-list-head, .pf-cell')
    const board = await X(page, 'onBoard', phone ? '.pf-lane' : '.pf-lane, .pf-lanes-btn')
    t.eq([ground.low, board.low, board.grounds >= 3, board.texts >= ids.length, board.icons >= ids.length], [[], [], true, true, true], 'X11: ' + where + ': every text of the heads and cells reaches AA (' + ground.texts + ' texts), and so do the name, the count and the arrow of every lane header' + (phone ? '' : ' and the "Group" button that says what is grouped by') + ', against every stop of the gradient of the board (' + board.texts + ' texts, ' + board.icons + ' icons)')

    // to the end of the board, by real input
    await canvasHome()
    L = await X(page, 'lanes')
    const [cx, cy] = [(L.view[0] + L.view[2]) / 2, (L.view[1] + L.view[3]) / 2]
    // (a header that is half under the heads on the way is the design: the lanes pass under them. What is looked at
    // is every header that stands whole under them when the canvas rests.)
    const met = new Set()
    const blocked = []
    let rests = 0
    const rest = (read) => {
      rests++
      for (const lane of read.lanes.filter((one) => one.whole && one.below)) {
        met.add(lane.id)
        if (!lane.hit) blocked.push(say(lane))
      }
    }
    rest(L)
    for (let step = 0; step < 40 && L.top < L.max - 1; step++) {
      await scrollBy(cx, touch ? L.view[3] - 60 : cy, Math.min(L.max - L.top + 40, touch ? L.view[3] - L.view[1] - 200 : 500))
      await X(page, 'still')
      const next = await X(page, 'lanes')
      if (next.top === L.top) break
      L = next
      rest(L)
    }
    L = await X(page, 'lanes', fx.ids.backlog)
    t.eq([L.max > 100, L.top >= L.max - 1, met.size >= ids.length / 2, blocked], [true, true, true, []], 'X11: ' + where + ': the canvas scrolls down under ' + (touch ? 'a finger' : 'the wheel') + ' to its end (' + Math.round(L.max) + ' px), the lanes passing under the heads of the lists; at each of the ' + rests + ' rests on the way every lane button that stood whole under them took a press (' + met.size + ' of the ' + ids.length + ' lanes were met so)')
    t.eq([!!L.foot, !!L.foot && L.foot.clear, !!L.foot && L.foot.whole && L.foot.hit], [true, true, true], 'X11: ' + where + ': "Card from a template", at the foot of a list, stands under the cell of the last lane and not over it, in view at the end of the board, and takes a press')
    await pic('lanes-' + key + '-end', mode)
    await press(col(fx.ids.backlog).locator(q('template-open')))
    await check('templates', 'the foot of a list in lanes ' + by + ' (' + mode + ')')
    await escape(LAYER.templates)

    // the last lane folded and opened again, then up through all the headers with the keyboard
    const fold = page.locator(q('lane') + '[data-lane="' + lastId + '"] ' + q('lane-fold'))
    const lastOf = (read) => read.lanes[read.lanes.length - 1]
    const turned = (state) => until(page, ([id, want]) => document.querySelector('[data-test="lane"][data-lane="' + id + '"] [data-test="lane-fold"]').getAttribute('aria-expanded') === want, [lastId, state])
    await press(fold)
    await turned('false')
    await X(page, 'still')
    const folded = await X(page, 'lanes')
    await pic('lanes-' + key + '-folded', mode)
    await press(fold)
    await turned('true')
    await X(page, 'still')
    const again = await X(page, 'lanes')
    t.eq([lastOf(folded).expanded, clear(lastOf(folded)), lastOf(again).expanded, clear(lastOf(again)), lastOf(again).focus], ['false', true, 'true', true, true], 'X11: ' + where + ': the last lane is folded and opened again by a press on its header: both times its button stays in view under the heads and takes the next press, and it keeps the focus')
    const walked = []
    for (let i = 0; i < ids.length + 4; i++) {
      await page.keyboard.press('Shift+Tab')
      await X(page, 'still')
      const now = await X(page, 'lanes')
      const on = now.lanes.find((lane) => lane.focus)
      if (!on) break
      walked.push(on)
      if (on.id === ids[0]) break
    }
    t.eq([walked.length, walked.filter((lane) => !clear(lane)).map(say)], [ids.length - 1, []], 'X11: ' + where + ': from there Shift+Tab goes up through the headers of all the other ' + (ids.length - 1) + ' lanes; the canvas, which stood at its end, brings each into view whole and under the heads of the lists, and a press lands on it from end to end: the heads that stick to the top cover none')

    if (!phone && key === 'label') {
      // a list collapsed to a strip goes through all the lanes: where is the name of a lane then?
      await canvasHome()
      await press(col(fx.ids.backlog).locator(q('list-collapse')))
      await until(page, (id) => document.querySelector('[data-test="list-column"][data-id="' + id + '"]').hasAttribute('data-collapsed'), fx.ids.backlog)
      await X(page, 'still')
      const strip = await X(page, 'lanes')
      const hidden = strip.lanes.filter((lane) => lane.whole && lane.below && !lane.hit)
      if (hidden.length) finding('lists.js / board.css (canvas): ' + at + ', lanes: with the first list collapsed to a strip, the left end of every lane header in view lies under the strip (' + hidden.length + ' of them: ' + say(hidden[0]) + '): a press on the arrow of a lane lands on the strip, not on the lane')
      else console.log('# ' + where + ': with the first list collapsed to a strip the lane buttons in view stay clear')
      await pic('lanes-' + key + '-strip', mode)
      await press(col(fx.ids.backlog).locator('.pf-list-open'))
      await until(page, (id) => !document.querySelector('[data-test="list-column"][data-id="' + id + '"]').hasAttribute('data-collapsed'), fx.ids.backlog)
      await X(page, 'still')
    }

    // sideways: the names of the lanes stay
    await canvasHome()
    L = await X(page, 'lanes')
    if (L.wide > 100) {
      await scrollBy(touch ? L.view[2] - 30 : cx, cy, touch ? 260 : 400, true)
      await X(page, 'still')
      const side = await X(page, 'lanes')
      const stay = side.lanes.filter((lane) => lane.whole && lane.below)
      t.eq([side.left > 50, stay.length >= 1, stay.filter((lane) => !lane.hit).map(say)], [true, true, []], 'X11: ' + where + ': the board scrolled sideways under ' + (touch ? 'a finger' : 'the wheel') + ' (' + Math.round(side.left) + ' px): the names of the lanes stay at its left edge, and each of the ' + stay.length + ' buttons in view takes a press')
      await pic('lanes-' + key + '-sideways', mode)
      await canvasHome()
    } else console.log('# ' + where + ': the five lists fit side by side, the board does not scroll sideways')

    // a layer opened from a tile of a lane
    await cardMenu(fx.ids.band)
    await check('cardMenu', 'the tile of a lane ' + by + ' (' + mode + ')')
    await press(T('card-menu-members'))
    await check('members', 'the card menu of a tile in a lane ' + by + ' (' + mode + ')')
    await pic('lanes-' + key + '-members', mode)
    await escape(LAYER.members)
    if (!phone) {
      await press(T('lanes-button'))
      await until(page, (s) => !!document.querySelector(s), LAYER.group)
      await calm()
      const pop = await X(page, 'texts', LAYER.group)
      t.eq([pop.low, pop.roots], [[], 1], 'X11: ' + where + ': every text of the popover "Group", with the grouping that is on ticked, reaches AA (' + pop.texts + ' texts)')
      if (key !== 'label') await pic('group-' + key, mode)
      await escape(LAYER.group)
    }
    await group(null)
    t.eq([(await X(page, 'lanes')).key, await X(page, 'lists')], [null, [fx.ids.backlog, fx.ids.doing, fx.ids.waiting, fx.ids.done, fx.ids.covers]], at + ': grouped by nothing again, the board is its five lists')
    await canvasHome()
  }
  // the cards selected: the mark on their tiles, the bar under the canvas, the pickers of the bar
  const PICKERS = [['selMove', 'select-move', 'move'], ['selLabels', 'select-labels', 'labels'], ['selMembers', 'select-members', 'members'], ['selDue', 'select-due', 'due']]
  const inSelect = async () => {
    const where = at + ' ' + theme
    const title = (id) => tile(id).locator(q('card-title'))
    /** One more card into the selection: Ctrl with a click at a desk; on the phone, once a card is selected, a tap. */
    const more = (id) => (touch ? title(id).tap() : title(id).click({ modifiers: ['Control'] }))
    /** The first card: on the phone that is the row "Select" of its menu. */
    const first = async (id) => {
      if (!touch) return more(id)
      await cardMenu(id)
      await press(T('card-menu-select'))
      await until(page, (s) => !document.querySelector(s), LAYER.cardMenu)
    }
    const away = async () => {
      if (!touch) await page.mouse.move(2, 2) // off the tiles: no quick-edit button shows
    }
    const barUp = () => until(page, (s) => !!document.querySelector(s) && document.querySelector(s).getAnimations().every((a) => a.playState !== 'running'), LAYER.bar)
    /**
     * Selected tiles, measured: where their parts lie and how they read (the instruments of claim 1), and their mark.
     * Two things are known of select.css and told as findings, not asserted: the tint under the ring of the tick in
     * the light theme, and the ground of the quick-edit button where that button always shows.
     */
    const marked = async (mode, ids) => {
      const seen = await tilesIn(mode, true, ids)
      const marks = await X(page, 'marks', ids)
      const off = []
      let eaten = null
      marks.forEach((mark, i) => {
        const say = (line) => off.push(called(ids[i]) + ': ' + line)
        if (!mark) return say('not on the board')
        if (!mark.selected) say('carries no mark')
        if (!(mark.ring >= 3)) say('its ring stands at ' + mark.ring + ' to 1 against the tile')
        if (!(mark.corner > 0)) say('no tick is painted in its corner')
        for (const part of mark.into) say(part[0] + ' reaches ' + part[1] + ' px into the corner of the mark')
        for (const part of mark.bitten) {
          if (!eaten) eaten = [ids[i], mark]
          finding('select.css `.pf-card[data-selected] .pf-card-edit` (select): ' + at + ': on a selected tile the quick-edit button, which always shows on a phone and is ' + r1(mark.square[2] - mark.square[0]) + ' x ' + r1(mark.square[3] - mark.square[1]) + ' px there, is given the colour of the tile as its ground, and that ground is painted over ' + part[1] + ' x ' + part[2] + ' px of the ' + part[0] + ' of ' + called(ids[i]) + ' (a tile that is not selected has no ground there)')
        }
      })
      const tinted = (line) => mode === 'light' && line.startsWith(called(fx.ids.band) + ': card-done icon ')
      for (const line of seen.dim.filter(tinted)) finding('select.css `--pf-accent-soft` under the tick (select): light theme: on the tint of a selected tile the ring of the tick of a card that is not done stands at ' + line.split(' ').pop() + ' to 1 (3 to 1 is what a sign needs, and what it has on a tile that is not selected)')
      return { seen, off, eaten, placed: seen.placed.filter((line) => !(touch && / over quick-edit$/.test(line))), dim: seen.dim.filter((line) => !tinted(line)) }
    }
    const free = await X(page, 'canvasBox')

    // ---- eleven cards selected, by real input ----
    if (touch) {
      await cardMenu(fx.ids.full)
      const menu = await check('cardMenu', 'the tile with everything, to select it', 'select-card-menu')
      if (menu) t.ok(menu.names.includes('card-menu-select'), 'X11: ' + at + ': on the phone the card menu of the tile with everything has the row "Select" beside the rows of the other extras', JSON.stringify(menu.names))
      await press(T('card-menu-select'))
      await until(page, (s) => !document.querySelector(s), LAYER.cardMenu)
      for (const id of [fx.ids.band, ...fx.ids.nine]) await more(id)
    } else {
      await more(fx.ids.nine[0])
      await page.keyboard.press('Control+a')
      await until(page, () => window.__x.selected().length >= 9)
      for (const id of [fx.ids.full, fx.ids.band]) if (!(await X(page, 'selected')).includes(id)) await more(id)
      await away()
    }
    const chosen = await until(page, (ids) => ids.every((id) => window.__x.selected().includes(id)), dressed)
    await barUp()
    await canvasHome()

    // ---- the bar ----
    const bar = await check('bar', touch ? 'the row "Select" of a card menu and a tap on ten more tiles' : 'Ctrl with a click, Ctrl+A in the list of the covers, and Ctrl with a click on two more tiles', 'select-bar')
    const dock = await X(page, 'dock')
    const barText = await X(page, 'texts', LAYER.bar)
    const WANT = ['select-move', 'select-labels', 'select-members', 'select-due', 'select-done', 'select-archive', 'select-clear']
    t.eq([chosen, !!bar && WANT.filter((name) => !bar.names.includes(name)), !!dock && /\d/.test(dock.count), !!dock && dock.canvas[3] <= dock.bar[1] + 0.5 && dock.canvas[3] < free[3] - 20], [true, [], true, true], 'X11: ' + where + ': the two tiles with everything and the nine filled ones are selected: the bar says how many, stands under the canvas, which ends above it (no list lies behind it), and offers "Move…", "Labels…", "Members…", "Due date…", the done button, "Archive" and "Clear"')

    // ---- claim 1 again, on selected tiles ----
    const one = await marked(theme, dressed)
    t.eq([one.placed, one.off], [[], []], 'X11: ' + where + ': selected, each of those eleven tiles carries the mark (a ring that stands out 3 to 1 against the tile, a tick painted in its lower right corner), and still no two of its parts lie over one another, none leaves the tile, no tile is wider than its list, and no face, badge or chip reaches into the corner of the mark' + (touch ? ' (but for the ground of the quick-edit button: a finding)' : ''))
    t.eq([one.dim, barText.low, barText.roots], [[], [], 1], 'X11: ' + where + ': on the tint of a selected tile and on each of the nine fills every text and icon keeps the contrast it needs (' + one.seen.texts + ' texts, ' + one.seen.icons + ' icons' + (theme === 'light' ? '; but for the ring of the tick on the tint: a finding' : '') + '), and every text of the bar reaches AA (' + barText.texts + ' texts)')
    await pic('select-covers')
    if (one.eaten) {
      await X(page, 'marks', [one.eaten[0]]) // (brings it into view)
      await pic('select-quick-edit')
    }
    await canvasHome()
    await pic('select-tiles')

    // ---- claim 3 again: the pickers of the bar ----
    for (const [key, button, name] of PICKERS) {
      await press(T(button))
      const seen = await check(key, 'its button in the bar', 'select-' + name)
      if (!seen) continue
      const read = await X(page, 'texts', LAYER[key])
      const from = await T(button).boundingBox()
      const boards = key === 'selMove' ? await T('select-move-board').locator('option').allTextContents() : null
      t.eq([read.low, read.roots, seen.rect[3] <= from.y + 0.5, !boards || boards.some((name) => name.includes('Second board'))], [[], 1, true, true], 'X11: ' + where + ': ' + WORDS[key] + ' stands above its button, which stays in view, and every text of it reaches AA (' + read.texts + ' texts)' + (boards ? '; the second board of the workspace is among the boards it offers' : ''))
      await scrollAll(key, 'the bar')
      await press(T(button))
      await until(page, (s) => !document.querySelector(s), LAYER[key])
    }

    // ---- from the card menu of a selected card ----
    await cardMenu(fx.ids.band)
    const menu2 = await check('cardMenu', 'a selected tile, while the bar is up')
    await press(T('card-menu-selected'))
    await until(page, (s) => !document.querySelector(s), LAYER.cardMenu)
    await X(page, 'frames', 2)
    const on = await X(page, 'focus')
    t.eq([!!menu2 && ['card-menu-select', 'card-menu-selected'].filter((name) => !menu2.names.includes(name)), touch || on === 'select-move'], [[], true], 'X11: ' + where + ': the card menu of a selected tile has the two rows of selecting among the rows of the extras; the second, "… cards selected…", closes the menu' + (touch ? '' : ' and takes the keyboard to the first action of the bar'))
    await away()

    // ---- claim 5 again: in lanes, with the cards still selected ----
    const pair = [fx.ids.full, fx.ids.band]
    await group('label')
    const cells = await marked(theme, pair)
    await canvasHome()
    const L = await X(page, 'lanes')
    const dockL = await X(page, 'dock')
    const kept = await X(page, 'selected')
    const held = L.lanes.filter((lane) => lane.whole && !(lane.below && lane.hit)).map((lane) => lane.name + (lane.over ? ' under ' + lane.over : ' behind the heads'))
    t.eq([L.key, pair.filter((id) => !kept.includes(id)), cells.placed, cells.off, held, !!dockL && L.view[3] <= dockL.bar[1] + 0.5 && dockL.bar[3] <= dockL.window[1] + 0.5], ['label', [], [], [], [], true], 'X11: ' + where + ': drawn in lanes by label with the cards still selected: the two tiles with everything keep their mark in their cells, with nothing over anything; the canvas with its lanes ends above the bar, and the button of each of the ' + L.lanes.filter((lane) => lane.whole).length + ' lane headers in view takes a press')
    await pic('select-lanes')
    await group(null)
    await canvasHome()

    // ---- claim 4 again: the dialog of a selected card (a plain click opens it at a desk; on the phone a tap selects) ----
    if (!touch) {
      await title(fx.ids.full).click()
      await check('dialog', 'a selected tile, by a plain click, while the bar is up', 'select-dialog')
      await escape(LAYER.dialog)
      await away()
    }

    // ---- the other theme ----
    await page.emulateMedia({ colorScheme: other })
    await until(page, (mode) => window.__x.theme() === mode, other)
    await X(page, 'frames', 2)
    const two = await marked(other, dressed)
    await pic('select-covers', other)
    await canvasHome()
    await barUp()
    const barText2 = await X(page, 'texts', LAYER.bar)
    const dim = []
    let count = barText2.texts
    for (const [key, button, name] of PICKERS) {
      await press(T(button))
      await until(page, (s) => !!document.querySelector(s), LAYER[key])
      await calm()
      const read = await X(page, 'texts', LAYER[key])
      count += read.texts
      for (const line of read.low) dim.push(WORDS[key] + ': ' + line.join(' '))
      if (read.roots !== 1) dim.push(WORDS[key] + ': not on show')
      await pic('select-' + name, other)
      await press(T(button))
      await until(page, (s) => !document.querySelector(s), LAYER[key])
    }
    t.eq([two.placed, two.off, two.dim, barText2.low, dim], [[], [], [], [], []], 'X11: ' + at + ' ' + other + ': in the other theme too: the eleven selected tiles carry their mark with nothing over anything and every text and icon at its contrast (' + two.seen.texts + ' texts, ' + two.seen.icons + ' icons' + (other === 'light' ? '; but for the ring of the tick on the tint: a finding' : '') + '), and every text of the bar and of its four pickers reaches AA (' + count + ' texts)')

    // ---- the phone turned on its side: 360 px of height for the top bar, the canvas, the bar and a picker ----
    if (phone) {
      await page.setViewportSize({ width: height, height: width })
      await X(page, 'frames', 3)
      await barUp()
      const turned = height + ' x ' + width
      const low = await X(page, 'layer', LAYER.bar)
      const side = await X(page, 'dock')
      await shot(page, height + 'x' + width + '-' + other + '-select-bar')
      const left = r1(side.canvas[3] - side.canvas[1])
      if (left < 120) finding('select.css `.pf-sel-dock` (select), with the banner of a page that is not connected to its file: ' + turned + ' (the phone on its side): with cards selected the canvas is ' + left + ' px tall: the bar is ' + r1(side.bar[3] - side.bar[1]) + ' px tall there (its count, its actions and "Clear" in rows of their own) and ' + r1(side.window[1] - side.bar[3]) + ' px under it are kept for toasts; no card of the board can be seen, the selected ones neither')
      const wrong = []
      for (const [key, button, name] of PICKERS) {
        const from = await T(button).boundingBox()
        await press(T(button))
        if (!(await until(page, (s) => !!document.querySelector(s), LAYER[key]))) {
          wrong.push(WORDS[key] + ' does not open')
          continue
        }
        await calm()
        const seen = await X(page, 'layer', LAYER[key])
        if (!seen.inside) wrong.push(WORDS[key] + ' leaves the window: ' + JSON.stringify(seen.rect))
        for (const line of seen.covered) wrong.push(WORDS[key] + ': ' + line)
        if (seen.rect[3] > from.y + 0.5) console.log('# ' + turned + ': ' + WORDS[key] + ' ' + JSON.stringify(seen.rect) + ' lies over its own button (its top at ' + r1(from.y) + '): there is not the room above it; Escape or a tap beside it closes it')
        await shot(page, height + 'x' + width + '-' + other + '-select-' + name)
        await scrollAll(key, 'the bar, the phone on its side')
        await escape(LAYER[key])
      }
      t.eq([low.inside, low.covered, wrong], [true, [], []], 'X11: ' + turned + ' (the phone on its side): the bar of the selected cards and each of its four pickers lie inside the window, with nothing over one of their controls')
      await page.setViewportSize({ width, height })
      await X(page, 'frames', 3)
      await barUp()
    }

    // ---- a toast of another extra while the bar is up: one of the two cards repeats, so its next card is made, and
    // the dates say so in a toast that is taller than the bar's own (whose place it takes) ----
    await press(T('select-clear'))
    await until(page, () => !window.__x.dock())
    const back = await X(page, 'canvasBox')
    await first(fx.ids.repeat)
    await more(fx.ids.plain)
    await away()
    await until(page, () => window.__x.selected().length === 2)
    await barUp()
    await press(T('select-done'))
    await until(page, () => window.__x.toasts().some((toast) => /next one is due/.test(toast[1])))
    await calm()
    await X(page, 'frames', 3)
    const said = (await X(page, 'toasts')).map((line) => line[1])
    const after = await X(page, 'layer', LAYER.bar)
    const dockT = await X(page, 'dock')
    console.log('# ' + at + ' ' + other + ': "Mark done" for two selected cards, one of which repeats, says: ' + said.join(' / ') + '; the bar ' + JSON.stringify(dockT.bar) + ', the toasts ' + JSON.stringify(dockT.toasts))
    t.eq([back[3] === free[3], said.some((line) => /next one is due/.test(line)), after.inside, after.covered, after.under, dockT.toasts.every((r) => r[1] >= dockT.bar[3] - 0.5 && r[0] >= -0.5 && r[2] <= dockT.window[0] + 0.5 && r[3] <= dockT.window[1] + 0.5)], [true, true, true, [], [], true], 'X11: ' + at + ' ' + other + ': "Clear" gives the canvas its height back; with two cards selected again, one of which repeats, "Mark done" is answered by the toast of the dates for the next card: it stands under the bar, inside the window, and over none of the controls of the bar')
    await pic('select-toast', other)
    await press(T('select-due'))
    const due = await check('selDue', 'the bar, while that toast stands under it')
    if (due) t.eq(due.under, [], 'X11: ' + at + ' ' + other + ': and no control of "Due date…", opened then, lies under the toast')
    await pic('select-toast-due', other)
    await escape(LAYER.selDue)
  }

  // the colours of the layers, in the theme that is on
  const other = theme === 'dark' ? 'light' : 'dark'
  const paint = async (mode) => {
    // (called with the board on show and nothing open)
    const lists = await X(page, 'texts', '.pf-list')
    t.eq(lists.low, [], 'X11: ' + at + ' ' + mode + ': every text of the five lists, with all the extras on their tiles, in their heads and feet, reaches AA against what is behind it (' + lists.texts + ' texts)')
    await cardMenu(fx.ids.full)
    await press(T('card-menu-members'))
    await until(page, (s) => !!document.querySelector(s), LAYER.members)
    await calm()
    const members = await X(page, 'texts', LAYER.members)
    await press(T('member-manage'))
    await until(page, (s) => !!document.querySelector(s), LAYER.sheet)
    await calm()
    const sheet = await X(page, 'texts', LAYER.sheet)
    if (mode !== theme) await pic('members-sheet', mode)
    await escape(LAYER.sheet)
    await cardMenu(fx.ids.full)
    await press(T('card-menu-due'))
    await until(page, (s) => !!document.querySelector(s), LAYER.dates)
    await calm()
    const dates = await X(page, 'texts', LAYER.dates)
    if (mode !== theme) await pic('dates', mode)
    await escape(LAYER.dates)
    await cardMenu(fx.ids.band)
    await press(T('card-menu-cover'))
    await until(page, (s) => !!document.querySelector(s), LAYER.cover)
    await calm()
    const cover = await X(page, 'texts', LAYER.cover)
    await escape(LAYER.cover)
    await press(col(fx.ids.backlog).locator(q('template-open')))
    await until(page, (s) => !!document.querySelector(s), LAYER.templates)
    await calm()
    const templates = await X(page, 'texts', LAYER.templates)
    if (mode !== theme) await pic('templates', mode)
    await escape(LAYER.templates)
    await press(col(fx.ids.doing).locator(q('list-menu')))
    await until(page, (s) => !!document.querySelector(s), LAYER.listMenu)
    await press(T('list-menu-estimate-unit'))
    await until(page, (s) => !!document.querySelector(s), LAYER.unit)
    await calm()
    const unit = await X(page, 'texts', LAYER.unit)
    await escape(LAYER.unit)
    await press(tile(fx.ids.full).locator(q('card-title')))
    await until(page, (s) => !!document.querySelector(s), LAYER.dialog)
    await calm()
    const dialog = await X(page, 'texts', LAYER.dialog)
    if (mode !== theme) await pic('dialog', mode)
    await escape(LAYER.dialog)
    const low = [['the member picker', members], ['the sheet "Members"', sheet], ['"Dates"', dates], ['the cover picker', cover], ['the template picker', templates], ['the estimate unit', unit], ['the card dialog', dialog]].flatMap(([name, read]) => read.low.map((line) => name + ': ' + line.join(' ')))
    const count = [members, sheet, dates, cover, templates, unit, dialog].reduce((sum, read) => sum + read.texts, 0)
    t.eq([low, [members, sheet, dates, cover, templates, unit, dialog].map((read) => read.roots)], [[], [1, 1, 1, 1, 1, 1, 1]], 'X11: ' + at + ' ' + mode + ': every text of the member picker, the sheet "Members", "Dates", the cover picker, the template picker, the estimate unit and the card dialog with its comments reaches AA (' + count + ' texts)')
  }

  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 5 && document.querySelectorAll('[data-test="card-tile"]').length >= 28)
  await X(page, 'frames', 2)
  t.eq([await X(page, 'theme'), await X(page, 'lists')], [theme, [fx.ids.backlog, fx.ids.doing, fx.ids.waiting, fx.ids.done, fx.ids.covers]], at + ': the board with every extra on it opens in the ' + theme + ' theme, its five lists in a row' + own)
  if (phone) t.eq(await X(page, 'coarse'), [true, true], 'X11: ' + at + ': the window is a phone to the page (a coarse pointer that does not hover), so what is measured here is what a finger gets' + own)
  if (part === 'lanes') {
    // ---- claim 5: the board in lanes: by label in one theme, by member in the other ----
    await inLanes('label', theme)
    if (!touch) await page.mouse.move(2, height - 2) // off the tiles: no quick-edit button shows
    await page.emulateMedia({ colorScheme: other })
    await until(page, (mode) => window.__x.theme() === mode, other)
    await X(page, 'frames', 2)
    await inLanes('member', other)
    return page
  }
  if (part === 'select') {
    // ---- claim 6: several cards selected ----
    await inSelect()
    return page
  }
  await pic('board')
  if (!touch) console.log('# ' + at + ': cards that are not done, and those of them whose tick shows a check mark: ' + JSON.stringify(await X(page, 'ticks')))

  // ---- claim 1: the tiles ----
  const first = await tilesIn(theme, true)
  const EVERYTHING = ['template flag', 'label 1', 'label 2', 'label 3', 'title line 1', 'title line 2', 'number', 'card-due', 'card-repeat', 'comments-badge', 'card-desc', 'card-checks', 'card-estimate', 'face 1', 'face 2', 'face 3', 'face 4', 'tick']
  t.eq([EVERYTHING.filter((name) => !first.seen[0].look.parts.includes(name)), EVERYTHING.concat('cover').filter((name) => !first.seen[1].look.parts.includes(name))], [[], []], 'X11: ' + at + ': the two tiles with everything hold it all: the template flag, three labels, a title of two lines or more, the dates with the repeat mark, the comments, the description, the checklist, the estimate, three faces and "+2", the number and the tick; the second one a band as well')
  t.eq(first.placed, [], 'X11: ' + at + ' ' + theme + ': on the two tiles with everything and on the nine filled tiles no two parts lie over one another, none leaves its tile, and no tile is wider than its list')
  t.eq(first.dim, [], 'X11: ' + at + ' ' + theme + ': every text and icon of those tiles has the contrast it needs, on each of the nine colours (' + first.texts + ' texts at 4.5 to 1, ' + first.icons + ' icons at 3 to 1)')
  t.ok(first.texts >= 11 * 12 && first.icons >= 11 * 7, at + ': and all of it was in view to be measured', first.texts + ' texts, ' + first.icons + ' icons')
  await pic('covers')
  if (!touch) {
    // with the pointer over a tile its quick-edit button shows: one more part, drawn over the corner
    for (const [id, name] of [[fx.ids.full, 'filled'], [fx.ids.band, 'banded'], [fx.ids.nine[3], 'red']]) {
      await tile(id).scrollIntoViewIfNeeded()
      await tile(id).hover()
      await until(page, (cardId) => getComputedStyle(document.querySelector('[data-test="card-tile"][data-id="' + cardId + '"] [data-test="card-menu"]')).opacity === '1', id)
      const hovered = await X(page, 'tile', id)
      const read = await X(page, 'read', id)
      t.ok(hovered.parts.includes('quick-edit'), at + ': with the pointer over the ' + name + ' tile its quick-edit button shows', JSON.stringify(hovered.parts))
      for (const pair of hovered.over) finding('lists.js / board.css (canvas): ' + at + ', pointer over the ' + name + ' tile: ' + pair)
      t.eq([hovered.over.filter((pair) => !/quick-edit/.test(pair)), hovered.out], [[], []], 'X11: ' + at + ' ' + theme + ': with the pointer over the ' + name + ' tile nothing but the quick-edit button lies over another part, and nothing leaves the tile')
      t.eq(read.low, [], 'X11: ' + at + ' ' + theme + ': and the button, like everything else on the ' + name + ' tile, has the contrast it needs (' + read.icons + ' icons)')
      if (id === fx.ids.full) await pic('tile-hover')
    }
    await page.mouse.move(2, height - 2)
  }
  await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
  await X(page, 'frames', 2)

  // ---- claim 2: the heads of the lists, without a filter and with one ----
  /** On the phone the board itself is held to the rule of the targets as its layers are: its bar, the heads of its lists, its tiles. */
  const ground = async (state) => {
    const seen = await X(page, 'layer', q('board-screen'))
    t.eq([seen.controls > 30, Array.from(new Set(seen.tight.map((c) => c.name + ' ' + c.size)))], [true, []], 'X11: ' + at + ': ' + state + ', every control of the board itself (its bar, the heads of its lists, its tiles and what they carry) is a target of ' + FINGER + ' px or more each way')
  }
  if (phone) await ground('with no filter')
  const open0 = await heads('no filter')
  t.eq([open0.bad, open0.out.doing.parts, [open0.out.doing.sum, open0.out.doing.count, open0.out.doing.limit], [open0.out.waiting.sum, open0.out.waiting.count]], [[], ['name', 'sum', 'count', 'collapse', 'menu'], ['14.5', '6/2', 'true'], ['52', '6/4']], 'X11: ' + at + ': in the head of a list with a limit and a sum, the name, the sum, the count over its limit and the two buttons lie side by side: none over another, none outside the head')
  if (phone) await press(T('filter-open'))
  else await T('filter-text').click()
  await page.keyboard.type(WORD)
  await until(page, () => window.__x.counts().includes('1 of 6'))
  await X(page, 'frames', 2)
  const filtered = await heads('the filter "' + WORD + '"')
  t.eq([filtered.bad, [filtered.out.doing.sum, filtered.out.doing.count], [filtered.out.waiting.sum, filtered.out.waiting.count], filtered.out.backlog.count], [[], ['1', '1 of 6'], ['21', '1 of 6'], '0 of 5'], 'X11: ' + at + ': under a filter the head shows the sum of the cards in view and "1 of 6", and still nothing lies over anything or leaves the head')
  for (const key of ['doing', 'waiting']) if (filtered.out[key].cut && filtered.out[key].need < 140) finding('lists.js / board.css (canvas): ' + at + ', filter "' + WORD + '": the list name "' + filtered.out[key].name + '" reads "' + filtered.out[key].shows + '" (needs ' + filtered.out[key].need + ' px, has ' + filtered.out[key].has + ') beside the sum "' + filtered.out[key].sum + '" and "' + filtered.out[key].count + '"')
  if (phone) await ground('with the filter open and a word in it')
  await col(fx.ids.doing).scrollIntoViewIfNeeded()
  await pic('filter')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  await until(page, () => window.__x.counts().includes('6/2'))
  if (phone) await until(page, () => !document.querySelector('.pf-filter[data-open]'))
  await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
  await X(page, 'frames', 2)

  // ---- claim 3: the layers ----

  // from the card menu, and at a desk from the tile itself by its keys
  await cardMenu(fx.ids.full)
  const menu = await check('cardMenu', 'the quick-edit button of the tile', 'card-menu')
  if (menu) t.eq(['card-menu-members', 'card-menu-due', 'card-menu-cover', 'card-menu-template'].filter((name) => !menu.names.includes(name)), [], 'X11: ' + at + ': the card menu of the tile with everything has the rows of the extras among its own: "Members…", "Dates…", "Cover…" and the template row')
  await press(T('card-menu-members'))
  await check('members', 'the card menu', 'members-picker')
  await scrollAll('members', 'the card menu')
  if (!touch) {
    await escape(LAYER.members)
    await page.keyboard.press('m')
    await check('members', 'the tile, with the key m')
  }
  await press(T('member-manage'))
  await check('sheet', '"Manage members…" of the picker', 'members-sheet')
  await scrollAll('sheet', 'the picker')
  await escape(LAYER.sheet)

  await cardMenu(fx.ids.full)
  await press(T('card-menu-due'))
  await check('dates', 'the card menu', 'dates')
  if (!touch) {
    await escape(LAYER.dates)
    await page.keyboard.press('d')
    await check('dates', 'the tile, with the key d')
  }
  await escape(LAYER.dates)

  await cardMenu(fx.ids.band)
  await press(T('card-menu-cover'))
  await check('cover', 'the card menu', 'cover')
  await escape(LAYER.cover)

  // from the menu of a list, and from its foot
  await press(col(fx.ids.doing).locator(q('list-menu')))
  await until(page, (s) => !!document.querySelector(s), LAYER.listMenu)
  await calm()
  await check('listMenu', 'the button of the list', 'list-menu')
  await press(T('list-menu-estimate-unit'))
  await check('unit', 'the list menu', 'unit')
  await escape(LAYER.unit)
  await press(col(fx.ids.backlog).locator(q('template-open')))
  await check('templates', 'the foot of a list', 'templates')
  const rows = await scrollAll('templates', 'the foot of a list')
  if (height < 1000) t.ok(rows >= 1, at + ': with thirteen templates on two boards the picker has more rows than it shows at once')
  else console.log('# ' + at + ': the template picker shows its thirteen templates at once (' + rows + ' boxes of it scroll)')
  await pic('templates-end')
  await escape(LAYER.templates)

  // ---- claim 4, and the layers again: from the card dialog ----
  await press(tile(fx.ids.full).locator(q('card-title')))
  await until(page, (s) => !!document.querySelector(s), LAYER.dialog)
  await calm()
  await check('dialog', 'the tile', 'dialog')
  const dlg = await X(page, 'dialog')
  const above = (a, b) => !!dlg.where[a] && !!dlg.where[b] && dlg.where[a][3] <= dlg.where[b][1] + 1
  const reads = (a, b) => !!dlg.where[a] && !!dlg.where[b] && dlg.order.indexOf(a) < dlg.order.indexOf(b) && (dlg.where[a][1] < dlg.where[b][1] - 4 || (Math.abs(dlg.where[a][1] - dlg.where[b][1]) <= 4 && dlg.where[a][0] < dlg.where[b][0]))
  const chain = (names, rule) => names.slice(1).map((name, i) => (rule(names[i], name) ? null : names[i] + ' before ' + name)).filter(Boolean)
  t.eq([dlg.id, dlg.sideways, dlg.wider, dlg.comments], [fx.ids.full, [], [false, false], [20, true]], 'X11: ' + at + ': the dialog of the card with everything holds all of it between its two sides: nothing reaches out of the window and nothing makes it scroll sideways; of its 23 comments it shows 20 and the button for the older ones')
  t.eq([chain(['cover-band', 'template-notice', 'dialog-title', 'dialog-labels'], above), chain(['dialog-labels', 'members-value', 'dialog-due', 'estimate-input'], reads), chain(['estimate-input', 'dialog-desc', 'dialog-check-list', 'comments'], above), chain(['dialog-act-labels', 'dialog-act-members', 'dialog-act-due', 'dialog-act-cover', 'dialog-act-move'], reads), chain(['dialog-act-move', 'dialog-act-template-stop', 'dialog-act-archive'], reads)], [[], [], [], [], []], 'X11: ' + at + ': the dialog reads in a sensible order: the cover, the notice of the template, the title; the boxes Labels, Members, Dates, Estimate; the description, the checklist, the comments; the actions Labels, Members, Dates, Cover, Move, then the template switch, and Archive last')
  if (phone) t.ok(above('comments', 'dialog-act-labels') && dlg.max > height, 'X11: ' + at + ': on the phone the actions come under everything the card holds, in a sheet that is several screens long', JSON.stringify([dlg.where.comments, dlg.where['dialog-act-labels'], dlg.max]))

  // the pickers from the boxes at the top of the dialog
  await press(T('members-value'))
  await check('members', 'the box "Members" of the dialog', 'dialog-members')
  await escape(LAYER.members)
  await press(T('dialog-due'))
  await check('dates', 'the box "Dates" of the dialog', 'dialog-dates')
  await escape(LAYER.dates)

  // the thread of comments: the field for a new one opened, and the older ones brought in
  await press(T('comments-open'))
  await until(page, () => !!window.__x.inView('comments-input'))
  await page.keyboard.type('A word on this')
  const writing = await check('dialog', 'the tile, with a new comment being written', 'dialog-comment')
  if (writing) t.eq(['comments-input', 'comments-post', 'comments-cancel'].filter((name) => !writing.names.includes(name)), [], at + ': the field for a new comment is open, with its two buttons')
  await press(T('comments-cancel'))
  await until(page, () => !window.__x.inView('comments-input') && !!window.__x.inView('comments-discard'))
  const kept = await check('dialog', 'the tile, with what was written kept as a draft', 'dialog-draft')
  if (kept) t.eq(['comments-resume', 'comments-discard'].filter((name) => !kept.names.includes(name)), [], at + ': the text that was left is kept, with "Keep writing" and "Discard" beside it')
  await press(T('comments-discard'))
  await until(page, () => !window.__x.inView('comments-discard'))
  await press(T('comments-older'))
  await until(page, () => window.__x.dialog().comments[0] === 23)
  t.eq((await X(page, 'dialog')).comments, [23, false], 'X11: ' + at + ': "Show older comments" brings the rest of the thread: all 23 comments are in the sheet')

  // every control of the dialog, from its top to its end, by real scrolling
  const reached = new Set()
  let sweep = await X(page, 'reach', LAYER.dialog)
  for (let step = 0; step < 16 && sweep.top > 0; step++) {
    await scrollBy(sweep.x, touch ? 120 : sweep.y, -Math.min(sweep.top + 40, touch ? height - 240 : 600))
    sweep = await X(page, 'reach', LAYER.dialog)
  }
  const names = sweep.names
  for (let step = 0; step < 40; step++) {
    sweep.hit.forEach((i) => reached.add(i))
    if (sweep.top >= sweep.max - 1) break
    await scrollBy(sweep.x, touch ? height - 80 : sweep.y, Math.min(sweep.max - sweep.top + 40, touch ? height - 240 : height - 160))
    const next = await X(page, 'reach', LAYER.dialog)
    if (next.top === sweep.top) break
    sweep = next
  }
  t.eq([names.filter((name, i) => !reached.has(i)), sweep.top >= sweep.max - 1, sweep.names.length === names.length, names.length > 70], [[], true, true, true], 'X11: ' + at + ': every one of the ' + names.length + ' controls of the dialog can be reached by scrolling it under ' + (touch ? 'a finger' : 'the wheel') + ', from the title to "Archive": none is pushed out, none lies under another')
  tall.push(at + ': dialog (itself)')
  await pic('dialog-end')

  // the pickers from the actions, which on the phone are at the very end of the sheet
  await press(T('dialog-act-members'))
  await check('members', 'the action "Members" of the dialog', phone ? 'dialog-act-members' : null)
  await escape(LAYER.members)
  await press(T('dialog-act-due'))
  await check('dates', 'the action "Dates" of the dialog', phone ? 'dialog-act-dates' : null)
  await escape(LAYER.dates)
  await press(T('dialog-act-cover'))
  await check('cover', 'the action "Cover" of the dialog', 'dialog-cover')
  await escape(LAYER.cover)

  // A toast while the dialog is open: the sheet ends above it. (The last comment on show is deleted, which is said
  // in a toast with Undo; from there it is a short way to the end of the sheet, and Undo brings the comment back.)
  await T('comments-delete').last().scrollIntoViewIfNeeded()
  await press(T('comments-delete').last())
  await until(page, () => window.__x.toasts().some((toast) => toast[1] === 'Comment deleted'))
  await check('toast', '"Delete" of a comment')
  let end = await X(page, 'reach', LAYER.dialog)
  for (let step = 0; step < 8 && end.top < end.max - 1; step++) {
    await scrollBy(end.x, touch ? height - 160 : end.y, Math.min(end.max - end.top + 40, touch ? height - 320 : 600))
    const next = await X(page, 'reach', LAYER.dialog)
    if (next.top === end.top) break
    end = next
  }
  await calm()
  end = await X(page, 'reach', LAYER.dialog)
  t.eq([end.toasts, end.under, end.top >= end.max - 1, end.lowest[1], end.lowest[2] <= end.lowest[3]], [1, [], true, true, true], 'X11: ' + at + ': with the toast "Comment deleted" up, the dialog scrolled to its end shows its lowest control (' + end.lowest[0] + ') whole and above the toast: nothing of the sheet that can be seen lies under it')
  await pic('dialog-toast')
  // The general rule makes the button that closes a toast 40 px each way; a line of board.css lets it take the room
  // of its 28 px, so that no toast is higher or narrower for it. A toast is read as soon as it is up (one without
  // "Undo" stays for four seconds; its rise moves it and does not size it) and judged alone: one of a line without
  // "Undo", the lowest a toast is, here; one of several lines with "Undo" further down.
  const lean = (toasts, which) =>
    t.eq(
      [
        toasts.length,
        toasts.filter((toast) => Math.abs(toast.high - toast.needs) > 0.5).map((toast) => toast.says + ': ' + toast.high + ' px high, ' + toast.needs + ' px is what its words and its "Undo" need'),
        toasts.filter((toast) => toast.shut[0] < FINGER || toast.shut[1] < FINGER || !toast.inside || !toast.clear).map((toast) => toast.says + ': ' + JSON.stringify(toast)),
      ],
      [1, [], []],
      'X11: ' + at + ': the button that closes a toast is a target of ' + FINGER + ' px that takes no room for it: ' + which + ' is as high as its words and its "Undo" make it, the button ends inside the toast and reaches neither the words nor "Undo"',
    )
  await press(T('toast-action').last())
  await until(page, () => window.__x.toasts().some((toast) => /^Undone/.test(toast[1])))
  if (phone) lean((await X(page, 'toastRoom')).filter((toast) => /^Undone/.test(toast.says)), 'the toast of one line without "Undo" ("Undone: Delete comment")')
  await escape(LAYER.dialog)

  // the sheet "Members" from the menu of the app
  await press(T('app-menu'))
  await press(T('menu-members'))
  await check('sheet', 'the menu of the app')
  await escape(LAYER.sheet)

  if (phone) {
    // A card made from the template, from its menu: that is said in a toast with Undo, which stays for seven
    // seconds and here quotes a long title. Whoever opens another card meanwhile and taps its "Members" gets a
    // picker that hangs down to where the toast is.
    await cardMenu(fx.ids.full)
    await press(T('card-menu-template-create'))
    await until(page, () => window.__x.toasts().some((toast) => /created from template/.test(toast[1])) && document.querySelectorAll('[data-test="card-tile"]').length === 29)
    await calm()
    lean((await X(page, 'toastRoom')).filter((toast) => toast.action), 'the toast of several lines with "Undo" (a card made from a template)')
    await check('toast', '"Create card from template"', 'toast-template')
    await press(tile(fx.ids.plain).locator(q('card-title')))
    await until(page, (s) => !!document.querySelector(s), LAYER.dialog)
    await press(T('members-value'))
    await until(page, (s) => !!document.querySelector(s), LAYER.members)
    await calm()
    const both = await X(page, 'layer', LAYER.members)
    await pic('members-toast')
    if (both.toasts.length && both.under.length) finding('popover.js (layers): ' + at + ': a card is made from a template (a toast with Undo, at ' + JSON.stringify(both.toasts[both.toasts.length - 1]) + '), then another card is opened and its "Members" tapped: the picker (' + JSON.stringify(both.rect) + ') has ' + both.under.join(', ') + ' under the toast. A sheet ends above a toast, a popover does not')
    else console.log('# ' + at + ': the toast (' + JSON.stringify(both.toasts) + ') and the member picker (' + JSON.stringify(both.rect) + ') did not meet')
    await escape(LAYER.members)
    await escape(LAYER.dialog)
    // Undo takes the new card back
    if (await T('toast-action').count()) await press(T('toast-action').last())
    else if (width > 480) await press(T('undo'))
    else {
      // (at 480 px and under, Undo is the first row of the "⋯" menu: tests/browser/m8-shell.test.mjs)
      await press(T('app-menu'))
      await press(T('menu-undo'))
    }
    await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length === 28)

    // A cover chosen from the action at the very end of a long sheet puts a band across its top: the picker and
    // the button it hangs on stay where the finger is (the one case of something pushed out, mended in round r4b).
    await press(tile(fx.ids.plain).locator(q('card-title')))
    await until(page, (s) => !!document.querySelector(s), LAYER.dialog)
    await press(T('dialog-act-cover'))
    await until(page, (s) => !!document.querySelector(s), LAYER.cover)
    await calm()
    await press(page.locator(q('cover-color') + '[data-color="red"]'))
    await until(page, () => (window.__x.inView('cover-band') || [0, 0])[1] >= 48)
    await calm()
    await X(page, 'frames', 2)
    const picker = await X(page, 'layer', LAYER.cover)
    t.eq([picker.inside, picker.covered, (await X(page, 'inView', 'dialog-act-cover'))[0]], [true, [], true], 'X11: ' + at + ': a colour chosen from "Cover", the action at the end of the sheet, puts the band across its top: the picker is still inside the window and the button it hangs on still in view')
    await pic('dialog-cover-chosen')
    await press(T('cover-remove'))
    await until(page, () => (window.__x.inView('cover-band') || [0, 0])[1] < 1)
    if (await page.locator(LAYER.cover).count()) await escape(LAYER.cover)
    await escape(LAYER.dialog)
  }

  // ---- the other theme: the colours of it all ----
  await paint(theme)
  if (!touch) await page.mouse.move(2, height - 2) // off the tiles: no quick-edit button shows
  await page.emulateMedia({ colorScheme: other })
  await until(page, (mode) => window.__x.theme() === mode, other)
  await X(page, 'frames', 2)
  await pic('board', other)
  const second = await tilesIn(other, true)
  t.eq([second.placed, second.dim], [[], []], 'X11: ' + at + ' ' + other + ': in the other theme too: on the tiles with everything and the nine filled ones nothing overlaps or leaves its tile, and every text and icon has its contrast on each of the nine colours (' + second.texts + ' texts, ' + second.icons + ' icons)')
  await pic('covers', other)
  await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
  await X(page, 'frames', 2)
  await paint(other)

  // ---- the phone turned on its side: now the pickers are taller than the window ----
  if (phone) {
    await page.setViewportSize({ width: height, height: width })
    await X(page, 'frames', 3)
    const turned = height + ' x ' + width
    await cardMenu(fx.ids.full)
    const low = await X(page, 'layer', LAYER.cardMenu)
    t.eq([low.inside, low.taller, low.covered], [true, true, []], 'X11: ' + turned + ' (the phone on its side): the card menu with the rows of every extra is taller than the window: it stays inside it')
    await press(T('card-menu-due'))
    await until(page, (s) => !!document.querySelector(s), LAYER.dates)
    await calm()
    const dates = await X(page, 'layer', LAYER.dates)
    t.eq([dates.inside, dates.taller, dates.covered], [true, true, []], 'X11: ' + turned + ': "Dates" is taller than the window too, and stays inside it')
    await shot(page, height + 'x' + width + '-' + other + '-dates')
    // (the names of look() speak of the size the window opened with: here the turned one is said in the line itself)
    const sel = LAYER.dates
    let now = await X(page, 'scroller', sel, 0)
    for (let step = 0; step < 8 && now && now.top < now.max - 1; step++) {
      await scrollBy((dates.rect[0] + dates.rect[2]) / 2, width - 60, Math.min(now.max - now.top + 40, width - 120))
      const next = await X(page, 'scroller', sel, 0)
      if (next.top === now.top) break
      now = next
    }
    t.ok(!!now && now.top >= now.max - 1 && now.last[1] === true && now.last[2] === null, 'X11: ' + turned + ': "Dates" scrolls inside itself under a finger, down to "Mark as done", its last control', JSON.stringify(now))
    tall.push(turned + ': dates (itself)')
    await shot(page, height + 'x' + width + '-' + other + '-dates-end')
    await escape(LAYER.dates)
  }
  return page
}

/** Once with forced colours: the places of things hold, and the pictures are looked at. */
async function forced() {
  const [width, height] = [1280, 800]
  const at = width + ' x ' + height + ' with forced colours'
  const url = '/m8-together-sizes-forced.html'
  b.server.put(url, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: 'light', forcedColors: 'active', locale: 'en-US' }), url)
  await until(page, () => document.querySelectorAll('[data-test="list-column"]').length === 5 && document.querySelectorAll('[data-test="card-tile"]').length >= 28)
  await X(page, 'frames', 2)
  t.ok(await X(page, 'forced'), at + ': the page is told that colours are forced')
  await shot(page, 'forced-board')
  const ticks = await X(page, 'ticks')
  if (ticks[1]) finding('board.css .pf-tick (canvas): ' + at + ': the check mark is drawn in the tick of ' + ticks[1] + ' of the ' + ticks[0] + ' cards that are not done (its colour, transparent by rule, is forced to the colour of text): every card looks ticked; a done card differs by its filled disc only')
  const seen = await X(page, 'tiles', [fx.ids.full, fx.ids.band, ...fx.ids.nine], false)
  const bad = []
  seen.forEach((one, i) => {
    const name = i === 0 ? 'the filled tile with everything' : i === 1 ? 'the banded tile with everything' : 'the tile in ' + COLORS[i - 2]
    for (const pair of one.look.over) bad.push(name + ': ' + pair)
    for (const part of one.look.out) bad.push(name + ': ' + part + ' leaves the tile')
    if (one.look.wide[0] || one.look.wide[1]) bad.push(name + ': wider than its list')
  })
  t.eq(bad, [], 'X11: ' + at + ': the borders that forced colours draw around chips, flags, faces and tiles push nothing over anything else on the tiles with everything and the nine with a cover; nothing leaves its tile and no tile is wider than its list')
  await shot(page, 'forced-covers')
  for (const id of [fx.ids.full, fx.ids.band]) await page.locator(q('card-tile') + '[data-id="' + id + '"] ' + q('card-title')).click({ modifiers: ['Control'] })
  await page.mouse.move(2, 2)
  await until(page, (s) => !!document.querySelector(s) && document.querySelector(s).getAnimations().every((a) => a.playState !== 'running'), LAYER.bar)
  const chosen = await X(page, 'tiles', [fx.ids.full, fx.ids.band], false)
  const marks = await X(page, 'marks', [fx.ids.full, fx.ids.band])
  const barNow = await X(page, 'layer', LAYER.bar)
  const dock = await X(page, 'dock')
  const pushed = chosen.flatMap((one, i) => (one ? one.look.over.concat(one.look.out.map((part) => part + ' leaves the tile'), one.look.wide[0] || one.look.wide[1] ? ['wider than its list (' + one.look.width.join(' in ') + ')'] : []) : ['not on the board']).map((line) => (i ? 'banded' : 'filled') + ': ' + line))
  t.eq([marks.map((mark) => !!mark && mark.selected), pushed, !!barNow && barNow.inside, !!barNow && barNow.covered, !!dock && dock.canvas[3] <= dock.bar[1] + 0.5], [[true, true], [], true, [], true], 'X11: ' + at + ': selected, the two tiles with everything get a border of two lines where the others have one: it pushes nothing over anything, nothing out of the tile, and the tile is no wider than its list; the bar, with a border of its own, lies inside the window under the canvas with nothing over its controls')
  await shot(page, 'forced-select')
  await page.locator(q('select-clear')).click()
  await until(page, () => !window.__x.dock())
  await page.evaluate(() => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))
  const heads = []
  for (const key of ['doing', 'waiting']) {
    const head = await X(page, 'head', fx.ids[key])
    for (const pair of head.over) heads.push(key + ': ' + pair)
    for (const part of head.out) heads.push(key + ': ' + part + ' leaves the head')
    if (head.cut) console.log('# ' + at + ', no filter: the name "' + head.name + '" is cut to "' + head.shows + '" (it needs ' + head.need + ' px and has ' + head.has + '), beside the sum "' + head.sum + '" and the count "' + head.count + '"')
  }
  t.eq(heads, [], 'X11: ' + at + ': in the heads of the lists the name, the sum, the count and the buttons still lie side by side')
  await page.locator(q('card-tile') + '[data-id="' + fx.ids.full + '"] ' + q('card-title')).click()
  await until(page, (s) => !!document.querySelector(s), LAYER.dialog)
  await until(page, () => window.__x.calm())
  const dlg = await X(page, 'dialog')
  const layer = await X(page, 'layer', LAYER.dialog)
  t.eq([dlg.sideways, dlg.wider, layer.inside, layer.covered], [[], [false, false], true, []], 'X11: ' + at + ': the card dialog with every box and action keeps inside the window and nothing lies over one of its controls')
  await shot(page, 'forced-dialog')
  await page.locator(q('dialog-due')).click()
  await until(page, (s) => !!document.querySelector(s), LAYER.dates)
  await until(page, () => window.__x.calm())
  const dates = await X(page, 'layer', LAYER.dates)
  t.eq([dates.inside, dates.covered], [true, []], 'X11: ' + at + ': and "Dates", opened from its box, lies inside the window')
  await shot(page, 'forced-dates')
  await page.keyboard.press('Escape')
  await until(page, (s) => !document.querySelector(s), LAYER.dates)
  await page.keyboard.press('Escape')
  await until(page, (s) => !document.querySelector(s), LAYER.dialog)
  await page.locator(q('lanes-button')).click()
  await page.locator(q('lanes-by-label')).click()
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === 'label')
  await X(page, 'still')
  const inLanes = await X(page, 'tiles', [fx.ids.full, fx.ids.band], false)
  const off = inLanes.flatMap((one, i) => (one ? one.look.over.concat(one.look.out.map((part) => part + ' leaves the tile'), one.look.wide[0] || one.look.wide[1] ? ['wider than its cell'] : []) : ['not on the board']).map((line) => (i ? 'banded' : 'filled') + ': ' + line))
  await page.evaluate(() => document.querySelector('[data-test="canvas"]').scrollTo(0, 0))
  await X(page, 'still')
  const top = await X(page, 'lanes')
  t.eq([top.key, top.lanes[0].whole && top.lanes[0].below && top.lanes[0].hit, off], ['label', true, []], 'X11: ' + at + ': in lanes by label the borders that forced colours draw around the heads, the cells and the headers of the lanes leave the button of the first lane clear under the heads of the lists, and push nothing over anything on the two tiles with everything')
  await shot(page, 'forced-lanes')
  return page
}

try {
  const jobs = [
    ['360x740', () => look(360, 740, 'dark')],
    ['2560x1285', () => look(2560, 1285, 'dark')],
    ['1280x800', () => look(1280, 800, 'light')],
    ['360x740-lanes', () => look(360, 740, 'dark', 'lanes')],
    ['360x740-select', () => look(360, 740, 'dark', 'select')],
    ['1280x800-lanes', () => look(1280, 800, 'light', 'lanes')],
    ['2560x1285-lanes', () => look(2560, 1285, 'dark', 'lanes')],
    ['1280x800-select', () => look(1280, 800, 'light', 'select')],
    ['2560x1285-select', () => look(2560, 1285, 'dark', 'select')],
    ['forced', () => forced()],
  ].filter(([name]) => name.includes(ONLY))
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const [name, run] = jobs[next++]
      const began = Date.now()
      try {
        await run()
      } catch (err) {
        t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
      }
      console.log('# ' + name + ' took ' + Math.round((Date.now() - began) / 100) / 10 + ' s')
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()]) // five windows side by side: the pages share nothing
  if (!ONLY) t.ok(tall.some((line) => /template-list/.test(line)) && tall.some((line) => /dates \(itself\)/.test(line)) && tall.filter((line) => /dialog \(itself\)/.test(line)).length === 3 && tall.some((line) => /select-member-rows/.test(line)), 'X11: layers that had more than their room held were met and scrolled by real input: the list of the template picker, the card dialog at every size, "Dates" on the turned phone, the members of the bar\'s picker on the phone', JSON.stringify(tall))
  console.log('# scrolled inside themselves: ' + tall.join('; '))
  for (const [url, p] of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
} finally {
  await b.close()
}

console.log('# m8-together-sizes took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
