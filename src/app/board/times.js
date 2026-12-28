// What the timeline shows (docs/BOARD.md, "The timeline"): for every card where it has been and since when it is where
// it is, in groups, and the numbers above them. Pure, like model.js: the store and the time go in, plain objects come
// out, and nothing here writes.
//
// A list is one of three kinds, told from the board alone. `done`: it completes its cards. `todo`: the first list that
// does not, and those right behind it whose names say that nothing has begun ("Ideas", then "Up next"). `go`: every
// other one. A card that is marked done counts as done wherever it lies.
import { stampTime } from '../../core/clock.js'
import { boardsOf, cardsOf, dueInfo, listsOf, staysOf } from './model.js'

const DAY = 86400000
const WEEK = 7 * DAY
const WAITS = /^(to[ -]?dos?|backlog|ideas?|inbox|up next|next( up)?|later|some ?day|planned|ready|icebox|wish ?list|not started|open)$/i

/** The kind of every list of a board, archived ones too: a Map of id → 'todo', 'go' or 'done'. */
export function listKinds(store, boardId) {
  const out = new Map()
  const open = listsOf(store, boardId).filter((list) => store.value(list, 'doneRule') !== true)
  const begun = open.findIndex((list, i) => i > 0 && !WAITS.test(String(store.value(list, 'name')).trim()))
  const todo = new Set((begun < 0 ? open : open.slice(0, begun)).map((list) => list.id))
  for (const list of store.children(boardId, 'list')) out.set(list.id, store.value(list, 'doneRule') === true ? 'done' : todo.has(list.id) ? 'todo' : 'go')
  return out
}

/**
 * One card: `{ card, board, list, kind, since, made }`, times in ms. `since` is when it came into its list, or when it
 * was done. What the bar is made of is worked out for the rows that are drawn only: see partsOf.
 */
function rowOf(store, card, board, list, kinds) {
  const done = store.value(card, 'done') === true
  const stays = staysOf(store, card)
  const came = stays[stays.length - 1].start
  const marked = done ? Date.parse(store.value(card, 'doneAt') || '') : NaN
  return { card, board, list, kind: done ? 'done' : kinds.get(list.id), since: done && marked >= 0 ? marked : came, made: stampTime(card.c), stays, kinds }
}

/**
 * The bar of a row: `[{ kind, list, start, end, sure }]`, first to last. A stay in a list that completes its cards is
 * no part of it, nor is the time after the card was marked done. `kind` is 'none' for a list that is not known.
 */
export function partsOf(row, now) {
  const out = []
  for (const stay of row.stays) {
    const kind = row.kinds.get(stay.list) || 'none'
    if (kind === 'done') continue
    const end = stay.end !== null ? stay.end : row.kind === 'done' ? Math.max(stay.start, Math.min(row.since, now)) : Math.max(stay.start, now)
    if (end > stay.start) out.push({ kind, list: stay.list, start: stay.start, end, sure: stay.sure })
  }
  return out
}

// (cards of the same moment stay in the order they have on the board: a sort keeps it)
const longest = (a, b) => a.since - b.since
const latest = (a, b) => b.since - a.since

/**
 * The rows of one board, a group for each list on the canvas, or (`boardId` null) of every open board, a group for each
 * kind. → `[{ key, name, kind, rows }]`, without empty groups: what is being worked on, then what is to be done, then
 * what is done. In a group the card that has been there longest comes first; of the done ones the last to be finished.
 * Templates are patterns and not work: they are left out.
 */
export function timelineOf(store, boardId, filter, now) {
  const groups = []
  const all = { go: [], todo: [], done: [] }
  for (const board of boardId === null ? boardsOf(store) : [store.get(boardId)]) {
    if (!board) continue
    const kinds = listKinds(store, board.id)
    for (const list of listsOf(store, board.id)) {
      const rows = []
      for (const card of cardsOf(store, list.id, filter, now)) if (store.value(card, 'template') !== true) rows.push(rowOf(store, card, board, list, kinds))
      if (boardId === null) for (const row of rows) all[row.kind].push(row)
      else if (rows.length) groups.push({ key: list.id, name: store.value(list, 'name') || 'Untitled list', kind: kinds.get(list.id), rows })
    }
  }
  if (boardId === null) for (const [kind, name] of [['go', 'In progress'], ['todo', 'To do'], ['done', 'Done']]) if (all[kind].length) groups.push({ key: kind, name, kind, rows: all[kind] })
  for (const group of groups) group.rows.sort(group.kind === 'done' ? latest : longest)
  // the lists further along come first, and those that complete their cards last
  const rank = { go: 0, todo: 1, done: 2 }
  return groups.map((group, at) => ({ group, at })).sort((a, b) => rank[a.group.kind] - rank[b.group.kind] || (a.group.kind === 'go' ? b.at - a.at : a.at - b.at)).map((one) => one.group)
}

/**
 * The numbers above the timeline, from its groups: `{ go: { count, top }, todo: { count, top }, week: { count, half },
 * late: { count, next } }`. `top` is the row that has been there longest, or null. `week` counts what was done in the
 * last seven days, and half of it took no longer than `half` ms from new to done (null where nothing was timed: cards
 * that were done when they were made). `late` counts what is overdue; `next` is the due date that comes next.
 */
export function numbersOf(store, groups, now) {
  const out = { go: { count: 0, top: null }, todo: { count: 0, top: null }, week: { count: 0, half: null }, late: { count: 0, next: null } }
  const took = []
  for (const group of groups) {
    for (const row of group.rows) {
      if (row.kind === 'done') {
        if (now - row.since >= WEEK) continue
        out.week.count++
        if (row.since - row.made >= 1000) took.push(row.since - row.made)
        continue
      }
      const one = out[row.kind]
      one.count++
      if (!one.top || row.since < one.top.since) one.top = row
      const due = dueInfo(store.value(row.card, 'due'), false, now)
      if (due && due.state === 'overdue') out.late.count++
      else if (due && (!out.late.next || due.date < out.late.next)) out.late.next = due.date
    }
  }
  took.sort((a, b) => a - b)
  if (took.length) out.week.half = took[(took.length - 1) >> 1]
  return out
}

/** How many cards of each open board are not done, and how many of those are being worked on: `[{ board, open, go }]`. */
export function openCounts(store) {
  return boardsOf(store).map((board) => {
    const kinds = listKinds(store, board.id)
    const out = { board, open: 0, go: 0 }
    for (const list of listsOf(store, board.id)) {
      for (const card of cardsOf(store, list.id, null, 0)) {
        if (store.value(card, 'done') === true || store.value(card, 'template') === true || kinds.get(list.id) === 'done') continue
        out.open++
        if (kinds.get(list.id) === 'go') out.go++
      }
    }
    return out
  })
}

/**
 * What happened last on one board, or (`boardId` null) on every open one, newest first and at most `most`:
 * `[{ what: 'made' | 'moved' | 'done', card, list, at }]`. `list` is where a moved card went. A card that was moved and
 * done in one step is said once, as done. Archived cards and templates are left out.
 */
export function latestOf(store, boardId, most) {
  const out = []
  for (const board of boardId === null ? boardsOf(store) : [store.get(boardId)]) {
    if (!board) continue
    for (const list of listsOf(store, board.id)) {
      for (const card of cardsOf(store, list.id, null, 0)) {
        if (store.value(card, 'template') === true) continue
        out.push({ what: 'made', card, list, at: stampTime(card.c) })
        const done = store.value(card, 'done') === true ? Date.parse(store.value(card, 'doneAt') || '') : NaN
        if (done >= 0) out.push({ what: 'done', card, list, at: done })
        for (const move of store.list('move', { where: { card: card.id } })) {
          const at = stampTime(move.c)
          if (!(Math.abs(at - done) < 2000)) out.push({ what: 'moved', card, list: store.get(store.value(move, 'to'), { deleted: true }) || null, at })
        }
      }
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, most)
}

/** A length of time in a few characters: "4 min", "17 h", "2.7 days", "12 days", "8 weeks". */
export function spanWords(ms) {
  const min = Math.max(0, ms) / 60000
  if (min < 1) return 'now'
  if (min < 60) return Math.floor(min) + ' min'
  if (min < 36 * 60) return Math.floor(min / 60) + ' h'
  const days = min / 1440
  if (days < 9.95) return days.toFixed(1) + ' days'
  if (days < 60) return Math.floor(days) + ' days'
  if (days < 730) return Math.floor(days / 7) + ' weeks'
  return Math.floor(days / 365.25) + ' years'
}

/** The lengths of time that can be shown, in days. `all` reaches back to the first card. */
export const RANGES = Object.freeze({ day: 1, week: 7, month: 30, all: null })

/** From when to when the timeline shows: `{ from, to }` in ms. */
export function windowOf(range, groups, now) {
  const days = RANGES[range]
  if (days) return { from: now - days * DAY, to: now }
  let from = now - DAY
  for (const group of groups) for (const row of group.rows) if (row.stays[0].start < from) from = row.stays[0].start
  return { from: from - (now - from) * 0.02, to: now }
}

/**
 * The dates above the lines `ticks` of the window: `{ at, left, thin }`, `left` in percent. One too near to an end is left
 * out: at the right stands "Now". `thin` marks those that go where there is little room (timeline.css): then a date has
 * to be further from "Now" to keep clear of it, and every other one before it goes as well.
 */
export function datesOf({ from, to }, ticks) {
  const out = ticks.map((at) => ({ at, left: ((at - from) / (to - from)) * 100 })).filter(({ left }) => left >= 4 && left <= 88)
  const last = out.findLastIndex(({ left }) => left <= 78)
  return out.map((one, i) => ({ ...one, thin: i > last || (last - i) % 2 === 1 }))
}

/**
 * The upright lines: the moments between `from` and `to` that get one, oldest first, at midnight or every six hours of
 * the local day, or on the first of the month, so that there are about seven of them.
 */
export function ticksOf(from, to) {
  const days = (to - from) / DAY
  const out = []
  const d = new Date(to)
  d.setMinutes(0, 0, 0)
  if (days <= 2) {
    for (d.setHours(d.getHours() - (d.getHours() % 6)); d.getTime() > from; d.setHours(d.getHours() - 6)) out.push(d.getTime())
    return out.reverse()
  }
  d.setHours(0)
  if (days > 90) {
    const step = Math.max(1, Math.ceil(days / 30.44 / 8))
    d.setDate(1)
    for (; d.getTime() > from; d.setMonth(d.getMonth() - step)) out.push(d.getTime())
    return out.reverse()
  }
  const step = Math.max(1, Math.ceil(days / 8))
  for (; d.getTime() > from; d.setDate(d.getDate() - step)) out.push(d.getTime())
  return out.reverse()
}
