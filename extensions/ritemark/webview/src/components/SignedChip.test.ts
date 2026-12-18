import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SignedChip, signedChipWords } from './SignedChip'

const properties = { signed: '2026-12-18 08:16', signedBy: 'you' }
assert.equal(signedChipWords(properties, false), 'Signed by you · 18 Dec 08:16')
assert.equal(signedChipWords({ ...properties, signedFrom: 'phone' }, false), 'Signed by you from your phone · 18 Dec 08:16')
assert.equal(signedChipWords(properties, true), 'Signed 18 Dec 08:16 · changed since')
assert.equal(signedChipWords({ signed: properties.signed }, false), undefined)
for (const changed of [false, true]) {
  const html = renderToStaticMarkup(React.createElement(SignedChip, { text: signedChipWords(properties, changed)!, changed }))
  assert.match(html, /var\(--r-done-chip\)/)
  assert.ok(html.includes(changed ? 'var(--r-ink-muted)' : 'var(--r-ink-body)'))
}
console.log('SignedChip: all assertions passed')
