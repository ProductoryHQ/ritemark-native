# Release Plan — v2.5.0

**Status:** **Approved by Jarmo on 4 December 2026.** In the Development manager session he said "jah gemini kõigile ja workspace kontodele ei ole vaja google kinitust. 2.5 relese kinnitatud", and he confirmed it in the Chief of Staff session with "kinnitan 2.5" (ritemark-dev `decisions/log.md`, 2026-12-04). 2.4.0 was published on 2 December 2026.<br>
**Candidate:** feature complete on 5 December 2026: voice auto-detect (#1193), Gemini PR 5 (#1200) and PR 6 (#1201) are on `main`, with Team A's #1178, #1190 and #744, the runtime update (#1203: Claude Code 2.1.337, Codex 0.174.0, OpenCode 1.19.6) and the mode and thinking level in words (#1204). The release candidate is cut from the commit that carries this version bump, and `main` is frozen until publish. #1179, #1076, #768, #1108 and Sprint 181 PRs 2c, 3, 4 and 5 move to 2.6.<br>
**Target:** v2.5.0<br>
**Milestone:** v2.5.0 (GitHub milestone 21)<br>
**Tier:** Shell. Sprint 180 bundles Google's agent, and #1076 changes the Windows installer.<br>
**Platforms:** darwin-arm64, darwin-x64, win32-x64 and the Microsoft Store.<br>
**Teams:** two teams build this release, as a trial (ritemark-dev `governance/two-dev-teams.md`). The 🤖 Agents team builds Sprints 180–182. Team A, the Development manager, builds Sprint 183 and is merge and release captain for both.

## Release Thesis

The story lines are in pencil until Jarmo keeps or changes them (ritemark-dev `releases/v2.5.0/shape.md`).

**In public:**

> Use Gemini in Ritemark. Sign in with the Google account you already pay for, and Gemini works on your documents, just like ChatGPT and Claude.

**Inside the team:**

> 2.5: if Gemini is your AI, it now works in Ritemark, on the Google plan you already pay for.

## How 2.5 is built

The release shape is in `ritemark-dev` at `releases/v2.5.0/shape.md`. Gemini's PRs always go first. Each PR has an issue in the v2.5.0 milestone and is reviewed at the tier its changed paths set ([REVIEW.md](../../../../REVIEW.md)). The full test set runs on every PR and every merge to `main`.

## Sprints

| Sprint | Team | Issues | Scope | Status |
|---|---|---|---|---|
| 180 · Gemini on your own Google plan | Agents | #1163 | Google's own agent as a fourth runtime; the person signs in with Google inside it, and Ritemark never reads the token. Gemini for everyone, with no flag. Workspace accounts are in if the live checks E1 and E2 pass. The AI named Gemini offers only Gemini's models (Gemini 4 Neon, Carbon and Hydrogen), with thinking on the existing effort control at Medium by default; Claude through the Google plan and the agent's Orchestrator options are not offered (Jarmo, 4 Dec: "ei, 2.5-s ainult Gemini mudelid"). | PRs 1, 2, 3a, 6a, 3, 4a and 4b merged (#1166, #1167, #1171, #1172, #1185, #1187, #1189); Gemini is still `placed: false`. Left before the candidate: PR 5 (failures turned into the right cards) and PR 6 (placement). [plan](sprint-180-gemini-runtime/sprint-plan.md) |
| 181 · One answer to "signed in?" and "ready?" | Agents | #747, #746, #748, #742, #464, #542 | Every AI gives one readiness answer, announced from one place and read everywhere. The approval card previews a file change (#542). | Approved 4 Dec. PRs 1, 2a and 2b merged (#1173, #1174, #1176). PRs 2c, 3, 4 and 5 (#541, #703) go to 2.6 unless one is in before the candidate; none is needed to place Gemini. [plan](sprint-181-one-readiness/sprint-plan.md) |
| 182 · Speak your prompt | Agents | to be opened with the sprint | A microphone in the AI's prompt box, on the computer's own Whisper first, with a fast engine to follow if its test is done in time. | Approved into 2.5 on 4 Dec ("Yes, 2.5"; the blind test is ElevenLabs only). The plan is the Agents team's. Its engine side (`src/speech`, `useVoiceDictation`) is in Team A's folders, so those PRs come to the Development manager for review. PRs 1, 2a and 2b merged (#1183, #1186, #1191). Left: the prompt box detects the spoken language itself, with no language menu (Jarmo, 4 Dec: "nope. this is toooo crowded. we go for auto-detect. as claude does"); the editor keeps its picker. |
| 183 · Office fixes | A | #1177, #1179, #1178, #1190, #744, #1076, #768, #1108 | The two follow-ups to 2.4's themes, the notice toast, a chart's second axis title, a new document taking its title as its name, Windows "Open with", the conflict dialog's real choice, and a deck's folder folded under it. | PR 1 (#1184) and PR 8 (#1188, Home's ready card leads with the offer) merged. In 2.5 if merged before the candidate: #1179, #1178, #1190, #744. To 2.6 unless ready: #1076, #768, #1108. [plan](sprint-183-office-fixes/sprint-plan.md) |

#1154 (one theme library) shipped in 2.4 as Sprint 179. In 2.5 its follow-ups are #1177, and the issue closes when #1177 merges.

Release notes: each sprint's `release-notes-lines.md`, joined in `docs/releases/v2.5.0/release-notes.md` with the `release-notes` skill.

## Scope and cut line

Jarmo, 4 December 2026: "release now. I will test voice in RC", then, asked what he meant: "it meant we ship gemini in 2.5 without sandbox". Gemini ships with its current protections (the path gate, the command card, reads outside the project refused or asked); an operating-system sandbox comes later for all three AIs.

**The candidate is cut when these are on `main`:** the voice auto-detect PR, Gemini PR 5 and Gemini PR 6, about three days of the Agents team's work with reviews, so around Wednesday 9 December. Team A's small fixes listed under Sprint 183 go in if they are merged before that; everything else named above as "to 2.6" moves to 2.6's milestone when the candidate is cut.

## The candidate's test list (Gate 1 and Gate 2)

Beyond the usual release checklist:

- **Voice, Jarmo's own run** (the real microphone): in the prompt box, English, Estonian, a short Estonian prompt of one sentence, and mixed Estonian and English; the editor's dictation, with its language picker, unchanged.
- **Gemini on a fresh profile:** Get Google's agent, the notice, Sign in with Google, a chat on Gemini 4 Neon.
- **In that chat:** a write inside the project shows the approval card; a command shows the card with its command line and folder; a write outside the project is refused.
- **A second window:** the same sign-in state; Check again; the Details sheet.
- **Sign-out:** not yet tried live. Warn Jarmo first: Google's agent shares its sign-in with Google's Antigravity app, so signing out in Ritemark signs him out there too.
- **Windows x64 (and macOS x64 where a machine is at hand):** get Google's agent (download, hash and signature check) and one chat.
- **Not tested:** Workspace accounts (2.5 makes no Workspace claim; the Chief of Staff's decision), and quota or region failures, which can't be provoked on Jarmo's account; PR 5's tests replay those texts.

## Work outside sprints

None yet. Every piece of work gets at least a lightweight sprint plan (Jarmo, 19 November 2026).
