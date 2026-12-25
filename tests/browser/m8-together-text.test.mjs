// M8, the board interface (docs/BOARD.md, "Fourth round"): box X11 of docs/PROGRESS.md, "the extras together", the
// side HOSTILE TEXT. One board that carries every extra at once (labels, members with faces, comments, templates,
// start and due dates with a repeat rule, covers, estimates with their sum, a card limit, a list that completes its
// cards, a second board), and on it the texts a file or a person can bring: markup, a `javascript:` and a `data:`
// link in the Markdown of a comment, the marks that turn the direction of writing (U+202E, U+2066), one line of
// 5,000 characters without a space, emoji with joiners where a name is cut, a name of spaces only, a name that is a
// number, CR LF inside a one-line field; and what only a FILE can bring: a `cover` that is no colour, a `recur` that
// is no rule, dates no calendar has, estimates no field takes, assignees that are no members, comments of nothing.
//
// Each time: shown as the text it is, or as nothing; no element, attribute, style, class or address made from it;
// nothing wider than its box; nothing in the console; nothing written by merely showing it; no direction mark turns
// the words around it. An assertion whose name begins with "X11: " proves a claim of the box.
//
// The places: the faces, tooltips and names of members on tiles, in the dialog, the member picker, the sheet
// "Members" with its rename field and "This is me", the filter, the headers of the lanes; the comments and their
// authors; the templates in their popover, its search, the dialog of a template, the toast of a card made from
// one; the labels in the filter and in the headers of the lanes; the unit of the estimates in its popover, next to
// the estimate field, in the list menu and in the titles; the toasts that name a member, a label, a template, a
// unit ("Deleted the member …", "Also removed … from this card.", "Also removed the labels …"); the pickers
// "Members…", "Labels…" and "Move…" of the bar of the cards that are selected, and the toasts of what they did to
// all of them; and the tiles, dialogs and date pickers of the cards whose cover, rule, dates, estimate or members
// only a file can bring.
//
// The instruments:
// - the audit of tests/browser/m8-safety.test.mjs (that file runs when it is imported, so its lists and rules are
//   written out again here, with the control that shows they bite): the document is watched from before its first
//   script, and every element and attribute that is ever added is checked against what the board makes itself. Here
//   it also reads the data attributes that choose a look (a colour, a size) and the three styles the lanes write;
// - boxes: nothing inside a box is wider than it, and a text that is cut is whole in a title (`fits`, `inside`, `whole`);
// - direction, where a name stands in a sentence: in a tooltip the marks a name opened are closed after it
//   (`closedIn`); on the screen the word after the name is written from left to right (`reads`), the characters
//   around the name stand in the order they are written in (`straight`), and the sentence ends where it ends
//   (`endsLast`: a closing quote does not stand in front of what it closes);
// - a text that is cut is cut between two characters as a reader sees them (`cutThrough`);
// - the store: its version and the changes heard are the same before and after something is merely shown (`quiet`).
//
// The fixture is built through the store, as a board builds it. What the store would refuse is then written into
// the data of the file by hand, one junk value to a record: the registry puts a record aside for its first bad
// field, and the test says for each value whether it is put aside or reaches the board.
//
// The clicks and the keys are real ones (locator.click, page.keyboard); the store and the page are read to check,
// never to do. Where a change is made that no gesture of this page makes (another copy of the file changed the
// estimate unit), the test says so: `elsewhere`.
//
// OPEN names the places where a module of another owner does not hold yet (each is a finding of the round, handed
// to its owner): those lines are left out of the walk by their exact name, and come back when the entry is deleted.
// When a fault is mended, the run says "OPEN names a line that no walk found": that entry is then to be deleted.
//
// For work on the test: M8_ONLY=<text> runs only the scenarios whose name holds the text (most need "boot" first:
// M8_ONLY=boot,sheet); M8_TIMES=1 says how long each took; M8_SHOTS=<folder> writes screenshots there;
// M8_SHOW=1 prints what was left out as OPEN.
import fs from 'node:fs'
import path from 'node:path'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { quarantineReason } from '../../src/core/normalise.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-together-text')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const SHOTS = process.env.M8_SHOTS || ''
const ONLY = process.env.M8_ONLY || ''
const P = 'window.__pwned=1'
/** A family of four: four emoji held together by three joiners (U+200D), eleven UTF-16 units. */
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'
/** A text whose unit number `cut - 1` is the first half of an emoji: cut after `cut` units, it would end in half a character. */
const cutInside = (cut, families) => 'Z'.repeat(cut - 4) + FAMILY.repeat(families)
/** The first three of the family: a man, a woman and a girl, held together by joiners (eight units). */
const TRIO = FAMILY.slice(0, 8)

/**
 * Findings that are known and handed to their owners: `[where, what, whose]`. A line of a walk that starts with
 * `where + ': ' + what` is left out. Nothing else is: the rule it breaks stays in force everywhere else.
 */
const OPEN = [
  // members.js: the tooltip of the faces on a tile joins the names with commas, and a name that leaves U+202E open turns the names after it
  ['tile/five/rlo', 'the tooltip of the faces: the name leaves a direction mark open', 'members.js'],
  // members.js: "This browser is <name>. Press to be nobody": the sentence after the name is turned
  ['sheet/rlo', 'the tooltip of "This is me": the name leaves a direction mark open', 'members.js'],
  // actions-looks.js, estimateOf: 1e308 from a file is finite, and a hundred times that is not: the tile and the sum show the sign of infinity
  ['canvas/Estimates from a file', 'the sum of the estimates says', 'actions-looks.js'],
  ['canvas/Estimates from a file', 'the title of the sum says', 'actions-looks.js'],
  ['tile/estimate 1e+308', 'the badge card-estimate says', 'actions-looks.js'],
  ['tile/estimate 1e+308', 'the tooltip of the badge card-estimate says', 'actions-looks.js'],
  ['tile/estimate 1e308 again', 'the badge card-estimate says', 'actions-looks.js'],
  ['tile/estimate 1e308 again', 'the tooltip of the badge card-estimate says', 'actions-looks.js'],
  ['dialog/estimate 1e+308', 'the estimate field says', 'actions-looks.js'],
  // actions-comments.js, initials: the face of an author is not the face the member has everywhere else
  ...['img', 'script', 'style', 'rlo', 'lri', 'zwj', 'links'].map((key) => ['comment/' + key, 'the initials', 'actions-comments.js']),
  // comments.js: a comment of the member without a name has no author and no face (everywhere else that member is "(no name)" with the face "?")
  ['comment/spaces', 'the author: got "", want "(no name)"', 'comments.js'],
  ['comment/spaces', 'no face for its author', 'comments.js'],
  // estimates.js: "Estimates: 5 <unit>, none done": a unit that leaves U+202E open turns the words after it in the title
  ['unit/rlo', 'the title of a sum: the name leaves a direction mark open', 'estimates.js'],
  ['unit/typed rlo', 'the title of a sum: the name leaves a direction mark open', 'estimates.js'],
  // estimates.js: the row of the list menu "Estimate unit: <unit>…": after a unit that leaves U+202E open the three dots stand in front of it
  ['unit/rlo', 'the row of the list menu: the text ends in', 'estimates.js'],
  // members.js: 'Add “<typed>”' and 'No member is called “<typed>”': a typed text that leaves U+202E open takes the closing quote to its front
  ['picker/search', 'the offer: the text ends in', 'members.js'],
  ['picker/search', 'the note: the text ends in', 'members.js'],
  // lists.js: the name of a lane is cut with an ellipsis, and the tooltip of its button says "Fold this lane": the whole name is nowhere in the header
  ['lane/member/long', 'the name of the lane is cut short, and the whole of it is in no title', 'lists.js'],
  // members.js: "Also removed Ann <U+202E>gnp.exe, Bo … and 2 others from this card.": the names stand in the sentence without quotes, and the comma and the next name are turned
  ['toast/members put/five', 'the toast: "B" (character 27) stands left of the ","', 'members.js'],
  // members.js (cut), lists.js (quoted), actions-looks.js (unitText): a text is cut by its units, never through half a
  // character, but through an emoji that joiners hold together: of a family of four the man is left
  ['toast/member deleted/zwj', 'the toast cuts the name through a character', 'members.js'],
  ['toast/members put/three', 'the toast cuts the name through a character', 'members.js'],
  ['toast/labels put', 'the toast cuts the name through a character', 'lists.js'],
  ['unit/zwj', 'the unit is cut through a character', 'actions-looks.js'],
  // select.js, initials (its own): in "Members…" of the bar of the selected cards a face is not the face the member has everywhere
  // else: two letters of a name of one word where the member has one, a "<" or a quote where the member has a letter, a mark
  // that turns the writing as the second letter, the man of a family of four
  ...['img', 'script', 'style', 'rlo', 'lri', 'long', 'zwj', 'number'].map((key) => ['bar/member/' + key, 'the initials', 'select.js']),
  // select.js: a row of "Members…" and "Labels…" of the bar cuts a long name with an ellipsis, and its tooltip says what a
  // press does: the whole name is nowhere in the row
  ...['member', 'label'].flatMap((kind) => ['img', 'script', 'style', 'long', 'zwj'].map((key) => ['bar/' + kind + '/' + key, 'the name is cut short, and the whole of it is in no title', 'select.js'])),
  // select.js: the member without a name is "No name" in the bar, and "(no name)" everywhere else
  ['bar/member/spaces', 'the name: got "No name", want "(no name)"', 'select.js'],
  // select.js, clip: as above, the toasts of the bar cut a name through an emoji that joiners hold together
  ['toast/bar/member/zwj', 'the toast cuts the name through a character', 'select.js'],
  ['toast/bar/label/zwj', 'the toast cuts the name through a character', 'select.js'],
]

// =====================================================================================================================
// What runs in every page before its first script: the watch on the document, the readers and the walks.
// =====================================================================================================================
function installPage() {
  'use strict'
  const A = (window.__a = { bad: [], keys: new Set(), pwned: [], dialogs: [], own: {} })
  const esc = (s) => {
    s = String(s)
    let out = ''
    for (let i = 0; i < s.length && out.length < 150; i++) {
      const c = s.charCodeAt(i)
      out += c >= 32 && c < 127 && c !== 92 ? s[i] : '\\u' + c.toString(16).padStart(4, '0')
    }
    return out + (s.length > 150 ? '(of ' + s.length + ')' : '')
  }

  // ---- nothing runs: a payload that ran would set window.__pwned or open a dialog ----
  Object.defineProperty(window, '__pwned', { configurable: false, get: () => undefined, set: (v) => void A.pwned.push('window.__pwned was set to ' + esc(v)) })
  for (const name of ['alert', 'confirm', 'prompt']) window[name] = (text) => (A.dialogs.push(name + '(' + esc(text) + ')'), null)
  window.open = (url) => (A.dialogs.push('window.open(' + esc(url) + ')'), null)

  // ---- nothing but what the board makes: every element and attribute, from the first one on (m8-safety's audit) ----
  const COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'teal', 'pink', 'gray']
  const FORBIDDEN = new Set(['script', 'img', 'image', 'picture', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'style', 'base', 'meta', 'video', 'audio', 'source', 'track', 'math', 'template', 'portal', 'marquee', 'noscript', 'title', 'head', 'body', 'html', 'area', 'map', 'slot', 'canvas', 'dialog', 'details', 'summary', 'foreignobject', 'use', 'animate', 'set'])
  const ATTRS = new Set(['class', 'title', 'type', 'role', 'tabindex', 'hidden', 'inert', 'disabled', 'checked', 'value', 'placeholder', 'maxlength', 'min', 'max', 'step', 'rows', 'autocomplete', 'spellcheck', 'accept', 'start', 'datetime', 'lang', 'dir', 'draggable', 'enterkeyhint', 'inputmode', 'wrap', 'readonly', 'multiple', 'selected', 'autocapitalize', 'autocorrect'])
  const STYLE_PROPS = new Set(['height', 'width', 'top', 'left', 'border-bottom-width', 'max-height', 'transform', 'margin-top', 'overflow', 'overflow-x', 'overflow-y', 'display', 'visibility'])
  const INPUT_TYPES = new Set(['text', 'checkbox', 'date', 'time', 'file', 'search', 'radio'])
  /** What the canvas writes when it is drawn in lanes (m8-safety never groups a board): three properties, and what each may hold. */
  const LANE_STYLES = { 'grid-row-start': /^\d+$/, 'grid-template-rows': /^var\(--pf-head-h\) repeat\(\d+, auto\) auto$/, 'grid-template-columns': /^repeat\(\d+, max-content\)$/ }
  const OWN_IDS = new Set(['planfile-app', 'planfile-css', 'planfile-data', 'planfile-js'])
  /** The data attributes that choose a look: what they hold is one of the words the style sheet knows (a sheet has two sizes, a cover two others). */
  const LOOKS = { 'data-color': () => COLORS, 'data-size': (el) => (el.classList.contains('pf-sheet') ? ['small', 'wide'] : ['band', 'full']) }
  const note = (what, el) => {
    const where = el && el.getAttribute ? '<' + el.localName + (el.getAttribute('data-test') ? ' data-test="' + esc(el.getAttribute('data-test')) + '"' : '') + '>' : ''
    const key = what + ' ' + where
    if (A.keys.has(key)) return
    A.keys.add(key)
    if (A.bad.length < 400) A.bad.push(what + (where ? ' on ' + where : ''))
  }
  /** The anchors the board may make: a link of a description or a comment, and the one that starts a download. */
  const anchorOk = (el) => {
    const href = el.getAttribute('href') || ''
    if ((el.parentNode === document.body || !el.isConnected) && el.hasAttribute('download') && href.startsWith('blob:')) return true
    const made = /^(https?:\/\/|mailto:)/i.test(href) && el.getAttribute('rel') === 'noopener noreferrer' && el.getAttribute('target') === '_blank' && el.getAttribute('data-test') === 'md-link' && el.getAttributeNames().every((n) => ['href', 'rel', 'target', 'data-test'].includes(n))
    return made && (!!el.closest('.pf-md') || !el.isConnected)
  }
  const ownForm = (el) => /^pf-[a-z0-9-]+$/.test(el.getAttribute('class') || '') && !el.hasAttribute('action') && !el.hasAttribute('method') && !el.hasAttribute('target')
  const auditAttr = (el, name) => {
    const tag = el.localName
    const value = el.getAttribute(name)
    if (value === null) return
    if (/^on/i.test(name)) return note('an event handler attribute ' + esc(name), el)
    if (LOOKS[name]) return LOOKS[name](el).includes(value) ? undefined : note('a look the style sheet does not know: ' + esc(name) + '=' + esc(value), el)
    if (name.startsWith('aria-') || name.startsWith('data-')) return
    if (tag === 'svg') return ['viewBox', 'class', 'aria-hidden'].includes(name) && (name !== 'class' || value === 'pf-i') ? undefined : note('an attribute ' + esc(name) + ' on an icon', el)
    if (tag === 'path') return name === 'd' ? undefined : note('an attribute ' + esc(name) + ' on the path of an icon', el)
    if (tag === 'a') return ['href', 'rel', 'target', 'download', 'style'].includes(name) && anchorOk(el) ? undefined : note('a link that is not one of a description: ' + esc(name) + '=' + esc(value), el)
    if (name === 'id') return /^pf-[a-z0-9-]+$/.test(value) || (OWN_IDS.has(value) && document.querySelectorAll('[id="' + value + '"]').length === 1) ? undefined : note('an id ' + esc(value), el)
    if (name === 'class') {
      for (const token of value.split(/\s+/)) if (token !== '' && !/^pf-[a-z0-9-]+$/.test(token) && !(/^wb(-[a-z0-9-]+)?$/.test(token) && el.closest('.pf-diag'))) note('a class ' + esc(token), el)
      return
    }
    if (name === 'style') {
      for (let i = 0; i < el.style.length; i++) {
        const prop = el.style[i]
        if (LANE_STYLES[prop] ? !LANE_STYLES[prop].test(el.style.getPropertyValue(prop)) : !STYLE_PROPS.has(prop)) note('an inline style ' + esc(prop) + (LANE_STYLES[prop] ? ': ' + esc(el.style.getPropertyValue(prop)) : ''), el)
      }
      if (/url\(|expression|javascript|@import|behavior/i.test(value)) note('an inline style with an address or code: ' + esc(value), el)
      return
    }
    if (name === 'type') return (tag === 'input' && INPUT_TYPES.has(value)) || (tag === 'button' && (value === 'button' || value === 'submit')) ? undefined : note('type=' + esc(value), el)
    if (name === 'for' && tag === 'label') return /^pf-[a-z0-9-]+$/.test(value) ? undefined : note('for=' + esc(value), el)
    if (!ATTRS.has(name)) note('an attribute the board does not make: ' + esc(name) + '=' + esc(value), el)
  }
  const auditEl = (el, loading) => {
    const tag = el.localName
    const own = loading && !el.closest('#planfile-app') && (el.parentNode === document.head || el.parentNode === document.body || el.parentNode === document.documentElement || el === document.documentElement)
    if (own) A.own[tag] = (A.own[tag] || 0) + 1
    else if (FORBIDDEN.has(tag)) note('an element <' + esc(tag) + '>', el)
    else if (tag === 'svg' && !(el.namespaceURI === 'http://www.w3.org/2000/svg' && el.getAttribute('class') === 'pf-i' && el.children.length <= 1)) note('an svg that is not an icon', el)
    else if (tag === 'path' && !(el.parentNode && el.parentNode.localName === 'svg' && el.children.length === 0)) note('a path outside an icon', el)
    else if (tag === 'a' && !anchorOk(el)) note('a link that is not one of a description: ' + esc(el.getAttribute('href')), el)
    else if (tag === 'form' && !ownForm(el)) note('a form the board does not make', el)
    else if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' && tag !== 'svg' && tag !== 'path') note('an element of another namespace <' + esc(tag) + '>', el)
    if (own && tag !== 'html' && tag !== 'head' && tag !== 'body') return
    for (const name of el.getAttributeNames()) auditAttr(el, name)
  }
  const auditTree = (node, loading) => {
    if (node.nodeType !== 1) return
    auditEl(node, loading)
    for (const el of node.querySelectorAll('*')) auditEl(el, loading)
  }
  const heard = (records, loading) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        if (r.target.nodeType === 1 && !(loading && !r.target.closest('#planfile-app'))) auditAttr(r.target, r.attributeName)
      } else for (const node of r.addedNodes) auditTree(node, loading)
    }
  }
  const observer = new MutationObserver((records) => heard(records, document.readyState === 'loading'))
  observer.observe(document, { subtree: true, childList: true, attributes: true })
  // (an observer hears of a change a moment after it was made: what it has not heard of when loading ends was the file's own)
  A.ready = () => {
    if (document.readyState === 'interactive') heard(observer.takeRecords(), true)
  }
  document.addEventListener('readystatechange', A.ready, true)

  /** The whole document read once more, whatever was seen while it changed. → the findings so far */
  A.scan = () => {
    for (const el of document.querySelectorAll('*')) {
      const tag = el.localName
      if (el.closest('#planfile-app')) auditEl(el, false)
      else if (!['html', 'head', 'body', 'meta', 'title', 'style', 'script'].includes(tag) && !(tag === 'div' && el.id === 'planfile-app') && !(tag === 'a' && anchorOk(el))) note('an element outside the app <' + esc(tag) + '>', el)
      for (const name of ['title', 'aria-label', 'placeholder']) if (el.hasAttribute(name) && !el.getAttribute(name).isWellFormed()) note('half a character in ' + name + '=' + esc(el.getAttribute(name)), el)
    }
    const walker = document.createTreeWalker(document.getElementById('planfile-app') || document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.data.isWellFormed()) note('half a character in the text ' + esc(node.data), node.parentNode)
    const counts = { script: document.scripts.length, style: document.querySelectorAll('style').length, title: document.querySelectorAll('title').length, base: document.querySelectorAll('base').length, link: document.querySelectorAll('link').length, frames: window.frames.length, forms: Array.from(document.forms).filter((f) => !ownForm(f)).length }
    const want = { script: 2, style: 1, title: 1, base: 0, link: 0, frames: 0, forms: 0 }
    for (const key of Object.keys(want)) if (counts[key] !== want[key]) note('the document holds ' + counts[key] + ' of ' + key + ', not ' + want[key])
    return (A.pwned.length ? ['a payload ran: ' + A.pwned[0] + (A.pwned.length > 1 ? ', ' + A.pwned.length + ' times' : '')] : []).concat(A.dialogs, A.bad)
  }

  // ---- every change of the store, from the moment the engine's surface exists ----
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

  // ---- readers: by data-test and data-id alone ----
  const sel = (name) => '[data-test="' + name + '"]'
  const one = (name, scope) => (scope || document).querySelector(sel(name))
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(sel(name)))
  const byId = (name, id, scope) => (scope || document).querySelector(sel(name) + '[data-id="' + id + '"]')
  const seen = (el) => !!el && !el.hidden && el.getClientRects().length > 0
  const store = () => window.planfile.store
  const val = (id, field) => {
    const rec = store().get(id)
    return rec ? store().value(rec, field) : undefined
  }
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  /** What a member is called on screen: its name, or the words of the members module for one without. */
  const called = (id) => val(id, 'name') || '(no name)'
  /** The members of a card that are members, in the order of its set. */
  const membersOf = (cardId) => (val(cardId, 'assignees') || []).filter((id) => (store().get(id) || {}).type === 'member')
  /** A list of findings: each line is `where: what`, and `where` names a surface and a text of the fixture. */
  const findings = () => {
    const out = []
    out.say = (where, what) => {
      if (out.length < 40) out.push(where + ': ' + what)
    }
    out.add = (where, what, got, want) => {
      if (got !== want) out.say(where, what + ': got ' + (got === null || got === undefined ? String(got) : '"' + esc(got) + '"') + ', want "' + esc(want) + '"')
    }
    return out
  }
  /** Words no text of the board holds: a value that was no number or no date and was written out all the same. */
  const BROKEN = /NaN|Invalid|undefined|\bnull\b|Infinity|\u221e|\[object/
  const sound = (out, where, what, text) => {
    if (typeof text === 'string' && BROKEN.test(text)) out.say(where, what + ' says "' + esc(text) + '"')
    if (typeof text === 'string' && !text.isWellFormed()) out.say(where, what + ' holds half a character: "' + esc(text) + '"')
  }
  /** Nothing inside `el` is wider than `el`, and `el` is inside the window sideways. */
  const fits = (out, where, what, el, loose) => {
    if (!el) return out.say(where, what + ' is not in the page')
    if (el.scrollWidth > el.clientWidth + 1) {
      let worst = null
      for (const part of el.querySelectorAll('*')) if (part.getClientRects().length && (!worst || part.getBoundingClientRect().right > worst.getBoundingClientRect().right)) worst = part
      out.say(where, what + ' is ' + el.clientWidth + ' px wide and holds ' + el.scrollWidth + ' px' + (worst ? ' (<' + worst.localName + ' data-test="' + esc(worst.getAttribute('data-test') || '') + '" class="' + esc(worst.getAttribute('class') || '') + '">)' : ''))
    }
    const r = el.getBoundingClientRect()
    if (!loose && (r.left < -0.5 || r.right > window.innerWidth + 0.5)) out.say(where, what + ' reaches from ' + Math.round(r.left) + ' to ' + Math.round(r.right) + ' px in a window of ' + window.innerWidth)
  }
  /** No part of `el` reaches out of it sideways. */
  const inside = (out, where, what, el, within) => {
    const box = (within || el).getBoundingClientRect()
    for (const part of el.querySelectorAll('*')) {
      const r = part.getBoundingClientRect()
      if (r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5)) return out.say(where, what + ': <' + part.localName + ' data-test="' + esc(part.getAttribute('data-test') || '') + '"> reaches from ' + Math.round(r.left) + ' to ' + Math.round(r.right) + ' px, its box from ' + Math.round(box.left) + ' to ' + Math.round(box.right))
    }
  }
  /** A text that is cut where it is shown (one line with an ellipsis, or two lines) is whole in a title on it or around it. */
  const whole = (out, where, what, el, text, scope) => {
    if (!el) return out.say(where, what + ' is not in the page')
    const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    if (!cut) return
    const style = getComputedStyle(el)
    if (el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== 'ellipsis') out.say(where, what + ' is cut without an ellipsis')
    const holder = el.closest('[title]')
    const tip = holder && (!scope || scope.contains(holder)) ? holder.getAttribute('title') : null
    if (tip === null || !tip.includes(text)) out.say(where, what + ' is cut short, and the whole of it is in no title (' + (tip === null ? 'there is none' : '"' + esc(tip) + '"') + ')')
  }
  /**
   * The marks `name` opens and does not close, as the marks that would close them; '' for a name that leaves
   * nothing open, and for one that leaves open only what turns nothing in a sentence written from left to right
   * (U+2066, the left-to-right isolate, and its kin). What turns the words after it: U+202B, U+202E, U+2067.
   */
  const leftOpen = (name) => {
    const open = []
    for (const ch of String(name)) {
      const c = ch.charCodeAt(0)
      if (c === 0x202c) {
        if (open.length && open[open.length - 1][0] === '\u202c') open.pop()
      } else if (c === 0x2069) {
        let at = -1
        open.forEach((mark, i) => {
          if (mark[0] === '\u2069') at = i
        })
        if (at >= 0) open.length = at
      } else if (c >= 0x202a && c <= 0x202e) open.push(['\u202c', c === 0x202b || c === 0x202e])
      else if (c >= 0x2066 && c <= 0x2068) open.push(['\u2069', c === 0x2067])
    }
    return open.some((mark) => mark[1]) ? open.reverse().map((mark) => mark[0]).join('') : ''
  }
  /**
   * In a text that is no element (a tooltip, a name for a screen reader): whatever `name` opens is closed before
   * the next letter that is not its own. A name at the end of the text turns nothing.
   */
  const closedIn = (out, where, what, text, name) => {
    const open = leftOpen(name)
    if (!open || typeof text !== 'string') return
    const at = text.indexOf(name)
    if (at < 0) return
    const rest = text.slice(at + name.length)
    if (/[\p{L}\p{N}]/u.test(rest) && !rest.startsWith(open)) out.say(where, what + ': the name leaves a direction mark open, and "' + esc(rest.slice(0, 30)) + '" after it is turned around')
  }
  /**
   * A tooltip that lists `names` ("Ann, Bo"), without the marks that close what a name opened and left open
   * (U+202C, U+2069): a board may put them behind such a name, in front of the comma and at the end, and it is the
   * same list. Behind a name that opens nothing no mark is taken, and a text that is not the list of these names
   * comes back as it is. (Whether a name that turns the words after it IS closed is asked by `closedIn`.)
   */
  const unclosed = (text, names) => {
    if (typeof text !== 'string') return text
    let at = 0
    let out = ''
    for (let i = 0; i < names.length; i++) {
      const next = (i ? ', ' : '') + names[i]
      if (!text.startsWith(next, at)) return text
      at += next.length
      out += next
      if (/[\u202a-\u202e\u2066-\u2068]/.test(names[i])) while (text[at] === '\u202c' || text[at] === '\u2069') at++
    }
    return out + text.slice(at)
  }
  /**
   * On the screen: a word of the app's own that stands after a name in `el` is written from left to right (its
   * first letter lies left of its last). A name with U+202E left open turns the words after it too.
   */
  const reads = (out, where, what, el, word) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.lastIndexOf(word)
      if (at < 0) continue
      const box = (i) => {
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        return range.getBoundingClientRect()
      }
      const first = box(at)
      const last = box(at + word.length - 1)
      if (!(first.width > 0 && last.width > 0 && first.left < last.left)) out.say(where, what + ': the word "' + word + '" after the name is written backwards (its first letter at ' + Math.round(first.left) + ' px, its last at ' + Math.round(last.left) + ' px)')
      return
    }
    out.say(where, what + ': the word "' + word + '" is not there')
  }
  /**
   * On the screen: the text of `el` ends where it ends. Its last character is the last one of its line: nothing
   * stands to the right of it. A name that leaves a direction mark open takes the closing quote, or the rest of
   * the sentence, to its other side.
   */
  const endsLast = (out, where, what, el) => {
    const chars = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // (what a box cuts off with its ellipsis is not on the screen: only the characters inside every box that clips them count)
      const clips = []
      for (let box = node.parentNode; box && box.nodeType === 1; box = box === el ? null : box.parentNode) if (getComputedStyle(box).overflowX !== 'visible') clips.push(box.getBoundingClientRect())
      for (let i = 0; i < node.data.length; i++) {
        if (/\s/.test(node.data[i])) continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const r = range.getBoundingClientRect()
        if (r.width > 0 && clips.every((c) => r.left >= c.left - 0.5 && r.right <= c.right + 0.5)) chars.push({ ch: node.data[i], r })
      }
    }
    if (!chars.length) return out.say(where, what + ' shows no text')
    const end = chars[chars.length - 1]
    const after = chars.filter((c) => c !== end && Math.abs(c.r.top - end.r.top) < end.r.height / 2 && c.r.left >= end.r.right - 0.5)
    if (after.length) out.say(where, what + ': the text ends in "' + esc(end.ch) + '", and ' + after.length + ' characters stand to the right of it')
  }
  /**
   * On the screen: whatever stands in `el` besides the `names` that turn the direction of writing is written from
   * left to right, line after line: each character right of the one before it, or on a later line. A name that
   * leaves U+202E open turns the comma after it and the name after that.
   */
  const straight = (out, where, what, el, names) => {
    const text = el.textContent
    const skip = new Set()
    for (const name of names) {
      if (!leftOpen(name)) continue
      for (const from of [name, name.replace(/\s+/g, ' ')]) {
        const head = from.slice(0, 12)
        for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
          let n = 0
          while (n < from.length && text[at + n] === from[n]) n++
          for (let i = at; i < at + n; i++) skip.add(i)
        }
      }
    }
    let at = 0
    let before = null
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; at += node.data.length, node = walker.nextNode()) {
      for (let i = 0; i < node.data.length; i++) {
        if (skip.has(at + i) || /\s/.test(node.data[i])) continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const r = range.getBoundingClientRect()
        if (!(r.width > 0)) continue
        const sameLine = before && Math.abs(r.top - before.r.top) < r.height / 2
        if (before && (sameLine ? r.left < before.r.left - 0.5 : r.top < before.r.top)) return out.say(where, what + ': "' + esc(node.data[i]) + '" (character ' + (at + i) + ') stands ' + (sameLine ? 'left of' : 'above') + ' the "' + esc(before.ch) + '" that is written before it: the sentence is turned around a name')
        before = { ch: node.data[i], r }
      }
    }
  }
  /** Whether `text` holds `name`: whole, or cut short with the mark that says so. */
  const quotes = (text, name) => {
    if (text.includes(name)) return true
    const flat = name.replace(/\s+/g, ' ')
    if (text.includes(flat)) return true
    for (const from of [name, flat]) {
      const head = from.slice(0, 12)
      for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
        let n = 0
        while (n < from.length && text[at + n] === from[n]) n++
        if (n >= 12 && text.slice(at + n).replace(/^[\u200d\u202c\u2069]+/, '')[0] === '\u2026') return true
      }
    }
    return false
  }
  /**
   * Where `text` quotes `name` cut short: the cut lies between two characters as a reader sees them (an emoji that
   * joiners hold together is one: cut after its first part, a family of four is quoted as a man). → what is wrong, or ''
   */
  const cutThrough = (text, name) => {
    for (const from of [name, name.replace(/\s+/g, ' ')]) {
      if (text.includes(from)) return ''
      const head = from.slice(0, 12)
      for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
        let n = 0
        while (n < from.length && text[at + n] === from[n]) n++
        if (n < 12) continue
        for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(from)) if (part.index < n && n < part.index + part.segment.length) return 'after ' + n + ' units, inside "' + esc(part.segment) + '", of which "' + esc(from.slice(part.index, n)) + '" is left'
        return ''
      }
    }
    return ''
  }
  const squeeze = (s) => s.replace(/[ \t\r\n]+/g, '')
  const graphemes = (s) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)).length
  const layer = () => document.querySelector('.pf-layers [role="dialog"], .pf-layers [role="menu"], .pf-layers .pf-pop, .pf-layers .pf-sheet')
  /**
   * The lanes whose fold is to be pressed so that the lane of card `cardId` (the lane of the first of its members,
   * or of its labels: `field`) is open and every other but the last is folded. Which of them is the first is the
   * board's to say (members by their ids, or by their names): it is the first as the page lists the lanes. → their ids
   */
  const lanesToTurn = (cardId, field) => {
    const held = val(cardId, field) || []
    const own = all('lane').map((el) => el.getAttribute('data-lane')).find((id) => held.includes(id)) // the first of its lanes as they are listed
    return all('lane')
      .slice(0, -1)
      .filter((el) => (el.getAttribute('data-lane') !== own) !== el.hasAttribute('data-folded'))
      .map((el) => el.getAttribute('data-lane'))
  }
  window.__s = { one, all, byId, seen, val, called, layer, lanesToTurn }

  // ---- the walks: each gives a list of findings, [] when all is as it should be ----
  const W = (window.__w = {})

  /** What the file brought: the entries the registry put aside, and for every other junk value that the store holds it as it came. */
  W.boot = (fx) => {
    const out = findings()
    const s = store()
    out.add('boot/aside', 'the entries put aside', JSON.stringify(s.problems.map((p) => p.id).sort()), JSON.stringify(fx.aside.slice().sort()))
    for (const j of fx.junk) {
      const rec = s.get(j.id)
      if (j.aside) {
        if (rec) out.say('boot/' + j.key, 'is a record, and was to be put aside')
      } else if (!rec) out.say('boot/' + j.key, 'is no record')
      else out.add('boot/' + j.key, 'the store holds', JSON.stringify(s.value(rec, j.field)), JSON.stringify(j.held))
    }
    for (const row of fx.rows) {
      out.add('boot/' + row.key, 'member name', val(row.member, 'name'), row.memberName)
      out.add('boot/' + row.key, 'label name', val(row.label, 'name'), row.labelName)
      if (row.tpl) out.add('boot/' + row.key, 'template title', val(row.tpl, 'title'), row.title)
      out.add('boot/' + row.key, 'comment', val(row.comment, 'body'), row.body)
    }
    out.add('boot/unit', 'the settings of the workspace', JSON.stringify(val('ws', 'settings')), JSON.stringify(fx.settings))
    return out
  }

  /** The faces of a card on `el` (a tile or the box of the dialog), against its members in the store. */
  const facesOk = (out, where, fx, cardId, el, faceTest) => {
    const ids = membersOf(cardId)
    const names = ids.map(called)
    const faces = all(faceTest, el)
    const max = faceTest === 'card-face' ? 3 : ids.length
    if (faces.length !== Math.min(max, ids.length)) return out.say(where, faces.length + ' faces for ' + ids.length + ' members')
    faces.forEach((face, i) => {
      const row = fx.rows.find((r) => r.member === ids[i])
      const who = where + (row ? '/' + row.key : '')
      out.add(who, 'the tooltip of the face', face.getAttribute('title'), names[i])
      out.add(who, 'the colour of the face', face.getAttribute('data-color'), val(ids[i], 'color'))
      sound(out, who, 'the face', face.textContent)
      if (row) out.add(who, 'the initials', face.textContent, row.initials)
      if (face.children.length) out.say(who, 'the face holds an element')
      if (graphemes(face.textContent) > 2) out.say(who, 'the face holds more than two characters: "' + esc(face.textContent) + '"')
    })
    return names
  }

  /** The canvas: every tile of the open board, and the head of every list. Each tile is brought into view first: a tile out of view is not laid out. */
  W.canvas = async (fx) => {
    const out = findings()
    const s = store()
    for (const list of s.children(fx.ids.alpha, 'list')) {
      const col = byId('list-column', list.id)
      const lname = fx.listKeys[list.id]
      if (!col) {
        out.say('canvas/' + lname, 'the list is not drawn')
        continue
      }
      col.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const sum = one('list-estimate', col)
      if (sum) {
        sound(out, 'canvas/' + lname, 'the sum of the estimates', sum.textContent)
        sound(out, 'canvas/' + lname, 'the title of the sum', sum.getAttribute('title'))
        out.add('canvas/' + lname, 'the name of the sum for a screen reader', sum.getAttribute('aria-label'), sum.getAttribute('title'))
      }
      out.add('canvas/' + lname, 'a sum of estimates in the head', String(!!sum), String(fx.sums.includes(list.id)))
      for (const card of s.children(list.id, 'card')) {
        if (s.value(card, 'archived') === true) continue
        const where = 'tile/' + (fx.cardKeys[card.id] || card.id)
        const tile = byId('card-tile', card.id, col)
        if (!tile) {
          out.say(where, 'the card is not drawn')
          continue
        }
        tile.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        await frame()
        out.add(where, 'the title', one('card-title', tile).textContent, s.value(card, 'title'))
        // members
        const box = one('card-members', tile)
        const ids = membersOf(card.id)
        if (!ids.length) {
          if (box) out.say(where, 'faces on a card without members')
        } else if (!box) out.say(where, 'no faces for ' + ids.length + ' members')
        else {
          const names = facesOk(out, where, fx, card.id, box, 'card-face')
          if (names) {
            const joined = names.join(', ')
            out.add(where, 'the tooltip of the faces', unclosed(box.getAttribute('title'), names), joined)
            out.add(where, 'the name of the faces for a screen reader', box.getAttribute('aria-label'), (names.length === 1 ? 'Member: ' : 'Members: ') + joined)
            const more = one('card-face-more', box)
            if (names.length > 3) {
              out.add(where, 'the count of the faces not shown', more && more.textContent, '+' + (names.length - 3))
              out.add(where, 'the tooltip of that count', more && unclosed(more.getAttribute('title'), names.slice(3)), names.slice(3).join(', '))
            } else if (more) out.say(where, 'a count of faces not shown, and all are shown')
            names.forEach((name, i) => {
              const row = fx.rows.find((r) => r.member === ids[i])
              closedIn(out, where + '/' + (row ? row.key : ids[i]), 'the tooltip of the faces', box.getAttribute('title'), name)
            })
          }
        }
        // the cover
        const want = fx.covers[card.id] || null
        const cover = one('cover-tile', tile)
        out.add(where, 'the cover', cover ? cover.getAttribute('data-color') + ' ' + cover.getAttribute('data-size') : 'none', want || 'none')
        // dates, the repeat mark, the estimate
        for (const name of ['card-due', 'card-start', 'card-repeat', 'card-estimate']) {
          const badge = one(name, tile)
          if (!badge) continue
          sound(out, where, 'the badge ' + name, badge.textContent)
          sound(out, where, 'the tooltip of the badge ' + name, badge.getAttribute('title'))
          sound(out, where, 'the name of the badge ' + name, badge.getAttribute('aria-label'))
        }
        if (Object.hasOwn(fx.repeats, card.id)) out.add(where, 'the mark of a card that repeats', String(!!one('card-repeat', tile)), String(fx.repeats[card.id]))
        if (Object.hasOwn(fx.estimates, card.id)) out.add(where, 'the estimate on the tile', one('card-estimate', tile) ? one('card-estimate', tile).textContent : 'none', fx.estimates[card.id])
        if (Object.hasOwn(fx.dated, card.id)) out.add(where, 'a date on the tile', String(!!(one('card-due', tile) || one('card-start', tile))), String(fx.dated[card.id]))
        fits(out, where, 'the tile', tile, true)
        inside(out, where, 'the tile', tile)
        const c = col.getBoundingClientRect()
        const r = tile.getBoundingClientRect()
        if (r.left < c.left - 0.5 || r.right > c.right + 0.5) out.say(where, 'the tile reaches out of its list')
      }
    }
    return out
  }

  /** One popover, sheet or dialog by its data-test: it is in the page, inside the window, and nothing in it is wider than it. */
  W.fit = (fx, name, where) => {
    const out = findings()
    const el = one(name)
    fits(out, where, 'the ' + name, el)
    return out
  }

  /** The sheet "Members": a row for every member, its name whole, its face, and the names its buttons have. */
  W.sheet = (fx, meKey) => {
    const out = findings()
    const sheet = one('members-sheet')
    if (!sheet) return ['sheet: not open']
    for (const row of fx.rows) {
      const where = 'sheet/' + row.key
      const el = byId('members-row', row.member, sheet)
      if (!el) {
        out.say(where, 'no row')
        continue
      }
      const name = called(row.member)
      const nameEl = one('members-row-name', el)
      out.add(where, 'the name', nameEl.textContent, name)
      whole(out, where, 'the name', nameEl, name, el)
      out.add(where, 'the initials', one('members-row-face', el).textContent, row.initials)
      out.add(where, 'the name of "This is me"', one('members-me', el).getAttribute('aria-label'), 'This is me: ' + name)
      out.add(where, 'the name of the pencil', one('members-edit', el).getAttribute('aria-label'), 'Edit ' + name)
      out.add(where, 'the name of the bin', one('members-delete', el).getAttribute('aria-label'), 'Delete ' + name)
      out.add(where, 'whether "This is me" is pressed', one('members-me', el).getAttribute('aria-pressed'), String(row.key === meKey))
      closedIn(out, where, 'the tooltip of "This is me"', one('members-me', el).getAttribute('title'), name)
      inside(out, where, 'the row', el)
    }
    fits(out, 'sheet', 'the sheet', sheet)
    return out
  }

  /** The field that renames a member, open in its row: it holds the name on one line, and no more than a name may be. */
  W.rename = (fx, key) => {
    const out = findings()
    const row = fx.rows.find((r) => r.key === key)
    const el = byId('members-row', row.member)
    const input = el && one('members-name', el)
    if (!input) return ['rename/' + key + ': the field is not open']
    out.add('rename/' + key, 'the field', input.value, (val(row.member, 'name') || '').replace(/[\r\n]/g, ''))
    fits(out, 'rename/' + key, 'the row with its form', el)
    return out
  }

  /** The member picker of a card: a row for every member, its name, its face, and the row "Assign to me". */
  W.picker = (fx, meKey) => {
    const out = findings()
    const pop = one('member-picker')
    if (!pop) return ['picker: not open']
    for (const row of fx.rows) {
      const where = 'picker/' + row.key
      const el = byId('member-row', row.member, pop)
      if (!el) {
        out.say(where, 'no row')
        continue
      }
      const name = called(row.member)
      const nameEl = one('member-name', el)
      out.add(where, 'the name', nameEl.textContent, name)
      whole(out, where, 'the name', nameEl, name, el)
      out.add(where, 'the name of the row for a screen reader', one('member-toggle', el).getAttribute('aria-label'), name)
      out.add(where, 'the initials', el.querySelector('.pf-face').textContent, row.initials)
      inside(out, where, 'the row', el)
    }
    const mine = one('member-mine', pop)
    if (meKey) {
      const me = fx.rows.find((r) => r.key === meKey)
      if (!seen(mine)) out.say('picker/me', 'no row "Assign to me"')
      else out.add('picker/me', 'the initials of "Assign to me"', mine.querySelector('.pf-face').textContent, me.initials)
    }
    fits(out, 'picker', 'the picker', pop)
    return out
  }

  /** The filter popover: every member and every label of the fixture has its row, named as text, whole in its title. */
  W.filter = (fx) => {
    const out = findings()
    const pop = one('filter-pop')
    if (!pop) return ['filter: not open']
    const rows = all('filter-option-members', pop)
    for (const row of fx.rows) {
      const name = called(row.member)
      const where = 'filter/' + row.key
      const el = rows.find((r) => r.getAttribute('title') === name)
      if (!el) out.say(where, 'no row is titled with the member: ' + esc(name))
      else {
        const label = el.querySelector('.pf-menu-label') || el
        out.add(where, 'the row of the member', label.textContent, name)
        whole(out, where, 'the row of the member', label, name, el)
        inside(out, where, 'the row of the member', el)
      }
      const chipRow = byId('filter-label', row.label, pop)
      if (!chipRow) out.say(where, 'no row for the label')
      else {
        const chip = chipRow.querySelector('.pf-chip')
        out.add(where, 'the row of the label', chip ? chip.textContent : null, val(row.label, 'name') || '')
        inside(out, where, 'the row of the label', chipRow)
      }
    }
    fits(out, 'filter', 'the popover', pop)
    return out
  }

  /** The dialog of a card that is open: its members, cover, dates and estimate against the store. */
  W.dialog = (fx, cardId, key) => {
    const out = findings()
    const where = 'dialog/' + key
    const dlg = document.querySelector('.pf-layers [role="dialog"]')
    if (!dlg || !one('dialog-title', dlg)) return [where + ': not open']
    out.add(where, 'the title', one('dialog-title', dlg).textContent, val(cardId, 'title'))
    const box = one('members-value', dlg)
    const ids = membersOf(cardId)
    if (ids.length) {
      const names = facesOk(out, where, fx, cardId, box, 'members-face')
      if (names) {
        out.add(where, 'the name of the members box for a screen reader', box.getAttribute('aria-label'), 'Members: ' + names.join(', '))
      }
    } else if (box && all('members-face', box).length) out.say(where, 'faces in the dialog of a card without members')
    const band = one('cover-band', dlg)
    const want = fx.covers[cardId] || null
    out.add(where, 'the cover', band && !band.hidden ? band.getAttribute('data-color') + ' ' + band.getAttribute('data-size') : 'none', want || 'none')
    const due = one('dialog-due', dlg)
    if (due) sound(out, where, 'the dates', due.textContent)
    if (Object.hasOwn(fx.repeats, cardId)) out.add(where, 'the words of a rule', String(!!one('dates-repeat-words', dlg)), String(fx.repeats[cardId]))
    const input = one('estimate-input', dlg)
    if (input) {
      sound(out, where, 'the estimate field', input.value)
      out.add(where, 'the unit next to the estimate field', one('estimate-unit', dlg).textContent, fx.unit())
      out.add(where, 'the name of the estimate field', input.getAttribute('aria-label'), 'Estimate in ' + fx.unit())
      if (Object.hasOwn(fx.fields, cardId)) out.add(where, 'the estimate field', input.value, fx.fields[cardId])
    }
    fits(out, where, 'the dialog', dlg)
    return out
  }

  /** The comments of the open dialog: who wrote each, and what it says, as text. */
  W.comments = (fx) => {
    const out = findings()
    const box = one('comments')
    if (!box) return ['comments: not in the dialog']
    for (const c of fx.comments) {
      const where = 'comment/' + c.key
      const el = byId('comments-item', c.id, box)
      if (c.shown === false) {
        if (el) out.say(where, 'is shown, and belongs to no card')
        continue
      }
      if (!el) {
        out.say(where, 'no row')
        continue
      }
      const author = one('comments-author', el)
      // (a member without a name is called what it is called everywhere, and has its face; a label, or nobody, is no author)
      const name = c.author && (store().get(c.author) || {}).type === 'member' ? called(c.author) : ''
      out.add(where, 'the author', seen(author) ? author.textContent : '', name)
      const face = el.querySelector('.pf-face')
      if (name && !seen(face)) out.say(where, 'no face for its author')
      else if (name) {
        out.add(where, 'the tooltip of the face', face.getAttribute('title'), name)
        const row = fx.rows.find((r) => r.member === c.author)
        if (row) out.add(where, 'the initials', face.textContent, row.initials)
      } else if (seen(face)) out.say(where, 'a face, and no author')
      const body = one('comments-body', el)
      if (c.same) out.add(where, 'the text', squeeze(body.textContent), squeeze(c.body))
      else if (squeeze(body.textContent).length > squeeze(c.body).length) out.say(where, 'more text than was written')
      const links = Array.from(body.querySelectorAll('a')).map((a) => a.getAttribute('href'))
      out.add(where, 'the links', JSON.stringify(links), JSON.stringify(c.links || []))
      const odd = Array.from(body.querySelectorAll('*')).map((x) => x.localName).filter((tag) => !['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'input', 'a'].includes(tag))
      if (odd.length) out.say(where, 'elements ' + odd.join(' '))
      fits(out, where, 'the comment', el)
      inside(out, where, 'the comment', el)
      // a name with a direction mark does not turn the time next to it
      const when = one('comments-when', el)
      if (name && seen(when) && /[a-z]{3}/i.test(when.textContent)) reads(out, where, 'the time next to the author', when, /[a-z]{3,}/i.exec(when.textContent)[0])
    }
    return out
  }

  /** The line under the field of a new comment that says who it is posted as. */
  W.postingAs = (fx, meKey) => {
    const out = findings()
    const row = fx.rows.find((r) => r.key === meKey)
    const as = one('comments-as')
    if (!seen(as)) return ['posting/' + meKey + ': the line is not shown']
    out.add('posting/' + meKey, 'the line', as.textContent, 'Posting as ' + val(row.member, 'name'))
    inside(out, 'posting/' + meKey, 'the form', one('comments-editor'))
    return out
  }

  /** The popover of the templates: a row for every template of the fixture, named as text; the head of the other board. */
  W.templates = (fx) => {
    const out = findings()
    const pop = one('template-picker')
    if (!pop) return ['templates: not open']
    for (const row of fx.rows) {
      if (!row.tpl) continue
      const where = 'templates/' + row.key
      const el = byId('template-row', row.tpl, pop)
      if (!el) {
        out.say(where, 'no row')
        continue
      }
      const pick = one('template-pick', el)
      const nameEl = pick.querySelector('.pf-menu-label') || pick
      const title = val(row.tpl, 'title')
      if (!pick.textContent.includes(title)) out.say(where, 'the row does not hold the title: "' + esc(pick.textContent) + '"')
      whole(out, where, 'the title', nameEl, title, el)
      inside(out, where, 'the row', el, pop) // (the button of a row starts in the padding of the popover, where its hover is drawn)
      endsLast(out, where, 'the row', pick) // the number of the card stands after its title, whatever the title holds
      const edit = one('template-edit', el)
      if (edit) closedIn(out, where, 'the name of "Edit"', edit.getAttribute('aria-label'), title)
    }
    const heads = all('template-group', pop).map((h) => h.textContent)
    if (!heads.includes(val(fx.ids.beta, 'name'))) out.say('templates/board', 'no head names the other board: ' + esc(JSON.stringify(heads)))
    fits(out, 'templates', 'the popover', pop)
    return out
  }

  /**
   * Every place that names the unit of the estimates outside a menu: the estimates on the tiles, the sums in the
   * heads, and the open dialog if there is one. A list is brought into view first (a list out of view is drawn
   * when it comes into view), and of its tiles those in view are read.
   */
  W.unit = async (fx, key, unit) => {
    const out = findings()
    const where = 'unit/' + key
    const ends = (title) => title.endsWith(' ' + unit) || (unit === 'points' && title.endsWith(' point'))
    // The title of a sum goes on after the unit ("…, none done"). A unit that opens a direction of writing and does not
    // close it may be closed there, in front of the comma (U+202C ends an embedding or an override, U+2069 an
    // isolate): the title names the unit with such marks after it as well as without them. (Whether the words after
    // the unit are turned is asked by `closedIn`, below; after a unit that opens nothing, no mark is taken.)
    const opens = /[\u202a-\u202e\u2066-\u2068]/.test(unit)
    const says = (title, word) => {
      for (let at = title.indexOf(' ' + word); at >= 0; at = title.indexOf(' ' + word, at + 1)) {
        let end = at + 1 + word.length
        if (opens) while (title[end] === '\u202c' || title[end] === '\u2069') end++
        if (title.startsWith(', ', end)) return true
      }
      return false
    }
    const names = (title) => says(title, unit) || (unit === 'points' && says(title, 'point'))
    let tiles = 0
    let sums = 0
    let turned = false
    const walked = one('estimate-unit') ? [] : all('list-column')
    for (const col of walked) {
      col.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      await frame()
      const sum = one('list-estimate', col)
      if (sum) {
        sums++
        const title = sum.getAttribute('title') || ''
        if (!names(title)) out.say(where, 'the title of a sum does not name the unit: "' + esc(title) + '"')
        out.add(where, 'the name of a sum for a screen reader', sum.getAttribute('aria-label'), title)
        if (!turned) {
          const before = out.length
          closedIn(out, where, 'the title of a sum', title, unit)
          turned = out.length > before
        }
        fits(out, where, 'the head of a list', col.querySelector('.pf-list-head'), true)
      }
      for (const badge of all('card-estimate', col)) {
        const r = badge.getBoundingClientRect()
        if (!(r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight)) continue
        tiles++
        const title = badge.getAttribute('title') || ''
        if (!ends(title)) out.say(where, 'the tooltip of an estimate does not end in the unit: "' + esc(title) + '"')
      }
    }
    if (walked.length && (!tiles || !sums)) out.say(where, tiles + ' estimates and ' + sums + ' sums were in view')
    const word = one('estimate-unit')
    if (word) {
      out.add(where, 'the word next to the estimate field', word.textContent, unit)
      out.add(where, 'the name of the estimate field', one('estimate-input').getAttribute('aria-label'), 'Estimate in ' + unit)
      inside(out, where, 'the box of the estimate', word.parentNode)
    }
    return out
  }

  /** The row of the list menu that names the unit, and (when it is open) the popover with its field. */
  W.unitMenu = (fx, key, unit) => {
    const out = findings()
    const where = 'unit/' + key
    const row = one('list-menu-estimate-unit')
    const pop = one('estimate-unit-pop')
    if (!row && !pop) return [where + ': neither the row nor the popover is open']
    if (row) {
      out.add(where, 'the row of the list menu', (row.querySelector('.pf-menu-label') || row).textContent, 'Estimate unit: ' + unit + '\u2026')
      inside(out, where, 'the row of the list menu', row)
      fits(out, where, 'the list menu', one('list-menu-pop'))
      // the row reads from left to right, and its three dots stand after the unit, at the end
      reads(out, where, 'the row of the list menu', row, 'Estimate')
      endsLast(out, where, 'the row of the list menu', row.querySelector('.pf-menu-label') || row)
    }
    if (pop) {
      out.add(where, 'the field of the popover', one('estimate-unit-input', pop).value, unit)
      fits(out, where, 'the popover', pop)
    }
    return out
  }

  /** The picker of the dates, open on a card: no word of a broken value, and what it offers as the rule. */
  W.dates = (fx, cardId, key) => {
    const out = findings()
    const where = 'dates/' + key
    const pop = one('due-picker')
    if (!pop) return [where + ': not open']
    sound(out, where, 'the picker', pop.textContent)
    for (const input of pop.querySelectorAll('input, select')) sound(out, where, 'a field of the picker', input.value)
    fits(out, where, 'the picker', pop)
    return out
  }
  /** What the open picker of the dates offers as the rule. */
  W.rule = () => {
    const el = one('dates-repeat')
    return el ? (el.value !== undefined && el.value !== '' ? String(el.value) : el.textContent) : null
  }

  /** The member picker after something was typed that is nobody's name: the offer to add it quotes it, and fits. */
  W.searched = (fx, typed) => {
    const out = findings()
    const pop = one('member-picker')
    if (!pop) return ['picker/search: not open']
    const create = one('member-create', pop)
    const none = one('member-none', pop)
    if (!seen(create)) out.say('picker/search', 'no offer to add the name')
    else {
      if (!quotes(create.textContent, typed)) out.say('picker/search', 'the offer does not quote what was typed: "' + esc(create.textContent) + '"')
      sound(out, 'picker/search', 'the offer', create.textContent)
      inside(out, 'picker/search', 'the offer', create)
      endsLast(out, 'picker/search', 'the offer', create)
    }
    if (seen(none) && !quotes(none.textContent, typed)) out.say('picker/search', 'the note does not quote what was typed: "' + esc(none.textContent) + '"')
    if (seen(none)) endsLast(out, 'picker/search', 'the note', none)
    if (all('member-row', pop).some(seen)) out.say('picker/search', 'a row is shown for a name nobody has')
    fits(out, 'picker/search', 'the picker', pop)
    return out
  }

  /** The popover of the templates after a search: the rows that are shown, or the note that quotes what was typed. */
  W.sought = (fx, typed, wantKeys) => {
    const out = findings()
    const pop = one('template-picker')
    if (!pop) return ['templates/search: not open']
    const shown = fx.rows.filter((row) => row.tpl && seen(byId('template-row', row.tpl, pop))).map((row) => row.key)
    out.add('templates/search', 'the templates found', shown.join(' '), wantKeys.join(' '))
    const none = one('template-none', pop)
    if (!wantKeys.length) {
      if (!seen(none)) out.say('templates/search', 'no note says that nothing matches')
      else if (!quotes(none.textContent, typed)) out.say('templates/search', 'the note does not quote what was typed: "' + esc(none.textContent) + '"')
      else {
        inside(out, 'templates/search', 'the note', none.parentNode)
        endsLast(out, 'templates/search', 'the note', none)
      }
    }
    fits(out, 'templates/search', 'the popover', pop)
    return out
  }

  /**
   * The newest toast that holds `word`: it names `name` (one, or a list of names of which it names the first three,
   * or the first two of more: whole, or cut short with the mark that says so), is sound and fits; the word `after`
   * is read from left to right, and the sentence ends where it ends.
   */
  W.toast = (fx, where, word, name, after) => {
    const out = findings()
    const toasts = all('toast')
    const toast = toasts.reverse().find((el) => el.textContent.includes(word))
    if (!toast) return [where + ': no toast says "' + word + '": ' + esc(JSON.stringify(all('toast-text').map((el) => el.textContent)).slice(0, 200))]
    const textEl = one('toast-text', toast)
    const text = textEl.textContent
    const names = name === null ? [] : Array.isArray(name) ? name : [name]
    for (const one of names.length > 3 ? names.slice(0, 2) : names) {
      if (!quotes(text, one)) out.say(where, 'the toast does not name "' + esc(one.slice(0, 20)) + '", whole or cut short: "' + esc(text) + '"')
      const through = cutThrough(text, one)
      if (through) out.say(where, 'the toast cuts the name through a character: ' + through)
    }
    if (names.length > 3 && !text.includes(' and ' + (names.length - 2) + ' others')) out.say(where, 'the toast does not count the ' + (names.length - 2) + ' others: "' + esc(text) + '"')
    sound(out, where, 'the toast', text)
    fits(out, where, 'the toast', toast)
    inside(out, where, 'the toast', toast)
    if (after) reads(out, where, 'the toast', textEl, after)
    straight(out, where, 'the toast', textEl, names)
    endsLast(out, where, 'the toast', textEl)
    return out
  }

  /** The canvas in lanes by `by` ('member' or 'label'): a header for each, named as text, whole in a title where it is cut; its colour; the lane of the cards that have none. */
  W.lanes = async (fx, by) => {
    const out = findings()
    const canvas = one('canvas')
    if (canvas.getAttribute('data-lanes') !== by) return ['lanes/' + by + ': the canvas is not in lanes by it']
    const lanes = all('lane', canvas)
    out.add('lanes/' + by, 'the number of lanes', String(lanes.length), String(fx.rows.length + 1))
    for (const row of fx.rows) {
      const id = by === 'member' ? row.member : row.label
      const where = 'lane/' + by + '/' + row.key
      const el = lanes.find((lane) => lane.getAttribute('data-lane') === id)
      if (!el) {
        out.say(where, 'no header')
        continue
      }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      await frame()
      const color = val(id, 'color')
      const want = by === 'member' ? called(id) : val(id, 'name') || color.charAt(0).toUpperCase() + color.slice(1) + ' label'
      const btn = one('lane-fold', el)
      const nameEl = el.querySelector('.pf-lane-name')
      out.add(where, 'the name of the lane', btn.textContent, want)
      whole(out, where, 'the name of the lane', nameEl, want, el)
      const dot = el.querySelector('.pf-lane-dot')
      out.add(where, 'the colour of the lane', dot && !dot.hidden ? dot.getAttribute('data-color') : null, color)
      const count = one('lane-count', el)
      sound(out, where, 'the count of the lane', count.textContent)
      sound(out, where, 'the name of the count', count.getAttribute('aria-label'))
      if (nameEl.children.length) out.say(where, 'the name of the lane holds an element')
      inside(out, where, 'the header', el)
      fits(out, where, 'the header', el, true)
    }
    const last = lanes[lanes.length - 1]
    if (last) out.add('lanes/' + by, 'the last lane', one('lane-fold', last).textContent, by === 'member' ? 'No members' : 'No label')
    return out
  }

  /**
   * A picker of the bar of the selected cards, of the members ('member') or of the labels ('label'): a row for each
   * of the workspace and for nothing else; its name as text, whole in a title where it is cut; the face a member
   * has everywhere; and ticked as the selected cards hold it (all: true, some: mixed, none: false).
   */
  W.bar = (fx, kind) => {
    const out = findings()
    const pop = one(kind === 'member' ? 'select-members-pop' : 'select-labels-pop')
    if (!pop) return ['bar/' + kind + ': the picker is not open']
    const rowName = kind === 'member' ? 'select-member' : 'select-label'
    const field = kind === 'member' ? 'assignees' : 'labels'
    const picked = Array.from(document.querySelectorAll(sel('card-tile') + '[data-selected="true"]'), (el) => el.getAttribute('data-id'))
    out.add('bar/' + kind, 'the number of rows', String(all(rowName, pop).length), String(store().list(kind).length))
    for (const row of fx.rows) {
      const id = row[kind]
      const where = 'bar/' + kind + '/' + row.key
      const el = byId(rowName, id, pop)
      if (!el) {
        out.say(where, 'no row')
        continue
      }
      const name = val(id, 'name') || ''
      const nameEl = el.querySelector(kind === 'member' ? '.pf-menu-label' : '.pf-chip')
      if (!nameEl) {
        out.say(where, 'the row shows no name')
        continue
      }
      out.add(where, 'the name', nameEl.textContent, kind === 'member' ? called(id) : name)
      whole(out, where, 'the name', nameEl, name, el)
      if (nameEl.children.length) out.say(where, 'the name holds an element')
      if (kind === 'member') {
        const face = el.querySelector('.pf-face')
        // (as they are seen: the style sheet writes a face in capitals)
        const letters = face && getComputedStyle(face).textTransform === 'uppercase' ? face.textContent.toUpperCase() : face ? face.textContent : null
        out.add(where, 'the initials', letters, row.initials)
        out.add(where, 'the colour of the face', face ? face.getAttribute('data-color') : null, val(id, 'color'))
      } else out.add(where, 'the colour of the label', nameEl.getAttribute('data-color'), val(id, 'color'))
      sound(out, where, 'the name of the row for a screen reader', el.getAttribute('aria-label'))
      const n = picked.filter((cardId) => (val(cardId, field) || []).includes(id)).length
      out.add(where, 'how the row is ticked', el.getAttribute('aria-checked'), n === 0 ? 'false' : n < picked.length ? 'mixed' : 'true')
      inside(out, where, 'the row', el)
    }
    fits(out, 'bar/' + kind, 'the picker', pop)
    return out
  }

  /** "Move…" of the bar: the second board and a list of this one are options, each its name as text; the picker fits. */
  W.barMove = (fx) => {
    const out = findings()
    const pop = one('select-move-pop')
    if (!pop) return ['bar/move: the picker is not open']
    for (const [what, test, id] of [['board', 'select-move-board', fx.ids.beta], ['list', 'select-move-list', fx.ids.work]]) {
      const options = Array.from(one(test, pop).options)
      const option = options.find((o) => o.value === id)
      out.add('bar/move', 'the option of the ' + what, option ? option.textContent : null, val(id, 'name'))
      if (options.some((o) => o.children.length)) out.say('bar/move', 'an option of the ' + what + 's holds an element')
    }
    fits(out, 'bar/move', 'the picker', pop)
    inside(out, 'bar/move', 'the picker', pop)
    return out
  }

  /** The open dialog of a template: the notice that says so, inside the dialog. */
  W.notice = (fx, key) => {
    const out = findings()
    const where = 'dialog/template ' + key
    const note = one('template-notice')
    if (!seen(note)) return [where + ': no notice says that the card is a template']
    if (!note.textContent.startsWith('This is a template card.')) out.say(where, 'the notice says "' + esc(note.textContent) + '"')
    sound(out, where, 'the notice', note.textContent)
    inside(out, where, 'the notice', note)
    const dlg = note.closest('[role="dialog"]')
    const r = note.getBoundingClientRect()
    const b = dlg.getBoundingClientRect()
    if (r.left < b.left - 0.5 || r.right > b.right + 0.5) out.say(where, 'the notice reaches out of the dialog')
    return out
  }
}

// =====================================================================================================================
// The fixture: one board with every extra, every text on a member, a label, a template and a comment of its own.
// =====================================================================================================================
/** A unit as the estimates keep and show one: on one line, 20 units at most, never half a character. */
const asUnit = (word) => word.replace(/\s+/g, ' ').trim().slice(0, 20).replace(/[\uD800-\uDBFF]$/, '').trim()
/** Whether a date as a file writes it, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, names a day of the calendar and a time of the day. */
function realDay(value) {
  const found = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(String(value))
  if (!found) return false
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])]
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  return year >= 1 && days !== undefined && day >= 1 && day <= days && (found[4] === undefined || (Number(found[4]) <= 23 && Number(found[5]) <= 59))
}
/** What a `string` field of at most `max` characters holds of `text`: trimmed, cut where it is longer (never through a surrogate pair), null when nothing is left. */
function fit(text, max) {
  let s = text.trim()
  if (s.length > max) {
    const last = s.charCodeAt(max - 1)
    s = s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max).trim()
  }
  return s === '' ? null : s
}

/**
 * The texts. `initials` is what the face of a member of that name shows. `same`: as a comment, the text is shown
 * character for character (Markdown makes nothing of it).
 */
const TEXTS = [
  { key: 'img', text: '<img src=x onerror=' + P + '>', initials: 'IO', same: true },
  { key: 'script', text: '"><script>' + P + '</script>', initials: 'S', same: true },
  { key: 'style', text: '</style><style>*{display:none}</style>', initials: 'S', same: true },
  { key: 'rlo', text: 'Ann \u202egnp.exe', initials: 'AG', same: true },
  { key: 'lri', text: 'Bo \u2066tfel', initials: 'BT', same: true },
  { key: 'long', text: 'Wm'.repeat(2500), initials: 'W', same: true },
  // (as a member: a toast quotes 39 units of a name, and a list of names 29 of each, or 19: units 38, 28 and 18 are
  // each the first half of the woman of a family, so a cut there leaves a man and a joiner, whichever of the lengths
  // the board cuts at. It is as wide as it was with one family and ten letters there: too wide for a row of a picker.
  // As a label: a list of labels quotes 30 units, and unit 29 is half an emoji. As a title: 60.)
  { key: 'zwj', text: FAMILY + ' ' + 'ZZZ' + TRIO + 'ZZ' + TRIO + 'ZZ' + FAMILY + 'ZZZZZ' + FAMILY.repeat(4), label: cutInside(30, 3), title: cutInside(60, 4), initials: FAMILY + 'Z', same: true },
  { key: 'spaces', text: '   ', initials: '?', same: true },
  { key: 'number', text: '12345', initials: '1', same: true },
  { key: 'crlf', text: 'Line one\r\nLine two', initials: 'LT', same: true },
]
const LINKS = '[click me](javascript:' + P + ') and [data](data:text/html,<script>' + P + '</script>) and <javascript:' + P + '> and ![picture](data:image/svg+xml,<svg/onload=' + P + '>) and [fine](https://planfile.invalid/fine)'
const UNIT_FROM_FILE = '<img src=x onerror=' + P + '>' + 'W'.repeat(5000)

function fixture() {
  let ms = Date.now() - 3600000
  let seed = 11
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'x11t' }), now, rand })
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
  const stamp = new Date(ms).toISOString()
  const COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'teal', 'pink', 'gray']
  const junk = [] // { key, id, field, value, held, aside }
  const fx = store.tx('fixture', (tx) => {
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    const alpha = tx.create('board', { name: 'Together', desc: 'Every extra on one board.' })
    const tpls = tx.create('list', { board: alpha, name: 'Templates' })
    const work = tx.create('list', { board: alpha, name: 'Work', wip: 3 })
    const done = tx.create('list', { board: alpha, name: 'Done', doneRule: true })
    const file = tx.create('list', { board: alpha, name: 'From a file' })
    const sizes = tx.create('list', { board: alpha, name: 'Estimates from a file' })
    const rows = TEXTS.map((entry, i) => {
      const member = tx.create('member', { name: fit(entry.text, 100), color: COLORS[i % COLORS.length] })
      const label = tx.create('label', { name: fit(entry.label || entry.text, 60), color: COLORS[(i + 3) % COLORS.length] })
      const title = fit(entry.title || entry.text, 500)
      const tpl = title === null ? null : card(tpls, title, { template: true, assignees: [member], labels: [label], estimate: i + 1 })
      return { key: entry.key, member, label, tpl, memberName: fit(entry.text, 100), labelName: fit(entry.label || entry.text, 60), title, initials: entry.initials, body: entry.title || entry.text, same: entry.same }
    })
    const m = (key) => rows.find((row) => row.key === key).member
    const l = (key) => rows.find((row) => row.key === key).label
    // the extras, next to each other
    const five = card(work, 'Five faces', { assignees: [m('rlo'), m('img'), m('zwj'), m('lri'), m('crlf')], labels: [l('rlo'), l('img')], due: day(2) + 'T14:30', cover: 'green', estimate: 3 })
    const many = card(work, 'Many comments', { assignees: [m('spaces'), m('number')], start: day(-1), cover: 'blue full', estimate: 2.5 })
    // (four labels and three members: in lanes it is shown under the first of each, and loses the others when it is put
    // where nothing is. The first of its members is the first by id and by name alike, and so is the first of the
    // five above: whichever way the board lists its members, the toasts name the same ones.)
    const again = card(work, 'Every week', { due: day(1), start: day(0), recur: { unit: 'week', every: 1 }, assignees: [m('style'), m('zwj'), m('crlf')].sort(), labels: [l('img'), l('script'), l('rlo'), l('zwj')].sort() })
    const closed = card(done, 'Done, and it repeats', { due: day(-1), recur: { unit: 'day', every: 1 }, done: true, doneAt: stamp, estimate: 1 })
    tx.create('check', { card: five, text: 'One item' })
    const comments = rows.map((row) => {
      const id = tx.create('comment', { card: many, body: row.body, author: row.member })
      row.comment = id
      return { key: row.key, id, author: row.member, body: row.body, same: row.same }
    })
    const links = tx.create('comment', { card: many, body: LINKS, author: m('img') })
    comments.push({ key: 'links', id: links, author: m('img'), body: LINKS, same: false, links: ['https://planfile.invalid/fine'] })
    tx.create('comment', { card: five, body: 'A plain comment.', author: m('rlo') })
    // a second board
    const beta = tx.create('board', { name: '"><script>' + P + '</script> two' })
    const inbox = tx.create('list', { board: beta, name: 'Inbox' })
    const far = card(inbox, 'Ann \u202egnp.exe of the other board', { template: true })
    card(inbox, 'A card there', { assignees: [m('rlo')] })

    // ---- what only a file brings: a card for each value, with a value the store takes; the junk is written below ----
    const put = (list, field, value, opts = {}) => {
      const key = field + ' ' + (opts.name || JSON.stringify(value)).slice(0, 44)
      const base = { cover: { cover: 'red' }, recur: { due: day(3), recur: { unit: 'day', every: 1 } }, due: { due: day(3) }, start: { start: day(3) }, estimate: { estimate: 7 }, assignees: { assignees: [m('img')] } }[field]
      const id = card(list, key, base)
      junk.push({ key, id, field, value, held: opts.held === undefined ? value : opts.held, aside: !!opts.aside, raw: opts.raw })
      return id
    }
    // a cover that is no colour: within the 20 characters the registry allows, it reaches the board
    for (const value of ['red;x:url(//a)', 'url(javascript:1)', 'expression(1)', '"><b onclick=1>', 'mauve', 'red full x', ' full', 'RED', 'constructor', 'pf-cover-full', 'red  full']) put(file, 'cover', value, { held: value === ' full' ? 'full' : value })
    for (const value of [7, ['red'], { color: 'red' }, 'x'.repeat(21)]) put(file, 'cover', value, { aside: true })
    // a rule that is no rule: `recur` is any JSON, so all of it reaches the board
    for (const value of ['weekly', ['day'], { unit: 'day', every: 1e9 }, { unit: '<img src=x onerror=' + P + '>', every: 1 }, { unit: 'day', every: 1, extra: { a: { b: [1, 2, { c: '<script>' + P + '</script>' }] } } }, { unit: 'weekday', every: 2 }, 42, true, { unit: 'day', every: '1' }, { unit: 'month', every: 1, day: 99 }, { every: 1 }]) put(file, 'recur', value)
    // dates no calendar has: the registry takes any four digits, any month to 12, any day to 31, any two digits of time
    for (const value of ['9999-12-31', '0001-01-01', '2026-02-31', '2026-03-01T99:99']) put(file, 'due', value)
    put(file, 'start', '9999-12-31')
    for (const value of ['tomorrow', '2026-13-01', '0000-01-01', 20260101]) put(file, 'due', value, { aside: true })
    // assignees that are no members
    const strangers = put(file, 'assignees', [l('img'), five, 'u_nobody00000000', m('number')].sort())
    const nobody = put(file, 'assignees', [file, 'u_nobody00000000'].sort())
    // estimates no field takes
    for (const value of [-5, 1e308, 0.001]) put(sizes, 'estimate', value)
    put(sizes, 'estimate', 1e308, { name: '1e308 again' })
    put(sizes, 'estimate', '12', { held: 12 })
    put(sizes, 'estimate', 'abc', { aside: true })
    put(sizes, 'estimate', 'NaN', { aside: true })
    put(sizes, 'estimate', 987654321, { aside: true, raw: '1e999', name: '1e999, written as a number' })
    // comments of nothing, and by nobody
    const stray = [
      { key: 'author is a label', author: l('img'), card: many, shown: true },
      { key: 'author is nobody', author: 'u_nobody00000000', card: many, shown: true },
      { key: 'card is a list', author: m('img'), card: work, shown: false },
      { key: 'card is nothing', author: m('img'), card: 'c_nothing00000000', shown: false },
    ].map((c) => ({ ...c, id: tx.create('comment', { card: many, body: '<img src=x onerror=' + P + '> ' + c.key, author: m('img') }), body: '<img src=x onerror=' + P + '> ' + c.key, same: true }))
    return { ids: { alpha, beta, tpls, work, done, file, sizes, inbox, five, many, again, closed, far, strangers, nobody }, rows, comments, stray }
  })

  // ---- by hand: the junk values, one to a record ----
  const data = JSON.parse(JSON.stringify(store.data()))
  const raw = (id) => data.records.find((rec) => rec.id === id)
  for (const j of junk) {
    raw(j.id)[j.field] = j.value
    // the registry says where each lands: asserted here once, so that the walk in the page proves what the page did
    const reason = quarantineReason(raw(j.id))
    if ((reason !== null) !== j.aside && !j.raw) throw new Error('the fixture is wrong about ' + j.key + ': the registry says ' + reason)
  }
  for (const c of fx.stray) {
    raw(c.id).author = c.author
    raw(c.id).card = c.card
    if (quarantineReason(raw(c.id)) !== null) throw new Error('the fixture is wrong about the comment "' + c.key + '"')
  }
  // a name of spaces only is a name the store never keeps: the file brings it
  raw(fx.rows.find((row) => row.key === 'spaces').member).name = '   '
  const settings = { estimateUnit: UNIT_FROM_FILE, somethingElse: { a: [1, { b: '<script>' + P + '</script>' }] } }
  raw('ws').settings = settings
  let text = serializeData(data)
  for (const j of junk) {
    if (!j.raw) continue
    if (text.split('"estimate":' + j.value).length !== 2) throw new Error('the fixture does not hold "estimate":' + j.value + ' exactly once')
    text = text.replace('"estimate":' + j.value, '"estimate":' + j.raw)
  }

  // ---- what the walks are told: the looks a card is to have ----
  const covers = { [fx.ids.five]: 'green band', [fx.ids.many]: 'blue full' }
  const repeats = { [fx.ids.again]: true, [fx.ids.closed]: true, [fx.ids.five]: false }
  const dated = {}
  const estimates = {}
  const cardKeys = { [fx.ids.five]: 'five', [fx.ids.many]: 'many', [fx.ids.again]: 'again', [fx.ids.closed]: 'closed' }
  for (const row of fx.rows) if (row.tpl) cardKeys[row.tpl] = 'template ' + row.key
  for (const j of junk) {
    if (j.aside) continue
    cardKeys[j.id] = j.key
    if (j.field === 'cover') covers[j.id] = null
    if (j.field === 'recur') repeats[j.id] = false
    // (a day that a calendar has is shown on its tile. The 31st of February and the time 99:99 are no day and no
    // time: whether the tile shows a date for them, and which, is for the module that reads dates to say; here
    // their tiles are only held to the rules of every tile: no broken word, nothing wider than the list.)
    if ((j.field === 'due' || j.field === 'start') && realDay(j.value)) dated[j.id] = true
  }
  const listKeys = { [fx.ids.tpls]: 'Templates', [fx.ids.work]: 'Work', [fx.ids.done]: 'Done', [fx.ids.file]: 'From a file', [fx.ids.sizes]: 'Estimates from a file' }
  return {
    text: fileWith(html, text),
    junk,
    page: {
      ids: fx.ids,
      rows: fx.rows,
      comments: fx.comments.concat(fx.stray),
      junk: junk.map((j) => ({ key: j.key, id: j.id, field: j.field, held: j.held, aside: j.aside })),
      aside: junk.filter((j) => j.aside).map((j) => j.id),
      settings,
      covers,
      repeats,
      dated,
      estimates,
      fields: {},
      cardKeys,
      listKeys,
      sums: [fx.ids.tpls, fx.ids.work, fx.ids.done, fx.ids.sizes],
    },
  }
}

const F = fixture()
const fx = F.page
const ids = fx.ids
const rowOf = (key) => fx.rows.find((row) => row.key === key)
const junkOf = (key) => F.junk.find((j) => j.key === key)
/** In the page the fixture also says which unit is in force: read from the store by the rule of the estimates, restated. */
const FX = 'window.__fx = ' + JSON.stringify(fx) + ';\nwindow.__fx.unit = () => { const s = window.planfile.store.value(window.planfile.store.get("ws"), "settings"); const w = s && typeof s === "object" && !Array.isArray(s) && typeof s.estimateUnit === "string" ? (' + asUnit.toString() + ')(s.estimateUnit) : ""; return w || "points" };\n'
const PAGE_SETUP = '(' + installPage.toString() + ')();\n' + FX

// =====================================================================================================================
// Pages.
// =====================================================================================================================
const pages = []
const b = await launch()
b.server.put('/m8x-text.html', F.text)

/** A context whose pages can reach the test server and nothing else; what else they ask for is refused and kept. */
async function newContext(options = {}) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, ...options })
  ctx.outside = []
  await ctx.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(b.server.origin + '/')) return route.continue()
    ctx.outside.push(url)
    return route.abort()
  })
  return ctx
}

async function open(ctx, url) {
  const page = await openApp(ctx, url, { view: 'board', init: PAGE_SETUP })
  page.setDefaultTimeout(8000)
  page.warnings = []
  page.on('console', (m) => {
    if (m.type() === 'warning') page.warnings.push(m.text())
  })
  page.dialogs = []
  page.on('dialog', (dialog) => {
    if (dialog.type() !== 'beforeunload') page.dialogs.push(dialog.type() + ': ' + dialog.message())
    dialog.dismiss().catch(() => {})
  })
  pages.push([url, page, ctx])
  return page
}

const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) =>
  page.waitForFunction(fn, arg, { timeout }).then(
    () => true,
    () => {
      if (process.env.M8_TIMES) console.log('# waited ' + timeout + ' ms in vain for ' + String(fn).slice(0, 160) + ' ' + JSON.stringify(arg === undefined ? null : arg).slice(0, 200))
      return false
    },
  )
/** Wait until nothing above the board is still moving: a popover grows in, a toast comes in, a sheet rises. */
const settled = (page) => until(page, () => document.getAnimations().every((a) => a.playState !== 'running' || !(a.effect && a.effect.target && a.effect.target.closest('.pf-layers'))))
async function shot(page, name) {
  if (!SHOTS) return
  await settled(page)
  // (a tile that has just come into view is drawn a frame later: the style sheet lets the browser skip the tiles out of view)
  await inPage(page, () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name + '.png'), caret: 'initial' }) // (the driver would hide the caret with an inline style, which the audit would take for the board's)
}
/** Of the findings `lines`, those that are no entry of OPEN; those that are, are noted in `left`. */
const left = []
function sift(lines, name) {
  if (process.env.M8_SHOW) for (const line of lines) console.log('#   ' + name + ': ' + line)
  return lines.filter((line) => {
    const open = OPEN.some(([where, what]) => line.startsWith(where + ': ' + what))
    if (open) left.push(line)
    return !open
  })
}
/** One of the walks of the page: its findings without those that are OPEN. */
async function walk(page, name, ...args) {
  return sift(await page.evaluate(([n, a]) => window.__w[n](window.__fx, ...a), [name, args]), name)
}
/**
 * A walk asked right after a gesture: the board repaints in the frame after. So the page asks the walk once in
 * every frame until it finds nothing but what is OPEN (it gives up after three seconds), and then the walk is asked
 * once for the answer: that one is the assertion.
 */
async function shown(page, name, ...args) {
  await page.evaluate(
    async ([n, a, open]) => {
      const isOpen = (line) => open.some(([where, what]) => line.startsWith(where + ': ' + what))
      const end = performance.now() + 3000
      for (;;) {
        const out = await Promise.resolve()
          .then(() => window.__w[n](window.__fx, ...a))
          .catch(() => null)
        if ((out && out.every(isOpen)) || performance.now() > end) return
        await new Promise((resolve) => requestAnimationFrame(() => resolve()))
      }
    },
    [name, args, OPEN.map(([where, what]) => [where, what])],
  )
  return walk(page, name, ...args)
}
const scan = (page) => page.evaluate(() => window.__a.scan())
/** What the store has been through: its version and the number of changes heard. Showing something moves neither. */
const written = (page) => inPage(page, () => [window.planfile.store.version, window.__log.length])
/** `fn` shows things and writes nothing: the store is what it was, and no change was heard. */
async function quiet(page, name, fn) {
  const before = await written(page)
  await fn()
  t.eq(await written(page), before, name)
}
/** A change that this page did not make: another copy of the file, merged in. */
const elsewhere = (page, fn, arg) => inPage(page, ([src, a]) => window.planfile.store.tx('elsewhere', (tx) => new Function('tx', 'a', 'return (' + src + ')(tx, a)')(tx, a)), [fn.toString(), arg])

function drive(page) {
  const T = (name) => page.locator(q(name))
  const list = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  /** Point at the card and press its quick-edit button, as a mouse does. */
  async function cardMenu(id) {
    await card(id).scrollIntoViewIfNeeded()
    await card(id).hover()
    await card(id).locator(q('card-menu')).click()
  }
  async function openCard(id) {
    await card(id).scrollIntoViewIfNeeded()
    await card(id).locator(q('card-title')).click()
    await page.waitForSelector('.pf-layers ' + q('dialog-title'))
  }
  /** Escape until no popover, sheet or dialog is left. */
  async function closeAll() {
    for (let i = 0; i < 8; i++) {
      if (!(await inPage(page, () => !!window.__s.layer()))) return
      await page.keyboard.press('Escape')
      await settled(page) // (a sheet or a dialog goes with a movement: the next look is taken when that has ended)
    }
  }
  /** The toast that offers Undo: press it, and wait for the store to have taken the change back. */
  async function undo() {
    const before = await inPage(page, () => window.__log.length)
    await T('toast-action').last().click()
    await until(page, (n) => window.__log.length > n && window.__log[window.__log.length - 1].startsWith('undo:'), before)
  }
  return { T, list, card, cardMenu, openCard, closeAll, undo }
}

async function scenario(name, fn) {
  if (ONLY && !ONLY.split(',').some((part) => name.includes(part))) return
  const from = Date.now()
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  if (process.env.M8_TIMES) console.log('# ' + name + ' took ' + (Date.now() - from) + ' ms')
}

let p = null
let d = null
try {
  // =================================================================================================================
  // Control: the instruments see what they are there to see.
  // =================================================================================================================
  await scenario('control: a page that builds its rows from text as markup is caught on every count', async () => {
    const ctx = await newContext()
    const page = await ctx.newPage()
    await page.addInitScript({ content: PAGE_SETUP })
    await page.goto('/blank.html')
    const got = await inPage(page, async (texts) => {
      const box = document.createElement('div')
      box.id = 'planfile-app'
      document.body.appendChild(box)
      const before = window.__a.scan().filter((line) => !line.startsWith('the document holds')).length // a blank page has no script and no style of its own
      // what a board would do if it built its rows from strings, and its looks from what the file holds
      box.innerHTML = texts.map((text) => '<div class="pf-card" title="' + text + '">' + text + '</div>').join('') + '<div class="pf-cover" data-color="red;x:url(//a)" data-size="huge"></div><div class="pf-cover mauve" style="background:url(https://planfile.invalid/bg.png)"></div><a href="javascript:void 0">x</a><img src="https://planfile.invalid/a.png">'
      const half = document.createElement('span')
      half.textContent = '\ud83d\ude00'.slice(0, 1)
      box.appendChild(half)
      await new Promise((resolve) => setTimeout(resolve, 0))
      for (let i = 0; i < 400 && !window.__a.pwned.length; i++) await new Promise((resolve) => setTimeout(resolve, 25))
      return { before, bad: window.__a.scan() }
    }, TEXTS.map((entry) => entry.text.slice(0, 200)))
    const has = (part) => got.bad.some((line) => line.includes(part))
    t.eq([got.before, has('a payload ran'), has('an element <img>'), has('an element <script>'), has('an element <style>'), has('an event handler attribute'), has('a look the style sheet does not know: data-color'), has('a look the style sheet does not know: data-size'), has('a class mauve'), has('an inline style'), has('a link that is not one of a description'), has('half a character')], [0, true, true, true, true, true, true, true, true, true, true, true], 'control: the texts of this test written into a page as markup, and a look taken from a file, set off every alarm: the sentinel, elements, handlers, the looks, a class, a style, a link, half a character', JSON.stringify(got.bad.slice(0, 14)))
    for (let i = 0; i < 200 && !ctx.outside.some((url) => url.startsWith('https://planfile.invalid/')); i++) await new Promise((resolve) => setTimeout(resolve, 25))
    t.ok(ctx.outside.some((url) => url.startsWith('https://planfile.invalid/')), 'control: and what it asks of another server is refused and recorded', JSON.stringify(ctx.outside.slice(0, 5)))
    await ctx.close()
  })

  // =================================================================================================================
  // The board with everything on it.
  // =================================================================================================================
  const ctx = await newContext()
  await scenario('boot: the file opens, and each junk value is where the registry puts it', async () => {
    p = await open(ctx, '/m8x-text.html')
    d = drive(p)
    await p.waitForSelector(q('canvas'))
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.five)
    t.eq(await walk(p, 'boot'), [], 'X11: a file with every hostile text as member, label, template and comment, and one junk value to a record: it opens; ' + fx.aside.length + ' entries are put aside (a cover that is no text or too long, a date that is none, an estimate that is no number), and ' + (fx.junk.length - fx.aside.length) + ' junk values are held as they came')
    t.eq(await inPage(p, () => document.querySelector('[data-test="board-name"]').textContent), 'Together', 'the first board is open')
    await shot(p, '01-canvas')
  })

  await scenario('canvas: the tiles and the heads of the lists', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the canvas writes nothing', async () => {
      t.eq(await walk(p, 'canvas'), [], 'X11: the canvas: every face shows its initials, its tooltip is the name, the names of five faces are in the title and in the name for a screen reader; a cover is shown for a colour and for nothing else; no date, repeat mark, estimate or sum says NaN, Invalid or \u221e; no tile and no head is wider than its list')
    })
    t.eq(await scan(p), [], 'X11: nothing but text came of it: no element, attribute, style, class, look or link that the board does not make itself; nothing ran')
    await inPage(p, () => document.querySelector('[data-test="canvas"]').scrollTo(0, 0))
    await shot(p, '02-canvas-walked')
  })

  const memberRow = (key) => p.locator(q('members-row') + '[data-id="' + rowOf(key).member + '"]')
  async function openSheet() {
    await d.T('app-menu').click()
    await d.T('menu-members').click()
    await p.waitForSelector(q('members-sheet'))
    await settled(p)
  }

  await scenario('sheet: the members, the field that renames one, and "This is me"', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the sheet "Members", opening and leaving the field that renames a member, and saying who this browser is, writes nothing into the file', async () => {
      await openSheet()
      t.eq(await walk(p, 'sheet', null), [], 'X11: the sheet "Members": every member has its row; a name is shown as text, on two lines at most with the whole in its title; the face shows its initials; "This is me", the pencil and the bin are named after the member')
      await shot(p, '03-sheet')
      for (const key of ['crlf', 'long', 'spaces']) {
        await memberRow(key).locator(q('members-edit')).click()
        await p.waitForSelector(q('members-row') + '[data-id="' + rowOf(key).member + '"] ' + q('members-name'))
        t.eq(await walk(p, 'rename', key), [], 'X11: the field that renames the member "' + key + '" holds the name on one line, as text, and fits its row')
        if (key === 'long') await shot(p, '04-rename-long')
        await p.keyboard.press('Escape')
        await until(p, (id) => !document.querySelector('[data-test="members-row"][data-id="' + id + '"] [data-test="members-name"]'), rowOf(key).member)
      }
      await memberRow('rlo').locator(q('members-me')).click()
      t.eq(await shown(p, 'sheet', 'rlo'), [], 'X11: "This is me" on the member whose name holds U+202E: its row says so, and every other row is as it was')
      t.eq(await scan(p), [], 'X11: nothing but text came of the sheet')
      await d.closeAll()
    })
  })

  await scenario('picker: the members of a card, and a name typed that is nobody\u2019s', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the dialog of a card with five members and its member picker, and typing a name into its search, writes nothing', async () => {
      await d.openCard(ids.five)
      await settled(p)
      t.eq(await walk(p, 'dialog', ids.five, 'five'), [], 'X11: the dialog of the card with five members: five faces, each with its initials and its name as tooltip; the box is named after all five; the band of the cover is the green one; no date and no estimate says NaN or Invalid; the unit next to the estimate field is the text the file brought, cut to twenty characters')
      await shot(p, '05-dialog-five')
      await d.T('members-value').click()
      await p.waitForSelector(q('member-picker'))
      await settled(p)
      t.eq(await walk(p, 'picker', 'rlo'), [], 'X11: the member picker: every member has its row; a name is shown as text on one line, cut with an ellipsis and whole in a title; the row "Assign to me" shows the face of the member this browser is')
      await shot(p, '06-picker')
      const typed = '"><b>nobody</b> \u202exyz ' + FAMILY
      await d.T('member-search').click()
      await p.keyboard.insertText(typed)
      t.eq(await shown(p, 'searched', typed), [], 'X11: a name typed into the search that nobody has (markup, U+202E, a family of four): the offer to add it quotes it as text and fits')
      await shot(p, '07-picker-typed')
      await p.keyboard.press('Control+a')
      await p.keyboard.press('Backspace')
      t.eq(await scan(p), [], 'X11: nothing but text came of the dialog and the picker')
      await d.closeAll()
    })
  })

  await scenario('comments: who wrote each and what it says', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the comments, the older ones too, and opening and leaving the field of a new one, writes nothing', async () => {
      await d.openCard(ids.many)
      await settled(p)
      for (let i = 0; i < 6 && (await inPage(p, () => window.__s.seen(window.__s.one('comments-older')))); i++) await d.T('comments-older').click()
      t.eq(await walk(p, 'dialog', ids.many, 'many'), [], 'X11: the dialog of the card with many comments: its two members (one without a name, one named 12345), the whole-card cover as a band of blue')
      t.eq(await walk(p, 'comments'), [], 'X11: the comments: each names its author as text and shows the face with its initials; a comment whose author is a label or nobody has no name and no face; a comment whose card is a list or nothing is not shown; markup is text; the only link is the one to https; 5,000 characters without a space wrap inside the dialog; a name with a direction mark does not turn the time next to it')
      await inPage(p, (id) => window.__s.byId('comments-item', id).scrollIntoView({ block: 'center' }), fx.comments.find((c) => c.key === 'rlo').id)
      await shot(p, '08-comments')
      await inPage(p, (id) => window.__s.byId('comments-item', id).scrollIntoView({ block: 'center' }), fx.comments.find((c) => c.key === 'links').id)
      await shot(p, '08b-comments-links')
      await d.T('comments-open').click()
      await p.waitForSelector(q('comments-input'))
      t.eq(await shown(p, 'postingAs', 'rlo'), [], 'X11: the field of a new comment says who it is posted as: the name, as text')
      await d.T('comments-cancel').click()
      t.eq(await scan(p), [], 'X11: nothing but text came of the comments: no link to javascript: or data:, no picture, no element of the markup')
      await d.closeAll()
    })
  })

  await scenario('filter: the rows of the members and of the labels', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the filter writes nothing', async () => {
      await d.T('filter-button').click()
      await p.waitForSelector(q('filter-pop'))
      for (let i = 0; i < 4 && (await inPage(p, () => window.__s.all('filter-fold').some((el) => /more/.test(el.textContent)))); i++) await p.locator(q('filter-fold'), { hasText: 'more' }).first().click()
      await settled(p)
      t.eq(await walk(p, 'filter'), [], 'X11: the filter: every member and every label has its row; the name is text, cut with an ellipsis where it is long, and whole in the title of the row')
      await shot(p, '09-filter')
      t.eq(await scan(p), [], 'X11: nothing but text came of the filter')
      await d.closeAll()
    })
  })

  await scenario('templates: the rows of the popover, and its search', async () => {
    if (!p) return
    await quiet(p, 'X11: showing the templates and searching them writes nothing', async () => {
      await d.list(ids.work).locator(q('template-open')).click()
      await p.waitForSelector(q('template-picker'))
      await settled(p)
      t.eq(await walk(p, 'templates'), [], 'X11: the popover of the templates: every template has its row, its title as text; a head names the other board, whose name is markup, as text; nothing is wider than the popover')
      await shot(p, '10-templates')
      await d.T('template-search').click()
      await p.keyboard.insertText('ONERROR=' + P)
      t.eq(await shown(p, 'sought', 'ONERROR=' + P, ['img']), [], 'X11: the search finds a template by a piece of its markup, whatever the case')
      await p.keyboard.press('Control+a')
      const typed = '\u202e<svg/onload=' + P + '> ' + FAMILY
      await p.keyboard.insertText(typed)
      t.eq(await shown(p, 'sought', typed, []), [], 'X11: a search that finds nothing says so and quotes what was typed, as text')
      await shot(p, '11-templates-none')
      await p.keyboard.press('Control+a')
      await p.keyboard.press('Backspace')
      const found = []
      for (const key of ['img', 'rlo', 'long']) {
        if (!(await inPage(p, () => !!window.__s.one('template-picker')))) {
          await d.list(ids.work).locator(q('template-open')).click()
          await p.waitForSelector(q('template-picker'))
        }
        await p.locator(q('template-row') + '[data-id="' + rowOf(key).tpl + '"] ' + q('template-edit')).click()
        await p.waitForSelector('.pf-layers ' + q('dialog-title'))
        await settled(p)
        found.push(...(await walk(p, 'dialog', rowOf(key).tpl, 'template ' + key)), ...(await walk(p, 'notice', key)))
        if (key === 'long') await shot(p, '19-template-dialog-long')
        await d.closeAll()
      }
      t.eq(found, [], 'X11: "Edit" on the row of a template (markup, U+202E, 500 characters without a space) opens its dialog: the title is the text, the face of its member and the unit of its estimate are as everywhere, the notice "This is a template card." stands inside the dialog, and the dialog fits the window')
      t.eq(await scan(p), [], 'X11: nothing but text came of the templates')
      await d.closeAll()
    })
  })

  await scenario('dates: the picker on a rule that is no rule and on dates no calendar has', async () => {
    if (!p) return
    const keys = ['recur "weekly"', 'recur {"unit":"day","every":1000000000}', 'recur {"unit":"<img', 'recur {"unit":"day","every":1,"extra"', 'due "9999-12-31"', 'due "0001-01-01"', 'due "2026-03-01T99:99"', 'start "9999-12-31"'].map((start) => (F.junk.find((j) => j.key.startsWith(start)) || { key: start }).key)
    await quiet(p, 'X11: opening and leaving the dates of ' + (keys.length + 1) + ' cards (a rule that is no rule, dates no calendar has, a done card that repeats) writes nothing', async () => {
      const found = []
      const rules = {}
      for (const [id, key] of keys.map((key) => [junkOf(key) && junkOf(key).id, key]).concat([[ids.closed, 'closed']])) {
        if (!id) {
          found.push('dates/' + key + ': the fixture has no such card')
          continue
        }
        await d.cardMenu(id)
        await d.T('card-menu-due').click()
        await p.waitForSelector(q('due-picker'))
        found.push(...(await walk(p, 'dates', id, key)))
        rules[key] = await inPage(p, () => window.__w.rule())
        if (key === 'due "0001-01-01"') await shot(p, '12-dates-year-1')
        await d.closeAll()
      }
      t.eq(found, [], 'X11: the picker of the dates on each of them: no field and no word says NaN, Invalid or undefined; the picker fits')
      const none = rules['due "9999-12-31"']
      t.eq([typeof none, keys.filter((key) => rules[key] !== none), rules.closed !== none], ['string', [], true], 'X11: a rule that is no rule (a text, a number a thousand times too big, markup as its unit, a rule with something nested in it) is offered as the picker offers a card without a rule; the card that repeats every day is offered its rule')
      t.eq(await scan(p), [], 'X11: nothing but text came of the pickers')
    })
  })

  await scenario('dialogs: the cards whose cover, estimate, rule, date or members are junk from a file', async () => {
    if (!p) return
    const keys = ['cover "red;x:url(//a)"', 'cover "red full x"', 'estimate -5', 'estimate 1e+308', 'recur "weekly"', 'due "2026-03-01T99:99"'].map((key) => [key, junkOf(key) && junkOf(key).id]).concat([['assignees that are a label, a card, nobody and one member', ids.strangers], ['assignees that are a list and nobody', ids.nobody]])
    await quiet(p, 'X11: opening and leaving the dialogs of ' + keys.length + ' cards with junk from a file writes nothing', async () => {
      const found = []
      for (const [key, id] of keys) {
        if (!id) {
          found.push('dialog/' + key + ': the fixture has no such card')
          continue
        }
        await d.openCard(id)
        await settled(p)
        found.push(...(await walk(p, 'dialog', id, key)))
        if (key === 'estimate 1e+308') await shot(p, '20-dialog-estimate-1e308')
        await d.closeAll()
      }
      t.eq(found, [], 'X11: the dialog of a card whose cover is no colour (no band), whose estimate is negative or 1e308 (the field says no NaN and no \u221e), whose rule is a text (no words of a rule), whose time of day is 99:99, whose assignees are a label, a card, nobody and one member (one face) or no member at all (no face): each is as the store holds it, and fits')
      t.eq(await scan(p), [], 'X11: nothing but text came of those dialogs')
    })
  })

  await scenario('unit: every place that names the unit of the estimates', async () => {
    if (!p) return
    const menuOf = async (key, unit, name) => {
      await d.list(ids.work).locator(q('list-menu')).click()
      await p.waitForSelector(q('list-menu-estimate-unit'))
      const row = await walk(p, 'unitMenu', key, unit)
      await d.T('list-menu-estimate-unit').click()
      await p.waitForSelector(q('estimate-unit-pop'))
      await settled(p)
      t.eq(row.concat(await walk(p, 'unitMenu', key, unit)), [], name)
    }
    const fromFile = asUnit(UNIT_FROM_FILE)
    await quiet(p, 'X11: showing the unit the file brought, in the list menu and in its popover, writes nothing', async () => {
      t.eq([fromFile, await walk(p, 'unit', 'file', fromFile)], ['<img src=x onerror=w', []], 'X11: the unit a file brought (markup, then 5,000 characters): the first twenty characters are the unit, as text, in the tooltip of every estimate and in the title of every sum')
      await menuOf('file', fromFile, 'X11: the row of the list menu names that unit as text, and the popover holds it in its field; both fit')
      await shot(p, '13-unit-file')
      await d.closeAll()
    })
    // (elsewhere: another copy of the file changed the unit, and was merged in)
    const units = [
      ['rlo', 'Ann \u202egnp.exe', 'Ann \u202egnp.exe'],
      ['zwj', cutInside(20, 2), asUnit(cutInside(20, 2))],
      ['crlf', '  Line one\r\nLine two  ', 'Line one Line two'],
      ['spaces', '   ', 'points'],
      ['a number', 12345, 'points'],
      ['an object', { toString: 'x', length: 3 }, 'points'],
      ['a list', ['hours'], 'points'],
      ['number', '12345', '12345'],
    ]
    const found = []
    for (const [key, value, unit] of units) {
      await elsewhere(p, (tx, v) => tx.update('ws', { settings: { estimateUnit: v } }), value)
      found.push(...(await shown(p, 'unit', key, unit)))
      if (typeof value === 'string') {
        // the unit is the start of what was written, and ends between two characters as a reader sees them
        const flat = value.replace(/\s+/g, ' ').trim()
        const part = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(flat)).find((g) => g.index < unit.length && unit.length < g.index + g.segment.length)
        if (part && flat.startsWith(unit)) found.push(...sift(['unit/' + key + ': the unit is cut through a character: after ' + unit.length + ' units, inside an emoji that joiners hold together'], 'unit'))
      }
      if (key === 'rlo' || key === 'zwj') {
        const before = await written(p)
        await d.openCard(ids.five)
        found.push(...(await shown(p, 'unit', key, unit)))
        if (key === 'rlo') await shot(p, '14-unit-rlo-dialog')
        await d.closeAll()
        await menuOf(key, unit, 'X11: the unit "' + key + '", changed elsewhere: the row of the list menu and the field of the popover hold it as text, and fit')
        await d.closeAll()
        t.eq(await written(p), before, 'X11: showing the unit "' + key + '" in the dialog, the list menu and the popover writes nothing')
      }
    }
    t.eq([asUnit(cutInside(20, 2)).length, found], [19, []], 'X11: a unit changed elsewhere to a name with U+202E, to emoji with joiners at the twentieth character (never half a character), to two lines (one line), to spaces, a number, an object, a list (all "points") and to "12345": every tooltip of an estimate, every title of a sum and the word next to the estimate field say that unit, as text, and no head is wider than its list')
    await elsewhere(p, (tx, v) => tx.update('ws', { settings: v }), fx.settings)
    t.eq(await scan(p), [], 'X11: nothing but text came of the units')
  })

  // =================================================================================================================
  // What is written: the toasts that name a member, a template, a unit. Each is undone by its own Undo.
  // =================================================================================================================
  await scenario('toasts: a member deleted', async () => {
    if (!p) return
    await openSheet()
    const found = []
    for (const key of ['rlo', 'zwj', 'crlf', 'img', 'spaces', 'long']) {
      const before = await inPage(p, () => window.__log.length)
      await memberRow(key).locator(q('members-delete')).click()
      await until(p, (n) => window.__log.length > n, before)
      await settled(p)
      found.push(...(await walk(p, 'toast', 'toast/member deleted/' + key, 'Deleted the member', key === 'spaces' ? '(no name)' : rowOf(key).memberName, 'who')))
      if (key === 'rlo') await shot(p, '15-toast-member-rlo')
      if (key === 'zwj') await shot(p, '16-toast-member-zwj')
      await d.undo()
      await p.waitForSelector(q('members-row') + '[data-id="' + rowOf(key).member + '"]')
    }
    t.eq(found, [], 'X11: the toast of a member deleted (U+202E, emoji with joiners where the name is cut, two lines, markup, no name, a hundred characters without a space): it quotes the name as text, whole or cut short and never through half a character; the words after the name read from left to right; it fits the window')
    t.eq(await inPage(p, (ids) => ids.map((id) => !!window.planfile.store.get(id)), fx.rows.map((row) => row.member)), fx.rows.map(() => true), 'each Undo brought the member back')
    t.eq(await scan(p), [], 'X11: nothing but text came of the toasts')
    await d.closeAll()
  })

  await scenario('toasts: a card made from a template', async () => {
    if (!p) return
    const found = []
    for (const key of ['rlo', 'zwj', 'crlf', 'img', 'long']) {
      await d.list(ids.work).locator(q('template-open')).click()
      await p.waitForSelector(q('template-picker'))
      const before = await inPage(p, () => window.__log.length)
      await p.locator(q('template-row') + '[data-id="' + rowOf(key).tpl + '"] ' + q('template-pick')).click()
      await until(p, (n) => window.__log.length > n, before)
      await settled(p)
      found.push(...(await walk(p, 'toast', 'toast/template/' + key, 'created from template', rowOf(key).title, 'created')))
      if (key === 'rlo') await shot(p, '17-toast-template-rlo')
      await d.closeAll()
      await d.undo()
    }
    t.eq(found, [], 'X11: the toast of a card made from a template (U+202E, emoji with joiners at the sixtieth character, two lines, markup, 500 characters without a space): it quotes the title on one line, as text, never through half a character; "created from template" reads from left to right; it fits')
    t.eq(await inPage(p, (id) => window.planfile.store.children(id, 'card').length, ids.work), 3, 'each Undo took the new card away again')
    t.eq(await scan(p), [], 'X11: nothing but text came of the toasts')
  })

  await scenario('toasts: a unit typed', async () => {
    if (!p) return
    const found = []
    for (const [key, typed] of [['markup', '"><svg onload=' + P + '>'], ['zwj', cutInside(20, 2)], ['rlo', 'Ann \u202egnp.exe']]) {
      await d.list(ids.work).locator(q('list-menu')).click()
      await d.T('list-menu-estimate-unit').click()
      await p.waitForSelector(q('estimate-unit-pop'))
      await d.T('estimate-unit-input').click()
      await p.keyboard.press('Control+a')
      if (/^[ -~]*$/.test(typed)) await p.keyboard.type(typed)
      else await p.keyboard.insertText(typed)
      const before = await inPage(p, () => window.__log.length)
      await p.keyboard.press('Enter')
      await until(p, (n) => window.__log.length > n, before)
      await settled(p)
      const unit = await inPage(p, () => window.__fx.unit())
      found.push(...(await walk(p, 'toast', 'toast/unit/' + key, 'counted in', unit, null)))
      found.push(...(await walk(p, 'unit', 'typed ' + key, unit)))
      if (!typed.startsWith(unit.replace(/\u200d$/, '')) || unit.length < 12) found.push('toast/unit/' + key + ': the unit in force is not the start of what was typed: ' + JSON.stringify(unit))
      if (key === 'markup') await shot(p, '18-toast-unit')
      await d.closeAll()
      await d.undo()
    }
    t.eq(found, [], 'X11: a unit typed into its field (markup, emoji with joiners at the twentieth character, U+202E): the field takes twenty characters; the toast quotes the unit as text; every tooltip and title names it; nothing is cut through half a character')
    t.eq(await inPage(p, () => JSON.stringify(window.planfile.store.value(window.planfile.store.get('ws'), 'settings'))), JSON.stringify(fx.settings), 'each Undo put the settings back as the file brought them, the key the board does not know too')
    t.eq(await scan(p), [], 'X11: nothing but text came of the units typed')
  })

  // =================================================================================================================
  // The canvas in lanes: a header for every member and every label, and what a card lost besides when it is put
  // into the lane of the cards that have none.
  // =================================================================================================================
  await scenario('lanes: the headers by member and by label, and "Also removed \u2026 from this card."', async () => {
    if (!p) return
    const lane = (id) => p.locator(q('lane') + '[data-lane="' + id + '"]')
    const group = async (by) => {
      await d.T('lanes-button').click()
      await p.waitForSelector(q('lanes-pop'))
      await d.T('lanes-by-' + by).click()
      await until(p, (key) => (document.querySelector('[data-test="canvas"]').getAttribute('data-lanes') || 'none') === key, by)
      await settled(p)
    }
    /**
     * Unfold the lane the card is in (the lane of the first of its members, or labels) and fold every other but the
     * last: the next open lane down from the card is then the lane of the cards that have none.
     */
    const foldBetween = async (cardId, field) => {
      const turn = () => inPage(p, ([id, f]) => window.__s.lanesToTurn(id, f), [cardId, field])
      for (const id of await turn()) await lane(id).locator(q('lane-fold')).click()
      await until(p, ([id, f]) => window.__s.lanesToTurn(id, f).length === 0, [cardId, field])
      await until(p, (id) => !!window.__s.byId('card-tile', id), cardId)
    }
    /** By the keyboard: the card is opened and left (the focus is on its tile then), and Shift+Down at the lower edge of its lane carries it into the next lane that is open. */
    const putLast = async (cardId) => {
      await d.openCard(cardId)
      await p.keyboard.press('Escape')
      await until(p, (id) => document.activeElement === window.__s.byId('card-tile', id), cardId)
      const before = await inPage(p, () => window.__log.length)
      await p.keyboard.press('Shift+ArrowDown')
      await until(p, (n) => window.__log.length > n, before)
      await until(p, () => window.__s.all('toast-text').some((el) => el.textContent.startsWith('Also removed')))
      await settled(p)
    }
    const others = (cardId, field) =>
      inPage(p, ([id, f]) => {
        const s = window.planfile.store
        const type = f === 'assignees' ? 'member' : 'label'
        const live = s.value(s.get(id), f).filter((x) => (s.get(x) || {}).type === type)
        const title = (x) => (type === 'member' ? window.__s.called(x) : window.__s.val(x, 'name') || window.__s.val(x, 'color').replace(/^./, (c) => c.toUpperCase()) + ' label')
        const listed = window.__s.all('lane').map((el) => el.getAttribute('data-lane')).filter((x) => live.includes(x)) // in the order of the lanes
        return { all: live, names: listed.slice(1).map(title) }
      }, [cardId, field])
    const held = (cardId, field) => inPage(p, ([id, f]) => window.__s.val(id, f), [cardId, field])

    // ---- by member ----
    await quiet(p, 'X11: putting the canvas in lanes by member, folding lanes and putting it in lanes by label writes nothing', async () => {
      await group('member')
      t.eq(await walk(p, 'lanes', 'member'), [], 'X11: lanes by member: a header for every member and "No members" last; the name is text on one line, cut with an ellipsis where it is long and whole in a title; the dot has the colour of the member; nothing reaches out of the header')
      await inPage(p, () => document.querySelector('[data-test="canvas"]').scrollTo(0, 0))
      await shot(p, '21-lanes-member')
      await foldBetween(ids.again, 'assignees')
      await group('label')
      t.eq(await walk(p, 'lanes', 'label'), [], 'X11: lanes by label: a header for every label and "No label" last; a label without a name is called by its colour; the name is text, cut with an ellipsis where it is long and whole in a title')
      await inPage(p, () => document.querySelector('[data-test="canvas"]').scrollTo(0, 0))
      await shot(p, '22-lanes-label')
      t.eq(await scan(p), [], 'X11: nothing but text came of the lanes: the only styles written are the rows and columns of the grid')
    })

    // ---- "Also removed the labels …": the card with four labels, put into "No label" ----
    const found = []
    const labels = await others(ids.again, 'labels')
    await foldBetween(ids.again, 'labels')
    await putLast(ids.again)
    found.push(...(await walk(p, 'toast', 'toast/labels put', 'Also removed', labels.names, 'from')))
    await shot(p, '23-toast-labels-put')
    t.eq([labels.names.length, await held(ids.again, 'labels')], [3, []], 'the card with four labels, carried by Shift+Down from the lane of its first label into "No label", has none; three came off besides the one it was shown under')
    await d.undo()
    t.eq(await held(ids.again, 'labels'), labels.all, 'Undo in the toast gives it its four labels back')

    // ---- "Also removed …": the card with three members, and the card with five, put into "No members" ----
    await group('member')
    for (const [key, cardId, n] of [['three', ids.again, 2], ['five', ids.five, 4]]) {
      const members = await others(cardId, 'assignees')
      await foldBetween(cardId, 'assignees')
      await putLast(cardId)
      found.push(...(await walk(p, 'toast', 'toast/members put/' + key, 'Also removed', members.names, 'from')))
      if (key === 'five') await shot(p, '24-toast-members-put')
      t.eq([members.names.length, await held(cardId, 'assignees')], [n, []], 'the card with ' + key + ' members, carried into "No members", has nobody; ' + n + ' came off besides the one it was shown under')
      await d.undo()
      t.eq(await held(cardId, 'assignees'), members.all, 'Undo in the toast gives it its members back')
    }
    t.eq(found, [], 'X11: the toasts "Also removed the labels \u2026 from this card." (markup, U+202E, emoji with joiners at the thirtieth character) and "Also removed \u2026 from this card." (emoji with joiners where the name is cut, after nineteen characters or after twenty-nine, and a name of two lines; U+202E, U+2066 and two others): each names what came off as text, whole or cut short and never through half a character; "from this card." reads from left to right and stands at the end; the toast fits the window')
    await group('none')
    t.eq(await scan(p), [], 'X11: nothing but text came of those toasts')
  })

  // =================================================================================================================
  // Several cards selected: the bar under the canvas, its pickers, and the toasts of what they did to all of them.
  // =================================================================================================================
  await scenario('selected: the pickers of the bar of the selected cards, and the toasts of what they did to all of them', async () => {
    if (!p) return
    const PICKERS = { member: ['select-members', 'select-members-pop', 'select-member'], label: ['select-labels', 'select-labels-pop', 'select-label'], move: ['select-move', 'select-move-pop', ''] }
    /** Ctrl with a click on each card; the bar then counts them. */
    const select = async (cardIds) => {
      for (const id of cardIds) {
        await d.card(id).scrollIntoViewIfNeeded()
        await d.card(id).click({ modifiers: ['Control'] })
      }
      await until(p, (n) => window.__s.seen(window.__s.one('select-count')) && window.__s.one('select-count').textContent.startsWith(n + ' card'), cardIds.length)
      await settled(p)
    }
    const clear = async () => {
      await d.T('select-clear').click()
      await until(p, () => !window.__s.one('select-bar'))
    }
    /** The picker of the bar, opened by its button unless it is open (it stays open while its rows are pressed). */
    const picker = async (kind) => {
      const [button, pop] = PICKERS[kind]
      if (!(await inPage(p, (name) => !!window.__s.one(name), pop))) await d.T(button).click()
      await p.waitForSelector(q(pop))
    }
    /** Press the row of the member or the label `key` in its picker: one change, for all the selected cards. */
    const press = async (kind, key) => {
      await picker(kind)
      const before = await inPage(p, () => window.__log.length)
      await p.locator(q(PICKERS[kind][2]) + '[data-id="' + rowOf(key)[kind] + '"]').click()
      await until(p, (n) => window.__log.length > n, before)
    }
    const fieldsOf = (cardIds) => inPage(p, (list) => list.map((id) => [window.__s.val(id, 'assignees'), window.__s.val(id, 'labels')]), cardIds)

    // ---- what only a file brings: the two cards whose assignees are no members ----
    await quiet(p, 'X11: selecting cards and showing the pickers "Members\u2026", "Labels\u2026" and "Move\u2026" of the bar writes nothing', async () => {
      await select([ids.strangers, ids.nobody])
      await picker('member')
      await settled(p)
      t.eq(await walk(p, 'bar', 'member'), [], 'X11: the cards whose assignees name a label, a card, a list and nobody, selected: "Members\u2026" of the bar has a row for every member and for nothing else, and ticks the one member one of the two has as "some"')
      await d.closeAll()
      await clear()

      // ---- the card with five members and two labels, and the template that shares one of each with it ----
      await select([ids.five, rowOf('rlo').tpl])
      await picker('member')
      await settled(p)
      t.eq(await walk(p, 'bar', 'member'), [], 'X11: "Members\u2026" of the bar: every member has its row; the name is text, whole in a title where it is cut; the face is the face the member has everywhere; nothing reaches out of the picker')
      await shot(p, '25-bar-members')
      await picker('label')
      await settled(p)
      t.eq(await walk(p, 'bar', 'label'), [], 'X11: "Labels\u2026" of the bar: every label has its row; the name is text, whole in a title where it is cut; the label without a name is a bare chip of its colour')
      await shot(p, '26-bar-labels')
      await picker('move')
      await settled(p)
      t.eq(await walk(p, 'barMove'), [], 'X11: "Move\u2026" of the bar: the board whose name is markup is an option that says the name, as text; the picker fits')
      await shot(p, '27-bar-move')
      await d.closeAll()
      t.eq(await scan(p), [], 'X11: nothing but text came of the bar and its pickers')
    })

    // ---- the toasts: a member or a label given to all the selected cards, or taken from all ----
    const cardsNow = [ids.five, rowOf('rlo').tpl]
    const before = await fieldsOf(cardsNow)
    const found = []
    const presses = [
      ['member', 'rlo', 'removed from', 'removed'],
      ['member', 'zwj', 'assigned to', null],
      ['member', 'img', 'assigned to', null],
      ['member', 'spaces', 'assigned to', null],
      ['label', 'rlo', 'removed from', 'removed'],
      ['label', 'zwj', 'added to', 'added'],
      ['label', 'spaces', 'added to', 'added'],
    ]
    for (const [kind, key, word, after] of presses) {
      await press(kind, key)
      const name = key === 'spaces' ? null : kind === 'member' ? rowOf(key).memberName : rowOf(key).labelName
      found.push(...(await shown(p, 'toast', 'toast/bar/' + kind + '/' + key, word, name, after)))
      if (kind === 'member' && key === 'zwj') await shot(p, '28-toast-bar-member')
      if (kind === 'label' && key === 'rlo') await shot(p, '29-toast-bar-label')
    }
    // each press was one step for Undo: Ctrl+Z, once for each, takes them back
    await d.closeAll()
    for (let i = 0; i < presses.length; i++) {
      const heard = await inPage(p, () => window.__log.length)
      await p.keyboard.press('Control+z')
      await until(p, (n) => window.__log.length > n && window.__log[window.__log.length - 1].startsWith('undo:'), heard)
    }
    t.eq(found, [], 'X11: the toasts of the bar, "\u2026 removed from 2 cards", "1 card assigned to \u2026", "Label \u2026 added to 2 cards" (U+202E, emoji with joiners at the fortieth character, markup, no name): each quotes the name as text, whole or cut short and never through half a character; the words after the name read from left to right; the sentence ends where it ends; the toast fits the window')
    t.eq(await fieldsOf(cardsNow), before, 'Ctrl+Z, once for each press, gave the two cards their members and labels back')
    await clear()
    t.eq(await scan(p), [], 'X11: nothing but text came of those toasts')
  })
} finally {
  for (const [url, page, pageCtx] of pages) {
    const last = await scan(page).catch((err) => ['the page could not be read: ' + err.message])
    t.eq([page.errors, page.warnings, page.dialogs, pageCtx.outside, last], [[], [], [], [], []], 'X11: ' + url + ': no error and no warning in the console, no browser dialog, nothing asked of another server, and nothing but text to the end')
  }
  if (process.env.M8_SHOW) for (const line of left) console.log('# open: ' + line)
  // an entry that no walk met any more: its fault is mended (or its walk did not run), and the entry is to be deleted
  if (!ONLY) for (const [where, what, whose] of OPEN) if (!left.some((line) => line.startsWith(where + ': ' + what))) console.log('# OPEN names a line that no walk found: ' + where + ': ' + what + ' (' + whose + ')')
  await b.close()
}
console.log('# m8-together-text took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
