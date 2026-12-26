// M10, saving into Dropbox and Google Drive (docs/DECISIONS.md 44), in the built file opened from disk, against
// tests/lib/cloud.mjs. The real services are not part of this: docs/MANUAL-TEST.md has the steps for them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { backFromStore, distText, fileWith, launch, openApp, toStore } from '../lib/browser.mjs'
import { fakeCloud } from '../lib/cloud.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'

const t = suite('m10-cloud')
const html = distText()
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m10-'))
const q = (name) => '[data-test="' + name + '"]'
const text = fileWith(html, serializeData(smallWorkspace(3)))
const otherText = fileWith(html, serializeData({ ...smallWorkspace(4), docId: 'w_another_workspace' }))
const onDisk = (name, body) => {
  fs.writeFileSync(path.join(dir, name), body)
  return pathToFileURL(path.join(dir, name)).href
}
const plan = onDisk('plan.html', text)
const blank = onDisk('blank.html', html)
const NO_PICKERS = 'delete window.showOpenFilePicker; delete window.showSaveFilePicker;'
const b = await launch()

const until = async (fn, ms = 12000) => {
  for (const end = Date.now() + ms; ; ) {
    if (await fn()) return true
    if (Date.now() > end) return false
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
}
const status = (page) => page.evaluate(() => window.planfile.file.status)
const at = (page) => page.evaluate(() => window.planfile.file.server.at)
const titles = (file) => parseDataText(extractDataText(file)).records.filter((r) => r.type === 'card' && !r.deleted).map((r) => r.title)
const add = (page, title) => page.evaluate((title) => {
  const s = window.planfile.store
  s.tx('Add', (tx) => void tx.create('card', { list: s.list('list')[0].id, title }))
}, title)
const has = (page, title) => page.evaluate((title) => window.planfile.store.list('card').some((c) => c.title === title), title)
const linked = (page) => until(async () => { const s = await status(page); return s.state === 'linked' && !s.dirty && !s.saving })
const unexpected = (page) => page.errors.filter((e) => !/Failed to load resource/.test(e))
const shown = (page, name) => page.waitForSelector(q(name), { timeout: 9000 })

async function device(cloud, url = plan) {
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  return openApp(ctx, url, { view: 'board', init: NO_PICKERS })
}
async function form(page, service) {
  await toStore(page, service)
}
const AUDIENCE = 'https://console.cloud.google.com/auth/audience'
/** Press everything in the form that leads to a page of Google's console. → the pages, all opened without a tie to this one */
const links = (page) => page.evaluate(() => {
  const real = window.open
  const opened = []
  window.open = (url, target, how) => void opened.push(target === '_blank' && how === 'noopener,noreferrer' ? url : [url, target, how])
  for (const el of document.querySelectorAll('[data-test="fm-step"] [data-test="fm-cloud-visit"]')) el.click()
  window.open = real
  return opened
})
/** The whole sign-in, as a person does it; ends at the list of files. */
async function signIn(page, cloud, service) {
  await shown(page, 'fm-cloud-key')
  await page.fill(q('fm-cloud-key'), cloud.KEYS[service])
  if (service === 'drive') await page.fill(q('fm-cloud-secret'), cloud.KEYS.secret)
  await page.click(q('fm-cloud-begin'))
  await shown(page, 'fm-cloud-show')
  if (service === 'dropbox') {
    const [popup] = await Promise.all([page.context().waitForEvent('page'), page.click(q('fm-cloud-show'))])
    await popup.waitForLoadState()
    const address = popup.url()
    await popup.close()
    await page.fill(q('fm-cloud-paste'), ' ' + cloud.allow(address) + ' ')
    await page.click(q('fm-cloud-finish'))
  }
}
async function connect(page, cloud, service) {
  await form(page, service)
  await signIn(page, cloud, service)
  await page.click(q('fm-cloud-use'), { timeout: 15000 })
  return linked(page)
}

/** Scenarios may run side by side: each closes the contexts of its own cloud, and no others. */
async function scenario(name, fn) {
  const cloud = await fakeCloud()
  cloud.contexts = []
  try {
    await fn(name + ': ', cloud)
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
  for (const ctx of cloud.contexts) await ctx.close()
}

await Promise.all(['dropbox', 'drive'].map((service) => scenario(service, async (n, cloud) => {
  const host = service === 'dropbox' ? 'Dropbox' : 'Google Drive'
  const page = await device(cloud)
  await page.waitForTimeout(500)
  t.eq([cloud.log.length, cloud.strays.length], [0, 0], n + 'a page from disk that was never connected sends nothing')

  // a new file, by the form
  await form(page, service)
  await signIn(page, cloud, service)
  if (service === 'drive') t.eq(await page.textContent(q('fm-cloud-code')), 'ABCD-EFGH', n + 'the code Google wants is on the screen')
  await page.waitForSelector(q('fm-cloud-create'), { timeout: 15000 })
  await page.click(q('fm-cloud-create'))
  t.ok(await linked(page), n + 'signed in, and this workspace was put there as a new file')
  const [id] = Array.from(cloud.files.keys())
  t.eq([cloud.files.size, (await at(page)).host, (await at(page)).cloud], [1, host, service], n + 'one file was made, and the page is connected to it')
  t.eq(await backFromStore(page, service), 'This page saves there now', n + 'Settings is still open, at the list of connections, which says so')
  t.ok((await page.textContent(q('file-chip'))).includes(' on ' + host) , n + 'the chip names the service')
  await add(page, 'Zażółć 計画')
  t.ok(await until(() => titles(cloud.text(id)).includes('Zażółć 計画')), n + 'a change is saved there, in any script')

  // the secrets stay where they belong
  const inFile = cloud.text(id)
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => /refresh-1|access-|g-secret|dbx-key/.test(localStorage.getItem(k))).map((k) => k.replace(/:[^:]*$/, '')).sort())
  const data = await page.evaluate(() => JSON.stringify([window.planfile.store.data(), window.planfile.journal, window.planfile.file.server, window.planfile.file.status]))
  t.ok(!/refresh-1|access-\d|g-secret|dbx-key|g-id\.apps/.test(inFile + data), n + 'neither the keys nor the sign-in are in the file, the journal or the status')
  t.eq(kept, ['planfile:cloud-app', 'planfile:cloud-auth'], n + 'they are in the two places in localStorage meant for them, and no draft holds them')
  t.eq(cloud.log.filter((e) => e.cookie || e.referer).length, 0, n + 'no request carries a cookie or says where it comes from')

  // loaded again: connected again, with what another device saved meanwhile
  const two = await device(cloud)
  t.ok(await connect(two, cloud, service), n + 'a second device connects to the same file')
  t.ok(await has(two, 'Zażółć 計画'), n + 'and shows what the first one saved')
  await add(two, 'From two')
  t.ok(await until(() => has(page, 'From two')), n + 'the first one sees a change of the second by itself')
  await page.reload()
  t.ok((await linked(page)) && (await has(page, 'From two')), n + 'loaded again from disk, the page is connected again without a question')

  // both at once
  await linked(two)
  await Promise.all([add(page, 'A at once'), add(two, 'B at once')])
  t.ok(await until(async () => ['A at once', 'B at once'].every((x) => titles(cloud.text(id)).includes(x)) && (await has(page, 'B at once')) && (await has(two, 'A at once')), 25000), n + 'two devices that save at once end up with both changes')

  // an access token that ran out, and a sign-in that was withdrawn
  await linked(page)
  cloud.opts.expire = true
  await add(page, 'After the token ran out')
  t.ok(await until(() => titles(cloud.text(id)).includes('After the token ran out')), n + 'a token that ran out is renewed, and nobody is asked')
  await two.context().close()
  await linked(page)
  cloud.opts.withdrawn = true
  cloud.opts.expire = true
  await add(page, 'After it was withdrawn')
  t.ok(await until(async () => (await status(page)).state === 'needs-permission'), n + 'a withdrawn sign-in pauses saving')
  cloud.opts.withdrawn = false
  cloud.opts.pending = 0
  await page.click(q('file-signin'))
  if (service === 'drive') {
    // What somebody meets every week whose app at Google is still in testing.
    await shown(page, 'fm-cloud-key')
    const words = await page.textContent(q('fm-step'))
    t.ok(/leave both fields empty/.test(words), n + 'the form says that the keys are still there')
    t.ok(/every 7 days/.test(words) && /Publish app/.test(words), n + 'and what to do when Google asks for a sign-in every week')
    t.eq(await links(page), [AUDIENCE], n + 'with the page where that is done, and without the directions for a new app')
    await page.click(q('fm-cloud-begin'))
  } else await signIn(page, cloud, service)
  t.ok(await until(() => titles(cloud.text(id)).includes('After it was withdrawn')), n + 'and after a new sign-in the change goes out')

  // stop
  await linked(page)
  t.eq(await backFromStore(page, service), 'This page saves there now', n + '"Sign in" on the board leads to the same form in Settings, and it stays open too')
  await page.click(q('file-chip'))
  await page.click(q('fm-leave'))
  await until(async () => (await at(page)) === null)
  await page.waitForTimeout(300)
  const seen = cloud.log.length
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await page.waitForTimeout(500)
  t.eq([await at(page), cloud.log.length], [null, seen], n + 'after "Stop saving to…" the page is on its own, also when it is loaded again')
  t.eq([cloud.strays, unexpected(page)], [[], []], n + 'nothing else was ever asked, and there are no console errors')
})))

await scenario('drive covers a save', async (n, cloud) => {
  const id = cloud.add('drive', 'plan.html', text)
  const page = await device(cloud)
  t.ok(await connect(page, cloud, 'drive'), n + 'connected')
  // Another device saves after the look at the version and before the write, and is then switched off for good.
  cloud.opts.covered = () => {
    const now = parseDataText(extractDataText(cloud.text(id)))
    const card = now.records.find((r) => r.type === 'card' && !r.deleted && r.title)
    const stamp = now.hlc
    cloud.save(id, fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: now.records.map((r) => (r === card ? { ...r, title: 'Written underneath', fu: { ...r.fu, title: stamp } } : r)) })))
  }
  await add(page, 'Written on top')
  t.ok(await until(() => ['Written underneath', 'Written on top'].every((x) => titles(cloud.text(id)).includes(x))), n + 'a save this page covered is found in the history of the file and merged back in')
  t.ok(await linked(page), n + 'and the page is at rest again')
})

await scenario('an empty page', async (n, cloud) => {
  cloud.add('dropbox', 'other.html', otherText)
  const page = await device(cloud, blank)
  await form(page, 'dropbox')
  await signIn(page, cloud, 'dropbox')
  await page.click(q('fm-cloud-use'))
  await page.click(q('fm-cloud-open'))
  t.ok(await until(async () => (await page.evaluate(() => window.planfile.store.docId)) === 'w_another_workspace'), n + 'opens the workspace that is in the cloud, after it said that it is another one')
  await linked(page)
  t.eq(await backFromStore(page, 'dropbox'), 'This page saves there now', n + 'with Settings still open')
  await page.reload()
  t.ok(await until(async () => (await page.evaluate(() => window.planfile.store.docId)) === 'w_another_workspace' && (await status(page)).state === 'linked'), n + 'and goes back to it when it is loaded again')
  t.eq(await page.evaluate(() => window.planfile.file.draft), null, n + 'with nothing left over')
})

await scenario('offline', async (n, cloud) => {
  const id = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud)
  t.ok(await connect(page, cloud, 'dropbox'), n + 'connected')
  cloud.opts.down = true
  await page.reload()
  await shown(page, 'file-again')
  t.ok((await page.textContent(q('banners'))).includes('was not reached'), n + 'loaded without a network, the page says that it did not reach its file')
  await add(page, 'Written offline')
  await page.waitForTimeout(1300)
  cloud.save(id, cloud.text(id).replace('</html>', '</html>\n'))
  cloud.opts.down = false
  await page.click(q('file-again'))
  t.ok((await until(() => titles(cloud.text(id)).includes('Written offline'))) && (await linked(page)), n + '"Try again" reaches it, and what was written meanwhile goes out')
})

await scenario('refusals', async (n, cloud) => {
  cloud.add('dropbox', 'notes.html', '<html>something else</html>')
  const page = await device(cloud)
  const said = async () => { await page.waitForSelector(q('fm-cloud-error') + ':not([hidden])'); return page.textContent(q('fm-cloud-error')) }
  await form(page, 'drive')
  await page.fill(q('fm-cloud-key'), 'a desktop client')
  await page.fill(q('fm-cloud-secret'), 'x')
  await page.click(q('fm-cloud-begin'))
  t.ok((await said()).includes('TVs and Limited Input devices'), n + 'a client ID Google does not take: says which type it has to be')
  await page.click(q('fm-back'))
  await form(page, 'dropbox')
  await page.fill(q('fm-cloud-key'), cloud.KEYS.dropbox)
  await page.click(q('fm-cloud-begin'))
  await page.fill(q('fm-cloud-paste'), 'a wrong code')
  await page.click(q('fm-cloud-finish'))
  t.ok((await said()).includes('not accepted'), n + 'a wrong code is refused, and the field is still there')
  await page.click(q('fm-cloud-again'))
  await signIn(page, cloud, 'dropbox')
  await page.click(q('fm-cloud-use'))
  t.eq([await said(), (await status(page)).state, cloud.text('id:1')], ['That file is not a Planfile file.', 'unsupported', '<html>something else</html>'], n + 'a file that is none of Planfile\u2019s is left alone')
  cloud.opts.full = true
  await page.click(q('fm-cloud-create'))
  t.ok(await until(async () => (await said()).includes('no room')), n + 'an account without room says so')
})

await scenario('directions for Google Drive', async (n, cloud) => {
  const page = await device(cloud)
  await form(page, 'drive')
  await shown(page, 'fm-cloud-steps')
  const steps = await page.locator(q('fm-cloud-steps') + ' > li').allTextContents()
  const step = (words) => steps.findIndex((x) => x.includes(words))
  const order = ['Google Drive API', 'External', '/auth/drive.file', 'Publish app', 'TVs and Limited Input devices'].map(step)
  t.ok(order[0] > 0 && order.every((at, i) => i === 0 || at > order[i - 1]), n + 'a step each, in the order Google wants them', order)
  t.ok(/every 7 days/.test(steps[step('Publish app')]), n + 'publishing says what happens without it')
  t.ok(/right away/.test(steps[step('TVs and Limited Input devices')]), n + 'the secret is to be copied while Google still shows it')
  const console_ = 'https://console.cloud.google.com/'
  t.eq(await links(page), ['projectcreate', 'apis/library/drive.googleapis.com', 'auth/overview', 'auth/scopes', 'auth/audience', 'auth/clients'].map((x) => console_ + x), n + 'every step opens the page it is done on, in a tab that learns nothing about this one')
  t.eq(await page.evaluate(() => {
    const real = window.open
    let opened = 0
    window.open = () => void opened++
    for (const x of ['https://elsewhere.invalid/', 'constructor', '', undefined]) window.planfile.file.cloud.visit(x)
    window.open = real
    return opened
  }), 0, n + 'and nothing but those pages can be opened that way')
  t.eq(cloud.log.length + cloud.strays.length, 0, n + 'and showing them sends nothing')

  // the client was deleted at Google, or its secret replaced: the directions are needed again
  await signIn(page, cloud, 'drive')
  await page.waitForSelector(q('fm-cloud-create'), { timeout: 15000 })
  await page.click(q('fm-cloud-signout'))
  await form(page, 'drive')
  await shown(page, 'fm-cloud-key')
  t.eq(await page.locator(q('fm-cloud-steps')).count(), 0, n + 'with the keys kept, the directions are gone')
  await page.fill(q('fm-cloud-secret'), 'an old secret')
  await page.click(q('fm-cloud-begin'))
  await shown(page, 'fm-cloud-steps')
  t.ok(!/leave both fields empty/.test(await page.textContent(q('fm-step'))), n + 'keys that Google does not take bring them back')
  t.ok(await page.evaluate(() => {
    const box = document.querySelector('[data-test="fm-cloud-error"]').getBoundingClientRect()
    return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight
  }), n + 'and what went wrong is in sight')

  const ctx = await b.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  const phone = await openApp(ctx, plan, { view: 'board', init: NO_PICKERS })
  await form(phone, 'drive')
  await shown(phone, 'fm-cloud-steps')
  t.eq(await phone.evaluate(() => [...document.querySelectorAll('[data-test="fm-cloud-visit"]')].map((a) => Math.round(a.getBoundingClientRect().height)).filter((x) => x < 40)), [], n + 'on a touch screen each of them is at least 40 px high')
})

await scenario('a narrow phone', async (n, cloud) => {
  cloud.add('dropbox', 'A_long_name_without_a_space_'.repeat(4) + '.html', text)
  const page = await device(cloud)
  await page.setViewportSize({ width: 320, height: 640 })
  const wide = () => page.evaluate(() => {
    const sheet = document.querySelector('[data-test="settings"]')
    return [sheet.parentNode.scrollWidth - sheet.parentNode.clientWidth, document.documentElement.scrollWidth - innerWidth]
  })
  for (const id of ['webdav', 'drive', 'nextcloud', 's3', 'dropbox']) {
    if (id !== 'webdav') await page.click(q('fm-back'))
    await form(page, id)
    t.eq(await wide(), [0, 0], n + 'the form for ' + id + ' fits into 320 px')
    if (id === 'drive') t.eq(await page.evaluate(() => { const box = document.querySelector('[data-test="fm-step"]').getBoundingClientRect(); return [box.top >= 0, box.top < innerHeight] }), [true, true], n + 'and starts at its directions, not below them')
  }
  await signIn(page, cloud, 'dropbox')
  await shown(page, 'fm-cloud-use')
  const clear = await page.evaluate(() => {
    const item = document.querySelector('[data-test="fm-cloud-files"] li')
    const name = document.createRange()
    name.selectNodeContents(item.querySelector('.pf-fs-item-title'))
    return name.getBoundingClientRect().right <= item.querySelector('button').getBoundingClientRect().left
  })
  t.eq([await wide(), clear], [[0, 0], true], n + 'and so does the list of files: a long name breaks, clear of its button')
})

await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
