# Sprint 194: A role books its next step and writes first

Track: SDD. [spec.md](spec.md), [scenarios.md](scenarios.md), [technical-plan.md](technical-plan.md), [tasks.md](tasks.md).
Release: v2.7.0 (`release-plan.md`, approved by Jarmo on 16 December 2026: "jah kinnitan")
Release tier: extension (see Tier below)
Owner: Agents team
Branch: sprint-194-writes-first
Status: APPROVED by the Development manager on 16 December 2026 (native #1332, Review record issuecomment-7778091432). Written as a pencil draft in ritemark-dev `agents-team/drafts/2026-12-11-writes-first.md` on 11 December 2026 and moved here unchanged in scope when 2.7 opened. It comes first in the Agents team: Sprint 193 reuses its step file, wake path and folder consent (release plan, Order 1).

## Goal

A role can book its own next step ("on Friday, check whether Northwind replied"), whichever AI it runs on. When the step comes due, the role wakes, first asks itself whether the step still matters, drafts the follow-up, and the card then shows Ready to review and appears in Waiting for you. It never sends. The role then writes first: one message in its conversation, only when there is something to act on, at most once a day, with a switch on its card.

## Where it comes from (ink and pencil)

- **Writes first, as designed:** ritemark-dev `product/design/experience/experiences/rail/README.md` lines 5–9. The "reasonable amount" rule is: a role writes first only when it has something you can act on (work ready to sign, a booked step that came due, a reply that didn't come, something it can't do without you). It sends at most one unasked message a day from each role, folded into one when several things wait. It never writes "still working". The switch on each role's card reads **Writes first**: on (default) or only when I ask.
- **Jarmo's words:**
  - "It should yes write to me. It should be proactive in reasonable amojnt" (9 December, rail README line 5).
  - "1. jah" on moving writes first to 2.7 with booked steps, "since nothing wakes a role before then" (9 December, in the Development manager's session; rail README line 7).
  - The 2.6 release plan's row for Sprint 186 says the same.
- **The roadmap:** ritemark-dev `agents-team/roadmap.md`, its 2.7 line. The 2 December version said the role "books its own next step … Only Claude can schedule itself today; Ritemark gives the same tool to every engine. When the time comes it first asks whether this still matters, then drafts the follow-up and puts it on your desk. It never sends." The roadmap is pencil.
- **The roles experience,** frame 5 (`experiences/roles/README.md` line 28): the step a role booked shows below the signed card. The Toolbox's Scheduled row shows booked steps (frame 1).

## What exists today (checked on main at 7751bba3)

- **Scheduler daemon.**
  - Files: `src/daemon/` (`Scheduler`, `ScheduledTask`, `AgentTaskHandler`, `cron.ts`, `scheduleParser.ts`, `workspaceConsent.ts`).
  - It runs an agent `.md` file that has a `schedule:` cron block, headless, in a fresh runtime of its own. It never borrows the sidebar's runtime.
  - Default policy: reads are allowed; writes and shell commands are refused and recorded as a blocked action. A one-time allow-list re-runs it after an inline approval.
  - Schedule-triggered runs need the folder's consent (Sprint 107).
  - Flag `scheduled-tasks-daemon`: stable.
- **Runtimes that can run without a person:** `unattendedRun` is true for Claude, Codex and OpenCode, and false for Gemini (`src/runtime/capabilities.ts:56–61`). `AgentTaskHandler` refuses a runtime without it.
- **Roles (Sprint 186):**
  - Each role is `.agents/roles/<id>/role.md` with `notes.md` beside it.
  - Code: `src/roles/roleFiles.ts`, `roleTurn.ts` (the role's context and notes go first in its turn), and `teamTypes.ts` (what the rail sees).
- **One tool registry:** `src/runtime/ritemarkTools.ts` (the task board tools, `ask_user`, `report_result`), injected into every runtime.

## MVP scope

1. **`book_step`, a Ritemark tool for every AI.**
   - It is added to the one registry (CLAUDE.md's locked decision), so Claude, Codex, OpenCode and Gemini get the same tool.
   - Input:
     - `when`: a date, or a date and time, in the person's timezone;
     - `what`: one plain sentence;
     - the card it belongs to (optional).
   - It writes one file per step: `.agents/roles/<id>/steps/<date>-<slug>.md`. The frontmatter holds `when`, `card` and `status` (booked, done or dropped); the body is the sentence.
   - The step is a file in the folder, like the role and its notes. The person can read it, change it or delete it.
   - When the step is booked, the role's reply asks for the folder's consent right there, if none was given. It shows a small card with these words: "Writer wants to come back to this on its own on Friday at 9:00: check whether Northwind replied. Let roles in this folder run booked steps while you're away? They draft and never send." The buttons are **Allow** and **Only when I'm here**. The second sets the folder's consent to declined, and steps then wait, exactly as Gemini's do. The folder-wide setting stays as it is in Sprint 107, and the startup toast for scheduled agents keeps its words (Experience lead, 11 December).
   - Rules:
     - Only a turn that runs as a role can book.
     - At most one open step per card.
     - At most 7 days ahead in this sprint, because the Mac has to be on and Ritemark open (see Risks).
2. **The step wakes the role.**
   - The scheduler reads open steps from every role's `steps/` folder, beside today's agent files, and arms a one-shot timer for each.
   - When a step is due, it runs headless with the role's context and notes first (`roleTurnFor`), on the role's AI, under the same folder consent.
   - The run's prompt:
     1. Does this still matter? Read the card and what changed since. If not, mark the step dropped and say why in one line.
     2. If it does, draft the follow-up into the card's own draft file. This is the only write allowed: a one-time allow-list for that one path, so a booked step can never write anywhere else.
     3. The card stays in Doing with its existing tag, "Ready to review" (`taskCopy.ts:275–276`). Its second line reads "Writer drafted the follow-up · booked Friday". The card appears in Project home's Waiting for you (`homeWords.ts:144`) and as the role's badge. The board gets no new column (Experience lead, 11 December).
     4. Never send anything.
   - A step that came due while Ritemark was closed runs at the next start, marked late, never more than once.
3. **Writes first.**
   - The role posts one message in its own conversation in the rail. It does this only when it has something to act on:
     - a draft ready to sign (from 2);
     - a booked step it dropped, with its one line;
     - something it can't do without you (an `ask_user` from a headless run).
   - At most one unasked message per role per day. Several things waiting fold into that one message, with one line each.
   - The face gets the red badge (already designed in 186). The message never says "still working".
4. **The switch on the role's card.**
   - **Writes first**: on (default) / only when I ask. It is stored in `role.md` as `writesFirst: true|false`, kept in the file like every other role field.
   - Off means booked steps still run and drafts still land in Waiting for you, but the role doesn't write in its conversation; the badge alone shows it.
5. **Scheduled in the Toolbox.**
   - The left place's Scheduled row (already named in 186) lists open booked steps: role face, when, and the sentence.
   - Each step has Open card, Run now and Drop. Below a signed card, the role's open step shows as one line (frame 5).

## Out (to the second 2.7 sprint, or later)

- The dated notes line a role proposes after you sign (roadmap §2's other half; frame 5's "Add to notes / Not this").
- "Who wrote every line" (roadmap §3).
- Reminders that reach the person outside Ritemark: notifications, mail or a phone.
- Steps further than 7 days ahead.
- Recurring steps booked by a role.
- Waking while Ritemark is closed.

## Questions settled before the plan

1. **Settled (Experience lead, 11 December): Gemini, and any folder that said "Only when I'm here".** The step waits, and it runs on the next turn the person is in. The role says so when the step is booked:
   - the booking reply: "Booked for Friday 9:00. Gemini can't run on its own, so this waits until you open this chat.";
   - the Scheduled row's second line: "Due · waits for you to open Writer";
   - the badge tooltip: "Due: check whether Northwind replied. Open the chat to run it.";
   - the first turn when the person opens the chat: "This was due on Friday: checking whether Northwind replied."

   Never say "unattended" or "headless".
2. **Settled (Development manager, 11 December): the one write.** A woken run may write one path only: the card's own draft file. Conditions:
   - The target is resolved to its real path inside the project; no symlink, `..` or absolute path escapes.
   - The run may create the file. It may overwrite it only while the file is still the one Ritemark wrote. A person's edit stops further writes, and the card says so.
   - Every other write is refused and recorded.
   - Nothing leaves the computer except the AI call itself.
   - That PR is reviewed at High tier.
3. **Settled (Experience lead, 11 December): the desk is Waiting for you.** The card shows Ready to review and appears in Waiting for you. The board gets no new column.
4. **Settled (Development manager, 11 December): cost.** The proposed numbers stand:
   - one run per due step, and a step never re-books itself;
   - at most 3 woken runs per role per day and 10 per project per day (a step over the cap waits to the next day and says so);
   - at most 15 tool turns per woken run.
5. **Settled (Experience lead, 11 December): consent is asked in the booking reply, not by the startup toast** (see scope item 1).

## Tier

Extension-tier, as planned: everything is in `out/**/*.js`, `media/webview.js` and `package.json`. It stops being extension-tier, and Jarmo is told before work goes on, if:
- the scheduler has to wake Ritemark while it is closed (a launch agent: shell-tier, and out of scope);
- the frame's left place needs a patch for the Scheduled row (it is a webview row in 186, so none is planned).

## PRs (pencil)

1. `book_step` in the registry and the steps files, with read, write and list tests for every runtime's tool shape.
2. The scheduler arms steps, runs a due step as its role, and applies the one-write rule (High-tier review). Late and missed steps are handled.
3. Writes first: the one-a-day folded message, the badge, and the switch in `role.md` and on the card.
4. Toolbox Scheduled row and the line below a signed card.
5. A live check per AI: Claude, Codex and OpenCode book a step, it comes due, and a draft lands. Gemini's step waits for the chat.

## Success criteria

- A role on each of Claude, Codex and OpenCode books a step from a card turn. The file appears under its `steps/`. When the step comes due, a draft lands in the card and the card moves to sign. Nothing is sent.
- A step whose matter has passed is dropped with one line. No draft is written.
- Three due steps on one day produce one message from that role, not three.
- With the switch off, no message is written; the badge still shows.
- A scheduled run can't write anywhere other than its card's draft file. Tests try another path, a symlinked draft and a draft the person edited; all three are refused and recorded.
- A Gemini role's step, and every step in a folder that said "Only when I'm here", waits and says so with the Experience lead's words.
- `npm test` is green, including new tests for the registry, the steps files, the scheduler's one-shot steps and the folding rule.

## Approval

- [x] The 2.7 release plan carries this sprint (Jarmo, 16 December 2026: "jah kinnitan")
- [x] The Development manager approves this sprint plan (16 December 2026)
- [x] The Experience lead's words for questions 1, 3 and 5 (11 December)
- [x] The Development manager's decisions on questions 2 and 4 (11 December). The 2.7 release plan is drafted by them once 2.6 reaches RC, with this sprint in it, and goes to Jarmo then.
