// M8, the board interface, second round (docs/BOARD.md): the frame around the canvas. The board switcher, "Manage
// boards", the workspace name, the page title, the "⋯" menu, and what happens when the open board goes away.
//
// The built file is driven the way a person drives it: clicks, drags and keys are real ones. The store and the file
// are read to check what a gesture did, never to do it. Where something has to happen that no gesture of this page
// makes (another tab changing the workspace), a store.tx from the page stands in for it, labelled "elsewhere".
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-boards')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const HOSTILE = '<img src=x onerror=window.__x=1><b>"\'&amp;</b>'
const LONG = 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4) // one word of 180 letters

// Runs in the page before its scripts: what the tests read from the screen, by data-test and data-id alone, a log of
// every change event from the moment the engine surface exists, and a count of the writes into the file.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const seen = (el) => !!el && el.getClientRects().length > 0
  window.__log = []
  window.__writes = 0
  const createWritable = FileSystemFileHandle.prototype.createWritable
  FileSystemFileHandle.prototype.createWritable = function (...args) {
    window.__writes++
    return createWritable.apply(this, args)
  }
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
    text: (name) => text(one(name)),
    count: (name) => all(name).length,
    /** Whether the control is there and can be seen (not inside something hidden). */
    visible: (name) => seen(one(name)),
    disabled: (name) => (one(name) ? one(name).disabled : null),
    /** What has the focus: [its data-test, the data-id of the record it belongs to]. */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return [null, null]
      const owner = el.closest('[data-id]')
      return [el.getAttribute('data-test'), owner ? owner.getAttribute('data-id') : null]
    },
    /** The top bar as a person reads it; null for what is not shown. */
    top() {
      const show = (name) => (seen(one(name)) ? text(one(name)) : null)
      return { brand: show('brand'), workspace: show('workspace-name'), board: show('board-name'), picker: seen(one('board-picker')), title: document.title }
    },
    /** The rows of the switcher: [[board id, the name as shown, whether it is ticked]]. */
    options: () => all('board-option').map((el) => [el.getAttribute('data-id'), el.textContent, el.getAttribute('aria-checked') === 'true']),
    /** The rows of "Manage boards" in the box `name`: [[board id, name, counts]]. */
    rows: (name) => all('board-row', one(name)).map((el) => [el.getAttribute('data-id'), text(one('board-row-name', el)), text(one('board-row-counts', el))]),
    toasts: () => all('toast').map((el) => text(one('toast-text', el))),
    ui() {
      const key = Object.keys(localStorage).find((k) => k.startsWith('planfile:ui:'))
      return key ? JSON.parse(localStorage.getItem(key)) : null
    },
    /** The workspace as the store has it: the name, the open boards and the archived ones, in order. */
    model() {
      const s = window.planfile.store
      const row = (b) => [b.id, s.value(b, 'name')]
      const boards = s.list('board')
      return { name: s.value(s.get('ws'), 'name') || null, open: boards.filter((b) => s.value(b, 'archived') !== true).map(row), old: boards.filter((b) => s.value(b, 'archived') === true).map(row) }
    },
    /** Everything a board holds, as the store has it: [lists, cards, checklist items] (live records only). */
    holds(boardId) {
      const s = window.planfile.store
      const lists = s.children(boardId, 'list')
      const cards = lists.flatMap((l) => s.children(l.id, 'card'))
      return [lists.length, cards.length, cards.flatMap((c) => s.children(c.id, 'check')).length]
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

/** Wait until the surface `name` has finished moving into place, so that it can be measured. */
const still = (page, name) => until(page, (n) => document.querySelector('[data-test="' + n + '"]').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'), name)

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

/** Wait for the save to settle. → how often the file was written since the last call */
async function writes(page) {
  await inPage(page, () => window.__t.saved())
  const all = await inPage(page, () => window.__writes)
  const fresh = all - (page.wrote || 0)
  page.wrote = all
  return fresh
}

/**
 * A change from somewhere else: one transaction that no gesture of this page made. Each step is a call on the
 * transaction: ['update', id, fields], ['remove', id], ['create', type, fields]. → what the calls gave
 */
const elsewhere = (page, ...steps) => inPage(page, (list) => window.planfile.store.tx('elsewhere', (tx) => list.map(([call, ...args]) => tx[call](...args))), steps)

const pages = []
const b = await launch()

async function open(ctx, url, { init = '' } = {}) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' + init })
  page.setDefaultTimeout(8000)
  // planfile.on() catches a listener that throws and logs a warning: a board listener must never be the cause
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

/** Put `text` on the server as `url`, open it as the board, and link it to the stand-in file of the same name. */
async function fresh(url, text, { link = true, context = { viewport: { width: 1280, height: 800 } } } = {}) {
  b.server.put(url, text)
  const page = await open(await b.newContext(context), url)
  if (link) {
    await inPage(page, async (n) => {
      await window.__t.seed(n, await (await fetch(location.href)).text())
      await window.__t.link(n)
      await window.__t.saved()
    }, url.slice(1))
    page.wrote = await inPage(page, () => window.__writes)
    page.logged = await inPage(page, () => window.__log.length)
  }
  page.file = url.slice(1)
  return page
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  /** The control `name` of the board `id`, in the switcher or in "Manage boards". */
  const of = (id, name) => page.locator('[data-id="' + id + '"] ' + q(name) + ', ' + q(name) + '[data-id="' + id + '"]')
  const center = async (locator) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('nothing to point at: ' + locator)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
  }
  /** Press at `from`, travel past the drag threshold, go to `to` in one move, run `during`, release. */
  async function drag(from, to, during) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 2, from.y + 6)
    await page.mouse.move(to.x, to.y)
    if (during) await during()
    await page.mouse.up()
  }
  /** Take every toast off the screen, with its own button. */
  async function hush() {
    for (let n = await T('toast-close').count(); n > 0; n--) await T('toast-close').first().click()
  }
  return { T, of, center, drag, hush }
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: a workspace with boards that hold something, described as { key: [name, [cards per list], options] } ----
function workspace({ name = null, boards = {}, newer = false } = {}) {
  let ms = Date.now() - 3600000
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8bo' }), now, rand })
  const ids = store.tx('fixture', (tx) => {
    const made = {}
    if (name) tx.update('ws', { name })
    for (const [key, [title, lists = [], more = {}]] of Object.entries(boards)) {
      const board = (made[key] = tx.create('board', { name: title, ...more }))
      lists.forEach((cards, i) => {
        const list = tx.create('list', { board, name: 'List ' + (i + 1) })
        for (let c = 0; c < cards; c++) {
          const card = tx.create('card', { list, title: title + ' card ' + (c + 1) })
          if (c === 0) tx.create('check', { card, text: 'A step' })
        }
      })
    }
    return made
  })
  const text = fileWith(html, serializeData(store.data()))
  const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
  if (!text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
  return { ids, text: newer ? text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ') : text }
}

const THREE = { a: ['Alpha', [2, 1]], b: ['Beta', [1]], g: ['Gamma', [0, 0, 0]] }
const titleIn = (fileText) => (/<title>([^<]*)<\/title>/.exec(fileText) || [])[1]

try {
  // =================================================================================================================
  // The top bar: the workspace, then the board. The workspace name is renamed in place; the page title follows both.
  // =================================================================================================================
  await scenario('top bar, workspace name and page title', async () => {
    const fx = workspace({ boards: THREE })
    const page = await fresh('/m8b-top.html', fx.text)
    const { T } = drive(page)
    await see(page, 'top', [], { brand: null, workspace: 'Planfile', board: 'Alpha', picker: true, title: 'Alpha · Planfile' }, 'a workspace without a name reads "Planfile" in front of the board, and the page title is "board · workspace"')
    t.eq(await T('workspace-name').getAttribute('title'), 'Planfile: 3 boards', 'the workspace says how many boards it has')

    // rename the workspace: the top bar opens the switcher, and its head is the name
    await T('workspace-name').click()
    t.eq([await B(page, 'count', 'board-menu'), await B(page, 'text', 'workspace-row-name')], [1, 'Planfile'], 'a click on the workspace opens the boards, headed by the workspace name')
    await T('workspace-rename').click()
    t.eq([(await B(page, 'focus'))[0], await T('workspace-name-input').inputValue(), await T('workspace-name-input').getAttribute('placeholder')], ['workspace-name-input', '', 'Name this workspace'], 'a click on the name puts a field in its place; an unnamed workspace starts empty')
    await page.keyboard.type('  Acme Studio ')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme Studio', board: 'Alpha', picker: true, title: 'Alpha · Acme Studio' }, 'Enter names the workspace: the top bar and the page title follow')
    t.eq([await log(page), (await B(page, 'model')).name], [['local:Rename workspace'], 'Acme Studio'], 'one transaction, "Rename workspace", with the name trimmed')
    t.eq([await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0], await B(page, 'text', 'workspace-row-name')], [1, 'workspace-rename', 'Acme Studio'], 'the switcher stays open, with the focus back on the name')
    t.eq(await writes(page), 1, 'the file was saved once for it')
    const saved = await inPage(page, (n) => window.__t.read(n), page.file)
    t.eq([titleIn(saved), await inPage(page, () => document.title)], ['Acme Studio', 'Alpha · Acme Studio'], 'the title in the file is the workspace name alone (the engine writes it from the data); the page title is the tab\'s and is not read back')
    t.eq(await inPage(page, (text) => window.__t.dataOf(text).records.find((r) => r.id === 'ws').name, saved), 'Acme Studio', 'and the name is in the file\'s data')

    // the same name again: nothing happens
    await T('workspace-rename').click()
    await page.keyboard.press('Enter')
    t.eq([await log(page), (await B(page, 'focus'))[0]], [[], 'workspace-rename'], 'Enter on the unchanged name makes no transaction')

    // Escape drops the text and closes nothing but the field
    await T('workspace-rename').click()
    await page.keyboard.type('Dropped')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'workspace-name-input'), await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0], await log(page)], [0, 1, 'workspace-rename', []], 'Escape drops what was typed: the field closes, the switcher stays, nothing was changed')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [0, 'workspace-name'], 'the next Escape closes the switcher and returns the focus to where it was opened')

    // pressing somewhere else keeps the text
    await T('workspace-name').click()
    await T('workspace-rename').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Studio Two')
    await page.mouse.click(900, 600)
    await see(page, 'top', [], { brand: null, workspace: 'Studio Two', board: 'Alpha', picker: true, title: 'Alpha · Studio Two' }, 'a press somewhere else keeps the name that was typed')
    t.eq([await log(page), await B(page, 'count', 'board-menu')], [['local:Rename workspace'], 0], 'as one transaction; the switcher closed with the press')

    // the board name stays click-to-rename, and the title follows it
    await T('board-name').click()
    await page.keyboard.type('Alpha One')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Studio Two', board: 'Alpha One', picker: true, title: 'Alpha One · Studio Two' }, 'renaming the board in the top bar changes the page title with it')
    t.eq(await log(page), ['local:Rename board'], 'one transaction')

    // from outside
    await elsewhere(page, ['update', 'ws', { name: 'Elsewhere' }], ['update', fx.ids.a, { name: 'Renamed there', desc: 'Line one\nand a second   line' }])
    await see(page, 'top', [], { brand: null, workspace: 'Elsewhere', board: 'Renamed there', picker: true, title: 'Renamed there · Elsewhere' }, 'names changed somewhere else arrive in the top bar and in the page title')
    t.eq([await B(page, 'visible', 'board-desc'), await B(page, 'text', 'board-desc')], [true, 'Line one and a second line'], 'the description of the board is one quiet line next to its name')
    await log(page)
    await T('undo').click()
    await see(page, 'top', [], { brand: null, workspace: 'Studio Two', board: 'Alpha One', picker: true, title: 'Alpha One · Studio Two' }, 'undo puts both names back, and the title with them')
    t.eq([await log(page), await B(page, 'visible', 'board-desc')], [['undo:elsewhere'], false], 'one step; a board without a description shows none')

    // an empty name takes the name away
    await T('workspace-name').click()
    await T('workspace-rename').click()
    t.eq(await T('workspace-name-input').inputValue(), 'Studio Two', 'the field starts with the name it has')
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Planfile', board: 'Alpha One', picker: true, title: 'Alpha One · Planfile' }, 'an emptied name takes the name away: the workspace reads "Planfile" again')
    t.eq([await log(page), await inPage(page, () => 'name' in window.planfile.store.get('ws')), await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [['local:Rename workspace'], false, 1, 'workspace-rename'], 'one transaction that clears the field; the menu stays open with the focus on the row')

    // hostile text is text
    await T('workspace-rename').click()
    await page.keyboard.insertText(HOSTILE)
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: HOSTILE, board: 'Alpha One', picker: true, title: 'Alpha One · ' + HOSTILE }, 'markup in the workspace name is shown as the text it is, in the top bar and in the page title')
    t.eq([await B(page, 'text', 'workspace-row-name'), await inPage(page, () => [document.querySelectorAll('.pf-app img, .pf-app b').length, window.__x])], [HOSTILE, [0, undefined]], 'and in the menu: no element was made from it, nothing ran')
    await page.keyboard.press('Escape')
    await log(page)
    await T('workspace-name').click()
    await T('workspace-rename').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(LONG)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await until(page, (w) => window.__b.top().workspace === w, LONG)
    const fit = await inPage(page, () => {
      const top = document.querySelector('.pf-top')
      const r = (name) => document.querySelector('[data-test="' + name + '"]').getBoundingClientRect()
      return [top.scrollWidth <= top.clientWidth, r('app-menu').right <= window.innerWidth, r('board-name').width > 60, r('workspace-name').right <= r('board-name').left]
    })
    t.eq(fit, [true, true, true, true], 'a workspace name of one very long word is cut short: the bar does not overflow, the board name keeps its room, the tools stay in reach')
  })

  // =================================================================================================================
  // The switcher: the boards, the open one ticked; create a board in place; rename, archive and delete from a row.
  // =================================================================================================================
  await scenario('switcher', async () => {
    const fx = workspace({ name: 'Acme', boards: THREE })
    const { a, b: bId, g } = fx.ids
    const page = await fresh('/m8b-switch.html', fx.text)
    const { T, of, hush } = drive(page)

    await T('board-picker').click()
    t.eq(await B(page, 'options'), [[a, 'Alpha', true], [bId, 'Beta', false], [g, 'Gamma', false]], 'the switcher lists the boards in their order, the open one ticked')
    t.eq([await B(page, 'focus'), await B(page, 'count', 'board-search'), await T('board-picker').getAttribute('aria-expanded'), await B(page, 'visible', 'board-create-open'), await B(page, 'visible', 'boards-manage')], [['board-option', a], 0, 'true', true, true], 'the focus starts on the open board; a few boards need no search field; "Create board" and "Manage boards" are at the foot')
    await of(bId, 'board-option').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Beta', picker: true, title: 'Beta · Acme' }, 'a click on a board opens it, and the page title follows')
    t.eq([await log(page), (await B(page, 'ui')).boardId, await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [[], bId, 0, 'board-picker'], 'switching writes nothing to the workspace: it is remembered by the interface; the switcher closed, the focus is on its button')

    // by keyboard alone
    await page.keyboard.press('Enter')
    t.eq(await B(page, 'focus'), ['board-option', bId], 'keyboard: Enter on the button opens the switcher with the focus on the open board')
    await page.keyboard.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['board-option', g], 'ArrowDown goes to the next board (not to the "⋯" of the row)')
    await page.keyboard.press('ArrowDown')
    t.eq((await B(page, 'focus'))[0], 'board-create-open', 'and from the last board to "Create board"')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma', picker: true, title: 'Gamma · Acme' }, 'Enter opens the board the focus is on')
    t.eq([await log(page), (await B(page, 'focus'))[0]], [[], 'board-picker'], 'with no transaction, and the focus back on the button')

    // create a board, by keyboard
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowUp')
    t.eq((await B(page, 'focus'))[0], 'board-create-open', 'End and ArrowUp reach "Create board"')
    await page.keyboard.press('Enter')
    t.eq([(await B(page, 'focus'))[0], await T('board-create-starter').isChecked(), await B(page, 'count', 'board-create-open')], ['board-create-name', true, 0], '"Create board" turns into a form in place: the name has the focus, the starter lists are ticked')
    await page.keyboard.type('Delta')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Delta', picker: true, title: 'Delta · Acme' }, 'Enter creates the board and opens it')
    const model = await B(page, 'model')
    const delta = model.open[3][0]
    t.eq([await log(page), model.open.map((x) => x[1]), await inPage(page, (id) => window.planfile.store.children(id, 'list').map((l) => l.name), delta)], [['local:Create board'], ['Alpha', 'Beta', 'Gamma', 'Delta'], ['To do', 'Doing', 'Done']], 'one transaction, "Create board": the board is last in the row and starts with To do, Doing and Done')
    t.eq([await writes(page), await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [1, 0, 'board-picker'], 'saved once; the switcher closed with the focus on its button')

    // with the pointer, without the starter lists; and Cancel
    await T('board-picker').click()
    await T('board-create-open').click()
    await T('board-create-cancel').click()
    t.eq([await B(page, 'count', 'board-create'), (await B(page, 'focus'))[0], await log(page)], [0, 'board-create-open', []], 'Cancel folds the form away again and changes nothing')
    await T('board-create-open').click()
    await T('board-create-name').fill('Epsilon')
    await T('board-create-starter').click()
    await T('board-create-submit').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Epsilon', picker: true, title: 'Epsilon · Acme' }, 'the button creates it too')
    const eps = (await B(page, 'model')).open[4][0]
    t.eq([await log(page), await B(page, 'holds', eps)], [['local:Create board'], [0, 0, 0]], 'without the tick the board starts empty')

    // a row's "⋯": rename in place
    await T('board-picker').click()
    t.eq(await B(page, 'count', 'board-actions'), 5, 'every row has its own actions, folded away')
    await of(bId, 'board-option-menu').click()
    t.eq([await of(bId, 'board-actions').locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('data-test'))), await B(page, 'focus'), await of(bId, 'board-option-menu').getAttribute('aria-expanded')], [['board-rename', 'board-ticks', 'board-archive', 'board-delete'], ['board-rename', bId], 'true'], 'the "⋯" of a row unfolds Rename, the checkbox, Archive and Delete under it, with the focus on the first')
    await of(bId, 'board-rename').click()
    t.eq([await B(page, 'focus'), await T('board-option-input').inputValue()], [['board-option-input', bId], 'Beta'], 'Rename puts a field in place of the row, holding the name')
    await page.keyboard.type('Beta two')
    await page.keyboard.press('Enter')
    await until(page, (id) => window.__b.options().some((o) => o[0] === id && o[1] === 'Beta two'), bId)
    t.eq([await log(page), (await B(page, 'options'))[1], await B(page, 'focus'), await B(page, 'count', 'board-menu')], [['local:Rename board'], [bId, 'Beta two', false], ['board-option', bId], 1], 'Enter renames it in one transaction; the row is back with the focus, the switcher stays open')
    await of(bId, 'board-option-menu').click()
    await of(bId, 'board-rename').click()
    await page.keyboard.type('Dropped')
    await page.keyboard.press('Escape')
    t.eq([await log(page), (await B(page, 'options'))[1][1], await B(page, 'focus'), await B(page, 'count', 'board-menu')], [[], 'Beta two', ['board-option', bId], 1], 'Escape drops the edit and nothing else')

    // by keyboard: archive from the row
    await writes(page) // the rename is saved; what is counted from here is the archiving alone
    await page.keyboard.press('ArrowRight')
    t.eq(await B(page, 'focus'), ['board-option-menu', bId], 'keyboard: ArrowRight steps from a board to its "⋯"')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['board-archive', bId], 'Enter unfolds the actions, the arrows walk them')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.options().length === 4)
    t.eq([await log(page), (await B(page, 'model')).old, await B(page, 'toasts'), await B(page, 'count', 'board-menu')], [['local:Archive board'], [[bId, 'Beta two']], ['Archived “Beta two”, with everything on it. Undo opens it again.'], 1], 'Enter archives the board in one transaction; a toast says so and offers Undo; the switcher stays open')
    t.eq([(await B(page, 'focus'))[0], await B(page, 'holds', bId), await writes(page)], ['board-option', [1, 1, 1], 1], 'the focus moved to a board that is still there; the archived board keeps what it holds; saved once')
    await T('toast-action').click()
    await until(page, () => window.__b.model().old.length === 0)
    t.eq([await log(page), (await B(page, 'model')).open.map((x) => x[1])], [['undo:Archive board'], ['Alpha', 'Beta two', 'Gamma', 'Delta', 'Epsilon']], '"Undo" in the toast opens it again, at its place')
    // (A press on a toast is no press outside the switcher: tests/browser/m8-shell.test.mjs.)
    const relisted = await until(page, (id) => window.__b.options().some((o) => o[0] === id), bId)
    t.eq([await B(page, 'count', 'board-menu'), relisted, (await B(page, 'options')).map((o) => o[1]), (await B(page, 'focus'))[0]], [1, true, ['Alpha', 'Beta two', 'Gamma', 'Delta', 'Epsilon'], 'board-option'], 'the switcher is still open after that press, the board is back in its rows, and the focus is on a row again')
    await writes(page)

    // delete from the row, and undo
    await hush()
    t.eq([await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [1, 'board-option'], 'nor does closing the toasts close the switcher, or take the focus from its rows')
    await of(a, 'board-option-menu').click()
    await of(a, 'board-delete').click()
    await until(page, () => window.__b.options().length === 4)
    const gone = await inPage(page, (id) => {
      const s = window.planfile.store
      const dead = s.list('list', { deleted: true }).filter((l) => l.board === id && l.deleted)
      return [s.get(id) === undefined, dead.length, s.list('card', { deleted: true }).filter((c) => c.deleted && dead.some((l) => l.id === c.list)).length]
    }, a)
    t.eq([await log(page), gone, await B(page, 'toasts')], [['local:Delete board'], [true, 2, 3], ['Deleted “Alpha” with its 2 lists and 3 cards. Undo brings it all back.']], 'Delete takes the board with its lists and cards in one transaction, without asking; the toast says what went and that Undo brings it back')
    t.eq(await writes(page), 1, 'saved once')
    await T('toast-action').click()
    await until(page, (id) => !!window.planfile.store.get(id), a)
    t.eq([await log(page), await B(page, 'holds', a), (await B(page, 'model')).open[0]], [['undo:Delete board'], [2, 3, 2], [a, 'Alpha']], 'Undo brings back the board, its lists, cards and checklist items, in one step')
    const listed = await until(page, (id) => window.__b.options().some((o) => o[0] === id), a)
    t.eq([await B(page, 'count', 'board-menu'), listed, (await B(page, 'options')).map((o) => o[1])], [1, true, ['Alpha', 'Beta two', 'Gamma', 'Delta', 'Epsilon']], 'and the switcher, still open, shows it in its rows again')

    // changes from elsewhere while the switcher is open: a switcher opened afresh
    await hush()
    await page.keyboard.press('Escape')
    await T('board-picker').click()
    await elsewhere(page, ['update', g, { name: 'Gamma elsewhere' }])
    await until(page, (id) => window.__b.options().some((o) => o[0] === id && o[1] === 'Gamma elsewhere'), g)
    t.eq([(await B(page, 'options')).find((o) => o[0] === g)[1], await B(page, 'count', 'board-menu'), await B(page, 'focus')], ['Gamma elsewhere', 1, ['board-option', eps]], 'a board renamed elsewhere is renamed in the open switcher, which keeps its focus')
    await of(g, 'board-option-menu').click()
    await elsewhere(page, ['remove', g])
    await until(page, () => window.__b.options().length === 4)
    t.eq([(await B(page, 'options')).map((o) => o[1]), await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [['Alpha', 'Beta two', 'Delta', 'Epsilon'], 1, 'board-option'], 'a board deleted elsewhere while its actions are unfolded leaves the list; the focus goes to a board that is there')
    await of(delta, 'board-option-menu').click()
    await of(delta, 'board-rename').click()
    await page.keyboard.type('Half typed')
    await log(page)
    await elsewhere(page, ['remove', delta])
    await until(page, () => window.__b.count('board-option-input') === 0)
    t.eq([await B(page, 'count', 'board-option-input'), await log(page), await B(page, 'count', 'board-menu'), (await B(page, 'model')).open.map((x) => x[1])], [0, ['local:elsewhere'], 1, ['Alpha', 'Beta two', 'Epsilon']], 'the board being renamed is deleted elsewhere: its field closes quietly, and nothing is written for it')

    // hostile and very long names
    await elsewhere(page, ['create', 'board', { name: HOSTILE }], ['create', 'board', { name: LONG }])
    await until(page, () => window.__b.options().length === 5)
    await still(page, 'board-menu')
    const shown = await inPage(page, () => {
      const pop = document.querySelector('[data-test="board-menu"]')
      const r = pop.getBoundingClientRect()
      return [pop.querySelectorAll('img, b').length, window.__x, r.width <= 320, pop.scrollWidth <= pop.clientWidth, Array.from(pop.querySelectorAll('[data-test="board-option-menu"]')).every((el) => el.getBoundingClientRect().right <= r.right)]
    })
    t.eq([(await B(page, 'options')).slice(3).map((o) => o[1]), shown], [[HOSTILE, LONG], [0, undefined, true, true, true]], 'markup in a board name is shown as text, and a name of one very long word is cut short: the switcher keeps its width and every "⋯" stays in it')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'board-menu'), (await B(page, 'focus'))[0]], [0, 'board-picker'], 'rule 11: Escape closes the switcher and returns the focus to its button')
  })

  // =================================================================================================================
  // More than eight boards: the switcher gets a search field.
  // =================================================================================================================
  await scenario('switcher search', async () => {
    const names = ['Website', 'Mobile app', 'Hiring plan', 'Office move', 'Planning', 'Interviews', 'Brand', 'Support', 'Budget', 'Onboarding']
    const fx = workspace({ name: 'Acme', boards: Object.fromEntries(names.map((name, i) => ['n' + i, [name, [1]]])) })
    const page = await fresh('/m8b-search.html', fx.text, { link: false })
    const { T } = drive(page)
    await T('board-picker').click()
    t.eq([(await B(page, 'focus'))[0], (await B(page, 'options')).length], ['board-search', 10], 'with more than eight boards the switcher opens on a search field, above all the boards')
    await page.keyboard.type('PLAN')
    t.eq((await B(page, 'options')).map((o) => o[1]), ['Hiring plan', 'Planning'], 'typing narrows the list to the names that hold the text, whatever the case')
    await page.keyboard.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['board-option', fx.ids.n2], 'ArrowDown steps from the field into the list')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('zzz')
    t.eq([(await B(page, 'options')).length, await B(page, 'visible', 'board-none'), await B(page, 'text', 'board-none'), await B(page, 'visible', 'board-create-open')], [0, true, 'No board has that in its name.', true], 'a text no name holds says so in plain words; "Create board" is still there')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('budg')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Budget', picker: true, title: 'Budget · Acme' }, 'Enter in the field opens the first board that is left')
    t.eq([await log(page), await B(page, 'count', 'board-menu')], [[], 0], 'without a transaction')
    await T('board-picker').click()
    t.eq([await T('board-search').inputValue(), (await B(page, 'options')).find((o) => o[2])[1]], ['', 'Budget'], 'opened again, the switcher starts with an empty field and the open board ticked')
  })

  // =================================================================================================================
  // "Manage boards": counts, rename, describe, reorder (buttons, keys, drag), archive, restore, delete, create.
  // =================================================================================================================
  await scenario('manage boards', async () => {
    const fx = workspace({ name: 'Acme', boards: { ...THREE, d: ['Delta', [1, 1]], o: ['Old one', [2], { archived: true }] } })
    const { a, b: bId, g, d, o } = fx.ids
    const page = await fresh('/m8b-manage.html', fx.text)
    const { T, of, center, drag, hush } = drive(page)
    const order = async () => (await B(page, 'model')).open.map((x) => x[1])
    const shownOrder = async () => (await B(page, 'rows', 'boards-list')).map((x) => x[1])

    await T('app-menu').click()
    await T('menu-boards').click()
    t.eq([await B(page, 'count', 'boards-sheet'), await T('boards-sheet').getAttribute('aria-label'), await inPage(page, () => document.querySelector('[data-test="boards-sheet"]').contains(document.activeElement)), await B(page, 'text', 'boards-workspace')], [1, 'Boards', true, 'Acme'], '"Boards…" in the "⋯" menu opens the sheet, with the focus in it and the workspace named')
    t.eq(await B(page, 'rows', 'boards-list'), [[a, 'Alpha', '2 lists, 3 cards'], [bId, 'Beta', '1 list, 1 card'], [g, 'Gamma', '3 lists, 0 cards'], [d, 'Delta', '2 lists, 2 cards']], 'every open board is a row, with its lists and cards counted')
    t.eq([await B(page, 'rows', 'boards-archived'), await T('board-row-shown').evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => el.closest('[data-id]').getAttribute('data-id')))], [[[o, 'Old one', '1 list, 2 cards']], [a]], 'archived boards have their own part; the board on screen is marked')
    await page.keyboard.press('Shift+Tab')
    const inside = [await inPage(page, () => document.querySelector('[data-test="boards-sheet"]').contains(document.activeElement))]
    await page.keyboard.press('Tab')
    inside.push(await inPage(page, () => document.querySelector('[data-test="boards-sheet"]').contains(document.activeElement)), (await B(page, 'focus'))[0])
    t.eq(inside, [true, true, 'boards-new'], 'rule 11: Tab stays in the sheet, from its last control round to its first')

    // rename in place
    await of(bId, 'board-row-name').click()
    t.eq([await B(page, 'focus'), await T('board-row-input').inputValue()], [['board-row-input', bId], 'Beta'], 'a click on a name puts a field in its place')
    await page.keyboard.type('Beta 2')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.rows('boards-list')[1][1] === 'Beta 2')
    t.eq([await log(page), (await B(page, 'rows', 'boards-list'))[1], await B(page, 'focus')], [['local:Rename board'], [bId, 'Beta 2', '1 list, 1 card'], ['board-row-name', bId]], 'Enter renames the board in one transaction, and the focus is back on the name')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Dropped')
    await page.keyboard.press('Escape')
    t.eq([await log(page), await B(page, 'count', 'boards-sheet'), await B(page, 'focus'), (await B(page, 'rows', 'boards-list'))[1][1]], [[], 1, ['board-row-name', bId], 'Beta 2'], 'keyboard: Enter on a name edits it; Escape drops the edit and leaves the sheet open')

    // describe
    await of(a, 'board-row-desc').click()
    await page.keyboard.type('Plain <b>text</b>')
    await until(page, (id) => window.planfile.store.get(id).desc === 'Plain <b>text</b>', a)
    await until(page, () => window.__b.text('board-desc') === 'Plain <b>text</b>')
    const typed = await log(page)
    t.eq([typed.length, typed.filter((x) => x !== 'local:Edit board description'), await inPage(page, (id) => window.planfile.store.get(id).desc, a), await B(page, 'text', 'board-desc')], [17, [], 'Plain <b>text</b>', 'Plain <b>text</b>'], 'typing in the description writes it as plain text, key by key; the top bar shows it')
    await page.keyboard.press('Alt+ArrowDown')
    t.eq([await log(page), await order()], [[], ['Alpha', 'Beta 2', 'Gamma', 'Delta']], 'in a text field Alt+ArrowDown belongs to the field: the board stays where it is')
    await writes(page)
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'boards-sheet'), (await B(page, 'focus'))[0]], [0, 'app-menu'], 'rule 11: Escape closes the sheet and returns the focus to the button that opened it')
    await T('undo').click()
    await until(page, (id) => window.planfile.store.get(id).desc === undefined, a)
    await until(page, () => !window.__b.visible('board-desc'))
    t.eq([await log(page), await B(page, 'visible', 'board-desc')], [['undo:Edit board description'], false], 'the whole description is one undo step')
    await T('redo').click()
    await until(page, (id) => window.planfile.store.get(id).desc !== undefined, a)
    await log(page)
    await writes(page)

    // reorder with the buttons (this time the sheet is opened from the switcher's foot)
    await hush()
    await T('board-picker').click()
    await T('boards-manage').click()
    t.eq([await B(page, 'count', 'boards-sheet'), await B(page, 'count', 'board-menu'), await of(a, 'board-row-desc').inputValue()], [1, 0, 'Plain <b>text</b>'], '"Manage boards" at the foot of the switcher opens the same sheet; the description is in its field')
    t.eq([await of(a, 'board-row-up').isDisabled(), await of(a, 'board-row-down').isDisabled(), await of(d, 'board-row-up').isDisabled(), await of(d, 'board-row-down').isDisabled()], [true, false, false, true], 'the first board cannot go up, the last cannot go down')
    await of(a, 'board-row-down').click()
    await until(page, () => window.__b.rows('boards-list')[0][1] === 'Beta 2')
    t.eq([await log(page), await order(), await shownOrder(), await B(page, 'focus'), await B(page, 'text', 'boards-live')], [['local:Move board'], ['Beta 2', 'Alpha', 'Gamma', 'Delta'], ['Beta 2', 'Alpha', 'Gamma', 'Delta'], ['board-row-down', a], 'Alpha moved to place 2 of 4.'], 'the arrow button moves the board one place in one transaction; the focus stays on it, and the move is announced')
    t.eq(await writes(page), 1, 'saved once')

    // Alt+arrows
    await of(a, 'board-grip').focus()
    await page.keyboard.press('Alt+ArrowUp')
    await until(page, () => window.__b.rows('boards-list')[0][1] === 'Alpha')
    t.eq([await log(page), await order(), await B(page, 'focus')], [['local:Move board'], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], ['board-grip', a]], 'keyboard: Alt+ArrowUp moves the board of the row the focus is in, and the focus stays')
    await page.keyboard.press('Alt+ArrowUp')
    t.eq([await log(page), await order()], [[], ['Alpha', 'Beta 2', 'Gamma', 'Delta']], 'at the top there is nowhere to go: no transaction')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Alt+ArrowDown')
    await until(page, () => window.__b.rows('boards-list')[3][1] === 'Alpha')
    t.eq([await log(page), await order(), await B(page, 'focus')], [['local:Move board', 'local:Move board', 'local:Move board'], ['Beta 2', 'Gamma', 'Delta', 'Alpha'], ['board-grip', a]], 'Alt+ArrowDown three times: three steps down, one transaction each')

    // drag
    await writes(page) // the moves by keyboard are saved; what is counted from here is the drag alone
    const top = await center(of(bId, 'board-grip'))
    await drag(await center(of(a, 'board-grip')), { x: top.x, y: top.box.y + 2 })
    await until(page, () => window.__b.rows('boards-list')[0][1] === 'Alpha')
    t.eq([await log(page), await order(), await shownOrder()], [['local:Move board'], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], ['Alpha', 'Beta 2', 'Gamma', 'Delta']], 'dragging a row by its grip to the top moves the board there: one transaction at the drop')
    t.eq(await writes(page), 1, 'saved once')
    const from = await center(of(g, 'board-grip'))
    let mid = null
    await drag(from, { x: from.x, y: from.y + 150 }, async () => {
      mid = [await shownOrder(), await of(g, 'board-row').getAttribute('data-dragging')]
      await page.keyboard.press('Escape')
    })
    t.eq([mid, await log(page), await order(), await shownOrder(), await B(page, 'count', 'boards-sheet')], [[['Alpha', 'Beta 2', 'Delta', 'Gamma'], ''], [], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], 1], 'the row follows the pointer while it is dragged; Escape puts it back: no transaction, and the sheet stays open')
    await drag(from, { x: from.x, y: from.y + 8 })
    t.eq([await log(page), await shownOrder()], [[], ['Alpha', 'Beta 2', 'Gamma', 'Delta']], 'a drop where the row came from makes no transaction')
    const [spare] = await elsewhere(page, ['create', 'board', { name: 'Spare' }])
    await until(page, () => window.__b.rows('boards-list').length === 5)
    await log(page)
    const held = await center(of(spare, 'board-grip'))
    await drag(held, { x: held.x, y: held.y - 120 }, async () => {
      await elsewhere(page, ['remove', spare])
      await until(page, () => window.__b.rows('boards-list').length === 4)
    })
    t.eq([await log(page), await shownOrder(), await B(page, 'count', 'boards-sheet')], [['local:elsewhere'], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], 1], 'the board being dragged is deleted elsewhere: its row goes, the drag ends, and letting go writes nothing')
    const low = await center(of(d, 'board-row'))
    await drag(await center(of(g, 'board-grip')), { x: from.x, y: low.box.y + low.box.height - 4 })
    await until(page, () => window.__b.rows('boards-list')[3][1] === 'Gamma')
    await of(g, 'board-row-up').click()
    await until(page, () => window.__b.rows('boards-list')[2][1] === 'Gamma')
    t.eq([await log(page), await order()], [['local:Move board', 'local:Move board'], ['Alpha', 'Beta 2', 'Gamma', 'Delta']], 'and the next drag works as before (the board is then moved back with its arrow)')
    await writes(page)

    // archive and restore
    await of(g, 'board-row-archive').click()
    await until(page, () => window.__b.rows('boards-archived').length === 2)
    t.eq([await log(page), await shownOrder(), (await B(page, 'rows', 'boards-archived')).map((x) => x[1]), await B(page, 'toasts')], [['local:Archive board'], ['Alpha', 'Beta 2', 'Delta'], ['Gamma', 'Old one'], ['Archived “Gamma”, with everything on it. Undo opens it again.']], 'Archive moves the board to the archived part in one transaction, and a toast offers Undo')
    t.eq(await B(page, 'focus'), ['board-row-archive', d], 'the focus goes to the same button of the row that took its place')
    await of(g, 'board-row-restore').click()
    await until(page, () => window.__b.rows('boards-archived').length === 1)
    t.eq([await log(page), await shownOrder(), await B(page, 'holds', g)], [['local:Restore board'], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], [3, 0, 0]], 'Restore opens it again at its old place, in one transaction')

    // delete, and how Undo brings a board back
    await hush()
    await of(bId, 'board-row-delete').click()
    await until(page, () => window.__b.rows('boards-list').length === 3)
    t.eq([await log(page), await B(page, 'toasts'), await inPage(page, (id) => window.planfile.store.get(id) === undefined, bId), await B(page, 'count', 'boards-sheet')], [['local:Delete board'], ['Deleted “Beta 2” with its 1 list and 1 card. Undo brings it all back.'], true, 1], 'Delete takes the board with everything on it in one transaction, without asking; the toast says so in plain words')
    await T('toast-action').click()
    await until(page, () => window.__b.rows('boards-list').length === 4)
    t.eq([await log(page), await B(page, 'rows', 'boards-list').then((rows) => rows[1]), await B(page, 'holds', bId)], [['undo:Delete board'], [bId, 'Beta 2', '1 list, 1 card'], [1, 1, 1]], '"Undo" in the toast (reachable above the sheet) brings it all back in one step')
    // The toast's Undo is the store's undo, as in every other module: it takes back the newest step, so the toast
    // goes when another step is made here. The board is not lost: Ctrl+Z walks back to it, step by step.
    await hush()
    await of(bId, 'board-row-delete').click()
    await until(page, () => window.__b.rows('boards-list').length === 3)
    t.eq(await B(page, 'count', 'toast-action'), 1, 'deleted again: the toast with Undo is up')
    await of(g, 'board-row-down').click()
    await until(page, () => window.__b.rows('boards-list')[2][1] === 'Gamma')
    t.eq([await B(page, 'toasts'), await B(page, 'count', 'toast-action')], [[], 0], 'another step made here (a board moved): the toast went with it, since its Undo would now take back the move, not the deletion')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await until(page, () => window.__b.rows('boards-list').length === 4)
    t.eq([await log(page), await B(page, 'holds', bId), await shownOrder(), await B(page, 'toasts').then((said) => said.filter((x) => !x.startsWith('Undone: ')))], [['local:Delete board', 'local:Move board', 'undo:Move board', 'undo:Delete board'], [1, 1, 1], ['Alpha', 'Beta 2', 'Gamma', 'Delta'], []], 'Ctrl+Z twice, with the sheet open: the move is undone, then the deletion; no step of its own was made to bring the board back')
    await hush()
    await of(o, 'board-row-delete').focus()
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.rows('boards-archived').length === 0)
    t.eq([await log(page), await B(page, 'visible', 'boards-archived'), await inPage(page, () => document.querySelector('[data-test="boards-sheet"]').contains(document.activeElement))], [['local:Delete board'], false, true], 'keyboard: Enter on Delete deletes an archived board too; with none left the archived part is gone, and the focus stays in the sheet')
    await T('toast-action').click()
    await until(page, () => window.__b.rows('boards-archived').length === 1)
    t.eq([await log(page), await B(page, 'rows', 'boards-archived')], [['undo:Delete board'], [[o, 'Old one', '1 list, 2 cards']]], 'and comes back archived')

    // changes from elsewhere while the sheet is open
    await elsewhere(page, ['update', g, { name: 'Gamma elsewhere' }], ['create', 'card', { list: await inPage(page, (id) => window.planfile.store.children(id, 'list')[0].id, g), title: 'From elsewhere' }])
    await until(page, () => window.__b.rows('boards-list')[2][1] === 'Gamma elsewhere')
    t.eq((await B(page, 'rows', 'boards-list'))[2], [g, 'Gamma elsewhere', '3 lists, 1 card'], 'a board renamed and filled elsewhere shows its new name and count in the open sheet')
    await of(d, 'board-row-desc').click()
    await page.keyboard.type('Mine')
    await elsewhere(page, ['update', d, { name: 'Delta again' }])
    await until(page, () => window.__b.rows('boards-list')[3][1] === 'Delta again')
    t.eq([await of(d, 'board-row-desc').inputValue(), await B(page, 'focus')], ['Mine', ['board-row-desc', d]], 'the field being typed in keeps its text and the focus while its board changes elsewhere')
    await of(d, 'board-row-name').click()
    await page.keyboard.type('Half typed')
    await log(page)
    await elsewhere(page, ['remove', d])
    await until(page, () => window.__b.rows('boards-list').length === 3)
    t.eq([await B(page, 'count', 'board-row-input'), await log(page), await B(page, 'count', 'boards-sheet')], [0, ['local:elsewhere'], 1], 'the board being renamed is deleted elsewhere: its row goes, the field closes quietly, nothing is written for it')

    // create
    await T('boards-new').click()
    t.eq([(await B(page, 'focus'))[0], await B(page, 'visible', 'boards-new')], ['board-create-name', false], '"New board" opens the same form in the sheet')
    await page.keyboard.type('Zeta')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.rows('boards-list').length === 4)
    const zeta = (await B(page, 'model')).open[3][0]
    t.eq([await log(page), (await B(page, 'rows', 'boards-list'))[3], await B(page, 'focus'), await B(page, 'visible', 'boards-new')], [['local:Create board'], [zeta, 'Zeta', '3 lists, 0 cards'], ['board-row-name', zeta], true], 'Enter creates the board in one transaction: its row is there with the focus')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Zeta', picker: true, title: 'Zeta · Acme' }, 'and the new board is the one on screen')

    // the board on screen is archived here: the screen moves on, and Undo comes back to it
    await hush()
    await of(zeta, 'board-row-archive').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma elsewhere', picker: true, title: 'Gamma elsewhere · Acme' }, 'archiving the board on screen moves the screen to its neighbour')
    t.eq([await log(page), await B(page, 'toasts'), await T('board-row-shown').evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => el.closest('[data-id]').getAttribute('data-id')))], [['local:Archive board'], ['Archived “Zeta”, with everything on it. Undo opens it again.'], [g]], 'one transaction and one toast; the mark of the board on screen moved with it')
    await T('toast-action').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Zeta', picker: true, title: 'Zeta · Acme' }, 'Undo opens it again and puts it back on screen')
    t.eq(await log(page), ['undo:Archive board'], 'in one step')

    // hostile text
    await elsewhere(page, ['create', 'board', { name: HOSTILE, desc: HOSTILE + '\nsecond line' }])
    await until(page, () => window.__b.rows('boards-list').length === 5)
    const last = (await B(page, 'rows', 'boards-list'))[4]
    t.eq([last[1], await of(last[0], 'board-row-desc').inputValue(), await inPage(page, () => [document.querySelectorAll('[data-test="boards-sheet"] img, [data-test="boards-sheet"] b').length, window.__x])], [HOSTILE, HOSTILE + '\nsecond line', [0, undefined]], 'markup in a name or a description is shown as the text it is')
    await T('boards-close').click()
    t.eq([await B(page, 'count', 'boards-sheet'), (await B(page, 'focus'))[0]], [0, 'board-picker'], 'the close button closes the sheet; the focus returns to where it was opened')
  })

  // =================================================================================================================
  // The open board goes away: the screen moves to the next one and says so; with none left, the empty state offers
  // the archived boards.
  // =================================================================================================================
  await scenario('the open board goes away', async () => {
    const fx = workspace({ name: 'Acme', boards: THREE })
    const { a, b: bId, g } = fx.ids
    const page = await fresh('/m8b-gone.html', fx.text, { link: false })
    const { T, of, hush } = drive(page)

    await elsewhere(page, ['update', a, { archived: true }])
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Beta', picker: true, title: 'Beta · Acme' }, 'the board on screen is archived elsewhere: the screen moves to the next board')
    t.eq([await B(page, 'toasts'), (await B(page, 'ui')).boardId], [['“Alpha” was archived. Showing “Beta” instead.'], bId], 'a toast says what happened, and the interface remembers the new board')
    await elsewhere(page, ['remove', bId])
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma', picker: true, title: 'Gamma · Acme' }, 'the board on screen is deleted elsewhere: the screen moves on again')
    t.eq(await B(page, 'toasts'), ['“Beta” was deleted. Showing “Gamma” instead.'], 'and the toast is about this one now')
    await elsewhere(page, ['update', a, { archived: false }])
    await page.waitForTimeout(150)
    t.eq((await B(page, 'top')).board, 'Gamma', 'a board that comes back elsewhere does not pull the screen away')
    await elsewhere(page, ['update', g, { archived: true }])
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Alpha', picker: true, title: 'Alpha · Acme' }, 'with no board after it, the screen moves to the one before')
    await elsewhere(page, ['update', g, { archived: false }])

    // done here, from the switcher: the toast is the one with Undo
    await hush()
    await log(page)
    await T('board-picker').click()
    await of(a, 'board-option-menu').click()
    await of(a, 'board-archive').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma', picker: true, title: 'Gamma · Acme' }, 'archiving the open board from the switcher moves the screen to the next board')
    t.eq(await B(page, 'toasts'), ['Archived “Alpha”, with everything on it. Undo opens it again.'], 'with one toast, the one that offers Undo')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+z')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Alpha', picker: true, title: 'Alpha · Acme' }, 'Ctrl+Z undoes it, and the screen is back on the board')
    t.eq([await log(page), await B(page, 'toasts')], [['local:Archive board', 'undo:Archive board'], ['Undone: Archive board']], 'the toast that offered Undo is gone: its step was undone already')
    await page.keyboard.press('Control+Shift+z')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma', picker: true, title: 'Gamma · Acme' }, 'redo archives it again and the screen moves on, without a second toast')
    t.eq(await B(page, 'toasts'), ['Redone: Archive board'], 'the toast of the redo is the only one')

    // the last board goes: the empty state, with the archived boards to bring back
    await hush()
    await elsewhere(page, ['update', g, { archived: true }])
    await see(page, 'top', [], { brand: 'Acme', workspace: null, board: null, picker: false, title: 'Acme' }, 'the last open board is archived: the top bar shows the workspace alone, and the page title is its name')
    t.eq([await B(page, 'toasts'), await B(page, 'visible', 'empty-state'), await T('empty-state').locator('h2').textContent()], [['“Gamma” was archived. No board is open now.'], true, 'Create a board'], 'the toast says that no board is open; the empty state offers a new one')
    t.eq(await T('empty-row').evaluateAll((els) => els.map((el) => [el.getAttribute('data-id'), el.querySelector('[data-test="empty-name"]').textContent])), [[a, 'Alpha'], [g, 'Gamma']], 'and lists the archived boards, each with Restore')
    await log(page)
    await of(g, 'empty-restore').click()
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Gamma', picker: true, title: 'Gamma · Acme' }, 'Restore opens the board again and shows it')
    t.eq([await log(page), await B(page, 'visible', 'empty-state')], [['local:Restore board'], false], 'one transaction')

    // by keyboard: restore from the empty state
    await elsewhere(page, ['update', g, { archived: true }])
    await until(page, () => window.__b.visible('empty-state'))
    await T('first-board-create').focus()
    for (let i = 0; i < 3 && (await B(page, 'focus'))[0] !== 'empty-restore'; i++) await page.keyboard.press('Tab')
    t.eq(await B(page, 'focus'), ['empty-restore', a], 'keyboard: Tab goes on from the form to the first archived board')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Alpha', picker: true, title: 'Alpha · Acme' }, 'Enter restores and opens it')
    await log(page)

    // many archived boards: the first six, and the way to the rest
    await elsewhere(page, ['update', a, { archived: true }], ...[0, 1, 2, 3, 4, 5].map((i) => ['create', 'board', { name: 'Shelved ' + i, archived: true }]))
    await until(page, () => window.__b.count('empty-row') === 6)
    t.eq([await B(page, 'count', 'empty-row'), await T('empty-archived').locator('h3').textContent(), await B(page, 'visible', 'empty-manage')], [6, '8 archived boards', true], 'of many archived boards the empty state lists six and leads to the rest')
    await T('empty-manage').click()
    t.eq([await B(page, 'count', 'boards-sheet'), (await B(page, 'rows', 'boards-archived')).length, await B(page, 'visible', 'boards-none')], [1, 8, true], 'in "Manage boards", which says that no board is open')
    await page.keyboard.press('Escape')

    // deleted, with nothing archived: the first-board state
    const solo = workspace({ boards: { s: ['Solo', [1]] } })
    const p2 = await fresh('/m8b-solo.html', solo.text, { link: false })
    await elsewhere(p2, ['remove', solo.ids.s])
    await see(p2, 'top', [], { brand: 'Planfile', workspace: null, board: null, picker: false, title: 'Planfile' }, 'the only board is deleted elsewhere: the unnamed workspace reads "Planfile", in the bar and in the title')
    t.eq([await B(p2, 'toasts'), await p2.locator(q('empty-state') + ' h2').textContent(), await B(p2, 'count', 'empty-archived')], [['“Solo” was deleted. No board is open now.'], 'Create your first board', 0], 'the empty state is the first-board one, with no archived boards to offer')
    await p2.locator(q('undo')).click()
    await see(p2, 'top', [], { brand: null, workspace: 'Planfile', board: 'Solo', picker: true, title: 'Solo · Planfile' }, 'undo brings the board back on screen')
    t.eq(await B(p2, 'toasts'), ['Undone: elsewhere'], 'with the toast of the undo alone')

    // the interface state names a board that is gone: the first board is shown, quietly
    await inPage(p2, () => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('planfile:ui:'))
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), boardId: 'b_gone' }))
    })
    const p3 = await open(p2.context(), '/m8b-solo.html')
    await see(p3, 'top', [], { brand: null, workspace: 'Planfile', board: 'Solo', picker: true, title: 'Solo · Planfile' }, 'a remembered board that no longer exists falls back to the first board')
    t.eq(await B(p3, 'toasts'), [], 'without a toast')
  })

  // =================================================================================================================
  // The "⋯" menu: groups under quiet headings, the version last.
  // =================================================================================================================
  await scenario('the "⋯" menu', async () => {
    const fx = workspace({ name: 'Acme', boards: THREE })
    const page = await fresh('/m8b-menu.html', fx.text, { link: false })
    const { T } = drive(page)
    await T('app-menu').focus()
    await page.keyboard.press('Enter')
    const menu = await inPage(page, () => {
      const box = document.querySelector('[data-test="app-menu-list"]')
      return { rows: Array.from(box.querySelectorAll('button')).map((x) => x.getAttribute('data-test')), last: box.lastElementChild.getAttribute('data-test'), version: box.lastElementChild.textContent, want: 'Planfile ' + window.planfile.version + ' · build ' + window.planfile.build.split('+').pop() }
    })
    t.eq(menu.rows, ['menu-boards', 'menu-timeline', 'menu-archive', 'menu-file', 'menu-shortcuts', 'menu-settings'], 'the menu has six rows: what is done while working; the rest is in Settings, the last of them')
    t.eq([menu.last, menu.version, /^Planfile \d+\.\d+\.\d+ · build [0-9a-f]{12}$/.test(menu.version)], ['app-version', menu.want, true], 'the last line is the version and the build, quietly')
    t.eq((await B(page, 'focus'))[0], 'menu-boards', 'keyboard: Enter on "More" opens the menu with the focus on its first row')
    await page.keyboard.press('Enter')
    t.eq([await B(page, 'count', 'boards-sheet'), await B(page, 'count', 'app-menu-list')], [1, 0], 'Enter opens "Manage boards" and the menu is gone')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'boards-sheet'), (await B(page, 'focus'))[0]], [0, 'app-menu'], 'Escape closes it and the focus is back on "More"')

    // a renamed workspace reaches an open switcher from elsewhere
    await T('board-picker').click()
    await elsewhere(page, ['update', 'ws', { name: 'Renamed elsewhere' }])
    await see(page, 'text', ['workspace-row-name'], 'Renamed elsewhere', 'the open switcher shows a name that was changed elsewhere')
    await page.keyboard.press('Escape')
  })

  // =================================================================================================================
  // A read-only workspace: looking around works, switching works, nothing that writes is offered.
  // =================================================================================================================
  await scenario('read-only', async () => {
    const boards = { a: ['Alpha', [2, 1], { desc: 'What Alpha is for' }], b: ['Beta', [1]], o: ['Old one', [1], { archived: true }] }
    const fx = workspace({ name: 'Acme', boards, newer: true })
    const page = await fresh('/m8b-newer.html', fx.text, { link: false })
    const { T, of } = drive(page)
    const v0 = await inPage(page, () => [window.planfile.store.readonly, window.planfile.store.version])
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Alpha', picker: true, title: 'Alpha · Acme' }, 'a read-only workspace shows its names and has its title')
    t.eq([v0[0], await B(page, 'disabled', 'board-name'), await B(page, 'disabled', 'workspace-name')], [true, true, false], 'the board name cannot be edited; the switcher still opens')

    await T('workspace-name').click()
    t.eq([await B(page, 'options'), await B(page, 'count', 'workspace-rename'), await B(page, 'text', 'workspace-row-name'), await B(page, 'count', 'board-option-menu'), await B(page, 'count', 'board-create-open'), await B(page, 'text', 'boards-manage')], [[[fx.ids.a, 'Alpha', true], [fx.ids.b, 'Beta', false]], 0, 'Acme', 0, 0, 'All boards…'], 'the switcher lists the boards and names the workspace, and offers no rename, no row actions and no "Create board"')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    t.eq(await B(page, 'focus'), ['board-option', fx.ids.b], 'the arrows walk the boards')
    await page.keyboard.press('Enter')
    await see(page, 'top', [], { brand: null, workspace: 'Acme', board: 'Beta', picker: true, title: 'Beta · Acme' }, 'switching boards works in a read-only workspace')

    await T('board-picker').click()
    await T('boards-manage').click()
    t.eq([await B(page, 'rows', 'boards-list'), await B(page, 'rows', 'boards-archived'), await of(fx.ids.a, 'board-row-text').textContent()], [[[fx.ids.a, 'Alpha', '2 lists, 3 cards'], [fx.ids.b, 'Beta', '1 list, 1 card']], [[fx.ids.o, 'Old one', '1 list, 1 card']], 'What Alpha is for'], '"All boards" shows every board with its counts and its description')
    const offered = {}
    for (const name of ['board-grip', 'board-row-up', 'board-row-down', 'board-row-archive', 'board-row-restore', 'board-row-delete', 'board-row-desc', 'board-row-input', 'board-create']) offered[name] = await B(page, 'count', name)
    t.eq([Object.values(offered).every((n) => n === 0), await B(page, 'visible', 'boards-new'), await T('board-row-name').evaluateAll((els) => els.every((el) => el.tagName === 'SPAN'))], [true, false, true], 'and nothing that writes: no grip, no arrows, no archive, restore or delete, no fields, no "New board"; the names are plain text', JSON.stringify(offered))
    await T('boards-close').focus()
    await page.keyboard.press('Alt+ArrowDown')
    await page.keyboard.press('Escape')

    await T('app-menu').click()
    t.eq(await B(page, 'count', 'menu-boards'), 1, 'the "⋯" menu still leads to the boards')
    await page.keyboard.press('Escape')
    t.eq([await log(page), await inPage(page, () => window.planfile.store.version)], [[], v0[1]], 'none of it changed the workspace')

    // every board archived, read-only: the empty state has nothing to click
    const shelved = workspace({ name: 'Acme', boards: { o: ['Old one', [1], { archived: true }] }, newer: true })
    const p2 = await fresh('/m8b-newer-empty.html', shelved.text, { link: false })
    await see(p2, 'top', [], { brand: 'Acme', workspace: null, board: null, picker: false, title: 'Acme' }, 'read-only with every board archived: the workspace alone')
    t.eq([await p2.locator(q('empty-state') + ' h2').textContent(), await B(p2, 'count', 'empty-restore'), await B(p2, 'count', 'first-board-create'), await p2.locator(q('empty-state') + ' button').count()], ['No open boards', 0, 0, 0], 'the empty state says so and offers neither a new board nor a restore')
  })

  // =================================================================================================================
  // 360 px wide, with a finger.
  // =================================================================================================================
  await scenario('360 px', async () => {
    const fx = workspace({ name: 'A workspace with a rather long name', boards: { a: [LONG, [1]], b: ['Beta', [1]], g: ['Gamma with a name that is long but has spaces in it', [1]] } })
    const page = await fresh('/m8b-small.html', fx.text, { link: false, context: { viewport: { width: 360, height: 740 }, hasTouch: true } })
    const { T, of, center } = drive(page)
    const sizes = (names) => inPage(page, (list) => list.map((name) => {
      const r = document.querySelector('[data-test="' + name + '"]').getBoundingClientRect()
      return [Math.round(r.width), Math.round(r.height), r.left >= 0 && r.right <= window.innerWidth]
    }), names)
    const bar = await inPage(page, () => {
      const top = document.querySelector('.pf-top')
      const name = document.querySelector('[data-test="board-name"]')
      return [top.scrollWidth <= top.clientWidth, document.documentElement.scrollWidth <= window.innerWidth, name.scrollWidth > name.clientWidth, name.getBoundingClientRect().width >= 80]
    })
    t.eq(bar, [true, true, true, true], 'at 360 px the top bar does not overflow: a board name of one very long word is cut short and keeps room to be read')
    // At 480 px and under, Undo and Redo are the first two rows of the "⋯" menu (tests/browser/m8-shell.test.mjs):
    // the bar keeps the switcher and "⋯", and the two rows are as easy to hit as the buttons were.
    const controls = await sizes(['board-picker', 'app-menu'])
    t.ok(controls.every(([w, h, inside]) => w >= 40 && h >= 40 && inside), 'the switcher button and "⋯" are in the bar, 40 px or more for a finger', JSON.stringify(controls))
    t.eq(await inPage(page, () => ['undo', 'redo'].map((name) => document.querySelector('[data-test="' + name + '"]').getClientRects().length)), [0, 0], 'Undo and Redo are not in the bar at 360 px')
    await T('app-menu').tap()
    await page.waitForFunction(() => !!document.querySelector('[data-test="menu-undo"]'))
    await still(page, 'app-menu-list')
    const steps = await sizes(['menu-undo', 'menu-redo'])
    t.ok(steps.every(([w, h, inside]) => w >= 40 && h >= 40 && inside), 'they are the first two rows of the "⋯" menu, 40 px or more for a finger', JSON.stringify(steps))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-test="app-menu-list"]'))
    t.eq(await B(page, 'top'), { brand: null, workspace: null, board: LONG, picker: true, title: LONG + ' · A workspace with a rather long name' }, 'the workspace gives its room to the board (it heads the switcher instead)')

    await T('board-picker').tap()
    await still(page, 'board-menu')
    const pop = await inPage(page, () => {
      const box = document.querySelector('[data-test="board-menu"]')
      const r = box.getBoundingClientRect()
      const more = Array.from(box.querySelectorAll('[data-test="board-option-menu"]')).map((el) => el.getBoundingClientRect())
      return [r.left >= 0 && r.right <= window.innerWidth, box.scrollWidth <= box.clientWidth, more.length, more.every((m) => m.width >= 40 && m.height >= 40 && m.right <= r.right), JSON.stringify([r, ...more])]
    })
    t.ok(pop.slice(0, 4).every((x) => x === true || x === 3), 'the switcher fits the screen, and every row keeps a "⋯" a finger can hit', pop[4])
    t.eq(await B(page, 'text', 'workspace-row-name'), 'A workspace with a rather long name', 'it is headed by the workspace name')
    await of(fx.ids.b, 'board-option').tap()
    await see(page, 'top', [], { brand: null, workspace: null, board: 'Beta', picker: true, title: 'Beta · A workspace with a rather long name' }, 'a tap switches the board')

    await T('board-picker').tap()
    await T('boards-manage').tap()
    await still(page, 'boards-sheet')
    const sheet = await inPage(page, () => {
      const box = document.querySelector('[data-test="boards-sheet"]')
      const rows = Array.from(box.querySelectorAll('[data-test="board-row"]')).map((el) => el.getBoundingClientRect())
      const hit = Array.from(box.querySelectorAll('.pf-icon-btn')).map((el) => el.getBoundingClientRect())
      return [box.scrollWidth <= box.clientWidth, document.documentElement.scrollWidth <= window.innerWidth, rows.length, rows.every((r) => r.left >= 0 && r.right <= window.innerWidth), hit.every((r) => r.width >= 40 && r.height >= 40)]
    })
    t.eq(sheet, [true, true, 3, true, true], '"Manage boards" fits 360 px: no row runs out of the screen, the long name is cut short, the icon buttons are finger-sized')
    // The description of a board is a box to write in: a finger gets its 40 px there too.
    const fields = await inPage(page, () =>
      Array.from(document.querySelectorAll('[data-test="boards-sheet"] [data-test="board-row-desc"]'))
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10),
    )
    t.ok(fields.length === 3 && fields.every((height) => height >= 40), 'and so is the description field of every board, written in or not: 40 px or more', JSON.stringify(fields))
    await of(fx.ids.b, 'board-row-down').tap()
    await until(page, () => window.__b.rows('boards-list')[2][1] === 'Beta')
    t.eq([await log(page), (await B(page, 'rows', 'boards-list')).map((x) => x[0])], [['local:Move board'], [fx.ids.a, fx.ids.g, fx.ids.b]], 'a tap on the arrow moves the board')

    // A finger on the grip drags the row. Touches go through the browser's own input pipeline, so the page sees
    // what a touch screen gives it.
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] })
    const grip = await center(of(fx.ids.a, 'board-grip'))
    const end = await center(of(fx.ids.g, 'board-row'))
    await touch('touchStart', grip.x, grip.y)
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', grip.x, grip.y + ((end.box.y + end.box.height - 6 - grip.y) * i) / 6)
      await page.waitForTimeout(30)
    }
    await touch('touchEnd')
    await until(page, () => window.__log.length === 2)
    t.eq([await log(page), (await B(page, 'rows', 'boards-list')).map((x) => x[0]), (await B(page, 'model')).open.map((x) => x[0])], [['local:Move board'], [fx.ids.g, fx.ids.a, fx.ids.b], [fx.ids.g, fx.ids.a, fx.ids.b]], 'a finger on the grip drags the row: it lands behind the board it was let go on, in one transaction, and the sheet did not scroll away under it')
    // A finger that is still moving when it lets go (no rest after the last move), and a tap at once after it: the
    // tap is a tap, because the page takes the moves of the drag (boards.js). Without that the tap gave the page its
    // pointer events and no click, for some two thirds of a second after the drop (measured; that the browser has a
    // fling to run out is the likely reason, a reading).
    const from = await center(of(fx.ids.a, 'board-grip'))
    const last = await center(of(fx.ids.b, 'board-row'))
    await touch('touchStart', from.x, from.y)
    for (let i = 1; i <= 6; i++) {
      if (i > 1) await page.waitForTimeout(30)
      await touch('touchMove', from.x, from.y + ((last.box.y + last.box.height - 6 - from.y) * i) / 6)
    }
    await touch('touchEnd')
    const flicked = await until(page, () => window.__log.length === 3)
    const order = (await B(page, 'rows', 'boards-list')).map((x) => x[0])
    await of(fx.ids.a, 'board-row-up').tap()
    const tapped = await until(page, (id) => window.__b.rows('boards-list')[1][0] === id, fx.ids.a, 3000)
    t.eq([flicked, order, tapped, await log(page), (await B(page, 'rows', 'boards-list')).map((x) => x[0])], [true, [fx.ids.g, fx.ids.b, fx.ids.a], true, ['local:Move board', 'local:Move board'], [fx.ids.g, fx.ids.a, fx.ids.b]], 'a finger that lets go while still moving drops the row, and a tap on its arrow right after is a tap: the board moves back')
    await T('boards-close').tap()
    await see(page, 'count', ['boards-sheet'], 0, 'a tap on the close button closes the sheet')

    // A wider window that is still too tight for the workspace in front of this board name: it leaves the bar
    // altogether, and is no hidden stop for the Tab key.
    await T('board-picker').tap()
    await of(fx.ids.a, 'board-option').tap()
    await page.setViewportSize({ width: 900, height: 700 })
    await until(page, () => getComputedStyle(document.querySelector('.pf-ws-box')).visibility === 'hidden')
    const tight = await inPage(page, () => {
      const ws = document.querySelector('[data-test="workspace-name"]')
      const top = document.querySelector('.pf-top')
      ws.focus()
      return [getComputedStyle(ws).visibility, document.activeElement === ws, top.scrollWidth <= top.clientWidth, document.querySelector('[data-test="board-name"]').getBoundingClientRect().width > 200]
    })
    t.eq(tight, ['hidden', false, true, true], 'at 900 px a very long board name leaves no room for the workspace: it is out of the bar and cannot take the focus, and the board name has the room')
    const packed = () => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect()
      const chip = document.querySelector('[data-test="file-chip"]')
      return [box('.pf-board-title').left - box('.pf-mark').right < 16, chip.scrollWidth <= chip.clientWidth, box('[data-test="file-chip"]').right <= box('[data-test="undo"]').left]
    }
    t.eq(await inPage(page, packed), [true, true, true], 'the board name moved up to the mark (no gap where the workspace was), and the file chip is not squeezed into the buttons next to it')
    await page.setViewportSize({ width: 1280, height: 700 })
    await until(page, () => window.innerWidth === 1280)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    t.eq(await inPage(page, () => { const top = document.querySelector('.pf-top'); return [getComputedStyle(document.querySelector('.pf-ws-box')).visibility, top.scrollWidth <= top.clientWidth] }).then(async (got) => got.concat(await inPage(page, packed))), ['hidden', true, true, true, true], 'at 1280 px the same name still takes the bar: the file chip keeps its words whole, the tools keep their place')
    await page.setViewportSize({ width: 900, height: 700 })
    await until(page, () => window.innerWidth === 900)
    await T('board-picker').tap()
    await of(fx.ids.b, 'board-option').tap()
    await until(page, () => getComputedStyle(document.querySelector('.pf-ws-box')).visibility === 'visible')
    const roomy = await inPage(page, () => {
      const ws = document.querySelector('[data-test="workspace-name"]')
      ws.focus()
      return [getComputedStyle(ws).visibility, document.activeElement === ws, ws.clientWidth >= 64]
    })
    t.eq(roomy, ['visible', true, true], 'with a short board name on screen the workspace is back, a readable piece of it at least (how much depends on the tools in the bar), and takes the focus')
  })

  // =================================================================================================================
  // A name with line ends in it (a file edited by hand): a one-line field shows it without them. A field that is
  // left as it was opened is no change, whatever its value: nothing is written, however the field is left.
  // =================================================================================================================
  await scenario('a name with line ends, left as it is', async () => {
    const WS = 'Acme\nStudio'
    const NAME = 'Alpha\r\nOne'
    const fx = workspace({ name: WS, boards: { a: [NAME, [1]], b: ['Beta', [1]] } })
    const { a } = fx.ids
    const page = await fresh('/m8b-lines.html', fx.text)
    const { T, of } = drive(page)
    const held = () => inPage(page, (id) => [window.planfile.store.get('ws').name, window.planfile.store.get(id).name, window.planfile.store.version, window.planfile.store.canUndo], a)
    const before = await held()
    t.eq(before.slice(0, 2), [WS, NAME], 'the file holds a workspace name and a board name with line ends in them, and the store keeps them')
    /** Leave the field that is open, in one of the ways a person leaves it, and say what that wrote. */
    const leave = async (field, how) => {
      const shown = await T(field).inputValue()
      if (how === 'Enter' || how === 'Tab') await page.keyboard.press(how)
      else await how()
      await until(page, (name) => !document.querySelector('[data-test="' + name + '"]'), field)
      return [/[\r\n]/.test(shown), await B(page, 'count', field), await log(page)]
    }
    const quiet = [false, 0, []]

    // the workspace name, in the switcher
    await T('workspace-name').click()
    await T('workspace-rename').click()
    t.eq([await T('workspace-name-input').inputValue(), await leave('workspace-name-input', 'Enter')], ['AcmeStudio', quiet], 'the workspace name in the switcher: the field shows the name without its line end; Enter with nothing typed writes nothing')
    await T('workspace-rename').click()
    t.eq(await leave('workspace-name-input', 'Tab'), quiet, 'Tab out of it: nothing')
    await T('workspace-rename').click()
    t.eq(await leave('workspace-name-input', () => page.mouse.click(900, 600)), quiet, 'a press somewhere else: nothing')
    await page.keyboard.press('Escape')

    // the board name, in a row of the switcher
    await T('board-picker').click()
    await of(a, 'board-option-menu').click()
    await of(a, 'board-rename').click()
    t.eq([await T('board-option-input').inputValue(), await leave('board-option-input', 'Enter')], ['AlphaOne', quiet], 'the board name in the switcher: Enter with nothing typed writes nothing')
    await of(a, 'board-option-menu').click()
    await of(a, 'board-rename').click()
    t.eq(await leave('board-option-input', () => page.mouse.click(900, 600)), quiet, 'a press somewhere else: nothing')

    // the board name, in "Manage boards"
    await T('app-menu').click()
    await T('menu-boards').click()
    await of(a, 'board-row-name').click()
    t.eq([await T('board-row-input').inputValue(), await leave('board-row-input', 'Enter')], ['AlphaOne', quiet], 'the board name in "Manage boards": Enter with nothing typed writes nothing')
    await of(a, 'board-row-name').click()
    t.eq(await leave('board-row-input', 'Tab'), quiet, 'Tab out of it: nothing')
    await of(a, 'board-row-name').click()
    t.eq(await leave('board-row-input', () => T('boards-workspace').click()), quiet, 'a press somewhere else in the sheet: nothing')
    await of(a, 'board-row-name').click()
    await page.keyboard.press('End')
    await page.keyboard.type('x')
    await page.keyboard.press('Backspace')
    t.eq(await leave('board-row-input', 'Enter'), quiet, 'a letter typed and taken away again: the field holds what it opened with, and nothing is written')
    t.eq([await held(), await writes(page)], [before, 0], 'after all of it both names are what the file holds, line ends and all; no transaction, no undo step, and the file was not written')

    // a real edit is still written, once
    await of(a, 'board-row-name').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' 2')
    await page.keyboard.press('Enter')
    await until(page, (id) => window.planfile.store.get(id).name === 'AlphaOne 2', a)
    t.eq([await log(page), (await held())[1]], [['local:Rename board'], 'AlphaOne 2'], 'a name that was really edited is written in one transaction, as the field showed it')
    await T('undo').focus()
    await page.keyboard.press('Escape')
  })

  // =================================================================================================================
  // "Manage boards": Tab takes the controls in the order they are seen in, top to bottom and left to right, at
  // every width (the buttons of a row stand beside its name on a wide screen and under it on a narrow one).
  // =================================================================================================================
  for (const [width, height] of [[2560, 1285], [1280, 800], [360, 740]]) {
    await scenario('the order of Tab in "Manage boards", ' + width + ' px', async () => {
      const boards = { a: ['Alpha', [2, 1], { desc: 'What Alpha is for' }], b: ['Beta', [1], { desc: 'A longer description, which takes more than one line where the sheet is narrow, and so shows that the order holds when a row is tall' }], g: ['Gamma', [1]], o: ['Old one', [1], { archived: true }] }
      const fx = workspace({ name: 'Acme', boards })
      const page = await fresh('/m8b-tab-' + width + '.html', fx.text, { link: false, context: { viewport: { width, height } } })
      const { T } = drive(page)
      await T('app-menu').click()
      await T('menu-boards').click()
      await still(page, 'boards-sheet')
      const at = () => inPage(page, () => {
        const el = document.activeElement
        const sheet = document.querySelector('[data-test="boards-sheet"]')
        const base = sheet.getBoundingClientRect() // the sheet scrolls under the focus: places are taken inside it
        const r = el.getBoundingClientRect()
        const row = el.closest('[data-test="board-row"]')
        return { name: el.getAttribute('data-test'), id: row ? row.getAttribute('data-id') : null, inside: sheet.contains(el), left: r.left - base.left, top: r.top - base.top, right: r.right - base.left, bottom: r.bottom - base.top }
      })
      const stops = []
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab')
        const stop = await at()
        if (stops.length && stops[0].name === stop.name && stops[0].id === stop.id) break
        stops.push(stop)
      }
      // After a stop comes one that is under it, or beside it to the right: never one above, never one to the left.
      const wrong = []
      for (let i = 1; i < stops.length; i++) {
        const [a, z] = [stops[i - 1], stops[i]]
        const under = z.top >= a.bottom - 1
        const beside = z.top < a.bottom - 1 && z.bottom > a.top + 1 && z.left >= a.right - 1
        if (!under && !beside) wrong.push(a.name + ' \u2192 ' + z.name)
      }
      const rowOf = (id) => stops.filter((x) => x.id === id).map((x) => x.name)
      t.eq([wrong, stops.every((x) => x.inside), stops.slice(0, 2).map((x) => x.name)], [[], true, ['boards-new', 'boards-close']], width + ' px: from "New board" round to "New board", every Tab goes on to the right or down, as the sheet is read, and stays in the sheet', JSON.stringify(stops.map((x) => [x.name, Math.round(x.left), Math.round(x.top)])))
      t.eq([rowOf(fx.ids.a), rowOf(fx.ids.b), rowOf(fx.ids.o)], [['board-grip', 'board-row-name', 'board-row-down', 'board-row-archive', 'board-row-delete', 'board-row-desc'], ['board-grip', 'board-row-name', 'board-row-up', 'board-row-down', 'board-row-archive', 'board-row-delete', 'board-row-desc'], ['board-row-restore', 'board-row-delete']], width + ' px: in a row: the grip, the name, the buttons beside or under it, then the description; an archived board has its two buttons')
      const seen = await inPage(page, (id) => {
        const row = document.querySelector('[data-test="board-row"][data-id="' + id + '"]')
        const r = (name) => row.querySelector('[data-test="' + name + '"]').getBoundingClientRect()
        return [r('board-row-archive').top >= r('board-row-name').bottom - 1, r('board-row-desc').top >= r('board-row-archive').bottom - 1]
      }, fx.ids.b)
      t.eq(seen, [width === 360, true], width === 360 ? '360 px: the buttons have a line of their own between the name and the description' : width + ' px: the buttons stand beside the name, the description under both')
      await page.keyboard.press('Escape')
    })
  }

  // =================================================================================================================
  // A name that turns the direction of writing. A board's name can hold U+202E, the "right-to-left override" (a
  // file edited by hand, a name pasted from somewhere): left open it turns everything after it, so that the toast
  // of a deletion reads backwards. The toast closes what the name opened where the name's quotes close.
  // =================================================================================================================
  await scenario('a name that turns the direction of writing', async () => {
    const TURNED = 'Plan \u202egnp.exe'
    const fx = workspace({ name: 'Acme', boards: { t: [TURNED, [1]], o: ['Other', [0]] } })
    const page = await fresh('/m8b-turned.html', fx.text, { link: false })
    const { T, of } = drive(page)
    await T('app-menu').click()
    await T('menu-boards').click()
    await still(page, 'boards-sheet')
    await of(fx.ids.t, 'board-row-delete').click()
    await until(page, () => document.querySelectorAll('[data-test="toast"]').length === 1)
    const said = await inPage(page, () => {
      const el = document.querySelector('[data-test="toast-text"]')
      // where the letters of the app's own words stand on the screen: the first and the last letter of each
      const word = (w) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.data.lastIndexOf(w)
          if (at < 0) continue
          const left = (i) => {
            const range = document.createRange()
            range.setStart(node, i)
            range.setEnd(node, i + 1)
            return range.getBoundingClientRect().left
          }
          return left(at) < left(at + w.length - 1)
        }
        return null
      }
      return { text: el.textContent, forwards: ['with', 'Undo', 'back'].map(word), elements: el.children.length }
    })
    t.eq(said, { text: 'Deleted \u201c' + TURNED + '\u202c\u201d with its 1 list and 1 card. Undo brings it all back.', forwards: [true, true, true], elements: 0 }, 'a board whose name leaves a right-to-left override open is deleted: the toast names it as it is, ends the override with the name, and its own words after it are written from left to right')
    await T('toast-action').click()
    await until(page, (id) => !window.planfile.store.get(id).deleted && window.__b.rows('boards-list').length === 2, fx.ids.t)
    t.eq([await inPage(page, (id) => window.planfile.store.get(id).name, fx.ids.t), (await log(page)).slice(-2)], [TURNED, ['local:Delete board', 'undo:Delete board']], 'Undo in the toast brings the board back, under its name as it was: nothing was added to the name itself')
    await T('boards-close').click()
  })

  // =================================================================================================================
  // A toast and the sheet, on a phone: the toast of a board that was just archived does not lie over the rows.
  // =================================================================================================================
  await scenario('a toast over "Manage boards", 360 px', async () => {
    const boards = Object.fromEntries(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map((name, i) => ['n' + i, [name, [1], { desc: 'What ' + name + ' is for' }]]))
    const fx = workspace({ name: 'Acme', boards })
    const page = await fresh('/m8b-toast.html', fx.text, { link: false, context: { viewport: { width: 360, height: 740 }, hasTouch: true } })
    const { T, of } = drive(page)
    await T('app-menu').tap()
    await T('menu-boards').tap()
    await still(page, 'boards-sheet')
    /** In one look: the toasts that are up, and the controls of the sheet that a toast lies over (as far as each can be seen). */
    const look = () => inPage(page, () => {
      const sheet = document.querySelector('[data-test="boards-sheet"]')
      const el = sheet.parentElement
      const top = el.getBoundingClientRect().top + el.clientTop
      const shade = { top, bottom: top + el.clientHeight } // the room of the sheet: the shade without its lower border, where the toasts are
      const toasts = Array.from(document.querySelectorAll('[data-test="toast"]')).map((el) => el.getBoundingClientRect())
      const covered = Array.from(sheet.querySelectorAll('button, input, textarea')).filter((el) => {
        const r = el.getBoundingClientRect()
        const [top, bottom] = [Math.max(r.top, shade.top), Math.min(r.bottom, shade.bottom)] // what the scrolling shade lets through
        return r.width > 0 && bottom > top && toasts.some((x) => x.left < r.right && x.right > r.left && x.top < bottom && x.bottom > top)
      }).map((el) => el.getAttribute('data-test'))
      return { toasts: toasts.length, covered, ends: Math.round(shade.bottom), toastTop: toasts.length ? Math.round(Math.min(...toasts.map((x) => x.top))) : null, height: window.innerHeight }
    })
    const calm = await look()
    t.eq([calm.toasts, calm.ends], [0, 740], 'with no toast up the sheet has the whole screen')
    await of(fx.ids.n5, 'board-row-archive').tap()
    await until(page, () => document.querySelectorAll('[data-test="toast"]').length === 1)
    const up = await look()
    t.ok(up.toasts === 1 && up.covered.length === 0 && up.ends <= up.toastTop, 'a board archived with a tap: the toast with Undo is up, and it lies over no control of the sheet: the sheet ends above it', JSON.stringify(up))
    // The lowest row can be scrolled clear of the toast and pressed: a real tap on its last button, with the toast up.
    await of(fx.ids.n4, 'board-row-delete').scrollIntoViewIfNeeded()
    const low = await look()
    await of(fx.ids.n4, 'board-row-delete').tap()
    await until(page, () => window.__b.rows('boards-list').length === 4)
    t.eq([low.toasts, low.covered, (await log(page)).slice(-1)], [1, [], ['local:Delete board']], 'the last row scrolls into what is left of the sheet, clear of the toast, and its Delete takes a tap')
    await T('toast-action').tap()
    await until(page, () => window.__b.rows('boards-list').length === 5)
    await until(page, () => document.querySelectorAll('[data-test="toast"]').length === 0)
    t.eq((await look()).ends, 740, 'with the toast gone the sheet has the whole screen again')
    await T('boards-close').tap()
  })

  // =================================================================================================================
  // The checkbox of the cards, which a board can do without (DECISIONS 62).
  // =================================================================================================================
  for (const phone of [false, true]) await scenario('the checkbox of the cards' + (phone ? ', on a phone' : ''), async () => {
    const w = workspace({ boards: { a: ['Alpha', [2, 1]], b: ['Beta', [1]] } })
    const page = await fresh('/ticks' + (phone ? '-phone' : '') + '.html', w.text, phone ? { context: { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true } } : {})
    const at = 'the checkbox' + (phone ? ' at 320 px' : '') + ': '
    const { T, of } = drive(page)
    const [first, second, last] = await inPage(page, (id) => {
      const s = window.planfile.store
      const [todo, fin] = s.children(id, 'list')
      s.tx('elsewhere', (tx) => (tx.update(fin.id, { doneRule: true }), s.children(fin.id, 'card').forEach((c) => tx.update(c.id, { done: true })), tx.update(s.children(todo.id, 'card')[0].id, { labels: [tx.create('label', { name: 'Bug', color: 'red' })] })))
      return [...s.children(todo.id, 'card'), ...s.children(fin.id, 'card')].map((c) => c.id)
    }, w.ids.a)
    /** [card id, whether its checkbox is seen, whether it is done] */
    const ticks = () => inPage(page, () => Array.from(document.querySelectorAll('[data-test="card-tile"]')).map((el) => [el.getAttribute('data-id'), !!el.querySelector('[data-test="card-done"]'), el.getAttribute('data-done') === 'true']))
    const shown = async (want, name) => {
      await until(page, (w) => JSON.stringify(Array.from(document.querySelectorAll('[data-test="card-tile"]')).map((el) => [el.getAttribute('data-id'), !!el.querySelector('[data-test="card-done"]'), el.getAttribute('data-done') === 'true'])) === w, JSON.stringify(want))
      t.eq(await ticks(), want, at + name)
    }
    await shown([[first, true, false], [second, true, false], [last, true, true]], 'every card has one to begin with')
    await log(page)

    await T('board-picker').click()
    await of(w.ids.a, 'board-option-menu').click()
    const row = of(w.ids.a, 'board-ticks')
    t.eq([await row.getAttribute('role'), await row.getAttribute('aria-checked')], ['menuitemcheckbox', 'true'], at + 'the "⋯" of the board has a row for it, ticked')
    await row.click()
    await until(page, () => document.querySelector('[data-test="board-ticks"]').getAttribute('aria-checked') === 'false')
    t.eq([await row.getAttribute('aria-checked'), await B(page, 'focus'), await log(page)], ['false', ['board-ticks', w.ids.a], ['local:Hide checkboxes']], at + 'a press takes it away in one step; the menu stays, with the keyboard where it was')
    await shown([[first, false, false], [second, false, false], [last, false, true]], 'the cards are without it, and what was done is done')
    const gap = await inPage(page, () => {
      const [label, title, badge] = ['card-label', 'card-title', 'card-checks'].map((n) => document.querySelector('[data-test="card-tile"] [data-test="' + n + '"]'))
      const left = (el) => el.getBoundingClientRect().left
      return [left(title) - left(label), left(badge.querySelector('svg')) - left(title), document.documentElement.scrollWidth <= innerWidth]
    })
    t.eq(gap, [0, 0, true], at + 'the label, the title and the badges of a card begin on one line')
    await page.keyboard.press('Escape')
    await until(page, () => !document.querySelector('[data-test="board-menu"]'))

    // a mark the list does not say is never out of sight
    const tile = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
    await tile(first).focus()
    await page.keyboard.press('Space')
    await shown([[first, true, true], [second, false, false], [last, false, true]], 'a card marked done with Space, outside the list for it, shows its checkbox')
    await tile(first).locator(q('card-done')).focus()
    await page.keyboard.press('Enter')
    await shown([[first, false, false], [second, false, false], [last, false, true]], 'unticked there, it is gone again')
    t.eq(await B(page, 'focus'), ['card-tile', first], at + 'and the keyboard is on the card, not on nothing')

    // moving is what marks it
    await inPage(page, ([id, to]) => window.planfile.store.tx('elsewhere', (tx) => (tx.move(id, { parent: window.planfile.store.get(to).list }), tx.update(id, { done: true }))), [second, last])
    await shown([[first, false, false], [last, false, true], [second, false, true]], 'a card that came into the list is done, without a checkbox')

    // the open card goes by the same rule
    await tile(first).locator(q('card-title')).click()
    await T('card-dialog').waitFor().catch(() => {})
    await until(page, () => !!document.querySelector('[data-test="dialog-title"]'))
    t.eq(await B(page, 'visible', 'dialog-done'), false, at + 'the open card has none either')
    await inPage(page, (id) => window.planfile.store.tx('elsewhere', (tx) => tx.update(id, { done: true })), first)
    await until(page, () => window.__b.visible('dialog-done'))
    t.eq(await B(page, 'visible', 'dialog-done'), true, at + 'until mark and list disagree')
    await T('dialog-done').focus()
    await page.keyboard.press('Enter')
    await until(page, () => !window.__b.visible('dialog-done'))
    t.eq([await B(page, 'visible', 'dialog-done'), (await B(page, 'focus'))[0]], [false, 'dialog-title'], at + 'unticked in the card: it goes, and the keyboard is on the title')
    await T('dialog-close').click()

    // the other board is as it was, and undo goes all the way back
    await T('board-picker').click()
    await of(w.ids.b, 'board-option').click()
    await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length === 1)
    t.eq((await ticks()).map((r) => r[1]), [true], at + 'another board keeps its own')
    await T('board-picker').click()
    await of(w.ids.a, 'board-option').click()
    await until(page, () => document.querySelectorAll('[data-test="card-tile"]').length === 3)
    t.eq((await ticks()).map((r) => r[1]), [false, false, false], at + 'and back on the first they are still gone')
    await inPage(page, (id) => window.planfile.store.tx('elsewhere', (tx) => tx.update(id, { hideTicks: null })), w.ids.a)
    await until(page, () => document.querySelectorAll('[data-test="card-done"]').length === 3)
    t.eq((await ticks()).map((r) => r[1]), [true, true, true], at + 'switched on again from another device: every card has it at once')
  })

  // =================================================================================================================
  // Every page: no console error, no listener warning, no browser dialog.
  // =================================================================================================================
  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
  }
} finally {
  await b.close()
}

// =====================================================================================================================
// The sources keep the rules that can be read off the text (docs/BOARD.md rules 1, 5, 6, 10).
// =====================================================================================================================
{
  const dir = path.join(ROOT, 'src/app/board')
  const mine = ['render.js', 'boards.js', 'actions-board.js']
  const sources = mine.map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')])
  const code = (src) => src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const hits = (re) => sources.filter(([, src]) => re.test(code(src))).map(([name]) => name)
  t.eq(hits(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/), [], 'rule 5: no HTML strings: no innerHTML, outerHTML, insertAdjacentHTML or document.write')
  t.eq(hits(/\b(alert|confirm|prompt)\s*\(/), [], 'rule 6: no browser dialogs')
  t.eq(hits(/from\s+['"][^'"]*platform\//), [], 'rule 1: nothing is imported from src/platform')
  t.eq(hits(/\.(pos|c)\s*=[^=]|\bpos:\s/), [], 'the interface never writes a position key of its own')
  t.eq(hits(/\bstore\.tx\(/).filter((name) => name !== 'actions-board.js'), [], 'rule 3: every transaction of the boards is made in actions-board.js (or in the shared actions.js)')
  t.eq(/^import /m.test(sources[2][1].replace(/^import \{ boardsOf \} from '\.\/model\.js'$/m, '')), false, 'actions-board.js imports the model and nothing else: it runs without a page')
  const names = new Set()
  for (const [, src] of sources) for (const m of src.matchAll(/\btest: '([^']+)'/g)) names.add(m[1])
  const kebab = /^[a-z]+(-[a-z]+)*-?$/
  t.ok(names.size > 40 && Array.from(names).every((name) => kebab.test(name)), 'rule 10: the data-test names are kebab-case (' + names.size + ' of them)', Array.from(names).filter((name) => !kebab.test(name)).join(' '))
  const workbench = fs.readFileSync(path.join(ROOT, 'src/app/workbench.js'), 'utf8')
  const theirs = new Set(Array.from(workbench.matchAll(/'data-test',\s*'([^']+)'|test:\s*'([^']+)'|T\('([^']+)'/g)).map((m) => m[1] || m[2] || m[3]))
  t.eq(Array.from(names).filter((name) => theirs.has(name)), [], 'and none of them is a name the workbench uses, so both screens can be in one page')
}

console.log('# m8-boards took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
