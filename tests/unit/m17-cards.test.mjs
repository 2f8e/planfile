// The everyday commands of the command-line tool (src/cli/cards.js, DECISIONS 60): cards, lists and boards by name.
// They run in this process on files in memory; m4-cli.test.mjs is about files, exit codes and the other commands.
import { suite } from '../lib/assert.mjs'
import { buildCli, buildHtml, checkBuild } from '../../tools/build.mjs'
import { main } from '../../tools/planfile.mjs'
import { extractDataText, parseDataText } from '../../src/core/format.js'
import vm from 'node:vm'

const t = suite('m17-cards')
const { html } = await buildHtml()
const NOW = new Date(2027, 0, 13, 12, 0).getTime() // a Wednesday
let clock = NOW

const files = {}
let writes = 0
let input = ''
const io = {
  read: (p) => {
    if (!(p in files)) throw Object.assign(new Error('cannot read ' + p), { code: 'ENOENT' })
    return files[p]
  },
  write: (p, text) => {
    writes++
    files[p] = text
  },
  exists: (p) => p in files, same: (a, b) => a === b, app: () => ({ path: 'app', text: html }), stdin: () => input, now: () => clock++,
}
function run(...args) {
  const out = []
  const err = []
  const code = main(args, { ...io, out: (s) => out.push(s), err: (s) => err.push(s) })
  return { code, out: out.join('\n'), err: err.join('\n') }
}
const f = (cmd, ...args) => run(cmd, 'w', ...args)
const card = (said) => JSON.parse(f('card', said, '--json').out)
const shown = () => JSON.parse(f('show', '--json').out).boards.map((b) => [b.name, b.lists.map((l) => [l.name, l.cards.map((c) => c.num)])])
/** Refused: the exit code, one line that says why, nothing said on standard output, nothing written. */
function refused(args, code, re, what) {
  const [text, n] = [files.w, writes]
  const r = f(...args)
  t.ok(r.code === code && re.test(r.err) && !r.err.includes('\n') && r.out === '' && files.w === text && writes === n, what, JSON.stringify(r))
}

run('new', 'w', '--name', 'Trial')

// --- boards, lists, labels, members
refused(['add', 'A card'], 1, /no board yet.*--add/, 'add without a board says how to make one')
t.eq(f('boards', '--add', 'Website', '--starter').out, 'added the board "Website"', 'a board with the starter lists')
t.eq(shown(), [['Website', [['To do', []], ['Doing', []], ['Done', []]]]], 'show --json gives boards, lists and cards')
f('labels', '--add', 'Bug', '--color', 'red')
f('labels', '--add', 'Idea')
f('members', '--add', 'Zoë')
t.eq(JSON.parse(f('labels', '--json').out).map((l) => [l.name, l.color])[0], ['Bug', 'red'], 'a label with its colour')
refused(['labels', '--add', ' bug '], 1, /E_EXISTS/, 'a second label of one name is refused')
refused(['labels', '--add', 'x', '--color', 'mauve'], 2, /not a colour/, 'an unknown colour is refused')
refused(['boards', '--add', 'x', '--delete', 'Website'], 2, /at a time/, 'two changes in one call are refused')
refused(['lists', '--edit', 'Doing'], 2, /--to/, 'an --edit that changes nothing is a usage error')
refused(['lists', '--delete', 'Doin'], 1, /no list is called "Doin"; there is l_\w+ "Doing"/, 'a part of a name is not the name, and the message says what is close')

// --- add
{
  const r = f('add', 'About page', 'Contact', '--due', '+3d', '--label', 'BUG', '--member', 'zoë', '--check', 'One', '--check', 'Two', '--estimate', '2.5', '--desc', 'Text')
  t.eq(r.out, 'added #1 About page  to To do\nadded #2 Contact  to To do', 'add makes one card per title, in the first list')
  const c = card('2')
  t.eq([c.title, c.due, c.labels, c.members, c.checklist.map((k) => k.text), c.estimate, c.desc, c.done], ['Contact', '2027-01-16', ['Bug'], ['Zoë'], ['One', 'Two'], 2.5, 'Text', false], 'with all that was asked for on each')
  f('add', 'First', '--top')
  f('add', 'Finished before', '--list', 'done')
  t.eq(shown(), [['Website', [['To do', [3, 1, 2]], ['Doing', []], ['Done', [4]]]]], '--top goes to the top, --list to that list')
  t.ok(card('4').done === true, 'a card added to the list that marks cards done is done')
  const n = writes
  f('add', 'A', 'B', 'C', '--list', 'Doing')
  t.eq(writes, n + 1, 'several cards are one save')
  refused(['add', 'X', '--label', 'nope'], 1, /no label is called "nope".*labels FILE --add/, 'an unknown label: nothing is added')
  refused(['add', 'X', '--due', '2027-02-30'], 2, /not a date/, 'a day that does not exist')
  refused(['add', 'X', '--repeat', 'weekly'], 1, /needs a due date/, 'repeating without a due date')
  refused(['add', 'X', '--start', '+5d', '--due', '+1d'], 1, /after it is due/, 'a start after the due date')
  refused(['add', 'X'.repeat(600)], 1, /E_VALIDATION/, 'a title that is too long')
  refused(['add', ' '], 2, /empty/, 'an empty title')
  t.eq(card('A').num, 5, 'a card is found by its whole title')
}

// --- edit
{
  input = 'line one\r\nline two\n'
  f('edit', '1', '2', '--desc', '-')
  t.eq([card('1').desc, card('2').desc], ['line one\nline two', 'line one\nline two'], 'a description from standard input goes to every card named')
  f('edit', '#1', '--title', 'About us', '--unlabel', 'bug', '--label', 'idea', '--due', '2027-01-15 14:00', '--repeat', 'weekly', '--estimate', 'none')
  const c = card('1')
  t.eq([c.title, c.labels, c.due, c.repeat, c.estimate], ['About us', ['Idea'], '2027-01-15T14:00', 'weekly', null], 'edit changes what is named and leaves the rest')
  f('edit', '1', '--desc', '')
  t.eq(card('1').desc, null, 'an empty description clears it')
  const n = writes
  t.eq([f('edit', '1', '--title', 'About us').out, writes], ['nothing to change', n], 'an edit that changes nothing does not write')
  refused(['edit', '1'], 2, /say what to change/, 'edit without a change is a usage error')
  refused(['edit', '1', '2', '--title', 'Same'], 2, /one card/, 'one title for two cards is refused')
  refused(['edit', '1', '99', '--due', 'today'], 1, /no card is called "99"/, 'one card that does not exist: none is changed')
}

// --- done and moving, as on the board
{
  f('done', '1')
  const [was, next] = [card('1'), JSON.parse(f('find', 'About us', '--open', '--json').out)[0]]
  t.eq([was.done, was.repeat, next.due, next.done], [true, 'never', '2027-01-22T14:00', false], 'done on a repeating card makes the next one')
  t.eq(f('done', '1').out, 'nothing to change', 'done twice does it once')
  f('undone', '1')
  t.eq(card('1').done, false, 'undone')
  f('move', '2', '--list', 'done')
  t.eq([card('2').list, card('2').done], ['Done', true], 'moving into the list that marks cards done marks it')
  f('move', '2', '--before', 'B')
  t.eq([card('2').list, card('2').done], ['Doing', false], 'and moving it out takes that back')
  t.eq(shown()[0][1][1], ['Doing', [5, 2, 6, 7]], 'in front of the card that was named')
  f('move', '7', '6', '--list', 'doing', '--top')
  t.eq(shown()[0][1][1], ['Doing', [7, 6, 5, 2]], 'several to the top, in the order they were named')
  refused(['move', '7', '--list', 'done', '--before', '5'], 1, /not in the list/, 'a card to stand before that is in another list')
  refused(['move', '7'], 2, /--list or --before/, 'move without a place')
}

// --- archive, delete, restore
{
  f('archive', '5', '6')
  t.eq(shown()[0][1][1], ['Doing', [7, 2]], 'archived cards are not shown')
  t.eq(JSON.parse(f('find', '--archived', '--json').out).map((c) => c.num), [6, 5], 'find --archived has them')
  refused(['move', '5', '--list', 'done'], 1, /archived/, 'an archived card is not moved')
  f('unarchive', '5')
  t.eq(card('5').archived, false, 'unarchive brings it back')
  const gone = f('delete', '5')
  refused(['card', '5'], 1, /E_NOT_FOUND/, 'a deleted card is not found')
  const id = /restore (\S+) brings/.exec(gone.out)[1]
  f('restore', id)
  t.eq(card('5').title, 'A', 'restore with the id that delete printed')
  f('lists', '--add', 'Short')
  f('add', 'Lost', '--list', 'short')
  const lost = card('Lost')
  f('delete', 'Lost')
  t.eq(f('lists', '--delete', 'short').out, 'deleted the list "Short"', 'a list is deleted by its name')
  refused(['restore', lost.id], 1, /list that is deleted/, 'a card is not restored into a list that is gone, where nobody would see it')
}

// --- comments and checklists
{
  f('comment', '2', 'Looks good', '--as', 'zoë')
  input = 'From a pipe'
  f('comment', '2', '-')
  t.eq(card('2').comments.map((c) => [c.by, c.body]), [[null, 'From a pipe'], ['Zoë', 'Looks good']], 'comments, the newest first')
  refused(['comment', '2', ' '], 2, /empty/, 'an empty comment')
  t.eq(f('check', '2', '--done', 'one', '--delete', 'Two', '--add', 'Three').out, 'checklist of #2 Contact: 1 of 2 done', 'a checklist is changed by the texts of its items')
  t.eq(card('2').checklist.map((k) => [k.text, k.done]), [['One', true], ['Three', false]], 'and holds what was asked for')
  refused(['check', '2', '--done', 'One', '--done', 'Nope'], 1, /no checklist item is called "Nope"/, 'an item that does not exist: nothing is ticked')
}

// --- names that fit two things
{
  f('boards', '--add', 'Shop', '--starter')
  refused(['add', 'Y', '--list', 'doing'], 1, /2 lists are called "doing".*Website.*Shop.*--board/, 'a list name on two boards is refused, with what to add')
  refused(['add', 'Y'], 1, /2 boards: say which/, 'and so is no list at all')
  f('add', 'Contact', '--board', 'shop', '--list', 'doing')
  refused(['done', 'contact'], 1, /2 cards are called "contact": .*#2 in Website \/ Doing.*use the number/, 'a title that two cards have is refused')
  t.eq(f('find', 'contact', '--board', 'shop').out.replace(/#\d+/, '#n'), '[ ] #n Contact  in Shop / Doing', 'find on one board')
  t.eq(f('boards', '--edit', 'shop', '--to', 'Store', '--desc', 'Things to buy', '--checkbox', 'off').out, 'changed the board "Store"', 'a board: name, description and checkbox in one go')
  const shop = () => parseDataText(extractDataText(files.w)).records.find((r) => r.name === 'Store')
  t.eq([shop().desc, shop().hideTicks], ['Things to buy', true], 'and all three are changed')
  t.eq(f('boards', '--edit', 'store', '--checkbox', 'off').out, 'nothing to change', 'the checkbox is off already')
  f('boards', '--edit', 'store', '--to', 'Shop', '--checkbox', 'on')
  t.eq(parseDataText(extractDataText(files.w)).records.some((r) => r.hideTicks), false, 'on again')
  refused(['boards', '--edit', 'shop', '--checkbox', 'maybe'], 2, /on or off/, 'a word that is neither')
  refused(['boards', '--add', 'z', '--checkbox', 'off'], 2, /goes with --edit/, 'only with --edit')
  f('boards', '--archive', 'shop')
  t.eq(JSON.parse(f('find', 'contact', '--json').out).length, 1, 'find leaves out archived boards')
}

// --- what is in the file cannot speak for the tool
{
  f('add', 'Evil\u001b[31m\nadded #99 fake', '--desc', 'x\u001b[2Jy', '--list', 'to do', '--board', 'website')
  const out = f('show').out + f('card', String(JSON.parse(f('find', 'evil', '--json').out)[0].num)).out
  t.ok(!out.includes('\u001b') && !/^added #99/m.test(out), 'titles and texts cannot add lines or send escape sequences to the terminal')
}

// --- something else saves the file while a command runs
{
  const theirs = files.w
  const other = { ...io, read: (p) => (other.n++ === 0 ? io.read(p) : (files[p] = theirs + '\n')), n: 0 }
  const err = []
  const code = main(['add', 'w', 'Mine', '--list', 'to do', '--board', 'website'], { ...other, out: () => {}, err: (s) => err.push(s) })
  t.ok(code === 1 && /E_CONFLICT/.test(err[0]) && files.w === theirs + '\n', 'a save by the app in the meantime is not overwritten', err[0])
  files.w = theirs
}

t.eq(f('validate').code, 0, 'after all of it the file is valid')
t.ok(!/"pos":null/.test(extractDataText(files.w)) && parseDataText(extractDataText(files.w)).records.length > 20, 'and holds the records')

// --- the script inside the small programs
{
  const cli = buildCli()
  t.ok(!/^\s*(import \{|export (async|function|const|class))/m.test(cli.js) && !cli.modules.some((rel) => rel.startsWith('src/platform') || rel === 'src/app/main.js'), 'the tool as one script imports nothing and holds none of the app')
  const said = []
  const store = { w: files.w }
  // what the engine inside the programs lacks is taken away here
  const host = {
    args: ['add', 'w', 'From the program', '--list', 'to do', '--board', 'website'], debug: false, out: (s) => said.push(s), err: (s) => said.push(s),
    read: (p) => {
      if (!(p in store)) throw new Error('ENOENT|No such file or directory (os error 2)')
      return store[p]
    },
    write: (p, text) => void (store[p] = text), exists: (p) => p in store, same: (a, b) => a === b, app: () => html, stdin: () => '',
  }
  const start = (args) => vm.runInNewContext('delete globalThis.Intl;' + cli.js, { HOST: { ...host, args } })
  t.eq([start(host.args), /^added #\d+ From the program {2}to To do$/.test(said[0])], [0, true], 'it runs with nothing but its host, without Intl', said[0])
  t.eq([start(['show', 'none.html']), said[1]], [1, 'planfile: cannot read none.html: no such file or directory (ENOENT)'], 'a failure of the host reads as in Node')
  t.eq([start(['new', 'n', '--name', 'New']), start(['update-app', 'n'])], [0, 0], 'it brings its own app for new and update-app')
  t.ok((await checkBuild()).ok, 'build --check covers it')
}

t.done()
