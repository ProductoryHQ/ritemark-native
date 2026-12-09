# Sprint 186 Tasks

Tick only when the change is on the sprint branch `sprint-186-roles`. The branch exists; no code edit before the Development manager's and Experience lead's OK and Jarmo's yes. Commit and PR titles carry requirement IDs, for example `feat(sprint-186): R3 role turn reads notes first`.

## Phase 0: Entry gate (results into `research/live-checks.md`)
- [ ] G1: live probe-skill run in Claude, ChatGPT, OpenCode and Gemini, with versions
- [ ] G2: Claude's way to get `.agents/skills`: try SDK `plugins` (local path), then `additionalDirectories`, then a link, then prompt-only; record which works on the shipped SDK
- [ ] Tier check: does the winning option need a newer SDK (external, shell release)? Tell Jarmo before going on if so
- [ ] Check at start: is 2.6's comment @gemini path in main? Decides roles in the comment @ (R8)

## Phase 1: Skills reach Claude, Documents hides `.agents` (R5, R11), PR 1
- [ ] Apply the G2 option where Claude's query options are built; the title generator stays at `settingSources: []`
- [ ] The person's own `.claude/skills` still work (test)
- [ ] Ritemark creates no `.agents/skills` in a project that has none (test)
- [ ] Documents hides `.agents/` (test)

## Phase 2: Role files and the role turn (R1, R3, R4), PR 2
- [ ] `roles/` module: `roleIdFromName`, `listRoles`, `saveRole`, `readNotes`, `buildRoleContext`, `STARTERS`
- [ ] Tests: unsafe names, duplicate names, symlink outside the project, unknown fields kept, broken file shown not deleted, missing notes
- [ ] `roleId` on the conversation record; old records load unchanged (test)
- [ ] Role context in the first-turn context; again when the file changed; role's `runsOn` through the registry, empty = chat's AI
- [ ] Steps: "read its notes" and the skill used, where the runtime reports one
- [ ] Never goes in as text only; the gate unchanged (test)
- [ ] Live role turn on each AI recorded

## Phase 3: Rail, head, card, faces (R6, R7, R10, R2), PR 3
- [ ] Bundled Notionists faces inlined into the webview bundle; licence line in the notices; offline check
- [ ] `agent:bootstrap` roles and `roles:changed`
- [ ] Team section: face, green dot, red badge (approval only), ring, tooltip words
- [ ] The + menu and the make-a-role sheet (`Dialog`, Cancel left), face picker, the Never line
- [ ] Conversation head and the role's card; model menu not shown in a role conversation
- [ ] A face opens its latest conversation; history marks each role's conversations with its face
- [ ] Right-click menu: Edit role, New conversation, Remove from team (asks, moves the folder to the system trash)
- [ ] Section scrolls after 6 faces; + and plain chats stay in view
- [ ] The head's face and name open the card
- [ ] Empty state: faded Writer face beside the + ("Add Writer"); one click writes the starter and opens Writer with the starting point typed, unsent
- [ ] `ux-expert` consulted; shots to the Experience lead before merge, light and dark: rail, the empty state with the faded Writer face and its tooltip, Writer's conversation opened from it with the typed starting point, head, card, right-click menu, and a hover on a red badge
- [ ] `webview.js` rebuilt

## Phase 4: Give to and @ (R8), PR 4
- [ ] Roles first in the task card's Give to, then "An AI, no role"; card actor carries `roleId`
- [ ] @ in the composer lists roles, then AIs
- [ ] Comment @ for roles only if the check in Phase 0 says it is in main
- [ ] Not-ready AI shows the existing next step, no silent fallback (test)

## Phase 5: The / list and the Reach table (R9), PR 5
- [ ] Read Claude's `system/init`; keep ACP `available_commands_update` for OpenCode and Gemini
- [ ] / list with where each item comes from
- [ ] Settings › AI Reach table; Codex and agy columns say "Manage in ChatGPT ↗" and "Manage in Gemini ↗"
- [ ] Claude's own agents and commands moved to Settings › AI "Each AI's own" (moved, not removed)
- [ ] Fixture tests; shots

## Phase 6: Left place and docs, PR 6
- [ ] Left place without Roles, keeping Skills and Connectors; name per the answer to the open question
- [ ] `docs/development/architecture.md`: Roles section, reach readers
- [ ] No new feature flag; one line in the architecture doc says why
- [ ] `qa-validator` on the dev and prod build; scenarios.md run on macOS arm64 (all-marked ones also on x64 and Windows)
- [ ] `node ./scripts/worktree-hygiene.mjs --check` after merge, report to the Development manager
