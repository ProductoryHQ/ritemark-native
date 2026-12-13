import assert from 'node:assert/strict'

const React = await import('react')
Object.assign(globalThis, { React })
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { DialogButton, DialogFooter } = await import('./dialog')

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
assert.ok(cancel.parentNode.classList.contains('max-[320px]:ml-0'), 'In a narrow sheet the footer and button padding already add up to the body edge')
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

const danger = parse(renderToStaticMarkup(createElement(DialogButton, { variant: 'danger' }, 'Delete'))).querySelector('button')!
assert.ok(danger.classList.contains('bg-destructive'))
assert.ok(danger.classList.contains('hover:bg-destructive-hover'))

console.log('dialogButtons: one row, left-aligned text Cancel, shrinking secondary, and shared buttons; tooltips only when they add something or the label is cut')
