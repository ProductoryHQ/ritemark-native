# Sprint 198 · lines for the 2.7 release notes

Draft by the Development manager, 18 December 2026, written by the `release-notes` skill. The release's notes writer picks from these. Each line answers "what can I do now?".

## Smaller changes

- **Keep going when Claude's limit runs out.** Choose **Continue with ChatGPT**, sign in, and your message goes to ChatGPT. Any ChatGPT plan works, free included.
- **Feedback after a limit takes one press.** The form already says what happened; add more if you like.
- **See what each AI can use.** Settings › AI accounts shows one table with what Claude, ChatGPT, Gemini and OpenCode can each reach: Ritemark's own tools, your project's skills and each AI's own connectors. Each AI still manages its own.
- **Waiting for you names who answered.** When a role answers a comment, Home says "Checker replied in Handover proposal", with the role's face.
- **Gemini installed with Homebrew works.** Ritemark finds it and checks Google's signature. Before this, it said Gemini wasn't installed.
- **The bundled AIs are up to date.** Claude Code and ChatGPT's agent are their newest versions.

## Fixes

- **Windows: AIs start when your user folder has a space in its name.** ChatGPT and Claude, and Claude's sign-in and sign-out, used to fail for a folder such as "Ann Lee".
- **Windows: Claude's sign-in starts.** Before this, it could fail to start at all.
- **Narrow windows read whole.** Settings no longer puts Sign in on top of its text, and Save lines up with the fields in every dialog.
- **Menus in Dark have a clear edge.** Menus and pickers no longer blend into the panel under them.
- **Transcribe has its icon in More.** Every place in the More menu has its icon, and the names line up.
- **No "Agents" for a moment after updating.** The first window after an update from 2.5 shows Toolbox at once.
- **A skill you add shows in a role's open sheet.** You no longer have to close and reopen the sheet.

## Known changes

- **A flow's ChatGPT step doesn't give itself more access.** If ChatGPT asks for extra access in a flow, such as the internet or files outside the project, the step now stops and says so. The chat already worked this way.
