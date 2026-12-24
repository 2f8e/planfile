// M6, browser test 11 (spec 16.3): a write failure. With the fake handle failing close(): state `error`, the old
// file text intact, a draft exists, and a later success clears it (S4, S8, K1, K2).
// Then what must stay within reach when saving is not possible or the tab moves on:
//   K1 (DECISIONS 29)  the draft's key follows the file the page would boot from: the page booted from the file
//                      as last saved finds the draft, after a failing save, after unlink() and after open()
//   K4                 a snapshot kept before the docId was minted stays listed and restorable afterwards
//   P1 (DECISIONS 30)  the file a tab leaves by open() stays remembered for its own page
//   T6, P4             open() of a file that changes nothing but the undo stack still says so with an event
//   P2                 link() of a handle the browser wants a click for (in m6-permission)
import { suite } from '../lib/assert.mjs'
import { launch, openApp, publish, distText, fileWith } from '../lib/browser.mjs'
import { emptyData, extractDataText } from '../../src/core/format.js'
import { SCHEMA } from '../../src/core/version.js'

const t = suite('m6-failure')
const html = distText()

// In the page: the engine, the fake handle and the draft, as plain values.
const look = () => {
  const p = window.planfile
  const fake = window.fake
  // K1 (DECISIONS 29): the page booted without a docId, but the linked file has held one since the first save
  const key = 'planfile:draft:' + p.store.docId
  const item = localStorage.getItem(key)
  const draft = item ? JSON.parse(item) : null
  return {
    status: p.file.status,
    text: fake.text,
    writes: fake.writes,
    calls: { ...fake.calls },
    draftKeys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')),
    docKey: key,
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
  t.eq(failed.draftKeys, [failed.docKey], 'K1 a draft exists in localStorage under planfile:draft:<docId>, the docId the linked file holds, and under no other key')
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
      const item = localStorage.getItem('planfile:draft:' + p.store.docId)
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

  // ================= K1 (DECISIONS 29): the draft's key follows the file =================
  // Each time: a page boots from the fresh file (no docId), links it and saves, so the file holds a docId. Then
  // work is made that cannot be saved, and a second page boots from the file as last saved. It must find the work.
  const OTHER = 'w_0anotherworkspc'
  const otherHtml = fileWith(html, { ...emptyData(SCHEMA), docId: OTHER })
  const draftKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort()
  // In the page: link a fake of the fresh file and save one card into it.
  const linkAndSave = async (html) => {
    const p = window.planfile
    const bootDocId = p.store.docId
    window.fake = window.__t.fake('planfile.html', html)
    await p.file.link(window.fake)
    p.store.tx('setup', (tx) => {
      const board = tx.create('board', { name: 'Board' })
      window.listId = tx.create('list', { board, name: 'List' })
      tx.create('card', { list: window.listId, title: 'saved' })
    })
    await window.__t.saved()
    return { text: window.fake.text, docId: p.store.docId, bootDocId }
  }
  // In the page booted from the file as last saved: what it finds, and what restoring the draft gives.
  const findAndRestore = async () => {
    const p = window.planfile
    const found = p.file.draft
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort()
    const before = p.store.list('card').map((c) => c.title)
    const restored = found ? await p.file.restoreDraft().then(() => 'restored', (err) => 'rejected: ' + (err.code || err.name)) : 'no draft'
    return { docId: p.store.docId, baseMatches: found && found.baseMatches, keys, before, restored, cards: p.store.list('card').map((c) => c.title) }
  }
  /** Boots the fresh file at `path`, links and saves; `strand` then makes the unsaved work. Returns both results. */
  const session = async (ctx, path, strand, arg) => {
    b.server.put(path, html)
    const one = await openApp(ctx, path)
    const saved = await one.evaluate(linkAndSave, html)
    const left = await one.evaluate(strand, arg)
    const errors = one.errors.slice()
    await one.close()
    b.server.put(path, saved.text) // the file as last saved
    return { saved, left, errors }
  }

  // ---- (a) the save fails ----
  {
    const ctx = await b.newContext()
    const { saved, left, errors } = await session(ctx, '/k1-failing.html', async () => {
      const p = window.planfile
      window.fake.fail = 'close'
      p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'made while the disk was failing' }))
      await window.__t.until(() => p.file.status.state === 'error', 5000, 'state error')
      return { keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort(), text: window.fake.text, memory: p.core.serializeData(p.store.data()) }
    })
    t.eq([saved.bootDocId, typeof saved.docId], [null, 'string'], '(set-up) the page booted from a file without a docId; the first save gave the file one')
    t.eq([left.keys, left.text === saved.text], [['planfile:draft:' + saved.docId], true], 'K1 the unsaved work of a page that booted without a docId is drafted under the docId its file holds by now')
    const two = await openApp(ctx, '/k1-failing.html')
    const back = await two.evaluate(findAndRestore)
    t.eq([back.docId, back.before, back.baseMatches], [saved.docId, ['saved'], true], 'K1, K3 the page booted from the file as last saved finds that draft (and its base is this file)')
    t.eq([back.restored, back.cards], ['restored', ['saved', 'made while the disk was failing']], 'K3 restoreDraft() brings back the card the failing disk never took')
    t.eq(errors.concat(two.errors), [], '(a) no console errors')

    // ---- (d) the same draft, left under new:<href> by a session that ended before the key moved ----
    const seed = (draft) => {
      if (localStorage.getItem('seeded') !== null) return
      localStorage.setItem('seeded', '1')
      localStorage.setItem('planfile:draft:new:' + location.href, JSON.stringify(draft))
    }
    const early = { at: '2026-01-02T03:04:05.000Z', baseHash: 'of an earlier session', text: left.memory }
    b.server.put('/k1-early.html', saved.text)
    const mine = await openApp(await b.newContext(), '/k1-early.html', { init: '(' + seed.toString() + ')(' + JSON.stringify(early) + ')' })
    const moved = await mine.evaluate(async () => {
      const p = window.planfile
      const out = { draft: p.file.draft, keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort() }
      out.restored = await p.file.restoreDraft().then(() => 'restored', (err) => 'rejected: ' + (err.code || err.name))
      out.cards = p.store.list('card').map((c) => c.title)
      return out
    })
    t.eq([moved.draft, moved.keys], [{ at: early.at, baseMatches: false }, ['planfile:draft:' + saved.docId]], 'K1 a page with a docId that finds nothing under its own key takes the draft under new:<href> that carries its docId, and keeps it under the docId from then on')
    t.eq([moved.restored, moved.cards], ['restored', ['saved', 'made while the disk was failing']], 'K3 and it restores like any other draft')
    const foreign = { ...early, text: left.memory.split(saved.docId).join(OTHER) }
    const theirs = await openApp(await b.newContext(), '/k1-early.html', { init: '(' + seed.toString() + ')(' + JSON.stringify(foreign) + ')' })
    const ignored = await theirs.evaluate(() => ({ draft: window.planfile.file.draft, keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')), href: location.href }))
    t.eq([ignored.draft, ignored.keys], [null, ['planfile:draft:new:' + ignored.href]], 'K1 a draft under new:<href> that carries another docId is some other fresh file\'s: not offered, and left where it is')
    t.eq(mine.errors.concat(theirs.errors), [], '(d) no console errors')
  }

  // ---- (b) unlink(), then an edit ----
  {
    const ctx = await b.newContext()
    const { saved, left, errors } = await session(ctx, '/k1-unlinked.html', async () => {
      const p = window.planfile
      const answer = await p.file.unlink()
      p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'made after unlinking' }))
      await window.__t.until(() => (localStorage.getItem('planfile:draft:' + p.store.docId) || '').includes('made after unlinking'), 3000, 'the draft of the unlinked page')
      return { state: answer.state, keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort() }
    })
    t.eq([left.state, left.keys], ['unlinked', ['planfile:draft:' + saved.docId]], 'K1 after unlink() the base is still the file as last saved: the draft goes under that file\'s docId')
    const two = await openApp(ctx, '/k1-unlinked.html')
    const back = await two.evaluate(findAndRestore)
    t.eq([back.before, back.restored, back.cards], [['saved'], 'restored', ['saved', 'made after unlinking']], 'K1, K3 the page booted from that file finds the work made after unlink()')
    t.eq(errors.concat(two.errors), [], '(b) no console errors')
  }

  // ---- (c) open() of another workspace while work is unsaved ----
  {
    const ctx = await b.newContext()
    const { saved, left, errors } = await session(ctx, '/k1-left.html', async (otherHtml) => {
      const p = window.planfile
      window.fake.fail = 'close'
      p.store.tx('add', (tx) => tx.create('card', { list: window.listId, title: 'unsaved when another file was opened' }))
      await window.__t.until(() => p.file.status.state === 'error', 5000, 'state error')
      const answer = await p.file.open(window.__t.fake('other.html', otherHtml))
      return { state: answer.state, fileName: answer.fileName, docId: p.store.docId, keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')).sort() }
    }, otherHtml)
    t.eq([left.state, left.fileName, left.docId], ['linked', 'other.html', OTHER], 'P4 (set-up) the tab now holds the other workspace')
    t.eq(left.keys, ['planfile:draft:' + saved.docId], 'P4, K1 the work the first file never took is parked under that file\'s docId, where its page will look')
    const two = await openApp(ctx, '/k1-left.html')
    const back = await two.evaluate(findAndRestore)
    t.eq([back.docId, back.before, back.restored, back.cards], [saved.docId, ['saved'], 'restored', ['saved', 'unsaved when another file was opened']], 'K1, K3 the page booted from the first file finds it')
    t.eq(await two.evaluate(draftKeys), ['planfile:draft:' + saved.docId], 'K2 a restored draft stays stored until a save succeeds')
    t.eq(errors.concat(two.errors), [], '(c) no console errors')
  }

  // ---- (e) a found draft nobody decided about moves along when the file is given its docId ----
  {
    const ctx = await b.newContext()
    b.server.put('/k1-moved.html', html)
    const one = await openApp(ctx, '/k1-moved.html')
    const made = await one.evaluate(async () => {
      const p = window.planfile
      p.store.tx('session one', (tx) => {
        const board = tx.create('board', { name: 'Board' })
        tx.create('card', { list: tx.create('list', { board, name: 'List' }), title: 'made in session one' })
      })
      const key = 'planfile:draft:new:' + location.href
      await window.__t.until(() => (localStorage.getItem(key) || '').includes('made in session one'), 3000, 'the draft of session one')
      return { docId: p.store.docId, keys: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')), key }
    })
    t.eq(made.keys, [made.key], '(set-up) an unlinked page of a fresh file drafts under new:<href>')
    await one.close()
    const two = await openApp(ctx, '/k1-moved.html')
    const kept = await two.evaluate(async (html) => {
      const p = window.planfile
      const out = { found: p.file.draft !== null, bootDocId: p.store.docId }
      window.fake = window.__t.fake('planfile.html', html)
      await p.file.link(window.fake) // without deciding about the draft
      p.store.tx('session two', (tx) => tx.update('ws', { name: 'named in session two' }))
      await window.__t.saved()
      out.docId = p.store.docId
      out.fileDocId = window.__t.dataOf(window.fake.text).docId
      out.keys = Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:'))
      const stored = p.core.parseDataText(JSON.parse(localStorage.getItem(out.keys[0])).text)
      out.stored = [stored.docId, stored.records.filter((r) => r.type === 'card').map((r) => r.title)]
      out.waiting = p.file.draft !== null
      out.text = window.fake.text
      return out
    }, html)
    t.eq([kept.found, kept.bootDocId, kept.waiting], [true, null, true], '(set-up) session two finds the draft, links and saves without deciding: the draft still waits (K3)')
    t.ok(typeof kept.docId === 'string' && kept.docId !== made.docId && kept.fileDocId === kept.docId, '(set-up) the edit of session two minted a docId of its own, and that is the one the file holds')
    t.eq(kept.keys, ['planfile:draft:' + kept.docId], 'K1 when the save gives the file its docId, the undecided draft moves from new:<href> to that docId; nothing is left under the old key')
    t.eq(kept.stored, [kept.docId, ['made in session one']], 'K1, K3 the moved draft still holds session one\'s work, and carries the docId the file holds')
    const errors = two.errors.slice()
    await two.close()
    b.server.put('/k1-moved.html', kept.text)
    const three = await openApp(ctx, '/k1-moved.html')
    const back = await three.evaluate(findAndRestore)
    t.eq([back.docId, back.before, back.restored, back.cards], [kept.docId, [], 'restored', ['made in session one']], 'K1, K3 the page booted from the saved file finds it under its docId and restores it: one docId in the file, the draft and the store')
    t.eq(await three.evaluate(() => window.planfile.store.get('ws').name), 'named in session two', 'K3 next to what session two saved')
    t.eq(one.errors.concat(errors, three.errors), [], '(e) no console errors')
  }

  // ================= K4: a snapshot kept before the docId was minted =================
  {
    // the --test-next app around the fresh file's schema-1 data: boot migrates, and keeps a snapshot first
    b.server.put('/k4-early.html', fileWith(distText('planfile-next.html'), extractDataText(html)))
    const ctx = await b.newContext()
    const early = async () => {
      const p = window.planfile
      const out = { bootDocId: p.store.docId, before: await p.file.snapshots() }
      p.store.tx('first change', (tx) => tx.create('board', { name: 'Board' }))
      out.docId = p.store.docId
      out.after = await p.file.snapshots()
      out.restore = await p.file.restoreSnapshot(out.before[0].id).then(() => 'restored', (err) => 'rejected: ' + (err.code || err.name))
      out.boards = p.store.list('board').length
      return out
    }
    const first = await openApp(ctx, '/k4-early.html')
    const snaps = await first.evaluate(early)
    t.eq([snaps.bootDocId, snaps.before.map((s) => [s.reason, s.docId])], [null, [['migration', null]]], 'K4 (set-up) a fresh file of an older schema: boot keeps a migration snapshot, under no docId')
    t.eq([typeof snaps.docId, snaps.after], ['string', snaps.before], 'K4 once the first change has minted the docId, file.snapshots() still lists the snapshot this page kept before')
    t.eq([snaps.restore, snaps.boards], ['restored', 0], 'K4 and restoreSnapshot() still takes it')
    const second = await openApp(ctx, '/k4-early.html') // another page of the same origin, with a snapshot of its own
    const others = await second.evaluate(early)
    t.eq([others.before.length, others.after.length, others.before[0].id !== snaps.before[0].id, others.after[0].id === others.before[0].id], [1, 1, true, true], 'K4 a second fresh page lists its own snapshot and not the first page\'s, before and after its docId is minted')
    t.eq(first.errors.concat(second.errors), [], 'K4 no console errors')
  }

  // ================= P1 (DECISIONS 30): the file a tab leaves by open() stays remembered =================
  {
    const ctx = await b.newContext()
    const countPickers = () => {
      window.picks = 0
      for (const name of ['showOpenFilePicker', 'showSaveFilePicker']) {
        const real = window[name]
        if (typeof real !== 'function') continue
        window[name] = (...args) => {
          window.picks++
          return real.apply(window, args)
        }
      }
    }
    b.server.put('/planfile.html', html)
    const pa = await openApp(ctx, '/planfile.html', { init: countPickers })
    const left = await pa.evaluate(async ({ html, otherHtml }) => {
      const p = window.planfile
      await window.__t.seed('planfile.html', html)
      await window.__t.link('planfile.html')
      p.store.tx('setup', (tx) => tx.create('board', { name: 'Board of A' }))
      await window.__t.saved()
      const docId = p.store.docId
      await window.__t.seed('other.html', otherHtml)
      const answer = await p.file.open(await window.__t.handle('other.html'))
      p.store.tx('in B', (tx) => tx.create('board', { name: 'Board of B' }))
      await window.__t.saved()
      return { docId, state: answer.state, fileName: answer.fileName, now: p.store.docId }
    }, { html, otherHtml })
    t.eq([left.state, left.fileName, left.now], ['linked', 'other.html', OTHER], 'P4 (set-up) a tab linked to A opened B and saved into it')
    await publish(pa, b.server) // A as last saved, where A's page is loaded from
    const again = await openApp(ctx, '/planfile.html', { init: countPickers })
    const seen = await again.evaluate(() => {
      const p = window.planfile
      return { state: p.file.status.state, fileName: p.file.status.fileName, docId: p.store.docId, boards: p.store.list('board').map((x) => x.name), picks: window.picks }
    })
    t.eq([seen.state, seen.fileName, seen.docId, seen.boards], ['linked', 'planfile.html', left.docId, ['Board of A']], 'P1 (DECISIONS 30) after open(B) in A\'s tab, A\'s page boots linked to A again: its handle was not forgotten')
    t.eq(seen.picks, 0, 'P1 and no picker was shown for that')
    t.eq(pa.errors.concat(again.errors), [], 'P1 no console errors')
  }

  // ================= T6, P4: open() of a file that holds what the tab already has =================
  {
    b.server.put('/t6-own.html', html)
    const own = await openApp(await b.newContext(), '/t6-own.html')
    await own.evaluate(linkAndSave, html)
    const reopened = await own.evaluate(async () => {
      const p = window.planfile
      const heard = []
      p.on('change', (e) => heard.push([e.origin, e.changes.length, p.store.canUndo, p.store.canRedo]))
      const before = [p.store.canUndo, p.file.status.dirty]
      const answer = await p.file.open(window.fake)
      return { before, heard, state: answer.state, dirty: answer.dirty, cards: p.store.list('card').map((c) => c.title), writes: window.fake.writes }
    })
    t.eq([reopened.before, reopened.state, reopened.dirty, reopened.cards, reopened.writes], [[true, false], 'linked', false, ['saved'], 1], '(set-up) open() of the page\'s own, clean file: nothing to load and nothing to write, but there was something to undo')
    t.eq(reopened.heard, [['load', 0, false, false]], 'T6, P4 it still emits one change event with origin load (no changes), and undo is cleared when it arrives')
    t.eq(own.errors, [], 'T6 no console errors')
  }
} catch (err) {
  t.ok(false, 'the failure test ran to the end', String((err && err.stack) || err))
} finally {
  await b.close()
}
t.done()
