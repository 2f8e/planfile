// M9, saving to a WebDAV server: a share of tests/lib/m9-dav.mjs.
globalThis.__m9dav = { name: 'm9-dav', only: ['own', 'two devices', 'race', 'closed while saving', 'fresh file', 'plain hosts', 'not stored'] }
await import('../lib/m9-dav.mjs')
