import assert from 'node:assert/strict';
import {
  AgentSession,
  buildClaudeSystemAppend,
  buildClaudeTurnPrompt,
  claudeRuntimeOptions,
  claudeSdkAssistantError,
  DEFAULT_SETTING_SOURCES,
  modelMatchesExpectedIdentity,
  normalizeClaudeSdkSuccessResult,
  processAssistantMessage,
  processToolResultMessage,
  markDeclinedToolUse,
} from './AgentRunner';

// Sprint 127 R1: a declared model reaches the CLI as a modelPicker row plus its
// environment; a model the CLI knows natively leaves settings and env untouched.
function testSprint127ClaudeRuntimeOptions(): void {
  assert.deepEqual(claudeRuntimeOptions(undefined, undefined), {}, 'native model: nothing added');

  const declaration = {
    settings: { modelPicker: { options: [{ model: 'claude-opus-5-5', label: 'Opus 5.5' }] } },
    env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000' },
  };
  const declared = claudeRuntimeOptions(undefined, declaration);
  assert.deepEqual(declared.settings, declaration.settings);
  assert.equal(declared.env?.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '64000');
  assert.equal(declared.env?.PATH, process.env.PATH, 'declaration env extends, never replaces, the process env');
  assert.equal(declared.env?.ANTHROPIC_API_KEY, process.env.ANTHROPIC_API_KEY);

  const withKey = claudeRuntimeOptions('sk-ant-test', declaration);
  assert.equal(withKey.env?.ANTHROPIC_API_KEY, 'sk-ant-test', 'API-key mode still wins');
  assert.equal(withKey.env?.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '64000');

  const keyOnly = claudeRuntimeOptions('sk-ant-test', undefined);
  assert.equal(keyOnly.settings, undefined, 'no modelPicker without a declaration');
  assert.equal(keyOnly.env?.ANTHROPIC_API_KEY, 'sk-ant-test');
}

function testCanonicalModelIdentityMatching(): void {
  assert.equal(
    modelMatchesExpectedIdentity('default', 'claude-opus-5[1m]', 'claude-opus-5[1m]'),
    true,
    'a request alias must match the canonical identity reported by the runtime',
  );
  assert.equal(
    modelMatchesExpectedIdentity('opus[1m]', 'claude-opus-5[1m]', 'claude-sonnet-5'),
    false,
    'a genuinely different canonical identity must still warn',
  );
  assert.equal(
    modelMatchesExpectedIdentity('claude-opus-5', undefined, 'claude-opus-5[1m]'),
    true,
    'legacy direct ids retain the existing 1M suffix compatibility',
  );
}

async function testSynchronousPlanApprovalAnswer() {
  const session = new AgentSession({
    workspacePath: process.cwd(),
  }) as AgentSession & Record<string, unknown>;

  const planMarkdown = '## Plan\n\n1. First step\n2. Second step';

  session._emitPlanApproval = (request: { toolUseId: string; plan?: string }) => {
    assert.equal(
      request.plan,
      planMarkdown,
      'approval request should carry the plan markdown from ExitPlanMode input.plan'
    );
    const answered = session.answerPlanApproval(request.toolUseId, true);
    assert.equal(answered, true, 'synchronous plan approval answer should be accepted');
  };

  const result = await session._handleCanUseTool(
    'ExitPlanMode',
    { allowedPrompts: [], plan: planMarkdown },
    { signal: new AbortController().signal, toolUseID: 'plan-tool-1' }
  );

  assert.equal(result.behavior, 'allow');
  if (result.behavior === 'allow') {
    assert.deepEqual(result.updatedInput, { allowedPrompts: [], plan: planMarkdown });
  }
}

async function testSynchronousQuestionAnswer(splitFrames: boolean) {
  const session = new AgentSession({
    workspacePath: process.cwd(),
  }) as AgentSession & Record<string, unknown>;

  const questionInput = {
    questions: [
      {
        header: 'Choice',
        question: 'Pick one',
        options: [
          { label: 'A', description: 'first' },
          { label: 'B', description: 'second' },
        ],
      },
    ],
  };

  const text = 'I will update the opening paragraph and keep the examples intact. '.repeat(3);
  const emitted: Array<{ type: string; message: string; tool?: string }> = [];
  session._turnResolve = () => {};
  session._turnId = 1;
  session._consumerTurnId = 1;
  session._emitProgress = (type: string, message: string, tool?: string) => emitted.push({ type, message, tool });

  session._emitQuestion = (question: { toolUseId: string; questions: Array<{ question: string }> }) => {
    assert.deepEqual(emitted.map(({ type, message }) => [type, message]), [
      ['text', ''],
      ['thinking', text.slice(0, 150) + '…'],
      ['text', text],
      ['tool_use', 'Using AskUserQuestion'],
    ], 'tool result clears context, then both the snippet and full prose precede the question');
    assert.equal(emitted[3].tool, 'AskUserQuestion');
    const answered = session.answerQuestion(question.toolUseId, {
      [question.questions[0].question]: 'A',
    });
    assert.equal(answered, true, 'synchronous question answer should be accepted');
  };

  let result: Awaited<ReturnType<AgentSession['_handleCanUseTool']>> | undefined;
  session._queryStream = {
    async *[Symbol.asyncIterator]() {
      yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'earlier-tool' }] } };
      const textBlock = { type: 'text', text };
      const questionBlock = { type: 'tool_use', id: 'question-tool-1', name: 'AskUserQuestion', input: questionInput };
      if (splitFrames) {
        yield { type: 'assistant', message: { content: [textBlock] } };
      }
      yield { type: 'assistant', message: { content: splitFrames ? [questionBlock] : [textBlock, questionBlock] } };
      result = await session._handleCanUseTool(
        'AskUserQuestion',
        questionInput,
        { signal: new AbortController().signal, toolUseID: 'question-tool-1' },
      );
      yield { type: 'result', subtype: 'success', result: 'Continuing.' };
    },
  };
  await session._consumeLoop();
  assert.ok(result);

  assert.equal(result.behavior, 'allow');
  if (result.behavior === 'allow') {
    assert.deepEqual(result.updatedInput, {
      ...questionInput,
      answers: {
        'Pick one': 'A',
      },
    });
  }
}

function testDefaultSettingSources() {
  const session = new AgentSession({
    workspacePath: process.cwd(),
  }) as AgentSession & Record<string, unknown>;

  assert.deepEqual(
    session._settingSources,
    DEFAULT_SETTING_SOURCES,
    'default setting sources should load user, project, and local Claude settings'
  );

  const customSession = new AgentSession({
    workspacePath: process.cwd(),
    settingSources: ['project'],
  }) as AgentSession & Record<string, unknown>;

  assert.deepEqual(
    customSession._settingSources,
    ['project'],
    'custom setting sources should be preserved'
  );

  const isolatedSession = new AgentSession({
    workspacePath: process.cwd(),
    settingSources: [],
    tools: [],
  }) as AgentSession & Record<string, unknown>;

  assert.deepEqual(isolatedSession._settingSources, [], 'an explicit empty setting scope loads no settings');
  assert.deepEqual(isolatedSession._tools, [], 'an explicit empty tool set removes built-in tools');
}

function testDefaultToolsIncludePlanAndQuestionLifecycle() {
  const session = new AgentSession({
    workspacePath: process.cwd(),
  }) as AgentSession & Record<string, unknown>;

  assert.ok(
    Array.isArray(session._allowedTools) && session._allowedTools.includes('AskUserQuestion'),
    'default tools should include AskUserQuestion'
  );
  assert.ok(
    Array.isArray(session._allowedTools) && session._allowedTools.includes('ExitPlanMode'),
    'default tools should include ExitPlanMode'
  );
}

function testClaudeLifecycleInstructionsAreIncluded() {
  const systemAppend = buildClaudeSystemAppend('/tmp/workspace', ['node_modules']);
  assert.match(systemAppend, /AskUserQuestion/, 'system append should mention AskUserQuestion');
  // Sprint 103 R2/R4 (audit F4): NO ExitPlanMode nudges outside native plan
  // mode — the always-on reminder made Claude plan autonomously in Auto mode.
  assert.doesNotMatch(systemAppend, /ExitPlanMode/, 'system append must NOT nudge ExitPlanMode');
  assert.doesNotMatch(systemAppend, /plan mode/i, 'system append must NOT mention plan mode');

  const turnPrompt = buildClaudeTurnPrompt('User prompt');
  assert.match(turnPrompt, /Ritemark lifecycle contract/, 'turn prompt should include lifecycle reminder');
  assert.doesNotMatch(turnPrompt, /ExitPlanMode/, 'turn reminder must NOT nudge ExitPlanMode');
  assert.match(turnPrompt, /User prompt$/, 'turn prompt should preserve original prompt');
}

/**
 * Regression: the model can emit several tool_use blocks in ONE assistant message
 * (two Writes in Ask mode, say), so canUseTool is invoked concurrently. When the
 * three pending-decision slots were scalars, the second invocation overwrote the
 * first, leaving that promise with no resolver — the tool call hung until the
 * 15-minute inactivity timeout. Both must now resolve independently.
 */
async function testConcurrentToolApprovalsBothResolve() {
  const session = new AgentSession({
    workspacePath: process.cwd(),
    approvalMode: 'ask',
  }) as AgentSession & Record<string, unknown>;

  const seen: string[] = [];
  session._emitToolApproval = (request: { toolUseId: string }) => {
    seen.push(request.toolUseId);
  };

  // Two approvals in flight at once — neither answered yet.
  const first = session._handleCanUseTool(
    'Write',
    { file_path: '/tmp/a.md', content: 'a' },
    { signal: new AbortController().signal, toolUseID: 'tool-a' }
  );
  const second = session._handleCanUseTool(
    'Write',
    { file_path: '/tmp/b.md', content: 'b' },
    { signal: new AbortController().signal, toolUseID: 'tool-b' }
  );

  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, ['tool-a', 'tool-b'], 'both approvals should have been emitted');

  // Answer out of order — the second request must not have displaced the first.
  assert.equal(session.answerToolApproval('tool-b', true), true, 'second approval still pending');
  assert.equal(session.answerToolApproval('tool-a', false), true, 'first approval still pending');

  const firstResult = await first;
  const secondResult = await second;

  assert.equal(firstResult.behavior, 'deny', 'tool-a was denied');
  assert.equal(secondResult.behavior, 'allow', 'tool-b was allowed');
}

// ── Sprint 103 (R1/R2/R3) — two-axis policy + native plan mode ──────────────

function testSprint103ModeMapping() {
  // Legacy 'plan' normalizes to auto + planFirst (R1/R8 migration).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const legacy = new AgentSession({ workspacePath: process.cwd(), approvalMode: 'plan' }) as any;
  assert.equal(legacy._approvalMode, 'auto', "legacy 'plan' → autonomy auto");
  assert.equal(legacy._planFirst, true, "legacy 'plan' → planFirst on");
  assert.equal(legacy._sdkModeFor(), 'plan', 'planFirst → SDK plan mode');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = new AgentSession({ workspacePath: process.cwd() }) as any;
  assert.equal(s._sdkModeFor(), 'acceptEdits', "auto → SDK acceptEdits (NEVER bypassPermissions — audit F6)");
  s.setApprovalMode('ask');
  assert.equal(s._sdkModeFor(), 'default', 'ask → SDK default');
  s.setApprovalMode('auto', true);
  assert.equal(s._sdkModeFor(), 'plan', 'auto + planFirst → SDK plan');
}

async function testSprint103PlanPhaseMutatingDenied() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = new AgentSession({ workspacePath: process.cwd(), approvalMode: 'auto', planFirst: true }) as any;
  const res = await s._handleCanUseTool(
    'Write',
    { file_path: '/tmp/x.md' },
    { signal: new AbortController().signal, toolUseID: 'toolu_plan_write' },
  );
  assert.equal(res.behavior, 'deny', 'R2: mutating tool denied during plan phase');
  assert.match(res.message, /plan/i, 'denial explains the plan phase');
}

async function testSprint103AutoModeAllowsFallthrough() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = new AgentSession({ workspacePath: process.cwd(), approvalMode: 'auto' }) as any;
  const res = await s._handleCanUseTool(
    'Bash',
    { command: 'echo hi' },
    { signal: new AbortController().signal, toolUseID: 'toolu_auto_bash' },
  );
  assert.equal(res.behavior, 'allow', 'auto keeps acting without prompts via canUseTool auto-allow');
}

async function testSprint103ExitPlanModeApprovalCarriesModeSwitch() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = new AgentSession({ workspacePath: process.cwd(), approvalMode: 'auto', planFirst: true }) as any;
  s._emitPlanApproval = (req: { toolUseId: string }) => {
    setTimeout(() => s.answerPlanApproval(req.toolUseId, true), 5);
  };
  const res = await s._handleCanUseTool(
    'ExitPlanMode',
    { plan: '# Plan' },
    { signal: new AbortController().signal, toolUseID: 'toolu_epm' },
  );
  assert.equal(res.behavior, 'allow');
  assert.deepEqual(
    res.updatedPermissions,
    [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    'R2: approval moves the session into the autonomy mode in the same response',
  );
  assert.equal(s._planFirst, false, 'plan-first clears on approval (D2)');
  assert.ok(typeof s._turnWaitedMs === 'number' && s._turnWaitedMs >= 0, 'R7: wait time tracked');
}

async function testSprint103KeepPlanningFeedbackDeny() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = new AgentSession({ workspacePath: process.cwd(), approvalMode: 'auto', planFirst: true }) as any;
  s._emitPlanApproval = (req: { toolUseId: string }) => {
    setTimeout(() => s.answerPlanApproval(req.toolUseId, false, 'two files, not three'), 5);
  };
  const res = await s._handleCanUseTool(
    'ExitPlanMode',
    { plan: '# Plan' },
    { signal: new AbortController().signal, toolUseID: 'toolu_epm2' },
  );
  assert.equal(res.behavior, 'deny');
  assert.equal(res.message, 'two files, not three', 'feedback rides the deny message');
  assert.equal(s._planFirst, true, 'plan-first STAYS on after Keep planning (D2)');
}

async function testWarmSessionThinkingEffortUpdatesBeforeInput(): Promise<void> {
  // The warm Claude process must receive per-turn effort before the next user
  // message is enqueued. Auto is an explicit reset (`null`), not a stale reuse
  // of the prior manual value.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = new AgentSession({ workspacePath: process.cwd() }) as any;
  const calls: Array<{ kind: string; value?: unknown }> = [];
  session._queryStream = {
    applyFlagSettings: async (settings: { effortLevel: string | null }) => {
      calls.push({ kind: 'effort', value: settings.effortLevel });
    },
    interrupt: async () => {},
    close: () => {},
  };
  session._enqueueInput = () => calls.push({ kind: 'input' });

  const completeTurn = () => session._forceResolveTurn(session._turnId, {
    text: 'ok',
    filesModified: [],
    metrics: { durationMs: 1, costUsd: null, model: null },
  });

  const manual = session.sendMessage({ prompt: 'manual', thinkingEffort: 'high' });
  await new Promise((resolve) => setImmediate(resolve));
  completeTurn();
  await manual;
  assert.deepEqual(calls.splice(0), [
    { kind: 'effort', value: 'high' },
    { kind: 'input' },
  ], 'manual effort is applied before the warm-session input');

  const auto = session.sendMessage({ prompt: 'auto', thinkingEffort: 'auto' });
  await new Promise((resolve) => setImmediate(resolve));
  completeTurn();
  await auto;
  assert.deepEqual(calls, [
    { kind: 'effort', value: null },
    { kind: 'input' },
  ], 'Auto resets a prior manual effort before the next input');

  session.close();
}

async function testCurrentSlideReachesClaudesTurn(): Promise<void> {
  // 17 November: a deck's current slide follows the active file in Claude's message; a Text document has none.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = new AgentSession({ workspacePath: process.cwd() }) as any;
  const inputs: string[] = [];
  session._queryStream = { applyFlagSettings: async () => {}, interrupt: async () => {}, close: () => {} };
  session._enqueueInput = (msg: { message?: { content?: unknown } }) => inputs.push(JSON.stringify(msg));
  const completeTurn = () => session._forceResolveTurn(session._turnId, { text: 'ok', filesModified: [], metrics: { durationMs: 1, costUsd: null, model: null } });
  const slide = { deck: 'Training', count: 13, slides: [{ number: 5, id: 'k3f9', title: 'Agenda' }] };
  const sends: Array<{ prompt: string; activeFile: { path: string; slide?: typeof slide } }> = [
    { prompt: 'fix this', activeFile: { path: 'Training.deck.md', slide } },
    { prompt: 'fix this', activeFile: { path: 'notes.md' } },
    // The deck attached whole as a path chip: the chip shows no slide, and Claude gets none
    { prompt: '[File: Training.deck.md]\n\ntighten the wording', activeFile: { path: 'Training.deck.md', slide } },
  ];
  for (const { prompt, activeFile } of sends) {
    const turn = session.sendMessage({ prompt, activeFile });
    await new Promise((resolve) => setImmediate(resolve));
    completeTurn();
    await turn;
  }
  assert.ok(inputs[0].includes(JSON.stringify('[Currently editing: Training.deck.md]\n[Current slide: The person is on slide 5 of 13 ("Agenda", id k3f9) in "Training".]\n\n').slice(1, -1)), inputs[0]);
  assert.ok(inputs[1].includes('[Currently editing: notes.md]'), inputs[1]);
  assert.ok(!inputs[1].includes('[Current slide'), 'a Text document has no slide line');
  assert.ok(!inputs[2].includes('[Current slide'), 'a deck attached as a path chip has no slide line');
  session.close();
}

async function testWarmSessionUnsupportedEffortFallsBackToAuto(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = new AgentSession({ workspacePath: process.cwd() }) as any;
  const calls: Array<{ kind: string; value?: unknown }> = [];
  session._queryStream = {
    applyFlagSettings: async (settings: { effortLevel: string | null }) => {
      calls.push({ kind: 'effort', value: settings.effortLevel });
      if (settings.effortLevel === 'max') throw new Error('unsupported for this account');
    },
    interrupt: async () => {},
    close: () => {},
  };
  session._enqueueInput = () => calls.push({ kind: 'input' });
  const applied: Array<{ effort?: string; adjusted?: boolean }> = [];

  const turn = session.sendMessage({
    prompt: 'keep this accepted turn',
    thinkingEffort: 'max',
    onThinkingEffortApplied: (effort?: string, adjusted?: boolean) => applied.push({ effort, adjusted }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  session._forceResolveTurn(session._turnId, {
    text: 'ok',
    filesModified: [],
    metrics: { durationMs: 1, costUsd: null, model: null },
  });
  await turn;

  assert.deepEqual(calls, [
    { kind: 'effort', value: 'max' },
    { kind: 'effort', value: null },
    { kind: 'input' },
  ], 'unsupported manual effort resets to Auto before the accepted input is enqueued');
  assert.deepEqual(applied, [{ effort: undefined, adjusted: true }]);
  session.close();
}

async function testSyntheticAuthSuccessEnvelopeFailsTheTurn(): Promise<void> {
  const rawOAuthError = 'Failed to authenticate: OAuth session expired and could not be refreshed';
  const syntheticAssistant = {
    type: 'assistant',
    error: 'authentication_failed',
    isApiErrorMessage: true,
    message: {
      model: '<synthetic>',
      content: [{ type: 'text', text: rawOAuthError }],
    },
  };
  assert.equal(claudeSdkAssistantError(syntheticAssistant), rawOAuthError);
  assert.deepEqual(normalizeClaudeSdkSuccessResult({
    result: rawOAuthError,
    resultIsError: true,
    structuredAssistantError: rawOAuthError,
    sawRegularAssistant: false,
  }), { text: '', error: rawOAuthError });

  // Exercise the actual persistent-session consumer with the exact envelope
  // observed in Claude Code 2.1.239 / Agent SDK 0.3.239.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = new AgentSession({ workspacePath: process.cwd() }) as any;
  const progress: string[] = [];
  const resultPromise = new Promise<{ text: string; error?: string }>((resolve) => {
    session._turnResolve = resolve;
  });
  session._turnId = 1;
  session._consumerTurnId = 1;
  session._emitProgress = (type: string) => progress.push(type);
  session._queryStream = {
    async *[Symbol.asyncIterator]() {
      yield syntheticAssistant;
      yield {
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: rawOAuthError,
        duration_ms: 1000,
        total_cost_usd: 0,
      };
    },
    interrupt: async () => {},
    close: () => {},
  };

  await session._consumeLoop();
  const result = await resultPromise;
  assert.deepEqual(result, {
    text: '',
    filesModified: [],
    metrics: { durationMs: 1000, costUsd: 0, model: null, waitedMs: 0 },
    error: rawOAuthError,
    // Sprint 139 (E1): the SDK's category travels with the text, for the classifier.
    errorCode: 'authentication_failed',
  });
  assert.deepEqual(progress, ['error'], 'synthetic auth failure must never emit thinking or done');

  assert.deepEqual(normalizeClaudeSdkSuccessResult({
    result: rawOAuthError,
    resultIsError: false,
    sawRegularAssistant: true,
  }), { text: rawOAuthError }, 'ordinary assistant output is never inferred to be an error');

  assert.deepEqual(normalizeClaudeSdkSuccessResult({
    result: 'Recovered after a transient provider retry.',
    resultIsError: false,
    structuredAssistantError: 'Temporary upstream authentication failure',
    sawRegularAssistant: true,
  }), {
    text: 'Recovered after a transient provider retry.',
  }, 'an explicit successful terminal result overrides an earlier transient API-error frame');

  assert.deepEqual(normalizeClaudeSdkSuccessResult({
    result: 'Provider failed without an assistant frame',
    resultIsError: true,
    sawRegularAssistant: true,
  }), {
    text: '',
    error: 'Provider failed without an assistant frame',
  }, 'the SDK terminal is_error bit remains authoritative even with prior assistant activity');
}

function testWriteCompletionCallback() {
  const files: string[] = [];
  const written: string[] = [];
  processAssistantMessage({ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'good', name: 'Write', input: { file_path: 'draft.md' } },
    { type: 'tool_use', id: 'bad', name: 'Edit', input: { file_path: 'other.md' } },
    { type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'read.md' } },
  ] } } as Parameters<typeof processAssistantMessage>[0], files, () => undefined);
  processToolResultMessage({ type: 'user', message: { content: [
    { type: 'tool_result', tool_use_id: 'good', content: 'Written' },
    { type: 'tool_result', tool_use_id: 'bad', is_error: true, content: 'Failed' },
    { type: 'tool_result', tool_use_id: 'read', content: 'Read' },
  ] } } as Parameters<typeof processToolResultMessage>[0], files, undefined, (file) => written.push(file));
  assert.deepEqual(written, ['draft.md']);
  assert.deepEqual(files, written);
}

function testDocumentStepEvents() {
  const files: string[] = [];
  const events: Array<Parameters<Parameters<typeof processAssistantMessage>[2]>> = [];
  const capture: Parameters<typeof processAssistantMessage>[2] = (...event) => events.push(event);
  processAssistantMessage({
    type: 'assistant',
    message: { content: [
      { type: 'tool_use', id: 'doc', name: 'mcp__ritemark_documents__read_document', input: { path: 'Reference/Locked.docx' } },
      { type: 'tool_use', id: 'ls', name: 'Glob', input: { path: 'Reference', pattern: '*.docx' } },
      { type: 'tool_use', id: 'proposal', name: 'mcp__ritemark_documents__read_document', input: { path: '', filePath: '04 Drafts/Proposal phase 2 v3.docx' } },
    ] },
  } as Parameters<typeof processAssistantMessage>[0], files, capture);
  processToolResultMessage({
    type: 'user',
    message: { content: [
      { type: 'tool_result', tool_use_id: 'proposal', is_error: true, content: 'Tool input was rejected.' },
      { type: 'tool_result', tool_use_id: 'ls', content: 'Reference/Locked.docx' },
      { type: 'tool_result', tool_use_id: 'doc', content: 'The file is locked.', _meta: { documentReadReason: 'password' } },
    ] },
  } as Parameters<typeof processToolResultMessage>[0], files, capture);
  assert.deepEqual(events.map((event) => event[5]?.id), ['doc', 'ls', 'proposal', 'proposal', 'ls', 'doc']);
  assert.equal(events[0][5]?.path, 'Reference/Locked.docx');
  assert.equal(events[3][3], '04 Drafts/Proposal phase 2 v3.docx');
  assert.equal(events[3][5]?.status, 'failed');
  assert.deepEqual(events[4][5]?.listing, ['Reference/Locked.docx']);
  assert.equal(events[5][5]?.warning, 'it has a password');
  assert.deepEqual(files, []);
}

// #1230: a tool use the person said no to reads as declined; one that failed on its own stays failed.
function testDeclinedToolUseStep() {
  const files: string[] = [];
  const events: Array<Parameters<Parameters<typeof processAssistantMessage>[2]>> = [];
  const capture: Parameters<typeof processAssistantMessage>[2] = (...event) => events.push(event);
  processAssistantMessage({
    type: 'assistant',
    message: { content: [
      { type: 'tool_use', id: 'toolu_no', name: 'Bash', input: { command: 'ls -la "CONTENT/articles"' } },
      { type: 'tool_use', id: 'toolu_fail', name: 'Bash', input: { command: 'ls Missing' } },
    ] },
  } as Parameters<typeof processAssistantMessage>[0], files, capture);
  markDeclinedToolUse('toolu_no');
  processToolResultMessage({
    type: 'user',
    message: { content: [
      { type: 'tool_result', tool_use_id: 'toolu_no', is_error: true, content: 'User rejected this action.' },
      { type: 'tool_result', tool_use_id: 'toolu_fail', is_error: true, content: 'No such file or directory' },
    ] },
  } as Parameters<typeof processToolResultMessage>[0], files, capture);
  const last = (id: string) => events.filter((event) => event[5]?.id === id).pop()?.[5];
  assert.equal(last('toolu_no')?.status, 'declined');
  assert.equal(last('toolu_fail')?.status, 'failed');
}

// #1322: a file edit the person said no to at the card reaches the sidebar as declined; an allowed one doesn't.
function testDeclinedFileEditStep() {
  const files: string[] = [];
  const events: Array<Parameters<Parameters<typeof processAssistantMessage>[2]>> = [];
  const capture: Parameters<typeof processAssistantMessage>[2] = (...event) => events.push(event);
  processAssistantMessage({
    type: 'assistant',
    message: { content: [
      { type: 'tool_use', id: 'toolu_edit_no', name: 'Edit', input: { file_path: '/ws/notes.md', old_string: 'a', new_string: 'b' } },
      { type: 'tool_use', id: 'toolu_write_yes', name: 'Write', input: { file_path: '/ws/new.md', content: 'x' } },
    ] },
  } as Parameters<typeof processAssistantMessage>[0], files, capture);
  const first = (id: string) => events.find((event) => event[5]?.id === id)?.[5];
  assert.deepEqual(first('toolu_edit_no'), { id: 'toolu_edit_no', kind: 'edit', path: '/ws/notes.md' }, 'the edit has a step from its start');
  assert.equal(first('toolu_write_yes')?.change, 'create', 'a Write to a file that is not there makes it');
  markDeclinedToolUse('toolu_edit_no');
  processToolResultMessage({
    type: 'user',
    message: { content: [
      { type: 'tool_result', tool_use_id: 'toolu_edit_no', is_error: true, content: 'User rejected this action.' },
      { type: 'tool_result', tool_use_id: 'toolu_write_yes', is_error: false, content: 'File written' },
    ] },
  } as Parameters<typeof processToolResultMessage>[0], files, capture);
  const last = (id: string) => events.filter((event) => event[5]?.id === id).pop()?.[5];
  assert.equal(last('toolu_edit_no')?.status, 'declined');
  assert.equal(last('toolu_write_yes')?.status, 'completed');
  assert.deepEqual(files, ['/ws/new.md'], 'only the allowed write changed a file');
}

async function main() {
  testWriteCompletionCallback();
  testDocumentStepEvents();
  testDeclinedToolUseStep();
  testDeclinedFileEditStep();
  testCanonicalModelIdentityMatching();
  testDefaultSettingSources();
  testDefaultToolsIncludePlanAndQuestionLifecycle();
  testClaudeLifecycleInstructionsAreIncluded();
  await testSynchronousPlanApprovalAnswer();
  await testSynchronousQuestionAnswer(false);
  await testSynchronousQuestionAnswer(true);
  await testConcurrentToolApprovalsBothResolve();
  testSprint103ModeMapping();
  await testSprint103PlanPhaseMutatingDenied();
  await testSprint103AutoModeAllowsFallthrough();
  await testSprint103ExitPlanModeApprovalCarriesModeSwitch();
  await testSprint103KeepPlanningFeedbackDeny();
  await testWarmSessionThinkingEffortUpdatesBeforeInput();
  await testWarmSessionUnsupportedEffortFallsBackToAuto();
  await testCurrentSlideReachesClaudesTurn();
  await testSyntheticAuthSuccessEnvelopeFailsTheTurn();
  testSprint127ClaudeRuntimeOptions();
  console.log('AgentRunner lifecycle tests passed.');
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
