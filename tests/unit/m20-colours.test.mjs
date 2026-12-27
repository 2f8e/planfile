// M20, the colours of both looks in both themes: every pair that carries text reaches 4.5 to 1, every edge, bar and
// focus ring 3 to 1 (docs/BOARD.md, "Look and feel"). Worked out from the style sheets, so that a new shade is measured
// before anybody looks at it; what is rendered is measured by tests/browser/m8-a11y.test.mjs.
import { suite } from '../lib/assert.mjs'
import { misses, valuesOf } from '../lib/colours.mjs'

const t = suite('m20-colours')
for (const look of ['classic', 'panels']) {
  for (const dark of [false, true]) t.eq(misses(valuesOf(look, dark), look), [], look + ', ' + (dark ? 'dark' : 'light') + ': every pair of colours reaches its contrast')
}
t.done()
