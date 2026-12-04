# Sprint 181: technical plan

Each PR is extension-tier. PR 1 is written in full here; PRs 2 to 5 are outlined and detailed in this file when each starts, from what the PR before it leaves.

## Today (4 December 2026, main at 8c2662b)

- **The rule.** `runtime/availability.ts` (`deriveRuntimeAvailabilities`, Sprint 117 D12) turns three shapes into one state union (`checking | ready | needs-auth | auth-in-progress | needs-configuration | not-installed | broken | disabled | error`): Claude's `SetupStatus` (`agent/setup.ts`), ChatGPT's `CodexSidebarStatus` (`CodexRuntime.getCodexSidebarStatus`), OpenCode's key flags and model lists. The webview bundles the same file.
- **The host's read.** `UnifiedViewProvider.runtimeAvailability(id)` → `_probeRuntimeAvailability`, which branches on the runtime to fetch each shape. The welcome, Home, the status bar, the board, decks and ChatGPT pictures call it.
- **The sheet's read.** The webview gets `SetupStatus`, `CodexSidebarStatus` and `acp-providers` as separate messages and derives the same rule itself.
- **Change signals.** `onClaudeStatusInvalidated` (reasons include `login-started`, `status-refresh`), `onCodexStatusInvalidated`, and `secrets.onDidChange` for keys. Each surface subscribes to each. A probe with `refresh: true` replaces Claude's cached answer without any signal (#747); `anthropicKeyChanged` deliberately fires none, because `status-refresh` stops the sheet's sign-in poll.
- **`AgentRuntime.getStatus()`** returns `{ready, authState, version, diagnostics}`; one caller (`UnifiedViewProvider`, the conversation's runtime binding) reads it.

## PR 1: one answer and one event

No visible change. Everything below is in `extensions/ritemark/src`.

**1. `runtime/readiness.ts` (new, dependency-free so the webview may bundle it).**
- `type ReadinessHow = 'plan' | 'api-key' | null`: how the AI is connected; `plan` is a Claude.ai or ChatGPT sign-in, `api-key` a saved provider key (Claude's Anthropic key, ChatGPT's OpenAI key, OpenCode's keys).
- `interface Readiness extends RuntimeAvailability { how: ReadinessHow }`. Being a `RuntimeAvailability`, it goes wherever one goes today.
- `readinessOfClaude(status)`, `readinessOfCodex(status)`, `readinessOfOpenCode(input)`: today's `deriveClaude`, `deriveCodex` and `deriveOpenCode` moved here, each adding `how` (Claude `authMethod` `claude-oauth` → `plan`, `api-key` → `api-key`; Codex `chatgpt` → `plan`, `apiKey` → `api-key`; OpenCode `api-key` once a key is saved).
- `sameReadiness(a, b)`: equal `state`, `how` and `detail`. Diagnostics and versions don't count (#747's open question: what counts as a change).
- `availability.ts` keeps its exports; `deriveRuntimeAvailabilities` calls the three functions, so the webview's derive and the host's adapters share one rule. `availability.test.ts` passes unchanged.

**2. `runtime/readinessTracker.ts` (new).** `ReadinessTracker`: holds one runtime's last answer; `note(readiness)` stores it and calls its listeners only when it differs from the last (the first answer counts as a change). Shared by the three adapters, so the comparison is written once.

**3. `AgentRuntime` gains:**
- `readiness(options?: { refresh?: boolean }): Promise<Readiness>`, never rejecting: a failed read is `{ state: 'error', usable: false, detail: message, how: null }`, as `runtimeAvailability` does today.
- `onDidChangeReadiness(listener: (readiness: Readiness) => void): () => void`.
- `getStatus()` stays in PR 1 (its one caller moves in PR 2).

**4. The adapters.**
- **Claude (`ClaudeCodeRuntime`).** `agent/setup.ts` gains `onSetupStatusRead(listener)`: every completed, current probe publishes its status, `refresh` included (the hook #747 lacks). The runtime turns each into a `Readiness` and notes it. On its own change signals (`onClaudeStatusInvalidated`, and `anthropicKeyChanged`'s cache drop through a new no-event hook) it reads again once, after 250 ms, and only while it has listeners. This is a new event, not a `ClaudeStatusInvalidationReason`, so sign-in polls are left alone (#747's open question: which event).
- **ChatGPT (`CodexRuntime`).** `readiness()` wraps `getCodexSidebarStatus()`; every call of that method notes its answer; on `onCodexStatusInvalidated` it reads again the same way.
- **OpenCode (`AcpRuntime`).** `readiness()` from `isEnabled('opencode-integration')`, the provider-key flags and `modelCatalog.getByokProviderModels()`. The keys come through `registerByokFlagsReader` in `acp/acpReadiness.ts`, registered in `extension.ts` beside Claude's key reader (only booleans leave it). It reads again on a provider key's `secrets.onDidChange` (wired in `extension.ts`) and on a model-list change.

**5. `runtime/readinessHub.ts` (new).** `ReadinessHub` over the interactive registry: `read(id, options)`, `last(id)`, and one `onDidChange(({ ai, readiness }) => …)` gathering the three adapters' events. `UnifiedViewProvider` builds it with its registry and exposes it. `runtimeAvailability(id)` becomes `hub.read(id)`, and `_probeRuntimeAvailability` goes.

**Tests (in the `npm test` chain):**
- `readiness.test.ts`: each function for each state, with `how`; `sameReadiness` for each field.
- `readinessTracker.test.ts`: fires on the first answer and on a change, never twice for the same answer; a listener's error doesn't stop the others.
- The hub, in `readinessTracker.test.ts`: fake runtimes; one event per change with its AI; a read that throws gives `error`; the runtimes let go when it goes.
- `setup.test.ts`: a refreshed probe publishes its status, and a probe overtaken by an invalidation doesn't (#747's test: a refreshed answer that differs reaches the event).
- `registry.test.ts`'s guard still passes: no new hand-kept list of runtimes.

**Review:** High tier (sign-in state). **Risk:** a re-read after each change signal adds Claude CLI checks; `getSetupStatus` shares an in-flight probe and its cache, and the re-read runs only while something listens (nothing in PR 1 except the hub's own users), so PR 1 adds at most one shared probe per signal.

## PR 2: every place reads it

Split in two on 4 December: **PR 2a** moves the welcome, Home and the status bar onto the hub's one event and adds Claude's #746 words (Settings moves with its sign-in in PR 3, since its own Codex app-server is rebuilt on ChatGPT's signals until then); **PR 2b** brings the sheet's one message, the runtime binding, and ChatGPT's key case, which needs a new failure classification. In 2a, Home's read-again 1.5 s after a ChatGPT login (#694) moves into `CodexRuntime`, so every place gets it.

Split again on 4 December: **PR 2b** is ChatGPT's key case alone (its turns carry `usesApiKey` from ChatGPT's last readiness `how`; a sign-in failure on a key gets `RuntimeErrorDetail.apiKey` and the Experience lead's card). **PR 2c** moves the sheet's availability onto one `agent:readiness` message: its three status shapes also carry Claude's repair actions, ChatGPT's account and OpenCode's model filter for their own views, and its startup ordering needs its own care. The runtime binding keeps `getStatus()`, which it reads for the runtime's version.


- The welcome (`welcomeHost`), Home (`GuidanceHost`), the status bar (`aiStatusItem`) and Settings listen to `hub.onDidChange` in place of the three signals; each keeps the signals it uses for sign-in progress (`login-started`, the poll ends), which are not readiness.
- The sheet: one `agent:readiness {ai, readiness}` message; `deriveRuntimeAvailabilities`' three inputs leave the webview's store, but the webview's own probe phases (`checking`) stay.
- The conversation's runtime binding reads `readiness()` in place of `getStatus()`; `getStatus()` and `RuntimeStatus` go if nothing else reads them.
- #746: the welcome reads `how`; a rejected key's status item points to the key in Settings. The Experience lead's words (4 December 2026), with the rule behind them: on an API key, never "sign in", only "ready with your API key" or "check your API key".
  - The welcome, once the check says ready on a key: "Claude is ready with your API key" in place of "Signed in to Claude"; the same for any AI whose `how` is `api-key` ("ChatGPT is ready with your API key"). An account sign-in keeps "Signed in to Claude" / "Signed in to ChatGPT".
  - The status bar's ready item (`aiStatusPolicy.ts`): its text stays "Claude ready"; its tooltip, `Signed in to ${label}` today, becomes "Claude is ready with your API key" on a key.
  - The status bar after Claude's key is refused: text "Claude: check API key"; tooltip "Anthropic didn't accept the API key. Check it in AI Settings."; a click opens the key in AI Settings (the chat card's "Open AI Settings" place), not the AI's sheet.
  - ChatGPT on a refused OpenAI key: text "ChatGPT: check API key"; tooltip "OpenAI didn't accept the API key Codex uses. Sign in with your ChatGPT account instead, or fix the key in Codex."; a click opens the AI's sheet, as today. ChatGPT's key is held by Codex's own login, not by Ritemark's AI Settings (that key reaches Codex only in an isolated test home).
  - ChatGPT's turn-failure card for the key case (new; the account case keeps "ChatGPT needs you to sign in again" unchanged): title "OpenAI didn't accept the API key"; message "ChatGPT here runs on the API key set up in Codex. Sign in with your ChatGPT account instead, or fix the key in Codex, then send your message again."; button "Sign in to ChatGPT", its tooltip "Opens ChatGPT's sign-in page in your browser. ChatGPT then uses your account instead of the key."
  - That tooltip's promise, checked in Codex 0.171's source (4 December 2026): a ChatGPT sign-in saves `auth.json` with `auth_mode: Chatgpt` in place of the API-key login (`login/src/server.rs`, `persist_tokens_async`), and the app-server ignores key variables in the environment (`AuthManager::shared_from_config(&config, enable_codex_api_key_env = false)`, `app-server/src/lib.rs`). The one exception, `forced_login_method = "api"` in the person's Codex settings, refuses the sign-in itself, so a sign-in that succeeds always moves ChatGPT to the account.
  - The Experience lead sees before-and-after shots of the welcome's step 2 line, the status item (text and tooltip) and ChatGPT's key-case card before PR 2 merges.

## PR 3: one way to sign in and out (outline)

- `AgentRuntime` gains `signIn()` (a running one is joined), `cancelSignIn()`, `signOut()`. Claude's are `claudeLogin.ts`'s; ChatGPT's `CodexRuntime.beginLogin`, its cancel and `logout`; OpenCode's `signIn()` answers "set up keys".
- Settings calls them; its own `CodexAppServer` and `CodexAuth` go, and its status reads come from the hub (#748). Source test: Settings constructs no app-server.

## PR 4: a rejected sign-in says so at once (outline)

- Claude: on the first rejected-key or ended-sign-in answer in a turn, Ritemark ends the turn and invalidates readiness (#742); a Flow step's activity limit stops counting retries. Checked against Anthropic's real API with a made-up key (not a credential).
- #464: check whether Codex 0.171's app-server reports a failed sign-in or a login cancel in a structured way; use it if so.

## PR 5: the approval card shows the change (#542, outline)

- The unified approval gate's file-change request carries the change from each runtime's own request (Claude's tool input, Codex's patch, ACP's `diff` content); the card shows added and removed lines, or "replaces the whole file (n → m lines)"; a folder request is labelled as one. High tier (permission handling).
