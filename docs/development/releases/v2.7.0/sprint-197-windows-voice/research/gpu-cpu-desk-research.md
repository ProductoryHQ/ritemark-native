# Windows dictation speed: GPU and CPU desk research

**Status:** desk research, 18 December 2026. Nothing here was measured on Jarmo's PC. Every number says where it comes from and whether it was measured on similar hardware or worked out by us.

## What we want to know

Jarmo's PC is a Ryzen 7 5825U: Zen 3, 8 cores and 16 threads, AVX2 and FMA but no AVX-512, and an integrated Radeon Vega 8 (8 compute units at up to 2,000 MHz, [AMD](https://www.amd.com/en/support/downloads/drivers.html/processors/ryzen/ryzen-5000-series/amd-ryzen-7-5825u.html)). The engine is whisper.cpp v1.8.3 "config V", which picks `ggml-cpu-haswell.dll`, with `ggml-large-v3-turbo-q8_0.bin` (834 MB). A typical prompt takes 23 s, and 47 s for the first one. About 18 s of each call is the encoder ([Sprint 129 audit](../../../v1.14.0/sprint-129-windows-dictation/research/windows-performance-audit.md)). The goal for 2.8 is about 10 s. So the question is which change can cut the encoder roughly in half without changing the text.

## 1. The Vulkan GPU build (option 1, config VK)

**Expected speed.** We found no published whisper.cpp numbers for a Vega 8 iGPU. The closest measured data is llama.cpp prompt processing on a Ryzen 7 5700G. It has the same Zen 3 cores and the same Vega 8 graphics (gfx90c), but it is a desktop chip on Linux. There, Vulkan reached 90.6 tokens/s and the CPU 58.3 tokens/s: **1.55 times faster** ([llama.cpp #10879](https://github.com/ggml-org/llama.cpp/discussions/10879)). The "12x" iGPU headline for v1.8.3 came from a Radeon 680M and an Intel Arc iGPU. The same PR also says "3-4x", so it is not a guide ([#3492](https://github.com/ggml-org/whisper.cpp/pull/3492)). Our own rough arithmetic: the encoder does about 2.3 TFLOP per call. At 18 s, the CPU delivers about 125 GFLOPS, while the Vega 8 has a peak of about 2 TFLOPS in fp32 and 4 TFLOPS in fp16. That leaves room above 1.55x, but this is extrapolation. **Estimate: the encoder drops from about 18 s to 6–12 s, and a call takes 9–15 s. Ten seconds is possible but not likely. Confidence: low.**

v1.8.3 includes #3492, so it picks integrated GPUs; v1.8.0 ignored them ([#3455](https://github.com/ggml-org/whisper.cpp/issues/3455)).

**Driver risk.** People have reported crashes with AMD iGPUs and AMD Windows drivers:
- A Radeon 780M on Windows segfaults with **beam 8 plus VAD**, which is exactly dictation's setting. Beam 5 or lower is stable ([#3723](https://github.com/ggml-org/whisper.cpp/issues/3723)).
- `amdvlk64.dll` crashes with flash attention on ([#3806](https://github.com/ggml-org/whisper.cpp/issues/3806), RDNA4).
- `DeviceLost` errors on several GPUs, fixed by turning flash attention off ([#3168](https://github.com/ggml-org/whisper.cpp/issues/3168)).

Vega is on AMD's separate Polaris/Vega driver branch, which now gets critical fixes only ([TechPowerUp](https://www.techpowerup.com/355455/amd-radeon-extends-its-ssd-write-fix-to-polaris-and-vega-with-adrenalin-26-12-1?type=News), [Tom's Hardware](https://www.tomshardware.com/uk/pc-components/gpu-drivers/new-amd-driver-snubs-radeon-rx-5000-6000-gpus-with-latest-updates-also-disables-usb-c-functionality-on-rx-7900-series)). A driver bug that hits us is unlikely to be fixed upstream. **Confidence that crashes are a real risk: medium.**

**Fallback, read from the v1.8.3 source (not run):**
- **No `vulkan-1.dll`:** the loader calls `LoadLibraryW` with `SEM_FAILCRITICALERRORS` set, so no system dialog appears. A failed load skips that backend, and the CPU variants run (`ggml/src/ggml-backend-reg.cpp`, lines 125–130 and 262–266). Confidence: high from the code. It still needs one real test.
- **Vulkan older than 1.2, or no device:** init throws "Vulkan 1.2 required", registration catches it and the CPU runs (`ggml-vulkan.cpp`, lines 5405–5407 and 15091–15107). CI proved "no device".
- **A crash during work** (`DeviceLost`, or an access violation in the driver): nothing in whisper.cpp catches it. The process dies. Ritemark must rerun that call with `--no-gpu` and keep using the CPU after that.

**Shared memory.** The Vega 8 has no memory of its own. ggml marks it `uma` and can read host memory directly. Speed depends strongly on how much memory the BIOS reserves for graphics: on a Vega 11 with the same code, prompt processing ran at 21.8 tokens/s with a 256 MB reservation and 46.5 tokens/s with 16 GB ([#10879](https://github.com/ggml-org/llama.cpp/discussions/10879), Ryzen 3400G, Linux). Many laptops fix this at 512 MB. The q8_0 model alone is 834 MB.

**fp16 and flash attention.** On Linux, ggml reports Vega/Renoir iGPUs as `fp16: 1`, `int dot: 0`, `matrix cores: none` ([#3444](https://github.com/ggml-org/whisper.cpp/issues/3444)). So the plain shaders run, without matrix cores. Vulkan flash attention supports f16 K/V in that plain path, which is what Whisper uses (`ggml-vulkan.cpp`, line 14532). The Windows driver's flags are not confirmed; the startup log line will show them.

**Start-up cost on every call.** Ritemark starts a new `whisper-cli` for each call. With VK, each start also sets up Vulkan, builds or loads its shader pipelines, and copies the model into GPU-visible memory. Its Windows cost is unpublished. If large, option 3 matters more with the GPU.

**Size (measured, Sprint 129):** 62 MB on disk against 9.2 MB. `ggml-vulkan.dll` alone is 55.6 MB.

## 2. CPU tuning on Zen 3 (option 2)

- **Instruction sets.** The haswell variant is already the best match: Zen 3 has no AVX-512 or AVX-VNNI. Confidence: high.
- **OpenMP (config VO) or ggml's own threadpool (config V).** We found no reliable Windows comparison. llama.cpp reports differences mostly within noise, and in one case turning OpenMP off was faster ([search summary](https://app.semanticdiff.com/gh/ggml-org/llama.cpp/commit/66199c9f03af450df47440998ebf005eae202163)). Expect ±10%. Confidence: low.
- **OpenBLAS (config VB).** llama.cpp says BLAS "may lead to some performance improvements" for batches above 32, which covers Whisper's encoder ([llama.cpp build docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md#blas-build)). Quantized weights are converted to f32 before each multiply, so "a quantized model can be slower than the native CPU kernels" ([AOCL.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/AOCL.md)). The only x86 whisper.cpp comparison we found is from 2023, from an older CPU path, and BLAS was slower there ([#89](https://github.com/ggml-org/whisper.cpp/issues/89)). The 125 GFLOPS figure suggests the matrix work is not at its limit, so VB is worth one measurement. Result: unknown.
- **AMD AOCL-BLIS.** AMD's own BLAS for Zen. The source is BSD-3-Clause and MIT ([amd/blis LICENSE](https://github.com/amd/blis)), so we could ship it. ggml supports it as a BLAS vendor. The documented build is for Linux, and a Windows build is untested by us. Try it only if VB shows a gain. AMD's ZenDNN backend is Linux-only and aimed at EPYC ([ZenDNN.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/ZenDNN.md)).
- **Threads.** Measured on this PC: 4, 8 and 16 threads gave 46, 29 and 23 s, so the extra SMT threads helped about 20% (Sprint 129). The product uses 12. Measure 8, 12 and 16.
- **Flash attention on the CPU.** It is on by default. In v1.8.3, flash attention in the encoder also attends to 36 padding positions. On CUDA this raised English WER from 2.67% to 2.83%. v1.9.6 fixes it ([#4127](https://github.com/ggml-org/whisper.cpp/pull/4127)). The CPU speed effect was not measured. Measure it on and off.
- **Quantization.** q8_0 is only 1.13 times faster than f16 here; q5_0 was no faster on a Mac (Sprint 129). q4_0 has AVX2 repacked kernels but unknown Estonian quality. Low priority.

## 3. What is new in whisper.cpp in 2026

We use v1.8.3 (15 January 2026); the latest is v1.9.6 (23 November 2026) ([releases](https://github.com/ggml-org/whisper.cpp/releases)). Nothing targets the encoder on x86 or Vega. Relevant:
- The flash attention padding fix ([#4127](https://github.com/ggml-org/whisper.cpp/pull/4127), v1.9.6). It is a quality fix.
- AVX2 CPUs now use F16C for single-value fp16 conversion ([llama.cpp #30270](https://github.com/ggml-org/llama.cpp/pull/30270)). The effect is probably small.
- Faster model loading (llama/29598, v1.9.5).
- Vulkan "fix amd iGPU slow checkpoint read" and an AMD-specific KV copy (v1.9.6).

The VitisAI plugin (v1.9.4) needs a Ryzen AI NPU, which the 5825U does not have ([AMD Ryzen AI docs](https://ryzenai.docs.amd.com/en/latest/whisper_cpp.html)). Other Windows GPU paths:
- There is no DirectML backend in whisper.cpp.
- Microsoft has put DirectML into maintenance and points to Windows ML instead ([Microsoft Learn](https://learn.microsoft.com/windows/ai/directml)). That would mean an ONNX runtime, not whisper.cpp.
- Const-me/Whisper runs on Direct3D 11 compute, but it is a separate engine under MPL-2.0 ([repo](https://github.com/Const-me/Whisper)).

Vulkan is the only GPU path inside whisper.cpp for this PC.

## What this means for 2.8's measurement round

Order (option numbers as in the plan; Round 4 arguments, three runs, median):

1. **Baseline V at v1.8.3**, at 8, 12 and 16 threads, with PR 1's per-stage log. Everything else is compared against it.
2. **Option 1, VK at the same commit.** It is the only lever estimated to come near 10 s.
   - Write down the `ggml_vulkan: 0 = …` line (fp16, uma, driver), the BIOS graphics memory size and the driver version.
   - Time the first call apart from later calls.
   - Run flash attention on and off.
   - Run the dictation arguments (beam 8 with VAD) at least 50 times, to look for the #3723 crash.
   - Compare the FLEURS WER.
   - Needs: `ggml-vulkan.dll` (+55.6 MB). Fallback tests: `--no-gpu` with the same files, and a PC or VM without `vulkan-1.dll`.
3. **Option 2:** VB and VO, each with flash attention on and off. Needs `libopenblas.dll` (size from PR 2) or `vcomp140.dll`. Try AOCL-BLIS only if VB beats V by more than 15%.
4. **The same V and VK at v1.9.6.** This is one extra build and shows what a version bump gives, including the flash attention fix.
5. **Option 3, the resident process:** time spawn to first encode for V and VK. If VK pays a large start-up cost on every call, this moves up.

## Open points that only a measurement settles

- The real VK encoder time on the Vega 8 under Windows' AMD driver, and whether it reaches about 10 s.
- Whether beam 8 with VAD, or flash attention, crashes on this driver.
- Vulkan's start-up and model-upload cost per process.
- Whether the BIOS graphics reservation limits VK on this laptop.
- Whether OpenBLAS, OpenMP or v1.9.6 moves the CPU encoder by more than noise.
- Whether a PC with no `vulkan-1.dll` runs config VK silently on the CPU.
- Whether the GPU changes any Estonian words.

## Sources

- [Sprint 129 Windows performance audit](../../../v1.14.0/sprint-129-windows-dictation/research/windows-performance-audit.md)
- [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases), [#3492](https://github.com/ggml-org/whisper.cpp/pull/3492), [#4127](https://github.com/ggml-org/whisper.cpp/pull/4127), [#3723](https://github.com/ggml-org/whisper.cpp/issues/3723), [#3806](https://github.com/ggml-org/whisper.cpp/issues/3806), [#3455](https://github.com/ggml-org/whisper.cpp/issues/3455), [#3444](https://github.com/ggml-org/whisper.cpp/issues/3444), [#3168](https://github.com/ggml-org/whisper.cpp/issues/3168), [#89](https://github.com/ggml-org/whisper.cpp/issues/89)
- whisper.cpp v1.8.3 source: [ggml-backend-reg.cpp](https://github.com/ggml-org/whisper.cpp/blob/v1.8.3/ggml/src/ggml-backend-reg.cpp), [ggml-vulkan.cpp](https://github.com/ggml-org/whisper.cpp/blob/v1.8.3/ggml/src/ggml-vulkan/ggml-vulkan.cpp)
- [llama.cpp Vulkan performance discussion #10879](https://github.com/ggml-org/llama.cpp/discussions/10879), [llama.cpp #30270](https://github.com/ggml-org/llama.cpp/pull/30270), [llama.cpp build docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md), [AOCL.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/AOCL.md), [ZenDNN.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/ZenDNN.md)
- [amd/blis (AOCL-BLIS)](https://github.com/amd/blis), [OpenBLAS](https://github.com/OpenMathLib/OpenBLAS) (BSD-3-Clause)
- [AMD Ryzen 7 5825U](https://www.amd.com/en/support/downloads/drivers.html/processors/ryzen/ryzen-5000-series/amd-ryzen-7-5825u.html), [AMD Ryzen AI whisper.cpp](https://ryzenai.docs.amd.com/en/latest/whisper_cpp.html)
- [TechPowerUp on Adrenalin 26.12.1 for Polaris/Vega](https://www.techpowerup.com/355455/amd-radeon-extends-its-ssd-write-fix-to-polaris-and-vega-with-adrenalin-26-12-1?type=News), [Tom's Hardware on AMD's maintenance branch](https://www.tomshardware.com/uk/pc-components/gpu-drivers/new-amd-driver-snubs-radeon-rx-5000-6000-gpus-with-latest-updates-also-disables-usb-c-functionality-on-rx-7900-series)
- [Microsoft Learn: DirectML](https://learn.microsoft.com/windows/ai/directml), [Const-me/Whisper](https://github.com/Const-me/Whisper)
