# Sprint 180 PR 5: proof

Gemini's failures in the Experience lead's words (ritemark-dev `product/design/experience/experiences/settings/README.md`, "Gemini's failure cards", 4993a8d and ebb6b64), on today's card kinds.

**How they were made.** A working account can't produce these failures, so each one is a saved Gemini chat. Each chat was written into a test profile through Ritemark's own `ConversationController` (`acceptRuntimeTurn`, then `completeRuntimeTurn` as failed). Its sentence, kind and detail came from `presentRuntimeError('gemini', <Google's text>)`, exactly as the host makes them when a turn ends. The window, a dev build of this branch in the test channel, then loaded the chats and drew each card itself. Light, at the AI sheet's default width (299 px).

| Shot | Google's text (raw, kept in the turn's details) | Kind and detail | Card |
| --- | --- | --- | --- |
| `1-quota` | "You have exhausted your quota on this model." (or a `refusal` stop) | limit, plan, quota | "You've used Gemini's limit for now", with the overage sentence; Continue with Claude |
| `2-credits` | "Your AI credits balance is too low to continue." | limit, credits | "Your Google AI credits have run out"; Continue with Claude |
| `3-region` | "Account ineligible: location_not_eligible" | provider, region | "Gemini isn't available where you are"; Continue with Claude |
| `4-plan` | "Ineligible tier: free" | provider, subscription | "Your Google plan doesn't include Gemini here"; See Google's plans |
| `5-blocked` | "Your account is blocked due to a Terms of Service violation. Submit an appeal: https://support.google.com/…" | provider, blocked, link | "Google has blocked this account for Gemini"; Open Google's appeal page |
| `6-verify` | "Verify your account to continue. https://accounts.google.com/…" | provider, verify, link | "Google needs you to verify your account"; Verify with Google |
| `7-signed-out` | agy's -32000 ("Authentication required") | sign-in | "Gemini is signed out"; Sign in |

**Sign in, pressed on card 7.** Settings opened at AI accounts.
- **Live:** the test profile has no Google agent, so the row read "Needs Google's agent" and no sign-in started. That is right for a computer without the agent.
- **Posted:** with a signed-out status posted into the Settings page (as 4b's shots did) and the same `gemini-sign-in` landing, the notice opened first (`8-sign-in-notice-from-the-card`). It was closed with Esc, so nothing reached Google.

The links in shots 5 and 6 are example Google pages: a link is kept, and offered as a button, only on google.com or a subdomain over https, and the host checks again before opening it.

**The Experience lead's review of #1200.** Cards 2 and 3 take card 1's Continue with <AI>, since their bodies send people to another AI. Shots 2 and 3 were retaken with it. As card 1's does, the button shows only while another AI is ready.
