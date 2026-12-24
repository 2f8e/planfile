// The canvas's own write (docs/BOARD.md rule 3): folding a list. `list.collapsed` is content, so it goes through the
// store as one labelled transaction. Pure apart from the store it is handed: it runs in Node.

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
