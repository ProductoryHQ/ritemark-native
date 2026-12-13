## New

- **Summarize meetings and compare Word files.** In new projects, you can ask AI to turn a meeting transcript into a memo with decisions and next steps. You can also see what text a client changed in a returned Word file.
- **Use your client's Word template.** In new projects, you can ask AI to make a Word copy of your document using the client's styles.
- **Use your client's PowerPoint template.** In new projects, you can ask AI to make a PowerPoint copy or apply the template's colours and fonts in Ritemark.
- **Get a second opinion.** In new projects, you can ask another maker's AI to check your claims. You approve the text before it goes.

## Fixes

- **A file name you type stays text.** Before, typing a name like report.md turned it into a link to a website that doesn't exist. Web addresses still become links.
- The drag handle and **+** line up beside every document block and fade together. Opening the **+** menu keeps its button visible and closes the formatting toolbar.
- Active formatting buttons are readable in Light and Dark in documents and slides. Both link dialogs say **Add link**.

- Online-only files still appear by name while Ritemark scans your project. Your system can fetch them when you open, copy, or publish them.

## For the team (no release-notes line)

PR 0 and PR 1 (#243) otherwise change nothing a person sees or does. The editor runs on TipTap 3.35.2, its drag handle and list joiner are Ritemark's own code, and documents open and save exactly as before (the fidelity corpus passed with no change). The fix above comes from TipTap 3's `shouldAutoLink`: on 2.27.2, typing `See README.md and https://example.com today.` saved as `See [README.md](http://README.md) and [https://example.com](https://example.com) today.`; on 3.35.2 it saves as `See README.md and [https://example.com](https://example.com) today.` (both checked in a dev window, 13 December 2026).
