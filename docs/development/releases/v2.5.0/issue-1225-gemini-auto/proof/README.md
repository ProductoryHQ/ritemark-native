# #1225 proof: the approval card's line

The Experience lead's check. The window was a dev build of this branch, in a new throwaway profile, Light, with OpenCode on a test key standing in for the AI, because Gemini needs Jarmo's Google sign-in. The card is shared by every AI. Taken 6 December 2026.

| Shot | What it shows |
| --- | --- |
| `card-asks-first` | The chat in Asks first; OpenCode asks before `ls -la`: "Command · Asks first" |
| `card-auto` | The same open card after the chat is switched to Auto: "Command" alone; "Manual" never shows |

The command was rejected and never ran. That Gemini in Auto runs a command without a card is shown by `src/gemini/GeminiRuntime.test.ts`; the live run is Jarmo's RC check.
