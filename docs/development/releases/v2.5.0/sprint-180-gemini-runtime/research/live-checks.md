# Sprint 180 live checks

Results from Google's real agent, recorded as they are run. The entry gate (E1–E7, spec.md) needs Jarmo's own Google sign-in at the Mac mini and is still open. PR 2's platform runs need no sign-in and are recorded first.

## PR 2: download and start, per platform (R2)

Run with `npx tsx src/gemini/agyRelease.live.ts`: Ritemark's own code fetches Google's manifest, downloads the package, checks its SHA-512 and Google's code signature, and starts it once with ACP `initialize`. CI repeats it on each platform in the "Gemini agent smoke" workflow.

| Platform | Date | agy | Download and checks | Signature check | First start | Warm start | On disk | Temp folder |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| macOS arm64 (Mac mini) | 3 December 2026 | 1.5.23 | 36.6 s (83 MB) | 89 ms, passed | 1,381 ms | 40 ms | 223.3 MiB | unchanged (399 entries before and after) |
| macOS arm64 (CI, macos-15) | 3 December 2026 | 1.5.23 | 3.4 s | 217 ms, passed | 259 ms | 76 ms | 223.3 MiB | unchanged |
| macOS x64 (CI, macos-15-intel) | 3 December 2026 | 1.5.23 | 6.8 s | 1,174 ms, passed | 578 ms | 166 ms | 233.0 MiB | unchanged |
| Windows x64 (CI, windows-latest) | 3 December 2026 | 1.5.23 | 8.3 s | 5,196 ms, passed | 517 ms | 220 ms | 239.8 MiB | unchanged |

**What this shows on macOS arm64:** the whole get-and-check path works against Google's live release. The first start (1.4 s) is the system's first-launch check of a new binary; after that, agy answers in 40 ms. It leaves nothing in the temp folder: unlike the 1 GB self-unpacking bundle T3 Code measured, 1.5.x is one native file.

**Windows:** Ritemark's copy is `antigravity.exe`; a person's own is `agy.exe` (Google's installer). The first CI run refused Google's genuine signature: Windows PowerShell started from a PowerShell 7 environment inherits its `PSModulePath` and cannot load `Get-AuthenticodeSignature`. The check now drops the inherited module path and imports the module itself (commit aedf9f84); the rerun passed. The signature check takes about 5 s there (PowerShell's start). A file Node downloads gets no "downloaded from the internet" mark, so SmartScreen did not show; whether it shows for a person's own `agy.exe` is for the scenario pass in PR 6.

**Google's own installers** (antigravity.google/cli/install.sh and install.ps1, read 3 December 2026) use the same manifest and SHA-512, and install `agy` to `~/.local/bin` (macOS) and `%LOCALAPPDATA%\agy\bin\agy.exe` (Windows). Ritemark looks there after the PATH. The manifest names are `darwin_arm64`, `darwin_amd64` and `windows_amd64`; Windows gets one signed `.exe`, macOS a `.tar.gz` holding one file, `antigravity`.

**Releases move fast:** 1.5.22 on 2 December, 1.5.23 on 3 December. Ritemark always fetches through the manifest, never a pinned file.

## Entry gate E1–E7

Not run yet: needs Jarmo's Google sign-in at the Mac mini.
