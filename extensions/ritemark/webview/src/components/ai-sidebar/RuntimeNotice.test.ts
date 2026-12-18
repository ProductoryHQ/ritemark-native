/**
 * Sprint 145 (#578, R6, S35): a failed turn's done card has no green. Green is only the small "ready" dot (the
 * Experience lead's framework, §3); the done card draws as "You're all set!" does: a plain check in the heading's ink
 * on a quiet chip (soft in Light, muted in Dark), in RuntimeNotice's shape. The success tone is shared, so Claude's "You're signed in" note (the
 * same RuntimeNotice) changes with it.
 *
 * Renders, to markup:
 * - RuntimeNotice's success tone: the chip's colours and icon, and no success colour anywhere;
 * - TurnFailureCard for a failed turn whose model switch was taken (the done card, "Now using …"), through the store;
 * - the same failure before the switch: the warning card, unchanged.
 *
 * Run: npx tsx webview/src/components/ai-sidebar/RuntimeNotice.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

Object.assign(globalThis, {
  window: { addEventListener: () => {}, removeEventListener: () => {}, innerWidth: 400 },
  acquireVsCodeApi: () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }),
})

const React = await import('react')
;(globalThis as unknown as { React: unknown }).React = React
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { useAISidebarStore } = await import('./store')
const { createConversationState } = await import('./conversationState')
const { RuntimeNotice } = await import('./RuntimeNotice')
const { RuntimeAvailabilityNotice } = await import('./RuntimeAvailabilityNotice')
const { TurnFailureCard } = await import('./TurnFailureCard')
const { Icon } = await import('../ui/Icon')

/** An icon's drawing, to tell `check` from `check-circle` in the notice's markup. */
const drawing = (name: 'check' | 'check-circle' | 'warning' | 'info' | 'gear' | 'download') => parse(renderToStaticMarkup(createElement(Icon, { name, size: 14, tone: 'inherit' }))).querySelector('svg')!.innerHTML

/** The notice's icon chip: the first span holding an svg. */
function chipOf(markup: string) {
  const chip = parse(markup).querySelectorAll('span').find((span) => span.querySelector(':scope > svg'))
  assert.ok(chip, 'the notice has an icon chip')
  return chip
}

function assertDone(markup: string, where: string) {
  const chip = chipOf(markup)
  const style = chip.getAttribute('style') ?? ''
  assert.match(style, /background:var\(--r-done-chip\)/, `${where}: the chip is the done chip's surface`)
  assert.match(style, /color:var\(--r-ink-strong\)/, `${where}: the check is the heading's ink`)
  assert.equal(chip.querySelector('svg')!.innerHTML, drawing('check'), `${where}: a plain check`)
  assert.notEqual(chip.querySelector('svg')!.innerHTML, drawing('check-circle'), `${where}: not a check in a circle`)
  assert.ok(!markup.includes('--r-success'), `${where}: no success colour (green) anywhere`)
  assert.ok(chip.getAttribute('class')?.includes('h-6 w-6') && chip.getAttribute('class')?.includes('rounded-md'), `${where}: RuntimeNotice's chip shape (24, rounded)`)
  assert.equal(parse(markup).querySelector('[role]')?.getAttribute('role'), 'status', `${where}: still a status, not an alert`)
}

// The done chip's surface: soft in Light, where the muted fill vanishes on the white card; muted in Dark, as before
// (the Experience lead, ritemark-dev 486c2da).
{
  const css = readFileSync(fileURLToPath(new URL('../../index.css', import.meta.url)), 'utf-8')
  const chip = [...css.matchAll(/--r-done-chip:\s*var\((--[\w-]+)\);/g)].map((match) => match[1])
  assert.deepEqual(chip, ['--ritemark-surface-soft', '--ritemark-dark-surface-muted'], 'the done chip is soft in Light and muted in Dark')
}

// RuntimeNotice's success tone itself (the signed-in note uses it too).
assertDone(renderToStaticMarkup(createElement(RuntimeNotice, { title: 'You’re signed in to Claude', message: 'Resend your last message.', tone: 'success' })), 'the success tone')

// Rendering to markup reads the store's initial state (zustand's server snapshot), so the cases set it there.
const initial = useAISidebarStore.getInitialState()
function chat(selectedModel: string) {
  const conversation = createConversationState('conv-model', { selectedAgent: 'claude-code', selectedModel })
  Object.assign(initial, { conversations: { [conversation.id]: conversation }, activeConversationId: conversation.id })
}
Object.assign(initial, {
  models: [
    { id: 'claude-default', label: 'Claude Default', description: '' },
    { id: 'claude-old', label: 'Claude Old', description: '' },
  ],
  defaultClaudeModel: 'claude-default',
})

// A failed turn whose model switch was taken (the chat now uses the default): its card is done.
chat('claude-default')
const failed = {
  runtimeId: 'claude-code' as const,
  error: "Claude couldn't use Claude Old.",
  errorKind: 'model' as const,
  errorDetail: { model: 'claude-old' },
  userPrompt: 'Summarise the brief',
}
const done = renderToStaticMarkup(createElement(TurnFailureCard, { ...failed, isLatest: true }))
assert.ok(done.includes('Now using Claude Default'), 'the done card says the switch was taken')
assertDone(done, "the failed turn's done card")

// Before the switch (the chat still on the model that failed): the warning card, offering the switch, keeps its look.
chat('claude-old')
const waiting = renderToStaticMarkup(createElement(TurnFailureCard, { ...failed, isLatest: true }))
assert.ok(parse(waiting).text.includes("Claude couldn't use Claude Old"), 'the card before the switch says what failed')
assert.ok(parse(waiting).text.includes('Use Claude Default'), 'and offers the switch')
const warningChip = chipOf(waiting)
assert.match(warningChip.getAttribute('style') ?? '', /background:var\(--r-warning-soft\);color:var\(--r-warning\)/, 'the warning card is unchanged')
assert.equal(warningChip.querySelector('svg')!.innerHTML, drawing('warning'), 'the warning card keeps its warning icon')

function signInCard(signedInBefore: boolean) {
  initial.signedInBefore = signedInBefore ? ['codex'] : []
  return renderToStaticMarkup(createElement(RuntimeAvailabilityNotice, {
    runtimeId: 'codex',
    availability: { state: 'needs-auth', usable: false, detail: null },
    alternativeRuntime: 'claude-code',
  }))
}

const firstSignIn = signInCard(false)
const firstChip = chipOf(firstSignIn)
assert.equal(firstChip.querySelector('svg')!.innerHTML, drawing('info'))
assert.match(firstChip.getAttribute('style') ?? '', /background:var\(--r-accent-soft\);color:var\(--r-accent\)/)
const firstButtons = parse(firstSignIn).querySelectorAll('button')
assert.deepEqual(firstButtons.map(button => button.text), ['Use Claude', 'Sign in'])
assert.ok(firstButtons[0].classList.contains('bg-secondary'))
assert.ok(firstButtons[1].classList.contains('bg-primary'))

const endedSignIn = signInCard(true)
const endedChip = chipOf(endedSignIn)
assert.equal(endedChip.querySelector('svg')!.innerHTML, drawing('warning'))
assert.match(endedChip.getAttribute('style') ?? '', /background:var\(--r-warning-soft\);color:var\(--r-warning\)/)
const endedButtons = parse(endedSignIn).querySelectorAll('button')
assert.deepEqual(endedButtons.map(button => button.text), ['Tell us about this', 'Sign in', 'Use Claude'])
assert.ok(endedButtons[1].classList.contains('bg-secondary'))
assert.ok(endedButtons[2].classList.contains('bg-primary'))

console.log("RuntimeNotice: a failed turn's done card is a check in ink on a quiet chip, with no green")

// Sprint 198 (#1288, the Experience lead): a refused Gemini's notice says it can't start, and the composer names the AI
{
  const { readFileSync } = await import('node:fs')
  const notice = readFileSync(new URL('./RuntimeAvailabilityNotice.tsx', import.meta.url), 'utf8')
  const input = readFileSync(new URL('./ChatInput.tsx', import.meta.url), 'utf8')
  if (!notice.includes(`case 'broken': return runtimeId === 'gemini' ? "Gemini can't start"`)) throw new Error('the refused Gemini notice title')
  if (!input.includes("'Gemini can\\'t start. Choose another AI or use the note above.'")) throw new Error('the refused Gemini placeholder')
}

// The Experience lead (18 December 2026): a footer whose actions don't fit on one line stacks them the footer's full
// width, primary first, and Tell us about this last, at the left; on one line the order stays as it was
{
  const { RuntimeNoticeActions } = await import('./RuntimeNotice')
  const actions = {
    title: "Gemini can't start", message: 'Cannot use this copy.', feedback: true,
    primaryAction: { label: 'Use ChatGPT', tooltip: 'Continue with ChatGPT.', onAction: () => {} },
    secondaryAction: { label: 'Open Gemini settings', icon: 'gear' as const, tooltip: 'Opens Settings at Gemini', onAction: () => {} },
  }
  const stacked = parse(renderToStaticMarkup(createElement(RuntimeNoticeActions, { ...actions, stacked: true })))
  const stack = stacked.querySelector('[data-notice-actions="stacked"]')!
  assert.ok(stack.classList.contains('flex-col'))
  assert.deepEqual(stack.querySelectorAll('button').map(button => button.text), ['Use ChatGPT', 'Open Gemini settings', 'Tell us about this'])
  for (const label of ['Use ChatGPT', 'Open Gemini settings']) {
    const button = stack.querySelectorAll('button').find(b => b.text === label)!
    assert.ok(button.classList.contains('w-full'), `${label} is the footer's width`)
    assert.ok(button.parentNode.classList.contains('w-full'), `${label}'s tooltip wrapper is the footer's width`)
  }
  const elements = stack.childNodes.filter(node => node.nodeType === 1) as ReturnType<typeof parse>[]
  const feedbackLast = elements[elements.length - 1]
  assert.ok(feedbackLast.classList.contains('self-start'), 'Tell us about this is last, at the left')
  const line = parse(renderToStaticMarkup(createElement(RuntimeNoticeActions, { ...actions, stacked: false })))
  assert.ok(line.querySelector('[data-notice-actions="line"]'))
  assert.deepEqual(line.querySelectorAll('button').map(button => button.text), ['Tell us about this', 'Open Gemini settings', 'Use ChatGPT'])
  assert.ok(!line.querySelectorAll('button').some(button => button.classList.contains('w-full')))
  console.log('RuntimeNotice: cramped actions stack, primary first, Tell us about this last')
}

// #1391: the notice names Get only when Settings offers it, otherwise opens Gemini settings.
for (const state of ['broken', 'not-installed'] as const) {
  for (const getAgent of [true, undefined] as const) {
    const markup = renderToStaticMarkup(createElement(RuntimeAvailabilityNotice, {
      runtimeId: 'gemini',
      availability: { state, usable: false, detail: 'Cannot use this copy.', getAgent },
      alternativeRuntime: null,
    }))
    const label = getAgent ? "Get Google's agent" : 'Open Gemini settings'
    const action = parse(markup).querySelectorAll('button').find(button => button.text === label)
    assert.ok(action, label)
    // The Experience lead (18 December 2026): Get Google's agent has the download icon, Open Gemini settings the gear
    assert.equal(action.querySelector('svg')?.innerHTML, drawing(getAgent ? 'download' : 'gear'))
    assert.ok(!markup.includes('--r-success'))
    assert.ok(!parse(markup).querySelectorAll('button').some(button => button.text === (getAgent ? 'Open Gemini settings' : "Get Google's agent")))
  }
}
