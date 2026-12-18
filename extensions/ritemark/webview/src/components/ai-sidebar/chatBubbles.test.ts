/**
 * Sprint 143 (#511, R6, S26): the person's message keeps its line breaks in
 * the bubble every AI's view draws (a task card's title, Done when and Files).
 *
 * Run: npx tsx webview/src/components/ai-sidebar/chatBubbles.test.ts
 */
import assert from 'node:assert/strict'

const React = await import('react')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { UserPromptBubble, AIResponseBubble } = await import('./ChatBubbles')
const { AgentTurnBlock } = await import('./AgentView')
const { CodexTurn } = await import('./CodexView')

const card = 'Draft Module 4 from the brief\n\nDone when: Module 4 has the case, five questions and a closing exercise\n\nFiles: Brief.md, Modules/Module 4.md'
const markup = renderToStaticMarkup(createElement(UserPromptBubble, { activeFilePath: '/p/Brief.md', activeFileLabel: 'Draft Module 4 from the brief', children: card }))

const text = markup.match(/<div class="([^"]*)" data-user-prompt-text="true">([\s\S]*?)<\/div>/)
assert.ok(text, `the message is in its own element: ${markup}`)
assert.match(text[1], /\bwhitespace-pre-wrap\b/, 'its line breaks are kept')
assert.match(text[1], /overflow-wrap:anywhere/, 'a long path wraps')
assert.equal(text[2], card.replace(/&/g, '&amp;'), 'the text is unchanged, newlines included')
// The task mark's row above it is not in the pre-wrap element.
assert.ok(markup.indexOf('Draft Module 4 from the brief') < markup.indexOf('data-user-prompt-text'), 'the label row comes first')

const phonePrompt = renderToStaticMarkup(createElement(UserPromptBubble, { fromPhone: true, children: 'Hello' }))
assert.match(phonePrompt, /from your phone/)
assert.doesNotMatch(markup, /from your phone/)
assert.doesNotMatch(renderToStaticMarkup(createElement(AIResponseBubble, { content: 'Hello back' })), /from your phone/)

const phoneTurn = { id: 'phone', fromPhone: true as const, userPrompt: 'Hello', activities: [], isRunning: false, timestamp: 1 }
const noop = () => {}
const claude = renderToStaticMarkup(createElement(AgentTurnBlock, {
  turn: { ...phoneTurn, isPlan: false, planHandled: false, result: { text: 'Hello back', filesModified: [] } },
  isMixedRuntime: false, answerAgentQuestion: noop, approvePlan: noop, rejectPlan: noop, handleToolApproval: noop,
}))
const codex = renderToStaticMarkup(createElement(CodexTurn, {
  turn: { ...phoneTurn, streamingText: 'Hello back', result: { status: 'completed' } },
  isMixedRuntime: false, onApprove: noop, onReject: noop, onAnswerQuestion: noop, onApprovePlan: noop, onDiscardPlan: noop,
}))
for (const conversation of [claude, codex]) {
  const root = parse(conversation)
  const prompt = root.querySelector('[data-user-prompt-text]')!.parentNode
  assert.match(prompt.innerHTML, /from your phone/)
  assert.ok(prompt.classList.contains('px-2.5') && prompt.classList.contains('py-2'), 'the phone mark is inside the prompt padding')
  const answer = root.querySelector('[data-ai-answer]')!
  assert.match(answer.text, /Hello back/)
  assert.doesNotMatch(answer.text, /from your phone/)
  assert.equal(conversation.split('from your phone').length - 1, 1, 'one phone mark per turn')
}
console.log('chatBubbles: all passed')
