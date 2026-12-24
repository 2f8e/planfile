// M8, the board interface (docs/BOARD.md): the import of boards made with the kanban plugin of offidia, in the built
// file, driven the way a person drives it: the file menu, the browser's own file chooser (opened by a real click or
// key, answered by the test, which is all a chooser gives a page), typing, pasting, ticking. The store and the file
// are read to check what the import did. The reading and planning of a board is src/app/board/import.js, which
// tests/unit/m8-import.test.mjs covers; here it is the sheet around it.
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { createClock } from '../../src/core/clock.js'
import { serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m8-import')
const html = distText()
const q = (name) => '[data-test="' + name + '"]'
const startedAt = Date.now()
const ONLY = process.env.M8_ONLY || ''
const HOSTILE = '<img src=x onerror="window.__pwned=1"> "quoted" \'single\' ' + 'Donaudampfschifffahrtsgesellschaftskapitaen'.repeat(4)
const HOSTILE_PAGE = '<img src=x onerror="window.__pwned=1"> "Chores" & more'

// Runs in the page before its scripts: what the tests read, by data-test and data-id alone, and a log of every
// change event from the moment the engine surface exists.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  const one = (name, scope) => (scope || document).querySelector(q(name))
  const text = (el) => (el ? el.textContent : null)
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
    text: (name) => text(one(name)),
    texts: (name) => all(name).map(text),
    count: (name) => all(name).length,
    visible(name) {
      const el = one(name)
      return !!el && el.getClientRects().length > 0
    },
    attr: (name, attr) => (one(name) ? one(name).getAttribute(attr) : null),
    focus() {
      const el = document.activeElement
      return el && el !== document.body ? el.getAttribute('data-test') : null
    },
    chip() {
      const el = one('file-chip')
      return [el.getAttribute('data-state'), el.getAttribute('data-save'), text(one('file-status', el))]
    },
    toasts: () => all('toast').map((el) => [el.getAttribute('data-kind'), text(one('toast-text', el))]),
    /** The boards the sheet lists: [ticked, the name in its field, its counts, where it came from, its warnings]. */
    boards: () => all('imp-board').map((el) => [one('imp-pick', el).checked, one('imp-name', el).value, text(one('imp-counts', el)), text(one('imp-where', el)), all('imp-warning', el).map(text)]),
    go() {
      const el = one('imp-go')
      return el ? [el.textContent, el.getAttribute('aria-disabled'), el.title] : null
    },
    overflows(name) {
      const el = one(name)
      return el ? el.scrollWidth > el.clientWidth + 1 : null
    },
    /** Whether what is in the surface is taller than the surface: it would run out of the surface's own background. */
    spills(name) {
      const el = one(name)
      return el ? el.scrollHeight > el.clientHeight + 1 : null
    },
    inside(name) {
      const el = one(name)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5
    },
    /** The workspace as far as an import shows in it. */
    world() {
      const s = window.planfile.store
      return { boards: s.list('board').map((b) => b.name), cards: s.list('card').length, labels: s.list('label').length }
    },
    /** A board by name, as the import made it. */
    board(name) {
      const s = window.planfile.store
      const board = s.list('board').find((b) => b.name === name)
      if (!board) return null
      const labelName = (id) => (s.get(id) ? s.get(id).name : id)
      return s.children(board.id, 'list').map((l) => ({
        name: l.name,
        wip: l.wip === undefined ? null : l.wip,
        cards: s.children(l.id, 'card').map((c) => [c.num, c.title, c.archived === true ? 'archived' : c.done === true ? 'done' : 'open', (c.labels || []).map(labelName), c.due || null, s.children(c.id, 'check').map((k) => k.text + (k.done ? ' [x]' : ''))]),
      }))
    },
  }
}

const B = (page, method, ...args) => page.evaluate(([m, a]) => window.__b[m](...a), [method, args])
const inPage = (page, fn, arg) => page.evaluate(fn, arg)
const until = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__b[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await B(page, method, ...args), want, name)
}

async function log(page) {
  const all = await inPage(page, () => window.__log.slice())
  const fresh = all.slice(page.logged || 0)
  page.logged = all.length
  return fresh
}

const pages = []
const b = await launch()

async function open(ctx, url, { init = '' } = {}) {
  const page = await openApp(ctx, url, { view: 'board', init: '(' + installReaders.toString() + ')();' + init })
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

function drive(page) {
  const T = (name) => page.locator(q(name))
  async function row(id) {
    if (await inPage(page, () => !document.querySelector('[data-test="file-menu"]'))) await T('file-chip').click()
    await T('fm-' + id).click()
  }
  /** A real pointer press in the middle of an element, also one that says it is disabled. */
  async function press(name) {
    const box = await T(name).boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  async function choose(name, file) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), T(name).click()])
    await chooser.setFiles(file)
  }
  /** Tab until the element with this data-test has the focus. */
  async function tabTo(name, max = 40) {
    for (let i = 0; i < max; i++) {
      if ((await B(page, 'focus')) === name) return true
      await page.keyboard.press('Tab')
    }
    return (await B(page, 'focus')) === name
  }
  const writes = () => inPage(page, () => window.__fake.writes)
  const saved = () => inPage(page, () => window.__t.saved())
  return { T, row, press, choose, tabTo, writes, saved }
}

async function scenario(name, fn) {
  if (ONLY && !name.includes(ONLY)) return
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

const asFile = (name, text) => ({ name, mimeType: 'text/html', buffer: Buffer.from(text, 'utf8') })

// ---- the workspace the boards are imported into ----
function fixture() {
  let ms = Date.now() - 3600000
  let seed = 5
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: smallWorkspace(3), clock: createClock({ now, client: 'm8im' }), now, rand })
  const boards = store.list('board')
  const cards = store.list('card')
  return { text: fileWith(html, serializeData(store.data())), boards: boards.map((x) => x.name), boardIds: boards.map((x) => x.id), cards: cards.length, top: Math.max(...cards.map((c) => c.num || 0)), labels: store.list('label').length }
}
const fx = fixture()
const HEAD = '"format":"planfile","schema":' + SCHEMA + ','
if (!fx.text.includes(HEAD) || fx.boards.length !== 2) throw new Error('the fixture is not what this test takes it for')
const newerText = fx.text.replace(HEAD, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')

// ---- an offidia file: the document is JSON in one block of the HTML, a board is the data of a plugin block ----
const OPEN = '<scr' + 'ipt type="application/offidia+json" id="offidia-doc">'
const CLOSE = '</scr' + 'ipt>'
function offidiaFile(doc) {
  const json = JSON.stringify(doc, null, 1).replace(/</g, '\\u003c')
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="generator" content="offidia">\n<title>' + doc.title + '</title>\n'
    + OPEN + '\n' + json + '\n' + CLOSE + '\n<style>\n:root{--bg:#fff}\n</style>\n</head>\n<body>\n<scr' + 'ipt>\nconst DOC_BLOCK_ID = "offidia-doc"\n' + CLOSE + '\n</body>\n</html>\n'
}
const kanban = (data, more) => ({ id: 'b-k' + JSON.stringify(data).length, type: 'plugin', plugin: 'kanban', kind: 'inline', data, snap: { text: 'To do (0)', html: '<b>To do</b> (0)' }, ...more })
const page = (id, title, blocks, more) => ({ id, title, icon: '', parent: null, created: '2026-12-01T09:00:00.000Z', blocks, ...more })
const docOf = (pages, more) => ({ format: 'offidia/notes', version: 1, docId: 'd-test', title: 'My notes', home: pages.length ? pages[0].id : null, pages, assets: {}, ...more })
const roadmap = {
  v: 1,
  labels: [{ id: 'l1', name: 'Bug', color: 'red' }, { id: 'l2', name: 'Idea', color: 'blue' }],
  lists: [
    { id: 'todo', name: 'To do', limit: 3, cards: [
      { id: 'c1', title: 'Write the importer', desc: 'With **care**', labels: ['l1'], due: '2027-01-15', checklist: [{ id: 'i1', text: 'Read the file', done: true }, { id: 'i2', text: 'Plan it' }], n: 1 },
      { id: 'c2', title: HOSTILE, n: 2 },
    ] },
    { id: 'done', name: 'Done', done: true, cards: [{ id: 'c3', title: 'Shipped', done: true, doneAt: 1796000000, n: 3 }] },
  ],
  archive: [{ id: 'c4', title: 'Old idea', n: 4, from: 'To do', at: 1795000000 }],
  seq: 4,
}
const chores = { v: 1, labels: [], lists: [{ id: 'todo', name: 'This week', cards: [{ id: 'c1', title: 'Water the plants', n: 1 }] }], seq: 1 }
const notes = offidiaFile(docOf([
  page('p-1', 'Roadmap', [kanban(roadmap, { kind: 'board', full: true })]),
  page('p-2', HOSTILE_PAGE, [kanban(chores)]),
  page('p-3', 'Broken', [kanban(null)]),
], { trash: [{ id: 'tr-1', at: '2026-12-11T17:20:00.000Z', root: 'p-old', from: 'p-1', pos: -1, pages: [page('p-old', 'Old plans', [kanban({ v: 1, labels: [], lists: [{ id: 'a', name: 'Someday', cards: [] }], seq: 0 })])] }] }))
const noBoards = offidiaFile(docOf([page('p-1', 'Start', [{ id: 'b-1', type: 'p', html: 'Hello' }])]))

const ROADMAP_COUNTS = '2 lists, 3 cards, 1 archived card, 2 checklist items, 2 labels'
const NUMBERS = 'The cards get new numbers, #' + (fx.top + 1) + ' to #' + (fx.top + 4) + ', in the order of their old ones (#1 to #4). The old numbers are not kept: a card has room for one number.'
const CHORES_NUMBERS = 'The card gets a new number, #' + (fx.top + 1) + ' (it was #1). The old number is not kept: a card has room for one number.'
const clash = (name) => 'A board named \u201c' + name + '\u201d is already in this workspace. An imported board has nothing that ties it to an earlier import, so importing makes one more board next to it.'

const fake = (name, text) => 'window.__fake = window.__makeFakeHandle(' + JSON.stringify(name) + ', ' + JSON.stringify(text) + ');'
const REMEMBERED = 'window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };'

try {
  // =================================================================================================================
  // From an offidia file to boards in the workspace, and back with Undo.
  // =================================================================================================================
  await scenario('import from a file, end to end, with undo', async () => {
    b.server.put('/i-file.html', fx.text)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/i-file.html', { init: fake('i-file.html', fx.text) + REMEMBERED })
    const d = drive(p)
    await see(p, 'chip', [], ['linked', 'saved', 'Saved'], 'the page is connected to its file')
    await d.row('import')
    await see(p, 'count', ['imp-sheet'], 1, '"Import boards from offidia\u2026" in the file menu opens the sheet')
    const intro = await B(p, 'text', 'imp-intro')
    t.ok(intro.includes('kanban plugin of offidia') && intro.includes('The offidia file is only read, never changed') && intro.includes('nothing is written here until you press Import'), 'which says what is brought in, that the offidia file is only read, and that nothing is written before "Import"', intro)
    t.eq([await B(p, 'count', 'imp-file'), await B(p, 'count', 'imp-paste'), await B(p, 'count', 'imp-go')], [1, 1, 0], 'it offers a file or pasted text; there is nothing to import yet')

    // a Planfile file, picked by mistake
    await d.choose('imp-file', asFile('plan.html', fx.text))
    await see(p, 'text', ['imp-found'], 'No boards were found in \u201cplan.html\u201d', 'a Planfile file picked by mistake: no boards')
    t.eq([await B(p, 'texts', 'imp-problem'), await B(p, 'count', 'imp-go'), await B(p, 'text', 'imp-again')], [['This is a Planfile file, not an offidia file. To bring it in, close this and use \u201cOpen another file\u2026\u201d or \u201cMerge another file\u2026\u201d in the file menu.'], 0, 'Choose another file'], 'the sheet says what the file is and where to go with it, and offers another file instead of "Import"')
    await d.T('imp-again').click()
    t.eq([await B(p, 'count', 'imp-file'), await B(p, 'count', 'imp-found')], [1, 0], '"Choose another file" goes back to choosing')
    // an offidia file without a board
    await d.choose('imp-file', asFile('empty notes.html', noBoards))
    await see(p, 'text', ['imp-found'], 'No boards were found in \u201cempty notes.html\u201d', 'an offidia file without a board: no boards')
    t.eq(await B(p, 'texts', 'imp-problem'), ['No kanban board was found in this offidia document (1 page looked at).'], 'with the line that says what was looked at')
    await d.T('imp-again').click()

    // the real thing
    const before = await B(p, 'world')
    const writes = await d.writes()
    await d.choose('imp-file', asFile('notes.html', notes))
    await see(p, 'text', ['imp-found'], '2 boards found in \u201cnotes.html\u201d', 'an offidia file with boards: the sheet lists them')
    t.eq(await B(p, 'boards'), [[true, 'Roadmap', ROADMAP_COUNTS, null, [NUMBERS]], [true, HOSTILE_PAGE, '1 list, 1 card', null, [CHORES_NUMBERS]]], 'each board with a tick, its name in a field, what it holds, and what the import will change (the card numbers)')
    t.eq(await B(p, 'texts', 'imp-problem'), ['1 kanban block in the document holds no board data (the plugin shows its empty starting board there) and was not listed.', '1 board on pages in the offidia trash was not listed. Restore the page in offidia and import the file again to bring it over.'], 'every line of what was left out is shown')
    t.eq([await B(p, 'go'), await B(p, 'text', 'imp-note')], [['Import 2 boards', null, ''], 'Nothing has been written yet. Each board is imported as one step, and Undo takes it back.'], 'the button says how many boards it will import; a note says that nothing is written yet')
    t.eq([await B(p, 'visible', 'imp-order'), await B(p, 'text', 'imp-order')], [true, 'The boards are imported from top to bottom. The card numbers named above are those a board would get by itself: with several boards, a later one is numbered on after the ones before it.'], 'with more than one board ticked a note says that the numbers named are those of a board by itself')
    t.eq([await inPage(p, () => [document.querySelectorAll('.pf-layers img').length, window.__pwned === undefined]), await B(p, 'overflows', 'imp-sheet'), await inPage(p, () => document.querySelectorAll('[data-test="imp-pick"]')[1].getAttribute('aria-label'))], [[0, true], false, 'Import \u201c' + HOSTILE_PAGE + '\u201d'], 'a page title full of markup is text, in the field and in the tick\u2019s name')
    t.eq([await B(p, 'world'), await log(p), (await d.writes()) - writes], [before, [], 0], 'so far nothing was written: the workspace and the file are as they were')

    // nothing ticked
    await d.T('imp-pick').nth(0).click()
    await d.T('imp-pick').nth(1).click()
    t.eq(await B(p, 'go'), ['Import', 'true', 'Tick at least one board first.'], 'with nothing ticked "Import" is dimmed and its tooltip says why')
    await d.press('imp-go')
    t.eq([await B(p, 'visible', 'imp-go-why'), await B(p, 'text', 'imp-go-why'), await B(p, 'count', 'imp-sheet'), await log(p)], [true, 'Tick at least one board first.', 1, []], 'pressed all the same, it says so in the sheet and imports nothing')
    await d.T('imp-pick').nth(0).click()
    t.eq([await B(p, 'go'), await B(p, 'visible', 'imp-go-why'), await B(p, 'attr', 'imp-board', 'data-picked'), await B(p, 'visible', 'imp-order')], [['Import 1 board', null, ''], false, 'true', false], 'a tick brings the button back: "Import 1 board"')

    // a name that is taken; the warnings follow the typing
    await d.T('imp-name').nth(0).fill(fx.boards[0])
    await until(p, () => window.__b.boards()[0][4].length === 2)
    t.eq((await B(p, 'boards'))[0][4], [clash(fx.boards[0]), NUMBERS], 'typing the name of a board that exists: a warning says that the import makes one more board next to it')
    await d.T('imp-name').nth(0).fill('Roadmap 2027')
    await until(p, () => window.__b.boards()[0][4].length === 1)
    t.eq((await B(p, 'boards'))[0][4], [NUMBERS], 'another name: the warning is gone')

    // the workspace changes under the open sheet: another board takes that name, then is deleted
    await d.T('imp-name').nth(0).click()
    await inPage(p, (id) => window.planfile.store.tx('Rename board', (tx) => tx.update(id, { name: 'Roadmap 2027' })), fx.boardIds[1])
    await until(p, () => window.__b.boards()[0][4].length === 2)
    t.eq([(await B(p, 'boards'))[0], await B(p, 'focus')], [[true, 'Roadmap 2027', ROADMAP_COUNTS, null, [clash('Roadmap 2027'), NUMBERS]], 'imp-name'], 'a board that takes the name while the sheet is open: the warning appears in place; the field keeps its text and the focus')
    await inPage(p, (id) => window.planfile.store.tx('Delete board', (tx) => tx.remove(id)), fx.boardIds[1])
    await until(p, () => window.__b.boards()[0][4].length === 1 && !window.__b.boards()[0][4][0].includes('#' + 0))
    const fewer = await inPage(p, () => window.planfile.store.list('card').length)
    t.ok((await B(p, 'boards'))[0][4].length === 1 && (await B(p, 'boards'))[0][1] === 'Roadmap 2027' && fewer < fx.cards, 'that board deleted under the open sheet: the warning goes away again', JSON.stringify((await B(p, 'boards'))[0]))
    await log(p)

    // also the trash
    await d.T('imp-all').click()
    await see(p, 'text', ['imp-found'], '3 boards found in \u201cnotes.html\u201d', '"Also look on pages in the trash\u2026" lists the board in the trash too')
    const three = await B(p, 'boards')
    t.eq([three.map((x) => [x[0], x[1], x[3]]), await B(p, 'texts', 'imp-problem'), await B(p, 'focus')], [[[true, 'Roadmap 2027', null], [false, HOSTILE_PAGE, null], [true, 'Old plans', 'From a page in the trash']], ['1 kanban block in the document holds no board data (the plugin shows its empty starting board there) and was not listed.'], 'imp-all'], 'marked as coming from the trash; the name typed and the ticks made so far are kept, the trash is no longer listed as left out, and the focus stays on the tick')
    await d.T('imp-all').click()
    await see(p, 'text', ['imp-found'], '2 boards found in \u201cnotes.html\u201d', 'unticked, the list is as before')
    await d.T('imp-pick').nth(1).click()
    t.eq(await B(p, 'go'), ['Import 2 boards', null, ''], 'both boards ticked again')
    t.eq(await log(p), [], 'still nothing was written')

    // Import
    const world = await B(p, 'world')
    await d.saved() // whatever was still on its way into the file is in it: what is counted from here on is the import's
    const w0 = await d.writes()
    await d.T('imp-go').click()
    await see(p, 'count', ['imp-sheet'], 0, '"Import 2 boards" imports and closes the sheet')
    t.eq(await log(p), ['local:Import board', 'local:Import board'], 'each board is one transaction, "Import board"')
    const after = await B(p, 'world')
    t.eq([after.boards, after.cards - world.cards, after.labels - world.labels], [world.boards.concat(['Roadmap 2027', HOSTILE_PAGE]), 5, 2], 'the workspace has two boards more, under the names from the sheet, with their cards and labels')
    const n = await inPage(p, () => Math.max(...window.planfile.store.list('card').filter((c) => c.title === 'Write the importer').map((c) => c.num)))
    t.eq(await B(p, 'board', 'Roadmap 2027'), [
      { name: 'To do', wip: 3, cards: [[n, 'Write the importer', 'open', ['Bug'], '2027-01-15', ['Read the file [x]', 'Plan it']], [n + 1, HOSTILE, 'open', [], null, []], [n + 3, 'Old idea', 'archived', [], null, []]] },
      { name: 'Done', wip: null, cards: [[n + 2, 'Shipped', 'done', [], null, []]] },
    ], 'the board is there as it was in offidia: lists with their limit, cards with labels, due date and checklist, the done card done, the archived card archived, numbered in the old order')
    t.eq(await inPage(p, () => window.planfile.store.list('card').find((c) => c.title === 'Water the plants').num), n + 4, 'the card of the second board is numbered on after the cards of the first, as the note said')
    await see(p, 'text', ['board-name'], 'Roadmap 2027', 'the page switches to the first imported board')
    t.eq(await inPage(p, () => JSON.parse(localStorage.getItem('planfile:ui:' + window.planfile.store.docId)).boardId === window.planfile.store.list('board').find((x) => x.name === 'Roadmap 2027').id), true, 'which is the board the page remembers as open')
    const toast = (await B(p, 'toasts')).find((x) => x[1].includes('imported'))
    t.eq([toast, await B(p, 'text', 'toast-action')], [['info', '2 boards imported: 3 lists, 4 cards, 1 archived card, 2 checklist items, 2 labels. Undo takes all 2 back, one undo step for each board.'], 'Undo'], 'a toast says what came in, offers Undo, and says that it is one undo step for each board')
    t.eq(await inPage(p, () => [window.__pwned === undefined, document.querySelectorAll('.pf-layers img').length]), [true, 0], 'the hostile card title and board name did nothing')
    await d.saved()
    t.eq((await d.writes()) - w0, 1, 'the import was saved into the file once')
    t.eq(await B(p, 'focus'), 'file-chip', 'the focus is back on the chip, where the import was started')

    // Undo
    await d.T('toast-action').click()
    await until(p, (count) => window.planfile.store.list('board').length === count, world.boards.length)
    t.eq([await B(p, 'world'), await log(p)], [world, ['undo:Import board', 'undo:Import board']], 'Undo in the toast takes both boards back: two undo steps, and the workspace is as it was before the import')
    await until(p, () => window.__b.count('toast') === 0 || !window.__b.toasts().some((x) => x[1].includes('imported')))
    t.eq((await B(p, 'toasts')).filter((x) => x[1].includes('imported')), [], 'the toast is gone')
    await see(p, 'text', ['board-name'], fx.boards[0], 'the page shows a board that exists again')
    await d.saved()
    t.eq((await d.writes()) - w0, 2, 'and that was saved once')
  })

  // =================================================================================================================
  // A workspace with no board yet: the empty state offers the import.
  // =================================================================================================================
  await scenario('into an empty workspace', async () => {
    b.server.put('/i-empty.html', html)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/i-empty.html')
    const d = drive(p)
    await see(p, 'visible', ['empty-state'], true, 'a workspace with no board shows the empty state')
    await d.T('empty-import').click()
    await see(p, 'count', ['imp-sheet'], 1, '"Import a board\u2026" there opens the import')
    await d.choose('imp-file', asFile('notes.html', notes))
    await until(p, () => window.__b.count('imp-board') === 2)
    t.eq([(await B(p, 'boards')).map((x) => x[4]), await log(p)], [[[], []], []], 'into an empty workspace the cards keep their numbers, so there is nothing to warn about; nothing is written yet')
    await d.T('imp-go').click()
    await see(p, 'count', ['imp-sheet'], 0, '"Import 2 boards" imports')
    await see(p, 'text', ['board-name'], 'Roadmap', 'the page shows the first imported board in place of the empty state')
    t.eq([(await B(p, 'world')).boards, (await B(p, 'board', 'Roadmap')).map((l) => l.cards.map((c) => c[0])), await inPage(p, () => window.planfile.store.list('card').find((c) => c.title === 'Water the plants').num)], [['Roadmap', HOSTILE_PAGE], [[1, 2, 4], [3]], 5], 'both boards are there; the cards of the first kept their numbers, the card of the second is numbered on')
    await d.T('toast-action').click()
    await see(p, 'visible', ['empty-state'], true, 'Undo in the toast takes both back: the empty state returns')
    t.eq((await B(p, 'world')).boards, [], 'and the workspace has no board again')
  })

  // =================================================================================================================
  // An import that stops half way: what came in is said, what did not is said, and the sheet stays.
  // =================================================================================================================
  await scenario('an import that stops at the second board', async () => {
    b.server.put('/i-half.html', fx.text)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/i-half.html')
    const d = drive(p)
    await d.row('import')
    await d.choose('imp-file', asFile('notes.html', notes))
    await until(p, () => window.__b.count('imp-board') === 2)
    // No gesture makes the store refuse a board the plan accepted; the test makes the second import fail.
    await inPage(p, () => {
      const store = window.planfile.store
      const tx = store.tx
      let seen = 0
      store.tx = function (label, fn, opts) {
        if (label === 'Import board' && ++seen === 2) {
          store.tx = tx
          throw Object.assign(new Error('the second board was refused for this test'), { code: 'E_VALIDATION' })
        }
        return tx.call(this, label, fn, opts)
      }
    })
    await d.T('imp-go').click()
    await until(p, () => window.__b.count('imp-error') === 1)
    t.eq(await B(p, 'text', 'imp-error'), '1 board imported. \u201c' + HOSTILE_PAGE + '\u201d could not be imported: Planfile could not accept that: the second board was refused for this test.', 'the second board fails: the sheet says how many came in, which board did not, and why')
    t.eq([await B(p, 'count', 'imp-sheet'), (await B(p, 'boards')).map((x) => x[1]), await B(p, 'go'), await log(p)], [1, [HOSTILE_PAGE], ['Import 1 board', null, ''], ['local:Import board']], 'the sheet stays with the board that is still to do; the first board is in, in one transaction')
    await see(p, 'text', ['board-name'], 'Roadmap', 'the page shows the board that was imported')
    t.eq((await B(p, 'toasts')).find((x) => x[1].includes('imported')), ['info', 'Board imported: ' + ROADMAP_COUNTS], 'and a toast offers to undo it')
    await d.T('imp-go').click()
    await see(p, 'count', ['imp-sheet'], 0, '"Import 1 board" once more brings the other board in')
    t.eq([await log(p), (await B(p, 'world')).boards], [['local:Import board'], fx.boards.concat(['Roadmap', HOSTILE_PAGE])], 'both boards are in the workspace now')
  })

  // =================================================================================================================
  // Pasted text, by keyboard alone.
  // =================================================================================================================
  await scenario('pasted text, by keyboard alone', async () => {
    b.server.put('/i-paste.html', fx.text)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/i-paste.html', { init: fake('i-paste.html', fx.text) + REMEMBERED })
    const d = drive(p)
    await see(p, 'chip', [], ['linked', 'saved', 'Saved'], 'the page is connected to its file')
    t.ok(await d.tabTo('file-chip'), 'Tab reaches the chip')
    await p.keyboard.press('Enter')
    await p.waitForSelector(q('file-menu'))
    for (let i = 0; i < 20 && (await B(p, 'focus')) !== 'fm-import'; i++) await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await see(p, 'count', ['imp-sheet'], 1, 'Enter on "Import boards from offidia\u2026" opens the sheet')
    t.eq(await inPage(p, () => !!document.activeElement && !!document.activeElement.closest('[data-test="imp-sheet"]')), true, 'with the focus inside it')

    // nothing pasted
    t.ok(await d.tabTo('imp-read'), 'Tab reaches "Read the pasted text"')
    await p.keyboard.press('Enter')
    await see(p, 'text', ['imp-error'], 'There is nothing pasted yet. Paste the board into the field first.', 'with nothing pasted it says so')
    // text that is no board
    t.ok(await d.tabTo('imp-paste'), 'Tab reaches the field')
    await p.keyboard.type('Buy milk, call the plumber')
    await d.tabTo('imp-read')
    await p.keyboard.press('Enter')
    await see(p, 'text', ['imp-found'], 'No boards were found in the pasted text', 'text that is no board: no boards')
    const said = await B(p, 'texts', 'imp-problem')
    t.ok(said.length === 1 && said[0].startsWith('The text is not JSON, so it is not a board of the kanban plugin'), 'and the reason is shown', JSON.stringify(said))
    t.ok(await d.tabTo('imp-again'), 'Tab reaches "Choose another file"')
    await p.keyboard.press('Enter')
    // a file, by keyboard: Space on the file control opens the browser's chooser
    t.ok(await d.tabTo('imp-file'), 'Tab reaches the file control')
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.keyboard.press('Space')])
    await chooser.setFiles(asFile('notes.html', notes))
    await see(p, 'text', ['imp-found'], '2 boards found in \u201cnotes.html\u201d', 'Space on the file control opens the chooser, and the boards of the chosen file are listed')
    t.ok(await d.tabTo('imp-again'), 'Tab reaches "Choose something else"')
    t.eq(await B(p, 'text', 'imp-again'), 'Choose something else', 'which goes back without importing')
    await p.keyboard.press('Enter')
    t.eq(await log(p), [], 'nothing was written')

    // a board, pasted as the plugin stores it
    t.ok(await d.tabTo('imp-paste'), 'Tab reaches the field again')
    await p.keyboard.insertText(JSON.stringify(roadmap))
    await d.tabTo('imp-read')
    await p.keyboard.press('Enter')
    await see(p, 'text', ['imp-found'], '1 board found in the pasted text', 'a pasted board is found')
    t.eq(await B(p, 'boards'), [[true, 'Imported board', ROADMAP_COUNTS, null, [NUMBERS]]], 'under a name of its own, since pasted text has none')
    t.ok(await d.tabTo('imp-pick'), 'Tab reaches the tick')
    await p.keyboard.press('Space')
    t.eq(await B(p, 'go'), ['Import', 'true', 'Tick at least one board first.'], 'Space unticks it, and "Import" is dimmed')
    await p.keyboard.press('Space')
    t.ok(await d.tabTo('imp-name'), 'Tab reaches the name')
    await p.keyboard.press('Control+A')
    await p.keyboard.type('Pasted <b>board</b>')
    t.ok(await d.tabTo('imp-go'), 'Tab reaches "Import 1 board"')
    const w0 = await d.writes()
    await p.keyboard.press('Enter')
    await see(p, 'count', ['imp-sheet'], 0, 'Enter imports and closes the sheet')
    await see(p, 'text', ['board-name'], 'Pasted <b>board</b>', 'the page shows the imported board, its name as text')
    t.eq([await log(p), (await B(p, 'toasts')).find((x) => x[1].includes('imported')), await B(p, 'focus')], [['local:Import board'], ['info', 'Board imported: 2 lists, 3 cards, 1 archived card, 2 checklist items, 2 labels'], 'file-chip'], 'one transaction, a toast with the counts, and the focus back on the chip')
    await d.saved()
    t.eq((await d.writes()) - w0, 1, 'saved into the file once')
    // Undo, by keyboard: the toast's button is reached with Tab
    t.ok(await d.tabTo('toast-action', 80), 'Tab reaches "Undo" in the toast')
    await p.keyboard.press('Enter')
    await until(p, (count) => window.planfile.store.list('board').length === count, fx.boards.length)
    t.eq([(await B(p, 'world')).boards, await log(p)], [fx.boards, ['undo:Import board']], 'Enter on it takes the import back in one undo step')

    // Escape closes the sheet without importing
    await d.row('import')
    await p.waitForSelector(q('imp-sheet'))
    await p.keyboard.press('Escape')
    await see(p, 'count', ['imp-sheet'], 0, 'Escape closes the sheet')
    t.eq([await log(p), await B(p, 'focus')], [[], 'file-chip'], 'nothing was imported, and the focus is back on the chip')
  })

  // =================================================================================================================
  // A read-only workspace, and a phone.
  // =================================================================================================================
  await scenario('read-only, and a small screen', async () => {
    b.server.put('/i-frozen.html', newerText)
    const p = await open(await b.newContext({ viewport: { width: 1280, height: 800 } }), '/i-frozen.html')
    const d = drive(p)
    await see(p, 'chip', [], ['readonly-newer', '', 'Read-only'], 'a workspace that is read-only here')
    await d.T('file-chip').click()
    await p.waitForSelector(q('fm-import'))
    t.eq([await B(p, 'attr', 'fm-import', 'aria-disabled'), await B(p, 'attr', 'fm-import', 'title')], ['true', 'Not possible here: this page can only show this workspace, because it was saved by a newer Planfile than the app in this file.'], 'the import is dimmed, and says why')
    await d.press('fm-import')
    t.eq([await B(p, 'count', 'imp-sheet'), await B(p, 'text', 'fm-why'), await log(p)], [0, 'Not possible here: this page can only show this workspace, because it was saved by a newer Planfile than the app in this file.', []], 'pressed, it shows the reason and opens nothing')

    b.server.put('/i-small.html', fx.text)
    const s = await open(await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true }), '/i-small.html')
    const ds = drive(s)
    await ds.row('import')
    await s.waitForSelector(q('imp-sheet'))
    t.eq([await B(s, 'inside', 'imp-sheet'), await B(s, 'overflows', 'imp-sheet')], [true, false], 'at 360 by 740 the sheet fits the screen')
    await ds.choose('imp-file', asFile(HOSTILE + '.html', notes))
    await until(s, () => window.__b.count('imp-board') === 2)
    const box = await inPage(s, () => {
      const r = document.querySelector('[data-test="imp-sheet"]').getBoundingClientRect()
      return [r.left >= 0 && r.right <= window.innerWidth + 0.5, r.height > window.innerHeight]
    })
    t.eq([await B(s, 'text', 'imp-found'), box, await B(s, 'overflows', 'imp-sheet'), await B(s, 'spills', 'imp-sheet'), await inPage(s, () => document.querySelectorAll('.pf-layers img').length)], ['2 boards found in \u201c' + HOSTILE + '.html\u201d', [true, true], false, false, 0], 'with boards listed and a hostile file name: long words wrap, markup is text, and the sheet, now taller than the screen, grows with its list (nothing runs out of its background)')
    await ds.T('imp-pick').nth(1).tap()
    await ds.T('imp-go').tap()
    await see(s, 'count', ['imp-sheet'], 0, 'a tap on "Import 1 board" imports')
    await see(s, 'text', ['board-name'], 'Roadmap', 'and the page shows the board')
    t.eq(await log(s), ['local:Import board'], 'one board, one transaction')
  })

  for (const [url, p] of pages) {
    t.eq([p.errors, p.warnings, p.dialogs], [[], [], []], url + ': no console error, no warning from the engine, no browser dialog')
  }
} finally {
  await b.close()
}

console.log('# m8-import took ' + Math.round((Date.now() - startedAt) / 100) / 10 + ' s')
t.done()
