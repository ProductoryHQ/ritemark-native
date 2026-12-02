# v2.4.0 gate results

The candidate is `7f7b6340067dbea88c831d81ac7ef2866ea707a1`, built on 30 November 2026 in `.worktrees/release-7f7b6340067d`. It is the earlier candidate `690049ed` plus PR #1159: the deck bar folds in order, and Publish's word is whole or gone.

## Release session, arm64 (30 November)

- **The build** ran with `build-prod.sh` in a new release worktree. `codesign-app.sh` signed 50 components with 0 failures.
- **The DMG** was made with the `ditto` + `hdiutil` fallback and built at 22:18 EET, un-notarized SHA-256 `e69a53b8…98f9a9`.
- **The Development manager's isolated test on the installed candidate** passed: the deck bar at 1440, 784, 640 and 584 px, the missing-theme line, the Theme menu with Your themes, and a deck opened from Finder with no folder. One anomaly went after 2.4: the Theme menu's counts showed only the open deck (cause not proven).

## Gate 1, macOS arm64

- **Jarmo:** "ma unustasin öelda 2.4 Gate 1 passed" (1 December).
- **Notarized** on 1 December, long after the hardening hour: Accepted, stapled, validated, Gatekeeper accepted. Published SHA-256 `0aa49907…f89f8c`.

## Gate 2, macOS x64 and Windows

- **macOS x64:** CI run 46315951240 at `7f7b6340`. `codesign-app.sh darwin-x64` with `RITEMARK_RELEASE_COMMIT=7f7b6340…` signed 51 components with 0 failures. The DMG was built with the fallback at 22:55 EET on 30 November, un-notarized SHA-256 `02713694…c4b17a`. Under Rosetta the very first start showed the AI cards as unable to start; the second start signed in normally. Jarmo: "x64 OK, windowsil palu testida" (1 December). Notarized on 2 December after Gate 2: Accepted, stapled, validated. Published SHA-256 `0d3b2e6d…de333d`.
- **Windows CI:** run 46315956407 at `7f7b6340`. The round-trip passed: a fresh install and an update from 1.14.0 (the CI's pinned earlier installer, `8f109ea8…`) both started the app, and the update left no stale files (`win32-roundtrip/`). Installer SHA-256 `b624bbce…bb25a`.
- **Windows on Jarmo's PC (2 December),** run by the Ritemark on Windows session with throwaway test profiles, usage data off and the test channel. The installer's hash, its provenance (`7f7b6340`) and About (2.4.0) were checked, and it installed over 2.3.0.
  1. Update from 2.3.0 and the first start after it: pass. The very first start had not shown the document after 27 seconds; "Ritemark is still starting" was on screen. Later starts showed the document in about 10 seconds. Followed up after 2.4.
  2. Picture of the window in Send feedback at 1.5 scale (the scale flag, not Windows display scaling): the preview shows only the window that opened the sheet, and nothing reaches the clipboard before the e-mail press. The e-mail press and the paste were not run; Jarmo declined them ("pole vaja").
  3. Help's GitHub and Discussions items: pass, nothing pressed through. No Windows menu has Alt-key letters, so those could not be checked.
  4. Decks in folders with spaces and on a second drive letter (a `subst` drive), and a deck renamed in Explorer: pass.
  5. Your themes: Add, pick in another project, Remove and Undo: pass. Two findings went after 2.4: Add leaves an open theme tab with unsaved changes, and Undo leaves the removed copy in the Recycle Bin.
  6. Word starting points are not offered on Windows: pass, limited, because the AI panel was signed out.
- **Jarmo:** "Gate 2 passed, avalda" (2 December).
