# Sprint 182: tasks

## Phase 1: the microphone in the prompt box, PR 1 (on-computer engine), #1183 merged as d771b7d
- [x] The AI sheet's host routes `dictation:*` to the one `voiceDictation` controller the editor uses; the editor's flow unchanged
- [x] `ChatInput.tsx`: the microphone button and a hold-to-talk shortcut; words into the prompt box, never sent by themselves
- [x] The editor's language control and microphone problem dialogs reused
- [x] Tests: the sheet's route, the words landing in the box, nothing sent
- [x] Team A's review of its folders (the hook, the controller's second caller)

## Phase 1b: the language is heard, PR 2c (Jarmo, 4 December 2026: "auto-detect, as claude does")
- [x] The prompt box's microphone alone, no caret or menu, 24 px at every width; the editor keeps its picker
- [x] It starts with `auto`, and whisper-cli hears the language (unit test; the contract test's `auto` run on every bundled binary)
- [x] The Experience lead's tooltips and labels, with no language; the user guide's prompt-box section
- [x] Shots: idle and recording at 392, 299 and 298 px (`research/proof/pr-2c`)
- [ ] Estonian, a short Estonian prompt and mixed Estonian and English, in Jarmo's RC voice run
- [ ] The fast engine (Phase 3), when built, hears the language too, or the user guide's line changes

## Phase 2: the blind test (`research/blind-test-protocol.md`)
- [x] The protocol
- [ ] The recordings asked of Jarmo through the Chief of Staff (24 prompts, his yes to ElevenLabs and Soniox)
- [ ] The run script (streaming at real speed, engines A–D), scored blind
- [ ] The table and the decision written here

## Phase 3: the fast engine, PR 2 (opt-in)
- [ ] The Experience lead's five points from #1183, in this order:
  1. The listening state shown in the prompt box ("Transcribe now" while recording, as in the editor), with a shot — done in PR 2a, proof in `research/proof/pr-2`
  2. Sentence case in the shared microphone-problem dialog ("Ritemark heard nothing", "Try again", "Open microphone settings"), the editor's too (Team A's dialog: the Development manager reviews) — done in PR 2a, proof in `research/proof/pr-2`
  3. Text typed in the box survives the dialog's × and Try again, proved — done in PR 2a, proof in `research/proof/pr-2`
  4. The Windows tooltip says "hold Ctrl+Alt", with a shot or a test — done in PR 2a, proof in `research/proof/pr-2`
  5. One run with a real microphone and a real speaker, in English and Estonian, before Gate 1
- [ ] The transcript stays editable before Send, never sent by itself (Team A's research, 4 December: raw spoken prompts do worse than typed ones until the transcript is edited); weigh a cue marking newly spoken text until it is edited
- [ ] The streaming engine on the host, the key never in the webview
- [ ] Partial words in the prompt box; the final text replaces them
- [ ] One switch in Settings beside the key, off by default; a test that off opens no connection
- [ ] A dropped connection falls back to the on-computer engine, and says so
- [ ] Team A's review

## Phase 4: the mode and effort in words, #1204 (the Experience lead's "⚡ and ✦ in words", 4 December 2026)
- [x] The mode is its word: Asks first, Auto, and Plans first for an AI that can plan; each menu line names the chat's AI
- [x] Thinking moves into the model's menu, Auto first, then the levels the model has; a raised level follows the name ("Sonnet 5.5 · High")
- [x] The user guide in the same words
- [x] Shots at 392, 299, 290, 272 and 240 px in Light and Dark, both menus, a level set; the row wraps by its contents and the level is never cut — proof in `research/proof/words`
- [ ] The Experience lead's ok on the shots

## Close-out
- [ ] `architecture.md`; release-notes input (a headline, "Speak your prompt")
