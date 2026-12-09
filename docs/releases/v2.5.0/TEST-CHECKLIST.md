# Ritemark 2.5.0 Test Checklist

- **Fresh** rows run in a test instance with its own throwaway folders and AI homes. Follow [2.2's How to start](../v2.2.0/TEST-CHECKLIST.md#how-to-start).
- **Jarmo** rows need his own account, microphone or voice; everything else is run by the Development manager.
- Tick a row only when it passes. Record the issue number for a failure or the reason a row stayed unticked.

## Gemini

1. [ ] **Get Google's agent and sign in.** On a fresh profile, AI accounts → Gemini → **Get Google's agent**: "Getting Google's agent…", then Not signed in. **Sign in** shows the notice first; **Not now** opens nothing; **Sign in with Google** opens the browser, and the row reads Ready with the plan. **Fresh, Jarmo** <sub>#1163</sub>
2. [ ] **A chat on Gemini 4 Neon.** The model menu's Gemini group lists Neon, Carbon and Hydrogen. Pick Neon and ask a question: the answer streams, the disclosure reads "Gemini · Google · Gemini 4 Neon", and the status bar counts Gemini. **Jarmo**
3. [ ] **Gemini asks before it changes things.** In that chat, ask for an edit inside the project: the approval card shows the change. Ask it to run a command: the card shows the command and its folder. Ask it to write outside the project: refused. **Jarmo**
3b. [ ] **Approve brings the answer** (RC3). In Asks first, ask Gemini to list a folder and press **Approve**: the listing comes back and the chat finishes. **Reject** on another command: Gemini says so and stops waiting. **Jarmo** <sub>#1227</sub>
3a. [ ] **Auto runs without asking** (RC3). In Auto, Gemini runs a command with no approval card; in Asks first it asks; a write outside the project is still refused; the card names the real mode, never a fixed "Manual mode". **Jarmo** <sub>#1225</sub>
4. [ ] **A second window agrees.** A second window shows the same sign-in state; **Check again** and the Details sheet work. **Jarmo**
5. [ ] **Sign-out.** Warn first: Google's agent shares its sign-in with Google's Antigravity app, so this signs Jarmo out there too. Only with his yes. **Jarmo**
6. [ ] **Windows x64 and macOS x64.** Get Google's agent (download, hash and signature check) and one chat. **Jarmo, Gate 2**
7. [ ] **Not tested, by decision:** Workspace accounts (2.5 makes no Workspace claim); quota and region failures (can't be provoked on Jarmo's account; PR 5's tests replay Google's texts).

## Voice in the prompt box

8. [ ] **English, Estonian, a one-sentence Estonian prompt, and mixed Estonian and English,** spoken into the prompt box with the real microphone. The words land at the cursor and are never sent by themselves. **Jarmo** <sub>Sprint 182</sub>
9. [ ] **Hold to talk.** Hold Ctrl+Option with the box focused, speak, let go: the text appears. **Jarmo**
10. [ ] **The editor's dictation is unchanged,** with its language picker. **Jarmo**
10a. [ ] **The record bar** (RC3). While you speak, the box's bottom row shows ✕ · time · waveform · **Stop** · ↑. **Stop** leaves the words with the cursor at the end; **Send** (or Enter) sends once when the last words are in; **✕** (or Esc) takes out only what this recording added. A second recording right after ✕ starts at once. **Jarmo** <sub>#1217</sub>
10b. [ ] **Silence gives no words** (RC3). Start the mic, say one Estonian sentence, then stay silent for 20 s without stopping: nothing appears after your sentence ("Kõige? Kõige?" before). Then the same with the room's usual noise (fan, keyboard). **Jarmo** <sub>#1218</sub>

## The composer

11. [ ] **The tidier row.** The **+** attaches files; the line under the box names the chat's AI with **AI info**; at 392, 299, 266 and 240 px nothing folds into a menu. <sub>#1199</sub>
12. [ ] **Mode and thinking in words.** The mode reads Asks first / Auto / Plans first; the model menu's Thinking section changes the level, and the label reads "Sonnet 5.5 · High". <sub>#1204</sub>

## Office fixes

13. [ ] **A new document takes its title as its name.** New → Document, type a heading, close: "Untitled N" becomes the heading in Documents. Same for New → Deck with a title slide, and for a deck saved as `deck: 2`. A name you set stays. <sub>#744</sub>
14. [ ] **An Excel chart's second scale** sits on the right with its title, not over the left one. <sub>#1178</sub>
15. [ ] **A missing theme by its name.** A deck whose theme isn't here names it ("Fernhollow bank"); the Theme menu counts decks under the theme they chose. <sub>#1177</sub>
16. [ ] **Starting points wrap** onto a second line, never cut with "…". <sub>#1190</sub>
17. [ ] **Home's first card** in a new project says what the AI will do ("Claude can sum up this folder…"), and the empty chat offers it first. **Fresh** <sub>Sprint 183 PR 8</sub>

## AI readiness and the updated AI programs

18. [ ] **A refused key says so.** With a bad Claude key: the status bar reads "Claude: check API key" and its click opens AI Settings. ChatGPT on a refused Codex key: the card "OpenAI didn't accept the API key" with **Sign in to ChatGPT**. <sub>#746</sub>
19. [ ] **One chat each on Claude Code 2.1.337, ChatGPT (Codex 0.174.0) and OpenCode 1.19.6,** with an approval card in each. **Jarmo** <sub>#1203</sub>

## The base window against the baseline (every shell release)

20. [ ] Installed candidate, isolated launch (own `--user-data-dir`, `--extensions-dir`, `--shared-data-dir`, `RITEMARK_BUILD_CHANNEL=test`): `frame-screenshots.mjs --compare docs/development/frame-baseline --release docs/development/frame-baseline/release` and `frame-geometry.mjs`. Every JOINS line ok; any scene over 0.5% fixed or approved by Jarmo.
21. [ ] First-frame check (`project-check.mjs --first-frame`) for new-profile, new-project, switch, relaunch and relaunch --ai-closed.

## Every control's states (every shell release)

22. [ ] `control-states.mjs --compare docs/development/control-baseline` with `RITEMARK_CONTROL_CATALOGUE=1`. The composer's controls changed in 2.5 (#1199, and #1204 if in): each differing state needs the Experience lead's approved image and Jarmo's ok before Gate 1.
