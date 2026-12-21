# Sprint 193 · lines for the 2.7 release notes

Draft by the Agents team, 21 December 2026, in the `release-notes` skill's style. The release's notes writer picks from these. Each line answers "what can I do now?".

## New

- **Your roles write to each other, on any AI.** A Writer on Claude can ask a Checker on ChatGPT or OpenCode to check a draft, and the answer comes back in the Writer's chat. Roles only draft in your folder; they never send anything out of it or delete anything.
- **See every conversation between roles.** Project home's Between roles lists each one. Open it to read every message, and press Stop to end it. A conversation also stops by itself after 6 messages and waits for you.
- **Choose how a role takes messages.** On a role's card, Messages from other roles: Answer on its own, Wait for me, or Off. A role on Gemini waits for you.

## Fixes

- **A step you said no to isn't counted as done.** The turn's summary counts only what ran, and a turn that ends after your no shows no empty "Done".
- **Gemini no longer says "Continuing with Gemini" when nothing changed.** When Gemini starts over and can't see earlier messages, the chat says so.
- **When an AI's quota runs out, Ritemark says so.** OpenCode shows the provider's limit instead of "did not respond".
