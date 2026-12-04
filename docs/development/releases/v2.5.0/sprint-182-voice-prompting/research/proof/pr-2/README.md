# Sprint 182 PR 2: the Experience lead's points 1–4, in a dev build

Run on 4 December 2026 at about 16:40 Tallinn time, inside the test-window time Jarmo okayed that day, on his Mac mini (macOS arm64, no microphone attached). The setup was PR 1's: this clone's dev build of the pinned VS Code with the extension at `443aeaf3`, run through `scripts/qa/dev-launch-isolated.sh` with a fresh profile, throwaway AI homes, and the test channel with a placeholder Anthropic key (not a credential) so the composer shows. No message was sent.

The stand-in microphone is PR 1's: `getUserMedia` in the AI sheet's page returns a looped 3.3 s sentence made with macOS `say`. Presses are real mouse clicks; a script `click()` carries no user gesture, so the page's audio stays suspended at "Getting the microphone ready".

- **Point 1, the listening state.** While recording, the button says what a click does, in the editor's words. Its tooltip names the shortcut only while it waits.
  - `listening-live.png`: live mode, as on this Mac. The label is "Stop" and the tooltip "Dictating in English - click to stop".
  - `listening-transcribe-now.png` and `transcribing.png`: speak-then-text mode, as on Windows and other CPU-only computers, shown here with the QA switch `RITEMARK_DICTATION_MODE=deferred`. While recording, the label is "Transcribe now" and the tooltip "Recording in English. Click to stop and get your text."; after stopping, "Transcribing…" until the words land.
- **Point 2, sentence case.** `problem-dialog-sentence-case.png`: the shared microphone dialog ("No microphone found", "Try again"). This Mac has no microphone, so the real one gives this dialog. The same words serve the editor.
- **Point 3, typed text survives the dialog.** "Summarise the client notes in five bullets" was typed, then the box was read after each step:
  - the microphone pressed, then "No microphone found";
  - × pressed;
  - the microphone again, then the dialog;
  - Try again, then the dialog again;
  - × pressed.

  After every step the box still held exactly the typed text. Then the stand-in microphone was pressed for about 8 s and stopped. `typed-text-kept-words-joined.png` shows the words joined after the draft with one space, not sent.
- **Point 4, the Windows tooltip.** `speakPromptTooltip('win32')` is "Speak your prompt (hold Ctrl+Alt)"; on the Mac it is "(hold Ctrl+Option)". Both are pinned in `holdToTalk.test.ts`. This Mac showed "Speak your prompt (hold Ctrl+Option)" in the box while it waited.

Point 5 (a real microphone and a real speaker, English and Estonian) waits for a computer with a microphone, before Gate 1.
