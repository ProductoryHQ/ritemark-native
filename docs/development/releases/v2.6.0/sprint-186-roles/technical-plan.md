# Sprint 186 Technical Plan

Shapes below are proposals. Where code and this plan disagree, change this plan first. Paths are under `extensions/ritemark/src/` unless stated. Read before PR 1: `docs/development/architecture.md` "Agent Runtime Architecture", "Unified Approval Gate", "Ritemark Tool Injection (Sprint 130)".

## Architecture overview

```
rail (webview) ── Team section, head, card, +, Give to, @ ──┐
                                                             ▼
UnifiedViewProvider ── RoleStore (reads/writes .agents/roles) ── RoleContext (role.md + notes first)
        │                                                          │
        ▼                                                          ▼
 RuntimeRegistry ── the role's Runs on AI ── Claude / Codex / OpenCode / Gemini runtime
        │                       │ skills: .agents/skills (Claude gets it passed)
        │                       │ tools: RitemarkToolsInjector (unchanged)
        ▼
 Reach reader: Claude system/init, ACP available_commands_update ──▶ / list, Settings › AI table
```

A role is not a new runtime. It is a prompt context plus a choice of existing runtime, so every approval, tool and model rule stays as it is. The face is data in the webview bundle.

## Workstream 1: Skills reach Claude (R5), PR 1

Open question: how to give Claude the project's `.agents/skills`. Options, to be tried in this order on the shipped SDK, each with a live check (G1, G2):

1. **SDK `plugins` with a local path** (`{ type: 'local', path }`): a plugin folder whose `skills/` is the project's skills. Needs a plugin manifest shape; check whether it fits a folder Ritemark does not own. Likely needs a thin generated plugin dir in user data that points at the project folder (symlink or copy; copying drifts, so prefer a link).
2. **`additionalDirectories`**: adds the folder to Claude's reach, but skills are discovered from `.claude/skills` inside it, not from `.agents/skills`. Probably not enough alone.
3. **Mirror**: a link from the project's `.claude/skills` entries to `.agents/skills` entries. Writes into the person's `.claude/`; last resort, and it needs Jarmo's OK because it touches a folder Claude owns.
4. **Prompt-only**: list the skills in the first-turn context with their paths. Weakest; Claude reads the file but there is no `/skill` call.

The check runs against the real binary with a probe skill; the result goes into `research/live-checks.md`. If the best option needs a newer SDK (an esbuild external), the sprint stops being extension-tier for that PR and Jarmo is told. A live probe-skill run in each of the other three AIs happens in the same PR, before any other build (G1).

The option is applied where Claude's query options are built (`agent/AgentRunner.ts`, `agent/ClaudeCodeRuntime.ts`); the title generator keeps `settingSources: []` and no skills.

## Workstream 2: Role files and the role turn (R1, R3, R4), PR 2

New `roles/` folder, vscode-free where possible so tests run without the host.

```ts
type RoleFile = { id: string; name: string; serves: string; runsOn?: { runtime: AgentId; model?: string };
  startsWithSkills: string[]; never: string; getsWorkFrom: string; signedBy: string; face: string; body: string; extra: Record<string, unknown> };
roleIdFromName(name): string | null             // lowercase [a-z0-9-], never a path, null if empty after cleaning
listRoles(projectRoot): Promise<RoleEntry[]>    // RoleFile or { id, unreadable: reason }
saveRole(projectRoot, role): Promise<void>      // keeps `extra`; writes only under .agents/roles/<id>/
readNotes(projectRoot, id): Promise<{ count: number; last?: string; text: string }>
buildRoleContext(role, notes, skillNames): string   // role.md body + never + notes, first in the turn
STARTERS: { writer, researcher, checker }        // code constants
```

- Frontmatter is parsed by a small in-house reader (no new dependency). Paths are resolved and checked to stay inside `<project>/.agents/roles/`, the same care as the path gate.
- `buildRoleContext` is added to the first-turn context, once per session and again when the role file's modified time changes. The role's `runsOn` picks the runtime through the registry (`runtime/registry.ts`); empty means the chat's current runtime. Model IDs come from `modelConfig.ts` and the catalog only.
- Steps: a "read its notes" step is emitted by Ritemark when it adds the context; "used skill X" comes from the runtime's tool or skill event where it reports one (Claude's Skill tool; ACP tool calls for the others). Where a runtime reports none, no step is invented.
- `never` goes into the context as plain text. Nothing is enforced beyond the existing approval gate and path gate.
- A role in a conversation is stored on the conversation record (a new optional `roleId`); older records load unchanged. The role's file is read again each turn, so a hand edit applies at once.

## Workstream 3: The rail, the head, the card, the faces (R6, R7, R10), PR 3

Webview, under `webview/src/` (AI sidebar). Messages follow the unified-message pattern; no runtime-specific types.

- `agent:bootstrap` gains `roles` (id, name, face id, status inputs) and the host sends `roles:changed` when files change (file watcher on `.agents/roles/`).
- Status per role is derived: green dot = a turn running in a conversation with that `roleId`; red badge = an unified approval request open in such a conversation; ring = the active conversation. Tooltip text is built in one function from name and status words.
- Faces: Notionists SVGs for the starters plus a small bundled set to pick from, imported as inline strings into the webview bundle (Vite `?raw` or generated TS module), so they ship in `media/webview.js`. A script-free check: no `<script>`, no external `href`. Licence line added to the third-party notices.
- Head: face, name, "AI · model · serves whom" from the role file and the runtime's current model. The model menu component is not rendered in a role conversation.
- Card: opens a new role conversation; changes AI (and model) and face by writing `role.md` through `saveRole`.
- The + menu: starters, Blank role, Chat without a role. The sheet is a `Dialog` from `components/ui/dialog.tsx` (never a custom modal); Cancel as a text button on the left.
- Design questions go to `ux-expert`; the Experience lead gets shots of the rail and the head before each UI merge.

## Workstream 4: Give to and @ (R8), PR 4

- The task board's Give to is already a runtime split button; roles are added first, then "An AI, no role". A card's actor gains a role form: the existing card-actor table (`taskBoard/cardTypes.ts`) maps a role to its runtime and carries `roleId`, so old cards are unchanged.
- @ in the composer: the list adds roles before AIs; picking one sets the turn's `roleId` for that message.
- Comment @: only if the comment @gemini path is in main when 186 starts; checked at the Phase 3 entry and written into tasks.md.

## Workstream 5: The / list and the Reach table (R9), PR 5

- Claude: read `system/init` in `agent/AgentRunner.ts` (about line 1437; today only the model is read) for tools, MCP servers, skills and plugins.
- OpenCode and Gemini: keep `available_commands_update` in `acp/acpManager.ts` (about 641 and 759; ignored today) per session.
- A `ReachSnapshot` per runtime is sent in the bootstrap or on request; the / list reads the chat's snapshot plus Ritemark's tools plus the project's skills (listed from `.agents/skills`). The Settings › AI table reads all snapshots. Codex and agy columns are fixed text with links.
- Claude's own agents and commands move from the left place to Settings › AI "Each AI's own"; the code is moved, not removed.

## Workstream 6: Left place, Documents, docs (R11), PRs 1 and 6

- Documents hides `.agents/` in the same way it hides other dot folders (PR 1, small).
- The left place loses Roles (they live in the rail) and keeps Skills and Connectors, with Scheduled later. Its name is not settled (open question). One change, in PR 6.
- `docs/development/architecture.md` gets a "Roles" section; a row in `docs/development/vscode-patches.md` only if a patch changes (none planned).

## Security and edge cases

- Role id is derived, never taken raw from the user, and never used in a path before the check in `roleIdFromName`.
- Role and notes text is the person's own and goes to the AI they chose; nothing is sent elsewhere.
- A symlinked `.agents/roles/<x>` that points outside the project is refused by the same resolved-path check.
- Large notes: read the last N KB (16 KB, and the card says "older notes not read"; Development manager OK, 9 December).

## PR slicing

| PR | Content | Proof needed |
| --- | --- | --- |
| 1 | G1 and G2 live checks; `.agents/skills` to Claude; Documents hides `.agents/` | `research/live-checks.md` with probe run on each AI; unit tests; tier statement |
| 2 | Role files, starters, `buildRoleContext`, conversation `roleId`, steps | Unit tests (path safety, unknown fields, broken file); one live role turn per AI recorded |
| 3 | Rail Team section, head, card, + menu and sheet, bundled faces | Shots light and dark: rail with 0, 1 and 3 roles, dot, badge, ring, tooltips, head, card, sheet; Experience lead sees them before merge; offline run |
| 4 | Give to on the card, @Writer in chat (comment @ if in main) | Shots of Give to and @; live card to a role on two AIs |
| 5 | / list and Reach table, moved Claude agents and commands | Shots of / and Settings › AI; fixture tests for init and commands; live read on Claude, OpenCode, Gemini |
| 6 | Left place, architecture doc, release notes input | Shots of the left place; doc diff; qa-validator on the dev and prod build |

PR 3 and 5 are UI merges: shots of the rail and the head go to the Experience lead first. Review tier by paths is written in each PR's Risk section (path handling in PR 2 is High tier for the path-safety code).
