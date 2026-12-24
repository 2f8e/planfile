// M8, the card dialog (docs/BOARD.md): src/app/board/actions-card.js against a real store in Node. Rule 3: one user
// action is one labelled transaction; an action with nothing to do makes none; one undo takes one action back; and
// none of them throws for a card or an item that has gone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, sortRecords } from '../../src/core/format.js'
import { canonRecord } from '../../src/core/record.js'
import { fieldDef } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, createBoard, duplicateCard } from '../../src/app/board/actions.js'
import { addCheckItems, deleteChecklist, moveCheckItem, removeCheckItem, renameCard, renameCheckItem, setCheckDone, setDescription, stepTarget, tickTask } from '../../src/app/board/actions-card.js'
import { planParts } from '../../src/app/board/dialog.js'
import { cardsOf, checkProgress, listsOf, titlesFrom } from '../../src/app/board/model.js'

const t = suite('m8-dialog')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * A store on `data`, with a log of its change events. The clock stands still until `pass(ms)` moves it, so that a
 * test decides whether two transactions fall inside the 1.5 s in which the store folds them into one undo step.
 */
function open(data = emptyData(SCHEMA)) {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 11
  const now = () => ms
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data, clock: createClock({ now, client: 'm8dg' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  return { store, fresh: () => log.splice(0), pass: (by) => (ms += by) }
}

/** A board with the starter lists and three cards in the first one. */
function board() {
  const w = open()
  const id = createBoard(w.store, 'Board', { starter: true })
  const lists = listsOf(w.store, id).map((l) => l.id)
  const cards = addCards(w.store, lists[0], ['One', 'Two', 'Three'])
  w.fresh()
  return { ...w, lists, cards }
}

const items = (store, cardId) => store.children(cardId, 'check').map((k) => k.text)
const ticks = (store, cardId) => store.children(cardId, 'check').map((k) => store.value(k, 'done'))

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-card.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-card.js never names window, document or browser storage, so it runs in Node')
  t.eq(code.match(/\.(pos|c|num)\s*=[^=]|\b(pos|num):\s/g) || [], [], 'it never writes a position key or a card number of its own: the store makes both')
  t.eq(fieldDef('check', 'text').max, fieldDef('card', 'title').max, 'a checklist item holds as many characters as a card title, so pasted lines can be read with titlesFrom')
}

// ---- title and description ----
{
  const { store, fresh, cards } = board()
  const [one] = cards
  t.eq([renameCard(store, one, '  Uno  '), store.get(one).title], [true, 'Uno'], 'renameCard trims and renames')
  t.eq([renameCard(store, one, 'Uno'), renameCard(store, one, '   '), renameCard(store, one, ''), renameCard(store, one, null)], [false, false, false, false], 'renameCard: the same title and an empty title do nothing')
  t.eq([renameCard(store, one, 'two\nlines\r\n  here'), store.get(one).title], [true, 'two lines here'], 'a title is one line: line ends become spaces')
  t.eq(fresh(), ['local:Rename card', 'local:Rename card'], 'rule 3: each rename is one transaction labelled "Rename card"; the refused ones made none')
  store.undo()
  t.eq(store.get(one).title, 'Uno', 'one undo takes one rename back')
  t.throws(() => renameCard(store, one, 'x'.repeat(501)), 'E_VALIDATION', 'a title that is too long is refused by the store, not cut')
  t.eq(store.get(one).title, 'Uno', 'and nothing changed')
  fresh()

  const text = 'Steps:\n\n- [ ] first\n- [x] second\n\nDone.\n'
  t.eq([setDescription(store, one, text), store.get(one).desc], [true, text], 'setDescription stores the text as typed, line ends and all')
  t.eq(setDescription(store, one, text), false, 'setDescription: the same text is nothing to do')
  t.eq([setDescription(store, one, '  \n\t '), store.get(one).desc, store.value(store.get(one), 'desc')], [true, undefined, null], 'nothing but blanks clears the description')
  t.eq([setDescription(store, one, ''), setDescription(store, one, null)], [false, false], 'clearing a description that is empty is nothing to do')
  t.eq(fresh(), ['local:Edit description', 'local:Edit description'], 'rule 3: "Edit description", once per real change')
  store.undo()
  t.eq(store.get(one).desc, text, 'one undo brings the description back')
  fresh()

  t.eq([tickTask(store, one, 0, text), store.get(one).desc], [true, text.replace('[ ] first', '[x] first')], 'tickTask flips the task box with that number and nothing else')
  t.eq([tickTask(store, one, 1), store.get(one).desc.includes('- [ ] second')], [true, true], 'a ticked box is unticked; the text it was drawn from may be left out')
  t.eq(fresh(), ['local:Tick task', 'local:Tick task'], 'rule 3: each tick is one transaction labelled "Tick task"')
  const now = store.get(one).desc
  t.eq([tickTask(store, one, 0, text), tickTask(store, one, 7, now), tickTask(store, one, -1, now), store.get(one).desc, fresh()], [false, false, false, now, []], 'a box drawn from a text the card no longer holds, or a number that names no box, writes nothing')
  store.undo()
  t.eq(store.get(one).desc.includes('- [x] second'), true, 'one undo takes one tick back')
  t.eq(tickTask(store, cards[1], 0), false, 'a card without a description has no box to tick')
}

// ---- the checklist ----
{
  const { store, fresh, pass, cards } = board()
  const [one, two] = cards
  const [a] = addCheckItems(store, one, ['  Alpha  '])
  t.eq([items(store, one), fresh()], [['Alpha'], ['local:Add checklist item']], 'addCheckItems adds one trimmed item in a transaction labelled "Add checklist item"')
  const more = addCheckItems(store, one, titlesFrom('Beta\n  Gamma \n\nDelta\n'))
  const [b, c, d] = more
  t.eq([items(store, one), more.length, fresh()], [['Alpha', 'Beta', 'Gamma', 'Delta'], 3, ['local:Add 3 checklist items']], 'several pasted lines become several items, in order, in ONE transaction labelled with their number')
  store.undo()
  t.eq(items(store, one), ['Alpha'], 'one undo takes all the pasted items back')
  store.redo()
  t.eq([addCheckItems(store, one, ['  ', '']), addCheckItems(store, one, []), addCheckItems(store, one, null), fresh()], [[], [], [], ['undo:Add 3 checklist items', 'redo:Add 3 checklist items']], 'addCheckItems with no text makes no transaction')
  const [long] = addCheckItems(store, two, ['y'.repeat(700)])
  t.eq(store.get(long).text.length, 500, 'an item is cut to the 500 characters it holds')
  fresh()

  t.eq([setCheckDone(store, b, true), store.get(b).done, checkProgress(store, one)], [true, true, { done: 1, total: 4 }], 'setCheckDone ticks an item')
  t.eq(setCheckDone(store, b, true), false, 'ticking a ticked item is nothing to do')
  t.eq([setCheckDone(store, b, false), store.get(b).done, store.value(store.get(b), 'done')], [true, undefined, false], 'and unticks it')
  t.eq(fresh(), ['local:Tick checklist item', 'local:Untick checklist item'], 'rule 3: one labelled transaction each way, none when nothing changes')

  t.eq([renameCheckItem(store, a, ' Alfa '), store.get(a).text], [true, 'Alfa'], 'renameCheckItem trims and renames')
  t.eq([renameCheckItem(store, a, 'Alfa'), renameCheckItem(store, a, '  '), fresh()], [false, false, ['local:Edit checklist item']], 'the same text and an empty text do nothing')
  store.undo()
  t.eq(store.get(a).text, 'Alpha', 'one undo takes the edit back')
  fresh()

  // order
  t.eq([moveCheckItem(store, d, a), items(store, one)], [true, ['Delta', 'Alpha', 'Beta', 'Gamma']], 'moveCheckItem in front of another item')
  t.eq([moveCheckItem(store, d, null), items(store, one)], [true, ['Alpha', 'Beta', 'Gamma', 'Delta']], 'moveCheckItem with nothing to land in front of: the end')
  t.eq(fresh(), ['local:Move checklist item', 'local:Move checklist item'], 'rule 3: each move is one transaction labelled "Move checklist item"')
  const v = store.version
  t.eq([moveCheckItem(store, a, b), moveCheckItem(store, d, null), moveCheckItem(store, b, b), moveCheckItem(store, d, 'k_gone'), store.version, fresh()], [false, false, false, false, v, []], 'a move to where the item lies (in front of its next item, last to the end, on itself) makes no transaction')
  t.eq([moveCheckItem(store, a, 'k_gone'), items(store, one)], [true, ['Beta', 'Gamma', 'Delta', 'Alpha']], 'an item to land in front of that is gone means the end')
  moveCheckItem(store, a, b)
  fresh()

  // with ticked items hidden, the place is judged on the items that are shown
  setCheckDone(store, b, true)
  fresh()
  const shown = [a, c, d]
  t.eq([moveCheckItem(store, a, c, { shown }), fresh()], [false, []], 'with a hidden item in between, a move in front of the next item that is SHOWN changes nothing')
  t.eq([moveCheckItem(store, a, d, { shown }), items(store, one)], [true, ['Beta', 'Gamma', 'Alpha', 'Delta']], 'and a real move among the shown items works')
  moveCheckItem(store, a, b)
  setCheckDone(store, b, false)
  fresh()

  t.eq([stepTarget([a, b, c, d], a, -1), stepTarget([a, b, c, d], d, 1), stepTarget([a, b, c, d], 'k_x', 1)], [undefined, undefined, undefined], 'stepTarget: no step past either end, none for an item that is not shown')
  t.eq([stepTarget([a, b, c, d], b, -1), stepTarget([a, b, c, d], b, 1), stepTarget([a, b, c, d], c, 1)], [a, d, null], 'stepTarget: one up lands in front of the item above, one down in front of the item after the next (or at the end)')

  // steps made in quick succession are one undo step
  const key = 'check-move:' + a
  const step = () => moveCheckItem(store, a, stepTarget(items(store, one).map((text) => store.children(one, 'check').find((k) => k.text === text).id), a, 1), { coalesce: key })
  t.eq(items(store, one), ['Alpha', 'Beta', 'Gamma', 'Delta'], 'the list is in its first order again')
  step()
  pass(300)
  step()
  pass(300)
  step()
  t.eq([items(store, one), fresh()], [['Beta', 'Gamma', 'Delta', 'Alpha'], ['local:Move checklist item', 'local:Move checklist item', 'local:Move checklist item']], 'three steps down, three transactions')
  store.undo()
  t.eq(items(store, one), ['Alpha', 'Beta', 'Gamma', 'Delta'], 'coalesce: steps within 1.5 s of each other are ONE undo step')
  pass(5000)
  fresh()
  moveCheckItem(store, a, c, { coalesce: key })
  pass(2000)
  moveCheckItem(store, a, d, { coalesce: key })
  store.undo()
  t.eq(items(store, one), ['Beta', 'Alpha', 'Gamma', 'Delta'], 'a step made later than that is an undo step of its own')
  store.undo()
  fresh()

  t.eq([removeCheckItem(store, c), items(store, one), fresh()], [true, ['Alpha', 'Beta', 'Delta'], ['local:Delete checklist item']], 'removeCheckItem deletes one item in a transaction labelled "Delete checklist item"')
  t.eq([removeCheckItem(store, c), fresh()], [false, []], 'deleting it again is nothing to do')
  store.undo()
  t.eq(items(store, one), ['Alpha', 'Beta', 'Gamma', 'Delta'], 'one undo brings the item back at its place')
  fresh()

  setCheckDone(store, c, true)
  fresh()
  t.eq([deleteChecklist(store, one), items(store, one), fresh()], [true, [], ['local:Delete checklist']], 'deleteChecklist removes every item in ONE transaction labelled "Delete checklist"')
  t.eq([deleteChecklist(store, one), fresh()], [false, []], 'a card without a checklist has nothing to delete')
  store.undo()
  t.eq([items(store, one), ticks(store, one), items(store, two).length], [['Alpha', 'Beta', 'Gamma', 'Delta'], [false, false, true, false], 1], 'one undo brings the whole checklist back, in order and with its ticks; the other card was never touched')
}

// ---- duplicate ----
{
  const { store, fresh, lists, cards } = board()
  const [one, two, three] = cards
  const made = store.tx('Set up', (tx) => {
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const old = tx.create('label', { name: 'old', color: 'gray' })
    const ann = tx.create('member', { name: 'Ann' })
    const bob = tx.create('member', { name: 'Bob' })
    const sprint = tx.create('sprint', { name: 'Sprint 1' })
    tx.update(two, { desc: 'Some *text*', labels: [bug, old], assignees: [ann, bob], due: '2027-01-15', start: '2027-01-02', estimate: 3, cover: 'blue', sprint, done: true, doneAt: '2026-12-24T08:00:00Z', mood: 'kept though unknown' })
    const k1 = tx.create('check', { card: two, text: 'first' })
    tx.create('check', { card: two, text: 'second', done: true })
    tx.create('check', { card: two, text: 'third' })
    tx.move(k1, { parent: two })
    return { bug, old, ann, bob, sprint }
  })
  store.tx('Delete what the card names', (tx) => {
    tx.remove(made.old)
    tx.remove(made.bob)
    tx.remove(made.sprint)
  })
  fresh()
  const seq = store.get('ws').cardSeq
  const copy = duplicateCard(store, two)
  const rec = store.get(copy)
  t.eq(fresh(), ['local:Duplicate card'], 'rule 3: the copy and its checklist are ONE transaction labelled "Duplicate card"')
  t.eq(cardsOf(store, lists[0]).map((c) => c.id), [one, two, copy, three], 'the copy lies right below the original')
  t.eq([rec.num, store.get('ws').cardSeq, store.get(two).num], [seq + 1, seq + 1, 2], 'the copy has a fresh card number, the next one, handed out by the store as for a card from the composer')
  t.eq([rec.title, rec.desc, rec.due, rec.start, rec.estimate, rec.cover, rec.done, rec.doneAt, rec.mood], ['Two', 'Some *text*', '2027-01-15', '2027-01-02', 3, 'blue', true, '2026-12-24T08:00:00Z', 'kept though unknown'], 'it has the SAME title (as a copy made from the card menu has) and holds what the card holds: description, dates, estimate, cover, done, and a field this app does not know')
  t.eq([rec.labels, rec.assignees, rec.sprint, store.get(two).labels.length], [[made.bug], [made.ann], undefined, 2], 'labels, people and a sprint that were deleted are left out of the copy (the store would refuse them); the original still names them')
  t.eq([items(store, copy), ticks(store, copy), items(store, two)], [['second', 'third', 'first'], [true, false, false], ['second', 'third', 'first']], 'the checklist is copied in its order and with its ticks')
  t.ok(store.children(copy, 'check').every((k) => store.children(two, 'check').every((o) => o.id !== k.id)), 'the items of the copy are new records')
  store.undo()
  t.eq([store.get(copy), cardsOf(store, lists[0]).map((c) => c.id), store.list('check').length, fresh()], [undefined, [one, two, three], 3, ['undo:Duplicate card']], 'one undo takes the copy and its checklist away')
  store.redo()
  t.eq([store.get(copy).num, items(store, copy).length], [seq + 1, 3], 'and one redo brings them back, with the same number')
  fresh()

  // the longest title a card holds is copied whole
  renameCard(store, three, 'z'.repeat(500))
  const longCopy = duplicateCard(store, three)
  t.eq([store.get(longCopy).title === 'z'.repeat(500), store.list('card').filter((c) => /copy/.test(c.title)).length], [true, 0], 'a title of 500 characters is copied whole, and no title says "(copy)"')

  // an archived card: the copy is not archived
  store.tx('Archive', (tx) => tx.update(one, { archived: true, archivedAt: '2026-12-24T09:00:00Z' }))
  const fromArchive = duplicateCard(store, one)
  t.eq([store.get(fromArchive).archived, store.get(fromArchive).archivedAt, cardsOf(store, lists[0])[0].id], [undefined, undefined, fromArchive], 'the copy of an archived card is not archived: it lies on the list, where the original lay')
  fresh()
}

// ---- nothing throws on a record that has gone ----
{
  const { store, fresh, cards } = board()
  const [one, two] = cards
  const [k] = addCheckItems(store, one, ['item'])
  setDescription(store, one, '- [ ] task')
  store.tx('Delete card', (tx) => tx.remove(one))
  fresh()
  const v = store.version
  const answers = [renameCard(store, one, 'x'), setDescription(store, one, 'x'), tickTask(store, one, 0), addCheckItems(store, one, ['x']), setCheckDone(store, k, true), renameCheckItem(store, k, 'x'), removeCheckItem(store, k), moveCheckItem(store, k, null), deleteChecklist(store, one), duplicateCard(store, one)]
  t.eq(answers, [false, false, false, [], false, false, false, false, false, null], 'every action on a card that was deleted, or on an item of it, answers "nothing to do" and does not throw')
  const never = [renameCard(store, 'c_nope', 'x'), setDescription(store, 'c_nope', 'x'), tickTask(store, 'c_nope', 0), addCheckItems(store, 'c_nope', ['x']), setCheckDone(store, 'k_nope', true), renameCheckItem(store, 'k_nope', 'x'), removeCheckItem(store, 'k_nope'), moveCheckItem(store, 'k_nope', null), deleteChecklist(store, 'c_nope'), duplicateCard(store, 'c_nope')]
  t.eq(never, answers, 'the same for ids that never were')
  const wrong = [renameCard(store, k, 'x'), setDescription(store, cards[2] + 'x', 'x'), addCheckItems(store, k, ['x']), setCheckDone(store, two, true), renameCheckItem(store, two, 'x'), removeCheckItem(store, two), moveCheckItem(store, two, null), deleteChecklist(store, undefined), duplicateCard(store, null)]
  t.eq(wrong, [false, false, [], false, false, false, false, false, null], 'and for an id of the wrong kind of record, or no id at all')
  t.eq([store.version, fresh(), store.get(two).title], [v, [], 'Two'], 'none of it made a transaction')
}

// ---- a card whose list is gone (an orphan: the list was deleted in another copy of the file) ----
{
  const { store: first, lists, cards } = board()
  addCheckItems(first, cards[0], ['kept'])
  const raw = JSON.parse(JSON.stringify(first.data()))
  const list = raw.records.find((r) => r.id === lists[0])
  list.deleted = true
  list.fu = { ...list.fu, deleted: raw.hlc }
  const { store, fresh } = open({ ...raw, records: sortRecords(raw.records.map(canonRecord)) })
  const card = store.get(cards[0])
  t.eq([!!card, store.orphans().some((r) => r.id === cards[0]), store.get(lists[0])], [true, true, undefined], 'the card is still there, as an orphan: its list is deleted')
  t.eq([renameCard(store, card.id, 'Still mine'), setDescription(store, card.id, 'text'), store.get(card.id).title, store.get(card.id).desc], [true, true, 'Still mine', 'text'], 'its title and description can still be edited')
  const [k] = addCheckItems(store, card.id, ['new'])
  t.eq([typeof k, setCheckDone(store, k, true), store.get(k).done], ['string', true, true], 'and its checklist too')
  t.eq([duplicateCard(store, card.id), fresh().includes('local:Duplicate card')], [null, false], 'but it cannot be duplicated: there is no list to put the copy in')
}

// ---- what stands where in the dialog: its own pieces and the parts of other modules (docs/BOARD.md, "Fourth round") ----
{
  const OWN = [
    { zone: 'meta', key: 'labels', order: 10 },
    { zone: 'meta', key: 'due', order: 20 },
    { zone: 'main', key: 'description', order: 10 },
    { zone: 'main', key: 'checklist', order: 20 },
    { zone: 'action', key: 'labels', order: 10 },
    { zone: 'action', key: 'due', order: 20 },
    { zone: 'action', key: 'move', order: 30 },
    { zone: 'action', key: 'duplicate', order: 40 },
    { zone: 'action', key: 'archive', order: 50 },
  ]
  const build = () => null
  const run = () => {}
  /** The plan as text: the keys of each zone in order, a part with a star, a part that stands in for a piece as `key=piece`. */
  const drawn = (parts, frozen = false) => {
    const plan = planParts(OWN, parts, frozen)
    return ['top', 'meta', 'main', 'action'].map((zone) => plan[zone].map((entry) => (entry.own ? entry.key : entry.key + '*')).join(' '))
  }
  const BARE = ['', 'labels due', 'description checklist', 'labels due move duplicate archive']
  t.eq([drawn([]), drawn(undefined), drawn(null), drawn('nonsense')], [BARE, BARE, BARE, BARE], 'planParts: with no parts the dialog holds its own pieces in their order, whatever stands where the array should be')
  t.eq(
    drawn([
      { key: 'est', zone: 'meta', order: 30, build },
      { key: 'who', zone: 'meta', order: 15, build },
      { key: 'cover', zone: 'top', order: 10, build },
      { key: 'talk', zone: 'main', order: 30, build },
      { key: 'notes', zone: 'main', order: 15, build },
      { key: 'who', zone: 'action', order: 25, run },
      { key: 'first', zone: 'action', order: 5, run },
    ]),
    ['cover*', 'labels who* due est*', 'description notes* checklist talk*', 'first* labels due who* move duplicate archive'],
    'a part goes into its zone by its order: 15 between the first piece and the second, 5 before the first, 30 after the last; one key may be a box and an action, as labels and due are',
  )
  t.eq(drawn([{ key: 'b', zone: 'meta', order: 15, build }, { key: 'a', zone: 'meta', order: 15, build }, { key: 'z', zone: 'meta', build }, { key: 'y', zone: 'meta', order: NaN, build }, { key: 'x', zone: 'meta', order: '5', build }])[1], 'labels a* b* due x* y* z*', 'parts of one order stand by key; a part without a number for its order goes last')
  t.eq([drawn([{ key: 'a', zone: 'meta', order: 20, build }, { key: 'b', zone: 'meta', order: 10, build }])[1], drawn([{ key: 'zz', zone: 'action', order: 30, run }, { key: 'aa', zone: 'action', order: 30, run }])[3]], ['labels b* due a*', 'labels due move aa* zz* duplicate archive'], 'a part with the order of a piece goes right after that piece')
  t.eq(drawn([{ key: 'who', zone: 'meta', order: 15, build }, { key: 'who', zone: 'meta', order: 5, build }, { key: 'due', zone: 'meta', order: 1, build }, { key: 'move', zone: 'action', order: 1, run }, { key: 'due', zone: 'meta', replaces: 'due', build }]).slice(1), ['labels who* due*', 'description checklist', 'labels due move duplicate archive'], 'a key stands once in a zone: a second part of that key is left out, and so is one that takes the key of a piece without standing in for it; a part may stand in for a piece under the key of the piece')
  t.eq(drawn([{ key: 'range', zone: 'meta', replaces: 'due', build }])[1], 'labels range*', 'a part that says replaces: "due" stands in the place of the due box, which is not in the plan')
  t.eq(drawn([{ key: 'range', replaces: 'due', build }, { key: 'body', replaces: 'description', build }, { key: 'dates', replaces: 'due', run }]), ['', 'labels range*', 'body* checklist', 'labels dates* move duplicate archive'], 'without a zone it stands in for the piece of that key: a part with build for the box or the section, a part with run for the action')
  t.eq(drawn([{ key: 'range', zone: 'meta', replaces: 'due', order: 5, build }])[1], 'range* labels', 'with an order of its own it goes there instead')
  t.eq(drawn([{ key: 'one', zone: 'meta', replaces: 'due', build }, { key: 'two', zone: 'meta', replaces: 'due', build }, { key: 'three', replaces: 'due', order: 1, build }])[1], 'labels one*', 'one part at most stands in for a piece: a second and a third that name it are left out')
  t.eq(drawn([{ key: 'a', zone: 'action', replaces: 'due', run }, { key: 'm', zone: 'meta', replaces: 'due', build }]).slice(1), ['labels m*', 'description checklist', 'labels a* move duplicate archive'], 'the due box and the due action are two pieces: each can be stood in for')
  t.eq(drawn([{ key: 'odd', zone: 'meta', replaces: 'nothing', order: 15, build }, { key: 'lost', replaces: 'nothing', build }, { key: 'far', zone: 'main', replaces: 'due', build }]).slice(1, 3), ['labels odd* due', 'description checklist far*'], 'a part that names a piece its zone does not have is an ordinary part of its zone; without a zone it is left out')
  t.eq(drawn([null, 7, {}, { key: '', zone: 'meta', build }, { key: 5, zone: 'meta', build }, { key: 'nobuild', zone: 'meta' }, { key: 'norun', zone: 'action', build }, { key: 'nozone', build }, { key: 'elsewhere', zone: 'footer', build }]), BARE, 'what is no part is left out: no key, no build for a box, no run for an action, no zone the dialog has')
  t.eq([drawn([{ key: 'w', zone: 'action', order: 25, run }, { key: 'r', zone: 'action', order: 26, run, readOnly: true }, { key: 'd', zone: 'action', replaces: 'due', run }, { key: 'm', zone: 'meta', order: 5, build }], true)[3], drawn([{ key: 'm', zone: 'meta', order: 5, build }], true)[1]], ['labels due r* move duplicate archive', 'm* labels due'], 'in a read-only workspace an action is planned only when its part says readOnly: true; boxes, sections and bands are, and say for themselves what they offer')
  const plan = planParts(OWN, [{ key: 'range', zone: 'meta', replaces: 'due', build }], false)
  t.eq([plan.meta.map((entry) => [entry.key, entry.order, !!entry.own, !!entry.part]), OWN[1]], [[['labels', 10, true, false], ['range', 20, false, true]], { zone: 'meta', key: 'due', order: 20 }], 'the entry of a part that stands in for a piece has the place of the piece; the list of pieces is left as it was')
  t.eq([plan.meta.map((entry) => entry.stood || null), planParts(OWN, [{ key: 'x', zone: 'meta', order: 15, build }], false).meta.map((entry) => entry.stood || null)], [[null, OWN[1]], [null, null, null]], 'and names the piece it stands in for (`stood`), so that the piece can come back should the part throw; no other entry does')
}

t.done()
