import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dictationHoldsSend, joinDictatedText } from './dictatedText';
assert.deepEqual(joinDictatedText('hello', 'world', 5, 5), { value: 'hello world', cursor: 11 });
assert.deepEqual(joinDictatedText('hello there', 'kind', 5, 5), { value: 'hello kind there', cursor: 10 });
assert.deepEqual(joinDictatedText('hello there', 'world', 6, 11), { value: 'hello world', cursor: 11 });
assert.deepEqual(joinDictatedText('', '  tere  ', 0, 0), { value: 'tere', cursor: 4 });
// #1237: no space before closing punctuation, as in the editor
assert.deepEqual(joinDictatedText('rows.', 'Please', 4, 4), { value: 'rows Please.', cursor: 11 });
const source = readFileSync('webview/src/components/ai-sidebar/ChatInput.tsx', 'utf8');
const insertion = source.slice(source.indexOf('  const insertDictation ='), source.indexOf('  const mentionPopupRef'));
assert.match(insertion, /joinDictatedText/);
assert.doesNotMatch(insertion, /sendToExtension|sendAgentMessage|handleSend|postMessage/);
// Review of #1191: while dictating, Send and Enter do nothing; the queue's auto-send still sends
assert.equal(dictationHoldsSend(true, false), true, 'Send or Enter while the microphone is busy waits')
assert.equal(dictationHoldsSend(true, true), false, 'the queued auto-send still goes')
assert.equal(dictationHoldsSend(false, false), false, 'not dictating: sends as before')

console.log('dictated text passed');
