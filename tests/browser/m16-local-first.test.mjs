// M16, the file on this computer is the main place, always (docs/DECISIONS.md 58): a storage is only ever beside it, and
// a newer app goes into that file whether or not a storage is connected. Dropbox and Drive of tests/lib/cloud.mjs, the S3
// storage of tests/lib/stores.mjs. The file on this computer is an origin-private one, or a fake handle; the file picker
// answers with it. Most of it is about what goes wrong while the file takes over from the storage.
import { suite } from '../lib/assert.mjs'
import { distText, fileWith, launch, openApp, publish, toSettings, toStore } from '../lib/browser.mjs'
import { fakeCloud } from '../lib/cloud.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { S3, startStores } from '../lib/stores.mjs'
import { extractDataText, extractParts, parseDataText, serializeData } from '../../src/core/format.js'

const t = suite('m16-local-first')
const html = distText()
const text = fileWith(html, serializeData(smallWorkspace(3)))
const otherText = fileWith(html, serializeData({ ...smallWorkspace(4), docId: 'w_another_workspace' }))
const next = distText('planfile-next.html')
const nextBuild = extractParts(next).build
const q = (name) => '[data-test="' + name + '"]'
const b = await launch()

const until = async (fn, ms = 12000) => {
  for (const end = Date.now() + ms; ; ) {
    if (await fn()) return true
    if (Date.now() > end) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
const dataOf = (file) => parseDataText(extractDataText(file))
const titles = (file) => dataOf(file).records.filter((r) => r.type === 'card' && !r.deleted).map((r) => r.title)
const status = (page) => page.evaluate(() => window.planfile.file.status)
const second = (page) => page.evaluate(() => window.planfile.file.second)
const server = (page) => page.evaluate(() => window.planfile.file.server.at)
const call = (page, name, arg) => page.evaluate(([name, arg]) => window.planfile.file[name](arg).then((value) => ({ value }), (err) => ({ code: err.code, info: err.info || null })), [name, arg])
const add = (page, title) => page.evaluate((title) => {
  const s = window.planfile.store
  s.tx('Add', (tx) => void tx.create('card', { list: s.list('list')[0].id, title }))
}, title)
const has = (page, title) => page.evaluate((title) => window.planfile.store.list('card').some((c) => c.title === title), title)
const saved = (page) => until(async () => { const s = await status(page); return s.state === 'linked' && !s.dirty && !s.saving })
const equal = (page) => until(async () => ((await second(page)) || {}).state === 'saved', 25000)
const local = (page) => page.evaluate(() => window.__local.text())
const kept = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => /cloud-(file|second):/.test(k)).map((k) => k.split(':')[1] + ' ' + JSON.parse(localStorage.getItem(k)).cloud).sort())
const unexpected = (page) => page.errors.filter((e) => !/Failed to load resource/.test(e))

/** The file picker answers with a file on this computer that holds `text`. `permission`: what the browser says when it is asked. */
const pick = (page, text, name = 'plan.html', opts = {}) => page.evaluate(([text, name, opts]) => {
  const handle = window.__t.fake(name, text, opts)
  window.__local = { handle, text: async () => (await handle.getFile()).text() }
  window.showOpenFilePicker = async () => [handle]
  window.showSaveFilePicker = async () => handle
}, [text, name, opts])

const KEYS = (cloud) => [['app:dropbox', { key: cloud.KEYS.dropbox }], ['auth:dropbox', { refresh: 'refresh-1' }], ['app:drive', { key: cloud.KEYS.drive, secret: cloud.KEYS.secret }], ['auth:drive', { refresh: 'refresh-1' }]]
async function device(cloud, url = '/plan.html', more = []) {
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  return tab(ctx, cloud, url, more)
}
async function tab(ctx, cloud, url = '/plan.html', more = []) {
  b.server.put('/plan.html', text)
  const page = await openApp(ctx, url, { view: 'board' })
  await page.evaluate((keys) => keys.forEach(([k, v]) => localStorage.setItem('planfile:cloud-' + k, JSON.stringify(v))), [...KEYS(cloud), ...more])
  return page
}
/** A page as every version up to 2026.12.2 left it: it saves into Dropbox, and into no file on this computer. */
async function inDropbox(cloud) {
  const one = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud)
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  await add(page, 'Made while only in Dropbox')
  await saved(page)
  return { page, one }
}
async function pickNewApp(page) {
  await toSettings(page, 'about')
  await page.setInputFiles(q('upd-file') + ' input, input' + q('upd-file'), { name: 'planfile-next.html', mimeType: 'text/html', buffer: Buffer.from(next) })
  await page.waitForSelector(q('upd-picked'))
}
async function scenario(name, fn) {
  const cloud = await fakeCloud()
  cloud.contexts = []
  cloud.servers = []
  try {
    await fn(name + ': ', cloud)
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  for (const ctx of cloud.contexts) await ctx.close()
  for (const s of cloud.servers) s.close()
}
const all = []
const run = (name, fn) => void all.push(() => scenario(name, fn))

run('the file takes over', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  await pick(page, text) // as it was when Dropbox took over: older than what Dropbox holds
  t.ok((await page.textContent(q('banner-local'))).includes('only in Dropbox'), n + 'a page that saves into a storage alone says so')
  await page.click(q('file-local'))
  t.ok(await until(async () => (await server(page)) === null), n + 'one click later the file is the main place')
  t.ok((await saved(page)) && titles(await local(page)).includes('Made while only in Dropbox'), n + 'an older file is merged with, not taken for the truth')
  t.ok(await equal(page), n + 'and Dropbox is the second place, without a question')
  t.eq([(await second(page)).id, await kept(page)], [one, ['cloud-second dropbox']], n + 'the same file there, and remembered as the second one only')
  t.eq(await page.locator(q('banner-local')).count(), 0, n + 'the notice is gone')
  await add(page, 'After the change')
  t.ok(await until(async () => titles(await local(page)).includes('After the change'), 5000), n + 'a change goes into the file first')
  t.ok(!titles(cloud.text(one)).includes('After the change'), n + 'without waiting for Dropbox')
  t.ok(await until(() => titles(cloud.text(one)).includes('After the change'), 20000), n + 'which gets it a little later')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('update', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  await pick(page, text)
  await pickNewApp(page)
  t.ok((await page.textContent(q('upd-after'))).includes('Dropbox is kept in step'), n + 'the page says what will happen')
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-reload'))
  const now = await local(page)
  t.eq([extractParts(now).build, titles(now).includes('Made while only in Dropbox')], [nextBuild, true], n + 'the newer app is in the file on this computer, with the work that was only in Dropbox')
  t.eq([(await status(page)).state, await server(page), (await second(page)).id], ['linked', null, one], n + 'which is the main place now, with Dropbox beside it')
  t.ok(await equal(page), n + 'and in step')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('update without a storage', async (n, cloud) => {
  const page = await device(cloud)
  await pick(page, text)
  await add(page, 'Not in the file yet')
  await pickNewApp(page)
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-reload'))
  const now = await local(page)
  t.eq([extractParts(now).build, titles(now).includes('Not in the file yet')], [nextBuild, true], n + 'a page that is not connected to its file asks for it, and the app goes in')
})

run('update with a storage beside the file', async (n, cloud) => {
  const page = await device(cloud)
  await pick(page, text)
  await call(page, 'pickAndLink')
  await call(page, 'connectSecond', { service: 'dropbox', how: 'create', name: 'plan.html' })
  cloud.opts.down = true
  await pickNewApp(page)
  t.eq([await page.locator(q('upd-go')).count(), await page.locator(q('upd-copy')).count()], [1, 0], n + 'the update goes into the file, and no copy is offered')
  await page.click(q('upd-go'))
  await page.waitForSelector(q('upd-reload'))
  t.eq(extractParts(await local(page)).build, nextBuild, n + 'also while the storage cannot be reached')
})

run('update that is refused', async (n, cloud) => {
  const { page } = await inDropbox(cloud)
  await pick(page, otherText)
  await pickNewApp(page)
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-error'))
  t.ok((await page.textContent(q('upd-error'))).includes('different workspace'), n + 'another workspace\u2019s file: says so')
  t.eq([await local(page) === otherText, (await server(page)).cloud, await second(page), await kept(page)], [true, 'dropbox', null, ['cloud-file dropbox']], n + 'that file is untouched, and the page still saves into Dropbox')
  await page.evaluate(() => { window.showOpenFilePicker = async () => { throw new DOMException('closed', 'AbortError') } })
  await page.click(q('upd-home'))
  await page.waitForFunction((sel) => !document.querySelector(sel).disabled, q('upd-home'))
  t.eq([await page.locator(q('upd-error')).count(), (await server(page)).cloud], [0, 'dropbox'], n + 'a picker that is closed is no error and changes nothing')
  await add(page, 'Still going')
  t.ok(await saved(page), n + 'and saving goes on')
})

run('permission refused', async (n, cloud) => {
  const { page } = await inDropbox(cloud)
  await pick(page, text, 'plan.html', { permission: 'prompt' })
  await page.evaluate(() => { window.__local.handle.onRequest = () => 'prompt' })
  await pickNewApp(page)
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-error'))
  t.ok((await page.textContent(q('upd-error'))).includes('did not allow saving'), n + 'says so')
  await add(page, 'Made meanwhile')
  t.ok(await saved(page), n + 'the page still saves')
  t.eq([await local(page) === text, (await server(page)).cloud, await kept(page)], [true, 'dropbox', ['cloud-file dropbox']], n + 'into the storage, and nothing went into the file')
  await page.evaluate(() => { window.__local.handle.onRequest = () => 'granted' })
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-reload'))
  t.ok(await equal(page), n + 'allowed the next time, the file takes over')
  t.eq([titles(await local(page)).filter((x) => /Made/.test(x)).sort(), await kept(page)], [['Made meanwhile', 'Made while only in Dropbox'], ['cloud-second dropbox']], n + 'with everything, and Dropbox beside it')
})

run('the storage goes away', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  await pick(page, text)
  cloud.opts.down = true
  await page.click(q('file-local'))
  t.ok(await until(async () => (await server(page)) === null) && (await saved(page)), n + 'the file takes over without the storage')
  await add(page, 'Made offline')
  t.ok(await until(async () => titles(await local(page)).includes('Made offline'), 5000), n + 'and work goes on in it')
  t.eq([(await second(page)).id, await kept(page)], [one, ['cloud-second dropbox']], n + 'the storage is remembered')
  cloud.opts.down = false
  await call(page, 'retrySecond', {})
  t.ok(titles(cloud.text(one)).includes('Made offline'), n + 'and gets everything once it is back')
})

run('a page that never reached its storage', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  cloud.opts.down = true
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await until(() => page.evaluate(() => window.planfile.file.server.waits !== null))
  await pick(page, text)
  const got = await call(page, 'pickAndLink')
  t.eq([got.value && got.value.state, await kept(page)], ['linked', ['cloud-second dropbox']], n + 'the file takes over from a storage that is out of reach', got)
  await add(page, 'Made without it')
  await saved(page)
  cloud.opts.down = false
  await call(page, 'retrySecond', {})
  t.ok((await has(page, 'Made while only in Dropbox')) && titles(cloud.text(one)).includes('Made without it'), n + 'and the two come together later')
})

run('loaded again', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  await page.evaluate(async (text) => {
    await window.__t.seed('plan.html', text)
    const handle = await window.__t.handle('plan.html') // one the browser can remember
    window.showOpenFilePicker = async () => [handle]
  }, text)
  await page.click(q('file-local'))
  t.ok((await until(async () => (await server(page)) === null)) && (await saved(page)) && (await equal(page)), n + 'the file has taken over')
  await publish(page, b.server, 'plan.html', '/loaded-again/plan.html')
  await page.goto(b.server.origin + '/loaded-again/plan.html')
  await page.evaluate(() => window.planfile.whenReady)
  t.ok(await until(async () => (await status(page)).state === 'linked'), n + 'the page is connected to the file on this computer by itself')
  t.eq([await server(page), await page.locator(q('banner-local')).count()], [null, 0], n + 'and not to the storage')
  t.ok((await equal(page)) && (await second(page)).id === one, n + 'which is still kept in step')
  await add(page, 'After the reload')
  await saved(page)
  t.ok(titles(await page.evaluate(() => window.__t.read('plan.html'))).includes('After the reload'), n + 'a change goes into the file')
  await call(page, 'retrySecond', {})
  t.ok(titles(cloud.text(one)).includes('After the reload'), n + 'and into the storage')
})

/** The browser remembers `handle` of an origin-private file, and wants a click before it may be written; __asked counts the clicks. */
const wantsClick = `(() => {
  let ok = false
  window.__asked = 0
  FileSystemFileHandle.prototype.queryPermission = async () => (ok ? 'granted' : 'prompt')
  FileSystemFileHandle.prototype.requestPermission = async () => { window.__asked++; ok = true; return 'granted' }
})()`
/** A page connected to its file on this computer, which the browser remembers, and published as it is at `url`. */
async function remembered(cloud, url) {
  const page = await device(cloud)
  await page.evaluate(async (text) => {
    await window.__t.seed('plan.html', text)
    await window.planfile.file.link(await window.__t.handle('plan.html'))
  }, text)
  await publish(page, b.server, 'plan.html', url)
  return page
}
async function load(page, url) {
  await page.goto(b.server.origin + url)
  await page.evaluate(() => window.planfile.whenReady)
}

run('update of a file that waits for a click', async (n, cloud) => {
  const page = await remembered(cloud, '/click/plan.html')
  await call(page, 'connectSecond', { service: 'dropbox', how: 'create', name: 'plan.html' })
  await publish(page, b.server, 'plan.html', '/click/plan.html')
  await page.addInitScript({ content: wantsClick })
  await load(page, '/click/plan.html')
  t.eq((await status(page)).state, 'needs-permission', n + 'after a reload the browser wants an OK for the file')
  await pickNewApp(page)
  t.eq([await page.locator(q('upd-home')).textContent(), await page.locator(q('upd-go')).count()], ['Allow saving and update the app', 0], n + 'the button says that this comes first')
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-reload'))
  t.eq([extractParts(await page.evaluate(() => window.__t.read('plan.html'))).build, await page.evaluate(() => window.__asked)], [nextBuild, 1], n + 'one click, and the newer app is in the file')
  t.ok(await equal(page), n + 'with the storage in step')

  await publish(page, b.server, 'plan.html', '/click/plan.html')
  await load(page, '/click/plan.html')
  await page.evaluate((other) => window.__t.write('plan.html', other), otherText) // the file was replaced after the page was loaded
  await pickNewApp(page)
  await page.click(q('upd-home'))
  await page.waitForSelector(q('upd-error'))
  t.eq([(await page.textContent(q('upd-error'))).includes('no longer what this page was opened with'), await page.evaluate(() => window.__t.read('plan.html')) === otherText], [true, true], n + 'a file that was replaced meanwhile is left alone, and the page says why')
  t.ok((await page.textContent(q('upd-home'))).includes('Choose your file'), n + 'and offers to choose the right one')
})

run('the browser remembers the file', async (n, cloud) => {
  // as an earlier version left it: first connected to the file, then to a storage, which took its place
  const page = await remembered(cloud, '/known/plan.html')
  const one = cloud.add('dropbox', 'plan.html', text)
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  await add(page, 'Made while only in Dropbox')
  await saved(page)
  await load(page, '/known/plan.html')
  t.ok(await until(async () => (await status(page)).state === 'linked' && (await server(page)) === null), n + 'it goes first again at the next load, without a question, when the browser lets it be written')
  t.ok((await equal(page)) && (await saved(page)), n + 'with the storage beside it')
  t.ok(titles(await page.evaluate(() => window.__t.read('plan.html'))).includes('Made while only in Dropbox'), n + 'and what was only there is in the file')
  t.eq(await kept(page), ['cloud-second dropbox'], n + 'remembered that way')
})

run('the browser remembers the file but asks', async (n, cloud) => {
  const page = await remembered(cloud, '/asks/plan.html')
  const one = cloud.add('dropbox', 'plan.html', text)
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  await page.addInitScript({ content: wantsClick })
  await load(page, '/asks/plan.html')
  t.eq([(await status(page)).state, (await server(page)).cloud, await page.locator(q('banner-local')).count()], ['linked', 'dropbox', 1], n + 'a page that saved into the storage alone goes on saving there, and says where the work is')
})

run('another tab without the file', async (n, cloud) => {
  const page = await remembered(cloud, '/both/plan.html')
  const got = await call(page, 'connectSecond', { service: 'dropbox', how: 'create', name: 'plan.html' })
  const one = got.value.id
  await publish(page, b.server, 'plan.html', '/both/plan.html')
  b.server.put('/copy.html', text) // a copy under another name: the browser knows no file for it
  const other = await tab(page.context(), cloud, '/copy.html')
  await call(other, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  t.eq([(await server(other)).cloud, await kept(page)], ['dropbox', ['cloud-file dropbox', 'cloud-second dropbox']], n + 'it is there')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await add(page, 'Still in step')
  await saved(page)
  await call(page, 'retrySecond', {})
  t.ok(((await second(page)) || {}).id === one && titles(cloud.text(one)).includes('Still in step'), n + 'connects to the same storage as its only place: the page with the file keeps its own')
  await publish(page, b.server, 'plan.html', '/both/plan.html')
  await page.addInitScript({ content: wantsClick })
  await load(page, '/both/plan.html')
  t.eq([(await status(page)).state, await server(page)], ['needs-permission', null], n + 'loaded again it still goes to its file, and waits for the click there')
  await call(page, 'reconnect')
  t.ok((await equal(page)) && (await second(page)).id === one, n + 'then both are connected')
})

run('two storages', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  await call(page, 'connectSecond', { service: 'drive', how: 'create', name: 'plan.html' })
  await pick(page, text)
  await until(async () => (await page.textContent(q('banner-local'))).includes('Google Drive'))
  t.ok((await page.textContent(q('banner-local'))).includes('Google Drive, the second place until now, is not'), n + 'who saves into two is told that one of them stops')
  await page.click(q('file-local'))
  t.ok(await until(async () => (await server(page)) === null), n + 'the file takes over')
  await until(async () => ((await second(page)) || {}).id === one) // the storage is handed over after the first save into the file
  t.ok(await equal(page), n + 'in step with the storage')
  t.eq([(await second(page)).id, await kept(page)], [one, ['cloud-second dropbox']], n + 'and the storage that was the main place stays')
})

run('the network comes back while the file is read', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  cloud.opts.down = true
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await until(() => page.evaluate(() => window.planfile.file.server.waits !== null))
  await pick(page, text)
  cloud.opts.down = false
  await page.evaluate(async () => {
    const { handle } = window.__local
    const read = handle.getFile
    handle.getFile = async () => { await window.__t.sleep(300); return read() }
    const linking = window.planfile.file.pickAndLink()
    await window.__t.sleep(50)
    await Promise.all([linking, window.planfile.file.retryCloud()])
  })
  t.eq([await server(page), await kept(page)], [null, ['cloud-second dropbox']], n + 'the storage does not take the place of the file that was just chosen')
  t.ok((await equal(page)) && (await second(page)).id === one, n + 'and goes beside it')
})

run('two tabs', async (n, cloud) => {
  const { page, one } = await inDropbox(cloud)
  const other = await tab(page.context(), cloud)
  t.eq((await call(other, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })).value.state, 'linked', n + 'a second tab saves into the same file in Dropbox')
  await pick(page, text)
  await page.click(q('file-local'))
  t.ok((await until(async () => (await server(page)) === null)) && (await equal(page)), n + 'the first one moves to the file on this computer')
  await add(other, 'From the other tab')
  await saved(other)
  await other.evaluate(() => window.dispatchEvent(new Event('focus')))
  t.eq([(await second(other)), await kept(page)], [null, ['cloud-second dropbox']], n + 'the other tab neither takes nor forgets what the first one remembers')
  await call(page, 'retrySecond', {})
  t.ok(((await second(page)) || {}).id === one && (await has(page, 'From the other tab')), n + 'and the first one stays in step with Dropbox')
})

run('an empty file', async (n, cloud) => {
  const one = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud, '/planfile.html')
  await pick(page, html, 'planfile.html')
  await call(page, 'pickAndLink')
  await toStore(page, 'dropbox')
  await page.click(q('fm-cloud-use'))
  await page.waitForSelector(q('fm-cloud-open') + ':visible')
  t.ok((await page.textContent(q('fm-cloud-open'))).includes('Open that workspace in \u201cplanfile.html\u201d'), n + 'a new computer: the workspace in the storage is offered for the empty file')
  await page.click(q('fm-cloud-open'))
  await page.waitForSelector(q('fm-step'), { state: 'detached' })
  t.eq([await server(page), titles(await local(page)).sort(), await kept(page)], [null, titles(text).sort(), ['cloud-second dropbox']], n + 'it is in the file on this computer now, with Dropbox beside it')
  t.ok((await equal(page)) && (await second(page)).id === one, n + 'in step')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('an empty file as the first one', async (n, cloud) => {
  const page = await device(cloud, '/planfile.html')
  await pick(page, html, 'planfile.html')
  await call(page, 'pickAndLink')
  const got = await call(page, 'connectSecond', { service: 'dropbox', how: 'create', name: 'new.html' })
  t.eq(got.value && got.value.state, 'saved', n + 'a file in which nothing was made yet can have a storage beside it', got)
  t.eq(dataOf(await local(page)).docId, dataOf(cloud.text(got.value.id)).docId, n + 'and both hold the same workspace')
  await add(page, 'x').catch(() => {})
  await page.evaluate(() => window.planfile.store.tx('Board', (tx) => void tx.create('board', { name: 'First board' })))
  t.eq(await page.evaluate(() => window.planfile.file.blank), false, n + 'with a board in it, it is no longer empty')
  const two = cloud.add('drive', 'other.html', otherText)
  t.eq((await call(page, 'connectCloud', { service: 'drive', how: 'open', file: { id: two, name: 'other.html' }, home: true })).code, 'E_STATE', n + 'and never takes another workspace in')
})

run('the form asks for the file first', async (n, cloud) => {
  const page = await device(cloud)
  await pick(page, text)
  await toStore(page, 'dropbox')
  t.ok((await page.textContent(q('fm-first'))).includes('on this computer first'), n + 'before anything about the storage')
  await page.setViewportSize({ width: 320, height: 700 })
  t.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.pf-fm-step, .pf-fm-actions')].every((el) => el.scrollWidth <= el.clientWidth + 1)), n + 'it fits 320 px')
  await page.click(q('fm-first-go'))
  await page.waitForSelector(q('fm-cloud-create'))
  t.eq((await status(page)).state, 'linked', n + 'then the file is connected, and the form goes on')
  await page.click(q('fm-cloud-create'))
  await page.waitForSelector(q('fm-step'), { state: 'detached' })
  t.eq([await server(page), (await second(page)).cloud, await page.locator(q('set-second')).count()], [null, 'dropbox', 0], n + 'the storage is beside the file, and nothing offers to make it anything else')
  await toStore(page, 'drive')
  await page.waitForSelector(q('fm-cloud-create'))
  t.ok(await until(async () => (await page.textContent(q('fm-step'))).includes('Dropbox is no longer kept in step then')), n + 'another storage would take its place, and the form says so')
})

run('without the file', async (n, cloud) => {
  const page = await device(cloud)
  await pick(page, text)
  await toStore(page, 'dropbox')
  await page.click(q('fm-first-skip'))
  await page.click(q('fm-cloud-create'))
  await page.waitForSelector(q('fm-step'), { state: 'detached' })
  t.eq((await server(page)).cloud, 'dropbox', n + 'who has no file at hand can still go on')
  t.eq(await page.locator(q('banner-local')).count(), 1, n + 'and is told that the work is only there')
  await page.click(q('fs-close'))
  await page.setViewportSize({ width: 320, height: 700 })
  t.ok(await page.evaluate(() => [...document.querySelectorAll('[data-test="banner-local"] button')].every((el) => el.getBoundingClientRect().right <= innerWidth)), n + 'all three buttons of the notice are in sight at 320 px')
  await pick(page, '', 'new.html')
  await page.click(q('file-local-new'))
  t.ok(await until(async () => (await server(page)) === null) && (await equal(page)), n + 'a new file takes over as well')
  t.eq([titles(await local(page)).sort(), await kept(page)], [titles(text).sort(), ['cloud-second dropbox']], n + 'with everything in it')
})

run('S3 that is used anyway', async (n, cloud) => {
  const store = await startStores()
  store.opts.careless = true
  cloud.servers.push(store)
  const page = await device(cloud, '/plan.html', [['app:s3', { address: store.s3, bucket: S3.bucket, region: S3.region, key: S3.key }], ['auth:s3', { secret: S3.secret }]])
  const no = await call(page, 'connectCloud', { service: 's3', how: 'create', name: 'plan.html' })
  await call(page, 'connectCloud', { service: 's3', how: 'link', file: no.info.file, anyway: true })
  t.eq((await server(page)).cloud, 's3', n + 'as on a NAS that takes no notice of If-Match')
  await pick(page, text)
  await page.click(q('file-local'))
  t.ok((await until(async () => (await server(page)) === null)) && (await equal(page)), n + 'it becomes the second place without being asked about again')
  await add(page, 'To the NAS')
  await saved(page)
  await call(page, 'retrySecond', {})
  t.ok(titles([...store.files.values()][0].text).includes('To the NAS'), n + 'and is saved into')
})

// A few at a time: each of them opens pages and waits for timers rather than works.
const queue = all.slice()
await Promise.all(Array.from({ length: 7 }, async () => {
  while (queue.length > 0) await queue.shift()()
}))
await b.close()
t.done()
