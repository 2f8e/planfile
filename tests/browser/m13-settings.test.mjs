// M13, Settings (docs/DECISIONS.md 47), in the built file. GitHub is answered for here.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { distText, fileWith, launch, openApp } from '../lib/browser.mjs'
import { smallWorkspace } from '../lib/fixtures.mjs'
import { APP_VERSION } from '../../src/core/version.js'
import { serializeData } from '../../src/core/format.js'

const t = suite('m13-settings')
const q = (name) => '[data-test="' + name + '"]'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m13-'))
fs.writeFileSync(path.join(dir, 'plan.html'), fileWith(distText(), serializeData(smallWorkspace(3))))
const b = await launch()

async function start(github = {}) {
  const ctx = await b.newContext()
  ctx.setDefaultTimeout(9000)
  await ctx.route(/^https:/, (route) => {
    if (github.down) return route.abort()
    if (new URL(route.request().url()).host === 'github.com') return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>GitHub</title>' })
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ tag_name: github.tag }) })
  })
  return openApp(ctx, pathToFileURL(path.join(dir, 'plan.html')).href, { view: 'board' })
}
const menu = async (page, row) => {
  await page.click(q('app-menu'))
  await page.click(q(row))
  await page.waitForSelector(q('settings'))
}
const ws = (page) => page.evaluate(() => {
  const s = window.planfile.store
  const rec = s.get('ws')
  return { name: s.value(rec, 'name'), ...s.value(rec, 'settings') }
})
const theme = (page) => page.evaluate(() => document.querySelector('.pf-app').getAttribute('data-theme'))

async function settings() {
  const page = await start()
  await menu(page, 'menu-settings')
  await page.selectOption(q('set-theme'), 'dark')
  t.eq(await theme(page), 'dark', 'the theme changes at once')
  t.eq(await page.isChecked(q('set-auto')), false, 'a browser driven by a program does not look for new versions')
  await page.check(q('set-auto'))
  t.eq(await page.evaluate(() => window.planfile.updates.info.auto), true, 'until it is switched on here')

  await page.fill(q('set-name'), 'Studio North')
  await page.press(q('set-name'), 'Enter')
  t.eq((await ws(page)).name, 'Studio North', 'Enter renames the workspace')
  await page.fill(q('set-unit'), 'hours')
  await page.press(q('set-unit'), 'Tab')
  t.eq((await ws(page)).estimateUnit, 'hours', 'leaving the field keeps the estimate unit')

  const age = (await ws(page)).archiveDays
  await page.selectOption(q('set-clean'), '30')
  t.eq((await ws(page)).archiveDays, age, 'a clean-up age that is only chosen changes nothing')
  t.ok(/cannot be undone/.test(await page.textContent(q('set-clean-note'))), 'and says what it would do')
  await page.click(q('set-clean-apply'))
  t.eq((await ws(page)).archiveDays, 30, 'the button uses it')
  t.ok(await page.isHidden(q('set-clean-apply')), 'and goes')
  await page.evaluate(() => window.planfile.store.undo())
  t.eq([(await ws(page)).archiveDays, await page.inputValue(q('set-clean'))], [age, String(age || 0)], 'Undo is shown in the open sheet')
  t.eq((await ws(page)).estimateUnit, 'hours', 'and takes back that one step only')
  await page.evaluate(() => {
    const s = window.planfile.store
    s.tx('Rename', (tx) => tx.update('ws', { name: 'From elsewhere' }))
  })
  t.eq(await page.inputValue(q('set-name')), 'From elsewhere', 'a change from elsewhere is shown too')
  t.eq(page.errors, [], 'no errors in the page')
  await page.context().close()
}

async function logins() {
  const page = await start()
  await menu(page, 'menu-settings')
  t.eq(await page.textContent(q('set-no-logins')), 'No sign-in is kept in this browser.', 'nothing is kept at first')
  await page.click(q('fs-close'))
  await page.evaluate(() => {
    localStorage.setItem('planfile:cloud-app:s3', JSON.stringify({ address: 'https://s3.example', bucket: 'plans', region: 'x', key: 'K' }))
    localStorage.setItem('planfile:cloud-auth:s3', JSON.stringify({ secret: 'hush' }))
    localStorage.setItem('planfile:cloud-app:dropbox', JSON.stringify({ key: 'K' }))
  })
  await menu(page, 'menu-settings')
  const items = () => page.locator(q('set-logins') + ' li').allInnerTexts()
  t.eq((await items()).map((x) => x.split('\n')[0]), ['Dropbox', 'S3'], 'the services something is kept for')
  t.ok(!(await page.textContent(q('settings'))).includes('hush'), 'the secret is not shown')
  const forget = page.locator(q('set-logins') + ' li', { hasText: 'S3' }).locator(q('set-forget'))
  await forget.click()
  t.eq([await forget.textContent(), await page.evaluate(() => localStorage.getItem('planfile:cloud-auth:s3') !== null)], ['Forget for good', true], '"Forget" asks once more')
  await forget.click()
  t.eq(await page.evaluate(() => Object.keys(localStorage).filter((k) => /cloud-(app|auth)/.test(k))), ['planfile:cloud-app:dropbox'], 'then the sign-in and the keys are gone, and only those')
  t.eq((await items()).length, 1, 'and so is the row')
  await page.context().close()
}

async function about() {
  const github = { tag: 'v99.0.0' }
  const page = await start(github)
  const pages = []
  page.context().on('page', (p) => pages.push(p))
  await menu(page, 'menu-about')
  t.eq(await page.evaluate(() => document.activeElement.getAttribute('data-test')), 'set-about', '"About and updates" opens the same sheet at its last part')
  t.eq(await page.textContent(q('set-version')), APP_VERSION, 'the version')
  t.eq(await page.locator(q('set-update')).count(), 0, 'nothing to update to yet')
  github.down = true
  await page.click(q('set-check'))
  t.ok((await page.textContent(q('set-error'))).length > 10, 'GitHub out of reach is told')
  github.down = false
  await page.click(q('set-check'))
  await page.waitForSelector(q('set-update'))
  t.eq([await page.textContent(q('set-latest')), await page.locator(q('set-error')).count()], ['Planfile 99.0.0 is available.', 0], 'a new version is found without a connected file')
  for (const [button, url] of [['set-notes', '/releases/tag/v99.0.0'], ['set-home', ''], ['set-report', '/issues/new']]) {
    const [opened] = await Promise.all([page.context().waitForEvent('page'), page.click(q(button))])
    await opened.waitForLoadState()
    t.eq([opened.url(), await opened.evaluate(() => window.opener)], ['https://github.com/2f8e/planfile' + url, null], button + ' opens its page')
    await opened.close()
  }
  await page.click(q('set-update'))
  await page.waitForSelector(q('upd-sheet'))
  t.eq(await page.locator(q('settings')).count(), 0, '"Update to …" goes on in the update window')
  t.eq(page.errors.filter((e) => !/Failed to load resource/.test(e)), [], 'no errors in the page')
  await page.context().close()
}

const run = async (what, fn) => {
  try {
    await fn()
  } catch (err) {
    t.ok(false, what + ' stopped: ' + err.message)
  }
}
await Promise.all([run('settings', settings), run('sign-ins', logins), run('about', about)])
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
