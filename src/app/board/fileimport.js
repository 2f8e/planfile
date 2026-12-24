// Import of boards made with the kanban plugin of offidia (docs/BOARD.md): a sheet in three steps. Choose the
// offidia file or paste a board; see what was found, with everything that could not be read said line by line, and
// tick and name what to bring in; import. Nothing is written before "Import" is pressed, and each board is one
// transaction ("Import board") that Undo takes back. The reading and the planning are src/app/board/import.js.
//
// Sets ctx.hooks.openImport().
import { button, fill, h } from './dom.js'
import { filePick, readFileText, sheetFrame } from './filesheets.js'
import { closedName, count, errorWords, importCounts, importDone } from './filewords.js'
import { applyImport, parsePluginBoards, planImport } from './import.js'
import { extractParts } from '../../core/format.js'
import { fieldDef } from '../../core/registry.js'

// A Planfile file is recognised here, before the reader of offidia files sees it: every Planfile file carries that
// reader's code, and in it the very mark the reader knows an offidia file by.
const A_PLANFILE_FILE = 'This is a Planfile file, not an offidia file. To bring it in, close this and use \u201cOpen another file\u2026\u201d or \u201cMerge another file\u2026\u201d in the file menu.'
const NOTE = 'Nothing has been written yet. Each board is imported as one step, and Undo takes it back.'
// Each board is planned against the workspace as it is now, so the card numbers a plan names are those the board
// would get if it were imported alone.
const ORDER = 'The boards are imported from top to bottom. The card numbers named above are those a board would get by itself: with several boards, a later one is numbered on after the ones before it.'
const WHERE = { trash: 'From a page in the trash', template: 'From a page template' }

export function mountImport(ctx) {
  const { planfile, store, layers } = ctx

  /** The toast after an import, with Undo: one undo step for each board that was imported (so it is not ctx.sayUndo, which takes back one). */
  function offerUndo(results) {
    const n = results.length
    const toast = layers.toast(importDone(results), {
      key: 'file-import',
      action: 'Undo',
      onAction: () =>
        ctx.act('Undo', () => {
          for (let i = 0; i < n; i++) store.undo()
        }),
    })
    // Undo in the toast means "undo this import": once anything else changed, the toast no longer offers it.
    const off = planfile.on('change', () => {
      off()
      toast.close()
    })
  }

  function openImport() {
    if (ctx.frozen()) return void layers.toast('This workspace is read-only here, so nothing can be imported into it', { kind: 'note', key: 'file-import' })
    let source = null // { name, text } once something was read; name is '' for pasted text
    let all = false // also the boards on pages in the trash and in page templates
    let problems = []
    let rows = [] // { entry, ticked, name, plan, els }
    let failed = ''
    let root = null
    let main = null
    let goBtn = null
    let goWhy = null
    let orderNote = null
    let open = true

    const plan = (row) => planImport(row.entry, { name: row.name, store })
    const chosen = () => rows.filter((row) => row.ticked)

    /** Read `next`. With `again` it is the same text read once more: the ticks and the names typed so far stay. */
    function read(next, again) {
      const key = (entry) => entry.where + '|' + entry.name
      const before = new Map(again ? rows.map((row) => [key(row.entry), row]) : [])
      source = next
      failed = ''
      const found = extractParts(source.text) ? { boards: [], problems: [A_PLANFILE_FILE] } : parsePluginBoards(source.text, { all })
      problems = found.problems
      rows = found.boards.map((entry) => {
        const was = before.get(key(entry))
        return { entry, ticked: was ? was.ticked : true, name: was ? was.name : entry.name, plan: null, els: null }
      })
      for (const row of rows) row.plan = plan(row)
      draw()
      const back = again ? main.querySelector('[data-test="imp-all"]') : null
      if (back) back.focus()
      else root.focus()
    }

    async function onFile(picked) {
      try {
        read({ name: picked.name, text: await readFileText(picked) })
      } catch (err) {
        failed = 'That file could not be read' + (err && err.message ? ': ' + err.message + '.' : '.')
        draw()
      }
    }

    function startOver() {
      source = null
      rows = []
      problems = []
      failed = ''
      draw()
      root.focus()
    }

    function go() {
      const picked = chosen()
      if (!picked.length) return
      const results = []
      let stopped = null
      for (const row of picked) {
        try {
          results.push(applyImport(store, plan(row)))
          row.done = true
        } catch (err) {
          stopped = { row, err }
          break
        }
      }
      if (results.length) ctx.state.set({ boardId: results[0].boardId })
      if (!stopped) {
        sheet.close()
        offerUndo(results)
        return
      }
      rows = rows.filter((row) => !row.done)
      const why = errorWords(stopped.err, 'import') || (stopped.err && stopped.err.message) || 'unknown error'
      failed = (results.length ? count(results.length, 'board') + ' imported. ' : '') + '\u201c' + closedName(stopped.row.plan.board.name || stopped.row.entry.name) + '\u201d could not be imported: ' + why
      draw()
      root.focus()
      if (results.length) offerUndo(results)
    }

    /** The parts of a row that follow the plan: the counts and the warnings. The name field is left alone. */
    function refreshRow(row) {
      const { counts, warnings } = row.els
      const text = importCounts(row.plan.counts)
      if (counts.textContent !== text) counts.textContent = text
      const lines = row.plan.warnings || []
      if (JSON.stringify(lines) !== warnings.getAttribute('data-sig')) {
        warnings.setAttribute('data-sig', JSON.stringify(lines))
        fill(warnings, lines.map((line) => h('li', { test: 'imp-warning' }, line)))
        warnings.hidden = lines.length === 0
      }
    }

    function refreshGo() {
      if (!goBtn) return
      const n = chosen().length
      const label = n === 0 ? 'Import' : n === 1 ? 'Import 1 board' : 'Import ' + n + ' boards'
      const text = goBtn.querySelector('span')
      if (text.textContent !== label) text.textContent = label
      if (n === 0) goBtn.setAttribute('aria-disabled', 'true')
      else goBtn.removeAttribute('aria-disabled')
      goBtn.title = n === 0 ? 'Tick at least one board first.' : ''
      if (orderNote) orderNote.hidden = n < 2
      goWhy.hidden = true
    }

    function rowEl(row, at) {
      const max = fieldDef('board', 'name').max
      const tick = h('input', { type: 'checkbox', test: 'imp-pick', 'aria-label': 'Import \u201c' + row.entry.name + '\u201d' })
      tick.checked = row.ticked
      tick.addEventListener('change', () => {
        row.ticked = tick.checked
        row.els.li.setAttribute('data-picked', String(row.ticked))
        refreshGo()
      })
      const name = h('input', { class: 'pf-input', test: 'imp-name', type: 'text', maxlength: max, placeholder: row.entry.name, 'aria-label': 'Name of the board in Planfile', autocomplete: 'off' })
      name.value = row.name
      name.addEventListener('input', () => {
        row.name = name.value
        row.plan = plan(row)
        refreshRow(row)
      })
      const counts = h('p', { class: 'pf-fs-item-sub', test: 'imp-counts' })
      const warnings = h('ul', { class: 'pf-fs-lines pf-fs-warn', test: 'imp-warnings', hidden: true })
      const li = h('li', { class: 'pf-fs-item pf-imp-board', test: 'imp-board', id: 'b' + at, 'data-picked': String(row.ticked) }, tick, h('div', { class: 'pf-fs-item-main' }, name, counts, WHERE[row.entry.where] && h('p', { class: 'pf-fs-item-sub', test: 'imp-where' }, WHERE[row.entry.where]), warnings))
      row.els = { li, tick, name, counts, warnings }
      refreshRow(row)
      return li
    }

    function chooseView() {
      const paste = h('textarea', { class: 'pf-input pf-imp-paste', test: 'imp-paste', rows: 4, placeholder: 'Or paste a board here, as offidia stores it', 'aria-label': 'A board, as offidia stores it', spellcheck: 'false' })
      goBtn = null
      orderNote = null
      return [
        h('p', { class: 'pf-fs-text', test: 'imp-intro' }, 'Brings boards made with the kanban plugin of offidia into this workspace: their lists, cards, labels, checklists, due dates and archived cards. The offidia file is only read, never changed, and nothing is written here until you press Import.'),
        failed && h('p', { class: 'pf-fs-alert', test: 'imp-error', role: 'alert' }, failed),
        h('div', { class: 'pf-fs-actions' }, filePick('Choose an offidia file\u2026', { test: 'imp-file', accept: '.html,.htm,.json,text/html,application/json', icon: 'upload', onFile })),
        paste,
        h(
          'div',
          { class: 'pf-fs-actions' },
          button('Read the pasted text', {
            class: 'pf-btn',
            test: 'imp-read',
            onclick: () => {
              if (!paste.value.trim()) {
                failed = 'There is nothing pasted yet. Paste the board into the field first.'
                draw()
                return
              }
              read({ name: '', text: paste.value })
            },
          }),
        ),
      ]
    }

    function foundView() {
      const from = source.name ? '\u201c' + closedName(source.name) + '\u201d' : 'the pasted text'
      const allBox = h('input', { type: 'checkbox', test: 'imp-all' })
      allBox.checked = all
      allBox.addEventListener('change', () => {
        all = allBox.checked
        read(source, true)
      })
      orderNote = null
      goBtn = button('Import', { class: 'pf-btn pf-primary', test: 'imp-go', onclick: () => (chosen().length ? go() : void (goWhy.hidden = false)) })
      goWhy = h('p', { class: 'pf-fs-alert', test: 'imp-go-why', role: 'status', hidden: true }, 'Tick at least one board first.')
      const kids = [
        h('h3', { class: 'pf-fs-sub', test: 'imp-found' }, rows.length ? count(rows.length, 'board') + ' found in ' + from : 'No boards were found in ' + from),
        failed && h('p', { class: 'pf-fs-alert', test: 'imp-error', role: 'alert' }, failed),
        rows.length > 0 && h('ul', { class: 'pf-fs-list', test: 'imp-boards' }, rows.map(rowEl)),
        problems.length > 0 && h('div', { class: 'pf-fs-callout', test: 'imp-problems' }, h('p', { class: 'pf-fs-text' }, h('strong', null, rows.length ? 'What was left out or could not be read' : 'What was found instead')), h('ul', { class: 'pf-fs-lines' }, problems.map((line) => h('li', { test: 'imp-problem' }, line)))),
        h('label', { class: 'pf-check pf-imp-all' }, allBox, h('span', null, 'Also look on pages in the trash and in page templates')),
        rows.length > 0 && h('p', { class: 'pf-fs-text pf-fs-dim', test: 'imp-note' }, NOTE),
        rows.length > 1 && (orderNote = h('p', { class: 'pf-fs-text pf-fs-dim', test: 'imp-order', hidden: true }, ORDER)),
        goWhy,
        h('div', { class: 'pf-fs-actions' }, rows.length > 0 && goBtn, button(rows.length ? 'Choose something else' : 'Choose another file', { class: 'pf-btn' + (rows.length ? ' pf-quiet' : ' pf-primary'), test: 'imp-again', onclick: startOver })),
      ]
      if (!rows.length) goBtn = null
      return kids
    }

    function draw() {
      if (!open || !main) return
      fill(main, source ? foundView() : chooseView())
      refreshGo()
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        main = sheetFrame(body, close, 'Import boards from offidia')
      },
      {
        test: 'imp-sheet',
        label: 'Import boards from offidia',
        size: 'wide',
        onClose: () => {
          open = false
          off()
        },
      },
    )
    // The workspace changed under the open sheet: what an import would do is worked out again, in place.
    const off = planfile.on('change', () => {
      if (!open || !source) return
      for (const row of rows) {
        row.plan = plan(row)
        if (row.els) refreshRow(row)
      }
    })
    draw()
    return sheet
  }

  ctx.hooks.openImport = openImport
}
