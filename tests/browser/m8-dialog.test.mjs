// M8, the board interface, second round (docs/BOARD.md): the card dialog of the built file, driven the way a person
// drives it. Clicks, drags and keys are real ones; the store is read to check what a gesture did, never to do it.
// Where a test needs something no gesture of this page makes (another tab, a picker of another module), it says so.
//
// The dialog meets the other modules through ctx.hooks, and nothing hands ctx to a test page. So the page catches
// the hooks object at the moment the dialog sets its own hook (an accessor on Object.prototype that removes itself),
// and the tests put small stand-ins there for the pickers and the archive: they record what they were called with.
// On a build that has the real modules the stand-ins replace them, so this file passes there too.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { createClock } from '../../src/core/clock.js'
import { serializeData, sortRecords } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-dialog')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const HOOKS = ['labelPicker', 'duePicker', 'movePicker', 'archiveCards']

// Runs in the page before its scripts: the log of change events, the hooks object, and what the tests read from
// the dialog, by data-test and data-id alone.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const seen = (el) => !!el && el.getClientRects().length > 0
  const text = (el) => (seen(el) ? el.textContent : null)
  window.__log = []
  window.__calls = []
  window.__anchors = {}
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (value && value.on) value.on('change', (e) => window.__log.push(e.origin + ':' + e.label))
    },
  })
  Object.defineProperty(Object.prototype, 'openCard', {
    configurable: true,
    get: () => undefined,
    set(fn) {
      delete Object.prototype.openCard
      window.__hooks = this
      this.openCard = fn
    },
  })
  // a link in a description must not take the test away from the page: the click still happens, the visit does not
  document.addEventListener('click', (event) => {
    if (event.target.closest && event.target.closest('a')) event.preventDefault()
  }, true)
  // an Escape that nobody claimed reaches the document
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.__escapes = (window.__escapes || 0) + 1
  })
  window.__b = {
    count: (name) => all(name).length,
    visible: (name) => seen(one(name)),
    text: (name) => text(one(name)),
    disabled: (name) => (one(name) ? one(name).disabled : null),
    /** [data-test of the element that has the focus, data-id of the record around it] */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const owner = el.closest('[data-id]')
      return [el.getAttribute('data-test'), owner ? owner.getAttribute('data-id') : null]
    },
    inCanvas: () => !!document.activeElement && !!document.activeElement.closest(q('canvas')),
    inDialog: () => !!document.activeElement && !!document.activeElement.closest(q('card-dialog')),
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), one('toast-text', el).textContent]),
    ui() {
      const key = Object.keys(localStorage).find((k) => k.startsWith('planfile:ui:'))
      return key ? JSON.parse(localStorage.getItem(key)) : null
    },
    tile(id) {
      const el = document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
      return el ? { title: one('card-title', el).textContent, checks: one('card-checks', el) ? one('card-checks', el).textContent : null, done: one('card-done', el).getAttribute('aria-pressed') } : null
    },
    /** The dialog as it is drawn. */
    dlg() {
      const el = one('card-dialog')
      if (!el) return null
      const due = one('dialog-due-badge', el)
      return {
        id: el.getAttribute('data-id'),
        title: text(one('dialog-title', el)),
        num: text(one('dialog-num', el)),
        where: [text(one('dialog-where', el)), text(one('dialog-list', el)), text(one('dialog-board', el))],
        done: one('dialog-done', el).getAttribute('aria-pressed'),
        labels: all('dialog-label', el).filter(seen).map((chip) => [chip.getAttribute('data-color'), chip.textContent]),
        due: seen(due) ? [due.getAttribute('data-due'), due.textContent] : null,
        items: all('dialog-check-item', el).map((li) => [li.getAttribute('data-id'), one('dialog-check-text', li) ? one('dialog-check-text', li).textContent : null, one('dialog-check-tick', li).checked]),
        count: text(one('dialog-check-count', el)),
        percent: text(one('dialog-check-percent', el)),
        bar: seen(one('dialog-check-bar', el)) ? [one('dialog-check-bar', el).getAttribute('aria-valuenow'), one('dialog-check-bar', el).getAttribute('data-all')] : null,
        banner: text(one('dialog-archived', el)),
        times: ['dialog-created', 'dialog-completed', 'dialog-archived-at'].filter((name) => seen(one(name, el))),
      }
    },
    /** The names of everything in the dialog that can be used: seen, not disabled, and named. */
    controls() {
      const el = one('card-dialog')
      const found = Array.from(el.querySelectorAll('button, input, textarea, select, [tabindex="0"]')).filter((x) => seen(x) && !x.disabled)
      return Array.from(new Set(found.map((x) => x.getAttribute('data-test') || x.tagName.toLowerCase()))).sort()
    },
    /** The description as it is rendered. */
    md() {
      const el = one('dialog-desc')
      if (!seen(el)) return null
      const count = (sel) => el.querySelectorAll(sel).length
      return { cls: el.classList.contains('pf-md'), text: el.textContent, strong: count('strong'), code: count('pre') + count('code'), quote: count('blockquote'), links: Array.from(el.querySelectorAll('a')).map((a) => [a.getAttribute('href'), a.target, a.rel]), boxes: Array.from(el.querySelectorAll('input[type="checkbox"]')).map((box) => [box.getAttribute('data-task'), box.checked, box.disabled]) }
    },
    field(name) {
      const el = one(name)
      return el ? { value: el.value, focused: document.activeElement === el, caret: [el.selectionStart, el.selectionEnd] } : null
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

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

const cardOf = (page, id) =>
  inPage(page, (x) => {
    const s = window.planfile.store
    const r = s.get(x)
    return r ? { title: s.value(r, 'title'), desc: s.value(r, 'desc') || '', done: s.value(r, 'done') === true, list: s.value(r, 'list'), archived: s.value(r, 'archived') === true, num: s.value(r, 'num') } : null
  }, id)
const checksOf = (page, id) =>
  inPage(page, (x) => {
    const s = window.planfile.store
    return s.children(x, 'check').map((r) => [r.id, s.value(r, 'text'), s.value(r, 'done') === true])
  }, id)
const outside = (page, fn, arg) => inPage(page, new Function('arg', 'return window.planfile.store.tx("From elsewhere", (tx) => (' + fn.toString() + ')(tx, arg))'), arg)

/** Whether a toast of that kind with that text is on screen (the board says its own things too, about an undo). */
const said = async (page, text, kind = 'info') => (await B(page, 'toasts')).some((x) => x[0] === kind && x[1] === text)

const pages = []
const b = await launch()

async function open(ctx, url) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' })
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

/** Put stand-ins for the hooks of the other modules in place, or take the hooks away. */
const standIns = (page, on) =>
  inPage(page, ([names, wanted]) => {
    window.__calls = []
    for (const name of names) {
      if (!wanted) {
        delete window.__hooks[name]
        continue
      }
      window.__hooks[name] = (first, anchor) => {
        window.__calls.push([name, first, anchor && anchor.getAttribute ? anchor.getAttribute('data-test') : null])
        if (anchor) window.__anchors[name] = anchor
        // the archive module archives; the pickers of this test pick nothing
        if (name === 'archiveCards') window.planfile.store.tx('Archive card', (tx) => first.forEach((id) => tx.update(id, { archived: true, archivedAt: new Date().toISOString() })))
      }
    }
  }, [HOOKS, on])
const calls = (page) =>
  inPage(page, () => {
    const made = window.__calls
    window.__calls = []
    return made
  })

function drive(page) {
  const T = (name) => page.locator(q(name))
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const item = (id) => page.locator(q('dialog-check-item') + '[data-id="' + id + '"]')
  const openBy = async (id) => {
    await card(id).locator(q('card-title')).click()
    await page.waitForSelector(q('card-dialog') + '[data-id="' + id + '"]')
  }
  /** Open a card that has no tile (archived, in an archived list, without a list), as the archive drawer will. */
  const openHook = async (id) => {
    await inPage(page, (x) => window.__hooks.openCard(x, null), id)
    await page.waitForSelector(q('card-dialog') + '[data-id="' + id + '"]')
  }
  const closed = () => until(page, () => window.__b.count('card-dialog') === 0)
  /** Leave the page as a scenario found it: nothing open, no toast, the log read. */
  const reset = async () => {
    for (let i = 0; i < 5 && (await B(page, 'count', 'card-dialog')) > 0; i++) {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(60)
    }
    while ((await T('toast-close').count()) > 0) await T('toast-close').first().click()
    await log(page)
    await calls(page)
  }
  /** Press Tab (or Shift+Tab) until the control `name` (of the record `id`) has the focus. */
  const tabTo = async (name, id = null, key = 'Tab') => {
    for (let i = 0; i < 60; i++) {
      const at = await B(page, 'focus')
      if (at && at[0] === name && (id === null || at[1] === id)) return true
      await page.keyboard.press(key)
    }
    throw new Error(key + ' never reached ' + name + (id ? ' of ' + id : '') + '; the focus is on ' + JSON.stringify(await B(page, 'focus')))
  }
  const center = async (locator) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('nothing to point at: ' + locator)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
  }
  return { T, card, item, openBy, openHook, closed, reset, tabTo, center }
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

// ---- the fixture: the small workspace, plus a list of cards made for the dialog ----
const RICH = [
  'We ship on **March 3**. The plan lives in the [release notes](https://example.com/notes) and has three parts:',
  '',
  '- [x] Freeze the feature list',
  '- [ ] Write the upgrade guide',
  '- [ ] Tell the support team',
  '',
  '### Risks',
  '',
  'The importer still drops `recur` on *some* cards. See the log:',
  '',
  '```',
  'warn  import: 3 cards without a list',
  '```',
  '',
  '> If the importer is not fixed by Friday, we ship without it.',
].join('\n')
const HOSTILE_TITLE = '<img src=x onerror="window.__pwned=1"> "quotes" & \'single\' ' + 'W'.repeat(90)
const HOSTILE_DESC = ['<script>window.__pwned = 1</' + 'script>', '', '<img src=x onerror=window.__pwned=1> and [a link](javascript:window.__pwned=1) and "quotes"', '', '- [ ] <b>task</b> ' + 'x'.repeat(120)].join('\n')
const HOSTILE_ITEM = '<svg onload="window.__pwned=1"> "item" ' + 'y'.repeat(100)
const HOSTILE_LABEL = '<b onmouseover=window.__pwned=1>bold</b>'
const TYPED = '<img src=x onerror=window.__pwned=1>'

function dialogFixture() {
  let ms = Date.now() - 3 * 3600000
  let seed = 5
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: smallWorkspace(3), clock: createClock({ now, client: 'm8dl' }), now, rand })
  const [board, second] = store.list('board')
  const labels = store.list('label')
  const pad = (n) => String(n).padStart(2, '0')
  const today = new Date()
  const ids = store.tx('fixture', (tx) => {
    const evil = tx.create('label', { name: HOSTILE_LABEL, color: 'red' })
    const work = tx.create('list', { board: board.id, name: 'Dialog' })
    const other = tx.create('list', { board: board.id, name: 'Elsewhere' })
    const rich = tx.create('card', { list: work, title: 'Plan the spring release', desc: RICH, labels: [labels[0].id, labels[3].id], due: '2020-02-02' })
    const items = ['Book the room', 'Invite the team', 'Order lunch', 'Print the agenda', 'Send the notes'].map((text) => tx.create('check', { card: rich, text }))
    tx.update(items[0], { done: true })
    tx.update(items[2], { done: true })
    const plain = tx.create('card', { list: work, title: 'Plain card' })
    const hostile = tx.create('card', { list: work, title: HOSTILE_TITLE, desc: HOSTILE_DESC, labels: [evil] })
    const hostileItem = tx.create('check', { card: hostile, text: HOSTILE_ITEM })
    const victim = tx.create('card', { list: work, title: 'Deleted from elsewhere' })
    const victimItems = ['First', 'Second', 'Third'].map((text) => tx.create('check', { card: victim, text }))
    const keys = tx.create('card', { list: work, title: 'Keyboard only' })
    const saver = tx.create('card', { list: work, title: 'Saved once per action', desc: '- [ ] a task\n- [ ] another' })
    const gone = tx.create('card', { list: work, title: 'Goes to the archive' })
    const soon = tx.create('card', { list: work, title: 'Due today', due: today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate()) })
    const later = tx.create('card', { list: work, title: 'Due far ahead', due: '2099-01-01T09:30' })
    const finished = tx.create('card', { list: work, title: 'Done in time', due: '2020-03-03', done: true, doneAt: new Date(ms).toISOString() })
    const archived = tx.create('card', { list: work, title: 'Put away last week', desc: 'Still here, in the archive.', archived: true, archivedAt: new Date(ms).toISOString(), done: true, doneAt: new Date(ms - 86400000).toISOString() })
    const old = tx.create('list', { board: board.id, name: 'Old stuff', archived: true })
    const inOld = tx.create('card', { list: old, title: 'In an archived list' })
    const far = store.children(second.id, 'list')[0]
    const elsewhere = tx.create('card', { list: far.id, title: 'On the other board' })
    return { work, other, rich, items, plain, hostile, hostileItem, evil, victim, victimItems, keys, saver, gone, soon, later, finished, archived, old, inOld, elsewhere }
  })
  const names = { labels: [labels[0], labels[3]].map((l) => [store.value(l, 'color'), store.value(l, 'name')]), second: store.value(second, 'name'), far: store.value(store.children(second.id, 'list')[0], 'name'), spare: labels[1].id }
  // a card whose list is gone: the file can hold one (docs/API.md, orphans), no transaction can make one
  const raw = JSON.parse(JSON.stringify(store.data()))
  raw.records.push({ id: 'c_orphan', type: 'card', list: 'l_gone', title: 'Orphaned card', c: raw.hlc, pos: 'a0' })
  ids.orphan = 'c_orphan'
  return { ids, names, text: fileWith(html, serializeData({ ...raw, records: sortRecords(raw.records.map(canonRecord)) })) }
}

const fx = dialogFixture()
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD)) throw new Error('the fixture does not start its data with ' + HEAD)
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')

try {
  // =================================================================================================================
  // The main page: connected to its stand-in file, with stand-ins for the hooks of the other modules.
  // =================================================================================================================
  const FILE = 'm8-dialog.html'
  b.server.put('/' + FILE, fx.text)
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await open(ctx, '/' + FILE)
  const { T, card, item, openBy, openHook, closed, reset, tabTo, center } = drive(page)
  const ids = fx.ids
  await inPage(page, async (name) => {
    await window.__t.seed(name, await (await fetch(location.href)).text())
    await window.__t.link(name)
    await window.__t.saved()
  }, FILE)
  await page.waitForSelector(q('card-tile') + '[data-id="' + ids.rich + '"]')
  await standIns(page, true)
  await log(page)

  await scenario('opening, looking, closing', async () => {
    t.eq([await inPage(page, () => typeof window.__hooks.openCard), await B(page, 'count', 'card-dialog')], ['function', 0], 'the dialog sets the hook openCard, and nothing is open at first')
    await openBy(ids.rich)
    const stored = await cardOf(page, ids.rich)
    const shown = await B(page, 'dlg')
    t.eq([shown.id, shown.title, shown.num, shown.where, shown.done], [ids.rich, 'Plan the spring release', '#' + stored.num, ['in list', 'Dialog', null], 'false'], 'a click on a tile opens its card: the title, the number and "in list <name>"')
    t.eq(shown.labels, fx.names.labels, 'its labels as chips, with their colours and names')
    t.ok(shown.due && shown.due[0] === 'overdue' && /Feb 2, 2020/.test(shown.due[1]) && /Overdue/.test(shown.due[1]), 'the due badge is coloured by state as on the tile, and says the date and "Overdue"', JSON.stringify(shown.due))
    t.eq([shown.items, shown.count, shown.percent, shown.bar], [await checksOf(page, ids.rich), '2/5', '40%', ['40', 'false']], 'the checklist in the order of the store, with n/m, the percentage and a progress bar')
    t.eq([shown.banner, shown.times], [null, ['dialog-created']], 'no banner; the foot says when the card was created, and nothing about completing or archiving')
    t.ok(/^Created \w+ \d+, \d{4}/.test(await B(page, 'text', 'dialog-created')), 'the creation time is read from the stamp of the record', await B(page, 'text', 'dialog-created'))
    const md = await B(page, 'md')
    t.eq([md.cls, md.strong, md.code > 0, md.quote, md.links, md.boxes], [true, 1, true, 1, [['https://example.com/notes', '_blank', 'noopener noreferrer']], [['0', true, false], ['1', false, false], ['2', false, false]]], 'the description is rendered Markdown inside .pf-md: bold, code, a quote, a link that opens elsewhere, task boxes')
    const sheet = await inPage(page, () => {
      const el = document.querySelector('[data-test="card-dialog"]')
      const box = el.getBoundingClientRect()
      const cols = getComputedStyle(el.querySelector('.pf-dlg-cols')).gridTemplateColumns.split(' ').length
      return [el.getAttribute('role'), el.getAttribute('aria-modal'), el.getAttribute('aria-label'), el.getAttribute('data-size'), Math.round(box.width), Math.round(box.top), cols]
    })
    t.eq(sheet, ['dialog', 'true', 'Card: Plan the spring release', 'wide', 768, 48, 2], 'it is a sheet of size wide, labelled with the title, starting below the top edge, in two columns')
    t.eq([await log(page), await B(page, 'toasts'), await B(page, 'focus')], [[], [], ['card-dialog', ids.rich]], 'opening changes nothing, says nothing, and the dialog has the focus')

    // Tab stays inside
    const outsideAt = []
    for (let i = 0; i < 34; i++) {
      await page.keyboard.press(i < 28 ? 'Tab' : 'Shift+Tab')
      if (!(await B(page, 'inDialog'))) outsideAt.push(i)
    }
    t.eq(outsideAt, [], 'Tab and Shift+Tab stay inside the dialog')

    await T('dialog-close').click()
    await closed()
    t.eq([await B(page, 'count', 'card-dialog'), await B(page, 'focus')], [0, ['card-tile', ids.rich]], 'the close button closes it, and the focus returns to the tile it was opened from')
    await openBy(ids.rich)
    await page.keyboard.press('Escape')
    await closed()
    t.eq([await B(page, 'count', 'card-dialog'), await B(page, 'focus')], [0, ['card-tile', ids.rich]], 'Escape closes it, with the focus back on the tile')
    await openBy(ids.rich)
    await page.mouse.click(40, 500)
    await closed()
    // the press that closed the sheet lands beside it and takes the focus along; the next paint gives it back
    await until(page, () => window.__b.focus() !== null)
    t.eq([await B(page, 'count', 'card-dialog'), await B(page, 'focus'), await log(page)], [0, ['card-tile', ids.rich], []], 'a click beside it closes it too, with the focus back on the tile; none of this changed the store')
    await card(ids.plain).focus()
    await page.keyboard.press('Enter')
    await see(page, 'dlg', [], { ...(await B(page, 'dlg')), id: ids.plain, title: 'Plain card' }, 'Enter on a tile opens its card')
    const empty = await B(page, 'dlg')
    t.eq([empty.labels, empty.due, empty.items, empty.count, empty.bar, await B(page, 'md')], [[], null, [], null, null, null], 'a card with nothing on it shows no chips, no badge, no progress and no description')
    t.eq([await B(page, 'text', 'dialog-labels'), await B(page, 'text', 'dialog-due'), await B(page, 'text', 'dialog-desc-add'), await B(page, 'text', 'dialog-check-add')], ['Add labels', 'Add due date', 'Add a more detailed description…', 'Add an item'], 'but "Add labels", "Add due date", a quiet description target and "Add an item"')
    await reset()
  })

  await scenario('the hooks of the other modules', async () => {
    await standIns(page, false)
    await openBy(ids.plain)
    const bare = await B(page, 'controls')
    t.eq(['dialog-act-labels', 'dialog-act-due', 'dialog-act-move', 'dialog-act-archive', 'dialog-labels', 'dialog-due', 'dialog-list'].filter((name) => bare.includes(name)), [], 'rule 13: without the hooks there is no Labels, Due date, Move or Archive, no "Add labels", no "Add due date", and the list is not a button to press')
    t.ok(bare.includes('dialog-act-duplicate') && bare.includes('dialog-title') && bare.includes('dialog-desc-add') && bare.includes('dialog-check-add'), 'what the dialog does by itself is still there', bare.join(' '))
    t.eq([await B(page, 'text', 'dialog-list'), await B(page, 'disabled', 'dialog-list')], ['Dialog', true], 'the name of the list is still shown')
    await reset()
    await openBy(ids.rich)
    t.eq([(await B(page, 'dlg')).labels.length, await B(page, 'disabled', 'dialog-labels'), (await B(page, 'dlg')).due[0], await B(page, 'disabled', 'dialog-due')], [2, true, 'overdue', true], 'labels and a due date that exist are shown without the hooks, and cannot be pressed')
    await reset()

    await standIns(page, true)
    await openBy(ids.plain)
    for (const name of ['dialog-labels', 'dialog-due', 'dialog-list', 'dialog-act-labels', 'dialog-act-due', 'dialog-act-move']) await T(name).click()
    t.eq(await calls(page), [['labelPicker', ids.plain, 'dialog-labels'], ['duePicker', ids.plain, 'dialog-due'], ['movePicker', ids.plain, 'dialog-list'], ['labelPicker', ids.plain, 'dialog-act-labels'], ['duePicker', ids.plain, 'dialog-act-due'], ['movePicker', ids.plain, 'dialog-act-move']], 'with the hooks (read when the dialog opens, not when it mounts): each picker is called with the card and the button as its anchor')
    // What a picker then does: the anchors must live through it.
    await outside(page, (tx, [id, label, list]) => {
      tx.update(id, { labels: [label], due: '2099-05-05' })
      tx.move(id, { parent: list })
    }, [ids.plain, fx.names.spare, ids.other])
    await until(page, () => window.__b.dlg().labels.length === 1 && window.__b.dlg().where[1] === 'Elsewhere')
    const after = await B(page, 'dlg')
    const anchors = await inPage(page, () => ['labelPicker', 'duePicker', 'movePicker'].map((name) => window.__anchors[name].isConnected && window.__anchors[name].getClientRects().length > 0))
    t.eq([after.labels.length, after.due && after.due[0], after.where, anchors], [1, 'later', ['in list', 'Elsewhere', null], [true, true, true]], 'the first label, a date and a move are drawn inside the same buttons: the anchor of an open picker is never replaced')
    await inPage(page, () => window.planfile.store.undo())
    await until(page, () => window.__b.dlg().labels.length === 0)
    await reset()

    // Archive goes through the hook; the dialog closes.
    await openBy(ids.gone)
    await T('dialog-act-archive').click()
    await closed()
    await until(page, (x) => window.__b.tile(x) === null && window.__b.focus() !== null, ids.gone)
    t.eq([await calls(page), await B(page, 'count', 'card-dialog'), (await cardOf(page, ids.gone)).archived, await log(page)], [[['archiveCards', [ids.gone], null]], 0, true, ['local:Archive card']], 'Archive calls archiveCards([id]) and the dialog closes')
    t.eq([await B(page, 'tile', ids.gone), await B(page, 'inCanvas')], [null, true], 'the tile is gone, so the focus goes to the canvas')
    await reset()
  })

  await scenario('title and done tick', async () => {
    await openBy(ids.plain)
    await T('dialog-title').click()
    t.eq(await B(page, 'field', 'dialog-title-input'), { value: 'Plain card', focused: true, caret: [0, 10] }, 'a click on the title edits it in place: the text is selected')
    await page.keyboard.type('Renamed by pointer')
    await page.keyboard.press('Enter')
    await see(page, 'text', ['dialog-title'], 'Renamed by pointer', 'Enter saves the title')
    await until(page, (x) => window.__b.tile(x).title === 'Renamed by pointer', ids.plain)
    t.eq([(await cardOf(page, ids.plain)).title, await log(page), await B(page, 'focus'), (await B(page, 'tile', ids.plain)).title, await B(page, 'count', 'dialog-title-input')], ['Renamed by pointer', ['local:Rename card'], ['dialog-title', ids.plain], 'Renamed by pointer', 0], 'one transaction "Rename card"; the focus is back on the title and the tile behind shows it')
    await T('dialog-title').click()
    await page.keyboard.type('thrown away')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-title-input'), await B(page, 'text', 'dialog-title'), await B(page, 'count', 'card-dialog'), await log(page)], [0, 'Renamed by pointer', 1, []], 'Escape reverts the title and closes the field only: the dialog stays open')
    await T('dialog-title').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('   ')
    await page.keyboard.press('Enter')
    t.eq([await B(page, 'count', 'dialog-title-input'), await B(page, 'text', 'dialog-title'), await log(page), await B(page, 'toasts')], [0, 'Renamed by pointer', [], []], 'an empty title is refused and reverts, without a word')
    await T('dialog-title').click()
    await page.keyboard.type('Plain card')
    await page.locator(q('dialog-check-section') + ' h3').click()
    await see(page, 'text', ['dialog-title'], 'Plain card', 'leaving the field saves the title')
    t.eq([await log(page), (await cardOf(page, ids.plain)).title], [['local:Rename card'], 'Plain card'], 'in one transaction')

    await T('dialog-done').click()
    await see(page, 'dlg', [], { ...(await B(page, 'dlg')), done: 'true', times: ['dialog-created', 'dialog-completed'] }, 'the done tick marks the card done, and the foot says when it was completed')
    await until(page, (x) => window.__b.tile(x).done === 'true', ids.plain)
    t.eq([(await cardOf(page, ids.plain)).done, await log(page), (await B(page, 'tile', ids.plain)).done], [true, ['local:Mark card done'], 'true'], 'in one transaction, and the tile behind follows')
    await T('dialog-done').click()
    await see(page, 'dlg', [], { ...(await B(page, 'dlg')), done: 'false', times: ['dialog-created'] }, 'a second click takes it back')
    t.eq(await log(page), ['local:Mark card not done'], 'in one transaction')
    await reset()
    for (const [id, state, word] of [[ids.soon, 'soon', 'Due soon'], [ids.later, 'later', ''], [ids.finished, 'done', 'Done']]) {
      await openBy(id)
      const due = (await B(page, 'dlg')).due
      t.ok(due[0] === state && (word ? due[1].includes(word) : !/Overdue|Due soon|Done/.test(due[1])), 'the due badge of a card that is ' + state + ' says so', JSON.stringify(due))
      await reset()
    }
  })

  await scenario('description', async () => {
    await openBy(ids.plain)
    t.eq([await B(page, 'visible', 'dialog-desc-edit'), await B(page, 'visible', 'dialog-desc-add')], [false, true], 'an empty description offers the quiet target and no Edit button')
    await T('dialog-desc-add').click()
    t.eq(await B(page, 'field', 'dialog-desc-input'), { value: '', focused: true, caret: [0, 0] }, 'a click on it opens a textarea')
    const h0 = await inPage(page, () => document.querySelector('[data-test="dialog-desc-input"]').offsetHeight)
    await page.keyboard.type('First line')
    for (let i = 0; i < 12; i++) await page.keyboard.press('Enter')
    await page.keyboard.type('last line')
    const grown = await inPage(page, () => {
      const el = document.querySelector('[data-test="dialog-desc-input"]')
      return [el.offsetHeight, el.scrollHeight <= el.clientHeight + 2]
    })
    t.ok(grown[0] > h0 + 100 && grown[1], 'the textarea grows with its content and never scrolls inside', JSON.stringify([h0, grown]))
    await page.keyboard.press('Control+Enter')
    await see(page, 'count', ['dialog-desc-input'], 0, 'Ctrl+Enter saves and closes the editor')
    t.eq([(await cardOf(page, ids.plain)).desc, await log(page), await B(page, 'focus'), (await B(page, 'md')).text], ['First line' + '\n'.repeat(12) + 'last line', ['local:Edit description'], ['dialog-desc-edit', ids.plain], 'First linelast line'], 'one transaction "Edit description"; the text is rendered and the focus is on Edit')

    await T('dialog-desc').locator('p').first().click({ position: { x: 4, y: 6 } })
    const opened = await B(page, 'field', 'dialog-desc-input')
    t.eq([opened.focused, opened.caret[0] === opened.value.length], [true, true], 'a click on the rendered text edits it, with the caret at the end')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-desc-input'), await B(page, 'count', 'dialog-desc-draft'), await B(page, 'count', 'card-dialog'), await B(page, 'focus')], [0, 0, 1, ['dialog-desc-edit', ids.plain]], 'Escape on an unchanged description closes the editor only, and asks nothing')
    await T('dialog-desc-edit').click()
    await page.keyboard.type(' and more')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-desc-input'), await B(page, 'count', 'card-dialog'), await B(page, 'visible', 'dialog-desc-draft'), await log(page)], [0, 1, true, []], 'Escape on a changed one closes the editor, not the dialog, writes nothing, and a quiet line keeps what was typed')
    await T('dialog-desc-resume').click()
    t.ok((await B(page, 'field', 'dialog-desc-input')).value.endsWith('last line and more'), '"Keep editing" brings the half-typed text back')
    await T('dialog-desc-cancel').click()
    t.eq([await B(page, 'count', 'dialog-desc-input'), await B(page, 'count', 'dialog-desc-draft'), await log(page)], [0, 0, []], 'Cancel throws the edit away: no draft, no transaction')
    await T('dialog-desc-edit').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Short now')
    await T('dialog-desc-save').click()
    await see(page, 'count', ['dialog-desc-input'], 0, 'the Save button saves')
    t.eq([(await cardOf(page, ids.plain)).desc, await log(page)], ['Short now', ['local:Edit description']], 'in one transaction')
    await T('dialog-desc-edit').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Control+Enter')
    await see(page, 'visible', ['dialog-desc-add'], true, 'a description saved empty is cleared: the quiet target is back')
    t.eq([(await cardOf(page, ids.plain)).desc, await log(page)], ['', ['local:Edit description']], 'in one transaction')
    await reset()

    // links and task boxes are not "a click on the description"
    await openBy(ids.rich)
    await T('dialog-desc').locator('a').click()
    t.eq([await B(page, 'count', 'dialog-desc-input'), page.context().pages().length], [0, 1], 'a click on a link does not open the editor')
    await T('dialog-desc').locator('input[data-task="1"]').click()
    await until(page, () => window.__b.md().boxes[1][1] === true)
    t.eq([(await B(page, 'md')).boxes.map((x) => x[1]), (await cardOf(page, ids.rich)).desc.includes('- [x] Write the upgrade guide'), await log(page), await B(page, 'count', 'dialog-desc-input')], [[true, true, false], true, ['local:Tick task'], 0], 'ticking a task box writes the description in one transaction "Tick task", and does not open the editor')
    t.eq(await inPage(page, () => document.activeElement.getAttribute('data-task')), '1', 'the box keeps the focus though the text was rendered again')
    await page.keyboard.press('Space')
    await until(page, () => window.__b.md().boxes[1][1] === false)
    await page.keyboard.press('Space')
    await until(page, () => window.__b.md().boxes[1][1] === true)
    await page.keyboard.press('Space')
    await until(page, () => window.__b.md().boxes[1][1] === false)
    t.eq([(await cardOf(page, ids.rich)).desc, await log(page), await inPage(page, () => document.activeElement.getAttribute('data-task'))], [RICH, ['local:Tick task', 'local:Tick task', 'local:Tick task'], '1'], 'Space ticks it again and again from the keyboard: the focus stays on the box each time')

    // a change from elsewhere while the description is being edited
    await T('dialog-desc-edit').click()
    await page.keyboard.type(' HALF')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    const before = await B(page, 'field', 'dialog-desc-input')
    await outside(page, (tx, id) => tx.update(id, { title: 'Renamed elsewhere' }), ids.rich)
    await see(page, 'text', ['dialog-title'], 'Renamed elsewhere', 'a change from elsewhere shows in the open dialog')
    t.eq([await B(page, 'field', 'dialog-desc-input'), await B(page, 'visible', 'dialog-desc-conflict')], [before, false], 'the half-typed description kept its text, its focus and its caret, and there is nothing to warn about')
    await outside(page, (tx, id) => tx.update(id, { desc: 'Theirs, written in another tab.' }), ids.rich)
    await see(page, 'visible', ['dialog-desc-conflict'], true, 'when the stored description changes underneath, a quiet line says so')
    t.eq([await B(page, 'field', 'dialog-desc-input'), await B(page, 'visible', 'dialog-desc-theirs')], [before, true], 'what was typed is not overwritten; "Use theirs" is offered')
    await T('dialog-desc-theirs').click()
    t.eq([(await B(page, 'field', 'dialog-desc-input')).value, (await B(page, 'field', 'dialog-desc-input')).focused, await B(page, 'visible', 'dialog-desc-conflict')], ['Theirs, written in another tab.', true, false], '"Use theirs" takes the stored text into the editor')
    await page.keyboard.type(' Mine on top.')
    await outside(page, (tx, id) => tx.update(id, { desc: 'Theirs again.' }), ids.rich)
    await see(page, 'visible', ['dialog-desc-conflict'], true, 'a second change underneath is noticed too')
    await T('dialog-desc-save').click()
    await see(page, 'count', ['dialog-desc-input'], 0, 'Save, said knowingly, writes what the editor holds')
    t.eq((await cardOf(page, ids.rich)).desc, 'Theirs, written in another tab. Mine on top.', 'the stored description is the one saved')
    await log(page)

    // a half-typed description survives closing the dialog
    await T('dialog-desc-edit').click()
    await page.keyboard.type(' Unfinished')
    await page.mouse.click(40, 500)
    await closed()
    await openBy(ids.rich)
    t.eq([await B(page, 'visible', 'dialog-desc-draft'), await log(page)], [true, []], 'closing the dialog with a half-typed description writes nothing; opening the card again offers the text back')
    await T('dialog-desc-discard').click()
    t.eq([await B(page, 'count', 'dialog-desc-draft'), await B(page, 'inDialog')], [0, true], '"Discard" drops it')
    await inPage(page, ([id, text]) => window.planfile.store.tx('Fixture', (tx) => tx.update(id, { desc: text, title: 'Plan the spring release' })), [ids.rich, RICH])
    await reset()
  })

  await scenario('checklist', async () => {
    await openBy(ids.rich)
    const [a, bb, c, dd, e] = ids.items
    await item(bb).locator(q('dialog-check-tick')).click()
    await see(page, 'text', ['dialog-check-count'], '3/5', 'a click on the box of an item ticks it')
    await until(page, (x) => window.__b.tile(x).checks === '3/5', ids.rich)
    t.eq([(await B(page, 'dlg')).percent, (await B(page, 'dlg')).bar, (await checksOf(page, ids.rich))[1][2], await log(page), (await B(page, 'tile', ids.rich)).checks], ['60%', ['60', 'false'], true, ['local:Tick checklist item'], '3/5'], 'one transaction; the progress and the tile behind follow')
    await item(bb).locator(q('dialog-check-tick')).click()
    await see(page, 'text', ['dialog-check-count'], '2/5', 'and unticks it')
    t.eq(await log(page), ['local:Untick checklist item'], 'in one transaction')

    await item(bb).locator(q('dialog-check-text')).click()
    t.eq(await B(page, 'field', 'dialog-check-input'), { value: 'Invite the team', focused: true, caret: [0, 15] }, 'a click on the text of an item edits it in place')
    await page.keyboard.type('Invite everyone')
    await page.keyboard.press('Enter')
    await see(page, 'count', ['dialog-check-input'], 0, 'Enter saves it')
    t.eq([(await checksOf(page, ids.rich))[1][1], await log(page), await B(page, 'focus')], ['Invite everyone', ['local:Edit checklist item'], ['dialog-check-text', bb]], 'in one transaction, with the focus back on the item')
    await item(bb).locator(q('dialog-check-text')).click()
    await page.keyboard.type('no')
    await page.keyboard.press('Escape')
    await item(bb).locator(q('dialog-check-text')).click()
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    t.eq([await B(page, 'count', 'dialog-check-input'), (await checksOf(page, ids.rich))[1][1], await log(page), await B(page, 'count', 'card-dialog')], [0, 'Invite everyone', [], 1], 'Escape reverts it, an empty text is refused, and neither closes the dialog')

    await item(c).hover()
    await item(c).locator(q('dialog-check-delete')).click()
    await until(page, () => window.__b.dlg().items.length === 4)
    t.eq([(await checksOf(page, ids.rich)).map((x) => x[0]), await log(page), await said(page, 'Checklist item deleted'), await B(page, 'inDialog')], [[a, bb, dd, e], ['local:Delete checklist item'], true, true], 'the x of an item deletes it in one transaction, a toast offers Undo, and the focus stays in the dialog')
    await T('toast-action').last().click()
    await until(page, () => window.__b.dlg().items.length === 5)
    t.eq([(await B(page, 'dlg')).items, await log(page)], [await checksOf(page, ids.rich), ['undo:Delete checklist item']], 'Undo in the toast puts it back where it was')
    t.eq((await checksOf(page, ids.rich)).map((x) => x[0]), [a, bb, c, dd, e], 'in the same place')

    // adding
    await T('dialog-check-add').click()
    await page.keyboard.type('One more')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.dlg().items.length === 6)
    t.eq([await B(page, 'field', 'dialog-check-new'), (await checksOf(page, ids.rich)).map((x) => x[1]).slice(-1), await log(page)], [{ value: '', focused: true, caret: [0, 0] }, ['One more'], ['local:Add checklist item']], '"Add an item": Enter adds it at the end, and the input stays open and empty for the next')
    await page.keyboard.press('Enter')
    t.eq(await log(page), [], 'Enter on an empty input adds nothing')
    await inPage(page, () => navigator.clipboard.writeText('Alpha\n  Beta  \n\nGamma\n'))
    await page.keyboard.press('Control+v')
    await until(page, () => window.__b.dlg().items.length === 9)
    t.eq([(await checksOf(page, ids.rich)).map((x) => x[1]).slice(-3), await log(page), (await B(page, 'field', 'dialog-check-new')).value, await said(page, '3 items added')], [['Alpha', 'Beta', 'Gamma'], ['local:Add 3 checklist items'], '', true], 'several pasted lines become several items in ONE transaction, and a toast offers Undo')
    await T('toast-action').last().click()
    await until(page, () => window.__b.dlg().items.length === 6)
    t.eq(await log(page), ['undo:Add 3 checklist items'], 'which takes all three back in one step')
    await T('dialog-check-new').click()
    await page.keyboard.type('left unfinished')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-check-new'), await B(page, 'count', 'card-dialog'), await B(page, 'focus'), await log(page)], [0, 1, ['dialog-check-add', ids.rich], []], 'Escape closes the input only, and adds nothing')
    await T('dialog-check-add').click()
    t.eq((await B(page, 'field', 'dialog-check-new')).value, 'left unfinished', 'what was typed and not added is there when the input is opened again')
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await T('dialog-check-cancel').click()

    // reordering with the pointer
    const order = async () => (await checksOf(page, ids.rich)).map((x) => x[0])
    const start = await order()
    const grip = async (id) => {
      await item(id).hover()
      return center(item(id).locator(q('dialog-check-grip')))
    }
    let from = await grip(a)
    let to = await center(item(c))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 1, from.y + 8)
    await page.mouse.move(from.x + 1, to.y + 12)
    const flying = await inPage(page, () => [document.querySelectorAll('[data-test="dialog-check-item"][data-dragging]').length, document.querySelectorAll('[data-test="dialog-check-item"][data-drop]').length])
    await page.mouse.up()
    await until(page, (id) => window.__b.dlg().items[2][0] === id, a)
    t.eq([flying, await order(), await log(page), (await B(page, 'dlg')).items.map((x) => x[0])], [[1, 1], [bb, c, a, ...start.slice(3)], ['local:Move checklist item'], [bb, c, a, ...start.slice(3)]], 'dragging an item by its grip moves it: the row follows the pointer, a line shows where it lands, one transaction')
    await inPage(page, () => window.planfile.store.undo())
    await until(page, (id) => window.__b.dlg().items[0][0] === id, a)
    t.eq([await order(), await log(page)], [start, ['undo:Move checklist item']], 'one undo puts it back')
    from = await grip(a)
    to = await center(item(dd))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 8)
    await page.mouse.move(from.x, to.y)
    await page.keyboard.press('Escape')
    const cancelled = await inPage(page, () => document.querySelectorAll('[data-test="dialog-check-item"][data-dragging]').length)
    await page.mouse.up()
    t.eq([cancelled, await order(), await log(page), await B(page, 'count', 'card-dialog')], [0, start, [], 1], 'Escape cancels a drag in flight and nothing else: no transaction, the dialog stays open')
    from = await grip(bb)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 8)
    await page.mouse.move(from.x, from.y + 2)
    await page.mouse.up()
    t.eq([await order(), await log(page)], [start, []], 'an item let go where it lies makes no transaction')
    // a drag in flight lives through a repaint, and ends quietly when its item goes
    from = await grip(a)
    to = await center(item(bb))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 8)
    await outside(page, (tx, id) => tx.update(id, { text: 'Changed in flight' }), e)
    await until(page, (id) => window.__b.dlg().items.some((x) => x[0] === id && x[1] === 'Changed in flight'), e)
    await page.mouse.move(from.x, to.y + 14)
    await page.mouse.up()
    await until(page, (id) => window.__b.dlg().items[1][0] === id, a)
    t.eq([(await order()).slice(0, 2), await log(page)], [[bb, a], ['local:From elsewhere', 'local:Move checklist item']], 'a drag goes on through a repaint from an outside change')
    from = await grip(bb)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 40)
    await outside(page, (tx, id) => tx.remove(id), bb)
    await until(page, (id) => !window.__b.dlg().items.some((x) => x[0] === id), bb)
    await page.mouse.move(from.x, from.y + 80)
    await page.mouse.up()
    t.eq([await log(page), await inPage(page, () => document.querySelectorAll('[data-dragging], [data-drop]').length)], [['local:From elsewhere'], 0], 'and when the item in flight is deleted elsewhere the drag ends quietly')

    // hiding ticked items is interface state
    const all = await checksOf(page, ids.rich)
    await T('dialog-check-hide').click()
    await until(page, (n) => window.__b.dlg().items.length === n, all.filter((x) => !x[2]).length)
    t.eq([(await B(page, 'dlg')).items, await B(page, 'text', 'dialog-check-hide'), await log(page), (await B(page, 'ui')).hideChecked, (await B(page, 'dlg')).count], [all.filter((x) => !x[2]), 'Show checked items (' + all.filter((x) => x[2]).length + ')', [], true, all.filter((x) => x[2]).length + '/' + all.length], '"Hide checked items" hides them and says how many: interface state (rule 8), no transaction, and the count still counts all')
    const open1 = all.find((x) => !x[2])
    await item(open1[0]).locator(q('dialog-check-tick')).click()
    await until(page, (id) => !window.__b.dlg().items.some((x) => x[0] === id), open1[0])
    t.eq([await log(page), await B(page, 'inDialog')], [['local:Tick checklist item'], true], 'an item ticked while they are hidden goes out of sight, and the focus stays in the dialog')
    await T('dialog-check-hide').click()
    await until(page, (n) => window.__b.dlg().items.length === n, all.length)
    t.eq([(await B(page, 'ui')).hideChecked, await log(page)], [false, []], 'the same button shows them again')

    await T('dialog-check-clear').click()
    await until(page, () => window.__b.dlg().items.length === 0)
    t.eq([await checksOf(page, ids.rich), await log(page), await said(page, 'Checklist deleted'), await B(page, 'visible', 'dialog-check-clear'), await B(page, 'inDialog')], [[], ['local:Delete checklist'], true, false, true], '"Delete checklist" removes every item in one transaction and offers Undo; with nothing left the button is gone')
    await T('toast-action').last().click()
    await until(page, (n) => window.__b.dlg().items.length === n, all.length)
    t.eq([(await checksOf(page, ids.rich)).map((x) => x[0]), await log(page)], [all.map((x) => x[0]), ['undo:Delete checklist']], 'one Undo brings the whole checklist back, in order')
    await reset()
  })

  await scenario('by keyboard alone', async () => {
    const id = ids.keys
    await card(id).focus()
    await page.keyboard.press('Enter')
    await see(page, 'focus', [], ['card-dialog', id], 'Enter on the tile opens the dialog and gives it the focus')
    await tabTo('dialog-done')
    await page.keyboard.press('Space')
    await page.keyboard.press('Space')
    t.eq([await log(page), await B(page, 'focus')], [['local:Mark card done', 'local:Mark card not done'], ['dialog-done', id]], 'Tab reaches the done tick; Space marks the card done and not done')
    await tabTo('dialog-title')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Typed title')
    await page.keyboard.press('Enter')
    t.eq([(await cardOf(page, id)).title, await log(page), await B(page, 'focus')], ['Typed title', ['local:Rename card'], ['dialog-title', id]], 'Enter on the title edits it, Enter saves it')
    await tabTo('dialog-list')
    await page.keyboard.press('Enter')
    await tabTo('dialog-labels')
    await page.keyboard.press('Enter')
    await tabTo('dialog-due')
    await page.keyboard.press('Enter')
    t.eq(await calls(page), [['movePicker', id, 'dialog-list'], ['labelPicker', id, 'dialog-labels'], ['duePicker', id, 'dialog-due']], 'the list, "Add labels" and "Add due date" call their pickers from the keyboard')
    await tabTo('dialog-desc-add')
    await page.keyboard.press('Enter')
    await page.keyboard.type('- [ ] typed task')
    await page.keyboard.press('Control+Enter')
    await see(page, 'focus', [], ['dialog-desc-edit', id], 'the description is typed and saved with Ctrl+Enter; the focus lands on Edit')
    await page.keyboard.press('Enter')
    await page.keyboard.type(' x')
    await page.keyboard.press('Escape')
    await tabTo('dialog-desc-discard')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    await until(page, () => window.__b.md().boxes[0][1] === true)
    t.eq([(await cardOf(page, id)).desc, await log(page), await B(page, 'count', 'card-dialog')], ['- [x] typed task', ['local:Edit description', 'local:Tick task'], 1], 'Edit, Escape and Discard by keys; then Tab reaches the task box and Space ticks it')

    await tabTo('dialog-check-add')
    await page.keyboard.press('Enter')
    for (const text of ['Aa', 'Bb', 'Cc']) {
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
    }
    await page.keyboard.press('Escape')
    const made = await checksOf(page, id)
    t.eq([made.map((x) => x[1]), await log(page), await B(page, 'focus')], [['Aa', 'Bb', 'Cc'], ['local:Add checklist item', 'local:Add checklist item', 'local:Add checklist item'], ['dialog-check-add', id]], 'three items are added with Enter, Enter, Enter; Escape closes the input and the focus is on "Add an item"')
    const [ia, ib, ic] = made.map((x) => x[0])
    await tabTo('dialog-check-text', ic, 'Shift+Tab')
    await page.keyboard.press('Alt+ArrowUp')
    await page.keyboard.press('Alt+ArrowUp')
    await page.keyboard.press('Alt+ArrowUp')
    await until(page, (x) => window.__b.dlg().items[0][0] === x, ic)
    t.eq([(await checksOf(page, id)).map((x) => x[0]), await log(page), await B(page, 'focus')], [[ic, ia, ib], ['local:Move checklist item', 'local:Move checklist item'], ['dialog-check-text', ic]], 'Alt+ArrowUp moves the item up a step at a time and stops at the top; the focus travels with it')
    await inPage(page, () => window.planfile.store.undo())
    await until(page, (x) => window.__b.dlg().items[2][0] === x, ic)
    t.eq([(await checksOf(page, id)).map((x) => x[0]), await B(page, 'focus')], [[ia, ib, ic], ['dialog-check-text', ic]], 'steps made in quick succession are one undo step (coalesce)')
    await inPage(page, () => window.planfile.store.redo())
    await until(page, (x) => window.__b.dlg().items[0][0] === x, ic)
    await page.keyboard.press('Alt+ArrowDown')
    await until(page, (x) => window.__b.dlg().items[1][0] === x, ic)
    await log(page)
    t.eq((await checksOf(page, id)).map((x) => x[0]), [ia, ic, ib], 'Alt+ArrowDown moves it down')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Space')
    await until(page, (x) => window.__b.dlg().items.some((it) => it[0] === x && it[2]), ic)
    t.eq([await B(page, 'focus'), await log(page), (await B(page, 'dlg')).count], [['dialog-check-tick', ic], ['local:Tick checklist item'], '1/3'], 'Space on its box ticks it')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await page.keyboard.type(' renamed')
    await page.keyboard.press('Enter')
    t.eq([(await checksOf(page, id))[1][1], await log(page), await B(page, 'focus')], ['Cc renamed', ['local:Edit checklist item'], ['dialog-check-text', ic]], 'Enter on the text edits it, Enter saves it, and the focus is back on the item')
    await tabTo('dialog-check-hide', null, 'Shift+Tab')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.dlg().items.length === 2)
    t.eq([(await B(page, 'dlg')).items.map((x) => x[0]), await log(page), await B(page, 'focus')], [[ia, ib], [], ['dialog-check-hide', id]], '"Hide checked items" from the keyboard, with the focus left on it')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.dlg().items.length === 3)
    await tabTo('dialog-check-delete', ia)
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.dlg().items.length === 2)
    t.eq([(await checksOf(page, id)).map((x) => x[0]), await log(page), await B(page, 'focus')], [[ic, ib], ['local:Delete checklist item'], ['dialog-check-delete', ic]], 'Enter on the x of an item deletes it, and the focus goes to the same button of the item that took its place')
    await tabTo('dialog-check-clear', null, 'Shift+Tab')
    await page.keyboard.press('Enter')
    await until(page, () => window.__b.dlg().items.length === 0)
    t.eq([await log(page), await B(page, 'inDialog')], [['local:Delete checklist'], true], '"Delete checklist" from the keyboard; the focus stays in the dialog though the button is gone')
    await inPage(page, () => window.planfile.store.undo())
    await until(page, () => window.__b.dlg().items.length === 2)
    await log(page)

    await tabTo('dialog-act-duplicate')
    await page.keyboard.press('Enter')
    await until(page, (x) => window.__b.dlg().id !== x, id)
    const copy = (await B(page, 'dlg')).id
    const stored = await inPage(page, ([orig, dup]) => {
      const s = window.planfile.store
      const list = s.children(s.value(s.get(orig), 'list'), 'card').map((r) => r.id)
      return { after: list.indexOf(dup) - list.indexOf(orig), num: s.value(s.get(dup), 'num'), seq: s.list('workspace')[0] ? s.value(s.list('workspace')[0], 'cardSeq') : null, max: Math.max(...s.list('card').map((r) => s.value(r, 'num') || 0)) }
    }, [id, copy])
    t.eq([await log(page), (await cardOf(page, copy)).title, stored.after, stored.num === stored.max, (await checksOf(page, copy)).map((x) => [x[1], x[2]]), (await cardOf(page, copy)).desc], [['local:Duplicate card'], 'Typed title (copy)', 1, true, [['Cc renamed', true], ['Bb', false]], '- [x] typed task'], 'Duplicate copies the card with its description and checklist, right below the original, under a fresh number, in one transaction')
    t.eq([(await B(page, 'dlg')).title, (await B(page, 'dlg')).num, await B(page, 'focus'), await said(page, 'Card duplicated. This is the copy, #' + stored.num + '.')], ['Typed title (copy)', '#' + stored.num, ['dialog-title', copy], true], 'the dialog goes on with the copy and says so')
    await tabTo('dialog-act-archive')
    await page.keyboard.press('Enter')
    await closed()
    await until(page, () => window.__b.focus() !== null)
    t.eq([await calls(page), (await cardOf(page, copy)).archived, await B(page, 'count', 'card-dialog'), await B(page, 'inCanvas')], [[['archiveCards', [copy], null]], true, 0, true], 'Archive from the keyboard: the hook is called with the copy, the dialog closes, the focus is on the board')
    await log(page)
    await card(id).focus()
    await page.keyboard.press('Enter')
    await see(page, 'focus', [], ['card-dialog', id], 'the original opens again')
    await page.keyboard.press('Escape')
    await closed()
    t.eq(await B(page, 'focus'), ['card-tile', id], 'Escape closes the dialog, and the focus returns to the tile')
    await reset()
  })

  await scenario('Escape closes the topmost thing only', async () => {
    await openBy(ids.victim)
    await T('dialog-check-add').click()
    await page.keyboard.type('pending')
    await T('dialog-desc-add').click()
    await page.keyboard.type('typing')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-desc-input'), await B(page, 'count', 'dialog-check-new'), await B(page, 'count', 'card-dialog')], [0, 1, 1], 'with two inputs open, Escape closes the one that has the focus')
    await page.keyboard.press('Escape')
    t.eq([await B(page, 'count', 'dialog-check-new'), await B(page, 'count', 'card-dialog')], [0, 1], 'the next Escape closes the other')
    await page.keyboard.press('Escape')
    await closed()
    t.eq([await B(page, 'count', 'card-dialog'), await log(page)], [0, []], 'and only the third closes the dialog; nothing was written')
    // no Escape handler is left behind, however the dialog was closed
    await openBy(ids.victim)
    await T('dialog-desc-resume').click()
    await T('dialog-title').click()
    await page.keyboard.type('Deleted from elsewhere')
    const n0 = await inPage(page, () => window.__escapes || 0)
    await page.keyboard.press('Escape')
    const n1 = await inPage(page, () => window.__escapes || 0)
    await page.mouse.click(40, 500)
    await closed()
    await page.keyboard.press('Escape')
    const n2 = await inPage(page, () => window.__escapes || 0)
    t.eq([n1 - n0, n2 - n1, await log(page)], [0, 1, []], 'an Escape that closes an edit goes no further; after the dialog was closed by a click beside it with an editor open, Escape is nobody\'s again')
    await openBy(ids.victim)
    await T('dialog-desc-discard').click()
    await reset()
  })

  await scenario('a change from elsewhere, and the card deleted', async () => {
    const id = ids.victim
    const [v1, v2, v3] = ids.victimItems
    await openBy(id)
    // an item being edited
    await item(v2).locator(q('dialog-check-text')).click()
    await page.keyboard.type('half typed')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    const extra = await outside(page, (tx, [card, first, third]) => {
      tx.update(card, { title: 'Changed in another tab' })
      tx.update(third, { done: true })
      const made = tx.create('check', { card, text: 'Added in another tab' })
      tx.move(made, { before: first })
      return made
    }, [id, v1, v3])
    await see(page, 'text', ['dialog-title'], 'Changed in another tab', 'the dialog repaints when its card changes for any reason')
    const now = await B(page, 'dlg')
    t.eq([now.items.map((x) => x[0]), now.items[3], now.count, await B(page, 'field', 'dialog-check-input')], [[extra, v1, v2, v3], [v3, 'Third', true], '1/4', { value: 'half typed', focused: true, caret: [8, 8] }], 'and when its checklist changes: the new item, the tick and the count are drawn, and the item being edited kept its text, focus and caret')
    await page.keyboard.press('Escape')
    // the input for a new item
    await T('dialog-check-add').click()
    await page.keyboard.type('next one')
    await outside(page, (tx, [made, last]) => tx.move(made, { after: last }), [extra, v3])
    await until(page, (x) => window.__b.dlg().items[3][0] === x, extra)
    t.eq([(await B(page, 'dlg')).items.map((x) => x[0]), await B(page, 'field', 'dialog-check-new')], [[v1, v2, v3, extra], { value: 'next one', focused: true, caret: [8, 8] }], 'items reordered elsewhere are redrawn in place; the input for a new item kept its text and focus')
    await page.keyboard.press('Escape')
    // the title
    await T('dialog-title').click()
    await page.keyboard.type('Mine')
    await outside(page, (tx, card) => tx.update(card, { title: 'Theirs' }), id)
    await page.waitForTimeout(150)
    t.eq(await B(page, 'field', 'dialog-title-input'), { value: 'Mine', focused: true, caret: [4, 4] }, 'a title being typed is not overwritten by a change underneath')
    await page.keyboard.press('Escape')
    t.eq(await B(page, 'text', 'dialog-title'), 'Theirs', 'and Escape shows the title the store has now')
    await log(page)

    // deleted elsewhere, with an editor open
    await T('dialog-desc-add').click()
    await page.keyboard.type('never saved')
    await outside(page, (tx, card) => tx.remove(card), id)
    await closed()
    await until(page, () => window.__b.focus() !== null)
    t.eq([await B(page, 'count', 'card-dialog'), await said(page, 'The card you had open was deleted.'), await log(page), await B(page, 'inCanvas')], [0, true, ['local:From elsewhere'], true], 'when the card is deleted elsewhere the dialog closes with a toast, writes nothing, and the focus goes to the canvas')
    const n0 = await inPage(page, () => window.__escapes || 0)
    await page.keyboard.press('Escape')
    t.eq((await inPage(page, () => window.__escapes || 0)) - n0, 1, 'and no Escape handler of the dialog is left behind')
    // undo brings the card back; opening it again works
    await inPage(page, () => window.planfile.store.undo())
    await page.waitForSelector(q('card-tile') + '[data-id="' + id + '"]')
    await openBy(id)
    t.eq([(await B(page, 'dlg')).items.length, await B(page, 'visible', 'dialog-desc-draft')], [4, true], 'after an undo the card opens again, with its checklist, and the description that was being typed is offered back')
    await T('dialog-desc-resume').click()
    t.eq((await B(page, 'field', 'dialog-desc-input')).value, 'never saved', 'nothing that was typed is lost')
    await T('dialog-desc-cancel').click()
    t.eq([await B(page, 'count', 'dialog-desc-draft'), await log(page)], [0, ['undo:From elsewhere']], 'and Cancel drops it')
    await reset()
    // a hook that is handed a card that does not exist opens nothing
    await inPage(page, () => {
      window.__hooks.openCard('c_never', null)
      window.__hooks.openCard(null, null)
    })
    t.eq(await B(page, 'count', 'card-dialog'), 0, 'openCard with an id that is no card opens nothing and throws nothing')
  })

  await scenario('archived cards, archived and deleted lists, other boards', async () => {
    await openHook(ids.archived)
    const shown = await B(page, 'dlg')
    t.eq([shown.banner, shown.times, shown.done, await B(page, 'visible', 'dialog-act-archive'), await B(page, 'visible', 'dialog-act-duplicate')], ['This card is archived.', ['dialog-created', 'dialog-completed', 'dialog-archived-at'], 'true', false, true], 'an archived card opens with a banner; the foot says when it was completed and archived; there is no Archive button')
    await T('dialog-title').click()
    await page.keyboard.type('Still editable')
    await page.keyboard.press('Enter')
    await T('dialog-check-add').click()
    await page.keyboard.type('An item on an archived card')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    t.eq([(await cardOf(page, ids.archived)).title, (await checksOf(page, ids.archived)).length, await log(page)], ['Still editable', 1, ['local:Rename card', 'local:Add checklist item']], 'its fields are still editable')
    await page.keyboard.press('Escape')
    await closed()
    await until(page, () => window.__b.focus() !== null)
    t.eq(await B(page, 'inCanvas'), true, 'a card without a tile gives the focus to the canvas when its dialog closes')

    await openHook(ids.inOld)
    t.eq([(await B(page, 'dlg')).where, (await B(page, 'dlg')).banner, await B(page, 'visible', 'dialog-act-duplicate')], [['in list', 'Old stuff', '(archived list)'], null, false], 'a card whose list is archived opens, and says so')
    await reset()
    await openHook(ids.orphan)
    t.eq([(await B(page, 'dlg')).where, (await B(page, 'dlg')).title, await B(page, 'visible', 'dialog-act-duplicate')], [['in a list that was deleted', null, null], 'Orphaned card', false], 'a card whose list was deleted opens, and says so')
    await T('dialog-title').click()
    await page.keyboard.type('Orphan, renamed')
    await page.keyboard.press('Enter')
    t.eq([(await cardOf(page, ids.orphan)).title, await log(page), await B(page, 'toasts')], ['Orphan, renamed', ['local:Rename card'], []], 'and can still be edited')
    await reset()
    await openHook(ids.elsewhere)
    t.eq((await B(page, 'dlg')).where, ['in list', fx.names.far, '(on board ' + fx.names.second + ')'], 'a card of another board says which board it is on')
    await reset()
  })

  await scenario('hostile text', async () => {
    await openBy(ids.hostile)
    const shown = await B(page, 'dlg')
    t.eq([shown.title, shown.labels, shown.items[0][1]], [HOSTILE_TITLE, [['red', HOSTILE_LABEL]], HOSTILE_ITEM], 'markup in a title, a label and a checklist item is shown as the text it is')
    const md = await B(page, 'md')
    t.ok(md.text.includes('<script>window.__pwned = 1<' + '/script>') && md.text.includes('<img src=x onerror=window.__pwned=1>') && md.text.includes('<b>task</b>') && md.links.every((x) => /^https?:/.test(x[0])), 'and in a description: tags are text, and a javascript: link is not a link', JSON.stringify(md.links))
    await T('dialog-title').click()
    await page.keyboard.type(TYPED + ' "typed"')
    await page.keyboard.press('Enter')
    await T('dialog-check-add').click()
    await page.keyboard.type(TYPED)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await T('dialog-desc-edit').click()
    await page.keyboard.type('\n\n' + TYPED + ' typed')
    await page.keyboard.press('Control+Enter')
    await see(page, 'count', ['dialog-desc-input'], 0, 'hostile text can be typed and saved')
    const typed = await B(page, 'dlg')
    const dom = await inPage(page, () => {
      const el = document.querySelector('[data-test="card-dialog"]')
      return { planted: el.querySelectorAll('img, script, iframe, b, [onerror], [onload], [onmouseover]').length, pwned: window.__pwned === undefined, wide: el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth, title: document.querySelector('[data-test="dialog-title"]').scrollWidth <= document.querySelector('[data-test="dialog-title"]').clientWidth + 1 }
    })
    t.eq([typed.title, typed.items[1][1], (await B(page, 'md')).text.includes(TYPED + ' typed'), dom], [TYPED + ' "typed"', TYPED, true, { planted: 0, pwned: true, wide: true, title: true }], 'typed markup is text too: nothing was planted in the page, nothing ran, and very long words wrap inside the dialog')
    await reset()
  })

  await scenario('the file is saved once per action', async () => {
    const id = ids.saver
    await openBy(id)
    const once = async (name, want, act) => {
      await inPage(page, () => window.__t.saved())
      await log(page)
      const rev = await inPage(page, () => window.planfile.store.header.rev)
      await act()
      await until(page, (n) => window.planfile.store.header.rev > n, rev)
      await inPage(page, () => window.__t.saved())
      await page.waitForTimeout(120)
      t.eq([await log(page), (await inPage(page, () => window.planfile.store.header.rev)) - rev], [[want], 1], name + ': one transaction, one save into the file')
    }
    await once('a title', 'local:Rename card', async () => {
      await T('dialog-title').click()
      await page.keyboard.type('Saved once')
      await page.keyboard.press('Enter')
    })
    await once('the done tick', 'local:Mark card done', () => T('dialog-done').click())
    await once('a description', 'local:Edit description', async () => {
      await T('dialog-desc-edit').click()
      await page.keyboard.type('\n- [ ] a third')
      await page.keyboard.press('Control+Enter')
    })
    await once('a task box', 'local:Tick task', () => T('dialog-desc').locator('input[data-task="2"]').click())
    await once('a new item', 'local:Add checklist item', async () => {
      await T('dialog-check-add').click()
      await page.keyboard.type('first')
      await page.keyboard.press('Enter')
    })
    await once('pasted items', 'local:Add 2 checklist items', async () => {
      await inPage(page, () => navigator.clipboard.writeText('second\nthird'))
      await page.keyboard.press('Control+v')
    })
    await page.keyboard.press('Escape')
    const made = (await checksOf(page, id)).map((x) => x[0])
    await once('a tick', 'local:Tick checklist item', () => item(made[0]).locator(q('dialog-check-tick')).click())
    await once('an item text', 'local:Edit checklist item', async () => {
      await item(made[1]).locator(q('dialog-check-text')).click()
      await page.keyboard.type('second, edited')
      await page.keyboard.press('Enter')
    })
    await once('a move', 'local:Move checklist item', () => page.keyboard.press('Alt+ArrowDown'))
    await once('a deleted item', 'local:Delete checklist item', async () => {
      await item(made[0]).hover()
      await item(made[0]).locator(q('dialog-check-delete')).click()
    })
    await once('a deleted checklist', 'local:Delete checklist', () => T('dialog-check-clear').click())
    await once('a duplicate', 'local:Duplicate card', () => T('dialog-act-duplicate').click())
    const file = await inPage(page, async (name) => window.__t.dataOf(await window.__t.read(name)).records.filter((r) => r.type === 'card' && /^Saved once/.test(r.title)).map((r) => r.title).sort(), FILE)
    t.eq(file, ['Saved once', 'Saved once (copy)'], 'and the file holds what the dialog shows')
    await reset()
  })

  // =================================================================================================================
  // A read-only workspace: everything is shown, nothing that writes is offered.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8-dialog-newer.html', newerText)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/m8-dialog-newer.html')
    const d = drive(p)
    await p.waitForSelector(q('card-tile') + '[data-id="' + ids.rich + '"]')
    await standIns(p, true)
    await d.openBy(ids.rich)
    const shown = await B(p, 'dlg')
    const md = await B(p, 'md')
    t.eq([shown.title, shown.labels, shown.due[0], shown.items.length, shown.count, md.boxes.map((x) => x[2]), md.links.length], ['Plan the spring release', fx.names.labels, 'overdue', 5, '2/5', [true, true, true], 1], 'a read-only workspace opens the dialog and shows everything: title, labels, due date, description, checklist')
    t.eq(await B(p, 'controls'), ['dialog-check-hide', 'dialog-close'], 'and offers nothing that writes: all that can be used is "Hide checked items" (interface state) and Close')
    t.eq(await inPage(p, () => document.querySelectorAll('[data-test="card-dialog"] input:enabled, [data-test="card-dialog"] textarea').length), 0, 'no box can be ticked, no field typed into')
    await d.T('dialog-title').click({ force: true })
    await d.T('dialog-desc').locator('p').first().click({ position: { x: 4, y: 6 } })
    await d.item(ids.items[1]).locator(q('dialog-check-text')).click({ force: true })
    await d.item(ids.items[1]).locator(q('dialog-check-tick')).click({ force: true })
    await p.keyboard.press('Alt+ArrowDown')
    t.eq([await B(p, 'count', 'dialog-title-input'), await B(p, 'count', 'dialog-desc-input'), await B(p, 'count', 'dialog-check-input'), await inPage(p, () => window.__log.slice()), await B(p, 'toasts'), await calls(p)], [0, 0, 0, [], [], []], 'clicks on the title, the description and an item open nothing: no change, no complaint, no picker')
    await d.T('dialog-check-hide').click()
    await until(p, () => window.__b.dlg().items.length === 3)
    t.eq([(await B(p, 'dlg')).items.length, await inPage(p, () => window.__log.slice())], [3, []], '"Hide checked items" still works, being no change to the workspace')
    await d.T('dialog-check-hide').click()
    await p.keyboard.press('Escape')
    await d.closed()
    await d.openHook(ids.plain)
    t.eq([await B(p, 'controls'), await B(p, 'visible', 'dialog-desc-section'), await B(p, 'visible', 'dialog-check-section'), await B(p, 'visible', 'dialog-meta')], [['dialog-close'], false, false, false], 'an empty card shows no "Add …" targets and no empty sections')
    await d.reset()
    await d.openHook(ids.archived)
    t.eq([(await B(p, 'dlg')).banner, await B(p, 'controls')], ['This card is archived.', ['dialog-close']], 'an archived card shows its banner')
    await d.reset()
  })

  // =================================================================================================================
  // A phone: the dialog fills the screen and scrolls as one column.
  // =================================================================================================================
  await scenario('a phone', async () => {
    b.server.put('/m8-dialog-phone.html', fx.text)
    const p = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: 'dark' }), '/m8-dialog-phone.html')
    const d = drive(p)
    await p.waitForSelector(q('card-tile'))
    await standIns(p, true)
    for (const [id, name] of [[ids.rich, 'a full card'], [ids.hostile, 'a card of very long words'], [ids.plain, 'an empty card']]) {
      await d.openHook(id)
      const geo = await inPage(p, () => {
        const el = document.querySelector('[data-test="card-dialog"]')
        const scrim = el.parentNode
        const box = el.getBoundingClientRect()
        const main = el.querySelector('.pf-dlg-main').getBoundingClientRect()
        const side = el.querySelector('[data-test="dialog-actions"]').getBoundingClientRect()
        const over = Array.from(el.querySelectorAll('*')).filter((x) => x.getClientRects().length && (x.getBoundingClientRect().right > 360.5 || x.getBoundingClientRect().left < -0.5)).map((x) => x.getAttribute('data-test') || x.className || x.tagName)
        return { left: box.left, width: box.width, top: Math.round(box.top + scrim.scrollTop), fills: box.height >= 740, covers: box.height >= scrim.scrollHeight - 1, sideways: scrim.scrollWidth <= 360 && document.documentElement.scrollWidth <= 360, cols: getComputedStyle(el.querySelector('.pf-dlg-cols')).gridTemplateColumns.split(' ').length, below: side.top >= main.bottom, over }
      })
      t.eq(geo, { left: 0, width: 360, top: 0, fills: true, covers: true, sideways: true, cols: 1, below: true, over: [] }, '360 px, ' + name + ': the dialog fills the screen and is one column, with the actions below; nothing sticks out sideways')
      await d.reset()
    }
    await d.openHook(ids.rich)
    const scroll = await inPage(p, () => {
      const scrim = document.querySelector('[data-test="card-dialog"]').parentNode
      scrim.scrollTop = 1e6
      const foot = document.querySelector('[data-test="dialog-times"]').getBoundingClientRect()
      return [scrim.scrollTop > 100, foot.bottom <= 741]
    })
    t.eq(scroll, [true, true], 'a long card scrolls as one column, down to its foot')
    await d.T('dialog-check-add').click()
    await p.keyboard.type('Added on a phone')
    await p.keyboard.press('Enter')
    await until(p, () => window.__b.dlg().items.length === 6)
    t.eq([(await checksOf(p, ids.rich)).length, await inPage(p, () => window.__log.slice())], [6, ['local:Add checklist item']], 'and it works there: an item is added')
    await d.reset()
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
// The sources keep the rules that can be read off the text (docs/BOARD.md rules 1, 5, 6, 10, 13).
// =====================================================================================================================
{
  const dir = path.join(ROOT, 'src/app/board')
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8')
  const sources = ['dialog.js', 'actions-card.js'].map((name) => [name, read(name)])
  const css = fs.readFileSync(path.join(ROOT, 'src/css/dialog.css'), 'utf8')
  const code = (src) => src.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const hits = (re) => sources.filter(([, src]) => re.test(code(src))).map(([name]) => name)
  t.eq(hits(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/), [], 'rule 5: no HTML strings: no innerHTML, outerHTML, insertAdjacentHTML or document.write')
  t.eq(hits(/\b(alert|confirm|prompt)\s*\(/), [], 'rule 6: no browser dialogs')
  t.eq(hits(/from\s+['"][^'"]*platform\//), [], 'rule 1: nothing is imported from src/platform')
  t.eq(hits(/\.(pos|c|num)\s*=[^=]|\b(pos|num):\s/), [], 'the dialog never writes a position key or a card number of its own')
  const allowed = /^\.\/(dom|popover|state|model|actions|markdown|actions-card)\.js$|^\.\.\/\.\.\/core\//
  const imports = sources.flatMap(([name, src]) => Array.from(src.matchAll(/^import .* from '([^']+)'$/gm)).filter((m) => !allowed.test(m[1])).map((m) => name + ': ' + m[1]))
  t.eq(imports, [], 'rule 13: the modules import only the shared modules, src/core and their own files')
  t.eq([sources.concat([['dialog.css', css]]).filter(([, src]) => src.includes('</' + 'script') || src.includes('<!' + '--')).map(([name]) => name), /#[0-9a-f]{3,8}\b|rgba?\(/i.test(css)], [[], false], 'no text that would end the script block, and the style sheet uses the tokens: no colour of its own')
  const names = new Set()
  for (const [, src] of sources) for (const m of src.matchAll(/\btest: '([^']+)'|'(dialog-[a-z-]+)'/g)) names.add(m[1] || m[2])
  const kebab = /^[a-z]+(-[a-z]+)*$/
  t.ok(names.size > 40 && Array.from(names).every((name) => kebab.test(name) && (name === 'card-dialog' || name.startsWith('dialog-'))), 'rule 10: the data-test names are kebab-case and all start with dialog- (' + names.size + ' of them)', Array.from(names).filter((name) => !kebab.test(name) || !(name === 'card-dialog' || name.startsWith('dialog-'))).join(' '))
  const others = fs.readdirSync(dir).filter((name) => name.endsWith('.js') && name !== 'dialog.js' && name !== 'actions-card.js').map(read).concat([fs.readFileSync(path.join(ROOT, 'src/app/workbench.js'), 'utf8')])
  const theirs = new Set(others.flatMap((src) => Array.from(src.matchAll(/'data-test',\s*'([^']+)'|test:\s*'([^']+)'|T\('([^']+)'/g)).map((m) => m[1] || m[2] || m[3])))
  t.eq(Array.from(names).filter((name) => theirs.has(name)), [], 'and none of them is a name another module of the board or the workbench uses')
}

console.log('# m8-dialog took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
