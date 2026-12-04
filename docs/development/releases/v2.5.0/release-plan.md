# Release Plan — v2.5.0

**Status:** **Approved by Jarmo on 4 December 2026.** In the Development manager session he said "jah gemini kõigile ja workspace kontodele ei ole vaja google kinitust. 2.5 relese kinnitatud", and he confirmed it in the Chief of Staff session with "kinnitan 2.5" (ritemark-dev `decisions/log.md`, 2026-12-04). 2.4.0 was published on 2 December 2026, so `main` is open.<br>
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
| 180 · Gemini on your own Google plan | Agents | #1163 | Google's own agent as a fourth runtime; the person signs in with Google inside it, and Ritemark never reads the token. Gemini for everyone, with no flag. Workspace accounts are in if the live checks E1 and E2 pass. The AI named Gemini offers only Gemini's models (Gemini 4 Neon, Carbon and Hydrogen), with thinking on the existing effort control at Medium by default; Claude through the Google plan and the agent's Orchestrator options are not offered (Jarmo, 4 Dec: "ei, 2.5-s ainult Gemini mudelid"). | PRs 1, 2, 3a and 6a merged (#1166, #1167, #1171, #1172). PRs 3–5 move now that Jarmo's Google sign-in on the Mac mini is done (E2). [plan](sprint-180-gemini-runtime/sprint-plan.md) |
| 181 · One answer to "signed in?" and "ready?" | Agents | #747, #746, #748, #742, #464, #542 | Every AI gives one readiness answer, announced from one place and read everywhere. The approval card previews a file change (#542). | Approved 4 Dec. PRs 1, 2a and 2b merged (#1173, #1174, #1176). Next: 2c, 3 (Settings' sign-in, reviewed by Team A), 4 and 5. [plan](sprint-181-one-readiness/sprint-plan.md) |
| 182 · Speak your prompt | Agents | to be opened with the sprint | A microphone in the AI's prompt box, on the computer's own Whisper first, with a fast engine to follow if its test is done in time. | Approved into 2.5 on 4 Dec ("Yes, 2.5"; the blind test is ElevenLabs only). The plan is the Agents team's. Its engine side (`src/speech`, `useVoiceDictation`) is in Team A's folders, so those PRs come to the Development manager for review. PR 1 (the microphone on the computer's own engine) is being built. |
| 183 · Office fixes | A | #1177, #1179, #1178, #744, #1076, #768, #1108 | The two follow-ups to 2.4's themes, the notice toast, a chart's second axis title, a new document taking its title as its name, Windows "Open with", the conflict dialog's real choice, and a deck's folder folded under it. | Planned 4 Dec. [plan](sprint-183-office-fixes/sprint-plan.md) |

#1154 (one theme library) shipped in 2.4 as Sprint 179. In 2.5 its follow-ups are #1177, and the issue closes when #1177 merges.

Release notes: each sprint's `release-notes-lines.md`, joined in `docs/releases/v2.5.0/release-notes.md` with the `release-notes` skill.

## Work outside sprints

None yet. Every piece of work gets at least a lightweight sprint plan (Jarmo, 19 November 2026).
