#!/usr/bin/env node
// Makes docs/screenshots: the pictures, taken from the built app with a made-up project in it, and the page that shows
// them (README.md there). The README of the repository uses some of the same pictures.
//
//   node tools/build.mjs && node tools/screenshots.mjs
//
// Needs playwright-core and Chromium, as the browser tests do (README, "Test"). The dates are laid around today.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createClock } from '../src/core/clock.js'
import { emptyData, serializeData } from '../src/core/format.js'
import { createStore } from '../src/core/store.js'
import { SCHEMA } from '../src/core/version.js'
import { fileWith, launch, openApp } from '../tests/lib/browser.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'docs', 'screenshots')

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
  // cards in the archive, and two templates
  const more = (list, title, fields) => add('card', 'x_' + title.replace(/\W/g, ''), { list: 'l_' + list, title, ...fields })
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
  const when = (days) => new Date(Date.now() - days * 864e5).toISOString()
  more('done', 'Pick a name for the project', { archived: true, archivedAt: when(3), done: true, labels: ['t_launch'] })
  more('done', 'Compare four page builders', { archived: true, archivedAt: when(9), done: true, assignees: ['u_ben'] })
  more('ideas', 'Animated logo', { archived: true, archivedAt: when(20), labels: ['t_design'] })
  more('next', 'New page', { template: true, labels: ['t_content'], desc: 'What is the page for, and who reads it?' })
  more('next', 'Bug report', { template: true, labels: ['t_bug'], desc: 'What happened, and what should have happened?' })
  return ops
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-pictures-'))
const file = path.join(temp, 'relaunch.html')
const cli = (args, input) => execFileSync(process.execPath, [path.join(ROOT, 'tools', 'planfile.mjs'), ...args], { input, stdio: ['pipe', 'ignore', 'inherit'] })
cli(['new', file, '--name', 'Studio North'])
cli(['apply', file, '--ops', '-'], JSON.stringify(project()))
const text = fs.readFileSync(file, 'utf8')
// A stand-in for the connected file, so that the page says "Saved" as it does in use.
const link = (text) => 'window.__fake = window.__makeFakeHandle("relaunch.html", ' + JSON.stringify(text).replace(/</g, '\\u003c') + ', {}); window.__planfileTest = { handleStore: { get: () => window.__fake, put: () => undefined, delete: () => undefined } };'

const linked = link(text)

/** The same project with a past, for the timeline: its cards began in "Up next" and were moved on, on a clock of its own. */
function lived() {
  let ms = Date.now() - 13 * 864e5
  const now = () => ms
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'pics' }), now, rand: Math.random })
  const ops = project().filter((op) => !(op.fields.archived || op.fields.template))
  const later = ops.filter((op) => op.type === 'card' && !['l_ideas', 'l_next'].includes(op.fields.list))
  store.tx('Begin', (t) => {
    for (const op of ops) t.create(op.type, later.includes(op) ? { ...op.fields, list: 'l_next', done: false } : op.fields, { id: op.id })
  })
  later.forEach((op, i) => {
    ms += 864e5 * (i % 3 ? 0.6 : 1.3)
    const done = op.fields.list === 'l_done'
    store.tx('Move', (t) => t.update(op.id, { list: done || op.fields.list === 'l_review' ? 'l_doing' : op.fields.list }))
    if (!done && op.fields.list !== 'l_review') return
    ms += 864e5 * 0.9
    store.tx('Move', (t) => t.update(op.id, { list: op.fields.list, ...(done ? { done: true, doneAt: new Date(ms).toISOString() } : {}) }))
  })
  if (ms > Date.now()) throw new Error('the past of the made-up project reaches into the future')
  return fileWith(text, serializeData(store.data()))
}
const past = path.join(temp, 'past', 'relaunch.html')
fs.mkdirSync(path.dirname(past))
fs.writeFileSync(past, lived())
const linkedPast = link(fs.readFileSync(past, 'utf8'))

const q = (name) => '[data-test="' + name + '"]'
const click = (...names) => async (page) => {
  for (const name of names) await page.click(q(name))
}
const tile = (page, title) => page.locator(q('card-tile'), { hasText: title }).first()
const openCard = (title) => (page) => tile(page, title).click()
const calm = (page) => page.evaluate(() => document.activeElement.blur())
const doing = (page) => page.locator(q('list-column'), { hasText: 'Home page' }).evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }))
const lanes = async (page) => {
  await page.click(q('lanes-button'))
  await page.locator('[data-test^="lanes-by-"]', { hasText: /member/i }).first().click()
  await calm(page)
}
const panels = async (page) => {
  await click('app-menu', 'menu-settings')(page)
  await page.selectOption(q('set-look'), 'panels')
  await page.keyboard.press('Escape')
  await page.waitForSelector(q('sidebar'))
}
const timeline = async (page) => {
  await panels(page)
  await page.click(q('view-timeline'))
  await page.click(q('timeline-range-month'))
  await page.waitForSelector(q('timeline-row'))
  await calm(page)
}
/** Settings, with a made-up sign-in for S3 in the browser. */
const settings = (tab) => async (page) => {
  await page.evaluate(() => {
    localStorage.setItem('planfile:cloud-app:s3', JSON.stringify({ address: 'https://s3.example', bucket: 'plans', region: 'us-east-1', key: 'example' }))
    localStorage.setItem('planfile:cloud-auth:s3', JSON.stringify({ secret: 'example' }))
  })
  await click('app-menu', 'menu-settings', 'set-tab-' + tab)(page)
}

const WIDE = { width: 1440, height: 640 }
const TALL = { width: 1280, height: 860 }
const PHONE = { width: 390, height: 720, phone: true }
// [title, what is said about it, pictures: [file name, what is in it, window, what to do first]]
const GALLERY = [
  ['The board', 'Lists and cards, moved by pointer, by touch or by keyboard. The yellow or green sign at the top says whether everything is saved into the file.', [
    ['board', 'A board with five lists of cards, saved into the file relaunch.html', { ...WIDE, height: 590 }],
  ]],
  ['A card', 'A description in Markdown, labels, members, dates, a checklist, comments and a cover.', [
    ['card', 'An open card with labels, members, dates, a description and a checklist', TALL, openCard('Home page')],
  ]],
  ['Swimlanes', 'The same lists, their cards grouped by member or by label. Here in the dark theme.', [
    ['swimlanes-dark', 'The board in the dark theme, its cards grouped by member', { width: 1440, height: 860, dark: true }, lanes],
  ]],
  ['The timeline', 'A row for each card with the time it spent in each list, and what is being worked on. In the look "Panels", which has the boards at the side; it is chosen in Settings.', [
    ['timeline', 'The timeline: a row for each card with the time it spent in each list', { width: 1440, height: 860, dark: true, history: true }, timeline],
    ['timeline-light', 'The same in the light theme, with one card opened', { width: 1440, height: 860, history: true }, async (page) => {
      await timeline(page)
      await page.locator(q('timeline-row'), { hasText: 'Home page' }).click()
    }],
    ['panels', 'The board in the look "Panels"', { width: 1440, height: 760, dark: true, history: true }, panels],
  ]],
  ['Colours', 'Ready themes, or any two colours of your own: the rest is worked out, and kept readable. In Settings, for either look, light or dark.', [
    ['colours', 'The colour themes in Settings, with "Plum" chosen', TALL, click('app-menu', 'menu-settings', 'set-palette-plum')],
    ['colours-sand', 'The board in the colours "Sand"', { ...WIDE, height: 590 }, async (page) => {
      await click('app-menu', 'menu-settings', 'set-palette-sand')(page)
      await page.keyboard.press('Escape')
      await calm(page)
    }],
  ]],
  ['Finding cards', 'By words, label, member or due date. The count says how many cards match.', [
    ['filter', 'The filter with one label chosen; the cards that do not match are left out', { ...WIDE, height: 760 }, async (page) => {
      await page.click(q('filter-button'))
      await page.locator(q('filter-label'), { hasText: 'design' }).first().click()
    }],
  ]],
  ['Many cards at once', 'Select cards with Ctrl and a click, or with X, and change them in one step. Undo takes it back in one step too.', [
    ['select', 'Three selected cards and the bar with what can be done with them', WIDE, async (page) => {
      for (const title of ['Write the pricing page', 'Book the photographer', 'Navigation with the keyboard']) await tile(page, title).click({ modifiers: ['Control'] })
    }],
  ]],
  ['Members, labels, templates and the archive', 'Who works on it, how cards are marked, what they start from, and where finished ones go.', [
    ['members', 'The members of the workspace', TALL, click('app-menu', 'menu-settings', 'set-tab-members')],
    ['labels', 'The labels of the workspace', TALL, click('app-menu', 'menu-settings', 'set-tab-labels')],
    ['templates', 'The templates a new card can be made from', TALL, async (page) => {
      await page.locator(q('list-column'), { hasText: 'Book the photographer' }).locator(q('template-open')).click()
    }],
    ['archive', 'The archive, with cards that can be searched and put back', TALL, click('app-menu', 'menu-archive')],
  ]],
  ['Where the work is saved', 'Into the file on your disk, or into Dropbox, Google Drive, Nextcloud, S3 storage or a WebDAV server.', [
    ['file-menu', 'The file menu of a connected page', TALL, click('file-chip')],
    ['connections', 'The connections in Settings', TALL, settings('connections')],
  ]],
  ['Settings and shortcuts', 'Settings has a tab for each area. The board can be used with the keyboard alone.', [
    ['settings', 'Settings, at the tab with the version and updates', TALL, settings('about')],
    ['menu', 'The menu of the board', TALL, click('app-menu')],
    ['shortcuts', 'The list of keyboard shortcuts', TALL, click('app-menu', 'menu-shortcuts')],
  ]],
  ['On a phone', 'One list at a time; a long press picks a card up.', [
    ['phone', 'One list of the board on a phone', PHONE, doing],
    ['phone-card', 'An open card on a phone', PHONE, async (page) => {
      await doing(page)
      await openCard('Home page')(page)
    }],
    ['phone-settings', 'Settings on a phone', PHONE, settings('connections')],
  ]],
]

const browser = await launch()
/** The picture as WebP, a fifth of the size of the PNG. The browser converts it. */
async function webp(page, png) {
  const url = await page.evaluate(async (data) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + data
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    canvas.getContext('2d').drawImage(img, 0, 0)
    return canvas.toDataURL('image/webp', 0.9)
  }, png.toString('base64'))
  if (!url.startsWith('data:image/webp')) throw new Error('this browser cannot write WebP')
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
}
async function shot([name, , { width, height, dark = false, phone = false, history = false }, act]) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) })
  ctx.setDefaultTimeout(15000)
  const page = await openApp(ctx, 'file://' + (history ? past : file), { view: 'board', init: history ? linkedPast : linked })
  await page.waitForSelector(q('card-tile'))
  try {
    if (act) await act(page)
  } catch (err) {
    throw new Error(name + ': ' + err.message)
  }
  await page.waitForTimeout(500)
  const png = await page.screenshot()
  if (page.errors.length) throw new Error(name + ': ' + page.errors.join('\n'))
  const blank = await ctx.newPage()
  fs.writeFileSync(path.join(OUT, name + '.webp'), await webp(blank, png))
  await ctx.close()
}
function readme() {
  const lines = ['<!-- Made by tools/screenshots.mjs: change the words and the list of pictures there. -->', '', '# Screenshots', '', 'The project in the pictures is made up. [Back to Planfile](../../README.md)', '']
  for (const [title, words, shots] of GALLERY) {
    lines.push('## ' + title, '', words, '')
    const phones = shots.every(([, , size]) => size.phone)
    const img = ([name, alt]) => '<img src="' + name + '.webp" width="' + (phones ? 250 : 860) + '" alt="' + alt + '">'
    if (phones) lines.push(shots.map(img).join(' '), '')
    else for (const one of shots) lines.push(img(one), '')
  }
  return lines.join('\n').trimEnd() + '\n'
}
try {
  fs.mkdirSync(OUT, { recursive: true })
  const all = GALLERY.flatMap(([, , shots]) => shots)
  for (let k = 0; k < all.length; k += 4) await Promise.all(all.slice(k, k + 4).map(shot))
  fs.writeFileSync(path.join(OUT, 'README.md'), readme())
} finally {
  await browser.close()
  fs.rmSync(temp, { recursive: true, force: true })
}
for (const f of fs.readdirSync(OUT)) console.log(path.join('docs/screenshots', f), fs.statSync(path.join(OUT, f)).size, 'bytes')
