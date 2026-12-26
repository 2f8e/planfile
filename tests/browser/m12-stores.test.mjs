// M12, saving to S3 storage and Nextcloud (docs/DECISIONS.md 46), in the built file opened from disk, against the
// servers of tests/lib/stores.mjs. They listen on this computer, so CORS and the signatures are checked for real.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { backFromStore, distText, fileWith, launch, openApp, toStore } from '../lib/browser.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { NC, S3, startStores } from '../lib/stores.mjs'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'

const t = suite('m12-stores')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m12-'))
const plan = path.join(dir, 'plan.html')
fs.writeFileSync(plan, fileWith(distText(), serializeData(smallWorkspace(3))))
const NO_PICKERS = 'delete window.showOpenFilePicker; delete window.showSaveFilePicker;'
const q = (name) => '[data-test="' + name + '"]'
const b = await launch()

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
const has = (page, title) => page.evaluate((title) => window.planfile.store.list('card').some((c) => c.title === title), title)
const titles = (text) => parseDataText(extractDataText(text)).records.filter((r) => r.type === 'card').map((r) => r.title)
const error = async (page) => {
  await page.waitForSelector(q('fm-cloud-error') + ':not([hidden])', { timeout: 9000 })
  return page.textContent(q('fm-cloud-error'))
}
async function device() {
  const ctx = await b.newContext()
  return openApp(ctx, pathToFileURL(plan).href, { view: 'board', init: NO_PICKERS })
}
async function form(page, id, values, keep) {
  await toStore(page, id)
  for (const name of Object.keys(values)) await page.fill(q('fm-cloud-' + name), values[name])
  if (keep) await page.check(q('fm-cloud-keep'))
  await page.click(q('fm-cloud-begin'))
}

async function twoDevices(id) {
  const server = await startStores()
  const values = id === 's3' ? { address: server.s3, ...S3, bucket: S3.bucket + '/Pläne 2027' } : { address: server.nextcloud, ...NC }
  const name = id === 's3' ? 'S3: ' : 'Nextcloud: '
  const [one, two] = await Promise.all([device(), device()])

  await form(one, id, { ...values, secret: 'wrong' }, true)
  t.ok(/does not accept/.test(await error(one)), name + 'a wrong secret is told')
  t.ok(!(await one.evaluate(() => JSON.stringify(localStorage))).includes('wrong'), name + 'and not kept')
  await one.fill(q('fm-cloud-secret'), values.secret)
  await one.click(q('fm-cloud-begin'))
  await one.click(q('fm-cloud-create'))
  t.ok(await saved(one), name + 'this workspace becomes a new file there')
  t.eq(await backFromStore(one, id), 'This page saves there now', name + 'Settings is still open, and the row says that this page saves there')
  t.eq(server.files.size, 1, name + 'one file')

  await form(two, id, values, false)
  await two.click(q('fm-cloud-use'))
  t.ok(await saved(two), name + 'a second device uses the file from the list')
  await add(one, 'first')
  t.ok(await until(() => has(two, 'first')), name + 'a change arrives on the other device')
  await Promise.all([saved(one), saved(two)])
  await Promise.all([add(one, 'left'), add(two, 'right')])
  t.ok(await until(async () => (await has(one, 'right')) && (await has(two, 'left'))), name + 'two saves at the same time are merged')
  await Promise.all([saved(one), saved(two)])
  const [file] = server.files.values()
  t.eq(['first', 'left', 'right'].filter((x) => titles(file.text).includes(x)), ['first', 'left', 'right'], name + 'the file holds all of it')
  t.ok(!file.text.includes(values.secret), name + 'and not the secret')
  t.ok(server.log.filter((r) => r.method === 'PUT' && r.status < 300).slice(1).every((r) => r.match), name + 'no write after the first goes without If-Match')

  await Promise.all([one.reload(), two.reload()])
  await Promise.all([one, two].map((p) => p.evaluate(() => window.planfile.whenReady)))
  t.ok(await saved(one), name + 'with the secret kept, the page connects by itself after a reload')
  t.ok(await until(async () => (await status(two)).state === 'needs-permission'), name + 'without it, the page asks again')
  t.ok(!(await two.evaluate(() => JSON.stringify(localStorage))).includes(values.secret), name + 'nothing of it was kept')
  await two.click(q('file-chip'))
  await two.click(q('fm-allow'))
  t.ok(await until(() => two.evaluate(() => document.activeElement.getAttribute('data-test') === 'fm-cloud-secret')), name + 'the caret is in the field that is missing')
  await two.fill(q('fm-cloud-secret'), values.secret)
  await two.click(q('fm-cloud-begin'))
  t.ok((await saved(two)) && (await has(two, 'left')), name + 'and goes on in the same file')
  t.eq(await backFromStore(two, id), 'This page saves there now', name + 'back at the list of connections in Settings')
  t.eq([...one.errors, ...two.errors].filter((e) => !/Failed to load resource/.test(e)), [], name + 'no errors in the pages')
  await Promise.all([one.context().close(), two.context().close()])
  server.close()
}

async function refusals() {
  const server = await startStores()
  const values = { address: server.s3, ...S3 }
  const page = await device()
  server.opts.shut = true
  await form(page, 's3', values, false)
  t.ok(/CORS/.test(await error(page)), 'a bucket that does not let the page in: the CORS setting is named')
  server.opts.shut = false
  server.opts.careless = true
  await page.click(q('fm-cloud-begin'))
  await page.click(q('fm-cloud-create'))
  t.ok(/two devices save at the same time/.test(await error(page)), 'storage that takes no notice of If-Match is refused')
  t.ok((await status(page)).state !== 'linked', 'and not used')
  server.opts.careless = false
  await page.click(q('fm-cloud-create'))
  t.ok(await saved(page), 'once it does, it is')
  await page.context().close()
  server.close()
}

const run = async (what, fn) => {
  try {
    await fn()
  } catch (err) {
    t.ok(false, what + ' stopped: ' + err.message)
  }
}
await Promise.all([run('S3', () => twoDevices('s3')), run('Nextcloud', () => twoDevices('nextcloud')), run('refusals', refusals)])
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
