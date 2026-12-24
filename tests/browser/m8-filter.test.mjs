// M8, the board interface, second round (docs/BOARD.md): the card filter of the built file, driven the way a person
// drives it: the search field and the "Filter" menu in the top bar. Clicks and keys are real ones; the interface
// state and the canvas are read to check what a gesture did. The filter is interface state: none of this may change
// the workspace or write the file, and every scenario checks that.
//
// What a browser remembers from another time is put into localStorage before the page starts (the remembered filter
// of a workspace lives under planfile:ui:<docId>). The board's hook table is reached through a one-time setter (see
// HOOKS) to call `focusFilter` the way the keyboard module will.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-filter')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()

const HOOKS = `Object.defineProperty(Object.prototype, 'focusFilter', { configurable: true, set(fn) { delete Object.prototype.focusFilter; window.__hooks = this; this.focusFilter = fn } });`
const WRITES = `window.__writes = 0; { const open = FileSystemFileHandle.prototype.createWritable; FileSystemFileHandle.prototype.createWritable = function (...args) { window.__writes++; return open.apply(this, args) } }`

function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const seen = (el) => !!el && el.getClientRects().length > 0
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
  window.__b = {
    /** The cards on the canvas, in page order. */
    shown: () => all('card-tile', one('canvas')).map((el) => el.getAttribute('data-id')),
    count: (name) => all(name).length,
    visible: (name) => seen(one(name)),
    /** The remembered filter of this workspace: what the interface state holds (undefined: nothing is remembered). */
    filter() {
      const key = Object.keys(localStorage).find((k) => k.startsWith('planfile:ui:'))
      return key ? JSON.parse(localStorage.getItem(key)).filter : undefined
    },
    /** The control as it looks: [the text in the field, is the × there, the badge, [on-marks of control, field, button]]. */
    control() {
      const mark = (name) => one(name).getAttribute('data-on')
      return [one('filter-text').value, seen(one('filter-text-clear')), seen(one('filter-count')) ? text(one('filter-count')) : null, [mark('filter'), document.querySelector('.pf-filter-field').getAttribute('data-on'), mark('filter-button')]]
    },
    /** The rows of the open filter menu: the data-test (for a label its id too), "+" when ticked, "!" when disabled. */
    rows() {
      const box = one('filter-pop')
      return box ? Array.from(box.querySelectorAll('button')).map((el) => el.getAttribute('data-test') + (el.getAttribute('data-id') ? ' ' + el.getAttribute('data-id') : '') + (el.getAttribute('aria-checked') === 'true' ? '+' : '') + (el.disabled ? '!' : '')) : null
    },
    labels: () => all('filter-label').map((el) => [el.textContent, el.querySelector('.pf-chip').getAttribute('data-color'), el.getAttribute('aria-label')]),
    focus() {
      const el = document.activeElement
      return el && el !== document.body ? el.getAttribute('data-test') + (el.getAttribute('data-id') ? ' ' + el.getAttribute('data-id') : '') : null
    },
    paint: (name) => getComputedStyle(one(name)).backgroundColor,
    box(name) {
      const el = one(name)
      if (!seen(el)) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 }
    },
    toasts: () => all('toast').map((el) => text(one('toast-text', el))),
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
/** A change that this page did not make through its interface: another writer. */
const outside = (page, fn, arg) => inPage(page, ([src, a]) => window.planfile.store.tx('outside', (tx) => new Function('tx', 'a', 'return (' + src + ')(tx, a)')(tx, a)), [fn.toString(), arg])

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
  if (linked) {
    await inPage(page, async (n) => {
      await window.__t.seed(n, await (await fetch(location.href)).text())
      await window.__t.link(n)
      await window.__t.saved()
    }, url.slice(1))
  }
  page.mark = await inPage(page, () => [window.__log.length, window.__writes])
  return page
}

/** Since the page was opened (or since the last call): the change events, and the writes into the linked file. */
async function wrote(page) {
  await page.waitForTimeout(150)
  const now = await inPage(page, () => [window.__log.length, window.__writes])
  const got = [await inPage(page, (from) => window.__log.slice(from), page.mark[0]), now[1] - page.mark[1]]
  page.mark = now
  return got
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  const label = (id) => page.locator(q('filter-label') + '[data-id="' + id + '"]')
  return { T, press, label }
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: three labels (one without a name), cards with and without labels, due dates and ticks ----
const EVIL = '<img src=x onerror="window.__pwned=1">'
const LONG = 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(2).slice(0, 60) // a label name holds 60 letters at most
function fixture(hostile) {
  let ms = Date.now() - 3600000
  let seed = 9
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8fl' }), now, rand })
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
  const stamp = new Date(ms).toISOString()
  const ids = store.tx('fixture', (tx) => {
    const card = (list, title, extra) => tx.create('card', { list, title, ...extra })
    const bug = tx.create('label', { name: hostile ? EVIL : 'bug', color: 'red' })
    const design = tx.create('label', { name: hostile ? LONG : 'design', color: 'blue' })
    const plain = tx.create('label', { color: 'green' })
    const board = tx.create('board', { name: 'Website' })
    const todo = tx.create('list', { board, name: 'Todo' })
    const doing = tx.create('list', { board, name: 'Doing' })
    const done = tx.create('list', { board, name: 'Done' })
    const c1 = card(todo, 'Write the launch announcement', { labels: [design], due: day(3), desc: 'For the home page.' })
    const c2 = card(todo, 'Fix the login redirect loop', { labels: [bug], due: day(-2) })
    const c3 = card(todo, 'Pricing page', { labels: [design, plain] })
    const c4 = card(todo, 'Audit image sizes', { due: day(20) })
    const c5 = card(todo, 'Interview customers', { due: day(-5), done: true, doneAt: stamp })
    const c6 = card(doing, 'Migrate the blog', { labels: [design], due: day(1) })
    const c7 = card(doing, 'Search: index the help centre', { labels: [bug] })
    const c8 = card(done, 'Pick the palette', { done: true, doneAt: stamp })
    card(todo, 'An archived page', { archived: true, archivedAt: stamp })
    return { bug, design, plain, board, todo, doing, done, c1, c2, c3, c4, c5, c6, c7, c8 }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

const fix = fixture(false)
const evil = fixture(true)
const ids = fix.ids
const ALL = [ids.c1, ids.c2, ids.c3, ids.c4, ids.c5, ids.c6, ids.c7, ids.c8]
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fix.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fix.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')
const docId = /"docId":"([^"]+)"/.exec(fix.text)[1]
const remembered = (state) => 'localStorage.setItem(' + JSON.stringify('planfile:ui:' + docId) + ', ' + JSON.stringify(JSON.stringify(state)) + ');'
const wide = () => b.newContext({ viewport: { width: 1280, height: 800 } })
const OFF = ['', false, null, ['false', 'false', 'false']]
const MENU = ['filter-label ' + ids.bug, 'filter-label ' + ids.design, 'filter-label ' + ids.plain, 'filter-due-overdue', 'filter-due-week', 'filter-due-none', 'filter-hide-done', 'filter-clear']
/** MENU with these rows ticked; "Clear filter" can be pressed when anything is on. */
const menu = (ticked, on = ticked.length > 0) => MENU.map((row) => (ticked.some((name) => row === name || row.endsWith(' ' + name)) ? row + '+' : row === 'filter-clear' && !on ? row + '!' : row))

try {
  // =================================================================================================================
  // The search field.
  // =================================================================================================================
  await scenario('the field', async () => {
    b.server.put('/m8f-field.html', fix.text)
    const p = await open(await wide(), '/m8f-field.html', { linked: true })
    const d = drive(p)
    await see(p, 'shown', [], ALL, 'with no filter every card that is not archived is shown')
    const [box, chip] = [await B(p, 'box', 'filter'), await B(p, 'box', 'file-chip')]
    t.ok(box && chip && box.right <= chip.left && box.inside, 'the filter stands in the top bar, left of the file chip', JSON.stringify([box, chip]))
    t.eq([await d.T('filter-text').getAttribute('placeholder'), await d.T('filter-text').getAttribute('aria-label'), await B(p, 'visible', 'filter-open'), await B(p, 'control'), await B(p, 'filter')], ['Filter cards', 'Filter cards', false, OFF, undefined], 'a field that says "Filter cards", a Filter button without a badge, nothing marked as on, nothing remembered')
    const off = [await B(p, 'paint', 'filter-button'), await inPage(p, () => getComputedStyle(document.querySelector('.pf-filter-field')).backgroundColor)]

    await d.T('filter-text').click()
    await p.keyboard.type('pag')
    await see(p, 'shown', [], [ids.c1, ids.c3], 'the cards are filtered while the text is typed: "pag" is in a title and in a description (an archived card stays away)')
    await p.keyboard.type('e ')
    await see(p, 'filter', [], { text: 'page' }, 'the filter is interface state, remembered as { text } without the space typed last')
    t.eq([await B(p, 'control'), await B(p, 'shown')], [['page ', true, null, ['true', 'true', 'false']], [ids.c1, ids.c3]], 'the field keeps what was typed, shows its ×, and it and the control are marked as on')
    await p.mouse.move(600, 400)
    const on = await inPage(p, () => {
      document.activeElement.blur()
      return getComputedStyle(document.querySelector('.pf-filter-field')).backgroundColor
    })
    t.ok(on !== off[1], 'a field with a filter in it looks different from an empty one, also when the keyboard is elsewhere', on + ' / ' + off[1])

    await d.T('filter-text-clear').click()
    await see(p, 'shown', [], ALL, 'the × clears the text: every card is back')
    t.eq([await B(p, 'control'), await B(p, 'filter'), await B(p, 'focus')], [OFF, null, 'filter-text'], 'nothing is on, the remembered filter is null (not an empty object), and the keyboard is in the field')

    await p.keyboard.type('#7')
    await see(p, 'shown', [], [ids.c7], 'a number with # finds the card with that number')
    await d.press('Control+a')
    await p.keyboard.type('LOGIN')
    await see(p, 'shown', [], [ids.c2], 'capitals make no difference')
    await d.press('Escape')
    await see(p, 'shown', [], ALL, 'Escape in the field clears the text first')
    t.eq([await B(p, 'control'), await B(p, 'focus')], [OFF, 'filter-text'], 'and leaves the keyboard in the field')
    await d.press('Escape')
    t.eq(await B(p, 'focus'), 'filter-button', 'a second Escape leaves the field. It was entered with a click, so there is no control to go back to: the keyboard goes to the Filter button beside the field, never to the bare page')
    // from a card, the keyboard goes back to the card …
    await d.press('ArrowDown')
    const from = await B(p, 'focus')
    await d.press('/')
    t.eq([from, await B(p, 'focus')], ['card-tile ' + ids.c1, 'filter-text'], 'an arrow key puts the keyboard on a card, and "/" takes it from there into the field')
    await d.press('Enter')
    t.eq(await B(p, 'focus'), 'card-tile ' + ids.c1, 'Enter leaves the field for the card the keyboard came from')
    // … unless the filter has taken that card off the canvas meanwhile
    await d.press('/')
    await p.keyboard.type('login')
    await see(p, 'shown', [], [ids.c2], 'from the card again, a text that hides the card the keyboard came from')
    await d.press('Escape', 'Escape')
    await see(p, 'shown', [], ALL, 'the first Escape takes the text off, the second leaves the field')
    t.eq(await B(p, 'focus'), 'filter-button', 'the tile the keyboard came from was taken off the canvas (the card is drawn anew): the keyboard goes to the Filter button instead')

    await d.T('filter-text').click()
    await p.keyboard.type('blog')
    await inPage(p, () => document.activeElement.blur())
    await inPage(p, () => window.__hooks.focusFilter())
    t.eq(await B(p, 'focus'), 'filter-text', 'hooks.focusFilter() puts the keyboard into the field')
    await p.keyboard.type('zzz')
    await see(p, 'shown', [], [], 'with its text selected: typing replaces it (and a text no card has shows none)')
    t.eq((await B(p, 'control'))[0], 'zzz', 'the field holds the new text alone')
    await d.press('Control+a')
    await p.keyboard.type('<img src=x onerror="window.__pwned=1">')
    await d.press('Control+a')
    await p.keyboard.type('x'.repeat(230))
    await see(p, 'filter', [], { text: 'x'.repeat(200) }, 'markup typed into the field is text, and a very long text is cut at 200 letters')
    await d.press('Escape')
    t.eq([await wrote(p), await inPage(p, () => window.__pwned)], [[[], 0], undefined], 'none of this changed the workspace or wrote the file, and nothing ran')
  })

  // =================================================================================================================
  // The filter menu.
  // =================================================================================================================
  await scenario('the menu', async () => {
    b.server.put('/m8f-menu.html', fix.text)
    const p = await open(await wide(), '/m8f-menu.html', { linked: true })
    const d = drive(p)
    await see(p, 'shown', [], ALL, 'menu: every card is shown')
    const off = await B(p, 'paint', 'filter-button')
    await d.T('filter-button').click()
    await see(p, 'rows', [], menu([]), 'the Filter button opens a menu: the labels of the workspace, three due choices, "Hide completed cards", and "Clear filter" (not to be pressed while nothing is on)')
    t.eq([await B(p, 'labels'), (await B(p, 'box', 'filter-pop')).inside], [[['bug', 'red', null], ['design', 'blue', null], ['', 'green', 'A green label without a name']], true], 'the labels are shown in their colours; one without a name is named for a screen reader')

    await d.label(ids.design).click()
    await see(p, 'shown', [], [ids.c1, ids.c3, ids.c6], 'a label ticked: the cards that carry it')
    t.eq([await B(p, 'rows'), await B(p, 'control'), await B(p, 'filter'), await B(p, 'focus')], [menu([ids.design]), ['', false, '1', ['true', 'false', 'true']], { labels: [ids.design] }, 'filter-label ' + ids.design], 'the row is ticked, the menu stays open with the keyboard on the row, the button carries the count 1 and is marked as on')
    t.ok((await B(p, 'paint', 'filter-button')) !== off, 'a Filter button with a condition looks different from one without')
    await d.label(ids.bug).click()
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c3, ids.c6, ids.c7], 'a second label: the cards that carry either')
    await d.T('filter-due-overdue').click()
    await see(p, 'shown', [], [ids.c2], '"Overdue" on top: of those, the card that is late')
    t.eq([await B(p, 'rows'), (await B(p, 'control'))[2]], [menu([ids.bug, ids.design, 'filter-due-overdue']), '3'], 'three conditions are on, and the badge counts them')
    await d.T('filter-due-week').click()
    await see(p, 'shown', [], [ids.c1, ids.c6], '"Due this week" replaces "Overdue": the due choices are one at a time')
    t.eq([await B(p, 'rows'), await B(p, 'filter')], [menu([ids.bug, ids.design, 'filter-due-week']), { labels: [ids.design, ids.bug], due: 'week' }], 'one due row is ticked')
    await d.T('filter-due-week').click()
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c3, ids.c6, ids.c7], 'a press on the ticked due row takes it off')
    await d.label(ids.design).click()
    await d.label(ids.bug).click()
    await see(p, 'filter', [], null, 'with the last condition taken off, the remembered filter is null again')
    await d.T('filter-due-none').click()
    await see(p, 'shown', [], [ids.c3, ids.c7, ids.c8], '"No due date": the cards without one')
    await d.T('filter-due-none').click()
    await d.T('filter-hide-done').click()
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c3, ids.c4, ids.c6, ids.c7], '"Hide completed cards": the ticked cards are gone')
    t.eq([await B(p, 'rows'), await B(p, 'filter')], [menu(['filter-hide-done']), { hideDone: true }], 'the row is ticked')

    await d.T('filter-text').click()
    t.eq(await B(p, 'rows'), null, 'a press outside closes the menu')
    await p.keyboard.type('page')
    await see(p, 'shown', [], [ids.c1, ids.c3], 'a text and a condition of the menu apply together')
    t.eq([await B(p, 'control'), await B(p, 'filter')], [['page', true, '1', ['true', 'true', 'true']], { text: 'page', hideDone: true }], 'the badge counts the conditions of the menu; the text shows in its own field')
    await d.T('filter-button').click()
    await d.T('filter-clear').click()
    await see(p, 'shown', [], ALL, '"Clear filter" takes everything off, the text too')
    t.eq([await B(p, 'rows'), await B(p, 'control'), await B(p, 'filter'), await B(p, 'focus')], [null, OFF, null, 'filter-button'], 'the menu is closed, nothing is on, the remembered filter is null, and the keyboard is on the Filter button')
    t.eq(await wrote(p), [[], 0], 'none of this changed the workspace or wrote the file')

    // ---- by keyboard alone ----
    await d.T('filter-text').focus()
    await p.keyboard.type('the')
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c6, ids.c7, ids.c8], 'keyboard: text typed into the field filters')
    for (let i = 0; i < 3 && (await B(p, 'focus')) !== 'filter-button'; i++) await d.press('Tab')
    t.eq(await B(p, 'focus'), 'filter-button', 'Tab goes on to the Filter button (past the ×)')
    await d.press('Enter')
    await see(p, 'focus', [], 'filter-label ' + ids.bug, 'Enter opens the menu with the keyboard on its first row')
    await d.press('Enter')
    await see(p, 'shown', [], [ids.c2, ids.c7], 'Enter ticks the label')
    t.eq(await B(p, 'focus'), 'filter-label ' + ids.bug, 'and the keyboard stays on the row')
    await d.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'Space')
    await see(p, 'shown', [], [ids.c2], 'three times down and Space: "Overdue"')
    await d.press('Escape')
    t.eq([await B(p, 'rows'), await B(p, 'focus'), (await B(p, 'control'))[2]], [null, 'filter-button', '2'], 'Escape closes the menu and returns to the Filter button; the filter stays on')
    await d.press('Enter', 'End')
    t.eq(await B(p, 'focus'), 'filter-clear', 'Enter and End: "Clear filter"')
    await d.press('Enter')
    await see(p, 'shown', [], ALL, 'Enter clears the filter')
    t.eq([await B(p, 'control'), await B(p, 'focus'), await wrote(p)], [OFF, 'filter-button', [[], 0]], 'nothing is on, the keyboard is on the Filter button, and nothing was written')
  })

  // =================================================================================================================
  // A filter remembered from another time: it must not hide cards for a reason nobody can see.
  // =================================================================================================================
  await scenario('a remembered filter', async () => {
    const cases = [
      ['a label that no longer exists', { filter: { labels: ['l_gone000000000'] } }],
      ['an empty object', { filter: {} }],
      ['values of the wrong kind', { filter: { labels: 'x', due: 'someday', hideDone: 'yes', text: 7 } }],
      ['something that is not a filter', { filter: [ids.bug] }],
    ]
    for (const [name, state] of cases) {
      const url = '/m8f-stale-' + cases.findIndex((c) => c[0] === name) + '.html'
      b.server.put(url, fix.text)
      const p = await open(await wide(), url, { init: remembered(state) })
      await see(p, 'shown', [], ALL, 'remembered: ' + name + ': every card is shown')
      t.eq([await B(p, 'control'), await B(p, 'filter')], [OFF, null], name + ': nothing is marked as on, and what is remembered is put right (null)')
    }
    b.server.put('/m8f-kept.html', fix.text)
    const p = await open(await wide(), '/m8f-kept.html', { init: remembered({ theme: 'dark', filter: { text: '  page ', labels: [ids.design, 'l_gone000000000', ids.design], hideDone: true, due: 'week', more: 1 } }) })
    await see(p, 'shown', [], [ids.c1], 'a remembered filter that still means something is applied')
    t.eq([await B(p, 'control'), await B(p, 'filter')], [['page', true, '3', ['true', 'true', 'true']], { text: 'page', labels: [ids.design], hideDone: true, due: 'week' }], 'and it is plain to see: the text is in the field, the badge counts three conditions, the control is marked as on; the label that is gone was dropped')
    t.eq(await inPage(p, () => document.getElementById('planfile-app').getAttribute('data-theme')), 'dark', 'the rest of what was remembered is kept')
    const d = drive(p)
    await d.T('filter-button').click()
    await see(p, 'rows', [], menu([ids.design, 'filter-due-week', 'filter-hide-done']), 'the menu shows what is on')
    t.eq(await wrote(p), [[], 0], 'putting the remembered filter right changed nothing in the workspace')
  })

  // =================================================================================================================
  // The store changes underneath: labels are renamed, deleted and made while the menu is open.
  // =================================================================================================================
  await scenario('outside changes', async () => {
    b.server.put('/m8f-out.html', fix.text)
    const p = await open(await wide(), '/m8f-out.html')
    const d = drive(p)
    await see(p, 'shown', [], ALL, 'outside: every card is shown')
    await d.T('filter-button').click()
    await d.label(ids.design).click()
    await d.label(ids.bug).click()
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c3, ids.c6, ids.c7], 'two labels are ticked')
    const made = await outside(p, (tx, a) => {
      tx.update(a.bug, { name: 'defect', color: 'purple' })
      tx.update(a.c4, { labels: [a.bug] })
      return tx.create('label', { name: 'new one', color: 'yellow' })
    }, ids)
    await see(p, 'labels', [], [['defect', 'purple', null], ['design', 'blue', null], ['', 'green', 'A green label without a name'], ['new one', 'yellow', null]], 'a label renamed and recoloured outside, and one made outside, show in the open menu')
    await see(p, 'shown', [], [ids.c1, ids.c2, ids.c3, ids.c4, ids.c6, ids.c7], 'a card given the label outside joins the cards shown')
    t.eq([await B(p, 'focus'), (await B(p, 'rows')).slice(0, 4)], ['filter-label ' + ids.bug, ['filter-label ' + ids.bug + '+', 'filter-label ' + ids.design + '+', 'filter-label ' + ids.plain, 'filter-label ' + made]], 'the ticks and the keyboard stay where they were')
    await outside(p, (tx, a) => tx.remove(a.bug), ids)
    await see(p, 'filter', [], { labels: [ids.design] }, 'a ticked label is deleted outside: it is dropped from the filter quietly')
    await see(p, 'shown', [], [ids.c1, ids.c3, ids.c6], 'the cards follow')
    t.eq([(await B(p, 'control'))[2], (await B(p, 'rows')).slice(0, 3), await B(p, 'toasts')], ['1', ['filter-label ' + ids.design + '+', 'filter-label ' + ids.plain, 'filter-label ' + made], []], 'the badge and the menu follow; nothing is said about it')
    await outside(p, (tx, a) => tx.remove(a.design), ids)
    await see(p, 'filter', [], null, 'the last ticked label is deleted outside: no filter is left')
    await see(p, 'shown', [], ALL, 'every card is shown again')
    t.eq([await B(p, 'control'), (await B(p, 'rows')).length], [OFF, 7], 'nothing is marked as on, and the menu is still open')
    await outside(p, (tx, a) => {
      tx.remove(a.plain)
      tx.remove(a.made)
    }, { plain: ids.plain, made })
    await see(p, 'count', ['filter-no-labels'], 1, 'with every label deleted, the menu says that there are none')
    await d.T('filter-hide-done').click()
    await outside(p, (tx, a) => tx.update(a.c1, { done: true }), ids)
    await see(p, 'shown', [], [ids.c2, ids.c3, ids.c4, ids.c6, ids.c7], 'a card ticked outside while completed cards are hidden leaves the canvas')
    await outside(p, (tx, a) => tx.remove(a.board), ids)
    await until(p, () => !window.__b.visible('filter'))
    t.eq([await B(p, 'visible', 'filter'), await B(p, 'visible', 'empty-state')], [false, true], 'the board is deleted outside: with no board there is nothing to filter, and the control is put away')
  })

  // =================================================================================================================
  // A read-only workspace: the filter works in full, for it writes nothing.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8f-newer.html', newerText)
    const p = await open(await wide(), '/m8f-newer.html')
    const d = drive(p)
    await see(p, 'shown', [], ALL, 'read-only: every card is shown')
    t.eq(await inPage(p, () => window.planfile.store.readonly), true, 'the workspace is read-only')
    await d.T('filter-text').click()
    await p.keyboard.type('page')
    await see(p, 'shown', [], [ids.c1, ids.c3], 'the text filters')
    await d.T('filter-button').click()
    await d.label(ids.plain).click()
    await see(p, 'shown', [], [ids.c3], 'a label filters')
    await d.T('filter-hide-done').click()
    await d.T('filter-due-none').click()
    t.eq([await B(p, 'rows'), await B(p, 'control'), await B(p, 'filter')], [menu([ids.plain, 'filter-due-none', 'filter-hide-done']), ['page', true, '3', ['true', 'true', 'true']], { text: 'page', labels: [ids.plain], hideDone: true, due: 'none' }], 'every part of the filter works and is remembered')
    await d.T('filter-clear').click()
    await see(p, 'shown', [], ALL, 'and is cleared')
    t.eq([await wrote(p), await B(p, 'toasts')], [[[], 0], []], 'nothing was changed, and nothing complained')
  })

  // =================================================================================================================
  // Hostile text is text.
  // =================================================================================================================
  await scenario('hostile text', async () => {
    b.server.put('/m8f-evil.html', evil.text)
    const p = await open(await wide(), '/m8f-evil.html')
    const d = drive(p)
    const e = evil.ids
    await d.T('filter-button').click()
    await see(p, 'labels', [], [[EVIL, 'red', null], [LONG, 'blue', null], ['', 'green', 'A green label without a name']], 'label names with markup and a 60-letter word are shown as the text they are')
    await p.waitForTimeout(250)
    const fit = await inPage(p, () => {
      const box = document.querySelector('[data-test="filter-pop"]')
      const r = box.getBoundingClientRect()
      return [r.width <= 320, box.scrollWidth <= Math.ceil(r.width), Array.from(box.querySelectorAll('.pf-chip')).every((chip) => chip.getBoundingClientRect().right <= r.right)]
    })
    t.eq(fit, [true, true, true], 'the long name is cut short inside the menu, which keeps its width')
    await d.label(e.bug).click()
    await see(p, 'shown', [], [e.c2, e.c7], 'and such a label filters like any other')
    t.eq(await inPage(p, () => [window.__pwned, document.querySelectorAll('.pf-layers img, .pf-top img').length]), [undefined, 0], 'no markup was made of it and nothing ran')
  })

  // =================================================================================================================
  // A phone: one button in the top bar, which opens the field over the bar.
  // =================================================================================================================
  await scenario('a phone', async () => {
    b.server.put('/m8f-phone.html', fix.text)
    const p = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8f-phone.html')
    const d = drive(p)
    await see(p, 'shown', [], ALL, '360 x 740: every card is shown')
    const fits = () => inPage(p, () => [document.querySelector('.pf-top').getBoundingClientRect().right <= window.innerWidth, document.querySelector('[data-test="app-menu"]').getBoundingClientRect().right <= window.innerWidth, document.documentElement.scrollWidth <= window.innerWidth])
    t.eq([await fits(), await B(p, 'visible', 'filter-open'), await B(p, 'visible', 'filter-text'), await B(p, 'visible', 'filter-button'), (await B(p, 'box', 'filter-open')).h >= 40], [[true, true, true], true, false, false, true], 'the top bar still fits: the filter is one button of 40 px, the field and the Filter button are put away')
    const off = await B(p, 'paint', 'filter-open')
    await d.T('filter-open').tap()
    await see(p, 'focus', [], 'filter-text', 'a tap on it opens the field with the keyboard in it')
    const bar = await inPage(p, () => {
      const r = document.querySelector('.pf-filter-bar').getBoundingClientRect()
      return [Math.round(r.left), Math.round(r.width), r.top]
    })
    t.eq([bar, await B(p, 'visible', 'filter-button'), (await B(p, 'box', 'filter-text')).inside], [[0, 360, 0], true, true], 'the field and the Filter button lie over the top bar, from edge to edge')
    await p.keyboard.type('page')
    await see(p, 'shown', [], [ids.c1, ids.c3], 'text typed there filters')
    await d.T('filter-button').tap()
    await see(p, 'rows', [], menu([], true), 'a tap on the Filter button opens the menu')
    await p.waitForTimeout(250)
    t.eq([(await B(p, 'box', 'filter-pop')).inside, await B(p, 'visible', 'filter-text')], [true, true], 'inside the screen, and the field stays open underneath')
    await d.label(ids.plain).tap()
    await see(p, 'shown', [], [ids.c3], 'a label ticked there filters')
    t.eq(await B(p, 'visible', 'filter-text'), true, 'a tap inside the menu does not put the field away')
    await p.touchscreen.tap(180, 600)
    await until(p, () => !window.__b.visible('filter-text'))
    t.eq([await B(p, 'visible', 'filter-text'), await B(p, 'visible', 'filter-open'), await B(p, 'rows'), await B(p, 'shown')], [false, true, null, [ids.c3]], 'a tap on the board puts the menu and the field away; the filter stays on')
    const on = await B(p, 'paint', 'filter-open')
    t.ok(on !== off && (await d.T('filter').getAttribute('data-on')) === 'true', 'and the button in the top bar shows that a filter is on', on + ' / ' + off)
    t.eq(await fits(), [true, true, true], 'the top bar fits as before')
    await d.T('filter-open').tap()
    await d.T('filter-text-clear').tap()
    await see(p, 'filter', [], { labels: [ids.plain] }, 'the × clears the text; the label still filters')
    t.eq(await B(p, 'focus'), 'filter-text', 'and the keyboard stays in the field')
    await d.press('Escape')
    await until(p, () => !window.__b.visible('filter-text'))
    t.eq([await B(p, 'visible', 'filter-text'), await B(p, 'focus')], [false, 'filter-open'], 'Escape in the empty field puts it away and returns to the button')
    t.eq(await wrote(p), [[], 0], 'nothing was changed')
  })

  for (const [url, p] of pages) t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
} finally {
  await b.close()
}

// =====================================================================================================================
// The source keeps the rules that can be read off the text (docs/BOARD.md rules 1, 5, 6, 8, 10, 13).
// =====================================================================================================================
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/filter.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  t.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/.test(code), 'rule 5: no HTML strings: no innerHTML, outerHTML, insertAdjacentHTML or document.write')
  t.ok(!/\b(alert|confirm|prompt)\s*\(/.test(code), 'rule 6: no browser dialogs')
  t.ok(!/from\s+['"][^'"]*platform\//.test(code), 'rule 1: nothing is imported from src/platform')
  t.ok(!/store\.tx\(|\.tx\(/.test(code), 'rule 8: the filter is interface state: this module makes no transaction')
  t.eq(Array.from(code.matchAll(/from '\.\/([a-z-]+)\.js'/g)).map((m) => m[1]).sort(), ['dom', 'menus', 'popover'], 'rule 13: only shared modules and files of its own are imported')
  const names = Array.from(src.matchAll(/\btest: '([^']+)'/g)).map((m) => m[1])
  const kebab = /^[a-z]+(-[a-z]+)*-?$/
  t.ok(names.length >= 10 && names.every((name) => kebab.test(name)), 'rule 10: the data-test names are kebab-case (' + names.length + ' of them)', names.filter((name) => !kebab.test(name)).join(' '))
  const workbench = fs.readFileSync(path.join(ROOT, 'src/app/workbench.js'), 'utf8')
  const theirs = new Set(Array.from(workbench.matchAll(/'data-test',\s*'([^']+)'|test:\s*'([^']+)'|T\('([^']+)'/g)).map((m) => m[1] || m[2] || m[3]))
  t.eq(names.filter((name) => theirs.has(name)), [], 'and none of them is a name the workbench uses')
}

console.log('# m8-filter took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
