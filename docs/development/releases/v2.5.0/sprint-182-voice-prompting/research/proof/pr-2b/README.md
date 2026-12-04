# Sprint 182 PR 2b: the prompt box's row while the microphone is busy, in a dev build

Run on 4 December 2026 in the evening on Jarmo's Mac mini, after 18:00 Tallinn time. It used this clone's dev build of the pinned VS Code with PR 2b's extension, through `scripts/qa/dev-launch-isolated.sh`:
- a fresh profile and throwaway AI homes;
- the test channel, with a placeholder Anthropic key (not a credential), so the composer shows. No message was sent.

The microphone is PR 1's stand-in: `getUserMedia` returns a looped spoken sentence. Presses are real mouse clicks. Speak-then-text shots used `RITEMARK_DICTATION_MODE=deferred`; live shots used live mode. The sheet's width was set by dragging its edge. Each crop is the composer.

**Measured at every width shown, with the row's own geometry read from the page:**
- Send sits inside the composer's edge (idle and busy).
- Send is disabled while the microphone is busy ("Stop dictating to send"), and Enter doesn't send.
- The model name shows "Son…" at the least: 34 px at 299 and at 272 px, the tightest.

| Sheet | Idle | Recording (speak, then text) | Recording (live) | Transcribing… |
| --- | --- | --- | --- | --- |
| 392 px | `392-idle` | `392-transcribe-now` | `392-recording-live` | `392-transcribing` |
| 299 px, the default side bar | `299-idle` | `299-transcribe-now` | `299-recording-live` | `299-transcribing` |
| 298 px, folded | `298-idle` | `298-transcribe-now` | `298-recording-live` | `298-transcribing` |

**Narrower sheets.** `285`, `272`, `270`, `260`, `240` and `220` are shot idle and recording. From 271 px down, the microphone, "···" and Send take a second row, and the model keeps the first.

**The caret at 299 px:**
- `299-caret-hover`: hover.
- `299-caret-focus`: its own focus ring, after a real key press.
- `299-caret-menu-from-keyboard`: Enter opens the language menu, above the caret.

`392-caret-menu-from-keyboard`: the same menu at 392 px.

The menu opens above the caret at the page's level. Before this round it opened inside the composer, whose edge clipped it, and that had been so since PR 1. The caret's tooltip steps aside while the menu is open. When the microphone becomes busy the menu closes, as the caret folds away then.

The caret is 13 × 24 px, flush with the microphone (no gap).

**A 1029 × 625 window** (the Experience lead's report from #1188's shots), full window:
- `win1029-328-idle` and `win1029-328-recording-live`: the AI sheet as it comes at that size here (328 px).
- `win1029-262-idle` and `win1029-262-recording-live`: the sheet dragged to 262 px, about the width in #1188's shot, where a document was open.

The window was laid out at 1029 × 625 by DevTools' viewport emulation (`agent-browser set viewport`); the Electron window itself couldn't be resized from here. In the 262 px shots the purple line is the sheet's edge, still highlighted from the drag.

**Recording reads as recording with its icon alone.** Below about 390 px the busy microphone drops its label, so its icon takes the button's red (measured: rgb(239, 68, 68), where it was the icon's own grey before), drawn filled. `299-recording-live` and `392-recording-live` were retaken with the filled icon; the narrower sheets' and the 1029 × 625 window's recording shots were taken before it was filled, and are otherwise unchanged. Its accessible name and tooltip still say the state and what a click does.

**Send waits for dictation.** While the microphone is busy, Send is disabled with the tooltip "Stop dictation to send" (`299-send-waits`), and Enter waits too: the words aren't in the box yet. A prompt queued while an agent runs is drained by the store when the turn ends, so dictation never holds it (`dictationHoldsSend`, tested in `dictatedText.test.ts`).
