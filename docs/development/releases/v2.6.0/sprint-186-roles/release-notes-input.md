# Sprint 186: input for the 2.6.0 release notes

For the `release-notes` skill. This is the Agents team's input; the release manager and the product marketer write the notes.

## What people can now do

- Add a teammate to your project: Writer, Researcher or Checker, or a blank role. Each role has a face, a name and the AI it works on, and sits on top of the right side bar.
- Give a task card to a role, write @Writer in a chat, or @writer in a comment. The role does the work in its own chat, on its own AI.
- A role reads its own notes before it starts, and you see that as a step. Its instructions and notes are plain files in your folder (`.agents/roles/`), which you can open and edit.
- See what each AI can use, in Settings › AI accounts: Ritemark's tools, your project's skills and the AI's own tools, read from your last chat with it.
- The / list in a chat shows where each command comes from: Ritemark, this project or the AI itself.
- Your project's skills in `.agents/skills` now reach Claude too, as they already reached ChatGPT, OpenCode and Gemini.

## What moved

- Claude's agents and commands are in Settings › AI accounts, under "Each AI's own", with every action they had (open, start a chat, duplicate, move, reveal, move to trash).
- The left place is called Toolbox: skills, instructions, scheduled runs and flows. A new agent or command made there opens in Settings.

## Not in this release

Roles writing first, project connectors, and the full ChatGPT and Gemini columns come in 2.7.
