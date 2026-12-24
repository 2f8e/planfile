// Drag and drop with the pointer (docs/BOARD.md, look and feel): cards within and between lists, lists by their
// header (a collapsed list by its strip). The element picked up stays in the page as the gap that shows where it
// will land, and a tilted copy follows the pointer. One drop is one transaction (moveCard or moveList); a drop that
// leaves the gap where the card or list was picked up makes none. Escape puts everything back, and so does a second
// pointer, a pointer the browser takes away, or a window that loses the focus. While a drag is in flight the canvas
// is not repainted; a change that takes the dragged record away ends the drag quietly.
//
// The keyboard focus: a press on a card focuses its tile, a press on a list name that name. What is picked up does
// not keep the focus while it travels (see park); when the drag ends, dropped or not, the focus goes to the card or
// to the name of the list that was dragged. No ring shows: the last thing the user touched was the pointer.
//
// Where the gap goes: into the list nearest to the pointer sideways, in front of the first card whose middle lies
// below the pointer. Moving the gap never moves that middle back across the pointer (the cards between the old and
// the new place shift by the height of the gap, away from the pointer), so the gap does not flutter when cards of
// different heights pass. A collapsed list takes the card at its end.
import { moveCard, moveList } from './actions.js'
import { place } from './dom.js'

const START_PX = 4 // a mouse has to travel this far before a press becomes a drag
const TOUCH_HOLD_MS = 350 // a finger has to rest this long; moving earlier is a scroll
const TOUCH_SLOP_PX = 10
const EDGE_X = 72 // auto-scroll zones: sideways at the edges of the canvas …
const EDGE_Y = 56 // … and up or down at the edges of a list
const SPEED_MIN = 120 // pixels per second where a zone begins …
const SPEED_X = 1300 // … and at the edge itself; beyond the edge it keeps growing
const SPEED_Y = 1000
const OVERDRIVE = 2 // … until the pointer is this many zone widths in
const FRAME_MS = 64 // a frame that took longer scrolls as if it had taken this long

const NO_DRAG_FROM = 'input, textarea, select, [contenteditable], .pf-composer'

/** The auto-scroll speed, in pixels per second, `depth` pixels into a zone that is `edge` pixels wide. */
function pace(depth, edge, top) {
  if (depth <= 0) return 0
  const t = Math.min(depth / edge, OVERDRIVE)
  return SPEED_MIN + (top - SPEED_MIN) * t * t
}

/**
 * Drag and drop on the canvas of `lists` (src/app/board/lists.js). `ctx` is the board context.
 * → { active(), cancel(), check() }
 *   active()  whether a drag is in flight (the canvas is not repainted then)
 *   cancel()  end the drag and put the card or list back
 *   check()   end the drag when its card or list is gone, archived or no longer on the open board
 */
export function mountDrag(ctx, lists) {
  const { store } = ctx
  const canvas = lists.el
  let press = null // a pointer that is down and may become a drag
  let drag = null // the drag in flight

  const live = (id) => {
    const rec = store.get(id)
    return rec && store.value(rec, 'archived') !== true ? rec : null
  }

  /** Whether the focus is on nothing: on the page, or on the bare canvas (where a drag leaves it meanwhile). */
  const adrift = () => !document.activeElement || [document.body, document.documentElement, canvas].includes(document.activeElement)

  /**
   * Take the focus off what is picked up, for as long as it travels. The gap is moved inside its list with
   * moveBefore (dom.js), which keeps the focus, and the browser keeps a focused element in view when it is moved
   * inside a scroller: a list that scrolled up under the pointer leapt by the height of a card every time the gap
   * went up one place, half as fast again as the pace of that place. The focus waits on the canvas, which scrolls
   * nothing and shows no ring.
   */
  function park(el) {
    if (el.contains(document.activeElement)) canvas.focus({ preventScroll: true })
  }

  /**
   * The drag is over: the focus goes to the card that was dragged, or to the name of the list. A card that is out
   * of sight on a collapsed list hands it to the name on the strip. A focus that is somewhere real (a field that a
   * finger never left) stays there, and nothing is scrolled: the pointer is where the user looks.
   */
  function land(was) {
    if (!adrift() || !was.el.isConnected) return
    const name = (listEl) => listEl && listEl.querySelector(':scope > .pf-list-head .pf-list-name')
    const to = was.kind === 'card' ? was.el : name(was.el)
    if (to) to.focus({ preventScroll: true })
    if (was.kind === 'card' && document.activeElement !== was.el) {
      const strip = name(was.el.closest('.pf-list'))
      if (strip) strip.focus({ preventScroll: true })
    }
  }

  /** Whether the dragged record can still be dropped on this board. */
  function alive(kind, id) {
    const board = ctx.board()
    const rec = live(id)
    if (!rec || !board || !live(board.id)) return false
    const list = kind === 'card' ? live(store.value(rec, 'list')) : rec
    return !!list && store.value(list, 'board') === board.id
  }

  // ---- where the pointer is, and what lies under it ----

  /** The columns of the canvas, left to right. */
  const columns = () => Array.from(canvas.children).filter((el) => el.classList.contains('pf-list'))

  function nearestList(x) {
    let best = null
    let bestGap = Infinity
    for (const el of drag.cols) {
      const r = el.getBoundingClientRect()
      const gap = x < r.left ? r.left - x : x > r.right ? x - r.right : 0
      if (gap < bestGap) {
        best = el
        bestGap = gap
      }
    }
    return best
  }

  /**
   * The tiles of a list without the one that is dragged, top to bottom. The canvas is not repainted during a drag,
   * so the array holds until the drag ends; a list of thousands is walked once.
   */
  function tilesOf(listEl) {
    let found = drag.tiles.get(listEl)
    if (!found) {
      const box = listEl.querySelector(':scope > .pf-cards')
      const tiles = []
      for (const tile of box.children) if (tile !== drag.el) tiles.push(tile)
      drag.tiles.set(listEl, (found = { box, tiles }))
    }
    return found
  }

  /** Show which collapsed list would take the card (null: none). */
  function mark(listEl) {
    if (drag.over === listEl) return
    if (drag.over) drag.over.removeAttribute('data-drop')
    drag.over = listEl
    if (listEl) listEl.setAttribute('data-drop', '')
  }

  /** Put the gap where a drop at the pointer would land. */
  function settle() {
    const { el, x, y } = drag
    if (drag.kind === 'card') {
      const listEl = nearestList(x)
      if (!listEl) return
      const { box, tiles } = tilesOf(listEl)
      const shut = listEl.hasAttribute('data-collapsed')
      let ref = null
      if (!shut) {
        // The middles of the tiles grow from top to bottom wherever the gap is: halve the way to the first one
        // below the pointer.
        let lo = 0
        let hi = tiles.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          const r = tiles[mid].getBoundingClientRect()
          if (y < r.top + r.height / 2) hi = mid
          else lo = mid + 1
        }
        ref = lo < tiles.length ? tiles[lo] : null
      }
      mark(shut ? listEl : null)
      drag.box = shut ? null : box
      if (el.parentNode !== box || el.nextElementSibling !== ref) place(box, el, ref)
      return
    }
    let ref = canvas.querySelector(':scope > .pf-newlist')
    for (const other of drag.cols) {
      const r = other.getBoundingClientRect()
      if (x < r.left + r.width / 2) {
        ref = other
        break
      }
    }
    if (el.nextElementSibling !== ref) place(canvas, el, ref)
  }

  /** Scroll `el` by `by` pixels along `prop`; what is less than a pixel waits for the next frame. → whether it moved */
  function glide(el, prop, rest, by) {
    const want = by ? by + drag[rest] : 0
    const step = Math.trunc(want)
    drag[rest] = want - step
    if (!step) return false
    const before = el[prop]
    el[prop] = before + step
    if (el[prop] !== before) return true
    drag[rest] = 0 // the end is reached: it stops there
    return false
  }

  /**
   * Near an edge the canvas scrolls sideways and the list that holds the gap scrolls up or down: slowly where the
   * zone begins, faster the closer the pointer is to the edge, and not at all once the end is reached.
   */
  function autoScroll(time) {
    if (!drag) return
    drag.frame = requestAnimationFrame(autoScroll)
    const dt = Math.min(time - drag.time, FRAME_MS) / 1000
    drag.time = time
    if (!(dt > 0)) return
    const c = canvas.getBoundingClientRect()
    const edgeX = Math.min(EDGE_X, c.width / 4)
    let moved = glide(canvas, 'scrollLeft', 'restX', (pace(drag.x - (c.right - edgeX), edgeX, SPEED_X) - pace(c.left + edgeX - drag.x, edgeX, SPEED_X)) * dt)
    if (drag.kind === 'card' && drag.box) {
      const b = drag.box.getBoundingClientRect()
      const edgeY = Math.min(EDGE_Y, b.height / 3)
      if (edgeY > 0) moved = glide(drag.box, 'scrollTop', 'restY', (pace(drag.y - (b.bottom - edgeY), edgeY, SPEED_Y) - pace(b.top + edgeY - drag.y, edgeY, SPEED_Y)) * dt) || moved
    }
    if (moved) settle()
  }

  const follow = () => {
    drag.ghost.style.transform = 'translate3d(' + Math.round(drag.x - drag.grabX) + 'px,' + Math.round(drag.y - drag.grabY) + 'px,0) rotate(' + (drag.kind === 'card' ? 3 : 1.5) + 'deg)'
  }

  // ---- the copy that follows the pointer ----

  /** A copy of a list that holds only the cards that can be seen: a list of thousands is picked up as fast as any. */
  function listPicture(el) {
    const copy = el.cloneNode(false)
    for (const part of el.children) {
      if (!part.classList.contains('pf-cards')) {
        const twin = part.cloneNode(true)
        const typed = part.querySelectorAll('textarea, input')
        const blank = twin.querySelectorAll('textarea, input')
        for (let i = 0; i < typed.length; i++) blank[i].value = typed[i].value // what is typed is not part of a clone
        copy.append(twin)
        continue
      }
      const box = part.cloneNode(false)
      const view = part.getBoundingClientRect()
      const tiles = part.children
      let lo = 0
      let hi = tiles.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (tiles[mid].getBoundingClientRect().bottom > view.top) hi = mid
        else lo = mid + 1
      }
      for (let i = lo; i < tiles.length; i++) {
        const r = tiles[i].getBoundingClientRect()
        if (r.top >= view.bottom) break
        const tile = tiles[i].cloneNode(true)
        // The first card keeps the place it has in the scrolled list, cut off at the top as it is there.
        if (i === lo) tile.style.marginTop = Math.round(r.top - view.top - (parseFloat(getComputedStyle(part).paddingTop) || 0)) + 'px'
        box.append(tile)
      }
      box.style.overflow = 'hidden'
      copy.append(box)
    }
    return copy
  }

  function picture(kind, el, rect) {
    const ghost = kind === 'card' ? el.cloneNode(true) : listPicture(el)
    // The copy is only a picture: nothing in it may be found by a test, by the keyboard or by a screen reader.
    for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
      for (const name of ['data-test', 'data-id', 'id', 'tabindex']) node.removeAttribute(name)
    }
    ghost.setAttribute('data-test', 'drag-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.setAttribute('inert', '')
    ghost.classList.add('pf-ghost')
    // It keeps the size of what was picked up, whatever the list it travels over.
    ghost.style.width = rect.width + 'px'
    ghost.style.height = rect.height + 'px'
    return ghost
  }

  // ---- start, move, end ----

  function start() {
    const { kind, el, id, pointerId } = press
    clearTimeout(press.timer)
    if (!alive(kind, id) || !el.isConnected) return release()
    ctx.layers.close(false)
    park(el)
    const rect = el.getBoundingClientRect()
    const ghost = picture(kind, el, rect)
    drag = { kind, el, id, pointerId, ghost, x: press.x, y: press.y, grabX: press.startX - rect.left, grabY: press.startY - rect.top, home: el.parentNode, homeNext: el.nextElementSibling, cols: columns().filter((col) => col !== el), tiles: new Map(), box: null, over: null, frame: 0, time: performance.now(), restX: 0, restY: 0, offEscape: null }
    press = null
    follow()
    ctx.layers.el.append(ghost)
    el.setAttribute('data-dragging', '')
    canvas.setAttribute('data-drag', kind)
    drag.offEscape = ctx.layers.onEscape(abort)
    const selection = window.getSelection && window.getSelection()
    if (selection && selection.removeAllRanges) selection.removeAllRanges()
    try {
      canvas.setPointerCapture(pointerId)
    } catch (err) {
      // the pointer is already gone: the next event ends the drag
    }
    settle()
    drag.frame = requestAnimationFrame(autoScroll)
  }

  /** Take the drag apart. → what was dragged, or null. */
  function finish() {
    if (!drag) return null
    const was = drag
    mark(null)
    drag = null
    cancelAnimationFrame(was.frame)
    was.offEscape()
    was.ghost.remove()
    was.el.removeAttribute('data-dragging')
    canvas.removeAttribute('data-drag')
    try {
      canvas.releasePointerCapture(was.pointerId)
    } catch (err) {
      // it was never captured, or is released already
    }
    release()
    ctx.schedule() // the canvas was not repainted during the drag
    return was
  }

  /** Whether the gap is where the card or list was picked up. */
  const atHome = (was) => was.el.parentNode === was.home && was.el.nextElementSibling === was.homeNext

  function cancel() {
    const was = finish()
    if (!was) return
    if (!atHome(was) && was.home.isConnected && (!was.homeNext || was.homeNext.parentNode === was.home)) place(was.home, was.el, was.homeNext)
    land(was)
  }

  /**
   * End the drag without a drop while its pointer may still be down. What that pointer does next belongs to nobody:
   * the click its release makes must not open a card or rename a list.
   */
  function abort() {
    if (!drag) return
    const id = drag.pointerId
    cancel()
    const done = (event) => {
      if (event.pointerId !== id) return
      window.removeEventListener('pointerup', onLate, true)
      window.removeEventListener('pointerdown', done, true)
    }
    const onLate = (event) => {
      if (event.pointerId !== id) return
      done(event)
      swallowClick()
    }
    window.addEventListener('pointerup', onLate, true)
    window.addEventListener('pointerdown', done, true)
  }

  /**
   * The card or list that a drop lands in front of: the next one after the gap whose record is still there. The
   * canvas is not repainted during a drag, so the neighbours on screen may have been deleted, archived or moved
   * away elsewhere meanwhile; a drop in front of one of those is a drop in front of the next that is left.
   */
  function nextLive(el, kind, listId) {
    for (let node = el.nextElementSibling; node; node = node.nextElementSibling) {
      if (!node.classList.contains(kind === 'card' ? 'pf-card' : 'pf-list')) continue
      const id = node.getAttribute('data-id')
      if (kind === 'card' ? !!live(id) && store.value(live(id), 'list') === listId : alive('list', id)) return node
    }
    return null
  }

  function drop() {
    settle()
    const was = finish()
    land(was)
    if (atHome(was)) return // let go where it was picked up: nothing happened
    if (was.kind === 'card') {
      const listEl = was.el.closest('.pf-list')
      const listId = listEl && listEl.getAttribute('data-id')
      // The list under the card left the board during the drag (deleted, archived, moved to another board): there is
      // nothing to drop into. The card stays where it was; the repaint that follows puts its tile back.
      if (!listId || !alive('list', listId)) return
      const next = nextLive(was.el, 'card', listId)
      const before = next ? next.getAttribute('data-id') : null
      // A card that is in view although the filter would hide it (lists.js keeps a card that was just typed) is
      // not among the cards the filter knows: a drop in front of it is placed on the whole list instead.
      const filter = next && next.hasAttribute('data-kept') ? null : ctx.filter()
      ctx.act('Move card', () => moveCard(store, was.id, listId, before, { filter, now: ctx.now }))
    } else {
      const next = nextLive(was.el, 'list')
      const before = next ? next.getAttribute('data-id') : null
      ctx.act('Move list', () => moveList(store, was.id, before))
    }
  }

  // ---- the pointer ----

  /** The click that follows a drag belongs to nobody: it must not rename a list or open a card. */
  function swallowClick() {
    const swallow = (click) => {
      click.stopPropagation()
      click.preventDefault()
    }
    window.addEventListener('click', swallow, true)
    setTimeout(() => window.removeEventListener('click', swallow, true), 0)
  }

  function release() {
    if (press) clearTimeout(press.timer)
    press = null
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('pointerdown', onOther, true)
  }

  function onMove(event) {
    if (drag) {
      if (event.pointerId !== drag.pointerId) return
      drag.x = event.clientX
      drag.y = event.clientY
      follow()
      settle()
      return
    }
    if (!press || event.pointerId !== press.pointerId) return
    press.x = event.clientX
    press.y = event.clientY
    const far = Math.hypot(press.x - press.startX, press.y - press.startY)
    if (press.touch) {
      if (far > TOUCH_SLOP_PX) release() // the finger is scrolling
    } else if (far >= START_PX) start()
  }

  function onUp(event) {
    if (drag) {
      if (event.pointerId !== drag.pointerId) return
      drag.x = event.clientX
      drag.y = event.clientY
      swallowClick()
      drop()
      return
    }
    if (press && event.pointerId === press.pointerId) release()
  }

  function onCancel(event) {
    if (drag && event.pointerId === drag.pointerId) cancel()
    else if (press && event.pointerId === press.pointerId) release()
  }

  /** A second finger, or a mouse next to a finger: one drag has one pointer, so it ends and nothing is moved. */
  function onOther(event) {
    if (drag && event.pointerId !== drag.pointerId) abort()
    else if (!drag && press && event.pointerId !== press.pointerId) release() // two fingers down: a pinch, not a pick-up
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (drag || press || ctx.frozen()) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (!event.isPrimary || event.target.closest(NO_DRAG_FROM)) return
    const cardEl = event.target.closest('.pf-card')
    const headEl = cardEl ? null : event.target.closest('.pf-list-head')
    const pressed = event.target.closest('button')
    // A card is not picked up by its buttons; a list is picked up by its header, its name included (a press on the
    // name that does not travel is still a click: it renames, or expands a collapsed list).
    if (cardEl ? pressed : !headEl || (pressed && !pressed.classList.contains('pf-list-name'))) return
    const el = cardEl || headEl.closest('.pf-list')
    const touch = event.pointerType === 'touch'
    press = { kind: cardEl ? 'card' : 'list', el, id: el.getAttribute('data-id'), pointerId: event.pointerId, touch, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, timer: 0 }
    if (touch) press.timer = setTimeout(() => press && start(), TOUCH_HOLD_MS)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('pointerdown', onOther, true)
  })
  // The browser took the pointer away from the canvas (another element captured it, or the system did).
  canvas.addEventListener('lostpointercapture', (event) => {
    if (drag && event.target === canvas && event.pointerId === drag.pointerId) abort()
  })
  // While a finger drags, the page under it must not scroll; and a long press must not open the browser's menu.
  canvas.addEventListener(
    'touchmove',
    (event) => {
      if (drag) event.preventDefault()
    },
    { passive: false },
  )
  canvas.addEventListener('contextmenu', (event) => {
    if (drag || (press && press.touch)) event.preventDefault()
  })
  // Nothing on the page is selected by a drag that passes over it.
  document.addEventListener('selectstart', (event) => {
    if (drag) event.preventDefault()
  })
  window.addEventListener('blur', abort)

  return {
    active: () => drag !== null,
    cancel,
    check() {
      if (drag && !alive(drag.kind, drag.id)) abort()
    },
  }
}
