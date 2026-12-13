# Sprint 190 · Small things you trip on

**Planned and approved by the Development manager on 13 December 2026**, inside the 2.6 release plan (Jarmo's yes, 9 December). Lightweight. Built in parallel, one branch per piece. #1230 moved to the Agents team's Sprint 192 (agreed with the Chief of Staff, 13 December: it is their `toolStep.ts`).

| PR | Issue | What a person notices | Tier | Branch |
|---|---|---|---|---|
| 1 | #1179 | A one-line notice has no empty second row; a wrapped notice never leaves one word alone. | Shell (patch 018, the workbench's notice) | `sprint-190-notice` |
| 2 | #1234 | Dialog buttons sit on one row; Cancel is a text button on the left. | Shell (patch 018) where the workbench draws the dialog; extension for webview dialogs | `sprint-190-dialog-buttons` |
| 3 | #1076 | On Windows, Ritemark stays in "Open with" for .md and .markdown. | Shell (installer) | `sprint-190-open-with` |
| 4 | #768 | "Compare changes" in a document conflict shows the two versions with a real choice, not a raw code diff. | Extension | `sprint-190-compare` |

**Out of 2.6, to 2.7:** #541 and #703 (Claude's sign-in readings) need a real Anthropic API key and the Windows machine to reproduce and verify; nothing can be proven without them (Jarmo, 13 December, through the Chief of Staff: "jah, mõlemale").

Shell-tier pieces are proven in the RC build (2.6 is a shell release); #1076 on the Windows test machine. Each PR: a test next to the code, proof, the Experience lead's look where something changes on screen, a Review record at its head.
