// M15, a second place to save into (docs/DECISIONS.md 57), in the built file opened from disk: Dropbox and Google Drive
// of tests/lib/cloud.mjs, and the S3 storage of tests/lib/stores.mjs. Most of it is about what goes wrong.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { distText, fileWith, launch, openApp, toSettings, toStore } from '../lib/browser.mjs'
import { fakeCloud } from '../lib/cloud.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { NC, S3, startStores } from '../lib/stores.mjs'
import { extractDataText, parseDataText, serializeData } from '../../src/core/format.js'

const t = suite('m15-second')
const html = distText()
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m15-'))
const own = smallWorkspace(3)
const text = fileWith(html, serializeData(own))
const otherText = fileWith(html, serializeData({ ...smallWorkspace(4), docId: 'w_another_workspace' }))
fs.writeFileSync(path.join(dir, 'plan.html'), text)
const q = (name) => '[data-test="' + name + '"]'
const plan = pathToFileURL(path.join(dir, 'plan.html')).href
const DAY = 86400000
const noPickers = 'delete window.showOpenFilePicker; delete window.showSaveFilePicker;'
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
const state = async (page) => ((await second(page)) || {}).state || null
const call = (page, name, arg) => page.evaluate(([name, arg]) => window.planfile.file[name](arg).then((value) => ({ value }), (err) => ({ code: err.code, info: err.info || null })), [name, arg])
const retry = (page, old) => call(page, 'retrySecond', { old })
const add = (page, title) => page.evaluate((title) => {
  const s = window.planfile.store
  s.tx('Add', (tx) => void tx.create('card', { list: s.list('list')[0].id, title }))
}, title)
const has = (page, title) => page.evaluate((title) => window.planfile.store.list('card').some((c) => c.title === title), title)
const saved = (page) => until(async () => { const s = await status(page); return s.state === 'linked' && !s.dirty && !s.saving })
const equal = (page) => until(async () => (await state(page)) === 'saved', 25000)
const writes = (cloud) => cloud.log.filter((e) => e.path.startsWith('/2/files/upload') || (e.path.startsWith('/upload/') && e.method !== 'GET')).length
const kept = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('planfile:cloud-second:')).map((k) => JSON.parse(localStorage.getItem(k))))
const unexpected = (page) => page.errors.filter((e) => !/Failed to load resource/.test(e))

/**
 * A page that is signed in to both services. The keys go into the storage once the page is there: a browser under load gives
 * a page an empty storage after a reload when an init script touches it before the page exists.
 */
async function device(cloud) {
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  return signIn(await openApp(ctx, plan, { view: 'board', init: noPickers }), [['app:dropbox', { key: cloud.KEYS.dropbox }], ['auth:dropbox', { refresh: 'refresh-1' }], ['app:drive', { key: cloud.KEYS.drive, secret: cloud.KEYS.secret }], ['auth:drive', { refresh: 'refresh-1' }]])
}
async function signIn(page, keys) {
  await page.evaluate((keys) => keys.forEach(([k, v]) => localStorage.setItem('planfile:cloud-' + k, JSON.stringify(v))), keys)
  return page
}
/** That page, saving into Dropbox, and into Drive as well. → { page, one, two }: the ids of the files */
async function both(cloud) {
  const one = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud)
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  const got = await call(page, 'connectSecond', { service: 'drive', how: 'create', name: 'plan.html' })
  return { page, one, two: got.value && got.value.id }
}
/** The sign-in to Google Drive, as a person does it in the form. */
async function signInByHand(page, cloud) {
  await page.waitForSelector(q('fm-cloud-key'))
  await page.fill(q('fm-cloud-key'), cloud.KEYS.drive)
  await page.fill(q('fm-cloud-secret'), cloud.KEYS.secret)
  await page.click(q('fm-cloud-begin'))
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
  for (const server of cloud.servers) server.close()
}
const all = []
const run = (name, fn) => void all.push(() => scenario(name, fn))

run('both places', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  const at = await second(page)
  t.eq([at.cloud, at.host, at.name, at.state, at.error], ['drive', 'Google Drive', 'plan.html', 'saved', null], n + 'a new file in the second place, which is up to date at once')
  t.eq([(await status(page)).state, (await page.evaluate(() => window.planfile.file.server.at.cloud))], ['linked', 'dropbox'], n + 'the main place is what it was')
  t.eq(titles(cloud.text(two)).sort(), titles(text).sort(), n + 'it holds the workspace')
  await add(page, 'Goes to both')
  t.ok(await until(() => titles(cloud.text(one)).includes('Goes to both'), 6000), n + 'a change goes to the main place at its usual pace')
  t.ok(!titles(cloud.text(two)).includes('Goes to both'), n + 'which does not wait for the second one')
  t.eq(await state(page), 'behind', n + 'and the second is said to be behind')
  t.ok(await until(() => titles(cloud.text(two)).includes('Goes to both'), 16000), n + 'then it goes there too, by itself')
  t.ok(await equal(page), n + 'and the page says so')
  t.eq([(await call(page, 'connectSecond', { service: 's3', how: 'create', name: 'x.html' })).code, (await second(page)).id], ['E_SERVER_AUTH', two], n + 'a service without a sign-in is refused, and what there was stays')
  const list = await call(page, 'connectSecond', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  t.eq([list.code, (await second(page)).id], ['E_STATE', two], n + 'the file of the main place cannot be the second one too; what there was stays')
  t.eq(await page.evaluate(async (id) => {
    const { cloud } = window.planfile.file
    const { rev } = await cloud.look('drive', { id })
    return [(await cloud.list('drive')).map((f) => [f.used, f.second]), await cloud.remove('drive', { id, rev }).then(() => 'deleted', (err) => err.code)]
  }, two), [[[false, true]], 'E_STATE'], n + 'its file is marked in the list, and cannot be deleted from here')
  const before = writes(cloud)
  await page.waitForTimeout(11000)
  t.eq(writes(cloud), before, n + 'an idle page writes nothing, in either place')

  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.ok((await saved(page)) && (await equal(page)), n + 'loaded again, it is connected to both')
  t.eq([writes(cloud), (await second(page)).id], [before, two], n + 'without writing anything')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('both ways', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  const far = await device(cloud)
  await call(far, 'connectCloud', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  await add(far, 'From the other side')
  await saved(far)
  t.ok(await until(() => has(page, 'From the other side'), 45000), n + 'what another device saves into the second place arrives here by itself')
  t.ok(await until(() => titles(cloud.text(one)).includes('From the other side')), n + 'and goes on into the main place')
  // a hand edit: the same header, another title
  await equal(page)
  const card = dataOf(cloud.text(two)).records.find((r) => r.type === 'card' && r.title === 'From the other side')
  await call(far, 'unlink')
  cloud.save(two, cloud.text(two).replace('"From the other side"', '"Changed by hand"'))
  await retry(page)
  t.ok((await has(page, 'Changed by hand')) && card, n + 'an edit by hand in the second file counts, as it does in the main one')
  t.ok(await until(() => titles(cloud.text(one)).includes('Changed by hand')), n + 'and goes on too')
})

run('crosswise', async (n, cloud) => {
  const { page: a, one, two } = await both(cloud)
  const c = await device(cloud)
  await call(c, 'connectCloud', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  const got = await call(c, 'connectSecond', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  t.eq(got.value && got.value.state, 'saved', n + 'two devices with both places, the other way round')
  await Promise.all([add(a, 'From A'), add(c, 'From C')])
  const every = async () => ['From A', 'From C'].every((x) => titles(cloud.text(one)).includes(x) && titles(cloud.text(two)).includes(x)) && (await has(a, 'From C')) && (await has(c, 'From A'))
  t.ok(await until(every, 40000), n + 'both changes end up in both places and on both devices')
  await Promise.all([a, c].map((p) => p.evaluate(() => window.planfile.file.saveNow())))
  for (const p of [a, c, a, c]) await retry(p)
  await Promise.all([saved(a), saved(c), equal(a), equal(c)])
  const before = writes(cloud)
  for (const p of [a, c, a, c]) await retry(p)
  await a.waitForTimeout(12000)
  t.eq(writes(cloud), before, n + 'and then nobody writes any more')
  t.eq(dataOf(cloud.text(one)).records, dataOf(cloud.text(two)).records, n + 'the two files hold the same')
})

run('the second is down', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  cloud.opts.down = 'drive'
  await add(page, 'While it was down')
  await retry(page)
  t.eq([await state(page), (await second(page)).error.code], ['error', 'E_SERVER_DOWN'], n + 'it is said')
  t.ok((await saved(page)) && titles(cloud.text(one)).includes('While it was down'), n + 'the main place saves as ever')
  await add(page, 'Another one')
  t.ok(await saved(page), n + 'again and again')
  cloud.opts.down = false
  t.ok(await until(() => titles(cloud.text(two)).includes('Another one'), 35000), n + 'when it is back, it catches up by itself')
  t.ok(titles(cloud.text(two)).includes('While it was down') && (await equal(page)), n + 'with everything')
})

run('the main place is down', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  cloud.opts.down = 'dropbox'
  await add(page, 'Only one is there')
  t.ok(await until(() => titles(cloud.text(two)).includes('Only one is there'), 25000), n + 'the second place gets the change')
  const st = await status(page)
  t.eq([st.state, st.dirty], ['error', true], n + 'the page does not claim to be saved')
  t.ok(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('planfile:draft:'))), n + 'and keeps its draft')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.ok(await until(() => has(page, 'Only one is there'), 20000), n + 'loaded again without the main place, the work comes from the second')
  cloud.opts.down = false
  await call(page, 'retryCloud')
  t.ok(await until(() => titles(cloud.text(one)).includes('Only one is there'), 20000), n + 'and reaches the main place when that is back')
})

run('the sign-in ends', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  cloud.opts.withdrawn = 'drive'
  cloud.opts.expire = true
  await add(page, 'After seven days')
  await saved(page)
  await retry(page)
  t.eq([await state(page), (await status(page)).state], ['signin', 'linked'], n + 'the second place wants a sign-in, the main one goes on')
  t.ok(titles(cloud.text(one)).includes('After seven days'), n + 'and has the change')
  cloud.opts.withdrawn = false
  await page.evaluate(() => localStorage.setItem('planfile:cloud-auth:drive', JSON.stringify({ refresh: 'refresh-1' })))
  await retry(page)
  t.ok((await state(page)) === 'saved' && titles(cloud.text(two)).includes('After seven days'), n + 'signed in again, it catches up')
})

run('a write breaks off', async (n, cloud) => {
  const { page, two } = await both(cloud)
  const was = cloud.text(two)
  await add(page, 'Broken off')
  cloud.opts.broken = ''
  await saved(page)
  cloud.opts.broken = 'before'
  await retry(page)
  t.eq([await state(page), cloud.text(two) === was], ['error', true], n + 'before anything was stored: the old file is whole')
  cloud.opts.broken = 'after'
  await retry(page)
  t.eq(await state(page), 'error', n + 'after it was stored, without an answer: that counts as not saved')
  const count = titles(cloud.text(two)).length
  await retry(page)
  t.eq([await state(page), titles(cloud.text(two)).length, titles(cloud.text(two)).filter((x) => x === 'Broken off').length], ['saved', count, 1], n + 'the next look finds it there: nothing is lost and nothing is there twice')
})

run('files that are not to be written', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  const mine = cloud.text(two)
  const newer = text.replace(/"schema":\s*\d+/, '"schema":99')
  for (const [what, body, code] of [['another workspace', otherText, 'E_DIFFERENT_DOC'], ['something else', '<html>notes</html>', 'E_NOT_PLANFILE'], ['a newer Planfile', newer, 'E_NEWER_SCHEMA']]) {
    cloud.save(two, body)
    await add(page, 'Beside ' + what)
    await retry(page)
    const now = await second(page)
    t.eq([now.state, now.error && now.error.code, cloud.text(two) === body], ['paused', code, true], n + what + ': the second place pauses, and the file is left alone')
    t.ok((await saved(page)) && titles(cloud.text(one)).includes('Beside ' + what), n + what + ': the main place goes on')
  }
  t.ok(!(await has(page, 'Card 4')) || titles(text).includes('Card 4'), n + 'nothing of the other workspace came in')
  cloud.save(two, mine)
  await retry(page)
  t.ok((await state(page)) === 'saved' && titles(cloud.text(two)).includes('Beside a newer Planfile'), n + 'once it can be used again, it goes on')
  cloud.files.get(two).trashed = true
  cloud.files.delete(two)
  await add(page, 'After it was deleted')
  await retry(page)
  t.eq([(await second(page)).state, (await second(page)).error.code, cloud.files.size], ['paused', 'E_SERVER_GONE', 1], n + 'a file that was deleted does not come back by itself')
})

run('closed while it is behind', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  cloud.opts.down = 'drive'
  await add(page, 'Just before closing')
  t.ok(await saved(page), n + 'saved in the main place')
  const ctx = page.context()
  await page.close()
  cloud.opts.down = false
  t.ok(!titles(cloud.text(two)).includes('Just before closing') && titles(cloud.text(one)).includes('Just before closing'), n + 'the second one lacks the change')
  const next = await openApp(ctx, plan, { view: 'board' })
  await next.evaluate(() => window.planfile.whenReady)
  t.ok(await until(() => titles(cloud.text(two)).includes('Just before closing'), 20000), n + 'and has it when the page is opened again')
})

for (const old of ['merge', 'delete']) run('away for long, ' + old, async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  await page.evaluate(() => window.planfile.store.tx('Age', (tx) => void tx.update('ws', { settings: { purgeDays: 90 } }))) // the fixture keeps everything for ever
  await saved(page)
  await retry(page)
  const stamp = (Date.now() - 200 * DAY).toString(36).padStart(9, '0') + '00abcd'
  const data = dataOf(cloud.text(two))
  const list = data.records.find((r) => r.type === 'list').id
  const model = data.records.find((r) => r.type === 'card')
  const ghost = { ...model, id: 'k_ghost_of_old', list, title: 'Deleted long ago', c: stamp, fu: {} }
  const dead = { ...ghost, id: 'k_dead_for_long', deleted: true }
  const fresh = { ...model, id: 'k_fresh_there', title: 'Added there last week', c: (Date.now() - 7 * DAY).toString(36).padStart(9, '0') + '00abcd', fu: {} }
  const body = fileWith(html, serializeData({ ...data, rev: data.rev + 1, savedAt: new Date(Date.now() - DAY).toISOString(), records: [...data.records, ghost, dead, fresh] }))
  // it is known here when the two were last equal
  await page.evaluate((at) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('planfile:cloud-second:')) localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), at }))
  }, new Date(Date.now() - 100 * DAY).toISOString())
  cloud.save(two, body)
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.ok(await until(async () => (await state(page)) === 'paused'), n + 'the second place pauses')
  const { error } = await second(page)
  t.eq([error.code, error.info.cards, cloud.text(two) === body, await has(page, 'Deleted long ago')], ['E_STALE', 1, true, false], n + 'and says how many cards it is about; nothing is merged or written')
  t.eq(await kept(page).then((x) => x.length), 1, n + 'it is still remembered')
  await retry(page)
  t.eq(await state(page), 'paused', n + 'trying again without an answer changes nothing')
  await retry(page, old)
  t.eq([await state(page), await has(page, 'Deleted long ago'), titles(cloud.text(two)).includes('Deleted long ago')], ['saved', old === 'merge', old === 'merge'], n + (old === 'merge' ? 'the card is back in both' : 'the card is gone from both'))
  t.ok((await has(page, 'Added there last week')) && titles(cloud.text(two)).includes('Added there last week'), n + 'a newer card of that file comes in either way')
  t.ok(!(await page.evaluate(() => window.planfile.store.get('k_dead_for_long', { deleted: true }))) && !cloud.text(two).includes('k_dead_for_long'), n + 'what the file still knew to be deleted, long ago, is not taken in')
  if (old === 'merge') t.ok(await until(() => titles(cloud.text(one)).includes('Deleted long ago')), n + 'and in the main place')
  else t.ok(dataOf(cloud.text(two)).records.some((r) => r.id === 'k_ghost_of_old' && r.deleted), n + 'as deleted, so that it does not come back from another device')
  t.ok((await page.evaluate(async () => (await window.planfile.file.snapshots()).filter((s) => s.reason === 'merge').length)) >= 2, n + 'what both held is kept as snapshots')
})

run('another workspace takes the tab', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  const other = cloud.add('dropbox', 'other.html', otherText)
  await add(page, 'Just before')
  await page.evaluate((id) => {
    const { file } = window.planfile
    void file.retrySecond() // under way while the tab changes hands
    return file.connectCloud({ service: 'dropbox', how: 'open', file: { id, name: 'other.html' } })
  }, other)
  t.eq(await second(page), null, n + 'the second place belongs to the workspace, not to the tab')
  await add(page, 'Of the other one')
  await saved(page)
  await page.waitForTimeout(11000)
  t.ok(!titles(cloud.text(two)).includes('Of the other one') && dataOf(cloud.text(two)).docId === own.docId, n + 'nothing of the new workspace goes there')
  t.ok(!titles(cloud.text(other)).includes('Just before'), n + 'and nothing of the old one comes along')
  await call(page, 'connectCloud', { service: 'dropbox', how: 'open', file: { id: one, name: 'plan.html' } })
  t.eq(((await second(page)) || {}).id, two, n + 'it is there again with its workspace')

  await call(page, 'connectCloud', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  t.eq([await second(page), await kept(page)], [null, []], n + 'when the main place moves into that file, there is no second one any more')
})

run('stop', async (n, cloud) => {
  const { page, two } = await both(cloud)
  await page.evaluate(() => window.planfile.file.leaveSecond())
  t.eq([await second(page), await kept(page), (await status(page)).state], [null, [], 'linked'], n + 'the second place is let go, the main one is not')
  await add(page, 'After it was let go')
  await saved(page)
  await page.waitForTimeout(11000)
  t.ok(!titles(cloud.text(two)).includes('After it was let go'), n + 'and nothing goes there any more')
  await call(page, 'connectSecond', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  t.ok(titles(cloud.text(two)).includes('After it was let go'), n + 'connected again, it catches up at once')
  await call(page, 'unlink')
  t.eq([await second(page), await kept(page)], [null, []], n + '"Stop saving" of the main place ends both')
  const seen = cloud.log.length
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await page.waitForTimeout(500)
  t.eq([cloud.log.length, await call(page, 'connectSecond', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } }).then((x) => x.code)], [seen, 'E_STATE'], n + 'then the page is on its own, and a second place needs a first one')
})

run('let go while a request is under way', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  const hold = () => {
    let release
    const until = new Promise((resolve) => (release = resolve))
    cloud.opts.hold = { service: 'drive', until, held: 0 }
    return () => {
      cloud.opts.hold = null
      release()
    }
  }
  const inThere = (title) => {
    const now = dataOf(cloud.text(two))
    const model = now.records.find((r) => r.type === 'card')
    cloud.save(two, fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: [...now.records, { ...model, id: 'k_' + title.toLowerCase().replace(/ /g, '_'), title }] })))
  }
  /** `act` runs while the page reads the second file, which holds a new card. */
  const during = async (title, act) => {
    inThere(title)
    const go = hold()
    const job = retry(page)
    await until(() => cloud.opts.hold.held > 0)
    await act()
    go()
    await job
    await page.waitForTimeout(700)
  }
  await during('Came too late', () => page.evaluate(() => window.planfile.file.leaveSecond()))
  t.eq([await has(page, 'Came too late'), await second(page), await kept(page)], [false, null, []], n + 'what was still being read is not merged any more, and the place stays forgotten')
  await call(page, 'connectSecond', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  t.ok(await has(page, 'Came too late'), n + 'connected again, it is')
  const other = cloud.add('dropbox', 'other.html', otherText)
  await during('Of the first workspace', () => call(page, 'connectCloud', { service: 'dropbox', how: 'open', file: { id: other, name: 'other.html' } }))
  await saved(page)
  t.eq([await has(page, 'Of the first workspace'), titles(cloud.text(other)).includes('Of the first workspace'), dataOf(cloud.text(two)).docId], [false, false, own.docId], n + 'another workspace in the tab gets nothing of it, nor does its file go there')
  await call(page, 'connectCloud', { service: 'dropbox', how: 'open', file: { id: one, name: 'plan.html' } })
  t.ok(await until(() => has(page, 'Of the first workspace')), n + 'and it arrives where it belongs')

  await equal(page)
  const next = await openApp(page.context(), plan, { view: 'board' })
  await next.evaluate(() => window.planfile.whenReady)
  await until(async () => (await state(next)) === 'saved')
  const go = hold()
  await add(page, 'On its way')
  const job = retry(page)
  await until(() => cloud.opts.hold.held > 0)
  await next.evaluate(() => window.planfile.file.leaveSecond())
  go()
  await job
  await page.waitForTimeout(700)
  t.eq([await second(page), await second(next), await kept(page)], [null, null, []], n + 'let go in another tab during a save, it is not remembered again')
})

run('two tabs', async (n, cloud) => {
  const { page: a, two } = await both(cloud)
  const c = await openApp(a.context(), plan, { view: 'board' })
  await c.evaluate(() => window.planfile.whenReady)
  t.ok(await until(async () => ((await second(c)) || {}).id === two), n + 'a second tab has the second place as well')
  await a.evaluate(() => window.planfile.file.leaveSecond())
  await retry(c)
  await retry(c)
  t.eq([await second(c), await kept(c)], [null, []], n + 'let go in one tab, it is let go in the other, which does not bring it back')
  await call(a, 'connectSecond', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  t.ok(await until(async () => ((await second(c)) || {}).id === two), n + 'and chosen in one tab, the other joins in')
  await Promise.all([add(a, 'Tab one'), add(c, 'Tab two')])
  t.ok(await until(() => ['Tab one', 'Tab two'].every((x) => titles(cloud.text(two)).includes(x)), 30000), n + 'both save there without losing anything')
})

run('another device saves right before', async (n, cloud) => {
  // Dropbox refuses such a write, so here it is the second place
  const one = cloud.add('drive', 'plan.html', text)
  const two = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud)
  await call(page, 'connectCloud', { service: 'drive', how: 'link', file: { id: one, name: 'plan.html' } })
  await call(page, 'connectSecond', { service: 'dropbox', how: 'link', file: { id: two, name: 'plan.html' } })
  await add(page, 'Mine')
  await saved(page)
  cloud.opts.beforeWrite = () => {
    const now = dataOf(cloud.text(two))
    const model = now.records.find((r) => r.type === 'card')
    cloud.save(two, fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: [...now.records, { ...model, id: 'k_right_before', title: 'Right before' }] })))
  }
  await retry(page)
  t.eq([await state(page), ['Mine', 'Right before'].every((x) => titles(cloud.text(two)).includes(x)), await has(page, 'Right before')], ['saved', true, true], n + 'the refused write is made good: both changes are there')
})

run('forgotten keys', async (n, cloud) => {
  const { page, one, two } = await both(cloud)
  await page.evaluate(() => ['app', 'auth'].forEach((k) => localStorage.removeItem('planfile:cloud-' + k + ':drive'))) // "Forget" in another page
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await add(page, 'Without the keys')
  t.ok((await saved(page)) && titles(cloud.text(one)).includes('Without the keys'), n + 'the main place connects and saves')
  t.ok(await until(async () => (await state(page)) === 'signin'), n + 'the second one asks for a sign-in')
  await toStore(page, 'drive')
  await signInByHand(page, cloud)
  t.ok(await until(async () => (await state(page)) === 'saved' && titles(cloud.text(two)).includes('Without the keys')), n + 'after which it catches up, without choosing the file again')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('the first sign-in', async (n, cloud) => {
  const one = cloud.add('dropbox', 'plan.html', text)
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  const page = await signIn(await openApp(ctx, plan, { view: 'board', init: noPickers }), [['app:dropbox', { key: cloud.KEYS.dropbox }], ['auth:dropbox', { refresh: 'refresh-1' }]])
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  await toSettings(page, 'connections')
  await page.locator('.pf-fs-item', { hasText: 'Google Drive' }).locator(q('set-second')).click()
  await signInByHand(page, cloud)
  await page.click(q('fm-cloud-create'), { timeout: 15000 })
  t.ok(await until(async () => (await state(page)) === 'saved'), n + 'keys, sign-in, a new file: the second place is there')
  t.eq([(await status(page)).state, await page.evaluate(() => window.planfile.file.server.at.cloud)], ['linked', 'dropbox'], n + 'and the main place is still the main one')
})

run('a browser that keeps nothing', async (n, cloud) => {
  const { page, two } = await both(cloud)
  await page.evaluate(() => window.planfile.file.leaveSecond())
  await page.evaluate(() => {
    const real = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, v) {
      if (String(k).includes('cloud-second')) throw new DOMException('full', 'QuotaExceededError')
      return real.call(this, k, v)
    }
  })
  await call(page, 'connectSecond', { service: 'drive', how: 'link', file: { id: two, name: 'plan.html' } })
  await add(page, 'Not remembered')
  await retry(page)
  t.ok(((await second(page)) || {}).id === two && titles(cloud.text(two)).includes('Not remembered'), n + 'the second place holds for as long as the page is open')
})

run('a main file on disk', async (n, cloud) => {
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  const page = await signIn(await openApp(ctx, '/planfile.html'), [['app:drive', { key: cloud.KEYS.drive, secret: cloud.KEYS.secret }], ['auth:drive', { refresh: 'refresh-1' }]])
  await page.evaluate(async (text) => {
    await window.__t.seed('plan.html', text)
    await window.planfile.file.open(await (await navigator.storage.getDirectory()).getFileHandle('plan.html'))
  }, text)
  const got = await call(page, 'connectSecond', { service: 'drive', how: 'create', name: 'plan.html' })
  t.eq([got.value && got.value.state, (await status(page)).state], ['saved', 'linked'], n + 'a file on disk can have a second place')
  const two = got.value.id
  await add(page, 'From the disk')
  await saved(page)
  await retry(page)
  t.ok(titles(cloud.text(two)).includes('From the disk'), n + 'what is saved on disk goes there')
  const now = dataOf(cloud.text(two))
  const model = now.records.find((r) => r.type === 'card')
  cloud.save(two, fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: [...now.records, { ...model, id: 'k_from_there', title: 'From there' }] })))
  await retry(page)
  await saved(page)
  t.ok(titles(await page.evaluate(() => window.__t.read('plan.html'))).includes('From there'), n + 'and what is saved there comes to the disk')
})

for (const id of ['s3', 'nextcloud']) run(id + ' as the second', async (n, cloud) => {
  const server = await startStores()
  cloud.servers.push(server)
  const one = cloud.add('dropbox', 'plan.html', text)
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  const keys = id === 's3' ? [['app:s3', { address: server.s3, bucket: S3.bucket, region: S3.region, key: S3.key }], ['auth:s3', { secret: S3.secret }]] : [['app:nextcloud', { address: server.nextcloud + '/remote.php/dav/files/' + NC.key + '/', key: NC.key }], ['auth:nextcloud', { secret: NC.secret }]]
  const page = await signIn(await openApp(ctx, plan, { view: 'board', init: noPickers }), [['app:dropbox', { key: cloud.KEYS.dropbox }], ['auth:dropbox', { refresh: 'refresh-1' }], ...keys])
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  const got = await call(page, 'connectSecond', { service: id, how: 'create', name: 'plan.html' })
  t.eq(got.value && got.value.state, 'saved', n + 'a new file', got)
  const [where, file] = [...server.files.entries()].find(([, f]) => titles(f.text).length > 0)
  await add(page, 'To the store')
  await saved(page)
  await retry(page)
  t.ok(titles(server.files.get(where).text).includes('To the store'), n + 'a change goes there')
  const now = dataOf(server.files.get(where).text)
  const model = now.records.find((r) => r.type === 'card')
  server.files.set(where, { ...file, text: fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: [...now.records, { ...model, id: 'k_from_there', title: 'From there' }] })), tag: '"another"' })
  await retry(page)
  t.ok(await until(() => titles(cloud.text(one)).includes('From there')), n + 'and what is saved there reaches the main place')
  await page.evaluate((id) => ['app', 'auth'].forEach((k) => localStorage.removeItem('planfile:cloud-' + k + ':' + id)), id)
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  t.ok((await saved(page)) && (await until(async () => (await state(page)) === 'signin')), n + 'its keys forgotten and the page loaded again, the main place connects and this one asks')
  t.eq(unexpected(page), [], n + 'no errors in the page')
})

run('Drive covers a save', async (n, cloud) => {
  const { page, two } = await both(cloud)
  await add(page, 'Written on top')
  cloud.opts.covered = () => {
    const now = dataOf(cloud.text(two))
    const card = now.records.find((r) => r.type === 'card' && !r.deleted && r.title)
    cloud.save(two, fileWith(html, serializeData({ ...now, rev: now.rev + 1, records: now.records.map((r) => (r === card ? { ...r, title: 'Written underneath', fu: { ...r.fu, title: now.hlc } } : r)) })))
  }
  await retry(page)
  t.ok(['Written underneath', 'Written on top'].every((x) => titles(cloud.text(two)).includes(x)) && (await has(page, 'Written underneath')), n + 'a save this page covered is merged back in, in the second place too')
})

run('careless S3', async (n, cloud) => {
  const server = await startStores()
  server.opts.careless = true
  cloud.servers.push(server)
  const one = cloud.add('dropbox', 'plan.html', text)
  const ctx = await b.newContext()
  cloud.contexts.push(ctx)
  await cloud.join(ctx)
  const page = await signIn(await openApp(ctx, plan, { view: 'board', init: noPickers }), [['app:dropbox', { key: cloud.KEYS.dropbox }], ['auth:dropbox', { refresh: 'refresh-1' }], ['app:s3', { address: server.s3, bucket: S3.bucket, region: S3.region, key: S3.key }], ['auth:s3', { secret: S3.secret }]])
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  const no = await call(page, 'connectSecond', { service: 's3', how: 'create', name: 'plan.html' })
  t.eq([no.code, await second(page)], ['E_SERVER_CARELESS', null], n + 'storage that takes no notice of If-Match is asked about here too')
  const yes = await call(page, 'connectSecond', { service: 's3', how: 'link', file: no.info.file, anyway: true })
  t.eq(yes.value && yes.value.state, 'saved', n + 'and used when the person says so')
  await add(page, 'Overwritten by another')
  await saved(page)
  const file = () => [...server.files.values()][0]
  const before = file().text
  await retry(page)
  t.ok(titles(file().text).includes('Overwritten by another'), n + 'written')
  Object.assign(file(), { text: before, tag: '"another"' }) // another device that had read the older version saves over it
  t.ok(await until(() => titles(file().text).includes('Overwritten by another'), 25000), n + 'a save that another device covered is noticed soon, and made good')
})

run('the interface', async (n, cloud) => {
  const one = cloud.add('dropbox', 'plan.html', text)
  const page = await device(cloud)
  const row = (name) => page.locator('.pf-fs-item', { hasText: name }).first().textContent()
  await toSettings(page, 'connections')
  t.eq(await page.locator(q('set-second')).count(), 0, n + 'without a main place there is nothing to add to')
  await call(page, 'connectCloud', { service: 'dropbox', how: 'link', file: { id: one, name: 'plan.html' } })
  await page.waitForSelector(q('set-second'))
  t.eq(await page.locator(q('set-second')).count(), 3, n + 'then the other three services offer it')
  await page.locator(q('set-second')).first().click()
  await page.waitForSelector(q('fm-cloud-create'))
  t.ok((await page.textContent(q('fm-step'))).includes('Google Drive, the second place'), n + 'the form says which place this is')
  await page.click(q('fm-cloud-create'))
  await page.waitForSelector(q('set-second-stop'))
  t.ok((await row('Google Drive')).includes('Also saved here') && (await row('Dropbox')).includes('before the second place'), n + 'both rows say what they are')
  t.eq(await page.locator(q('set-second')).count(), 0, n + 'and there is no third')
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.pf-fm-step, .pf-fs-item, .pf-fm-actions')].every((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 320, height: 700 })
  t.ok(await wide(), n + 'the rows fit 320 px')
  cloud.opts.withdrawn = 'drive'
  cloud.opts.expire = true
  await add(page, 'Needs a sign-in')
  await retry(page)
  await page.click(q('fs-close'))
  await page.click(q('second-open'))
  await page.waitForSelector(q('fm-step'))
  t.ok((await page.textContent(q('fm-step'))).includes('Google Drive, the second place'), n + 'the notice leads to the form of that service')
  t.ok(await wide(), n + 'which fits 320 px')
  await page.click(q('fm-back'))
  await page.click(q('set-second-stop'))
  t.ok(await until(async () => (await second(page)) === null), n + '"Stop" lets go of it')
  t.eq([await page.locator(q('banner-second')).count(), unexpected(page)], [0, []], n + 'and the notice goes too')
})

// A few at a time: each of them opens pages and waits for timers rather than works.
const queue = all.slice()
await Promise.all(Array.from({ length: 7 }, async () => {
  while (queue.length > 0) await queue.shift()()
}))
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
