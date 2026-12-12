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
import { mathSchemaExtensions } from './math/mathNodes'

const starterKit = StarterKit.configure({ trailingNode: false, underline: false, listKeymap: false, link: false })
const schema = getSchema([starterKit])
const paragraph = (content: ProseMirrorNode[]) => schema.node('paragraph', null, content)
const docOf = (text: string) => schema.node('doc', null, [paragraph(text ? [schema.text(text)] : [])])
/** The insert point at the end of the only paragraph's text. */
const endOf = (text: string) => 1 + text.length

assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), 'Please add a third.'), ' Please add a third.', 'after a sentence: one space in front (the bug)')
assert.equal(dictatedEditorText(docOf('Two rows. '), endOf('Two rows. '), 'Please'), 'Please', 'after a space: none in front')
assert.equal(dictatedEditorText(docOf(''), 1, 'Hello.'), 'Hello.', 'empty block: none in front or after')
assert.equal(dictatedEditorText(docOf('Two rows.'), 1, 'Hello.'), 'Hello. ', 'start of a block with text: none in front, one after')
assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), '  Please  '), ' Please', 'the engine\'s own spaces are trimmed')
assert.equal(dictatedEditorText(docOf('Two rows'), endOf('Two rows'), ', please.'), ', please.', 'closing punctuation: none in front')
assert.equal(dictatedEditorText(docOf('Note ('), endOf('Note ('), 'see below'), 'see below', 'after an opening bracket: none in front')
assert.equal(dictatedEditorText(docOf('He said “'), endOf('He said “'), 'yes'), 'yes', 'after an opening quote: none in front')
assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), '   '), '', 'nothing said: nothing inserted')

// Review of #1239: a quote opens only after the start of the block, whitespace or an opening bracket.
assert.equal(dictatedEditorText(docOf('Ta ütles „jah“'), endOf('Ta ütles „jah“'), 'Järgmine'), ' Järgmine', 'after a closing Estonian “: one space in front')
assert.equal(dictatedEditorText(docOf('He said "yes"'), endOf('He said "yes"'), 'Next'), ' Next', 'after a closing ": one space in front')
assert.equal(dictatedEditorText(docOf("It's 'fine'"), endOf("It's 'fine'"), 'Next'), ' Next', "after a closing ': one space in front")
assert.equal(dictatedEditorText(docOf('Ta ütles „'), endOf('Ta ütles „'), 'jah'), 'jah', 'after an opening „: none in front')
assert.equal(dictatedEditorText(docOf('He said "'), endOf('He said "'), 'yes'), 'yes', 'after an opening ": none in front')
assert.equal(dictatedEditorText(docOf('„'), endOf('„'), 'jah'), 'jah', 'after an opening „ at the start of the block: none in front')
assert.equal(dictatedEditorText(docOf('Note ("'), endOf('Note ("'), 'yes'), 'yes', 'after an opening " inside a bracket: none in front')

// A second chunk after the first: one space between them, none trailing.
const first = 'Two rows.' + dictatedEditorText(docOf('Two rows.'), endOf('Two rows.'), 'Please')
assert.equal(first, 'Two rows. Please')
assert.equal(first + dictatedEditorText(docOf(first), endOf(first), 'add one.'), 'Two rows. Please add one.', 'a single space between chunks')

// Review of #1239 (pre-existing): a space after the words only when text follows that they would touch.
assert.equal(dictatedEditorText(docOf('Two rows.'), endOf('Two rows'), 'Please'), ' Please', 'before closing punctuation (rows|.): none after')
assert.equal(dictatedEditorText(docOf('Two rows'), endOf('Two'), 'more'), ' more', 'before a space: none after')
assert.equal(dictatedEditorText(docOf('Tworows'), endOf('Two'), 'more'), ' more ', 'before a word: one after')

// After a line break the words start the new line; before one they get no space.
const withBreak = schema.node('doc', null, [paragraph([schema.text('Line'), schema.node('hardBreak'), schema.text('Next')])])
assert.equal(dictatedEditorText(withBreak, 1 + 'Line'.length + 1, 'Start'), 'Start ', 'after a line break: none in front')
assert.equal(dictatedEditorText(withBreak, 1 + 'Line'.length, 'end'), ' end', 'before a line break: none after')

// Review of #1239: an inline node that is not a line break (here an equation) is a word: a space in front.
const mathSchema = getSchema([starterKit, ...mathSchemaExtensions])
const withMath = mathSchema.node('doc', null, [mathSchema.node('paragraph', null, [
  mathSchema.text('Area '),
  mathSchema.node('mathInline', { latex: 'x^2' }),
])])
assert.equal(dictatedEditorText(withMath, withMath.content.size - 1, 'square metres'), ' square metres', 'after inline math: one space in front')

// The editor inserts through this helper, not `text + ' '`.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
const handler = source.slice(source.indexOf("case 'dictation:transcription'"), source.indexOf("case 'agentFlowsUpdated'"))
assert.match(handler, /dictatedEditorText\(/)
assert.doesNotMatch(handler, /transcribedText \+ ' '/)

console.log('dictatedEditorText.test.ts: all tests passed')
