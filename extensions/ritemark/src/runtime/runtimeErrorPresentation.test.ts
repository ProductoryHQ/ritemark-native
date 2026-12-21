import { GEMINI_MODEL_IDS, toOpenCodeModelId } from '../ai/modelConfig';
import assert from 'node:assert/strict';
import {
  claudeUnavailableModel,
  acpTurnErrorCode,
  classifyClaudeAuthenticationError,
  classifyRuntimeError,
  isGoogleModelRefusal,
  codexTurnErrorCode,
  googleRetryDelaySeconds,
  isClaudeAuthenticationError,
  presentRuntimeError,
  serviceRetryAt,
  standaloneClaudeAuthenticationError,
  standaloneClaudeOAuthExpirationError,
  unwrapProviderMessage,
} from './runtimeErrorPresentation';
import {
  continueWithAction,
  failureSentence,
  failureSilencesStatusLine,
  decodeRuntimeErrorDetail,
  isRuntimeErrorKind,
  retryingLine,
  retryingOffersAlternative,
  trustedBillingUrl,
  turnFailureCard,
  turnOutcome,
} from './turnFailureCopy';

const GOOGLE_NEON = toOpenCodeModelId('google', GEMINI_MODEL_IDS.NEON_4);

const rawOAuthError = 'Failed to authenticate: OAuth session expired and could not be refreshed';

assert.equal(isClaudeAuthenticationError(rawOAuthError), true);
assert.equal(standaloneClaudeAuthenticationError(`  ${rawOAuthError}  `), rawOAuthError);
assert.equal(standaloneClaudeOAuthExpirationError(rawOAuthError), rawOAuthError);
assert.equal(
  standaloneClaudeAuthenticationError(`I can explain this message: ${rawOAuthError}`),
  undefined,
  'normal prose that mentions a provider error must remain model output',
);
assert.equal(
  standaloneClaudeAuthenticationError(`${rawOAuthError}\n\nSign in and try again.`),
  undefined,
  'multi-line model guidance must not be treated as a standalone provider diagnostic',
);
assert.equal(
  standaloneClaudeOAuthExpirationError('Failed to authenticate: invalid authentication credentials'),
  undefined,
  'legacy records cannot infer OAuth from an auth-method-neutral diagnostic',
);
assert.deepEqual(presentRuntimeError('claude-code', rawOAuthError), {
  message: 'Your Claude session has expired. Sign in again, then resend your message.',
  failureKind: 'authentication',
  errorKind: 'sign-in',
});

assert.deepEqual(presentRuntimeError('claude-code', 'Please run /login to continue'), {
  message: 'Your Claude session has expired. Sign in again, then resend your message.',
  failureKind: 'authentication',
  errorKind: 'sign-in',
});

assert.equal(classifyClaudeAuthenticationError(rawOAuthError, true), 'api-key-authentication');
assert.deepEqual(presentRuntimeError('claude-code', rawOAuthError, 'api-key-authentication'), {
  message: 'Claude did not accept your API key. Update it in AI Settings, then resend your message.',
  failureKind: 'api-key-authentication',
  errorKind: 'sign-in',
});

assert.deepEqual(presentRuntimeError('claude-code', 'Workspace unavailable'), {
  message: "Claude couldn't finish this request. Workspace unavailable. Send your message again.",
  errorKind: 'provider',
});

// Authentication copy must stay runtime-specific: another runtime using a
// similar phrase should keep its own recovery UX.
assert.deepEqual(presentRuntimeError('codex', rawOAuthError), {
  message: `ChatGPT couldn't finish this request. ${rawOAuthError}. Send your message again.`,
  errorKind: 'provider',
});

console.log('runtimeErrorPresentation tests passed.');

// Sprint 127 R6 (S29): an unavailable model is named, never a raw diagnostic.
assert.equal(
  claudeUnavailableModel("There's an issue with the selected model (claude-opus-5-5). It may not exist or you may not have access to it. Run /model to pick a different model."),
  'claude-opus-5-5',
);
assert.equal(
  claudeUnavailableModel('API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-opus-5-5"}}'),
  'claude-opus-5-5',
);
assert.equal(claudeUnavailableModel('Opus 5.5 is not available. Your organization restricts model selection.'), 'Opus 5.5');
assert.equal(
  claudeUnavailableModel('Opus with 1M context is not available for your account. Learn more: https://code.claude.com/docs/en/model-config'),
  'Opus with 1M context',
);
assert.equal(claudeUnavailableModel('Request timed out'), undefined);
// Sprint 139 (R4, S27): Claude's refused model gets the same card as ChatGPT's and OpenCode's.
assert.deepEqual(
  presentRuntimeError('claude-code', "There's an issue with the selected model (claude-opus-5-5). It may not exist or you may not have access to it."),
  {
    message: "Claude couldn't use claude-opus-5-5. It isn't available in Ritemark right now.",
    errorKind: 'model',
    errorDetail: { model: 'claude-opus-5-5' },
  },
);
assert.equal(
  presentRuntimeError('codex', 'not_found_error model: gpt-x')?.message,
  "ChatGPT couldn't finish this request. not_found_error model: gpt-x. Send your message again.",
  'other runtimes keep their own diagnostics',
);
console.log('runtimeErrorPresentation: Sprint 127 model-unavailable presentation passes');

// ── Sprint 139 (#376, R3–R5, E1): audit A2's corpus, one fixture per kind × runtime ──

const names = {
  label: (id: string) => ({
    'gpt-6.1-sol': 'GPT-6.1 Sol',
    'gpt-5.6-sol': 'GPT-5.6 Sol',
    'claude-opus-5-5': 'Opus 5.5',
  } as Record<string, string>)[id],
};

// A1. ChatGPT: the #376 envelope (seen 2026-10-01), unwrapped to the model card.
const codexEnvelope = '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.1-sol\' model is not supported when using Codex with a ChatGPT account."}}';
assert.deepEqual(classifyRuntimeError('codex', codexEnvelope, { names }), {
  kind: 'model',
  sentence: "ChatGPT couldn't use GPT-6.1 Sol. It isn't available in Ritemark right now.",
  detail: { model: 'gpt-6.1-sol' },
});
assert.ok(!classifyRuntimeError('codex', codexEnvelope)!.sentence.includes('{'), 'no JSON ever reaches the sentence');
assert.ok(!/codex/i.test(classifyRuntimeError('codex', codexEnvelope, { names })!.sentence), "people's names only: ChatGPT, never Codex");

// A2. ChatGPT: the bundled Codex is older than the model (seen in a comment task, 2026-09-14).
assert.deepEqual(
  classifyRuntimeError('codex', '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.1-sol\' model requires a newer version of Codex. Please upgrade to the latest app or CLI and try again."}}')?.detail,
  { model: 'gpt-6.1-sol' },
);

// A3. ChatGPT: the sign-in ended — by Codex's structured code, and by its own words.
assert.deepEqual(classifyRuntimeError('codex', 'unexpected status 401 Unauthorized', { code: 'unauthorized' }), {
  kind: 'sign-in',
  sentence: 'Your ChatGPT sign-in has ended. Sign in, then send your message again.',
});
assert.equal(
  classifyRuntimeError('codex', 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.')?.kind,
  'sign-in',
);

// A4. ChatGPT: a plan's usage limit, with its reset time in the AI's own words.
assert.deepEqual(
  classifyRuntimeError('codex', "You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at 3:05 PM.", { code: 'usageLimitExceeded' }),
  { kind: 'limit', sentence: "You've used ChatGPT's limit for now. It can answer again at 3:05 PM.", detail: { limit: 'plan', resetsAt: 'at 3:05 PM' } },
);
assert.deepEqual(
  classifyRuntimeError('codex', "You've hit your usage limit. Try again later.")?.detail,
  { limit: 'plan' },
  'no reset time is invented',
);
assert.equal(classifyRuntimeError('codex', "You've hit your usage limit. Try again later.")?.sentence,
  "You've used ChatGPT's limit for now. Try again later.");

// A5. ChatGPT: no connection only without an HTTP status; a server that answered is the provider's own error.
assert.equal(classifyRuntimeError('codex', 'stream disconnected before completion: error sending request', { code: 'responseStreamDisconnected' })?.kind, 'network');
assert.equal(classifyRuntimeError('codex', 'unexpected status 502 Bad Gateway', { code: 'httpConnectionFailed', httpStatus: 502 })?.kind, 'provider');
assert.equal(classifyRuntimeError('codex', 'error sending request for url (https://chatgpt.com/backend-api/codex/responses)')?.sentence,
  "Ritemark couldn't reach ChatGPT. Check your connection, then send your message again.");

// A6. OpenCode: Google's credits (seen 2026-10-24, Jarmo), through OpenCode's ACP wrapper.
const googleCredits = 'Internal error: Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.';
assert.deepEqual(classifyRuntimeError('opencode', googleCredits, { turnModel: GOOGLE_NEON }), {
  kind: 'limit',
  sentence: 'Google stopped this request. Your Gemini API credits have run out. Add credits in Google AI Studio, then send your message again.',
  detail: { billing: 'google', limit: 'credits' },
});
assert.equal(unwrapProviderMessage(googleCredits).sentence?.startsWith('Your prepayment credits'), true, 'the ACP wrapper is dropped');

// A7. OpenCode: an OpenAI key out of quota (documented `insufficient_quota` envelope).
assert.deepEqual(
  classifyRuntimeError('opencode', '{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","code":"insufficient_quota"}}', { turnModel: 'openai/gpt-5.6' }),
  { kind: 'limit', sentence: "OpenAI stopped this request. Your OpenAI API key has reached its quota. Check your plan and billing on OpenAI's platform, then send your message again.", detail: { billing: 'openai', limit: 'quota' } },
);
// Google's 429 uses the same words; the provider comes from the text, else from the model.
assert.equal(
  classifyRuntimeError('opencode', 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits', { turnModel: GOOGLE_NEON })?.detail?.billing,
  'google',
);
// A8. Anthropic's credits, through OpenCode and through Claude with an API key.
assert.deepEqual(
  classifyRuntimeError('opencode', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.', { turnModel: 'anthropic/claude-sonnet-5' })?.detail,
  { billing: 'anthropic', limit: 'credits' },
);
assert.deepEqual(classifyRuntimeError('claude-code', 'Your credit balance is too low to access the Anthropic API.', { code: 'billing_error', usesApiKey: true })?.detail, { billing: 'anthropic', limit: 'credits' });
// With a Claude.ai sign-in a billing error is audit A1's question (#496): nothing is guessed.
assert.deepEqual(classifyRuntimeError('claude-code', 'Your account cannot use this.', { code: 'billing_error' }), {
  kind: 'provider',
  sentence: "Claude couldn't finish this request. Your account cannot use this. Send your message again.",
});
// A9. OpenRouter's credits.
assert.equal(classifyRuntimeError('opencode', 'Insufficient credits. Add more using https://openrouter.ai/settings/credits', { turnModel: 'openrouter/qwen3' })?.detail?.billing, 'openrouter');

// A10. OpenCode: a model the provider doesn't serve, by OpenCode's error name, and by provider text.
assert.deepEqual(
  classifyRuntimeError('opencode', 'Internal error: Model not found: google/gemini-9-nope', { code: 'ProviderModelNotFoundError', turnModel: 'google/gemini-9-nope' }),
  { kind: 'model', sentence: "OpenCode couldn't use google/gemini-9-nope. It isn't available right now. Choose another model in the model menu, then send your message again.", detail: { model: 'google/gemini-9-nope' } },
);
assert.equal(classifyRuntimeError('opencode', 'models/gemini-9-nope is not found for API version v1beta, or is not supported for generateContent.')?.detail?.model, 'gemini-9-nope');
// Sprint 141 (A2): Google's words for a 2.5 model and a new account's key, seen on Google's forum.
assert.equal(classifyRuntimeError('opencode', 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use a newer model.')?.detail?.model, 'gemini-2.5-flash');
assert.equal(classifyRuntimeError('opencode', 'This model models/gemini-2.5-flash is no longer available to new users.')?.kind, 'model');
// Sprint 141 R5: a refused model, by structure (404 NOT_FOUND naming the model).
assert.equal(isGoogleModelRefusal(404, { error: { status: 'NOT_FOUND', message: 'This model models/gemini-2.5-flash is no longer available to new users.' } }, 'gemini-2.5-flash'), true);
assert.equal(isGoogleModelRefusal(404, { error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' } }, 'gemini-2.5-flash'), false);
assert.equal(isGoogleModelRefusal(403, { error: { status: 'PERMISSION_DENIED', message: 'models/gemini-2.5-flash' } }, 'gemini-2.5-flash'), false);
assert.equal(isGoogleModelRefusal(404, { error: { status: 'NOT_FOUND', message: 'models/gemini-2.5-flash-lite is not found' } }, 'gemini-2.5-flash-lite'), true);

// A11. OpenCode: a refused or missing key opens Settings' keys.
assert.deepEqual(classifyRuntimeError('opencode', 'provider authentication required', { code: 'auth_required', turnModel: GOOGLE_NEON }), {
  kind: 'sign-in',
  sentence: "Google didn't accept the API key. Check it in AI Settings, then send your message again.",
  detail: { billing: 'google' },
});
assert.equal(classifyRuntimeError('opencode', 'API key not valid. Please pass a valid API key.', { turnModel: GOOGLE_NEON })?.kind, 'sign-in');

// A12. Claude: a plan's limit (SDK `rate_limit`), and a model the SDK says isn't there.
assert.deepEqual(
  classifyRuntimeError('claude-code', "You've hit your limit · resets 3pm (Europe/Tallinn)", { code: 'rate_limit' })?.detail,
  { limit: 'plan', resetsAt: 'at 3pm (Europe/Tallinn)' },
);
assert.deepEqual(classifyRuntimeError('claude-code', 'model not found', { code: 'model_not_found', turnModel: 'claude-opus-5-5', names })?.sentence,
  "Claude couldn't use Opus 5.5. It isn't available in Ritemark right now.");
assert.equal(classifyRuntimeError('claude-code', 'API Error: Connection error.')?.kind, 'network');
for (const message of ['This model is currently experiencing high demand', 'Provider overloaded', 'HTTP 429', '503 Service Unavailable']) {
  assert.equal(classifyRuntimeError('opencode', `Internal error: ${message}`)?.detail?.limit, 'busy');
}
assert.equal(classifyRuntimeError('opencode', 'Internal error', { httpStatus: 429 })?.kind, 'provider');

assert.equal(classifyRuntimeError('opencode', 'fetch failed')?.kind, 'network');

// A13. Envelopes unwrapped; ordinary text untouched; nothing to say falls back to one plain sentence.
assert.equal(
  classifyRuntimeError('claude-code', 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}')?.sentence,
  "Claude couldn't finish this request. Internal server error. Send your message again.",
  "anything else: the heading, the provider's sentence once, then the way on",
);
assert.equal(classifyRuntimeError('codex', '{"type":"error","status":500}')?.sentence,
  "ChatGPT couldn't finish this request. Send your message again.", 'with nothing to say, the heading is said once');
assert.equal(unwrapProviderMessage('The API returned invalid_request_error while I was reading.').sentence,
  'The API returned invalid_request_error while I was reading.', 'prose stays as it is');
assert.equal(unwrapProviderMessage('Error: boom\n    at Object.<anonymous> (/x.js:1:1)').sentence, 'Error: boom');
// AcpRuntime's describeAcpTurnError() keeps its one case; the classifier passes its sentence through.
assert.equal(classifyRuntimeError('opencode', 'No model is selected for OpenCode. Pick one in the model selector below the message box, then try again.')?.sentence,
  "OpenCode couldn't finish this request. No model is selected for OpenCode. Pick one in the model selector below the message box, then try again.",
  'words that already give a way on get no second one');
assert.equal(classifyRuntimeError('codex', '   '), undefined);
assert.equal(unwrapProviderMessage('{"error":"Model gpt-x is not available for this workspace."}').sentence,
  'Model gpt-x is not available for this workspace.', 'a plain {"error": "<text>"} body gives its text');
assert.equal(unwrapProviderMessage('{"error":"invalid_request_error"}').sentence, undefined, 'a bare code is not a sentence');
// A truncated envelope, however short, is a payload: never the sentence.
const truncated = '{"type":"error","error":{"message":"Oops it broke';
assert.equal(unwrapProviderMessage(truncated).sentence, undefined);
assert.equal(unwrapProviderMessage(`API Error: 500 ${truncated}`).sentence, undefined, 'after a short prefix too');
assert.equal(classifyRuntimeError('codex', truncated)?.sentence, "ChatGPT couldn't finish this request. Send your message again.");
assert.equal(unwrapProviderMessage('Use {name} in the template.').sentence, 'Use {name} in the template.', 'prose with a brace stays prose');
assert.equal(unwrapProviderMessage('{"error":"x y z","message":"The real sentence."}').sentence, 'The real sentence.', 'message wins');

// The runtimes' structured codes, read leniently.
assert.deepEqual(codexTurnErrorCode({ message: 'x', codexErrorInfo: 'unauthorized' }), { code: 'unauthorized' });
assert.deepEqual(codexTurnErrorCode({ message: 'x', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } }), { code: 'httpConnectionFailed', httpStatus: 502 });
assert.deepEqual(codexTurnErrorCode({ message: 'x', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } }), { code: 'responseStreamDisconnected' });
assert.deepEqual(codexTurnErrorCode('plain string'), {});
assert.equal(acpTurnErrorCode({ code: -32603, message: 'Internal error: x', data: { errorName: 'ProviderModelNotFoundError' } }), 'ProviderModelNotFoundError');
assert.equal(acpTurnErrorCode({ code: -32000, message: 'provider authentication required' }), 'auth_required');
assert.equal(acpTurnErrorCode(new Error('x')), undefined);
console.log('runtimeErrorPresentation: Sprint 139 classifier corpus passes');

// ── Sprint 139 (R3–R5): the cards, from the kind and its data ──

assert.deepEqual(turnFailureCard({
  runtimeId: 'codex', kind: 'model', detail: { model: 'gpt-6.1-sol' }, sentence: '', names, fallbackModel: 'gpt-5.6-sol',
}), {
  title: "ChatGPT couldn't use GPT-6.1 Sol",
  message: "It isn't available in Ritemark right now. Switch to GPT-5.6 Sol, then send your message again.",
  action: {
    kind: 'use-model',
    label: 'Use GPT-5.6 Sol',
    tooltip: "Switch this chat to GPT-5.6 Sol. You'll need to send your message again.",
    modelId: 'gpt-5.6-sol',
  },
});
assert.deepEqual(turnFailureCard({
  runtimeId: 'codex', kind: 'model', detail: { model: 'gpt-5.6-sol' }, sentence: '', names, fallbackModel: 'gpt-5.6-sol',
}), {
  title: "ChatGPT couldn't use GPT-5.6 Sol",
  message: "It isn't available right now. Choose another model in the model menu, then send your message again.",
}, 'the default is the model that failed: no button (S26)');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'model', detail: { model: 'google/x' }, sentence: '' }), {
  title: "OpenCode couldn't use google/x",
  message: "It isn't available right now. Choose another model in the model menu, then send your message again.",
}, 'OpenCode has no catalog default, so no button (S28)');
assert.deepEqual(turnFailureCard({
  runtimeId: 'codex', kind: 'model', detail: { model: 'gpt-6.1-sol' }, sentence: '', names, fallbackModel: 'gpt-5.6-sol', switchedTo: 'gpt-5.6-sol',
}), { title: 'Now using GPT-5.6 Sol', message: "Send your message again when you're ready.", done: true }, 'after the switch: the new model, with the check');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'limit', detail: { billing: 'google', limit: 'credits' }, sentence: '' }), {
  title: 'Google stopped this request',
  message: 'Your Gemini API credits have run out. Add credits in Google AI Studio, then send your message again.',
}, 'an untrusted billing host gets words, not a button that would ask first (A3)');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'limit', detail: { billing: 'openai', limit: 'quota' }, sentence: '' }), {
  title: 'OpenAI stopped this request',
  message: "Your OpenAI API key has reached its quota. Check your plan and billing on OpenAI's platform, then send your message again.",
}, 'each company names where to go');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'limit', detail: { billing: 'anthropic', limit: 'credits' }, sentence: '' }), {
  title: 'Anthropic stopped this request',
  message: 'Your Anthropic API credits have run out. Add credits in the Claude Console, then send your message again.',
  action: { kind: 'open-billing', label: 'Open Claude Console', tooltip: 'Opens the Claude Console in your browser.', url: 'https://console.anthropic.com/settings/billing' },
});
assert.equal(trustedBillingUrl('anthropic'), 'https://console.anthropic.com/settings/billing');
assert.equal(trustedBillingUrl('google'), undefined);
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'plan', resetsAt: 'at 3:05 PM' }, sentence: '' }), {
  title: "You've used ChatGPT's limit for now",
  message: 'It can answer again at 3:05 PM.',
}, 'no other AI ready: no button');
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'plan' }, sentence: '', readyAlternative: 'claude-code' }), {
  title: "You've used ChatGPT's limit for now",
  message: 'Try again later.',
  action: { kind: 'use-runtime', label: 'Continue with Claude', tooltip: 'Continue this chat with Claude.', runtimeId: 'claude-code' },
}, 'another AI is ready: Continue with it, as the signed-out card does');
assert.equal(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'plan' }, sentence: '', readyAlternative: 'codex' })?.action, undefined,
  'never the same AI');
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'sign-in', sentence: 's' }), {
  title: 'ChatGPT needs you to sign in again',
  message: 'Your sign-in has ended. Sign in, then send your message again.',
  action: { kind: 'sign-in', label: 'Sign in to ChatGPT', tooltip: "Opens ChatGPT's sign-in page in your browser." },
});
// Sprint 181 (#746): ChatGPT on the API key set up in Codex: the refusal is the key's (the Experience lead's words)
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'sign-in', detail: { apiKey: true }, sentence: 's' }), {
  title: "OpenAI didn't accept the API key",
  message: 'ChatGPT here runs on the API key set up in Codex. Sign in with your ChatGPT account instead, or fix the key in Codex, then send your message again.',
  action: { kind: 'sign-in', label: 'Sign in to ChatGPT', tooltip: "Opens ChatGPT's sign-in page in your browser. ChatGPT then uses your account instead of the key." },
});
assert.equal(failureSentence({ runtimeId: 'codex', kind: 'sign-in', detail: { apiKey: true }, providerSentence: '' }),
  "OpenAI didn't accept the API key. ChatGPT here runs on the API key set up in Codex. Sign in with your ChatGPT account instead, or fix the key in Codex, then send your message again.");
assert.deepEqual(classifyRuntimeError('codex', 'unauthorized', { code: 'unauthorized', usesApiKey: true })?.detail, { apiKey: true }, 'on a key: the key detail');
assert.equal(classifyRuntimeError('codex', 'unauthorized', { code: 'unauthorized' })?.detail, undefined, 'on an account: the sign-in card as before');
assert.deepEqual(decodeRuntimeErrorDetail({ apiKey: true }), { apiKey: true }, 'a record keeps it');
assert.equal(decodeRuntimeErrorDetail({ apiKey: 'yes' }), undefined, 'only true');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'sign-in', detail: { billing: 'google' }, sentence: 's' }), {
  title: "Google didn't accept the API key",
  message: 'Check it in AI Settings, then send your message again.',
  action: { kind: 'open-key-settings', label: 'Open AI Settings', tooltip: 'Opens Ritemark Settings, where your API keys are.' },
});
assert.equal(turnFailureCard({ runtimeId: 'opencode', kind: 'sign-in', sentence: 's' })?.title, 'OpenCode needs a working API key', 'the company when known');
assert.equal(failureSentence({ runtimeId: 'opencode', kind: 'sign-in', providerSentence: '' }),
  'OpenCode needs a working API key. Check it in AI Settings, then send your message again.');
assert.equal(turnFailureCard({ runtimeId: 'claude-code', kind: 'sign-in', sentence: 's' }), null, "Claude's sign-in cards stay as they are");
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'network', sentence: 's' }), {
  title: "Ritemark couldn't reach ChatGPT",
  message: 'Check your connection, then send your message again.',
});
const anythingElse = failureSentence({ runtimeId: 'codex', kind: 'provider', providerSentence: 'The server is busy' });
assert.equal(anythingElse, "ChatGPT couldn't finish this request. The server is busy. Send your message again.");
assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'provider', sentence: anythingElse }), {
  title: "ChatGPT couldn't finish this request",
  message: 'The server is busy. Send your message again.',
}, "the provider's sentence once, under the heading");
const exited = failureSentence({ runtimeId: 'opencode', kind: 'provider', detail: { exited: true }, providerSentence: '' });
assert.equal(exited, 'OpenCode stopped unexpectedly. Send your message again.');
assert.deepEqual(turnFailureCard({ runtimeId: 'opencode', kind: 'provider', detail: { exited: true }, sentence: exited }), {
  title: 'OpenCode stopped unexpectedly',
  message: 'Send your message again.',
});
assert.equal(turnFailureCard({ runtimeId: 'codex', kind: undefined, sentence: 's' }), null, 'a 2.0 record: the sentence alone');

// No em dash in any card or sentence, and never Codex.
for (const runtimeId of ['claude-code', 'codex', 'opencode'] as const) {
  for (const kind of ['sign-in', 'limit', 'model', 'network', 'provider'] as const) {
    for (const detail of [undefined, { model: 'm' }, { limit: 'plan' as const }, { billing: 'google' as const, limit: 'credits' as const }, { exited: true as const }]) {
      const sentence = failureSentence({ runtimeId, kind, detail, providerSentence: 'Their words.' });
      const card = turnFailureCard({ runtimeId, kind, detail, sentence, fallbackModel: 'f', switchedTo: kind === 'model' ? 'f' : undefined });
      const words = JSON.stringify({ sentence, card });
      assert.ok(!words.includes('\u2014'), `no em dash: ${words}`);
      assert.ok(!/codex/i.test(words), `never Codex: ${words}`);
    }
  }
}

// The status line says nothing under a card with a way on, and "Failed" under any other (R3).
assert.equal(failureSilencesStatusLine('codex', 'model'), true);
assert.equal(failureSilencesStatusLine('opencode', 'limit'), true);
assert.equal(failureSilencesStatusLine('codex', 'sign-in'), true);
assert.equal(failureSilencesStatusLine('claude-code', 'sign-in'), false, "Claude's sign-in card is AgentResponse's (by failureKind)");
assert.equal(failureSilencesStatusLine('claude-code', 'network'), false);
assert.equal(failureSilencesStatusLine('codex', 'provider'), false);
assert.equal(failureSilencesStatusLine('codex', undefined), false);

// The outcome counts (R8) come from the same kinds.
assert.equal(turnOutcome('completed', undefined), 'arrived');
assert.equal(turnOutcome('cancelled', 'network'), 'stopped');
assert.equal(turnOutcome('failed', 'sign-in'), 'sign_in');
assert.equal(turnOutcome('failed', 'provider'), 'provider_error');
assert.equal(turnOutcome('failed', undefined), 'other');

// Records: unknown kinds and details are dropped, never an error (E2).
assert.equal(isRuntimeErrorKind('plan'), false, 'no plan kind before audit A1');
assert.equal(isRuntimeErrorKind('model'), true);
assert.deepEqual(decodeRuntimeErrorDetail({ model: 'gpt-x', billing: 'aws', limit: 'tokens', resetsAt: 42, future: true }), { model: 'gpt-x' });
assert.equal(decodeRuntimeErrorDetail('nope'), undefined);
assert.deepEqual(decodeRuntimeErrorDetail({ exited: true }), { exited: true });
assert.equal(decodeRuntimeErrorDetail({ exited: 'yes' }), undefined);
assert.equal(decodeRuntimeErrorDetail({ model: 'x'.repeat(300) }), undefined);
console.log('runtimeErrorPresentation: Sprint 139 card copy passes');

// ── Sprint 143 (#544, R3a): the busy card and the waiting line (experience 13, ritemark-dev 0e6911f) ──
{
  // The final error the app-server gave after the retries against the local 429 endpoint.
  const final = { message: 'exceeded retry limit, last status: 429 Too Many Requests', codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } } };
  const hints = codexTurnErrorCode(final);
  assert.deepEqual(hints, { code: 'responseTooManyFailedAttempts', httpStatus: 429 });
  const busy = classifyRuntimeError('codex', final.message, hints);
  assert.equal(busy?.kind, 'limit');
  assert.deepEqual(busy?.detail, { limit: 'busy' });
  assert.equal(busy?.sentence, 'ChatGPT is busy right now. It turned this request away several times. Send your message again in a few minutes.');
  assert.doesNotMatch(busy?.sentence ?? '', /exceeded retry limit|429/);
  // Codex's own rate-limit variant, and a 429 on the stream, are busy too.
  assert.deepEqual(classifyRuntimeError('codex', 'Rate limit reached', { code: 'rateLimitExceeded' })?.detail, { limit: 'busy' });
  assert.deepEqual(classifyRuntimeError('codex', 'x', { code: 'responseStreamDisconnected', httpStatus: 429 })?.detail, { limit: 'busy' });
  // A plan's limit keeps its own card.
  assert.deepEqual(classifyRuntimeError('codex', "You've hit your usage limit. Try again later.", { code: 'usageLimitExceeded' })?.detail, { limit: 'plan' });
  // A time from the service.
  const at = classifyRuntimeError('codex', 'Rate limit reached. Please try again in 6m59s.', { code: 'rateLimitExceeded' })?.detail?.retryAt;
  assert.ok(at && Math.abs(Date.parse(at) - Date.now() - 419_000) < 5_000, 'six minutes fifty-nine from now');
  assert.equal(serviceRetryAt('Please try again in 420 seconds.', 0), new Date(420_000).toISOString());
  assert.equal(serviceRetryAt('try again in 7 minutes', 0), new Date(420_000).toISOString());
  assert.equal(serviceRetryAt('try again later', 0), undefined);
  // "at …": a time of day is the person's own (local), one already past is tomorrow's; a zone or a date is kept.
  {
    const now = new Date(2026, 9, 27, 14, 0, 0).getTime();
    assert.equal(serviceRetryAt('Rate limit reached. Please try again at 3:12 PM.', now), new Date(2026, 9, 27, 15, 12).toISOString());
    assert.equal(serviceRetryAt('try again at 15:12', now), new Date(2026, 9, 27, 15, 12).toISOString());
    assert.equal(serviceRetryAt('try again at 3pm', now), new Date(2026, 9, 27, 15, 0).toISOString());
    assert.equal(serviceRetryAt('try again at 3:12 p.m.', now), new Date(2026, 9, 27, 15, 12).toISOString());
    assert.equal(serviceRetryAt('try again at 12:05 AM', now), new Date(2026, 9, 28, 0, 5).toISOString(), 'past today: tomorrow');
    assert.equal(serviceRetryAt('try again at 9:30', now), new Date(2026, 9, 28, 9, 30).toISOString(), 'past today: tomorrow');
    assert.equal(serviceRetryAt('try again at 3', now), undefined, 'a number alone is not a time');
    assert.equal(serviceRetryAt('try again at 3 apples', now), undefined);
    assert.equal(serviceRetryAt('try again at 25:00', now), undefined);
    const utcNow = Date.UTC(2026, 9, 27, 12, 0, 0);
    assert.equal(serviceRetryAt('Please try again at 13:12 UTC.', utcNow), new Date(Date.UTC(2026, 9, 27, 13, 12)).toISOString());
    assert.equal(serviceRetryAt('try again at 2026-10-27T13:12:00Z', utcNow), '2026-10-27T13:12:00.000Z');
    assert.equal(serviceRetryAt('try again at 2026-10-25T13:12:00Z', utcNow), undefined, 'a time already gone');
    assert.equal(serviceRetryAt('try again at 2026-11-05T13:12:00Z', utcNow), undefined, 'more than a day away');
  }

  // The card: without a time, with one, with another AI ready; the status line says "Failed" under it.
  assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'busy' }, sentence: '' }), {
    title: 'ChatGPT is busy right now',
    message: 'It turned this request away several times. Send your message again in a few minutes.',
  });
  assert.equal(
    turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'busy', retryAt: '2026-10-27T13:12:00.000Z' }, sentence: '', formatTime: () => '3:12 PM' })?.message,
    'It turned this request away several times. Send your message again after 3:12 PM.',
  );
  assert.deepEqual(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'busy' }, sentence: '', readyAlternative: 'claude-code' })?.action, {
    kind: 'use-runtime',
    label: 'Continue with Claude',
    tooltip: 'Send your message to Claude instead.',
    runtimeId: 'claude-code',
    carryMessage: true,
  }, 'on the card nothing is waiting, so the tooltip says where the message goes');
  // On the waiting line the turn is still waiting: its tooltip says the wait stops.
  assert.deepEqual(continueWithAction('claude-code', 'waiting'), { label: 'Continue with Claude', tooltip: 'Stop waiting and continue this chat with Claude.' });
  assert.deepEqual(continueWithAction('opencode', 'card'), { label: 'Continue with OpenCode', tooltip: 'Send your message to OpenCode instead.' });
  assert.equal(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'busy' }, sentence: '', readyAlternative: 'codex' })?.action, undefined, 'never the same AI');
  assert.equal(failureSilencesStatusLine('codex', 'limit', { limit: 'busy' }), false, '"Failed" under the busy card');
  assert.equal(failureSilencesStatusLine('codex', 'limit', { limit: 'plan' }), true, 'the plan card keeps the line silent');
  assert.deepEqual(decodeRuntimeErrorDetail({ limit: 'busy', retryAt: '2026-10-27T13:12:00.000Z' }), { limit: 'busy', retryAt: '2026-10-27T13:12:00.000Z' });
  assert.deepEqual(decodeRuntimeErrorDetail({ limit: 'busy', retryAt: 'soon' }), { limit: 'busy' });
  assert.equal(turnOutcome('failed', 'limit'), 'limit');

  // The waiting line counts down in whole minutes, rounded up; "in a minute" from one minute left; no seconds, no "…".
  assert.equal(retryingLine('codex', 419_000), 'ChatGPT is busy. Trying again in 7 minutes.');
  assert.equal(retryingLine('codex', 360_001), 'ChatGPT is busy. Trying again in 7 minutes.');
  assert.equal(retryingLine('codex', 360_000), 'ChatGPT is busy. Trying again in 6 minutes.');
  assert.equal(retryingLine('codex', 61_000), 'ChatGPT is busy. Trying again in 2 minutes.');
  assert.equal(retryingLine('codex', 60_000), 'ChatGPT is busy. Trying again in a minute.');
  assert.equal(retryingLine('codex', 0), 'ChatGPT is busy. Trying again in a minute.');
  assert.equal(retryingLine('codex', undefined), 'ChatGPT is busy. Trying again soon.', 'the length unknown');
  for (const ms of [419_000, 60_000, undefined]) assert.doesNotMatch(retryingLine('codex', ms), /…|seconds| s\b|Codex/);
  // Continue with <AI> only while more than a minute is left.
  assert.equal(retryingOffersAlternative(419_000), true);
  assert.equal(retryingOffersAlternative(60_000), false);
  assert.equal(retryingOffersAlternative(undefined), false);
  console.log('runtimeErrorPresentation: Sprint 143 busy card and waiting line pass');
}

// ── Sprint 160 (#686): Google's 429 with a time to retry is the model's usage limit, not "Add credits" ──
{
  // The 429 body the Gemini API sends for a used-up quota: google.rpc.Status with QuotaFailure, Help and
  // RetryInfo (Google's error model, AIP-193), its message ending "Please retry in …". Google's own pages
  // name `429 RESOURCE_EXHAUSTED` without showing a body; this is its shape in public reports.
  const googleBody = (withTime: boolean) => JSON.stringify({
    error: {
      code: 429,
      message: 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. \n'
        + '* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-3.8-flash'
        + (withTime ? '\nPlease retry in 41.143481245s.' : ''),
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{
            quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
            quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
            quotaDimensions: { location: 'global', model: 'gemini-3.8-flash' },
            quotaValue: '10',
          }],
        },
        { '@type': 'type.googleapis.com/google.rpc.Help', links: [{ description: 'Learn more about Gemini API quotas', url: 'https://ai.google.dev/gemini-api/docs/rate-limits' }] },
        ...(withTime ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' }] : []),
      ],
    },
  });
  const names = { label: (id: string) => (id === 'google/gemini-3.8-flash' ? 'Gemini 3.8 Flash' : undefined) };
  const hints = { turnModel: 'opencode:google/gemini-3.8-flash', names };

  // With the time: a usage limit, the model named, the time kept.
  const before = Date.now();
  const timed = classifyRuntimeError('opencode', googleBody(true), hints);
  assert.equal(timed?.kind, 'limit');
  assert.equal(timed?.detail?.limit, 'plan', 'a usage limit, not a quota to pay for');
  assert.equal(timed?.detail?.billing, undefined, 'no billing page');
  assert.equal(timed?.detail?.model, 'google/gemini-3.8-flash');
  const retryAt = Date.parse(timed?.detail?.retryAt ?? '');
  assert.ok(retryAt - before >= 41_000 && retryAt - before < 47_000, 'forty-two seconds from now');
  // The sentence the record keeps has no time, which would read wrong later; the card shows it.
  assert.equal(timed?.sentence, "You've used Gemini 3.8 Flash's limit for now. Try again later, or use another model.");
  assert.doesNotMatch(timed?.sentence ?? '', /credits|AI Studio|RESOURCE_EXHAUSTED|429/);
  // Through OpenCode's ACP wrapper, and as the message alone or the RetryInfo alone.
  assert.equal(classifyRuntimeError('opencode', `Internal error: ${googleBody(true)}`, hints)?.detail?.limit, 'plan');
  assert.equal(classifyRuntimeError('opencode', 'You exceeded your current quota, please check your plan and billing details. Please retry in 41s.', hints)?.detail?.limit, 'plan');
  assert.equal(classifyRuntimeError('opencode', '{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"7s"}]}}', hints)?.detail?.limit, 'plan');

  // A key with no quota for the model ("limit: 0") is never "for now": waiting won't help, so the quota card.
  assert.deepEqual(
    classifyRuntimeError('opencode', `Internal error: You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: ${GEMINI_MODEL_IDS.NEON_4}\nPlease retry in 41s.`, hints)?.detail,
    { billing: 'google', limit: 'quota' },
  );
  // A daily quota: the model's limit, but Google's seconds are no real time, so the card gives none.
  assert.deepEqual(
    classifyRuntimeError('opencode', googleBody(true).replace('PerMinutePerProjectPerModel', 'PerDayPerProjectPerModel'), hints)?.detail,
    { limit: 'plan', model: 'google/gemini-3.8-flash' },
  );

  // Without the time: the quota card, as before.
  assert.deepEqual(classifyRuntimeError('opencode', googleBody(false), hints)?.detail, { billing: 'google', limit: 'quota' });
  // Google's spent credits stay a billing message, whatever else the text says.
  assert.deepEqual(
    classifyRuntimeError('opencode', 'Internal error: Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing. Please retry in 41s.', hints)?.detail,
    { billing: 'google', limit: 'credits' },
  );
  // Only Google's: OpenAI's quota is billing, with or without a time; ChatGPT's 429 is still busy.
  assert.deepEqual(
    classifyRuntimeError('opencode', '{"error":{"message":"You exceeded your current quota, please check your plan and billing details. Please retry in 20s.","type":"insufficient_quota","code":"insufficient_quota"}}', { turnModel: 'openai/gpt-5.6' })?.detail,
    { billing: 'openai', limit: 'quota' },
  );
  assert.deepEqual(classifyRuntimeError('codex', 'Rate limit reached', { code: 'rateLimitExceeded' })?.detail, { limit: 'busy' });

  // Google's duration words.
  assert.equal(googleRetryDelaySeconds('Please retry in 41.143481245s.'), 41.143481245);
  assert.equal(googleRetryDelaySeconds('Please retry in 1m3s.'), 63);
  assert.equal(googleRetryDelaySeconds('Please retry in 250ms.'), 0.25);
  assert.equal(googleRetryDelaySeconds('{\\"retryDelay\\": \\"12s\\"}'), 12, 'a detail quoted inside a message');
  assert.equal(googleRetryDelaySeconds('Please retry later.'), undefined);
  assert.equal(googleRetryDelaySeconds('retry in 5 minutes'), undefined, "not Google's words");
  // More than a day away: still the model's limit, with no time.
  const far = classifyRuntimeError('opencode', 'You exceeded your current quota. Please retry in 90000s.', hints);
  assert.deepEqual(far?.detail, { limit: 'plan', model: 'google/gemini-3.8-flash' });
  assert.equal(far?.sentence, "You've used Gemini 3.8 Flash's limit for now. Try again later, or use another model.");

  // The card (the Experience lead's words, 15 November).
  const now = Date.parse('2026-11-16T13:00:00.000Z');
  const formatTime = () => '3:12 PM';
  const card = (detail: Record<string, unknown>, extra: Partial<Parameters<typeof turnFailureCard>[0]> = {}) => turnFailureCard({
    runtimeId: 'opencode', kind: 'limit', detail, sentence: '', names, now, formatTime, ...extra,
  });
  const model = 'google/gemini-3.8-flash';
  assert.deepEqual(card({ limit: 'plan', model, retryAt: '2026-11-16T13:12:00.000Z' }), {
    title: "You've used Gemini 3.8 Flash's limit for now",
    message: 'It can answer again at 3:12 PM. Until then, use another model.',
  }, "with a time, in the person's own format; no other model and no other AI: no button");
  assert.equal(card({ limit: 'plan', model, retryAt: '2026-11-16T13:00:41.000Z' })?.message,
    'It can answer again in a minute. Until then, use another model.', 'under two minutes');
  assert.equal(card({ limit: 'plan', model, retryAt: '2026-11-16T13:01:59.000Z' })?.message,
    'It can answer again in a minute. Until then, use another model.');
  assert.equal(card({ limit: 'plan', model, retryAt: '2026-11-16T13:02:00.000Z' })?.message,
    'It can answer again at 3:12 PM. Until then, use another model.', 'two minutes is a time');
  assert.equal(card({ limit: 'plan', model, retryAt: '2026-11-16T12:59:00.000Z' })?.message,
    'It can answer again at 3:12 PM. Until then, use another model.', 'a time already past is never "in a minute"');
  assert.equal(card({ limit: 'plan', model })?.message, 'Try again later, or use another model.', 'no time');
  assert.equal(card({ limit: 'plan', model: 'google/gemini-unlisted' })?.title, "You've used this model's limit for now", 'the label unknown');
  assert.equal(card({ limit: 'plan' })?.title, "You've used this model's limit for now", 'no model');
  // The model card's Use <model> beside it; with no other model, another ready AI.
  const twoNames = { label: (id: string) => ({ [model]: 'Gemini 3.8 Flash', 'google/gemini-3.8-pro': 'Gemini 3.8 Pro' } as Record<string, string>)[id] };
  assert.deepEqual(card({ limit: 'plan', model, retryAt: '2026-11-16T13:00:41.000Z' }, { fallbackModel: 'google/gemini-3.8-pro', names: twoNames })?.action, {
    kind: 'use-model',
    label: 'Use Gemini 3.8 Pro',
    tooltip: "Switch this chat to Gemini 3.8 Pro. You'll need to send your message again.",
    modelId: 'google/gemini-3.8-pro',
  });
  assert.equal(card({ limit: 'plan', model }, { fallbackModel: model })?.action, undefined, 'never the model at its limit');
  assert.deepEqual(card({ limit: 'plan', model }, { readyAlternative: 'claude-code' })?.action, {
    kind: 'use-runtime', label: 'Continue with Claude', tooltip: 'Continue this chat with Claude.', runtimeId: 'claude-code',
  });
  assert.equal(card({ limit: 'plan', model }, { fallbackModel: 'google/gemini-3.8-pro', readyAlternative: 'claude-code' })?.action?.kind, 'use-model', 'another model first');
  assert.deepEqual(card({ limit: 'plan', model }, { fallbackModel: 'google/gemini-3.8-pro', switchedTo: 'google/gemini-3.8-pro', names: twoNames }), {
    title: 'Now using Gemini 3.8 Pro', message: "Send your message again when you're ready.", done: true,
  }, 'after the switch it says so, as the model card does');
  // ChatGPT's and Claude's plan cards keep their words.
  assert.equal(turnFailureCard({ runtimeId: 'codex', kind: 'limit', detail: { limit: 'plan' }, sentence: '' })?.title, "You've used ChatGPT's limit for now");
  assert.equal(failureSilencesStatusLine('opencode', 'limit', { limit: 'plan' }), true, 'the card speaks; the status line stays silent');
  // The sentence the record keeps (comment tasks, task cards) is the card's title with the no-time body, so
  // it never says "in a minute" days later, nor a time in the host's format (review finding 5).
  for (const retryAt of ['2026-11-16T13:12:00.000Z', '2026-11-16T13:00:41.000Z', undefined]) {
    assert.equal(
      failureSentence({ runtimeId: 'opencode', kind: 'limit', detail: { limit: 'plan', model, ...(retryAt ? { retryAt } : {}) }, providerSentence: '', names }),
      "You've used Gemini 3.8 Flash's limit for now. Try again later, or use another model.",
    );
  }
  // A record keeps the detail.
  assert.deepEqual(decodeRuntimeErrorDetail({ limit: 'plan', model, retryAt: '2026-11-16T13:12:00.000Z' }), { limit: 'plan', model, retryAt: '2026-11-16T13:12:00.000Z' });
  console.log('runtimeErrorPresentation: Sprint 160 usage limit passes');
}

// ── Sprint 180 PR 5 (R7): Gemini's failures, in the Experience lead's words (settings README, 4993a8d) ──
{
  const gemini = (raw: string, code?: string) => classifyRuntimeError('gemini', raw, code ? { code } : undefined)!;

  // Quota: Google's text, or a refusal; the plan limit's card with the overage sentence and Continue with
  const quota = gemini('You have exhausted your quota on this model.');
  assert.equal(quota.kind, 'limit');
  assert.deepEqual(quota.detail, { limit: 'plan', reason: 'quota' });
  // A wordless refusal arrives as Google's quota text (geminiTurnFailure); one in other words is never the quota card
  // (the Development manager's review of #1200): the provider card, in those words
  assert.deepEqual(gemini('You have exhausted your quota on this model.', 'refusal').detail, { limit: 'plan', reason: 'quota' });
  const safety = gemini("I can't help with that request.", 'refusal');
  assert.equal(safety.kind, 'provider');
  assert.deepEqual(safety.detail, { reason: 'refused' });
  // The Experience lead: sending a refused request again gets the same refusal, so no "Send your message again"
  assert.equal(safety.sentence, "Gemini couldn't finish this request. I can't help with that request.");
  assert.equal(turnFailureCard({ runtimeId: 'gemini', kind: 'provider', detail: safety.detail, sentence: safety.sentence })!.message, "I can't help with that request.");
  assert.match(gemini('Agent execution terminated due to error.').sentence, /Send your message again\.$/, 'other provider failures keep it');
  const quotaCard = turnFailureCard({ runtimeId: 'gemini', kind: 'limit', detail: quota.detail, sentence: quota.sentence, readyAlternative: 'claude-code' })!;
  assert.equal(quotaCard.title, "You've used Gemini's limit for now");
  assert.equal(quotaCard.message, "Your Google plan's limit resets after a while. Try again later, or continue this chat with another AI. If your plan allows use past its limit, that use can cost money. You turn that on or off in Google's Antigravity app.");
  assert.equal(quotaCard.action?.kind, 'use-runtime');
  assert.equal(quota.sentence, `${quotaCard.title}. ${quotaCard.message}`, 'the record keeps the card in one sentence');
  assert.ok(!quota.sentence.includes('exhausted'), "Google's raw text is never the heading or the body");

  // Credits
  const credits = gemini('Your AI credits balance is too low to continue.');
  assert.equal(credits.kind, 'limit');
  assert.deepEqual(credits.detail, { limit: 'credits', reason: 'credits' });
  const creditsCard = turnFailureCard({ runtimeId: 'gemini', kind: credits.kind, detail: credits.detail, sentence: credits.sentence })!;
  assert.equal(creditsCard.title, 'Your Google AI credits have run out');
  assert.equal(creditsCard.message, "Gemini stopped because the credits balance is too low. Add credits in Google's Antigravity app, or try again when your plan's limit resets.");
  assert.equal(creditsCard.action, undefined, 'with no other AI ready, no button');
  // The Experience lead's review of #1200: credits and region take the quota card's Continue with <AI>
  for (const shown of [credits]) {
    const card = turnFailureCard({ runtimeId: 'gemini', kind: shown.kind, detail: shown.detail, sentence: shown.sentence, readyAlternative: 'codex' })!;
    assert.deepEqual(card.action && { kind: card.action.kind, label: card.action.label }, { kind: 'use-runtime', label: 'Continue with ChatGPT' });
  }

  // Region and plan: today's provider kind with set sentences; the plan's card opens Google's plans
  const region = gemini('Account ineligible: location_not_eligible');
  assert.equal(region.kind, 'provider');
  const regionCard = turnFailureCard({ runtimeId: 'gemini', kind: region.kind, detail: region.detail, sentence: region.sentence })!;
  assert.equal(regionCard.title, "Gemini isn't available where you are");
  assert.equal(regionCard.message, "Google doesn't offer Gemini for your account's location yet. ChatGPT, Claude and open models still work here.");
  assert.equal(turnFailureCard({ runtimeId: 'gemini', kind: region.kind, detail: region.detail, sentence: region.sentence, readyAlternative: 'claude-code' })!.action?.label, 'Continue with Claude');
  assert.equal(regionCard.action, undefined, 'with no other AI ready, no button');
  const tier = gemini('Ineligible tier: free');
  const tierCard = turnFailureCard({ runtimeId: 'gemini', kind: tier.kind, detail: tier.detail, sentence: tier.sentence })!;
  assert.equal(tierCard.title, "Your Google plan doesn't include Gemini here");
  assert.equal(tierCard.message, 'Any paid plan works, such as Google AI Pro.');
  assert.deepEqual(tierCard.action && { kind: tierCard.action.kind, label: tierCard.action.label, url: (tierCard.action as { url: string }).url },
    { kind: 'open-link', label: "See Google's plans", url: 'https://one.google.com/about/google-ai-plans/' });

  // Blocked and verify: Google's own link as the button, only on google.com; otherwise the body alone
  const blocked = gemini('Your account is blocked due to a Terms of Service violation. Submit an appeal: https://support.google.com/antigravity/appeal?x=1.');
  assert.deepEqual(blocked.detail, { reason: 'blocked', link: 'https://support.google.com/antigravity/appeal?x=1' });
  const blockedCard = turnFailureCard({ runtimeId: 'gemini', kind: blocked.kind, detail: blocked.detail, sentence: blocked.sentence })!;
  assert.equal(blockedCard.title, 'Google has blocked this account for Gemini');
  assert.equal(blockedCard.message, 'Google says the account broke its terms. Only Google can lift it.');
  assert.equal(blockedCard.action?.label, "Open Google's appeal page");
  const elsewhere = gemini('Your account is blocked due to a Terms of Service violation. https://google.com.evil.example/appeal');
  assert.deepEqual(elsewhere.detail, { reason: 'blocked' }, 'a link off google.com is never kept');
  assert.equal(turnFailureCard({ runtimeId: 'gemini', kind: elsewhere.kind, detail: elsewhere.detail, sentence: elsewhere.sentence })!.action, undefined);
  const verify = gemini('Verify your account to continue. https://accounts.google.com/signin/continue?id=7');
  const verifyCard = turnFailureCard({ runtimeId: 'gemini', kind: verify.kind, detail: verify.detail, sentence: verify.sentence })!;
  assert.equal(verifyCard.title, 'Google needs you to verify your account');
  assert.equal(verifyCard.message, "Gemini works again once you've verified your Google account with Google.");
  assert.equal(verifyCard.action?.label, 'Verify with Google');
  // A record keeps only a google.com link
  assert.deepEqual(decodeRuntimeErrorDetail({ reason: 'verify', link: 'https://evil.example/x' }), { reason: 'verify' });
  assert.deepEqual(decodeRuntimeErrorDetail({ reason: 'nonsense', link: 'http://accounts.google.com/' }), undefined, 'https only; a reason this build knows');

  // Signed out mid-chat (agy's -32000): a card with Sign in
  const signedOut = gemini('Authentication required', 'auth_required');
  assert.equal(signedOut.kind, 'sign-in');
  const signedOutCard = turnFailureCard({ runtimeId: 'gemini', kind: 'sign-in', sentence: signedOut.sentence })!;
  assert.equal(signedOutCard.title, 'Gemini is signed out');
  assert.equal(signedOutCard.message, 'Sign in again, then send your message again.');
  assert.equal(signedOutCard.action?.kind, 'sign-in');
  assert.equal(failureSilencesStatusLine('gemini', 'sign-in'), true, 'under the sign-in card the status line says nothing');

  // The rest is every AI's: network, and Google's own sentence in the provider card
  assert.equal(gemini('fetch failed').kind, 'network');
  const other = gemini('Agent execution terminated due to error.');
  assert.equal(other.kind, 'provider');
  assert.equal(other.detail, undefined);
  assert.equal(turnOutcome('failed', quota.kind), 'limit');
  console.log('runtimeErrorPresentation: Sprint 180 PR 5 Gemini failures pass');
}
