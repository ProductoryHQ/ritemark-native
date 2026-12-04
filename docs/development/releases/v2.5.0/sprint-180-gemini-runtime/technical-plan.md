# Sprint 180 Technical Plan

Shapes below are proposals. Where code and this plan disagree, change this plan first. Paths are under `extensions/ritemark/src/`. Read before PR 1: `docs/development/architecture.md` "Agent Runtime Architecture", "Unified Approval Gate", "Ritemark Tool Injection", and the OpenCode live-list section (Sprint 141).

## Architecture Overview

```
chat sheet (webview) ── agent-execute / agent-approve (unified messages) ──┐
                                                                            ▼
UnifiedViewProvider ── RuntimeRegistry ── GeminiRuntime (new, implements AgentRuntime)
                                              │ one RuntimeSession per conversation
                                              ▼
                                  AcpClient (made per-agent) ── stdio ──▶ agy acp (Google's binary, unmodified)
                                              │                                │ opens the browser itself,
                                              │ session/new mcpServers         │ keeps the token in the OS keychain
                                              ▼                                ▼
                         RitemarkToolsInjector.acpMcpServers          (Ritemark never reads either)
                         → out/browser/browserMcpAdapter.js (stdio)
```

Gemini is the second ACP runtime, so the plan reuses `acpClient.ts`, `acpTurnChanges.ts`, the stdio MCP adapter and the OpenCode live model list pattern, and adds an adapter of its own. `AcpRuntime` and `AcpManager` are built around one shared OpenCode process and API-key environment (`acpKeyEnv.ts`); they are not made generic. `GeminiRuntime` is a sibling that shares the lower pieces. If PR 3 shows a large copy of `AcpRuntime`, extract the shared part in PR 3 itself and keep OpenCode's tests green.

Only one new product id is introduced: `AgentId` gains `'gemini'`. The label is "Gemini". The id names the engine, not the vendor's current product name, so it survives Google renaming Antigravity.

## Workstream 1: ACP client per agent (R4, R8, R10), PR 1

`acp/acpClient.ts` today hardcodes `clientCapabilities.fs = { readTextFile: true, writeTextFile: true }`, defaults arguments to `['acp']` and has no `authenticate` call. Changes:

- `AcpClientConfig` gains `advertiseFs?: { readTextFile: boolean; writeTextFile: boolean }` (default both true, so OpenCode is unchanged); a file call not offered is refused before any handler. The config already had `env`; `clientInfo` stays Ritemark's.
- A method `authenticate(methodId: string): Promise<AuthenticateResponse>` that refuses a method the agent did not advertise and otherwise passes the agent's answer through, rejecting with the agent's own ACP error code (read with `acpErrorCode()`; `ACP_ERROR.authCancelled` is -32800). It has no timeout of its own: the SDK call takes no signal, so PR 4 adds a timeout or a dispose path, set by what E1 records. A method `logout(): Promise<boolean>` that sends `logout` only if the agent advertised it at `initialize`, returning false otherwise; on a client that is not running it throws.
- `initialize()` returns the agent's name, version, `authMethods` and capabilities to the caller for the compatibility gate in PR 2/3.
- Tests (`acpClient.test.ts`): OpenCode's `initialize` payload is the same as before (golden; how `AcpManager` spawns OpenCode is not changed by PR 1); an agent config with `writeTextFile: false` advertises none; `authenticate` and `logout` against the fake agent used by the existing tests.
- Confirm whether `@agentclientprotocol/sdk` is inside the esbuild bundle or an external (extension-tier question in sprint-plan.md).

## Workstream 2: Finding and getting Google's agent (R2), PR 2

New `gemini/agyBinary.ts` (pure where possible, vscode-free for tests) and `gemini/agyRelease.ts`.

```ts
type AgyLocation = { path: string; source: 'setting' | 'path' | 'known-location' | 'downloaded' };
resolveAgy(opts): Promise<AgyLocation | null>        // order from R2
probeAgy(path): Promise<{ ok: true; version: string } | { ok: false; reason: AgyRejectReason }>  // spawns, runs initialize, kills
fetchAgyManifest(): Promise<AgyManifestEntry>          // Google's updater manifest; per platform (darwin-arm, darwin-x64, win32-x64)
downloadAgy(entry, destDir, progress): Promise<AgyLocation> // URL allow-list, SHA-512 before unpack, delete on mismatch
```

- The URL allow-list is `storage.googleapis.com/antigravity-public/antigravity-cli/`; anything else is refused. The destination is the extension's global storage (user data), in a folder named by version, written to a staging name and moved after the hash and probe pass.
- Unpack with an archive reader that rejects unsafe entry paths (the same care as `fetch-agent-runtimes.mjs`), and mark the executable runnable. No `codesign`, no `xattr` edits, no patching.
- **Google's own signature, before the first launch** (Development manager's review): besides the SHA-512 against the manifest, the binary must carry Google's code signature. On macOS `codesign --verify --strict` passes and the Team ID is `EQHXZ8M8AV` (Developer ID Application: Google LLC, seen in the 2 December spike); on Windows the Authenticode signature is valid and its publisher is Google LLC. A mismatch refuses to launch, deletes the staged copy and says so plainly. A person's own `agy` on the PATH is checked the same way before Ritemark launches it. Ritemark never re-signs it.
- The executable name inside the archive was `antigravity` in the 2 December spike; `agy` on a person's PATH. PR 2 looks for both, and records the Windows name.
- The downloaded copy is started with `AGY_CLI_DISABLE_AUTO_UPDATE=true` (documented). A person's own agy is started with the person's environment.
- `--disable-telemetry` is passed by default (the Development manager's decision, 2 December), from one constant in one place.
- Tests: manifest parsing from a fixture, allow-list refusal, hash mismatch deletes, path traversal in archive refused, resolution order. A live smoke on all three platforms is PR 2's acceptance: start time, disk used and what a killed process leaves in temp, written into `research/live-checks.md`.
- No change to `binaries/agents/manifest.json`, the signing scripts or the installer.

## Workstream 3: The adapter (R1, R4, R5, R6, R10), PR 3

New `gemini/GeminiRuntime.ts` implementing `AgentRuntime` and `RuntimeSession`, registered in `runtime/runtimeFactory.ts`; `runtime/availability.ts` (`RUNTIME_ORDER`, `RUNTIME_LABELS`), `runtime/capabilities.ts` and `agent/types.ts` (`AgentId`) gain the id.

- **Process model.** One agent process per window serving many ACP sessions, the OpenCode shape, unless E6 shows trouble. The process is started lazily on the first session and restarted on exit with the next turn. If E6 shows resume or isolation problems, fall back to one process per conversation; the choice sits in one constructor option.
- **Capabilities.** `RUNTIME_CAPABILITIES.gemini = { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: false }`. `unattendedRun` is new (PR 6 gives it its readers).
- **Approvals.** `session/request_permission` goes through `UnifiedApprovalGate` exactly as `AcpRuntime` does. Mapping: `allow_once` on Approve, `reject_once` on Reject; the card has no "always" option, and the adapter never sends `allow_always`. Auto mode allows without a card; board and browser tool calls are allowed without asking (the same rule as `AcpRuntime`); `set_deck_theme` asks in Manual. Fixed-choice questions arrive as permission requests too and are shown through the same card path the OpenCode adapter uses for questions (confirm in E3).
- **Files.** The runtime does not advertise `writeTextFile`. The consequence is real: Ritemark's `acpFsProxy` (workspace containment, "no silent writes, ever") is not in the path, because agy writes to disk itself. Safety then rests on three things: agy's own permission requests in Manual mode, the session's working directory set to the project folder, and E3's recorded behaviour on writes outside it. If E3 shows agy writes outside the folder without asking, PR 3 does not merge as is; the options then are Jarmo's (advertise writes and accept whole-file edits, or refuse unsafe requests in the permission handler, or ship Manual-only). `readTextFile` is decided in E3 (reading through the proxy would show unsaved editor text; not needed otherwise).
- **Changed files.** `acpTurnChanges` reads the completed edit tool calls' diffs; E3 confirms agy's `diff` content has the same shape.
- **Tools.** `RitemarkToolsInjector.acpMcpServers(groups)` in `session/new` and `session/resume`; the board's `handleIpc` takes `runtimeId: 'gemini'`. The tool-name prefix the model sees (OpenCode shows `<server>_<tool>`) is read from E4, and no prompt text that names tools is hardcoded to OpenCode's. The browser's page for a turn is taken as OpenCode's is (page mid-turn); Gemini declares `browserContext: false` like OpenCode.
- **Models and thinking.** `ai/modelCatalog` gets a `gemini` runtime key: bundled baseline rows (in `bundledCatalog.ts`, IDs from `modelConfig.ts`), live rows from the `model` option of `session/new` through a `noteGeminiModels()` that mirrors `noteOpenCodeModels()`. Composite value `gemini:<model>`. Thinking: the semantic `thought_level` option, applied and awaited before the prompt, as OpenCode does (Sprint 112). Level names (Low, Medium, High, Extra) map to `low | medium | high | xhigh`; the mapping is confirmed in E2 and lives in one table in the adapter.
- **Context.** `buildAcpPromptText`-style first-turn prefix, once per session, reused from the ACP path.
- **Resume.** `session/resume` after restart if E6 shows it works; otherwise a fresh session with the conversation's text as context, and the loss is shown as the existing "session reset" divider.
- **Env.** Process environment is the person's own plus, for a downloaded copy, the update switch. No fake variables. The OpenCode key environment (`acpKeyEnv.ts`) is not passed to agy.
- Tests: a fake ACP agent (extend the existing one) for session, permission mapping, no `writeTextFile`, tool servers in `session/new`, thought level, resume, crash restart; `capabilities` test; an architecture-invariant test that no file under `gemini/` reads a keychain or a token path (a grep-style test on the source, listing the forbidden strings).

### PR 4 build notes (4 December 2026)

- **Split in two.** PR 4a is the host: `gemini/geminiAuth.ts` (check, sign in, cancel, sign out), `gemini/notice.ts` (Jarmo's words from the 2.5 deck's notice slide, version 1, without "Ritemark turns it off for you." until E7), readiness from the sign-in once Gemini is placed, a restart of the agent after a sign-in or sign-out, and `clientInfo` "Ritemark" for agy (OpenCode's `initialize` payload is pinned unchanged). PR 4b is the Settings row, the notice dialog and the Details sheet, to the Experience lead's design of 4 December (`product/design/experience/experiences/settings/README.md`, "Gemini's row").
- **Signed in or not** is agy's answer to a throwaway `session/new` (-32000 is signed out), on a short-lived agy started from the same checked copy; the plan's name comes from `authenticate`'s `_meta.antigravity.tier.name`. A check never starts a sign-in, and a check overtaken by a sign-in changes nothing.
- **Sign-out** sends agy's `logout` only when agy advertises it; otherwise nothing is sent and the Details sheet says to sign out in Google's Antigravity app. Not verified live (Jarmo's no).
- **PR 4b (4 December).** The window has one `GeminiAuth`, shared by the chat's runtime and Settings, and a sign-in change restarts every Gemini agent the window runs.
  - `gemini/geminiSetup.ts` gives Settings its status: where agy is and whether it passed `checkAgy`, an update for Ritemark's own copy (Google's list, asked at most once an hour), the sign-in and the notice.
  - It runs Get Google's agent and Update through `downloadAgy`.
  - Sign-in comes only after the notice: the page sends the version accepted, and the host stores its own constant.
  - The page side is `settings/geminiRow.ts` (the row's words, every state tested), `GeminiNoticeDialog.tsx`, and Gemini's rows in `AiDetailsSheet.tsx`.
  - The row shows once Gemini is placed, or in a test-channel launch with `RITEMARK_QA_SHOW_GEMINI=1`.

### PR 3 build notes (4 December 2026, after the live checks)

- **Hidden until placed.** `AgentId` gains `gemini`, and with it every `RUNTIME_ORDER` list (PR 3a/6a). Several lists a person sees show every runtime: the board's Give split button (`BOARD_AGENTS`), Home's sign-in cards (`HOME_AI_IDS`, `AI_ORDER`), the sheet's starting places (`store.ts` waits for every id). Gemini must not appear there before its sign-in (PR 4) and placement (PR 6). So `RUNTIME_CAPABILITIES` gains `placed: boolean` (true for the three, false for `gemini`); every list a person sees filters by it, and PR 6 sets it to true. The registry test pins which lists filter; lists that only decode or store an id (conversations, the readiness hub, the status item's probe order) take every runtime.
- **The path gate (E3, High tier).** In the permission handler, before the gate is asked and before Auto allows: every path a tool call names (`locations[].path`, `rawInput`/`args` `Path`/`path`/`file_path`) is resolved to its real path (`fs.realpath` of the deepest existing ancestor, so `../`, symlinks and `/private/tmp` against `/tmp` all resolve) and refused with `reject_once` when it is outside the project's real root. **A command is never auto-allowed** (the Chief of Staff, 4 December): a shell command can write anywhere without naming a path the gate can see, so a tool call of ACP kind `execute` (agy's `run_command`, its command in `rawInput.CommandLine`; spike run 08) always gets the approval card with the full command, in Auto mode too; a test pins that Auto doesn't pass a `run_command`. The test replays run 06's `write_file` to `/private/tmp/agy-outside-check.md` titled `../../../../../../../../private/tmp/…`.
- **The replay shown once (E6).** While `session/load` runs, the session's updates are history, not new text: they are dropped (the conversation already holds them), and only updates after `session/load` returns reach the turn. Test with the fake agent replaying a turn.
- **Only Gemini models (Jarmo's word).** `noteGeminiModels()` keeps the `model` option's Gemini 4 Neon, Carbon and Hydrogen and drops the Orchestrators and the Claude models; the thinking control maps Low, Medium, High, Extra to `low | medium | high | xhigh`, Medium by default.
- **Shared, not copied.** `AcpManager` takes the agent's name for its messages, its advertised file calls, and whether OpenCode's `OPENCODE_PERMISSION` lever is set; `GeminiRuntime` reuses it with Google's agent (`gemini/agyBinary.ts` finds it) and `advertiseFs` off. OpenCode's tests stay green unchanged.
- **As built (4 December).** One `AcpRuntime`, an `AcpAgentProfile` per agent (`acp/acpProfile.ts`; OpenCode's is the default), and `GeminiRuntime` is `AcpRuntime` on Google's profile (`gemini/geminiProfile.ts`) rather than a sibling class: the profile carries the name, the model prefix, finding and checking agy (`checkAgy` on every copy, remembered by path, size and time), the env (no keys), the file calls (none), the permission rule (`gemini/geminiPermission.ts`), the models Ritemark offers and Medium to start. Three findings changed the build: agy names Ritemark's tools `mcp_<server>_<tool>` with the title `Run …` (run 04), so `isBoardToolPermission` recognises that form; a command's `Cwd` counts as a path for the gate; and agy resets thinking to High on a model change, so Medium is applied again after one. The catalog `gemini` key is not added in PR 3: `noteGeminiModels()` keeps the live list in `gemini/geminiModels.ts`, and the picker reads it when Gemini is placed (PR 6). Readiness is `disabled` until PR 4. Usage events stay as they are (Gemini's turns not counted) until the sprint decides, High tier.
- **Review round 1 (the Development manager, High, 4 December).** Six Important findings and the nits, all fixed in one commit:
  - The agent's `ask` now wins over the board's fast allow. Gemini's board tools are matched by exact name only, never by a title, a command or a change.
  - The path gate walks the whole raw input, follows dangling symlinks, refuses `~`/`$`/`%` and anything it can't resolve, and a change naming no path asks.
  - agy's `mode` is pinned to `default`.
  - The card shows a command's folder, and array commands keep their quoting.
  - What agy does with reads and modes was checked live (`research/live-checks.md`).
- **Review round 2 (4 December).**
  - A read or search ask with no gated path now asks, as a change does.
  - Ritemark's own tools are gated on their path keys only (their words are not paths).
  - A `file:` URL is decoded and any other scheme refused.
  - agy's mode is set before every prompt whatever the cache says, and a failed re-pin mid-turn cancels the turn.

## Workstream 4: Sign-in, sign-out and the notice (R3, R9), PR 4

- `gemini/geminiAuth.ts`: `signIn()` calls `client.authenticate('oauth-personal')` and maps -32800 to `cancelled`. It does not set a `BROWSER` variable and does not parse agent output for links. Signed-in state comes from whether `session/new` answers or fails with -32000, and from `getStatus()`.
- `signOut()` calls `client.logout()`; where the agent lacks it, the Settings text says how to sign out in Google's own app.
- Settings UI: a Gemini block in the same place as Claude and ChatGPT sign-ins: status, Sign in, Sign out, Get Google's agent, Update, the path setting, the notice. The AI sheet's runtime row shows Gemini's readiness through the same availability model (`availability.ts`: ready, needs sign-in, needs setup, unavailable).
- Notice text lives in one file (`gemini/notice.ts`) with a version number, so a change re-shows it. Accepted version in globalState. The words are Jarmo's; PR 4 ships Jarmo's wording only.
- The webview shows a mark by text or inline SVG in the bundle, never an image file under `extensions/ritemark/`.
- Tests: auth state machine; cancelled; already signed in via own agy (no ask); notice versioning.

## Workstream 5: Failures (R7), PR 5

- `runtime/runtimeErrorPresentation.ts` gets `gemini` classifications built from E5's recorded texts: `sign-in`, `limit` with billing `google` (existing detail), `subscription`, `region`, `suspended` (new kind with an appeal link), `agent` (missing, not usable, crashed), `network`. Turns that end with a chat-message failure are detected by the recorded patterns and by `stopReason: "refusal"` for quota.
- The overage sentence is a variant of the existing Google credits card; the wording is Jarmo's.
- `agy usage --json` is optional: if E5 shows it reports quota cleanly, a "Check my plan's use" button runs Google's own command and shows its output. It is not read in the background and the token is not touched. If not clean, left out.
- Tests: each recorded text classifies; unknown text falls to a generic provider failure with the raw text in the trace.

## Workstream 6: Placement and guardrails (R1, R8, R10), PR 6

- Runtime choice and split button include Gemini in the order Claude, ChatGPT, Gemini, OpenCode (order is a small call to confirm; today `RUNTIME_ORDER` is claude-code, codex, opencode).
- `unattendedRun` readers: the scheduled-agent runner and the Flow engine's runtime choice. Read how scheduled tasks pick a runtime first (not yet read for this draft) and set the existing three runtimes' values so nothing changes for them. Flow LLM nodes never offer Gemini.
- Feature flag: none (Jarmo, 4 December, the deck's call 1); one line in architecture.md says why.
- `docs/development/architecture.md`: new "Gemini (Antigravity)" part in Agent Runtime Architecture; the "AS IS" comparison table gets a column; the per-runtime session table, approval axis table and tool injection list gain rows; the locked-decisions table row on agent runtimes is updated; "TO BE" notes the role engine choice.
- Platform runs: macOS x64 and Windows x64 full scenario pass (all-marked scenarios); Windows file-path and process-kill behaviour; record in `research/`.
- Release notes input (for `release-notes`, not written here): what people can do, in plain words.

## Choices to confirm (engineering, not Jarmo's)

- Id `gemini` and label "Gemini" (the headline's own word).
- Runtime order in the choice.
- One process for many sessions against one per conversation (E6).
- Whether `readTextFile` is advertised (E3).
- Whether Plan-first can ever be offered (not in 2.5).

## Keeping the per-role engine choice possible (for 2.6)

- The runtime is addressed by `AgentId` and the composite model value only; nothing in `GeminiRuntime` imports the webview or a provider class.
- `getStatus()` and sign-in state are readable without UI, so a role can check "can this engine run now?".
- `unattendedRun` in `capabilities.ts` is the single switch for whether a role may run on Gemini without a person present; Jarmo's roadmap call 5 and the terms read for each engine decide its value.
- The terms still forbid using agy as a raw model behind another loop: a role that runs on Gemini runs as an agy session with the role's instructions as the prompt and Ritemark's tools as MCP, never as a model call.

## Tests and manual smoke

Unit tests per workstream as above; `scenarios.md` is the manual matrix; `./scripts/validate-qa.sh` and the pre-commit hook at each PR. Each PR carries the template's Risk (review tier from `REVIEW.md` and the paths that set it) and How to revert. PR 2 (download, archive unpack, hash) and PR 4 (the token boundary) are likely the higher-tier ones; the merging session decides from `REVIEW.md`.
