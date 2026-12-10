---
name: release-process
description: Mandatory Ritemark release and distribution workflow. Use for release, publish, ship, deploy, DMG, notarization, GitHub release, update feed, version bump, signing, Windows/macOS build coordination, or release readiness checks. Enforces two hard gates, DMG content verification, notarization, and canonical update-feed publication.
---

# Release Process

This skill is Codex's release-manager guardrail for Ritemark Native. It was adapted from `.claude/agents/release-manager.md` and `.claude/skills/release/SKILL.md`. Do not modify `.claude/**` when using it.

## Prime Directive

Never describe a release as ready unless both gates are cleared:

| Gate | Cleared By | Blocks |
| --- | --- | --- |
| Gate 1 arm64 | automated checks plus Jarmo explicitly approving the signed, unnotarized arm64 DMG | arm64 notarization and multi-platform CI dispatch |
| Gate 2 x64/Windows | automated checks plus Jarmo explicitly approving the signed, unnotarized x64 DMG and verified Windows installer | x64 notarization, tag, GitHub release, and update publication |

If a gate is open, say `RELEASE BLOCKED` and name the missing item.


## DLC Pre-Release Planning Check

Before version bumps, tags, packaging, or release publication, verify the release has reached `Feature complete` or `Release candidate` in the DLC hierarchy:

- `docs/development/releases/vX.Y.Z/release-plan.md` exists.
- GitHub milestone `vX.Y.Z` exists.
- Release plan tracker lists every included sprint and shows merged/deferred status.
- Feature-complete checklist is satisfied or every exception is explicitly deferred.

If these are missing, block release execution with `RELEASE BLOCKED` and ask for release-plan/milestone cleanup before running distribution steps.

## Start Every Release Discussion

Run or require these before version bumps, tags, DMG distribution, GitHub release, or upload:

```bash
gh release list --repo jarmo-productory/ritemark-public --limit 10
node ./scripts/worktree-hygiene.mjs --check
./scripts/create-release-worktree.sh
./scripts/release-preflight.sh
(cd extensions/ritemark && npm run check:anthropic-models)   # Sprint 127 R10
```

Report latest existing release, next valid version, preflight status, the model-catalog check, blockers, and warnings. Never suggest or reuse a version that already exists.

`create-release-worktree.sh` is mandatory for shell releases. It creates a new detached checkout of the exact `origin/main` commit with a physical VS Code submodule. Any later source commit invalidates that worktree; remove it and create another. Never use an older RC tree, a symlinked VS Code tree, shared `node_modules`, or a pre-existing `VSCode-<target>` output.

## Full Release Workflow

Use this for VS Code core changes, `patches/vscode`, branding, app bundle changes, or any app installer/DMG distribution.

1. Audit worktrees, create a new release worktree from the exact `origin/main` commit, then run `./scripts/release-preflight.sh` and `(cd extensions/ritemark && npm run check:anthropic-models)`; all must pass (see **Claude Code and Model Currency**). Then check the full extension test set on that commit: every PR and every merge to `main` runs it on 4 GitHub machines (Jarmo, 28 November 2026: "tee 1+5"), so the newest "Extension tests" run on `main` must be green with `headSha` equal to `git rev-parse origin/main` (`gh run list --workflow=extension-tests.yml --branch main -L1 --json databaseId,headSha,status,conclusion`; wait on a running one with `gh run watch <id> --exit-status`). If the tip has no run, dispatch one with `gh workflow run extension-tests.yml --ref main` and wait for it. A red run, or an open `test-chain-red` issue, stops the release until the fix is merged.
2. Version bump commit: update `branding/product.json` and `extensions/ritemark/package.json`, commit, push. Do not tag yet.
3. After the version commit is on `origin/main`, discard any earlier preflight worktree, create a new release worktree, rerun preflight, and build local arm64 with `./scripts/build-prod.sh`.
4. Sign and package arm64, but do not notarize yet:

```bash
./scripts/codesign-app.sh
./scripts/create-dmg.sh
```

5. Mount the signed, unnotarized DMG and run signature/content/version/architecture hard checks against the mounted app. Record its hash and build timestamp.
6. Generate `docs/releases/vX.Y.Z/TEST-CHECKLIST.md`.
7. Gate 1: stop and ask Jarmo to install and test the signed, unnotarized arm64 DMG. A Gatekeeper warning is expected; do not notarize until he explicitly approves and at least 60 minutes have elapsed since the DMG build with no new bug. A rebuild resets the clock and approval.
8. After Gate 1 plus the full hardening window, notarize/staple the same arm64 build and verify it:

```bash
./scripts/notarize-dmg.sh dist/Ritemark-X.Y.Z-darwin-arm64.dmg
./scripts/verify-notarization.sh dist/Ritemark-X.Y.Z-darwin-arm64.dmg
```

9. Manually dispatch `build-macos-x64.yml` and `build-windows.yml` against `main` with the exact approved source commit. These workflows are `workflow_dispatch`-only; a tag push does not trigger them. Windows builds on the free `windows-latest` runner. **The repository stays public: never change its visibility** (every public → private change erased ProductoryHQ/ritemark-native's stars and watchers; Sprint 144, #506).
10. Download the x64 artifact tarball into `dist/x64-ci`, run `./scripts/extract-macos-x64-artifact.sh` to verify and restore its symlinks/modes, sign it, create the x64 DMG without notarizing it, and verify the signed Windows installer.
11. Gate 2: Jarmo tests the signed, unnotarized x64 DMG and Windows installer. Complete any release-bound Store/external matrix against the exact Windows hash. Do not notarize x64 until Jarmo approves and at least 60 minutes have elapsed since the x64 DMG build with no new bug.
12. After Gate 2 plus the full hardening window, notarize/staple and verify the x64 DMG.
13. Tag the already-pushed source commit, create the GitHub release, and publish the canonical update feed together only after every release gate is closed.
14. Recommend product-marketer handoff unless the user says to skip. Then run the post-release issue sweep: map open issues against the shipped scope, close what the release resolved citing the version, and surface partial/reputation-dependent issues (Windows Smart App Control) to Jarmo instead of closing them. An issue opened within seven days of publishing that the release caused gets the `regression` label and a row in `docs/development/review/incidents.md` (causing commit, fix, the layer that should have caught it, its diff scored by that file's method), at this sweep or the day-7 one. Record the release's numbers in the release plan's tracker at closeout and again on day 7 (write the day-7 date there as an open item): PRs merged, reverts, first-week regressions, review rounds per PR (median and most), findings by outcome. If reverts or regressions rise, tighten the review tiers before relaxing anything.
15. Release closeout — reclaim the release worktree. The worktree still holds every built byte, and worktree-hygiene BLOCKS it for build output; that block lifts only here.
    - Verify every published asset against local `dist/`: GitHub's per-asset SHA-256 digest and the canonical per-version update feed must match the recomputed local hashes. These are the blocking checks. The build-time `.dmg.sha256` sidecars are a pre-staple cross-check only — create-dmg.sh writes them before notarize-dmg.sh staples, so they legitimately differ from the published DMGs and never block.
    - Archive the local-only evidence (sidecars, `update-feed.json`, Windows roundtrip `.result.json`, and the authoritative published-hash list) to `docs/releases/vX.Y.Z/evidence/`, committed and pushed from the main checkout.
    - Only after verification passes and the evidence is pushed, delete `dist/` and `VSCode-<target>/` inside the worktree, then rerun `node ./scripts/worktree-hygiene.mjs --check` and expect `REVIEW -- verified disposable release worktree`.
    - `--clean` is the Development manager's decision (Jarmo, 10 December 2026) and removes every `REVIEW` entry. Never run it mid-release, never override `BLOCKED`, never hand-delete a worktree.

## DMG Rules

- Use the project scripts. Do not hand-roll or patch around release packaging unless Jarmo explicitly asks.
- `./scripts/create-dmg.sh` is packaging only. The Gate candidate must be Developer ID signed and pass mounted-content checks; notarization/stapling happens only after Jarmo approves that unnotarized build and the 60-minute hardening window elapses.
- Notarize the DMG, not the `.app`.
- If `create-dmg` fails with `/Volumes/... Operation not permitted`, block and report it. Do not silently use `--sandbox-safe`, a plain `hdiutil` fallback, or a non-standard DMG layout.
- Do not call an unsigned, sandbox-safe, locally hacked, or not-yet-approved DMG “ready”. During Gate 1/Gate 2, describe the expected state precisely as “signed, unnotarized test candidate”.
- `codesign-app.sh` and `create-dmg.sh` must verify the embedded `ritemark-build-provenance.json`. Missing or mismatched provenance is a hard block.

## Worktree Hygiene

- Run `node ./scripts/worktree-hygiene.mjs --check` after merge/close, at sprint close, before each RC, and weekly.
- `--clean` is the Development manager's decision: it reads the report and decides (Jarmo, 10 December 2026). Nothing scheduled ever deletes — the `worktree-janitor` agent runs `--report` only, and the weekly report e-mail is off (10 December 2026). Removable worktrees classify `REVIEW`; never bypass a `BLOCKED` classification with manual recursive deletion.
- A worktree with a non-empty `dist/` or `VSCode-<target>/` is `BLOCKED` for build output. That block lifts only through release closeout (Full Release Workflow step 15): verify published assets, archive evidence, then clear the output, after which it classifies `REVIEW`. A published release worktree left `BLOCKED` means its closeout never ran.
- Release artifacts belong in the release system. Locally retain only the currently tested candidate; a shipped release worktree is reclaimed through closeout, never by hand-deleting it.

## DMG Hard Checks

Mount the DMG and verify the mounted `Ritemark.app`, not only the source app bundle:

- `Contents/Resources/app/extensions/ritemark` exists.
- `media/webview.js` is greater than 500 KB.
- `out/extension.js` is non-trivial and contains the `resolveCustomTextEditor` sentinel. Since Sprint 92, editor code is bundled into this entrypoint; a standalone `out/ritemarkEditor.js` is neither produced nor required.
- `extensions/ritemark/node_modules` exists and has runtime dependencies; do not strip it.
- `product.json` contains the target `ritemarkVersion`. Do not use `Info.plist CFBundleShortVersionString` as Ritemark version; it is the VS Code base version.
- App and DMG signatures are Developer ID signed, not ad hoc.
- App bundle timestamps are recent, not 1980.

Before human Gate testing, notarization is intentionally absent. After each Gate and 60-minute hardening window, rerun the hard checks plus notarization, staple, and Gatekeeper verification before publication.

If any hard check fails, the DMG is broken and the release is blocked.

## Update Feed Requirement

Every release must regenerate, verify, and publish canonical update metadata with the shipped assets. This applies to full releases and extension-only releases.

Contract: `docs/development/sprints/sprint-42-unified-update-platform/research/update-feed-contract.md`.

Binaries without matching update feed metadata are not a complete release.

## Extension-Only Release

Use only when changes are confined to `extensions/ritemark/`.

1. Bump `extensions/ritemark/package.json` to `X.Y.Z-ext.N`.
2. Build extension and webview.
3. Package `.vsix`.
4. Verify bundle integrity and `minimumAppVersion`.
5. Gate 1: Jarmo tests on a current Ritemark install.
6. GitHub release with `.vsix` and extension-only update metadata.

Also run `(cd extensions/ritemark && npm run check:anthropic-models)`. An extension release cannot update the bundled Claude Code, so an `ALERT` does not block it. Report the alert to Jarmo: a Claude Code that has fallen behind needs a full release.

## Claude Code and Model Currency (Sprint 127)

Anthropic ties each new model to a minimum Claude Code version and publishes both in its Claude Code model catalog. The catalog is at `https://downloads.claude.ai/model-catalog/v1/catalog.json`; Anthropic has not documented it. New Claude models therefore reach Ritemark users with a bundled Claude Code that supports them. The rules are in `src/ai/modelCatalog/anthropicCatalogCheck.ts`, and the decision is in `docs/development/releases/v1.12.0/sprint-127-day-zero-models/research/anthropic-served-catalog.md`.

| `npm run check:anthropic-models` output | Action |
|---|---|
| `OK` | Continue. |
| `WARNING: … not in Ritemark's bundled lineup` | Add the model to `src/ai/modelConfig.ts` and `bundledCatalog.ts` in this release, or tell Jarmo why not. |
| `ALERT: … needs Claude Code X or newer` | A full release updates the bundled Claude Code (below), or Jarmo defers explicitly. An extension release reports it. |
| `ALERT: … could not be read` / `not in the expected format` / `expired` | Users are not affected, because the app never reads the catalog. Fix the check and its test, or Jarmo accepts shipping without it. |

**Updating the bundled Claude Code** is shell-tier, so it happens only in a full release.
- Use npm `latest` of `@anthropic-ai/claude-code` with the Agent SDK patch of the same number (`2.1.N` ↔ `0.3.N`).
- Update the three `claude/runtime` rows in `extensions/ritemark/binaries/agents/manifest.json`, measuring every hash from the npm tarballs.
- Update the approved snapshots in `scripts/validate-agent-runtime-manifest.mjs` and its test.
- Run `npm install --save-exact @anthropic-ai/claude-agent-sdk@0.3.N`.
- Verify with `fetch-agent-runtimes.mjs --agent claude --all-platforms`, `tsc`, `npm test`, and `./scripts/verify-agent-runtimes.sh` on the release Mac.
- Record the results in `docs/development/agent-runtime-compatibility.md`. Pre-commit check 11 requires it.

**Hand edits to the feed** (`feeds/model-catalog.json` in `jarmo-productory/ritemark-public`):
- Start from `npx tsx scripts/export-bundled-model-catalog.ts --merge <feed>`. Write to a temporary file first, then bump `updatedAt`.
- Hide a model with `"retired": true`, and keep the row.
- A row may declare a model to Claude Code (`claudeCode.inject`) only when Anthropic's minimum Claude Code version for it is met by the bundled one.

## Platform Rules

- arm64 macOS builds locally on Apple Silicon.
- x64 macOS comes from GitHub Actions; never cross-compile x64 from arm64.
- Windows comes from GitHub Actions, dispatched by hand, on the free `windows-latest` runner. Never switch `ProductoryHQ/ritemark-native` private or public: a visibility change erases its stars and watchers (Sprint 144, #506).
- Push the version commit before pushing the tag.

## Blocking Output

Use this shape when blocking:

```text
RELEASE BLOCKED
Gate: Pre-flight | Gate 1 | Gate 2 | Update feed | DMG verification
Reason: ...
Fix: ...
```

## Deep References

Read these only when details are needed:

- `.claude/agents/release-manager.md`
- `.claude/skills/release/SKILL.md`
- `docs/development/release-process/NOTARIZATION.md`
- `docs/development/sprints/sprint-42-unified-update-platform/research/update-feed-contract.md`
- `docs/development/analysis/2026-02-03-multi-platform-build.md`
