// M8 (board interface): import of a board made with the offidia kanban plugin, src/app/board/import.js.
// parsePluginBoards (text → boards), planImport (board → records), applyImport (records → one transaction),
// against the real store. Fixtures are what the plugin itself wrote: its loader (`clean`) and its compact
// storage form (`pack`) are transcribed below from the plugin's plugins/kanban/main.js.
import { performance } from 'node:perf_hooks'
import { readFileSync } from 'node:fs'
import { suite } from '../lib/assert.mjs'
import { createClock, makeStamp } from '../../src/core/clock.js'
import { emptyData, parseDataText, renderFile, serializeData } from '../../src/core/format.js'
import { freezeDeep, stableStringify } from '../../src/core/json.js'
import { normaliseData } from '../../src/core/normalise.js'
import { canonRecord } from '../../src/core/record.js'
import { COLORS, TYPES, fieldDef, normaliseValue } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { applyImport, parsePluginBoards, planImport } from '../../src/app/board/import.js'
import { checkSources } from '../../tools/build.mjs'

const t = suite('m8-import')
const T0 = Date.UTC(2026, 11, 24)
const S0 = T0 / 1000 // the plugin counts whole seconds
const DAY = 86400

/** mulberry32: a seeded stand-in for Math.random. */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = Math.imul(s ^ (s >>> 15), s | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** A store with a clock the test controls and a list of every event it emitted. */
function world(opts = {}) {
  const time = { ms: opts.at === undefined ? T0 : opts.at }
  const now = () => time.ms
  const rand = seeded(opts.seed === undefined ? 7 : opts.seed)
  const clock = createClock({ now, client: opts.client || 'aaaa' })
  const store = createStore({ data: opts.data || emptyData(SCHEMA), clock, now, rand, readonly: !!opts.readonly })
  const events = []
  store.subscribe((ev) => events.push(ev))
  return { store, clock, time, now, rand, events }
}

// ---------------------------------------------------------------------------------------------------------
// The plugin's own code (main.js: COLORS, DEFAULT, uid, str, clean, packer, pack, newCard, setDone, toArchive),
// with a seeded uid and the clock passed in.
// ---------------------------------------------------------------------------------------------------------
function plugin(seed = 1) {
  const rand = seeded(seed)
  const P_COLORS = { green: 1, yellow: 1, orange: 1, red: 1, purple: 1, blue: 1, teal: 1, pink: 1, gray: 1 }
  const DEFAULT = {
    labels: ['green', 'yellow', 'orange', 'red', 'purple', 'blue'].map((color) => ({ id: 'l-' + color, name: '', color })),
    lists: [{ id: 'todo', name: 'To do', cards: [] }, { id: 'doing', name: 'Doing', cards: [] }, { id: 'done', name: 'Done', cards: [] }],
  }
  const uid = () => rand().toString(36).slice(2, 10).padEnd(8, '0')
  const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
  function clean(d) {
    const seen = new Set()
    const id = (v) => { let s = typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : uid(); while (seen.has(s)) s = uid(); seen.add(s); return s }
    const arr = (v) => (Array.isArray(v) ? v : [])
    const labels = (Array.isArray(d?.labels) ? d.labels : DEFAULT.labels).slice(0, 40).map((l) => ({ id: id(l?.id), name: str(l?.name, 60), color: P_COLORS[l?.color] ? l.color : 'gray' }))
    const known = new Set(labels.map((l) => l.id))
    const int = (v) => (Number.isInteger(v) && v > 0 ? v : 0)
    const card = (c) => ({
      id: id(c?.id), title: str(c?.title, 500), desc: str(c?.desc, 20000),
      labels: [...new Set(arr(c?.labels).filter((x) => known.has(x)))],
      due: /^\d{4}-\d{2}-\d{2}$/.test(c?.due) ? c.due : '', done: !!c?.done,
      checklist: arr(c?.checklist).slice(0, 200).map((i) => ({ id: id(i?.id), text: str(i?.text, 500), done: !!i?.done })),
      n: int(c?.n), created: int(c?.created), doneAt: int(c?.doneAt),
    })
    const lists = (Array.isArray(d?.lists) ? d.lists : DEFAULT.lists).slice(0, 60).map((l) => ({
      id: id(l?.id), name: str(l?.name, 120), limit: int(l?.limit) ? Math.min(l.limit, 999) : 0, done: !!l?.done, collapsed: !!l?.collapsed,
      cards: arr(l?.cards).slice(0, 2000).map(card),
    }))
    const archive = arr(d?.archive).slice(0, 5000).map((c) => ({ ...card(c), at: int(c?.at), from: str(c?.from, 120) }))
    const all = [...lists.flatMap((l) => l.cards), ...archive]
    let seq = Math.max(int(d?.seq), ...all.map((c) => c.n))
    for (const c of all) if (!c.n) c.n = ++seq
    return { v: 1, labels, lists, archive, purge: [30, 90, 365].includes(d?.purge) ? d.purge : 0, seq }
  }
  const packer = (k, v) => (k !== 'lists' && k !== 'labels' && (v === '' || v === false || v === 0 || (Array.isArray(v) && !v.length)) ? undefined : v)
  const pack = (s) => JSON.stringify(s, packer)
  // the plugin's own actions, on a state
  const newCard = (state, title, at, more) => ({ id: uid(), title, desc: '', labels: [], due: '', done: false, checklist: [], n: ++state.seq, created: at, doneAt: 0, ...more })
  const setDone = (c, v, at) => { c.done = !!v; c.doneAt = v ? c.doneAt || at : 0 }
  const toArchive = (state, l, cards, at) => {
    for (const c of cards) state.archive.unshift({ ...c, at, from: l.name })
    l.cards = l.cards.filter((c) => !cards.includes(c))
  }
  const item = (text, done) => ({ id: uid(), text, done: !!done })
  return { DEFAULT, uid, clean, pack, newCard, setDone, toArchive, item, stored: (state) => JSON.parse(pack(clean(state))) }
}

/**
 * A board as someone really used it: named labels beside the unnamed starting ones, a card limit, a done
 * rule, a collapsed list, numbers with gaps (cards were deleted), a list that was archived whole, an archive
 * entry from before archive times existed, and a clean-up setting.
 */
function usedBoard(p = plugin(11)) {
  const state = p.clean(null) // a new board: the six unnamed labels and To do / Doing / Done
  state.labels.find((l) => l.id === 'l-red').name = 'bug'
  state.labels.find((l) => l.id === 'l-blue').name = 'feature'
  state.labels.push({ id: p.uid(), name: 'later', color: 'gray' })
  const later = state.labels[6].id
  const [todo, doing, done] = state.lists
  const sprint = { id: p.uid(), name: 'Sprint 12', limit: 0, done: false, collapsed: false, cards: [] }
  const someday = { id: p.uid(), name: 'Someday', limit: 0, done: false, collapsed: true, cards: [] }
  state.lists.push(sprint, someday)
  doing.limit = 3
  done.done = true
  const at = (days) => S0 - days * DAY
  const add = (l, title, days, more) => { const c = p.newCard(state, title, at(days), more); if (l.done) p.setDone(c, true, at(days)); l.cards.push(c); return c }
  add(done, 'Set up repo', 60) // 1
  add(done, 'First board', 59, { labels: ['l-green'] }) // 2
  add(todo, 'Ship v1.2', 50, { labels: [later] }) // 3
  const a = add(sprint, 'Sprint card A', 48) // 4
  const typo = add(done, 'Fixed typo', 47) // 5
  add(sprint, 'Sprint card B', 46, { checklist: [p.item('Ask around', true)] }) // 6
  add(doing, 'Dark theme', 45, { due: '2026-12-20', checklist: [p.item('Tokens', true), p.item('Contrast', false), p.item('Switch', false)] }) // 7
  const old = add(todo, 'Old idea', 44) // 8
  add(todo, '  Spaces around  ', 43) // 9
  const gone = [add(todo, 'deleted', 42), add(todo, 'deleted', 41)] // 10, 11
  todo.cards = todo.cards.filter((c) => !gone.includes(c))
  add(todo, 'Write the importer', 10, { desc: 'Read **clean** first.\n\n- [ ] fixtures', labels: ['l-blue', 'l-red'], due: '2026-12-31', checklist: [p.item('Read clean', true), p.item('Write fixtures', false)] }) // 12
  add(doing, 'Touch dragging', 9) // 13
  const dropped = add(todo, 'deleted', 8) // 14
  todo.cards = todo.cards.filter((c) => c !== dropped)
  todo.cards.sort((x, y) => y.n - x.n) // 12, 9, 8, 3
  todo.cards.splice(1, 0, todo.cards.pop()) // 12, 3, 9, 8
  p.setDone(a, true, at(40))
  // "Archive list": its cards go to the archive, the list is gone
  p.toArchive(state, sprint, [...sprint.cards], at(30))
  state.lists = state.lists.filter((l) => l !== sprint)
  p.toArchive(state, done, [typo], at(20))
  // an entry from before the plugin wrote archive times and list names
  todo.cards = todo.cards.filter((c) => c !== old)
  state.archive.push({ ...old, created: 0 })
  state.purge = 90
  return { state, stored: p.stored(state), later }
}

const titles = (list) => list.map((r) => r.title)
const names = (list) => list.map((r) => r.name)
const mentions = (lines, text) => lines.filter((w) => w.includes(text)).length
/** The records of the board, as { lists: [{ name, cards: [record] }] }, read back from the store. */
function boardOf(store, boardId) {
  return store.children(boardId, 'list').map((l) => ({ list: l, name: store.value(l, 'name'), cards: store.children(l.id, 'card') }))
}
const liveCount = (store) => ({ board: store.list('board').length, list: store.list('list').length, card: store.list('card').length, check: store.list('check').length, label: store.list('label').length })

/** Every record passes normaliseData unchanged, nothing is quarantined, nothing is an orphan, numbers are unique. */
function healthy(w, name) {
  const data = w.store.data()
  const res = normaliseData(parseDataText(serializeData(data)))
  t.ok(res.changed === false, name + ': normaliseData changes nothing', 'changed')
  t.eq(res.problems.length + res.data.quarantine.length + w.store.problems.length, 0, name + ': nothing is quarantined')
  t.ok(stableStringify(res.data.records) === stableStringify(data.records), name + ': every record comes back from the data text as it was')
  t.eq(w.store.orphans().length, 0, name + ': no record is an orphan')
  const nums = w.store.list('card').map((c) => c.num)
  t.ok(nums.every((n) => Number.isInteger(n) && n > 0) && new Set(nums).size === nums.length, name + ': card numbers are whole and unique', nums.length + ' cards, ' + new Set(nums).size + ' numbers')
  const seq = w.store.value(w.store.get('ws'), 'cardSeq') || 0
  t.ok(nums.every((n) => n <= seq), name + ': ws.cardSeq covers every card number', 'cardSeq ' + seq + ', largest ' + Math.max(0, ...nums.slice(0, 1000)))
}

/** Every value of a plan is one the registry takes as it is: valid, and with nothing left to repair. */
function planFaults(plan) {
  const faults = []
  const check = (type, field, value) => {
    if (value === undefined) return
    const res = normaliseValue(fieldDef(type, field), value)
    if (!res.ok || res.fixed || res.value === null) faults.push(type + '.' + field + ' ' + JSON.stringify(value).slice(0, 60) + (res.ok ? ' needs a repair' : ': ' + res.reason))
  }
  check('board', 'name', plan.board.name)
  for (const l of plan.labels) { check('label', 'name', l.name); check('label', 'color', l.color) }
  for (const l of plan.lists) { check('list', 'name', l.name); check('list', 'wip', l.wip); check('list', 'doneRule', l.doneRule); check('list', 'collapsed', l.collapsed) }
  plan.cards.forEach((c, i) => {
    for (const f of ['title', 'desc', 'due', 'done', 'doneAt', 'archived', 'archivedAt']) check('card', f, c[f])
    if (typeof c.title !== 'string') faults.push('card ' + i + ' has no title')
    if (!(Number.isInteger(c.listIndex) && c.listIndex >= 0 && c.listIndex < plan.lists.length)) faults.push('card ' + i + ' names no list: ' + c.listIndex)
    if (!c.labelIndexes.every((x) => Number.isInteger(x) && x >= 0 && x < plan.labels.length)) faults.push('card ' + i + ' names no label')
    if (!(Number.isInteger(c.rank) && c.rank >= 1 && c.rank <= plan.cards.length)) faults.push('card ' + i + ' has the rank ' + c.rank)
  })
  if (new Set(plan.cards.map((c) => c.rank)).size !== plan.cards.length) faults.push('ranks repeat')
  for (const k of plan.checks) {
    check('check', 'text', k.text)
    check('check', 'done', k.done)
    if (!(Number.isInteger(k.cardIndex) && k.cardIndex >= 0 && k.cardIndex < plan.cards.length)) faults.push('a checklist item names no card')
  }
  if (!plan.warnings.every((w) => typeof w === 'string' && w.length > 0 && w.length < 600)) faults.push('a warning is not a short sentence')
  return faults
}

// ---------------------------------------------------------------------------------------------------------
// The fixture is what the plugin wrote
// ---------------------------------------------------------------------------------------------------------
const used = usedBoard()
{
  const s = used.stored
  t.eq(Object.keys(s), ['v', 'labels', 'lists', 'archive', 'purge', 'seq'], 'fixture: the stored board has the plugin\u2019s keys')
  t.eq([s.v, s.seq, s.purge, s.labels.length, s.lists.length, s.archive.length], [1, 14, 90, 7, 4, 4], 'fixture: version, counter, clean-up, labels, lists, archive')
  t.eq(names(s.lists), ['To do', 'Doing', 'Done', 'Someday'], 'fixture: the archived list is gone from the board')
  t.eq(s.lists.map((l) => (l.cards || []).map((c) => c.n)), [[12, 3, 9], [7, 13], [1, 2], []], 'fixture: card numbers, with the gaps deleted cards left')
  t.eq(s.archive.map((c) => [c.n, c.from, c.at]), [[5, 'Done', S0 - 20 * DAY], [6, 'Sprint 12', S0 - 30 * DAY], [4, 'Sprint 12', S0 - 30 * DAY], [8, undefined, undefined]], 'fixture: the archive, newest first, each with the name its list had')
  // the compact form: empty fields are not stored
  t.eq(Object.keys(s.lists[0].cards[1]), ['id', 'title', 'labels', 'n', 'created'], 'fixture: a stored card has no empty field')
  t.eq(Object.keys(s.lists[3]), ['id', 'name', 'collapsed'], 'fixture: a stored list has no empty field, not even its cards')
  t.eq(Object.keys(s.labels[0]), ['id', 'color'], 'fixture: an unnamed label is stored without a name')
  t.eq(used.state.lists[0].cards[1].desc, '', 'fixture: the plugin\u2019s loader puts the empty fields back')
  t.eq(plugin().clean(s), plugin().clean(used.state), 'fixture: loading what was stored gives the same board')
}

// ---------------------------------------------------------------------------------------------------------
// One board, pasted as JSON, into an empty workspace
// ---------------------------------------------------------------------------------------------------------
{
  const w = world()
  const found = parsePluginBoards(JSON.stringify(used.stored))
  t.eq([found.boards.length, found.problems], [1, []], 'parse: the plugin\u2019s board JSON is one board and no problem')
  t.eq([found.boards[0].name, found.boards[0].where, found.boards[0].kind], ['Imported board', 'text', 'board'], 'parse: a pasted board has no name of its own')
  t.eq(found.boards[0].data, used.stored, 'parse: the data is the board as it was stored')

  const plan = planImport(found.boards[0], { name: 'Roadmap' })
  t.eq(plan.board, { name: 'Roadmap' }, 'plan: the board takes the name it is given')
  t.eq(plan.counts, { lists: 4, cards: 7, checks: 6, labels: 7, archived: 4 }, 'plan: counts (cards on the board and archived cards apart)')
  t.eq(planFaults(plan), [], 'plan: every value is valid for the registry as it stands')
  t.eq(plan.labels, [{ color: 'green' }, { color: 'yellow' }, { color: 'orange' }, { name: 'bug', color: 'red' }, { color: 'purple' }, { name: 'feature', color: 'blue' }, { name: 'later', color: 'gray' }], 'plan: labels with the plugin\u2019s nine colours kept')
  t.eq(plan.lists, [{ name: 'To do' }, { name: 'Doing', wip: 3 }, { name: 'Done', doneRule: true }, { name: 'Someday', collapsed: true }], 'plan: lists in order, the card limit as wip, the done rule, collapsed')
  t.eq(plan.cards.map((c) => c.oldNum), [12, 3, 9, 7, 13, 1, 2, 5, 6, 4, 8], 'plan: cards list by list, then the archive')
  t.eq(plan.cards.map((c) => c.rank), [10, 3, 9, 7, 11, 1, 2, 5, 6, 4, 8], 'plan: rank is the place by old number')
  t.eq(plan.cards.map((c) => c.listIndex), [0, 0, 0, 1, 1, 2, 2, 2, 0, 0, 0], 'plan: an archived card goes to the list of its name, else to the first list')
  t.eq(plan.cards[0], { listIndex: 0, labelIndexes: [5, 3], title: 'Write the importer', desc: 'Read **clean** first.\n\n- [ ] fixtures', due: '2026-12-31', oldNum: 12, rank: 10 }, 'plan: a card with description, labels and due date')
  t.eq(plan.cards[2].title, 'Spaces around', 'plan: a title is trimmed the way the registry trims it')
  t.eq(plan.cards[5], { listIndex: 2, labelIndexes: [], title: 'Set up repo', done: true, doneAt: new Date(T0 - 60 * DAY * 1000).toISOString(), oldNum: 1, rank: 1 }, 'plan: done and its time, seconds as an ISO instant')
  t.eq(plan.cards[7], { listIndex: 2, labelIndexes: [], title: 'Fixed typo', done: true, doneAt: new Date(T0 - 47 * DAY * 1000).toISOString(), archived: true, archivedAt: new Date(T0 - 20 * DAY * 1000).toISOString(), oldNum: 5, rank: 5 }, 'plan: an archived card keeps archived and its time')
  t.eq(plan.cards[10], { listIndex: 0, labelIndexes: [], title: 'Old idea', archived: true, oldNum: 8, rank: 8 }, 'plan: an archive entry without a time has no archivedAt')
  t.eq(plan.checks, [
    { cardIndex: 0, text: 'Read clean', done: true }, { cardIndex: 0, text: 'Write fixtures' },
    { cardIndex: 3, text: 'Tokens', done: true }, { cardIndex: 3, text: 'Contrast' }, { cardIndex: 3, text: 'Switch' },
    { cardIndex: 8, text: 'Ask around', done: true },
  ], 'plan: checklist items in order, each on its card')
  t.eq(plan.cleanupDays, 90, 'plan: the board\u2019s clean-up setting is reported')
  t.eq(plan.warnings.length, 3, 'plan: three things to say about this board')
  t.eq(mentions(plan.warnings, 'creation date of 10 cards'), 1, 'plan: warns that creation dates are not kept')
  t.eq(mentions(plan.warnings, 'after 90 days'), 1, 'plan: warns that the clean-up setting is not carried over')
  t.eq(mentions(plan.warnings, '3 archived cards came from a list that is gone (\u201cSprint 12\u201d). They are attached to the first list, \u201cTo do\u201d, where the plugin would have restored them.'), 1, 'plan: warns where cards of vanished lists went')
  t.eq(plan.fromStore, 0, 'plan: without a store nothing is said about the workspace')
  t.eq(planImport(used.stored, { name: 'Roadmap' }), plan, 'plan: the board object itself is taken as well as the parsed entry')
  t.eq(planImport(plugin().clean(used.stored), { name: 'Roadmap' }), plan, 'plan: the full form (every empty field written) gives the same plan as the compact one')
  t.eq(planImport(freezeDeep(JSON.parse(JSON.stringify(used.stored))), { name: 'Roadmap' }), plan, 'plan: the board is read, never modified')

  const before = w.store.version
  const res = applyImport(w.store, plan)
  t.eq(res.counts, { lists: 4, cards: 7, checks: 6, labels: 7, archived: 4, labelsReused: 0 }, 'apply: counts')
  t.eq(res.numbers, { first: 1, last: 11 }, 'apply: the numbers the cards got')
  t.eq([w.events.length, w.events[0].origin, w.events[0].label], [1, 'local', 'Import board'], 'apply: ONE transaction, labelled Import board')
  t.eq(w.events[0].changes.filter((c) => c.kind !== 'create').map((c) => c.id), ['ws'], 'apply: everything but the counter is a create')
  t.ok(w.store.version > before && w.store.canUndo, 'apply: the store changed and can undo')
  const board = w.store.get(res.boardId)
  t.eq([board.type, board.name], ['board', 'Roadmap'], 'apply: boardId is the new board')
  t.eq(liveCount(w.store), { board: 1, list: 4, card: 11, check: 6, label: 7 }, 'apply: the records that exist')
  const b = boardOf(w.store, res.boardId)
  t.eq(b.map((l) => l.name), ['To do', 'Doing', 'Done', 'Someday'], 'apply: lists keep their order')
  t.eq(b.map((l) => titles(l.cards)), [['Write the importer', 'Ship v1.2', 'Spaces around', 'Sprint card B', 'Sprint card A', 'Old idea'], ['Dark theme', 'Touch dragging'], ['Set up repo', 'First board', 'Fixed typo'], []], 'apply: cards keep their order, archived ones after the cards on the board')
  t.eq(b.map((l) => l.cards.map((c) => w.store.value(c, 'archived'))), [[false, false, false, true, true, true], [false, false], [false, false, true], []], 'apply: archived cards are archived')
  t.eq(b.map((l) => [w.store.value(l.list, 'wip'), w.store.value(l.list, 'doneRule'), w.store.value(l.list, 'collapsed'), w.store.value(l.list, 'archived')]), [[null, false, false, false], [3, false, false, false], [null, true, false, false], [null, false, true, false]], 'apply: list.wip, list.doneRule, list.collapsed')
  t.eq(b.map((l) => l.cards.map((c) => c.num)), [[10, 3, 9, 6, 4, 8], [7, 11], [1, 2, 5], []], 'apply: fresh numbers in the order of the old ones (12 and 13 became 10 and 11)')
  t.eq(w.store.value(w.store.get('ws'), 'cardSeq'), 11, 'apply: ws.cardSeq is the last number given')
  t.eq(mentions(res.warnings, 'The cards get new numbers, #1 to #11, in the order of their old ones (#1 to #13). The old numbers are not kept'), 1, 'apply: says that the old numbers are not kept')
  t.eq(res.warnings.length, 4, 'apply: the plan\u2019s warnings and the one about numbers')

  const labelOf = (name, color) => w.store.list('label').find((l) => w.store.value(l, 'name') === name && w.store.value(l, 'color') === color).id
  const first = b[0].cards[0]
  t.eq([first.title, first.desc, first.due, first.labels, first.done, first.doneAt], ['Write the importer', 'Read **clean** first.\n\n- [ ] fixtures', '2026-12-31', [labelOf('feature', 'blue'), labelOf('bug', 'red')].sort(), undefined, undefined], 'apply: title, description, due date, labels as a set of label ids')
  t.eq(b[0].cards[1].labels, [labelOf('later', 'gray')], 'apply: a label the user made, by its plugin id')
  t.eq(b[2].cards[1].labels, [labelOf(null, 'green')], 'apply: an unnamed colour label')
  t.eq(w.store.children(first.id, 'check').map((k) => [k.text, w.store.value(k, 'done')]), [['Read clean', true], ['Write fixtures', false]], 'apply: checklist items in order, with their marks')
  t.eq(w.store.children(b[1].cards[0].id, 'check').map((k) => k.text), ['Tokens', 'Contrast', 'Switch'], 'apply: a second checklist, in order')
  const typo = b[2].cards[2]
  t.eq([typo.done, typo.doneAt, typo.archived, typo.archivedAt], [true, '2026-11-07T00:00:00.000Z', true, '2026-12-04T00:00:00.000Z'], 'apply: done, doneAt, archived, archivedAt on an archived card')
  t.eq([b[0].cards[5].archived, b[0].cards[5].archivedAt], [true, undefined], 'apply: no archive time where the plugin had none')
  t.eq(w.store.value(w.store.get('ws'), 'settings'), null, 'apply: the workspace\u2019s clean-up setting is not touched')
  healthy(w, 'after the import')

  // ---- one undo takes the whole import back, one redo brings it back ----
  const ids = { lists: b.map((l) => l.list.id), cards: b.map((l) => l.cards.map((c) => c.id)), labels: w.store.list('label').map((l) => l.id) }
  const undone = w.store.undo()
  t.eq(undone.skipped, 0, 'undo: nothing is skipped')
  t.eq(liveCount(w.store), { board: 0, list: 0, card: 0, check: 0, label: 0 }, 'undo: ONE undo removes the board, its lists, cards, checklist items and labels')
  t.eq([w.store.canUndo, w.store.canRedo], [false, true], 'undo: the import was one step')
  t.eq(w.store.value(w.store.get('ws'), 'cardSeq'), 11, 'undo: the counter stays (numbers are never handed out twice)')
  const redone = w.store.redo()
  t.eq(redone.skipped, 0, 'redo: nothing is skipped')
  t.eq(liveCount(w.store), { board: 1, list: 4, card: 11, check: 6, label: 7 }, 'redo: ONE redo brings everything back')
  const again = boardOf(w.store, res.boardId)
  t.eq([again.map((l) => l.list.id), again.map((l) => l.cards.map((c) => c.id)), w.store.list('label').map((l) => l.id)], [ids.lists, ids.cards, ids.labels], 'redo: the same records in the same order')
  t.eq(again.map((l) => l.cards.map((c) => c.num)), [[10, 3, 9, 6, 4, 8], [7, 11], [1, 2, 5], []], 'redo: with the same numbers')
  healthy(w, 'after undo and redo')

  // ---- the same board again: a second board, the labels reused ----
  const plan2 = planImport(found.boards[0], { name: 'Roadmap', store: w.store })
  t.eq([plan2.fromStore, plan2.warnings.length], [2, 5], 'again: with a store the plan also says what the workspace adds')
  t.eq(mentions(plan2.warnings, 'A board named \u201cRoadmap\u201d is already in this workspace'), 1, 'again: the plan warns that this makes a second board')
  t.eq(mentions(plan2.warnings, 'new numbers, #12 to #22'), 1, 'again: the plan says which numbers the cards will get')
  const res2 = applyImport(w.store, plan2)
  t.ok(res2.boardId !== res.boardId && w.store.list('board').length === 2, 'again: importing the same board twice makes a second board')
  t.eq(res2.counts, { lists: 4, cards: 7, checks: 6, labels: 0, archived: 4, labelsReused: 7 }, 'again: no label is created a second time')
  t.eq(w.store.list('label').map((l) => l.id), ids.labels, 'again: the labels are the ones the first import made')
  t.eq(res2.warnings, plan2.warnings, 'again: the result repeats the warnings once, not twice')
  t.eq(res2.numbers, { first: 12, last: 22 }, 'again: numbers go on after the ones in use')
  t.eq(boardOf(w.store, res2.boardId).map((l) => l.cards.map((c) => c.num)), [[21, 14, 20, 17, 15, 19], [18, 22], [12, 13, 16], []], 'again: the second board\u2019s numbers, in the plugin\u2019s order')
  t.eq(boardOf(w.store, res2.boardId)[0].cards[0].labels, first.labels, 'again: its cards carry the same label records')
  healthy(w, 'after a second import')
  w.store.undo()
  t.eq([w.store.list('board').length, w.store.list('label').length, w.store.list('card').length], [1, 7, 11], 'again: undo removes the second board and leaves the first, with the labels it shares')
  healthy(w, 'after undoing the second import')
}

// ---------------------------------------------------------------------------------------------------------
// Into a workspace that is in use: labels are reused, what was there is left alone
// ---------------------------------------------------------------------------------------------------------
{
  const w = world({ seed: 3 })
  const own = w.store.tx('seed', (x) => {
    const bug = x.create('label', { name: 'bug', color: 'red' })
    const green = x.create('label', { color: 'green' })
    const other = x.create('label', { name: 'bug', color: 'blue' }) // same name, another colour: not the same label
    const laterPink = x.create('label', { name: 'later', color: 'pink' })
    const board = x.create('board', { name: 'Mine' })
    const list = x.create('list', { board, name: 'To do' })
    const cards = [1, 2, 3].map((n) => x.create('card', { list, title: 'mine ' + n, labels: [bug] }))
    return { bug, green, other, laterPink, board, list, cards }
  })
  w.store.tx('delete a card', (x) => x.remove(own.cards[2])) // its number, 3, stays taken
  const was = new Map(w.store.data().records.map((r) => [r.id, r]))
  const plan = planImport({ name: 'From offidia', data: used.stored }, { store: w.store })
  t.eq(mentions(plan.warnings, 'new numbers, #4 to #14'), 1, 'in use: numbers start after the largest one handed out')
  t.eq(mentions(plan.warnings, 'is already in this workspace'), 0, 'in use: no warning when no board has that name')
  const res = applyImport(w.store, plan)
  t.eq(res.counts, { lists: 4, cards: 7, checks: 6, labels: 5, archived: 4, labelsReused: 2 }, 'in use: an existing label with the same name and colour is reused, the others are created')
  const b = boardOf(w.store, res.boardId)
  t.eq(b[0].cards[0].labels.includes(own.bug) && !b[0].cards[0].labels.includes(own.other), true, 'in use: the card carries the existing red "bug", not the blue one')
  t.eq(b[2].cards[1].labels, [own.green], 'in use: the existing unnamed green label is reused')
  t.eq(w.store.list('label', { where: { name: 'later' } }).length, 2, 'in use: "later" in gray is a new label beside "later" in pink')
  t.eq(names(w.store.list('board')), ['Mine', 'From offidia'], 'in use: the imported board comes after the boards that were there')
  t.eq(b.flatMap((l) => l.cards.map((c) => c.num)).sort((x, y) => x - y), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 'in use: fresh numbers after the ones in use, the deleted card\u2019s included')
  const touched = w.store.data().records.filter((r) => was.has(r.id) && was.get(r.id) !== r).map((r) => r.id)
  t.eq(touched, ['ws'], 'in use: every record that was there is the same object, except the counter\u2019s')
  healthy(w, 'in use')
  const undone = w.store.undo()
  t.eq(undone.skipped, 0, 'in use: undo skips nothing')
  t.eq(liveCount(w.store), { board: 1, list: 1, card: 2, check: 0, label: 4 }, 'in use: undo leaves exactly what was there, the reused labels included')
  t.eq(w.store.get(own.cards[0]).labels, [own.bug], 'in use: an old card still has its label after the undo')
  w.store.redo()
  t.eq(liveCount(w.store), { board: 2, list: 5, card: 13, check: 6, label: 9 }, 'in use: redo brings the import back')
  healthy(w, 'in use, after undo and redo')
}

// ---------------------------------------------------------------------------------------------------------
// A new board, never edited: the block holds the plugin's DEFAULT as it is (no version, no archive)
// ---------------------------------------------------------------------------------------------------------
{
  const w = world()
  const plan = planImport(JSON.parse(JSON.stringify(plugin().DEFAULT)))
  t.eq([plan.board.name, plan.counts, plan.warnings], ['Imported board', { lists: 3, cards: 0, checks: 0, labels: 6, archived: 0 }, []], 'default: three empty lists, six unnamed labels, nothing to warn about')
  const res = applyImport(w.store, plan)
  t.eq([names(w.store.children(res.boardId, 'list')), res.numbers, res.warnings], [['To do', 'Doing', 'Done'], null, []], 'default: imports as an empty board')
  t.eq(w.store.list('label').map((l) => [l.name === undefined ? 'no name' : l.name, w.store.value(l, 'color')]).sort((a, b) => (a[1] < b[1] ? -1 : 1)), ['blue', 'green', 'orange', 'purple', 'red', 'yellow'].map((color) => ['no name', color]), 'default: the six unnamed colour labels')
  healthy(w, 'default board')
}

// ---------------------------------------------------------------------------------------------------------
// Numbers that need no change stay, and nothing is said about them
// ---------------------------------------------------------------------------------------------------------
{
  const p = plugin(5)
  const state = p.clean(null)
  for (const title of ['one', 'two', 'three']) state.lists[0].cards.push(p.newCard(state, title, 0))
  const w = world()
  const res = applyImport(w.store, planImport(p.stored(state)))
  t.eq([w.store.list('card').map((c) => c.num), mentions(res.warnings, 'new numbers')], [[1, 2, 3], 0], 'numbers: 1, 2, 3 in an empty workspace stay 1, 2, 3 without a warning')
  // cards from before the plugin numbered them: its loader gives them the next free numbers, in board order
  const old = { labels: [], lists: [{ id: 'a', name: 'A', cards: [{ id: 'c1', title: 'no number' }, { id: 'c2', title: 'seven', n: 7 }] }, { id: 'b', name: 'B', cards: [{ id: 'c3', title: 'none either' }] }], seq: 3 }
  const plan = planImport(old)
  t.eq(plan.cards.map((c) => [c.title, c.oldNum, c.rank]), [['no number', 8, 2], ['seven', 7, 1], ['none either', 9, 3]], 'numbers: a card without a number takes the next free one, as the plugin\u2019s loader does')
  t.eq(plugin().clean(old).lists.flatMap((l) => l.cards.map((c) => c.n)), [8, 7, 9], 'numbers: and that is what the plugin does')
  // two cards with one number (a hand edit): both come, in board order
  const twice = planImport({ labels: [], lists: [{ name: 'A', cards: [{ title: 'x', n: 2 }, { title: 'y', n: 2 }, { title: 'z', n: 1 }] }] })
  t.eq(twice.cards.map((c) => c.rank), [2, 3, 1], 'numbers: cards that share a number keep their board order')
}

// ---------------------------------------------------------------------------------------------------------
// The archive: where a card goes when its list is gone
// ---------------------------------------------------------------------------------------------------------
{
  const card = (title, from, at) => ({ id: title, title, from, at })
  // no list is left at all: the plugin makes one, named after the list the card came from
  const lone = planImport({ labels: [], lists: [], archive: [card('a', 'Sprint 3', S0), card('b', 'Sprint 4', S0), card('c', 'Sprint 3', S0)] })
  t.eq([lone.lists, lone.cards.map((c) => c.listIndex), lone.counts], [[{ name: 'Sprint 3' }], [0, 0, 0], { lists: 1, cards: 0, checks: 0, labels: 0, archived: 3 }], 'archive: without lists, one list named after the first archived card\u2019s list holds them all')
  t.eq([mentions(lone.warnings, 'a list named \u201cSprint 3\u201d was made'), mentions(lone.warnings, '1 archived card came from a list that is gone (\u201cSprint 4\u201d). It is attached to the first list, \u201cSprint 3\u201d, where the plugin would have restored it.')], [1, 1], 'archive: both moves are said')
  const nameless = planImport({ lists: [], archive: [card('a', '', 0)] })
  t.eq(nameless.lists, [{ name: 'Restored' }], 'archive: without lists and without a name the list is "Restored", the plugin\u2019s word')
  const unnamed = planImport({ lists: [{ cards: [] }], archive: [card('a', 'Gone', 0), card('b', 'Gone', 0)] })
  t.eq(mentions(unnamed.warnings, '2 archived cards came from a list that is gone (\u201cGone\u201d). They are attached to the first list where the plugin would have restored them.'), 1, 'archive: the sentence for a first list without a name')
  // names are compared the way the plugin compares them: exactly, the first list of that name wins
  const twins = planImport({ lists: [{ name: 'Done', cards: [] }, { name: 'done', cards: [] }, { name: 'Done', cards: [] }, { name: '', cards: [] }], archive: [card('a', 'done', S0), card('b', 'Done', S0), card('c', 'DONE', S0), card('d', '', S0), card('e', undefined, S0)] })
  t.eq(twins.cards.map((c) => c.listIndex), [1, 0, 0, 3, 3], 'archive: exact name, first match; a list without a name matches a card without one')
  // the plugin compares the names as it holds them: untrimmed, and cut to 120 characters when the board loads
  const wide = 'w'.repeat(130)
  const spaced = planImport({ lists: [{ name: 'First', cards: [] }, { name: ' Done ', cards: [] }, { name: wide, cards: [] }], archive: [card('a', ' Done ', S0), card('b', 'Done', S0), card('c', wide.slice(0, 120), S0), card('d', wide, S0)] })
  t.eq([spaced.cards.map((c) => c.listIndex), names(spaced.lists)], [[1, 0, 2, 2], ['First', 'Done', wide]], 'archive: names are matched as the plugin holds them, and stored as the registry holds them')
  t.eq(plugin().clean({ lists: [{ name: wide }], archive: [card('d', wide, S0)] }).archive[0].from, plugin().clean({ lists: [{ name: wide }] }).lists[0].name, 'archive: and that is how the plugin holds them')
  const w = world()
  const res = applyImport(w.store, lone)
  t.eq(boardOf(w.store, res.boardId).map((l) => [l.name, titles(l.cards), l.cards.every((c) => c.archived === true && c.archivedAt === new Date(T0).toISOString())]), [['Sprint 3', ['a', 'b', 'c'], true]], 'archive: imported in archive order, archived, with their archive time')
  healthy(w, 'archive only')
}

// ---------------------------------------------------------------------------------------------------------
// The workspace's own clean-up setting
// ---------------------------------------------------------------------------------------------------------
{
  const w = world()
  w.store.tx('settings', (x) => x.update('ws', { settings: { purgeDays: 90, archiveDays: 25 } }))
  const plan = planImport(used.stored, { store: w.store, now: T0 })
  t.eq(mentions(plan.warnings, 'This workspace deletes cards 25 days after they were archived. 2 archived cards of this board are older than that'), 1, 'clean-up: warns before the import that old archived cards will be deleted')
  const res = applyImport(w.store, plan, { now: T0 })
  t.eq(mentions(res.warnings, 'This workspace deletes cards 25 days'), 1, 'clean-up: and after it, once')
  t.eq(w.store.value(w.store.get('ws'), 'settings'), { purgeDays: 90, archiveDays: 25 }, 'clean-up: the import does not change the setting')
  w.store.maintain()
  t.eq([w.store.list('card').length, w.store.list('card', { archived: true }).map((c) => c.title).sort()], [9, ['Fixed typo', 'Old idea']], 'clean-up: and that is what maintenance then does')
  t.eq(planImport(used.stored, { store: w.store, now: T0 - 100 * DAY * 1000 }).warnings.filter((x) => x.includes('This workspace deletes')).length, 0, 'clean-up: no warning when no archived card is that old')
}

// ---------------------------------------------------------------------------------------------------------
// Damaged and hostile boards
// ---------------------------------------------------------------------------------------------------------
{
  // every field of the wrong type
  const wrong = {
    v: '1', labels: 'none', archive: { 0: 'x' }, purge: 31, seq: 'many', extra: true,
    lists: [null, 5, 'x', [], {
      id: 7, name: 42, limit: '5', done: 'yes', collapsed: 1, colour: 'red',
      cards: [null, 7, 'card', {
        id: {}, title: { toString: 1 }, desc: 99, labels: 'l-red', due: 20261224, done: 'no', checklist: { 0: 1 }, n: '3', created: 'x', doneAt: -5, at: 9, from: 'x',
      }, { title: ['a'], desc: { a: 1 }, labels: [1, null, {}], due: true, checklist: [null, 3, { text: 5, done: 'x' }, { text: { a: 1 } }, { text: '   ' }], n: 2.5, created: 1.5, doneAt: 'now' }],
    }, { name: 'Second', cards: 'none', limit: 2.5 }, { name: 'Third', limit: 5000 }],
  }
  const plan = planImport(wrong)
  t.eq(planFaults(plan), [], 'wrong types: the plan is still valid')
  t.eq(plan.lists, [{ name: '42', doneRule: true, collapsed: true }, { name: 'Second' }, { name: 'Third', wip: 999 }], 'wrong types: what is not a list is left out; a number is read as text, as the plugin reads it')
  t.eq(plan.cards.map((c) => [c.title, c.desc, c.done, c.due, c.doneAt]), [['Untitled', '99', true, undefined, undefined], ['Untitled', undefined, undefined, undefined, undefined]], 'wrong types: cards come with what could be read')
  t.eq(plan.checks, [{ cardIndex: 1, text: '5', done: true }], 'wrong types: checklist items that are not items are left out')
  const said = (text) => mentions(plan.warnings, text) === 1
  t.ok(said('marked as version \u201c1\u201d'), 'wrong types: says the version is unknown', plan.warnings.join(' | '))
  t.ok(said('Fields of the board that this import does not know were left out: \u201cextra\u201d'), 'wrong types: unknown board fields are named')
  t.ok(said('Fields of lists that this import does not know were left out: \u201ccolour\u201d'), 'wrong types: unknown list fields are named')
  t.ok(said('Fields of cards that this import does not know were left out: \u201cat\u201d, \u201cfrom\u201d'), 'wrong types: unknown card fields are named')
  t.ok(said('\u201clabels\u201d was not a list in 1 place') && said('\u201carchive\u201d was not a list in 1 place') && said('\u201ccards\u201d was not a list in 1 place') && said('\u201cchecklist\u201d was not a list in 1 place') && said('\u201clabels of a card\u201d was not a list in 1 place'), 'wrong types: says what was not a list')
  t.ok(said('4 entries in \u201clists\u201d were not what belongs there') && said('3 entries in \u201ccards\u201d') && said('2 entries in \u201cchecklist\u201d'), 'wrong types: counts the entries left out')
  t.ok(said('2 card titles that were not text') && said('1 description that was not text') && said('1 checklist item that was not text'), 'wrong types: says which texts were not text')
  t.ok(said('2 cards without a title are named \u201cUntitled\u201d') && said('2 checklist items without text were left out'), 'wrong types: empty titles and empty items')
  t.ok(said('3 labels on cards pointed to no label') && said('2 due dates were not a real date') && said('2 completion times could not be read') && said('2 card limits were not a whole number'), 'wrong types: labels, dates, times and limits that could not be read')
  t.ok(said('clean-up setting (\u201c31\u201d) is not one the plugin offers'), 'wrong types: an unknown clean-up setting')
  const w = world()
  const res = applyImport(w.store, plan)
  t.eq(res.counts, { lists: 3, cards: 2, checks: 1, labels: 0, archived: 0, labelsReused: 0 }, 'wrong types: it imports')
  healthy(w, 'wrong types')
}
{
  // texts over the registry's limits are cut, with a warning; a cut never splits a character
  const long = (n) => 'x'.repeat(n)
  const face = '\ud83d\ude00'
  const board = {
    labels: [{ id: 'a', name: long(100), color: 'red' }],
    lists: [{ name: long(300), cards: [
      { title: long(600), desc: long(150000), labels: ['a'], checklist: [{ text: long(700) }] },
      { title: long(499) + face + 'tail' },
      { title: long(499) + ' ' + long(50) },
      { title: ' ' + long(500) + ' ' },
    ] }],
  }
  const plan = planImport({ name: long(250), data: board })
  t.eq([plan.board.name.length, plan.labels[0].name.length, plan.lists[0].name.length, plan.cards[0].title.length, plan.cards[0].desc.length, plan.checks[0].text.length], [TYPES.board.fields.name.max, TYPES.label.fields.name.max, TYPES.list.fields.name.max, TYPES.card.fields.title.max, 100000, TYPES.check.fields.text.max], 'long: every text is cut to its field\u2019s limit')
  t.eq(plan.cards[1].title, long(499), 'long: a cut never leaves half of a character')
  t.eq(plan.cards[2].title, long(499), 'long: a cut that ends in a space is trimmed again')
  t.eq(plan.cards[3].title, long(500), 'long: a title of exactly 500 characters with spaces around it is not cut')
  t.eq([mentions(plan.warnings, '3 card titles were longer than 500 characters and were cut'), mentions(plan.warnings, '1 description was longer than 100000 characters'), mentions(plan.warnings, '1 label name was longer than 60'), mentions(plan.warnings, '1 list name was longer than 200'), mentions(plan.warnings, '1 checklist item was longer than 500'), mentions(plan.warnings, '1 board name was longer than 200')], [1, 1, 1, 1, 1, 1], 'long: each cut is counted in a warning')
  t.eq(planFaults(plan), [], 'long: the plan is valid')
  const w = world()
  applyImport(w.store, plan)
  healthy(w, 'long texts')
}
{
  // ids that repeat, labels that point nowhere, colours and names that are properties of every object
  const board = {
    labels: [
      { id: 'dup', name: 'first', color: 'red' }, { id: 'dup', name: 'second', color: 'blue' }, { id: 'constructor', name: 'ctor', color: 'constructor' },
      { id: '__proto__', name: 'proto', color: '__proto__' }, { id: 'toString', name: 'ts', color: 'toString' }, { id: 'bad id!', name: 'unreachable', color: 'mauve' },
      { id: 'twin1', name: 'same', color: 'teal' }, { id: 'twin2', name: ' same ', color: 'teal' }, { id: 'num', name: 'n', color: 5 }, { id: 'none', name: 'plain' },
    ],
    lists: [
      { id: 'L', name: 'constructor', cards: [
        { id: 'c', title: 'one', labels: ['dup', 'dup', 'nope', 'bad id!', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'twin1', 'twin2'] },
        { id: 'c', title: 'two', labels: ['twin2'] },
      ] },
      { id: 'L', name: '__proto__', cards: [{ id: 'c', title: 'three' }] },
    ],
    archive: [{ id: 'c', title: 'four', from: '__proto__', at: S0 }, { id: 'x', title: 'five', from: 'toString', at: S0 }, { id: 'y', title: 'six', from: 'constructor', at: S0 }],
  }
  const text = JSON.stringify(board).replace('"id":"num"', '"__proto__":{"polluted":true},"id":"num"')
  const parsed = parsePluginBoards(text)
  const plan = planImport(parsed.boards[0])
  t.eq(plan.labels.map((l) => [l.name, l.color]), [['first', 'red'], ['second', 'blue'], ['ctor', 'gray'], ['proto', 'gray'], ['ts', 'gray'], ['unreachable', 'gray'], ['same', 'teal'], ['n', 'gray'], ['plain', 'gray']], 'hostile: every colour is one of the nine, the rest gray; labels equal in name and colour are one')
  t.ok(plan.labels.every((l) => COLORS.includes(l.color)), 'hostile: colours come from the registry')
  t.eq(plan.cards[0].labelIndexes, [0, 2, 3, 4, 6], 'hostile: a repeated label id means the first label; ids that name nothing are left out')
  t.eq(plan.cards[1].labelIndexes, [6], 'hostile: both ids of a merged label lead to it')
  t.eq(plan.cards.map((c) => [c.title, c.listIndex]), [['one', 0], ['two', 0], ['three', 1], ['four', 1], ['five', 0], ['six', 0]], 'hostile: cards with one id are all imported; list names like __proto__ and constructor are only names')
  t.eq([mentions(plan.warnings, '5 labels had a colour Planfile does not have'), mentions(plan.warnings, '1 label had the same name and colour'), mentions(plan.warnings, '3 labels on cards pointed to no label'), mentions(plan.warnings, 'Fields of labels that this import does not know were left out: \u201c__proto__\u201d')], [1, 1, 1, 1], 'hostile: each of these is said')
  t.ok({}.polluted === undefined && Object.prototype.polluted === undefined && plan.labels.every((l) => l.polluted === undefined), 'hostile: a "__proto__" key in the text changes no prototype')
  t.eq(planFaults(plan), [], 'hostile: the plan is valid')
  const w = world()
  const res = applyImport(w.store, plan)
  t.eq(res.counts, { lists: 2, cards: 3, checks: 0, labels: 9, archived: 3, labelsReused: 0 }, 'hostile: it imports')
  healthy(w, 'hostile ids and names')
}
{
  // dates and times the plugin lets through and the registry does not
  const c = (more) => ({ title: 't', ...more })
  const board = { lists: [{ name: 'L', cards: [
    c({ due: '2026-13-45' }), c({ due: '0000-00-00' }), c({ due: '2026-02-30' }), c({ due: 'tomorrow' }), c({ due: '2026-12-24T10:00' }), c({ due: '2026-12-24' }),
    c({ done: true, doneAt: 1e18 }), c({ done: true, doneAt: 253402300800 }), c({ done: true, doneAt: 253402300799 }), c({ done: true, doneAt: 1 }), c({ doneAt: S0 }), c({ done: true }),
    c({ created: 8.64e15 }), c({ created: S0 }),
  ] }], archive: [c({ at: 9e15 }), c({ at: 'yesterday' }), c({ at: S0 + 0.5 })] }
  const plan = planImport(board)
  t.eq(plan.cards.slice(0, 6).map((x) => x.due), [undefined, undefined, '2026-02-30', undefined, undefined, '2026-12-24'], 'dates: only what the plugin showed as a date and the registry takes as one')
  t.eq(plan.cards.slice(6, 12).map((x) => [x.done, x.doneAt]), [[true, undefined], [true, undefined], [true, '9999-12-31T23:59:59.000Z'], [true, '1970-01-01T00:00:01.000Z'], [undefined, undefined], [true, undefined]], 'times: whole seconds up to the year 9999 become instants, others are left out')
  t.eq(plan.cards.slice(14).map((x) => [x.archived, x.archivedAt]), [[true, undefined], [true, undefined], [true, undefined]], 'times: an archive time that cannot be read is left out, the card stays archived')
  t.eq([mentions(plan.warnings, '4 due dates were not a real date'), mentions(plan.warnings, '2 completion times could not be read'), mentions(plan.warnings, '1 completion time on cards that are not complete'), mentions(plan.warnings, '3 archive times could not be read'), mentions(plan.warnings, 'creation date of 2 cards')], [1, 1, 1, 1, 1], 'dates and times: each is said')
  t.eq(planFaults(plan), [], 'dates and times: the plan is valid')
  const w = world()
  applyImport(w.store, plan)
  healthy(w, 'dates and times')
}

// ---------------------------------------------------------------------------------------------------------
// Nothing throws, whatever comes in
// ---------------------------------------------------------------------------------------------------------
{
  const texts = ['', '   ', 'hello', '{', '}{', '[', 'null', 'true', '42', '"text"', '[]', '[1, "a", null, []]', '{}', '{"lists":5}', '{"data":{}}', '\ufeff', 'undefined', '{"lists":[]}{"lists":[]}', '\u0000', 'a'.repeat(100000)]
  let threw = ''
  for (const text of texts) {
    try {
      const out = parsePluginBoards(text)
      if (out.boards.length !== 0 || out.problems.length === 0 || !out.problems.every((p) => typeof p === 'string' && p.length > 0)) threw += ' [' + text.slice(0, 20) + ': ' + JSON.stringify(out).slice(0, 80) + ']'
    } catch (err) {
      threw += ' [' + text.slice(0, 20) + ' threw ' + err.message + ']'
    }
  }
  t.eq(threw, '', 'never throws: text that is not a board gives no board and says why')
  t.eq(mentions(parsePluginBoards('hello').problems, 'The text is not JSON'), 1, 'never throws: text that is not JSON is called that')
  t.eq(mentions(parsePluginBoards('').problems, 'the text is empty'), 1, 'never throws: empty text is called that')
  t.eq(mentions(parsePluginBoards('{"labels":[]}').problems, 'does not look like a board of the kanban plugin'), 1, 'never throws: an object without lists is not a board')
  t.eq(parsePluginBoards('[]').problems, ['The list is empty: there is no board in it.'], 'never throws: an empty list')
  t.eq(parsePluginBoards('[1, {"lists":[]}]').boards.length + parsePluginBoards('[1, {"lists":[]}]').problems.length, 2, 'never throws: a list gives its boards and a problem for each entry that is none')

  const values = [undefined, null, 0, 5, NaN, true, 'x', [], [1], {}, () => 1, Symbol('s'), new Date(0), new Map(), { data: 5 }, { data: null }, { lists: 5 }, { lists: {} }, { name: 5, data: { lists: [] } }, Object.create(null)]
  let bad = ''
  for (const v of values) {
    const tag = typeof v === 'symbol' ? 'symbol' : String(JSON.stringify(v) || typeof v)
    try {
      const out = parsePluginBoards(v)
      if (!Array.isArray(out.boards) || !Array.isArray(out.problems)) bad += ' [parse ' + tag + ']'
      const plan = planImport(v)
      const faults = planFaults(plan)
      if (faults.length) bad += ' [plan ' + tag + ': ' + faults[0] + ']'
      const w = world()
      const res = applyImport(w.store, plan)
      if (w.store.get(res.boardId).name !== 'Imported board') bad += ' [apply ' + tag + ']'
      planImport(used.stored, v)
      parsePluginBoards('{"lists":[]}', v)
    } catch (err) {
      bad += ' [' + tag + ' threw ' + err.message + ']'
    }
  }
  t.eq(bad, '', 'never throws: values that are no text and no board')
  t.eq(mentions(planImport(null).warnings, 'This is not a board of the kanban plugin'), 1, 'never throws: planning something that is no board says so')
  const trap = { get lists() { throw new Error('boom') } }
  t.eq([planImport(trap).counts.lists, mentions(planImport(trap).warnings, 'The board could not be read: boom')], [0, 1], 'never throws: not even for an object that throws when read')
  t.eq(planImport(used.stored, { store: { list: 5 } }).counts.cards, 7, 'never throws: a store that is none costs only its warnings')
}
{
  // random boards: every key of the plugin's vocabulary with every kind of value
  const rand = seeded(2026)
  const pick = (xs) => xs[Math.floor(rand() * xs.length)]
  const strings = ['', ' ', 'x', 'To do', 'l-red', 'l-blue', 'todo', '2026-12-24', '2026-99-99', 'red', 'gray', 'constructor', '__proto__', 'a'.repeat(700), '\ud83d', '\u0000', '  padded  ', 'line\nbreak']
  const numbers = [0, 1, 2, 7, -1, 2.5, 30, 90, 365, 999, 1e9, 1766534400, 1e18, Number.MAX_SAFE_INTEGER]
  const keys = ['v', 'labels', 'lists', 'archive', 'purge', 'seq', 'id', 'name', 'color', 'limit', 'done', 'collapsed', 'cards', 'title', 'desc', 'due', 'checklist', 'n', 'created', 'doneAt', 'at', 'from', 'text', 'data', '__proto__', 'x']
  const junk = (depth) => {
    const r = rand()
    if (r < 0.1) return null
    if (r < 0.2) return rand() < 0.5
    if (r < 0.4) return pick(numbers)
    if (r < 0.65 || depth > 3) return pick(strings)
    if (r < 0.8) return Array.from({ length: Math.floor(rand() * 4) }, () => junk(depth + 1))
    const o = {}
    for (let i = Math.floor(rand() * 5); i > 0; i--) Object.defineProperty(o, pick(keys), { value: junk(depth + 1), enumerable: true, writable: true, configurable: true })
    return o
  }
  const maybe = (good) => (rand() < 0.7 ? good() : junk(0))
  const item = () => ({ id: maybe(() => pick(strings)), text: maybe(() => pick(strings)), done: maybe(() => rand() < 0.5) })
  const card = () => ({ id: maybe(() => pick(strings)), title: maybe(() => pick(strings)), desc: maybe(() => pick(strings)), labels: maybe(() => [pick(strings), pick(strings)]), due: maybe(() => pick(strings)), done: maybe(() => rand() < 0.5), checklist: maybe(() => [item(), item()]), n: maybe(() => pick(numbers)), created: maybe(() => pick(numbers)), doneAt: maybe(() => pick(numbers)), at: maybe(() => pick(numbers)), from: maybe(() => pick(strings)) })
  const list = () => ({ id: maybe(() => pick(strings)), name: maybe(() => pick(strings)), limit: maybe(() => pick(numbers)), done: maybe(() => rand() < 0.5), collapsed: maybe(() => rand() < 0.5), cards: maybe(() => [card(), card(), card()]) })
  const label = () => ({ id: maybe(() => pick(strings)), name: maybe(() => pick(strings)), color: maybe(() => pick(strings)) })
  const board = () => ({ v: maybe(() => 1), labels: maybe(() => [label(), label(), label()]), lists: maybe(() => [list(), list()]), archive: maybe(() => [card(), card()]), purge: maybe(() => pick(numbers)), seq: maybe(() => pick(numbers)) })
  const w = world({ seed: 99 })
  let fail = ''
  let imported = 0
  let cards = 0
  const ROUNDS = 400
  for (let i = 0; i < ROUNDS && fail === ''; i++) {
    const b = i % 5 === 4 ? junk(0) : board()
    try {
      const text = JSON.stringify(b)
      const found = parsePluginBoards(text)
      if (!found.problems.every((p) => typeof p === 'string')) fail = 'round ' + i + ': a problem is not text'
      for (const entry of found.boards.concat([b])) {
        const plan = planImport(entry, { store: w.store, now: T0 })
        const faults = planFaults(plan)
        if (faults.length) fail = 'round ' + i + ': ' + faults[0]
        const version = w.store.version
        const res = applyImport(w.store, plan, { now: T0 })
        const c = res.counts
        const made = boardOf(w.store, res.boardId)
        if (made.length !== c.lists || made.reduce((sum, l) => sum + l.cards.length, 0) !== c.cards + c.archived || c.lists !== plan.counts.lists || c.cards !== plan.counts.cards || c.archived !== plan.counts.archived || c.checks !== plan.counts.checks) fail = 'round ' + i + ': counts do not match the records'
        if (w.store.version === version) fail = 'round ' + i + ': nothing was imported'
        imported++
        cards += c.cards + c.archived
        if (i % 3 === 0) {
          const u = w.store.undo()
          if (u.skipped !== 0 || w.store.get(res.boardId) !== undefined) fail = 'round ' + i + ': undo did not remove the board'
          if (i % 6 === 0 && (w.store.redo().skipped !== 0 || w.store.get(res.boardId) === undefined)) fail = 'round ' + i + ': redo did not bring the board back'
        }
      }
    } catch (err) {
      fail = 'round ' + i + ' threw ' + (err.stack || err)
    }
  }
  t.eq(fail, '', 'fuzz: ' + ROUNDS + ' random boards parse, plan and import without a throw, with counts that match the records')
  t.ok(imported >= ROUNDS && cards > 1000, 'fuzz: the random boards held cards (' + imported + ' imports, ' + cards + ' cards)')
  healthy(w, 'fuzz')
}

// ---------------------------------------------------------------------------------------------------------
// applyImport fails as the store fails, and then nothing has changed
// ---------------------------------------------------------------------------------------------------------
{
  const plan = planImport(used.stored)
  const ro = world({ readonly: true })
  t.throws(() => applyImport(ro.store, plan), 'E_READONLY', 'apply: a read-only store refuses the import with E_READONLY')
  t.eq([ro.store.version, ro.events.length], [0, 0], 'apply: and nothing changed')
  const w = world()
  const broken = JSON.parse(JSON.stringify(plan))
  broken.cards[9].listIndex = 99 // a card whose list is not in the plan
  const was = w.store.data()
  t.throws(() => applyImport(w.store, broken), 'E_REQUIRED', 'apply: a plan that names a missing list is refused by the store')
  t.ok(w.store.data() === was && w.events.length === 0 && w.store.list('board').length === 0, 'apply: the failed import left nothing behind, not even the cards before the bad one')
  const invalid = JSON.parse(JSON.stringify(plan))
  invalid.cards[3].due = 'never'
  t.throws(() => applyImport(w.store, invalid), 'E_VALIDATION', 'apply: a plan with an invalid value is refused by the store')
  t.ok(w.store.data() === was, 'apply: and again nothing changed')
  const renamed = applyImport(w.store, plan, { name: '  Other name  ' })
  t.eq(w.store.get(renamed.boardId).name, 'Other name', 'apply: options.name overrides the plan\u2019s board name')
  // a plan whose ranks are missing still gets unique numbers, in plan order
  const w2 = world()
  const noRanks = JSON.parse(JSON.stringify(plan))
  for (const c of noRanks.cards) delete c.rank
  const r2 = applyImport(w2.store, noRanks)
  t.eq(boardOf(w2.store, r2.boardId).map((l) => l.cards.map((c) => c.num)), [[1, 2, 3, 9, 10, 11], [4, 5], [6, 7, 8], []], 'apply: without ranks the cards are numbered in the order of the plan')
  healthy(w2, 'plan without ranks')
}

// ---------------------------------------------------------------------------------------------------------
// An offidia file: the document is JSON in one block of the HTML, a board is the data of a plugin block
// ---------------------------------------------------------------------------------------------------------
const OPEN = '<scr' + 'ipt type="application/offidia+json" id="offidia-doc">'
const CLOSE = '</scr' + 'ipt>'
/** An offidia file as offidia writes it: the document block first, "<" inside it written as \u003c, the app after it. */
function offidiaFile(doc, { body } = {}) {
  const json = body === undefined ? JSON.stringify(doc, null, 1).replace(/</g, '\\u003c') : body
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="generator" content="offidia">\n<title>' + ((doc && doc.title) || 'offidia') + '</title>\n'
    + OPEN + '\n' + json + '\n' + CLOSE + '\n<style>\n:root{--bg:#fff}\n</style>\n</head>\n<body>\n<scr' + 'ipt>\nconst DOC_BLOCK_ID = "offidia-doc"; const x = { "lists": [] }\n' + CLOSE + '\n</body>\n</html>\n'
}
const para = (html) => ({ id: 'b-' + html.length, type: 'p', html })
/**
 * A kanban block as offidia keeps it. The plugin saves with `ctx.update(JSON.parse(pack(state)), snapshot)`, and
 * offidia's block rule keeps `data` as the JSON value it was given, or null when its text is over 256,000
 * characters: so `data` is an object (the board), never text.
 */
const kanban = (data, more) => {
  const text = JSON.stringify(data === undefined ? null : data)
  return { id: 'b-k' + text.length, type: 'plugin', plugin: 'kanban', kind: 'inline', data: text.length <= 256000 ? JSON.parse(text) : null, snap: { text: 'To do (0)', html: '<b>To do</b> (0)' }, ...more }
}
const page = (id, title, blocks, more) => ({ id, title, icon: '', parent: null, created: '2026-12-01T09:00:00.000Z', blocks, ...more })
const docOf = (pages, more) => ({ format: 'offidia/notes', version: 1, docId: 'd-test', title: 'My notes', home: pages.length ? pages[0].id : null, pages, assets: {}, ...more })
const small = (title) => ({ v: 1, labels: [], lists: [{ id: 'todo', name: 'To do', cards: [{ id: 'c1', title, n: 1 }] }], seq: 1 })
{
  // zero boards
  const none = parsePluginBoards(offidiaFile(docOf([page('p-1', 'Start', [para('Hello <b>world</b>')]), page('p-2', 'More', [])])))
  t.eq(none, { boards: [], problems: ['No kanban board was found in this offidia document (2 pages looked at).'] }, 'offidia file: no board')

  // one board: a board page (the plugin's page type is one full-page block)
  const one = parsePluginBoards(offidiaFile(docOf([page('p-1', 'Start', [para('x')]), page('p-2', 'Roadmap', [kanban(used.stored, { kind: 'board', full: true })])])))
  t.eq([one.problems, one.boards.length], [[], 1], 'offidia file: one board, no problem')
  t.eq([one.boards[0].name, one.boards[0].where, one.boards[0].kind], ['Roadmap', 'page', 'page'], 'offidia file: a board page is named after its page')
  t.eq(one.boards[0].data, used.stored, 'offidia file: the board is the block\u2019s data')
  const w = world()
  const res = applyImport(w.store, planImport(one.boards[0], { store: w.store }))
  t.eq([w.store.get(res.boardId).name, res.counts], ['Roadmap', { lists: 4, cards: 7, checks: 6, labels: 7, archived: 4, labelsReused: 0 }], 'offidia file: and imports under the page\u2019s name')
  healthy(w, 'from an offidia file')

  // several boards, and everything else a document can hold
  const doc = docOf([
    page('p-1', 'Start', [para('x < y'), kanban(small('inline one')), para('between'), kanban(small('inline two')), { id: 'b-o', type: 'plugin', plugin: 'word-count', kind: 'count', data: { lists: [] } }]),
    page('p-2', 'Roadmap', [kanban(used.stored, { kind: 'board', full: true })]),
    page('p-3', '', [kanban(plugin().DEFAULT)]),
    page('p-db', 'Tasks', [], { db: { props: [{ id: 'title', name: 'Name', type: 'title' }, { id: 'c-st', name: 'Status', type: 'status', options: [{ id: 'o-1', name: 'To do', color: 'default', group: 'todo' }] }], views: [{ id: 'v-1', name: 'Table', type: 'table' }, { id: 'v-2', name: 'Kanban', type: 'plugin', plugin: 'kanban', kind: 'kanban' }] } }),
    page('p-row', 'A task', [kanban(small('in a row page'))], { parent: 'p-db', props: { 'c-st': 'o-1' } }),
    page('p-4', 'Linked', [{ id: 'b-db', type: 'database', db: 'p-db', views: [{ id: 'v-3', name: 'Board', type: 'plugin', plugin: 'kanban', kind: 'kanban' }, { id: 'v-4', name: 'Other', type: 'plugin', plugin: 'chart', kind: 'chart' }] }]),
    page('p-5', 'Broken', [kanban(null), { id: 'b-e', type: 'plugin', plugin: 'kanban', kind: 'inline', data: {} }, null, 'x']),
    null, 'junk',
  ], {
    trash: [{ id: 'tr-1', at: '2026-12-11T17:20:00.000Z', root: 'p-old', from: 'p-1', pos: -1, pages: [page('p-old', 'Old plans', [kanban(small('trashed'))])] }],
    templates: [{ id: 'tpl-1', name: 'Sprint', icon: '', created: '2026-12-05T09:00:00.000Z', root: 'p-tpl', pages: [page('p-tpl', 'Sprint board', [kanban(small('template'), { kind: 'board', full: true })])] }],
    history: [{ id: 'h-1', page: 'p-2', at: '2026-12-10T10:00:00.000Z', kind: 'manual', title: 'Roadmap', icon: '', blocks: [kanban(small('older version'))] }, { id: 'h-2', page: 'p-1', at: '2026-12-10T10:00:00.000Z', kind: 'auto', title: 'Start', blocks: [para('x')] }],
    pluginData: { kanban: { storage: { views: { 'p-db:v-2': { limits: { 'To do': 3 } } } } } },
  })
  const file = offidiaFile(doc)
  const many = parsePluginBoards(file)
  t.eq(many.boards.map((b) => [b.name, b.where, b.kind]), [['Start', 'page', 'inline'], ['Start (2)', 'page', 'inline'], ['Roadmap', 'page', 'page'], ['Untitled', 'page', 'inline'], ['A task', 'page', 'inline']], 'offidia file: every kanban block on a page is a board, named after its page; a second one on a page is numbered')
  t.eq(many.boards.map((b) => listOrNull(b.data)), ['inline one', 'inline two', 'Write the importer', null, 'in a row page'], 'offidia file: each with its own data, in page order')
  t.eq(many.problems.length, 5, 'offidia file: five things were found and not listed', many.problems.join(' | '))
  t.eq([mentions(many.problems, '2 kanban blocks in the document hold no board data'), mentions(many.problems, '1 board on pages in the offidia trash was not listed'), mentions(many.problems, '1 board in offidia page templates was not listed'), mentions(many.problems, '1 earlier version of boards in the offidia page history was not listed'), mentions(many.problems, '2 Kanban views of a database (\u201cTasks\u201d, \u201cLinked\u201d) cannot be imported')], [1, 1, 1, 1, 1], 'offidia file: empty blocks, the trash, templates, the history and database views are each said')
  const all = parsePluginBoards(file, { all: true })
  t.eq([all.boards.length, all.boards.slice(5).map((b) => [b.name, b.where, b.kind]), all.problems.length], [7, [['Old plans', 'trash', 'inline'], ['Sprint board', 'template', 'page']], 3], 'offidia file: with { all: true } the boards in the trash and in templates are listed too')
  const w2 = world()
  const done = many.boards.map((b) => applyImport(w2.store, planImport(b, { store: w2.store })))
  t.eq([names(w2.store.list('board')), done.map((r) => r.counts.cards + r.counts.archived)], [['Start', 'Start (2)', 'Roadmap', 'Untitled', 'A task'], [1, 1, 11, 0, 1]], 'offidia file: all boards of a file import one after the other')
  t.eq(done.map((r) => r.numbers), [{ first: 1, last: 1 }, { first: 2, last: 2 }, { first: 3, last: 13 }, null, { first: 14, last: 14 }], 'offidia file: each board takes the next numbers')
  t.eq(w2.store.list('label').length, 9, 'offidia file: the four unnamed colours that two of the boards have are shared (7 labels, and unnamed red and blue)')
  healthy(w2, 'several boards from one file')
  for (let i = 0; i < done.length; i++) w2.store.undo()
  t.eq(liveCount(w2.store), { board: 0, list: 0, card: 0, check: 0, label: 0 }, 'offidia file: one undo per board takes them all back')

  // the same document in other wrappings
  t.eq(parsePluginBoards(JSON.stringify(doc)).boards.length, 5, 'offidia document: the document JSON without the file around it is read the same way')
  t.eq(parsePluginBoards('\ufeff' + file.replace(/\n/g, '\r\n')).boards.map((b) => b.name), many.boards.map((b) => b.name), 'offidia file: with a byte order mark and Windows line ends')
  t.eq(parsePluginBoards(file).boards[0].data.lists[0].cards[0].title, 'inline one', 'offidia file: text with "<" written as \\u003c reads back')
  t.ok(file.includes('x \\u003c y') && !file.slice(file.indexOf(OPEN) + OPEN.length, file.indexOf(CLOSE)).includes('<'), 'offidia file: the fixture escapes "<" in the document as offidia does')

  // files that hold no readable document
  const enc = { format: 'offidia/encrypted', version: 1, docId: 'd-test', cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: 600000, salt: 'c2FsdA==', iv: 'aXY=', zip: 'gzip', data: 'AAAA' }
  t.eq(parsePluginBoards(offidiaFile(enc)), { boards: [], problems: ['This offidia document is locked with a password and cannot be read. Open it in offidia, remove the password, save, and import that file.'] }, 'offidia file: a document locked with a password is reported, not read')
  t.eq(mentions(parsePluginBoards(offidiaFile(null, { body: '' })).problems, 'holds no document of its own yet'), 1, 'offidia file: an empty document block (a fresh download)')
  t.eq(mentions(parsePluginBoards(offidiaFile(null, { body: '{"format":"offidia/notes","pages":[' })).problems, 'The document inside the offidia file is not valid JSON'), 1, 'offidia file: a damaged document')
  t.eq(mentions(parsePluginBoards(file.slice(0, file.indexOf(CLOSE))).problems, 'The offidia file is cut off'), 1, 'offidia file: a file cut off inside its document')
  t.eq(mentions(parsePluginBoards(offidiaFile({ format: 'offidia/notes', version: 1 })).problems, 'has no pages'), 1, 'offidia file: a document without pages')
  t.eq(mentions(parsePluginBoards('<!DOCTYPE html><html><body><p>{"lists":[]}</p></body></html>').problems, 'This is not an offidia file'), 1, 'other files: HTML that is not offidia\u2019s')
  const planfileFile = renderFile({ css: 'body{margin:0}', js: '"use strict";', build: 'test', schema: SCHEMA, title: 'Planfile', dataText: serializeData(world().store.data()) })
  t.eq(parsePluginBoards(planfileFile), { boards: [], problems: ['This is a Planfile file, not an offidia file. Use the file menu to open or merge it.'] }, 'other files: a Planfile file, as Planfile writes it')
  t.eq(mentions(parsePluginBoards(serializeData(world().store.data())).problems, 'data of a Planfile workspace'), 1, 'other files: Planfile data')
  t.eq(mentions(parsePluginBoards(JSON.stringify({ manifest: { id: 'kanban', name: 'Kanban board', version: '1.2.0' }, main: 'const x = 1', styles: '' })).problems, 'This is the kanban plugin itself'), 1, 'other files: the plugin\u2019s own bundle')
}
function listOrNull(data) {
  const c = data.lists[0].cards
  return c && c.length ? c[0].title : null
}
{
  // boards pasted in other shapes
  const block = kanban(small('from a block'))
  t.eq(parsePluginBoards(JSON.stringify(block)).boards.map((b) => [b.name, b.kind, listOrNull(b.data)]), [['Imported board', 'inline', 'from a block']], 'paste: a whole plugin block is a board')
  t.eq(mentions(parsePluginBoards(JSON.stringify({ ...block, plugin: 'chart' })).problems, 'is a block of another offidia plugin (\u201cchart\u201d)'), 1, 'paste: a block of another plugin is not')
  t.eq(mentions(parsePluginBoards(JSON.stringify({ ...block, data: null })).problems, 'is a kanban block that holds no board data'), 1, 'paste: a kanban block without data')
  const list = parsePluginBoards(JSON.stringify([small('a'), { name: ' Named ', data: small('b') }, block, 5, small('c')]))
  t.eq([list.boards.map((b) => b.name), list.problems], [['Imported board 1', 'Named', 'Imported board 2', 'Imported board 3'], ['Entry 4 is not a board of the kanban plugin (it is a number).']], 'paste: a list of boards; boards without a name are numbered, an entry that is no board is said')
  t.eq(parsePluginBoards(JSON.stringify(parsePluginBoards(JSON.stringify(list.boards)).boards)).boards.map((b) => b.name), ['Imported board 1', 'Named', 'Imported board 2', 'Imported board 3'], 'paste: what parsePluginBoards gave can be given back as text')
  t.eq(parsePluginBoards('"data": ' + JSON.stringify(small('cut out')) + ',').boards.map((b) => listOrNull(b.data)), ['cut out'], 'paste: a board cut out of the document with its key and comma')
  t.eq(parsePluginBoards(JSON.stringify(JSON.stringify(small('quoted')))).boards.map((b) => listOrNull(b.data)), ['quoted'], 'paste: a board that was quoted as a JSON string')
  t.eq(parsePluginBoards(small('object')).boards.map((b) => listOrNull(b.data)), ['object'], 'paste: an object that was parsed already')
  t.eq(parsePluginBoards(JSON.stringify(small('pretty')), null).boards.length + parsePluginBoards(JSON.stringify(small('pretty'), null, 2)).boards.length, 2, 'paste: compact or indented JSON')
  t.eq(parsePluginBoards('\ufeff' + JSON.stringify([small('a'), small('b')])).boards.length, 2, 'paste: a text file that starts with a byte order mark')
}

// ---------------------------------------------------------------------------------------------------------
// Numbers in a workspace whose counter is behind its cards (a hand edit, an old copy)
// ---------------------------------------------------------------------------------------------------------
{
  const stamp = makeStamp(T0 - 100000, 0, 'bbbb')
  const data = emptyData(SCHEMA)
  data.records[0] = canonRecord({ id: 'ws', type: 'workspace', cardSeq: 2, c: stamp })
  data.records.push(
    canonRecord({ id: 'b_1', type: 'board', name: 'B', pos: 'a0', c: stamp }),
    canonRecord({ id: 'l_1', type: 'list', board: 'b_1', name: 'L', pos: 'a0', c: stamp }),
    canonRecord({ id: 'c_1', type: 'card', list: 'l_1', title: 'five', num: 5, pos: 'a0', c: stamp }),
    canonRecord({ id: 'c_2', type: 'card', list: 'l_1', title: 'nine, deleted', num: 9, pos: 'a1', deleted: true, c: stamp }),
  )
  const w = world({ data })
  const plan = planImport(small('x'), { store: w.store })
  t.eq(mentions(plan.warnings, 'The card gets a new number, #10 (it was #'), 1, 'numbers: the plan counts from the largest number any card holds, a deleted card\u2019s too')
  const res = applyImport(w.store, plan)
  t.eq([res.numbers, w.store.value(w.store.get('ws'), 'cardSeq')], [{ first: 10, last: 10 }, 10], 'numbers: a counter that is behind its cards is not trusted')
  healthy(w, 'counter behind')
}

// ---------------------------------------------------------------------------------------------------------
// 10,000 cards
// ---------------------------------------------------------------------------------------------------------
{
  const p = plugin(31)
  const state = p.clean(null)
  state.labels[0].name = 'big'
  state.lists = []
  const rand = seeded(5)
  for (let l = 0; l < 5; l++) {
    const list = { id: p.uid(), name: 'List ' + (l + 1), limit: 0, done: l === 4, collapsed: false, cards: [] }
    for (let i = 0; i < 1600; i++) {
      const c = p.newCard(state, 'Card ' + (l + 1) + '.' + (i + 1) + ' ' + 'word '.repeat(Math.floor(rand() * 8)), S0 - Math.floor(rand() * 400) * DAY)
      if (rand() < 0.5) c.desc = 'Some **Markdown** text.\n\n- one\n- two\n' + 'more '.repeat(Math.floor(rand() * 40))
      if (rand() < 0.6) c.labels = [state.labels[Math.floor(rand() * 6)].id, state.labels[Math.floor(rand() * 6)].id]
      if (rand() < 0.3) c.due = '2026-' + String(1 + Math.floor(rand() * 12)).padStart(2, '0') + '-' + String(1 + Math.floor(rand() * 28)).padStart(2, '0')
      if (i % 5 === 0) c.checklist = [p.item('first', true), p.item('second', false), p.item('third', rand() < 0.5)]
      if (list.done) p.setDone(c, true, S0 - DAY)
      list.cards.push(c)
    }
    state.lists.push(list)
  }
  const victim = { id: p.uid(), name: 'Archived list', limit: 0, done: false, collapsed: false, cards: [] }
  for (let i = 0; i < 2000; i++) victim.cards.push(p.newCard(state, 'Archived ' + (i + 1), S0 - 500 * DAY))
  p.toArchive(state, victim, victim.cards.slice(0, 1000), S0 - 200 * DAY) // "archive completed cards", then
  p.toArchive(state, victim, [...victim.cards], S0 - 100 * DAY) // "archive list": the list itself is gone
  state.lists[0].cards.reverse() // a list sorted the other way: order and numbers disagree
  const text = p.pack(p.clean(state))
  const stored = JSON.parse(text)
  const total = stored.lists.reduce((n, l) => n + l.cards.length, 0) + stored.archive.length
  t.eq([stored.lists.length, total, stored.archive.length, text.length > 1000000], [5, 10000, 2000, true], '10,000 cards: the fixture (' + Math.round(text.length / 1024) + ' KB of JSON; the plugin itself stops at 250,000 characters)')

  const w = world({ seed: 12 })
  const t0 = performance.now()
  const found = parsePluginBoards(text)
  const t1 = performance.now()
  const plan = planImport(found.boards[0], { name: 'Big', store: w.store })
  const t2 = performance.now()
  const res = applyImport(w.store, plan)
  const t3 = performance.now()
  const ms = { parse: Math.round(t1 - t0), plan: Math.round(t2 - t1), apply: Math.round(t3 - t2), total: Math.round(t3 - t0) }
  console.log('# 10,000 cards: parse ' + ms.parse + ' ms, plan ' + ms.plan + ' ms, apply ' + ms.apply + ' ms, total ' + ms.total + ' ms')
  t.ok(ms.total < 2000, '10,000 cards: parsed, planned and imported in under 2 seconds', 'took ' + ms.total + ' ms')
  t.eq(res.counts, { lists: 5, cards: 8000, checks: 4800, labels: 6, archived: 2000, labelsReused: 0 }, '10,000 cards: counts')
  t.eq(w.events.length, 1, '10,000 cards: one transaction')
  const b = boardOf(w.store, res.boardId)
  t.eq(b.map((l) => l.cards.length), [10000 - 4 * 1600, 1600, 1600, 1600, 1600], '10,000 cards: every card is in a list (the archived ones in the first, their own list being gone)')
  const want = stored.lists.map((l) => l.cards.map((c) => c.title.trim()))
  t.ok(b.every((l, i) => stableStringify(titles(l.cards).slice(0, want[i].length)) === stableStringify(want[i])), '10,000 cards: every list has its cards in the plugin\u2019s order')
  t.ok(stableStringify(titles(b[0].cards).slice(1600)) === stableStringify(stored.archive.map((c) => c.title)), '10,000 cards: the archived cards follow in the archive\u2019s order')
  const byOld = new Map(plan.cards.map((c) => [c.oldNum, c.rank]))
  t.ok(plan.cards.every((c) => c.rank === c.oldNum) && byOld.size === 10000, '10,000 cards: numbers 1 to 10,000 stay as they were', 'ranks differ')
  t.eq([res.numbers, mentions(res.warnings, 'new numbers')], [{ first: 1, last: 10000 }, 0], '10,000 cards: and nothing is said about numbers')
  t.eq(b[0].cards.slice(0, 3).map((c) => c.num), [1600, 1599, 1598], '10,000 cards: a reversed list keeps its order and its numbers')
  t.ok(res.warnings.length <= 4, '10,000 cards: the warnings are a handful of sentences, not one per card', res.warnings.length + ' warnings')
  healthy(w, '10,000 cards')
  const u0 = performance.now()
  const undone = w.store.undo()
  const u1 = performance.now()
  t.eq([undone.skipped, liveCount(w.store)], [0, { board: 0, list: 0, card: 0, check: 0, label: 0 }], '10,000 cards: one undo removes all of it')
  const redone = w.store.redo()
  const u2 = performance.now()
  t.eq([redone.skipped, liveCount(w.store)], [0, { board: 1, list: 5, card: 10000, check: 4800, label: 6 }], '10,000 cards: one redo brings all of it back')
  console.log('# 10,000 cards: undo ' + Math.round(u1 - u0) + ' ms, redo ' + Math.round(u2 - u1) + ' ms')

  // the same amount of damage gives the same handful of sentences
  const damaged = JSON.parse(text)
  for (const l of damaged.lists) for (const c of l.cards) { c.title = ''; c.due = 'soon'; c.labels = ['gone']; c.zz = 1 }
  const d0 = performance.now()
  const dplan = planImport(damaged)
  t.ok(performance.now() - d0 < 2000 && dplan.warnings.length < 12 && planFaults(dplan).length === 0, '10,000 damaged cards: still a valid plan and a handful of warnings', dplan.warnings.length + ' warnings')
  t.eq(mentions(dplan.warnings, '8000 cards without a title are named'), 1, '10,000 damaged cards: one sentence with the count')
}

// ---------------------------------------------------------------------------------------------------------
// The module obeys the build's rules
// ---------------------------------------------------------------------------------------------------------
{
  const mine = (await checkSources()).filter((p) => p.includes('src/app/board/import.js'))
  t.eq(mine, [], 'build: checkSources has nothing to say about src/app/board/import.js')
  const src = readFileSync(new URL('../../src/app/board/import.js', import.meta.url), 'utf8')
  t.ok(!/\b(document|window|navigator|localStorage|indexedDB|globalThis)\.[A-Za-z_$]/.test(src) && !/innerHTML|createElement/.test(src), 'build: the module touches no DOM and no browser storage')
  t.ok(!src.includes(' id="planfile-') && !/<\/script/i.test(src) && !src.includes('<!' + '--'), 'build: no file-format marker and no script end is spelled out in the module')
  t.eq((src.match(/^export /gm) || []).length, 3, 'build: three exports')
}

t.done()
