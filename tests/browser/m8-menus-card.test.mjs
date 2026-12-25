// M8, the board interface (docs/BOARD.md): the card menu and the move picker of the built file, driven the way a
// person drives them; both menus while the store changes underneath them; the rows other modules add to the two
// menus as parts (ctx.parts.cardMenu, ctx.parts.listMenu), with parts made up here; and a read-only workspace.
//
// The list menu, hostile text, a phone and the three sizes are in tests/browser/m8-menus.test.mjs. What the two
// files share (the tap on the served build, the fixture, the readers in the page, the helpers, and what they are
// for) is tests/lib/m8-menus.mjs.
import {
  run, finish, t, q, B, inPage, until, see, cardsIn, rec, outside, drawn, b, open, step, drive, scenario, EVIL, LONG,
  fix, ids, newerText, wide, CARD_ROWS,
} from '../lib/m8-menus.mjs'

await run(async () => {
  // =================================================================================================================
  // The card menu.
  // =================================================================================================================
  await scenario('card menu', async () => {
    b.server.put('/m8m-card.html', fix.text)
    const p = await open(await wide(), '/m8m-card.html', { linked: true })
    const d = drive(p)
    await drawn(p, 'card menu: the fixture is drawn')
    const todo = () => cardsIn(p, ids.todo)

    await d.cardMenu(ids.t1)
    await see(p, 'rows', [], ['card-menu-cover', 'card-menu-move', 'card-menu-top!', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done'], 'the quick-edit button of a card opens its menu: Cover… (the row of the covers), Move…, to top (not for the first card), to bottom, Duplicate, Make template (the row of the card templates), Select (the row of the selection), Mark done; nothing that needs a module which is not there')
    t.eq([await B(p, 'pop'), (await B(p, 'box', 'card-menu-pop')).inside, await B(p, 'focus')], ['card-menu-pop', true, ['card-menu-cover', null]], 'the menu lies inside the window with the keyboard on its first row')
    await step(p, '"Move to bottom"', () => d.T('card-menu-bottom').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await todo(), await B(p, 'pop')], [[ids.t2, ids.t3, ids.t4, ids.t1], null], 'the card is last in its list and the menu is closed')
    await d.cardMenu(ids.t1)
    await see(p, 'rows', [], ['card-menu-cover', 'card-menu-move', 'card-menu-top', 'card-menu-bottom!', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done'], 'for the last card "Move to bottom" cannot be pressed')
    await step(p, '"Move to top"', () => d.T('card-menu-top').click(), ['local:Move card'])
    t.eq(await todo(), [ids.t1, ids.t2, ids.t3, ids.t4], 'the card is first again')

    const seq = Math.max(...(await inPage(p, () => window.planfile.store.list('card').map((c) => c.num))))
    await d.cardMenu(ids.t1)
    await step(p, '"Duplicate"', () => d.T('card-menu-duplicate').click(), ['local:Duplicate card'])
    const after = await drawn(p, 'the duplicate is drawn')
    const twin = after[0][2][1]
    t.eq([after[0][2].length, after[0][2][0], await B(p, 'card', twin)], [5, ids.t1, { title: 'item 10', num: '#' + (seq + 1), done: 'false', checks: '1/2' }], 'the copy stands right below the card, with its title, a fresh number and its checklist')
    t.eq(await rec(p, twin, ['title', 'due', 'desc', 'labels']), await rec(p, ids.t1, ['title', 'due', 'desc', 'labels']), 'and with the very same title (no "(copy)"), its due date, description and labels')
    await see(p, 'focus', [], ['card-tile', twin], 'the keyboard is on the copy')
    t.eq([await B(p, 'toasts'), await B(p, 'pop')], [['Card duplicated [Undo]'], null], 'a toast says "Card duplicated" and offers Undo; the menu is closed')
    await step(p, 'Undo in the toast takes the duplicate away', () => d.T('toast-action').click(), ['undo:Duplicate card'])
    const back = await drawn(p, 'the board after the undo')
    t.eq([back[0][2], await B(p, 'toasts')], [[ids.t1, ids.t2, ids.t3, ids.t4], []], 'the list holds its four cards again and the toast is gone')
    await d.cardMenu(ids.t4)
    await step(p, '"Duplicate" of the last card', () => d.T('card-menu-duplicate').click(), ['local:Duplicate card'])
    const last = (await drawn(p, 'the second duplicate is drawn'))[0][2]
    t.eq([last.length, last[3], await B(p, 'toasts')], [5, ids.t4, ['Card duplicated [Undo]']], 'the copy of the last card is the new last card')
    await step(p, 'another action: the card above is ticked', () => d.card(ids.t3).locator(q('card-done')).click(), ['local:Mark card done'])
    await see(p, 'toasts', [], [], 'the toast went with that change, so its Undo can never take back the tick')
    await step(p, 'the undo button takes the tick back', () => d.T('undo').click(), ['undo:Mark card done'])
    await step(p, 'and once more the duplicate', () => d.T('undo').click(), ['undo:Duplicate card'])
    // by keyboard alone, and where the keyboard is when the copy it stands on goes again
    await drawn(p, 'the board without the duplicates')
    await d.card(ids.t2).locator(q('card-menu')).focus()
    await d.press('Enter')
    await see(p, 'focus', [], ['card-menu-cover', null], 'keyboard: Enter on the quick-edit button opens the menu')
    await d.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
    t.eq(await B(p, 'focus'), ['card-menu-duplicate', null], 'four times down, past "Cover…": "Duplicate"')
    await step(p, 'Enter duplicates the card', () => d.press('Enter'), ['local:Duplicate card'])
    const byKeys = (await drawn(p, 'the duplicate made by keyboard is drawn'))[0][2]
    t.eq([byKeys.length, byKeys[1]], [5, ids.t2], 'the copy stands below the card')
    await see(p, 'focus', [], ['card-tile', byKeys[2]], 'and has the keyboard')
    await step(p, 'Ctrl+Z, on the copy, takes it back', () => d.press('Control+z'), ['undo:Duplicate card'])
    await drawn(p, 'the board after Ctrl+Z')
    await see(p, 'focus', [], ['card-tile', ids.t3], 'the copy is gone and the keyboard is not on the page: it is on the card that now stands where the copy stood')
    await d.card(ids.t2).locator(q('card-menu')).focus()
    await d.press('Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
    await step(p, 'the same again', () => d.press('Enter'), ['local:Duplicate card'])
    await drawn(p, 'the duplicate is drawn once more')
    await d.T('toast-action').focus()
    await step(p, 'Enter on "Undo" in the toast takes it back', () => d.press('Enter'), ['undo:Duplicate card'])
    await drawn(p, 'the board after the undo from the toast')
    await see(p, 'toasts', [], [], 'the toast is gone')
    t.eq(await B(p, 'focus'), ['card-tile', ids.t3], 'and the keyboard, which was in the toast, is not on the page either: it is on the card that took the place of the copy')

    await d.cardMenu(ids.t2)
    t.eq(await B(p, 'row', 'card-menu-done'), 'Mark as done', 'a card that is not done offers "Mark as done"')
    await step(p, '"Mark as done"', () => d.T('card-menu-done').click(), ['local:Mark card done'])
    await see(p, 'card', [ids.t2], { title: 'Item 2', num: '#2', done: 'true', checks: null }, 'the card is done')
    await d.cardMenu(ids.t2)
    t.eq(await B(p, 'row', 'card-menu-done'), 'Mark as not done', 'a done card offers "Mark as not done"')
    await step(p, '"Mark as not done"', () => d.T('card-menu-done').click(), ['local:Mark card not done'])
    t.eq(await rec(p, ids.t2, ['done', 'doneAt']), [false, null], 'the card is not done')

    // ---- the rows that belong to other modules: stood in for by the test ----
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, true)
    const full = ['card-menu-open', 'card-menu-labels', 'card-menu-due', 'card-menu-cover', 'card-menu-move', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done', 'card-menu-archive']
    const tile = '<card-tile ' + ids.t2 + '>'
    const edit = '<card-menu ' + ids.t2 + '>'
    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], full, 'with the other modules there, the menu offers Open card, Labels…, Dates… and Archive as well')
    await step(p, '"Open card" writes nothing', () => d.T('card-menu-open').click(), [])
    t.eq([await B(p, 'calls'), await B(p, 'pop'), await B(p, 'focus')], [[['openCard', ids.t2, tile]], null, ['card-tile', ids.t2]], 'openCard(the card, its tile): the tile outlives a redraw, so the dialog can return the keyboard to it')
    await d.cardMenu(ids.t2)
    await d.T('card-menu-labels').click()
    t.eq([await B(p, 'calls'), await B(p, 'pop')], [[['labelPicker', ids.t2, edit]], null], '"Labels…": labelPicker(the card, the quick-edit button), with this menu closed first so that the picker can open on the same button')
    await d.cardMenu(ids.t2)
    await d.T('card-menu-due').click()
    t.eq(await B(p, 'calls'), [['duePicker', ids.t2, edit]], '"Dates…": duePicker(the card, the quick-edit button)')
    await B(p, 'quiet')
    await d.cardMenu(ids.t2)
    await step(p, '"Archive" hands the card to archiveCards and writes nothing itself', () => d.T('card-menu-archive').click(), [])
    t.eq([await B(p, 'calls'), await B(p, 'toasts')], [[['archiveCards', [ids.t2]]], []], 'archiveCards([the card]); no toast of this module')
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, false)
    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], CARD_ROWS, 'without the hooks those rows are gone again')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['card-menu', ids.t2]], 'Escape closes the menu and returns to the quick-edit button')

    // ---- by keyboard alone ----
    await d.card(ids.t3).focus()
    for (let i = 0; i < 4 && (await B(p, 'focus'))[0] !== 'card-menu'; i++) await p.keyboard.press('Tab')
    t.eq(await B(p, 'focus'), ['card-menu', ids.t3], 'keyboard: Tab from the card reaches its quick-edit button')
    await d.press('Enter')
    await see(p, 'focus', [], ['card-menu-cover', null], 'Enter opens the menu with the keyboard on its first row')
    await d.press('End')
    await step(p, 'End and Enter mark the card done', () => d.press('Enter'), ['local:Mark card done'])
    await until(p, () => window.__b.focus() !== null)
    t.eq([(await B(p, 'focus'))[1], await B(p, 'pop')], [ids.t3, null], 'the menu is closed and the keyboard is still at that card')
    await d.card(ids.t3).focus()
    for (let i = 0; i < 4 && (await B(p, 'focus'))[0] !== 'card-menu'; i++) await p.keyboard.press('Tab')
    await d.press('Enter', 'ArrowDown', 'Enter')
    await see(p, 'focus', [], ['move-to-list', null], 'down to "Move…" and Enter open the move picker with the keyboard on the list')
    await d.press('ArrowDown')
    await see(p, 'select', ['move-to-list'], [ids.doing, ['Todo', 'Doing', 'Done', 'Empty', 'Folded']], 'down in the list field picks the next list (the arrows belong to the field here, not to the menu)')
    await d.press('Tab')
    t.eq([await B(p, 'focus'), await B(p, 'select', 'move-to-position')], [['move-to-position', null], ['2', ['1 (top)', '2', '3 (bottom)']]], 'Tab goes on to the position, which is the bottom of that list')
    await d.press('ArrowUp', 'Tab')
    t.eq(await B(p, 'focus'), ['move-go', null], 'Tab goes on to "Move"')
    await step(p, 'Enter moves the card', () => d.press('Enter'), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.doing), await B(p, 'toasts'), await B(p, 'pop')], [[ids.d1, ids.t3, ids.d2], ['Card moved to “Doing” [Undo]'], null], 'to the second place of the other list; a toast says where it went')
  })

  // =================================================================================================================
  // The move picker.
  // =================================================================================================================
  await scenario('move picker', async () => {
    b.server.put('/m8m-move.html', fix.text)
    const p = await open(await wide(), '/m8m-move.html', { linked: true })
    const d = drive(p)
    const start = await drawn(p, 'move picker: the fixture is drawn')
    const pick = async (id) => {
      await d.cardMenu(id)
      await d.T('card-menu-move').click()
      await until(p, () => window.__b.pop() === 'move-pop')
    }

    await pick(ids.t2)
    t.eq([await B(p, 'rows'), (await B(p, 'box', 'move-pop')).inside], [['move-to-board', 'move-to-list', 'move-to-position', 'move-go'], true], '"Move…" replaces the card menu by the move picker: board, list, position and a Move button')
    t.eq([await B(p, 'select', 'move-to-board'), await B(p, 'select', 'move-to-list'), await B(p, 'select', 'move-to-position')], [[ids.alpha, ['Alpha', 'Beta']], [ids.todo, ['Todo', 'Doing', 'Done', 'Empty', 'Folded']], ['1', ['1 (top)', '2 (current)', '3', '4 (bottom)']]], 'it is set to where the card is; archived boards and lists are not offered; the positions are 1 to n with top, bottom and the current one named')
    await step(p, '"Move" with nothing chosen moves nothing', () => d.T('move-go').click(), [])
    t.eq([await B(p, 'pop'), await B(p, 'toasts'), await drawn(p, 'nothing moved')], [null, [], start], 'the picker closes without a word, and the board is as it was')

    await pick(ids.t2)
    await d.T('move-to-position').selectOption({ index: 3 })
    await step(p, 'another position in the same list', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.todo), await B(p, 'toasts'), await B(p, 'pop')], [[ids.t1, ids.t3, ids.t4, ids.t2], ['Card moved to “Todo” [Undo]'], null], 'the card is at the bottom; a toast says where it went and offers Undo')

    await pick(ids.t2)
    await d.T('move-to-list').selectOption(ids.done)
    t.eq(await B(p, 'select', 'move-to-position'), ['1', ['1 (top)', '2 (bottom)']], 'another list chosen: the positions are those of that list, set to its bottom')
    await d.T('move-to-position').selectOption({ index: 0 })
    await step(p, 'to the top of a list that completes its cards', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the moved card is drawn')
    t.eq([await cardsIn(p, ids.done), await rec(p, ids.t2, ['done']), await B(p, 'toasts')], [[ids.t2, ids.x1], [true], ['Card moved to “Done” [Undo]']], 'the card is first there and done, in the same transaction')

    await pick(ids.t3)
    await d.T('move-to-board').selectOption(ids.beta)
    t.eq([await B(p, 'select', 'move-to-list'), await B(p, 'select', 'move-to-position')], [[ids.inbox, ['Inbox', 'Later']], ['2', ['1 (top)', '2', '3 (bottom)']]], 'another board chosen: its lists, the first one set, at the bottom')
    await d.T('move-to-list').selectOption(ids.later)
    t.eq(await B(p, 'select', 'move-to-position'), ['0', ['1 (top)']], 'an empty list has one position')
    await step(p, 'to a list of another board', () => d.T('move-go').click(), ['local:Move card'])
    await drawn(p, 'the board without the card is drawn')
    t.eq([await cardsIn(p, ids.later, 1), await cardsIn(p, ids.todo), (await rec(p, ids.t3, ['done']))[0], await B(p, 'toasts')], [[ids.t3], [ids.t1, ids.t4], true, ['Card moved to “Later” on “Beta” [Undo]']], 'the card is on the other board and gone from this one, done by the rule of its new list; the toast names the list and the board')
    await step(p, 'Undo in the toast brings it back', () => d.T('toast-action').click(), ['undo:Move card'])
    await drawn(p, 'the card is drawn again')
    t.eq([await cardsIn(p, ids.todo), await rec(p, ids.t3, ['done', 'doneAt'])], [[ids.t1, ids.t3, ids.t4], [false, null]], 'to its place in its list, not done')

    // Undo in a toast means the action the toast names. Once something else has changed here, it no longer does:
    // the toast goes at that change (ctx.sayUndo), as every other "done, Undo" toast of the board does. (That a
    // change from another tab leaves it up is proven with real tabs in tests/browser/m8-outside.test.mjs.)
    await pick(ids.t1)
    await d.T('move-to-position').selectOption({ index: 2 })
    await step(p, 'a card moved to the bottom', () => d.T('move-go').click(), ['local:Move card'])
    t.eq(await B(p, 'toasts'), ['Card moved to “Todo” [Undo]'], 'its toast offers Undo')
    await step(p, 'and then another card ticked', () => d.card(ids.t4).locator(q('card-done')).click(), ['local:Mark card not done'])
    await see(p, 'toasts', [], [], 'the toast of the move went with that change: its Undo would have taken back the tick')
    t.eq([await rec(p, ids.t4, ['done']), await B(p, 'count', 'toast-action')], [[false], 0], 'nothing offers to undo the move in the name of the tick')

    // Another module opens the picker through the hook, on an anchor of its own (here: the tile of the card).
    await B(p, 'via', 'movePicker', ids.t4)
    await see(p, 'select', ['move-to-position'], ['1', ['1 (top)', '2 (current)', '3 (bottom)']], 'hooks.movePicker(card, anchor) opens the picker for that card on that anchor')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['card-tile', ids.t4]], 'Escape closes it and returns to the anchor')
    await B(p, 'via', 'cardMenu', ids.t4)
    await see(p, 'rows', [], CARD_ROWS, 'hooks.cardMenu(card, anchor) opens the card menu on any anchor: what a right-click or a shortcut will call')
    await p.keyboard.press('Escape')
  })

  // =================================================================================================================
  // The store changes underneath an open menu: another writer, here a transaction made from the page.
  // =================================================================================================================
  await scenario('outside changes', async () => {
    b.server.put('/m8m-out.html', fix.text)
    const p = await open(await wide(), '/m8m-out.html')
    const d = drive(p)
    await drawn(p, 'outside: the fixture is drawn')

    await d.listMenu(ids.empty)
    await see(p, 'rows', [], ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all!', 'list-menu-sort!', 'list-menu-limit', 'list-menu-estimate-unit', 'list-menu-done-rule', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse'], 'the menu of the empty list is open: the rows that need cards cannot be pressed, the list can be moved either way')
    await d.press('ArrowDown', 'ArrowDown')
    await outside(p, (tx, list) => {
      tx.create('card', { list, title: 'One' })
      tx.create('card', { list, title: 'Two' })
      tx.update(list, { wip: 7, doneRule: true })
    }, ids.empty)
    await see(p, 'rows', [], ['list-menu-add', 'list-menu-rename', 'list-menu-copy', 'list-menu-move-all', 'list-menu-sort', 'list-menu-limit', 'list-menu-estimate-unit', 'list-menu-done-rule+', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse'], 'cards, a limit and the done rule arrive from outside: the open menu shows them (rows can be pressed, the rule is ticked; the two rows that move the list are as they were)')
    t.eq([await d.T('list-menu-limit').inputValue(), await B(p, 'focus')], ['7', ['list-menu-copy', null]], 'the limit field holds the new limit, and the keyboard is on the row it was on')
    await d.T('list-menu-move-all').click()
    const fresh = await outside(p, (tx, a) => {
      tx.remove(a.doing)
      return tx.create('list', { board: a.alpha, name: 'Arrived' })
    }, ids)
    await see(p, 'targets', [], [[ids.todo, 'Todo'], [ids.done, 'Done'], [ids.folded, 'Folded'], [fresh, 'Arrived']], 'in the second view a list deleted outside leaves the choices and a list made outside joins them')
    await outside(p, (tx, list) => tx.remove(list), ids.empty)
    await see(p, 'pop', [], null, 'the list itself is deleted outside: its menu closes')
    await drawn(p, 'the board without the list is drawn')

    await d.cardMenu(ids.t2)
    await see(p, 'rows', [], CARD_ROWS, 'the menu of a card is open')
    await d.press('End')
    await outside(p, (tx, card) => tx.update(card, { title: 'Renamed outside', done: true }), ids.t2)
    await see(p, 'row', ['card-menu-done'], 'Mark as not done', 'the card is renamed and ticked outside (its tile is drawn again): the menu stays, and its row now reads "Mark as not done"')
    t.eq([await B(p, 'pop'), await B(p, 'focus'), (await B(p, 'card', ids.t2)).title], ['card-menu-pop', ['card-menu-done', null], 'Renamed outside'], 'the keyboard is on the row it was on')
    await outside(p, (tx, a) => tx.move(a.t2, { parent: a.done }), ids)
    await see(p, 'rows', [], ['card-menu-cover', 'card-menu-move', 'card-menu-top', 'card-menu-bottom!', 'card-menu-duplicate', 'card-menu-template', 'card-menu-select', 'card-menu-done'], 'the card is moved to the bottom of another list outside: the menu follows it there')
    await step(p, 'a row pressed after all that acts on the card as it now is', () => d.T('card-menu-top').click(), ['local:Move card'])
    t.eq(await cardsIn(p, ids.done), [ids.t2, ids.x1], 'it went to the top of the list it is in now')
    await d.cardMenu(ids.t2)
    await outside(p, (tx, card) => tx.remove(card), ids.t2)
    await see(p, 'pop', [], null, 'the card is deleted outside: its menu closes')
    await d.cardMenu(ids.t3)
    await outside(p, (tx, card) => tx.update(card, { archived: true }), ids.t3)
    await see(p, 'pop', [], null, 'a card archived outside: its menu closes too')

    await d.cardMenu(ids.t4)
    await d.T('card-menu-move').click()
    await d.T('move-to-list').selectOption(ids.done)
    await d.T('move-to-position').selectOption({ index: 0 })
    const added = await outside(p, (tx, a) => {
      tx.update(a.beta, { name: 'Renamed board' })
      return tx.create('list', { board: a.alpha, name: 'Late list' })
    }, ids)
    await see(p, 'select', ['move-to-list'], [ids.done, ['Todo', 'Done', 'Folded', 'Arrived', 'Late list']], 'move picker: a list made outside joins the choices, and what was chosen stays chosen')
    t.eq([await B(p, 'select', 'move-to-board'), await B(p, 'select', 'move-to-position')], [[ids.alpha, ['Alpha', 'Renamed board']], ['0', ['1 (top)', '2 (bottom)']]], 'a board renamed outside is shown by its new name; the chosen position stays')
    await outside(p, (tx, list) => tx.remove(list), ids.done)
    await see(p, 'select', ['move-to-list'], [ids.todo, ['Todo', 'Folded', 'Arrived', 'Late list']], 'the chosen list is deleted outside: the picker falls back to the list the card is in')
    await d.T('move-to-list').selectOption(added)
    await outside(p, (tx, card) => tx.remove(card), ids.t4)
    await see(p, 'pop', [], null, 'the card is deleted outside: the picker closes')
    await drawn(p, 'the board is drawn as the store has it')
  })

  // =================================================================================================================
  // Parts: the rows other modules hand to the two menus (ctx.parts.cardMenu, ctx.parts.listMenu), made up here.
  // =================================================================================================================
  await scenario('parts', async () => {
    b.server.put('/m8m-parts.html', fix.text)
    const p = await open(await wide(), '/m8m-parts.html', { linked: true })
    const d = drive(p)
    await drawn(p, 'parts: the fixture is drawn')
    // This scenario proves the parts mechanism with made-up parts, from menus that hold none. The parts of the product
    // ("Cover…" of covers.js, "Estimate unit…" of estimates.js) are set aside for it: their rows are pinned in the
    // scenarios above and in m8-menus.test.mjs, and proven in the tests of their own modules.
    t.eq([(await inPage(p, () => window.__ctx.parts.cardMenu.map((x) => x.key))).includes('cover'), (await inPage(p, () => window.__ctx.parts.listMenu.map((x) => x.key))).includes('estimate')], [true, true], 'the product hands rows to both menus as parts (cover, estimate); they are set aside for this scenario')
    await B(p, 'unpart', 'cardMenu', 'cover')
    await B(p, 'unpart', 'listMenu', 'estimate')
    const part = (kind, spec) => B(p, 'part', kind, spec)
    const one = (key, order, more) => ({ key, order, rows: [['made-' + key, 'Made ' + key]], ...more })
    const tile = (id) => '<card-tile ' + id + '>'
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards', 'archiveList']) await B(p, 'hook', name, true)
    const CARD = ['card-menu-open', 'card-menu-labels', 'card-menu-due', 'card-menu-move', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-done', '---', 'card-menu-archive']
    const LIST = ['list-menu-add', 'list-menu-rename', 'list-menu-copy', '---', 'list-menu-move-all', 'list-menu-sort', 'list-menu-limit-row', 'list-menu-done-rule', 'list-menu-move-left', 'list-menu-move-right', 'list-menu-collapse', '---', 'list-menu-archive-cards', 'list-menu-archive-done', 'list-menu-archive-list']
    /** `rows` with the row of the part at each half step put in: [[after which row, the part's row]]. */
    const among = (rows, puts) => rows.flatMap((r) => [r].concat(puts.filter((x) => x[0] === r).map((x) => x[1])))
    /** The card menu as the app has it: with the row of the card templates and the row "Select" of the selection, the two parts that are built in, until this test takes every part out (unpart). */
    const REAL = among(CARD, [['card-menu-duplicate', 'card-menu-template'], ['card-menu-duplicate', 'card-menu-select']])

    // ---- with no parts the menus are what they were ----
    await d.cardMenu(ids.t2)
    await see(p, 'shape', [], REAL, 'no parts of this test: the card menu holds its own rows, the row of the card templates and the row "Select" of the selection, with a line above "Archive"')
    const cardSize = await B(p, 'size', 'card-menu-pop')
    await p.keyboard.press('Escape')
    await d.listMenu(ids.doing)
    await see(p, 'shape', [], LIST, 'no parts: the list menu holds its own rows in three groups')
    const listSize = await B(p, 'size', 'list-menu-pop')
    await p.keyboard.press('Escape')
    console.log('# m8-menus sizes without parts: card menu ' + cardSize + ', list menu ' + listSize)
    t.eq([cardSize, listSize], [[208, 377], [320, 474]], 'and they measure to the pixel what they measured before there were parts (the card menu with the one row of the card templates and the one of the selection, 32 px each)')

    // ---- the numbers of the built-in rows, written down in docs/BOARD.md: a part at every half step ----
    for (const n of [5, 15, 25, 35, 45, 55, 65, 75, 85, 95]) await part('cardMenu', one('c' + n, n))
    await d.cardMenu(ids.t2)
    await see(p, 'shape', [], ['made-c5'].concat(among(REAL, [['card-menu-open', 'made-c15'], ['card-menu-labels', 'made-c25'], ['card-menu-due', 'made-c35'], ['card-menu-move', 'made-c45'], ['card-menu-top', 'made-c55'], ['card-menu-bottom', 'made-c65'], ['card-menu-duplicate', 'made-c75'], ['card-menu-done', 'made-c85'], ['card-menu-archive', 'made-c95']])), 'card menu: Open card is 10, Labels… 20, Dates… 30, Move… 40, Move to top 50, Move to bottom 60, Duplicate 70, the done row 80, Archive 90 (its line stays right above it): a part of 5, 15, … 95 stands before, between and after them')
    t.eq(await B(p, 'focus'), ['made-c5', null], 'the keyboard is on the first row, which is a part\'s')
    await d.press('ArrowDown', 'ArrowDown')
    t.eq(await B(p, 'focus'), ['made-c15', null], 'the arrow keys walk the rows of parts and the built-in rows alike')
    await d.press('End')
    t.eq(await B(p, 'focus'), ['made-c95', null], 'End is the last row, a part\'s')
    await step(p, 'Enter on the row of a part runs it; the part writes nothing here', () => d.press('Enter'), [])
    t.eq([await B(p, 'picked'), await B(p, 'pop'), await B(p, 'focus')], [[['made-c95', ids.t2, tile(ids.t2)]], null, ['card-menu', ids.t2]], 'rows(id, menu) was given the card; menu.anchor is the tile of the card; menu.close(true) closed the menu and gave the focus back to the quick-edit button')
    await B(p, 'unpart', 'cardMenu')

    for (const n of [5, 15, 25, 35, 45, 55, 65, 75, 85, 95, 105]) await part('listMenu', one('l' + n, n))
    await d.listMenu(ids.doing)
    await see(p, 'shape', [], ['made-l5'].concat(among(LIST, [['list-menu-add', 'made-l15'], ['list-menu-rename', 'made-l25'], ['list-menu-copy', 'made-l35'], ['list-menu-move-all', 'made-l45'], ['list-menu-sort', 'made-l55'], ['list-menu-limit-row', 'made-l65'], ['list-menu-done-rule', 'made-l75'], ['list-menu-move-right', 'made-l85'], ['list-menu-collapse', 'made-l95'], ['list-menu-archive-list', 'made-l105']])), 'list menu: Add a card is 10, Rename list 20, Copy list 30, Move all cards to… 40, Sort by… 50, Card limit 60, the done rule 70, the two rows that move the list 80, Collapse 90, the three archive rows 100: a part of 5, 15, … 105 stands before, between and after them, and nothing comes between the rows of one piece')
    await d.T('made-l85').click()
    t.eq([await B(p, 'picked'), await B(p, 'pop'), await B(p, 'focus')], [[['made-l85', ids.doing, '<list-menu ' + ids.doing + '>']], null, ['list-menu', ids.doing]], 'rows(id, menu) was given the list; menu.anchor is the "⋯" of the list; menu.close(true) returns to it')
    await d.listMenu(ids.doing)
    await d.T('list-menu-sort').click()
    await see(p, 'rows', [], ['list-menu-back', 'list-menu-sort-due', 'list-menu-sort-title', 'list-menu-sort-newest', 'list-menu-sort-oldest'], 'the second views of the list menu ("Sort by…", "Move all cards to…") are its own: no rows of parts there')
    await p.keyboard.press('Escape')
    await B(p, 'unpart', 'listMenu')

    // ---- order, lines, a row or rows or nothing ----
    await part('cardMenu', one('zeta', 45))
    await part('cardMenu', { key: 'alpha', order: 45, rows: [['made-alpha-1', 'Alpha one'], ['made-alpha-2', 'Alpha two']] })
    await part('cardMenu', one('same', 40, { single: true }))
    await part('cardMenu', one('top', -5, { rule: true }))
    await part('cardMenu', one('ruled', 85, { rule: true }))
    await part('cardMenu', one('last', 200, { rule: true }))
    await part('cardMenu', { key: 'none', order: 15, does: 'nothing' })
    await part('cardMenu', { key: 'junk', order: 75, does: 'junk', rows: [['made-junk-1', 'Junk one'], ['made-junk-2', 'Junk two']] })
    await part('cardMenu', { key: 'lost', rows: [['made-lost', 'No order']] })
    await d.cardMenu(ids.t2)
    await see(p, 'shape', [], ['made-top', 'card-menu-open', 'card-menu-labels', 'card-menu-due', 'card-menu-move', 'made-same', 'made-alpha-1', 'made-alpha-2', 'made-zeta', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'made-junk-1', 'made-junk-2', 'card-menu-done', '---', 'made-ruled', '---', 'card-menu-archive', '---', 'made-last', 'made-lost'], 'parts come in by order, then key (alpha before zeta), after a built-in row of the same number (40: right under "Move…"); one that gives a row, several rows, or rows among what is no row shows its rows, one that gives null shows nothing; `rule: true` draws a line above its rows, but not at the top of the menu; a part without an order comes last (as in the dialog and the filter menu), a negative order is before the first built-in row')
    t.eq((await B(p, 'asked', 'none')) > 0, true, 'the part that gave null was asked')
    await p.keyboard.press('Escape')
    await B(p, 'unpart', 'cardMenu', 'top', 'ruled', 'last', 'none', 'junk', 'lost', 'same')

    // ---- a part that is added later, and one that throws ----
    await d.cardMenu(ids.t2)
    await see(p, 'shape', [], among(CARD, [['card-menu-move', 'made-alpha-1'], ['card-menu-move', 'made-alpha-2'], ['card-menu-move', 'made-zeta']]), 'the menu with the two parts that are left')
    await part('cardMenu', { key: 'broken', order: 12, does: 'throws' })
    await part('cardMenu', one('late', 95))
    t.eq((await B(p, 'shape')).includes('made-late'), false, 'a part that is added while the menu is open is not in it yet: the rows are asked for when the menu is brought in line with the store')
    await outside(p, (tx, card) => tx.update(card, { title: 'Item 2, renamed' }), ids.t2)
    const WITH_LATE = ['card-menu-open', 'card-menu-labels', 'card-menu-due', 'card-menu-move', 'made-alpha-1', 'made-alpha-2', 'made-zeta', 'card-menu-top', 'card-menu-bottom', 'card-menu-duplicate', 'card-menu-done', '---', 'card-menu-archive', 'made-late']
    await see(p, 'shape', [], WITH_LATE, 'at the next change of the store it is: a part added after the first paint shows; the part that throws is left out and every other row is there')
    t.eq(await B(p, 'kinds'), [['error', 'Part of this menu could not be shown (broken): made to fail']], 'an error toast names the part that threw and what it threw')
    const askedOnce = await B(p, 'asked', 'broken')
    await d.T('made-zeta').click()
    t.eq([await B(p, 'picked'), await B(p, 'pop')], [[['made-zeta', ids.t2, tile(ids.t2)]], null], 'the rest of the menu works: the row of another part runs')
    await d.cardMenu(ids.t3)
    await see(p, 'shape', [], WITH_LATE, 'the menu of another card opens without the broken part too')
    await p.keyboard.press('Escape')
    t.eq([(await B(p, 'asked', 'broken')) > askedOnce, (await B(p, 'kinds')).length], [true, 1], 'the part was asked again, threw again, and that is not said a second time: still one toast')
    await B(p, 'quiet')
    await d.cardMenu(ids.t3)
    await see(p, 'shape', [], WITH_LATE, 'and again, with the toast dismissed')
    await p.keyboard.press('Escape')
    t.eq(await B(p, 'kinds'), [], 'it is said once, not once per menu')
    await B(p, 'unpart', 'cardMenu')

    // ---- asked again whenever the store changes; the keyboard stays on the row ----
    await part('cardMenu', { key: 'title', order: 85, does: 'title', skip: 'Item 2' })
    await outside(p, (tx, card) => tx.update(card, { title: 'Item 2' }), ids.t2)
    await see(p, 'card', [ids.t2], { title: 'Item 2', num: '#2', done: 'false', checks: null }, 'the card has its name again')
    await d.cardMenu(ids.t2)
    await see(p, 'shape', [], CARD, 'the part gives no row for this card: the menu is as without it')
    await d.press('End')
    await outside(p, (tx, card) => tx.update(card, { title: 'Second' }), ids.t2)
    await see(p, 'row', ['made-title'], 'About Second', 'the card is renamed outside: the part is asked again and now gives a row, which shows')
    t.eq([await B(p, 'shape'), await B(p, 'focus')], [among(CARD, [['card-menu-done', 'made-title']]), ['card-menu-archive', null]], 'at its place, between the done row and the line; the keyboard is on the row it was on')
    await d.press('ArrowUp')
    t.eq(await B(p, 'focus'), ['made-title', null], 'up: the row of the part')
    const askedBefore = await B(p, 'asked', 'title')
    await outside(p, (tx, card) => tx.update(card, { title: 'Third' }), ids.t2)
    await see(p, 'row', ['made-title'], 'About Third', 'renamed again: the row follows')
    t.eq([await B(p, 'focus'), (await B(p, 'asked', 'title')) > askedBefore, await B(p, 'pop')], [['made-title', null], true, 'card-menu-pop'], 'the keyboard stays on the row of the part (by its data-test), though the row is a new element; the menu stays')
    await outside(p, (tx, card) => tx.update(card, { title: 'Item 2' }), ids.t2)
    await see(p, 'shape', [], CARD, 'renamed back: the row is gone again')
    t.eq(await B(p, 'focus'), ['card-menu-open', null], 'and the keyboard, whose row went, is on the first row of the menu, not on the page')
    // its record goes: the menu closes, and no part is asked about a record that is gone
    const askedThen = await B(p, 'asked', 'title')
    await outside(p, (tx, card) => tx.remove(card), ids.t2)
    await see(p, 'pop', [], null, 'the card is deleted outside: the menu closes')
    await drawn(p, 'the board without the card is drawn')
    t.eq([await B(p, 'asked', 'title'), await B(p, 'kinds')], [askedThen, []], 'the part was not asked about a card that is gone (this one would have thrown), and nothing is said')
    await B(p, 'unpart', 'cardMenu')

    // ---- a row that writes and leaves the menu open ----
    await part('cardMenu', { key: 'flag', order: 85, does: 'flag' })
    await d.cardMenu(ids.t3)
    t.eq(await B(p, 'row', 'made-flag'), 'Flag', 'a part whose row reads as the store has the card')
    await step(p, 'a press on it writes', () => d.T('made-flag').click(), ['local:Flag card'])
    await see(p, 'row', ['made-flag'], 'Unflag', 'the menu stays open and the row now reads the other way')
    t.eq([await B(p, 'focus'), await rec(p, ids.t3, ['desc'])], [['made-flag', null], ['flagged']], 'with the keyboard on it')
    await step(p, 'Enter on it writes again', () => d.press('Enter'), ['local:Unflag card'])
    await see(p, 'row', ['made-flag'], 'Flag', 'and the row follows')
    await step(p, 'Ctrl+Z, with the menu open, takes that back', () => d.press('Control+z'), ['undo:Unflag card'])
    await see(p, 'row', ['made-flag'], 'Unflag', 'the row follows the undo as well')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], ['card-menu-pop', ['made-flag', null]], 'the menu is still open, the keyboard still on the row')
    await p.keyboard.press('Escape')
    await B(p, 'unpart', 'cardMenu')

    // ---- a row that opens a popover of its own in place of the menu ----
    await part('cardMenu', { key: 'pop', order: 25, does: 'pop' })
    await part('listMenu', { key: 'pop', order: 35, does: 'pop' })
    const tileSel = q('card-tile') + '[data-id="' + ids.t3 + '"]'
    await d.cardMenu(ids.t3)
    t.eq(await B(p, 'row', 'made-open'), 'Made…', 'a row that leads on ends in "…"')
    await d.T('made-open').click()
    await until(p, () => window.__b.made())
    t.eq([await B(p, 'made'), await B(p, 'pop'), await B(p, 'hangs', 'made-pop', tileSel), await B(p, 'focus')], [true, null, [4, 0], ['made-pop-row', null]], 'the menu is closed and the popover of the part is open in its place, hanging on the tile of the card (menu.anchor), with the keyboard inside; a second menu.close() closed nothing')
    await inPage(p, (sel) => void (document.querySelector(sel + ' [data-test="card-menu"]').__old = true), tileSel)
    await outside(p, (tx, card) => tx.update(card, { title: 'Drawn again' }), ids.t3)
    await see(p, 'card', [ids.t3], { title: 'Drawn again', num: '#3', done: 'false', checks: null }, 'the card changes outside and its tile is drawn again')
    t.eq([await inPage(p, (sel) => document.querySelector(sel + ' [data-test="card-menu"]').__old === true, tileSel), await B(p, 'made'), await B(p, 'hangs', 'made-pop', tileSel)], [false, true, [4, 0]], 'the quick-edit button the menu hung on is another element now; the popover is still there, on the tile, which outlives a redraw')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'made'), await B(p, 'focus')], [false, ['card-tile', ids.t3]], 'Escape closes it and gives the focus back to the card')
    // by keyboard alone, from the list menu
    const moreSel = q('list-column') + '[data-id="' + ids.doing + '"] ' + q('list-menu')
    await d.list(ids.doing).locator(q('list-menu')).focus()
    await d.press('Enter')
    await see(p, 'focus', [], ['list-menu-add', null], 'keyboard: Enter on "⋯" opens the list menu')
    await d.press('ArrowDown', 'ArrowDown', 'ArrowDown')
    t.eq(await B(p, 'focus'), ['made-open', null], 'three times down: the row of the part, after "Copy list"')
    await d.press('Enter')
    await until(p, () => window.__b.made())
    t.eq([await B(p, 'pop'), await B(p, 'hangs', 'made-pop', moreSel), await B(p, 'focus')], [null, [4, 0], ['made-pop-row', null]], 'Enter: the popover of the part in place of the menu, hanging on the "⋯" of the list, the keyboard inside')
    await d.press('Escape')
    t.eq([await B(p, 'made'), await B(p, 'focus')], [false, ['list-menu', ids.doing]], 'Escape closes it and gives the focus back to the list button')
    await B(p, 'unpart', 'cardMenu')
    await B(p, 'unpart', 'listMenu')

    // ---- hostile text in the row of a part ----
    await part('listMenu', { key: 'evil', order: 15, rows: [['made-evil', EVIL], ['made-long', LONG]] })
    await d.listMenu(ids.doing)
    await see(p, 'row', ['made-evil'], EVIL, 'markup in the label of a part\'s row is shown as the text it is')
    const fit = await inPage(p, () => {
      const box = document.querySelector('[data-test="list-menu-pop"]')
      return [box.offsetWidth, box.scrollWidth <= box.clientWidth, document.querySelectorAll('.pf-layers img').length, window.__pwned]
    })
    t.eq(fit, [320, true, 0, undefined], 'a 180-letter word is cut short inside the row: the menu keeps its width and does not scroll sideways; nothing ran')
    await p.keyboard.press('Escape')
    t.eq(await B(p, 'kinds'), [], 'none of this left a toast behind')
  })

  // =================================================================================================================
  // A read-only workspace: the menus offer only what does not write.
  // =================================================================================================================
  await scenario('read-only', async () => {
    b.server.put('/m8m-newer.html', newerText)
    const p = await open(await wide(), '/m8m-newer.html')
    const d = drive(p)
    await drawn(p, 'read-only: the workspace is shown')
    t.eq([await inPage(p, () => window.planfile.store.readonly), await B(p, 'count', 'card-menu')], [true, 8], 'the workspace is read-only, and the cards keep their quick-edit button, because a card can still be opened')
    const NOTE = [['note', 'This workspace is read-only here, so there is nothing to change']]
    await d.listMenu(ids.todo)
    await see(p, 'kinds', [], NOTE, 'every row of the list menu writes: a note says why there is no menu')
    t.eq([await B(p, 'pop'), await B(p, 'focus')], [null, ['list-menu', ids.todo]], 'it did not open, and the keyboard is still on "⋯"')
    for (const [name, what] of [['cardMenu', 'the card menu (with no module to open a card)'], ['movePicker', 'the move picker']]) {
      await B(p, 'quiet')
      await see(p, 'kinds', [], [], 'the note is dismissed')
      await B(p, 'via', name, ids.t1)
      await see(p, 'kinds', [], NOTE, 'called through its hook, ' + what + ' says the same')
      t.eq(await B(p, 'pop'), null, 'and does not open')
    }
    await B(p, 'hook', 'openCard', true)
    for (const name of ['labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, true)
    await B(p, 'via', 'cardMenu', ids.t1)
    await see(p, 'rows', [], ['card-menu-open'], 'with a module that opens cards, the card menu offers "Open card" and nothing else')
    await d.T('card-menu-open').click()
    t.eq(await B(p, 'calls'), [['openCard', ids.t1, '<card-tile ' + ids.t1 + '>']], 'and it opens the card')
    t.eq([await d.list(ids.folded).evaluate((el) => el.hasAttribute('data-collapsed')), await d.card(ids.f1).isVisible()], [false, true], 'a collapsed list is shown open here: unfolding it would be a change, and its cards must not stay out of sight')
    // parts in a read-only workspace: asked only when they say `readOnly: true`
    await B(p, 'quiet')
    for (const name of ['openCard', 'labelPicker', 'duePicker', 'archiveCards']) await B(p, 'hook', name, false)
    await B(p, 'part', 'listMenu', { key: 'writes', order: 15, rows: [['made-writes', 'Writes']] })
    await B(p, 'part', 'cardMenu', { key: 'writes', order: 15, rows: [['made-writes', 'Writes']] })
    await d.listMenu(ids.todo)
    await see(p, 'kinds', [], [['note', 'This workspace is read-only here, so there is nothing to change']], 'a part that does not say readOnly is not shown in a read-only workspace: the list menu still has nothing to offer, and says so')
    await B(p, 'quiet')
    await see(p, 'kinds', [], [], 'the note is dismissed')
    await B(p, 'via', 'cardMenu', ids.t1)
    await see(p, 'kinds', [], [['note', 'This workspace is read-only here, so there is nothing to change']], 'the card menu, with no module to open a card, has nothing to offer either and says the same')
    t.eq([await B(p, 'pop'), await B(p, 'asked', 'writes')], [null, 0], 'neither menu opened; the part was not even asked for its rows')
    await B(p, 'quiet')
    await B(p, 'part', 'listMenu', { key: 'reads', order: 15, readOnly: true, rows: [['made-reads', 'Reads']] })
    await B(p, 'part', 'cardMenu', { key: 'reads', order: 15, readOnly: true, rows: [['made-reads', 'Reads']] })
    await d.listMenu(ids.todo)
    await see(p, 'shape', [], ['made-reads'], 'a part that says `readOnly: true` is shown: the list menu opens with its row and nothing else')
    t.eq(await B(p, 'focus'), ['made-reads', null], 'with the keyboard on it')
    await d.T('made-reads').click()
    t.eq([await B(p, 'picked'), await B(p, 'pop'), await B(p, 'focus')], [[['made-reads', ids.todo, '<list-menu ' + ids.todo + '>']], null, ['list-menu', ids.todo]], 'its row runs, and the menu closes back to "⋯"')
    await B(p, 'via', 'cardMenu', ids.t1)
    await see(p, 'shape', [], ['made-reads'], 'the card menu, with no module to open a card, opens with the row of that part')
    await p.keyboard.press('Escape')
    await B(p, 'hook', 'openCard', true)
    await B(p, 'via', 'cardMenu', ids.t1)
    await see(p, 'shape', [], ['card-menu-open', 'made-reads'], 'and with one: "Open card", then the row of the part')
    await p.keyboard.press('Escape')
    t.eq([await B(p, 'asked', 'writes'), await B(p, 'kinds')], [0, []], 'the part that writes was never asked, and no toast is left')
    t.eq(await inPage(p, () => window.__log.slice()), [], 'nothing was changed by any of this')
  })
})

finish()
