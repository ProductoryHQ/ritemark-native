import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
// ── Minimal vscode stub ──────────────────────────────────────────────────────
// AcpRuntime pulls in RitemarkToolsInjector → ritemarkTools → BrowserActionTools,
// which does `import * as vscode from 'vscode'` at module load. Pre-populate the
// require cache with a stub (same technique as CodexRuntime.test.ts) so the test
// runs outside the extension host. Without this the file could not even load.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('module') as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean) => string;
};
const vscodeMod = {
  workspace: { getConfiguration: () => ({ get: (_key: string, def: unknown) => def }) },
  commands: { executeCommand: async () => undefined },
  window: { showErrorMessage: () => undefined },
  Uri: { parse: (s: string) => s, file: (s: string) => s },
  EventEmitter: class { event = () => {}; fire() {} dispose() {} },
};
const _originalResolve = Module._resolveFilename.bind(Module);
Module._resolveFilename = function (request: string, ...rest: [unknown, boolean]) {
  if (request === 'vscode') return '__vscode_stub__';
  return _originalResolve(request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(require as any).cache['__vscode_stub__'] = {
  id: '__vscode_stub__', filename: '__vscode_stub__', loaded: true,
  children: [], paths: [], exports: vscodeMod,
};

// ── Now safe to import vscode-dependent modules ──────────────────────────────
import * as assert from 'assert';
import { setTimeout as delay } from 'node:timers/promises';
import { AcpManager } from './acpManager';
import { ACP_QUIET_STREAM_ERROR, presentRuntimeError } from '../runtime/runtimeErrorPresentation';

const { AcpManager } = require('../../../../../../extensions/ritemark/src/acp/acpManager');
const { buildAcpPromptText, picturesAccepted } = require('../../../../../../extensions/ritemark/src/acp/AcpRuntime');
const { createAgyLocator, geminiProfile } = require('../../../../../../extensions/ritemark/src/gemini/geminiProfile');

async function main() {
  const agyPath = process.argv[2];
  const png = fs.readFileSync(process.argv[3]).toString('base64');
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-agy-image-')));
  const profile = geminiProfile(createAgyLocator({ settingPath: () => agyPath, downloadRoot: () => path.join(project, '.none') }));
  const binary = await profile.binary();
  if (!binary.ok) { console.log('agy refused:', binary.message); return; }
  console.log('agy accepted', binary.version);
  const texts: string[] = [];
  const manager = new AcpManager({
    binaryPath: binary.path, args: binary.args, pathEntries: [], workspaceRoot: project, byokEnv: binary.env,
    agentName: profile.name, openCodePermission: profile.openCodePermission, advertiseFs: profile.advertiseFs,
    preferredThoughtLevel: profile.preferredThoughtLevel, onModelOptions: (o) => profile.onModelOptions?.(o),
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }), approveWrite: async () => false,
    onProgress: (p) => { if (p.type === 'text') texts.push(p.message); },
    fsBackend: { readFile: async () => '', writeFile: async () => {} },
  });
  const sid = await manager.start();
  const takes = manager.takesImages();
  console.log('agy says it takes pictures:', takes, '| Ritemark sends them to Gemini:', picturesAccepted(profile, takes));
  const turn = { prompt: 'What does the text in the attached picture say? Answer with the text only.', attachments: [{ id: 'a', kind: 'image', name: 'line.png', data: png, mediaType: 'image/png' }] };
  const { text, images, nameOnlyImageCount } = buildAcpPromptText(turn as never, { takesImages: picturesAccepted(profile, takes) === true });
  console.log('image blocks:', images.length, '| name-only:', nameOnlyImageCount, '| base64 in text:', text.includes(png.slice(0, 40)));
  const t = Date.now();
  await manager.prompt(sid, text, undefined, undefined, images);
  console.log('answer in', Date.now() - t, 'ms:', JSON.stringify(texts.join('').trim().slice(0, 200)));
  manager.dispose();
}
main().then(() => process.exit(0), (e) => { console.error('FAILED', e?.message ?? e); process.exit(1); });
