// M21, colour themes (docs/BOARD.md, "Colours"; DECISIONS 67): whatever two colours a person picks, every pair of the
// interface reaches its contrast, in both looks and themes. The browser side is tests/browser/m21-palette.test.mjs.
import { suite } from '../lib/assert.mjs'
import { misses, valuesOf } from '../lib/colours.mjs'
import { NAMES, PALETTES, PALETTE_IDS, isPair, pairOf, recolour } from '../../src/app/board/palette.js'
import { createState } from '../../src/app/board/state.js'

const t = suite('m21-palette')
const grounds = ['classic', 'panels'].flatMap((look) => [false, true].map((dark) => ({ look, dark, base: valuesOf(look, dark) })))
const name = ({ look, dark }) => look + ', ' + (dark ? 'dark' : 'light')

for (const ground of grounds) {
  t.eq(NAMES.filter((n) => ground.base[n] === undefined && !(ground.look === 'classic' && n === '--pf-side')), [], name(ground) + ': the style sheets have every name a colour theme changes')
  const bad = []
  for (const p of PALETTES) if (p.board) for (const miss of misses({ ...ground.base, ...recolour(ground.base, p, ground) }, ground.look)) bad.push(p.id + ': ' + miss)
  t.eq(bad, [], name(ground) + ': every ready theme reaches its contrast')
}

// any two colours: all hues, from black to white, from grey to glaring
const levels = ['00', '40', '80', 'bf', 'ff']
const cube = levels.flatMap((r) => levels.flatMap((g) => levels.map((b) => '#' + r + g + b)))
for (const ground of grounds) {
  const bad = []
  const measure = (board, accent) => {
    for (const miss of misses({ ...ground.base, ...recolour(ground.base, { board, accent }, ground) }, ground.look)) bad.push(board + ' and ' + accent + ': ' + miss)
  }
  cube.forEach((one, i) => {
    measure(one, cube[(i * 37 + 11) % cube.length])
    measure(one, one)
  })
  t.eq([bad.length, bad.slice(0, 8)], [0, []], name(ground) + ': ' + cube.length * 2 + ' pairs from the whole range of colours reach their contrast')
}

const light = grounds[0]
const plain = recolour(light.base, { board: '#808080', accent: '#808080' }, light)
t.eq(Object.keys(plain).filter((n) => !/^(#[0-9a-f]{6}|rgba\([\d., ]+\))$/.test(plain[n]) && !/shadow|--pf-board$/.test(n)), [], 'every value is a colour as the style sheets write it')
t.ok(!Object.values(plain).some((v) => /NaN|undefined/.test(v)), 'and none is broken')
t.ok(/^#(..)\1\1$/.test(plain['--pf-list']), 'a grey background leaves the surfaces without a hue')
const dim = recolour(light.base, PALETTES.find((p) => p.id === 'sand'), light)
t.ok(dim['--pf-on-board'] !== '#ffffff', 'a pale background carries dark text')
t.eq(recolour(light.base, PALETTES.find((p) => p.id === 'forest'), light)['--pf-on-board'], '#ffffff', 'a deep one white text')
t.eq(['--pf-red', '--pf-danger', '--pf-ok', '--pf-warn', '--pf-tick'].filter((n) => NAMES.includes(n)), [], 'labels, warnings and errors keep their colours')

// contrast says nothing about the hue: what speaks by its colour has to keep it
const hueOf = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)]
  if (hi - lo < 40) return 'grey'
  return hi === g ? 'green' : hi === r && g > b ? 'amber' : 'other'
}
for (const ground of grounds) {
  const got = new Set(PALETTES.filter((p) => p.board).map((p) => recolour(ground.base, p, ground)).map((v) => [hueOf(v['--pf-dirty'])].concat(ground.look === 'classic' ? [v['--pf-go'], v['--pf-go-ink']] : []).join(' ')))
  const want = ['amber'].concat(ground.look === 'classic' ? [ground.base['--pf-go'], ground.base['--pf-go-ink']] : []).join(' ')
  t.eq([...got], [want], name(ground) + ': under every theme the dot of unsaved work is amber' + (ground.look === 'classic' ? ', and the green of work in progress stays' : ''))
}

t.eq([isPair(null), isPair({ board: '#12345', accent: '#123456' }), isPair({ board: 'red', accent: 'url(x)' }), isPair({ board: '#123456', accent: '#ABCDEF' })], [false, false, false, true], 'only two whole colours are a pair')
t.eq([pairOf('standard', null), pairOf('nothing', null), pairOf('own', null)], [null, null, null], 'the standard colours are nobody\u2019s pair')
t.eq(new Set(PALETTE_IDS).size, PALETTE_IDS.length, 'no id twice')

const kept = new Map([['planfile:ui:w1', JSON.stringify({ palette: 'neon', own: { board: 'javascript:1', accent: 5 } })], ['planfile:ui:w2', JSON.stringify({ palette: 'own', own: { board: '#102030', accent: '#a0b0c0' } })], ['planfile:ui:w3', JSON.stringify({ palette: 'own' })]])
const storage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, v) }
const read = (id) => {
  const state = createState(storage)
  state.use(id)
  return [state.get('palette'), state.get('own')]
}
t.eq(read('w1'), ['standard', null], 'a theme this version does not know, and colours that are none, fall back')
t.eq(read('w2'), ['own', { board: '#102030', accent: '#a0b0c0' }], 'a person\u2019s own colours are remembered')
t.eq(read('w3'), ['standard', null], 'own colours without the colours are the standard ones')
t.done()
