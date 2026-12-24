// The card dialog (docs/BOARD.md): everything one card holds, in a sheet above the board. Title, done tick, the
// list it is in, labels, due date, the description as Markdown, the checklist, and when it was made, completed
// and archived.
//
// The store changes underneath an open dialog (rule 2). So the dialog is built once and then brought in line with
// the store on every paint: each part is redrawn only when what it shows has changed, and an open input (the
// title, the description, a checklist item, "add an item") is an element that no repaint rebuilds, so its text,
// caret and focus survive. When the card is deleted the dialog closes.
//
// Other modules: this one sets ctx.hooks.openCard(cardId, fromEl). It calls labelPicker, duePicker and movePicker
// (cardId, anchorEl) and archiveCards([cardId]) when they are there, and shows no control for a hook that is
// missing. The anchors it hands to the pickers are buttons that live as long as the dialog: what a picker changes
// is drawn inside them, they are never replaced.
import { setCardDone } from './actions.js'
import { addCheckItems, deleteChecklist, duplicateCard, moveCheckItem, removeCheckItem, renameCard, renameCheckItem, setCheckDone, setDescription, stepTarget, tickTask } from './actions-card.js'
import { button, fill, h, icon, place, setCaret } from './dom.js'
import { renderMarkdown } from './markdown.js'
import { dueInfo, labelsOf, titlesFrom } from './model.js'
import { stampTime } from '../../core/clock.js'
import { TEXT_MAX, fieldDef } from '../../core/registry.js'

const DUE_WORDS = { done: 'Done', overdue: 'Overdue', soon: 'Due soon', later: '' }
const DRAG_SLOP = 4 // px a pressed checklist item travels before it is being dragged
const EDGE = 56 // px from the top or bottom of the window where a dragged item scrolls the dialog

/** A moment for people: "Dec 24, 2026, 9:30 AM", in the words of the device. */
const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** A due date in full: there is room for the year here. */
function dueText(info) {
  const opts = { month: 'short', day: 'numeric', year: 'numeric' }
  if (info.timed) {
    opts.hour = 'numeric'
    opts.minute = '2-digit'
  }
  return info.date.toLocaleString(undefined, opts)
}

/** Whether the element can be seen: it is in the page and nothing around it is hidden. */
const onScreen = (el) => !!el && el.isConnected && el.getClientRects().length > 0

/**
 * The card dialog of one page. `ctx` is the board context of src/app/board/render.js. Sets the hook
 * `ctx.hooks.openCard(cardId, fromEl)`: open the dialog on that card; when it closes, the focus goes back to
 * `fromEl` (the card's tile), or to the canvas when the tile is no longer there.
 */
export function mountDialog(ctx) {
  const { store, layers, state } = ctx
  const drafts = new Map() // card id → { text, base }: a description that was typed and neither saved nor discarded
  let open = null // the dialog on screen
  let settle = null // the card whose dialog just closed: the next paint sees to it that the focus is somewhere
  let lastOrigin = '' // where the last change came from

  const cardOf = (id) => {
    const rec = typeof id === 'string' ? store.get(id) : undefined
    return rec && rec.type === 'card' ? rec : null
  }
  /** Run an action of the store. A failure becomes a toast (ctx.act) and the answer is false. */
  const did = (label, fn) => {
    let ok = false
    ctx.act(label, () => {
      fn()
      ok = true
    })
    return ok
  }
  const undoToast = (text, key) => ctx.sayUndo(text, key)

  /** Build the dialog for the card `firstId` inside the sheet `body`. → { id(), refresh(), closing(), shut() } */
  function show(body, shut, firstId) {
    let id = firstId // the card on show; "Duplicate" hands the dialog to the copy
    let alive = true
    let painting = 0
    let seen = {} // what each part was last drawn from
    const edits = [] // the inline edits that are open: { el, cancel }
    let offEscape = null
    let title = null // the field while the title is being edited
    let desc = null // { input, form, theirs, base } while the description is being edited
    let adding = null // { input, form } while "add an item" is open
    let addDraft = ''
    let drag = null // a checklist item in flight
    const rows = new Map() // checklist item id → its row
    const scroller = () => body.parentNode || body

    /** Whether `parts` differ from what the part named `slot` was drawn from last time. */
    function moved(slot, parts) {
      const was = seen[slot]
      seen[slot] = parts
      return !was || was.length !== parts.length || parts.some((part, i) => part !== was[i])
    }

    /** Let a textarea be as tall as its text, without the dialog jumping. */
    function grow(field) {
      const box = scroller()
      const top = box.scrollTop
      field.style.height = 'auto'
      field.style.height = field.scrollHeight + 2 + 'px'
      box.scrollTop = top
    }

    // ---- Escape: the inline edit that has the focus, else the one opened last; the sheet itself comes after ----

    function edit(el, cancel) {
      edits.push({ el, cancel })
      if (offEscape) return
      offEscape = layers.onEscape(() => {
        if (drag) return endDrag(false)
        const at = document.activeElement
        const entry = edits.find((one) => one.el.contains(at)) || edits[edits.length - 1]
        if (entry) entry.cancel()
      })
    }

    function unedit(el) {
      const at = edits.findIndex((one) => one.el === el)
      if (at >= 0) edits.splice(at, 1)
      if (!edits.length && offEscape) {
        offEscape()
        offEscape = null
      }
    }

    const pick = (hook, anchor) => {
      if (ctx.hooks[hook] && !ctx.frozen()) ctx.hooks[hook](id, anchor)
    }

    // ---- the head: done tick, title, number, list, close ----

    const tickBtn = button('', { class: 'pf-tick pf-dlg-tick', test: 'dialog-done', icon: 'check', onclick: toggleDone })
    const titleBtn = h('button', { type: 'button', class: 'pf-dlg-title', test: 'dialog-title', onclick: startTitle })
    const titleBox = h('h2', { class: 'pf-dlg-title-box' }, titleBtn)
    const numEl = h('span', { class: 'pf-num pf-dlg-num', test: 'dialog-num' })
    const whereText = h('span', { test: 'dialog-where' })
    const listBtn = h('button', { type: 'button', class: 'pf-dlg-list', test: 'dialog-list', 'aria-haspopup': 'true', onclick: () => pick('movePicker', listBtn) })
    const boardEl = h('span', { test: 'dialog-board' })
    const closeBtn = button('', { class: 'pf-icon-btn', test: 'dialog-close', icon: 'x', label: 'Close', onclick: () => shut() })
    const head = h('header', { class: 'pf-dlg-head' }, tickBtn, h('div', { class: 'pf-dlg-heading' }, titleBox, h('div', { class: 'pf-dlg-where' }, numEl, whereText, listBtn, boardEl)), closeBtn)
    const banner = h('div', { class: 'pf-dlg-banner', test: 'dialog-archived', role: 'note', hidden: true }, icon('archive'), h('span', null, 'This card is archived.'))

    function toggleDone() {
      const card = cardOf(id)
      if (!card || ctx.frozen()) return
      const done = store.value(card, 'done') === true
      did(done ? 'Mark card not done' : 'Mark card done', () => setCardDone(store, id, !done, { now: ctx.now }))
      refresh()
    }

    function startTitle() {
      const card = cardOf(id)
      if (!card || ctx.frozen() || title) return
      const input = h('textarea', {
        class: 'pf-input pf-dlg-title-input',
        test: 'dialog-title-input',
        rows: 1,
        maxlength: fieldDef('card', 'title').max,
        'aria-label': 'Card title',
        oninput: () => grow(input),
        onkeydown: (event) => {
          if (event.key !== 'Enter' || event.isComposing) return
          event.preventDefault()
          endTitle(true)
        },
        // Leaving the field keeps the title, as a click elsewhere would be expected to.
        onblur: () => {
          if (!painting && title === input && input.isConnected) endTitle(true)
        },
      })
      input.value = store.value(card, 'title') || ''
      title = input
      fill(titleBox, input)
      grow(input)
      input.focus()
      input.select()
      edit(input, () => endTitle(false))
    }

    /** Close the title field. An empty title is refused: the card keeps the one it has. */
    function endTitle(save) {
      const input = title
      if (!input) return
      title = null
      unedit(input)
      const hadFocus = document.activeElement === input
      fill(titleBox, titleBtn)
      if (hadFocus && alive) titleBtn.focus()
      if (save) did('Rename card', () => renameCard(store, id, input.value))
      if (alive) refresh()
    }

    function drawHead(card, list, frozen) {
      const board = list ? store.get(store.value(list, 'board')) : null
      const here = ctx.board()
      const canMove = !frozen && !!ctx.hooks.movePicker
      if (!moved('head', [card, list, board, here && here.id, frozen, canMove])) return
      const done = store.value(card, 'done') === true
      const name = store.value(card, 'title') || 'Untitled card'
      const num = store.value(card, 'num')
      const say = done ? 'Mark as not done' : 'Mark as done'
      body.setAttribute('aria-label', 'Card: ' + name)
      body.setAttribute('data-id', id)
      tickBtn.setAttribute('aria-pressed', String(done))
      tickBtn.setAttribute('aria-label', say)
      tickBtn.title = say
      tickBtn.disabled = frozen
      titleBtn.textContent = name
      titleBtn.title = frozen ? '' : 'Edit the title'
      titleBtn.disabled = frozen
      numEl.textContent = num === null ? '' : '#' + num
      numEl.hidden = num === null
      whereText.textContent = list ? 'in list' : 'in a list that was deleted'
      listBtn.textContent = list ? store.value(list, 'name') || 'Untitled list' : ''
      listBtn.hidden = !list
      listBtn.disabled = !canMove
      listBtn.title = canMove ? 'Move this card' : ''
      const more = []
      if (list && store.value(list, 'archived') === true) more.push('archived list')
      if (board && board.type === 'board' && (!here || here.id !== board.id)) more.push('on board ' + (store.value(board, 'name') || 'Untitled board'))
      boardEl.textContent = more.length ? '(' + more.join(', ') + ')' : ''
      boardEl.hidden = !more.length
    }

    // ---- labels and the due date: one lasting button each, so a picker keeps its anchor while it changes them ----

    const labelsBtn = h('button', { type: 'button', class: 'pf-dlg-labels', test: 'dialog-labels', 'aria-haspopup': 'true', onclick: () => pick('labelPicker', labelsBtn) })
    const dueBtn = h('button', { type: 'button', class: 'pf-dlg-due', test: 'dialog-due', 'aria-haspopup': 'true', onclick: () => pick('duePicker', dueBtn) })
    const labelsField = h('div', { class: 'pf-dlg-field' }, h('h3', { class: 'pf-dlg-label' }, 'Labels'), labelsBtn)
    const dueField = h('div', { class: 'pf-dlg-field' }, h('h3', { class: 'pf-dlg-label' }, 'Due date'), dueBtn)
    const meta = h('div', { class: 'pf-dlg-meta', test: 'dialog-meta' }, labelsField, dueField)

    function chip(label) {
      const name = store.value(label, 'name') || ''
      return h('span', { class: 'pf-chip', test: 'dialog-label', id: label.id, 'data-color': store.value(label, 'color'), title: name || null }, name)
    }

    function drawMeta(card, frozen) {
      const now = ctx.now()
      const done = store.value(card, 'done') === true
      const due = store.value(card, 'due')
      const labels = labelsOf(store, card)
      const canLabel = !frozen && !!ctx.hooks.labelPicker
      const canDue = !frozen && !!ctx.hooks.duePicker
      if (!moved('meta', [due, done, new Date(now).toDateString(), canLabel, canDue, ...labels])) return
      const info = dueInfo(due, done, now)
      fill(labelsBtn, labels.length ? labels.map(chip) : [icon('tag'), h('span', null, 'Add labels')])
      labelsBtn.setAttribute('data-empty', String(!labels.length))
      labelsBtn.setAttribute('aria-label', labels.length ? 'Labels: ' + labels.map((label) => store.value(label, 'name') || store.value(label, 'color')).join(', ') : 'Add labels')
      labelsBtn.title = canLabel && labels.length ? 'Change labels' : ''
      labelsBtn.disabled = !canLabel
      labelsField.hidden = !labels.length && !canLabel
      fill(dueBtn, info ? h('span', { class: 'pf-badge', test: 'dialog-due-badge', 'data-due': info.state }, icon('clock'), h('span', null, dueText(info)), DUE_WORDS[info.state] && h('span', { class: 'pf-dlg-due-word' }, DUE_WORDS[info.state])) : [icon('calendar'), h('span', null, 'Add due date')])
      dueBtn.setAttribute('data-empty', String(!info))
      dueBtn.title = canDue && info ? 'Change the due date' : ''
      dueBtn.disabled = !canDue
      dueField.hidden = !info && !canDue
      meta.hidden = labelsField.hidden && dueField.hidden
    }

    // ---- the parts below share one look: an icon, a heading, tools on the right ----

    const section = (glyph, name, test, tools, ...kids) =>
      h('section', { class: 'pf-dlg-sec', test }, h('header', { class: 'pf-dlg-sec-head' }, h('span', { class: 'pf-dlg-sec-icon' }, icon(glyph)), h('h3', { class: 'pf-dlg-sec-title' }, name), tools), kids)

    // ---- the description ----

    const descEdit = button('Edit', { class: 'pf-btn pf-dlg-small', test: 'dialog-desc-edit', onclick: () => startDesc() })
    const descView = h('div', { class: 'pf-md pf-dlg-desc', test: 'dialog-desc', onclick: descClick })
    const descAdd = h('button', { type: 'button', class: 'pf-dlg-desc-add', test: 'dialog-desc-add', onclick: () => startDesc() }, 'Add a more detailed description…')
    const draftLine = h(
      'p',
      { class: 'pf-dlg-note', test: 'dialog-desc-draft' },
      h('span', null, 'You have unsaved changes to this description.'),
      button('Keep editing', { class: 'pf-dlg-link', test: 'dialog-desc-resume', onclick: () => startDesc() }),
      button('Discard', { class: 'pf-dlg-link', test: 'dialog-desc-discard', onclick: discardDraft }),
    )
    const descBox = h('div', { class: 'pf-dlg-body' })
    const descSec = section('text', 'Description', 'dialog-desc-section', h('div', { class: 'pf-dlg-tools' }, descEdit), descBox)

    /** A click on the description edits it, unless it was a click on a link or a task box, or the end of a selection. */
    function descClick(event) {
      if (ctx.frozen() || event.target.closest('a, input, button')) return
      const picked = window.getSelection()
      if (picked && !picked.isCollapsed && descView.contains(picked.anchorNode)) return
      startDesc()
    }

    /** A task box in the description was ticked: write it, and draw the text the card holds now. */
    function tickBox(index) {
      did('Tick task', () => tickTask(store, id, index, seen.text))
      seen.desc = null
      refresh()
    }

    function startDesc() {
      const card = cardOf(id)
      if (!card || ctx.frozen() || desc) return
      const stored = store.value(card, 'desc') || ''
      const kept = drafts.get(id)
      const input = h('textarea', {
        class: 'pf-input pf-dlg-desc-input',
        test: 'dialog-desc-input',
        rows: 5,
        maxlength: TEXT_MAX,
        placeholder: 'Add a more detailed description…',
        'aria-label': 'Description',
        oninput: () => grow(input),
        onkeydown: (event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return
          event.preventDefault()
          saveDesc()
        },
      })
      input.value = kept ? kept.text : stored
      const theirs = h('p', { class: 'pf-dlg-note', test: 'dialog-desc-conflict', hidden: true }, h('span', null, 'This description was changed elsewhere while you were editing.'), button('Use theirs', { class: 'pf-dlg-link', test: 'dialog-desc-theirs', onclick: useTheirs }))
      const form = h(
        'div',
        { class: 'pf-dlg-editor', test: 'dialog-desc-editor' },
        input,
        theirs,
        h(
          'div',
          { class: 'pf-row' },
          button('Save', { class: 'pf-btn pf-primary', test: 'dialog-desc-save', onclick: saveDesc }),
          button('Cancel', { class: 'pf-btn pf-quiet', test: 'dialog-desc-cancel', onclick: () => endDesc(false) }),
          h('span', { class: 'pf-dlg-hint' }, 'Markdown · Ctrl+Enter saves'),
        ),
      )
      desc = { input, form, theirs, base: kept ? kept.base : stored }
      drafts.delete(id) // what was typed lives in the field from here on
      refresh()
      grow(input)
      input.focus()
      setCaret(input, input.value.length, input.value.length)
      edit(form, () => endDesc(true))
    }

    /**
     * Close the editor without saving. With `keep`, text that differs from what the edit started from is kept as a
     * draft the dialog offers again ("Keep editing"); an unchanged text just closes. Nothing is asked either way.
     */
    function endDesc(keep) {
      const was = desc
      if (!was) return
      desc = null
      unedit(was.form)
      const inside = was.form.contains(document.activeElement)
      if (keep && was.input.value !== was.base) drafts.set(id, { text: was.input.value, base: was.base })
      seen.desc = null
      if (!alive) return
      refresh()
      if (inside) focusDesc()
    }

    function focusDesc() {
      const to = [descEdit, descAdd, body].find(onScreen)
      if (to) to.focus()
    }

    function saveDesc() {
      if (!desc) return
      const text = desc.input.value
      if (!did('Edit description', () => setDescription(store, id, text))) return // not saved: the editor stays, with its text
      endDesc(false)
    }

    function useTheirs() {
      const card = cardOf(id)
      if (!card || !desc) return
      desc.base = store.value(card, 'desc') || ''
      desc.input.value = desc.base
      desc.theirs.hidden = true
      grow(desc.input)
      desc.input.focus()
    }

    function discardDraft() {
      drafts.delete(id)
      refresh()
      focusDesc()
    }

    function drawDesc(card, frozen) {
      const text = store.value(card, 'desc') || ''
      if (desc) {
        // The editor is never redrawn. When the stored text moved under it, a quiet line says so.
        if (text === desc.input.value) desc.base = text
        desc.theirs.hidden = text === desc.base
        if (descBox.firstChild !== desc.form) fill(descBox, desc.form)
        descEdit.hidden = true
        descSec.hidden = false
        return
      }
      const draft = !frozen && drafts.has(id)
      if (!moved('desc', [text, frozen, draft])) return
      const at = descView.contains(document.activeElement) ? document.activeElement.getAttribute('data-task') : undefined
      seen.text = text
      fill(descView, text && renderMarkdown(text, frozen ? undefined : { onToggle: tickBox }))
      // A task box says which task it ticks: its own line, without the lists nested under it.
      for (const box of descView.querySelectorAll('input[data-task]')) {
        const line = Array.from(box.parentNode.childNodes, (node) => (node.nodeType === 3 || (node.nodeType === 1 && !/^(UL|OL|INPUT)$/.test(node.tagName)) ? node.textContent : '')).join('')
        box.setAttribute('aria-label', line.replace(/\s+/g, ' ').trim() || 'Task')
      }
      descView.toggleAttribute('data-editable', !frozen)
      descView.title = frozen ? '' : 'Click to edit'
      fill(descBox, draft && draftLine, text ? descView : !frozen && descAdd)
      descEdit.hidden = frozen || !text
      descSec.hidden = frozen && !text
      if (at !== undefined) {
        // the focus was on a task box or a link of the text that has just been drawn again
        const box = at === null ? null : descView.querySelector('input[data-task="' + at + '"]:enabled')
        if (box) box.focus()
        else focusDesc()
      }
    }

    // ---- the checklist ----

    const itemMax = fieldDef('check', 'text').max
    const countEl = h('span', { class: 'pf-count', test: 'dialog-check-count' })
    const hideBtn = button('Hide checked items', { class: 'pf-btn pf-quiet pf-dlg-small', test: 'dialog-check-hide', onclick: () => state.set({ hideChecked: state.get('hideChecked') !== true }) })
    const clearBtn = button('Delete checklist', { class: 'pf-btn pf-quiet pf-dlg-small', test: 'dialog-check-clear', onclick: clearChecks })
    const percentEl = h('span', { class: 'pf-dlg-percent', test: 'dialog-check-percent' })
    const barFill = h('span', { class: 'pf-dlg-bar-fill' })
    const bar = h('div', { class: 'pf-dlg-bar', test: 'dialog-check-bar', role: 'progressbar', 'aria-label': 'Checklist progress', 'aria-valuemin': 0, 'aria-valuemax': 100 }, barFill)
    const progress = h('div', { class: 'pf-dlg-progress' }, percentEl, bar)
    const itemsEl = h('ul', { class: 'pf-dlg-items', test: 'dialog-check-list' })
    const allHidden = h('p', { class: 'pf-dlg-note pf-dlg-body', test: 'dialog-check-allhidden' }, 'Everything on this checklist is ticked.')
    const addBtn = button('Add an item', { class: 'pf-btn pf-dlg-add-open', test: 'dialog-check-add', icon: 'plus', onclick: openAdd })
    const addBox = h('div', { class: 'pf-dlg-add' })
    const checkSec = section('checks', 'Checklist', 'dialog-check-section', [countEl, h('div', { class: 'pf-dlg-tools' }, hideBtn, clearBtn)], progress, itemsEl, allHidden, addBox)

    const shownIds = () => Array.from(itemsEl.children).map((el) => el.getAttribute('data-id'))

    function makeRow(itemId) {
      const row = { id: itemId, rec: null, frozen: null, input: null }
      row.grip = h('span', { class: 'pf-dlg-grip', test: 'dialog-check-grip', title: 'Drag to reorder (Alt+Up and Alt+Down do the same)', 'aria-hidden': 'true' }, icon('grip'))
      row.box = h('input', {
        type: 'checkbox',
        class: 'pf-dlg-box',
        test: 'dialog-check-tick',
        onchange: () => {
          const want = row.box.checked
          if (!did(want ? 'Tick checklist item' : 'Untick checklist item', () => setCheckDone(store, itemId, want))) row.box.checked = !want
          refresh()
        },
      })
      row.text = h('button', { type: 'button', class: 'pf-dlg-item-text', test: 'dialog-check-text', onclick: () => startItem(row) })
      row.main = h('div', { class: 'pf-dlg-item-main' }, row.text)
      row.del = button('', { class: 'pf-icon-btn pf-dlg-item-del', test: 'dialog-check-delete', icon: 'x', label: 'Delete item', onclick: () => removeItem(itemId) })
      row.el = h('li', { class: 'pf-dlg-item', test: 'dialog-check-item', id: itemId }, row.grip, row.box, row.main, row.del)
      return row
    }

    function drawRow(row, rec, frozen) {
      const text = store.value(rec, 'text') || ''
      const done = store.value(rec, 'done') === true
      row.rec = rec
      row.frozen = frozen
      row.el.setAttribute('data-done', String(done))
      row.el.setAttribute('data-frozen', String(frozen))
      row.box.checked = done
      row.box.disabled = frozen
      row.box.setAttribute('aria-label', text || 'Checklist item')
      row.text.textContent = text || 'Untitled item'
      row.text.title = frozen ? '' : 'Edit this item'
      row.text.disabled = frozen
      row.grip.hidden = frozen
      row.del.hidden = frozen
    }

    function startItem(row) {
      const rec = store.get(row.id)
      if (!rec || ctx.frozen() || row.input) return
      const input = h('input', {
        class: 'pf-input pf-dlg-item-input',
        test: 'dialog-check-input',
        type: 'text',
        maxlength: itemMax,
        'aria-label': 'Checklist item',
        onkeydown: (event) => {
          if (event.key !== 'Enter' || event.isComposing) return
          event.preventDefault()
          endItem(row, true)
        },
        onblur: () => {
          if (!painting && row.input === input && input.isConnected) endItem(row, true)
        },
      })
      input.value = store.value(rec, 'text') || ''
      row.input = input
      fill(row.main, input)
      input.focus()
      input.select()
      edit(input, () => endItem(row, false))
    }

    /** Close the field of an item. An empty text is refused: the item keeps the one it has. */
    function endItem(row, save) {
      const input = row.input
      if (!input) return
      row.input = null
      unedit(input)
      const hadFocus = document.activeElement === input
      fill(row.main, row.text)
      if (hadFocus && alive && row.el.isConnected) row.text.focus()
      if (save) did('Edit checklist item', () => renameCheckItem(store, row.id, input.value))
      if (alive) refresh()
    }

    function removeItem(itemId) {
      let gone = false
      did('Delete checklist item', () => {
        gone = removeCheckItem(store, itemId)
      })
      if (gone) undoToast('Checklist item deleted', 'check-deleted')
      refresh()
    }

    function clearChecks() {
      let gone = false
      did('Delete checklist', () => {
        gone = deleteChecklist(store, id)
      })
      if (gone) undoToast('Checklist deleted', 'check-deleted')
      refresh()
    }

    function openAdd() {
      if (ctx.frozen() || adding) return
      const input = h('input', {
        class: 'pf-input',
        test: 'dialog-check-new',
        type: 'text',
        maxlength: itemMax,
        placeholder: 'Add an item, or paste a list',
        'aria-label': 'New checklist item',
        autocomplete: 'off',
        onkeydown: (event) => {
          if (event.key !== 'Enter' || event.isComposing) return
          event.preventDefault()
          submitAdd(titlesFrom(input.value))
        },
        // Several lines pasted into an empty field: one item per line, at once and in one transaction.
        onpaste: (event) => {
          const lines = titlesFrom(event.clipboardData ? event.clipboardData.getData('text') : '')
          const whole = input.selectionStart === 0 && input.selectionEnd === input.value.length
          if (lines.length < 2 || (input.value.trim() && !whole)) return
          event.preventDefault()
          submitAdd(lines)
        },
      })
      input.value = addDraft
      const form = h(
        'div',
        { class: 'pf-dlg-add-form', test: 'dialog-check-form' },
        input,
        h(
          'div',
          { class: 'pf-row' },
          button('Add', {
            class: 'pf-btn pf-primary',
            test: 'dialog-check-submit',
            onclick: () => {
              submitAdd(titlesFrom(input.value))
              input.focus()
            },
          }),
          button('', { class: 'pf-icon-btn', test: 'dialog-check-cancel', icon: 'x', label: 'Cancel', onclick: () => closeAdd(true) }),
        ),
      )
      adding = { input, form }
      fill(addBox, form)
      input.focus()
      edit(form, () => closeAdd(true))
    }

    /** Close "add an item". What was typed and not added is there again when it is opened the next time. */
    function closeAdd(refocus) {
      const was = adding
      if (!was) return
      adding = null
      unedit(was.form)
      addDraft = was.input.value.trim() ? was.input.value : ''
      const inside = was.form.contains(document.activeElement)
      fill(addBox, !ctx.frozen() && addBtn)
      if (refocus && inside && alive && onScreen(addBtn)) addBtn.focus()
    }

    /** Add the texts as items, in one transaction; the field stays open for the next one. */
    function submitAdd(texts) {
      const input = adding && adding.input
      if (!input || !texts.length) return
      const before = input.value
      let made = []
      input.value = ''
      did(texts.length === 1 ? 'Add checklist item' : 'Add checklist items', () => {
        made = addCheckItems(store, id, texts)
      })
      if (!made.length) {
        input.value = before // nothing was added: give the text back
        return
      }
      if (made.length > 1) undoToast(made.length + ' items added', 'check-added')
      refresh()
      adding.form.scrollIntoView({ block: 'nearest' })
    }

    // Alt+ArrowUp and Alt+ArrowDown move the item that has the focus, whichever of its controls holds it.
    itemsEl.addEventListener('keydown', (event) => {
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || ctx.frozen()) return
      const el = event.target.closest('.pf-dlg-item')
      if (!el) return
      event.preventDefault()
      const itemId = el.getAttribute('data-id')
      const shown = shownIds()
      const before = stepTarget(shown, itemId, event.key === 'ArrowUp' ? -1 : 1)
      if (before === undefined) return
      did('Move checklist item', () => moveCheckItem(store, itemId, before, { shown, coalesce: 'check-move:' + itemId }))
      refresh() // at once: a key held down steps on from the new order
    })

    // ---- dragging a checklist item by its grip: the row follows the pointer, a line shows where it lands ----

    function markDrop(el, side) {
      if (drag.mark && drag.mark !== el) drag.mark.removeAttribute('data-drop')
      drag.mark = el
      if (el) el.setAttribute('data-drop', side)
    }

    function trackDrag() {
      const box = scroller()
      drag.el.style.transform = 'translateY(' + (drag.y - drag.y0 + box.scrollTop - drag.top0) + 'px)'
      let target = null
      let last = null
      for (const el of itemsEl.children) {
        if (el === drag.el) continue
        const rect = el.getBoundingClientRect()
        if (!target && drag.y < rect.top + rect.height / 2) target = el
        last = el
      }
      const next = drag.el.nextElementSibling
      drag.before = target ? target.getAttribute('data-id') : null
      if (target === next) markDrop(null) // it would land where it lies
      else if (target) markDrop(target, 'before')
      else markDrop(last, 'after')
    }

    function endDrag(drop) {
      const was = drag
      if (!was) return
      markDrop(null)
      drag = null
      unedit(itemsEl)
      try {
        itemsEl.releasePointerCapture(was.pointer)
      } catch (err) {
        // the pointer is gone already
      }
      was.el.style.transform = ''
      was.el.removeAttribute('data-dragging')
      itemsEl.removeAttribute('data-drag')
      if (!drop || !was.active || !alive) return
      did('Move checklist item', () => moveCheckItem(store, was.id, was.before, { shown: shownIds() }))
      refresh()
    }

    itemsEl.addEventListener('pointerdown', (event) => {
      const grip = event.target.closest('.pf-dlg-grip')
      if (!grip || drag || ctx.frozen() || (event.pointerType === 'mouse' && event.button !== 0)) return
      const el = grip.closest('.pf-dlg-item')
      event.preventDefault() // no text selection while the item travels
      drag = { id: el.getAttribute('data-id'), el, pointer: event.pointerId, y0: event.clientY, y: event.clientY, top0: scroller().scrollTop, active: false, before: null, mark: null }
      try {
        itemsEl.setPointerCapture(event.pointerId)
      } catch (err) {
        // without capture the drag still works while the pointer stays over the list
      }
    })
    itemsEl.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointer) return
      drag.y = event.clientY
      if (!drag.active) {
        if (Math.abs(drag.y - drag.y0) < DRAG_SLOP) return
        drag.active = true
        drag.el.setAttribute('data-dragging', '')
        itemsEl.setAttribute('data-drag', '')
        edit(itemsEl, () => endDrag(false))
      }
      const box = scroller()
      if (drag.y < EDGE) box.scrollTop -= 12
      else if (drag.y > window.innerHeight - EDGE) box.scrollTop += 12
      trackDrag()
    })
    itemsEl.addEventListener('pointerup', (event) => {
      if (drag && event.pointerId === drag.pointer) endDrag(true)
    })
    itemsEl.addEventListener('pointercancel', (event) => {
      if (drag && event.pointerId === drag.pointer) endDrag(false)
    })

    function drawChecks(frozen) {
      const items = store.children(id, 'check')
      const hide = state.get('hideChecked') === true
      if (!moved('checks', [frozen, hide, ...items])) return
      const done = items.filter((rec) => store.value(rec, 'done') === true).length
      const percent = items.length ? Math.round((done / items.length) * 100) : 0
      // An item that is being edited stays on show though it was ticked elsewhere and ticked items are hidden.
      const shown = items.filter((rec) => !hide || store.value(rec, 'done') !== true || (rows.has(rec.id) && rows.get(rec.id).input))
      countEl.textContent = done + '/' + items.length
      countEl.title = done + ' of ' + items.length + ' done'
      countEl.hidden = !items.length
      percentEl.textContent = percent + '%'
      barFill.style.width = percent + '%'
      bar.setAttribute('aria-valuenow', percent)
      bar.setAttribute('data-all', String(items.length > 0 && done === items.length))
      progress.hidden = !items.length
      hideBtn.firstChild.textContent = hide ? 'Show checked items (' + done + ')' : 'Hide checked items'
      hideBtn.setAttribute('aria-pressed', String(hide))
      hideBtn.hidden = !done
      clearBtn.hidden = frozen || !items.length
      allHidden.hidden = !items.length || shown.length > 0
      checkSec.hidden = frozen && !items.length

      // The row that had the focus may be on its way out (deleted, or ticked while ticked items are hidden).
      const active = itemsEl.contains(document.activeElement) ? document.activeElement : null
      const caret = active && active === document.activeElement && active.tagName === 'INPUT' && active.type === 'text' ? [active.selectionStart, active.selectionEnd] : null
      const lost = active ? active.closest('.pf-dlg-item') : null
      const lostAt = lost ? Array.prototype.indexOf.call(itemsEl.children, lost) : -1
      const lostTest = active ? active.getAttribute('data-test') : null

      const wanted = new Set(shown.map((rec) => rec.id))
      for (const [itemId, row] of Array.from(rows)) {
        if (wanted.has(itemId)) continue
        if (row.input) unedit(row.input)
        row.input = null
        row.el.remove()
        rows.delete(itemId)
      }
      let at = 0
      for (const rec of shown) {
        let row = rows.get(rec.id)
        if (!row) rows.set(rec.id, (row = makeRow(rec.id)))
        if (row.rec !== rec || row.frozen !== frozen) drawRow(row, rec, frozen)
        const here = itemsEl.children[at]
        if (here !== row.el) place(itemsEl, row.el, here || null)
        at++
      }
      if (frozen) fill(addBox)
      else if (!adding && addBox.firstChild !== addBtn) fill(addBox, addBtn)

      if (active && active.isConnected && document.activeElement !== active) {
        active.focus({ preventScroll: true }) // its row was moved
        if (caret) setCaret(active, caret[0], caret[1])
      } else if (lost && !lost.isConnected) {
        const near = itemsEl.children[Math.min(lostAt, itemsEl.children.length - 1)]
        const to = [near && near.querySelector('[data-test="' + lostTest + '"]:enabled'), adding && adding.input, addBtn, hideBtn, body].find(onScreen)
        if (to) to.focus({ preventScroll: true })
      }
      if (drag && !rows.has(drag.id)) endDrag(false) // the item in flight is gone
      else if (drag && drag.active) trackDrag()
    }

    // ---- actions at the side ----

    const action = (text, glyph, test, run) => button(text, { class: 'pf-btn pf-wide', test, icon: glyph, onclick: run })
    const actLabels = action('Labels', 'tag', 'dialog-act-labels', () => pick('labelPicker', actLabels))
    const actDue = action('Due date', 'calendar', 'dialog-act-due', () => pick('duePicker', actDue))
    const actMove = action('Move', 'move', 'dialog-act-move', () => pick('movePicker', actMove))
    const actCopy = action('Duplicate', 'copy', 'dialog-act-duplicate', duplicate)
    const actArchive = action('Archive', 'archive', 'dialog-act-archive', archive)
    const side = h('aside', { class: 'pf-dlg-side', test: 'dialog-actions', 'aria-label': 'Card actions' }, h('h3', { class: 'pf-dlg-label' }, 'Actions'), actLabels, actDue, actMove, actCopy, actArchive)

    /** "Duplicate": the copy lies below this card, and the dialog goes on with the copy. */
    function duplicate() {
      let copy = null
      settleEdits() // a title being typed belongs to this card, and to its copy
      did('Duplicate card', () => {
        copy = duplicateCard(store, id)
      })
      const made = cardOf(copy)
      if (!made) return
      id = copy
      for (const row of rows.values()) row.el.remove()
      rows.clear()
      seen = {}
      addDraft = ''
      state.set({ openCardId: id })
      refresh()
      scroller().scrollTop = 0
      titleBtn.focus()
      const num = store.value(made, 'num')
      undoToast('Card duplicated. This is the copy' + (num === null ? '' : ', #' + num) + '.', 'card-duplicated')
    }

    /** "Archive" goes through the archive module, which also says "Undo" in a toast; then the dialog closes. */
    function archive() {
      if (!ctx.hooks.archiveCards || ctx.frozen()) return
      ctx.hooks.archiveCards([id])
      const card = cardOf(id)
      if (!card || store.value(card, 'archived') === true) shut()
    }

    function drawSide(card, list, frozen) {
      const can = (hook) => !frozen && !!ctx.hooks[hook]
      const archived = store.value(card, 'archived') === true
      actLabels.hidden = !can('labelPicker')
      actDue.hidden = !can('duePicker')
      actMove.hidden = !can('movePicker')
      actCopy.hidden = frozen || !list || store.value(list, 'archived') === true
      actArchive.hidden = !can('archiveCards') || archived
      side.hidden = [actLabels, actDue, actMove, actCopy, actArchive].every((el) => el.hidden)
      body.toggleAttribute('data-side', !side.hidden)
      banner.hidden = !archived
    }

    // ---- the foot: when it was made, completed, archived ----

    const foot = h('footer', { class: 'pf-dlg-foot', test: 'dialog-times' })

    function drawFoot(card) {
      const archived = store.value(card, 'archived') === true
      if (!moved('foot', [card.c, card.doneAt, card.archivedAt, archived])) return
      // A record's creation stamp starts with the time it was written (docs/FORMAT.md section 6). Time zero is
      // the stamp of the build's own seed records and says nothing.
      const made = typeof card.c === 'string' ? stampTime(card.c) : 0
      const times = [
        made > 0 && ['Created', made, 'dialog-created'],
        card.doneAt && ['Completed', Date.parse(card.doneAt), 'dialog-completed'],
        archived && card.archivedAt && ['Archived', Date.parse(card.archivedAt), 'dialog-archived-at'],
      ].filter((one) => one && Number.isFinite(one[1]))
      fill(foot, times.map(([word, ms, test]) => h('span', { test }, word + ' ', h('time', { datetime: new Date(ms).toISOString() }, when(ms)))))
      foot.hidden = !times.length
    }

    // ---- the whole dialog ----

    /** Close what is open inside the dialog: a title or an item being typed is saved, a description is kept as a draft. */
    function settleEdits() {
      endDrag(false)
      endTitle(true)
      for (const row of Array.from(rows.values())) endItem(row, true)
      endDesc(true)
      closeAdd(false)
    }

    /** Bring the dialog in line with the store. Cheap when nothing it shows has changed. */
    function refresh() {
      if (!alive || painting) return
      const card = cardOf(id)
      if (!card) {
        // Deleted, here or elsewhere. After an undo the board has said so already. A description that was being
        // typed is kept as a draft (closing does that): should the card come back, the text is offered again.
        const quiet = lastOrigin === 'undo' || lastOrigin === 'redo'
        shut()
        if (!quiet) layers.toast('The card you had open was deleted.', { key: 'card-gone' })
        return
      }
      const frozen = ctx.frozen()
      const found = store.get(store.value(card, 'list'))
      const list = found && found.type === 'list' ? found : null
      const active = body.contains(document.activeElement) ? document.activeElement : null
      const owner = active && active !== body ? active.closest('[data-id]') : null
      const trail = active && active.getAttribute('data-test') ? [owner && owner !== body ? owner.getAttribute('data-id') : null, active.getAttribute('data-test')] : null
      painting++
      try {
        drawHead(card, list, frozen)
        drawSide(card, list, frozen)
        drawMeta(card, frozen)
        drawDesc(card, frozen)
        drawChecks(frozen)
        drawFoot(card)
      } finally {
        painting--
      }
      // A control that had the focus and is gone or hidden now: the same control where there is one, else the dialog.
      const now = document.activeElement
      if (active && (now === document.body || !now || (now === active && !onScreen(active)))) {
        const again = trail && body.querySelector((trail[0] ? '[data-id="' + trail[0] + '"] ' : '') + '[data-test="' + trail[1] + '"]')
        const to = again && !again.disabled && onScreen(again) ? again : body
        to.focus({ preventScroll: true })
      }
    }

    function closing() {
      alive = false // from here on nothing is redrawn and no focus is moved
      settleEdits()
      if (offEscape) offEscape()
      offEscape = null
    }

    body.classList.add('pf-dlg')
    fill(body, head, banner, h('div', { class: 'pf-dlg-cols' }, h('div', { class: 'pf-dlg-main' }, meta, descSec, checkSec), side), foot)
    refresh()
    return { id: () => id, body, refresh, closing, shut }
  }

  /** After a dialog closed: when the focus ended up nowhere, give it to the card's tile, else to the canvas. */
  function focusBack(id) {
    const at = document.activeElement
    if (layers.modalOpen() || (at && at !== document.body && at.isConnected)) return
    const canvas = ctx.lists.el
    const tile = canvas.querySelector('.pf-card[data-id="' + id + '"]')
    if (tile && ctx.hooks.focusCard) ctx.hooks.focusCard(id)
    if (tile && document.activeElement !== tile) tile.focus()
    if (tile) return
    canvas.focus()
    const first = document.activeElement === canvas ? null : canvas.querySelector('.pf-card, button:not(:disabled)')
    if (first) first.focus({ preventScroll: true })
  }

  function openCard(cardId, fromEl) {
    if (!cardOf(cardId)) return
    if (open && open.id() === cardId) return
    if (open) open.shut()
    settle = null
    // The sheet gives the focus back to what had it when it opened: make that the tile the card was opened from.
    if (fromEl && fromEl.isConnected && typeof fromEl.focus === 'function') fromEl.focus({ preventScroll: true })
    let mine = null
    layers.sheet(
      (body, shut) => {
        mine = show(body, shut, cardId)
        open = mine
      },
      {
        test: 'card-dialog',
        kind: 'dialog',
        size: 'wide',
        label: 'Card',
        onClose: () => {
          if (!mine) return
          mine.closing()
          if (open === mine) open = null
          settle = mine.id()
          state.set({ openCardId: null })
          ctx.schedule()
        },
      },
    )
    if (open !== mine) return
    mine.body.parentNode.scrollTop = 0 // the sheet took the focus, and the browser scrolled its top edge to the window's
    state.set({ openCardId: cardId })
  }

  ctx.planfile.on('change', (event) => {
    lastOrigin = event.origin
  })
  ctx.onPaint(() => {
    if (open) return open.refresh()
    const id = settle
    settle = null
    if (id) focusBack(id)
  })
  ctx.hooks.openCard = openCard
}
