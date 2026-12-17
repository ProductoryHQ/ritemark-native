/**
 * Sprint 129 R3/R6/R7 — finding, probing and naming the bundled whisper engine.
 * Run: npx tsx src/voiceDictation/whisperCpp.test.ts
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as path from 'path';
import {
  heardLanguage,
  defaultModelFile,
  describeWhisperFailure,
  dictationArgs,
  getVadModelPath,
  VAD_MODEL_FILE,
  VAD_SPEECH_PAD_MS,
  isSilenceHallucination,
  dictationModeFor,
  getModelPath,
  getWhisperBinaryPath,
  parseDictationStdout,
  parseWhisperTimings,
  WHISPER_STDERR_TAIL_CHARS,
  probeWhisper,
  resetWhisperProbeCache,
  stripNonSpeech,
  whisperThreads,
  meanTokenProbability,
  WHISPER_MAX_THREADS,
  withFileRetry,
} from './whisperCpp';

const ext = { extensionPath: path.join('/', 'app', 'ritemark') };

/** A spawn stand-in that ends the way `outcome` says, on the next tick. */
function fakeSpawn(outcome: { exit?: [number | null, NodeJS.Signals | null]; error?: string }) {
  const calls: string[][] = [];
  const spawn = ((_file: string, args: string[]) => {
    calls.push(args);
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean };
    child.kill = () => true;
    setImmediate(() => {
      if (outcome.error) child.emit('error', Object.assign(new Error(outcome.error), { code: outcome.error }));
      else child.emit('exit', ...(outcome.exit ?? [0, null]));
    });
    return child;
  }) as unknown as typeof import('child_process').spawn;
  return { spawn, calls };
}

async function run(): Promise<void> {
  // Captured from bundled whisper-cli v1.8.3 on arm64 with --no-gpu and a 2 s WAV.
  const timingBlock = `whisper_print_timings:     load time =   286.52 ms
whisper_print_timings:     fallbacks =   0 p /   0 h
whisper_print_timings:      mel time =     1.22 ms
whisper_print_timings:   sample time =     2.88 ms /    23 runs (     0.13 ms per run)
whisper_print_timings:   encode time =  9622.20 ms /     1 runs (  9622.20 ms per run)
whisper_print_timings:   decode time =     3.20 ms /     1 runs (     3.20 ms per run)
whisper_print_timings:   batchd time =    33.53 ms /    18 runs (     1.86 ms per run)
whisper_print_timings:   prompt time =     0.00 ms /     1 runs (     0.00 ms per run)
whisper_print_timings:    total time =   9964.28 ms`;
  const stderr = `${'whisper_model_load: loading model\n'.repeat(150)}\n${timingBlock}\n`.replace(/\n/g, '\r\n');
  assert.deepEqual(parseWhisperTimings(stderr.slice(-WHISPER_STDERR_TAIL_CHARS)), {
    load: 286.52, mel: 1.22, encode: 9622.20, decode: 3.20, batchd: 33.53, total: 9964.28,
  }, 'the retained stderr tail holds the full block, including with Windows line endings');
  // Same input with Silero enabled, which drops the entire clip.
  assert.deepEqual(parseWhisperTimings(`whisper_vad_detect_speech: vad time = 7.25 ms processing 32000 samples
whisper_print_timings:     load time =   423.71 ms
whisper_print_timings:      mel time =     0.00 ms
whisper_print_timings:   encode time =     0.00 ms /     1 runs (     0.00 ms per run)
whisper_print_timings:   decode time =     0.00 ms /     1 runs (     0.00 ms per run)
whisper_print_timings:   batchd time =     0.00 ms /     1 runs (     0.00 ms per run)
whisper_print_timings:    total time =   435.03 ms`), {
    vad: 7.25, load: 423.71, mel: 0, encode: 0, decode: 0, batchd: 0, total: 435.03,
  });
  assert.deepEqual(parseWhisperTimings('main: load time = 42 ms\nwhisper_print_timings: total time = 5'), {});

  // R3: one resolver, never throws, .exe on Windows.
  assert.equal(getWhisperBinaryPath(ext, 'darwin', 'arm64'), path.join(ext.extensionPath, 'binaries', 'darwin-arm64', 'whisper-cli'));
  assert.equal(getWhisperBinaryPath(ext, 'darwin', 'x64'), path.join(ext.extensionPath, 'binaries', 'darwin-x64', 'whisper-cli'));
  assert.equal(getWhisperBinaryPath(ext, 'win32', 'x64'), path.join(ext.extensionPath, 'binaries', 'win32-x64', 'whisper-cli.exe'));
  assert.doesNotThrow(() => getWhisperBinaryPath(ext, 'linux', 'x64'), 'a platform without a build gets a path, not an exception');

  // R9 + #1240: without a GPU, every thread but one (small computers) or two, at most WHISPER_MAX_THREADS; Apple silicon keeps 4.
  assert.equal(whisperThreads('win32', 'x64', 2), 1);
  assert.equal(whisperThreads('win32', 'x64', 4), 3);
  assert.equal(whisperThreads('win32', 'x64', 8), 6);
  assert.equal(whisperThreads('win32', 'x64', 16), 12, 'a 16-thread PC leaves room and stops at the cap');
  assert.equal(WHISPER_MAX_THREADS, 12);
  assert.equal(whisperThreads('win32', 'x64', 32), WHISPER_MAX_THREADS);
  assert.equal(whisperThreads('darwin', 'x64', 8), 6);
  assert.equal(whisperThreads('darwin', 'arm64', 14), 4);
  assert.equal(whisperThreads('win32', 'x64', 1), 1);
  assert.equal(whisperThreads('win32', 'x64', 0), 1);
  const args = dictationArgs({ modelPath: 'm', audioPath: 'a.wav', language: 'et', threads: 6 });
  assert.deepEqual(args.slice(0, 6), ['--model', 'm', '--language', 'et', '--threads', '6']);
  // #1240: beam 8 for every dictation, the prompt box's too (a smaller beam saved no time on the CPU and changed
  // Estonian words), and no clip-scaled --audio-ctx (it looped Estonian sentences; see the sprint plan)
  const beam = (list: string[]) => list[list.indexOf('--beam-size') + 1];
  assert.equal(beam(args), '8');
  assert.equal(beam(dictationArgs({ modelPath: 'm', audioPath: 'a.wav', language: 'auto', threads: 6 })), '8');
  assert.ok(!args.includes('--audio-ctx'));
  // #1240: the language guard asks for the full JSON beside the text; the audio stays last
  const json = dictationArgs({ modelPath: 'm', audioPath: 'a.wav', language: 'et', threads: 6, jsonOutputBase: '/tmp/x' });
  assert.deepEqual(json.slice(-4), ['--output-json-full', '--output-file', '/tmp/x', 'a.wav']);
  assert.ok(!args.includes('--output-json-full'), 'no JSON unless asked');
  const tokens = (list: Array<[string, number]>) => JSON.stringify({ transcription: [{ text: 'x', tokens: list.map(([text, p]) => ({ text, p })) }] });
  assert.equal(meanTokenProbability(tokens([['[_BEG_]', 0.1], [' Tere', 0.9], [' päevast', 0.7]])), 0.8, 'special tokens are left out');
  assert.equal(meanTokenProbability(undefined), undefined, 'missing JSON');
  assert.equal(meanTokenProbability(''), undefined);
  assert.equal(meanTokenProbability('{"transcription": [{"tokens": [{"text": " a", "p": 0.9}'), undefined, 'broken JSON');
  assert.equal(meanTokenProbability('{"transcription": []}'), undefined, 'no words');
  assert.equal(meanTokenProbability('{"transcription": [{"tokens": [{"text": " a", "p": "high"}]}]}'), undefined, 'no numbers');
  assert.equal(meanTokenProbability('null'), undefined);
  assert.equal(args.at(-1), 'a.wav');
  assert.ok(!args.includes('--vad'), 'no voice detection without its model');
  // #1218: with the bundled model, whisper transcribes only speech, padded so a first word stays; the audio stays last
  const vad = dictationArgs({ modelPath: 'm', audioPath: 'a.wav', language: 'et', threads: 6, vadModelPath: 'v.bin' });
  assert.deepEqual(vad.slice(-6), ['--vad', '--vad-model', 'v.bin', '--vad-speech-pad-ms', String(VAD_SPEECH_PAD_MS), 'a.wav']);
  assert.equal(VAD_SPEECH_PAD_MS, 500);
  assert.equal(getVadModelPath({ extensionPath: '/ext' }), path.join('/ext', 'binaries', 'models', VAD_MODEL_FILE));
  {
    // The model ships with the app and matches the manifest, byte for byte
    const crypto = await import('node:crypto');
    const fs = await import('node:fs');
    const manifest = JSON.parse(fs.readFileSync('binaries/whisper-manifest.json', 'utf8'));
    assert.equal(manifest.vadModel.path, `models/${VAD_MODEL_FILE}`);
    const bytes = fs.readFileSync(path.join('binaries', manifest.vadModel.path));
    assert.equal(bytes.length, manifest.vadModel.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), manifest.vadModel.sha256);
  }
  // Sprint 182 PR 2c: the prompt box's `auto` reaches whisper-cli as is, so it hears the language itself
  assert.equal(heardLanguage('whisper_full_with_state: auto-detected language: et (p = 0.981234)\n'), 'et');
  assert.equal(heardLanguage('whisper_full_with_state: auto-detected language: haw (p = 0.5)'), 'haw');
  assert.equal(heardLanguage('main: processing a.wav (16000 samples, 1.0 sec), 6 threads, lang = et'), undefined, 'a named language is not a heard one');
  assert.deepEqual(dictationArgs({ modelPath: 'm', audioPath: 'a.wav', language: 'auto', threads: 6 }).slice(0, 4), ['--model', 'm', '--language', 'auto']);

  // R6: failures by how they happened.
  assert.equal(describeWhisperFailure({ spawnErrorCode: 'ENOENT' }), 'missing');
  assert.equal(describeWhisperFailure({ spawnErrorCode: 'EACCES' }), 'blocked');
  assert.equal(describeWhisperFailure({ spawnErrorCode: 'EPERM' }), 'blocked');
  assert.equal(describeWhisperFailure({ spawnErrorCode: 'UNKNOWN' }), 'failed');
  assert.equal(describeWhisperFailure({ signal: 'SIGILL' }), 'cpu-unsupported', 'macOS: illegal instruction');
  assert.equal(describeWhisperFailure({ exitCode: 3221225501 }), 'cpu-unsupported', 'Windows: STATUS_ILLEGAL_INSTRUCTION');
  assert.equal(describeWhisperFailure({ exitCode: -1073741795 }), 'cpu-unsupported', 'the same code read as signed');
  assert.equal(describeWhisperFailure({ exitCode: 3221225781 }), 'failed', 'Windows: DLL not found');
  assert.equal(describeWhisperFailure({ exitCode: 1 }), 'failed');
  assert.equal(describeWhisperFailure({ exitCode: null, signal: 'SIGABRT' }), 'failed', 'macOS: dyld refused the binary');

  // Dictation stdout: status lines go, dictated words stay.
  assert.equal(
    parseDictationStdout('whisper_init: loading\nmain: processing x.wav\nWe are processing the data.\n'),
    'We are processing the data.',
    'a sentence with "processing" survives (it used to be dropped)',
  );
  assert.equal(parseDictationStdout('system_info: n_threads = 4\n[00:00:00.000 --> 00:00:02.000] hi\n Tere \n'), 'Tere');
  assert.ok(parseDictationStdout('Oo. Oo. Oo. Oo.').length < 'Oo. Oo. Oo. Oo.'.length, 'the hallucination filter still runs');

  // R3: probe — ready is remembered, failures are explained and briefly remembered.
  resetWhisperProbeCache();
  const ok = fakeSpawn({ exit: [0, null] });
  assert.equal(await probeWhisper('/x/whisper-cli', { spawn: ok.spawn, exists: () => true }), 'ready');
  assert.deepEqual(ok.calls, [['--help']]);
  assert.equal(await probeWhisper('/x/whisper-cli', { spawn: ok.spawn, exists: () => true }), 'ready');
  assert.equal(ok.calls.length, 1, 'ready is not probed twice');
  // Windows test, bug D: a cached "ready" is dropped once the file is gone.
  assert.equal(await probeWhisper('/x/whisper-cli', { spawn: ok.spawn, exists: () => false }), 'missing');

  resetWhisperProbeCache();
  assert.equal(await probeWhisper('/x/whisper-cli', { exists: () => false }), 'missing');
  // Windows re-test, bug E: a remembered "missing" ends as soon as the file is back.
  const back = fakeSpawn({ exit: [0, null] });
  assert.equal(await probeWhisper('/x/whisper-cli', { spawn: back.spawn, exists: () => true }), 'ready', 'restored without a restart');
  resetWhisperProbeCache();
  const stillBlocked = fakeSpawn({ error: 'EACCES' });
  assert.equal(await probeWhisper('/y/whisper-cli', { spawn: stillBlocked.spawn, exists: () => true }), 'blocked');
  const allowed = fakeSpawn({ exit: [0, null] });
  assert.equal(await probeWhisper('/y/whisper-cli', { spawn: allowed.spawn, exists: () => true, fresh: true }), 'ready', 'a mic click asks again');

  resetWhisperProbeCache();
  const blocked = fakeSpawn({ error: 'EACCES' });
  assert.equal(await probeWhisper('/x/whisper-cli.exe', { spawn: blocked.spawn, exists: () => true }), 'blocked');
  assert.equal(await probeWhisper('/x/whisper-cli.exe', { spawn: blocked.spawn, exists: () => true }), 'blocked');
  assert.equal(blocked.calls.length, 1, 'a failure is not re-probed on every panel render');

  resetWhisperProbeCache();
  const oldCpu = fakeSpawn({ exit: [3221225501, null] });
  assert.equal(await probeWhisper('/x/whisper-cli.exe', { spawn: oldCpu.spawn, exists: () => true }), 'cpu-unsupported');

  resetWhisperProbeCache();
  const legacyHelp = fakeSpawn({ exit: [1, null] });
  assert.equal(await probeWhisper('/x/whisper-cli', { spawn: legacyHelp.spawn, exists: () => true }), 'ready', '--help exiting 1 still means it runs');

  // R7: the model rename waits out a busy file, and gives up on anything else.
  const busy = (code: string) => Object.assign(new Error(code), { code });
  let attempts = 0;
  const slept: number[] = [];
  const sleep = async (ms: number) => { slept.push(ms); };
  assert.equal(await withFileRetry(() => {
    attempts += 1;
    if (attempts < 3) throw busy('EPERM');
    return 'renamed';
  }, { sleep }), 'renamed');
  assert.equal(attempts, 3);
  assert.deepEqual(slept, [100, 200]);

  await assert.rejects(withFileRetry(() => { throw busy('ENOSPC'); }, { sleep }), /ENOSPC/, 'not a busy error: no retry');
  let tries = 0;
  await assert.rejects(withFileRetry(() => { tries += 1; throw busy('EBUSY'); }, { sleep, totalMs: 1000 }), /EBUSY/);
  assert.ok(tries > 1 && tries < 10, 'gives up once the time budget is spent');

  // R12/R13 (Jarmo 2026-10-12): computers without Apple's GPU dictate "speak,
  // then text" with the 8-bit model; Apple silicon keeps live text and f16.
  assert.equal(dictationModeFor('darwin', 'arm64'), 'live');
  assert.equal(dictationModeFor('win32', 'x64'), 'deferred');
  assert.equal(dictationModeFor('darwin', 'x64'), 'deferred', 'Intel Macs follow Windows');
  assert.equal(defaultModelFile('darwin', 'arm64'), 'ggml-large-v3-turbo.bin');
  assert.equal(defaultModelFile('win32', 'x64'), 'ggml-large-v3-turbo-q8_0.bin');
  assert.equal(defaultModelFile('darwin', 'x64'), 'ggml-large-v3-turbo-q8_0.bin');
  assert.equal(path.basename(getModelPath()), defaultModelFile(), 'the model path follows this computer');
  process.env.RITEMARK_DICTATION_MODE = 'deferred';
  assert.equal(dictationModeFor('darwin', 'arm64'), 'deferred', 'QA override');
  process.env.RITEMARK_DICTATION_MODE = 'sideways';
  assert.equal(dictationModeFor('darwin', 'arm64'), 'live', 'an unknown override is ignored');
  delete process.env.RITEMARK_DICTATION_MODE;

  // Windows test, bug C: whisper's labels for non-speech never reach the document.
  assert.equal(stripNonSpeech('*music*'), '');
  assert.equal(stripNonSpeech('[BLANK_AUDIO]'), '');
  assert.equal(stripNonSpeech('♪ ♪'), '');
  assert.equal(stripNonSpeech('Tere. (Applause) Aitäh. [Music]'), 'Tere. Aitäh.');
  assert.equal(stripNonSpeech('(muusika) Kõik on hästi.'), 'Kõik on hästi.');
  assert.equal(stripNonSpeech('Meeting (part two) starts at nine.'), 'Meeting (part two) starts at nine.', 'ordinary parentheses stay');
  assert.equal(parseDictationStdout('\n *music*\n'), '');

  // Windows re-test, bug C: whisper's silence phrases, used only for weak audio.
  assert.equal(isSilenceHallucination('Kõige! Kõige!'), true);
  assert.equal(isSilenceHallucination('Kõik põhjad, kõik põhjad. Kõik põhjad, kõik põhjad.'), true);
  assert.equal(isSilenceHallucination('you'), true);
  assert.equal(isSilenceHallucination('Thank you for watching!'), true);
  assert.equal(isSilenceHallucination('Kõige parem on homme.'), false, 'a sentence that starts with "Kõige" is speech');
  assert.equal(isSilenceHallucination('Tere hommikust.'), false);
  assert.equal(isSilenceHallucination(''), false);

  console.log('whisperCpp.test.ts: all tests passed');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
