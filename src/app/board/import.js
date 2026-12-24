// Import of boards made with the offidia kanban plugin (plugins/kanban/main.js, data version 1). No DOM.
//   parsePluginBoards(text)            the boards in a pasted board, a list of boards, or an offidia file
//   planImport(board, options)         the records one board becomes, every value already valid for the registry
//   applyImport(store, plan, options)  one transaction, "Import board", that creates them: one undo takes it back
// The plugin keeps a whole board as one JSON object, the data of one block of an offidia document:
//   { v: 1, labels: [{ id, name, color }], lists: [{ id, name, limit, done, collapsed, cards: [card] }],
//     archive: [card + { at, from }], purge: 0 | 30 | 90 | 365, seq }
//   card: { id, title, desc, labels: [label id], due: 'YYYY-MM-DD', done, checklist: [{ id, text, done }], n, created, doneAt }
// Times are whole seconds. What is stored leaves out every empty field ('' false 0 []), and the reading here puts
// them back the way the plugin's own loader does, but without its size limits and without dropping anything unsaid.
import { COLORS, TEXT_MAX, fieldDef, normaliseValue } from '../../core/registry.js'

const PLUGIN_ID = 'kanban'
const TX_LABEL = 'Import board'
const DEFAULT_NAME = 'Imported board'
const UNTITLED = 'Untitled' // the plugin's own word for a card without a title
const RESTORED = 'Restored' // the plugin's own name for the list it makes when a board has none left
const DAY_MS = 86400000
const MAX_SECONDS = 253402300799 // 9999-12-31T23:59:59Z, the last moment an instant can name
const PLUGIN_ID_RE = /^[\w-]{1,40}$/ // what the plugin takes for an id
const PLUGIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/ // what the plugin takes for a due date
const PLUGIN_NAME_MAX = 120 // the plugin compares list names cut to this length
const PURGE_DAYS = [30, 90, 365]

// Where an offidia file keeps its document, and how a Planfile file is told apart. The closing tag and the
// Planfile marker are written in two pieces: neither may appear whole in a module.
const DOC_ATTR = ' id="offidia' + '-doc"' // in two halves: a built Planfile file must not carry the marker itself
const BLOCK_END = '</scr' + 'ipt>'
const PLANFILE_ATTR = ' id="planfile' + '-data"'

const KEYS = {
  board: new Set(['v', 'labels', 'lists', 'archive', 'purge', 'seq']),
  label: new Set(['id', 'name', 'color']),
  list: new Set(['id', 'name', 'limit', 'done', 'collapsed', 'cards']),
  card: new Set(['id', 'title', 'desc', 'labels', 'due', 'done', 'checklist', 'n', 'created', 'doneAt']),
  archived: new Set(['id', 'title', 'desc', 'labels', 'due', 'done', 'checklist', 'n', 'created', 'doneAt', 'at', 'from']),
  item: new Set(['id', 'text', 'done']),
}

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)
const listOf = (v) => (Array.isArray(v) ? v : [])
const present = (v) => v !== undefined && v !== null && v !== '' && v !== false && v !== 0
const int = (v) => (Number.isInteger(v) && v > 0 ? v : 0) // the plugin's reading of a count, a number or a time
const quote = (s) => '\u201c' + s + '\u201d'
const clip = (s, max) => (s.length > max ? cut(s, max) + '\u2026' : s) // cut(): never half of a surrogate pair
const messageOf = (err) => clip(String((err && err.message) || err), 200)

/** At most `max` UTF-16 units, and never half of a surrogate pair. */
function cut(s, max) {
  if (s.length <= max) return s
  const last = s.charCodeAt(max - 1)
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max)
}

/** `n` of something, in words: count(1, 'card') is "1 card", count(3, 'entry', 'entries') is "3 entries". */
function count(n, one, many) {
  return n + ' ' + (n === 1 ? one : many === undefined ? one + 's' : many)
}

/** Findings by kind, each with a count and a few samples: 10,000 damaged cards give one line, not 10,000. */
function makeNotes() {
  const kinds = new Map()
  return {
    kinds,
    add(kind, sample) {
      let k = kinds.get(kind)
      if (k === undefined) kinds.set(kind, (k = { n: 0, samples: new Set() }))
      k.n++
      if (sample !== undefined && k.samples.size < 4) k.samples.add(quote(clip(String(sample), 40)))
    },
  }
}

/** The samples of a finding as text: at most three, and a mark when there were more. */
function sampled(k) {
  const all = Array.from(k.samples)
  return all.slice(0, 3).join(', ') + (all.length > 3 ? ' and more' : '')
}

/** One finding as a sentence for a person. `kind` is `name` or `name|argument`. */
function sentence(kind, k, ctx) {
  const bar = kind.indexOf('|')
  const name = bar < 0 ? kind : kind.slice(0, bar)
  const arg = bar < 0 ? '' : kind.slice(bar + 1)
  const n = k.n
  const was = n === 1 ? 'was' : 'were'
  switch (name) {
    case 'no-board':
      return 'This is not a board of the kanban plugin, so there is nothing in it to import.'
    case 'version':
      return 'The board is marked as version ' + sampled(k) + ' of the plugin\u2019s format. It was read as version 1, the only one this import knows.'
    case 'unknown':
      return 'Fields of ' + arg + ' that this import does not know were left out: ' + sampled(k) + '.'
    case 'bad-list':
      return quote(arg) + ' was not a list in ' + count(n, 'place') + ' and was read as empty.'
    case 'junk':
      return count(n, 'entry', 'entries') + ' in ' + quote(arg) + ' ' + was + ' not what belongs there and ' + was + ' left out.'
    case 'not-text':
      return count(n, arg) + ' that ' + was + ' not text ' + was + ' read as empty.'
    case 'cut': {
      const colon = arg.lastIndexOf(':')
      return count(n, arg.slice(0, colon)) + ' ' + was + ' longer than ' + arg.slice(colon + 1) + ' characters and ' + was + ' cut.'
    }
    case 'no-title':
      return count(n, 'card') + ' without a title ' + (n === 1 ? 'is' : 'are') + ' named ' + quote(UNTITLED) + '.'
    case 'empty-item':
      return count(n, 'checklist item') + ' without text ' + was + ' left out.'
    case 'color':
      return count(n, 'label') + ' had a colour Planfile does not have (' + sampled(k) + ') and ' + (n === 1 ? 'is' : 'are') + ' gray, as the plugin showed ' + (n === 1 ? 'it' : 'them') + '.'
    case 'label-same':
      return count(n, 'label') + ' had the same name and colour as another label of the board and ' + was + ' merged into it.'
    case 'label-ref':
      return count(n, 'label') + ' on cards pointed to no label of the board and ' + was + ' left out.'
    case 'bad-due':
      return count(n, 'due date') + ' ' + was + ' not a real date (' + sampled(k) + ') and ' + was + ' left out.'
    case 'bad-time':
      return count(n, arg) + ' could not be read as a time and ' + was + ' left out.'
    case 'done-at-open':
      return count(n, 'completion time') + ' on cards that are not complete ' + was + ' left out.'
    case 'bad-limit':
      return count(n, 'card limit') + ' ' + was + ' not a whole number above 0 and ' + was + ' left out.'
    case 'created':
      return 'The creation date of ' + count(n, 'card') + ' is not kept: Planfile dates a card from the moment its record is made, and that is the import.'
    case 'purge':
      return 'The plugin deleted this board\u2019s archived cards after ' + arg + ' days. Planfile has one clean-up setting for the whole workspace, and the import leaves it as it is.'
    case 'bad-purge':
      return 'The board\u2019s clean-up setting (' + sampled(k) + ') is not one the plugin offers. The plugin read it as "never".'
    case 'archive-list':
      return 'The board has no lists, so a list named ' + sampled(k) + ' was made to hold its archived cards.'
    case 'archive-first':
      return count(n, 'archived card') + ' came from a list that is gone' + (k.samples.size > 0 ? ' (' + sampled(k) + ')' : '') + '. ' + (n === 1 ? 'It is' : 'They are') + ' attached to the first list' + (ctx.firstList === '' ? '' : ', ' + quote(ctx.firstList) + ',') + ' where the plugin would have restored ' + (n === 1 ? 'it' : 'them') + '.'
    default:
      return kind + ' (' + n + ')'
  }
}

/** The plugin's reading of a text value: text as it is, a number or true/false as text, nothing else. */
function textOf(v, notes, what) {
  if (typeof v === 'string') return v
  if (v === undefined || v === null) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  notes.add('not-text|' + what)
  return ''
}

/**
 * A text the registry takes for `type.field`, or null for "no value". A `string` field is trimmed first, as
 * the registry trims it, so that only a text really over the field's limit is cut (with a note). The value
 * that comes back is the registry's own reading of it: trimmed again where the cut ended in a space.
 */
function fit(type, field, value, notes, what) {
  const def = fieldDef(type, field)
  const max = def.kind === 'text' ? TEXT_MAX : def.max
  let v = def.kind === 'string' ? value.trim() : value
  if (v.length > max) {
    v = cut(v, max)
    notes.add('cut|' + what + ':' + max)
  }
  const res = normaliseValue(def, v)
  return res.ok ? res.value : null
}

/** Whole seconds since 1970 as an instant, or null. `what` names the value in a note when it cannot be one. */
function instantOf(v, notes, what) {
  const seconds = int(v)
  if (seconds > 0 && seconds <= MAX_SECONDS) return new Date(seconds * 1000).toISOString()
  if (present(v)) notes.add('bad-time|' + what)
  return null
}

function unknownKeys(obj, known, notes, what) {
  for (const key of Object.keys(obj)) if (!known.has(key)) notes.add('unknown|' + what, key)
}

/** A value that should be a list: the list, or an empty one with a note when something else is there. */
function listIn(v, notes, what) {
  if (Array.isArray(v)) return v
  if (present(v)) notes.add('bad-list|' + what)
  return []
}

/** Label identity: two labels with the same name and colour are one label. A colour holds no line break. */
const labelKey = (name, color) => color + '\n' + (name || '')

function emptyPlan(name, warnings) {
  return { board: { name }, labels: [], lists: [], cards: [], checks: [], warnings, fromStore: 0, counts: { lists: 0, cards: 0, checks: 0, labels: 0, archived: 0 }, cleanupDays: 0 }
}

/** The board name to use: `wanted` when it holds text, else the name the board came with, else a default. */
function boardName(wanted, came, notes) {
  for (const v of [wanted, came]) {
    if (typeof v !== 'string') continue
    const name = fit('board', 'name', v, notes, 'board name')
    if (name !== null) return name
  }
  return DEFAULT_NAME
}

/**
 * What one plugin board becomes. `pluginBoard` is an entry of parsePluginBoards().boards, `{ name, data }`, or
 * the board object itself. Options: `name` (the board's name), `store` (adds what this workspace has to say:
 * a board of the same name, new card numbers, the clean-up setting) and `now` (ms, for the clean-up check).
 *
 * Returns { board: { name }, labels, lists, cards, checks, warnings, fromStore, counts, cleanupDays }:
 *   labels  { name?, color }                       unique by name and colour
 *   lists   { name?, wip?, doneRule?, collapsed? }  in board order
 *   cards   { listIndex, labelIndexes, title, desc?, due?, done?, doneAt?, archived?, archivedAt?, oldNum, rank }
 *           the cards on the board list by list, then the archived ones; `rank` (1…) is the place of the card
 *           by its old number `oldNum`, and is what its new number follows
 *   checks  { cardIndex, text, done? }              in checklist order
 * Indexes point into the plan's own arrays. A field that is absent has no value. Never throws.
 */
export function planImport(pluginBoard, options) {
  const opts = isObject(options) ? options : {}
  try {
    return makePlan(pluginBoard, opts)
  } catch (err) {
    return emptyPlan(DEFAULT_NAME, ['The board could not be read: ' + messageOf(err)])
  }
}

function makePlan(pluginBoard, opts) {
  const notes = makeNotes()
  const entry = isObject(pluginBoard) ? pluginBoard : {}
  const wrapped = isObject(entry.data) && !Array.isArray(entry.lists)
  const d = wrapped ? entry.data : entry
  if (!isObject(pluginBoard)) notes.add('no-board')
  unknownKeys(d, KEYS.board, notes, 'the board')
  if (d.v !== undefined && d.v !== 1) notes.add('version', typeof d.v === 'number' || typeof d.v === 'string' ? d.v : typeof d.v)

  const plan = emptyPlan(boardName(opts.name, wrapped ? entry.name : undefined, notes), [])
  const { labels, lists, cards, checks } = plan

  // Labels. A card names a label by its plugin id; an id the plugin would not take names nothing.
  const labelAt = new Map()
  const labelByKey = new Map()
  for (const l of listIn(d.labels, notes, 'labels')) {
    if (!isObject(l)) {
      notes.add('junk|labels')
      continue
    }
    unknownKeys(l, KEYS.label, notes, 'labels')
    const name = fit('label', 'name', textOf(l.name, notes, 'label name'), notes, 'label name')
    let color = 'gray'
    if (typeof l.color === 'string' && COLORS.includes(l.color)) color = l.color
    else if (present(l.color)) notes.add('color', typeof l.color === 'string' ? l.color : typeof l.color)
    const key = labelKey(name, color)
    let at = labelByKey.get(key)
    if (at === undefined) {
      at = labels.length
      labels.push(name === null ? { color } : { name, color })
      labelByKey.set(key, at)
    } else notes.add('label-same')
    if (typeof l.id === 'string' && PLUGIN_ID_RE.test(l.id) && !labelAt.has(l.id)) labelAt.set(l.id, at)
  }

  /** One card of a list or of the archive → plan.cards and plan.checks. Returns the card, or null for junk. */
  const readCard = (c, listIndex, where) => {
    if (!isObject(c)) {
      notes.add('junk|' + where)
      return null
    }
    const archived = where === 'archive'
    unknownKeys(c, archived ? KEYS.archived : KEYS.card, notes, archived ? 'archived cards' : 'cards')
    const card = { listIndex, labelIndexes: [], title: UNTITLED }
    const title = fit('card', 'title', textOf(c.title, notes, 'card title'), notes, 'card title')
    if (title === null) notes.add('no-title')
    else card.title = title
    const desc = fit('card', 'desc', textOf(c.desc, notes, 'description'), notes, 'description')
    if (desc !== null) card.desc = desc
    const mine = new Set()
    for (const id of listIn(c.labels, notes, 'labels of a card')) {
      const at = typeof id === 'string' ? labelAt.get(id) : undefined
      if (at === undefined) notes.add('label-ref')
      else mine.add(at)
    }
    card.labelIndexes = Array.from(mine)
    if (present(c.due)) {
      if (typeof c.due === 'string' && PLUGIN_DATE_RE.test(c.due) && normaliseValue(fieldDef('card', 'due'), c.due).ok) card.due = c.due
      else notes.add('bad-due', typeof c.due === 'string' ? c.due : typeof c.due)
    }
    if (c.done) card.done = true
    const doneAt = instantOf(c.doneAt, notes, 'completion time')
    if (doneAt !== null) {
      if (card.done) card.doneAt = doneAt
      else notes.add('done-at-open')
    }
    if (int(c.created) > 0) notes.add('created')
    card.oldNum = int(c.n)
    card.rank = 0
    const cardIndex = cards.length
    cards.push(card)
    for (const i of listIn(c.checklist, notes, 'checklist')) {
      if (!isObject(i)) {
        notes.add('junk|checklist')
        continue
      }
      unknownKeys(i, KEYS.item, notes, 'checklist items')
      const text = fit('check', 'text', textOf(i.text, notes, 'checklist item'), notes, 'checklist item')
      if (text === null) {
        notes.add('empty-item')
        continue
      }
      checks.push(i.done ? { cardIndex, text, done: true } : { cardIndex, text })
    }
    return card
  }

  // Lists and their cards, in board order. The plugin knows a list by its name when it restores a card.
  const listByName = new Map()
  for (const l of listIn(d.lists, notes, 'lists')) {
    if (!isObject(l)) {
      notes.add('junk|lists')
      continue
    }
    unknownKeys(l, KEYS.list, notes, 'lists')
    const raw = textOf(l.name, notes, 'list name')
    const list = {}
    const name = fit('list', 'name', raw, notes, 'list name')
    if (name !== null) list.name = name
    if (int(l.limit) > 0) list.wip = Math.min(l.limit, 999)
    else if (present(l.limit)) notes.add('bad-limit')
    if (l.done) list.doneRule = true
    if (l.collapsed) list.collapsed = true
    const listIndex = lists.length
    lists.push(list)
    const known = raw.slice(0, PLUGIN_NAME_MAX)
    if (!listByName.has(known)) listByName.set(known, listIndex)
    for (const c of listIn(l.cards, notes, 'cards')) readCard(c, listIndex, 'cards')
  }
  const onBoard = cards.length

  // The archive. An archived card remembers only the name its list had (`from`). The plugin restores it to
  // the first list of that name, else to the first list, else to a new list of that name: so does the import.
  for (const c of listIn(d.archive, notes, 'archive')) {
    const card = readCard(c, 0, 'archive')
    if (card === null) continue
    card.archived = true
    const at = instantOf(c.at, notes, 'archive time')
    if (at !== null) card.archivedAt = at
    const from = textOf(c.from, notes, 'archive list name').slice(0, PLUGIN_NAME_MAX)
    let listIndex = listByName.get(from)
    if (listIndex === undefined) {
      if (lists.length === 0) {
        const name = fit('list', 'name', from, notes, 'list name') || RESTORED
        lists.push({ name })
        listByName.set(from, 0)
        notes.add('archive-list', name)
      } else notes.add('archive-first', from.trim() === '' ? undefined : from.trim())
      listIndex = 0
    }
    card.listIndex = listIndex
  }

  // Numbers, as the plugin's loader settles them: a card without one takes the next free number, in board
  // order. `rank` is the card's place by that number; cards that share a number keep their board order.
  let seq = int(d.seq)
  for (const card of cards) if (card.oldNum > seq) seq = card.oldNum
  for (const card of cards) if (card.oldNum === 0) card.oldNum = ++seq
  const order = cards.map((card, i) => i).sort((a, b) => cards[a].oldNum - cards[b].oldNum || a - b)
  for (let r = 0; r < order.length; r++) cards[order[r]].rank = r + 1

  if (PURGE_DAYS.includes(d.purge)) {
    plan.cleanupDays = d.purge
    notes.add('purge|' + d.purge)
  } else if (present(d.purge)) notes.add('bad-purge', typeof d.purge === 'number' || typeof d.purge === 'string' ? d.purge : typeof d.purge)

  plan.counts = { lists: lists.length, cards: onBoard, checks: checks.length, labels: labels.length, archived: cards.length - onBoard }
  const ctx = { firstList: lists.length > 0 && lists[0].name !== undefined ? lists[0].name : '' }
  for (const [kind, k] of notes.kinds) plan.warnings.push(sentence(kind, k, ctx))
  if (isObject(opts.store)) {
    let more = []
    try {
      more = storeWarnings(opts.store, plan, plan.board.name, opts.now)
    } catch (err) {
      more = [] // not a store: the plan stands without what a workspace would add
    }
    for (const line of more) plan.warnings.push(line)
    plan.fromStore = more.length
  }
  return plan
}

/** The largest card number this workspace has handed out: its counter, or a larger number a card holds. */
function numberBase(store) {
  const ws = store.get('ws')
  let base = int(ws ? store.value(ws, 'cardSeq') : 0)
  for (const card of store.list('card', { deleted: true, orphans: true })) if (int(card.num) > base) base = card.num
  return base
}

/** The cards' ranks, when every card has its own whole rank above 0; else their places in the plan. */
function ranksOf(cards) {
  const seen = new Set()
  for (const card of cards) {
    const rank = isObject(card) ? card.rank : 0
    if (int(rank) === 0 || seen.has(rank)) return cards.map((c, i) => i + 1)
    seen.add(rank)
  }
  return cards.map((card) => card.rank)
}

/** What this workspace adds to a plan's warnings: a board of that name, new numbers, the clean-up setting. */
function storeWarnings(store, plan, name, now) {
  const out = []
  if (store.list('board').some((b) => store.value(b, 'name') === name)) {
    out.push('A board named ' + quote(name) + ' is already in this workspace. An imported board has nothing that ties it to an earlier import, so importing makes one more board next to it.')
  }
  const cards = listOf(plan.cards)
  if (cards.length > 0) {
    const base = numberBase(store)
    const ranks = ranksOf(cards)
    let low = Infinity
    let high = 0
    let same = true
    for (let i = 0; i < cards.length; i++) {
      const old = isObject(cards[i]) ? int(cards[i].oldNum) : 0
      if (old !== base + ranks[i]) same = false
      if (old > 0 && old < low) low = old
      if (old > high) high = old
    }
    if (!same) {
      if (cards.length === 1) out.push('The card gets a new number, #' + (base + 1) + (high > 0 ? ' (it was #' + high + ')' : '') + '. The old number is not kept: a card has room for one number.')
      else out.push('The cards get new numbers, #' + (base + 1) + ' to #' + (base + cards.length) + ', in the order of their old ones' + (high > 0 ? ' (#' + low + ' to #' + high + ')' : '') + '. The old numbers are not kept: a card has room for one number.')
    }
  }
  const ws = store.get('ws')
  const settings = ws ? store.value(ws, 'settings') : null
  const days = isObject(settings) && typeof settings.archiveDays === 'number' && Number.isFinite(settings.archiveDays) && settings.archiveDays > 0 ? settings.archiveDays : 0
  if (days > 0) {
    const limit = (typeof now === 'number' && Number.isFinite(now) ? now : Date.now()) - days * DAY_MS
    let old = 0
    for (const card of cards) if (isObject(card) && card.archived === true && typeof card.archivedAt === 'string' && Date.parse(card.archivedAt) < limit) old++
    if (old > 0) {
      out.push('This workspace deletes cards ' + count(days, 'day') + ' after they were archived. ' + count(old, 'archived card') + ' of this board ' + (old === 1 ? 'is' : 'are') + ' older than that and will be deleted at the next clean-up, which can be the next save.')
    }
  }
  return out
}

/**
 * Create the planned records in ONE transaction labelled "Import board". Options: `name` (overrides the plan's
 * board name), `now` (ms, for the clean-up warning).
 * - An existing label with the same name and colour is used instead of a new one.
 * - Cards are created in the plan's order (so lists keep their order of cards, archived cards last) and each
 *   gets the number `base + rank`, where `base` is the largest number the workspace has handed out.
 * Returns { boardId, counts: { lists, cards, checks, labels, archived, labelsReused }, numbers, warnings }.
 * `cards` counts the cards on the board, `archived` the archived ones, `labels` the labels that were created;
 * `numbers` is `{ first, last }` or null without cards. Throws what `store.tx` throws: E_READONLY for a
 * read-only store, and an error of the store's for a plan that planImport did not make. Nothing has changed then.
 */
export function applyImport(store, plan, options) {
  const opts = isObject(options) ? options : {}
  const p = isObject(plan) ? plan : {}
  const labels = listOf(p.labels)
  const lists = listOf(p.lists)
  const cards = listOf(p.cards)
  const checks = listOf(p.checks)
  const quiet = makeNotes()
  const name = boardName(opts.name, isObject(p.board) ? p.board.name : undefined, quiet)
  const all = listOf(p.warnings)
  const warnings = all.slice(0, all.length - Math.min(int(p.fromStore), all.length)).concat(storeWarnings(store, p, name, opts.now))

  const have = new Map()
  for (const l of store.list('label')) {
    const key = labelKey(store.value(l, 'name'), store.value(l, 'color'))
    if (!have.has(key)) have.set(key, l.id)
  }
  const base = numberBase(store)
  const ranks = ranksOf(cards)
  let made = 0
  let archived = 0

  const boardId = store.tx(TX_LABEL, (t) => {
    const board = t.create('board', { name })
    const labelIds = labels.map((l) => {
      const key = labelKey(l.name, l.color)
      let id = have.get(key)
      if (id === undefined) {
        id = t.create('label', { name: l.name, color: l.color })
        have.set(key, id)
        made++
      }
      return id
    })
    const listIds = lists.map((l) => t.create('list', { board, name: l.name, wip: l.wip, doneRule: l.doneRule, collapsed: l.collapsed }))
    const cardIds = cards.map((c, i) => {
      if (c.archived === true) archived++
      return t.create('card', {
        list: listIds[c.listIndex], title: c.title, desc: c.desc, due: c.due, done: c.done, doneAt: c.doneAt,
        archived: c.archived, archivedAt: c.archivedAt, num: base + ranks[i],
        labels: listOf(c.labelIndexes).length > 0 ? c.labelIndexes.map((at) => labelIds[at]) : undefined,
      })
    })
    for (const k of checks) t.create('check', { card: cardIds[k.cardIndex], text: k.text, done: k.done })
    return board
  })

  return {
    boardId,
    counts: { lists: lists.length, cards: cards.length - archived, checks: checks.length, labels: made, archived, labelsReused: labels.length - made },
    numbers: cards.length > 0 ? { first: base + 1, last: base + cards.length } : null,
    warnings,
  }
}

// ---- finding the boards in a text ----

/** A board is known by its lists (the plugin always writes them) or, failing that, by its archive. */
const looksLikeBoard = (d) => isObject(d) && (Array.isArray(d.lists) || Array.isArray(d.archive))
const isKanbanView = (v) => isObject(v) && v.type === 'plugin' && v.plugin === PLUGIN_ID
const titleOf = (page) => (typeof page.title === 'string' && page.title.trim() !== '' ? page.title.trim() : UNTITLED)

/** Every kanban board of an offidia document: `{ format: 'offidia/notes', pages: [{ title, blocks: [block] }] }`. */
function scanDocument(doc, opts, out) {
  if (!Array.isArray(doc.pages)) {
    out.problems.push('This offidia document has no pages, so there is no board in it.')
    return
  }
  const found = { page: 0, trash: 0, template: 0 }
  const views = []
  let empty = 0
  /** The kanban blocks of one page. A plugin block is { type: 'plugin', plugin: 'kanban', kind, data, snap?, full? }. */
  const scanPage = (page, where) => {
    if (!isObject(page)) return
    const title = titleOf(page)
    let nth = 0
    for (const b of listOf(page.blocks)) {
      if (!isObject(b)) continue
      if (b.type === 'plugin' && b.plugin === PLUGIN_ID) {
        if (!looksLikeBoard(b.data)) {
          empty++
          continue
        }
        found[where]++
        nth++
        if (where === 'page' || opts.all === true) out.boards.push({ name: nth === 1 ? title : title + ' (' + nth + ')', data: b.data, where, kind: b.full === true ? 'page' : 'inline' })
      } else if (b.type === 'database') {
        for (const v of listOf(b.views)) if (isKanbanView(v)) views.push(title)
      }
    }
    if (isObject(page.db)) for (const v of listOf(page.db.views)) if (isKanbanView(v)) views.push(title)
  }
  for (const page of doc.pages) scanPage(page, 'page')
  for (const entry of listOf(doc.trash)) for (const page of listOf(isObject(entry) ? entry.pages : null)) scanPage(page, 'trash')
  for (const entry of listOf(doc.templates)) for (const page of listOf(isObject(entry) ? entry.pages : null)) scanPage(page, 'template')
  let older = 0
  for (const entry of listOf(doc.history)) {
    for (const b of listOf(isObject(entry) ? entry.blocks : null)) if (isObject(b) && b.type === 'plugin' && b.plugin === PLUGIN_ID) older++
  }

  if (empty > 0) out.problems.push(count(empty, 'kanban block') + ' in the document ' + (empty === 1 ? 'holds' : 'hold') + ' no board data (the plugin shows its empty starting board there) and ' + (empty === 1 ? 'was' : 'were') + ' not listed.')
  if (opts.all !== true) {
    if (found.trash > 0) out.problems.push(count(found.trash, 'board') + ' on pages in the offidia trash ' + (found.trash === 1 ? 'was' : 'were') + ' not listed. Restore the page in offidia and import the file again to bring ' + (found.trash === 1 ? 'it' : 'them') + ' over.')
    if (found.template > 0) out.problems.push(count(found.template, 'board') + ' in offidia page templates ' + (found.template === 1 ? 'was' : 'were') + ' not listed.')
  }
  if (older > 0) out.problems.push(count(older, 'earlier version') + ' of boards in the offidia page history ' + (older === 1 ? 'was' : 'were') + ' not listed: only the boards as they are now are read.')
  if (views.length > 0) {
    const names = Array.from(new Set(views))
    out.problems.push(count(views.length, 'Kanban view') + ' of a database (' + names.slice(0, 3).map((s) => quote(clip(s, 40))).join(', ') + (names.length > 3 ? ' and more' : '') + ') cannot be imported: there the cards are rows of an offidia database, not a board the plugin stored.')
  }
  if (found.page + found.trash + found.template + empty + views.length === 0) {
    out.problems.push('No kanban board was found in this offidia document (' + count(doc.pages.length, 'page') + ' looked at).')
  }
}

/** One parsed JSON value: a board, a wrapped board, a plugin block, an offidia document, or something else. */
function classify(v, what, opts, out) {
  if (!isObject(v)) {
    out.problems.push(what + ' is not a board of the kanban plugin (it is ' + (v === null ? 'empty' : Array.isArray(v) ? 'a list' : 'a ' + typeof v) + ').')
    return
  }
  if (v.format === 'offidia/encrypted') {
    out.problems.push('This offidia document is locked with a password and cannot be read. Open it in offidia, remove the password, save, and import that file.')
  } else if (v.format === 'planfile') {
    out.problems.push('This is the data of a Planfile workspace, not a board of the offidia kanban plugin. Use the file menu to open or merge it.')
  } else if (v.type === 'plugin' && typeof v.plugin === 'string') {
    if (v.plugin !== PLUGIN_ID) out.problems.push(what + ' is a block of another offidia plugin (' + quote(clip(v.plugin, 40)) + '), not of the kanban plugin.')
    else if (!looksLikeBoard(v.data)) out.problems.push(what + ' is a kanban block that holds no board data.')
    else out.boards.push({ name: '', data: v.data, where: 'text', kind: v.full === true ? 'page' : 'inline' })
  } else if (looksLikeBoard(v)) {
    out.boards.push({ name: '', data: v, where: 'text', kind: 'board' })
  } else if (looksLikeBoard(v.data)) {
    out.boards.push({ name: typeof v.name === 'string' ? v.name.trim() : '', data: v.data, where: 'text', kind: 'board' })
  } else if (Array.isArray(v.pages) || (typeof v.format === 'string' && v.format.startsWith('offidia/'))) {
    scanDocument(v, opts, out)
  } else if (isObject(v.manifest) && typeof v.main === 'string') {
    out.problems.push('This is the kanban plugin itself (its code), not a board made with it.')
  } else {
    out.problems.push(what + ' does not look like a board of the kanban plugin: it has no ' + quote('lists') + '.')
  }
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (err) {
    return { ok: false, reason: messageOf(err) }
  }
}

function readSource(input, opts, out) {
  let value = input
  if (typeof input === 'string') {
    let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
    let inFile = false
    const at = text.indexOf(DOC_ATTR)
    if (at >= 0) {
      // An offidia file: the document is the body of its first block with this id, as plain JSON.
      const start = text.indexOf('>', at + DOC_ATTR.length)
      const end = start < 0 ? -1 : text.indexOf(BLOCK_END, start + 1)
      if (end < 0) {
        out.problems.push('The offidia file is cut off: its document block has no end.')
        return
      }
      text = text.slice(start + 1, end)
      inFile = true
      if (text.trim() === '') {
        out.problems.push('This offidia file holds no document of its own yet (it would open with offidia\u2019s starting document), so there is no board in it.')
        return
      }
    } else if (text.indexOf(PLANFILE_ATTR) >= 0) {
      out.problems.push('This is a Planfile file, not an offidia file. Use the file menu to open or merge it.')
      return
    } else if (/^\s*</.test(text)) {
      out.problems.push('This is not an offidia file: no offidia document block was found in it.')
      return
    }
    if (text.trim() === '') {
      out.problems.push('There is nothing to read: the text is empty.')
      return
    }
    let parsed = parseJson(text)
    if (!parsed.ok && !inFile) {
      // a board copied out of a larger text, with something before or after it: try the outermost { … }
      const a = text.indexOf('{')
      const b = text.lastIndexOf('}')
      if (a >= 0 && b > a) {
        const inner = parseJson(text.slice(a, b + 1))
        if (inner.ok) parsed = inner
      }
    }
    if (parsed.ok && typeof parsed.value === 'string') {
      const inner = parseJson(parsed.value) // JSON that was itself quoted as a JSON string
      if (inner.ok && typeof inner.value === 'object') parsed = inner
    }
    if (!parsed.ok) {
      out.problems.push(inFile ? 'The document inside the offidia file is not valid JSON (' + parsed.reason + ').' : 'The text is not JSON, so it is not a board of the kanban plugin (' + parsed.reason + ').')
      return
    }
    value = parsed.value
  } else if (input === undefined || input === null) {
    out.problems.push('There is nothing to read.')
    return
  }
  if (Array.isArray(value)) {
    if (value.length === 0) out.problems.push('The list is empty: there is no board in it.')
    for (let i = 0; i < value.length; i++) classify(value[i], 'Entry ' + (i + 1), opts, out)
  } else classify(value, 'The text', opts, out)
}

/**
 * The plugin boards in `text`. It may be:
 * - one board object, as the plugin stores it (with or without its empty fields), or a list of them;
 * - `{ name, data }` entries, or whole plugin blocks `{ type: 'plugin', plugin: 'kanban', data }`;
 * - an offidia file (HTML), or the document JSON inside one: every kanban block on its pages is a board, named
 *   after its page. With `{ all: true }` the boards on pages in the trash and in page templates come too.
 * Returns { boards: [{ name, data, where, kind }], problems: [string] }. `name` is never empty; `where` is
 * 'text', 'page', 'trash' or 'template'; `kind` is 'page' (a board page), 'inline' or 'board'. What could not
 * be read, and what was found but left out, is said in `problems`. Never throws.
 */
export function parsePluginBoards(text, options) {
  const out = { boards: [], problems: [] }
  try {
    readSource(text, isObject(options) ? options : {}, out)
  } catch (err) {
    out.problems.push('The text could not be read to its end: ' + messageOf(err))
  }
  // every board gets a name a person can tell from the others
  const unnamed = out.boards.filter((b) => b.name === '')
  unnamed.forEach((b, i) => {
    b.name = unnamed.length === 1 ? DEFAULT_NAME : DEFAULT_NAME + ' ' + (i + 1)
  })
  return out
}
