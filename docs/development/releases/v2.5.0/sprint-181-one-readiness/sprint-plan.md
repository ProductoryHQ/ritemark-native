# Sprint 181: one answer to "signed in?" and "ready?" for every AI

Track: full (lightweight docs: sprint-plan, technical-plan, tasks). No new user-facing feature; it moves who answers a question the app already asks, and fixes the places that answer it wrongly.
Release: v2.5.0, beside Sprint 180 (Gemini). Gemini's PRs always go first; this sprint fills their waits.
Release tier: extension (everything is under `extensions/ritemark/src` and `webview/src`; no patch, no binary, no shell path).
Branch: `sprint-181-one-readiness` for the plan documents; each PR on its own `sprint-181-prN` branch.
Status: APPROVED by Jarmo on 4 December 2026, with #542; Phase 3 (BUILD). Number 181 is pencil: the Development manager sets the number and the order inside 2.5 (its session is moving to the Mac mini; told when it is up).

## Goal

Every AI gives one answer to "signed in?" and "ready?", announced from one place when it changes, with one way to sign in and out, and every place that shows it (the welcome, Home, the status bar, the AI's sheet, Settings) reads that answer. A person sees the same thing about each AI wherever they look, at once, and how it is connected ("ready with your API key", not "signed in"). Gemini, Sprint 180's fourth runtime, then joins as one more adapter instead of a fourth way of asking.

## Linked Issues

| Issue | Closes by |
| --- | --- |
| #747 Claude's refreshed check changes the answer without an event | PR 1 (the event and its test), PR 2 (the welcome listens to it) |
| #746 The welcome says "Signed in" on an API key; a rejected key's status bar says "sign in again" | PR 1 (the answer says how), PR 2 (the words, the Experience lead's first) |
| #748 Settings signs in to ChatGPT through its own app-server | PR 3 |
| #742 A wrong Anthropic key retries for about 4 minutes | PR 4 |
| #703 Windows: Claude shown signed in (cmdkey) | Code fixed in 2.3 (Sprint 160 PR A); closed by a Windows cold-start run (2.3 checklist row 25) |
| #541 Claude signed out with a saved key | Code fixed in 2.3 (Sprint 160 PR A); closed by a real-key run (2.3 checklist row 26), the key saved by Jarmo |
| #464 The welcome's ChatGPT check reads Codex's error text | PR 4, only if bundled Codex 0.171 reports a failed sign-in in a structured way |
| #542 The approval card shows no preview of a file change | PR 5 (High tier) |
| Not closed: #496 (needs a Claude Free test account, Jarmo's), #434 (model choice, seen once in 1.14; proposed for closing as not reproduced, the Development manager's call) | |

## Why

Each AI is asked its own way: the one availability rule (`runtime/availability.ts`) is fed Claude's `SetupStatus`, ChatGPT's `CodexSidebarStatus` and OpenCode's key flags, and `UnifiedViewProvider._probeRuntimeAvailability` branches on the runtime to fetch each. Each place listens its own way: Home, the welcome, the status bar, the sheet and Settings subscribe separately to `onClaudeStatusInvalidated`, `onCodexStatusInvalidated` and the key store. ChatGPT's sign-in has two owners (Settings keeps its own app-server). The answer says `ready`, never how. `AgentRuntime.getStatus()` exists but only one caller reads it.

## MVP Scope

1. **One answer and one event.** `AgentRuntime.readiness()` and `onDidChangeReadiness`; each adapter answers for itself, including how it is connected; one readiness hub keeps each AI's last answer and fires one event when it differs. `UnifiedViewProvider.runtimeAvailability` reads the hub. No visible change.
2. **Every place reads it.** The welcome, Home, the status bar and Settings listen to the hub's one event; the AI's sheet gets the answer pushed instead of rebuilding it from three inputs. #746's words.
3. **One way to sign in and out.** `signIn()`, `cancelSignIn()`, `signOut()` on the runtime, a second call joining a running sign-in; Settings goes through them and its own Codex app-server goes.
4. **A rejected sign-in says so at once.** The first rejected-key or ended-sign-in answer ends the turn from Ritemark's side and changes the answer; a Flow step's limit no longer counts retries. #464's check.
5. **The approval card shows what a file change does (#542).** Added and removed lines, or "replaces the whole file (n → m lines)"; a folder request labelled as one; for every AI through the unified approval gate.

Detail: [technical-plan.md](technical-plan.md). Checklist: [tasks.md](tasks.md).

## With Sprint 180

- Whenever a Sprint 180 PR is unblocked (live checks E1–E7, then PRs 3 to 5), it goes first.
- If PR 1 is merged when Sprint 180 PR 4 (Gemini's sign-in) is built, `GeminiRuntime` implements `readiness()` and, after PR 3, `signIn()`/`signOut()`, and adds no branch anywhere else. If not, Sprint 180 PR 4 goes ahead on today's pattern and this sprint's PR 3 moves Gemini over with the other three.

## Out of Scope

- How much of the plan is left (#1050) and the late usage-limit card (#743, #1114).
- Any new sign-in surface; who may run unattended (Sprint 180 PR 3a's `unattendedRun`).
- Shell-tier work: if #742's retries can only change inside the bundled Claude Code, PR 4 stops at ending the turn from Ritemark's side.

## Success Criteria

- [ ] One readiness shape for every runtime; no place outside the adapters branches on the runtime to learn whether it is ready
- [ ] One event when an answer changes, and none when it doesn't (unit test, #747)
- [ ] The five places agree in one dev run: Claude signed in, Claude on a key, ChatGPT signed out, OpenCode with no key
- [ ] Settings has no Codex app-server of its own (source test, #748)
- [ ] A made-up Anthropic key shows the key card within seconds, in chat and in a Flow step (#742)
- [ ] The file-change approval card shows the change (#542)
- [ ] #703's Windows run and #541's real-key run recorded

## Product Decisions

- **2026-12-04, Jarmo (through the Chief of Staff, logged in ritemark-dev `decisions/log.md`, c89d5d4):** the readiness sprint goes into 2.5, with #542. His words: "lahe!", then "jah" to the Chief of Staff's "Kas see tähendab 'jah, mõlemad' … või 'ainult sprint'?". Gemini's PRs always go first. The sprint number and its order in 2.5 are the Development manager's. A real Anthropic key for the test run stays Jarmo's to save. Draft: ritemark-dev `agents-team/drafts/2026-12-04-one-readiness-answer.md`.

## Approval

- [x] Jarmo approved this sprint plan (4 December 2026, as above)
