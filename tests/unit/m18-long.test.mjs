// No text is too long (DECISIONS 64), and what that means beside a copy of 2026.12.5 or older, which sets a record with
// a long value aside: nothing is lost, the record comes back whole, and the two do not write the file in turns for ever.
import { createClock } from '../../src/core/clock.js'
import { parseDataText, serializeData } from '../../src/core/format.js'
import { normaliseData } from '../../src/core/normalise.js'
import { createStore } from '../../src/core/store.js'
import { fillData, readDataText } from '../../src/platform/disk.js'
import { suite } from '../lib/assert.mjs'

const t = suite('m18-long')
const T0 = 1790000000000
let seq = 0
const at = (n) => (T0 + n).toString(36).padStart(9, '0') + '00aaaa'
const long = (n) => 'x'.repeat(n)
const ws = { id: 'ws', type: 'workspace', name: 'W', c: at(0) }
const data = (records, quarantine = []) => ({ format: 'planfile', schema: 1, docId: 'w_1', rev: 1, savedAt: null, savedBy: null, hlc: at(900), records: [ws, ...records], quarantine })
const card = (over) => ({ id: 'c_1', type: 'card', list: 'l_1', title: 'One', pos: 'a0', c: at(1), ...over })
const byId = (out, id) => out.data.records.find((rec) => rec.id === id)

/** What 2026.12.5 does on loading, as far as length goes: a record with a longer value goes aside whole. */
const MOST = { title: 500, desc: 100000, text: 500, body: 100000 }
function oldLoad(text) {
  const raw = parseDataText(text)
  const tooLong = (rec) => Object.entries(rec).some(([key, value]) => typeof value === 'string' && value.length > ((key === 'name' ? { label: 60, member: 100 }[rec.type] || 200 : MOST[key]) || Infinity))
  const records = raw.records.filter((rec) => !tooLong(rec))
  const aside = raw.records.filter(tooLong)
  const have = new Set(raw.quarantine.map((entry) => JSON.stringify(entry)))
  return { ...raw, records, quarantine: [...raw.quarantine, ...aside.filter((entry) => !have.has(JSON.stringify(entry)))] }
}

// ---- values of any length are kept through a file ----
{
  const records = [
    { id: 'b_1', type: 'board', name: long(5000), desc: long(300000), pos: 'a0', c: at(1) },
    { id: 'l_1', type: 'list', board: 'b_1', name: long(5000), pos: 'a0', c: at(1) },
    card({ title: long(20000), desc: long(2000000) }),
    { id: 'k_1', type: 'check', card: 'c_1', text: long(20000), pos: 'a0', c: at(1) },
    { id: 'm_1', type: 'comment', card: 'c_1', body: long(300000), c: at(1) },
    { id: 't_1', type: 'label', name: long(3000), c: at(1) },
    { id: 'v_1', type: 'view', board: 'b_1', config: { big: long(50000) }, pos: 'a0', c: at(1) },
  ]
  const out = normaliseData(parseDataText(serializeData(data(records))))
  t.eq([out.data.quarantine, out.problems, out.changed], [[], [], false], 'long names, titles, texts and settings load as they are: nothing is set aside')
  t.eq(records.map((rec) => JSON.stringify(byId(out, rec.id)).length), records.map((rec) => JSON.stringify(rec).length), 'and every one is whole')
}

// ---- what an older version set aside ----
{
  const v2 = card({ title: long(600), fu: { title: at(20) } })
  const out = normaliseData(data([card({ done: true, fu: { done: at(30) } })], [v2]))
  t.eq([byId(out, 'c_1').title.length, byId(out, 'c_1').done, out.data.quarantine, out.problems], [600, true, [], []], 'the long title comes back into its card, beside what the older copy changed there since')
  t.eq(out.changed, false, 'and that does not call for writing the file')

  const v3 = card({ title: long(700), fu: { title: at(25) } })
  for (const order of [[v2, v3], [v3, v2]]) t.eq(byId(normaliseData(data([card()], order)), 'c_1').title.length, 700, 'of two such entries the later value stands, whichever comes first')
  t.eq(byId(normaliseData(data([card({ title: 'Later', fu: { title: at(40) } })], [v2])), 'c_1').title, 'Later', 'a title written later on the older copy stands, as in any merge')

  const fresh = normaliseData(data([], [card({ desc: long(100001) }), { id: 'b_9', type: 'board', name: long(201), pos: 'a0', c: at(2) }]))
  t.eq([byId(fresh, 'c_1').desc.length, byId(fresh, 'b_9').name.length, fresh.problems], [100001, 201, []], 'a card and a board that the older copy never had as records are records')
  t.eq(byId(normaliseData(data([card({ deleted: true, fu: { deleted: at(50) } })], [v2])), 'c_1').deleted, true, 'a card that was deleted meanwhile stays deleted')
}

// ---- what is there for another reason stays there ----
{
  const cases = {
    'a second record of an id, of ordinary length': card({ title: 'A copy made by hand', c: at(3) }),
    'a value of the wrong kind': card({ title: long(600), done: 'yes' }),
    'a long value with the very stamp of the one in the record: nothing says which is newer': card({ title: long(600) }),
    'a long value without any stamp, beside a record': { id: 'c_1', type: 'card', list: 'l_1', title: long(600) },
    'something that is no record': 'text',
  }
  for (const [what, entry] of Object.entries(cases)) {
    const out = normaliseData(data([card()], [entry]))
    t.eq([out.data.quarantine, byId(out, 'c_1').title, out.problems.length], [[entry], 'One', 1], 'stays aside: ' + what)
  }
}

// ---- a new and an old copy of one workspace, over one file in a storage ----
{
  const client = (id) => createClock({ now: () => T0 + 100000 + ++seq, client: id })
  const store = (text, clock) => createStore({ data: fillData(readDataText(text, 1).normalised, clock), clock, now: () => T0 + 100000, rand: () => 0.5 })
  const start = serializeData(data([{ id: 'b_1', type: 'board', name: 'B', pos: 'a0', c: at(1) }, { id: 'l_1', type: 'list', board: 'b_1', name: 'To do', pos: 'a0', c: at(1) }, card(), { id: 'k_1', type: 'check', card: 'c_2', text: 'Item', pos: 'a0', c: at(3) }]))
  const clock = client('new1')
  const mine = store(start, clock)
  mine.tx('Long', (tx) => {
    tx.update('c_1', { title: long(600), desc: long(200000) })
    tx.update('l_1', { name: long(300) })
    tx.create('card', { list: 'l_1', title: long(900) }, { id: 'c_2' })
  })
  let remote = serializeData(mine.data())
  const content = mine.contentKey()
  // The old copy reads it, keeps its own older records beside what it set aside, changes a card, and writes.
  const theirs = oldLoad(remote)
  const own = parseDataText(start)
  const kept = own.records.filter((rec) => !theirs.records.some((other) => other.id === rec.id))
  remote = serializeData({ ...theirs, records: [...theirs.records, ...kept] })
  const back = readDataText(remote, 1)
  t.eq(back.key, content, 'the new copy finds in the file of the old one exactly what it holds itself: there is nothing to write, so the two never write in turns')
  t.eq([back.repaired, back.normalised.quarantine], [false, []], 'nothing in it counts as repaired or as a problem')
  // A device that never saw the long texts, updated from the old version: it has only that file.
  const other = store(remote, client('new2'))
  t.eq([other.get('c_1').title.length, other.get('c_1').desc.length, other.get('l_1').name.length, other.get('c_2').title.length, other.problems.length, other.orphans().length], [600, 200000, 300, 900, 0, 0], 'and a device that has only that file gets every text whole, the list and the new card with its item included')
}
t.done()
