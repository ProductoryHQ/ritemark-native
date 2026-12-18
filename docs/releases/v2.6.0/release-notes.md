# Ritemark 2.6.0

You can now give work to a role: a named helper, like a Writer, with its own notes.

Add a Writer, a Researcher or a Checker to your project, or make your own. Each one works on the AI you choose: Claude, ChatGPT, OpenCode or Gemini. New projects also come with ready skills for your client's Word and PowerPoint templates.

## Give work to your team

- **Add a role to your project.** Press **+** at the top of the right side bar and pick Writer, Researcher or Checker. Or start from a blank role and give it a name, a face and instructions.
- **Choose which AI each role uses.** Writer can work on Claude while Checker works on ChatGPT. On Claude and ChatGPT, a role also keeps its own model and thinking effort. You change them when you edit the role.
- **Give a task to a role.** On a task card, choose **Give to** and pick a role. The card shows the role's face while it works.
- **Ask a role in chat.** Type @Writer in any chat. Writer gets your message in its own chat, with the last answer as context.
- **Ask a role in a comment.** Type @writer in a comment on your document. Writer does the work in its own chat.
- **See what a role read first.** A role reads its notes before each task. Its chat shows that as a step.
- **Keep your roles in your folder.** Each role's instructions and notes are files in your project. Remove a role, and its files go to your computer's trash.
- **See which roles are busy.** A green dot on a face means the role is working. A red badge means it waits for your approval.

## Start a new project with ready skills

- **Write on your client's Word template.** Your AI makes a Word copy of your document in the client's own styles.
- **Use your client's PowerPoint template.** Your AI makes a PowerPoint copy on the template, or gives your deck its colours and fonts.
- **Turn a meeting transcript into a memo.** Your AI writes a short memo with the decisions and next steps.
- **See what a client changed in Word.** Give your AI the Word file you sent and the one that came back. It lists what was added, removed and changed.
- **Get a second opinion.** Your AI asks another company's AI to check your claims. You see and approve the text before it goes.
- **Find them in every new project.** These skills come with each new project. Projects you already have stay as they are. Some skills need extra tools on your computer, and each skill says which.
- **Use your project's skills with Claude too.** Skills you keep in a project now work with Claude, as with ChatGPT, OpenCode and Gemini.

## Smaller changes

- **See what waits for you first.** Project home puts decisions and work to review at the top, each with one button. When nothing waits, the buttons to start something come first.
- **See what each AI can use.** **Settings › AI accounts** shows each AI's tools and the skills of this project. The / list in chat says where each command comes from.
- **Find skills and flows in the Toolbox.** The left side bar's place for skills, instructions, scheduled runs and flows is now called Toolbox. Claude's own agents and commands moved to **Settings › AI accounts**.
- **Keep online-only files online.** Ritemark doesn't download files you keep only in iCloud Drive or OneDrive on its own. It still lists them by name, and they download when you open them.
- **Give a comment to Gemini.** Type @gemini in a comment, as with Claude, ChatGPT and OpenCode.
- **Send a comment in one press.** When a comment names an AI, leave "Send to Claude now" ticked, and **Comment** sends it at once. Untick it, and Ritemark remembers.
- **Speak a comment.** The comment box has the same microphone as the AI's prompt box.
- **Speak to your AI faster on Windows.** Your spoken question appears in the box sooner on Windows and on Intel Macs. It no longer slows down badly when the computer is busy.
- **Show Gemini a picture.** Paste or attach a picture in a Gemini chat, and Gemini sees it. An AI that can't see pictures gets the picture's name and tells you so.
- **Choose each change between two versions.** When a document changed in two places, **Compare changes** shows each difference. Choose **Keep mine** or **Use theirs** for each one.
- **See your slides in the Slides panel.** Each deck shows as a picture of its first slide. Click a slide to open the deck at that slide.
- **Set when your session starts.** The start time you type in a deck now stays. The session line sits at the top of the list.
- **Find a deck's files under the deck.** In Documents, a deck's own folder folds under the deck.
- **Press Cancel on the left, in every dialog.** All dialogs keep their buttons on one row, with **Cancel** on the left. When a Google Doc changed since your last **Sync**, you choose **Open** or **Overwrite**.
- **See the handle and + line up.** The handle and **+** beside each paragraph now sit in one column and fade together. Your lists, tables and comments open and save as before.

## Fixes

- **Open a file without running hidden code.** Opening a Markdown file, a role or a task card can no longer run code hidden in its header.
- **Open web links at once.** A web link in a document or a deck opens your browser without asking first.
- **Keep a typed file name as text.** Typing a name like report.md no longer turns it into a link to a website.
- **Cmd-click a link without selecting the paragraph.** On a Mac use Cmd-click, on Windows Ctrl-click. The link opens, and your text stays as it was.
- **Rename a slide on a published deck.** A reader sees the new title. The slide no longer shows as removed.
- **See a section slide without a total.** A section's title slide no longer shows its section's minutes as its own.
- **Read "You said no" when you said no.** When you turn down an AI's request, chat says so. It no longer blames your folder.
- **Check again for Gemini.** **Re-check** now finds Google's agent after you install it, without a reload.
- **Find Ritemark in Open with on Windows.** Ritemark stays in the **Open with** list after you pick another app for Markdown files.
- **Speak after text with a space.** Spoken words that follow a sentence start with a space.
- **Use Esc and Enter after a mouse start.** After you click the microphone, Esc cancels and Enter sends, as expected.
- **Read a short notice without a gap.** A one-line notice no longer has an empty row under it.
- **Read the formatting buttons in Dark.** The active heading button is readable in both themes, in documents and on slides.
- **Use a narrow side bar.** The AI details and the new theme cards fit a narrow side bar.

## Updating from 2.5

- **On a Mac,** choose **Download Installer** when Ritemark offers the update. Open the download and drag Ritemark to Applications.
- **On Windows,** choose **Download Installer** if you installed from a download. If you installed from the Microsoft Store, update there.
- Your project files, chats and settings stay in place. Your existing projects don't get the new skills.

## Known issues

- **Gemini can't run Flows or scheduled agents yet.** Use Claude, ChatGPT or OpenCode for those.
- **Signing out of Gemini also signs out Antigravity.** Gemini and Google's Antigravity app share one sign-in.
- **Use past your plan's limit can cost money.** If your Google plan allows it, you turn that on or off in Google's Antigravity app.
- **A text search can download online-only files.** Searching your project for words still downloads files you keep only online. We plan to fix this.
- **Speaking a question is still slower on Windows.** It usually takes about 25 seconds. The first question, and the first after you switch language, can take up to about a minute.
