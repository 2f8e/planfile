// Interface state (docs/BOARD.md rule 8): which board is open, the filter, the theme. It is not content: it never
// goes through the store or into the file. It is remembered best-effort in localStorage under
// `planfile:ui:<docId>`, one entry per workspace, and everything works without it.
//
// A workspace that has no docId yet (a fresh file that was never changed) has nothing to be remembered under: its
// state lives in memory until the first change gives the workspace its id.

import { PALETTE_IDS, isPair } from './palette.js'

/** The themes a person can choose; `system` follows the device. */
export const THEMES = Object.freeze(['system', 'light', 'dark'])
/** The two looks of the board, and the two ways to look at it. The first of each is what a new browser has. */
export const LOOKS = Object.freeze(['classic', 'panels'])
export const VIEWS = Object.freeze(['board', 'timeline'])

const DEFAULTS = Object.freeze({ boardId: null, filter: null, openCardId: null, theme: 'system', look: 'classic', palette: 'standard', own: null, view: 'board', scope: null, range: 'week' })
const VOLATILE = ['openCardId'] // never remembered: a reload starts with no card open
const PREFIX = 'planfile:ui:'

/** window.localStorage, or null where the browser refuses it. */
export function browserStorage() {
  try {
    return window.localStorage || null
  } catch (err) {
    return null
  }
}

/**
 * The interface state of one page. `storage` is localStorage or anything with getItem and setItem, or null.
 * → { get(key), set(patch), subscribe(fn), use(docId) }
 *   get(key)       the value: `boardId`, `filter`, `openCardId`, `theme`, `look`, `palette` (an id of
 *                  palette.js), `own` ({ board, accent }, the two colours a person picked, or null), `view`, `scope` ('all': the timeline is
 *                  of every board), `range` (how far back the timeline goes), or any key a module has set
 *   set(patch)     change keys; listeners hear about it once, and only when a value really changed
 *   subscribe(fn)  fn(changedKeys) after every change; returns a function that ends the subscription
 *   use(docId)     follow a workspace: load what is remembered for it; when nothing is, keep the state as it is
 *                  and remember that. null: keep in memory only. Listeners hear about the keys that changed.
 */
export function createState(storage) {
  let values = { ...DEFAULTS }
  let docId = null
  const listeners = new Set()

  function read(id) {
    if (!storage || !id) return null
    try {
      const found = JSON.parse(storage.getItem(PREFIX + id))
      return found && typeof found === 'object' && !Array.isArray(found) ? found : null
    } catch (err) {
      return null
    }
  }

  function save() {
    if (!storage || !docId) return
    const kept = {}
    for (const key of Object.keys(values)) if (!VOLATILE.includes(key)) kept[key] = values[key]
    try {
      storage.setItem(PREFIX + docId, JSON.stringify(kept))
    } catch (err) {
      // storage is full or switched off: the state stays in memory
    }
  }

  function apply(next) {
    const changed = Object.keys(next).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(values[key]))
    if (!changed.length) return changed
    values = { ...values, ...next }
    if (!THEMES.includes(values.theme)) values.theme = DEFAULTS.theme
    if (!LOOKS.includes(values.look)) values.look = DEFAULTS.look
    if (!PALETTE_IDS.includes(values.palette)) values.palette = DEFAULTS.palette
    if (!isPair(values.own)) values.own = null
    if (values.palette === 'own' && !values.own) values.palette = DEFAULTS.palette
    if (!VIEWS.includes(values.view)) values.view = DEFAULTS.view
    for (const fn of Array.from(listeners)) {
      try {
        fn(changed)
      } catch (err) {
        console.warn('Planfile: an interface-state listener threw', err)
      }
    }
    return changed
  }

  return {
    get: (key) => values[key],
    set(patch) {
      if (apply(patch).length) save()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    use(id) {
      if (id === docId) return
      docId = id || null
      const found = read(docId)
      if (found) apply({ ...DEFAULTS, ...found, openCardId: values.openCardId })
      else if (Object.keys(values).some((key) => values[key] !== DEFAULTS[key])) save() // nothing to remember yet: write nothing
    },
  }
}
