// M6, browser tests 5 and 6 (spec 16.3).
//   5. Save and reload: link, change, wait for saved, publish, open in a fresh context: the store matches, and
//      the file's bytes outside the data block and the title are the original's (P3, S4, S5, F5).
//   6. Idle: saveNow() with nothing changed leaves lastModified and rev alone; two linked tabs left idle for
//      4 seconds write nothing (S7, F13).
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText } from '../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, spliceFile } from '../../src/core/format.js'

const t = suite('m6-save')
const html = distText()
const FILE = 'planfile.html'

/** The file text with its data block body and its title blanked: everything a save must leave alone. */
const shellOf = (text) => spliceFile(text, '', 'x')

// In the page: what the engine and the file say right now.
const look = async (name) => {
  const p = window.planfile
  const text = await window.__t.read(name)
  const stat = await window.__t.stat(name)
  const data = window.__t.dataOf(text)
  return {
    status: p.file.status,
    text,
    lastModified: stat.lastModified,
    size: stat.size,
    rev: data.rev,
    memory: p.core.serializeData(p.store.data()),
    content: p.store.contentKey(),
    memoryRev: p.store.data().rev,
  }
}
const settled = (s) => [s.state, s.dirty, s.saving, s.error]

const b = await launch()
try {
  const ctx = await b.newContext()
  const page = await openApp(ctx, '/planfile.html')

  // ---- link: the file is the page's own, nothing is dirty, nothing is written ----
  const linked = await page.evaluate(async ({ html, name }) => {
    await window.__t.seed(name, html)
    const before = await window.__t.stat(name)
    const answer = await window.__t.link(name)
    await window.planfile.file.saveNow()
    const after = await window.__t.stat(name)
    return { answer, status: window.planfile.file.status, same: before.lastModified === after.lastModified && before.size === after.size, text: await window.__t.read(name) }
  }, { html, name: FILE })
  t.eq(settled(linked.status), ['linked', false, false, null], '10.3 row 3: linking the page\'s own file gives state linked, not dirty')
  t.eq([linked.answer.state, linked.status.fileName], ['linked', FILE], 'link() resolves with the status; fileName is the handle\'s name')
  t.ok(linked.same && linked.text === html, 'S7 link and saveNow() on an unchanged workspace write nothing')

  // ---- test 5: save ----
  const NAME = 'Sävé & <reload> "test"'
  const TRICKY = 'closing </scr' + 'ipt> tag, <!' + '-- comment, line\u2028separator, ünïcødé ✓'
  const saved = await page.evaluate(async ({ name, wsName, tricky }) => {
    const p = window.planfile
    const store = p.store
    store.tx('name', (tx) => tx.update('ws', { name: wsName }))
    const ids = store.tx('fill', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      const todo = tx.create('list', { board, name: 'To do' })
      const done = tx.create('list', { board, name: 'Done' })
      const first = tx.create('card', { list: todo, title: tricky, desc: 'line one\nline two', due: '2027-01-31' })
      const second = tx.create('card', { list: todo, title: 'Second' })
      tx.create('check', { card: first, text: 'a step' })
      return { board, todo, done, first, second }
    })
    const dirty = p.file.status.dirty
    await window.__t.saved()
    store.tx('move', (tx) => {
      tx.move(ids.second, { parent: ids.done })
      tx.update(ids.first, { done: true })
    })
    store.tx('drop', (tx) => tx.remove(ids.second))
    await window.__t.saved()
    return { dirty, ids, lastSavedAt: p.file.status.lastSavedAt, client: p.store.data().savedBy }
  }, { name: FILE, wsName: NAME, tricky: TRICKY })
  const afterSave = await page.evaluate(look, FILE)
  const onDisk = parseDataText(extractDataText(afterSave.text))
  t.eq(saved.dirty, true, 'a change makes the workspace dirty at once')
  t.eq(settled(afterSave.status), ['linked', false, false, null], 'after the save: linked, not dirty, not saving')
  t.eq(extractDataText(afterSave.text), afterSave.memory, 'S5 the data text in the file is the data in memory, bookkeeping included')
  t.ok(shellOf(afterSave.text) === shellOf(html), 'P3 the file\'s bytes outside the data block and the title are identical to the original\'s')
  t.eq(extractParts(afterSave.text).title, NAME, 'F5 the save updated the title to the workspace name')
  t.ok(afterSave.text.includes('<title>Sävé &amp; &lt;reload&gt; &quot;test&quot;</title>'), 'F5 the title is HTML-escaped in the file')
  t.eq([onDisk.rev, typeof onDisk.docId, onDisk.savedBy === saved.client, onDisk.savedAt === saved.lastSavedAt], [2, 'string', true, true], 'F13 two saves: rev 2, a docId, savedBy this client, savedAt = status.lastSavedAt')
  t.ok(onDisk.records.some((r) => r.id === saved.ids.first && r.title === TRICKY && r.done === true), 'F4 a title with a closing script tag, a comment opener and U+2028 survives the file')
  t.ok(onDisk.records.some((r) => r.id === saved.ids.second && r.deleted === true), 'a deleted card is in the file as a tombstone')
  t.eq(page.errors, [], 'no console errors while saving')

  // ---- test 5: publish and open in a fresh context ----
  const published = await publish(page, b.server)
  t.ok(published === afterSave.text, 'publish copied the saved file to the server')
  const fresh = await openApp(await b.newContext(), '/planfile.html')
  const reloaded = await fresh.evaluate(() => {
    const p = window.planfile
    return {
      status: p.file.status,
      memory: p.core.serializeData(p.store.data()),
      title: document.title,
      cards: p.store.list('card').map((c) => [c.title, c.done === true, c.due]),
      lists: p.store.list('list').map((l) => l.name),
      checks: p.store.list('check').length,
      problems: p.store.problems.length,
    }
  })
  t.eq(reloaded.memory, afterSave.memory, 'test 5: a fresh context that boots from the published file holds the same data')
  t.eq([reloaded.cards, reloaded.lists, reloaded.checks, reloaded.problems], [[[TRICKY, true, '2027-01-31']], ['To do', 'Done'], 1, 0], 'test 5: the store shows the saved boards, lists, cards and checklist items')
  t.eq(reloaded.title, NAME, 'test 5: the page title is the workspace name')
  t.eq(settled(reloaded.status), ['unlinked', false, false, null], 'F13 a page booted from its own saved file is clean')
  t.eq(fresh.errors, [], 'no console errors in the fresh context')

  // ---- test 6: saveNow() with nothing changed ----
  const idle = await page.evaluate(async (name) => {
    const p = window.planfile
    const answers = []
    for (let i = 0; i < 3; i++) answers.push((await p.file.saveNow()).state)
    await window.__t.sleep(1200) // a poll goes by as well
    return answers
  }, FILE)
  const afterIdle = await page.evaluate(look, FILE)
  t.eq(idle, ['linked', 'linked', 'linked'], 'saveNow() resolves with the status')
  t.eq([afterIdle.lastModified, afterIdle.size, afterIdle.rev, afterIdle.memoryRev], [afterSave.lastModified, afterSave.size, 2, 2], 'test 6: saveNow() with nothing changed leaves lastModified and rev alone')
  t.ok(afterIdle.text === afterSave.text, 'test 6: the file text is untouched')

  // ---- test 6: two linked tabs, idle ----
  // The second tab boots from the published file and links the same origin-private file.
  const second = await openApp(ctx, '/planfile.html')
  const secondLinked = await second.evaluate(async (name) => (await window.__t.link(name)).state, FILE)
  t.eq(secondLinked, 'linked', 'a second tab links the same file')
  const start = await page.evaluate(look, FILE)
  await page.evaluate(() => window.__t.sleep(4000))
  const [one, two] = [await page.evaluate(look, FILE), await second.evaluate(look, FILE)]
  t.eq([one.lastModified, one.size, one.rev], [start.lastModified, start.size, start.rev], 'test 6: two linked tabs left idle for 4 seconds write nothing')
  t.ok(one.text === afterSave.text, 'test 6: the file still holds what the first tab saved')
  t.eq([settled(one.status), settled(two.status)], [['linked', false, false, null], ['linked', false, false, null]], 'both tabs are linked and clean')

  // ---- one tab saves, the other takes it in, and then nobody writes again (F13: no ping-pong) ----
  await page.evaluate(async () => {
    const p = window.planfile
    p.store.tx('add', (tx) => tx.create('card', { list: p.store.list('list')[0].id, title: 'From the first tab' }))
    await window.__t.saved()
  })
  await second.evaluate(() => window.__t.until(() => window.planfile.store.list('card').some((c) => c.title === 'From the first tab'), 5000, 'the second tab sees the card'))
  await second.evaluate(() => window.__t.saved())
  const quiet = await page.evaluate(look, FILE)
  await page.evaluate(() => window.__t.sleep(4000))
  const [later, laterTwo] = [await page.evaluate(look, FILE), await second.evaluate(look, FILE)]
  t.eq(quiet.rev, 3, 'the first tab\'s save is rev 3; the second tab merged it without saving again')
  t.eq([later.lastModified, later.size, later.rev], [quiet.lastModified, quiet.size, quiet.rev], 'F13 after one tab saved and the other merged, 4 idle seconds write nothing')
  t.eq(laterTwo.content, later.content, 'both tabs hold the same content')
  t.eq([settled(later.status), settled(laterTwo.status)], [['linked', false, false, null], ['linked', false, false, null]], 'both tabs are still linked and clean')
  t.eq([page.errors, second.errors], [[], []], 'no console errors in either tab')

  // ---- two tabs on a freshly built file (no docId yet), idle ----
  const ctx2 = await b.newContext()
  b.server.put('/planfile.html', html)
  const a1 = await openApp(ctx2, '/planfile.html')
  const a2 = await openApp(ctx2, '/planfile.html')
  await a1.evaluate(async ({ html, name }) => {
    await window.__t.seed(name, html)
    await window.__t.link(name)
  }, { html, name: FILE })
  await a2.evaluate((name) => window.__t.link(name), FILE)
  const pristine = await a1.evaluate(look, FILE)
  await a1.evaluate(() => window.__t.sleep(4000))
  const still = await a1.evaluate(look, FILE)
  t.ok(still.text === html && still.lastModified === pristine.lastModified, 'test 6: two tabs linked to a freshly built file and left idle write nothing')
  t.eq([a1.errors, a2.errors], [[], []], 'no console errors on the fresh file')
} catch (err) {
  t.ok(false, 'the save test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
