// M9, saving to a WebDAV server (docs/DECISIONS.md 43), in the built file against tests/lib/dav.mjs: the page's own
// file on a server that takes writes, and a file at an address the person typed. What a gesture did is read off the
// server: what it holds, and which requests it saw. Three test files share this body (globalThis.__m9dav).
import { suite } from './assert.mjs'
import { backFromStore, distDir, distText, fileWith, launch, openApp, toStore } from './browser.mjs'
import { startDav } from './dav.mjs'
import { smallWorkspace } from './fixtures.mjs'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const share = globalThis.__m9dav // { name, only: [scenario] }: the test files next to each other take turns with these
const t = suite(share.name)
const html = distText()
const P = '/plans/planfile.html'
const q = (name) => '[data-test="' + name + '"]'
const text = fileWith(html, serializeData(smallWorkspace(3)))
const otherText = fileWith(html, serializeData({ ...smallWorkspace(4), docId: 'w_another_workspace' }))
const NO_PICKERS = 'delete window.showOpenFilePicker; delete window.showSaveFilePicker;'
const b = await launch()
const servers = []
const ran = []

async function dav(options, file = text) {
  const server = await startDav(options)
  servers.push(server)
  if (file !== null) server.put(P, file)
  return server
}
const status = (page) => page.evaluate(() => window.planfile.file.status)
const server = (page) => page.evaluate(() => window.planfile.file.server)
const until = async (fn, ms = 9000) => {
  for (const end = Date.now() + ms; ; ) {
    if (await fn()) return true
    if (Date.now() > end) return false
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
}
const titles = (file) => (file === undefined ? [] : parseDataText(extractDataText(file)).records.filter((r) => r.type === 'card' && !r.deleted).map((r) => r.title))
const add = (page, title) => page.evaluate((title) => {
  const s = window.planfile.store
  const list = s.list('list')[0].id
  return s.tx('Add', (tx) => tx.create('card', { list, title }).id || true)
}, title)
const has = (page, title) => page.evaluate((title) => window.planfile.store.list('card').some((c) => c.title === title), title)
const holds = (d, title) => titles(d.get(P)).includes(title)
const settled = (page) => until(async () => { const s = await status(page); return s.state === 'linked' && !s.dirty && !s.saving })
const inState = (page, state) => until(async () => (await status(page)).state === state)
const board = (ctx, url, init = '') => openApp(ctx, url, { view: 'board', init })
const unexpected = (page) => page.errors.filter((e) => !/Failed to load resource|blocked by CORS/.test(e))

async function scenario(name, fn) {
  if (!share.only.includes(name)) return
  ran.push(name)
  const before = b.browser.contexts().length
  try {
    await fn(name + ': ')
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  for (const ctx of b.browser.contexts().slice(before)) await ctx.close()
}

await scenario('own', async (n) => {
  const d = await dav()
  const page = await board(await b.newContext(), d.origin + P)
  t.eq([(await status(page)).state, (await server(page)).at], ['linked', { host: d.host, address: d.origin + P, own: true }], n + 'a page from a WebDAV server is connected to its file without a question')
  t.eq([d.log.filter((e) => e.method === 'OPTIONS').map((e) => e.auth), d.count('PUT')], [[''], 0], n + 'it asked once, without credentials, and wrote nothing')
  t.ok((await page.textContent(q('file-chip'))).includes('planfile.html on ' + d.host) && (await page.locator(q('banners') + ' > *').count()) === 0, n + 'the chip names the file and its server, and no banner is up')
  await add(page, 'First on the server')
  t.ok((await until(() => holds(d, 'First on the server'))) && (await settled(page)), n + 'a change is saved to the server')
  const puts = d.log.filter((e) => e.method === 'PUT')
  t.eq([puts.length, puts[0].ifMatch], [1, '"v1"'], n + 'with one PUT that carries the version it replaces')
  const seen = d.log.length
  await page.waitForTimeout(7000)
  t.eq([d.count('PUT', seen), d.count('HEAD', seen) >= 1 && d.count('HEAD', seen) <= 4], [0, true], n + 'an idle page only looks, every three seconds or so')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.eq([await has(page, 'First on the server'), (await status(page)).state, await page.evaluate(() => window.planfile.file.draft)], [true, 'linked', null], n + 'a reload shows it, connected again, with no draft left')
  t.eq(unexpected(page), [], n + 'no console errors')
})

await scenario('two devices', async (n) => {
  const d = await dav()
  const one = await board(await b.newContext(), d.origin + P)
  const two = await board(await b.newContext(), d.origin + P)
  await Promise.all([add(one, 'From one'), add(two, 'From two')])
  t.ok(await until(async () => (await has(one, 'From two')) && (await has(two, 'From one')) && holds(d, 'From one') && holds(d, 'From two')), n + 'two devices that save at once end up with both changes, on each of them and on the server')
  await settled(one)
  await settled(two)
  const seen = d.log.length
  await one.waitForTimeout(4500)
  t.eq(d.count('PUT', seen), 0, n + 'and then they are quiet')
})

await scenario('race', async (n) => {
  const d = await dav()
  const page = await board(await b.newContext(), d.origin + P, 'window.__states = []; const w = setInterval(() => { if (window.planfile && window.planfile.on) { clearInterval(w); window.planfile.on("status", (s) => window.__states.push(s.state)) } }, 1);')
  const data = parseDataText(extractDataText(text))
  const card = data.records.find((r) => r.type === 'card' && !r.deleted && r.title)
  const late = { ...data, rev: data.rev + 1, records: data.records.map((r) => (r === card ? { ...r, title: 'Written in between', fu: { ...r.fu, title: data.hlc } } : r)) }
  d.opts.beforePut = () => d.put(P, fileWith(html, serializeData(late)))
  await add(page, 'Mine')
  t.ok(await until(() => holds(d, 'Mine') && holds(d, 'Written in between')), n + 'a save that lands between the look and the write is merged, not overwritten')
  t.eq([d.log.filter((e) => e.method === 'PUT').map((e) => e.status)[0], (await page.evaluate(() => window.__states)).includes('error')], [412, false], n + 'the server refused the first write, and the page never called that an error')
})

for (const [label, options] of [['weak ETag', { etag: 'weak' }], ['ETag with a suffix', { etag: 'suffix' }], ['If-Match always refused', { conditions: 'never' }], ['no ETag', { etag: 'none' }], ['no version at all', { etag: 'none', modified: false }]]) {
  await scenario(label, async (n) => {
    const d = await dav(options)
    const page = await board(await b.newContext(), d.origin + P)
    await add(page, 'One')
    t.ok((await until(() => holds(d, 'One'))) && (await settled(page)), n + 'a change is saved')
    const other = await board(await b.newContext(), d.origin + P)
    await add(other, 'Two')
    t.ok(await until(() => has(page, 'Two')), n + 'a change from elsewhere is noticed')
    await add(page, 'Three')
    t.ok(await until(() => ['One', 'Two', 'Three'].every((x) => holds(d, x))), n + 'and nothing is lost by the next save')
    t.eq(unexpected(page), [], n + 'no console errors')
  })
}

await scenario('offline', async (n) => {
  const d = await dav()
  const page = await board(await b.newContext(), d.origin + P)
  d.opts.down = true
  await add(page, 'While it was down')
  t.ok(await inState(page, 'error'), n + 'a server that is gone is a failed save')
  t.ok((await page.textContent(q('banner-error'))).includes('could not be reached'), n + 'the banner says why', await page.textContent(q('banner-error')))
  t.ok(await page.evaluate(() => Object.keys(localStorage).some((k) => (localStorage.getItem(k) || '').includes('While it was down'))), n + 'the change is kept in the browser')
  d.opts.down = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  t.ok((await until(() => holds(d, 'While it was down'))) && (await settled(page)), n + 'and is saved as soon as the network is back')
})

await scenario('closed while saving', async (n) => {
  const d = await dav()
  const ctx = await b.newContext()
  const page = await board(ctx, d.origin + P)
  await add(page, 'Closed too early')
  await page.close({ runBeforeUnload: true })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const again = await board(ctx, d.origin + P)
  const draft = await again.evaluate(() => window.planfile.file.draft)
  t.ok(draft !== null || holds(d, 'Closed too early'), n + 'a change made right before the tab closes is on the server or offered as a draft')
  if (draft !== null) {
    await again.locator(q('draft-restore')).click()
    t.ok(await until(() => holds(d, 'Closed too early')), n + 'the draft brings it back and it is saved')
  }
})

await scenario('sign-in', async (n) => {
  const login = { user: 'zoe', password: 'pw' }
  const d = await dav({ login })
  const ctx = await b.newContext({ httpCredentials: { username: 'zoe', password: 'pw' } })
  const page = await board(ctx, d.origin + P)
  t.eq((await status(page)).state, 'linked', n + 'a page that needed a sign-in is connected with the sign-in the browser has')
  d.opts.login = null
  d.opts.status = 401
  await add(page, 'After the session ended')
  t.ok(await inState(page, 'needs-permission'), n + 'a session that ends pauses saving')
  t.ok((await page.textContent(q('banner-permission'))).includes('sign in'), n + 'the banner asks for a sign-in')
  d.opts.status = 0
  await page.locator(q('file-signin')).click()
  t.ok((await until(() => holds(d, 'After the session ended'))) && (await settled(page)), n + '"Sign in" carries on and saves')
  d.opts.redirect = '/login'
  await add(page, 'Sent to a sign-in page')
  t.ok(await inState(page, 'needs-permission'), n + 'a redirect counts as a sign-in that ran out, not as a file')
})

await scenario('offer', async (n) => {
  const d = await dav({ login: { user: 'zoe', password: 'pw', only: ['OPTIONS', 'PUT'] } })
  const page = await board(await b.newContext(), d.origin + P)
  t.eq([(await status(page)).state, (await server(page)).offer, d.log.filter((e) => e.method === 'OPTIONS').length], ['unlinked', 'auth', 1], n + 'a server that wants a sign-in only for writing is not asked twice: that would open the browser\u2019s window')
  d.opts.login = null
  await page.locator(q('file-server')).click()
  t.ok(await inState(page, 'linked'), n + 'the banner\u2019s button connects')
  await add(page, 'Accepted')
  t.ok(await until(() => holds(d, 'Accepted')), n + 'and changes are saved')
})

await scenario('no pickers', async (n) => {
  const d = await dav()
  const page = await board(await b.newContext(), d.origin + P, NO_PICKERS)
  await add(page, 'From any browser')
  t.ok((await inState(page, 'linked')) && (await until(() => holds(d, 'From any browser'))), n + 'a browser that cannot write files on disk saves to the server all the same')
  await page.locator(q('file-chip')).click()
  await page.locator(q('fm-leave')).click()
  t.ok(await inState(page, 'unsupported'), n + '"Stop saving to" lets go of it')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.eq([(await status(page)).state, (await server(page)).offer], ['unsupported', 'yes'], n + 'and the next load does not connect by itself')
  await page.keyboard.press('Control+s')
  t.ok(await inState(page, 'linked'), n + 'Ctrl+S takes up the offer')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.eq((await status(page)).state, 'linked', n + 'from then on it connects by itself again')
})

await scenario('fresh file', async (n) => {
  const d = await dav({}, html)
  const page = await board(await b.newContext(), d.origin + P)
  t.eq([(await status(page)).state, d.count('PUT')], ['linked', 0], n + 'an empty Planfile put on a server is connected')
  await page.evaluate(() => window.planfile.store.tx('Name', (tx) => tx.update('ws', { name: 'Shared plans' })))
  t.ok(await until(() => (d.get(P) || '').includes('Shared plans')), n + 'and takes its first save')
})

await scenario('not stored', async (n) => {
  const d = await dav({ ignorePut: true })
  const page = await board(await b.newContext(), d.origin + P)
  await add(page, 'Into the void')
  t.ok(await inState(page, 'error'), n + 'a server that says yes and stores nothing is found out')
  await page.waitForTimeout(1500)
  t.ok(d.count('PUT') <= 2, n + 'and is not flooded with writes', String(d.count('PUT')))
})

await scenario('plain hosts', async (n) => {
  const d = await dav({ dav: false })
  const page = await board(await b.newContext(), d.origin + P)
  t.eq([(await status(page)).state, (await server(page)).offer, d.log.map((e) => e.method).filter((m) => m !== 'GET')], ['unlinked', null, ['OPTIONS']], n + 'a host without WebDAV is asked once and left alone')
  const ctx = await b.newContext()
  const local = await ctx.newPage()
  const asked = []
  local.on('request', (r) => asked.push(r.url()))
  await local.goto(pathToFileURL(path.join(distDir(), 'planfile.html')).href)
  await local.evaluate(() => window.planfile.whenReady)
  await local.waitForTimeout(500)
  t.eq([asked.filter((u) => !u.startsWith('file:')), (await status(local)).state], [[], 'unlinked'], n + 'a page opened from the disk sends nothing at all')
})

// ---- a file at an address the person typed ----
async function form(page, address, user = '', password = '') {
  if (!(await page.locator(q('fm-server-address')).count())) {
    await toStore(page, 'webdav')
  }
  await page.locator(q('fm-server-address')).fill(address)
  await page.locator(q('fm-server-user')).fill(user)
  await page.locator(q('fm-server-password')).fill(password)
  await page.locator(q('fm-server-password')).press('Enter')
}
const refusal = async (page, part) => (await until(async () => (await page.locator(q('fm-server-error')).count()) > 0 && (await page.textContent(q('fm-server-error'))).includes(part))) || (await page.textContent(q('fm-server-error')))

await scenario('address', async (n) => {
  const d = await dav({ cors: b.server.origin, login: { user: 'zoe', password: 's3cret-pw' } })
  b.server.put('/mine.html', text)
  const ctx = await b.newContext()
  const page = await board(ctx, '/mine.html')
  await page.locator(q('file-chip')).click()
  t.eq(await page.locator(q('fm-connections')).count(), 1, n + 'the file menu leads to the connections')
  await form(page, 'http://cloud.example/x.html')
  t.eq(await refusal(page, 'https://'), true, n + 'an address in the clear is refused')
  await form(page, d.origin + P, 'zoe', 'wrong')
  t.eq(await refusal(page, 'did not accept'), true, n + 'a wrong password is said')
  if (process.env.M9_SHOTS) await page.screenshot({ path: process.env.M9_SHOTS + '/form.png' })
  await form(page, d.origin + P, 'zoe', 's3cret-pw')
  t.ok(await inState(page, 'linked'), n + 'the right one connects')
  t.eq((await server(page)).at.own, false, n + 'as a file elsewhere')
  await add(page, 'Across origins')
  t.ok((await until(() => holds(d, 'Across origins'))) && (await settled(page)), n + 'and changes are saved there')
  t.eq(await backFromStore(page, 'webdav'), 'This page saves there now: ' + new URL(d.origin).host, n + 'Settings is still open, and its list of connections says where')
  const kept = await page.evaluate(async () => {
    const out = [JSON.stringify(Object.entries(localStorage)), JSON.stringify(Object.entries(sessionStorage))]
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((resolve) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result) })
      for (const s of db.objectStoreNames) out.push(JSON.stringify(await new Promise((resolve) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => resolve(r.result) })))
      db.close()
    }
    return out.join('\n')
  })
  const basic = Buffer.from('zoe:s3cret-pw').toString('base64')
  t.eq([kept, d.get(P), await page.content()].map((s) => s.includes('s3cret-pw') || s.includes(basic)), [false, false, false], n + 'the password is in no storage, not in the file and not in the page')
  d.opts.login.password = 'changed'
  await add(page, 'New password')
  t.ok(await inState(page, 'needs-permission'), n + 'a password that stops working pauses saving')
  await page.locator(q('file-signin')).click()
  t.eq(await page.inputValue(q('fm-server-address')), d.origin + P, n + '"Sign in" opens the form with the address in it')
  await form(page, d.origin + P, 'zoe', 'changed')
  t.ok(await until(() => holds(d, 'New password')), n + 'and the new password carries on')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.eq([(await status(page)).state, (await server(page)).address], ['unlinked', d.origin + P], n + 'after a reload the page is on its own again, and remembers the address')
  t.eq(unexpected(page), [], n + 'no console errors of its own')
})

await scenario('address of something else', async (n) => {
  const d = await dav({ cors: '*' }, otherText)
  b.server.put('/mine.html', text)
  const page = await board(await b.newContext(), '/mine.html')
  await form(page, d.origin + P)
  t.eq(await refusal(page, 'different workspace'), true, n + 'another workspace is not merged')
  t.eq(d.count('PUT'), 0, n + 'nor written over')
  await page.locator(q('fm-server-open')).click()
  t.ok(await until(async () => (await page.evaluate(() => window.planfile.store.docId)) === 'w_another_workspace'), n + 'it can be opened instead')
  await page.locator(q('fm-step')).waitFor({ state: 'detached' })
  t.eq(await page.isVisible(q('set-services')), true, n + 'and Settings stays open')
  await form(page, d.origin + '/plans/new.html')
  t.eq(await refusal(page, 'no file at that address'), true, n + 'an empty address is said')
  await page.locator(q('fm-server-create')).click()
  t.ok((await until(() => d.get('/plans/new.html') !== undefined)) && (await inState(page, 'linked')), n + '"Put this workspace there" makes the file')
  await page.locator(q('fm-step')).waitFor({ state: 'detached' })
  t.eq(d.log.filter((e) => e.method === 'PUT').map((e) => e.ifNoneMatch), ['*'], n + 'only when there is none')
  d.opts.exposeTag = false
  await form(page, d.origin + '/plans/new.html')
  t.eq(await refusal(page, 'strong ETag'), true, n + 'a server that hides the version is refused')
  d.opts.cors = null
  await form(page, d.origin + '/plans/new.html')
  t.eq(await refusal(page, 'CORS'), true, n + 'a server that does not let the page in is explained')
})

t.eq(ran.slice().sort(), share.only.slice().sort(), 'every scenario of this file ran')
for (const d of servers) await d.close()
await b.close()
t.done()
