// M20, what the timeline shows (docs/BOARD.md, "The timeline"; DECISIONS 66), against a real store in Node: the kinds
// of the lists, the groups and their order, the parts of a bar, the numbers, the latest changes and the dates above.
import { suite } from '../lib/assert.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { datesOf, latestOf, listKinds, numbersOf, openCounts, partsOf, spanWords, ticksOf, timelineOf, windowOf } from '../../src/app/board/times.js'

const t = suite('m20-times')
const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const START = Date.UTC(2026, 11, 1, 9)

/** A store whose clock stands where it is put, with one board: To do, Doing, Review, Done (which completes its cards). */
function open() {
  const at = { ms: START }
  const now = () => at.ms
  const store = createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'm20t' }), now, rand: Math.random })
  const make = (name) => store.tx('board', (tx) => {
    const board = tx.create('board', { name })
    const [todo, doing, review, done] = ['To do', 'Doing', 'Review', 'Done'].map((list) => tx.create('list', { board, name: list, doneRule: list === 'Done' }))
    return { board, todo, doing, review, done }
  })
  const add = (list, title, more = {}) => store.tx('add', (tx) => tx.create('card', { list, title, ...more }))
  const put = (card, list, more = {}) => store.tx('move', (tx) => tx.update(card, { list, ...more }))
  return { store, at, make, add, put, w: make('Work') }
}
const names = (store, groups) => groups.map((group) => [group.name, group.kind, group.rows.map((row) => store.value(row.card, 'title'))])

{
  const { store, w, make } = open()
  t.eq([w.todo, w.doing, w.review, w.done].map((id) => listKinds(store, w.board).get(id)), ['todo', 'go', 'go', 'done'], 'the first list is to do, the one with the rule is done, the others are in progress')
  store.tx('turn', (tx) => tx.move(w.done, w.board, w.todo))
  t.eq([w.done, w.todo, w.doing].map((id) => listKinds(store, w.board).get(id)), ['done', 'todo', 'go'], 'a list that completes its cards is never the one to do, wherever it stands')
  const wide = store.tx('board', (tx) => {
    const board = tx.create('board', { name: 'Wide' })
    return [board, ['Ideas', ' Up Next ', 'Doing', 'Later', 'Done'].map((name) => tx.create('list', { board, name, doneRule: name === 'Done' }))]
  })
  t.eq(wide[1].map((id) => listKinds(store, wide[0]).get(id)), ['todo', 'todo', 'go', 'go', 'done'], 'lists at the start whose names say so are to do as well; behind the first that has begun, a name says nothing')
  const two = make('Two')
  store.tx('archive', (tx) => tx.update(two.todo, { archived: true }))
  t.eq([two.todo, two.doing].map((id) => listKinds(store, two.board).get(id)), ['go', 'todo'], 'an archived first list hands its part on')
}

{
  const { store, at, w, add, put, make } = open()
  const old = add(w.todo, 'Old')
  at.ms = START + DAY
  const work = add(w.todo, 'Work')
  add(w.todo, 'Pattern', { template: true })
  add(w.todo, 'Gone', { archived: true })
  at.ms = START + 2 * DAY
  put(work, w.doing)
  at.ms = START + 3 * DAY
  const check = add(w.review, 'Check')
  const fin = add(w.todo, 'Finished')
  at.ms = START + 4 * DAY
  put(fin, w.done, { done: true, doneAt: new Date(at.ms).toISOString() })
  const early = add(w.doing, 'Marked', { done: true, doneAt: new Date(at.ms - HOUR).toISOString() })
  at.ms = START + 5 * DAY
  const groups = timelineOf(store, w.board, null, at.ms)
  t.eq(names(store, groups), [['Review', 'go', ['Check']], ['Doing', 'go', ['Marked', 'Work'].sort((a, b) => (a === 'Work' ? -1 : 1))], ['To do', 'todo', ['Old']], ['Done', 'done', ['Finished']]], 'the lists further along come first and the done ones last; the longest stay leads; no template, nothing archived')
  const row = (id) => groups.flatMap((group) => group.rows).find((one) => one.card.id === id)
  t.eq([row(old), row(work), row(check), row(fin), row(early)].map((one) => [one.kind, (one.since - START) / HOUR]), [['todo', 0], ['go', 48], ['go', 72], ['done', 96], ['done', 95]], 'since when: the list it is in, or when it was done')
  t.eq(partsOf(row(work), at.ms).map((p) => [p.kind, p.list === w.todo || p.list === w.doing, (p.end - p.start) / DAY, p.sure]), [['todo', true, 1, true], ['go', true, 3, true]], 'the bar: a day to do, three days in progress')
  t.eq(partsOf(row(fin), at.ms).map((p) => [p.kind, (p.end - p.start) / DAY]), [['todo', 1]], 'the time in the list that completes is no part of it')
  t.eq(partsOf(row(early), at.ms), [], 'a card that was done before it was made has no bar, and no negative one')

  const n = numbersOf(store, groups, at.ms)
  t.eq([n.go.count, n.go.top.card.id, n.todo.count, n.todo.top.card.id, n.week.count, n.week.half / DAY], [2, work, 1, old, 2, 1], 'the numbers: a card marked done is not in progress; how long is told from the cards that took a time')
  t.eq(numbersOf(store, groups, at.ms + 6.5 * DAY).week.count, 0, 'after seven days a done card leaves the number')
  t.eq(n.late, { count: 0, next: null }, 'no dates, nothing overdue')
  store.tx('due', (tx) => { tx.update(old, { due: '2026-12-04' }); tx.update(work, { due: '2026-12-20' }); tx.update(check, { due: '2026-12-09' }); tx.update(fin, { due: '2026-12-02' }) })
  const late = numbersOf(store, timelineOf(store, w.board, null, at.ms), at.ms).late
  t.eq([late.count, late.next.getDate()], [1, 9], 'one is overdue; the next date is the nearest; a done card is never late')

  const other = make('Other')
  add(other.todo, 'Elsewhere')
  t.eq(names(store, timelineOf(store, null, null, at.ms)).map((g) => [g[0], g[2].length]), [['In progress', 2], ['To do', 2], ['Done', 2]], 'of every board: one group for each kind')
  t.eq(names(store, timelineOf(store, null, { text: 'elsewhere' }, at.ms)), [['To do', 'todo', ['Elsewhere']]], 'the filter holds here too, and no group is empty')
  t.eq(openCounts(store).map((one) => [store.value(one.board, 'name'), one.open, one.go]), [['Work', 3, 2], ['Other', 1, 0]], 'open cards of each board')
  t.eq(latestOf(store, w.board, 3).map((one) => [one.what, store.value(one.card, 'title')]).sort(), [['done', 'Finished'], ['done', 'Marked'], ['made', 'Marked']].sort(), 'the latest changes: a card that was moved and done in one step is said once')
  t.eq(latestOf(store, null, 1).map((one) => one.what + ' ' + store.value(one.card, 'title')), ['made Elsewhere'], 'and of every board')
  t.eq([timelineOf(store, 'nosuchboard0', null, at.ms), latestOf(store, 'nosuchboard0', 5)], [[], []], 'a board that has gone shows nothing')
}

{
  // moved by an app that kept no moves: what lies before is not known, and is said so
  const { store, at, w, add } = open()
  const card = add(w.todo, 'Card')
  at.ms += 2 * DAY
  store.tx('move', (tx) => tx.update(card, { list: w.doing }))
  store.tx('forget', (tx) => { for (const move of store.list('move')) tx.remove(move.id) })
  const [group] = timelineOf(store, w.board, null, at.ms + DAY)
  t.eq(partsOf(group.rows[0], at.ms + DAY).map((p) => [p.kind, p.sure, (p.end - p.start) / DAY]), [['none', false, 2], ['go', true, 1]], 'a step that was not recorded shows as not known')
}

{
  const { store, at, w, add } = open()
  const wanted = Array.from({ length: 30 }, (_, i) => 'Card ' + (i + 1))
  store.tx('paste', (tx) => { for (const title of wanted) tx.create('card', { list: w.todo, title }) })
  t.eq(timelineOf(store, w.board, null, at.ms + DAY)[0].rows.map((row) => store.value(row.card, 'title')), wanted, 'cards of the same moment stand as they do on the board')
}

t.eq([0, 59 * MIN, 35 * HOUR, 36 * HOUR, 9.9 * DAY, 9.96 * DAY, 59 * DAY, 60 * DAY, 800 * DAY, -5].map(spanWords), ['now', '59 min', '35 h', '1.5 days', '9.9 days', '9 days', '59 days', '8 weeks', '2 years', 'now'], 'lengths of time in words')

{
  const was = process.env.TZ
  process.env.TZ = 'Europe/Berlin' // summer time ends there on 25 October 2026
  const to = new Date(2026, 9, 28, 15, 30).getTime()
  const week = ticksOf(to - 7 * DAY, to).map((ms) => new Date(ms))
  t.eq([week.length, week.every((d) => d.getHours() === 0)], [7, true], 'a week: seven midnights of the place, across the change of the clocks')
  t.eq(ticksOf(to - DAY, to).map((ms) => new Date(ms).getHours()), [18, 0, 6, 12], 'a day: every six hours')
  const year = ticksOf(to - 400 * DAY, to).map((ms) => new Date(ms))
  t.eq([year.every((d) => d.getDate() === 1 && d.getHours() === 0), year.length >= 5 && year.length <= 9], [true, true], 'a long time: firsts of a month, and not too many')
  // The dates above the lines, at every hour of five weeks: 54 px is the widest date there is, 26 px "Now".
  const bad = []
  for (const days of [1, 7, 30, 60, 89, 91, 120, 200, 400, 1000]) {
    for (let hour = 0; hour < 35 * 24; hour++) {
      const now = to + hour * 3600000 + 60000
      const all = datesOf({ from: now - days * DAY, to: now }, ticksOf(now - days * DAY, now))
      for (const [px, some] of [[265, all.filter((one) => !one.thin)], [460, all.filter((one) => !one.thin)], [461, all]]) {
        const wide = days === 1 ? 34 : 54
        const xs = some.map((one) => (one.left / 100) * px)
        if (!xs.length || xs.some((x, i) => i && x - xs[i - 1] < wide + 1) || px - xs[xs.length - 1] < 26 + wide / 2) bad.push([days, hour, px, xs.map(Math.round).join(' ')].join(' | '))
      }
    }
  }
  t.eq([bad.length, bad.slice(0, 5)], [0, []], 'the dates keep clear of each other and of "Now" at every hour, and there is always one')
  t.ok([1, 2, 3, 7, 30, 89, 91, 1000, 9000].every((days) => ticksOf(to - days * DAY, to).length <= 9), 'never more than nine lines')
  if (was === undefined) delete process.env.TZ
  else process.env.TZ = was
}
{
  const { store, at, w, add } = open()
  add(w.todo, 'First')
  const now = START + 50 * DAY
  const groups = timelineOf(store, w.board, null, now)
  const all = windowOf('all', groups, now)
  t.eq([windowOf('week', groups, now), all.from < START && all.from > START - 2 * DAY, windowOf('all', [], now)], [{ from: now - 7 * DAY, to: now }, true, { from: now - 1.02 * DAY, to: now }], 'how far back: seven days; the first card and a little more; a day when there is none')
}
t.done()
