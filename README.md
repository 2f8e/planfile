# Planfile

Planfile is a project-management app that lives in one HTML file. The file holds the app and the data. Opening it in a browser shows the workspace; in Chrome or Edge the app writes changes back into the same file as you work, through the File System Access API. There is no server, no account and no install. To use a workspace on two devices, let an ordinary file-sync tool carry the file: when the file changes underneath a running app, the app merges instead of overwriting.

**What is in this repository now.** The engine, and a plain workbench screen that exercises it. The product interface (boards with drag and drop, a card dialog, filters) is not here yet; it will be built on the API described in `docs/API.md`. The engine is:

- the file format, and a build that produces the single HTML file;
- a record store with transactions, change events and undo;
- a merge, field by field, so that two copies of a workspace can be combined without losing work;
- file persistence: linking to the file on disk, safe saves, noticing outside changes, drafts when saving is not possible, snapshots;
- boot, schema migrations, and replacing the app code in an existing file;
- a command-line tool that reads and changes workspace files, for scripts and coding agents;
- the workbench and the test suite.

Version 0.1.0, schema 1. Plain JavaScript, no runtime dependencies, no framework. The build, the unit tests and the command-line tool need only Node (developed with Node 24); the browser tests also need Playwright, see below.

## Build

```sh
node tools/build.mjs            # writes dist/planfile.html
node tools/build.mjs --check    # builds twice, compares, checks the module rules and the size limit; writes nothing
```

The build is deterministic: the same sources give the same bytes, and the build id (`<version>+<12 hex digits>`) is a hash of the app code. Two more options: `--test-next` builds a pretend newer app (version 99.0.0, schema 2) that the tests use for migration and update, and `--into <file>` replaces the app in an existing workspace file and keeps its data.

## Try it

1. Build.
2. Open `dist/planfile.html` in Chrome or Edge. On Windows with the repository inside WSL, copy the file to a Windows drive first: a file under `\\wsl.localhost\…` cannot be linked.
3. Click **Link file**, choose the file you just opened, and let the browser save changes to it when it asks. From then on every change is saved into it. (If you refuse, the status line says `needs-permission`, and **Reconnect** asks again.) Every build, and every test run, replaces `dist/planfile.html`: copy the file somewhere else before you put work into it.
4. Add a board, a list and a few cards with the `+` buttons, reload the page, and the data is there.

The same file can be opened in a text editor or changed with the command-line tool while the app has it open; the app picks the change up within about a second.

## Test

```sh
node tools/test.mjs                 # builds, then runs every test file
node tools/test.mjs tests/unit      # only the files whose path contains this text
node tools/test.mjs --upto 4        # only the files of milestones 0 to 4
node tools/test.mjs --list          # print the matching files and stop
```

Each test file is a standalone Node script that prints one `ok` or `FAIL` line per assertion. The runner prints a summary and the folder that holds the full logs. Other options: `--jobs n`, `--timeout s`, `--no-build`.

Exit codes: 0 all passed, 1 failures, 2 wrong usage, 3 not ready (the build failed, or `playwright-core` or Chromium is missing; the message says which and how to fix it).

The unit tests need only Node. The browser tests run the built file in Chromium through `playwright-core`, which is not a dependency of this repository. Install it once, outside the repository:

```sh
mkdir -p ~/planfile-pw && cd ~/planfile-pw && npm init -y && npm i playwright-core
npx playwright-core install chromium    # only when the runner says Chromium is missing
```

The runner looks for `playwright-core` in `PLANFILE_PLAYWRIGHT` (a `playwright-core` folder, or a `node_modules` folder that contains it), then in each entry of `NODE_PATH`, then in `~/planfile-pw/node_modules`. `PLANFILE_CHROMIUM` names another browser binary to use.

The browser's own file picker cannot be driven by a script. `docs/MANUAL-TEST.md` is the checklist a person runs in real Chrome or Edge.

## Command-line tool

```sh
node tools/planfile.mjs new plan.html --name "My plan"     # a new workspace file, with the app from dist/planfile.html
node tools/planfile.mjs apply plan.html --ops '[{"op":"create","type":"board","fields":{"name":"Sprint"}}]'
node tools/planfile.mjs info plan.html                     # header, app build, record counts, problems
```

The other commands are `validate`, `list`, `get`, `merge`, `git-merge`, `update-app` and `export`. `docs/AGENTS.md` describes all of them, and how to edit a workspace file by hand safely.

## Repository layout

```text
package.json           "type": "module", no dependencies; scripts: build, test
LICENSE                the MIT licence
src/core/              pure logic, runs in Node and in the browser: stamps, ids, ordering keys, the registry
                       of record types, the file format, loading, the store, merge, migrations
src/platform/          browser APIs: the file engine, drafts, snapshots, remembered file handles
src/app/               boot (main.js) and the workbench (workbench.js)
src/css/               styles, joined in the order given by order.txt
tools/build.mjs        the build
tools/test.mjs         the test runner
tools/planfile.mjs     the command-line tool
tests/unit/            Node tests of src/core, the build and the command-line tool
tests/browser/         Playwright tests of the built file
tests/lib/             assertion helper, test server, browser harness, fake file handle, fixtures
docs/                  the documents below
dist/                  build output, not committed
```

## Documents

| Document | What it is |
| --- | --- |
| `docs/FORMAT.md` | The file format: the data block, records, stamps, ordering keys, how copies merge. With a full example file. |
| `docs/API.md` | The engine API, `window.planfile`: the store, the file engine, events, error codes. What an interface builds on. |
| `docs/AGENTS.md` | Changing a workspace from outside the app: the command-line tool, and editing by hand. |
| `docs/MANUAL-TEST.md` | The checklist for real Chrome or Edge on Windows. |
| `docs/DECISIONS.md` | Choices made where the specification was silent, and where the build departs from it. |
| `docs/SPEC.md` | The specification the engine was built from. Its rule numbers (F1, S6, W5 and so on) are used throughout the code and the other documents. |
| `docs/INTERNALS.md` | The contracts between the modules, for people working on the code. |
| `docs/PROGRESS.md` | The milestone checklist. |

## Browser support

Chrome and Edge on desktop save in place. Other browsers can open a workspace, edit into a draft, and download a copy.

Saving in place needs the File System Access API (`showOpenFilePicker` and writable file handles), which only those two have. In any other browser the workbench says so, keeps unsaved changes as a draft in the browser's storage, and offers **Download copy**.

## Known risks

- **Browser storage on `file://`.** Chrome shares IndexedDB and `localStorage` among all local files, and other browsers differ. Drafts, snapshots and remembered file handles are therefore best effort: the app works without them and says so when storage is unavailable. The workspace file itself is the only place that counts.
- **Clock skew.** Conflicts are decided by time stamps. A device whose clock runs far ahead wins every conflict until the others catch up. The app reports a stamp more than a day ahead; nothing prevents it.
- **Outside writers.** The app checks the file immediately before every write, which narrows the window for a collision with another program but cannot close it. A change is noticed through the file's modified time and size, so a same-size edit on a file system with coarse time stamps can go unseen until the next change.
- **Deleting and reverting from outside.** Removing a record's line by hand deletes the record only when nothing else saved in between; `"deleted": true` or the command-line tool is the reliable way. Putting an older copy of the file in place while a tab has it open does not stick: the tab merges and saves its newer state back.
- **Deleted records are forgotten after 90 days.** A copy of the workspace that stayed offline longer than that can bring a deleted record back when it is merged.

`docs/SPEC.md` section 19 has the full list.

## Licence

MIT: see [LICENSE](LICENSE).

The design follows [offidia](https://github.com/cr545l/offidia) (MIT), a note-taking app built the same way: one HTML file that holds the app and its data and writes itself back to disk. Planfile reimplements that idea for projects and leaves documents to offidia.
