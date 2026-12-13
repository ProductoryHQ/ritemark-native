import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWindow } from '@mixmark-io/domino'
import * as React from 'react'
import type { DocumentParagraphAction } from '../../../../src/editorSync/protocol'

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
const { DocumentConflictDialog } = await import('./DocumentConflictDialog')
const root = createRoot(document.getElementById('root')!)

function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent === label)
  assert.ok(button, label)
  const event = document.createEvent('MouseEvent')
  event.initEvent('click', true, true)
  flushSync(() => button.dispatchEvent(event))
}

const quotes = () => Array.from(document.querySelectorAll('figure p'), node => node.textContent)

test('Compare shows both versions, discards choices on Back or Escape, and applies a complete review once', () => {
  let requested = 0
  let open = true
  const applied: DocumentParagraphAction[][] = []
  const items = [{ id: 1, mine: 'My first paragraph', theirs: 'Their first paragraph' }, { id: 2, mine: 'My second paragraph', theirs: '' }]
  let comparison: typeof items | undefined
  function draw() {
    flushSync(() => root.render(React.createElement(DocumentConflictDialog, {
      isOpen: open, filename: 'Notes.md', comparison,
      onClose: () => { open = false },
      onCompare: () => { requested += 1 },
      onApplyComparison: choices => applied.push(choices),
      onKeepLocal: () => assert.fail('whole document action'),
      onUseDisk: () => assert.fail('whole document action'),
    })))
  }

  draw()
  click('Compare changes')
  assert.equal(requested, 1)
  comparison = items
  draw()
  assert.deepEqual(quotes(), ['My first paragraph', 'Their first paragraph'])
  assert.match(document.body.textContent ?? '', /1 of 2/)
  click('Use theirs')
  assert.deepEqual(quotes(), ['My second paragraph', 'No text'])
  assert.match(document.body.textContent ?? '', /2 of 2/)
  click('Back')
  assert.match(document.body.textContent ?? '', /Document changed in two places/)
  assert.deepEqual(applied, [])

  click('Compare changes')
  assert.equal(requested, 2)
  comparison = [...items]
  draw()
  assert.deepEqual(quotes(), ['My first paragraph', 'Their first paragraph'])
  click('Keep mine')
  click('Use theirs')
  assert.deepEqual(applied, [])
  click('Apply choices')
  assert.deepEqual(applied, [['keep-mine', 'use-theirs']])
  click('Compare changes')
  comparison = [...items]
  draw()
  click('Keep mine')
  const escape = document.createEvent('Event')
  escape.initEvent('keydown', true, true)
  Object.assign(escape, { key: 'Escape' })
  flushSync(() => document.dispatchEvent(escape))
  assert.equal(open, false)
  draw()
  open = true
  draw()
  assert.match(document.body.textContent ?? '', /Document changed in two places/)
  assert.deepEqual(quotes(), [])
})
test.after(() => root.unmount())
