# The frame's screenshot baseline

Ritemark 2.0's frame (the window, the places, the tab row, the columns and the menus) in 9 scenes, and from Sprint 134 the project at the centre in 8 more, in Ritemark Light and Ritemark Dark. It is the picture of how the frame should look. The later steps of 2.0 and every VS Code update compare against it, because the frame rests on VS Code's internal class names, which an update can change without warning.

**Status:** captured on 18 October 2026 from Sprint 132's merge 2, on a fresh profile. It was re-taken the same day after You became an icon button in the toggles' muted ink; against the aad4cdd9 set, every scene changed by 0.04%, in the toggles and You only. It was re-taken again after a tab's close button moved to the right (S23 revised): only the terminal and many-tabs scenes changed (0.11–0.16%), where the tabs that are not chosen now keep the close button's room. A second run matched it to the pixel in all 18 scenes. **Jarmo approved it on 18 October 2026** ("baseline ok"), and merge 2 merged as `cb59f4cd`. A new baseline replaces these files when the Development manager retakes it (see the end of this file; Jarmo, 14 December 2026).

## The scenes

| File | Scene |
| --- | --- |
| `*-base.png` | One document open, both columns shown |
| `*-two-desks.png` | The document split onto a second desk |
| `*-left-hidden.png`, `*-ai-hidden.png`, `*-both-hidden.png` | One column hidden, then both |
| `*-new-tab-menu.png` | The + menu open |
| `*-more-menu.png` | More (⋯) open |
| `*-terminal.png` | A terminal tab, its text blanked (the prompt names the computer and the account, and differs per machine) |
| `*-many-tabs.png` | Twelve documents: the tab row folds into "N ⌄" |
| `*-home.png` | Sprint 134: Home in front, the projects list in the left column |
| `*-switcher.png` | Sprint 134: the project's menu with Switch project ▸ open |
| `*-tasks.png`, `*-browser.png`, `*-transcribe.png`, `*-agents.png` | Sprint 134: each place with the project's head; the Toolbox (the Agents place until Sprint 186; the scene keeps the file name `agents`) with `proofreader.md` in its chosen green; retaken at the 2.6 RC |
| `*-settings-foot.png` | Sprint 134: the foot of Ritemark Settings, with Advanced settings |
| `*-share-question.png` | Sprint 134: a page the script serves itself (port 47134), its share question waiting on the AI's sheet |

Sprint 134 also changed the first 9: Home and the Task board are the tab row's first two tabs, and the document's bar reads Saved and Share. Jarmo approved Sprint 134's first set of 34 on 19 October 2026 ("baseline ok"). It was re-taken the same day after main's #465 (the chosen tab's extension in body ink), the tab's × centred and the project's head made as wide as the column, with the run made steadier (Ritemark Settings scrolled only once settled; no focus or hover left over from a step): 32 scenes changed by under 0.15%, and two of the first set's captures were wrong and are corrected (the settings foot showed the page's top; transcribe caught the AI's sheet focused). **Jarmo approved the retake on 19 October 2026** ("its ok"). It was taken on a fresh profile with the sample at `/private/tmp/ritemark-frame/`; a second fresh profile matched it, 30 scenes to the pixel (`docs/development/releases/v2.0.0/sprint-134-project-at-the-centre/qa-evidence.md`, E3).

Some scenes carry what differs per run or per computer, in a few pixels: the settings foot shows the last update check's time, the bundled runtimes' versions and whether the voice model is installed (0.01% between two runs); Home's Last changed may swap two documents copied in the same second (0.13%); the projects list and Home show the sample's place on disk (hence the fixed copy location below).

**VS Code 1.142 (Sprint 135):** the two share-question files changed with the browser bar and nothing else (0.7% Light, 0.94% Dark). The bar reads back, forward, reload, the address, Show Claude this page and ⋯, with no Add Element to Chat and Developer tools in ⋯, as the Experience lead decided (patch 010). **Jarmo approved the new files on 20 October 2026** ("replace", through the Development manager). They were taken on a fresh profile with the shared recents cleared, from main's product source at `3113b080`. In the same run the other 32 scenes matched: 28 to the pixel, Home at 0.13% and the settings foot at 0.06%, for the reasons above (`docs/development/releases/v2.0.0/sprint-135-vscode-update/qa/screenshot-diff.md`).

The dev build lists Copilot Chat and "Chat Debug" in More, from VS Code's built-in Copilot extension. A production build has neither unless Copilot Chat is installed.

### The welcome (Sprint 133)

Ten more files, taken at 1440 × 900 from Sprint 133's head (`a3be9376`, merged as `eae1dedd`). **Jarmo approved them into this baseline on 19 October 2026** ("all looks good now! Proceed", through the Development manager). The two step-2 files were re-taken the same day after usage data became on by default (#469): only the switch's line changed (0.22%), now on with the Experience lead's final words. **Jarmo approved them on 19 October 2026** ("its ok").

| File | Scene |
| --- | --- |
| `*-welcome-step-1.png`, `*-welcome-step-2.png` | A fresh profile's welcome: Your AI, then Set up project |
| `*-welcome-update-on.png`, `*-welcome-update-off.png` | The update sheet for a v1.14.0 profile that pressed OK, and one that chose Opt Out |
| `*-welcome-start.png` | A finished profile's window with no folder: "Where do you want to start?" |

The provider rows and cards show what the capturing computer is signed in to (here Claude and ChatGPT), and the update sheet's projects are that profile's recents, so check a capture against these by eye; don't diff it to zero. At a window under about 900 tall the welcome takes its compact rhythm, which these 1440 × 900 frames don't show (Sprint 133's `qa-evidence/765/` does).

## Taking and comparing

1. Copy `sample-project/Harbour leadership programme` to `/tmp/ritemark-frame/` and launch a dev instance in the background on a **fresh profile** with `/private/tmp/ritemark-frame/Harbour leadership programme`: see `.claude/skills/ritemark-automation` for the `open -n -g` launch with `--remote-debugging-port` and a short `--user-data-dir` and `--extensions-dir`.
2. Compare with this baseline:

   ```bash
   node scripts/qa/frame-screenshots.mjs --port <cdp-port> --out <folder> --compare docs/development/frame-baseline
   ```

   It lays the page out at 1440 × 900, drives each scene and prints how many pixels changed in each. Open `<folder>/compare.html` to see the baseline, the new capture and the difference side by side. A scene that changed by more than 0.5% is either fixed or, if the change is meant, shown to Jarmo for a new baseline.
3. Measure the frame too: `node scripts/qa/frame-geometry.mjs --port <cdp-port>`, and check the project at the centre: `node scripts/qa/project-check.mjs --port <cdp-port> --user-data-dir <profile> --close-all --share-question` (Sprint 134).

To take a new baseline, run the same command without `--compare`, with `--out docs/development/frame-baseline`.

**The joins pass** (2.2's review process, Step 3). Every run also checks each desk's joins in every scene, with or without `--compare`: under the chosen tab the desk's top line must be the tab's own fill (within 8 levels), and just outside each top corner the ground must show, not the desk's colour. It prints a `JOINS` line per scene, writes `joins.html` with each join's device-pixel crop at 4× (in `<folder>` with `--compare`; in a temporary folder when taking a baseline, so nothing lands here), and adds each failing scene to the exit code. A desk it can't check fails the scene too. It exists because 2.1.0's RC1 drew the hairline under the chosen tab at only about 2.1% of each scene, and the share was explained away. A JOINS failure is fixed; it is never approved as a new baseline. How to judge a scene that differs: the `ritemark-automation` skill, "Judging a frame scene that differs".

## Comparing a release candidate

Every shell release's test checklist carries this check, from Sprint 136 (its R3; the `release` skill, Step 2):

1. Install the candidate as a person would, then launch it in the background with its own short profile, extensions and shared data folders, the test marker and a debugging port (the `ritemark-automation` skill, "Launching an installed build"). `--shared-data-dir` keeps the run's folders out of the installed app's recent list (#475), and `RITEMARK_BUILD_CHANNEL=test` keeps it from counting as a person in usage data (#480). Open the sample project on a fresh profile, as for the baseline.
2. Compare, with the release images:

   ```bash
   node scripts/qa/frame-screenshots.mjs --port <cdp-port> --out <folder> \
     --compare docs/development/frame-baseline --release docs/development/frame-baseline/release
   node scripts/qa/frame-geometry.mjs --port <cdp-port>
   ```

3. Every scene's JOINS line is ok, and a scene over 0.5% is fixed, or explained and retaken, before Gate 1 passes (below, "The joins pass").

**The release images.** A production build differs from this dev baseline by design in More, which has no Copilot Chat (Sprint 135's E5: 1.05% and 1.02%). `release/` holds a production build's image for each such scene, and `--release` compares that scene with it; every other scene compares with the baseline above. They change the way the baseline does (below). The first two, `light-more-menu.png` and `dark-more-menu.png`, come from 2.0.0's RC1 (`c04eabf2`), captured on 21 October 2026 in the release session's Gate 1 prep. Against the dev baseline they differed by 1.07% and 1.04%, and the other 32 scenes matched. **Jarmo approved them on 21 October 2026** ("release pildid OK", through the Development manager; Sprint 136, D2).

**Windows.** The window buttons and the menu button make Windows' top different from the Mac's, so Windows has its own images (`release-win32/`) where the Windows session can run the scripts; otherwise its screenshots are compared by eye with the last Windows round's.

The welcome's scenes: `node scripts/qa/welcome-screenshots.mjs --port <cdp-port> --out <folder> --scene step-1 --then-skip` on a fresh profile with no folder, `--scene update-on` or `update-off` on a copy of a v1.14.0 profile, and `--scene start --page Welcome` on a finished profile's new window.

**Retaken from 2.6.0 RC1 (14 December 2026).** All 34 scenes come from the signed 2.6.0 RC1 (`09029e6cd`), launched isolated: a fresh profile, AI homes signed out, `RITEMARK_BUILD_CHANNEL=test`. The two More scenes went to `release/` and the other 32 to this folder; the dev baseline's own More scenes are still 2.0's. Against the 2.0 baseline, every scene was over 0.5%. About 8–9 points of that came from the AI column, which was signed in when 2.0's set was taken. The rest matched changes shipped in 2.1–2.6, each one checked against a drawing or a changelog line. JOINS were 34/34 ok and geometry passed for all 34. The Experience lead approved the new set. **From now on the Development manager retakes the baseline, and the release images, without asking Jarmo** (Jarmo, 14 December 2026: "jah ikka tee - ära edaspidi kysi mult seda luba. Alati vòid teha"). This replaces the rule that they change only with his approval.

**Retaken from 2.7.0 RC1 (22 December 2026).** The 32 scenes in this folder come from the signed 2.7.0 RC1 (`a2a9424da`), launched isolated from its release worktree: a fresh profile, extensions and shared data folders, `RITEMARK_BUILD_CHANNEL=test`, its own debugging port, in the background, and **isolated AI homes** (`CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `XDG_*` in throwaway folders, so Claude Code, Codex and OpenCode are signed out). Gemini is not: its CLI keeps its sign-in under the home folder, which a test never changes, so Gemini was signed in from the Mac mini's own sign-in. That is why Home's folder card and the AI column offer Gemini. A retake on a machine without Gemini signed in shows the signed-out card there instead. `release/` and the dev baseline's own More scenes were not changed. Against the 2.6 set, the scenes with the AI column hidden matched (ai-hidden and both-hidden, 0.05–0.06%); every scene that shows the AI column differed (9.4–10.6% Light, 13.3–13.9% Dark), almost all of it in that column: 2.6 showed the signed-out "Almost there!" setup there, and 2.7 opens on a new conversation with a "Claude isn't signed in yet" card and the Team strip at the right edge. The status bar now reads "Claude: sign in" instead of "No AI yet", and Home's folder card offers Gemini (signed in, above) instead of ChatGPT's sign-in. JOINS were 34/34 ok in both runs, and geometry passed (34 pass, 0 fail; the two icon-only tabs' label lines skipped).

**Checked against 2.7.0 RC2 (31 December 2026), with new release images.** The signed 2.7.0 RC2 (`7d298f2cc`) was launched the same isolated way as RC1's retake, with Gemini again signed in from the machine's own home. Against the RC1 set, 27 of the other 32 scenes matched to the pixel and five by at most 0.2% (light-base and light-two-desks 0.02%, both Home scenes 0.12%, light-browser 0.2%): Home's Last changed order and a few pixels per run, as above. JOINS were 34/34 ok, and geometry passed (34 pass, 0 fail, the same 2 skipped). The two More scenes differed from `release/` by 10.18% (Light) and 13.9% (Dark), because 2.7 changed More by design (#1390): it now lists More places (Transcribe, Advanced search, File changes, Extensions) beside the frame shown above. `release/light-more-menu.png` and `release/dark-more-menu.png` are retaken from RC2, under the rule above (Jarmo, 14 December 2026).
