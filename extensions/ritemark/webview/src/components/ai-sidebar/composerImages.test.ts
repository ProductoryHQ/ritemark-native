// Sprint 192 (#1233): which AIs take a pasted picture in the composer.
import assert from 'assert';
import { composerTakesPastedImages } from './composerImages';

assert.strictEqual(composerTakesPastedImages('claude-code', {}), true, 'Claude always takes pictures');
assert.strictEqual(composerTakesPastedImages('codex', { codex: false }), true, 'ChatGPT always takes pictures');
for (const ai of ['gemini', 'opencode']) {
  assert.strictEqual(composerTakesPastedImages(ai, { [ai]: true }), true, `${ai}: said it takes pictures`);
  assert.strictEqual(composerTakesPastedImages(ai, {}), true, `${ai}: not known yet, the picture is kept`);
  assert.strictEqual(composerTakesPastedImages(ai, { [ai]: false }), false, `${ai}: said it can't`);
}
assert.strictEqual(composerTakesPastedImages('gemini', { opencode: false }), true, "one AI's answer never closes another's paste");
assert.strictEqual(composerTakesPastedImages('something-else', {}), false, 'an unknown AI takes none');
console.log('✓ composerImages: paste opens for Gemini and OpenCode unless their agent said no');
