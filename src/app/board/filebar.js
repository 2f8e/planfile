// The file bar (docs/BOARD.md, "the file is the product's special trait"): a chip in the top bar that always says
// whether the work is in the file, and banners under the top bar when something about the file needs a decision.
// It shows what the engine says (planfile.file.status, planfile.file.draft, the events) and calls the file methods
// from inside the click, as pickers and permission requests demand. It never touches the file itself.
import { button, fill, h, icon } from './dom.js'

/** What went wrong with a chosen file, in words for the person who chose it. */
const PICK_ERRORS = {
  E_DIFFERENT_DOC: 'That file holds a different workspace. Pick the file this page was opened from.',
  E_NOT_PLANFILE: 'That file is not a Planfile file. Pick the file this page was opened from.',
  E_NEWER_SCHEMA: 'That file was saved by a newer Planfile than this page runs.',
  E_MIGRATION: 'That file was saved by a Planfile too old for this page to read.',
}

function when(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const sameDay = date.toDateString() === new Date().toDateString()
  return sameDay ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** The chip: [icon, label, tooltip] for a status. */
function chipOf(st) {
  const name = st.fileName || 'the file'
  switch (st.state) {
    case 'linked':
      if (st.saving) return ['sync', 'Saving…', 'Saving into ' + name]
      if (st.dirty) return ['dot', 'Unsaved changes', 'Changes are about to be saved into ' + name]
      return ['saved', 'Saved', 'Everything is saved in ' + name + (st.lastSavedAt ? ' (last saved ' + when(st.lastSavedAt) + ')' : '')]
    case 'needs-permission':
      return ['lock', 'Saving paused', 'The browser needs your permission to save into ' + name]
    case 'error':
      return ['warn', 'Could not save', 'The last save into ' + name + ' failed']
    case 'conflict':
      return ['warn', 'Not saving', name + ' cannot be used right now']
    case 'readonly-newer':
      return ['lock', 'Read-only', 'This file was saved by a newer Planfile']
    case 'unsupported':
      return ['warn', 'Not saved to file', 'This browser cannot save into the file']
    default:
      return ['file', 'Not saved to file', 'This page is not connected to its file yet']
  }
}

/**
 * The file bar of one page. `ctx` is the board context of src/app/board/render.js.
 * → { chip, banners, paint() }: `chip` goes into the top bar, `banners` under it; `paint()` redraws both from the
 * engine (it is called on every status, change and file event; a banner that has not changed keeps its elements).
 */
export function mountFilebar(ctx) {
  const { planfile } = ctx
  const file = planfile.file
  const drawn = new Map() // banner name → { el, sig }
  let reload = null // why a reload is asked for: 'app-updated', 'newer-schema' or 'app-changed'

  const chipIcon = h('span', { class: 'pf-file-icon' })
  const chipText = h('span', { class: 'pf-file-text', test: 'file-status' })
  const chipName = h('span', { class: 'pf-file-name', test: 'file-name' })
  const chip = h('div', { class: 'pf-file', test: 'file-chip' }, chipIcon, chipText, chipName)
  const banners = h('div', { class: 'pf-banners', test: 'banners' })

  const pickError = (err) => (err && PICK_ERRORS[err.code]) || undefined
  const ACTIONS = {
    connect: ['file-connect', 'Connect file', () => ctx.act('Connect file', () => file.pickAndLink(), pickError)],
    allow: ['file-allow', 'Allow saving', () => ctx.act('Allow saving', () => file.reconnect(), pickError)],
    retry: ['file-retry', 'Try again', () => ctx.act('Save', () => file.saveNow())],
    download: ['file-download', 'Download a copy', () => ctx.act('Download a copy', () => void file.downloadCopy())],
    restore: ['draft-restore', 'Restore', () => ctx.act('Restore unsaved changes', () => file.restoreDraft())],
    discard: ['draft-discard', 'Discard', () => ctx.act('Discard unsaved changes', () => file.discardDraft())],
    reload: ['reload-now', 'Reload', () => window.location.reload()],
  }

  /** The banners the engine's state calls for, most pressing first: [name, kind, icon, title, text, actions]. */
  function wanted(st) {
    const out = []
    const name = st.fileName || 'the file'
    const frozen = planfile.store.readonly === true
    // One reload banner at most: a file that became newer outranks an app that was merely replaced.
    const newer = (st.state === 'readonly-newer' && !frozen) || reload === 'newer-schema'
    if (newer) out.push(['reload', 'warn', 'warn', 'A newer Planfile changed this file.', 'Saving has stopped. Reload to carry on; your latest changes are kept in this browser.', ['reload']])
    else if (reload) out.push(['reload', 'info', 'sync', 'The app in this file was updated.', 'Reload to use the new version.', ['reload']])
    if (st.state === 'readonly-newer') {
      if (frozen) out.push(['readonly', 'warn', 'lock', 'Read-only.', 'This file was saved by a newer Planfile. You can look around, but changes need the newer app.', []])
    } else if (st.state === 'unlinked') {
      out.push(['connect', 'info', 'file', 'Connect this page to its file.', 'Then every change is saved into it. Until then, changes stay in this browser.', ['connect']])
    } else if (st.state === 'needs-permission') {
      out.push(['permission', 'warn', 'lock', 'Saving is paused.', 'The browser needs your OK to save into ' + name + '.', ['allow']])
    } else if (st.state === 'error') {
      out.push(['error', 'warn', 'warn', 'Could not save into ' + name + '.', 'Your changes are kept in this browser, and Planfile keeps trying.' + (st.error && st.error.message ? ' (' + st.error.message + ')' : ''), ['retry']])
    } else if (st.state === 'conflict') {
      const other = st.error && st.error.code === 'E_DIFFERENT_DOC'
      out.push(['conflict', 'warn', 'warn', other ? name + ' now holds a different workspace.' : name + ' cannot be read right now.', 'Nothing is saved into it. Your changes are kept in this browser.', ['download']])
    } else if (st.state === 'unsupported') {
      out.push(['unsupported', 'warn', 'warn', 'This browser cannot save into the file.', 'Download a copy to keep your changes, or open the file in Chrome or Edge.', ['download']])
    }
    const draft = file.draft
    if (draft && !frozen) {
      const at = when(draft.at)
      out.push(['draft', 'info', 'history', 'Unsaved changes from an earlier session', (at ? 'were found (' + at + ').' : 'were found.') + (draft.baseMatches ? '' : ' They were made on another version of this file.'), ['restore', 'discard']])
    }
    return out
  }

  function bannerEl([name, kind, glyph, title, text, actions]) {
    return h(
      'div',
      { class: 'pf-banner', test: 'banner-' + name, 'data-kind': kind, role: kind === 'warn' ? 'alert' : 'status' },
      h('div', { class: 'pf-banner-main' }, icon(glyph), h('p', { class: 'pf-banner-text' }, h('strong', null, title), ' ', text)),
      actions.length > 0 && h('div', { class: 'pf-banner-actions' }, actions.map((key, i) => button(ACTIONS[key][1], { class: 'pf-btn ' + (i === 0 ? 'pf-primary' : 'pf-quiet'), test: ACTIONS[key][0], onclick: ACTIONS[key][2] }))),
    )
  }

  function paint() {
    const st = file.status
    const [glyph, label, tip] = chipOf(st)
    const save = st.state !== 'linked' ? '' : st.saving ? 'saving' : st.dirty ? 'dirty' : 'saved'
    if (chip.getAttribute('data-icon') !== glyph) {
      chip.setAttribute('data-icon', glyph)
      fill(chipIcon, icon(glyph))
    }
    chip.setAttribute('data-state', st.state)
    chip.setAttribute('data-save', save)
    chip.setAttribute('title', tip)
    chip.setAttribute('aria-label', label + '. ' + tip)
    if (chipText.textContent !== label) chipText.textContent = label
    const shownName = st.state === 'linked' || st.state === 'error' || st.state === 'needs-permission' ? st.fileName || '' : ''
    if (chipName.textContent !== shownName) chipName.textContent = shownName

    const list = wanted(st)
    const names = new Set(list.map((b) => b[0]))
    for (const [name, entry] of drawn) {
      if (names.has(name)) continue
      entry.el.remove()
      drawn.delete(name)
    }
    list.forEach((spec, at) => {
      const sig = JSON.stringify(spec)
      let entry = drawn.get(spec[0])
      if (!entry || entry.sig !== sig) {
        const el = bannerEl(spec)
        if (entry) entry.el.replaceWith(el)
        entry = { el, sig }
        drawn.set(spec[0], entry)
      }
      if (banners.children[at] !== entry.el) banners.insertBefore(entry.el, banners.children[at] || null)
    })
  }

  planfile.on('status', paint)
  planfile.on('draft-found', paint)
  planfile.on('reload-required', (e) => {
    reload = (e && e.reason) || 'newer-schema'
    paint()
  })
  planfile.on('app-changed', () => {
    if (!reload) reload = 'app-changed'
    paint()
  })
  // A failed write is told by the state it leaves behind (a banner). What no banner tells goes into a toast.
  planfile.on('error', (e) => {
    const state = file.status.state
    if (state === 'error' || state === 'conflict' || state === 'needs-permission' || state === 'readonly-newer') return paint()
    return ctx.layers.toast('The file could not be checked: ' + ((e && e.message) || 'unknown error'), { kind: 'error', key: 'file-error' })
  })
  planfile.on('storage-unavailable', () => ctx.layers.toast('This browser is not letting Planfile keep unsaved changes between visits. Connect the file to be safe.', { kind: 'error', key: 'storage' }))

  return { chip, banners, paint }
}
