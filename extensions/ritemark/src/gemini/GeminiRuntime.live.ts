/**
 * Live check for Sprint 180 PR 3: the real agy, found and checked the way GeminiRuntime does (Google's signature, then
 * `initialize`), driven through the shared AcpManager on Google's profile. A new session at Medium with only the Gemini
 * models noted; one turn; then a new agy process resumes the session with `session/resume`, and the replay (if agy
 * sends one) must not reach the conversation. Not part of `npm test`: it uses the Google sign-in agy already has, and
 * reads no token. Copy the printed lines into the sprint's research/live-checks.md.
 *
 * Run: npx tsx src/gemini/GeminiRuntime.live.ts /absolute/path/to/agy
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AcpManager } from '../acp/acpManager';
import type { AgentProgress } from '../agent/types';
import { createAgyLocator, geminiProfile } from './geminiProfile';
import { lastGeminiModels } from './geminiModels';

async function main() {
  const agyPath = process.argv[2];
  if (!agyPath || !path.isAbsolute(agyPath)) throw new Error('Give the absolute path to agy.');
  const line = (label: string, value: unknown) => console.log(`${label.padEnd(24)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-gemini-live-')));
  fs.writeFileSync(path.join(project, 'notes.md'), '# Notes\n\nThe meeting is on Tuesday.\n');

  const profile = geminiProfile(createAgyLocator({ settingPath: () => agyPath, downloadRoot: () => path.join(project, '.none') }));
  let t = Date.now();
  const binary = await profile.binary();
  if (!binary.ok) throw new Error(binary.message);
  line('agy accepted', `${binary.version} in ${Date.now() - t} ms (signature + initialize)`);

  const events: Array<{ sessionId: string; progress: AgentProgress }> = [];
  const permissions: string[] = [];
  const makeManager = () => new AcpManager({
    binaryPath: binary.path,
    args: binary.args,
    pathEntries: [],
    workspaceRoot: project,
    byokEnv: binary.env,
    agentName: profile.name,
    openCodePermission: profile.openCodePermission,
    advertiseFs: profile.advertiseFs,
    preferredThoughtLevel: profile.preferredThoughtLevel,
    onModelOptions: (options) => profile.onModelOptions?.(options),
    requestPermission: async (params) => {
      const rule = profile.permissionRule?.(params, project, 'ask');
      permissions.push(`${params.toolCall?.kind}:${params.toolCall?.title} → ${rule?.action ?? 'usual rules'}`);
      return { outcome: { outcome: 'cancelled' } };
    },
    approveWrite: async () => false,
    onProgress: (progress, sessionId) => events.push({ sessionId, progress }),
    fsBackend: { readFile: async () => '', writeFile: async () => {} },
  });

  const first = makeManager();
  t = Date.now();
  const sessionId = await first.start();
  line('session/new', `${Date.now() - t} ms`);
  line('models noted', lastGeminiModels().map((choice) => choice.name));
  line('thinking at start', first.getThinkingEffortCapability(sessionId));
  t = Date.now();
  await first.prompt(sessionId, 'Remember the word "lighthouse". Answer with just: noted.');
  const firstText = events.filter((e) => e.progress.type === 'text').map((e) => e.progress.message).join(' ');
  line('turn 1', `${Date.now() - t} ms: ${firstText.slice(0, 120)}`);
  first.dispose();

  events.length = 0;
  const second = makeManager();
  // Count what agy sends for a session the manager doesn't know yet (the replay, if any), without changing it.
  let unknownUpdates = 0;
  const tap = second as unknown as { handleSessionUpdate(params: { sessionId: string }): void; sessions: Map<string, unknown> };
  const original = tap.handleSessionUpdate.bind(second);
  tap.handleSessionUpdate = (params) => {
    if (!tap.sessions.has(params.sessionId)) unknownUpdates++;
    original(params);
  };
  t = Date.now();
  await second.resume(sessionId);
  line('session/resume', `${Date.now() - t} ms in a new agy process`);
  line('thinking after resume', second.getThinkingEffortCapability(sessionId));
  const duringResume = events.length;
  t = Date.now();
  await second.prompt(sessionId, 'Which word did I ask you to remember? One word.');
  const texts = events.filter((e) => e.progress.type === 'text').map((e) => e.progress.message);
  line('updates during resume', `agy sent ${unknownUpdates} before resume returned; ${duringResume} reached the conversation`);
  line('turn 2', `${Date.now() - t} ms: ${texts.join(' ').slice(0, 160)}`);
  line('replayed text shown', texts.some((text) => /noted/i.test(text)) ? 'YES (a problem)' : 'no');
  line('remembered', texts.some((text) => /lighthouse/i.test(text)) ? 'yes' : 'NO');
  line('permission asks', permissions);
  second.dispose();
  fs.rmSync(project, { recursive: true, force: true });
}

main().catch((error) => { console.error(error); process.exit(1); });
