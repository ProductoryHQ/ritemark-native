# Release Plan — v2.6.0

**Status:** draft by the Development manager, 8 December 2026. It is not approved; Jarmo's three calls are at the end. 2.5.0 was published on 8 December 2026.<br>
**Target:** v2.6.0<br>
**Milestone:** v2.6.0<br>
**Tier:** Shell. #1234 changes patch 018 (dialogs), and #1076 changes the Windows installer.<br>
**Platforms:** darwin-arm64, darwin-x64, win32-x64 and the Microsoft Store.<br>
**Teams:** the same two teams as 2.5. The 🤖 Agents team builds Sprints 184 and 186. Team A, the Development manager, builds Sprints 185 and 187–190 and is merge and release captain for both.

## Release Thesis

In pencil until Jarmo keeps or changes it.

**In public:**

> Every AI in Ritemark can use the same skills and tools, and you can see what each one can reach.

**Inside the team:**

> 2.6: one folder of skills for every AI, comments that go straight to the AI, and the rough edges 2.5's testing found in voice and decks.

## Sprints

| Sprint | Team | Issues | Scope | Status |
|---|---|---|---|---|
| 184 · Gemini takes comments | Agents | #1213 | @gemini in a comment's @ list, the same as Claude, Codex and OpenCode. | PR #1215 open, held for 2.6. |
| 185 · Send at once | A | (PR #1219) | A comment that names an AI is sent in one press, with a "Send to Claude now" line that remembers its choice. | Small plan approved 6 Dec (Development manager and Experience lead). PR #1219 open. |
| 186 · What each AI can reach | Agents | #1241, #541, #703 | All four steps (Jarmo, via Feedback triage: "Kõik 4, .agents/skills"): the table in Settings, the / list, the note when switching AI, and project skills and connectors for every AI from one shared `.agents/skills` folder. Design: ritemark-dev 4290ae1. Also Sprint 181's two sign-in leftovers. | To plan. The main sprint of 2.6. |
| 187 · Decks | A | #1223, #1235, #1236, #1242, #1108 | Slide thumbnails in the slides panel; the session start time takes 9:30, 9.30, 930, 0930 and 10 and sits on top; an edited slide on a published page stays an edit, not a removal; a section slide's thumbnail shows 0 min; a deck's folder folds under it. | To plan. #1236's likely cause: the published page keys a slide by its title. |
| 188 · Voice | A | #1240, #1238, #1237, #1232, #1221 | Prompt-box dictation on Windows from 40–65 s to about 10 s (a known language, a fitted audio window, threads with headroom); Esc and Enter after a mouse start; a space before dictated words; dictating a comment; the Parakeet test against Whisper. | To plan. #1240 first: Jarmo found it unusable on Windows. |
| 189 · Dialogs and Project home | A | #1234, #1231, #1230 | Dialog buttons on one row, Cancel as a text button on the left, the main action last (design ritemark-dev e253a50). Project home redesign (design ritemark-dev db623e4). After Reject, the row stops saying the folder may not exist. | To plan. #1234 is shell-tier (patch 018). |
| 190 · Office leftovers | A | #1179, #1076, #768 | A notice without an empty second row; Windows "Open with" keeps Ritemark; a document conflict lets you choose. | Carried over from 2.5's Sprint 183. #1076 is shell-tier (installer). |

Also held for 2.6, merged once each has a review record at its current head: #1208, #1209, #1211, #1216 and #1239 (#1237's fix, which Sprint 188 takes over).

## Order

Gemini's and #1241's PRs come first, as Gemini's did in 2.5. In Team A, #1240 comes first, then decks. Each PR has an issue in the v2.6.0 milestone and is reviewed at the tier its changed paths set (REVIEW.md). The full test set runs on every PR and every merge to `main`.

## Jarmo's calls

1. **The shape:** Sprints 184–190 in 2.6, with #1241 as its main story. Or should #1241 get a release of its own (2.7), so that 2.6 ships the fixes sooner?
2. **Parakeet (#1221):** if Parakeet wins the test, does 2.6 switch the on-computer engine, or does the switch wait for 2.7?
3. **Project home (#1231):** the full redesign in 2.6, or only its first step?
