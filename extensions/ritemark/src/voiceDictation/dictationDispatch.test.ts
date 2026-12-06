import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dispatchDictation, type DictationActions } from './dictationDispatch';
const calls: unknown[] = [];
const actions: DictationActions = {
 post: v => calls.push(v), prepare: v => calls.push(['prepare', v]), start: v => calls.push(['start', v]), audio: v => calls.push(['audio', v]),
 stop: () => calls.push('stop'), cancel: () => calls.push('cancel'), mode: () => calls.push('mode'), modelStatus: () => calls.push('modelStatus'), removeModel: () => calls.push('removeModel'),
};
for (const type of ['prepare', 'start', 'audioChunk', 'stop', 'cancel', 'getMode', 'getModelStatus', 'removeModel']) assert.equal(dispatchDictation({ type: `dictation:${type}`, language: 'et', audio: 'wav' }, true, actions), true);
assert.deepEqual(calls, [['prepare', 'et'], ['start', 'et'], ['audio', 'wav'], 'stop', 'cancel', 'mode', 'modelStatus', 'removeModel']);
calls.length = 0;
assert.equal(dispatchDictation({ type: 'dictation:start' }, false, actions), true);
assert.equal(dispatchDictation({ type: 'dictation:stop' }, false, actions), true);
assert.deepEqual(calls, [{ type: 'dictation:error', error: 'Voice dictation is not available' }]);
// #1217: a Cancel always gets its "idle", so the prompt box never waits for good
calls.length = 0;
assert.equal(dispatchDictation({ type: 'dictation:cancel' }, false, actions), true);
assert.deepEqual(calls, [{ type: 'dictation:status', status: 'idle' }]);
assert.equal(dispatchDictation({ type: 'other' }, true, actions), false);
assert.match(readFileSync('src/ritemarkEditor.ts', 'utf8'), /dictationRouting\.route\(webview, message/);
assert.match(readFileSync('src/views/UnifiedViewProvider.ts', 'utf8'), /dictationRouting\.route\(webviewView\.webview, message/);
console.log('dictation dispatch passed');
