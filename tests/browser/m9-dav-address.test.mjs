// M9, saving to a WebDAV server: a share of tests/lib/m9-dav.mjs.
globalThis.__m9dav = { name: 'm9-dav-address', only: ['address', 'address of something else'] }
await import('../lib/m9-dav.mjs')
