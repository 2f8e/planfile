// The pages of the Settings window (settings.js), in the order of its tabs. A page is one entry of TABS:
//   id, label, icon   the tab. The page is found by tests as `set-<id>`, its tab as `set-tab-<id>`
//   group             where what is set there lives. Tabs of one group stand together
//   note              the line under the title
//   badge(env)        optional: a short text beside the name, '' for none. `env` is what filewords.js describes
//   page(ctx, tools)  called when the page is first shown → { kids, draw, show, hide, go }: what stands on the page, and
//                     draw(), which brings it up to date: called when the page is shown and whenever anything changes.
//                     show() and hide(), both optional: the page comes on screen, and leaves it (another tab, or the
//                     window closes). go(what), optional: openSettings(tab, what) wants this part of the page
//   tools             redraw(); isOpen(); home(), to put the focus on the tab; leave(fn), to go on in another window
// A setting shown here may have another place in the interface as well: both read and write the same thing.
import { CLEANUP_DAYS, ageText, archiveDays, expiredCards, setArchiveDays } from './actions-archive.js'
import { renameWorkspace } from './actions-board.js'
import { UNITS, estimateUnit, setEstimateUnit } from './actions-looks.js'
import { connectionsPage } from './connections.js'
import { button, fill, h, setPaint } from './dom.js'
import { fileBar } from './filebar.js'
import { PALETTES, pairOf } from './palette.js'

const BROWSER = 'This browser'
const WORKSPACE = 'This workspace'
const IN_FILE = 'Kept in the file, so it is the same for everybody who uses it.'
const THEMES = [['system', 'Match the device'], ['light', 'Light'], ['dark', 'Dark']]
const LOOKS = [['classic', 'Classic'], ['panels', 'Panels']]
/** What the standard colours of a look are, for their swatch and as the start of a person's own. */
const STANDARD = { classic: { board: '#166fae', accent: '#0c66e4' }, panels: { board: '#ecece8', accent: '#8fb824' } }

const quiet = (words, test) => h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note', test }, words)
const field = (label, control) => h('label', { class: 'pf-set-row' }, h('span', { class: 'pf-set-label' }, label), control)
const check = (box, words) => h('label', { class: 'pf-check pf-set-check' }, box, h('span', null, words))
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

/** The colour themes as swatches to choose from, and the two colours of a person's own. */
function colours(state) {
  const inForce = () => pairOf(state.get('palette'), state.get('own')) || STANDARD[state.get('look')]
  const choose = (id) => {
    const { board, accent } = state.get('own') || inForce() // one's own colours begin with those on screen
    state.set(id === 'own' ? { palette: id, own: { board, accent } } : { palette: id })
    draw()
  }
  const pick = () => {
    state.set({ palette: 'own', own: { board: board.value, accent: accent.value } })
    draw()
  }
  const board = h('input', { type: 'color', class: 'pf-set-colour', test: 'set-own-board', oninput: () => pick() })
  const accent = h('input', { type: 'color', class: 'pf-set-colour', test: 'set-own-accent', oninput: () => pick() })
  const swatches = PALETTES.map(({ id, name }) => {
    const dot = h('span', { class: 'pf-set-swatch', 'aria-hidden': 'true' })
    return { id, dot, el: h('button', { type: 'button', class: 'pf-set-pal', test: 'set-palette-' + id, onclick: () => choose(id) }, dot, h('span', null, name)) }
  })
  const own = h('div', { class: 'pf-set-own', test: 'set-own' }, field('Background', board), field('Accent', accent), quiet('Shades are adjusted where needed, so that text stays readable. The look \u201cPanels\u201d takes only a tint of the background.'))
  function draw() {
    const mine = state.get('own') || inForce()
    for (const { id, el, dot } of swatches) {
      const pair = id === 'own' ? mine : pairOf(id) || STANDARD[state.get('look')]
      el.setAttribute('aria-pressed', String(state.get('palette') === id))
      setPaint(dot, '--pf-a', pair.board)
      setPaint(dot, '--pf-b', pair.accent)
    }
    own.hidden = state.get('palette') !== 'own'
    if (board.value !== mine.board) board.value = mine.board
    if (accent.value !== mine.accent) accent.value = mine.accent
  }
  const heading = h('span', { class: 'pf-set-label' }, 'Colours')
  return { el: h('div', { class: 'pf-set-colours' }, heading, h('div', { class: 'pf-set-pals', role: 'group', 'aria-label': 'Colours' }, swatches.map(({ el }) => el)), own), draw }
}

function general({ state }) {
  const theme = h('select', { class: 'pf-input', test: 'set-theme', onchange: () => state.set({ theme: theme.value }) }, THEMES.map(([value, label]) => h('option', { value }, label)))
  const look = h('select', { class: 'pf-input', test: 'set-look', onchange: () => { state.set({ look: look.value }); palette.draw() } }, LOOKS.map(([value, label]) => h('option', { value }, label)))
  const palette = colours(state)
  const single = h('input', { type: 'checkbox', test: 'set-single', onchange: () => state.set({ singleKeys: single.checked }) })
  return {
    kids: [field('Theme', theme), field('Look', look), palette.el, check(single, 'Shortcuts of a single key, such as \u201ce\u201d or \u201c/\u201d. Turn them off if you dictate text or press keys by accident.')],
    draw() {
      theme.value = state.get('theme')
      look.value = state.get('look')
      palette.draw()
      single.checked = state.get('singleKeys') !== false
    },
  }
}

function workspace(ctx, tools) {
  const { store } = ctx
  const name = h('input', { type: 'text', class: 'pf-input', test: 'set-name', placeholder: 'Planfile', autocomplete: 'off', onkeydown: typed, onchange: () => act(ctx, tools, 'Rename workspace', () => renameWorkspace(store, name.value), () => 'The workspace is now called \u201c' + ctx.workspace() + '\u201d') })
  const unit = h('input', { type: 'text', class: 'pf-input', test: 'set-unit', placeholder: UNITS[0], autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', onkeydown: typed, onchange: () => act(ctx, tools, 'Change estimate unit', () => setEstimateUnit(store, unit.value), () => 'Estimates are now counted in \u201c' + estimateUnit(store) + '\u201d') })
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
  const { updates } = ctx.planfile
  const page = (words, what) => button(words, { class: 'pf-btn', test: 'set-page-' + what, onclick: () => updates.show(what) })
  const { kids, draw } = ctx.hooks.updater(tools)
  return {
    kids: [kids, h('h4', { class: 'pf-set-head' }, 'On github.com'), h('div', { class: 'pf-fs-actions' }, page('What is new', 'notes'), page('Project page', 'home'), page('Report a problem', 'report'))],
    draw,
  }
}

const misfits = (env) => (env.problems || 0) + (env.orphans || 0)

function trouble(ctx, tools) {
  const facts = h('dl', { class: 'pf-fs-facts' })
  return {
    kids: [facts, h('div', { class: 'pf-fs-actions' }, button('Open diagnostics', { class: 'pf-btn', test: 'set-diagnostics', icon: 'pulse', onclick: () => tools.leave(() => ctx.showDiagnostics(true, () => ctx.hooks.openSettings('trouble'))) })), quiet('Diagnostics is the plain view of everything in this file, record by record.')],
    draw() {
      const now = fileBar(ctx).env()
      const n = misfits(now)
      fill(
        facts,
        h('dt', null, 'Problems in this file'),
        h('dd', { test: 'set-problems' }, n ? (n === 1 ? '1 entry does' : n + ' entries do') + ' not show on a board. Nothing is lost: diagnostics lists ' + (n === 1 ? 'it.' : 'them.') : 'None'),
        h('dt', null, 'Storage of this browser'),
        h('dd', { test: 'set-storage' }, now.storageOff ? 'This browser refuses Planfile some of its storage' : 'Works'),
      )
    },
  }
}

export const TABS = [
  { id: 'general', group: BROWSER, label: 'General', icon: 'screen', note: 'Kept in this browser only.', page: general },
  { id: 'connections', group: BROWSER, label: 'Connections', icon: 'cloud', note: 'Where this page can save its file, so that your other devices see the same work.', page: connectionsPage },
  { id: 'workspace', group: WORKSPACE, label: 'Workspace', icon: 'board', note: IN_FILE, page: workspace },
  { id: 'members', group: WORKSPACE, label: 'Members', icon: 'user', note: 'The people of this workspace. There are no accounts: a member is a name you agree on, to put on cards.', page: (ctx, tools) => ctx.hooks.membersPage(tools) },
  { id: 'labels', group: WORKSPACE, label: 'Labels', icon: 'tag', note: 'Shared by all boards of this workspace.', page: (ctx, tools) => ctx.hooks.labelsPage(tools) },
  { id: 'archive', group: WORKSPACE, label: 'Archive', icon: 'archive', note: IN_FILE, page: archive },
  { id: 'history', group: WORKSPACE, label: 'History', icon: 'history', note: 'Earlier copies of this workspace, and what was replaced when two copies were joined.', badge: (env) => (env.journal ? String(env.journal) : ''), page: (ctx, tools) => ctx.hooks.historyPage(tools) },
  { id: 'about', group: 'Planfile', label: 'About and updates', icon: 'info', note: 'Planfile is one HTML file that holds the app and your work.', badge: (env) => (env.update && env.update.newer ? env.update.version : ''), page: about },
  { id: 'trouble', group: 'Planfile', label: 'Troubleshooting', icon: 'pulse', note: 'For when something looks wrong.', badge: (env) => (misfits(env) ? String(misfits(env)) : ''), page: trouble },
]
