// Fixture generator (spec section 5, tests/lib; spec 16.3 test 22): workspaces of any size, as filled, canonical
// data. Everything comes from a seeded generator and a fixed point in time, so one seed always gives the same data.
//
//   bigWorkspace({ boards, lists, cards, seed })   20 boards, 200 lists, 20,000 cards unless told otherwise
//   smallWorkspace(seed)                           2 boards, 5 lists, 30 cards
//   mergeVariant(data, { changed, added, seed })   the same workspace as another device left it: later edits
//
// What the data looks like, so that tests can count on it:
// - records are canonical (canonRecord) and in F9 order; normaliseData reports `changed: false`, quarantines
//   nothing, and fillMissing has nothing to fill
// - `cards` is the number of LIVE cards, spread evenly: every list holds floor(cards / lists) of them, the first
//   cards % lists lists one more. `checks` (default cards / 4) is the number of live checklist items
// - `tombstones` (default 1.5% of cards) deleted records come on top: deleted cards (some with a checklist item
//   deleted in the same transaction) and deleted checklist items on live cards. Nothing live points at them
// - card numbers are handed out in creation order across live and deleted cards, and `ws.cardSeq` is the last one
// - every stamp lies in the 60 days before `now` (default 2026-12-01T00:00:00Z); `hlc` is the highest of them
// - `ws.settings.purgeDays` is 36,500 unless told otherwise. Rule R12 purges a tombstone `purgeDays` after its
//   stamp, at the first save of a session; with the engine's default of 90 days a test would keep its tombstones
//   or lose them depending on the day it runs. `purgeDays: 0` has the first save purge them all, on any day;
//   `purgeDays: null` leaves the setting out
// - the object has the header keys, `records` and `quarantine` and nothing else: any other key would be written
//   into the file as a header key
import { DAY_MS, SEED_STAMP, makeStamp, stampTime } from '../../src/core/clock.js'
import { emptyData, sortRecords } from '../../src/core/format.js'
import { keysBetween } from '../../src/core/order.js'
import { canonRecord } from '../../src/core/record.js'
import { COLORS } from '../../src/core/registry.js'
import { SCHEMA } from '../../src/core/version.js'

const DEFAULT_NOW = Date.UTC(2026, 11, 1)
const SPAN_DAYS = 60
const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz'
const CLIENTS = ['a7fz', 'k2m9', 'q4xw'] // three devices; never a reserved id starting with `0` (R3)
const VARIANT_CLIENT = 'v9rt'

const LABEL_NAMES = ['bug', 'feature', 'chore', 'urgent', 'blocked', 'design', 'backend', 'frontend', 'docs', 'research', 'customer', 'tech debt', 'security', 'performance', 'accessibility', 'question', 'good first task', 'needs review', 'wontfix', 'idea']
const LIST_NAMES = ['Backlog', 'To do', 'In progress', 'Review', 'Blocked', 'Testing', 'Ready to ship', 'Done', 'Ideas', 'Icebox']
const BOARD_NAMES = ['Website redesign', 'Mobile app', 'Billing', 'Onboarding', 'Support queue', 'Infrastructure', 'Marketing site', 'Data pipeline', 'Design system', 'Hiring', 'Release train', 'Customer research', 'Internal tools', 'Search', 'Reporting', 'Partner integrations', 'Security review', 'Documentation', 'Office move', 'Quarterly planning']
const VERBS = ['Fix', 'Add', 'Update', 'Remove', 'Refactor', 'Investigate', 'Document', 'Review', 'Design', 'Test', 'Migrate', 'Improve', 'Rename', 'Split', 'Merge', 'Deploy', 'Measure', 'Draft', 'Plan', 'Clean up', 'Rework', 'Automate', 'Verify', 'Prototype', 'Schedule', 'Decide on', 'Follow up on', 'Write up']
const WORDS = [
  'the', 'a', 'for', 'with', 'and', 'in', 'on', 'after', 'before', 'when', 'from', 'to', 'of', 'new', 'old', 'slow', 'broken', 'missing', 'duplicate', 'flaky',
  'legacy', 'final', 'login', 'page', 'customer', 'invoice', 'export', 'button', 'sync', 'error', 'report', 'dashboard', 'mobile', 'layout', 'search', 'filter',
  'import', 'settings', 'profile', 'email', 'template', 'onboarding', 'checkout', 'cache', 'timeout', 'retry', 'queue', 'backup', 'release', 'notes', 'API',
  'endpoint', 'schema', 'index', 'migration', 'permissions', 'roles', 'audit', 'log', 'chart', 'table', 'column', 'header', 'footer', 'sidebar', 'dialog',
  'tooltip', 'icon', 'font', 'colour', 'theme', 'keyboard', 'shortcut', 'upload', 'download', 'attachment', 'preview', 'thumbnail', 'pagination', 'sorting',
  'validation', 'form', 'field', 'placeholder', 'session', 'token', 'cookie', 'redirect', 'webhook', 'billing', 'trial', 'coupon', 'refund', 'tax', 'currency',
  'locale', 'timezone', 'calendar', 'reminder', 'notification', 'digest', 'weekly', 'monthly', 'budget', 'forecast', 'vendor', 'contract', 'meeting', 'agenda',
  'follow-up', 'staging', 'production', 'pipeline', 'build', 'deploy', 'rollback', 'feature', 'flag', 'metrics', 'alert', 'latency', 'memory', 'storage',
]
// A pinch of what a file format has to survive (F4): `<`, quotes, an ampersand, characters outside ASCII.
const SPICE = ['café', 'naïve', 'Zürich', '— see notes', '✓', '日本語', 'a < b', '<br>', 'x > y', 'R&D', '"quoted"', "it's", '→ next', 'façade', '50 %', 'ünïcødé']

/** A small seeded generator (mulberry32): numbers in [0, 1). */
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The tools every generator below shares: random choices, ids, stamps and text, all from one seed. */
function toolkit(seed, taken) {
  const rng = seeded(seed)
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1))
  const pick = (list) => list[Math.floor(rng() * list.length)]
  const chance = (p) => rng() < p
  let high = SEED_STAMP

  /** An id as the engine makes them (7.1): prefix, 9 base36 digits of the time, 5 random characters. */
  function id(prefix, ms) {
    for (;;) {
      let tail = ''
      for (let i = 0; i < 5; i++) tail += ALPHA[Math.floor(rng() * 36)]
      const out = prefix + '_' + Math.floor(ms).toString(36).padStart(9, '0') + tail
      if (taken.has(out)) continue
      taken.add(out)
      return out
    }
  }

  /** A stamp at `ms` from one of the devices. The highest one issued is the header's `hlc`. */
  function stamp(ms, client) {
    const s = makeStamp(Math.floor(ms), 0, client || pick(CLIENTS))
    if (s > high) high = s
    return s
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      const x = list[i]
      list[i] = list[j]
      list[j] = x
    }
    return list
  }

  const word = () => (chance(0.02) ? pick(SPICE) : pick(WORDS))

  /** Words up to a length drawn from [min, max], cut at a word where that fits. Never padded with spaces. */
  function phrase(first, min, max) {
    const target = int(min, max)
    let s = first
    while (s.length < target) s += ' ' + word()
    if (s.length > target) {
      const space = s.lastIndexOf(' ', target)
      s = s.slice(0, space >= min ? space : target)
    }
    s = s.trim()
    while (s.length < min) s += 's'
    return s
  }

  const title = () => phrase(pick(VERBS), 20, 80)
  const checkText = () => phrase(pick(VERBS).toLowerCase(), 8, 60)

  function sentence() {
    let s = pick(VERBS)
    const n = int(5, 14)
    for (let i = 0; i < n; i++) s += ' ' + word()
    return s + '.'
  }

  /** Markdown of `min` to `max` characters: paragraphs, now and then a short list. */
  function markdown(min, max) {
    const target = int(min, max)
    let s = sentence()
    while (s.length < target) {
      const kind = rng()
      if (kind < 0.15) s += '\n\n- ' + sentence() + '\n- ' + sentence()
      else if (kind < 0.35) s += '\n\n' + sentence()
      else s += ' ' + sentence()
    }
    s = s.slice(0, target).trim()
    while (s.length < min) s += '.'
    return s
  }

  return { rng, int, pick, chance, id, stamp, shuffle, title, checkText, markdown, high: () => high }
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10)
const isoInstant = (ms) => new Date(ms).toISOString()

/**
 * A generated workspace as filled, canonical data. `cards` live cards spread evenly over `lists` lists on
 * `boards` boards, `labels` labels (0 to 3 on a card), `checks` live checklist items, `tombstones` deleted
 * records on top. About `desc.share` of the cards have a description of `desc.min` to `desc.max` characters.
 * `purgeDays` goes into `ws.settings` (null: not at all); `now` is the point in time all stamps lead up to.
 * Deterministic for a given set of arguments; see the top of this file for what else it promises.
 */
export function bigWorkspace({ boards = 20, lists = 200, cards = 20000, seed = 1, labels = 20, checks = Math.round(cards / 4), tombstones = Math.round(cards * 0.015), desc = {}, purgeDays = 36500, now = DEFAULT_NOW } = {}) {
  const descShare = desc.share === undefined ? 1 / 3 : desc.share
  const descMin = desc.min === undefined ? 100 : desc.min
  const descMax = desc.max === undefined ? 600 : desc.max
  if (lists > 0 && boards < 1) throw new Error('bigWorkspace: lists need a board')
  if (cards > 0 && lists < 1) throw new Error('bigWorkspace: cards need a list')
  if (checks > 0 && cards < 1) throw new Error('bigWorkspace: checklist items need a card')
  const taken = new Set(['ws'])
  const g = toolkit(seed, taken)
  const start = now - SPAN_DAYS * DAY_MS
  const later = (ms) => ms + 1 + Math.floor(g.rng() * Math.max(1, now - ms - 1))
  const records = []

  // labels, boards and lists: the first day
  const labelIds = []
  for (let i = 0; i < labels; i++) {
    const ms = start + 60000 + i * 1000
    const name = LABEL_NAMES[i % LABEL_NAMES.length] + (i < LABEL_NAMES.length ? '' : ' ' + (Math.floor(i / LABEL_NAMES.length) + 1))
    const id = g.id('t', ms)
    labelIds.push(id)
    records.push({ id, type: 'label', name, color: COLORS[i % COLORS.length], c: g.stamp(ms) })
  }
  const boardKeys = keysBetween(null, null, boards)
  const boardIds = []
  for (let i = 0; i < boards; i++) {
    const ms = start + 3600000 + i * 60000
    const name = BOARD_NAMES[i % BOARD_NAMES.length] + (i < BOARD_NAMES.length ? '' : ' ' + (Math.floor(i / BOARD_NAMES.length) + 1))
    const rec = { id: g.id('b', ms), type: 'board', name, pos: boardKeys[i], c: g.stamp(ms) }
    if (g.chance(0.4)) rec.desc = g.markdown(40, 200)
    boardIds.push(rec.id)
    records.push(rec)
  }
  const listKeys = keysBetween(null, null, boards > 0 ? Math.ceil(lists / boards) : 0)
  const listIds = []
  for (let i = 0; i < lists; i++) {
    const ms = start + 7200000 + i * 20000
    const nth = Math.floor(i / boards) // lists go round the boards, so this one is its board's nth
    const name = LIST_NAMES[nth % LIST_NAMES.length] + (nth < LIST_NAMES.length ? '' : ' ' + (Math.floor(nth / LIST_NAMES.length) + 1))
    const rec = { id: g.id('l', ms), type: 'list', board: boardIds[i % boards], name, pos: listKeys[nth], c: g.stamp(ms) }
    if (name.startsWith('Done')) rec.doneRule = true
    if (name.startsWith('In progress')) rec.wip = g.int(3, 12)
    listIds.push(rec.id)
    records.push(rec)
  }

  // cards: created one after the other over 55 days; which of them were deleted later is drawn first
  const deadCards = cards > 0 ? Math.floor(tombstones / 2) : 0
  const total = cards + deadCards
  const dead = new Array(total).fill(false)
  for (let left = deadCards; left > 0; ) {
    const at = g.int(0, total - 1)
    if (dead[at]) continue
    dead[at] = true
    left--
  }
  const homes = [] // the list of each live card, in creation order: an even spread, shuffled
  for (let l = 0; l < lists; l++) {
    const share = Math.floor(cards / lists) + (l < cards % lists ? 1 : 0)
    for (let k = 0; k < share; k++) homes.push(l)
  }
  g.shuffle(homes)
  const listOf = new Array(total)
  const perList = new Array(lists).fill(0)
  for (let i = 0, live = 0; i < total; i++) {
    listOf[i] = dead[i] ? g.int(0, lists - 1) : homes[live++]
    perList[listOf[i]]++
  }
  const cardKeys = keysBetween(null, null, perList.reduce((a, b) => Math.max(a, b), 0))
  const cardSpan = 55 * DAY_MS
  const liveCards = [] // { id, ms, checks }
  const deadWithCheck = [] // { id, ms, stamp }: deleted cards that take a checklist item with them
  let deadCardChecks = 0
  let lastCardStamp = null
  perList.fill(0)
  for (let i = 0; i < total; i++) {
    const ms = start + DAY_MS + Math.floor(((i + g.rng()) * cardSpan) / total)
    const l = listOf[i]
    const rec = { id: g.id('c', ms), type: 'card', list: listIds[l], num: i + 1, pos: cardKeys[perList[l]++], title: g.title(), c: g.stamp(ms) }
    lastCardStamp = rec.c
    const fu = {}
    if (g.chance(descShare)) {
      rec.desc = g.markdown(descMin, descMax)
      if (g.chance(0.3)) fu.desc = g.stamp(later(ms))
    }
    const tagged = g.rng()
    const tags = labels === 0 || tagged < 0.4 ? 0 : tagged < 0.7 ? 1 : tagged < 0.9 ? 2 : 3
    if (tags > 0) {
      const mine = new Set()
      while (mine.size < Math.min(tags, labels)) mine.add(g.pick(labelIds))
      rec.labels = Array.from(mine).sort()
    }
    if (g.chance(0.25)) {
      const day = now + g.int(-45, 45) * DAY_MS
      rec.due = g.chance(0.2) ? isoDay(day) + 'T' + String(g.int(8, 18)).padStart(2, '0') + ':' + g.pick(['00', '15', '30', '45']) : isoDay(day)
    }
    if (g.chance(0.08)) rec.start = isoDay(ms + g.int(0, 10) * DAY_MS)
    if (g.chance(0.12)) rec.estimate = g.pick([0.5, 1, 2, 3, 5, 8, 13])
    if (g.chance(0.3)) {
      const at = later(ms)
      rec.done = true
      rec.doneAt = isoInstant(at)
      fu.done = fu.doneAt = g.stamp(at)
    }
    if (g.chance(0.15)) fu.title = g.stamp(later(ms)) // retitled since
    if (dead[i]) {
      rec.deleted = true
      fu.deleted = g.stamp(later(ms))
      if (deadCardChecks + deadCards < tombstones && g.chance(0.4)) {
        deadCardChecks++
        deadWithCheck.push({ id: rec.id, ms, stamp: fu.deleted })
      }
    } else liveCards.push({ id: rec.id, ms, checks: 0 })
    rec.fu = fu
    records.push(rec)
  }

  // checklist items: a few on some cards; then the tombstones among them
  const checkKeys = keysBetween(null, null, 64)
  const posAt = (n) => (n < checkKeys.length ? checkKeys[n] : keysBetween(checkKeys[checkKeys.length - 1], null, n - checkKeys.length + 1)[n - checkKeys.length])
  function check(card, extra) {
    const ms = later(card.ms)
    const rec = { id: g.id('k', ms), type: 'check', card: card.id, pos: posAt(card.checks++), text: g.checkText(), c: g.stamp(ms), fu: {}, ...extra }
    if (g.chance(0.4)) {
      rec.done = true
      rec.fu = { ...rec.fu, done: g.stamp(later(ms)) }
    }
    records.push(rec)
  }
  for (let left = checks; left > 0; ) {
    const card = g.pick(liveCards)
    const n = Math.min(left, g.int(1, 6))
    for (let k = 0; k < n; k++) check(card)
    left -= n
  }
  for (const card of deadWithCheck) check({ id: card.id, ms: card.ms, checks: 0 }, { deleted: true, fu: { deleted: card.stamp } })
  for (let left = cards > 0 ? tombstones - deadCards - deadCardChecks : 0; left > 0; left--) {
    const card = g.pick(liveCards)
    check(card, { deleted: true, fu: { deleted: g.stamp(later(card.ms)) } })
  }

  const ws = { id: 'ws', type: 'workspace', name: 'Scale fixture ' + boards + '/' + lists + '/' + cards + ' (seed ' + seed + ')', c: SEED_STAMP, fu: { name: g.stamp(start + 1000) } }
  if (total > 0) {
    ws.cardSeq = total
    ws.fu.cardSeq = lastCardStamp
  }
  if (purgeDays !== null && purgeDays !== undefined) {
    ws.settings = { purgeDays }
    ws.fu.settings = ws.fu.name
  }
  records.push(ws)

  const savedBy = g.pick(CLIENTS)
  const docId = g.id('w', start)
  return {
    ...emptyData(SCHEMA),
    docId,
    rev: 7,
    savedAt: isoInstant(now),
    savedBy,
    hlc: g.high(),
    records: sortRecords(records.map(canonRecord)),
    quarantine: [],
  }
}

/** A workspace small enough to read: 2 boards, 5 lists, 30 cards, 6 labels, 12 checklist items, 4 tombstones. */
export function smallWorkspace(seed = 1) {
  return bigWorkspace({ boards: 2, lists: 5, cards: 30, seed, labels: 6, checks: 12, tombstones: 4 })
}

/**
 * The same workspace as another device left it: `changed` live cards edited (a title, a description, done, a due
 * date or a label, in turn) and `added` new cards on the existing lists, all stamped later than everything in
 * `data` by one client, with the header a save would write (`rev` one higher). Filled, canonical data.
 * `data` is an ancestor of the result, so merging the two, in either order, gives the result's content.
 */
export function mergeVariant(data, { changed = 500, added = 500, seed = 2 } = {}) {
  const taken = new Set(data.records.map((rec) => rec.id))
  const g = toolkit(seed, taken)
  const t0 = stampTime(data.hlc) + 60000
  let tick = 0
  const at = () => t0 + 1000 * tick++
  const live = (type) => data.records.filter((rec) => rec.type === type && rec.deleted !== true)
  const cards = live('card')
  const lists = live('list')
  const labels = live('label')
  if (changed > cards.length) throw new Error('mergeVariant: ' + changed + ' cards to change, ' + cards.length + ' live cards')
  if (added > 0 && lists.length === 0) throw new Error('mergeVariant: no list to add cards to')

  const edits = new Map()
  const picked = g.shuffle(cards.map((_, i) => i)).slice(0, changed)
  picked.forEach((index, n) => {
    const rec = cards[index]
    const ms = at()
    const stamp = g.stamp(ms, VARIANT_CLIENT)
    const next = { ...rec, fu: { ...rec.fu } }
    const kind = n % 5
    if (kind === 0) {
      next.title = g.title() + ' (edited)'
      next.fu.title = stamp
    } else if (kind === 1) {
      next.desc = g.markdown(100, 600)
      next.fu.desc = stamp
    } else if (kind === 2) {
      const done = rec.done !== true
      next.done = done
      next.doneAt = done ? isoInstant(ms) : null
      next.fu.done = next.fu.doneAt = stamp
    } else if (kind === 3) {
      next.due = isoDay(ms + g.int(1, 30) * DAY_MS)
      next.fu.due = stamp
    } else if (labels.length > 0) {
      const mine = new Set(rec.labels || [])
      const extra = mine.size < 3 ? labels.find((l) => !mine.has(l.id)) : undefined
      if (extra) mine.add(extra.id)
      else mine.delete(Array.from(mine)[0])
      next.labels = Array.from(mine).sort()
      next.fu.labels = stamp
    } else {
      next.estimate = (rec.estimate || 0) + 1
      next.fu.estimate = stamp
    }
    edits.set(rec.id, canonRecord(next))
  })

  const ws = data.records.find((rec) => rec.id === 'ws')
  let seq = (ws && ws.cardSeq) || 0
  const tails = new Map() // list id → its highest pos
  for (const rec of data.records) {
    if (rec.type !== 'card' || typeof rec.pos !== 'string') continue
    const tail = tails.get(rec.list)
    if (tail === undefined || rec.pos > tail) tails.set(rec.list, rec.pos)
  }
  const fresh = []
  let lastStamp = null
  for (let i = 0; i < added; i++) {
    const list = g.pick(lists)
    const ms = at()
    const pos = keysBetween(tails.get(list.id) || null, null, 1)[0]
    tails.set(list.id, pos)
    lastStamp = g.stamp(ms, VARIANT_CLIENT)
    const rec = { id: g.id('c', ms), type: 'card', list: list.id, num: ++seq, pos, title: g.title(), c: lastStamp }
    if (g.chance(1 / 3)) rec.desc = g.markdown(100, 600)
    fresh.push(canonRecord(rec))
  }
  if (added > 0) edits.set('ws', canonRecord({ ...ws, cardSeq: seq, fu: { ...ws.fu, cardSeq: lastStamp } }))

  const records = data.records.map((rec) => edits.get(rec.id) || rec).concat(fresh)
  const hlc = g.high() > data.hlc ? g.high() : data.hlc
  return {
    ...data,
    rev: (typeof data.rev === 'number' ? data.rev : 0) + 1,
    savedAt: isoInstant(t0 + 1000 * tick),
    savedBy: VARIANT_CLIENT,
    hlc,
    records: sortRecords(records),
    quarantine: (data.quarantine || []).slice(),
  }
}
