# #1285: the Search view skips online-only files

This was the technical plan for Sprint 198 PR 4, written from measurements on the Mac. Sections 0–6 are the plan as it was approved; section 7 says what was built, how it was checked, and where it differs from the plan.

Scope: VS Code's Search view (Ritemark calls it "Advanced search") must not download iCloud or OneDrive files that are kept online only. The Experience lead chose way (a): keep the view, skip those files, and show one quiet line at the top of the results with a "Download and search" link. No product code is in this plan. Paths under `vscode/` are read from `.worktrees/sprint-198-frame-menus/vscode` (gitlink d956e8a6ac, patched). Line numbers are from that tree.

## 0. What I measured on this Mac today (18 Dec 2026)

I made a disposable folder `zz-ritemark-1285-probe` in iCloud Drive with three files: `online.md` (432,422 bytes), `sub/online2.md` (216,223 bytes) and `local.md`. I evicted the two big ones with `brctl evict`, ran the probes below, and then deleted the folder. Nothing else in iCloud Drive was touched.

After eviction, `stat -f %Xf` gave flags `0x40000060` (SF_DATALESS 0x40000000 is set) with 0 blocks. `local.md` had flags `0x40` and 8 blocks.

These left both files at 0 blocks: Node `fs.readdirSync` plus `fs.statSync` over the tree; `rg --files --hidden --no-require-git` (VS Code's bundled ripgrep 15.0.0); `open()` then `close()` with no read; `rg --json -g '!/online.md' -g '!/sub/online2.md' …` (it found the one match in `local.md`); and rg run under `setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, OFF)`. In that last run rg printed `rg: ./online.md: Resource deadlock avoided (os error 11)` for each dataless file, exited with code 2, still reported the local match, and downloaded nothing. The policy inherited from the shell was 2 (ON).

These downloaded: a plain `rg --json` search (0 → 848 and 0 → 424 blocks, in 1.3 s). This repeats the issue. `brctl download <file>` returns at once and the file arrives within about a second. Node `readSync` of 1 byte at offset 0 also downloads, and it brings down the whole file (0 → 848 blocks).

Node 22 `fs.Stats` has no `flags` field. Its keys are dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks and the four times. So Node cannot read `st_flags`, but `blocks` is enough.

Cost: a pre-scan (`rg --files` plus `fs.promises.stat` on every listed file, 64 at a time) of VS Code's `src` folder (12,408 files) took 65–110 ms. A full rg text search of the same tree took 190 ms.

## 1. Where the text search runs

Process: the extension host (Node). In a desktop window, `MainThreadSearch`'s constructor calls `$enableExtensionHostSearch()` (`src/vs/workbench/api/browser/mainThreadSearch.ts:34`). The node ExtHostSearch then registers `RipgrepSearchProvider` as the `file`-scheme text search provider and the internal file search (`src/vs/workbench/api/node/extHostSearch.ts:91-101`). The workbench `SearchService` routes each scheme to its provider (`src/vs/workbench/services/search/common/searchService.ts:173-320`). The request reaches the extension host through `$provideTextSearchResults` (`api/browser/mainThreadSearch.ts:227`, `api/common/extHostSearch.ts:170-178`). There `NativeTextSearchManager` (`api/node/extHostSearch.ts:164`, `services/search/node/textSearchManager.ts:12-19`) calls the provider.

ripgrep: `RipgrepSearchProvider.provideTextSearchResults` (`services/search/node/ripgrepSearchProvider.ts:21-51`) gets all folders of the query in one call and runs one `RipgrepTextSearchEngine.provideTextSearchResultsWithRgOptions` per folder (`services/search/node/ripgrepTextSearchEngine.ts:47`). That function resolves `rgDiskPath()` (`base/node/ripgrep.ts:8-15`, `@vscode/ripgrep-universal`), builds the arguments with `getRgArgs` (line 68), and runs `cp.spawn(rgPath, rgArgs, { cwd: folder.fsPath })` (line 78). The output is `--json`, parsed by `RipgrepParser`. stderr is collected (lines 117-125) and treats only a few first lines as fatal (`rgErrorMsgForDisplay`, lines 162-192). Any other stderr, such as rg's per-file read errors, is ignored, and the search resolves normally (lines 140-149).

Includes and excludes: `getRgArgs` (`ripgrepTextSearchEngine.ts:406-528`) turns the includes into `-g '!*'` plus `-g <glob>` for each, or `-g **…` for double-star includes (lines 415-438). Each exclude becomes `-g '!<anchored glob>'` (lines 440-442). It also sets `--max-filesize`, `--no-ignore` / `--no-ignore-parent` (useIgnoreFiles), `--follow`, `--encoding`, `--threads`, `--no-config`, `--no-ignore-global` and `--json`. The arguments end with `-- <pattern> .`. Quick Open's file search is a separate `rg --files` (`services/search/node/ripgrepFileSearch.ts:22,31`). It only lists files, and my probe shows it doesn't download.

The same provider also serves the Search editor and quick text search, so a fix inside the engine protects those too. They just won't show the line.

## 2. Telling a cloud-only file without reading it

macOS: dataless files have SF_DATALESS in `st_flags` (seen above). Node can't read `st_flags`. A native module, `getattrlist` or a helper binary could, but none is needed. Ritemark's rule already works: `size > 0 && blocks === 0` means online-only (`extensions/ritemark/src/utils/cloudFiles.ts:48-52`, `cloudState`). The Sprint 148 research (`docs/development/releases/v2.2.0/sprint-148-search-words/research/walk-and-cloud.md:26-36`) and #1280's Mac proof (0 blocks after 60 s of Ritemark's own work) back it. A sparse file with no blocks holds no words, so skipping it loses nothing. A file the file system stores compressed keeps its blocks and is read. Reuse this rule. The VS Code patch can't import extension code, so it copies the three-line rule and names `cloudFiles.ts` in a comment. Tests in both places keep the two copies the same.

Windows: Ritemark today skips everything under a OneDrive folder (`cloudFiles.ts:36-47`). The A4 audit (`docs/development/releases/v2.6.0/sprint-187-tiptap3-border-skills/research/a4-windows-cloud-check.md:7,13-19`) lists the bits: RECALL_ON_DATA_ACCESS 0x400000, RECALL_ON_OPEN 0x40000 and OFFLINE 0x1000. It says Node exposes no attribute mask and that `blocks` isn't available on Windows. The second point is out of date. Current libuv (`src/win/fs.c`, `fs__stat_assign_statbuf`) sets `st_blocks = AllocationSize >> 9` and `st_flags = 0`. Its `fs__stat_path` asks `GetFileInformationByName(FileStatBasicByNameInfo)` without opening a handle. Only as a fallback does it open with `FILE_READ_ATTRIBUTES` and `FILE_FLAG_BACKUP_SEMANTICS`, which is an attribute-only open that shouldn't hydrate. An online-only OneDrive placeholder has an allocation size of 0 (Explorer's "Size on disk: 0 bytes"), so the same `size > 0 && blocks === 0` test should find it.

That test has one known false positive: a tiny NTFS file stored inside the MFT also reports 0 bytes on disk. So on Windows, `blocks === 0` only marks a candidate, and a batched attribute probe confirms it. The probe is one `powershell -NoProfile -NonInteractive` per search that reads `[IO.File]::GetAttributes()` for the candidate paths, which it gets on stdin. A candidate is online-only if any of 0x400000, 0x40000 or 0x1000 is set. If the probe fails or times out, the candidate is still skipped, as A4 requires. Usually there are few candidates, or none, so there is usually no PowerShell start at all. Whether all of this holds on Windows is proven only by Gate 2 (section 6).

## 3. Keeping ripgrep from opening them

Does ripgrep read a file to decide it's binary? Yes. Binary detection looks for NUL bytes in the content during the search (`rg --help`, `--text` / `--binary`). So every file rg chooses gets read, whether by mmap or by read. `--no-mmap` makes no difference, because either way the first byte read materializes the file. Opening alone does not (measured). `--max-filesize` is decided from metadata.

(i) Pre-scan into an exclude list. List with `rg --files`, using the same file-selecting arguments as the text search (globs, ignore flags, `--hidden`, `--follow`, `--max-filesize`, `--no-config`). Then `stat` each listed path and append one `-g '!/<path>'` per online-only file after every other `-g`, because the later glob wins (`rg --help`, `-g`). Cost: 65–110 ms for 12k files (measured). The file list has the same scope as the search, so the count is exactly the files that wouldn't be searched.

Limits: macOS ARG_MAX is 1,048,576 (`getconf ARG_MAX`). Windows CreateProcess allows 32,767 characters for the whole command line, so set a budget of about 24,000 characters for the exclusions. If they go over, first collapse any folder whose listed files are all online-only into `-g '!/<dir>/**'`. This is the common "new PC, everything online" case. If they still go over, use (iii).

`--ignore-file` can't do the job. rg gives its rules lower precedence than both `.gitignore` and `-g` (`rg --help`, `--ignore-file`), so the person's "files to include" glob would override it and the file would be searched. The glob text must escape glob metacharacters with classes (`[*]`, `[?]`, `[[]`, `[{]`), because globset doesn't treat backslash as an escape on Windows.

(iii) A file list instead of a walk. rg has no `--files-from`. The fallback is to run rg several times on chunks of explicit local paths (`-- <pattern> f1 f2 …`), each chunk under the budget. The same `RipgrepParser` and result limit carry over the runs, one after another. Explicit paths bypass rg's ignore rules, but the list already came from the filtered `--files` run.

(iv) macOS only, the strongest guard: run rg with dataless materialization off. A child inherits the policy ("New processes inherit the policy of their parent process", `man setiopolicy_np`). rg then fails each dataless file with EDEADLK and downloads nothing, even if a file was evicted between the pre-scan and the search (measured). `taskpolicy` has no flag for it, and Node/Electron can't call `setiopolicy_np`. So this needs a tiny signed universal helper (`setiopolicy_np(...OFF)` then `execv(rg)`) in `extensions/ritemark/binaries/`. That is shell tier, with codesign and notarization. Setting the policy on the extension host itself would break the person's own reads (Publish, PDF), which must still download. I recommend it as a follow-up, not as part of the first PR. As a bonus, its stderr lines name exactly the skipped files.

Is listing safe? Yes on the Mac: `readdir`, `stat` and `rg --files` left both files at 0 blocks (section 0). The #1280 proof says the same for Ritemark's index walk and the project home. On Windows, a directory listing of a placeholder folder may fill in that folder's list of names, but that is metadata, not file bytes. Under Files On-Demand, file bytes come down only on a data read. Gate 2 confirms this.

One remaining edge case: rg reads `.gitignore` and `.ignore` files while it walks. A dataless `.gitignore` would come down (it's tiny). Only guard (iv) prevents that. Write it down; don't block on it.

## 4. The line, the link, and asking for a download

Where: the view already shows provider messages at the top of the results. `TextSearchComplete2.message` (`services/search/common/searchExtTypes.ts:383-421`) → `TextSearchManager.getMessagesFromResults` (`services/search/common/textSearchManager.ts:93,106-110`) → RPC → `SearchService` merges them and drops duplicates by `type + text + trusted` (`common/searchService.ts:215`) → `SearchView.onSearchComplete` → `addMessage` (`contrib/search/browser/searchView.ts:1901-1905, 2178-2182`) → `renderSearchMessage` (`contrib/search/browser/searchMessage.ts:21-70`), inside `.messages.text-search-provider-messages` (`searchView.ts:592`, CSS `media/searchview.css:412-416`). This area sits above the tree, under the "N results in M files" line, and it shows even when there are no results (lines 1832-1905).

The built-in link path is a poor fit. `renderSearchMessage` puts an Info/Warning icon on every message, so the line isn't quiet. Its command links run `executeCommand(parsed.path)` with no arguments, then re-run the search only if the command returns `{triggerSearch: true}` (lines 47-54). There is no way to change the text to "Downloading 3 files…" while it works. Instead, carry the list as data and draw Ritemark's own line in the view.

The message carries an optional `ritemarkOnlineOnly: string[]` (absolute fsPaths) next to `text`, `type` and `trusted`. JSON RPC keeps the extra field. `RipgrepSearchProvider` sums the lists from all folders into one message, so the duplicate filter at `searchService.ts:215` can't drop one folder's line.

`SearchView.addMessage` spots the field and draws one plain line with no icon: "3 files are online-only and weren't searched." followed by a `SearchLinkButton` "Download and search" (`searchView.ts:2498-2506`, the same link the view already uses for "Search again"). For one file: "1 file is online-only and wasn't searched." Since the line ends with a link, a separator is needed (". Download and search" or " – "). The Experience lead's text is the authority.

On click, the line becomes "Downloading 3 files…". Then, for each path, at most 4 at a time and cancelled if a new search starts: `fileService.readFile(uri, { length: 1 })` (`platform/files/common/files.ts:363-369`; `fileService` is at `searchView.ts:212`). Then `this.triggerQueryChange({ preserveFocus: false })` runs the same search again with the same pattern, flags and include/exclude. When a file can't be read (OneDrive offline: patch 011 already maps that error, `patches/vscode/011-ritemark-cloud-file-error.patch`), the search still runs again, and that file shows up again in the line. The Experience lead decides whether more is needed.

How the download is asked for: a normal read. Ritemark already works this way: "what the person asks for reads as before, so the system fetches the file" (#1280's rule). There is no other download helper in `extensions/ritemark/src`: a grep for brctl, materializ, hydrat and startDownloading finds none. On the Mac, a 1-byte read materializes the whole file (measured). On Windows, OneDrive hydrates the whole file on any data read, which Gate 2 confirms. Rejected alternatives: `brctl download` is iCloud-only, undocumented and asynchronous (measured). `NSFileManager startDownloadingUbiquitousItemAtURL:` needs native code and is asynchronous. `attrib +P -U` pins the file and changes the person's "Always keep on this device" setting for good, which goes against their choice.

## 5. Replace

Replace only touches files that have matches in the result tree. `ReplaceService.replace` builds its edits from the match objects and applies them through `IBulkEditService`, then saves through `textFileService` (`contrib/search/browser/replaceService.ts:104-133`). A skipped online-only file never produces a match, so neither Replace nor Replace All can open it. No code change. Add a test that Replace All after a search with skipped files edits only the local files, and an integration check that the skipped file still has 0 blocks after Replace All. "Download and search" is the only way such a file joins a replace, and it's the person's own act.

## 6. Recommended design

One new VS Code patch, `patches/vscode/024-ritemark-search-online-only.patch` (shell tier), plus its row in `docs/development/vscode-patches.md`. No Ritemark extension code is needed.

(a) `services/search/node/ripgrepTextSearchEngine.ts`: split `getRgArgs` into the file-selecting arguments and the search arguments. Before the spawn: run `rg --files` with the selecting arguments, `stat` the listed paths 64 at a time, and apply the cloud rule. On Windows, confirm the candidates with the batched attribute probe. Also: append the `-g '!/…'` exclusions within budget, collapse whole folders, or fall back to chunked explicit-path runs. Return the folder's online-only list in the complete result. With zero online-only files, the search's arguments are byte-for-byte today's.

(b) `services/search/node/ripgrepSearchProvider.ts`: add up the lists from all folders into one `message` with `ritemarkOnlineOnly`.

(c) `services/search/common/searchExtTypes.ts` and `search.ts`: the optional field on the message types.

(d) `contrib/search/browser/searchView.ts`: the quiet line, the link, the "Downloading N files…" state, the reads and the re-run. No line when the list is empty or missing.

(e) Optional follow-up: the macOS `setiopolicy` helper as guard (iv).

The count's journey: rg `--files` list → `stat` → per-folder list in `RipgrepTextSearchEngine` → summed in `RipgrepSearchProvider` → `TextSearchComplete2.message` → `TextSearchManager` (extension host) → RPC `$provideTextSearchResults` → `SearchService.doSearch` merge → `SearchView.onSearchComplete` → `addMessage` → the line.

Tests (VS Code's mocha, `src/vs/workbench/services/search/test/node/`):
- In `ripgrepTextSearchEngineUtils.test.ts`, extend `getRgArgs`: exclusions come after the include globs; metacharacters are escaped; the budget collapses folders and then switches to chunks.
- A pure test of the cloud rule with fake stats (Mac dataless; sparse; compressed; Windows candidate confirmed or not confirmed; probe failure means skip).
- In `textSearch.integrationTest.ts`, an injected stat that reports one fixture file as dataless: the search returns no matches from it, the message lists it, and Replace All leaves it alone.
- A view test, or a CDP run, of 0, 1 and 3 files (the wording, singular and plural), the busy text, and the re-run.
- In the extension, `test:cloud-files` stays green, and a comment ties the copied rule to `cloudFiles.ts`.

Mac verification with a real evicted file, using the issue's method in a dev build from the sprint branch:
1. Make a new test folder in iCloud Drive with three Markdown files that share a unique word (one of them in a subfolder). `brctl evict` two of them and check `stat -f '%b %Xf'` shows 0 blocks and 0x40000000.
2. Open the folder in Ritemark and search for the word in Advanced search. Expect 1 result and the line "2 files are online-only and weren't searched." Both files are still at 0 blocks. Repeat with regex on, with an include glob that names the evicted file, and with Replace All. All still 0.
3. Click "Download and search". The line reads "Downloading 2 files…", then the results show 3 files, there's no line, and the blocks are above 0.
4. Evict one file again and search: "1 file is online-only and wasn't searched."
5. Delete the test folder.

Windows verification is the RC's Gate 2 on the Windows test machine, following A4's steps 1-4 (`a4-windows-cloud-check.md:32-35`) with Advanced search added. Record `fs.stat` size/blocks and the attribute mask of a "Free up space" file and of a tiny local file. Check that Size on disk stays 0 after the search, after the pre-scan's stat and after the PowerShell probe. Check that "Download and search" hydrates the file. If `blocks` or the probe proves unreliable, the safe fallback skips every candidate and still downloads nothing. (Changed after review: a failed probe now searches the candidates, since hiding a local file is worse than a possible download; see section 7.)

Open questions for the Experience lead: the punctuation between the sentence and the link; what the line says if a download fails; whether the Search editor should show the same line (it gets the skip either way). She answered all three before the build (section 7).

## 7. What was built (18 Dec 2026)

**The patch.** `patches/vscode/024-ritemark-search-online-only.patch`, shell tier, the plan's design (a)–(d) with no extension code. Guard (iv), the macOS `setiopolicy` helper, was not built: it stays a follow-up.

- `services/search/node/ritemarkOnlineOnly.ts` (new): the cloud rule `isOnlineOnlyCandidate` (`stat.isFile() && size > 0 && blocks === 0`, copied from `cloudFiles.ts`, which now names the copy in a comment); on Windows only files in a OneDrive folder are looked at (`oneDriveRootsFromEnv` and `inOneDriveFolder`, copied from `cloudFiles.ts`: the `OneDrive`, `OneDriveConsumer` and `OneDriveCommercial` roots, or a folder named "OneDrive" or "OneDrive - <organisation>"), and each candidate there is proved by the probe (one `powershell -NoProfile -NonInteractive -EncodedCommand` per search and only when there are such candidates, paths on stdin, `[IO.File]::GetAttributes`, 10 s timeout; RECALL_ON_DATA_ACCESS, RECALL_ON_OPEN or OFFLINE proves it). A file the probe could not read, or every candidate when the probe fails, stays local and is searched: a file is never hidden unless it is proved online-only (High review of 85b16b587: a small note kept inside NTFS's file table also has bytes and 0 blocks). `listRgFiles` runs `rg --files --null` and splits on NUL, turning `\` into `/` only on Windows; `findOnlineOnlyFiles` stats 64 at a time; glob escaping uses classes (`[*]`, `[?]`, `[[]`, `[]]`, `[{]`, `[}]`, `[\\]`; `!` needs none after `!/`, and `[!]` would open a negated class); `planOnlineOnlyExclusion` (file globs, then collapsed folders, then chunks, or nothing left) with a budget of 24,000 characters on Windows and 512,000 elsewhere (ARG_MAX is 1,048,576 on the Mac), so a Mac reaches chunks only with very large folders; `mergeOnlineOnlyMessages`.
- `ripgrepTextSearchEngine.ts`: the file-selecting arguments moved into `pushRgFileSelectionArgs`, shared by `getRgArgs` and the new `getRgFileListArgs` (`rg --files --null` with the same globs, ignore flags, `--max-filesize`, `--follow`, `--no-config`, `--no-ignore-global`), so the pre-scan and the search see the same files. The online-only globs go after every other `-g`. With no online-only file, rg gets the same arguments as before. The spawn moved into `runRipgrep`, which removes its cancellation listener when the run ends. In the chunked fallback the walk runs once per chunk of local files, each run limited to its chunk by `-g '!*'` and then the chunk's files and the folders above them (globs, not explicit paths, so rg still skips binary files), and the result budget left for the next chunk counts what the parser's limit counts, submatches, so context lines never fake a limit hit. Only a folder with online-only files has a message on its complete result: `[{ type: Information, text: <English sentence>, ritemarkOnlineOnly: [absolute paths] }]`. Only darwin and win32 run the pre-scan.
- `ripgrepSearchProvider.ts` (and the engine's own multi-folder entry) sum the folders into one message.
- `searchExtTypes.ts`, `search.ts`: the optional `ritemarkOnlineOnly` field.
- `contrib/search/browser/ritemarkOnlineOnlyLine.ts` (new) draws the line; `searchMessage.ts` hands it any message with the field, so the Search view and the Search editor both get it (`searchEditor.ts` passes `'searchEditor'`).

**The Experience lead's three calls, as built.** A full stop before the link: "3 files are online-only and weren't searched. Download and search" / "1 file is online-only and wasn't searched. Download and search". While downloading: "Downloading 3 files…" / "Downloading 1 file…". A failed download is said: "2 files couldn't be downloaded and weren't searched. Try again" / "1 file couldn't be downloaded and wasn't searched. Try again"; "Try again" retries those files and runs the search again; when some downloaded and some didn't, only the failure line shows (the others are in the results). The line shows in the Search view and in the Search editor. The three choices sit in one constant, `ONLINE_ONLY_LINE` at the top of `ritemarkOnlineOnlyLine.ts`: `linkSeparator`, `surfaces.searchView` / `surfaces.searchEditor`, and `sayFailedDownloads`.

No results and the line (the Experience lead, after review): when nothing matched and the online-only or failed-download line shows, the Search view says only "No results found." above it. VS Code's "Review your configured exclusions and check your gitignore files – Open Settings" is left out there, since nothing was excluded; without online-only files the message is VS Code's, unchanged (`showsOnlineOnlyLine`, `searchView.ts`). The Search editor never draws that advice (its text says "No Results"). Checked with a new iCloud folder whose three files were all evicted: "No results found." then "3 files are online-only and weren't searched. Download and search", all three still at 0 blocks; the folder was deleted.

How the failure line knows: the download remembers its failed files on the surface's message store; the search it runs next shows the failure line for those of them that are still in its online-only list. The Search view and editor call `onlineOnlySearchFinished` when any search has drawn its messages, which forgets them, so a re-run that drew no line, or another query, never brings the failure line back. A file that vanished in between is not named.

**Estonian.** VS Code core has no Estonian path in Ritemark (no language pack; the strings are `nls.localize` keys `ritemarkOnlineOnly.*`). The words, for when one comes: "1 faili ei saanud alla laadida ja seda ei otsitud. Proovi uuesti" / "2 faili ei saanud alla laadida ja neid ei otsitud. Proovi uuesti".

**Tests.** `services/search/test/node/ritemarkOnlineOnly.test.ts` (13): the cloud rule, path normalizing (`\` only on Windows) and glob escaping, the file-list arguments, the exclusions after every other glob and today's arguments without them, the three plans (chunks as `!*` plus include globs) and nothing left, the Mac stat rule without a probe, Windows (only OneDrive folders, environment roots and "OneDrive - <org>" names, the probe proving or not, a failed probe hiding nothing, no probe outside OneDrive), the merged message, and the real engine (bundled rg) on the `examples` fixture with an injected stat that calls `company.js` online-only: no match from it and the message names it; and chunk mode on the same fixture, which finds exactly what the walk finds, keeps no false limit hit with a context line and a limit one above the submatches, and stops at 3 submatches with a limit of 3. `contrib/search/test/browser/ritemarkOnlineOnlyLine.test.ts` (5): the six sentences, which line a finished search shows, at most 4 reads at once with failures collected and cancellation, and the drawn line at rest, downloading and failed, a failed download forgotten once the next search ends, and when "No results found." stands alone. `./scripts/test.sh --grep "online-only|RipgrepTextSearchEngine"`: 30 passing.

**Mac proof with real evicted files, 18 Dec 2026.** A disposable folder `zz-ritemark-1285-test` in iCloud Drive with `local.md`, `online.md` and `sub/online2.md` (about 204 KB each, one shared word). `brctl evict` on the two; an isolated dev window (`scripts/qa/dev-launch-isolated.sh`, own profile, extensions folder and AI homes, `RITEMARK_BUILD_CHANNEL=test`, a free CDP port) on the folder.

| Step | Line | local.md | online.md | sub/online2.md |
| --- | --- | --- | --- | --- |
| Evicted, before the search | — | 400 | 0 | 0 |
| Search (plain, regex on, include `online.md, sub/online2.md`) | "2 files are online-only and weren't searched." | 400 | 0 | 0 |
| Download and search (view and editor) | "Downloading 2 files…", then "3 results in 3 files", no line | 400 | 400 | 400 |
| `online.md` evicted again | "1 file is online-only and wasn't searched." | 400 | 0 | 400 |
| Search editor: Download and search | "Downloading 1 file…", then 3 results | 400 | 400 | 400 |

Re-checked after the review fixes (e53fbe6ef) in a new folder: local.md 400, online.md 0 and sub/online2.md 0 blocks before and after the search, which showed 1 result and "2 files are online-only and weren't searched."; Download and search showed "Downloading 2 files…", then 3 results in 3 files, all at 400 blocks. That folder was deleted too.

The disk was 98% full, and iCloud evicted all three files on its own within 20 s of their creation and again later. With all three online-only the view said "No results found…" and "3 files are online-only and weren't searched." (rg was not run at all), and all three stayed at 0 blocks. The folder was deleted afterwards; nothing else in iCloud Drive was touched.

A real failed download could not be made inside iCloud: `chmod 000` on an evicted file did not stop the download, and iCloud put back its own mode afterwards. The failure shots come from a local folder with two sparse files (204,800 bytes, 0 blocks, mode 000): the same product path, where the one-byte read fails with EACCES. "Try again" failed again and kept the line; a new search showed the plain line.

Shots (Search view at its usual width, Light and Dark; the Search editor): `1-rest-*`, `2-downloading-*`, `3-after-*`, `4-failed-*`, `5-editor-rest-*`, `6-editor-after-dark`, handed to the Experience lead with the PR.

**Not done here, and why.**
- Replace All with skipped files was not run live (it opens VS Code's confirmation dialog). It can't reach a skipped file: it builds its edits from matches, and the engine test shows a skipped file gives none.
- Windows is proved only at the RC's Gate 2 (section 6): `blocks` on a placeholder, the probe, and that "Download and search" hydrates.
- Guard (iv) (`setiopolicy` helper) and a dataless `.gitignore` read during the walk stay as written in section 3.
- The pre-scan runs on every search, including search-as-you-type (65–110 ms for 12k files, section 0).

**Dev-environment notes (not product).** A `git clean -fd` of a CoW-cloned `vscode/` removes `codicon.ttf` (copied by `npm run gulp copy-codicons`), so a dev window shows empty boxes for every codicon until it is copied again; `sprint-198-frame-menus` lacks it too. The dev window showed "Activating extension 'GitHub.copilot-chat' failed: The default value for setting chat.cli.planExitMode.enabled is different in packageJson and in code", the built-in Copilot Chat's own build, unrelated to this patch.
