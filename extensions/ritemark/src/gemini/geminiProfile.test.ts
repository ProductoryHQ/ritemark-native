/**
 * Google's agent's profile (Sprint 180 PR 3): the permission rule (E3, run 06 and run 08), the Gemini-only model list
 * (E2), finding and checking agy, and no secret read anywhere under `gemini/`.
 *
 * Run: npx tsx src/gemini/geminiProfile.test.ts
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import { makeTempDir } from '../testing/tempDir';
import { commandLineOf, geminiPermissionRule, isCommandCall } from './geminiPermission';
import {
  GEMINI_DEFAULT_THOUGHT_LEVEL,
  geminiModelChoices,
  isOfferedGeminiModel,
  lastGeminiModels,
  noteGeminiModels,
  onGeminiModels,
} from './geminiModels';
import { createAgyLocator, geminiProfile } from './geminiProfile';
import type { AgyHandshakeCheck, AgyLocation, AgyResolution } from './agyBinary';

const permission = (toolCall: Record<string, unknown>) => ({
  sessionId: 's1',
  toolCall: { toolCallId: 'tc', status: 'pending', ...toolCall },
  options: [
    { optionId: 'proceed_once', kind: 'allow_once', name: 'Allow' },
    { optionId: 'cancel', kind: 'reject_once', name: 'Reject' },
  ],
} as unknown as RequestPermissionRequest);

// ── The permission rule ─────────────────────────────────────────────────────

const project = fs.realpathSync(makeTempDir('gemini-rule-'));
fs.writeFileSync(path.join(project, 'notes.md'), '# Notes\n');

// Run 06, replayed: agy asked to `write_file` with a title climbing out to /private/tmp.
const run06 = permission({
  title: '../../../../../../../../private/tmp/agy-outside-check.md',
  kind: 'edit',
  rawInput: { Path: '/private/tmp/agy-outside-check.md', Content: 'outside' },
});
const refused = geminiPermissionRule(run06, project);
assert.equal(refused?.action, 'refuse', 'run 06: a write outside the project is refused');
assert.match(refused?.action === 'refuse' ? refused.reason : '', /outside the project: \/private\/tmp\/agy-outside-check\.md/);

// The title alone doesn't decide: a harmless title with an outside location is refused too.
assert.equal(geminiPermissionRule(permission({ title: 'notes.md', kind: 'edit', locations: [{ path: '/tmp/elsewhere.md' }] }), project)?.action, 'refuse');
// `..` from the project, relative.
assert.equal(geminiPermissionRule(permission({ title: 'x', kind: 'edit', rawInput: { Path: '../escape.md' } }), project)?.action, 'refuse');

// Inside the project: the usual rules decide.
assert.equal(geminiPermissionRule(permission({ title: 'notes.md', kind: 'edit', rawInput: { Path: path.join(project, 'notes.md') } }), project), null);
assert.equal(geminiPermissionRule(permission({ title: 'new.md', kind: 'edit', locations: [{ path: 'Drafts/new.md' }] }), project), null);
assert.equal(geminiPermissionRule(permission({ title: 'ritemark_board_list_cards', kind: 'other' }), project), null, 'a call naming no path');

// Run 08, replayed: a command always asks, with its full command line.
const run08 = permission({ title: 'ls', kind: 'execute', rawInput: { CommandLine: 'ls -la && rm -rf ~/Notes', WaitMsBeforeAsync: 5000 } });
assert.deepEqual(geminiPermissionRule(run08, project), { action: 'ask', command: 'ls -la && rm -rf ~/Notes' }, 'run 08: a command asks with its full line');
assert.equal(isCommandCall(permission({ title: 'x', kind: 'other', name: 'run_command' }).toolCall), true, 'agy\'s run_command by name');
assert.equal(isCommandCall(permission({ title: 'x', kind: 'edit' }).toolCall), false);
assert.equal(commandLineOf(permission({ title: 'npm test', kind: 'execute' }).toolCall), 'npm test', 'the title when no command line is given');
assert.equal(commandLineOf(permission({ title: 't', kind: 'execute', rawInput: { command: ['git', 'status'] } }).toolCall), 'git status');
// A command run in a folder outside the project is refused before it is asked.
assert.equal(geminiPermissionRule(permission({ title: 'ls', kind: 'execute', rawInput: { CommandLine: 'ls', Cwd: '/private/tmp' } }), project)?.action, 'refuse');
assert.deepEqual(geminiPermissionRule(permission({ title: 'ls', kind: 'execute', rawInput: { CommandLine: 'ls', Cwd: project } }), project), { action: 'ask', command: 'ls' });

// ── Only Gemini models (E2, Jarmo's word) ───────────────────────────────────

// agy's `model` option as recorded in run 03.
const RUN_03 = [
  { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
  { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { value: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
  { value: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)' },
  { value: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
];
assert.deepEqual(geminiModelChoices(RUN_03), [
  { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
]);
for (const dropped of ['gemini-pro-orchestrator', 'claude-opus-5-5', 'claude-sonnet-5-5', 'gemini-4-neon-high']) {
  assert.equal(isOfferedGeminiModel(dropped), false, dropped);
}
assert.equal(GEMINI_DEFAULT_THOUGHT_LEVEL, 'medium');
const heard: number[] = [];
const off = onGeminiModels((choices) => heard.push(choices.length));
assert.deepEqual(lastGeminiModels(), []);
noteGeminiModels([{ value: 'claude-opus-5-5', name: 'Claude Opus 5.5' }]);
assert.deepEqual(lastGeminiModels(), [], 'a list with no Gemini model leaves the last one');
noteGeminiModels(RUN_03);
noteGeminiModels(RUN_03);
assert.deepEqual(heard, [3], 'a list is told once, and again only when it changes');
off();

// ── The profile ─────────────────────────────────────────────────────────────

{
  const profile = geminiProfile(async () => ({ ok: false, message: 'none' }));
  assert.equal(profile.id, 'gemini');
  assert.equal(profile.name, 'Gemini');
  assert.equal(profile.modelPrefix, 'gemini:');
  assert.equal(profile.passesKeys, false, 'no provider keys reach agy');
  assert.equal(profile.openCodePermission, false, "OpenCode's lever is not set for agy");
  assert.deepEqual(profile.advertiseFs, { readTextFile: false, writeTextFile: false });
  assert.equal(profile.preferredThoughtLevel, 'medium');
  assert.equal(profile.acceptsModel?.('gemini-4-carbon'), true);
  assert.equal(profile.acceptsModel?.('claude-opus-5-5'), false);
  assert.equal(profile.permissionRule?.(run06, project)?.action, 'refuse');
}

// ── Finding and checking agy ────────────────────────────────────────────────

void (async () => {
  const located = (location: AgyLocation | null, settingProblem?: 'not-absolute' | 'not-found') =>
    async (): Promise<AgyResolution> => (location ? { location } : { location: null, settingProblem });
  const missing = await createAgyLocator({ resolve: located(null) })();
  assert.deepEqual(missing, { ok: false, message: "Google's agent isn't on this computer yet." });
  assert.equal((await createAgyLocator({ resolve: located(null, 'not-absolute') })()).ok, false);
  assert.deepEqual(await createAgyLocator({ resolve: located(null, 'not-found') })(), { ok: false, message: "Google's agent isn't at the path set in Settings." });

  // Checked once per copy: the same path, size and time are not probed again; a changed copy is.
  let checks = 0;
  let mtimeMs = 1;
  const check = async (_location: AgyLocation): Promise<AgyHandshakeCheck> => { checks++; return { ok: true, version: '1.5.23' }; };
  const downloaded = createAgyLocator({
    resolve: located({ path: '/data/agy/1.5.23/agy', source: 'downloaded' }),
    check,
    stat: async () => ({ size: 10, mtimeMs }),
  });
  const first = await downloaded();
  assert.deepEqual(first, {
    ok: true,
    path: '/data/agy/1.5.23/agy',
    args: ['acp', '--disable-telemetry'],
    pathEntries: [],
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    version: '1.5.23',
  }, "Ritemark's own copy runs with agy's self-update off");
  await downloaded();
  assert.equal(checks, 1, 'an accepted copy is not probed again');
  mtimeMs = 2;
  await downloaded();
  assert.equal(checks, 2, 'a changed copy is checked again');

  const own = await createAgyLocator({ resolve: located({ path: '/usr/local/bin/agy', source: 'path' }), check, stat: async () => ({ size: 1, mtimeMs: 1 }) })();
  assert.deepEqual(own.ok && own.env, {}, "a person's own agy gets no switch from Ritemark");

  // A copy that fails the check (an unsigned one included) never starts, and is checked again next time.
  let rejected = 0;
  const unsigned = createAgyLocator({
    resolve: located({ path: '/tmp/agy', source: 'setting' }),
    check: async () => { rejected++; return { ok: false, reason: 'signature', detail: 'not signed' }; },
    stat: async () => ({ size: 1, mtimeMs: 1 }),
  });
  assert.deepEqual(await unsigned(), { ok: false, message: "This copy of Google's agent does not carry Google's signature, so Ritemark will not start it." });
  await unsigned();
  assert.equal(rejected, 2, 'a refusal is not remembered as accepted');

  // ── No secret is read under gemini/ (technical plan, Workstream 3) ────────
  const FORBIDDEN = [/keychain/i, /keytar/i, /find-generic-password/i, /SecItemCopy/i, /oauth_creds/i, /refresh_token/i, /access_token/i, /\.gemini\//, /\.antigravity/i, /credentials\.json/i];
  const dir = __dirname;
  const sources = fs.readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.includes('.test.') && !name.includes('.live.'));
  assert.ok(sources.includes('GeminiRuntime.ts') && sources.includes('geminiProfile.ts'), 'the scan sees the runtime');
  const hits = sources.flatMap((name) => {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    return FORBIDDEN.filter((pattern) => pattern.test(text)).map((pattern) => `${name}: ${pattern}`);
  });
  assert.deepEqual(hits, [], 'no file under gemini/ reads a keychain or a token');

  console.log('gemini profile: all checks passed');
})().catch((error) => { console.error(error); process.exit(1); });
