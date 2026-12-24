// Layers above the board (docs/BOARD.md rules 6 and 11): one popover at a time (menus are popovers), toasts, and
// the stack that decides what Escape closes. No browser dialog is ever used: what would be an alert is a toast, what
// would be a prompt is an inline input, and what would be a confirm is an undoable action with "Undo" in a toast.
import { button, h, icon } from './dom.js'

const TOAST_MS = 4000
const TOAST_WITH_ACTION_MS = 7000
const MAX_TOASTS = 4
const MARGIN = 8
const TOAST_GAP = 8 // what the sheet on top keeps clear above the toasts

/**
 * A toast names things out of the data between quotes, and such a name can hold a mark that turns the direction of
 * writing (U+202E, "right-to-left override", and its kin). Left open, the mark turns the words after the name too,
 * and the toast reads backwards. Here whatever a name opened is closed where its quotes close, and at the end of
 * the text at the latest; a text without such marks comes back untouched.
 */
function closeMarks(text) {
  if (!/[\u202a-\u202e\u2066-\u2068]/.test(text)) return text
  let out = ''
  let open = [] // the closing mark each open one needs, innermost last
  const shut = () => {
    out += open.reverse().join('')
    open = []
  }
  for (const ch of text) {
    const c = ch.charCodeAt(0)
    if (c === 0x201d || c === 0x22) shut() // a closing quote, curly or straight
    else if (c === 0x202c) {
      if (open[open.length - 1] === '\u202c') open.pop() // ends an embedding or override, never an isolate
    } else if (c === 0x2069) {
      const at = open.lastIndexOf('\u2069') // ends the last isolate, and what was opened inside it
      if (at >= 0) open.length = at
    } else if (c >= 0x202a && c <= 0x202e) open.push('\u202c')
    else if (c >= 0x2066 && c <= 0x2068) open.push('\u2069')
    out += ch
  }
  shut()
  return out
}

/**
 * The layer root of one page.
 * → { el, open(anchor, build, opts), close(), toast(text, opts), onEscape(fn), isOpen(anchor) }
 *   el                         the element to put last in the app root; popovers and toasts live in it
 *   open(anchor, build, opts)  show a popover under `anchor`. `build(box, close)` fills `box`. Opening on the anchor
 *                              of the open popover closes it instead. opts: `{ test, align: 'start' | 'end', role,
 *                              focus }`; `focus` is a selector for the control that gets the focus (default: the first)
 *   close(refocus)             close the open popover; with `refocus` the focus goes back to its anchor
 *   toast(text, opts)          say something. opts: `{ kind: 'info' | 'note' | 'error', key, action, onAction }`.
 *                              `info` (a tick) says that something was done; `note` says why nothing was, or
 *                              what to do first (the workspace is read-only, connect the file first). An error
 *                              stays until it is dismissed; a toast with the `key` (default: its text) of one that
 *                              is still up replaces it. Toasts never lie over the sheet on top: while they are up
 *                              where it stands, the sheet ends above them. → { close() }
 *   onEscape(fn)               make `fn` the topmost thing Escape closes; returns a function that takes it off again
 *   isOpen(anchor)             whether a popover is open (on that anchor, when one is given)
 *   place()                    put the open popover back under its anchor after its contents changed size
 *   sheet(build, opts)         show a modal surface above the board: a dialog in the middle, or a drawer at the
 *                              right edge. `build(body, close)` fills it. opts: `{ test, kind: 'dialog' | 'drawer',
 *                              label (its accessible name), size: 'small' | 'wide', focus (selector), onClose }`.
 *                              While it is open the focus stays inside it and everything beneath is inert; Escape or
 *                              a press on the backdrop closes it and the focus goes back to where it was. One sheet
 *                              is seen at a time: a sheet opened from a sheet takes its place, and when it closes the
 *                              older one is back, with the focus where it was. → { el, body, close(), isOpen() }
 *   modalOpen()                whether a sheet is open (keyboard shortcuts of the board stay quiet then)
 */
export function createLayers() {
  const toastsEl = h('div', { class: 'pf-toasts', test: 'toasts', role: 'status', 'aria-live': 'polite' })
  const el = h('div', { class: 'pf-layers' }, toastsEl)
  const escapes = []
  const toasts = new Map() // key → { el, timer }
  let pop = null // { box, anchor, off }
  const sheets = [] // open sheets, the topmost last
  let popShutAt = -1 // the time stamp of the press that closed a popover: that press does nothing else

  function onEscape(fn) {
    const entry = { fn }
    escapes.push(entry)
    return () => {
      const at = escapes.indexOf(entry)
      if (at >= 0) escapes.splice(at, 1)
    }
  }

  // Capture phase: the topmost layer gets Escape before the field or the board underneath it does.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !escapes.length) return
      event.preventDefault()
      event.stopPropagation()
      escapes[escapes.length - 1].fn()
    },
    true,
  )

  /** Only a control can say that it is expanded: a card that a picker hangs from is an article, which cannot. */
  const says = (anchor) => anchor.matches('button, [role="button"], [role="menuitem"], [role="combobox"]')

  function close(refocus) {
    if (!pop) return
    const was = pop
    pop = null
    was.off()
    was.box.remove()
    if (says(was.anchor)) was.anchor.setAttribute('aria-expanded', 'false')
    if (refocus && was.anchor.isConnected) was.anchor.focus()
  }

  function position() {
    if (!pop) return
    const a = pop.anchor.getBoundingClientRect()
    const w = pop.box.offsetWidth
    const hgt = pop.box.offsetHeight
    let left = pop.align === 'end' ? a.right - w : a.left
    left = Math.max(MARGIN, Math.min(left, window.innerWidth - w - MARGIN))
    let top = a.bottom + 4
    if (top + hgt > window.innerHeight - MARGIN) top = Math.max(MARGIN, a.top - hgt - 4)
    pop.box.style.left = left + 'px'
    pop.box.style.top = top + 'px'
  }

  const items = () => (pop ? Array.from(pop.box.querySelectorAll('button:not(:disabled), input:not(:disabled)')) : [])

  function open(anchor, build, opts = {}) {
    const again = pop && pop.anchor === anchor
    close(false)
    if (again) return
    const box = h('div', { class: 'pf-pop', test: opts.test || 'popover', role: opts.role || 'menu' })
    const outside = (event) => {
      if (pop && !pop.box.contains(event.target) && !pop.anchor.contains(event.target)) {
        popShutAt = event.timeStamp
        close(false)
      }
    }
    const leave = (event) => {
      const to = event.relatedTarget
      if (pop && to && !pop.box.contains(to) && !pop.anchor.contains(to)) close(false)
    }
    const resize = () => close(false)
    const offEscape = onEscape(() => close(true))
    box.addEventListener('keydown', (event) => {
      const move = { ArrowDown: 1, ArrowUp: -1, Home: 0, End: 0 }[event.key]
      if (move === undefined) return
      const all = items()
      if (!all.length) return
      event.preventDefault()
      const at = all.indexOf(document.activeElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + move + all.length) % all.length
      all[next].focus()
    })
    box.addEventListener('focusout', leave)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', resize)
    pop = {
      box,
      anchor,
      align: opts.align || 'start',
      off() {
        offEscape()
        document.removeEventListener('pointerdown', outside, true)
        window.removeEventListener('resize', resize)
      },
    }
    if (says(anchor)) anchor.setAttribute('aria-expanded', 'true')
    el.append(box)
    build(box, close)
    // Tab past either end would leave the page with the popover still open and the focus on nothing: it closes the
    // popover and hands the focus back to the control that opened it. (A picker keeps Tab inside itself: its own
    // handler, added by build, has run by now.)
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || event.defaultPrevented || !pop || pop.box !== box) return
      const all = Array.from(box.querySelectorAll(FOCUSABLE)).filter((node) => node.tabIndex >= 0 && node.getClientRects().length > 0)
      if (all.length && document.activeElement !== all[event.shiftKey ? 0 : all.length - 1]) return
      event.preventDefault()
      close(true)
    })
    position()
    const first = (opts.focus && box.querySelector(opts.focus)) || items()[0]
    if (first) first.focus()
  }

  // The control the keyboard was on before it went into the toasts: when the toast it is in goes away (its action
  // was used, it was dismissed), the focus goes to the next toast or back there, not to the page.
  let beforeToasts = null
  toastsEl.addEventListener('focusin', (event) => {
    if (event.relatedTarget && !toastsEl.contains(event.relatedTarget)) beforeToasts = event.relatedTarget
  })

  function dismiss(key) {
    const entry = toasts.get(key)
    if (!entry) return
    toasts.delete(key)
    clearTimeout(entry.timer)
    // (Only for the keyboard: a button that was pressed with the pointer shows no focus, and after such a press
    // the keyboard is on nothing, as before.)
    const held = entry.el.contains(document.activeElement) && document.activeElement.matches(':focus-visible')
    entry.el.remove()
    room()
    if (!held) return
    const back = beforeToasts && beforeToasts.isConnected && !beforeToasts.closest('[inert]') && !beforeToasts.disabled ? beforeToasts : null
    const next = toastsEl.querySelector('button') || back || (el.parentNode && el.parentNode.querySelector(':scope > :not([inert]):not(.pf-layers) button:not(:disabled)'))
    if (next) next.focus()
  }

  function toast(said, opts = {}) {
    const text = closeMarks(String(said))
    const kind = opts.kind === 'error' ? 'error' : opts.kind === 'note' ? 'note' : 'info'
    const key = opts.key || kind + ':' + text
    dismiss(key)
    while (toasts.size >= MAX_TOASTS) dismiss(toasts.keys().next().value)
    // Only this toast: by the time an owner closes it, a newer one may be up under the same key.
    const shut = () => {
      const entry = toasts.get(key)
      if (entry && entry.el === node) dismiss(key)
    }
    const node = h(
      'div',
      { class: 'pf-toast', test: 'toast', 'data-kind': kind, role: kind === 'error' ? 'alert' : null },
      icon(kind === 'error' ? 'warn' : kind === 'note' ? 'info' : 'check'),
      h('span', { class: 'pf-toast-text', test: 'toast-text' }, text),
      opts.action &&
        button(opts.action, {
          class: 'pf-btn pf-quiet',
          test: 'toast-action',
          onclick: () => {
            shut()
            if (opts.onAction) opts.onAction()
          },
        }),
      button('', { class: 'pf-icon-btn', test: 'toast-close', icon: 'x', label: 'Dismiss', onclick: shut }),
    )
    // A toast does not go away under the keyboard: while the focus is in it, its time starts again.
    const expire = () => {
      const entry = toasts.get(key)
      if (entry && entry.el === node && node.contains(document.activeElement)) entry.timer = setTimeout(expire, TOAST_MS)
      else shut()
    }
    const timer = kind === 'error' ? 0 : setTimeout(expire, opts.action ? TOAST_WITH_ACTION_MS : TOAST_MS)
    toasts.set(key, { el: node, timer })
    toastsEl.append(node)
    room()
    return { close: shut }
  }

  // ---- sheets: dialogs and drawers ----

  const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'

  /**
   * Everything beneath the topmost sheet is inert: the screens next to the layer root, and the older sheets. An older
   * sheet is not shown either (it keeps its place and how far it was scrolled): one sheet is seen at a time.
   */
  function shade() {
    const top = sheets[sheets.length - 1]
    for (const node of el.parentNode ? Array.from(el.parentNode.children) : []) if (node !== el) node.inert = !!top
    for (const entry of sheets) {
      entry.wrap.inert = entry !== top
      entry.wrap.style.visibility = entry === top ? '' : 'hidden'
    }
    room()
  }

  /**
   * Toasts never lie over the sheet on top. While a toast is up where that sheet stands (side by side they do not
   * meet: a drawer on a wide screen), the sheet ends above it, so that every control of the sheet can be seen and
   * reached; the shade goes on underneath the toasts. Read from the layout, not from what is painted: a toast that
   * is still rising and a drawer that is still sliding in are measured where they will come to rest.
   */
  function room() {
    const top = sheets[sheets.length - 1]
    for (const entry of sheets) {
      let need = 0
      if (entry === top && toasts.size) {
        const at = toastsEl.getBoundingClientRect()
        const left = entry.wrap.getBoundingClientRect().left + entry.body.offsetLeft
        for (const toast of toasts.values()) {
          const x = at.left + toast.el.offsetLeft
          if (x < left + entry.body.offsetWidth && x + toast.el.offsetWidth > left) need = Math.max(need, Math.ceil(window.innerHeight - at.top - toast.el.offsetTop) + TOAST_GAP)
        }
      }
      entry.wrap.style.borderBottomWidth = need ? need + 'px' : ''
    }
  }
  window.addEventListener('resize', room)

  function sheet(build, opts = {}) {
    const kind = opts.kind === 'drawer' ? 'drawer' : 'dialog'
    const body = h('div', { class: 'pf-sheet', test: opts.test || kind, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label, 'data-kind': kind, 'data-size': opts.size, tabindex: -1 })
    const wrap = h('div', { class: 'pf-scrim', 'data-kind': kind }, body)
    const entry = { wrap, body, open: true, before: document.activeElement, last: null }
    const focusables = () => Array.from(body.querySelectorAll(FOCUSABLE)).filter((node) => node.offsetParent !== null || node === document.activeElement)
    function shut() {
      if (!entry.open) return
      entry.open = false
      if (pop && body.contains(pop.anchor)) close(false)
      offEscape()
      const onTop = sheets[sheets.length - 1] === entry
      // A sheet that was opened from this one gives the focus, when it closes, to what this one would have given it to.
      for (const other of sheets) if (other.before && body.contains(other.before)) other.before = entry.before
      sheets.splice(sheets.indexOf(entry), 1)
      wrap.remove()
      shade()
      if (opts.onClose) opts.onClose()
      if (!onTop) return // it closed underneath another sheet, which keeps the focus it has
      const back = entry.before
      if (back && back.isConnected && typeof back.focus === 'function') back.focus()
      // What opened it is gone (a row that was deleted meanwhile, a toast that left when its button was pressed):
      // the sheet that is back on top takes the focus, on the control of it that had it last. Everything else is
      // inert, so a focus left on <body> would be a keyboard with nowhere to go.
      const below = sheets[sheets.length - 1]
      if (below && !below.body.contains(document.activeElement)) {
        const last = below.last
        const there = last && last.isConnected && below.body.contains(last) && !last.disabled && last.offsetParent !== null
        ;(there ? last : below.body).focus({ preventScroll: true })
      }
    }
    const offEscape = onEscape(shut)
    // A press on the backdrop closes the sheet when it is let go there: closing on the way down would hand the
    // focus back to the opener and lose it again to the rest of the same press. A press that began inside the sheet
    // (selecting text, say) or that closed a popover does not count.
    let pressed = false
    wrap.addEventListener('pointerdown', (event) => {
      pressed = event.target === wrap && event.timeStamp !== popShutAt
    })
    wrap.addEventListener('click', (event) => {
      const close = pressed && event.target === wrap
      pressed = false
      if (close) shut()
    })
    body.addEventListener('focusin', (event) => {
      entry.last = event.target
    })
    body.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return
      const all = focusables()
      if (!all.length) return event.preventDefault()
      const first = all[0]
      const last = all[all.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === body)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    })
    close(false)
    sheets.push(entry)
    el.insertBefore(wrap, toastsEl)
    shade()
    build(body, shut)
    if (entry.open) {
      room() // now that the sheet has its contents, and with them its width
      const first = (opts.focus && body.querySelector(opts.focus)) || body
      first.focus({ preventScroll: true }) // a sheet taller than the window opens at its top
    }
    return { el: body, body, close: shut, isOpen: () => entry.open }
  }

  return { el, open, close, toast, onEscape, isOpen: (anchor) => !!pop && (!anchor || pop.anchor === anchor), place: position, sheet, modalOpen: () => sheets.length > 0 }
}

/**
 * One row of a menu. `opts`: `{ test, icon, checked }`; with `checked` (true or false) the row is a radio item that
 * shows a tick when it is the chosen one.
 */
export function menuItem(label, onPick, opts = {}) {
  const radio = typeof opts.checked === 'boolean'
  return h(
    'button',
    { type: 'button', class: 'pf-menu-item', test: opts.test, role: radio ? 'menuitemradio' : 'menuitem', 'aria-checked': radio ? String(opts.checked) : null, onclick: onPick },
    opts.icon && icon(opts.icon),
    h('span', { class: 'pf-menu-label' }, label),
    radio && opts.checked && icon('check'),
  )
}

/** A heading inside a menu, above a group of rows. */
export function menuLabel(text) {
  return h('div', { class: 'pf-menu-head' }, text)
}
