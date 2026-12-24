// M6, browser test 11 (spec 16.3): a write failure. With the fake handle failing close(): state `error`, the old
// file text intact, a draft exists, and a later success clears it (S4, S8, K1, K2).
import { suite } from '../lib/assert.mjs'
import { launch, openApp, distText } from '../lib/browser.mjs'

const t = suite('m6-failure')
const html = distText()

// In the page: the engine, the fake handle and the draft, as plain values.
const look = () => {
  const p = window.planfile
  const fake = window.fake
  const key = 'planfile:draft:new:' + location.href // K1: the page booted without a docId
  const item = localStorage.getItem(key)
  const draft = item ? JSON.parse(item) : null
  return {
    status: p.file.status,
    text: fake.text,
    writes: fake.writes,
    calls: { ...fake.calls },
    draftKeys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')),
    draft: draft && { at: typeof draft.at, baseHash: typeof draft.baseHash, titles: window.__t ? JSON.parse(draft.text).records.filter((r) => r.type === 'card').map((r) => r.title) : [] },
    errors: window.heard.slice(),
    cards: p.store.list('card').map((c) => c.title),
  }
}

const b = await launch()
try {
  const page = await openApp(await b.newContext(), '/planfile.html')
  const start = await page.evaluate(async (html) => {
    const p = window.planfile
    window.heard = []
    p.on('error', (e) => window.heard.push({ code: e.code, hasCause: e.cause instanceof DOMException, message: typeof e.message }))
    window.fake = window.__t.fake('planfile.html', html)
    const answer = await p.file.link(window.fake)
    p.store.tx('setup', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      window.listId = tx.create('list', { board, name: 'List' })
      tx.create('card', { list: window.listId, title: 'saved before the failure' })
    })
    await window.__t.saved()
    return { answer: answer.state, text: window.fake.text, writes: window.fake.writes }
  }, html)
  t.eq([start.answer, start.writes], ['linked', 1], 'link() takes a fake handle; the first change is saved with one write')
  const goodText = start.text

  // ---- close() fails ----
  await page.evaluate(async () => {
    const p = window.planfile
    window.fake.fail = 'close'
    window.failedAt = 0
    p.on('error', () => {
      if (window.failedAt === 0) window.failedAt = Date.now()
    })
    p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'made while the disk was failing' }))
    await window.__t.until(() => p.file.status.state === 'error', 5000, 'state error')
  })
  const failed = await page.evaluate(look)
  t.eq([failed.status.state, failed.status.dirty, failed.status.saving], ['error', true, false], 'S8 a failing close(): state error, still dirty, not saving')
  t.eq(failed.status.error && failed.status.error.code, 'NoModificationAllowedError', 'S8 status.error names the cause')
  t.ok(failed.text === goodText && failed.writes === 1, 'S4 the old file text is intact after the failed write')
  t.ok(failed.calls.abort >= 1, 'S4 abort() was called on the failed writable', JSON.stringify(failed.calls))
  t.eq(failed.errors, [{ code: 'NoModificationAllowedError', hasCause: true, message: 'string' }], 'S8 the failure emitted one error event carrying the cause')
  t.eq(failed.draftKeys.length, 1, 'K1 a draft exists in localStorage under planfile:draft:new:<location.href>')
  t.ok(failed.draft && failed.draft.at === 'string' && failed.draft.baseHash === 'string', 'K1 the draft is { at, baseHash, text }', JSON.stringify(failed.draft))
  t.eq(failed.draft && failed.draft.titles, ['saved before the failure', 'made while the disk was failing'], 'K1 the draft holds the unsaved data text')

  // ---- S8: the first retry comes after 3 seconds, and fails the same way ----
  const retry = await page.evaluate(async () => {
    const before = window.fake.calls.createWritable
    await window.__t.until(() => window.fake.calls.createWritable > before, 6000, 'a retry')
    return { waited: Date.now() - window.failedAt, state: window.planfile.file.status.state, text: window.fake.text }
  })
  t.ok(retry.waited >= 2900 && retry.waited < 4500, 'S8 the write is retried about 3 seconds after the failure', 'after ' + retry.waited + ' ms')
  t.ok(retry.state === 'error' && retry.text === goodText, 'S8 a failed retry leaves the state and the file as they were')

  // ---- more work while failing goes to the draft (K1), then a success clears it (K2) ----
  await page.evaluate(async () => {
    const p = window.planfile
    p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'second unsaved card' }))
    await window.__t.until(() => {
      const item = localStorage.getItem('planfile:draft:new:' + location.href)
      return item && item.includes('second unsaved card')
    }, 3000, 'the draft follows the changes')
    window.fake.fail = null
    window.answer = await p.file.saveNow()
  })
  const healed = await page.evaluate(look)
  t.eq([healed.status.state, healed.status.dirty, healed.status.error], ['linked', false, null], 'S8 a later success: linked, clean, no error')
  t.eq(await page.evaluate(() => window.answer.state), 'linked', 'saveNow() tries at once and resolves with the status')
  t.eq(healed.writes, 2, 'the successful save is one write')
  t.ok(healed.text.includes('made while the disk was failing') && healed.text.includes('second unsaved card'), 'the file now holds everything made while it was failing')
  t.eq(healed.draftKeys, [], 'K2 the successful save removed the draft')
  t.eq(healed.errors.length, 2, 'two failed attempts, two error events, none for the success')

  // ---- write() fails; this time the automatic retry succeeds ----
  await page.evaluate(async () => {
    const p = window.planfile
    window.fake.fail = 'write'
    p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'third card' }))
    await window.__t.until(() => p.file.status.state === 'error', 5000, 'state error again')
  })
  const again = await page.evaluate(look)
  t.eq([again.status.state, again.status.error.code, again.writes], ['error', 'QuotaExceededError', 2], 'S8 a failing write(): state error, nothing written')
  t.ok(again.text === healed.text && again.draftKeys.length === 1, 'S4, K1 the file is intact and the draft is back')
  await page.evaluate(async () => {
    window.fake.fail = null
    await window.__t.saved(4500) // S8: the retry after 3 seconds
  })
  const done = await page.evaluate(look)
  t.eq([done.status.state, done.status.dirty, done.writes, done.draftKeys], ['linked', false, 3, []], 'S8, K2 the automatic retry saved and cleared the draft')
  t.ok(done.text.includes('third card'), 'the retried save wrote the pending change')
  t.eq(done.cards.length, 4, 'nothing was lost along the way')
  t.eq(page.errors, [], 'a failing disk is not a console error')
} catch (err) {
  t.ok(false, 'the failure test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
