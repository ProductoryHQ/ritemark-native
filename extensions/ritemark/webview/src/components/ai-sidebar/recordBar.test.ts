/**
 * #1217: the prompt box's record bar. Cancel drops what the recording added, Stop leaves the words in with the cursor at
 * the end, Send puts them in and sends once, the time counts up, the waveform sinks in silence.
 * Run: npx tsx webview/src/components/ai-sidebar/recordBar.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { DictationState } from '../../hooks/useVoiceDictation';
import { levelOf } from '../../hooks/dictationLevel';
import { joinDictatedText } from './dictatedText';
import {
  barHeight,
  boxTakesFocus,
  cancelledValue,
  finishAction,
  formatElapsed,
  pushLevel,
  QUIET_LEVEL,
  recordBarView,
  startSession,
  WAVE_BARS,
  type DictationSession,
  type RecordBarFinish,
} from './recordBar';

/** The prompt box as ChatInput runs it: words arrive at the cursor, the states come from the host. */
function box(before: string) {
  let value = before;
  let cursor = before.length;
  let state: DictationState = 'idle';
  const sent: string[] = [];
  let session: DictationSession | null = null;
  let cursorAtEnd = false;
  const go = (next: DictationState) => {
    const previous = state;
    state = next;
    if (next === 'preparing' && !session) session = startSession(value);
    if (previous === next || (next !== 'idle' && next !== 'error')) return;
    const finish = session?.finish ?? null;
    session = null;
    const action = finishAction(previous, next, finish);
    if (action === 'send') { sent.push(value); value = ''; }
    if (action === 'cursor-end') { cursor = value.length; cursorAtEnd = true; }
  };
  return {
    get value() { return value; },
    get sent() { return sent; },
    get cursorAtEnd() { return cursorAtEnd && cursor === value.length; },
    go,
    hear(text: string) {
      session?.inserted.push(text.trim());
      const joined = joinDictatedText(value, text, cursor, cursor);
      value = joined.value;
      cursor = joined.cursor;
    },
    type(text: string) {
      value = value.slice(0, cursor) + text + value.slice(cursor);
      cursor += text.length;
      if (session) session.typed = true;
    },
    finish(finish: Exclude<RecordBarFinish, null>) {
      if (session) session.finish = finish;
      if (finish === 'cancel' && session) {
        value = cancelledValue(session, value);
        cursor = value.length;
        go('idle'); // the hook is idle at once after Cancel
      } else {
        go('finishing');
      }
    },
  };
}

// Which bar shows
assert.equal(recordBarView('idle'), null);
assert.equal(recordBarView('preparing'), null, 'getting the microphone ready: the row stays as it is');
assert.equal(recordBarView('listening'), 'recording');
assert.equal(recordBarView('processing'), 'recording', 'words on their way while still recording: the same bar');
assert.equal(recordBarView('finishing'), 'transcribing', 'after Stop or Send: "Transcribing…"');
assert.equal(recordBarView('error'), null, 'a problem: the row comes back and the dialog says why');

// ✕ Cancel drops only what this recording added; the earlier text stays
{
  const b = box('Draft Module 4');
  b.go('preparing'); b.go('listening');
  b.hear('as a one-page lesson'); b.go('processing'); b.hear('for the south depot');
  assert.equal(b.value, 'Draft Module 4 as a one-page lesson for the south depot');
  b.finish('cancel');
  assert.equal(b.value, 'Draft Module 4', 'Cancel: the earlier typed text is kept, the dictated words go');
  assert.deepEqual(b.sent, [], 'Cancel never sends');
}
// Cancel after Send, while the last words are being transcribed: nothing is sent
{
  const b = box('Hello');
  b.go('preparing'); b.go('listening'); b.hear('world');
  b.finish('send');
  b.finish('cancel');
  assert.equal(b.value, 'Hello');
  assert.deepEqual(b.sent, []);
}
// Typed while recording: Cancel takes out only the dictated words
{
  const b = box('Notes:');
  b.go('preparing'); b.go('listening');
  b.hear('first point');
  b.type(' and mine');
  b.hear('second point');
  b.finish('cancel');
  assert.equal(b.value, 'Notes: and mine');
}

// ■ Stop leaves the words in, with the cursor at the end, and sends nothing
{
  const b = box('Draft');
  b.go('preparing'); b.go('listening'); b.hear('the brief');
  b.finish('stop');
  b.hear('for Monday'); // the last chunk, after Stop
  b.go('idle');
  assert.equal(b.value, 'Draft the brief for Monday');
  assert.equal(b.cursorAtEnd, true);
  assert.deepEqual(b.sent, []);
}

// ↑ Send stops, waits for the last words, puts them in and sends once
{
  const b = box('');
  b.go('preparing'); b.go('listening'); b.hear('Summarise the meeting');
  b.finish('send');
  assert.deepEqual(b.sent, [], 'Send waits for the last words');
  b.hear('in three bullets');
  b.go('idle');
  assert.deepEqual(b.sent, ['Summarise the meeting in three bullets'], 'sent once, with the last words in');
  b.go('idle');
  assert.equal(b.sent.length, 1, 'never twice');
}
// Send, then a problem (the engine failed): nothing is sent
{
  const b = box('Keep this');
  b.go('preparing'); b.go('listening'); b.hear('and this');
  b.finish('send');
  b.go('error');
  assert.deepEqual(b.sent, []);
  assert.equal(b.value, 'Keep this and this');
}
// Holding Ctrl+Option and letting go is Stop: the cursor goes to the end
assert.equal(finishAction('listening', 'finishing', null), 'none');
assert.equal(finishAction('finishing', 'idle', null), 'cursor-end');
assert.equal(finishAction('preparing', 'idle', null), 'none', 'a start that was called off leaves the box alone');

// The time
assert.equal(formatElapsed(0), '0:00');
assert.equal(formatElapsed(12_400), '0:12');
assert.equal(formatElapsed(61_000), '1:01');
assert.equal(formatElapsed(725_000), '12:05');
assert.equal(formatElapsed(-5), '0:00');

// The waveform: the newest level last, at most WAVE_BARS; silence sinks and fades
let levels: number[] = [];
for (let i = 0; i < WAVE_BARS + 10; i++) levels = pushLevel(levels, i === WAVE_BARS + 9 ? 0.9 : 0);
assert.equal(levels.length, WAVE_BARS);
assert.equal(levels[levels.length - 1], 0.9);
assert.equal(pushLevel([], 7)[0], 1, 'levels are clamped');
assert.equal(barHeight(0), 4);
assert.equal(barHeight(1), 20);
assert.ok(barHeight(0) >= 3);
assert.equal(levelOf(new Float32Array(4096)), 0, 'silence: 0');
const speech = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i / 8) * 0.1);
assert.ok(levelOf(speech) > 0.5, 'speech at -23 dBFS RMS: a tall bar');
const roomNoise = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i / 8) * 0.0005);
assert.ok(levelOf(roomNoise) < QUIET_LEVEL, 'room noise: a sunk, faded bar');

// The wiring: Enter is Send and Esc is Cancel while the bar shows; the box sends from the settled state only
const chatInput = readFileSync('webview/src/components/ai-sidebar/ChatInput.tsx', 'utf8');
assert.match(chatInput, /recordBar && e\.key === 'Escape'[\s\S]{0,120}finishDictation\('cancel'\)/);
assert.match(chatInput, /recordBar === 'recording'\)\s*\{\s*finishDictation\('send'\)/);
assert.match(chatInput, /finishAction\(previous, next, finish\)/);
// Seen in the dev window: after Cancel the cursor sat at 0 and the next recording went in at the start
const cancelPath = chatInput.slice(chatInput.indexOf("if (finish === 'cancel') {"), chatInput.indexOf('dictation.stopDictation();'));
assert.match(cancelPath, /setSelectionRange\(field\.value\.length, field\.value\.length\)/, 'Cancel puts the cursor at the end');
assert.match(chatInput, /<VoiceDictationControl dictation=\{dictation\}/, 'the microphone stays mounted while the bar shows');
const bar = readFileSync('webview/src/components/ai-sidebar/PromptRecordBar.tsx', 'utf8');
for (const tip of ['Cancel · Esc', 'Stop and edit', 'Send now · Enter', 'Transcribing…']) assert.ok(bar.includes(tip), tip);
assert.doesNotMatch(bar, /<button|title=/, 'shadcn Button and Tooltip only');
// The hook: after Cancel nothing the host still sends for that recording reaches the box
const hook = readFileSync('webview/src/hooks/useVoiceDictation.ts', 'utf8');
assert.match(hook, /sendToExtension\('dictation:cancel'/);
assert.match(hook, /if \(discardingRef\.current && message\.type\.startsWith\('dictation:'\)\)/);
// The editor's microphone keeps its own dictation and its language picker
const button = readFileSync('webview/src/components/VoiceDictationButton.tsx', 'utf8');
assert.match(button, /export function VoiceDictationButton\(props[^)]*\) \{\s*const dictation = useVoiceDictation\(getLanguageName, props\.onText\)/);

// #1238: a click on the microphone leaves the focus on a button that hides with the bar, so the box takes it back and
// Esc and Enter work; focus the person put elsewhere, or still on a drawn button in the bar, stays
{
  const body = { getClientRects: () => ({ length: 1 }) };
  const hiddenMic = { getClientRects: () => ({ length: 0 }) };
  const barCancel = { getClientRects: () => ({ length: 1 }) };
  const elsewhere = { getClientRects: () => ({ length: 0 }) };
  const composer = { contains: (node: unknown) => node === hiddenMic || node === barCancel };
  assert.equal(boxTakesFocus(null, body, composer), true);
  assert.equal(boxTakesFocus(body, body, composer), true);
  assert.equal(boxTakesFocus(hiddenMic, body, composer), true);
  assert.equal(boxTakesFocus(barCancel, body, composer), false);
  assert.equal(boxTakesFocus(elsewhere, body, composer), false);
  assert.equal(boxTakesFocus(hiddenMic, body, null), false);
  // ChatInput hands the box the keys when the bar shows or turns to "Transcribing…"
  const chatInput = readFileSync('webview/src/components/ai-sidebar/ChatInput.tsx', 'utf8');
  assert.match(chatInput, /if \(!recordBar\) return;[\s\S]{0,200}document\.hasFocus\(\) && boxTakesFocus\(document\.activeElement, document\.body, containerRef\.current\)\) field\.focus\(\);[\s\S]{0,120}requestAnimationFrame\(takeBack\);\s*window\.addEventListener\('focus', takeBack, \{ once: true \}\);[\s\S]{0,160}window\.removeEventListener\('focus', takeBack\);[\s\S]{0,40}\}, \[recordBar\]\);/);
}

console.log('record bar passed');
