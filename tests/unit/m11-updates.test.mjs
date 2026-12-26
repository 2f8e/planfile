// M11, new versions (docs/DECISIONS.md 45): what needs no browser, and the workflows that make a release.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../lib/assert.mjs'
import { notesOf } from '../../tools/release-notes.mjs'
import { nextCheck, versionOf } from '../../src/platform/updates.js'
import { menuRows, notices } from '../../src/app/board/filewords.js'

const t = suite('m11-updates-unit')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8')

t.eq(['v1.2.3', 'v0.2.0', '1.2.3', 'v1.2', 'v1.2.3-beta', 'v1.2.3/../x', '', null, 7].map(versionOf), ['1.2.3', '0.2.0', null, null, null, null, null, null, null], 'versionOf: a tag of three numbers is a release, nothing else is')

const H = 3600 * 1000
const now = 1000 * H
t.eq([nextCheck(now, 0, 0), nextCheck(now, now, now), nextCheck(now, now - 5 * H, 0), nextCheck(now, now - 13 * H, 0), nextCheck(now, now - 13 * H, now), nextCheck(now, now + 500 * H, 0)], [4000, 12 * H, 7 * H, 4000, H / 2, 4000], 'nextCheck: seconds after the first load, then 12 hours after an answer, half an hour after a try that failed; a clock set back changes nothing')

const version = JSON.parse(read('package.json')).version
t.ok(read('src/core/version.js').includes("\nexport const APP_VERSION = '" + version + "'\n"), 'package.json and src/core/version.js name the same version')
const log = '# C\n\nintro\n\n## 1.10.0\n\nten\n\n### Part\n\n- a\n\n## 1.1.0\n\none\n\n## 1.0.0\n'
t.eq(['1.10.0', '1.1.0', '1.0.0', '1.1', '2.0.0'].map((v) => notesOf(log, v)), ['ten\n\n### Part\n\n- a', 'one', '', '', ''], 'notesOf: the section of just that version, with its own headings')
t.ok(notesOf(read('CHANGELOG.md'), version).length > 100, 'CHANGELOG.md says what is in version ' + version + ', which is the text of its release')
const updates = read('src/platform/updates.js')
t.eq(Array.from(new Set(updates.match(/https:\/\/[a-z.]+/g))).sort(), ['https://api.github.com', 'https://github.com', 'https://raw.githubusercontent.com'], 'updates.js names three hosts, all of them GitHub\u2019s')
t.ok(updates.includes("/planfile.html'") && read('.github/workflows/release.yml').includes('git add -f planfile.html'), 'the file the app fetches is the one the workflow puts under the tag')

// every test file belongs to a part of the workflow
const parts = Array.from(read('.github/workflows/tests.yml').matchAll(/^ +files: (.+)$/gm), (m) => m[1].trim().split(/\s+/))
const files = ['unit', 'browser'].flatMap((dir) => fs.readdirSync(path.join(ROOT, 'tests', dir)).filter((name) => name.endsWith('.test.mjs')).map((name) => 'tests/' + dir + '/' + name))
t.eq(files.filter((file) => parts.filter((words) => words.some((word) => file.includes(word))).length !== 1), [], 'every test file runs in exactly one part of tests.yml')

// the words
const env = (over) => ({ state: 'linked', dirty: false, saving: false, fileName: 'plan.html', lastSavedAt: null, error: null, frozen: false, draft: null, canPick: true, canSavePick: true, reload: null, server: null, update: { current: '0.2.0', version: '0.3.0', newer: true, put: false, auto: true, at: 1 }, storageOff: false, skew: null, problems: 0, orphans: 0, journal: 0, dismissed: [], diagnostics: true, now: Date.now(), ...over })
const row = (over) => menuRows(env(over)).find((r) => r.id === 'update')
const names = (over) => notices(env(over)).map((n) => n.name)
t.eq([names({}), names({ dismissed: ['update'] }), names({ update: { newer: false } }), names({ reload: 'app-updated' }), names({ frozen: true })], [['update'], [], [], ['reload'], ['readonly']], 'a newer version is a notice, until it is put away, or a reload is asked for')
t.eq([row({}).badge, row({ state: 'unlinked' }).off, row({ state: 'unsupported' }).off, row({ update: { newer: false } }).badge], ['0.3.0', null, null, ''], 'the row says which version, and works without a connected file')
t.eq([row({ state: 'unlinked', update: { newer: false } }).off, row({ state: 'readonly-newer', frozen: true }).off], [null, null], 'it is never dimmed: it leads to Settings, which says what is possible (DECISIONS 52)')
t.done()
