# Changelog

What changed for the people who use Planfile, newest version first. The section of a version is the text of its GitHub release (`tools/release-notes.mjs`), so a version cannot be released without one.

## 2026.12.9

Planfile finds its way back to a file that was moved, and says why a browser cannot save.

- **A file that is not where it was.** On a flash drive that came back under another letter, or after the file was moved or renamed, Planfile showed "Saved" or the same message at every click. Now it says **File not found** and offers **Find the file…**: pick the file where it is now, and what was changed there and here is merged. A drive that comes back under its old letter is picked up by itself.
- **Brave gets directions.** Brave can save into files, but has it switched off. Planfile now recognises Brave on a computer and says how to switch it on, with a button that copies the address of the setting.
- **Other browsers are named too.** Firefox, Safari, browsers on an iPhone or iPad, an old Chrome on Android, a page inside another app, and a page opened over `http://` each get the reason and a way on that works there. The README has a table of all of them, under "Browser support".
- **"Allow saving" that does nothing:** when the browser refuses without asking, Planfile now names the setting that blocks it.
- **Put right:** in a narrow window, the last date above the timeline could touch "Now" at some hours of the day.

### Good to know

- A real flash drive has not been tried yet. If Chrome gives another error than expected, you see "Could not save", and **Other ways out** leads to choosing the file again.
- If you have the command-line program, `planfile self-update` brings you this version.
- The programs for the Mac and for Linux on ARM still have not been run.

## 2026.12.8

Planfile in your colours: ten colour themes, or two colours of your own.

- **Colour themes**, in Settings, General, under "Colours": Blue, Lagoon, Forest, Plum, Rose, Ember, Sand, Mist, Graphite and Midnight, beside the standard colours. Each one goes with both looks, light and dark.
- **"Your own"** takes a background and an accent of your choice. Everything else is worked out from the two, and shades are moved lighter or darker where that is needed to keep text readable.
- **What speaks by its colour stays as it is:** labels, covers, warnings, errors and "done".
- **Nothing changes until you choose.** As with the look, the choice belongs to the browser and not to the file, so a phone and a computer can differ.
- **Put right:** the dates above the timeline ran into each other in narrow windows.

### Good to know

- If you have the command-line program, `planfile self-update` brings you this version.
- The programs for the Mac and for Linux on ARM still have not been run.

## 2026.12.7

A timeline that shows where your cards spend their time, and a second look for Planfile.

- **The timeline.** "Show the timeline" in the "⋯" menu, or the key "t". A row for each card with a bar: how long it was to do, how long it has been in progress, since when it is done. For a day, a week, a month or everything; for one board or all of them. A row opens in place, with its checklist, its description and buttons to move the card on.
- **Numbers above it:** in progress, to do, done in seven days, overdue, and which card has been there longest.
- **A second look, "Panels",** in Settings, General. Calm greys with one strong colour, light and dark, the boards at the side with the number of their open cards, and a switch between board and timeline.
- **Nothing changes until you ask for it.** The look you know stays. The choice belongs to the browser and not to the file, so a phone and a computer can differ.

### Good to know

- Moves from list to list are kept since 2026.12.6. What was not written down before is drawn as a hollow bar, "Steps not known".
- The list that marks its cards done is done. The first of the others is to do, and so are lists right behind it with a name such as "Up next" or "Backlog" (in English). All others count as in progress.
- If you have the command-line program, `planfile self-update` brings you this version.
- The programs for the Mac and for Linux on ARM still have not been run.

## 2026.12.6

Planfile no longer limits how long or how large things may be, and it begins to keep where your cards have been.

- **No more length limits.** Titles, names, descriptions, checklist items, comments and the filter take a text of any length. Before, a title ended at 500 characters and a description at 100,000.
- **Paste as many cards as you like.** A list pasted into "Add a card" stopped at 200 cards.
- **Larger numbers** for estimates, for the card limit of a list and for "Every … days".
- **A file of any size can be opened**, as long as the browser can hold it. Files above 256 MB were refused.
- **Every move from list to list is kept**, with its time, from this version on. You see nothing of it yet: it is for a view of where cards spend their time, which is being built, and which can only show what was written down.

### Good to know

- **Update all your devices.** One that still has 2026.12.5 or older shows the older text of a card whose new text is longer than it allowed, until it is updated. Nothing is lost, but what you write over it there replaces the longer text.
- Moves made on a device with an older version are not kept. The card still knows when it came into the list it is in.
- If you have the command-line program, `planfile self-update` brings you this version.
- The programs for the Mac and for Linux on ARM still have not been run.

## 2026.12.5

A board can now do without the checkbox on its cards.

- **Checkbox on cards** is in the "⋯" beside a board in the board menu. Turn it off where a list such as Done already says what is finished: moving a card there still marks it done, and moving it out takes the mark away. It stays on until you turn it off.
- **A card whose mark and list disagree shows its checkbox anyway**, for example one you marked done with the Space key while it is still in To do.
- **In the command-line tool:** `planfile boards <file> --edit <board> --checkbox off`.
- **Fixed in the command-line tool:** `boards --edit` with both `--to` and `--desc` changed the name and left out the description.

### Good to know

- If you have the program of 2026.12.4, `planfile self-update` brings you this version.
- Older versions of Planfile keep the setting in the file, but go on showing the checkbox.
- The programs for the Mac and for Linux on ARM still have not been run.

## 2026.12.4

Planfile can now be used from a terminal, and every file tells an AI assistant how to change it.

- **A command-line tool.** `planfile` does what you do on the board: show, find, add, edit, move and finish cards, comments, checklists, boards, lists, labels and members. It is one program of about 3 MB with nothing to install. Take the one for your system below: `planfile-linux-x64`, `planfile-linux-arm64`, `planfile-macos-arm64` (Apple chips), `planfile-macos-x64` or `planfile-windows-x64.exe`. `planfile help` lists everything.
- **It works on the file itself**, also while the file is open in the browser: the page takes the change over.
- **`planfile self-update`** puts the newest version in place of the program. It never looks by itself, and no other command uses the network.
- **A note for AI assistants** stands at the top of every Planfile file, for whoever opens it as text. It says where the boards and cards are, that the tool is the safe way to change them, and how to do it by hand. Your own file gets the note with this update.

### Good to know

- The programs are not signed. Windows may ask before it runs one. A Mac refuses one that a browser downloaded; one fetched with `curl` runs.
- The programs for Linux and Windows on ordinary PCs were tried. Those for the Mac and for Linux on ARM were built but have not been run yet.
- The tool changes files on your computer. A storage such as Dropbox gets the change when the app next has the file open.

## 2026.12.3

**The file on your computer is now always the main place.** Dropbox, Google Drive, Nextcloud and S3 are kept in step beside it and no longer take its place.

- **Updates go into your file**, whether or not a storage is connected or can be reached. If the page is not connected to its file yet, the update asks for the file first.
- **Connecting a storage** starts with your file: connect that first, and every change goes into it, and into the storage about ten seconds later.
- **If your page saves into a storage only**, it goes back to your file by itself when the browser still knows it. Otherwise a notice offers "Choose the file…". The storage stays connected, and what the two hold is merged.
- **On a new computer**, connect the empty Planfile file, then the storage, and choose your workspace there: it is put into your file.

### Good to know

- **This update is a download once more if your page saves into a storage.** Version 2026.12.2 and earlier cannot put it into your file then. Put the downloaded copy in place of your old file; from then on updates go into it.
- Beside a file, changes from other devices arrive within about half a minute. After you open the page again, the storage may wait until you press "Allow saving".
- One storage at a time goes with your file. If you saved into two, the one that was the main place stays, and the notice says so before.
- A browser that cannot save into files, as on most tablets and phones, still saves straight into the storage and downloads updates. So does a page that is connected to the address of a WebDAV server.
- This was tested with stand-ins for the services, but not yet with the services themselves. Keep a copy of your file first.

## 2026.12.2

Planfile can now keep your work in two places at once, and connecting Google Drive is explained step by step.

- **Save to a second place.** Once the page saves into a file, Settings, "Connections" offers **Also save here…** at Dropbox, Google Drive, Nextcloud and S3. Every change goes into your main file first and into the second one about ten seconds later, and what another device saves into either of them arrives in both.
- **The second place never holds up the first.** When it cannot be reached, your main file is saved as usual and the second catches up later. Planfile tells you when it needs you, or when it was out of reach for a day.
- **A second file that was away for more than 90 days** may hold old cards that you deleted since. Planfile then asks whether to bring them back or delete them.
- **Google Drive, step by step.** The form has the six steps, each with a button that opens the right page at Google. The README has them too, with what to do when something goes wrong.
- **No more signing in to Google every 7 days.** Google asks for that while your app there is "in testing". The directions now include the step that ends it, "Publish app". If you are connected already, do that step and sign in once more; your keys stay the same.

### Good to know

- A second place is not a backup against mistakes: a card you delete is deleted in both. Earlier states are in Settings, "History".
- The two places exchange changes only while a page that is connected to both is open.
- The second place was tested with stand-ins for the four services, but not yet with the services themselves. Try it with a copy first.

## 2026.12.1

From now on the number of a version is its year, its month and which release of that month it is. It follows 0.4.1.

What you start in Settings now stays in Settings, more S3 storage can be used, and the files in a storage can be named and deleted.

- **S3 storage that does not notice two saves at the same time** is no longer ruled out. Planfile says what could happen and offers "Use it anyway"; it then reads the file before and after every save and merges what another device saved.
- **Files in Dropbox, Google Drive, Nextcloud and S3 have the name you give them.** The form proposes the name of the workspace; saved under another name, a workspace becomes a second file.
- **Files you no longer need can be deleted** in the same list. Planfile first says which workspace a file holds, how many cards and from when. It never deletes the file it saves into, or one that is not a Planfile file. S3 and Nextcloud have to allow it: the README has what to add.
- **Connecting to storage:** the forms for Dropbox, Google Drive, Nextcloud, S3 and WebDAV open on the "Connections" page itself, and the list is back when you are done. "Sign in" in a notice on the board leads to the same form.
- **Restoring a snapshot** leaves the "History" page open.
- **Updating the app** leaves "About and updates" open, and the page then offers the reload.
- **Diagnostics** still takes the whole window, but its way back leads to Settings when you opened it there.

## 0.4.1

Settings is now the one place for everything you set once or look up, and the menus are short again.

- **New pages in Settings: Members, Labels, History and Troubleshooting.** History has the snapshots and the conflict journal. A number beside a tab says when something there is waiting for you: changes that were replaced, problems in the file, a new version.
- **The "⋯" menu has five rows:** Boards, Archive, File, Keyboard shortcuts and Settings. The theme, the name of the workspace, members, labels, updates and diagnostics are in Settings.
- **The file menu is about the file:** save, open, new, copy and merge. "Connections…" leads to cloud storage and WebDAV servers in Settings.
- **One place to update.** The notice of a new version opens Settings, "About and updates", which also takes the app out of a file you already have.
- Escape in a half filled in form in Settings closes the form first, and the window after that.

You still tick, make and edit labels and members right on a card.

## 0.4.0

### Settings

"Settings…" in the "⋯" menu brings together what was spread over the app, in tabs:

- **General:** the theme, and whether single keys work as shortcuts.
- **Connections:** Dropbox, Google Drive, Nextcloud, S3 and WebDAV in one list. Connect one, see which this page saves to, or have the browser forget a sign-in.
- **Workspace:** its name and the unit of estimates.
- **Archive:** when archived cards are deleted.
- **About and updates:** the version, whether there is a newer one, what is new, and where to report a problem. You can check for a new version here without a connected file.

The places where these were set before are still there.

### Removed

- "Import boards from offidia…". The plugin it was made for was never published.

## 0.3.0

### Two more places to save

- **S3 storage**, such as Amazon S3, Cloudflare R2 or a server of your own.
- **Nextcloud**, straight to the server. The server has to allow it first; the README has what to set. A folder synced by the Nextcloud desktop app works without that.

Both are in the file menu under "Save to cloud storage…", next to Dropbox and Google Drive. When two devices save at the same moment, their changes are merged. You choose whether the browser keeps the key or the password.

### Good to know

- Tried with RustFS, Versity Gateway and Nextcloud 35, but not yet with Amazon S3 or Cloudflare R2 themselves. Try them with a copy first.

## 0.2.0

The first public release. Planfile is a project board that lives in one HTML file: the file holds the app and your work, and saves itself.

### Get started

1. Download `planfile.html` below and open it in Chrome or Edge on a computer.
2. Click **Connect file** and pick the file you just opened. From then on every change is saved into it.

Other browsers can open and edit a workspace too. Unless it is saved to one of the places under "Where it can save", they give you your changes as a download.

### The board

- Boards, lists and cards that you move by mouse, touch or keyboard. Press `?` for the shortcuts.
- Cards with a Markdown description, labels, members, start and due dates, a checklist, comments, an estimate and a cover.
- Card templates, cards that repeat, swimlanes by label or member, a filter, and changes to several cards at once.
- Undo and redo for every step, an archive, and a light and a dark theme.
- Import of boards made with the offidia kanban plugin.

### Where it can save

- **A file on your computer.** Any file-sync tool can carry it to your other devices. When the file changes while you have it open, the changes are merged.
- **A WebDAV server.** Put the file on the server and open its address, or connect to an address from the file menu.
- **Dropbox or Google Drive.** Connect from the file menu, which shows how to register the app each service asks you for.

### New versions

Planfile asks GitHub twice a day whether there is a newer version and can put it into your file with your work kept. The request says nothing about your work, and "Update the app…" in the file menu has the switch that turns it off.

### Good to know

- Dropbox and Google Drive have been tested against stand-ins only, not yet against the real services. Try them with a copy first.
- The keys and the sign-in for Dropbox and Google Drive are kept in your browser, where other HTML files opened from your disk could read them. They are never written into the Planfile file.
- WebDAV has been tried with Apache. Other servers may behave differently.
- Firefox, Safari, real phones and screen readers have not been tested by hand.
