# Release Plan — v2.7.0

**Status:** approved by Jarmo, 16 December 2026 ("jah kinnitan"), with both of his decisions as recommended: the phone is set up through Telegram's QR log-in, with no server of ours and the terms checked first; and both teams' own 2.7 roadmap lines move to 2.8. The Development manager drafted it the same day at the Chief of Staff's request; 2.6.0 was published on 15 December.<br>
**Target:** v2.7.0<br>
**Milestone:** v2.7.0<br>
**Tier:** Shell. The bundled agent runtimes are bumped (#1308, `extensions/ritemark/binaries/`).<br>
**Platforms:** darwin-arm64, darwin-x64, win32-x64 and the Microsoft Store.<br>
**Teams:** the same two teams as 2.6. Team A is merge and release captain for both.

## Release Thesis

In pencil until Jarmo keeps or changes it.

**In public:**

> Your roles talk to you, to each other and from your phone, and they wake up on their own. And Ritemark works from your first minute, even before you have signed in to an AI.

**Inside the team:**

> 2.7: roles that talk to you, to each other, and wake on their own; every role on every AI; nothing leaves the folder without the person. Plus the first message for people with no AI.

## Where the scope comes from

Every item has an ink source. Jarmo's own words are quoted, and the Chief of Staff relayed them on 16 December 2026:

- **Roles messaging each other:** "2.7 peab sisaldama rollide vahelist suhtlust. Roll peab saama teise rolli vestlusse saata sõnumi (Claude ja Codex suudavad juba seda aga meie teeme runtime üleselt). Eesmärk on ise enda tegevust koordineeriv agentne organisatsioon"
- **Writing to your role from your phone:** "ma tahan telefonist kirjutada oma rollile, kes saab sõnumi kohe kui arvuti lahti on"
  - On the Chief of Staff's sketch (Telegram first; the role answers from its own memory; a voice note becomes a draft; you approve with one word; it never sends or deletes on its own) he said: "täpselt nii kasutaja tahaks"
- **A role books its next step and writes first:** moved from 2.6 to 2.7 on Jarmo's "jah" (9 December; 2.6 release plan, Sprint 186).
- **No AI ready in the first minute:** Jarmo put it in 2.7 (Chief of Staff, 16 December).
  - Count: 25 of 56 fresh installs reached their project with no AI, and 2 of them came back (ritemark-dev `product/users/first-minute-2.6.md`).
  - Design: the Experience lead's, 5 December (ritemark-dev 363bee6).
- **Windows dictation in about 10 s (#1328):** Jarmo put it in 2.7. It comes from Sprint 188. On 17 December 2026 Jarmo moved the measuring and the faster engine to 2.8: no Windows PC is at hand until 1 January, and the GPU question becomes desk research (Jarmo: "Ma paneks selle teema ainult desktop researchiks ja läheb 2.8 releasi?").
- **Moved from 2.6 to 2.7** (Jarmo, 13 December, "jah, mõlemale"):
  - #541 and #703 (Claude's two sign-in readings);
  - the rest of #1241.

## The sprints

| Sprint | Team | Issues | Scope |
|---|---|---|---|
| 193 · Roles write to each other | Agents | to be opened with the sprint | **`message_role`, one Ritemark tool in the one registry** (`src/runtime/ritemarkTools.ts`, the locked decision), so a role on Claude can write to a role on Codex, Gemini or OpenCode, and back. The message lands in the other role's conversation in the rail, with who sent it and why. If the folder allows unattended runs, the receiving role wakes headless on its own AI with its own notes first (`roleTurnFor`), under the same policy as booked steps: it reads, it may draft into the card's own draft file, and it never sends anything out of the folder or deletes anything. Gemini has no unattended run today (`capabilities.ts`), so its messages wait until the person opens the conversation. The Agents team's draft: ritemark-dev `agents-team/drafts/2026-12-16-role-to-role.md` (d2cd476). Each message is a file in the receiving role's `inbox/`. **Acceptance lines:** a thread stops at 6 hops and then asks the person; at most 10 messages a day from each role and 30 a project, and woken runs also count against Sprint 194's caps; each role's card has the switch **Messages from other roles** (wake it / wait for me / off). The person sees every message, in both conversations and as one line on the card. **Acceptance:** a Between roles view lists every thread; the person sees each whole thread and can stop it with one press; a stopped thread wakes no one until the person restarts it. |
| 194 · A role books its next step and writes first | Agents | to be opened with the sprint | The Agents team's draft (ritemark-dev `agents-team/drafts/2026-12-11-writes-first.md`), unchanged in scope. `book_step` in the one registry, one step file per booking. The step wakes the role, which asks whether the step still matters and drafts only into the card. It never sends. Then it writes first: at most one message a day per role, with a **Writes first** switch on its card. Booked steps appear under Scheduled in the Toolbox. Sprint 193 and Sprint 195 run on the same wake-up path. |
| 195 · Write to your role from your phone | A | to be opened with the sprint | A role becomes a contact in the messenger the person already uses, Telegram first. Ritemark shows a QR code; the person scans it and writes to the role. Messages wait on Telegram's server until the Mac is awake and Ritemark is open; Ritemark runs no server of its own. The role answers from its own notes and the folder. A voice note becomes a draft in the folder, through the computer's own speech-to-text. A one-word answer ("jah", "yes") approves what the role asked about. It never sends anything else out and never deletes. It works on every AI that has an unattended run, unlike Claude's own Dispatch, which works only with Claude. A message from the phone is one more sender in Sprint 193's inbox. The role answers only while the computer is open, as Jarmo asked ("saab sõnumi kohe kui arvuti lahti on"). It is off until the person turns it on for a folder, and that screen says in plain words that what the role answers passes through Telegram. Team A builds the bridge and the setup; the Agents team reviews how it uses roles. **Decision 1 below.** |
| 196 · The first message | A | #1330; the no-AI path (opened with the sprint) | **No AI ready:** the message box works as usual and Send reads "Sign in and send". The press runs ChatGPT's sign-in (any plan, including free), then sends the typed message at once; a cancelled sign-in keeps the message in the box (Experience lead, 5 December). It reads Sprint 181's readiness answer, so the Agents team reviews that side. **#1330:** when the box has words, Send takes the accent; the box's words match the card; a compact AI notice. The Experience lead approves the screenshots before the merge. Read back: of fresh installs with no AI at the project, how many get a first reply (User lead). |
| 197 · Voice on Windows | A | #1328 | In 2.7: the timing log (PR 1), the engine variants and bench round (PR 2, harness only), and desk research on the GPU and CPU options. The measurement on Jarmo's PC and the faster engine (PRs 3–5) move to 2.8 (Jarmo, 17 Dec). |
| 198 · Small things, and the runtimes | A | #1308, #1288, #1285, #1302, #1304, #1309, #1310, #1311, #1318, #1321, #1322, #1323, #1325, #1326, #541, #703, #1241 | The runtime bump for 2.7 (Claude Code, Codex, ACP SDK 2.x; shell-tier). The rest are fixes found in 2.6's testing. #1241 is the one view of what each AI can reach. #541 and #703 need a real Anthropic API key and the Windows machine. #1322 and #1323 are the Agents team's, and they may take them into Sprint 193. |

## Moved out of 2.7

The two roadmaps had other headlines on their 2.7 lines, both in pencil:

- Team A's "an agent's change arrives small and named" (ritemark-dev `dev-manager/roadmap.md` §3);
- the Agents team's "see who wrote every line", first slice (`agents-team/roadmap.md` §3).

Jarmo's three role items fill both teams for one release. This plan moves both headlines to 2.8, and live co-editing moves with them. **Decision 2 below.**

## Order

1. Sprints 193 and 194 come first in the Agents team. They share the wake-up path, so 194's step file and its folder consent are built first, and 193 reuses them.
2. In Team A, Sprint 196 (the first message) comes first, because it is the measured loss. Then Sprints 195 and 197 (its 2.7 part) run in parallel. Sprint 198's pieces go in between, each as its own PR.
3. The RC is cut when the work lands, not on a date (Jarmo, 13 December: "ega te ei ole inimtiim").
4. Every PR has an issue in the v2.7.0 milestone and is reviewed at the tier its changed paths set (REVIEW.md). The full test set runs on every PR and every merge to `main`.

## For Jarmo

The plan is approved with Jarmo's own word. Two choices are his; the message to him carries them, each with an explanation and a recommendation:

1. **How the phone reaches the role without a cloud of our own.** The Experience lead's design: ritemark-dev `product/design/experience/experiences/phone/README.md` (ea4d22b), section "For the Development manager". Each person gets their own Telegram bot, and Ritemark runs no server. Telegram's Managed Bots would hand the new bot's key to a manager bot, and a manager bot needs a server, so they don't fit. The route that fits:
   1. The person scans Telegram's own log-in QR code in Ritemark. This gives Ritemark one session on their Telegram account.
   2. In that session, Ritemark asks @BotFather for the bot, reads its key and sets the bot to answer only that person.
   3. Ritemark logs the session out at once and keeps nothing from it.
   4. From then on the Mac fetches the messages itself. Telegram holds them for up to 24 hours.

   For that one moment Ritemark holds the person's whole Telegram account, so the screen says so plainly before the scan. **Sprint 195 starts with a check, before anything is built:** that Telegram's terms allow BotFather to be driven through a user session, and that the free library for it is safe to bundle. If the check fails, the fallback is BotFather by hand with a pasted key. That makes the first minute worse, so it goes to Jarmo before it ships.
2. **Team A's and the Agents team's own 2.7 lines move to 2.8.** Recommended: yes.
