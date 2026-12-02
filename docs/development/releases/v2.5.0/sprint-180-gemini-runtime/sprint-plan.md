# Sprint 180: Gemini joins Claude and ChatGPT, on your own Google plan

Track: SDD (auto-detected: more than three user-facing requirements; a flow across the chat sheet, the extension host, a child process and the OS keychain; security-class edge cases such as who writes to disk and who holds the token). Override with: "use plain full track".
Release: v2.5.0 (delivery 1 of the agents roadmap; Jarmo's word of 25 November 2026 that 2.5's focus is this)
Release tier: extension (see "What would break the extension tier" below)
Branch: sprint-180-gemini-runtime (plan documents only; no code before Jarmo's yes)
Status: DRAFT, Phase 2 (PLAN). Number 180 assigned by the Development manager on 2 December. A row goes into the v2.5.0 release plan tracker when the Development manager writes that plan. Nothing here is approved.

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
- GitHub issue for this sprint: to be opened under milestone v2.5.0.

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
3. The `GeminiRuntime` adapter: sessions, models, thinking levels, approvals, Ritemark tools, changed files.
4. Sign-in and sign-out, with the terms and data notice.
5. Plain failures: quota, region, no subscription, suspension, overage cost.
6. Placement and guardrails: the runtime choice, kept out of Flows and unattended runs, flag as Jarmo decides, architecture doc, Windows and Intel Mac runs.

## Entry gate: the live half of the spike

Checks 2 (Keychain prompts, logout), 3, 4, 5, 6, 7 and 9 need Jarmo's own Google sign-in at the Mac. They are not assumed here. What each one gates is in spec.md "Entry gate". PRs 1 and 2 need no sign-in and can start as soon as the sprint is approved. PRs 3 to 5 do not start until the check that shapes them is recorded in `research/live-checks.md` (created when the checks are run).

## Decisions that are Jarmo's

These are listed, not decided. Each needs his "yes" in his own words before the work they touch. The sprint plan itself is not "small" under the 20 November rule (a new feature area that sends to a new service), so the approval line below names Jarmo; a message from the Development manager is not that approval.

1. **Flag or no flag.** Rule: features are on by default unless Jarmo says otherwise. Is Gemini on for everyone from its first release, or does it start behind a feature flag (opt-in in Settings, with the notice first)? Facts for him: the terms now permit the route, which weakens the old reason for caution; what remains is a possible suspension of Antigravity access, data use on consumer plans, and Google changing its rules. If it starts behind a flag, PR 6 defines the flag in `src/features/flags.ts` and gates the runtime with `isEnabled`; if on, PR 6 records why no flag is needed.
2. **Data use on consumer plans.** Google may use consumer-plan interactions to improve its products and people may review them, unless telemetry is off. agy has `--disable-telemetry`. Does Ritemark pass it by default (client documents are safer; it may differ from what the person set in their own agy), or leave the person's own setting alone and only warn? Waits on check 9, which shows whether the flag equals the Settings switch.
3. **Unattended work.** The terms now name headless use "as a tool or subagent from another harness" as permitted. This sprint ships interactive conversations only: Gemini is not offered to scheduled agents or Flows. Flows' model steps stay off Gemini regardless, because they would use agy as a raw model behind Ritemark's own loop, which the terms forbid. Does Jarmo accept interactive-only for 2.5? Whether roles may run unattended on Gemini is the roadmap's own call 5 and belongs to 2.6.
4. **Google Workspace and Gemini Enterprise.** Many consultants sign in with a Workspace account. The agent offers `oauth-business`, whose prompts Google does not collect. Workspace accounts reportedly get only a small starter quota on the personal plan. Is `oauth-business` in 2.5 (one more sign-in button, one more set of account-type messages) or left out until people ask? The sprint plans for personal sign-in (`oauth-personal`) only.
5. **Ask Google in writing first?** The research said "best after written word from Google". The terms now say yes in writing on a public page. Does Jarmo still want a written reply from Google before the release goes out, given that the page carries no date and may change?
6. **Words that speak for another company.** The notice at sign-in (Google's terms govern; Google may restrict; data use; overage credits can cost money) and the name "Gemini" in the runtime choice go out only as Jarmo accepts them.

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
- **2026-12-02:** Sprint number 180 assigned (Development manager). Approval stays with Jarmo, not the Development manager, because the plan is not "small" under the 20 November rule.

## Approval

- [ ] Jarmo approved this sprint plan (in his own words)
