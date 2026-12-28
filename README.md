# Planfile

Planfile is a project-management app that lives in one HTML file. The file holds the app and the data. Opening it in a browser shows the workspace; in Chrome or Edge the app writes changes back into the same file as you work, through the File System Access API. There is no server, no account and no install. To use a workspace on two devices, let an ordinary file-sync tool carry the file: when the file changes underneath a running app, the app merges instead of overwriting.

![A Planfile board with five lists of cards, saved into the file relaunch.html](docs/screenshots/board.webp)

**[Download the latest version](https://github.com/2f8e/planfile/releases/latest)**: one file, `planfile.html`. Open it in Chrome or Edge. In Brave, [one setting has to be switched on first](#brave).

![The timeline: a row for each card with the time it spent in each list](docs/screenshots/timeline.webp)

| A card | Swimlanes by member, dark theme | On a phone |
| --- | --- | --- |
| <img src="docs/screenshots/card.webp" width="380" alt="An open card with labels, members, dates, a description and a checklist"> | <img src="docs/screenshots/swimlanes-dark.webp" width="400" alt="The board in the dark theme, its cards grouped by member"> | <img src="docs/screenshots/phone.webp" width="150" alt="One list of the board on a phone"> |

**[More screenshots](docs/screenshots/README.md)**: the filter, many cards at once, members, templates, the archive, connections, settings and more.

**What is in this repository now.** The engine, and the board built on it.

The board is what a person sees when the file opens: boards, lists and cards that are moved by pointer, by touch (a long press) and by keyboard alone; a card dialog with a description in Markdown, labels, a start and a due date, a checklist and comments; a filter; an archive with a clean-up age; undo and redo for every step; a sheet of keyboard shortcuts; a light and a dark theme, each in two looks, one of them with the boards at the side, and in ten more colour themes or any two colours of your own; a timeline that shows how long each card has been where it is; boards that go without a checkbox on their cards, where the list says what is done; layouts for a desktop window, a tablet and a phone. On top of that: members and who a card is assigned to, card covers, estimates with a total per list, card templates, cards that repeat, swimlanes by label or by member, and several cards selected and changed as one step. A Settings window has a tab for each area, from the theme to the places a file can be saved to. The engine's plain test bench is still there, as **Diagnostics** in Settings, "Troubleshooting". `docs/BOARD.md` is the contract the board's modules are written to.

The engine is:

- the file format, and a build that produces the single HTML file;
- a record store with transactions, change events and undo;
- a merge, field by field, so that two copies of a workspace can be combined without losing work;
- file persistence: linking to the file on disk, safe saves, noticing outside changes, drafts when saving is not possible, snapshots;
- boot, schema migrations, and replacing the app code in an existing file;
- a command-line tool that reads and changes workspace files, for scripts and coding agents;
- the workbench (the Diagnostics screen) and the test suite.

Version 2026.12.9, schema 1. Plain JavaScript, no runtime dependencies, no framework. The build, the unit tests and the command-line tool need only Node (developed with Node 24); the browser tests also need Playwright, see below.

## Build

```sh
node tools/build.mjs            # writes dist/planfile.html
node tools/build.mjs --check    # builds twice, compares, checks the module rules, says the size; writes nothing
```

The build is deterministic: the same sources give the same bytes, and the build id (`<version>+<12 hex digits>`) is a hash of the app code. Two more options: `--test-next` builds a pretend newer app (version 9999.0.0, schema 2) that the tests use for migration and update, and `--into <file>` replaces the app in an existing workspace file and keeps its data.

## Try it

1. Build.
2. Open `dist/planfile.html` in Chrome or Edge. On Windows with the repository inside WSL, copy the file to a Windows drive first: a file under `\\wsl.localhost\…` cannot be linked.
3. Click **Connect file** in the bar under the top of the page, choose the file you just opened, and let the browser save changes to it when it asks. From then on every change is saved into it, and the chip in the top bar says so. (If you refuse, the chip says **Saving paused**, and its menu has **Allow saving into** the file.) Every build, and every test run, replaces `dist/planfile.html`: copy the file somewhere else before you put work into it.
4. Create a board, add a few cards, drag them about, reload the page, and the data is there. `?` lists the keyboard shortcuts.

To put a newer build of the app into a file that already holds work, keep the file and replace the app in it: `node tools/planfile.mjs update-app <your file> --from dist/planfile.html` (make a copy of the file first).

The same file can be opened in a text editor or changed with the command-line tool while the app has it open; the app picks the change up within about a second.

## Test

```sh
node tools/test.mjs                 # builds, then runs every test file
node tools/test.mjs tests/unit      # only the files whose path contains this text
node tools/test.mjs --upto 4        # only the files of milestones 0 to 4
node tools/test.mjs --list          # print the matching files and stop
```

Each test file is a standalone Node script that prints one `ok` or `FAIL` line per assertion. The runner prints a summary and the folder that holds the full logs. The speed tests (`…-scale`) run last, one at a time, so that nothing else slows them down. Other options: `--jobs n`, `--timeout s`, `--no-build`.

Exit codes: 0 all passed, 1 failures, 2 wrong usage, 3 not ready (the build failed, or `playwright-core` or Chromium is missing; the message says which and how to fix it).

The unit tests need only Node. The browser tests run the built file in Chromium through `playwright-core`, which is not a dependency of this repository. Install it once, outside the repository:

```sh
mkdir -p ~/planfile-pw && cd ~/planfile-pw && npm init -y && npm i playwright-core
npx playwright-core install chromium    # only when the runner says Chromium is missing
```

The runner looks for `playwright-core` in `PLANFILE_PLAYWRIGHT` (a `playwright-core` folder, or a `node_modules` folder that contains it), then in each entry of `NODE_PATH`, then in `~/planfile-pw/node_modules`. `PLANFILE_CHROMIUM` names another browser binary to use.

The browser's own file picker cannot be driven by a script. `docs/MANUAL-TEST.md` is the checklist a person runs in real Chrome or Edge.

## Command-line tool

`planfile` does from a terminal what you do on the board. It is one small program, for Linux, macOS and Windows, that needs nothing installed: take the one for your system from the [latest release](https://github.com/2f8e/planfile/releases/latest).

```sh
planfile new plan.html --name "My plan"
planfile boards plan.html --add Website --starter          # with the lists To do, Doing and Done
planfile add plan.html "About page" --due +3d --check "Find a photo"
planfile done plan.html 1                                  # a card by its number, or by its title
planfile show plan.html
planfile help                                              # everything else
```

`planfile self-update` puts the newest release in place of the program, and `planfile self-update --check` only says whether there is one. No other command uses the network, and it never looks by itself.

You can use it while the file is open in the browser: the page takes the change over. Scripts and AI assistants can use it too, and every Planfile file has a note at its top that tells them how.

In this repository the same tool runs in Node:

```sh
node tools/planfile.mjs new plan.html --name "My plan"     # a new workspace file, with the app from dist/planfile.html
node tools/planfile.mjs apply plan.html --ops '[{"op":"create","type":"board","fields":{"name":"Sprint"}}]'
node tools/planfile.mjs info plan.html                     # header, app build, record counts, problems
```

`docs/AGENTS.md` describes all commands, and how to edit a workspace file by hand safely.

## Repository layout

```text
package.json           "type": "module", no dependencies; scripts: build, test
LICENSE                the MIT licence
src/core/              pure logic, runs in Node and in the browser: stamps, ids, ordering keys, the registry
                       of record types, the file format, loading, the store, merge, migrations
src/platform/          browser APIs: the file engine, drafts, snapshots, remembered file handles, WebDAV, cloud storage
src/app/               boot (main.js) and the workbench (workbench.js), the Diagnostics screen
src/app/board/         the board: one module per part of the interface, and the actions each of them writes with
src/cli/               what the command-line tool does
src/css/               styles, joined in the order given by order.txt
tools/build.mjs        the build
tools/test.mjs         the test runner
tools/planfile.mjs     the command-line tool in Node
tools/native/          the command-line tool as one program for each system (Rust)
tools/release-notes.mjs  the text of a release, out of CHANGELOG.md
tools/screenshots.mjs  makes the pictures and the page in docs/screenshots
tests/unit/            Node tests of src/core, the build, the command-line tool and the board's actions
tests/browser/         Playwright tests of the built file (m0 to m7: the engine; m8: the board; m9 and m10: servers and cloud services; m11: new versions; m12: S3 and Nextcloud; m13: Settings; m14: naming and deleting files in a storage; m15: a second place; m16: the file on this computer comes first)
tests/lib/             assertion helper, test server, browser harness, fake file handle, fixtures
docs/                  the documents below
dist/                  build output, not committed
```

## Documents

| Document | What it is |
| --- | --- |
| `AGENTS.md` | Working on the code: commands, rules, tests, publishing. For coding agents and new contributors (`CLAUDE.md` points to it). |
| `docs/FORMAT.md` | The file format: the data block, records, stamps, ordering keys, how copies merge. With a full example file. |
| `docs/API.md` | The engine API, `window.planfile`: the store, the file engine, events, error codes. What an interface builds on. |
| `docs/BOARD.md` | The board: the rules every module of it keeps, what each module offers the others, and what each feature does. |
| `docs/AGENTS.md` | Changing a workspace from outside the app: the command-line tool, and editing by hand. |
| `docs/MANUAL-TEST.md` | The checklist for real Chrome or Edge on Windows. |
| `docs/DECISIONS.md` | Choices made where the specification was silent, and where the build departs from it. |
| `docs/SPEC.md` | The specification the engine was built from. Its rule numbers (F1, S6, W5 and so on) are used throughout the code and the other documents. |
| `docs/INTERNALS.md` | The contracts between the modules, for people working on the code. |
| `docs/PROGRESS.md` | The milestone checklist. |

## Browser support

Chrome and Edge on a computer save in place, and so does Chrome on Android. Other browsers can open a workspace, edit into a draft, and download a copy. From a WebDAV server every browser is meant to save in place (next section).

Saving in place needs the File System Access API (`showOpenFilePicker` and writable file handles). Where it is missing, Planfile says which browser you are in and what to do, keeps unsaved changes as a draft in the browser's storage, and offers a copy to download.

| Browser | Saves into the file | What to do |
| --- | --- | --- |
| Chrome, Edge on a computer | yes | |
| Brave on a computer | after one setting | [Switch it on](#brave) |
| Other browsers built on Chromium, on a computer | mostly | If not: update it, or look for "File System Access" in its settings or flags |
| Chrome on Android | yes, from version 132 | Update Chrome |
| Brave on Android | no | Use Chrome |
| Firefox, Safari | no, and there is no setting for it | Use Chrome or Edge, or a storage (below) |
| Any browser on an iPhone or iPad | no; Chrome there cannot either | Use a computer, Android, or a storage (below) |
| A page inside another app, such as a mail or chat app | no | Open the file in Chrome itself |

**Opened from a web address,** the page needs `https://`. On `http://` no browser offers the function, except from the computer itself (`localhost`).

**"Saving is paused", and the browser asks nothing?** Then **File editing** is blocked for the page, by you or by whoever manages the computer. In Chrome, click the icon at the left of the address bar, open **Site settings**, and set **File editing** to **Ask**.

### Brave

Brave has the File System Access API built in but switched off, so Planfile cannot save into its file there at first. On a computer (Windows, Mac or Linux) you can switch it on:

1. Open a new tab, type `brave://flags/#file-system-access-api` into the address bar and press Enter. A page may not open that address itself, so Planfile's notice has a button that copies it.
2. Beside **File System Access API**, choose **Enabled**.
3. Press **Relaunch**. Brave closes and opens again with your tabs. If you have changes in Planfile that are in no file yet, use **Download a copy** first, to be safe.
4. Open `planfile.html` again, choose **Connect file** and pick the file you opened. From then on every change is saved into it.

The switch is for all websites and not for Planfile alone. A site still cannot reach a file until you pick it in the browser's own window, and it needs your OK to change it. Brave leaves this off [because its makers find the risk too high](https://github.com/brave/brave-browser/issues/11407); if you would rather not switch it on, use Chrome or Edge for Planfile, or a storage (below).

**Brave on Android** has no such switch. Use Chrome there.

## Saving to a WebDAV server

**Open the file from the server.** Put `planfile.html` on a WebDAV server (Apache `mod_dav`, rclone `serve webdav` and the like) and open its address. Planfile asks the server whether it takes writes; if so, every change is saved back to that address, and changes made on other devices appear within a few seconds. Two devices that change things at the same time are merged. The browser handles the sign-in; Planfile never sees that password.

**Or connect by address.** In Settings, "Connections", choose "WebDAV server" and give the https address of a Planfile file, with a user name and password if the server wants them. They are kept in memory until the page is closed. The server has to allow the page (CORS): the methods `GET`, `HEAD`, `PUT`, the request headers `Authorization`, `Content-Type`, `If-Match`, `If-None-Match`, and `ETag` as an exposed header. Many hosted services do not offer that; opening the file from the server needs none of it. The HTML file you connected from is not updated meanwhile, and "About and updates" offers a copy with the newer app instead of putting it into that file.

## Your file comes first

The HTML file on your computer is the main place, with or without a network. Dropbox, Google Drive, Nextcloud and S3 are copies that are kept in step with it:

- Every change goes into your file first, and into the storage about ten seconds later. What another device saves into the storage arrives in your file.
- When the storage cannot be reached, your file is saved as usual, and the storage catches up later. A notice appears when it needs you, or after a day without reaching it.
- A new version of the app always goes into your file, whether or not a storage is connected.
- The two exchange changes only while a page that is connected to both is open. After opening the page the browser may ask for your OK to save into the file ("Allow saving"); the storage waits for that too.
- It is no backup against mistakes: a card you delete is deleted in both. Earlier states are under History.
- If the storage was out of reach for more than 90 days and holds old cards that are not on your board, Planfile asks whether to bring them back or delete them.
- It is one storage at a time beside your file.

So connect the page to its file first ("Connect file"); the form for a storage asks for it when you have not. On a new computer, download Planfile, connect the empty file, connect the storage and choose your workspace there: it is put into the file.

**If your page saves into a storage only**, as it did up to version 2026.12.2, it goes back to your file by itself when the browser still knows it. Otherwise a notice says so, and "Choose the file…" makes the file on your computer the main place again and keeps the storage in step with it. "Update" in Settings does the same on the way.

**A browser that cannot save into files**, such as Firefox and Safari, saves into the storage directly. There the storage is the only complete copy, a new version comes as a download, and a second storage can be added with "Also save here…".

## Saving to Dropbox or Google Drive

In Settings, "Connections", choose the service. This works from a page opened from disk, in any browser. You register an app of your own once and type its keys into the form:

- **Dropbox** (dropbox.com/developers/apps): Create app, Scoped access, App folder. On the Permissions tab turn on `files.metadata.read`, `files.content.read` and `files.content.write`. You need the App key.
- **Google Drive** (console.cloud.google.com): six steps, below. You need the client ID and the client secret.

Planfile can use only its own folder in Dropbox, and only the files it made in Drive. The keys and the sign-in are kept in this browser's storage, which Chrome shares among all pages opened from disk; they are never written into the file. After the first time the page connects by itself when you open it, until you choose "Stop" in "Connections", or "Stop saving to…" in the file menu when it saves there alone.

### Setting up Google Drive

The form in Planfile has the same steps. Look at the top of each page that the project of step 1 is the one chosen.

1. **[Make a project](https://console.cloud.google.com/projectcreate).** Any name will do.
2. **[Turn on the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com):** press "Enable".
3. **[Set up the consent screen](https://console.cloud.google.com/auth/overview):** press "Get started". Give a name for the app and your e-mail address, choose "External", give your e-mail address again, agree to Google's policy, and press "Create".
4. **[Add the permission](https://console.cloud.google.com/auth/scopes):** press "Add or remove scopes", tick the one that ends in `/auth/drive.file`, then "Update" and "Save". It lets Planfile use the files it made, and no others.
5. **[Publish the app](https://console.cloud.google.com/auth/audience):** press "Publish app". Your files stay private: this only ends the testing.
6. **[Make the client](https://console.cloud.google.com/auth/clients):** press "Create client" and choose the type "TVs and Limited Input devices". Other types do not work. Copy the client ID and the client secret right away, because Google shows the whole secret only this once.

Then type both into the form in Planfile and press "Sign in to Google Drive". Planfile shows a code; open Google's page, enter the code there and allow the access.

If something is not as it should be:

- **Google wants a new sign-in every 7 days.** The app is still in testing. Do step 5, then sign in once more. The keys stay the same: leave both fields in the form empty.
- **Google says that you have no access to the app.** It is in testing, and your account is not among its test users. Do step 5, or add your account under "Test users" on the same page.
- **The client secret is lost.** Open the client on the page of step 6, add a new secret and type that one into Planfile.
- **It was not used for six months.** Google then ends the sign-in and may delete the client. Sign in again, or make a new client if Planfile says that the service does not know the key.

Apart from the check for a new version (next section), a page opened from your disk sends nothing over the network until you connect it to a server or a service.

## Saving to S3 storage

In Settings, "Connections", choose S3. It works with storage that speaks the S3 protocol and honours `If-Match` on a write; Planfile tests that once. Storage that does not (OpenStack Swift behind its S3 layer, for example) could let two devices overwrite each other, so the form says so and connects only after "Use it anyway". Planfile then reads the file before and after every save and merges what another device saved; a change can still be lost when two devices save in the same moment and the page whose save was overwritten is closed or left in the background before it looks again, a few seconds later.

1. Make a bucket, and a key that may list, read and write in that bucket only (`s3:ListBucket`, `s3:GetObject`, `s3:PutObject`). To delete files from Planfile it also needs `s3:DeleteObject`.
2. Give the bucket this CORS rule. A page opened from disk has no address of its own, so the origin has to be `*`; without the key nobody gets in all the same. `DELETE` is only for deleting files from Planfile.

   ```json
   [{ "AllowedOrigins": ["*"], "AllowedMethods": ["GET", "HEAD", "PUT", "DELETE"], "AllowedHeaders": ["*"], "ExposeHeaders": ["ETag"] }]
   ```

3. Fill in the form. The address is that of the storage, without the bucket: `https://s3.<region>.amazonaws.com` for Amazon, `https://<account>.r2.cloudflarestorage.com` with the region `auto` for Cloudflare R2. The bucket field also takes a folder: `bucket/plans`.

## Saving to Nextcloud

The simplest way needs no setting at all: keep the file in a folder that the Nextcloud desktop app syncs, and connect to it there with **Connect file**. Planfile merges what other devices change.

To save straight to the server, choose Nextcloud in Settings, "Connections", and sign in with an app password (in Nextcloud: settings, Security). If you sign in with an e-mail address, give the WebDAV address that Nextcloud shows in the settings of Files, because it holds your real user name.

Nextcloud does not let pages from elsewhere in, so somebody who runs the server has to allow it first:

- **For a Planfile opened from disk**, its web server needs a rule. For Apache, inside the `<VirtualHost>` of the Nextcloud, with `a2enmod headers rewrite`:

  ```apache
  <LocationMatch "^/remote\.php/dav/files/">
    Header always set Access-Control-Allow-Origin "null" "expr=%{HTTP:Origin} == 'null'"
    Header always set Access-Control-Allow-Methods "GET, HEAD, PUT, DELETE, PROPFIND, OPTIONS" "expr=%{HTTP:Origin} == 'null'"
    Header always set Access-Control-Allow-Headers "Authorization, Content-Type, If-Match, If-None-Match, Depth" "expr=%{HTTP:Origin} == 'null'"
    Header always set Access-Control-Expose-Headers "ETag, Last-Modified" "expr=%{HTTP:Origin} == 'null'"
  </LocationMatch>
  RewriteEngine On
  RewriteCond %{REQUEST_METHOD} =OPTIONS
  RewriteCond %{HTTP:Origin} =null
  RewriteRule ^/remote\.php/dav/files/ - [R=204,L]
  ```

  This lets any page opened from a disk ask, and still nobody in without a password. Do not add `Access-Control-Allow-Credentials`: then such a page could use the sign-in of the browser.
- **For a Planfile served from a web address**, the Nextcloud app WebAppPassword is enough: enter that address, such as `https://plans.example`, in its settings. It cannot let in a page opened from disk.

For S3 and Nextcloud the form asks whether to keep the secret in this browser. Kept, the page connects by itself the next time, but other pages opened from this computer's disk could read it. Not kept, it is asked for after every reload. It is never written into the file.

## New versions

Twice a day Planfile asks github.com whether there is a newer release, and shows a notice when there is. The request says nothing about your work. Settings, "About and updates", fetches the new version and puts it into the file on your computer, with everything in it kept, also while a storage is connected. If the page is not connected to its file yet, it asks for the file first. A browser that cannot save into files gets a copy to download. The same page has the switch that turns the check off.

### Version numbers

A version is numbered by when it came out: **year.month.release**. `2026.12.1` is the first release of December 2026, `2026.12.2` the second, and `2027.1.1` the first of January 2027.

- The number tells you how old your copy is. A higher one is always newer, read part by part: `2026.12.10` comes after `2026.12.9`.
- It does not tell you how much changed. The [release notes](CHANGELOG.md) do, and when something you relied on works differently, they say so in the first line.
- Your files do not depend on it. The format of the data has a number of its own, the schema, and that is what decides whether a copy can open a file. It is 1 in every version so far.
- The versions before this were numbered 0.2.0 to 0.4.1. They update to the new numbers as usual.

### Publishing one

To publish a version, describe it in `CHANGELOG.md` under a heading with its number, raise the number in `package.json` and `src/core/version.js` and push to `main`: `.github/workflows/release.yml` runs the tests, builds the file and the programs of the command-line tool, and makes the release, with that section as its text. The tests fail for a version that has no section. Pushes that leave the number alone only run the tests.

## What the tests do not prove

The suite drives the built file in headless Chromium, and stands in for the browser's file picker with a file handle of its own. These were not checked by it, and are for a person to do:

- real Chrome or Edge on Windows with the real file picker (`docs/MANUAL-TEST.md`);
- a real phone or tablet: touch is tested with touches that the test makes, in a desktop browser of a phone's size;
- a screen reader: names, roles and what is announced are asserted, how a screen reader speaks them is not;
- Firefox and Safari: the draft-and-download path, and saving to a server without the file API, are tested in Chromium with that API taken away;
- WebDAV servers other than Apache `mod_dav`, which was tried by hand: the suite uses a server of its own (`tests/lib/dav.mjs`) that imitates their known quirks;
- Amazon S3 and Cloudflare R2 themselves. Saving to S3 was tried by hand with RustFS, Versity Gateway and, with "Use it anyway", OpenStack Swift, saving to Nextcloud with Nextcloud 35 under Apache; the suite uses stand-ins (`tests/lib/stores.mjs`);
- the real Dropbox and Google Drive: the suite answers for them (`tests/lib/cloud.mjs`) as their documentation says they answer. `docs/MANUAL-TEST.md` 13 has the steps for the real ones.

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
