// M20, the timeline and the look "Panels" (docs/BOARD.md; DECISIONS 66), in the built file: the way in and out, a row
// that opens, what can be done from it, the keyboard, a small screen, the sidebar, and what is kept in this browser.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { distText, fileWith, launch, openApp } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m20-timeline')
const q = (name) => '[data-test="' + name + '"]'
const DAY = 86400000
const TITLE = '<img src=x onerror=alert(1)> and a title that is a good deal longer than the room a row has for it on any screen'

function fixture() {
  const real = Date.now()
  let ms = real - 6 * DAY
  const now = () => ms
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm20b' }), now, rand: Math.random })
  const ids = store.tx('fixture', (tx) => {
    const board = tx.create('board', { name: 'Work' })
    const [todo, doing, done] = ['To do', 'Doing', 'Done'].map((name) => tx.create('list', { board, name, doneRule: name === 'Done' }))
    const cards = []
    for (let i = 1; i <= 12; i++) cards.push(tx.create('card', { list: todo, title: i === 2 ? TITLE : 'Card ' + i, desc: i === 1 ? 'Only **one** job\n\n<b>raw</b>' : '' }))
    const check = tx.create('check', { card: cards[0], text: 'First step' })
    const other = tx.create('board', { name: 'Home' })
    const shelf = tx.create('list', { board: other, name: 'Later' })
    const away = tx.create('card', { list: shelf, title: 'At home' })
    const third = tx.create('board', { name: 'Shop' })
    const [wait, soon] = ['Waiting room', 'Counter'].map((name) => tx.create('list', { board: third, name }))
    const shelved = tx.create('card', { list: wait, title: 'Shelved' })
    return { soon, shelved, board, todo, doing, done, cards, check, other, away }
  })
  ms = real - 2 * DAY
  store.tx('move', (tx) => tx.update(ids.cards[0], { list: ids.doing }))
  return { ids, data: store.data() }
}
const { ids, data } = fixture()
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m20-'))
const file = path.join(dir, 'plan.html')
fs.writeFileSync(file, fileWith(distText(), serializeData(data)))
const b = await launch()
const errors = []

async function start(opts = {}) {
  const ctx = await b.newContext(opts)
  ctx.setDefaultTimeout(9000)
  await ctx.route(/^https:/, (route) => route.abort())
  const page = await openApp(ctx, pathToFileURL(file).href, { view: 'board' })
  page.on('pageerror', (err) => errors.push(err.message))
  await page.waitForSelector(q('card-tile'))
  return page
}
/** The board draws in the next frame: wait until it has. */
const drawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))))
const row = (id) => q('timeline-row') + '[data-id="' + id + '"]'
const focused = (page) => page.evaluate(() => [document.activeElement.getAttribute('data-test'), document.activeElement.getAttribute('data-id')])
const listOf = (page, id) => page.evaluate((card) => { const s = window.planfile.store; return s.value(s.get(card), 'list') }, id)
const groups = (page) => page.$$eval(q('timeline-group'), (all) => all.map((el) => el.querySelector('span').textContent + ' ' + el.querySelector('b').textContent))
async function toTimeline(page) {
  await page.click(q('app-menu'))
  await page.click(q('menu-timeline'))
  await page.waitForSelector(q('timeline-row'))
}
async function toPanels(page) {
  await page.click(q('app-menu'))
  await page.click(q('menu-settings'))
  await page.selectOption(q('set-look'), 'panels')
  await page.keyboard.press('Escape')
  await page.waitForSelector(q('settings'), { state: 'detached' })
  await drawn(page)
}

async function classic() {
  const page = await start()
  t.eq([await page.isVisible(q('viewbar')), await page.isVisible(q('numbers')), await page.isVisible(q('sidebar'))], [false, false, false], 'nothing of it shows until somebody asks for it')
  await toTimeline(page)
  t.eq([await page.isVisible(q('canvas')), await groups(page)], [false, ['Doing 1', 'To do 11']], 'the timeline stands in the place of the board, a group for each list with cards')
  t.eq(await page.$$eval(row(ids.cards[0]) + ' .pf-tl-part', (all) => all.map((el) => el.getAttribute('data-kind'))), ['todo', 'go'], 'the bar of a card: to do, then in progress')
  const share = await page.$$eval(row(ids.cards[0]) + ' .pf-tl-part', (all) => { const w = all.map((el) => el.getBoundingClientRect().width); return w[0] / w[1] })
  t.ok(share > 1.9 && share < 2.1, 'four days are twice as long as two (' + share.toFixed(2) + ')')
  t.ok(/2\.0 days/.test(await page.textContent(row(ids.cards[0]) + ' .pf-tl-span')), 'and the row says how long it is there')
  t.eq([await page.textContent(q('number-go') + ' b'), await page.textContent(q('number-todo') + ' b')], ['1', '11'], 'the numbers')
  t.eq([await page.locator('.pf-tl-view img').count(), await page.getAttribute(row(ids.cards[1]) + ' .pf-tl-name > span', 'title')], [0, TITLE], 'a title is text, and whole in its tooltip')

  t.eq([await page.locator(q('timeline-row')).count(), await page.textContent(q('timeline-more'))], [9, 'Show 3 more'], 'eight of a group, and the way to the others')
  await page.click(q('timeline-more'))
  await drawn(page)
  t.eq(await page.locator(q('timeline-row')).count(), 12, 'which shows them')

  // ---- a row opens, and what is done there ----
  await page.focus(row(ids.cards[0]))
  await page.keyboard.press('Enter')
  await page.waitForSelector(q('timeline-open'))
  t.eq(await focused(page), ['timeline-row', ids.cards[0]], 'Enter opens a row, and the focus stays on it')
  t.eq(await page.$eval(q('timeline-desc'), (el) => [el.querySelector('strong').textContent, el.querySelectorAll('b').length, el.textContent.includes('<b>raw</b>')]), ['one', 0, true], 'the description is formatted as in the card, and HTML in it is text')
  await page.click(q('timeline-check'))
  await drawn(page)
  t.eq([await page.getAttribute(q('timeline-check'), 'aria-checked'), await focused(page)], ['true', ['timeline-check', ids.check]], 'a step is ticked in place, and keeps the focus')
  await page.click(q('timeline-card'))
  await page.waitForSelector(q('card-dialog'))
  await page.evaluate((id) => window.planfile.store.tx('Rename', (tx) => tx.update(id, { title: 'Renamed' })), ids.cards[0]) // the rows are drawn anew behind it
  await drawn(page)
  await page.keyboard.press('Escape')
  await page.waitForSelector(q('card-dialog'), { state: 'detached' })
  await page.waitForFunction(() => document.activeElement !== document.body)
  t.ok(['timeline-row', 'timeline-card'].includes((await focused(page))[0]), 'the card opens from here, and closing it leads back here')
  await page.click(q('timeline-next'))
  await page.waitForFunction(() => !!document.querySelector('[data-test="timeline-row"][data-kind="done"]'))
  t.eq([await listOf(page, ids.cards[0]), await page.locator(q('toast')).count()], [ids.done, 1], 'the button moves the card to the next list, with a word and Undo')
  await page.focus(row(ids.cards[0]))
  await page.keyboard.press('Control+z')
  t.eq(await listOf(page, ids.cards[0]), ids.doing, 'one Undo takes it back')

  // ---- the keys of the board leave the timeline alone ----
  const before = await page.evaluate(() => window.planfile.store.version)
  await page.focus(row(ids.cards[2]))
  for (const key of ['c', 'e', 'x', 'Shift+ArrowDown', 'Control+a', 'a', 'n']) await page.keyboard.press(key)
  await drawn(page)
  t.eq([await page.evaluate(() => window.planfile.store.version), await page.locator('.pf-pop').count(), await page.locator(q('composer-input')).count(), await page.locator(q('select-bar')).count()], [before, 0, 0, 0], 'the keys of the board do nothing here: nothing is written, selected or opened behind the timeline')
  await page.keyboard.press('?')
  await page.waitForSelector(q('shortcuts'))
  const rows = await page.$$eval(q('shortcut-row'), (all) => all.map((el) => el.getAttribute('data-key')))
  t.eq([rows.includes('view'), rows.includes('filter'), ['up-down', 'move-up-down', 'open', 'new-card', 'select-all'].filter((id) => rows.includes(id))], [true, true, []], 'and the list of shortcuts names only those that work here')
  await page.keyboard.press('Escape')
  await page.waitForSelector(q('shortcuts'), { state: 'detached' })
  await page.focus(row(ids.cards[2]))
  await page.keyboard.press('t')
  await page.waitForSelector(q('card-tile'))
  t.eq([await page.isVisible(q('timeline-view')), await focused(page)], [false, ['card-tile', ids.cards[2]]], '"t" leads back to the board, onto the card whose row had the focus')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('t')
  await page.waitForSelector(q('timeline-row'))
  t.eq(await focused(page), ['timeline-row', ids.cards[1]], 'and from a card to its row')

  // ---- the filter, all boards, a new card ----
  await page.fill(q('filter-text'), 'card 7')
  await page.waitForFunction(() => document.querySelectorAll('[data-test="timeline-row"]').length === 1)
  await page.fill(q('filter-text'), 'nothing like this')
  await page.waitForSelector(q('timeline-none'))
  t.eq(await page.textContent(q('timeline-none')), 'No card passes the filter.', 'the filter holds here, and says when nothing is left')
  await page.fill(q('filter-text'), '')
  await page.selectOption(q('timeline-scope'), 'all')
  await drawn(page)
  t.eq([await groups(page), await page.isVisible(q('timeline-add'))], [['In progress 1', 'To do 13'], false], 'all boards at once, a group for each kind')
  await page.click(q('rail-board') + '[data-id="' + ids.other + '"]')
  await page.waitForFunction(() => document.querySelectorAll('[data-test="timeline-row"]').length === 1)
  t.eq(await groups(page), ['Later 1'], 'a board at the side leads to its own timeline')
  await page.click(q('timeline-add'))
  await page.fill(q('timeline-add-input'), 'Made here')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('[data-test="timeline-row"]').length === 2)
  t.eq([(await focused(page))[0], await page.inputValue(q('timeline-add-input'))], ['timeline-add-input', ''], 'a new card, and the field is ready for the next')
  await page.keyboard.press('Escape')
  t.eq((await focused(page))[0], 'timeline-add', 'Escape closes the field')

  // ---- another tab takes the card, or the board, away while its row is open ----
  await page.click(row(ids.away))
  await page.waitForSelector(q('timeline-open'))
  await page.evaluate((id) => window.planfile.store.tx('Remove', (tx) => tx.remove(id)), ids.away)
  await page.waitForFunction(() => document.querySelectorAll('[data-test="timeline-row"]').length === 1)
  t.eq(await page.locator(q('timeline-open')).count(), 0, 'a card that goes takes its open row with it')
  await page.evaluate((id) => window.planfile.store.tx('Remove', (tx) => tx.remove(id)), ids.other)
  await page.waitForFunction(() => document.querySelector('[data-test="timeline-group"] span').textContent === 'Waiting room')
  t.eq(await groups(page), ['Waiting room 1'], 'a board that goes hands over to the one beside it')
  await page.context().close()
}

/** What the board and the timeline do to each other. */
async function between() {
  const page = await start({ viewport: { width: 700, height: 420 } })
  const move = (id, list) => page.evaluate(([card, to]) => window.planfile.store.tx('Move', (tx) => tx.update(card, { list: to })), [id, list])
  const places = () => page.evaluate(() => { const c = document.querySelector('[data-test="canvas"]'); return [Math.round(c.scrollLeft), Math.round(c.querySelector('[data-test="list-cards"]').scrollTop)] })
  await page.evaluate(() => { const c = document.querySelector('[data-test="canvas"]'); c.querySelector('[data-test="list-cards"]').scrollTop = 90; c.scrollLeft = 120 })
  await drawn(page)
  const was = await places()
  await toTimeline(page)
  await page.click(q('app-menu'))
  await page.click(q('menu-timeline'))
  await page.waitForSelector(q('card-tile'))
  await drawn(page)
  t.eq([was[0] > 0 && was[1] > 0, await places()], [true, was], 'the board comes back where it was scrolled to')

  // the board in lanes is drawn anew while it is out of sight
  await page.click(q('lanes-button'))
  await page.click(q('lanes-by-label'))
  await page.waitForSelector(q('lane-cell'))
  await page.keyboard.press('t')
  await page.waitForSelector(q('timeline-row'))
  await move(ids.cards[3], ids.doing)
  await drawn(page)
  await page.keyboard.press('t')
  await page.waitForSelector(q('card-tile'))
  await drawn(page)
  const laid = await page.evaluate((id) => {
    const tile = document.querySelector('[data-test="card-tile"][data-id="' + id + '"]')
    const col = tile.closest('[data-test="list-column"]')
    const head = col.querySelector('.pf-list-head').getBoundingClientRect()
    const box = tile.getBoundingClientRect()
    return [col.getAttribute('data-id'), box.height > 20, box.top >= head.bottom - 1, box.left >= head.left - 1 && box.right <= head.right + 1]
  }, ids.cards[3])
  t.eq(laid, [ids.doing, true, true, true], 'a card moved meanwhile lies in its new list, under the head of it, in lanes too')

  // a card of a board that is not the one open
  await page.keyboard.press('t')
  await page.waitForSelector(q('timeline-row'))
  await page.selectOption(q('timeline-scope'), 'all')
  await drawn(page)
  await page.click(q('timeline-more'))
  await page.click(row(ids.shelved))
  await page.waitForSelector(q('timeline-open'))
  await page.click(q('timeline-next'))
  await drawn(page)
  t.eq([await listOf(page, ids.shelved), await page.locator(q('timeline-open')).count()], [ids.soon, 1], 'of all boards: a card moves on within its own board')
  await page.click(q('timeline-card'))
  await page.waitForSelector(q('card-dialog'))
  t.eq(await page.textContent(q('card-dialog') + ' ' + q('dialog-title')), 'Shelved', 'and its window opens')
  await page.keyboard.press('Escape')
  await page.waitForSelector(q('card-dialog'), { state: 'detached' })

  // the filter field
  await page.keyboard.press('/')
  await page.keyboard.type('card 5')
  await page.waitForFunction(() => document.querySelectorAll('[data-test="timeline-row"]').length === 1)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await drawn(page)
  t.eq([await page.isVisible(q('timeline-view')), await page.evaluate(() => document.activeElement.checkVisibility())], [true, true], 'Escape in the filter field leaves the focus on something that can be seen')
  await page.context().close()
}

async function panels() {
  const page = await start({ viewport: { width: 1280, height: 800 } })
  const text = await page.evaluate(() => JSON.stringify(window.planfile.store.data()))
  await toPanels(page)
  t.eq([await page.getAttribute('.pf-app', 'data-look'), await page.isVisible(q('sidebar')), await page.isVisible(q('numbers')), await page.isVisible(q('canvas'))], ['panels', true, true, true], 'the look is chosen in Settings: boards at the side, numbers above the board')
  const item = (id) => q('sidebar-item') + '[data-id="' + id + '"]'
  t.eq([await page.textContent(item(ids.board) + ' .pf-side-count'), await page.locator(item(ids.board) + ' .pf-side-dot').count(), await page.textContent(item('all') + ' .pf-side-count')], ['12', 1, '14'], 'each with its open cards, and a dot where something is in progress')
  await page.click(item(ids.other))
  await page.waitForFunction((id) => document.querySelector('[data-test="sidebar-item"][aria-current]').getAttribute('data-id') === id, ids.other)
  t.eq([await page.locator(q('card-tile')).count(), await focused(page)], [1, ['sidebar-item', ids.other]], 'a press opens the board, and the focus stays')
  await page.locator(q('card-tile')).first().click({ modifiers: ['Control'] })
  await page.waitForSelector(q('select-bar'))
  await page.click(item('all'))
  await page.waitForSelector(q('timeline-row'))
  await drawn(page)
  t.eq([await groups(page), await page.locator(q('select-bar')).count()], [['In progress 1', 'To do 13'], 0], 'all boards open the timeline; what was selected on the board is not any more')
  await page.click(q('view-board'))
  await page.waitForSelector(q('card-tile'))
  t.eq(await page.evaluate(() => JSON.stringify(window.planfile.store.data())), text, 'nothing of this is in the file')
  await page.click(q('view-timeline'))
  await page.click(q('timeline-range-month'))
  await page.reload()
  await page.waitForSelector(q('timeline-row'))
  t.eq([await page.getAttribute('.pf-app', 'data-look'), await page.getAttribute(q('timeline-range-month'), 'aria-pressed')], ['panels', 'true'], 'this browser remembers the look, the view and how far back')
  await page.setViewportSize({ width: 800, height: 700 })
  t.eq(await page.isVisible(q('sidebar')), false, 'a narrow window has no room for the boards at the side')
  await page.click(q('view-board'))
  await page.waitForSelector(q('card-tile'))
  await page.setViewportSize({ width: 740, height: 360 })
  t.eq([await page.isVisible(q('viewbar')), await page.isVisible(q('numbers'))], [false, false], 'in a low window the board has the height for itself')
  await page.keyboard.press('t')
  await page.waitForSelector(q('timeline-row'))
  t.eq(await page.isVisible(q('viewbar')), true, 'and the timeline keeps its way back')
  await page.context().close()
}

/** On a phone: nothing runs over the side, and what is pressed is 40 px high. */
async function phone(width, look) {
  const page = await start({ viewport: { width, height: 640 }, hasTouch: true, isMobile: true })
  if (look === 'panels') await toPanels(page)
  await toTimeline(page)
  await page.tap(row(ids.cards[0]))
  await page.waitForSelector(q('timeline-open'))
  const found = await page.evaluate(() => {
    const seen = Array.from(document.querySelectorAll('.pf-stage *')).filter((el) => el.checkVisibility() && !el.closest('.pf-tl-track'))
    return {
      over: seen.filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.className),
      small: seen.filter((el) => el.matches('button, select') && Math.min(el.getBoundingClientRect().height, el.getBoundingClientRect().width) < 40).map((el) => el.getAttribute('data-test')),
      page: document.documentElement.scrollWidth,
    }
  })
  t.eq(found, { over: [], small: [], page: width }, width + ' px, ' + look + ': nothing runs over the side, and a finger has 40 px')
  await page.context().close()
}

/** The dates above the bars: as many as there is room for, none over another, whatever the window leaves them. */
async function dates() {
  const page = await start({ viewport: { width: 1200, height: 800 } })
  await page.click(q('app-menu'))
  await page.click(q('menu-settings'))
  await page.selectOption(q('set-look'), 'panels')
  await page.keyboard.press('Escape')
  await page.click(q('view-timeline'))
  await page.waitForSelector(q('timeline-row'))
  const bad = []
  // (where a date stands goes by the time of day: this once passed in the evening and failed in the morning)
  const real = Date.now()
  for (const [hours, width] of [0, 4, 8, 12, 16, 20].flatMap((h) => [320, 390, 800, 920, 1000, 1200, 1440].map((w) => [h, w]))) {
    await page.setViewportSize({ width, height: 800 })
    await page.clock.setFixedTime(real + hours * 3600000)
    await page.click(q('view-board'))
    await page.click(q('view-timeline'))
    await page.waitForSelector(q('timeline-row'))
    await drawn(page)
    const [shown, touch] = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.pf-tl-dates > span')].map((el) => el.getBoundingClientRect()).filter((r) => r.width).sort((a, b) => a.left - b.left)
      return [all.length, all.filter((r, i) => i && r.left < all[i - 1].right + 2).length]
    })
    if (touch || shown < 3) bad.push('+' + hours + ' h, ' + width + ': ' + shown + ' shown, ' + touch + ' touch')
  }
  t.eq(bad, [], 'the dates above the timeline never run into each other, from a phone to a wide window')
  await page.context().close()
}

await Promise.all([classic(), between(), panels(), dates(), phone(320, 'classic'), phone(360, 'panels')])
t.eq(errors, [], 'no error in any of these pages')
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
