// M20, the colours of both looks in both themes: every pair that carries text reaches 4.5 to 1, every edge, bar and
// focus ring 3 to 1 (docs/BOARD.md, "Look and feel"). Worked out from the style sheets, so that a new shade is measured
// before anybody looks at it; what is rendered is measured by tests/browser/m8-a11y.test.mjs.
import { readFileSync } from 'node:fs'
import { suite } from '../lib/assert.mjs'

const t = suite('m20-colours')
const css = (f) => readFileSync(new URL('../../src/css/' + f, import.meta.url), 'utf8')
/** The custom properties that the rules of exactly this selector set. */
const vars = (text, sel) => {
  const out = {}
  let i = -1
  while ((i = text.indexOf(sel + ' {', i + 1)) >= 0) {
    const body = text.slice(text.indexOf('{', i) + 1, text.indexOf('}', i))
    for (const m of body.matchAll(/(--pf-[a-z-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  }
  return out
}
const rgb = (c) => { let m = /^#(..)(..)(..)$/.exec(c); if (m) return [1,2,3].map((k) => parseInt(m[k], 16)).concat(1); m = /^rgba\(([^)]+)\)$/.exec(c); return m ? m[1].split(',').map(Number) : null }
const over = (a, b) => [0,1,2].map((k) => a[k] * a[3] + b[k] * (1 - a[3])).concat(1)
const lum = (c) => { const [r,g,b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126*r + .7152*g + .0722*b }
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
const files = ['tokens.css','boards.css','keys.css','timeline.css','panels.css'].map(css)
for (const look of ['classic','panels']) for (const dark of [false, true]) {
  const v = {}; for (const f of files) Object.assign(v, vars(f, '.pf-app')); if (dark) for (const f of files) Object.assign(v, vars(f, '.pf-app[data-theme="dark"]'))
  if (look === 'panels') { Object.assign(v, vars(files[4], '.pf-app[data-look="panels"]')); if (dark) Object.assign(v, vars(files[4], '.pf-app[data-look="panels"][data-theme="dark"]')) }
  const c = (n) => rgb(v['--pf-' + n]); const bad = []
  const check = (fg, bg, need, layer) => { let b = c(bg); if (!b || !c(fg)) return bad.push('?' + fg + '/' + bg); if (layer) b = over(c(layer), b); const r = ratio(over(c(fg), b), b); if (r < need) bad.push(fg + ' on ' + bg + (layer ? '+' + layer : '') + ' ' + r.toFixed(2)) }
  for (const bg of ['surface','card','list']) { for (const fg of ['text','muted']) { check(fg, bg, 4.5); check(fg, bg, 4.5, 'hover') } for (const fg of ['accent','warn','danger','ok','go-ink']) check(fg, bg, 4.5) }
  check('on-accent','accent',4.5); check('on-accent','accent-hover',4.5); check('accent','accent-soft',4.5); check('muted','card-focus',4.5); check('go-ink','surface',4.5,'hover')
  for (const fg of ['go','todo','line-strong','focus','tick']) check(fg, 'surface', 3); check('line-strong','field',3)
  if (look === 'panels') { for (const fg of ['text','muted']) { check(fg,'side',4.5); check(fg,'side',4.5,'hover') } for (const bg of ['board-solid','top']) { for (const g of [null,'glass','glass-hover']) { check('on-board',bg,4.5,g); check('quiet-board',bg,4.5,g) } check('focus-board',bg,3) } check('on-mark','mark',4.5); check('go','side',3) }
  t.eq(bad, [], look + ', ' + (dark ? 'dark' : 'light') + ': every pair of colours reaches its contrast')
}
t.done()
