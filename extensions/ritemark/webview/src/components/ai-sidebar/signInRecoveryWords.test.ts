import assert from 'node:assert/strict';
import { signInRecoveryWords } from './composerWords';
import { useAISidebarStore } from './store';

const sidebar = useAISidebarStore.getState;
const chatGptWords = () => signInRecoveryWords('ChatGPT', 'Claude', sidebar().signedInBefore.includes('codex'));

sidebar().handleExtensionMessage({ type: 'agent:sign-in-history', runtimeIds: ['claude-code'] });
assert.deepEqual(chatGptWords(), {
  title: "ChatGPT isn't signed in yet.",
  message: 'Sign in to continue with ChatGPT, or continue with Claude.',
});
assert.equal(signInRecoveryWords('ChatGPT', null, false).message, 'Sign in to continue with ChatGPT.');

sidebar().handleExtensionMessage({ type: 'agent:sign-in-history', runtimeIds: ['codex'] });
sidebar().handleExtensionMessage({ type: 'agent:sign-in-history', runtimeIds: ['claude-code'] });
assert.deepEqual(chatGptWords(), {
  title: 'ChatGPT is signed out',
  message: 'Sign in again to continue with ChatGPT. Or continue this conversation with Claude.',
});
assert.deepEqual(sidebar().signedInBefore, ['claude-code', 'codex']);
assert.equal(signInRecoveryWords('Claude', null, true).message, 'Sign in again to continue with Claude.');
console.log('signInRecoveryWords: all assertions passed');
