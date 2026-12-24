// M8, the board interface, second round (docs/BOARD.md): the list menu, the card menu and the move picker of the
// built file, driven the way a person drives them. Clicks and keys are real ones; the store and the file are read to
// check what a gesture did, never to do it. Where a test makes something happen that no gesture of this page makes
// (another writer, the hook of another module), it says so.
//
// The hooks of the other second-round modules (openCard, labelPicker, duePicker, archiveCards, archiveList) are not
// part of this module. The page reaches the board's hook table through a one-time setter that catches the moment
// this module puts its own `listMenu` hook there (see HOOKS below); the tests put stand-ins into the table to prove
// that a row calls its hook with the right arguments, and take them out to prove that the row is then not offered.
// In the finished app those modules are there from the start, so every page of this test first takes their hooks out
// of the table (FOREIGN below): the tests then say the same thing whether or not the other modules are built in.
//
// A native select cannot be opened with the mouse in a headless browser: where the pointer would pick an option,
// the tests use selectOption (which sets the value and fires the events a pick fires); the keyboard runs use real keys.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-menus')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()

const FOREIGN = ['openCard', 'labelPicker', 'duePicker', 'archiveCards', 'archiveList']
const HOOKS = `Object.defineProperty(Object.prototype, 'listMenu', { configurable: true, set(fn) { delete Object.prototype.listMenu; window.__hooks = this; this.listMenu = fn } });`
// Every save into the linked file opens one writable on its handle: counted here, before the page's own scripts run.
const WRITES = `window.__writes = 0; { const open = FileSystemFileHandle.prototype.createWritable; FileSystemFileHandle.prototype.createWritable = function (...args) { window.__writes++; return open.apply(this, args) } }`

// Runs in the page before its scripts: what the tests read from the board, by data-test and data-id alone, and a
// log of every change event from the moment the engine surface exists.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const pop = () => one('list-menu-pop') || one('card-menu-pop') || one('move-pop')
  window.__log = []
  window.__calls = []
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) value.on('change', (e) => window.__log.push(e.origin + ':' + e.label))
    },
  })
  window.__b = {
    lists() {
      return all('list-column', one('canvas')).map((el) => [el.getAttribute('data-id'), text(one('list-name', el)), all('card-tile', el).map((c) => c.getAttribute('data-id'))])
    },
    card(id) {
      const el = document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
      return el ? { title: text(one('card-title', el)), num: text(one('card-num', el)), done: el.getAttribute('data-done'), checks: text(one('card-checks', el)) } : null
    },
    text: (name) => text(one(name)),
    count: (name) => all(name).length,
    /** The open menu of this module: its data-test, or null. */
    pop: () => (pop() ? pop().getAttribute('data-test') : null),
    /** Its controls in page order: the data-test, "!" when it is disabled, "+" when it is ticked. */
    rows() {
      const box = pop()
      return box ? Array.from(box.querySelectorAll('button[data-test], input[data-test], select[data-test]')).map((el) => el.getAttribute('data-test') + (el.disabled ? '!' : '') + (el.getAttribute('aria-checked') === 'true' ? '+' : '')) : null
    },
    row: (name) => text(one(name, pop())),
    targets: () => all('list-menu-target').map((el) => [el.getAttribute('data-id'), text(el)]),
    /** A select of the move picker: [its value, [the texts of its options]]. */
    select(name) {
      const el = one(name)
      return el ? [el.value, Array.from(el.options).map((o) => o.textContent)] : null
    },
    /** Where the keyboard is: [data-test, the data-id of the record it belongs to (null for a row of a menu)]. */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const owner = el.closest('[data-id]')
      return [el.getAttribute('data-test'), owner ? owner.getAttribute('data-id') : null]
    },
    /** The toasts, but those the top bar shows for an undo or redo ("Undone: …"). */
    toasts: () => all('toast').map((el) => text(one('toast-text', el)) + (one('toast-action', el) ? ' [' + text(one('toast-action', el)) + ']' : '')).filter((line) => !/^(Undone|Redone): /.test(line)),
    /** Dismiss every toast, so that the next assertion sees only what comes after. */
    quiet: () => all('toast-close').forEach((el) => el.click()),
    /** The box of a control, rounded, and whether it lies inside the window. */
    box(name) {
      const el = one(name)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 }
    },
    /** Put a stand-in for the hook of another module into the board's hook table, or take it out again. */
    hook(name, on) {
      if (!on) return void delete window.__hooks[name]
      window.__hooks[name] = (...args) => void window.__calls.push([name].concat(args.map((a) => (a instanceof Element ? '<' + a.getAttribute('data-test') + ' ' + (a.closest('[data-id]') || a).getAttribute('data-id') + '>' : a))))
    },
    calls: () => window.__calls.splice(0),
    /** Open a menu the way another module does: through the hook, on the tile of the card. */
    via(name, cardId) {
      window.__hooks[name](cardId, document.querySelector(q('card-tile') + '[data-id="' + cardId + '"]'))
    },
  }
}

const B = (page, method, ...args) => page.evaluate(([m, a]) => window.__b[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

/** Wait until __b[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__b[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await B(page, method, ...args), want, name)
}

/** The board at `boardAt` as the store has it: [[list id, list name, [card ids]]], archived records left out. */
const model = (page, boardAt = 0) =>
  inPage(page, (at) => {
    const s = window.planfile.store
    const live = (r) => s.value(r, 'archived') !== true
    const board = s.list('board').filter(live)[at]
    return !board ? [] : s.children(board.id, 'list').filter(live).map((l) => [l.id, s.value(l, 'name'), s.children(l.id, 'card').filter(live).map((c) => c.id)])
  }, boardAt)
const cardsIn = async (page, listId, boardAt = 0) => (await model(page, boardAt)).find((l) => l[0] === listId)[2]
/** Fields of a record, straight from the store. */
const rec = (page, id, fields) => inPage(page, ([i, f]) => f.map((field) => (window.planfile.store.get(i) ? window.planfile.store.value(window.planfile.store.get(i), field) : 'gone')), [id, fields])
/** A change that this page did not make through its interface: another writer. */
const outside = (page, fn, arg) => inPage(page, ([src, a]) => window.planfile.store.tx('outside', (tx) => new Function('tx', 'a', 'return (' + src + ')(tx, a)')(tx, a)), [fn.toString(), arg])

/** Wait for the canvas to show what the store holds, and assert that it does. → the model */
async function drawn(page, name) {
  let m
  let d
  for (let i = 0; i < 80; i++) {
    m = await model(page)
    d = await B(page, 'lists')
    if (JSON.stringify(m) === JSON.stringify(d)) break
    await page.waitForTimeout(50)
  }
  t.eq(d, m, name)
  return m
}

const pages = []
const b = await launch()

async function open(ctx, url, { init = '', linked = false } = {}) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' + HOOKS + WRITES + init })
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
  await inPage(page, (names) => names.forEach((name) => delete window.__hooks[name]), FOREIGN)
  if (linked) {
    const name = url.slice(1)
    await inPage(page, async (n) => {
      await window.__t.seed(n, await (await fetch(location.href)).text())
      await window.__t.link(n)
      await window.__t.saved()
    }, name)
    page.linked = true
  }
  page.logged = (await inPage(page, () => window.__log.length)) || 0
  return page
}

/**
 * One action of a person: run `gesture`, then assert the change events it made (as `origin:label`) and, on a page
 * that is linked to its file, that the file was written exactly once for it (or not at all when nothing changed).
 */
async function step(page, name, gesture, want) {
  page.logged = await inPage(page, () => window.__log.length)
  const before = await inPage(page, () => window.__writes)
  await gesture()
  if (want.length) await until(page, (n) => window.__log.length >= n, page.logged + want.length)
  else await page.waitForTimeout(250)
  if (page.linked) await inPage(page, () => window.__t.saved())
  const got = await inPage(page, (from) => window.__log.slice(from), page.logged)
  const writes = (await inPage(page, () => window.__writes)) - before
  page.logged += got.length
  if (page.linked) t.eq([got, writes], [want, want.length ? 1 : 0], name + (want.length ? ' (one transaction, one save)' : ' (no transaction, no save)'))
  else t.eq(got, want, name)
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const list = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const listMenu = (id) => list(id).locator(q('list-menu')).click()
  /** Point at the card and press its quick-edit button, as a mouse does. */
  async function cardMenu(id) {
    await card(id).hover()
    await card(id).locator(q('card-menu')).click()
  }
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  const center = async (locator) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('nothing to point at: ' + locator)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
  }
  /** Press at `from`, travel past the drag threshold, go to `to` in one move, release. */
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 5)
    await page.mouse.move(to.x, to.y)
    await page.waitForTimeout(60)
    await page.mouse.up()
  }
  return { T, list, card, listMenu, cardMenu, press, center, drag }
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: two boards and an archived one; a list with a limit, one that completes its cards, an empty one,
// a collapsed one, an archived one; a card with a checklist, an archived card ----
const EVIL = '<img src=x onerror="window.__pwned=1">'
const LONG = 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4)
const clip = (text) => (text.length > 40 ? text.slice(0, 39) + '…' : text) // as a toast names a list
function fixture(hostile) {
  let ms = Date.now() - 3600000
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8mn' }), now, rand })
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
  const stamp = new Date(ms).toISOString()
  const ids = store.tx('fixture', (tx) => {
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const alpha = tx.create('board', { name: 'Alpha' })
    const todo = tx.create('list', { board: alpha, name: 'Todo' })
    const doing = tx.create('list', { board: alpha, name: hostile ? EVIL : 'Doing', wip: 2 })
    const done = tx.create('list', { board: alpha, name: hostile ? LONG : 'Done', doneRule: true })
    const empty = tx.create('list', { board: alpha, name: 'Empty' })
    const folded = tx.create('list', { board: alpha, name: 'Folded', collapsed: true })
    const old = tx.create('list', { board: alpha, name: 'Old list', archived: true })
    const t1 = card(todo, hostile ? EVIL : 'item 10', { due: day(5), labels: [bug], desc: 'With a checklist' })
    const t2 = card(todo, 'Item 2')
    const t3 = card(todo, 'beta', { due: day(-1) })
    const t4 = card(todo, 'Alpha', { due: day(2), done: true, doneAt: stamp })
    const hidden = card(todo, 'Archived card', { archived: true, archivedAt: stamp })
    tx.create('check', { card: t1, text: 'first step' })
    tx.update(tx.create('check', { card: t1, text: 'second step' }), { done: true })
    const d1 = card(doing, 'Doing one')
    const d2 = card(doing, 'Doing two')
    const x1 = card(done, 'Shipped', { done: true, doneAt: stamp })
    const f1 = card(folded, 'Put away')
    card(old, 'In an archived list')
    const beta = tx.create('board', { name: hostile ? 'A "quoted" <b>board</b> & more' : 'Beta' })
    const inbox = tx.create('list', { board: beta, name: 'Inbox' })
    const b1 = card(inbox, 'Beta one')
    const b2 = card(inbox, 'Beta two')
    const later = tx.create('list', { board: beta, name: 'Later', doneRule: true })
    const gone = tx.create('board', { name: 'Old board', archived: true })
    tx.create('list', { board: gone, name: 'Nowhere' })
    return { alpha, beta, todo, doing, done, empty, folded, old, inbox, later, t1, t2, t3, t4, hidden, d1, d2, x1, f1, b1, b2 }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

const fix = fixture(false)
const evil = fixture(true)
const ids = fix.ids
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fix.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fix.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')
const wide = () => b.newContext({ viewport: { width: 1280, height: 800 } })
/**
 * The rows of a list menu ("!" marks a row that cannot be pressed). A list cannot go past either end of its board:
 * "Move list left" cannot be pressed in the first list, "Move list right" in the last.
 */
const listRows = (place) => ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all', 'list-menu-sort', 'list-menu-limit', 'list-menu-done-rule', 'list-menu-move-left' + (place === 'first' ? '!' : ''), 'list-menu-move-right' + (place === 'last' ? '!' : ''), 'list-menu-collapse']
/** The menu of "Todo", the first list of its board, which most scenarios open. */
const LIST_ROWS = listRows('first')
const CARD_ROWS = ['card-menu-move', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-done']

try {
  // =================================================================================================================
  // The list menu, with the mouse.
  // =================================================================================================================
  await scenario('list menu', async () => {
    b.server.put('/m8m-list.html', fix.text)
    const p = await open(await wide(), '/m8m-list.html', { linked: true })
    const d = drive(p)
    const start = await drawn(p, 'the fixture is drawn')
    t.eq([await B(p, 'count', 'list-menu'), start.length], [5, 5], 'every list has a "⋯" button in its header')

    await d.listMenu(ids.todo)
    await see(p, 'rows', [], LIST_ROWS, 'the list menu opens on a press of "⋯": add, rename, copy, move all, sort, limit, done rule, move left (which cannot be pressed in the first list), move right, collapse; the archive rows are not offered while no module archives')
    t.eq([await B(p, 'pop'), await B(p, 'row', 'list-menu-done-rule'), (await B(p, 'box', 'list-menu-pop')).inside], ['list-menu-pop', 'Mark cards complete when moved here', true], 'the menu lies inside the window and names the done rule in full')

    await step(p, '"Add a card" opens the composer of that list and changes nothing yet', () => d.T('list-menu-add').click(), [])
    t.eq([await B(p, 'focus'), await B(p, 'pop')], [['composer-input', ids.todo], null], 'the menu is closed and the keyboard is in the composer of that list')
    await p.keyboard.type('From the menu')
    await step(p, 'a card typed there is added', () => p.keyboard.press('Enter'), ['local:Add card'])
    await p.keyboard.press('Escape')
    const added = (await cardsIn(p, ids.todo))[4]

    await d.listMenu(ids.todo)
    await step(p, '"Rename list" puts the name into its field', () => d.T('list-menu-rename').click(), [])
    t.eq(await B(p, 'focus'), ['list-name-input', ids.todo], 'the keyboard is in the name field of that list')
    await p.keyboard.press('Escape')

    // ---- copy ----
    const before = await drawn(p, 'the board before the copy')
    const seq = Math.max(...(await inPage(p, () => window.planfile.store.list('card').map((c) => c.num))))
    await d.listMenu(ids.todo)
    await step(p, '"Copy list" copies the list with its cards', () => d.T('list-menu-copy').click(), ['local:Copy list'])
    const copied = await drawn(p, 'the copy is drawn')
    const copy = copied[1]
    t.eq([copied.length, copy[1], copied[0][2], copy[2].length], [6, 'Todo (copy)', before[0][2], 5], 'the copy stands right after the original, is named "Todo (copy)" and holds as many cards; the original is as it was')
    const twins = await inPage(p, (cards) => cards.map((id) => {
      const s = window.planfile.store
      return [s.get(id).title, s.get(id).num, s.children(id, 'check').map((c) => [c.text, c.done === true])]
    }), copy[2])
    t.eq(twins.map((x) => x[0]), ['item 10', 'Item 2', 'beta', 'Alpha', 'From the menu'], 'the copied cards carry the titles, in order; the archived card is not copied')
    t.eq([twins.map((x) => x[1]), twins[0][2]], [[seq + 1, seq + 2, seq + 3, seq + 4, seq + 5], [['first step', false], ['second step', true]]], 'they get fresh numbers, and the checklist comes along with its ticks')
    t.eq(await B(p, 'toasts'), ['Copied "Todo" [Undo]'], 'a toast says what was done and offers Undo')
    await step(p, 'Undo in the toast takes the whole copy back', () => d.T('toast-action').click(), ['undo:Copy list'])
    t.eq(await drawn(p, 'the board after the undo'), before, 'the board is as it was before the copy')

    // ---- move all cards ----
    await d.listMenu(ids.todo)
    await d.T('list-menu-move-all').click()
    await see(p, 'targets', [], [[ids.doing, 'Doing'], [ids.done, 'Done'], [ids.empty, 'Empty'], [ids.folded, 'Folded']], '"Move all cards to…" shows the other lists of this board in the same menu: not the list itself, not an archived list, not the lists of another board')
    t.eq([await B(p, 'text', 'list-menu-title'), await B(p, 'focus')], ['Move all cards to…', ['list-menu-target', ids.doing]], 'the second view has a title, and the keyboard is on its first list')
    await d.T('list-menu-back').click()
    t.eq([await B(p, 'rows'), await B(p, 'focus')], [LIST_ROWS, ['list-menu-move-all', null]], 'the back arrow returns to the menu, to the row it was opened from')
    await d.T('list-menu-move-all').click()
    await step(p, 'a press on a list moves every card of the list there', () => d.T('list-menu-target').nth(1).click(), ['local:Move 5 cards'])
    const moved = await drawn(p, 'the moved cards are drawn')
    t.eq([moved[0][2], moved[2][2]], [[], [ids.x1].concat(before[0][2])], 'they are appended to the target in their order')
    t.eq([await rec(p, ids.t1, ['done']), await rec(p, added, ['done']), await B(p, 'toasts'), await B(p, 'pop')], [[true], [true], ['Moved 5 cards to "Done" [Undo]'], null], 'the target completes its cards, so they are done; a toast offers Undo; the menu is closed')
    await step(p, 'Undo in the toast moves them all back', () => d.T('toast-action').click(), ['undo:Move 5 cards'])
    t.eq([await drawn(p, 'the board after the undo'), await rec(p, ids.t1, ['done', 'doneAt'])], [before, [false, null]], 'the cards are back in their list, in their order, and not done')

    // ---- sort ----
    const titles = async () => Promise.all((await cardsIn(p, ids.todo)).map(async (id) => (await B(p, 'card', id)).title))
    await d.listMenu(ids.todo)
    await d.T('list-menu-sort').click()
    await see(p, 'rows', [], ['list-menu-back', 'list-menu-sort-due', 'list-menu-sort-title', 'list-menu-sort-newest', 'list-menu-sort-oldest'], '"Sort by…" offers due date, title, newest and oldest')
    await step(p, 'sorting by title', () => d.T('list-menu-sort-title').click(), ['local:Sort list'])
    await drawn(p, 'the sorted list is drawn')
    t.eq([await titles(), await B(p, 'toasts')], [['Alpha', 'beta', 'From the menu', 'Item 2', 'item 10'], ['Sorted "Todo" by title [Undo]']], 'A to Z without regard to case, and 2 before 10; a toast offers Undo')
    await d.listMenu(ids.todo)
    await d.T('list-menu-sort').click()
    await step(p, 'sorting a list that is in that order already', () => d.T('list-menu-sort-title').click(), [])
    t.eq(await B(p, 'toasts'), ['That list is already in this order.'], 'it says so, with nothing to undo')
    await d.listMenu(ids.todo)
    await d.T('list-menu-sort').click()
    await step(p, 'sorting by due date', () => d.T('list-menu-sort-due').click(), ['local:Sort list'])
    await drawn(p, 'the sorted list is drawn')
    t.eq(await titles(), ['beta', 'Alpha', 'item 10', 'From the menu', 'Item 2'], 'soonest first, the cards without a date last and in the order they had')
    await d.listMenu(ids.todo)
    await d.T('list-menu-sort').click()
    await step(p, 'sorting newest first', () => d.T('list-menu-sort-newest').click(), ['local:Sort list'])
    await drawn(p, 'the sorted list is drawn')
    t.eq(await titles(), ['From the menu', 'Alpha', 'beta', 'Item 2', 'item 10'], 'the card made last comes first')
    await d.listMenu(ids.todo)
    await d.T('list-menu-sort').click()
    await step(p, 'sorting oldest first', () => d.T('list-menu-sort-oldest').click(), ['local:Sort list'])
    t.eq(await titles(), ['item 10', 'Item 2', 'beta', 'Alpha', 'From the menu'], 'the card made first comes first')

    // ---- card limit ----
    await d.listMenu(ids.todo)
    await d.T('list-menu-limit').click()
    await p.keyboard.type('x3')
    await see(p, 'text', ['list-count'], '5/3', 'a number typed into "Card limit" applies as it is typed: the header shows 5/3')
    t.eq([await rec(p, ids.todo, ['wip']), await d.T('list-menu-limit').inputValue(), await B(p, 'pop'), await B(p, 'focus')], [[3], '3', 'list-menu-pop', ['list-menu-limit', null]], 'the list has the limit, a letter is not taken, and the menu stays open with the keyboard in the field')
    await p.keyboard.press('Backspace')
    await see(p, 'text', ['list-count'], '5', 'the field emptied: the limit is off')
    await p.keyboard.type('12')
    await see(p, 'text', ['list-count'], '5/12', 'and 12 typed')
    await p.keyboard.press('Enter')
    await inPage(p, () => window.__t.saved())
    t.eq([await B(p, 'pop'), await B(p, 'focus'), await rec(p, ids.todo, ['wip'])], [null, ['list-menu', ids.todo], [12]], 'Enter closes the menu and returns to the "⋯" button; the limit is 12')
    await step(p, 'all that typing is ONE step to undo', () => d.T('undo').click(), ['undo:Set card limit'])
    t.eq(await rec(p, ids.todo, ['wip']), [null], 'one undo takes the limit off again')
    await d.listMenu(ids.todo)
    await d.T('list-menu-limit').click()
    await step(p, '0 in the field of a list without a limit', () => p.keyboard.type('0'), [])
    await p.keyboard.press('Escape')

    // ---- done rule, collapse ----
    await d.listMenu(ids.todo)
    await step(p, '"Mark cards complete when moved here" switches the rule on', () => d.T('list-menu-done-rule').click(), ['local:Complete cards moved here'])
    t.eq([await B(p, 'rows'), await rec(p, ids.todo, ['doneRule']), await B(p, 'focus')], [LIST_ROWS.map((r) => (r === 'list-menu-done-rule' ? r + '+' : r)), [true], ['list-menu-done-rule', null]], 'the row is ticked, the menu stays open, the keyboard stays on the row')
    await step(p, 'a second press switches it off', () => d.T('list-menu-done-rule').click(), ['local:Stop completing cards moved here'])
    t.eq([await B(p, 'rows'), await rec(p, ids.todo, ['doneRule'])], [LIST_ROWS, [false]], 'the tick is gone')
    t.eq(await B(p, 'row', 'list-menu-collapse'), 'Collapse list', 'an open list offers "Collapse list"')
    await step(p, '"Collapse list" folds the list', () => d.T('list-menu-collapse').click(), ['local:Collapse list'])
    const strip = async (id) => [await d.list(id).evaluate((el) => [el.hasAttribute('data-collapsed'), Math.round(el.getBoundingClientRect().width)]), await d.list(id).locator(q('card-tile')).first().isVisible()]
    await until(p, (id) => document.querySelector('[data-test="list-column"][data-id="' + id + '"]').hasAttribute('data-collapsed'), ids.todo)
    t.eq([await rec(p, ids.todo, ['collapsed']), await strip(ids.todo), await strip(ids.folded), await B(p, 'focus')], [[true], [[true, 44], false], [[true, 44], false], ['list-menu', ids.todo]], 'it is a narrow strip without its cards, as the list that was collapsed in the file is; the keyboard is back on "⋯"')
    await d.listMenu(ids.todo)
    t.eq(await B(p, 'row', 'list-menu-collapse'), 'Expand list', 'a collapsed list offers "Expand list"')
    await step(p, '"Add a card" in a collapsed list unfolds it first', () => d.T('list-menu-add').click(), ['local:Expand list'])
    t.eq([await B(p, 'focus'), (await strip(ids.todo))[0][0]], [['composer-input', ids.todo], false], 'and the keyboard is in its composer')
    await p.keyboard.press('Escape')
    await step(p, 'a press on a collapsed list unfolds it', () => d.list(ids.folded).locator(q('list-name')).click(), ['local:Expand list'])
    await until(p, (id) => !document.querySelector('[data-test="list-column"][data-id="' + id + '"]').hasAttribute('data-collapsed'), ids.folded)
    t.eq([await strip(ids.folded), await B(p, 'count', 'list-name-input')], [[[false, 272], true], 0], 'its cards are back, and the press did not start renaming it')

    // ---- move list left, move list right: lists are put in another order without a drag ----
    const inOrder = start.map((l) => l[0])
    const oneCard = (rows) => rows.map((r) => (r === 'list-menu-sort' ? r + '!' : r)) // "Folded" holds one card: nothing to sort
    await d.listMenu(ids.folded)
    await see(p, 'rows', [], oneCard(listRows('last')), 'in the last list of the board "Move list right" cannot be pressed, as "Move list left" cannot in the first')
    t.eq([await B(p, 'row', 'list-menu-move-left'), await B(p, 'row', 'list-menu-move-right')], ['Move list left', 'Move list right'], 'the two rows say what they do')
    await step(p, '"Move list left" puts the list one place to the left', () => d.T('list-menu-move-left').click(), ['local:Move list'])
    t.eq([(await drawn(p, 'the canvas follows the move')).map((l) => l[0]), await B(p, 'pop'), await B(p, 'focus')], [[ids.todo, ids.doing, ids.done, ids.folded, ids.empty], null, ['list-menu', ids.folded]], 'the list stands in front of the one that was on its left; the menu is closed and the keyboard is on the "⋯" of the list that moved, for the next step')
    await p.keyboard.press('Enter')
    await see(p, 'rows', [], oneCard(listRows('middle')), 'Enter there opens its menu again: in the middle of the board the list can go either way')
    await step(p, '"Move list right" puts it back', () => d.T('list-menu-move-right').click(), ['local:Move list'])
    t.eq([(await drawn(p, 'the canvas follows again')).map((l) => l[0]), await B(p, 'focus')], [inOrder, ['list-menu', ids.folded]], 'the lists are in the order they were in, the keyboard on the same "⋯"')
    await step(p, 'Ctrl+Z takes one move back', () => p.keyboard.press('Control+z'), ['undo:Move list'])
    t.eq((await drawn(p, 'the canvas follows the undo')).map((l) => l[0]), [ids.todo, ids.doing, ids.done, ids.folded, ids.empty], 'one Undo is one place')
    await step(p, 'and Ctrl+Z again the other', () => p.keyboard.press('Control+z'), ['undo:Move list'])
    t.eq((await drawn(p, 'the canvas follows the second undo')).map((l) => l[0]), inOrder, 'the lists are where they began')

    // ---- the archive rows: the hooks of another module, stood in for by the test ----
    for (const name of ['archiveCards', 'archiveList']) await B(p, 'hook', name, true)
    const cards = await cardsIn(p, ids.todo)
    await B(p, 'quiet')
    await d.listMenu(ids.todo)
    await see(p, 'rows', [], LIST_ROWS.concat(['list-menu-archive-cards', 'list-menu-archive-done', 'list-menu-archive-list']), 'with a module that archives, the menu offers three archive rows')
    await step(p, '"Archive completed cards in this list" hands the done cards to archiveCards and writes nothing itself', () => d.T('list-menu-archive-done').click(), [])
    t.eq([await B(p, 'calls'), await B(p, 'pop'), await B(p, 'toasts')], [[['archiveCards', [ids.t4]]], null, []], 'archiveCards([the one done card]); the menu is closed; no toast of this module (the archive says its own)')
    await d.listMenu(ids.todo)
    await d.T('list-menu-archive-cards').click()
    t.eq(await B(p, 'calls'), [['archiveCards', cards]], '"Archive all cards in this list": archiveCards(every card of the list that is not archived, in order)')
    await d.listMenu(ids.todo)
    await d.T('list-menu-archive-list').click()
    t.eq(await B(p, 'calls'), [['archiveList', ids.todo]], '"Archive this list": archiveList(the list)')
    await d.listMenu(ids.empty)
    await see(p, 'rows', [], ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all!', 'list-menu-sort!', 'list-menu-limit', 'list-menu-done-rule', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse', 'list-menu-archive-cards!', 'list-menu-archive-done!', 'list-menu-archive-list'], 'in an empty list the rows that need cards are shown but cannot be pressed (the list stands in the middle of the board: it can be moved either way)')
    await p.keyboard.press('Escape')
    for (const name of ['archiveCards', 'archiveList']) await B(p, 'hook', name, false)
    await d.listMenu(ids.todo)
    await see(p, 'rows', [], LIST_ROWS, 'without the hooks the archive rows are gone again')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['list-menu', ids.todo]], 'Escape closes the menu and returns to the "⋯" button')
  })

  // =================================================================================================================
  // The list menu, by keyboard alone.
  // =================================================================================================================
  await scenario('list menu by keyboard', async () => {
    b.server.put('/m8m-keys.html', fix.text)
    const p = await open(await wide(), '/m8m-keys.html')
    const d = drive(p)
    await drawn(p, 'keyboard: the fixture is drawn')
    await d.list(ids.todo).locator(q('list-menu')).focus()
    await p.keyboard.press('Enter')
    await see(p, 'focus', [], ['list-menu-add', null], 'Enter on "⋯" opens the menu with the keyboard on its first row')
    await d.press('End')
    t.eq(await B(p, 'focus'), ['list-menu-collapse', null], 'End goes to the last row')
    await d.press('Home', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
    t.eq(await B(p, 'focus'), ['list-menu-sort', null], 'Home and four times down: "Sort by…"')
    await d.press('Enter')
    await see(p, 'focus', [], ['list-menu-sort-due', null], 'Enter opens the second view with the keyboard on its first choice')
    await step(p, 'down and Enter sort the list by title', () => d.press('ArrowDown', 'Enter'), ['local:Sort list'])
    await drawn(p, 'the sorted list is drawn')
    t.eq([await cardsIn(p, ids.todo), await B(p, 'pop'), await B(p, 'focus')], [[ids.t4, ids.t3, ids.t2, ids.t1], null, ['list-menu', ids.todo]], 'sorted; the menu is closed and the keyboard is back on "⋯"')

    await d.press('Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter')
    await see(p, 'focus', [], ['list-menu-target', ids.doing], 'Enter, three times down, Enter: the lists to move all cards to')
    await d.press('ArrowUp')
    t.eq(await B(p, 'focus'), ['list-menu-back', null], 'up from the first list is the back arrow')
    await d.press('Enter')
    t.eq(await B(p, 'focus'), ['list-menu-move-all', null], 'Enter on it returns to the row the view was opened from')
    await d.press('Enter', 'ArrowDown')
    await step(p, 'Enter on the second list moves the cards there', () => d.press('Enter'), ['local:Move 4 cards'])
    await drawn(p, 'the moved cards are drawn')
    t.eq([await cardsIn(p, ids.todo), await cardsIn(p, ids.done), await B(p, 'focus')], [[], [ids.x1, ids.t4, ids.t3, ids.t2, ids.t1], ['list-menu', ids.todo]], 'moved, in order; the keyboard is back on "⋯"')
    await step(p, 'Ctrl+Z is not bound by this module, the undo button is pressed', () => d.T('undo').click(), ['undo:Move 4 cards'])

    await d.list(ids.todo).locator(q('list-menu')).focus()
    await d.press('Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
    t.eq(await B(p, 'focus'), ['list-menu-limit', null], 'five times down: the card limit field')
    await p.keyboard.type('4')
    await see(p, 'text', ['list-count'], '4/4', 'typing sets the limit')
    await d.press('ArrowDown')
    t.eq(await B(p, 'focus'), ['list-menu-done-rule', null], 'down leaves the field for the next row')
    await step(p, 'Space ticks the done rule', () => d.press('Space'), ['local:Complete cards moved here'])
    await see(p, 'row', ['list-menu-done-rule'], 'Mark cards complete when moved here', 'the menu is still open')
    await until(p, () => window.__b.rows()[6] === 'list-menu-done-rule+')
    t.eq((await B(p, 'rows'))[6], 'list-menu-done-rule+', 'and the row is ticked')
    await d.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['list-menu', ids.todo]], 'Escape closes the menu and returns to "⋯"')
    await d.press('Enter', 'End')
    await step(p, 'End and Enter collapse the list', () => d.press('Enter'), ['local:Collapse list'])
    await d.list(ids.todo).locator(q('list-name')).focus()
    await step(p, 'Enter on the name of a collapsed list unfolds it', () => d.press('Enter'), ['local:Expand list'])
    t.eq(await B(p, 'count', 'list-name-input'), 0, 'and does not rename it')
  })

  // =================================================================================================================
  // A collapsed list on the canvas: it is still a list to drop a card on and to drag by its header.
  // =================================================================================================================
  await scenario('collapsed lists and dragging', async () => {
    b.server.put('/m8m-fold.html', fix.text)
    const p = await open(await wide(), '/m8m-fold.html')
    const d = drive(p)
    await drawn(p, 'collapsed: the fixture is drawn')
    const state = async () => [await d.list(ids.folded).evaluate((el) => el.hasAttribute('data-collapsed')), (await rec(p, ids.folded, ['collapsed']))[0], await B(p, 'count', 'list-name-input')]
    const strip = await d.center(d.list(ids.folded))
    t.eq([await state(), strip.box.width], [[true, true, 0], 44], 'a list that is collapsed in the file is drawn as a strip of 44 px')
    await step(p, 'a card dragged onto the strip moves into that list', async () => d.drag(await d.center(d.card(ids.t1)), strip), ['local:Move card'])
    await drawn(p, 'the board after the drop is drawn')
    t.eq([await cardsIn(p, ids.folded), await state()], [[ids.f1, ids.t1], [true, true, 0]], 'to its end; the list stays collapsed')
    const doing = await d.center(d.list(ids.doing))
    await step(p, 'the strip dragged by its header moves the list', async () => d.drag(await d.center(d.list(ids.folded).locator(q('list-count'))), { x: doing.box.x + 20, y: doing.y }), ['local:Move list'])
    const moved = await drawn(p, 'the board after the move is drawn')
    t.eq([moved.map((l) => l[1]), await state()], [['Todo', 'Folded', 'Doing', 'Done', 'Empty'], [true, true, 0]], 'in front of the list it was dropped on; the release was not taken for a press that unfolds it')
    const empty = await d.center(d.list(ids.empty))
    await step(p, 'dragged by its name, it moves as well', async () => d.drag(await d.center(d.list(ids.folded).locator(q('list-name'))), { x: empty.box.x + empty.box.width - 10, y: empty.y }), ['local:Move list'])
    const back = await drawn(p, 'the board after the second move is drawn')
    t.eq([back.map((l) => l[1]), await state()], [['Todo', 'Doing', 'Done', 'Empty', 'Folded'], [true, true, 0]], 'to the end of the row; still collapsed, and no name is being typed')
    await step(p, 'a press on its name that does not travel unfolds it', () => d.list(ids.folded).locator(q('list-name')).click(), ['local:Expand list'])
    t.eq(await B(p, 'count', 'list-name-input'), 0, 'and does not rename it')
  })

  // =================================================================================================================
  // The card menu.
  // =================================================================================================================
  await scenario('card menu', async () => {
    b.server.put('/m8m-card.html', fix.text)
    const p = await open(await wide(), '/m8m-card.html', { linked: true })
    const d = drive(p)
    await drawn(p, 'card menu: the fixture is drawn')
    const todo = () => cardsIn(p, ids.todo)

    await d.cardMenu(ids.t1)
    await see(p, 'rows', [], ['card-menu-move', 'card-menu-top!', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-done'], 'the quick-edit button of a card opens its menu: Move…, to top (not for the first card), to bottom, Duplicate, Mark done; nothing that needs a module which is not there')
    t.eq([await B(p, 'pop'), (await B(p, 'box', 'card-menu-pop')).inside, await B(p, 'focus')], ['card-menu-pop', true, ['card-menu-move', null]], 'the menu lies inside the window with the keyboard on its first row')
    await step(p, '"Move to bottom"', () => d.T('card-menu-bottom').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await todo(), await B(p, 'pop')], [[ids.t2, ids.t3, ids.t4, ids.t1], null], 'the card is last in its list and the menu is closed')
    await d.cardMenu(ids.t1)
    await see(p, 'rows', [], ['card-menu-move', 'card-menu-top', 'card-menu-bottom!', 'card-menu-duplicate', 'card-menu-done'], 'for the last card "Move to bottom" cannot be pressed')
    await step(p, '"Move to top"', () => d.T('card-menu-top').click(), ['local:Move card'])
    t.eq(await todo(), [ids.t1, ids.t2, ids.t3, ids.t4], 'the card is first again')

    const seq = Math.max(...(await inPage(p, () => window.planfile.store.list('card').map((c) => c.num))))
    await d.cardMenu(ids.t1)
    await step(p, '"Duplicate"', () => d.T('card-menu-duplicate').click(), ['local:Duplicate card'])
    const after = await drawn(p, 'the duplicate is drawn')
    const twin = after[0][2][1]
    t.eq([after[0][2].length, after[0][2][0], await B(p, 'card', twin)], [5, ids.t1, { title: 'item 10', num: '#' + (seq + 1), done: 'false', checks: '1/2' }], 'the copy stands right below the card, with its title, a fresh number and its checklist')
    t.eq(await rec(p, twin, ['due', 'desc', 'labels']), await rec(p, ids.t1, ['due', 'desc', 'labels']), 'and with its due date, description and labels')
    await step(p, 'one undo takes the duplicate away', () => d.T('undo').click(), ['undo:Duplicate card'])

    await d.cardMenu(ids.t2)
    t.eq(await B(p, 'row', 'card-menu-done'), 'Mark as done', 'a card that is not done offers "Mark as done"')
    await step(p, '"Mark as done"', () => d.T('card-menu-done').click(), ['local:Mark card done'])
    await see(p, 'card', [ids.t2], { title: 'Item 2', num: '#2', done: 'true', checks: null }, 'the card is done')
    await d.cardMenu(ids.t2)
    t.eq(await B(p, 'row', 'card-menu-done'), 'Mark as not done', 'a done card offers "Mark as not done"')
    await step(p, '"Mark as not done"', () => d.T('card-menu-done').click(), ['local:Mark card not done'])
    t.eq(await rec(p, ids.t2, ['done', 'doneAt']), [false, null], 'the card is not done')

    // ---- the rows that belong to other modules: stood in for by the test ----
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, true)
    const full = ['card-menu-open', 'card-menu-labels', 'card-menu-due', 'card-menu-move', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-done', 'card-menu-archive']
    const tile = '<card-tile ' + ids.t2 + '>'
    const edit = '<card-menu ' + ids.t2 + '>'
    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], full, 'with the other modules there, the menu offers Open card, Labels…, Due date… and Archive as well')
    await step(p, '"Open card" writes nothing', () => d.T('card-menu-open').click(), [])
    t.eq([await B(p, 'calls'), await B(p, 'pop'), await B(p, 'focus')], [[['openCard', ids.t2, tile]], null, ['card-tile', ids.t2]], 'openCard(the card, its tile): the tile outlives a redraw, so the dialog can return the keyboard to it')
    await d.cardMenu(ids.t2)
    await d.T('card-menu-labels').click()
    t.eq([await B(p, 'calls'), await B(p, 'pop')], [[['labelPicker', ids.t2, edit]], null], '"Labels…": labelPicker(the card, the quick-edit button), with this menu closed first so that the picker can open on the same button')
    await d.cardMenu(ids.t2)
    await d.T('card-menu-due').click()
    t.eq(await B(p, 'calls'), [['duePicker', ids.t2, edit]], '"Due date…": duePicker(the card, the quick-edit button)')
    await B(p, 'quiet')
    await d.cardMenu(ids.t2)
    await step(p, '"Archive" hands the card to archiveCards and writes nothing itself', () => d.T('card-menu-archive').click(), [])
    t.eq([await B(p, 'calls'), await B(p, 'toasts')], [[['archiveCards', [ids.t2]]], []], 'archiveCards([the card]); no toast of this module')
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, false)
    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], CARD_ROWS, 'without the hooks those rows are gone again')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['card-menu', ids.t2]], 'Escape closes the menu and returns to the quick-edit button')

    // ---- by keyboard alone ----
    await d.card(ids.t3).focus()
    for (let i = 0; i < 4 && (await B(p, 'focus'))[0] !== 'card-menu'; i++) await p.keyboard.press('Tab')
    t.eq(await B(p, 'focus'), ['card-menu', ids.t3], 'keyboard: Tab from the card reaches its quick-edit button')
    await d.press('Enter')
    await see(p, 'focus', [], ['card-menu-move', null], 'Enter opens the menu with the keyboard on its first row')
    await d.press('End')
    await step(p, 'End and Enter mark the card done', () => d.press('Enter'), ['local:Mark card done'])
    await until(p, () => window.__b.focus() !== null)
    t.eq([(await B(p, 'focus'))[1], await B(p, 'pop')], [ids.t3, null], 'the menu is closed and the keyboard is still at that card')
    await d.card(ids.t3).focus()
    for (let i = 0; i < 4 && (await B(p, 'focus'))[0] !== 'card-menu'; i++) await p.keyboard.press('Tab')
    await d.press('Enter', 'Enter')
    await see(p, 'focus', [], ['move-to-list', null], 'Enter on "Move…" opens the move picker with the keyboard on the list')
    await d.press('ArrowDown')
    await see(p, 'select', ['move-to-list'], [ids.doing, ['Todo', 'Doing', 'Done', 'Empty', 'Folded']], 'down in the list field picks the next list (the arrows belong to the field here, not to the menu)')
    await d.press('Tab')
    t.eq([await B(p, 'focus'), await B(p, 'select', 'move-to-position')], [['move-to-position', null], ['2', ['1 (top)', '2', '3 (bottom)']]], 'Tab goes on to the position, which is the bottom of that list')
    await d.press('ArrowUp', 'Tab')
    t.eq(await B(p, 'focus'), ['move-go', null], 'Tab goes on to "Move"')
    await step(p, 'Enter moves the card', () => d.press('Enter'), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.doing), await B(p, 'toasts'), await B(p, 'pop')], [[ids.d1, ids.t3, ids.d2], ['Card moved to "Doing" [Undo]'], null], 'to the second place of the other list; a toast says where it went')
  })

  // =================================================================================================================
  // The move picker.
  // =================================================================================================================
  await scenario('move picker', async () => {
    b.server.put('/m8m-move.html', fix.text)
    const p = await open(await wide(), '/m8m-move.html', { linked: true })
    const d = drive(p)
    const start = await drawn(p, 'move picker: the fixture is drawn')
    const pick = async (id) => {
      await d.cardMenu(id)
      await d.T('card-menu-move').click()
      await until(p, () => window.__b.pop() === 'move-pop')
    }

    await pick(ids.t2)
    t.eq([await B(p, 'rows'), (await B(p, 'box', 'move-pop')).inside], [['move-to-board', 'move-to-list', 'move-to-position', 'move-go'], true], '"Move…" replaces the card menu by the move picker: board, list, position and a Move button')
    t.eq([await B(p, 'select', 'move-to-board'), await B(p, 'select', 'move-to-list'), await B(p, 'select', 'move-to-position')], [[ids.alpha, ['Alpha', 'Beta']], [ids.todo, ['Todo', 'Doing', 'Done', 'Empty', 'Folded']], ['1', ['1 (top)', '2 (current)', '3', '4 (bottom)']]], 'it is set to where the card is; archived boards and lists are not offered; the positions are 1 to n with top, bottom and the current one named')
    await step(p, '"Move" with nothing chosen moves nothing', () => d.T('move-go').click(), [])
    t.eq([await B(p, 'pop'), await B(p, 'toasts'), await drawn(p, 'nothing moved')], [null, [], start], 'the picker closes without a word, and the board is as it was')

    await pick(ids.t2)
    await d.T('move-to-position').selectOption({ index: 3 })
    await step(p, 'another position in the same list', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.todo), await B(p, 'toasts'), await B(p, 'pop')], [[ids.t1, ids.t3, ids.t4, ids.t2], ['Card moved to "Todo" [Undo]'], null], 'the card is at the bottom; a toast says where it went and offers Undo')

    await pick(ids.t2)
    await d.T('move-to-list').selectOption(ids.done)
    t.eq(await B(p, 'select', 'move-to-position'), ['1', ['1 (top)', '2 (bottom)']], 'another list chosen: the positions are those of that list, set to its bottom')
    await d.T('move-to-position').selectOption({ index: 0 })
    await step(p, 'to the top of a list that completes its cards', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.done), await rec(p, ids.t2, ['done']), await B(p, 'toasts')], [[ids.t2, ids.x1], [true], ['Card moved to "Done" [Undo]']], 'the card is first there and done, in the same transaction')

    await pick(ids.t3)
    await d.T('move-to-board').selectOption(ids.beta)
    t.eq([await B(p, 'select', 'move-to-list'), await B(p, 'select', 'move-to-position')], [[ids.inbox, ['Inbox', 'Later']], ['2', ['1 (top)', '2', '3 (bottom)']]], 'another board chosen: its lists, the first one set, at the bottom')
    await d.T('move-to-list').selectOption(ids.later)
    t.eq(await B(p, 'select', 'move-to-position'), ['0', ['1 (top)']], 'an empty list has one position')
    await step(p, 'to a list of another board', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the board without the card is drawn')
    t.eq([await cardsIn(p, ids.later, 1), await cardsIn(p, ids.todo), (await rec(p, ids.t3, ['done']))[0], await B(p, 'toasts')], [[ids.t3], [ids.t1, ids.t4], true, ['Card moved to "Later" on "Beta" [Undo]']], 'the card is on the other board and gone from this one, done by the rule of its new list; the toast names the list and the board')
    await step(p, 'Undo in the toast brings it back', () => d.T('toast-action').click(), ['undo:Move card'])
    await drawn(p, 'the card is drawn again')
    t.eq([await cardsIn(p, ids.todo), await rec(p, ids.t3, ['done', 'doneAt'])], [[ids.t1, ids.t3, ids.t4], [false, null]], 'to its place in its list, not done')

    // Undo in a toast means the action the toast names. Once something else has changed, it no longer does.
    await pick(ids.t1)
    await d.T('move-to-position').selectOption({ index: 2 })
    await step(p, 'a card moved to the bottom', () => d.T('move-go').click(), ['local:Move card'])
    await step(p, 'and then another card ticked', () => d.card(ids.t4).locator(q('card-done')).click(), ['local:Mark card not done'])
    await step(p, 'Undo in the toast of the move, after that other change, undoes nothing', () => d.T('toast-action').click(), [])
    t.eq([await rec(p, ids.t4, ['done']), await B(p, 'toasts')], [[false], ['The board has changed since then. Undo goes back one step at a time.']], 'the tick is not undone in the name of the move; the toast says why')

    // Another module opens the picker through the hook, on an anchor of its own (here: the tile of the card).
    await B(p, 'via', 'movePicker', ids.t4)
    await see(p, 'select', ['move-to-position'], ['1', ['1 (top)', '2 (current)', '3 (bottom)']], 'hooks.movePicker(card, anchor) opens the picker for that card on that anchor')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['card-tile', ids.t4]], 'Escape closes it and returns to the anchor')
    await B(p, 'via', 'cardMenu', ids.t4)
    await see(p, 'rows', [], CARD_ROWS, 'hooks.cardMenu(card, anchor) opens the card menu on any anchor: what a right-click or a shortcut will call')
    await p.keyboard.press('Escape')
  })

  // =================================================================================================================
  // The store changes underneath an open menu: another writer, here a transaction made from the page.
  // =================================================================================================================
  await scenario('outside changes', async () => {
    b.server.put('/m8m-out.html', fix.text)
    const p = await open(await wide(), '/m8m-out.html')
    const d = drive(p)
    await drawn(p, 'outside: the fixture is drawn')

    await d.listMenu(ids.empty)
    await see(p, 'rows', [], ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all!', 'list-menu-sort!', 'list-menu-limit', 'list-menu-done-rule', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse'], 'the menu of the empty list is open: the rows that need cards cannot be pressed, the list can be moved either way')
    await d.press('ArrowDown', 'ArrowDown')
    await outside(p, (tx, list) => {
      tx.create('card', { list, title: 'One' })
      tx.create('card', { list, title: 'Two' })
      tx.update(list, { wip: 7, doneRule: true })
    }, ids.empty)
    await see(p, 'rows', [], ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all', 'list-menu-sort', 'list-menu-limit', 'list-menu-done-rule+', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse'], 'cards, a limit and the done rule arrive from outside: the open menu shows them (rows can be pressed, the rule is ticked; the two rows that move the list are as they were)')
    t.eq([await d.T('list-menu-limit').inputValue(), await B(p, 'focus')], ['7', ['list-menu-copy', null]], 'the limit field holds the new limit, and the keyboard is on the row it was on')
    await d.T('list-menu-move-all').click()
    const fresh = await outside(p, (tx, a) => {
      tx.remove(a.doing)
      return tx.create('list', { board: a.alpha, name: 'Arrived' })
    }, ids)
    await see(p, 'targets', [], [[ids.todo, 'Todo'], [ids.done, 'Done'], [ids.folded, 'Folded'], [fresh, 'Arrived']], 'in the second view a list deleted outside leaves the choices and a list made outside joins them')
    await outside(p, (tx, list) => tx.remove(list), ids.empty)
    await see(p, 'pop', [], null, 'the list itself is deleted outside: its menu closes')
    await drawn(p, 'the board without the list is drawn')

    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], CARD_ROWS, 'the menu of a card is open')
    await d.press('End')
    await outside(p, (tx, card) => tx.update(card, { title: 'Renamed outside', done: true }), ids.t2)
    await see(p, 'row', ['card-menu-done'], 'Mark as not done', 'the card is renamed and ticked outside (its tile is drawn again): the menu stays, and its row now reads "Mark as not done"')
    t.eq([await B(p, 'pop'), await B(p, 'focus'), (await B(p, 'card', ids.t2)).title], ['card-menu-pop', ['card-menu-done', null], 'Renamed outside'], 'the keyboard is on the row it was on')
    await outside(p, (tx, a) => tx.move(a.t2, { parent: a.done }), ids)
    await see(p, 'rows', [], ['card-menu-move', 'card-menu-top', 'card-menu-bottom!', 'card-menu-duplicate', 'card-menu-done'], 'the card is moved to the bottom of another list outside: the menu follows it there')
    await step(p, 'a row pressed after all that acts on the card as it now is', () => d.T('card-menu-top').click(), ['local:Move card'])
    t.eq(await cardsIn(p, ids.done), [ids.t2, ids.x1], 'it went to the top of the list it is in now')
    await d.cardMenu(ids.t2)
    await outside(p, (tx, card) => tx.remove(card), ids.t2)
    await see(p, 'pop', [], null, 'the card is deleted outside: its menu closes')
    await d.cardMenu(ids.t3)
    await outside(p, (tx, card) => tx.update(card, { archived: true }), ids.t3)
    await see(p, 'pop', [], null, 'a card archived outside: its menu closes too')

    await d.cardMenu(ids.t4)
    await d.T('card-menu-move').click()
    await d.T('move-to-list').selectOption(ids.done)
    await d.T('move-to-position').selectOption({ index: 0 })
    const added = await outside(p, (tx, a) => {
      tx.update(a.beta, { name: 'Renamed board' })
      return tx.create('list', { board: a.alpha, name: 'Late list' })
    }, ids)
    await see(p, 'select', ['move-to-list'], [ids.done, ['Todo', 'Done', 'Folded', 'Arrived', 'Late list']], 'move picker: a list made outside joins the choices, and what was chosen stays chosen')
    t.eq([await B(p, 'select', 'move-to-board'), await B(p, 'select', 'move-to-position')], [[ids.alpha, ['Alpha', 'Renamed board']], ['0', ['1 (top)', '2 (bottom)']]], 'a board renamed outside is shown by its new name; the chosen position stays')
    await outside(p, (tx, list) => tx.remove(list), ids.done)
    await see(p, 'select', ['move-to-list'], [ids.todo, ['Todo', 'Folded', 'Arrived', 'Late list']], 'the chosen list is deleted outside: the picker falls back to the list the card is in')
    await d.T('move-to-list').selectOption(added)
    await outside(p, (tx, card) => tx.remove(card), ids.t4)
    await see(p, 'pop', [], null, 'the card is deleted outside: the picker closes')
    await drawn(p, 'the board is drawn as the store has it')
  })

  // =================================================================================================================
  // A read-only workspace: the menus offer only what does not write.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8m-newer.html', newerText)
    const p = await open(await wide(), '/m8m-newer.html')
    const d = drive(p)
    await drawn(p, 'read-only: the workspace is shown')
    t.eq([await inPage(p, () => window.planfile.store.readonly), await B(p, 'count', 'card-menu')], [true, 8], 'the workspace is read-only, and the cards keep their quick-edit button, because a card can still be opened')
    await d.listMenu(ids.todo)
    await p.waitForTimeout(200)
    t.eq([await B(p, 'pop'), await B(p, 'toasts')], [null, ['This workspace is read-only here, so there is nothing to change.']], 'every row of the list menu writes: it does not open, and a toast says why')
    await B(p, 'via', 'cardMenu', ids.t1)
    await B(p, 'via', 'movePicker', ids.t1)
    await p.waitForTimeout(200)
    t.eq(await B(p, 'pop'), null, 'called through their hooks, the card menu (with no module to open a card) and the move picker do not open either')
    await B(p, 'hook', 'openCard', true)
    for (const name of ['labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, true)
    await B(p, 'via', 'cardMenu', ids.t1)
    await see(p, 'rows', [], ['card-menu-open'], 'with a module that opens cards, the card menu offers "Open card" and nothing else')
    await d.T('card-menu-open').click()
    t.eq(await B(p, 'calls'), [['openCard', ids.t1, '<card-tile ' + ids.t1 + '>']], 'and it opens the card')
    t.eq([await d.list(ids.folded).evaluate((el) => el.hasAttribute('data-collapsed')), await d.card(ids.f1).isVisible()], [false, true], 'a collapsed list is shown open here: unfolding it would be a change, and its cards must not stay out of sight')
    t.eq(await inPage(p, () => window.__log.slice()), [], 'nothing was changed by any of this')
  })

  // =================================================================================================================
  // Hostile text is text.
  // =================================================================================================================
  await scenario('hostile text', async () => {
    b.server.put('/m8m-evil.html', evil.text)
    const p = await open(await wide(), '/m8m-evil.html')
    const d = drive(p)
    const e = evil.ids
    await drawn(p, 'hostile: the fixture is drawn')
    await d.listMenu(e.todo)
    await d.T('list-menu-move-all').click()
    await see(p, 'targets', [], [[e.doing, EVIL], [e.done, LONG], [e.empty, 'Empty'], [e.folded, 'Folded']], 'list names with markup and a 180-letter word are shown as the text they are')
    const fit = await inPage(p, () => {
      const box = document.querySelector('[data-test="list-menu-pop"]').getBoundingClientRect()
      return [box.width <= 320, Array.from(document.querySelectorAll('[data-test="list-menu-target"]')).every((el) => el.getBoundingClientRect().right <= box.right), document.querySelector('[data-test="list-menu-pop"]').scrollWidth <= Math.ceil(box.width)]
    })
    t.eq(fit, [true, true, true], 'the long word is cut short inside the menu: the menu keeps its width and does not scroll sideways')
    await step(p, 'moving the cards to the list with markup in its name', () => d.T('list-menu-target').first().click(), ['local:Move 4 cards'])
    t.eq(await B(p, 'toasts'), ['Moved 4 cards to "' + clip(EVIL) + '" [Undo]'], 'the toast shows the name as text')
    await d.cardMenu(e.t1)
    await d.T('card-menu-move').click()
    await d.T('move-to-board').selectOption(e.beta)
    await d.T('move-to-board').selectOption(e.alpha)
    t.eq([(await B(p, 'select', 'move-to-board'))[1], (await B(p, 'select', 'move-to-list'))[1]], [['Alpha', 'A "quoted" <b>board</b> & more'], ['Todo', EVIL, LONG, 'Empty', 'Folded']], 'the move picker shows board and list names as text')
    t.eq((await B(p, 'box', 'move-pop')).inside, true, 'and stays inside the window with the long name in it')
    await d.T('move-to-list').selectOption(e.done)
    await step(p, 'moving a card with markup in its title', () => d.T('move-go').click(), ['local:Move card'])
    t.eq(await B(p, 'toasts'), ['Card moved to "' + clip(LONG) + '" [Undo]'], 'the toast cuts the long list name short')
    t.eq(await inPage(p, () => [window.__pwned, document.querySelectorAll('.pf-layers img, .pf-layers b, .pf-canvas img').length]), [undefined, 0], 'no markup was made of any of it and nothing ran')
  })

  // =================================================================================================================
  // A phone.
  // =================================================================================================================
  await scenario('a phone', async () => {
    b.server.put('/m8m-phone.html', fix.text)
    const p = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8m-phone.html')
    const d = drive(p)
    await drawn(p, '360 x 740: the fixture is drawn')
    await d.list(ids.todo).locator(q('list-menu')).tap()
    await see(p, 'rows', [], LIST_ROWS, 'a tap on "⋯" opens the list menu')
    await p.waitForTimeout(250) // the menu grows in over 120 ms
    const rowsFit = await inPage(p, () => Array.from(document.querySelectorAll('[data-test="list-menu-pop"] button')).every((el) => el.getBoundingClientRect().height >= 40))
    t.eq([(await B(p, 'box', 'list-menu-pop')).inside, rowsFit], [true, true], 'it lies inside the 360 px screen and its rows are at least 40 px high')
    await d.T('list-menu-sort').tap()
    await step(p, 'a tap sorts the list', () => d.T('list-menu-sort-title').tap(), ['local:Sort list'])
    await drawn(p, 'the sorted list is drawn')
    await d.card(ids.t1).locator(q('card-menu')).tap()
    await see(p, 'rows', [], ['card-menu-move', 'card-menu-top', 'card-menu-bottom!', 'card-menu-duplicate', 'card-menu-done'], 'a tap on the quick-edit button of a card opens its menu')
    t.eq((await B(p, 'box', 'card-menu-pop')).inside, true, 'inside the screen')
    await d.T('card-menu-move').tap()
    await until(p, () => window.__b.pop() === 'move-pop')
    await p.waitForTimeout(250)
    t.eq([(await B(p, 'box', 'move-pop')).inside, (await B(p, 'box', 'move-go')).h >= 40], [true, true], 'the move picker lies inside the screen, with a Move button to put a thumb on')
    await d.T('move-to-list').selectOption(ids.doing)
    await step(p, 'a tap on Move moves the card', () => d.T('move-go').tap(), ['local:Move card'])
    t.eq(await cardsIn(p, ids.doing), [ids.d1, ids.d2, ids.t1], 'to the bottom of the chosen list')
    const folded = await d.list(ids.folded).evaluate((el) => [el.hasAttribute('data-collapsed'), Math.round(el.getBoundingClientRect().width), el.querySelector('[data-test="list-cards"]').getClientRects().length])
    t.eq(folded, [true, 320, 0], 'a collapsed list keeps the width of the screen here and shows its header alone')
  })

  for (const [url, p] of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
} finally {
  await b.close()
}

// =====================================================================================================================
// The sources keep the rules that can be read off the text (docs/BOARD.md rules 1, 5, 6, 10, 13).
// =====================================================================================================================
{
  const dir = path.join(ROOT, 'src/app/board')
  const mine = ['menus.js', 'actions-list.js']
  const sources = mine.map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')])
  const code = (src) => src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const hits = (re) => sources.filter(([, src]) => re.test(code(src))).map(([name]) => name)
  t.eq(hits(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/), [], 'rule 5: no HTML strings: no innerHTML, outerHTML, insertAdjacentHTML or document.write')
  t.eq(hits(/\b(alert|confirm|prompt)\s*\(/), [], 'rule 6: no browser dialogs')
  t.eq(hits(/from\s+['"][^'"]*platform\//), [], 'rule 1: nothing is imported from src/platform')
  t.eq(hits(/\.(pos|c)\s*=[^=]|\bpos:\s/), [], 'no position key is written by hand')
  const imports = new Set(sources.flatMap(([, src]) => Array.from(src.matchAll(/from '\.\/([a-z-]+)\.js'/g)).map((m) => m[1])))
  t.eq(Array.from(imports).sort(), ['actions', 'actions-list', 'dom', 'model', 'popover'], 'rule 13: only shared modules and files of its own are imported')
  const names = new Set()
  for (const [, src] of sources) for (const m of src.matchAll(/\btest: '([^']+)'/g)) names.add(m[1])
  const kebab = /^[a-z]+(-[a-z]+)*-?$/
  t.ok(names.size >= 25 && Array.from(names).every((name) => kebab.test(name)), 'rule 10: the data-test names are kebab-case (' + names.size + ' of them)', Array.from(names).filter((name) => !kebab.test(name)).join(' '))
  const workbench = fs.readFileSync(path.join(ROOT, 'src/app/workbench.js'), 'utf8')
  const theirs = new Set(Array.from(workbench.matchAll(/'data-test',\s*'([^']+)'|test:\s*'([^']+)'|T\('([^']+)'/g)).map((m) => m[1] || m[2] || m[3]))
  t.eq(Array.from(names).filter((name) => theirs.has(name)), [], 'and none of them is a name the workbench uses')
}

console.log('# m8-menus took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
