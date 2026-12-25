#!/usr/bin/env node
// Takes the pictures of the README (docs/images) from the built app, with a made-up project in it.
//
//   node tools/build.mjs && node tools/screenshots.mjs
//
// Needs playwright-core and Chromium, as the browser tests do (README, "Test"). The dates are laid around today.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { launch, openApp } from '../tests/lib/browser.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'docs', 'images')

const day = (n) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

function project() {
  const ops = []
  const add = (type, id, fields) => ops.push({ op: 'create', type, id, fields })
  const people = { ana: ['Ana Lima', 'purple'], ben: ['Ben Okoro', 'teal'], mei: ['Mei Tanaka', 'orange'] }
  for (const [id, [name, color]] of Object.entries(people)) add('member', 'u_' + id, { name, color })
  const labels = { design: 'purple', content: 'blue', build: 'green', bug: 'red', launch: 'orange' }
  for (const [name, color] of Object.entries(labels)) add('label', 't_' + name, { name, color })
  add('board', 'b_site', { name: 'Website relaunch' })
  add('board', 'b_team', { name: 'Team handbook' })
  const lists = {
    ideas: ['Ideas', [
      ['Customer stories page', { labels: ['content'], estimate: 5 }],
      ['Dark mode for the docs', { labels: ['design'], assignees: ['mei'], estimate: 3 }],
      ['Search that forgives typos', { labels: ['build'], estimate: 8 }],
      ['Newsletter sign-up in the footer', { labels: ['content', 'build'], estimate: 2 }],
    ]],
    next: ['Up next', [
      ['Write the pricing page', { labels: ['content'], assignees: ['ana'], due: day(6), estimate: 3 }],
      ['Move the blog posts over', { labels: ['content', 'build'], assignees: ['ben'], due: day(9), estimate: 5 }, [['Export the old posts', true], ['Convert the pictures', false], ['Check the links', false]]],
      ['Book the photographer', { assignees: ['mei'], due: day(4), estimate: 1 }],
    ]],
    doing: ['Doing', [
      ['Home page', { labels: ['design', 'launch'], assignees: ['mei', 'ana'], start: day(-3), due: day(2), estimate: 8, cover: 'blue', desc: 'The first screen has **one job**: say what we do, in a sentence.\n\n- Headline and one button above the fold\n- Three short customer quotes\n- No carousel\n\nThe draft text is in the *Content plan*.' },
        [['Sketch three directions', true], ['Agree on one with the team', true], ['Write the headline', true], ['Phone layout', false], ['Final pictures', false]],
        [['ben', 'The second sketch loads fastest: it needs only one picture.'], ['ana', 'Agreed, let us take that one. I will shorten the headline.']]],
      ['Forms lose text on reload', { labels: ['bug'], assignees: ['ben'], due: day(0), estimate: 2 }, [['Reproduce it', true], ['Fix it', false]]],
      ['Navigation with the keyboard', { labels: ['build'], assignees: ['ben'], estimate: 3 }],
    ]],
    review: ['Review', [
      ['Colours and type', { labels: ['design'], assignees: ['mei'], due: day(1), estimate: 5, cover: 'purple' }, [['Contrast checked', true], ['Dark theme', true]]],
      ['Privacy page', { labels: ['content', 'launch'], assignees: ['ana'], due: day(3), estimate: 1 }],
    ]],
    done: ['Done', [
      ['Choose the hosting', { labels: ['build'], assignees: ['ben'], done: true, estimate: 2 }],
      ['Interview five customers', { labels: ['content'], assignees: ['ana'], done: true, estimate: 5 }, [['Write up the notes', true]]],
      ['Sitemap', { labels: ['design'], assignees: ['mei'], done: true, estimate: 2 }],
    ]],
  }
  let n = 0
  for (const [key, [name, cards]] of Object.entries(lists)) {
    add('list', 'l_' + key, { board: 'b_site', name, ...(key === 'doing' ? { wip: 4 } : {}), ...(key === 'done' ? { doneRule: true } : {}) })
    for (const [title, fields, checks = [], comments = []] of cards) {
      const id = 'c_' + ++n
      add('card', id, { list: 'l_' + key, title, ...fields, ...(fields.labels ? { labels: fields.labels.map((x) => 't_' + x) } : {}), ...(fields.assignees ? { assignees: fields.assignees.map((x) => 'u_' + x) } : {}) })
      checks.forEach(([text, done], i) => add('check', 'k_' + n + '_' + i, { card: id, text, done }))
      comments.forEach(([who, body], i) => add('comment', 'm_' + n + '_' + i, { card: id, author: 'u_' + who, body }))
    }
  }
  return ops
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-pictures-'))
const file = path.join(temp, 'relaunch.html')
const cli = (args, input) => execFileSync(process.execPath, [path.join(ROOT, 'tools', 'planfile.mjs'), ...args], { input, stdio: ['pipe', 'ignore', 'inherit'] })
cli(['new', file, '--name', 'Studio North'])
cli(['apply', file, '--ops', '-'], JSON.stringify(project()))
const text = fs.readFileSync(file, 'utf8')
// A stand-in for the connected file, so that the page says "Saved" as it does in use.
const linked = 'window.__fake = window.__makeFakeHandle("relaunch.html", ' + JSON.stringify(text).replace(/</g, '\\u003c') + ', {}); window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };'

const browser = await launch()
async function shot(name, { width, height, dark = false, phone = false }, act) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) })
  ctx.setDefaultTimeout(8000)
  const page = await openApp(ctx, 'file://' + file, { view: 'board', init: linked })
  await page.waitForSelector('[data-test="card-tile"]')
  if (act) await act(page)
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, name + '.png') })
  if (page.errors.length) throw new Error(name + ': ' + page.errors.join('\n'))
  await ctx.close()
}
const openCard = (title) => (page) => page.locator('[data-test="card-tile"]', { hasText: title }).first().click()
try {
  await Promise.all([
    shot('board', { width: 1440, height: 590 }),
    shot('card', { width: 1280, height: 860 }, openCard('Home page')),
    shot('swimlanes-dark', { width: 1440, height: 860, dark: true }, async (page) => {
      await page.click('[data-test="lanes-button"]')
      await page.locator('[data-test^="lanes-by-"]', { hasText: /member/i }).first().click()
      await page.evaluate(() => document.activeElement.blur())
    }),
    shot('phone', { width: 390, height: 720, phone: true }, (page) => page.locator('[data-test="list-column"]', { hasText: 'Home page' }).evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }))),
  ])
} finally {
  await browser.close()
  fs.rmSync(temp, { recursive: true, force: true })
}
for (const f of fs.readdirSync(OUT)) console.log(path.join('docs/images', f), fs.statSync(path.join(OUT, f)).size, 'bytes')
