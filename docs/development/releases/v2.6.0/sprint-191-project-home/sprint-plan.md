# Sprint 191 · Project home, centered with an order

**Planned 11 December 2026 by the Development manager (Team A). Approved by Jarmo the same day** ("jah vòib", to "Kas projekti avalehe uus kujundus (#1231) võib tulla 2.6 väljalaskesse?"). #1231 is on neither roadmap, so his yes adds it to 2.6's scope.<br>
**Release:** v2.6.0 (issue #1231 is in the v2.6.0 milestone). The release plan sends #1231 to the Experience lead to decide its first step; this is that step.<br>
**Branch:** `sprint-191-project-home`, one PR. Lightweight track.<br>
**Builder:** Codex Sol, after Sprint 187's PR in progress (one builder at a time).

## Goal

Project home stops reading as one flat list that people pass by: it sits centered, what waits for you leads, starting something steps back, and the last changed documents are quiet.

## The design

ritemark-dev `product/design/experience/experiences/projecthome/README.md` and `projecthome-1440.png` (034c369), drawn by the Experience lead for #1231 on 7 December 2026. It changes looks and words only; every section and action of experience 3 (`experiences/home/`) stays, and every click does what it does today.

## The PR

| PR | Issue | What the person notices | Tier | Before it starts |
|---|---|---|---|---|
| 1 | #1231 | Project home is one centered column (760 px at most). Waiting for you leads with raised cards and one button each (Decide or Review); Start something is one row of small buttons; Last changed is a plain list. With nothing waiting, Start something comes first with "Nothing waits for you here." | Extension, Standard (`webview/src/components/home/`) | Sprint 187 PR 0 handed back (one builder at a time) |

Where the code is: `webview/src/components/home/HomePage.tsx` and `GuidanceCards.tsx`. The folder row reads as OneDrive › … › name, not the system path; a click still opens Documents. Buttons are shadcn `Button`, single-line, each with a tooltip; `cursor: pointer` comes from the global rule.

## Done means

- The design's check, as its README gives it: the build's shots of Project home at 1440 and 1024 px windows, Light and Dark, with three things waiting and with nothing waiting; the column's left and right gaps equal to within 1 px; hover, focus and pressed on a card, its button and a Start something button. The shots go to the Experience lead, who says it matches before the merge.
- The home's existing tests pass unchanged in meaning; a test pins the order of the sections with and without waiting items.
- The full test set is green on GitHub, and the PR has its Review record at its head.
- A line in `release-notes-lines.md` in this folder, in plain words.
