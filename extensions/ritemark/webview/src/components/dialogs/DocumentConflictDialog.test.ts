import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWindow } from '@mixmark-io/domino'
import * as React from 'react'
import { MAX_COMPARISON_ITEMS, type DocumentParagraphAction, type DocumentParagraphConflict } from '../../../../src/editorSync/protocol'

const window = createWindow('<div id="root"></div>')
const { document } = window
Object.assign(globalThis, {
  window, document, React,
  Node: window.Node, HTMLElement: window.HTMLElement, NodeFilter: window.NodeFilter,
  CustomEvent: window.CustomEvent, MutationObserver: class { observe() {} disconnect() {} },
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
})
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { DocumentConflictDialog, placeAfter, applyChoicesLine } = await import('./DocumentConflictDialog')
const root = createRoot(document.getElementById('root')!)

function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent === label)
  assert.ok(button, label)
  const event = document.createEvent('MouseEvent')
  event.initEvent('click', true, true)
  flushSync(() => button.dispatchEvent(event))
}

const quotes = () => Array.from(document.querySelectorAll('figure p'), node => node.textContent)

const text = () => document.body.textContent ?? ''

function harness() {
  const state = {
    requested: 0, sideBySide: 0, open: true, revision: 1,
    applied: [] as DocumentParagraphAction[][],
    comparison: undefined as DocumentParagraphConflict[] | undefined,
  }
  const draw = () => flushSync(() => root.render(React.createElement(DocumentConflictDialog, {
    isOpen: state.open, filename: 'Notes.md', comparison: state.comparison, conflictRevision: state.revision,
    onClose: () => { state.open = false },
    onCompare: () => { state.requested += 1 },
    onApplyComparison: choices => { state.applied.push(choices) },
    onSideBySide: () => { state.sideBySide += 1 },
    onKeepLocal: () => assert.fail('whole document action'),
    onUseDisk: () => assert.fail('whole document action'),
  })))
  return { state, draw }
}

const items: DocumentParagraphConflict[] = [{ id: 1, mine: 'My first paragraph', theirs: 'Their first paragraph' }, { id: 2, mine: 'My second paragraph', theirs: '' }]

test('Compare shows both versions, discards choices on Back or Escape, and applies a complete review once', () => {
  const { state, draw } = harness()
  draw()
  click('Compare changes')
  assert.equal(state.requested, 1)
  state.comparison = items
  draw()
  assert.deepEqual(quotes(), ['My first paragraph', 'Their first paragraph'])
  assert.match(text(), /1 of 2/)
  click('Use theirs')
  assert.deepEqual(quotes(), ['My second paragraph', 'No text'])
  assert.match(text(), /2 of 2/)
  click('Back')
  assert.match(text(), /Document changed in two places/)
  assert.deepEqual(state.applied, [])

  click('Compare changes')
  assert.equal(state.requested, 2)
  state.comparison = [...items]
  draw()
  assert.deepEqual(quotes(), ['My first paragraph', 'Their first paragraph'])
  click('Keep mine')
  click('Use theirs')
  assert.deepEqual(state.applied, [])
  click('Apply choices')
  assert.deepEqual(state.applied, [['keep-mine', 'use-theirs']])
  // The review waits for the host's answer: no second apply.
  assert.match(text(), /Applying your choices/)
  click('Apply choices')
  assert.equal(state.applied.length, 1)
  // Applied: the host clears the conflict and the dialog closes.
  state.open = false
  state.comparison = undefined
  draw()
  assert.doesNotMatch(text(), /Compare changes|Document changed/)

  state.open = true
  state.revision = 2
  draw()
  click('Compare changes')
  state.comparison = [...items]
  draw()
  click('Keep mine')
  const escape = document.createEvent('Event')
  escape.initEvent('keydown', true, true)
  Object.assign(escape, { key: 'Escape' })
  flushSync(() => document.dispatchEvent(escape))
  assert.equal(state.open, false)
  draw()
  state.open = true
  draw()
  assert.match(text(), /Document changed in two places/)
  assert.deepEqual(quotes(), [])
})

test('#768: choices the host could not apply bring the question back, saying so', () => {
  const { state, draw } = harness()
  draw()
  click('Compare changes')
  state.comparison = items
  draw()
  click('Keep mine')
  click('Keep mine')
  click('Apply choices')
  assert.equal(state.applied.length, 1)
  // The host dropped them (the file changed meanwhile) and sent the question again, without a comparison.
  state.comparison = undefined
  draw()
  assert.match(text(), /Document changed in two places/)
  assert.match(text(), /your choices were not applied/)
  // A new question (another revision) after a refusal says the same.
  state.revision = 3
  draw()
  assert.match(text(), /your choices were not applied/)
  click('Compare changes')
  assert.doesNotMatch(text(), /not applied/)
})

test('#768: a moved paragraph is one choice of where it goes; both versions side by side stay one click away', () => {
  const { state, draw } = harness()
  draw()
  click('Compare changes')
  state.comparison = [{ id: 1, mine: 'Goals first.', theirs: 'Goals first.', moved: { mineAfter: '# Plan', theirsAfter: '' } }]
  draw()
  assert.match(text(), /This paragraph moved\. Choose where it goes\./)
  assert.deepEqual(quotes(), ['Goals first.', 'After the heading “Plan”', 'At the start'])
  click('Show both versions side by side')
  assert.equal(state.sideBySide, 1)
  click('Use theirs')
  assert.match(text(), /Apply your choices: theirs in 1 place\./)
  click('Apply choices')
  assert.deepEqual(state.applied, [['use-theirs']])
})

test('#768: past MAX_COMPARISON_ITEMS differences there is no walk-through, only the whole-document choices', () => {
  const { state, draw } = harness()
  draw()
  click('Compare changes')
  state.comparison = Array.from({ length: MAX_COMPARISON_ITEMS + 1 }, (_, index) => ({ id: index + 1, mine: `Mine ${index}`, theirs: `Theirs ${index}` }))
  draw()
  assert.equal(MAX_COMPARISON_ITEMS, 200)
  assert.match(text(), /Document changed in two places/)
  assert.match(text(), /too many differences to go through one by one/)
  assert.deepEqual(quotes(), [])
  click('Show both versions side by side')
  assert.equal(state.sideBySide, 1)
  // Exactly at the cap, the walk-through is offered.
  click('Compare changes')
  state.comparison = state.comparison.slice(0, MAX_COMPARISON_ITEMS)
  draw()
  assert.match(text(), /1 of 200/)
  click('Back')
})

test('#768: a moved paragraph\'s place reads as the editor shows it, never as Markdown', () => {
  assert.equal(placeAfter(''), 'At the start')
  assert.equal(placeAfter('Risk six.'), 'After “Risk six.”')
  assert.equal(placeAfter('A paragraph\nwrapped.'), 'After “A paragraph wrapped.”')
  assert.equal(placeAfter('# Plan'), 'After the heading “Plan”')
  assert.equal(placeAfter('### Next **steps** ###'), 'After the heading “Next steps”')
  assert.equal(placeAfter('Plan\n===='), 'After the heading “Plan”')
  assert.equal(placeAfter('- Buy *milk*\n- Bread'), 'After the list item “Buy milk”')
  assert.equal(placeAfter('2. Second step'), 'After the list item “Second step”')
  assert.equal(placeAfter('- [x] Done task'), 'After the list item “Done task”')
  assert.equal(placeAfter('> A wise `word`\n> more'), 'After the quote “A wise word”')
  assert.equal(placeAfter('| Name | Role |\n|---|---|\n| Ann | Lead |'), 'After the table “Name, Role”')
  assert.equal(placeAfter('```js\nconst a = 1\n```'), 'After the code block')
  assert.equal(placeAfter('See [the site](https://example.com) and ![logo](a.png)'), 'After “See the site and logo”')
  for (const block of ['# Plan', '- item', '> quote', '| a | b |\n|---|---|', '**bold** text']) {
    assert.doesNotMatch(placeAfter(block), /[#>|*]|^After “-/, block)
  }
  assert.ok(placeAfter('x'.repeat(200)).endsWith('…”'))
})

test('#768: the Apply step says what was chosen, singular and plural right', () => {
  assert.equal(applyChoicesLine(['keep-mine', 'use-theirs']), 'Apply your choices: yours in 1 place, theirs in 1.')
  assert.equal(applyChoicesLine(['keep-mine', 'keep-mine']), 'Apply your choices: yours in 2 places.')
  assert.equal(applyChoicesLine(['use-theirs']), 'Apply your choices: theirs in 1 place.')
  assert.equal(applyChoicesLine(['keep-mine', 'use-theirs', 'use-theirs', 'keep-mine', 'keep-mine']), 'Apply your choices: yours in 3 places, theirs in 2.')
  const { state, draw } = harness()
  draw()
  click('Compare changes')
  state.comparison = items
  draw()
  click('Keep mine')
  click('Use theirs')
  assert.match(text(), /Apply your choices: yours in 1 place, theirs in 1\./)
  click('Back')
})

test.after(() => root.unmount())
