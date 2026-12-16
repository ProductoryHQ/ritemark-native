# Sprint 194 tasks

## Before code

- [x] Sprint plan approved by the Development manager (16 December 2026, #1332)
- [x] spec.md, scenarios.md, technical-plan.md, tasks.md
- [ ] The Development manager's answer on D4a, where the draft file lives (needed before PR 2, not PR 1)

## PR 1: `book_step` and the steps files

- [ ] `ToolContext` gets `roleId` and `workspacePath`, passed at the injector's three call sites
- [ ] `BrowserTurnPage` gets `roleId` for OpenCode and Gemini
- [ ] `src/roles/roleSteps.ts`: book, list, read, set status, record the draft hash; link-safe, atomic
- [ ] A `roles` group with `book_step` in `ritemarkTools.ts`, added to `allRitemarkToolGroups` and `toolGroupById`
- [ ] `toolGroupsFor({ role })`, and the OpenCode process includes the group
- [ ] Tests: the refusals in R1.4, the tool shape for Claude, Codex and the adapter, link-safety, and unknown fields surviving
- [ ] `npm test` green, and the pre-commit hook passes

## PR 2: Waking (High tier)

- [ ] The scheduler ignores `.agents/roles/**` for cron, and gets a steps watcher
- [ ] One-shot timers; late steps run once at start
- [ ] Caps of 3 per role and 10 per project a day, counted from the result store
- [ ] `StepRunHandler`: role context, model and effort, board tools, at most 15 tool turns
- [ ] The one-write allow-list: real path, no symlink leaf, hash check
- [ ] After the run: the card's files, the result line, the step done or dropped
- [ ] The R6 path for Gemini and for declined consent: the first line of the next turn
- [ ] Tests from scenarios S6–S12

## PR 3: Writes first

- [ ] `ConversationController.appendRoleMessage`
- [ ] `writesFirst.ts`: fold the items, one message a day, respect the switch
- [ ] The badge counts unread role chats
- [ ] `writesFirst` in `role.md`, and the switch on the role's card
- [ ] Tests from scenarios S13–S15

## PR 4: Scheduled rows and the line below a signed card

- [ ] Open steps in the Toolbox with Open card, Run now and Drop
- [ ] The step's line below a signed card
- [ ] Shots to the Experience lead before the merge

## PR 5: Live checks

- [ ] Claude, Codex and OpenCode each book, wake and draft; Gemini waits
- [ ] `research/live-checks.md`

## Sprint end

- [ ] `docs/development/architecture.md` updated (steps, the woken run, the roles group)
- [ ] `release-notes-input.md`
- [ ] qa-validator before the sprint-end merge
