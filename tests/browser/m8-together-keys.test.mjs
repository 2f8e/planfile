// M8, box X11 of docs/PROGRESS.md, "the extras together": the keyboard alone, and what assistive technology is told.
//
// One board carries every extra at once (members with faces, comments, a template, start and due dates with a repeat
// rule, covers, estimates with a sum in the list head, a card limit, a list that completes its cards, a second
// board). The built file is opened on it with no stand-ins and driven with key presses only, from the moment a page
// opens: every page counts the pointer events it sees, and the count is asserted to be zero at its end. What a key
// did is read from the store (`window.planfile.store`) and from the change events; what a user is shown and what
// assistive technology is handed is read from the page.
//
// The pages ("legs") run three at a time, each in a context of its own:
//   members   the key m, the picker, the sheet "Members"
//   dialog    the card dialog: members, dates, comments, the estimate, the cover, the template
//   board     from the tiles: dates and the next card of a repeating one, the cover, templates, the estimate unit
//   lanes     "Group" by label and by member, a card into another lane with Shift and an arrow key, a lane folded
//   select    x, Shift+x, Ctrl+a, a to the bar and back, each action of the bar, Escape, the rows of the card menu
//   table     the shortcuts sheet against the keys that do something
//   quiet     with single-key shortcuts switched off: every one of these is still within reach
//
// A step of the journey is one labelled transaction in the store, which Ctrl+Z takes back (`step`). Two kinds of
// step are not, and their places say so: what is a state of the page and not of the board (the grouping, a folded
// lane, which cards are selected, the switch of the single keys), and a step that leaves the keyboard in a text
// field, where Ctrl+Z is the field's own undo: there the keyboard leaves the field first.
//
// Before it travels with Tab the test waits until the page has painted what the last step asked for (`frames`). It
// has to: in lanes, the paint after a card was moved with Shift and an arrow key puts the keyboard back on that card,
// also when Tab has been pressed since (a fault of the canvas that the report of this round names; no line here
// asserts it either way). A person cannot press a key that fast unless a frame is late; a test can.
//
// Three things cannot be done with a key press, and each place says so:
// - The board gives its context only to the modules it mounts. The file this test serves is the built one with one
//   statement more, put in by text at the start of the keys module (`window.__ctx = ctx` in mountKeys; the test
//   stops when that place is not found exactly once). It is read for the rows that modules handed to the shortcut
//   table (`ctx.parts.keys`), never written. The file on disk is not touched.
// - The day is held: the page's clock is set to Thursday 24 December 2026, 10:15 in Berlin, so that typed dates and
//   the next card of a repeating one are the same on every run.
// - No screen reader is run: what is checked is what the page hands to one (roles, names, states, the live region),
//   with the reading of names that tests/browser/m8-a11y.test.mjs uses.
//
// TOGETHER_ONLY=<text> runs only the legs whose name holds that text; TOGETHER_DUMP=1 prints what a leg found;
// M8_SHOTS=<folder> writes a picture of every surface as the keyboard opened it.
import fs from 'node:fs'
import path from 'node:path'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { stableStringify } from '../../src/core/json.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-together-keys')
const startedAt = Date.now()
const ONLY = process.env.TOGETHER_ONLY || ''
const DUMP = !!process.env.TOGETHER_DUMP
const SHOTS = process.env.M8_SHOTS || ''
const TODAY = new Date('2026-12-24T09:15:00Z')
const q = (name) => '[data-test="' + name + '"]'

// ---- the built file with the board context handed to the page ----
const ANCHOR = 'function mountKeys(ctx) {'
const built = distText()
if (built.split(ANCHOR).length !== 2) throw new Error('m8-together-keys: the built file does not hold "' + ANCHOR + '" exactly once')
const html = built.replace(ANCHOR, ANCHOR + '\n  window.__ctx = ctx')

// ---- the fixture: one board that carries every extra, and a second board ----
function fixture() {
  let ms = Date.UTC(2026, 11, 20, 9)
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8tk' }), now, rand })
  const ids = store.tx('fixture', (tx) => {
    const at = new Date(ms).toISOString()
    tx.update('ws', { name: 'Harbour office' })
    const people = [['Ann Lee', 'red'], ['Bob Stone', 'blue'], ['Cy Young', 'green'], ['Dee Park', 'purple'], ['Eve Moss', 'orange']].map(([name, color]) => tx.create('member', { name, color }))
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const design = tx.create('label', { name: 'design', color: 'blue' })
    const board = tx.create('board', { name: 'Launch' })
    const todo = tx.create('list', { board, name: 'To do', wip: 4 })
    const doing = tx.create('list', { board, name: 'Doing' })
    const done = tx.create('list', { board, name: 'Done', doneRule: true })
    const card = (list, title, more) => tx.create('card', { list, title, ...more })
    const plain = card(todo, 'Plain card')
    const five = card(todo, 'Five people', { assignees: people, labels: [bug], estimate: 5 })
    const talk = card(todo, 'Much talked about', { estimate: 2.5, assignees: [people[0]] })
    const comments = []
    for (let i = 1; i <= 24; i++) comments.push(tx.create('comment', { card: talk, body: 'Comment number ' + i, author: i % 6 ? people[i % 5] : null }))
    const pattern = card(todo, 'Weekly report', { template: true, labels: [design], desc: 'What happened this week.' })
    tx.create('check', { card: pattern, text: 'Collect the numbers', done: true })
    const dated = card(doing, 'Renew the certificate', { start: '2026-12-22', due: '2026-12-28T09:30', recur: { unit: 'week', every: 1 }, cover: 'green', estimate: 3 })
    const whole = card(doing, 'Whole cover', { cover: 'blue full', estimate: 8, labels: [bug, design] })
    const shipped = card(done, 'Shipped', { done: true, doneAt: at, estimate: 1 })
    const other = tx.create('board', { name: 'Other board' })
    const far = tx.create('list', { board: other, name: 'Elsewhere' })
    const farPattern = card(far, 'Bug report', { template: true })
    card(far, 'On the other board')
    return { people, bug, design, board, todo, doing, done, plain, five, talk, comments, pattern, dated, whole, shipped, other, far, farPattern }
  })
  return { ids, docId: store.docId, text: fileWith(html, serializeData(store.data())) }
}
const fx = fixture()

// =====================================================================================================================
// What runs in the page: where the focus is, and what assistive technology is handed. Serialised with toString(),
// so it uses nothing from this module's scope. The reading of names and roles is the one of m8-a11y.
// =====================================================================================================================
function installTools() {
  const q = (name) => '[data-test="' + name + '"]'
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const app = () => document.getElementById('planfile-app')
  const seen = (el) => el.getClientRects().length > 0 && el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })
  const usable = (el) => seen(el) && !el.closest('[inert]')
  const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim()
  const idOf = (el) => {
    const owner = el.closest('[data-id]')
    return owner ? owner.getAttribute('data-id') : null
  }
  const tag = (el) => el.getAttribute('data-test') || (typeof el.className === 'string' && el.className.split(' ')[0]) || el.tagName.toLowerCase()
  const spot = (el) => (el && el !== document.body && el !== document.documentElement ? [el.getAttribute('data-test'), idOf(el)] : null)
  const pick = (name, id) => (id ? all(name).find((x) => x.getAttribute('data-id') === id || idOf(x) === id) : one(name)) || null

  // ---- names and roles ----
  const NAMED_BY_CONTENT = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|tab|radio|checkbox|switch|option|heading)$/
  function textAlt(node) {
    let out = ''
    for (const kid of node.childNodes) {
      if (kid.nodeType === 3) out += kid.nodeValue
      if (kid.nodeType !== 1) continue
      if (kid.getAttribute('aria-hidden') === 'true' || kid.hidden) continue
      const cs = getComputedStyle(kid)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const label = kid.getAttribute('aria-label')
      if (label && label.trim()) out += ' ' + label + ' '
      else if (/^(INPUT|SELECT|TEXTAREA)$/.test(kid.tagName)) continue
      else if (kid.tagName === 'IMG') out += ' ' + (kid.getAttribute('alt') || '') + ' '
      else {
        // (What stands in the line of the text, a <bdi> around a word, is read as part of it: no gap around it.)
        const gap = cs.display === 'inline' ? '' : ' '
        out += gap + textAlt(kid) + gap
      }
    }
    return out
  }
  const IMPLICIT = { BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', ARTICLE: 'article', UL: 'list', OL: 'list', LI: 'listitem', NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo', ASIDE: 'complementary', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', FORM: 'form', DIALOG: 'dialog', PROGRESS: 'progressbar', HR: 'separator' }
  function roleOf(el) {
    const given = el.getAttribute('role')
    if (given) return given
    if (el.tagName === 'A') return el.hasAttribute('href') ? 'link' : ''
    if (el.tagName === 'INPUT') return { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', file: 'file', date: 'date', time: 'time' }[el.type] || 'textbox'
    if (el.tagName === 'SECTION') return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : ''
    return IMPLICIT[el.tagName] || ''
  }
  function nameOf(el) {
    const by = el.getAttribute('aria-labelledby')
    if (by) {
      const text = clean(by.split(/\s+/).map((id) => (document.getElementById(id) ? textAlt(document.getElementById(id)) : '')).join(' '))
      if (text) return text
    }
    const label = clean(el.getAttribute('aria-label'))
    if (label) return label
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const text = clean(Array.from(el.labels || [], (l) => textAlt(l)).join(' '))
      if (text) return text
      if (/^(submit|button|reset)$/.test(el.type) && clean(el.value)) return clean(el.value)
      return clean(el.getAttribute('title'))
    }
    const text = NAMED_BY_CONTENT.test(roleOf(el)) ? clean(textAlt(el)) : ''
    return text || clean(el.getAttribute('title'))
  }
  const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [tabindex], [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]'
  const CONTROL_ROLE = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|tab|radio|checkbox|switch|option|textbox|combobox|slider|file|date|time)$/
  /** The controls a person can act on inside `scope`: rendered, not inert. A box that only takes the focus by script is none. */
  function controls(scope) {
    return Array.from((scope || app()).querySelectorAll(INTERACTIVE)).filter((el) => usable(el) && (CONTROL_ROLE.test(roleOf(el)) || el.tabIndex >= 0))
  }
  /** The layers on show, the oldest first: sheets (a card dialog is one) and popovers, by their data-test. */
  const layers = () => Array.from(app().querySelectorAll('.pf-sheet, .pf-pop')).filter(usable)

  const X = (window.__x = {
    pointer: 0,
    log: [],
    pressed: [],
    focus: () => spot(document.activeElement),
    /** The focus as a step needs it: where, in which layer, whether a ring shows, whether it can be seen. */
    at() {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) return { on: null, layer: null, ring: false, seen: false }
      const r = el.getBoundingClientRect()
      const layer = el.closest('.pf-sheet, .pf-pop')
      return { on: spot(el), tag: tag(el), layer: layer ? layer.getAttribute('data-test') : null, ring: el.matches(':focus-visible'), seen: seen(el) && r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth }
    },
    layers: () => layers().map((el) => el.getAttribute('data-test')),
    count: (name) => all(name).length,
    shown: (name) => all(name).filter(seen).length,
    text: (name, id) => (pick(name, id) ? pick(name, id).textContent : null),
    attr: (name, attr, id) => (pick(name, id) ? pick(name, id).getAttribute(attr) : null),
    /** What an element is told as: [role, name], or null when it is not in the page. */
    told: (name, id) => (pick(name, id) ? [roleOf(pick(name, id)), nameOf(pick(name, id))] : null),
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), one('toast-text', el).textContent]),
    lists: () => all('list-column', one('canvas')).map((el) => [el.getAttribute('data-id'), all('card-tile', el).map((c) => c.getAttribute('data-id'))]),
    /** Where the keyboard is on the canvas, for travelling to the card `target` with the arrow keys. */
    way(target) {
      const lists = X.lists()
      const el = document.activeElement
      const tile = el && el.matches && el.matches(q('card-tile')) ? el : null
      const col = tile ? tile.closest(q('list-column')) : null
      const tl = lists.findIndex((l) => l[1].includes(target))
      const cl = col ? lists.findIndex((l) => l[0] === col.getAttribute('data-id')) : -1
      return { on: tile ? tile.getAttribute('data-id') : null, tl, ti: tl < 0 ? -1 : lists[tl][1].indexOf(target), cl, ci: cl < 0 ? -1 : lists[cl][1].indexOf(tile.getAttribute('data-id')), layers: layers().length }
    },
  })
  document.addEventListener('pointerdown', () => X.pointer++, true)
  document.addEventListener('mousedown', () => X.pointer++, true)
  document.addEventListener('touchstart', () => X.pointer++, true)
  // Every key press: its name as the keys module names it, and whether somebody took it (prevented what the browser
  // would do with it). It is noted before any handler of the page has it, and what became of it is read when the
  // test asks, once all of them are through: a handler that keeps the event to itself is seen too.
  window.addEventListener(
    'keydown',
    (event) => {
      if (/^(Control|Shift|Alt|Meta)$/.test(event.key)) return
      const key = event.key === ' ' ? 'Space' : event.key
      const low = key.toLowerCase()
      const shift = event.shiftKey && (key.length !== 1 || low !== key.toUpperCase()) ? 'Shift+' : ''
      X.pressed.push([(event.ctrlKey ? 'Ctrl+' : '') + shift + (key.length === 1 ? low : key), event])
    },
    true,
  )
  /** The key presses since the last call: [the name of the key, whether somebody took it]. */
  X.took = () => X.pressed.splice(0).map(([name, event]) => [name, event.defaultPrevented])
  /** Whether the focus is in a field that takes typing. */
  X.field = () => !!document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)
  /** The rows that modules handed to the shortcut table: [id, keys, whether it is available now]. */
  X.handed = () => {
    const can = (part) => {
      try {
        return typeof part.can !== 'function' || !!part.can()
      } catch (err) {
        return false
      }
    }
    return window.__ctx.parts.keys.filter((part) => part && Array.isArray(part.keys)).map((part) => [part.id || part.key, part.keys, can(part)])
  }
  /** The rows of the open shortcuts sheet: [id, what it says, its keys as they are shown, whether they are shown as off]. */
  X.combos = () => all('shortcut-row').map((r) => [r.getAttribute('data-key'), r.querySelector('dt').textContent, Array.from(r.querySelectorAll('dd > span'), (combo) => Array.from(combo.querySelectorAll('kbd'), (cap) => cap.textContent).join('+')), Array.from(r.querySelectorAll('dd > span'), (combo) => combo.hasAttribute('data-off'))])
  // The change events of the store, as `origin:label`.
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) value.on('change', (e) => X.log.push(e.origin + ':' + e.label))
    },
  })

  /** Controls without a name inside `sel` (the whole page when left out), ids used twice, references to ids that are not there. */
  X.names = (sel) => {
    const scope = sel ? document.querySelector(sel) : null
    const unnamed = []
    for (const el of controls(scope)) if (!nameOf(el)) unnamed.push(tag(el) + ' (' + roleOf(el) + ')')
    const ids = new Map()
    for (const el of document.querySelectorAll('[id]')) ids.set(el.id, (ids.get(el.id) || 0) + 1)
    const twice = Array.from(ids).filter(([, n]) => n > 1).map(([id]) => id)
    const lost = []
    for (const el of document.querySelectorAll('[aria-labelledby], [aria-describedby], [aria-controls], label[for]')) {
      for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
        for (const id of (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) lost.push(tag(el) + ' ' + attr + '=' + id)
      }
    }
    return Array.from(new Set(unnamed)).concat(twice.map((id) => 'the id ' + id + ' is there twice'), lost)
  }

  /** Roles and states of everything on show: what is wrong, in words. */
  X.roles = () => {
    const bad = []
    const root = app()
    for (const el of root.querySelectorAll('[role="menuitemradio"], [role="menuitemcheckbox"], [role="radio"], [role="switch"], [role="checkbox"]')) {
      // (a checkbox, and a checkbox menu item, may also say "mixed": some of what it stands for)
      const states = /checkbox$/.test(el.getAttribute('role')) ? /^(true|false|mixed)$/ : /^(true|false)$/
      if (usable(el) && !states.test(el.getAttribute('aria-checked') || '')) bad.push(tag(el) + ': role ' + el.getAttribute('role') + ' without aria-checked')
    }
    for (const el of root.querySelectorAll('[role="radio"]')) {
      if (usable(el) && !el.closest('[role="radiogroup"]')) bad.push(tag(el) + ': a radio outside a radiogroup')
    }
    for (const el of root.querySelectorAll('[role="radiogroup"]')) {
      if (!usable(el)) continue
      const radios = Array.from(el.querySelectorAll('[role="radio"]')).filter(usable)
      if (radios.filter((radio) => radio.getAttribute('aria-checked') === 'true').length > 1) bad.push(tag(el) + ': more than one radio is checked')
      if (radios.filter((radio) => radio.tabIndex >= 0).length !== 1) bad.push(tag(el) + ': a radiogroup has one Tab stop, this one has ' + radios.filter((radio) => radio.tabIndex >= 0).length)
      if (!nameOf(el)) bad.push(tag(el) + ': a radiogroup without a name')
    }
    for (const el of root.querySelectorAll('[role^="menuitem"]')) {
      if (usable(el) && !el.closest('[role="menu"], [role="menubar"]')) bad.push(tag(el) + ': a ' + el.getAttribute('role') + ' outside a menu')
    }
    for (const el of root.querySelectorAll('[role="menu"]')) {
      if (usable(el) && !el.querySelector('[role^="menuitem"]')) bad.push(tag(el) + ': a menu without a menu item')
    }
    for (const el of root.querySelectorAll('[role="dialog"]')) {
      if (!usable(el)) continue
      if (!nameOf(el)) bad.push(tag(el) + ': a dialog without a name')
      if (el.classList.contains('pf-sheet') && el.getAttribute('aria-modal') !== 'true') bad.push(tag(el) + ': a sheet without aria-modal')
    }
    for (const el of root.querySelectorAll('[aria-expanded]')) {
      if (usable(el) && !/^(button|menuitem|combobox|tab|link)$/.test(roleOf(el))) bad.push(tag(el) + ': aria-expanded on a ' + (roleOf(el) || el.tagName.toLowerCase()))
    }
    for (const el of root.querySelectorAll('[aria-pressed]')) {
      if (!usable(el)) continue
      if (roleOf(el) !== 'button') bad.push(tag(el) + ': aria-pressed on a ' + (roleOf(el) || el.tagName.toLowerCase()))
      else if (!/^(true|false)$/.test(el.getAttribute('aria-pressed'))) bad.push(tag(el) + ': aria-pressed says neither true nor false')
    }
    for (const el of root.querySelectorAll('[role="img"]')) {
      if (usable(el) && !nameOf(el)) bad.push(tag(el) + ': an image without a name')
    }
    // what lies under a sheet is out of reach
    const sheets = Array.from(root.querySelectorAll('.pf-scrim'))
    if (sheets.length) {
      for (const el of root.children) if (!el.classList.contains('pf-layers') && !el.inert && el.getAttribute('aria-hidden') !== 'true') bad.push(tag(el) + ': not inert under a sheet')
      sheets.slice(0, -1).forEach((el) => {
        if (!el.inert) bad.push('an older sheet is not inert under a newer one')
      })
    }
    return bad
  }

  // ---- the keyboard: what Tab should reach, whether a round stayed where it should ----
  const byKey = new Map()
  /** A name for a control that stays the same when the page draws it again: its data-test, its record, its turn. */
  function keyOf(el) {
    if (!el || el === document.body || el === document.documentElement) return null
    const test = el.getAttribute('data-test')
    const id = idOf(el)
    const peers = test ? all(test).filter((x) => idOf(x) === id) : Array.from(document.querySelectorAll(el.tagName + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '')))
    const n = peers.indexOf(el)
    const key = (test || tag(el)) + (id ? '#' + id.slice(-5) : '') + (n > 0 ? '~' + n : '')
    byKey.set(key, el)
    return key
  }
  X.step = () => keyOf(document.activeElement)
  const scopeOf = (sel) => (sel ? document.querySelector(sel) : app())
  /** What Tab should stop at inside `sel`, and what only the arrow keys reach (one of a group has the Tab stop). */
  X.stops = (sel) => {
    const list = controls(scopeOf(sel)).filter((el) => el.disabled !== true)
    return { tab: list.filter((el) => el.tabIndex >= 0).map(keyOf), arrows: list.filter((el) => el.tabIndex < 0).map(keyOf) }
  }
  /** Which of `keys` are not inside `sel`. */
  X.inside = (keys, sel) => keys.filter((key) => !(byKey.get(key) && scopeOf(sel) && scopeOf(sel).contains(byKey.get(key))))
}

// =====================================================================================================================
// The harness
// =====================================================================================================================
const pages = []
const b = await launch()
const TOOLS = '(' + installTools.toString() + ')();'

const X = (page, method, ...args) => page.evaluate(([m, a]) => window.__x[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const same = (a, b2) => stableStringify(a) === stableStringify(b2)
/** How the sheet shows the name of a key (on a machine that is not a Mac): 'Shift+x' reads "Shift+X". */
const SHOWN = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' }
const shownAs = (name) => String(name).split(/\+(?=.)/).map((part) => SHOWN[part] || (part.length === 1 ? part.toUpperCase() : part)).join('+')
const note = (...words) => {
  if (DUMP) console.log('# ' + words.map((word) => (typeof word === 'string' ? word : JSON.stringify(word))).join(' '))
}

/** Open the fixture on the board, in a context of its own. `slug` names the page in the last line of the test. */
async function open(slug, { viewport = { width: 1280, height: 800 }, theme = 'light' } = {}) {
  b.server.put('/' + slug, fx.text)
  const ctx = await b.newContext({ viewport, colorScheme: theme, timezoneId: 'Europe/Berlin', locale: 'en-US' })
  await ctx.clock.install({ time: TODAY })
  const page = await openApp(ctx, '/' + slug, { view: 'board', init: TOOLS })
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
  pages.push(['/' + slug, page])
  await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length >= 7)
  return page
}

async function scenario(name, fn) {
  if (!name.includes(ONLY)) return
  const began = Date.now()
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  note(name, 'took', Math.round((Date.now() - began) / 100) / 10, 's')
}

/** With M8_SHOTS=<folder>: a picture of the page as it is, for looking at. */
async function shot(page, name) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((motion) => motion.finished.catch(() => {}))), new Promise((done) => setTimeout(done, 1500))]))
  await page.screenshot({ path: path.join(SHOTS, name + '.png') })
}

/** Wait until __x[method](...args) gives `want` (or for a few seconds). → what it gives then */
async function seen(page, method, args, want) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__x[m](...a)) === w, [method, args, JSON.stringify(want)], 3000)
  return X(page, method, ...args)
}

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__x.log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

/** Fields of a record as the store has them now; null for a record that is gone. */
const fields = (page, id, names) =>
  inPage(page, ([x, list]) => {
    const s = window.planfile.store
    const rec = s.get(x)
    return rec ? list.map((field) => s.value(rec, field)) : null
  }, [id, names])

/** Ask `read` after every paint until it answers `want` (or 120 times). → what it answered last */
async function eventually(page, read, want) {
  let got
  for (let i = 0; i < 120; i++) {
    got = await read()
    if (same(got, want)) break
    await frames(page)
  }
  return got
}

/** The keyboard of one page, and a record of every moment the focus was not where a person could see it. */
function keyboard(page, name) {
  const lost = []
  let went = ''
  const press = async (...list) => {
    for (const key of list) await page.keyboard.press(key)
  }
  const type = (text) => page.keyboard.type(text)
  const short = (trail) => trail.filter((x, i) => i === 0 || x !== trail[i - 1]).join(' > ')
  /**
   * Press `key` until the focus is on `test` (of the record `id`). When it never gets there the line says where it
   * went, and the leg ends: what comes after would press keys on the wrong things. `attempt` is the same for a
   * control that may be missing: it answers false and the leg goes on.
   */
  async function attempt(test, id = null, key = 'Tab', max = 60) {
    const trail = []
    await frames(page) // what the last step asked the page to paint is painted: a paint may hand the focus on
    for (let i = 0; i <= max; i++) {
      const on = await X(page, 'focus')
      if (on && on[0] === test && (id === null || on[1] === id)) return true
      trail.push(on ? on[0] || '?' : 'the page')
      if (i < max) await page.keyboard.press(key)
    }
    went = short(trail).slice(-600)
    note(name, key, 'did not reach', test, 'it went', went)
    return false
  }
  async function to(test, id, key, max) {
    if (!(await attempt(test, id, key, max))) throw new Error(name + ': ' + (key || 'Tab') + ' did not reach ' + test + ' (it went ' + went + '), so the rest of this leg was not run')
    return true
  }
  /**
   * Go to the card `id` as a person does who has no pointer: Tab until the keyboard is on a card, then the arrow
   * keys (the list to the side, the card above or below).
   */
  async function card(id) {
    // The card is on the page and nothing lies over it (a step that was just taken back may not be painted yet).
    await frames(page)
    await until(page, (x) => window.__x.way(x).tl >= 0 && window.__x.way(x).layers === 0, id, 3000)
    for (let i = 0; i < 90; i++) {
      const way = await X(page, 'way', id)
      if (way.on === id) return true
      if (way.tl < 0 || way.layers) break
      await page.keyboard.press(way.on === null || way.cl < 0 ? 'Tab' : way.cl < way.tl ? 'ArrowRight' : way.cl > way.tl ? 'ArrowLeft' : way.ci < way.ti ? 'ArrowDown' : 'ArrowUp')
      await frames(page)
    }
    throw new Error(name + ': the keyboard did not reach the card ' + id + ' (focus on ' + JSON.stringify(await X(page, 'focus')) + '), so the rest of this leg was not run')
  }
  /** After a step: the focus is on a control (on `want` when given) that can be seen and that shows it. */
  async function held(step, want = null, id = null) {
    if (want) await until(page, ([w, i]) => { const f = window.__x.focus(); return !!f && f[0] === w && (i === null || f[1] === i) }, [want, id], 2500)
    else await until(page, () => window.__x.focus() !== null, null, 1200)
    await frames(page)
    const at = await X(page, 'at')
    if (!at.on) lost.push(step + ': the focus fell on the page itself')
    else if (want && (at.on[0] !== want || (id !== null && at.on[1] !== id))) lost.push(step + ': the focus is on ' + at.on[0] + ', not on ' + want)
    else if (!at.seen) lost.push(step + ': the focus is on ' + at.tag + ', out of sight')
    else if (!at.ring) lost.push(step + ': ' + at.tag + ' has the focus and does not show it')
    return at
  }
  /** Press `key` until a stop comes a second time. → { stops, closed: it came round, body: times on the page itself } */
  async function sweep(key = 'Tab', max = 90) {
    const stops = []
    let body = 0
    let twice = 0
    let closed = false
    let last = null
    for (let i = 0; i < max && !closed; i++) {
      await page.keyboard.press(key)
      const now = await X(page, 'step')
      if (now === null) {
        if (++body > 3) break
        continue
      }
      if (now === last) {
        if (++twice > 8) closed = true // a field with parts (a date) takes several presses; one stop alone takes them all
        continue
      }
      twice = 0
      last = now
      if (stops.includes(now)) closed = true
      else stops.push(now)
    }
    return { stops, closed, body }
  }
  /** Sweep with Tab, and compare with what is there: what was missed, what lay outside `sel`. */
  async function covers(sel) {
    const got = await sweep('Tab')
    const want = await X(page, 'stops', sel)
    return { ...got, missed: want.tab.filter((stop) => !got.stops.includes(stop)), outside: await X(page, 'inside', got.stops, sel) }
  }
  const shown = (test) => until(page, (n) => window.__x.shown(n) > 0, test)
  const hidden = (test) => until(page, (n) => window.__x.shown(n) === 0, test)
  async function finish() {
    if (DUMP && lost.length) console.log('# ' + name + ' lost\n#   ' + lost.join('\n#   '))
    t.eq(lost, [], 'X11: ' + name + ': after every step the focus is on a control that can be seen and that shows it, never on the page itself')
    t.eq(await inPage(page, () => window.__x.pointer), 0, 'X11: ' + name + ': all of it without a single pointer event')
  }
  return { page, name, press, type, to, attempt, card, held, sweep, covers, shown, hidden, finish, lost }
}

/**
 * A surface has just been opened from the keyboard (claims 2 and 5 of X11 for it): the focus is inside it, on
 * `focusTest`, where it can be seen and with a ring; it is told as `role` with the name `label`; every control in it
 * has a name; the roles on show carry their state. `under` are the layers that stay open beneath it.
 */
async function opened(k, what, layer, focusTest, role, label, under = []) {
  const page = k.page
  await k.shown(layer)
  await until(page, ([l, f]) => { const at = window.__x.at(); return at.layer === l && !!at.on && at.on[0] === f }, [layer, focusTest], 2500)
  await frames(page)
  const at = await X(page, 'at')
  t.eq(
    [await X(page, 'layers'), at.layer, at.on && at.on[0], at.ring, at.seen, await X(page, 'told', layer), await X(page, 'names', q(layer)), await X(page, 'roles')],
    [under.concat([layer]), layer, focusTest, true, true, [role, label], [], []],
    'X11: ' + what + ' opens with the focus inside it (' + focusTest + '), where it can be seen and with a ring; it is told as the ' + role + ' "' + label + '", every control in it has a name, and what is ticked or chosen says so',
  )
  return at
}

/** Escape was pressed in a layer: that layer alone has closed (`under` are still open), and the focus is back on `test` of `id`. */
async function closed(k, what, under, test, id = null) {
  const page = k.page
  await until(page, ([n, w, i]) => { const f = window.__x.focus(); return window.__x.layers().length === n && !!f && f[0] === w && (i === null || f[1] === i) }, [under.length, test, id], 2500)
  await frames(page)
  const at = await X(page, 'at')
  t.eq([await X(page, 'layers'), at.on, at.ring, at.seen], [under, [test, id === null ? (at.on ? at.on[1] : null) : id], true, true], 'X11: ' + what + ' closes that one layer and nothing else, and the focus is on ' + test + ' again, with a ring')
}

/** Tab, all the way round inside the open layer `layer`: it reaches every control of it and never leaves it. */
async function trap(k, what, layer) {
  const round = await k.covers(q(layer))
  note(k.name, what, 'Tab round', round.stops)
  t.eq([round.closed, round.body, round.missed, round.outside], [true, 0, [], []], 'X11: Tab stays inside ' + what + ': it stops at every control of it (' + round.stops.length + ' stops) and comes round again, never on the page underneath')
}

/**
 * Tab in a popover that need not keep it (a menu): at no press is the focus on the page under the open popover.
 * Either Tab comes round inside it, or past the last control the popover closes and the keyboard is on `test` (of
 * `id`), which opened it. Which of the two it is, is not asked here. → 'round' or 'closed'
 */
async function leaves(k, what, layer, test, id = null) {
  const page = k.page
  const trail = []
  let under = 0
  let open = true
  for (let i = 0; i < 40 && open && trail.filter((stop) => stop === trail[0]).length < 2; i++) {
    await k.press('Tab')
    await frames(page)
    const at = await X(page, 'at')
    open = (await X(page, 'layers')).includes(layer)
    if (open && at.layer !== layer) under++
    const stop = await X(page, 'step')
    if (stop !== trail[trail.length - 1]) trail.push(stop) // (a field with parts, like a date, takes several presses)
  }
  const end = open ? await k.held('Tab went round in ' + what) : await k.held('Tab past the last control of ' + what, test, id)
  note(k.name, what, 'Tab went', trail)
  t.eq([under, open ? end.layer === layer : !!end.on && end.on[0] === test && (id === null || end.on[1] === id), end.ring], [0, true, true], 'X11: Tab in ' + what + ' walks its controls and is never on the page under it while it is open: it comes round inside, or it closes ' + what + ' and the keyboard is on ' + test + ' again')
  return open ? 'round' : 'closed'
}

/**
 * One step of the journey. `act` presses the keys; what they did is read from the store with `read` and from the
 * change events (one labelled transaction); Ctrl+Z takes it back, and with `redo` Ctrl+Y does it again so that the
 * journey goes on from there.
 */
async function step(k, what, act, read, was, now, label, { redo = false } = {}) {
  const page = k.page
  await log(page)
  await act()
  const did = [await eventually(page, read, now), await log(page)]
  await k.held(what + ' (once the step is made)')
  await k.press('Control+z')
  const back = [await eventually(page, read, was), await log(page)]
  await k.held(what + ' (once Ctrl+Z took it back)')
  const again = redo ? [(await k.press('Control+y'), await eventually(page, read, now)), await log(page)] : null
  if (redo) await k.held(what + ' (once Ctrl+Y made it again)')
  t.eq([did, back, again], [[now, ['local:' + label]], [was, ['undo:' + label]], redo ? [now, ['redo:' + label]] : null], 'X11: ' + what + ': one step in the store ("' + label + '"), which Ctrl+Z takes back' + (redo ? ' and Ctrl+Y does again' : ''))
}

// =====================================================================================================================
// The legs
// =====================================================================================================================

/** Members: the key m on a card, the picker (assign, unassign, add), the sheet "Members" (rename, recolour, remove). */
async function legMembers() {
  const name = 'members'
  const ids = fx.ids
  const [ann, bob, , dee, eve] = ids.people
  const page = await open('together-keys-members.html')
  const k = keyboard(page, name)
  const on = (id) => () => fields(page, id, ['assignees'])
  /** Who there is, and who is on the card `id`, by name. */
  const crew = (id) => () =>
    inPage(page, (x) => {
      const s = window.planfile.store
      const called = (m) => s.value(m, 'name') + ' ' + s.value(m, 'color')
      return [s.list('member').map(called), s.value(s.get(x), 'assignees').map((m) => called(s.get(m)))]
    }, id)
  /** The same by name alone: the colour of a member that the picker adds is the module's choice. */
  const names = (id) => async () => (await crew(id)()).map((list) => list.map((one) => one.slice(0, one.lastIndexOf(' '))))
  const FIVE = ['Ann Lee red', 'Bob Stone blue', 'Cy Young green', 'Dee Park purple', 'Eve Moss orange']
  const NAMES = ['Ann Lee', 'Bob Stone', 'Cy Young', 'Dee Park', 'Eve Moss']

  await k.card(ids.plain)
  await k.held('the arrow keys went to a card', 'card-tile', ids.plain)

  // ---- the key m: the picker hangs on the card ----
  await k.press('m')
  await opened(k, 'the member picker (the key m on a card)', 'member-picker', 'member-search', 'dialog', 'Members')
  await shot(page, 'keys-member-picker')
  await trap(k, 'the member picker', 'member-picker')
  await k.to('member-search')
  await k.press('ArrowDown')
  await k.held('ArrowDown in the member picker', 'member-mine')
  await k.press('ArrowDown')
  await k.held('ArrowDown again in the member picker', 'member-toggle', ann)
  await step(k, 'Enter on a member of the picker assigns the card', () => k.press('Enter'), on(ids.plain), [[]], [[ann]], 'Assign member', { redo: true })
  t.eq([await seen(page, 'attr', ['member-toggle', 'aria-pressed', ann], 'true'), await X(page, 'told', 'member-toggle', ann), await seen(page, 'told', ['card-members', ids.plain], ['img', 'Member: Ann Lee'])], ['true', ['button', 'Ann Lee'], ['img', 'Member: Ann Lee']], 'X11: the row of the picker says that it is pressed, and the face on the card is told in words ("Member: Ann Lee")')
  await step(k, 'Space on the same member takes the card from them', () => k.press('Space'), on(ids.plain), [[ann]], [[]], 'Unassign member')
  await k.held('a member was assigned and taken off again', 'member-toggle', ann)

  // ---- a new member, from the field of the picker ----
  await k.press('ArrowUp', 'ArrowUp')
  await k.held('ArrowUp twice, to the field of the picker', 'member-search')
  await k.type('Fay Reed')
  await until(page, () => window.__x.shown('member-create') === 1)
  const offer = [await X(page, 'text', 'member-create'), await X(page, 'shown', 'member-row')]
  await log(page)
  await k.press('Enter')
  const added = [await eventually(page, names(ids.plain), [NAMES.concat(['Fay Reed']), ['Ann Lee', 'Fay Reed']]), await log(page)]
  // The focus is in the field again, where Ctrl+Z is the field's own undo: the keyboard goes to a row first.
  await k.press('ArrowDown')
  await k.held('ArrowDown from the field, after a member was added', 'member-mine')
  await k.press('Control+z')
  const taken = [await eventually(page, crew(ids.plain), [FIVE, ['Ann Lee red']]), await log(page)]
  t.eq([offer, added, taken], [['Add “Fay Reed”', 0], [[NAMES.concat(['Fay Reed']), ['Ann Lee', 'Fay Reed']], ['local:Add member']], [[FIVE, ['Ann Lee red']], ['undo:Add member']]], 'X11: a name typed into the picker and Enter adds the member and puts them on the card, in one step ("Add member"), which Ctrl+Z takes back')
  await k.held('the member that was added is gone again')

  // ---- "Manage members…": the sheet ----
  await k.to('member-manage', null, 'ArrowDown', 12)
  await k.press('Enter')
  await opened(k, 'the sheet "Members" ("Manage members…" of the picker)', 'settings', 'set-tab-members', 'dialog', 'Settings')
  await shot(page, 'keys-settings')
  await trap(k, 'the sheet "Members"', 'settings')

  // rename and recolour: the pencil of a row, the name, the colours (a radio group: the arrow keys), Save
  await k.to('members-edit', bob)
  await k.press('Enter')
  await k.held('Enter on the pencil of a member', 'members-name', bob)
  t.eq([await X(page, 'told', 'members-colors', bob), await X(page, 'roles'), await X(page, 'names', q('settings'))], [['radiogroup', 'Colour'], [], []], 'X11: the form of a member is told: its colours are a radio group with a name, one of them checked, and nothing in it is without a name')
  await k.type('Robert Stone')
  await k.press('Tab')
  await k.held('Tab from the name to the colours', 'members-color', bob)
  await k.press('ArrowRight')
  await k.held('ArrowRight in the colours', 'members-color', bob)
  await k.to('members-save', bob)
  const renamed = FIVE.map((one) => (one === 'Bob Stone blue' ? 'Robert Stone teal' : one))
  await step(k, 'a member is renamed and recoloured from the keyboard (the pencil, the name, an arrow key in the colours, Save)', () => k.press('Enter'), crew(ids.five), [FIVE, FIVE], [renamed, renamed], 'Edit member')
  await k.held('a member was edited', 'members-edit', bob)
  // Escape in the form closes the form, not the sheet
  await k.press('Space')
  await k.held('Space on the pencil of a member', 'members-name', bob)
  await k.press('Escape')
  await until(page, () => window.__x.shown('members-editor') === 0)
  await k.held('Escape in the form of a member', 'members-edit', bob)
  t.eq([await X(page, 'layers'), await X(page, 'shown', 'members-editor')], [['settings'], 0], 'X11: Space opens the form of a member as Enter does, and Escape in it closes the form alone: the sheet stays')

  // "This is me": a button that says whether it is pressed; a state of this browser, not of the board
  await k.to('members-me', ann)
  await log(page)
  const me = async () => [await X(page, 'told', 'members-me', ann), await X(page, 'attr', 'members-me', 'aria-pressed', ann), await inPage(page, () => window.__ctx.state.get('me') || null)]
  const nobody = await me()
  await k.press('Space')
  const ann1 = await eventually(page, me, [['button', 'This is me: Ann Lee'], 'true', ann])
  await k.held('Space on "This is me"', 'members-me', ann)
  await k.press('Enter')
  const ann0 = await eventually(page, me, nobody)
  await k.held('Enter on "This is me"', 'members-me', ann)
  t.eq([nobody, ann1, ann0, await log(page)], [[['button', 'This is me: Ann Lee'], 'false', null], [['button', 'This is me: Ann Lee'], 'true', ann], [['button', 'This is me: Ann Lee'], 'false', null], []], 'X11: "This is me" is a button named with its member that says whether it is pressed; Space presses it and Enter lets it go; it is a state of this browser (the store is not written)')

  // remove one
  await k.to('members-delete', eve)
  await step(k, 'a member is removed from the keyboard (Enter on the bin of the row)', () => k.press('Enter'), crew(ids.five), [FIVE, FIVE], [FIVE.slice(0, 4), FIVE.slice(0, 4)], 'Delete member')
  await k.held('a member was deleted and brought back')
  await k.to('members-delete', eve)
  await k.press('Enter')
  await k.held('the row of a member is gone', 'members-delete', dee)
  t.eq([(await X(page, 'toasts')).map((toast) => toast[1]).filter((text) => text.startsWith('Deleted')), await X(page, 'names', q('toasts')), await inPage(page, () => { const el = document.querySelector('[data-test="toast"]'); const live = el && el.closest('[aria-live]'); return live ? [live.getAttribute('role'), live.getAttribute('aria-live')] : null })], [['Deleted the member “Eve Moss”, who was on 1 card'], [], ['status', 'polite']], 'X11: what was done is said in a toast, inside the live region of the page (role status, polite): it is announced, and its buttons have names')
  await k.press('Control+z')
  await eventually(page, crew(ids.five), [FIVE, FIVE])
  await k.held('the deleted member is back')

  // ---- Escape: the sheet closes, the keyboard is back on the card the picker hung on ----
  await k.press('Escape')
  await closed(k, 'Escape in the sheet "Members"', [], 'card-tile', ids.plain)

  // ---- "Assign to me": while this browser is nobody the picker asks who it is, once ----
  await k.press('m')
  await opened(k, 'the member picker (the key m again)', 'member-picker', 'member-search', 'dialog', 'Members')
  await k.press('ArrowDown')
  await k.held('ArrowDown from the field of the picker', 'member-mine')
  const mine = async () => [await X(page, 'told', 'member-mine'), await X(page, 'attr', 'member-mine', 'aria-pressed'), await inPage(page, () => window.__ctx.state.get('me') || null)]
  const unasked = await mine()
  await log(page)
  await k.press('Enter')
  await k.shown('member-who-list')
  await k.held('Enter on "Assign to me" while this browser is nobody', 'member-who', ann)
  await shot(page, 'keys-member-who')
  t.eq([unasked, await X(page, 'layers'), await X(page, 'told', 'member-picker'), await X(page, 'told', 'member-who', ann), await X(page, 'told', 'member-back'), await X(page, 'names', q('member-picker')), await log(page)], [[['button', 'Assign to me'], 'false', null], ['member-picker'], ['dialog', 'Who are you?'], ['button', 'Ann Lee'], ['button', 'Back'], [], []], 'X11: "Assign to me" is a button that says whether it is pressed; Enter on it, while this browser is nobody, asks "Who are you?" in the same popover, which is named so: a button for each member and one to go back, the focus on the first name, nothing written yet')
  await k.to('member-back', null, 'Shift+Tab', 6)
  await k.press('Enter')
  await k.shown('member-list')
  await k.held('Enter on "Back" under "Who are you?"', 'member-mine')
  t.eq([await X(page, 'told', 'member-picker'), await mine(), await log(page)], [['dialog', 'Members'], unasked, []], 'X11: "Back" leaves the question unanswered: the list is there again, the keyboard on "Assign to me", this browser still nobody and nothing written')
  await k.press('Space')
  await k.shown('member-who-list')
  await k.to('member-who', bob, 'ArrowDown', 4)
  await step(k, 'Enter on a name under "Who are you?" puts that member on the card', () => k.press('Enter'), on(ids.plain), [[ann]], [[ann, bob]], 'Assign member', { redo: true })
  await k.held('the question was answered', 'member-mine')
  t.eq(await mine(), [['button', 'Assign to me'], 'true', bob], 'X11: and this browser is that member from then on (a state of the browser, which Ctrl+Z leaves alone): "Assign to me" says that it is pressed')
  await step(k, 'Space on "Assign to me" takes the card from the member this browser is', () => k.press('Space'), on(ids.plain), [[ann, bob]], [[ann]], 'Unassign member')
  await k.press('Escape')
  await closed(k, 'Escape in the member picker', [], 'card-tile', ids.plain)
  await k.finish()
}

/**
 * The card dialog, opened with Enter on a card: members and dates (their boxes and actions, a picker on top of the
 * dialog), comments, the estimate, the cover, the template.
 */
async function legDialog() {
  const name = 'dialog'
  const ids = fx.ids
  const [ann] = ids.people
  const page = await open('together-keys-dialog.html')
  const k = keyboard(page, name)
  const has = (...names) => () => fields(page, ids.plain, names)
  const DLG = ['card-dialog']
  /** The comments of the card, as the store has them: their bodies. */
  const said = () => inPage(page, (x) => window.planfile.store.children(x, 'comment').map((rec) => window.planfile.store.value(rec, 'body')), ids.plain)

  await k.card(ids.plain)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.held('Enter on a card opened it')
  const at = await X(page, 'at')
  t.eq([await X(page, 'layers'), at.layer, await X(page, 'told', 'card-dialog'), await X(page, 'names', q('card-dialog')), await X(page, 'roles')], [DLG, 'card-dialog', ['dialog', 'Card: Plain card'], [], []], 'X11: the card dialog with every extra in it opens with the focus inside; it is a dialog named after its card, every control in it has a name, and the roles on show carry their state')
  await shot(page, 'keys-dialog')
  const round = await k.covers(q('card-dialog'))
  note(name, 'Tab round of the dialog', round.stops)
  t.eq([round.closed, round.body, round.missed, round.outside], [true, 0, [], []], 'X11: Tab stays inside the card dialog: it stops at every control, those of the extras too (' + round.stops.length + ' stops), and comes round again')

  // ---- members: the box, the action ----
  await k.to('members-value')
  await k.press('Enter')
  await opened(k, 'the member picker (Enter on the box "Members" of the dialog)', 'member-picker', 'member-search', 'dialog', 'Members', DLG)
  await k.press('ArrowDown', 'ArrowDown')
  await k.held('ArrowDown twice in the picker over the dialog (past "Assign to me")', 'member-toggle', ann)
  await step(k, 'a member is assigned in the dialog', () => k.press('Space'), has('assignees'), [[]], [[ann]], 'Assign member', { redo: true })
  await k.press('Escape')
  await closed(k, 'Escape in the member picker over the dialog', DLG, 'members-value')
  t.eq(await X(page, 'told', 'members-value'), ['button', 'Members: Ann Lee'], 'X11: the box "Members" of the dialog names who is on the card')
  await k.press('Space')
  await opened(k, 'the member picker (Space on the box)', 'member-picker', 'member-search', 'dialog', 'Members', DLG)
  await k.press('Escape')
  await closed(k, 'Escape in the picker again', DLG, 'members-value')
  await k.to('dialog-act-members')
  await k.press('Enter')
  await opened(k, 'the member picker (the action "Members")', 'member-picker', 'member-search', 'dialog', 'Members', DLG)
  await k.press('Escape')
  await closed(k, 'Escape in the picker of the action', DLG, 'dialog-act-members')

  // ---- dates: the box (the picker over the dialog) ----
  await k.to('dialog-due')
  await k.press('Enter')
  await opened(k, 'the popover "Dates" (Enter on the box "Dates" of the dialog)', 'due-picker', 'due-today', 'dialog', 'Dates', DLG)
  await shot(page, 'keys-dates-over-dialog')
  await trap(k, 'the popover "Dates"', 'due-picker')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Dates" over the dialog', DLG, 'dialog-due')
  await k.to('dialog-act-due')
  await k.press('Space')
  await opened(k, 'the popover "Dates" (Space on the action "Dates")', 'due-picker', 'due-today', 'dialog', 'Dates', DLG)
  await k.press('Escape')
  await closed(k, 'Escape in the popover of the action', DLG, 'dialog-act-due')

  // ---- comments: write one (Ctrl+Enter), edit it, delete it ----
  await k.to('comments-open')
  await k.press('Enter')
  await k.held('Enter on "Write a comment…"', 'comments-input')
  const hint = () => inPage(page, () => (/Ctrl\+Enter (posts|saves)/.exec(document.querySelector('[data-test="comments"]').textContent) || [null])[0])
  const writing = [await X(page, 'told', 'comments-input'), await X(page, 'names', q('card-dialog')), await hint()]
  await k.type('First thought')
  await step(k, 'a comment is written and posted with Ctrl+Enter', () => k.press('Control+Enter'), said, [], ['First thought'], 'Add comment', { redo: true })
  await k.held('a comment was posted', 'comments-open')
  await k.to('comments-edit')
  await k.press('Enter')
  await k.held('Enter on "Edit" of a comment', 'comments-edit-input')
  t.eq([writing, await X(page, 'told', 'comments-edit-input'), await hint(), await X(page, 'names', q('card-dialog')), await X(page, 'told', 'comments-list'), await X(page, 'roles')], [[['textbox', 'New comment'], [], 'Ctrl+Enter posts'], ['textbox', 'Comment'], 'Ctrl+Enter saves', [], ['list', 'Comments, newest first'], []], 'X11: the fields of the comments are told: "New comment" and "Comment" are named text boxes, the comments are a named list, and nothing that opened with them is without a name; the key of each field is written next to it ("Ctrl+Enter posts", "Ctrl+Enter saves"), since it is the field\'s own and not a row of the shortcuts sheet')
  await k.type(', and a second')
  await step(k, 'the comment is edited, and saved with Ctrl+Enter', () => k.press('Control+Enter'), said, ['First thought'], ['First thought, and a second'], 'Edit comment', { redo: true })
  await k.held('a comment was edited', 'comments-edit')
  // Escape in a field of the section gives up that field, and the dialog stays
  await k.press('Space')
  await k.held('Space on "Edit" of a comment', 'comments-edit-input')
  await k.press('Escape')
  await until(page, () => window.__x.shown('comments-edit-form') === 0)
  await k.held('Escape in the field of a comment', 'comments-edit')
  t.eq([await X(page, 'layers'), await X(page, 'shown', 'comments-edit-form'), await said()], [DLG, 0, ['First thought, and a second']], 'X11: Space opens the field of a comment as Enter does, and Escape in it closes the field alone: the dialog stays, the comment is as it was')
  await k.to('comments-delete')
  await step(k, 'the comment is deleted (Enter on "Delete")', () => k.press('Enter'), said, ['First thought, and a second'], [], 'Delete comment')
  await k.held('a comment was deleted and brought back')

  // ---- the estimate: typed into its field ----
  await k.to('estimate-input')
  t.eq(await X(page, 'told', 'estimate-input'), ['textbox', 'Estimate in points'], 'X11: the field of the estimate is named with its unit')
  await k.type('3')
  await log(page)
  await k.press('Enter')
  const set = [await eventually(page, has('estimate'), [3]), await log(page), (await X(page, 'focus'))[0]]
  // The focus stays in the field, where Ctrl+Z is the field's own undo: the keyboard leaves it first.
  await k.press('Shift+Tab')
  await k.held('Shift+Tab out of the estimate')
  await k.press('Control+z')
  const unset = [await eventually(page, has('estimate'), [null]), await log(page)]
  t.eq([set, unset], [[[3], ['local:Set estimate'], 'estimate-input'], [[null], ['undo:Set estimate']]], 'X11: a number typed into the estimate and Enter is one step ("Set estimate"); from outside the field Ctrl+Z takes it back')

  await k.to('estimate-input')
  await k.type('abc')
  await log(page)
  await k.press('Enter')
  await k.shown('estimate-note')
  const wrong = [await X(page, 'told', 'estimate-note'), await X(page, 'text', 'estimate-note'), await X(page, 'attr', 'estimate-input', 'aria-invalid'), await has('estimate')(), await log(page)]
  await k.press('Escape')
  await k.hidden('estimate-note')
  await k.held('Escape in the field of the estimate', 'estimate-input')
  t.eq([wrong, await X(page, 'layers'), await inPage(page, () => document.querySelector('[data-test="estimate-input"]').value), await X(page, 'attr', 'estimate-input', 'aria-invalid')], [[['alert', ''], 'Type a number, like 3 or 2.5', 'true', [null], []], DLG, '', null], 'X11: letters in the estimate and Enter write nothing: the field says that it is wrong, and the reason comes as an alert; Escape in the field gives up what was typed and nothing else: the dialog stays open')

  // ---- the cover: a band, the whole card, none ----
  await k.to('dialog-act-cover')
  await k.press('Enter')
  await opened(k, 'the popover "Cover" (the action "Cover")', 'cover-picker', 'cover-color', 'dialog', 'Cover', DLG)
  await shot(page, 'keys-cover-over-dialog')
  await trap(k, 'the popover "Cover"', 'cover-picker')
  await k.to('cover-color')
  const before = await inPage(page, () => window.planfile.store.version)
  await k.press('ArrowRight', 'ArrowRight')
  await k.held('the arrow keys in the colours of a cover', 'cover-color')
  const walked = [await inPage(page, () => window.planfile.store.version) === before, await inPage(page, () => document.activeElement.getAttribute('data-color'))]
  await step(k, 'Enter on a colour gives the card a cover, as a band', () => k.press('Enter'), has('cover'), [null], ['orange'], 'Set cover', { redo: true })
  t.eq([walked, await seen(page, 'told', ['cover-band'], ['img', 'Orange cover']), await inPage(page, () => Array.from(document.querySelectorAll('[data-test="cover-color"][aria-checked="true"]'), (el) => el.getAttribute('aria-label'))), await X(page, 'roles')], [[true, 'orange'], ['img', 'Orange cover'], ['Orange'], []], 'X11: the arrow keys walk the colours without choosing; the chosen one says that it is checked, and the band across the dialog is told in words ("Orange cover")')
  await trap(k, 'the popover "Cover" of a card that has one (the sizes and "Remove cover" are in it now)', 'cover-picker')
  t.eq([await X(page, 'told', 'cover-sizes'), await inPage(page, () => Array.from(document.querySelectorAll('[data-test="cover-size"]'), (el) => [el.getAttribute('role'), el.textContent, el.getAttribute('aria-checked')])), await X(page, 'told', 'cover-remove'), await X(page, 'names', q('cover-picker')), await X(page, 'roles')], [['radiogroup', 'Size'], [['radio', 'Band', 'true'], ['radio', 'Whole card', 'false']], ['button', 'Remove cover'], [], []], 'X11: the sizes of a cover are a radio group with a name, "Band" checked; "Remove cover" is a button; nothing in the popover is without a name')
  await k.to('cover-size')
  await k.press('ArrowRight')
  await k.held('ArrowRight in the sizes of a cover', 'cover-size')
  await step(k, 'Space on "Whole card" makes the cover the whole card', () => k.press('Space'), has('cover'), ['orange'], ['orange full'], 'Set cover', { redo: true })
  await k.to('cover-remove')
  await step(k, 'Enter on "Remove cover" takes it off', () => k.press('Enter'), has('cover'), ['orange full'], [null], 'Remove cover')
  await closed(k, '"Remove cover"', DLG, 'dialog-act-cover')

  // ---- the template: make the card one, make a card from it ----
  await k.to('dialog-act-template')
  await log(page)
  await k.press('Enter')
  const made = [await eventually(page, has('template'), [true]), await log(page)]
  // The button that was pressed goes, "Stop being a template" comes in its place, and the keyboard with it.
  await k.held('Enter on "Make template"', 'dialog-act-template-stop')
  await k.press('Control+z')
  const unmade = [await eventually(page, has('template'), [false]), await log(page)]
  await k.held('"Make template" was undone under the keyboard')
  await k.press('Control+y')
  await eventually(page, has('template'), [true])
  await k.held('and done again')
  t.eq([made, unmade, await seen(page, 'shown', ['dialog-act-template'], 0), await X(page, 'told', 'dialog-act-template-stop'), await X(page, 'shown', 'template-notice'), await X(page, 'text', 'template-notice'), await X(page, 'attr', 'template-notice', 'role')], [[[true], ['local:Make template']], [[false], ['undo:Make template']], 0, ['button', 'Stop being a template'], 1, 'This is a template card.Create card from template', 'note'], 'X11: Enter on the action "Make template" is one step, which Ctrl+Z takes back; a template says so in words across the top of its dialog, and the action reads "Stop being a template"')
  await k.to('template-create')
  const cards = () => inPage(page, (x) => { const s = window.planfile.store; return s.children(x, 'card').map((c) => [s.value(c, 'title'), s.value(c, 'template') === true]) }, ids.todo)
  const WAS = [['Plain card', true], ['Five people', false], ['Much talked about', false], ['Weekly report', true]]
  await log(page)
  await k.press('Enter')
  const born = [await eventually(page, cards, WAS.concat([['Plain card', false]])), await log(page)]
  // The dialog goes on with the new card, and the keyboard stays inside it.
  await until(page, (id) => window.__x.attr('card-dialog', 'data-id') !== id && window.__x.at().layer === 'card-dialog', ids.plain, 2500)
  await k.held('Enter on "Create card from template" in the dialog')
  const went = [await X(page, 'layers'), (await X(page, 'at')).layer, (await X(page, 'attr', 'card-dialog', 'data-id')) !== ids.plain, (await X(page, 'toasts')).map((toast) => toast[1]).filter((text) => text.startsWith('Card'))]
  await k.press('Control+z')
  const unborn = [await eventually(page, cards, WAS), await log(page)]
  // The card the dialog showed is gone: the dialog closes, and the keyboard is on the card it was first opened from.
  await closed(k, 'Ctrl+Z, which takes back the card the dialog shows,', [], 'card-tile', ids.plain)
  t.eq([born, went, unborn], [[WAS.concat([['Plain card', false]]), ['local:Create card from template']], [DLG, 'card-dialog', true, ['Card “Plain card” created from template']], [WAS, ['undo:Create card from template']]], 'X11: Enter on "Create card from template" in the dialog of a template makes a card, in one step; the dialog goes on with the new card and says so in a toast; Ctrl+Z takes the card back')
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.held('Enter on the card again')
  await k.press('Escape')
  await closed(k, 'Escape in the card dialog', [], 'card-tile', ids.plain)

  // ---- a card with many comments: the older ones ----
  await k.card(ids.talk)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.to('comments-older')
  const older = [await X(page, 'told', 'comments-older'), await X(page, 'count', 'comments-item')]
  await k.press('Enter')
  await until(page, () => window.__x.count('comments-item') === 24)
  const all = await k.held('Enter on "Show older comments"')
  t.eq([older, await X(page, 'count', 'comments-item'), all.layer, await X(page, 'shown', 'comments-older'), await X(page, 'names', q('card-dialog')), await X(page, 'roles')], [[['button', 'Show older comments, 4 more'], 20], 24, 'card-dialog', 0, [], []], 'X11: a card with 24 comments shows 20 and a button that says how many more there are; Enter on it shows them all, the button goes, and the keyboard is still on a control inside the dialog')
  note(name, 'after the older comments', all)
  await k.press('Escape')
  await closed(k, 'Escape in the dialog of the card with many comments', [], 'card-tile', ids.talk)
  await k.finish()
}

/**
 * From the tiles: what the extras show there is told in words; dates with a repeat rule and the next card; the
 * cover and the template from the card menu; the button next to "Add a card"; the estimate unit from the list menu.
 */
async function legBoard() {
  const name = 'board'
  const ids = fx.ids
  const page = await open('together-keys-board.html')
  const k = keyboard(page, name)
  const has = (id, ...names) => () => fields(page, id, names)
  /** The cards of the first list, as the store has them. */
  const todo = (...names) => () =>
    inPage(page, ([x, list]) => {
      const s = window.planfile.store
      return s.children(x, 'card').filter((c) => s.value(c, 'archived') !== true).map((c) => list.map((field) => s.value(c, field)))
    }, [ids.todo, names])
  const idsOf = () => inPage(page, (x) => window.planfile.store.children(x, 'card').map((c) => c.id), ids.todo)
  const toasts = async (start) => (await X(page, 'toasts')).map((toast) => toast[1]).filter((text) => text.startsWith(start))

  // ---- what is told of the board as it stands ----
  const told = (test, id) => X(page, 'told', test, id)
  t.eq(
    {
      faces: [await told('card-members', ids.five), await X(page, 'text', 'card-face-more', ids.five), (await told('card-face-more', ids.five))[1]],
      repeat: await told('card-repeat', ids.dated),
      dates: [await X(page, 'text', 'card-due', ids.dated), (await told('card-due', ids.dated))[1]],
      comments: [await X(page, 'text', 'comments-badge', ids.talk), (await told('comments-badge', ids.talk))[1]],
      estimate: [await X(page, 'text', 'card-estimate', ids.five), (await told('card-estimate', ids.five))[1]],
      covers: [await told('cover-tile', ids.dated), await X(page, 'attr', 'cover-tile', 'data-size', ids.dated), await told('cover-tile', ids.whole), await X(page, 'attr', 'cover-tile', 'data-size', ids.whole)],
      template: await X(page, 'text', 'template-flag', ids.pattern),
      sums: [await told('list-estimate', ids.todo), await told('list-estimate', ids.doing), await told('list-estimate', ids.done)],
      limit: await told('list-count', ids.todo),
    },
    {
      faces: [['img', 'Members: Ann Lee, Bob Stone, Cy Young, Dee Park, Eve Moss'], '+2', 'Dee Park, Eve Moss'],
      repeat: ['img', 'Repeats weekly'],
      dates: ['Dec 22 – 28, 9:30 AM', 'Due'],
      comments: ['24', '24 comments'],
      estimate: ['5', 'Estimate: 5 points'],
      covers: [['img', 'Green cover'], 'band', ['img', 'Blue cover'], 'full'],
      template: 'Template',
      sums: [['img', 'Estimates: 7.5 points, none done'], ['img', 'Estimates: 11 points, none done'], ['img', 'Estimates: 1 point, all done']],
      limit: ['img', '4 cards, limit 4'],
    },
    'X11: what the extras put on a card and a list head is told in words: the faces are one image named with every member, the repeat mark is an image named "Repeats weekly", a cover an image named by its colour, the template flag reads "Template", the comment count ("24 comments") and the estimate ("Estimate: 5 points") have their words as a name, and the sum of a list is an image named with the unit',
  )
  t.eq([await X(page, 'names'), await X(page, 'roles')], [[], []], 'X11: on the board with every extra on it nothing that can be pressed is without a name, and no role lacks its state')

  // ---- dates: a start date, a due date and a repeat rule, typed and chosen in the popover the key d opens ----
  await k.card(ids.plain)
  await k.press('d')
  await opened(k, 'the popover "Dates" (the key d on a card)', 'due-picker', 'due-today', 'dialog', 'Dates')
  await k.to('dates-start')
  await k.type('12282026')
  await k.to('due-date')
  await k.type('12312026')
  await k.to('dates-repeat')
  await k.press('ArrowDown', 'ArrowDown', 'ArrowDown')
  t.eq([await told('dates-start'), await told('due-date'), await told('due-time'), await told('dates-repeat'), await inPage(page, () => document.querySelector('[data-test="dates-repeat"]').value), await X(page, 'names', q('due-picker'))], [['date', 'Start date'], ['date', 'Due date'], ['time', 'Time (optional)'], ['combobox', 'Repeat'], 'weekly', []], 'X11: the fields of the popover "Dates" are named ("Start date", "Due date", "Time (optional)", "Repeat"); three presses of ArrowDown in "Repeat" choose "Weekly"')
  await shot(page, 'keys-dates-on-card')
  await k.to('due-save')
  const RULE = { unit: 'week', every: 1 }
  await step(k, 'a start date, a due date and a repeat rule are typed and chosen in the popover, and Enter on "Save" writes them', () => k.press('Enter'), has(ids.plain, 'start', 'due', 'recur'), [null, null, null], ['2026-12-28', '2026-12-31', RULE], 'Set dates', { redo: true })
  await closed(k, '"Save" in the popover "Dates"', [], 'card-tile', ids.plain)
  t.eq([await seen(page, 'text', ['card-due', ids.plain], 'Dec 28 – 31'), await told('card-repeat', ids.plain)], ['Dec 28 – 31', ['img', 'Repeats weekly']], 'X11: the card now shows its span and the repeat mark, named in words')

  // ---- done: Space on the card, and its next card ----
  const LIST = [['Plain card', false, '2026-12-31', RULE], ['Five people', false, null, null], ['Much talked about', false, null, null], ['Weekly report', false, null, null]]
  const NEXT = [['Plain card', true, '2026-12-31', null], ['Plain card', false, '2027-01-07', RULE]].concat(LIST.slice(1))
  await log(page)
  await k.press('Space')
  const done = [await eventually(page, todo('title', 'done', 'due', 'recur'), NEXT), await log(page)]
  await until(page, () => window.__x.toasts().some((toast) => toast[1].startsWith('Done.')), null, 2500)
  const said = await toasts('Done.')
  await k.held('Space on a repeating card', 'card-tile', ids.plain)
  const next = (await idsOf())[1]
  await k.press('ArrowDown')
  await k.held('ArrowDown to the next card of a repeating one', 'card-tile', next)
  await k.press('Control+z')
  const undone = [await eventually(page, todo('title', 'done', 'due', 'recur'), LIST), await log(page)]
  await frames(page)
  // The card the keyboard was on is gone: the focus is on a card of that list, not on the page.
  const after = await k.held('Ctrl+Z took the next card away under the keyboard', 'card-tile')
  t.eq([done, said, undone, (await idsOf()).includes(after.on && after.on[1])], [[NEXT, ['local:Mark card done']], ['Done. The next one is due Jan 7, 2027.'], [LIST, ['undo:Mark card done']], true], 'X11: Space on the card marks it done and makes its next card right behind it (the dates a week on, the rule with it), in one step that a toast tells of; Ctrl+Z takes both back, and the keyboard, which was on the next card, is on a card of that list')

  // ---- the card menu: the rows of the extras, the cover, the template ----
  await k.card(ids.plain)
  await k.press('e')
  await k.shown('card-menu-pop')
  await k.held('the key e opened the card menu')
  t.eq([await told('card-menu-members'), await told('card-menu-due'), await told('card-menu-cover'), await told('card-menu-template'), await X(page, 'names', q('card-menu-pop')), await X(page, 'roles')], [['menuitem', 'Members…'], ['menuitem', 'Dates…'], ['menuitem', 'Cover…'], ['menuitem', 'Make template'], [], []], 'X11: the rows the extras add to the card menu are menu items with their names ("Members…", "Dates…", "Cover…", "Make template")')
  await k.to('card-menu-cover', null, 'ArrowDown', 30)
  await k.press('Enter')
  await opened(k, 'the popover "Cover" ("Cover…" of the card menu)', 'cover-picker', 'cover-color', 'dialog', 'Cover')
  await step(k, 'Space on a colour of the popover gives the card a cover', () => k.press('Space'), has(ids.plain, 'cover'), [null], ['green'], 'Set cover', { redo: true })
  t.eq([await seen(page, 'told', ['cover-tile', ids.plain], ['img', 'Green cover']), await X(page, 'attr', 'cover-color', 'aria-checked')], [['img', 'Green cover'], 'true'], 'X11: the band on the card is told as "Green cover", and the colour in the popover says that it is checked')
  await shot(page, 'keys-cover-on-card')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Cover"', [], 'card-tile', ids.plain)

  await k.press('e')
  await k.shown('card-menu-pop')
  await k.to('card-menu-template', null, 'ArrowDown', 30)
  await step(k, 'Enter on "Make template" of the card menu makes the card a template', () => k.press('Enter'), has(ids.plain, 'template'), [false], [true], 'Make template', { redo: true })
  await closed(k, '"Make template" of the card menu', [], 'card-tile', ids.plain)
  t.eq(await seen(page, 'text', ['template-flag', ids.plain], 'Template'), 'Template', 'X11: the card carries the flag "Template", in words')
  await k.press('e')
  await k.shown('card-menu-pop')
  await k.to('card-menu-template-create', null, 'ArrowDown', 30)
  const TITLES = [['Plain card'], ['Five people'], ['Much talked about'], ['Weekly report']]
  await log(page)
  await k.press('Enter')
  const born = [await eventually(page, todo('title'), TITLES.concat([['Plain card']])), await log(page)]
  const baby = (await idsOf())[4]
  await k.held('"Create card from template" of the card menu: the keyboard goes to the new card', 'card-tile', baby)
  await k.press('Control+z')
  const unborn = [await eventually(page, todo('title'), TITLES), await log(page)]
  await frames(page)
  const then = await k.held('Ctrl+Z took the new card away under the keyboard', 'card-tile')
  t.eq([born, unborn, (await idsOf()).includes(then.on && then.on[1])], [[TITLES.concat([['Plain card']]), ['local:Create card from template']], [TITLES, ['undo:Create card from template']], true], 'X11: "Create card from template" in the menu of a template makes a card at the end of its list and puts the keyboard on it; Ctrl+Z takes the card back, and the keyboard is on a card of that list')

  // ---- the button next to "Add a card": from a card End, then Tab ----
  await k.card(ids.pattern)
  await k.press('End')
  await k.held('End on a card', 'card-tile', (await idsOf())[3])
  const trail = []
  for (let i = 0; i < 6 && (trail[trail.length - 1] || [])[0] !== 'template-open'; i++) {
    await k.press('Tab')
    trail.push(await X(page, 'focus'))
  }
  await k.held('Tab from the last card of a list', 'template-open', ids.todo)
  const stops = trail.map((on) => on && on[0])
  t.eq([stops.slice(-2), stops.length <= 4, await told('template-open', ids.todo), await X(page, 'attr', 'template-open', 'aria-haspopup', ids.todo)], [['composer-open', 'template-open'], true, ['button', 'Create card from template…'], 'dialog'], 'X11: the button next to "Add a card" is the Tab stop right behind "Add a card" (from a card: End, then Tab, ' + stops.length + ' times); it is a button named "Create card from template…" that says it opens a dialog')
  await k.press('Enter')
  await opened(k, 'the popover "Card templates" (Enter on the button next to "Add a card")', 'template-picker', 'template-pick', 'dialog', 'Card templates')
  await shot(page, 'keys-template-picker')
  t.eq([await told('template-pick', ids.pattern), await told('template-edit', ids.pattern), await told('template-close')], [['button', 'Weekly report #4'], ['button', 'Edit the template “Weekly report”'], ['button', 'Close']], 'X11: a row of the popover is a button named with the template, its "Edit" a button that names the template too')
  await k.press('ArrowDown')
  await k.held('ArrowDown in the templates', 'template-pick', ids.pattern)
  await k.press('ArrowRight')
  await k.held('ArrowRight in a row of the templates', 'template-edit', ids.pattern)
  await k.press('ArrowLeft')
  await k.held('ArrowLeft in a row of the templates', 'template-pick', ids.pattern)
  const WITH = TITLES.concat([['Weekly report']])
  await log(page)
  await k.press('Enter')
  const picked = [await eventually(page, todo('title'), WITH), await log(page)]
  const copy = (await idsOf())[4]
  await k.held('Enter on a template: the keyboard goes to the new card', 'card-tile', copy)
  const news = [await toasts('Card'), await X(page, 'layers'), await told('list-count', ids.todo)]
  await k.press('Control+z')
  const unpicked = [await eventually(page, todo('title'), TITLES), await log(page)]
  await frames(page)
  const where = await k.held('Ctrl+Z took the card from the template away under the keyboard', 'card-tile')
  t.eq([picked, news, unpicked, (await idsOf()).includes(where.on && where.on[1])], [[WITH, ['local:Create card from template']], [['Card “Weekly report” created from template'], [], ['img', '5 cards, limit 4, over the limit']], [TITLES, ['undo:Create card from template']], true], 'X11: the arrow keys walk the templates (Down and Up the rows, Right to "Edit" and Left back); Enter on one makes its card at the end of that list, in one step that a toast tells of, the popover closes and the keyboard is on the new card; the count of the list says that it is over its limit; Ctrl+Z takes the card back and leaves the keyboard on a card of the list')

  // "Edit" of a row opens the template itself; Escape there, and the keyboard is back at the button
  await k.card(ids.pattern)
  await k.to('template-open', ids.todo, 'Tab', 6)
  await k.press('Space')
  await opened(k, 'the popover "Card templates" (Space on the button)', 'template-picker', 'template-pick', 'dialog', 'Card templates')
  await k.to('template-edit', ids.pattern, 'Tab', 6)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.held('Enter on "Edit" of a template opened its dialog')
  t.eq([await X(page, 'layers'), await X(page, 'told', 'card-dialog'), await X(page, 'attr', 'card-dialog', 'data-id')], [['card-dialog'], ['dialog', 'Card: Weekly report'], ids.pattern], 'X11: Enter on "Edit" of a row opens the template itself, in the card dialog, in place of the popover')
  await k.press('Escape')
  await closed(k, 'Escape in the dialog of the template', [], 'template-open', ids.todo)

  // ---- the estimate unit, from the list menu ----
  await k.card(ids.dated)
  await k.press('Home')
  await k.press('Shift+Tab')
  await k.held('Shift+Tab from the first card of a list', 'list-menu', ids.doing)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  await k.held('Enter on "List actions"')
  t.eq([await told('list-menu-estimate-unit'), await X(page, 'names', q('list-menu-pop')), await X(page, 'roles')], [['menuitem', 'Estimate unit: points…'], [], []], 'X11: the row the estimates add to the list menu is a menu item that names the unit in force ("Estimate unit: points…")')
  await k.to('list-menu-estimate-unit', null, 'ArrowDown', 30)
  await k.press('Enter')
  await opened(k, 'the popover "Estimate unit" ("Estimate unit…" of the list menu)', 'estimate-unit-pop', 'estimate-unit-input', 'dialog', 'Estimate unit')
  await shot(page, 'keys-estimate-unit')
  await trap(k, 'the popover "Estimate unit"', 'estimate-unit-pop')
  const unit = () => inPage(page, () => { const s = window.planfile.store; const held = s.value(s.get('ws'), 'settings'); return held && held.estimateUnit !== undefined ? held.estimateUnit : null })
  const words = async () => [await told('list-estimate', ids.doing), (await told('card-estimate', ids.dated))[1]]
  t.eq([await told('estimate-unit-input'), await inPage(page, () => document.querySelector('[data-test="estimate-unit-input"]').value), await told('estimate-unit-pick', 'hours'), await words()], [['textbox', 'Count estimates in'], 'points', ['button', 'hours'], [['img', 'Estimates: 11 points, none done'], 'Estimate: 3 points']], 'X11: the field of the popover is named ("Count estimates in") and holds the unit in force; the common units are buttons with their word')
  await k.to('estimate-unit-pick', 'hours')
  await log(page)
  await k.press('Enter')
  const set = [await eventually(page, unit, 'hours'), await log(page)]
  // The popover closes, and the keyboard is back on the button of the list menu it came from.
  await closed(k, 'Enter on a unit', [], 'list-menu', ids.doing)
  const now = [await toasts('Estimates'), await eventually(page, words, [['img', 'Estimates: 11 hours, none done'], 'Estimate: 3 hours'])]
  await k.press('Control+z')
  const unset = [await eventually(page, unit, null), await log(page)]
  t.eq([set, now, unset], [['hours', ['local:Change estimate unit']], [['Estimates are now counted in “hours”'], [['img', 'Estimates: 11 hours, none done'], 'Estimate: 3 hours']], [null, ['undo:Change estimate unit']]], 'X11: Enter on a unit of the popover changes the unit of the workspace, in one step that a toast tells of; the sums and the cards say the new word; Ctrl+Z takes it back')
  // typed: the field, Enter
  await k.held('the unit was changed and changed back', 'list-menu', ids.doing)
  await k.press('Space')
  await k.shown('list-menu-pop')
  await k.to('list-menu-estimate-unit', null, 'ArrowDown', 30)
  await k.press('Space')
  await opened(k, 'the popover "Estimate unit" (Space on the row of the menu)', 'estimate-unit-pop', 'estimate-unit-input', 'dialog', 'Estimate unit')
  await k.press('Control+a')
  await k.type('sheep')
  await step(k, 'a unit typed into the field and Enter changes the unit too', () => k.press('Enter'), unit, null, 'sheep', 'Change estimate unit', { redo: true })
  t.eq([await X(page, 'layers'), await X(page, 'focus'), await eventually(page, words, [['img', 'Estimates: 11 sheep, none done'], 'Estimate: 3 sheep'])], [[], ['list-menu', ids.doing], [['img', 'Estimates: 11 sheep, none done'], 'Estimate: 3 sheep']], 'X11: with the typed unit the popover is closed, the keyboard on the button of the list menu, and the sums say the word')
  await k.press('Enter')
  await k.shown('list-menu-pop')
  await k.to('list-menu-estimate-unit', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.shown('estimate-unit-pop')
  await k.held('the popover of the unit, once more', 'estimate-unit-input')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Estimate unit"', [], 'list-menu', ids.doing)
  await k.finish()
}

/**
 * Lanes: the "Group" button, by label and by member; a card is moved into another lane with Shift and an arrow key;
 * a lane is folded.
 */
async function legLanes() {
  const name = 'lanes'
  const ids = fx.ids
  const page = await open('together-keys-lanes.html')
  const k = keyboard(page, name)
  const has = (id, ...names) => () => fields(page, id, names)
  const grouped = () => inPage(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes'))
  const lanesOf = () => inPage(page, () => Array.from(document.querySelectorAll('[data-test="lane"]'), (el) => [el.querySelector('[data-test="lane-fold"]').textContent, el.querySelector('[data-test="lane-fold"]').getAttribute('aria-expanded'), el.querySelector('[data-test="lane-count"]').textContent]))
  const told = (test, id) => X(page, 'told', test, id)

  const state = (key) => inPage(page, (x) => window.__ctx.state.get(x) || null, key)
  /** The cards of the first list as the page shows them: [lane, title], in the order of the page. */
  const shown = () => inPage(page, (x) => Array.from(document.querySelectorAll('[data-test="list-column"][data-id="' + x + '"] [data-test="card-tile"]'), (el) => [(el.closest('[data-test="lane-cell"]') || el).getAttribute('data-lane'), el.querySelector('[data-test="card-title"]').textContent]), ids.todo)

  await k.card(ids.plain)
  // The "Group" button stands right of the filter, before the lists.
  await k.to('lanes-button', null, 'Shift+Tab', 12)
  await k.held('Shift+Tab from a card of the first list', 'lanes-button')
  t.eq([await told('lanes-button'), await X(page, 'attr', 'lanes-button', 'aria-haspopup'), await X(page, 'attr', 'lanes-button', 'aria-expanded')], [['button', 'Group'], 'menu', 'false'], 'X11: "Group" is a button that says it opens a menu, and that it is not open')
  await log(page)
  await k.press('Enter')
  await k.shown('lanes-pop')
  const menu = await k.held('Enter on "Group"', 'lanes-by-none')
  t.eq(
    [menu.layer, (await told('lanes-pop'))[0], await told('lanes-by-none'), await told('lanes-by-label'), await told('lanes-by-member'), await X(page, 'attr', 'lanes-by-none', 'aria-checked'), await X(page, 'attr', 'lanes-by-label', 'aria-checked'), await X(page, 'names', q('lanes-pop')), await X(page, 'roles'), await X(page, 'attr', 'lanes-button', 'aria-expanded')],
    ['lanes-pop', 'menu', ['menuitemradio', 'None'], ['menuitemradio', 'Label'], ['menuitemradio', 'Members'], 'true', 'false', [], [], 'true'],
    'X11: Enter on "Group" opens a menu with the focus on its first row; "None", "Label" and "Members" are radio menu items, the one in force checked, and the button says that it is open',
  )
  await shot(page, 'keys-group-menu')
  if ((await leaves(k, 'the menu of "Group"', 'lanes-pop', 'lanes-button')) === 'round') await k.press('Escape')
  await k.held('the menu of "Group" is closed again', 'lanes-button')
  await k.press('Space')
  await k.shown('lanes-pop')
  await k.held('Space on "Group"', 'lanes-by-none')
  await k.press('Escape')
  await closed(k, 'Escape in the menu of "Group"', [], 'lanes-button')
  await k.press('Enter')
  await k.shown('lanes-pop')
  await k.to('lanes-by-label', null, 'ArrowDown', 6)
  await k.press('Enter')
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === 'label')
  await k.held('Enter on "Label" of the menu', 'lanes-button')
  const lanes = await lanesOf()
  const at = (title) => lanes.findIndex((lane) => lane[0] === title)
  t.eq(
    [await grouped(), await state('lanes'), await log(page), await X(page, 'layers'), await told('lanes-button'), [at('bug') >= 0, at('bug') < at('design'), at('design') < at('No label'), at('No label') === lanes.length - 1], await shown()],
    ['label', { [ids.board]: 'label' }, [], [], ['button', 'Group: Label'], [true, true, true, true], [[ids.bug, 'Five people'], [ids.design, 'Weekly report'], ['none', 'Plain card'], ['none', 'Much talked about']]],
    'X11: Enter on "Label" groups the board by label: a lane for "bug", one for "design" behind it and "No label" last, every card in the lane of its first label; the choice is a state of the page (nothing is written to the store, so there is nothing for Ctrl+Z); the menu is closed and the keyboard is on the button, which now reads "Group: Label"',
  )
  t.eq([await told('lane-fold'), await X(page, 'attr', 'lane-fold', 'aria-expanded'), await told('lane-count'), await told('lane-cell'), await X(page, 'names'), await X(page, 'roles')], [['button', 'bug'], 'true', ['img', '2 cards'], ['group', 'bug'], [], []], 'X11: a lane is told: its header is a button named after the lane that says it is open, its count an image named in words ("2 cards"), its part of a list a group named after the lane; nothing on the board in lanes is without a name')
  await shot(page, 'keys-lanes-by-label')

  // ---- a card goes into another lane: Shift and an arrow key ----
  await k.card(ids.plain)
  await k.held('the arrow keys went to a card in a lane', 'card-tile', ids.plain)
  await step(k, 'Shift+ArrowUp on the first card of its lane puts it into the lane above, with the label of that lane', () => k.press('Shift+ArrowUp'), has(ids.plain, 'labels'), [[]], [[ids.design]], 'Move card', { redo: true })
  await k.held('Shift+ArrowUp moved the card into another lane', 'card-tile', ids.plain)
  t.eq(await eventually(page, shown, [[ids.bug, 'Five people'], [ids.design, 'Weekly report'], [ids.design, 'Plain card'], ['none', 'Much talked about']]), [[ids.bug, 'Five people'], [ids.design, 'Weekly report'], [ids.design, 'Plain card'], ['none', 'Much talked about']], 'X11: the card now stands in the lane "design", behind its last card, and the keyboard is still on it')
  await step(k, 'Shift+ArrowDown on the last card of its lane puts it into the lane below, and the label comes off', () => k.press('Shift+ArrowDown'), has(ids.plain, 'labels'), [[ids.design]], [[]], 'Move card', { redo: true })
  await k.held('Shift+ArrowDown moved the card back', 'card-tile', ids.plain)

  // ---- a lane is folded ----
  await k.to('lanes-button', null, 'Shift+Tab', 40)
  await k.to('lane-fold', null, 'Tab', 8)
  await log(page)
  await k.press('Enter')
  await until(page, () => window.__x.attr('lane-fold', 'aria-expanded') === 'false')
  await k.held('Enter on the header of a lane', 'lane-fold')
  const folded = [await X(page, 'attr', 'lane-fold', 'aria-expanded'), await X(page, 'attr', 'lane', 'data-folded') !== null, await state('lanesFolded'), (await shown()).map((row) => row[1]).includes('Five people'), await log(page), await X(page, 'roles')]
  await shot(page, 'keys-lane-folded')
  await k.press('Space')
  await until(page, () => window.__x.attr('lane-fold', 'aria-expanded') === 'true')
  await k.held('Space on the header of a folded lane', 'lane-fold')
  t.eq([folded, await X(page, 'attr', 'lane-fold', 'aria-expanded'), await state('lanesFolded'), (await shown()).map((row) => row[1]).includes('Five people')], [['false', true, { [ids.board]: ['label:' + ids.bug] }, false, [], []], 'true', { [ids.board]: [] }, true], 'X11: Enter on the header of a lane folds it (the button says so, its cards are off the page, the store is not written), the keyboard stays on the header, and Space unfolds it again')

  // ---- by member ----
  await k.to('lanes-button', null, 'Shift+Tab', 40)
  await k.press('Enter')
  await k.shown('lanes-pop')
  await k.to('lanes-by-member', null, 'ArrowDown', 6)
  await k.press('Space')
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === 'member')
  await k.held('Space on "Members" of the menu', 'lanes-button')
  const rows = await lanesOf()
  const row = (title) => rows.findIndex((lane) => lane[0] === title)
  const [ann, , , , eve] = ids.people
  t.eq(
    [await grouped(), await state('lanes'), await told('lanes-button'), [row('Ann Lee') >= 0, row('Ann Lee') < row('Eve Moss'), row('Eve Moss') < row('No members'), row('No members') === rows.length - 1], await shown()],
    ['member', { [ids.board]: 'member' }, ['button', 'Group: Members'], [true, true, true, true], [[ann, 'Five people'], [ann, 'Much talked about'], ['none', 'Plain card'], ['none', 'Weekly report']]],
    'X11: Space on "Members" groups the board by member, as Enter does: a lane for every member in their order and "No members" last; a card with several people stands once, under the first of them',
  )
  await shot(page, 'keys-lanes-by-member')
  await k.card(ids.plain)
  await step(k, 'Shift+ArrowUp puts the card into the lane of a member, and so on that member', () => k.press('Shift+ArrowUp'), has(ids.plain, 'assignees'), [[]], [[eve]], 'Move card', { redo: true })
  await k.held('Shift+ArrowUp moved the card into the lane of a member', 'card-tile', ids.plain)
  t.eq([await eventually(page, shown, [[ann, 'Five people'], [ann, 'Much talked about'], [eve, 'Plain card'], ['none', 'Weekly report']]), await X(page, 'told', 'card-members', ids.plain)], [[[ann, 'Five people'], [ann, 'Much talked about'], [eve, 'Plain card'], ['none', 'Weekly report']], ['img', 'Member: Eve Moss']], 'X11: the card stands in the lane "Eve Moss" and carries her face, told in words')

  // ---- and no grouping again ----
  await k.to('lanes-button', null, 'Shift+Tab', 40)
  await k.press('Enter')
  await k.shown('lanes-pop')
  t.eq([await X(page, 'attr', 'lanes-by-member', 'aria-checked'), await X(page, 'attr', 'lanes-by-none', 'aria-checked'), await X(page, 'roles')], ['true', 'false', []], 'X11: the menu of "Group" says which grouping is in force ("Members" is checked)')
  await k.to('lanes-by-none', null, 'ArrowUp', 6)
  await k.press('Enter')
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === null)
  await k.held('Enter on "None" of the menu', 'lanes-button')
  t.eq([await grouped(), await X(page, 'count', 'lane'), await told('lanes-button'), await X(page, 'names'), await X(page, 'roles')], [null, 0, ['button', 'Group'], [], []], 'X11: Enter on "None" takes the lanes away again, and the button reads "Group"')
  await k.finish()
}

/**
 * The shortcuts sheet against the keys: every row that a module handed in is listed with its keys, no key is listed
 * twice, and on a card no key does something that the sheet does not name.
 */
async function legTable() {
  const name = 'table'
  const ids = fx.ids
  const page = await open('together-keys-table.html')
  const k = keyboard(page, name)
  await k.card(ids.plain)
  await k.press('?')
  await opened(k, 'the shortcuts sheet (the key ? on a card)', 'shortcuts', 'shortcuts-close', 'dialog', 'Keyboard shortcuts')
  await shot(page, 'keys-shortcuts-sheet')
  const rows = await X(page, 'combos')
  const handed = await X(page, 'handed')
  note(name, 'handed', handed)
  note(name, 'rows', rows.map((row) => row.slice(0, 3)))
  const owner = new Map()
  const twice = []
  for (const [id, , combos] of rows) {
    for (const combo of combos) {
      if (owner.has(combo)) twice.push(combo + ' is listed for "' + owner.get(combo) + '" and for "' + id + '"')
      owner.set(combo, id)
    }
  }
  const short = handed.filter(([id, keys, can]) => can && !same((rows.find((row) => row[0] === id) || [])[2], keys.map(shownAs))).map(([id, keys]) => '"' + id + '" asked for ' + keys.join(' '))
  t.eq([twice, short, handed.length > 0], [[], [], true], 'X11: in the shortcuts sheet of the board with every extra no key is listed for two rows, and every row that a module handed in (' + handed.length + ') is listed with every key it asked for')
  const row = (id) => (rows.find((one) => one[0] === id) || [null, null, null])[2]
  t.eq([row('members'), row('due'), row('select'), row('select-to'), row('select-all'), row('select-bar'), row('move-up-down')], [['M'], ['D'], ['X'], ['Shift+X'], ['Ctrl+A'], ['A'], ['Shift+↑', 'Shift+↓']], 'X11: the sheet lists the keys of the extras, each in a row of its own: M (members), D (dates), X, Shift+X, Ctrl+A and A (selecting cards, and the way to the bar), and Shift with Up or Down, which in lanes takes a card into another lane')
  await trap(k, 'the shortcuts sheet', 'shortcuts')
  await k.press('Escape')
  await closed(k, 'Escape in the shortcuts sheet', [], 'card-tile', ids.plain)

  // ---- every key on a card: what is taken is listed ----
  const listed = new Set(rows.flatMap((row) => row[2]))
  const KEYS = [...'abcdefghijklmnopqrstuvwxyz0123456789,./;\'[]-=`'].concat([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((cap) => 'Shift+' + cap), ['?', '!', '+', '<', '>', 'Backslash', 'Delete', 'Backspace', 'Insert', 'F2', 'Control+a'])
  const picked = () => inPage(page, () => window.__ctx.selection.ids().length)
  const taken = []
  const twofold = []
  await X(page, 'took')
  await log(page)
  for (const key of KEYS) {
    await k.press(key)
    await frames(page)
    const last = (await X(page, 'took')).pop()
    const did = [await X(page, 'layers'), await log(page), (await picked()) ? ['selected'] : []]
    if (last && last[1]) taken.push(last[0])
    if (did[0].length + did[1].length + did[2].length > 1) twofold.push(key + ': ' + JSON.stringify(did))
    // back to where it was: close what opened, let go of what was selected, take back what was written, go to the card again
    for (let i = 0; i < 3 && ((await X(page, 'layers')).length || (await X(page, 'field')) || (await picked())); i++) await k.press('Escape')
    for (const line of did[1]) {
      if (!line.startsWith('local:')) continue
      const n = await inPage(page, () => window.__x.log.length)
      await k.press('Control+z')
      await until(page, (m) => window.__x.log.length > m, n)
    }
    if (await inPage(page, () => window.__ctx.state.get('view') === 'timeline')) await k.press('t') // the other view: the same key leads back
    await log(page)
    await X(page, 'took')
    await k.card(ids.plain)
  }
  note(name, 'taken', taken, 'twofold', twofold)
  t.eq([taken.filter((key) => !listed.has(shownAs(key))), twofold, ['m', 'd', 'x', 'Shift+x', 'a', 'Ctrl+a'].filter((key) => !taken.includes(key))], [[], [], []], 'X11: of ' + KEYS.length + ' keys pressed on a card, each of the ' + taken.length + ' that are taken is a key the shortcuts sheet lists (m, d, x, Shift+x, a and Ctrl+a among them); none does two things (opens two layers, writes two steps, or selects and does something else)')
  await k.finish()
}

/**
 * With single-key shortcuts switched off (the switch in the shortcuts sheet): the letters do nothing, and every one
 * of the extras is still within reach with Tab, the arrow keys, Enter and the menus.
 */
async function legQuiet() {
  const name = 'quiet'
  const ids = fx.ids
  const page = await open('together-keys-quiet.html')
  const k = keyboard(page, name)
  const has = (id, ...names) => () => fields(page, id, names)
  const told = (test, id) => X(page, 'told', test, id)
  const state = (key) => inPage(page, (x) => { const value = window.__ctx.state.get(x); return value === undefined ? null : value }, key)
  const picked = () => inPage(page, () => window.__ctx.selection.ids())

  const [ann] = ids.people
  /** From the card the keyboard is on: Tab to its menu button, Enter, the arrow keys to `row`, Enter. */
  const viaMenu = async (id, row) => {
    await k.to('card-menu', id, 'Tab', 3)
    await k.press('Enter')
    await k.shown('card-menu-pop')
    await k.to(row, null, 'ArrowDown', 30)
    await k.press('Enter')
  }

  await k.card(ids.plain)
  await k.press('?')
  await k.shown('shortcuts')
  await k.to('shortcuts-single')
  const before = [await told('shortcuts-single'), await X(page, 'attr', 'shortcuts-single', 'aria-checked'), await X(page, 'text', 'shortcuts-single-note')]
  await k.press('Space')
  await until(page, () => window.__x.attr('shortcuts-single', 'aria-checked') === 'false')
  await k.held('Space on the switch', 'shortcuts-single')
  const off = (await X(page, 'combos')).filter((row) => row[3].includes(true)).map((row) => row[0])
  t.eq(
    [before[0], before[1], ['M', 'D', 'X', 'A'].filter((cap) => !new RegExp('[ (]' + cap + '[, ]').test(before[2])), /Shift\+X/.test(before[2]), await X(page, 'attr', 'shortcuts-single', 'aria-checked'), await state('singleKeys'), ['members', 'due', 'select', 'select-to', 'select-bar'].filter((id) => !off.includes(id)), off.includes('select-all'), await X(page, 'roles'), await X(page, 'names', q('shortcuts'))],
    [['switch', 'Single-key shortcuts'], 'true', [], true, 'false', false, [], false, [], []],
    'X11: the switch "Single-key shortcuts" of the sheet is told as a switch with its state; its note names the keys of the extras among those it turns off (M, D, X, Shift+X, A); Space turns it off, and the rows of those keys are then marked as off, Ctrl+A is not',
  )
  await shot(page, 'keys-singles-off')
  await k.press('Escape')
  await closed(k, 'Escape in the shortcuts sheet', [], 'card-tile', ids.plain)

  // ---- the letters do nothing now ----
  await X(page, 'took')
  await log(page)
  await k.press('m', 'd', 'e', 'l', 'x', 'Shift+X', 'a')
  await frames(page)
  t.eq([await X(page, 'took'), await X(page, 'layers'), await log(page), await X(page, 'focus'), await picked(), await X(page, 'toasts')], [[['m', false], ['d', false], ['e', false], ['l', false], ['x', false], ['Shift+x', false], ['a', false]], [], [], ['card-tile', ids.plain], [], []], 'X11: with the switch off the keys m, d, e, l, x, Shift+x and a on a card are left alone: nothing opens, nothing is written or selected or said, the keyboard stays on the card')

  // ---- and everything is still within reach: Tab, the arrow keys, Enter, the menus ----
  await viaMenu(ids.plain, 'card-menu-members')
  await opened(k, 'the member picker (Tab to the menu button of the card, Enter, "Members…")', 'member-picker', 'member-search', 'dialog', 'Members')
  await k.press('ArrowDown', 'ArrowDown')
  await k.held('ArrowDown twice in the picker that came from the card menu', 'member-toggle', ann)
  await step(k, 'without single keys: a member is assigned (the card menu, "Members…", ArrowDown past "Assign to me", Enter)', () => k.press('Enter'), has(ids.plain, 'assignees'), [[]], [[ann]], 'Assign member')
  await k.press('Escape')
  await closed(k, 'Escape in the member picker that came from the card menu', [], 'card-tile', ids.plain)

  await viaMenu(ids.plain, 'card-menu-due')
  await opened(k, 'the popover "Dates" (the card menu, "Dates…")', 'due-picker', 'due-today', 'dialog', 'Dates')
  await step(k, 'without single keys: a due date is set (the card menu, "Dates…", Enter on "Today")', () => k.press('Enter'), has(ids.plain, 'start', 'due'), [null, null], [null, '2026-12-24'], 'Set due date')
  await closed(k, 'Enter on "Today"', [], 'card-tile', ids.plain)

  await viaMenu(ids.plain, 'card-menu-cover')
  await opened(k, 'the popover "Cover" (the card menu, "Cover…")', 'cover-picker', 'cover-color', 'dialog', 'Cover')
  await step(k, 'without single keys: a cover is chosen (the card menu, "Cover…", Enter on a colour)', () => k.press('Enter'), has(ids.plain, 'cover'), [null], ['green'], 'Set cover')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Cover" that came from the card menu', [], 'card-tile', ids.plain)

  await k.to('card-menu', ids.plain, 'Tab', 3)
  await k.press('Enter')
  await k.shown('card-menu-pop')
  await k.to('card-menu-template', null, 'ArrowDown', 30)
  await step(k, 'without single keys: the card is made a template (the card menu, "Make template")', () => k.press('Enter'), has(ids.plain, 'template'), [false], [true], 'Make template')
  // The menu was opened from its button this time, and that is where the keyboard is again.
  await closed(k, '"Make template" of the card menu, opened from its button,', [], 'card-menu', ids.plain)

  // the dialog: Enter on the card, and Tab to what the extras put into it
  await k.card(ids.plain)
  await k.press('Enter')
  await k.shown('card-dialog')
  const reached = []
  for (const stop of ['members-value', 'dialog-due', 'estimate-input', 'comments-open', 'dialog-act-members', 'dialog-act-due', 'dialog-act-cover', 'dialog-act-template']) reached.push((await k.attempt(stop, ids.plain, 'Tab', 30)) ? stop : null)
  t.eq(reached, ['members-value', 'dialog-due', 'estimate-input', 'comments-open', 'dialog-act-members', 'dialog-act-due', 'dialog-act-cover', 'dialog-act-template'], 'X11: without single keys Enter opens the card, and Tab stops at what each extra put into the dialog: the boxes "Members" and "Dates", the estimate, "Write a comment…", the actions "Members", "Dates", "Cover" and "Make template"')
  await k.press('Escape')
  await closed(k, 'Escape in the card dialog', [], 'card-tile', ids.plain)

  // done, and the next card of a repeating one: Space on the card
  await k.card(ids.dated)
  const doing = () => inPage(page, (x) => { const s = window.planfile.store; return s.children(x, 'card').map((c) => [s.value(c, 'title'), s.value(c, 'done') === true, s.value(c, 'due')]) }, ids.doing)
  const DOING = [['Renew the certificate', false, '2026-12-28T09:30'], ['Whole cover', false, null]]
  await step(k, 'without single keys: Space marks a repeating card done and makes its next one', () => k.press('Space'), doing, DOING, [['Renew the certificate', true, '2026-12-28T09:30'], ['Renew the certificate', false, '2027-01-04T09:30'], DOING[1]], 'Mark card done')
  await k.held('a repeating card was done and not done again', 'card-tile')

  // the sheet "Members": the menu "More"
  await k.card(ids.plain)
  await k.to('app-menu', null, 'Shift+Tab', 40)
  await k.press('Enter')
  await k.shown('app-menu-list')
  t.eq([await told('menu-settings'), await told('menu-shortcuts'), await X(page, 'names', q('app-menu-list')), await X(page, 'roles')], [['menuitem', 'Settings…'], ['menuitem', 'Keyboard shortcuts'], [], []], 'X11: the menu "More" has the rows "Settings…" and "Keyboard shortcuts", as menu items')
  await k.to('menu-settings', null, 'ArrowDown', 30)
  await k.press('Enter')
  await opened(k, 'the sheet "Settings" (the menu "More", "Settings")', 'settings', 'set-tab-general', 'dialog', 'Settings')
  await k.press('Escape')
  await closed(k, 'Escape in the sheet "Members" that came from the menu "More"', [], 'app-menu')

  // the button next to "Add a card"
  await k.card(ids.pattern)
  await k.to('template-open', ids.todo, 'Tab', 6)
  await k.press('Enter')
  await opened(k, 'the popover "Card templates" (Tab to the button next to "Add a card", Enter)', 'template-picker', 'template-pick', 'dialog', 'Card templates')
  // (Tab comes round inside this popover; were it to close it, as it did once, Space on the button opens it again.)
  if ((await leaves(k, 'the popover "Card templates"', 'template-picker', 'template-open', ids.todo)) === 'closed') {
    await k.press('Space')
    await k.shown('template-picker')
    await k.held('the popover of the templates is open again', 'template-pick')
  }
  t.eq([await X(page, 'layers'), (await X(page, 'at')).layer], [['template-picker'], 'template-picker'], 'X11: after the Tab round the popover "Card templates" is open and the keyboard is inside it')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Card templates"', [], 'template-open', ids.todo)

  // the estimate unit: the menu of a list
  await k.card(ids.plain)
  await k.press('Home')
  await k.to('list-menu', ids.todo, 'Shift+Tab', 3)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  await k.to('list-menu-estimate-unit', null, 'ArrowDown', 30)
  await k.press('Enter')
  await opened(k, 'the popover "Estimate unit" (Shift+Tab from the first card to the menu of the list, "Estimate unit…")', 'estimate-unit-pop', 'estimate-unit-input', 'dialog', 'Estimate unit')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Estimate unit"', [], 'list-menu', ids.todo)

  // lanes: "Group", and Shift with an arrow key
  await k.to('lanes-button', null, 'Shift+Tab', 40)
  await k.press('Enter')
  await k.shown('lanes-pop')
  await k.to('lanes-by-label', null, 'ArrowDown', 6)
  await k.press('Enter')
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === 'label')
  await k.card(ids.plain)
  await step(k, 'without single keys: the board is grouped ("Group", "Label") and Shift+ArrowUp puts a card into another lane', () => k.press('Shift+ArrowUp'), has(ids.plain, 'labels'), [[]], [[ids.design]], 'Move card')
  await k.to('lanes-button', null, 'Shift+Tab', 40)
  await k.to('lane-fold', null, 'Tab', 8)
  await k.press('Enter')
  await until(page, () => window.__x.attr('lane-fold', 'aria-expanded') === 'false')
  await k.press('Enter')
  await until(page, () => window.__x.attr('lane-fold', 'aria-expanded') === 'true')
  await k.held('a lane was folded and unfolded without single keys', 'lane-fold')
  await k.to('lanes-button', null, 'Shift+Tab', 8)
  await k.press('Enter')
  await k.shown('lanes-pop')
  await k.press('Enter')
  await until(page, () => document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') === null)
  await k.held('the grouping was taken off', 'lanes-button')

  // selecting: the row "Select" of the card menu, Ctrl+a, and to the bar by the menu or by Tab
  await k.card(ids.plain)
  await viaMenu(ids.plain, 'card-menu-select')
  await k.shown('select-bar')
  const one = await eventually(page, picked, [ids.plain])
  await k.to('card-menu', ids.plain, 'Tab', 3)
  await k.press('Enter')
  await k.shown('card-menu-pop')
  await k.to('card-menu-selected', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.held('without single keys: the row "1 card selected…" of the card menu', 'select-move')
  await k.to('select-clear')
  await k.press('Enter')
  await k.hidden('select-bar')
  await k.held('"Clear" of the bar', 'card-tile', ids.plain)
  await X(page, 'took')
  await k.press('Control+a')
  const four = [(await eventually(page, async () => (await picked()).length, 4)), await X(page, 'took')]
  // by Tab the bar comes after everything on the canvas
  const far = await k.attempt('select-move', null, 'Tab', 60)
  await k.held('Tab from a card, past the lists, to the bar', 'select-move')
  await k.press('Escape')
  await k.hidden('select-bar')
  await k.held('Escape in the bar', 'card-tile')
  t.eq([one, four, far, await picked()], [[ids.plain], [4, [['Ctrl+a', true]]], true, []], 'X11: without single keys a card is selected from its menu ("Select"), the menu of a selected card leads to the bar ("1 card selected…"), Ctrl+a still selects the list, Tab reaches the bar after the last list, and Escape there clears the selection and puts the keyboard on a card. What has no way but its key is Shift+x, "from the card selected last to this one": the cards are then selected one by one, or the whole list')

  // ---- the sheet without its key, and the switch on again ----
  await k.to('app-menu', null, 'Shift+Tab', 60)
  await k.press('Enter')
  await k.shown('app-menu-list')
  await k.to('menu-shortcuts', null, 'ArrowDown', 30)
  await k.press('Enter')
  await opened(k, 'the shortcuts sheet (the menu "More", "Keyboard shortcuts")', 'shortcuts', 'shortcuts-close', 'dialog', 'Keyboard shortcuts')
  await k.to('shortcuts-single')
  await k.press('Enter')
  await until(page, () => window.__x.attr('shortcuts-single', 'aria-checked') === 'true')
  const on = [await X(page, 'attr', 'shortcuts-single', 'aria-checked'), await state('singleKeys')]
  await k.press('Escape')
  await closed(k, 'Escape in the shortcuts sheet that came from the menu "More"', [], 'app-menu')
  await k.card(ids.plain)
  await k.press('m')
  await k.shown('member-picker')
  t.eq([on, await X(page, 'layers')], [['true', true], ['member-picker']], 'X11: with single keys off the shortcuts sheet is still reached from the menu "More"; Enter on its switch turns them on again, and m on a card opens the member picker as before')
  await k.press('Escape')
  await closed(k, 'Escape in the member picker', [], 'card-tile', ids.plain)
  await k.finish()
}

/**
 * Selecting cards: x, Shift+x and Ctrl+a, the key a to the bar and back, each action of the bar, Escape.
 */
async function legSelect() {
  const name = 'select'
  const ids = fx.ids
  const [ann] = ids.people
  const page = await open('together-keys-select.html')
  const k = keyboard(page, name)
  const told = (test, id) => X(page, 'told', test, id)
  const picked = () => inPage(page, () => window.__ctx.selection.ids())
  /** Fields of several cards, as the store has them. */
  const of = (cards, ...names) => async () => {
    const out = []
    for (const id of cards) out.push(await fields(page, id, names))
    return out
  }
  const toasts = async (start) => (await X(page, 'toasts')).map((toast) => toast[1]).filter((text) => text.startsWith(start))

  const TODO = [ids.plain, ids.five, ids.talk, ids.pattern]
  const count = () => X(page, 'text', 'select-count')

  // ---- x, Shift+x, Ctrl+a ----
  await k.card(ids.plain)
  await log(page)
  await X(page, 'took')
  await k.press('x')
  await k.shown('select-bar')
  await k.held('the key x on a card', 'card-tile', ids.plain)
  t.eq(
    [await picked(), await told('card-tile', ids.plain), await X(page, 'attr', 'card-tile', 'data-selected', ids.plain), await told('select-bar'), (await told('select-count'))[0], await count(), await X(page, 'names', q('select-bar')), await X(page, 'names'), await X(page, 'roles'), await log(page)],
    [[ids.plain], ['article', 'Plain card, selected'], 'true', ['group', 'Selected cards'], 'status', '1 card selected', [], [], [], []],
    'X11: x on a card selects it: the card says so in its name ("Plain card, selected"), and a bar comes up that is told as the group "Selected cards", with its count as a status ("1 card selected") and a name on every button; the selection is a state of the page (the store is not written) and the keyboard stays on the card',
  )
  await shot(page, 'keys-select-one')
  await k.press('ArrowDown', 'ArrowDown')
  await k.press('Shift+X')
  const three = [await eventually(page, picked, TODO.slice(0, 3)), await count()]
  await k.held('Shift+x on a card', 'card-tile', ids.talk)
  await k.press('x')
  const two = [await eventually(page, picked, TODO.slice(0, 2)), await told('card-tile', ids.talk)]
  await k.press('Control+a')
  const list = [await eventually(page, picked, TODO), await count()]
  await k.press('Control+a')
  await until(page, () => window.__ctx.selection.ids().length === 7)
  const board = [(await picked()).length, await count(), await inPage(page, () => String(window.getSelection()).length)]
  await k.held('Ctrl+a on a card', 'card-tile', ids.talk)
  t.eq([three, two, list, board, (await X(page, 'took')).filter((press) => !press[1])], [[TODO.slice(0, 3), '3 cards selected'], [TODO.slice(0, 2), ['article', 'Much talked about']], [TODO, '4 cards selected'], [7, '7 cards selected', 0], []], 'X11: two cards further down Shift+x selects from the card selected last to this one (3), x takes the card out again (2, and its name no longer says "selected"), Ctrl+a selects the cards of the list (4) and, pressed again, of the board (7); the page takes each of these keys (Ctrl+a selects no text)')

  // ---- Escape: the selection, and nothing else ----
  await k.press('Escape')
  await k.hidden('select-bar')
  await k.held('Escape with cards selected', 'card-tile', ids.talk)
  t.eq([await picked(), await X(page, 'count', 'select-bar'), await X(page, 'focus'), await log(page)], [[], 0, ['card-tile', ids.talk], []], 'X11: Escape clears the selection and does nothing else: the bar goes, and the keyboard is still on the card it was on')
  await k.press('a')
  await until(page, () => window.__x.toasts().some((toast) => toast[1].startsWith('No card')))
  await k.held('a with no card selected', 'card-tile', ids.talk)
  t.eq([await toasts('No card'), await X(page, 'layers')], [['No card is selected: X selects the card the keyboard is on'], []], 'X11: a with nothing selected goes nowhere and says why, in a toast')

  // ---- a: to the bar, and back to the card ----
  await k.card(ids.plain)
  await k.press('x')
  await k.press('ArrowDown')
  await k.press('x')
  await eventually(page, picked, TODO.slice(0, 2))
  await k.press('a')
  await k.held('a with cards selected', 'select-move')
  const inBar = [await told('select-move'), await X(page, 'attr', 'select-move', 'aria-haspopup'), await told('select-labels'), await X(page, 'attr', 'select-labels', 'aria-haspopup'), await told('select-members'), await told('select-due'), await told('select-done'), await told('select-archive'), await told('select-clear')]
  await shot(page, 'keys-select-bar')
  await k.press('a')
  await k.held('a in the bar', 'card-tile', ids.five)
  t.eq(inBar, [['button', 'Move…'], 'dialog', ['button', 'Labels…'], 'menu', ['button', 'Members…'], ['button', 'Due date…'], ['button', 'Mark done'], ['button', 'Archive'], ['button', 'Clear']], 'X11: a takes the keyboard to the first action of the bar and, pressed again, back to the card it came from; the actions are buttons with their names, and "Move…" and "Labels…" say what they open')

  // ---- the actions of the bar ----
  const BOTH = [ids.plain, ids.five]
  await k.press('a')
  await k.held('a, to the bar again', 'select-move')
  // Move…
  await k.press('Enter')
  await opened(k, 'the popover "Move the selected cards" (Enter on "Move…" of the bar)', 'select-move-pop', 'select-move-list', 'dialog', 'Move the selected cards')
  await shot(page, 'keys-select-move')
  t.eq([await told('select-move-board'), await told('select-move-list'), await told('select-move-position'), await told('select-move-go'), await X(page, 'text', 'select-move-title')], [['combobox', 'Board'], ['combobox', 'List'], ['combobox', 'Position'], ['button', 'Move'], 'Move 2 cards'], 'X11: the three choices of "Move…" are named ("Board", "List", "Position"), and its title says how many cards')
  await k.press('ArrowDown')
  await until(page, (id) => document.querySelector('[data-test="select-move-list"]').value === id, ids.doing)
  await k.to('select-move-go')
  await step(k, 'the selected cards are moved to another list (the bar, "Move…", ArrowDown in "List", Enter on "Move")', () => k.press('Enter'), of(BOTH, 'list'), [[ids.todo], [ids.todo]], [[ids.doing], [ids.doing]], 'Move 2 cards', { redo: true })
  t.eq([await X(page, 'layers'), await X(page, 'focus'), await picked(), await toasts('Redone')], [[], ['select-move', null], BOTH, ['Redone: Move 2 cards']], 'X11: after the move the popover is closed, the keyboard is on "Move…" again, and the two cards are still selected')
  await k.press('Control+z')
  await eventually(page, of(BOTH, 'list'), [[ids.todo], [ids.todo]])
  await k.press('Space')
  await opened(k, 'the popover "Move the selected cards" (Space on "Move…")', 'select-move-pop', 'select-move-list', 'dialog', 'Move the selected cards')
  if ((await leaves(k, 'the popover "Move the selected cards"', 'select-move-pop', 'select-move')) === 'round') await k.press('Escape')
  await k.held('the popover of "Move…" is closed', 'select-move')
  await k.press('Enter')
  await k.shown('select-move-pop')
  await k.held('Enter on "Move…" once more', 'select-move-list')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Move the selected cards"', [], 'select-move')
  t.eq([await picked(), await X(page, 'count', 'select-bar')], [BOTH, 1], 'X11: Escape in the popover of "Move…" closes the popover alone: the cards are still selected, the bar is still there')

  // Labels…
  await k.to('select-labels')
  await k.press('Enter')
  await k.shown('select-labels-pop')
  const row = await k.held('Enter on "Labels…" of the bar', 'select-label', ids.bug)
  t.eq([row.layer, await told('select-labels-pop'), await told('select-label', ids.bug), await X(page, 'attr', 'select-label', 'aria-checked', ids.bug), await X(page, 'attr', 'select-label', 'aria-checked', ids.design), await X(page, 'names', q('select-labels-pop')), await X(page, 'roles')], ['select-labels-pop', ['menu', 'Labels of the selected cards'], ['menuitemcheckbox', 'bug'], 'mixed', 'false', [], []], 'X11: "Labels…" opens a menu with a name and the focus on its first row; a label is a checkbox menu item that says whether all, some ("mixed") or none of the selected cards have it')
  await shot(page, 'keys-select-labels')
  await k.press('ArrowDown')
  await k.held('ArrowDown in the labels of the bar', 'select-label', ids.design)
  await step(k, 'Enter on a label that none of the cards has gives it to all of them', () => k.press('Enter'), of(BOTH, 'labels'), [[[]], [[ids.bug]]], [[[ids.design]], [[ids.bug, ids.design]]], 'Label 2 cards', { redo: true })
  t.eq([await seen(page, 'attr', ['select-label', 'aria-checked', ids.design], 'true'), await X(page, 'layers'), await X(page, 'focus')], ['true', ['select-labels-pop'], ['select-label', ids.design]], 'X11: the row now says that all have it, the menu stays open and the keyboard on the row')
  await step(k, 'Space on a label that all the cards have takes it from all of them', () => k.press('Space'), of(BOTH, 'labels'), [[[ids.design]], [[ids.bug, ids.design]]], [[[]], [[ids.bug]]], 'Unlabel 2 cards', { redo: true })
  // Escape: the menu, not the selection
  await k.press('Escape')
  await closed(k, 'Escape in the menu of "Labels…"', [], 'select-labels')
  t.eq(await picked(), BOTH, 'X11: Escape in a menu of the bar closes the menu alone: the cards are still selected')

  // Members…
  await k.to('select-members')
  await k.press('Space')
  await k.shown('select-members-pop')
  const face = await k.held('Space on "Members…" of the bar', 'select-member', ann)
  t.eq([face.layer, await told('select-members-pop'), await told('select-member', ann), await X(page, 'attr', 'select-member', 'aria-checked', ann), await X(page, 'names', q('select-members-pop')), await X(page, 'roles')], ['select-members-pop', ['menu', 'Members of the selected cards'], ['menuitemcheckbox', 'Ann Lee'], 'mixed', [], []], 'X11: "Members…" opens a menu with a name; a member is a checkbox menu item with its state')
  await step(k, 'Enter on a member puts all the selected cards on them', () => k.press('Enter'), async () => (await of(BOTH, 'assignees')()).map((one) => one[0].includes(ann)), [false, true], [true, true], 'Assign card')
  await k.press('Escape')
  await closed(k, 'Escape in the menu of "Members…"', [], 'select-members')

  // Due date…
  await k.to('select-due')
  await k.press('Enter')
  await opened(k, 'the popover "Due date of the selected cards" (Enter on "Due date…")', 'select-due-pop', 'select-due-date', 'dialog', 'Due date of the selected cards')
  await shot(page, 'keys-select-due')
  t.eq([await told('select-due-date'), await told('select-due-time'), await told('select-due-save'), await X(page, 'text', 'select-due-title')], [['date', 'Date'], ['time', 'Time (optional)'], ['button', 'Set'], 'Due date of 2 cards'], 'X11: the fields of "Due date…" are named, and its title says how many cards')
  if ((await leaves(k, 'the popover "Due date of the selected cards"', 'select-due-pop', 'select-due')) === 'round') await k.press('Escape')
  await k.held('the popover of "Due date…" is closed', 'select-due')
  await k.press('Space')
  await opened(k, 'the popover "Due date of the selected cards" (Space on "Due date…")', 'select-due-pop', 'select-due-date', 'dialog', 'Due date of the selected cards')
  await k.press('Escape')
  await closed(k, 'Escape in the popover "Due date of the selected cards"', [], 'select-due')
  t.eq([await picked(), await X(page, 'count', 'select-bar')], [BOTH, 1], 'X11: Escape in the popover of "Due date…" closes the popover alone: the cards are still selected, the bar is still there')
  await k.press('Enter')
  await k.shown('select-due-pop')
  await k.held('Enter on "Due date…" once more', 'select-due-date')
  await k.type('12312026')
  await log(page)
  await k.press('Enter')
  const due = [await eventually(page, of(BOTH, 'due'), [['2026-12-31'], ['2026-12-31']]), await log(page)]
  await closed(k, 'Enter in the date of "Due date…"', [], 'select-due')
  const dueSaid = await toasts('Due date')
  await k.press('Control+z')
  const undue = [await eventually(page, of(BOTH, 'due'), [[null], [null]]), await log(page)]
  await k.held('the due date of the selected cards was taken back', 'select-due')
  t.eq([due, dueSaid, undue, await picked()], [[[['2026-12-31'], ['2026-12-31']], ['local:Set due date of 2 cards']], ['Due date set for 2 cards'], [[[null], [null]], ['undo:Set due date of 2 cards']], BOTH], 'X11: a date typed into "Due date…" and Enter gives it to all the selected cards in one step, which a toast tells of and Ctrl+Z takes back; the keyboard is on "Due date…" again and the cards are still selected')

  // Mark done
  await k.to('select-done')
  await step(k, 'Enter on "Mark done" marks all the selected cards done', () => k.press('Enter'), of(BOTH, 'done'), [[false], [false]], [[true], [true]], 'Mark 2 cards done', { redo: true })
  t.eq([await told('select-done'), await X(page, 'focus'), await toasts('Redone')], [['button', 'Mark not done'], ['select-done', null], ['Redone: Mark 2 cards done']], 'X11: the button now reads "Mark not done", and the keyboard is still on it')
  await step(k, 'Space on "Mark not done" takes it back for all of them', () => k.press('Space'), of(BOTH, 'done'), [[true], [true]], [[false], [false]], 'Mark 2 cards not done', { redo: true })

  // Archive: the cards go, the selection with them, and the keyboard goes to a card
  await k.to('select-archive')
  await log(page)
  await k.press('Enter')
  const gone = [await eventually(page, of(BOTH, 'archived'), [[true], [true]]), await log(page)]
  await k.hidden('select-bar')
  const after = await k.held('Enter on "Archive" of the bar: the bar is gone', 'card-tile')
  await k.press('Control+z')
  const back = [await eventually(page, of(BOTH, 'archived'), [[false], [false]]), (await log(page)).length, await picked()]
  await k.held('the archived cards are back')
  t.eq([gone[0], gone[1].length, after.on && after.on[0], back], [[[true], [true]], 1, 'card-tile', [[[false], [false]], 1, []]], 'X11: Enter on "Archive" archives all the selected cards in one step; they leave the selection, the bar goes, and the keyboard goes to a card, not to the page; Ctrl+Z brings the cards back')

  // Clear, and the rows of the card menu
  await k.card(ids.plain)
  await k.press('e')
  await k.shown('card-menu-pop')
  t.eq([await told('card-menu-select'), await X(page, 'count', 'card-menu-selected')], [['menuitem', 'Select'], 0], 'X11: the card menu has the row "Select", a menu item')
  await k.to('card-menu-select', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.shown('select-bar')
  await closed(k, '"Select" of the card menu', [], 'card-tile', ids.plain)
  await k.press('e')
  await k.shown('card-menu-pop')
  t.eq([await told('card-menu-select'), await told('card-menu-selected')], [['menuitem', 'Deselect'], ['menuitem', '1 card selected…']], 'X11: on a selected card the row reads "Deselect", and a second row, "1 card selected…", leads to the bar')
  await k.to('card-menu-selected', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.held('"1 card selected…" of the card menu', 'select-move')
  await k.to('select-clear')
  await k.press('Enter')
  await k.hidden('select-bar')
  await k.held('Enter on "Clear" of the bar', 'card-tile', ids.plain)
  t.eq([await picked(), await X(page, 'layers'), await X(page, 'focus')], [[], [], ['card-tile', ids.plain]], 'X11: Enter on "Clear" clears the selection, the bar goes, and the keyboard is back on the card it came from')
  await k.finish()
}

// =====================================================================================================================
// Run: three pages at a time
// =====================================================================================================================
const jobs = [['members', legMembers], ['dialog', legDialog], ['board', legBoard], ['lanes', legLanes], ['select', legSelect], ['table', legTable], ['quiet', legQuiet]].filter((job) => job[0].includes(ONLY))
try {
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await scenario(job[0], job[1])
  }
  await Promise.all([worker(), worker(), worker()])
  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
  }
} finally {
  await b.close()
}

console.log('# m8-together-keys took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
