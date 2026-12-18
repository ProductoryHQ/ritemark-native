# CLAUDE.md - Ritemark Native

## Project Identity

Ritemark Native is a VS Code OSS fork with Ritemark built-in as the native markdown editor. Standalone branded app, **not an extension**.

**Target:** Local-first markdown editing with offline support.

* * *

## Architecture (Locked Decisions)

| Component | Choice | Non-Negotiable |
| --- | --- | --- |
| VS Code OSS | Git submodule | NOT a fork — easy upstream sync |
| Integration | Custom Editor Provider | .md files open in Ritemark webview |
| Build targets | darwin-arm64 (primary), win32-x64 (supported) | macOS Apple Silicon is primary; Windows is fully supported |
| Marketplace | Hidden | Prevent extension conflicts |
| Telemetry | Minimal, opt-out | Privacy first |
| Agent runtimes | Claude Code (SDK), Codex (stdio), ACP/OpenCode (stdio) + `AgentRuntime` interface | All runtimes implement the same interface — see `docs/development/architecture.md` |
| Agent approval | Unified approval gate — one webview message type for all runtimes | No runtime-specific approval message types after Sprint 79 |
| Ritemark tools (browser, task board) | One registry, `src/runtime/ritemarkTools.ts`, injected into all runtimes via `RitemarkToolsInjector` (Sprint 130) | No runtime-specific tool implementations or hand copies of a tool |
| Model IDs | `src/ai/modelConfig.ts` is the authoritative registry | Never hardcode model IDs elsewhere; never split into runtime-specific files |

**Full extension architecture (subsystems, TO BE items, open debt):** `docs/development/architecture.md`
This document is updated at the end of every sprint that changes extension structure. Read it before planning any sprint that touches `extensions/ritemark/src/`.

* * *

## Critical Invariants

Runtime invariants (extension symlink, local webview bundle size, notices and `ai-sidebar` sentinel when built, postcss config, no raw `@tailwind`, extension TS compiles, VS Code patches applied, Settings page integrity) are enforced by `.claude/hooks/pre-commit-validator.sh` — the single source of truth. To inspect or modify checks, read or edit the hook directly. A failing check blocks the commit.

**Webview build outputs (#1302):** Development, CI and release builds generate `extensions/ritemark/media/webview.js` and `media/office-preview.js` with their notices, `media/webview.NOTICES.txt` and `media/office-preview.NOTICES.txt`. Keep all four out of Git. CI builds from source and checks the outputs on macOS and Windows. This replaces the Critical Invariants webview bundle freshness rule that required committing rebuilt bundles with their inputs (Jarmo, 17 December 2026: "jah").

**Clean-room release invariant (2026-09-02):** a shell RC is built only in a new worktree created by `./scripts/create-release-worktree.sh`: detached at the exact `origin/main` commit, physical pristine VS Code submodule at the recorded gitlink, physical dependency roots installed from lockfiles, and empty target output. `build-prod.sh`, signing, and DMG packaging hard-block unsafe source or missing/mismatched embedded provenance. Development worktrees and locally patched/shared VS Code trees are never promoted into RCs. **Product source vs harness (D1, 2026-09-05):** a release's product bytes are defined by its source commit; verification scripts and workflows are a harness that may advance afterwards without invalidating artifacts built from that commit. CI-built artifacts (macOS x64, Windows) are signed and packaged from a harness worktree with `RITEMARK_RELEASE_COMMIT=<approved commit>`, which anchors provenance verification to that commit's git objects. Full contract: `docs/development/release-process/BUILD-AND-WORKTREE-HYGIENE.md`.

**Worktree hygiene invariant:** `node ./scripts/worktree-hygiene.mjs --report` is safe to run any time and deletes nothing; `--clean` removes the reviewed worktrees. The **Development manager decides it alone**, without Jarmo's go. That includes a worktree that holds unmerged work: push its branch to origin first, then remove it with `git worktree remove` on its path, never by deleting the folder (Jarmo, 10 December 2026: "vanade tööpuude kustutamine ei vaja minu nõusolekut - seda otsustab iseseisvalt development lead"; "jah - sulle on antud luba neid otsuseid teha"). This replaces "`--clean` … is human-authorized only". Other agents and sessions report and ask the Development manager; they don't run `--clean` themselves. Never override `BLOCKED`, and never manually recurse-delete a worktree. A worktree holding build output (a non-empty `dist/` or `VSCode-<target>/`) is always held back — that output is Git-ignored, so a release worktree full of signed, notarized artifacts looks pristine to `git status`. The `worktree-janitor` agent only reports. The Development manager runs `--report` at least weekly and decides; nothing is mailed (the weekly report e-mail to Jarmo was switched off on 10 December 2026: "pane see e-kiri üldse kinni").

Build-environment prerequisites that the hook can't enforce at commit time (arm64 Node at the exact version in `vscode/.nvmrc`, plus the `arch -arm64` shell wrapper) live in `.claude/skills/vscode-development/SKILL.md`.

**Bundle-safe extension code (Sprint 92, #105):** the extension host is one esbuild bundle (`out/extension.js` + the standalone `out/browser/browserMcpAdapter.js`), not loose files. New host code must not do `__dirname`-depth path math, must add native/runtime-asset/dynamic-path deps to the esbuild `external` list, and must give separately-spawned processes their own entry point. Full rule: `.claude/skills/vscode-development/SKILL.md` ## Extension host build.

Layout invariants (Ritemark 2.0's frame: placement, the strips and sheets, the tab row, terminals as tabs) are owned by patches 002 (placement), 018 (the frame) and 019 (the tab row). Detailed contract: `.claude/skills/vscode-development/references/layout-invariants.md`.

* * *

## NEVER Remove, Stub, or Disable Existing Features

**HARD RULE #1:** NEVER replace working code with a stub, placeholder, or "coming soon" message. This includes:
- Replacing a full implementation with a skeleton
- Commenting out or deleting functional code "temporarily"
- Removing imports, components, or features during unrelated sprint work

**HARD RULE #2:** ALL features are ON by default. Only disable when **Jarmo explicitly tells you to**. To disable, use the feature flag system (`extensions/ritemark/src/features/flags.ts`) — never delete code.

**Violation in v1.3.0** broke Settings → users could not configure API keys → ALL AI features (Flows, Chat) became unusable.

* * *

## Approval Gates (HARD Enforcement)

| Gate | Condition | Release Phrase |
| --- | --- | --- |
| Release plan | No sprint of the release starts before Jarmo approves its release plan (`docs/development/releases/vX.Y.Z/release-plan.md`) | "approved", "Jarmo approved", "proceed" |
| Sprint Phase 2→3 | Cannot write implementation code until the sprint plan is approved. Within an approved release plan, the Development manager approves sprint plans; Jarmo's word is needed only when a sprint changes the release plan's scope | The Development manager's "approved" on the sprint plan (Jarmo's own, if the release plan's scope changes) |
| Sprint Phase 3 entry | Cannot edit code on `main` — must be on `sprint-NN-short-name` branch | `git checkout -b sprint-NN-short-name` |
| Any commit | pre-commit hook must pass; for sprint-end, also `qa-validator` review | All checks green |
| Production release | release-manager Gate 1 (technical) + Gate 2 (Jarmo tested) | "tested locally", "approved for release" |

These gates cannot be bypassed. If blocked, wait for approval or fix the underlying issue.

Every PR gets `REVIEW.md`'s review before it merges, run by the merging session at the tier its paths set, with every finding answered and a **Review record** comment on the PR naming the reviewed commit; `pr-reviewer` refuses any merge without it, and `qa-validator` checks it before a sprint-end merge. `REVIEW.md` also says what counts as a failure in Ritemark, what not to report and how to write a finding.

### Sprint branch rule (HARD)

After Jarmo approves a sprint plan, the next action, before any code edit, is creating the sprint branch:

```bash
git checkout -b sprint-NN-short-name
```

Branch name matches the sprint directory under `docs/development/releases/vX.Y.Z/` (for example `releases/v2.5.0/sprint-183-office-fixes/`). Verify with `git branch --show-current` before touching code. Applies to both lightweight and full-track sprints. **Sprint code never lands on `main` directly.**

* * *

## Release Tiers (Sprint 93)

A change is **shell-tier** if it touches a path that starts with one of these entries (`vscode` is the submodule pointer) — everything else is **extension-tier** (default):

```
patches/
vscode
branding/product.json
extensions/ritemark/binaries/
.github/workflows/build-
scripts/build-prod.sh
scripts/build-prod-windows.sh
scripts/google-oauth-release-env.sh
scripts/check-telegram-app-build.mjs
scripts/build-provenance.mjs
scripts/tree-sha256.mjs
scripts/stage-extension-for-shell-build.sh
scripts/extract-macos-x64-artifact.sh
scripts/codesign-app.sh
scripts/create-dmg.sh
scripts/create-release-worktree.sh
scripts/apply-patches.sh
scripts/release-preflight.sh
scripts/verify-release-source.sh
scripts/worktree-hygiene.mjs
scripts/vscode-derived-state.mjs
scripts/validate-build-output.sh
scripts/update-vscode.sh
scripts/create-patch.sh
scripts/stamp-deck-document-type.sh
macos/quicklook/
scripts/build-quicklook.sh
branding/icons/deck-badge.car
installer/windows/ritemark.iss
scripts/codesign-windows.sh
```

This list is the single source of truth — `scripts/release-extension-preflight.sh`'s denylist array must stay copy-paste identical to it (edit both in the same commit, never one without the other).

**Shell-tier** = a full app rebuild + release (Gate 1 technical + Gate 2 Jarmo-tested, notarization, 60-min hardening — see `release-manager` agent). **Extension-tier** = `./scripts/release-extension.sh <version>` (per-file manifest, no app rebuild) — a light gate: Jarmo tests via the in-app "Relaunch to update" flow or a local dev path, then gives the approval phrase. No notarization, no hardening wait, no Windows CI for an extension-only release. See `docs/development/RELEASING.md` for the plain-language version of this decision.

**Extension-tier by path does not mean an extension release delivers it.** An extension release ships only `out/**/*.js`, `media/webview.js`, `media/office-preview.js` (+ NOTICES) and `package.json`, laid over the app's bundled copy. Every other file under `extensions/ritemark/` (icons, fonts, themes, starter pack, draw.io/PDF assets) and every esbuild external in `node_modules` (e.g. the Claude Agent SDK) changes for users only with a shell release. `release-extension-preflight.sh` lists such changes and stops; `--allow-unshipped` releases without them, only with Jarmo's OK.

* * *

## When a subagent pays

Subagents are optional helpers. Use one when the work splits into a separate piece that returns a short result (an independent investigation, a PR review, a release run), or when the agent's own context helps (`release-manager` for the release gates). Do the work directly when you already hold the context, which is most of the time. Production builds are run by the main session (see "Production Builds" below).

| Agent | Good at |
| --- | --- |
| `release-manager` | Running a release and its two gates |
| `pr-reviewer` | Reviewing or merging a PR, with `REVIEW.md` |
| `sprint-manager` | Creating or revising sprint docs and holding the sprint gates |
| `qa-validator` | A full `validate-qa.sh` run before a sprint-end merge or a release, or on request |
| `vscode-expert` | Build, extension-loading and patch troubleshooting that needs a long read (not production builds) |
| `webview-expert` | Deep TipTap, Vite or webview bundling problems |
| `ux-expert` | New dialogs and interaction design |
| `product-marketer` | Changelog, release notes, blog post, landing page |
| `worktree-janitor` | The worktree report (it never deletes) |

Skills (knowledge injection, not agents):

| Skill | Use when |
| --- | --- |
| `vscode-development` | Production build commands, Node versions, patch rules, build gotchas |
| `release` | Release procedural commands (sign, DMG, notarize, GH release, update feed) |
| `release-notes` | Writing release notes and every public text copied from them (blog, social, Store): what people can now do, in plain words |
| `store-update` | Putting a published release into the Microsoft Store: installer upload to getritemark.com, Partner Center, Submit, live-catalog check |
| `feature-flags` | Adding flag-gated features |
| `flow-testing` | Testing Ritemark Flows |
| `ritemark-flows` | Building / editing flow JSON |
| `ritemark-design` | Visual design decisions |
| `architectural-design` | Deciding if a change is architectural, evaluating proposals against locked decisions, choosing between structural approaches |

Subagents cannot invoke other subagents. When one needs another's domain, it says so in its result, and the main session decides.

* * *

## Production Builds

The main session runs production builds itself, not `vscode-expert` (the agent has output-buffering issues that hang background mode). For exact commands, gotchas, and the arm64 wrapper, see `.claude/skills/vscode-development/SKILL.md` ## Production Build.

Hard rule: **NEVER** pipe build output through `| tail` / `| head` (causes background-mode hang). For release-step commands (sign, DMG, notarize), see the `release` skill.

Hard source rule: **NEVER** run a production build from a development/old RC worktree or a local patched/symlinked VS Code tree. Create a new exact-main release worktree with `./scripts/create-release-worktree.sh`; `build-prod.sh` materializes frozen dependencies and canonical patches itself. A failed source gate means discard/recreate the release worktree, not repair it in place.

* * *

## VS Code Patch System

Customizations to VS Code go through patch files in `patches/vscode/`, NEVER direct submodule edits.

| Task | Command |
| --- | --- |
| Apply all patches | `./scripts/apply-patches.sh` |
| Check patch status | `./scripts/apply-patches.sh --dry-run` |
| Create new patch | `./scripts/create-patch.sh "name"` |
| Update VS Code upstream | `./scripts/update-vscode.sh` |
| Remove patches | `./scripts/apply-patches.sh --reverse` |

After fresh clone: run `./scripts/apply-patches.sh`. Before VS Code upstream bump: run `./scripts/update-vscode.sh --check`.

The current patches, one row each with what it does: `docs/development/vscode-patches.md`. A sprint that adds or changes a patch updates its row there.

Patch rules and unused-imports gotcha: `.claude/skills/vscode-development/PATCH-RULES.md`.

* * *

## Repository Structure

```plaintext
ritemark-native/
├── vscode/                      # VS Code OSS submodule (patches applied here)
│   └── extensions/ritemark/     # SYMLINK → ../../extensions/ritemark
├── extensions/ritemark/         # Ritemark extension SOURCE (edit here!)
│   ├── src/
│   │   ├── agent/               # Claude Code runtime (SDK + bundled binary)
│   │   ├── codex/               # Codex runtime (stdio JSON-RPC)
│   │   ├── acp/                 # ACP/OpenCode runtime (@agentclientprotocol/sdk)
│   │   ├── runtime/             # Shared AgentRuntime interface + registry (Sprint 79+)
│   │   ├── browser/             # Integrated browser — CDP panel, MCP server, action tools
│   │   ├── flows/               # Flow engine — scheduler, executor, storage
│   │   ├── features/            # Feature flags (flags.ts registry)
│   │   ├── ai/                  # Shared AI — modelConfig.ts (model IDs), modelCatalog/ (model lists), connectivity
│   │   ├── views/               # UnifiedViewProvider (AI sidebar), AgentLibraryViewProvider
│   │   ├── settings/            # Settings page bridge
│   │   ├── utils/               # Binary resolution, platform utils, bundledAgentRuntime
│   │   ├── voiceDictation/      # Whisper STT (macOS only)
│   │   ├── export/              # PDF/DOCX export
│   │   ├── officePreview/       # Word + PowerPoint previews: one provider, host pre-check (Sprint 124/125)
│   │   └── [editors]            # ritemarkEditor, pdfEditorProvider, excelEditorProvider, drawioEditorProvider
│   ├── out/                     # Compiled JS
│   ├── webview/                 # React webview (TipTap editor + AI sidebar)
│   ├── media/                   # webview.js bundle (one IIFE; the hook checks its size — see GH #107)
│   └── binaries/agents/         # Bundled agent binaries (gitignored) + manifest.json
├── patches/vscode/              # Numbered patch files (listed in docs/development/vscode-patches.md)
├── branding/                    # Icons, logos, product.json overrides
├── scripts/                     # Development and release scripts
├── VSCode-darwin-arm64/         # Production build output (macOS)
├── docs/
│   ├── WISHLIST.md              # DEPRECATED — historical reference only (see below)
│   ├── user/                    # User-facing docs
│   ├── releases/                # Release notes per version
│   └── development/
│       ├── architecture.md      # Extension architecture — AS IS + TO BE (update each sprint)
│       ├── analysis/            # Research docs (dated)
│       ├── releases/            # Release plans; sprint docs in releases/vX.Y.Z/sprint-NN-name/
│       └── sprints/             # Historical sprint docs (before release folders)
└── docs-internal/               # Gitignored: marketing, product strategy
```

Feature ideas/requests → **GitHub Issues** on `ProductoryHQ/ritemark-native` with the `enhancement` label. Sprint planning pulls from open `enhancement` issues.

New issues are auto-triaged by a scheduled cloud routine (2×/day): small extension-tier fixes become agent PRs immediately; everything else is routed to Jarmo's product queue with a pre-analysis comment. Contract: `docs/development/issue-triage-policy.md` (change via PR — the routine reads `main` each run).

`docs/WISHLIST.md` is **deprecated** — kept as historical reference only. Do not add new items there. `.claude/agents/` and `.claude/skills/` are git-tracked — discoverable with `ls`.

* * *

## AI Model Configuration

Model data lives in two places. Read the files for their current exports.

- **`extensions/ritemark/src/ai/modelConfig.ts`** — every model ID, plus the image-model lists, the Flow defaults and per-model API settings.
- **`extensions/ritemark/src/ai/modelCatalog/`** — the LLM model lists and defaults that agent runtimes, model pickers and Flow LLM nodes use, resolved at runtime from live probes, the remote feed and a bundled baseline. Public API: `index.ts`; bundled baseline: `bundledCatalog.ts`.

Never hardcode a model ID outside `modelConfig.ts`; the catalog imports its IDs from there too. Code that needs an LLM model list asks the catalog rather than keeping its own.

The webview imports neither file; the extension sends it the lists. The AI sidebar gets them in the `agent:bootstrap` message (`src/views/agentSidebarProtocol.ts`), the Flow editor in `flow:modelConfig` (`webview/src/config/modelConfig.ts`).

* * *

## UI Components

Webview uses **Tailwind CSS** + **shadcn/ui** (Radix primitives, copy-paste pattern). For new dialogs/modals, use `webview/src/components/ui/dialog.tsx` (`DialogContent`, `DialogHeader`, `DialogBody`, `DialogFooter`, `DialogButton`). Never roll custom HTML+CSS modals. `ux-expert` can help with new component design.

* * *

## Feature Flags

Project uses feature flags for platform-specific, experimental, and premium features. Implementation: `.claude/skills/feature-flags/SKILL.md`. Sprint-manager prompts when a sprint touches a feature that may need gating.

**Rule:** When a feature is deleted, its flag must also be deleted (or set to `status: 'disabled'`). Zombie flags that gate deleted code are tracked in `docs/development/architecture.md` under ARCH-3.

* * *

## Team

- **Jarmo** = Product Owner (decisions, testing, approval)
- **Claude** = Engineering. Subagents are optional helpers.

When uncertain → ask Jarmo.
