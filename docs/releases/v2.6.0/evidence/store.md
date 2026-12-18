# 2.6.0 — Microsoft Store

- **Installer:** `https://getritemark.com/windows/v2.6.0/Ritemark-Setup.exe`, 629910232 bytes, SHA-256 3dd4e2727342f1919ed77ff3559a9dca15738d8a158efd40aaf99ab795ebf36b, the same file as the GitHub release's `Ritemark-Setup.exe` (CI run 49493233962, source e6399b7dc).
- **Upload check** (anonymous re-download, 2026-12-15T18:55:20Z): status 200, no redirects, `application/vnd.microsoft.portable-executable`, contentLength 629910232, `cache-control: public, max-age=31536000, immutable`, sha256 as above. R2 values came from the Keychain.
- **First upload attempt** stopped before anything was uploaded: `ERR_MODULE_NOT_FOUND` for `@aws-sdk/client-s3`, because the skill said the light worktree needs no `npm ci`. A root `npm ci` fixed it; this PR corrects the `store-update` skill.
- **Partner Center draft:** package 23647104's URL set to the address above and saved (Modified 2026-12-15); certification notes changed only in the version line and the "New in 2.6" paragraph (1,907 characters); What's new for English (United Kingdom) replaced with the text below.

## What's new, as saved

```text
You can now give work to a role: a named helper, like a Writer, with its own notes.

Add a Writer, a Researcher or a Checker to your project, or make your own. Each one works on the AI you choose: Claude, ChatGPT, OpenCode or Gemini. New projects also come with ready skills for your client's Word and PowerPoint templates.

Also new in 2.6:
Give a task to a role, or ask it with @Writer in a chat or a comment.
Keep your roles in your folder: their instructions and notes are files in your project.
Write on your client's Word template, or turn a meeting transcript into a memo.
Project home puts what waits for you at the top.
Speak a comment: the comment box has the same microphone as the prompt box.
Speak to your AI faster on Windows.
Show Gemini a picture: paste or attach it in a Gemini chat.
See your slides as pictures in the Slides panel.
Press Cancel on the left, in every dialog.
Find Ritemark in Open with on Windows, even after you pick another app.

Your projects, chats and settings stay.
```

## Certification notes, the changed paragraph

```text
New in 2.6: the user can add roles, named helpers such as a Writer, each on the AI the user picks; their notes are files in the project. New projects get ready skills, e.g. for Word templates. Comments get the on-device microphone, used only while recording.
```

- **Validation:** started 15 December about 21:00 EET with **Run again** after **Save all**. Partner Center fetches the installer from its live address, which took 8 hours to 2 days for earlier releases; Submit follows a clean report (malware clean, valid code signing).
- **Validation report** (run started 15 December 2026, 8:57 PM; read 16 December): Completed. Package URL `https://getritemark.com/windows/v2.6.0/Ritemark-Setup.exe`, x64, silent parameters unchanged. Malware check: "The package is found to be clean." Code sign check: "Your app has a valid code sign." The silent-install, add-or-remove-programs and bundleware lines say "could not identify", as for every earlier release of this installer.
- **Submitted:** 16 December 2026, about 10:28 EET. The overview's sections (Properties, Packages, Store listing) all showed "Updated". After Submit, Partner Center showed "Update in review" and "Your app submission is complete", with a review SLA of 3 business days.
- **Catalog check** (18 December 2026, market EE, locale en-gb): the public catalog installs Version `2.6.0` from `https://getritemark.com/windows/v2.6.0/Ritemark-Setup.exe`, Hash `3dd4e2727342f1919ed77ff3559a9dca15738d8a158efd40aaf99ab795ebf36b`, equal to the release's SHA-256. The Store installs 2.6.0.
