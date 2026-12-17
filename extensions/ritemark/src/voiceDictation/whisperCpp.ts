/**
 * whisper.cpp binary wrapper
 * Transcribes WAV audio files using whisper-cli
 *
 * Sprint 129: also the one place that finds the bundled binary, tests whether it
 * can run here, and names its failures — for dictation and for Transcribe's
 * on-device engine alike. Keep this file free of `vscode` imports: the CI
 * contract test and the unit tests load it under plain Node.
 */

import * as child_process from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { performance } from 'node:perf_hooks';

export interface WhisperOptions {
  modelPath: string;
  /** #1218: the bundled voice-activity model; when given and present, whisper transcribes only the speech in a chunk. */
  vadModelPath?: string;
  language?: string;
  threads?: number;
  binaryPath: string;
  /** #1240: also report how sure whisper was of its text (`TranscriptionResult.confidence`), from its JSON output. */
  confidence?: boolean;
}

export interface TranscriptionResult {
  text: string;
  success: boolean;
  error?: string;
  /** Sprint 129 R6: why the engine could not run, when it could not. */
  failure?: Exclude<WhisperReadiness, 'ready'>;
  /** Sprint 182 PR 2c: the language whisper-cli heard, when it was asked to hear it (`auto`). */
  language?: string;
  /** #1240: the mean probability of the text's tokens (0–1), when asked for and readable. */
  confidence?: number;
  timing?: WhisperCallTiming;
}

type WhisperTimings = Partial<Record<'load' | 'mel' | 'vad' | 'encode' | 'decode' | 'batchd' | 'total', number>>;

export interface WhisperCallTiming {
  model: string;
  threads: number;
  language: string;
  audioSeconds: number;
  audioReadyAt: number;
  spawnRequestedAt: number;
  spawnedAt?: number;
  firstOutputAt?: number;
  closedAt?: number;
  whisperMs: WhisperTimings;
}

export const WHISPER_STDERR_TAIL_CHARS = 4000;
const VAD_TIME = /^whisper_vad_detect_speech: vad time = (\d+(?:\.\d+)?) ms processing /m;

/** Totals in milliseconds from whisper-cli stderr, including zeroes and optional VAD. */
export function parseWhisperTimings(stderr: string): WhisperTimings {
  const timings: WhisperTimings = {};
  const lines = /^whisper_print_timings:[ \t]+(load|mel|encode|decode|batchd|total)[ \t]+time[ \t]*=[ \t]*(\d+(?:\.\d+)?)[ \t]+ms\b/gm;
  for (const [, stage, ms] of stderr.matchAll(lines)) {
    timings[stage as keyof WhisperTimings] = Number(ms);
  }
  const vad = VAD_TIME.exec(stderr);
  if (vad) timings.vad = Number(vad[1]);
  return timings;
}

/**
 * #1240: the mean probability of the spoken tokens in whisper-cli's full JSON output (`--output-json-full`), or
 * undefined when the JSON is missing, broken or has no spoken tokens. Special tokens (`[_BEG_]`, `[_TT_…]`) are left out.
 */
export function meanTokenProbability(json: string | undefined): number | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as { transcription?: Array<{ tokens?: Array<{ text?: unknown; p?: unknown }> }> };
    const probabilities: number[] = [];
    for (const segment of Array.isArray(parsed?.transcription) ? parsed.transcription : []) {
      for (const token of Array.isArray(segment?.tokens) ? segment.tokens : []) {
        if (typeof token?.p !== 'number' || !Number.isFinite(token.p)) continue;
        if (typeof token.text === 'string' && token.text.startsWith('[_')) continue;
        probabilities.push(token.p);
      }
    }
    return probabilities.length ? probabilities.reduce((sum, p) => sum + p, 0) / probabilities.length : undefined;
  } catch {
    return undefined;
  }
}

/** Sprint 182 PR 2c: the language value that asks whisper-cli to hear the language itself. */
export const AUTO_LANGUAGE = 'auto';

/** The language whisper-cli says it heard ("auto-detected language: et (p = 0.98)" on stderr), or undefined. */
export function heardLanguage(stderr: string): string | undefined {
  return /auto-detected language:\s*([a-z]{2,3})\b/.exec(stderr)?.[1];
}

/** Sprint 129 R3/R6: whether the bundled engine can run on this computer. */
export type WhisperReadiness = 'ready' | 'missing' | 'blocked' | 'cpu-unsupported' | 'failed';

/** Platform-arch pairs Ritemark ships a whisper-cli for (binaries/<target>/). */
export const WHISPER_TARGETS = ['darwin-arm64', 'darwin-x64', 'win32-x64'];

export interface ModelInfo {
  name: string;
  url: string;
  size: number; // exact bytes
  sizeDisplay: string;
  /** Sprint 129 R7: the download is accepted only with this hash. */
  sha256?: string;
}

/** Pinned Hugging Face revision, so the sizes and hashes below stay true. */
const MODEL_REVISION = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1';

/** The speech models Ritemark downloads (`modelManager.ts` fetches them). */
export const AVAILABLE_MODELS: Record<string, ModelInfo> = {
  'ggml-small.bin': {
    name: 'small',
    url: `${MODEL_REVISION}/ggml-small.bin`,
    size: 487_601_967,
    sizeDisplay: '466 MB',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'
  },
  'ggml-large-v3-turbo.bin': {
    name: 'large-v3-turbo',
    url: `${MODEL_REVISION}/ggml-large-v3-turbo.bin`,
    size: 1_624_555_275,
    sizeDisplay: '1.5 GB',
    sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69'
  },
  'ggml-large-v3-turbo-q8_0.bin': {
    name: 'large-v3-turbo-q8_0',
    url: `${MODEL_REVISION}/ggml-large-v3-turbo-q8_0.bin`,
    size: 874_188_075,
    sizeDisplay: '834 MB',
    sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1'
  }
};

/**
 * Sprint 129 R12/R13 (Jarmo, 2026-10-12): computers without Apple's GPU, where
 * one call takes ~20 s on the CPU. They dictate as "speak, then text" and use the
 * 8-bit model (same Estonian accuracy, half the download). Intel Macs follow
 * Windows (the Development manager, on Jarmo's delegation, 2026-10-12).
 */
const CPU_ONLY_TARGETS = ['win32-x64', 'darwin-x64'];

/**
 * How dictation delivers text here: `live` while the user speaks (Apple
 * silicon), or `deferred`, all at once after Stop.
 */
export type DictationMode = 'live' | 'deferred';

export function dictationModeFor(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): DictationMode {
  // QA only: try the other mode's screens on a Mac dev instance.
  const forced = process.env.RITEMARK_DICTATION_MODE;
  if (forced === 'live' || forced === 'deferred') return forced;
  return CPU_ONLY_TARGETS.includes(`${platform}-${arch}`) ? 'deferred' : 'live';
}

/** The model dictation, Transcribe and Settings use on this computer. */
export function defaultModelFile(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  return CPU_ONLY_TARGETS.includes(`${platform}-${arch}`) ? 'ggml-large-v3-turbo-q8_0.bin' : 'ggml-large-v3-turbo.bin';
}

/** A dictation call never runs longer than this; a 28 s chunk on a slow CPU fits. */
const DICTATION_TIMEOUT_MS = 120_000;

/** `--help` answers in well under a second; this only catches a hung process. */
const PROBE_TIMEOUT_MS = 10_000;

/** Windows reports a crash as its NTSTATUS code in the exit code. */
const STATUS_ILLEGAL_INSTRUCTION = 0xc000001d;

/**
 * Filter out hallucination patterns from transcription
 * Detects repetitive phrases that indicate model confusion
 */
function filterHallucinations(text: string): string {
  if (!text) return text;

  // Detect repeated words/phrases (3+ consecutive repetitions)
  // Pattern: word or short phrase repeated 3+ times
  const repetitionPattern = /(\b[\wäöüõ]+\b[.,!?]?\s*)\1{2,}/gi;
  let filtered = text.replace(repetitionPattern, '$1');

  // Detect patterns like "Oo. Oo. Oo." or "Tervist. Tervist."
  const dotRepetition = /(\b[\wäöüõ]+\.\s*)\1{2,}/gi;
  filtered = filtered.replace(dotRepetition, '$1');

  // If the result is mostly just repeated short words, return empty
  const words = filtered.split(/\s+/).filter(w => w.length > 0);
  if (words.length > 0) {
    const uniqueWords = new Set(words.map(w => w.toLowerCase().replace(/[.,!?]/g, '')));
    const repetitionRatio = uniqueWords.size / words.length;
    // If less than 20% unique words and more than 10 words, likely hallucination
    if (repetitionRatio < 0.2 && words.length > 10) {
      return '';
    }
  }

  return filtered.trim();
}

/** Words whisper puts in parentheses for sounds that are not speech. */
const NON_SPEECH_WORDS = 'music|applause|laughter|laughs|laughing|silence|noise|inaudible|blank_audio|coughs?|sighs?|muusika|aplaus|naer|vaikus|müra';

/**
 * Sprint 129 (Windows test, bug C): whisper labels sounds it heard but that were
 * not speech, such as "*music*", "[BLANK_AUDIO]", "(applause)" or "♪". None of it
 * is dictation. Square brackets and asterisks never come from speech in its
 * output; parentheses only go when they hold a non-speech word.
 */
export function stripNonSpeech(text: string): string {
  return text
    .replace(/\[[^\]\n]{0,40}\]/g, ' ')
    .replace(/\*[^*\n]{1,40}\*/g, ' ')
    .replace(new RegExp(`\\(\\s*(?:${NON_SPEECH_WORDS})[^)\\n]{0,30}\\)`, 'gi'), ' ')
    .replace(/♪+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Phrases whisper produces for silence or near-silence. Measured on the Mac and
 * Jarmo's Windows PC (Sprint 129): "Kõige!", "Kõik põhjad, kõik põhjad." in
 * Estonian, "you" / "so" in English, plus its well-known English subtitle lines.
 */
const SILENCE_PHRASES = new Set([
  'kõige', 'kõik põhjad', 'aitäh', 'you', 'so', 'thank you', 'thanks for watching',
  'thank you for watching', 'thank you very much', 'bye',
]);

/**
 * Whether a transcription is only whisper's silence phrases ("Kõige! Kõige!").
 * Used only for weak audio, so a real "Thank you." spoken clearly stays.
 */
export function isSilenceHallucination(text: string): boolean {
  const phrases = text.normalize('NFC').toLowerCase()
    .split(/[.,!?…;:]+/)
    .map(phrase => phrase.replace(/[^\p{L}\p{N}\s]+/gu, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return phrases.length > 0 && phrases.every(phrase => SILENCE_PHRASES.has(phrase));
}

/**
 * The dictated text in whisper-cli's stdout.
 *
 * Status lines are dropped by their prefix only. An earlier filter also dropped
 * every line containing "processing", which threw away dictated sentences that
 * used the word.
 */
export function parseDictationStdout(stdout: string): string {
  const lines = stdout.split('\n').filter(line => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('whisper_')) return false;
    if (trimmed.startsWith('system_info:')) return false;
    if (trimmed.startsWith('main:')) return false;
    if (/^\[\d+:\d+:\d+/.test(trimmed)) return false; // timestamps
    return true;
  });

  return filterHallucinations(stripNonSpeech(lines.map(line => line.trim()).join(' ')));
}

/**
 * How many CPU threads whisper-cli gets.
 *
 * Sprint 129 R9 (A2, Ryzen 7 5825U, 8 cores / 16 threads): without a GPU the
 * encoder is the whole cost, and on an idle PC all logical threads were fastest
 * (46 s at 4 threads, 29 s at 8, 23 s at 16 per call). Apple silicon runs the
 * model on Metal, where the thread count barely matters; it keeps 4.
 *
 * #1240: every thread is fastest only while nothing else runs. With the agent,
 * the UI or a second whisper call busy, a 16-thread call took 148 s instead of
 * 40 s. Leave one thread free on a small computer and two on a larger one, and
 * stop at WHISPER_MAX_THREADS.
 */
export const WHISPER_MAX_THREADS = 12;

export function whisperThreads(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  logicalCpus: number = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
): number {
  if (platform === 'darwin' && arch === 'arm64') return 4;
  const headroom = logicalCpus > 4 ? 2 : 1;
  return Math.max(1, Math.min(WHISPER_MAX_THREADS, logicalCpus - headroom));
}

/**
 * The whisper-cli arguments for one dictation chunk, with anti-hallucination settings.
 *
 * Sprint 129: exported so the CI contract test (`scripts/qa/whisper-contract-test.mjs`)
 * runs every bundled binary with exactly what dictation sends.
 */
export function dictationArgs(options: {
  modelPath: string;
  audioPath: string;
  language?: string;
  threads?: number;
  /** #1218: whisper's own voice-activity detection (Silero), so room noise and silence never reach the decoder. */
  vadModelPath?: string;
  /** #1240: also write `<outputBase>.json` with each token's probability (`--output-json-full`). */
  jsonOutputBase?: string;
}): string[] {
  const args = [
    '--model', options.modelPath,
    '--threads', String(options.threads || whisperThreads()),
    '--no-timestamps',
    '--no-fallback',        // Prevent temperature fallback loops
    // Larger beam = more accurate. #1240 kept 8 for the prompt box too: on the CPU a smaller beam saved no time (Ryzen
    // 27.0 s vs 26.8 s at beam 1; M6 CPU 7.7 s at 8, 4 and 1), and on 20 FLEURS Estonian sentences beam 4 changed 1
    // and beam 1 changed 5
    '--beam-size', '8',
    '--entropy-thold', '2.4', // Detect hallucination via entropy
    '--logprob-thold', '-1.0', // Log probability threshold
    '--max-len', '0',       // No max segment length limit
    '--output-txt',
  ];
  if (options.vadModelPath) {
    // #1218: with no voice detection, room noise came out as "Kõige? Kõige?" once a dictation's language was Estonian.
    // The padding keeps a sentence's first word: with 30 ms and with 200 ms, FLEURS "Nagu kõikides…" lost "Nagu"; with 500 ms it stays.
    args.push('--vad', '--vad-model', options.vadModelPath, '--vad-speech-pad-ms', String(VAD_SPEECH_PAD_MS));
  }
  if (options.jsonOutputBase) {
    args.push('--output-json-full', '--output-file', options.jsonOutputBase);
  }
  args.push(options.audioPath);

  // whisper-cli takes English when no language is given; `auto` asks it to hear the language (the prompt box, Sprint
  // 182 PR 2c), any other code names it (the editor's picker)
  if (options.language) {
    args.splice(2, 0, '--language', options.language);
  }

  return args;
}

/**
 * Transcribe a WAV audio buffer using whisper-cli
 *
 * @param wavBuffer - WAV audio data (16kHz, mono, 16-bit PCM)
 * @param options - Whisper configuration options
 * @returns Transcription result
 */
export async function transcribeWav(
  wavBuffer: Buffer,
  options: WhisperOptions
): Promise<TranscriptionResult> {
  // Verify binary exists
  if (!fs.existsSync(options.binaryPath)) {
    return {
      text: '',
      success: false,
      error: `Whisper binary not found at ${options.binaryPath}`,
      failure: 'missing'
    };
  }

  // Verify model exists
  if (!fs.existsSync(options.modelPath)) {
    return {
      text: '',
      success: false,
      error: `Model not found at ${options.modelPath}`
    };
  }

  // Write WAV to temp file
  const tempDir = os.tmpdir();
  // Unique per call: two editor tabs can dictate at the same moment.
  const tempFile = path.join(tempDir, `ritemark-audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`);

  try {
    fs.writeFileSync(tempFile, wavBuffer);
    const audioReadyAt = performance.now();
    const threads = options.threads || whisperThreads();

    const args = dictationArgs({
      modelPath: options.modelPath,
      audioPath: tempFile,
      language: options.language,
      threads,
      // A missing file (a damaged install) leaves dictation working as before rather than failing every chunk
      vadModelPath: options.vadModelPath && fs.existsSync(options.vadModelPath) ? options.vadModelPath : undefined,
      // #1240: the text files go where they always went (`<audio>.txt`), the JSON beside them
      jsonOutputBase: options.confidence ? tempFile : undefined,
    });

    // Resolves only once the process is gone: Windows cannot delete the temp
    // file while whisper-cli still holds it open.
    return await new Promise<TranscriptionResult>((resolve) => {
      const timing: WhisperCallTiming = {
        model: path.basename(options.modelPath),
        threads,
        language: options.language || 'en',
        // The controller builds a 44-byte header followed by 16 kHz mono 16-bit PCM.
        audioSeconds: (wavBuffer.length - 44) / 32_000,
        audioReadyAt,
        spawnRequestedAt: performance.now(),
        whisperMs: {},
      };
      const whisperProc = child_process.spawn(options.binaryPath, args, {
        env: {
          ...process.env,
          // The macOS 1.8.3 build loads dylibs beside the binary; harmless elsewhere.
          DYLD_LIBRARY_PATH: path.dirname(options.binaryPath)
        }
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      // Language detection and VAD can print before the retained stderr tail.
      let heard: string | undefined;
      let vadMs: number | undefined;
      let stderrCarry = '';

      const timer = setTimeout(() => {
        timedOut = true;
        whisperProc.kill();
      }, DICTATION_TIMEOUT_MS);

      whisperProc.once('spawn', () => { timing.spawnedAt = performance.now(); });

      whisperProc.stdout?.on('data', (data: Buffer) => {
        timing.firstOutputAt ??= performance.now();
        stdout += data.toString('utf-8');
      });

      whisperProc.stderr?.on('data', (data: Buffer) => {
        timing.firstOutputAt ??= performance.now();
        const chunk = data.toString('utf-8');
        stderr = (stderr + chunk).slice(-WHISPER_STDERR_TAIL_CHARS);
        const detection = stderrCarry + chunk;
        if (options.language === AUTO_LANGUAGE && !heard) {
          heard = heardLanguage(detection);
        }
        if (vadMs === undefined && options.vadModelPath) {
          const vad = VAD_TIME.exec(detection);
          if (vad) vadMs = Number(vad[1]);
        }
        stderrCarry = detection.slice(-200);
      });

      whisperProc.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        console.error('[Whisper] Process error:', error);
        resolve({
          text: '',
          success: false,
          error: error.message,
          failure: describeWhisperFailure({ spawnErrorCode: error.code }),
          timing,
        });
      });

      // 'close', not 'exit': stdout is fully read only once the streams close.
      whisperProc.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
        timing.closedAt = performance.now();
        timing.whisperMs = parseWhisperTimings(stderr);
        if (vadMs !== undefined) timing.whisperMs.vad = vadMs;
        clearTimeout(timer);
        if (code === 0) {
          // #1240: a missing or unreadable JSON only means no confidence; the text stands
          let confidence: number | undefined;
          if (options.confidence) {
            try { confidence = meanTokenProbability(fs.readFileSync(tempFile + '.json', 'utf-8')); } catch { confidence = undefined; }
          }
          resolve({
            text: parseDictationStdout(stdout),
            success: true,
            timing,
            ...(heard ? { language: heard } : {}),
            ...(confidence === undefined ? {} : { confidence }),
          });
          return;
        }
        resolve({
          text: '',
          success: false,
          error: timedOut ? 'Transcription timeout' : `Whisper exited with code ${code}${signal ? ` (${signal})` : ''}: ${stderr}`,
          failure: timedOut ? 'failed' : describeWhisperFailure({ exitCode: code, signal }),
          timing,
        });
      });
    });

  } finally {
    // Clean up temp file
    try {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
      // Also delete the .txt (and, #1240, .json) output files whisper might create
      for (const outputFile of [tempFile + '.txt', tempFile + '.json']) {
        if (fs.existsSync(outputFile)) {
          fs.unlinkSync(outputFile);
        }
      }
    } catch (err) {
      console.warn('[Whisper] Failed to delete temp file:', err);
    }
  }
}

/** The voice-activity model bundled with the app (#1218), the same file on every platform. */
export const VAD_MODEL_FILE = 'ggml-silero-v5.1.2.bin';
/** Speech kept on each side of what the voice detector heard, so first and last words are not clipped. */
export const VAD_SPEECH_PAD_MS = 500;

/** Where the bundled voice-activity model lives (`binaries/models/`, copied for every target). */
export function getVadModelPath(context: { extensionPath: string }): string {
  return path.join(context.extensionPath, 'binaries', 'models', VAD_MODEL_FILE);
}

/**
 * Where the bundled whisper-cli lives for a platform and CPU.
 *
 * Sprint 129 R3: never throws. Whether it can run is `probeWhisper()`'s call,
 * so a computer without a build gets an explanation rather than an exception.
 * `.exe` on Windows: spawn would find the binary without it, `fs.existsSync`
 * would not.
 */
export function getWhisperBinaryPath(
  context: { extensionPath: string },
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  const name = platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  return path.join(context.extensionPath, 'binaries', `${platform}-${arch}`, name);
}

/** Where downloaded speech models live (`~/.ritemark/models`, on Windows too). */
export function getModelDirectory(): string {
  return path.join(os.homedir(), '.ritemark', 'models');
}

/** The full path to a model file; dictation, Transcribe and Settings share it. */
export function getModelPath(modelName: string = defaultModelFile()): string {
  return path.join(getModelDirectory(), modelName);
}

const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * Sprint 129 R7: run a file operation, retrying while the file is busy.
 *
 * On Windows, antivirus commonly holds a freshly written file for a moment after
 * it is closed, so renaming the downloaded model can fail with EPERM/EBUSY.
 */
export async function withFileRetry<T>(
  operation: () => T,
  options: { totalMs?: number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<T> {
  const totalMs = options.totalMs ?? 10_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let waited = 0;
  let delay = 100;
  for (;;) {
    try {
      return operation();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !BUSY_CODES.has(code) || waited >= totalMs) throw error;
      await sleep(delay);
      waited += delay;
      delay = Math.min(delay * 2, 2000);
    }
  }
}

/**
 * Sprint 129 R6: name a whisper-cli failure from how it failed.
 *
 * Pure, so every platform's codes are unit-tested on any platform.
 */
export function describeWhisperFailure(input: {
  spawnErrorCode?: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
}): Exclude<WhisperReadiness, 'ready'> {
  if (input.spawnErrorCode === 'ENOENT') return 'missing';
  if (input.spawnErrorCode === 'EACCES' || input.spawnErrorCode === 'EPERM') return 'blocked';
  if (input.spawnErrorCode) return 'failed';
  if (input.signal === 'SIGILL') return 'cpu-unsupported';
  if (typeof input.exitCode === 'number' && (input.exitCode >>> 0) === STATUS_ILLEGAL_INSTRUCTION) {
    return 'cpu-unsupported';
  }
  return 'failed';
}

type SpawnFn = typeof child_process.spawn;

const readyBinaries = new Set<string>();
/** A failed probe is not repeated for a minute, so a panel re-render does not respawn it. */
const FAILURE_MEMORY_MS = 60_000;
const recentFailures = new Map<string, { readiness: WhisperReadiness; at: number }>();

/**
 * Sprint 129 R3: can the bundled whisper-cli run here?
 *
 * Runs `whisper-cli --help` without blocking the extension host. A `ready`
 * answer is remembered for the session; a failure is not, so a fix (a
 * reinstall, an antivirus exception) is picked up on the next try.
 */
export async function probeWhisper(
  binaryPath: string,
  deps: { spawn?: SpawnFn; exists?: (file: string) => boolean; fresh?: boolean } = {}
): Promise<WhisperReadiness> {
  const exists = deps.exists ?? fs.existsSync;
  if (readyBinaries.has(binaryPath)) {
    // A cached "ready" still needs the file: it can be removed while Ritemark
    // runs (Windows test, bug D), and dictation must say so before recording.
    if (exists(binaryPath)) return 'ready';
    readyBinaries.delete(binaryPath);
  }
  const recent = recentFailures.get(binaryPath);
  // `fresh`: a mic click asks again, so an engine restored meanwhile (e.g. from
  // antivirus quarantine) works without a restart (Windows re-test, bug E).
  // A remembered "missing" is also dropped as soon as the file is back.
  const stale = deps.fresh || (recent?.readiness === 'missing' && exists(binaryPath));
  if (recent && !stale && Date.now() - recent.at < FAILURE_MEMORY_MS) return recent.readiness;
  if (!exists(binaryPath)) {
    recentFailures.set(binaryPath, { readiness: 'missing', at: Date.now() });
    return 'missing';
  }

  const spawn = deps.spawn ?? child_process.spawn;
  const readiness = await new Promise<WhisperReadiness>((resolve) => {
    let settled = false;
    const settle = (value: WhisperReadiness) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    let child: child_process.ChildProcess;
    try {
      child = spawn(binaryPath, ['--help'], {
        env: { ...process.env, DYLD_LIBRARY_PATH: path.dirname(binaryPath) },
        stdio: 'ignore'
      });
    } catch (error) {
      settle(describeWhisperFailure({ spawnErrorCode: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN' }));
      return;
    }

    const timer = setTimeout(() => {
      child.kill();
      settle('failed');
    }, PROBE_TIMEOUT_MS);

    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      settle(describeWhisperFailure({ spawnErrorCode: error.code ?? 'UNKNOWN' }));
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      // whisper-cli prints its usage and exits 0; older builds exit 1.
      settle(code === 0 || code === 1 ? 'ready' : describeWhisperFailure({ exitCode: code, signal }));
    });
  });

  if (readiness === 'ready') {
    readyBinaries.add(binaryPath);
    recentFailures.delete(binaryPath);
  } else {
    recentFailures.set(binaryPath, { readiness, at: Date.now() });
    console.warn(`[Whisper] ${binaryPath} is not usable here: ${readiness}`);
  }
  return readiness;
}

/** For tests: forget remembered probe results. */
export function resetWhisperProbeCache(): void {
  readyBinaries.clear();
  recentFailures.clear();
}
