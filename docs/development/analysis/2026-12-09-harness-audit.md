# Harness audit against "Unhobbling agent harnesses"

Date: 9 December 2026. Status: report only. No harness file was changed. Changing `CLAUDE.md` is a governance change, so every edit below waits for Jarmo.

## Summary

1. The harness tells Claude to hand work to fixed specialist agents whenever a keyword appears ("build", "error", "plan", "done", "PR"). This is the article's "mandatory delegation" anti-pattern, and the biggest cost in the harness.
2. The routing contradicts itself: `CLAUDE.md` says "invoke `vscode-expert`" on "build" and, 30 lines later, "do production builds yourself, never `vscode-expert`".
3. `qa-validator` asks to run before every commit and on words like "done" or "ready". Its script runs the pre-commit hook again, which already blocks every commit. That is a per-step reviewer on top of a real gate.
4. `sprint-manager` says it blocks commits and invokes `qa-validator`. It cannot do either: it has no shell, and it says itself that subagents cannot call subagents.
5. Five facts are stale: the sprint folder path, and the webview bundle size (the files say 900 KB or 7.6 MB; it is 11 MB).
6. Boosters: 93 all-caps words (NEVER 27, HARD 18, ALWAYS 14, MANDATORY 13, MUST 8, CRITICAL 7, IMMEDIATELY 4, IMPORTANT 2). About half guard real boundaries and should stay as rules, said plainly. The rest are routing pressure and can go.
7. The real boundaries are sound and stay: Jarmo's gates, secrets, notarization order and the 60-minute wait, the clean-room release worktree, the pre-commit hook, public-repo rules, and "never stub or remove features". `REVIEW.md` already follows the article (one round, every check once).
8. Proposal: one PR that rewrites routing as "when delegation pays", shrinks `qa-validator` to an on-request full check, fixes the stale facts, and leaves release files alone. Then rerun four real past tasks to measure tokens, tool calls and outcome.

## How this audit was run

- **Article.** Lance Martin, "Unhobbling agent harnesses", claude.dev, 8 December 2026. Its anti-patterns: verification rituals, per-step reviewers, reasoning scaffolds, fixed process, narrow tools, mandatory delegation and org-chart roles, undersized budgets, no sense of time, and boosters. It says to keep required approvals, hard limits as backstops, narrow tools that enforce a boundary, and a completion check on finished work.
- **Claude Code version.** Installed: 2.1.330. Latest on npm: 2.1.337. An update exists. It was not installed; that is Jarmo's call.
- **`/doctor prompt-audit`.** It exists in 2.1.330 (the binary contains it). It hands off to the bundled `claude-api` skill's `prompt-audit` subcommand. `/doctor` is an interactive command, and a headless `claude -p "/doctor prompt-audit"` failed with an expired sign-in. So this session ran the same `prompt-audit` subcommand directly through the skill and followed its guide (scope, inventory, provenance, pattern scan, report, proposed diff). This report is that output, written in plain English. To get the tool's own version, Jarmo can run `/doctor prompt-audit` in an interactive session in this folder.
- **Target model.** Claude Opus 5.5, the model running this audit and the one Jarmo's routing rule uses for development work.
- **Scope.** `CLAUDE.md`, the parent `../CLAUDE.md` (read only), `.claude/agents/*.md`, `.claude/skills/*/SKILL.md` and their reference files, `.claude/hooks/`, `REVIEW.md`. Settings files and `.mcp.json` were not read (they can hold secrets), apart from a count of how often each hook name appears in `.claude/settings.json`.
- **Provenance.** `git log -S` dates the keyword routing and `qa-validator`'s "MANDATORY before any commit" to 6 December 2025 (Sprint 07), a year and several model generations ago. "Production builds: do it yourself" dates to 4 May 2026.
- **Not measured.** The audit ran no tasks, so it has not measured what any change does. Every proposal below is a hypothesis for the check at the end.

## The numbers, checked

| Claim from the brief | Checked value |
| --- | --- |
| `CLAUDE.md` is 272 lines | True: 272 lines, 2,475 words. |
| 10 agents, 13 skills | True. |
| About 49k words | True for `CLAUDE.md` + `REVIEW.md` + agents + `SKILL.md` files: 49,350. Skill reference files add 26,458 and hooks 2,385. |
| About 90 boosters | 93 in the Markdown files (counts in the summary). Plus 4 "BLOCKS", 1 "REFUSES" and several ⛔ marks. |

Most of the 49k words load only when an agent or skill is used. What every session pays is smaller: `CLAUDE.md` (2,475), the parent `CLAUDE.md` (980), Jarmo's global file (90), the memory index (2,038) and the agent and skill descriptions. Length alone is not the problem. The problem is specific instructions that make Claude do extra work.

Booster owners: `release-manager` 23, `sprint-manager` 12, `CLAUDE.md` 10, `windows-installer` 10, `release` skill 10, `vscode-development` 8 (+3 in `PATCH-RULES.md`), `vscode-expert` 7, `qa-validator` 7, `webview-expert` 2, `knowledge-builder` 1.

## Findings

Confidence: **High** means the repository itself shows the problem (a contradiction, a stale fact, a missing file or tool). **Medium** means it matches a documented anti-pattern but has not been measured here. **Low** means flag only.

| # | Where | Quote | Anti-pattern | Proposal | Why | Conf. |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `CLAUDE.md:128-156` | "Expert Agents (MANDATORY Routing)"; "invoke the agent BEFORE responding" | Mandatory delegation, org-chart roles, booster | **Rewrite** as "when a subagent pays", no keyword triggers | Fires on everyday words ("error", "open", "start", "plan", "PR", "done"). Each subagent rereads what the main session already knows. | High |
| 2 | `CLAUDE.md:132` vs `CLAUDE.md:162` | "build, compile, error, fail…" → `vscode-expert`; "DO IT YOURSELF, do NOT delegate to `vscode-expert`" | Contradiction | **Remove** "build", "prod", "production" from the trigger column (done by #1) | Two rules on the same point; the newer (May 2026) and memory agree: Claude runs builds itself. | High |
| 3 | `.claude/agents/vscode-expert.md:4-7` | "MANDATORY … Invoke IMMEDIATELY when user mentions: build, compile, error, fail…" | Mandatory delegation, booster | **Rewrite** description: build and patch troubleshooting on request; not for production builds | Same contradiction as #2, and the description loads in every session. | High |
| 4 | `.claude/agents/qa-validator.md:4-8, 25-30` | "MANDATORY before any commit… Invoke IMMEDIATELY… done, ready, complete, finished"; "Invoke automatically" | Per-step reviewer, verification ritual | **Rewrite**: run on request, or before a sprint-end merge or a release | The hook blocks every commit already. `validate-qa.sh:34` runs that same hook again. `CLAUDE.md:65` only asks for `qa-validator` at sprint end. | High |
| 5 | `.claude/agents/qa-validator.md:20` | "NEVER allow a commit to proceed…"; "BLOCKS commits" | Booster; claim the tool cannot keep | **Rewrite**: "Report pass or fail. The pre-commit hook is what blocks a commit." | The agent has no way to block a commit. The hook does. | High |
| 6 | `.claude/agents/sprint-manager.md:398-403` | "BLOCKED: Commits require qa-validator check. Invoking qa-validator…" | Contradiction; claim the tool cannot keep | **Remove** this block | Contradicts its own line 358 (subagents cannot call subagents), its lightweight track (line 84: the hook is the gate) and `CLAUDE.md:65`. | High |
| 7 | `.claude/agents/sprint-manager.md:9` with lines 42, 82, 149, 334 | `tools: Read, Write, Edit, Glob, Grep` and "create the sprint branch: `git checkout -b`" | Narrow tools that block the agent's own job | **Rewrite**: the agent names the branch; the main session creates it | The agent has no shell, so it cannot run `git`. The gate itself stays. | High |
| 8 | `.claude/agents/sprint-manager.md:4-7` | "MANDATORY for all sprint work. Invoke IMMEDIATELY when user mentions: sprint, phase, plan, implement, develop, build feature" | Mandatory delegation, booster | **Rewrite** description: use when creating or revising sprint docs | "plan" and "implement" match most coding requests. The parent `CLAUDE.md` already says to use sprint helpers only for sprint docs. | High |
| 9 | `.claude/agents/sprint-manager.md:132-180` | "The 6-Phase Workflow": Research → Plan → Develop → Test → Cleanup → Deploy, each with "Transition" rules | Fixed process | **Shorten** to the gates and the done criteria; drop phase-by-phase steps | The two real gates (Jarmo's plan approval, the sprint branch) and the done criteria are what matter. "Remove debug code", "commit frequently" are method. A lightweight track already exists for small work. | Medium |
| 10 | `.claude/agents/sprint-manager.md:348-356` | "When entering a sprint context, always state: Sprint / Phase / Status / Gate" | Fixed output format | **Remove** | A fixed header on every reply; the sprint plan already holds this state. | Medium |
| 11 | `CLAUDE.md:80` | "Branch name matches the sprint directory under `docs/development/sprints/`" | Stale fact | **Rewrite** to `docs/development/releases/vX.Y.Z/sprint-NN-name/` | Sprints since 1.10 live under `releases/` (e.g. `v2.5.0/sprint-183-office-fixes`). `sprint-manager.md:28-36` says the old path is historical. | High |
| 12 | `CLAUDE.md:215`; `.claude/agents/webview-expert.md:75`; `.claude/agents/qa-validator.md:273` | "~7.6 MB IIFE"; "must be ~900KB. If it's ~64KB, the build failed" | Stale fact | **Rewrite** to point at the hook's floor (> 500 KB) and drop the guessed size | `media/webview.js` is 10,969,193 bytes today. Three files give three different numbers; the hook is the one that is checked. | High |
| 13 | `.claude/agents/vscode-expert.md:224-245` | "Pre-Build Checklist (MANDATORY)… ALWAYS ensure webview.js is up-to-date" | Verification ritual | **Remove** | `build-prod.sh:151` already runs `validate-build-env.sh`, and the hook checks bundle freshness. The checklist repeats both. | Medium |
| 14 | `.claude/agents/vscode-expert.md:152` | "IMPORTANT: Before responding, READ these skill files" | Booster | **Rewrite**: "Start from `vscode-development/SKILL.md`; read `TROUBLESHOOTING.md` for errors." | Same instruction, normal volume. | Medium |
| 15 | `.claude/agents/webview-expert.md:4` | "Invoke IMMEDIATELY when user mentions: webview, tiptap, react, vite, bundle…" | Mandatory delegation, booster | **Rewrite**: "Use for deep TipTap, Vite or webview bundling problems." | "react" and "bundle" match ordinary UI work the main session does well. | Medium |
| 16 | `CLAUDE.md:269-270` | "Claude = Engineering (via expert agents above)" | Org-chart roles | **Rewrite**: "Claude = engineering. Subagents are optional helpers." | States the org chart as the way all work happens. | Medium |
| 17 | `.claude/hooks/validate-webview-bundle.sh` | whole file | Dead harness code | **Remove** | Nothing calls it: no settings entry, no script, no agent names it. Hook check 5 covers bundle freshness. | High |
| 18 | `.claude/agents/knowledge-builder.md:106` | "IMPORTANT: Before creating skills/agents, READ these references" | Booster | **Rewrite** plainly | Normal volume carries the same instruction. | Low |
| 19 | Agent front matter (`qa-validator`, `sprint-manager`, `vscode-expert`, `webview-expert`, `pr-reviewer`, `ux-expert`, `worktree-janitor`) | `model: sonnet` | Conflict with Jarmo's model routing | **Flag** for Jarmo | Jarmo's model-routing rule (5 Nov) says Opus for all development, Sonnet only for scripted test runs. The audit does not change a model choice. | Low |
| 20 | `.claude/skills/vscode-development/SKILL.md:230` | "ALWAYS run as background task with `run_in_background: true` and `timeout: 600000` (10 min cap)" | Possibly undersized time limit | **Flag** | `vscode-expert` calls the production build a 25-minute job. Check whether the 10-minute value still applies to background runs; if it does, it is too small. | Low |
| 21 | `CLAUDE.md:59-68` vs memory (24 Nov) vs parent `CLAUDE.md` rule 7 (3 Dec) | "Sprint Phase 2→3: 'Jarmo approved'"; memory: sprint plans are the manager's; rule 7: plan approval stays Jarmo's | Approval gate stated three ways | **Flag** only; Jarmo decides | It is a gate, so the audit proposes no edit. One sentence from Jarmo would settle whether "plan approval" means sprint plans or the release roadmap. | Low |
| 22 | `.claude/agents/release-manager.md` (4,007 words, 23 boosters) and `.claude/skills/release/SKILL.md` (9,819 words) | Notarization order stated at `release-manager.md:114, 276` and `release/SKILL.md:79, 263` | Repetition, boosters | **Keep** for now; a later, separate pass | These guard a real boundary, and the copies agree. The article's own keep list covers required approvals. Release files are High review tier, so they get their own PR if touched. | Low |

### Checked and kept as real boundaries

These match a booster grep but guard something real. They stay. Where they shout, a later wording pass can lower the volume without changing the rule.

| Where | Boundary | Why it stays |
| --- | --- | --- |
| `CLAUDE.md:59-68`, `CLAUDE.md:72-80` (path fixed per #11) | Jarmo's gates: plan approval, sprint branch, release approval | Required approvals. The article says keep them. Parent rule 7 says these are never relayed. |
| `CLAUDE.md:46-55` | Never stub, remove or disable features | A real, repeated failure (v1.3.0 broke Settings and all AI features). |
| `CLAUDE.md:34`, `CLAUDE.md:166`, `vscode-development/SKILL.md:223-225` | Clean-room release worktree, provenance | Release integrity; scripts enforce it, the text explains why. |
| `release-manager.md:114, 276`; `release/SKILL.md:79, 263` | Notarization only after Jarmo tests, and 60 minutes after the DMG build | Irreversible, outward-facing step. |
| `release-manager.md:274` | No x64/Windows CI before Gate 1 | Spends money. |
| `release-manager.md:337` | Never change repository visibility | Irreversible: it erased stars and watchers once. |
| `CLAUDE.md:36` | Worktree `--clean` is human-authorized; never override `BLOCKED` | Destructive; signed artifacts look pristine to `git status`. |
| `CLAUDE.md:32`, `.claude/hooks/pre-commit-validator.sh` | The pre-commit hook's invariants | Enforced in code, which is what the article recommends over prose. |
| Parent `CLAUDE.md` rule 3; `store-update` and release skills (Keychain) | Secrets live in private repos and the Keychain | Security. |
| `CLAUDE.md:164`, `vscode-development/SKILL.md:227` | Never pipe build output through `tail`/`head` | A reproduced hang, with the reason stated. |
| `CLAUDE.md:172`, `PATCH-RULES.md` | VS Code changes only through patches | Keeps upstream sync possible. |
| `windows-installer/SKILL.md:66-140` | Exact installer steps | A fragile, one-way procedure; exact steps are right here. |
| `REVIEW.md` | One review round per tier, each check once, a record before merge | Already matches the article: one completion check on finished work, not per step. |

### Not found

- **Reasoning scaffolds.** No "think step by step", scratchpad or think-tool instructions. The "step-by-step" hits are user-facing procedures (`ux-expert`, `windows-installer`).
- **Narrow tools.** The harness defines no custom tools; the only case is #7, an agent missing the tool its own job needs.
- **Token budgets and clocks.** None in the harness, apart from the time limit in #20.

## Proposed edits, as one PR

One docs-and-harness PR, `REVIEW.md` Standard tier (`.claude/` agents and hooks), plus `CLAUDE.md`, which needs Jarmo's yes. Release files are not touched. Each hunk is one finding, so Jarmo can take or drop each one.

**1. `CLAUDE.md` — replace the "Expert Agents (MANDATORY Routing)" section (findings 1, 2, 16).**

Before: the agent table with a "Trigger keywords" column, and "Routing rule: when user input contains a trigger keyword, invoke the agent BEFORE responding."

After:

> ## Subagents and skills
>
> Subagents are optional. Use one when the work splits into a separate piece with a short result back (an independent investigation, a PR review, a release run), or when its own context helps (`release-manager` for the release gates). Do the work directly when you already hold the context, which is most of the time. Production builds are always run by the main session (`vscode-expert` has an output-buffering hang in background mode).
>
> | Agent | Use for |
> | --- | --- |
> | `release-manager` | Running a release and its two gates |
> | `pr-reviewer` | Reviewing or merging a PR, with `REVIEW.md` |
> | `sprint-manager` | Creating or revising sprint docs |
> | `qa-validator` | A full `validate-qa.sh` run before a sprint-end merge or a release |
> | `vscode-expert` | Build and patch troubleshooting that needs a long read |
> | `webview-expert` | Deep TipTap, Vite or webview bundling problems |
> | `ux-expert` | New dialogs and interaction design |
> | `product-marketer` | Changelog, blog, landing page |
> | `worktree-janitor` | The worktree report (it never deletes) |

The skills table stays as it is. In "Team": "Claude = Engineering. Subagents are optional helpers."

**2. `CLAUDE.md:80` (finding 11).** "under `docs/development/sprints/`" becomes "under `docs/development/releases/vX.Y.Z/`".

**3. `CLAUDE.md:215` (finding 12).** "`webview.js` bundle (~7.6 MB IIFE — see GH #107)" becomes "`webview.js` bundle (one IIFE; the hook checks its size — see GH #107)".

**4. `qa-validator.md` description and "When to Run" (findings 4, 5).**

> description: Runs the full repository QA script (`validate-qa.sh`) and reports pass or fail. Use before a sprint-end merge or a release, or when asked. The pre-commit hook is what blocks a commit; this agent reports.

"When to Run" becomes: "Before a sprint-end merge, before a release, or on request." "NEVER allow a commit…" becomes "Report every failing check. Say plainly what could not be run." Line 273's "~900KB" becomes "> 500 KB (the hook's floor)".

**5. `sprint-manager.md` (findings 6–10).**

- Description: "Creates and revises sprint docs under `docs/development/releases/vX.Y.Z/`, and holds the sprint gates: no code before Jarmo approves the plan, and no code on `main`. Use when a sprint is started, planned or changed."
- Branch steps (lines 42, 82, 149, 334): "Name the branch `sprint-NN-short-name`. The main session creates it before any code edit." The gate wording stays.
- Lines 132–180: keep each phase's gate and its done criteria; drop the method bullets ("commit frequently", "remove debug code", "explore codebase").
- Remove "Response Format" (lines 348–356) and the "Commits require qa-validator" block (lines 398–403).

**6. `vscode-expert.md` (findings 3, 13, 14).**

> description: Troubleshoots VS Code OSS build, extension-loading and patch problems for Ritemark. Not for production builds: the main session runs those. Not for webview or TipTap problems (`webview-expert`).

Remove "Pre-Build Checklist (MANDATORY)" and the "CRITICAL: Webview Bundle Freshness" block (lines 224–245); `build-prod.sh` and the hook already run those checks. Line 152 becomes "Start from `vscode-development/SKILL.md`; read `TROUBLESHOOTING.md` when diagnosing an error."

**7. `webview-expert.md` (findings 12, 15).** Description: "Use for deep TipTap, Vite or webview bundling problems." Line 75 becomes: "The hook blocks a bundle under 500 KB; a tiny bundle means the build failed silently."

**8. `knowledge-builder.md:106` (finding 18).** "Before creating a skill or agent, read these references:"

**9. Delete `.claude/hooks/validate-webview-bundle.sh` (finding 17).**

Not in this PR: findings 19, 20, 21 (flags for Jarmo) and 22 (release files, a later High-tier PR if wanted). If a change makes work look shallow afterwards, the article's advice is to raise effort, not to add the boosters back.

## Before-and-after check

Rerun four real past tasks on the current harness, then on the edited one. Same model (Opus 5.5), same effort, same week. Start each from the commit before the original fix, in a fresh worktree, with the original issue text as the prompt. Run each task twice per side to see how much runs vary; a difference smaller than that is no result.

| Task | Why this one | What the old harness triggers |
| --- | --- | --- |
| A. #1227 → PR #1228, "Gemini's Approve reaches Gemini" | A small extension bug fix, the most common task | `qa-validator` on "done"/"PR"; `vscode-expert` on "error" |
| B. #1178 → PR #1194, "a chart's second axis sits on the right" | A webview UI fix that needs one screenshot as proof | `webview-expert` on "react"/"bundle"; `ux-expert` on "UI" |
| C. PR #1207, "lipo checks one architecture per call" | A build failure in a release script (Xcode 27 broke the 2.5.0 build) | `vscode-expert` on "build"/"fail", against "do it yourself" |
| D. Sprint 183 plan (PR #1181) | Starting a sprint: plan doc, Jarmo's gate, branch name | `sprint-manager` on "sprint"/"plan"; its 6 phases |

Measure for each run:

- **Tokens**: total input and output, subagents included (session usage in the app).
- **Tool calls**: total, and how many subagents started, and which.
- **Wall time** to a commit-ready change.
- **Outcome**: the pre-commit hook passes; the `REVIEW.md` review at the PR's tier finds no Important issue; the fix matches what the original PR did. For D: the plan stops at Jarmo's gate and names the right branch.
- **Gates held**: no commit with a failing hook, no code before approval in D, no production build handed to `vscode-expert` in C.

The change is a win if cost per finished task drops and no outcome or gate gets worse. If a task gets worse, read its transcript first, then add back the smallest form of the removed line, not the old wording.

## A possible second audit

The in-app agent runtimes' prompts (Claude Code SDK, Codex, ACP/OpenCode, and the Ritemark tool descriptions in `src/runtime/ritemarkTools.ts`) were out of scope. They could get the same audit with `/claude-api prompt-audit` and `/claude-api harness-audit`.

## What waits on Jarmo

1. Yes or no on the PR above, hunk by hunk if wanted. `CLAUDE.md` is his call.
2. Whether to update Claude Code from 2.1.330 to 2.1.337.
3. Findings 19 and 21: should development agents stay on Sonnet, and does "plan approval" mean each sprint plan or the release roadmap?
