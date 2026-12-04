# Sprint 182: speak your prompt to the AI

Track: full (lightweight docs: this plan, tasks, the blind-test protocol).
Release: v2.5.0, shape item 5 "Speak your prompt". Order in 2.5 (the Chief of Staff, 4 December): Gemini (Sprint 180) first, then the readiness sprint (181), then this, filling their waits.
Release tier: extension.
Branch: `sprint-182-voice-prompting` for the plan; each PR on its own branch.
Status: APPROVED by Jarmo on 4 December 2026 for 2.5; Phase 3 (BUILD). Number 182 is pencil: the Development manager sets it.

## Goal

A microphone in the AI's prompt box: hold a key or press the button, speak, let go, and the words are the prompt, ready to edit or send. First on the on-computer engine the editor's dictation already uses, with its language control, so nothing leaves the computer. Then, for people who turn it on, a fast engine that shows the words while they speak, chosen by a blind test on real Estonian and English prompts. Serves the bet "Speaking is thinking".

## What is there today (main at 7933874)

- The AI's prompt box (`webview/src/components/ai-sidebar/ChatInput.tsx`, Team B) has no microphone, and the dictation messages (`dictation:prepare`, `dictation:start`, …) are handled only by the editor's host (`src/ritemarkEditor.ts`).
- The engine and its capture are Team A's (`.github/DOMAINS`): `src/voiceDictation/` (whisper.cpp, `controller.ts`, models), `webview/src/hooks/useVoiceDictation.ts` (16 kHz mono PCM, microphone problems named), `VoiceDictationButton.tsx`, `dictationLanguage.ts`, `DictationSettingsModal.tsx`; behind `voice-dictation` (stable, macOS and Windows).
- ElevenLabs is an opt-in key (`elevenlabs-api-key`) with a batch engine for Transcribe (`src/speech/engines/elevenLabsEngine.ts`); no streaming engine.

## MVP Scope

1. **PR 1, the microphone in the prompt box (on-computer engine).** The AI sheet's host routes the dictation messages to the same `voiceDictation` controller the editor uses; `ChatInput.tsx` gets the microphone button and a hold-to-talk shortcut; the words go into the prompt box and are never sent by themselves. Team A reviews the changes in its folders.
2. **The blind test** (`research/blind-test-protocol.md`): 24 real prompts, Estonian and English; ElevenLabs Scribe v2 Realtime, Soniox, local Whisper large-v3-turbo and TalTech whisper-large-et; word errors and the time to final text. Its result decides PR 2's engine.
3. **PR 2, the fast engine (opt-in).** A streaming engine on the host (the key never reaches the webview), partial words in the prompt box while speaking, one switch in Settings beside the key, off by default; a dropped connection falls back to the on-computer engine for that prompt and says so. Team A reviews.

## Out of Scope

Voice answers, wake words, turn-taking voice mode; dictation in cards or comments; changes to the editor's own dictation beyond sharing its controller. **Counting spoken prompts** is deliberately not in PR 1: the editor's dictation counts a capture (`countVoiceCapture`), the prompt box doesn't yet, because counting is an analytics change (High tier) and Jarmo's call; it comes back with the sprint's "Measure" line as its own question (#1183's review).

## Success Criteria

- [ ] The prompt box takes a spoken prompt on the on-computer engine, in the language chosen, on macOS and Windows
- [ ] With the fast engine on: words while speaking, the final text under 1 s after stopping (median), Estonian under 8% and English under 5% word errors (the blind test's prompts)
- [ ] With it off, nothing leaves the computer (a test that the engine opens no connection)

## Product Decisions

- **2026-12-04, Jarmo** (through the Chief of Staff, logged in ritemark-dev `decisions/log.md`, d767159): "Yes, 2.5" to the draft (ritemark-dev `agents-team/drafts/2026-12-04-voice-prompting.md`). His ask that started it: "mul on hädasti vaja Writemarki ka promptimist, täpselt sellise kiirusega voice prompting nagu siinsamas tekstis võimalik on ... fast and accurate kõikides keeltes, eriti inglise ja eesti keeles".
- **2026-12-04, the Chief of Staff:** Gemini first, then readiness, then this, filling waits; the recordings are asked of Jarmo through the Chief of Staff once the protocol is ready; Team A reviews the engine side (the Chief of Staff until the Development manager's Mac mini session is up).

## Approval

- [x] Jarmo approved (4 December 2026, as above)
