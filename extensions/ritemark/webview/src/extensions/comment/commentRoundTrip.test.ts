/**
 * Comment round-trip tests (Sprint 94 #81). Run with `npx tsx <this file>` — the
 * repo convention (node:assert at module top-level), same as the other webview
 * tests. Covers the `marked` (load) ↔ Turndown (save) string layer + the model
 * helpers. The TipTap `getHTML()` layer is exercised in dev-mode manual QA.
 */
import { strict as assert } from 'assert'
import {
  createEditorTurndownService,
  editorMarked,
  ensureCommentMarkedPipeline,
} from '../../utils/editorMarkdown'
import {
  parseCommentBody,
  hasCommentTerminator,
  detectAgentAlias,
  stripAgentMentions,
  stripAssignmentMention,
} from './commentModel'

// The editor's own pipeline with the flag on: the comment tokenizer on
// `editorMarked`, the editor's Turndown service with the comment rules.
ensureCommentMarkedPipeline()
const turndown = createEditorTurndownService()
function mdToHtml(md: string): string {
  return editorMarked.parse(md) as string
}
function roundTrip(md: string): string {
  return turndown.turndown(mdToHtml(md))
}
const norm = (s: string) => s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()

// ---- standalone notes ----
assert.equal(
  norm(roundTrip('Before.\n\n<!-- verify the launch date -->\n\nAfter.')),
  norm('Before.\n\n<!-- verify the launch date -->\n\nAfter.'),
  'single-line standalone round-trips',
)
assert.ok(mdToHtml('<!-- @claude: fix -->').includes('data-agent="claude"'), 'assigned derives data-agent')
assert.equal(
  norm(roundTrip('<!-- @claude: double-check these figures -->')),
  norm('<!-- @claude: double-check these figures -->'),
  'assigned standalone round-trips',
)
assert.match(roundTrip('<!--\nfirst line\nsecond line\n-->'), /first line\nsecond line/, 'multi-line keeps its line breaks')
// #685: `@chatgpt` derives the alias `codex` on disk (the host, the protocol and
// task records only know `codex`), and the body keeps the spelling as written.
assert.ok(mdToHtml('<!-- @chatgpt: fix -->').includes('data-agent="codex"'), '@chatgpt derives data-agent="codex"')
assert.ok(!mdToHtml('<!-- @chatgpt: fix -->').includes('data-agent="chatgpt"'), 'the written spelling never becomes the alias')
assert.equal(
  norm(roundTrip('<!-- @chatgpt: double-check these figures -->')),
  norm('<!-- @chatgpt: double-check these figures -->'),
  'a standalone @chatgpt note round-trips as written',
)

// ---- stable id carrier for standalone notes (Sprint 117 D3) ----
{
  const ID = '44444444-4444-4444-8444-444444444444'
  const md = `<!-- {id:${ID}} @claude Add a short summary at the top of this section -->`
  const html = mdToHtml(md)
  assert.ok(html.includes(`data-comment-id="${ID}"`), 'the {id:…} token becomes data-comment-id')
  assert.ok(
    html.includes('data-note="@claude Add a short summary at the top of this section"'),
    'the id token is metadata — it never becomes part of the note the user reads',
  )
  assert.ok(html.includes('data-agent="claude"'), 'assignment is still derived from the body, not the token')
  assert.equal(norm(roundTrip(md)), norm(md), 'an identified standalone note round-trips byte-for-byte')
}
{
  // Multi-line body behind an id token keeps its line breaks and its id.
  const ID = '55555555-5555-4555-8555-555555555555'
  const md = `<!-- {id:${ID}} A multi-line note\nthat keeps its line break\nand has no assignment -->`
  const out = roundTrip(md)
  assert.match(out, new RegExp(`\\{id:${ID}\\}`), 'the id survives a multi-line body')
  assert.match(out, /A multi-line note\nthat keeps its line break/, 'line breaks survive the id token')
  assert.ok(!/data-agent/.test(mdToHtml(md)), 'an unassigned note stays unassigned')
}

// ---- a legacy document without ids loads and saves unchanged ----
{
  const md = 'Intro paragraph.\n\n<!-- @claude Add a short summary at the top of this section -->\n\nBody paragraph that the note refers to loosely.\n\n<!-- Plain note without an assignment -->'
  assert.ok(!/data-comment-id/.test(mdToHtml(md)), 'opening a legacy document invents no ids')
  assert.equal(norm(roundTrip(md)), norm(md), 'a legacy document round-trips unchanged (no forced upgrade on open)')
}

// ---- a body that merely LOOKS like an id token is ordinary text ----
{
  const md = '<!-- {id:not-a-uuid} keep these braces -->'
  assert.ok(!/data-comment-id/.test(mdToHtml(md)), '{id:not-a-uuid} is not an id')
  assert.ok(
    mdToHtml(md).includes('data-note="{id:not-a-uuid} keep these braces"'),
    'the braces stay in the note body',
  )
  assert.equal(norm(roundTrip(md)), norm(md), 'and they round-trip untouched')
}

// ---- code fence must NOT be converted (the Sprint 72 blocker) ----
{
  const html = mdToHtml('```\n<!-- not a comment -->\n```')
  assert.ok(!html.includes('<ritemark-comment'), 'comment inside a fenced code block is not converted')
  assert.ok(html.includes('&lt;!-- not a comment --&gt;'), 'fenced comment stays escaped in the code block')
}

// ---- XSS / escaping ----
{
  const html = mdToHtml('<!-- <script>alert(1)</script> -->')
  assert.ok(!html.includes('<script>'), 'script payload is escaped on load')
  assert.ok(roundTrip('<!-- <script>alert(1)</script> -->').includes('<script>alert(1)</script>'), 'body restored on round-trip')
}

// ---- anchored comment marks ----
assert.equal(
  norm(roundTrip('The <mark data-comment="verify with finance">margins</mark> line.')),
  norm('The <mark data-comment="verify with finance">margins</mark> line.'),
  'anchored mark round-trips',
)
{
  // #685: an anchored @chatgpt comment keeps its body and the alias `codex`.
  const md = 'The <mark data-comment="@chatgpt check the figures" data-agent="codex">margins</mark> line.'
  assert.equal(norm(roundTrip(md)), norm(md), 'an anchored @chatgpt mark round-trips with data-agent="codex"')
}
assert.equal(
  norm(roundTrip('a <mark data-comment="">b</mark> c')),
  norm('a b c'),
  'empty-note mark is unwrapped, not persisted (audit M-A)',
)

// ---- shared comment id (#150): multi-block comment stays ONE comment ----
assert.match(
  roundTrip('The <mark data-comment="check" data-comment-id="c1">margins</mark> line.'),
  /data-comment-id="c1"/,
  'anchored mark preserves its shared id',
)
{
  // Two blocks whose fragments share one id must ALL keep that id, so on reload
  // the rail groups them into a single comment instead of one-per-block.
  const md =
    'First <mark data-comment="rethink" data-comment-id="c9">para</mark> here.\n\n' +
    'Second <mark data-comment="rethink" data-comment-id="c9">para</mark> too.'
  const ids = (roundTrip(md).match(/data-comment-id="c9"/g) || []).length
  assert.equal(ids, 2, 'every fragment of a multi-block comment keeps the same id')
}
assert.ok(
  !/data-comment-id/.test(roundTrip('The <mark data-comment="x">margins</mark> line.')),
  'a legacy id-less mark round-trips without inventing an id (back-compat)',
)

// ---- mention parsing ----
assert.equal(parseCommentBody('@claude: fix').alias, 'claude', 'colon form assigns')
assert.equal(parseCommentBody('@codex fix').alias, 'codex', 'no-colon form assigns')
assert.equal(parseCommentBody('@Claude fix').alias, 'claude', 'capitalized alias assigns (case-insensitive)')
assert.equal(parseCommentBody('@codex.com is our site').alias, null, '@codex.com is NOT an alias (audit L-A)')
assert.deepEqual(parseCommentBody('@opencode, list three'), { alias: 'opencode', text: 'list three' }, 'comma form assigns, and the comma goes with the mention')
assert.equal(parseCommentBody('ask @claude ok').alias, null, 'a mid-sentence mention is not an assignment')

// ---- agent detection (mention anywhere in the note assigns) ----
assert.equal(detectAgentAlias('@claude: fix'), 'claude', 'leading mention assigns')
assert.equal(detectAgentAlias('Väike kommentaar siia! @claude'), 'claude', 'a trailing mention assigns too')
assert.equal(detectAgentAlias('note @Codex here'), 'codex', 'a mid-note capitalized mention assigns')
assert.equal(detectAgentAlias('see @codex.com'), null, '@codex.com (a domain) does NOT assign')
// Experience lead, 8 Nov (experience 45): a comma assigns as a colon does ("@opencode, list …"), and goes with the mention
assert.equal(detectAgentAlias('@opencode, list three outcomes as bullets'), 'opencode', 'a mention followed by a comma assigns')
assert.equal(stripAgentMentions('@opencode, list three outcomes as bullets'), 'list three outcomes as bullets', 'the comma after the mention is stripped for the prompt')
assert.equal(stripAgentMentions('Please, @codex, tighten the intro'), 'Please, tighten the intro', 'a mid-note mention takes its comma with it')
assert.equal(detectAgentAlias('see @codex. later'), null, 'a period after the mention still does NOT assign')
assert.equal(detectAgentAlias('plain note'), null, 'no mention → not assigned')

// #685: `@chatgpt` assigns to ChatGPT (the alias `codex`), in every form `@codex` does.
assert.deepEqual(parseCommentBody('@chatgpt, tighten this'), { alias: 'codex', text: 'tighten this' }, '@chatgpt, … assigns')
assert.deepEqual(parseCommentBody('@chatgpt: tighten this'), { alias: 'codex', text: 'tighten this' }, '@chatgpt: … assigns')
assert.deepEqual(parseCommentBody('@chatgpt tighten this'), { alias: 'codex', text: 'tighten this' }, '@chatgpt … assigns')
assert.equal(parseCommentBody('@ChatGPT tighten this').alias, 'codex', 'case-insensitive')
assert.equal(detectAgentAlias('tighten this @chatgpt'), 'codex', 'a trailing @chatgpt assigns')
assert.equal(detectAgentAlias('@chatgptx tighten this'), null, '@chatgptx does NOT assign')
assert.equal(detectAgentAlias('see @chatgpt.com'), null, '@chatgpt.com (a domain) does NOT assign')

// #1213: Gemini takes comments like the others.
assert.deepEqual(parseCommentBody('@gemini: tighten this'), { alias: 'gemini', text: 'tighten this' }, '@gemini: … assigns')
assert.deepEqual(parseCommentBody('@gemini, tighten this'), { alias: 'gemini', text: 'tighten this' }, '@gemini, … assigns')
assert.deepEqual(parseCommentBody('@Gemini tighten this'), { alias: 'gemini', text: 'tighten this' }, '@Gemini … assigns, case-insensitive')
assert.equal(detectAgentAlias('tighten this @gemini'), 'gemini', 'a trailing @gemini assigns')
assert.equal(detectAgentAlias('@geminix tighten this'), null, '@geminix does NOT assign')
assert.equal(detectAgentAlias('see @gemini.google.com'), null, '@gemini.google.com (a domain) does NOT assign')
assert.equal(detectAgentAlias('@codex: an old comment'), 'codex', 'an old @codex comment still assigns')
assert.equal(stripAgentMentions('@chatgpt, tighten the intro'), 'tighten the intro', '@chatgpt is stripped for the prompt')
assert.equal(stripAssignmentMention('@chatgpt: compare with @claude notes', 'codex'), 'compare with @claude notes', 'the assigned @chatgpt is stripped, another agent stays')
assert.equal(stripAssignmentMention('@codex tighten', 'codex'), 'tighten', 'the assigned @codex is stripped as before')
assert.equal(stripAgentMentions('@claude: rewrite this'), 'rewrite this', 'leading mention stripped for the prompt')
assert.equal(stripAgentMentions('Väike kommentaar siia! @claude'), 'Väike kommentaar siia!', 'trailing mention stripped for the prompt')

// ---- terminator guard ----
assert.equal(hasCommentTerminator('oops --> broken'), true, 'a `-->` body is flagged')
assert.equal(hasCommentTerminator('fine note'), false, 'a clean body is not flagged')
assert.equal(hasCommentTerminator('{id:x} oops --> broken'), true, 'the guard sees through an id token')
{
  // The rejection matters because the carrier cannot hold it: the tokenizer
  // stops at the FIRST `-->`, so the tail would silently leave the comment.
  const html = mdToHtml('<!-- note --> tail -->')
  assert.ok(html.includes('data-note="note"'), 'the body ends at the first terminator')
  assert.ok(!html.includes('data-note="note --> tail"'), 'a `-->` body cannot be stored, hence the input-time guard')
}

console.log('commentRoundTrip.test.ts — all assertions passed')
