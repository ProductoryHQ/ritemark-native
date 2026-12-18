import assert from 'node:assert/strict'

const React = await import('react')
Object.assign(globalThis, { React })
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { DialogBody, DialogButton, DialogFooter } = await import('./dialog')

const row = parse(renderToStaticMarkup(createElement(
  DialogFooter,
  null,
  createElement(DialogButton, { variant: 'cancel', type: 'button' }, 'Cancel'),
  createElement(DialogButton, { variant: 'secondary' }, 'Open the other copy'),
  createElement(DialogButton, { type: 'submit', disabled: true }, 'Save'),
))).firstElementChild!
for (const name of ['flex-row', 'flex-nowrap', 'justify-end', 'max-[320px]:gap-1']) {
  assert.ok(row.classList.contains(name), `Footer uses ${name}`)
}
assert.deepEqual(row.querySelectorAll('button').map((button) => button.text), ['Cancel', 'Open the other copy', 'Save'])

// #1325: the footer and body have the same horizontal inset, including at 320 px and below.
const body = parse(renderToStaticMarkup(createElement(DialogBody))).firstElementChild!
assert.ok(body.classList.contains('p-5'))
assert.ok(row.classList.contains('px-5'))
for (const part of [body, row]) {
  assert.ok(![...part.classList.values()].some((name) => /:p[xlrse]?-/.test(name)), 'no breakpoint changes the horizontal inset')
}

const [cancel, secondary, save] = row.querySelectorAll('button')
for (const button of [cancel, secondary, save]) {
  assert.equal(button.getAttribute('data-slot'), 'button')
  assert.equal(button.parentNode.getAttribute('data-state'), 'closed', 'The button has a tooltip trigger')
  assert.ok(button.classList.contains('whitespace-nowrap'))
  assert.ok(button.querySelector('span')?.classList.contains('truncate'))
  assert.ok(!button.hasAttribute('title'))
}
assert.ok(cancel.parentNode.classList.contains('mr-auto'), 'Cancel sits at the left edge')
assert.ok(cancel.parentNode.classList.contains('-ml-4'), "Cancel's label sits on the content edge: the margin takes back the button's 16 px")
assert.ok(cancel.parentNode.classList.contains('max-[320px]:-ml-2'), 'In a narrow sheet the margin takes back the button’s 8 px')
assert.ok(cancel.classList.contains('max-[320px]:px-2'))
assert.ok(!secondary.parentNode.classList.contains('-ml-4') && !save.parentNode.classList.contains('-ml-4'), 'Only the text button moves')
assert.ok(cancel.classList.contains('hover:bg-surface-soft'), 'Cancel uses the ghost style')
assert.ok(![...cancel.classList.values()].some((name) => /^(bg-|border)/.test(name)))
assert.ok(secondary.parentNode.classList.contains('shrink'), 'The secondary action gives up space first')
assert.ok(save.parentNode.classList.contains('shrink-0'))
assert.ok(save.classList.contains('bg-primary'))
assert.equal(cancel.getAttribute('type'), 'button')
assert.equal(save.getAttribute('type'), 'submit')
assert.ok(save.hasAttribute('disabled'))

const start = parse(renderToStaticMarkup(createElement(DialogButton, { variant: 'secondary', start: true }, 'Use disk version'))).firstElementChild!
assert.ok(start.classList.contains('mr-auto'), 'start puts a button on the left edge, on its own wrapper')
assert.ok(!start.classList.contains('-ml-4'), 'a filled button keeps its place')

// The tooltip is opt-in: the source never defaults it to the label, so Cancel and Save repeat nothing
const source = (await import('node:fs')).readFileSync(new URL('./dialog.tsx', import.meta.url), 'utf8')
assert.doesNotMatch(source, /tip = children/)
assert.match(source, /open=\{tip \? undefined : cutOpen\}/, 'without a tip, the tooltip opens only while the label is cut')
assert.match(source, /scrollWidth > span\.clientWidth/)

// The footers' own text Cancel buttons (ghost, size sm) take the shared margin, so their labels line up too
const { DIALOG_TEXT_CANCEL } = await import('./dialog')
assert.equal(DIALOG_TEXT_CANCEL, '-ml-3')
const fsMod = await import('node:fs')
for (const file of ['../ai-sidebar/team/RoleSheet.tsx', '../ai-sidebar/team/RemoveRoleDialog.tsx', '../decks/theme/NewThemeSheet.tsx', '../decks/theme/ThemeTab.tsx', '../settings/WebPagesSettingsCard.tsx', '../publish/PublishSheet.tsx']) {
  const text = fsMod.readFileSync(new URL(file, import.meta.url), 'utf8')
  const cancels = text.split(/>\s*Cancel\s*<\/(?:Button|TipButton)>/).slice(0, -1).map((before) => before.slice(Math.max(before.lastIndexOf('<Button'), before.lastIndexOf('<TipButton'))))
  for (const tag of cancels) assert.match(tag, /DIALOG_TEXT_CANCEL/, `${file}: its Cancel lines up with the text`)
  if (!file.endsWith('PublishSheet.tsx')) assert.ok(cancels.length > 0, `${file} has a text Cancel`)
}
// The conflict dialogs' buttons say what they do beyond their labels
const conflict = fsMod.readFileSync(new URL('../dialogs/DocumentConflictDialog.tsx', import.meta.url), 'utf8')
for (const tip of ['Drops your edits and loads the file as it is now', 'Saves your version over the file as it is now', 'Goes through each change so you pick yours or theirs']) {
  assert.ok(conflict.includes(`tip="${tip}"`), `the lead's words: ${tip}`)
}
// #1298: the paragraph buttons' tips depend on the step; outside Compare, Use theirs keeps the lead's words
assert.ok(conflict.includes(`: 'Puts the other version of this paragraph in place of yours'`), "the lead's words: Use theirs")
assert.ok(conflict.includes(`comparison ? 'Keep your version here' : undefined`), 'Outside Compare, Keep mine has none: its label says it')

const danger = parse(renderToStaticMarkup(createElement(DialogButton, { variant: 'danger' }, 'Delete'))).querySelector('button')!
assert.ok(danger.classList.contains('bg-destructive'))
assert.ok(danger.classList.contains('hover:bg-destructive-hover'))

console.log('dialogButtons: one row, left-aligned text Cancel, shrinking secondary, and shared buttons; tooltips only when they add something or the label is cut')
