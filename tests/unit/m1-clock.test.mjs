// Unit tests: stamps and the hybrid clock (spec 7.2, rules R2, R3, R4) and record ids (spec 7.1).
// Every `now` and `rand` here is a test double: nothing reads the real clock or Math.random.
import { suite } from '../lib/assert.mjs'
import { SEED_STAMP, CLIENT_EXTERNAL, CLIENT_MIGRATION, DAY_MS, makeStamp, isStamp, stampTime, stampCounter, stampClient, withClient, isSkewed, randomClient, createClock } from '../../src/core/clock.js'
import { ID_RE, isId, makeId } from '../../src/core/ids.js'

const t = suite('m1-clock')

/** Strict equality with a readable failure line (t.eq cannot tell null, undefined and NaN apart). */
const is = (actual, expected, name) => t.ok(actual === expected, name, 'got ' + String(actual) + ' want ' + String(expected))

/** One assertion from a function that returns '' when all is well or a description of what is wrong. A throw fails it. */
function verify(name, fn) {
  let problem
  try {
    problem = fn()
  } catch (err) {
    problem = 'threw ' + ((err && err.message) || err)
  }
  return t.ok(!problem, name, problem)
}

/** mulberry32: a small seeded generator standing in for Math.random. */
function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** A wall clock the test moves by hand. */
function wallClock(ms) {
  const w = { ms, now: () => w.ms }
  return w
}

const T0 = Date.UTC(2026, 11, 24, 3, 0, 0) // 2026-12-24T03:00:00.000Z as a plain number
const MAX_MS = 36 ** 9 - 1 // the largest time nine base36 digits can hold
const cmpText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---------------------------------------------------------------------------------------------------------------------
// Stamps (spec 7.2): 9 base36 digits of ms, 2 of a counter, 4 of client id
// ---------------------------------------------------------------------------------------------------------------------

is(SEED_STAMP, '000000000000bld', 'seed stamp is time zero, counter zero, client 0bld')
is(SEED_STAMP.length, 15, 'seed stamp is 15 characters')
t.ok(isStamp(SEED_STAMP), 'seed stamp is a valid stamp')
is(stampTime(SEED_STAMP), 0, 'seed stamp time part is 0')
is(stampCounter(SEED_STAMP), 0, 'seed stamp counter part is 0')
is(stampClient(SEED_STAMP), '0bld', 'R3 seed stamp carries the reserved build client 0bld')
is(CLIENT_EXTERNAL, '0ext', 'R3 reserved client for adopted outside edits is 0ext')
is(CLIENT_MIGRATION, '0mig', 'R3 reserved client for migrations is 0mig')
is(DAY_MS, 24 * 60 * 60 * 1000, 'DAY_MS is 24 hours')

is(makeStamp(0, 0, 'aaaa'), '00000000000aaaa', 'makeStamp zero pads the time to 9 digits and the counter to 2')
is(makeStamp(35, 35, 'aaaa'), '00000000z0zaaaa', 'makeStamp writes base36 digits (35 is z)')
is(makeStamp(36, 36, 'aaaa'), '00000001010aaaa', 'makeStamp carries into the next base36 digit (36 is 10)')
is(makeStamp(MAX_MS, 1295, 'zzzz'), 'zzzzzzzzzzzzzzz', 'makeStamp at the largest time and counter is still 15 characters')
is(makeStamp(T0, 0, 'a7fz').length, 15, 'a stamp for a 2026 time is 15 characters')
is(makeStamp(T0, 1295, 'a7fz').slice(9, 11), 'zz', 'counter 1295 is written zz')

{
  // The header example of spec 6.3.
  const EX = '0mxk3w01c00a7fz'
  t.ok(isStamp(EX), 'the spec example hlc is a valid stamp')
  is(stampTime(EX), parseInt('0mxk3w01c', 36), 'stampTime reads the first 9 characters as base36 ms')
  is(stampCounter(EX), 0, 'stampCounter reads characters 10 and 11')
  is(stampClient(EX), 'a7fz', 'stampClient reads the last 4 characters')
  is(makeStamp(stampTime(EX), stampCounter(EX), stampClient(EX)), EX, 'makeStamp rebuilds a stamp from its parts')
  is(stampCounter(makeStamp(T0, 1295, 'a7fz')), 1295, 'stampCounter reads zz as 1295')
}

{
  const good = ['000000000000bld', '0mxk3w01c00a7fz', 'zzzzzzzzzzzzzzz', '000000000000000']
  const bad = [
    '', '0mxk3w01c00a7f', '0mxk3w01c00a7fzz', '0MXK3W01C00A7FZ', '0mxk3w01c00a7fZ', '0mxk3w01c00-7fz', '0mxk3w01c00 7fz',
    '0mxk3w01c00a7fz\n', '0mxk3w01c00a7f\n', ' 0mxk3w01c00a7f', null, undefined, 123456789012345, 0, true, {}, [], ['0mxk3w01c00a7fz'],
  ]
  t.ok(good.every((s) => isStamp(s) === true), 'isStamp accepts 15 characters of [0-9a-z]')
  verify('isStamp rejects wrong lengths, other characters, trailing newlines and non-strings', () => {
    const wrong = bad.filter((s) => isStamp(s) !== false)
    return wrong.length ? 'accepted ' + JSON.stringify(wrong) : ''
  })
}

{
  // Stamps compare as plain strings: string order must equal (time, counter, client) order.
  const rand = prng(11)
  const pick = (list) => list[Math.floor(rand() * list.length)]
  const times = [0, 1, 35, 36, 1295, 1296, 36 ** 8 - 1, 36 ** 8, T0 - 1, T0, T0 + 1, T0 + DAY_MS, MAX_MS]
  const counters = [0, 1, 9, 10, 35, 36, 1295]
  const clients = ['0bld', '0ext', '0mig', '1000', '9zzz', 'a000', 'a7fz', 'zzzz']
  const items = []
  for (let i = 0; i < 4000; i++) {
    const ms = rand() < 0.5 ? pick(times) : Math.floor(rand() * (MAX_MS + 1))
    const counter = rand() < 0.5 ? pick(counters) : Math.floor(rand() * 1296)
    const client = rand() < 0.5 ? pick(clients) : randomClient(rand)
    items.push({ ms, counter, client, stamp: makeStamp(ms, counter, client) })
  }
  t.ok(items.every((x) => x.stamp.length === 15 && isStamp(x.stamp)), 'every stamp is 15 characters of [0-9a-z] (4000 random stamps)')
  t.ok(
    items.every((x) => stampTime(x.stamp) === x.ms && stampCounter(x.stamp) === x.counter && stampClient(x.stamp) === x.client),
    'stampTime, stampCounter and stampClient give back what makeStamp was given (4000 random stamps)',
  )
  const byParts = items.slice().sort((a, b) => a.ms - b.ms || a.counter - b.counter || cmpText(a.client, b.client)).map((x) => x.stamp)
  const byText = items.map((x) => x.stamp).sort()
  t.ok(byParts.join() === byText.join(), 'stamps sort as plain strings: string order equals (time, counter, client) order (4000 random stamps)')
  t.ok(makeStamp(T0, 0, 'zzzz') < makeStamp(T0, 1, '0ext'), 'a higher counter beats a later client')
  t.ok(makeStamp(T0, 1295, 'zzzz') < makeStamp(T0 + 1, 0, '0ext'), 'a later millisecond beats a higher counter and client')
  t.ok(makeStamp(T0, 5, 'aaaa') < makeStamp(T0, 5, 'aaab'), 'at the same time and counter the client breaks the tie')
}

{
  const s = makeStamp(T0, 17, 'a7fz')
  const m = withClient(s, CLIENT_MIGRATION)
  is(m, s.slice(0, 11) + '0mig', 'withClient keeps the first 11 characters and swaps the client')
  t.ok(isStamp(m), 'withClient gives a valid stamp')
  t.ok(stampTime(m) === T0 && stampCounter(m) === 17 && stampClient(m) === '0mig', 'withClient keeps the time and the counter')
  is(withClient(s, 'a7fz'), s, 'withClient with the same client changes nothing')
  is(withClient(SEED_STAMP, '0mig'), '000000000000mig', 'withClient on the seed stamp')
}

// ---------------------------------------------------------------------------------------------------------------------
// R2: the hybrid clock
// ---------------------------------------------------------------------------------------------------------------------

{
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  is(clock.client, 'aaaa', 'the clock exposes its client id')
  is(clock.peek(), SEED_STAMP, 'peek() before anything was issued or observed is the seed stamp')

  const s1 = clock.tick()
  is(s1, makeStamp(T0, 0, 'aaaa'), 'R2 first tick: wall-clock time, counter 0, own client')
  is(clock.peek(), s1, 'peek() is the stamp just issued')

  const s2 = clock.tick()
  const s3 = clock.tick()
  is(s2, makeStamp(T0, 1, 'aaaa'), 'R2 wall clock stands still: same time, counter 1')
  is(s3, makeStamp(T0, 2, 'aaaa'), 'R2 wall clock stands still: same time, counter 2')
  t.ok(s1 < s2 && s2 < s3, 'R2 tick() is strictly increasing while the wall clock stands still')

  w.ms = T0 + 5
  const s4 = clock.tick()
  is(s4, makeStamp(T0 + 5, 0, 'aaaa'), 'R2 the counter restarts at 0 when the time advances')

  w.ms = T0 - 60000
  const s5 = clock.tick()
  const s6 = clock.tick()
  is(s5, makeStamp(T0 + 5, 1, 'aaaa'), 'R2 wall clock goes backwards: the time part stays at the last stamp time and the counter increments')
  is(s6, makeStamp(T0 + 5, 2, 'aaaa'), 'R2 wall clock still behind: the counter keeps incrementing')
  t.ok(s3 < s4 && s4 < s5 && s5 < s6, 'R2 tick() is strictly increasing when the wall clock goes backwards')

  w.ms = T0 + 5
  const s7 = clock.tick()
  is(s7, makeStamp(T0 + 5, 3, 'aaaa'), 'R2 wall clock back at the last stamp time: still no reuse, the counter increments')

  w.ms = T0 + 6
  const s8 = clock.tick()
  is(s8, makeStamp(T0 + 6, 0, 'aaaa'), 'R2 wall clock passes the last stamp time: the time advances and the counter restarts')
  t.ok(s6 < s7 && s7 < s8, 'R2 tick() is strictly increasing once the wall clock catches up')
  is(clock.peek(), s8, 'peek() follows the latest tick')
}

{
  const w = wallClock(T0 + 0.75)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const s = clock.tick()
  is(s, makeStamp(T0, 0, 'aaaa'), 'a fractional wall-clock reading is floored to whole ms')
  is(s.length, 15, 'a stamp from a fractional reading is still 15 characters')
}

{
  // Counter rollover: 1296 stamps fit in one millisecond (counters 00 to zz); the next borrows the following ms.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const stamps = []
  for (let i = 0; i < 1297; i++) stamps.push(clock.tick())
  is(stamps[1295], makeStamp(T0, 1295, 'aaaa'), 'R2 the 1296th tick in one ms has counter 1295 (zz)')
  is(stamps[1296], makeStamp(T0 + 1, 0, 'aaaa'), 'R2 past counter 1295 the clock rolls into the next ms with counter 0')
  t.ok(stamps.every((s) => s.length === 15 && isStamp(s)), 'R2 every stamp around the rollover is a valid 15-character stamp')
  verify('R2 1297 ticks at a frozen wall clock are strictly increasing', () => {
    for (let i = 1; i < stamps.length; i++) if (!(stamps[i - 1] < stamps[i])) return 'tick ' + i + ': ' + stamps[i - 1] + ' then ' + stamps[i]
    return ''
  })

  w.ms = T0 + 1
  const after = clock.tick()
  is(after, makeStamp(T0 + 1, 1, 'aaaa'), 'R2 when the wall clock reaches the borrowed ms the clock does not issue its counter 0 again')

  let last = after
  let increasing = true
  for (let i = 0; i < 1295; i++) {
    const s = clock.tick()
    if (!(last < s)) increasing = false
    last = s
  }
  is(last, makeStamp(T0 + 2, 0, 'aaaa'), 'R2 a second rollover borrows the ms after that')
  t.ok(increasing, 'R2 strictly increasing through the second rollover')
  is(clock.peek(), last, 'peek() after the rollovers is the last stamp')

  w.ms = T0 + 10
  is(clock.tick(), makeStamp(T0 + 10, 0, 'aaaa'), 'R2 after rollovers the clock rejoins the wall clock once it is ahead')
}

{
  // observe() raises the high-water mark.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const s1 = clock.tick()

  const ahead = makeStamp(T0 + 5000, 7, 'zzzz')
  clock.observe(ahead)
  is(clock.peek(), ahead, 'R2 peek() is the observed stamp when it is the highest seen')
  const s2 = clock.tick()
  t.ok(s2 > ahead, 'R2 the tick after observe() is greater than the observed stamp', s2 + ' is not above ' + ahead)
  is(s2, makeStamp(T0 + 5000, 8, 'aaaa'), 'R2 after observing a later time the tick keeps that time and increments its counter')
  is(clock.peek(), s2, 'peek() is the new tick once it passes the observed stamp')

  const older = makeStamp(T0 - 5000, 99, 'zzzz')
  clock.observe(older)
  is(clock.peek(), s2, 'R2 observing an older stamp does not lower the high-water mark')
  const s3 = clock.tick()
  is(s3, makeStamp(T0 + 5000, 9, 'aaaa'), 'R2 observing an older stamp does not disturb the sequence')

  const sameMs = makeStamp(T0 + 5000, 500, 'bbbb')
  clock.observe(sameMs)
  const s4 = clock.tick()
  is(s4, makeStamp(T0 + 5000, 501, 'aaaa'), 'R2 observing a higher counter at the current time lifts the counter above it')

  const lowerCounter = makeStamp(T0 + 5000, 3, 'zzzz')
  clock.observe(lowerCounter)
  const s5 = clock.tick()
  is(s5, makeStamp(T0 + 5000, 502, 'aaaa'), 'R2 observing a lower counter at the current time changes nothing')
  t.ok(s1 < s2 && s2 < s3 && s3 < s4 && s4 < s5, 'R2 strictly increasing across observations')

  w.ms = T0 + 9000
  const s6 = clock.tick()
  is(s6, makeStamp(T0 + 9000, 0, 'aaaa'), 'R2 when the wall clock passes the observed time the clock follows the wall clock again')
}

{
  // An observed stamp with the same ms and counter as the last issued one, but a later client suffix.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const mine = clock.tick()
  const theirs = withClient(mine, 'zzzz')
  t.ok(theirs > mine, 'a later client at the same ms and counter sorts after the clock\'s own stamp')
  clock.observe(theirs)
  is(clock.peek(), theirs, 'R2 peek() is the observed same-instant stamp with the later client')
  const next = clock.tick()
  t.ok(next > theirs, 'R2 the next tick beats an observed stamp with a later client at the same ms and counter', next + ' is not above ' + theirs)
  is(next, makeStamp(T0, 1, 'aaaa'), 'R2 it does so by moving the counter on, not by reusing the instant')
  is(clock.peek(), next, 'peek() moves to the new tick')
}

{
  // The same, on a clock that has not issued anything yet.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const theirs = makeStamp(T0, 0, 'zzzz') // exactly the instant this clock would issue first
  clock.observe(theirs)
  const first = clock.tick()
  t.ok(first > theirs, 'R2 a fresh clock that observed (now, 0, later client) ticks above it', first + ' is not above ' + theirs)
  is(first, makeStamp(T0, 1, 'aaaa'), 'R2 the fresh clock starts one counter above the observed stamp')
}

{
  // Observing counter zz: the next tick has to roll into the next millisecond.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const full = makeStamp(T0 + 9000, 1295, 'bbbb')
  clock.observe(full)
  const next = clock.tick()
  t.ok(next > full, 'R2 the tick after observing counter zz is greater than it', next + ' is not above ' + full)
  is(next, makeStamp(T0 + 9001, 0, 'aaaa'), 'R2 observing counter zz makes the next tick roll into the next ms')

  const w2 = wallClock(T0)
  const clock2 = createClock({ now: w2.now, client: 'aaaa' })
  clock2.observe(makeStamp(T0, 1295, 'zzzz'))
  is(clock2.tick(), makeStamp(T0 + 1, 0, 'aaaa'), 'R2 observing counter zz at the current wall time also rolls into the next ms')
}

{
  // Things that are not stamps are ignored.
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const s1 = clock.tick()
  const junk = [undefined, null, 0, 123456789012345, '', 'zzzzzzzzzzzzzz', 'zzzzzzzzzzzzzzzz', 'ZZZZZZZZZZZZZZZ', 'zzzzzzzzz zzzzz', {}, [], true]
  verify('observe() ignores values that are not stamps without throwing', () => {
    for (const x of junk) clock.observe(x)
    return clock.peek() === s1 ? '' : 'peek() moved to ' + clock.peek()
  })
  is(clock.tick(), makeStamp(T0, 1, 'aaaa'), 'after ignoring junk the clock continues from where it was')
}

{
  // tick(clientOverride)
  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'mmmm' })
  const a = clock.tick()
  const ext = clock.tick(CLIENT_EXTERNAL)
  is(ext, makeStamp(T0, 1, '0ext'), 'tick(client) stamps that one tick with the given client')
  const b = clock.tick()
  is(b, makeStamp(T0, 2, 'mmmm'), 'the client override lasts for one stamp only')
  const hi = clock.tick('zzzz')
  is(hi, makeStamp(T0, 3, 'zzzz'), 'tick(client) with a client that sorts after the clock\'s own')
  is(clock.peek(), hi, 'peek() counts a stamp issued for another client')
  const c = clock.tick()
  t.ok(a < ext && ext < b && b < hi && hi < c, 'R2 strictly increasing across client overrides that sort before and after the clock\'s own client')
  is(clock.client, 'mmmm', 'an override does not change the clock\'s own client')
  w.ms = T0 + 1
  is(clock.tick(CLIENT_MIGRATION), makeStamp(T0 + 1, 0, '0mig'), 'tick(client) follows the wall clock like any tick')
}

{
  // Two clocks on one wall clock (two tabs): observing each other keeps both above everything seen.
  const w = wallClock(T0)
  const a = createClock({ now: w.now, client: 'aaaa' })
  const b = createClock({ now: w.now, client: 'bbbb' })
  const a1 = a.tick()
  const b1 = b.tick()
  t.ok(a1 !== b1 && a1.slice(0, 11) === b1.slice(0, 11), 'R3 two clients at the same instant give different stamps that differ only in the client part')
  a.observe(b1)
  b.observe(a1)
  const a2 = a.tick()
  const b2 = b.tick()
  t.ok(a2 > a1 && a2 > b1 && b2 > a1 && b2 > b1, 'R2 after observing each other both clocks tick above both earlier stamps')
}

{
  // Fuzz against rule R2 read literally: the time part is the later of the wall clock and the last stamp's time; the
  // counter restarts at 0 when the time advances and otherwise increments, rolling into the next ms past 1295.
  const rand = prng(20261224)
  const pick = (list) => list[Math.floor(rand() * list.length)]
  const w = wallClock(T0)
  const own = 'k3k3'
  const clock = createClock({ now: w.now, client: own })
  let high = SEED_STAMP // the largest stamp issued or observed so far
  let ticks = 0
  let observed = 0
  let rollovers = 0
  let backwards = 0
  let problem = ''
  for (let i = 0; i < 30000 && !problem; i++) {
    const r = rand()
    if (r < 0.2) {
      w.ms += Math.floor(rand() * 3) // creeps forward or stands still
    } else if (r < 0.25) {
      w.ms -= Math.floor(rand() * 5000) // jumps backwards
      backwards++
    } else if (r < 0.28) {
      w.ms += Math.floor(rand() * 100000) // jumps forwards
    } else if (r < 0.45) {
      const ms = Math.max(0, stampTime(high) + Math.floor((rand() - 0.6) * 2000))
      const counter = rand() < 0.25 ? 1295 : Math.floor(rand() * 1296)
      const s = makeStamp(ms, counter, rand() < 0.3 ? 'zzzz' : randomClient(rand))
      clock.observe(s)
      observed++
      if (s > high) high = s
      if (clock.peek() !== high) problem = 'step ' + i + ': after observe(' + s + ') peek() is ' + clock.peek() + ', want ' + high
    } else {
      const as = rand() < 0.2 ? pick(['0ext', '0mig', 'zzzz', '1000']) : undefined
      const lastTime = stampTime(high)
      const lastCounter = stampCounter(high)
      let want
      if (w.ms > lastTime) want = makeStamp(w.ms, 0, as || own)
      else if (lastCounter < 1295) want = makeStamp(lastTime, lastCounter + 1, as || own)
      else {
        want = makeStamp(lastTime + 1, 0, as || own)
        rollovers++
      }
      const s = clock.tick(as)
      ticks++
      if (!isStamp(s)) problem = 'step ' + i + ': tick gave ' + s
      else if (!(s > high)) problem = 'step ' + i + ': tick ' + s + ' is not above ' + high
      else if (s !== want) problem = 'step ' + i + ': tick ' + s + ', rule R2 gives ' + want + ' (wall ' + w.ms + ', last ' + high + ')'
      else if (clock.peek() !== s) problem = 'step ' + i + ': peek() is ' + clock.peek() + ' after tick ' + s
      high = s
    }
  }
  t.ok(!problem, 'R2 fuzz: every tick is above everything issued or observed and equals what the rule gives; peek() is always the highest', problem)
  t.ok(ticks > 10000 && observed > 3000 && rollovers > 100 && backwards > 500, 'R2 fuzz exercised ticks, observations, rollovers and a backwards wall clock', JSON.stringify({ ticks, observed, rollovers, backwards }))
}

// ---------------------------------------------------------------------------------------------------------------------
// R3: client ids
// ---------------------------------------------------------------------------------------------------------------------

{
  const rand = prng(3)
  const made = []
  for (let i = 0; i < 5000; i++) made.push(randomClient(rand))
  verify('R3 randomClient gives 4 characters of [0-9a-z] (5000 draws)', () => {
    const wrong = made.filter((c) => typeof c !== 'string' || !/^[0-9a-z]{4}$/.test(c))
    return wrong.length ? 'got ' + JSON.stringify(wrong.slice(0, 5)) : ''
  })
  verify('R3 randomClient never starts with the reserved 0 (5000 draws)', () => {
    const wrong = made.filter((c) => c[0] === '0')
    return wrong.length ? 'got ' + JSON.stringify(wrong.slice(0, 5)) : ''
  })
  const firsts = new Set(made.map((c) => c[0]))
  const rest = new Set(made.flatMap((c) => c.slice(1).split('')))
  is(firsts.size, 35, 'R3 the first character uses all 35 of 1-9a-z')
  is(rest.size, 36, 'R3 the other characters use all 36 of 0-9a-z')
  t.ok(new Set(made).size > 4900, 'R3 5000 draws are nearly all different (two tabs are two clients)', 'only ' + new Set(made).size + ' distinct')
  t.ok(made.every((c) => isStamp(makeStamp(T0, 0, c))), 'R3 every random client makes a valid stamp')

  is(randomClient(() => 0), '1000', 'R3 rand() at its minimum gives 1000, not a reserved id')
  is(randomClient(() => 1 - Number.EPSILON), 'zzzz', 'R3 rand() just under 1 gives zzzz and stays in range')
  is(randomClient(prng(42)), randomClient(prng(42)), 'randomClient is a pure function of rand')
  t.ok(randomClient(prng(42)) !== randomClient(prng(43)), 'different random streams give different clients')
  t.ok([CLIENT_EXTERNAL, CLIENT_MIGRATION, stampClient(SEED_STAMP)].every((c) => c[0] === '0' && /^[0-9a-z]{4}$/.test(c)), 'R3 the reserved clients 0ext, 0mig and 0bld all begin with 0')
  t.ok(!made.includes('0ext') && !made.includes('0mig') && !made.includes('0bld'), 'R3 a random client never collides with a reserved one')
}

// ---------------------------------------------------------------------------------------------------------------------
// R4: skew
// ---------------------------------------------------------------------------------------------------------------------

{
  is(isSkewed(makeStamp(T0 + DAY_MS + 1, 0, 'aaaa'), T0), true, 'R4 a stamp 24 h and 1 ms ahead of the wall clock is skewed')
  is(isSkewed(makeStamp(T0 + DAY_MS, 0, 'aaaa'), T0), false, 'R4 a stamp exactly 24 h ahead is not skewed (more than 24 h is)')
  is(isSkewed(makeStamp(T0 + DAY_MS, 1295, 'zzzz'), T0), false, 'R4 skew looks at the time part only, not the counter or client')
  is(isSkewed(makeStamp(T0 + DAY_MS - 1, 0, 'aaaa'), T0), false, 'R4 a stamp just under 24 h ahead is not skewed')
  is(isSkewed(makeStamp(T0, 0, 'aaaa'), T0), false, 'R4 a stamp at the wall-clock time is not skewed')
  is(isSkewed(makeStamp(T0 - 400 * DAY_MS, 0, 'aaaa'), T0), false, 'R4 a stamp far in the past is not skewed')
  is(isSkewed(makeStamp(T0 + 400 * DAY_MS, 0, 'aaaa'), T0), true, 'R4 a stamp a year ahead is skewed')
  is(isSkewed(SEED_STAMP, T0), false, 'R4 the seed stamp is not skewed')

  const w = wallClock(T0)
  const clock = createClock({ now: w.now, client: 'aaaa' })
  const future = makeStamp(T0 + 3 * DAY_MS, 4, 'bbbb')
  t.ok(isSkewed(future, w.now()), 'R4 a stamp three days ahead is reported as skewed')
  clock.observe(future)
  const next = clock.tick()
  t.ok(next > future && stampTime(next) === T0 + 3 * DAY_MS, 'R4 a skewed stamp is still accepted: the clock moves above it', 'tick gave ' + next)
  t.ok(isSkewed(next, w.now()), 'R4 stamps issued after adopting a skewed time are themselves ahead of the wall clock')
}

// ---------------------------------------------------------------------------------------------------------------------
// Ids (spec 7.1): <prefix>_<9 base36 digits of the creation time><5 random base36 characters>
// ---------------------------------------------------------------------------------------------------------------------

{
  const SHAPE = /^[a-z]_[0-9a-z]{9}[0-9a-z]{5}$/
  const id = makeId('c', () => T0, prng(5))
  t.ok(SHAPE.test(id), '7.1 makeId gives <prefix>_<9 base36 digits><5 characters>', 'got ' + id)
  is(id.length, 16, '7.1 an engine-made id is 16 characters')
  is(id.slice(0, 2), 'c_', '7.1 the id starts with the prefix and an underscore')
  is(id.slice(2, 11), T0.toString(36).padStart(9, '0'), '7.1 the 9 digits are the creation time in base36')
  is(parseInt(id.slice(2, 11), 36), T0, '7.1 the creation time can be read back from the id')
  is(id.slice(2, 11), makeStamp(T0, 0, 'aaaa').slice(0, 9), '7.1 an id and a stamp made at the same ms share their time digits')

  is(makeId('c', () => 0, () => 0), 'c_00000000000000', '7.1 time zero is zero padded to 9 digits; rand() at its minimum gives 00000')
  is(makeId('b', () => 35, () => 1 - Number.EPSILON), 'b_00000000zzzzzz', '7.1 rand() just under 1 gives zzzzz and stays in range')
  is(makeId('l', () => MAX_MS, () => 0.5), 'l_zzzzzzzzziiiii', '7.1 the largest 9-digit time still gives a 16-character id')
  is(makeId('c', () => T0 + 0.9, () => 0), makeId('c', () => T0, () => 0), '7.1 a fractional time is floored')
  is(makeId('c', () => T0, prng(9)), makeId('c', () => T0, prng(9)), 'makeId is a pure function of now and rand')
  t.ok(makeId('c', () => T0, prng(9)) !== makeId('c', () => T0, prng(10)), 'different random streams give different ids at the same ms')

  verify('7.1 every type letter gives a valid id of the documented shape', () => {
    const rand = prng(6)
    for (const letter of 'blckmtusnvw') {
      const made = makeId(letter, () => T0, rand)
      if (!SHAPE.test(made) || made[0] !== letter || !isId(made)) return 'prefix ' + letter + ' gave ' + made
    }
    return ''
  })
  t.ok(SHAPE.test('c_0mxk3v9q2k4h7p') && isId('c_0mxk3v9q2k4h7p'), '7.1 the spec example id has the documented shape')

  verify('7.1 5000 ids made in one ms are valid and (nearly) all different', () => {
    const rand = prng(8)
    const seen = new Set()
    for (let i = 0; i < 5000; i++) {
      const made = makeId('c', () => T0, rand)
      if (!SHAPE.test(made) || !isId(made)) return 'bad id ' + made
      seen.add(made)
    }
    return seen.size >= 4995 ? '' : 'only ' + seen.size + ' distinct ids'
  })
}

{
  // F9 relies on this: ids made later sort later, so new records append within their group.
  const rand = prng(99)
  let ms = T0
  const ids = []
  for (let i = 0; i < 3000; i++) {
    ms += 1 + Math.floor(rand() * 1000)
    ids.push(makeId('c', () => ms, rand))
  }
  t.ok(ids.slice().sort().join() === ids.join(), 'F9 ids made later sort later as plain strings (3000 ids at increasing times)')

  const edges = [0, 1, 35, 36, 1295, 1296, T0, 36 ** 8 - 1, 36 ** 8, MAX_MS] // ascending: T0 is below 36^8
  const edgeIds = edges.map((at) => makeId('c', () => at, rand))
  t.ok(edgeIds.slice().sort().join() === edgeIds.join(), 'F9 the order holds across base36 digit boundaries because the time is zero padded', edgeIds.join(' '))
  t.ok(makeId('c', () => T0, () => 1 - Number.EPSILON) < makeId('c', () => T0 + 1, () => 0), 'F9 one ms later sorts later whatever the random tail')
}

{
  const good = ['ws', 'a', 'Z', '0', '_', '-', 'c_0mxk3v9q2k4h7p', 'My-Card_01', 'x'.repeat(40)]
  const bad = ['', 'x'.repeat(41), 'a b', ' a', 'a ', 'a.b', 'a/b', 'a:b', 'caf\u00e9', 'a\n', 'c_1\n', null, undefined, 12, 0, true, {}, [], ['a']]
  verify('7.1 isId accepts 1 to 40 characters of [A-Za-z0-9_-]', () => {
    const wrong = good.filter((x) => isId(x) !== true)
    return wrong.length ? 'rejected ' + JSON.stringify(wrong) : ''
  })
  verify('7.1 isId rejects empty, 41 characters, other characters, trailing newlines and non-strings', () => {
    const wrong = bad.filter((x) => isId(x) !== false)
    return wrong.length ? 'accepted ' + JSON.stringify(wrong) : ''
  })
  t.ok(ID_RE.test('ws') && !ID_RE.test('a b'), 'ID_RE is the same test as isId for strings')
}

t.done()
