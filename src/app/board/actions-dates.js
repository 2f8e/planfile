// Start dates and repeating cards, the pure side (docs/BOARD.md, "Where the extras meet (step B)"): the arithmetic of
// calendar days, the repeat rule of a card, and the one action that writes a card's dates. No window, no document,
// nothing from src/app/board/actions.js (which imports this file): it runs in Node and is tested there.
//
// A date is what the `date` kind of the registry holds: a calendar day, `YYYY-MM-DD`, or a day and a minute of it,
// `YYYY-MM-DDTHH:MM`. Everything here counts in calendar days and copies a time of day as the text it is, so no
// clock, no time zone and no change to daylight-saving time can move a date or a time. The only thing read from a
// clock is which day today is (`todayOf`), and that time is handed in.
//
// THE REPEAT RULE, as `card.recur` holds it (a small plain object):
//
//   { unit: 'day' | 'weekday' | 'week' | 'month' | 'year', every: 1 … 999 }
//
//   every   the card comes back every so many units (`weekday`: always 1, Monday to Friday)
//   day     written by this module only, for `month` and `year`: the day of the month the series aims at, 29 to 31,
//           while the due date of the card had to stop short of it (monthly on the 31st: the card of February is due
//           on the 28th and carries `day: 31`, so the one of March is due on the 31st again and carries none)
//
// Nothing else is a rule: another key, another unit, a number that is no whole number from 1 to 999. Whatever else
// is found in `recur` reads as "Never" and is left as it is until the user chooses a rule or "Never".
const VALUE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/
const UNITS = ['day', 'weekday', 'week', 'month', 'year']
const WORDS = { day: ['daily', 'days'], week: ['weekly', 'weeks'], month: ['monthly', 'months'], year: ['yearly', 'years'] }

/** The most units a rule can skip. */
export const EVERY_MAX = 999

/** The choices of "Repeat", in the order they are offered; any other rule is one of "Every N days, weeks, months or years". */
export const REPEATS = Object.freeze([
  { key: 'never', label: 'Never', rule: null },
  { key: 'daily', label: 'Daily', rule: { unit: 'day', every: 1 } },
  { key: 'weekday', label: 'Every weekday', rule: { unit: 'weekday', every: 1 } },
  { key: 'weekly', label: 'Weekly', rule: { unit: 'week', every: 1 } },
  { key: 'two-weeks', label: 'Every two weeks', rule: { unit: 'week', every: 2 } },
  { key: 'monthly', label: 'Monthly', rule: { unit: 'month', every: 1 } },
  { key: 'yearly', label: 'Yearly', rule: { unit: 'year', every: 1 } },
])

const pad = (n, width = 2) => String(n).padStart(width, '0')
const daysIn = (year, month) => (month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31)

/** The live record with that id when it is of that type, else null. */
const live = (store, id, type) => {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

/** A calendar day as a number that goes up by one a day (0 is 1 January 1970), by the rules of the calendar alone. */
function dayNumber(year, month, day) {
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const inEra = y - era * 400
  const inYear = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1
  return era * 146097 + inEra * 365 + Math.floor(inEra / 4) - Math.floor(inEra / 100) + inYear - 719468
}

/** The calendar day of such a number: [year, month, day]. */
function dayAt(number) {
  const z = number + 719468
  const era = Math.floor(z / 146097)
  const inEra = z - era * 146097
  const yearOfEra = Math.floor((inEra - Math.floor(inEra / 1460) + Math.floor(inEra / 36524) - Math.floor(inEra / 146096)) / 365)
  const inYear = inEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100))
  const shifted = Math.floor((5 * inYear + 2) / 153)
  const month = shifted < 10 ? shifted + 3 : shifted - 9
  return [yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, inYear - Math.floor((153 * shifted + 2) / 5) + 1]
}

/** A date value taken apart: `{ y, m, d, time ('' or 'HH:MM'), n (the number of its day) }`; null when it is no real date. */
function read(value) {
  const hit = typeof value === 'string' ? VALUE.exec(value) : null
  if (!hit) return null
  const [y, m, d] = [+hit[1], +hit[2], +hit[3]]
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null
  if (hit[4] !== undefined && (+hit[4] > 23 || +hit[5] > 59)) return null
  return { y, m, d, time: hit[4] === undefined ? '' : hit[4] + ':' + hit[5], n: dayNumber(y, m, d) }
}

/** The day of the month of a date value; 0 for what is no date. */
const monthDay = (value) => (read(value) || { d: 0 }).d

/** The date value of a day and a time of day ('' for none); null for a year the registry does not hold. */
const write = (y, m, d, time) => (y < 1 || y > 9999 ? null : pad(y, 4) + '-' + pad(m) + '-' + pad(d) + (time ? 'T' + time : ''))

/** The local calendar day at the time `now` (milliseconds), as `YYYY-MM-DD`. */
export function todayOf(now) {
  const date = new Date(now)
  return pad(date.getFullYear(), 4) + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

/** Whether `value` is a date the registry holds and the calendar has (not the 31st of February). */
export function isDate(value) {
  return read(value) !== null
}

/**
 * Whether a start date lies after a due date: on a later day, or at a later minute of the same day when both name
 * one. False when either is missing or is no date.
 */
export function startsAfter(start, due) {
  const a = read(start)
  const b = read(due)
  return !!a && !!b && (a.n > b.n || (a.n === b.n && !!a.time && !!b.time && a.time > b.time))
}

/** The rule in `value` (what a card holds in `recur`) as `{ unit, every }` or `{ unit, every, day }`; null for anything that is no rule (see the head of this file). */
export function ruleOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { unit, every, day } = value
  if (!UNITS.includes(unit) || !Number.isInteger(every) || every < 1 || every > EVERY_MAX || (unit === 'weekday' && every !== 1)) return null
  const aimed = unit === 'month' || unit === 'year'
  if (Object.keys(value).some((key) => key !== 'unit' && key !== 'every' && !(key === 'day' && aimed))) return null
  if (day === undefined) return { unit, every }
  return Number.isInteger(day) && day >= 29 && day <= 31 ? { unit, every, day } : null
}

const sameRule = (a, b) => (a === null || b === null ? a === b : a.unit === b.unit && a.every === b.every && a.day === b.day)

/** Which choice of REPEATS a card's `recur` is: its key, 'custom' for a rule that is none of them, 'never' for no rule. */
export function repeatKey(value) {
  const rule = ruleOf(value)
  if (!rule) return 'never'
  const choice = REPEATS.find((one) => one.rule && one.rule.unit === rule.unit && one.rule.every === rule.every)
  return choice ? choice.key : 'custom'
}

/** A rule in words: "Repeats every two weeks". '' for what is no rule. */
export function repeatWords(value) {
  const rule = ruleOf(value)
  if (!rule) return ''
  if (rule.unit === 'weekday') return 'Repeats every weekday'
  return 'Repeats ' + (rule.every === 1 ? WORDS[rule.unit][0] : 'every ' + (rule.every === 2 ? 'two' : rule.every) + ' ' + WORDS[rule.unit][1])
}

/**
 * The due date that follows `due` by the rule `recur`: the first date of the series after `due` that lies after
 * the day `today` (`YYYY-MM-DD`). A daily card that was left alone for a week comes back for tomorrow, once, not seven
 * times. A time of day is kept as it is written. Monthly and yearly aim at the day of the month the series started
 * on: in a month that is too short they take its last day, and say in the rule which day they are after.
 * → `{ due, rule }`, the rule being what the next card carries; null when there is no rule, no due date, or no such
 * date (the year 10000).
 */
export function nextDue(due, recur, today) {
  const rule = ruleOf(recur)
  const from = read(due)
  const now = read(today)
  if (!rule || !from || !now) return null
  const plain = { unit: rule.unit, every: rule.every }
  if (rule.unit === 'month' || rule.unit === 'year') {
    // The day the series aims at: the one the rule names, as long as the due date still is where that left it (the
    // last day of a shorter month); otherwise the day of the due date itself.
    const aim = rule.day !== undefined && rule.day > from.d && from.d === daysIn(from.y, from.m) ? rule.day : from.d
    const step = rule.unit === 'year' ? rule.every * 12 : rule.every
    const start = from.y * 12 + from.m - 1
    let k = Math.max(1, Math.floor((now.y * 12 + now.m - 1 - start) / step))
    for (;;) {
      const at = start + k * step
      const [y, m] = [Math.floor(at / 12), (at % 12) + 1]
      const d = Math.min(aim, daysIn(y, m))
      const value = write(y, m, d, from.time)
      if (value === null) return null
      if (dayNumber(y, m, d) > now.n) return { due: value, rule: d < aim ? { ...plain, day: aim } : plain }
      k++
    }
  }
  let n
  if (rule.unit === 'weekday') {
    n = Math.max(from.n, now.n) + 1
    while ((((n + 4) % 7) + 7) % 7 === 0 || (((n + 4) % 7) + 7) % 7 === 6) n++ // 1 January 1970 was a Thursday
  } else {
    const step = rule.every * (rule.unit === 'week' ? 7 : 1)
    n = from.n + Math.max(1, Math.floor((now.n - from.n) / step) + 1) * step
  }
  const value = write(...dayAt(n), from.time)
  return value === null ? null : { due: value, rule: plain }
}

/**
 * The start date of the next card: as many days before its due date `nextDue` as `start` lies before `due`, with
 * the time of day the start has. null when there is no start, or one that lies after the due date.
 */
export function nextStart(start, due, next) {
  const [a, b, c] = [read(start), read(due), read(next)]
  if (!a || !b || !c || a.n > b.n) return null
  return write(...dayAt(c.n - (b.n - a.n)), a.time)
}

/**
 * What the next card of a repeating one takes in place of the card's own fields, when the card `card` is finished at
 * the time `now` (milliseconds): `{ start, due, recur, done, doneAt }`, the `over` of `cardPlan` in actions.js. null
 * when no card follows: the card has no rule or no due date, is a template, or is archived.
 */
export function nextOf(store, card, now) {
  if (store.value(card, 'template') === true || store.value(card, 'archived') === true) return null
  const due = store.value(card, 'due')
  const next = nextDue(due, store.value(card, 'recur'), todayOf(now))
  return next && { start: nextStart(store.value(card, 'start'), due, next.due), due: next.due, recur: next.rule, done: false, doneAt: null }
}

/**
 * Write the dates of a card: `dates` is `{ start, due, recur }`, each key optional. A key that is left out is left
 * alone; `start` and `due` are a date value or null (none), `recur` a rule or null ("Never"). One transaction,
 * labelled by what changes: "Set due date", "Remove due date", "Set start date", "Remove start date", "Set repeat",
 * "Remove repeat", and "Set dates" or "Remove dates" for more than one of them.
 *
 * A rule lives with its due date: when the due date goes, a rule goes with it (what is no rule stays as it is,
 * unless `recur` is given), and a rule that aimed at a day of the month forgets it when the due date moves to another
 * day. A rule that is chosen again as it is keeps what it aimed at.
 * → false when there is nothing to change, when the card has gone, when a value is no date or no rule, or when the
 * start would lie after the due date (`startsAfter`).
 */
export function setDates(store, cardId, dates = {}) {
  const card = live(store, cardId, 'card')
  if (!card) return false
  const had = { start: store.value(card, 'start'), due: store.value(card, 'due'), recur: store.value(card, 'recur') }
  const start = dates.start === undefined ? had.start : dates.start || null
  const due = dates.due === undefined ? had.due : dates.due || null
  if ((dates.start !== undefined && start !== null && !isDate(start)) || (dates.due !== undefined && due !== null && !isDate(due))) return false
  if ((dates.start !== undefined || dates.due !== undefined) && startsAfter(start, due)) return false
  const rule = ruleOf(had.recur)
  let recur = rule // what the card is to hold; undefined while what it holds is no rule and none was chosen
  if (dates.recur !== undefined) {
    recur = dates.recur === null ? null : ruleOf(dates.recur)
    if (dates.recur !== null && !recur) return false
    if (recur && rule && recur.day === undefined && recur.unit === rule.unit && recur.every === rule.every) recur = rule
  } else if (!rule) recur = undefined
  if (recur && due === null) recur = null
  if (recur && recur.day !== undefined && monthDay(due) !== monthDay(had.due)) recur = { unit: recur.unit, every: recur.every }
  const patch = {}
  if (start !== had.start) patch.start = start
  if (due !== had.due) patch.due = due
  // (What the card held that was no rule gives way to whatever was chosen, "Never" included.)
  if (recur !== undefined && (rule ? !sameRule(recur, rule) : had.recur !== null || recur !== null)) patch.recur = recur
  // (A rule that only follows its due date is not what the action is called after.)
  const what = Object.keys(patch).filter((key) => key !== 'recur' || dates.recur !== undefined)
  if (!Object.keys(patch).length) return false
  const one = what.length === 1 ? what[0] : what.length ? '' : 'recur'
  const label =
    one === 'due' ? (due ? 'Set due date' : 'Remove due date') : one === 'start' ? (start ? 'Set start date' : 'Remove start date') : one === 'recur' ? (patch.recur ? 'Set repeat' : 'Remove repeat') : start === null && due === null ? 'Remove dates' : 'Set dates'
  const before = store.version
  store.tx(label, (t) => t.update(cardId, patch))
  return store.version !== before
}

/**
 * What `setDates` would write, without writing it: `{ label, patch }`, the label of its transaction and the fields
 * it gives the card; null where it writes nothing (where it answers false). For an action that sets the dates of
 * several cards in ONE transaction of its own: no transaction opens inside another, and the rules above (a rule
 * lives with its due date, no start after the due date) are to stay in this one place. `setDates` runs here on a
 * store that only reads, and that notes what it is handed to write.
 */
export function datesPatch(store, cardId, dates) {
  let plan = null
  const note = (label, patch) => {
    plan = { label, patch }
  }
  const reading = { get: (id) => store.get(id), value: (rec, field) => store.value(rec, field), version: 0, tx: (label, fn) => fn({ update: (id, patch) => note(label, patch) }) }
  setDates(reading, cardId, dates)
  return plan
}
