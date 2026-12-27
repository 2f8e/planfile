# Changing a Planfile workspace from scripts and coding agents

A Planfile workspace is one HTML file with its data in a JSON block. This document is for anything that changes such a file without the app's interface: a shell script, a CI job, a coding agent.

There are two ways to do it:

1. **The command-line tool**: `planfile`, one small program for Linux, macOS and Windows, or `node tools/planfile.mjs` in this repository. It stamps what it writes and updates the file's header, so every other copy of the workspace, and an app that has the file open, merges the change correctly. **Use this whenever you can.**
2. **Editing the JSON by hand** in the file. It works, within the limits described under [Editing the file by hand](#editing-the-file-by-hand). Read that section before you do it.

Every Planfile file says the short form of this in a note at its top, for whoever opens one without knowing this document.

The file format itself is described in `docs/FORMAT.md`.

## Contents

- [Quick reference](#quick-reference)
- [Running the tool](#running-the-tool)
- [Cards, lists and boards by name](#cards-lists-and-boards-by-name): show, card, find, add, edit, move, done, archive, delete, comment, check, boards, lists, labels, members, name
- [Commands](#commands): [new](#new), [info](#info), [validate](#validate), [list](#list), [get](#get), [apply](#apply), [export](#export), [merge](#merge), [git-merge](#git-merge), [update-app](#update-app)
- [Operations for apply](#operations-for-apply)
- [What a write does to the file](#what-a-write-does-to-the-file)
- [Exit codes and errors](#exit-codes-and-errors)
- [Editing the file by hand](#editing-the-file-by-hand)

## Quick reference

```
planfile show <file> [board] [--all] [--json]
planfile card <file> <card> [--json]
planfile find <file> [text] [--label t]... [--due overdue|week|none] [--open | --done] [--json]
planfile add <file> <title>... [--list l] [--desc t] [--due d] [--label t]... [--check <item>]... [--json]
planfile edit <file> <card>... [--title t] [--desc t] [--due d] [--label t]... [--unlabel t]... [--json]
planfile move <file> <card>... --list l [--top | --before <card>]
planfile done | undone | archive | unarchive | delete | restore <file> <card>...
planfile comment <file> <card> <text | -> [--as <member>]
planfile check <file> <card> [--add <item>]... [--done <item>]... [--undone <item>]... [--delete <item>]...
planfile boards | lists | labels | members <file> [--add n | --edit n --to n | --delete n | ...]
planfile name <file> [new name]
planfile self-update [--check]
```

For scripts, on records:

```
node tools/planfile.mjs new <out.html> --name <name> [--from <html>] [--force]
node tools/planfile.mjs info <file> [--json]
node tools/planfile.mjs validate <file>
node tools/planfile.mjs list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]
node tools/planfile.mjs get <file> <id>
node tools/planfile.mjs apply <file> --ops <json | @path | -> [--json]
node tools/planfile.mjs merge <ours> <theirs> [-o <out>]
node tools/planfile.mjs git-merge <base> <ours> <theirs>
node tools/planfile.mjs update-app <file> --from <html> [--force]
node tools/planfile.mjs export <file> --json | --md
```

- `show`, `card`, `find`, `info`, `validate`, `list`, `get` and `export` never write.
- A command that changes data does all it was asked to or writes nothing. `apply` takes any number of changes of any kind as one.
- Exit code 0 means success, 1 a failure (the file is as it was), 2 a mistake in the command line.
- After any hand edit, run `validate`.

## Running the tool

**As a program.** The [releases](https://github.com/2f8e/planfile/releases/latest) hold one file for each system: `planfile-linux-x64`, `planfile-linux-arm64`, `planfile-macos-arm64` (Apple chips), `planfile-macos-x64`, `planfile-windows-x64.exe`. It needs nothing installed. For example, on Linux:

```
curl -fL -o planfile https://github.com/2f8e/planfile/releases/latest/download/planfile-linux-x64
chmod +x planfile
./planfile help
```

The programs are not signed. A Mac refuses one that a browser downloaded; one that `curl` fetched runs. On Windows, SmartScreen may ask first.

The program holds the app of its own version, for `new`, and for `update-app` when `--from` is left out.

**A newer version.** `planfile self-update` puts the newest release in place of the program, and `planfile self-update --check` only says whether there is one. Both exit with 0 when there is nothing newer. The download is compared with the SHA-256 that GitHub states for it and has to run once before the old program goes; whatever fails, the old one stays. It uses the system's `curl` (Windows 10 and later, macOS and most Linux systems have it). No other command uses the network. A program in a folder that only an administrator may change needs `sudo` for this.

**In this repository** the same tool runs in Node 20 or later. Run it from the repository root:

```
node tools/planfile.mjs --help
```

The two take the same commands. Below, `planfile` stands for either. In Node, `new` copies the app from `dist/planfile.html` unless `--from` names another file, so build once first:

```
node tools/build.mjs
```

Options can be written `--name value` or `--name=value`. A lone `--` ends the options, for an argument that starts with a dash.

The examples below were run in this order on one file, `site.html`. The output shown is the real output. Ids, stamps and the build id will differ on your machine.

## Cards, lists and boards by name

These commands do what a person does on the board, through the same code: finishing a repeating card makes the next one, and a card moved into the list that completes its cards is done.

- **A card** is its number (`12` or `#12`), its id, or its whole title. A list, board, label, member or checklist item is its id or its whole name. Capitals do not matter.
- A part of a name is never taken for the name; the message says what is close. A name that fits two things is refused, with what tells them apart: use the number or the id, or add `--board`.
- Several cards can be named at once. They all change in one save, or none does.
- `--json` prints the cards that were changed, as `card --json` shows them.

```
$ planfile new site.html --name 'Website redesign'
$ planfile boards site.html --add Website --starter
added the board "Website"
$ planfile labels site.html --add Bug --color red
added the label "Bug"
$ planfile add site.html 'About page' 'Contact page' --label bug --due +3d --check 'Find a photo'
added #1 About page  to To do
added #2 Contact page  to To do
$ planfile move site.html 2 --list doing
moved #2 Contact page  to Doing
$ planfile show site.html
Website redesign

Board: Website
  To do (1)
    [ ] #1 About page  (due 2027-01-04; Bug; 0/1)
  Doing (1)
    [ ] #2 Contact page  (due 2027-01-04; Bug; 0/1)
  Done (0)
```

| Command | Does |
| --- | --- |
| `show <file> [board]` | Boards in use with their lists and cards. `--all`: what is archived too |
| `card <file> <card>` | Everything on one card |
| `find <file> [text]` | Cards whose title, description, labels, checklist or comments hold the text. `--board`, `--list`, `--label` and `--member` (several: any of them), `--due overdue`, `week` or `none`, `--open`, `--done`, `--archived` |
| `add <file> <title>...` | One card per title, with the card options below, at the end of `--list` (the first list when it is left out) or at its `--top`. `--check` adds a checklist item |
| `edit <file> <card>...` | The card options, and `--title`, `--unlabel`, `--unmember` |
| `move <file> <card>... --list <l>` | To the end of the list, to its `--top`, or in front of a card with `--before` |
| `done`, `undone` | As the tick on the board |
| `archive`, `unarchive` | An archived card is kept and not shown |
| `delete`, `restore` | `delete` prints the id with which `restore` brings a card back |
| `comment <file> <card> <text>` | `--as <member>` says who wrote it |
| `check <file> <card>` | `--add`, `--done`, `--undone`, `--delete`, each with the text of an item and as often as needed |
| `boards`, `lists`, `labels`, `members` | Listed, or one of `--add`, `--edit … --to …`, `--archive`, `--unarchive` (boards and lists), `--delete`. `--color` for labels and members, `--desc` and `--checkbox on` or `off` for a board, `--starter` for a new board with To do, Doing and Done |
| `name <file> [new name]` | The name of the workspace |

**Card options:** `--desc <text>`, `--due <date>`, `--start <date>`, `--repeat <rule>`, `--label <name>`, `--member <name>`, `--estimate <number>`. A text of `-` is read from standard input. A date is `2027-01-15`, `2027-01-15T14:00`, `today`, `tomorrow`, `+3d` or `+2w`; `none` clears it. A rule is `daily`, `weekday`, `weekly`, `two-weeks`, `monthly`, `yearly` or `never`.

A label or a member has to exist before a card gets it, so that a slip of the keyboard does not make a new one.

What these commands do not reach (connections between cards, sprints, settings) goes through [apply](#apply).

## Commands

### new

`new <out.html> --name <name> [--from <html>] [--force]`

Makes a new, empty workspace. The app (styles and code) is taken from `--from`, by default `dist/planfile.html`. The data of the source file is not copied: the new workspace has only its workspace record, its own `docId`, the given name, and `rev` 1.

```
$ node tools/planfile.mjs new site.html --name 'Website redesign'
created site.html  docId w_0my11a9ciqhqrv  build 0.1.0+afe4c38f9b44
```

An existing file is not overwritten unless `--force` is given:

```
$ node tools/planfile.mjs new site.html --name 'Website redesign'
planfile: site.html already exists (use --force to replace it) (E_EXISTS)
```

### info

`info <file> [--json]`

The header, the build id and schema of the app in the file, the number of records per type (live / deleted), and the number of problems.

```
$ node tools/planfile.mjs info site.html
file: site.html
name: Website redesign
format: planfile
schema: 1
docId: w_0my11a9ciqhqrv
rev: 1
savedAt: 2026-12-24T04:00:34.002Z
savedBy: fpvy
hlc: 0my11a9ci00fpvy
app build: 0.1.0+afe4c38f9b44
app schema: 1
records (live / deleted):
  workspace: 1 / 0
quarantine: 0
orphans: 0
```

With `--json` the same comes as one object: `{ file, name, header, app: { build, schema }, counts: { <type>: { live, deleted } }, quarantine, orphans }`.

### validate

`validate <file>`

Exits 0 when the file loads, nothing is in quarantine and there are no orphans.

```
$ node tools/planfile.mjs validate site.html
ok: 9 records, nothing in quarantine, no orphans
```

Otherwise it prints one line per problem on standard output (`quarantine` or `orphan`, a tab, the record's id or `-`, a tab, the reason), one summary line on standard error, and exits 1:

```
$ node tools/planfile.mjs validate broken.html
quarantine	c_bad	field title: not a string
orphan	c_lost	card: list l_gone does not exist
planfile: broken.html: 2 problems (1 in quarantine, 1 orphan)
```

- **Quarantine** holds entries that cannot be records: a known field with a value of the wrong kind, a missing or repeated `id`, a stamp that is not a stamp. The engine keeps them verbatim and never drops them.
- An **orphan** is a valid record whose container does not exist or is deleted, such as a card whose `list` names no list.

A file whose data block is not valid JSON is not a Planfile file any more; `validate` (like every command) then fails with `E_NOT_PLANFILE` and says where the JSON breaks.

### list

`list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]`

The records of one type, in order: boards, lists, cards, checklist items and views by position, the other types by id. One line per record: the id, a tab, and the record's name, title or text.

```
$ node tools/planfile.mjs list site.html --type card
c_0my11a9foiyuen	Fix login
c_0my11a9fojq5in	Write docs
```

- `--where field=value` keeps the records whose field has that value. The value is read as JSON when it is JSON (`done=true`, `num=3`, `due=null`, `title="42"`), otherwise as the text itself (`list=l_todo`, `title=Fix login`). On a set field such as `labels`, a single id matches the records that have that member. Several `--where` must all hold. A field at its default matches its default (`done=false`).
- Deleted records are left out unless `--deleted` is given; archived ones unless `--archived` is given. Each flag adds those records to the result. For only the deleted records use `--deleted --where deleted=true`.
- Orphans are never listed; `validate` shows them.
- `--json` prints a JSON array with one record per line. Records are shown as the engine holds them: a field at its default (`"done":false`, an empty `labels`) is not written.

```
$ node tools/planfile.mjs list site.html --type list --json
[
{"id":"l_todo","type":"list","board":"b_site","name":"To do","pos":"a0","c":"0my11a9fo00l8zc"},
{"id":"l_done","type":"list","board":"b_site","name":"Done","pos":"a1","c":"0my11a9fo00l8zc"}
]

$ node tools/planfile.mjs list site.html --type card --where list=l_todo --where done=false
c_0my11a9foiyuen	Fix login
c_0my11a9fojq5in	Write docs
```

Types: `workspace`, `board`, `list`, `card`, `check`, `label`, `member`, `sprint`, `comment`, `link`, `view`, `move`. (`move` says when a card went from one list to another. Planfile and this tool write it by themselves.) Their fields are in `docs/FORMAT.md`, section 9. A type the file has no records of gives no output.

### get

`get <file> <id>`

One record as JSON. A deleted record is shown too, with `"deleted": true`. The workspace record has the id `ws`.

```
$ node tools/planfile.mjs get site.html c_0my11a9foiyuen
{
  "id": "c_0my11a9foiyuen",
  "type": "card",
  "due": "2026-12-31",
  "labels": [
    "t_bug"
  ],
  "list": "l_todo",
  "num": 1,
  "pos": "a0",
  "title": "Fix login",
  "c": "0my11a9fo00l8zc"
}
```

`c` is the stamp of the record's creation and `fu` (when present) holds the stamps of fields written later. You never write either; see [What a write does to the file](#what-a-write-does-to-the-file).

### apply

`apply <file> --ops <json | @path | -> [--json]`

Runs a list of operations as **one transaction**. If any operation fails, nothing is changed and the file is not touched. The operations are a JSON array, given inline, in a file (`@path`), or on standard input (`-`). Their format is described under [Operations for apply](#operations-for-apply).

It prints the ids of the records it created, one per line, in the order of the operations:

```
$ node tools/planfile.mjs apply site.html --ops '[
  {"op":"create","type":"board","id":"b_site","fields":{"name":"Sprint board"}},
  {"op":"create","type":"list","id":"l_todo","fields":{"board":"b_site","name":"To do"}},
  {"op":"create","type":"list","id":"l_done","fields":{"board":"b_site","name":"Done"}},
  {"op":"create","type":"label","id":"t_bug","fields":{"name":"bug","color":"red"}},
  {"op":"create","type":"card","fields":{"list":"l_todo","title":"Fix login","labels":["t_bug"],"due":"2026-12-31"}},
  {"op":"create","type":"card","fields":{"list":"l_todo","title":"Write docs"}}
]'
b_site
l_todo
l_done
t_bug
c_0my11a9foiyuen
c_0my11a9fojq5in
```

With `--json` it prints one JSON array with an entry `{ op, id }` for every operation, created or not. Here the operations come from a file:

```
$ node tools/planfile.mjs apply site.html --ops @ops.json --json
[{"op":"create","id":"k_0my11a9l01nptk"},{"op":"create","id":"k_patch"},{"op":"update","id":"c_0my11a9foiyuen"},{"op":"move","id":"c_0my11a9fojq5in"}]
```

where `ops.json` holds:

```json
[
  { "op": "create", "type": "check", "fields": { "card": "c_0my11a9foiyuen", "text": "Reproduce the bug" } },
  { "op": "create", "type": "check", "id": "k_patch", "fields": { "card": "c_0my11a9foiyuen", "text": "Write the patch" } },
  { "op": "update", "id": "c_0my11a9foiyuen", "fields": { "desc": "Users are logged out after one minute.", "estimate": 3 } },
  { "op": "move", "id": "c_0my11a9fojq5in", "parent": "l_done" }
]
```

And from standard input (an update prints nothing):

```
$ echo '[{"op":"update","id":"k_0my11a9l01nptk","fields":{"done":true}},{"op":"update","id":"c_0my11a9fojq5in","fields":{"done":true}}]' | node tools/planfile.mjs apply site.html --ops -
```

A failing operation aborts everything. The message names the operation by its index in the array:

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"create","type":"card","fields":{"list":"l_todo","title":"Never written"}},{"op":"update","id":"c_missing","fields":{"title":"x"}}]'
planfile: ops[1] (update c_missing): no live record has the id c_missing (E_NOT_FOUND)

$ node tools/planfile.mjs apply site.html --ops '[{"op":"update","id":"t_bug","fields":{"color":"mauve"}}]'
planfile: ops[0] (update t_bug): label.color: not one of green, yellow, orange, red, purple, blue, teal, pink, gray (E_VALIDATION)
```

After both of these the file is byte for byte what it was; the card "Never written" does not exist.

An `apply` whose operations change nothing (an update to the value a field already has, an empty array) does not rewrite the file.

### export

`export <file> --json | --md`

`--md` prints a Markdown outline: boards, their lists, their cards with number, title, done mark, due date and labels, and each card's checklist items. Archived and deleted things are left out.

```
$ node tools/planfile.mjs export site.html --md
# Website redesign

## Sprint board

### To do

- [x] #2 Write docs
- [ ] #1 Fix login (due 2026-12-31; labels: bug)
  - [x] Reproduce the bug
  - [ ] Write the patch

### Done
```

`--json` prints the whole data object, pretty-printed: the header keys, then `records` (every record, tombstones included, in file order), then `quarantine`.

```
$ node tools/planfile.mjs export site.html --json
{
  "format": "planfile",
  "schema": 1,
  "docId": "w_0my11a9ciqhqrv",
  "rev": 8,
  "savedAt": "2026-12-24T04:00:34.636Z",
  "savedBy": "f8ji",
  "hlc": "0my11a9u400f8ji",
  "records": [
    {
      "id": "ws",
      "type": "workspace",
      "cardSeq": 2,
      "name": "Website redesign",
      "c": "000000000000bld",
      "fu": {
        "cardSeq": "0my11a9fo00l8zc",
        "name": "0my11a9ci00fpvy"
      }
    },
    … eight more records, left out here …
  ],
  "quarantine": []
}
```

### merge

`merge <ours> <theirs> [-o <out>]`

Merges two copies of the same workspace, for example the conflict copy a file-sync tool left behind. Every record of both sides is kept; for a field changed on both sides the later write wins. Two cards that were given the same number while the copies were apart are renumbered (the earlier card keeps the number). The result is written into `<ours>`, or into `<out>` when `-o` is given. `<theirs>` is never written. The app in the result is the one in `<ours>`.

Here `laptop.html` is a copy of `site.html`; a card was then added to each, and a due date was set on the laptop:

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"create","type":"card","id":"c_desk","fields":{"list":"l_todo","title":"Added on the desktop"}}]'
c_desk

$ node tools/planfile.mjs apply laptop.html --ops '[{"op":"create","type":"card","id":"c_lap","fields":{"list":"l_todo","title":"Added on the laptop"}},{"op":"update","id":"c_0my11a9fojq5in","fields":{"due":"2027-01-15"}}]'
c_lap

$ node tools/planfile.mjs merge site.html laptop.html
merged into site.html: 1 record added from theirs, 1 field taken from theirs, 1 card number repaired
```

Both new cards had been given the number 3; `c_lap` is now 4. When `<ours>` already holds everything, nothing is written:

```
$ node tools/planfile.mjs merge site.html laptop.html
nothing to merge: site.html already holds everything in laptop.html
```

The two files must be copies of one workspace (the same `docId`); otherwise the command fails with `E_DIFFERENT_DOC`. A file whose `docId` is still `null` (a freshly built file that was never changed) takes the other side's.

`merge` does not treat anything as deleted because it is missing from one side, and it does not stamp hand edits: it has no common ancestor to compare with. For that, see `git-merge`.

### git-merge

`git-merge <base> <ours> <theirs>`

A merge driver for git. It takes the three versions git hands a driver: the common ancestor, the current branch's file, and the other branch's file. It writes the result into `<ours>` and exits 0. All three are complete HTML files.

For each side it decides how that side was changed, by comparing its header with the base's:

- **The header is identical to the base's:** the side was edited by hand. Values that differ from the base are stamped as new, records without stamps are stamped, and a record that is in the base but no longer in that side is deleted.
- **The header differs:** a Planfile writer (the app, this tool) saved that side and stamped its own changes. The side is taken as it is, and nothing missing from it counts as deleted.

Then the two sides are merged and card numbers are repaired. If only one side replaced the app in the file since the base, the result has that side's app.

Set it up once per repository:

```
git config merge.planfile.name "Planfile workspace merge"
git config merge.planfile.driver "node /absolute/path/to/tools/planfile.mjs git-merge %O %A %B"
echo "*.html merge=planfile" >> .gitattributes
```

It can also be run by hand. Below, `base.html` is the common ancestor. `site.html` is that file after three edits in a text editor (a card's title changed, the line of card `c_lap` removed, a new card `c_byhand` typed in without stamps). `theirs.html` is the ancestor after one `apply`:

```
$ node tools/planfile.mjs apply theirs.html --ops '[{"op":"create","type":"card","id":"c_remote","fields":{"list":"l_done","title":"Made on another branch"}}]'
c_remote

$ node tools/planfile.mjs git-merge base.html site.html theirs.html
merged into site.html: 1 record added from theirs, 1 field taken from theirs, 0 card numbers repaired

$ node tools/planfile.mjs list site.html --type card --deleted --json
[
{"id":"c_0my11a9fojq5in","type":"card","done":true,"due":"2027-01-15","list":"l_todo","num":2,"pos":"Zz","title":"Write docs","c":"0my11a9fo00l8zc","fu":{"done":"0my11a9m400h80h","due":"0my11aa55002zce","list":"0my11a9nc00l1od","pos":"0my11a9nc00l1od"}},
{"id":"c_0my11a9foiyuen","type":"card","desc":"Users are logged out after one minute.","due":"2026-12-31","labels":["t_bug"],"list":"l_todo","num":1,"pos":"a0","title":"Fix login","c":"0my11a9fo00l8zc","fu":{"deleted":"0my11a9u400f8ji","desc":"0my11a9l1006w89","estimate":"0my11a9pj008je0"}},
{"id":"c_byhand","type":"card","list":"l_done","pos":"a0","title":"Typed into the file","c":"0my11aaed000ext"},
{"id":"c_remote","type":"card","list":"l_done","num":5,"pos":"a0","title":"Made on another branch","c":"0my11aad600wdjt"},
{"id":"c_desk","type":"card","list":"l_todo","num":3,"pos":"a1","title":"Added on the desktop (edited by hand)","c":"0my11aa4100kp6d","fu":{"title":"0my11aaed000ext"}},
{"id":"c_lap","type":"card","deleted":true,"list":"l_todo","num":4,"pos":"a1","title":"Added on the laptop","c":"0my11aa55002zce","fu":{"deleted":"0my11aaed000ext","num":"0my11aa6f0065pw"}}
]
```

The hand edits were given stamps that end in `0ext`: the new title of `c_desk`, the deletion of `c_lap`, and the creation of `c_byhand`. The card from the other branch, `c_remote`, is there as well.

When the driver fails (a file is not a Planfile file, the two sides are different workspaces, a side has a newer schema than this tool) it exits 1 and leaves `<ours>` untouched, which git reports as a conflict. An empty `<base>` (the file was added on both branches) is accepted: the two sides are then merged as they are.

### update-app

`update-app <file> --from <html> [--force]`

Replaces the app in a workspace file with the app of another Planfile file and keeps the data. The data text is kept character for character, header included, and so is the title. Use it to move a workspace to a newer build.

```
$ node tools/planfile.mjs update-app site.html --from dist/planfile.html
site.html already has the app build 0.1.0+afe4c38f9b44

$ node tools/planfile.mjs update-app site.html --from dist/planfile-next.html
replaced the app in site.html: build 0.1.0+afe4c38f9b44 → 9999.0.0+0ee8cd06238a (app schema 2)
```

(`dist/planfile-next.html` is the test-only variant this repository builds with `node tools/build.mjs --test-next`; it stands in for a newer release here.)

- The new app must understand the data's schema. An app whose schema is older than the data's is refused with `E_NEWER_SCHEMA`, with or without `--force`.
- When the new app has a newer schema than the data, the data is left as it is. The app migrates it the next time it opens the file.
- An older build is refused unless `--force` is given:

```
$ node tools/planfile.mjs update-app site.html --from dist/planfile.html
planfile: dist/planfile.html: the source build 0.1.0+afe4c38f9b44 is older than 9999.0.0+0ee8cd06238a (use --force to install it anyway) (E_OLDER_BUILD)

$ node tools/planfile.mjs update-app site.html --from dist/planfile.html --force
replaced the app in site.html: build 9999.0.0+0ee8cd06238a → 0.1.0+afe4c38f9b44 (app schema 1)
```

An app that has the file open notices that the app code changed and suggests a reload.

## Operations for apply

`--ops` takes a JSON array. Each element is one operation:

| Operation | Does |
| --- | --- |
| `{ "op": "create", "type": T, "fields": {…}, "id": ID }` | Creates a record of type T. `id` is optional. |
| `{ "op": "update", "id": ID, "fields": {…} }` | Sets the given fields. A field set to `null` is cleared. |
| `{ "op": "remove", "id": ID }` | Deletes the record and what it contains. |
| `{ "op": "restore", "id": ID }` | Brings a deleted record back, with what was deleted along with it. |
| `{ "op": "move", "id": ID, "parent": P, "before": S }` | Moves an ordered record. `parent`, `before` and `after` are each optional. |

### Ids

A record created without `id` gets one from the engine (`c_0my11a9foiyuen`), which `apply` prints. To refer to a new record in a later operation of the same array, give it an id yourself: any string of 1 to 40 characters from `A-Z a-z 0-9 _ -` that no other record in the file has. The examples do this for the board and the lists (`b_site`, `l_todo`). An id that is already taken fails with `E_EXISTS`.

### create

`fields` holds the new record's fields. The types and their fields are listed in `docs/FORMAT.md`, section 9. The ones you will use most:

| Type | Fields (required ones first) |
| --- | --- |
| `board` | `name`, `desc`, `hideTicks`, `archived` |
| `list` | `board` (required: a board's id), `name`, `wip`, `doneRule`, `archived` |
| `card` | `list` and `title` (both required), `desc`, `labels` (label ids), `due`, `start`, `done`, `doneAt`, `estimate`, `archived` |
| `check` | `card` (required: a card's id), `text`, `done` |
| `label` | `name`, `color` |

- A missing required field fails with `E_REQUIRED`. A reference to a record that does not exist, is deleted, or has another type fails with `E_REF`.
- Dates are `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. `doneAt` and `archivedAt` are UTC instants such as `2026-12-24T04:00:00Z`.
- A new ordered record goes after its siblings unless you give `pos` (rarely useful; move it afterwards instead).
- A new card gets the next card number (`num`) by itself.
- Fields the engine does not know are accepted and kept, as long as their names look like field names (`[a-z][A-Za-z0-9]*`, at most 32 characters).

```json
[
  { "op": "create", "type": "board", "id": "b_site", "fields": { "name": "Sprint board" } },
  { "op": "create", "type": "list", "id": "l_todo", "fields": { "board": "b_site", "name": "To do" } },
  { "op": "create", "type": "card", "fields": { "list": "l_todo", "title": "Fix login", "due": "2026-12-31" } }
]
```

### update

Sets fields of a live record. Fields you do not name are left alone. `null` clears a field:

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"update","id":"c_0my11a9foiyuen","fields":{"estimate":null}}]'
```

Checking a checklist item, or marking a card done, is an update of `done`:

```json
[{ "op": "update", "id": "k_0my11a9l01nptk", "fields": { "done": true } }]
```

Renaming the workspace is an update of the record `ws`: `{ "op": "update", "id": "ws", "fields": { "name": "New name" } }`. The file's `<title>` follows.

`deleted` cannot be set through `update`; use `remove` and `restore`. Setting `labels` replaces the whole set.

### move

Moves a board, list, card, checklist item or view.

- `parent`: the id of the new container (a list for a card, a board for a list or a view, a card for a checklist item). Boards have no container.
- `before`: the id of a sibling; the record is placed immediately before it. `after`: the record is placed immediately after that sibling. Give one of the two or neither. With neither, the record goes to the end of the container.
- Without `parent`, the record goes into the container of the `before` or `after` sibling, or stays in its own container when neither is given. With `parent`, the sibling must be in that container.

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"move","id":"c_0my11a9fojq5in","parent":"l_todo","before":"c_0my11a9foiyuen"}]'

$ node tools/planfile.mjs list site.html --type card --where list=l_todo
c_0my11a9fojq5in	Write docs
c_0my11a9foiyuen	Fix login
```

### remove and restore

`remove` deletes a record together with what it contains: a card with its checklist items, comments and links; a list with its cards; a board with its lists and views. Nothing is erased from the file. The records stay, marked `"deleted": true`, so that the deletion reaches other copies of the workspace; the app removes them for good after 90 days.

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"remove","id":"c_0my11a9foiyuen"}]'

$ node tools/planfile.mjs list site.html --type card
c_0my11a9fojq5in	Write docs

$ node tools/planfile.mjs list site.html --type card --deleted
c_0my11a9fojq5in	Write docs
c_0my11a9foiyuen	Fix login
```

`restore` brings the record back, together with the records under it that were deleted by the same `remove`:

```
$ node tools/planfile.mjs apply site.html --ops '[{"op":"restore","id":"c_0my11a9foiyuen"}]'

$ node tools/planfile.mjs list site.html --type check
k_0my11a9l01nptk	Reproduce the bug
k_patch	Write the patch
```

The workspace record `ws` cannot be removed.

## What a write does to the file

Every command that writes (`new`, `apply`, `merge`, `git-merge`) does the same things:

- **Stamps.** Each record it creates gets a creation stamp `c`, and each field it changes on an existing record gets a stamp in that record's `fu`. All operations of one `apply` carry one stamp. Stamps are what make two copies of a workspace merge field by field; you never write them yourself.
- **Header.** `rev` goes up by one, and `savedAt`, `savedBy` (a random id for this run of the tool) and `hlc` (the highest stamp in the file) are set. The changed header is how an app that has the file open knows that a Planfile writer saved it, and that it should merge rather than treat differences as hand edits.
- **Nothing else changes.** Every byte of the file outside the data block and the title is left as it was. The data is written in the canonical layout, one record per line.
- **Atomic.** The new text is written to `<file>.<pid>.tmp` beside the file, and that file is then renamed over the original. A reader sees the old file or the new one, never a part. On any failure the temporary file is removed and the original is untouched.
- **No change, no write.** When the content would be the same, the file is not rewritten.
- **Loading repairs are written too.** If the file needed a repair when it was read (a hand-written record without stamps, a numeric string where a number belongs, an entry that had to go to quarantine), the next `apply` writes that as well, even with an empty array of operations.

`update-app` is the exception: it swaps the app and writes the data text back unchanged, header included.

An app that has the file open (linked) checks it about once a second while its tab is visible, and again when its window gets the focus. A change made with this tool appears in that app within about a second, merged with whatever the app has not saved yet.

## Exit codes and errors

| Exit code | Meaning |
| --- | --- |
| 0 | Success. |
| 1 | The command failed. The target file is as it was, and no temporary file is left. `validate` also exits 1 when it found problems. |
| 2 | The command line is wrong: unknown command, unknown option, missing argument. |

Every failure prints exactly one line on standard error, `planfile: <message> (<code>)`, and nothing on standard output.

The one exception is `validate` on a file that loads but has problems: it lists them on standard output, and its line on standard error is the summary `planfile: <file>: N problems (…)`, which carries no error code.

```
$ node tools/planfile.mjs frobnicate site.html
planfile: unknown command "frobnicate" (try --help) (E_USAGE)

$ node tools/planfile.mjs get nowhere.html ws
planfile: cannot read nowhere.html: no such file or directory (ENOENT)
```

| Code | Meaning |
| --- | --- |
| `E_USAGE` | The command line is wrong (exit code 2). |
| `E_NOT_PLANFILE` | The file has no data block, or the block is not valid Planfile JSON, or the file is not UTF-8. For `update-app` and `new`, also a `--from` file that spells the data block's marker more than once: no file Planfile wrote does. |
| `E_NEWER_SCHEMA` | The data's schema is newer than this tool: use a newer tool. For `update-app`: the data is newer than the app being installed. For a writing command on older data: the tool migrated the data, but the app in the file is too old to read the result; run `update-app` first. |
| `E_VALIDATION` | A value is not valid for its field, an operation is malformed, or `--ops` is not a JSON array. |
| `E_NOT_FOUND` | No live record has that id, or nothing has that name. |
| `E_CONFLICT` | Something else saved the file while the command ran, such as the app. Nothing was written; run the command again. |
| `E_NO_APP` | `new` in Node: there is no built file to take the app from. |
| `E_REQUIRED` | A required field is missing from a new record, or an update tries to clear one. |
| `E_REF` | A reference names no live record of the right type. |
| `E_EXISTS` | The id is already used; or, for `new`, the output file already exists. |
| `E_DIFFERENT_DOC` | The two files are different workspaces. |
| `E_OLDER_BUILD` | `update-app` was given an older build without `--force`. |
| `E_MIGRATION` | The data's schema is older than this tool's and no migration is registered for it. |
| `E_SERIALIZE` | The tool's own check of the text it was about to write failed. Nothing was written. This is a bug in the tool; please report it. |
| `E_SERVER_DOWN` | `self-update`: GitHub cannot be reached, or its answer is of no use. |
| `E_BAD_DOWNLOAD` | `self-update`: what came is not what the release states, or does not run here. The old program stays. |
| `E_NO_CURL` | `self-update`: the system has no `curl`. |
| `ENOENT`, `EACCES`, `EISDIR`, … | The operating system refused to read or write a file. |

## Editing the file by hand

The data is plain JSON inside the element `<script type="application/planfile+json" id="planfile-data">`, one record per line. You may edit it with any editor. The engine is built to accept that, but a hand edit carries no stamps, and what the engine can conclude from an unstamped change depends on who looks at the file next. The rules below keep you on the safe side.

### What you may change

- **The value of an ordinary field**: `name`, `title`, `desc`, `text`, `due`, `start`, `done`, `estimate`, `labels`, `color`, `archived`, `wip`, and so on. Keep the kind of the value (`docs/FORMAT.md`, section 8): a title is a string, `done` is `true` or `false`, `due` is `"YYYY-MM-DD"`, `labels` is a list of label ids. A value of the wrong kind sends the whole record to quarantine.
- **A record's container**, to move it: a card's `list`, a list's `board`, a checklist item's `card`. The new value must be the id of a live record of the right type, or the record becomes an orphan.
- **`"deleted":true`**, added to a record to delete it.
- **New records.** Add a line such as `{"id":"c_review","type":"card","list":"l_todo","title":"Review the draft"}`. The `id` must be unique in the file and match `[A-Za-z0-9_-]{1,40}`. **A new record may omit `c` and `pos`**: it is given a stamp, and a position after its siblings, the next time the file is loaded. Leave `num` out as well; a card you write by hand simply has no number.

### What to leave alone

- **The stamps: `c` and `fu`**, but for the one entry described under [Changing a value while no app has the file open](#changing-a-value-while-no-app-has-the-file-open). A stamp that is wrong makes a field win or lose merges for no reason. A new record has none; a changed value keeps the old ones.
- **The header**: the first line of the data, with `format`, `schema`, `docId`, `rev`, `savedAt`, `savedBy` and `hlc`. An untouched header is exactly how an app recognises a hand edit (see the next section). Changing `docId` makes the file a different workspace.
- **`id` and `type`** of an existing record. A changed id is a different record; everything that referred to the old one is orphaned.
- **The counters**: `num` on cards and `cardSeq` on the workspace record. `cardSeq` never goes down: a lower value written by hand is overruled by any other copy.
- **The `quarantine` list**, unless you are repairing an entry (see below).
- **Everything outside the data block.**

Keep the data valid JSON. Every record line but the last ends with a comma; the last one must not. Inside a value, write `<` as `\u003c`: a value that contains `</script>` cuts the data block short.

### How a hand edit takes effect

- **An app has the file open (linked).** It notices the change within about a second (it checks once a second while its tab is visible, and when its window gets the focus). Because the header is the one it last wrote, it knows the change was made by hand on top of the data it knows. It gives every changed value a fresh stamp, gives new records their stamps, treats a record whose line is gone as deleted, and saves the file again, now with stamps and a new header. A hand edit made this way wins over an unsaved change to the same field in the app.
- **No app has the file open.** The file simply holds your values. The next app or tool that loads it reads them as they are and fills in the missing stamps of new records. Changed values keep their old stamps.
- **The file is in git and merged with the [git-merge](#git-merge) driver.** A side whose header equals the common ancestor's is treated like the first case: its hand edits are stamped and its removed lines become deletions.

### Changing a value while no app has the file open

A changed value that keeps its old stamp can lose against another copy (a second device, a storage, a backup that is merged later). To make it win, say when it was changed: put an entry for the field into the record's `fu` object, and make the object if there is none.

```
{"id":"c_docs","type":"card","list":"l_todo","title":"Write the docs","c":"…","fu":{"title":"0my11a9ci00zzzz"}}
```

The stamp is the first 11 characters of the header's `hlc` followed by `zzzz`. It is later than every change this file has seen, and earlier than every change made in it from now on. The same goes for `"deleted":true` (`"fu":{"deleted":"…"}`) and for a field cleared with `null`. The note at the top of every file describes this way, and `tests/unit/m17-guide.test.mjs` tries each of these edits.

### Deleting a record by removing its line

Removing a record's line deletes the record, in the two situations where something can compare the file with what it was before: an app that has the file open and sees it with an untouched header, and the `git-merge` driver on a side with the ancestor's header. In both, the missing record becomes a proper tombstone that every other copy will honour.

**It is not honoured when:**

- **Something saved the file between your edit and an app seeing it.** Running `apply` (or any writing command) after the hand edit changes the header. An app that then looks at the file takes it for another writer's save, merges it with what it has in memory, and the record comes back. The same happens when the edited file reaches another device through a sync tool together with someone else's save.
- **No app had the file open, and other copies of the workspace exist.** The line is gone from this copy, but nothing records that it was deleted. A copy on another device, a draft in a browser, or the other side of a plain `merge` still holds the record and brings it back.
- **The line was broken rather than removed.** A record whose line was damaged so that it goes to quarantine is not deleted. It stays live in an app that has the file open, and the broken line waits in quarantine.

**The reliable ways to delete** are the `remove` operation of `apply`, or adding `"deleted":true` to the record by hand. Both leave a tombstone.

When you do remove a record's line, remove the lines of what it contains as well (a card's checklist items, a list's cards). Otherwise those become orphans and `validate` reports them. `remove` does this for you.

### Removing a field

Deleting a key from a record (say `"due":"2026-12-31",`) clears the field only where a hand edit is recognised as one: in an app that has the file open and sees an untouched header, or through `git-merge` on a side with the ancestor's header. Everywhere else the removal has no stamp, and a copy that still holds the value brings it back.

**The reliable way to clear a field** is an update that sets it to `null`:

```
node tools/planfile.mjs apply site.html --ops '[{"op":"update","id":"<id>","fields":{"due":null}}]'
```

### Do not mix hand edits and the tool

Between a hand edit and the moment an app (or `git-merge`) has taken it in, do not run a writing command on the file. The tool has nothing to compare the file with, so it cannot tell which values you changed. It keeps the values it finds, but:

- it stamps only records that have no `c` at all;
- a value you changed keeps its old stamp, so against another copy that still holds the old value the two are tied. A tie is decided by comparing the two values as text, not by which one is newer, so your edit may lose;
- a field or a line you removed counts for nothing, as described above.

`validate`, `info`, `list`, `get` and `export` never write and are always safe.

If you want to be sure, do not edit by hand at all: every change above can be made with `apply`.

### Repairing a quarantined record

`validate` shows which entries are in quarantine and why. To repair one, correct the entry and move it from the `quarantine` list back into `records`. Do this with every app that has the file open closed: an app that still holds the entry in memory puts it back into quarantine when it merges. Other copies of the workspace keep their own quarantine entry until they are repaired too.

### Always run validate afterwards

```
$ node tools/planfile.mjs validate site.html
ok: 11 records, nothing in quarantine, no orphans
```

It exits 0 when the file loads and has no problems, and it never writes. A record you typed in is shown by `get` and `list --json` the way the engine will complete it, with the `c` and `pos` it is about to receive (the `c` differs from run to run until something writes the file):

```
$ node tools/planfile.mjs get site.html c_byhand
{
  "id": "c_byhand",
  "type": "card",
  "list": "l_done",
  "pos": "a0",
  "title": "Typed into the file",
  "c": "0my11aac0000ext"
}
```

If the JSON no longer parses, `validate` fails with `E_NOT_PLANFILE` and says where:

```
planfile: site.html: the data block is not valid JSON: Expected ',' or '}' after property value in JSON at position 337 (line 4 column 29) (E_NOT_PLANFILE)
```

Fix that first. An app that has the file open and finds the data block unreadable retries for ten seconds and then reports a conflict.
