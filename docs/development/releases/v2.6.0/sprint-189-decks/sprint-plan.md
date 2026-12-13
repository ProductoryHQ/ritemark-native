# Sprint 189 · Decks

**Planned and approved by the Development manager on 13 December 2026**, inside the 2.6 release plan (Jarmo's yes, 9 December). Lightweight. Built in parallel, one branch per piece, each with its own review (Jarmo, 13 December, through the Chief of Staff: "ega te ei ole inimtiim").

| PR | Issue | What a person notices | Tier | Branch | Waits on |
|---|---|---|---|---|---|
| 1 | #1236 | Editing a slide's title no longer shows "This slide was taken out of the deck" on the published page. | Extension | `sprint-189-publish-title` | #1280 if both touch `deckPublish.ts` (merge order only) |
| 2 | #1235 | The session start time takes, and sits on top of the timing panel. | Extension | `sprint-189-timing` | — |
| 3 | #1223 | The Slides panel shows slide thumbnails; a click opens that slide. | Extension | `sprint-189-thumbnails` | PR 2 if both touch the same deck view files (merge order only) |
| 4 | #1108 | A deck's folder folds under the deck in Documents. | Shell (patch 023, the Explorer) | `sprint-189-fold-folder` | — |

#1242 shipped already. The shell-tier piece is proven in the RC build (2.6 is a shell release). Each PR: a test next to the code, a dev-window proof, Light and Dark shots of what changes on screen to the Experience lead, a Review record at its head.
