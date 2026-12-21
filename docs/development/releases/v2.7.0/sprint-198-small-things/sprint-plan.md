# Sprint 198 · Small things, and the runtimes

**Status: APPROVED by the Development manager, 18 December 2026.** The 2.7 release plan is approved by Jarmo ("jah kinnitan", 16 December), and this sprint is in it (`docs/development/releases/v2.7.0/release-plan.md`, row 198), so the Development manager approves and starts it (cross-repo rule 7). Three issues found after the release plan are taken by the Chief of Staff's word. #1373 was approved by Jarmo for 2.7 on 21 December (see "Added after the release plan").<br>
**Release:** v2.7.0, Team A. Each piece is its own PR, landed in between Sprints 195–197 (release plan, Order 2).<br>
**Branch:** `plan-198-small-things` for this plan; each PR on its own branch `sprint-198-<topic>` off `main`.<br>
**Tier:** shell-tier are:
- PR 1, the bundled runtimes in `extensions/ritemark/binaries/`;
- PR 2b (#1309, #1310), the frame's menus in patches 018 and 019;
- PR 4 (#1285), VS Code's text search;
- PR 6 (#1318), patch 002.

Everything else is extension-tier.

## Where it stands (18 December 2026)

**Merged:**
- the plan #1381;
- PR 1 runtimes #1384;
- PR 2a polish #1382;
- PR 2b frame menus #1390;
- PR 2c menu edges #1385;
- PR 3 Home names the role #1383;
- PR 4 search skips online-only files #1395;
- PR 5 Homebrew Gemini #1388;
- PR 6 no "Agents" after an upgrade #1392;
- PR 7 the reach table, #1241 step 1, #1394;
- #1346 and #1345's listeners #1387;
- #1354 #1356.

**Still open:**
- **PR 8 (#541, #703):** starts after 1 January, with Jarmo's key and Windows PC.
- **#1345:** the real-pointer check is on the 2.7 RC checklist, using the MacBook's trackpad. CDP input showed that the webview gets no event on a one-jump exit. If a real pointer also leaves the tooltip open, the fix is the Experience lead's workbench patch.
- **#1373:** approved on 21 December; implemented on `sprint-198-limit-signin`; Development manager review, full QA and screen checks pending.
- **ACP SDK 2.x:** moved to the 2.8 row (`research/acp-sdk-2.md`).
- **#1321:** the Agents team's.

**Taken into 198 (Chief of Staff, 18 December 2026: fixes found in this release's testing, the row's own kind; the roadmap row is updated):**
- #1386, first: a flaky guidance test, which costs every merge a rerun;
- #1389 and #1391: Gemini's Get and failure lines;
- #1393: Agents in a moved place;
- #1396: search edges.

## Goal

The fixes 2.6's testing found, and the bundled AIs brought up to date, each as a small PR that can land on its own.

## Ink sources

- **The release plan's row 198:** #1308, #1288, #1285, #1302, #1304, #1309, #1310, #1311, #1318, #1321, #1322, #1323, #1325, #1326, #541, #703, #1241.
  - #1302 is done (#1361, 17 December).
  - #1322 and #1323 are the Agents team's, who may take them into Sprint 193.
  - #541 and #703 need a real Anthropic API key and the Windows machine.
- **#1371** (the Toolbox's Allow button) went into the Agents team's #1377 and is done.
- **#1360** (the flaky pictures test) was fixed in #1364 and is done.

## The PRs

### PR 1 · The runtimes (#1308, shell-tier)

- **Claude Code:** Agent SDK 0.3.337 → current.
- **Codex:** 0.174.0 → current.
- **OpenCode:** stays at 1.19.6 unless a newer release is out at the bump.
- **Each bump:**
  - the runtime matrix CI;
  - `npm run check:anthropic-models`;
  - a live turn per runtime in an isolated test window (no sign-in by us; a runtime that needs one is checked by Jarmo in the RC).
- **OpenCode's ACP mapping:** if OpenCode moves, re-read its ACP permission mapping (`toolCall.kind` and `title`). #1378's board-tool fast-allow relies on MCP tools being kind `other` and bash being `execute`, as read from 1.19.6 (#1308's comment of 18 December). `AcpRuntime.test.ts` Test 6e is the check.
- **ACP SDK 1.4.0 → 2.x is a major move:**
  - PR 1 only assesses it. A short note in `research/acp-sdk-2.md` covers the breaking changes, Gemini and OpenCode over ACP, and `request_permission`.
  - It bumps in 2.7 only if the change is contained. Otherwise the bump goes to the 2.8 roadmap row, sent to the Chief of Staff with the note.
- **Review:** High tier, because it is shell-tier.

### PR 2 · Narrow and Dark polish (#1304, #1309, #1310, #1325, #1326)

The work splits into two PRs:
- **PR 2a** (#1304, #1325, #1326): the webview, extension-tier.
- **PR 2b** (#1309, #1310): the frame's + and More menus, set in patches 018 and 019 (the issue's "likely shell"), so shell-tier and High.

- **#1304:** the Settings list at 280 px overlaps Sign in, and Home cuts "Sign in with Claude…" at 1440.
- **#1309, #1310:** the + menu and More menu offsets, and Transcribe's icon and alignment in More.
- **#1325:** Save sits 8 px past the field column in dialogs at 280 px or narrower.
- **#1326:** the shared popover ring is too faint in Dark.
- **Fix the shared control, not one screen** (REVIEW.md: "a fix in one place for a defect a shared control has").
- **Screenshots:** the Experience lead gets them per issue, Light and Dark, at the widths each issue names.

### PR 3 · Home names the role (#1311)

- Home's Waiting for you names the role, not the AI.
- The comment is no longer cut mid-phrase: it is shortened at a word boundary, with an ellipsis.
- This reuses `askerName` / `finishedLine` (`webview/src/components/tasks/taskCopy.ts`) for the role's name.

### PR 4 · Search never downloads cloud-only files (#1285)

The issue leaves the way open. Either VS Code's text search skips cloud-only files (a patch, so shell-tier), or the Search view uses Ritemark's own index, which already skips them. Both change what the person sees, so the Experience lead decides first.

- Searching a project's text skips files that are only in iCloud or OneDrive and not on the computer.
  - On the Mac they are dataless placeholders.
  - On Windows, the `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` / `RECALL_ON_OPEN` attributes mark them.
- The search says how many it skipped.
- It never triggers a download.
- **Why it matters:** this is a person's data and bandwidth, so the PR gets an explicit check on both platforms. On Windows the check is the RC's Gate 2.

### PR 5 · Homebrew's agy (#1288)

- Gemini's agent installed by Homebrew is refused today, because its wrapper carries no Google signature.
- The fix follows the real binary behind the wrapper and checks that binary's signature. It never accepts an unsigned file.
- **Review:** High tier (it touches the runtime's trust check).

### PR 6 · Agents shown for a moment after an upgrade (#1318, shell-tier)

- After an upgrade from 2.5, the places row shows "Agents" for 136 ms before "Toolbox".
- The fix is in patch 002: it seeds or rewrites the placeholder for profiles that already have the old entry. This is shell-tier, High.
- **#1321** ("Continuing with Gemini" when nothing changed) is the Agents team's by its own issue. They take it, with the Experience lead's words. It's not in this PR.

### PR 7 · One view of what each AI can reach (#1241)

- One read-only view lists each AI's connectors, skills, plugins and sub-agents, across the four runtimes.
- The Experience lead draws it first; this PR builds the data from each runtime's own configuration, read only.
- It may not fit 2.7. If the drawing isn't ready when the other PRs land, it moves to the 2.8 row, sent to the Chief of Staff.

### PR 8 · Sign-in truth with a real key and on Windows (#541, #703)

- **#541:** Claude stays "signed out" with an Anthropic API key saved in Settings.
- **#703:** on Windows, Claude can show as signed in when it isn't (the `cmdkey` fallback).
- Both need a real key and the Windows PC, so they run with Jarmo after 1 January. The code change is prepared before that, and the live check confirms it.

## Added after the release plan

**Taken (Chief of Staff, 18 December 2026: the same kind as the row's "fixes found in 2.6's testing"; the roadmap row is updated):**
- **#1346:** `windows-bootstrap.test.ts` fails because its `.cmd` check expects `shell: true`. Fix whichever is wrong, the test or the helper.
- **#1345:** a tooltip in the AI column stays open when the pointer leaves the column in one jump. Fix it in the shared tooltip.
- **#1354:** a skill added while a role's sheet is open doesn't show in that sheet until it is reopened. The triage routine already opened agent PR #1356 for it; that PR is reviewed and finished, not rebuilt.

**Taken (Jarmo, 21 December 2026):**
- **#1373: the usage-limit card offers the other AI even when it isn't signed in yet.**
  - Why: newcomers stop at Claude's usage limit. In week 51, 2 of 5 first senders hit it 11 times (User lead).
  - The newest Claude plan-limit card offers **Continue with ChatGPT**, through Sprint 196's shared sign-in, or Gemini when ChatGPT cannot be offered and Gemini is installed.
  - The feedback form opened from a plan-limit or busy card comes pre-filled.

## Tests

- Each PR adds the tests for its own defect, and the shard runner finds them.
- `npm test` is green on every PR.
- Screens go to the Experience lead per PR, Light and Dark.

## Done means

- PRs 1–6 are merged, each with its Review record.
- PR 7 is merged or moved to 2.8 on the roadmap.
- PR 8's code is merged, and its live check is done with Jarmo.
- #1346, #1345 and #1354 are merged. #1373 is merged.
- The release notes' lines are in `release-notes-lines.md`.

## The Experience lead's answers (18 December 2026)

**#1285 (PR 4): way (a).**
- The Search view the person knows (regex, replace, include and exclude) stays, and it skips online-only files.
- One quiet line at the top of the results, above the first file:
  - "3 files are online-only and weren't searched. Download and search", with the last three words as the link;
  - for one file: "1 file is online-only and wasn't searched.";
  - ET: "3 faili on ainult pilves ja neid ei otsitud. Laadi alla ja otsi" / "1 fail on ainult pilves ja seda ei otsitud.".
- The link downloads only those files, then runs the same search again. While it works, the line reads "Downloading 3 files…".
- With no online-only files there is no line.
- Check it with Windows OneDrive as well as macOS iCloud.
- **Tier:** VS Code's text search runs in the shell (ripgrep), so this is a patch, shell-tier, High.

**#1311 (PR 3):**
- The row reads "{Role} replied in {document name}", e.g. "Checker replied in Handover proposal", with the file name without `.md`.
- With no role, the AI's name ("Claude replied in …").
- The comment is never quoted.
- A long document name ends with "…" at the row's edge, with the full name in the tooltip.
- Several replies in one document make one row.
- ET: "{Role} vastas dokumendis {name}".

**#1321 (the Agents team's):** stay quiet when the history was carried over.
- Keep "Continuing with Gemini. Previous messages were included as context." only when the person switched the AI themselves.
- When the history could not be carried over: "Gemini started over and doesn't see the earlier messages in this chat." / "Gemini alustas otsast ega näe selle vestluse varasemaid sõnumeid.".
- Relayed on #1321.

**Polish (PR 2):** screenshots to the Experience lead one issue at a time, at 400 px and full width, Light and Dark.
