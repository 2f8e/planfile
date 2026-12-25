// M8, third round (docs/BOARD.md, "Third round: the modules together"): the board's modules working together through
// their real hooks. The built file is opened on the board screen with every module in it and driven the way a person
// drives it: real pointer moves and presses, real keys. Nothing stands in for a module, nothing reaches into the
// board context, and no hook is called from here: what a gesture did is read from `window.planfile.store` and from
// the page (data-test and data-id).
//
// Six pages, each from a fixture of its own, none of them reloaded:
//   card menu   every row of the card menu with the real module behind it, by pointer and with the E key
//   card dialog the dialog's actions with the real pickers on top of it
//   keys        the keyboard on the real canvas: collapsed lists, every shortcut on its real surface, when keys rest,
//               and keys that arrive faster than the canvas repaints (no animation frame is let through between them)
//   filter      a real filter in force: what the arrows visit, moves among hidden cards, counts, clearing
//   undo        every toast that offers Undo, and Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and the two buttons from everywhere
//   a day       one long run from an empty file that ends with a store that validates
//
// Time. Nothing here sleeps for a fixed time or asserts how long something took. A toast with Undo takes itself down
// after seven seconds, so "the toast is gone after a later change" is not read off the clock: the page notes, in a
// microtask of the very change event, which Undo toasts are still up once every listener has heard of the change
// (`window.__after`). A toast that its module takes down at a later change is gone there; one that only its timer
// took down would still be listed. Where a toast is meant to stay and refuse (the menus) or to act by a step of its
// own (the board switcher), its Undo is pressed and the workspace compared; should the seven seconds have run out on
// a slow machine, there is nothing to press, and the comparison still has to hold.
// The first five pages ask for reduced motion, which the page honours by dropping its animations: a press does not
// have to wait for a popover or a toast to stop moving. The last page runs as most people have it, animations on.
//
// Not walked through here: archive and delete from the "Boards" sheet (the same function as the switcher's rows,
// which are), the two other wordings of "Card restored" (a card whose list is gone or archived), and a clean-up age
// that deletes cards at once (its toast says that Undo does not bring those back; the age alone is undone here).
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-flows')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()

// Runs in the page before its scripts: a log of every change event, of every toast, and what the tests read from the
// board by data-test and data-id alone.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
  const shown = (el) => !!el && el.getClientRects().length > 0
  const col = (id) => document.querySelector(q('list-column') + '[data-id="' + id + '"]')
  const tile = (id) => document.querySelector(q('card-tile') + '[data-id="' + id + '"]')
  const idOf = (el) => el.getAttribute('data-id')
  const undoToasts = () => all('toast').filter((el) => one('toast-action', el)).map((el) => text(one('toast-text', el)))
  window.__log = [] // every change event, as origin:label
  window.__after = [] // … and the toasts that still offered Undo once every listener had heard of it
  window.__toasts = [] // every toast that was ever shown: [kind, text]
  window.__snaps = [] // what the workspace held after each change made here (see snap below)
  let surface
  Object.defineProperty(window, 'planfile', {
    configurable: true,
    get: () => surface,
    set(value) {
      surface = value
      if (!value || !value.on) return
      value.on('change', (e) => {
        const name = e.origin + ':' + e.label
        window.__log.push(name)
        window.__snaps.push(window.__f.snap())
        queueMicrotask(() => window.__after.push([name, undoToasts()]))
      })
    },
  })
  const note = (node) => {
    if (node.nodeType === 1 && node.getAttribute('data-test') === 'toast') window.__toasts.push([node.getAttribute('data-kind'), text(one('toast-text', node))])
  }
  const seek = new MutationObserver(() => {
    const root = one('toasts')
    if (!root) return
    seek.disconnect()
    Array.from(root.children).forEach(note)
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(note))).observe(root, { childList: true })
  })
  seek.observe(document, { childList: true, subtree: true })

  const live = (rec) => window.planfile.store.value(rec, 'archived') !== true
  window.__f = {
    /** The canvas as it is drawn: [[list id, [the ids of its tiles]]], in page order. */
    dom: () => all('list-column', one('canvas')).map((el) => [idOf(el), all('card-tile', el).map(idOf)]),
    /**
     * The canvas as it is drawn and as the store has the board whose lists are on it, with no filter: twice
     * [[list id, [card ids]]]. A collapsed list keeps its tiles in the page.
     */
    both() {
      const s = window.planfile.store
      const got = window.__f.dom()
      const first = got.length ? s.get(got[0][0]) : null
      const want = first ? s.children(s.value(first, 'board'), 'list').filter(live).map((l) => [l.id, s.children(l.id, 'card').filter(live).map((c) => c.id)]) : []
      return { got, want }
    },
    /** The cards of a list as the store has them, in order, archived ones left out: what a filter hides is in it. */
    cards: (listId) => window.planfile.store.children(listId, 'card').filter(live).map((c) => c.id),
    /** The tiles of a list that can be seen, top to bottom. */
    tiles: (listId) => all('card-tile', col(listId)).filter(shown).map(idOf),
    folded: () => all('list-column').filter((el) => el.hasAttribute('data-collapsed')).map(idOf),
    counts: () => all('list-column').map((el) => text(one('list-count', el))),
    notes: () => all('list-column').filter((el) => shown(one('list-note', el))).map(idOf),
    /** One tile, as a person reads it. */
    card(id) {
      const el = tile(id)
      if (!el) return null
      const due = one('card-due', el)
      return { title: text(one('card-title', el)), done: el.getAttribute('data-done'), labels: all('card-label', el).map(text), due: due ? due.getAttribute('data-due') : null, kept: one('card-kept', el) ? text(one('card-kept', el)) : null }
    },
    /** The card dialog, as a person reads it; null when none is open. */
    dlg() {
      const el = one('card-dialog')
      if (!el) return null
      return {
        id: idOf(el),
        title: text(one('dialog-title', el)) || (one('dialog-title-input', el) ? one('dialog-title-input', el).value : null),
        list: text(one('dialog-list', el)),
        board: shown(one('dialog-board', el)) ? text(one('dialog-board', el)) : null,
        labels: all('dialog-label', el).map(text),
        due: one('dialog-due-badge', el) ? one('dialog-due-badge', el).getAttribute('data-due') : null,
        done: one('dialog-done', el).getAttribute('aria-pressed'),
        archived: shown(one('dialog-archived', el)),
        checks: all('dialog-check-item', el).map((row) => [text(one('dialog-check-text', row)), one('dialog-check-tick', row).checked]),
      }
    },
    /** The checklist of the card in the dialog: [[text, ticked]], or null without a dialog. */
    checks: () => (window.__f.dlg() || { checks: null }).checks,
    /** Where the focus is: [data-test, the data-id it belongs to], or null when it is on the page or the bare canvas. */
    focus() {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement || el === one('canvas')) return null
      const owner = el.closest('[data-id]')
      return [el.getAttribute('data-test'), owner ? idOf(owner) : null]
    },
    /** The toasts on screen: their text, with the word of their button when they have one. */
    toasts: () => all('toast').map((el) => text(one('toast-text', el)) + (one('toast-action', el) ? ' [' + text(one('toast-action', el)) + ']' : '')),
    /** Whether the open popover stands where the tile of that card is drawn (they share a stretch of the page's width). */
    popOver(id) {
      const pop = document.querySelector('.pf-pop')
      const el = tile(id)
      if (!pop || !el) return null
      const a = el.getBoundingClientRect()
      const b = pop.getBoundingClientRect()
      return b.left < a.right && b.right > a.left
    },
    /** Keep every animation frame back, as a busy page does: what is pressed meanwhile arrives before any repaint … */
    hold() {
      const held = []
      window.__frames = { held, real: window.requestAnimationFrame }
      window.requestAnimationFrame = (fn) => held.push(fn)
    },
    /** … and let the page catch up, in the order the frames were asked for. → how many were kept back */
    release() {
      const { held, real } = window.__frames
      window.requestAnimationFrame = real
      for (const fn of held) real.call(window, fn)
      return held.length
    },
    /** The data-test of the open popover, or null. */
    pop() {
      const el = document.querySelector('.pf-pop')
      return el ? el.getAttribute('data-test') : null
    },
    /** The rows of the open popover: the data-test of each button, with "!" when it cannot be pressed. */
    rows: () => Array.from(document.querySelectorAll('.pf-pop button')).map((el) => el.getAttribute('data-test') + (el.disabled ? '!' : '')),
    /** The open sheets (dialogs and drawers), the topmost last. */
    sheets: () => Array.from(document.querySelectorAll('.pf-sheet')).map((el) => el.getAttribute('data-test')),
    select(name) {
      const el = one(name)
      return el ? [el.value, Array.from(el.options, (o) => o.textContent)] : null
    },
    count: (name) => all(name).length,
    text: (name) => text(one(name)),
    attr: (name, attr) => (one(name) ? one(name).getAttribute(attr) : null),
    value: (name) => (one(name) ? one(name).value : null),
    off: (name) => (one(name) ? one(name).disabled : null),
    /** Whether the label with this id is ticked in the label picker. */
    ticked(labelId) {
      const row = all('label-row').find((el) => idOf(el) === labelId)
      return row ? one('label-toggle', row).getAttribute('aria-pressed') : null
    },
    board: () => text(one('board-name')),
    /**
     * What the workspace holds, as text: every board with its lists, their cards and the cards' checklists, by what a
     * person sees of them (never a stamp: an undo writes new ones). Two workspaces that read the same give the same text.
     */
    snap() {
      const s = window.planfile.store
      const v = (rec, keys) => keys.map((key) => s.value(rec, key))
      const names = (card) => s.value(card, 'labels').map((id) => s.get(id)).filter(Boolean).map((label) => s.value(label, 'name'))
      return JSON.stringify([
        s.list('label').map((label) => v(label, ['name', 'color'])).sort(),
        s.list('board').map((board) => [
          ...v(board, ['name', 'archived']),
          s.children(board.id, 'list').map((list) => [
            ...v(list, ['name', 'archived', 'collapsed', 'doneRule', 'wip']),
            s.children(list.id, 'card').map((card) => [...v(card, ['title', 'num', 'desc', 'due', 'done', 'archived']), typeof card.doneAt, names(card), s.children(card.id, 'check').map((item) => v(item, ['text', 'done']))]),
          ]),
        ]),
      ])
    },
    /**
     * What must hold of any workspace, whatever was done to it: nothing orphaned, nothing quarantined, every list in
     * a board and every card in a list that exists, no two records of a container at one place, no two cards with
     * one number, no number above the workspace's counter, no card done without its time. → { bad, orphans, problems }
     */
    health() {
      const s = window.planfile.store
      const bad = []
      const places = (parent, type) => {
        const kids = s.children(parent, type)
        for (let i = 1; i < kids.length; i++) if (!(kids[i - 1].pos < kids[i].pos)) bad.push(type + ' ' + kids[i].id + ' does not lie behind ' + kids[i - 1].id)
        for (const kid of kids) if (typeof kid.pos !== 'string' || !kid.pos) bad.push(type + ' ' + kid.id + ' has no place')
        return kids
      }
      const boards = s.list('board')
      for (let i = 1; i < boards.length; i++) if (!(boards[i - 1].pos < boards[i].pos)) bad.push('board ' + boards[i].id + ' does not lie behind ' + boards[i - 1].id)
      const nums = new Map()
      let lists = 0
      let cards = 0
      for (const board of boards) {
        for (const list of places(board.id, 'list')) {
          lists++
          for (const card of places(list.id, 'card')) {
            cards++
            const num = s.value(card, 'num')
            if (num !== null && nums.has(num)) bad.push('cards ' + card.id + ' and ' + nums.get(num) + ' share #' + num)
            if (num !== null) nums.set(num, card.id)
            if (s.value(card, 'done') === true && typeof card.doneAt !== 'string') bad.push('card ' + card.id + ' is done without a time')
            for (const id of s.value(card, 'labels')) if (!s.get(id)) bad.push('card ' + card.id + ' has a label that is gone')
            places(card.id, 'check')
          }
        }
      }
      if (lists !== s.list('list').length) bad.push(s.list('list').length - lists + ' lists lie in no board')
      if (cards !== s.list('card').length) bad.push(s.list('card').length - cards + ' cards lie in no list')
      const seq = s.get('ws') ? s.value(s.get('ws'), 'cardSeq') : 0
      const top = Math.max(0, ...nums.keys())
      if (typeof seq === 'number' && top > seq) bad.push('card #' + top + ' is above the counter of the workspace, ' + seq)
      return { bad, orphans: s.orphans().map((rec) => rec.id), problems: s.problems.length }
    },
  }
}

const F = (page, method, ...args) => page.evaluate(([m, a]) => window.__f[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const frames = (page, n = 2) => page.evaluate((count) => new Promise((resolve) => (function step(left) { left ? requestAnimationFrame(() => step(left - 1)) : resolve() })(count)), n)

/** Wait until __f[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__f[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await F(page, method, ...args), want, name)
}

/** Wait for the canvas to hold what the store holds of the board on screen (no filter in force), and assert it. → [[list id, [card ids]]] */
async function drawn(page, name) {
  await until(page, () => {
    const both = window.__f.both()
    return JSON.stringify(both.want) === JSON.stringify(both.got)
  })
  const both = await F(page, 'both')
  t.eq(both.got, both.want, name)
  return both.want
}

/** The change events since the last call, as `origin:label`. */
async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

/**
 * One thing a person does: run `gesture`, then assert the change events it made, as `origin:label`. Key and pointer
 * events are handled before the gesture returns, and an action writes at once, so "nothing happened" needs no wait
 * beyond the frames in which the page repaints. With `quick`, a step that is expected to change something does not
 * wait for those frames: for callers that read the store and the toasts next, not the canvas.
 */
async function step(page, name, gesture, want, quick = false) {
  ;[page.logged, page.toastMark] = await page.evaluate(() => [window.__log.length, window.__toasts.length])
  await gesture()
  if (want.length) await until(page, (n) => window.__log.length >= n, page.logged + want.length)
  if (!quick || !want.length) await frames(page)
  return t.eq(await log(page), want, name)
}
const QUICK = true

const rec = (page, id) => inPage(page, (x) => window.planfile.store.get(x), id)
/**
 * The texts of the toasts shown since the last step began, in order. Read from the page's log of toasts and not off
 * the screen: a plain toast is up for four seconds, which a busy machine can use up between a press and the look.
 */
const heard = (page) => inPage(page, (from) => window.__toasts.slice(from).map((x) => x[1]), page.toastMark || 0)
const said = async (page, text) => (await heard(page)).includes(text)
const tileOf = (id) => ['card-tile', id]
/** The Undo toasts that were still up after the newest change event had been told to everyone. */
const upAfter = (page) => inPage(page, () => window.__after[window.__after.length - 1])

const pages = []
const b = await launch()

async function open(ctx, url, { init = '', link = true } = {}) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' + init })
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
  pages.push([url, page])
  if (link) {
    // The stand-in file: seeded with the page's own text and linked as __t.link does it (no picker in a test).
    await inPage(page, async (n) => {
      await window.__t.seed(n, await (await fetch(location.href)).text())
      await window.__t.link(n)
      await window.__t.saved()
    }, url.slice(1))
  }
  await log(page)
  return page
}

function drive(page) {
  const T = (name) => page.locator(q(name))
  const list = (id) => page.locator(q('list-column') + '[data-id="' + id + '"]')
  const card = (id) => page.locator(q('card-tile') + '[data-id="' + id + '"]')
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  /** Take the focus off everything, as a person does: a press on the bare board. */
  const letGo = async () => {
    const box = await T('canvas').boundingBox()
    await page.mouse.click(box.x + 4, box.y + box.height - 6)
  }
  /** Point at the card and press its quick-edit button, as a mouse does; the card menu is open afterwards. */
  async function cardMenu(id) {
    await card(id).hover()
    await card(id).locator(q('card-menu')).click()
    await until(page, () => window.__f.pop() === 'card-menu-pop')
  }
  /**
   * Bring the keyboard to a card with the arrow keys alone: from nothing, Down lands on the first card of the first
   * open list; Right goes from list to list (collapsed ones are passed over), Home to the top, Down to the card.
   * The way is read off the canvas; should the canvas have been in the middle of a repaint, it is walked again.
   */
  async function walkTo(id) {
    const want = JSON.stringify(['card-tile', id])
    for (let tries = 0; tries < 4; tries++) {
      await card(id).waitFor()
      const [right, down] = await page.evaluate((cardId) => {
        const cols = Array.from(document.querySelectorAll('[data-test="list-column"]')).filter((el) => !el.hasAttribute('data-collapsed'))
        const at = cols.findIndex((el) => el.querySelector('[data-test="card-tile"][data-id="' + cardId + '"]'))
        const tiles = at < 0 ? [] : Array.from(cols[at].querySelectorAll('[data-test="card-tile"]')).filter((el) => el.getClientRects().length > 0)
        return [at, tiles.findIndex((el) => el.getAttribute('data-id') === cardId)]
      }, id)
      await letGo()
      await press('ArrowDown')
      for (let i = 0; i < right; i++) await press('ArrowRight')
      await press('Home')
      for (let i = 0; i < down; i++) await press('ArrowDown')
      if (await until(page, (w) => JSON.stringify(window.__f.focus()) === w, want, tries < 3 ? 400 : 4000)) return
      await frames(page)
    }
  }
  const center = async (locator) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('nothing to point at: ' + locator)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
  }
  /** Press on a card, travel past the drag threshold and on to `to`, and let go there. */
  async function drag(id, to) {
    const from = await center(card(id).locator(q('card-title')))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 5)
    await page.mouse.move(to.x, to.y)
    await page.mouse.move(to.x, to.y + 1)
    await page.mouse.up()
  }
  /** The point where a card let go lands in front of the card `id` (or, with `after`, behind it). */
  async function slot(id, after = false) {
    const { box } = await center(card(id))
    return { x: box.x + box.width / 2, y: after ? box.y + box.height - 3 : box.y + 3 }
  }
  const labelRow = (labelId) => page.locator(q('label-row') + '[data-id="' + labelId + '"] ' + q('label-toggle'))
  return { T, list, card, press, letGo, cardMenu, walkTo, center, drag, slot, labelRow }
}

const ONLY = process.env.M8_ONLY || '' // for work on one scenario: its name, or a part of it
async function scenario(name, fn) {
  if (ONLY && !name.includes(ONLY)) return
  const began = Date.now()
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  console.log('# m8-flows: ' + name + ' took ' + Math.round((Date.now() - began) / 100) / 10 + ' s')
}

// ---- the fixtures ----

function newStore(client, seed) {
  let ms = Date.now() - 3600000
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  return createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client }), now, rand })
}

/**
 * The board most pages start from. Four lists: Todo (four cards; the first is labelled, the last has a checklist),
 * Doing (two: the list in the middle), Later (three) and Done (one; the list completes the cards moved into it). A
 * second board, Other, with a list of one card and an empty list. Three labels.
 */
function mainFixture(client, seed) {
  const store = newStore(client, seed)
  const ids = store.tx('fixture', (tx) => {
    const at = new Date(Date.now() - 3600000).toISOString()
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const feature = tx.create('label', { name: 'feature', color: 'green' })
    const chore = tx.create('label', { name: 'chore', color: 'blue' })
    const board = tx.create('board', { name: 'Flows' })
    const list = (boardId, name, extra = {}) => tx.create('list', { board: boardId, name, ...extra })
    const card = (listId, title, extra = {}) => tx.create('card', { list: listId, title, ...extra })
    const A = list(board, 'Todo')
    const M = list(board, 'Doing')
    const C = list(board, 'Later')
    const D = list(board, 'Done', { doneRule: true })
    const a = [card(A, 'Alpha one', { labels: [bug] }), card(A, 'Alpha two'), card(A, 'Alpha three'), card(A, 'Alpha four')]
    const k = ['Measure', 'Cut', 'Glue'].map((text) => tx.create('check', { card: a[3], text }))
    const m = [card(M, 'Mid one'), card(M, 'Mid two')]
    const c = [card(C, 'Gamma one'), card(C, 'Gamma two'), card(C, 'Gamma three')]
    const d = [card(D, 'Delta one', { done: true, doneAt: at })]
    const other = tx.create('board', { name: 'Other' })
    const O1 = list(other, 'Elsewhere')
    const O2 = list(other, 'Empty there')
    const o = [card(O1, 'Omega one')]
    return { bug, feature, chore, board, other, A, M, C, D, O1, O2, a, k, m, c, d, o }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

/**
 * The board of the filter page. With "alpha" typed, the label bug picked and completed cards hidden, a list shows
 * only some of its cards, with hidden ones before, between and behind them:
 *   Todo    Plan alpha · (Beta chores) · Build alpha · (Alpha unlabelled) · (Ship alpha, done) · Test alpha
 *   Doing   (Other things) · Review alpha · (Hidden gamma) · Deploy alpha · (Tail end)
 *   Quiet   (Nothing here)
 *   Done    (Old alpha, done)
 */
function filterFixture(client, seed) {
  const store = newStore(client, seed)
  const ids = store.tx('fixture', (tx) => {
    const at = new Date(Date.now() - 3600000).toISOString()
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const feature = tx.create('label', { name: 'feature', color: 'green' })
    const board = tx.create('board', { name: 'Sieve' })
    const list = (name, extra = {}) => tx.create('list', { board, name, ...extra })
    const card = (listId, title, extra = {}) => tx.create('card', { list: listId, title, ...extra })
    const A = list('Todo')
    const B = list('Doing')
    const C = list('Quiet')
    const D = list('Done', { doneRule: true })
    const a = [card(A, 'Plan alpha', { labels: [bug] }), card(A, 'Beta chores', { labels: [bug] }), card(A, 'Build alpha', { labels: [bug] }), card(A, 'Alpha unlabelled'), card(A, 'Ship alpha', { labels: [bug], done: true, doneAt: at }), card(A, 'Test alpha', { labels: [bug] })]
    const b = [card(B, 'Other things'), card(B, 'Review alpha', { labels: [bug] }), card(B, 'Hidden gamma', { labels: [feature] }), card(B, 'Deploy alpha', { labels: [bug] }), card(B, 'Tail end')]
    const c = [card(C, 'Nothing here')]
    const d = [card(D, 'Old alpha', { labels: [bug], done: true, doneAt: at })]
    return { bug, feature, board, A, B, C, D, a, b, c, d }
  })
  return { ids, text: fileWith(html, serializeData(store.data())) }
}

// An offidia document with one board in it (the import reads the kanban plugin's data out of that product's file).
const ERRANDS =
  '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="generator" content="offidia">\n<title>Notes</title>\n<scr' +
  'ipt type="application/offidia+json" id="offidia-doc">\n' +
  JSON.stringify({
    format: 'offidia/notes',
    version: 1,
    docId: 'd-flows',
    title: 'Notes',
    home: 'p-1',
    pages: [{ id: 'p-1', title: 'Errands', icon: '', parent: null, created: '2026-12-01T09:00:00.000Z', blocks: [{ id: 'b-k1', type: 'plugin', plugin: 'kanban', kind: 'board', full: true, data: { v: 1, labels: [], lists: [{ id: 'todo', name: 'This week', cards: [{ id: 'c1', title: 'Water the plants', n: 1 }] }], seq: 1 }, snap: { text: 'This week (1)', html: '<b>This week</b> (1)' } }] }],
    assets: {},
  }) +
  '\n</scr' +
  'ipt>\n<style>\n:root{--bg:#fff}\n</style>\n</head>\n<body>\n<scr' +
  'ipt>\nconst DOC_BLOCK_ID = "offidia-doc"\n</scr' +
  'ipt>\n</body>\n</html>\n'

const wide = () => b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
const CARD_ROWS = ['card-menu-open', 'card-menu-labels', 'card-menu-members', 'card-menu-due', 'card-menu-cover', 'card-menu-move', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done', 'card-menu-archive']

try {
  // =================================================================================================================
  // 1. The card menu: every row does its job with the real module behind it.
  // =================================================================================================================
  await scenario('card menu', async () => {
    const fx = mainFixture('m8fa', 11)
    const { feature, chore, board, other, A, M, C, O1 } = fx.ids
    const [a1, a2, a3, a4] = fx.ids.a
    const [m1, m2] = fx.ids.m
    const [c1, c2, c3] = fx.ids.c
    const [o1] = fx.ids.o
    b.server.put('/m8-flows-menu.html', fx.text)
    const p = await open(await wide(), '/m8-flows-menu.html')
    const d = drive(p)
    const start = await drawn(p, 'card menu: the fixture is on the canvas')
    t.eq(start[0], [A, [a1, a2, a3, a4]], 'its first list holds four cards')

    // ---- with the pointer: the quick-edit button of a tile ----
    await d.cardMenu(a2)
    t.eq([await F(p, 'rows'), await F(p, 'focus')], [CARD_ROWS, ['card-menu-open', null]], 'the quick-edit button opens the card menu with every row the real modules give it; the keyboard is on its first row')

    // Open card
    await d.T('card-menu-open').click()
    await see(p, 'sheets', [], ['card-dialog'], '"Open card" opens the card dialog')
    const dlg = await F(p, 'dlg')
    t.eq([await F(p, 'pop'), dlg.id, dlg.title, dlg.list, await F(p, 'focus')], [null, a2, 'Alpha two', 'Todo', ['card-dialog', a2]], 'the dialog of that card, in place of the menu, with the focus inside it')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape closes the dialog and the focus is on the tile of the card')
    t.eq(await F(p, 'sheets'), [], 'no sheet is left open')

    // Labels…
    await d.cardMenu(a2)
    await d.T('card-menu-labels').click()
    await see(p, 'pop', [], 'label-picker', '"Labels…" opens the real label picker in place of the menu')
    t.eq([await F(p, 'attr', 'label-picker', 'data-card'), await F(p, 'focus'), await F(p, 'ticked', feature)], [a2, ['label-search', null], 'false'], 'for that card, with the focus in its search field and nothing ticked')
    await step(p, 'a press on a label ticks it: one transaction', () => d.labelRow(feature).click(), ['local:Add label'])
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'false', labels: ['feature'], due: null, kept: null }, 'the tile shows the chip')
    t.eq([await F(p, 'pop'), await F(p, 'ticked', feature)], ['label-picker', 'true'], 'the picker stays open, with the label ticked')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape closes the picker; the focus goes to the tile (its quick-edit button was drawn again)')
    t.eq(await F(p, 'pop'), null, 'the picker is closed')

    // Dates…
    await d.cardMenu(a2)
    await d.T('card-menu-due').click()
    await see(p, 'pop', [], 'due-picker', '"Dates…" opens the real due picker in place of the menu')
    t.eq([await F(p, 'attr', 'due-picker', 'data-card'), await F(p, 'focus')], [a2, ['due-today', null]], 'for that card, with the focus on "Today"')
    const tomorrow = await d.T('due-tomorrow').getAttribute('data-value')
    await step(p, 'a press on "Tomorrow" sets the date: one transaction', () => d.T('due-tomorrow').click(), ['local:Set due date'])
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'false', labels: ['feature'], due: 'soon', kept: null }, 'the tile shows the due date, coloured as due soon')
    t.eq([(await rec(p, a2)).due, /^\d{4}-\d\d-\d\d$/.test(tomorrow), await F(p, 'pop')], [tomorrow, true, null], 'the card holds the day the button named, and the picker has closed')
    await see(p, 'focus', [], tileOf(a2), 'the focus is on the tile')

    // Move…: another position
    const mover = async (id) => {
      await d.cardMenu(id)
      await d.T('card-menu-move').click()
      await until(p, () => window.__f.pop() === 'move-pop')
    }
    await mover(a2)
    t.eq([await F(p, 'focus'), await F(p, 'select', 'move-to-board'), await F(p, 'select', 'move-to-list'), await F(p, 'select', 'move-to-position')], [['move-to-list', null], [board, ['Flows', 'Other']], [A, ['Todo', 'Doing', 'Later', 'Done']], ['1', ['1 (top)', '2 (current)', '3', '4 (bottom)']]], '"Move…" opens the move picker in place of the menu, set to where the card is')
    await d.press('Tab', 'ArrowUp', 'Tab')
    t.eq([await F(p, 'select', 'move-to-position'), await F(p, 'focus')], [['0', ['1 (top)', '2 (current)', '3', '4 (bottom)']], ['move-go', null]], 'Tab and the arrow keys choose the first position; Tab goes on to "Move"')
    await step(p, 'Move, to another position', () => d.press('Enter'), ['local:Move card'])
    t.eq([(await drawn(p, 'the card is drawn at the top'))[0][1], await said(p, 'Card moved to “Todo”'), await F(p, 'pop')], [[a2, a1, a3, a4], true, null], 'the card is first in its list, a toast says so and offers Undo, the picker is closed')
    await see(p, 'focus', [], ['card-menu', a2], 'the focus is back on the quick-edit button the picker hung on')

    // Move…: another list
    await mover(a2)
    await d.press('ArrowDown', 'ArrowDown')
    t.eq([await F(p, 'select', 'move-to-list'), await F(p, 'select', 'move-to-position')], [[C, ['Todo', 'Doing', 'Later', 'Done']], ['3', ['1 (top)', '2', '3', '4 (bottom)']]], 'another list chosen with the arrow keys: its positions, set to the bottom')
    await d.press('Tab', 'ArrowUp', 'ArrowUp', 'Tab')
    await step(p, 'Move, to the second place of another list', () => d.press('Enter'), ['local:Move card'])
    let now = await drawn(p, 'the card is drawn in the other list')
    t.eq([now[0][1], now[2][1], await said(p, 'Card moved to “Later”')], [[a1, a3, a4], [c1, a2, c2, c3], true], 'it left its list and is second in the other one; the toast names the list')
    await see(p, 'focus', [], ['card-menu', a2], 'the focus went with the card: it is on its quick-edit button')

    // Move…: another board
    await mover(a2)
    await d.press('Shift+Tab', 'ArrowDown')
    t.eq([await F(p, 'focus'), await F(p, 'select', 'move-to-board'), await F(p, 'select', 'move-to-list'), await F(p, 'select', 'move-to-position')], [['move-to-board', null], [other, ['Flows', 'Other']], [O1, ['Elsewhere', 'Empty there']], ['1', ['1 (top)', '2 (bottom)']]], 'Shift+Tab reaches the board; another board chosen: its lists, the first one set, at the bottom')
    await d.press('Tab', 'Tab', 'Tab')
    await step(p, 'Move, to another board', () => d.press('Enter'), ['local:Move card'])
    now = await drawn(p, 'the board is drawn without the card')
    t.eq([now[2][1], await F(p, 'cards', O1), await said(p, 'Card moved to “Elsewhere” on “Other”'), await F(p, 'board')], [[c1, c2, c3], [o1, a2], true, 'Flows'], 'the card is at the end of that list on the other board and gone from this one, which stays on screen; the toast names the list and the board')
    await see(p, 'focus', [], tileOf(c2), 'the focus goes to the card that took its place in the list')
    await step(p, 'Undo in the toast brings the card back', () => d.T('toast-action').click(), ['undo:Move card'])
    now = await drawn(p, 'the card is drawn again')
    t.eq(now[2][1], [c1, a2, c2, c3], 'where it was')

    // Move to bottom, Move to top
    await d.cardMenu(a2)
    await step(p, '"Move to bottom"', () => d.T('card-menu-bottom').click(), ['local:Move card'])
    t.eq((await drawn(p, 'the card is drawn at the bottom'))[2][1], [c1, c2, c3, a2], 'the card is the last of its list')
    await see(p, 'focus', [], ['card-menu', a2], 'with the focus on its quick-edit button')
    await d.cardMenu(a2)
    t.eq((await F(p, 'rows')).filter((row) => row.endsWith('!')), ['card-menu-bottom!'], 'at the bottom, "Move to bottom" cannot be pressed')
    await step(p, '"Move to top"', () => d.T('card-menu-top').click(), ['local:Move card'])
    t.eq((await drawn(p, 'the card is drawn at the top'))[2][1], [a2, c1, c2, c3], 'the card is the first of its list')
    await see(p, 'focus', [], ['card-menu', a2], 'with the focus on its quick-edit button')
    await d.cardMenu(a2)
    t.eq((await F(p, 'rows')).filter((row) => row.endsWith('!')), ['card-menu-top!'], 'at the top, "Move to top" cannot be pressed')
    await d.press('Escape')
    await see(p, 'focus', [], ['card-menu', a2], 'Escape closes the menu and returns to its button')

    // Duplicate
    await d.cardMenu(a2)
    await step(p, '"Duplicate"', () => d.T('card-menu-duplicate').click(), ['local:Duplicate card'])
    now = await drawn(p, 'the copy is drawn')
    const twin = now[2][1][1]
    t.eq([now[2][1].length, now[2][1][0], await F(p, 'card', twin)], [5, a2, { title: 'Alpha two', done: 'false', labels: ['feature'], due: 'soon', kept: null }], 'the copy lies right below the card, with its title, its label and its due date')
    await see(p, 'focus', [], ['card-tile', twin], 'the keyboard goes to the copy')
    t.eq((await F(p, 'toasts')).filter((line) => line.startsWith('Card duplicated')), ['Card duplicated [Undo]'], 'a toast says "Card duplicated" and offers Undo')

    // Mark as done, Mark as not done
    await d.cardMenu(a2)
    t.eq(await F(p, 'text', 'card-menu-done'), 'Mark as done', 'the row reads "Mark as done" for a card that is not')
    await step(p, '"Mark as done"', () => d.T('card-menu-done').click(), ['local:Mark card done'])
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'true', labels: ['feature'], due: 'done', kept: null }, 'the tile shows the card done, and its date no longer as due soon')
    await see(p, 'focus', [], ['card-menu', a2], 'the focus is on the quick-edit button of the tile that was drawn again')
    await d.cardMenu(a2)
    t.eq(await F(p, 'text', 'card-menu-done'), 'Mark as not done', 'now the row reads "Mark as not done"')
    await step(p, '"Mark as not done"', () => d.T('card-menu-done').click(), ['local:Mark card not done'])
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'false', labels: ['feature'], due: 'soon', kept: null }, 'the tile shows it open again')

    // Archive, and Undo in its toast
    await d.cardMenu(a2)
    await step(p, '"Archive"', () => d.T('card-menu-archive').click(), ['local:Archive card'])
    now = await drawn(p, 'the board is drawn without the archived card')
    t.eq([now[2][1], (await rec(p, a2)).archived, await said(p, 'Card archived'), await F(p, 'count', 'toast-action')], [[twin, c1, c2, c3], true, true, 1], 'the card is archived and off the canvas; a toast says so and offers Undo')
    await see(p, 'focus', [], tileOf(twin), 'the focus goes to the card that took its place')
    await step(p, 'Undo in the toast brings it back', () => d.T('toast-action').click(), ['undo:Archive card'])
    now = await drawn(p, 'the card is drawn again')
    t.eq([now[2][1], (await rec(p, a2)).archived, await F(p, 'count', 'toast-action')], [[a2, twin, c1, c2, c3], undefined, 0], 'at its place, not archived; the toast is gone')

    // ---- with the keyboard: the E key on a card ----
    await d.walkTo(m1)
    await d.press('e')
    await see(p, 'pop', [], 'card-menu-pop', 'E on a card opens its menu')
    t.eq([await F(p, 'rows'), await F(p, 'focus')], [['card-menu-open', 'card-menu-labels', 'card-menu-members', 'card-menu-due', 'card-menu-cover', 'card-menu-move', 'card-menu-top!', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done', 'card-menu-archive'], ['card-menu-open', null]], 'the same rows (the first card cannot go further up), the keyboard on the first')
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter on "Open card" opens the dialog')
    t.eq([(await F(p, 'dlg')).id, await F(p, 'focus')], [m1, ['card-dialog', m1]], 'of that card, with the focus inside')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(m1), 'Escape returns to the tile')

    await d.press('e', 'ArrowDown', 'Enter')
    await see(p, 'pop', [], 'label-picker', 'E, Down, Enter: the label picker')
    await p.keyboard.type('cho')
    await step(p, 'the name typed, and Enter on the one label left ticks it', () => d.press('Enter'), ['local:Add label'])
    await see(p, 'card', [m1], { title: 'Mid one', done: 'false', labels: ['chore'], due: null, kept: null }, 'the tile shows the chip')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(m1), 'Escape closes the picker and returns to the tile')

    await d.press('e', 'ArrowDown', 'ArrowDown', 'Enter')
    await see(p, 'pop', [], 'member-picker', 'E, Down twice, Enter: the member picker')
    await see(p, 'focus', [], ['member-search', null], 'with the keyboard in its search field')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(m1), 'Escape closes it and returns to the tile')

    await d.press('e', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter')
    await see(p, 'focus', [], ['due-today', null], 'E, Down three times, Enter: the due picker, on "Today"')
    const today = await d.T('due-today').getAttribute('data-value')
    await step(p, 'Enter sets today', () => d.press('Enter'), ['local:Set due date'])
    t.eq([(await rec(p, m1)).due, await F(p, 'pop')], [today, null], 'the card is due today, the picker closed')
    await see(p, 'focus', [], tileOf(m1), 'and the focus is back on the tile')

    await d.press('e', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter')
    await see(p, 'focus', [], ['move-to-list', null], 'E, Down five times (past "Cover…"), Enter: the move picker, on the list')
    await d.press('ArrowDown', 'Tab', 'Tab')
    await step(p, 'the next list chosen, Tab to "Move", Enter', () => d.press('Enter'), ['local:Move card'])
    now = await drawn(p, 'the card is drawn in the next list')
    t.eq([now[1][1], now[2][1].slice(-1)], [[m2], [m1]], 'at its bottom')
    await see(p, 'focus', [], tileOf(m1), 'the focus went with the card')

    await d.press('e', 'End')
    t.eq(await F(p, 'focus'), ['card-menu-archive', null], 'E, End: the last row, "Archive"')
    await step(p, 'Enter archives the card', () => d.press('Enter'), ['local:Archive card'])
    now = await drawn(p, 'the board is drawn without it')
    await see(p, 'focus', [], tileOf(now[2][1][now[2][1].length - 1]), 'the focus goes to the card above the place it left (it was the last)')
    await step(p, 'Ctrl+Z brings it back', () => d.press('Control+z'), ['undo:Archive card'])
    now = await drawn(p, 'the card is drawn again')
    t.eq([now[1][1], now[2][1].slice(-1), (await F(p, 'focus'))[0]], [[m2], [m1], 'card-tile'], 'at its place; the keyboard is still on a card')
  })

  // =================================================================================================================
  // 2. The card dialog: its actions with the real pickers on top of it.
  // =================================================================================================================
  await scenario('card dialog', async () => {
    const fx = mainFixture('m8fb', 23)
    const { bug, feature, A, M } = fx.ids
    const [a1, a2] = fx.ids.a
    const [m1, m2] = fx.ids.m
    b.server.put('/m8-flows-dialog.html', fx.text)
    const p = await open(await wide(), '/m8-flows-dialog.html')
    const d = drive(p)
    await drawn(p, 'card dialog: the fixture is on the canvas')

    await d.card(a1).locator(q('card-title')).click()
    await see(p, 'sheets', [], ['card-dialog'], 'a press on a tile opens the card dialog')
    let dlg = await F(p, 'dlg')
    t.eq([dlg.id, dlg.title, dlg.list, dlg.labels, dlg.due, await F(p, 'focus')], [a1, 'Alpha one', 'Todo', ['bug'], null, ['card-dialog', a1]], 'of that card, with the focus inside')

    // Labels
    await d.T('dialog-act-labels').click()
    await see(p, 'pop', [], 'label-picker', 'its "Labels" action opens the real label picker on top of the dialog')
    t.eq([await F(p, 'attr', 'label-picker', 'data-card'), await F(p, 'ticked', bug), await F(p, 'focus'), await F(p, 'sheets')], [a1, 'true', ['label-search', null], ['card-dialog']], 'for that card, its label ticked, the focus in the picker, the dialog still open beneath')
    await step(p, 'a press on another label', () => d.labelRow(feature).click(), ['local:Add label'])
    await see(p, 'card', [a1], { title: 'Alpha one', done: 'false', labels: ['bug', 'feature'], due: null, kept: null }, 'the tile behind the dialog shows the second chip')
    t.eq((await F(p, 'dlg')).labels, ['bug', 'feature'], 'and so does the dialog')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-act-labels', a1], 'Escape closes the picker first: the focus is back on the action in the dialog')
    t.eq([await F(p, 'pop'), await F(p, 'sheets')], [null, ['card-dialog']], 'the picker is closed, the dialog is not')

    // Dates
    await d.T('dialog-act-due').click()
    await see(p, 'pop', [], 'due-picker', 'its "Dates" action opens the real due picker on top of the dialog')
    const tomorrow = await d.T('due-tomorrow').getAttribute('data-value')
    await step(p, 'a press on "Tomorrow"', () => d.T('due-tomorrow').click(), ['local:Set due date'])
    await see(p, 'card', [a1], { title: 'Alpha one', done: 'false', labels: ['bug', 'feature'], due: 'soon', kept: null }, 'the tile behind the dialog shows the date')
    t.eq([(await F(p, 'dlg')).due, (await rec(p, a1)).due, await F(p, 'pop')], ['soon', tomorrow, null], 'so does the dialog; the card holds the day; the picker closed itself')
    await see(p, 'focus', [], ['dialog-act-due', a1], 'the focus is back on the action in the dialog')
    await d.press('Enter')
    await see(p, 'pop', [], 'due-picker', 'Enter on the action opens the picker again')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-act-due', a1], 'Escape closes the picker first …')
    t.eq(await F(p, 'sheets'), ['card-dialog'], '… and leaves the dialog open')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a1), '… and the second Escape closes the dialog: the focus is on the tile')
    t.eq(await F(p, 'sheets'), [], 'no sheet is open')

    // Move
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter on the tile opens the dialog again')
    await d.T('dialog-act-move').click()
    await see(p, 'pop', [], 'move-pop', 'its "Move" action opens the move picker on top of the dialog')
    t.eq([await F(p, 'focus'), await F(p, 'select', 'move-to-list')], [['move-to-list', null], [A, ['Todo', 'Doing', 'Later', 'Done']]], 'set to where the card is, the focus on the list')
    await d.press('ArrowDown', 'Tab', 'Tab')
    await step(p, 'the next list chosen, and "Move"', () => d.press('Enter'), ['local:Move card'])
    await see(p, 'tiles', [M], [m1, m2, a1], 'the tile behind the dialog is at the bottom of that list')
    t.eq([(await F(p, 'dlg')).list, await F(p, 'pop'), await F(p, 'sheets'), await said(p, 'Card moved to “Doing”')], ['Doing', null, ['card-dialog'], true], 'the dialog names the new list and stays open; a toast says where the card went')
    await see(p, 'focus', [], ['dialog-act-move', a1], 'the focus is back on the action in the dialog')

    // the header's own way to the same pickers
    await d.T('dialog-list').click()
    await see(p, 'pop', [], 'move-pop', 'the list named in the head of the dialog opens the move picker too')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-list', a1], 'Escape returns to it')
    await d.T('dialog-labels').click()
    await see(p, 'pop', [], 'label-picker', 'the labels shown in the dialog open the label picker')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-labels', a1], 'Escape returns to them')

    // Duplicate
    await step(p, '"Duplicate"', () => d.T('dialog-act-duplicate').click(), ['local:Duplicate card'])
    const copy = (await F(p, 'cards', M))[3]
    dlg = await F(p, 'dlg')
    t.eq([dlg.id, dlg.title, dlg.labels, dlg.due, await F(p, 'tiles', M)], [copy, 'Alpha one', ['bug', 'feature'], 'soon', [m1, m2, a1, copy]], 'the dialog goes on with the copy, which has the same title and lies right below the card behind it')
    await see(p, 'focus', [], ['dialog-title', copy], 'the focus is on the title of the copy')
    t.ok((await F(p, 'toasts')).some((line) => line === 'Card duplicated [Undo]'), 'a toast says "Card duplicated", and offers Undo', JSON.stringify(await F(p, 'toasts')))
    await step(p, 'Undo in that toast takes the copy away', () => p.locator(q('toast') + ':has-text("Card duplicated") ' + q('toast-action')).click(), ['undo:Duplicate card'])
    await see(p, 'sheets', [], [], 'the dialog of the copy closes with it')
    t.eq([await F(p, 'tiles', M), (await heard(p)).filter((line) => /deleted/.test(line))], [[m1, m2, a1], []], 'the copy is gone from the canvas, and nothing claims that a card was deleted')
    await see(p, 'focus', [], tileOf(a1), 'the focus is on the tile the dialog was opened from')

    // Archive
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter opens the dialog of the card again')
    await step(p, '"Archive"', () => d.T('dialog-act-archive').click(), ['local:Archive card'])
    await see(p, 'sheets', [], [], 'the dialog closes')
    await see(p, 'tiles', [M], [m1, m2], 'the tile is gone')
    t.eq(await said(p, 'Card archived'), true, 'a toast says so and offers Undo')
    await see(p, 'focus', [], tileOf(m2), 'the focus goes to the card next to the place it left')
    await step(p, 'Undo in the toast brings the card back', () => p.locator(q('toast') + ':has-text("Card archived") ' + q('toast-action')).click(), ['undo:Archive card'])
    await see(p, 'tiles', [M], [m1, m2, a1], 'the tile is back')

    // by keyboard alone: Tab to an action, the picker, Escape twice
    await d.walkTo(a2)
    await d.press('Enter')
    await see(p, 'focus', [], ['card-dialog', a2], 'keyboard: Enter on a card opens its dialog')
    for (let i = 0; i < 40 && (await F(p, 'focus'))[0] !== 'dialog-act-labels'; i++) await d.press('Tab')
    t.eq(await F(p, 'focus'), ['dialog-act-labels', a2], 'Tab reaches the "Labels" action')
    await d.press('Enter')
    await see(p, 'focus', [], ['label-search', null], 'Enter opens the picker, the focus in its search field')
    await d.press('ArrowDown')
    await see(p, 'focus', [], ['label-toggle', bug], 'Down goes to the first label')
    await step(p, 'Enter ticks it', () => d.press('Enter'), ['local:Add label'])
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'false', labels: ['bug'], due: null, kept: null }, 'the tile behind shows the chip')
    await d.press('Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab')
    t.eq([await F(p, 'pop'), await inPage(p, () => !!document.activeElement.closest('.pf-pop'))], ['label-picker', true], 'Tab stays inside the picker: it never lands in the dialog beneath')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-act-labels', a2], 'Escape: the picker closes, the focus is on the action')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape again: the dialog closes, the focus is on the tile')
  })

  // =================================================================================================================
  // 3. The keyboard on the real canvas.
  // =================================================================================================================
  await scenario('keys', async () => {
    const fx = mainFixture('m8fc', 37)
    const { A, M, C, D } = fx.ids
    const [a1, a2, a3, a4] = fx.ids.a
    const [m1, m2] = fx.ids.m
    const [c1, c2, c3] = fx.ids.c
    const [d1] = fx.ids.d
    b.server.put('/m8-flows-keys.html', fx.text)
    const p = await open(await wide(), '/m8-flows-keys.html')
    const d = drive(p)
    const start = await drawn(p, 'keys: the fixture is on the canvas')
    const fold = (id) => d.list(id).locator(q('list-collapse')).click()
    const unfold = (id) => d.list(id).locator(q('list-name')).click()
    const COLLAPSED = ', so the card stays here. Expand a list to move the card into it.'

    // ---- the list in the middle, collapsed with its real button ----
    await step(p, 'the "Collapse list" button of the list in the middle', () => fold(M), ['local:Collapse list'])
    await see(p, 'folded', [], [M], 'the list in the middle is a strip')
    await d.walkTo(a1)
    await d.press('ArrowRight')
    await see(p, 'focus', [], tileOf(c1), 'Right passes over the collapsed list, to the card at the same height in the list behind it')
    await d.press('ArrowRight')
    await see(p, 'focus', [], tileOf(d1), 'Right again: the next list')
    await d.press('ArrowLeft', 'ArrowLeft')
    await see(p, 'focus', [], tileOf(a1), 'Left twice passes over it on the way back, and ends on the card the run began on')
    await d.press('ArrowDown')

    await step(p, 'Shift+Right moves the card past the collapsed list', () => d.press('Shift+ArrowRight'), ['local:Move card'])
    let now = await drawn(p, 'the canvas shows the move')
    t.eq([now[0][1], now[1][1], now[2][1]], [[a1, a3, a4], [m1, m2], [c1, a2, c2, c3]], 'into the next open list, at the same place; the collapsed list holds what it held')
    await see(p, 'focus', [], tileOf(a2), 'the focus goes with the card')
    await step(p, 'Shift+Left moves it back past the collapsed list', () => d.press('Shift+ArrowLeft'), ['local:Move card'])
    t.eq(await drawn(p, 'the canvas shows the move back'), [start[0], start[1], start[2], start[3]], 'everything is where it was')
    await step(p, '"." and "," do the same', () => d.press('.', ','), ['local:Move card', 'local:Move card'])
    t.eq([await drawn(p, 'the canvas after "." and ","'), await F(p, 'focus'), await F(p, 'count', 'toast')], [start, tileOf(a2), 0], 'there and back; the focus is on the card; nothing was said')

    // ---- every other list collapsed ----
    await step(p, 'the other lists collapsed too', async () => {
      await fold(C)
      await fold(D)
    }, ['local:Collapse list', 'local:Collapse list'])
    await see(p, 'folded', [], [M, C, D], 'three strips and one open list')
    await d.walkTo(a2)
    await step(p, 'Shift+Right with every list on that side collapsed moves nothing', () => d.press('Shift+ArrowRight'), [])
    t.eq([await heard(p), await F(p, 'focus'), await F(p, 'cards', A)], [['The lists on the right are collapsed' + COLLAPSED], tileOf(a2), [a1, a2, a3, a4]], 'a toast says why the card stays; the card is where it was, with the keyboard on it')
    await step(p, '"." says the same', () => d.press('.'), [])
    t.eq([await heard(p), (await F(p, 'count', 'toast')) <= 1, await F(p, 'cards', A)], [['The lists on the right are collapsed' + COLLAPSED], true, [a1, a2, a3, a4]], 'it is said again, in place of the first toast and not next to it')
    await step(p, 'Shift+Left at the first list: there is no list that way', () => d.press('Shift+ArrowLeft', ','), [])
    t.eq(await heard(p), [], 'nothing is said: no list was passed over')
    await d.press('ArrowRight')
    t.eq(await F(p, 'focus'), tileOf(a2), 'Right has nowhere to go: the focus stays')
    await step(p, 'a press on the strip of the last list but one expands it', () => unfold(C), ['local:Expand list'])
    await d.walkTo(c1)
    await step(p, 'Shift+Right from there: one collapsed list lies that way', () => d.press('Shift+ArrowRight'), [])
    t.eq([await heard(p), await F(p, 'focus')], [['The list on the right is collapsed' + COLLAPSED], tileOf(c1)], 'the toast speaks of one list; the card stays')
    await step(p, 'Shift+Left from there passes the collapsed list in the middle', () => d.press('Shift+ArrowLeft'), ['local:Move card'])
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await F(p, 'focus')], [[c1, a1, a2, a3, a4], [m1, m2], tileOf(c1)], 'the card is the first of the first list; the focus is with it')
    await step(p, 'Ctrl+Z takes the move back', () => d.press('Control+z'), ['undo:Move card'])
    await step(p, 'the strips expanded again', async () => {
      await unfold(M)
      await unfold(D)
    }, ['local:Expand list', 'local:Expand list'])
    await see(p, 'folded', [], [], 'every list is open')
    t.eq(await drawn(p, 'the canvas after all of it'), start, 'and holds what it held at the start')

    // ---- every shortcut reaches its real surface ----
    await d.walkTo(a2)
    await d.press('n')
    await see(p, 'focus', [], ['composer-input', A], 'N opens "Add a card" in the list the keyboard is in')
    await p.keyboard.type('Fresh card')
    await step(p, 'a title and Enter add the card', () => d.press('Enter'), ['local:Add card'])
    const fresh = (await F(p, 'cards', A))[4]
    await see(p, 'card', [fresh], { title: 'Fresh card', done: 'false', labels: [], due: null, kept: null }, 'the new card is the last of that list')
    await d.press('Escape')
    await see(p, 'focus', [], ['composer-open', A], 'Escape closes the composer: the focus is on "Add a card"')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(fresh), 'Up from there is the last card')

    await step(p, 'Space marks the card done', () => d.press('Space'), ['local:Mark card done'])
    await see(p, 'card', [fresh], { title: 'Fresh card', done: 'true', labels: [], due: null, kept: null }, 'the tile shows it')
    await step(p, 'Space again marks it not done', () => d.press('Space'), ['local:Mark card not done'])
    t.eq(await F(p, 'focus'), tileOf(fresh), 'the focus stays on the card')

    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter opens the card dialog')
    t.eq((await F(p, 'dlg')).id, fresh, 'of the card the keyboard is on')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(fresh), 'Escape returns to the tile')

    await d.press('e')
    await see(p, 'pop', [], 'card-menu-pop', 'E opens the card menu')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(fresh), 'Escape returns to the tile')
    await d.press('l')
    await see(p, 'pop', [], 'label-picker', 'L opens the label picker')
    t.eq(await F(p, 'attr', 'label-picker', 'data-card'), fresh, 'for that card')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(fresh), 'Escape returns to the tile')
    await d.press('d')
    await see(p, 'pop', [], 'due-picker', 'D opens the due picker')
    t.eq(await F(p, 'attr', 'due-picker', 'data-card'), fresh, 'for that card')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(fresh), 'Escape returns to the tile')

    await step(p, 'C archives the card', () => d.press('c'), ['local:Archive card'])
    await see(p, 'tiles', [A], [a1, a2, a3, a4], 'the tile is gone')
    t.eq(await said(p, 'Card archived'), true, 'the real archive says so and offers Undo')
    await see(p, 'focus', [], tileOf(a4), 'the keyboard is on the card above the place it left')
    await step(p, 'Ctrl+Z brings the card back', () => d.press('Control+z'), ['undo:Archive card'])
    await see(p, 'tiles', [A], [a1, a2, a3, a4, fresh], 'the tile is back')

    const cameFrom = await F(p, 'focus')
    await d.press('/')
    await see(p, 'focus', [], ['filter-text', null], '"/" puts the caret in the filter field')
    await p.keyboard.type('alpha t')
    await see(p, 'counts', [], ['2 of 5', '0 of 2', '0 of 3', '0 of 1'], 'what is typed there filters the board: every list counts what it shows')
    const shownThen = await F(p, 'tiles', A)
    await d.press('Escape')
    await see(p, 'counts', [], ['5', '2', '3', '1'], 'Escape takes the text off')
    t.eq([await F(p, 'value', 'filter-text'), await F(p, 'focus')], ['', ['filter-text', null]], 'and the caret is still in the field')
    await d.press('Escape')
    // The card the keyboard came from was hidden by what was typed, and its tile was drawn anew since.
    await see(p, 'focus', [], tileOf(a4), 'Escape again leaves the field for the card the keyboard came from: the focus is never left on the page itself')
    t.eq([cameFrom, shownThen, (await F(p, 'tiles', A)).includes(a4)], [tileOf(a4), [a2, a3], true], 'the card and not the Filter button: the keyboard came from "Alpha four", which the filter took off the canvas meanwhile; its tile is drawn anew once the text is off, and the filter gives the keyboard back to the card by its id')
    await d.press('ArrowDown')
    await see(p, 'focus', [], tileOf(fresh), 'Down from there lands on the card below it')
    await d.press('f')
    await see(p, 'focus', [], ['filter-text', null], 'F puts the caret there too')
    await d.press('Enter')
    await see(p, 'focus', [], tileOf(fresh), 'Enter leaves the field, and the keyboard is back on the card it came from')

    await d.press('ArrowDown', 'b')
    await see(p, 'pop', [], 'board-menu', 'B opens the board switcher')
    t.eq(await F(p, 'count', 'board-option'), 2, 'with both boards in it')
    await d.press('Escape')
    await see(p, 'pop', [], null, 'Escape closes it')
    t.eq((await F(p, 'focus'))[0], 'board-picker', 'the focus is on the control of the top bar it hangs on')

    await d.walkTo(a2)
    await d.press('Shift+Slash')
    await see(p, 'sheets', [], ['shortcuts'], '"?" opens the list of shortcuts')
    const listed = await inPage(p, () => Array.from(document.querySelectorAll('[data-test="shortcut-row"]'), (el) => el.getAttribute('data-key')))
    t.eq(listed, ['up-down', 'left-right', 'home-end', 'escape', 'move-up-down', 'move-left-right', 'open', 'done', 'menu', 'labels', 'members', 'due', 'archive', 'new-card', 'filter', 'boards', 'undo', 'redo', 'save', 'shortcuts', 'select', 'select-to', 'select-all', 'select-bar'], 'with every module in the page, every shortcut is listed')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape closes it and the keyboard is back on the card')

    // ---- the keys rest while something else has the keyboard ----
    const quiet = async (name, keys, want) => {
      await step(p, name + ': the keys rest', () => d.press(...keys), [])
      t.eq([await F(p, 'pop'), await F(p, 'sheets'), await F(p, 'count', 'composer')], want, name + ': nothing else opened, and what was open still is')
    }
    await d.press('e')
    await until(p, () => window.__f.pop() === 'card-menu-pop')
    await quiet('with the card menu open', ['c', 'n', 'd', 'Shift+ArrowRight', 'Shift+ArrowDown', '.', 'b', 'Shift+Slash', '/'], ['card-menu-pop', [], 0])
    await d.press('Escape')
    await d.press('d')
    await until(p, () => window.__f.pop() === 'due-picker')
    await quiet('with the due picker open', ['c', 'n', 'e', 'l', 'Shift+ArrowRight', '.', 'b', 'Shift+Slash'], ['due-picker', [], 0])
    await d.press('Escape')
    await d.press('l')
    await until(p, () => window.__f.pop() === 'label-picker')
    await quiet('with the label picker open', ['c', 'n', 'e', 'd', 'Shift+ArrowRight', '.', 'b', 'Shift+Slash'], ['label-picker', [], 0])
    t.eq(await F(p, 'value', 'label-search'), 'cned.b?', 'what was typed went into its search field')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'after each of them Escape returned to the card')
    await d.press('Enter')
    await until(p, () => window.__f.sheets().length === 1)
    await quiet('with the card dialog open', ['c', 'n', 'e', 'l', 'd', '/', 'f', 'b', 'Shift+Slash', 'Shift+ArrowRight', 'Shift+ArrowDown', '.', 'ArrowDown', 'ArrowRight', 'Home'], [null, ['card-dialog'], 0])
    t.eq([(await F(p, 'dlg')).id, await F(p, 'focus')], [a2, ['card-dialog', a2]], 'the dialog is still on the same card, the focus still in it')
    await d.press('Escape')
    await d.press('Shift+Slash')
    await until(p, () => window.__f.sheets().length === 1)
    await quiet('with the list of shortcuts open', ['c', 'n', 'e', 'l', 'd', '/', 'b', 'Shift+ArrowRight', '.'], [null, ['shortcuts'], 0])
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape returned to the card')
    await d.press('n')
    await until(p, () => window.__f.count('composer') === 1)
    await quiet('in the composer', ['c', 'e', 'l', 'd', 'b', 'f', '/', 'Shift+Slash', '.', ',', 'Shift+ArrowRight', 'Shift+ArrowDown'], [null, [], 1])
    t.eq(await F(p, 'value', 'composer-input'), 'celdbf/?.,', 'what was typed went into its field')
    await p.keyboard.press('Control+a')
    await p.keyboard.press('Delete')
    await d.press('Escape')
    await d.press('/')
    await until(p, () => (window.__f.focus() || [])[0] === 'filter-text')
    await quiet('in the filter field', ['c', 'n', 'e', 'l', 'd', 'b', 'Shift+Slash', '.', 'Shift+ArrowRight'], [null, [], 0])
    t.eq(await F(p, 'value', 'filter-text'), 'cneldb?.', 'what was typed went into the field')
    await d.press('Escape', 'Escape')
    await see(p, 'counts', [], ['5', '2', '3', '1'], 'the filter is off again')

    // a drag in flight
    const from = await d.center(d.card(a3).locator(q('card-title')))
    await log(p)
    await p.mouse.move(from.x, from.y)
    await p.mouse.down()
    await p.mouse.move(from.x + 4, from.y + 6)
    await p.mouse.move(from.x + 40, from.y + 30)
    await until(p, () => window.__f.count('drag-ghost') === 1)
    t.eq(await F(p, 'count', 'drag-ghost'), 1, 'a card is being dragged')
    await d.press('c', 'n', 'e', 'l', 'd', 'b', '/', 'Shift+Slash', 'Shift+ArrowRight', '.', 'Space')
    await frames(p)
    t.eq([await log(p), await F(p, 'pop'), await F(p, 'sheets'), await F(p, 'count', 'composer'), await F(p, 'count', 'drag-ghost'), (await F(p, 'focus') || [])[0] === 'filter-text'], [[], null, [], 0, 1, false], 'during a drag the keys rest: nothing changed, nothing opened, the drag goes on')
    await d.press('Escape')
    await p.mouse.up()
    await until(p, () => window.__f.count('drag-ghost') === 0)
    t.eq([await F(p, 'tiles', A), await log(p)], [[a1, a2, a3, a4, fresh], []], 'Escape cancels the drag: the card is where it was')

    // ---- keys that arrive faster than the canvas repaints ----
    // A key pressed before the repaint of the change before it must act on the board as it is, not as it is still
    // drawn: the focus and the action follow the card that was moved.
    /** Press the keys while the page gets no animation frame: not one repaint falls between them. → the frames kept back */
    const burst = async (...keys) => {
      let held = 0
      await frames(p) // what was asked for before is painted first: the canvas is up to date when the burst begins
      await F(p, 'hold')
      try {
        await d.press(...keys)
      } finally {
        held = await F(p, 'release')
      }
      await frames(p)
      return held
    }
    await d.walkTo(a2)
    await log(p)
    t.ok((await burst('Shift+ArrowRight', 'ArrowDown')) > 0, 'two keys with no repaint between them: Shift+Right moves a card, then Down')
    await see(p, 'focus', [], tileOf(m2), 'Down goes on from the card where it is now: to the card below it in its new list')
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await log(p)], [[a1, a3, a4, fresh], [m1, a2, m2], ['local:Move card']], 'the card was moved once, and nothing else')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(a2), 'Up from there is the moved card')
    await burst('Shift+ArrowLeft', 'ArrowUp')
    await see(p, 'focus', [], tileOf(a1), 'Shift+Left, then Up at once: the card above it in the list it went back to')
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await log(p)], [[a1, a2, a3, a4, fresh], [m1, m2], ['local:Move card']], 'the card is back at its place')
    await d.press('ArrowDown')
    await see(p, 'focus', [], tileOf(a2), 'Down: the card again')
    await d.press('Shift+ArrowRight', 'ArrowDown')
    await see(p, 'focus', [], tileOf(m2), 'the same two keys pressed back to back with frames as they come: the same end, whether a repaint fell between them or not')
    await d.press('ArrowUp', 'Shift+ArrowLeft')
    await see(p, 'cards', [A], [a1, a2, a3, a4, fresh], 'and back')
    await see(p, 'focus', [], tileOf(a2), 'with the keyboard on the card')
    await log(p)
    await burst('Shift+ArrowRight', 'ArrowDown', 'Shift+ArrowLeft', 'ArrowUp')
    await see(p, 'cards', [A], [a1, a3, m2, a4, fresh], 'move, travel, move, travel in one burst: the second move takes the card that Down went to')
    await see(p, 'focus', [], tileOf(a3), 'and Up goes on from where that card is now: each key waited for the repaint of the move before it')
    t.eq([await F(p, 'cards', M), await log(p)], [[m1, a2], ['local:Move card', 'local:Move card']], 'two cards were moved, one place each')
    await d.press('ArrowDown')
    await see(p, 'focus', [], tileOf(m2), 'Down: the second card')
    await d.press('Shift+ArrowRight')
    await see(p, 'cards', [M], [m1, a2, m2], 'which goes back to its list')
    await burst('ArrowUp', 'Shift+ArrowLeft', 'ArrowDown', 'Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'a move, Down, then Enter in one burst: a card dialog opens')
    t.eq([(await F(p, 'dlg')).id, await F(p, 'cards', A), await F(p, 'cards', M)], [a3, [a1, a2, a3, a4, fresh], [m1, m2]], 'of the card that Down went to, not of the moved one: Enter waited its turn')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a3), 'Escape returns to that card')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(a2), 'Up: the first card again')
    await log(p)
    await burst('Shift+ArrowRight', 'Shift+ArrowDown', 'Shift+ArrowRight', 'Shift+ArrowUp')
    await see(p, 'tiles', [C], [c1, a2, c2, c3], 'Shift with Right, Down, Right, Up in one burst: the card goes two lists on, each step from where the step before put it')
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await F(p, 'focus'), await log(p)], [[a1, a3, a4, fresh], [m1, m2], tileOf(a2), ['local:Move card', 'local:Move card', 'local:Move card', 'local:Move card']], 'one move per key, the lists it passed are as they were, and the keyboard is on the card')
    await burst('Shift+ArrowLeft', 'Shift+ArrowLeft')
    await see(p, 'tiles', [A], [a1, a2, a3, a4, fresh], 'Shift+Left twice in one burst: back in its list, at the same height')
    t.eq([await F(p, 'cards', M), await F(p, 'cards', C), await F(p, 'focus')], [[m1, m2], [c1, c2, c3], tileOf(a2)], 'with the keyboard on it')
    await log(p)
    await burst('Shift+ArrowDown', 'Shift+ArrowDown', 'ArrowDown', 'Shift+ArrowRight')
    await see(p, 'cards', [M], [m1, m2, fresh], 'Shift+Down twice, Down, Shift+Right in one burst: the last key moves the card that Down went to')
    await see(p, 'focus', [], tileOf(fresh), 'and the keyboard is on that card')
    t.eq([await F(p, 'cards', A), await log(p)], [[a1, a3, a4, a2], ['local:Move card', 'local:Move card', 'local:Move card']], 'the first card went down two places and stayed in its list: three moves in all, each of the card the keyboard was on')
    await d.walkTo(a2)
    await burst('Shift+ArrowRight', 'Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Shift+Right, then Enter at once: the card dialog opens')
    const moved = await F(p, 'dlg')
    t.eq([moved.id, moved.list, await F(p, 'cards', M)], [a2, 'Doing', [m1, m2, fresh, a2]], 'of the moved card, which it shows in its new list')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape returns to its tile')
    await log(p)
    await burst('Shift+ArrowLeft', 'Space')
    await see(p, 'card', [a2], { title: 'Alpha two', done: 'true', labels: [], due: null, kept: null }, 'Shift+Left, then Space at once: the moved card is marked done')
    t.eq([await F(p, 'cards', A), await F(p, 'focus'), await log(p)], [[a1, a3, a4, a2], tileOf(a2), ['local:Move card', 'local:Mark card done']], 'in the list it went back to, with the keyboard on it')
    await burst('Shift+ArrowRight', 'e')
    await see(p, 'pop', [], 'card-menu-pop', 'Shift+Right, then E at once: the card menu opens')
    t.eq([await F(p, 'text', 'card-menu-done'), await F(p, 'popOver', a2), await F(p, 'cards', M)], ['Mark as not done', true, [m1, m2, fresh, a2]], 'the menu of the moved card, standing where its tile is now')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape returns to its tile')
    await burst('Shift+ArrowLeft', 'n')
    await see(p, 'focus', [], ['composer-input', A], 'Shift+Left, then N at once: "Add a card" opens in the list the card is in now')
    await d.press('Escape')
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await F(p, 'count', 'composer')], [[a1, a3, a4, a2], [m1, m2, fresh], 0], 'every card is where the keys put it')
    // the same after a change that is not a move by the keys: an undo, a card archived
    await d.walkTo(a4)
    await d.press('Shift+ArrowRight')
    await see(p, 'tiles', [M], [m1, m2, a4, fresh], 'a card is moved to the next list, and drawn there')
    await see(p, 'focus', [], tileOf(a4), 'with the keyboard on it')
    await log(p)
    await burst('Control+z', 'ArrowDown')
    await see(p, 'focus', [], tileOf(a2), 'Ctrl+Z, then Down at once: Down goes on from the card where the undo has put it back')
    t.eq([await F(p, 'cards', A), await F(p, 'cards', M), await log(p)], [[a1, a3, a4, a2], [m1, m2, fresh], ['undo:Move card']], 'the move is undone, and nothing else has changed')
    await d.walkTo(a3)
    await burst('c', 'ArrowDown')
    await see(p, 'tiles', [A], [a1, a4, a2], 'C, then Down at once: the card is archived')
    await see(p, 'focus', [], tileOf(a2), 'and Down goes on from the card that took its place')
    t.eq(await log(p), ['local:Archive card'], 'in one step')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(a4), 'Up: the card above')
    await burst('c', 'Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'C, then Enter at once: a card dialog opens')
    t.eq([(await F(p, 'dlg')).id, await F(p, 'cards', A), await log(p)], [a2, [a1, a2], ['local:Archive card']], 'of the card that took the place of the archived one, as when the keys come a frame apart')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape returns to that card')
  })

  // =================================================================================================================
  // 4. A real filter in force.
  // =================================================================================================================
  await scenario('filter', async () => {
    const fx = filterFixture('m8fd', 41)
    const { bug, A, B, C, D } = fx.ids
    const [a1, a2, a3, a4, a5, a6] = fx.ids.a
    const [b1, b2, b3, b4, b5] = fx.ids.b
    const [c1] = fx.ids.c
    const [d1] = fx.ids.d
    b.server.put('/m8-flows-filter.html', fx.text)
    const p = await open(await wide(), '/m8-flows-filter.html')
    const d = drive(p)
    await drawn(p, 'filter: the fixture is on the canvas')
    const shownNow = async () => [await F(p, 'tiles', A), await F(p, 'tiles', B), await F(p, 'tiles', C), await F(p, 'tiles', D)]
    /** Wait for the canvas to show exactly these tiles, list by list, and assert it. */
    const shows = async (want, name) => {
      await until(p, ([ids, w]) => JSON.stringify(ids.map((id) => window.__f.tiles(id))) === w, [[A, B, C, D], JSON.stringify(want)])
      return t.eq(await shownNow(), want, name)
    }
    t.eq(await F(p, 'counts'), ['6', '5', '1', '1'], 'without a filter every list counts its cards')

    // ---- the filter, set the way a person sets it ----
    await d.press('/')
    await p.keyboard.type('alpha')
    await shows([[a1, a3, a4, a5, a6], [b2, b4], [], [d1]], 'text typed into the filter field: only the cards that have it are shown')
    t.eq([await F(p, 'counts'), await F(p, 'notes'), await F(p, 'attr', 'filter', 'data-on')], [['5 of 6', '2 of 5', '0 of 1', '1 of 1'], [C], 'true'], 'every list counts "shown of all"; a list with nothing to show says so')
    await d.T('filter-button').click()
    await see(p, 'pop', [], 'filter-pop', 'the Filter button opens the filter popover')
    await p.locator(q('filter-label') + '[data-id="' + bug + '"]').click()
    await shows([[a1, a3, a5, a6], [b2, b4], [], [d1]], 'a label picked there: the card without it goes')
    await d.T('filter-hide-done').click()
    await shows([[a1, a3, a6], [b2, b4], [], []], '"Hide completed cards" picked there: the completed ones go')
    t.eq([await F(p, 'counts'), await F(p, 'notes'), await F(p, 'text', 'filter-count'), await F(p, 'pop')], [['3 of 6', '2 of 5', '0 of 1', '0 of 1'], [C, D], '2', 'filter-pop'], 'the counts follow; the button counts two conditions; the popover stays open meanwhile')
    await d.press('Escape')
    await see(p, 'focus', [], ['filter-button', null], 'Escape closes the popover: the focus is on the Filter button')

    // ---- the arrows visit only the cards shown ----
    await d.letGo()
    const walk = async (...keys) => {
      const seen = []
      for (const key of keys) {
        await d.press(key)
        seen.push(await F(p, 'focus'))
      }
      return seen
    }
    t.eq(await walk('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'End', 'Home'), [a1, a3, a6, a6, a3, b4, b2, b2, a1, a6, a1].map(tileOf), 'Down, Up, Left, Right, Home and End go from shown card to shown card: no hidden card is ever under the keyboard')
    t.eq(await walk('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'), [tileOf(b2), ['composer-open', C], ['composer-open', D], ['composer-open', C], tileOf(b2), tileOf(a1)], 'a list that shows nothing is passed through on its "Add a card"')

    // ---- moves among hidden cards land where they are seen to land ----
    // Todo holds  a1 · (a2) · a3 · (a4) · (a5) · a6   and Doing  (b1) · b2 · (b3) · b4 · (b5):  ( ) is hidden.
    await step(p, 'Shift+Down on the first shown card', () => d.press('Shift+ArrowDown'), ['local:Move card'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'it is seen below the next shown card')
    t.eq([await F(p, 'cards', A), await F(p, 'focus')], [[a2, a3, a4, a5, a1, a6], tileOf(a1)], 'in the list it lies right in front of the shown card that is now below it, as a drop there would put it; the focus is with it')
    await step(p, 'Shift+Down again, to the end of what is shown', () => d.press('Shift+ArrowDown'), ['local:Move card'])
    await shows([[a3, a6, a1], [b2, b4], [], []], 'it is seen last')
    t.eq(await F(p, 'cards', A), [a2, a3, a4, a5, a6, a1], 'and lies behind the last shown card')
    await step(p, 'Shift+Down at the end of what is shown', () => d.press('Shift+ArrowDown'), [])
    await step(p, 'Shift+Up', () => d.press('Shift+ArrowUp'), ['local:Move card'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'it is seen one place up')
    t.eq(await F(p, 'cards', A), [a2, a3, a4, a5, a1, a6], 'right in front of the shown card it passed')
    await step(p, 'Shift+Right, to the same place among the shown cards of the next list', () => d.press('Shift+ArrowRight'), ['local:Move card'])
    await shows([[a3, a6], [b2, a1, b4], [], []], 'it is seen second there')
    t.eq([await F(p, 'cards', B), await F(p, 'counts'), await F(p, 'focus')], [[b1, b2, b3, a1, b4, b5], ['2 of 5', '3 of 6', '0 of 1', '0 of 1'], tileOf(a1)], 'right in front of the shown card that is now below it; the counts follow; the focus is with it')
    await step(p, 'Shift+Left takes it back', () => d.press('Shift+ArrowLeft'), ['local:Move card'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'to the second place of what its list shows')
    // with the pointer
    await step(p, 'a drag of the last shown card to the top of what is shown', async () => d.drag(a6, await d.slot(a3)), ['local:Move card'])
    await shows([[a6, a3, a1], [b2, b4], [], []], 'it is seen first')
    t.eq(await F(p, 'cards', A), [a2, a6, a3, a4, a5, a1], 'and lies right in front of the card it was dropped on')
    await step(p, 'a drag into the other list, between its two shown cards', async () => d.drag(a6, await d.slot(b4)), ['local:Move card'])
    await shows([[a3, a1], [b2, a6, b4], [], []], 'it is seen between them')
    t.eq(await F(p, 'cards', B), [b1, b2, b3, a6, b4, b5], 'and lies right in front of the lower one')
    await step(p, 'a drag below the last shown card of that list', async () => d.drag(a6, await d.slot(b4, true)), ['local:Move card'])
    await shows([[a3, a1], [b2, b4, a6], [], []], 'it is seen last')
    t.eq((await F(p, 'cards', B)).indexOf(a6) > (await F(p, 'cards', B)).indexOf(b4), true, 'and lies behind that card')
    await step(p, 'three times Ctrl+Z', () => d.press('Control+z', 'Control+z', 'Control+z'), ['undo:Move card', 'undo:Move card', 'undo:Move card'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'the drags are taken back')

    // ---- a card that stops matching ----
    // … after an edit made in its dialog
    await d.walkTo(a1)
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'the dialog of a shown card')
    await d.T('dialog-act-labels').click()
    await until(p, () => window.__f.pop() === 'label-picker')
    await step(p, 'the label the filter asks for, taken off in the dialog', () => d.labelRow(bug).click(), ['local:Remove label'])
    await shows([[a3, a6], [b2, b4], [], []], 'the tile behind the dialog goes at once')
    t.eq([await F(p, 'counts'), (await F(p, 'dlg')).id, (await F(p, 'dlg')).labels, await F(p, 'pop')], [['2 of 6', '2 of 5', '0 of 1', '0 of 1'], a1, [], 'label-picker'], 'the list counts one fewer; the dialog and the picker stay open on the card')
    await d.press('Escape')
    await see(p, 'focus', [], ['dialog-act-labels', a1], 'Escape: the picker closes, the focus is on the action in the dialog')
    await d.press('Escape')
    await see(p, 'sheets', [], [], 'Escape: the dialog closes')
    await see(p, 'focus', [], tileOf(a6), 'the card has no tile now: the keyboard is on the card that took its place')
    await step(p, 'Ctrl+Z gives the label back', () => d.press('Control+z'), ['undo:Remove label'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'and the card is shown again')
    // … after an edit made in the card menu
    await d.walkTo(a1)
    await d.press('e')
    await until(p, () => window.__f.pop() === 'card-menu-pop')
    await step(p, '"Mark as done" in the card menu, with completed cards hidden', () => d.T('card-menu-done').click(), ['local:Mark card done'])
    await shows([[a3, a6], [b2, b4], [], []], 'the tile goes')
    await see(p, 'focus', [], tileOf(a6), 'the keyboard is on the card that took its place')
    t.eq(await F(p, 'counts'), ['2 of 6', '2 of 5', '0 of 1', '0 of 1'], 'the list counts one fewer')
    await step(p, 'Space on that card: done, and hidden as well', () => d.press('Space'), ['local:Mark card done'])
    await shows([[a3], [b2, b4], [], []], 'the tile goes')
    await see(p, 'focus', [], tileOf(a3), 'the keyboard is on the card left in the list')
    await step(p, 'twice Ctrl+Z', () => d.press('Control+z', 'Control+z'), ['undo:Mark card done', 'undo:Mark card done'])
    await shows([[a3, a1, a6], [b2, b4], [], []], 'both cards are shown again')

    // ---- a card added that the filter does not show ----
    await d.walkTo(a3)
    await d.press('n')
    await see(p, 'focus', [], ['composer-input', A], 'N opens the composer under the filter')
    await p.keyboard.type('Zeta')
    await step(p, 'a card whose title the filter does not let through', () => d.press('Enter'), ['local:Add card'])
    const zeta = (await F(p, 'cards', A)).slice(-1)[0]
    await shows([[a3, a1, a6, zeta], [b2, b4], [], []], 'the new card stays in view all the same')
    t.eq([await F(p, 'card', zeta), await F(p, 'counts')], [{ title: 'Zeta', done: 'false', labels: [], due: null, kept: 'Not in the filter' }, ['4 of 7', '2 of 5', '0 of 1', '0 of 1']], 'its tile tells the user that it is not in the filter; the list counts it among the shown')
    await d.press('Escape')
    await see(p, 'focus', [], ['composer-open', A], 'Escape closes the composer')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(zeta), 'the arrows reach the card')
    await step(p, 'Shift+Up moves it among the shown cards', () => d.press('Shift+ArrowUp'), ['local:Move card'])
    await shows([[a3, a1, zeta, a6], [b2, b4], [], []], 'it is seen one place up')
    t.eq([await F(p, 'cards', A), await F(p, 'focus'), (await F(p, 'card', zeta)).kept], [[a2, a3, a4, a5, a1, zeta, a6], tileOf(zeta), 'Not in the filter'], 'right in front of the card it passed; the focus is with it; it is still in view')
    await d.press('ArrowUp')
    await step(p, 'Shift+Down on the card above moves that one past it', () => d.press('Shift+ArrowDown'), ['local:Move card'])
    await shows([[a3, zeta, a1, a6], [b2, b4], [], []], 'the two have changed places')
    await d.press('ArrowUp')
    await see(p, 'focus', [], tileOf(zeta), 'Up from there is the card that is not in the filter')
    await step(p, 'Shift+Right carries it to the next list', () => d.press('Shift+ArrowRight'), ['local:Move card'])
    await shows([[a3, a1, a6], [b2, zeta, b4], [], []], 'to the same place among what is shown there, still in view')
    t.eq([await F(p, 'cards', B), await F(p, 'focus')], [[b1, b2, b3, zeta, b4, b5], tileOf(zeta)], 'right in front of the shown card below it; the focus is with it')
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter opens its dialog')
    t.eq((await F(p, 'dlg')).title, 'Zeta', 'of that card')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(zeta), 'Escape returns to its tile')

    // ---- clearing the filter ----
    await d.T('filter-button').click()
    await until(p, () => window.__f.pop() === 'filter-pop')
    await d.T('filter-clear').click()
    const all = await drawn(p, '"Clear filter": the canvas shows every card of the board again')
    t.eq([all.map((x) => x[1].length), await F(p, 'counts'), await F(p, 'notes'), await F(p, 'value', 'filter-text'), await F(p, 'attr', 'filter', 'data-on'), (await F(p, 'card', zeta)).kept, await F(p, 'pop')], [[6, 6, 1, 1], ['6', '6', '1', '1'], [], '', 'false', null, null], 'the counts are plain, no list says "No matching cards", the field is empty, the card added meanwhile is a card like the others, the popover is closed')
    t.eq(all[1][1], [b1, b2, b3, zeta, b4, b5], 'the cards moved under the filter lie where they were seen to land, between the same neighbours')
    await see(p, 'focus', [], ['filter-button', null], 'the focus is on the Filter button')
  })

  // =================================================================================================================
  // 5. Undo across the modules.
  // =================================================================================================================
  await scenario('undo', async () => {
    const fx = mainFixture('m8fe', 53)
    const { bug, board, other, A, M, C, D, O1 } = fx.ids
    const [a1, a2, , a4] = fx.ids.a
    const [m1, m2] = fx.ids.m
    const [c1, c2, c3] = fx.ids.c
    const [o1] = fx.ids.o
    b.server.put('/m8-flows-undo.html', fx.text)
    const p = await open(await wide(), '/m8-flows-undo.html')
    const d = drive(p)
    await drawn(p, 'undo: the fixture is on the canvas')
    const toastOf = (text) => p.locator(q('toast')).filter({ hasText: text })
    const undoIn = (text) => toastOf(text).locator(q('toast-action'))
    /** [whether Undo can be pressed, whether Redo can] in the top bar. */
    const buttons = async () => [!(await F(p, 'off', 'undo')), !(await F(p, 'off', 'redo'))]
    /** Whether a toast that begins with `text` is up and offers Undo. */
    const offers = async (text) => (await F(p, 'toasts')).some((line) => line.startsWith(text) && line.endsWith(' [Undo]'))
    /** The toasts beginning with `text` that still offered Undo once the newest change had been told to every module. */
    const stillUp = async (text) => (await upAfter(p))[1].filter((line) => line.startsWith(text))
    const done = async (id) => (await F(p, 'card', id)).done

    // ---- Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and the two buttons, from the canvas ----
    t.eq(await buttons(), [false, false], 'a workspace just opened: nothing to undo, nothing to redo, both buttons are off')
    await d.walkTo(a1)
    await step(p, 'a change: Space marks a card done', () => d.press('Space'), ['local:Mark card done'])
    await inPage(p, () => window.__t.saved()) // the first save of a session keeps a snapshot: the last part restores it
    t.eq(await buttons(), [true, false], 'Undo is on, Redo is off')
    await step(p, 'Ctrl+Z on the canvas', () => d.press('Control+z'), ['undo:Mark card done'])
    t.eq([await done(a1), await buttons(), await F(p, 'focus'), await said(p, 'Undone: Mark card done')], ['false', [false, true], tileOf(a1), true], 'the card is not done; Undo is off, Redo is on; the keyboard is still on the card; a toast names what was undone')
    await step(p, 'Ctrl+Shift+Z', () => d.press('Control+Shift+Z'), ['redo:Mark card done'])
    t.eq([await done(a1), await buttons(), await said(p, 'Redone: Mark card done')], ['true', [true, false], true], 'the card is done again; Undo is on, Redo is off; a toast names what was redone')
    await step(p, 'Ctrl+Z, then Ctrl+Y', () => d.press('Control+z', 'Control+y'), ['undo:Mark card done', 'redo:Mark card done'])
    await step(p, 'the Undo button of the top bar', () => d.T('undo').click(), ['undo:Mark card done'])
    t.eq([await done(a1), await buttons()], ['false', [false, true]], 'the card is not done; the button went off with the last step, Redo is on')
    await step(p, 'Ctrl+Y right after that press, with the pointer still on the button', () => d.press('Control+y'), ['redo:Mark card done'])
    await step(p, 'the Undo button, then the Redo button', async () => {
      await d.T('undo').click()
      await d.T('redo').click()
    }, ['undo:Mark card done', 'redo:Mark card done'])
    t.eq([await done(a1), await buttons()], ['true', [true, false]], 'the card is done; Undo is on, Redo is off')
    await step(p, 'the Undo button once more', () => d.T('undo').click(), ['undo:Mark card done'])
    await d.walkTo(a2)
    await step(p, 'another change, with a step still to redo', () => d.press('Space'), ['local:Mark card done'])
    t.eq(await buttons(), [true, false], 'a new change takes Redo away')
    await step(p, 'Ctrl+Y and Ctrl+Shift+Z with nothing to redo', () => d.press('Control+y', 'Control+Shift+Z'), [])
    await step(p, 'Ctrl+Z', () => d.press('Control+z'), ['undo:Mark card done'])
    t.eq([await done(a1), await done(a2)], ['false', 'false'], 'both cards are as they were')

    // ---- … from inside the card dialog ----
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'the dialog of a card')
    await step(p, 'a change in the dialog: its "done" tick', () => d.T('dialog-done').click(), ['local:Mark card done'])
    await step(p, 'Ctrl+Z inside the dialog', () => d.press('Control+z'), ['undo:Mark card done'])
    t.eq([(await F(p, 'dlg')).done, await done(a2), await F(p, 'sheets')], ['false', 'false', ['card-dialog']], 'the dialog shows the card not done, and so does the tile behind it; the dialog stays open')
    await step(p, 'Ctrl+Shift+Z inside the dialog', () => d.press('Control+Shift+Z'), ['redo:Mark card done'])
    t.eq([(await F(p, 'dlg')).done, await done(a2)], ['true', 'true'], 'both show it done again')
    await step(p, 'Ctrl+Z, Ctrl+Y, Ctrl+Z inside the dialog', () => d.press('Control+z', 'Control+y', 'Control+z'), ['undo:Mark card done', 'redo:Mark card done', 'undo:Mark card done'])
    await d.T('dialog-title').click()
    await see(p, 'focus', [], ['dialog-title-input', a2], 'the title of the card, being typed in')
    await p.keyboard.type(' more')
    await step(p, 'Ctrl+Z and Ctrl+Y in a text field of the dialog', () => d.press('Control+z', 'Control+y'), [])
    t.eq(await F(p, 'sheets'), ['card-dialog'], 'they are the field\u2019s own: no step of the board is undone or redone')
    await d.press('Escape')
    t.eq([(await F(p, 'dlg')).title, (await rec(p, a2)).title, await F(p, 'sheets')], ['Alpha two', 'Alpha two', ['card-dialog']], 'Escape leaves the field and keeps the title the card had')
    // The top bar lies under the dialog: a press where its Undo button is drawn does not reach the button.
    await step(p, 'a change in the dialog', () => d.T('dialog-done').click(), ['local:Mark card done'])
    const at = await d.center(d.T('undo'))
    await step(p, 'a press where the Undo button is drawn, with the dialog open', () => p.mouse.click(at.x, at.y), [])
    await until(p, () => window.__f.sheets().length === 0)
    t.eq([await F(p, 'sheets'), await done(a2)], [[], 'true'], 'it lands beside the dialog and closes it, as a press there does; nothing is undone')
    await step(p, 'the same press with the dialog closed', () => p.mouse.click(at.x, at.y), ['undo:Mark card done'])

    // ---- … with a popover open ----
    await d.walkTo(a2)
    await step(p, 'a change', () => d.press('Space'), ['local:Mark card done'])
    await d.press('e')
    await see(p, 'text', ['card-menu-done'], 'Mark as not done', 'the card menu, open on a card that is done')
    await step(p, 'Ctrl+Z with the card menu open', () => d.press('Control+z'), ['undo:Mark card done'])
    await see(p, 'text', ['card-menu-done'], 'Mark as done', 'the menu stays open and follows: its row reads "Mark as done" again')
    await step(p, 'Ctrl+Y with the card menu open', () => d.press('Control+y'), ['redo:Mark card done'])
    await see(p, 'text', ['card-menu-done'], 'Mark as not done', 'and "Mark as not done" after the redo')
    await step(p, 'the Undo button with the card menu open', () => d.T('undo').click(), ['undo:Mark card done'])
    t.eq([await F(p, 'pop'), await done(a2)], [null, 'false'], 'the press closes the menu and undoes the step')
    await d.walkTo(a2)
    await d.press('d')
    await until(p, () => window.__f.pop() === 'due-picker')
    const tomorrow = await d.T('due-tomorrow').getAttribute('data-value')
    await step(p, 'a due date set in the picker', () => d.T('due-tomorrow').click(), ['local:Set due date'])
    await d.press('d')
    await until(p, () => window.__f.pop() === 'due-picker')
    await step(p, 'Ctrl+Z with the due picker open', () => d.press('Control+z'), ['undo:Set due date'])
    t.eq([(await rec(p, a2)).due, await F(p, 'pop'), await F(p, 'value', 'due-date')], [null, 'due-picker', ''], 'the date is gone from the card; the picker stays open and shows no date')
    await step(p, 'Ctrl+Shift+Z with the due picker open', () => d.press('Control+Shift+Z'), ['redo:Set due date'])
    t.eq([(await rec(p, a2)).due, await F(p, 'value', 'due-date')], [tomorrow, tomorrow], 'the date is back on the card and in the picker')
    await step(p, 'Ctrl+Z', () => d.press('Control+z'), ['undo:Set due date'])
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(a2), 'Escape closes the picker: the keyboard is on the card')
    await d.press('l')
    await until(p, () => window.__f.pop() === 'label-picker')
    await step(p, 'a label ticked in the picker', () => d.labelRow(bug).click(), ['local:Add label'])
    await step(p, 'Ctrl+Z with the label picker open, the focus on the row just pressed', () => d.press('Control+z'), ['undo:Add label'])
    t.eq([await F(p, 'ticked', bug), (await F(p, 'card', a2)).labels, await F(p, 'pop')], ['false', [], 'label-picker'], 'the label is off the card and unticked in the picker, which stays open')
    await d.T('label-search').click()
    await p.keyboard.type('bu')
    await step(p, 'Ctrl+Z in the search field of the picker', () => d.press('Control+z'), [])
    t.eq(await F(p, 'pop'), 'label-picker', 'it is the field\u2019s own: no step of the board is undone')
    await d.press('Escape')
    await d.press('n')
    await see(p, 'focus', [], ['composer-input', A], 'the composer of a list')
    await p.keyboard.type('Typed')
    await step(p, 'Ctrl+Z in the composer', () => d.press('Control+z'), [])
    await p.keyboard.press('Control+a')
    await p.keyboard.press('Delete')
    await d.press('Escape')
    t.eq(await buttons(), [false, true], 'after all of it there is nothing left to undo')

    // ---- every toast that offers Undo ----
    // A step that stays at the bottom of the history: an "Undo" that undid more than its own step would take it.
    await d.walkTo(c3)
    await step(p, 'a step to stay', () => d.press('Space'), ['local:Mark card done'])
    const REFUSAL = 'The board has changed since then. Undo goes back one step at a time.'
    const firstCard = async () => {
      await d.letGo()
      await d.press('ArrowDown')
      await until(p, () => (window.__f.focus() || [])[0] === 'card-tile')
      await d.press('Space')
    }
    const pressUndoIn = (text) => undoIn(text).click({ timeout: 3000 }).then(() => true, () => false)
    const redoWith = [() => d.press('Control+y'), () => d.press('Control+Shift+Z'), () => d.T('redo').click()]
    const undoWith = [() => d.press('Control+z'), () => d.T('undo').click()]
    let turn = 0
    /**
     * One toast that offers Undo, gone through three times. `act` does the thing from wherever the page stands,
     * `label` names its transaction, `text` is what its toast begins with.
     *   1. Undo in the toast, pressed at once, undoes exactly that step.
     *   2. After another action the toast is 'gone' (it went at that very change), or it stays and 'refuses', or
     *      it stays and 'restores' (the board switcher: it brings its board back by a step of its own). In no case
     *      is the other action undone.
     *   3. After Ctrl+Z, and after the redo that follows: `later` says which of the same.
     * `where` is 'canvas' or 'dialog': where the other action is made and the keys are pressed.
     */
    async function site(name, { act, label, text, where = 'canvas', mode = 'gone', later = mode, another = null, restored = null, tidy = null }) {
      const inDialog = where === 'dialog'
      const idle = inDialog ? () => d.T('dialog-where').click() : d.letGo
      const more = another || (inDialog ? () => d.T('dialog-done').click() : firstCard)
      const undo = inDialog ? undoWith[0] : undoWith[turn % 2]
      const redo = inDialog ? redoWith[turn % 2] : redoWith[turn % 3]
      turn++
      const before = await F(p, 'snap')
      // 1
      await step(p, name, act, ['local:' + label], QUICK)
      const after = await F(p, 'snap')
      t.eq([await offers(text), after !== before], [true, true], name + ': a toast says so and offers Undo')
      await step(p, name + ': Undo in the toast', () => undoIn(text).click(), ['undo:' + label], QUICK)
      t.eq([(await F(p, 'snap')) === before, await offers(text)], [true, false], name + ': exactly that step is undone, and the toast is gone')
      if (tidy) await tidy()
      // 2
      await step(p, name + ', again', act, ['local:' + label], QUICK)
      await step(p, name + ': then another action', more, ['local:Mark card done'], QUICK)
      const then = await F(p, 'snap')
      let back = 2
      if (mode === 'gone') {
        t.eq([await stillUp(text), await offers(text)], [[], false], name + ': the toast went with that change')
      } else {
        const up = await offers(text)
        await step(p, name + ': Undo in the toast after that', () => (up ? pressUndoIn(text) : null), up && mode === 'restores' ? ['local:Restore board'] : [])
        if (mode === 'refuses') t.eq([(await F(p, 'snap')) === then, !up || (await said(p, REFUSAL))], [true, true], name + ': the toast refuses and says why; nothing is undone')
        else t.eq(await restored(up), true, name + ': the toast brings its board back by a step of its own; the other action is not undone')
        if (up && mode === 'restores') back = 3
      }
      await idle()
      await step(p, name + ': Ctrl+Z for each step', () => d.press(...Array(back).fill('Control+z')), (back === 3 ? ['undo:Restore board'] : []).concat(['undo:Mark card done', 'undo:' + label]), QUICK)
      t.eq((await F(p, 'snap')) === before, true, name + ': step by step, undo leads back to where it began')
      if (tidy) await tidy()
      // 3
      await step(p, name + ', a third time', act, ['local:' + label], QUICK)
      const again = await F(p, 'snap') // as after the first time, but for the numbers of cards made by it: a number is not given twice
      await idle()
      for (const [what, gesture, origin, want] of [['undo', undo, 'undo:', before], ['the redo that follows', redo, 'redo:', again]]) {
        await step(p, name + ': then ' + what, gesture, [origin + label], QUICK)
        if (later === 'gone') {
          t.eq([await stillUp(text), await offers(text), (await F(p, 'snap')) === want], [[], false, true], name + ': after ' + what + ' the toast is gone')
        } else {
          const up = await offers(text)
          await step(p, name + ': Undo in the toast after ' + what, () => (up ? pressUndoIn(text) : null), [])
          t.eq([(await F(p, 'snap')) === want, !up || (await said(p, REFUSAL))], [true, true], name + ': after ' + what + ' the toast refuses; nothing more is undone')
        }
        if (tidy && what === 'undo') await tidy()
      }
      if (!inDialog || (await F(p, 'sheets')).length) await idle()
      await step(p, name + ': and Ctrl+Z', () => d.press('Control+z'), ['undo:' + label], QUICK)
      t.eq((await F(p, 'snap')) === before, true, name + ': the workspace is as it was before')
      if (tidy) await tidy()
    }
    const listMenu = async (id, ...rows) => {
      await d.list(id).locator(q('list-menu')).click()
      for (const row of rows) await p.locator(row).click()
    }
    const paste = async (text) => {
      await inPage(p, (x) => navigator.clipboard.writeText(x), text)
      await p.keyboard.press('Control+v')
    }

    // archive.js
    await site('C archives a card', {
      label: 'Archive card',
      text: 'Card archived',
      act: async () => {
        await d.walkTo(a2)
        await d.press('c')
      },
    })
    await site('"Archive this list" in the list menu', { label: 'Archive list', text: 'List archived', act: () => listMenu(D, q('list-menu-archive-list')) })
    await site('"Archive all cards in this list"', { label: 'Archive 2 cards', text: '2 cards archived', act: () => listMenu(M, q('list-menu-archive-cards')) })
    // menus.js
    await site('the move picker', {
      label: 'Move card',
      text: 'Card moved to “Doing”',
      act: async () => {
        await d.cardMenu(a2)
        await d.T('card-menu-move').click()
        await until(p, () => window.__f.pop() === 'move-pop')
        await d.press('ArrowDown')
        await d.T('move-go').click()
      },
    })
    await site('"Move all cards to\u2026" in the list menu', { label: 'Move 2 cards', text: 'Moved 2 cards to “Later”', act: () => listMenu(M, q('list-menu-move-all'), q('list-menu-target') + '[data-id="' + C + '"]') })
    await site('"Sort by\u2026" in the list menu', { label: 'Sort list', text: 'Sorted “Later” by', act: () => listMenu(C, q('list-menu-sort'), q('list-menu-sort-title')) })
    await site('"Copy list" in the list menu', { label: 'Copy list', text: 'Copied “Doing”', act: () => listMenu(M, q('list-menu-copy')) })
    await site('"Duplicate" in the card menu', {
      label: 'Duplicate card',
      text: 'Card duplicated',
      act: async () => {
        await d.cardMenu(a2)
        await d.T('card-menu-duplicate').click()
      },
    })
    // lists.js
    await site('three lines pasted into the composer', {
      label: 'Add 3 cards',
      text: '3 cards added',
      act: async () => {
        if (await F(p, 'count', 'composer-input')) await d.T('composer-input').click()
        else await d.list(M).locator(q('composer-open')).click()
        await paste('One\nTwo\nThree')
      },
    })
    // labels.js
    // A press on a toast is no press outside a popover (tests/browser/m8-shell.test.mjs): after "Undo" in the toast
    // of the first round "Labels" is still open, the label back in its rows. Escape closes it for the next round,
    // which opens it from the "⋯" menu again.
    let labelsOpen = true
    await site('a label deleted in "Labels"', {
      label: 'Delete label',
      text: 'Deleted the label \u201cbug\u201d, which was on 1 card',
      act: async () => {
        await d.T('app-menu').click()
        await d.T('menu-labels').click()
        await p.locator(q('label-row') + '[data-id="' + bug + '"] ' + q('label-open')).click()
        await d.T('label-delete').click()
      },
      tidy: async () => {
        if (!labelsOpen) return
        labelsOpen = false
        t.eq(await until(p, (id) => !!document.querySelector('[data-test="label-row"][data-id="' + id + '"]'), bug), true, 'a label deleted in "Labels": after "Undo" in the toast "Labels" is still open, with the label back in its rows')
        await d.press('Escape')
        t.eq(await until(p, () => !document.querySelector('[data-test="label-row"]')), true, 'a label deleted in "Labels": Escape closes "Labels"')
      },
    })
    // dialog.js
    const inDialog = async () => {
      await frames(p) // a dialog whose card has just gone closes with the next repaint
      if ((await F(p, 'sheets')).length) return
      await d.walkTo(a4)
      await d.press('Enter')
      await until(p, () => window.__f.sheets().length === 1)
    }
    await site('a checklist item deleted in the dialog', {
      where: 'dialog',
      label: 'Delete checklist item',
      text: 'Checklist item deleted',
      act: async () => {
        await inDialog()
        await d.T('dialog-check-delete').first().click()
      },
    })
    await see(p, 'checks', [], [['Measure', false], ['Cut', false], ['Glue', false]], 'the checklist in the dialog is whole again')
    await site('two lines pasted into the checklist', {
      where: 'dialog',
      label: 'Add 2 checklist items',
      text: '2 items added',
      act: async () => {
        await inDialog()
        if (await F(p, 'count', 'dialog-check-new')) await d.T('dialog-check-new').click()
        else await d.T('dialog-check-add').click()
        await paste('Sand\nPaint')
      },
    })
    await site('"Delete checklist" in the dialog', {
      where: 'dialog',
      label: 'Delete checklist',
      text: 'Checklist deleted',
      act: async () => {
        await inDialog()
        await d.T('dialog-check-clear').click()
      },
    })
    await see(p, 'checks', [], [['Measure', false], ['Cut', false], ['Glue', false]], 'the checklist in the dialog is whole again')
    await site('"Duplicate" in the dialog', {
      where: 'dialog',
      label: 'Duplicate card',
      text: 'Card duplicated',
      act: async () => {
        await inDialog()
        await d.T('dialog-act-duplicate').click()
      },
    })
    // Undo closes the dialog of the copy when the outside of the store has been told: wait for that, then read.
    await until(p, () => window.__f.sheets().length === 0)
    t.eq([await F(p, 'sheets'), await F(p, 'cards', A)], [[], [a1, a2, fx.ids.a[2], a4]], 'the dialog of the copy went with the copy; the list holds its four cards')
    // boards.js
    const onFlows = async () => {
      if ((await F(p, 'board')) === 'Flows') return
      await d.T('board-picker').click()
      await p.locator(q('board-option') + '[data-id="' + board + '"]').click()
      await until(p, () => window.__f.board() === 'Flows')
    }
    const boardRow = async (id, row) => {
      await d.T('board-picker').click()
      await p.locator('[data-id="' + id + '"] ' + q('board-option-menu')).click()
      await d.T(row).click()
    }
    // A press on a toast is no press outside a popover (tests/browser/m8-shell.test.mjs): after "Undo" in the toast
    // of the first round the switcher is still open, the board back in its rows. Escape closes it for the next
    // round, which opens it with its button again.
    const stillOpen = (name, id) => {
      let first = true
      return async () => {
        if (first) {
          first = false
          t.eq([await F(p, 'count', 'board-menu'), await until(p, (id) => !!document.querySelector('[data-test="board-option"][data-id="' + id + '"]'), id)], [1, true], name + ': after "Undo" in the toast the switcher is still open, with the board back in its rows')
          await d.press('Escape')
          t.eq(await until(p, () => !document.querySelector('[data-test="board-menu"]')), true, name + ': Escape closes the switcher')
        }
        await onFlows()
      }
    }
    await site('a board deleted in the switcher', {
      label: 'Delete board',
      text: 'Deleted \u201cOther\u201d with its 2 lists and 1 card. Undo brings it all back.',
      act: () => boardRow(other, 'board-delete'),
      tidy: stillOpen('a board deleted in the switcher', other),
    })
    await site('the board on screen archived in the switcher', {
      label: 'Archive board',
      text: 'Archived \u201cFlows\u201d, with everything on it. Undo opens it again.',
      act: () => boardRow(board, 'board-archive'),
      tidy: stillOpen('the board on screen archived in the switcher', board),
    })
    // fileimport.js
    await site('a board imported from another file', {
      label: 'Import board',
      text: 'Board imported: 1 list, 1 card',
      act: async () => {
        await d.T('file-chip').click()
        await d.T('fm-import').click()
        const [chooser] = await Promise.all([p.waitForEvent('filechooser'), d.T('imp-file').click()])
        await chooser.setFiles({ name: 'notes.html', mimeType: 'text/html', buffer: Buffer.from(ERRANDS, 'utf8') })
        await d.T('imp-go').click()
        await until(p, () => window.__f.sheets().length === 0)
      },
      tidy: onFlows,
    })
    // filesheets.js
    await site('a snapshot restored', {
      label: 'Restore snapshot',
      text: 'The copy from',
      another: async () => {
        await d.walkTo(m1)
        await d.press('Space')
      },
      act: async () => {
        await d.T('file-chip').click()
        await d.T('fm-snapshots').click()
        await d.T('snap-pick').first().click()
        await d.T('snap-go').click()
        await until(p, () => window.__f.sheets().length === 0)
      },
    })
    // archive.js once more: the toasts of the archive drawer, one after the other
    const whole = await F(p, 'snap')
    await d.walkTo(a2)
    await step(p, 'a card archived', () => d.press('c'), ['local:Archive card'])
    await step(p, 'and a list', () => listMenu(D, q('list-menu-archive-list')), ['local:Archive list'])
    await d.T('app-menu').click()
    await d.T('menu-archive').click()
    await see(p, 'sheets', [], ['archive-drawer'], '"Archive" in the menu opens the archive drawer')
    const base = await F(p, 'snap')
    const arc = (kind, id, what) => p.locator(q('archive-' + kind) + '[data-id="' + id + '"] ' + q('archive-' + what))
    const exact = async (name, act, label, text, back) => {
      await step(p, name, act, ['local:' + label], QUICK)
      t.eq(await offers(text), true, name + ': a toast says so and offers Undo')
      await step(p, name + ': Undo in the toast', () => undoIn(text).click(), ['undo:' + label], QUICK)
      t.eq([(await F(p, 'snap')) === back, await offers(text)], [true, false], name + ': exactly that step is undone, and the toast is gone')
    }
    await exact('a card deleted in the drawer', () => arc('card', a2, 'delete').click(), 'Delete card', 'Card deleted. This can be undone.', base)
    await exact('a card restored in the drawer', () => arc('card', a2, 'restore').click(), 'Restore card', 'Card restored to \u201cTodo\u201d', base)
    await step(p, 'the card restored again', () => arc('card', a2, 'restore').click(), ['local:Restore card'])
    const kept = await F(p, 'snap')
    await d.T('archive-tab-lists').click()
    await step(p, 'then a list restored', () => arc('list', D, 'restore').click(), ['local:Restore list'], QUICK)
    t.eq([await stillUp('Card restored'), await offers('List \u201cDone\u201d restored with its 1 card')], [[], true], 'the toast of the card went with that change; the toast of the list offers Undo')
    await step(p, 'Undo in the toast of the list', () => undoIn('List \u201cDone\u201d restored').click(), ['undo:Restore list'])
    t.eq((await F(p, 'snap')) === kept, true, 'only the list goes back into the archive: the card restored before it stays on the board')
    await exact('a list deleted in the drawer', () => arc('list', D, 'delete').click(), 'Delete list', 'List deleted with its 1 card. This can be undone.', kept)
    await exact('"Archive all completed cards" in the drawer', () => d.T('archive-completed').click(), 'Archive 1 completed card', '1 completed card archived', kept)
    // The clean-up age is a setting of the workspace, not a record of the board: Undo takes back the setting.
    const age = () => inPage(p, () => {
      const held = window.planfile.store.value(window.planfile.store.get('ws'), 'settings')
      return held && typeof held === 'object' && 'archiveDays' in held ? held.archiveDays : null
    })
    for (let i = 0; i < 12 && ((await F(p, 'focus')) || [])[0] !== 'archive-cleanup'; i++) await d.press('Tab')
    t.eq([((await F(p, 'focus')) || [])[0], await F(p, 'value', 'archive-cleanup'), await age()], ['archive-cleanup', '0', null], 'Tab reaches the clean-up age of the archive, which is "Never"')
    await d.press('ArrowDown')
    await see(p, 'value', ['archive-cleanup'], '30', 'Down chooses 30 days; nothing is written before "Apply"')
    await step(p, 'the clean-up age applied', () => d.T('archive-cleanup-apply').click(), ['local:Change archive clean-up'], QUICK)
    t.eq([await age(), await offers('Archived cards are now deleted after')], [30, true], 'the workspace holds the age; a toast says so and offers Undo')
    await step(p, 'Undo in that toast', () => undoIn('Archived cards are now deleted after').click(), ['undo:Change archive clean-up'])
    t.eq([await age(), await F(p, 'value', 'archive-cleanup'), (await F(p, 'snap')) === kept], [null, '0', true], 'the setting is as it was, the drawer shows "Never" again, and nothing else was touched')
    await d.T('archive-close').click()
    await see(p, 'sheets', [], [], 'the drawer closes')
    await d.letGo()
    await step(p, 'Ctrl+Z for each of the three steps left', () => d.press('Control+z', 'Control+z', 'Control+z'), ['undo:Restore card', 'undo:Archive list', 'undo:Archive card'])
    t.eq((await F(p, 'snap')) === whole, true, 'the workspace is as it was before the drawer was opened')
    t.eq([await done(c3), await buttons()], ['true', [true, true]], 'through all of it the step at the bottom of the history was never taken: no toast undid more than its own step')

    // ---- a card that undo and redo take away and bring back while its dialog or its menu is open ----
    await d.walkTo(m1)
    await d.press('n')
    await until(p, () => (window.__f.focus() || [])[0] === 'composer-input')
    await p.keyboard.type('Passing through')
    await step(p, 'a card made in the composer', () => d.press('Enter'), ['local:Add card'])
    const pass = (await F(p, 'cards', M))[2]
    await d.press('Escape', 'ArrowUp', 'Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'its dialog, opened with the keyboard')
    t.eq((await F(p, 'dlg')).id, pass, 'is the dialog of the new card')
    await step(p, 'Ctrl+Z with the dialog open undoes the card itself', () => d.press('Control+z'), ['undo:Add card'])
    await see(p, 'sheets', [], [], 'the dialog closes with its card')
    t.eq([await F(p, 'tiles', M), (await heard(p)).filter((line) => /deleted/.test(line))], [[m1, m2], []], 'the tile is gone; nothing claims that somebody deleted the card')
    await see(p, 'focus', [], tileOf(m2), 'the keyboard is on the card above the place it left')
    await step(p, 'Ctrl+Y brings the card back', () => d.press('Control+y'), ['redo:Add card'])
    await see(p, 'tiles', [M], [m1, m2, pass], 'its tile is back')
    t.eq([await F(p, 'sheets'), await F(p, 'focus')], [[], tileOf(m2)], 'no dialog opens by itself; the keyboard stays where it was')
    await d.press('ArrowDown', 'e')
    await see(p, 'pop', [], 'card-menu-pop', 'the menu of the card that came back')
    await step(p, 'Ctrl+Z with its menu open', () => d.press('Control+z'), ['undo:Add card'])
    await see(p, 'pop', [], null, 'the menu closes with its card')
    await see(p, 'focus', [], tileOf(m2), 'the keyboard is on the card above the place it left')
    await step(p, 'the Redo button brings it back once more', () => d.T('redo').click(), ['redo:Add card'])
    await see(p, 'tiles', [M], [m1, m2, pass], 'its tile is back')
    // archived from its dialog, brought back by the toast and by Ctrl+Z
    await d.walkTo(pass)
    await d.press('Enter')
    await until(p, () => window.__f.sheets().length === 1)
    await step(p, '"Archive" in its dialog', () => d.T('dialog-act-archive').click(), ['local:Archive card'])
    await see(p, 'focus', [], tileOf(m2), 'the dialog closes; the keyboard is on the card next to the place it left')
    await step(p, 'Undo in the toast, pressed with the pointer', () => undoIn('Card archived').click(), ['undo:Archive card'])
    await see(p, 'tiles', [M], [m1, m2, pass], 'the card is back on the canvas')
    t.eq([await F(p, 'sheets'), await F(p, 'focus')], [[], null], 'its dialog does not open again; after a press of the pointer the keyboard is on no card')
    await step(p, 'Ctrl+Shift+Z archives it again, Ctrl+Z brings it back', () => d.press('Control+Shift+Z', 'Control+z'), ['redo:Archive card', 'undo:Archive card'])
    await see(p, 'tiles', [M], [m1, m2, pass], 'the card is on the canvas')
    t.eq([await F(p, 'health'), await inPage(p, () => window.planfile.store.list('card').length)], [{ bad: [], orphans: [], problems: 0 }, 12], 'after all the undoing and redoing the store validates: nothing orphaned, every place and every number its own, and no card too many')
  })

  // =================================================================================================================
  // 6. A day in the life: one long run from an empty file, never reloaded.
  // =================================================================================================================
  await scenario('a day', async () => {
    b.server.put('/m8-flows-day.html', html)
    // As most people have it: animations on (the pages above ask for reduced motion).
    const p = await open(await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }), '/m8-flows-day.html')
    const d = drive(p)
    const id = (type, text) => inPage(p, ([kind, want]) => (window.planfile.store.list(kind).find((x) => (x.title || x.name) === want) || {}).id || null, [type, text])
    const titles = (listId) => inPage(p, (x) => window.planfile.store.children(x, 'card').filter((c) => c.archived !== true).map((c) => c.title), listId)
    const addCards = async (listId, ...names) => {
      await d.list(listId).locator(q('composer-open')).click()
      for (const name of names) {
        await p.keyboard.type(name)
        await d.press('Enter')
      }
      await d.press('Escape')
    }

    // ---- a board, lists, cards ----
    await see(p, 'count', ['empty-state'], 1, 'a day: an empty file opens on "create your first board"')
    await d.T('first-board-name').click()
    await p.keyboard.type('Garden')
    await step(p, 'a name and "Create board"', () => d.T('first-board-create').click(), ['local:Create board'])
    await see(p, 'board', [], 'Garden', 'the board is on screen')
    const garden = await id('board', 'Garden')
    const [todo, doing, finished] = [await id('list', 'To do'), await id('list', 'Doing'), await id('list', 'Done')]
    t.eq((await drawn(p, 'with its three starter lists')).map((x) => x[0]), [todo, doing, finished], 'To do, Doing and Done')
    await d.T('new-list-open').click()
    await p.keyboard.type('Later')
    await step(p, 'a fourth list', () => d.press('Enter'), ['local:Add list'])
    await d.press('Escape')
    const later = await id('list', 'Later')
    await step(p, 'four cards typed into the first list', () => addCards(todo, 'Buy seeds', 'Dig beds', 'Plant tomatoes', 'Water daily'), ['local:Add card', 'local:Add card', 'local:Add card', 'local:Add card'])
    await step(p, 'one into the last', () => addCards(later, 'Build a shed'), ['local:Add card'])
    const [seeds, beds, tomatoes, water, shed] = [await id('card', 'Buy seeds'), await id('card', 'Dig beds'), await id('card', 'Plant tomatoes'), await id('card', 'Water daily'), await id('card', 'Build a shed')]
    t.eq((await drawn(p, 'the cards are on the canvas')).map((x) => x[1]), [[seeds, beds, tomatoes, water], [], [], [shed]], 'in the order they were typed')

    // ---- labels and due dates ----
    await d.walkTo(seeds)
    await d.press('l')
    await see(p, 'pop', [], 'label-picker', 'L: the label picker of a workspace without labels')
    await d.T('label-create').click()
    await p.keyboard.type('shop')
    await step(p, 'a label made there', () => d.T('label-save').click(), ['local:Create label'])
    const shop = await id('label', 'shop')
    await see(p, 'ticked', [shop], 'true', 'the new label is ticked for the card it was made on')
    await see(p, 'card', [seeds], { title: 'Buy seeds', done: 'false', labels: ['shop'], due: null, kept: null }, 'and its tile shows the chip')
    await d.press('Escape')
    await see(p, 'focus', [], tileOf(seeds), 'Escape: back on the card')
    await d.press('End', 'l')
    await until(p, () => window.__f.pop() === 'label-picker')
    await step(p, 'the same label on another card', () => d.labelRow(shop).click(), ['local:Add label'])
    await d.press('Escape')
    await d.press('d')
    await until(p, () => window.__f.pop() === 'due-picker')
    const nextWeek = await d.T('due-next-week').getAttribute('data-value')
    await step(p, 'a due date for it, next week', () => d.T('due-next-week').click(), ['local:Set due date'])
    await see(p, 'card', [water], { title: 'Water daily', done: 'false', labels: ['shop'], due: 'later', kept: null }, 'its tile shows the label and the date')
    await d.walkTo(seeds)
    await d.press('d')
    await until(p, () => window.__f.pop() === 'due-picker')
    await step(p, 'and one for today', () => d.T('due-today').click(), ['local:Set due date'])
    t.eq([(await rec(p, water)).due, (await F(p, 'card', seeds)).due], [nextWeek, 'soon'], 'both cards hold their dates')

    // ---- moving: the pointer and the keys ----
    await step(p, 'a card dragged into the empty second list', async () => d.drag(beds, await d.center(d.list(doing))), ['local:Move card'])
    await step(p, 'a card dragged to the top of its list', async () => d.drag(tomatoes, await d.slot(seeds)), ['local:Move card'])
    await d.walkTo(water)
    await step(p, 'a card carried two lists to the right with the keys', () => d.press('Shift+ArrowRight', 'Shift+ArrowRight'), ['local:Move card', 'local:Move card'])
    t.eq((await drawn(p, 'the canvas shows every move')).map((x) => x[1]), [[tomatoes, seeds], [beds], [water], [shed]], 'each card is where it was put')
    t.eq([(await rec(p, water)).done, await F(p, 'focus')], [true, tileOf(water)], 'the list "Done" completed the card that was carried into it; the keyboard went with the card')

    // ---- a filter ----
    await d.press('/')
    await p.keyboard.type('seed')
    await see(p, 'counts', [], ['1 of 2', '0 of 1', '0 of 1', '0 of 1'], 'a filter typed: one card is shown')
    await d.press('Enter', 'ArrowDown')
    await see(p, 'focus', [], tileOf(seeds), 'Down from nothing lands on the card the filter shows')
    await d.press('Enter')
    await see(p, 'sheets', [], ['card-dialog'], 'Enter opens it')

    // ---- the dialog: title, description, checklist ----
    await d.T('dialog-title').click()
    await p.keyboard.press('Control+a')
    await p.keyboard.type('Buy tomato seeds')
    await step(p, 'a new title', () => d.press('Enter'), ['local:Rename card'])
    await d.T('dialog-desc-add').click()
    await p.keyboard.type('From the **market**, not the shop.')
    await step(p, 'a description', () => d.T('dialog-desc-save').click(), ['local:Edit description'])
    await d.T('dialog-check-add').click()
    await step(p, 'two checklist items', async () => {
      await p.keyboard.type('Cherry')
      await d.press('Enter')
      await p.keyboard.type('Plum')
      await d.press('Enter')
    }, ['local:Add checklist item', 'local:Add checklist item'])
    await step(p, 'one of them ticked', () => d.T('dialog-check-tick').first().click(), ['local:Tick checklist item'])
    const dlg = await F(p, 'dlg')
    t.eq([dlg.title, dlg.labels, dlg.due, dlg.checks, await F(p, 'text', 'dialog-desc')], ['Buy tomato seeds', ['shop'], 'soon', [['Cherry', true], ['Plum', false]], 'From the market, not the shop.'], 'the dialog shows all of it, the description drawn as text')
    await see(p, 'card', [seeds], { title: 'Buy tomato seeds', done: 'false', labels: ['shop'], due: 'soon', kept: null }, 'the tile behind it follows (it still matches the filter)')
    await d.press('Escape')
    if ((await F(p, 'sheets')).length) await d.press('Escape')
    await see(p, 'sheets', [], [], 'Escape closes what is open in the dialog, then the dialog')
    await see(p, 'focus', [], tileOf(seeds), 'the keyboard is back on the card')
    await d.press('/', 'Escape', 'Escape')
    await see(p, 'counts', [], ['2', '1', '1', '1'], 'the filter cleared: every card is shown')

    // ---- archive and restore ----
    await d.walkTo(beds)
    await step(p, 'a card archived with C', () => d.press('c'), ['local:Archive card'])
    await d.T('app-menu').click()
    await d.T('menu-archive').click()
    await see(p, 'sheets', [], ['archive-drawer'], 'the archive drawer')
    await step(p, 'and restored from the archive', () => p.locator(q('archive-card') + '[data-id="' + beds + '"] ' + q('archive-restore')).click(), ['local:Restore card'])
    await d.T('archive-close').click()
    await see(p, 'sheets', [], [], 'the drawer closes')
    t.eq((await drawn(p, 'the card is back on the canvas')).map((x) => x[1]), [[tomatoes, seeds], [beds], [water], [shed]], 'in its list')

    // ---- a second board, and a card sent over ----
    await d.letGo()
    await d.press('b')
    await see(p, 'pop', [], 'board-menu', 'B: the board switcher')
    await d.T('board-create-open').click()
    await p.keyboard.type('House')
    await step(p, 'a second board', () => d.T('board-create-submit').click(), ['local:Create board'])
    await see(p, 'board', [], 'House', 'which is on screen now')
    const house = await id('board', 'House')
    const there = await inPage(p, (x) => window.planfile.store.children(x, 'list')[0].id, house)
    await step(p, 'a card on it', () => addCards(there, 'Paint the hall'), ['local:Add card'])
    await d.T('board-picker').click()
    await p.locator(q('board-option') + '[data-id="' + garden + '"]').click()
    await see(p, 'board', [], 'Garden', 'back on the first board through the switcher')
    await drawn(p, 'its canvas is as it was left')
    await d.cardMenu(shed)
    await d.T('card-menu-move').click()
    await until(p, () => window.__f.pop() === 'move-pop')
    await d.press('Shift+Tab', 'ArrowDown')
    t.eq(await F(p, 'select', 'move-to-board'), [house, ['Garden', 'House']], 'the other board chosen in the move picker')
    await step(p, 'a card moved to the other board', () => d.T('move-go').click(), ['local:Move card'])
    t.eq([await titles(there), (await drawn(p, 'the card left this canvas'))[3][1]], [['Paint the hall', 'Build a shed'], []], 'it is at the end of the first list there')

    // ---- twenty steps back, twenty steps forward ----
    const events = await inPage(p, () => window.__log.slice())
    const N = events.length
    t.eq([events.filter((x) => !x.startsWith('local:')), N >= 24], [[], true], 'every change so far was made here: ' + N + ' steps')
    const full = await F(p, 'snap')
    await d.letGo()
    const undone = events.slice(-20).reverse().map((x) => x.slice(6))
    for (let i = 0; i < 20; i++) await step(p, 'undo ' + (i + 1) + ' of 20: ' + undone[i], () => (i % 5 === 4 ? d.T('undo').click() : d.press('Control+z')), ['undo:' + undone[i]], QUICK)
    await frames(p)
    t.eq([(await F(p, 'snap')) === (await inPage(p, (n) => window.__snaps[n - 21], N)), await F(p, 'board'), (await F(p, 'health'))], [true, 'Garden', { bad: [], orphans: [], problems: 0 }], 'twenty steps back the workspace is what it was twenty steps ago, a board is on screen, and the store validates')
    await drawn(p, 'the canvas shows that workspace')
    for (let i = 0; i < 20; i++) await step(p, 'redo ' + (i + 1) + ' of 20: ' + undone[19 - i], () => (i % 5 === 4 ? d.T('redo').click() : i % 2 ? d.press('Control+y') : d.press('Control+Shift+Z')), ['redo:' + undone[19 - i]], QUICK)
    await frames(p)
    // After every one of the forty steps the workspace was exactly what it had been after the step it went back to.
    const wrong = await inPage(p, (n) => {
      const out = []
      for (let i = 0; i < 20; i++) if (window.__snaps[n + i] !== window.__snaps[n - 2 - i]) out.push('undo ' + (i + 1))
      for (let i = 0; i < 20; i++) if (window.__snaps[n + 20 + i] !== window.__snaps[n - 20 + i]) out.push('redo ' + (i + 1))
      return out
    }, N)
    t.eq([wrong, (await F(p, 'snap')) === full], [[], true], 'each undo and each redo led to exactly the workspace of that step; at the end everything is back')
    t.eq(await F(p, 'off', 'redo'), true, 'nothing is left to redo')

    // ---- and the day goes on ----
    await d.T('board-picker').click()
    await p.locator(q('board-option') + '[data-id="' + garden + '"]').click()
    await see(p, 'board', [], 'Garden', 'the first board, picked in the switcher')
    await d.walkTo(tomatoes)
    await step(p, 'Space: a card done', () => d.press('Space'), ['local:Mark card done'])
    await d.press('e')
    await until(p, () => window.__f.pop() === 'card-menu-pop')
    await step(p, 'and duplicated from its menu', () => d.T('card-menu-duplicate').click(), ['local:Duplicate card'])
    const end = await drawn(p, 'at the end of the day the canvas shows what the store holds')
    t.eq(end.map((x) => x[1].length), [3, 1, 1, 0], 'every card in its list')

    // ---- what is left behind ----
    t.eq(await F(p, 'health'), { bad: [], orphans: [], problems: 0 }, 'the store validates: nothing orphaned, nothing quarantined, every list in a board, every card in a list, every place and every card number its own')
    const file = await inPage(p, async (name) => {
      await window.__t.saved()
      const s = window.planfile.store
      const data = window.__t.dataOf(await window.__t.read(name))
      const live = (list) => list.filter((r) => !r.deleted).map((r) => r.id + ':' + (r.title || r.name || r.text || '') + ':' + (r.pos || '')).sort()
      return { rev: data.rev === s.header.rev, same: JSON.stringify(live(data.records)) === JSON.stringify(live(s.data().records)), cards: s.list('card').length }
    }, 'm8-flows-day.html')
    t.eq(file, { rev: true, same: true, cards: 7 }, 'the file holds exactly this workspace: the same revision, the same records at the same places')
    t.eq(await inPage(p, () => window.__toasts.filter((x) => x[0] === 'error')), [], 'not one toast of the day reported a failure')
  })

  // =================================================================================================================
  // Every page: no console error, no console warning, no browser dialog, and no toast that reports a failure.
  // =================================================================================================================
  for (const [url, p] of pages) {
    const errors = await inPage(p, () => window.__toasts.filter((x) => x[0] === 'error'))
    t.eq([p.errors, p.warnings, p.dialogs, errors], [[], [], [], []], url + ': no console error, no console warning, no browser dialog, no error toast')
  }
} finally {
  await b.close()
}

console.log('# m8-flows took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
