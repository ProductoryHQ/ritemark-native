# Sprint 194 tasks

## Before code

- [x] Sprint plan approved by the Development manager (16 December 2026, #1332)
- [x] spec.md, scenarios.md, technical-plan.md, tasks.md
- [x] The Development manager's answer on D4a: `.ritemark/tasks/drafts/<card-id>.md`, added to `card.files`, the host records the result line (16 December)

## PR 1: `book_step` and the steps files

- [x] The turn's role reaches the tools on the conversation's page holder: `BrowserTurnPage.roleId`, set when the turn starts. All three runtimes already pass that holder, so `ToolContext` needs no new field. The folder comes from a host setter, as the board's does
- [x] `src/roles/roleSteps.ts`: book, list, read, set status, record the draft hash; link-safe, atomic
- [x] A `roles` group with `book_step` in `ritemarkTools.ts`, added to `allRitemarkToolGroups` and `toolGroupById`
- [x] `toolGroupsFor({ role })`, and the OpenCode process includes the group
- [x] Tests: the refusals in R1.4, the tool shape for Claude, Codex and the adapter, link-safety, and unknown fields surviving
- [ ] `npm test` green, and the pre-commit hook passes

## PR 2: Waking (High tier)

- [x] The scheduler ignores `.agents/roles/**` for cron, and gets a steps watcher
- [x] Due steps run from a 30 s tick (StepScheduler), not one timer each; late steps run once at start
- [x] Caps of 3 per role and 10 per project a day, counted from the result store
- [x] `StepRunHandler`: role context, model and effort, board tools, at most 15 tool turns
- [x] The one-write allow-list: real path, no symlink leaf, hash check
- [x] After the run: the card's files, the result line, the step done or dropped
- [x] The R6 path for Gemini and for declined consent: the first line of the next turn
- [x] Tests from scenarios S6–S12

## PR 3: Writes first

- [x] The consent card in the booking reply (spec R2): Allow / Only when I'm here — split into PR 3b
- [x] PR 3b: writes first for an `ask_user` from a woken run (spec R7.1, third trigger), moved here in the review of #1342
- [x] `ConversationController.postRoleMessage`: one finished turn with a `role-first` header, unread unless in front
- [x] `writesFirst.ts`: fold the items, one message a day, respect the switch
- [x] The badge counts unread role chats
- [x] `writesFirst` in `role.md`, and the switch in the role's sheet
- [x] Tests from scenarios S13–S15

## PR 4: Scheduled rows and the line below a signed card

- [x] (PR 3b) Quiet drafts that land while the role's chat is in front keep their mark until the chat is next opened (review of #1342)
- [x] (PR 4a) No "Done" chip under a role's unasked message; the thumbs stay (Experience lead, 16 December)
- [x] (PR 4a) Home's Waiting for you says "<Role> wrote to you" for a role's message, the chat header's words; "<AI> replied in …" stays for real replies (Experience lead, 16 December)
- [x] (PR 4a) The history icon's amber unread dot: check whether role messages light it; if so, unread is the accent and a yes is red, with no fourth colour (Experience lead, 16 December). They did; a role's chat now marks it red for a yes and in the accent when only unread
- [x] (PR 4a) Shots of the Home line and a message without "Done", Light and Dark
- [x] (PR 4b) The card's line when the person's edit stopped a write (spec R4.2; the step file notes `edited-by-person`)
- [x] (PR 4a) "Waits until tomorrow" from `StepScheduler.waits`
- [x] (PR 4a) Open steps in the Toolbox with Open card, Run now and Drop
- [x] (PR 4b) The step's line below a signed card
- [x] (PR 4b) "Interrupted" on the card for a run Ritemark's closing cut short
- [x] (PR 4b) Step runs named in the Toolbox's history, with no "Approval needed" (review of #1369); OpenCode calls in a woken step count against its tool turns
- [x] (PR 4b) The Scheduled banner's Allow and Pause look like buttons (#1371); on Home, a role's yes first among replies of the same minute (the Experience lead, 18 December)
- [ ] Shots to the Experience lead before the merge

## PR 5: Live checks

- [ ] Claude, Codex and OpenCode each book, wake and draft; Gemini waits
- [ ] `research/live-checks.md`

## Sprint end

- [ ] `docs/development/architecture.md` updated (steps, the woken run, the roles group)
- [ ] `release-notes-input.md`
- [ ] qa-validator before the sprint-end merge
