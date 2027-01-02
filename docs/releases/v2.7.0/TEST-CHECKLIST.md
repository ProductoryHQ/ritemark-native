# Ritemark 2.7.0 Test Checklist

- **Fresh** rows run in a test instance with its own throwaway folders and AI homes. Follow [2.2's How to start](../v2.2.0/TEST-CHECKLIST.md#how-to-start).
- **Jarmo** rows need his own account, phone, microphone or trackpad. The Development manager runs everything else.
- **Live** rows need a real AI turn. They wait for Jarmo's choice: his own sign-ins in the test profile, or topped-up test keys.
- Tick a row only when it passes. Record the issue number for a failure, or the reason a row stayed unticked.

## Write to a role from your phone (Sprint 195)

1. [ ] **The build carries Telegram's app identity.** `scripts/check-telegram-app-build.mjs` passes on the candidate, and the role card offers the phone setup. Without the identity, the setup would be hidden. <sub>#1379</sub> <sub>RC2: the identity check passes on the Apple Silicon build (31 Dec); the role card offers **On your phone · Set up** on Windows (2 Jan, looked at only). Open: the card on the Mac.</sub>
2. [ ] **Set up from the QR code.** On a role's card, turn on the phone for this project. The screen says plainly that messages pass through Telegram. Scan the QR code with Telegram on the phone, and the role becomes a contact. **Jarmo**
3. [ ] **Write and get an answer.** Message the role from the phone while the computer is open. It answers from its notes and the folder, and both messages show "from your phone" in its chat on the computer. **Jarmo, Live**
4. [ ] **A voice note becomes a note.** Send a voice note. It's saved as a note in the folder, written out by the computer, and the audio isn't kept. **Jarmo**
5. [ ] **Yes from the phone.** When the role asks something, answer "jah" or "yes", or press a button. The card's question is answered. Approve on a role's draft signs it, and the chip reads **Signed by you**. Edit the draft at the computer, and the chip reads "changed since". **Jarmo**
6. [ ] **Nothing else goes out.** A phone message that asks the role to send an e-mail or delete a file is refused. **Jarmo, Live**

## Roles work together (Sprints 193 and 194)

7. [ ] **A role writes to a role on another AI.** A Writer on Claude asks a Checker on ChatGPT (and then on OpenCode) to check a draft. The answer comes back in the Writer's chat. If this fails, the release notes drop the AI names (pencil line). **Live** <sub>Sprint 193</sub> <sub>Windows RC2 (2 Jan): Claude to Claude passes with a real AI. Writer (Opus 5.5) asked Checker (Sonnet 5.5); after **Allow**, Checker woke by itself and its answer came into Writer's chat in about 45 s. Open: ChatGPT and OpenCode.</sub>
8. [ ] **Between roles.** Project home's **Between roles** lists the thread. **Stop** ends it, and a thread stops by itself after 6 messages and waits. <sub>Windows RC2 (2 Jan): looked at only. Open: **Stop** and the 6-message limit.</sub>
9. [ ] **Messages from other roles.** On the card: **Answer on its own**, **Wait for me**, **Off**. With **Off**, the tool refuses. With **Wait for me**, nothing wakes. A Gemini role waits. <sub>Windows RC2 (2 Jan): the three choices show in Edit role. Open: what each one does.</sub>
10. [ ] **A role comes back by itself.** Ask a role to follow up in a few minutes. It books the step, the Toolbox lists it under Scheduled, and when it comes back it writes only into the card's draft. **Live** <sub>Sprint 194</sub>
11. [ ] **A role writes first, once a day.** Home shows "Writer wrote to you" with its face, and the switch on the card stops it. **Live**
12. [ ] **First-time consent.** The Toolbox asks once, with **Allow** and **Pause**. With **Pause**, nothing runs while Ritemark is in the background. <sub>Windows RC2 (2 Jan): the question came and **Allow** let Checker wake on its own. Open: **Pause**.</sub>

## The first message and the usage limit (Sprint 196, #1373)

13. [ ] **Sign in and send.** On a fresh profile with no AI signed in, type a message: Send reads **Sign in and send**, ChatGPT's sign-in opens, and the message goes out after sign-in. **Fresh, Jarmo** <sub>Windows RC2 (2 Jan): the button reads **Sign in and send**. Open: the sign-in and the message going out.</sub>
14. [ ] **Continue with ChatGPT at Claude's limit.** The card reads "It can answer again at {time}. To keep going now, sign in to ChatGPT…". **Continue with ChatGPT** shows "Waiting for ChatGPT…", and the message box shows its own sign-in state with one Stop. After sign-in, the same message goes to ChatGPT. After Stop, the chat is back on Claude, the message stays, and the card says "ChatGPT sign-in didn't finish." (Seeded limit; the real limit is Live.) <sub>#1373, #1423</sub>
15. [ ] **The pre-filled feedback form.** "Tell us about this" on that card opens Send feedback with "I hit Claude's usage limit." and the cursor on the next line.

## Sign-in truth (Sprint 198 PR 8)

16. [ ] **Claude with Jarmo's real Anthropic key on a fresh profile.** Settings shows the key's state truly. A whitespace-only key counts as no key. **Fresh, Jarmo** <sub>#541</sub>
17. [x] **Windows, signed in and signed out.** Claude's row matches the real sign-in on Windows, with and without `.credentials.json`. **Jarmo, Gate 2** <sub>#703</sub> <sub>Windows RC2 (2 Jan): signed out, the row offers **Sign in**; signed in, it reads "Signed in with your Claude account · Ready".</sub>
18. [ ] **Windows with a space in the user folder.** ChatGPT and Claude start, and Claude's sign-in and sign-out run, for a folder such as "Ann Lee". **Gate 2** <sub>#1346</sub> <sub>Windows RC2 (2 Jan), stand-in only: with the home variables set to a folder "Ann Lee", both start and read their sign-in state. Open: a real Windows user with a space, and Claude's sign-in and sign-out.</sub>

## Search, Gemini and the rest of Sprint 198

19. [ ] **Online-only files on the Mac.** In an iCloud Drive folder with online-only files, Advanced search says "N files are online-only and weren't searched", and **Download and search** works. **Fresh** <sub>#1285</sub>
20. [x] **Online-only files on Windows.** The same in a OneDrive folder. **Gate 2** <sub>#1285</sub> <sub>Windows RC2 (2 Jan), OneDrive: opening the project downloaded nothing; search named 3 online-only files; **Download and search** found the word in both files that have it.</sub>
21. [ ] **Gemini installed with Homebrew** is found and its signature checked. On a Mac without it, **Get Google's agent** still works. <sub>#1288</sub>
22. [ ] **Gemini's wrong messages are gone.** A failed Get says it couldn't be downloaded, with **Try again**. "Gemini can't start" offers the right button. <sub>#1389, #1391</sub>
23. [x] **What each AI can use.** Settings › AI accounts shows the table, and below 480 px it becomes one block per AI. <sub>#1241</sub> <sub>Windows RC2 (2 Jan): a table at 544 px and wider; blocks at 424 and 364 px.</sub>
24. [ ] **Home names the role and the document.** "Checker replied in Handover proposal", with the face. <sub>#1311</sub>
25. [ ] **No "Agents" after updating from 2.5.** On a copied 2.5 profile, the first window shows Toolbox at once, in the side bar, panel and AI column. <sub>#1318, #1393</sub>
26. [ ] **A tooltip leaves with the pointer.** On the MacBook's trackpad, flick the pointer out of the AI column in one jump from a button's tooltip: the tooltip closes. If it stays, the fix is the Experience lead's workbench patch (2.8). **Jarmo** <sub>#1345</sub>
27. [x] **Dark: switches and menus.** An off switch shows its knob, and menus and pickers have a clear edge. <sub>#1344, #1382</sub> <sub>Windows RC2 (2 Jan): the off switch's knob shows, and the account menu and AI picker have a light edge.</sub>
28. [ ] **The chat fixes.** A step you said no to isn't counted as done, and no empty Done follows. Gemini's restart stays quiet. A provider's used-up quota is named in OpenCode. <sub>#1321, #1322, #1323, #1418, #1424</sub>

## The updated AI programs

29. [ ] **One chat each on Claude Code 2.1.352, ChatGPT (Codex 0.179.0) and OpenCode 1.19.6.** Each has an approval card in **Asks first**, and none in **Auto**. Codex 0.176+ sends approvals to the person. **Live** <sub>#1384</sub> <sub>Windows RC2 (2 Jan), Claude only: a card in **Asks first** (Reject made no file), none in **Auto**. Open: ChatGPT and OpenCode.</sub>
30. [ ] **Claude's background checks** (Sprint 128 probes) don't slow the first window.

## The base window against the baseline (every shell release)

31. [x] Installed candidate, isolated launch: own `--user-data-dir`, `--extensions-dir` and `--shared-data-dir`, and `RITEMARK_BUILD_CHANNEL=test`. Run `frame-screenshots.mjs --compare docs/development/frame-baseline --release docs/development/frame-baseline/release` and `frame-geometry.mjs`. Every JOINS line must be ok. The More menu and the new tab scenes changed by design in 2.7 (#1390): retake the baseline from this RC. <sub>RC2 (31 Dec): 32 scenes vs RC1 at most 0.2%, JOINS 34/34, geometry 34 pass 0 fail; More's release images retaken from RC2.</sub>
32. [x] First-frame check (`project-check.mjs --first-frame`) for new-profile, new-project, switch, relaunch and relaunch --ai-closed. <sub>RC2 (31 Dec): all six runs PASS (new-project twice), no box moved.</sub>

## Every control's states (every shell release)

33. [x] `control-states.mjs --compare docs/development/control-baseline` with `RITEMARK_CONTROL_CATALOGUE=1`, on the Mac mini. At 1× it compares with `control-baseline/1x/` (#1421). The Switch's Dark off states changed by design (#1344). <sub>RC2 (31 Dec), 1×: 2 of 532 differ at 0.03% (the icon-only narrow button, anti-aliasing at two corners, looked at); 42 states have no approved image yet; Switch off states match.</sub>
