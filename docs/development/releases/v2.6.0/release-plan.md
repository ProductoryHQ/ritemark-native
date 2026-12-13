# Release Plan — v2.6.0

**Status:** approved by Jarmo, 9 December 2026 ("jah"), with Sprint 186's start and "writes first" moving to 2.7. Drafted by the Development manager on 8 December 2026; 2.5.0 was published that day.<br>
**Target:** v2.6.0<br>
**Milestone:** v2.6.0<br>
**Tier:** Shell. #1234 changes patch 018 (dialogs), and #1076 changes the Windows installer.<br>
**Platforms:** darwin-arm64, darwin-x64, win32-x64 and the Microsoft Store.<br>
**Teams:** the same two teams as 2.5. Each builds its own roadmap delivery for 2.6 (ritemark-dev `dev-manager/roadmap.md` and `agents-team/roadmap.md`, both pencil). The fixes from 2.5's testing ride along. Team A is merge and release captain for both.

## Release Thesis

In pencil, from the two roadmaps' 2.6 lines, until Jarmo keeps or changes them.

**In public:**

> Give work to a role that remembers, on the AI you choose; and your lists, tables and comments come back exactly as you wrote them.

**Inside the team:**

> 2.6: the Agents team's Roles, first slice, and Team A's editor on TipTap 3 with the border skills, plus 2.5's rough edges in voice and decks.

## The two roadmap deliveries

| Sprint | Team | Roadmap delivery | Issues | Scope | Status |
|---|---|---|---|---|---|
| 186 · Roles, first slice | Agents | Agents roadmap #2 | #1249, #1250, #1251, #1258, #1259, #1260, #1261, #1262, #1263, #1264, #1265, #1266, #1267; #1241 (its rest moved to 2.7, below) | Roles from the three starters, saved as `.agents/roles/<name>/role.md` with `notes.md` beside it; Give to on the task card; @ in chat; notes read first, and shown as a step on the card; the / list; `.agents/skills` passed to Claude (Codex, OpenCode and Gemini read it already); the reach table, with what is cheap to read; roles in a comment's @ (it was built in this sprint, and Jarmo kept it in 2.6 on 10 December: "ei no las ta siis olla sees kui juba tehtud"). Roles are faces in a Team section on top of the right rail: + adds one, and a conversation's head shows the face, the name, the AI and whom it serves. "Writes first" (a role writes only with something to act on, at most once a day, with a switch on its card) moves to 2.7, where booked steps give a role something to wake it (Jarmo, 9 December: "jah"). Faces are line drawings (Notionists, CC0). The left side bar place keeps Skills and Connectors. Design: ritemark-dev `product/design/experience/experiences/roles/` (305fb0d), with the place and faces replaced by `experiences/rail/` (Jarmo's picks of 9 December: B, writes first in a reasonable amount, line drawings; 63a32d6, bf57f05). To 2.7: the switch note, project connectors, and the full ChatGPT and Gemini columns. | Approved by Jarmo, 9 December ("jah"); sprint start approved the same day. |
| 187 · The editor on TipTap 3, and the border skills | A | Team A roadmap #2 | #243 | TipTap 3 (upstream 3.35.1) with the fidelity corpus as the gate, so lists, tables and comments come back exactly as written. Five starter skills in `.agents/skills`, each with a one-line description: "On the client's Word template", "Compare a returned Word file", "On a PowerPoint template", "Transcript to memo" and "Second opinion". Plus a guard so Ritemark's search and indexing never download a cloud-only OneDrive or SharePoint file. | Planned and approved by the Development manager, 11 December, with Gemini 4 Neon's second opinion; PR 0 (the drag handle and the auto-joiner off community packages, still on TipTap 2) first. [plan](sprint-187-tiptap3-border-skills/sprint-plan.md) |

## Fixes that ride along

| Sprint | Team | Issues | Scope |
|---|---|---|---|
| 184 · Gemini takes comments | Agents | #1213 | @gemini in a comment's @ list. PR #1215 open. |
| 185 · Send at once | A | (PR #1219) | A comment that names an AI sent in one press. Small plan approved 6 Dec. |
| 188 · Voice | A | #1240, #1238, #1237, #1232 | Prompt-box dictation on Windows from 40–65 s to about 10 s, first: Jarmo found it unusable there. Then Esc and Enter after a mouse start, a space before dictated words, and dictating a comment. The Parakeet test (#1221) is only a test: the voice pieces are February–June on Team A's roadmap. |
| 189 · Decks | A | #1236, #1235, #1242, #1223, #1108 | An edited slide title no longer reads as a removed slide on the published page (Jarmo confirmed the title changed; it happened before 2.5 too). The start time takes and sits on top; a section slide shows 0 min; slide thumbnails; a deck's folder folds under it (shell-tier, patch 023). |
| 190 · Small things you trip on | A | #1234, #1179, #1076, #768; #1230 (moved to Sprint 192); #541, #703 (moved to 2.7) | Dialog buttons on one row (shell-tier, patch 018); after Reject, the row stops blaming the folder; the notice's empty row (shell-tier, patch 018); Windows "Open with" (shell-tier, installer); the conflict dialog's real choice; Claude's two sign-in readings. |

**Moved to 2.7 (Jarmo, 13 December 2026, "jah, mõlemale", to the Chief of Staff's "Kas lükkame need kolm 2.7-sse?"):** #541 and #703 (Claude's two sign-in readings; they need a real Anthropic API key and the Windows machine to reproduce and verify) and the rest of #1241 (one view of what each AI can reach). Everything else stays in 2.6. The 2.6 RC is cut when the remaining work lands, not on a date: independent pieces are built in parallel, each with its own review (Jarmo, 13 December, through the Chief of Staff: "ega te ei ole inimtiim"). #1230 moved from Sprint 190 to the Agents team's Sprint 192 (agreed with the Chief of Staff, 13 December).

#1231 (Project home redesign) is on neither roadmap. It goes to the Experience lead, who decides its first step (Jarmo, 4 Dec: UX questions are the Experience lead's). Its first step, the Experience lead's design (ritemark-dev 034c369), is in 2.6 as Sprint 191 (Team A, one extension-tier PR) on Jarmo's yes of 11 December ("jah vòib"). [plan](sprint-191-project-home/sprint-plan.md)

Also held for 2.6, merged once each has a review record at its current head: #1208, #1209, #1211, #1216 and #1239 (#1237's fix).

## Order

Each team's roadmap delivery comes first. The fixes go in between, with #1240 first in Team A. Each PR has an issue in the v2.6.0 milestone and is reviewed at the tier its changed paths set (REVIEW.md). The full test set runs on every PR and every merge to `main`.

## For Jarmo

Both roadmaps are still pencil (Jarmo, 4 Dec: "ei veel ei kinnita roadmappi"). This plan follows their 2.6 lines. He said yes to this plan on 9 December 2026, which covers both roadmaps' 2.6 line.
