# Parakeet TDT v3 against Whisper large-v3-turbo (#1221, Sprint 188 PR 3)

A test only, run on 13 December 2026. No product code was changed. Scratch folder with every script, clip and raw result: `/private/tmp/claude-501/s/421549438356/scratchpad/parakeet/` (`results/whisper.json`, `results/parakeet.json`, `results/scores.txt`).

## Setup

- **Machine.** Apple M6 MacBook, 24 GB, macOS 27.2.1. Both engines ran on the GPU (Metal).
- **Whisper, as Ritemark ships it.** Ritemark's own bundled `whisper-cli` (whisper.cpp v1.8.3, `extensions/ritemark/binaries/darwin-arm64`, sha256 matches the manifest), the model Ritemark downloads (`ggml-large-v3-turbo.bin`, 1.62 GB, already in `~/.ritemark/models`) and exactly the arguments of `dictationArgs()` in `whisperCpp.ts`: language named (`et` or `en`), 4 threads, beam 8, no fallback, Silero VAD v5.1.2 with 500 ms padding. One process per clip, as in a dictation, so each clip's time includes the model load (about 0.33 s).
- **Parakeet.** `parakeet-mlx` 0.8.1 (Apache-2.0) on MLX 0.32.5 in a Python venv, model `mlx-community/parakeet-tdt-0.6b-v3` (the MLX conversion of NVIDIA's `nvidia/parakeet-tdt-0.6b-v3`, revision `ed2b7e8`, 2.5 GB in fp32). Default greedy decoding; Parakeet has no language setting, it hears the language itself. The model is loaded once (0.33 s) and kept, as an app would keep it.
- **Both** got the same 16 kHz 16-bit mono WAV files, and one warm-up clip was run first so start-up costs were not counted against the first clip.
- **Word error rate.** `jiwer` 4.0.0, corpus-level over all words of a language. The same normalisation for the reference (FLEURS `raw_transcription`) and both outputs: Unicode NFC, lowercase, every punctuation character replaced by a space, spaces collapsed. Numbers were not normalised, so "20th" against "twentieth" counts as an error for either engine.

## Clips

FLEURS test split (`google/fleurs`, CC-BY-4.0, revision `70bb2e8`), streamed from the test archive: the first 50 clips in archive order whose sentence had not already been taken, so 50 different sentences per language.

- Estonian (`et_ee`): 50 clips, 584 s of audio, 801 words. Every Estonian test speaker in FLEURS is female.
- English (`en_us`): 50 clips, 481 s of audio, 1,076 words, 29 female and 21 male clips.

## Results

| Language | Engine | WER | Wall time for the set | RTF (wall) | RTF without model load | Median clip |
| --- | --- | --- | --- | --- | --- | --- |
| Estonian | Whisper large-v3-turbo (Ritemark today) | 21.0% | 82.0 s | 0.140 | 0.111 | 1.62 s |
| Estonian | Parakeet TDT 0.6B v3 | **19.0%** | **8.1 s** | **0.014** | 0.014 | 0.16 s |
| English | Whisper large-v3-turbo (Ritemark today) | **5.0%** | 80.3 s | 0.167 | 0.132 | 1.62 s |
| English | Parakeet TDT 0.6B v3 | 5.5% | **7.8 s** | **0.016** | 0.016 | 0.15 s |

RTF = processing time divided by audio length (lower is faster). Paired over the same clips (bootstrap, 5,000 resamples), Parakeet minus Whisper is -2.0 points in Estonian (95% interval -6.4 to +2.2; Parakeet better on 22 clips, Whisper on 16) and +0.5 points in English (interval -0.9 to +1.8; 13 against 15). Neither accuracy difference is proven on 50 clips. The speed difference is large and certain: about 10 times faster with the model loaded, and still about 8 times faster when Whisper's load time is left out.

Typical errors differ in kind. Whisper gets Estonian proper names and compounds closer ("Plitvitsa", "pöökide"); Parakeet splits compounds ("Põhja pool", "metsik loodus") and mangles foreign names ("Pritviche", "Meitsi maare") but drops fewer words (16 deletions against 33). In English Parakeet spells numbers as words ("Twentieth century") where the reference has digits.

## What this means for Ritemark

**Accuracy.** On read news-style speech Parakeet is as good as Whisper: perhaps slightly better in Estonian, about the same in English. It is not a clear accuracy win. Neither engine meets 2.5's bar on FLEURS Estonian (under 8%); FLEURS sentences are full of foreign names and are harder than dictated notes, so the bar should be checked on Jarmo's own recordings, not on FLEURS. English Whisper sits at the 5% bar, Parakeet just above it.

**Speed.** This is Parakeet's real gain: a 12-second clip is text in about 0.15 s instead of about 1.6 s. For dictation that means text appears almost at once when the speaker stops, and long Transcribe recordings finish about ten times sooner. On Windows PCs without a GPU, where Whisper takes 23–46 s per call (Sprint 129 R9), the gain could matter much more; that is untested.

**Could it ship.**
- *Licence.* The model is CC-BY-4.0: free for commercial use, needs an attribution line (in NOTICES and the model download screen). The test runtime `parakeet-mlx` is Apache-2.0. No paid service, no sign-in, no key was needed; the model downloads anonymously from Hugging Face.
- *Runtime.* What was tested here is Python + MLX, which Ritemark cannot ship as is (no Python in the app, and MLX is Mac-only). Shipping needs a native engine in place of `whisper-cli`, the same kind of bundled binary Ritemark already ships. The open candidate for both platforms is sherpa-onnx (Apache-2.0), which publishes `sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` (487 MB download). That int8 ONNX build and its speed on Mac and Windows were **not** tested here; its accuracy may differ from the fp32 MLX model measured.
- *Size.* The fp32 MLX model is 2.5 GB, larger than Whisper's 1.62 GB. The int8 ONNX build (about 0.5 GB download) would be about a third of Whisper's.
- *Languages.* Parakeet v3 covers 25 European languages including Estonian and English (model card), and picks the language itself; it cannot be told which language to expect, so the editor's language picker would have no effect. Languages outside those 25 (for example Japanese) would still need Whisper.

**Recommendation from this test alone:** worth a second step, not a switch yet. Parakeet matches Whisper's accuracy at a tenth of the time. The deciding test is the sherpa-onnx int8 build on Jarmo's own recordings, on the Mac and on a Windows x64 PC, plus the silent-room check. If it holds there, offer it as a choice for the 25 languages it covers.

## What was not tested

- Jarmo's own recordings, real dictated prompts, and mixed Estonian-English speech (#1221 asks for 20–30 of these).
- What a silent or noisy room produces (Whisper here had Silero VAD on; Parakeet had no VAD).
- Windows x64, and Macs other than the M6. Time from stopping to text inside the app (here only engine time, plus process start for Whisper).
- The sherpa-onnx runtime and the int8 or bf16 Parakeet models; only the fp32 MLX model was run.
- Whisper with `auto` language, Whisper's quantised `q8_0` model, and Parakeet with beam search.
- Voxtral (the issue's other candidate).
- Long recordings (all clips are 5–30 s); Parakeet's memory use on long audio.

## Downloads

All anonymous, into the scratch folder: Parakeet MLX model 2.5 GB (2.3 GiB on disk); FLEURS test transcripts (2 TSV files, under 1 MB) and the start of each language's test audio archive, streamed only until 50 clips were found (the kept clips are 33 MB); Python packages in the venv 354 MB. An earlier full-archive download of the Estonian test audio was stopped at about 60 MB and deleted. Total about 3 GB. Whisper's binary and model were Ritemark's own, already on the machine.
