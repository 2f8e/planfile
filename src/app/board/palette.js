// Colour themes (docs/BOARD.md, "Colours"; DECISIONS 67). A person picks two colours, a background and an accent, or one
// of the ready pairs below; every other colour of the interface is worked out from those two and from the value it has
// in the style sheets. Pure: no document in here, so the unit test measures every pair without a browser.
//
// How it stays readable: a surface, a line or a text takes on the hue of the pick and keeps its *luminance*, which is
// all that contrast is made of. The few colours that a person really picks (the accent, the board of Classic) are moved
// lighter or darker until they reach what is asked of them. What says something by its colour stays as it is: labels,
// covers, "saved", warnings, errors and, in Classic, the green of work in progress.

/** The colours to choose from. `standard` is what the style sheets say, `own` is what the person picked. */
export const PALETTES = Object.freeze([
  { id: 'standard', name: 'Standard' },
  { id: 'blue', name: 'Blue', board: '#1f5fae', accent: '#0c66e4' },
  { id: 'lagoon', name: 'Lagoon', board: '#0f6e78', accent: '#0b7a8a' },
  { id: 'forest', name: 'Forest', board: '#2f6b45', accent: '#2c7a3f' },
  { id: 'plum', name: 'Plum', board: '#6b3f8f', accent: '#8a45c7' },
  { id: 'rose', name: 'Rose', board: '#a03a62', accent: '#cf2f6d' },
  { id: 'ember', name: 'Ember', board: '#a34a22', accent: '#d2541a' },
  { id: 'sand', name: 'Sand', board: '#dcc9a3', accent: '#96600c' },
  { id: 'mist', name: 'Mist', board: '#c3d6e6', accent: '#1d6aa8' },
  { id: 'graphite', name: 'Graphite', board: '#50555c', accent: '#5a6470' },
  { id: 'midnight', name: 'Midnight', board: '#232a55', accent: '#5b67e8' },
  { id: 'own', name: 'Your own' },
].map(Object.freeze))
export const PALETTE_IDS = Object.freeze(PALETTES.map((p) => p.id))

const HEX = /^#[0-9a-f]{6}$/i
/** Whether this can be the two colours of a person: both as `#rrggbb`. */
export const isPair = (pair) => !!pair && typeof pair === 'object' && HEX.test(pair.board) && HEX.test(pair.accent)

/** The two colours of a choice, or null for the standard ones. */
export function pairOf(id, own) {
  if (id === 'own') return isPair(own) ? own : null
  const found = PALETTES.find((p) => p.id === id)
  return found && found.board ? found : null
}

// ---- one colour: [r, g, b, a], the first three from 0 to 1 ----

const COLOUR = /#[0-9a-f]{6}\b|rgba?\([^)]*\)/gi
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const gamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
const clamp = (v) => Math.min(1, Math.max(0, v))

function parse(text) {
  if (text.charAt(0) === '#') return [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16) / 255).concat(1)
  const [r, g, b, a = 1] = text.slice(text.indexOf('(') + 1, -1).split(/[\s,/]+/).filter(Boolean).map(Number)
  return [r / 255, g / 255, b / 255, a]
}
function print([r, g, b, a]) {
  const bytes = [r, g, b].map((v) => Math.round(clamp(v) * 255))
  return a < 1 ? 'rgba(' + bytes.join(', ') + ', ' + a + ')' : '#' + bytes.map((v) => v.toString(16).padStart(2, '0')).join('')
}
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// ---- OKLCH: lightness, colourfulness and hue as the eye has them ----

function toLch([r, g, b]) {
  const [R, G, B] = [linear(r), linear(g), linear(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const Z = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, Z), h: Math.atan2(Z, A) }
}
function rawRgb(l, c, h) {
  const [A, Z] = [c * Math.cos(h), c * Math.sin(h)]
  const x = (l + 0.3963377774 * A + 0.2158037573 * Z) ** 3
  const y = (l - 0.1055613458 * A - 0.0638541728 * Z) ** 3
  const z = (l - 0.0894841775 * A - 1.291485548 * Z) ** 3
  return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z]
}
/** The colour of this lightness and hue, as colourful as asked or as a screen can show. */
function fromLch(l, c, h, a = 1) {
  const fits = (at) => rawRgb(l, at, h).every((v) => v >= -0.0005 && v <= 1.0005)
  let most = c
  if (!fits(c)) {
    let [lo, hi] = [0, c]
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
    most = lo
  }
  return rawRgb(l, most, h).map((v) => clamp(gamma(clamp(v)))).concat(a)
}
/** The hue of a pick on a colour that keeps its luminance. */
function dye(colour, c, h) {
  const want = luminance(colour)
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    if (luminance(fromLch(mid, c, h)) < want) lo = mid
    else hi = mid
  }
  return fromLch((lo + hi) / 2, c, h, colour[3])
}
/** The nearest lightness, in steps in one direction, at which `good(colour)` holds. The end of the scale if none does. */
function reach(lch, step, good) {
  let l = clamp(lch.l)
  for (; l > 0 && l < 1; l += step) {
    const got = parse(print(fromLch(l, lch.c, lch.h)))
    if (good(got)) return got
  }
  return step < 0 ? [0, 0, 0, 1] : [1, 1, 1, 1]
}

// ---- the whole palette ----

/** The names whose values are worked out anew: they are read from the style sheets first. */
export const NAMES = Object.freeze([
  'list', 'card', 'surface', 'field', 'hover', 'press', 'slot', 'text', 'muted', 'line', 'line-strong', 'side', 'todo',
  'shadow-list', 'shadow-card', 'shadow-card-hover', 'shadow-raised', 'shadow-pop', 'toast', 'on-toast',
  'board', 'board-solid', 'top', 'on-board', 'quiet-board', 'faint-board', 'focus-board', 'glass', 'glass-hover', 'slot-board', 'scroll-board', 'mark', 'on-mark', 'dirty',
  'accent', 'accent-hover', 'accent-soft', 'on-accent', 'focus', 'card-focus', 'go', 'go-ink',
].map((name) => '--pf-' + name))

const INK = [0.07, 0.07, 0.08, 1]
const WHITE = [1, 1, 1, 1]
const TEXT = 4.6 // a little over the 4.5 that is asked for: a browser rounds too
const EDGE = 3.1

/**
 * The colours for a pair. `base` holds the value of every name in NAMES as the style sheets give it for this look and
 * theme; → the same names with new values. What `base` lacks is left out.
 */
export function recolour(base, pair, { look, dark }) {
  const out = {}
  const back = toLch(parse(pair.board))
  const pick = toLch(parse(pair.accent))
  const tint = Math.min(back.c * (dark ? 0.2 : 0.17), dark ? 0.03 : 0.024)
  const set = (name, value) => {
    if (base['--pf-' + name] !== undefined) out['--pf-' + name] = typeof value === 'string' ? value : print(value)
  }
  const now = (name) => parse(out['--pf-' + name] || base['--pf-' + name])
  const dyed = (text, c, h) => text.replace(COLOUR, (one) => print(dye(parse(one), c, h)))

  const speaks = look === 'panels' ? ['--pf-dirty'] : ['--pf-dirty', '--pf-go', '--pf-go-ink'] // their colour is what they say
  for (const name of NAMES) if (base[name] !== undefined) out[name] = speaks.includes(name) ? base[name] : dyed(base[name], tint, back.h)

  // the accent: readable on every surface, on its own soft shade and under a pointer
  const soft = Math.min(pick.c * 0.35, dark ? 0.05 : 0.04)
  for (const name of ['accent-soft', 'card-focus']) if (base['--pf-' + name]) set(name, dyed(base['--pf-' + name], soft, pick.h))
  const step = dark ? 0.01 : -0.01
  const floors = ['surface', 'card', 'list', 'field', 'accent-soft'].map(now)
  const lit = floors.concat(['surface', 'card', 'list'].map((name) => over(now('hover'), now(name))))
  const accent = reach(pick, step, (got) => floors.every((floor) => contrast(got, floor) >= TEXT))
  const at = toLch(accent)
  const hover = fromLch(clamp(at.l + step * 5), at.c, at.h)
  const onAccent = Math.min(contrast(WHITE, accent), contrast(WHITE, hover)) >= TEXT ? WHITE : INK
  set('accent', accent)
  set('accent-hover', hover)
  set('on-accent', onAccent)
  set('focus', accent)

  if (look === 'panels') {
    // one strong colour: the mark and the bars of work in progress have it too
    const bright = reach({ l: Math.max(pick.l, dark ? 0.72 : 0.6), c: pick.c, h: pick.h }, 0.01, (got) => contrast(INK, got) >= TEXT)
    set('mark', bright)
    set('on-mark', INK)
    set('go', reach(toLch(bright), step, (got) => lit.concat([now('side')]).every((floor) => contrast(got, floor) >= EDGE)))
    set('go-ink', reach(pick, step, (got) => lit.every((floor) => contrast(got, floor) >= TEXT)))
    set('focus-board', accent)
    const bars = ['board-solid', 'top'].flatMap((name) => [now(name), over(now('glass-hover'), now(name))])
    set('quiet-board', reach(toLch(now('quiet-board')), step, (got) => bars.every((floor) => contrast(got, floor) >= TEXT)))
    return out
  }

  // Classic: the background is the pick itself, dimmed in the dark theme. White or dark text, whichever is nearer.
  const pale = !dark && back.l > 0.68
  const ink = pale ? fromLch(0.24, Math.min(back.c * 0.4, 0.04), back.h) : now('on-board')
  const [r, g, b] = ink.map((v) => Math.round(v * 255))
  const wash = (alpha) => 'rgba(' + (pale ? [r, g, b] : dark ? [255, 255, 255] : [0, 0, 0]).join(', ') + ', ' + alpha + ')'
  set('on-board', ink)
  set('quiet-board', 'rgba(' + [r, g, b].join(', ') + ', 0.86)')
  set('faint-board', 'rgba(' + [r, g, b].join(', ') + ', 0.5)')
  set('focus-board', ink)
  set('scroll-board', 'rgba(' + [r, g, b].join(', ') + ', 0.5)')
  set('glass', wash(pale ? 0.08 : dark ? 0.13 : 0.24))
  set('glass-hover', wash(pale ? 0.14 : dark ? 0.18 : 0.36))
  set('slot-board', pale ? wash(0.1) : 'rgba(0, 0, 0, ' + (dark ? 0.3 : 0.22) + ')')
  set('top', pale ? 'rgba(255, 255, 255, 0.34)' : 'rgba(0, 0, 0, ' + (dark ? 0.34 : 0.26) + ')')
  // every place of the gradient carries the text, with and without what lies between the two
  const layers = [null, 'top', 'glass', 'glass-hover'].map((name) => name && now(name))
  const quiet = now('quiet-board')
  const carries = (got) => layers.every((layer) => {
    const floor = layer ? over(layer, got) : got
    return contrast(ink, floor) >= TEXT && (layer !== layers[1] || contrast(over(quiet, floor), floor) >= TEXT)
  })
  const middle = dark ? 0.32 + Math.min(back.l, 0.6) * 0.06 : back.l
  const strength = dark ? Math.min(back.c * 0.62, 0.075) : back.c
  const stops = [[-0.05, -0.16], [0, 0], [0.035, 0.2]].map(([l, turn]) => reach({ l: clamp(middle + l), c: strength, h: back.h + turn }, pale ? 0.01 : -0.01, carries))
  const [first, mid, last] = stops.map(print)
  set('board-solid', mid)
  set('board', 'radial-gradient(1400px 700px at 88% -12%, rgba(255, 255, 255, ' + (dark || !pale ? 0.07 : 0.3) + '), transparent 62%), linear-gradient(155deg, ' + first + ' 0%, ' + mid + ' 46%, ' + last + ' 100%)')
  const mark = pale ? ink : now('mark')
  set('mark', mark)
  set('on-mark', pale ? WHITE : reach({ l: 0.42, c: back.c, h: back.h }, -0.01, (got) => contrast(got, mark) >= TEXT))
  // the dot of unsaved work stays amber, as deep or as light as the bar asks for
  const amber = toLch(parse(pale ? '#974f0c' : '#ffd66b'))
  const bar = stops.map((stop) => over(now('top'), stop))
  set('dirty', reach(amber, pale ? -0.01 : 0.01, (got) => bar.every((floor) => contrast(got, floor) >= EDGE)))
  return out
}
