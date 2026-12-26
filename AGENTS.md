# Working on Planfile

For coding agents, and for people who are new to the code. Planfile is a kanban board for projects in one HTML file that saves into itself. It works offline and has no server of its own.

To change a *workspace* (somebody's boards and cards) and not the code, read `docs/AGENTS.md` instead.

## Commands

```sh
node tools/build.mjs            # writes dist/planfile.html
node tools/build.mjs --check    # builds twice, checks the module rules and the 2 MB limit; writes nothing
node tools/build.mjs --cli      # the command-line tool as one script, for tools/native
node tools/test.mjs m13         # builds, then runs the test files whose path contains this text
node tools/test.mjs             # builds, then runs everything
node tests/unit/m1-clock.test.mjs    # one file alone, against the last build
```

- Browser tests need `playwright-core`, kept outside the repository (README, "Test").
- Browser tests run the files in `dist/`. After changing `src/`, build both `node tools/build.mjs` and `node tools/build.mjs --test-next` before running a test file by hand; the runner does it for you.
- The full run takes several minutes and holds the app to time limits, so run nothing heavy beside it. Run it on a copy of the repository when work goes on meanwhile: every build replaces `dist/`.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/core/` | records, stamps, merge, the file format, migrations. Pure: runs in Node and in the browser |
| `src/platform/` | saving to a file, WebDAV, S3, Nextcloud, Dropbox, Google Drive; drafts, snapshots, updates |
| `src/app/board/` | the board: one module per part of the interface, and the `actions-*.js` that write |
| `src/css/` | styles, joined in the order of `order.txt` |
| `src/cli/` | what the command-line tool does; written under the same module rules |
| `tools/planfile.mjs`, `tools/native/` | the tool in Node, and as one program for each system (DECISIONS 60) |
| `tests/unit/`, `tests/browser/` | named `m<milestone>-<topic>.test.mjs`; stand-ins for servers are in `tests/lib/` |

## Read before you change

- **Anything:** `docs/DECISIONS.md`, by searching it for the topic. It says why things are as they are, and much that looks odd is deliberate.
- **`src/core`, `src/platform`:** `docs/INTERNALS.md` (contracts between modules) and the rules of `docs/SPEC.md` that the code names (F1, S6, G9 and so on). Where the two differ from DECISIONS, DECISIONS is newer.
- **The board:** `docs/BOARD.md`, "Rules for every board module".
- **The engine's public surface:** `docs/API.md`. **The file format:** `docs/FORMAT.md`.

Parts of `INTERNALS.md` and `BOARD.md` speak of owners, rounds and a coordinator. That is how the first version was built, by several agents at once. The rules about the code still hold; the hand-in procedures matter only if work is split that way again.

## Rules that are easy to break

- **No dependencies.** Plain JavaScript, no framework. `tools/` and `tests/` use only what Node has built in. The one exception is `tools/native`, the programs of a release.
- **Modules:** single-line named relative imports; exports are declarations; no default export, no dynamic import, no cycles. The build refuses anything else.
- **`src/core` is pure:** no browser objects, no clock, no random numbers. `now` and `rand` are passed in.
- **Never write `</script` or `<!--` in `src/`**, nor a marker of the file format (` id="planfile-…"`) as one literal.
- **No HTML strings.** Build elements with `h()` and `textContent`; text in a workspace is not to be trusted. Give `h()` and `button()` their attributes as a literal: a unit test reads the source for it.
- **Everything can change underneath the interface:** another tab, another device, the command-line tool. One action of a person is one labelled `store.tx`.
- **No `alert`, `confirm` or `prompt`.** An action can be undone rather than confirmed. Deleting a file in a storage cannot be undone, so it asks.
- **Small screens and touch:** at 320 px only the board itself may scroll sideways; what is pressed is at least 40 px high on a touch screen.
- **Keys and passwords** never go into the workspace file, a log or an error message.
- **Local and offline first, always.** The file on this computer is the main place, and everything works without a network. A storage or a server is a copy that is kept in step beside it, never instead of it; a new version of the app goes into the local file whatever is connected (DECISIONS 58).
- **Losing somebody's work is the worst thing this app can do.** A change to saving, merging, drafts or replacing the app needs a test for the case where it goes wrong.

## Tests

- A change in behaviour comes with a test, and the test is seen to fail without the change.
- Never weaken an assertion, or raise a time limit, to get green.
- A new browser test file must belong to a group in `.github/workflows/tests.yml`; `tests/unit/m11-updates.test.mjs` checks it.
- A test of speed is named `…-scale` and runs alone.
- What only a person can check (the browser's file picker, real servers) goes into `docs/MANUAL-TEST.md`.

## Documents

Keep them true in the same commit: `docs/API.md` and `docs/BOARD.md` for what modules offer, `docs/DECISIONS.md` for a choice somebody will wonder about, `README.md` for what people can do. If the interface looks different, build and run `node tools/screenshots.mjs`. Write in plain words.

## Pushing and publishing

- **Before any push, the whole suite passes locally** on exactly the commit to be pushed: `node tools/test.mjs` without other options, and `node tools/build.mjs --check`. Runs on GitHub cost money, so push once. Every branch that is pushed is tested there.
- **A push to `main` with a new version number publishes**, and people's copies then offer the update. Do it only when the maintainer has said yes to that version.
- Versions are `year.month.release` without leading zeros: `2026.12.1`, `2026.12.2`, `2027.1.1`. Never go back to a smaller one (DECISIONS 45).

To publish:

1. In `CHANGELOG.md`, write the section `## <version>` for the people who use Planfile. It becomes the text of the release. A breaking change goes into its first line.
2. Put the number into `package.json`, `src/core/version.js`, `README.md` and `docs/API.md`.
3. Build, make the screenshots, commit, and do the full local run on that commit.
4. Fast-forward `main` to it and push `main` only.
5. When the workflow is done, compare the SHA-256 of the released `planfile.html` with the local `dist/planfile.html`. They must be equal. Then run the released `planfile-linux-x64`: `version`, and `show` on a file.
