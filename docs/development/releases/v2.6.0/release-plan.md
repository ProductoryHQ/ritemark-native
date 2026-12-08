# Release Plan — v2.6.0

**Status:** draft by the Development manager, 8 December 2026. It is not approved; Jarmo's three calls are at the end. 2.5.0 was published on 8 December 2026.<br>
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
| 186 · Roles, first slice | Agents | Agents roadmap #2 | (the Agents team opens it), #1241 | A role from a starter (Researcher, Writer, Checker), a card given to it, its notes read first. #1241 lays the ground: one shared `.agents/skills` folder that every AI reads, and one view of what each AI can reach. A role uses skills, so the folder comes first (Jarmo, via Feedback triage: "Kõik 4, .agents/skills"; design ritemark-dev 4290ae1). | The Agents team plans it. |
| 187 · The editor on TipTap 3, and the border skills | A | Team A roadmap #2 | #243 | TipTap 3 (upstream 3.35.1) with the fidelity corpus as the gate, so lists, tables and comments come back exactly as written. Starter-pack skills put a document on the client's Word template, compare a returned Word file with what was sent, put a deck on a PowerPoint template, turn a transcript into a memo, and ask another maker's AI to check the claims. Plus a guard so Ritemark's search and indexing never download a cloud-only OneDrive or SharePoint file. | To plan. |

## Fixes that ride along

| Sprint | Team | Issues | Scope |
|---|---|---|---|
| 184 · Gemini takes comments | Agents | #1213 | @gemini in a comment's @ list. PR #1215 open. |
| 185 · Send at once | A | (PR #1219) | A comment that names an AI sent in one press. Small plan approved 6 Dec. |
| 188 · Voice | A | #1240, #1238, #1237, #1232 | Prompt-box dictation on Windows from 40–65 s to about 10 s, first: Jarmo found it unusable there. Then Esc and Enter after a mouse start, a space before dictated words, and dictating a comment. The Parakeet test (#1221) is only a test: the voice pieces are February–June on Team A's roadmap. |
| 189 · Decks | A | #1236, #1235, #1242, #1223, #1108 | An edited slide title no longer reads as a removed slide on the published page (Jarmo confirmed the title changed; it happened before 2.5 too). The start time takes and sits on top; a section slide shows 0 min; slide thumbnails; a deck's folder folds under it. |
| 190 · Small things you trip on | A | #1234, #1230, #1179, #1076, #768, #541, #703 | Dialog buttons on one row (shell-tier, patch 018); after Reject, the row stops blaming the folder; the notice's empty row; Windows "Open with" (shell-tier, installer); the conflict dialog's real choice; Claude's two sign-in readings. |

#1231 (Project home redesign) is on neither roadmap. It goes to the Experience lead, who decides its first step (Jarmo, 4 Dec: UX questions are the Experience lead's).

Also held for 2.6, merged once each has a review record at its current head: #1208, #1209, #1211, #1216 and #1239 (#1237's fix).

## Order

Each team's roadmap delivery comes first. The fixes go in between, with #1240 first in Team A. Each PR has an issue in the v2.6.0 milestone and is reviewed at the tier its changed paths set (REVIEW.md). The full test set runs on every PR and every merge to `main`.

## For Jarmo

Both roadmaps are still pencil (Jarmo, 4 Dec: "ei veel ei kinnita roadmappi"). This plan follows their 2.6 lines. His yes to the roadmaps' 2.6 line is the one call here.
