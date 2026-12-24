// M8, the board interface (docs/BOARD.md, "Fourth round", step B): card templates. src/app/board/actions-templates.js
// against a real store in Node. Rule 3: one user action is one labelled transaction, an action with nothing to do
// makes none, one undo takes it back, and nothing throws on a record that has gone. A card made from a template is
// made by the one rule for copies (cardPlan and makeCard of actions.js), and becomes done where every card does
// (markDone of actions.js). No bulk archive of done cards takes a template (completedOf of model.js).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, addList, createBoard, duplicateCard, setCardDone } from '../../src/app/board/actions.js'
import { archiveCards, archiveCompleted, completedCards } from '../../src/app/board/actions-archive.js'
import { countTemplates, createFromTemplate, isTemplate, openList, searchTemplates, setTemplate, templatesOf, usableTemplate } from '../../src/app/board/actions-templates.js'
import { cardsOf, completedOf, listsOf } from '../../src/app/board/model.js'

const t = suite('m8-templates')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** A store with a board of To do, Doing and Done (which completes its cards), and a log of its change events. */
function open() {
  let ms = Date.UTC(2026, 11, 24, 9)
  let seed = 7
  const now = () => (ms += 1000)
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8tp' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  const board = createBoard(store, 'Sprint', { starter: true })
  const [todo, doing, done] = listsOf(store, board).map((l) => l.id)
  log.splice(0)
  return { store, log, fresh: () => log.splice(0), now, board, todo, doing, done }
}
const titles = (store, listId) => cardsOf(store, listId, null, 0).map((card) => card.title)
const value = (store, id, field) => store.value(store.get(id), field)
const shape = (store, groups) => groups.map((group) => [store.value(group.board, 'name'), group.cards.map((card) => card.title)])

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-templates.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-templates.js never names window, document or browser storage, so it runs in Node')
  t.eq([/\bcardPlan\(/.test(code), /\bmakeCard\(/.test(code), /t\.create\(/.test(code)], [true, true, false], 'a card is made from a template with cardPlan and makeCard of actions.js, and with no create of its own: the fields to copy are listed nowhere here')
  t.eq([/\bmarkDone\(/.test(code), /done:\s*true/.test(code)], [true, false], 'and it becomes done through markDone of actions.js, the one place a card becomes done: nothing here writes `done: true` itself')
}

// ---- marking: "Make template", "Stop being a template" ----
{
  const { store, fresh, todo } = open()
  const [a, b] = addCards(store, todo, ['Bug report', 'Plain'])
  const before = store.get(a)
  fresh()
  t.eq([isTemplate(store, store.get(a)), isTemplate(store, null), isTemplate(store, undefined)], [false, false, false], 'isTemplate: a card is no template until it is made one; no card is no template')
  t.eq([setTemplate(store, a, true), value(store, a, 'template'), fresh()], [true, true, ['local:Make template']], 'setTemplate(true): one transaction labelled "Make template"; the card has `template`')
  t.eq([setTemplate(store, a, true), fresh()], [false, []], 'made a template again: nothing to do, no transaction')
  const now = store.get(a)
  t.eq([now.title, now.num, now.list, now.pos, Object.keys(now).filter((key) => before[key] === undefined && key !== 'fu')], [before.title, before.num, before.list, before.pos, ['template']], 'nothing else about the card changes: it lies where it lay, with its number')
  t.eq([titles(store, todo), store.get(b) === store.get(b)], [['Bug report', 'Plain'], true], 'a template is a card of its list like any other')
  store.undo()
  t.eq([value(store, a, 'template'), fresh()], [false, ['undo:Make template']], 'one undo takes it back')
  store.redo()
  t.eq([value(store, a, 'template'), fresh()], [true, ['redo:Make template']], 'and one redo makes it a template again')
  t.eq([setTemplate(store, a, false), value(store, a, 'template'), fresh()], [true, false, ['local:Stop being a template']], 'setTemplate(false): one transaction labelled "Stop being a template"')
  t.eq([setTemplate(store, a, false), setTemplate(store, b, false), fresh()], [false, false, []], 'stopping a card that is no template: nothing to do')
  store.undo()
  t.eq(value(store, a, 'template'), true, 'one undo and it is a template again')
  t.eq([setTemplate(store, 'c_nope', true), setTemplate(store, todo, true), setTemplate(store, null, true), setTemplate(store, undefined, false), fresh().filter((line) => line.startsWith('local:'))], [false, false, false, false, []], 'a card that is gone, an id that is no card, no id at all: false, nothing thrown, no transaction')
  store.tx('Delete card', (tx) => tx.remove(a))
  fresh()
  t.eq([setTemplate(store, a, false), fresh()], [false, []], 'a deleted template: nothing to do and nothing thrown')
}

// ---- making a card from a template ----
{
  const { store, fresh, now, board, todo, doing, done } = open()
  const [a, b] = addCards(store, todo, ['Bug report', 'Other'])
  const ids = store.tx('Set up', (tx) => {
    const bug = tx.create('label', { name: 'bug', color: 'red' })
    const ux = tx.create('label', { name: 'design', color: 'blue' })
    const ann = tx.create('member', { name: 'Ann', color: 'green' })
    const bob = tx.create('member', { name: 'Bob', color: 'pink' })
    tx.update(a, { desc: '## Steps\n\n1. …', labels: [bug, ux], assignees: [ann, bob], estimate: 3, cover: 'blue', due: '2026-12-31T10:00', start: '2026-12-01', recur: { every: 'week' }, done: true, doneAt: '2026-12-24T10:00:00.000Z', template: true })
    const k1 = tx.create('check', { card: a, text: 'reproduce it' })
    const k2 = tx.create('check', { card: a, text: 'fix it' })
    const k3 = tx.create('check', { card: a, text: 'tell the customer' })
    tx.update(k1, { done: true })
    tx.update(k3, { done: true })
    tx.create('comment', { card: a, body: 'Use this for every bug that comes in.' })
    return { bug, ux, ann, bob, k1, k2, k3 }
  })
  fresh()
  const template = store.get(a)
  const seq = store.get('ws').cardSeq
  const [f] = addCards(store, doing, ['First in Doing'])
  const [away] = addCards(store, doing, ['Put away'])
  store.tx('Archive card', (tx) => tx.update(away, { archived: true }))
  fresh()

  const made = createFromTemplate(store, a, doing)
  t.eq([typeof made, fresh()], ['string', ['local:Create card from template']], 'createFromTemplate: the id of the new card, and ONE transaction labelled "Create card from template"')
  const card = store.get(made)
  t.eq([card.title, card.desc, card.labels, card.assignees, card.estimate, card.cover], ['Bug report', '## Steps\n\n1. …', [ids.bug, ids.ux].sort(), [ids.ann, ids.bob].sort(), 3, 'blue'], 'the copy takes over the title, the description, the labels, the members, the estimate and the cover')
  t.eq([store.value(card, 'template'), store.value(card, 'done'), store.value(card, 'doneAt'), store.value(card, 'due'), store.value(card, 'start'), store.value(card, 'recur')], [false, false, null, null, null, null], 'it is no template, it is not done, it has no due date, no start date and no repeat rule')
  t.eq(['template', 'done', 'doneAt', 'due', 'start', 'recur', 'archived', 'archivedAt', 'fu'].filter((key) => Object.hasOwn(card, key)), [], 'and the record holds none of those fields at all: it is a card as the composer makes one, plus what it took over')
  t.eq([card.num, store.get('ws').cardSeq, card.id !== a], [seq + 3, seq + 3, true], 'it has a number of its own, the next one of the workspace')
  t.eq(store.children(made, 'check').map((item) => [item.text, store.value(item, 'done')]), [['reproduce it', false], ['fix it', false], ['tell the customer', false]], 'its checklist is a copy of the template\u2019s, in order, with every item unticked')
  t.eq(store.children(made, 'check').some((item) => [ids.k1, ids.k2, ids.k3].includes(item.id)), false, 'the items are records of their own')
  t.eq([store.children(made, 'comment').length, store.children(a, 'comment').length], [0, 1], 'the comments stay with the template')
  t.eq([titles(store, doing), store.children(doing, 'card').map((c) => c.title)], [['First in Doing', 'Bug report'], ['First in Doing', 'Put away', 'Bug report']], 'it lies in the list it was made for, below the last card (also below one that is archived there)')
  t.eq([store.get(a) === template, store.children(a, 'check').map((item) => store.value(item, 'done')), titles(store, todo)], [true, [true, false, true], ['Bug report', 'Other']], 'the template is the very record it was: its ticks, its dates and its place are untouched')
  store.undo()
  t.eq([store.get(made), store.list('check').length, titles(store, doing), fresh()], [undefined, 3, ['First in Doing'], ['undo:Create card from template']], 'one undo takes the card and its checklist away together')
  store.redo()
  t.eq([store.get(made).title, store.children(made, 'check').length, fresh()], ['Bug report', 3, ['redo:Create card from template']], 'and one redo brings both back')

  // the one rule for copies: what a card gains later comes along, what points at nothing does not
  store.tx('Later', (tx) => {
    tx.update(a, { mood: 'calm' })
    tx.remove(ids.ux)
    tx.remove(ids.bob)
  })
  fresh()
  const next = store.get(createFromTemplate(store, a, todo))
  t.eq([next.mood, next.labels, next.assignees, titles(store, todo)], ['calm', [ids.bug], [ids.ann], ['Bug report', 'Other', 'Bug report']], 'a field this module has never heard of is copied too (cardPlan decides, not a list of fields here); a label and a member that were deleted are not carried over; in its own list the copy is the last card')
  t.eq(fresh(), ['local:Create card from template'], 'again one transaction')

  // a list that completes its cards: the card follows the rule of the list, as a card typed into "Add a card" there does
  const inDone = createFromTemplate(store, a, done, { now })
  t.eq([store.value(store.get(inDone), 'done'), String(store.get(inDone).doneAt).slice(0, 11), titles(store, done), fresh()], [true, '2026-12-24T', ['Bug report'], ['local:Create card from template']], 'made in a list that completes its cards, the card starts done, with the time it was completed; that is part of the one transaction')
  t.eq(['template', 'due', 'start', 'recur'].filter((key) => Object.hasOwn(store.get(inDone), key)), [], 'nothing else of the template\u2019s state came along with that')
  store.undo()
  t.eq([store.get(inDone), titles(store, done), fresh()], [undefined, [], ['undo:Create card from template']], 'one undo takes the done card away')
  store.redo()
  t.eq([store.value(store.get(inDone), 'done'), fresh()], [true, ['redo:Create card from template']], 'and one redo brings it back, done')
  setTemplate(store, b, true)
  const fromOpen = createFromTemplate(store, b, done, { now })
  t.eq([value(store, b, 'done'), value(store, fromOpen, 'done'), value(store, made, 'done'), value(store, a, 'done')], [false, true, false, true], 'the list decides, not the template: a template that is not done makes a done card there, and the done template made a card that is not done in a list without the rule')
  setTemplate(store, b, false)
  fresh()

  // a copy of a copy, and a duplicate of the template
  t.eq([createFromTemplate(store, made, todo), fresh()], [null, []], 'the card that was made is no template: nothing is made from it, and no transaction')
  const twin = duplicateCard(store, a)
  t.eq([store.value(store.get(twin), 'template'), usableTemplate(store, twin) === store.get(twin)], [true, true], '"Duplicate" of a template is a template too: a duplicate is the same card twice')
  fresh()

  // nothing to make a card from, or nowhere to put it
  const version = store.version
  t.eq([createFromTemplate(store, 'c_nope', todo), createFromTemplate(store, b, todo), createFromTemplate(store, todo, todo), createFromTemplate(store, null, todo), createFromTemplate(store, undefined, undefined)], [null, null, null, null, null], 'a card that is gone, a card that is no template, an id that is no card, no id: null')
  t.eq([createFromTemplate(store, a, 'l_nope'), createFromTemplate(store, a, board), createFromTemplate(store, a, null)], [null, null, null], 'a list that is gone, an id that is no list, no list: null')
  store.tx('Archive list', (tx) => tx.update(doing, { archived: true }))
  t.eq([createFromTemplate(store, a, doing), openList(store, doing), openList(store, todo) === store.get(todo)], [null, null, true], 'an archived list takes no new card')
  store.tx('Restore list', (tx) => tx.update(doing, { archived: false }))
  store.tx('Archive card', (tx) => tx.update(a, { archived: true }))
  t.eq([createFromTemplate(store, a, todo), usableTemplate(store, a)], [null, null], 'an archived template is nothing to make cards from')
  store.tx('Restore card', (tx) => tx.update(a, { archived: false }))
  t.eq(usableTemplate(store, a) === store.get(a), true, 'restored, it is one again')
  store.tx('Archive list', (tx) => tx.update(todo, { archived: true }))
  t.eq([createFromTemplate(store, a, doing), usableTemplate(store, a)], [null, null], 'nor is a template in an archived list')
  store.tx('Restore list', (tx) => tx.update(todo, { archived: false }))
  store.tx('Archive board', (tx) => tx.update(board, { archived: true }))
  t.eq([createFromTemplate(store, a, doing), usableTemplate(store, a)], [null, null], 'nor one on an archived board')
  store.tx('Restore board', (tx) => tx.update(board, { archived: false }))
  const cards = store.list('card').length
  fresh()
  t.eq([store.list('card').length, typeof createFromTemplate(store, a, doing), store.list('card').length], [cards, 'string', cards + 1], 'with everything restored a card is made again; none of the refusals had made one')
  t.eq(fresh(), ['local:Create card from template'], 'and none of them had made a transaction')
  store.tx('Delete card', (tx) => tx.remove(a))
  fresh()
  t.eq([createFromTemplate(store, a, doing), fresh()], [null, []], 'a deleted template: null, nothing thrown, no transaction')
  void [f, version]
}

// ---- what there is to make cards from: the open board first, then the others ----
{
  const { store, board, todo, doing, done } = open()
  const other = createBoard(store, 'Beta')
  const inbox = addList(store, other, 'Inbox')
  const third = createBoard(store, 'Gamma')
  const pile = addList(store, third, 'Pile')
  const empty = createBoard(store, 'No templates here')
  addList(store, empty, 'Nothing')
  const [a, b, c] = addCards(store, todo, ['Bug report', 'Plain', 'Meeting notes'])
  const [d] = addCards(store, doing, ['Release checklist'])
  const [e, f] = addCards(store, inbox, ['Beta plain', 'Customer call'])
  const [g] = addCards(store, pile, ['Gamma template'])
  const [h] = addCards(store, done, ['Shipped template'])
  for (const id of [c, a, d, f, g, h]) setTemplate(store, id, true)

  t.eq(shape(store, templatesOf(store, board)), [['Sprint', ['Bug report', 'Meeting notes', 'Release checklist', 'Shipped template']], ['Beta', ['Customer call']], ['Gamma', ['Gamma template']]], 'templatesOf: the board that is open first, its lists left to right and its cards top to bottom; then the other boards in their order; a board without templates is left out')
  t.eq(shape(store, templatesOf(store, third)).map((group) => group[0]), ['Gamma', 'Sprint', 'Beta'], 'another board open: that one comes first, the rest keep their order')
  t.eq(shape(store, templatesOf(store, empty)).map((group) => group[0]), ['Sprint', 'Beta', 'Gamma'], 'a board without templates open: only the other boards, in their order')
  t.eq(shape(store, templatesOf(store, null)).map((group) => group[0]), ['Sprint', 'Beta', 'Gamma'], 'no board open: all of them in their order')
  t.eq([countTemplates(templatesOf(store, board)), countTemplates([])], [6, 0], 'countTemplates: all of them, over every board')
  t.eq(templatesOf(store, board)[0].cards[0] === store.get(a), true, 'the cards are the records of the store, so an unchanged template is the same object')

  const all = templatesOf(store, board)
  t.eq([searchTemplates(store, all, '') === all, searchTemplates(store, all, '   ') === all, searchTemplates(store, all, undefined) === all], [true, true, true], 'searchTemplates: no text keeps everything')
  t.eq(shape(store, searchTemplates(store, all, 'TEMPLATE')), [['Sprint', ['Shipped template']], ['Gamma', ['Gamma template']]], 'a text is looked for in the titles, whatever the case; a board left without a match is left out')
  t.eq(shape(store, searchTemplates(store, all, '#' + store.get(d).num)), [['Sprint', ['Release checklist']]], 'and in the number of the card')
  t.eq(searchTemplates(store, all, 'zzz'), [], 'nothing matches: no group')

  // a template of another board: labels and members belong to the workspace, not to a board, so they come along as they are
  const [tag, ann] = store.tx('Set up', (tx) => {
    const ids = [tx.create('label', { name: 'call', color: 'teal' }), tx.create('member', { name: 'Ann', color: 'green' })]
    tx.update(f, { labels: [ids[0]], assignees: [ids[1]] })
    return ids
  })
  const here = store.get(createFromTemplate(store, f, todo))
  t.eq([here.title, here.list, store.value(store.get(here.list), 'board') === board, here.labels, here.assignees, store.value(here, 'template')], ['Customer call', todo, true, [tag], [ann], false], 'a card made here from a template of another board lies in the list here, with the labels and members of the template, and is no template')
  t.eq([titles(store, inbox), store.get(f).list], [['Beta plain', 'Customer call'], inbox], 'the template stays on its own board')

  setTemplate(store, c, false)
  store.tx('Archive card', (tx) => tx.update(a, { archived: true }))
  store.tx('Archive list', (tx) => tx.update(doing, { archived: true }))
  store.tx('Archive board', (tx) => tx.update(third, { archived: true }))
  store.tx('Delete card', (tx) => tx.remove(f))
  t.eq(shape(store, templatesOf(store, board)), [['Sprint', ['Shipped template']]], 'a card that stopped being a template, an archived template, a template in an archived list, one on an archived board and a deleted one are not offered')
  store.tx('Delete card', (tx) => tx.remove(h))
  t.eq([templatesOf(store, board), countTemplates(templatesOf(store, board))], [[], 0], 'none left: no group')
  void [b, e, g]
}

// ---- what a template is not: it is left alone by "Archive completed cards" (src/app/board/actions-archive.js) ----
{
  const { store, fresh, board, todo, done } = open()
  const [a, b, c] = addCards(store, todo, ['Template, done', 'Done card', 'Open card'])
  const [d] = addCards(store, done, ['Template in Done'])
  setTemplate(store, a, true)
  setTemplate(store, d, true)
  setCardDone(store, a, true)
  setCardDone(store, b, true)
  fresh()
  t.eq([completedOf(store, todo).map((card) => card.id), completedOf(store, done)], [[b], []], 'completedOf of model.js says which cards a bulk archive of done cards takes: the done cards of a list, a template left out')
  t.eq([value(store, a, 'done'), value(store, d, 'done'), completedCards(store, board)], [true, true, [b]], 'a template that is ticked, and one in a list that completes its cards, are not among the completed cards of the board')
  t.eq([archiveCompleted(store, board), fresh(), value(store, a, 'archived'), value(store, d, 'archived'), value(store, b, 'archived')], [[b], ['local:Archive 1 completed card'], false, false, true], '"Archive completed cards" archives the done card and leaves both templates on the board')
  t.eq([archiveCompleted(store, board), fresh()], [[], []], 'with only templates left that are done there is nothing to archive, and no transaction')
  setTemplate(store, a, false)
  t.eq(completedCards(store, board), [a], 'once it stops being a template, a done card counts as completed again')
  t.eq([cardsOf(store, todo, null, 0).length, cardsOf(store, done, null, 0).length], [2, 1], 'a template counts as a card of its list, as it takes room there')
  setCardDone(store, c, true)
  store.tx('Archive card', (tx) => tx.update(c, { archived: true }))
  t.eq(completedOf(store, todo).map((card) => card.id), [a], 'a done card that is archived already is not among them')
  fresh()
  t.eq([archiveCards(store, [d]), value(store, d, 'archived'), value(store, d, 'template'), fresh()], [[d], true, true, ['local:Archive card']], 'archived by itself (its menu, the card dialog and the key all come to archiveCards), a template goes as any card does')
}

t.done()
