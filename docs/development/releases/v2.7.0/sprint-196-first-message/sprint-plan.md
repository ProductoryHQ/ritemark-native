# Sprint 196 · The first message

**Drafted 16 December 2026 for the Development manager (Team A).** The 2.7 release plan is approved by Jarmo ("jah kinnitan", 16 December), and this sprint is in it, so the Development manager approves and starts it (cross-repo rule 7). Nothing here changes the release plan's scope.<br>
**Release:** v2.7.0. Team A's first sprint in 2.7, because it is the measured loss (release plan, Order 2).<br>
**Issues:** #1330, and the no-AI path (its issue is opened with the sprint, as the release plan says).<br>
**Branch:** `sprint-196-first-message` for this plan; each PR below has its own branch off `main`.<br>
**Tier:** extension. Every change is in `extensions/ritemark/src/` and `extensions/ritemark/webview/src/`, which ship in `out/**/*.js` and `media/webview.js`. No shell-tier path.

## Goal

A newcomer sends a first message. With an AI ready, Send points to the last press. With no AI ready, the message box works anyway, and Send signs in to ChatGPT and sends what was typed.

## Ink sources

- **The release plan's row for Sprint 196** (`docs/development/releases/v2.7.0/release-plan.md`, line 45): the no-AI path and #1330; the Agents team reviews the readiness side; the Experience lead approves the screenshots before the merge; the User lead reads back first replies.
- **Jarmo put the no-AI path in 2.7** (Chief of Staff, 16 December; release plan, "Where the scope comes from").
- **The no-AI design:** the Experience lead, 5 December. ritemark-dev `product/design/experience/experiences/firstday/README.md`, section "For 2.6: a person with no AI signs in when they first send" (ritemark-dev 363bee6).
- **The count:** ritemark-dev `product/users/first-minute-2.6.md`. 25 of 56 fresh installs reached their project with no AI, and 2 of them came back. Of the 53 counted earlier, 23 had no AI and 1 came back.
- **#1330:** the Experience lead's changes of 16 December (Send's accent, the box's words, the short text points, the compact AI notice).

## What exists today

All paths are under `extensions/ritemark/`. Line numbers are on `main` at 4920f501e.

**Readiness (Sprint 181).**
- One answer per AI: `src/runtime/readiness.ts:26-28` (`Readiness`), ChatGPT's at `:79-90`.
- `ReadinessHub` reads an AI's answer and announces changes for every AI as one event: `src/runtime/readinessHub.ts:27-49`.
- The webview derives the same availability with the same functions: `webview/src/components/ai-sidebar/runtimeAvailability.ts:15-18`, used by `ChatInput.tsx:337-345`.

**With no AI ready, the AI column shows no message box.**
- `sidebarGate` picks `onboarding` when no AI is usable and the wizard is not dismissed: `webview/src/components/ai-sidebar/sidebarGate.ts:71-73` and `:90`.
- Otherwise it picks `codex-setup` or `claude-setup` for the chat's AI: `sidebarGate.ts:76-77`, `:91-92`.
- `AISidebar.tsx:314-327` renders those views in place of the chat; the chat and `ChatInput` render only at `:332-387`.
- The wizard is "Almost there! Sign in to start using AI in Ritemark.": `OnboardingWizard.tsx:253-256`.
- A new chat's AI defaults to Claude: `store.ts:1569`.

**Send today.**
- Send is an icon-only button, the same quiet grey with or without words: `ChatInput.tsx:1846-1874`.
- It is disabled with an empty box, offline, during dictation and while the chat's AI is not usable: `ChatInput.tsx:1869`.
- Its tooltip says why: `ChatInput.tsx:1846-1861`.
- `handleSend` returns early when the AI is not usable: `ChatInput.tsx:534`.
- With the AI not ready, the placeholder reads "ChatGPT needs attention — choose another model or use the action above": `ChatInput.tsx:411-416`.
- The chat's availability notice offers "Sign in with ChatGPT": `RuntimeAvailabilityNotice.tsx:130-136`, placed in `AISidebar.tsx:372-378`.
- The model menu lists Claude and ChatGPT without any sign-in state: `ChatInput.tsx:1310-1338`.

**ChatGPT's sign-in.**
- The AI column's own Sign in posts `codex:login` (`store.ts:2404-2409`); the host opens the page and polls (`src/views/UnifiedViewProvider.ts:2257`, `:3958-3976`). Nothing reports how it ended to the caller.
- The welcome and Home use `startCodexSignIn`, which returns the page and hears every poll and the end: `UnifiedViewProvider.ts:2631-2655`. `stopCodexSignIn` cancels it (`:2661-2665`), and `verifyCodexSignIn` checks the sign-in works as a turn will use it (`:2667-2670`).
- The shared wait settles as `ready`, `failed`, `timed-out` or `stopped`, and gives up after 2 minutes: `src/codex/codexStatusEvents.ts:21-32`, `:51`.
- The welcome's ChatGPT sign-in uses it: `src/welcome/welcomeHost.ts:795-840`.
- Home's sign-in covers all four AIs: ChatGPT and Claude in place, Gemini and OpenCode through Settings: `src/guidance/GuidanceHost.ts:480-580`. One sign-in per AI at a time: `:491`. It settles ready from the readiness event: `:584-587`.
- After a ChatGPT sign-in, the runtime restarts, so Home reads once more after 1.5 s: `GuidanceHost.ts:645-650`.

**The ready request and the starting points.**
- The folder's request text: `src/guidance/readyRequest.ts:44`, "What can you do here? Look at the names first, …".
- The card's words, including its button "Ask {AI} to sum up this folder": `readyRequest.ts:128-137`.
- Home's button sends the request at once: `GuidanceHost.ts:434-437`.
- The chat's starting point "Sum up this folder" fills the box with the same text: `readyRequest.ts:61-66`, `webview/src/components/ai-sidebar/startingPointWords.ts:46-59`.
- The short text points: `startingPointWords.ts:27`, "Fill in the outline" and "Write a first draft from my notes".
- ChatGPT's empty chat shows the starting points: `CodexView.tsx:61-75`.

**The AI notice.**
- The first-use notice: `webview/src/components/ai-sidebar/AIInformation.tsx:77-116`.
- Its facts: "You are interacting with AI"; runtime · provider · model; "AI can be wrong—review its output and changes."; "What may be shared?"; and a "Don't show again" link with a check-square icon.
- It is hidden for good by `ritemark.ai-disclosure.acknowledged.v1` in the webview's storage: `aiDisclosure.ts:4`, `:254-266`.
- The line under the box, "{AI} can make mistakes. Check its work." and "AI info", always shows: `ChatInput.tsx:1876-1894`.

**Counts.**
- `project_opened` carries `has_ai`: `src/welcome/welcomeHost.ts:333`, `:1019`.
- `first_message_sent` and `first_reply`, once per profile: `src/analytics/turnCounts.ts:7-14`.
- `ready_request_used` and `starting_point_used`: `src/analytics/events.ts:92-100`.
- `ai_signin_started` and `ai_signin_finished` carry `from`, Home's two places only: `events.ts:54-57`, `:165-172`. Only Home sends them: `GuidanceHost.ts:596`.

## The PRs, in order

Each PR is small and stands alone. PRs 1 to 3 are #1330 and touch different files, so they can run in parallel. PR 4 prepares PR 5 and changes nothing a person sees.

| PR | Issue | What the person notices | Review tier | Before it starts |
|---|---|---|---|---|
| 1 | #1330 (1) | Send takes the accent once the box holds words, in every chat. | Standard | none |
| 2 | #1330 (2, 3) | The box's words start with the card's words; a short text offers "What is missing?". | Standard | none |
| 3 | #1330 (4) | A compact AI notice with an ×; the line under the box comes after it is hidden. | Standard | none |
| 4 | no-AI path | Nothing. Home's sign-in becomes one shared piece that the AI column can call. | Standard (High if it touches `src/agent/setup.ts`) | none |
| 5 | no-AI path | With no AI ready, the message box works and Send reads "Sign in and send". | Standard (High if the count in question 6 is added) | PRs 1 and 4 merged |

### PR 1 · Send takes the accent

- With words in the box, Send gets the `--r-accent` fill and an `--r-on-accent` icon (`webview/src/index.css:181`, `:246`; Dark at `:280`, `:338`). With an empty box it stays as today.
- One place decides the look: a small pure function from (has words, disabled) to the class, used at `ChatInput.tsx:1867`.
- Hover and focus keep a visible change on the accent fill. A disabled Send with words (offline, dictating) stays grey.
- Check it beside #1315's narrow composer (300 px).

### PR 2 · The box's words match the card

- `READY_REQUEST_TEXT.files` (`readyRequest.ts:44`) becomes the Experience lead's text: "Sum up this folder: look at the names first, read only the five newest documents, say in a paragraph what is here, and end with two things you could do next."
- Home's card and the chat's starting point already use the same constant, so both change together. The label stays "Sum up this folder" (`startingPointWords.ts:47`).
- `POINTS.short_text` (`startingPointWords.ts:27`) becomes "Write a first draft from my notes" and "What is missing?", in that order.
- Home's button: see question 1. The plan's default changes only the words, and the button still sends at once.

### PR 3 · A compact AI notice

- The notice becomes one line where it fits and at most two at 400 px: "You're working with Claude Code · Anthropic · Sonnet 5.5. AI can be wrong; check its work. What may be shared?" The runtime, provider and model come from `resolveAIIdentity` as today.
- An × (shadcn `Button`, with a tooltip) hides it for good, in place of "Don't show again". It writes the same stored key (`aiDisclosure.ts:4`), so people who hid it already stay hidden (#1330 triage, question 3).
- The line under the box shows only once the notice is hidden (`ChatInput.tsx:1880-1894`).
- The PR lists today's facts and the new text side by side. If a fact would have to go, for example a long OpenCode model name at 400 px, the Development manager asks Jarmo before the merge (#1330).

### PR 4 · One sign-in, shared

- The part of `GuidanceHost.signIn` that starts a sign-in and settles it (`GuidanceHost.ts:480-580`) moves into one piece that Home and the AI column both call. It keeps the one-sign-in-per-AI guard (`:491`), the welcome's wait for ChatGPT, Claude's login callbacks, and settling from the readiness event (`:584-587`).
- It reports how the sign-in ended: ready, stopped, failed, timed out or could not start. It reads ready only after ChatGPT's re-read after its restart (`:645-650`), or after `verifyCodexSignIn`.
- Home's own steps after ready (`readyFromHome`, `:641-659`) stay in Home.
- Home behaves exactly as before; its tests pass unchanged in meaning.
- The Agents team reviews it, because it reads Sprint 181's readiness answer (release plan row).

### PR 5 · Sign in and send

What the person sees (the Experience lead's design, points 1 to 4):

- **The column.** With no AI ready, the AI column shows the chat, its starting points and the message box, in place of the wizard. `sidebarGate` returns `chat` when no AI is usable and the chat's AI can sign in here. The wizard and the setup views stay for an AI that is not installed or is broken, and for when no AI can sign in here. Nothing is removed.
- **The AI.** A new chat's AI is ChatGPT while no AI is ready. If ChatGPT can't sign in in this build, Claude leads.
- **The box.** The placeholder reads "Ask ChatGPT…". The availability notice above the box does not show in this state (no new card or banner).
- **The model menu.** It names ChatGPT, with Sign in. Every other AI stays in the menu with its state (Sign in, Set up). Picking one makes Send read "Sign in and send" for that AI.
- **Send.** It reads "Sign in and send", with the tooltip "Sign in with ChatGPT. Any plan works, free included." At 299 px and under it is the icon with that tooltip. It takes PR 1's accent when the box holds words.
- **The press.** It runs PR 4's sign-in for the chat's AI. While it runs, Send's place shows that it waits, and the sign-in can be stopped (question 2).
- **Ready.** The message in the box goes at once, to that AI, through the normal `handleSend`, with nothing typed again. A starting point's origin goes with it, so `ready_request_used` and `starting_point_used` count as they do today.
- **Cancelled or failed.** The message stays in the box, and Send keeps its words. A failure says why in the welcome's words (question 3).
- **Waiting.** The pending send belongs to one chat in one window. A readiness change for another AI, or in another window, sends nothing.

## Tests

Each PR has its tests next to the code, as the folder's other tests are (`node:assert`).

- **PR 1:** the look function: empty box → quiet; words → accent; words but disabled → quiet.
- **PR 2:**
  - `src/guidance/guidance.test.ts:142` pins the new text.
  - `startingPointWords.test.ts`: the short text points, with and without the ready request due.
  - The test at `startingPointWords.test.ts:45` still shows the card and the chat use the same text.
- **PR 3:**
  - `aiDisclosure.test.ts`: the × writes the same key, and a key already written keeps the notice hidden.
  - The line under the box shows only once the notice is hidden.
- **PR 4:** `GuidanceHost.test.ts` passes unchanged in meaning. New tests drive the shared piece through each ending, and test that a second press while one runs starts nothing.
- **PR 5:**
  - `sidebarGate` tests: no AI usable and ChatGPT can sign in → `chat`; no AI can sign in → `onboarding`, as today; a conversation open → `chat`, as today.
  - Send's mode as a pure function: `send`, `sign-in-and-send`, waiting.
  - Store tests:
    - press, then ready → one send, to the chat's AI, with the box's text;
    - press, then cancel → the text stays, nothing is sent;
    - press, then failed → the same, plus the reason;
    - a second press while waiting does nothing;
    - another AI's or window's readiness sends nothing;
    - dictation still holds Send;
    - a starting point's origin survives the wait.
- **Every PR:** the full test set green on GitHub (rubric 1+5), a smoke test in `/rundev` before the merge, and a Review record at its head (`REVIEW.md`).

## The screenshots the Experience lead needs

Every shot is in Light and in Dark. The Experience lead approves them before each merge.

- **#1330, A, B and C** (PRs 1 to 3, retaken after PR 5):
  - A: a fresh window.
  - B: `notes.md` opened first.
  - C: the first starting point pressed, so the box holds the card's words.
- **Send's states** (PR 1):
  - with an empty box, at rest, on hover and with focus;
  - with a filled box, at rest, on hover and with focus.
- **The AI notice** (PR 3):
  - at 400 px with a long model name;
  - at its one-line width;
  - after the ×, with the line under the box.
- **The no-AI path** (PR 5), at 1440 × 900 and 1029 × 625 (the design's check):
  - the AI column beside an open document with no AI ready, empty and with a typed message;
  - "Sign in and send" at 392 px and at 299 px;
  - Send at rest, on hover, with focus, and while the sign-in waits;
  - the message arriving after sign-in;
  - the box after a cancelled sign-in, with the message still there;
  - the model menu with ChatGPT and the others' Sign in.
- **Profile.** The no-AI shots come from a fresh profile with isolated AI homes (memory: frame baseline vs isolated AI homes), so no real sign-in leaks in.

## PostHog read-back

The User lead reads it, with today's events.

- **The number.** Of fresh installs whose project opened with no AI (`project_opened` with `has_ai: false`) on the release with PR 5, how many send `first_reply` within their first day.
- **Next to it.** How many came back in their second week, against 2.6's 2 of 25.
- **When.** From the publish time of the release that carries PR 5, which the Development manager sends to the User lead. Every Friday in the voice file, split "no AI", "ready, no message" and "first message", as now.
- **Optional.** A third `from` value on `ai_signin_started` and `ai_signin_finished`, `send`, would show how many pressed "Sign in and send" and how many finished. Without it, the read still works from the first reply alone. See question 6.
- **For #1330.** The User lead reads `ready_request_used` (chat) and `starting_point_used` before and after PRs 1 and 2. Home's card and the chat's point stay counted apart (#1330, point 5).
- **Small numbers.** About 4 to 15 fresh installs a week. One week is not a trend.

## Risks

- **The first send after sign-in fails.** ChatGPT's runtime restarts after a sign-in (`GuidanceHost.ts:645-650`). A send in that moment fails, at exactly the moment this sprint is for. PR 4 reads ready only after the re-read or `verifyCodexSignIn`, and PR 5's test drives that order.
- **A stuck Send.** A browser closed without signing in leaves the poll waiting up to 2 minutes (`codexStatusEvents.ts:21-23`). The waiting Send must offer a stop, and a stop must keep the message.
- **The free plan's model.** The chat's ChatGPT default comes from the catalog (`src/ai/modelCatalog/bundledCatalog.ts:94-95`). If a free account can't use it, the first message is refused. Check with a free ChatGPT account before PR 5 merges.
- **Two sign-ins at once.** Home's card and Send could both start one. PR 4 keeps one guard for both (`GuidanceHost.ts:491`).
- **The wizard's other jobs.** The wizard also lists Git and Node for Claude and installs ChatGPT (`OnboardingWizard.tsx:262-283`). It stays for those cases; the gate test pins when it shows.
- **The narrow composer.** "Sign in and send" is text where Send was an icon. At 300 px (#1315) it must not wrap; it drops to the icon at 299 px and under.
- **Long model names in the notice.** Two lines at 400 px may not hold an OpenCode or OpenRouter model name. If a fact would go, Jarmo decides before the merge.
- **Readiness.** PR 4 and PR 5 read Sprint 181's answer, so the Agents team reviews those PRs, as the release plan says.

## Open questions

**For the Experience lead:**

1. **Home's button.** #1330 point 2 says "Home's button fills the box with the same text". Today it sends at once (`GuidanceHost.ts:434-437`). Does it now only fill the box? The plan's default keeps it sending at once and changes only the words.
2. **Send while the sign-in waits.** The design doesn't draw it. Default: Send's place reads "Signing in…", with Stop's square beside it to cancel, which keeps the message.
3. **A failed sign-in, as against a cancelled one.** Default: one line in the composer's notice slot (`ChatInput`'s `notice`, as used at `AISidebar.tsx:387`), in the welcome's words (`signInProblem`, `src/welcome/words.ts:17`). It is not a card.
4. **Gemini and OpenCode.** Their sign-in goes through Settings (`GuidanceHost.ts:481-492`). Default: Send reads "Sign in and send" for them too, opens their sheet, and sends when that AI reads ready while the press waits. The other choice is that only ChatGPT and Claude sign in and send.
5. **Scope.** Default: "Sign in and send" shows only when no AI is ready, as the design says. When the chat's AI is signed out but another AI is ready, the column keeps today's notice that offers the switch.
6. **Counts.** Should `ai_signin_started` and `ai_signin_finished` get `from: 'send'`? The design says counts are unchanged, and Jarmo said "keep it simple" about counts on 4 December. Default: no new value unless the User lead needs it. If it is added, PR 5 becomes High tier (`src/analytics/`).

**For Jarmo, only if it happens:**

- If the compact notice can't keep every fact it shows today at 400 px (#1330 point 4).
- The shot "the message arriving after sign-in" and the free-plan check need a real ChatGPT browser sign-in on a test window. That needs Jarmo's hand, or a free test account from the test-keys registry (`governance/test-keys.md`).

## Done means

- PRs 1 to 5 are merged, each with the Experience lead's OK on its screenshots, the full test set green and a Review record at its head.
- The Agents team has reviewed PRs 4 and 5.
- A line in `release-notes-lines.md` in this folder, in plain words: with no AI signed in, you can type your first message, and Send signs you in to ChatGPT (any plan, free included) and sends it.
- `docs/development/architecture.md` names the shared sign-in from PR 4.

## The Experience lead's answers (16 December 2026)

The Experience lead accepted all six defaults and added these notes. They are now part of the spec.

1. **Home's ready button still sends at once.** Its words must match the chat's starting point exactly. In #1330, "fills" meant the words, not the behaviour.
2. **While the sign-in waits,** the button reads "Signing in…" and shows Stop's square. Stop puts the message back in the box exactly as typed, with the cursor at its end.
3. **A failed sign-in** shows one line in the notice slot. The line ends with "Try again", which runs Sign in and send again. The message stays in the box.
4. **Gemini or OpenCode:** the message sends on its own once the Settings sheet closes and that AI reads ready. If the sheet closes before the AI is ready, nothing is sent and the text stays.
5. **The scope stays** as the default: only when no AI at all is ready.
6. **Below 299 px,** "Sign in and send" takes the whole second row, lined up with the box's left and right edges, and keeps its full words.

**Extra shots for the Experience lead,** in Light and Dark at 1440×900:
- the "Signing in…" state;
- the failed line.
