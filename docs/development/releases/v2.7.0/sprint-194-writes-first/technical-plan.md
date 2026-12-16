# Sprint 194 technical plan

Checked on main at 53087eb7. Paths are under `extensions/ritemark/`.

## What the code has today, and the two gaps

- **Tools don't know the turn's role or folder.** `ToolContext` is `{ runtimeId, browserPage? }` (`src/runtime/ritemarkTools.ts:61-66`). The board tools reach the board through module setters. Groups are chosen per window, not per turn: `toolGroupsFor({browser})` (:862), called from `UnifiedViewProvider.ts:1344`, `AcpRuntime.ts:901` (fixed per OpenCode process) and `RitemarkSettingsProvider.ts:939`.
- **Headless runs get no Ritemark tools and no role context.** `AgentTaskHandler.run` (`src/daemon/handlers/AgentTaskHandler.ts:51`) passes only `workspacePath`, `approvalMode` and the callbacks. `RuntimeSessionConfig` already has `extraSystemPrompt`, `mcpServers`, `allowedTools` and `browserPage` (`src/runtime/AgentRuntime.ts:130-142`), and Codex has `codexDynamicTools`/`onDynamicToolCall` (:246-248).
- **The scheduler arms cron only.** `scanWorkspace` (`src/daemon/Scheduler.ts:217`) reads top-level `.md` files. Its watcher glob `{.claude/agents,.agents}/**/*.md` (:29, :248) also sees `.agents/roles/*/steps/*.md`, and today calls `reloadFile` on them.
- **Headless policy:** `DEFAULT_HEADLESS_POLICY` lets reads through and refuses writes and shell (`src/daemon/ScheduledTask.ts:52`). `isAllowed` (:149) matches a `oneTimeAllowList` exactly.
- **A card has no draft file.** "Ready to review" is derived: `card.result && stage === 'doing'` (`src/taskBoard/BoardController.ts:201`). `reportResult` is at :943.
- **No API adds a message to a conversation without a turn.** The nearest is `ConversationController.beginRuntimeInitiatedTurn` (:664). The role badge counts only approvals (`webview/src/components/ai-sidebar/team/teamModel.ts:35-53`, `TeamSection.tsx:210`).
- **The Toolbox Scheduled section** shows run history only (`src/views/AgentLibraryViewProvider.ts:1481-1520`).

## Design

### D1. Turn context for tools

Add `roleId?: string` and `workspacePath?: string` to `ToolContext`. The injector passes them at its three call sites (`RitemarkToolsInjector.ts:83, :119, :135`), taken from the turn:

- Claude and Codex: from `UnifiedViewProvider`'s `turnRoleId` (:1284) at session or turn creation.
- OpenCode and Gemini: through the IPC page. `BrowserTurnPage` gets `roleId`, as it already carries `fileWriteApproval` (`BrowserActionTools.ts:214`).

`toolGroupsFor` gets `{ role: boolean }`, and the `roles` group is included only when it's true. The OpenCode process's fixed groups include `roles`. The tool itself refuses with "Only a role can book a step." when `ctx.roleId` is missing, so an OpenCode chat without a role can't book.

### D2. Steps files: `src/roles/roleSteps.ts`

- `bookStep`, `listSteps(workspace)`, `readStep`, `setStepStatus`, and `recordDraftHash`.
- Link-safe through `roleDir` and `safeUnderRealRoot` (`roleFiles.ts:87, :97`), with atomic writes like `saveRole` (:247).
- `parseStep` and `serializeStep` use gray-matter, as `parseRole` does. Unknown fields survive.
- Pure, with no `vscode` import, so it can be tested with tsx.

### D3. The scheduler arms steps

- `Scheduler` gets a `StepSource`: `listSteps` plus one `setTimeout` per open step (`delay = when - now`, capped by the existing 30 s `tick` re-check).
- `scanWorkspace` and `reloadFile` ignore `.agents/roles/**`, which fixes the glob gotcha. A separate watcher on `.agents/roles/*/steps/*.md` re-reads steps.
- Late steps: at start, a step with `when < now` and `status: booked` runs once, and is set to `late` before the run starts, so a crash can't repeat it.
- Caps: counted from `DaemonResultStore` entries tagged `kind: 'step'`, per role and per project, by local date. A step over a cap stays booked, and the Scheduled row reads "Waits until tomorrow (3 a day)".

### D4. The woken run: `src/daemon/handlers/StepRunHandler.ts`

- It reuses `AgentTaskHandler`'s runtime path (`createRuntime`, `createSession`, `prompt`), and adds:
  - `extraSystemPrompt`: `roleTurnFor(workspace, roleId).context`, then the step prompt (spec R3.3);
  - model and effort from `roleTaskSelection(runtime, runsOn, defaults)`;
  - tools: the board group only, built for this run with `ToolContext { roleId, workspacePath }`. Claude gets `mcpServers` and `allowedTools`, Codex gets `codexDynamicTools` and `onDynamicToolCall`, and OpenCode gets the adapter env;
  - a `maxTurns` of 15 where the runtime has one. Otherwise the host counts tool calls and interrupts at 15.
- **Policy:** `DEFAULT_HEADLESS_POLICY`, plus a per-run allow-list with one entry: `{ kind: 'write', target: <real path of drafts/<card>.md> }`. Before allowing it, `isAllowed` resolves the requested path with `realpath` of its parent, plus the leaf name. A symlink leaf is refused. A target whose sha256 differs from the step's `draftHash` (the person edited it) is refused with the R4.2 card line.
- **After the run:** if the draft file changed, the host adds it to `card.files`, calls `BoardController.reportResult(card, roleActor, { summary: "<Role> drafted the follow-up · booked <day>" })`, stores the new hash, and sets the step `done`. If the run dropped the step (a `drop_step` board-style answer, or the step file set to `dropped` by the tool), the host records the one line.
- Gemini, or declined consent: no handler runs. `UnifiedViewProvider` puts the R6 line first in the next turn with that role, and the step then runs in that turn.

**Decision for the Development manager (D4a):** the draft file is `.ritemark/tasks/drafts/<card-id>.md`. It sits beside the cards, it's a plain file the person can open, and it's listed in `card.files`. The alternative was the role's folder, `.agents/roles/<id>/drafts/`, which keeps all of a role's output together but hides the draft from the card's folder. Recommended: under `.ritemark/tasks/drafts/`.

### D5. Writes first: `src/roles/writesFirst.ts` and `ConversationController`

- `ConversationController.appendRoleMessage(roleId, text)` adds an assistant message with `origin: 'writes-first'` to `latestFreeRoleChat(roleId)` (:301), or a new role chat. It sets `lastReplyAt`, so `hasUnreadReply` (`types.ts:1051`) is true. No turn starts.
- `writesFirst.ts` folds the day's items (draft, dropped, ask) into one message and keeps the last post date per role in `workspaceState`. It never posts twice on one local day, and never when `writesFirst: false`.
- The badge: `roleStatus` (`teamModel.ts:35`) also counts unread role chats, `hasUnreadReply`. The tooltip carries R6's words for a waiting step.

### D6. The switch and the Toolbox

- `role.md` `writesFirst` is parsed as a known field (`roleFiles.ts:40`) and serialized only when false. The role card gets the switch.
- `renderScheduledSection` lists `listSteps` first, with Open card, Run now and Drop. Run now calls `StepRunHandler` through the same cap check.
- Below a signed card: the board view reads the open step for that card from the host.

## PRs

1. **`book_step` and the steps files:** D1, D2, and the `roles` group in the registry. Tests: tool shape per runtime, refusals (spec R1.4), the link-safe paths, and a round-trip that keeps unknown fields. No waking yet.
2. **Waking:** D3 and D4. Steps are armed, late steps run once, the caps hold, and the one-write rule applies. **High-tier review** (plan question 2). Tests: a write elsewhere, a symlinked draft, `..`, and an edited draft are all refused and recorded; a dropped step writes no draft.
3. **Writes first:** D5 and the switch in D6. Tests: three items fold into one message, a second post on the same day is refused, and with the switch off nothing is posted but the badge shows.
4. **The Toolbox Scheduled rows and the line below a signed card:** D6. Light and dark shots go to the Experience lead before the merge.
5. **Live checks per AI:** Claude, Codex and OpenCode book a step, it comes due (a short `when` through a test-only clock override), and a draft lands. A Gemini role's step waits. Evidence goes in `research/live-checks.md`.

## What would break the extension tier

Waking Ritemark while it is closed (a launch agent). That is out of scope; if it is needed, Jarmo is told before work goes on.

## Risks

- The Mac has to be on and Ritemark open. That's why the cap is 7 days, and why late steps run at start.
- OpenCode's tool groups are fixed per process. D1's in-tool refusal covers chats without a role.
- Claude's SDK `maxTurns` exists; Codex and OpenCode need the host-side tool-call counter.
