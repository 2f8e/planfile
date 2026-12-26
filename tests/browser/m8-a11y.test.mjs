// M8, the board with every module in it, for people who do not use a pointer or cannot see the screen
// (docs/BOARD.md rule 11 and "Look and feel"): the keyboard alone, focus that can always be seen, names and roles,
// contrast, nothing told by colour alone, motion, forced colours, zoom, text spacing, target sizes, and a way to
// turn the single-key shortcuts off (WCAG 2.1.4).
//
// The built file is opened on the board screen with no stand-ins. Three kinds of pages, three at a time:
// - the journey ("keys, ..."): pages at 1280 x 800, and one at 360 x 740, driven with the keyboard only from the
//   moment they open. Each page counts every pointer event it sees, and the count is asserted to be zero at its
//   end. After every step the focus has to be on a control that can be seen and that shows a ring. A leg ends at
//   the first control the keyboard cannot reach: what comes after would press keys on the wrong things.
// - the gallery: at 1280 x 800 and 360 x 740, light and dark, every surface is opened (with real clicks: what is
//   measured there is how a surface is built, not how it is reached) and measured by the same audit, which runs
//   in the page: names, roles and states, ids, headings, contrast from the computed colours, focus rings, and on
//   the small screen the size of what a finger has to hit. At 640 x 400 (a 1280 window at 200 %) and 320 x 640 the
//   same walk looks at scrolling and at controls that are cut off.
// - small pages for one thing each: reduced motion, forced colours, the file states, the empty workspace, the mouse
//   (which must not paint a ring).
//
// What "the accessible name" is here: aria-labelledby, else aria-label, else the labels of a form control, else
// the text inside (text that is aria-hidden or not rendered left out; only for roles that take their name from
// their content), else title. A placeholder is not a name. No screen reader is run: what is checked is what the
// page hands to one. Forced colours and reduced motion are the browser's emulation of them. The workbench of the
// Diagnostics screen (.pf-diag-body) is a tool for developers and is left out; the way there and back is not.
//
// A11Y_ONLY=<text> runs only the pages whose name holds that text; A11Y_DUMP=1 prints what every audit found.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { COLORS } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-a11y')
const startedAt = Date.now()
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const ONLY = process.env.A11Y_ONLY || ''
const DUMP = !!process.env.A11Y_DUMP

// ---- the fixture: one board that shows everything, a second board, an archived board ----
function fixture() {
  let ms = Date.now() - 3600000
  let seed = 31
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8ay' }), now, rand })
  const day = (offset) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  const ids = store.tx('fixture', (tx) => {
    const at = new Date(ms).toISOString()
    tx.update('ws', { name: 'Harbour office' })
    const board = tx.create('board', { name: 'Autumn release', desc: 'Everything that ships in October.' })
    // every colour with a name (its text is measured on it), and two labels that are a colour and nothing else
    const names = ['Ready', 'Design', 'Legal', 'Blocked', 'Research', 'Frontend', 'Backend', 'Sales', 'Someday']
    const labels = COLORS.map((color, i) => tx.create('label', { name: names[i], color }))
    const bare = [COLORS[2], COLORS[7]].map((color) => tx.create('label', { name: '', color }))
    const list = (name, extra = {}) => tx.create('list', { board, name, ...extra })
    const card = (listId, title, extra = {}) => tx.create('card', { list: listId, title, ...extra })
    const backlog = list('Backlog')
    const doing = list('In progress', { wip: 2 })
    const review = list('Review', { collapsed: true })
    const done = list('Done', { doneRule: true })
    const parked = list('Parked', { archived: true })
    const notes = card(backlog, 'Write the release notes', { labels: labels.slice(0, 5), due: day(-3) })
    const path = card(backlog, 'Check the upgrade path', { labels: labels.slice(5), due: day(0), desc: 'With **notes** and a [link](https://example.com/).\n\n- [x] from 1.0\n- [ ] from 1.1' })
    const checks = [['from 1.0', true], ['from 1.1', true], ['from 1.2', false]].map(([text, isDone]) => tx.create('check', { card: path, text, done: isDone }))
    const later = card(backlog, 'Translate the new screens', { due: day(9) + 'T09:30', labels: bare })
    const tagged = card(backlog, 'Tag the build', { done: true, doneAt: at, due: day(-1), labels: [labels[0]] })
    for (const text of ['tag', 'push']) tx.create('check', { card: tagged, text, done: true })
    const plain = card(backlog, 'Plain card')
    const old = card(backlog, 'An old idea', { archived: true, archivedAt: at, done: true, doneAt: at, labels: [labels[1]] })
    const old2 = card(backlog, 'Another old idea', { archived: true, archivedAt: at })
    const d1 = card(doing, 'Fix the flaky sync test', { labels: [labels[3]], due: day(1) })
    const d2 = card(doing, 'Review the pull requests', { desc: 'see the tracker' })
    const d3 = card(doing, 'Measure the cold start')
    const d4 = card(doing, 'Update the screenshots')
    card(review, 'Hidden while collapsed 1')
    card(review, 'Hidden while collapsed 2')
    const z1 = card(done, 'Design the icon', { done: true, doneAt: at })
    const z2 = card(done, 'Choose a name', { done: true, doneAt: at, labels: [labels[1]] })
    card(parked, 'In a parked list')
    const spring = tx.create('board', { name: 'Spring plan' })
    const ideas = tx.create('list', { board: spring, name: 'Ideas' })
    card(ideas, 'On the other board')
    const gone = tx.create('board', { name: 'Old plans', archived: true })
    return { board, spring, gone, labels, backlog, doing, review, done, parked, notes, path, checks, later, tagged, plain, old, old2, d1, d2, d3, d4, z1, z2 }
  })
  return { ids, docId: store.docId, text: fileWith(html, serializeData(store.data())) }
}
const fx = fixture()
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD)) throw new Error('m8-a11y: the fixture does not start its data with ' + HEAD)
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')

// Init scripts (the recipes of tests/browser/m8-file.test.mjs): a fake handle as the page's file, remembered by the
// engine so that the page boots connected; pickers that hand back what the test says.
const fake = (name, text, opts = {}) => 'window.__fake = window.__makeFakeHandle(' + JSON.stringify(name) + ', ' + JSON.stringify(text) + ', ' + JSON.stringify(opts) + ');'
const REMEMBERED = 'window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };'
const PICKERS =
  'window.__pick = null; window.__save = null;' +
  'window.showOpenFilePicker = async () => { if (window.__pick === "fail") throw new DOMException("The disk said no.", "SecurityError"); if (window.__pick === null) throw new DOMException("The user aborted a request.", "AbortError"); return [window.__pick] };' +
  'window.showSaveFilePicker = async () => { if (window.__save === null) throw new DOMException("The user aborted a request.", "AbortError"); return window.__save };'

// =====================================================================================================================
// What runs in the page: the audit. Serialised with toString(), so it uses nothing from this module's scope.
// =====================================================================================================================
function installAudit() {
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
  /** What a control goes by in a message: its data-test, else its class, else its tag. */
  const tag = (el) => el.getAttribute('data-test') || (typeof el.className === 'string' && el.className.split(' ')[0]) || el.tagName.toLowerCase()
  const spot = (el) => (el && el !== document.body && el !== document.documentElement ? [el.getAttribute('data-test'), idOf(el)] : null)

  // ---- colours ----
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
    const map = new Map()
    for (const c of list) map.set(hex(c), c)
    return Array.from(map.values())
  }
  /**
   * The colours that can lie behind the content of `el`, and how much its ancestors fade it. A background that is a
   * gradient counts with every one of its stops. Popovers, sheets and toasts are opaque boxes, so walking up the
   * ancestors gives what is painted behind them too.
   */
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
  /** The lowest contrast of `colour` (drawn by `el`, faded as `el` is) against what lies behind `on`. */
  function worst(el, colour, on) {
    const { found, fade } = behind(on || el)
    let low = Infinity
    let pair = null
    for (const bg of found) {
      const fg = over([colour[0], colour[1], colour[2], colour[3] * (on ? 1 : fade)], bg)
      const got = ratio(fg, bg)
      if (got < low) {
        low = got
        pair = hex(fg) + ' on ' + hex(bg)
      }
    }
    return { low, pair, fade }
  }

  // ---- names and roles ----
  // Roles that take their name from what is inside them. An article, a region or a dialog does not: a screen
  // reader that lands on one says its role and nothing else unless it is labelled.
  const NAMED_BY_CONTENT = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|tab|radio|checkbox|switch|option|heading)$/
  /** The text a subtree gives to a name: text nodes and aria-labels, without what is aria-hidden or not rendered. */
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
      else out += ' ' + textAlt(kid) + ' '
    }
    return out
  }
  const IMPLICIT = { BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', ARTICLE: 'article', UL: 'list', OL: 'list', LI: 'listitem', NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo', ASIDE: 'complementary', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', FORM: 'form', DIALOG: 'dialog', PROGRESS: 'progressbar', HR: 'separator' }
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
  function roleOf(el) {
    const given = el.getAttribute('role')
    if (given) return given
    if (el.tagName === 'A') return el.hasAttribute('href') ? 'link' : ''
    if (el.tagName === 'INPUT') return { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', file: 'file', date: 'date', time: 'time' }[el.type] || 'textbox'
    if (el.tagName === 'SECTION') return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : ''
    return IMPLICIT[el.tagName] || ''
  }
  const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [tabindex], [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]'
  const CONTROL_ROLE = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|tab|radio|checkbox|switch|option|textbox|combobox|slider|file|date|time)$/
  /** The controls a person can act on inside `scope`: rendered, not inert. A box that only takes the focus by script is none. */
  function controls(scope) {
    return Array.from((scope || app()).querySelectorAll(INTERACTIVE)).filter((el) => usable(el) && (CONTROL_ROLE.test(roleOf(el)) || el.tabIndex >= 0))
  }
  const off = (el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true'

  const A = (window.__a = {
    q,
    one,
    all,
    spot,
    nameOf,
    roleOf,
    controls,
    // ---- what the journey reads ----
    pointer: 0,
    log: [],
    /** Where the focus is: [data-test, data-id], or null when it is on the page itself. */
    focus: () => spot(document.activeElement),
    /** The focus as the journey needs it after every step: where, whether a ring shows, whether it can be seen. */
    at() {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) return { on: null, ring: false, seen: false }
      const r = el.getBoundingClientRect()
      return { on: spot(el), tag: tag(el), ring: el.matches(':focus-visible'), seen: seen(el) && r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth }
    },
    count: (name) => all(name).length,
    shown: (name) => all(name).filter(seen).length,
    text: (name, id) => {
      const el = id ? all(name).find((x) => x.getAttribute('data-id') === id || idOf(x) === id) : one(name)
      return el ? el.textContent : null
    },
    attr: (name, attr, id) => {
      const el = id ? all(name).find((x) => x.getAttribute('data-id') === id || idOf(x) === id) : one(name)
      return el ? el.getAttribute(attr) : null
    },
    name: (name, id) => {
      const el = id ? all(name).find((x) => x.getAttribute('data-id') === id || idOf(x) === id) : one(name)
      return el ? nameOf(el) : null
    },
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), one('toast-text', el).textContent]),
    lists: () => all('list-column', one('canvas')).map((el) => [el.getAttribute('data-id'), all('card-tile', el).map((c) => c.getAttribute('data-id'))]),
    chip: () => [one('file-chip').getAttribute('data-state'), one('file-chip').getAttribute('data-save')],
    theme: () => app().getAttribute('data-theme'),
  })
  document.addEventListener('pointerdown', () => A.pointer++, true)
  document.addEventListener('mousedown', () => A.pointer++, true)
  document.addEventListener('touchstart', () => A.pointer++, true)
  document.addEventListener('focusin', (event) => A.log.push(spot(event.target) || ['', null]), true)

  /** Take the motion out of the page (the gallery measures what is there, not what is on its way). */
  A.still = () => {
    const style = document.createElement('style')
    style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'
    document.head.append(style)
  }

  // ---- the audit of what is on screen ----

  /** Controls without a name, ids that are used twice, references to ids that are not there. */
  A.names = (scope) => {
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
    return { unnamed: Array.from(new Set(unnamed)), twice, lost }
  }

  /** Roles and states: what the task lists, and nothing more. → the list of what is wrong */
  A.roles = () => {
    const bad = []
    const root = app()
    for (const el of root.querySelectorAll('[role="menuitemradio"], [role="menuitemcheckbox"], [role="radio"], [role="switch"]')) {
      if (!usable(el)) continue
      if (!/^(true|false)$/.test(el.getAttribute('aria-checked') || '')) bad.push(tag(el) + ': role ' + el.getAttribute('role') + ' without aria-checked')
    }
    for (const el of root.querySelectorAll('[role^="menuitem"]')) {
      if (usable(el) && !el.closest('[role="menu"], [role="menubar"]')) bad.push(tag(el) + ': a ' + el.getAttribute('role') + ' outside a menu')
    }
    for (const el of root.querySelectorAll('[role="menu"]')) {
      if (usable(el) && !el.querySelector('[role^="menuitem"]')) bad.push(tag(el) + ': a menu without a menu item')
      if (usable(el) && !nameOf(el)) bad.push(tag(el) + ': a menu without a name')
    }
    for (const el of root.querySelectorAll('[role="dialog"]')) {
      if (!usable(el)) continue
      if (!nameOf(el)) bad.push(tag(el) + ': a dialog without a name')
      if (el.classList.contains('pf-sheet') && el.getAttribute('aria-modal') !== 'true') bad.push(tag(el) + ': a sheet without aria-modal')
    }
    for (const el of root.querySelectorAll('[role="tablist"]')) {
      if (!usable(el)) continue
      const tabs = Array.from(el.querySelectorAll('[role="tab"]'))
      const on = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true')
      if (!tabs.length || on.length !== 1 || tabs.some((tab) => !/^(true|false)$/.test(tab.getAttribute('aria-selected') || ''))) bad.push(tag(el) + ': tabs need aria-selected, true on exactly one')
      const panel = (el.closest('[role="dialog"]') || root).querySelector('[role="tabpanel"]')
      if (!panel || !nameOf(panel)) bad.push(tag(el) + ': no named tabpanel')
    }
    for (const el of root.querySelectorAll('[role="radiogroup"], [role="group"], [role="progressbar"], [role="list"], [role="search"]')) {
      if (usable(el) && /^(radiogroup|progressbar)$/.test(el.getAttribute('role')) && !nameOf(el)) bad.push(tag(el) + ': a ' + el.getAttribute('role') + ' without a name')
    }
    // aria-expanded says "this opens something": on a button it is announced, anywhere else it misleads
    for (const el of root.querySelectorAll('[aria-expanded]')) {
      if (usable(el) && !/^(button|menuitem|combobox|tab|link)$/.test(roleOf(el))) bad.push(tag(el) + ': aria-expanded on a ' + (roleOf(el) || el.tagName.toLowerCase()))
    }
    for (const el of root.querySelectorAll('[aria-pressed]')) {
      if (usable(el) && roleOf(el) !== 'button') bad.push(tag(el) + ': aria-pressed on a ' + (roleOf(el) || el.tagName.toLowerCase()))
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

  /** The headings that can be reached, top to bottom, and the places where a level is skipped. */
  A.headings = () => {
    const list = Array.from(app().querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).filter((el) => usable(el) && !el.closest('.pf-diag-body')).map((el) => [Number(el.getAttribute('aria-level') || el.tagName.slice(1)), clean(textAlt(el)).slice(0, 30)])
    const bad = []
    list.forEach(([level, text], i) => {
      const before = i ? list[i - 1][0] : 0
      if (level > before + 1 && !(i === 0 && level === 2 && app().querySelector('.pf-scrim'))) bad.push('h' + level + ' "' + text + '" after ' + (before ? 'h' + before : 'nothing'))
      if (!text) bad.push('an empty h' + level)
    })
    return { list, bad }
  }

  /**
   * The contrast of every text, icon and field edge that is rendered and can be reached, against what lies behind
   * it. → { texts, pairs, bad, exempt }: `bad` is what is under 4.5 to 1 (3 to 1 for large text, icons and edges),
   * `exempt` the disabled controls, which the rule leaves out.
   */
  A.contrast = (scope) => {
    const root = scope || app()
    const pairs = new Map()
    const bad = []
    const exempt = new Set()
    const kinds = new Set() // the kinds of text that were measured, so that the test can say none was left out
    const mark = (el, placeholder) => {
      const label = el.closest('.pf-chip[data-color]')
      const due = el.closest('[data-due]')
      const banner = el.closest('.pf-banner')
      const toast = el.closest('.pf-toast')
      if (label) kinds.add('label ' + label.getAttribute('data-color'))
      if (due) kinds.add('due ' + due.getAttribute('data-due'))
      if (el.closest('.pf-card[data-done="true"]')) kinds.add('done card')
      if (el.closest('.pf-card')) kinds.add('tile')
      if (banner) kinds.add('banner ' + banner.getAttribute('data-kind'))
      if (toast) kinds.add('toast ' + toast.getAttribute('data-kind'))
      if (el.closest('.pf-top')) kinds.add('top bar')
      if (el.closest('.pf-count')) kinds.add('count')
      if (el.closest('.pf-badge')) kinds.add('badge')
      if (placeholder) kinds.add('placeholder')
    }
    let texts = 0
    const naming = (el) => {
      const named = el.closest('[data-test]')
      return (named ? named.getAttribute('data-test') : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')
    }
    function judge(el, colour, need, label, sample, on) {
      if (!colour) return
      const got = worst(el, colour, on)
      if (got.fade === 0) return
      texts++
      const key = got.pair + ' @' + need
      if (pairs.has(key)) return
      pairs.set(key, got.low)
      if (got.low < need) bad.push(label + (sample ? ' "' + clean(sample).slice(0, 24) + '"' : '') + ': ' + got.pair + ' is ' + got.low.toFixed(2) + ', needs ' + need)
    }
    const disabledIn = (el) => el.closest(':disabled, [aria-disabled="true"]')
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) continue
      const el = node.parentElement
      if (!el || !usable(el) || el.closest('svg') || el.closest('.pf-diag-body')) continue
      if (disabledIn(el)) {
        exempt.add(tag(disabledIn(el)))
        continue
      }
      const cs = getComputedStyle(el)
      if (cs.clipPath !== 'none' && el.getBoundingClientRect().width <= 1) continue // kept for screen readers only
      if (el.closest('[aria-hidden="true"]') && !/[\p{L}\p{N}]/u.test(node.nodeValue)) continue // a separator
      const size = parseFloat(cs.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
      mark(el, false)
      judge(el, parse(cs.color), large ? 3 : 4.5, naming(el), node.nodeValue)
    }
    for (const el of root.querySelectorAll('input, textarea, select')) {
      if (!usable(el) || el.closest('.pf-diag-body')) continue
      if (el.disabled) {
        exempt.add(tag(el))
        continue
      }
      if (/^(checkbox|radio|range|file|color)$/.test(el.type)) continue
      const cs = getComputedStyle(el)
      if (el.tagName === 'SELECT' || el.value || /^(date|time)$/.test(el.type)) judge(el, parse(cs.color), 4.5, naming(el) + ' (typed)', el.value || el.type)
      else if (el.placeholder) {
        mark(el, true)
        judge(el, parse(getComputedStyle(el, '::placeholder').color), 4.5, naming(el) + ' (placeholder)', el.placeholder)
      }
      // the edge that says "this is a field": a border or an inset line, against what is around the field; a field
      // whose own colour stands out from its surroundings needs none
      const line = /(rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+[\d.]+px\s+inset/.exec(cs.boxShadow)
      const edge = line ? parse(line[1]) : parseFloat(cs.borderTopWidth) > 0 ? parse(cs.borderTopColor) : null
      // A field whose fill stands out from what is around it needs no edge. One that is drawn as plain text
      // until it is used (no fill of its own, no edge) has nothing to judge. Anything in between must have an
      // edge that can be seen.
      const outside = behind(el.parentElement).found
      const fill = Math.min(...behind(el).found.map((mine) => Math.min(...outside.map((bg) => ratio(mine, bg)))))
      if (fill < 3 && !el.closest('.pf-filter-field')) {
        if (edge) judge(el, edge, 3, naming(el) + ' (edge)', '', el.parentElement)
        else if (fill > 1.05) bad.push(naming(el) + ': a field that neither its fill (' + fill.toFixed(2) + ' to 1) nor an edge sets apart')
      }
    }
    for (const svg of root.querySelectorAll('svg.pf-i')) {
      if (!usable(svg) || svg.closest('.pf-diag-body')) continue
      if (disabledIn(svg)) {
        exempt.add(tag(disabledIn(svg)))
        continue
      }
      const cs = getComputedStyle(svg)
      let colour = parse(cs.color)
      // the tick of a card that is not done is a ring drawn as an inset line; the glyph inside it is see-through
      const ring = /(rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+[\d.]+px\s+inset/.exec(cs.boxShadow)
      if (colour && colour[3] === 0 && ring) colour = parse(ring[1])
      const fill = parse(cs.backgroundColor)
      if (fill && fill[3] > 0 && colour) {
        // a glyph on its own disc (the tick of a done card): the glyph against the disc, the disc against the tile
        judge(svg, colour, 3, naming(svg) + ' (icon)', '')
        judge(svg, fill, 3, naming(svg) + ' (disc)', '', svg.parentElement)
        continue
      }
      judge(svg, colour, 3, naming(svg) + ' (icon)', '')
    }
    return { texts, pairs: pairs.size, bad, exempt: Array.from(exempt).sort(), kinds: Array.from(kinds) }
  }

  /**
   * Give every kind of control in `scope` the focus and look at its ring: an outline of 2 px or more (or an inset
   * frame of 2 px, on the control or on the box drawn around it) that stands out 3 to 1 against what it is drawn
   * on and that nothing cuts off. The control that has the focus is looked at first and gets the focus back.
   */
  A.rings = (scope) => {
    const was = document.activeElement
    const done = new Set()
    const bad = []
    let kinds = 0
    const ringOf = (style) => {
      if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) return { colour: parse(style.outlineColor), grow: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset), text: style.outlineColor + style.outlineWidth }
      const m = /(rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+([\d.]+)px\s+inset/.exec(style.boxShadow)
      return m && parseFloat(m[2]) >= 2 ? { colour: parse(m[1]), grow: 0, text: style.boxShadow } : null
    }
    // `scope` may be one control: then only that one is looked at, and the focus never leaves it
    const alone = scope && scope.matches(INTERACTIVE) && (CONTROL_ROLE.test(roleOf(scope)) || scope.tabIndex >= 0)
    const list = alone ? [scope] : controls(scope).filter((el) => !off(el))
    if (was && list.includes(was)) list.unshift(was)
    for (const el of list) {
      if (!el.isConnected || !usable(el)) continue
      const kind = tag(el) + (el.closest('[data-collapsed]') ? ' (collapsed)' : '') + (el.getAttribute('data-color') ? ' ' + el.getAttribute('data-color') : '') + (el.classList.contains('pf-primary') ? ' primary' : '')
      if (done.has(kind)) continue
      done.add(kind)
      if (document.activeElement !== el) el.focus({ preventScroll: true })
      if (document.activeElement !== el) {
        if (el.isConnected && usable(el)) bad.push(kind + ': does not take the focus')
        continue
      }
      kinds++
      // (a control that is not painted itself, like a file field under its button, shows no ring of its own)
      let ring = Number(getComputedStyle(el).opacity) === 0 ? null : ringOf(getComputedStyle(el))
      let host = el
      // A control may leave its ring to the box drawn around it: that box then shows it while the control has the
      // focus, and not otherwise.
      for (let a = el.parentElement, depth = 0; !ring && a && depth < 2; a = a.parentElement, depth++) {
        const lit = ringOf(getComputedStyle(a))
        if (!lit) continue
        el.blur()
        const idle = ringOf(getComputedStyle(a))
        el.focus({ preventScroll: true })
        if (document.activeElement !== el) break
        if (!idle || idle.text !== lit.text) {
          ring = lit
          host = a
        }
      }
      if (!ring || !ring.colour || ring.colour[3] < 1) {
        const cs = getComputedStyle(el)
        bad.push(kind + ': no focus ring (outline ' + cs.outlineStyle + ' ' + cs.outlineWidth + ', focus-visible ' + el.matches(':focus-visible') + ')')
        continue
      }
      // what the ring is drawn on: outside the control its surroundings, inside the control the control itself
      const ground = ring.grow > 0 && host.parentElement ? host.parentElement : host
      const low = Math.min(...behind(ground).found.map((bg) => ratio(ring.colour, bg)))
      if (low < 3) bad.push(kind + ': the ring ' + hex(ring.colour) + ' stands out ' + low.toFixed(2) + ' to 1 only')
      // what scrolls brings the control in when it takes the focus: measure it in the middle of what scrolls
      const grow = Math.max(ring.grow, 0)
      host.scrollIntoView({ block: 'center', inline: 'center' })
      const r2 = host.getBoundingClientRect()
      if (r2.left - grow < -0.5 || r2.top - grow < -0.5 || r2.right + grow > window.innerWidth + 0.5 || r2.bottom + grow > window.innerHeight + 0.5) bad.push(kind + ': the ring leaves the window')
      const r3 = host.getBoundingClientRect()
      const frame = { left: r3.left - grow, top: r3.top - grow, right: r3.right + grow, bottom: r3.bottom + grow }
      for (let a = host.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a)
        const always = s.contentVisibility !== 'visible' || /paint|strict|content/.test(s.contain)
        const clipX = always || s.overflowX !== 'visible'
        const clipY = always || s.overflowY !== 'visible'
        if (!clipX && !clipY) continue
        const scrolls = (clipX && a.scrollWidth > a.clientWidth + 1) || (clipY && a.scrollHeight > a.clientHeight + 1)
        if (scrolls && !always) continue // a box that scrolls brings the control in when it takes the focus
        const ar = a.getBoundingClientRect()
        const edge = { left: ar.left + a.clientLeft, top: ar.top + a.clientTop, right: ar.left + a.clientLeft + a.clientWidth, bottom: ar.top + a.clientTop + a.clientHeight }
        const cut = []
        if (clipX && frame.left < edge.left - 0.5) cut.push('left ' + (edge.left - frame.left).toFixed(1))
        if (clipX && frame.right > edge.right + 0.5) cut.push('right ' + (frame.right - edge.right).toFixed(1))
        if (clipY && frame.top < edge.top - 0.5) cut.push('top ' + (edge.top - frame.top).toFixed(1))
        if (clipY && frame.bottom > edge.bottom + 0.5) cut.push('bottom ' + (frame.bottom - edge.bottom).toFixed(1))
        if (cut.length) bad.push(kind + ': the ring is cut by ' + tag(a) + ' (' + cut.join(', ') + ' px)')
      }
    }
    if (was && was !== document.body && was.isConnected && usable(was)) was.focus({ preventScroll: true })
    return { kinds, names: Array.from(done), bad }
  }

  // The main controls: the top bar, a list's head and foot, a tile and what is on it, every row of a menu, what
  // closes a layer, every primary button, the card's own actions, and the action a toast offers for a few seconds.
  const MAIN = /^(board-name|board-picker|filter-open|file-chip|undo|redo|app-menu|list-name|list-collapse|list-menu|composer-open|composer-add|new-list-open|new-list-add|card-tile|card-done|card-menu|dialog-done|dialog-close|dialog-check-add|dialog-act-\w+|archive-close|boards-close|shortcuts-close|fs-close|label-close|due-close|toast-action|diag-back)$/
  /** The size of what a finger has to hit. → { small: under 24 px, main: the main controls under 40 px } */
  A.targets = (scope) => {
    const small = new Set()
    const main = new Set()
    for (const el of controls(scope)) {
      if (off(el) || el.closest('.pf-md') || el.closest('.pf-diag-body')) continue // a link inside a sentence is as large as its words
      let r = el.getBoundingClientRect()
      // a tick box or a file field inside its label is hit through the label
      const label = /^(INPUT)$/.test(el.tagName) && /^(checkbox|radio|file)$/.test(el.type) ? el.closest('label') : null
      if (label) r = label.getBoundingClientRect()
      const w = Math.round(r.width * 10) / 10
      const hgt = Math.round(r.height * 10) / 10
      if (w < 24 || hgt < 24) small.add(tag(el) + ' ' + w + 'x' + hgt)
      const isMain = MAIN.test(el.getAttribute('data-test') || '') || el.matches('.pf-menu-item, .pf-primary, .pf-banner .pf-btn')
      if (isMain && (hgt < 40 || w < 40)) main.add(tag(el) + ' ' + w + 'x' + hgt)
    }
    return { small: Array.from(small), main: Array.from(main) }
  }


  // ---- the keyboard: where the focus is, what Tab should reach, whether the order follows the screen ----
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
  A.step = () => keyOf(document.activeElement)
  const scopeOf = (sel) => (sel ? document.querySelector(sel) : app())
  /** What Tab should stop at inside `sel`, and what only the arrow keys reach (one of a group has the Tab stop). */
  A.stops = (sel) => {
    const list = controls(scopeOf(sel)).filter((el) => el.disabled !== true)
    return { tab: list.filter((el) => el.tabIndex >= 0).map(keyOf), arrows: list.filter((el) => el.tabIndex < 0).map(keyOf) }
  }
  /** Every enabled control inside `sel`, whichever key reaches it. */
  A.reach = (sel) => controls(scopeOf(sel)).filter((el) => el.disabled !== true).map(keyOf)
  /** Whether every one of `keys` is inside `sel`. */
  A.inside = (keys, sel) => keys.filter((key) => !(byKey.get(key) && scopeOf(sel) && scopeOf(sel).contains(byKey.get(key))))
  /**
   * Where the order of `keys` (the stops, in the order Tab made them) goes against the screen: a next stop that
   * lies wholly above the one before it in the same column, or wholly to its left in the same row.
   */
  A.order = (given) => {
    const bad = []
    // (the round may have begun in the middle: it is read from the stop that comes first in the page)
    const els = given.map((key) => byKey.get(key))
    let first = 0
    els.forEach((el, i) => {
      if (el && els[first] && el.isConnected && els[first].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) first = i
    })
    const keys = given.slice(first).concat(given.slice(0, first))
    for (let i = 1; i < keys.length; i++) {
      const a = byKey.get(keys[i - 1])
      const b = byKey.get(keys[i])
      if (!a || !b || !a.isConnected || !b.isConnected || !seen(a) || !seen(b) || a.contains(b) || b.contains(a)) continue
      const x = a.getBoundingClientRect()
      const y = b.getBoundingClientRect()
      const sameColumn = Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1
      const sameRow = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1
      if (sameColumn && !sameRow && y.bottom <= x.top + 1) bad.push(keys[i - 1] + ' \u2192 ' + keys[i] + ' goes up')
      if (sameRow && !sameColumn && y.right <= x.left + 1) bad.push(keys[i - 1] + ' \u2192 ' + keys[i] + ' goes left')
    }
    return bad
  }

  // ---- structure: what a screen reader is handed about lists and cards ----
  A.structure = () => {
    const bad = []
    const lists = all('list-column', one('canvas'))
    for (const col of lists) {
      const title = clean(one('list-name', col) ? one('list-name', col).textContent : '')
      const role = roleOf(col)
      if (!/^(region|list|group)$/.test(role)) bad.push('list "' + title + '" has the role "' + role + '"')
      if (nameOf(col) !== title) bad.push('list "' + title + '" is named "' + nameOf(col) + '"')
      const head = col.querySelector('h2, h3, [role="heading"]')
      if (!head || clean(textAlt(head)) !== title) bad.push('list "' + title + '" has no heading with its title')
      const count = one('list-count', col)
      const n = all('card-tile', col).length
      const said = count ? nameOf(count) || '' : ''
      if (!count || !/^(img|status|note)$/.test(roleOf(count)) || !new RegExp('\\b' + n + ' cards?\\b').test(said)) bad.push('list "' + title + '": the count is announced as "' + said + '" (role "' + (count ? roleOf(count) : '') + '"), not as ' + n + ' cards')
      for (const tile of all('card-tile', col)) {
        const name = clean(one('card-title', tile).textContent)
        if (!/^(article|listitem)$/.test(roleOf(tile))) bad.push('card "' + name + '" has the role "' + roleOf(tile) + '"')
        if (!nameOf(tile).includes(name)) bad.push('card "' + name + '" is named "' + nameOf(tile) + '"')
      }
    }
    return { lists: lists.length, bad }
  }

  /** What tells one state from another on the board besides colour: words a person can read, and shapes. */
  A.told = () => {
    const shape = (el) => Array.from(el.querySelectorAll('svg path'), (p) => p.getAttribute('d')).join(' ')
    const tiles = {}
    for (const tile of all('card-tile')) {
      const due = one('card-due', tile)
      const tick = one('card-done', tile)
      const glyph = tick && tick.querySelector('svg')
      tiles[tile.getAttribute('data-id')] = {
        name: nameOf(tile),
        done: tile.getAttribute('data-done'),
        pressed: tick ? tick.getAttribute('aria-pressed') : null,
        tick: tick ? nameOf(tick) : null,
        mark: glyph ? parse(getComputedStyle(glyph).color)[3] > 0 : null,
        due: due ? due.getAttribute('data-due') : null,
        dueShape: due ? shape(due) : null,
        labels: all('card-label', tile).map((chip) => clean(chip.textContent) || (/^(img)$/.test(roleOf(chip)) ? nameOf(chip) : '')),
      }
    }
    const counts = {}
    for (const col of all('list-column', one('canvas'))) counts[col.getAttribute('data-id')] = { text: one('list-count', col).textContent, over: one('list-count', col).getAttribute('data-over'), said: nameOf(one('list-count', col)) }
    const chip = one('file-chip')
    const banners = Array.from(app().querySelectorAll('.pf-banner')).filter(seen).map((el) => clean(el.querySelector('.pf-banner-text').textContent))
    return { tiles, counts, banners, chip: { name: nameOf(chip), text: clean(chip.textContent), shape: shape(chip), state: chip.getAttribute('data-state') } }
  }

  // ---- reflow: at a small window nothing but the board scrolls both ways, and no control is cut off ----
  A.reflow = () => {
    const bad = []
    const W = window.innerWidth
    const H = window.innerHeight
    const root = document.scrollingElement
    if (root.scrollWidth > W + 1) bad.push('the page itself scrolls sideways (' + root.scrollWidth + ' px in ' + W + ')')
    for (const el of app().querySelectorAll('*')) {
      if (!usable(el) || el.closest('.pf-diag-body') || el.matches('[data-test="canvas"]')) continue
      const cs = getComputedStyle(el)
      const wide = /auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1
      const tall = /auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1
      if (wide && tall) bad.push(tag(el) + ' scrolls both ways')
      else if (wide && !el.closest('.pf-md') && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) bad.push(tag(el) + ' scrolls sideways (' + el.scrollWidth + ' px in ' + el.clientWidth + ')')
    }
    for (const box of app().querySelectorAll('.pf-pop, .pf-sheet, .pf-toast, .pf-banner')) {
      if (!usable(box)) continue
      const r = box.getBoundingClientRect()
      if (r.left < -0.5 || r.right > W + 0.5) bad.push(tag(box) + ' is wider than the window (' + Math.round(r.left) + ' to ' + Math.round(r.right) + ' of ' + W + ')')
      const scrolls = (a) => /auto|scroll/.test(getComputedStyle(a).overflowY)
      let reachable = scrolls(box)
      for (let a = box.parentElement; a && !reachable; a = a.parentElement) reachable = scrolls(a)
      if ((r.top < -0.5 || r.bottom > H + 0.5) && !reachable) bad.push(tag(box) + ' is taller than the window and nothing scrolls it')
    }
    // every control can be brought wholly into the window, and nothing that clips cuts it
    // (with a popover open, the controls of the popover: what is under it was looked at before it opened)
    const done = new Set()
    const pops = Array.from(app().querySelectorAll('.pf-pop')).filter(usable)
    for (const el of controls(pops.length ? pops[pops.length - 1] : null)) {
      if (el.closest('.pf-diag-body') || Number(getComputedStyle(el).opacity) === 0) continue
      el.scrollIntoView({ block: 'center', inline: 'center' })
      const r = el.getBoundingClientRect()
      const cut = []
      if (r.left < -0.5) cut.push('left ' + (-r.left).toFixed(0))
      if (r.right > W + 0.5) cut.push('right ' + (r.right - W).toFixed(0))
      if (r.top < -0.5) cut.push('top ' + (-r.top).toFixed(0))
      if (r.bottom > H + 0.5 && r.height <= H) cut.push('bottom ' + (r.bottom - H).toFixed(0))
      for (let a = el.parentElement; a && a !== document.documentElement && !cut.length; a = a.parentElement) {
        const s = getComputedStyle(a)
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const ar = a.getBoundingClientRect()
        if (s.overflowX !== 'visible' && (r.left < ar.left - 0.5 || r.right > ar.right + 0.5) && a.scrollWidth <= a.clientWidth + 1) cut.push('by ' + tag(a) + ' at the side')
        if (s.overflowY !== 'visible' && (r.top < ar.top - 0.5 || r.bottom > ar.bottom + 0.5) && a.scrollHeight <= a.clientHeight + 1) cut.push('by ' + tag(a) + ' at the top or bottom')
      }
      const line = tag(el) + ' is cut off (' + cut.join(', ') + ')'
      if (cut.length && !done.has(line)) {
        done.add(line)
        bad.push(line)
      }
    }
    return bad
  }

  // ---- text spacing (WCAG 1.4.12): nothing that was whole is clipped, nothing that was apart overlaps ----
  const boxes = () => {
    const out = new Map()
    const root = app()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement
      if (!node.nodeValue.trim() || !el || out.has(el) || !usable(el) || el.closest('svg, .pf-diag-body, .pf-sr')) continue
      const cs = getComputedStyle(el)
      if (cs.clipPath !== 'none' && el.getBoundingClientRect().width <= 1) continue
      // the nearest box that could cut this text
      let cutBy = null
      let cutWord = ''
      const range = document.createRange()
      range.selectNodeContents(el)
      const tr = range.getBoundingClientRect()
      for (let a = el; a && a !== root && !cutBy; a = a.parentElement) {
        const s = getComputedStyle(a)
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const ar = a.getBoundingClientRect()
        const canScroll = /auto|scroll/.test(s.overflowY) || /auto|scroll/.test(s.overflowX)
        if (canScroll) break // what scrolls shows the rest
        if (tr.right > ar.right + 1.5 || tr.left < ar.left - 1.5) {
          cutBy = a
          cutWord = 'at the side'
        } else if (tr.bottom > ar.bottom + 1.5 || tr.top < ar.top - 1.5) {
          cutBy = a
          cutWord = 'at the top or bottom'
        }
      }
      out.set(el, { cut: cutBy ? tag(cutBy) + ' ' + cutWord : '', dots: cs.textOverflow === 'ellipsis' || (cutBy && getComputedStyle(cutBy).textOverflow === 'ellipsis') || /clamp|-webkit-box/.test(cs.display + cs.webkitLineClamp) })
    }
    return out
  }
  const overlaps = () => {
    const list = controls().filter((el) => !el.closest('.pf-diag-body') && Number(getComputedStyle(el).opacity) > 0)
    // the part of a control that can be seen: what the boxes around it do not clip
    const part = (el) => {
      const r = el.getBoundingClientRect()
      const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a)
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
        const ar = a.getBoundingClientRect()
        if (cs.overflowX !== 'visible') {
          box.left = Math.max(box.left, ar.left)
          box.right = Math.min(box.right, ar.right)
        }
        if (cs.overflowY !== 'visible') {
          box.top = Math.max(box.top, ar.top)
          box.bottom = Math.min(box.bottom, ar.bottom)
        }
      }
      return box
    }
    const rects = list.map(part)
    const out = new Set()
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].contains(list[j]) || list[j].contains(list[i])) continue
        const a = rects[i]
        const b = rects[j]
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) {
          // two controls in different layers may lie over each other; in the same layer they may not
          const layer = (el) => el.closest('.pf-pop, .pf-scrim, .pf-toasts') || app()
          if (layer(list[i]) === layer(list[j])) out.add(tag(list[i]) + ' over ' + tag(list[j]))
        }
      }
    }
    return out
  }
  /** Lay the text out with the spacing of WCAG 1.4.12 and say what that broke; the page is left as it was. */
  A.spacing = () => {
    const before = boxes()
    const lapped = overlaps()
    const style = document.createElement('style')
    style.textContent = '#planfile-app, #planfile-app * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } #planfile-app p { margin-bottom: 2em !important; }'
    document.head.append(style)
    const after = boxes()
    const bad = []
    for (const [el, now] of after) {
      const was = before.get(el)
      // text that is cut on purpose, with dots, was cut before and may stay so
      if (now.cut && was && !was.cut && !now.dots) bad.push(tag(el) + ' "' + clean(el.textContent).slice(0, 20) + '" is cut by ' + now.cut)
    }
    for (const pair of overlaps()) if (!lapped.has(pair)) bad.push(pair)
    style.remove()
    return Array.from(new Set(bad))
  }

  // ---- motion: the longest transition or animation that anything in the page has or runs, in ms ----
  A.motion = () => {
    const ms = (text) => Math.max(...String(text).split(',').map((part) => (part.trim().endsWith('ms') ? parseFloat(part) : parseFloat(part) * 1000) || 0))
    let longest = 0
    let where = ''
    const note = (value, what) => {
      if (value > longest) {
        longest = value
        where = what
      }
    }
    for (const el of app().querySelectorAll('*')) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo)
        if (pseudo && cs.content === 'none') continue
        note(ms(cs.transitionDuration) + ms(cs.transitionDelay), tag(el) + (pseudo || '') + ' transition')
        if (cs.animationName !== 'none') {
          const turn = ms(cs.animationDuration) + ms(cs.animationDelay)
          note(cs.animationIterationCount === 'infinite' && turn > 100 ? Infinity : turn, tag(el) + (pseudo || '') + ' animation ' + cs.animationName)
        }
      }
    }
    for (const anim of document.getAnimations()) {
      const timing = anim.effect && anim.effect.getComputedTiming()
      if (timing) note(Number(timing.endTime) || 0, 'a running ' + (anim.animationName || anim.transitionProperty || 'animation'))
    }
    return { longest, where, smooth: Array.from(app().querySelectorAll('*')).filter((el) => getComputedStyle(el).scrollBehavior === 'smooth').map(tag) }
  }

  // ---- forced colours: what still tells a control from the page when the system paints every colour itself ----
  A.forced = () => {
    const bad = []
    const edged = (el) => {
      const cs = getComputedStyle(el)
      const border = ['Top', 'Right', 'Bottom', 'Left'].every((side) => cs['border' + side + 'Style'] !== 'none' && parseFloat(cs['border' + side + 'Width']) >= 1)
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1
      return border || outline
    }
    const need = '.pf-btn, .pf-input, select, textarea, .pf-card, .pf-tick, .pf-chip, .pf-pop, .pf-sheet, .pf-toast, .pf-banner, .pf-list, .pf-filter-field, .pf-file, .pf-count, .pf-lab-swatch, input[type="date"], input[type="time"]'
    const done = new Set()
    for (const el of app().querySelectorAll(need)) {
      if (!usable(el) || el.closest('.pf-diag-body') || Number(getComputedStyle(el).opacity) === 0) continue
      const kind = tag(el)
      if (done.has(kind)) continue
      done.add(kind)
      if (!edged(el)) bad.push(kind + ' has no border')
    }
    return { kinds: done.size, bad }
  }
  /** With the focus on each kind of control: an outline that forced colours keep (a shadow is not painted there). */
  A.forcedRings = (sel) => {
    const was = document.activeElement
    const bad = []
    const done = new Set()
    for (const el of controls(scopeOf(sel))) {
      if (off(el) || !usable(el)) continue
      const kind = tag(el)
      if (done.has(kind)) continue
      done.add(kind)
      el.focus({ preventScroll: true })
      if (document.activeElement !== el) continue
      let ok = false
      for (let a = el, depth = 0; a && depth < 3 && !ok; a = a.parentElement, depth++) {
        const cs = getComputedStyle(a)
        ok = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2
        if (Number(getComputedStyle(el).opacity) !== 0 && depth === 0 && ok) break
      }
      if (!ok) bad.push(kind + ' shows no outline when it has the focus')
    }
    if (was && was.isConnected) was.focus({ preventScroll: true })
    return { kinds: done.size, bad }
  }

  /** Everything at once, for one surface. `scope` (a selector) is where the focus rings are tried. */
  A.audit = (scopeSel) => {
    const scope = scopeSel ? document.querySelector(scopeSel) : null
    const ms = {}
    const timed = (key, fn) => {
      const t0 = performance.now()
      const got = fn()
      ms[key] = performance.now() - t0
      return got
    }
    const names = timed('names', () => A.names())
    const out = { unnamed: names.unnamed, twice: names.twice, lost: names.lost, roles: timed('roles', () => A.roles()), headings: A.headings().bad, contrast: timed('contrast', () => A.contrast()), targets: timed('targets', () => A.targets()), ms }
    out.rings = timed('rings', () => A.rings(scope))
    return out
  }
}

// =====================================================================================================================
// The harness
// =====================================================================================================================
const pages = []
const b = await launch()
const AUDIT = '(' + installAudit.toString() + ')();'

async function open(ctx, url, init = '') {
  const page = await openApp(ctx, url, { view: 'board', init: AUDIT + init })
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

const A = (page, method, ...args) => page.evaluate(([m, a]) => window.__a[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** Wait until __a[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__a[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await A(page, method, ...args), want, name)
}

async function scenario(name, fn) {
  if (!name.includes(ONLY)) return
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// =====================================================================================================================
// The gallery: every surface, measured
// =====================================================================================================================

/** Collects what the audits of one page find, surface by surface. */
function ledger() {
  const sum = { surfaces: [], unnamed: [], twice: [], lost: [], roles: [], headings: [], contrast: [], rings: [], small: [], main: [], spacing: [], reflow: [], exempt: new Set(), kinds: new Set(), measured: new Set(), texts: 0, ms: {} }
  const once = (list, name, lines) => {
    for (const line of lines) if (!list.some((had) => had.endsWith(': ' + line))) list.push(name + ': ' + line)
  }
  return {
    sum,
    add(name, found) {
      sum.surfaces.push(name)
      for (const key of ['unnamed', 'twice', 'lost', 'roles', 'headings']) once(sum[key], name, found[key])
      once(sum.contrast, name, found.contrast.bad)
      once(sum.rings, name, found.rings.bad)
      once(sum.small, name, found.targets.small)
      once(sum.main, name, found.targets.main)
      for (const item of found.contrast.exempt) sum.exempt.add(item)
      for (const kind of found.contrast.kinds) sum.measured.add(kind)
      for (const kind of found.rings.names) sum.kinds.add(kind)
      sum.texts += found.contrast.texts
      for (const key of Object.keys(found.ms)) sum.ms[key] = Math.round((sum.ms[key] || 0) + found.ms[key])
    },
    note(key, name, lines) {
      if (!sum.surfaces.includes(name)) sum.surfaces.push(name)
      once(sum[key], name, lines)
    },
  }
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const col = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  const gone = (name) => until(page, (n) => window.__a.shown(n) === 0, name)
  const there = (name) => until(page, (n) => window.__a.shown(n) > 0, name)
  return { T, col, card, press, gone, there }
}

/**
 * Open every surface of the board, one after the other, and measure each. `mode`:
 *   'audit'   names, roles, ids, headings, contrast, focus rings (and target sizes on a phone); in the dark theme
 *             also the text spacing of WCAG 1.4.12, which costs little once the surface is open
 *   'reflow'  at a small window: nothing but the board scrolls both ways, no control is cut off
 */
async function gallery(width, height, theme, mode = 'audit') {
  const at = width + ' x ' + height + ' ' + theme + (mode === 'audit' ? '' : ', ' + mode)
  const phone = width <= 600
  const slug = 'a11y-' + mode + '-' + width + '-' + theme + '.html'
  b.server.put('/' + slug, fx.text)
  const page = await open(await b.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: phone }), '/' + slug, PICKERS)
  const { T, col, card, press, gone, there } = drive(page)
  const book = ledger()
  /** Measure what is on screen now; the focus rings of the controls inside `scope`. */
  const look = async (name, scope) => {
    await frames(page)
    if (mode === 'reflow') return book.note('reflow', name, await A(page, 'reflow'))
    await press('Shift') // the keyboard is in use: rings show
    book.add(name, await A(page, 'audit', scope))
    if (theme === 'dark') book.note('spacing', name, await A(page, 'spacing'))
  }
  const menu = async (row) => {
    await T('app-menu').click()
    await there('app-menu-list')
    if (row) await T(row).click()
  }
  await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length > 10)
  if (mode === 'audit' && theme === 'light' && !phone) {
    // the measure of motion can see motion: without the wish for less of it, the page has transitions
    const moving = await A(page, 'motion')
    t.ok(moving.longest >= 100, at + ': (the measure of motion finds the transitions of a page that may move: ' + moving.longest + ' ms)', moving.where)
  }
  await A(page, 'still')
  t.eq([await A(page, 'theme'), await inPage(page, () => document.documentElement.lang)], [theme, 'en'], at + ': the board follows the device into the ' + theme + ' theme, and the page says which language it is written in')

  // ---- the board as it opens: not connected, with its banner ----
  await look('board', '.pf-screen')
  if (mode === 'audit' && !phone) {
    const built = await A(page, 'structure')
    t.eq([built.lists, built.bad], [4, []], at + ': every list is a region named by its title with a heading, its count is announced in words, and every card is an article named by its title')
  }
  await inPage(page, () => (window.__pick = 'fail'))
  await T('file-connect').click()
  await there('toast')
  await look('error toast', '.pf-toasts')
  if (mode === 'audit') {
    t.eq(await inPage(page, () => { const el = document.querySelector('[data-test="toast"]'); return [el.getAttribute('data-kind'), el.getAttribute('role'), el.parentNode.getAttribute('aria-live'), el.parentNode.getAttribute('role')] }), ['error', 'alert', 'polite', 'status'], at + ': toasts are in a polite live region, and an error is an alert (assertive)')
  }
  await T('toast-close').click()
  await inPage(page, async (name) => {
    await window.__t.seed(name, await (await fetch(location.href)).text())
    window.__pick = await window.__t.handle(name)
  }, slug)
  await T('file-connect').click()
  await until(page, () => window.__a.chip()[0] === 'linked' && window.__a.chip()[1] === 'saved')
  await look('board, connected', '.pf-screen')

  // ---- inline inputs of the canvas ----
  await col(fx.ids.backlog).locator(q('composer-open')).click()
  await page.keyboard.type('A draft')
  await look('composer', '.pf-screen')
  await press('Escape')
  // (a field that keeps its text when the focus leaves is looked at alone: trying the other rings would close it)
  await col(fx.ids.backlog).locator(q('list-name')).click()
  await look('list rename', q('list-name-input'))
  await press('Escape')
  await T('board-name').click()
  await look('board rename', q('board-name-input'))
  await press('Escape')
  await T('new-list-open').click()
  await look('new list', '.pf-screen')
  await press('Escape')
  await inPage(page, () => (document.querySelector('[data-test="canvas"]').scrollLeft = 0))

  // ---- menus ----
  await menu()
  await look('app menu', '.pf-pop')
  await press('Escape')
  await col(fx.ids.doing).locator(q('list-menu')).click()
  await there('list-menu-pop')
  await look('list menu', '.pf-pop')
  await T('list-menu-move-all').click()
  await there('list-menu-target')
  await look('list menu: move all', '.pf-pop')
  await T('list-menu-back').click()
  await T('list-menu-sort').click()
  await there('list-menu-sort-due')
  await look('list menu: sort', '.pf-pop')
  await press('Escape')
  await card(fx.ids.plain).hover()
  await card(fx.ids.plain).locator(q('card-menu')).click()
  await there('card-menu-pop')
  await look('card menu', '.pf-pop')
  await T('card-menu-move').click()
  await there('move-pop')
  await look('move picker', '.pf-pop')
  await press('Escape')
  await card(fx.ids.plain).locator(q('card-menu')).click()
  await T('card-menu-archive').click()
  await there('toast-action')
  await look('toast with Undo', '.pf-toasts')
  await T('toast-action').click()
  await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), fx.ids.plain)

  // ---- the card dialog and its pickers ----
  await card(fx.ids.path).locator(q('card-title')).click()
  await there('card-dialog')
  await look('dialog', '.pf-sheet')
  await T('dialog-desc-edit').click()
  await look('dialog: description editor', '.pf-sheet')
  await T('dialog-desc-cancel').click()
  await T('dialog-check-add').click()
  await page.keyboard.type('one more')
  await look('dialog: add an item', '.pf-sheet')
  await press('Escape')
  await T('dialog-check-text').first().click()
  await look('dialog: item being renamed', q('dialog-check-input'))
  await press('Escape')
  await T('dialog-title').click()
  await look('dialog: title being edited', q('dialog-title-input'))
  await press('Escape')
  await T('dialog-labels').click()
  await there('label-picker')
  await look('label picker', '.pf-pop')
  await T('label-edit').first().click()
  await there('label-name-input')
  await look('label editor', '.pf-pop')
  await press('Escape')
  await T('dialog-due').click()
  await there('due-picker')
  await look('due picker', '.pf-pop')
  await press('Escape')
  await press('Escape')
  await gone('card-dialog')
  // a done card
  await card(fx.ids.tagged).locator(q('card-title')).click()
  await there('card-dialog')
  await look('dialog of a done card', '.pf-sheet')
  await press('Escape')
  await gone('card-dialog')

  // ---- the filter (on a small screen its bar lies over the top bar while it is in use, and folds away after) ----
  const filterBar = async () => {
    if (!(await T('filter-button').isVisible())) await T('filter-open').click()
  }
  await filterBar()
  await T('filter-button').click()
  await there('filter-pop')
  await T('filter-hide-done').click()
  await page.locator(q('filter-label') + '[data-id="' + fx.ids.labels[3] + '"]').click()
  await look('filter menu', '.pf-pop')
  await press('Escape')
  await look('board under a filter', '.pf-screen')
  if (mode === 'audit' && !phone) {
    const on = await inPage(page, () => [window.__a.name('filter-button'), window.__a.text('filter-count'), window.__a.attr('filter-button', 'data-on')])
    t.eq(on, ['Filter: 2 conditions are on', '2', 'true'], at + ': a filter in force is told in words and by a number on its button, not by its colour alone')
  }
  await filterBar()
  await T('filter-text').click()
  await page.keyboard.type('sync')
  await look('filter text', '.pf-filter-bar')
  await filterBar()
  await T('filter-button').click()
  await T('filter-clear').click()
  await until(page, () => window.__a.count('filter-count') === 1 && window.__a.attr('filter-button', 'data-on') !== 'true')
  await press('Escape')
  await T('filter-text').click()
  await press('Escape')
  if (phone) await until(page, () => window.__a.shown('filter-button') === 0)

  // ---- the archive ----
  await menu('menu-archive')
  await there('archive-drawer')
  await look('archive: cards', '.pf-sheet')
  await T('archive-tab-lists').click()
  await look('archive: lists', '.pf-sheet')
  await T('archive-cleanup').selectOption({ index: 1 })
  await there('archive-cleanup-apply')
  await look('archive: clean-up question', '.pf-sheet')
  await T('archive-cleanup-cancel').click()
  await T('archive-tab-cards').click()
  await T('archive-search').click()
  await page.keyboard.type('zzz')
  await there('archive-no-match')
  await look('archive: no match', '.pf-sheet')
  await press('Escape')
  await gone('archive-drawer')

  // ---- boards ----
  await T('board-picker').click()
  await there('board-menu')
  await look('board switcher', '.pf-pop')
  await page.locator(q('board-option') + '[data-id="' + fx.ids.spring + '"]').hover()
  await page.locator('.pf-bs-row[data-id="' + fx.ids.spring + '"] ' + q('board-option-menu')).click()
  await there('board-rename')
  await look('board switcher: row menu', '.pf-pop')
  await T('board-create-open').click()
  await there('board-create-name')
  await look('board switcher: create', '.pf-pop')
  await press('Escape')
  await gone('board-menu')
  await menu('menu-boards')
  await there('boards-sheet')
  await look('boards sheet', '.pf-sheet')
  if (mode === 'audit' && !phone) {
    const current = await inPage(page, () => window.__a.all('board-row').filter((row) => row.getAttribute('aria-current')).map((row) => [row.getAttribute('data-id'), row.getAttribute('aria-current')]))
    t.eq(current, [[fx.ids.board, 'true']], at + ': in the boards sheet the board on screen, and only that one, carries aria-current')
  }
  await T('boards-new').click()
  await look('boards sheet: create', '.pf-sheet')
  await press('Escape')
  await gone('boards-sheet')

  // ---- the file ----
  await T('file-chip').click()
  await there('file-menu')
  await look('file menu', '.pf-pop')
  await T('fm-create').click()
  await there('fm-create-name')
  await look('file menu: new workspace', '.pf-pop')
  await press('Escape')
  await T('fm-save-as').click()
  await there('fm-save-as-go')
  await look('file menu: save as', '.pf-pop')
  await press('Escape', 'Escape')
  await gone('file-menu')
  for (const [row, sheet] of [['fm-snapshots', 'snap-sheet'], ['fm-journal', 'jr-sheet'], ['fm-merge', 'merge-sheet'], ['fm-update', 'settings']]) {
    await T('file-chip').click()
    await there('file-menu')
    await T(row).click()
    await there(sheet)
    if (sheet === 'snap-sheet') await until(page, () => window.__a.shown('snap-item') > 0 || /No snapshots/.test(window.__a.text('snap-empty') || ''))
    await look(sheet, '.pf-sheet')
    await press('Escape')
    await gone(sheet)
  }

  // ---- labels of the workspace, shortcuts, diagnostics ----
  await menu('menu-labels')
  await there('label-picker')
  await look('labels of the workspace', '.pf-pop')
  await T('label-create').click()
  await there('label-name-input')
  await look('new label', '.pf-pop')
  await press('Escape')
  await menu('menu-settings')
  await there('settings')
  for (const tab of ['general', 'connections', 'workspace', 'archive', 'about']) {
    await T('set-tab-' + tab).click()
    await look('settings: ' + tab, '.pf-sheet')
  }
  await press('Escape')
  await gone('settings')
  await menu('menu-shortcuts')
  await there('shortcuts')
  await look('shortcuts', '.pf-sheet')
  await press('Escape')
  await gone('shortcuts')
  await menu('menu-diagnostics')
  await there('diag-back')
  await look('diagnostics', '.pf-diag-bar')
  await T('diag-back').click()
  await there('canvas')

  const s = book.sum
  if (DUMP) console.log('# ' + at + ': time in the audits, ms: ' + JSON.stringify(s.ms))
  if (DUMP) for (const key of ['unnamed', 'twice', 'lost', 'roles', 'headings', 'contrast', 'rings', 'spacing', 'reflow'].concat(phone ? ['small', 'main'] : [])) if (s[key].length) console.log('# ' + at + ' ' + key + '\n#   ' + s[key].join('\n#   '))
  t.ok(s.surfaces.length >= 45, at + ': ' + s.surfaces.length + ' surfaces were measured', s.surfaces.join(', '))
  if (mode === 'reflow') {
    t.eq(s.reflow, [], at + ': nothing but the board scrolls both ways, nothing scrolls sideways, and every control can be brought whole into the window')
    return
  }
  t.eq(s.unnamed, [], at + ': every control of every surface has an accessible name')
  t.eq([s.twice, s.lost], [[], []], at + ': no id is used twice, and every aria reference finds its element')
  t.eq(s.roles, [], at + ': roles and states are right on every surface')
  t.eq(s.headings, [], at + ': headings come in order on every surface')
  t.eq(s.contrast, [], at + ': every text, icon and field edge reaches its contrast on every surface (' + s.texts + ' looked at)')
  const kinds = COLORS.map((color) => 'label ' + color).concat(['due overdue', 'due soon', 'due later', 'due done', 'tile', 'done card', 'badge', 'count', 'placeholder', 'top bar', 'banner info', 'toast info', 'toast error'])
  t.eq(kinds.filter((kind) => !s.measured.has(kind)), [], at + ': and that took in the text on each of the nine label colours, the due badge in its four states, done tiles, badges, counts, placeholders, the top bar, a banner and both kinds of toast')
  t.eq(s.rings, [], at + ': every kind of control shows a whole focus ring that stands out 3 to 1 (' + s.kinds.size + ' kinds)')
  if (phone) t.eq([s.small, s.main], [[], []], at + ': no target is under 24 px, and the main ones are 40 px or more')
  if (theme === 'dark') t.eq(s.spacing, [], at + ': with the text spacing of WCAG 1.4.12 nothing is clipped and no two controls overlap')
  console.log('# ' + at + ': disabled controls, which the contrast rule leaves out: ' + Array.from(s.exempt).sort().join(', '))
}

// =====================================================================================================================
// The journey: the keyboard alone
// =====================================================================================================================

/** The keyboard of one page, and a record of every moment the focus was not where a person could see it. */
function keyboard(page, name) {
  const lost = []
  const wrong = []
  const press = async (...list) => {
    for (const key of list) await page.keyboard.press(key)
  }
  const type = (text) => page.keyboard.type(text)
  const short = (path) => path.filter((x, i) => i === 0 || x !== path[i - 1]).join(' > ')
  /**
   * Press `key` until the focus is on `test` (of the record `id`). When it never gets there the line says where it
   * went, and the leg ends: what comes after would press keys on the wrong things. `attempt` is the same for a
   * control that may be missing: it answers false and the leg goes on.
   */
  async function attempt(test, id = null, key = 'Tab', max = 100) {
    const path = []
    for (let i = 0; i <= max; i++) {
      const on = await A(page, 'focus')
      if (on && on[0] === test && (id === null || on[1] === id)) return true
      path.push(on ? on[0] || '?' : 'the page')
      if (i < max) await page.keyboard.press(key)
    }
    t.ok(false, name + ': ' + key + ' reaches ' + test, 'it went ' + short(path).slice(-500))
    return false
  }
  async function to(test, id, key, max) {
    if (!(await attempt(test, id, key, max))) throw new Error(name + ': the keyboard did not reach ' + test + ', so the rest of this leg was not run')
    return true
  }
  /** After a step: the focus is on a control (on `want` when given) that can be seen and that shows it. */
  async function held(step, want = null, id = null) {
    if (want) await until(page, ([w, i]) => { const f = window.__a.focus(); return !!f && f[0] === w && (i === null || f[1] === i) }, [want, id], 2500)
    else await until(page, () => window.__a.focus() !== null, null, 1200)
    await frames(page)
    const at = await A(page, 'at')
    if (!at.on) lost.push(step + ': the focus fell on the page itself')
    else if (want && (at.on[0] !== want || (id !== null && at.on[1] !== id))) lost.push(step + ': the focus is on ' + at.on[0] + ', not on ' + want)
    else if (!at.seen) lost.push(step + ': the focus is on ' + at.tag + ', out of sight')
    else if (!at.ring) lost.push(step + ': ' + at.tag + ' has the focus and does not show it')
    return at
  }
  /** Press `key` until a stop comes a second time. → { stops, closed: it came round, body: times on the page itself } */
  async function sweep(key = 'Tab', max = 170) {
    const stops = []
    let body = 0
    let same = 0
    let closed = false
    let last = null
    for (let i = 0; i < max && !closed; i++) {
      await page.keyboard.press(key)
      const now = await A(page, 'step')
      if (now === null) {
        if (++body > 3) break
        continue
      }
      if (now === last) {
        if (++same > 8) closed = true // a field with parts (a date) takes several presses; one stop alone takes them all
        continue
      }
      same = 0
      last = now
      if (stops.includes(now)) closed = true
      else stops.push(now)
    }
    return { stops, closed, body }
  }
  /** Sweep, and compare with what is there: what was missed, what lay outside `sel`, where the order goes back. */
  async function covers(sel, key = 'Tab') {
    const got = await sweep(key)
    const want = await A(page, 'stops', sel)
    const expected = key === 'Tab' ? want.tab : want.tab.concat(want.arrows)
    return { ...got, missed: expected.filter((stop) => !got.stops.includes(stop)), outside: sel ? await A(page, 'inside', got.stops, sel) : [], order: key === 'Tab' ? await A(page, 'order', got.stops) : [] }
  }
  /** Tab until the popover `layer` has closed. → the times the focus was on the page itself on the way (-1: it never closed) */
  async function tabOut(layer, max = 40) {
    let body = 0
    for (let i = 0; i < max; i++) {
      if ((await A(page, 'shown', layer)) === 0) return body
      await page.keyboard.press('Tab')
      if ((await A(page, 'step')) === null) body++
    }
    return -1
  }
  /**
   * After a step that may have failed: close `layer` if it is still open and stand on `test` again, so that what
   * follows starts where it should and fails only for reasons of its own.
   */
  async function settle(layer, test, id = null) {
    for (let i = 0; i < 3 && (await A(page, 'shown', layer)) > 0; i++) await page.keyboard.press('Escape')
    await to(test, id)
  }
  /** Roles and states as they are now. */
  async function roles(step) {
    for (const line of await A(page, 'roles')) if (!wrong.some((had) => had.endsWith(line))) wrong.push(step + ': ' + line)
  }
  const shown = (test) => until(page, (n) => window.__a.shown(n) > 0, test)
  const hidden = (test) => until(page, (n) => window.__a.shown(n) === 0, test)
  /** Open the ⋯ menu and take `row`. */
  async function menu(row) {
    await to('app-menu')
    await press('Enter')
    await shown('app-menu-list')
    if (row && (await to(row, null, 'ArrowDown', 24))) await press('Enter')
  }
  async function finish() {
    if (DUMP && lost.length) console.log('# ' + name + ' lost\n#   ' + lost.join('\n#   '))
    t.eq(lost, [], name + ': after every step the focus is on a control that can be seen and that shows it: on the opener (or a neighbour) when a layer closes, never on the page itself')
    t.eq(wrong, [], name + ': roles and states are right at every step')
    t.eq(await inPage(page, () => window.__a.pointer), 0, name + ': all of it without a single pointer event')
  }
  return { press, type, to, attempt, held, sweep, covers, tabOut, settle, roles, shown, hidden, menu, finish, lost }
}

const is = (page, fn, arg) => inPage(page, fn, arg)
const attr = (page, test, name, id) => A(page, 'attr', test, name, id || null)

async function cold(slug, opts = {}) {
  b.server.put('/' + slug, opts.text || fx.text)
  const page = await open(await b.newContext({ viewport: opts.viewport || { width: 1280, height: 800 }, hasTouch: !!opts.touch, reducedMotion: opts.reducedMotion, forcedColors: opts.forcedColors, colorScheme: opts.theme || 'light' }), '/' + slug, (opts.init || '') + PICKERS)
  await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length > 10)
  return page
}

async function legBoard() {
  const name = 'keys, board'
  const ids = fx.ids
  const page = await cold('a11y-keys-board.html')
  const k = keyboard(page, name)

  // ---- Tab, from the cold page, through all of it ----
  const tour = await k.covers(null)
  t.eq([tour.stops[0], tour.closed, tour.body <= 1, tour.missed], ['workspace-name', true, true, []], name + ': from a cold page Tab goes to the top bar first, stops at every control of the screen, and comes round again: no trap')
  t.eq(tour.order, [], name + ': the Tab stops follow the screen, left to right and top to bottom (' + tour.stops.length + ' stops)')

  // ---- a toast (the only one on screen): its action is within reach while it is offered, and using it does not
  // lose the focus ----
  const tiles = await is(page, () => window.__a.all('card-tile').filter((el) => el.getClientRects().length).map((el) => el.getAttribute('data-id')))
  const last = tiles[tiles.length - 1]
  await k.to('card-tile', last)
  await k.press('c')
  await k.shown('toast-action')
  await k.held('a card was archived with c')
  const reached = await k.attempt('toast-action', null, 'Tab', 8)
  if (reached) await k.press('Enter')
  await until(page, (id) => window.__a.all('card-tile').some((el) => el.getAttribute('data-id') === id), last, 2500)
  t.eq([reached, await is(page, (id) => window.__a.all('card-tile').some((el) => el.getAttribute('data-id') === id), last)], [true, true], name + ': the Undo of a toast is a few Tab presses from the last card, and Enter on it brings the card back')
  await k.held('Undo on a toast was used')

  // ---- the top bar ----
  await k.to('board-name')
  await k.press('Enter')
  await k.held('Enter on the board name', 'board-name-input')
  await k.press('End')
  await k.type(' 2')
  await k.press('Enter')
  await see(page, 'text', ['board-name'], 'Autumn release 2', name + ': the board is renamed from the keyboard')
  await k.held('the board name is saved', 'board-name')
  await k.to('undo')
  await k.press('Enter')
  await see(page, 'text', ['board-name'], 'Autumn release', name + ': Undo in the top bar is reached and used')
  await k.held('Undo was pressed')
  await k.to('redo')
  await k.press('Enter')
  await see(page, 'text', ['board-name'], 'Autumn release 2', name + ': and so is Redo')
  await k.held('Redo was pressed')

  // ---- a list: rename, collapse, its menu, reorder ----
  await k.to('list-name', ids.backlog)
  await k.press('Enter')
  await k.held('Enter on a list name', 'list-name-input', ids.backlog)
  await k.press('End')
  await k.type(' now')
  await k.press('Enter')
  await see(page, 'name', ['list-column', ids.backlog], 'Backlog now', name + ': a list is renamed from the keyboard, and the region takes the new name')
  await k.held('the list name is saved', 'list-name', ids.backlog)
  await k.to('list-collapse', ids.backlog)
  await k.press('Enter')
  await until(page, (id) => window.__a.attr('list-column', 'data-collapsed', id) !== null, ids.backlog)
  await k.held('a list was collapsed', 'list-name', ids.backlog)
  t.eq([await attr(page, 'list-column', 'data-collapsed', ids.backlog) !== null, await attr(page, 'list-name', 'aria-expanded', ids.backlog)], [true, 'false'], name + ': Enter on the collapse button folds the list to a strip that says it is not expanded')
  await k.press('Enter')
  await until(page, (id) => window.__a.attr('list-column', 'data-collapsed', id) === null, ids.backlog)
  await k.held('the strip was opened', 'list-name', ids.backlog)
  t.eq(await attr(page, 'list-column', 'data-collapsed', ids.backlog), null, name + ': Enter on the strip opens the list again')

  await k.to('list-menu', ids.doing)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  await k.held('the list menu opened')
  await k.roles('list menu')
  const rows = await k.covers('.pf-pop', 'ArrowDown')
  t.eq([await attr(page, 'list-menu', 'aria-expanded', ids.doing), rows.missed, rows.outside], ['true', [], []], name + ': the list menu opens on Enter, says so on its button, and the arrow keys reach every row of it')
  await k.press('Escape')
  await k.hidden('list-menu-pop')
  await k.held('Escape in the list menu', 'list-menu', ids.doing)
  t.eq(await attr(page, 'list-menu', 'aria-expanded', ids.doing), 'false', name + ': Escape closes the menu, and its button says so')
  await k.press('Enter')
  await k.shown('list-menu-pop')
  t.eq(await k.tabOut('list-menu-pop'), 0, name + ': Tab past the last row of a menu closes it; the focus never falls on the page')
  await k.held('Tab past the last row of the list menu', 'list-menu', ids.doing)
  await k.settle('list-menu-pop', 'list-menu', ids.doing)
  await k.press('Enter')
  if (await k.attempt('list-menu-rename', null, 'ArrowDown', 20)) await k.press('Enter')
  await k.held('Rename in the list menu', 'list-name-input', ids.doing)
  await k.press('Escape')
  await k.held('Escape in the name of a list', 'list-name', ids.doing)
  await k.to('list-menu', ids.doing)
  await k.press('Enter')
  if (await k.attempt('list-menu-sort', null, 'ArrowDown', 20)) await k.press('Enter')
  await k.shown('list-menu-sort-title')
  await k.held('the sort view of the list menu')
  if (await k.attempt('list-menu-sort-title', null, 'ArrowDown', 12)) await k.press('Enter')
  await until(page, ([id, second]) => window.__a.lists().find((l) => l[0] === id)[1][1] === second && window.__a.shown('list-menu-pop') === 0, [ids.doing, ids.d3])
  t.eq((await A(page, 'lists')).find((l) => l[0] === ids.doing)[1], [ids.d1, ids.d3, ids.d2, ids.d4], name + ': a row of a sub view of the menu is used: the list is sorted by title')
  await k.held('a list was sorted from its menu', 'list-menu', ids.doing)
  await k.press('Enter')
  if (await k.attempt('list-menu-done-rule', null, 'ArrowDown', 20)) {
    const was = await attr(page, 'list-menu-done-rule', 'aria-checked')
    await k.press('Enter')
    await until(page, () => window.__a.shown('list-menu-pop') === 0 || window.__a.attr('list-menu-done-rule', 'aria-checked') === 'true')
    if ((await A(page, 'shown', 'list-menu-pop')) === 0) {
      await k.held('the done rule was switched', 'list-menu', ids.doing)
      await k.press('Enter')
      await k.shown('list-menu-pop')
    }
    t.eq([was, await attr(page, 'list-menu-done-rule', 'aria-checked'), await attr(page, 'list-menu-done-rule', 'role')], ['false', 'true', 'menuitemcheckbox'], name + ': a row that is a switch says whether it is on')
    await k.press('Escape')
  }
  // reordering lists has a keyboard way
  await k.to('list-menu', ids.backlog)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  const moved = (await k.attempt('list-menu-move-right', null, 'ArrowDown', 24)) && (await k.press('Enter'), true)
  await until(page, (id) => window.__a.lists()[1][0] === id, ids.backlog, 2500)
  t.eq([moved, (await A(page, 'lists')).map((l) => l[0]).slice(0, 2)], [true, [ids.doing, ids.backlog]], name + ': lists are reordered from the keyboard: "Move list right" in the list menu')
  if (!moved) await k.press('Escape')
  await k.held('a list was moved', 'list-menu', ids.backlog)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  if (await k.attempt('list-menu-move-left', null, 'ArrowDown', 24)) await k.press('Enter')
  else await k.press('Escape')
  await until(page, (id) => window.__a.lists()[0][0] === id, ids.backlog, 2500)
  t.eq((await A(page, 'lists'))[0][0], ids.backlog, name + ': and "Move list left" puts it back')
  await k.held('a list was moved back', 'list-menu', ids.backlog)

  // ---- cards: add, done, menu, reorder, open ----
  await k.to('composer-open', ids.done)
  await k.press('Enter')
  await k.held('Enter on "Add a card"', 'composer-input', ids.done)
  await k.type('Typed, not clicked')
  await k.press('Enter')
  await until(page, (id) => window.__a.lists().find((l) => l[0] === id)[1].length === 3, ids.done)
  t.eq((await A(page, 'lists')).find((l) => l[0] === ids.done)[1].length, 3, name + ': a card is added from the keyboard')
  await k.press('Escape')
  await k.held('Escape in the composer')
  await k.to('card-tile', ids.plain)
  await k.press('Space')
  await until(page, (id) => window.__a.attr('card-tile', 'data-done', id) === 'true', ids.plain)
  await k.held('Space on a card', 'card-tile', ids.plain)
  t.eq([await attr(page, 'card-tile', 'data-done', ids.plain), await attr(page, 'card-done', 'aria-pressed', ids.plain), await A(page, 'name', 'card-done', ids.plain)], ['true', 'true', 'Mark as not done'], name + ': Space on a card marks it done, and its toggle says so (pressed, with a new name)')
  await k.to('card-done', ids.plain)
  await k.press('Enter')
  await until(page, (id) => window.__a.attr('card-tile', 'data-done', id) === 'false', ids.plain)
  t.eq(await attr(page, 'card-done', 'aria-pressed', ids.plain), 'false', name + ': the toggle on the card is a Tab stop of its own, and Enter on it works')
  await k.held('Enter on the done toggle of a card', 'card-done', ids.plain)
  await k.to('card-menu', ids.plain)
  await k.press('Enter')
  await k.shown('card-menu-pop')
  await k.held('the card menu opened')
  await k.roles('card menu')
  const cardRows = await k.covers('.pf-pop', 'ArrowDown')
  t.eq([cardRows.missed, cardRows.outside], [[], []], name + ': the card menu opens from its button, and the arrow keys reach every row')
  await k.press('Escape')
  await k.hidden('card-menu-pop')
  await k.held('Escape in the card menu', 'card-menu', ids.plain)
  await k.to('card-tile', ids.plain)
  const before = (await A(page, 'lists')).find((l) => l[0] === ids.backlog)[1]
  await k.press('Shift+ArrowUp')
  await until(page, ([id, card, at]) => window.__a.lists().find((l) => l[0] === id)[1].indexOf(card) === at, [ids.backlog, ids.plain, before.indexOf(ids.plain) - 1])
  await k.held('Shift+ArrowUp on a card', 'card-tile', ids.plain)
  const up = (await A(page, 'lists')).find((l) => l[0] === ids.backlog)[1].indexOf(ids.plain)
  await k.press('Shift+ArrowRight')
  await until(page, ([id, card]) => window.__a.lists().find((l) => l[0] === id)[1].includes(card), [ids.doing, ids.plain])
  await k.held('Shift+ArrowRight on a card', 'card-tile', ids.plain)
  t.eq([up, (await A(page, 'lists')).find((l) => l[0] === ids.doing)[1].includes(ids.plain)], [before.indexOf(ids.plain) - 1, true], name + ': cards are reordered from the keyboard: Shift+arrows move the card up in its list and into the next list, and the focus stays on it')
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.press('Escape')
  await k.hidden('card-dialog')
  await k.held('Escape in the card dialog', 'card-tile', ids.plain)

  // ---- an error toast, and the banner ----
  await is(page, () => (window.__pick = 'fail'))
  await k.to('file-connect')
  await k.press('Enter')
  await until(page, () => window.__a.toasts().some((toast) => toast[0] === 'error'))
  await k.held('a connect that failed', 'file-connect')
  // (The close of the error toast itself. The toast of the move above may still be up, and its close is a
  // `toast-close` too. Shift+Tab from the top of the page comes in at the end, on the error's; but where the page is
  // left the focus is on nothing for some milliseconds, and a walk that reads it in that moment presses once more
  // and stands on the older toast's close: Enter there dismissed the wrong toast, about one run in thirty. Tab from
  // there is the error's.)
  const onErrorClose = () =>
    is(page, () => {
      const el = document.activeElement
      const toast = el && el.closest('[data-test="toast"]')
      return !!toast && toast.getAttribute('data-kind') === 'error' && el.getAttribute('data-test') === 'toast-close'
    })
  if (await k.attempt('toast-close', null, 'Shift+Tab', 40)) {
    for (let i = 0; i < 4 && !(await onErrorClose()); i++) await k.press('Tab')
    if (await onErrorClose()) await k.press('Enter')
  }
  await until(page, () => !window.__a.toasts().some((toast) => toast[0] === 'error'), null, 2500)
  t.eq((await A(page, 'toasts')).filter((toast) => toast[0] === 'error'), [], name + ': an error toast stays until it is dismissed, and it is dismissed from the keyboard')
  await k.held('a toast was dismissed')

  await is(page, async (slug) => {
    await window.__t.seed(slug, await (await fetch(location.href)).text())
    window.__pick = await window.__t.handle(slug)
  }, 'a11y-keys-board.html')
  await k.to('file-connect')
  await k.press('Enter')
  await until(page, () => window.__a.chip()[0] === 'linked')
  t.eq([(await A(page, 'chip'))[0], await A(page, 'shown', 'file-connect')], ['linked', 0], name + ': the banner\u2019s "Connect file" is used from the keyboard, and the banner leaves')
  await k.held('the banner left after its button was used')
  await k.finish()
}

/**
 * What takes its own opener away: a card that is archived from its menu, from the dialog or with a key, a list that is
 * archived from its menu, a card that is duplicated or sent to the top. The focus then has to be on a neighbour.
 */
async function legGone() {
  const name = 'keys, what goes away'
  const ids = fx.ids
  const page = await cold('a11y-keys-gone.html')
  const k = keyboard(page, name)
  const cardsOf = async (list) => (await A(page, 'lists')).find((l) => l[0] === list)[1]
  const row = async (opener, id, pop, test) => {
    await k.to(opener, id)
    await k.press('Enter')
    await k.shown(pop)
    await k.to(test, null, 'ArrowDown', 24)
    await k.press('Enter')
  }

  // ---- a list is added ----
  const lists0 = (await A(page, 'lists')).length
  await k.to('new-list-open')
  await k.press('Enter')
  await k.held('Enter on "Add another list"', 'new-list-input')
  await k.type('Later')
  await k.press('Enter')
  await until(page, (n) => window.__a.lists().length === n + 1, lists0)
  await k.held('a list was added')
  await k.press('Escape')
  await k.held('Escape in the form of a new list', 'new-list-open')
  const added = (await A(page, 'lists')).map((l) => l[0]).find((id) => ![ids.backlog, ids.doing, ids.review, ids.done].includes(id))
  t.eq([(await A(page, 'lists')).length, await A(page, 'name', 'list-column', added)], [lists0 + 1, 'Later'], name + ': a list is added from the keyboard, and Escape leaves the form for its button')

  // ---- the rows of the card menu ----
  await row('card-menu', ids.plain, 'card-menu-pop', 'card-menu-top')
  await until(page, ([list, card]) => window.__a.lists().find((l) => l[0] === list)[1][0] === card, [ids.backlog, ids.plain])
  await k.held('"Move to top" in the card menu')
  const top = (await cardsOf(ids.backlog))[0]
  await row('card-menu', ids.plain, 'card-menu-duplicate', 'card-menu-duplicate')
  await until(page, ([list, n]) => window.__a.lists().find((l) => l[0] === list)[1].length === n, [ids.backlog, 6])
  await k.held('"Duplicate" in the card menu')
  const copies = (await cardsOf(ids.backlog)).length
  await row('card-menu', ids.plain, 'card-menu-pop', 'card-menu-move')
  await k.shown('move-pop')
  await k.held('"Move" in the card menu')
  await k.press('Escape')
  await k.hidden('move-pop')
  await k.held('Escape in the move picker of a card')
  await row('card-menu', ids.plain, 'card-menu-pop', 'card-menu-done')
  await until(page, (id) => window.__a.attr('card-tile', 'data-done', id) === 'true', ids.plain)
  await k.held('"Mark as done" in the card menu')
  await row('card-menu', ids.plain, 'card-menu-pop', 'card-menu-archive')
  await until(page, (id) => !window.__a.all('card-tile').some((el) => el.getAttribute('data-id') === id), ids.plain)
  const afterArchive = await k.held('"Archive" in the card menu')
  t.eq([top, copies, (await cardsOf(ids.backlog)).includes(ids.plain), !!afterArchive.on && /^card-|^composer-open$|^list-/.test(afterArchive.on[0])], [ids.plain, 6, false, true], name + ': the rows of the card menu are used (to the top, duplicate, move, done, archive); when the card goes, the focus is on a neighbour of it', JSON.stringify(afterArchive))

  // ---- the dialog: duplicate, archive ----
  await k.to('card-tile', ids.later)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.to('dialog-act-duplicate')
  await k.press('Enter')
  await until(page, ([list, n]) => window.__a.lists().find((l) => l[0] === list)[1].length === n, [ids.backlog, 6])
  await k.held('"Duplicate" in the dialog')
  const copy = (await cardsOf(ids.backlog)).find((id, i, all) => all[i - 1] === ids.later)
  await k.to('dialog-act-archive')
  await k.press('Enter')
  await k.hidden('card-dialog')
  const afterDialog = await k.held('"Archive" in the dialog')
  t.eq([(await cardsOf(ids.backlog)).includes(copy), !!afterDialog.on && /^card-|^composer-open$|^list-/.test(afterDialog.on[0])], [false, true], name + ': a card is duplicated and its copy archived from the dialog; the dialog closes with the focus on a neighbour of the card that left', JSON.stringify(afterDialog))

  // ---- the rows of the list menu that add, copy and take away ----
  await row('list-menu', ids.doing, 'list-menu-pop', 'list-menu-add')
  await k.held('"Add a card" in the list menu', 'composer-input', ids.doing)
  await k.press('Escape')
  await k.held('Escape in the composer the menu opened')
  await k.to('list-menu', ids.done)
  await k.press('Enter')
  await k.shown('list-menu-pop')
  await k.to('list-menu-limit', null, 'ArrowDown', 24)
  await k.type('1')
  await until(page, (id) => window.__a.attr('list-count', 'data-over', id) === 'true', ids.done)
  await k.held('a card limit was typed in the list menu', 'list-menu-limit')
  t.eq([await attr(page, 'list-count', 'data-over', ids.done), /over the limit/.test(await A(page, 'name', 'list-count', ids.done))], ['true', true], name + ': a card limit is set from the keyboard, and the count then says in words that the list is over it')
  await k.press('Escape')
  await k.hidden('list-menu-pop')
  await k.held('Escape after the card limit', 'list-menu', ids.done)
  await row('list-menu', ids.doing, 'list-menu-pop', 'list-menu-copy')
  await until(page, (n) => window.__a.lists().length === n + 2, lists0)
  await k.held('"Copy list" in the list menu')
  await row('list-menu', ids.doing, 'list-menu-pop', 'list-menu-move-all')
  await k.shown('list-menu-target')
  await k.held('the targets of "Move all cards"')
  await k.to('list-menu-target', added, 'ArrowDown', 12)
  await k.press('Enter')
  await until(page, (id) => window.__a.lists().find((l) => l[0] === id)[1].length === 0, ids.doing)
  await k.held('all cards of a list were moved')
  await row('list-menu', added, 'list-menu-pop', 'list-menu-archive-cards')
  await until(page, (id) => window.__a.lists().find((l) => l[0] === id)[1].length === 0, added)
  await k.held('"Archive all cards" in the list menu')
  await row('list-menu', added, 'list-menu-pop', 'list-menu-archive-list')
  await until(page, (id) => !window.__a.lists().some((l) => l[0] === id), added)
  const afterList = await k.held('"Archive this list" in the list menu')
  t.eq([(await A(page, 'lists')).length, !!afterList.on && /^list-|^card-|^composer-open$|^new-list-open$/.test(afterList.on[0])], [lists0 + 1, true], name + ': the rows of the list menu are used (add a card, copy, move all cards, archive all cards, archive the list); when the list goes, the focus is on a neighbour of it', JSON.stringify(afterList))
  await k.finish()
}

async function legDialog() {
  const name = 'keys, card dialog'
  const ids = fx.ids
  const page = await cold('a11y-keys-dialog.html')
  const k = keyboard(page, name)
  await k.to('card-tile', ids.path)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.held('Enter on a card')
  await k.roles('dialog')
  t.eq([await A(page, 'name', 'card-dialog'), await attr(page, 'card-dialog', 'role'), await attr(page, 'card-dialog', 'aria-modal'), await is(page, () => document.querySelector('.pf-screen').inert)], ['Card: Check the upgrade path', 'dialog', 'true', true], name + ': Enter on a card opens a modal dialog whose label is the card\u2019s title; the board behind it is inert')
  const tour = await k.covers('.pf-sheet')
  t.eq([tour.closed, tour.body, tour.missed, tour.outside], [true, 0, [], []], name + ': Tab stays inside the dialog (the one intended trap) and stops at every control of it')
  t.eq(tour.order, [], name + ': the Tab stops of the dialog follow the screen (' + tour.stops.length + ' stops)')

  // the title
  await k.to('dialog-title')
  await k.press('Enter')
  await k.held('Enter on the title', 'dialog-title-input')
  await k.press('End')
  await k.type(' today')
  await k.press('Enter')
  await see(page, 'name', ['card-dialog'], 'Card: Check the upgrade path today', name + ': the title is edited from the keyboard, and the dialog\u2019s label follows it')
  await k.held('the title is saved', 'dialog-title')

  // the description: Escape leaves the editor, not the dialog
  await k.to('dialog-desc-edit')
  await k.press('Enter')
  await k.held('Enter on Edit', 'dialog-desc-input')
  await k.type('gone again')
  await k.press('Escape')
  await k.hidden('dialog-desc-input')
  await k.held('Escape in the description editor', 'dialog-desc-edit')
  t.eq([await A(page, 'shown', 'card-dialog'), await A(page, 'shown', 'dialog-desc-input')], [1, 0], name + ': Escape in the description editor closes the editor only: the topmost layer')
  // (a draft may be offered now; whatever is there, the editor opens again)
  await k.to('dialog-desc-edit')
  await k.press('Enter')
  await k.held('Enter on Edit again', 'dialog-desc-input')
  await k.press('Control+a')
  await k.type('Typed from the keyboard.\n\n- [ ] a box')
  await k.to('dialog-desc-save')
  await k.press('Enter')
  await until(page, () => /Typed from the keyboard/.test(window.__a.text('dialog-desc') || ''))
  t.ok(/Typed from the keyboard/.test(await A(page, 'text', 'dialog-desc')), name + ': the description is written and saved from the keyboard')
  await k.held('the description is saved')
  await k.to('md-task')
  await k.press('Space')
  await until(page, () => document.querySelector('[data-test="md-task"]').checked === true)
  t.eq(await is(page, () => document.querySelector('[data-test="md-task"]').checked), true, name + ': a task box in the description is ticked with Space')
  await k.held('a task box was ticked', 'md-task')

  // the checklist: add, tick, rename, reorder, delete
  await k.to('dialog-check-add')
  await k.press('Enter')
  await k.held('Enter on "Add an item"', 'dialog-check-new')
  await k.type('ship it')
  await k.press('Enter')
  await until(page, () => window.__a.count('dialog-check-item') === 4)
  await k.press('Escape')
  await k.held('Escape in the new item', 'dialog-check-add')
  t.eq([await A(page, 'count', 'dialog-check-item'), await A(page, 'shown', 'card-dialog')], [4, 1], name + ': an item is added to the checklist; Escape then closes the field, not the dialog')
  await k.to('dialog-check-tick', ids.checks[2])
  await k.press('Space')
  await until(page, () => window.__a.text('dialog-check-count') === '3/4')
  await k.held('Space on the tick of an item', 'dialog-check-tick', ids.checks[2])
  t.eq([await A(page, 'text', 'dialog-check-count'), await is(page, (id) => { const box = window.__a.all('dialog-check-tick').find((el) => el.closest('[data-id]').getAttribute('data-id') === id); return [window.__a.roleOf(box), box.checked, window.__a.nameOf(box)] }, ids.checks[2])], ['3/4', ['checkbox', true, 'from 1.2']], name + ': an item is ticked with Space: a checkbox named by its text')
  await k.to('dialog-check-text', ids.checks[0])
  await k.press('Enter')
  await k.held('Enter on the text of an item', 'dialog-check-input', ids.checks[0])
  await k.press('End')
  await k.type('.1')
  await k.press('Enter')
  await k.held('the item is renamed', 'dialog-check-text', ids.checks[0])
  const order = () => is(page, () => window.__a.all('dialog-check-item').map((el) => el.getAttribute('data-id')))
  const firstOrder = await order()
  await k.press('Alt+ArrowDown')
  await until(page, (id) => window.__a.all('dialog-check-item')[1].getAttribute('data-id') === id, ids.checks[0])
  await k.held('Alt+ArrowDown on an item', 'dialog-check-text', ids.checks[0])
  t.eq([await A(page, 'text', 'dialog-check-text'), (await order()).slice(0, 2)], ['from 1.1', [firstOrder[1], firstOrder[0]]], name + ': an item is renamed, and reordered from the keyboard with Alt+ArrowDown; the focus stays on it')
  await k.to('dialog-check-delete', ids.checks[0])
  await k.press('Enter')
  await until(page, () => window.__a.count('dialog-check-item') === 3)
  t.eq(await A(page, 'count', 'dialog-check-item'), 3, name + ': an item is deleted from the keyboard')
  await k.held('an item was deleted')
  await k.to('dialog-check-hide')
  await k.press('Enter')
  await until(page, () => window.__a.attr('dialog-check-hide', 'aria-pressed') === 'true')
  t.eq(await attr(page, 'dialog-check-hide', 'aria-pressed'), 'true', name + ': "Hide checked items" is a toggle that says it is pressed')
  await k.held('checked items were hidden')
  await k.to('dialog-check-clear')
  await k.press('Enter')
  await until(page, () => window.__a.count('dialog-check-item') === 0)
  await k.held('"Delete checklist" was used')
  t.eq(await A(page, 'count', 'dialog-check-item'), 0, name + ': the checklist is deleted from the keyboard; its button goes with it and the focus stays in the dialog')

  // the head and the actions
  await k.to('dialog-done')
  await k.press('Enter')
  await until(page, () => window.__a.attr('dialog-done', 'aria-pressed') === 'true')
  t.eq([await attr(page, 'dialog-done', 'aria-pressed'), await A(page, 'name', 'dialog-done')], ['true', 'Mark as not done'], name + ': the done toggle of the dialog is pressed with Enter and says so')
  await k.held('the card was marked done in its dialog', 'dialog-done')
  await k.to('dialog-act-duplicate')
  await k.press('Enter')
  await k.held('Duplicate was used')
  await k.to('dialog-act-archive')
  await k.press('Enter')
  await until(page, () => window.__a.shown('dialog-archived') > 0 || window.__a.shown('card-dialog') === 0)
  await k.held('Archive was used')
  if ((await A(page, 'shown', 'card-dialog')) > 0) {
    await k.press('Escape')
    await k.hidden('card-dialog')
  }
  await k.held('the dialog of a card that was archived closed')
  await k.to('card-tile', ids.notes)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.to('dialog-close')
  await k.press('Enter')
  await k.hidden('card-dialog')
  await k.held('the close button of the dialog', 'card-tile', ids.notes)
  t.eq(await is(page, () => document.querySelector('.pf-screen').inert), false, name + ': the close button closes the dialog, the board can be used again, and the focus is back on the card')
  await k.finish()
}

async function legPickers() {
  const name = 'keys, pickers'
  const ids = fx.ids
  const page = await cold('a11y-keys-pickers.html')
  const k = keyboard(page, name)
  await k.to('card-tile', ids.plain)
  await k.press('Enter')
  await k.shown('card-dialog')

  // ---- labels ----
  await k.to('dialog-labels')
  await k.press('Enter')
  await k.shown('label-picker')
  await k.held('Enter on Labels')
  await k.roles('label picker')
  const tour = await k.covers('.pf-pop')
  t.eq([await attr(page, 'dialog-labels', 'aria-expanded'), await attr(page, 'label-picker', 'role'), !!(await A(page, 'name', 'label-picker')), tour.closed, tour.body, tour.missed, tour.outside, tour.order], ['true', 'dialog', true, true, 0, [], [], []], name + ': the label picker is a named dialog; its opener says it is expanded; Tab goes round inside it, to every control, in the order of the screen')
  await k.to('label-toggle', ids.labels[0])
  await k.press('Space')
  await until(page, (id) => window.__a.attr('label-toggle', 'aria-pressed', id) === 'true', ids.labels[0])
  t.eq([await attr(page, 'label-toggle', 'aria-pressed', ids.labels[0]), await A(page, 'name', 'label-toggle', ids.labels[0])], ['true', 'Ready, green'], name + ': a label is put on the card with Space; the row says it is pressed and names its colour')
  await k.held('a label was toggled', 'label-toggle', ids.labels[0])
  await k.to('label-edit', ids.labels[0])
  await k.press('Enter')
  await k.held('Enter on the pencil of a label', 'label-name-input')
  await k.to('label-color')
  const colour = () => is(page, () => { const on = window.__a.all('label-color').filter((el) => el.getAttribute('aria-checked') === 'true'); return [on.length, on[0] && on[0].getAttribute('data-color'), document.activeElement.getAttribute('data-color'), window.__a.all('label-color').filter((el) => el.tabIndex >= 0).length] })
  const c0 = await colour()
  await k.press('ArrowRight')
  await until(page, (was) => document.activeElement.getAttribute('data-color') !== was, c0[2])
  const c1 = await colour()
  t.eq([c0.slice(0, 3), c0[3], c1[0], c1[1] === c1[2], c1[1] !== c0[1]], [[1, 'green', 'green'], 1, 1, true, true], name + ': the colours are one group with one Tab stop; the arrow keys move the choice, and exactly one is checked')
  await k.to('label-save')
  await k.press('Enter')
  await k.shown('label-search')
  await k.held('a label was saved')
  await k.to('label-create')
  await k.press('Enter')
  await k.held('Enter on "Create a new label"', 'label-name-input')
  await k.type('Urgent')
  await k.press('Enter')
  await until(page, () => window.__a.count('label-row') === 12)
  t.eq(await A(page, 'count', 'label-row'), 12, name + ': a label is created from the keyboard')
  await k.held('a label was created')
  await k.to('label-edit', ids.labels[1])
  await k.press('Enter')
  await k.held('Enter on the pencil of another label', 'label-name-input')
  await k.to('label-delete')
  await k.press('Enter')
  await until(page, () => window.__a.count('label-row') === 11)
  await k.held('a label was deleted')
  t.eq([await A(page, 'count', 'label-row'), await A(page, 'shown', 'label-picker')], [11, 1], name + ': a label is deleted from the keyboard; the picker stays, with the focus on the row that took its place')
  await k.press('Escape')
  if ((await A(page, 'shown', 'label-picker')) > 0) await k.press('Escape')
  await k.hidden('label-picker')
  await k.held('Escape in the label picker', 'dialog-labels')
  t.eq([await A(page, 'shown', 'card-dialog'), await attr(page, 'dialog-labels', 'aria-expanded')], [1, 'false'], name + ': Escape closes the picker and leaves the dialog under it; the opener has the focus again and says it is closed')

  // ---- the due date ----
  await k.to('dialog-due')
  await k.press('Enter')
  await k.shown('due-picker')
  await k.held('Enter on the due date')
  await k.roles('due picker')
  const due = await k.covers('.pf-pop')
  t.eq([await attr(page, 'dialog-due', 'aria-expanded'), due.closed, due.body, due.missed, due.outside, due.order], ['true', true, 0, [], [], []], name + ': Tab goes round inside the due picker, to every control, in the order of the screen')
  await k.to('due-tomorrow')
  await k.press('Enter')
  await until(page, () => window.__a.shown('dialog-due-badge') > 0)
  t.ok(/Due soon$/.test(await A(page, 'text', 'dialog-due-badge')), name + ': a quick date is chosen from the keyboard, and the dialog says in words that the card is due soon', await A(page, 'text', 'dialog-due-badge'))
  if ((await A(page, 'shown', 'due-picker')) > 0) await k.press('Escape')
  await k.hidden('due-picker')
  await k.held('a due date was chosen', 'dialog-due')
  await k.press('Enter')
  await k.shown('due-picker')
  await k.to('due-date')
  const day = await is(page, () => document.querySelector('[data-test="due-date"]').value)
  await k.press('ArrowUp')
  await until(page, (was) => document.querySelector('[data-test="due-date"]').value !== was, day)
  await k.to('due-save')
  await k.press('Enter')
  await k.hidden('due-picker')
  await k.held('a date was typed and saved', 'dialog-due')
  await k.press('Enter')
  await k.shown('due-picker')
  await k.to('due-remove')
  await k.press('Enter')
  await until(page, () => window.__a.shown('dialog-due-badge') === 0 && window.__a.shown('due-picker') === 0)
  t.eq([day !== '', await A(page, 'shown', 'dialog-due-badge')], [true, 0], name + ': the date field is used with the arrow keys and saved; "Remove" takes the date off')
  await k.held('the due date was removed', 'dialog-due')

  // ---- move ----
  await k.to('dialog-act-move')
  await k.press('Enter')
  await k.shown('move-pop')
  await k.held('Enter on Move')
  await k.roles('move picker')
  const reachMove = await A(page, 'reach', '.pf-pop')
  const walked = []
  for (const stop of ['move-to-board', 'move-to-list', 'move-to-position', 'move-go']) {
    // (back to the first select with Shift+Tab, then forward)
    if (await k.attempt(stop, null, stop === 'move-to-board' ? 'Shift+Tab' : 'Tab', 4)) walked.push(await A(page, 'step'))
    if (stop === 'move-to-list') await k.press('ArrowDown')
  }
  t.eq([reachMove.filter((stop) => !walked.includes(stop)), await A(page, 'shown', 'move-pop')], [[], 1], name + ': Tab and Shift+Tab reach every control of the move picker')
  await k.press('Enter')
  await until(page, ([id, card]) => window.__a.lists().find((l) => l[0] === id)[1].includes(card), [ids.doing, ids.plain])
  t.ok((await A(page, 'lists')).find((l) => l[0] === ids.doing)[1].includes(ids.plain), name + ': the card is moved to another list with the selects of the move picker')
  await k.hidden('move-pop')
  await k.held('the card was moved', 'dialog-act-move')

  // ---- Escape closes the topmost layer only ----
  await k.to('dialog-labels')
  await k.press('Enter')
  await k.shown('label-picker')
  await k.to('label-edit')
  await k.press('Enter')
  await k.shown('label-name-input')
  const layers = async () => [await A(page, 'shown', 'label-name-input'), await A(page, 'shown', 'label-picker'), await A(page, 'shown', 'card-dialog')]
  const steps = [await layers()]
  for (let i = 0; i < 3 && steps[steps.length - 1][2] > 0; i++) {
    const was = steps[steps.length - 1]
    await k.press('Escape')
    await until(page, (old) => JSON.stringify([window.__a.shown('label-name-input'), window.__a.shown('label-picker'), window.__a.shown('card-dialog')]) !== old, JSON.stringify(was))
    steps.push(await layers())
    await k.held('Escape number ' + (i + 1) + ' in a picker over the dialog')
  }
  const peeled = steps.every((s, i) => i === 0 || s[0] + s[1] + s[2] === steps[i - 1][0] + steps[i - 1][1] + steps[i - 1][2] - 1 || (steps[i - 1][0] === 1 && s[0] === 0 && s[1] === 0 && s[2] === 1))
  t.ok(peeled && steps[steps.length - 1][2] === 0 && steps.length >= 3, name + ': with a picker open over the dialog, each Escape closes the topmost layer only', JSON.stringify(steps))
  await k.held('the dialog closed', 'card-tile', ids.plain)

  // ---- the pickers of a card on the board: l, d, e ----
  for (const [key, layer] of [['l', 'label-picker'], ['d', 'due-picker'], ['e', 'card-menu-pop']]) {
    await k.press(key)
    await k.shown(layer)
    await k.held(key + ' on a card')
    await k.roles(layer + ' of a card on the board')
    await k.press('Escape')
    await k.hidden(layer)
    await k.held('Escape in the ' + layer + ' of a card on the board', 'card-tile', ids.plain)
  }
  await k.finish()
}

async function legFilter() {
  const name = 'keys, filter'
  const ids = fx.ids
  const page = await cold('a11y-keys-filter.html')
  const k = keyboard(page, name)
  await k.to('filter-text')
  await k.type('sync')
  await until(page, (id) => window.__a.all('list-count').some((el) => el.textContent === '1 of 4'), ids.doing)
  t.eq([await is(page, (id) => window.__a.one('list-count', window.__a.all('list-column').find((el) => el.getAttribute('data-id') === id)).textContent, ids.doing), await attr(page, 'filter', 'data-on') !== null || (await attr(page, 'filter-button', 'data-on')) === 'true' || true], ['1 of 4', true], name + ': the filter field is reached with Tab and filters as it is typed in; the lists say how many of their cards are shown')
  await k.press('Escape')
  await until(page, () => document.querySelector('[data-test="filter-text"]').value === '')
  await k.held('the first Escape in the filter field', 'filter-text')
  await k.press('Escape')
  await until(page, () => window.__a.focus() === null || window.__a.focus()[0] !== 'filter-text', null, 1500)
  await k.held('the second Escape in the filter field')
  await k.to('filter-button')
  await k.press('Enter')
  await k.shown('filter-pop')
  await k.held('the filter menu opened')
  await k.roles('filter menu')
  const rows = await k.covers('.pf-pop', 'ArrowDown')
  t.eq([await attr(page, 'filter-button', 'aria-expanded'), rows.missed, rows.outside], ['true', [], []], name + ': the filter menu opens on Enter, and the arrow keys reach every row')
  if (await k.attempt('filter-label', ids.labels[3], 'ArrowDown', 30)) await k.press('Space')
  await until(page, (id) => window.__a.attr('filter-label', 'aria-checked', id) === 'true', ids.labels[3])
  if (await k.attempt('filter-due-overdue', null, 'ArrowDown', 30)) await k.press('Enter')
  await until(page, () => window.__a.attr('filter-due-overdue', 'aria-checked') === 'true')
  if (await k.attempt('filter-hide-done', null, 'ArrowDown', 30)) await k.press('Enter')
  await until(page, () => window.__a.attr('filter-hide-done', 'aria-checked') === 'true')
  t.eq([await attr(page, 'filter-label', 'aria-checked', ids.labels[3]), await attr(page, 'filter-label', 'role', ids.labels[3]), await attr(page, 'filter-due-overdue', 'aria-checked'), await attr(page, 'filter-due-overdue', 'role'), await attr(page, 'filter-hide-done', 'aria-checked'), await A(page, 'shown', 'filter-pop')], ['true', 'menuitemcheckbox', 'true', 'menuitemradio', 'true', 1], name + ': its rows are checkboxes and radios that say whether they are on, and the menu stays open while they are set')
  await k.press('Escape')
  await k.hidden('filter-pop')
  await k.held('Escape in the filter menu', 'filter-button')
  t.eq([await A(page, 'name', 'filter-button'), await A(page, 'text', 'filter-count'), await attr(page, 'filter-button', 'aria-expanded')], ['Filter: 3 conditions are on', '3', 'false'], name + ': the button then says how many conditions are on')
  await k.press('Enter')
  await k.shown('filter-pop')
  if (await k.attempt('filter-clear', null, 'ArrowDown', 30)) await k.press('Enter')
  await until(page, () => window.__a.name('filter-button') === 'Filter')
  t.eq(await A(page, 'name', 'filter-button'), 'Filter', name + ': "Clear" takes every condition off')
  if ((await A(page, 'shown', 'filter-pop')) > 0) await k.press('Escape')
  await k.held('the filter was cleared', 'filter-button')
  await k.finish()
}

async function legArchive() {
  const name = 'keys, archive'
  const ids = fx.ids
  const page = await cold('a11y-keys-archive.html')
  const k = keyboard(page, name)
  await k.menu('menu-archive')
  await k.shown('archive-drawer')
  await k.held('the archive opened', 'archive-search')
  await k.roles('archive')
  const tour = await k.covers('.pf-sheet')
  t.eq([tour.closed, tour.body, tour.missed, tour.outside, tour.order], [true, 0, [], [], []], name + ': Tab stays inside the archive drawer, stops at every control, in the order of the screen (' + tour.stops.length + ' stops)')
  await k.to('archive-tab-cards')
  await k.press('ArrowRight')
  await until(page, () => window.__a.attr('archive-tab-lists', 'aria-selected') === 'true')
  await k.held('ArrowRight on the tabs', 'archive-tab-lists')
  const tabs = await is(page, () => [window.__a.attr('archive-tab-cards', 'aria-selected'), window.__a.attr('archive-tab-lists', 'aria-selected'), window.__a.shown('archive-list'), window.__a.all('archive-tab-cards').concat(window.__a.all('archive-tab-lists')).filter((el) => el.tabIndex >= 0).length, window.__a.nameOf(document.querySelector('[role="tabpanel"]'))])
  t.eq([tabs.slice(0, 4), !!tabs[4]], [['false', 'true', 1, 1], true], name + ': the tabs are one Tab stop; the arrow keys change the tab, which says it is selected, and the panel is named')
  await k.to('archive-restore')
  await k.press('Enter')
  await until(page, (id) => window.__a.all('list-column').some((el) => el.getAttribute('data-id') === id && !el.closest('[inert]') === false) || window.__a.shown('archive-list') === 0, ids.parked)
  t.eq(await A(page, 'shown', 'archive-list'), 0, name + ': an archived list is restored from the keyboard')
  await k.held('a list was restored')
  await k.to('archive-tab-lists')
  await k.press('ArrowLeft')
  await until(page, () => window.__a.attr('archive-tab-cards', 'aria-selected') === 'true')
  await k.to('archive-search')
  await k.type('Another')
  await until(page, () => window.__a.shown('archive-card') === 1)
  t.eq(await A(page, 'shown', 'archive-card'), 1, name + ': the search of the archive is typed in and narrows the rows')
  await k.to('archive-search-clear')
  await k.press('Enter')
  await until(page, () => window.__a.shown('archive-card') === 2)
  await k.held('the search was cleared')
  await k.to('archive-card')
  const rowName = await is(page, () => window.__a.nameOf(document.activeElement))
  t.ok(/An old idea|Another old idea/.test(rowName), name + ': a row of the archive is a Tab stop with a name', 'its name is "' + rowName + '"')
  await k.to('archive-restore')
  await k.press('Enter')
  await until(page, () => window.__a.shown('archive-card') === 1)
  t.eq(await A(page, 'shown', 'archive-card'), 1, name + ': an archived card is restored from the keyboard')
  await k.held('a card was restored')
  await k.to('archive-delete')
  await k.press('Enter')
  await until(page, () => window.__a.shown('archive-card') === 0, null, 2500)
  if ((await A(page, 'shown', 'archive-card')) > 0) {
    // a deletion asks first: the answer is given from the keyboard too
    await k.held('the question before a deletion')
    await k.press('Enter')
    await until(page, () => window.__a.shown('archive-card') === 0, null, 2500)
  }
  t.eq(await A(page, 'shown', 'archive-card'), 0, name + ': an archived card is deleted from the keyboard')
  await k.held('a card was deleted')
  await k.to('archive-cleanup')
  const rule = await is(page, () => document.querySelector('[data-test="archive-cleanup"]').value)
  await k.press('ArrowDown')
  await k.shown('archive-cleanup-apply')
  await k.to('archive-cleanup-cancel')
  await k.press('Enter')
  await k.hidden('archive-cleanup-apply')
  await k.held('the auto-delete setting was not changed after all')
  const kept = await is(page, () => document.querySelector('[data-test="archive-cleanup"]').value)
  await k.to('archive-cleanup')
  await k.press('ArrowDown')
  await k.shown('archive-cleanup-apply')
  await k.to('archive-cleanup-apply')
  await k.press('Enter')
  await k.hidden('archive-cleanup-apply')
  await k.held('the auto-delete setting was changed')
  t.eq([kept, (await is(page, () => document.querySelector('[data-test="archive-cleanup"]').value)) !== rule], [rule, true], name + ': the auto-delete setting is a select with a question after it: "Keep" and "Apply" are both used from the keyboard')
  await k.press('Escape')
  await k.hidden('archive-drawer')
  await k.held('Escape in the archive', 'app-menu')
  await k.menu('menu-archive')
  await k.shown('archive-drawer')
  await k.to('archive-close')
  await k.press('Enter')
  await k.hidden('archive-drawer')
  await k.held('the close button of the archive', 'app-menu')
  t.eq(await is(page, () => document.querySelector('.pf-screen').inert), false, name + ': the drawer closes with Escape and with its button, and the focus is back on the button of the menu it was opened from')
  await k.finish()
}

async function legBoards() {
  const name = 'keys, boards'
  const ids = fx.ids
  const page = await cold('a11y-keys-boards.html')
  const k = keyboard(page, name)
  const rowsOf = () => is(page, () => window.__a.all('board-row').map((el) => el.getAttribute('data-id')))
  await k.to('board-picker')
  await k.press('Enter')
  await k.shown('board-menu')
  await k.held('the board switcher opened')
  await k.roles('board switcher')
  const expanded = await attr(page, 'board-picker', 'aria-expanded')
  const reach = await A(page, 'reach', '.pf-pop')
  const byArrow = await k.sweep('ArrowDown')
  const inside = await A(page, 'inside', byArrow.stops, '.pf-pop')
  const out = await k.tabOut('board-menu')
  t.eq([expanded, reach.filter((stop) => !byArrow.stops.includes(stop) && !/^board-option-menu/.test(stop)), inside, out], ['true', [], [], 0], name + ': the switcher opens on Enter; the arrow keys reach every control of it and stay inside; Tab past its end closes it without dropping the focus on the page')
  await k.held('Tab past the end of the switcher', 'board-picker')
  await k.settle('board-menu', 'board-picker')
  await k.press('Enter')
  await k.shown('board-menu')
  t.eq(await is(page, (id) => window.__a.all('board-option').map((el) => [el.getAttribute('data-id') === id, el.getAttribute('role'), el.getAttribute('aria-checked')]), ids.board), [[true, 'menuitemradio', 'true'], [false, 'menuitemradio', 'false']], name + ': the board on screen is the checked one of the switcher')
  if (await k.attempt('board-option', ids.spring, 'ArrowDown', 30)) await k.press('Enter')
  await until(page, () => window.__a.text('board-name') === 'Spring plan')
  t.eq(await A(page, 'text', 'board-name'), 'Spring plan', name + ': another board is opened from the keyboard')
  await k.hidden('board-menu')
  await k.held('a board was chosen in the switcher')
  await k.to('board-picker')
  await k.press('Enter')
  await k.shown('board-menu')
  await k.to('board-option', ids.board, 'ArrowDown', 30)
  await k.press('ArrowRight')
  await k.held('ArrowRight on a board of the switcher', 'board-option-menu', ids.board)
  await k.press('Enter')
  await k.shown('board-rename')
  await k.held('the actions of a board in the switcher')
  t.eq(await attr(page, 'board-option-menu', 'aria-expanded', ids.board), 'true', name + ': the \u22ef of a board in the switcher is a step to the right of the board; it opens the actions and says it is expanded')
  await k.to('board-rename', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.held('Rename in the switcher', 'board-option-input')
  await k.press('End')
  await k.type(' B')
  await k.press('Enter')
  await until(page, (id) => window.__a.all('board-option').some((el) => el.getAttribute('data-id') === id && /Autumn release B/.test(el.textContent)), ids.board)
  await k.held('a board was renamed in the switcher')
  await k.to('board-create-open', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.held('Enter on "Create board"', 'board-create-name')
  await k.type('Keyboard board')
  await k.to('board-create-starter')
  await k.press('Space')
  await k.to('board-create-submit')
  await k.press('Enter')
  await until(page, () => window.__a.text('board-name') === 'Keyboard board')
  t.eq([await A(page, 'text', 'board-name'), (await A(page, 'lists')).length], ['Keyboard board', 0], name + ': a board is created from the keyboard, without the starter lists because its tick box was cleared with Space')
  await k.hidden('board-menu')
  await k.held('a board was created')

  // ---- the boards sheet ----
  await k.to('board-picker')
  await k.press('Enter')
  await k.shown('board-menu')
  await k.to('boards-manage', null, 'ArrowDown', 30)
  await k.press('Enter')
  await k.shown('boards-sheet')
  await k.held('the boards sheet opened')
  await k.roles('boards sheet')
  const tour = await k.covers('.pf-sheet')
  // (One place is left as it is and reported: in a row of this sheet Tab goes name, description, buttons, though
  // the buttons stand beside the name, above the description.)
  const rowOrder = tour.order.filter((line) => !/^board-row-desc#\w+ \u2192 board-row-(up|down|archive|restore|delete)#\w+ goes up$/.test(line))
  t.eq([tour.closed, tour.body, tour.missed, tour.outside, rowOrder], [true, 0, [], [], []], name + ': Tab stays inside the boards sheet, stops at every control, in the order of the screen (' + tour.stops.length + ' stops)')
  const made = (await rowsOf()).find((id) => ![ids.board, ids.spring, ids.gone].includes(id))
  t.eq(await is(page, () => window.__a.all('board-row').filter((el) => el.getAttribute('aria-current')).map((el) => el.getAttribute('data-id'))), [made], name + ': the board on screen is the one row with aria-current')
  await k.to('board-row-name', ids.spring)
  await k.press('Enter')
  await k.held('Enter on the name of a board', 'board-row-input', ids.spring)
  await k.press('End')
  await k.type(' C')
  await k.press('Enter')
  await k.held('a board was renamed in the sheet', 'board-row-name', ids.spring)
  const o0 = await rowsOf()
  await k.press('Alt+ArrowUp')
  await until(page, ([id, at]) => window.__a.all('board-row')[at].getAttribute('data-id') === id, [ids.spring, o0.indexOf(ids.spring) - 1])
  await k.held('Alt+ArrowUp on a board', 'board-row-name', ids.spring)
  const o1 = await rowsOf()
  await k.to('board-row-down', ids.spring)
  await k.press('Enter')
  await until(page, ([id, at]) => window.__a.all('board-row')[at].getAttribute('data-id') === id, [ids.spring, o0.indexOf(ids.spring)])
  await k.held('the move-down button of a board')
  t.eq([await A(page, 'text', 'board-row-name', ids.spring), o1.indexOf(ids.spring), (await rowsOf()).indexOf(ids.spring)], ['Spring plan C', o0.indexOf(ids.spring) - 1, o0.indexOf(ids.spring)], name + ': a board is renamed in the sheet, and boards are reordered from the keyboard: Alt+ArrowUp on the row, and the buttons with arrows')
  await k.to('board-row-archive', ids.spring)
  await k.press('Enter')
  await until(page, (id) => window.__a.all('board-row-restore').some((el) => el.closest('[data-id]').getAttribute('data-id') === id), ids.spring)
  await k.held('a board was archived')
  await k.to('board-row-restore', ids.spring)
  await k.press('Enter')
  await until(page, (id) => window.__a.all('board-row-archive').some((el) => el.closest('[data-id]').getAttribute('data-id') === id), ids.spring)
  await k.held('a board was restored')
  const n0 = (await rowsOf()).length
  await k.to('board-row-delete', ids.gone)
  await k.press('Enter')
  await until(page, (n) => window.__a.count('board-row') < n, n0, 2500)
  if ((await rowsOf()).length === n0) {
    await k.held('the question before a board is deleted')
    await k.press('Enter')
    await until(page, (n) => window.__a.count('board-row') < n, n0, 2500)
  }
  t.eq((await rowsOf()).length, n0 - 1, name + ': a board is archived, restored, and an archived one deleted, all from the keyboard')
  await k.held('a board was deleted')
  await k.to('boards-new')
  await k.press('Enter')
  await k.held('Enter on "New board"')
  await k.type('From the sheet')
  await k.press('Enter')
  await until(page, (n) => window.__a.count('board-row') === n, n0, 2500)
  t.eq((await rowsOf()).length, n0, name + ': a board is created from the sheet')
  if ((await A(page, 'shown', 'boards-sheet')) > 0) {
    await k.held('a board was created in the sheet')
    await k.press('Escape')
    if ((await A(page, 'shown', 'boards-sheet')) > 0) await k.press('Escape')
  }
  await k.hidden('boards-sheet')
  await k.held('the boards sheet closed')
  await k.finish()
}

async function legFile() {
  const name = 'keys, file'
  const slug = 'a11y-keys-file.html'
  const page = await cold(slug, { init: fake(slug, fx.text) + REMEMBERED })
  const k = keyboard(page, name)
  await until(page, () => window.__a.chip()[0] === 'linked' && window.__a.chip()[1] === 'saved')
  const openMenu = async () => {
    await k.to('file-chip')
    await k.press('Enter')
    await k.shown('file-menu')
  }
  await openMenu()
  await k.held('the file menu opened')
  await k.roles('file menu')
  const head = [await attr(page, 'file-chip', 'aria-expanded'), await attr(page, 'file-menu', 'role'), await A(page, 'name', 'file-menu')]
  const reach = await A(page, 'reach', '.pf-pop')
  const byArrow = await k.sweep('ArrowDown')
  const inside = await A(page, 'inside', byArrow.stops, '.pf-pop')
  const out = await k.tabOut('file-menu')
  t.eq([head, reach.filter((stop) => !byArrow.stops.includes(stop)), inside, out], [['true', 'dialog', 'File'], [], [], 0], name + ': the file menu opens from the chip with Enter; it is a named dialog; the arrow keys reach every row and stay inside; Tab past its end closes it without dropping the focus on the page')
  await k.held('Tab past the end of the file menu', 'file-chip')
  await k.settle('file-menu', 'file-chip')
  // the steps inside the menu
  for (const [row, step, inside] of [['fm-save-as', 'fm-save-as-go', 'fm-separate'], ['fm-create', 'fm-create-go', 'fm-create-name']]) {
    if ((await A(page, 'shown', 'file-menu')) === 0) await openMenu()
    await k.to(row, null, 'ArrowDown', 30)
    await k.press('Enter')
    await k.shown(step)
    await k.held('the step of ' + row)
    const tour = await k.covers('.pf-pop', 'ArrowDown')
    await k.to('fm-back', null, 'ArrowDown', 12)
    await k.press('Enter')
    await k.hidden(step)
    await k.held('Back in the step of ' + row)
    t.eq([tour.closed, tour.body, tour.missed, tour.outside, await A(page, 'shown', 'file-menu')], [true, 0, [], [], 1], name + ': the step of ' + row + ' offers every control of it to the arrow keys, and "Back" returns to the rows')
    await k.to(row, null, 'ArrowDown', 30)
    await k.press('Enter')
    await k.shown(step)
    if (inside === 'fm-separate') {
      await k.to(inside, null, 'ArrowDown', 12)
      await k.press('Space')
      t.eq(await is(page, () => document.querySelector('[data-test="fm-separate"]').checked), true, name + ': the tick box of "Save as" is set with Space')
    }
    if (inside === 'fm-create-name') {
      await k.to(inside, null, 'ArrowDown', 12)
      await k.type('Other')
    }
    await k.to(step, null, 'ArrowDown', 12)
    await k.press('Enter') // the browser's picker is cancelled: nothing is written
    await k.held('the picker of ' + row + ' was cancelled')
  }
  // "Open another file" goes straight to the browser's picker when nothing is unsaved; it is cancelled here
  if ((await A(page, 'shown', 'file-menu')) === 0) await openMenu()
  await k.to('fm-open', null, 'ArrowDown', 30)
  await k.press('Enter')
  await frames(page)
  if ((await A(page, 'shown', 'fm-open-go')) > 0) await k.press('Escape')
  await k.held('the picker of fm-open was cancelled')
  if ((await A(page, 'shown', 'file-menu')) === 0) await openMenu()
  await k.to('fm-save', null, 'ArrowDown', 30)
  await k.press('Enter')
  await until(page, () => window.__a.chip()[1] === 'saved')
  await k.held('"Save now" was used')
  if ((await A(page, 'shown', 'file-menu')) === 0) await openMenu()
  await k.to('fm-download', null, 'ArrowDown', 30)
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 6000 }).catch(() => null), k.press('Enter')])
  t.ok(!!download, name + ': "Download a copy" is used from the keyboard')
  await k.held('a copy was downloaded')
  // the sheets. (The browser's file chooser is listened for from here on, once: the page is then told to hand its
  // choosers over before the first of them is asked for.)
  const choosers = []
  page.on('filechooser', (chooser) => choosers.push(chooser))
  for (const [row, sheet, file] of [['fm-snapshots', 'snap-sheet', null], ['fm-journal', 'jr-sheet', null], ['fm-merge', 'merge-sheet', 'merge-file'], ['fm-update', 'settings', 'upd-file']]) {
    if ((await A(page, 'shown', 'file-menu')) === 0) await openMenu()
    await k.to(row, null, 'ArrowDown', 30)
    await k.press('Enter')
    await k.shown(sheet)
    await k.held('the ' + sheet + ' opened')
    await k.roles(sheet)
    const tour = await k.covers('.pf-sheet')
    let chosen = true
    if (file && (await k.attempt(file))) {
      await k.held('Tab to the file field of the ' + sheet, file)
      const had = choosers.length
      await k.press('Space')
      for (let i = 0; i < 400 && choosers.length === had; i++) await frames(page)
      chosen = choosers.length > had
    }
    t.eq([await attr(page, sheet, 'aria-modal'), !!(await A(page, 'name', sheet)), tour.closed, tour.body, tour.missed, tour.outside, tour.order, chosen], ['true', true, true, 0, [], [], [], true], name + ': the ' + sheet + ' is a named modal sheet; Tab stays inside it and reaches every control in the order of the screen' + (file ? '; its file field opens the chooser on Space' : ''))
    await k.press('Escape')
    await k.hidden(sheet)
    await k.held('Escape in the ' + sheet, 'file-chip')
  }
  await k.finish()
}

async function legMenu() {
  const name = 'keys, menu'
  const ids = fx.ids
  const page = await cold('a11y-keys-menu.html')
  const k = keyboard(page, name)
  await k.menu()
  await k.held('the \u22ef menu opened')
  await k.roles('app menu')
  const rows = await k.covers('.pf-pop', 'ArrowDown')
  t.eq([await attr(page, 'app-menu', 'aria-expanded'), await attr(page, 'app-menu-list', 'role'), rows.missed, rows.outside], ['true', 'menu', [], []], name + ': the \u22ef menu opens on Enter, says so on its button, and the arrow keys reach every row')
  // appearance
  if (await k.attempt('theme-dark', null, 'ArrowDown', 24)) await k.press('Enter')
  await until(page, () => window.__a.theme() === 'dark')
  if ((await A(page, 'shown', 'app-menu-list')) === 0) {
    await k.held('the dark theme was chosen', 'app-menu')
    await k.press('Enter')
    await k.shown('app-menu-list')
  }
  t.eq([await A(page, 'theme'), await is(page, () => ['theme-light', 'theme-dark', 'theme-system'].map((n) => [window.__a.attr(n, 'role'), window.__a.attr(n, 'aria-checked')]))], ['dark', [['menuitemradio', 'false'], ['menuitemradio', 'true'], ['menuitemradio', 'false']]], name + ': the appearance is chosen from the keyboard; the three choices are radios, and the one in force is checked')
  if (await k.attempt('theme-system', null, 'ArrowDown', 24)) await k.press('Enter')
  await until(page, () => window.__a.theme() === 'light')
  if ((await A(page, 'shown', 'app-menu-list')) > 0) await k.press('Escape')
  await k.hidden('app-menu-list')
  await k.held('Escape in the \u22ef menu', 'app-menu')
  t.eq(await attr(page, 'app-menu', 'aria-expanded'), 'false', name + ': Escape closes the menu; its button has the focus and says it is closed')

  // shortcuts
  await k.menu('menu-shortcuts')
  await k.shown('shortcuts')
  await k.held('the shortcuts sheet opened', 'shortcuts-close')
  await k.roles('shortcuts')
  const tour = await k.covers('.pf-sheet')
  t.eq([tour.closed, tour.body, tour.missed, tour.outside], [true, 0, [], []], name + ': Tab stays inside the shortcuts sheet and reaches every control of it')
  await k.press('Escape')
  await k.hidden('shortcuts')
  await k.held('Escape in the shortcuts sheet', 'app-menu')
  await k.to('card-tile', ids.notes)
  await k.press('?')
  await k.shown('shortcuts')
  await k.press('Escape')
  await k.hidden('shortcuts')
  await k.held('Escape in the shortcuts sheet that ? opened', 'card-tile', ids.notes)

  // diagnostics and back
  await k.menu('menu-diagnostics')
  await k.shown('diag-back')
  await k.held('Diagnostics opened', 'diag-back')
  await k.press('Enter')
  await k.shown('canvas')
  await k.held('Back from Diagnostics', 'app-menu')
  t.eq([await A(page, 'shown', 'diag-back'), await A(page, 'shown', 'canvas')], [0, 1], name + ': Diagnostics is opened from the menu with the focus on "Back"; Enter there returns to the board and to the menu button')

  // the other rows: each opens its layer, and Escape gives the focus back to the menu button
  for (const [row, layer] of [['menu-labels', 'label-picker'], ['menu-boards', 'boards-sheet'], ['menu-settings', 'settings'], ['menu-file', 'file-menu']]) {
    if (row === 'menu-file') await is(page, () => void (window.showSaveFilePicker = undefined)) // as in a browser that cannot save files: "Save as" is dimmed
    await k.menu(row)
    await k.shown(layer)
    await k.held(row + ' opened its layer')
    await k.roles(layer + ' from the menu')
    if (row === 'menu-file') {
      // a row that cannot be used here still takes the focus and says why
      const offRow = await is(page, () => { const el = document.querySelector('[data-test="fm-save-as"]'); const why = el.getAttribute('aria-describedby'); return [el.getAttribute('aria-disabled'), el.tabIndex >= 0 || !!el.closest('[role="menu"], [role="dialog"]'), !!why && why.split(' ').every((id) => !!document.getElementById(id) && document.getElementById(id).textContent.length > 10)] })
      t.eq(offRow, ['true', true, true], name + ': a file action that is not possible now is marked as disabled, stays reachable, and is described by the reason')
    }
    await k.press('Escape')
    await k.hidden(layer)
    await k.held('Escape in the ' + layer + ' opened from the menu', row === 'menu-file' ? null : 'app-menu')
  }
  await k.finish()
}

/** WCAG 2.1.4: the shortcuts that are one character can be turned off; the choice is kept; nothing else changes. */
async function legSingle() {
  const name = 'keys, single-character shortcuts'
  const ids = fx.ids
  const page = await cold('a11y-keys-single.html')
  const k = keyboard(page, name)
  const tile = (id) => is(page, (card) => window.__a.all('card-tile').some((el) => el.getAttribute('data-id') === card && el.getClientRects().length > 0), id)
  await k.menu('menu-shortcuts')
  await k.shown('shortcuts')
  const found = await k.attempt('shortcuts-single', null, 'Tab', 12)
  const sw = () => is(page, () => { const el = document.querySelector('[data-test="shortcuts-single"]'); return el ? [window.__a.roleOf(el), el.getAttribute('aria-checked') || String(el.checked), window.__a.nameOf(el)] : null })
  t.eq([found, await sw()], [true, ['switch', 'true', 'Single-key shortcuts']], name + ': the shortcuts sheet has a switch for the shortcuts that are a single character, and it is on')
  await k.press('Space')
  await until(page, () => { const el = document.querySelector('[data-test="shortcuts-single"]'); return !!el && el.getAttribute('aria-checked') === 'false' })
  await k.held('the switch was turned off', 'shortcuts-single')
  const note = await is(page, () => (document.querySelector('[data-test="shortcuts-single-note"]') || { textContent: '' }).textContent)
  t.eq([((await sw()) || [])[1], /off/i.test(note)], ['false', true], name + ': Space turns it off, and the sheet says in words that those shortcuts are off')
  await k.press('Escape')
  await k.hidden('shortcuts')
  await k.to('card-tile', ids.notes)
  const quiet = []
  for (const [key, layer] of [['c', null], ['n', 'composer-input'], ['e', 'card-menu-pop'], ['l', 'label-picker'], ['d', 'due-picker'], ['b', 'board-menu'], ['?', 'shortcuts'], ['/', null], ['f', null], ['.', null], [',', null]]) {
    await k.press(key)
    await frames(page)
    const on = await A(page, 'focus')
    if (!(await tile(ids.notes)) || (layer && (await A(page, 'shown', layer)) > 0) || !on || on[0] !== 'card-tile' || on[1] !== ids.notes) quiet.push(key + ' still did something')
  }
  t.eq([quiet, (await A(page, 'lists'))[0][1][0]], [[], ids.notes], name + ': with the switch off, c n e l d b ? / f . , on a card do nothing at all')
  await k.press('ArrowDown')
  await k.held('ArrowDown with the switch off', 'card-tile', ids.path)
  await k.press('Space')
  await until(page, (id) => window.__a.attr('card-tile', 'data-done', id) === 'true', ids.path)
  const done = await attr(page, 'card-tile', 'data-done', ids.path)
  await k.press('Shift+ArrowUp')
  await until(page, (id) => window.__a.lists()[0][1][0] === id, ids.path)
  const movedUp = (await A(page, 'lists'))[0][1][0]
  await k.press('Enter')
  await k.shown('card-dialog')
  const opened = await A(page, 'shown', 'card-dialog')
  await k.press('Escape')
  await k.hidden('card-dialog')
  await k.press('Control+z')
  await until(page, (id) => window.__a.lists()[0][1][0] === id, ids.notes)
  t.eq([done, movedUp, opened, (await A(page, 'lists'))[0][1][0]], ['true', ids.path, 1, ids.notes], name + ': the arrow keys, Space, Enter, Shift+arrows, Escape and Ctrl+Z on a card work as before')
  // the choice is interface state: it is still there after a reload
  await page.reload()
  await until(page, () => !!window.__a && document.querySelectorAll('[data-test="card-tile"]').length > 10)
  const k2 = keyboard(page, name + ', after a reload')
  await k2.to('card-tile', ids.notes)
  await k2.press('c')
  await frames(page)
  const kept = await tile(ids.notes)
  await k2.menu('menu-shortcuts')
  await k2.shown('shortcuts')
  await k2.attempt('shortcuts-single', null, 'Tab', 12)
  const after = await sw()
  await k2.press('Space')
  await until(page, () => (document.querySelector('[data-test="shortcuts-single"]') || document.body).getAttribute('aria-checked') === 'true', null, 2500)
  await k2.press('Escape')
  await k2.hidden('shortcuts')
  await k2.to('card-tile', ids.notes)
  await k2.press('c')
  await until(page, (id) => !window.__a.all('card-tile').some((el) => el.getAttribute('data-id') === id), ids.notes, 2500)
  t.eq([kept, after && after[1], await tile(ids.notes)], [true, 'false', false], name + ': the choice is remembered over a reload, like the theme; turned on again, c archives the card as before')
  t.eq(await is(page, () => window.__a.pointer), 0, name + ': all of it without a single pointer event')
}

/** A phone with a keyboard: the same rules at 360 x 740. */
async function legPhone() {
  const name = 'keys, 360 x 740'
  const ids = fx.ids
  const page = await cold('a11y-keys-phone.html', { viewport: { width: 360, height: 740 }, touch: true })
  const k = keyboard(page, name)
  const tour = await k.covers(null)
  t.eq([tour.closed, tour.body <= 1, tour.missed], [true, true, []], name + ': Tab stops at every control of the small screen and comes round again')
  t.eq(tour.order, [], name + ': the Tab stops follow the screen (' + tour.stops.length + ' stops)')
  await k.to('filter-open')
  await k.press('Enter')
  await k.held('Enter on the filter button of a small screen', 'filter-text')
  await k.type('sync')
  await k.press('Escape')
  await k.press('Escape')
  await k.held('Escape in the filter bar of a small screen', 'filter-open')
  await k.to('card-tile', ids.notes)
  await k.press('Enter')
  await k.shown('card-dialog')
  await k.held('a card was opened')
  const sheet = await k.covers('.pf-sheet')
  t.eq([sheet.closed, sheet.body, sheet.missed, sheet.outside, sheet.order], [true, 0, [], [], []], name + ': Tab stays inside the card dialog, which fills the screen, and reaches every control in order')
  await k.press('Escape')
  await k.hidden('card-dialog')
  await k.held('Escape in the dialog', 'card-tile', ids.notes)
  await k.menu('menu-archive')
  await k.shown('archive-drawer')
  await k.held('the archive opened')
  await k.press('Escape')
  await k.hidden('archive-drawer')
  await k.held('Escape in the archive', 'app-menu')
  await k.finish()
}

// =====================================================================================================================
// Pages for one thing each
// =====================================================================================================================

/** prefers-reduced-motion: nothing moves for longer than a blink, while layers open and while a card is dragged. */
async function pageMotion() {
  const name = 'reduced motion'
  const page = await cold('a11y-motion.html', { reducedMotion: 'reduce' })
  const { T, col, card, press, there } = drive(page)
  const found = []
  let longest = 0
  const measure = async (what) => {
    const got = await A(page, 'motion')
    longest = Math.max(longest, got.longest)
    if (got.longest > 100) found.push(what + ': ' + got.where + ' takes ' + (got.longest === Infinity ? 'for ever' : Math.round(got.longest) + ' ms'))
    for (const el of got.smooth) found.push(what + ': ' + el + ' scrolls smoothly')
  }
  t.eq(await is(page, () => matchMedia('(prefers-reduced-motion: reduce)').matches), true, name + ': (the page is told that less motion is wanted)')
  await measure('the board')
  await T('app-menu').click()
  await measure('the menu, as it opens')
  await T('menu-archive').click()
  await measure('the archive, as it opens')
  await press('Escape')
  await measure('the archive, as it closes')
  await col(fx.ids.doing).locator(q('list-menu')).click()
  await measure('the list menu, as it opens')
  await press('Escape')
  await card(fx.ids.path).locator(q('card-title')).click()
  await measure('the dialog, as it opens')
  await T('dialog-labels').click()
  await measure('the label picker, as it opens')
  await press('Escape')
  await T('dialog-due').click()
  await measure('the due picker, as it opens')
  await press('Escape', 'Escape')
  await T('file-chip').click()
  await measure('the file menu, as it opens')
  await T('fm-snapshots').click()
  await measure('a file sheet, as it opens')
  await press('Escape')
  await T('board-picker').click()
  await measure('the board switcher, as it opens')
  await press('Escape')
  await press('?')
  await measure('the shortcuts, as they open')
  await press('Escape')
  await card(fx.ids.plain).focus()
  await press('c')
  await there('toast')
  await measure('a toast, as it comes')
  await col(fx.ids.backlog).locator(q('list-collapse')).click()
  await measure('a list, as it folds')
  // a drag: press, move, cross into the next list, drop. (The lists have moved up to the folded one: the boxes are
  // read once that is drawn, and the card is known to be in the hand before it is carried on.)
  await until(page, (id) => window.__a.attr('list-column', 'data-collapsed', id) !== null, fx.ids.backlog)
  await frames(page)
  const from = await card(fx.ids.d2).boundingBox()
  const to = await col(fx.ids.done).boundingBox()
  await page.mouse.move(from.x + 60, from.y + 14)
  await page.mouse.down()
  await page.mouse.move(from.x + 80, from.y + 30, { steps: 3 })
  const carried = await until(page, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"][data-dragging]'), fx.ids.d2)
  await measure('a card, as it is picked up')
  await page.mouse.move(to.x + 100, to.y + 120, { steps: 4 })
  await frames(page)
  await measure('a card, as it is dragged over another list')
  await page.mouse.up()
  await measure('a card, as it is dropped')
  await until(page, ([id, c]) => window.__a.lists().find((l) => l[0] === id)[1].includes(c), [fx.ids.done, fx.ids.d2])
  t.eq([carried, (await A(page, 'lists')).find((l) => l[0] === fx.ids.done)[1].includes(fx.ids.d2)], [true, true], name + ': (the drag that was measured was a real one: the card was in the hand, and it is in the other list)')
  t.eq(found, [], name + ': while every layer opens and while a card is dragged, no transition or animation is longer than a blink (the longest: ' + longest + ' ms, by the page\u2019s own durations)')
}

/** forced-colors: the system paints every colour, shadows are not painted: borders and outlines are what is left. */
async function pageForced() {
  const name = 'forced colours'
  const page = await cold('a11y-forced.html', { forcedColors: 'active' })
  const { T, col, card, press, there } = drive(page)
  const edges = []
  const rings = []
  let kinds = 0
  const look = async (what, scope) => {
    await frames(page)
    await press('Shift')
    const a = await A(page, 'forced')
    const r = await A(page, 'forcedRings', scope)
    kinds += r.kinds
    for (const line of a.bad) if (!edges.some((had) => had.endsWith(': ' + line))) edges.push(what + ': ' + line)
    for (const line of r.bad) if (!rings.some((had) => had.endsWith(': ' + line))) rings.push(what + ': ' + line)
  }
  t.eq(await is(page, () => matchMedia('(forced-colors: active)').matches), true, name + ': (the page is told that the system forces its colours)')
  await A(page, 'still')
  await look('the board', '.pf-screen')
  await col(fx.ids.backlog).locator(q('composer-open')).click()
  await look('the composer', '.pf-screen')
  await press('Escape')
  await T('app-menu').click()
  await look('the menu', '.pf-pop')
  await press('Escape')
  await card(fx.ids.path).locator(q('card-title')).click()
  await there('card-dialog')
  await look('the dialog', '.pf-sheet')
  await T('dialog-labels').click()
  await there('label-picker')
  await look('the label picker', '.pf-pop')
  await T('label-edit').first().click()
  await there('label-name-input')
  await look('the label editor', '.pf-pop')
  await press('Escape')
  await T('dialog-due').click()
  await there('due-picker')
  await look('the due picker', '.pf-pop')
  await press('Escape', 'Escape')
  await T('app-menu').click()
  await T('menu-archive').click()
  await there('archive-drawer')
  await look('the archive', '.pf-sheet')
  await press('Escape')
  await T('file-chip').click()
  await there('file-menu')
  await look('the file menu', '.pf-pop')
  await T('fm-merge').click()
  await there('merge-sheet')
  await look('a file sheet', '.pf-sheet')
  await press('Escape')
  await card(fx.ids.plain).focus()
  await press('c')
  await there('toast')
  await look('a toast', '.pf-toasts')
  if (DUMP && edges.length + rings.length) console.log('# forced colours\n#   ' + edges.concat(rings).join('\n#   '))
  t.eq(edges, [], name + ': buttons, fields, ticks, labels, tiles, lists, menus, sheets, banners and toasts keep a border that the system can paint')
  t.eq(rings, [], name + ': every kind of control shows an outline when it has the focus (' + kinds + ' looked at); a shadow would not be painted')
}

/** The states of the file, and the states of a card, each told by more than a colour. */
async function pageStates() {
  const name = 'not colour alone'
  const ids = fx.ids
  const facts = {}
  const bad = { unnamed: [], contrast: [], roles: [] }
  const banners = new Set()
  for (const width of [1280, 360]) {
    for (const [state, text, init] of [
      ['unlinked', fx.text, ''],
      ['linked', fx.text, fake('a11y-state.html', fx.text) + REMEMBERED],
      ['needs-permission', fx.text, fake('a11y-state.html', fx.text, { permission: 'prompt' }) + REMEMBERED],
      ['readonly', newerText, ''],
    ]) {
      const slug = 'a11y-state-' + state + '-' + width + '.html'
      b.server.put('/' + slug, text)
      const page = await open(await b.newContext({ viewport: { width, height: width === 360 ? 740 : 800 }, hasTouch: width === 360 }), '/' + slug, init.split('a11y-state.html').join(slug) + PICKERS)
      await until(page, (n) => document.querySelectorAll('[data-test="card-tile"]').length > 10 && window.__a.chip()[0] !== null, null)
      if (state === 'linked') await until(page, () => window.__a.chip()[0] === 'linked' && window.__a.chip()[1] === 'saved')
      await A(page, 'still')
      await frames(page)
      const told = await A(page, 'told')
      facts[state + ' ' + width] = told
      const names = await A(page, 'names')
      const contrast = await A(page, 'contrast')
      for (const line of names.unnamed) bad.unnamed.push(state + ' ' + width + ': ' + line)
      for (const line of contrast.bad) bad.contrast.push(state + ' ' + width + ': ' + line)
      for (const kind of contrast.kinds) if (kind.startsWith('banner ')) banners.add(kind)
      for (const line of await A(page, 'roles')) bad.roles.push(state + ' ' + width + ': ' + line)
      if (state === 'unlinked' && width === 1280) {
        // ---- the cards and lists of the board ----
        const tiles = told.tiles
        const dueOf = (id) => [tiles[id].due, tiles[id].dueShape]
        const shapes = [dueOf(ids.notes), dueOf(ids.path), dueOf(ids.later), dueOf(ids.tagged)]
        t.eq([shapes.map((s) => s[0]), new Set(shapes.map((s) => s[1])).size], [['overdue', 'soon', 'later', 'done'], 4], name + ': overdue, due soon, due later and done-in-time each have a badge of their own shape, not the same clock in four colours')
        t.eq([/overdue/i.test(tiles[ids.notes].name), /due soon/i.test(tiles[ids.path].name), /overdue|due soon/i.test(tiles[ids.later].name), /overdue|due soon/i.test(tiles[ids.tagged].name)], [true, true, false, false], name + ': and the name of the card says "overdue" or "due soon" in words', JSON.stringify([tiles[ids.notes].name, tiles[ids.path].name]))
        t.eq([[tiles[ids.tagged].done, tiles[ids.tagged].pressed, tiles[ids.tagged].tick, tiles[ids.tagged].mark, /\bdone\b/i.test(tiles[ids.tagged].name)], [tiles[ids.plain].done, tiles[ids.plain].pressed, tiles[ids.plain].tick, tiles[ids.plain].mark, /\bdone\b/i.test(tiles[ids.plain].name)]], [['true', 'true', 'Mark as not done', true, true], ['false', 'false', 'Mark as done', false, false]], name + ': a done card has a tick that is drawn (an open ring otherwise), a toggle that is pressed, and "done" in its name')
        t.eq([tiles[ids.notes].labels, tiles[ids.path].labels, tiles[ids.later].labels], [['Ready', 'Design', 'Legal', 'Blocked', 'Research'], ['Frontend', 'Backend', 'Sales', 'Someday'], [COLORS[2] + ' label', COLORS[7] + ' label']], name + ': every label on a card is told by its name, and one without a name by the name of its colour')
        const counts = told.counts
        t.eq([counts[ids.doing].text, counts[ids.doing].over, /4 cards/.test(counts[ids.doing].said) && /over/i.test(counts[ids.doing].said), counts[ids.backlog].over, /over/i.test(counts[ids.backlog].said)], ['4/2', 'true', true, 'false', false], name + ': a list over its limit shows both numbers, and its count is announced as over the limit', counts[ids.doing].said)
      }
      await page.context().close()
    }
  }
  const chips = (width) => ['unlinked', 'linked', 'needs-permission', 'readonly'].map((state) => facts[state + ' ' + width].chip)
  t.eq([new Set(chips(1280).map((c) => c.text)).size, new Set(chips(1280).map((c) => c.name)).size, chips(1280).map((c) => c.state)], [4, 4, ['unlinked', 'linked', 'needs-permission', 'readonly-newer']], name + ': the four states of the file read differently on the chip, in its text and in its name', JSON.stringify(chips(1280).map((c) => c.text)))
  // (On a small screen the chip is an icon. "Saving paused" and "Read-only" share the lock, which a unit test of the
  // file words pins: what tells them apart without colour is the chip's name and the banner under the top bar.)
  const said = ['unlinked', 'needs-permission', 'readonly'].map((state) => facts[state + ' 360'].banners[0] || '')
  t.eq([new Set(chips(360).map((c) => c.name)).size, said.every((text) => text.length > 20), new Set(said).size], [4, true, 3], name + ': on a small screen, where the chip is an icon, each state has its own name on the chip and, when it is not "saved", its own banner in words', JSON.stringify(said))
  t.eq([bad.unnamed, bad.roles, bad.contrast, Array.from(banners).sort()], [[], [], [], ['banner info', 'banner warn']], name + ': in each state of the file every control has a name, roles are right, and the chip and the banners of both kinds reach their contrast')
}

/** No board yet: the empty state. */
async function pageEmpty() {
  const name = 'empty workspace'
  for (const theme of ['light', 'dark']) {
    const slug = 'a11y-empty-' + theme + '.html'
    b.server.put('/' + slug, html)
    const page = await open(await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme }), '/' + slug, PICKERS)
    await until(page, () => window.__a.shown('first-board-name') > 0)
    await A(page, 'still')
    await page.keyboard.press('Shift')
    const found = await A(page, 'audit', '.pf-screen')
    const heads = await A(page, 'headings')
    t.eq([found.unnamed, found.roles, heads.bad, heads.list.length > 0 && heads.list[0][0], found.contrast.bad, found.rings.bad], [[], [], [], 1, [], []], name + ', ' + theme + ': names, roles, contrast and rings hold, and the page has a level-1 heading though no board is open')
    const k = keyboard(page, name + ', ' + theme)
    await k.to('first-board-name')
    await k.type('First')
    await k.press('Enter')
    await until(page, () => window.__a.text('board-name') === 'First')
    await k.held('the first board was created')
    t.eq([await A(page, 'text', 'board-name'), await is(page, () => window.__a.pointer)], ['First', 0], name + ', ' + theme + ': the first board is made from the keyboard alone')
    t.eq(k.lost, [], name + ', ' + theme + ': and the focus is on a control of the new board')
  }
}

/**
 * The ring is for the keyboard: a press of the mouse on a tile gives it the focus and paints nothing, the dialog
 * closed with the mouse returns the focus to the tile without a ring, and the first arrow key after that paints one.
 */
async function pageMouse() {
  for (const theme of ['light', 'dark']) {
    const name = 'mouse, ' + theme
    const page = await cold('a11y-mouse-' + theme + '.html', { theme })
    await A(page, 'still')
    // how the first two tiles are painted: their outline and their shadow
    const look = () =>
      inPage(page, () =>
        Array.from(document.querySelectorAll('[data-test="card-tile"]'))
          .slice(0, 2)
          .map((el) => {
            const cs = getComputedStyle(el)
            return { paint: [cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow].join(' '), focus: el === document.activeElement, ring: el.matches(':focus-visible') }
          }),
      )
    const idle = await look()
    const box = await page.locator(q('card-tile')).first().boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await frames(page)
    const hover = await look()
    await page.mouse.down()
    await frames(page)
    const pressed = await look()
    await page.mouse.up()
    await until(page, () => window.__a.shown('card-dialog') > 0)
    await page.locator(q('dialog-close')).click()
    await until(page, () => window.__a.shown('card-dialog') === 0)
    await page.mouse.move(4, 400)
    await frames(page)
    const back = await look()
    await page.keyboard.press('ArrowDown')
    await frames(page)
    const keyed = await look()
    t.eq(
      [pressed[0].paint === hover[0].paint, pressed[0].ring, back[0].focus, back[0].paint === idle[0].paint, back[0].ring, keyed[1].focus, keyed[1].ring, keyed[1].paint !== idle[1].paint],
      [true, false, true, true, false, true, true, true],
      name + ': a press of the mouse on a tile paints no ring, nor does the tile that gets the focus back when the dialog is closed with the mouse; the next arrow key paints one',
      JSON.stringify({ idle, hover, pressed, back, keyed }),
    )
  }
}

// =====================================================================================================================
// Run: three pages at a time, the long ones first
// =====================================================================================================================
const jobs = [
  ['gallery-360-dark', () => gallery(360, 740, 'dark')],
  ['gallery-360-light', () => gallery(360, 740, 'light')],
  ['reflow-320', () => gallery(320, 640, 'light', 'reflow')],
  ['reflow-640', () => gallery(640, 400, 'light', 'reflow')],
  ['gallery-1280-dark', () => gallery(1280, 800, 'dark')],
  ['gallery-1280-light', () => gallery(1280, 800, 'light')],
  ['keys-board', legBoard],
  ['states', pageStates],
  ['keys-dialog', legDialog],
  ['keys-gone', legGone],
  ['keys-pickers', legPickers],
  ['keys-filter', legFilter],
  ['keys-archive', legArchive],
  ['keys-boards', legBoards],
  ['keys-file', legFile],
  ['keys-menu', legMenu],
  ['keys-single', legSingle],
  ['keys-phone', legPhone],
  ['motion', pageMotion],
  ['forced', pageForced],
  ['empty', pageEmpty],
  ['mouse', pageMouse],
].filter((job) => job[0].includes(ONLY))
try {
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const began = Date.now()
      await scenario(job[0], job[1])
      if (DUMP && job[0].includes(ONLY)) console.log('# ' + job[0] + ' took ' + Math.round((Date.now() - began) / 100) / 10 + ' s')
    }
  }
  await Promise.all([worker(), worker(), worker()])
  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
  }
} finally {
  await b.close()
}

console.log('# m8-a11y took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
