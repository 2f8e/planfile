// Milestone 0: the build tool (tools/build.mjs). Rules B1 to B6, every module rule of spec 5.1, F1 and F7 on the built
// file, and the command line. Source trees that break a rule are made in a temp folder and built with `root`.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { emptyData, extractDataText, extractParts, parseDataText, renderFile, serializeData, spliceFile } from '../../src/core/format.js'
import { replaceApp } from '../../src/core/upgrade.js'
import { APP_VERSION, SCHEMA } from '../../src/core/version.js'
import {
  BuildError, ENTRY, MAX_BYTES, analyzeModule, buildHtml, bundleSources, checkBuild, checkSources, intoFile, main, moduleVar, tokenize,
} from '../../tools/build.mjs'
import { suite } from '../lib/assert.mjs'

const t = suite('m0-build')
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUILD = join(REPO, 'tools', 'build.mjs')
const TMP = mkdtempSync(join(tmpdir(), 'planfile-m0-build-'))
const sha12 = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)
const bytesOf = (text) => Buffer.byteLength(text, 'utf8')

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

let trees = 0
const put = (root, rel, text) => {
  const file = join(root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const copyReal = (root, rel) => {
  const to = join(root, ...rel.split('/'))
  mkdirSync(dirname(to), { recursive: true })
  cpSync(join(REPO, ...rel.split('/')), to)
}
/** The real modules that `rels` import, directly or not. */
function closure(rels) {
  const seen = new Set()
  const visit = (rel) => {
    if (seen.has(rel)) return
    seen.add(rel)
    const text = readFileSync(join(REPO, ...rel.split('/')), 'utf8').replace(/\r\n?/g, '\n')
    for (const imp of analyzeModule(rel, text).imports) {
      const parts = rel.split('/').slice(0, -1)
      for (const step of imp.spec.split('/')) {
        if (step === '..') parts.pop()
        else if (step !== '.') parts.push(step)
      }
      visit(parts.join('/'))
    }
  }
  rels.forEach(visit)
  return Array.from(seen).sort()
}
/**
 * A source tree in a fresh temp folder. `files` maps repo-relative paths to text. A small version.js, one CSS file
 * and an entry module are there unless `files` replaces them. With `core`, the real modules the build needs to
 * render a file (format.js, migrate.js, the test migration and what they import) and the real CSS are copied in.
 * `real` names more real modules to copy, with what they import.
 */
function tree(files = {}, { core = false, real = [] } = {}) {
  const root = join(TMP, 'tree' + trees++)
  copyReal(root, 'package.json')
  put(root, 'src/core/version.js', "export const APP_VERSION = '1.2.3'\nexport const SCHEMA = 7\n")
  put(root, 'src/css/order.txt', 'a.css\n')
  put(root, 'src/css/a.css', 'body { margin: 0 }\n')
  put(root, 'src/app/main.js', "import { APP_VERSION } from '../core/version.js'\nwindow.planfile = { version: APP_VERSION }\n")
  const wanted = core ? ['src/core/format.js', 'src/core/migrate.js', 'src/core/version.js', 'tests/lib/next-migration.js', ...real] : real
  for (const rel of closure(wanted)) copyReal(root, rel)
  if (core) {
    rmSync(join(root, 'src', 'css'), { recursive: true })
    cpSync(join(REPO, 'src', 'css'), join(root, 'src', 'css'), { recursive: true })
  }
  for (const rel of Object.keys(files)) put(root, rel, files[rel])
  return root
}
/** A tree whose entry imports `src/app/bad.js` (and `src/app/ok.js` exists to be imported). */
const withBad = (bad, extra = {}) =>
  tree({
    'src/app/main.js': "import { x } from './bad.js'\nwindow.x = x\n",
    'src/app/ok.js': 'export const ok = 1\nexport function fine() {}\n',
    'src/app/bad.js': bad,
    ...extra,
  })
/** A tree with a module in src/core that the entry imports. */
const withCore = (text, name = 'dirty.js') =>
  tree({
    'src/app/main.js': "import { x } from '../core/" + name + "'\nwindow.x = x\n",
    ['src/core/' + name]: text,
  })
const withCss = (text) => tree({ 'src/css/a.css': text })

/** The problems a build of `root` fails with, or null when it builds. */
function buildProblems(root, opts = {}) {
  try {
    bundleSources({ root, ...opts })
    return null
  } catch (err) {
    if (err instanceof BuildError) return err.problems
    throw err
  }
}
/** One assertion: checkSources reports a violation matching `pattern`, and the build fails with it too. */
async function violates(name, root, pattern) {
  const listed = await checkSources({ root })
  const failed = buildProblems(root) || []
  const ok = listed.some((p) => pattern.test(p)) && failed.some((p) => pattern.test(p))
  return t.ok(ok, name, 'want ' + pattern + ' checkSources: ' + JSON.stringify(listed) + ' build: ' + JSON.stringify(failed))
}
/** One assertion: the tree has no violation and builds. */
async function clean(name, root) {
  const listed = await checkSources({ root })
  const failed = buildProblems(root)
  return t.ok(listed.length === 0 && failed === null, name, 'checkSources: ' + JSON.stringify(listed) + ' build: ' + JSON.stringify(failed))
}
/** One assertion: buildHtml rejects with a BuildError whose problems match `pattern`. */
async function buildRejects(name, opts, pattern) {
  try {
    await buildHtml(opts)
  } catch (err) {
    const ok = err instanceof BuildError && err.problems.some((p) => pattern.test(p))
    return t.ok(ok, name, 'failed with ' + ((err && err.message) || err) + ', want ' + pattern)
  }
  return t.ok(false, name, 'the build did not fail')
}

/**
 * Run a bundle's script the way the page would: a fresh context whose global is `window`, with just enough DOM for
 * the app's entry module. `html` is the built file the script came from. Returns { window, app, error }.
 */
function runScript(js, html) {
  const parts = html ? extractParts(html) : null
  const text = (s) => ({ textContent: s })
  const app = { textContent: '' }
  const elements = { 'planfile-app': app }
  const metas = {}
  if (parts) {
    elements['planfile-data'] = text('\n' + extractDataText(html) + '\n')
    elements['planfile-css'] = text(parts.css)
    elements['planfile-js'] = text(parts.js)
    for (const [name, content] of [['planfile-build', parts.build], ['planfile-schema', String(parts.schema)]]) {
      metas['meta[name="' + name + '"]'] = { content, getAttribute: (attr) => (attr === 'content' ? content : null) }
    }
  }
  const document = {
    title: parts ? parts.title : '',
    querySelector: (selector) => metas[selector] || null,
    getElementById: (id) => elements[id] || null,
  }
  const window = { document, console, setTimeout, clearTimeout, queueMicrotask, structuredClone, TextEncoder, TextDecoder, URL }
  window.window = window
  vm.createContext(window)
  let error = null
  try {
    vm.runInContext(js, window, { filename: 'planfile-js' })
  } catch (err) {
    error = err
  }
  return { window, app, error }
}
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

const run = (args, opts = {}) => spawnSync(process.execPath, [BUILD, ...args], { encoding: 'utf8', cwd: REPO, ...opts })
const oneLine = (s) => s.endsWith('\n') && s.indexOf('\n') === s.length - 1

try {
  // -------------------------------------------------------------------------------------------------------------------
  // The real build: B1, B2, F1, F7, layout

  const real = await buildHtml()
  const again = await buildHtml()
  const parts = extractParts(real.html)
  const dataText = extractDataText(real.html)

  t.ok(real.html === again.html && Buffer.from(real.html).equals(Buffer.from(again.html)), 'B1 two builds of the same sources are byte-identical')
  {
    // B1 "no timestamps": the output must not depend on the clock at all
    const RealDate = Date
    const past = 978307200000
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        if (args.length) super(...args)
        else super(past)
      }
      static now() {
        return past
      }
    }
    let frozen
    try {
      frozen = await buildHtml()
    } finally {
      globalThis.Date = RealDate
    }
    t.ok(frozen.html === real.html, 'B1 no timestamp: a build with the clock set to 2001 gives the same bytes')
  }
  t.ok(!real.html.includes(REPO) && !real.html.includes(TMP), 'B1 no absolute path in the output')
  t.ok(!real.html.includes('\r') && real.html.charCodeAt(0) !== 0xfeff, 'B1 line endings are \\n and there is no byte order mark')
  {
    // the same sources in another folder
    const root = join(TMP, 'copy')
    for (const rel of closure([ENTRY, 'src/core/format.js'])) copyReal(root, rel)
    copyReal(root, 'package.json')
    cpSync(join(REPO, 'src', 'css'), join(root, 'src', 'css'), { recursive: true })
    const copy = await buildHtml({ root })
    t.ok(copy.html === real.html, 'B1 the same sources in another folder give the same bytes')
  }

  t.eq(parts.build, APP_VERSION + '+' + sha12(parts.css + parts.js), 'B2 build id is APP_VERSION + first 12 hex of sha256(css + js), from the parts extracted out of the file')
  t.ok(/^[0-9A-Za-z.-]+\+[0-9a-f]{12}$/.test(real.build) && real.build === parts.build, 'B2 buildHtml returns the build id that is in the file')
  t.ok(real.html.includes('<meta name="planfile-build" content="' + real.build + '">'), 'B2 the build id is in the planfile-build meta element')
  t.ok(real.css === parts.css && real.js === parts.js, 'B2 buildHtml returns the css and js exactly as the file holds them')
  t.eq([real.schema, parts.schema], [SCHEMA, SCHEMA], 'the schema number of the build is SCHEMA from src/core/version.js')
  t.ok(real.html.includes('<meta name="planfile-schema" content="' + SCHEMA + '">'), 'the schema number is in the planfile-schema meta element')
  {
    const order = readFileSync(join(REPO, 'src', 'css', 'order.txt'), 'utf8')
    const a = tree({}, { core: true })
    const b = tree({ 'src/css/zz-extra.css': 'p { color: red }', 'src/css/order.txt': order + 'zz-extra.css\n' }, { core: true })
    const c = tree({ 'src/app/main.js': "import { APP_VERSION } from '../core/version.js'\nwindow.planfile = { version: APP_VERSION, more: 1 }\n" }, { core: true })
    const [ba, bb, bc] = [await buildHtml({ root: a }), await buildHtml({ root: b }), await buildHtml({ root: c })]
    t.ok(ba.js === bb.js && ba.build !== bb.build, 'B2 a change in the CSS alone changes the build id')
    t.ok(ba.css === bc.css && ba.build !== bc.build, 'B2 a change in the script alone changes the build id')
    t.eq(bb.css, ba.css + 'p { color: red }\n', 'CSS files are concatenated in the order of src/css/order.txt')
  }

  t.ok(renderFile({ ...parts, dataText }) === real.html, 'F7 renderFile with the parts and data text extracted from the built file reproduces it byte for byte')
  {
    const data = real.html.indexOf(' id="planfile-data"')
    const script = real.html.indexOf('<script id="planfile-js">')
    t.ok(data > 0 && script > data, 'F1 the data block comes before the app script')
  }
  t.ok(real.html.startsWith('<!DOCTYPE html>\n'), 'the output starts with <!DOCTYPE html>')
  t.ok(real.html.endsWith('</html>\n'), 'the output ends with a newline')
  t.eq(dataText, serializeData(emptyData(SCHEMA)), 'the seed data is serializeData(emptyData(SCHEMA))')
  {
    const seed = parseDataText(dataText)
    t.eq(
      [seed.schema, seed.docId, seed.rev, seed.records, seed.quarantine],
      [SCHEMA, null, 0, [{ id: 'ws', type: 'workspace', c: '000000000000bld' }], []],
      'the seed data is an empty workspace: docId null, one ws record stamped by client 0bld at time zero',
    )
  }
  t.eq(parts.title, 'Planfile', 'the title of a built file is Planfile')

  // -------------------------------------------------------------------------------------------------------------------
  // The real bundle: its shape. (It is not run here: the real entry boots the app and needs a browser. Bundles are
  // run below with fixture entries; the browser tests cover the real boot.)

  t.eq(real.modules[real.modules.length - 1], ENTRY, 'the entry module src/app/main.js is the last module of the bundle')
  t.eq(moduleVar('src/core/clock.js'), '__m_src_core_clock', 'module variable is __m_ + the path without .js, non-alphanumerics as _')
  t.ok(
    real.modules.every((rel) => real.js.split('const ' + moduleVar(rel) + ' = (() => {').length === 2),
    'each module of the bundle is wrapped once as const __m_<name> = (() => { … })()',
  )
  t.ok(/^\n\(function \(\) \{\n'use strict';\n/.test(real.js) && real.js.endsWith('\n})();\n'), 'the modules sit in one function that starts with use strict')
  {
    let parsed = true
    try {
      new vm.Script(real.js)
    } catch {
      parsed = false
    }
    t.ok(parsed, 'the bundle parses as a classic script: no import or export statement is left')
  }
  {
    // A built file really runs: a fixture tree (the real core modules, CSS and template) whose entry does what a
    // boot does first: read the build id from its own page and publish version, build and schema.
    const root = tree({
      'src/app/main.js': [
        "import { APP_VERSION, SCHEMA } from '../core/version.js'",
        '',
        "const meta = document.querySelector('meta[name=\"planfile-build\"]')",
        'const build = meta ? meta.content : APP_VERSION',
        'window.planfile = { version: APP_VERSION, build, schema: SCHEMA }',
        "document.getElementById('planfile-app').textContent = 'Planfile ' + build",
        '',
      ].join('\n'),
    }, { core: true })
    const built = await buildHtml({ root })
    const page = runScript(extractParts(built.html).js, built.html)
    const pf = page.window.planfile || {}
    t.ok(page.error === null, 'the bundled script runs in a page-like context without throwing', String(page.error && page.error.stack))
    t.eq([pf.build, page.app.textContent], [built.build, 'Planfile ' + built.build], 'the app sets window.planfile.build to the build id of its own page')
    t.eq([pf.version, pf.schema], [APP_VERSION, SCHEMA], 'the app sets window.planfile.version and .schema from src/core/version.js')
  }

  // -------------------------------------------------------------------------------------------------------------------
  // A tree of 33 modules with awkward syntax: the bundle must behave exactly like the modules do in Node

  {
    const files = {}
    const deps = {}
    for (let i = 0; i < 30; i++) {
      const rel = 'src/lib/chain' + i + '.js'
      const older = "import { value as b, describe as before } from './chain" + (i - 2) + ".js'"
      const newer = "import { value as a } from './chain" + (i - 1) + ".js'"
      if (i === 0) files[rel] = "// chain 0\nexport const value = 1\nexport function describe() { return '0' }\n"
      else if (i === 1) files[rel] = "// chain 1\nimport { value as a } from './chain0.js'\nexport const value = a + 1\nexport function describe() { return '1' }\n"
      else files[rel] = '// chain ' + i + '\n' + (i % 2 ? older + '\n' + newer : newer + '\n' + older) + "\nexport const value = a + b\nexport function describe() { return before() + '>' + " + i + ' }\n'
      deps[rel] = [i - 1, i - 2].filter((k) => k >= 0).map((k) => 'src/lib/chain' + k + '.js')
    }
    files['src/lib/tricky.js'] = [
      "// Tricky syntax. This comment mentions import { nothing } from './nowhere.js' and export function ghost() {}",
      '/* export const alsoGhost = 1',
      "   import x from 'y'; export default 1; await nothing */",
      'const seen = []',
      'export const early = typeof last',
      "import { value as last } from './chain29.js'",
      '[last].forEach((v) => seen.push(v))',
      'import {',
      '  describe,',
      '  value as five,',
      "} from './chain5.js'",
      'export const SEEN = seen',
      'export const TEXT = "import { a } from \'./a.js\'; export const b = 1 // not a comment"',
      'export const QUOTES = \'it\\\'s "quoted" `ticked` /* not a comment */\'',
      'export const RE_QUOTE = /["\'`]/g',
      String.raw`export const RE_SLASH = /[/\\]+|\/\*|\*\//`,
      String.raw`export const RE_CLASS = /[\]/"]\/'/`,
      'export const divide = (a, b) => a / b / 2',
      'export const big = (n) => (62n ** BigInt(n) + 1n) / 2n / 3n',
      'export function template(name) {',
      '  return `multi',
      'line ${name ? `nested ${name.toUpperCase()} ${\'}\'} "q" \'q\'` : "none"} // not a comment',
      '/* nor this */ ${6 / 2} ${/\\d+`/.source} export const no = 1',
      "import { no } from './no.js' \\` \\${x} end`",
      '}',
      'export async function later(x) {',
      '  return (await Promise.resolve(x)) * 2',
      '}',
      'export function* counter(n) {',
      '  for (let i = 0; i < n; i++) yield i',
      '}',
      'export class Box {',
      '  #v',
      '  static made = 0',
      '  constructor(v) {',
      '    this.#v = v',
      '    Box.made++',
      '  }',
      '  get value() { return this.#v }',
      '  async twice() { return await later(this.#v) }',
      '  catch(f) { return f(this.#v) }',
      '  with(v) { return new Box(v) }',
      "  import(x) { return 'import:' + x }",
      '  export() { return { export: 1, import: 2, await: 3, return: 4 } }',
      '}',
      'export const arrow = async (x) => await later(x)',
      'export const pick = (x) => x',
      "  ? /a\\/b/.test('a/b')",
      '  : x / 2 / 3',
      "export const keys = { import: 1, export: 2, default: 3, class: 4, function: 5, 'export const': 6 }",
      String.raw`export const tidy = (s) => { if (s) /=+/.test(s); return s.replace(/\\/g, '/') }`,
      "export const described = describe() + '/' + five + '/' + last",
      'let state = 0',
      'export function bump() { return ++state }',
      '',
    ].join('\n')
    deps['src/lib/tricky.js'] = ['src/lib/chain29.js', 'src/lib/chain5.js']
    files['src/app/compute.js'] = [
      "import { value, describe } from '../lib/chain29.js'",
      "import { TEXT, QUOTES, RE_QUOTE, RE_SLASH, RE_CLASS, SEEN, early, divide, big, template, counter, Box, pick, keys, tidy, described, bump, later, arrow } from '../lib/tricky.js'",
      'export function compute() {',
      '  const box = new Box(21)',
      '  return {',
      '    value, chain: describe(), TEXT, QUOTES, SEEN, early, keys, described,',
      String.raw`    quote: 'a"b\'c` + '`' + String.raw`d'.replace(RE_QUOTE, '_'),`,
      String.raw`    slash: 'a/b\\c/*x*/'.split(RE_SLASH),`,
      '    cls: RE_CLASS.source, half: divide(8, 2), big: String(big(20)), tpl: template("x"), tpl0: template(""), count: Array.from(counter(4)),',
      '    boxValue: box.value, made: Box.made, caught: box.catch((v) => v + 1), withed: box.with(5).value,',
      "    imp: box.import('z'), exp: box.export(), pick1: pick(1), pick0: pick(0), tidy: tidy('a\\\\b'), bumps: [bump(), bump()],",
      '  }',
      '}',
      'export async function computeAsync() {',
      '  const box = new Box(4)',
      '  return { later: await later(5), arrow: await arrow(6), twice: await box.twice() }',
      '}',
      '',
    ].join('\n')
    deps['src/app/compute.js'] = ['src/lib/chain29.js', 'src/lib/tricky.js']
    files['src/app/main.js'] = [
      "import { compute, computeAsync } from './compute.js'",
      'window.result = compute()',
      'computeAsync().then((v) => { window.asyncResult = v }, (e) => { window.asyncError = String(e) })',
      '',
    ].join('\n')
    deps['src/app/main.js'] = ['src/app/compute.js']
    const root = tree(files)

    await clean('5.1 allowed forms pass: export function, async function, function*, const, class; aliased and multi-line imports', root)
    const b = bundleSources({ root })
    const index = (rel) => b.modules.indexOf(rel)
    t.eq(b.modules.slice().sort(), Object.keys(deps).sort(), 'the bundle holds every module reachable from the entry, each once')
    t.ok(Object.keys(deps).every((rel) => deps[rel].every((d) => index(d) >= 0 && index(d) < index(rel))), 'each module comes after everything it imports')
    t.eq(index('src/app/main.js'), b.modules.length - 1, 'the entry module of a tree of 33 modules comes last')
    t.ok(bundleSources({ root }).js === b.js, 'B1 module order and bundle text are stable from one build to the next')

    const native = await import(pathToFileURL(join(root, 'src', 'app', 'compute.js')).href)
    const want = native.compute()
    const wantAsync = await native.computeAsync()
    const page = runScript(b.js)
    await settle()
    t.ok(page.error === null && page.window.asyncError === undefined, 'a bundle of 33 modules runs without throwing', String(page.error && page.error.stack) + ' ' + page.window.asyncError)
    t.eq(page.window.result, want, 'the bundle computes what the modules compute in Node: templates, regex literals, classes, BigInt, hoisted and aliased imports')
    t.eq(page.window.asyncResult, wantAsync, 'export async function and async arrow exports work in the bundle')
    t.eq([want.value, want.early, want.SEEN, want.count, wantAsync], [1346269, 'number', [1346269], [0, 1, 2, 3], { later: 10, arrow: 12, twice: 8 }], 'the differential fixture computed real values')
    t.ok(b.js.includes("import { no } from './no.js'") && b.js.includes('${6 / 2}') && b.js.includes('export function ghost() {}'), 'text inside template literals and comments is left alone')
  }
  {
    const root = tree({
      'src/app/main.js': "import { b } from './b.js'\nimport { a } from './a.js'\nimport { c } from './c.js'\nwindow.x = a + b + c\n",
      'src/app/a.js': "import { c } from './c.js'\nexport const a = c + 1\n",
      'src/app/b.js': "import { d } from './d.js'\nimport { c } from './c.js'\nexport const b = c + d\n",
      'src/app/c.js': 'export const c = 1\n',
      'src/app/d.js': 'export const d = 1\n',
    })
    t.eq(bundleSources({ root }).modules, ['src/app/d.js', 'src/app/c.js', 'src/app/b.js', 'src/app/a.js', 'src/app/main.js'], 'B1 module order is fixed by the sources: depth first from the entry, imports in the order they are written')
  }
  {
    // src/core/order.js is full of BigInt literals (62n, 0n, 1n) and BigInt divisions
    const text = readFileSync(join(REPO, 'src', 'core', 'order.js'), 'utf8')
    const { toks, errors } = tokenize(text)
    const lineAt = (pos) => text.slice(0, pos).split('\n').length
    const big = toks.filter((k) => k.t === 'num' && k.v.endsWith('n'))
    const bigLines = new Set(big.map((k) => lineAt(k.s)))
    const misread = toks.filter((k) => k.t === 're' && bigLines.has(lineAt(k.s))).map((k) => k.v)
    t.ok(errors.length === 0 && big.length >= 10 && big.every((k) => /^\d+n$/.test(k.v)), 'tokenizer: the BigInt literals of src/core/order.js (62n, 0n, 1n) are number tokens', JSON.stringify(errors))
    t.eq(misread, [], 'tokenizer: a division of BigInts in src/core/order.js is not read as a regex literal')
    t.eq(analyzeModule('src/core/order.js', text).problems, [], 'src/core/order.js passes the module rules')
    const root = tree({
      'src/app/main.js': [
        "import { keyBetween, keysBetween } from '../core/order.js'",
        "const a = keyBetween(null, null)",
        "window.keys = [a, keyBetween(a, null), keyBetween(null, a), keyBetween(a, keyBetween(a, null)), keysBetween(null, null, 7), keysBetween(a, keyBetween(a, null), 5)]",
        '',
      ].join('\n'),
    }, { real: ['src/core/order.js'] })
    const { keyBetween, keysBetween } = await import('../../src/core/order.js')
    const a = keyBetween(null, null)
    const want = [a, keyBetween(a, null), keyBetween(null, a), keyBetween(a, keyBetween(a, null)), keysBetween(null, null, 7), keysBetween(a, keyBetween(a, null), 5)]
    const page = runScript(bundleSources({ root }).js)
    t.eq([page.error, page.window.keys], [null, want], 'the bundled src/core/order.js (BigInt arithmetic) gives the same keys as the module does in Node')
  }

  {
    // Every real src/core module in one bundle, the way the full app will import them: each must come out with the
    // same exports as the module has in Node.
    const names = readdirSync(join(REPO, 'src', 'core')).filter((f) => f.endsWith('.js')).sort()
    const lines = ['const seen = {}']
    const want = {}
    for (const f of names) {
      const mod = analyzeModule('src/core/' + f, readFileSync(join(REPO, 'src', 'core', f), 'utf8'))
      const tag = f.replace(/\W/g, '_') + '$'
      const exported = mod.exports.map((e) => e.name)
      lines.push('import {' + exported.map((n) => ' ' + n + ' as ' + tag + n).join(',') + " } from '../core/" + f + "'")
      lines.push('seen[' + JSON.stringify(f) + '] = {' + exported.map((n) => ' ' + n + ': typeof ' + tag + n).join(',') + ' }')
      const native = await import(pathToFileURL(join(REPO, 'src', 'core', f)).href)
      want[f] = Object.fromEntries(Object.keys(native).map((n) => [n, typeof native[n]]))
    }
    lines.push('window.seen = seen', '')
    const root = tree({ 'src/app/main.js': lines.join('\n') }, { real: names.map((f) => 'src/core/' + f) })
    const b = bundleSources({ root })
    const page = runScript(b.js)
    t.eq([page.error, page.window.seen], [null, want], 'all ' + names.length + ' real src/core modules bundle together and export what they export in Node')
    t.eq(b.modules.length, names.length + 1, 'the bundle of all of src/core holds each module once, plus the entry')
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Spec 5.1: every module rule, one tree per violation

  await violates('5.1 default import is reported', withBad("// c\nimport thing from './ok.js'\nexport const x = thing\n"), /^src\/app\/bad\.js:2: default import is not allowed/)
  await violates('5.1 default import by name ({ default as x }) is reported', withBad("import { default as thing } from './ok.js'\nexport const x = thing\n"), /^src\/app\/bad\.js:1: default import is not allowed/)
  await violates('5.1 namespace import (import * as) is reported', withBad("import * as ns from './ok.js'\nexport const x = ns\n"), /^src\/app\/bad\.js:1: namespace import/)
  await violates('5.1 side-effect import without names is reported', withBad("import './ok.js'\nexport const x = 1\n"), /^src\/app\/bad\.js:1: side-effect import is not allowed/)
  await violates('5.1 import that is not relative is reported (node:fs)', withBad("import { readFileSync } from 'node:fs'\nexport const x = readFileSync\n"), /^src\/app\/bad\.js:1: import from 'node:fs' is not relative/)
  await violates('5.1 import that is not relative is reported (a package)', withBad("\n\nimport { thing } from 'some-package'\nexport const x = thing\n"), /^src\/app\/bad\.js:3: import from 'some-package' is not relative/)
  await violates('5.1 import without the .js extension is reported', withBad("import { ok } from './ok'\nexport const x = ok\n"), /^src\/app\/bad\.js:1: import from '\.\/ok' must name a \.js file/)
  await violates('5.1 import of a file that does not exist is reported', withBad("import { ok } from './missing.js'\nexport const x = ok\n"), /^src\/app\/bad\.js:1: import from '\.\/missing\.js': src\/app\/missing\.js does not exist/)
  await violates('5.1 import of a name the module does not export is reported', withBad("import { nope } from './ok.js'\nexport const x = nope\n"), /^src\/app\/bad\.js:1: src\/app\/ok\.js does not export nope/)
  await violates('5.1 dynamic import() is reported', withBad("export const x = 1\nexport function load() {\n  return import('./ok.js')\n}\n"), /^src\/app\/bad\.js:3: dynamic import\(\) is not allowed/)
  await violates('5.1 default export is reported', withBad('export const x = 1\nexport default function () {}\n'), /^src\/app\/bad\.js:2: default export is not allowed/)
  await violates('5.1 export * is reported', withBad("export const x = 1\nexport * from './ok.js'\n"), /^src\/app\/bad\.js:2: export \* is not allowed/)
  await violates('5.1 export { } list is reported', withBad('const x = 1\nconst y = 2\nexport { x, y }\n'), /^src\/app\/bad\.js:3: export \{ \} lists are not allowed/)
  await violates('5.1 export { } from another module is reported', withBad("export const x = 1\nexport { ok } from './ok.js'\n"), /^src\/app\/bad\.js:2: export \{ \} lists are not allowed/)
  await violates('5.1 export let is reported', withBad('export const x = 1\nexport let y = 2\n'), /^src\/app\/bad\.js:2: export let is not allowed/)
  await violates('5.1 export var is reported', withBad('export const x = 1\nexport var y = 2\n'), /^src\/app\/bad\.js:2: export var is not allowed/)
  await violates('5.1 destructuring export (object pattern) is reported', withBad('export const { x, y } = { x: 1, y: 2 }\n'), /^src\/app\/bad\.js:1: destructuring export is not allowed/)
  await violates('5.1 destructuring export (array pattern) is reported', withBad('export const x = 1\nexport const [y] = [2]\n'), /^src\/app\/bad\.js:2: destructuring export is not allowed/)
  await violates('5.1 export const with several bindings is reported', withBad('export const x = 1,\n  y = 2\n'), /^src\/app\/bad\.js:1: export const with several bindings is not allowed/)
  await violates('5.1 an export that is not a declaration is reported', withBad('export const x = 1\nexport async () => {}\n'), /^src\/app\/bad\.js:2: unsupported export/)
  await violates('5.1 top-level await is reported', withBad('const got = await Promise.resolve(1)\nexport const x = got\n'), /^src\/app\/bad\.js:1: top-level await is not allowed/)
  await violates('5.1 top-level await inside a block is reported', withBad('export const x = 1\nif (x) {\n  await Promise.resolve(1)\n}\n'), /^src\/app\/bad\.js:3: top-level await is not allowed/)
  await violates('5.1 top-level for await is reported', withBad('export const x = 1\nfor await (const y of []) {\n  x + y\n}\n'), /^src\/app\/bad\.js:2: top-level await is not allowed/)
  await violates(
    '5.1 import cycle is reported with its path',
    withBad("import { y } from './worse.js'\nexport const x = () => y\n", { 'src/app/worse.js': "import { x } from './bad.js'\nexport const y = () => x\n" }),
    /^src\/app\/worse\.js:1: import cycle: src\/app\/bad\.js -> src\/app\/worse\.js -> src\/app\/bad\.js/,
  )
  await violates('5.1 a module importing itself is an import cycle', withBad("import { x as me } from './bad.js'\nexport const x = () => me\n"), /^src\/app\/bad\.js:1: import cycle: src\/app\/bad\.js -> src\/app\/bad\.js/)
  await violates('5.1 import.meta is reported (the bundle is not a module)', withBad('export const x = import.meta.url\n'), /^src\/app\/bad\.js:1: import\.meta is not allowed/)
  await violates('a top-level return, which would cut the module wrapper short, is reported', withBad('export const x = 1\nif (x) return\n'), /^src\/app\/bad\.js:2: return outside a function/)
  await violates('a module that cannot be tokenized is reported with its line', withBad("export const x = 1\nconst s = 'never closed\n"), /^src\/app\/bad\.js:2: cannot be parsed: unterminated string/)
  t.ok(
    (buildProblems(withBad('export const x = 1\nconst = 5\n')) || []).some((p) => /^src\/app\/bad\.js:2: the bundled script does not parse/.test(p)),
    'a syntax error in a module fails the build with the file and line',
  )
  t.ok(
    (buildProblems(tree({ 'src/core/version.js': "export const APP_VERSION = '1.2.3';\nexport const SCHEMA = 7\n" })) || []).some((p) => /^src\/core\/version\.js:1: must hold the exact lines/.test(p)),
    'src/core/version.js must keep the exact form the build reads and rewrites',
  )

  // src/core is pure
  for (const name of ['window', 'document', 'navigator', 'localStorage', 'indexedDB']) {
    await violates('5.1 src/core must not reference ' + name, withCore('// pure?\nexport function x() {\n  return typeof ' + name + '\n}\n'), new RegExp('^src/core/dirty\\.js:3: src/core must not reference ' + name))
  }
  await violates('5.1 src/core must not call Date.now()', withCore('export const x = () => Date.now()\n'), /^src\/core\/dirty\.js:1: src\/core must not use Date\.now\(\)/)
  await violates('5.1 src/core must not call Math.random()', withCore('export const x = () => Math.random()\n'), /^src\/core\/dirty\.js:1: src\/core must not use Math\.random\(\)/)
  await violates('src/core must not call new Date() without an argument', withCore('export const x = () => new Date()\n'), /^src\/core\/dirty\.js:1: src\/core must not use new Date\(\) without an argument/)
  await clean('5.1 a comment mentioning window in src/core does not fail', withCore('// window, document and navigator are for src/platform\n/* localStorage, indexedDB,\n   Date.now() and Math.random() too */\nexport const x = 1\n'))
  await clean('5.1 a string mentioning window in src/core does not fail', withCore('export const x = \'window.document\' + "navigator localStorage indexedDB Date.now() Math.random()"\n'))
  await clean('5.1 a template literal or a regex mentioning window in src/core does not fail', withCore('export const x = `window ${1 + 1} document` + /indexedDB|window|Date.now()/.source\n'))
  await clean(
    '5.1 a property or object key named like a browser global in src/core does not fail, nor does new Date(ms)',
    withCore('export const x = (o) => [o.document, o?.window, { navigator: 1, localStorage: 2 }, new Date(0).getTime(), Date.parse("2001-01-01"), Math.floor(1.5)]\n'),
  )
  await clean('5.1 src/core/env.js is the one module that may read the real clock and randomness', withCore('export const x = () => Date.now() + Math.random()\n', 'env.js'))
  await clean('5.1 browser globals are fine outside src/core', tree({ 'src/app/main.js': 'window.x = [document, navigator, localStorage, indexedDB, Date.now(), Math.random()]\n' }))
  await clean(
    '5.1 code is told from text: a method named import or catch, keys named export, a return in a method, a regex after a division',
    withBad("export const x = { import(a) { return a }, catch(e) { return e }, export: 1, async with(a) { return await a } }\nexport const y = (a, b) => a / b / /\\//.source.length\n"),
  )

  // the tokenizer, directly
  {
    const kinds = (src) => tokenize(src).toks.filter((k) => k.t === 're' || k.t === 'str' || k.t === 'tpl').map((k) => k.t + ' ' + k.v)
    t.eq(kinds('a / b / c; x = (a + b) / 2 / d; y = z++ / 2 / w; q = 10n / 3n / r'), [], 'tokenizer: divisions are not regex literals')
    t.eq(kinds("x = /a\\/b'/g; if (x) /[/\"]/.test(y); return /`/"), ["re /a\\/b'/g", 're /[/"]/', 're /`/'], 'tokenizer: regex literals may hold quotes, backticks and slashes')
    t.eq(kinds('`a ${ `b ${c / d} "` } \'`'), ['tpl `a ${', 'tpl `b ${', 'tpl } "`', "tpl } '`"], 'tokenizer: template literals nest and may hold quotes')
    t.eq(kinds('// "a" /b/ `c`\n/* \'d\' */ 1'), [], 'tokenizer: comments hold no tokens')
    t.eq(tokenize('62n 0x1Fn 1_000 .5e-3 1.5 7').toks.map((k) => k.t + ' ' + k.v), ['num 62n', 'num 0x1Fn', 'num 1_000', 'num .5e-3', 'num 1.5', 'num 7'], 'tokenizer: BigInt and other number literals are single tokens')
    const mod = analyzeModule('src/app/x.js', "import { a, b as c } from './y.js'\nexport async function f() {}\nexport function* g() {}\nexport class K {}\nexport const v = 1\n")
    t.eq([mod.imports[0].names, mod.exports.map((e) => e.name), mod.problems], [[{ imported: 'a', local: 'a' }, { imported: 'b', local: 'c' }], ['f', 'g', 'K', 'v'], []], 'analyzeModule lists the imported and exported names')
  }

  // -------------------------------------------------------------------------------------------------------------------
  // B3: safe embedding

  const CLOSE = '</' + 'script'
  const COMMENT = '<!' + '--'
  await buildRejects('B3 the build fails when a string in a module holds the closing script tag', { root: withBad("export const x = '" + CLOSE + ">'\n") }, /^src\/app\/bad\.js:1: B3/)
  await buildRejects('B3 the build fails on the closing script tag in upper case', { root: withBad("export const x = 1\nexport const y = '" + CLOSE.toUpperCase() + ">'\n") }, /^src\/app\/bad\.js:2: B3/)
  await buildRejects('B3 the build fails on the closing script tag in mixed case', { root: withBad("export const x = '</" + "ScRiPt >'\n") }, /^src\/app\/bad\.js:1: B3/)
  await buildRejects('B3 the build fails on the closing script tag inside a comment', { root: withBad('export const x = 1 // ' + CLOSE + '>\n') }, /^src\/app\/bad\.js:1: B3/)
  await buildRejects('B3 the build fails when a module holds the HTML comment opener', { root: withBad("export const x = '" + COMMENT + " hidden'\n") }, /^src\/app\/bad\.js:1: B3/)
  await buildRejects('B3 the build fails when the entry module itself holds the closing script tag', { root: tree({ 'src/app/main.js': 'window.x = `' + CLOSE + '>`\n' }) }, /^src\/app\/main\.js:1: B3/)
  await buildRejects('B3 the build fails when the CSS holds the closing style tag', { root: withCss('body { margin: 0 }\n/* </' + 'style> */\n') }, /^src\/css\/a\.css:2: B3: /)
  await buildRejects('B3 the build fails on the closing style tag in mixed case', { root: withCss('p::after { content: "</' + 'StYlE" }\n') }, /^src\/css\/a\.css:1: B3: /)
  await violates('B3 is part of checkSources too', withBad("export const x = '" + CLOSE + ">'\n"), /^src\/app\/bad\.js:1: B3/)
  await clean('B3 the tag written in two pieces passes', withBad("export const x = '</scr' + 'ipt>' + '<!' + '--'\n"))
  t.ok(!/<\/script/i.test(real.js) && !real.js.includes(COMMENT) && !/<\/style/i.test(real.css), 'B3 the real script and CSS hold none of the forbidden sequences')
  t.eq(real.html.split('</' + 'script>').length - 1, 2, 'B3 the built file has exactly two closing script tags: the data block and the app')

  // The CSS sits before the data block, so text that F2 and F5 search for must not be in it either.
  await violates('B3 (F2) the build fails when the CSS holds the data block id', withCss('body { margin: 0 }\n\n/* <x id="planfile-data"> */\n'), /^src\/css\/a\.css:3: B3 \(F2, F5\): the text " id=\\"planfile-data\\""/)
  await violates('B3 (F5) the build fails when the CSS holds a title tag', withCss('/* <title>Not the title</title> */\n'), /^src\/css\/a\.css:1: B3 \(F2, F5\): the text "<title"/)
  await violates('B3 (F5) the build fails when the CSS holds a title tag in upper case', withCss('a::before { content: "<TITLE>" }\n'), /^src\/css\/a\.css:1: B3 \(F2, F5\): the text "<TITLE"/)
  await violates('B3 (F2) the build fails when the CSS holds an opening script tag', withCss('a { color: red }\n/* <' + 'script id="x"> */\n'), /^src\/css\/a\.css:2: B3 \(F2, F5\): the text "<script"/)
  await violates('B3 (F2) the build fails when the CSS holds a closing script tag, in any case', withCss('/* <' + '/SCRIPT> */\n'), /^src\/css\/a\.css:1: B3 \(F2, F5\): the text "<\/SCRIPT"/)
  await buildRejects('B3 (F2) buildHtml rejects a tree whose CSS holds the data block id', { root: withCss('/* id="planfile-data" */\n') }, /^src\/css\/a\.css:1: B3 \(F2, F5\)/)
  await clean('B3 CSS that only mentions the words title, script and planfile-data passes', withCss('#planfile-data, .title, .script-box, [id=planfile-data] { display: none }\n'))
  t.ok(!/<\/?script|<title| id="planfile-data"/i.test(real.css), 'B3 (F2, F5) the real CSS holds no script tag, no title tag and no data block id')
  t.eq(
    [real.html.indexOf(' id="planfile-data"') === real.html.lastIndexOf(' id="planfile-data"', real.html.indexOf('<script id="planfile-js">')), real.html.indexOf('<title>') < real.html.indexOf('<style id="planfile-css">')],
    [true, true],
    'F2, F5 the first data block id and the first title of the built file are the real ones',
  )

  // -------------------------------------------------------------------------------------------------------------------
  // B4: --check

  const checked = await checkBuild()
  t.ok(checked.ok && checked.problems.length === 0, 'B4 the check passes on the real tree', JSON.stringify(checked.problems))
  t.eq([checked.bytes, checked.build], [bytesOf(real.html), real.build], 'B4 the check reports the size and build id of the real build')
  t.eq(await checkSources(), [], 'B4 checkSources finds no violation in the real sources')
  t.eq(MAX_BYTES, 1024 * 1024, 'B4 the default size limit is 1 MB (DECISIONS 38)')
  t.ok(checked.bytes <= MAX_BYTES, 'B4 the real build is within the limit')
  {
    const over = await checkBuild({ maxBytes: checked.bytes - 1 })
    t.ok(!over.ok && over.problems.some((p) => /^B4: the output is \d+ bytes, above the limit of \d+/.test(p)), 'B4 the check fails when the output exceeds the size limit', JSON.stringify(over.problems))
    t.ok((await checkBuild({ maxBytes: checked.bytes })).ok, 'B4 an output exactly at the size limit passes')
  }
  {
    // A build that is not deterministic: this tree's format.js numbers the seed data by call.
    const root = tree({}, { core: true })
    cpSync(join(root, 'src', 'core', 'format.js'), join(root, 'src', 'core', 'format-real.js'))
    put(root, 'src/core/format.js', [
      "import { emptyData as realEmptyData, extractDataText as a, extractParts as b, renderFile as c, serializeData as d } from './format-real.js'",
      'let calls = 0',
      'export function emptyData(schema) {',
      '  calls++',
      '  return { ...realEmptyData(schema), rev: calls }',
      '}',
      'export const extractDataText = a',
      'export const extractParts = b',
      'export const renderFile = c',
      'export const serializeData = d',
      '',
    ].join('\n'))
    const res = await checkBuild({ root })
    t.ok(!res.ok && res.problems.some((p) => /^B1: two builds of the same sources differ/.test(p)), 'B4 the check fails when two builds differ', JSON.stringify(res.problems))
  }
  {
    const root = tree({ 'src/app/unused.js': 'export default 1\n' }, { core: true })
    const res = await checkBuild({ root })
    const builds = await buildHtml({ root }).then(() => true, () => false)
    t.ok(!res.ok && res.problems.some((p) => /^src\/app\/unused\.js:1: default export/.test(p)) && builds, 'B4 the check runs the module rules over every source file, bundled or not', JSON.stringify(res.problems))
  }
  {
    const res = await checkBuild({ root: withBad("export const x = '" + CLOSE + ">'\n") })
    t.ok(!res.ok && res.problems.some((p) => /B3/.test(p)), 'B4 the check runs B3', JSON.stringify(res.problems))
    const fine = await checkBuild({ root: tree({}, { core: true }) })
    t.ok(fine.ok, 'B4 the check passes on a clean tree in another folder', JSON.stringify(fine.problems))
  }

  // -------------------------------------------------------------------------------------------------------------------
  // B5: --test-next

  const next = await buildHtml({ testNext: true })
  const nextParts = extractParts(next.html)
  const register = moduleVar('src/core/migrate.js') + '.migrations[' + SCHEMA + '] = ' + moduleVar('tests/lib/next-migration.js') + '.nextMigration;'
  const entryStart = 'const ' + moduleVar(ENTRY) + ' = (() => {'
  t.eq([next.version, next.build.split('+')[0], nextParts.build], ['99.0.0', '99.0.0', next.build], 'B5 the variant has version 99.0.0')
  t.eq(nextParts.build, '99.0.0+' + sha12(nextParts.css + nextParts.js), 'B5 the variant has its own build id (B2)')
  t.eq([next.schema, nextParts.schema], [SCHEMA + 1, SCHEMA + 1], 'B5 the variant has schema = the real schema + 1')
  t.eq(parseDataText(extractDataText(next.html)).schema, SCHEMA + 1, "B5 the variant's data block says the variant's schema")
  t.ok(next.js.includes("const APP_VERSION = '99.0.0'\n") && next.js.includes('const SCHEMA = ' + (SCHEMA + 1) + '\n'), 'B5 APP_VERSION and SCHEMA are rewritten inside the bundled text of src/core/version.js')
  t.ok(readFileSync(join(REPO, 'src', 'core', 'version.js'), 'utf8').includes("export const APP_VERSION = '" + APP_VERSION + "'"), 'B5 the source file src/core/version.js is not touched')
  t.ok(next.modules.includes('src/core/migrate.js') && next.modules.includes('tests/lib/next-migration.js') && next.modules[next.modules.length - 1] === ENTRY, 'B5 migrate.js and the test migration are in the variant, before the entry module')
  {
    const at = next.js.indexOf(register)
    const after = (rel) => next.js.indexOf('const ' + moduleVar(rel) + ' = (() => {')
    t.ok(
      at > after('src/core/migrate.js') && at > after('tests/lib/next-migration.js') && at < next.js.indexOf(entryStart) && next.js.split(register).length === 2,
      'B5 the registration statement comes once, after both modules and before the entry module',
    )
  }
  t.ok(!real.modules.includes('tests/lib/next-migration.js') && !real.js.includes(register), 'B5 the normal build does not hold the test migration')
  t.ok(renderFile({ ...nextParts, dataText: extractDataText(next.html) }) === next.html, 'B5 the variant round-trips through renderFile too (F7)')
  t.ok((await buildHtml({ testNext: true })).html === next.html && next.html !== real.html, 'B5 the variant is deterministic (B1) and differs from the normal build')
  {
    // Run a variant in node:vm. The entry is a fixture, not the real app (which needs a browser): it publishes
    // version, build and schema as a boot does, notes which migrations exist at the moment it starts, and hands out
    // the bundled migrate.js. The tree holds the real core modules and the real test migration.
    const root = tree({
      'src/app/main.js': [
        "import { migrations, migrateData } from '../core/migrate.js'",
        "import { APP_VERSION, SCHEMA } from '../core/version.js'",
        "const meta = document.querySelector('meta[name=\"planfile-build\"]')",
        'window.planfile = { version: APP_VERSION, build: meta ? meta.content : APP_VERSION, schema: SCHEMA }',
        'window.atStart = Object.keys(migrations)',
        'window.migrate = { migrations, migrateData }',
        '',
      ].join('\n'),
    }, { core: true })
    const variant = await buildHtml({ root, testNext: true })
    const page = runScript(extractParts(variant.html).js, variant.html)
    const migrate = page.window.migrate || { migrations: {} }
    t.ok(
      typeof migrate.migrations[SCHEMA] === 'function' && migrate.migrations[SCHEMA + 1] === undefined && JSON.stringify(page.window.atStart) === JSON.stringify([String(SCHEMA)]),
      'B5 evaluating the variant registers the migration for the real schema, before the entry module runs',
      'at start: ' + JSON.stringify(page.window.atStart) + ' error: ' + page.error,
    )
    const out = migrate.migrateData ? migrate.migrateData(JSON.parse(dataText), SCHEMA + 1) : {}
    const ws = ((out.data && out.data.records) || []).find((r) => r.id === 'ws') || {}
    t.eq([out.migrated, out.data && out.data.schema, ws.note, ws.fu], [true, SCHEMA + 1, 'migrated', { note: '000000000000mig' }], 'B5 the registered migration adds note "migrated" to the workspace record of real-schema data')
    const pf = page.window.planfile || {}
    t.eq([page.error, pf.version, pf.schema, pf.build], [null, '99.0.0', SCHEMA + 1, variant.build], 'B5 the variant app runs and reports version 99.0.0, the next schema and its build id')
  }
  {
    // The same through an app that uses the migration at start-up, built both ways.
    const root = tree({
      'src/app/main.js': [
        "import { migrations, migrateData } from '../core/migrate.js'",
        "import { APP_VERSION, SCHEMA } from '../core/version.js'",
        "const old = { format: 'planfile', schema: SCHEMA - 1, records: [{ id: 'ws', type: 'workspace', c: '000000000000bld' }] }",
        'window.seen = { version: APP_VERSION, schema: SCHEMA, registered: Object.keys(migrations), data: migrations[SCHEMA - 1] ? migrateData(old, SCHEMA).data : null }',
        '',
      ].join('\n'),
    }, { core: true })
    const variant = runScript(bundleSources({ root, testNext: true }).js).window.seen
    const normal = runScript(bundleSources({ root }).js).window.seen
    t.eq(
      [variant.version, variant.schema, variant.registered, variant.data.schema, variant.data.records[0].note],
      ['99.0.0', SCHEMA + 1, [String(SCHEMA)], SCHEMA + 1, 'migrated'],
      'B5 an entry module that migrates at start-up finds the test migration in the variant',
    )
    t.eq([normal.version, normal.schema, normal.registered, normal.data], [APP_VERSION, SCHEMA, [], null], 'B5 the same tree built normally has no migration registered')
  }
  await buildRejects('B5 the variant needs tests/lib/next-migration.js', { root: tree({ 'src/core/migrate.js': 'export const migrations = {}\n' }), testNext: true }, /^tests\/lib\/next-migration\.js:1: the module does not exist/)

  // -------------------------------------------------------------------------------------------------------------------
  // B6: --into replaces the app in a workspace file and keeps its data (spec 12.3), and the command line

  {
    const dir = join(TMP, 'into')
    mkdirSync(dir)
    const at = (name) => join(dir, name)
    const read = (name) => readFileSync(at(name), 'utf8')
    // A workspace file of the normal build. Its data text is not laid out as the app would write it, so a tool
    // that re-serialised the data instead of keeping the text would be caught.
    const NAME = 'Plan <B6> & "more" ✓'
    const wsData = [
      '{"format":"planfile","schema":' + SCHEMA + ',"docId":"w_0mxk3v9q2b6b6b","rev":7,"savedAt":"2026-12-24T03:00:00.000Z","savedBy":"a7fz","hlc":"0mxk3w01c00a7fz","extra":{"kept":true},',
      '"records":[',
      '{"id":"ws","type":"workspace","cardSeq":1,  "name":"Plan \\u003cB6> & \\"more\\" ✓","c":"0mxk3v9q200a7fz"},',
      '{"id":"b_1","type":"board","name":"Board","pos":"a0","c":"0mxk3v9q200a7fz"},',
      '{"id":"l_1","type":"list","board":"b_1","name":"List","pos":"a0","c":"0mxk3v9q200a7fz"},',
      '{"id":"c_1","type":"card","list":"l_1","num":1,"pos":"a0","title":"closing \\u003c/script> tag","flavour":"unknown field","c":"0mxk3v9q200a7fz","fu":{"title":"0mxk3w01c00a7fz"}}',
      '],',
      '"quarantine":[',
      '{"id":"c_bad","type":"card","due":"someday"}',
      ']}',
    ].join('\n')
    const normalFile = spliceFile(real.html, wsData, NAME)
    const nextFile = replaceApp(next.html, wsData, NAME) // the code of spec 12.3 that the app and the CLI use
    const bodyOf = (text) => text.slice(text.indexOf('>', text.indexOf(' id="planfile-data"')) + 1, text.indexOf('</' + 'script>'))
    writeFileSync(at('w.html'), normalFile)
    chmodSync(at('w.html'), 0o600)
    writeFileSync(at('newer.html'), next.html)
    writeFileSync(at('plain.html'), '<!DOCTYPE html><title>x</title><p>not a workspace</p>\n')
    writeFileSync(at('broken.html'), spliceFile(real.html, '{"format":"planfile",', 'x'))
    const names = ['broken.html', 'newer.html', 'plain.html', 'w.html']

    const up = run(['--test-next', '--into', at('w.html')])
    t.ok(up.status === 0 && up.stderr === '' && oneLine(up.stdout) && up.stdout.includes('w.html') && up.stdout.includes(real.build + ' → ' + next.build), 'B6 --into exits 0 and prints one line: the path, the old build → the new build', JSON.stringify(up))
    t.ok(read('w.html') === nextFile, 'B6 --into writes what replaceApp gives: the built app with the file\'s data text and title (the code of spec 12.3)')
    t.ok(bodyOf(read('w.html')) === '\n' + wsData + '\n' && bodyOf(read('w.html')) === bodyOf(normalFile), 'B6 the data block is byte-identical: not re-serialised, no rev bump, quarantine and unknown fields untouched')
    {
      const now = extractParts(read('w.html'))
      t.ok(now.build === next.build && now.css === next.css && now.js === next.js && now.schema === SCHEMA + 1, 'B6 with --test-next the file takes the variant\'s app: build id, css, js and schema number')
      t.eq([now.title, parseDataText(extractDataText(read('w.html'))).schema], [NAME, SCHEMA], 'B6 the title is kept and the data stays at its schema (the new app migrates it when it boots)')
    }
    t.eq([readdirSync(dir).sort(), statSync(at('w.html')).mode & 0o777], [names, 0o600], 'B6 the write is atomic: no temp file is left beside the target, and a private file (mode 600) stays private')

    const older = run(['--into', at('w.html')])
    t.ok(older.status === 1 && older.stdout === '' && oneLine(older.stderr) && /E_OLDER_BUILD/.test(older.stderr) && older.stderr.includes('--force') && read('w.html') === nextFile, 'B6 a build older than the app in the file is refused: exit 1, one line naming E_OLDER_BUILD and --force, file untouched', JSON.stringify(older))
    const forced = run(['--into', at('w.html'), '--force'])
    t.ok(forced.status === 0 && oneLine(forced.stdout) && forced.stdout.includes(next.build + ' → ' + real.build) && read('w.html') === normalFile, 'B6 --force installs the older build: the file is the original workspace file again, byte for byte', JSON.stringify(forced))
    {
      const before = statSync(at('w.html'))
      const same = run(['--into', at('w.html')])
      const after = statSync(at('w.html'))
      t.ok(same.status === 0 && oneLine(same.stdout) && same.stdout.includes('already has') && after.ino === before.ino && after.mtimeMs === before.mtimeMs && read('w.html') === normalFile, 'B6 a file that already holds this app is not rewritten', JSON.stringify(same))
    }
    for (const flags of [[], ['--force']]) {
      const down = run(['--into', at('newer.html'), ...flags])
      t.ok(down.status === 1 && down.stdout === '' && oneLine(down.stderr) && /E_NEWER_SCHEMA/.test(down.stderr) && read('newer.html') === next.html, 'B6 (V3) a build whose schema is older than the data\'s is refused' + (flags.length ? ', even with --force' : '') + ': exit 1, E_NEWER_SCHEMA, file untouched', JSON.stringify(down))
    }
    for (const [name, what] of [['plain.html', 'a file with no data block'], ['broken.html', 'a file whose data block does not parse']]) {
      const text = read(name)
      const res = run(['--into', at(name)])
      t.ok(res.status === 1 && res.stdout === '' && oneLine(res.stderr) && /E_NOT_PLANFILE/.test(res.stderr) && read(name) === text, 'B6 ' + what + ' is refused: exit 1, one line naming E_NOT_PLANFILE, file untouched', JSON.stringify(res))
    }
    {
      const gone = run(['--into', at('gone.html')])
      t.ok(gone.status === 1 && gone.stdout === '' && oneLine(gone.stderr) && gone.stderr.includes('gone.html') && !existsSync(at('gone.html')), 'B6 a target that does not exist: exit 1, one line, nothing created', JSON.stringify(gone))
      t.eq(readdirSync(dir).sort(), names, 'B6 no refusal leaves a temp file behind')
    }
    {
      // the same in process
      let code = 0
      let message = ''
      try {
        await intoFile(at('newer.html'))
      } catch (err) {
        code = err instanceof BuildError ? err.exitCode : -1
        message = String(err && err.message)
      }
      t.ok(code === 1 && message.includes('E_NEWER_SCHEMA') && !message.includes('\n'), 'B6 intoFile rejects a refusal with a one-line BuildError, exit code 1', message)
      t.eq(await intoFile(at('w.html'), { testNext: true }), { file: at('w.html'), wrote: true, from: real.build, to: next.build }, 'B6 intoFile resolves with the builds before and after')
      const lines = []
      const exit = await main(['--into', at('w.html')], { out: (s) => lines.push('out ' + s), err: (s) => lines.push('err ' + s) })
      t.ok(exit === 1 && lines.length === 1 && lines[0].startsWith('err build failed: --into ') && lines[0].includes('E_OLDER_BUILD') && read('w.html') === nextFile, 'B6 main(--into) returns 1 and reports one line when it refuses', JSON.stringify(lines))
    }
    {
      symlinkSync(at('w.html'), at('link.html'))
      const res = run(['--into', at('link.html'), '--force'])
      t.ok(res.status === 0 && lstatSync(at('link.html')).isSymbolicLink() && read('w.html') === normalFile, 'B6 --into through a symbolic link replaces the app in the file it names; the link stays a link', JSON.stringify(res))
      t.eq(readdirSync(dir).sort(), ['link.html', ...names].sort(), 'B6 still no temp file')
    }
  }
  {
    const res = run(['--check'])
    t.eq(res.status, 0, 'CLI --check exits 0 on the real tree')
    t.ok(oneLine(res.stdout) && res.stdout.includes(String(bytesOf(real.html))) && res.stdout.includes(real.build), 'CLI --check prints one line with the size and the build id', JSON.stringify(res.stdout))
  }
  {
    const root = withBad('export const x = 1\nexport default 2\n')
    const res = run(['--check', '--root', root])
    t.eq(res.status, 1, 'CLI --check exits 1 when a module rule is broken')
    t.ok(res.stderr.includes('src/app/bad.js:2: default export is not allowed') && res.stdout === '', 'CLI a failure names the file, the line and the rule on stderr', JSON.stringify(res.stderr))
    t.eq(run(['--root', root]).status, 1, 'CLI a build of a tree that breaks a rule exits 1')
    t.ok(!existsSync(join(root, 'dist')), 'CLI a failed build and --check write nothing')
  }
  {
    const dir = join(TMP, 'out', 'deep')
    const file = join(dir, 'app.html')
    const res = run(['--out', file], { cwd: TMP })
    t.eq(res.status, 0, 'CLI --out exits 0')
    t.ok(readFileSync(file).equals(Buffer.from(real.html, 'utf8')), 'CLI --out writes exactly the bytes buildHtml returns, whatever the working directory (B1)')
    t.ok(oneLine(res.stdout) && res.stdout.includes('app.html') && res.stdout.includes(bytesOf(real.html) + ' bytes') && res.stdout.includes(real.build), 'CLI success prints one line: output path, bytes, build id', JSON.stringify(res.stdout))
    t.eq(readdirSync(dir), ['app.html'], 'CLI the output folder is created and no temp file is left behind')
  }
  {
    const root = tree({}, { core: true })
    const built = await buildHtml({ root })
    const check = run(['--check', '--root', root])
    t.ok(check.status === 0 && !existsSync(join(root, 'dist')), 'CLI --check writes nothing', check.stderr)
    const res = run(['--root', root])
    t.ok(res.status === 0 && readFileSync(join(root, 'dist', 'planfile.html'), 'utf8') === built.html, 'CLI without flags writes dist/planfile.html, creating dist', res.stderr)
    const resNext = run(['--test-next', '--root', root])
    const nextText = resNext.status === 0 ? readFileSync(join(root, 'dist', 'planfile-next.html'), 'utf8') : ''
    t.ok(nextText === (await buildHtml({ root, testNext: true })).html && extractParts(nextText).build.startsWith('99.0.0+'), 'CLI --test-next writes dist/planfile-next.html by default', resNext.stderr)
    t.eq(readdirSync(join(root, 'dist')).sort(), ['planfile-next.html', 'planfile.html'], 'CLI dist holds the two builds and nothing else')
  }
  {
    const res = run(['--into', join(TMP, 'into', 'w.html'), '--out', join(TMP, 'x.html')])
    t.ok(res.status === 1 && res.stderr.includes('cannot be combined') && res.stderr.includes('usage:') && !existsSync(join(TMP, 'x.html')), 'CLI --into with --out is a usage error: exit 1, nothing written', JSON.stringify(res))
    const unknown = run(['--frobnicate'])
    t.ok(unknown.status === 1 && unknown.stderr.includes('unknown argument --frobnicate') && unknown.stderr.includes('usage:'), 'CLI an unknown argument exits 1 with the usage line')
    t.eq(run(['--out']).status, 1, 'CLI --out without a file exits 1')
  }
  {
    const cwd = join(TMP, 'empty')
    mkdirSync(cwd)
    const code = 'const m = await import(' + JSON.stringify(pathToFileURL(BUILD).href) + '); console.log(typeof m.buildHtml, typeof m.checkSources)'
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd })
    t.ok(res.status === 0 && res.stdout === 'function function\n' && res.stderr === '' && readdirSync(cwd).length === 0, 'importing tools/build.mjs has no side effects: nothing printed, nothing written', JSON.stringify(res))
  }
} finally {
  rmSync(TMP, { recursive: true, force: true })
}

t.done()
