// The canvas's own writes (docs/BOARD.md rule 3): folding a list, and putting cards into a swimlane. Each is one
// labelled transaction. Pure apart from the store it is handed: it runs in Node.
//
// Swimlanes (docs/BOARD.md, "Where the extras meet"): a lanes part says which lanes there are, which lane a card is
// in, and how a card is put into another one. The canvas draws the rows; this file holds the part for labels and
// the arithmetic of a move that crosses rows: where a card lands in its list when it is dropped into a lane, and
// where Shift with an arrow takes it. The move itself is `moveCards` of actions.js, which the caller runs.

/**
 * "Collapse list" or "Expand list". → false when there was nothing to do: the list already is as asked, or it is
 * gone (deleted elsewhere while its header was still on screen). Throws what store.tx throws (E_READONLY).
 */
export function setListCollapsed(store, listId, collapsed) {
  const list = store.get(listId)
  const want = collapsed === true
  if (!list || list.type !== 'list' || (store.value(list, 'collapsed') === true) === want) return false
  const before = store.version
  store.tx(want ? 'Collapse list' : 'Expand list', (t) => t.update(listId, { collapsed: want }))
  return store.version !== before
}

// ---- swimlanes ----

/** The id of the lane of the cards that have no label. */
export const NO_LABEL = 'none'

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The lanes part `label`: one lane for each label, in the order of the labels, then "No label".
 *
 * A card with several labels is shown once, in the lane of its first label. The labels of a card are a set, and the
 * store keeps a set in the order of its ids, which is the order of the labels everywhere (the chips of a tile, the
 * label picker) and so the order of the lanes: the first label of a card is the topmost lane it could be in.
 *
 * `put(t, cardId, laneId)` gives the card the label of the lane in place of the one it was shown under. The card
 * must then be shown where it was put, so it also loses every other label that stands before that lane (it would be
 * shown there otherwise); its other labels, which stand after the lane, are kept. "No label" takes every label off.
 * The ids of deleted labels stay in the set, as actions-labels.js asks: undoing the deletion brings them back.
 *
 * `note(cardId, titles)`, when given, is called inside the transaction for every card a `put` changed, with the
 * titles of the labels the card lost besides the one it was shown under (as the lanes are titled; `[]` when it lost
 * no other): nobody saw those go, so the module that mounts the part says it (lists.js).
 */
export function labelLanes(store, { note = null } = {}) {
  const live = (id) => {
    const rec = store.get(id)
    return !!rec && rec.type === 'label'
  }
  const titleOf = (label) => store.value(label, 'name') || cap(String(store.value(label, 'color'))) + ' label'
  return {
    key: 'label',
    order: 10,
    title: 'Label',
    lanes() {
      const out = store.list('label').map((label) => ({ id: label.id, title: titleOf(label), color: store.value(label, 'color') }))
      out.push({ id: NO_LABEL, title: 'No label', color: null })
      return out
    },
    of(card) {
      for (const id of store.value(card, 'labels')) if (live(id)) return id
      return NO_LABEL
    },
    /** Inside the transaction `t`. → whether the card changed. */
    put(t, cardId, laneId) {
      const card = t.get(cardId)
      if (!card || card.type !== 'card') return false
      if (laneId !== NO_LABEL && !live(laneId)) return false
      const mine = store.value(card, 'labels')
      const shown = mine.find(live) // the label it is shown under: the first that is still there
      const next = mine.filter((id) => !live(id) || (laneId !== NO_LABEL && id !== shown && id > laneId))
      if (laneId !== NO_LABEL) next.push(laneId)
      next.sort()
      if (next.length === mine.length && next.every((id, i) => id === mine[i])) return false
      t.update(cardId, { labels: next })
      if (note) note(cardId, mine.filter((id) => live(id) && id !== shown && !next.includes(id)).map((id) => titleOf(store.get(id))))
      return true
    },
  }
}

/**
 * The lanes a part gives, as the canvas can draw them: `[{ id, title, color }]` with ids that are text and differ,
 * titles that are text; null when the part gives none. The last one is the lane of the cards that belong to no
 * other. (A part is another module's: what it hands over is not trusted to be well made.)
 */
export function cleanLanes(given) {
  if (!Array.isArray(given)) return null
  const out = []
  const seen = new Set()
  for (const lane of given) {
    if (!lane || typeof lane !== 'object' || (typeof lane.id !== 'string' && typeof lane.id !== 'number')) continue
    const id = String(lane.id)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, title: typeof lane.title === 'string' && lane.title.trim() ? lane.title : 'Untitled', color: typeof lane.color === 'string' && lane.color ? lane.color : null })
  }
  return out.length ? out : null
}

/** In `shown` ([{ id, lane }], the cards a list shows, in order): the id of the card that follows `id`, the cards in `skip` left out; null at the end. */
function following(shown, id, skip) {
  const at = shown.findIndex((card) => card.id === id)
  if (at < 0) return null
  for (let i = at + 1; i < shown.length; i++) if (!skip.has(shown[i].id)) return shown[i].id
  return null
}

/**
 * Where cards land in a list that is drawn in lanes, when they are dropped into the cell of one lane. `shown` is
 * what the list shows, in order: `[{ id, lane }]`. `next` is the card of that cell the gap stands in front of,
 * `prev` the one it stands behind (null: none; the cards that travel never count). `ids`: the cards that travel;
 * `own`: the one of them that was picked up, when it lies in this list already (else null).
 * → the id the cards go in front of, on the whole list (null: to its end). In front of the next card of the cell;
 *   at the end of the cell, right behind its last card, whatever cards of other lanes follow in the list; in a cell
 *   that shows no card, a card of this list keeps its place (the answer is its own id, as `moveCards` reads it: the
 *   others that travel gather there) and a card from another list goes to the end.
 */
export function laneDrop(shown, ids, next, prev, own) {
  const skip = new Set(ids)
  if (next && !skip.has(next)) return next
  if (prev && !skip.has(prev)) return following(shown, prev, skip)
  return own || null
}

/**
 * Where Shift+Up (`dy` -1) or Shift+Down (1) takes a card in a list drawn in lanes. `shown`: what the list shows, in
 * order, `[{ id, lane }]`; `open`: the ids of the lanes that are not folded, top to bottom.
 * → `{ lane, before }`: the lane the card ends in and the id it goes in front of, on the whole list (null: to its
 *   end; its own id: it keeps its place), or null when it is at the edge of the board (or is not shown, or lies in
 *   a folded lane, where it has no tile to move). Inside its lane the card changes places with its neighbour there.
 *   At the edge of its lane it goes into the next open lane that way: down, in front of the first card that lane
 *   shows in this list; up, behind the last one; into a cell that shows no card, it keeps its place in the list and
 *   only its lane changes.
 */
export function laneStep(shown, open, cardId, dy) {
  const card = shown.find((one) => one.id === cardId)
  if (!card || !open.includes(card.lane)) return null
  const skip = new Set([cardId])
  const mine = shown.filter((one) => one.lane === card.lane)
  const to = mine.findIndex((one) => one.id === cardId) + dy
  if (to >= 0 && to < mine.length) return { lane: card.lane, before: dy < 0 ? mine[to].id : following(shown, mine[to].id, skip) }
  const row = open.indexOf(card.lane) + dy
  if (row < 0 || row >= open.length) return null
  const theirs = shown.filter((one) => one.lane === open[row])
  if (!theirs.length) return { lane: open[row], before: cardId }
  return { lane: open[row], before: dy > 0 ? theirs[0].id : following(shown, theirs[theirs.length - 1].id, skip) }
}

/**
 * Where Shift+Left or Shift+Right takes a card into the next list, both drawn in lanes: the card keeps its lane and
 * its place in it. `from` and `to`: what the two lists show, `[{ id, lane }]`.
 * → the id it goes in front of in the list it enters, on the whole list (null: to its end; a lane that shows no
 *   card there takes it at the end of the list), or undefined when the card is not among `from`.
 */
export function laneSide(from, to, cardId) {
  const card = from.find((one) => one.id === cardId)
  if (!card) return undefined
  const place = from.filter((one) => one.lane === card.lane).findIndex((one) => one.id === cardId)
  const theirs = to.filter((one) => one.lane === card.lane)
  if (theirs[place]) return theirs[place].id
  return theirs.length ? following(to, theirs[theirs.length - 1].id, new Set([cardId])) : null
}

/**
 * What `moveCards` of actions.js is handed as `each` when the cards `ids` are moved into lane `laneId`: called for
 * every card inside the transaction of the move, it has the lanes part put into that lane each card that is not in
 * it yet. `of(card)` says which lane a card is in; `put(t, cardId, laneId)` is the part's.
 * → the function, or null when every card is in that lane already: the move is then a plain move, and makes no
 *   transaction at all when the cards already lie where they are put.
 */
export function lanePut(store, ids, laneId, { of, put }) {
  const off = new Set(
    ids.filter((id) => {
      const card = store.get(id)
      return !!card && card.type === 'card' && of(card) !== laneId
    }),
  )
  return off.size ? (t, id) => void (off.has(id) && put(t, id, laneId)) : null
}
