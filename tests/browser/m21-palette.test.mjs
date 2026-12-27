// M21, colour themes (docs/BOARD.md, "Colours"; DECISIONS 67), in the built file: a ready theme and a person's own two
// colours take effect at once, in both looks and themes, stay after a reload, leave the file alone, and go again.
// That every pair of colours is readable is worked out in tests/unit/m21-palette.test.mjs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { distText, fileWith, launch, openApp } from '../lib/browser.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, serializeData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m21-palette')
const q = (name) => '[data-test="' + name + '"]'
const now = () => Date.now()
const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm21b' }), now, rand: Math.random })
store.tx('fixture', (tx) => {
  const board = tx.create('board', { name: 'Work' })
  const list = tx.create('list', { board, name: 'To do' })
  tx.create('card', { list, title: 'A card' })
})
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m21-'))
const file = path.join(dir, 'plan.html')
fs.writeFileSync(file, fileWith(distText(), serializeData(store.data())))
const b = await launch()
const errors = []

async function start(opts = {}) {
  const ctx = await b.newContext({ colorScheme: 'light', reducedMotion: 'reduce', ...opts })
  ctx.setDefaultTimeout(9000)
  await ctx.route(/^https:/, (route) => route.abort())
  const page = await openApp(ctx, pathToFileURL(file).href, { view: 'board' })
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => /violat|refused/i.test(m.text()) && errors.push(m.text()))
  await page.waitForSelector(q('card-tile'))
  return page
}
const openSettings = async (page) => {
  await page.click(q('app-menu'))
  await page.click(q('menu-settings'))
  await page.waitForSelector(q('settings'))
}
/** What is really on screen: the board, a list, the accent of a pressed swatch, and what stands on the root itself. */
const seen = (page) => page.evaluate(async () => {
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))) // a change of colour has a transition
  await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => {})))
  const root = document.querySelector('.pf-app')
  const of = (el, name) => getComputedStyle(el).getPropertyValue(name).trim()
  return { board: of(root, '--pf-board-solid'), list: getComputedStyle(document.querySelector('[data-test="list-column"]')).backgroundColor, accent: of(root, '--pf-accent'), red: of(root, '--pf-red'), own: root.style.length }
})
const pressed = (page) => page.$$eval('[data-test^="set-palette-"][aria-pressed="true"]', (all) => all.map((el) => el.dataset.test.slice(12)))
const colour = (page, name, value) => page.$eval(q(name), (el, v) => {
  el.value = v
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, value)

async function choosing() {
  const page = await start()
  const plain = await seen(page)
  const before = await page.evaluate(() => JSON.stringify(window.planfile.store.data()))
  t.eq(plain.own, 0, 'the standard colours are those of the style sheets')
  await openSettings(page)
  t.eq(await pressed(page), ['standard'], 'Settings shows which colours are in force')
  t.ok(await page.isHidden(q('set-own')), 'and no colour fields, until somebody wants their own')
  await page.click(q('set-palette-forest'))
  const forest = await seen(page)
  t.ok(forest.board !== plain.board && forest.accent !== plain.accent && forest.list !== plain.list, 'a theme changes the board, the lists and the accent at once')
  t.eq(forest.red, plain.red, 'and leaves the colours of labels')
  t.eq(await pressed(page), ['forest'], 'its swatch is the one that is pressed')
  await page.focus(q('set-palette-plum'))
  await page.keyboard.press('Enter')
  t.eq(await pressed(page), ['plum'], 'the keyboard chooses too')

  const states = [await seen(page)]
  await page.selectOption(q('set-theme'), 'dark')
  states.push(await seen(page))
  await page.selectOption(q('set-look'), 'panels')
  states.push(await seen(page))
  await page.selectOption(q('set-theme'), 'light')
  states.push(await seen(page))
  t.eq(new Set(states.map((s) => s.board + s.list)).size, 4, 'light, dark and both looks each have their own shades of it')

  await page.reload()
  await page.waitForSelector(q('card-tile'))
  t.eq(await seen(page), states[3], 'a reload keeps the theme')
  t.eq(await page.evaluate(() => JSON.stringify(window.planfile.store.data())), before, 'nothing of it goes into the file')

  await openSettings(page)
  await page.selectOption(q('set-look'), 'classic')
  await page.click(q('set-palette-standard'))
  t.eq(await seen(page), plain, 'Standard brings back exactly the colours from before')
  await page.context().close()
}

async function own() {
  const page = await start()
  await openSettings(page)
  await page.click(q('set-palette-ember'))
  const ember = await seen(page)
  await page.click(q('set-palette-own'))
  t.eq([await page.inputValue(q('set-own-board')), await page.inputValue(q('set-own-accent'))], ['#a34a22', '#d2541a'], 'one\u2019s own colours begin with the theme on screen')
  t.eq(await seen(page), ember, 'so nothing jumps')
  await colour(page, 'set-own-board', '#204080')
  await colour(page, 'set-own-accent', '#ffe000')
  const mine = await seen(page)
  t.eq(mine.board, '#204080', 'a background that carries white text is taken as it is')
  t.ok(mine.accent !== '#ffe000' && mine.accent !== ember.accent, 'an accent nobody could read is made deeper')
  await page.click(q('set-palette-sand'))
  t.ok(await page.isHidden(q('set-own')), 'a ready theme puts the fields away')
  await page.click(q('set-palette-own'))
  t.eq(await seen(page), mine, 'and one\u2019s own colours are still there afterwards')
  await page.reload()
  await page.waitForSelector(q('card-tile'))
  t.eq(await seen(page), mine, 'and after a reload')

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('planfile:ui:'))
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), own: { board: 'url(https://planfile.invalid/x)', accent: '#ffe000' } }))
  })
  await page.reload()
  await page.waitForSelector(q('card-tile'))
  t.eq((await seen(page)).own, 0, 'what is kept is read with care: colours that are none give the standard ones')
  await page.context().close()
}

/** With the motion of the interface on: a theme is there at once, it does not fade in from the standard colours. */
async function still() {
  const page = await start({ reducedMotion: 'no-preference' })
  await openSettings(page)
  const fading = await page.evaluate(() => {
    const running = () => document.getAnimations().filter((one) => one instanceof CSSTransition && one.effect.target.closest('.pf-top, .pf-canvas')).length
    const press = (id) => {
      document.querySelector('[data-test="set-palette-' + id + '"]').click()
      getComputedStyle(document.querySelector('[data-test="workspace-name"]')).color
      return running()
    }
    return [press('sand'), press('midnight'), press('standard')]
  })
  t.eq(fading, [0, 0, 0], 'nothing on the board fades when the colours change')
  await page.context().close()
}

async function phone() {
  const page = await start({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
  await openSettings(page)
  await page.tap(q('set-palette-own'))
  const box = await page.evaluate(() => {
    const all = [...document.querySelectorAll('[data-test^="set-palette-"], .pf-set-colour')].map((el) => el.getBoundingClientRect())
    return { n: all.length, low: Math.min(...all.map((r) => r.height)), left: Math.min(...all.map((r) => r.left)), right: Math.max(...all.map((r) => r.right)), wide: document.documentElement.scrollWidth }
  })
  t.ok(box.n > 5 && box.low >= 40 && box.left >= 0 && box.right <= 320 && box.wide <= 320, 'on a phone every swatch and field is in reach of a finger and nothing runs off the side', JSON.stringify(box))
  await page.context().close()
}

await Promise.all([choosing(), own(), still(), phone()])
t.eq(errors, [], 'no errors on the page')
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
