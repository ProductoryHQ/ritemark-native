# Ritemark 2.4.0 Test Checklist

- **Fresh** rows run in a test instance with its own throwaway folders and AI homes. Follow [2.2’s How to start](../v2.2.0/TEST-CHECKLIST.md#how-to-start).
- Tick a row only when it passes. Record the issue number for a failure or the reason a row stayed unticked.

## Decks

1. [ ] **Decks off before launch.** Write `"ritemark.features.decks": false` into a fresh profile's user settings before its first start. The Slide library is absent from the places row from the first frame and the rest of the row stays in place. Repeat with a window last closed on the Slide library. It opens on Documents with no flash of the library. With a separate fresh profile and no Decks setting, the library appears after Tasks from the first frame. **Fresh** <sub>#924</sub>

2. [ ] **Your themes across projects.** In project A, open a deck's Theme menu and choose **Add to your themes**. Open a deck in project B: the theme is under **Your themes**, with no count. Pick it: the deck takes the look, the bar says "This deck uses <name> now.", and Undo removes the copy. Nothing appears in Documents' folder list or in the Slide library place. <sub>#1154</sub>
3. [ ] **A newer look asks.** In project A, change that theme and save: "Saved here and in your themes." Open the deck in project B: the bar asks once "<name> has a newer look in your themes." **Keep this look** isn't asked again; the menu's row reads **Use the newer version**, and **Use it** updates every deck there, with Undo. <sub>#1154</sub>
4. [ ] **A theme found nowhere.** Rename a deck's theme to an id no project or your themes has. The Theme button shows a dashed swatch and the theme's own name, its tooltip says it isn't on this computer, the bar says so once with **Choose a theme**, and Publish's sheet adds "Shown in Evening: …". The deck's `theme:` line is unchanged. <sub>#1154</sub>
5. [ ] **A deck from Finder.** Quit to no open folder, then open a deck that sits in a subfolder of its project from Finder: it shows its own theme. Publish says "Open the deck's folder to publish it." with **Open Folder**. <sub>#1152</sub>
6. [ ] **The AI and your themes.** Ask Claude "put <name> in my themes": an approval card asks first, in Auto mode too, then it is added. Asked to make a theme from a client's brand guide, Claude keeps it in the client's project and doesn't add it to your themes. <sub>#1154</sub>

## AI chat

1. [ ] **A web link opens once (#1091).** In an AI answer that contains a web link, click it. The browser opens the page once, and back in Ritemark no "Do you want Ritemark to open the external website?" dialog is waiting. Also click a project file link in the same answer: it opens in Ritemark, with no dialog.
