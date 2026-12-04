# Sprint 181: tasks

## Phase 1: one answer and one event, PR 1 (#747's test)
- [x] `runtime/readiness.ts`: `Readiness` with `how`, the three per-runtime functions moved from `availability.ts`, `sameReadiness`
- [x] `runtime/readinessTracker.ts`: last answer per runtime, listeners only on a change
- [x] `AgentRuntime.readiness()` and `onDidChangeReadiness`
- [x] Claude: `setup.ts`'s `onSetupStatusRead`; the runtime notes every read and reads again after its change signals
- [x] ChatGPT: `readiness()` over `getCodexSidebarStatus()`, every read noted
- [x] OpenCode: `readiness()` from its flag, key flags and model lists; `registerByokFlagsReader` in `extension.ts`
- [x] `runtime/readinessHub.ts`; `UnifiedViewProvider.runtimeAvailability` reads it; `_probeRuntimeAvailability` goes
- [x] Tests: `readiness.test.ts`, `readinessTracker.test.ts` (tracker, re-read, hub), `setup.test.ts`'s refreshed probe (#747)
- [x] `architecture.md`: one readiness answer

## Phase 2: every place reads it, PR 2 (#747, #746)
- [ ] The words for #746 from the Experience lead
- [ ] The welcome, Home, the status bar and Settings on `hub.onDidChange`
- [ ] The sheet on one `agent:readiness` message
- [ ] The runtime binding on `readiness()`; `getStatus()` gone if unread
- [ ] One dev run: the five places agree for each AI

## Phase 3: one way to sign in and out, PR 3 (#748)
- [ ] `signIn()`, `cancelSignIn()`, `signOut()` on each runtime
- [ ] Settings through them; its own app-server gone; source test
- [ ] Gemini: on the same three methods, if Sprint 180 PR 4 was built before PR 1

## Phase 4: a rejected sign-in says so at once, PR 4 (#742, #464)
- [ ] The first rejected-key answer ends the turn and invalidates readiness
- [ ] A Flow step's limit ignores retries
- [ ] A made-up key against Anthropic's real API: the card within seconds, in chat and in a Flow
- [ ] Codex 0.171: structured sign-in failure or login cancel? Use it, or record why not

## Phase 5: the approval card shows the change, PR 5 (#542)
- [ ] The change carried from each runtime's request
- [ ] The card: added and removed lines, or whole-file replacement; folder requests labelled
- [ ] The Experience lead sees the card first

## Runs that close issues
- [ ] #703: a Windows cold start (2.3 checklist row 25), by the Windows session
- [ ] #541: a real Anthropic key (2.3 checklist row 26), saved by Jarmo

## Close-out
- [ ] The Development manager: sprint number and order in 2.5; #434 closed or kept
- [ ] CHANGELOG and release-notes input
