// M8, comments on a card (docs/BOARD.md, "Fourth round", box X3): src/app/board/actions-comments.js against a real
// store in Node, and the pieces of src/app/board/comments.js that need no page (what a tile's badge is asked for,
// what the filter text searches). Rule 3: one user action is one labelled transaction; an action with nothing to do
// makes none; one undo takes one action back; and none of them throws for a card or a comment that has gone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { SEED_STAMP, createClock, makeStamp } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { TEXT_MAX, TYPES, fieldDef } from '../../src/core/registry.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { addCards, createBoard } from '../../src/app/board/actions.js'
import { addComment, ago, closed, commentTimes, commentsOf, editComment, removeComment } from '../../src/app/board/actions-comments.js'
import { mountComments } from '../../src/app/board/comments.js'
import { TEXTS, cardsOf, listsOf, matches } from '../../src/app/board/model.js'

const t = suite('m8-comments')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const START = Date.UTC(2026, 11, 24, 9)
const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** A store with a log of its change events. The clock stands still until `pass(ms)` moves it. */
function open() {
  let ms = START
  let seed = 11
  const now = () => ms
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm8cm' }), now, rand })
  const log = []
  store.subscribe((event) => log.push(event.origin + ':' + event.label))
  return { store, fresh: () => log.splice(0), pass: (by) => (ms += by), now }
}

/** A board with three cards and two members. */
function board() {
  const w = open()
  const id = createBoard(w.store, 'Board', { starter: true })
  const lists = listsOf(w.store, id).map((l) => l.id)
  const cards = addCards(w.store, lists[0], ['One', 'Two', 'Three'])
  const [ada, bo] = w.store.tx('members', (tx) => [tx.create('member', { name: 'Ada Lovelace', color: 'purple' }), tx.create('member', { name: 'Bo', color: 'green' })])
  w.pass(5000) // out of the 1.5 s in which the store folds two steps into one undo
  w.fresh()
  return { ...w, lists, cards, ada, bo }
}

const bodies = (store, cardId) => commentsOf(store, cardId).map((rec) => rec.body)

// ---- the module stays pure ----
{
  const src = fs.readFileSync(path.join(ROOT, 'src/app/board/actions-comments.js'), 'utf8')
  const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
  t.eq(code.match(/\b(window|document|navigator|localStorage|indexedDB)\b/g) || [], [], 'actions-comments.js never names window, document or browser storage, so it runs in Node')
  t.eq(code.match(/\bDate\.now\b|\bnew Date\(\)/g) || [], [], 'it never reads the time of day itself: the stamps of the store say when')
  t.eq([fieldDef('comment', 'body').kind, Object.keys(TYPES.comment.fields)], ['text', ['card', 'body', 'author']], 'a comment holds a text and no field for a time: when it was made and changed is read off its stamps')
}

// ---- add ----
{
  const { store, fresh, pass, cards, ada, bo } = board()
  const [one, two] = cards
  const id = addComment(store, one, '  First **thought**  \n', ada)
  const rec = store.get(id)
  t.eq([rec.type, rec.card, rec.body, rec.author], ['comment', one, 'First **thought**', ada], 'X3: addComment makes a comment on the card, with the text trimmed and the member who wrote it')
  t.eq(fresh(), ['local:Add comment'], 'X3: adding a comment is one transaction, labelled "Add comment"')
  t.eq([addComment(store, one, '', ada), addComment(store, one, ' \n\t ', ada), addComment(store, one, null, ada), addComment(store, one, 7, ada)], [null, null, null, null], 'an empty text, or no text, adds nothing')
  t.eq([addComment(store, 'c_nope', 'x', ada), addComment(store, ada, 'x', ada), addComment(store, null, 'x', ada), addComment(store, id, 'x', ada)], [null, null, null, null], 'a card that is gone, and an id that is no card, add nothing')
  t.eq(fresh(), [], 'and none of those made a transaction')
  pass(5000)
  const anon = [addComment(store, one, 'nobody', null), addComment(store, one, 'no such member', 'u_nope'), addComment(store, one, 'a card as author', two), addComment(store, one, 'a number', 12), addComment(store, one, 'left out')]
  t.eq(anon.map((x) => Object.hasOwn(store.get(x), 'author')), [false, false, false, false, false], 'an author that is no live member is left out, and the comment is posted without a name')
  t.eq(fresh().length, 5, 'each of them is one transaction')
  pass(5000)
  store.tx('Delete member', (tx) => tx.remove(bo))
  const late = addComment(store, two, 'after Bo left', bo)
  t.eq([store.get(late).body, Object.hasOwn(store.get(late), 'author')], ['after Bo left', false], 'a member deleted since is no author either: the comment is posted, not refused')
  pass(5000)
  fresh()
  store.undo()
  t.eq([store.get(late), fresh()], [undefined, ['undo:Add comment']], 'X3: one undo takes the comment back')
  t.throws(() => addComment(store, one, 'x'.repeat(TEXT_MAX + 1), ada), 'E_VALIDATION', 'a text that is too long is refused by the store, not cut')
  t.eq(commentsOf(store, one).length, 6, 'and nothing was added')
}

// ---- the order ----
{
  const { store, pass, cards, ada } = board()
  const [one, two] = cards
  const ids = []
  for (const text of ['a', 'b', 'c']) {
    ids.push(addComment(store, one, text, ada))
    pass(MIN)
  }
  for (const text of ['d', 'e', 'f']) ids.push(addComment(store, one, text, ada)) // in one millisecond
  addComment(store, two, 'elsewhere', ada)
  t.eq(bodies(store, one), ['f', 'e', 'd', 'c', 'b', 'a'], 'X3: commentsOf gives the comments of the card, the newest first, also when several were made in one millisecond')
  t.eq([bodies(store, two), commentsOf(store, cards[2]), commentsOf(store, 'c_nope')], [['elsewhere'], [], []], 'only the comments of that card; none for a card without any, or a card that is gone')
  pass(MIN)
  editComment(store, ids[0], 'a, changed')
  t.eq(bodies(store, one)[5], 'a, changed', 'a comment that was changed keeps its place: the order is when each was made')
}

// ---- edit ----
{
  const { store, fresh, pass, cards, ada } = board()
  const [one] = cards
  const id = addComment(store, one, 'before', ada)
  const made = commentTimes(store.get(id))
  pass(3 * MIN)
  fresh()
  t.eq([editComment(store, id, '  after  '), store.get(id).body, store.get(id).author], [true, 'after', ada], 'X3: editComment trims and changes the text, and the author stays')
  t.eq(fresh(), ['local:Edit comment'], 'X3: editing a comment is one transaction, labelled "Edit comment"')
  t.eq([editComment(store, id, 'after'), editComment(store, id, ' after '), editComment(store, id, ''), editComment(store, id, '  '), editComment(store, id, null)], [false, false, false, false, false], 'the same text and an empty text change nothing')
  t.eq([editComment(store, 'm_nope', 'x'), editComment(store, one, 'x'), editComment(store, null, 'x')], [false, false, false], 'a comment that is gone, and an id that is no comment, change nothing')
  t.eq(fresh(), [], 'and none of those made a transaction')
  t.eq([made.made, made.edited], [START + 5000, 0], 'commentTimes: a comment was made when it was added, and was not edited')
  t.eq(commentTimes(store.get(id)), { made: START + 5000, edited: START + 5000 + 3 * MIN }, 'X3: after an edit it says when the text was changed, and still when it was made')
  pass(5000)
  store.undo()
  t.eq([store.get(id).body, fresh()], ['before', ['undo:Edit comment']], 'X3: one undo takes the edit back')
  t.eq(commentTimes(store.get(id)), { made: START + 5000, edited: START + 5000 + 3 * MIN + 5000 }, 'an Undo of an edit writes the text again: the comment still counts as edited, at the time of the Undo (docs/BOARD.md says so: a decision, not an accident)')
  t.throws(() => editComment(store, id, 'x'.repeat(TEXT_MAX + 1)), 'E_VALIDATION', 'a text that is too long is refused by the store, not cut')
  t.eq(store.get(id).body, 'before', 'and nothing changed')
}

// ---- delete ----
{
  const { store, fresh, pass, cards, ada } = board()
  const [one] = cards
  const first = addComment(store, one, 'first', ada)
  pass(MIN)
  const second = addComment(store, one, 'second', null)
  pass(MIN)
  fresh()
  t.eq([removeComment(store, first), store.get(first), bodies(store, one)], [true, undefined, ['second']], 'X3: removeComment deletes the comment, and only that one')
  t.eq(fresh(), ['local:Delete comment'], 'X3: deleting a comment is one transaction, labelled "Delete comment"')
  t.eq([removeComment(store, first), removeComment(store, 'm_nope'), removeComment(store, one), removeComment(store, undefined)], [false, false, false, false], 'a comment that is gone already, and an id that is no comment, delete nothing')
  t.eq([fresh(), store.get(one).title], [[], 'One'], 'none of those made a transaction, and the card was not touched')
  pass(5000)
  store.undo()
  const back = store.get(first)
  t.eq([back.body, back.author, back.card, bodies(store, one)], ['first', ada, one, ['second', 'first']], 'X3: one undo brings the comment back, with its text, its author and its place')
  t.eq(commentTimes(back).made, START + 5000, 'and with the time it was made')
  pass(5000)
  store.tx('Delete card', (tx) => tx.remove(one))
  t.eq([store.get(first), store.get(second), commentsOf(store, one)], [undefined, undefined, []], 'a card that is deleted takes its comments with it')
  t.eq([removeComment(store, second), editComment(store, second, 'x'), addComment(store, one, 'x', ada)], [false, false, null], 'and nothing here throws for them afterwards')
  store.undo()
  t.eq(bodies(store, one), ['second', 'first'], 'and the undo of that brings them back with the card')
}

// ---- when ----
{
  const at = (ms, counter = 0) => makeStamp(ms, counter, 'm8cm')
  t.eq(commentTimes({ c: at(START), fu: {} }), { made: START, edited: 0 }, 'commentTimes: the creation stamp says when it was made')
  t.eq(commentTimes({ c: at(START), fu: { body: at(START + HOUR), author: at(START + 2 * HOUR) } }), { made: START, edited: START + HOUR }, 'only a change to the text counts as an edit')
  t.eq(commentTimes({ c: at(START), fu: { body: at(START) } }), { made: START, edited: 0 }, 'a text stamped with the creation is no edit')
  t.eq(commentTimes({ c: at(START), fu: { body: at(START, 4) } }), { made: START, edited: START }, 'a text changed in the millisecond it was made is one')
  t.eq([commentTimes({ c: SEED_STAMP }), commentTimes({}), commentTimes(null), commentTimes({ c: 12, fu: { body: 'nonsense' } })], [{ made: 0, edited: 0 }, { made: 0, edited: 0 }, { made: 0, edited: 0 }, { made: 0, edited: 0 }], 'a record without a stamp, with the seed stamp or with nonsense says nothing, and nothing throws')

  const now = Date.UTC(2026, 11, 24, 12)
  const table = [
    [0, 'just now'],
    [59999, 'just now'],
    [MIN, '1 minute ago'],
    [2 * MIN - 1, '1 minute ago'],
    [2 * MIN, '2 minutes ago'],
    [59 * MIN + 59999, '59 minutes ago'],
    [HOUR, '1 hour ago'],
    [2 * HOUR + 59 * MIN, '2 hours ago'],
    [23 * HOUR + 59 * MIN, '23 hours ago'],
    [DAY, '1 day ago'],
    [6 * DAY + 23 * HOUR, '6 days ago'],
    [-5 * MIN, 'just now'],
  ]
  t.eq(table.map(([gone]) => ago(now - gone, now)), table.map(([, words]) => words), 'X3: ago says "just now", minutes, hours and days, never rounding up; a time ahead of this clock is "just now"')
  const day = (ms, opts) => new Date(ms).toLocaleDateString(undefined, opts)
  t.eq(ago(now - 7 * DAY, now), day(now - 7 * DAY, { month: 'short', day: 'numeric' }), 'from a week on it is the day')
  t.eq(ago(now - 400 * DAY, now), day(now - 400 * DAY, { month: 'short', day: 'numeric', year: 'numeric' }), 'with the year when that is another one')
  t.ok(/2025/.test(ago(now - 400 * DAY, now)) && !/2026/.test(ago(now - 7 * DAY, now)), 'the year is written only then')
}

// ---- a name where other words follow it ----
{
  const RLO = '\u202e'
  const LRI = '\u2066'
  const PDF = '\u202c'
  const PDI = '\u2069'
  const table = [
    ['Ada Lovelace', 'Ada Lovelace'],
    ['', ''],
    [null, ''],
    ['Ann ' + RLO + 'gnp.exe', 'Ann ' + RLO + 'gnp.exe' + PDF],
    ['Bo ' + LRI + 'tfel', 'Bo ' + LRI + 'tfel' + PDI],
    [LRI + 'a ' + RLO + 'b', LRI + 'a ' + RLO + 'b' + PDF + PDI],
    [RLO + 'a' + PDF + ' b', RLO + 'a' + PDF + ' b'],
    [LRI + RLO + 'a' + PDI + ' b', LRI + RLO + 'a' + PDI + ' b'],
    [RLO + 'a' + PDI + 'b', RLO + 'a' + PDI + 'b' + PDF],
    [PDF + PDI + 'plain', PDF + PDI + 'plain'],
  ]
  t.eq(table.map(([name]) => closed(name)), table.map(([, out]) => out), 'closed: what a name left open of the marks that turn the writing is closed behind it, innermost first; the end of an isolate ends what was opened inside it and never an override outside one; a name that leaves nothing open comes back as it is')
}

// ---- what the module hands to the tile and to the filter ----
{
  const { store, pass, now, lists, cards, ada } = board()
  const [one, two, three] = cards
  const parts = { dialog: [], tile: [], text: TEXTS } // as render.js hands them out: the text parts are model.js's list
  mountComments({ store, layers: {}, state: { get: () => null, subscribe: () => () => {} }, onPaint: () => {}, now: () => START, parts })
  t.eq(
    [parts.dialog.map((p) => [p.key, p.zone, typeof p.order, p.title]), parts.tile.map((p) => [p.key, p.zone, typeof p.order]), parts.text.map((p) => p.key)],
    [[['comments', 'main', 'number', 'Comments']], [['comments', 'badge', 'number']], ['comments']],
    'the module hands in a dialog part, a tile part and a text part, each with the key "comments", the zone and an order (docs/BOARD.md, "Where the extras meet")',
  )
  t.ok(parts.dialog[0].order > 20 && parts.tile[0].order > 30 && parts.tile[0].order < 40, 'the section comes after the checklist (20), the badge between the description mark (30) and the checklist count (40)')
  const [tile] = parts.tile
  const [text] = parts.text
  const card = (id) => store.get(id)
  t.eq([tile.sig(card(one)), text.strings(card(one))], ['', null], 'a card without comments: an empty signature and no text')
  const first = addComment(store, one, 'find the **needle** here', ada)
  const sig1 = tile.sig(card(one))
  pass(MIN)
  const second = addComment(store, one, 'and more', null)
  const sig2 = tile.sig(card(one))
  t.ok(sig1 !== '' && sig1 !== sig2 && sig1.startsWith('1:') && sig2.startsWith('2:'), 'X3: the signature of the badge is the count and the newest stamp, so it changes when a comment is added')
  t.eq(text.strings(card(one)), ['find the **needle** here', 'and more'], 'X3: the text part gives what the comments of the card say')
  pass(MIN)
  editComment(store, first, 'find the hay here')
  t.eq([tile.sig(card(one)), text.strings(card(one))], [sig2, ['find the hay here', 'and more']], 'an edit changes what is searched, and not the badge')
  pass(MIN)
  removeComment(store, second)
  t.eq(tile.sig(card(one)), sig1, 'after a delete the signature is that of what is left')
  t.eq([tile.sig(card(two)), text.strings(card(three))], ['', null], 'the comments of one card are nothing to another')

  // the filter, as model.js asks the text parts (docs/BOARD.md, ctx.parts.text)
  const found = (words) => cardsOf(store, lists[0], { text: words }, now()).map((rec) => rec.title)
  t.eq([found('HAY here'), found('needle'), found('and more'), found('one')], [['One'], [], [], ['One']], 'X3: the filter text finds a card by what a comment on it says now, whatever the case, and not by what one said before it was changed or deleted')
  t.eq(matches(store, card(two), { text: 'hay' }, now()), false, 'and it does not find another card by it')
}

t.done()
