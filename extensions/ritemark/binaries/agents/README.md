# Bundled Agent Runtimes

Ritemark ships app-owned Claude, Codex, and OpenCode runtimes. A clean install does not depend on a user-installed runtime or `PATH` tool.

## Approved v2.7.0 snapshot

| Runtime | Version | Companion dependency | Source rows |
|---|---:|---|---:|
| Codex | 0.179.0 | Complete official app-server package; bundled ripgrep 16.0.0, the exec-server and platform resources | 3 |
| Claude Code | 2.1.352 | `@anthropic-ai/claude-agent-sdk` 0.3.352 with all eight optional platform packages | 3 |
| OpenCode | 1.19.6 | ACP SDK 1.4.0 and runtime-owned ripgrep 15.1.0 | 6 |

The schema-v3 manifest contains 12 downloaded source rows. They produce 26 approved installed files: 17 Codex package members (five on each Mac, seven on Windows), three Claude runtimes, three OpenCode runtimes, and three OpenCode ripgrep binaries. Every archive and installed file has an exact SHA-256.

Claude Code and its Agent SDK move in lockstep: runtime `2.1.352` pairs with SDK `0.3.352`. The validator also requires every SDK optional platform package at that exact version. Anthropic runtime redistribution remains covered by the product-owner decision recorded on 2026-05-06 and the legal URL in each manifest row.

## Installed layout

```text
binaries/agents/<platform>-<arch>/
├── claude[.exe]
├── opencode[.exe]
├── opencode-path/
│   └── rg[.exe]
└── codex/
    ├── bin/
    │   ├── codex-app-server[.exe]
    │   ├── codex-code-mode-host[.exe]
    │   └── codex-exec-server[.exe]             # since Codex 0.171
    ├── codex-package.json
    ├── codex-path/
    │   └── rg[.exe]
    └── codex-resources/                    # empty on macOS since Codex 0.163
        ├── codex-command-runner.exe            # Windows
        └── codex-windows-sandbox-setup.exe     # Windows
```

The Codex tree is copied without flattening because app-server resolves code-mode-host, ripgrep and the Windows sandbox helpers relative to the official package. Codex 0.163.0 no longer ships its patched `zsh` on macOS (openai/codex#52213). Codex 0.171.0 adds `bin/codex-exec-server`, the standalone executor (openai/codex#57589, #57590), and names it as `execServer` in `codex-package.json`; it is signed by OpenAI under its own identifier, `codex-exec-server`, and `codesign-app.sh` (5c-agents) and `codesign-windows.sh` re-sign it with the other agent binaries, as they find every executable under `binaries/agents/`. OpenCode receives only `opencode-path` at the front of its subprocess `PATH`; this prevents a first-use ripgrep download and does not couple OpenCode to Codex's package.

Payload directories and `.sha256` sidecars are generated and gitignored. The manifest, validator, fetcher, and this notice are tracked.

## Fetch and verification

```bash
./scripts/fetch-agent-runtimes.sh
./scripts/fetch-agent-runtimes.sh --platform win32 --arch x64
./scripts/fetch-agent-runtimes.sh --all-platforms
./scripts/fetch-agent-runtimes.sh --verify-only
```

The fetcher validates the manifest before network access, caches archives by digest, verifies archive hashes, rejects absolute paths, traversal, links, and device members, preserves the exact Codex package file set, checks installed hashes and architectures, and runs native smoke arguments. It promotes a complete staged Codex directory as one unit. Foreign-target binaries are inspected but never executed.

`scripts/validate-agent-runtime-manifest.mjs` rejects version drift, missing targets or Codex members, unsafe or duplicate install paths, unsupported smoke arguments, and SDK/lockfile mismatch. The Agent Runtime Matrix repeats native Intel macOS and Windows checks on pull requests.

## Update and rollback

Update the manifest, validator allowlist, SDK pin, lockfile, evidence, and this notice in one sprint. Inspect the complete upstream package and first-use behavior before approving a new snapshot. Never mix Codex app-server with members from another package version.

To undo the runtime update for Ritemark 2.7 (Claude Code 2.1.352 with SDK 0.3.352, Codex 0.179.0; OpenCode stays 1.19.6), revert its pull request: that restores the six manifest rows, the validator's allowlist and its tests, the SDK pin and the lockfile together, then run `./scripts/fetch-agent-runtimes.sh --all-platforms`. The snapshot before it is commit `29541c52ec3d5d04f42446f64aa1173b954781f2`: Codex 0.174.0, Claude Code 2.1.337 with SDK 0.3.337, OpenCode 1.19.6, and ACP SDK 1.4.0. It is a shell-tier change both ways: an extension release cannot ship it.

To undo the runtime update for Ritemark 2.5 (Claude Code 2.1.337 with SDK 0.3.337, Codex 0.174.0, OpenCode 1.19.6), revert its pull request: that restores the nine manifest rows, the validator's allowlist and its tests, the SDK pin and the lockfile together, then run `./scripts/fetch-agent-runtimes.sh --all-platforms`. The snapshot before it is commit `b382802da8fd4a89209e44ab8f8a68272a071304`: Codex 0.171.0, Claude Code 2.1.310 with SDK 0.3.310, OpenCode 1.19.4, and ACP SDK 1.4.0. It is a shell-tier change both ways: an extension release cannot ship it.

To undo the Codex 0.171.0 update (Ritemark 2.3), revert its pull request: that restores Codex 0.164.0's three manifest rows, the validator's allowlist and its tests together, then run `./scripts/fetch-agent-runtimes.sh --all-platforms`. The snapshot before it is commit `cc54f1786ca4e916966d7584264ac40a5369e734`: Codex 0.164.0, Claude Code 2.1.310 with SDK 0.3.310, OpenCode 1.19.4, and ACP SDK 1.4.0. It is a shell-tier change both ways: an extension release cannot ship it.

The Sprint 116 rollback snapshot is commit `30ea2ab32d15be161991d1bb8924a4c4ca331f8c`: Codex 0.153.0, Claude Code 2.1.239 with SDK 0.3.239, OpenCode 1.18.21, and ACP SDK 1.4.0. A rollback restores the manifest, fetch/validation contract, adapters, SDK lockfile, and catalog together.
