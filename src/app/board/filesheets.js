// The sheets the file menu opens (docs/BOARD.md, "the file is the product's special trait"): snapshots, the
// conflict journal, merging another file and updating the app. Each says in plain words what the engine will do
// before it is asked to, and what it did afterwards (docs/API.md 5.5, 5.7, 5.8). The store and the file can change
// underneath an open sheet: every sheet listens and redraws, and survives what it shows going away.
import { bringBack, canPutBack, holdsValue, putBack } from './actions-file.js'
import { button, fill, h, icon } from './dom.js'
import { ago, buildWords, canReplaceApp, closedName, compareBuilds, count, errorWords, fileWords, journalWords, mergeWords, moment, snapshotWords, timeWords } from './filewords.js'
import { extractParts } from '../../core/format.js'

/** A file that is larger than this is not read: no Planfile or offidia file comes near it. */
const MAX_FILE_BYTES = 256 * 1024 * 1024

/** The head of a sheet (its title and a close button) and the element its contents go into. */
export function sheetFrame(body, close, title) {
  const main = h('div', { class: 'pf-fs-main' })
  body.classList.add('pf-fs')
  fill(body, h('header', { class: 'pf-fs-head' }, h('h2', { class: 'pf-fs-title' }, title), button('', { class: 'pf-icon-btn', test: 'fs-close', icon: 'x', label: 'Close', onclick: () => close() })), main)
  return main
}

/**
 * A control that lets the person choose one file to read: a real file input, dressed as a button, so that it
 * works in every browser and by keyboard. `opts`: `{ test, accept, icon, quiet, onFile(file) }`.
 */
export function filePick(label, opts) {
  const input = h('input', { type: 'file', class: 'pf-fs-file', test: opts.test, accept: opts.accept, 'aria-label': label })
  input.addEventListener('change', () => {
    const picked = input.files && input.files[0]
    input.value = '' // the same file can be chosen again
    if (picked) opts.onFile(picked)
  })
  return h('label', { class: 'pf-btn pf-fs-pick' + (opts.quiet ? '' : ' pf-primary') }, icon(opts.icon || 'folder'), h('span', null, label), input)
}

/** The text of a chosen file. Rejects with an error whose message is for the person. */
export async function readFileText(picked) {
  if (picked.size > MAX_FILE_BYTES) throw new Error('that file is far too large to be one of these')
  return picked.text()
}

/**
 * Redraw something inside `root` and keep the focus where it was: on the same control of the same item (found by
 * data-test, inside the element with the same data-id), or on `root` when that control is gone.
 */
export function keepFocus(root, redraw) {
  const active = document.activeElement
  const inside = active && active !== root && root.contains(active) ? active : null
  const test = inside ? inside.getAttribute('data-test') : null
  const item = inside ? inside.closest('[data-id]') : null
  const id = item && root.contains(item) ? item.getAttribute('data-id') : null
  redraw()
  if (!inside || inside.isConnected) return
  const scope = id === null ? root : Array.from(root.querySelectorAll('[data-id]')).find((el) => el.getAttribute('data-id') === id)
  const next = scope && test ? scope.querySelector('[data-test="' + test + '"]') : null
  if (next) next.focus()
  else root.focus()
}

const para = (text, test) => h('p', { class: 'pf-fs-text', test }, text)
/** A time (what timeWords answers) as the page shows it: in words, with the exact moment for the pointer that rests on it. */
const timeEl = (at, text) => h('time', { datetime: at.datetime, title: at.exact }, text || at.text)
const failure = (err, op, what) => errorWords(err, op) || 'Could not ' + what + (err && err.message ? ': ' + err.message + '.' : '.')

/**
 * The sheets of the file menu for the board `ctx`; `bar` is its file bar (src/app/board/filebar.js).
 * → { snapshots(), journal(), merge(), update() }: each opens its sheet.
 */
export function mountSheets(ctx, bar) {
  const { planfile, store, layers } = ctx
  const file = planfile.file

  // ---- snapshots ----

  function snapshots() {
    const offs = []
    let open = true
    let list = null // null: still being read
    let sig = ''
    let picked = null // the id of the snapshot whose "Restore" was pressed
    let failed = ''
    let busy = false
    let root = null
    let alertEl = null
    let listEl = null
    let emptyEl = null
    let lastSaved = file.status.lastSavedAt

    function restored(n, when) {
      if (n) ctx.sayUndo('The copy from ' + when + ' was restored: ' + count(n, 'item') + ' changed', 'file-restore')
      else layers.toast('Nothing had to change: the workspace already is what it was then', { kind: 'note', key: 'file-restore' })
    }

    async function go(snap, when) {
      if (busy) return
      busy = true
      try {
        const n = await file.restoreSnapshot(snap.id)
        sheet.close()
        restored(n, when)
      } catch (err) {
        failed = failure(err, 'snapshot', 'restore that copy')
        picked = null
        await load(true)
      } finally {
        busy = false
      }
    }

    function itemEl(snap, frozen) {
      const w = snapshotWords(snap, ctx.now())
      const asked = picked === snap.id
      return h(
        'li',
        { class: 'pf-fs-item', test: 'snap-item', id: snap.id, 'data-reason': snap.reason },
        h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, h('strong', { test: 'snap-when' }, w.when), h('span', { class: 'pf-fs-dim' }, w.ago)), h('div', { class: 'pf-fs-item-sub' }, h('span', { test: 'snap-why' }, w.why), h('span', { test: 'snap-size' }, w.size))),
        !frozen &&
          !asked &&
          button('Restore\u2026', {
            class: 'pf-btn',
            test: 'snap-pick',
            label: 'Restore the copy from ' + w.when + '\u2026',
            title: null,
            onclick: () => {
              picked = snap.id
              failed = ''
              draw()
              const goBtn = listEl.querySelector('[data-test="snap-go"]')
              if (goBtn) goBtn.focus()
            },
          }),
        asked &&
          h(
            'div',
            { class: 'pf-fs-confirm', test: 'snap-confirm' },
            para('Restoring turns the whole workspace back into what it was then (' + w.when + '). Everything made since is deleted, and what was deleted since comes back. What you have now is not lost: restoring is one step, and Undo takes it back.'),
            h(
              'div',
              { class: 'pf-fs-actions' },
              button('Restore this copy', { class: 'pf-btn pf-primary', test: 'snap-go', onclick: () => go(snap, w.when) }),
              button('Cancel', {
                class: 'pf-btn pf-quiet',
                test: 'snap-cancel',
                onclick: () => {
                  picked = null
                  draw()
                  const again = Array.from(listEl.querySelectorAll('[data-test="snap-item"]')).find((el) => el.getAttribute('data-id') === String(snap.id))
                  const pick = again && again.querySelector('[data-test="snap-pick"]')
                  if (pick) pick.focus()
                },
              }),
            ),
          ),
      )
    }

    function draw() {
      if (!open || !root) return
      keepFocus(root, () => {
        const frozen = ctx.frozen()
        alertEl.hidden = !failed
        alertEl.textContent = failed
        emptyEl.hidden = list !== null && list.length > 0
        emptyEl.textContent = list === null ? 'Looking for snapshots\u2026' : frozen ? 'No snapshots of this workspace are kept in this browser.' : bar.env().storageOff ? 'No snapshots. This browser is refusing Planfile some of its storage, so it may not be able to keep any.' : 'No snapshots yet. The first one is kept when Planfile first saves into the file.'
        listEl.hidden = list === null || list.length === 0
        fill(listEl, (list || []).map((snap) => itemEl(snap, frozen)))
      })
    }

    /** Read the list again; redraw when it changed (or when `force`). */
    async function load(force) {
      let next = []
      try {
        next = await file.snapshots()
      } catch (err) {
        next = []
      }
      if (!open) return
      const nextSig = JSON.stringify(next)
      const changed = list === null || nextSig !== sig
      list = next
      sig = nextSig
      if (picked !== null && !list.some((snap) => snap.id === picked)) picked = null
      if (changed || force) draw()
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        const main = sheetFrame(body, close, 'Snapshots')
        alertEl = h('p', { class: 'pf-fs-alert', test: 'snap-error', role: 'alert', hidden: true })
        listEl = h('ul', { class: 'pf-fs-list', test: 'snap-list', hidden: true })
        emptyEl = h('p', { class: 'pf-fs-empty', test: 'snap-empty' })
        fill(
          main,
          para('Planfile keeps copies of this workspace in this browser while you work: when it saves (one every ten minutes at most), and just before a merge, an app update or an overwrite. The newest 20 are kept. They are in this browser, not in the file.', 'snap-intro'),
          ctx.frozen() && para('This page can only show this workspace, so a copy cannot be restored here.', 'snap-note'),
          alertEl,
          listEl,
          emptyEl,
        )
      },
      {
        test: 'snap-sheet',
        label: 'Snapshots',
        onClose: () => {
          open = false
          for (const off of offs) off()
        },
      },
    )
    offs.push(
      planfile.on('status', (st) => {
        if (st.lastSavedAt === lastSaved) return
        lastSaved = st.lastSavedAt
        load(false)
      }),
      planfile.on('change', () => void load(false)),
    )
    draw()
    load(true)
    return sheet
  }

  // ---- the conflict journal ----

  function journal() {
    const offs = []
    const keys = new WeakMap() // journal entry → the data-id of its row
    const shown = new WeakSet() // entries whose lost value is shown in full
    let nextKey = 1
    let open = true
    let pending = false
    let root = null
    let listEl = null
    let emptyEl = null

    function selectAll(node) {
      const range = document.createRange()
      range.selectNodeContents(node)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }

    async function copy(entry, text) {
      try {
        await navigator.clipboard.writeText(text)
        layers.toast('Copied', { key: 'file-copy' })
      } catch (err) {
        // the browser does not let the page write to the clipboard: show the whole value, selected, to be copied by hand
        shown.add(entry)
        draw()
        const row = Array.from(listEl.children).find((el) => el.getAttribute('data-id') === keys.get(entry))
        const block = row && row.querySelector('[data-test="jr-mine"]')
        if (block) selectAll(block)
        layers.toast('The browser did not allow copying. The text is selected: press Ctrl+C.', { kind: 'note', key: 'file-copy' })
      }
    }

    function itemEl(entry, frozen) {
      if (!keys.has(entry)) keys.set(entry, 'e' + nextKey++)
      const w = journalWords(store, entry)
      const at = timeWords('instant', entry.at) // when it happened
      const valued = entry.field !== 'deleted' && entry.field !== 'pos'
      const inPlace = valued && holdsValue(store, entry)
      const long = w.mine.length > 60 || w.mine.indexOf('\n') >= 0
      let state = ''
      if (inPlace) state = 'Your version is in place again.'
      else if (valued && w.gone) state = 'This ' + w.noun + ' is deleted now.'
      return h(
        'li',
        { class: 'pf-fs-item pf-fs-stack', test: 'jr-item', id: keys.get(entry), 'data-field': entry.field, 'data-source': entry.source },
        h(
          'div',
          { class: 'pf-fs-item-main' },
          h('p', { class: 'pf-fs-text', test: 'jr-text' }, w.parts.map((part) => (typeof part === 'string' ? part : timeEl(part)))),
          w.mine !== '' && (long || shown.has(entry)) && h('div', { class: 'pf-fs-value', test: 'jr-mine', role: 'group', 'aria-label': 'Your version', tabindex: 0 }, w.mineAt ? timeEl(w.mineAt) : w.mine),
          h('div', { class: 'pf-fs-item-sub' }, h('span', { test: 'jr-when' }, at ? timeEl(at, moment(entry.at, ctx.now())) : ''), state && h('span', { test: 'jr-state' }, state)),
        ),
        h(
          'div',
          { class: 'pf-fs-actions' },
          !frozen && !inPlace && canPutBack(store, entry) && button('Put it back', { class: 'pf-btn', test: 'jr-put', onclick: () => ctx.act('Put back ' + w.field, () => void putBack(store, entry, w.field), (err) => errorWords(err, 'bring') || undefined) }),
          !frozen && w.restorable && button('Bring it back', { class: 'pf-btn', test: 'jr-bring', onclick: () => ctx.act('Bring back ' + w.noun, () => void bringBack(store, entry.id, w.noun), (err) => errorWords(err, 'bring') || undefined) }),
          w.mine !== '' && button('Copy my version', { class: 'pf-btn pf-quiet', test: 'jr-copy', onclick: () => copy(entry, w.mine) }),
        ),
      )
    }

    function draw() {
      if (!open || !root) return
      keepFocus(root, () => {
        const entries = planfile.journal.slice().reverse()
        const frozen = ctx.frozen()
        emptyEl.hidden = entries.length > 0
        listEl.hidden = entries.length === 0
        fill(listEl, entries.map((entry) => itemEl(entry, frozen)))
      })
    }

    /** The entries of one merge arrive one by one, just before its change event: they are drawn together. */
    function soon() {
      if (pending) return
      pending = true
      Promise.resolve().then(() => {
        pending = false
        draw()
      })
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        const main = sheetFrame(body, close, 'Conflict journal')
        listEl = h('ul', { class: 'pf-fs-list', test: 'jr-list', hidden: true })
        emptyEl = h('p', { class: 'pf-fs-empty', test: 'jr-empty' }, 'Nothing of yours has been replaced since this page was opened.')
        fill(main, para('When two copies of this workspace are joined and both changed the same thing, the later change wins. What lost is listed here, newest first, so that you can get it back. The list lasts until this page is reloaded.', 'jr-intro'), listEl, emptyEl)
      },
      {
        test: 'jr-sheet',
        label: 'Conflict journal',
        onClose: () => {
          open = false
          bar.journalShown(false)
          for (const off of offs) off()
        },
      },
    )
    offs.push(planfile.on('conflict', soon), planfile.on('change', soon))
    bar.journalShown(true)
    draw()
    return sheet
  }

  // ---- merging another file ----

  function merge() {
    let phase = 'pick' // 'pick', 'busy' or 'done'
    let failed = ''
    let done = null // { name, words, changes }
    let root = null
    let main = null

    async function onFile(picked) {
      if (phase === 'busy') return
      failed = ''
      phase = 'busy'
      draw()
      const events = []
      const off = planfile.on('change', (event) => {
        if (event.origin === 'merge' || event.origin === 'maintenance') events.push(event)
      })
      try {
        const result = await file.mergeFrom(await readFileText(picked))
        done = { name: picked.name, words: mergeWords(events, result), changes: (result && result.changes) || 0 }
        phase = 'done'
      } catch (err) {
        failed = failure(err, 'merge', 'merge that file')
        phase = 'pick'
      } finally {
        off()
      }
      draw()
      if (sheet.isOpen()) root.focus()
    }

    function pickView() {
      const now = bar.env()
      return [
        para('Pick another copy of this workspace: the conflict copy a sync tool left behind, a backup, a download. Planfile brings in everything that copy has and this one lacks. Where both changed the same thing, the later change wins, and what lost is listed in the conflict journal.', 'merge-intro'),
        para(now.storageOff ? 'The merge happens as soon as you pick the file, and it cannot be taken back with Undo. Planfile keeps a snapshot first when it can, but this browser is refusing it some of its storage: download a copy first to be safe.' : 'The merge happens as soon as you pick the file. It cannot be taken back with Undo, so Planfile keeps a snapshot of the workspace as it is now first.', 'merge-warning'),
        failed && h('p', { class: 'pf-fs-alert', test: 'merge-error', role: 'alert' }, failed),
        phase === 'busy' ? h('p', { class: 'pf-fs-empty', test: 'merge-busy', role: 'status' }, 'Merging\u2026') : h('div', { class: 'pf-fs-actions' }, filePick(failed ? 'Choose another file\u2026' : 'Choose the file to merge\u2026', { test: 'merge-file', accept: '.html,.htm,.json,text/html,application/json', icon: 'merge', onFile })),
      ]
    }

    function doneView() {
      const w = done.words
      const lines = w.lines.slice()
      if (!lines.length && done.changes > 0) lines.push(count(done.changes, 'item') + ' changed.')
      if (w.renumbered > 0) lines.push(count(w.renumbered, 'card') + ' got a new number, because both copies had given out the same one.')
      return [
        h('h3', { class: 'pf-fs-sub', test: 'merge-done' }, 'Merged \u201c' + closedName(done.name) + '\u201d'),
        w.nothing && !lines.length ? para('Nothing changed: this workspace already had everything that file holds.', 'merge-nothing') : h('ul', { class: 'pf-fs-lines', test: 'merge-lines' }, lines.map((line) => h('li', { test: 'merge-line' }, line))),
        w.conflicts > 0 &&
          h(
            'div',
            { class: 'pf-fs-callout', test: 'merge-conflicts' },
            para(count(w.conflicts, 'value') + ' this page held ' + (w.conflicts === 1 ? 'was' : 'were') + ' replaced by ' + (w.conflicts === 1 ? 'a later one' : 'later ones') + ' from the merged file. The conflict journal lists ' + (w.conflicts === 1 ? 'it' : 'them') + ', and lets you get ' + (w.conflicts === 1 ? 'it' : 'them') + ' back.'),
            button('Open the conflict journal', { class: 'pf-btn', test: 'merge-journal', icon: 'text', onclick: journal }),
          ),
        !(w.nothing && !lines.length) &&
          h(
            'div',
            { class: 'pf-fs-callout', test: 'merge-undo-note' },
            para(bar.env().storageOff ? 'A merge cannot be taken back with Undo. The workspace as it was just before should be among the snapshots, but this browser may have refused to keep it.' : 'A merge cannot be taken back with Undo. The workspace as it was just before is kept as a snapshot: restoring that is the way back.'),
            button('Open the snapshots', { class: 'pf-btn', test: 'merge-snapshots', icon: 'history', onclick: snapshots }),
          ),
        h(
          'div',
          { class: 'pf-fs-actions' },
          button('Done', { class: 'pf-btn pf-primary', test: 'merge-close', onclick: () => sheet.close() }),
          button('Merge another file', {
            class: 'pf-btn pf-quiet',
            test: 'merge-again',
            onclick: () => {
              phase = 'pick'
              done = null
              draw()
              root.focus()
            },
          }),
        ),
      ]
    }

    function draw() {
      if (!main || !sheet.isOpen()) return
      fill(main, phase === 'done' ? doneView() : pickView())
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        main = sheetFrame(body, close, 'Merge another file')
      },
      { test: 'merge-sheet', label: 'Merge another file' },
    )
    draw()
    return sheet
  }

  // ---- updating the app ----

  function update() {
    const updates = planfile.updates
    let picked = null // { name, text, build }
    let failed = ''
    let busy = false
    let root = null
    let main = null

    async function onFile(chosen) {
      failed = ''
      picked = null
      try {
        const text = await readFileText(chosen)
        const parts = extractParts(text)
        if (!parts) failed = errorWords({ code: 'E_NOT_PLANFILE' }, 'update')
        else picked = { name: chosen.name, text, build: parts.build }
      } catch (err) {
        failed = failure(err, 'update', 'read that file')
      }
      draw()
      if (sheet.isOpen()) root.focus()
    }

    /** Something that takes a while and may fail: what it says goes under the facts. */
    async function wait(op, what, fn) {
      if (busy) return
      busy = true
      failed = ''
      draw()
      try {
        await fn()
      } catch (err) {
        failed = failure(err, op, what)
      }
      busy = false
      draw()
    }
    const ask = () => wait('release', 'look for a new version', () => updates.check())
    const load = () =>
      wait('release', 'fetch the new version', async () => {
        const got = await updates.load()
        picked = { name: 'Planfile ' + got.version, text: got.text, build: got.build }
      })
    const copy = () =>
      wait('update', 'make the copy', async () => {
        file.downloadCopy({ app: picked.text })
        layers.toast('A copy with the newer app and everything in this workspace was downloaded. Open that file from now on, in place of this one.', { key: 'file-update' })
      })
    const release = () => {
      const { info } = updates
      const auto = h('input', { type: 'checkbox', test: 'upd-auto', checked: info.auto, onchange: () => updates.setAuto(auto.checked) })
      return h(
        'div',
        { class: 'pf-fs-callout', test: 'upd-release' },
        para(info.newer ? 'Planfile ' + info.version + ' is available.' : info.at === 0 ? 'Planfile has not looked for a new version yet.' : info.version === null ? 'No version has been released yet.' : 'This page runs the newest version (looked ' + ago(new Date(info.at).toISOString(), ctx.now()) + ').', 'upd-latest'),
        h('div', { class: 'pf-fs-actions' },
          info.newer && !picked && button('Get version ' + info.version, { class: 'pf-btn pf-primary', test: 'upd-get', icon: 'download', disabled: busy, onclick: load }),
          button('Check now', { class: 'pf-btn', test: 'upd-check', icon: 'sync', disabled: busy, onclick: ask }),
          info.newer && button('What is new', { class: 'pf-btn', test: 'upd-notes', onclick: () => updates.show() })),
        h('label', { class: 'pf-check' }, auto, h('span', null, 'Look for a new version twice a day. This asks github.com and sends nothing about your work.')),
      )
    }

    async function go() {
      if (busy || !picked) return
      busy = true
      const mine = picked
      try {
        const st = await file.updateApp(mine.text)
        bar.appInFile(mine.build)
        sheet.close()
        layers.toast('The app in ' + fileWords(st && st.fileName) + ' is now ' + buildWords(mine.build) + '. Reload this page to start using it.', { key: 'file-update', action: 'Reload', onAction: () => bar.run('reload') })
      } catch (err) {
        failed = failure(err, 'update', 'update the app')
        draw()
        if (sheet.isOpen()) root.focus()
      } finally {
        busy = false
      }
    }

    function draw() {
      if (!main || !sheet.isOpen()) return
      const now = bar.env()
      const other = now.fileBuild && now.fileBuild !== now.build ? now.fileBuild : null
      const refName = other ? 'the one this file carries' : 'the one this page runs'
      const verdict = picked ? compareBuilds(picked.build, other || now.build) : ''
      const words = {
        newer: 'That is newer than ' + refName + '.',
        same: 'That is the very build ' + (other ? 'this file carries' : 'this page runs') + '. Updating would write the file again and change nothing you can see.',
        rebuilt: 'That is the same version as ' + refName + ', built at another time.',
        older: 'That is older than ' + refName + '. Planfile does not put an older app into a file.',
      }
      const where = closedName(now.fileName || 'the file')
      fill(
        main,
        updates ? release() : null,
        para('The Planfile app lives inside each file. To bring this file to a newer Planfile, pick any file that already carries the newer version, for example a freshly downloaded one. Only the app is taken from it: your boards, lists and cards stay exactly as they are, and a snapshot is kept first.', 'upd-intro'),
        h(
          'dl',
          { class: 'pf-fs-facts' },
          h('dt', null, 'This page runs'),
          h('dd', { test: 'upd-current' }, buildWords(now.build)),
          other && h('dt', null, 'This file now carries'),
          other && h('dd', { test: 'upd-in-file' }, buildWords(other)),
          picked && h('dt', null, '\u201c' + closedName(picked.name) + '\u201d carries'),
          picked && h('dd', { test: 'upd-picked' }, buildWords(picked.build)),
        ),
        picked && h('p', { class: 'pf-fs-verdict', test: 'upd-verdict', 'data-verdict': verdict, role: 'status' }, words[verdict]),
        failed && h('p', { class: 'pf-fs-alert', test: 'upd-error', role: 'alert' }, failed),
        h(
          'div',
          { class: 'pf-fs-actions' },
          picked && !canReplaceApp(now) && button('Download a copy with this app', { class: 'pf-btn' + (verdict === 'newer' ? ' pf-primary' : ''), test: 'upd-copy', icon: 'download', disabled: busy || verdict === 'older', onclick: copy }),
          picked && canReplaceApp(now) && button('Update the app in ' + where, { class: 'pf-btn' + (verdict === 'newer' ? ' pf-primary' : ''), test: 'upd-go', onclick: go }),
          filePick(picked || failed ? 'Choose another file\u2026' : 'Choose a Planfile file\u2026', { test: 'upd-file', accept: '.html,.htm,text/html', icon: 'bolt', quiet: !!(updates && updates.info.newer) || !!picked && verdict === 'newer', onFile }),
        ),
        para(canReplaceApp(now) ? 'Afterwards this page asks to be reloaded: the new app starts with the reload.' : 'This page cannot replace the app in its file right now. A downloaded copy carries the newer app and this workspace; use it in place of the old file.', 'upd-after'),
      )
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        main = sheetFrame(body, close, 'Update the app')
      },
      { test: 'upd-sheet', label: 'Update the app' },
    )
    draw()
    return sheet
  }

  return { snapshots, journal, merge, update }
}
