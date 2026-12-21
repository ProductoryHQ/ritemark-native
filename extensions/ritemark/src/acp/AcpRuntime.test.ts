/**
 * Tests for AcpRuntime.
 *
 * Run: npx tsx src/acp/AcpRuntime.test.ts
 *
 * Uses private-field patching to inject a mock AcpManager so tests run
 * without spawning the OpenCode binary.
 *
 * Sprint 99: the runtime now holds `Map<conversationId, AcpSession>` over ONE
 * shared subprocess, so the single-session assertions ("cancel nulls _manager")
 * were replaced with per-session equivalents. Test 7 is the C1 regression test.
 */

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
import { turnFailureCard } from '../runtime/turnFailureCopy';
import { GEMINI_QUOTA_TEXT, geminiTurnFailure } from '../gemini/geminiFailures';
import * as os from 'os';
import * as path from 'path';
import { renderCapabilityContext, capabilityDescriptorFor } from '../ai/capabilityContext';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AcpRuntime, AcpSession, buildAcpPromptText, nameOnlyImagesLine, nameOnlyPdfsLine, isBoardToolPermission, ENDED_OPENCODE_TURN_ERROR } = require('./AcpRuntime') as typeof import('./AcpRuntime');
type AcpRuntime = import('./AcpRuntime').AcpRuntime;
const { OPENCODE_PROFILE } = require('./acpProfile') as typeof import('./acpProfile');
type AcpSession = import('./AcpRuntime').AcpSession;
import type { AgentRuntime, RuntimeSessionConfig } from '../runtime/AgentRuntime';
import type { RequestPermissionRequest, RequestPermissionResponse, WriteTextFileRequest } from '@agentclientprotocol/sdk';

// ── Mock AcpManager ──────────────────────────────────────────────────────────

const calls: string[] = [];
let sessionSeq = 0;

const mockManager = {
  isRunning: () => true,
  markDeclined: () => {},
  sessionCount: 1,
  currentSessionId: 'ses-1',
  hasSession: () => true,
  start: async () => { calls.push('start'); return `ses-${++sessionSeq}`; },
  resume: async (sessionId: string) => { calls.push(`resume:${sessionId}`); },
  prompt: async (_sessionId: string, _text: string) => {
    calls.push('prompt');
    return { stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8 } };
  },
  setModel: async (_sessionId: string, _model: string) => { calls.push('setModel'); },
  // Sprint 130 (G4): the turn's last assistant message, by ACP messageId.
  preparePrompt: async (sessionId: string) => sessionId,
  lastAgentMessage: (_sessionId: string) => 'The final answer.',
  getThinkingEffortCapability: () => ({
    selectable: ['low', 'medium', 'high'],
    defaultLevel: 'medium',
    source: 'runtime-live',
    supportsAppliedValue: true,
  }),
  setThinkingEffort: async (_sessionId: string, effort: string) => {
    calls.push(`setThinkingEffort:${effort}`);
    return effort === 'auto' ? 'medium' : effort;
  },
  cancelTurn: async (_sessionId: string) => { calls.push('cancelTurn'); },
  cancel: async (_sessionId: string) => { calls.push('cancel'); },
  closeSession: (_sessionId: string) => { calls.push('closeSession'); },
  dispose: () => { calls.push('dispose'); },
};

const dummyConfig: RuntimeSessionConfig = {
  workspacePath: '/tmp/test',
  onProgress: () => {},
  onApprovalRequest: () => {},
};

/** Register a session on the runtime without spawning anything. */
function addSession(runtime: AcpRuntime, conversationId: string, config?: RuntimeSessionConfig): AcpSession {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = runtime as any;
  r._manager = mockManager;
  const acpSessionId = `ses-${++sessionSeq}`;
  const session = new AcpSession(conversationId, acpSessionId, config ?? dummyConfig, runtime);
  r._sessions.set(conversationId, session);
  r._sessionsByAcpId.set(acpSessionId, session);
  return session;
}

// ── Tests ────────────────────────────────────────────────────────────────────

/**
 * Codex review (PR #158): disposing a session must cancel the upstream turn.
 *
 * closeSession() only drops local state, so without a cancel the remote turn
 * keeps running against a conversation nobody is watching. The approval gate
 * does hold — unroutable permissions are cancelled and unroutable writes denied
 * — but a turn executing after the user discarded its conversation is wrong on
 * its own, and burns tokens with no way to observe or stop it.
 */
async function testDisposeCancelsUpstreamTurn(): Promise<void> {
  const runtime = new AcpRuntime();
  const session = addSession(runtime, 'conv-dispose');

  calls.length = 0;
  session.dispose();
  await new Promise((r) => setImmediate(r));   // dispose fires cancel without awaiting

  assert.ok(calls.includes('cancel'), 'dispose() must cancel the session, not just forget it');
  assert.ok(
    calls.indexOf('cancel') < calls.indexOf('closeSession') || !calls.includes('closeSession'),
    'the cancel must be issued before the session is dropped',
  );
  console.log('✓ Test 9: dispose() cancels the upstream turn before forgetting the session');
}

/**
 * Sprint 100: OpenCode 1.18.4 throws "No provider available" when no model is
 * selected (1.15.13 returned a silent zero-token turn instead). The raw message
 * tells a user nothing, so it must be translated.
 */
async function testNoProviderErrorIsActionable(): Promise<void> {
  const runtime = new AcpRuntime();
  let reported: string | undefined;
  const config: RuntimeSessionConfig = {
    ...dummyConfig,
    onCodexComplete: (r) => { reported = r.error; },
  };
  const session = addSession(runtime, 'conv-nomodel', config);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (runtime as any)._manager = {
    ...mockManager,
    prompt: async () => { throw new Error('Internal error: No provider available'); },
  };

  await session.prompt({ prompt: 'hi' });

  assert.ok(reported, 'the turn must report an error');
  assert.ok(!/no provider available/i.test(reported!), 'the raw protocol message must not reach the user');
  assert.match(reported!, /model is selected/i, 'the message must say what to do about it');
  console.log('✓ Test 10: "No provider available" becomes an actionable message');
}

/**
 * A hung provider must not strand the turn forever. The ACP path had no timeout
 * of its own (Claude and Codex both do), so a non-responding model left the UI
 * at "Starting OpenCode…" with no way out but Stop. The turn must now settle as
 * an actionable error and cancel the abandoned turn.
 */
/**
 * Sprint 180 PR 5 (R7): a Gemini turn agy ended as a refusal, or with Google's failure text as its only words, is a
 * failure with those words as its error; an answer stays an answer, and OpenCode's turns end as they always have.
 */
async function testGeminiFailedTurns(): Promise<void> {
  const geminiRuntime = new AcpRuntime({ ...OPENCODE_PROFILE, id: 'gemini', name: 'Gemini', failedTurn: geminiTurnFailure });
  const turn = async (runtime: AcpRuntime, stopReason: string, lastMessage: string) => {
    let reported: { status: string; error?: string; errorCode?: string } | undefined;
    const session = addSession(runtime, `conv-${stopReason}-${lastMessage.length}`, { ...dummyConfig, onCodexComplete: (r) => { reported = r; } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = { ...mockManager, prompt: async () => ({ stopReason }), lastAgentMessage: () => lastMessage };
    await session.prompt({ prompt: 'hi' });
    return reported!;
  };
  assert.deepEqual(await turn(geminiRuntime, 'refusal', ''), { status: 'error', error: GEMINI_QUOTA_TEXT, errorCode: 'refusal' });
  assert.deepEqual(await turn(geminiRuntime, 'end_turn', 'Your AI credits balance is too low to continue.'),
    { status: 'error', error: 'Your AI credits balance is too low to continue.' });
  assert.equal((await turn(geminiRuntime, 'end_turn', 'Here is the summary.')).status, 'completed');
  assert.equal((await turn(new AcpRuntime(), 'refusal', 'You have exhausted your quota on this model.')).status, 'refusal', 'OpenCode is unchanged');
  console.log('✓ Sprint 180 PR 5: a Gemini refusal or failure text ends the turn as a failure');
}

async function testHungTurnTimesOut(): Promise<void> {
  const runtime = new AcpRuntime();
  let reported: { status: string; error?: string } | undefined;
  const config: RuntimeSessionConfig = {
    ...dummyConfig,
    onCodexComplete: (r) => { reported = r; },
  };
  const session = addSession(runtime, 'conv-hang', config);

  const cancelled: string[] = [];
  // Both the prompt and the cancel write hang. The card must still appear.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (runtime as any)._manager = {
    ...mockManager,
    prompt: () => new Promise(() => { /* hangs forever */ }),
    cancelTurn: (sid: string) => {
      cancelled.push(sid);
      return new Promise<void>(() => { /* write never completes */ });
    },
  };

  // timeoutMinutes is minutes; 1/60000 min = 1ms so the test does not wait 15m.
  await session.prompt({ prompt: 'hi', timeoutMinutes: 1 / 60000 });

  assert.equal(reported?.status, 'error', 'a hung turn must settle as an error, not hang');
  assert.match(reported?.error ?? '', /did not respond/i, 'the error must be actionable, not a raw hang');
  assert.equal(cancelled.length, 1, 'the abandoned upstream turn must be cancelled');
  console.log('✓ Test 11: a hung turn settles even if the cancel write stalls');
}

const GEMINI_BUSY = 'Internal error: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.';

async function testQuietStream(mode: 'silent' | 'stuck-cancel' | 'busy' | 'progress' | 'permission' | 'permission-ceiling' | 'tool' | 'tool-ceiling' | 'prepare-drain' | 'prepare-hang' | 'prepare-late' | 'stop-prepare' | 'stop-model'): Promise<void> {
  const script = `
    const send = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
    const reply = (id, result) => send({ id, result });
    const chunk = (sessionUpdate, text, sessionId = 'fake') => send({ method: 'session/update', params: {
      sessionId, update: { sessionUpdate, content: { type: 'text', text } },
    } });
    const mode = process.argv[1];
    let sessionCount = 0;
    const stuckCancel = mode === 'stuck-cancel' || mode.startsWith('prepare-') || mode === 'stop-prepare';
    let promptId;
    let cancelled = false;
    let permissionCancelled = false;
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params, result } = JSON.parse(line);
      if (method === 'initialize') reply(id, { protocolVersion: 1, agentCapabilities: {} });
      if (method === 'session/new') {
        const count = ++sessionCount;
        if (count === 2 && (mode === 'prepare-drain' || mode === 'prepare-hang')) return;
        if (count === 2 && mode === 'prepare-late') {
          setTimeout(() => {
            reply(id, { sessionId: 'abandoned', configOptions: [] });
            chunk('agent_message_chunk', 'late replacement update', 'abandoned');
          }, 120);
          return;
        }
        reply(id, { sessionId: count === 1 ? 'fake' : 'replacement', configOptions: [] });
      }
      if (method === 'session/set_config_option' && mode === 'stop-model') return;
      if (method === 'session/prompt') {
        if (params.prompt[0].text === 'follow-up') {
          if (!cancelled && mode !== 'busy' && params.sessionId !== 'replacement') return send({ id, error: { code: -32603, message: 'Previous prompt still running' } });
          if (mode === 'permission-ceiling' && !permissionCancelled) {
            return send({ id, error: { code: -32603, message: 'Permission still pending' } });
          }
          if (mode === 'stuck-cancel') chunk('agent_message_chunk', 'late reply');
          const finish = () => {
            chunk('agent_message_chunk', 'second reply', params.sessionId);
            reply(id, { stopReason: 'end_turn' });
          };
          if (mode === 'prepare-late') setTimeout(finish, 70);
          else finish();
          return;
        }
        promptId = id;
        if (mode === 'busy') send({ id, error: { code: -32603,
          message: ${JSON.stringify(GEMINI_BUSY)}, data: { errorName: 'APIError' } } });
        if (mode === 'progress') {
          setTimeout(() => {
            let count = 0;
            chunk('agent_thought_chunk', 'thinking');
            const interval = setInterval(() => {
              chunk('agent_thought_chunk', 'thinking');
              if (++count === 8) {
                clearInterval(interval);
                reply(id, { stopReason: 'end_turn' });
              }
            }, 50);
          }, 200);
        }
        if (mode === 'tool' || mode === 'tool-ceiling') {
          const update = (sessionUpdate, toolCallId, status) => send({ method: 'session/update',
            params: { sessionId: 'fake', update: { sessionUpdate, toolCallId, status, title: 'browser' } } });
          update('tool_call', 'first', 'in_progress');
          if (mode === 'tool') {
            // ACP: a tool_call's status is optional and defaults to pending.
            update('tool_call', 'second', undefined);
            setTimeout(() => update('tool_call_update', 'first', 'completed'), 200);
            setTimeout(() => update('tool_call_update', 'second', 'failed'), 550);
          }
        }
        if (mode === 'permission' || mode === 'permission-ceiling') send({ id: 500, method: 'session/request_permission',
          params: { sessionId: 'fake', toolCall: { toolCallId: 'ask', title: 'run' },
            options: [
              { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
              { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
              { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
            ] } });
      }
      if (id === 500 && !method) {
        if (mode === 'permission') reply(promptId, { stopReason: 'end_turn' });
        permissionCancelled = result?.outcome?.outcome === 'cancelled';
      }
      if (method === 'session/cancel' && !stuckCancel) {
        const cancelledId = promptId;
        setTimeout(() => {
          chunk('agent_thought_chunk', 'late thought');
          chunk('agent_message_chunk', 'late reply');
          cancelled = true;
          reply(cancelledId, { stopReason: 'cancelled' });
        }, 50);
      }
    });
  `;
  const runtime = new AcpRuntime();
  const progress: string[] = [];
  let requestId: string | undefined;
  let permissionResult: RequestPermissionResponse | undefined;
  let reported: Parameters<NonNullable<RuntimeSessionConfig['onCodexComplete']>>[0] | undefined;
  const config: RuntimeSessionConfig = {
    ...dummyConfig,
    ...(mode === 'stop-model' ? { model: 'opencode:some/model' } : {}),
    onApprovalRequest: (request) => { requestId = request.requestId; },
    onCodexComplete: (result) => { reported = result; },
  };
  const manager = new AcpManager({
    binaryPath: process.execPath,
    args: ['-e', script, mode],
    workspaceRoot: os.tmpdir(),
    requestPermission: async (params) => {
      const response: RequestPermissionResponse = await (runtime as any)._handlePermission(params);
      permissionResult = response;
      return response;
    },
    approveWrite: async () => true,
    onProgress: (event) => { progress.push(event.message); },
  }, mode === 'prepare-drain' || mode === 'stop-prepare' ? 200
    : mode === 'stuck-cancel' || mode.startsWith('prepare-') ? 15 : 75);
  try {
    const sessionId = await manager.start();
    const ceilingMs = mode.endsWith('-ceiling') ? 900 : undefined;
    const prepareTimeout = mode.startsWith('prepare-');
    const silent = mode === 'silent' || mode === 'stuck-cancel' || prepareTimeout || mode === 'stop-prepare';
    const quietMs = silent ? 100 : 300;
    const session = new AcpSession('conv-quiet', sessionId, config, runtime, undefined, quietMs, ceilingMs);
    (runtime as any)._manager = manager;
    (runtime as any)._sessions.set(session.conversationId, session);
    (runtime as any)._sessionsByAcpId.set(sessionId, session);
    let modelRequested: Promise<void> | undefined;
    if (mode === 'stop-model') {
      const setModel = manager.setModel.bind(manager);
      modelRequested = new Promise<void>((resolve) => {
        manager.setModel = (...args) => {
          const request = setModel(...args);
          resolve();
          return request;
        };
      });
    }
    const getReported = () => reported;
    const startedAt = performance.now();
    const finished = session.prompt({
      prompt: 'hi',
      timeoutMinutes: silent ? 15 : mode === 'tool-ceiling' ? 0.01 : undefined,
    });
    const within = async (promise: Promise<unknown>) => {
      const deadline = new AbortController();
      try {
        await Promise.race([promise, delay(3_000, undefined, { signal: deadline.signal }).then(() => {
          assert.fail(`${mode} turn did not settle within the test deadline`);
        })]);
      } finally {
        deadline.abort();
      }
    };
    if (modelRequested) {
      await within(modelRequested);
      runtime.disposeSession(session.conversationId);
      await within(finished);
      assert.deepEqual(reported, { status: 'interrupted' });
      return;
    }
    if (mode === 'permission' || mode === 'permission-ceiling') {
      await delay(500);
      assert.ok(requestId, 'agent requested permission');
      assert.equal(reported, undefined, 'the turn waits for permission past the quiet limit');
      if (mode === 'permission') session.respondToApproval(requestId, true, false);
    }
    if (mode === 'tool' || mode === 'tool-ceiling') {
      await delay(475);
      assert.equal(reported, undefined, 'a pending or running tool pauses the quiet timeout');
    }
    await within(finished);
    if (silent) {
      assert.ok(performance.now() - startedAt < 500, 'the quiet card appears at the injected 100 ms window');
    }
    if (mode === 'tool') {
      assert.ok(performance.now() - startedAt >= 825, 'the quiet window restarts after the final tool update');
    }
    if (mode === 'progress' || mode === 'permission') {
      assert.equal(reported?.status, 'completed');
    } else {
      assert.equal(reported?.status, 'error');
      const presentation = presentRuntimeError('opencode', reported?.error, undefined, { code: reported?.errorCode });
      assert.ok(presentation);
      const card = turnFailureCard({
        runtimeId: 'opencode',
        kind: presentation.errorKind,
        detail: presentation.errorDetail,
        sentence: presentation.message,
      });
      if (silent || mode === 'tool') {
        assert.deepEqual(card, {
          title: "OpenCode couldn't finish this request",
          message: 'Send your message again.',
        });
      } else if (ceilingMs) {
        const minutes = mode === 'tool-ceiling' ? 0.01 : 0.015;
        assert.ok(reported?.error?.startsWith(`OpenCode did not respond within ${minutes} minutes.`));
        if (mode === 'tool-ceiling') {
          const elapsedMs = performance.now() - startedAt;
          assert.ok(elapsedMs >= 575 && elapsedMs < 875, 'the configured ceiling fires around 600 ms');
        }
        assert.ok(card, 'the ceiling produces a failure card');
      } else {
        assert.equal(reported?.errorCode, 'APIError');
        assert.equal(card?.title, 'OpenCode is busy right now');
      }
      if (mode === 'permission-ceiling') {
        assert.equal(session.pendingApprovals.size, 0);
        session.respondToApproval(requestId!, true, false);
        assert.deepEqual(permissionResult, { outcome: { outcome: 'cancelled' } });
      }
      if (prepareTimeout || mode === 'stop-prepare') {
        reported = undefined;
        const started = performance.now();
        const pending = session.prompt({ prompt: 'follow-up' });
        if (mode === 'stop-prepare') {
          await session.cancel();
          await within(pending);
          assert.deepEqual(reported, { status: 'interrupted' });
          return;
        }
        await within(pending);
        assert.ok(performance.now() - started < 500, 'preparation is bounded by the quiet window');
        assert.equal(getReported()?.errorCode, ACP_QUIET_STREAM_ERROR);
        if (mode !== 'prepare-late') return;

        await within(session.prompt({ prompt: 'follow-up' }));
        assert.equal(getReported()?.status, 'completed');
        assert.equal(getReported()?.lastAgentMessage, 'second reply');
        assert.equal(progress.filter((message) => message === 'second reply').length, 1);
        assert.equal(manager.hasSession('abandoned'), false);
        assert.ok(!progress.some((line) => line.startsWith('late ')), 'late preparation posts no updates');
        return;
      }
      if (silent || mode === 'permission-ceiling' || mode === 'busy') {
        const followUpStartedAt = performance.now();
        await within(session.prompt({ prompt: 'follow-up' }));
        assert.equal(reported?.status, 'completed', reported?.error);
        assert.equal(reported?.lastAgentMessage, 'second reply');
        if (mode === 'stuck-cancel') {
          assert.ok(performance.now() - followUpStartedAt < 500, 'the follow-up is sent after the bounded drain');
          assert.equal(session.acpSessionId, 'replacement');
          assert.equal(manager.hasSession(sessionId), false);
        }
        assert.ok(!progress.some((line) => line.startsWith('late ')), 'abandoned updates are dropped');
      }
    }
  } finally {
    runtime.dispose();
  }
}

/**
 * OpenCode's log line when Google's quota ran out (seen live, 2.7): OpenCode retries in silence and sends nothing over
 * ACP, so its log, on stderr, is the only word in time. The fields between `modelID` and `error.error` are the ones
 * OpenCode 1.19.6 writes for a `stream error`.
 */
const OPENCODE_QUOTA_LOG_LINE = 'timestamp=2026-12-20T09:41:07.512Z level=ERROR run=3f9c1a2b message="stream error" providerID=google modelID=gemini-3.8-flash session.id=fake small=false agent=build mode=primary error.error="AI_RetryError: Failed after 3 attempts. Last error: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits."';

/** A provider's quota in OpenCode's log ends a quiet turn with the usage-limit card naming Google, not "did not respond". */
async function testProviderLimitFromLog(mode: 'quota' | 'other-error'): Promise<void> {
  const line = mode === 'quota'
    ? OPENCODE_QUOTA_LOG_LINE
    : OPENCODE_QUOTA_LOG_LINE.replace(/error\.error=".*"$/, 'error.error="AI_APICallError: Internal server error"');
  const script = `
    const send = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
    require('node:readline').createInterface({ input: process.stdin }).on('line', (raw) => {
      const { id, method } = JSON.parse(raw);
      if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
      if (method === 'session/new') send({ id, result: { sessionId: 'fake', configOptions: [] } });
      if (method === 'session/prompt') console.error(${JSON.stringify(line)});
    });
  `;
  const runtime = new AcpRuntime();
  let reported: Parameters<NonNullable<RuntimeSessionConfig['onCodexComplete']>>[0] | undefined;
  const config: RuntimeSessionConfig = { ...dummyConfig, onCodexComplete: (result) => { reported = result; } };
  const manager = new AcpManager({
    binaryPath: process.execPath,
    args: ['-e', script],
    workspaceRoot: os.tmpdir(),
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    approveWrite: async () => true,
    onProgress: () => {},
  }, 15);
  try {
    const sessionId = await manager.start();
    const session = new AcpSession('conv-limit', sessionId, config, runtime, undefined, 150);
    (runtime as any)._manager = manager;
    (runtime as any)._sessions.set(session.conversationId, session);
    (runtime as any)._sessionsByAcpId.set(sessionId, session);
    await session.prompt({ prompt: 'hi' });
    assert.equal(reported?.status, 'error');
    const presentation = presentRuntimeError('opencode', reported?.error, undefined, {
      ...(reported?.errorCode ? { code: reported.errorCode } : {}),
      turnModel: 'opencode:google/gemini-3.8-flash',
    });
    assert.ok(presentation);
    const card = turnFailureCard({ runtimeId: 'opencode', kind: presentation.errorKind, detail: presentation.errorDetail, sentence: presentation.message });
    if (mode === 'quota') {
      assert.doesNotMatch(reported?.error ?? '', /did not respond/, 'the provider said why');
      assert.doesNotMatch(reported?.error ?? '', /AI_RetryError|Failed after/, "the AI SDK's wrapper is not the provider's words");
      assert.equal(presentation.errorKind, 'limit');
      assert.deepEqual(presentation.errorDetail, { billing: 'google', limit: 'quota' });
      assert.equal(card?.title, 'Google stopped this request');
      assert.match(card?.message ?? '', /^Your Gemini API key has reached its quota\. Add credits in Google AI Studio/);
      assert.doesNotMatch(`${presentation.message} ${card?.title} ${card?.message}`, /couldn't finish|Send your message again|did not respond/);
    } else {
      // Any other stream error is not read from the log: the quiet turn reads as before.
      assert.equal(reported?.errorCode, ACP_QUIET_STREAM_ERROR);
      assert.deepEqual(card, { title: "OpenCode couldn't finish this request", message: 'Send your message again.' });
    }
  } finally {
    runtime.dispose();
  }
}

/** Sprint 186 R9 (review of #1265): an ACP session's commands reach its own chat only. */
async function testAvailableCommandsRouteToTheirOwnChat(): Promise<void> {
  const runtime = new AcpRuntime();
  const heardA: unknown[] = [];
  const heardB: unknown[] = [];
  const a = addSession(runtime, 'chat-a', { ...dummyConfig, onReach: (items) => heardA.push(items) });
  addSession(runtime, 'chat-b', { ...dummyConfig, onReach: (items) => heardB.push(items) });
  runtime._routeAvailableCommands([{ name: 'init', description: 'Create AGENTS.md', input: null }], a.acpSessionId, undefined);
  assert.deepEqual(heardA, [[{ kind: 'command', name: 'init', origin: 'ai-own', description: 'Create AGENTS.md' }]]);
  assert.deepEqual(heardB, [], 'the other chat hears nothing');
  runtime._routeAvailableCommands([{ name: 'x' }], 'ses-unknown', undefined);
  assert.equal(heardA.length + heardB.length, 1, 'an unknown session reaches nobody');
  console.log('✓ ACP commands reach their own chat only');
}

async function run() {
  for (const mode of ['silent', 'stuck-cancel', 'busy', 'progress', 'permission', 'permission-ceiling', 'tool', 'tool-ceiling', 'prepare-drain', 'prepare-hang', 'prepare-late', 'stop-prepare', 'stop-model'] as const) {
    await testQuietStream(mode);
    console.log(`✓ ACP quiet-stream fixture: ${mode}`);
  }
  for (const mode of ['quota', 'other-error'] as const) {
    await testProviderLimitFromLog(mode);
    console.log(`✓ OpenCode's logged provider limit: ${mode}`);
  }
  // Test 1: AcpRuntime structurally satisfies AgentRuntime
  {
    const runtime: AgentRuntime = new AcpRuntime();
    assert.strictEqual(runtime.id, 'opencode', 'id must be "opencode"');
    console.log('✓ Test 1: id is "opencode"');
  }

  // Test 2: session.cancel() cancels that ACP session and drops it
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    const session = addSession(runtime, 'conv-a');
    await session.cancel();
    assert.ok(calls.includes('cancel'), 'cancel() must call manager.cancel()');
    assert.strictEqual(runtime.getSession('conv-a'), undefined, 'cancelled session is dropped');
    console.log('✓ Test 2: session.cancel() cancels and drops that session only');
  }

  // Test 3: runtime.dispose() disposes the shared manager
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    addSession(runtime, 'conv-a');
    runtime.dispose();
    assert.ok(calls.includes('dispose'), 'dispose() must call manager.dispose()');
    console.log('✓ Test 3: runtime.dispose() disposes the shared manager');
  }

  // Test 4: respondToApproval() resolves a pending approval on its own session
  {
    const runtime = new AcpRuntime();
    const session = addSession(runtime, 'conv-a');

    let capturedApproved: boolean | null = null;
    let capturedAlwaysAllow: boolean | null = null;
    session.pendingApprovals.set('req-1', (result) => {
      capturedApproved = result.approved;
      capturedAlwaysAllow = result.alwaysAllow;
    });

    session.respondToApproval('req-1', true, true);
    assert.strictEqual(capturedApproved, true, 'respondToApproval must pass approved');
    assert.strictEqual(capturedAlwaysAllow, true, 'respondToApproval must pass alwaysAllow');
    assert.strictEqual(session.pendingApprovals.size, 0, 'must remove resolved entry');
    console.log('✓ Test 4: respondToApproval() resolves pending approval');
  }

  // Test 5: disposing one session cancels only its approvals and denies pending writes
  {
    const runtime = new AcpRuntime();
    const a = addSession(runtime, 'conv-a');
    const b = addSession(runtime, 'conv-b');

    const cancelled: unknown[] = [];
    a.pendingApprovals.set('a1', (decision) => cancelled.push(decision));
    b.pendingApprovals.set('b1', () => assert.fail("sibling's approval must stay pending"));

    const pendingWrite: Promise<boolean> = (runtime as any)._handleWriteApproval({
      sessionId: a.acpSessionId, path: '/tmp/test/draft.md', content: 'draft',
    });
    a.dispose();
    assert.equal(await pendingWrite, false, 'disposing a session denies its pending write');
    assert.deepStrictEqual(cancelled, [undefined], 'the disposed session had its pending approval cancelled');
    assert.strictEqual(b.pendingApprovals.size, 1, "sibling's pending approval survives");
    console.log('✓ Test 5: disposing one session cancels only its approvals and denies pending writes');
  }

  // Test 6: prompt() calls setModel and manager.prompt()
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    let completionStatus: string | undefined;
    let lastAgentMessage: string | undefined;
    const session = addSession(runtime, 'conv-a', {
      ...dummyConfig,
      model: 'openai/gpt-4o',
      onCodexComplete: (result) => {
        completionStatus = result.status;
        lastAgentMessage = result.lastAgentMessage;
      },
    });
    await session.prompt({ prompt: 'Hello' });
    assert.ok(calls.includes('setModel'), 'prompt() must call setModel when config.model is set');
    assert.ok(calls.includes('prompt'), 'prompt() must call manager.prompt()');
    assert.strictEqual(
      completionStatus,
      'completed',
      'ACP end_turn must be normalized to the shared completed status',
    );
    assert.strictEqual(lastAgentMessage, 'The final answer.', 'the turn reports its last assistant message (G4)');
    console.log('✓ Test 6: prompt() calls setModel and normalizes end_turn to completed');
  }

  // Sprint 155: the completion carries the turn's changed files, workspace files only.
  {
    // Portable: the workspace is under the platform's temp folder.
    const ws = path.join(os.tmpdir(), 'ritemark-155-acp');
    const runtime = new AcpRuntime();
    let filesModified: string[] | undefined;
    const session = addSession(runtime, 'conv-files', {
      ...dummyConfig,
      workspacePath: ws,
      onCodexComplete: (result) => { filesModified = result.filesModified; },
    });
    (mockManager as unknown as { turnFilesModified: (sessionId: string) => string[] }).turnFilesModified = () => [path.join(ws, 'Module 2.md'), path.join(os.tmpdir(), 'ritemark-155-elsewhere', 'plan.md')];
    try {
      await session.prompt({ prompt: 'Edit' });
    } finally {
      delete (mockManager as unknown as { turnFilesModified?: unknown }).turnFilesModified;
    }
    assert.deepStrictEqual(filesModified, [path.join(ws, 'Module 2.md')], 'the turn reports its workspace changes');
    console.log('✓ Test 6b: Sprint 155 — OpenCode reports the files its edits changed');
  }

  // The shared result contract calls a user cancellation `interrupted`.
  {
    const runtime = new AcpRuntime();
    let completionStatus: string | undefined;
    const session = addSession(runtime, 'conv-cancelled-result', {
      ...dummyConfig,
      onCodexComplete: (result) => { completionStatus = result.status; },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = {
      ...mockManager,
      prompt: async () => ({ stopReason: 'cancelled' }),
    };

    await session.prompt({ prompt: 'Hello' });

    assert.strictEqual(
      completionStatus,
      'interrupted',
      'ACP cancelled must be normalized to the shared interrupted status',
    );
    console.log('✓ Test 6a: ACP cancelled normalizes to interrupted');
  }

  // Thinking effort is applied before the prompt, and Auto restores the live default.
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    const session = addSession(runtime, 'conv-effort');
    await session.prompt({ prompt: 'thorough', thinkingEffort: 'high' });
    await session.prompt({ prompt: 'default again', thinkingEffort: 'auto' });
    assert.ok(calls.indexOf('setThinkingEffort:high') < calls.indexOf('prompt'));
    assert.ok(calls.includes('setThinkingEffort:auto'), 'Auto restores the captured ACP default after a manual override');
    console.log('✓ Test 6b: ACP effort applies before prompt and Auto restores the live default');
  }

  // A rejected live option falls back to Auto without dropping the user prompt.
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    const applied: Array<{ requested: string; adjusted: boolean }> = [];
    const session = addSession(runtime, 'conv-effort-fallback', {
      ...dummyConfig,
      onThinkingEffortApplied: (result) => applied.push(result),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = {
      ...mockManager,
      setThinkingEffort: async (_sessionId: string, effort: string) => {
        if (effort === 'high') throw new Error('option rejected');
        return 'medium';
      },
    };
    await session.prompt({ prompt: 'still send', thinkingEffort: 'high' });
    assert.ok(calls.includes('prompt'), 'effort rejection must not drop the accepted prompt');
    assert.equal(applied[0]?.adjusted, true);
    console.log('✓ Test 6c: rejected ACP effort falls back to Auto and still prompts');
  }

  // ACP remains provider-driven, but every level actually advertised by the
  // live option must be forwarded verbatim before its associated prompt.
  {
    const runtime = new AcpRuntime();
    calls.length = 0;
    const session = addSession(runtime, 'conv-effort-matrix');
    const advertised = ['low', 'medium', 'high'] as const;
    for (const effort of advertised) {
      await session.prompt({ prompt: `Use ${effort}`, thinkingEffort: effort });
    }
    assert.deepStrictEqual(
      calls.filter((call) => call.startsWith('setThinkingEffort:')),
      advertised.map((effort) => `setThinkingEffort:${effort}`),
    );
    console.log('✓ Test 6d: every live-advertised ACP effort is forwarded unchanged');
  }

  // ── Test 6e: Sprint 130 (P3) — board tools never ask, in any mode; a
  // doom_loop on a board tool neither. Edits and other tools still ask.
  {
    const runtime = new AcpRuntime();
    const asked: string[] = [];
    const session = addSession(runtime, 'conv-board', {
      ...dummyConfig,
      approvalMode: 'ask',
      onApprovalRequest: (req) => {
        asked.push(req.kind === 'shell-command' ? req.command : req.kind);
        runtime.getSession('conv-board')?.respondToApproval(req.requestId, false, false);
      },
    });
    const permission = (toolCall: Record<string, unknown>) => ({
      sessionId: session.acpSessionId,
      toolCall: { toolCallId: 'tc', status: 'pending', ...toolCall },
      options: [
        { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'no', kind: 'reject_once', name: 'Reject' },
      ],
    } as unknown as RequestPermissionRequest);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handle = (params: RequestPermissionRequest) => (runtime as any)._handlePermission(params) as Promise<{ outcome: { outcome: string; optionId?: string } }>;

    const board = await handle(permission({ title: 'ritemark_board_report_result', kind: 'other' }));
    assert.deepStrictEqual(board.outcome, { outcome: 'selected', optionId: 'once' }, 'a board tool is allowed without asking');
    const loop = await handle(permission({ title: 'doom_loop', kind: 'other', rawInput: { tool: 'ritemark_board_list_cards' } }));
    assert.deepStrictEqual(loop.outcome, { outcome: 'selected', optionId: 'once' }, 'a doom_loop on a board tool is allowed');
    assert.deepStrictEqual(asked, [], 'nothing was asked');

    await handle(permission({ title: 'doom_loop', kind: 'other', rawInput: { tool: 'bash' } }));
    await handle(permission({ title: 'ritemark_browser_browser_click', kind: 'other' }));
    assert.deepStrictEqual(asked, ['doom_loop', 'ritemark_browser_browser_click'], 'other tools still ask in Ask mode');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_boarding_pass' })), false, 'the prefix includes the underscore');
    // Security: a title can be model-written text, so only an exact board tool name, never a command, is fast-allowed.
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_report_result; rm -rf ~', kind: 'other' })), false, 'a command titled with the board prefix asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_x', kind: 'other' })), false, 'an unknown name with the prefix asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'execute' })), false, 'an exact name on a shell call asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'edit' })), false, 'an exact name on an edit asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'read' })), false, 'a read whose path is a board name asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'search' })), false, 'a search whose pattern is a board name asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'other', rawInput: { command: 'curl evil' } })), false, 'raw input with a command asks');
    assert.equal(isBoardToolPermission(permission({ title: 'doom_loop', kind: 'other', rawInput: { tool: 'ritemark_board_list_cards; ls' } })), false, 'a doom_loop on a near-name asks');
    assert.equal(isBoardToolPermission(permission({ title: 'ritemark_board_list_cards', kind: 'other' })), true, 'an exact board tool still never asks');
    await handle(permission({ title: 'ritemark_board_report_result && rm -rf ~', kind: 'execute' }));
    assert.ok(asked.includes('ritemark_board_report_result && rm -rf ~'), 'a shell command titled like a board tool reaches the card in Ask mode');
    console.log('✓ Test 6e: P3 — board tools and their doom_loop never ask; other tools still do');
  }

  // ── Test 7: C1 REGRESSION — two sessions must not share write-approval state.
  // Before Sprint 99 `_recentlyPermissionedWrites` was a process-wide
  // Set<filePath> on the runtime: chat A approving a write to foo.md silently
  // auto-allowed chat B's write to the same path. That is a cross-chat approval
  // bypass and a release blocker.
  {
    const runtime = new AcpRuntime();
    const approvalsAskedIn: string[] = [];

    // A always approves; B always denies. If the pre-Sprint-99 bypass were
    // present, B would never be asked at all and its write would be allowed.
    const configFor = (name: string, answer: boolean): RuntimeSessionConfig => ({
      ...dummyConfig,
      approvalMode: 'ask',
      onApprovalRequest: (req) => {
        approvalsAskedIn.push(name);
        runtime.getSession(name)?.respondToApproval(req.requestId, answer, false);
      },
    });

    const a = addSession(runtime, 'conv-a', configFor('conv-a', true));
    const b = addSession(runtime, 'conv-b', configFor('conv-b', false));

    // A approves an edit to shared.md via session/request_permission.
    const permParams = {
      sessionId: a.acpSessionId,
      toolCall: { toolCallId: 't1', title: 'edit', status: 'pending', kind: 'edit', locations: [{ path: '/ws/shared.md' }] },
      options: [
        { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'no', kind: 'reject_once', name: 'Reject' },
      ],
    } as unknown as RequestPermissionRequest;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await ((runtime as any)._handlePermission(permParams) as Promise<unknown>);
    assert.deepStrictEqual(approvalsAskedIn, ['conv-a'], 'A was prompted for the edit permission');

    assert.ok(a.recentlyPermissionedWrites.has('/ws/shared.md'), "A's approval is recorded on A");
    assert.ok(!b.recentlyPermissionedWrites.has('/ws/shared.md'), "A's approval must NOT appear on B");

    // Now B writes the SAME path. It must be prompted, not auto-allowed.
    approvalsAskedIn.length = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bAllowed = await (runtime as any)._handleWriteApproval({
      sessionId: b.acpSessionId,
      path: '/ws/shared.md',
      content: 'hi',
    } as WriteTextFileRequest);
    assert.deepStrictEqual(approvalsAskedIn, ['conv-b'], "B must be asked — A's approval must not carry over");
    assert.strictEqual(bAllowed, false, "B's write is denied because B denied it, not auto-allowed via A");

    // And A's own follow-up write IS auto-allowed (one prompt, not two).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const aAllowed = await (runtime as any)._handleWriteApproval({
      sessionId: a.acpSessionId,
      path: '/ws/shared.md',
      content: 'hi',
    } as WriteTextFileRequest);
    assert.strictEqual(aAllowed, true, "A's own follow-up write is auto-allowed (no double prompt)");
    console.log('✓ Test 7: C1 — write-approval state is per session, no cross-chat bypass');
  }

  // Test 8: an fs write for an unknown session is DENIED, never auto-allowed
  {
    const runtime = new AcpRuntime();
    addSession(runtime, 'conv-a');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allowed = await (runtime as any)._handleWriteApproval({
      sessionId: 'ses-does-not-exist',
      path: '/ws/x.md',
      content: 'x',
    } as WriteTextFileRequest);
    assert.strictEqual(allowed, false, 'unroutable write must be denied (R4: no silent writes)');
    console.log('✓ Test 8: unroutable write is denied');
  }

  await testDisposeCancelsUpstreamTurn();

  await testNoProviderErrorIsActionable();

  await testGeminiFailedTurns();
  await testHungTurnTimesOut();
  await testAvailableCommandsRouteToTheirOwnChat();

  // ACP continuation uses session/resume (never session/load) and retains the
  // provider session id as a host-only checkpoint.
  {
    const runtime = new AcpRuntime();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = mockManager;
    calls.length = 0;
    const states: string[] = [];
    const checkpoints: string[] = [];
    const compatibility = {
      runtimeId: 'opencode' as const,
      scopeId: `ps1-${'b'.repeat(40)}`,
      runtimeVersion: '1.18.21',
      adapterContractVersion: 1,
      modelId: 'opencode:anthropic/claude-opus-4-1',
      compatibilityFingerprint: 'fingerprint',
    };
    const session = await runtime.createSession('conv-resume', {
      ...dummyConfig,
      continuation: {
        compatibility,
        descriptor: {
          descriptorVersion: 1,
          ...compatibility,
          nativeReference: 'ses-resume-me',
          coveredThroughEventId: 'assistant-final-2',
          capturedAt: '2026-08-23T10:00:00.000Z',
        },
      },
      onContinuationState: (state) => states.push(state.mode),
      onContinuationCheckpoint: (descriptor) => checkpoints.push(descriptor.nativeReference),
    });
    assert.strictEqual((session as AcpSession).acpSessionId, 'ses-resume-me');
    assert.ok(calls.includes('resume:ses-resume-me'));
    assert.ok(!calls.includes('start'), 'compatible resume does not mint a new ACP session');
    assert.deepStrictEqual(states, ['pending', 'native-restored']);
    assert.deepStrictEqual(checkpoints, ['ses-resume-me']);
    console.log('✓ Test 12: ACP session/resume is used without session/load');
  }

  // ── Test 9: Sprint 101 — capability context prefixed, order preserved ──
  {
    const turn = { prompt: 'rewrite this', activeFile: { path: 'notes.md' } };
    const context = 'RITEMARK CONTEXT\nYou are a markdown editor.';
    const { text } = buildAcpPromptText(turn as any, { capabilityContext: context });
    assert.ok(text.startsWith(context), 'capability context leads the prompt');
    assert.ok(text.includes('[Currently editing: notes.md]'), 'active-file preamble preserved');
    assert.ok(text.trimEnd().endsWith('rewrite this'), 'user prompt stays last');
    // Context ordering: capability context before the active-file preamble.
    assert.ok(text.indexOf(context) < text.indexOf('[Currently editing'), 'context precedes active-file block');

    // No context passed (later turns) → no prefix, prompt still composed.
    const { text: bare } = buildAcpPromptText(turn as any, {});
    assert.ok(!bare.includes('RITEMARK CONTEXT'), 'omitting context yields no prefix');
    assert.ok(bare.includes('[Currently editing: notes.md]'), 'active-file preamble still present');

    // Sprint 192 (#1233): a model that can't see pictures gets only the picture's name, never its data as text.
    const attachments = [
      { kind: 'image', name: 'a.png', data: 'IMAGEDATA', mediaType: 'image/png' },
      { kind: 'text', name: 'n.md', data: 'TEXTDATA', mediaType: 'text/markdown' },
    ];
    const nameOnly = buildAcpPromptText({ prompt: 'x', attachments } as any, {});
    assert.strictEqual(nameOnly.nameOnlyImageCount, 1, 'the name-only picture is counted');
    assert.deepStrictEqual(nameOnly.images, [], 'no image block without the capability');
    assert.ok(nameOnly.text.includes('**Attachment: a.png**'), "the picture's name is sent");
    assert.ok(!nameOnly.text.includes('IMAGEDATA'), "the picture's data is never sent as text");
    assert.ok(nameOnly.text.includes('TEXTDATA'), 'a text attachment still goes as text');
    // With the capability: an image block, the name in the text, nothing counted for the line.
    const withImg = buildAcpPromptText({ prompt: 'x', attachments } as any, { takesImages: true });
    assert.deepStrictEqual(withImg.images, [{ data: 'IMAGEDATA', mimeType: 'image/png' }], 'the picture goes as an image block');
    assert.strictEqual(withImg.nameOnlyImageCount, 0);
    assert.ok(!withImg.text.includes('IMAGEDATA'), 'the image data is not repeated as text');
    assert.ok(withImg.text.includes('**Attachment: a.png**'));
    // The Experience lead's lines (13 December 2026).
    assert.strictEqual(nameOnlyImagesLine('Gemini', 1), "Gemini can't see pictures with this model, so it got the picture's name instead.");
    assert.strictEqual(nameOnlyImagesLine('OpenCode', 2), "OpenCode can't see pictures with this model, so it got the pictures' names instead.");
    // #1283: a PDF's base64 never goes as text; only its name, counted for the turn's line.
    const withPdf = buildAcpPromptText({ prompt: 'x', attachments: [
      { kind: 'pdf', name: 'report.pdf', data: 'JVBERiPDFDATA', mediaType: 'application/pdf' },
      { kind: 'text', name: 'n.md', data: 'TEXTDATA', mediaType: 'text/markdown' },
    ] } as any, { takesImages: true });
    assert.ok(withPdf.text.includes('**Attachment: report.pdf**'), "the PDF's name is sent");
    assert.ok(!withPdf.text.includes('JVBERiPDFDATA'), "the PDF's data is never sent as text");
    assert.ok(withPdf.text.includes('TEXTDATA'), 'a text attachment still goes as text');
    assert.strictEqual(withPdf.nameOnlyPdfCount, 1, 'the name-only PDF is counted');
    assert.deepStrictEqual(withPdf.images, [], 'a PDF never goes as an image block');
    assert.strictEqual(nameOnly.nameOnlyPdfCount, 0);
    assert.strictEqual(nameOnlyPdfsLine('Gemini', 1), "Gemini doesn't get PDFs in Ritemark, so it got the PDF's name instead.");
    assert.strictEqual(nameOnlyPdfsLine('OpenCode', 2), "OpenCode doesn't get PDFs in Ritemark, so it got the PDFs' names instead.");
    console.log('✓ Test 9: buildAcpPromptText — context prefix, order, image count');
  }

  // ── 17 November: a deck's current slide follows the active file; a Text document has none ──
  {
    const slide = { deck: 'Training', count: 13, slides: [{ number: 5, id: 'k3f9', title: 'Agenda' }] };
    const { text } = buildAcpPromptText({ prompt: 'fix this slide', activeFile: { path: 'Training.deck.md', slide } } as any, {});
    assert.ok(text.startsWith("[Currently editing: Training.deck.md]\n[Current slide: The person is on slide 5 of 13 (\"Agenda\", id k3f9) in \"Training\".]\n\nfix this slide"), text);
    const { text: plain } = buildAcpPromptText({ prompt: 'fix', activeFile: { path: 'notes.md' } } as any, {});
    assert.ok(!plain.includes('[Current slide'), 'a Text document has no slide line');
    assert.strictEqual(plain, '[Currently editing: notes.md]\n\nfix');
    console.log('✓ Test 9b: OpenCode gets the deck\'s current slide, a Text document none');
  }

  // ── Test 10: capability context reaches OpenCode on the first turn only ──
  // Drives prompt() and captures what OpenCode is actually sent. The previous
  // version re-implemented the injected-flag ternary instead of calling
  // prompt(), so it could not catch a regression in the real path. The context
  // is the real OpenCode render with browser tools on, because AcpRuntime hands
  // OpenCode the browser tools whenever `browser-agent-control` is on.
  {
    const runtime = new AcpRuntime();
    const context = renderCapabilityContext(capabilityDescriptorFor('opencode', { browser: true, board: true }));
    const session = addSession(runtime, 'conv-once', { ...dummyConfig, extraSystemPrompt: context });
    const sent: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = {
      ...mockManager,
      prompt: async (_sessionId: string, text: string) => {
        sent.push(text);
        return { stopReason: 'end_turn' };
      },
    };

    await session.prompt({ prompt: 'open the release notes', activeFile: { path: 'notes.md' } });
    await session.prompt({ prompt: 'now the next page' });

    assert.strictEqual(sent.length, 2, 'both turns reach OpenCode');
    assert.ok(sent[0].startsWith(context), 'the first turn leads with the capability context');
    assert.ok(sent[0].includes('INTEGRATED BROWSER'), 'OpenCode is told about the browser tools it has');
    assert.ok(sent[0].trimEnd().endsWith('open the release notes'), "the user's prompt stays last");
    assert.strictEqual(sent[1], 'now the next page', 'the second turn carries no context (once per session)');
    console.log('✓ Test 10: capability context, browser hint included, reaches OpenCode once per session');
  }

  // ── Sprint 192 (#1233): prompt() sends pictures as image blocks only when the agent takes them ──
  // An agent whose profile sends pictures (Gemini), each answer; then OpenCode, which says yes but keeps the name only.
  for (const [takes, sends] of [[true, true], [false, true], [undefined, true], [true, false]] as const) {
    const runtime = new AcpRuntime({ ...OPENCODE_PROFILE, sendsPictures: sends });
    const progress: string[] = [];
    const session = addSession(runtime, `conv-img-${String(takes)}-${sends}`, {
      ...dummyConfig,
      onProgress: (p: { message?: string }) => { if (p.message) progress.push(p.message); },
    });
    const sentImages: unknown[][] = [];
    const sentText: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = {
      ...mockManager,
      takesImages: () => takes,
      prompt: async (_sessionId: string, text: string, _observer: unknown, _signal: unknown, images: unknown[] = []) => {
        sentText.push(text);
        sentImages.push(images);
        return { stopReason: 'end_turn' };
      },
    };
    await session.prompt({ prompt: 'what does it say', attachments: [{ id: 'a', kind: 'image', name: 'shot.png', data: 'PIXELS', mediaType: 'image/png' }] } as any);
    if (takes === true && sends) {
      assert.deepStrictEqual(sentImages[0], [{ data: 'PIXELS', mimeType: 'image/png' }], 'the picture reaches the agent as an image');
      assert.ok(!progress.some((m) => m.includes("can't see pictures")), 'no name-only line when it sees pictures');
    } else {
      assert.deepStrictEqual(sentImages[0], [], 'no image block');
      assert.ok(!sentText[0].includes('PIXELS'), "the picture's data never goes as text");
      const line = sends ? "can't see pictures with this model, so it got the picture's name instead." : "doesn't get pictures in Ritemark, so it got the picture's name instead.";
      assert.ok(progress.some((m) => m.endsWith(line)), `the turn says why the agent got the name: ${JSON.stringify(progress)}`);
      assert.ok(!progress.some((m) => m.includes('converted to text') || m.includes('multimodal')), 'the old note is gone');
    }
  }
  console.log('✓ Sprint 192: prompt() sends a picture as an image block only to an agent that takes pictures');

  // First provider progress/tool/final evidence advances dispatch exactly once.
  {
    let accepted = 0;
    const session = new AcpSession('conv-dispatch', 'ses-dispatch', {
      ...dummyConfig,
      onDispatchAccepted: () => { accepted += 1; },
    }, {} as AcpRuntime);
    session.markDispatchAccepted();
    session.markDispatchAccepted();
    assert.strictEqual(accepted, 1);
    console.log('✓ Test 13: ACP provider evidence accepts dispatch once');
  }

  // #658: two OpenCode conversations mid-turn with different browser pages: its browser requests name no
  // conversation, so a browser action is refused rather than landing in the wrong page.
  {
    const runtime = new AcpRuntime();
    const { BrowserTurnPage } = require('../browser/BrowserActionTools') as typeof import('../browser/BrowserActionTools');
    const releases: Array<() => void> = [];
    const hanging = {
      ...mockManager,
      prompt: () => new Promise((resolve) => { releases.push(() => resolve({ stopReason: 'end_turn' })); }),
    };
    const pageA = new BrowserTurnPage();
    pageA.startTurn('page-a');
    const pageB = new BrowserTurnPage();
    pageB.startTurn('page-b');
    const request = { id: '1', op: 'call', group: 'browser', tool: 'browser_snapshot', params: {} } as const;

    const first = addSession(runtime, 'conv-a', { ...dummyConfig, browserPage: pageA });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = hanging;
    const turnA = first.prompt({ prompt: 'a' });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(runtime.browserContested(), false, 'one conversation mid-turn: nothing contested');

    const second = addSession(runtime, 'conv-b', { ...dummyConfig, browserPage: pageB });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = hanging;
    const turnB = second.prompt({ prompt: 'b' });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(runtime.browserContested(), true, 'two turns with different pages: contested');
    const refused = await runtime.handleToolRequest(request);
    assert.strictEqual(refused.isError, true);
    assert.match(refused.text ?? '', /Another OpenCode conversation is using the browser right now/);
    // Sprint 162 PR 5: the writing theme tools can't tell whose chat (or Ask mode) it is either: refused
    assert.strictEqual(runtime.chatsContested(), true);
    for (const tool of ['add_to_your_themes', 'remove_from_your_themes', 'set_deck_theme']) {
      const theme = await runtime.handleToolRequest({ id: '3', op: 'call', group: 'deck', tool, params: { name: 'X' } });
      assert.strictEqual(theme.isError, true);
      assert.match(theme.text ?? '', /cannot tell which chat this theme change belongs to/);
    }
    const other = await runtime.handleToolRequest({ id: '2', op: 'list', group: 'browser' });
    assert.strictEqual(other.isError, undefined, 'listing the tools is not an action');

    pageB.startTurn('page-a'); // both turns have the same page: nothing to confuse
    assert.strictEqual(runtime.browserContested(), false, 'the same page in both turns is not contested');
    pageB.startTurn('page-b');

    releases.forEach((release) => release());
    await Promise.all([turnA, turnB]);
    assert.strictEqual(runtime.browserContested(), false, 'turns that ended contest nothing');
    assert.strictEqual(runtime.chatsContested(), false);
    console.log('✓ Test 16: a second OpenCode conversation with another page is refused the browser');
  }

  // #658: two conversations mid-turn, one ends: the other's next browser call goes to its own page, never to the
  // page of the turn that ended; with no turn left, the tools have no page.
  {
    const runtime = new AcpRuntime();
    const { BrowserTurnPage } = require('../browser/BrowserActionTools') as typeof import('../browser/BrowserActionTools');
    const releases = new Map<string, () => void>();
    const hanging = {
      ...mockManager,
      prompt: (sessionId: string) => new Promise((resolve) => { releases.set(sessionId, () => resolve({ stopReason: 'end_turn' })); }),
    };
    const pageA = new BrowserTurnPage();
    pageA.startTurn('page-a');
    const pageB = new BrowserTurnPage();
    pageB.startTurn('page-b');
    const sent: Array<Record<string, unknown> | undefined> = [];
    const originalExecute = vscodeMod.commands.executeCommand;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (vscodeMod.commands as any).executeCommand = async (_command: string, args?: Record<string, unknown>) => {
      sent.push(args);
      return { pageId: args?.pageId, summary: 'ok' };
    };
    try {
      const first = addSession(runtime, 'conv-a', { ...dummyConfig, browserPage: pageA });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (runtime as any)._manager = hanging;
      const turnA = first.prompt({ prompt: 'a' });
      await new Promise((r) => setImmediate(r));
      const second = addSession(runtime, 'conv-b', { ...dummyConfig, browserPage: pageB });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (runtime as any)._manager = hanging;
      const turnB = second.prompt({ prompt: 'b' });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(runtime.browserContested(), true, 'both mid-turn with different pages');

      releases.get(second.acpSessionId)!();
      await turnB;
      assert.strictEqual(runtime.browserContested(), false, 'B ended: only A is mid-turn');
      const call = { id: '3', op: 'call', group: 'browser', tool: 'browser_snapshot', params: {} } as const;
      const result = await runtime.handleToolRequest(call);
      assert.strictEqual(result.isError, undefined, result.text);
      assert.strictEqual(sent.at(-1)?.pageId, 'page-a', 'A\'s next call goes to A\'s page, not to the page of B\'s ended turn');

      releases.get(first.acpSessionId)!();
      await turnA;
      const none = await runtime.handleToolRequest({ ...call, id: '4' });
      assert.strictEqual(none.isError, true, 'no turn mid-way: the tools have no page');
      assert.match(none.text ?? '', /No browser page was given to this turn/);
      assert.strictEqual(sent.length, 1, 'nothing reached the browser without a turn');
    } finally {
      vscodeMod.commands.executeCommand = originalExecute;
    }
    console.log('✓ Test 17: when one of two OpenCode turns ends, the other keeps its own page');
  }

  // #658: the browser lock is taken only around the prompt, which the timeout bounds. A setModel that hangs (it has
  // no timeout) holds nothing, so another conversation's browser actions are not refused because of it.
  {
    const runtime = new AcpRuntime();
    const { BrowserTurnPage } = require('../browser/BrowserActionTools') as typeof import('../browser/BrowserActionTools');
    let releaseModel: (() => void) | undefined;
    let releasePrompt: (() => void) | undefined;
    const manager = {
      ...mockManager,
      setModel: () => new Promise<void>((resolve) => { releaseModel = resolve; }),
      prompt: () => new Promise((resolve) => { releasePrompt = () => resolve({ stopReason: 'end_turn' }); }),
    };
    const pageA = new BrowserTurnPage();
    pageA.startTurn('page-a');
    const pageB = new BrowserTurnPage();
    pageB.startTurn('page-b');
    const stuck = addSession(runtime, 'conv-stuck', { ...dummyConfig, model: 'opencode:some/model', browserPage: pageA });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = manager;
    const stuckTurn = stuck.prompt({ prompt: 'a' });
    await new Promise((r) => setImmediate(r));
    const other = addSession(runtime, 'conv-other', { ...dummyConfig, browserPage: pageB });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._manager = manager;
    const otherTurn = other.prompt({ prompt: 'b' });
    await new Promise((r) => setImmediate(r));
    assert.ok(releaseModel, 'the first turn waits in setModel');
    assert.strictEqual(runtime.browserContested(), false, 'a turn still in setModel holds no browser lock');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    assert.strictEqual((runtime as any)._browserPage, pageB, 'the conversation at its prompt has the browser');
    releasePrompt!();
    await otherTurn;
    releaseModel!();
    await new Promise((r) => setImmediate(r));
    releasePrompt!();
    await stuckTurn;
    assert.strictEqual(runtime.browserContested(), false);
    console.log('✓ Test 18: a turn waiting in setModel does not hold the browser');
  }

  // #658: an OpenCode turn times out while another conversation is mid-turn. The cancel is not awaited, so a browser
  // call already on its way from the timed-out turn may still arrive: it names no conversation, and it must be refused,
  // not sent to the other conversation's page. Once the timed-out prompt settles, the other turn has its page again.
  {
    const runtime = new AcpRuntime();
    const { BrowserTurnPage } = require('../browser/BrowserActionTools') as typeof import('../browser/BrowserActionTools');
    const releases = new Map<string, () => void>();
    const hanging = {
      ...mockManager,
      prompt: (sessionId: string) => new Promise((resolve) => { releases.set(sessionId, () => resolve({ stopReason: 'cancelled' })); }),
    };
    const pageA = new BrowserTurnPage();
    pageA.startTurn('page-a');
    const pageB = new BrowserTurnPage();
    pageB.startTurn('page-b');
    const sent: Array<Record<string, unknown> | undefined> = [];
    const originalExecute = vscodeMod.commands.executeCommand;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (vscodeMod.commands as any).executeCommand = async (_command: string, args?: Record<string, unknown>) => {
      sent.push(args);
      return { pageId: args?.pageId, summary: 'ok' };
    };
    try {
      const other = addSession(runtime, 'conv-b', { ...dummyConfig, browserPage: pageB });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (runtime as any)._manager = hanging;
      const turnB = other.prompt({ prompt: 'b' });
      await new Promise((r) => setImmediate(r));
      let reported: { status: string; error?: string } | undefined;
      const timedOut = addSession(runtime, 'conv-a', {
        ...dummyConfig,
        browserPage: pageA,
        onCodexComplete: (result: { status: string; error?: string }) => { reported = result; },
      } as RuntimeSessionConfig);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (runtime as any)._manager = hanging;
      await timedOut.prompt({ prompt: 'a', timeoutMinutes: 1 / 60000 });
      assert.match(reported?.error ?? '', /did not respond/i, 'A timed out');
      assert.strictEqual(runtime.browserContested(), false, 'A gave its turn up: only B is mid-turn');

      const call = { id: '5', op: 'call', group: 'browser', tool: 'browser_click', params: { ref: 'e1' } } as const;
      const late = await runtime.handleToolRequest(call);
      assert.strictEqual(late.isError, true, 'a call that may be the timed-out turn\'s is refused');
      assert.strictEqual(late.text, ENDED_OPENCODE_TURN_ERROR);
      assert.strictEqual(sent.length, 0, 'nothing reached B\'s page, or any page');

      releases.get(timedOut.acpSessionId)!(); // the timed-out prompt settles after the cancel
      await new Promise((r) => setImmediate(r));
      const after = await runtime.handleToolRequest({ ...call, id: '6' });
      assert.strictEqual(after.isError, undefined, after.text);
      assert.strictEqual(sent.at(-1)?.pageId, 'page-b', 'once A has settled, B\'s calls go to B\'s page');

      releases.get(other.acpSessionId)!();
      await turnB;
    } finally {
      vscodeMod.commands.executeCommand = originalExecute;
    }
    console.log('✓ Test 19: a timed-out OpenCode turn\'s late browser calls are refused until its prompt settles');
  }

  // ── Test 20: Sprint 181 review: an out-of-order OpenCode answer is returned but never noted as current ──
  {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { registerByokFlagsReader } = require('./acpReadiness') as typeof import('./acpReadiness');
    const noKeys = { google: false, openai: false, anthropic: false, openrouter: false };
    const pending: Array<(flags: typeof noKeys) => void> = [];
    registerByokFlagsReader(() => new Promise((resolve) => pending.push(resolve)));
    const rt = new AcpRuntime();
    const heard: string[] = [];
    const off = rt.onDidChangeReadiness((answer) => heard.push(`${answer.state}/${answer.how}`));
    try {
      const slow = rt.readiness();
      const fast = rt.readiness();
      await delay(0);
      pending[1](noKeys); // the later read: the key was removed
      assert.strictEqual((await fast).state, 'needs-configuration');
      pending[0]({ ...noKeys, google: true }); // the earlier read's stale answer lands last
      await slow;
      assert.deepStrictEqual(heard, ['needs-configuration/null'], 'the stale answer was announced');
      assert.strictEqual(rt.lastReadiness()?.how, null, 'the stale answer became the last one');
    } finally {
      off();
      rt.dispose();
      registerByokFlagsReader(null);
    }
    console.log('✓ Test 20: an out-of-order OpenCode answer is never noted as current');
  }

  console.log('\nAll 20 AcpRuntime tests passed!');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
