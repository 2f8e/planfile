// M8, the board interface (docs/BOARD.md): the shell, the top bar when it gets tight. Who gives way before whom as
// the window gets narrower and wider again, and the word of "Group", which is whole or not there
// (src/app/board/render.js, src/css/board.css).
//
// The scenario (`groupWord`), the fixture and the readers are tests/lib/m8-shell.mjs; every other scenario of the
// shell is tests/browser/m8-shell.test.mjs.
globalThis.__m8shell = { name: 'm8-shell-bar', only: ['groupWord'] }
await import('../lib/m8-shell.mjs')
