// Members, the write side (docs/BOARD.md rule 3): every user action is one store transaction with a label a person
// can read. Pure apart from the store it is handed: no window, no document, so it runs in Node.
//
// A member is a name the people of a workspace agreed on (`member`: `name`, `color`); there are no accounts. A card
// holds its members as the set `assignees`, which the store keeps sorted by id.
//
// Where members are listed to choose from (the sheet, the picker, the rows of the filter, the lanes) they stand in
// the order of their names, whatever the case and the accents; two of one name by id (`membersOf`, `sortMembers`).
// The order is the same on every device and in Node: it follows no language of a browser, for it decides under
// which member a card is shown, and what a card loses when it is put under another (`putCardMember`).
//
// An action that finds nothing to do (the card already has the member, the name is the one it has) makes no
// transaction and answers false; so does an action on a card or a member that has gone, and one that would give two
// members the same name. Nothing throws for a record that is not there.
//
// Deleting a member takes it off every card in the same transaction (archived cards too), so no card is left
// pointing at nobody and one undo puts it back on all of them. A card can still name a member that is gone (a merge,
// a file edited by hand: the store never checks again a member a set already had), so every reader here leaves out
// what no longer exists, and a tick writes the raw set back as it found it.
import { COLORS } from '../../core/registry.js'

const clean = (text) => (typeof text === 'string' ? text.trim() : '')
/** A name as two names are compared: trimmed, whatever the case. */
const fold = (text) => clean(text).toLowerCase()

/** The live record with that id when it is of that type, else null. */
const live = (store, id, type) => {
  const rec = typeof id === 'string' ? store.get(id) : undefined
  return rec && rec.type === type ? rec : null
}

/** Whether `fn`, which makes one transaction, changed anything. */
function changed(store, fn) {
  const before = store.version
  fn()
  return store.version !== before
}

/** The first letter or digit of a word with what belongs to it (an accent, the parts of one emoji), else its first character. */
function letter(word) {
  let parts = null
  try {
    parts = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), (part) => part.segment)
  } catch (err) {
    parts = Array.from(word) // no segmenter here: by code point
  }
  return parts.find((part) => /[\p{L}\p{N}]/u.test(part)) || parts[0] || ''
}

/**
 * The initials of a name for a face: the first letters of its first and its last word, in upper case; of a name of
 * one word, its first letter. A word without a letter gives its first character, so a name that is one emoji shows
 * the emoji. → '?' for no name.
 */
export function initials(name) {
  const words = clean(name).split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (letter(words[0]) + (words.length > 1 ? letter(words[words.length - 1]) : '')).toUpperCase()
}

// ---- a name inside other words: a tooltip, a toast, a note ----
// A name comes out of the data: it can be long, and it can hold a mark that turns the direction of writing (U+202E,
// "right-to-left override", and its kin). Left open, such a mark turns what stands after the name too: the comma,
// the next name, the closing quote, the rest of the sentence.

/**
 * The marks that close what `text` opened and left open of the marks that turn the direction of writing. → '' for
 * a text that leaves nothing open.
 */
export function shut(text) {
  if (!/[\u202a-\u202e\u2066-\u2068]/.test(text)) return ''
  const open = [] // the closing mark each open one needs, innermost last
  for (const ch of text) {
    const c = ch.charCodeAt(0)
    if (c === 0x202c) {
      if (open[open.length - 1] === '\u202c') open.pop() // ends an embedding or an override, never an isolate
    } else if (c === 0x2069) {
      const at = open.lastIndexOf('\u2069') // ends the last isolate, and what was opened inside it
      if (at >= 0) open.length = at
    } else if (c >= 0x202a && c <= 0x202e) open.push('\u202c')
    else if (c >= 0x2066 && c <= 0x2068) open.push('\u2069')
  }
  return open.reverse().join('')
}

/** A name where other words follow it (a tooltip that lists names, a sentence): what it opened is closed behind it. */
export function closed(name) {
  return name + shut(name)
}

/**
 * `name` in at most `max` characters, the mark that it was cut among them. The cut lies between two characters as a
 * reader sees them: never through half a character, and never through an emoji that joiners hold together (cut
 * after its first part, a family of four would be named as a man).
 */
export function clip(name, max) {
  if (name.length <= max) return name
  let out = ''
  try {
    for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)) {
      if (part.index + part.segment.length > max - 1) break
      out += part.segment
    }
  } catch (err) {
    out = '' // no segmenter here: by code point, below
  }
  return (out || name.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')) + '…'
}

/**
 * A name, or a typed text, as a sentence quotes it: on one line, cut where it gets longer than `max`, in curly
 * quotes that stand where they are written, whatever the name holds.
 */
export function quoted(name, max = 40) {
  const said = clip(String(name).replace(/\s+/g, ' ').trim(), max)
  return '“' + closed(said) + '”'
}

/**
 * Names as a sentence lists them, each in quotes: one, "one and two", "one, two and three"; of more than three, two
 * and how many others. A name is said with `max` characters at most.
 */
export function listed(names, max = 20) {
  const all = names.map((name) => quoted(name, max))
  if (all.length > 3) return all[0] + ', ' + all[1] + ' and ' + (all.length - 2) + ' others'
  return all.length < 2 ? all.join('') : all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1]
}

/** A name as members are put in order: trimmed, without case and without accents. */
export function nameKey(name) {
  return clean(name).toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '')
}

// The key of a member record, kept with the record: a record is a new object whenever it changes.
const KEYS = new WeakMap()
function keyOf(store, member) {
  let key = KEYS.get(member)
  if (key === undefined) KEYS.set(member, (key = nameKey(store.value(member, 'name'))))
  return key
}

/** Whether member `a` stands before member `b` where members are listed: by name, two of one name by id. */
export function memberBefore(store, a, b) {
  const [x, y] = [keyOf(store, a), keyOf(store, b)]
  return x < y || (x === y && a.id < b.id)
}

/** Member records in the order they are listed in. → a new array. */
export function sortMembers(store, members) {
  return members.slice().sort((a, b) => (a === b ? 0 : memberBefore(store, a, b) ? -1 : 1))
}

/** The members of the workspace in the order they are listed in. */
export function membersOf(store) {
  return sortMembers(store, store.list('member'))
}

/** The member a card is shown under where cards are grouped by member: the first of its members as they are listed. → the record, or null for a card of nobody. */
export function firstMember(store, card) {
  let first = null
  for (const id of store.value(card, 'assignees')) {
    const member = store.get(id)
    if (member && member.type === 'member' && (!first || memberBefore(store, member, first))) first = member
  }
  return first
}

/** The members of a card that exist, as its set holds them (by id). */
export function assigneesOf(store, card) {
  const out = []
  for (const id of store.value(card, 'assignees')) {
    const member = store.get(id)
    if (member && member.type === 'member') out.push(member)
  }
  return out
}

/** Whether a member other than `exceptId` already has that name: compared trimmed and whatever the case. An empty name is nobody's. */
export function nameTaken(store, name, exceptId = null) {
  const want = fold(name)
  return !!want && store.list('member').some((member) => member.id !== exceptId && fold(store.value(member, 'name')) === want)
}

/** The colour a new member starts with: the first one that no member has yet; when all are taken, the one the fewest have. */
export function freeMemberColor(store) {
  const used = new Map(COLORS.map((color) => [color, 0]))
  for (const member of store.list('member')) used.set(store.value(member, 'color'), (used.get(store.value(member, 'color')) || 0) + 1)
  return COLORS.reduce((best, color) => (used.get(color) < used.get(best) ? color : best), COLORS[0])
}

/**
 * "Add member": a member with that name and colour (left out: `freeMemberColor`). With `cardId` the card gets the
 * new member in the same transaction; a card that has gone is left out. → the member id, or null when the name is
 * empty or another member has it.
 */
export function createMember(store, { name, color } = {}, cardId = null) {
  const called = clean(name)
  if (!called || nameTaken(store, called)) return null
  const tint = color || freeMemberColor(store)
  return store.tx('Add member', (t) => {
    const id = t.create('member', { name: called, color: tint })
    const card = typeof cardId === 'string' ? t.get(cardId) : undefined
    if (card && card.type === 'card') t.update(cardId, { assignees: store.value(card, 'assignees').concat(id) })
    return id
  })
}

/**
 * "Rename member", "Recolour member", or "Edit member" for both at once (a key left out is left alone).
 * → false when nothing changes, when the member has gone, and when the new name is empty or another member's.
 */
export function editMember(store, memberId, { name, color } = {}) {
  const member = live(store, memberId, 'member')
  if (!member) return false
  const patch = {}
  if (name !== undefined && clean(name) !== (store.value(member, 'name') || '')) {
    if (!clean(name) || nameTaken(store, name, memberId)) return false
    patch.name = clean(name)
  }
  if (color !== undefined && color !== store.value(member, 'color')) patch.color = color
  const label = patch.name === undefined ? 'Recolour member' : patch.color === undefined ? 'Rename member' : 'Edit member'
  if (patch.name === undefined && patch.color === undefined) return false
  return changed(store, () => store.tx(label, (t) => t.update(memberId, patch)))
}

/** How many cards the member is on, archived ones included. */
export function cardsWithMember(store, memberId) {
  return store.list('card', { where: { assignees: memberId } }).length
}

/**
 * "Delete member": the member is deleted and comes off every card it was on, in one transaction.
 * → how many cards it was on (0 is a deletion too), or false when it has gone already.
 */
export function deleteMember(store, memberId) {
  if (!live(store, memberId, 'member')) return false
  const cards = store.list('card', { where: { assignees: memberId } })
  store.tx('Delete member', (t) => {
    for (const card of cards) t.update(card.id, { assignees: store.value(card, 'assignees').filter((id) => id !== memberId) })
    t.remove(memberId)
  })
  return cards.length
}

/**
 * "Assign member" or "Unassign member": the card gets the member (`on`) or loses it. → false when the card already
 * is as asked, when the card has gone, or when a member that has gone was to be assigned.
 */
export function setCardMember(store, cardId, memberId, on) {
  const card = live(store, cardId, 'card')
  if (!card) return false
  const mine = store.value(card, 'assignees')
  if (mine.includes(memberId) === !!on) return false
  if (on && !live(store, memberId, 'member')) return false
  const next = on ? mine.concat(memberId) : mine.filter((id) => id !== memberId)
  return changed(store, () => store.tx(on ? 'Assign member' : 'Unassign member', (t) => t.update(cardId, { assignees: next })))
}

/**
 * Inside a transaction of somebody else (a card dropped into the lane of a member, a card made in one): the card
 * is made to show under that member, and no more is changed than that takes. A card shows under the first of its
 * members as members are listed (`firstMember`: by name). It loses the member it was shown under and every member
 * of its own that stands before the new one in that order, and gains the new one; the members after the new one
 * stay. For `memberId` null (the lane of the cards that have nobody) it loses them all. The card and the members
 * are read from the transaction, so a card that was made in it can be put too.
 *
 * → false, and nothing written, for a card or a member that is not there. Otherwise the ids of the members that
 * came off besides the one the card was shown under, in the order members are listed in: `[]` when only that one
 * did, when none did, and when the card was under the new member already (then nothing is written). An id in the
 * set that names no member is never counted; it is left where it is, and goes with the others when all are taken off.
 */
export function putCardMember(t, store, cardId, memberId) {
  const card = typeof cardId === 'string' ? t.get(cardId) : undefined
  if (!card || card.type !== 'card') return false
  const memberIn = (id) => {
    const rec = typeof id === 'string' ? t.get(id) : undefined
    return rec && rec.type === 'member' ? rec : null
  }
  const to = memberId === null ? null : memberIn(memberId)
  if (memberId !== null && !to) return false
  const all = store.value(card, 'assignees')
  const mine = sortMembers(store, all.map(memberIn).filter(Boolean))
  if (!to) {
    if (all.length) t.update(cardId, { assignees: [] })
    return mine.slice(1).map((member) => member.id)
  }
  if (mine.length && mine[0].id === to.id) return []
  // (The one it was shown under is the first of them, and stays the first of what comes off.)
  const off = mine.filter((member, at) => at === 0 || memberBefore(store, member, to)).map((member) => member.id)
  t.update(cardId, { assignees: all.filter((id) => !off.includes(id)).concat(all.includes(to.id) ? [] : [to.id]) })
  return off.slice(1)
}
