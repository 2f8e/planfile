# Progress

One box per rule in `docs/SPEC.md`. A box is ticked when a test proves the rule; the test file is named beside it.

Every box was ticked from the logs of a full `node tools/test.mjs` run (45 files, 6,144 assertions, 0 failures, three runs in a row): each named file has passing assertions whose names carry the rule id. Rules of sections 10 (P, S, W, K, N) are ticked only against browser tests, which run the built file in Chromium.

## Milestones

- [x] M0 build, runner, probe
- [x] M1 core
- [x] M2 store
- [x] M3 merge
- [x] M4 migrations and command-line tool
- [x] M5 boot and public surface
- [x] M6 persistence
- [x] M7 replacing the app, workbench, scale, documents

## Build (section 5)

- [x] B1 deterministic — `tests/unit/m0-build.test.mjs`
- [x] B2 build id — `tests/unit/m0-build.test.mjs`, `tests/browser/m0-boot.test.mjs`
- [x] B3 safe embedding — `tests/unit/m0-build.test.mjs`
- [x] B4 `--check` — `tests/unit/m0-build.test.mjs`
- [x] B5 `--test-next` — `tests/unit/m0-build.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] B6 `--into` — `tests/unit/m0-build.test.mjs`, `tests/browser/m7-update-app.test.mjs`

## File format (section 6)

- [x] F1 data block before the script — `tests/unit/m1-format.test.mjs`
- [x] F2 locating the block — `tests/unit/m1-format.test.mjs`
- [x] F3 block body and line endings — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] F4 escaping — `tests/unit/m1-format.test.mjs`
- [x] F5 title — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-save.test.mjs`
- [x] F6 plain JSON — `tests/unit/m1-format.test.mjs`
- [x] F7 round trip — `tests/unit/m1-format.test.mjs`, `tests/browser/m5-boot.test.mjs`
- [x] F8 layout — `tests/unit/m1-format.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] F9 record order — `tests/unit/m1-format.test.mjs`
- [x] F10 key order — `tests/unit/m1-format.test.mjs`
- [x] F11 omissions — `tests/unit/m1-format.test.mjs`
- [x] F12 header — `tests/unit/m1-format.test.mjs`, `tests/unit/m2-store.test.mjs`
- [x] F13 content and bookkeeping — `tests/unit/m1-format.test.mjs`, `tests/browser/m6-save-rules.test.mjs`
- [x] F14 size — `tests/unit/m1-format.test.mjs`, `tests/browser/m7-scale.test.mjs`

## Records (section 7)

- [x] R1 unknown is preserved — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R2 hybrid clock — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R3 client id — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R4 skew — `tests/unit/m1-clock.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`
- [x] R5 keyBetween — `tests/unit/m1-order.test.mjs`
- [x] R6 key growth — `tests/unit/m1-order.test.mjs`
- [x] R7 rebalance — `tests/unit/m1-order.test.mjs`, `tests/unit/m2-store.test.mjs`
- [x] R8 quarantine — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R9 normalisation — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R10 missing pieces — `tests/unit/m1-normalise.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R11 orphans — `tests/unit/m2-store.test.mjs`, `tests/browser/m5-problems.test.mjs`
- [x] R12 purge — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-save-pace.test.mjs`
- [x] R13 archive clean-up — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-save-pace.test.mjs`
- [x] R14 number repair — `tests/unit/m2-maintenance.test.mjs`, `tests/browser/m6-watch-rules.test.mjs`

## Store (section 8)

- [x] T1 atomic — `tests/unit/m2-store.test.mjs`
- [x] T2 one stamp per transaction — `tests/unit/m2-store.test.mjs`
- [x] T3 immutable records — `tests/unit/m2-store.test.mjs`
- [x] T4 change events — `tests/unit/m2-store.test.mjs`
- [x] T5 indexes — `tests/unit/m2-store.test.mjs`, `tests/browser/m7-scale.test.mjs`
- [x] T6 undo — `tests/unit/m2-undo.test.mjs`, `tests/browser/m6-undo-merge.test.mjs`
- [x] T7 coalescing — `tests/unit/m2-undo.test.mjs`
- [x] T8 speed — `tests/unit/m2-store.test.mjs`, `tests/browser/m7-scale.test.mjs`
- [x] T9 read-only — `tests/unit/m2-store.test.mjs`, `tests/browser/m5-newer.test.mjs`

## Merge (section 9)

- [x] G1 one-sided records — `tests/unit/m3-merge.test.mjs`
- [x] G2 field-level last writer wins — `tests/unit/m3-merge.test.mjs`, `tests/unit/m3-fuzz.test.mjs`
- [x] G3 ties — `tests/unit/m3-merge.test.mjs`
- [x] G4 deletion — `tests/unit/m3-merge.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] G5 header — `tests/unit/m3-merge.test.mjs`
- [x] G6 quarantine — `tests/unit/m3-merge.test.mjs`
- [x] G7 convergence — `tests/unit/m3-fuzz.test.mjs`, `tests/unit/m3-merge.test.mjs`
- [x] G8 report — `tests/unit/m3-merge.test.mjs`
- [x] G9 when to adopt — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-stale-copy.test.mjs`
- [x] G10 what adopting does — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] G11 adopted edit beats unsaved local edit — `tests/unit/m3-adopt.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] G12 conflict journal — `tests/browser/m6-both-changed.test.mjs`

## Linking (section 10.3)

- [x] P1 remembered handles — `tests/browser/m6-remembered.test.mjs`
- [x] P2 permission — `tests/browser/m6-permission.test.mjs`
- [x] P3 app code untouched — `tests/browser/m6-new-files.test.mjs`, `tests/browser/m6-remembered.test.mjs`
- [x] P4 opening another workspace — `tests/browser/m6-open.test.mjs`

## Saving (section 10.4)

- [x] S1 one queue — `tests/browser/m6-save-rules.test.mjs`
- [x] S2 check first — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-both-changed.test.mjs`
- [x] S3 self-check — `tests/browser/m6-save-rules.test.mjs`
- [x] S4 atomic write — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-failure.test.mjs`
- [x] S5 record the stamp — `tests/browser/m6-save-rules.test.mjs`
- [x] S6 pace — `tests/browser/m6-save-pace.test.mjs`
- [x] S7 no change, no write — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] S8 failures — `tests/browser/m6-save-pace.test.mjs`, `tests/browser/m6-permission.test.mjs`
- [x] S9 leaving — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-save-rules.test.mjs`
- [x] S10 line cache — `tests/browser/m6-save-rules.test.mjs`, `tests/browser/m7-scale.test.mjs`

## Outside changes (section 10.5)

- [x] W1 polling — `tests/browser/m6-watch-rules.test.mjs`
- [x] W2 mid-write — `tests/browser/m6-half-written.test.mjs`
- [x] W3 same content — `tests/browser/m6-watch-rules.test.mjs`
- [x] W4 newer schema — `tests/browser/m6-newer-on-disk.test.mjs`, `tests/browser/m7-update-app.test.mjs`
- [x] W5 merge — `tests/browser/m6-watch-rules.test.mjs`, `tests/browser/m6-hand-edit.test.mjs`
- [x] W6 tabs — `tests/browser/m6-two-tabs.test.mjs`
- [x] W7 leaving conflict — `tests/browser/m6-half-written.test.mjs`

## Drafts and snapshots (section 10.6)

- [x] K1 draft — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-failure.test.mjs`
- [x] K2 removed on save — `tests/browser/m6-draft.test.mjs`
- [x] K3 on boot — `tests/browser/m6-draft.test.mjs`
- [x] K4 snapshots — `tests/browser/m6-snapshots.test.mjs`
- [x] K5 best effort — `tests/browser/m6-watch-rules-2.test.mjs`, `tests/browser/m6-draft.test.mjs`
- [x] K6 hashing — `tests/browser/m6-draft.test.mjs`, `tests/browser/m6-watch-rules-2.test.mjs`

## New files and no pickers (section 10.7)

- [x] N1 download a copy — `tests/browser/m6-no-pickers.test.mjs`
- [x] N2 save as — `tests/browser/m6-new-files.test.mjs`
- [x] N3 new workspace — `tests/browser/m6-new-files.test.mjs`, `tests/browser/m6-no-pickers.test.mjs`
- [x] N4 merge from another file — `tests/browser/m6-new-files.test.mjs`

## Versions (section 12)

- [x] V1 deterministic migrations — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] V2 framework proven — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-migrate.test.mjs`
- [x] V3 compatibility promises — `tests/unit/m4-migrate.test.mjs`, `tests/browser/m5-newer.test.mjs`

## Command-line tool (section 13)

- [x] C1 atomic writes — `tests/unit/m4-cli.test.mjs`
- [x] C2 clean failures — `tests/unit/m4-cli.test.mjs`
- [x] C3 hand-editing documented — `tests/unit/m4-cli.test.mjs`
