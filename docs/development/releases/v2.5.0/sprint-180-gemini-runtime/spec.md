# Sprint 180 Spec: Gemini as the fourth agent runtime

## Purpose

People whose AI is Gemini cannot bring it into Ritemark today, and writers will not commit to one AI company. This sprint lets a person sign in with their own Google account inside Google's own Antigravity agent and work in their folder with Gemini, as they do with Claude and ChatGPT. Ritemark launches Google's agent unmodified, never reads the token and never poses as another client.

## Principles

- Google's binary is launched unmodified, from the person's machine or from Google's channel. It is never bundled, never re-signed, never wrapped as a bare model.
- Ritemark never reads the token, the keychain entry or the agent's token files, calls no quota API of Google's, sets no fake environment and names itself honestly.
- Every runtime implements `AgentRuntime`; approvals go through the unified approval gate; Ritemark's tools come only from `src/runtime/ritemarkTools.ts` through `RitemarkToolsInjector`; model IDs live only in `src/ai/modelConfig.ts`.
- Nothing is stubbed and nothing existing is disabled. OpenCode's behaviour does not change.
- Interactive conversations only in 2.5. A person drives every turn.
- The engine is a choice, not a fact of the app: a role in 2.6 must be able to name this engine.

## Entry gate (not requirements; recorded results)

The live half of the spike needs Jarmo's Google sign-in at the Mac. Results go into `research/live-checks.md`, with the date, agy version and the run record. Nothing below is assumed.

| ID | Spike check | Pass means | Gates |
| --- | --- | --- | --- |
| E1 | 2: Keychain and logout | Sign-in finishes with no Ritemark code touching the link; the Keychain item (service `gemini`, account `antigravity`) appears with Google's own signature; no prompt storm; logout removes the item | PR 4 |
| E2 | 3: models | What a paid Pro, a free and a Workspace account each see in the session's model option; Neon's thinking levels (Low, Medium, High, Extra) as the `thought_level` option | PR 3 (models), PR 5 (messages) |
| E3 | 4: permissions and edits | With no `writeTextFile`, edits arrive as diffs in tool calls; permission options `allow_once`, `allow_always`, `reject_once` observed; edits land in the project; whether agy limits itself to the project folder; whether `readTextFile` is worth advertising | PR 3 |
| E4 | 5: Ritemark's tools | `ritemark_browser` and `ritemark_board` stdio servers passed in `session/new` load and run; whether `--process-per-session` is needed (expected no) | PR 3 |
| E5 | 6: errors | The real texts as ACP delivers them for quota, region, no subscription and, if reachable, the 403 suspension page; what `agy usage --json` reports | PR 5 |
| E6 | 7: processes and resume | One agent process serving several sessions works; `session/resume` after quitting Ritemark restores the conversation; memory of one shared process against one per conversation | PR 3 |
| E7 | 9: data use | Whether `--disable-telemetry` equals the Settings telemetry switch and what it covers | The manager's telemetry decision (taken again if the flag isn't Google's switch); PR 4 notice text |

Also before the release, not sign-in dependent: check 1 on macOS x64 and Windows x64 (start time, disk, what a killed process leaves in temp) is PR 2's acceptance.

## Requirements

### R1: Gemini is an engine beside the other three
As a person with a Google plan, I want to pick Gemini for a conversation as I pick Claude or ChatGPT, so I can work with the AI I already pay for.

Acceptance criteria:
- A fourth runtime id (`gemini`, label "Gemini") exists in `AgentId`, `RUNTIME_LABELS`, `RUNTIME_ORDER`, `RUNTIME_CAPABILITIES`, `createRuntime`, and in every interactive runtime split button (Jarmo's rule: every interactive agent action is a split button of the runtimes): the chat sheet, the task board's Give to agent, Home's guidance cards and any other. It stays out of the Flow and scheduled ones.
- Choosing Gemini, sending a message and receiving an answer works in a folder on macOS arm64, macOS x64 and Windows x64.
- Conversations are one session per conversation. A second conversation never receives the first one's output.
- The runtime's first-turn context (the AI's capability context and "About this project") is sent once per session, as for OpenCode.
- A saved choice of Gemini survives restart; a chat saved with a Gemini model that is no longer offered gets the usual substitution notice.

### R2: Ritemark finds or gets Google's agent, and never changes it
As a person, I want Ritemark to use the Antigravity CLI I already have, or fetch Google's own on request, so I install nothing by hand and my terminal and Ritemark share one sign-in.

Acceptance criteria:
- Resolution order: a path the person set in Settings; `agy` or `antigravity` on the person's PATH and Google's usual install locations; the copy Ritemark downloaded into user data.
- Download happens only when the person asks. The manifest is Google's updater manifest; only URLs under `storage.googleapis.com/antigravity-public/antigravity-cli/` are accepted; the archive's SHA-512 is checked against the manifest before unpacking; a mismatch deletes the file and reports it.
- The downloaded copy lives in Ritemark's user-data folder, is never inside the app bundle or `extensions/ritemark/binaries/`, and is never signed, patched or modified by Ritemark.
- The agent is accepted only if `initialize` answers with the expected agent name, protocol 1, `loadSession` and the `oauth-personal` method. A binary that fails this reports "This version of Google's agent is not one Ritemark can work with" and names the version.
- A person's own `agy` is never updated, replaced or configured by Ritemark. A downloaded copy gets the documented `AGY_CLI_DISABLE_AUTO_UPDATE=true`, and "Update" in Settings fetches Google's current release on request.
- macOS arm64, macOS x64 and Windows x64 each start the agent; start time and disk use are recorded.

### R3: Sign in and out with Google's own sign-in
As a person, I want to sign in with my Google account in my browser and sign out again, so Ritemark never holds my password or token.

Acceptance criteria:
- Sign-in calls ACP `authenticate` with `oauth-personal`. The agent opens the default browser itself. No Ritemark code receives, shows, catches or relays the sign-in link, the code or the callback. No `BROWSER` helper, no fake `SSH_CONNECTION`, no profile redirection.
- Ritemark never reads the keychain entry, the agent's token files or `~/.gemini` credentials, and never calls Google's quota endpoints.
- States shown: not signed in, waiting for the browser, signed in, cancelled (the agent's -32800 "Sign-in was cancelled"), failed.
- Sign-out calls the agent's own `auth.logout`. After it, the next prompt asks for sign-in.
- If the person is already signed in through their own `agy`, Ritemark shows "signed in" without asking again, learning it only from the agent's answer to `session/new`.
- Ritemark announces itself as Ritemark in `clientInfo`.

### R4: Edits go through approval and land in the folder
As a person, I want every change Gemini makes to my files to wait for my yes when I am in Manual mode, so nothing changes silently.

Acceptance criteria:
- The runtime does not advertise `writeTextFile` in `initialize`, so agy writes diffs, not whole files. The ACP client's capabilities become per-agent; OpenCode still advertises what it does today.
- Permission requests (`allow_once`, `allow_always`, `reject_once`, and questions with fixed choices) become the unified approval gate's request. The card offers Approve and Reject only; "Always allow" is not offered, as for the other runtimes.
- Manual mode asks before each edit or command; Auto mode allows, as the two-axis policy defines for OpenCode. Plan-first is not offered for Gemini (no enforceable plan contract), via `capabilities.ts`.
- Edits land inside the conversation's project folder. If the entry gate shows agy can write outside it, the plan changes before PR 3 merges (see technical-plan.md, workstream 3, Files); this sprint does not ship a runtime that can write anywhere without the person knowing.
- The turn's changed files are listed from the completed edit tool calls' diffs (`acpTurnChanges`), and a file open in the editor refreshes through the file watcher without losing the person's unsaved edits.

### R5: Ritemark's tools work
As a person, I want Gemini to use the browser and the task board as the other AIs do.

Acceptance criteria:
- `RitemarkToolsInjector.acpMcpServers(groups)` supplies the tools in `session/new` and `session/resume`; no tool is implemented or copied for Gemini.
- Browser tools appear only when the `browser-agent-control` flag and macOS allow them, and board tools whenever the window has a task board, as for OpenCode.
- Browser and board tools never ask for approval, in any autonomy mode. A `set_deck_theme` call asks in Manual mode on the same card.
- Calls name `gemini` as the runtime in the board's records.

### R6: Models and thinking levels
As a person, I want to see the models my plan gives me and pick how hard Gemini thinks.

Acceptance criteria:
- The model list comes from the agent's own `model` option on `session/new`, merged with Ritemark's catalog the way OpenCode's live list is; the catalog has a `gemini` runtime key. Model IDs Ritemark itself names are in `src/ai/modelConfig.ts` only.
- The thinking choice uses the agent's `thought_level` option (Low, Medium, High, Extra) mapped onto `runtime/thinkingEffort.ts`, with the application awaited before the prompt, and fails closed to Auto without neighbouring-level coercion.
- A model the account cannot use is not offered; a free or Workspace account sees only what the agent lists.

### R7: Plain failures with a next step
As a person, I want to know in plain words why Gemini stopped and what to do.

Acceptance criteria:
- Each of these has a message and a next step in `runtimeErrorPresentation`: not signed in; sign-in cancelled; quota used up (`stopReason: "refusal"`); no subscription for the model (`SUBSCRIPTION_REQUIRED`); region not supported; Antigravity access suspended (the 403 page and its appeal); agent not found or not usable; agent crashed; network.
- Upstream failures that arrive as a chat message ending the turn (not an ACP error) are recognised and shown as failures, not as an answer.
- When the quota ends, the message says that if the person's Google "AI Credit Overages" is set to Always, their plan may spend paid credits, and where to change that in Google's settings.
- Raw agent text goes into the collapsed activity trace, never the headline.
- Messages come from the real texts recorded in the entry gate (E5), not guesses.

### R8: Interactive only; other engines untouched
As the product owner, I want Gemini kept to conversations a person drives.

Acceptance criteria:
- `capabilities.ts` has an `unattendedRun` member, set so that the three existing runtimes behave exactly as today (PR 6 reads how scheduled tasks pick a runtime and sets each value to match), and false for Gemini. Scheduled agents and every Flow step refuse Gemini by that member, with a message.
- Flow LLM nodes never run through the agent (that would be a raw model behind Ritemark's own loop).
- Opening one Gemini conversation never changes how Claude, ChatGPT or OpenCode conversations run. A test asserts OpenCode's `initialize` payload is identical before and after PR 1. PR 1 does not change how OpenCode is started: `AcpManager` builds its client as before and passes no `advertiseFs`.
- One person per sign-in: no feature of Ritemark shares a Google sign-in between people.
- No feature flag (Jarmo, 4 December, the deck's call 1): the runtime is on by default, like every Ritemark feature.

### R9: The notice about terms and data
As a person working with client documents, I want to know who governs this route and what Google may do with my prompts before I sign in.

Acceptance criteria:
- Before the first sign-in the person sees a plain notice: it is Google's own agent and sign-in; Google's terms govern it and Google may restrict it; on a personal plan Google may use interactions to improve its products and people may review them unless telemetry is off; running past the plan's quota can cost money if overages are on.
- The notice's words are the ones Jarmo approved in the 2.5 deck on 4 December. The data paragraph says Ritemark turns Google's telemetry off (the manager's decision), as E7 confirms.
- The notice appears again if the text changes, and can be read later in Settings.

### R10: Ready for roles
As the roadmap's 2.6, I want a role to name Gemini as its engine, so each role runs on the AI the person chooses.

Acceptance criteria:
- `createRuntime('gemini')` returns a working `AgentRuntime` with no reference to the webview; `getStatus()` answers (binary found, version, signed in or not) without the chat sheet.
- Models and thinking levels are addressable by the same composite value as other runtimes' (`gemini:<model>`), and sessions take their callbacks from `RuntimeSessionConfig`, so a non-chat caller can drive them.
- `capabilities.ts` is the only place where Gemini's "interactive only" is written; changing it to allow unattended roles is a one-line change plus tests.

## Non-Requirements

- No Linux. Workspace (`oauth-business`) is in, as Jarmo answered the deck's call 2 on 4 December, provided E1 and E2 show it works; otherwise it follows in the next release. No `gemini-api-key` or `agent-platform` sign-ins (the API-key case is already served by OpenCode with the person's Gemini key, #1062).
- No usage screen built on Google's quota API. If `agy usage --json` proves useful (E5), showing its output is allowed; reading the token is not.
- No scheduled agents, no Flows, no roles on Gemini.
- No `--process-per-session`, no HTTP MCP servers.
- No Gemini CLI (`gemini --acp`) route.
- No bundling, no Ritemark-owned download mirror, no change to `manifest.json`.
- No Plan-first for Gemini.

## Resolved Questions

- **2026-12-02:** Is the route allowed? The terms now permit wrapping the unmodified harness through ACP and headless use; forbidden are token use outside the runtime, raw-model-proxy use and shared plans.
- **2026-12-02:** Does the binary still unpack 1 GB per launch? No: agy 1.5.22 is a native 233 MB binary, 42 ms to `initialize` on macOS arm64.
- **2026-12-02:** Advertise `writeTextFile`? No: it turns diffs into whole-file writes.
- **2026-12-02:** HTTP or stdio MCP? Stdio, as `acpMcpServers` already does.
- **2026-12-02:** Who opens the sign-in browser? The agent.

## Open Questions

- Do the macOS x64 and Windows x64 builds start as fast, and what is the executable's name on Windows (`agy.exe` or `antigravity.exe`)?
- Does agy keep itself inside the project folder when it writes directly (E3)?
- Does Google's download carry a macOS quarantine flag when fetched by Node, and does Gatekeeper or SmartScreen object to a Google-signed binary started by Ritemark?
- Is the consumer data setting the same switch as `--disable-telemetry` (E7)?
- Does `agy acp` ever update itself (the spike saw no attempt in two runs)?
- Is the sign-in shared with the person's own `agy` in the Keychain as the spike's sources say (E1)?
- Jarmo's six decisions in sprint-plan.md.
