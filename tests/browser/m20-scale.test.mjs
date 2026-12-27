// M20, the timeline and the numbers at scale (docs/DECISIONS.md 66): a board of 5,000 cards, and 20 boards with 20,000.
// Everything is worked out anew with each change, so each budget is on the median of seven changes, from the
// transaction to the frame after the paint. PLANFILE_SLOWER is what a slower machine gets (tests/lib/m8-scale.mjs).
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

const t = suite('m20-scale')
const SLOWER = Math.max(1, Number(process.env.PLANFILE_SLOWER) || 1)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-m20s-'))

/** `boards` boards of `size` cards in three lists; half of the cards were moved once. */
function workspace(name, boards, size) {
  let ms = Date.now() - 20 * 864e5
  const now = () => ms
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm20s' }), now, rand: Math.random })
  const all = []
  store.tx('make', (tx) => {
    for (let b = 0; b < boards; b++) {
      const board = tx.create('board', { name: 'Board ' + b })
      const lists = ['To do', 'Doing', 'Done'].map((list) => tx.create('list', { board, name: list, doneRule: list === 'Done' }))
      for (let i = 0; i < size; i++) all.push([tx.create('card', { list: lists[0], title: 'Card ' + i }), lists])
    }
  })
  ms += 9 * 864e5
  store.tx('move', (tx) => all.forEach(([id, lists], i) => i % 2 && tx.update(id, { list: lists[1 + (i % 4 === 1)] })))
  const file = path.join(dir, name + '.html')
  fs.writeFileSync(file, fileWith(distText(), serializeData(store.data())))
  return pathToFileURL(file).href
}

const b = await launch()
async function measure(url, what, state, limit) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
  await ctx.route(/^https:/, (route) => route.abort())
  const page = await openApp(ctx, url, { view: 'board' })
  await page.waitForSelector('[data-test="card-tile"]')
  const key = await page.evaluate(() => 'planfile:ui:' + window.planfile.store.docId)
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [key, state])
  await page.reload()
  await page.waitForSelector(state.view === 'timeline' ? '[data-test="timeline-row"]' : '[data-test="numbers"]')
  const took = await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const s = window.planfile.store
    const card = s.list('card')[0].id
    const out = []
    for (let i = 0; i < 7; i++) {
      await new Promise((done) => setTimeout(done, 700)) // the change before is saved, and the sidebar has counted
      await frame()
      const t0 = performance.now()
      s.tx('Retitle', (tx) => tx.update(card, { title: 'Again ' + i }))
      await frame()
      void document.body.offsetHeight
      out.push(performance.now() - t0)
    }
    return out.sort((x, y) => x - y)
  })
  const drawn = await page.locator('[data-test="timeline-row"]').count()
  t.ok(took[3] < limit * SLOWER, what + ': a change is on screen within ' + limit * SLOWER + ' ms (' + Math.round(took[3]) + '; slowest ' + Math.round(took[6]) + ')')
  t.ok(drawn <= 24, what + ': only the rows that are asked for are drawn (' + drawn + ')')
  await ctx.close()
}
const long = workspace('long', 1, 5000)
const big = workspace('big', 20, 1000)
await measure(long, '5,000 cards, the timeline', { view: 'timeline', look: 'panels' }, 100)
await measure(long, '5,000 cards, the board with the numbers', { view: 'board', look: 'panels' }, 100)
await measure(big, '20,000 cards on 20 boards, the timeline of all', { view: 'timeline', scope: 'all', look: 'panels' }, 300)
await b.close()
fs.rmSync(dir, { recursive: true, force: true })
t.done()
