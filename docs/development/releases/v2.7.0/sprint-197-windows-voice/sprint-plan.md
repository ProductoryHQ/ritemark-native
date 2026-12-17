# Sprint 197 · Voice on Windows

**Drafted 16 December 2026 for the Development manager (Team A).** The 2.7 release plan is approved by Jarmo ("jah kinnitan", 16 December), and this sprint is in it, so the Development manager approves and starts it (cross-repo rule 7). Two levers below were set aside by Jarmo in October; reopening either one is his call, not the manager's (open questions 1 and 2).<br>
**Release:** v2.7.0. Team A. It runs in parallel with Sprint 195, after Sprint 196 (release plan, Order 2, line 61).<br>
**Split, 17 December 2026 (Jarmo):** "Ma paneks selle teema ainult desktop researchiks ja läheb 2.8 releasi." He has no Windows PC until 1 January. 2.7 keeps PR 1 (the timing log), PR 2 (the variants and bench round, harness only) and desk research on the GPU (VK) and CPU options, written up in `research/`. PRs 3–5 (the measurement on his PC, the faster engine, the resident process) move to 2.8 with the 10 s goal. Open question 1 (the GPU) is answered with "desk research only" for now; Jarmo's recordings (question 5) wait for 2.8.<br>
**Issue:** #1328, "Windows: prompt-box dictation in about 10 s (Sprint 188 follow-up)".<br>
**Branch:** `sprint-197-windows-voice` for this plan; each PR below has its own branch off `main`.<br>
**Tier:** mixed. PR 1 is extension-tier. PR 2 touches `.github/workflows/build-whisper.yml`, which is shell-tier by path but ships nothing. PRs 4 and 5 change `extensions/ritemark/binaries/`, so they are shell-tier. 2.7 is a shell release anyway, because Sprint 198 bumps the bundled runtimes (release plan, line 47).

## Goal

On Jarmo's Windows PC, a spoken prompt in the prompt box turns into words about 10 s after Stop, with the same text as today. Today it takes 23 s, and 47 s for the very first prompt.

## Ink sources

- **Jarmo's goal, in the issue:** "nõus, 10 sekundit 2.7-sse ja siis Gate 2 passed!" (Jarmo, 15 December 2026, relayed by the Chief of Staff; #1328).
- **Why it matters:** in 2.5 a short prompt took 40–65 s on Windows, and 148 s while another whisper run was busy. "Jarmo found it unusable. The text came out right; the wait was the problem." (2.6 Sprint 188 plan, `docs/development/releases/v2.6.0/sprint-188-voice/sprint-plan.md:8`.)
- **The release plan's row** (`docs/development/releases/v2.7.0/release-plan.md:46`): "Prompt-box dictation on Windows in about 10 s instead of 40–65 s." Jarmo put it in 2.7 (`release-plan.md:33`).
- **The 2.6 measurement** (#1328, 2.6.0 Gate 2, Ryzen 7 5825U, 8 cores / 16 threads, CPU only, source e6399b7d): 47 s for the first prompt (`--language auto --threads 12`), 23 s twice for the next prompts (`--language en --threads 12`). The 148 s case under load was not measured again. The raw log is on the Windows PC: `Downloads\rm-26rc\proof\whisper-cli-runs-26.log`.
- **Jarmo's earlier words that limit this sprint** (2026-10-12, 1.14 Sprint 129):
  - GPU: "unustame selle graafikaardi testi hetkel" (`docs/development/releases/v1.14.0/sprint-129-windows-dictation/research/windows-performance-audit.md:157`).
  - Other engines: "parakeeti pole mõtet (kehv kvaliteet), zipformerit pole mõtet (ainult ET ja EN ei sobi)" (`sprint-129-windows-dictation/sprint-plan.md:52`).
  - The shorter audio window and a resident whisper process were closed on his decisions (`sprint-129-windows-dictation/technical-plan.md:186`).

## What exists today

Paths are under `extensions/ritemark/` unless they start with `docs/`, `scripts/` or `.github/`. Line numbers are on `main` at e9056d8f5.

**The prompt box's path, from Stop to words.**
- The prompt box asks for `auto`; the editor asks for its picked language: `webview/src/components/VoiceDictationButton.tsx:104-106`.
- The webview captures at the device rate, resamples to 16 kHz in JavaScript and sends a WAV: `webview/src/hooks/useVoiceDictation.ts:79` (resample), `:105` (WAV), `:400-401`. On a CPU-only computer it sends every 5 s (`DEFERRED_SEND_MS`, `:24`, `:387`), and Stop sends the rest at once (`:461-475`).
- On Windows and Intel Macs dictation is "speak, then text": `src/voiceDictation/whisperCpp.ts:118`, `:126-134`. Audio waits until Stop unless a full 28 s piece is ready: `src/voiceDictation/controller.ts:44`, `:451-455`. So a short prompt does all its work after Stop.
- After Stop, one call per piece of up to 28 s: `controller.ts:477-521`.
- Each call writes a temp WAV, spawns `whisper-cli.exe`, waits for it to exit and deletes the files: `whisperCpp.ts:326-457`. The model is loaded again on every call. Nothing is kept running between calls.
- The arguments: `whisperCpp.ts:276-317`. Beam 8, `--no-fallback`, no timestamps, Silero VAD with 500 ms padding, and no `--audio-ctx` (pinned by `whisperCpp.test.ts:69-73`).
- Threads: every logical thread but two, at most 12, so 12 on the Ryzen: `whisperCpp.ts:258-268`.
- The model on Windows and Intel Macs is `ggml-large-v3-turbo-q8_0.bin` (834 MB): `whisperCpp.ts:103-109`, `:137-142`. Models are downloaded, not bundled, so a model change is extension-tier: `whisperCpp.ts:84-110`, `binaries/README.md:39`. `ggml-small.bin` is in the list too (`whisperCpp.ts:89-95`).

**The language (Sprint 188, #1240).**
- On a CPU-only computer the prompt box names the language the person last dictated in instead of `auto`: `controller.ts:61`, `:287-302`. `auto` costs a second encoder pass.
- A remembered language is guarded: below a mean token probability of 0.75 the same audio is heard again with `auto`: `controller.ts:70`, `:327-348`, `:518-521`.
- Nothing is remembered on a fresh install, so the first prompt pays for `auto`. That is the 47 s.
- The editor already starts from the computer's own language: `src/voiceDictation/systemLanguage.ts:9-19`, used at `src/ritemarkEditor.ts:454`. The prompt box does not use it.

**The Windows engine.**
- whisper.cpp v1.8.3, commit 2eeeba56: `binaries/whisper-manifest.json:4-8`.
- Windows "config V": shared libraries, CPU code chosen at run time, OpenMP off, no BLAS, no GPU: `binaries/whisper-manifest.json:34-36`, `scripts/build-whisper-windows.ps1:9-19`, `:70-80`. On the Ryzen it picks `ggml-cpu-haswell.dll`, so AVX2 and FMA are already in use (`windows-performance-audit.md:3`).
- Flash attention is on by default in this build (`whisper-cli --help`: `-fa [true]`).
- Built by `.github/workflows/build-whisper.yml` and checked by `scripts/qa/whisper-contract-test.mjs`. The files are committed under `binaries/win32-x64/` with their SHA-256 in `whisper-manifest.json` (`binaries/README.md:8`, `:16`, `:26`).
- A Vulkan GPU build ("config VK") already exists as a harness option, built only on a manual run: `build-whisper.yml:17-18`, `:55`, `:76-84`; `build-whisper-windows.ps1:13-15`. It never shipped.
- A Windows bench script exists: `scripts/qa/windows-whisper-bench.ps1`. Round 3 (the GPU round) was written but never run (`:21-22`, `:164-166`).
- The release build copies `binaries/win32-x64/` into the app and signs every unsigned PE file (`binaries/README.md:25`).

**On-device Transcribe** uses the same binary and thread count: `src/speech/engines/whisperLocalEngine.ts:26`, `:165`. A faster engine speeds it up too.

## Where the 23 s go

**Known, from Sprint 129's bench on the same PC** (`windows-performance-audit.md:5-15`, `:74-81`, `:131`):
- **The encoder is almost all of it.** Whisper always encodes a 30 s window, however short the clip. On 16 threads that was about 18–19 s per call, for f16 and q8_0 alike.
- **Loading the model** is about 1.3 s with q8_0 (2.4 s with f16), on every call.
- **Decoding** is about 1 s. Beam size moves it by under 0.5 s.
- **The language pass:** `auto` adds one more full encode. That is why the first prompt is 47 s and the next ones 23 s.
- **Threads:** 46 s on 4, 29 s on 8, 23 s on 16 threads. The product uses 12 since #1240.
- **q8_0** is only 1.13 times faster than f16 on this Zen 3 CPU (1.9 times on the Mac CPU).

**Ruled out by measurement:**
- **The shorter window (`--audio-ctx`).** It is the only CPU flag that reaches about 9 s (`windows-performance-audit.md:13`). It doubles Estonian errors at 10 s chunks (21.3% → 43.2%) and loops at 5 s (`:124-134`). Sprint 188 found 15 of 20 Estonian sentences changed (`sprint-188-voice/sprint-plan.md:20`).
- **A smaller beam** saves no time (`sprint-188-voice/sprint-plan.md:18`).
- **Audio conversion and the webview.** Resampling runs while the person speaks, and the last send happens at Stop (`useVoiceDictation.ts:461-475`). It is not a likely cost, but PR 1 times it.

**Not known, and measured in this sprint:**
- How the 23 s split on the 12-thread, q8_0, VAD path the product runs today. The 2.6 log has wall times only.
- What spawning the process costs on Windows, including the antivirus scan of the exe and its DLLs on each run.
- What the VAD pass costs.
- What the CPU build options change: OpenMP on, an OpenBLAS backend, flash attention off.
- What the integrated Radeon GPU does with config VK. Jarmo's PC has `vulkan-1.dll` (`windows-performance-audit.md:157`).
- The 148 s case under load, with today's 12 threads.

## Options, ranked

Ranked by the expected speed-up on the Ryzen, then by risk. "Expected" is reasoning from the numbers above, not a measurement on this PC.

| # | Option | Expected on the Ryzen | Text | Risk | Tier | Jarmo's earlier word |
|---|---|---|---|---|---|---|
| 1 | **GPU: the Vulkan build (config VK) on the integrated Radeon** | The encoder leaves the CPU. The only whisper option that could reach 10 s with the same model and full window. Unmeasured. | Same model; GPU arithmetic may change a word. Checked on FLEURS. | 62 MB engine instead of 9 MB, about 56 MB more repository history per engine update; graphics-driver bugs; a PC without `vulkan-1.dll` is not yet proven to fall back to the CPU (`windows-performance-audit.md:155-156`). | Shell | Set aside "hetkel" on 12 October |
| 2 | **CPU build tuning: OpenBLAS backend, OpenMP on, flash attention off or on** | A share of the encoder, not most of it. Unlikely to reach 10 s alone. | Same model. | Low for OpenMP (one more Microsoft DLL). OpenBLAS adds a DLL (size measured in PR 2) and its own threads. | Shell | None |
| 3 | **Keep the model loaded (a resident whisper process)** | Saves the 1.3 s load and the spawn, per call (`windows-performance-audit.md:131`). | Same. | A local server process (`WHISPER_BUILD_SERVER` is off today, `build-whisper-windows.ps1:76`); its lifetime and port must be safe. | Shell | Measured and not built, 12 October |
| 4 | **The computer's language for the very first prompt** | The first prompt from 47 s to the 23 s path (and then to whatever the rest reaches) when the computer's language is the spoken one. When it is not, the guard reruns with `auto`, which is slower than today. | Same. | Small. Only the first prompt per profile. | Extension | None |
| 5 | **A smaller model (`ggml-small`, already downloadable)** | Much faster encoder. | Estonian much worse; not measured on Ritemark's clips. | High on quality. | Extension | None |
| 6 | **Another engine through sherpa-onnx (Parakeet TDT v3, TalTech Zipformer)** | The fastest: no 30 s window, RTF 0.05 on a CPU (`research/asr-candidates-audit.md:22`). | Parakeet int8 scored 41.1% on Estonian in October (`asr-candidates-audit.md:22`); the fp32 model scored 19.0% in December (`sprint-188-voice/research/parakeet-test.md`). The gap is not explained. The Zipformer covers Estonian and English only. | A new runtime and a new model download. | Shell | Both out, 12 October |
| 7 | **The shorter window (`--audio-ctx`), for English only** | About 9 s. | Doubles Estonian errors; English not measured on short windows. | Wrong text in documents. | Extension | Closed, 12 October |
| 8 | **Windows' own speech recognition** | Unknown. | Unknown for Estonian; not checked. | Windows voice typing sends audio to Microsoft, which breaks "nothing leaves the folder"; whether an offline Estonian recogniser exists is not checked. | Extension | None |

**Recommendation.** Measure options 1, 2 and 3 together in one round on Jarmo's PC (PRs 1–3), then ship the fastest engine that keeps the text (PR 4). The GPU is the only lever likely to reach 10 s with Whisper and the same text, and its build and bench script already exist, so it is also the cheapest to measure. It needs Jarmo to lift his 12 October "for now" first (open question 1). Option 4 is small and independent; it goes in only if Jarmo wants the first prompt counted (open question 4). Options 5–8 stay out unless the round shows that nothing else reaches 10 s; then Jarmo chooses (open question 2).

## The PRs, in order

Each PR is small and stands alone. PR 1 and PR 2 touch different files and can run in parallel.

| PR | What it does | What the person notices | Tier | Review tier | Before it starts |
|---|---|---|---|---|---|
| 1 | Times every step from Stop to words and writes it to the log. | Nothing. | Extension | Standard | none |
| 2 | Builds the engine variants to measure, and a bench round for the prompt box. | Nothing. Ships nothing. | Shell by path (`.github/workflows/build-`), harness only | Standard | Jarmo's answer to question 1 decides whether VK is in the round |
| 3 | The measurement on Jarmo's PC, written up. | Nothing. Docs only. | Docs | Light | PRs 1 and 2 merged |
| 4 | Ships the winning Windows engine. | Dictation and Transcribe are faster on Windows. | Shell (`binaries/win32-x64/`) | High | PR 3, and Jarmo's OK if the winner is VK |
| 5 | Keeps the model loaded between calls. Only if PR 4 leaves the median above 10 s and the load and spawn are the gap. | A little faster again. | Shell (new server binary) | High | PR 4 merged; Jarmo reopens the resident process |

### PR 1 · Where the seconds go

- `transcribeWav` records, per call: the wall time from spawn to close, the audio seconds, threads, language, model file, and whisper's own timings, read from its stderr (`whisper_print_timings`: load, mel, VAD if printed, encode, decode, batchd, total). The bench script reads the same lines today (`scripts/qa/windows-whisper-bench.ps1:136-143`).
- The parsing is a pure function in `whisperCpp.ts` with tests. The stderr tail kept today is 4,000 characters (`whisperCpp.ts:397`), which holds the timings block; a test pins that.
- The controller records Stop-to-words: from `stopDictation` (`controller.ts:392`) to the text being sent (`flushHeld`, `:470-474`), and the language-guard rerun when there is one.
- One log line per dictation in the extension host's log. It is never sent anywhere; no PostHog event.
- No behaviour change. It reaches Windows in the RC, or earlier through the `windows` label's test overlay (`.github/workflows/windows-test-overlay.yml`).

### PR 2 · Engine variants and a prompt-box bench round

- `build-whisper-windows.ps1` gets the variants to measure, all from the same pinned whisper.cpp commit:
  - **VO**: config V with OpenMP on (adds `vcomp140.dll`, Microsoft-signed, app-local like the other runtime DLLs).
  - **VB**: config V with the OpenBLAS backend (`-DGGML_BLAS=ON`, OpenBLAS's prebuilt Windows release, pinned by version and SHA-256).
  - **VK**: unchanged, if Jarmo says yes to question 1.
- `build-whisper.yml` builds VO and VB only on a manual run, as VK is today (`build-whisper.yml:17-18`, `:55`). The contract test runs on each. Pull-request runs stay V and S.
- `windows-whisper-bench.ps1` gets Round 4, the prompt box: the product's arguments exactly (`dictationArgs()`, q8_0, the named language, VAD, JSON on), threads 12 and 16, flash attention on and off, for each engine zip given. It reports each stage per clip and the median of three runs, and writes the text of every clip so the texts can be compared with V.
- Round 4 also times one `auto` call per engine (the first-prompt case) and one call with four cores busy (the 148 s case).
- The clip set: Jarmo's own recordings when he has made them (question 5), 20 FLEURS Estonian clips from the `whisper-bench-audio-et` artifact (`windows-performance-audit.md:67-70`), and 5 English prompts.
- `binaries/` is not touched. No product bytes change, so no release follows from this PR (D1).

### PR 3 · The measurement

- Run by the "Ritemark on Windows" session on Jarmo's PC (below). Written up in `research/windows-measurement.md` in this folder, in the same form as Sprint 129's audit.
- It names the winner by this rule: the lowest median Stop-to-words on the prompt clips, idle, whose FLEURS Estonian WER is within 1 point of config V's and which never loops.
- If no variant reaches about 10 s, the note says so plainly with the numbers, and the choice goes to Jarmo (question 2) before PR 4.

### PR 4 · Ship the faster engine

- Replaces `binaries/win32-x64/` with the winning variant from a `build-whisper.yml` run, and updates `whisper-manifest.json` and `binaries/README.md` (`README.md:28-33` is the rebuild procedure).
- `scripts/validate-build-output.sh` Check 5b and the contract test learn any new DLL (for example `vcomp140.dll`, `libopenblas.dll` or `ggml-vulkan.dll`).
- If the winner is VK:
  - `dictationArgs()` and Transcribe keep the GPU on Windows; `whisperThreads()` is measured again, since the CPU no longer does the encoder.
  - A PC with no `vulkan-1.dll` must still dictate on the CPU. The CI runner proves "loader present, no GPU" only (`windows-performance-audit.md:154`); the "no loader" case is checked before the merge.
- Intel Macs keep their engine: this PR changes `win32-x64` only.
- Shell-tier: it reaches people only in the 2.7 shell release, through the full Gate 1 and Gate 2.

### PR 5 · Keep the model loaded (only if needed)

- Only if PR 4's median is above 10 s and the load and spawn are the gap. Jarmo closed this lever on 12 October, so it needs his word.
- whisper.cpp's own server (`WHISPER_BUILD_SERVER=ON`) is started at the first mic press, listens on 127.0.0.1 only on a random port, and stops after a quiet spell and when Ritemark closes.
- Shell-tier: a new binary in `binaries/win32-x64/`.

## Measuring

**Where:** Jarmo's Windows PC, the same one as in #1328 and Sprint 129 (Ryzen 7 5825U, 15.3 GB, integrated Radeon, Windows 11). On mains power, with other apps closed. Smart App Control and the antivirus state are written down with the numbers.

**Who:** the "Ritemark on Windows" session runs the bench and the app; Jarmo only records his prompts and, if he wants, presses the mic himself.

**Clips:**
- Jarmo's own prompts: 10 recordings of 5–15 s, 5 Estonian and 5 English, as he would dictate them to the prompt box (question 5). A WAV or phone recording is enough; the bench converts it to 16 kHz mono.
- 20 FLEURS Estonian clips, the same set as Sprint 129's round 2, for WER against config V.
- 5 English prompts, for text comparison.

**Round A, the engine (PR 2's Round 4):** every engine variant, three runs per clip, median. Each stage timed: spawn, load, VAD, encode, decode, total. Idle, then with four cores busy.

**Round B, the app (PR 1's log):** the RC or a test-overlay build with the winning engine. 10 prompt-box dictations of Jarmo's prompts, with the language already remembered: Stop to words, from the log and by stopwatch. Then 3 with an agent turn running, and 1 first-ever prompt on a fresh profile.

**Pass:** the median Stop-to-words of the 10 prompts is about 10 s or less, idle; the text equals today's on Jarmo's prompts, or differs only where the new engine is right and today's is wrong; FLEURS Estonian WER within 1 point of today's; no loops.

**The same numbers on the Mac** (Apple silicon, unchanged engine) are taken once in PR 1 to prove nothing moved there.

## Risks

- **10 s may not be reachable with Whisper on this CPU.** Sprint 129 concluded that "on CPU alone, a mid-range Windows laptop cannot give live Estonian dictation that is both prompt and accurate with large-v3-turbo" (`windows-performance-audit.md:134`). If Jarmo keeps the GPU out, this sprint can likely only trim the 23 s. The plan says so before work starts, so the decision is made early.
- **GPU drivers.** Integrated GPU drivers vary and can crash or hang a process. A crash must fall back to the CPU for the next call, not end dictation. Whisper's GPU path may also spend extra time on its first call after start-up; Round B times the first call separately.
- **Different text.** A new backend or GPU arithmetic can change words. The FLEURS comparison and Jarmo's own prompts catch that before the merge.
- **Size and history.** VK adds about 56 MB per engine update to the repository's committed history (`windows-performance-audit.md:155`). OpenBLAS adds a DLL too. Both are measured in PR 2 and put in front of Jarmo with the speed.
- **The first prompt.** 47 s stays unless question 4 says otherwise; the 10 s goal is measured on prompts with the language remembered, as the issue's 23 s were.
- **The busy PC.** The 148 s case was measured before #1240's thread headroom. If it is still far above 10 s with an agent running, that is reported, not hidden.
- **Intel Macs** share the CPU path in code (`whisperCpp.ts:118`). PR 4 changes the Windows engine only; Intel Macs keep theirs.
- **Signing and antivirus.** New DLLs are signed by the release workflow (`binaries/README.md:25`). A newly signed DLL does not get Smart App Control reputation at once, so Round B notes any SAC prompt.

## What needs Jarmo's Windows machine

- Round A and Round B (above). The bench and the app need the real CPU and GPU; a CI runner has no GPU and different cores.
- His own 10 recordings, or 10 prompts spoken into the app during Round B.
- The "no `vulkan-1.dll`" fallback check, if VK wins. His PC has the loader, so this needs a second PC or a VM without a GPU driver.
- 2.7's Gate 2 on Windows, where he times the prompt box himself.

## Open questions

**For Jarmo:**

1. **May the GPU test run now?** On 12 October you set the graphics card test aside "for now" ("unustame selle graafikaardi testi hetkel"). It is the only Whisper option likely to reach 10 s with the same text. The build and the bench already exist. Default: no GPU until you say yes; the round then measures CPU options only, and reaching 10 s becomes unlikely.
2. **If nothing reaches 10 s,** which trade do you prefer? (a) ship the fastest variant that keeps the text and accept what it reaches; (b) a smaller model with worse Estonian; (c) reopen Parakeet through sherpa-onnx, which you ruled out on 12 October on a 41.1% Estonian score (the December test of the full model scored 19.0%, and the gap is unexplained). Default: (a).
3. **The busy PC.** Is the 148 s case part of the 10 s goal? Default: measured and reported, the goal is idle.
4. **The very first prompt** (47 s). Should it start from the computer's language, as the editor does? Faster when the computer's language is the spoken one, slower when it is not. Default: no change.
5. **Your recordings.** Can you record 10 short prompts (5 Estonian, 5 English) on the Windows PC for the bench? Default: the bench uses FLEURS and English test prompts, and Round B uses prompts you speak into the app.

**For the Development manager:**

6. The side finding in #1328 (a skill added to the folder while the role sheet is open shows only after reopening) is not voice work. Default: its own issue, outside this sprint.
7. Whether PR 2's harness change waits for question 1 or goes ahead with VO and VB only. Default: goes ahead; VK is already in the workflow and only needs a manual run.

## Done means

- PRs 1–4 are merged (PR 5 only if needed), each with the full test set green and a Review record at its head.
- `research/windows-measurement.md` in this folder holds Round A and Round B, the winner and why.
- On Jarmo's PC, prompt-box dictation with a remembered language turns into words in about 10 s, or Jarmo has chosen what ships instead (question 2).
- A line in `release-notes-lines.md` in this folder, in plain words: on Windows, dictated prompts turn into text much faster.
- `binaries/README.md` and `whisper-manifest.json` describe the shipped Windows engine.
