# Decisions

Choices made where the spec was silent, and places where the build departs from it. Newest last.

1. **Built in parallel waves.** The modules were written by several agents at once against the contracts in `docs/INTERNALS.md`. Waves follow the dependency order of the milestones; each milestone's tests were run in order (`--upto N`) before its commit.
2. **No `src/shell.html`.** The HTML template lives as string pieces inside `src/core/format.js`, because `renderFile` (spec 6.2) must run in the browser and in Node. The build calls `renderFile`, which is also what makes rule F7 hold.
3. **Empty strings are "no value".** For `string` and `text` fields an empty string is stored as an omitted field. Clearing a title and never setting one are the same content.
4. **`instant` fields are not repaired.** Only an ISO 8601 UTC string ending in `Z` is accepted; anything else quarantines the record. R9 does not list a lossless repair for instants.
5. **A fifth change kind, `purge`.** Spec T4 lists `create`, `update`, `delete`, `restore`. Maintenance (R12) removes a record from the data altogether, which none of those describe, so change events and `diffData` also use `purge`.
6. **Two additions to the public surface.** `planfile.whenReady` (a promise resolved after boot step 7) and `planfile.file.draft` (the pending draft's `{ at, baseMatches }` or null), because the `ready` and `draft-found` events fire before a late listener can attach.
7. **Records are read with `valueOf`.** `store.get` returns canonical records in which default-valued fields are omitted (F11). `store.value(rec, field)` returns the field's value or its schema default.
8. **`pos` on hand-written records.** A `pos` that is not 1 to 64 characters of `0-9A-Za-z` quarantines the record, like any other invalid known field.
