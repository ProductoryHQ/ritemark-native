/**
 * Run: node --import tsx src/acp/openCodeLog.test.ts
 */
import * as assert from 'assert';
import { isOpenCodeLogLine, openCodeProviderLimit } from './openCodeLog';

// Built from OpenCode's log line seen live in 2.7 (Google's quota had run out); the fields between `modelID` and
// `error.error` are the ones OpenCode 1.19.6 writes for a `stream error`.
const GOOGLE_QUOTA = 'timestamp=2026-12-20T09:41:07.512Z level=ERROR run=3f9c1a2b message="stream error" providerID=google modelID=gemini-3.8-flash session.id=ses_4d1 small=false agent=build mode=primary error.error="AI_RetryError: Failed after 3 attempts. Last error: You exceeded your current quota, please check your plan and billing details."';

assert.deepEqual(openCodeProviderLimit(GOOGLE_QUOTA), {
  sessionId: 'ses_4d1',
  providerId: 'google',
  modelId: 'gemini-3.8-flash',
  message: 'You exceeded your current quota, please check your plan and billing details.',
});
console.log("✓ Google's quota is read from OpenCode's stream error line");

const withError = (text: string) => GOOGLE_QUOTA.replace(/error\.error=".*"$/, `error.error=${JSON.stringify(text)}`);
for (const text of [
  'AI_APICallError: Resource has been exhausted (e.g. check quota). RESOURCE_EXHAUSTED',
  'AI_APICallError: 429 Too Many Requests',
  'AI_APICallError: Rate limit reached for gpt-6 in organization org-x',
  'AI_APICallError: {"error":{"code":"insufficient_quota"}}',
  'AI_APICallError: Your credit balance is too low to access the Anthropic API.',
]) {
  assert.ok(openCodeProviderLimit(withError(text)), text);
}
console.log('✓ every provider limit word is read');

assert.equal(openCodeProviderLimit(withError('AI_APICallError: Internal server error')), undefined, 'another error is not a limit');
assert.equal(openCodeProviderLimit(GOOGLE_QUOTA.replace('level=ERROR', 'level=INFO')), undefined, 'only an ERROR line');
assert.equal(openCodeProviderLimit(GOOGLE_QUOTA.replace('message="stream error"', 'message="session error"')), undefined, 'only a stream error');
assert.equal(openCodeProviderLimit('You exceeded your current quota'), undefined, 'only OpenCode\'s own log line');
assert.equal(isOpenCodeLogLine('Migrating database…'), false);
assert.equal(isOpenCodeLogLine(GOOGLE_QUOTA), true);
console.log('✓ nothing else is read');
