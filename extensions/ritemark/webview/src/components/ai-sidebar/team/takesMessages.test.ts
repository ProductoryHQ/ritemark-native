/**
 * Sprint 193 Track B: the role card's "Messages from other roles" control. Its three choices, the help line that
 * follows the choice with the role's name in it, and "Answer on its own" closed on an AI with no unattended run.
 *
 * Run: npx tsx --tsconfig webview/tsconfig.json webview/src/components/ai-sidebar/team/takesMessages.test.ts
 */
import assert from 'node:assert/strict'

const React = await import('react')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
Object.assign(globalThis, {
  acquireVsCodeApi: () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }),
})
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { RoleTakesMessages } = await import('./RoleSheet')
const { takesMessagesLine, takesMessagesShown, takesMessagesWakeTip, TAKES_MESSAGES_CHOICES } = await import('./teamModel')
const { RUNTIME_CAPABILITIES } = await import('../../../../../src/runtime/capabilities')

type Props = Parameters<typeof RoleTakesMessages>[0]
const render = (props: Partial<Props>) => parse(renderToStaticMarkup(createElement(RoleTakesMessages, {
  name: 'Writer', value: undefined, runtime: 'claude-code', canRunUnattended: true, onChange: () => {}, ...props,
})))

// ── The words ──
assert.deepEqual(TAKES_MESSAGES_CHOICES.map((c) => c.label), ['Answer on its own', 'Wait for me', 'Off'])
assert.equal(takesMessagesLine('Writer', 'wake'), 'Writer answers when another role writes to it.')
assert.equal(takesMessagesLine('Writer', 'wait'), "Messages wait until you open Writer's chat.")
assert.equal(takesMessagesLine('Writer', 'off'), "Other roles can't write to Writer.")
assert.equal(takesMessagesLine('  ', 'wake'), 'This role answers when another role writes to it.', 'an unnamed role still reads')
assert.equal(takesMessagesWakeTip('Gemini'), "Gemini can't work on its own yet, so messages wait for you.")

// ── The three states: one radio chosen, and the line follows ──
const states = [
  [undefined, 'wake', 'Writer answers when another role writes to it.'],
  ['wake', 'wake', 'Writer answers when another role writes to it.'],
  ['wait', 'wait', "Messages wait until you open Writer's chat."],
  ['off', 'off', "Other roles can't write to Writer."],
] as const
for (const [value, chosen, line] of states) {
  const html = render({ value })
  const group = html.querySelector('[role="radiogroup"]')!
  assert.equal(group.getAttribute('aria-label'), 'Messages from other roles')
  const radios = group.querySelectorAll('input[type="radio"]')
  assert.deepEqual(radios.map((r) => r.getAttribute('value')), ['wake', 'wait', 'off'])
  assert.deepEqual(radios.filter((r) => r.hasAttribute('checked')).map((r) => r.getAttribute('value')), [chosen], `${value} chooses ${chosen}`)
  assert.ok(radios.every((r) => !r.hasAttribute('disabled')), 'an AI that can run leaves every choice open')
  assert.ok(radios.every((r) => r.classList.contains('rm-focus-ring')), 'the keyboard ring')
  assert.equal(html.querySelector('#role-takes-messages')!.text, 'Messages from other roles')
  assert.equal(html.querySelector('#role-takes-messages-help')!.text, line)
}

// ── An AI with no unattended run: "Answer on its own" is closed, and a saved wake shows as waiting ──
assert.equal(RUNTIME_CAPABILITIES.gemini.unattendedRun, false, 'Gemini has no unattended run today')
{
  const html = render({ value: undefined, runtime: 'gemini', canRunUnattended: false })
  const radios = html.querySelectorAll('input[type="radio"]')
  const wake = radios.find((r) => r.getAttribute('value') === 'wake')!
  assert.ok(wake.hasAttribute('disabled'), 'Answer on its own is disabled')
  assert.ok(wake.classList.contains('pointer-events-none'), 'the pointer reaches the cell, so its tooltip opens')
  assert.ok(radios.filter((r) => r.getAttribute('value') !== 'wake').every((r) => !r.hasAttribute('disabled')), 'the other two stay open')
  assert.deepEqual(radios.filter((r) => r.hasAttribute('checked')).map((r) => r.getAttribute('value')), ['wait'])
  assert.equal(html.querySelector('#role-takes-messages-help')!.text, "Messages wait until you open Writer's chat.")
  assert.ok(wake.parentNode.classList.contains('cursor-not-allowed'))
  assert.ok(!html.toString().includes(' title='), 'no native title: the tooltip is the shared one')
}
assert.equal(takesMessagesShown('wake', false), 'wait')
assert.equal(takesMessagesShown('off', false), 'off')
assert.equal(takesMessagesShown('wait', true), 'wait')
assert.equal(takesMessagesShown('loud', true), 'wake')
// A role on the chat's AI (none named) can't be told ahead: every choice stays open.
assert.ok(render({ runtime: undefined }).querySelectorAll('input[type="radio"]').every((r) => !r.hasAttribute('disabled')))

console.log('takesMessages: all assertions passed')
