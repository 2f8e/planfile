// The Settings window (docs/DECISIONS.md 47 and 50): a sheet with tabs at its side, one page each. What stands on the
// pages is in settingstabs.js: a new page is one more entry of TABS there, and nothing here has to change.
//
// Hooks: openSettings(tab) (with no tab named, the one that was open last), openAbout().
import { fill, h, icon } from './dom.js'
import { keepFocus, sheetFrame } from './filesheets.js'
import { TABS } from './settingstabs.js'

const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

export function mountSettings(ctx) {
  const { planfile, layers, state } = ctx
  let sheet = null
  let last = TABS[0].id

  function open(at) {
    if (sheet && sheet.isOpen()) return
    let shown = null

    const redraw = () => {
      if (sheet && sheet.isOpen()) keepFocus(shown.panel, shown.draw)
    }
    /** What a page gets beside the board: `redraw()`, and `leave(fn)` to go on in another window. */
    const tools = {
      redraw,
      leave(fn) {
        sheet.close()
        fn()
      },
    }
    const pages = TABS.map((tab) => {
      const { kids, draw } = tab.page(ctx, tools)
      const el = h('button', { type: 'button', class: 'pf-set-tab', test: 'set-tab-' + tab.id, role: 'tab', onclick: () => select(tab.id) }, icon(tab.icon), h('span', null, tab.label))
      const panel = h('section', { class: 'pf-set-panel', test: 'set-' + tab.id, role: 'tabpanel', tabindex: '-1' }, h('h3', { class: 'pf-fs-sub' }, tab.label), h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, tab.note), kids)
      el.id = 'pf-set-tab-' + tab.id
      panel.id = 'pf-set-panel-' + tab.id
      el.setAttribute('aria-controls', panel.id)
      panel.setAttribute('aria-labelledby', el.id)
      return { id: tab.id, group: tab.group, el, panel, draw }
    })

    function select(id) {
      shown = pages.find((page) => page.id === id) || pages[0]
      last = shown.id
      for (const page of pages) {
        const on = page === shown
        page.el.setAttribute('aria-selected', String(on))
        page.el.tabIndex = on ? 0 : -1
        page.panel.hidden = !on
      }
      shown.draw()
      shown.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }

    /** The arrow keys go through the tabs, whichever way they are laid out (a row on a phone). */
    function onkeydown(event) {
      const from = pages.indexOf(shown)
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? pages.length - 1 : STEPS[event.key] ? (from + STEPS[event.key] + pages.length) % pages.length : -1
      if (to < 0 || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      select(pages[to].id)
      shown.el.focus()
    }

    const offs = [planfile.on('change', redraw), planfile.on('status', redraw), planfile.on('update', redraw), state.subscribe(redraw)]
    sheet = layers.sheet(
      (body, close) => {
        const rail = h('div', { class: 'pf-set-tabs', test: 'set-tabs', role: 'tablist', 'aria-label': 'Settings', 'aria-orientation': 'vertical', onkeydown })
        pages.forEach((page, k) => {
          if (k === 0 || pages[k - 1].group !== page.group) rail.append(h('div', { class: 'pf-set-group', 'aria-hidden': 'true' }, page.group))
          rail.append(page.el)
        })
        fill(sheetFrame(body, close, 'Settings'), h('div', { class: 'pf-set' }, rail, h('div', { class: 'pf-set-panels' }, pages.map((page) => page.panel))))
      },
      { test: 'settings', label: 'Settings', size: 'wide', onClose: () => offs.forEach((off) => off()) },
    )
    select(at || last)
    shown.el.focus({ preventScroll: true })
  }

  ctx.hooks.openSettings = (tab) => open(typeof tab === 'string' ? tab : '')
  ctx.hooks.openAbout = () => open('about')
}
