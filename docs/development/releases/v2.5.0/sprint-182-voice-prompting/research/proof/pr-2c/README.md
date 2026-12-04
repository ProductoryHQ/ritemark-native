# Sprint 182 PR 2c: proof

Jarmo, 4 December 2026: "nope. this is toooo crowded. we go for auto-detect. as claude does". The prompt box's microphone stands alone, and Whisper hears the language.

The window was a dev build of this commit in the test channel, with a placeholder Anthropic key (not a credential), so the composer shows. No message was sent. The microphone is PR 1's stand-in: `getUserMedia` returns a looped spoken English sentence. Presses are real mouse clicks. The sheet's width was set by dragging its edge. Each crop is the composer.

| Width | Idle | Recording, live |
| --- | --- | --- |
| 392 px | `392-idle` | `392-recording-live` ("Stop") |
| 299 px | `299-idle` | `299-recording-live` (icon only) |
| 298 px, folded | `298-idle` | `298-recording-live` (icon only) |

`392-recording-speak-then-text`: "Transcribe now", in a window started with `RITEMARK_DICTATION_MODE=deferred`.

**Read from the page.** The microphone is 24 px high, with no language caret. Its accessible name and tooltip:
- idle: "Speak your prompt (hold Ctrl+Option)";
- recording, live: "Dictating. Click to stop.";
- recording, speak-then-text: "Recording. Click to stop and get your text."

Send is disabled while recording and inside the composer's edge at every width. The spoken sentence came back as English text through `auto` in both modes.

**The language heard, on the bundled engine** (`whisper-cli --language auto`, large-v3-turbo, the dictation arguments):

| Audio | Detected | Text |
| --- | --- | --- |
| English prompt | en (p 0.9995) | correct |
| Long Finnish prompt (macOS voice Satu) | fi (p 0.998) | correct |
| Short Finnish prompt, four words | fi (p 0.998) | correct |
| Finnish then English, one chunk | fi (p 0.997) | both parts correct |

There is no Estonian voice on this Mac; Finnish stands in. Jarmo's RC voice run checks Estonian, a short Estonian prompt, and mixed Estonian and English. The contract test (`scripts/qa/whisper-contract-test.mjs`) now runs dictation with `auto` on each bundled binary and passed on darwin-arm64. The darwin-x64 binary can't run on this Mac (no Rosetta); it is checked when the binaries are built.
