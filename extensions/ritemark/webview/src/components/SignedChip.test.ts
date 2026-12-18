import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SignedChip, signedChipWords } from './SignedChip'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const properties = { signed: '2026-12-18 08:16', signedBy: 'you' }
assert.equal(signedChipWords(properties, 'verified'), 'Signed by you · 18 Dec 08:16')
assert.equal(signedChipWords(properties, 'verified', 'phone'), 'Signed from your phone · 18 Dec 08:16')
assert.equal(signedChipWords(properties, 'changed'), 'Signed 18 Dec 08:16 · changed since')
assert.equal(signedChipWords({ signed: properties.signed }, 'verified'), undefined)
// Review of #1380 (security): front matter alone, with no signature Ritemark recorded, never shows a chip,
// and "from your phone" comes from Ritemark's record, not from the file's own signedFrom.
assert.equal(signedChipWords({ ...properties, signedFrom: 'phone' }, undefined), undefined)
assert.equal(signedChipWords({ ...properties, signedFrom: 'phone' }, 'verified', 'computer'), 'Signed by you · 18 Dec 08:16')
for (const state of ['verified', 'changed'] as const) {
  const changed = state === 'changed'
  const html = renderToStaticMarkup(React.createElement(SignedChip, { text: signedChipWords(properties, state)!, changed }))
  assert.match(html, /var\(--r-done-chip\)/)
  assert.match(html, /\bborder border-hairline-strong\b/)
  assert.ok(html.includes(changed ? 'var(--r-ink-muted)' : 'var(--r-ink-body)'))
  assert.equal(/<svg\b/.test(html), !changed, 'only a verified signature has the check icon')
}

// The editor's widget belongs between blocks, outside the title's text.
const editor = readFileSync(new URL('./Editor.tsx', import.meta.url), 'utf8')
assert.match(editor, /const mount = document\.createElement\('div'\)\s+mount\.className = 'signed-document-chip not-draggable'/)
assert.match(editor, /first\?\.type\.name === 'heading' \? first\.nodeSize : 0/)
assert.match(editor, /> \.signed-document-chip \{\s*display: flex;\s*margin-bottom: 1rem;/)
assert.match(editor, /:has\(\+ \.signed-document-chip\) \{\s*margin-bottom: 8px !important;/)
console.log('SignedChip: all assertions passed')
