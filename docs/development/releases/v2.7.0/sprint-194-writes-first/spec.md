# Sprint 194 spec: a role books its next step and writes first

Source of truth for behaviour. It comes from [sprint-plan.md](sprint-plan.md), which the Development manager approved on 16 December 2026 (native #1332, Review record issuecomment-7778091432). The plan's settled questions 1–5 are binding here.

## Terms

- **Role:** `.agents/roles/<id>/role.md` with `notes.md` beside it (Sprint 186).
- **Step:** one booking by a role, a file at `.agents/roles/<id>/steps/<yyyy-mm-dd>-<slug>.md`.
- **Woken run:** a headless turn that the scheduler starts for a due step, on the role's AI, with the role's context and notes first.
- **Draft file:** the one file a woken run may write: `.ritemark/tasks/drafts/<card-id>.md`. It is new in this sprint (today a card has no draft file).
- **Folder consent:** the existing scheduled-tasks consent (`ritemark.daemon.workspaceConsent`, Sprint 107).

## R1 · `book_step` for every AI

1. A tool named `book_step` is in the one registry (`src/runtime/ritemarkTools.ts`), in a new group `roles`. Claude, Codex, OpenCode and Gemini get it in the same shape as the other groups.
2. The group is given to a turn only when the turn runs as a role. Any other turn doesn't see the tool.
3. Input:
   - `when`: an ISO date (`2026-12-18`), or a date and time (`2026-12-18T09:00`), in the person's timezone. A date alone means 09:00.
   - `what`: one plain sentence, at most 200 characters.
   - `card`: a card id (optional).
4. It refuses, with a plain error the AI can relay:
   - `when` in the past, or more than 7 days ahead;
   - an empty `what`;
   - a `card` that doesn't exist;
   - a second open step on the same card ("This card already has a step booked for …; drop that one first.").
5. On success it writes the step file and answers with one sentence that names the time. If the role's AI can't run on its own (Gemini), or the folder said "Only when I'm here", the answer adds the waiting line from R6.
6. The step file:
   - frontmatter: `when` (ISO with offset), `card` (optional), `status` (`booked` | `done` | `dropped` | `late`), `booked` (ISO), `by` (the runtime);
   - body: the sentence.
   - It is written atomically under the role's folder with the same link-safe rules as `role.md` (no links, no `..`).

## R2 · Consent in the booking reply

1. If the folder hasn't answered consent yet, the booking reply carries a small card with these words: "<Role> wants to come back to this on its own on <day> at <time>: <what>. Let roles and scheduled agents in this folder run while you're away? Roles draft and never send." (The Experience lead, 17 December 2026: the answer is the folder consent, which also governs scheduled agents.)
2. The buttons are **Allow** and **Only when I'm here**. Allow sets the folder consent to granted. Only when I'm here sets it to declined, and steps then wait as in R6.
3. The startup toast and the Toolbox switch for scheduled agents stay as they are (Sprint 107).

## R3 · A due step wakes the role

1. The scheduler reads open steps (`status: booked`) from every role's `steps/` folder. It arms a one-shot timer for each, beside today's cron agents. A step file never arms a cron job.
2. When a step comes due, and the folder consent is granted and the role's AI has `unattendedRun`, the scheduler starts a woken run:
   - on the role's AI, model and effort (`roleTaskSelection`);
   - with the role's context and notes first (`roleTurnFor`);
   - with the board tools for the step's card, and no other Ritemark tools.
3. The woken run's prompt does three things in order:
   1. Read the card and what changed since the step was booked. If the step no longer matters, mark it dropped with one line saying why, and stop.
   2. Otherwise, write the follow-up draft into the card's draft file.
   3. Never send anything, and never write anywhere else.
4. After a draft is written, the host:
   - adds the draft file to the card's `files`;
   - records a result on the card, by the role: "<Role> drafted the follow-up · booked <day>". The card is in Doing with a result, so it shows **Ready to review** and appears in Waiting for you (existing `deriveWho`);
   - marks the step `done`.
5. A step that came due while Ritemark was closed runs once at the next start, marked `late`, never more than once.

## R4 · The one write

1. A woken run may write exactly one path: the card's draft file, resolved to its real path inside the project. A symlink, `..` or an absolute path that leaves the project is refused.
2. The run may create the file. It may overwrite it only while its content is still what Ritemark last wrote (a sha256 kept in the step file). After a person edits it, further writes are refused, and the card says "You edited the draft; <Role> left it alone."
3. Every other write, and every shell command, is refused and recorded as a blocked action, as today's headless policy does.
4. Nothing leaves the computer except the AI call itself.

## R5 · Caps

1. One woken run per due step. A step never re-books itself.
2. At most 3 woken runs per role per day, and 10 per project per day. A step over a cap waits until the next day, and its Scheduled row says so.
3. At most 15 tool turns per woken run.

## R6 · When a step can't run on its own (Gemini, or "Only when I'm here")

The step waits, and it runs on the next turn the person starts with that role. The words (Experience lead, 11 December):

- the booking reply: "Booked for <day> <time>. <AI> can't run on its own, so this waits until you open this chat." For a folder that said "Only when I'm here", the reply says that instead of naming the AI;
- the Scheduled row's second line: "Due · waits for you to open <Role>";
- the badge tooltip: "Due: <what>. Open the chat to run it.";
- the first turn when the person opens the chat: "This was due on <day>: <what>."

The words never say "unattended" or "headless".

## R7 · Writes first

1. A role posts one message in its own conversation in the rail, without a user turn, only when it has something to act on:
   - a draft ready to sign (R3);
   - a step it dropped, with its one line;
   - something it can't do without you (an `ask_user` from a woken run).
2. At most one unasked message per role per day. Several things fold into that one message, one line each.
3. The message never says "still working".
4. The role's face in the rail shows the red badge until the person opens the conversation.

## R8 · The Writes first switch

1. `role.md` gets `writesFirst: true | false`. A missing field means true. Unknown fields keep surviving a save, as today.
2. The role's card shows **Writes first** with two choices: on, and only when I ask.
3. Off means steps still run and drafts still land in Waiting for you, but the role writes no message (R7). The badge alone shows the draft.

## R9 · Scheduled in the Toolbox

1. The Toolbox's Scheduled section lists open steps above the run history. Each row shows the role's face, when it's due, and the sentence.
2. Each row has **Open card**, **Run now** and **Drop**. Run now obeys R5's caps and R6.
3. Below a signed card, the role's open step shows as one line (roles frame 5).

## Not in this sprint

The dated notes line after signing (2.8); "who wrote every line" (2.8); reminders outside Ritemark; steps more than 7 days ahead; recurring steps; waking while Ritemark is closed; role-to-role messages (Sprint 193).
