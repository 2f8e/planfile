// M7, browser test 23 (spec 16.3): the workbench of spec section 14. Each control does what it says.
//
// The page is driven through data-test attributes only, with real clicks and typing. The store and the file are
// read to check what a click did, never to do it. The native file picker cannot be clicked, so the main flow links
// the page's stand-in file through __t.link (spec 16.1); the buttons that open a picker are driven with
// window.showOpenFilePicker and window.showSaveFilePicker replaced by functions that hand back origin-private
// handles, which is the whole of what a picker gives the app.
import fs from 'node:fs'
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText, fileWith } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m7-workbench')
const html = distText()
const FILE = 'planfile.html'
const STAMP = '0mxk3v9q200a7fz'
const BUTTONS = [
  'btn-link', 'btn-reconnect', 'btn-save', 'btn-save-as', 'btn-new', 'btn-open', 'btn-download', 'btn-merge',
  'btn-update-app', 'btn-overwrite', 'btn-undo', 'btn-redo', 'btn-restore-draft', 'btn-discard-draft', 'btn-snapshots',
]
const EDIT_CONTROLS = ['add-board', 'add-list', 'add-card', 'add-check', 'rename', 'delete', 'up', 'down', 'move-list', 'toggle-done', 'adopt-orphans', 'name-input']

const q = (name) => '[data-test="' + name + '"]'

// Runs in the page before its scripts: what the tests read from the workbench, by data-test and data-id alone.
function installReaders() {
  const q = (name) => '[data-test="' + name + '"]'
  const all = (name, scope) => Array.from((scope || document).querySelectorAll(q(name)))
  // a node's own row comes before its children, so its own label is the first one inside it
  const labelOf = (el) => {
    const label = el.querySelector(q('label'))
    return label ? label.textContent : null
  }
  const inTree = (id) => document.querySelector(q('tree') + (id ? ' [data-id="' + id + '"]' : ''))
  window.__wb = {
    /** Labels of the nodes of one type, in page order, inside a node (or the whole tree). */
    names(type, parentId) {
      const scope = inTree(parentId)
      return scope ? all(type, scope).map(labelOf) : null
    },
    idOf(type, text) {
      const el = all(type, inTree(null)).find((node) => labelOf(node) === text)
      return el ? el.getAttribute('data-id') : null
    },
    text(name) {
      const el = document.querySelector(q(name))
      return el ? el.textContent : null
    },
    texts(name, parentId) {
      return all(name, parentId ? inTree(parentId) : document).map((el) => el.textContent)
    },
    count(name) {
      return all(name).length
    },
    /** Which of these controls are missing or disabled. */
    disabled(names) {
      return names.filter((name) => {
        const el = document.querySelector(q(name))
        return !el || el.disabled
      })
    },
    attr(id, name) {
      const el = inTree(id)
      return el ? el.getAttribute(name) : null
    },
    message() {
      const el = document.querySelector(q('message'))
      return el ? [el.getAttribute('data-kind'), el.textContent] : null
    },
    focus() {
      return document.activeElement ? document.activeElement.getAttribute('data-test') : null
    },
    hidden(name) {
      const el = document.querySelector(q(name))
      return !el || el.hidden
    },
  }
}

const wb = (page, method, ...args) => page.evaluate(([m, a]) => window.__wb[m](...a), [method, args])
const until = (page, fn, arg, timeout = 5000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)

/** Wait until __wb[method](...args) gives `want`, then assert it, so that a failure says what was there instead. */
async function see(page, method, args, want, name) {
  await until(page, ([m, a, w]) => JSON.stringify(window.__wb[m](...a)) === w, [method, args, JSON.stringify(want)])
  return t.eq(await wb(page, method, ...args), want, name)
}

/** Wait for a message of this kind whose text contains `part`; resolves with [kind, text] as it is then. */
async function message(page, kind, part) {
  await until(page, ([k, p]) => {
    const m = window.__wb.message()
    return !!m && m[0] === k && m[1].includes(p)
  }, [kind, part])
  return wb(page, 'message')
}

const pages = []
const b = await launch()

async function open(ctx, path, init) {
  const page = await openApp(ctx, path, { init: init === undefined ? installReaders : init })
  page.setDefaultTimeout(8000)
  // planfile.on() catches a listener that throws and logs a warning: a workbench listener must never be the cause
  page.warnings = []
  page.on('console', (m) => {
    if (m.type() === 'warning' && m.text().startsWith('Planfile: a listener')) page.warnings.push(m.text())
  })
  page.dialogs = []
  page.on('dialog', (dialog) => {
    if (dialog.type() !== 'beforeunload') page.dialogs.push(dialog.type() + ': ' + dialog.message())
    dialog.accept().catch(() => {})
  })
  pages.push([path, page])
  return page
}

/** The handful of gestures the tests are made of. */
function drive(page) {
  const T = (name) => page.locator(q(name))
  const node = (id) => page.locator(q('tree') + ' [data-id="' + id + '"]')
  const ctl = (id, name) => node(id).locator(q(name)).first() // the node's own control: its row comes first
  const input = () => page.locator(q('name-input'))
  /** Click a control that opens the inline input, type into it, and press Enter (or Escape). */
  async function enter(control, text, key = 'Enter') {
    await control.click()
    await input().fill(text)
    await input().press(key)
  }
  /** The same through an add control; resolves with the id of the node that appears, or null. */
  async function add(control, type, text) {
    await enter(control, text)
    const found = await page.waitForFunction(([ty, tx]) => window.__wb.idOf(ty, tx), [type, text], { timeout: 5000 }).catch(() => null)
    return found ? found.jsonValue() : null
  }
  return { T, node, ctl, input, enter, add }
}

async function scenario(name, fn) {
  try {
    await fn()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}

/** A workspace file with hand-written records: schema, then the records after `ws`. */
function fixtureFile(schema, records) {
  const ws = { id: 'ws', type: 'workspace', cardSeq: 9, name: 'Fixture', c: STAMP }
  const data = { format: 'planfile', schema, docId: 'w_wbfixture00001', rev: 3, savedAt: '2026-12-24T03:00:00.000Z', savedBy: 'a7fz', hlc: STAMP, records: [ws, ...records], quarantine: [] }
  return fileWith(html, JSON.stringify(data))
}

const BOARD = { id: 'b_1', type: 'board', name: 'Board', pos: 'a0', c: STAMP }
const LIST = { id: 'l_1', type: 'list', board: 'b_1', name: 'Inbox', pos: 'a0', c: STAMP }
const CARD = { id: 'c_ok', type: 'card', list: 'l_1', num: 1, pos: 'a0', title: 'Fine', c: STAMP }
const ORPHAN = { id: 'c_lost', type: 'card', list: 'l_gone', num: 2, pos: 'a0', title: 'Lost card', c: STAMP }
const BROKEN = { id: 'c_bad', type: 'card', list: 'l_1', num: 3, pos: 'a1', title: 42, c: STAMP }

try {
  // =================================================================================================================
  // The main page: the tree, undo and redo, the keys, the raw view, messages, then the linked file.
  // =================================================================================================================
  const ctx = await b.newContext()
  const page = await open(ctx, '/' + FILE)
  const { T, node, ctl, input, enter, add } = drive(page)
  const ids = {}
  await page.evaluate(() => {
    window.__log = []
    window.planfile.on('change', (e) => window.__log.push(e.origin + ':' + e.label))
  })
  let logged = 0
  /** The transactions since the last call, as `origin:label`. */
  const log = async () => {
    const all = await page.evaluate(() => window.__log.slice())
    const fresh = all.slice(logged)
    logged = all.length
    return fresh
  }
  const inStore = (fn, arg) => page.evaluate(fn, arg)

  await scenario('status line and toolbar', async () => {
    const build = await page.evaluate(() => window.planfile.build)
    t.eq(await wb(page, 'text', 'status-state'), 'unlinked', 'status-state shows the file state')
    t.eq(await wb(page, 'text', 'status-file'), '(no file)', 'status-file says there is no file while unlinked')
    t.eq(await wb(page, 'text', 'status-dirty'), 'no changes', 'status-dirty says "no changes" on a fresh page')
    t.eq(await wb(page, 'text', 'status-build'), build, 'status-build shows the build id')
    t.eq(await wb(page, 'text', 'status-schema'), String(SCHEMA), 'status-schema shows the schema number')
    const line = await T('status').innerText()
    t.ok(['unlinked', '(no file)', 'no changes', build].every((part) => line.includes(part)), 'the status line holds all of its fields', line)
    const missing = await page.evaluate((names) => names.filter((n) => document.querySelectorAll('button[data-test="' + n + '"]').length !== 1), BUTTONS)
    t.eq(missing, [], 'each of the fifteen buttons of spec 14 exists exactly once')
    t.eq(await wb(page, 'disabled', BUTTONS), ['btn-reconnect', 'btn-update-app', 'btn-overwrite', 'btn-undo', 'btn-redo', 'btn-restore-draft', 'btn-discard-draft'], 'unlinked and untouched: the buttons that cannot apply are disabled')
    t.eq([await wb(page, 'names', 'board'), await wb(page, 'count', 'add-board')], [[], 1], 'an empty workspace shows no boards and one add-board control')
  })

  await scenario('tree: add', async () => {
    await T('add-board').click()
    await input().waitFor()
    t.eq(await wb(page, 'focus'), 'name-input', 'add-board opens an inline input that has the focus')
    await page.keyboard.type('Alpha')
    await page.keyboard.press('Enter')
    await see(page, 'names', ['board'], ['Alpha'], 'add-board: typing a name and Enter adds the board')
    ids.alpha = await wb(page, 'idOf', 'board', 'Alpha')
    t.eq(await wb(page, 'count', 'name-input'), 0, 'the inline input closes after Enter')
    t.eq(await wb(page, 'text', 'status-dirty'), 'dirty', 'status-dirty says dirty after the first change')
    t.eq(await wb(page, 'message'), ['ok', 'Add board: done'], 'the message area names the action that ran')

    await enter(T('add-board'), 'Nope', 'Escape')
    await see(page, 'count', ['name-input'], 0, 'Escape closes the inline input')
    t.eq(await wb(page, 'names', 'board'), ['Alpha'], 'Escape adds nothing')

    ids.todo = await add(ctl(ids.alpha, 'add-list'), 'list', 'Todo')
    ids.doing = await add(ctl(ids.alpha, 'add-list'), 'list', 'Doing')
    await see(page, 'names', ['list', ids.alpha], ['Todo', 'Doing'], 'add-list adds lists to the board, in order')
    ids.one = await add(ctl(ids.todo, 'add-card'), 'card', 'One')
    ids.two = await add(ctl(ids.todo, 'add-card'), 'card', 'Two')
    ids.three = await add(ctl(ids.todo, 'add-card'), 'card', 'Three')
    await see(page, 'names', ['card', ids.todo], ['One', 'Two', 'Three'], 'add-card adds three cards to the list, in order')
    t.eq(await wb(page, 'texts', 'num', ids.todo), ['#1', '#2', '#3'], 'cards show their numbers')
    t.eq(await wb(page, 'names', 'card', ids.doing), [], 'the other list stays empty')
    ids.stepA = await add(ctl(ids.one, 'add-check'), 'check', 'Step A')
    ids.stepB = await add(ctl(ids.one, 'add-check'), 'check', 'Step B')
    await see(page, 'names', ['check', ids.one], ['Step A', 'Step B'], 'add-check adds checklist items to the card')
    t.eq(await log(), ['local:Add board', 'local:Add list', 'local:Add list', 'local:Add card', 'local:Add card', 'local:Add card', 'local:Add check', 'local:Add check'], 'each add is one local transaction with a readable label')
    const ok = await inStore((i) => {
      const s = window.planfile.store
      return [s.get(i.alpha).type, s.get(i.todo).board === i.alpha, s.get(i.one).list === i.todo, s.get(i.stepA).card === i.one]
    }, ids)
    t.eq(ok, ['board', true, true, true], 'data-id is the record id, and each record hangs under the node it was added to')
  })

  await scenario('tree: rename', async () => {
    await ctl(ids.two, 'rename').click()
    t.eq([await input().inputValue(), await wb(page, 'focus')], ['Two', 'name-input'], 'rename opens the inline input with the current title, focused')
    await page.keyboard.type('Second') // the old text is selected, so typing replaces it
    await page.keyboard.press('Enter')
    await see(page, 'names', ['card', ids.todo], ['One', 'Second', 'Three'], 'rename (card): Enter commits the new title')
    await enter(ctl(ids.alpha, 'rename'), 'Alpha board')
    await see(page, 'names', ['board'], ['Alpha board'], 'rename (board)')
    await enter(ctl(ids.doing, 'rename'), 'In progress')
    await see(page, 'names', ['list', ids.alpha], ['Todo', 'In progress'], 'rename (list)')
    await enter(ctl(ids.stepA, 'rename'), 'First step')
    await see(page, 'names', ['check', ids.one], ['First step', 'Step B'], 'rename (checklist item)')
    await enter(ctl(ids.one, 'rename'), 'Changed my mind', 'Escape')
    await see(page, 'count', ['name-input'], 0, 'rename: Escape closes the input')
    t.eq(await wb(page, 'names', 'card', ids.todo), ['One', 'Second', 'Three'], 'rename: Escape changes nothing')
    t.eq(await log(), ['local:Rename card', 'local:Rename board', 'local:Rename list', 'local:Rename check'], 'each rename is one transaction, labelled with what it renamed')
  })

  await scenario('tree: done, move', async () => {
    t.eq([await wb(page, 'attr', ids.one, 'data-done'), await wb(page, 'texts', 'done-mark', ids.one)], ['false', ['[ ]', '[ ]', '[ ]']], 'a card and its checklist items start not done')
    await ctl(ids.one, 'toggle-done').click()
    await see(page, 'attr', [ids.one, 'data-done'], 'true', 'toggle-done marks the card done')
    t.eq((await wb(page, 'texts', 'done-mark', ids.one))[0], '[x]', 'a done card shows its done mark')
    const card = await inStore((id) => {
      const s = window.planfile.store
      return [s.value(s.get(id), 'done'), typeof s.value(s.get(id), 'doneAt')]
    }, ids.one)
    t.eq(card, [true, 'string'], 'toggle-done sets done and doneAt on the card record')
    await ctl(ids.stepA, 'toggle-done').click()
    await see(page, 'attr', [ids.stepA, 'data-done'], 'true', 'toggle-done marks a checklist item done')
    await ctl(ids.stepA, 'toggle-done').click()
    await see(page, 'attr', [ids.stepA, 'data-done'], 'false', 'toggle-done again clears it')
    t.eq(await log(), ['local:Mark card done', 'local:Mark check done', 'local:Unmark check done'], 'toggling is one transaction each')

    t.ok((await ctl(ids.one, 'up').isDisabled()) && (await ctl(ids.three, 'down').isDisabled()), 'up is disabled on the first sibling and down on the last')
    await ctl(ids.one, 'down').click()
    await see(page, 'names', ['card', ids.todo], ['Second', 'One', 'Three'], 'down moves a card one place down')
    await ctl(ids.three, 'up').click()
    await see(page, 'names', ['card', ids.todo], ['Second', 'Three', 'One'], 'up moves a card one place up')
    await ctl(ids.doing, 'up').click()
    await see(page, 'names', ['list', ids.alpha], ['In progress', 'Todo'], 'up moves a list')
    await ctl(ids.doing, 'down').click()
    await see(page, 'names', ['list', ids.alpha], ['Todo', 'In progress'], 'down moves a list')
    await ctl(ids.stepB, 'up').click()
    await see(page, 'names', ['check', ids.one], ['Step B', 'First step'], 'up moves a checklist item')
    ids.beta = await add(T('add-board'), 'board', 'Beta')
    await ctl(ids.beta, 'up').click()
    await see(page, 'names', ['board'], ['Beta', 'Alpha board'], 'up moves a board')
    await ctl(ids.beta, 'down').click()
    await see(page, 'names', ['board'], ['Alpha board', 'Beta'], 'down moves a board')
    t.eq(await log(), ['local:Move card down', 'local:Move card up', 'local:Move list up', 'local:Move list down', 'local:Move check up', 'local:Add board', 'local:Move board up', 'local:Move board down'], 'each move is one transaction')
    const order = await inStore((i) => {
      const s = window.planfile.store
      return s.children(i.todo, 'card').map((c) => c.title)
    }, ids)
    t.eq(await wb(page, 'names', 'card', ids.todo), order, 'the tree shows the cards in store order')

    const select = ctl(ids.three, 'move-list')
    t.eq(await select.locator('option').allTextContents(), ['move to…', 'In progress'], "move-list offers the board's other lists")
    await select.selectOption({ label: 'In progress' })
    await see(page, 'names', ['card', ids.doing], ['Three'], 'move-list moves the card to the chosen list')
    t.eq(await wb(page, 'names', 'card', ids.todo), ['Second', 'One'], 'the card left its old list')
    t.eq(await log(), ['local:Move card to another list'], 'moving to another list is one transaction')
  })

  await scenario('delete, undo and redo, keys', async () => {
    await ctl(ids.three, 'delete').click()
    await see(page, 'names', ['card', ids.doing], [], 'delete removes the card')
    t.eq(await wb(page, 'disabled', ['btn-undo', 'btn-redo']), ['btn-redo'], 'undo is enabled after a change, redo is not')
    await T('btn-undo').click()
    await see(page, 'names', ['card', ids.doing], ['Three'], 'btn-undo brings the card back')
    t.eq(await wb(page, 'disabled', ['btn-undo', 'btn-redo']), [], 'after an undo, redo is enabled as well')
    await T('btn-redo').click()
    await see(page, 'names', ['card', ids.doing], [], 'btn-redo deletes it again')
    await page.keyboard.press('Control+z')
    await see(page, 'names', ['card', ids.doing], ['Three'], 'Ctrl+Z undoes')
    await page.keyboard.press('Control+Shift+z')
    await see(page, 'names', ['card', ids.doing], [], 'Ctrl+Shift+Z redoes')
    await page.keyboard.press('Control+z')
    await see(page, 'names', ['card', ids.doing], ['Three'], 'Ctrl+Z undoes again')
    await page.keyboard.press('Control+y')
    await see(page, 'names', ['card', ids.doing], [], 'Ctrl+Y redoes')
    await page.keyboard.press('Control+z')
    await see(page, 'names', ['card', ids.doing], ['Three'], 'the card is back for the rest of the test')
    t.eq(await log(), ['local:Delete card', 'undo:Delete card', 'redo:Delete card', 'undo:Delete card', 'redo:Delete card', 'undo:Delete card', 'redo:Delete card', 'undo:Delete card'], 'buttons and keys each ran exactly one undo or redo')

    await ctl(ids.doing, 'delete').click()
    await see(page, 'names', ['list', ids.alpha], ['Todo'], 'delete removes a list')
    t.eq(await wb(page, 'idOf', 'card', 'Three'), null, 'and the cards in it')
    await T('btn-undo').click()
    await see(page, 'names', ['card', ids.doing], ['Three'], 'one undo restores the list and its card')
    await ctl(ids.stepB, 'delete').click()
    await see(page, 'names', ['check', ids.one], ['First step'], 'delete removes a checklist item')
    await ctl(ids.beta, 'delete').click()
    await see(page, 'names', ['board'], ['Alpha board'], 'delete removes a board')
    t.eq(await log(), ['local:Delete list', 'undo:Delete list', 'local:Delete check', 'local:Delete board'], 'each delete is one transaction')

    // in a text input the keys belong to the input
    await ctl(ids.one, 'rename').click()
    await input().fill('typed, not committed')
    const before = await inStore(() => window.planfile.store.version)
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+y')
    await page.keyboard.press('Control+Shift+z')
    await page.waitForTimeout(150)
    t.eq([await inStore(() => window.planfile.store.version), await wb(page, 'count', 'name-input')], [before, 1], 'Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z leave the store alone while the focus is in a text input')

    // a change from elsewhere re-renders the tree under an open input
    await input().fill('Half typed')
    await inStore(() => {
      window.planfile.store.tx('From outside', (tx) => tx.create('board', { name: 'From outside' }))
    })
    await see(page, 'names', ['board'], ['Alpha board', 'From outside'], 'a change made outside the workbench is rendered')
    t.eq([await wb(page, 'count', 'name-input'), await input().inputValue(), await wb(page, 'focus')], [1, 'Half typed', 'name-input'], 'an open inline input survives the re-render with its text and the focus')
    await input().press('Escape')
    await see(page, 'count', ['name-input'], 0, 'and Escape still closes it')
    await log()
  })

  await scenario('raw view and messages', async () => {
    await ctl(ids.one, 'raw').click()
    await until(page, (id) => window.__wb.text('raw-json').includes(id), ids.one)
    const raw = JSON.parse(await wb(page, 'text', 'raw-json'))
    t.eq([raw.id, raw.type, raw.title, raw.done], [ids.one, 'card', 'One', true], "raw shows the record's JSON in the raw panel")
    t.eq(await page.locator(q('raw') + ' ' + q('raw-json')).count(), 1, 'the JSON sits inside the raw panel')
    await T('raw-id').fill('ws')
    await T('raw-id').press('Enter')
    await until(page, () => window.__wb.text('raw-json').includes('"workspace"'))
    t.eq(JSON.parse(await wb(page, 'text', 'raw-json')).id, 'ws', 'the raw view shows any record by id')

    // a failing action: a card needs a title (E_REQUIRED), thrown synchronously by store.tx
    await enter(ctl(ids.one, 'rename'), '')
    const failed = await message(page, 'error', 'E_REQUIRED')
    t.ok(failed[0] === 'error' && failed[1].includes('Rename card') && failed[1].includes('E_REQUIRED') && failed[1].includes('title'), 'a failed action shows what failed, the error code and the message', JSON.stringify(failed))
    t.eq([await wb(page, 'count', 'name-input'), await input().inputValue()], [1, ''], 'the input stays open after a failure, so the name can be put right')
    await input().press('Escape')
    await see(page, 'names', ['card', ids.todo], ['Second', 'One'], 'and the failed rename changed nothing')
    await enter(ctl(ids.todo, 'add-card'), '')
    const again = await message(page, 'error', 'Add card')
    t.ok(again[1].includes('E_REQUIRED'), 'adding a card without a title fails the same way', JSON.stringify(again))
    await input().press('Escape')
    t.eq(await log(), [], 'a failed action changes nothing and emits nothing')
    await enter(ctl(ids.two, 'rename'), 'Second card')
    t.eq(await message(page, 'ok', 'Rename card'), ['ok', 'Rename card: done'], 'the next success replaces the error')
    await log()
  })

  await scenario('link, dirty and saved, Ctrl+S', async () => {
    await page.evaluate(async ([name, text]) => {
      await window.__t.seed(name, text)
      await window.__t.link(name)
    }, [FILE, html])
    await see(page, 'text', ['status-state'], 'linked', 'after linking, status-state says linked')
    t.eq(await wb(page, 'text', 'status-file'), FILE, 'status-file shows the file name')
    await until(page, () => window.__wb.text('status-dirty').startsWith('saved '))
    const savedText = await wb(page, 'text', 'status-dirty')
    t.ok(/^saved .*\d/.test(savedText), 'status-dirty shows "saved <time>" once the link has saved', savedText)
    const boards = () => page.evaluate(async (name) => window.__t.dataOf(await window.__t.read(name)).records.filter((r) => r.type === 'board' && !r.deleted).map((r) => r.name).sort(), FILE)
    t.eq(await boards(), ['Alpha board', 'From outside'], 'the linked file holds what was made through the workbench')
    t.eq(await wb(page, 'disabled', ['btn-overwrite', 'btn-update-app', 'btn-reconnect']), ['btn-reconnect'], 'linked: overwrite and update-app are enabled, reconnect is not')

    // dirty, then saved, as the autosave goes by
    await page.evaluate(() => {
      const el = document.querySelector('[data-test="status-dirty"]')
      window.__dirty = []
      new MutationObserver(() => window.__dirty.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true })
    })
    ids.four = await add(ctl(ids.todo, 'add-card'), 'card', 'Four')
    await page.evaluate(() => window.__t.saved())
    await until(page, () => window.__wb.text('status-dirty').startsWith('saved '))
    const seen = await page.evaluate(() => window.__dirty)
    t.ok(seen.some((x) => x.startsWith('dirty')) && seen.length > 0 && seen[seen.length - 1].startsWith('saved '), 'status-dirty goes from dirty to "saved <time>" around an autosave', JSON.stringify(seen))
    const titles = () => page.evaluate(async (name) => window.__t.dataOf(await window.__t.read(name)).records.filter((r) => r.type === 'card').map((r) => r.title), FILE)
    t.ok((await titles()).includes('Four'), 'the autosave wrote the new card into the file')

    // Ctrl+S
    await page.evaluate(() => {
      window.__keys = []
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.key.toLowerCase() === 's') window.__keys.push(e.defaultPrevented)
      })
    })
    await enter(ctl(ids.four, 'rename'), 'Four again')
    await page.keyboard.press('Control+s')
    const byKey = await message(page, 'ok', 'Save now')
    t.ok(byKey[0] === 'ok' && byKey[1].startsWith('Save now: '), 'Ctrl+S runs Save now and the message says how it ended', JSON.stringify(byKey))
    const dirtyAfter = await page.evaluate(() => window.planfile.file.status.dirty)
    t.ok((await titles()).includes('Four again') && dirtyAfter === false, 'Ctrl+S: the file holds the change and nothing is dirty')
    t.eq(await page.evaluate(() => window.__keys), [true], "Ctrl+S is preventDefault-ed, so the browser's own save dialog stays away")

    await enter(ctl(ids.four, 'rename'), 'Four')
    await message(page, 'ok', 'Rename card')
    await T('btn-save').click()
    const byButton = await message(page, 'ok', 'Save now')
    t.ok(byButton[0] === 'ok' && byButton[1].startsWith('Save now: '), 'btn-save runs Save now', JSON.stringify(byButton))
    t.ok((await titles()).includes('Four') && !(await titles()).includes('Four again'), 'btn-save: the file holds the change')
    await log()
  })

  await scenario('download', async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), T('btn-download').click()])
    const text = fs.readFileSync(await download.path(), 'utf8')
    t.ok(/\.html$/.test(download.suggestedFilename()), 'btn-download starts a download of an .html file', download.suggestedFilename())
    t.ok(text.startsWith('<!DOCTYPE html>') && text.includes(' id="planfile-data"'), 'the download is a Planfile file')
    b.server.put('/wb-copy.html', text)
    const ctx2 = await b.newContext()
    const copy = await open(ctx2, '/wb-copy.html')
    await see(copy, 'names', ['board'], await wb(page, 'names', 'board'), 'the downloaded text boots and shows the same boards')
    t.eq(await wb(copy, 'names', 'card'), await wb(page, 'names', 'card'), 'and the same cards')
    t.eq(await wb(copy, 'names', 'check'), await wb(page, 'names', 'check'), 'and the same checklist items')
    t.eq(await wb(copy, 'text', 'status-state'), 'unlinked', 'the copy starts unlinked')
    t.eq(copy.errors, [], 'the downloaded copy boots without errors')
  })

  await scenario('conflict journal', async () => {
    t.eq(await wb(page, 'count', 'journal-entry'), 0, 'the journal panel starts empty')
    // A hand edit (header and stamps untouched) lands in the file right after a local edit of the same field.
    const conflict = async (hand, local) => {
      await page.evaluate(() => window.__t.saved())
      const now = await inStore((id) => window.planfile.store.get(id).title, ids.one)
      const text = await page.evaluate((name) => window.__t.read(name), FILE)
      const edited = text.replace('"title":' + JSON.stringify(now), '"title":' + JSON.stringify(hand))
      if (edited === text) throw new Error('the file does not hold the title ' + now)
      await page.evaluate(([name, next]) => {
        let fired = false
        window.planfile.on('change', (e) => {
          if (fired || e.origin !== 'local') return
          fired = true
          window.__t.write(name, next)
        })
      }, [FILE, edited])
      await enter(ctl(ids.one, 'rename'), local)
    }
    await conflict('Hand edit', 'Local edit')
    await see(page, 'count', ['journal-entry'], 1, 'a conflicting outside edit adds an entry to the journal panel')
    await see(page, 'idOf', ['card', 'Hand edit'], ids.one, 'the tree shows the value that won')
    const first = await T('journal-entry').first().innerText()
    t.ok(first.includes(ids.one + '.title') && (await wb(page, 'texts', 'kept'))[0] === '"Hand edit"' && (await wb(page, 'texts', 'discarded'))[0] === '"Local edit"', 'the entry names the record, the field, what was kept and what was discarded', first)
    await conflict('Hand two', 'Local two')
    await see(page, 'count', ['journal-entry'], 2, 'a second conflict adds a second entry')
    t.eq(await wb(page, 'texts', 'discarded'), ['"Local two"', '"Local edit"'], 'the journal lists the newest entry first')
    t.eq(await page.evaluate(() => window.planfile.journal.length), 2, 'the panel shows planfile.journal')
    t.eq(await page.locator(q('journal') + ' ' + q('journal-entry')).count(), 2, 'the entries sit inside the journal panel')
    await log()
  })

  await scenario('snapshots', async () => {
    await page.evaluate(() => window.__t.saved())
    t.eq(await wb(page, 'hidden', 'snapshots'), true, 'the snapshots panel starts closed')
    await T('btn-snapshots').click()
    await until(page, () => window.__wb.count('snapshot') > 0)
    const listed = await page.evaluate(async () => (await window.planfile.file.snapshots()).length)
    t.ok(listed > 0 && (await wb(page, 'count', 'snapshot')) === listed, 'btn-snapshots opens a panel that lists file.snapshots()', 'file.snapshots(): ' + listed + ', rows: ' + (await wb(page, 'count', 'snapshot')))
    t.eq([await wb(page, 'hidden', 'snapshots'), await wb(page, 'count', 'snapshot-restore')], [false, listed], 'each row has a restore button')
    const before = await wb(page, 'names', 'card')
    t.ok(before.includes('Four'), 'the card added after the first save is in the tree', JSON.stringify(before))
    await T('snapshot').last().locator(q('snapshot-restore')).click() // the oldest: taken at the first save
    await until(page, () => !window.__wb.names('card').includes('Four'))
    const restored = await wb(page, 'names', 'card')
    t.ok(!restored.includes('Four') && restored.includes('One'), 'snapshot-restore returns the records to the snapshot', JSON.stringify(restored))
    t.eq((await log()).filter((x) => x.startsWith('local:')), ['local:Restore snapshot'], 'restoring is one local transaction')
    await T('btn-undo').click()
    await see(page, 'names', ['card'], before, 'and one undo takes it back')
    await T('btn-snapshots').click()
    await see(page, 'hidden', ['snapshots'], true, 'btn-snapshots closes the panel again')
  })

  // =================================================================================================================
  // Problems: a quarantined record and an orphan card.
  // =================================================================================================================
  await scenario('problems', async () => {
    b.server.put('/wb-problems.html', fixtureFile(SCHEMA, [BOARD, LIST, CARD, ORPHAN, BROKEN]))
    const p = await open(await b.newContext(), '/wb-problems.html')
    const d = drive(p)
    t.eq([await wb(p, 'count', 'quarantine'), await wb(p, 'count', 'orphan')], [1, 1], 'the problems panel lists the quarantined record and the orphan')
    const row = await d.T('quarantine').first().innerText()
    const reason = (await wb(p, 'texts', 'reason'))[0]
    t.ok(row.includes('c_bad') && reason === (await p.evaluate(() => window.planfile.store.problems[0].reason)) && reason.length > 3, 'a quarantine entry shows its id and its reason', row)
    t.eq(await p.locator(q('problems') + ' ' + q('orphan')).getAttribute('data-id'), 'c_lost', 'an orphan row carries the record id')
    t.eq(await wb(p, 'names', 'card'), ['Fine'], 'neither of them is in the tree')
    await p.locator(q('problems') + ' ' + q('orphan') + ' ' + q('raw')).click()
    await until(p, () => window.__wb.text('raw-json').includes('c_lost'))
    t.eq(JSON.parse(await wb(p, 'text', 'raw-json')).list, 'l_gone', "raw on an orphan shows the record with its dangling ref")
    await d.T('adopt-orphans').click()
    await see(p, 'count', ['orphan'], 0, 'adopt-orphans leaves no orphan in the panel')
    await see(p, 'names', ['list'], ['Inbox', 'Recovered'], 'adopt-orphans makes a list named Recovered')
    const home = await wb(p, 'idOf', 'list', 'Recovered')
    t.eq(await wb(p, 'names', 'card', home), ['Lost card'], 'and the orphan card is in it')
    t.eq(await wb(p, 'message'), ['ok', 'Adopt orphans: 1'], 'the message says how many were adopted')
    t.eq([await wb(p, 'count', 'quarantine'), await d.T('adopt-orphans').isDisabled()], [1, true], 'the quarantine stays; adopt-orphans is disabled with no orphan left')
  })

  // =================================================================================================================
  // Read-only: the data's schema is newer than the app.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/wb-newer.html', fixtureFile(SCHEMA + 1, [BOARD, LIST, CARD, ORPHAN]))
    const p = await open(await b.newContext(), '/wb-newer.html')
    const d = drive(p)
    t.eq(await wb(p, 'text', 'status-state'), 'readonly-newer', 'status-state says readonly-newer')
    t.ok((await d.T('notice-readonly').innerText()).includes('Read-only'), 'read-only mode shows a clear notice')
    t.eq([await wb(p, 'names', 'board'), await wb(p, 'names', 'list'), await wb(p, 'names', 'card')], [['Board'], ['Inbox'], ['Fine']], 'the tree is still rendered')
    t.eq(await p.evaluate((names) => names.filter((n) => document.querySelector('[data-test="' + n + '"]')), EDIT_CONTROLS), [], 'read-only mode renders no edit control')
    t.eq(await wb(p, 'disabled', BUTTONS), BUTTONS.filter((n) => n !== 'btn-snapshots'), 'every button that would change or write something is disabled')
    await d.ctl('c_ok', 'raw').click()
    await until(p, () => window.__wb.text('raw-json').includes('c_ok'))
    t.eq(JSON.parse(await wb(p, 'text', 'raw-json')).title, 'Fine', 'the raw view still works')
    await p.keyboard.press('Control+z')
    await p.keyboard.press('Control+s')
    const refused = await message(p, 'error', 'E_READONLY')
    t.ok(refused[0] === 'error' && refused[1].includes('Save now'), 'Ctrl+S in read-only mode says E_READONLY instead of failing silently', JSON.stringify(refused))
  })

  await scenario('read-only while running', async () => {
    // W4: the linked file gets a newer schema from outside. That arrives as a status, with no change event.
    b.server.put('/wb-w4.html', html)
    const p = await open(await b.newContext(), '/wb-w4.html')
    const d = drive(p)
    await p.evaluate(async ([name, text]) => {
      await window.__t.seed(name, text)
      await window.__t.link(name)
    }, ['wb-w4.html', html])
    const kept = await d.add(d.T('add-board'), 'board', 'Kept')
    await d.add(d.ctl(kept, 'add-list'), 'list', 'Inbox')
    await p.evaluate(() => window.__t.saved())
    await d.ctl(kept, 'rename').click() // an inline input is open when the file turns newer
    t.ok((await wb(p, 'count', 'rename')) > 0 && (await wb(p, 'count', 'name-input')) === 1, 'linked and writable: the tree has its edit controls and an open input')
    const text = await p.evaluate((name) => window.__t.read(name), 'wb-w4.html')
    const head = '"format":"planfile","schema":' + SCHEMA + ','
    const newer = text.replace(head, '"format":"planfile","schema":' + (SCHEMA + 1) + ', ')
    if (newer === text) throw new Error('the file does not start its data with ' + head)
    await p.evaluate(([name, next]) => window.__t.write(name, next), ['wb-w4.html', newer])
    await see(p, 'text', ['status-state'], 'readonly-newer', 'a file that turns newer on disk: status-state says readonly-newer')
    await until(p, () => window.__wb.count('rename') === 0)
    t.eq(await p.evaluate((names) => names.filter((n) => document.querySelector('[data-test="' + n + '"]')), EDIT_CONTROLS), [], 'the tree is rebuilt without edit controls, and the open input is closed')
    t.eq([await wb(p, 'names', 'board'), await wb(p, 'names', 'list'), await wb(p, 'count', 'notice-readonly')], [['Kept'], ['Inbox'], 1], 'the tree still shows the workspace, under the read-only notice')
    t.ok((await wb(p, 'texts', 'notice-event')).some((x) => x.includes('Reload required')), 'and the workbench asks for a reload')
    t.eq(await wb(p, 'disabled', BUTTONS), BUTTONS.filter((n) => n !== 'btn-snapshots' && n !== 'btn-download'), 'only the snapshots panel and Download copy are left enabled')
  })

  // =================================================================================================================
  // Limits: 50 boards, 200 cards of a list, 500 cards in all.
  // =================================================================================================================
  await scenario('render limits', async () => {
    let ms = 1800000000000
    let seed = 11
    const now = () => ms++
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const big = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'wbig' }), now, rand })
    big.tx('fill', (tx) => {
      for (let i = 0; i < 55; i++) {
        const board = tx.create('board', { name: 'Board ' + i })
        if (i > 0) continue
        for (const name of ['A', 'B', 'C']) {
          const list = tx.create('list', { board, name })
          for (let c = 0; c < 230; c++) tx.create('card', { list, title: name + c })
        }
      }
    })
    b.server.put('/wb-big.html', fileWith(html, serializeData(big.data())))
    const p = await open(await b.newContext(), '/wb-big.html')
    t.eq(await wb(p, 'count', 'board'), 50, 'no more than 50 boards are rendered')
    const lists = ['A', 'B', 'C'].map((name) => big.list('list').find((l) => l.name === name).id)
    const shown = []
    for (const id of lists) shown.push((await wb(p, 'names', 'card', id)).length)
    t.eq(shown, [200, 200, 100], 'no more than 200 cards of a list and 500 cards in all are rendered')
    t.eq(await wb(p, 'texts', 'more'), ['… 30 more', '… 30 more', '… 130 more', '… 5 more'], 'a line says how many are left out')
    t.eq((await wb(p, 'names', 'card', lists[0])).slice(0, 3), ['A0', 'A1', 'A2'], 'the cards that are rendered are the first ones')
  })

  // =================================================================================================================
  // Reconnect: a remembered handle that needs a click (a fake handle through the seam of spec 10.1).
  // =================================================================================================================
  await scenario('reconnect', async () => {
    b.server.put('/wb-perm.html', html)
    const seam =
      '(' + installReaders.toString() + ')();' +
      'window.__fake = window.__makeFakeHandle("wb-perm.html", ' + JSON.stringify(html) + ', { permission: "prompt" });' +
      'window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };'
    const p = await open(await b.newContext(), '/wb-perm.html', seam)
    const d = drive(p)
    t.eq([await wb(p, 'text', 'status-state'), await wb(p, 'text', 'status-file')], ['needs-permission', 'wb-perm.html'], 'a remembered file that needs a click: needs-permission, with its name')
    t.eq(await wb(p, 'disabled', ['btn-reconnect']), [], 'btn-reconnect is enabled in needs-permission')
    await p.evaluate(() => {
      window.__fake.onRequest = () => {
        throw new DOMException('the browser said no', 'NotAllowedError')
      }
    })
    await d.T('btn-reconnect').click()
    const refused = await message(p, 'error', 'Reconnect')
    t.ok(refused[1].includes('NotAllowedError') && refused[1].includes('the browser said no'), 'a rejected promise shows its error name and message in the message area', JSON.stringify(refused))
    t.eq(await wb(p, 'text', 'status-state'), 'needs-permission', 'and the state is unchanged')
    await p.evaluate(() => {
      window.__fake.onRequest = () => 'granted'
    })
    await d.T('btn-reconnect').click()
    await see(p, 'text', ['status-state'], 'linked', 'btn-reconnect asks for permission and links the file')
    t.eq([await wb(p, 'disabled', ['btn-reconnect']), await p.evaluate(() => window.__fake.calls.requestPermission)], [['btn-reconnect'], 2], 'each click asked once; linked, the button is disabled again')
  })

  // =================================================================================================================
  // The buttons that open a picker, with the pickers replaced by functions that hand back origin-private handles.
  // =================================================================================================================
  await scenario('picker buttons', async () => {
    const p = await open(await b.newContext(), '/' + FILE)
    const d = drive(p)
    await p.evaluate(async ([name, text]) => {
      await window.__t.seed(name, text)
      window.__picks = []
      window.__next = { open: name, save: null }
      window.showOpenFilePicker = async () => {
        window.__picks.push('open')
        if (window.__next.open === null) throw new DOMException('The user aborted a request.', 'AbortError')
        return [await window.__t.handle(window.__next.open)]
      }
      window.showSaveFilePicker = async () => {
        window.__picks.push('save')
        return window.__t.handle(window.__next.save)
      }
    }, [FILE, html])
    const next = (kind, name) => p.evaluate(([k, n]) => {
      window.__next[k] = n
    }, [kind, name])
    const fileData = (name) => p.evaluate(async (n) => window.__t.dataOf(await window.__t.read(n)), name)
    const boardsIn = async (name) => (await fileData(name)).records.filter((r) => r.type === 'board' && !r.deleted).map((r) => r.name).sort()
    const buildIn = (name) => p.evaluate(async (n) => (/name="planfile-build" content="([^"]*)"/.exec(await window.__t.read(n)) || [])[1], name)
    const build = await p.evaluate(() => window.planfile.build)

    await next('open', null)
    await d.T('btn-link').click()
    t.eq(await message(p, 'ok', 'Link file'), ['ok', 'Link file: cancelled'], 'a picker that is closed is not reported as an error')
    await next('open', FILE)
    await d.T('btn-link').click()
    await see(p, 'text', ['status-state'], 'linked', 'btn-link picks a file and links it')
    t.eq(await wb(p, 'text', 'status-file'), FILE, 'btn-link: status-file shows the picked file')
    await d.add(d.T('add-board'), 'board', 'Gamma')
    await p.evaluate(() => window.__t.saved())

    await next('save', 'copy.html')
    await d.T('btn-save-as').click()
    await see(p, 'text', ['status-file'], 'copy.html', 'btn-save-as writes another file and links to it')
    t.eq(await boardsIn('copy.html'), ['Gamma'], 'btn-save-as: the new file holds the workspace')

    // another copy of this workspace, with one more board
    const other = await fileData('copy.html')
    other.records.push({ id: 'b_wbmerged', type: 'board', name: 'Merged in', pos: 'zz', c: other.hlc })
    await p.evaluate(([name, text]) => window.__t.seed(name, text), ['other.html', fileWith(html, JSON.stringify(other))])
    await next('open', 'other.html')
    await d.T('btn-merge').click()
    await see(p, 'names', ['board'], ['Gamma', 'Merged in'], 'btn-merge merges the picked file into the workspace')
    t.eq((await wb(p, 'message'))[0], 'ok', 'btn-merge reports what the merge did')
    await p.evaluate(() => window.__t.seed('junk.html', 'not a workspace at all'))
    await next('open', 'junk.html')
    await d.T('btn-merge').click()
    const junk = await message(p, 'error', 'Merge another file')
    t.ok(junk[1].includes('E_NOT_PLANFILE'), 'btn-merge with a file that is no workspace: the rejection shows its code in the message area', JSON.stringify(junk))
    await p.evaluate(() => window.__t.saved())

    await p.evaluate(([name, text]) => window.__t.seed(name, text), ['next.html', distText('planfile-next.html')])
    await next('open', 'next.html')
    await d.T('btn-update-app').click()
    await until(p, () => window.__wb.texts('notice-event').some((x) => x.includes('Reload required')))
    t.ok((await wb(p, 'texts', 'notice-event')).some((x) => x.includes('Reload required')), 'btn-update-app replaces the app in the file and the workbench asks for a reload')
    t.ok(String(await buildIn('copy.html')).startsWith('9999.0.0+'), 'btn-update-app: the file now holds the picked app', String(await buildIn('copy.html')))
    t.eq(await boardsIn('copy.html'), ['Gamma', 'Merged in'], 'btn-update-app: the data is kept')

    await d.T('btn-overwrite').click()
    t.eq((await message(p, 'ok', 'Overwrite'))[0], 'ok', 'btn-overwrite runs file.overwrite()')
    t.eq([await buildIn('copy.html'), await boardsIn('copy.html')], [build, ['Gamma', 'Merged in']], 'btn-overwrite writes the running app and the data in memory over the file')

    // opt-force: an older app is refused unless the box is ticked
    await d.T('btn-update-app').click()
    await message(p, 'ok', 'Update app')
    t.ok(String(await buildIn('copy.html')).startsWith('9999.0.0+'), 'btn-update-app again: the file holds the newer app once more', String(await buildIn('copy.html')))
    await p.evaluate(([name, text]) => window.__t.seed(name, text), ['old.html', html])
    await next('open', 'old.html')
    await d.T('btn-update-app').click()
    const older = await message(p, 'error', 'Update app')
    t.ok(older[1].includes('E_OLDER_BUILD') && String(await buildIn('copy.html')).startsWith('9999.0.0+'), 'btn-update-app refuses an older build and says E_OLDER_BUILD', JSON.stringify(older))
    await d.T('opt-force').check()
    await d.T('btn-update-app').click()
    await message(p, 'ok', 'Update app')
    t.eq([await buildIn('copy.html'), await boardsIn('copy.html')], [build, ['Gamma', 'Merged in']], 'with opt-force ticked, btn-update-app puts the older app into the file')

    await d.T('btn-new').click()
    await next('save', 'fresh.html')
    t.eq(await wb(p, 'focus'), 'name-input', 'btn-new asks for a name with an inline input')
    await d.input().fill('Fresh start')
    await d.input().press('Enter')
    await see(p, 'text', ['status-file'], 'fresh.html', 'btn-new makes a new workspace file and switches to it')
    // (The status names the new file while the file engine is still at work; the input closes when that work has
    // ended, a moment later: what follows is read then.)
    await see(p, 'count', ['name-input'], 0, 'and the inline input closes when the workspace is made')
    t.eq([await wb(p, 'names', 'board'), await wb(p, 'count', 'name-input'), await p.evaluate(() => window.planfile.store.get('ws').name)], [[], 0, 'Fresh start'], 'the new workspace is empty and has the typed name')
    t.eq(await wb(p, 'disabled', ['btn-undo', 'btn-redo']), ['btn-undo', 'btn-redo'], 'another workspace: nothing to undo')

    await next('open', 'copy.html')
    await d.T('btn-open').click()
    await see(p, 'text', ['status-file'], 'copy.html', 'btn-open picks a file and opens it')
    await see(p, 'names', ['board'], ['Gamma', 'Merged in'], "btn-open: the tree shows the opened file's workspace")

    // opt-separate: the copy becomes a workspace of its own
    await d.T('opt-separate').check()
    await next('save', 'separate.html')
    await d.T('btn-save-as').click()
    await see(p, 'text', ['status-file'], 'separate.html', 'btn-save-as with opt-separate ticked links to the new file')
    const docs = [(await fileData('copy.html')).docId, (await fileData('separate.html')).docId]
    t.ok(docs[0] && docs[1] && docs[0] !== docs[1], 'opt-separate: the copy has a docId of its own', JSON.stringify(docs))
    t.eq(await boardsIn('separate.html'), ['Gamma', 'Merged in'], 'opt-separate: and the same boards')
    t.eq(await p.evaluate(() => window.__picks), ['open', 'open', 'save', 'open', 'open', 'open', 'open', 'open', 'open', 'save', 'open', 'save'], 'each click on a picker button asked the picker exactly once')
  })

  await scenario('no pickers', async () => {
    b.server.put('/wb-plain.html', html)
    const init = '(' + installReaders.toString() + ')(); window.showOpenFilePicker = undefined; window.showSaveFilePicker = undefined;'
    const p = await open(await b.newContext(), '/wb-plain.html', init)
    const d = drive(p)
    t.eq(await wb(p, 'text', 'status-state'), 'unsupported', 'without pickers the state is unsupported')
    t.eq(await wb(p, 'disabled', ['btn-link', 'btn-save-as', 'btn-open', 'btn-merge', 'btn-update-app', 'btn-download', 'btn-new']), ['btn-link', 'btn-save-as', 'btn-open', 'btn-merge', 'btn-update-app'], 'the picker buttons are disabled when the picker API is missing; download and new are not')
    await d.T('btn-new').click()
    await d.input().fill('Plain')
    const [download] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), d.input().press('Enter')])
    const text = fs.readFileSync(await download.path(), 'utf8')
    t.ok(text.includes('<title>Plain</title>') && download.suggestedFilename() === 'Plain.html', 'btn-new without a picker downloads the new workspace', download.suggestedFilename())
  })

  // =================================================================================================================
  // Drafts: edits made while unlinked come back after a reload as a draft to restore or discard.
  // =================================================================================================================
  await scenario('drafts', async () => {
    for (const [path, button] of [['/wb-draft-a.html', 'btn-restore-draft'], ['/wb-draft-b.html', 'btn-discard-draft']]) {
      b.server.put(path, html)
      const p = await open(await b.newContext(), path)
      const d = drive(p)
      t.eq(await wb(p, 'disabled', ['btn-restore-draft', 'btn-discard-draft']), ['btn-restore-draft', 'btn-discard-draft'], button + ': no draft, so both draft buttons are disabled')
      await d.add(d.T('add-board'), 'board', 'Drafted')
      await until(p, () => Object.keys(localStorage).some((k) => k.startsWith('planfile:draft:')), null, 4000)
      await p.reload()
      await p.waitForFunction(() => !!window.planfile && !!window.__wb)
      await p.evaluate(() => window.planfile.whenReady)
      await see(p, 'disabled', [['btn-restore-draft', 'btn-discard-draft']], [], button + ': after a reload the draft is found and both buttons are enabled')
      t.eq([await wb(p, 'count', 'notice-draft'), await wb(p, 'names', 'board')], [1, []], button + ': a notice says so, and nothing was restored unasked')
      await d.T(button).click()
      await see(p, 'disabled', [['btn-restore-draft', 'btn-discard-draft']], ['btn-restore-draft', 'btn-discard-draft'], button + ': afterwards the draft buttons are disabled again')
      await see(p, 'names', ['board'], button === 'btn-restore-draft' ? ['Drafted'] : [], button === 'btn-restore-draft' ? 'btn-restore-draft merges the draft into the workspace' : 'btn-discard-draft leaves the workspace as the file has it')
      t.eq(await wb(p, 'count', 'notice-draft'), 0, button + ': the notice is gone')
    }
  })

  for (const [path, p] of pages) {
    t.eq(p.errors, [], path + ': no console errors and no page errors throughout')
    t.eq(p.warnings, [], path + ': no workbench listener ever threw')
    t.eq(p.dialogs, [], path + ': no alert, confirm or prompt was ever shown')
  }
} catch (err) {
  t.ok(false, 'the workbench test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
