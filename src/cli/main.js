// The command line of the command-line tool: which commands there are, their options, and what a failure looks like.
// tools/planfile.mjs runs it in Node; the small programs of a release run the same code (tools/native, DECISIONS 60).
import { cmdAdd, cmdCard, cmdCards, cmdCheck, cmdComment, cmdEdit, cmdFind, cmdMove, cmdName, cmdShow, cmdThings } from './cards.js'
import { cmdApply, cmdExport, cmdGet, cmdGitMerge, cmdInfo, cmdList, cmdMerge, cmdNew, cmdUpdateApp, cmdValidate, oneLine, usageError } from './files.js'
import { cmdSelfUpdate } from './update.js'
import { APP_VERSION } from '../core/version.js'

/** The text of `help`. `program` is how the tool is called; `source` says where `new` takes the app from. */
export function usageText(program, source) {
  return `usage: ${program} <command> [arguments]

A <card> is its number (12), its id or its whole title; a list, board, label or member is its id or whole name.
Every command that changes a file prints what it did, or with --json the cards it changed.

Look
  show <file> [board] [--all] [--json]
        boards, lists and cards; --all shows what is archived too
  card <file> <card> [--json]
        everything on one card: description, checklist, comments
  find <file> [text] [--board b] [--list l] [--label t]... [--member m]... [--due overdue|week|none]
       [--open | --done] [--archived] [--json]
        cards by text, or by what is on them

Cards
  add <file> <title>... [--list l] [--board b] [--top] [--check <item>]... [card options]
        one card per title; without --list they go into the first list
  edit <file> <card>... [--title t] [--unlabel t]... [--unmember m]... [card options]
        card options: --desc <text | -> --due <date> --start <date> --repeat <rule> --label t --member m --estimate n
        dates: 2027-01-15, 2027-01-15T14:00, today, tomorrow, +3d, +2w, none; rules: daily, weekday, weekly,
        two-weeks, monthly, yearly, never; a description of - is read from standard input
  move <file> <card>... --list l [--board b] [--top | --before <card>]
  done | undone <file> <card>...
  archive | unarchive <file> <card>...
  delete | restore <file> <card>...
  comment <file> <card> <text | -> [--as <member>]
  check <file> <card> [--add <item>]... [--done <item>]... [--undone <item>]... [--delete <item>]...

Boards and the rest: without an option they are listed; one change at a time
  boards <file> [--add n [--starter] | --edit n [--to n] [--desc t] [--checkbox on|off] | --archive n | --unarchive n | --delete n]
        --checkbox off: the cards have no checkbox, and the list a card is in says whether it is done
  lists <file> [--board b] [--add n | --edit n --to n | --archive n | --unarchive n | --delete n]
  labels <file> [--add n [--color c] | --edit n [--to n] [--color c] | --delete n]
  members <file> [--add n [--color c] | --edit n [--to n] [--color c] | --delete n]
  name <file> [new name]
        the name of the workspace

Files
  new <out.html> --name <name> [--from <html>] [--force]
        a new, empty workspace with the app of ${source}
  info <file> [--json]
        header, build id and schema of the app, record counts, problems
  validate <file>
        exit 0 when nothing is in quarantine and there are no orphans; otherwise list them and exit 1
  export <file> --json | --md
        the data object as JSON, or a Markdown outline of boards, lists and cards
  merge <ours> <theirs> [-o <out>]
        merge theirs into ours and repair card numbers; writes ours unless -o is given
  git-merge <base> <ours> <theirs>
        git merge driver: merges the three files, writes the result into ours, exits 0
  update-app <file> --from <html> [--force]
        replace the app code with that of another Planfile file; the data is kept
  version
  self-update [--check]
        put the newest release in place of this program; --check only says whether there is one.
        The only command that uses the network. Not for the tool in Node

Records: everything a file can hold, for scripts
  list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]
        records of one type, in order: id, tab, name
  get <file> <id>
        one record as JSON
  apply <file> --ops <json | @path | -> [--json]
        run operations as one transaction; print the ids of created records. Operations, as a JSON array:
  {"op":"create","type":"card","fields":{"list":"<list id>","title":"..."},"id":"<optional id>"}
  {"op":"update","id":"<id>","fields":{"title":"...","due":null}}        null clears a field
  {"op":"remove","id":"<id>"}        {"op":"restore","id":"<id>"}
  {"op":"move","id":"<id>","parent":"<container id>","before":"<sibling id>"}   or "after"; neither: to the end

Exit codes: 0 success, 1 failure (the file is left as it was), 2 usage error. See docs/AGENTS.md.`
}

const need = (cmd, value, name) => {
  if (typeof value !== 'string' || value === '') throw usageError(cmd + ': ' + name + ' is required (usage: ' + COMMANDS[cmd].usage + ')')
  return value
}
const CARD_VALUES = ['desc', 'due', 'start', 'repeat', 'estimate']
const THING_VALUES = ['add', 'edit', 'to', 'delete']
const thing = (kind, more, flags, usage) => ({
  usage: kind + ' <file> ' + usage,
  args: 1, values: [...THING_VALUES, ...more], flags: ['json', ...flags],
  run: (a, io) => cmdThings({ ...a, file: a._[0], kind }, io),
})
const cards = (verb) => ({ usage: verb + ' <file> <card>... [--json]', args: [2, Infinity], flags: ['json'], run: (a, io) => cmdCards({ file: a._[0], cards: a._.slice(1), verb, json: !!a.json }, io) })

/** name → { usage, args (how many, or [least, most]), values, flags, multi, alias, run(parsed, io) }. */
const COMMANDS = {
  __proto__: null,
  show: { usage: 'show <file> [board] [--all] [--json]', args: [1, 2], flags: ['all', 'json'], run: (a, io) => cmdShow({ ...a, file: a._[0], board: a._[1] }, io) },
  card: { usage: 'card <file> <card> [--json]', args: 2, flags: ['json'], run: (a, io) => cmdCard({ file: a._[0], card: a._[1], json: !!a.json }, io) },
  find: {
    usage: 'find <file> [text] [--board b] [--list l] [--label t]... [--member m]... [--due overdue|week|none] [--open | --done] [--archived] [--json]',
    args: [1, 2], values: ['board', 'list', 'due'], multi: ['label', 'member'], flags: ['open', 'done', 'archived', 'json'],
    run: (a, io) => cmdFind({ ...a, file: a._[0], text: a._[1] }, io),
  },
  add: {
    usage: 'add <file> <title>... [--list l] [--board b] [--top] [--check <item>]... [--desc t] [--due d] [--label t]... [--json]',
    args: [2, Infinity], values: ['list', 'board', ...CARD_VALUES], multi: ['check', 'label', 'member'], flags: ['top', 'json'],
    run: (a, io) => cmdAdd({ ...a, file: a._[0], titles: a._.slice(1) }, io),
  },
  edit: {
    usage: 'edit <file> <card>... [--title t] [--desc t] [--due d] [--label t]... [--unlabel t]... [--json]',
    args: [2, Infinity], values: ['title', ...CARD_VALUES], multi: ['label', 'unlabel', 'member', 'unmember'], flags: ['json'],
    run: (a, io) => cmdEdit({ ...a, file: a._[0], cards: a._.slice(1) }, io),
  },
  move: {
    usage: 'move <file> <card>... --list l [--board b] [--top | --before <card>] [--json]',
    args: [2, Infinity], values: ['list', 'board', 'before'], flags: ['top', 'json'],
    run: (a, io) => cmdMove({ ...a, file: a._[0], cards: a._.slice(1) }, io),
  },
  done: cards('done'),
  undone: cards('undone'),
  archive: cards('archive'),
  unarchive: cards('unarchive'),
  delete: cards('delete'),
  restore: cards('restore'),
  comment: { usage: 'comment <file> <card> <text | -> [--as <member>] [--json]', args: 3, values: ['as'], flags: ['json'], run: (a, io) => cmdComment({ ...a, file: a._[0], card: a._[1], text: a._[2] }, io) },
  check: {
    usage: 'check <file> <card> [--add <item>]... [--done <item>]... [--undone <item>]... [--delete <item>]... [--json]',
    args: 2, multi: ['add', 'done', 'undone', 'remove'], alias: { '--delete': 'remove' }, flags: ['json'],
    run: (a, io) => cmdCheck({ ...a, file: a._[0], card: a._[1] }, io),
  },
  boards: thing('boards', ['desc', 'checkbox', 'archive', 'unarchive'], ['starter'], '[--add n [--starter] | --edit n [--to n] [--desc t] [--checkbox on|off] | --archive n | --unarchive n | --delete n]'),
  lists: thing('lists', ['board', 'archive', 'unarchive'], [], '[--board b] [--add n | --edit n --to n | --archive n | --unarchive n | --delete n]'),
  labels: thing('labels', ['color'], [], '[--add n [--color c] | --edit n [--to n] [--color c] | --delete n]'),
  members: thing('members', ['color'], [], '[--add n [--color c] | --edit n [--to n] [--color c] | --delete n]'),
  name: { usage: 'name <file> [new name]', args: [1, 2], run: (a, io) => cmdName({ file: a._[0], name: a._[1] }, io) },
  new: {
    usage: 'new <out.html> --name <name> [--from <html>] [--force]',
    args: 1, values: ['name', 'from'], flags: ['force'],
    run: (a, io) => cmdNew({ out: a._[0], name: need('new', a.name, '--name'), from: a.from === undefined ? null : a.from, force: !!a.force }, io),
  },
  info: {
    usage: 'info <file> [--json]',
    args: 1, flags: ['json'],
    run: (a, io) => cmdInfo({ file: a._[0], json: !!a.json }, io),
  },
  validate: {
    usage: 'validate <file>',
    args: 1,
    run: (a, io) => cmdValidate({ file: a._[0] }, io),
  },
  list: {
    usage: 'list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]',
    args: 1, values: ['type'], multi: ['where'], flags: ['json', 'deleted', 'archived'],
    run: (a, io) => cmdList({ file: a._[0], type: need('list', a.type, '--type'), where: a.where, json: !!a.json, deleted: !!a.deleted, archived: !!a.archived }, io),
  },
  get: {
    usage: 'get <file> <id>',
    args: 2,
    run: (a, io) => cmdGet({ file: a._[0], id: a._[1] }, io),
  },
  apply: {
    usage: 'apply <file> --ops <json | @path | -> [--json]',
    args: 1, values: ['ops'], flags: ['json'],
    run: (a, io) => cmdApply({ file: a._[0], ops: need('apply', a.ops, '--ops'), json: !!a.json }, io),
  },
  merge: {
    usage: 'merge <ours> <theirs> [-o <out>]',
    args: 2, values: ['out'], alias: { '-o': 'out' },
    run: (a, io) => cmdMerge({ ours: a._[0], theirs: a._[1], out: a.out === undefined ? null : a.out }, io),
  },
  'git-merge': {
    usage: 'git-merge <base> <ours> <theirs>',
    args: 3,
    run: (a, io) => cmdGitMerge({ base: a._[0], ours: a._[1], theirs: a._[2] }, io),
  },
  'update-app': {
    usage: 'update-app <file> --from <html> [--force]',
    args: 1, values: ['from'], flags: ['force'],
    run: (a, io) => cmdUpdateApp({ file: a._[0], from: io.embedded && a.from === undefined ? null : need('update-app', a.from, '--from'), force: !!a.force }, io),
  },
  'self-update': { usage: 'self-update [--check]', args: 0, flags: ['check'], run: (a, io) => cmdSelfUpdate({ check: !!a.check }, io) },
  export: {
    usage: 'export <file> --json | --md',
    args: 1, flags: ['json', 'md'],
    run: (a, io) => cmdExport({ file: a._[0], json: !!a.json, md: !!a.md }, io),
  },
}

/** Options and positional arguments of one command. `--name value` and `--name=value` both work; `--` ends the options. */
function parseArgs(cmd, argv) {
  const spec = COMMANDS[cmd]
  const values = spec.values || []
  const flags = spec.flags || []
  const multi = spec.multi || []
  const alias = spec.alias || {}
  const bad = (message) => usageError(cmd + ': ' + message + ' (usage: ' + spec.usage + ')')
  const out = { _: [] }
  for (const name of multi) out[name] = []
  let literal = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (literal || arg === '-' || !arg.startsWith('-')) {
      out._.push(arg)
      continue
    }
    if (arg === '--') {
      literal = true
      continue
    }
    let name = arg
    let inline
    const eq = arg.indexOf('=')
    if (arg.startsWith('--') && eq > 0) {
      name = arg.slice(0, eq)
      inline = arg.slice(eq + 1)
    }
    const key = Object.hasOwn(alias, name) ? alias[name] : name.startsWith('--') ? name.slice(2) : null
    if (key !== null && flags.includes(key)) {
      if (inline !== undefined) throw bad(name + ' takes no value')
      out[key] = true
    } else if (key !== null && (values.includes(key) || multi.includes(key))) {
      let value = inline
      if (value === undefined) {
        if (i + 1 >= argv.length) throw bad(name + ' needs a value')
        value = argv[++i]
      }
      if (multi.includes(key)) out[key].push(value)
      else out[key] = value
    } else throw bad('unknown option ' + name)
  }
  const [least, most] = Array.isArray(spec.args) ? spec.args : [spec.args, spec.args]
  if (out._.length < least) throw bad('missing argument')
  if (out._.length > most) throw bad('unexpected argument ' + JSON.stringify(out._[most]))
  return out
}

/**
 * Run one command. Returns the exit code: 0 success, 1 failure, 2 usage error. A failure prints exactly one line,
 * `planfile: <message>`, on standard error. `io` is what src/cli/files.js, context, describes; beside that `debug`
 * asks for the stack of an internal error, and `source` is for the text of `help`.
 */
export function runCli(argv, io) {
  try {
    if (argv.length === 0) throw usageError('no command given (try --help)')
    const cmd = argv[0]
    const options = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv
    if (cmd === 'help' || options.includes('--help') || options.includes('-h')) {
      io.out(usageText(io.program, io.source))
      return 0
    }
    if (cmd === 'version' || cmd === '--version') {
      io.out('planfile ' + APP_VERSION)
      return 0
    }
    if (!COMMANDS[cmd]) throw usageError('unknown command ' + JSON.stringify(cmd) + ' (try --help)')
    return COMMANDS[cmd].run(parseArgs(cmd, argv.slice(1)), io).code
  } catch (e) {
    const code = e && typeof e.code === 'string' ? e.code : null
    if (code === null) {
      // not a failure this tool raises on purpose: a bug. Still one line; the stack only when asked for.
      io.err('planfile: internal error: ' + oneLine((e && e.message) || e))
      if (io.debug && e && e.stack) io.err(e.stack)
      return 1
    }
    io.err('planfile: ' + oneLine(e.message) + ' (' + code + ')')
    return code === 'E_USAGE' ? 2 : 1
  }
}
