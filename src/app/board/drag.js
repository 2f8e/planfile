// Drag and drop with the pointer (docs/BOARD.md, look and feel): cards within and between lists, lists by their
// header. The element picked up stays in the page as the gap that shows where it will land, and a tilted copy
// follows the pointer. One drop is one transaction (moveCard or moveList); a drop that changes nothing makes none.
// Escape puts everything back. While a drag is in flight the canvas is not repainted; a change that takes the
// dragged record away ends the drag quietly.
import { moveCard, moveList } from './actions.js'

const START_PX = 4 // a mouse has to travel this far before a press becomes a drag
const TOUCH_HOLD_MS = 350 // a finger has to rest this long; moving earlier is a scroll
const TOUCH_SLOP_PX = 10
const EDGE_X = 56 // auto-scroll zones: sideways at the edges of the canvas …
const EDGE_Y = 44 // … and up or down at the edges of a list
const SPEED_X = 16
const SPEED_Y = 12

const NO_DRAG_FROM = 'input, textarea, select, [contenteditable], .pf-composer'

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

  /** Whether the dragged record can still be dropped on this board. */
  function alive(kind, id) {
    const board = ctx.board()
    const rec = live(id)
    if (!rec || !board || !live(board.id)) return false
    const list = kind === 'card' ? live(store.value(rec, 'list')) : rec
    return !!list && store.value(list, 'board') === board.id
  }

  // ---- where the pointer is, and what lies under it ----

  function nearestList(x) {
    let best = null
    let bestGap = Infinity
    for (const el of canvas.querySelectorAll('.pf-list')) {
      if (el === drag.el) continue
      const r = el.getBoundingClientRect()
      const gap = x < r.left ? r.left - x : x > r.right ? x - r.right : 0
      if (gap < bestGap) {
        best = el
        bestGap = gap
      }
    }
    return best
  }

  /** Put the gap where a drop at the pointer would land. */
  function settle() {
    const { el, x, y } = drag
    if (drag.kind === 'card') {
      const listEl = nearestList(x)
      if (!listEl) return
      const box = listEl.querySelector('.pf-cards')
      let ref = null
      for (const other of box.children) {
        if (other === el) continue
        const r = other.getBoundingClientRect()
        if (y < r.top + r.height / 2) {
          ref = other
          break
        }
      }
      drag.box = box
      if (el.parentNode !== box || el.nextElementSibling !== ref) box.insertBefore(el, ref)
      return
    }
    let ref = canvas.querySelector('.pf-newlist')
    for (const other of canvas.querySelectorAll('.pf-list')) {
      if (other === el) continue
      const r = other.getBoundingClientRect()
      if (x < r.left + r.width / 2) {
        ref = other
        break
      }
    }
    if (el.nextElementSibling !== ref) canvas.insertBefore(el, ref)
  }

  /** Near an edge the canvas scrolls sideways and the list under the pointer scrolls up or down. */
  function autoScroll() {
    if (!drag) return
    drag.frame = requestAnimationFrame(autoScroll)
    const c = canvas.getBoundingClientRect()
    let moved = false
    const dx = drag.x < c.left + EDGE_X ? -SPEED_X : drag.x > c.right - EDGE_X ? SPEED_X : 0
    if (dx) {
      const before = canvas.scrollLeft
      canvas.scrollLeft = before + dx
      moved = canvas.scrollLeft !== before
    }
    if (drag.kind === 'card' && drag.box) {
      const b = drag.box.getBoundingClientRect()
      const dy = drag.y < b.top + EDGE_Y ? -SPEED_Y : drag.y > b.bottom - EDGE_Y ? SPEED_Y : 0
      if (dy && drag.x >= b.left && drag.x <= b.right) {
        const before = drag.box.scrollTop
        drag.box.scrollTop = before + dy
        moved = moved || drag.box.scrollTop !== before
      }
    }
    if (moved) settle()
  }

  const follow = () => {
    drag.ghost.style.transform = 'translate3d(' + Math.round(drag.x - drag.grabX) + 'px,' + Math.round(drag.y - drag.grabY) + 'px,0) rotate(' + (drag.kind === 'card' ? 3 : 1.5) + 'deg)'
  }

  // ---- start, move, end ----

  function start() {
    const { kind, el, id, pointerId } = press
    clearTimeout(press.timer)
    if (!alive(kind, id) || !el.isConnected) return release()
    ctx.layers.close(false)
    const rect = el.getBoundingClientRect()
    const ghost = el.cloneNode(true)
    // The copy is only a picture: nothing in it may be found by a test, by the keyboard or by a screen reader.
    for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
      for (const name of ['data-test', 'data-id', 'id', 'tabindex']) node.removeAttribute(name)
    }
    ghost.setAttribute('data-test', 'drag-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.setAttribute('inert', '')
    ghost.classList.add('pf-ghost')
    ghost.style.width = rect.width + 'px'
    ghost.style.height = rect.height + 'px'
    drag = { kind, el, id, pointerId, ghost, x: press.x, y: press.y, grabX: press.startX - rect.left, grabY: press.startY - rect.top, home: el.parentNode, homeNext: el.nextElementSibling, box: null, frame: 0, offEscape: null }
    press = null
    follow()
    ctx.layers.el.append(ghost)
    el.setAttribute('data-dragging', '')
    canvas.setAttribute('data-drag', kind)
    drag.offEscape = ctx.layers.onEscape(() => {
      cancel()
      // The button is still down: the click its release makes belongs to nobody either.
      const done = () => {
        window.removeEventListener('pointerup', onLate, true)
        window.removeEventListener('pointerdown', done, true)
      }
      const onLate = () => {
        done()
        swallowClick()
      }
      window.addEventListener('pointerup', onLate, true)
      window.addEventListener('pointerdown', done, true)
    })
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

  function cancel() {
    const was = finish()
    if (was && was.home.isConnected && (!was.homeNext || was.homeNext.parentNode === was.home)) was.home.insertBefore(was.el, was.homeNext)
  }

  function drop() {
    settle()
    const was = finish()
    const next = was.el.nextElementSibling
    if (was.kind === 'card') {
      const listEl = was.el.closest('.pf-list')
      const listId = listEl && listEl.getAttribute('data-id')
      const before = next && next.classList.contains('pf-card') ? next.getAttribute('data-id') : null
      if (listId) ctx.act('Move card', () => moveCard(store, was.id, listId, before, { filter: ctx.filter(), now: ctx.now }))
    } else {
      const before = next && next.classList.contains('pf-list') ? next.getAttribute('data-id') : null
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
    release()
  }

  function onCancel(event) {
    if (drag && event.pointerId === drag.pointerId) cancel()
    else if (!drag) release()
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (drag || press || ctx.frozen()) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (!event.isPrimary || event.target.closest(NO_DRAG_FROM)) return
    const cardEl = event.target.closest('.pf-card')
    const headEl = cardEl ? null : event.target.closest('.pf-list-head')
    const pressed = event.target.closest('button')
    // A card is not picked up by its buttons; a list is picked up by its header, its name included (a press on the
    // name that does not travel is still a click, and renames).
    if (cardEl ? pressed : !headEl || (pressed && !pressed.classList.contains('pf-list-name'))) return
    const el = cardEl || headEl.closest('.pf-list')
    const touch = event.pointerType === 'touch'
    press = { kind: cardEl ? 'card' : 'list', el, id: el.getAttribute('data-id'), pointerId: event.pointerId, touch, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, timer: 0 }
    if (touch) press.timer = setTimeout(() => press && start(), TOUCH_HOLD_MS)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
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
  window.addEventListener('blur', () => {
    if (drag) cancel()
  })

  return {
    active: () => drag !== null,
    cancel,
    check() {
      if (drag && !alive(drag.kind, drag.id)) cancel()
    },
  }
}
