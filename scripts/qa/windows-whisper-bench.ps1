<#
.SYNOPSIS
  Sprint 129 A2: measures the Windows whisper engine on this computer, before Ritemark ships it.

.DESCRIPTION
  Uses the engine built by .github/workflows/build-whisper.yml (the zip downloaded from the
  workflow run) and Ritemark's speech model. Prints one table and writes the same numbers to a
  JSON file. Round 4 also saves transcripts next to the report. Models are downloaded when
  missing to %USERPROFILE%\.ritemark\models\, where Ritemark will use them.

  Runs on the Windows PowerShell 5.1 that comes with Windows. Plug a laptop in first.

.EXAMPLE
  # Round 4: from PowerShell, with ffmpeg on PATH and the local prompt clips in et\ and en\.
  # Nested folders are supported. Clips outside those language folders use -Language (default et).
  .\windows-whisper-bench.ps1 -Round 4 -Zip .\whisper-win32-x64-V.zip, .\whisper-win32-x64-VO.zip, .\whisper-win32-x64-VB.zip -Clips .\prompt-clips

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\windows-whisper-bench.ps1 -Zip "$HOME\Downloads\whisper-win32-x64-V.zip"

.EXAMPLE
  # Round 2: Whisper large-v3-turbo q8_0 against f16, speed and Estonian accuracy on the same clips
  powershell -ExecutionPolicy Bypass -File .\windows-whisper-bench.ps1 -Zip "$HOME\Downloads\whisper-win32-x64-V.zip" -Round 2 -Clips "$HOME\Downloads\whisper-bench-audio-et.zip"

.EXAMPLE
  # Round 3: the same clips on the GPU (Vulkan), with the config VK engine, plus ten minutes of Transcribe
  powershell -ExecutionPolicy Bypass -File .\windows-whisper-bench.ps1 -Zip "$HOME\Downloads\whisper-win32-x64-VK.zip" -Round 3 -Clips "$HOME\Downloads\whisper-bench-audio-et.zip"

.EXAMPLE
  # also an Estonian recording of your own (wav, mp3, flac or ogg)
  powershell -ExecutionPolicy Bypass -File .\windows-whisper-bench.ps1 -Zip "$HOME\Downloads\whisper-win32-x64-V.zip" -Audio "$HOME\Desktop\eesti.wav"
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory)][string[]]$Zip,
  [string]$Audio,
  [string]$Language = 'et',
  [ValidateSet(1, 2, 3, 4)][int]$Round = 1,
  [string]$Clips
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Same pins as scripts/qa/whisper-contract-test.mjs and the model Ritemark downloads.
$WhisperCommit = '2eeeba56e9edd762b4b38467bab96c2517163158'
$ModelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin'
$ModelSha256 = '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69'
$ModelBytes = 1624555275
$SampleUrl = "https://raw.githubusercontent.com/ggml-org/whisper.cpp/$WhisperCommit/samples/jfk.wav"
# Round 2 (Sprint 129 W11). Jarmo, 2026-10-12: Parakeet (poor Estonian) and the Zipformer
# (Estonian and English only) are out, so no sherpa-onnx; Whisper q8_0 is measured against f16.
# q8_0 was 1.9x faster than f16 on a CPU in the Mac test, with the same Estonian WER.
$Q8Url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q8_0.bin'
$Q8Sha256 = '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1'
$Q8Bytes = 874188075

function Get-Sha256([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Get-Download([string]$Url, [string]$Path, [switch]$Progress) {
  # Resumes and retries: the model CDN can drop a 1.6 GB transfer more than once.
  $quiet = if ($Progress) { '--progress-bar' } else { '--silent' }
  for ($try = 1; $try -le 5; $try++) {
    & curl.exe --fail --location $quiet --show-error --continue-at - --retry 10 --retry-all-errors --retry-delay 5 --output $Path $Url
    if ($LASTEXITCODE -eq 0) { return }
    Write-Host "Download interrupted (curl exit $LASTEXITCODE); resuming, attempt $($try + 1) of 5..."
  }
  throw "Download failed after 5 attempts: $Url"
}

function Expand-Engine([string]$Archive, [string]$Destination) {
  Write-Host "Unpacking $Archive..."
  Unblock-File -LiteralPath $Archive
  Expand-Archive -LiteralPath $Archive -DestinationPath $Destination
  $binary = Join-Path $Destination 'win32-x64\whisper-cli.exe'
  if (-not (Test-Path -LiteralPath $binary)) { throw "No win32-x64\whisper-cli.exe in $Archive. Use an engine zip from the workflow run." }
  $sums = Join-Path $Destination 'info\SHA256SUMS'
  foreach ($line in (Get-Content -LiteralPath $sums)) {
    $hash, $name = $line -split '\s+', 2
    $file = Join-Path $Destination "win32-x64\$name"
    if ((Get-Sha256 $file) -ne $hash) { throw "$name does not match the build's checksum." }
  }
  [pscustomobject]@{
    binary = $binary
    build = (Get-Content -LiteralPath (Join-Path $Destination 'info\build-info.json') -Raw | ConvertFrom-Json)
  }
}

function Get-Q8Model([string]$ModelDir) {
  $q8 = Join-Path $ModelDir 'ggml-large-v3-turbo-q8_0.bin'
  if (-not ((Test-Path -LiteralPath $q8) -and ((Get-Item -LiteralPath $q8).Length -eq $Q8Bytes))) {
    Write-Host 'Downloading the Whisper q8_0 model (834 MB, once)...'
    New-Item -ItemType Directory -Path $ModelDir -Force | Out-Null
    Get-Download $Q8Url "$q8.partial" -Progress
    Move-Item -LiteralPath "$q8.partial" -Destination $q8 -Force
  }
  if ((Get-Sha256 $q8) -ne $Q8Sha256) { throw "The model at $q8 is damaged. Delete it and run this again." }
  $q8
}

function Invoke-Whisper {
  param([string[]]$Arguments, [string]$Binary = $exe)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Binary
  $psi.Arguments = ($Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $process = [Diagnostics.Process]::Start($psi)
  $spawnMs = $watch.Elapsed.TotalMilliseconds
  $stderrTask = $process.StandardError.ReadToEndAsync()
  $stdout = $process.StandardOutput.ReadToEnd()
  $process.WaitForExit()
  $watch.Stop()
  $stderr = $stderrTask.Result
  $timing = [ordered]@{}
  foreach ($m in [regex]::Matches($stderr, '(?m)^whisper_print_timings:\s+(\w+) time\s*=\s*([\d.]+) ms')) {
    $timing[$m.Groups[1].Value] = [double]$m.Groups[2].Value
  }
  foreach ($m in [regex]::Matches($stderr, '(?m)^whisper_vad_detect_speech:\s+vad time\s*=\s*([\d.]+) ms')) {
    $timing['vad'] += [double]$m.Groups[1].Value
  }
  [pscustomobject]@{
    exit = $process.ExitCode
    spawnMs = [Math]::Round($spawnMs, 2)
    wallMs = $watch.ElapsedMilliseconds
    loadMs = $timing['load']; encodeMs = $timing['encode']; decodeMs = $timing['decode'] + $timing['batchd']; totalMs = $timing['total']
    whisperMs = $timing
    text = (($stdout -split "`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(whisper_|main:|system_info)' }) -join ' '
    stderr = $stderr
  }
  $process.Dispose()
}

# Dictation's flags (voiceDictation/whisperCpp.ts dictationArgs), with -d for a 5 s or 10 s chunk.
# Not mirrored: since #1218 dictation also passes --vad --vad-model <binaries/models/ggml-silero-v5.1.2.bin>
# --vad-speech-pad-ms 500. This bench measures the decoder's speed on speech, so it runs without them.
function Get-DictationArgs([string]$File, [string]$Lang, [int]$Threads, [int]$Beam, [int]$DurationMs, [int]$AudioCtx = 0) {
  $list = @('--model', $model, '--language', $Lang, '--threads', "$Threads", '--no-timestamps', '--no-fallback',
    '--beam-size', "$Beam", '--entropy-thold', '2.4', '--logprob-thold', '-1.0', '--max-len', '0',
    '--duration', "$DurationMs")
  # Not a pre-approved setting: measured so Jarmo can decide with numbers (Sprint 129 W6).
  if ($AudioCtx -gt 0) { $list += @('--audio-ctx', "$AudioCtx") }
  $list + @($File)
}

function Invoke-PromptClip($Clip, [string]$Case, [string]$Lang, [int]$Threads, [string]$Flash, [int]$Run) {
  # Same arguments as voiceDictation/whisperCpp.ts dictationArgs(), with the flash setting under test.
  $flashFlag = if ($Flash -eq 'on') { '--flash-attn' } else { '--no-flash-attn' }
  $wav = $Clip.wav
  $result = Invoke-Whisper -Binary $engine.binary -Arguments @(
    '--model', $model, '--language', $Lang, '--threads', "$Threads", '--no-timestamps', '--no-fallback',
    '--beam-size', '8', '--entropy-thold', '2.4', '--logprob-thold', '-1.0', '--max-len', '0',
    '--output-txt', '--vad', '--vad-model', $vad, '--vad-speech-pad-ms', '500',
    '--output-json-full', '--output-file', $wav, $flashFlag, $wav
  )
  $hasJson = Test-Path -LiteralPath "$wav.json"
  $hasText = Test-Path -LiteralPath "$wav.txt"
  $ok = $result.exit -eq 0 -and $result.whisperMs.Contains('total') -and $hasJson -and $hasText
  if (-not $ok) {
    Write-Warning "$engineLabel / $($Clip.name) / $Case run $Run (exit $($result.exit)) did not produce all expected output."
  }
  $textFile = $null
  if ($hasText) {
    $textFile = Join-Path "$engineLabel\$Case-t$Threads-fa-$Flash" "$($Clip.name).run$Run.txt"
    $textPath = Join-Path $textDir $textFile
    [IO.Directory]::CreateDirectory((Split-Path -Parent $textPath)) | Out-Null
    [IO.File]::Move("$wav.txt", $textPath)
  }
  if ($hasJson) { Remove-Item -LiteralPath "$wav.json" }
  $times = [ordered]@{ spawn = $result.spawnMs; wall = $result.wallMs }
  foreach ($name in $result.whisperMs.Keys) { $times[$name] = $result.whisperMs[$name] }
  [pscustomobject]@{
    ok = $ok
    exit = $result.exit
    errorOutput = if (-not $ok) { $result.stderr }
    language = $Lang
    detectedLanguage = [regex]::Match($result.stderr, 'auto-detected language:\s*(\w+)').Groups[1].Value
    timingMs = $times
    textFile = $textFile
    systemInfo = [regex]::Match($result.stderr, '(?m)^system_info:.*').Value.Trim()
    backends = @([regex]::Matches($result.stderr, '(?m)^load_backend:.*') | ForEach-Object { $_.Value.Trim() })
  }
}

function Write-PromptTimings([string]$Label, $Times) {
  $stages = foreach ($name in $Times.Keys) { '{0} {1:N1}' -f $name, $Times[$name] }
  Write-Host ("  {0,-8} {1} ms" -f $Label, ($stages -join '  '))
}

function Invoke-PromptRound([string]$Work, [string]$ModelDir) {
  if (-not $Clips -or -not (Test-Path -LiteralPath $Clips -PathType Container)) {
    throw 'Round 4 needs -Clips pointing to a local folder.'
  }
  if ($Language -notmatch '^[a-z]{2,3}$') { throw 'Set -Language to a named language code.' }
  $clipDir = (Get-Item -LiteralPath $Clips).FullName.TrimEnd('\')
  $inputs = @(Get-ChildItem -LiteralPath $Clips -Recurse -File |
    Where-Object { $_.Extension -in '.wav', '.mp3', '.flac', '.ogg', '.opus', '.m4a', '.aac', '.mp4', '.webm' } |
    Sort-Object FullName)
  if ($inputs.Count -eq 0) { throw "No audio clips in $Clips." }
  $vad = Join-Path $PSScriptRoot '..\..\extensions\ritemark\binaries\models\ggml-silero-v5.1.2.bin'
  if (-not (Test-Path -LiteralPath $vad -PathType Leaf)) { throw "The Ritemark VAD model was not found at $vad." }
  $vad = (Resolve-Path -LiteralPath $vad).Path
  $ffmpeg = (Get-Command ffmpeg.exe -CommandType Application -ErrorAction Stop).Source
  Write-Host 'Converting clips to 16 kHz mono WAV...'
  $clipRows = @(for ($i = 0; $i -lt $inputs.Count; $i++) {
    $name = $inputs[$i].FullName.Substring($clipDir.Length + 1)
    $folder = ($name -split '\\', 2)[0]
    $lang = if ($folder -in 'et', 'en') { $folder } else { $Language }
    $wav = Join-Path $Work "clip-$i.wav"
    & $ffmpeg -nostdin -hide_banner -loglevel error -i ($inputs[$i].FullName) -vn -ac 1 -ar 16000 -c:a pcm_s16le $wav
    if ($LASTEXITCODE -ne 0) { throw "ffmpeg could not convert $name (exit $LASTEXITCODE)." }
    [pscustomobject]@{ name = $name; language = $lang; wav = $wav }
  })

  $model = Get-Q8Model $ModelDir
  $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $reportBase = Join-Path (Get-Location) "asr-bench-round4-$($env:COMPUTERNAME)-$stamp"
  $textDir = "$reportBase-texts"
  $engines = @(
    for ($i = 0; $i -lt $Zip.Count; $i++) {
      # Extract in input order so the first-prompt probe is the first invocation of each engine.
      Expand-Engine $Zip[$i] (Join-Path $Work "engine-$i")
    }
  )
  Write-Host ''
  Write-Host ("CPU: {0}, {1} cores / {2} threads. {3} prompt clips." -f
    $cpu.Name.Trim(), $cpu.NumberOfCores, $cpu.NumberOfLogicalProcessors, $clipRows.Count)
  $results = @(for ($i = 0; $i -lt $engines.Count; $i++) {
    $engine = $engines[$i]
    $engineLabel = "$($engine.build.config)-$($i + 1)"
    $probeClip = $clipRows[0]
    Write-Host "$engineLabel auto, $($probeClip.name) (12 threads, flash on)"
    $auto = Invoke-PromptClip $probeClip 'auto' 'auto' 12 'on' 1
    Write-PromptTimings 'auto' $auto.timingMs

    $idle = @(foreach ($clip in $clipRows) {
      foreach ($threads in 12, 16) {
        foreach ($flash in 'on', 'off') {
          Write-Host "$engineLabel idle, $($clip.name) ($($clip.language), $threads threads, flash $flash)"
          $runs = @(for ($run = 1; $run -le 3; $run++) {
            $sample = Invoke-PromptClip $clip 'idle' $clip.language $threads $flash $run
            Write-PromptTimings "run $run" $sample.timingMs
            $sample
          })
          $medianMs = [ordered]@{}
          if (@($runs | Where-Object { -not $_.ok }).Count -eq 0) {
            foreach ($name in $runs[0].timingMs.Keys) {
              $values = @($runs | ForEach-Object { $_.timingMs[$name] } | Where-Object { $null -ne $_ } | Sort-Object)
              if ($values.Count -eq 3) { $medianMs[$name] = $values[1] }
            }
            Write-PromptTimings 'median' $medianMs
          }
          [pscustomobject]@{ clip = $clip.name; threads = $threads; flash = $flash; runs = $runs; medianMs = $medianMs }
        }
      }
    })

    Write-Host "$engineLabel four busy cores, $($probeClip.name) ($($probeClip.language), 12 threads, flash on)"
    $jobs = @()
    try {
      foreach ($worker in 1..4) {
        $jobs += Start-Job -ScriptBlock {
          'ready'
          while ($true) { $null = [Math]::Sqrt(2.0) }
        }
      }
      $deadline = (Get-Date).AddSeconds(30)
      while (@($jobs | Where-Object { $_.State -ne 'Running' -or -not $_.HasMoreData }).Count -gt 0) {
        if ((Get-Date) -ge $deadline -or @($jobs | Where-Object { $_.State -in 'Failed', 'Stopped', 'Completed' }).Count -gt 0) {
          throw 'The four CPU load jobs did not start.'
        }
        Start-Sleep -Milliseconds 100
      }
      $busy = Invoke-PromptClip $probeClip 'busy' $probeClip.language 12 'on' 1
    } finally {
      $jobs | Stop-Job
      $jobs | Remove-Job -Force
    }
    Write-PromptTimings 'busy' $busy.timingMs
    [pscustomobject]@{
      engine = $engineLabel; zip = $Zip[$i]; build = $engine.build
      probeClip = $probeClip.name; probeThreads = 12; probeFlash = 'on'; busyCores = 4
      auto = $auto; busy = $busy; idle = $idle
    }
  })
  $reportPath = "$reportBase.json"
  [ordered]@{
    computer = $env:COMPUTERNAME; cpu = $cpu.Name.Trim(); cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors
    transcriptDirectory = Split-Path -Leaf $textDir
    clips = @($clipRows | Select-Object name, language)
    results = $results
  } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $reportPath -Encoding UTF8
  Write-Host "Done. Report: $reportPath"
  Write-Host "Transcripts: $textDir"
}

$modelDir = Join-Path $HOME '.ritemark\models'
if ($Round -eq 4) {
  $work = Join-Path $env:TEMP "rm-whisper-bench-$([guid]::NewGuid())"
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Invoke-PromptRound $work $modelDir
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force
  }
  return
}

if ($Zip.Count -ne 1) { throw "Round $Round needs one engine zip." }
$work = Join-Path $env:TEMP 'rm-whisper-bench'
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $work | Out-Null
$engine = Expand-Engine $Zip[0] $work
$exe = $engine.binary
$buildInfo = $engine.build

$model = Join-Path $modelDir 'ggml-large-v3-turbo.bin'
if ($true) {  # Rounds 1 to 3 use the f16 model
  if ((Test-Path -LiteralPath $model) -and ((Get-Item -LiteralPath $model).Length -eq $ModelBytes)) {
    Write-Host 'Checking the speech model already on this computer...'
  } else {
    Write-Host 'Downloading the speech model (1.5 GB, once; Ritemark uses the same file)...'
    New-Item -ItemType Directory -Path $modelDir -Force | Out-Null
    Get-Download $ModelUrl "$model.partial" -Progress
    Move-Item -LiteralPath "$model.partial" -Destination $model -Force
  }
  if ((Get-Sha256 $model) -ne $ModelSha256) { throw "The model at $model is damaged. Delete it and run this again." }
}

$jfk = Join-Path $work 'jfk.wav'
Get-Download $SampleUrl $jfk

# Ten minutes for the Transcribe run: jfk.wav (16 kHz mono PCM, 44-byte header) repeated with 1 s gaps.
$jfkBytes = [System.IO.File]::ReadAllBytes($jfk)
$pcm = New-Object byte[] ($jfkBytes.Length - 44)
[Array]::Copy($jfkBytes, 44, $pcm, 0, $pcm.Length)
$gap = New-Object byte[] 32000
$long = Join-Path $work 'ten-minutes.wav'
$stream = [System.IO.File]::Create($long)
$writer = New-Object System.IO.BinaryWriter($stream)
$repeats = [int][Math]::Ceiling(600 / (($pcm.Length + $gap.Length) / 32000.0))
$dataBytes = $repeats * ($pcm.Length + $gap.Length)
$writer.Write([Text.Encoding]::ASCII.GetBytes('RIFF')); $writer.Write([int](36 + $dataBytes))
$writer.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt ')); $writer.Write([int]16); $writer.Write([int16]1); $writer.Write([int16]1)
$writer.Write([int]16000); $writer.Write([int]32000); $writer.Write([int16]2); $writer.Write([int16]16)
$writer.Write([Text.Encoding]::ASCII.GetBytes('data')); $writer.Write([int]$dataBytes)
for ($i = 0; $i -lt $repeats; $i++) { $writer.Write($pcm); $writer.Write($gap) }
$writer.Close()

if ($Round -ge 2) {
  if (-not $Clips) { throw "Round $Round needs -Clips: the whisper-bench-audio-et zip from the same workflow run." }
  $gpuLines = @()
  if ($Round -eq 3) {
    # Round 3 (Sprint 129 W12, Jarmo 2026-10-12: Windows GPU "if it can be done"): config VK only.
    if (-not (Test-Path -LiteralPath (Join-Path $work 'win32-x64\ggml-vulkan.dll'))) { throw 'Round 3 needs the whisper-win32-x64-VK zip (it has ggml-vulkan.dll).' }
    Write-Host 'Looking for a Vulkan GPU...'
    $probe = Invoke-Whisper @('--model', $model, '--language', 'en', $jfk)
    $gpuLines = @(($probe.stderr -split "`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ -match 'ggml_vulkan|Vulkan|backend_init_gpu' })
    $gpuLines | ForEach-Object { Write-Host "  $_" }
    if ($probe.exit -ne 0) { Write-Host $probe.stderr; throw "whisper-cli exited with $($probe.exit) on the GPU check." }
    if (-not ($probe.stderr -match 'using Vulkan\d* backend')) { throw 'whisper-cli did not use a Vulkan GPU on this computer (lines above). Please send this output.' }
    Write-Host 'Checking that the same engine still works without the GPU (--no-gpu)...'
    $cpuOnly = Invoke-Whisper @('--model', $model, '--language', 'en', '--no-gpu', $jfk)
    if ($cpuOnly.exit -ne 0 -or -not $cpuOnly.text) { Write-Host $cpuOnly.stderr; throw "The engine failed without the GPU (exit $($cpuOnly.exit))." }
    Write-Host ("  CPU only: exit 0, {0:N0} ms: {1}" -f $cpuOnly.wallMs, $cpuOnly.text)
  }

  $clipDir = Join-Path $work 'clips'
  Unblock-File -LiteralPath $Clips
  Expand-Archive -LiteralPath $Clips -DestinationPath $clipDir
  $clipRows = @(Get-Content -LiteralPath (Join-Path $clipDir 'refs.tsv') -Encoding UTF8 | Where-Object { $_ } | ForEach-Object {
    $f = $_ -split "`t"; [pscustomobject]@{ file = (Join-Path $clipDir $f[0]); name = $f[0]; reference = $f[1] }
  })
  $clipSeconds = ($clipRows | ForEach-Object { ((Get-Item -LiteralPath $_.file).Length - 44) / 32000.0 } | Measure-Object -Sum).Sum

  $q8 = Get-Q8Model $modelDir

  function Get-WerText([string]$Text) {
    ($Text.Normalize([Text.NormalizationForm]::FormC).ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim()
  }
  function Get-WordErrors([string]$Ref, [string]$Hyp) {
    $r = @(if ($Ref) { $Ref -split ' ' }); $h = @(if ($Hyp) { $Hyp -split ' ' })
    $prev = 0..$h.Count
    for ($i = 1; $i -le $r.Count; $i++) {
      $cur = New-Object int[] ($h.Count + 1); $cur[0] = $i
      for ($j = 1; $j -le $h.Count; $j++) {
        $cost = if ($r[$i - 1] -eq $h[$j - 1]) { 0 } else { 1 }
        $cur[$j] = [Math]::Min([Math]::Min($prev[$j] + 1, $cur[$j - 1] + 1), $prev[$j - 1] + $cost)
      }
      $prev = $cur
    }
    [pscustomobject]@{ errors = $prev[$h.Count]; words = $r.Count }
  }
  function Measure-Wer($Texts) {
    $e = 0; $w = 0
    for ($i = 0; $i -lt $clipRows.Count; $i++) {
      $s = Get-WordErrors (Get-WerText $clipRows[$i].reference) (Get-WerText $Texts[$i]); $e += $s.errors; $w += $s.words
    }
    [Math]::Round(100.0 * $e / [Math]::Max(1, $w), 1)
  }
  $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
  $threads = [int]$cpu.NumberOfLogicalProcessors
  $cores = [int]$cpu.NumberOfCores
  $results = New-Object System.Collections.Generic.List[object]
  Write-Host ''
  Write-Host ("CPU: {0}, {1} cores / {2} threads. {3} Estonian clips, {4:N0} s of audio (FLEURS, CC BY 4.0)." -f $cpu.Name.Trim(), $cores, $threads, $clipRows.Count, $clipSeconds)

  # Whisper: one process per clip with dictation's flags, the way Ritemark runs it today.
  $device = if ($Round -eq 3) { 'gpu' } else { 'cpu' }
  foreach ($m in @(@("whisper-turbo-q8_0-$device", $q8), @("whisper-turbo-f16-$device", $model))) {
    Write-Host "$($m[0]) (one process per clip, as dictation runs today)..."
    $null = Invoke-Whisper @('--model', $m[1], '--language', 'et', '--threads', "$threads", $jfk)
    $wTexts = @(); $wWall = 0; $wLoad = 0; $wEncode = 0
    foreach ($c in $clipRows) {
      $r = Invoke-Whisper @('--model', $m[1], '--language', 'et', '--threads', "$threads", '--no-timestamps', '--no-fallback',
        '--beam-size', '8', '--entropy-thold', '2.4', '--logprob-thold', '-1.0', '--max-len', '0', $c.file)
      $wTexts += , $r.text; $wWall += $r.wallMs; $wLoad += [double]$r.loadMs; $wEncode += [double]$r.encodeMs
    }
    $results.Add([pscustomobject]@{ engine = $m[0]; threads = $threads; wer = (Measure-Wer $wTexts); wallMs = $wWall; loadMs = [int]$wLoad
      encodeMs = [int]$wEncode; perClipMs = [int]($wWall / $clipRows.Count); rtf = [Math]::Round($wWall / 1000.0 / $clipSeconds, 3); texts = $wTexts })
  }
  $transcribe = $null
  if ($Round -eq 3) {
    Write-Host 'Transcribe: ten minutes of audio on the GPU...'
    # Transcribe's flags (speech/engines/whisperLocalEngine.ts transcribeArgs).
    $t10 = Invoke-Whisper @('-m', $model, '-f', $long, '-ojf', '-of', (Join-Path $work 'transcript'), '-pp', '-t', "$threads", '-l', 'en')
    $transcribe = [pscustomobject]@{ exit = $t10.exit; wallMs = $t10.wallMs; loadMs = $t10.loadMs; encodeMs = $t10.encodeMs; decodeMs = $t10.decodeMs
      realTime = [Math]::Round($t10.wallMs / 600000.0, 3) }
  }

  Write-Host ''
  Write-Host ('{0,-26} {1,7} {2,7} {3,10} {4,9} {5,10} {6,10} {7,7}' -f 'engine', 'threads', 'WER %', 'per clip', 'load', 'encode', 'total', 'RTF')
  foreach ($r in $results) {
    Write-Host ('{0,-26} {1,7} {2,7} {3,8:N0}ms {4,7:N0}ms {5,8:N0}ms {6,8:N0}ms {7,7}' -f $r.engine, $r.threads, $r.wer, $r.perClipMs, $r.loadMs, $r.encodeMs, $r.wallMs, $r.rtf)
  }
  Write-Host '(Per clip includes loading the model each time, as dictation does today; load and encode are the totals of those.)'
  if ($transcribe) {
    Write-Host ('Transcribe, ten minutes on the GPU: {0:N0} ms ({1}x real time), load {2:N0}, encode {3:N0}, decode {4:N0}, exit {5}' -f
      $transcribe.wallMs, $transcribe.realTime, $transcribe.loadMs, $transcribe.encodeMs, $transcribe.decodeMs, $transcribe.exit)
  }
  $reportPath = Join-Path (Get-Location) "asr-bench-round$Round-$($env:COMPUTERNAME).json"
  [ordered]@{ computer = $env:COMPUTERNAME; cpu = $cpu.Name.Trim(); cores = $cores; threads = $threads; build = $buildInfo.runId; config = $buildInfo.config
    gpu = $gpuLines; transcribe = $transcribe
    clips = @($clipRows | ForEach-Object { $_.name }); references = @($clipRows | ForEach-Object { $_.reference }); results = $results } |
    ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $reportPath -Encoding UTF8
  Write-Host ''
  Write-Host "Done. Please send the table above and this file: $reportPath"
  return
}

$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$logical = [int]$cpu.NumberOfLogicalProcessors
$cores = [int]$cpu.NumberOfCores
$os = Get-CimInstance Win32_OperatingSystem
$sac = $null
try { $sac = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState -ErrorAction Stop).VerifiedAndReputablePolicyState } catch { }
$sacText = switch ($sac) { 0 { 'Off' } 1 { 'On' } 2 { 'Evaluation' } default { 'unknown' } }
$power = 'unknown'
try { $battery = Get-CimInstance Win32_Battery -ErrorAction Stop; $power = if (-not $battery) { 'mains (no battery)' } elseif ($battery.BatteryStatus -eq 2) { 'plugged in' } else { 'on battery' } } catch { }

Write-Host ''
Write-Host "CPU: $($cpu.Name.Trim()) - $cores cores, $logical threads. Windows: $($os.Caption) $($os.Version). Power: $power. Smart App Control: $sacText."
Write-Host 'Warming up (the first run reads the model from disk and lets antivirus scan it)...'
$warm = Invoke-Whisper (Get-DictationArgs $jfk 'en' 4 8 5000)
if ($warm.exit -ne 0) { Write-Host $warm.stderr; throw "whisper-cli exited with $($warm.exit) on the first run." }
$backend = ([regex]::Matches($warm.stderr, 'load_backend: loaded CPU backend from (.+)') | ForEach-Object { Split-Path -Leaf $_.Groups[1].Value.Trim() }) -join ', '
$systemInfo = [regex]::Match($warm.stderr, 'system_info:.*').Value

$rows = New-Object System.Collections.Generic.List[object]
function Add-Row([string]$Case, [int]$Threads, [int]$Beam, [string]$Audio, $Result, [int]$AudioCtx = 0) {
  $row = [pscustomobject]@{
    case = $Case; threads = $Threads; beam = $Beam; audioCtx = $AudioCtx; audio = $Audio; exit = $Result.exit
    wallMs = $Result.wallMs; loadMs = $Result.loadMs; encodeMs = $Result.encodeMs; decodeMs = $Result.decodeMs; text = $Result.text
  }
  $rows.Add($row)
  Write-Host ('{0,-22} t={1,-2} beam={2} {3,-6} wall {4,7:N0} ms  load {5,6:N0}  encode {6,7:N0}  decode {7,6:N0}  exit {8}' -f
    $Case, $Threads, $Beam, $Audio, $row.wallMs, $row.loadMs, $row.encodeMs, $row.decodeMs, $row.exit)
}

Write-Host ''
Write-Host '1/3  Thread count (dictation, 5 s chunk, beam 8)'
$threadOptions = @(4, [Math]::Max(1, [int]($logical / 2)), $logical) | Sort-Object -Unique
foreach ($t in $threadOptions) { Add-Row 'threads' $t 8 'jfk 5s' (Invoke-Whisper (Get-DictationArgs $jfk 'en' $t 8 5000)) }
$best = ($rows | Where-Object { $_.case -eq 'threads' -and $_.exit -eq 0 } | Sort-Object wallMs | Select-Object -First 1).threads

Write-Host ''
Write-Host "2/3  Beam size and chunk length (dictation, $best threads)"
foreach ($beam in 8, 5, 1) {
  foreach ($ms in 5000, 10000) {
    Add-Row 'beam/chunk' $best $beam ("jfk {0}s" -f ($ms / 1000)) (Invoke-Whisper (Get-DictationArgs $jfk 'en' $best $beam $ms))
  }
}
if ($Audio) {
  foreach ($beam in 8, 5, 1) {
    Add-Row 'your audio 10s' $best $beam 'yours' (Invoke-Whisper (Get-DictationArgs (Resolve-Path -LiteralPath $Audio).Path $Language $best $beam 10000))
  }
}

Write-Host ''
Write-Host "2b   Shorter audio window for short chunks (beam 8, $best threads)"
# Whisper normally pads every call to 30 s (audio context 1500). A 5 s chunk needs ~250 of it.
foreach ($pair in @(@(5000, 320), @(10000, 576))) {
  $label = "jfk {0}s ac{1}" -f ($pair[0] / 1000), $pair[1]
  Add-Row 'audio window' $best 8 $label (Invoke-Whisper (Get-DictationArgs $jfk 'en' $best 8 $pair[0] $pair[1])) $pair[1]
}
if ($Audio) {
  Add-Row 'your audio ac576' $best 8 'yours' (Invoke-Whisper (Get-DictationArgs (Resolve-Path -LiteralPath $Audio).Path $Language $best 8 10000 576)) 576
}

Write-Host ''
Write-Host "3/3  Transcribe: ten minutes of audio, $best threads (takes a while)"
$outBase = Join-Path $work 'transcript'
# Transcribe's flags (speech/engines/whisperLocalEngine.ts transcribeArgs).
$long10 = Invoke-Whisper @('-m', $model, '-f', $long, '-ojf', '-of', $outBase, '-pp', '-t', "$best", '-l', 'en')
Add-Row 'transcribe 10 min' $best 5 'synthetic' $long10

$report = [ordered]@{
  computer = $env:COMPUTERNAME
  cpu = $cpu.Name.Trim(); cores = $cores; threads = $logical
  memoryGB = [Math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
  windows = "$($os.Caption) $($os.Version)"
  power = $power
  smartAppControl = $sacText
  build = [ordered]@{ config = $buildInfo.config; runId = $buildInfo.runId; cmakeFlags = $buildInfo.cmakeFlags }
  cpuBackend = $backend
  systemInfo = $systemInfo
  warmupWallMs = $warm.wallMs
  bestThreads = $best
  rows = $rows
}
$reportPath = Join-Path (Get-Location) "whisper-bench-$($env:COMPUTERNAME).json"
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $reportPath -Encoding UTF8

Write-Host ''
Write-Host 'Transcripts, to compare beam sizes:'
$rows | Where-Object { $_.case -ne 'threads' -and $_.case -ne 'transcribe 10 min' } |
  ForEach-Object { Write-Host ('  beam {0} {1,-12}: {2}' -f $_.beam, $_.audio, $_.text) }
Write-Host ''
Write-Host "CPU backend chosen: $backend"
Write-Host "Done. Please send the output above, or this file: $reportPath"
