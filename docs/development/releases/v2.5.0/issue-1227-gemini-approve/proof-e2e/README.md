# #1227 and #1225: the real agy run in the app, 6 December 2026

Dev window of the combined build (#1226 at 890aa100 merged with #1228 at 8b265865, local merge 3dec9556), a throwaway profile, `RITEMARK_BUILD_CHANNEL=test`, Gemini 4 Neon signed in with Google. The user name in the `ls` output is covered.

1. `1-asks-first-card.png`, `1-approve-answer.png`: Asks first, the card says "Command · Asks first"; after Approve the answer comes.
2. `2-reject-card.png`, `2-reject-ended.png`: Asks first, Reject: the wait ends ("Done"), nothing hangs. The action row's words are wrong for a reject: "Couldn't look in articles · check that the folder exists".
3. `3-auto-no-card.png`: Auto, the same command: no card in any frame (shots every 2 s), the answer in about 10 s.
4. `4-file-read.png`: a file read inside the project: no card (in-project reads never ask), the right answer.
