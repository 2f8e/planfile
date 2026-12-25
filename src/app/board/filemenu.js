// The file menu (docs/BOARD.md, "the file is the product's special trait"): what the chip in the top bar opens.
// First it says, in words, where the work is and what to do when something is wrong; then it offers everything that
// can be done with the file. A row the engine would refuse in the present state is dimmed and says why (in its
// tooltip, to assistive technology, and under the row when it is pressed); nothing in the menu is a dead end.
//
// A flow that puts another workspace on the screen (Open another file, New workspace) first says what it would
// leave behind, inside the menu, when there is anything. Pickers are opened from inside the click, with nothing
// awaited before them (docs/API.md 2).
//
// Sets ctx.hooks.openFileMenu(anchorEl); src/app/board/fileimport.js, mounted from here, sets ctx.hooks.openImport().
import { button, h, icon } from './dom.js'
import { fileBar } from './filebar.js'
import { cloudStep } from './filecloud.js'
import { mountImport } from './fileimport.js'
import { mountSheets } from './filesheets.js'
import { closedName, errorWords, fileWords, leftBehind, menuRows, notices, placeName, statusWords, unsavedFate } from './filewords.js'
import { menuLabel } from './popover.js'
import { fieldDef } from '../../core/registry.js'

/** While the menu is open, "Saved 2 minutes ago" is brought up to date this often (ms). */
const TICK_MS = 5000

/** The notices the menu lists under its status: the state of the file itself is told by the status. */
const LISTED = ['storage', 'draft', 'reload', 'problems', 'skew']

/** Make `parent` hold exactly `kids`, in order, moving only what is out of place: a control that stays keeps its focus. */
function sync(parent, kids) {
  const want = kids.filter(Boolean)
  const stays = new Set(want)
  for (const child of Array.from(parent.children)) if (!stays.has(child)) child.remove()
  want.forEach((kid, at) => {
    if (parent.children[at] !== kid) parent.insertBefore(kid, parent.children[at] || null)
  })
}

export function mountFileMenu(ctx) {
  const bar = fileBar(ctx)
  if (!bar) return
  const { planfile, layers } = ctx
  const file = planfile.file
  const sheets = mountSheets(ctx, bar)
  let menu = null // { box, close, watcher } while the menu is open
  let view = 'rows' // or the step that is open: 'save-as', 'open', 'create', 'cloud', 'server', 'overwrite'
  let step = null // { el, refresh(env), focus } of the open step
  let whyId = null // the dimmed row that was pressed: its reason is shown under it
  let offEscape = null
  let timer = 0
  const rowEls = new Map() // row id → { el, sig }
  const noteEls = new Map() // notice name → { el, sig }

  const explain = (op) => (err) => errorWords(err, op) || undefined
  const say = (text, key) => layers.toast(text, { key: key || 'file-done' })

  // ---- what the rows do ----

  function shut(refocus) {
    if (menu) menu.close(refocus)
  }

  /** Save what can be saved before another workspace takes the tab: the engine does the save first, then the switch. */
  function saveFirst(now) {
    if (unsavedFate(now) === 'save') file.saveNow().catch(() => {})
  }

  function openOther() {
    const now = bar.env()
    shut(true)
    ctx.act(
      'Open another file',
      async () => {
        saveFirst(now)
        const st = await file.open()
        say('Opened ' + fileWords(st && st.fileName) + '. This page now shows what it holds.')
      },
      explain('open'),
    )
  }

  function createWorkspace(name) {
    const now = bar.env()
    shut(true)
    ctx.act(
      'Make a new workspace',
      async () => {
        saveFirst(now)
        const made = await file.newWorkspace(name)
        if (typeof made === 'string') say('The new workspace was downloaded as a file. Open that file to work in it; this page still shows the workspace it had.')
        else say('The new workspace is in ' + fileWords(made && made.fileName, 'its file') + ', and this page now shows it')
      },
      explain('create'),
    )
  }

  function saveAs(separate) {
    shut(true)
    ctx.act(
      'Save as',
      async () => {
        const st = await file.saveAs({ separate })
        say('Saved as ' + fileWords(st && st.fileName, 'a new file') + '. This page now saves into that file' + (separate ? ', which is a workspace of its own from here on.' : '; the file it used before stays as it is.'))
      },
      explain('saveAs'),
    )
  }

  function overwrite() {
    shut(true)
    ctx.act(
      'Overwrite the file',
      async () => {
        const st = await file.overwrite()
        if (st && st.state === 'linked') say(fileWords(st.fileName, 'The file') + ' now holds what this page holds')
        else if (st && st.state === 'error') layers.toast('The file could not be overwritten' + (bar.env().storageOff ? '' : '. Your changes are still kept in this browser.'), { kind: 'error', key: 'file-save' })
      },
      explain('overwrite'),
    )
  }

  const ACT = {
    reload: () => bar.run('reload'),
    save: () => bar.run('retry'),
    allow: () => bar.run('allow'),
    connect: () => {
      shut(true)
      bar.run('connect')
    },
    'save-as': () => enter('save-as'),
    open: () => (unsavedFate(bar.env()) === 'park' ? enter('open') : openOther()),
    create: () => enter('create'),
    cloud: () => enter('cloud'),
    server: () => enter('server'),
    leave: () => {
      const now = bar.env()
      const where = now.server.at ? now.server.at.host : 'the file in the cloud'
      saveFirst(now)
      shut(true)
      ctx.act('Stop saving to ' + where, async () => {
        await file.unlink()
        say('This page no longer saves to ' + where + '. The file there stays as it is.')
      })
    },
    download: () => {
      shut(true)
      ctx.act(
        'Download a copy',
        () => {
          file.downloadCopy()
          say('A copy was downloaded, with everything in it as it is right now', 'file-download')
        },
        explain('download'),
      )
    },
    overwrite: () => enter('overwrite'),
    merge: () => {
      shut(true)
      sheets.merge()
    },
    snapshots: () => {
      shut(true)
      sheets.snapshots()
    },
    import: () => {
      shut(true)
      if (ctx.hooks.openImport) ctx.hooks.openImport()
    },
    update: () => {
      shut(true)
      sheets.update()
    },
    journal: () => {
      shut(true)
      sheets.journal()
    },
    problems: () => {
      shut(false)
      if (typeof ctx.showDiagnostics === 'function') ctx.showDiagnostics(true)
    },
  }

  // ---- the steps: a second look before something that cannot simply be undone ----

  function stepFrame(name, title, kids) {
    return h('div', { class: 'pf-fm-step', test: 'fm-step', 'data-step': name }, h('div', { class: 'pf-fm-step-head' }, button('', { class: 'pf-icon-btn', test: 'fm-back', icon: 'left', label: 'Back to the file menu', onclick: () => leave(true) }), h('h2', { class: 'pf-fm-step-title' }, title)), kids)
  }

  const fine = (text, test) => h('p', { class: 'pf-fm-fine', test }, text)

  const STEPS = {
    'save-as'() {
      const separate = h('input', { type: 'checkbox', test: 'fm-separate' })
      const go = button('Choose where to save\u2026', { class: 'pf-btn pf-primary', test: 'fm-save-as-go', onclick: () => saveAs(separate.checked) })
      const el = stepFrame('save-as', 'Save as\u2026', [
        fine('Writes a complete copy, the app and everything in this workspace, into a file you choose. From then on this page saves into the new file; the file it uses now stays as it is.'),
        h('label', { class: 'pf-check pf-fm-check' }, separate, h('span', null, 'Make it a separate workspace')),
        fine('Leave this off for a second copy of the same workspace: the two can be merged again later. Turn it on when the copy should go its own way, for example as a template.'),
        h('div', { class: 'pf-fm-actions' }, go),
      ])
      return { el, refresh() {}, focus: go, allowed: (now) => !now.frozen && now.state !== 'readonly-newer' && now.canSavePick }
    },
    open() {
      const left = fine('', 'fm-left-behind')
      const go = button('Open another file\u2026', { class: 'pf-btn pf-primary', test: 'fm-open-go', onclick: openOther })
      const copy = button('Download a copy first', { class: 'pf-btn', test: 'fm-open-download', icon: 'download', onclick: () => ctx.act('Download a copy', () => void file.downloadCopy(), explain('download')) })
      const el = stepFrame('open', 'Open another file\u2026', [fine('This page will show the other file\u2019s workspace instead of this one.'), left, h('div', { class: 'pf-fm-actions' }, go, copy)])
      return {
        el,
        refresh(now) {
          const text = leftBehind(now) || 'Everything is saved now: opening another file leaves nothing behind.'
          if (left.textContent !== text) left.textContent = text
        },
        focus: go,
        allowed: (now) => !now.frozen && now.state !== 'readonly-newer' && now.canPick,
      }
    },
    create() {
      const max = fieldDef('workspace', 'name').max
      const run = () => createWorkspace(name.value.trim())
      const name = h('input', {
        class: 'pf-input',
        test: 'fm-create-name',
        type: 'text',
        maxlength: max,
        placeholder: 'Name of the new workspace',
        'aria-label': 'Name of the new workspace',
        autocomplete: 'off',
        onkeydown: (event) => {
          if (event.key === 'Home' || event.key === 'End') event.stopPropagation() // the caret's keys, not the menu's
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault()
            run()
          }
        },
      })
      const what = fine('')
      const left = fine('', 'fm-left-behind')
      const go = button('', { class: 'pf-btn pf-primary', test: 'fm-create-go', onclick: run })
      const goText = go.querySelector('span') || go.appendChild(h('span', null, ''))
      const el = stepFrame('create', 'New workspace\u2026', [what, left, name, h('div', { class: 'pf-fm-actions' }, go)])
      return {
        el,
        refresh(now) {
          const picks = now.canSavePick
          const text = picks ? 'Makes a new, empty workspace in a file of its own, and this page then shows it. The workspace you have now stays in its own file.' : 'This browser cannot switch to a new file by itself. Planfile downloads the new, empty workspace as a file: open that file to work in it. This page stays as it is.'
          if (what.textContent !== text) what.textContent = text
          const behind = picks ? leftBehind(now) : ''
          left.hidden = !behind
          if (left.textContent !== behind) left.textContent = behind
          const label = picks ? 'Choose where to save\u2026' : 'Download the new file'
          if (goText.textContent !== label) goText.textContent = label
        },
        focus: name,
        allowed: (now) => !now.frozen && now.state !== 'readonly-newer',
      }
    },
    cloud: (service) => cloudStep(ctx, { env: bar.env, stepFrame, fine, say, shut, saveFirst, place: () => layers.place() }, service),
    server() {
      let busy = false
      let more = '' // what else can be done after a refusal: 'open' or 'create'
      const caret = (event) => {
        if (event.key === 'Home' || event.key === 'End') event.stopPropagation() // the caret's keys, not the menu's
      }
      const edited = () => told('', '') // what was said was about what stood here before
      const info = file.server
      const address = h('input', { type: 'url', class: 'pf-input', test: 'fm-server-address', placeholder: 'https://cloud.example/plans/planfile.html', autocomplete: 'off', spellcheck: 'false', value: (info.at && !info.at.own && info.at.address) || info.address, onkeydown: caret, oninput: edited })
      const user = h('input', { type: 'text', class: 'pf-input', test: 'fm-server-user', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', onkeydown: caret, oninput: edited })
      const password = h('input', { type: 'password', class: 'pf-input', test: 'fm-server-password', autocomplete: 'current-password', onkeydown: caret, oninput: edited })
      const labelled = (label, input) => h('label', { class: 'pf-fm-field' }, h('span', null, label), input)
      const failed = h('p', { class: 'pf-fm-fine pf-fm-failed', test: 'fm-server-error', role: 'alert', hidden: true })
      const left = fine('', 'fm-left-behind')
      const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-server-go' }, 'Connect')
      const other = button('Open that workspace instead', { class: 'pf-btn', test: 'fm-server-open', onclick: () => connect('open') })
      const make = button('Put this workspace there', { class: 'pf-btn', test: 'fm-server-create', onclick: () => connect('create') })
      const own = h(
        'div',
        { class: 'pf-fm-own', test: 'fm-server-own' },
        fine('This page came from ' + info.host + ', which can store it. Every change then goes into the file there.'),
        button('Save to ' + info.host, { class: 'pf-btn pf-primary', test: 'fm-server-own-go', onclick: () => {
          shut(true)
          bar.run('server')
        } }),
      )

      function told(text, next) {
        more = next
        failed.hidden = !text
        failed.textContent = text
        show(bar.env())
        layers.place()
      }
      function show(now) {
        own.hidden = !now.server.offer || !!(now.server.at && now.server.at.own)
        other.hidden = more !== 'open'
        make.hidden = more !== 'create'
        const behind = more === 'open' ? leftBehind(now) : ''
        left.hidden = !behind
        if (left.textContent !== behind) left.textContent = behind
        for (const el of [go, other, make]) el.disabled = busy
        go.textContent = busy ? 'Connecting\u2026' : 'Connect'
      }

      async function connect(how) {
        if (busy) return
        busy = true
        told('', '')
        try {
          if (how === 'open') saveFirst(bar.env())
          const st = await file.connectServer({ address: address.value, user: user.value, password: password.value, how })
          busy = false
          password.value = ''
          if (st.state !== 'linked') return told(errorWords(st.error, 'server') || 'The server did not take the file.', '')
          if (el.isConnected) shut(true)
          say((how === 'open' ? 'Opened ' : 'Every change is now saved into ') + fileWords(placeName(st.fileName, file.server)) + (how === 'open' ? '. This page now shows what it holds.' : ''))
        } catch (err) {
          busy = false
          told(errorWords(err, 'server') || (err && err.message) || 'That did not work.', err && err.code === 'E_DIFFERENT_DOC' ? 'open' : err && err.code === 'E_SERVER_GONE' && how === 'link' ? 'create' : '')
        }
      }

      const form = h(
        'form',
        {
          class: 'pf-fm-form',
          novalidate: true,
          onsubmit: (event) => {
            event.preventDefault()
            connect('link')
          },
        },
        fine('Give the address of a Planfile file on a WebDAV server. The user name and the password are used until this page is closed and are not kept anywhere.'),
        labelled('Address of the file', address),
        labelled('User name, if the server asks for one', user),
        labelled('Password', password),
        failed,
        left,
        h('div', { class: 'pf-fm-actions' }, go, other, make),
      )
      const el = stepFrame('server', 'Save to a WebDAV server\u2026', [own, form])
      return { el, refresh: show, focus: info.offer && !info.at ? own.querySelector('button') : address, allowed: (now) => !now.frozen && now.state !== 'readonly-newer' }
    },
    overwrite() {
      const what = fine('')
      const go = button('Overwrite the file', { class: 'pf-btn pf-fm-danger', test: 'fm-overwrite-go', onclick: overwrite })
      const el = stepFrame('overwrite', 'Overwrite the file\u2026', [what, h('div', { class: 'pf-fm-actions' }, go)])
      return {
        el,
        refresh(now) {
          const name = closedName(now.fileName || 'the file')
          const text = 'Replaces everything in ' + name + ' with what this page holds. Whatever the file holds now and this page does not is gone from the file. Planfile first keeps what the file holds as a snapshot, when it can read it.'
          if (what.textContent !== text) what.textContent = text
        },
        focus: go,
        allowed: (now) => now.state === 'conflict' && !now.frozen,
      }
    },
  }

  function enter(name, arg) {
    view = name
    step = STEPS[name](arg)
    whyId = null
    if (!offEscape) offEscape = layers.onEscape(() => leave(true))
    draw()
    step.focus.focus()
  }

  /** Back from a step to the rows; with `refocus` the row that led into the step gets the focus. */
  function leave(refocus) {
    const from = view
    if (step && step.leave) step.leave()
    view = 'rows'
    step = null
    if (offEscape) offEscape()
    offEscape = null
    if (!menu) return
    draw()
    const row = refocus && rowEls.get(from)
    if (row && row.el.isConnected) row.el.focus()
  }

  // ---- drawing ----

  const headIcon = h('span', { class: 'pf-fm-status-icon' })
  const headTitle = h('strong', { class: 'pf-fm-status-title', test: 'fm-status-title' })
  const headText = h('p', { class: 'pf-fm-status-text', test: 'fm-status-text' })
  const head = h('div', { class: 'pf-fm-status', test: 'fm-status', role: 'status' }, headIcon, h('div', { class: 'pf-fm-status-main' }, headTitle, headText))
  const notesEl = h('div', { class: 'pf-fm-notes', test: 'fm-notes' })
  const rowsEl = h('div', { class: 'pf-fm-rows' })
  const moreLabel = menuLabel('More')
  const whyEl = h('p', { class: 'pf-fm-why', test: 'fm-why', role: 'status' })
  const descEl = h('div', { hidden: true })

  function noteEl(notice) {
    const keys = notice.actions.filter((key) => key !== 'dismiss' && key !== 'reload')
    return h(
      'div',
      { class: 'pf-fm-note', test: 'fm-note', 'data-name': notice.name, 'data-kind': notice.kind },
      icon(notice.icon),
      h(
        'div',
        { class: 'pf-fm-note-main' },
        h('p', { class: 'pf-fm-note-text' }, h('strong', null, notice.title), ' ', notice.text),
        keys.length > 0 && h('div', { class: 'pf-fm-actions' }, keys.map((key) => button(bar.buttons[key], { class: 'pf-btn', test: 'fm-note-' + key, onclick: () => (key === 'details' ? ACT.problems() : bar.run(key, notice.name)) }))),
      ),
    )
  }

  function rowEl(row) {
    const el = h(
      'button',
      { type: 'button', class: 'pf-menu-item pf-fm-row', test: 'fm-' + row.id, 'data-row': row.id, 'aria-disabled': row.off ? 'true' : null, title: row.off, onclick: () => pick(row.id) },
      icon(row.icon),
      h('span', { class: 'pf-menu-label' }, row.label),
      row.badge && h('span', { class: 'pf-fm-badge', test: 'fm-badge' }, row.badge),
      row.hint && h('span', { class: 'pf-fm-hint' }, row.hint),
    )
    if (row.off) el.setAttribute('aria-describedby', 'pf-fm-why-' + row.id)
    return el
  }

  let rowsNow = []

  function pick(id) {
    const row = rowsNow.find((one) => one.id === id)
    if (!row) return
    if (row.off) {
      whyId = whyId === id ? null : id
      draw()
      return
    }
    whyId = null
    ACT[id]()
  }

  function cached(map, key, sig, make) {
    let entry = map.get(key)
    if (!entry || entry.sig !== sig) {
      entry = { el: make(), sig }
      map.set(key, entry)
    }
    return entry.el
  }

  function draw() {
    if (!menu) return
    const now = bar.env()
    if (step && !step.allowed(now)) return leave(false) // the state changed under an open step: it no longer applies

    const words = statusWords(now)
    if (head.getAttribute('data-icon') !== words.icon) {
      head.setAttribute('data-icon', words.icon)
      headIcon.replaceChildren(icon(words.icon))
    }
    head.setAttribute('data-tone', words.tone)
    head.setAttribute('data-state', now.state)
    if (headTitle.textContent !== words.title) headTitle.textContent = words.title
    if (headText.textContent !== words.text) headText.textContent = words.text

    if (step) {
      step.refresh(now)
      sync(menu.box, [head, step.el])
      layers.place()
      return
    }

    const listed = notices(now, { all: true }).filter((notice) => LISTED.includes(notice.name) && !(notice.name === 'reload' && notice.kind === 'warn'))
    sync(notesEl, listed.map((notice) => cached(noteEls, notice.name, JSON.stringify(notice), () => noteEl(notice))))

    const active = menu.box.contains(document.activeElement) ? document.activeElement : null
    rowsNow = menuRows(now)
    const kids = []
    const descs = []
    let inMore = false
    for (const row of rowsNow) {
      if (row.more && !inMore) {
        inMore = true
        kids.push(moreLabel)
      }
      kids.push(cached(rowEls, row.id, JSON.stringify(row), () => rowEl(row)))
      if (row.off) {
        const desc = h('span', null, 'Not available. ' + row.off)
        desc.id = 'pf-fm-why-' + row.id
        descs.push(desc)
        if (whyId === row.id) {
          if (whyEl.textContent !== row.off) whyEl.textContent = row.off
          kids.push(whyEl)
        }
      } else if (whyId === row.id) whyId = null
    }
    sync(rowsEl, kids)
    descEl.replaceChildren(...descs)
    sync(menu.box, [head, listed.length > 0 && notesEl, rowsEl, descEl])
    layers.place()
    // A control that was redrawn or went away while it had the focus: the focus stays in the menu.
    if (active && !active.isConnected) {
      const test = active.getAttribute('data-test')
      const next = (test && menu.box.querySelector('[data-test="' + test + '"]')) || rowsEl.querySelector('button')
      if (next) next.focus()
    }
  }

  function closed() {
    if (!menu) return
    menu.watcher.disconnect()
    menu = null
    if (step && step.leave) step.leave()
    clearInterval(timer)
    if (offEscape) offEscape()
    offEscape = null
    view = 'rows'
    step = null
    whyId = null
  }

  /** Open the menu under `anchor` (the chip, the "\u22ef" button); with none given, under the chip. */
  function openMenu(anchor) {
    const at = anchor || ctx.root.querySelector('[data-test="file-chip"]')
    if (!at) return
    layers.open(
      at,
      (box, close) => {
        closed() // a menu that was open on another anchor
        box.classList.add('pf-fm')
        box.setAttribute('aria-label', 'File')
        // The popover is taken out of the page when it closes, whoever closes it: that ends the menu.
        const watcher = new MutationObserver(() => {
          if (menu && !menu.box.isConnected) closed()
        })
        watcher.observe(box.parentNode, { childList: true })
        menu = { box, close, watcher }
        timer = setInterval(draw, TICK_MS)
        draw()
      },
      { test: 'file-menu', align: 'end', role: 'dialog' },
    )
  }

  bar.watch(draw)
  planfile.on('change', draw)
  planfile.on('conflict', draw)
  bar.openers.journal = () => sheets.journal()
  bar.openers.server = () => {
    if (!menu) openMenu()
    if (menu) enter('server')
  }
  bar.openers.update = () => sheets.update()
  ctx.hooks.openUpdate = () => sheets.update()
  bar.openers.cloud = () => {
    if (!menu) openMenu()
    if (menu) enter('cloud')
  }
  /** The form for one storage: the id of a cloud service, or 'webdav'. */
  ctx.hooks.openStore = (id) => {
    if (!menu) openMenu()
    if (menu) enter(id === 'webdav' ? 'server' : 'cloud', id)
  }
  ctx.hooks.openFileMenu = openMenu
  mountImport(ctx)
}
