# Sprint 186 Spec: Roles, first slice

## Purpose

Agents start from zero every time. A role is who does the work: it has a name, a face, whom it serves, an AI it runs on, and notes it reads before it starts. This slice lets a person make a role from a starter, give it a card, and see it work, with the project's skills reaching all four AIs. Words: a role is who, a skill is how, a connector is what it can reach, an AI is what it runs on.

## Principles

- Roles, notes and skills live in the person's folder (`.agents/`), not in one AI company. This is the bet "Any agent, your memory".
- Every runtime implements `AgentRuntime`; approvals go through the unified approval gate; Ritemark's tools come only from `src/runtime/ritemarkTools.ts` through `RitemarkToolsInjector`; model IDs come only from `src/ai/modelConfig.ts` and the model catalog.
- "Never" is an instruction to the AI, not a lock. The approval mode still decides what runs, and the form says so.
- "Starts with skills" points the AI at skills first and cannot restrict, since Codex, OpenCode and agy read all of `.agents/skills`.
- A face never appears without its name nearby.
- Nothing is stubbed and nothing existing is disabled. No new feature flag (all features on by default).
- Nothing goes out of the folder: no role, note or face is uploaded.

## Entry gate (recorded results, not requirements)

| ID | Check | Pass means | Gates |
| --- | --- | --- | --- |
| G1 | Live probe-skill run in each AI | A skill placed in `.agents/skills` is used by Claude (after the fix), ChatGPT (Codex), OpenCode and Gemini (agy); recorded with versions | PR 2 onward |
| G2 | How Claude gets the folder | One of the options in technical-plan.md works live, on the shipped SDK, without a shell release | PR 1 merge |

Results go into `research/live-checks.md`, dated, with the AI versions.

## Requirements

### R1: A role is a file in the folder
As a person, I want my roles kept in my folder, so they stay mine.

Acceptance criteria:
- A role is `.agents/roles/<name>/role.md` and `.agents/roles/<name>/notes.md`. `<name>` is lowercase letters, digits and hyphens, made from the display name; it is never a path (no `/`, `\`, `..`, no leading dot); two roles cannot share a name.
- `role.md` frontmatter: `name`, `serves`, `runsOn` (`runtime`, optional `model`; empty means the chat's current AI), `startsWithSkills` (a list), `never` (text), `getsWorkFrom`, `signedBy` (both "you" on day one, kept as two fields), and a `face` (the id of a bundled face). The body is the role's instructions in Markdown.
- `notes.md` is dated lines, one per line, newest at the end; a missing file is an empty memory.
- A file the person edits by hand is read as written; an unknown field is kept when Ritemark saves; a broken file is shown as a role with a plain note ("can't read this role file"), never silently dropped and never deleted.
- Reading and writing go only through paths inside the project's `.agents/roles/`.

### R2: Make a role from a starter
As a person, I want to start from Writer, Researcher or Checker, so I do not face a blank form.

Acceptance criteria:
- The + in the rail offers Add to team: Writer, Researcher, Checker (each with a face), Blank role, and "Chat without a role".
- A sheet shows the fields of R1: Name, Serves, Runs on (an AI and optionally a model; empty = the chat's AI), Starts with skills, Never (with the line "Ritemark tells the AI this; your approval setting still decides what runs."), and one row for who gives it work and signs it, reading "You". Cancel is a text button on the left.
- The starters ship as code constants (a name, instructions, a face, starting skills), not as files to install.
- Make saves the files. The person can pick another face from the bundled set.

### R3: A role turn reads its role and notes first
As a person, I want a role to remember, so I do not repeat myself.

Acceptance criteria:
- A turn run as a role puts `role.md` and `notes.md` first in what the AI is given, on the role's Runs on AI (or the chat's current AI when empty), with `startsWithSkills` named as where to begin.
- The turn's steps show "read its notes" (with the notes count) and which skill it used, where the runtime reports it.
- The role's instructions, "Never" and notes are sent once per session as first-turn context, and again if the role file changed since.
- Notes are never written by Ritemark in 186 (proposals after signing are 2.7); the person may edit `notes.md` by hand.
- Works the same on Claude, ChatGPT, OpenCode and Gemini.

### R4: Never is an instruction
Acceptance criteria:
- The form and the card say that Never is told to the AI and does not lock anything.
- The approval mode and the path gate decide what runs, exactly as before.

### R5: The project's skills reach all four AIs
As a person, I want a skill in `.agents/skills` to work whatever AI I use.

Acceptance criteria:
- Codex, OpenCode and Gemini read `.agents/skills` themselves (spike, 8 December). Claude reads only `.claude/skills` and `~/.claude/skills`, so Ritemark passes the folder to Claude by the option that G2 proves.
- The person's own `.claude/skills` and `~/.claude/skills` keep working for Claude.
- The folder is not created by Ritemark in a project that has none.

### R6: The team on top of the right rail
Acceptance criteria:
- The Team section sits at the top of the AI sidebar: each role's face; a green dot while a turn runs; a red badge while an approval card is open for that role (only that in 186); a ring on the face of the current chat.
- Every face has its name beside it or in a tooltip that says name and status in words ("Writer · waiting for your yes").
- Below the faces: the small +, then plain chats and the history, as today.
- With no roles, the section shows the + and beside it a faded Writer face whose tooltip reads "Add Writer" (the Experience lead, 9 December 2026: a first message is what brings people back). One click writes the Writer starter to the folder (only then) and opens its conversation with "Draft … from this folder in my voice" already typed in the box; nothing is sent until the person presses Send.
- Colour is never the only signal: the badge and dot also have a word in the tooltip.
- Clicking a face opens that role's latest conversation (a new one if it has none). Each role keeps its own past conversations in the history, marked with its face.
- A face's right-click menu has Edit role (opens the sheet), New conversation with <name>, and Remove from team. Remove asks first and moves the role's folder to the system trash, never a hard delete.
- After 6 faces the section scrolls inside itself; the + and the plain chats always stay in view.

### R7: The conversation head and the role's card
Acceptance criteria:
- A role conversation's head shows face, name and "AI · model · serves whom".
- A new role conversation opens with the role's card: serves, notes count and last note date, starting skills. The AI and the face are changed in the card.
- The chat's model menu leaves a role's conversation; the AI is changed only in the card.
- Clicking the face or the name in the head opens the card. The card also has New conversation with <name>.
- A chat without a role looks and works as today.

### R8: Give to, and @Writer in chat
Acceptance criteria:
- The task card's Give to lists roles first, then "An AI, no role". A card given to a role runs that role (R3) and shows it as the card's actor with its face and name.
- @ in the chat composer lists roles, then AIs; @Writer runs the turn as that role.
- Roles in the comment @ only if 2.6's comment @gemini path is in main when 186 starts; otherwise 2.7.
- A role whose Runs on AI is not set up (not installed, not signed in) says so with the existing next step; it never falls back to another AI silently.

### R9: The / list and what each AI can use
Acceptance criteria:
- The / list in the composer shows this chat's skills and connectors, each with where it comes from (Ritemark, this project, the AI's own).
- Settings › AI gets a Reach table, cheap part only: Ritemark's own tools; the project's skills for every AI; Claude's own from its start (`system/init`) message; OpenCode's and Gemini's commands from `available_commands_update`. Gemini and agy are one column (Ritemark's Gemini runs `agy acp`): it lists the commands agy sends, with "Manage in Gemini ↗" beside the list for what Ritemark can't read. The Codex column says "Manage in ChatGPT ↗" with no list. (Corrected 9 December 2026 by the Development manager's answer in Sprint 186 PR 5 planning: "Gemini and agy are one column … Codex gets only 'Manage in ChatGPT ↗'"; the earlier line named an agy column with no list, which contradicted the ACP source above.)
- Claude's own agents and commands move to Settings › AI as "Each AI's own"; nothing is removed.
- Ritemark reads and shows; it never signs in to anyone's connectors.

### R10: Faces are bundled
Acceptance criteria:
- Notionists line drawings (Zoish, CC0) ship as SVGs inside the webview bundle; no request to DiceBear or any server at run time.
- Each starter has one face; the person may pick another from the bundled set. The licence line is in the third-party notices.

### R11: Documents hides `.agents/`
Acceptance criteria:
- The Documents place does not list `.agents/` (roles, notes, skills show only in their own places). The folder is not deleted or moved.

## Not in this sprint

See sprint-plan.md "Out (2.7)".
