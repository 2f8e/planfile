// The everyday commands through a real process, on a real file: what m17-cards.test.mjs cannot see, because it runs
// them inside Node. With PLANFILE_TOOL=<path> it tries the small program of a release (tools/native), whose engine is
// not Node's: its dates, its handling of letters, its arguments and its standard input. A release runs it that way.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { buildHtml } from '../../tools/build.mjs'

const t = suite('m17-program')
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const [TOOL, FIRST] = process.env.PLANFILE_TOOL ? [process.env.PLANFILE_TOOL, []] : [process.execPath, [join(ROOT, 'tools', 'planfile.mjs')]]
const DIR = mkdtempSync(join(tmpdir(), 'planfile-program-'))
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }))
writeFileSync(join(DIR, 'app.html'), (await buildHtml()).html)

function run(args, { input, env } = {}) {
  const r = spawnSync(TOOL, [...FIRST, ...args], { cwd: DIR, encoding: 'utf8', input, env: { ...process.env, ...env } })
  return { code: r.status, out: r.stdout.replace(/\n$/, ''), err: r.stderr }
}
/** A command on the file that has to work. */
function f(cmd, ...args) {
  const r = run([cmd, 'w.html', ...args])
  if (r.code !== 0) t.ok(false, cmd + ' ' + args.join(' ') + ' works', r.err)
  return r.out
}
const card = (said) => JSON.parse(f('card', said, '--json'))
const show = () => JSON.parse(f('show', '--json')).boards.map((b) => b.lists.map((l) => l.cards.map((c) => c.num)))

t.eq(run(['new', 'w.html', '--name', 'Prüfung 🌱', '--from', 'app.html']).code, 0, 'a new file')
f('boards', '--add', 'Größe', '--starter')
f('labels', '--add', 'Bug', '--color', 'red')
f('members', '--add', 'Zoë')

f('add', 'Käse 🧀', '日本語', 'Third', '--member', 'zoe\u0308', '--label', 'BUG', '--check', 'One', '--estimate', '2.5')
t.eq([card('käse 🧀').members, card('日本語').labels, card('3').estimate, card('3').checklist.length], [['Zoë'], ['Bug'], 2.5, 1], 'names are found whatever their capitals and however an accent is written')
t.eq(run(['members', 'w.html', '--add', 'ZOË']).code, 1, 'a name that differs only in its capitals is taken, as in the app')

t.eq(run(['edit', 'w.html', '3', '--desc', '-'], { input: 'Zeile ü\r\nzwei <b>\n' }).code, 0, 'a text from standard input')
t.eq(card('3').desc, 'Zeile ü\nzwei <b>', 'arrives as it was sent')

f('move', '3', '1', '--list', 'doing')
t.eq(show(), [[[2], [3, 1], []]], 'move')
f('move', '2', '--list', 'done')
t.eq([card('2').done, show()], [true, [[[], [3, 1], [2]]]], 'into the list that marks cards done')
f('archive', '3')
t.eq([f('find', '--archived').includes('#3 Third'), show()], [true, [[[], [1], [2]]]], 'archive and find')
f('unarchive', '3')
f('delete', '3')
t.eq(run(['card', 'w.html', '3']).code, 1, 'delete')
f('restore', '3')
f('comment', '3', 'Gut gemacht 👍', '--as', 'Zoë')
f('check', '3', '--done', 'one', '--add', 'Two')
const third = card('3')
t.eq([third.comments[0].by, third.comments[0].body, third.checklist.map((k) => k.done), Math.abs(Date.parse(third.comments[0].at) - Date.now()) < 60000], ['Zoë', 'Gut gemacht 👍', [true, false], true], 'restore, comment and checklist')

// a date is that of the place where the person is
const day = (zone, ahead = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + ahead * 86400000)
const ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'] // 14 hours ahead and 11 behind: never on the same day
const dues = ZONES.map((zone) => {
  const was = day(zone)
  run(['edit', 'w.html', '1', '--due', 'today'], { env: { TZ: zone } })
  run(['edit', 'w.html', '2', '--due', '+3d'], { env: { TZ: zone } })
  return { zone, was, today: card('1').due, later: card('2').due }
})
if (process.platform !== 'win32') {
  t.ok(dues.every((d) => [d.was, day(d.zone)].includes(d.today)) && dues[0].today !== dues[1].today, '"today" is the day where the person is, not in Greenwich', JSON.stringify(dues))
  t.ok(dues.every((d) => Math.round((Date.parse(d.later) - Date.parse(d.today)) / 86400000) === 3), '+3d counts from there', JSON.stringify(dues))
}

f('edit', '1', '--due', '2020-01-31', '--repeat', 'monthly')
f('done', '1')
const next = JSON.parse(f('find', 'käse', '--open', '--json'))[0]
t.ok(next && next.due > day('Pacific/Pago_Pago') && card('1').repeat === 'never', 'a repeating card gets its next one, after today', JSON.stringify(next))

const bad = run(['edit', 'w.html', '1', '--due', 'someday'])
t.ok(bad.code === 2 && bad.out === '' && /^planfile: not a date[^\n]*\n$/.test(bad.err), 'a mistake is one line and exit code 2', JSON.stringify(bad))
t.eq(run(['validate', 'w.html']).code, 0, 'the file is valid after all of it')
t.eq(readdirSync(DIR).filter((name) => name.endsWith('.tmp')), [], 'and no temporary file is left')
t.ok(readFileSync(join(DIR, 'w.html'), 'utf8').includes('<title>Prüfung 🌱</title>'), 'the file is UTF-8 with its name in the title')

t.done()
