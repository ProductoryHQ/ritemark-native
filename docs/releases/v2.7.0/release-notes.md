# Ritemark 2.7.0

You can now write to your roles from your phone, and your roles can write to each other.

Your roles start working on their own. A role answers you on Telegram while your computer is open, comes back to a task when it said it would, and hands work to another role. Each one still works on the AI you chose for it, and nothing goes out or gets deleted without you.

## Your roles work together

- **Write to a role from your phone.** Each role can be a contact in your Telegram. Scan a QR code in Ritemark, then write to the role. It answers while your computer is open. You turn this on for each project, and its messages pass through Telegram.
- **Talk instead of typing.** Send a role a voice note from your phone. It becomes a note in your folder, written out by your computer.
- **Say yes from your phone.** When a role asks you something, answer "yes" and it goes on. It never sends anything else out and never deletes.
- **Sign a role's draft.** Approve a role's draft on your phone or at the computer, and it shows **Signed by you**. If the text changes later, it says so.
- **Let roles write to each other, on any AI.** A Writer on Claude can ask a Checker on ChatGPT or OpenCode to check a draft, and the answer comes back in the Writer's chat. Roles only draft in your folder. They never send anything out of it or delete anything.
- **See every conversation between roles.** Project home's **Between roles** lists each one. Open it to read every message, or press **Stop** to end it. A conversation also stops by itself after 6 messages and waits for you.
- **Choose how a role takes messages.** On a role's card, **Messages from other roles** has **Answer on its own**, **Wait for me** or **Off**. A role on Gemini waits for you.
- **A role comes back to your work by itself.** Ask a role to follow up tomorrow, and it books the time. When it comes back, it reads the card again and writes a draft in your folder.
- **A role can write to you first.** When a role has something for you, Home shows "Writer wrote to you", with the role's face. Each role does this at most once a day, and the switch is on its card.
- **See what your roles will do next.** The Toolbox lists each booked step under Scheduled. Open the card, run the step now or drop it.
- **Decide whether roles work while you're away.** The first time, the Toolbox asks, with **Allow** and **Pause**.

## Your first message

- **Type your first message before you sign in.** With no AI signed in, **Sign in and send** connects ChatGPT and sends your message. Any ChatGPT plan works, free included.
- **Keep going when Claude's limit runs out.** Choose **Continue with ChatGPT**, sign in, and your message goes to ChatGPT.
- **Tell us what happened in one press.** After a usage limit, the feedback form already says what happened. Add more if you like.

## Smaller changes

- **See what each AI can use.** **Settings › AI accounts** shows one table of what Claude, ChatGPT, Gemini and OpenCode can each reach: Ritemark's own tools, your project's skills and each AI's own connectors.
- **Search skips files kept only online.** Advanced search no longer downloads files you keep only in iCloud Drive or OneDrive. It says how many it skipped, with **Download and search**.
- **See who answered you.** When a role answers a comment, Home says "Checker replied in Handover proposal", with the role's face.
- **Use Gemini installed with Homebrew.** Ritemark finds it and checks Google's signature. Before this, it said Gemini wasn't installed.
- **Read why an AI stopped.** When an AI provider's quota runs out, OpenCode's chat says so, instead of "did not respond".
- **Newer bundled AIs.** Claude Code and ChatGPT's agent are updated to newer versions.

## Fixes

- **Windows: AIs start when your user folder has a space.** ChatGPT and Claude, and Claude's sign-in and sign-out, used to fail for a folder such as "Ann Lee".
- **Windows: Claude's sign-in starts.** Before this, it could fail to start at all.
- **See the true sign-in state.** Settings shows Claude as signed in only when it is, also with a saved key and on Windows.
- **Read a narrow window whole.** Settings no longer puts **Sign in** on top of its text, and **Save** lines up with the fields in every dialog.
- **See menus and switches in Dark.** Menus and pickers have a clear edge, and an off switch shows its knob.
- **Find Transcribe's icon in More.** Every place in the More menu has its icon, and the names line up.
- **No "Agents" for a moment after updating.** The first window after an update from 2.5 shows Toolbox at once.
- **See a new skill in a role's open sheet.** You no longer have to close and reopen the sheet.
- **Gemini restarts quietly.** The chat no longer says "Continuing with Gemini" when nothing changed. When Gemini can't see the earlier messages, the chat says so.
- **A step you said no to isn't counted as done.** A turn that ends after your no shows no empty "Done".

## Known changes

- **A flow's ChatGPT step doesn't give itself more access.** If ChatGPT asks for more in a flow, such as the internet or files outside the project, the step stops and says so. The chat already worked this way.
- **Gemini's roles wait for you.** Gemini can't run on its own yet, so its booked steps and messages wait until you open the role.

## Updating from 2.6

- **On a Mac,** choose **Download Installer** when Ritemark offers the update. Open the download and drag Ritemark to Applications.
- **On Windows,** choose **Download Installer** if you installed from a download. If you installed from the Microsoft Store, update there.
- Your project files, chats, roles and settings stay in place.
