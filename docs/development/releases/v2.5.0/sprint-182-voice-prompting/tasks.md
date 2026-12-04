# Sprint 182: tasks

## Phase 1: the microphone in the prompt box, PR 1 (on-computer engine)
- [ ] The AI sheet's host routes `dictation:*` to the one `voiceDictation` controller the editor uses; the editor's flow unchanged
- [ ] `ChatInput.tsx`: the microphone button and a hold-to-talk shortcut; words into the prompt box, never sent by themselves
- [ ] The editor's language control and microphone problem dialogs reused
- [ ] Tests: the sheet's route, the words landing in the box, nothing sent
- [ ] Team A's review of its folders (the hook, the controller's second caller)

## Phase 2: the blind test (`research/blind-test-protocol.md`)
- [x] The protocol
- [x] The recordings asked of Jarmo through the Chief of Staff (24 prompts; his yes: "ElevenLabs only", so no Soniox)
- [ ] The recordings in `~/Documents/Ritemark voice test/` (the Chief of Staff says when)
- [ ] The run script (streaming at real speed, engines A–C), scored blind
- [ ] The table and the decision written here

## Phase 3: the fast engine, PR 2 (opt-in)
- [ ] The streaming engine on the host, the key never in the webview
- [ ] Partial words in the prompt box; the final text replaces them
- [ ] One switch in Settings beside the key, off by default; a test that off opens no connection
- [ ] A dropped connection falls back to the on-computer engine, and says so
- [ ] Team A's review

## Close-out
- [ ] `architecture.md`; release-notes input (a headline, "Speak your prompt")
