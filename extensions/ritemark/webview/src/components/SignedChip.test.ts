import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SignedChip, signedChipWords } from './SignedChip'

const properties = { signed: '2026-12-18 08:16', signedBy: 'you' }
assert.equal(signedChipWords(properties, 'verified'), 'Signed by you · 18 Dec 08:16')
assert.equal(signedChipWords(properties, 'verified', 'phone'), 'Signed by you from your phone · 18 Dec 08:16')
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
  assert.ok(html.includes(changed ? 'var(--r-ink-muted)' : 'var(--r-ink-body)'))
}
console.log('SignedChip: all assertions passed')
