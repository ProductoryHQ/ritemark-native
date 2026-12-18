import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { downmixToMono, MAX_VOICE_NOTE_BYTES, MAX_VOICE_NOTE_SECONDS, oggOpusToWav16k, pcmToWav16k, resample48kTo16k, VoiceNoteDecodeError, VoiceNoteTooLongError } from './voiceNote';

function tone(hz: number): Float32Array {
  return Float32Array.from({ length: 48_000 }, (_, i) => Math.sin(2 * Math.PI * hz * i / 48_000));
}

function rms(samples: Float32Array): number {
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
}

test('preserves mono and averages stereo channels before resampling', () => {
  const left = Float32Array.of(1, -0.5, 0.5);
  const right = Float32Array.of(-1, 0.5, 0);
  assert.deepEqual(downmixToMono([left], 3), left);
  assert.deepEqual(downmixToMono([left, right], 3), Float32Array.of(0, 0, 0.25));
  assert.throws(() => downmixToMono([left, Float32Array.of(1)], 3), VoiceNoteDecodeError);
});

test('resamples 48 kHz to 16 kHz, preserving the speech band and rejecting aliasing', () => {
  const resampled = resample48kTo16k(tone(440));
  assert.equal(resampled.length, 16_000);
  const expected = Float32Array.from(resampled, (_, i) => Math.sin(2 * Math.PI * 440 * i / 16_000));
  assert.ok(rms(resampled.map((sample, i) => sample - expected[i]).subarray(100, -100)) < 0.001);
  assert.ok(rms(resample48kTo16k(tone(12_000)).subarray(100, -100)) < 0.001);
  assert.deepEqual(resample48kTo16k(new Float32Array()), new Float32Array());
});

test('writes a canonical 16 kHz mono signed PCM WAV and clips over-range samples', () => {
  const wav = pcmToWav16k(Float32Array.of(-2, -1, -0.5, 0, 0.5, 1, 2));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt32LE(16), 16);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16_000);
  assert.equal(wav.readUInt32LE(28), 32_000);
  assert.equal(wav.readUInt16LE(32), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), 14);
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => wav.readInt16LE(44 + i * 2)), [-32768, -32768, -16384, 0, 16384, 32767, 32767]);
});

test('decodes the locally generated 1 s 440 Hz Opus fixture into Whisper-ready WAV', async () => {
  // ffmpeg -f lavfi -i sine=frequency=440:sample_rate=48000:duration=1
  // -c:a libopus -b:a 16k -map_metadata -1 -fflags +bitexact -flags:a +bitexact tone-440hz.ogg
  const fixture = readFileSync(path.join(__dirname, 'tone-440hz.ogg'));
  const wav = await oggOpusToWav16k(fixture);
  assert.equal(wav.length, 44 + 32_000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16_000);
  assert.equal(wav.readUInt16LE(34), 16);
  const pcm = Float32Array.from({ length: 16_000 }, (_, i) => wav.readInt16LE(44 + 2 * i) / 32768);
  assert.ok(rms(pcm) > 0.05);
  // Measure the dominant frequency through its correlation with a reference tone.
  const magnitude = (hz: number) => Math.hypot(
    pcm.reduce((sum, sample, i) => sum + sample * Math.sin(2 * Math.PI * hz * i / 16_000), 0),
    pcm.reduce((sum, sample, i) => sum + sample * Math.cos(2 * Math.PI * hz * i / 16_000), 0),
  );
  assert.ok(magnitude(440) > 10 * magnitude(880));
});

test('invalid input produces a typed decode error', async () => {
  await assert.rejects(oggOpusToWav16k(Buffer.alloc(0)), VoiceNoteDecodeError);
  await assert.rejects(oggOpusToWav16k(Buffer.from('not OGG/Opus')), VoiceNoteDecodeError);
});

test('a voice note over the limits is refused before any decoding', async () => {
  const fixture = readFileSync(path.join(__dirname, 'tone-440hz.ogg'));
  await assert.rejects(oggOpusToWav16k(fixture, MAX_VOICE_NOTE_SECONDS + 1), VoiceNoteTooLongError);
  await assert.rejects(oggOpusToWav16k(Buffer.alloc(MAX_VOICE_NOTE_BYTES + 1)), VoiceNoteTooLongError);
  assert.equal((await oggOpusToWav16k(fixture, 1)).length, 44 + 32_000);
});
