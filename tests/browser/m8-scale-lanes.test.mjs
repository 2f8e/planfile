// M8, the canvas at scale (docs/BOARD.md rule 7): the board of 5,000 cards drawn in ten swimlanes, where the board
// scrolls as one and a card is carried from one lane into another. The budgets, the probes and what is held to are
// tests/lib/m8-scale.mjs; the list of 5,000 cards and the workspace of 20,000 are tests/browser/m8-scale.test.mjs.
globalThis.__m8scale = { name: 'm8-scale-lanes', boards: ['lanes'] }
await import('../lib/m8-scale.mjs')
