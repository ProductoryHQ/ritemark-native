# Sprint 183 · Office fixes

**Planned 4 December 2026 by the Development manager (Team A).** Lightweight track: one issue, one PR, and each PR is reviewed at the tier its changed paths set.<br>
**Release:** v2.5.0. Jarmo approved the roadmap on 4 December 2026 ("2.5 relese kinnitatud"): "the Decks theme library (#1154); the small items #744, #768 and #1108; Windows 'Open with' (#1076)". His yes on the roadmap covers this sprint. The sprint plan and its open questions are the Development manager's (decision log 2026-11-24).<br>
**Branch:** `sprint-183-office-fixes` for this plan. Each PR gets its own `sprint-183-prN` branch.<br>
**Builder:** Codex by default, one builder at a time. Gemini's PRs (Sprint 180) merge first whenever both are ready.

## Goal

The things people trip on in Ritemark's office apps get fixed, each in its own pull request: the two follow-ups from 2.4's themes, the notice toast, a chart's second axis title, new documents named Untitled, Ritemark dropping out of "Open with" on Windows, the conflict dialog's raw diff, and a deck's folder sitting loose beside it.

## PRs, in order

| PR | Issue | What the person notices | Tier | Before it starts |
|---|---|---|---|---|
| 1 | #1177 | A deck whose theme is missing counts nowhere in the Theme menu, not under Evening, and a missing theme named by id reads as a name ("Productory"), not as the raw id. Closes #1154 too. | Extension, Standard | Nothing |
| 2 | #1179 | A one-line notice is one line high, and a wrapped notice never leaves one word alone. Built on `fix-notice-toast-height`, rebased onto `main`. | Extension, Light or Standard by paths | Nothing |
| 3 | #1178 | A chart's second axis title sits on the right, as in Excel, not over the first. | Extension, Standard | Nothing |
| 4 | #744 | A new document or deck takes its title as its file name. | Extension, Standard; High if it touches `src/ritemarkEditor.ts` or `src/editorSync/` | Nothing (answers below) |
| 5 | #1076 | On Windows, Ritemark stays in "Open with" for .md and .markdown after another app takes the default. | **Shell** (`installer/windows/ritemark.iss`), High, with the Windows CI round trip | Nothing |
| 6 | #768 | A document conflict offers a real choice, not a raw code diff. | Extension, **High** (`src/editorSync/` saves and merges a person's documents) | The Experience lead's drawing |
| 7 | #1108 | A deck's folder folds under the deck in Documents. | **Shell** (VS Code patch), High | The Experience lead's row drawing, and patch 023's four spots from #1105 covered |
| 8 | Experience lead's spec, decision log 2026-12-04 | Home's ready card leads with what the AI will do ("Claude can sum up this folder and suggest two next steps", "Claude can write this project's first outline"), and while that request is due the empty AI chat offers it first, whatever is open, with at most three starting points. The request sent is unchanged; no new counts. | Extension, Standard (`src/guidance/`, `src/views/`, `src/projects/`, `webview/src/`) | Nothing |

**Cut line:** if 2.5 runs short, PRs 6 and 7 move to 2.6. They are the ones that wait on a drawing, and PR 7 is the riskiest.

## The Development manager's answers

**#744, a new document's name.**
- It renames on the first save after the title is typed, not on close. A save is when the file is written anyway, and the Task board already renames a task's file after its title (`taskBoard/BoardController.ts`).
- It renames only while the file still has the name Ritemark gave it: "Untitled", or "Untitled N", with the type's extension. A name the person chose is never changed.
- The new name is the title made safe for a file name, by the rule new files already use. If that name is taken, it gets " 2", " 3" and so on.
- The rename goes through the same path as a rename in Documents, so a deck's own folder (`.rtms.files`) follows it as Sprint 178 made it do.
- Links to the old name are not rewritten. A file named Untitled that is only seconds old has none worth keeping; if a file in the project already links to it, the rename is skipped.
- No new words on screen. The tab and Documents show the new name.

**#768, the conflict dialog.** The Experience lead answers the issue's three questions with a drawing first. The Development manager's recommendation is that comparing happens in Ritemark's own editor, with the paragraph review that #588 already uses, and that each difference carries its own choice.

**#1108, the fold.** Start from #1105's High review. Every place upstream assumes that a nested child is a file gets a test. The name rule (case and NFC) holds on Mac and Windows.

## Done means

- Each PR's issue is closed by its merge, with its Review record on the PR.
- What shows on screen (PRs 1, 2, 4, 6 and 7) goes to the Experience lead as screenshots before the merge.
- The full test set is green on GitHub for every PR.
- PR 5's Windows CI round trip shows the `OpenWithProgids` entries written on install and removed on uninstall.
- Each PR adds its line to `release-notes-lines.md` in this folder, in plain words.
- `qa-validator` runs at the sprint's end.
