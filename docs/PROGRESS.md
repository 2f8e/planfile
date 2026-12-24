# Progress

One box per rule in `docs/SPEC.md`. A box is ticked when a test proves the rule; the test file is named beside it.

## Milestones

- [x] M0 build, runner, probe
- [x] M1 core
- [ ] M2 store
- [ ] M3 merge
- [ ] M4 migrations and command-line tool
- [ ] M5 boot and public surface
- [ ] M6 persistence
- [ ] M7 replacing the app, workbench, scale, documents

## Build (section 5)

- [ ] B1 deterministic
- [ ] B2 build id
- [ ] B3 safe embedding
- [ ] B4 `--check`
- [ ] B5 `--test-next`
- [ ] B6 `--into`

## File format (section 6)

- [ ] F1 data block before the script
- [ ] F2 locating the block
- [ ] F3 block body and line endings
- [ ] F4 escaping
- [ ] F5 title
- [ ] F6 plain JSON
- [ ] F7 round trip
- [ ] F8 layout
- [ ] F9 record order
- [ ] F10 key order
- [ ] F11 omissions
- [ ] F12 header
- [ ] F13 content and bookkeeping
- [ ] F14 size

## Records (section 7)

- [ ] R1 unknown is preserved
- [ ] R2 hybrid clock
- [ ] R3 client id
- [ ] R4 skew
- [ ] R5 keyBetween
- [ ] R6 key growth
- [ ] R7 rebalance
- [ ] R8 quarantine
- [ ] R9 normalisation
- [ ] R10 missing pieces
- [ ] R11 orphans
- [ ] R12 purge
- [ ] R13 archive clean-up
- [ ] R14 number repair

## Store (section 8)

- [ ] T1 atomic
- [ ] T2 one stamp per transaction
- [ ] T3 immutable records
- [ ] T4 change events
- [ ] T5 indexes
- [ ] T6 undo
- [ ] T7 coalescing
- [ ] T8 speed
- [ ] T9 read-only

## Merge (section 9)

- [ ] G1 one-sided records
- [ ] G2 field-level last writer wins
- [ ] G3 ties
- [ ] G4 deletion
- [ ] G5 header
- [ ] G6 quarantine
- [ ] G7 convergence
- [ ] G8 report
- [ ] G9 when to adopt
- [ ] G10 what adopting does
- [ ] G11 adopted edit beats unsaved local edit
- [ ] G12 conflict journal

## Linking (section 10.3)

- [ ] P1 remembered handles
- [ ] P2 permission
- [ ] P3 app code untouched
- [ ] P4 opening another workspace

## Saving (section 10.4)

- [ ] S1 one queue
- [ ] S2 check first
- [ ] S3 self-check
- [ ] S4 atomic write
- [ ] S5 record the stamp
- [ ] S6 pace
- [ ] S7 no change, no write
- [ ] S8 failures
- [ ] S9 leaving
- [ ] S10 line cache

## Outside changes (section 10.5)

- [ ] W1 polling
- [ ] W2 mid-write
- [ ] W3 same content
- [ ] W4 newer schema
- [ ] W5 merge
- [ ] W6 tabs
- [ ] W7 leaving conflict

## Drafts and snapshots (section 10.6)

- [ ] K1 draft
- [ ] K2 removed on save
- [ ] K3 on boot
- [ ] K4 snapshots
- [ ] K5 best effort
- [ ] K6 hashing

## New files and no pickers (section 10.7)

- [ ] N1 download a copy
- [ ] N2 save as
- [ ] N3 new workspace
- [ ] N4 merge from another file

## Versions (section 12)

- [ ] V1 deterministic migrations
- [ ] V2 framework proven
- [ ] V3 compatibility promises

## Command-line tool (section 13)

- [ ] C1 atomic writes
- [ ] C2 clean failures
- [ ] C3 hand-editing documented
