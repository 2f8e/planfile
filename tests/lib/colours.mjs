// The colours of the interface, measured without a browser: the values the style sheets give in a look and a theme, and
// the pairs that have to reach their contrast (docs/BOARD.md, "Look and feel"): 4.5 to 1 for text, 3 to 1 for edges,
// bars and focus rings. Used by the tests of the looks (m20-colours) and of the colour themes (m21-palette).
import { readFileSync } from 'node:fs'

const files = ['tokens.css', 'boards.css', 'keys.css', 'timeline.css', 'panels.css'].map((f) => readFileSync(new URL('../../src/css/' + f, import.meta.url), 'utf8'))

/** The custom properties that the rules of exactly this selector set. */
function vars(text, sel) {
  const out = {}
  let i = -1
  while ((i = text.indexOf(sel + ' {', i + 1)) >= 0) {
    const body = text.slice(text.indexOf('{', i) + 1, text.indexOf('}', i))
    for (const m of body.matchAll(/(--pf-[a-z-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  }
  return out
}

/** Every value in force in this look and theme, by its name. */
export function valuesOf(look, dark) {
  const v = {}
  const take = (sel) => files.forEach((f) => Object.assign(v, vars(f, sel)))
  take('.pf-app')
  if (dark) take('.pf-app[data-theme="dark"]')
  if (look === 'panels') take('.pf-app[data-look="panels"]')
  if (look === 'panels' && dark) take('.pf-app[data-look="panels"][data-theme="dark"]')
  return v
}

export function rgb(c) {
  let m = /^#(..)(..)(..)$/.exec(c)
  if (m) return [1, 2, 3].map((k) => parseInt(m[k], 16)).concat(1)
  m = /^rgba\(([^)]+)\)$/.exec(c)
  return m ? m[1].split(',').map(Number) : null
}
const over = (a, b) => [0, 1, 2].map((k) => a[k] * a[3] + b[k] * (1 - a[3])).concat(1)
const lum = (c) => {
  const [r, g, b] = c.map((v) => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** The pairs that miss their contrast, in words. [] when all is well. */
export function misses(v, look) {
  const c = (n) => rgb(v['--pf-' + n] || '')
  const bad = []
  const measure = (words, fg, floor, need) => {
    const r = ratio(over(fg, floor), floor)
    if (!(r >= need)) bad.push(words + ' ' + r.toFixed(2))
  }
  const check = (fg, bg, need, layer) => {
    let b = c(bg)
    if (!b || !c(fg)) return bad.push('?' + fg + '/' + bg)
    if (layer) b = over(c(layer), b)
    measure(fg + ' on ' + bg + (layer ? '+' + layer : ''), c(fg), b, need)
  }
  for (const bg of ['surface', 'card', 'list']) {
    for (const fg of ['text', 'muted']) {
      check(fg, bg, 4.5)
      check(fg, bg, 4.5, 'hover')
    }
    for (const fg of ['accent', 'warn', 'danger', 'ok', 'go-ink']) check(fg, bg, 4.5)
  }
  check('text', 'field', 4.5)
  check('muted', 'field', 4.5)
  check('on-accent', 'accent', 4.5)
  check('on-accent', 'accent-hover', 4.5)
  check('accent', 'accent-soft', 4.5)
  check('text', 'accent-soft', 4.5)
  check('muted', 'card-focus', 4.5)
  check('go-ink', 'surface', 4.5, 'hover')
  check('on-toast', 'toast', 4.5)
  check('on-mark', 'mark', 4.5)
  for (const fg of ['go', 'todo', 'line-strong', 'focus', 'tick']) check(fg, 'surface', 3)
  check('line-strong', 'field', 3)
  if (look === 'panels') {
    for (const fg of ['text', 'muted']) {
      check(fg, 'side', 4.5)
      check(fg, 'side', 4.5, 'hover')
    }
    for (const bg of ['board-solid', 'top']) {
      for (const g of [undefined, 'glass', 'glass-hover']) {
        check('on-board', bg, 4.5, g)
        check('quiet-board', bg, 4.5, g)
      }
      check('focus-board', bg, 3)
    }
    check('dirty', 'top', 3)
    check('go', 'side', 3)
    return bad
  }
  // Classic: the board is a gradient, and the text on it has to be readable at every stop
  const stops = v['--pf-board'].slice(v['--pf-board'].indexOf('linear-gradient')).match(/#[0-9a-f]{6}/gi) || []
  if (stops.length !== 3) bad.push('the board has ' + stops.length + ' stops')
  for (const stop of stops) {
    measure('focus-board on ' + stop, c('focus-board'), rgb(stop), 3)
    for (const layer of ['top', 'glass', 'glass-hover']) {
      const floor = over(c(layer), rgb(stop))
      measure('on-board on ' + stop + '+' + layer, c('on-board'), floor, 4.5)
      if (layer === 'top') measure('quiet-board on ' + stop + '+top', c('quiet-board'), floor, 4.5) // it is on the bar only
    }
    measure('dirty on ' + stop + '+top', c('dirty'), over(c('top'), rgb(stop)), 3)
  }
  return bad
}
