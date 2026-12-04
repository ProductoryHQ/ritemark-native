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

## Estonian: FLEURS, heard with `auto`

The Development manager's review of #1193 asked for this. Source: the 20-clip FLEURS et_ee pack that `build-whisper.yml` builds (`scripts/qa/fleurs-clip-pack.mjs`, CC BY 4.0), taken from this PR's CI run 47394819439. It was run on the bundled darwin-arm64 whisper-cli with large-v3-turbo and the dictation arguments with `--language auto`. Each clip is one read sentence, 8.6 to 16.6 s long (median 11.6 s). Heads and tails were cut from the clips. Per-clip results, with whisper's confidence p, are in `fleurs-et-auto.tsv`.

| Audio | Heard as Estonian | The others came out as | Lowest p of an `et` |
| --- | --- | --- | --- |
| Whole sentence (8.6–16.6 s) | 20 of 20 | none | 0.994 |
| First 5 s (live mode's default chunk) | 20 of 20 | none | 0.990 |
| First 3 s (live mode's shortest setting) | 20 of 20 | none | 0.919 |
| Last 2 s | 12 of 20 | one each: de, en, es, fi, hu, it, pl, sv | 0.530 |
| Last 1 s | 0 of 20 | en, all 20 | none |

**What this means for the build:**
- The language the first chunk of 3 s or more is heard in holds for the rest of the dictation (`PIN_LANGUAGE_SECONDS`).
- A shorter first chunk is heard on its own and pins nothing.
- A short tail ("jah", "okei") after the first chunk keeps Estonian.
- Whisper's confidence doesn't separate right from wrong on short pieces (a wrong 2 s guess reached p 0.97), so the rule goes by length, not by p.

**Left for Jarmo's RC run:** a prompt whose first chunk is shorter than 3 s throughout. With live mode's 5 s chunks, that is a whole prompt under about 3 s, such as a one-word prompt. Such a prompt may come out in another language. These clips are read speech, not spoken prompts; the RC run is the check on real prompts.
