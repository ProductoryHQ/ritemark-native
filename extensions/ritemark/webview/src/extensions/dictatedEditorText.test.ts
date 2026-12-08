/**
 * #1237 — dictating after a sentence joined the words to it ("rows.Please").
 *
 * Runs on a real ProseMirror document built from the editor's schema (no DOM).
 * Run with `npx tsx webview/src/extensions/dictatedEditorText.test.ts`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { dictatedEditorText } from './dictatedEditorText'

const schema = getSchema([StarterKit])
const paragraph = (content: ProseMirrorNode[]) => schema.node('paragraph', null, content)
const docOf = (text: string) => schema.node('doc', null, [paragraph(text ? [schema.text(text)] : [])])
/** The insert point at the end of the only paragraph's text. */
const endOf = (text: string) => 1 + text.length

assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), 'Please add a third.'), ' Please add a third. ', 'after a sentence: one space in front (the bug)')
assert.equal(dictatedEditorText(docOf('Two rows. '), endOf('Two rows. '), 'Please'), 'Please ', 'after a space: none in front')
assert.equal(dictatedEditorText(docOf(''), 1, 'Hello.'), 'Hello. ', 'start of an empty block: none in front')
assert.equal(dictatedEditorText(docOf('Two rows.'), 1, 'Hello.'), 'Hello. ', 'start of a block with text: none in front')
assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), '  Please  '), ' Please ', 'the engine\'s own spaces are trimmed')
assert.equal(dictatedEditorText(docOf('Two rows'), endOf('Two rows'), ', please.'), ', please. ', 'closing punctuation: none in front')
assert.equal(dictatedEditorText(docOf('Note ('), endOf('Note ('), 'see below'), 'see below ', 'after an opening bracket: none in front')
assert.equal(dictatedEditorText(docOf('He said “'), endOf('He said “'), 'yes'), 'yes ', 'after an opening quote: none in front')
assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), '   '), '', 'nothing said: nothing inserted')

// A second chunk after the first: the first ends in a space, so one space between them.
const first = 'Two rows.' + dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), 'Please')
assert.equal(first, 'Two rows. Please ')
assert.equal(first + dictatedEditorText(docOf(first), endOf(first), 'add one.'), 'Two rows. Please add one. ', 'a single space between chunks')

// After a line break (a non-text node) the words start the new line.
const withBreak = schema.node('doc', null, [paragraph([schema.text('Line'), schema.node('hardBreak')])])
assert.equal(dictatedEditorText(withBreak, 1 + 'Line'.length + 1, 'Next'), 'Next ', 'after a line break: none in front')

// The editor inserts through this helper, not `text + ' '`.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
const handler = source.slice(source.indexOf("case 'dictation:transcription'"), source.indexOf("case 'agentFlowsUpdated'"))
assert.match(handler, /dictatedEditorText\(/)
assert.doesNotMatch(handler, /transcribedText \+ ' '/)

console.log('dictatedEditorText.test.ts: all tests passed')
