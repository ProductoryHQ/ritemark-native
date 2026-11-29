# Ritemark 2.4.0

You can now keep a published deck up to date as you save it.

If you run training or share slides with clients, you can update the page they already have. You can see Excel charts and colour rules as you review a workbook. You can also ask AI to read your project documents and follow links to its sources.

<!-- screenshot: A deck in Ritemark beside its published page, showing an edit on the same slide after saving -->

## Keep a published deck up to date

- **Update your page on every save.** After you publish, turn on **Update on every save** for that page. On older pages, choose **Publish changes** once so open pages can follow your changes.
- **See when your page is behind.** If you change a published deck, its bar shows **Publish changes**. Press it to update the page.
- **Let readers stay on their slide.** When readers pause, their page catches up and keeps them on the same slide if it's still there.
- **See what happens after an AI edit.** When the AI saves your live deck, chat tells you whether the page updated or why it paused.
- **Keep a deck's files together.** A deck's pictures and its published page go into one folder beside it, such as `Kickoff.rtms.files`. Rename, move, copy or delete the deck in Ritemark, and its folder follows. If you add your own files to that folder, Ritemark leaves the folder as it is. A slide you add from another deck brings its pictures along.
- **See if your slides fit the session.** In **Timed slide list**, set each slide’s minutes and compare the total with your session length. Your timings stay private when you publish.
- **Use your own themes in every project.** In a deck's Theme menu, choose **Add to your themes**. The theme then shows under **Your themes** in every project. Picking it puts a copy in that project, so a colleague who opens the folder sees the same look.
- **Choose whether to take a newer look.** When you change a theme that's in your themes, other projects keep their look until you choose **Use it** on the deck's bar.

## See Excel charts and cell colours

<!-- screenshot: An Excel workbook in Ritemark with a chart beside cells showing colour rules and data bars -->

- **See charts where they belong.** Column, bar, line, area, pie, doughnut and scatter charts appear in place, including on their own sheets. Charts update when you edit values they use.
- **See charts with two scales.** A chart that combines columns and a line can show a separate scale for each.
- **Copy a chart as a picture.** Click a chart, or press Cmd+Option+5 on a Mac or Ctrl+Alt+5 on Windows. Then copy it into a document or a message.
- **See which cells meet your rules.** Highlights, colour scales and data bars appear in the workbook. They change as you edit values.

## Ask AI about your project documents

<!-- screenshot: An AI answer with a named Word source and its quoted passage open beside the chat -->

- **Ask about Word, PDF and PowerPoint files.** Claude, ChatGPT and OpenCode can read those files in your project. Ask for specific PDF pages or about a PowerPoint slide and its speaker notes.
- **Check where an answer came from.** Hover over a named source to see the passage. Open the link to read the passage or go to the cited slide.
- **See which documents the AI read.** While it works, each step names the document it opened. A file it can't open says why.
- **Start from a document with Claude or ChatGPT.** On a Mac, they offer starting points for the Word file or PDF in front, such as **Summarise this in five points**.

## Smaller changes

- **Say whether an answer helped.** Under a finished AI answer, choose **Good answer** or **Not right**. With **Not right**, you can tell us what was wrong.
- **Tell us when something goes wrong.** When the AI, Publish or a Word or PowerPoint preview can't finish, choose **Tell us about this**. **Send feedback** opens with the notice's words, and you can leave them out.
- **Show us what you see.** When you send feedback by e-mail, you can add a picture of the Ritemark window.
- **Find Ritemark on GitHub.** Ritemark is open source. Home and the Help menu link to its code and its discussions.
- **Keep Word formulas as math.** They carry over when AI reads the document or you make a Markdown copy. Some formulas look different.
- **Share pictures without private details.** Ritemark removes location, camera and author details from the pictures it publishes.
- **See your decks in Finder on a Mac.** Finder shows a saved deck's first slide, and pressing Space lets you look through its slides. Ritemark keeps these previews on your Mac. On some Macs, first turn on Ritemark's Quick Look extension in your Mac's settings, under Extensions.
- **Open a slide's settings from the slide.** A small gear above the slide's top-right corner opens **Slide settings**.
- **See how many slides you have.** The bottom of the window shows the slide count when you open a deck.
- **Choose a box's icon from the keyboard.** With the caret in a box, press ⌥F10 on a Mac or Alt+F10 on Windows.
- **Open a deck from the Slide library.** Point at a deck's row and click its open icon.
- **Pick Gemini 4 Neon.** With your own Gemini key, the model list offers Gemini 4 Neon in place of Gemini 4 Argon.

## Fixes

- **Open a deck straight from Finder with its own look.** With no folder open in Ritemark, a deck now shows its project's theme, and **Publish** offers to open the deck's folder.
- **See when a deck's theme is missing.** A deck whose theme isn't on this computer says so, instead of quietly showing another look.
- **Copy cells from an Excel workbook.** Copying cells in Ritemark's Excel view now puts their text on the clipboard.
- **Attach Office files from chat.** The paperclip now accepts Word, Excel and PowerPoint files.
- **Open a chat link once.** A web link in an AI answer opens your browser, with no extra question afterwards.
- **Hear button names on a phone.** Screen readers now announce the More and Contents buttons by name on published deck pages.
- **Print slides with their theme.** On paper and in a PDF, each slide spans the column and keeps its theme's colours.
- **Keep every picture in a row.** Pictures written side by side no longer disappear when you save. Each one now gets its own line.
- **See every picture in your document.** Pictures with a space, brackets or a caption in their link now show while you edit. Saving keeps them as you wrote them.
- **Keep empty lines on a slide.** A blank line you add between blocks no longer disappears when you leave the slide.
- **See the text toolbar where you work.** On a slide, it appears above the words you chose.
- **Keep the slide's title in view.** **Slide settings** opens beside the slide, not over its title.
- **Read the deck bar with a long note.** A long note no longer squeezes the theme and **Publish** buttons.
- **Keep a block's buttons on one line.** On a narrow slide, the buttons under a block show as icons instead of wrapping onto a second line.
- **Work with pictures and tables without covered text.** A small picture's bar no longer covers the line below. A table's menu stays in the window, and its add buttons sit on its edges.
- **Keep hidden places hidden.** A place you turned off no longer shows for a moment when Ritemark opens.
- **See a picture where you put it on a slide.** A small picture under a title no longer drops to the bottom or grows blurry.
- **See when OpenCode can't answer.** If its AI service is busy or goes quiet, chat says so, and you can send your message again.
- **Choose icons for boxes that had numbers.** Switch a Boxes block from numbers to icons, and the icon menu opens for the box you're in.
- **Keep your other apps' file links on Windows.** If another app opens your .md files, removing Ritemark leaves that in place.
- **Find notes you keep beside a deck.** Search and Home now show a note you put in a deck's folder.
- **See the whole update notice.** It now has two buttons. To skip a version, use **Settings**.

## Updating from 2.3

- **On a Mac,** choose **Download Installer** when Ritemark offers the update. Open the download and drag Ritemark to Applications.
- **On Windows,** choose **Download Installer** if you installed from a download. If you installed from the Microsoft Store, update there.
- Your project files, chats and settings stay in place.

## Known issues

- **Some charts still need Excel.** Open the workbook in Excel to see charts such as waterfall, treemap and histogram charts.
- **Cells with icon rules show their values.** Open the workbook in Excel to see icons such as arrows or traffic lights.
- **Ask OpenCode in chat.** With a Word file or PDF in front, it still shows the project's starting points. So do Claude and ChatGPT on Windows. Type your question about the document instead.
