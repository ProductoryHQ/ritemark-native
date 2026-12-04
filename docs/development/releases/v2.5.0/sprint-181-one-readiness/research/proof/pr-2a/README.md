# Sprint 181 PR 2a: before and after (#746)

Run on 4 December 2026 at about 13:15–13:32 Tallinn time, inside the test-window time Jarmo okayed that day ("4 kohe"), on his Mac mini (macOS arm64). Both runs used this clone's own dev build of the pinned VS Code (`d956e8a`), each through `scripts/qa/dev-launch-isolated.sh` with:
- a fresh profile and throwaway AI homes, so Claude Code started signed out;
- the test channel;
- the placeholder `sk-ant-test-placeholder-0000` as the Anthropic test key (not a credential);
- `ANTHROPIC_BASE_URL` pointed at Sprint 160's local stand-in, `capture-server.mjs`, which answers every request with Anthropic's wrong-key 401.

**Before** is main at `e11c2e9` (#1173 merged). **After** is `sprint-181-pr2b` at `3470acb`: PR 2a, step 1's card fix (`3535bc1`) and PR 2b. The refusal came after 4 min 13 s and 4 min 14 s of Claude Code's retries (#742, unchanged here).

| | Before | After |
| --- | --- | --- |
| The status item, ready on the key | `before-1-ready-tooltip.png`: "Claude ready", tooltip "Signed in to Claude" | `after-1-ready-tooltip.png`: "Claude ready", tooltip "Claude is ready with your API key" |
| The welcome, step 1 | `before-2-welcome-step1.png`: Claude's card "Continue ✓ Signed in" | `after-2-welcome-step1.png`: "Continue ✓ Ready with your API key". The longer words widen Claude's card, so the three cards are no longer even: the Experience lead's call (shorter words, or a layout that keeps the cards even) |
| The welcome, step 2 | `before-3-welcome-step2.png`: "✓ Signed in to Claude" | `after-3-welcome-step2.png`: "✓ Claude is ready with your API key" |
| After the key is refused | `before-4-refused-key.png`: "Claude: sign in again", tooltip "Your Claude sign-in has ended / Open the AI column to sign in", while the chat's card says to update the key | `after-4-refused-key-opens-settings.png`: "Claude: check API key", tooltip "Anthropic didn't accept the API key. Check it in AI Settings. / Open AI Settings"; a click opened AI Settings (shown behind the tooltip) |

## Also seen

- **Step 1's card said "Signed in" on a key too.** That was outside #746's words, found in this run, and fixed in PR 2a (`3535bc1`, `readyState`) with its screen-reader line.
- **Settings still shows Claude "Ready" after the refusal** (`after-4`): Settings reads the saved key, not the turn's failure. Settings moves onto the readiness answer with its sign-in in PR 3.
- **ChatGPT's key-case card (PR 2b) is not shown here.** Running ChatGPT on a refused OpenAI key needs Codex signed in with a key in a throwaway home; that run is still to do.
