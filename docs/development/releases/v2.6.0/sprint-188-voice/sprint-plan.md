# Sprint 188 PR 1: prompt-box dictation answers in seconds (#1240)

**Release:** v2.6.0, Team A, "#1240 first" (release plan, Jarmo's yes on 9 December 2026).<br>
**Branch:** `sprint-188-voice`. Extension-tier: `extensions/ritemark/src/voiceDictation/` only, no patch, no binary, no webview change.

## The problem

On Windows a short spoken prompt took 40 s to turn into text, and 148 s while another whisper run was busy (Ryzen 7 5825U, CPU only, large-v3-turbo q8_0, an 11.6 s clip). Jarmo found it unusable. The text came out right; the wait was the problem.

Three things made it slow. The prompt box sends `--language auto`, so whisper runs its encoder once to hear the language and once more to write the text. `whisperThreads()` takes every logical thread, which is fastest on an idle PC and collapses as soon as anything else runs. Every call also pays for a full 30 s window, however short the clip.

## The change

**A known language on computers without Apple's GPU.** The host remembers the language the person last dictated in (`ritemark.dictation.lastLanguage` in the extension's global state): the one picked in the editor's menu, or the one Whisper heard in the prompt box. On a "speak, then text" computer (Windows, Intel Mac) the prompt box names that language to Whisper instead of `auto`. `auto` stays when nothing is known yet, so the first prompt hears the language and the next ones are fast. This reuses the editor's own language and the prompt box's existing language pin; there is no new setting and no new control.

**Apple silicon keeps `auto`.** There hearing the language costs about half a second (2.1 s against 1.6 s), and Jarmo chose auto-detect for the prompt box on 4 December ("auto-detect, as claude does"). A wrongly named language turns speech into nonsense (below), so the trade is made only where the wait was unusable.

**Thread headroom.** Without a GPU, whisper gets every logical thread but one on a computer with 4 or fewer, but two above that, and at most 12. 2 → 1, 4 → 3, 8 → 6, 16 → 12. Apple silicon keeps 4. Transcribe's on-device engine uses the same count, so a long transcription also leaves the computer usable.

**Beam stays 8.** The brief asked for a small beam in the prompt box. It saves no time: on the Ryzen beam 1 took 26.8 s against 27.0 s at beam 8, and on this Mac's CPU 7.7 s at beams 8, 4 and 1 alike. It does change words: on 20 FLEURS Estonian sentences beam 4 changed 1 sentence and beam 1 changed 5 ("kirjanik veel" for "kirjanikele", "suurte lettevõtetel"). So the beam is unchanged.

**No clip-scaled `--audio-ctx`.** It is the biggest single saving (7.7 s → 3.1 s on this Mac's CPU) but it fails the Estonian check. With the window cut to the clip plus 1 s, 15 of the 20 FLEURS Estonian sentences came out different, 11 of them repeating all or part of the sentence ("Sadamast lahkumast. Sadamast lahkumast. …", "Kõik on kõik on …"). The model is not trained on short windows and `--no-fallback` lets the loops through. It stays out until a safe form is found (a guard against repeats, or a different engine, #1221).

## The tests

`whisperCpp.test.ts`: the thread count on 1, 2, 4, 8, 16 and 32 logical threads and Apple silicon; beam 8 for the editor and for `auto`; no `--audio-ctx`. `controller.test.ts`: on Apple silicon a new prompt still hears the language afresh; without the GPU, the first prompt asks `auto`, its heard language is remembered and the next prompt names it; a language picked in the editor is remembered and named by the next prompt; a stored value that is not a language code leaves `auto`; `isKnownLanguage`.

## The proof (this Mac, Apple M6, 12 threads; bundled darwin-arm64 whisper-cli; large-v3-turbo; the dictation arguments with the bundled VAD)

The q8_0 model Windows uses is not on this Mac, so the Windows path is stood in for by the same binary with `--no-gpu` (CPU only). Clips: FLEURS et_ee 1697 (11.6 s, Estonian) and a `say` English prompt (5.1 s). Three runs each.

Second round (the coordinator's question: is the thread change alone enough?). "Busy" is 4 `yes` processes on 4 of the 12 cores. Median of three runs, one session, beam 8:

| CPU only | Before: `auto`, 12 threads | (a) threads only: `auto`, 10 threads | (b) this PR: language named, 10 threads |
| --- | --- | --- | --- |
| Estonian, idle | 12.3 s | 13.3 s | 7.2 s |
| English, idle | 12.3 s | 13.3 s | 6.7 s |
| Estonian, 4 cores busy | 38.6 s | 21.9 s | 11.8 s |
| English, 4 cores busy | 36.6 s | 20.9 s | 11.3 s |

Threads alone fix the collapse under load but gain nothing idle; skipping the language pass is the larger share, so the PR keeps both. On Apple silicon (Metal) the prompt box is unchanged: `auto` kept, 2.1 s against 1.6 s with the language named.

The text was the same before and after on both clips: "Ta ei ole saanud võtta ravimeid, mida ta vajab valust üle saamiseks, kuna need on olümpiamäingudel keelatud." and "Please summarize the open comments in this document and list the three most urgent ones first." On all 20 FLEURS Estonian sentences, `et` at beam 8 gave the same text as `auto` at beam 8.

A wrongly named language: the English clip with `et` came out "Kõike kõige kõige, …"; the Estonian clip with `en` came out as invented English.

**A guard, measured but not built.** A detect-only pass (`whisper-cli -dl`) on the first 3 s costs as much as the pass we skip (6.7 s on the CPU, with any `--audio-ctx`: detection always encodes the full window). The text's own confidence separates a wrong language: whisper-cli's JSON (`-ojf`) gives each token a probability. With the right language named, the mean was 0.93–0.99 on 5 English prompts and 20 FLEURS Estonian sentences; with the wrong language, the runs that came out as nonsense (all 5 English, 10 of 20 Estonian) were 0.41–0.61, and the rest, where whisper still wrote the Estonian correctly, 0.82–0.94. So a guard could re-run with `auto` when the mean falls below about 0.75, at the cost of one extra pass on the prompt where the person switched. It waits for a decision: one Mac, 25 clips, synthetic English.

What Windows should expect, from the issue's Ryzen numbers: the language pass goes (about 40 s → about 20 s idle), and a busy PC no longer collapses to 148 s. The issue's 10 s needed `--audio-ctx`, which is out for now. Jarmo's Windows run measures it (the PR's Windows measurement brief).

## Risks

**A person who switches languages on Windows.** The prompt box names the last language; one prompt in the other language comes out as nonsense, and the person has to dictate once in the editor in the new language (its menu) to switch. On Apple silicon nothing changes. The confidence guard above would catch it without UI; a language choice for the prompt box would be the Experience lead's call.

**Thread headroom on an idle PC** costs a little speed (the Ryzen: 16 threads 20.1 s, 8 threads 26.8 s; 12 lies between) in exchange for no collapse under load.

**The heard language is remembered across windows and projects** in global state. It is never sent anywhere.
