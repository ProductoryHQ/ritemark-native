import assert from 'node:assert/strict';
import { turnFailureCard } from './turnFailureCopy';

const limit = { runtimeId: 'claude-code', kind: 'limit', detail: { limit: 'plan' }, sentence: '' } as const;
const action = {
  kind: 'use-runtime',
  label: 'Continue with ChatGPT',
  tooltip: 'Sign in to ChatGPT, then continue this chat with it.',
  runtimeId: 'codex',
  signIn: true,
};
for (const resetsAt of [undefined, 'at 3:05 PM']) {
  assert.deepEqual(turnFailureCard({ ...limit, detail: { limit: 'plan', resetsAt }, signInAlternative: 'codex' }), {
    title: "You've used Claude's limit for now",
    message: (resetsAt ? 'It can answer again at 3:05 PM.' : 'Try again later.')
      + ' To keep going now, sign in to ChatGPT. Any ChatGPT plan works, free included.',
    action,
  });
}
assert.deepEqual(turnFailureCard(limit), { title: "You've used Claude's limit for now", message: 'Try again later.' });
assert.equal(turnFailureCard({ ...limit, signInAlternative: 'claude-code' })?.action, undefined);
assert.equal(turnFailureCard({ ...limit, signInAlternative: 'opencode' })?.action, undefined);
assert.equal(turnFailureCard({ ...limit, kind: 'network', signInAlternative: 'codex' })?.action, undefined);
assert.equal(turnFailureCard({ ...limit, runtimeId: 'gemini', signInAlternative: 'codex' })?.action, undefined);
assert.deepEqual(turnFailureCard({ ...limit, signInAlternative: 'gemini' }), {
  title: "You've used Claude's limit for now",
  message: 'Try again later. To keep going now, sign in to Gemini with your Google account.',
  action: { ...action, runtimeId: 'gemini', label: 'Continue with Gemini', tooltip: 'Sign in to Gemini, then continue this chat with it.' },
});
assert.deepEqual(turnFailureCard({ ...limit, signInAlternative: 'codex', readyAlternative: 'gemini' }), {
  title: "You've used Claude's limit for now",
  message: 'Try again later.',
  action: { kind: 'use-runtime', label: 'Continue with Gemini', tooltip: 'Continue this chat with Gemini.', runtimeId: 'gemini' },
});
console.log('turn failure copy tests passed');
