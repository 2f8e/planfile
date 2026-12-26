// The pages of the Settings window (settings.js), in the order of its tabs. A page is one entry of TABS:
//   id, label, icon   the tab. The page is found by tests as `set-<id>`, its tab as `set-tab-<id>`
//   group             where what is set there lives. Tabs of one group stand together
//   note              the line under the title
//   page(ctx, tools)  called each time the window opens → { kids, draw }: what stands on the page, and draw(), which
//                     brings it up to date. draw() is called when the page is shown and whenever anything changes
// A setting shown here may have another place in the interface as well: both read and write the same thing.
import { CLEANUP_DAYS, ageText, archiveDays, expiredCards, setArchiveDays } from './actions-archive.js'
import { renameWorkspace } from './actions-board.js'
import { UNITS, UNIT_MAX, estimateUnit, setEstimateUnit } from './actions-looks.js'
import { button, fill, h } from './dom.js'
import { ago, errorWords } from './filewords.js'
import { fieldDef } from '../../core/registry.js'

const BROWSER = 'This browser'
const WORKSPACE = 'This workspace'
const IN_FILE = 'Kept in the file, so it is the same for everybody who uses it.'
const THEMES = [['system', 'Match the device'], ['light', 'Light'], ['dark', 'Dark']]

const quiet = (words, test) => h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note', test }, words)
const field = (label, control) => h('label', { class: 'pf-set-row' }, h('span', { class: 'pf-set-label' }, label), control)
const check = (box, words) => h('label', { class: 'pf-check pf-set-check' }, box, h('span', null, words))
const facts = (...pairs) => h('dl', { class: 'pf-fs-facts' }, pairs.map(([name, value, test]) => [h('dt', null, name), h('dd', { test }, value)]))
/** Enter keeps what was typed, as leaving the field does. */
const typed = (event) => {
  if (event.key === 'Enter' && !event.isComposing) event.target.dispatchEvent(new Event('change'))
}
/** Give a control the value in force, unless somebody is typing into it. */
const show = (input, value) => {
  if (input !== document.activeElement && input.value !== String(value)) input.value = String(value)
}
/**
 * One change to the workspace, with "Undo" in a toast. Not once the window is closed: a field that is taken out of the
 * page while somebody types in it says "change" too, and Escape is there to drop what was typed.
 */
const act = (ctx, tools, label, fn, done) => {
  if (ctx.frozen() || !tools.isOpen()) return
  ctx.act(label, () => {
    if (fn()) ctx.sayUndo(done(), 'settings')
  })
  tools.redraw()
}

function general({ state }) {
  const theme = h('select', { class: 'pf-input', test: 'set-theme', onchange: () => state.set({ theme: theme.value }) }, THEMES.map(([value, label]) => h('option', { value }, label)))
  const single = h('input', { type: 'checkbox', test: 'set-single', onchange: () => state.set({ singleKeys: single.checked }) })
  return {
    kids: [field('Theme', theme), check(single, 'Shortcuts of a single key, such as \u201ce\u201d or \u201c/\u201d. Turn them off if you dictate text or press keys by accident.')],
    draw() {
      theme.value = state.get('theme')
      single.checked = state.get('singleKeys') !== false
    },
  }
}

function connections(ctx, tools) {
  const { file } = ctx.planfile
  const list = h('ul', { class: 'pf-fs-list', test: 'set-services' })
  let forgetting = '' // the service whose "Forget" was pressed once

  function row({ id, name }) {
    const { at } = file.server
    const cloud = id !== 'webdav'
    const used = !!at && (cloud ? at.cloud === id : !at.cloud)
    const { known, signedIn } = cloud ? file.cloud.info(id) : {}
    const sub = used ? 'This page saves there now' + (cloud ? '' : ': ' + at.host) : signedIn ? 'Signed in' : known ? 'Its keys are kept, without a sign-in' : 'Not connected'
    const sure = forgetting === id
    const go = used ? 'Manage\u2026' : signedIn ? 'Choose file\u2026' : 'Connect\u2026'
    return h(
      'li',
      { class: 'pf-fs-item', id },
      h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, name), h('div', { class: 'pf-fs-item-sub', test: 'set-service-state' }, sub)),
      h('div', { class: 'pf-set-buttons' }, known && !used && button(sure ? 'Forget for good' : 'Forget', { class: sure ? 'pf-btn pf-fm-danger' : 'pf-btn', test: 'set-forget', label: (sure ? 'Forget for good: ' : 'Forget ') + name, onclick: () => {
        if (sure) file.cloud.forget(id)
        forgetting = sure ? '' : id
        tools.redraw()
      } }), button(go, { class: 'pf-btn', test: 'set-connect', label: go + ' ' + name, disabled: ctx.frozen() || file.status.state === 'readonly-newer', onclick: () => tools.leave(() => ctx.hooks.openStore(id)) })),
    )
  }
  return {
    kids: [list, quiet('\u201cForget\u201d takes the keys and the sign-in out of this browser. Files in the storage stay as they are.')],
    draw: () => fill(list, [...file.cloud.services, { id: 'webdav', name: 'WebDAV server' }].map(row)),
  }
}

function workspace(ctx, tools) {
  const { store } = ctx
  const name = h('input', { type: 'text', class: 'pf-input', test: 'set-name', maxlength: fieldDef('workspace', 'name').max, placeholder: 'Planfile', autocomplete: 'off', onkeydown: typed, onchange: () => act(ctx, tools, 'Rename workspace', () => renameWorkspace(store, name.value), () => 'The workspace is now called \u201c' + ctx.workspace() + '\u201d') })
  const unit = h('input', { type: 'text', class: 'pf-input', test: 'set-unit', maxlength: UNIT_MAX, placeholder: UNITS[0], autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', onkeydown: typed, onchange: () => act(ctx, tools, 'Change estimate unit', () => setEstimateUnit(store, unit.value), () => 'Estimates are now counted in \u201c' + estimateUnit(store) + '\u201d') })
  return {
    kids: [field('Name', name), field('Count estimates in', unit)],
    draw() {
      const ws = store.get('ws')
      name.disabled = unit.disabled = ctx.frozen()
      show(name, (ws && store.value(ws, 'name')) || '')
      show(unit, estimateUnit(store))
    },
  }
}

function archive(ctx, tools) {
  const { store } = ctx
  const clean = h('select', { class: 'pf-input', test: 'set-clean', onchange: () => tools.redraw() })
  const note = quiet('', 'set-clean-note')
  const apply = button('Use this age', { class: 'pf-btn pf-primary', test: 'set-clean-apply', onclick: () => {
    const days = Number(clean.value)
    clean.focus()
    act(ctx, tools, 'Change archive clean-up', () => setArchiveDays(store, days), () => (days ? 'Archived cards are now deleted after ' + ageText(days) : 'Archived cards are now kept'))
  } })
  let held = null // the age the list of ages was made for
  return {
    kids: [field('Delete cards', clean), note, h('div', { class: 'pf-fs-actions' }, apply)],
    draw() {
      const now = archiveDays(store)
      if (held !== now) { // changed here, by Undo or on another device: a choice that was not used yet is dropped
        held = now
        fill(clean, [...new Set([...CLEANUP_DAYS, now])].sort((a, b) => a - b).map((days) => h('option', { value: days }, days ? 'After ' + ageText(days) : 'Never')))
        clean.value = String(now)
      }
      const days = Number(clean.value)
      const over = expiredCards(store, days, ctx.now())
      const doomed = over ? ' ' + (over === 1 ? '1 card is' : over + ' cards are') + ' over that age now.' : ''
      note.textContent = days ? 'Cards are deleted for good ' + ageText(days) + ' after they were archived, on every board. That cannot be undone.' + doomed : 'Archived cards are kept until you delete them.'
      clean.disabled = ctx.frozen()
      apply.hidden = clean.disabled || days === now
    },
  }
}

function about(ctx, tools) {
  const { updates, version, build } = ctx.planfile
  const auto = h('input', { type: 'checkbox', test: 'set-auto', onchange: () => updates.setAuto(auto.checked) })
  const latest = h('div', null)
  const page = (words, what) => button(words, { class: 'pf-btn', test: 'set-page-' + what, onclick: () => updates.show(what) })
  let busy = false
  let failed = ''
  async function look() {
    if (busy) return
    busy = true
    failed = ''
    tools.redraw()
    try {
      await updates.check()
    } catch (err) {
      failed = errorWords(err, 'release') || 'Could not look for a new version.'
    }
    busy = false
    tools.redraw()
  }
  return {
    kids: [
      facts(['Version', version, 'set-version'], ['Build', String(build).split('+').pop(), 'set-build']),
      latest,
      check(auto, 'Look for a new version twice a day. This asks github.com and sends nothing about your work.'),
      h('h4', { class: 'pf-set-head' }, 'On github.com'),
      h('div', { class: 'pf-fs-actions' }, page('What is new', 'notes'), page('Project page', 'home'), page('Report a problem', 'report')),
    ],
    draw() {
      const { info } = updates
      const looked = info.at ? ' (looked ' + ago(new Date(info.at).toISOString(), ctx.now()) + ')' : ''
      auto.checked = info.auto
      fill(
        latest,
        h('p', { class: 'pf-fs-text', test: 'set-latest', role: 'status' }, busy ? 'Looking\u2026' : info.newer ? 'Planfile ' + info.version + ' is available.' : !info.at ? 'Planfile has not looked for a new version yet.' : info.version === null ? 'No version has been released yet.' : 'This is the newest version' + looked + '.'),
        failed && h('p', { class: 'pf-fs-alert', test: 'set-error', role: 'alert' }, failed),
        h(
          'div',
          { class: 'pf-fs-actions' },
          info.newer && button('Update to ' + info.version + '\u2026', { class: 'pf-btn pf-primary', test: 'set-update', icon: 'bolt', onclick: () => tools.leave(ctx.hooks.openUpdate) }),
          button('Check now', { class: 'pf-btn', test: 'set-check', icon: 'sync', onclick: look }),
        ),
      )
    },
  }
}

export const TABS = [
  { id: 'general', group: BROWSER, label: 'General', icon: 'screen', note: 'Kept in this browser only.', page: general },
  { id: 'connections', group: BROWSER, label: 'Connections', icon: 'cloud', note: 'Where this page can save its file, so that your other devices see the same work.', page: connections },
  { id: 'workspace', group: WORKSPACE, label: 'Workspace', icon: 'board', note: IN_FILE, page: workspace },
  { id: 'archive', group: WORKSPACE, label: 'Archive', icon: 'archive', note: IN_FILE, page: archive },
  { id: 'about', group: 'Planfile', label: 'About and updates', icon: 'info', note: 'Planfile is one HTML file that holds the app and your work.', page: about },
]
