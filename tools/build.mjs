// Planfile build tool (spec 5.2, rules B1 to B6): a dependency-free ES-module bundler that emits one HTML file.
//
//   node tools/build.mjs                    write dist/planfile.html
//   node tools/build.mjs --out <file>       write somewhere else
//   node tools/build.mjs --check            B4: build twice in memory, compare, run B3 and the module rules, check the size
//   node tools/build.mjs --test-next        B5: the test-only variant (default output dist/planfile-next.html)
//   node tools/build.mjs --into <file>      B6: replace the app in a workspace file and keep its data (spec 12.3);
//                                           with --test-next the variant goes in; --force installs an older build
//   node tools/build.mjs --root <dir>       build another source tree (used by the unit tests)
//
// Importing this file has no side effects; the command line runs only when it is the process entry point.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const ENTRY = 'src/app/main.js'
export const MAX_BYTES = 1024 * 1024 // B4 as amended (DECISIONS 38): the engine and the board interface together
export const NEXT_VERSION = '99.0.0'

const VERSION_FILE = 'src/core/version.js'
const FORMAT_FILE = 'src/core/format.js'
const MIGRATE_FILE = 'src/core/migrate.js'
const NEXT_MIGRATION_FILE = 'tests/lib/next-migration.js'
const ENV_FILE = 'src/core/env.js'
const CSS_DIR = 'src/css'
const CSS_ORDER = 'src/css/order.txt'
const TITLE = 'Planfile'
const USAGE = 'usage: node tools/build.mjs [--out <file>] [--test-next] [--check] [--into <file> [--force]] [--root <dir>]'

/** Every failure the build reports on purpose. `problems` is the list of one-line messages. */
export class BuildError extends Error {
  constructor(problems, exitCode = 1) {
    const list = Array.isArray(problems) ? problems : [problems]
    super(list.length === 1 ? list[0] : list.length + ' problems\n' + list.map((p) => '  ' + p).join('\n'))
    this.name = 'BuildError'
    this.problems = list
    this.exitCode = exitCode
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading sources. Everything is read as UTF-8 with \n line endings, whatever the checkout did (rule B1).

const absPath = (root, rel) => join(root, ...rel.split('/'))
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function readSource(root, rel) {
  let text
  try {
    text = readFileSync(absPath(root, rel), 'utf8')
  } catch {
    return null
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return text.replace(/\r\n?/g, '\n')
}

/** Does `rel` name a file, spelled exactly like that? (A case-insensitive file system must not change the result.) */
function isFile(root, rel) {
  let dir = root
  for (const part of rel.split('/')) {
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return false
    }
    if (!names.includes(part)) return false
    dir = join(dir, part)
  }
  try {
    return statSync(dir).isFile()
  } catch {
    return false
  }
}

/** Every .js file under `rel`, as sorted repo-relative paths. */
function listModules(root, rel) {
  let entries
  try {
    entries = readdirSync(absPath(root, rel), { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const e of entries.sort((a, b) => byCodeUnit(a.name, b.name))) {
    if (e.name.startsWith('.')) continue
    if (e.isDirectory()) out.push(...listModules(root, rel + '/' + e.name))
    else if (e.isFile() && e.name.endsWith('.js')) out.push(rel + '/' + e.name)
  }
  return out
}

function lineStarts(src) {
  const starts = [0]
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}
function lineOf(starts, pos) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= pos) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

// ---------------------------------------------------------------------------------------------------------------------
// Tokenizer. Just enough JavaScript to tell code from comments, strings, templates and regular expressions, so that
// the rule checks and the import/export rewriting never look inside a literal or a comment.
//
// Token: { t, v, s, e, nl, d } with t one of 'id' (identifier or keyword), 'priv' (#name), 'num', 'str', 're',
// 'tpl' (one chunk of a template literal; `end` says whether it closes the template) and 'p' (punctuator).
// s/e are offsets, nl is true when a line break precedes the token, d is the bracket depth (an opening bracket and
// its closing bracket carry the depth outside them). Brackets carry `close` / `open` (token indexes) and braces a
// `kind`: 'expr' for an object literal, 'block' for everything else.

const ID_RE = /[$_\p{ID_Start}][$_\u200c\u200d\p{ID_Continue}]*/uy
const NUM_RE = /0[xXoObB][0-9a-fA-F_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?/y
const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
]
/** Keywords after which a `/` starts a regular expression. */
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'default'])
/** Keywords after which a `{` starts an object literal. */
const OBJECT_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'yield', 'await', 'default'])
/** Punctuators after which a `{` starts a block. */
const BLOCK_AFTER = new Set([')', ']', '}', '{', ';', '=>'])
/** `kw (…)` is a statement head, not a call: what follows the `)` is a statement. */
const PAREN_STATEMENTS = new Set(['if', 'while', 'for', 'with'])
const WHITESPACE = new Set([' ', '\t', '\r', '\v', '\f', '\u00a0', '\ufeff'])

export function tokenize(src) {
  const toks = []
  const errors = []
  const stack = []
  const n = src.length
  let i = 0
  let nl = false

  const add = (t, s, e, extra) => {
    const tok = { t, v: src.slice(s, e), s, e, nl, d: stack.length }
    if (extra) Object.assign(tok, extra)
    toks.push(tok)
    nl = false
    return tok
  }
  const dotBefore = (k) => {
    const p = toks[k - 1]
    return !!p && p.t === 'p' && (p.v === '.' || p.v === '?.')
  }
  const regexAllowed = () => {
    const k = toks.length - 1
    const p = toks[k]
    if (!p) return true
    if (p.t === 'tpl') return !p.end
    if (p.t === 'id') return REGEX_AFTER.has(p.v) && !dotBefore(k)
    if (p.t !== 'p') return false
    if (p.v === ')') {
      if (p.open === undefined) return false
      const before = toks[p.open - 1]
      return !!before && before.t === 'id' && PAREN_STATEMENTS.has(before.v) && !dotBefore(p.open - 1)
    }
    if (p.v === '}') return p.kind !== 'expr'
    return p.v !== ']' && p.v !== '++' && p.v !== '--'
  }
  const braceKind = () => {
    const k = toks.length - 1
    const p = toks[k]
    if (!p) return 'block'
    if (p.t === 'tpl') return p.end ? 'block' : 'expr'
    if (p.t === 'id') return OBJECT_AFTER.has(p.v) && !dotBefore(k) ? 'expr' : 'block'
    if (p.t !== 'p') return 'block'
    return BLOCK_AFTER.has(p.v) ? 'block' : 'expr'
  }
  /** Offset just past a regular expression literal starting at `from`, or -1 when it does not end on its line. */
  const regexEnd = (from) => {
    let j = from + 1
    let inClass = false
    for (;;) {
      if (j >= n || src[j] === '\n') return -1
      const ch = src[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '[') inClass = true
      else if (ch === ']') inClass = false
      else if (ch === '/' && !inClass) break
      j++
    }
    j++
    while (j < n && /[A-Za-z]/.test(src[j])) j++
    return j
  }
  /** Scan one chunk of a template literal: from `from` up to the closing backtick or the next `${`. */
  const template = (from, tokStart) => {
    let j = from
    while (j < n) {
      const ch = src[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '`') {
        add('tpl', tokStart, j + 1, { end: true })
        i = j + 1
        return
      }
      if (ch === '$' && src[j + 1] === '{') {
        add('tpl', tokStart, j + 2, { end: false })
        stack.push({ ch: '${', k: toks.length - 1 })
        i = j + 2
        return
      }
      j++
    }
    errors.push({ pos: tokStart, msg: 'unterminated template literal' })
    add('tpl', tokStart, n, { end: true })
    i = n
  }

  if (src.startsWith('#!')) {
    const j = src.indexOf('\n')
    i = j < 0 ? n : j
  }
  while (i < n) {
    const c = src[i]
    if (c === '\n' || c === '\u2028' || c === '\u2029') {
      nl = true
      i++
      continue
    }
    if (WHITESPACE.has(c)) {
      i++
      continue
    }
    if (c === '/') {
      const c2 = src[i + 1]
      if (c2 === '/') {
        const j = src.indexOf('\n', i)
        i = j < 0 ? n : j
        continue
      }
      if (c2 === '*') {
        const j = src.indexOf('*/', i + 2)
        if (j < 0) {
          errors.push({ pos: i, msg: 'unterminated comment' })
          i = n
        } else {
          if (src.slice(i, j).includes('\n')) nl = true
          i = j + 2
        }
        continue
      }
      if (regexAllowed()) {
        const e = regexEnd(i)
        if (e > 0) {
          add('re', i, e)
          i = e
          continue
        }
      }
      // otherwise it is a division: handled with the other punctuators below
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      for (;;) {
        if (j >= n || src[j] === '\n') {
          errors.push({ pos: i, msg: 'unterminated string' })
          break
        }
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === c) {
          j++
          break
        }
        j++
      }
      j = Math.min(j, n)
      add('str', i, j)
      i = j
      continue
    }
    if (c === '`') {
      template(i + 1, i)
      continue
    }
    if (c === '(' || c === '[') {
      add('p', i, i + 1)
      stack.push({ ch: c, k: toks.length - 1 })
      i++
      continue
    }
    if (c === '{') {
      add('p', i, i + 1, { kind: braceKind() })
      stack.push({ ch: c, k: toks.length - 1 })
      i++
      continue
    }
    if (c === ')' || c === ']' || c === '}') {
      const top = stack[stack.length - 1]
      if (c === '}' && top && top.ch === '${') {
        stack.pop()
        template(i + 1, i)
        continue
      }
      const want = c === ')' ? '(' : c === ']' ? '[' : '{'
      if (top && top.ch === want) {
        stack.pop()
        const opener = toks[top.k]
        add('p', i, i + 1, c === '}' ? { open: top.k, kind: opener.kind } : { open: top.k })
        opener.close = toks.length - 1
      } else {
        errors.push({ pos: i, msg: 'unbalanced ' + c })
        add('p', i, i + 1)
      }
      i++
      continue
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      NUM_RE.lastIndex = i
      const m = NUM_RE.exec(src)
      const len = m ? m[0].length : 1
      add('num', i, i + len)
      i += len
      continue
    }
    if (c === '#') {
      ID_RE.lastIndex = i + 1
      const m = ID_RE.exec(src)
      if (m) {
        add('priv', i, i + 1 + m[0].length)
        i += 1 + m[0].length
        continue
      }
    }
    ID_RE.lastIndex = i
    const word = ID_RE.exec(src)
    if (word) {
      add('id', i, i + word[0].length)
      i += word[0].length
      continue
    }
    let len = 1
    for (const p of PUNCTUATORS) {
      if (src.startsWith(p, i)) {
        len = p.length
        break
      }
    }
    // `a?.5:b` is a conditional, not optional chaining
    if (len === 2 && c === '?' && src[i + 1] === '.' && src[i + 2] >= '0' && src[i + 2] <= '9') len = 1
    add('p', i, i + len)
    i += len
  }
  if (stack.length) {
    const top = stack[stack.length - 1]
    errors.push({ pos: toks[top.k].s, msg: 'unclosed ' + top.ch })
  }
  return { toks, errors }
}

// ---------------------------------------------------------------------------------------------------------------------
// Module rules (spec 5.1) and the facts the bundler needs: each import statement and each exported name.

const isId = (tok, name) => !!tok && tok.t === 'id' && tok.v === name
const isP = (tok, value) => !!tok && tok.t === 'p' && tok.v === value
const dotBeforeIn = (toks, k) => isP(toks[k - 1], '.') || isP(toks[k - 1], '?.')

/** Keywords that still need an operand, so a line break after them does not end the statement. */
const NEEDS_OPERAND = new Set(['typeof', 'new', 'in', 'instanceof', 'void', 'delete', 'await', 'yield', 'throw', 'case', 'extends', 'const', 'let', 'var', 'class', 'function', 'else', 'do', 'async', 'of'])
/** Punctuators that cannot continue an expression from the previous line. */
const STARTS_STATEMENT = new Set(['{', '!', '~', '++', '--', ';', '@'])
/** `kw (…) {` opens a block, not a function body. */
const CONTROL_BEFORE_PAREN = new Set(['if', 'for', 'while', 'switch', 'catch', 'with'])
const PURE_GLOBALS = new Set(['window', 'document', 'navigator', 'localStorage', 'indexedDB'])

/** Automatic semicolon insertion, well enough for our purpose: does a line break between `prev` and `tok` end the statement? */
function endsStatement(prev, tok) {
  if (!prev) return false
  let canEnd
  if (prev.t === 'id') canEnd = !NEEDS_OPERAND.has(prev.v)
  else if (prev.t === 'tpl') canEnd = prev.end
  else if (prev.t === 'p') canEnd = prev.v === ')' || prev.v === ']' || prev.v === '}' || prev.v === '++' || prev.v === '--'
  else canEnd = true
  if (!canEnd) return false
  if (tok.t === 'p') return STARTS_STATEMENT.has(tok.v)
  if (tok.t === 'tpl') return false
  if (tok.t === 'id') return tok.v !== 'in' && tok.v !== 'instanceof'
  return true
}

/**
 * Tokenize one module and check it. Returns
 * { rel, src, imports: [{ s, e, line, spec, names: [{ imported, local }] }], exports: [{ name, kind, s, e, line }],
 *   exportNames: Set, exportsOk, problems: [{ file, line, msg }] }.
 */
export function analyzeModule(rel, src) {
  const { toks, errors } = tokenize(src)
  const starts = lineStarts(src)
  const problems = []
  const fail = (pos, msg) => problems.push({ file: rel, line: lineOf(starts, pos), msg })
  for (const e of errors) fail(e.pos, 'cannot be parsed: ' + e.msg)

  const imports = []
  const exports = []
  const exportNames = new Set()
  let exportsOk = true
  const dotBefore = (k) => dotBeforeIn(toks, k)

  /** `import` at depth 0, at token k. Returns the index of the last token it consumed. */
  const parseImport = (k) => {
    const tok = toks[k]
    const first = toks[k + 1]
    const shape = "; the only form is import { a, b as c } from './file.js'"
    if (!first) {
      fail(tok.s, 'incomplete import' + shape)
      return k
    }
    if (first.t === 'str') {
      fail(tok.s, 'side-effect import is not allowed' + shape)
      return k + 1
    }
    if (isP(first, '*')) {
      fail(tok.s, 'namespace import (import * as) is not allowed' + shape)
      return k + 1
    }
    if (first.t === 'id') {
      fail(tok.s, 'default import is not allowed' + shape)
      return k + 1
    }
    if (!isP(first, '{') || first.close === undefined) {
      fail(tok.s, 'unsupported import' + shape)
      return k
    }
    const close = first.close
    const names = []
    let ok = true
    let j = k + 2
    while (j < close) {
      const a = toks[j]
      if (a.t !== 'id') {
        fail(a.s, 'unsupported import specifier' + shape)
        ok = false
        break
      }
      let local = a.v
      j++
      if (j < close && isId(toks[j], 'as') && j + 1 < close && toks[j + 1].t === 'id') {
        local = toks[j + 1].v
        j += 2
      }
      if (a.v === 'default') {
        fail(a.s, 'default import is not allowed' + shape)
        ok = false
      }
      names.push({ imported: a.v, local })
      if (j < close) {
        if (!isP(toks[j], ',')) {
          fail(toks[j].s, 'unsupported import specifier' + shape)
          ok = false
          break
        }
        j++
      }
    }
    const from = toks[close + 1]
    const specTok = toks[close + 2]
    if (!isId(from, 'from') || !specTok || specTok.t !== 'str') {
      fail(tok.s, 'unsupported import' + shape)
      return close
    }
    let last = close + 2
    let end = specTok.e
    const after = toks[last + 1]
    if (after && !after.nl && (isId(after, 'with') || isId(after, 'assert'))) {
      fail(tok.s, 'import attributes are not allowed' + shape)
      ok = false
    }
    if (isP(after, ';')) {
      last++
      end = after.e
    }
    const spec = specTok.v.slice(1, -1)
    if (!/^\.\.?\//.test(spec)) {
      fail(tok.s, "import from '" + spec + "' is not relative" + shape)
    } else if (!spec.endsWith('.js') || spec.includes('\\')) {
      fail(tok.s, "import from '" + spec + "' must name a .js file" + shape)
    } else if (ok) {
      imports.push({ s: tok.s, e: end, line: lineOf(starts, tok.s), spec, names })
    }
    return last
  }

  /** `export` at depth 0, at token k. */
  const parseExport = (k) => {
    const tok = toks[k]
    const first = toks[k + 1]
    const only = '; exports are export function, export async function, export const and export class only'
    const bad = (msg) => {
      exportsOk = false
      fail(tok.s, msg + only)
    }
    if (!first) return bad('incomplete export')
    if (isId(first, 'default')) return bad('default export is not allowed')
    if (isP(first, '*')) return bad('export * is not allowed')
    if (isP(first, '{')) return bad('export { } lists are not allowed')
    if (isId(first, 'let') || isId(first, 'var')) return bad('export ' + first.v + ' is not allowed (an exported binding is never reassigned)')
    let j = k + 1
    let kind
    if (isId(first, 'async') && isId(toks[j + 1], 'function')) j++
    if (isId(toks[j], 'function')) {
      kind = 'function'
      j++
      if (isP(toks[j], '*')) j++
    } else if (isId(first, 'class')) {
      kind = 'class'
      j++
    } else if (isId(first, 'const')) {
      kind = 'const'
      j++
      if (isP(toks[j], '{') || isP(toks[j], '[')) return bad('destructuring export is not allowed')
    } else {
      return bad('unsupported export')
    }
    const nameTok = toks[j]
    if (!nameTok || nameTok.t !== 'id') return bad('export without a name')
    if (kind === 'const') {
      // one binding per statement: a comma at depth 0 before the statement ends starts a second declarator
      for (let m = j + 1; m < toks.length; m++) {
        const t = toks[m]
        if (t.d > 0) continue
        if (isP(t, ';')) break
        if (m > j + 1 && t.nl && endsStatement(toks[m - 1], t)) break
        if (isP(t, ',')) return bad('export const with several bindings is not allowed')
      }
    }
    if (exportNames.has(nameTok.v)) return bad('duplicate export ' + nameTok.v)
    exportNames.add(nameTok.v)
    exports.push({ name: nameTok.v, kind, s: tok.s, e: first.s, line: lineOf(starts, tok.s) })
  }

  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k]
    if (tok.t !== 'id' || dotBefore(k)) continue
    const next = toks[k + 1]
    if (tok.v === 'import') {
      if (isP(next, ':')) continue // an object key
      if (isP(next, '(')) {
        // `import(x) { … }` is a method named import; anything else is a dynamic import
        if (next.close !== undefined && isP(toks[next.close + 1], '{')) continue
        fail(tok.s, 'dynamic import() is not allowed')
        continue
      }
      if (isP(next, '.')) {
        fail(tok.s, 'import.meta is not allowed')
        continue
      }
      if (tok.d === 0) k = parseImport(k)
    } else if (tok.v === 'export' && tok.d === 0) {
      parseExport(k)
    }
  }

  // Top-level await: an `await` that no function encloses. (A top-level `return` is caught the same way: the
  // wrapper would accept it, end the module early and silently drop its exports.)
  {
    // one entry per open brace. fn: it is a function body. methods: it is a class body or an object literal, so a
    // name followed by (…) { directly inside it is a method, even when the name is a keyword such as catch or with.
    const braces = []
    const arrows = []
    let fn = 0
    let classAt = -1
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k]
      // an arrow function with an expression body ends where its expression ends
      while (arrows.length) {
        const d = arrows[arrows.length - 1]
        const ended = t.d < d || (t.d === d && (isP(t, ',') || isP(t, ';') || (t.nl && endsStatement(toks[k - 1], t))))
        if (!ended) break
        arrows.pop()
        fn--
      }
      if (t.t === 'p') {
        if (t.v === '{') {
          const p = toks[k - 1]
          let isFn = false
          let methods = t.kind === 'expr'
          if (t.d === classAt) {
            methods = true
            classAt = -1
          } else if (isP(p, '=>')) {
            isFn = true
          } else if (isP(p, ')') && p.open !== undefined) {
            const b = toks[p.open - 1]
            const outer = braces[braces.length - 1]
            const isMethod = !!outer && outer.methods && !!b && b.d === outer.d + 1
            const control = !isMethod && !!b && b.t === 'id' && !dotBefore(p.open - 1) &&
              (CONTROL_BEFORE_PAREN.has(b.v) || (b.v === 'await' && isId(toks[p.open - 2], 'for')))
            isFn = !control
          }
          braces.push({ fn: isFn, methods, d: t.d })
          if (isFn) fn++
        } else if (t.v === '}' && t.open !== undefined) {
          const b = braces.pop()
          if (b && b.fn) fn--
        } else if (t.v === '=>' && !isP(toks[k + 1], '{')) {
          arrows.push(t.d)
          fn++
        }
      } else if (t.t === 'id' && !dotBefore(k)) {
        const next = toks[k + 1]
        if (t.v === 'class' && next && (next.t === 'id' || isP(next, '{'))) {
          classAt = t.d
        } else if (fn === 0 && (t.v === 'await' || t.v === 'return')) {
          // not an object key, and not a method that happens to have this name
          if (isP(next, ':')) continue
          if (isP(next, '(') && next.close !== undefined && isP(toks[next.close + 1], '{') && !isId(toks[k - 1], 'for')) continue
          fail(t.s, t.v === 'await' ? 'top-level await is not allowed' : 'return outside a function')
        }
      }
    }
  }

  // src/core is pure: no browser globals, no clock, no randomness (src/core/env.js supplies the real clock and dice).
  if (rel.startsWith('src/core/')) {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k]
      if (t.t !== 'id' || dotBefore(k)) continue
      if (PURE_GLOBALS.has(t.v)) {
        const p = toks[k - 1]
        const isKey = isP(toks[k + 1], ':') && (isP(p, '{') || isP(p, ','))
        if (!isKey) fail(t.s, 'src/core must not reference ' + t.v)
        continue
      }
      if (rel === ENV_FILE) continue
      if (t.v === 'Date' && isP(toks[k + 1], '.') && isId(toks[k + 2], 'now')) {
        fail(t.s, 'src/core must not use Date.now(); take now() as an argument')
      } else if (t.v === 'Math' && isP(toks[k + 1], '.') && isId(toks[k + 2], 'random')) {
        fail(t.s, 'src/core must not use Math.random(); take rand() as an argument')
      } else if (t.v === 'Date' && isId(toks[k - 1], 'new')) {
        const open = toks[k + 1]
        if (!isP(open, '(') || open.close === k + 2) fail(t.s, 'src/core must not use new Date() without an argument; take now() as an argument')
      }
    }
  }

  // B3, reported against the source line.
  for (const m of src.matchAll(/<\/script|<!--/gi)) {
    fail(m.index, 'B3: the text ' + JSON.stringify(m[0]) + ' must not appear in a module, not even in a comment or a string (write it in two pieces)')
  }

  return { rel, src, imports, exports, exportNames, exportsOk, problems }
}

// ---------------------------------------------------------------------------------------------------------------------
// The module graph.

/** Module variable (docs/INTERNALS.md): `__m_` + the repo-relative path without `.js`, non-alphanumerics as `_`. */
export function moduleVar(rel) {
  return '__m_' + rel.replace(/\.js$/, '').replace(/[^A-Za-z0-9]/g, '_')
}

/**
 * Load and check every module reachable from `roots`. `order` lists them so that each comes after what it imports
 * (depth first from the roots, imports in source order: stable for a given set of sources).
 * `rewrite` maps a path to a function applied to that file's text before anything else sees it.
 */
function collectModules(root, roots, rewrite = {}) {
  const mods = new Map()
  const problems = []
  const order = []
  const state = new Map()
  const path = []

  const load = (rel) => {
    let src = readSource(root, rel)
    if (rewrite[rel]) src = rewrite[rel](src)
    const mod = analyzeModule(rel, src)
    problems.push(...mod.problems)
    for (const imp of mod.imports) {
      const target = posix.normalize(posix.join(posix.dirname(rel), imp.spec))
      if (target === '..' || target.startsWith('../')) {
        problems.push({ file: rel, line: imp.line, msg: "import from '" + imp.spec + "' leaves the repository" })
      } else if (!isFile(root, target)) {
        problems.push({ file: rel, line: imp.line, msg: "import from '" + imp.spec + "': " + target + ' does not exist' })
      } else {
        imp.target = target
      }
    }
    return mod
  }
  const visit = (rel) => {
    if (state.has(rel)) return
    state.set(rel, 1)
    path.push(rel)
    const mod = load(rel)
    mods.set(rel, mod)
    for (const imp of mod.imports) {
      if (!imp.target) continue
      if (state.get(imp.target) === 1) {
        const loop = path.slice(path.indexOf(imp.target)).concat(imp.target)
        problems.push({ file: rel, line: imp.line, msg: 'import cycle: ' + loop.join(' -> ') })
        continue
      }
      visit(imp.target)
    }
    path.pop()
    state.set(rel, 2)
    order.push(rel)
  }

  for (const rel of roots) {
    if (!isFile(root, rel)) {
      problems.push({ file: rel, line: 1, msg: 'the module does not exist' })
      continue
    }
    visit(rel)
  }
  for (const mod of mods.values()) {
    for (const imp of mod.imports) {
      const target = imp.target && mods.get(imp.target)
      if (!target || !target.exportsOk) continue
      for (const name of imp.names) {
        if (!target.exportNames.has(name.imported)) {
          problems.push({ file: mod.rel, line: imp.line, msg: imp.target + ' does not export ' + name.imported })
        }
      }
    }
  }
  const vars = new Map()
  for (const rel of order) {
    const v = moduleVar(rel)
    if (vars.has(v)) problems.push({ file: rel, line: 1, msg: 'module name clashes with ' + vars.get(v) + ' (both become ' + v + ')' })
    else vars.set(v, rel)
  }
  return { mods, order, problems }
}

function formatProblems(problems) {
  const sorted = problems.slice().sort((a, b) => byCodeUnit(a.file, b.file) || a.line - b.line || byCodeUnit(a.msg, b.msg))
  const out = []
  for (const p of sorted) {
    const text = p.file + ':' + p.line + ': ' + p.msg
    if (out[out.length - 1] !== text) out.push(text)
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// version.js and the CSS.

const VERSION_LINE = /^export const APP_VERSION = '([0-9A-Za-z.-]+)'$/m
const SCHEMA_LINE = /^export const SCHEMA = (\d+)$/m

/** { version, schema, problems } read from the text of src/core/version.js (never by importing it: rule B1). */
function readVersion(root) {
  const src = readSource(root, VERSION_FILE)
  const v = src === null ? null : VERSION_LINE.exec(src)
  const s = src === null ? null : SCHEMA_LINE.exec(src)
  const problems = []
  if (src === null) {
    problems.push({ file: VERSION_FILE, line: 1, msg: 'the module does not exist' })
  } else if (!v || !s) {
    problems.push({
      file: VERSION_FILE,
      line: 1,
      msg: "must hold the exact lines `export const APP_VERSION = '<version>'` and `export const SCHEMA = <integer>` (the build reads and rewrites them)",
    })
  }
  return { version: v ? v[1] : null, schema: s ? Number(s[1]) : null, problems }
}

/**
 * Text the CSS must not hold, in any letter case. The closing style tag is rule B3. The others are there because the
 * CSS sits before the data block in the file: a script tag, a title tag or the data block's id inside it would make
 * the readers of rules F2 and F5 (which search the file text with indexOf) find the wrong place.
 */
const CSS_FORBIDDEN = /<\/style|<\/?script|<title| id="planfile-data"/gi
const cssProblem = (found) =>
  /^<\/style/i.test(found)
    ? 'B3: the text ' + JSON.stringify(found) + ' must not appear in the CSS'
    : 'B3 (F2, F5): the text ' + JSON.stringify(found) + ' must not appear in the CSS, which sits before the data block'

/** The CSS files named in src/css/order.txt, concatenated in that order. */
function readCss(root) {
  const problems = []
  const parts = []
  const order = readSource(root, CSS_ORDER)
  if (order === null) {
    problems.push({ file: CSS_ORDER, line: 1, msg: 'the file does not exist' })
    return { css: '', problems }
  }
  const seen = new Set()
  order.split('\n').forEach((raw, idx) => {
    const name = raw.trim()
    if (name === '' || name.startsWith('#')) return
    const here = { file: CSS_ORDER, line: idx + 1 }
    if (!/^[A-Za-z0-9._-]+\.css$/.test(name)) return problems.push({ ...here, msg: 'not a .css file name in ' + CSS_DIR + ': ' + name })
    if (seen.has(name)) return problems.push({ ...here, msg: name + ' is listed twice' })
    seen.add(name)
    const rel = CSS_DIR + '/' + name
    const text = isFile(root, rel) ? readSource(root, rel) : null
    if (text === null) return problems.push({ ...here, msg: rel + ' does not exist' })
    const starts = lineStarts(text)
    for (const m of text.matchAll(CSS_FORBIDDEN)) problems.push({ file: rel, line: lineOf(starts, m.index), msg: cssProblem(m[0]) })
    parts.push(text === '' || text.endsWith('\n') ? text : text + '\n')
  })
  return { css: '\n' + parts.join(''), problems }
}

// ---------------------------------------------------------------------------------------------------------------------
// Bundling.

/**
 * Rewrite one module for the bundle. `head` holds each import as `const { a, b: c } = __m_<other>;`. They go first,
 * as one line, because imports are hoisted: a module may use an imported name above the line that imports it.
 * `body` is the module's text with each import statement replaced by `;` and each `export ` keyword removed. The `;`
 * keeps the statements around the import apart (the line after it may start with `[` or `(`), and the statement's
 * line breaks stay, so every other line keeps its line number.
 */
function transformModule(mod) {
  const head = []
  const edits = []
  for (const imp of mod.imports) {
    const names = imp.names.map((n) => (n.imported === n.local ? n.local : n.imported + ': ' + n.local)).join(', ')
    head.push('const {' + (names ? ' ' + names + ' ' : '') + '} = ' + moduleVar(imp.target) + ';')
    edits.push({ s: imp.s, e: imp.e, text: ';' + '\n'.repeat(mod.src.slice(imp.s, imp.e).split('\n').length - 1) })
  }
  for (const ex of mod.exports) edits.push({ s: ex.s, e: ex.e, text: '' })
  edits.sort((a, b) => a.s - b.s)
  let out = ''
  let pos = 0
  for (const edit of edits) {
    out += mod.src.slice(pos, edit.s) + edit.text
    pos = edit.e
  }
  return { head: head.join(' '), body: (out + mod.src.slice(pos)).replace(/\s+$/, '') }
}

/**
 * Steps 1 to 3 of spec 5.2, without the HTML: check the sources, order and wrap the modules, concatenate the CSS.
 * Returns { css, js, version, schema, realSchema, modules } and throws BuildError on any rule violation.
 * With `testNext` (rule B5) `version` and `schema` are the variant's and `realSchema` is the one in the sources.
 */
export function bundleSources({ root = ROOT, testNext = false } = {}) {
  const real = readVersion(root)
  if (real.problems.length) throw new BuildError(formatProblems(real.problems))
  const version = testNext ? NEXT_VERSION : real.version
  const schema = testNext ? real.schema + 1 : real.schema

  const roots = testNext ? [MIGRATE_FILE, NEXT_MIGRATION_FILE, ENTRY] : [ENTRY]
  const rewrite = {}
  if (testNext) {
    rewrite[VERSION_FILE] = (src) =>
      src.replace(VERSION_LINE, "export const APP_VERSION = '" + version + "'").replace(SCHEMA_LINE, 'export const SCHEMA = ' + schema)
  }
  const { mods, order, problems } = collectModules(root, roots, rewrite)
  const style = readCss(root)
  problems.push(...style.problems)
  if (order.length && order[order.length - 1] !== ENTRY && isFile(root, ENTRY)) {
    problems.push({ file: ENTRY, line: 1, msg: 'the entry module must not be imported by another module' })
  }
  let register = null
  if (testNext && mods.has(MIGRATE_FILE) && mods.has(NEXT_MIGRATION_FILE)) {
    if (!mods.get(MIGRATE_FILE).exportNames.has('migrations')) problems.push({ file: MIGRATE_FILE, line: 1, msg: 'B5: must export migrations' })
    if (!mods.get(NEXT_MIGRATION_FILE).exportNames.has('nextMigration')) problems.push({ file: NEXT_MIGRATION_FILE, line: 1, msg: 'B5: must export nextMigration' })
    register = moduleVar(MIGRATE_FILE) + '.migrations[' + real.schema + '] = ' + moduleVar(NEXT_MIGRATION_FILE) + '.nextMigration;'
  }
  if (problems.length) throw new BuildError(formatProblems(problems))

  const lines = ['', '(function () {', "'use strict';"]
  const where = [] // { rel, first, count }: which bundle lines hold which module's text
  for (const rel of order) {
    const mod = mods.get(rel)
    if (register && rel === ENTRY) lines.push('// --test-next (rule B5): the test migration from the real schema', register)
    lines.push('// ' + rel, 'const ' + moduleVar(rel) + ' = (() => {')
    const text = transformModule(mod)
    if (text.head) lines.push(text.head)
    const body = text.body.split('\n')
    where.push({ rel, first: lines.length + 1, count: body.length })
    for (const line of body) lines.push(line)
    lines.push('return {' + (mod.exports.length ? ' ' + mod.exports.map((e) => e.name).join(', ') + ' ' : '') + '};', '})();')
  }
  lines.push('})();', '')
  const js = lines.join('\n')
  const css = style.css

  // B3 on the final text (the per-file check above gives the line; this one is the rule itself).
  const unsafe = []
  if (/<\/script/i.test(js)) unsafe.push('B3: the script contains "</' + 'script"')
  if (js.includes('<!--')) unsafe.push('B3: the script contains "<!' + '--"')
  for (const m of css.matchAll(CSS_FORBIDDEN)) unsafe.push(cssProblem(m[0]))
  if (unsafe.length) throw new BuildError(unsafe)

  // The bundle must at least parse. This catches anything the tokenizer misread, and syntax errors in the sources.
  try {
    new vm.Script(js, { filename: 'planfile-bundle' })
  } catch (err) {
    const m = /planfile-bundle:(\d+)/.exec(String(err && err.stack))
    const line = m ? Number(m[1]) : 0
    const seg = where.find((w) => line >= w.first && line < w.first + w.count)
    const at = seg ? seg.rel + ':' + (line - seg.first + 1) : 'bundle line ' + line
    throw new BuildError(at + ': the bundled script does not parse: ' + (err && err.message))
  }
  return { css, js, version, schema, realSchema: real.schema, modules: order }
}

/**
 * Check every source module (all of src plus tests/lib/next-migration.js, bundled or not) against spec 5.1,
 * and the sources against B3. Returns a list of violations, each `file:line: message`; empty when all is well.
 */
export async function checkSources({ root = ROOT } = {}) {
  const all = listModules(root, 'src')
  const roots = [ENTRY, ...all.filter((rel) => rel !== ENTRY)]
  if (isFile(root, NEXT_MIGRATION_FILE)) roots.push(NEXT_MIGRATION_FILE)
  const problems = [...readVersion(root).problems, ...collectModules(root, roots).problems, ...readCss(root).problems]
  return formatProblems(problems)
}

/** B2: `<version>+<first 12 hex of sha256(css + js)>`. */
export function buildId(version, css, js) {
  return version + '+' + createHash('sha256').update(css + js, 'utf8').digest('hex').slice(0, 12)
}

/**
 * Build the file text in memory. Returns { html, build, schema, css, js, version, dataText, title, modules }.
 * `testNext` builds the B5 variant. `root` is the source tree (the repository by default).
 */
export async function buildHtml({ testNext = false, root = ROOT } = {}) {
  const { css, js, version, schema, modules } = bundleSources({ root, testNext })
  if (!isFile(root, FORMAT_FILE)) throw new BuildError(FORMAT_FILE + ' does not exist (the build needs its renderFile)')
  // The template lives in src/core/format.js, the same code the app uses to render a file (rule F7).
  const format = await import(pathToFileURL(absPath(root, FORMAT_FILE)).href)
  const build = buildId(version, css, js)
  const dataText = format.serializeData(format.emptyData(schema))
  const html = format.renderFile({ css, js, build, schema, title: TITLE, dataText })

  // Self-check: what the app will capture from its own page must be what went in (B2), and rendering it again
  // must give the same file (F7).
  const problems = []
  if (typeof html !== 'string' || html.includes('\r') || html.charCodeAt(0) === 0xfeff) {
    problems.push('renderFile did not return text with \\n line endings and no byte order mark')
  } else {
    const parts = format.extractParts(html)
    if (!parts) {
      problems.push('extractParts does not recognise the file renderFile produced')
    } else {
      for (const [key, want] of [['css', css], ['js', js], ['build', build], ['schema', schema], ['title', TITLE]]) {
        if (parts[key] !== want) problems.push('extractParts gives back a different ' + key + ' than renderFile was given (rules B2, F7)')
      }
      if (format.extractDataText(html) !== dataText) problems.push('extractDataText gives back a different data text than renderFile was given')
      if (!problems.length && format.renderFile({ ...parts, dataText }) !== html) problems.push('F7: rendering the extracted parts again gives a different file')
    }
  }
  if (problems.length) throw new BuildError(problems.map((p) => FORMAT_FILE + ': ' + p))
  return { html, build, schema, css, js, version, dataText, title: TITLE, modules }
}

/**
 * B4. Builds twice in memory and compares, runs B3 and the module rules over every source file, and checks the size.
 * Returns { ok, problems, bytes, build, modules }. Writes nothing.
 */
export async function checkBuild({ root = ROOT, testNext = false, maxBytes = MAX_BYTES } = {}) {
  const problems = await checkSources({ root })
  let first = null
  try {
    first = await buildHtml({ root, testNext })
    const second = await buildHtml({ root, testNext })
    if (first.html !== second.html) {
      let i = 0
      while (first.html[i] === second.html[i]) i++
      problems.push('B1: two builds of the same sources differ (first at character ' + i + ')')
    }
    const bytes = Buffer.byteLength(first.html, 'utf8')
    if (bytes > maxBytes) problems.push('B4: the output is ' + bytes + ' bytes, above the limit of ' + maxBytes)
  } catch (err) {
    if (!(err instanceof BuildError)) throw err
    for (const p of err.problems) if (!problems.includes(p)) problems.push(p)
  }
  return {
    ok: problems.length === 0,
    problems,
    bytes: first ? Buffer.byteLength(first.html, 'utf8') : 0,
    build: first ? first.build : null,
    modules: first ? first.modules.length : 0,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// B6: replacing the app in a workspace file.

const UPGRADE_FILE = 'src/core/upgrade.js'

/**
 * B6. Put the app built from `root` (the B5 variant with `testNext`) into the workspace file at `path` and keep the
 * file's data text and title. The replacing is `replaceApp` of src/core/upgrade.js, the code that `file.updateApp`
 * and the command-line tool's `update-app` use (spec 12.3); it is always this repository's copy, whatever tree is
 * being built. Returns { file, wrote, from, to }: the build ids before and after, and `wrote` false when the file
 * already holds exactly this app (nothing is rewritten then).
 * Throws a one-line BuildError (exit code 1), leaving the file as it was, when the file cannot be read or is not a
 * Planfile file, when the built app's schema is older than the data's (E_NEWER_SCHEMA, `force` or not), and when the
 * built app is older than the app in the file (E_OLDER_BUILD) unless `force`.
 * The write is atomic: a temp file beside the target, then a rename. The temp file is created with the target's mode
 * (less what the umask takes away), so a private file stays private.
 */
export async function intoFile(path, { root = ROOT, testNext = false, force = false } = {}) {
  const built = await buildHtml({ root, testNext })
  const format = await import(pathToFileURL(absPath(ROOT, FORMAT_FILE)).href)
  const { replaceApp } = await import(pathToFileURL(absPath(ROOT, UPGRADE_FILE)).href)
  const refuse = (why) => new BuildError('--into ' + shown(path) + ': ' + String(why).replace(/\s+/g, ' '))
  let target
  let text
  let mode
  try {
    target = realpathSync(path) // a link stays a link: the file it names is the one replaced
    mode = statSync(target).mode & 0o7777
    text = readFileSync(target, 'utf8')
  } catch (err) {
    throw refuse('cannot read the file: ' + ((err && err.message) || err))
  }
  const dataText = format.extractDataText(text)
  if (dataText === null) throw refuse('not a Planfile file: it has no data block (E_NOT_PLANFILE)')
  const parts = format.extractParts(text)
  let next
  try {
    next = replaceApp(built.html, dataText, format.titleOf(format.parseDataText(dataText)), { force, currentBuild: parts ? parts.build : null })
  } catch (err) {
    if (!err || typeof err.code !== 'string' || !err.code.startsWith('E_')) throw err
    throw refuse(err.message + (err.code === 'E_OLDER_BUILD' ? ' (use --force to install it anyway)' : '') + ' (' + err.code + ')')
  }
  const result = { file: path, wrote: next !== text, from: parts ? parts.build : '(none)', to: built.build }
  if (!result.wrote) return result
  const temp = join(dirname(target), '.' + basename(target) + '.' + process.pid + '.into.tmp')
  try {
    writeFileSync(temp, next, { encoding: 'utf8', mode })
    renameSync(temp, target)
  } catch (err) {
    rmSync(temp, { force: true })
    throw refuse('cannot write the file: ' + ((err && err.message) || err))
  }
  return result
}

// ---------------------------------------------------------------------------------------------------------------------
// Command line.

let tempCount = 0

/** Write through a temp file and a rename, so a concurrent reader never sees half a file. */
function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = join(dirname(file), '.' + basename(file) + '.' + process.pid + '.' + tempCount++ + '.tmp')
  try {
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, file)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

function parseArgs(argv) {
  const opts = { out: null, check: false, testNext: false, into: null, force: false, root: null, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined || v === '') throw new BuildError(arg + ' needs a value')
      return v
    }
    if (arg === '--out') opts.out = value()
    else if (arg === '--into') opts.into = value()
    else if (arg === '--root') opts.root = value()
    else if (arg === '--check') opts.check = true
    else if (arg === '--test-next') opts.testNext = true
    else if (arg === '--force') opts.force = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new BuildError('unknown argument ' + arg)
  }
  if (opts.check && opts.out !== null) throw new BuildError('--check writes nothing; it cannot be combined with --out')
  if (opts.into !== null && (opts.check || opts.out !== null)) throw new BuildError('--into changes an existing file; it cannot be combined with --out or --check')
  if (opts.force && opts.into === null) throw new BuildError('--force only goes with --into')
  return opts
}

const shown = (file) => {
  const rel = relative(process.cwd(), file)
  return rel && !rel.startsWith('..') ? rel.split('\\').join('/') : file
}

/** Run the command line. Returns the exit code: 0 success, 1 failure. */
export async function main(argv = process.argv.slice(2), io = {}) {
  const out = io.out || ((line) => process.stdout.write(line + '\n'))
  const err = io.err || ((line) => process.stderr.write(line + '\n'))
  let opts
  try {
    opts = parseArgs(argv)
  } catch (e) {
    err('build: ' + e.message)
    err(USAGE)
    return 1
  }
  if (opts.help) {
    out(USAGE)
    return 0
  }
  try {
    const root = opts.root === null ? ROOT : resolve(opts.root)
    if (opts.into !== null) {
      const res = await intoFile(resolve(opts.into), { root, testNext: opts.testNext, force: opts.force })
      out(shown(res.file) + '  ' + (res.wrote ? 'app replaced: build ' + res.from + ' → ' + res.to : 'already has the app build ' + res.to + ': nothing written'))
      return 0
    }
    if (opts.check) {
      const res = await checkBuild({ root, testNext: opts.testNext })
      if (!res.ok) throw new BuildError(res.problems)
      out('check ok: ' + res.bytes + ' bytes (limit ' + MAX_BYTES + '), build ' + res.build + ', ' + res.modules + ' modules, two builds identical')
      return 0
    }
    const res = await buildHtml({ root, testNext: opts.testNext })
    const file = opts.out !== null ? resolve(opts.out) : join(root, 'dist', opts.testNext ? 'planfile-next.html' : 'planfile.html')
    writeAtomic(file, res.html)
    out(shown(file) + '  ' + Buffer.byteLength(res.html, 'utf8') + ' bytes  build ' + res.build)
    return 0
  } catch (e) {
    if (e instanceof BuildError) {
      err('build failed: ' + e.message)
      return e.exitCode
    }
    err('build failed: ' + ((e && e.stack) || e))
    return 1
  }
}

function isEntryPoint() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      process.stderr.write('build failed: ' + ((e && e.stack) || e) + '\n')
      process.exitCode = 1
    },
  )
}
