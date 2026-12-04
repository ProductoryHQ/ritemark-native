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

## Phase 2a: the host's places read it, PR 2a (#747, #746 for Claude)
- [x] The words for #746 from the Experience lead (4 December, in technical-plan.md)
- [x] The welcome, Home and the status bar on the hub's one event (Settings moves with its sign-in in PR 3)
- [x] The welcome's step 2 line and the status item's ready tooltip say "ready with your API key" on a key
- [x] "Claude: check API key", its tooltip and its click to AI Settings; the sheet reports a refused key
- [x] ChatGPT's late re-read after a login (Home's #694 read-again) moved into its runtime
- [x] Review minors from #1173: a ChatGPT read overtaken by a sign-out isn't noted; the test doubles
- [x] Before-and-after shots for the Experience lead (`research/proof/pr-2a/`), and step 1's card, found in the run, fixed too

## Phase 2b: ChatGPT's key case, PR 2b (#746 for ChatGPT)
- [x] ChatGPT's refused key classified as the key's (`RuntimeErrorDetail.apiKey`, from ChatGPT's last readiness `how`)
- [x] ChatGPT's key-case card and sentence (the Experience lead's words); "ChatGPT: check API key" reported by the sheet
- [x] The runtime binding keeps `getStatus()`: it reads the runtime's version for continuation compatibility, which a readiness answer doesn't carry, and OpenCode's `getStatus().ready` (binary present) is not its readiness (a key and a model); no change
- [ ] Shots of ChatGPT's key-case card for the Experience lead

## Phase 2c: the sheet on one message, PR 2c
- [ ] The sheet's availability reads one `agent:readiness {ai, readiness}` per AI, so a new runtime adds no input shape to `RuntimeAvailabilityInput`; Claude's setup details, ChatGPT's account and OpenCode's model filter stay where their own views read them
- [ ] Startup and revision ordering kept (`agent:status-checking`, `_nextSidebarStatusRevision`)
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
