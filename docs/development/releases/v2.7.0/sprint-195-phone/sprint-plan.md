# Sprint 195 · Write to your role from your phone

**Drafted 18 December 2026 by the Development manager (Team A).** The 2.7 release plan is approved by Jarmo ("jah kinnitan", 16 December), and this sprint is in it, so the Development manager approves and starts it (cross-repo rule 7). Nothing here changes the release plan's scope.<br>
**Release:** v2.7.0. It runs beside Sprint 197's 2.7 part, after Sprint 196 (release plan, Order 2).<br>
**Issues:** opened with the sprint, one per PR below.<br>
**Branch:** `plan-195-telegram` for this plan; code on `sprint-195-phone`, with each PR on its own branch off `main` named `sprint-195-phone-prN`.<br>
**Tier:**
- PRs 1–4 are extension-tier.
- PR 5 is shell-tier, because it puts Ritemark's Telegram app identity into the build scripts. It ships with 2.7's shell release, which Sprint 198 already makes one.

## Goal

A role is a contact in the person's Telegram, set up from a QR code in Ritemark.
- **Answers:** you write to it, and it answers from its own notes and the folder while your computer is open.
- **Voice notes:** a voice note becomes a note in the folder.
- **Your yes:** a one-word yes answers what the role asked you.
- **What it never does:** it never sends anything else out and never deletes.

Ritemark runs no server.

## Ink sources

- **Jarmo's ask** (16 December): "ma tahan telefonist kirjutada oma rollile, kes saab sõnumi kohe kui arvuti lahti on". To the sketch he said: "täpselt nii kasutaja tahaks" (ritemark-dev `decisions/log.md`, 2026-12-16).
- **The release plan's row for Sprint 195 and its Decision 1** (`docs/development/releases/v2.7.0/release-plan.md`, lines 44 and 69–75):
  - Telegram first.
  - QR log-in, then Ritemark drives @BotFather, then signs out at once and keeps nothing from that session.
  - No server of ours. Off until the person turns it on for a folder.
  - The screen says plainly that answers pass through Telegram.
  - It works on every AI that has an unattended run.
  - Team A builds; the Agents team reviews how it uses roles.
- **The design:** the Experience lead, ritemark-dev `product/design/experience/experiences/phone/README.md` (ea4d22b). The flow's 11 steps and the section "For the Development manager".
- **Jarmo's choices on the design page** (artifact "Your team, from your phone and to each other", `answers` collection, 16 December 18:24–18:25 EET):
  - `contact: per-role`: **one Telegram contact per role**, so one bot per role.
  - `yes: sign`: **a yes from the phone signs in the folder only.** Nothing is sent on.
- **The terms check** (Decision 1's "check first"): done 16 December. The result is "go, with conditions", and every condition is built in below:
  - No Telegram term forbids driving BotFather from a user session.
  - Telegram itself offers `bots.createBot` to user sessions.
  - Duties: our own api_id; consent before the session acts; say that Ritemark uses the Telegram API; no Telegram name or logo; the bot's privacy policy; the bot token encrypted at rest; `auth.logOut`.
  - The research note is in this folder: `research/telegram-route.md`, copied from the Development manager's notes of 16 December.
- **Ritemark's Telegram app** was registered by Jarmo at my.telegram.org on 17 December.
  - The api_id and api_hash are in his Passwords app. The api_hash never goes into chat, mail or a file in a repo.
  - It reaches the build only through the Keychain and CI secrets (PR 5).

## What exists today

Paths are under `extensions/ritemark/`, on `main` at f8679216c.

**Roles.**
- **The files:** a role is `.agents/roles/<id>/role.md` (frontmatter and instructions) plus `notes.md` (`src/roles/roleFiles.ts:4-5`, `:25`). Its fields are at `:42`.
- **Reading and context:** `readRole` is at `:205`, `listRoles` at `:229` and `buildRoleContext` at `:394`.
- **The card:** `RoleCard` is in `webview/src/components/ai-sidebar/team/RoleCard.tsx:51`, next to `RoleSheet.tsx` and `TeamSection.tsx`.

**An unattended turn on any AI** (Sprint 194, on main).
- **The run:**
  - `runStep(workspace, step, {late}, deps)` is at `src/daemon/handlers/StepRunHandler.ts:70`.
  - It makes a fresh runtime for the role's AI in ask mode (`:34`, `:133`), with the role's context from `roleTurnFor` (`src/roles/roleTurn.ts:25`).
  - It allows one write per turn (`src/daemon/stepWrite.ts`) and at most 15 tool turns (`src/daemon/stepRun.ts:11`).
- **The scheduler:** `StepScheduler` ticks every 30 s (`src/daemon/StepScheduler.ts:20`, `:37`). It is armed in `src/daemon/index.ts:81-87`.
- **Folder consent:**
  - The rule: `getConsentState` (`src/daemon/workspaceConsent.ts:31`).
  - The in-chat card: `askStepConsent` / `decideStepConsent` (`src/roles/stepConsent.ts:53`, `:60`), with the answers `allow` | `only-when-here`.
- **Waiting for you:** a woken step's draft and question go there (`src/roles/writesFirst.ts:56`, `:58`; Home: `src/projects/protocol.ts:78`, `:133`).

**Role-to-role inbox** (Sprint 193): **not on main yet.**
- Its plan fixes the files as `.agents/roles/<to>/inbox/<time>-<from>.md`, with frontmatter `from, to, card, thread, reply_to, hop, status` (`sprint-193-role-to-role/sprint-plan.md:73-77`).
- That plan already names the phone as "one more sender in the inbox" (`:102`).

**Secrets.** Keys go into VS Code SecretStorage, which the OS keychain or DPAPI backs (`src/settings/settingsKeys.ts:52-70`, `src/ai/apiKeyManager.ts:23`).

**Local speech-to-text.**
- **Input:** `transcribeWav(wavBuffer, options)` takes 16 kHz mono 16-bit WAV (`src/voiceDictation/whisperCpp.ts:354-358`).
- **Files:** the Transcribe path's `prepareAudio` (`src/speech/audioPrep.ts:96`) takes `.ogg`.
  - Only m4a and aac are converted, with macOS `afconvert`.
  - `.ogg` goes to whisper-cli as is (`src/speech/engines/whisperLocalEngine.ts:31`).
  - No ffmpeg, by choice (`audioPrep.ts:21`).
- **Not verified:** whether whisper-cli reads OGG **Opus**, which is what Telegram voice notes are.

**Signing:**
- Nothing marks a document as signed today.
- Roles carry `signedBy` (`roleFiles.ts:54`, default `you`).

**QR codes:** `qrcode-generator` 2.0.4 is in the webview (`webview/package.json:66`, used in `webview/src/components/decks/present/pageCode.ts:17`).

**The bundle:**
- The extension host is one esbuild bundle. Its `external` list is at `esbuild.config.mjs:30`.
- The Google OAuth client is built in from environment variables, and a release compile refuses to build without it (`esbuild.config.mjs:46-59`, `scripts/google-oauth-release-env.sh`). PR 5 copies that pattern.

## How it works

1. **Setup, per role** (the role card's new row "On your phone · Text Writer from Telegram · Set up"):
   1. A consent screen says exactly what happens next:
      - "Ritemark signs in to your Telegram once, asks @BotFather to make Writer's contact, sets it to answer only you, and signs out. Ritemark uses the Telegram API. Messages you exchange with Writer pass through Telegram. Writer answers while this computer is open; messages wait up to a day."
      - It also says that Telegram will show a "new login" notice.
   2. Ritemark shows Telegram's own log-in QR (`auth.exportLoginToken`), with the menu path Settings › Devices › Link Desktop Device. A person with a Telegram cloud password types it here. Next to the QR is the other way: **Paste a key instead**.
   3. In that one session Ritemark:
      1. sends @BotFather `/newbot`, the name ("Writer") and a free username (`<Role><4 random>_bot`);
      2. reads the token from BotFather's reply, and checks it with `getMe`;
      3. sets the bot's description: "Writer, a role in your Ritemark folder <folder>. Answers while your computer is open."
      4. turns groups off (`setMySettings`, `can_join_groups=false`).
   4. It records the person's Telegram user ID as the owner, then calls `auth.logOut`.
      - The session lives only in memory and is never written to disk.
      - The token goes into SecretStorage (one key per folder and role). The owner ID goes there too.
   5. Writer says hello on the phone: the first message from the design (step 4), with its one promise.
2. **The paste-a-key path:** BotFather by hand, with three short steps on screen, then the pasted token. Ritemark asks the person to send the bot one message, and takes the owner from that first message. The rest is the same.
   - It is the way for anyone who won't type their cloud password, and the way back if BotFather changes its words.
   - It is not the default (Decision 1).
3. **Receiving:**
   - **Where it polls:** while Ritemark is open, one place on the computer long-polls `getUpdates` for each enabled bot. That place is the daemon, beside `StepScheduler`.
   - **Several windows:** they share one lock per bot, so one window polls.
   - **Another computer:**
     - If a second computer already polls the same bot, Telegram answers 409.
     - Ritemark then pauses that bot and says on the card: "Writer answers from another computer."
   - **What is dropped:** every update whose `from.id` is not the owner's, and every update from a group.
4. **What a message does:**
   - **Inbox file:** an owner's message becomes an inbox file in Sprint 193's format, `from: phone`. It is the person's word, unlike a message from another role.
     - A forwarded message's content (`forward_origin`) is framed as a quote, not as the person's word.
   - **The turn:** the message starts an unattended turn for that role on its own AI, through `runStep`'s path, with the same caps, ask mode and one-write rule.
     - A new consent setting is not needed, because the person turned the phone on for this folder.
     - The answer goes back with `sendMessage`. The "typing" action shows while the turn runs.
   - **A voice note:**
     - It is downloaded (`getFile`, at most 20 MB), decoded to 16 kHz WAV on the computer and typed out by `transcribeWav`.
     - The text is saved as `Notes/<Role>, <date> <time>.md` in the folder, and the role offers to use it.
     - The audio itself is not kept.
   - **A photo:** it is saved to `Pictures/<date> <time>.jpg` and handed to the turn as an attachment.
   - **Other files:** saved under `Inbox from phone/`, and the role says where.
   - **A question to you:**
     - When the role asks the person something (`ask_user`, Sprint 194), the phone message carries buttons: **Yes** and **Change something**, labelled in the person's language.
     - A button, or a one-word answer such as "jah", "yes" or "ok", answers that question.
     - "Yes" to a draft the role asked you to approve signs the draft in the folder. Nothing goes out.
5. **At the computer:**
   - Phone messages show in the role's conversation marked "from your phone", and the role's answers sit beside them.
   - The role's card shows the row's state:
     - On;
     - Answering from another computer;
     - Telegram refused the key: **Set up again**.
6. **Turning it off:**
   - The card's **Turn off** stops the polling, removes the token and the owner ID from SecretStorage, and says how to delete the bot in Telegram (`/deletebot` to @BotFather).
   - Ritemark never deletes the bot itself.

**What the phone never does:**
- It never sends anything to anyone but the owner.
- It never deletes a file.
- It never acts on a message from anyone but the owner.
- It never runs while Ritemark is closed.
- It never keeps the Telegram user session.

## The PRs, in order

**PRs 1 and 2** need no api_id and can start at once. **PR 3** needs Sprint 193's inbox files on main. **PR 4** needs PR 1 and PR 5's values on this computer for its live check.

### PR 1 · The library and the voice note, proven in the bundle

- **The library:**
  - Add `@mtcute/core` with memory storage only. Its crypto comes from `@mtcute/wasm`; that `.wasm` is a runtime asset, so it is on the `external` list or loaded from the extension folder with no `__dirname` math.
  - Never `@mtcute/node`: it pulls in `better-sqlite3`, a native addon.
  - Measure the size it adds to `out/extension.js`. If it adds more than 2 MB, take GramJS (`telegram`) instead, under the same rules (memory session, and check its native addons `bufferutil` and `utf-8-validate`). Write down the choice and its reason.
- **The voice note:**
  - Decide how an OGG/Opus voice note becomes 16 kHz WAV on Mac and Windows with no ffmpeg.
  - First try whisper-cli's own reader. If that fails, use a pure-JS/WASM Opus decoder under a free licence (MIT or BSD).
  - The fixture is a voice note recorded by us. Its metadata is scrubbed, and it holds no person's voice except a team member's with consent; otherwise it is synthetic.
- **Tests:**
  - A unit test that the bundle loads the library and builds a QR log-in request against a fake transport.
  - A test that the fixture decodes to WAV that `transcribeWav` accepts.
- No user-facing change.

### PR 2 · The bot bridge (Bot API, no library)

- **`src/phone/botApi.ts`:** plain `fetch` for `getMe`, `getUpdates` (long poll), `sendMessage` with an inline keyboard, `answerCallbackQuery`, `sendChatAction`, `getFile` and `setMySettings`.
- **`src/phone/phonePoller.ts`:** one poller per bot.
  - **Offset:** it keeps its offset in `workspaceState` and confirms an update only after it is handled.
  - **Polling:** a lock across windows; it backs off on network errors and pauses on 409 and 401.
  - **Filter:** it drops every update that is not from the owner, or that comes from a group.
- **Storage:** the bot record (role, folder, owner ID, username) and the token in SecretStorage, read and written only here.
- **Tests:** against a local fake Bot API server:
  - owner only;
  - groups dropped;
  - the offset survives a restart;
  - 409 and 401;
  - two windows never poll together;
  - the token never appears in a log line.

### PR 3 · A message reaches the role, and the role answers

- **The handler:** turns an owner's update into a Sprint 193 inbox file (`from: phone`) and starts the role's unattended turn on `runStep`'s path. The answer goes back to the chat.
- **The frame:** a phone message is the person's word; forwarded content is a quote. The Agents team reviews this frame against Sprint 193's frame for role messages.
- **Voice, photo and other files**, as in "How it works" 4.
- **Buttons:** `ask_user` questions become buttons, and a one-word yes answers them.
- **Signing:** a yes to a draft signs it in the folder.
  - The exact marker is the Experience lead's question (Open questions 1).
  - Until it is answered, the PR writes `signed: <date>` and `signedBy: you` into the draft's frontmatter, behind one function, so the marker can change in one place.
- **The conversation:** phone messages and answers show in the role's conversation, marked "from your phone".
- **Tests:**
  - a text message gives one turn and one answer;
  - a stranger's message gives no turn;
  - a voice note becomes a note file and a turn;
  - "jah" answers the open question;
  - the turn has no tool that sends anywhere but this chat;
  - the caps of Sprint 194 hold.

### PR 4 · Setup and turning off

- **The card:**
  - the row on `RoleCard`;
  - the consent screen;
  - the QR, drawn with the webview's `qrcode-generator` and refreshed when Telegram's log-in token expires;
  - the cloud password field;
  - the paste-a-key path;
  - the states, and **Turn off**.
- **The host:**
  - QR log-in through PR 1's library;
  - BotFather driven step by step, each reply matched by what it must contain (the token's shape `\d+:[\w-]{35}`), never by its full wording;
  - a clear stop with **Paste a key instead** when BotFather answers something else: the 20-bot limit, "too many attempts", or a taken name after three tries;
  - `setMySettings` and the description;
  - `auth.logOut` in a `finally`, so the session also ends on every failure.
- **Tests:**
  - **The BotFather exchange**, against a scripted fake BotFather: success, taken name, the limit, an unknown answer, and logOut on every path.
  - **The webview:** the consent text, the QR refresh, and the paste path.

### PR 5 · Ritemark's Telegram app in the build (shell-tier)

- **Where the values come from:** `RITEMARK_TELEGRAM_API_ID` and `RITEMARK_TELEGRAM_API_HASH` come from the environment or from `~/.config/ritemark/release.env`, loaded the same way as the Google OAuth values:
  - `scripts/google-oauth-release-env.sh` is extended, or a sibling script is added and listed in CLAUDE.md's shell-tier list and in `release-extension-preflight.sh`'s denylist in the same commit.
- **Release builds:**
  - A release compile refuses to build without them.
  - A dev build without them hides the QR and offers only the pasted key.
- **The CI workflows** read them from repository secrets of the same names.
- **Placing the values:** a script prompt puts them into the Mac mini's Keychain and into `gh secret set`. Jarmo pastes the values there himself from his Passwords app. They never pass through chat or a file in a repo.

## Tests

- `npm test` is green, with the new tests above in the shard runner's glob (no package.json script needed).
- **The live check on the Mac** needs PR 5's values on this computer and a phone that scans the QR. Jarmo is away from the Mac mini until 1 January, so this check runs either:
  - on the MacBook through a test build, if he wants it sooner, or
  - on 1 January.
- **What the live check covers:**
  1. setup through the QR;
  2. the hello;
  3. a question with no context;
  4. a two-minute voice note;
  5. a photo;
  6. a "jah" to a draft;
  7. a message while Ritemark is closed, answered when it opens;
  8. a second computer polling (409);
  9. **Turn off**;
  10. the paste-a-key path;
  11. a message from a second Telegram account, which gets no answer.
- **Windows:** steps 2–6 and 9 run in the 2.7 RC on Windows from a pasted key, because the QR route needs no Windows-specific code beyond the bundle.

## Risks

- **BotFather changes its replies, its limits or its Mini App.**
  - The exchange matches on the token's shape, not on wording.
  - Every failure ends at **Paste a key instead**, and the session always signs out.
- **The account is "under observation" for a log-in from an unofficial app** (Telegram's api_id page). There is no documented ban for one BotFather exchange. Setup sends five messages at most per role and never repeats on its own.
- **A cloud-password person types their password into Ritemark.** The consent screen offers the pasted key first for them, in one line.
- **Anyone can message a bot.** It answers only its owner. A stranger's message never starts a turn and is not stored. Groups are off.
- **The voice note's format.** PR 1 settles it before any user-facing PR. If no free decoder works on Windows, voice notes on Windows are saved as audio with a line saying they can't be typed out there yet. The design's promise then holds on the Mac only, and the Experience lead decides the words.
- **Sprint 193 slips.** Then PR 3 writes its own inbox file in Sprint 193's format, agreed with the Agents team, and Sprint 193 adopts it.

## Open questions

1. **To the Experience lead:**
   - the signed marker, and how a signed draft looks in the folder;
   - the card row's states;
   - the consent screen's words;
   - the buttons' words in Estonian and English.
2. **To the Agents team:**
   - the phone sender's frame next to Sprint 193's role-message frame;
   - whether a phone turn counts against Sprint 194's daily caps (3 per role, 10 per project), or has its own. Recommended: its own cap of 30 a day per role, because the person asked.
3. **To Growth:** the line "Ritemark uses the Telegram API" for the site and the Store's description (API terms 2.2), and the privacy page's paragraph on messages that pass through Telegram.

## Done means

- PRs 1–5 are merged, each with its Review record.
- The live check's 11 steps pass on the Mac; the Windows steps pass in the RC.
- The release notes' line is in `release-notes-lines.md`.
- `docs/development/architecture.md` has the phone bridge in its subsystems.
