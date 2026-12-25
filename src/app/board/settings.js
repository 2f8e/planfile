// Settings (docs/DECISIONS.md 47): one sheet for what is set in different places of the interface, and what this
// Planfile is. Three parts, by where a setting lives:
//   this browser     the look, the look for new versions, sign-ins kept for cloud storage
//   this workspace   its name, the unit of estimates, the clean-up of the archive: in the file, for everybody
//   about            the version, whether there is a newer one, the pages of the project
//
// Hooks: openSettings(), openAbout() (the same sheet, at its last part). Nothing here is the only way to a setting.
import { CLEANUP_DAYS, ageText, archiveDays, expiredCards, setArchiveDays } from './actions-archive.js'
import { renameWorkspace } from './actions-board.js'
import { UNITS, UNIT_MAX, estimateUnit, setEstimateUnit } from './actions-looks.js'
import { button, fill, h } from './dom.js'
import { keepFocus, sheetFrame } from './filesheets.js'
import { ago, errorWords } from './filewords.js'
import { fieldDef } from '../../core/registry.js'

const THEMES = [['system', 'Match the device'], ['light', 'Light'], ['dark', 'Dark']]

export function mountSettings(ctx) {
  const { planfile, store, layers, state } = ctx
  const { file, updates } = planfile
  let sheet = null

  const text = (words, test) => h('p', { class: 'pf-fs-text', test }, words)
  const quiet = (words, test) => h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note', test }, words)
  const field = (label, control) => h('label', { class: 'pf-set-row' }, h('span', { class: 'pf-set-label' }, label), control)
  const part = (title, note, test) => {
    const box = h('div', null)
    return { box, el: h('section', { class: 'pf-set-part', test, tabindex: '-1' }, h('h3', { class: 'pf-fs-sub' }, title), note && quiet(note), box) }
  }
  /** Give a control the value in force, unless somebody is typing into it. */
  const show = (input, value) => {
    if (input !== document.activeElement && input.value !== String(value)) input.value = String(value)
  }

  function open(at) {
    if (sheet && sheet.isOpen()) return
    const browser = part('This browser', 'Kept on this device only.', 'set-browser')
    const workspace = part('This workspace', 'Kept in the file, so it is the same for everybody who uses it.', 'set-workspace')
    const about = part('About Planfile', '', 'set-about')

    // ---- this browser ----

    const theme = h('select', { class: 'pf-input', test: 'set-theme', onchange: () => state.set({ theme: theme.value }) }, THEMES.map(([value, label]) => h('option', { value }, label)))
    const auto = h('input', { type: 'checkbox', test: 'set-auto', onchange: () => updates.setAuto(auto.checked) })
    const logins = h('div', { test: 'set-logins' })
    let forgetting = '' // the service whose "Forget" was pressed once
    fill(browser.box, field('Theme', theme), h('label', { class: 'pf-check pf-set-check' }, auto, h('span', null, 'Look for a new version twice a day. This asks github.com and sends nothing about your work.')), logins)

    function drawLogins() {
      const used = file.server.at && file.server.at.cloud
      const kept = file.cloud.services.filter((s) => file.cloud.info(s.id).known)
      fill(
        logins,
        h('div', { class: 'pf-set-label' }, 'Cloud storage'),
        kept.length === 0 && quiet('No sign-in is kept in this browser.', 'set-no-logins'),
        kept.length > 0 && h('ul', { class: 'pf-fs-list' }, kept.map((s) => h(
          'li',
          { class: 'pf-fs-item', id: s.id },
          h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, s.name), h('div', { class: 'pf-fs-item-sub' }, used === s.id ? 'This page saves there now. Stop that in the file menu first.' : file.cloud.info(s.id).signedIn ? 'Signed in' : 'Its keys are kept, without a sign-in')),
          used !== s.id && button(forgetting === s.id ? 'Forget for good' : 'Forget', { class: 'pf-btn' + (forgetting === s.id ? ' pf-danger' : ''), test: 'set-forget', label: (forgetting === s.id ? 'Forget for good: ' : 'Forget ') + s.name, onclick: () => {
            if (forgetting === s.id) file.cloud.forget(s.id)
            forgetting = forgetting === s.id ? '' : s.id
            draw()
          } }),
        ))),
      )
    }

    // ---- this workspace ----

    const act = (label, fn, done) => {
      if (ctx.frozen()) return
      ctx.act(label, () => {
        if (fn()) ctx.sayUndo(done(), 'settings')
      })
      draw()
    }
    /** Enter keeps what was typed, as leaving the field does. */
    const typed = (event) => {
      if (event.key === 'Enter' && !event.isComposing) event.target.dispatchEvent(new Event('change'))
    }
    const name = h('input', { type: 'text', class: 'pf-input', test: 'set-name', maxlength: fieldDef('workspace', 'name').max, placeholder: 'Planfile', autocomplete: 'off', onkeydown: typed, onchange: () => act('Rename workspace', () => renameWorkspace(store, name.value), () => 'The workspace is now called \u201c' + ctx.workspace() + '\u201d') })
    const unit = h('input', { type: 'text', class: 'pf-input', test: 'set-unit', maxlength: UNIT_MAX, placeholder: UNITS[0], autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', onkeydown: typed, onchange: () => act('Change estimate unit', () => setEstimateUnit(store, unit.value), () => 'Estimates are now counted in \u201c' + estimateUnit(store) + '\u201d') })
    const clean = h('select', { class: 'pf-input', test: 'set-clean', onchange: () => draw() })
    const cleanNote = quiet('', 'set-clean-note')
    const apply = button('Use this age', { class: 'pf-btn pf-primary', test: 'set-clean-apply', onclick: () => {
      const days = Number(clean.value)
      act('Change archive clean-up', () => setArchiveDays(store, days), () => (days ? 'Archived cards are now deleted after ' + ageText(days) : 'Archived cards are now kept'))
      clean.focus()
    } })
    fill(workspace.box, field('Name', name), field('Count estimates in', unit), field('Delete archived cards', clean), cleanNote, h('div', { class: 'pf-fs-actions' }, apply))
    let held = null // the age the list of ages was made for

    function drawWorkspace() {
      const frozen = ctx.frozen()
      const ws = store.get('ws')
      for (const el of [name, unit, clean]) el.disabled = frozen
      show(name, (ws && store.value(ws, 'name')) || '')
      show(unit, estimateUnit(store))
      const now = archiveDays(store)
      if (held !== now) { // changed here, by Undo or on another device: a choice that was not used yet is dropped
        held = now
        fill(clean, [...new Set([...CLEANUP_DAYS, now])].sort((a, b) => a - b).map((days) => h('option', { value: days }, days ? 'After ' + ageText(days) : 'Never')))
        clean.value = String(now)
      }
      const days = Number(clean.value)
      const over = expiredCards(store, days, ctx.now())
      const doomed = over ? ' ' + (over === 1 ? '1 card is' : over + ' cards are') + ' over that age now.' : ''
      cleanNote.textContent = days ? 'Cards are deleted for good ' + ageText(days) + ' after they were archived, on every board. That cannot be undone.' + doomed : 'Archived cards are kept until you delete them.'
      apply.hidden = frozen || days === now
    }

    // ---- about ----

    let busy = false
    let failed = ''
    async function check() {
      if (busy) return
      busy = true
      failed = ''
      draw()
      try {
        await updates.check()
      } catch (err) {
        failed = errorWords(err, 'release') || 'Could not look for a new version.'
      }
      busy = false
      draw()
    }
    function drawAbout() {
      const { info } = updates
      const looked = info.at ? ' (looked ' + ago(new Date(info.at).toISOString(), ctx.now()) + ')' : ''
      fill(
        about.box,
        h('dl', { class: 'pf-fs-facts' }, h('dt', null, 'Version'), h('dd', { test: 'set-version' }, planfile.version), h('dt', null, 'Build'), h('dd', { test: 'set-build' }, String(planfile.build).split('+').pop())),
        text(busy ? 'Looking\u2026' : info.newer ? 'Planfile ' + info.version + ' is available.' : info.at === 0 ? 'Planfile has not looked for a new version yet.' : info.version === null ? 'No version has been released yet.' : 'This is the newest version' + looked + '.', 'set-latest'),
        failed && h('p', { class: 'pf-fs-alert', test: 'set-error', role: 'alert' }, failed),
        h(
          'div',
          { class: 'pf-fs-actions' },
          info.newer && button('Update to ' + info.version + '\u2026', { class: 'pf-btn pf-primary', test: 'set-update', icon: 'bolt', onclick: () => {
            sheet.close()
            ctx.hooks.openUpdate()
          } }),
          button('Check now', { class: 'pf-btn', test: 'set-check', icon: 'sync', onclick: check }),
          button('What is new', { class: 'pf-btn', test: 'set-notes', onclick: () => updates.show('notes') }),
          button('Project page', { class: 'pf-btn', test: 'set-home', onclick: () => updates.show('home') }),
          button('Report a problem', { class: 'pf-btn', test: 'set-report', onclick: () => updates.show('report') }),
        ),
        quiet('Planfile is one HTML file that holds the app and your work. These buttons open pages on github.com.'),
      )
    }

    function draw() {
      if (!sheet || !sheet.isOpen()) return
      show(theme, state.get('theme'))
      auto.checked = updates.info.auto
      drawWorkspace()
      keepFocus(browser.el, drawLogins)
      keepFocus(about.el, drawAbout)
    }

    const offs = [planfile.on('change', draw), planfile.on('status', draw), planfile.on('update', draw)]
    sheet = layers.sheet((body, close) => fill(sheetFrame(body, close, 'Settings'), browser.el, workspace.el, about.el), {
      test: 'settings',
      label: 'Settings',
      onClose: () => offs.forEach((off) => off()),
    })
    draw()
    if (at === 'about') {
      about.el.scrollIntoView({ block: 'nearest' })
      about.el.focus()
    }
  }

  ctx.hooks.openSettings = () => open('')
  ctx.hooks.openAbout = () => open('about')
}
