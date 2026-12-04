# Sprint 180: Gemini joins Claude and ChatGPT, on your own Google plan

Track: SDD (auto-detected: more than three user-facing requirements; a flow across the chat sheet, the extension host, a child process and the OS keychain; security-class edge cases such as who writes to disk and who holds the token). Override with: "use plain full track".
Release: v2.5.0 (delivery 1 of the agents roadmap; Jarmo's word of 25 November 2026 that 2.5's focus is this)
Release tier: extension (see "What would break the extension tier" below)
Branch: sprint-180-gemini-runtime (plan documents only; no code before Jarmo's yes)
Status: APPROVED by Jarmo on 3 December 2026, Phase 3 (BUILD). PRs 1 and 2 merged; PR 3a (one runtime registry) in build from 4 December. Number 180 assigned by the Development manager on 2 December. A row goes into the v2.5.0 release plan tracker when the Development manager writes that plan. The deck's three calls were answered on 4 December. Live checks E1–E7 ran on 4 December at the Mac mini with Jarmo's own Google sign-in (Google AI Pro); results and the Chief of Staff's decisions on them are in `research/live-checks.md`. PR 3 is High tier for the path gate (E3). No Workspace claim in 2.5 (no account to try).

## SDD Artifacts

- [spec.md](spec.md): behaviour contract (source of truth), including the entry gate
- [scenarios.md](scenarios.md): BDD examples, which become the manual QA matrix
- [technical-plan.md](technical-plan.md): architecture and the six PRs
- [tasks.md](tasks.md): implementation tracker
- [sprint-plan.md](sprint-plan.md): this file, intent and status

Inputs: `releases/v2.5.0/shape.md`, `releases/v2.5.0/analysis/2026-11-25-gemini-by-subscription.md` (research), `agents-team/spikes/gemini-acp/README.md` (the 2 December spike, which overrides the research where newer), `agents-team/roadmap.md` (delivery 1).

## Goal

A person signs in with Google inside Google's own Antigravity agent (`agy acp`, launched unmodified) and works in their folder with Gemini the way they do with Claude and ChatGPT, on their own Google plan.

## Linked Issues

- #1062 (Neon through the person's own Gemini key): shipped in 2.4. It covers the research's pieces 1 and 2 and is not part of this sprint.
- #1163: this sprint, under milestone v2.5.0.

## What the spike changed since the research

- Google's terms now permit wrapping the unmodified harness through ACP and headless use. Still forbidden: using the OAuth token outside the official runtime, using agy as a raw model proxy for an external agent loop, one plan shared by several people. A violation means suspension of Antigravity access with an appeal, with no effect on the wider Google account.
- agy 1.5.22 is a 233 MB native binary that starts in 42 ms to `initialize`. It is no longer the 1 GB self-unpacking bundle, so the research's disk and start-time worries are small (macOS arm64 only so far; x64 and Windows still to measure).
- Advertising `writeTextFile` makes agy write whole files instead of diffs, so this runtime must not advertise it.
- Tools go as stdio MCP servers, which is what `RitemarkToolsInjector.acpMcpServers` already produces.
- The agent opens the browser itself for sign-in. `agy acp` made no update attempt in two runs.

## MVP Scope

One new runtime, `gemini`, in six PRs (detail in technical-plan.md):

1. The ACP client made per-agent (command, arguments, environment, which file capabilities it advertises, an `authenticate` step). OpenCode unchanged.
2. Finding Google's agent on the machine, or downloading it on request into user data, checked against Google's manifest, never re-signed.
3a. One runtime registry (pulled ahead of PR 3 on 4 December, needs no sign-in): one ordered list of runtimes that every hand-kept copy in the extension host derives from (except the usage events' allow-list, which PR 3 extends on purpose), and an `unattendedRun` capability that Flows and scheduled agents read. No behaviour change; adding Gemini then becomes one row.
6a. The webview's runtime lists (pulled ahead on 4 December, needs no sign-in): the chat sheet's, the board's and Home's own copies of the runtime list, labels and fallbacks read the host registry, and each card actor maps to its runtime through one table. No behaviour change; the split buttons themselves stay PR 6's.
3. The `GeminiRuntime` adapter: sessions, models, thinking levels, approvals, Ritemark tools, changed files.
4. Sign-in and sign-out, with the terms and data notice.
5. Plain failures: quota, region, no subscription, suspension, overage cost.
6. Placement and guardrails: Gemini in every interactive runtime split button, kept out of Flows and unattended runs, no feature flag (Jarmo, 4 December), architecture doc, Windows and Intel Mac runs.

## Entry gate: the live half of the spike

Checks 2 (Keychain prompts, logout), 3, 4, 5, 6, 7 and 9 need Jarmo's own Google sign-in at the Mac. They are not assumed here. What each one gates is in spec.md "Entry gate". PRs 1 and 2 need no sign-in and can start as soon as the sprint is approved. PRs 3 to 5 do not start until the check that shapes them is recorded in `research/live-checks.md` (created when the checks are run). **Recorded 4 December:** E3, E4 and E6 in full; E1, E2 and E5 in part (no Keychain read, no logout, no free or Workspace account, no reachable error texts); E7 open.

## Calls for Jarmo, in the 2.5 roadmap deck

**Answered 4 December 2026:** yes to all three recommendations; his words are under Product Decisions.

By Jarmo's rule of 24 November, he sees one release roadmap deck with at most three calls; sprint questions are the Development manager's. This plan rides in the 2.5 deck (the Development manager builds it, aimed at Friday 4 December). Its three calls, each with a recommendation:

1. **Gemini on for everyone from 2.5, with no flag?** Recommended: yes. His standing rule is features on by default, and it is opt-in anyway: nothing reaches Google before the person signs in and has seen the notice. If he wants a flag, PR 6 defines it in `src/features/flags.ts` and gates the runtime with `isEnabled`.
2. **Workspace accounts (`oauth-business`) in 2.5, or later?** Recommended: in, if live checks E1 and E2 show it works, because consultants, the first audience, mostly sign in with Workspace, and Google does not collect prompts on that sign-in. If later, the sprint ships personal sign-in (`oauth-personal`) only.
3. **A written reply from Google before the release, or not?** Recommended: no. The terms and FAQ now permit the route on a public page; instead, a dated copy of both pages is saved into `research/` at each release that ships this runtime.

The notice at sign-in (Google's terms govern; Google may restrict access; data use and telemetry; overage credits can cost money) and the label "Gemini" go into the deck as text for his yes, not as a separate call.

Smaller engineering calls are in technical-plan.md "Choices to confirm", not Jarmo's.

## What would break the extension tier

The sprint is extension-tier as planned: it adds only `out/**/*.js`, `media/webview.js` and `package.json`. It stops being extension-tier, and Jarmo is told before it goes on, if any of these turns out true:

- A change in `patches/` or the VS Code pointer (none is planned).
- The agent is bundled, listed in `extensions/ritemark/binaries/agents/manifest.json`, or re-signed by Ritemark's signing step. The plan downloads at runtime into user data instead.
- The ACP SDK (`@agentclientprotocol/sdk`, 1.4.0) needs a newer version for agy and that package is an esbuild external in `node_modules`. Not expected, since the handshake reports protocol 1; PR 1 checks whether the SDK is bundled or external.
- A Gemini logo or any other asset file under `extensions/ritemark/` (icons are not delivered by an extension release). The plan draws any mark inline in the webview bundle, or uses text.
- The Windows installer, or macOS entitlements, must change for Ritemark to start a Google-signed child process from user data (to confirm on a real Intel Mac and on Windows in PR 2 and PR 6).
- A new npm dependency that must be an esbuild external.

## Success Criteria

- [ ] The entry gate checks are recorded with real results (spec.md E1 to E7).
- [ ] Gemini appears beside Claude, ChatGPT and OpenCode and answers in a folder conversation on macOS arm64, macOS x64 and Windows x64 (R1).
- [ ] Ritemark uses the person's own `agy` or downloads Google's release on request, verified against the manifest, never bundled and never re-signed (R2).
- [ ] Sign-in is Google's own, in the browser the agent opens; Ritemark never reads the token or the keychain, and sign-out works (R3).
- [ ] Every file change passes through the unified approval gate in Manual mode and lands in the project; `writeTextFile` is not advertised (R4).
- [ ] Browser and board tools work, from the one registry only (R5).
- [ ] Models come from the agent and Ritemark's model config; thinking levels map (R6).
- [ ] Each failure in R7 shows a plain message with a next step.
- [ ] Gemini is not offered to Flows or unattended runs, and OpenCode behaves exactly as before (R8).
- [ ] The notice about terms and data shows before first sign-in (R9).
- [ ] The runtime can be created and asked its status without the chat sheet (R10).
- [ ] `docs/development/architecture.md` is updated.

## Product Decisions

- **2026-12-02:** Draft written. Track is SDD. The per-role engine choice of 2.6 is kept possible by R10 and by an `unattendedRun` capability that is false for Gemini in 2.5. Rationale: the roadmap builds roles on this runtime and wants the Checker able to run on another maker's engine.
- **2026-12-02:** Source of truth where documents disagree: the spike (2 December) over the research (25 November): terms now permit the route, the binary is small, no `writeTextFile`.
- **2026-12-02:** Sprint number 180 assigned (Development manager). The plan is not "small" under the 20 November rule, so its yes is Jarmo's: it rides in the 2.5 roadmap deck (Development manager, 2 December), and PRs 1–2 do not start before his yes there.
- **2026-12-02, the Development manager's decision (sprint questions are the manager's, 24 November rule):** interactive conversations only in 2.5. Gemini is not offered to Flows, scheduled agents or any unattended run; that keeps the scope inside the terms. Whether roles run unattended on Gemini stays the roadmap's call 5, for 2.6.
- **2026-12-02, the Development manager's decision:** Ritemark passes `--disable-telemetry` by default and the notice says so (locked decision "privacy first"; the first audience works on client documents). If live check E7 shows the flag is not the same as Google's own switch, the manager takes this again.
- **2026-12-02, the Development manager's review findings applied:** three calls for the deck instead of six asks; Gemini joins every interactive runtime split button and stays out of the Flow and scheduled ones; PR 2 checks Google's own code signature before the first launch.

- **2026-12-03:** Jarmo approved the plan directly, so PRs 1 and 2 start now rather than after the deck ("yes approved, start PR 1 and 2"). The live checks E1–E7 and the deck's three calls still gate PRs 3 to 6 as written.
- **2026-12-04, Jarmo's answers to the 2.5 deck** (in his own session, relayed word for word by the Development manager): "jah gemini kõigile ja workspace kontodele ei ole vaja google kinitust. 2.5 relese kinnitatud". In English: yes, Gemini for everyone and for Workspace accounts; no confirmation from Google needed; the 2.5 release is approved. He confirmed it again the same day in the Chief of Staff's session ("kinnitan 2.5"), logged in ritemark-dev `decisions/log.md` with `releases/v2.5.0/shape.md` marked approved (commit 78c50e1). What each call settles:
  1. **No flag.** Gemini is on for everyone from 2.5; PR 6 adds no flag, and `architecture.md` says why in one line (on by default, and nothing reaches Google before the person signs in and has seen the notice).
  2. **Workspace accounts (`oauth-business`) are in 2.5,** provided live checks E1 and E2 show they work. If they don't, personal sign-in (`oauth-personal`) ships first and Workspace follows: the deck's fallback, which he did not reject.
  3. **No written reply from Google before the release.** At each release that ships this runtime, a dated copy of Google's terms and FAQ is saved into `research/`.
  The notice text and the label "Gemini" were in the approved deck and are used as drafted. The notice's line that Ritemark turns Google's telemetry off stays only if E7 proves it, and the Experience lead sees the notice before PR 4 merges. The deck no longer gates PRs 4 and 6; the live checks still gate PRs 3 to 5.
- **2026-12-04, the Development manager's decision (sprint order is the manager's):** PR 3a is pulled ahead of the live checks. It takes PR 3's `RUNTIME_ORDER` and `RUNTIME_CAPABILITIES` with `unattendedRun`, and PR 6's "add `unattendedRun` readers; existing three unchanged", into one PR that needs no sign-in. Conditions: no behaviour change (order, labels, defaults and unattended paths stay exactly as they are, the scheduled tasks' `claude-code` default included), a test that pins each derived list as it is today, the tier by paths written in the PR's Risk section, and `architecture.md` updated in the same PR. The webview keeps its own copies of the list until PR 6, which puts Gemini into its split buttons.
- **2026-12-04, the Chief of Staff's go under CLAUDE.md rule 7** (Jarmo teaching, the Development manager moving to the Mac mini): PR 6a is pulled ahead of the live checks like PR 3a: PR 6's own work from the approved plan, with no change in behaviour. Jarmo asked through the Chief of Staff that the Agents team use Codex as a subcontractor when development needs it ("vaata kas agent team oskab kasutada vajadusel Codexit allhankijana"); PR 6a is its first task, run in this clone with `--sandbox workspace-write`, and its diff is read and owned by the Agents team. The review stays the Development manager's at the tier the paths set.

## Approval

- [x] Jarmo's yes, 3 December 2026, in the Agents team session, given directly instead of through the 2.5 roadmap deck: "yes approved, start PR 1 and 2". The deck's three calls (flag, Workspace, written reply) were answered on 4 December (Product Decisions).
