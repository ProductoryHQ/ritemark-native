# Sprint 180 Tasks

Tick only when the change is on the sprint branch `sprint-180-gemini-runtime`. Branch is created first, after Jarmo's approval, before any code edit. Commit and PR titles carry requirement IDs, for example `feat(sprint-180): R4 no writeTextFile for Gemini`.

## Phase 0: Entry gate (Jarmo's sign-in at the Mac; results into `research/live-checks.md`)
- [~] E1 (4 Dec): sign-in works, tier in `_meta`; a sign-in not finished answers -32800 "Sign-in was cancelled" (spike run 02). Not run: the Keychain item (the team never reads the Keychain) and logout (Jarmo's no)
- [~] E2 (4 Dec): a Pro account's `model`, `thought_level` and `mode` options recorded; no free or Workspace account to try, so 2.5 makes no Workspace claim
- [x] E3 (4 Dec): edits through agy's own tools after a permission ask, with or without `writeTextFile`; options `allow_once`/`reject_once`; **agy writes outside the project once allowed**: Ritemark's gate keeps it in (PR 3, High tier)
- [x] E4 (4 Dec): a stdio MCP server in `session/new` loads and runs; tools are named `mcp_<server>_<tool>`; one process, no `--process-per-session`
- [~] E5 (4 Dec): `agy usage --json` recorded (weekly and 5-hour buckets); quota, region and no-subscription texts not reachable on a working Pro account
- [x] E6 (4 Dec): `session/load` in a new process restores the conversation, replaying the earlier turn first
- [~] E7 (4 Dec): not settled; the flag's help says only "disable telemetry"; a network-level check is still owed
- [x] Jarmo's answers to the deck's three calls recorded in sprint-plan.md Product Decisions, dated, in his words (4 December)

## Phase 1: ACP client per agent (R4, R8, R10), PR 1; needs no sign-in
- [x] `advertiseFs` option in `acp/acpClient.ts`, default unchanged; a file call not offered is refused before any handler
- [x] `authenticate()` and `logout()` in `acp/acpClient.ts`; `initialize()` returns name, version, auth methods (it already returned the whole `InitializeResponse`); `getAuthMethods()`, `supportsLogout()`, `ACP_ERROR`, `acpErrorCode()`
- [x] Golden test: OpenCode's `initialize` payload unchanged (PR 1 does not touch how `AcpManager` starts OpenCode; it passes no `advertiseFs`)
- [x] Tests for no-write config, `authenticate` and `logout` against the fake agent
- [x] Record whether `@agentclientprotocol/sdk` is bundled or external (extension-tier check): **external** (`esbuild.config.mjs`), so it ships only with a shell release. PR 1 changes no dependency: `authenticate` and `logout` are in the pinned 1.4.0, which v2.3.0 and v2.4.0 already ship

## Phase 2: Finding and getting Google's agent (R2), PR 2; needs no sign-in
- [x] `gemini/agyBinary.ts`: `resolveAgy`, `probeAgy`, `checkAgyHandshake`, `agyEnv`, `AGY_ACP_ARGS` (with `--disable-telemetry`)
- [x] `gemini/agyRelease.ts`: manifest fetch, URL allow-list, SHA-512, safe unpack, staging and move
- [ ] Google's code signature checked before the first launch, for every copy: `checkAgy` (signature, then handshake) is the only way to accept a copy and `downloadAgy` uses it on the staged download (PR 2); PR 3 calls it for the Settings, PATH and install-folder copies before any launch, then this is ticked
- [x] Setting for a custom path in `package.json` (`ritemark.gemini.agentPath`)
- [x] Tests: allow-list, hash mismatch, unsafe archive entry, resolution order, probe rejection reasons
- [x] Run on macOS arm64, macOS x64 and Windows x64 (3 December; Mac mini and CI "Gemini agent smoke"): start time, disk, killed-process leftovers, Windows executable name, quarantine and SmartScreen behaviour; into `research/live-checks.md`
- [x] Confirm no change to `binaries/agents/manifest.json`, signing scripts or installer

## Phase 3a: One runtime registry (R1, R8, R10), PR 3a; needs no sign-in (pulled ahead on 4 December)
- [x] `runtime/registry.ts`: one ordered `RUNTIME_ORDER`, checked at compile time against `AgentId`, and `isAgentId`
- [x] The extension host's hand-kept lists derive from it: availability, task board and hand-off ledger, guidance and the sheet's AI, ready request, Home, conversations (including saved models and the legacy migrator), comment tasks, welcome, AI status item, the sidebar's runtime map and runtime messages; the test refuses any other array, union or three-way comparison; the AI status item's probe order is a `PROBE_COST` table, and the webview's capability mirror gains `unattendedRun`
- [x] `unattendedRun` in `RUNTIME_CAPABILITIES` (true for the existing three), read by the scheduled agent handler and the Flow agent step
- [x] Test pinning each derived list, the labels, the capabilities and the scheduled tasks' `claude-code` default as they are today
- [x] `architecture.md`: one registry, and where `unattendedRun` is read

## Phase 6a: The webview's runtime lists (R1), PR 6a; needs no sign-in (pulled ahead on 4 December, the Chief of Staff's go)
- [x] The webview's `AgentId` and its hand-written unions are the host's `AgentId`; membership chains read `isAgentId`; label ternaries read `RUNTIME_LABELS`
- [x] Fallbacks that turned an unknown runtime into Claude keep doing so for every value they see today, written once through the registry
- [x] Card actors map to runtimes through one table in `taskBoard/cardTypes.ts`, used by the board host and the webview
- [x] `registry.test.ts`'s guard covers `webview/src`; each migrated list and fallback pinned
- [x] `webview.js` rebuilt

## Phase 3: The adapter (R1, R4, R5, R6, R10), PR 3; needs E2, E3, E4, E6 (recorded 4 December); High tier for the path gate
- [x] The approval gate keeps agy inside the project root whatever its permission ask says: the real path resolved (symlinks, `../`, `/private/tmp` aliases), anything outside refused; a test replays run 06's `../../` write to `/private/tmp` (E3)
- [x] `session/load`'s replay of earlier turns is never shown again as new text; test (E6). Ritemark uses `session/resume`, which replayed nothing live; an update during it is dropped (test)
- [x] The model list (Jarmo, 4 December, in the Experience lead's session: "ei, 2.5-s ainult Gemini mudelid"): under Gemini only Gemini 4 Neon, Carbon and Hydrogen, by their Gemini names; no Orchestrator options and no Claude models in 2.5 ("Claude through your Google plan" is Jarmo's product question, raised by the Experience lead); thinking on the control the other AIs' effort uses, Low/Medium/High/Extra mapped onto its words, Medium by default
- [x] agy's own `mode` kept at Default, so Ritemark's gate decides (E2)
- [x] `AgentId` gains `gemini`: one row in `RUNTIME_ORDER`, `RUNTIME_LABELS` and `RUNTIME_CAPABILITIES` (`unattendedRun: false`), and `createRuntime`
- [x] Where Gemini's turns render: widen `CodexConversationTurn.runtime` (the turn view's label then follows `RUNTIME_LABELS`) and the Claude/OpenCode view's starting-points name (`AgentView.tsx`), whichever view Gemini uses
- [ ] Usage events (left for the sprint's decision; Gemini's turns are not counted meanwhile): decide Gemini's place in `analytics/turnCounts.ts` `agentFamily` and `analytics/events.ts` `ai_answer_reacted.ai` (High tier; until then its turns are not counted)
- [x] `gemini/GeminiRuntime.ts`: sessions, process model, status, dispose (the shared ACP runtime on Google's profile)
- [x] Approval mapping through `UnifiedApprovalGate`; no `allow_always`
- [x] No `writeTextFile`; working directory is the project folder; E3's outcome written into the plan before merge
- [x] Tools through `RitemarkToolsInjector.acpMcpServers`, runtime id `gemini`; agy's `mcp_<server>_<tool>` board calls never ask
- [x] Changed files through `acpTurnChanges` (shared; agy's `diff` shape still to see in a live edit)
- [x] `noteGeminiModels()`, `gemini:<model>` value; IDs from `modelConfig.ts` only. The catalog `gemini` key moves to PR 6, with the picker
- [x] `thought_level` mapping table, applied before the prompt; Medium to start and after a model change
- [x] First-turn context once per session; resume per E6
- [x] Tests listed in technical-plan.md workstream 3, including the "no token or keychain read" source test

## Phase 4: Sign-in, sign-out, notice (R3, R9), PR 4; needs E1 and E7 (the deck answered call 2 and approved the notice text on 4 December; Workspace ships only if E1 and E2 show it works)
- [x] `gemini/geminiAuth.ts`: `signIn`, `signOut`, state machine (PR 4a)
- [x] Settings block and runtime-row readiness (PR 4b: the Experience lead's row, notice dialog and Details sheet; proof in `research/proof/pr-4b`)
- [x] `gemini/notice.ts` in Jarmo's words, versioned (PR 4a); acceptance read from globalState, written by PR 4b's dialog
- [x] Inline mark or text, no image file under `extensions/ritemark/` (Phosphor's `google-logo` in the icon set)
- [x] Tests: cancelled, already signed in through own agy, notice version (PR 4a); the dialog's re-show with PR 4b

## Phase 5: Failures (R7), PR 5; needs E5 (the notice text, with its overage wording, was approved in the deck on 4 December)
- [x] Classifications in `runtime/runtimeErrorPresentation.ts` from Google's own texts (agy 1.5.24's binary and changelog, since a working account can't produce them; `gemini/geminiFailures.ts`)
- [x] Chat-text failures and `stopReason: "refusal"` recognised (`failedTurn` on the ACP profile; OpenCode unchanged)
- [x] Blocked and verify with Google's own link (google.com only), the overage sentence, region, plan with "See Google's plans", credits, signed out with Sign in: the Experience lead's words (settings README 4993a8d, ebb6b64), on today's card kinds (the Development manager's smaller path)
- [ ] Optional `agy usage --json` button: left out of 2.5 (the smaller path); E5's clean output feeds #1050's usage display when that is built
- [x] Tests for each text and the unknown-text fallback; proof in `research/proof/pr-5`
- [ ] The Settings row's "Your Google plan doesn't include Gemini here" state gets the same "See Google's plans" button (the Experience lead, ebb6b64): the row has no such state yet (the sign-in check never sees that text), so after 2.5
- [x] PR 6: the webview's other runtime mappings that read a Gemini turn as ChatGPT's (`ActivityStatusLine.tsx`, `threadStatus.ts`, `store.ts`'s OpenCode check)

## Phase 6: Placement and guardrails (R1, R8, R10), PR 6
- [x] A failed Update says so: the Ready row keeps the working copy and adds one line, in words the Experience lead sets (the Development manager's review of #1189, 4 December); Update reads Try again
- [x] The status bar and the AI sheet count Gemini once it is placed: with only Gemini ready, the status bar must not read "No AI yet", and the sheet's "Almost there!" lists Gemini beside Claude and ChatGPT; shots in `research/proof/pr-6`
- [x] Gemini in every interactive runtime list (the model menu, Give to agent, Home's cards and Ask with); not in the Flow or scheduled ones (`unattendedRun: false`)
- [x] The webview's own runtime lists (sidebar store, types, conversation state, prompt queue, AI disclosure) take Gemini; the host's readers of `unattendedRun` are in PR 3a
- [x] No feature flag (Jarmo, 4 December): one line in `architecture.md` says why
- [x] `docs/development/architecture.md` updated (placement, the sheet and Home)
- [ ] Full scenario pass on macOS x64 and Windows x64
- [ ] Release notes input handed to `release-notes`

## Phase 7: QA and closeout
Manual QA matrix is `scenarios.md`, every scenario once on macOS arm64 and the (all) ones on x64 and Windows.
- [ ] Run focused automated tests
- [ ] Run `./scripts/validate-qa.sh`
- [ ] `qa-validator` sign-off (dev and prod build)
- [ ] Each PR: Risk and How to revert filled; `REVIEW.md` review at its tier with a Review record comment
- [ ] Walk every ticked task against the code before sprint end
- [ ] Update `docs/CHANGELOG.md`, the v2.5.0 release plan tracker and linked GitHub issues
- [ ] A dated copy of Google's terms and FAQ saved into `research/` for the release that ships this runtime (Jarmo, 4 December: no written reply from Google)
- [ ] Release tier re-checked: still extension (list in sprint-plan.md); if not, tell Jarmo
- [ ] After merge, `node ./scripts/worktree-hygiene.mjs --check` and report the REVIEW entries
