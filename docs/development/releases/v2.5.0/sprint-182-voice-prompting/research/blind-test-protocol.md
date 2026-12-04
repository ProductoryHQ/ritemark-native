# The blind test: which engine turns spoken prompts into text

**Purpose.** Choose the fast engine for spoken prompts (Sprint 182 PR 2) from real prompts, not vendors' own numbers, and see how far today's on-computer engine is behind. Run once, before PR 2 is built.

## What is recorded

- **24 prompts: 12 in Estonian, 12 in English**, each 10–40 seconds, spoken as one would to an AI at work. In each language: 5 short requests ("Make this paragraph shorter and send me two versions"), 5 longer instructions (a task with its context), 2 that mix the languages as people do ("Tee sellest kokkuvõte for the client meeting").
- **The text first.** The speaker writes each prompt as they would type it (prompts they actually sent recently are best), then says it out loud, naturally, not read word for word. Where the speech differs from the written text, the speaker corrects the written text to what was said. That corrected text is the reference.
- **No client material.** No names of clients or people, no confidential projects; made-up or general work is fine.
- **Speakers.** Jarmo; a second speaker if anyone is willing (a second voice makes the result less about one voice).
- **How.** On the Mac, with the microphone used for daily work (built-in or headset), in a normal room. QuickTime Player ▸ New Audio Recording (or Voice Memos), one file per prompt, named `et-01.m4a` … `et-12.m4a`, `en-01.m4a` … `en-12.m4a`, the texts in one file `texts.md` with the same numbers. About 20 minutes in all.
- **Where they are kept.** In `~/Documents/Ritemark voice test/` on the Mac: never in ritemark-native (it is public), and in private ritemark-dev only with each speaker's yes. Deleted after the test unless the speaker says keep them.

## Where the recordings go

The recordings are sent, for this test only, to **ElevenLabs** (Scribe v2 Realtime, on the ElevenLabs test key), and to no other cloud engine: Jarmo, 4 December, asked which cloud engines his recordings may go to, "ElevenLabs only". Soniox is therefore out of the test and gets no account. The two on-computer engines run on the Mac and send nothing. Each speaker says yes to this before recording.

## The engines

| Engine | Where it runs | How it is fed |
| --- | --- | --- |
| ElevenLabs Scribe v2 Realtime | ElevenLabs, over its realtime WebSocket | The recording streamed at real speed in 100 ms chunks, as the microphone would |
| Whisper large-v3-turbo (today's) | The Mac, whisper.cpp as Ritemark runs it | The whole recording, as Ritemark's "speak, then text" does |
| TalTech whisper-large-et | The Mac, whisper.cpp (ggml conversion) | The same; Estonian prompts only |

Each engine is told the prompt's language (Estonian or English), as Ritemark's language control does; the mixed prompts are run once with each language and scored with the better.

## What is measured

- **Word errors (WER)** per language against the reference text, after lowercasing and removing punctuation; the mixed prompts reported separately.
- **Time to final text:** from the end of the speech in the recording (the last frame above the silence threshold) to the engine's final text, for the streaming engines; for the on-computer ones, the transcription time after the recording ends on this Mac (Apple M-series), as a person would wait.
- **Words while speaking:** for the streaming engines, the median delay of partial words behind the speech.

## Blind

A script runs every engine and writes the texts under neutral names (engine A–C). The scores are computed by the script, not read by eye. Which letter is which engine is opened only after the table is written. The scripts and the table go into this folder; the recordings do not.

## How it decides

- **PR 2's engine:** ElevenLabs Scribe v2 Realtime, the one cloud engine in the test, if it meets the sprint's bar (Estonian under 8% and English under 5% word errors, the final text under 1 s after stopping, median). If it doesn't, PR 2 waits and the result goes to Jarmo with the numbers.
- **A second opt-in engine:** none in 2.5 ("ElevenLabs only"); another cloud engine is a new question for Jarmo.
- **The on-computer default:** if TalTech large-et beats large-v3-turbo in Estonian by more than 3 points at a similar wait, it becomes an optional download for Estonian (a later PR); the default stays large-v3-turbo.
