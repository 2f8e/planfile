// M9, saving to a WebDAV server: a share of tests/lib/m9-dav.mjs.
globalThis.__m9dav = { name: 'm9-dav-servers', only: ['weak ETag', 'ETag with a suffix', 'If-Match always refused', 'no ETag', 'no version at all', 'offline', 'sign-in', 'offer', 'no pickers'] }
await import('../lib/m9-dav.mjs')
