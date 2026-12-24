// Ordering keys: spec 7.3 rules R5 and R6, and what R7 needs from src/core/order.js.
// Run: node tests/unit/m1-order.test.mjs
import { readFileSync } from 'node:fs'
import { suite } from '../lib/assert.mjs'
import { PlanfileError } from '../../src/core/errors.js'
import { keyBetween, keysBetween } from '../../src/core/order.js'

const t = suite('m1-order')

const KEY = /^[0-9A-Za-z]{1,64}$/ // spec 7.3: what a `pos` may be
const ALPHABET = /^[0-9A-Za-z]+$/
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const TOP = 'z'.repeat(27) // the highest integer part
const FLOOR = 'A' + '0'.repeat(26) // the lowest integer part: a key only with a fraction after it

/** Seeded random numbers in [0, 1) (mulberry32), so every run inserts at the same places. */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = s
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** Index of the first key that is not above the one before it, or -1 when strictly ascending. */
function firstUnordered(keys) {
  for (let i = 1; i < keys.length; i++) if (!(keys[i - 1] < keys[i])) return i
  return -1
}

function longest(keys) {
  let max = 0
  for (const k of keys) if (k.length > max) max = k.length
  return max
}

function countNot(keys, re) {
  let n = 0
  for (const k of keys) if (typeof k !== 'string' || !re.test(k)) n++
  return n
}

/** 'E_ORDER' when fn throws that PlanfileError; otherwise a description of what happened instead. */
function outcome(fn) {
  try {
    return 'returned ' + JSON.stringify(fn())
  } catch (err) {
    return err instanceof PlanfileError ? err.code : 'threw ' + (err && err.name)
  }
}

/** True when keyBetween(a, b) returns a key strictly between a and b. */
function hasKeyBetween(a, b) {
  try {
    const k = keyBetween(a, b)
    return typeof k === 'string' && ALPHABET.test(k) && (a === null || a < k) && (b === null || k < b)
  } catch {
    return false
  }
}

/** '' when `keys` is n ascending keys strictly between a and b; otherwise the first thing wrong. */
function batchProblem(keys, a, b, n) {
  if (!Array.isArray(keys)) return 'not an array'
  if (keys.length !== n) return 'count ' + keys.length + ', want ' + n
  if (countNot(keys, ALPHABET)) return 'a key with characters outside the alphabet'
  const at = firstUnordered(keys)
  if (at !== -1) return 'not ascending at index ' + at + ': ' + keys[at - 1] + ' then ' + keys[at]
  if (n > 0 && a !== null && !(a < keys[0])) return 'first key ' + keys[0] + ' is not above ' + a
  if (n > 0 && b !== null && !(keys[n - 1] < b)) return 'last key ' + keys[n - 1] + ' is not below ' + b
  return ''
}

const pool = new Set() // every key produced anywhere in this file, for the last R5 check
const keep = (keys) => {
  for (const k of keys) pool.add(k)
  return keys
}

// ---------------------------------------------------------------- the documented format

t.eq(keyBetween(null, null), 'a0', 'R5 the first key is a0')
t.eq(keyBetween('a0', null), 'a1', 'R6 an append takes the next integer part: a0 then a1')
t.eq(keyBetween('az', null), 'b00', 'R6 an append past az grows the integer part to b00')
t.eq(keyBetween('bzz', null), 'c000', 'R6 an append past bzz grows the integer part to c000')
t.eq(keyBetween(null, 'a0'), 'Zz', 'R6 a prepend before a0 is Zz')
t.eq(keyBetween(null, 'Z0'), 'Yzz', 'R6 a prepend before Z0 grows the integer part to Yzz')
t.eq(keyBetween(null, 'Y00'), 'Xzzz', 'R6 a prepend before Y00 grows the integer part to Xzzz')
t.eq(keyBetween('Zz', null), 'a0', 'R6 an append after Zz is a0')
t.eq(keyBetween('a0V', null), 'a1', 'R6 an append after a key with a fraction is the next bare integer part')
t.eq(keyBetween(null, 'a0V'), 'a0', 'R6 a prepend before a key with a fraction is its bare integer part')
t.eq(keyBetween('a0', 'a2'), 'a1', 'R5 a free integer part between two keys is used')
t.eq(keyBetween('a0', 'a1V'), 'a1', 'R5 the integer part of the upper key is used when it lies between')
t.eq(keyBetween('a0', 'a1'), 'a0V', 'R5 neighbouring integer parts get a one-digit fraction')
t.eq(keyBetween('a0', 'a01'), 'a00V', 'R5 a fraction below the smallest one-digit fraction gets longer, and does not end in 0')
t.eq(keyBetween('a0z', 'a1'), 'a0zV', 'R5 a fraction above the largest one-digit fraction gets longer')
t.eq(keyBetween(undefined, undefined), 'a0', 'R5 undefined is an open end like null')
t.eq(keyBetween('a0', undefined), 'a1', 'R5 undefined as the upper end is an open end')
t.eq([keyBetween('a0', 'a1'), keyBetween('a0', 'a1')], ['a0V', 'a0V'], 'R5 the same inputs always give the same key')

for (const k of ['a0', 'a3', 'Zz', 'Z0', 'b00', 'c000', 'Y00', 'a0V', 'b00V', 'Z0z', TOP, TOP + 'V', FLOOR + '1', FLOOR + '001', 'A' + '0'.repeat(25) + '1']) {
  const up = outcome(() => keyBetween(k, null))
  const down = outcome(() => keyBetween(null, k))
  const fine = hasKeyBetween(k, null) && hasKeyBetween(null, k)
  t.ok(fine, 'R5 the hand-written key ' + k + ' is accepted at either end', 'after: ' + up + ', before: ' + down)
}

// ---------------------------------------------------------------- R5: random inserts

/** `inserts` keys, each made by keyBetween at a position chosen by `pick`, in a list that grows from empty. */
function fuzz(seed, inserts, pick) {
  const rand = seeded(seed)
  const list = []
  const seen = { thrown: 0, outside: 0, atStart: 0, atEnd: 0, first: '' }
  let last = 0
  for (let i = 0; i < inserts; i++) {
    const at = Math.max(0, Math.min(list.length, pick(rand, list.length, last)))
    const lo = at > 0 ? list[at - 1] : null
    const hi = at < list.length ? list[at] : null
    if (lo === null) seen.atStart++
    if (hi === null) seen.atEnd++
    let k
    try {
      k = keyBetween(lo, hi)
    } catch (err) {
      seen.thrown++
      if (!seen.first) seen.first = 'insert ' + i + ' between ' + lo + ' and ' + hi + ' threw ' + (err.code || err.message)
      continue
    }
    if ((lo !== null && !(lo < k)) || (hi !== null && !(k < hi))) {
      seen.outside++
      if (!seen.first) seen.first = 'insert ' + i + ': ' + k + ' is not between ' + lo + ' and ' + hi
    }
    list.splice(at, 0, k)
    last = at
  }
  return { list, seen }
}

/** Anywhere in the list, both ends included. */
const anywhere = (rand, len) => Math.floor(rand() * (len + 1))

/** Half the time right beside the previous insert (either side), sometimes at an end, otherwise anywhere. */
const clustered = (rand, len, last) => {
  const r = rand()
  if (r < 0.5) return last + (rand() < 0.5 ? 0 : 1)
  if (r < 0.55) return 0
  if (r < 0.6) return len
  return Math.floor(rand() * (len + 1))
}

function proveFuzz(label, seed, pick) {
  const INSERTS = 20000
  const { list, seen } = fuzz(seed, INSERTS, pick)
  keep(list)
  t.eq(seen.thrown, 0, 'R5 fuzz ' + label + ': 20,000 inserts at random positions never throw' + (seen.first ? ' (' + seen.first + ')' : ''))
  t.eq(seen.outside, 0, 'R5 fuzz ' + label + ': every key is strictly between its two neighbours' + (seen.first ? ' (' + seen.first + ')' : ''))
  t.eq(list.length, INSERTS, 'R5 fuzz ' + label + ': the list holds 20,000 keys')
  t.eq(firstUnordered(list), -1, 'R5 fuzz ' + label + ': the finished list is strictly ascending')
  t.eq(new Set(list).size, INSERTS, 'R5 fuzz ' + label + ': no key was produced twice')
  t.ok(seen.atStart > 0 && seen.atEnd > 0, 'R5 fuzz ' + label + ': both open ends were used (' + seen.atStart + ' inserts at the start, ' + seen.atEnd + ' at the end)')
  t.eq(countNot(list, KEY), 0, '7.3 fuzz ' + label + ': every key matches [0-9A-Za-z]{1,64} (longest: ' + longest(list) + ' characters)')

  let stuck = 0
  for (let i = 0; i + 1 < list.length; i++) if (!hasKeyBetween(list[i], list[i + 1])) stuck++
  t.eq(stuck, 0, 'R5 fuzz ' + label + ': a key can be produced between every pair of neighbours in the finished list')
  t.ok(hasKeyBetween(null, list[0]) && hasKeyBetween(list[list.length - 1], null), 'R5 fuzz ' + label + ': a key can be produced before the first and after the last')

  const rand = seeded(seed + 1)
  let apart = 0
  let reversed = 0
  let same = 0
  for (let i = 0; i < 5000; i++) {
    const x = Math.floor(rand() * list.length)
    let y = Math.floor(rand() * list.length)
    if (y === x) y = (x + 1) % list.length
    const lo = list[Math.min(x, y)]
    const hi = list[Math.max(x, y)]
    if (!hasKeyBetween(lo, hi)) apart++
    if (outcome(() => keyBetween(hi, lo)) !== 'E_ORDER') reversed++
    if (outcome(() => keyBetween(lo, lo)) !== 'E_ORDER') same++
  }
  t.eq(apart, 0, 'R5 fuzz ' + label + ': a key can be produced between 5,000 random pairs of different produced keys')
  t.eq(reversed, 0, 'E_ORDER fuzz ' + label + ': the same 5,000 pairs given the wrong way round all throw E_ORDER')
  t.eq(same, 0, 'E_ORDER fuzz ' + label + ': a produced key paired with itself throws E_ORDER')
  return list
}

const uniformList = proveFuzz('uniform', 20260101, anywhere)
proveFuzz('clustered', 77, clustered)

// ---------------------------------------------------------------- R6: runs of appends and prepends

{
  const appended = []
  let k = null
  for (let i = 0; i < 10000; i++) appended.push((k = keyBetween(k, null)))
  keep(appended)
  t.eq(firstUnordered(appended), -1, 'R6 10,000 appends in a row are strictly ascending')
  t.ok(longest(appended) <= 8, 'R6 10,000 appends in a row stay within 8 characters (longest: ' + longest(appended) + ', last key ' + k + ')')
  t.eq(countNot(appended, KEY), 0, '7.3 every appended key matches [0-9A-Za-z]{1,64}')

  const prepended = []
  k = null
  for (let i = 0; i < 10000; i++) prepended.push((k = keyBetween(null, k)))
  keep(prepended)
  t.eq(firstUnordered(prepended.slice().reverse()), -1, 'R6 10,000 prepends in a row are strictly descending')
  t.ok(longest(prepended) <= 8, 'R6 10,000 prepends in a row stay within 8 characters (longest: ' + longest(prepended) + ', last key ' + k + ')')
  t.eq(countNot(prepended, KEY), 0, '7.3 every prepended key matches [0-9A-Za-z]{1,64}')

  // both at once, around a list that already has fuzzed keys in it
  const list = uniformList.slice(0, 50)
  const both = []
  for (let i = 0; i < 10000; i++) {
    list.push(keyBetween(list[list.length - 1], null))
    list.unshift(keyBetween(null, list[0]))
    both.push(list[0], list[list.length - 1])
  }
  keep(both)
  t.eq(firstUnordered(list), -1, 'R6 10,000 appends and 10,000 prepends around existing keys keep the list strictly ascending')
  t.ok(longest(both) <= 8, 'R6 10,000 appends and 10,000 prepends around existing keys stay within 8 characters (longest: ' + longest(both) + ')')
}

// ---------------------------------------------------------------- worst case: 1,000 inserts into one gap

// The gap between a0 and a1 is halved 1,000 times. No scheme can keep such keys short: every insert
// costs one bit, so 1,000 of them need about 1,000 / log2(62) = 168 characters. The 64-character
// limit of 7.3 is therefore kept by the store's rebalance (R7), not by keyBetween; see the last
// block of this section. Here: it never throws, order is strict, and growth is one character per
// 5 or 6 inserts.
function sameGap(mode, inserts) {
  let lo = 'a0'
  let hi = 'a1'
  const keys = []
  const seen = { thrown: 0, outside: 0, past32: 0, past64: 0 }
  for (let i = 1; i <= inserts; i++) {
    let k
    try {
      k = keyBetween(lo, hi)
    } catch {
      seen.thrown++
      break
    }
    if (!(lo < k && k < hi)) seen.outside++
    if (!seen.past32 && k.length > 32) seen.past32 = i
    if (!seen.past64 && k.length > 64) seen.past64 = i
    keys.push(k)
    const down = mode === 'down' || (mode === 'zigzag' && i % 2 === 1)
    if (down) hi = k
    else lo = k
  }
  return { keys, seen }
}

for (const [mode, what] of [
  ['down', 'each new key directly above the lower neighbour'],
  ['up', 'each new key directly below the upper neighbour'],
  ['zigzag', 'each new key between the previous two'],
]) {
  const { keys, seen } = sameGap(mode, 1000)
  keep(keys)
  const name = 'worst case (' + what + ')'
  t.eq(seen.thrown, 0, 'R5 ' + name + ': 1,000 inserts into the same gap never throw')
  t.eq(keys.length, 1000, 'R5 ' + name + ': 1,000 keys were produced')
  t.eq(seen.outside, 0, 'R5 ' + name + ': every key is strictly inside the gap that was left')
  const sorted = keys.slice().sort()
  t.ok(firstUnordered(sorted) === -1 && 'a0' < sorted[0] && sorted[999] < 'a1', 'R5 ' + name + ': the 1,000 keys are all different and all between a0 and a1')
  t.eq(countNot(keys, ALPHABET), 0, '7.3 ' + name + ': every key uses only 0-9A-Za-z')
  t.ok(longest(keys) <= 3 + 1000 / 5, 'R5 ' + name + ': keys grow by at most one character per 5 inserts (longest after 1,000: ' + longest(keys) + ' characters)')
  t.ok(seen.past32 > 150, 'R7 ' + name + ': at least 150 inserts fit before a key passes 32 characters (first longer key: insert ' + seen.past32 + ')')
  t.ok(seen.past64 > 310, '7.3 ' + name + ': at least 310 inserts fit before a key passes 64 characters (first longer key: insert ' + seen.past64 + ')')
  t.eq(countNot(keys.slice(0, 310), KEY), 0, '7.3 ' + name + ': the first 310 keys match [0-9A-Za-z]{1,64}')
  let stuck = 0
  for (let i = 0; i + 1 < sorted.length; i++) if (!hasKeyBetween(sorted[i], sorted[i + 1])) stuck++
  t.eq(stuck, 0, 'R5 ' + name + ': a key can still be produced between every pair of neighbours, however long the keys')
}

{
  // What the store does with such a gap (R7): when a key would pass 32 characters, give every sibling a
  // fresh key from keysBetween(null, null, n) and try again. Then 7.3 holds for all 1,000 inserts.
  for (const [mode, what] of [
    ['down', 'directly above the lower neighbour'],
    ['up', 'directly below the upper neighbour'],
  ]) {
    let list = ['a0', 'a1']
    let anchor = 0 // index of the lower neighbour of the gap
    let rebalances = 0
    let worst = 0
    let broken = 0
    for (let i = 0; i < 1000; i++) {
      let k = keyBetween(list[anchor], list[anchor + 1])
      if (k.length > 32) {
        list = keysBetween(null, null, list.length)
        rebalances++
        k = keyBetween(list[anchor], list[anchor + 1])
      }
      if (!(list[anchor] < k && k < list[anchor + 1])) broken++
      list.splice(anchor + 1, 0, k)
      if (mode === 'up') anchor++
      if (k.length > worst) worst = k.length
    }
    keep(list)
    t.eq(broken, 0, 'R7 1,000 inserts ' + what + ', rebalancing past 32 characters: every key is strictly between its neighbours')
    t.eq(firstUnordered(list), -1, 'R7 1,000 inserts ' + what + ', rebalancing past 32 characters: the list of 1,002 stays strictly ascending')
    t.ok(worst <= 32 && countNot(list, KEY) === 0, 'R7 1,000 inserts ' + what + ', rebalancing past 32 characters: every key matches [0-9A-Za-z]{1,64} (longest: ' + worst + ', rebalances: ' + rebalances + ')')
  }
  const fresh = keysBetween(null, null, 1002)
  t.ok(longest(fresh) <= 3, 'R7 a rebalance of 1,002 siblings gives keys of at most 3 characters (longest: ' + longest(fresh) + ')')
}

// ---------------------------------------------------------------- keysBetween

t.eq(keysBetween(null, null, 0), [], 'keysBetween: n = 0 gives an empty list')
t.eq(keysBetween('a0', 'a1', 0), [], 'keysBetween: n = 0 between two keys gives an empty list')
t.eq(keysBetween(null, null, 1), ['a0'], 'keysBetween: one key with both ends open is a0')
t.eq(keysBetween(null, null, 3), ['a0', 'a1', 'a2'], 'R7 keysBetween(null, null, 3) is a0, a1, a2')
t.eq(keysBetween('a0', 'a2', 1), ['a1'], 'keysBetween: the one integer part between a0 and a2 is used')
t.eq(keysBetween('Zz', 'a1', 1), ['a0'], 'keysBetween: the one integer part between Zz and a1 is used')
t.eq(keysBetween('a0', 'a1', 1), ['a0V'], 'keysBetween: one key between neighbours is the middle of the gap')
t.eq(keysBetween(undefined, undefined, 2), ['a0', 'a1'], 'keysBetween: undefined is an open end like null')

for (const n of [2, 61, 62, 63, 3906, 3907, 10000]) {
  const keys = keep(keysBetween(null, null, n))
  t.eq(batchProblem(keys, null, null, n), '', 'R7 keysBetween(null, null, ' + n + ') gives ' + n + ' strictly ascending keys')
  t.ok(countNot(keys, KEY) === 0 && longest(keys) <= 4, 'R7 keysBetween(null, null, ' + n + ') gives short keys (longest: ' + longest(keys) + ' characters)')
}

{
  // with an open end, the batch is exactly what a run of appends or prepends gives
  const run = (start, n, up) => {
    const out = []
    let k = start
    for (let i = 0; i < n; i++) out.push((k = up ? keyBetween(k, null) : keyBetween(null, k)))
    return up ? out : out.reverse()
  }
  t.eq(keysBetween(null, null, 500), run(null, 500, true), 'R6 keysBetween(null, null, 500) equals 500 appends in a row')
  for (const from of ['a5', 'a0V', 'Zz', 'Y00', 'bzy']) {
    t.eq(keysBetween(from, null, 500), run(from, 500, true), 'R6 keysBetween(' + from + ', null, 500) equals 500 appends after ' + from)
    t.eq(keysBetween(null, from, 500), run(from, 500, false), 'R6 keysBetween(null, ' + from + ', 500) equals 500 prepends before ' + from)
  }
  for (const [a, b] of [['a5', null], [null, 'a5'], ['a0V', null], [null, 'a0V']]) {
    const keys = keep(keysBetween(a, b, 10000))
    t.eq(batchProblem(keys, a, b, 10000), '', 'keysBetween(' + a + ', ' + b + ', 10000): 10,000 ascending keys strictly inside the bounds')
    t.ok(countNot(keys, KEY) === 0 && longest(keys) <= 4, 'keysBetween(' + a + ', ' + b + ', 10000): short keys (longest: ' + longest(keys) + ' characters)')
  }
}

{
  // the hard case: 10,000 keys between two neighbouring integer parts
  const N = 10000
  const keys = keep(keysBetween('a0', 'a1', N))
  t.eq(batchProblem(keys, 'a0', 'a1', N), '', 'keysBetween(a0, a1, 10000): 10,000 ascending keys strictly inside the bounds')
  t.ok(countNot(keys, KEY) === 0 && longest(keys) <= 5, 'keysBetween(a0, a1, 10000): short keys (longest: ' + longest(keys) + ' characters)')

  // where each key lies in the gap, as a number between 0 and 1
  const place = (k) => {
    let v = 0
    for (let i = k.length - 1; i >= 2; i--) v = (v + DIGITS.indexOf(k[i])) / 62
    return v
  }
  const even = 1 / (N + 1)
  const at = [0, ...keys.map(place), 1]
  let widest = 0
  let narrowest = 1
  for (let i = 1; i < at.length; i++) {
    const step = at[i] - at[i - 1]
    if (step > widest) widest = step
    if (i > 1 && i < at.length - 1 && step < narrowest) narrowest = step
  }
  t.ok(widest <= 1.5 * even, 'keysBetween(a0, a1, 10000) is spread out: no step is wider than 1.5 even steps (widest: ' + (widest / even).toFixed(2) + ')')
  t.ok(narrowest >= 0.5 * even, 'keysBetween(a0, a1, 10000) is spread out: no step between keys is narrower than half an even step (narrowest: ' + (narrowest / even).toFixed(2) + ')')
  const quarters = [0, 0, 0, 0]
  for (const k of keys) quarters[Math.min(3, Math.floor(place(k) * 4))]++
  t.ok(quarters.every((q) => q >= 2400 && q <= 2600), 'keysBetween(a0, a1, 10000) is not crowded at one end: each quarter of the gap holds about a quarter of the keys (' + quarters.join(', ') + ')')
}

{
  // a wide gap: whole integer parts, evenly spaced over all of it
  const keys = keep(keysBetween('a0', 'az', 10))
  t.eq(batchProblem(keys, 'a0', 'az', 10), '', 'keysBetween(a0, az, 10): 10 ascending keys strictly inside the bounds')
  t.eq(longest(keys), 2, 'keysBetween(a0, az, 10): bare integer parts are enough, so every key has 2 characters')
  const steps = new Set()
  for (let i = 1; i < keys.length; i++) steps.add(DIGITS.indexOf(keys[i][1]) - DIGITS.indexOf(keys[i - 1][1]))
  t.eq([...steps], [6], 'keysBetween(a0, az, 10) is evenly spread: every step is 6 integer parts (' + keys.join(' ') + ')')
  t.ok(keys[0] < 'a8' && keys[9] > 'as', 'keysBetween(a0, az, 10) is not crowded at one end: it reaches from ' + keys[0] + ' to ' + keys[9])

  // short: when enough bare integer parts lie strictly inside the bounds, nothing longer is used
  t.eq(keysBetween('Zz5', 'a5', 3), ['a0', 'a2', 'a4'], 'keysBetween(Zz5, a5, 3) uses the bare integer parts a0 to a4, evenly')
  t.eq(keysBetween('Zz', 'a0V', 1), ['a0'], 'keysBetween(Zz, a0V, 1) uses the bare integer part of the upper bound')
  const allZ = []
  for (const d of DIGITS) allZ.push('Z' + d)
  t.eq(keysBetween('Yzz5', 'Zz5', 62), allZ, 'keysBetween(Yzz5, Zz5, 62) is exactly the 62 bare integer parts Z0 to Zz')

  for (const [a, b, n, max] of [
    ['Zz', 'b00', 3, 2],
    ['Z0', 'az', 100, 2],
    ['Y00', 'c000', 5000, 4],
    ['a0', 'a0V', 20, 4],
    ['a0V', 'a0W', 61, 4],
    ['a0V', 'a0W', 62, 5],
    ['a0zz', 'a1', 300, 6],
    ['Zz', 'a0001', 7, 6],
  ]) {
    const got = keep(keysBetween(a, b, n))
    t.eq(batchProblem(got, a, b, n), '', 'keysBetween(' + a + ', ' + b + ', ' + n + '): ' + n + ' ascending keys strictly inside the bounds')
    t.ok(countNot(got, KEY) === 0 && longest(got) <= max, 'keysBetween(' + a + ', ' + b + ', ' + n + '): keys of at most ' + max + ' characters (longest: ' + longest(got) + ')')
  }
}

{
  // between keys the fuzz produced
  const rand = seeded(4242)
  let wrong = ''
  let worst = 0
  let made = 0
  for (let i = 0; i < 2000 && !wrong; i++) {
    const x = Math.floor(rand() * (uniformList.length - 1))
    const far = rand() < 0.5
    const y = far ? Math.floor(rand() * uniformList.length) : x + 1
    if (x === y) continue
    const a = uniformList[Math.min(x, y)]
    const b = uniformList[Math.max(x, y)]
    const n = Math.floor(rand() * 41)
    let keys
    try {
      keys = keysBetween(a, b, n)
    } catch (err) {
      wrong = 'keysBetween(' + a + ', ' + b + ', ' + n + ') threw ' + (err.code || err.message)
      break
    }
    wrong = batchProblem(keys, a, b, n)
    if (wrong) wrong = 'keysBetween(' + a + ', ' + b + ', ' + n + '): ' + wrong
    if (!wrong && countNot(keys, KEY)) wrong = 'keysBetween(' + a + ', ' + b + ', ' + n + '): a key does not match [0-9A-Za-z]{1,64}'
    if (!wrong && longest(keys) > Math.max(a.length, b.length) + 1) wrong = 'keysBetween(' + a + ', ' + b + ', ' + n + '): a key is more than one character longer than the bounds'
    worst = Math.max(worst, longest(keys))
    made += keys.length
    keep(keys)
  }
  t.eq(wrong, '', 'keysBetween fuzz: up to 40 keys between 2,000 pairs of fuzz keys (near and far) are ascending, strictly inside, match [0-9A-Za-z]{1,64} and are at most one character longer than their bounds (' + made + ' keys, longest: ' + worst + ')')
}

{
  // the edges of the scheme: no whole integer parts are left, so the keys carry fractions
  const nearFloor = 'A' + '0'.repeat(25) + '2'
  for (const [a, b, n] of [
    [TOP, null, 5],
    [TOP + 'zz', null, 100],
    ['z'.repeat(26) + 'x', null, 5],
    [null, nearFloor, 5],
    [null, FLOOR + '1', 100],
    [null, FLOOR + '001', 3],
    [FLOOR + '1', nearFloor, 500],
  ]) {
    const got = keep(keysBetween(a, b, n))
    const call = 'keysBetween at the edge of the scheme (' + (a === null ? 'null' : a.slice(0, 2) + '…' + a.slice(25)) + ', ' + (b === null ? 'null' : b.slice(0, 2) + '…' + b.slice(25)) + ', ' + n + ')'
    t.eq(batchProblem(got, a, b, n), '', 'R5 ' + call + ': ascending keys strictly inside the bounds')
    t.ok(countNot(got, KEY) === 0 && !got.includes(FLOOR), '7.3 ' + call + ': every key matches [0-9A-Za-z]{1,64} and none is the bare lowest integer part (longest: ' + longest(got) + ')')
  }

  // 100 appends after the highest integer part, 100 prepends below the lowest usable one
  const ups = [TOP]
  for (let i = 0; i < 100; i++) ups.push(keyBetween(ups[ups.length - 1], null))
  keep(ups.slice(1))
  t.eq(firstUnordered(ups), -1, 'R5 100 appends after the highest integer part are strictly ascending')
  t.eq(countNot(ups, KEY), 0, '7.3 100 appends after the highest integer part match [0-9A-Za-z]{1,64} (longest: ' + longest(ups) + ')')
  const downs = [nearFloor]
  for (let i = 0; i < 100; i++) downs.push(keyBetween(null, downs[downs.length - 1]))
  keep(downs.slice(1))
  t.eq(firstUnordered(downs.slice().reverse()), -1, 'R5 100 prepends below the lowest integer parts are strictly descending')
  t.ok(countNot(downs, KEY) === 0 && !downs.includes(FLOOR), '7.3 100 prepends below the lowest integer parts match [0-9A-Za-z]{1,64} and never give the bare lowest integer part (longest: ' + longest(downs) + ')')
  t.eq(downs.slice(1, 3), ['A' + '0'.repeat(25) + '1', FLOOR + 'V'], 'R5 a prepend that would land on the bare lowest integer part gets a fraction instead, so it can be prepended again')
}

// ---------------------------------------------------------------- R5: every key produced above can be extended

{
  const all = [...pool].sort()
  let stuck = 0
  let first = ''
  for (let i = 0; i + 1 < all.length; i++) {
    if (!hasKeyBetween(all[i], all[i + 1])) {
      stuck++
      if (!first) first = all[i] + ' and ' + all[i + 1]
    }
  }
  t.eq(stuck, 0, 'R5 between every two neighbouring keys of the ' + all.length + ' different keys produced in this file another key can be produced' + (first ? ' (not between ' + first + ')' : ''))
  t.ok(hasKeyBetween(null, all[0]) && hasKeyBetween(all[all.length - 1], null), 'R5 a key can be produced below the lowest and above the highest of them')
  t.eq(countNot(all, ALPHABET), 0, '7.3 all of them use only 0-9A-Za-z')
}

// ---------------------------------------------------------------- E_ORDER: a >= b

for (const [a, b] of [
  ['a0', 'a0'],
  ['a1', 'a0'],
  ['a0V', 'a0V'],
  ['a0V', 'a0'],
  ['a0V', 'a0G'],
  ['a1', 'a0V'],
  ['a0', 'Zz'],
  ['b00', 'az'],
  ['Zz', 'Yzz'],
  ['c000', 'bzz'],
  [TOP, TOP],
  [TOP + 'V', TOP],
  [FLOOR + '1', FLOOR + '01'],
]) {
  t.throws(() => keyBetween(a, b), 'E_ORDER', 'E_ORDER keyBetween(' + a + ', ' + b + '): the first key is not below the second')
  t.throws(() => keysBetween(a, b, 3), 'E_ORDER', 'E_ORDER keysBetween(' + a + ', ' + b + ', 3): the first key is not below the second')
}
t.throws(() => keysBetween('a1', 'a0', 0), 'E_ORDER', 'E_ORDER keysBetween(a1, a0, 0): bounds in the wrong order throw even when no key is asked for')

// ---------------------------------------------------------------- E_ORDER: not a key of this scheme

const INVALID = [
  ['', 'empty text'],
  ['a', 'head a without its digit'],
  ['Z', 'head Z without its digit'],
  ['z', 'head z without its 26 digits'],
  ['A0', 'head A needs 26 digits, has 1'],
  ['A00', 'head A needs 26 digits, has 2'],
  ['A' + '0'.repeat(25), 'head A needs 26 digits, has 25'],
  ['A' + 'z'.repeat(25), 'head A needs 26 digits, has 25'],
  [FLOOR, 'the lowest integer part with no fraction: nothing fits below it'],
  ['B0', 'head B needs 25 digits'],
  ['Y0', 'head Y needs 2 digits, has 1'],
  ['X00', 'head X needs 3 digits, has 2'],
  ['b0', 'head b needs 2 digits, has 1'],
  ['c00', 'head c needs 3 digits, has 2'],
  ['z'.repeat(26), 'head z needs 26 digits, has 25'],
  ['0', 'a digit cannot be the head'],
  ['0a', 'a digit cannot be the head'],
  ['5V', 'a digit cannot be the head'],
  ['9zz', 'a digit cannot be the head'],
  ['a00', 'fraction ending in 0'],
  ['a0V0', 'fraction ending in 0'],
  ['a0V00', 'fraction ending in 0'],
  ['b000', 'fraction ending in 0'],
  ['Zz0', 'fraction ending in 0'],
  [FLOOR + '0', 'fraction ending in 0'],
  [TOP + '0', 'fraction ending in 0'],
  ['a0-', 'character outside the alphabet'],
  ['a0_', 'character outside the alphabet'],
  ['a0!', 'character outside the alphabet'],
  ['a0.5', 'character outside the alphabet'],
  ['a 0', 'character outside the alphabet'],
  ['a0 ', 'character outside the alphabet'],
  [' a0', 'character outside the alphabet'],
  ['a0\n', 'character outside the alphabet'],
  ['-a0', 'character outside the alphabet'],
  ['a/', 'character just below 0'],
  ['a:', 'character just above 9'],
  ['a@', 'character just below A'],
  ['a[', 'character just above Z'],
  ['a`', 'character just below a'],
  ['a{', 'character just above z'],
  ['@0', 'head just below A'],
  ['[0', 'head just above Z'],
  ['{0', 'head just above z'],
  ['a0é', 'character outside the alphabet'],
  ['a\uff10', 'a full-width digit'],
  ['a0\u0000', 'a NUL character'],
  [0, 'a number'],
  [10, 'a number'],
  [true, 'a boolean'],
  [false, 'a boolean'],
  [{}, 'an object'],
  [['a0'], 'an array'],
  [Symbol('a0'), 'a symbol'],
]

for (const [key, why] of INVALID) {
  const shown = typeof key === 'string' ? JSON.stringify(key.length > 12 ? key.slice(0, 3) + '…(' + key.length + ' characters)' : key) : typeof key === 'symbol' ? 'Symbol' : JSON.stringify(key)
  const got = [
    outcome(() => keyBetween(key, null)),
    outcome(() => keyBetween(null, key)),
    outcome(() => keyBetween(key, 'a5')),
    outcome(() => keyBetween('Z5', key)),
    outcome(() => keyBetween(key, key)),
    outcome(() => keysBetween(key, null, 2)),
    outcome(() => keysBetween(null, key, 2)),
    outcome(() => keysBetween(key, TOP, 0)),
  ]
  t.eq(got, new Array(8).fill('E_ORDER'), 'E_ORDER invalid key ' + shown + ' (' + why + ') is refused at either end by keyBetween and keysBetween')
}

for (const n of [-1, 1.5, NaN, Infinity, '3', null, undefined]) {
  t.throws(() => keysBetween(null, null, n), 'E_ORDER', 'E_ORDER keysBetween(null, null, ' + String(n) + (typeof n === 'string' ? ' as text' : '') + '): the count must be a whole number of 0 or more')
}

{
  let message = ''
  try {
    keyBetween('a1', 'a0')
  } catch (err) {
    message = err instanceof PlanfileError && err.name === 'PlanfileError' ? err.message : ''
  }
  t.ok(message.length > 0, 'E_ORDER is a PlanfileError with a message', message)
}

// ---------------------------------------------------------------- module rules (spec 5.1)

{
  const src = readFileSync(new URL('../../src/core/order.js', import.meta.url), 'utf8')
  const imports = src.split('\n').filter((line) => /^\s*import\b/.test(line))
  t.eq(imports, ["import { PlanfileError } from './errors.js'"], '5.1 order.js has one single-line named relative import')
  const exported = [...src.matchAll(/^\s*export\s+(\w+)\s+(\w+)/gm)].map((m) => m[1] + ' ' + m[2])
  t.eq(exported, ['function keyBetween', 'function keysBetween'], '5.1 order.js exports exactly keyBetween and keysBetween, as function declarations')
  const banned = ['Math.random', 'Date', 'window', 'document', 'navigator', 'localStorage', 'indexedDB', '</scr' + 'ipt', '<!' + '--', 'await', 'require(']
  t.eq(banned.filter((word) => src.includes(word)), [], '5.1 order.js uses no clock, no randomness, no browser object and no forbidden text')
}

t.done()
