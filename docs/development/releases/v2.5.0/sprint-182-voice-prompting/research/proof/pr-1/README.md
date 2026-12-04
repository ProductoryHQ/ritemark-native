# Sprint 182 PR 1: the microphone in the prompt box, in a dev build

Run on 4 December 2026 at about 14:30 Tallinn time, inside the test-window time Jarmo okayed that day, on his Mac mini (macOS arm64, no microphone attached). The dev build is this clone's own build of the pinned VS Code (`d956e8a`), with the extension at `b61186eb`. It ran through `scripts/qa/dev-launch-isolated.sh` with:
- a fresh profile and throwaway AI homes;
- the test channel, with a placeholder Anthropic key (not a credential), so Claude reads ready and the composer shows; no message was sent;
- the Whisper large-v3-turbo model downloaded from its usual source to `~/.ritemark/models`, its SHA-256 checked against `AVAILABLE_MODELS`.

- **`silence-names-the-problem.png`.** The first press, with this Mac's empty audio input: capture started through the prompt box's own route, and the editor's silence check answered with its problem dialog ("Ritemark Heard Nothing", Try Again, Open Microphone Settings). Chromium's fake-device switches did not reach this Electron, so the input was silent.
- **`words-in-the-prompt-box.png`.** A stand-in microphone in the page: `getUserMedia` returned a stream playing a 3.3 s sentence made with macOS `say` ("Write a short summary of this document for the client meeting."), looped. Everything after it is the product's path: the hook's 16 kHz PCM chunks, the sheet's host, its own `DictationController`, whisper.cpp, and `dictation:transcription` into the box. Pressed, about 8 s, pressed again: the box held the sentence about two and a half times (the loop), at the cursor, not sent.
