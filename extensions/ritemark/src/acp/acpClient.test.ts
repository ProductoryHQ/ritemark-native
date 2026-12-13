/**
 * Tests for AcpClient — Sprint 76 R1.
 *
 * Run: npx tsx src/acp/acpClient.test.ts
 *
 * Approach (same spirit as codexManager.test.ts's "scripted JSON-RPC over fake
 * stdio"): we spawn a tiny scripted ACP agent as a real child process. The
 * agent is a Node script that speaks ndjson JSON-RPC and is driven by env vars,
 * so the real @agentclientprotocol/sdk wire layer is exercised end-to-end —
 * handshake, prompt with streaming updates, permission round-trip, malformed
 * JSON resilience, and process-exit handling.
 */

import assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import type { ChildProcess } from 'child_process';
import { AcpClient, ACP_ERROR, acpErrorCode, type AcpClientHandlers } from './acpClient';
import { makeTempDir } from '../testing/tempDir';

// ── Scripted agent ──────────────────────────────────────────────────────────
// A minimal ACP agent that responds to JSON-RPC requests from the client. It
// supports the handshake, session/new, and a session/prompt that streams a
// thought + message chunk, optionally requests a permission, then returns a
// PromptResponse. Behaviour is toggled via env vars set per test.
const AGENT_SCRIPT = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
function result(id, res) { send({ jsonrpc: '2.0', id, result: res }); }
function notify(method, params) { send({ jsonrpc: '2.0', method, params }); }

// Emit a malformed JSON line up front to prove the client survives it.
if (process.env.AGENT_EMIT_GARBAGE === '1') {
  process.stdout.write('this is not json\\n');
}

rl.on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (process.env.AGENT_RECORD && msg.method) {
    require('fs').appendFileSync(process.env.AGENT_RECORD, JSON.stringify({ method: msg.method, params: msg.params }) + '\\n');
  }
  if (msg.method === 'initialize') {
    const caps = process.env.AGENT_SUPPORT_RESUME === '1' ? { sessionCapabilities: { resume: {} } } : {};
    if (process.env.AGENT_AUTH === '1') caps.auth = { logout: {} };
    if (process.env.AGENT_IMAGES === '1') caps.promptCapabilities = { image: true };
    result(msg.id, {
      protocolVersion: 1,
      agentCapabilities: caps,
      authMethods: process.env.AGENT_AUTH === '1'
        ? [{ id: 'oauth-personal', name: 'Sign in with Google' }, { id: 'oauth-business', name: 'Sign in with Google Workspace' }]
        : [],
      agentInfo: { name: 'ScriptedAgent', version: '0.0.1' },
    });
  } else if (msg.method === 'authenticate') {
    if (msg.params.methodId === 'oauth-business') {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32800, message: 'Sign-in was cancelled' } });
    } else {
      result(msg.id, {});
    }
  } else if (msg.method === 'logout') {
    result(msg.id, {});
  } else if (msg.method === 'session/new' && process.env.AGENT_WRITE_ON_NEW === '1') {
    const write = await request('fs/write_text_file', { sessionId: 'ses_test_1', path: '/tmp/x.md', content: 'x' });
    const read = await request('fs/read_text_file', { sessionId: 'ses_test_1', path: '/tmp/x.md' });
    result(msg.id, { sessionId: 'ses_test_1', configOptions: [], _meta: { write, read } });
  } else if (msg.method === 'session/new') {
    result(msg.id, { sessionId: 'ses_test_1', configOptions: [] });
  } else if (msg.method === 'session/resume') {
    result(msg.id, {});
  } else if (msg.method === 'session/set_config_option') {
    result(msg.id, { configOptions: [] });
  } else if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking…' } } });
    if (process.env.AGENT_REQUEST_PERMISSION === '1') {
      const resp = await request('session/request_permission', {
        sessionId: sid,
        toolCall: { toolCallId: 't1', title: 'edit', status: 'pending' },
        options: [
          { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
        ],
      });
      notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'perm=' + JSON.stringify(resp.outcome) } } });
    } else {
      notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } } });
    }
    result(msg.id, { stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } });
  } else if (msg.method === 'session/cancel') {
    // Simulate OpenCode 1.15.13: method not found.
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: session/cancel' } });
  }
});

// Minimal client→agent request correlation for request_permission.
let nextId = 10000;
const pending = new Map();
function request(method, params) {
  return new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params });
  });
}
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined) && pending.has(msg.id)) {
    const resolve = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg.error ? { error: msg.error.code } : msg.result);
  }
});
`;

function writeAgentScript(): string {
  const file = path.join(makeTempDir('acp-test-'), 'agent.cjs');
  fs.writeFileSync(file, AGENT_SCRIPT, 'utf8');
  return file;
}

function noopHandlers(overrides: Partial<AcpClientHandlers> = {}): AcpClientHandlers {
  return {
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    sessionUpdate: () => {},
    readTextFile: async () => ({ content: '' }),
    writeTextFile: async () => ({}),
    ...overrides,
  };
}

async function run() {
  const agentScript = writeAgentScript();
  const nodeBin = process.execPath;

  // ── handshake + session + prompt round-trip with streaming updates ──
  {
    const updates: string[] = [];
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      handlers: noopHandlers({
        sessionUpdate: (params) => {
          const u = params.update as { sessionUpdate: string; content?: { text?: string } };
          updates.push(`${u.sessionUpdate}:${u.content?.text ?? ''}`);
        },
      }),
    });

    const init = await client.initialize();
    assert.strictEqual(init.protocolVersion, 1, 'handshake should negotiate protocol v1');

    const session = await client.newSession(os.tmpdir());
    assert.strictEqual(session.sessionId, 'ses_test_1', 'session id from agent');

    const result = await client.prompt(session.sessionId, 'hi');
    assert.strictEqual(result.stopReason, 'end_turn', 'prompt resolves with stop reason');
    assert.strictEqual(result.usage?.totalTokens, 7, 'usage echoed from agent');
    assert.ok(updates.includes('agent_thought_chunk:thinking…'), `streamed thought, got: ${updates}`);
    assert.ok(updates.includes('agent_message_chunk:Hello'), `streamed message, got: ${updates}`);

    client.dispose();
  }

  // ── permission request / response round-trip ──
  {
    let asked = false;
    const updates: string[] = [];
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_REQUEST_PERMISSION: '1' },
      handlers: noopHandlers({
        requestPermission: async (params) => {
          asked = true;
          assert.strictEqual(params.toolCall.title, 'edit', 'permission carries tool title');
          return { outcome: { outcome: 'selected', optionId: 'once' } };
        },
        sessionUpdate: (params) => {
          const u = params.update as { sessionUpdate: string; content?: { text?: string } };
          if (u.content?.text) updates.push(u.content.text);
        },
      }),
    });

    await client.initialize();
    const session = await client.newSession(os.tmpdir());
    await client.prompt(session.sessionId, 'edit a file');
    assert.ok(asked, 'requestPermission handler was invoked');
    assert.ok(
      updates.some((t) => t.includes('selected') && t.includes('once')),
      `agent received the selected outcome, got: ${updates}`,
    );
    client.dispose();
  }

  // ── session/resume is capability-gated by the initialize handshake ──
  {
    const unsupported = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      handlers: noopHandlers(),
    });
    await unsupported.initialize();
    assert.strictEqual(unsupported.supportsSessionResume(), false);
    await assert.rejects(
      unsupported.resumeSession('ses_existing', os.tmpdir()),
      /does not advertise session\/resume/,
    );
    unsupported.dispose();

    const supported = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_SUPPORT_RESUME: '1' },
      handlers: noopHandlers(),
    });
    await supported.initialize();
    assert.strictEqual(supported.supportsSessionResume(), true);
    await supported.resumeSession('ses_existing', os.tmpdir());
    supported.dispose();
  }

  // ── Sprint 192 (#1233): pictures are read from initialize and sent as image blocks ──
  {
    const record = path.join(os.tmpdir(), `acp-img-${process.pid}.jsonl`);
    try { fs.unlinkSync(record); } catch { /* none */ }
    const plain = new AcpClient({ command: nodeBin, args: [agentScript], cwd: os.tmpdir(), handlers: noopHandlers() });
    assert.strictEqual(plain.supportsImages(), undefined, 'unknown before initialize');
    await plain.initialize();
    assert.strictEqual(plain.supportsImages(), false, 'no promptCapabilities.image means no pictures');
    plain.dispose();

    const seeing = new AcpClient({
      command: nodeBin, args: [agentScript], cwd: os.tmpdir(),
      env: { ...process.env, AGENT_IMAGES: '1', AGENT_RECORD: record },
      handlers: noopHandlers(),
    });
    await seeing.initialize();
    assert.strictEqual(seeing.supportsImages(), true);
    const { sessionId } = await seeing.newSession(os.tmpdir());
    await seeing.prompt(sessionId, 'what does it say', [{ data: 'PIXELS', mimeType: 'image/png' }]);
    seeing.dispose();
    const sent = fs.readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.method === 'session/prompt');
    assert.deepStrictEqual(sent.params.prompt, [
      { type: 'image', data: 'PIXELS', mimeType: 'image/png' },
      { type: 'text', text: 'what does it say' },
    ], 'the picture goes as an image block before the text');
    fs.unlinkSync(record);
    console.log('✓ Sprint 192: pictures read from initialize and sent as image blocks');
  }

  // ── malformed JSON resilience: client survives a garbage line ──
  {
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_EMIT_GARBAGE: '1' },
      handlers: noopHandlers(),
    });
    const init = await client.initialize();
    assert.strictEqual(init.protocolVersion, 1, 'handshake succeeds despite a leading garbage line');
    client.dispose();
  }

  // ── process-exit handling: onExit fires on unexpected exit ──
  {
    let exitCode: number | null | undefined;
    const exited = new Promise<void>((resolve) => {
      const client = new AcpClient({
        command: nodeBin,
        // Exit immediately after init so the client sees an unexpected exit.
        args: ['-e', 'process.stdin.on("data", () => process.exit(3))'],
        cwd: os.tmpdir(),
        handlers: noopHandlers(),
        onExit: (code) => {
          exitCode = code;
          resolve();
        },
      });
      // Spawn directly (skip initialize handshake, which the stub can't answer).
      // initialize() spawns and sends the handshake request; the stub exits on
      // the first stdin chunk, triggering onExit.
      client.initialize().catch(() => { /* handshake will never resolve */ });
    });
    await Promise.race([
      exited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('onExit not fired')), 5000)),
    ]);
    assert.strictEqual(exitCode, 3, 'onExit reports the agent exit code');
  }

  // ── cancel falls back to killing the process (OpenCode -32601) ──
  {
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      handlers: noopHandlers(),
    });
    await client.initialize();
    const session = await client.newSession(os.tmpdir());
    assert.ok(client.isRunning(), 'agent running before cancel');
    await client.cancel(session.sessionId);
    // Sprint 100: OpenCode 1.18.4 implements session/cancel, so cancel no longer
    // kills the process. The subprocess is shared by every conversation, and
    // discarding a warm one would force a cold start on the next prompt.
    assert.ok(client.isRunning(), 'cancel must leave the shared process running');

    // ...but dispose() still must. Removing the kill from cancel() left nothing
    // asserting that teardown actually tears down; without this, a later edit
    // could drop it from dispose() too and no test would notice.
    client.dispose();
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!client.isRunning(), 'dispose() must kill the process');
  }

  // ── #619: on Windows dispose() stops `opencode acp`'s whole tree ──
  // kill() there ends the agent alone and leaves its MCP servers running. Windows is simulated: the taskkill
  // is recorded instead of run, and the stub agent is then stopped for real.
  {
    const client = new AcpClient({ command: nodeBin, args: [agentScript], cwd: os.tmpdir(), handlers: noopHandlers() });
    await client.initialize();
    const agent = (client as unknown as { process: ChildProcess }).process;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const childProcess = require('child_process') as { spawn: (...args: unknown[]) => unknown };
    const realSpawn = childProcess.spawn;
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const started: unknown[][] = [];
    childProcess.spawn = (...args: unknown[]) => { started.push(args); const taskkill: { on: () => unknown } = { on: () => taskkill }; return taskkill; };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      client.dispose();
    } finally {
      Object.defineProperty(process, 'platform', platform);
      childProcess.spawn = realSpawn;
    }
    agent.kill('SIGKILL');
    assert.deepStrictEqual(started.map((call) => [call[0], call[1]]), [['C:\\Windows\\System32\\taskkill.exe', ['/pid', String(agent.pid), '/T', '/F']]]);
    console.log(`  Windows dispose: ${started.map((call) => `${call[0]} ${(call[1] as string[]).join(' ')}`).join('; ')}`);
  }


  // ── Sprint 180 R4: OpenCode's handshake is unchanged (golden) ──
  // OpenCode's AcpManager passes no advertiseFs; it must still be offered both file calls, with the same
  // clientInfo as before Sprint 180. (PR 1 does not change how AcpManager spawns OpenCode.)
  {
    const record = path.join(makeTempDir('acp-record-'), 'calls.jsonl');
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_RECORD: record },
      handlers: noopHandlers(),
    });
    await client.initialize();
    client.dispose();
    const init = JSON.parse(fs.readFileSync(record, 'utf8').split('\n')[0]);
    assert.deepStrictEqual(init, {
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientInfo: { name: 'ritemark-native', version: '1.7.2' },
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
      },
    }, 'OpenCode initialize payload must not change');
  }

  // ── Sprint 180 R4: an agent offered no file calls sees none, and its calls are refused ──
  {
    const record = path.join(makeTempDir('acp-record-'), 'calls.jsonl');
    let handled = 0;
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_RECORD: record, AGENT_WRITE_ON_NEW: '1' },
      advertiseFs: { readTextFile: false, writeTextFile: false },
      handlers: noopHandlers({
        readTextFile: async () => { handled++; return { content: 'leak' }; },
        writeTextFile: async () => { handled++; return {}; },
      }),
    });
    await client.initialize();
    const session = await client.newSession(os.tmpdir());
    client.dispose();
    const init = JSON.parse(fs.readFileSync(record, 'utf8').split('\n')[0]);
    assert.deepStrictEqual(init.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false } });
    assert.deepStrictEqual(
      (session as { _meta?: unknown })._meta,
      { write: { error: -32601 }, read: { error: -32601 } },
      'file calls not offered are refused with method-not-found',
    );
    assert.strictEqual(handled, 0, 'a refused file call never reaches the handler');
  }

  // ── Sprint 180 R3: sign-in and sign-out through the agent ──
  {
    const record = path.join(makeTempDir('acp-record-'), 'calls.jsonl');
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_AUTH: '1', AGENT_RECORD: record },
      handlers: noopHandlers(),
    });
    const init = await client.initialize();
    assert.strictEqual(init.agentInfo?.name, 'ScriptedAgent', 'initialize returns the agent name for the version gate');
    assert.deepStrictEqual(client.getAuthMethods().map((m) => m.id), ['oauth-personal', 'oauth-business']);
    assert.strictEqual(client.supportsLogout(), true);

    await client.authenticate('oauth-personal');
    const cancelled = await client.authenticate('oauth-business').then(() => undefined, (error: unknown) => error);
    assert.strictEqual(acpErrorCode(cancelled), ACP_ERROR.authCancelled, 'a cancelled sign-in keeps its ACP code');
    await assert.rejects(client.authenticate('gemini-api-key'), /does not advertise the sign-in method/);

    assert.strictEqual(await client.logout(), true);
    client.dispose();
    assert.strictEqual(client.supportsLogout(), false, 'dispose clears the negotiated logout');
    assert.deepStrictEqual(client.getAuthMethods(), [], 'dispose clears the advertised sign-in methods');
    await assert.rejects(client.logout(), /not initialized/, 'a disposed client cannot claim to have no logout');
    const methods = fs.readFileSync(record, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.deepStrictEqual(
      methods.map((m) => m.method),
      ['initialize', 'authenticate', 'authenticate', 'logout'],
      'an unadvertised method is never sent',
    );
    assert.deepStrictEqual(methods[1].params, { methodId: 'oauth-personal' });
  }

  // ── Sprint 180 R3: before the agent runs, logout throws instead of answering "no logout" ──
  {
    const client = new AcpClient({ command: nodeBin, args: [agentScript], cwd: os.tmpdir(), handlers: noopHandlers() });
    await assert.rejects(client.logout(), /not initialized/);
  }

  // ── Sprint 180 R3: a crashed agent leaves no stale sign-in state behind ──
  {
    let onExit: () => void = () => {};
    const gone = new Promise<void>((resolve) => { onExit = resolve; });
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_AUTH: '1' },
      handlers: noopHandlers(),
      onExit: () => onExit(),
    });
    await client.initialize();
    assert.strictEqual(client.supportsLogout(), true);
    (client as unknown as { process: ChildProcess }).process.kill('SIGKILL');
    await gone;
    assert.strictEqual(client.supportsLogout(), false, 'logout capability ends with the process');
    assert.deepStrictEqual(client.getAuthMethods(), [], 'sign-in methods end with the process');
    await assert.rejects(client.logout(), /not initialized/);
  }

  // ── Sprint 180 R3: logout is not sent to an agent that did not advertise it ──
  {
    const record = path.join(makeTempDir('acp-record-'), 'calls.jsonl');
    const client = new AcpClient({
      command: nodeBin,
      args: [agentScript],
      cwd: os.tmpdir(),
      env: { ...process.env, AGENT_RECORD: record },
      handlers: noopHandlers(),
    });
    await client.initialize();
    assert.deepStrictEqual(client.getAuthMethods(), []);
    assert.strictEqual(await client.logout(), false, 'no logout capability: nothing to send');
    client.dispose();
    const methods = fs.readFileSync(record, 'utf8').trim().split('\n').map((line) => JSON.parse(line).method);
    assert.deepStrictEqual(methods, ['initialize']);
  }

  console.log('acpClient.test.ts: all tests passed');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
