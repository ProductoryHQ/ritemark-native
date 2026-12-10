# Sprint 186 entry gate: live checks (9 December 2026)

A test project held `.agents/skills/probe-skill/SKILL.md` ("Use when the user asks for the probe word"; answer "PROBE-OK-7731") and `.claude/skills/own-skill/SKILL.md`. Runs used throwaway config homes; test keys only through `scripts/qa/with-test-keys.sh`.

## G2: how Claude gets `.agents/skills`

Shipped SDK `@anthropic-ai/claude-agent-sdk` 0.3.337, Claude Code 2.1.337, `settingSources: ['project']`. Read from the `system/init` message.

| Option | `.agents` skill listed | Notes |
| --- | --- | --- |
| None | no | Claude reads only `.claude/skills` |
| `plugins: [{ type: 'local', path: '<project>/.agents' }]` | yes, as `.agents:probe-skill` | No manifest, copy or link needed: a plugin's skills live in its `skills/` folder. `own-skill` from `.claude/skills` still listed |
| `additionalDirectories: ['<project>/.agents']` | no | |

| `plugins` with a root Ritemark owns: `.claude-plugin/plugin.json` (`{"name":"project"}`) and a `skills` link to `<project>/.agents/skills` | yes, as `project:probe-skill` | `own-skill` still listed; `.agents/.mcp.json` and `.agents/agents/` not loaded |

Result: the `plugins` local path works on the shipped SDK. No newer SDK, so PR 1 stays extension tier. With `<project>/.agents` itself as the root, Claude also started the MCP server in `.agents/.mcp.json` (init: `plugin:.agents:probe-mcp`) and loaded `.agents/agents/`, without asking (PR 1249 review). So the root is Ritemark's own folder (`<tmp>/ritemark-project-skills/<id>`) with only the manifest and the `skills` link. The / list (PR 5) shows the skill's own name.

Still open: a full model turn that uses the probe skill. The run reached Claude but got no answer: the default sign-in's session had expired (Ritemark does not sign in for Jarmo) and the Anthropic test key has no credit. Topping up the test key is Jarmo's call (money).

## G1: probe-skill run in each AI

| AI | Version | Result |
| --- | --- | --- |
| Claude | 2.1.337 | Listed through the plugin (above); model turn blocked as above |
| ChatGPT (Codex) | 0.174.0 | Not run: needs Jarmo's sign-in in the separate `~/.codex-dev` home, which does not exist yet |
| OpenCode | 1.19.6 | `opencode run` on the Gemini test key exited after init with no answer and no error in its log; to repeat over ACP in the app (PR 2's live role turn) |
| Gemini (agy) | | Not run yet; to repeat over ACP in the app (PR 2's live role turn) |

The static spike (strings in the shipped binaries) already showed that Codex, OpenCode and agy read `.agents/skills` themselves. The live runs above are repeated in the app with PR 2's role turn on each AI.

## Comment @gemini in main?

To check at PR 4 (decides roles in the comment @, R8).

## For the 2.6 RC

- **Frame on a 2.5 profile.** A profile from 2.5 has the place cached as "Agents" with the robot icon. The first 2.6 frame draws that cached placeholder once, then switches to Toolbox and the tools icon when the extension's views register. Patch 002 seeds placeholders only for new profiles. Check that it switches, and that a new profile draws Toolbox from the first frame (review of #1267, finding 5).
- **Frame baseline.** The places row now draws Toolbox and the tools icon in every frame, so the frame-baseline release images are retaken at the RC, with Jarmo's approval (`docs/development/frame-baseline/README.md`).
- **Prod build and the other platforms.** qa-validator on the prod build, and the scenarios marked for x64 and Windows, run from the clean-room release worktree (tasks.md L60).
- **Keys.** Checks that need OpenAI, Gemini or Anthropic keys stay "RC: live". The Anthropic test key ran out of credits on 9 December.
