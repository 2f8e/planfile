// M8, the board interface (docs/BOARD.md, "Where the extras meet (step B)"): start dates and repeating cards, in the
// built file. The picker "Dates", the span on a tile and in the card dialog, the repeat mark, and the next card a
// repeating card leaves behind when it becomes done, by every way a card becomes done.
//
// Everything is done with the pointer and the keyboard, as a person gets there: the card menu, the card dialog, the
// key "d" on a card, the tick, Space, a drag, the list menu. The page is asked only to set a scene (`store.tx`,
// which also stands in for another tab) and to say what is on it afterwards; the store is read to check what a
// gesture did. The pure side (the calendar, the rule, `markDone`) is tests/unit/m8-dates.test.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, createBoard } from '../../src/app/board/actions.js'
import { listsOf } from '../../src/app/board/model.js'

const t = suite('m8-dates')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const HOSTILE = '<img src=x onerror="window.__pwned=1">\'"'

// Runs in the page before its scripts: a log of every change event, and what the tests read from the page, by
// data-test and data-id alone.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const seen = (el) => !!el && el.getClientRects().length > 0
  const tile = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const column = (id) => document.querySelector(q('list-column') + '[data-id="' + id + '"]')
  // (A span and a time of day are written with the thin and the narrow spaces of the device's own formats.)
  const plain = (text) => text.replace(/[\u2009\u202f\u00a0]/g, ' ')
  window.__log = []
  // Every toast as it comes up, in order: the ones that a newer toast has taken the place of as well.
  window.__said = []
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && node.matches(q('toast'))) window.__said.push(plain(one('toast-text', node).textContent))
  }).observe(document, { childList: true, subtree: true })
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) value.on('change', (e) => window.__log.push(e.origin + ':' + e.label))
    },
  })
  window.__d = {
    /** The date badges of a tile, in the order of its row: [name, text, state, tooltip]. */
    meta(id) {
      const el = tile(id)
      if (!el) return null
      return Array.from(el.querySelectorAll('.pf-card-meta > *')).filter((badge) => /^card-(due|start|repeat)$/.test(badge.getAttribute('data-test'))).map((badge) => [badge.getAttribute('data-test'), plain(badge.textContent), badge.getAttribute('data-due') || '', badge.getAttribute('title')])
    },
    /** How assistive technology meets the repeat mark of a tile: [role, name, whether it has an icon]. */
    mark(id) {
      const el = tile(id) && one('card-repeat', tile(id))
      return el ? [el.getAttribute('role'), el.getAttribute('aria-label'), !!el.querySelector('svg')] : null
    },
    name: (id) => (tile(id) ? tile(id).getAttribute('aria-label') : null),
    /** The cards of a list as its column shows them: each title, with a * behind a done one. */
    column: (id) => all('card-tile', column(id)).map((el) => one('card-title', el).textContent + (el.getAttribute('data-done') === 'true' ? '*' : '')),
    ids: (id) => all('card-tile', column(id)).map((el) => el.getAttribute('data-id')),
    /** The open popover: what it is, and whether all of it is inside the window. */
    pop() {
      const el = document.querySelector('.pf-pop')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { test: el.getAttribute('data-test'), card: el.getAttribute('data-card'), role: el.getAttribute('role'), label: el.getAttribute('aria-label'), inView: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight }
    },
    /** What the picker holds. */
    fields: () => ({
      start: one('dates-start').value,
      date: one('due-date').value,
      time: one('due-time').value,
      repeat: one('dates-repeat').value,
      repeatOff: one('dates-repeat').disabled,
      custom: seen(one('dates-custom')) ? [one('dates-every').value, one('dates-unit').value] : null,
      note: seen(one('due-note')) ? one('due-note').textContent : '',
      remove: seen(one('due-remove')) ? one('due-remove').textContent : null,
      done: one('due-done').checked,
    }),
    options: () => Array.from(one('dates-repeat').options).map((option) => option.textContent),
    captions: () => Array.from(document.querySelectorAll('.pf-pop .pf-picker-label')).filter(seen).map((el) => el.textContent),
    /** The box "Dates" of the open card dialog. */
    box() {
      const el = one('dialog-due')
      if (!el) return null
      const field = el.closest(q('dialog-part'))
      const badge = one('dialog-due-badge', el)
      const words = one('dates-repeat-words', el)
      return { title: field ? field.querySelector('.pf-dlg-label').textContent : null, key: field ? field.getAttribute('data-key') : null, shown: seen(el), off: el.disabled, empty: el.getAttribute('data-empty'), text: plain(el.textContent), badge: badge ? [badge.getAttribute('data-due'), plain(badge.textContent)] : null, repeat: words ? words.textContent : null }
    },
    /** What has the focus: its data-test, and the id of the card tile it is (in). */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const owner = el.closest(q('card-tile'))
      return el.getAttribute('data-test') + (owner ? ':' + owner.getAttribute('data-id') : '')
    },
    text: (name) => (one(name) ? one(name).textContent : null),
    count: (name) => all(name).filter(seen).length,
    /** The toasts, but for the note the first slice shows after Ctrl+Z and Ctrl+Y ("Undone: …", "Redone: …"). */
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), plain(one('toast-text', el).textContent), one('toast-action', el) ? one('toast-action', el).textContent : null]).filter((toast) => !/^(Undone|Redone): /.test(toast[1])),
    /** What the toasts that came up since the last call said, in order (but for "Undone: …" and "Redone: …"). */
    said: () => window.__said.splice(0).filter((text) => !/^(Undone|Redone): /.test(text)),
    theme: () => document.getElementById('planfile-app').getAttribute('data-theme'),
  }
}

const D = (page, method, ...args) => page.evaluate(([m, a]) => window.__d[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
/** Two frames on: whoever has something to say about the last change has said it (the next card is told a frame after the step). */
const frames = (page) => inPage(page, () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

/** Wait until __d[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__d[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await D(page, method, ...args), want, name)
}

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

/** A card as the store has it; null when it is not there (any more). */
const card = (page, id) =>
  inPage(page, (cardId) => {
    const s = window.planfile.store
    const c = s.get(cardId)
    if (!c) return null
    return { title: s.value(c, 'title'), list: s.value(c, 'list'), start: s.value(c, 'start'), due: s.value(c, 'due'), recur: s.value(c, 'recur'), done: s.value(c, 'done') === true }
  }, id)
/** What a copy has to carry over: the rest of a card, and its checklist. */
const rest = (page, id) =>
  inPage(page, (cardId) => {
    const s = window.planfile.store
    const c = s.get(cardId)
    if (!c) return null
    return { desc: s.value(c, 'desc'), labels: s.value(c, 'labels').slice(), estimate: s.value(c, 'estimate'), cover: s.value(c, 'cover'), archived: s.value(c, 'archived') === true, checks: s.children(cardId, 'check').map((item) => [s.value(item, 'text'), s.value(item, 'done') === true]) }
  }, id)
/** A change made elsewhere: a transaction that no gesture of this page made. `fn` is the text of a function `(tx, store, arg)`. */
const elsewhere = (page, fn, arg) => inPage(page, ([source, a]) => window.planfile.store.tx('From elsewhere', (tx) => new Function('return (' + source + ')')()(tx, window.planfile.store, a)), [fn.toString(), arg])
const setCard = (page, id, fields) => elsewhere(page, (tx, store, [cardId, patch]) => void tx.update(cardId, patch), [id, fields])

const pages = []
const b = await launch()

async function open(ctx, url, board = true) {
  const page = await openApp(ctx, url, { view: board ? 'board' : undefined, init: '(' + installReaders.toString() + ')();' })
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
  pages.push([url + (board ? '' : ' (the other tab)'), page])
  if (board) await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length > 0)
  return page
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: one board, "To do", "Doing", "Done" (which completes its cards) and "Later" ----
// Its stamps lie before the 24th of December 2026, the day every page of this test starts its clock on.
// With `more`: a second board, "Elsewhere", and a fifth list of cards whose dates are none, or early (as a file may hold them).
function fixture(more = false) {
  let ms = Date.UTC(2026, 11, 20, 12)
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8dt' }), now, rand })
  const board = createBoard(store, 'Sprint', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((list) => list.id)
  const [alpha, beta, gamma, delta, epsilon, zeta, evil, pattern] = addCards(store, todo, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'])
  const [eta, theta, iota] = addCards(store, doing, ['Eta', 'Theta', 'Iota'])
  const made = store.tx('fixture', (tx) => {
    const later = tx.create('list', { board, name: 'Later' })
    const bug = tx.create('label', { name: 'Bug', color: 'red' })
    tx.update(gamma, { desc: 'Every **week**.', labels: [bug], estimate: 3, cover: 'blue', start: '2026-12-22', due: '2026-12-24T16:30', recur: { unit: 'week', every: 1 } })
    tx.create('check', { card: gamma, text: 'First', done: true })
    tx.create('check', { card: gamma, text: 'Second', done: false })
    tx.update(delta, { due: '2026-12-17', recur: { unit: 'day', every: 1 } })
    tx.update(epsilon, { due: '2026-12-31', recur: { unit: 'month', every: 1 } })
    tx.update(zeta, { due: '2026-12-24', recur: { unit: 'day', every: 3 } })
    tx.update(evil, { due: '2026-12-24', recur: { unit: 'day', every: 1 } })
    tx.update(pattern, { template: true, due: '2026-12-24', recur: { unit: 'day', every: 1 } })
    tx.update(eta, { start: '2026-12-23', due: '2026-12-25', recur: { unit: 'week', every: 2 } })
    tx.update(theta, { due: '2026-12-24', recur: { unit: 'weekday', every: 1 } })
    tx.update(iota, { due: '2026-12-24', recur: { unit: 'year', every: 1 } })
    return { later, bug }
  })
  const [mu, nu, xi] = addCards(store, made.later, ['Mu', 'Nu', 'Xi'])
  store.tx('fixture', (tx) => {
    tx.update(mu, { due: '2026-12-24', recur: { unit: 'day', every: 1 } })
    tx.update(xi, { due: '2026-12-24', recur: { unit: 'month', every: 1 } })
  })
  const all = { board, todo, doing, done, later: made.later, bug: made.bug, alpha, beta, gamma, delta, epsilon, zeta, evil, pattern, eta, theta, iota, mu, nu, xi }
  if (more) {
    all.other = createBoard(store, 'Elsewhere', { starter: false })
    store.tx('fixture', (tx) => {
      all.there = tx.create('list', { board: all.other, name: 'There' })
      all.odd = tx.create('list', { board, name: 'Odd' })
    })
    all.omega = addCards(store, all.there, ['Omega'])[0]
    ;[all.short, all.hour, all.span, all.one, all.early, all.begun] = addCards(store, all.odd, ['Short month', 'Hour 25', 'Start on the 30th', 'Year one', 'Year 99', 'Begun in the year one'])
    store.tx('fixture', (tx) => {
      tx.update(all.short, { start: '2026-12-20', due: '2026-02-31', recur: { unit: 'week', every: 1 } })
      tx.update(all.hour, { due: '2026-12-24T25:00', recur: { unit: 'day', every: 1 } })
      tx.update(all.span, { start: '2026-02-30', due: '2026-12-27' })
      tx.update(all.one, { due: '0001-01-01' })
      tx.update(all.early, { start: '0099-12-25', due: '0099-12-31T16:30' })
      tx.update(all.begun, { start: '0001-01-01' })
    })
  }
  return { ids: all, text: fileWith(html, serializeData(store.data())) }
}

const fx = fixture()
const { ids } = fx
const wide = fixture(true)
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')

/** Thursday the 24th of December 2026, 10:15 in Berlin: where the clock of every page starts. It runs on from there. */
const THURSDAY = new Date('2026-12-24T09:15:00Z')
const desk = async (extra = {}) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Berlin', locale: 'en-US', ...extra })
  await ctx.clock.install({ time: THURSDAY })
  return ctx
}

/** What a person does on one page. */
function hands(page) {
  const L = (name) => page.locator(q(name))
  const tile = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const col = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const shut = () => until(page, () => window.__d.pop() === null)
  /** The focus on a card, as the keyboard has it after a visit to the card: open it, and Escape. */
  async function onto(id) {
    await tile(id).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })
    await until(page, (want) => window.__d.focus() === want, 'card-tile:' + id)
  }
  /** "d" on the card: the picker. */
  async function dates(id) {
    await onto(id)
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
  }
  /** A date typed into a field of the picker: a press at its left end puts the caret in its first part. */
  async function type(name, digits) {
    await L(name).click({ position: { x: 8, y: 10 } })
    await page.keyboard.type(digits)
  }
  /** Tab on, until the focus is on `name` (a date field walks its own parts first). */
  async function tabTo(name, key = 'Tab') {
    for (let i = 0; i < 24 && (await D(page, 'focus')) !== name; i++) await page.keyboard.press(key)
    return D(page, 'focus')
  }
  /** The card that was made behind (or in place of) a card: the tile of that title in the list that is not done. */
  const nextOf = (listId, title) =>
    inPage(page, ([list, name]) => {
      const col = document.querySelector('[data-test="list-column"][data-id="' + list + '"]')
      const el = Array.from(col.querySelectorAll('[data-test="card-tile"]')).find((one) => one.querySelector('[data-test="card-title"]').textContent === name && one.getAttribute('data-done') !== 'true')
      return el ? el.getAttribute('data-id') : null
    }, [listId, title])
  const center = async (locator) => {
    const box = await locator.boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 5)
    await page.mouse.move(to.x, to.y, { steps: 4 })
    await page.mouse.up()
  }
  const toast = (text) => page.locator(q('toast')).filter({ hasText: text })
  return { L, tile, col, shut, onto, dates, type, tabTo, nextOf, center, drag, toast }
}

const NEXT = (words) => ['info', 'Done. The next one is due ' + words + '.', 'Undo']
const mine = (toasts) => toasts.filter((toast) => /^Done\. The next /.test(toast[1]))

try {
  // =================================================================================================================
  // The main page.
  // =================================================================================================================
  b.server.put('/m8-dates.html', fx.text)
  const page = await open(await desk(), '/m8-dates.html')
  const { L, tile, col, shut, onto, dates, type, tabTo, nextOf, center, drag, toast } = hands(page)

  await scenario('boot', async () => {
    t.eq([await log(page), await D(page, 'pop'), await inPage(page, () => window.planfile.store.canUndo), await D(page, 'toasts')], [[], null, false, []], 'mounting the module changed nothing, opened nothing and said nothing')
    t.eq([await D(page, 'column', ids.todo), await D(page, 'column', ids.doing), await D(page, 'column', ids.done), await D(page, 'column', ids.later)], [['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], ['Eta', 'Theta', 'Iota'], [], ['Mu', 'Nu', 'Xi']], 'the fixture on the canvas: four lists')
    t.eq([await D(page, 'meta', ids.alpha), await D(page, 'meta', ids.gamma), await D(page, 'meta', ids.delta)], [[], [['card-due', 'Dec 22 – 24, 4:30 PM', 'soon', 'Due soon'], ['card-repeat', '', '', 'Repeats weekly']], [['card-due', 'Dec 17', 'overdue', 'Overdue'], ['card-repeat', '', '', 'Repeats daily']]], 'X7: a card with a start and a due date shows the span in its due badge, in the state of the due date; X8: a repeating card has the repeat mark behind it, with the rule in words as its tooltip')
    t.eq(await D(page, 'mark', ids.gamma), ['img', 'Repeats weekly', true], 'X8: the mark is an icon that assistive technology reads as the rule in words')
  })

  // =================================================================================================================
  // X7: the picker "Dates", with the pointer.
  // =================================================================================================================
  await scenario('a start and a due date, by pointer', async () => {
    await tile(ids.alpha).hover()
    await tile(ids.alpha).locator(q('card-menu')).click()
    await L('card-menu-pop').waitFor()
    t.eq(await D(page, 'text', 'card-menu-due'), 'Dates…', 'the card menu offers "Dates…"')
    await L('card-menu-due').click()
    await see(page, 'pop', [], { test: 'due-picker', card: ids.alpha, role: 'dialog', label: 'Dates', inView: true }, 'X7: it opens the picker: a dialog called "Dates", all of it inside the window')
    t.eq([await D(page, 'text', 'due-title'), await D(page, 'focus'), await D(page, 'captions')], ['Dates', 'due-today', ['Start date', 'Due date', 'Time (optional)', 'Repeat']], 'X7: its heading is "Dates", the focus starts on "Today", and under the quick choices it has a start date, a due date with its time, and how the card repeats')
    t.eq(await D(page, 'fields'), { start: '', date: '', time: '', repeat: 'never', repeatOff: true, custom: null, note: '', remove: null, done: false }, 'for a card without dates every field is empty, there is nothing to remove, and "Repeat" is off: a card repeats by its due date')
    await L('due-save').click()
    t.eq([(await D(page, 'fields')).note, await D(page, 'focus'), await log(page)], ['Pick a date first.', 'due-date', []], 'Save with nothing entered says so under the fields and saves nothing')
    await type('dates-start', '12202026')
    await type('due-date', '12272026')
    t.eq([await D(page, 'fields'), await log(page)], [{ start: '2026-12-20', date: '2026-12-27', time: '', repeat: 'never', repeatOff: false, custom: null, note: '', remove: null, done: false }, []], 'X7: the 20th is typed into the start field and the 27th into the due field; the note is gone, "Repeat" can be chosen now, and nothing is written yet')
    await L('due-save').click()
    await shut()
    t.eq([await card(page, ids.alpha), await log(page), await D(page, 'pop')], [{ title: 'Alpha', list: ids.todo, start: '2026-12-20', due: '2026-12-27', recur: null, done: false }, ['local:Set dates'], null], 'X7: Save: the card holds both dates, in one transaction, "Set dates", and the picker is closed')
    await see(page, 'meta', [ids.alpha], [['card-due', 'Dec 20 – 27', 'later', 'Due']], 'X7: the due badge of the tile shows the span, "Dec 20 – 27"')
    t.eq((await D(page, 'focus')).split(':')[1], ids.alpha, 'the focus is back on the card')

    // in the dialog
    await tile(ids.alpha).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    await see(page, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'false', text: 'Dec 20 – 27, 2026', badge: ['later', 'Dec 20 – 27, 2026'], repeat: null }, 'X7: the card dialog has a box "Dates" in place of "Due date", with the span and its year')
    t.eq([await D(page, 'text', 'dialog-act-due'), await D(page, 'count', 'dialog-due'), await D(page, 'count', 'dialog-act-due')], ['Dates', 1, 1], 'X7: and one action "Dates" in place of "Due date"')
    t.eq(await L('dialog-due').getAttribute('aria-haspopup'), 'dialog', 'the box says what it opens: a dialog, which the picker is (aria-haspopup="dialog", not "true", which announces a menu)')
    await L('dialog-due').click()
    await see(page, 'pop', [], { test: 'due-picker', card: ids.alpha, role: 'dialog', label: 'Dates', inView: true }, 'a click on the box opens the picker on it')
    t.eq(await D(page, 'fields'), { start: '2026-12-20', date: '2026-12-27', time: '', repeat: 'never', repeatOff: false, custom: null, note: '', remove: 'Remove dates', done: false }, 'the picker shows what the card has, and offers "Remove dates"')
    await page.keyboard.press('Escape')
    await shut()
    t.eq(await D(page, 'focus'), 'dialog-due', 'Escape closes the picker, and the focus is back on the box')
    await L('dialog-act-due').click()
    await see(page, 'pop', [], { test: 'due-picker', card: ids.alpha, role: 'dialog', label: 'Dates', inView: true }, 'the action "Dates" opens it too')
    await page.keyboard.press('Escape')
    await shut()
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })

    await page.keyboard.press('Control+z')
    await see(page, 'meta', [ids.alpha], [], 'X7: one Ctrl+Z takes both dates back: the badge is gone')
    t.eq([await log(page), (await card(page, ids.alpha)).start, (await card(page, ids.alpha)).due], [['undo:Set dates'], null, null], 'one undo step')
    await page.keyboard.press('Control+Shift+z')
    await see(page, 'meta', [ids.alpha], [['card-due', 'Dec 20 – 27', 'later', 'Due']], 'and Ctrl+Shift+Z brings them back')
    await log(page)
  })

  await scenario('a start after the due date', async () => {
    await dates(ids.alpha)
    await type('dates-start', '12282026')
    await L('due-save').click()
    t.eq([(await D(page, 'fields')).note, await D(page, 'focus'), await L('due-note').getAttribute('role'), await log(page), (await card(page, ids.alpha)).start, (await D(page, 'pop')).test], ['The start date is after the due date.', 'dates-start', 'alert', [], '2026-12-20', 'due-picker'], 'X7: a start date after the due date is said under the fields, as an alert, with the focus in the start field; nothing is saved and the picker stays')
    await L('due-tomorrow').click()
    t.eq([(await D(page, 'fields')).note, await log(page), (await card(page, ids.alpha)).due], ['That day is before the start date: change the start date first.', [], '2026-12-27'], 'X7: a quick choice that lies before the start date that was entered is not saved either, and says why')
    await type('dates-start', '12252026')
    t.eq((await D(page, 'fields')).note, '', 'typing in a field takes the note away')
    await L('due-tomorrow').click()
    await shut()
    t.eq([await card(page, ids.alpha), await log(page), await D(page, 'focus')], [{ title: 'Alpha', list: ids.todo, start: '2026-12-25', due: '2026-12-25', recur: null, done: false }, ['local:Set dates'], 'card-tile:' + ids.alpha], 'a quick choice writes what was entered with it: the start on the 25th and "Tomorrow", in one transaction, and the focus is back on the tile')
    await see(page, 'meta', [ids.alpha], [['card-due', 'Dec 25', 'soon', 'Due soon']], 'X7: a start on the day of the due date is that one day')
  })

  // =================================================================================================================
  // X7: every state of the due badge, with a span.
  // =================================================================================================================
  await scenario('the states of the badge', async () => {
    const faces = [
      [{ start: '2026-12-20', due: '2026-12-27' }, [['card-due', 'Dec 20 – 27', 'later', 'Due']], 'later'],
      [{ start: '2026-12-14', due: '2026-12-22' }, [['card-due', 'Dec 14 – 22', 'overdue', 'Overdue']], 'overdue'],
      [{ start: '2026-12-21', due: '2026-12-25' }, [['card-due', 'Dec 21 – 25', 'soon', 'Due soon']], 'due tomorrow'],
      [{ start: '2026-12-21', due: '2026-12-24' }, [['card-due', 'Dec 21 – 24', 'soon', 'Due soon']], 'due today'],
      [{ start: '2026-12-14', due: '2026-12-22', done: true }, [['card-due', 'Dec 14 – 22', 'done', 'Done']], 'done'],
      [{ start: '2026-11-30', due: '2026-12-27', done: false }, [['card-due', 'Nov 30 – Dec 27', 'later', 'Due']], 'over the end of a month'],
      [{ start: '2026-12-28', due: '2027-01-03' }, [['card-due', 'Dec 28 – Jan 3, 2027', 'later', 'Due']], 'over the end of the year: the end that is not in this year says its year'],
      [{ start: '2027-02-01', due: '2027-02-14' }, [['card-due', 'Feb 1 – 14, 2027', 'later', 'Due']], 'in another year'],
      [{ start: '2026-12-22', due: '2026-12-26T16:30' }, [['card-due', 'Dec 22 – 26, 4:30 PM', 'later', 'Due']], 'with a time of day'],
      [{ start: null, due: '2026-12-26T16:30' }, [['card-due', 'Dec 26, 4:30 PM', 'later', 'Due']], 'a due date alone, as before'],
      [{ start: '2026-12-29', due: null }, [['card-start', 'Starts Dec 29', '', 'Start date']], 'a start alone: "Starts Dec 29"'],
      [{ start: '2026-12-24', due: null }, [['card-start', 'Starts Dec 24', '', 'Start date']], 'a start today'],
      [{ start: '2026-12-01', due: null }, [['card-start', 'Started Dec 1', '', 'Start date']], 'a start that is past: "Started"'],
      [{ start: '2026-12-28', due: '2026-12-27' }, [['card-due', 'Dec 27', 'later', 'Due']], 'a start after the due date, which only a file edited by hand has: the due date alone'],
    ]
    const seenFaces = []
    for (const [fields] of faces) {
      await setCard(page, ids.beta, fields)
      await until(page, ([id, want]) => JSON.stringify(window.__d.meta(id)) === want, [ids.beta, JSON.stringify(faces[seenFaces.length][1])])
      seenFaces.push(await D(page, 'meta', ids.beta))
    }
    t.eq(seenFaces, faces.map((row) => row[1]), 'X7: the due badge keeps its name and every state it had, with the span as its text: ' + faces.map((row) => row[2]).join('; '))

    // the dash and its spaces, as the page has them (the texts above are compared with every kind of space as one)
    const dash = async (fields, text) => {
      await setCard(page, ids.beta, fields)
      await until(page, ([id, want]) => (window.__d.meta(id)[0] || [])[1] === want, [ids.beta, text])
      return page.evaluate((id) => Array.from(/\s*–\s*/.exec(document.querySelector('[data-test="card-tile"][data-id="' + id + '"] [data-test="card-due"]').textContent)[0], (ch) => ch.codePointAt(0).toString(16)), ids.beta)
    }
    const within = await dash({ start: '2026-11-30', due: '2026-12-27' }, 'Nov 30 – Dec 27')
    t.eq(await dash({ start: '2026-12-28', due: '2027-01-03' }, 'Dec 28 – Jan 3, 2027'), within, 'X7: a span over the turn of the year is written with the dash and the spaces of a span within a year (' + within.join(' ') + ')')

    // the flip at a time of day
    await setCard(page, ids.beta, { start: '2026-12-22', due: '2026-12-24T10:20' })
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 22 – 24, 10:20 AM', 'soon', 'Due soon']], 'X7: a span that ends at 10:20 today is due soon at 10:15')
    t.eq(await D(page, 'name', ids.beta), 'Beta, due soon', 'and the tile is called so')
    await page.clock.fastForward('06:00')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 22 – 24, 10:20 AM', 'overdue', 'Overdue']], 'X7: six minutes later, with nothing else happening, the badge has turned overdue: the flip at a time of day')
    t.eq(await D(page, 'name', ids.beta), 'Beta, overdue', 'and so has the name of the tile')

    // in the dialog
    await tile(ids.beta).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    await see(page, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'false', text: 'Dec 22 – 24, 2026, 10:20 AMOverdue', badge: ['overdue', 'Dec 22 – 24, 2026, 10:20 AMOverdue'], repeat: null }, 'X7: the box in the dialog says the span, the time and "Overdue" in words')
    await setCard(page, ids.beta, { start: '2026-12-29', due: null })
    await see(page, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'false', text: 'Starts Dec 29, 2026', badge: null, repeat: null }, 'X7: changed from elsewhere to a start alone, the open dialog follows: "Starts Dec 29, 2026"')
    await setCard(page, ids.beta, { start: null })
    await see(page, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'true', text: 'Add due date', badge: null, repeat: null }, 'and without dates the box offers "Add due date"')
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })
    await log(page)
  })

  // =================================================================================================================
  // X7: by the keyboard alone.
  // =================================================================================================================
  await scenario('the keyboard alone', async () => {
    await onto(ids.beta)
    await page.keyboard.press('?')
    await page.waitForSelector('[data-test="shortcuts"]')
    const row = await page.evaluate(() => {
      const one = document.querySelector('[data-test="shortcut-row"][data-key="due"]')
      return one ? [one.querySelector('dt').textContent, Array.from(one.querySelectorAll('dd kbd'), (key) => key.textContent)] : null
    })
    t.eq(row, ['Dates', ['D']], 'the sheet of shortcuts lists the key as "Dates": D')
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-test="shortcuts"]', { state: 'detached' })
    await onto(ids.beta)
    await page.keyboard.press('d')
    await see(page, 'pop', [], { test: 'due-picker', card: ids.beta, role: 'dialog', label: 'Dates', inView: true }, 'X7: "d" on a card opens "Dates"')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab')
    t.eq(await D(page, 'focus'), 'dates-start', 'four Tabs from "Today" pass the quick choices: the start date')
    await page.keyboard.type('12212026')
    t.eq(await tabTo('due-date'), 'due-date', 'Tab goes on to the due date')
    await page.keyboard.type('12302026')
    t.eq(await tabTo('due-time'), 'due-time', 'and to its time')
    await page.keyboard.type('0930AM')
    await page.keyboard.press('Enter')
    await shut()
    t.eq([await card(page, ids.beta), await log(page), await D(page, 'focus')], [{ title: 'Beta', list: ids.todo, start: '2026-12-21', due: '2026-12-30T09:30', recur: null, done: false }, ['local:Set dates'], 'card-tile:' + ids.beta], 'X7: both dates typed, Enter in a field: saved in one transaction, the picker closed, the focus on the tile again')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 21 – 30, 9:30 AM', 'later', 'Due']], 'X7: the tile shows the span with the time')

    // the start alone removed: its field emptied
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Backspace')
    t.eq((await D(page, 'fields')).start, '', 'Backspace in the start field empties it')
    await page.keyboard.press('Enter')
    await shut()
    t.eq([(await card(page, ids.beta)).start, (await card(page, ids.beta)).due, await log(page)], [null, '2026-12-30T09:30', ['local:Remove start date']], 'X7: Enter: the start date is off the card, the due date stays: "Remove start date"')
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'start') === '2026-12-21', ids.beta)
    t.eq(await log(page), ['undo:Remove start date'], 'one undo')

    // the tour backwards, and "Remove dates"
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    await page.keyboard.press('Shift+Tab')
    const first = await D(page, 'focus')
    await page.keyboard.press('Shift+Tab')
    const last = await D(page, 'focus')
    await page.keyboard.press('Shift+Tab')
    t.eq([first, last, await D(page, 'focus'), (await D(page, 'fields')).remove], ['due-close', 'due-done', 'due-remove', 'Remove dates'], 'Shift+Tab from "Today" is the close button, then the last control (the done tick: the focus stays in the picker), then "Remove dates"')
    await page.keyboard.press('Enter')
    await shut()
    t.eq([await card(page, ids.beta), await log(page), await D(page, 'focus')], [{ title: 'Beta', list: ids.todo, start: null, due: null, recur: null, done: false }, ['local:Remove dates'], 'card-tile:' + ids.beta], 'X7: Enter on it takes both dates off, in one transaction')
    await page.keyboard.press('Control+z')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 21 – 30, 9:30 AM', 'later', 'Due']], 'and one Ctrl+Z brings both back')
    t.eq(await log(page), ['undo:Remove dates'], 'one undo step')
    await setCard(page, ids.beta, { start: null })
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    const dueOnly = (await D(page, 'fields')).remove
    await page.keyboard.press('Escape')
    await shut()
    await setCard(page, ids.beta, { start: '2026-12-21', due: null })
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    t.eq([dueOnly, (await D(page, 'fields')).remove, (await D(page, 'fields')).repeatOff], ['Remove due date', 'Remove start date', true], 'the button says what it would remove: "Remove due date" for a due date alone, "Remove start date" for a start alone')
    await page.keyboard.press('Escape')
    await shut()
    await setCard(page, ids.beta, { start: null, due: '2026-12-30T09:30' })
    await log(page)
  })

  // =================================================================================================================
  // X8: how a card repeats.
  // =================================================================================================================
  await scenario('the repeat rule', async () => {
    await dates(ids.beta)
    t.eq([await D(page, 'options'), (await D(page, 'fields')).repeat, (await D(page, 'fields')).repeatOff], [['Never', 'Daily', 'Every weekday', 'Weekly', 'Every two weeks', 'Monthly', 'Yearly', 'Custom…'], 'never', false], 'X8: for a card with a due date, "Repeat" offers Never, Daily, Every weekday, Weekly, Every two weeks, Monthly, Yearly and a rule of one\'s own')
    await L('dates-repeat').selectOption('two-weeks')
    t.eq([(await D(page, 'fields')).custom, await log(page)], [null, []], 'a choice writes nothing by itself')
    await L('due-save').click()
    await shut()
    t.eq([(await card(page, ids.beta)).recur, (await card(page, ids.beta)).due, await log(page)], [{ unit: 'week', every: 2 }, '2026-12-30T09:30', ['local:Set repeat']], 'X8: "Every two weeks" and Save: the rule is on the card, in one transaction, "Set repeat"')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 30, 9:30 AM', 'later', 'Due'], ['card-repeat', '', '', 'Repeats every two weeks']], 'X8: the tile shows the repeat mark, with "Repeats every two weeks" as its tooltip')

    await tile(ids.beta).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    await see(page, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'false', text: 'Dec 30, 2026, 9:30 AMRepeats every two weeks', badge: ['later', 'Dec 30, 2026, 9:30 AM'], repeat: 'Repeats every two weeks' }, 'X8: the box in the dialog says the rule in words, next to the due badge')
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })

    // a rule of one's own, by the keyboard
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    t.eq([await tabTo('dates-repeat'), (await D(page, 'fields')).repeat], ['dates-repeat', 'two-weeks'], 'Tab reaches "Repeat", which shows the rule of the card')
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
    t.eq([(await D(page, 'fields')).repeat, (await D(page, 'fields')).custom, await D(page, 'focus'), (await D(page, 'pop')).inView], ['custom', ['3', 'day'], 'dates-repeat', true], 'the arrow keys are the list\'s own: three steps down is "Custom…", which shows a row "Every 3 days"; the picker is still inside the window')
    await page.keyboard.press('Tab')
    t.eq(await D(page, 'focus'), 'dates-every', 'Tab goes into that row: the number')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('0')
    await page.keyboard.press('Enter')
    t.eq([(await D(page, 'fields')).note, await D(page, 'focus'), await log(page)], ['Every how many? A whole number, 1 or more.', 'dates-every', []], 'X8: "Every 0 days" is not saved: the note says what is needed')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('9999999')
    await page.keyboard.press('Enter')
    t.eq([(await D(page, 'fields')).note, await D(page, 'focus'), await log(page)], ['The next date would lie after the year 9999.', 'dates-every', []], 'X8: nor is a rule whose next date no date can hold: that is the only end there is')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('10')
    await page.keyboard.press('Tab')
    t.eq(await D(page, 'focus'), 'dates-unit', 'Tab: the unit')
    await page.keyboard.press('ArrowDown')
    t.eq([(await D(page, 'fields')).custom, await tabTo('due-save')], [['10', 'week'], 'due-save'], 'one step down is "weeks"; Tab goes on to Save')
    await page.keyboard.press('Enter')
    await shut()
    t.eq([(await card(page, ids.beta)).recur, await log(page), await D(page, 'focus')], [{ unit: 'week', every: 10 }, ['local:Set repeat'], 'card-tile:' + ids.beta], 'X8: Enter on Save: "Every 10 weeks" is the rule, in one transaction, by the keyboard alone')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 30, 9:30 AM', 'later', 'Due'], ['card-repeat', '', '', 'Repeats every 10 weeks']], 'X8: and the mark says "Repeats every 10 weeks"')
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    t.eq([(await D(page, 'fields')).repeat, (await D(page, 'fields')).custom], ['custom', ['10', 'week']], 'opened again, the picker shows that rule')

    // "Never", and a due date that goes takes the rule with it
    await L('dates-repeat').selectOption('never')
    await L('due-save').click()
    await shut()
    t.eq([(await card(page, ids.beta)).recur, await log(page)], [null, ['local:Remove repeat']], 'X8: "Never" and Save: "Remove repeat"')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 30, 9:30 AM', 'later', 'Due']], 'and the mark is gone')
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'recur') !== null, ids.beta)
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    await L('due-remove').click()
    await shut()
    t.eq([await card(page, ids.beta), await log(page)], [{ title: 'Beta', list: ids.todo, start: null, due: null, recur: null, done: false }, ['undo:Remove repeat', 'local:Remove due date']], 'X8: "Remove due date" takes the rule with the date, in one transaction')
    await page.keyboard.press('Control+z')
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 30, 9:30 AM', 'later', 'Due'], ['card-repeat', '', '', 'Repeats every 10 weeks']], 'and one Ctrl+Z brings both back')

    // what is in `recur` and is no rule
    const odd = { freq: 'DAILY', note: HOSTILE }
    await setCard(page, ids.beta, { recur: odd })
    await see(page, 'meta', [ids.beta], [['card-due', 'Dec 30, 9:30 AM', 'later', 'Due']], 'X8: a card whose `recur` holds something this version does not know shows no mark')
    await log(page)
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    t.eq((await D(page, 'fields')).repeat, 'never', 'and its picker says "Never"')
    await type('due-date', '12292026')
    await L('due-save').click()
    await shut()
    t.eq([(await card(page, ids.beta)).due, (await card(page, ids.beta)).recur, await log(page)], ['2026-12-29T09:30', odd, ['local:Set due date']], 'X8: its due date changed and saved: what was in `recur` is left as it was')
    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    await L('dates-repeat').selectOption('daily')
    await L('due-save').click()
    await shut()
    t.eq([(await card(page, ids.beta)).recur, await log(page), await inPage(page, () => window.__pwned)], [{ unit: 'day', every: 1 }, ['local:Set repeat'], undefined], 'until the user chooses: "Daily" takes its place')
    await setCard(page, ids.beta, { recur: null, due: '2026-12-30' })
    await log(page)
  })

  // =================================================================================================================
  // X8: a repeating card becomes done, by every way there is.
  // =================================================================================================================
  await scenario('done by the tick: the next card', async () => {
    await tile(ids.gamma).locator(q('card-done')).click()
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'done') === true, ids.gamma)
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma*', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: a click on the tick of the weekly card "Gamma": it is done, and a second "Gamma" lies right behind it, where it was')
    const next = await nextOf(ids.todo, 'Gamma')
    t.eq([await log(page), await card(page, ids.gamma), await card(page, next)], [['local:Mark card done'], { title: 'Gamma', list: ids.todo, start: '2026-12-22', due: '2026-12-24T16:30', recur: null, done: true }, { title: 'Gamma', list: ids.todo, start: '2026-12-29', due: '2026-12-31T16:30', recur: { unit: 'week', every: 1 }, done: false }], 'X8: one transaction, "Mark card done", made both: the done card keeps its dates and has lost its rule; the next one is due a week later at the same time of day, starts as long before, and has the rule')
    t.eq(await rest(page, next), { desc: 'Every **week**.', labels: [ids.bug], estimate: 3, cover: 'blue', archived: false, checks: [['First', false], ['Second', false]] }, 'X8: it is a copy: description, labels, estimate, cover, and the checklist with every item unticked')
    t.eq((await rest(page, ids.gamma)).checks, [['First', true], ['Second', false]], 'the done card keeps its ticks')
    t.eq([await D(page, 'meta', ids.gamma), await D(page, 'meta', next)], [[['card-due', 'Dec 22 – 24, 4:30 PM', 'done', 'Done']], [['card-due', 'Dec 29 – 31, 4:30 PM', 'later', 'Due'], ['card-repeat', '', '', 'Repeats weekly']]], 'X8: on the canvas the done card shows its span as done and no repeat mark; the next one shows the next span and the mark')
    await see(page, 'toasts', [], [NEXT('Dec 31, 4:30 PM')], 'X8: a toast says "Done. The next one is due Dec 31, 4:30 PM." and offers Undo')

    await toast('Done. The next one').locator(q('toast-action')).click()
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: Undo in the toast takes back both: one "Gamma", not done')
    t.eq([await log(page), await card(page, ids.gamma), await card(page, next), mine(await D(page, 'toasts'))], [['undo:Mark card done'], { title: 'Gamma', list: ids.todo, start: '2026-12-22', due: '2026-12-24T16:30', recur: { unit: 'week', every: 1 }, done: false }, null, []], 'X8: one undo step: the card has its rule again, the next card is gone, and so is the toast')

    await tile(ids.gamma).locator(q('card-done')).click()
    await see(page, 'toasts', [], [NEXT('Dec 31, 4:30 PM')], 'done again: the toast again')
    await page.keyboard.press('Control+z')
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: one Ctrl+Z takes back both as well')
    await frames(page)
    t.eq([await log(page), mine(await D(page, 'toasts'))], [['local:Mark card done', 'undo:Mark card done'], []], 'one undo step, and the toast goes with it')
    await page.keyboard.press('Control+Shift+z')
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma*', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'and one Ctrl+Shift+Z makes both again')
    await frames(page)
    t.eq([await log(page), mine(await D(page, 'toasts'))], [['redo:Mark card done'], []], 'a redo is not announced again')

    // not done again, and done once more: nothing is made, nothing removed
    await tile(ids.gamma).locator(q('card-done')).click()
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'done') !== true, ids.gamma)
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: the done card marked not done again: the next card stays, nothing is made')
    await frames(page)
    t.eq([await log(page), (await card(page, ids.gamma)).recur, mine(await D(page, 'toasts'))], [['local:Mark card not done'], null, []], 'one transaction; the card has no rule any more, and nothing is said about a next card')
    await tile(ids.gamma).locator(q('card-done')).click()
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma*', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: and done once more: no second next card')
    await frames(page)
    t.eq([await log(page), mine(await D(page, 'toasts'))], [['local:Mark card done'], []], 'one transaction, and nothing is said about a next card')
  })

  await scenario('done by the card menu, the dialog, Space and the picker', async () => {
    // the card menu, on a daily card left alone for a week
    await tile(ids.delta).hover()
    await tile(ids.delta).locator(q('card-menu')).click()
    await L('card-menu-done').click()
    await see(page, 'toasts', [], [NEXT('Dec 25')], 'X8: "Mark as done" in the card menu of the daily card that was due a week ago: "Done. The next one is due Dec 25."')
    await see(page, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma*', 'Gamma', 'Delta*', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: one next card lies behind it: not one for each day that was missed')
    const delta = await nextOf(ids.todo, 'Delta')
    t.eq([await log(page), (await card(page, delta)).due, (await card(page, ids.delta)).due], [['local:Mark card done'], '2026-12-25', '2026-12-17'], 'X8: one transaction; the next card is for tomorrow, the done one keeps the date it had')

    // the dialog, on a monthly card finished a week early
    await tile(ids.epsilon).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    t.eq((await D(page, 'box')).repeat, 'Repeats monthly', 'the dialog of the monthly card says "Repeats monthly"')
    await L('dialog-done').click()
    await see(page, 'toasts', [], [NEXT('Jan 31, 2027')], 'X8: the tick in the dialog: "Done. The next one is due Jan 31, 2027."')
    await until(page, (id) => window.__d.column(id).includes('Epsilon*'), ids.todo)
    const epsilon = await nextOf(ids.todo, 'Epsilon')
    t.eq([await log(page), await card(page, epsilon), await D(page, 'box')], [['local:Mark card done'], { title: 'Epsilon', list: ids.todo, start: null, due: '2027-01-31', recur: { unit: 'month', every: 1 }, done: false }, { title: 'Dates', key: 'dates', shown: true, off: false, empty: 'false', text: 'Dec 31, 2026Done', badge: ['done', 'Dec 31, 2026Done'], repeat: null }], 'X8: one transaction; the next card is due on the 31st of January; the dialog stays on the done card, which says no rule any more')
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })

    // Space, on a card that repeats every 3 days
    await onto(ids.zeta)
    await log(page)
    await page.keyboard.press('Space')
    await see(page, 'toasts', [], [NEXT('Dec 27')], 'X8: Space on the card that repeats every 3 days: "Done. The next one is due Dec 27."')
    await until(page, (id) => window.__d.column(id).includes('Zeta*'), ids.todo)
    t.eq([await log(page), (await card(page, await nextOf(ids.todo, 'Zeta'))).recur], [['local:Mark card done'], { unit: 'day', every: 3 }], 'one transaction, and the next card repeats every 3 days too')

    // the tick in the picker, on a card whose title is markup
    await dates(ids.evil)
    await log(page)
    await L('due-done').click()
    await see(page, 'toasts', [], [NEXT('Dec 25')], 'X8: "Mark as done" in the picker: the toast')
    await until(page, ([id, name]) => window.__d.column(id).includes(name + '*'), [ids.todo, HOSTILE])
    const evil = await nextOf(ids.todo, HOSTILE)
    t.eq([await log(page), (await D(page, 'pop')).test, (await D(page, 'fields')).done, (await D(page, 'fields')).repeat, (await card(page, evil)).title, await inPage(page, () => window.__pwned), await page.locator('.pf-app img').count()], [['local:Mark card done'], 'due-picker', true, 'never', HOSTILE, undefined, 0], 'X8: one transaction; the picker stays on the done card, ticked and with "Never"; the title of the copy, which is markup, is the text it was: nothing ran, and there is no image')
    await page.keyboard.press('Escape')
    await shut()
    t.eq(await D(page, 'column', ids.todo), ['Alpha', 'Beta', 'Gamma*', 'Gamma', 'Delta*', 'Delta', 'Epsilon*', 'Epsilon', 'Zeta*', 'Zeta', HOSTILE + '*', HOSTILE, 'Pattern'], 'X8: every next card lies right behind the card it follows')

    // a template never repeats
    await tile(ids.pattern).locator(q('card-done')).click()
    await until(page, (id) => window.__d.column(id).includes('Pattern*'), ids.todo)
    await frames(page)
    t.eq([await log(page), (await D(page, 'column', ids.todo)).slice(-2), (await card(page, ids.pattern)).recur, mine(await D(page, 'toasts'))], [['local:Mark card done'], [HOSTILE, 'Pattern*'], { unit: 'day', every: 1 }, []], 'X8: a template card with a rule is marked done and makes no card: it keeps its rule, and nothing is said')
    await page.keyboard.press('Control+z')
    await until(page, (id) => window.planfile.store.value(window.planfile.store.get(id), 'done') !== true, ids.pattern)
    await log(page)
  })

  await scenario('done by a move into the list that completes its cards', async () => {
    // a drag
    await drag(await center(tile(ids.eta)), await center(col(ids.done)))
    await see(page, 'column', [ids.done], ['Eta*'], 'X8: the card "Eta", which repeats every two weeks, is dragged into "Done", the list that marks its cards complete')
    await see(page, 'column', [ids.doing], ['Eta', 'Theta', 'Iota'], 'X8: the next "Eta" lies in the list it came from, at the place it had: the first')
    const eta = await nextOf(ids.doing, 'Eta')
    t.eq([await log(page), await card(page, eta), await card(page, ids.eta)], [['local:Move card'], { title: 'Eta', list: ids.doing, start: '2027-01-06', due: '2027-01-08', recur: { unit: 'week', every: 2 }, done: false }, { title: 'Eta', list: ids.done, start: '2026-12-23', due: '2026-12-25', recur: null, done: true }], 'X8: one transaction, "Move card", made both: the next card is due two weeks on, with the same two days between start and due')
    await see(page, 'toasts', [], [NEXT('Jan 8, 2027')], 'X8: the toast says so')
    await page.keyboard.press('Control+z')
    await see(page, 'column', [ids.done], [], 'X8: one Ctrl+Z: the card is out of "Done" again')
    t.eq([await D(page, 'ids', ids.doing), await log(page), await card(page, eta), (await card(page, ids.eta)).recur], [[ids.eta, ids.theta, ids.iota], ['undo:Move card'], null, { unit: 'week', every: 2 }], 'back at its place with its rule, and the next card is gone: one undo step')

    // the keyboard: "." carries the card to the list on the right
    await onto(ids.theta)
    await log(page)
    await page.keyboard.press('.')
    await see(page, 'column', [ids.done], ['Theta*'], 'X8: "." on the weekday card "Theta" in "Doing" carries it into "Done"')
    await see(page, 'toasts', [], [NEXT('Dec 25')], 'X8: "Done. The next one is due Dec 25.", the Friday')
    t.eq([await log(page), await D(page, 'column', ids.doing), (await card(page, await nextOf(ids.doing, 'Theta'))).due], [['local:Move card'], ['Eta', 'Theta', 'Iota'], '2026-12-25'], 'one transaction; the next "Theta" is where the card was, between the two others')

    // "Move…" of the card menu, which says what it did itself. There is one Undo toast at a time, and the one that
    // stays is the one about the card that was made: nobody saw that happen.
    await tile(ids.iota).hover()
    await tile(ids.iota).locator(q('card-menu')).click()
    await L('card-menu-move').click()
    await L('move-pop').waitFor()
    await L('move-to-list').selectOption(ids.done)
    await D(page, 'said')
    await L('move-go').click()
    await see(page, 'column', [ids.done], ['Theta*', 'Iota*'], 'X8: the yearly card "Iota" is moved into "Done" with "Move…" of the card menu')
    await see(page, 'column', [ids.doing], ['Eta', 'Theta', 'Iota'], 'X8: its next card is where it was')
    await see(page, 'toasts', [], [NEXT('Dec 24, 2027')], 'X8: a repeating card moved into the list that completes its cards through "Move…" of the card menu: ONE toast, "Done. The next one is due Dec 24, 2027.", with Undo')
    await frames(page)
    const iota = await nextOf(ids.doing, 'Iota')
    t.eq([await log(page), await D(page, 'said'), await D(page, 'toasts'), (await card(page, iota)).due], [['local:Move card'], ['Card moved to “Done”', 'Done. The next one is due Dec 24, 2027.'], [NEXT('Dec 24, 2027')], '2027-12-24'], 'X8: one transaction. The menu said "Card moved to “Done”", the next card was told after it and took its place: two frames on it is still the one toast')
    await toast('Done. The next one').locator(q('toast-action')).click()
    await see(page, 'column', [ids.done], ['Theta*'], 'X8: its Undo takes back the move: "Iota" is out of "Done" again')
    await frames(page)
    t.eq([await log(page), await D(page, 'ids', ids.doing).then((list) => list[2]), await D(page, 'column', ids.doing), await card(page, iota), await D(page, 'toasts')], [['undo:Move card'], ids.iota, ['Eta', 'Theta', 'Iota'], null, []], 'X8: and the new card with it: one undo step, "Iota" is back at its place with nothing behind it, and no toast is left')

    // several at once: "Move all cards to…"
    await col(ids.later).locator(q('list-menu')).click()
    await L('list-menu-move-all').click()
    await D(page, 'said')
    await page.locator(q('list-menu-target') + '[data-id="' + ids.done + '"]').click()
    await see(page, 'column', [ids.later], ['Mu', 'Xi'], 'X8: "Move all cards to… Done" on a list of three, two of them repeating: each of the two leaves its next card behind, in their order')
    await see(page, 'toasts', [], [['info', 'Done. The next 2 cards were made.', 'Undo']], 'X8: one toast, which counts the next cards: "Done. The next 2 cards were made."')
    await frames(page)
    const [mu, xi] = await D(page, 'ids', ids.later)
    t.eq([await log(page), await D(page, 'said'), await D(page, 'toasts'), await D(page, 'column', ids.done), (await card(page, mu)).due, (await card(page, xi)).due], [['local:Move 3 cards'], ['Moved 3 cards to “Done”', 'Done. The next 2 cards were made.'], [['info', 'Done. The next 2 cards were made.', 'Undo']], ['Theta*', 'Mu*', 'Nu*', 'Xi*'], '2026-12-25', '2027-01-24'], 'X8: one transaction, "Move 3 cards", made all of it; the menu said "Moved 3 cards", and the toast that stays is the one about the next cards')
    await toast('The next 2 cards').locator(q('toast-action')).click()
    await see(page, 'column', [ids.later], ['Mu', 'Nu', 'Xi'], 'X8: its Undo takes all of it back')
    await frames(page)
    t.eq([await log(page), await D(page, 'ids', ids.later), await D(page, 'column', ids.done), await D(page, 'toasts')], [['undo:Move 3 cards'], [ids.mu, ids.nu, ids.xi], ['Theta*'], []], 'one undo step; the three cards are back, the two next cards are gone, and so is the toast')
  })

  // =================================================================================================================
  // The toast is said a frame after the step, and only while Undo still means that step.
  // =================================================================================================================
  await scenario('another step right behind it', async () => {
    await D(page, 'said')
    // (The page makes a change of its own right behind the next one that is made, before the frame is over.)
    await inPage(page, (id) => {
      const off = window.planfile.on('change', () => {
        off()
        queueMicrotask(() => window.planfile.store.tx('Right behind it', (tx) => void tx.update(id, { desc: 'Changed right behind it.' })))
      })
    }, ids.alpha)
    await tile(ids.mu).locator(q('card-done')).click()
    await see(page, 'column', [ids.later], ['Mu*', 'Mu', 'Nu', 'Xi'], 'the daily card "Mu" is ticked and its next card is made, and another change is made here before the frame is over')
    await frames(page)
    t.eq([await log(page), (await D(page, 'said')).filter((text) => /^Done\. The next /.test(text)), mine(await D(page, 'toasts'))], [['local:Mark card done', 'local:Right behind it'], [], []], 'X8: then nothing is said about the next card: Undo would take back the other change, not the card')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await see(page, 'column', [ids.later], ['Mu', 'Nu', 'Xi'], 'two Ctrl+Z take back both steps')
    await log(page)
  })

  // =================================================================================================================
  // A change from elsewhere while the picker is open, and the card deleted under it.
  // =================================================================================================================
  await scenario('changes from elsewhere', async () => {
    await dates(ids.alpha)
    await log(page)
    await setCard(page, ids.alpha, { start: '2026-12-23', recur: { unit: 'week', every: 1 } })
    await see(page, 'fields', [], { start: '2026-12-23', date: '2026-12-25', time: '', repeat: 'weekly', repeatOff: false, custom: null, note: '', remove: 'Remove dates', done: false }, 'the start date and the rule change elsewhere while the picker is open: fields that were not touched follow')
    await type('due-date', '12262026')
    await setCard(page, ids.alpha, { due: '2026-12-28T08:00', start: '2026-12-22', done: true })
    await see(page, 'fields', [], { start: '2026-12-22', date: '2026-12-26', time: '08:00', repeat: 'weekly', repeatOff: false, custom: null, note: '', remove: 'Remove dates', done: true }, 'a field that was typed into keeps what was typed, the others go on following: the start, the time, the done tick')
    await L('due-save').click()
    await shut()
    t.eq([(await card(page, ids.alpha)).due, (await card(page, ids.alpha)).start, (await card(page, ids.alpha)).recur, await log(page)], ['2026-12-26T08:00', '2026-12-22', { unit: 'week', every: 1 }, ['local:From elsewhere', 'local:From elsewhere', 'local:Set due date']], 'Save writes the one thing that was changed here, the due date, and leaves the rest as it came from elsewhere')

    await page.keyboard.press('d')
    await L('due-picker').waitFor()
    await elsewhere(page, (tx, store, id) => void tx.remove(id), ids.alpha)
    await see(page, 'pop', [], null, 'the card is deleted elsewhere while its picker is open: the picker closes')
    t.eq([await log(page), await D(page, 'toasts'), page.errors], [['local:From elsewhere'], [], []], 'quietly: nothing is written, nothing is said, nothing failed')
    await see(page, 'focus', [], 'card-tile:' + ids.beta, 'and the keyboard, which was in the picker, is not left on the page itself: it is on the card that took the place')

    // The card is still in the store but has left the board in view: archived elsewhere, or its list archived. A
    // picker that hangs on its tile goes with the tile; what was typed and not saved is dropped, as Escape drops it.
    await dates(ids.beta)
    const had = (await card(page, ids.beta)).due
    await type('due-date', '01152027')
    await log(page)
    await setCard(page, ids.beta, { archived: true, archivedAt: '2026-12-24T09:20:00.000Z' })
    await see(page, 'pop', [], null, 'the card is archived elsewhere while its picker is open with a date typed: its tile leaves the board, and the picker closes')
    t.eq([await log(page), (await card(page, ids.beta)).due === had, await D(page, 'toasts'), page.errors], [['local:From elsewhere'], true, [], []], 'quietly: what was typed is written nowhere, nothing is said, nothing failed')
    await see(page, 'focus', [], 'card-tile:' + ids.gamma, 'and the keyboard is on the card that took the place')
    await dates(ids.eta)
    await log(page)
    await setCard(page, ids.doing, { archived: true })
    await see(page, 'pop', [], null, 'the list of the card is archived elsewhere while its picker is open: the picker closes')
    t.eq([await log(page), await D(page, 'toasts'), page.errors], [['local:From elsewhere'], [], []], 'as quietly')
    await until(page, () => window.__d.focus() !== null && window.__d.focus() !== 'canvas')
    t.ok(/^(card-tile:|composer-open$)/.test((await D(page, 'focus')) || ''), 'and the keyboard is on a list that is there (a card, or "Add a card"), not on the page itself', String(await D(page, 'focus')))
    await dates(ids.xi)
    await log(page)
    await elsewhere(page, (tx, store, id) => {
      const board = tx.create('board', { name: 'Elsewhere' })
      tx.move(id, { parent: tx.create('list', { board, name: 'There' }) })
    }, ids.xi)
    await see(page, 'pop', [], null, 'the card is moved to another board elsewhere while its picker is open: the picker closes')
    t.eq([await log(page), await D(page, 'ids', ids.later), await D(page, 'toasts'), page.errors], [['local:From elsewhere'], [ids.mu, ids.nu], [], []], 'as quietly: the card has left the list, nothing is said, nothing failed')
    // Opened from the card dialog, the picker hangs on the dialog, which stays open on an archived card: so does the picker.
    await tile(ids.gamma).locator(q('card-title')).click()
    await L('card-dialog').waitFor()
    await L('dialog-due').click()
    await L('due-picker').waitFor()
    await setCard(page, ids.gamma, { archived: true, archivedAt: '2026-12-24T09:21:00.000Z' })
    await until(page, (id) => !document.querySelector('[data-test="card-tile"][data-id="' + id + '"]'), ids.gamma)
    await frames(page)
    const over = await D(page, 'pop')
    t.eq([over && over.test, over && over.card, await D(page, 'count', 'card-dialog'), page.errors], ['due-picker', ids.gamma, 1, []], 'opened from the card dialog, the picker stays when the card is archived elsewhere: the dialog still shows the card, and the picker hangs on the dialog, not on a tile')
    await page.keyboard.press('Escape')
    await shut()
    await page.keyboard.press('Escape')
    await L('card-dialog').waitFor({ state: 'detached' })

    // A filter that hides the card is another matter: the card is still on the board. The picker stays where it is,
    // as the label picker does: "Mark as done" ticked in it while done cards are hidden does not shut it under the hand.
    await L('filter-button').click()
    await L('filter-hide-done').click()
    await page.keyboard.press('Escape')
    await L('filter-pop').waitFor({ state: 'detached' })
    await dates(ids.nu)
    await log(page)
    await L('due-done').click()
    await see(page, 'ids', [ids.later], [ids.mu], 'with "Hide done cards" on, "Mark as done" ticked in the picker of a card: the card is done and its tile leaves the list')
    await frames(page)
    const hid = await D(page, 'pop')
    t.eq([hid && hid.test, hid && hid.card, hid && hid.inView, hid ? (await D(page, 'fields')).done : null, await log(page)], ['due-picker', ids.nu, true, true, ['local:Mark card done']], 'and the picker stays where it is, with its tick: a filter that hides the card does not take its picker away')
    await L('due-done').click()
    await see(page, 'ids', [ids.later], [ids.mu, ids.nu], 'the tick taken off again in the picker that stayed: the card is back in its list')
    await page.keyboard.press('Escape')
    await shut()
    await L('filter-button').click()
    await L('filter-hide-done').click()
    await page.keyboard.press('Escape')
    await L('filter-pop').waitFor({ state: 'detached' })
    t.eq([await log(page), page.errors], [['local:Mark card not done'], []], 'nothing else was written, nothing failed')
  })

  // =================================================================================================================
  // A real second tab on the same file: the card, its list and its board are archived there while "Dates" is open
  // here, from the menu of the card. (No held clock in this one: both tabs and the file between them keep the time
  // of the machine. The way the change travels is that of tests/browser/m8-outside.test.mjs.)
  // =================================================================================================================
  await scenario('archived in a second tab', async () => {
    const W = wide.ids
    const name = 'm8-dates-tabs.html'
    b.server.put('/' + name, wide.text)
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Berlin', locale: 'en-US' })
    const p = await open(ctx, '/' + name)
    await inPage(p, async (file) => {
      await window.__t.seed(file, await (await fetch(location.href)).text())
      await window.__t.link(file)
      await window.__t.saved()
    }, name)
    const other = await open(ctx, '/' + name, false)
    await inPage(other, async (file) => {
      await window.__t.link(file)
      await window.__t.saved()
    }, name)
    await p.bringToFront() // the tab opened last is the one in front, and the tab under test needs the frames
    await until(p, () => !!document.querySelector('[data-test="file-chip"][data-state="linked"]'))
    const h = hands(p)
    /** The other tab has what the file has, changes a record and saves; this page is looked at again, and holds the change. */
    const there = async (id, patch) => {
      await inPage(p, () => window.__t.saved())
      const key = await inPage(p, () => window.planfile.store.contentKey())
      await inPage(other, async ([key, id, patch]) => {
        window.dispatchEvent(new Event('focus'))
        await window.__t.until(() => window.planfile.store.contentKey() === key, 20000, 'the other tab catches up')
        await window.__t.saved()
        window.planfile.store.tx('In the other tab', (tx) => void tx.update(id, patch))
        await window.planfile.file.saveNow()
      }, [key, id, patch])
      await inPage(p, () => window.dispatchEvent(new Event('focus')))
      const came = await until(p, ([id, patch]) => {
        const rec = window.planfile.store.get(id)
        return !!rec && Object.keys(patch).every((field) => rec[field] === patch[field])
      }, [id, patch], 20000)
      if (!came) throw new Error('the change of the other tab never arrived in this page')
      await frames(p)
    }
    /** "Dates…" in the menu of a card, and a due date typed that is not saved. */
    const typed = async (id) => {
      await h.tile(id).hover()
      await h.tile(id).locator(q('card-menu')).click()
      await h.L('card-menu-due').click()
      await h.L('due-picker').waitFor()
      await h.type('due-date', '01152027')
      t.eq([(await D(p, 'pop')).card, (await D(p, 'fields')).date], [id, '2027-01-15'], '"Dates…" in the menu of the card "' + (await card(p, id)).title + '", and another due date typed into it')
      await log(p)
      await D(p, 'said')
      return (await card(p, id)).due
    }
    /** What this page itself wrote, of all that its log saw. */
    const own = (entries) => [entries.length > 0, entries.filter((entry) => /^(local|undo|redo):/.test(entry))]

    let had = await typed(W.beta)
    await there(W.beta, { archived: true, archivedAt: new Date().toISOString() })
    await see(p, 'pop', [], null, 'the card is archived in a second tab while "Dates" is open on its tile: the popover closes (no "Save" is left over a card nobody sees)')
    t.eq([own(await log(p)), (await card(p, W.beta)).due === had, await D(p, 'said'), p.errors], [[true, []], true, [], []], 'quietly: the change came in, this page wrote nothing, the typed date is nowhere, no toast came up, nothing failed')
    await see(p, 'focus', [], 'card-tile:' + W.gamma, 'and the keyboard, which was in the popover, is on the card that took the place')

    had = await typed(W.eta)
    await there(W.doing, { archived: true })
    await see(p, 'pop', [], null, 'the list of the card is archived in a second tab while "Dates" is open on the tile: the popover closes')
    t.eq([own(await log(p)), (await card(p, W.eta)).due === had, await D(p, 'said'), p.errors], [[true, []], true, [], []], 'as quietly')
    await until(p, () => window.__d.focus() !== null && window.__d.focus() !== 'canvas')
    t.ok(/^(card-tile:|composer-open$)/.test((await D(p, 'focus')) || ''), 'and the keyboard is on a list that is there (a card, or "Add a card"), not on the page itself', String(await D(p, 'focus')))

    had = await typed(W.mu)
    await there(W.board, { archived: true })
    await see(p, 'pop', [], null, 'the board is archived in a second tab while "Dates" is open on a tile of it: the popover closes, and does not stand over the other board')
    await until(p, (id) => !!document.querySelector('[data-test="card-tile"][data-id="' + id + '"]') && window.__said.length > 0, W.omega)
    await frames(p)
    const said = await D(p, 'said')
    t.eq([await D(p, 'ids', W.there), said.length, /was archived/.test(said[0] || ''), own(await log(p)), (await card(p, W.mu)).due === had, p.errors], [[W.omega], 1, true, [true, []], true, []], 'the page shows the other board and says once that this one was archived: the popover says nothing of its own, and nothing was written', JSON.stringify(said))
    await until(p, () => window.__d.focus() !== null)
    const at = await inPage(p, () => {
      const el = document.activeElement
      return [el === document.body || el === document.documentElement, !!el.closest('.pf-pop'), el.isConnected]
    })
    t.eq(at, [false, false, true], 'and the keyboard is on the page that is shown now: not on <body>, not in a popover that is gone', String(await D(p, 'focus')))
  })

  // =================================================================================================================
  // Dates that are none, and early years: the board shows the day the text names, or no date. A file may hold the
  // 31st of February or 25 o'clock (the registry takes them); nothing here reads another day into them, and
  // nothing is written to mend them.
  // =================================================================================================================
  await scenario('dates that are none', async () => {
    const W = wide.ids
    b.server.put('/m8-dates-odd.html', wide.text)
    const p = await open(await desk(), '/m8-dates-odd.html')
    const h = hands(p)
    t.eq(
      [await D(p, 'meta', W.short), await D(p, 'meta', W.hour), await D(p, 'meta', W.span), await D(p, 'meta', W.one), await D(p, 'meta', W.early), await D(p, 'meta', W.begun)],
      [[['card-start', 'Started Dec 20', '', 'Start date']], [], [['card-due', 'Dec 27', 'later', 'Due']], [['card-due', 'Jan 1, 0001', 'overdue', 'Overdue']], [['card-due', 'Dec 25 – 31, 0099, 4:30 PM', 'overdue', 'Overdue']], [['card-start', 'Started Jan 1, 0001', '', 'Start date']]],
      'on the tiles: due "2026-02-31" is no date (not "Mar 3"): the card shows its start alone, and no repeat mark; "25:00" is no date; a start on the 30th of February is none, the due date stands alone; the year 1 is the year 1 (not 1901) and the year 99 the year 99 (not 1999), each written with four digits, as a due date, in a span and as a start alone',
    )
    t.eq([await D(p, 'name', W.short), await D(p, 'name', W.hour)].map((name) => /due|repeat/i.test(name || '')), [false, false], 'and the names of those two tiles speak of no due date and no repeat', JSON.stringify([await D(p, 'name', W.short), await D(p, 'name', W.hour)]))
    // The picker of such a card: the due date reads as none; what it does not show it does not write.
    await h.dates(W.short)
    await see(p, 'fields', [], { start: '2026-12-20', date: '', time: '', repeat: 'weekly', repeatOff: true, custom: null, note: '', remove: 'Remove start date', done: false }, 'the picker of the card with due "2026-02-31": the due date is empty, "Repeat" waits for one, and what can be removed is the start date')
    await log(p)
    await h.L('due-save').click()
    await h.shut()
    t.eq([await log(p), (await card(p, W.short)).due, (await card(p, W.short)).recur, await D(p, 'toasts'), p.errors], [[], '2026-02-31', { unit: 'week', every: 1 }, [], []], '"Save" with nothing changed writes nothing: the text is not mended on the way, and its rule stays')
    await p.keyboard.press('d')
    await h.L('due-picker').waitFor()
    await h.L('due-remove').click()
    await h.shut()
    await see(p, 'meta', [W.short], [], '"Remove start date": the tile has no date left to show')
    t.eq([await log(p), (await card(p, W.short)).start, (await card(p, W.short)).due], [['local:Remove start date'], null, '2026-02-31'], 'it removed the start date and nothing else: the text that is no date was not written over')
    await p.keyboard.press('Control+z')
    await see(p, 'meta', [W.short], [['card-start', 'Started Dec 20', '', 'Start date']], 'Ctrl+Z brings the start date back')
    await log(p)
    // Finished, a card whose due date is none makes no next card, whatever its rule.
    await h.tile(W.hour).locator(q('card-done')).click()
    await until(p, (id) => window.planfile.store.get(id).done === true, W.hour)
    await frames(p)
    t.eq([await log(p), (await D(p, 'column', W.odd)).length, mine(await D(p, 'toasts')), (await card(p, W.hour)).due], [['local:Mark card done'], 6, [], '2026-12-24T25:00'], 'the card with due "…T25:00" and a daily rule is ticked: it is done, no next card is made and none is promised; its text stays')
    // A date set over such a text is a date like any other.
    await h.dates(W.hour)
    await see(p, 'fields', [], { start: '', date: '', time: '', repeat: 'daily', repeatOff: true, custom: null, note: '', remove: null, done: true }, 'its picker shows no date and no time, and nothing to remove')
    await h.L('due-tomorrow').click()
    await h.shut()
    await see(p, 'meta', [W.hour], [['card-due', 'Dec 25', 'done', 'Done'], ['card-repeat', '', '', 'Repeats daily']], '"Tomorrow" in it: the tile has a due date, and its repeat mark again')
    t.eq([await log(p), (await card(p, W.hour)).due], [['local:Set due date'], '2026-12-25'], 'one transaction; the card has a real due date, without the time that was none')
    // A year typed with two digits is the year the field keeps, and the tile says which.
    await h.dates(W.span)
    await see(p, 'fields', [], { start: '', date: '2026-12-27', time: '', repeat: 'never', repeatOff: false, custom: null, note: '', remove: 'Remove due date', done: false }, 'the picker of the card whose start is "2026-02-30": the start date is empty')
    await h.type('due-date', '122726')
    await h.L('due-save').click()
    await h.shut()
    await see(p, 'meta', [W.span], [['card-due', 'Dec 27, 0026', 'overdue', 'Overdue']], 'a year typed with two digits ("12/27/26") is kept by the field as the year 26: the tile says "Dec 27, 0026" and that it is overdue, not "Dec 27, 26"')
    t.eq([(await card(p, W.span)).due, (await card(p, W.span)).start, await log(p)], ['0026-12-27', '2026-02-30', ['local:Set due date']], 'one transaction, the due date alone: the start that is none was not written over')
    await h.tile(W.early).locator(q('card-title')).click()
    await h.L('card-dialog').waitFor()
    await until(p, () => !!window.__d.box() && window.__d.box().badge !== null)
    t.eq([(await D(p, 'box')).text, (await D(p, 'box')).badge], ['Dec 25 – 31, 0099, 4:30 PMOverdue', ['overdue', 'Dec 25 – 31, 0099, 4:30 PMOverdue']], 'the dialog of the card of the year 99 says the span with that year, in four digits')
    await p.keyboard.press('Escape')
    await h.L('card-dialog').waitFor({ state: 'detached' })
  })

  // =================================================================================================================
  // A read-only workspace: the dates are shown, nothing that writes is offered.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8-dates-newer.html', newerText)
    const p = await open(await desk(), '/m8-dates-newer.html')
    const h = hands(p)
    t.eq([await inPage(p, () => window.planfile.store.readonly), await D(p, 'meta', ids.gamma), await D(p, 'meta', ids.eta)], [true, [['card-due', 'Dec 22 – 24, 4:30 PM', 'soon', 'Due soon'], ['card-repeat', '', '', 'Repeats weekly']], [['card-due', 'Dec 23 – 25', 'soon', 'Due soon'], ['card-repeat', '', '', 'Repeats every two weeks']]], 'X7, X8: a workspace of a newer schema is read-only: the tiles show the spans and the repeat marks all the same')
    await h.tile(ids.gamma).locator(q('card-title')).click()
    await h.L('card-dialog').waitFor()
    await see(p, 'box', [], { title: 'Dates', key: 'dates', shown: true, off: true, empty: 'false', text: 'Dec 22 – 24, 2026, 4:30 PMDue soonRepeats weekly', badge: ['soon', 'Dec 22 – 24, 2026, 4:30 PMDue soon'], repeat: 'Repeats weekly' }, 'X7, X8: the dialog shows the span and the rule in words; the box cannot be pressed')
    t.eq([await D(p, 'count', 'dialog-act-due'), await h.L('dialog-due').getAttribute('title')], [0, ''], 'and there is no action "Dates" and no promise of a change')
    await p.keyboard.press('Escape')
    await h.L('card-dialog').waitFor({ state: 'detached' })
    await until(p, (want) => window.__d.focus() === want, 'card-tile:' + ids.gamma)
    await p.keyboard.press('d')
    await h.tile(ids.alpha).locator(q('card-title')).click()
    await h.L('card-dialog').waitFor()
    t.eq([await D(p, 'pop'), (await D(p, 'box')).shown, await D(p, 'count', 'dialog-part')], [null, false, 0], '"d" on a card opens no picker there; and the dialog of a card without dates has no box "Dates" at all')
    await p.keyboard.press('Escape')
    await h.L('card-dialog').waitFor({ state: 'detached' })
    t.eq([await h.tile(ids.gamma).locator(q('card-done')).isDisabled(), await log(p), await inPage(p, () => window.planfile.store.canUndo)], [true, [], false], 'the tick of a repeating card cannot be pressed, and nothing was written')
  })

  // =================================================================================================================
  // A phone: 360 x 740, a finger, dark.
  // =================================================================================================================
  await scenario('a phone', async () => {
    b.server.put('/m8-dates-phone.html', fx.text)
    const p = await open(await desk({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8-dates-phone.html')
    const h = hands(p)
    await h.tile(ids.gamma).locator(q('card-title')).tap()
    await h.L('card-dialog').waitFor()
    await h.L('dialog-due').tap()
    await see(p, 'pop', [], { test: 'due-picker', card: ids.gamma, role: 'dialog', label: 'Dates', inView: true }, 'X7: on a phone a tap on the box "Dates" of the dialog opens the picker, all of it inside the window')
    await h.L('dates-repeat').selectOption('custom')
    await until(p, () => document.getAnimations().every((one) => one.playState === 'finished')) // the popover grows into place
    const sizes = await inPage(p, () => {
      const pop = document.querySelector('.pf-pop')
      const box = (name) => document.querySelector('[data-test="' + name + '"]').getBoundingClientRect()
      const names = ['dates-start', 'due-date', 'due-time', 'dates-repeat', 'dates-every', 'dates-unit', 'due-save']
      return { theme: window.__d.theme(), high: names.filter((name) => box(name).height < 40), inside: names.filter((name) => box(name).left < pop.getBoundingClientRect().left || box(name).right > pop.getBoundingClientRect().right), wide: box('dates-start').width > 250 && box('dates-repeat').width > 250, side: Math.round(box('due-date').top) === Math.round(box('due-time').top) && box('due-time').left > box('due-date').right, scrolls: pop.scrollHeight > pop.clientHeight + 1, inView: window.__d.pop().inView }
    })
    t.eq(sizes, { theme: 'dark', high: [], inside: [], wide: true, side: true, scrolls: false, inView: true }, 'X7, X8: with "Custom…" open too: every field is at least 40 px high and inside the popover; the start date and "Repeat" take its width, the due date and its time stand side by side; the popover does not scroll and is inside the window')
    await h.L('dates-every').tap()
    await p.keyboard.press('Control+a')
    await p.keyboard.type('2')
    await h.L('dates-unit').selectOption('month')
    await h.L('due-save').tap()
    await h.shut()
    await until(p, () => window.__d.box().repeat === 'Repeats every two months')
    t.eq([(await card(p, ids.gamma)).recur, await log(p), (await D(p, 'box')).repeat], [{ unit: 'month', every: 2 }, ['local:Set repeat'], 'Repeats every two months'], 'X8: "Every 2 months" and Save, by finger: one transaction, and the dialog says "Repeats every two months"')
    await h.L('dialog-close').tap()
    await h.L('card-dialog').waitFor({ state: 'detached' })
    await h.tile(ids.delta).locator(q('card-done')).tap()
    await see(p, 'toasts', [], [NEXT('Dec 25')], 'X8: a tap on the tick of a repeating card: the toast')
    const inWindow = await h.toast('Done. The next one').evaluate((el) => {
      const r = el.getBoundingClientRect()
      const action = el.querySelector('[data-test="toast-action"]').getBoundingClientRect()
      return [r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, action.height >= 40]
    })
    t.eq([inWindow, await log(p)], [[true, true], ['local:Mark card done']], 'the toast is inside the window, and its Undo is 40 px high')
    await h.toast('Done. The next one').locator(q('toast-action')).tap()
    await see(p, 'column', [ids.todo], ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', HOSTILE, 'Pattern'], 'X8: a tap on Undo takes both back')
    t.eq(await log(p), ['undo:Mark card done'], 'one undo step')
  })

  // =================================================================================================================
  // Every page: no error, no warning, no dialog of the browser.
  // =================================================================================================================
  for (const [url, p] of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no page error, no warning, no browser dialog')
} finally {
  await b.close()
}

// =====================================================================================================================
// The sources keep the rules that can be read off the text (docs/BOARD.md rules 1, 5, 6, 10, 13).
// =====================================================================================================================
{
  const dir = path.join(ROOT, 'src/app/board')
  const mineFiles = ['due.js', 'actions-dates.js']
  const sources = mineFiles.map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')])
  const code = (src) => src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const hits = (re) => sources.filter(([, src]) => re.test(code(src))).map(([name]) => name)
  t.eq(hits(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/), [], 'rule 5: no HTML strings: no innerHTML, outerHTML, insertAdjacentHTML or document.write')
  t.eq(hits(/\b(alert|confirm|prompt)\s*\(/), [], 'rule 6: no browser dialogs')
  t.eq(hits(/from\s+['"][^'"]*platform\//), [], 'rule 1: nothing is imported from src/platform')
  t.eq(hits(/\bwindow\.[A-Za-z_$]+\s*=[^=]|globalThis|__planfileTest/), [], 'nothing is put on window, and there is no test seam')
  t.eq(hits(/toISOString|getUTC|Date\.UTC|valueAsDate|Date\.parse/), [], 'no date goes through UTC')
  t.eq(hits(/Date\.now\(\)/), [], 'and no action reads the clock by itself: `now` is handed in')
  const names = new Set()
  for (const [, src] of sources) for (const m of src.matchAll(/(?:\btest: |\b(?:day|list)\()'([^']+)'/g)) names.add(m[1])
  const kebab = /^-?[a-z]+(-[a-z]+)*-?$/
  const fresh = Array.from(names).filter((name) => !/^(due-|card-due$|dialog-due)/.test(name)).sort()
  t.ok(Array.from(names).every((name) => kebab.test(name)), 'rule 10: the data-test names are kebab-case (' + names.size + ' of them)', Array.from(names).filter((name) => !kebab.test(name)).join(' '))
  t.eq(fresh, ['card-repeat', 'card-start', 'dates-custom', 'dates-every', 'dates-repeat', 'dates-repeat-words', 'dates-start', 'dates-start-badge', 'dates-unit'], 'the names this round adds: on the tile card-start and card-repeat, everything else dates-…')
  const css = fs.readFileSync(path.join(ROOT, 'src/css/dates.css'), 'utf8')
  t.eq(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || [], [], 'dates.css defines no colour of its own: every colour is a token of tokens.css')
}

console.log('# m8-dates took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
