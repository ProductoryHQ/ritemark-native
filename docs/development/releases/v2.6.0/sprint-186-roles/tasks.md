# Sprint 186 Tasks

Tick only when the change is on the sprint branch `sprint-186-roles`. Approved by the Development manager, the Experience lead and Jarmo (9 December 2026). Commit and PR titles carry requirement IDs, for example `feat(sprint-186): R3 role turn reads notes first`.

## Phase 0: Entry gate (results into `research/live-checks.md`)
- [ ] G1: live probe-skill run in Claude, ChatGPT, OpenCode and Gemini, with versions — Gemini/OpenCode run blocked 9 Dec: the Gemini test key hit its quota ("Add credits in Google AI Studio"); Claude and ChatGPT on the 2.6 RC checklist — RC: live (no OpenAI or Gemini test keys, Jarmo 9 Dec: "pole neid võtmeid hetkel"; ritemark-dev 03c2a2f)
- [x] G2: Claude's way to get `.agents/skills`: try SDK `plugins` (local path), then `additionalDirectories`, then a link, then prompt-only; record which works on the shipped SDK
- [x] Tier check: does the winning option need a newer SDK (external, shell release)? Tell Jarmo before going on if so
- [x] Check at start: is 2.6's comment @gemini path in main? Decides roles in the comment @ (R8). Yes: `commentModel.ts` aliases, `AgentMentionPicker.tsx`, `CommentTaskController` (9 December)

## Phase 1: Skills reach Claude, Documents hides `.agents` (R5, R11), PR 1
- [x] Apply the G2 option where Claude's query options are built; the title generator stays at `settingSources: []`
- [x] The person's own `.claude/skills` still work (test)
- [x] Ritemark creates no `.agents/skills` in a project that has none (test)
- [x] Documents hides `.agents/` (test)

## Phase 2: Role files and the role turn (R1, R3, R4), PR 2
- [x] `roles/` module: `roleIdFromName`, `listRoles`, `saveRole`, `readNotes`, `buildRoleContext`, `STARTERS`
- [x] Tests: unsafe names, duplicate names, symlink outside the project, unknown fields kept, broken file shown not deleted, missing notes
- [x] `roleId` on the conversation record; old records load unchanged (test)
- [x] Role context in the runtime's system text once per session (`extraSystemPrompt`, after the capability context); a changed role file or notes releases the warm session and changes the continuation fingerprint
- [x] Role's `runsOn` picks the AI and model: the rail opens a role's chat on its AI (PR 3); empty = chat's AI. The host checks the id with the registry's `isAgentId` (verified on main 900bbac0)
- [x] Steps: "read its notes" and the skill used, where the runtime reports one. PR 2 sends `role/turn-context` (notes count, older notes left out, starting skills, or why the role file can't be read); PR 3 shows it as the step — drawn at the top of its turn: "Writer read the role and 12 notes (older notes left out). Starts with cite-sources." (UnifiedConversationView, teamModel.roleStepLine; the skills are the ones the role starts with, as no runtime reports a skill used)
- [x] Never goes in as text only; the gate unchanged (test)
- [ ] Live role turn on each AI recorded — same block (Gemini key quota); OpenCode/Gemini role turns ran earlier on 9 Dec (card to Writer in 19s; comment @writer completed) — RC: live (same)

## Phase 3: Rail, head, card, faces (R6, R7, R10, R2), PR 3
- [x] Bundled Notionists faces inlined into the webview bundle; licence line in the notices; offline check — faces inlined (team/faces.ts, no fetch); credit first in media/webview.NOTICES.txt (shipped by release-extension.sh, checked by check-bundled-extension-complete.sh)
- [x] `agent:bootstrap` roles and `roles:changed` (verified on main 900bbac0)
- [x] Team section: face, green dot, red badge (approval only), ring, tooltip words (verified on main 900bbac0)
- [x] The + menu and the make-a-role sheet (`Dialog`, Cancel left), face picker, the Never line (verified on main 900bbac0)
- [x] Conversation head and the role's card; model menu not shown in a role conversation (verified on main 900bbac0)
- [x] A face opens its latest conversation; history marks each role's conversations with its face — History rows show the role's face and name (ConversationsPanel)
- [x] Right-click menu: Edit role, New conversation, Remove from team (asks, moves the folder to the system trash) (verified on main 900bbac0)
- [x] Section scrolls after 6 faces; + and plain chats stay in view (verified on main 900bbac0)
- [x] The head's face and name open the card (verified on main 900bbac0)
- [x] Empty state: faded Writer face beside the + ("Add Writer"); one click writes the starter and opens Writer with the starting point typed, unsent (verified on main 900bbac0)
- [x] `ux-expert` consulted; shots to the Experience lead before merge, light and dark: rail, the empty state with the faded Writer face and its tooltip, Writer's conversation opened from it with the typed starting point, head, card, right-click menu, and a hover on a red badge (verified on main 900bbac0)
- [x] `webview.js` rebuilt (verified on main 900bbac0)

## Phase 4: Give to and @ (R8), PR 4
- [x] Roles first in the task card's Give to, then "An AI, no role"; card actor carries `roleId` (on the handoff record, kept across the card's turns)
- [x] @ in the composer lists roles, then the agent files; @Writer sends one message as Writer (the chat's own role stays). Open: a role on another AI than the chat's (the Experience lead decides)
- [x] Comment @ for roles (in main, so in 186): PR 4b. `@writer` in a comment goes to Writer, on Writer's AI, in Writer's own chat; the Comments menu's AI groups leave role comments out
- [x] Not-ready AI shows the existing next step, no silent fallback (test): Give to greys the role with its AI's reason; the host refuses with `runtime-unavailable` (BoardController test)
- [x] An OpenCode role's head said "Claude · Sonnet 5.5": `selectRoleRuntime` moves `pendingRuntime` too (roleRuntime test, live)
- [x] Later: a `rail-slot` variant in `ui/button.tsx` for the team faces instead of className overrides (Development manager's nit on #1258) — `variant="rail-slot" size="slot"` in ui/button.tsx

## Phase 5: The / list and the Reach table (R9), PR 5
- [x] Read Claude's `system/init`; keep ACP `available_commands_update` for OpenCode and Gemini — PR 5a: runtime/reach.ts; AgentRunner reads init then `supportedCommands()`; acpManager keeps each session's list before the unknown/cancelled checks, for that session only — RC: live: read each AI's own list once (Claude, Gemini; OpenCode on a working key)
- [x] / list with where each item comes from — PR 5a: per chat (Ritemark / This project / <AI>'s own); `.claude` commands no longer show in non-Claude chats
- [x] Settings › AI Reach table; Codex and agy columns say "Manage in ChatGPT ↗" and "Manage in Gemini ↗" — PR 5b: "What each AI can use" in AI accounts (EL's words, 9 Dec): columns in the model menu's order, rows Ritemark's tools / Skills in this project / Its own tools, "✓ 28 tools" folds out the names on click, "Not known yet. Start a chat with <AI> here to see it."
- [x] Claude's own agents and commands moved to Settings › AI "Each AI's own" (moved, not removed) — PR 5b: every row keeps Open, Start a chat, Duplicate, Move scope, Show in Finder and Move to trash (no ask, as Remove from team), and its colour; the Agents place keeps one line, "Agents are now in Settings", until PR 6
- [x] Fixture tests; shots — PR 5b: `reachSettings.test.ts` (every agent and command the place listed is a Settings row, by its file), `AgentLibraryViewProvider.test.ts` (colour moves with the row; the link line), `reachSection.test.ts`; `research/shots/reach-table-light.png`, `reach-table-dark.png`, `agents-place-moved.png`, `reach-own-tools-claude-dark.png`

## Phase 6: Left place and docs, PR 6
- [x] Left place without Roles, keeping Skills and Connectors; name per the answer to the open question — PR 6: Toolbox (the EL, 9 Dec): Skills, Instructions, Scheduled, Flows; no Connectors heading until 2.7; New keeps four kinds, and a new agent or command opens Settings › AI accounts with its row flashing (1.5 s) and its file beside; `research/shots/toolbox-*.png`
- [x] `docs/development/architecture.md`: Roles section, reach readers — PR 6: "Roles and reach (Sprint 186)"
- [x] No new feature flag; one line in the architecture doc says why — PR 6, in that section
- [ ] `qa-validator` on the dev and prod build; scenarios.md run on macOS arm64 (all-marked ones also on x64 and Windows) — RC: the prod build and the x64/Windows scenarios run in the 2.6 RC from the clean-room release worktree (the Development manager, 9 Dec); dev-build qa-validator on PR 6
- [ ] `node ./scripts/worktree-hygiene.mjs --check` after merge, report to the Development manager
