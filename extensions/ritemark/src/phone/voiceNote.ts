import type { OggOpusDecoder as OggOpusDecoderType } from 'ogg-opus-decoder';
import { wavHeader } from '../speech/recording/recordingPaths';

export class VoiceNoteDecodeError extends Error {
  constructor() {
    super('Could not decode the voice note.');
    this.name = 'VoiceNoteDecodeError';
  }
}

// A symmetric Hann-windowed sinc filter at 7 kHz, below the output Nyquist
// frequency (8 kHz). Filter before keeping every third 48 kHz sample to prevent
// high frequencies from aliasing into the speech band.
const FILTER_RADIUS = 48;
const CUTOFF = 7_000 / 48_000;
const filter = Array.from({ length: 2 * FILTER_RADIUS + 1 }, (_, index) => {
  const offset = index - FILTER_RADIUS;
  const sinc = offset === 0 ? 2 * CUTOFF : Math.sin(2 * Math.PI * CUTOFF * offset) / (Math.PI * offset);
  return sinc * (0.5 + 0.5 * Math.cos(Math.PI * offset / FILTER_RADIUS));
});
const filterSum = filter.reduce((sum, coefficient) => sum + coefficient, 0);
const coefficients = filter.map(coefficient => coefficient / filterSum);

/**
 * The longest voice note typed out. Telegram allows hours; a 10-minute note decodes
 * to about 115 MB of 48 kHz samples and keeps the work on the extension host bounded.
 */
export const MAX_VOICE_NOTE_SECONDS = 600;
/** Opus voice notes run at roughly 16–32 kbit/s, so 10 minutes stays under 3 MB. */
export const MAX_VOICE_NOTE_BYTES = 4 * 1024 * 1024;

export class VoiceNoteTooLongError extends Error {
  constructor() {
    super('The voice note is longer than Ritemark types out.');
    this.name = 'VoiceNoteTooLongError';
  }
}

export function resample48kTo16k(samples: Float32Array): Float32Array {
  const output = new Float32Array(Math.ceil(samples.length / 3));
  resampleRange(samples, output, 0, output.length);
  return output;
}

function resampleRange(samples: Float32Array, output: Float32Array, from: number, to: number): void {
  for (let i = from; i < to; i++) {
    let sample = 0;
    for (let tap = 0; tap < coefficients.length; tap++) {
      const index = Math.max(0, Math.min(samples.length - 1, i * 3 + tap - FILTER_RADIUS));
      sample += samples[index] * coefficients[tap];
    }
    output[i] = sample;
  }
}

/** The same filter, one second of output at a time, so the extension host keeps answering. */
async function resample48kTo16kYielding(samples: Float32Array): Promise<Float32Array> {
  const output = new Float32Array(Math.ceil(samples.length / 3));
  for (let from = 0; from < output.length; from += 16_000) {
    resampleRange(samples, output, from, Math.min(output.length, from + 16_000));
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  return output;
}

export function pcmToWav16k(samples: Float32Array): Buffer {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    pcm.writeInt16LE(Math.round(sample * (sample < 0 ? 32768 : 32767)), i * 2);
  }
  return Buffer.concat([wavHeader(pcm.length), pcm]);
}

export function downmixToMono(channelData: Float32Array[], samplesDecoded: number): Float32Array {
  if (!channelData.length || samplesDecoded <= 0 || channelData.some(channel => channel.length !== samplesDecoded)) {
    throw new VoiceNoteDecodeError();
  }
  const mono = new Float32Array(samplesDecoded);
  for (const channel of channelData) {
    for (let i = 0; i < samplesDecoded; i++) {
      if (!Number.isFinite(channel[i])) throw new VoiceNoteDecodeError();
      mono[i] += channel[i] / channelData.length;
    }
  }
  return mono;
}

type DecoderModule = { OggOpusDecoder: typeof OggOpusDecoderType };
let decoderModule: Promise<DecoderModule> | undefined;

/**
 * `ogg-opus-decoder` (MIT) and its `codec-parser` (LGPL-3.0-or-later) are ESM only and
 * stay out of the bundle (esbuild.config.mjs `external`): codec-parser ships unmodified
 * as its own replaceable module in node_modules, as mathml2omml does (Sprint 138).
 * `new Function` keeps the bundler from turning the import into a `require`.
 */
function loadDecoder(): Promise<DecoderModule> {
  if (!decoderModule) {
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      specifier: string,
    ) => Promise<DecoderModule>;
    decoderModule = dynamicImport('ogg-opus-decoder');
    decoderModule.catch(() => { decoderModule = undefined; });
  }
  return decoderModule;
}

/**
 * Decode in memory to the 16 kHz, mono, signed 16-bit PCM format used by Whisper.
 * `durationSeconds` is Telegram's own `voice.duration`, checked before any decoding.
 * A note over the limits throws `VoiceNoteTooLongError`, a note that doesn't decode
 * `VoiceNoteDecodeError`. A decoder that can't be loaded throws its own error, so a
 * packaging fault is never reported as a bad voice note.
 */
export async function oggOpusToWav16k(buffer: Buffer, durationSeconds?: number): Promise<Buffer> {
  if (buffer.length > MAX_VOICE_NOTE_BYTES || (durationSeconds ?? 0) > MAX_VOICE_NOTE_SECONDS) {
    throw new VoiceNoteTooLongError();
  }
  const { OggOpusDecoder } = await loadDecoder();
  try {
    // Never pass speechQualityEnhancement: it would load the 4 MB machine-learning decoder.
    const decoder = new OggOpusDecoder();
    try {
      await decoder.ready;
      const { channelData, samplesDecoded, sampleRate, errors } = await decoder.decodeFile(buffer);
      if (sampleRate !== 48000 || errors.length) throw new VoiceNoteDecodeError();
      if (samplesDecoded > MAX_VOICE_NOTE_SECONDS * 48000) throw new VoiceNoteTooLongError();
      return pcmToWav16k(await resample48kTo16kYielding(downmixToMono(channelData, samplesDecoded)));
    } finally {
      decoder.free();
    }
  } catch (error) {
    if (error instanceof VoiceNoteTooLongError) throw error;
    throw new VoiceNoteDecodeError();
  }
}
