# Sprint 194 scenarios

These are examples of [spec.md](spec.md), and they make up the manual QA matrix. The sample folder has a Writer role on Claude, a Checker on Codex, a Researcher on OpenCode and a Gemini role. Card `n12` is "Northwind follow-up".

## Booking (R1, R2)

**S1. The Writer books a step on a card.**
- Given: the Writer is working on card `n12` and the folder consent is granted.
- When: it calls `book_step` with `when: 2026-12-18`, `what: "Check whether Northwind replied"` and `card: n12`.
- Then: `.agents/roles/writer/steps/2026-12-18-check-whether-northwind-replied.md` exists with `status: booked` and `when: 2026-12-18T09:00:00+02:00`. The reply says "Booked for Friday 9:00".

**S2. A second step on the same card is refused.**
- Given: S1's step is open.
- When: the Writer books another step on `n12`.
- Then: the tool answers "This card already has a step booked for Friday 9:00; drop that one first." No file is written.

**S3. The step is too far away, or in the past.**
- When: the role books a step 8 days ahead, or for yesterday.
- Then: the step is refused with a plain sentence, and no file is written.

**S4. The tool appears only for role turns.**
- Given: a plain chat with no role.
- Then: the turn's tool list has no `book_step`.
- And: a Writer turn on each of Claude, Codex, OpenCode and Gemini has it.

**S5. Consent is asked in the reply.**
- Given: a folder that hasn't answered consent yet.
- When: the Writer books a step.
- Then: the reply shows the consent card with Allow and Only when I'm here.
- When: the person presses Only when I'm here.
- Then: the folder consent is declined, and the step waits as in S10.

## Waking (R3, R4, R5)

**S6. A due step drafts the follow-up.**
- Given: S1's step comes due, and Northwind hasn't replied.
- Then:
  - a woken run on Claude writes `.ritemark/tasks/drafts/n12.md`;
  - card `n12` lists that file;
  - the card shows Ready to review, with the line "Writer drafted the follow-up · booked Friday", and appears in Waiting for you;
  - the step is `done`;
  - nothing is sent.

**S7. The matter has passed.**
- Given: the card notes that Northwind replied on Thursday.
- When: the step comes due.
- Then: the step is `dropped`, with one line saying why. No draft is written.

**S8. The run tries to write elsewhere.**
- When: the woken run tries to write `notes.md`, a file outside the project, a symlinked draft, or `../x`.
- Then: each write is refused and recorded as a blocked action. The draft file is unchanged.

**S9. The person edited the draft.**
- Given: the person changed `drafts/n12.md` after the last woken run.
- When: a later step on `n12` comes due.
- Then: the write is refused, and the card says "You edited the draft; Writer left it alone."

**S10. A step on Gemini, or in a folder that said "Only when I'm here".**
- Given: the step comes due.
- Then: nothing runs. The Scheduled row reads "Due · waits for you to open <Role>", and the badge tooltip reads "Due: <what>. Open the chat to run it."
- When: the person opens that role's chat and sends a message.
- Then: the turn begins with "This was due on Friday: <what>."

**S11. Ritemark was closed when the step came due.**
- When: Ritemark starts after the due time.
- Then: the step runs once, marked `late`. Restarting again doesn't run it a second time.

**S12. The caps.**
- Given: four of the Writer's steps come due on one day.
- Then: three run, and the fourth waits until the next day and its row says so.
- Given: across the project, the eleventh due step on one day.
- Then: it waits in the same way.

## Writes first (R7, R8)

**S13. Several things fold into one message.**
- Given: on one day the Writer has a draft ready, one dropped step and one ask.
- Then: the Writer's conversation gets one message with three lines. The face shows the red badge, and opening the chat clears it.

**S14. Only one message a day.**
- Given: a second draft lands later the same day.
- Then: no second message is written. The badge stays until the chat is opened.

**S15. Writes first is off.**
- Given: `writesFirst: false` in `role.md`.
- Then: the step still runs and the draft still lands in Waiting for you, but no message is written. The badge shows.
- And: saving the role keeps the field and any unknown fields.

## Scheduled (R9)

**S16. The Toolbox lists open steps.**
- Then: open steps show above the run history, each with the role's face, the time and the sentence.
- When: the person presses Run now.
- Then: the step runs within the caps.
- When: the person presses Drop.
- Then: the step is `dropped`, and its row goes away.

**S17. The line below a signed card.**
- Given: card `n12` is signed and the Writer has a step open on it.
- Then: one line below the card shows the step.
