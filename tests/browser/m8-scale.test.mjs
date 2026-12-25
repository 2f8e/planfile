// M8, the canvas at scale (docs/BOARD.md rule 7): a board with one list of 5,000 cards, and the workspace of 20
// boards, 200 lists and 20,000 cards. The budgets, the probes and what is held to are tests/lib/m8-scale.mjs; the
// third board, 5,000 cards in ten swimlanes, is tests/browser/m8-scale-lanes.test.mjs (one file held all three at
// first, and came within seconds of the time the runner gives a file).
globalThis.__m8scale = { name: 'm8-scale', boards: ['long', 'big'] }
await import('../lib/m8-scale.mjs')
