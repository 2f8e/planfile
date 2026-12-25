// The step of the file menu that saves into Dropbox or Google Drive (docs/DECISIONS.md 44). One page at a time:
//   services   which of the two
//   keys       the keys of the app the person registered there, with what to do to get them
//   code       the sign-in: Dropbox shows a code to paste here; Google wants the code shown here
//   files      the files Planfile may see: go on in one of them, or put this workspace there as a new file
//
// filemenu.js opens it and gives it its frame. `file.cloud` is the engine's side (src/platform/cloud.js).
import { button, h } from './dom.js'
import { ago, closedName, errorWords, fileWords, leftBehind, placeName } from './filewords.js'
import { clip } from './text.js'

const SETUP = {
  dropbox: {
    where: 'dropbox.com/developers/apps',
    lines: ['Choose \u201cCreate app\u201d, then \u201cScoped access\u201d and \u201cApp folder\u201d, and give it a name.', 'On the Permissions tab turn on files.metadata.read, files.content.read and files.content.write, and press Submit.', 'Copy the App key from the Settings tab. The App secret is not needed.'],
    key: 'App key',
    reach: 'Planfile can then use one folder in your Dropbox: Apps, and in it the folder with the name of your app.',
  },
  drive: {
    where: 'console.cloud.google.com',
    lines: ['Make a project and enable the Google Drive API in it.', 'Set up the consent screen. While it is in testing, add yourself as a test user; Google then asks for a new sign-in every 7 days.', 'Create an OAuth client of the type \u201cTVs and Limited Input devices\u201d and copy its ID and secret.'],
    key: 'Client ID',
    reach: 'Planfile can then use the files it made in your Google Drive, and no others.',
  },
}

/**
 * `tools`: { env(), stepFrame, fine, say(text), shut(refocus), saveFirst(env), place() } of the file menu.
 * → a step: { el, refresh(env), focus, allowed(env), leave() }.
 */
export function cloudStep(ctx, tools) {
  const file = ctx.planfile.file
  const { env, fine } = tools
  const body = h('div', { class: 'pf-fm-form' })
  const el = tools.stepFrame('cloud', 'Save to Dropbox or Google Drive\u2026', [body])
  const nameOf = (id) => file.cloud.services.find((s) => s.id === id).name
  let turn = null // ends whatever the page before this one was still waiting for

  /** Put a page up. The page before it stops waiting. */
  function page(...kids) {
    if (turn) turn.abort()
    turn = new AbortController()
    body.replaceChildren(...kids.filter(Boolean))
    if (el.isConnected) {
      const first = body.querySelector('input, button')
      if (first) first.focus()
      tools.place()
    }
    return turn.signal
  }

  const failure = () => h('p', { class: 'pf-fm-fine pf-fm-failed', test: 'fm-cloud-error', role: 'alert', hidden: true })
  function tell(failed, err) {
    failed.textContent = err ? errorWords(err, 'cloud') || (err.message ? String(err.message) : 'That did not work.') : ''
    failed.hidden = !err
    tools.place()
  }
  const caret = (event) => {
    if (event.key === 'Home' || event.key === 'End') event.stopPropagation() // the caret's keys, not the menu's
  }
  const field = (label, input) => h('label', { class: 'pf-fm-field' }, h('span', null, label), input)
  const actions = (...kids) => h('div', { class: 'pf-fm-actions' }, kids.filter(Boolean))

  // ---- which service ----

  function services() {
    page(
      fine('Every change is then saved into a file there, and other devices that use the same file see it a few seconds later.'),
      h('div', { class: 'pf-fm-actions' }, file.cloud.services.map((s) => button(s.name, { class: 'pf-btn', test: 'fm-cloud-' + s.id, icon: 'cloud', onclick: () => choose(s.id) }))),
    )
  }
  const choose = (id) => (file.cloud.info(id).signedIn ? files(id) : keys(id))

  // ---- the keys ----

  function keys(id, err) {
    const words = SETUP[id]
    const { ready } = file.cloud.info(id)
    const secret = file.cloud.services.find((s) => s.id === id).fields.includes('secret')
    const key = h('input', { type: 'text', class: 'pf-input', test: 'fm-cloud-key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: ready ? 'Leave empty to use the one kept here' : '', onkeydown: caret })
    const hidden = h('input', { type: 'password', class: 'pf-input', test: 'fm-cloud-secret', autocomplete: 'off', placeholder: ready ? 'Leave empty to use the one kept here' : '', onkeydown: caret })
    const failed = failure()
    const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-cloud-begin' }, 'Sign in to ' + nameOf(id))
    const start = async () => {
      if (go.disabled) return
      go.disabled = true
      tell(failed, null)
      try {
        const begun = await file.cloud.begin(id, { key: key.value, secret: hidden.value })
        if (el.isConnected && go.isConnected) code(id, begun)
      } catch (error) {
        tell(failed, error)
      }
      go.disabled = false
    }
    page(
      h('form', { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        start()
      } },
      ready ? null : fine(nameOf(id) + ' wants an app of your own for this. You make it once, at ' + words.where + ':'),
      ready ? null : h('ol', { class: 'pf-fs-lines' }, words.lines.map((line) => h('li', null, line))),
      field(words.key, key),
      secret ? field('Client secret', hidden) : null,
      fine(words.reach + ' The keys and the sign-in are kept in this browser, where other pages opened from this computer\u2019s disk could read them. They are never written into the file.'),
      failed,
      actions(go, button('Back', { class: 'pf-btn', test: 'fm-cloud-back', onclick: () => services() }))),
    )
    if (err) tell(failed, err)
  }

  // ---- the code ----

  function code(id, begun) {
    const failed = failure()
    const show = button('Open the ' + (id === 'drive' ? 'Google' : 'Dropbox') + ' page', { class: 'pf-btn pf-primary', test: 'fm-cloud-show', onclick: () => begun.show() })
    const back = button('Start again', { class: 'pf-btn', test: 'fm-cloud-again', onclick: () => keys(id) })
    if (begun.code) {
      const signal = page(
        fine('Open the page, enter this code there and allow the access. This page notices by itself.'),
        h('p', { class: 'pf-fm-code', test: 'fm-cloud-code' }, begun.code),
        fine('Google\u2019s page is google.com/device. Waiting for your answer there\u2026'),
        actions(show, back),
      )
      begun.finish('', signal).then(() => arrived(id), (err) => {
        if (!signal.aborted) keys(id, err)
      })
      return
    }
    const pasted = h('input', { type: 'text', class: 'pf-input', test: 'fm-cloud-paste', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', onkeydown: caret })
    const go = h('button', { type: 'submit', class: 'pf-btn', test: 'fm-cloud-finish' }, 'Finish')
    const finish = async () => {
      if (go.disabled || !pasted.value.trim()) return
      go.disabled = true
      tell(failed, null)
      try {
        await begun.finish(pasted.value, signal)
        await arrived(id)
      } catch (err) {
        if (!signal.aborted) tell(failed, err)
      }
      go.disabled = false
    }
    const signal = page(
      h('form', { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        finish()
      } },
      fine('Open the page and allow the access. Dropbox then shows a code: paste it here.'),
      actions(show),
      field('Code from Dropbox', pasted),
      failed,
      actions(go, back)),
    )
  }

  /** Signed in. A file that was waiting for it goes on; else the person picks one. */
  async function arrived(id) {
    const { at } = file.server
    if (!at || at.cloud !== id || file.status.state !== 'needs-permission') return files(id)
    try {
      await file.reconnect()
    } catch (err) {
      if (!err || err.code !== 'E_DIFFERENT_DOC') return files(id, err)
      await file.retryCloud() // an empty page that goes back to the workspace it had opened
    }
    if (file.status.state === 'linked') done('Every change is now saved into ')
    else files(id, file.status.error)
  }

  function done(words, more) {
    if (el.isConnected) tools.shut(true)
    tools.say(words + fileWords(placeName(file.status.fileName, file.server)) + (more || ''))
  }

  // ---- the files ----

  async function files(id, err) {
    const failed = failure()
    const list = h('ul', { class: 'pf-fs-list', test: 'fm-cloud-files', hidden: true })
    const what = fine('Looking for Planfile files\u2026')
    const make = button('Put this workspace there as a new file', { class: 'pf-btn pf-primary', test: 'fm-cloud-create', onclick: () => connect({ how: 'create' }) })
    const out = button('Sign out', { class: 'pf-btn', test: 'fm-cloud-signout', onclick: () => {
      file.cloud.signOut(id)
      services()
    } })
    const back = button('Back', { class: 'pf-btn', test: 'fm-cloud-back', onclick: () => services() })
    const left = fine('', 'fm-left-behind')
    left.hidden = true
    const other = button('Open that workspace instead', { class: 'pf-btn', test: 'fm-cloud-open', hidden: true, onclick: () => connect({ how: 'open', file: chosen }) })
    let chosen = null
    let working = false

    async function connect({ how, file: picked }) {
      if (working) return
      working = true
      chosen = picked || null
      other.hidden = left.hidden = true
      tell(failed, null)
      try {
        if (how === 'open') tools.saveFirst(env())
        const name = how === 'create' ? await freeName() : ''
        const st = await file.connectCloud({ service: id, how, file: picked, name })
        if (st.state === 'linked') done(how === 'open' ? 'Opened ' : 'Every change is now saved into ', how === 'open' ? '. This page now shows what it holds.' : '')
        else tell(failed, st.error || { message: 'The file was not taken.' })
      } catch (error) {
        if (error && error.code === 'E_DIFFERENT_DOC') {
          left.textContent = leftBehind(env())
          left.hidden = !left.textContent
          other.hidden = false
        }
        tell(failed, error)
      }
      working = false
    }
    /** A name no file there has yet: Dropbox would refuse a second one, and in Drive two could not be told apart. */
    async function freeName() {
      const taken = new Set((await file.cloud.list(id)).map((f) => f.name.toLowerCase()))
      const base = String(ctx.store.get('ws').name || 'planfile').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) || 'planfile'
      for (let n = 1; ; n++) {
        const name = base + (n > 1 ? ' ' + n : '') + '.html'
        if (!taken.has(name.toLowerCase())) return name
      }
    }

    const signal = page(what, list, failed, left, actions(make, other), actions(back, out))
    if (err) tell(failed, err)
    try {
      const found = await file.cloud.list(id)
      if (signal.aborted) return
      what.textContent = found.length ? 'Choose the file this page should save into, or make a new one.' : 'There is no file of Planfile in your ' + nameOf(id) + ' yet.'
      list.hidden = found.length === 0
      list.replaceChildren(...found.map((f) => h('li', { class: 'pf-fs-item' }, h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, clip(closedName(f.name), 120)), f.modified ? h('div', { class: 'pf-fs-item-sub' }, 'Changed ' + ago(new Date(f.modified).toISOString(), ctx.now())) : null), button('Use', { class: 'pf-btn', test: 'fm-cloud-use', label: 'Use ' + clip(closedName(f.name), 120), onclick: () => connect({ how: 'link', file: { id: f.id, name: f.name } }) }))))
      tools.place()
    } catch (error) {
      if (signal.aborted) return
      if (error && error.code === 'E_SERVER_AUTH') return keys(id, error)
      what.textContent = 'The files could not be listed.'
      tell(failed, error)
    }
  }

  const { at } = file.server
  if (at && at.cloud) choose(at.cloud)
  else services()
  return { el, refresh() {}, focus: body.querySelector('input, button'), allowed: (now) => !now.frozen && now.state !== 'readonly-newer', leave: () => turn.abort() }
}
