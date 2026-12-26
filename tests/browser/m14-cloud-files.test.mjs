// The files in a storage (docs/DECISIONS.md 56): a name for a new one, and deleting one that is no longer needed, by
// the form in Settings, for each of the four services.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { backFromStore, distText, fileWith, launch, openApp, toStore } from '../lib/browser.mjs'
import { fakeCloud } from '../lib/cloud.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { NC, S3, startStores } from '../lib/stores.mjs'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'

const t = suite('m14-cloud-files')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m14-'))
const plan = path.join(dir, 'plan.html')
fs.writeFileSync(plan, fileWith(distText(), serializeData(smallWorkspace(3))))
const other = JSON.parse(JSON.stringify(smallWorkspace(4)))
other.docId = 'w_another00001'
other.records.find((r) => r.type === 'workspace').name = 'Garden'
const OTHER = fileWith(distText(), serializeData(other))
const OTHER_CARDS = parseDataText(extractDataText(OTHER)).records.filter((r) => r.type === 'card' && !r.deleted).length
const NO_PICKERS = 'delete window.showOpenFilePicker; delete window.showSaveFilePicker;'
const b = await launch()
const q = (name) => '[data-test="' + name + '"]'
const until = async (fn, ms = 15000) => {
  for (const end = Date.now() + ms; ; ) {
    if (await fn()) return true
    if (Date.now() > end) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
const status = (page) => page.evaluate(() => window.planfile.file.status)
const saved = (page) => until(async () => { const s = await status(page); return s.state === 'linked' && !s.dirty && !s.saving })
const add = (page, title) => page.evaluate((title) => {
  const s = window.planfile.store
  s.tx('Add', (tx) => void tx.create('card', { list: s.list('list')[0].id, title }))
}, title)
const holds = (text, title) => parseDataText(extractDataText(text)).records.some((r) => r.type === 'card' && r.title === title)
const shown = (page, name) => page.waitForSelector(q(name), { state: 'visible', timeout: 9000 })
const said = async (page) => {
  await page.waitForSelector(q('fm-cloud-error') + ':not([hidden])', { timeout: 9000 })
  return page.textContent(q('fm-cloud-error'))
}
/** The rows of the list, once it is there: name → the buttons in it. */
async function rows(page) {
  await shown(page, 'fm-cloud-files')
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-test="fm-cloud-files"] li')].map((li) => [li.querySelector('.pf-fs-item-title').textContent, [...li.querySelectorAll('button')].map((x) => x.dataset.test.replace('fm-cloud-', '')).join()])))
}
const press = (page, file, name) => page.locator(q('fm-cloud-files') + ' li', { hasText: file }).locator(q(name)).click()

/** One storage, whichever it is: what is in it, and a device that is signed in and looks at the list. */
async function storage(id) {
  if (id === 'dropbox' || id === 'drive') {
    const cloud = await fakeCloud({ pending: 0 })
    const alive = () => [...cloud.files.values()].filter((f) => !f.trashed)
    const named = (name) => alive().find((f) => f.name === name)
    return {
      names: () => alive().map((f) => f.name).sort(),
      text: (name) => (named(name) ? cloud.text(named(name).id) : null),
      put: (name, text) => (named(name) ? cloud.save(named(name).id, text) : cloud.add(id, name, text)),
      opts: cloud.opts,
      async device(options) {
        const ctx = await b.newContext(options)
        await cloud.join(ctx)
        const page = await openApp(ctx, pathToFileURL(plan).href, { view: 'board', init: NO_PICKERS })
        await toStore(page, id)
        await page.fill(q('fm-cloud-key'), cloud.KEYS[id])
        if (id === 'drive') await page.fill(q('fm-cloud-secret'), cloud.KEYS.secret)
        await page.click(q('fm-cloud-begin'))
        if (id === 'dropbox') {
          await shown(page, 'fm-cloud-show')
          const [popup] = await Promise.all([ctx.waitForEvent('page'), page.click(q('fm-cloud-show'))])
          await popup.waitForLoadState()
          const address = popup.url()
          await popup.close()
          await page.fill(q('fm-cloud-paste'), cloud.allow(address))
          await page.click(q('fm-cloud-finish'))
        }
        await shown(page, 'fm-cloud-create')
        return page
      },
      close() {},
    }
  }
  const server = await startStores()
  const folder = id === 's3' ? '/' + S3.bucket + '/' : '/remote.php/dav/files/tester/'
  const values = id === 's3' ? { address: server.s3, ...S3 } : { address: server.nextcloud, ...NC }
  let n = 0
  return {
    names: () => [...server.files.keys()].map((p) => decodeURIComponent(p.slice(folder.length))).sort(),
    text: (name) => (server.files.get(folder + encodeURIComponent(name)) || { text: null }).text,
    put: (name, text) => void server.files.set(folder + encodeURIComponent(name), { text, tag: '"put' + ++n + '"', at: Date.now() }),
    opts: server.opts,
    log: server.log,
    async device(options) {
      const page = await openApp(await b.newContext(options), pathToFileURL(plan).href, { view: 'board', init: NO_PICKERS })
      await toStore(page, id)
      for (const name of Object.keys(values)) await page.fill(q('fm-cloud-' + name), values[name])
      await page.check(q('fm-cloud-keep'))
      await page.click(q('fm-cloud-begin'))
      await shown(page, 'fm-cloud-create')
      return page
    },
    close: server.close,
  }
}

async function names(id) {
  const n = id + ': '
  const there = await storage(id)
  there.put('Garden.html', OTHER)
  there.put('notes.html', '<html>something else</html>')
  const page = await there.device()
  await rows(page)

  t.ok((await page.inputValue(q('fm-cloud-name'))).length > 0, n + 'a name is proposed')
  await page.fill(q('fm-cloud-name'), '  ')
  await page.click(q('fm-cloud-create'))
  t.ok(/a name/.test(await said(page)), n + 'a new file needs one')
  await page.fill(q('fm-cloud-name'), 'garden')
  await page.click(q('fm-cloud-create'))
  t.ok(await until(async () => /already/.test(await said(page))), n + 'a name that is taken is refused, in capitals or not')
  t.eq([there.names(), there.text('Garden.html') === OTHER], [['Garden.html', 'notes.html'], true], n + 'and nothing was written')
  await page.fill(q('fm-cloud-name'), ' Work: 計画 / 2027.html ')
  await page.press(q('fm-cloud-name'), 'Enter')
  t.ok(await saved(page), n + 'Enter in the field makes the file')
  t.eq(there.names(), ['Garden.html', 'Work 計画 2027.html', 'notes.html'], n + 'with the name that was typed, less what a file name cannot hold')
  await backFromStore(page, id)

  await toStore(page, id)
  t.eq(await rows(page), { 'Garden.html': 'use,delete', 'Work 計画 2027.html': '', 'notes.html': 'use,delete' }, n + 'the file this page saves into can neither be used again nor deleted')
  await page.fill(q('fm-cloud-name'), 'Second')
  await page.click(q('fm-cloud-create'))
  await backFromStore(page, id)
  await saved(page)
  await add(page, 'only in the second')
  t.ok(await until(() => holds(there.text('Second.html'), 'only in the second')), n + 'saved under another name, the page goes on in the new file')
  t.ok(!holds(there.text('Work 計画 2027.html'), 'only in the second'), n + 'and the first stays as it was')
  await saved(page)

  // deleting
  await toStore(page, id)
  await rows(page)
  await press(page, 'Garden', 'fm-cloud-delete')
  await shown(page, 'fm-cloud-delete-go')
  const words = await page.textContent(q('fm-cloud-holds'))
  t.ok(words.includes('Garden') && words.includes(' ' + OTHER_CARDS + ' card'), n + 'before a file is deleted, the page says what it holds')
  await page.click(q('fm-cloud-spare'))
  await rows(page)
  t.ok(there.text('Garden.html') === OTHER, n + '"Keep it" keeps it')
  await press(page, 'Garden', 'fm-cloud-delete')
  await shown(page, 'fm-cloud-delete-go')
  there.put('Garden.html', OTHER.replace('</html>', '</html>\n'))
  await page.click(q('fm-cloud-delete-go'))
  t.ok(/changed in the meantime/.test(await said(page)) && !(await page.isVisible(q('fm-cloud-delete-go'))) && there.names().includes('Garden.html'), n + 'a file that somebody changed since is not deleted')
  await page.click(q('fm-cloud-spare'))
  await rows(page)
  await press(page, 'Garden', 'fm-cloud-delete')
  await page.click(q('fm-cloud-delete-go'))
  t.ok(await until(async () => !Object.keys(await rows(page)).includes('Garden.html')), n + 'deleted, it is gone from the list')
  t.eq(there.names(), ['Second.html', 'Work 計画 2027.html', 'notes.html'], n + 'and from the storage, and nothing else is')
  await press(page, 'Work', 'fm-cloud-delete')
  await shown(page, 'fm-cloud-delete-go')
  t.ok(/the workspace that this page shows/.test(await page.textContent(q('fm-cloud-holds'))), n + 'an older copy of this workspace is called that')
  await page.click(q('fm-cloud-delete-go'))
  await until(async () => !Object.keys(await rows(page)).includes('Work 計画 2027.html'))
  await press(page, 'notes', 'fm-cloud-delete')
  t.ok(/not a Planfile file/.test(await said(page)) && !(await page.isVisible(q('fm-cloud-delete-go'))), n + 'a file that is none of Planfile\u2019s is not deleted')
  const refused = await page.evaluate(async (id) => {
    const { cloud, server } = window.planfile.file
    const mine = (await cloud.list(id)).find((f) => f.used)
    const { rev } = await cloud.look(id, mine)
    return [server.at.cloud, await cloud.remove(id, { id: mine.id, rev }).then(() => 'deleted', (err) => err.code), await cloud.remove(id, { id: mine.id }).then(() => 'deleted', (err) => err.code)]
  }, id)
  t.eq([refused, there.names()], [[id, 'E_STATE', 'E_VALIDATION'], ['Second.html', 'notes.html']], n + 'the engine itself refuses to delete the file of this page')
  t.ok(await saved(page), n + 'which still saves')
  t.eq(page.errors.filter((e) => !/Failed to load resource/.test(e)), [], n + 'no errors in the page')
  await page.context().close()
  there.close()
}

/** Device two deletes the file that device one saves into. */
async function under(id, careless) {
  const n = id + (careless ? ' (careless)' : '') + ', deleted by another device: '
  const there = await storage(id)
  if (careless) there.opts.careless = true
  const one = await there.device()
  await one.fill(q('fm-cloud-name'), 'Shared')
  await one.click(q('fm-cloud-create'))
  if (careless) await one.click(q('fm-cloud-anyway'))
  t.ok(await saved(one), n + 'one saves there')
  await backFromStore(one, id)
  const two = await there.device()
  await rows(two)
  await press(two, 'Shared', 'fm-cloud-delete')
  await two.click(q('fm-cloud-delete-go'))
  t.ok(await until(() => there.names().length === 0), n + 'two deletes it')
  await add(one, 'written after that')
  t.ok(await until(async () => (await status(one)).state === 'error'), n + 'one is told')
  await one.waitForTimeout(2500)
  const now = await status(one)
  t.eq([now.state, now.error.code, now.dirty, there.names()], ['error', 'E_SERVER_GONE', true, []], n + 'it stays unsaved, and the file does not come back by itself')
  t.ok(await one.evaluate(() => window.planfile.store.list('card').some((c) => c.title === 'written after that')), n + 'the work is still in the page')
  await toStore(one, id)
  await shown(one, 'fm-cloud-create')
  await one.fill(q('fm-cloud-name'), 'Again')
  await one.click(q('fm-cloud-create'))
  t.ok((await saved(one)) && holds(there.text('Again.html'), 'written after that'), n + 'and can be saved as a new file')
  await Promise.all([one.context().close(), two.context().close()])
  there.close()
}

async function refusals() {
  for (const id of ['s3', 'nextcloud']) {
    const there = await storage(id)
    there.put('Garden.html', OTHER)
    there.opts.undeletable = true
    const page = await there.device({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
    await rows(page)
    const fits = () => page.evaluate(() => {
      const box = document.querySelector('[data-test="settings"]').parentNode
      const small = [...document.querySelectorAll('.pf-fm-step button, .pf-fm-step input')].filter((x) => x.offsetParent).map((x) => [x.dataset.test, Math.round(x.getBoundingClientRect().height)]).filter((x) => x[1] < 40)
      return [box.scrollWidth - box.clientWidth, small]
    })
    t.eq(await fits(), [0, []], id + ': the list fits into 320 px, and everything in it can be touched')
    t.ok(await page.evaluate(() => {
      const [use, del] = [...document.querySelectorAll('[data-test="fm-cloud-files"] li button')].map((x) => x.getBoundingClientRect())
      return use.top === del.top && use.right <= del.left
    }), id + ': the two buttons of a file are side by side')
    await press(page, 'Garden', 'fm-cloud-delete')
    await shown(page, 'fm-cloud-delete-go')
    t.eq(await fits(), [0, []], id + ': and so does the question')
    t.eq(await page.evaluate(() => document.activeElement.dataset.test), 'fm-cloud-spare', id + ': the focus is on "Keep it"')
    await page.click(q('fm-cloud-delete-go'))
    t.ok(/CORS.*DELETE/.test(await said(page)) && there.names().length === 1, id + ': a storage whose CORS setting leaves out DELETE: that is named')
    t.eq(there.log.filter((x) => x.method === 'PUT').length, 0, id + ': and looking into a file writes nothing')
    await page.context().close()
    there.close()
  }
}

const run = async (what, fn) => {
  try {
    await fn()
  } catch (err) {
    t.ok(false, what + ' stopped: ' + err.message)
  }
}
await Promise.all([...['dropbox', 'drive', 'nextcloud', 's3'].map((id) => run(id, () => names(id))), run('refusals', refusals)])
await Promise.all([run('s3 under', () => under('s3')), run('careless under', () => under('s3', true)), run('nextcloud under', () => under('nextcloud')), run('dropbox under', () => under('dropbox')), run('drive under', () => under('drive'))])
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
