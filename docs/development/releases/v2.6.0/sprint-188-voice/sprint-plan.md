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

`whisperCpp.test.ts`: the thread count on 1, 2, 4, 8, 16 and 32 logical threads and Apple silicon; beam 8 for the editor and for `auto`; no `--audio-ctx`. `controller.test.ts`: the guard keeps a confident result with no second call; a doubtful one is heard again with `auto`, that text used, its language remembered and the rest of the dictation unchecked; missing confidence, a failed rerun, a rerun with no words and one that throws keep the first text with no problem shown; the guard is off on Apple silicon and for the editor's pick. `whisperCpp.test.ts` also covers `meanTokenProbability` (special tokens left out; missing, broken and empty JSON) and the JSON arguments. Also in `controller.test.ts`: on Apple silicon a new prompt still hears the language afresh; without the GPU, the first prompt asks `auto`, its heard language is remembered and the next prompt names it; a language picked in the editor is remembered and named by the next prompt; a stored value that is not a language code leaves `auto`; `isKnownLanguage`.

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

**The language guard (built).** A detect-only pass (`whisper-cli -dl`) on the first 3 s costs as much as the pass we skip (6.7 s on the CPU, with any `--audio-ctx`: detection always encodes the full window), so the guard reads the text's own confidence instead. With a recalled language, dictation also asks whisper-cli for its full JSON (`--output-json-full`), which gives each token a probability at no extra cost. When the mean is below `LANGUAGE_GUARD_MIN_CONFIDENCE` (0.75), the same audio is heard again with `auto`, which also reports its confidence, and the surer pass wins. When the rerun wins on a clip of at least `PIN_LANGUAGE_SECONDS` (3 s), its language is remembered and the rest of that dictation needs no check. A clip under 3 s may take the rerun's text but never changes the remembered language, because `auto`'s language is unreliable there (FLEURS: 1 s never heard as Estonian, 2 s 12 of 20). A short clip in the remembered language can't lose its text to a wrong guess: right-language passes scored 0.93 or more and never reach the rerun. A rerun that fails, finds no words, cannot run or has no readable confidence, and a first pass with no readable confidence, keep the first text; the guard never shows an error, and a missing or broken JSON is logged once per session (`console.warn`). The wait estimate times the first pass only, so a rerun doesn't raise the next "about N s". It is off on Apple silicon (`auto` there anyway) and for a language picked in the editor.

Why 0.75: on 25 clips (5 English prompts, 20 FLEURS Estonian sentences) with the right language named the mean was 0.93–0.99; with the wrong one, the runs that came out as nonsense (all 5 English, 10 of 20 Estonian) were 0.41–0.61, and the ones whisper still wrote correctly 0.82–0.94.

The guard end to end (the real `DictationController` and `transcribeWav`, deferred mode, the CPU-only binary with 10 threads):

| Case | Clips | Result | Time |
| --- | --- | --- | --- |
| English spoken, Estonian remembered | 5 `say` prompts | all 5 right, English remembered (first pass p 0.46–0.59) | 19.4–20.9 s |
| Estonian spoken, English remembered | FLEURS 1697, 1718, 1744, 1749, 1760 (nonsense before) | all 5 right, Estonian remembered (p 0.38–0.58) | 19.4–20.5 s |
| Right language remembered | en, en1, et, FLEURS 1718 | kept, no rerun (p 0.94–0.99) | 6.7–7.2 s |

After the review fixes (the rerun also reports its confidence and wins only when surer): English remembered as Estonian 20.0 s, first pass 0.49 against the rerun's 0.99, right and English remembered; FLEURS 1697 with English remembered 19.4 s, 0.58 against 0.98, right and Estonian remembered. A 2 s English cut with Estonian remembered: 20.1 s, first pass 0.40 ("Kõik on kõige kõige kõige?") against the rerun's 0.86, "Can you rewrite the second paragraph so…" used, Estonian still remembered.

So a prompt in the remembered language takes about 7 s, and the one prompt after a switch about 20 s (the first pass plus `auto`), against 13.3 s for every prompt with `auto` and threads only.

What Windows should expect, from the issue's Ryzen numbers: the language pass goes (about 40 s → about 20 s idle), and a busy PC no longer collapses to 148 s. The issue's 10 s needed `--audio-ctx`, which is out for now. Jarmo's Windows run measures it (the PR's Windows measurement brief).

## Risks

**A person who switches languages on Windows.** The prompt box names the last language. The guard catches the switch and hears the prompt again with `auto`, so that one prompt takes about 20 s instead of 7 s. A prompt under 3 s in the other language is reheard and its text fixed, but the language stays remembered, so the next short prompt in that language is reheard again (about 20 s each). A wrong-language text that whisper was confident of (above 0.75) would pass; none of the 25 clips did that with nonsense, but the cutoff rests on one Mac, synthetic English voices and read Estonian, so Jarmo's Windows run should include a switch. On Apple silicon nothing changes.

**Thread headroom on an idle PC** costs a little speed (the Ryzen: 16 threads 20.1 s, 8 threads 26.8 s; 12 lies between) in exchange for no collapse under load.

**The heard language is remembered across windows and projects** in global state. It is never sent anywhere.

## PR 2: dictate a comment (#1232)

**Planned and approved by the Development manager on 13 December 2026**, inside the 2.6 release plan (Jarmo's yes, 9 December), built in parallel with the rest of 2.6 (Jarmo, 13 December, through the Chief of Staff: run independent work in parallel).

The comment box gets the same microphone as the agent composer: the same control, the same engine path (`src/voiceDictation/`) and the same behaviour (Esc and Enter after a mouse start, a space before dictated words). No new engine, setting or flag. Extension-tier, webview and host. The Experience lead checks the control's place and words before the merge. Proof: a dictated comment in a dev window on the Mac; Windows through the RC.

## PR 3: the Parakeet test (#1221)

**Planned and approved by the Development manager on 13 December 2026.** Docs and research only, no product change: Parakeet TDT v3 against Whisper large-v3-turbo on the same FLEURS clips (Estonian and English) on this Mac, for word error rate and time. The result is a research note in this folder (`research/parakeet-test.md`). If the model or its runtime can't be obtained without a new paid service or a native binary in the app, the note says so and stops there.
