# v2.4.0 release closeout

- **Release worktree:** `.worktrees/release-7f7b6340067d`, detached at source commit `7f7b6340067dbea88c831d81ac7ef2866ea707a1`. Tag `v2.4.0` (created by GitHub on publish, lightweight) points at it.
- **Release:** https://github.com/ProductoryHQ/ritemark-native/releases/tag/v2.4.0, published 2 December 2026 at 15:09:08 UTC, on Jarmo's "Gate 2 passed, avalda". It is the first release on this repository and it is `latest`. The update feed was seeded from the legacy v2.3.0 feed, so it carries all 30 full releases; the 2.4.0 asset URLs are on this repository.
- **Legacy copy (one-time 2.4 migration):** `./scripts/publish-legacy-2.4-release.sh 2.4.0 --also-legacy-repo` published https://github.com/jarmo-productory/ritemark-public/releases/tag/v2.4.0 at 15:20:22 UTC. Its four asset digests and sizes equal the native release's, its body is the same, and its `latest/download/update-feed.json` is byte-identical to this one. Installs before 2.4 find 2.4 there.
- **CI runs:**
  - `build-windows.yml` run 46315956407, success. Its Windows round-trip evidence is in `win32-roundtrip/`. The only path in it is the runner's user folder (`rmci-<run id>`).
  - `build-macos-x64.yml` run 46315951240, success.
- **10.1, on 2 December 2026:** every blocking check came back empty.
  - Local `dist/` matches GitHub's published digests and sizes for `Ritemark-arm64.dmg`, `Ritemark-x64.dmg`, `Ritemark-Setup.exe` and `update-feed.json`. The same was checked on the draft before publishing.
  - The versioned feed's 2.4.0 entry matches local.
  - `dist/update-feed.json` is byte-identical to the published feed.
  - The staged installer is the CI artifact (`cmp`).
  - `published-assets.txt` is the authoritative published record.
- **Sidecar hashes:** the `*.dmg.sha256` sidecars here carry the stapled, published hashes, and they match `published-assets.txt`. The un-notarized hashes that passed the gates are in `gate-results.md`.
- **Earlier candidates:** on 29 November an earlier candidate was stopped to add Sprint 179 (Your themes), and `690049ed` was set aside on 30 November for the deck bar's missing-theme line at 784 px (fixed by #1159). Neither was notarized or published.
- **Windows hosting and Microsoft Store:** the installer's Store URL is `https://getritemark.com/windows/v2.4.0/Ritemark-Setup.exe`. The upload and the Store submission are Jarmo's steps and were still open at this closeout.
- **Not archived:** the DMGs and the installer, because the GitHub Release holds the same bytes.
- **10.3, on 2 December 2026:** cleared after this evidence was pushed (#1161). The `BLOCKED` line named `VSCode-darwin-arm64/`, `VSCode-darwin-x64/` and `dist/`; they were deleted by name, about 9 GB. The re-audit (`worktree-hygiene.mjs --check --no-sizes`) reads `REVIEW … release-7f7b6340067d — verified disposable release worktree ((detached))`, the only `REVIEW` entry. Removing the worktree itself, its physical `vscode/` included, is Jarmo's step.
