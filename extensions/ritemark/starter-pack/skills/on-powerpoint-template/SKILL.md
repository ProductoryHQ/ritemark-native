---
name: on-powerpoint-template
description: Puts a deck onto the client's PowerPoint template.
---

# On a PowerPoint template

## Process

1. Find the Ritemark deck and the client's `.pptx` in the project. Ask which files to use if it is unclear.
2. Read the deck with `read_deck`. Read the template's colours and fonts with `read_pptx_theme` and its sample slide text with `read_document`. Use the names in your tool list:

   | AI | Read deck | Read PowerPoint theme | Read document | Set deck theme |
   | --- | --- | --- | --- | --- |
   | Claude Code | `mcp__ritemark_decks__read_deck` | `mcp__ritemark_decks__read_pptx_theme` | `mcp__ritemark_documents__read_document` | `mcp__ritemark_decks__set_deck_theme` |
   | Codex | `ritemark_decks_read_deck` | `ritemark_decks_read_pptx_theme` | `read_document` | `ritemark_decks_set_deck_theme` |
   | OpenCode | `ritemark_decks_read_deck` | `ritemark_decks_read_pptx_theme` | `ritemark_documents_read_document` | `ritemark_decks_set_deck_theme` |
   | Gemini | `mcp_ritemark_decks_read_deck` | `mcp_ritemark_decks_read_pptx_theme` | `mcp_ritemark_documents_read_document` | `mcp_ritemark_decks_set_deck_theme` |

   Use project-relative paths. Pass the Ritemark deck as `deck`, the template to the theme reader as `file`, and the template to the document reader as `path`. If a read fails or is cut short, say what you could see.
3. Offer the lighter option of giving the Ritemark deck the client's colours and fonts. If the person chooses it, confirm which deck or decks get the theme, then use `set_deck_theme` with a fresh theme name and those decks. Use the template's background, heading, text and accent colours and supported heading and text fonts. Say which values could not be matched. This option keeps the deck in Ritemark.
4. To make a PowerPoint file, open the client file as the base in an installed local tool such as Python with `python-pptx`. Inspect its masters, layouts and placeholders. Match each deck slide to a layout and fill its placeholders with editable content where possible. Keep slide order and leave skipped slides out unless the person asks to include them. Keep private comments out of the export. Use example slides as a guide and ask if it is unclear whether any should appear in the result.
5. Save a new `.pptx` in the project, such as `proposal-client.pptx` or `proposal-client-2.pptx`. Create it only if the name is free. Keep both inputs intact. Reopen the result to check the slide order, content and applied layouts. If the required tool is missing, say what the person needs on this computer. Never install software without asking first.

## Output format

In the person's language, give the new file's path or the theme you applied. Say which layouts, placeholders, fonts or slide content did not map and what you used in their place. Note anything you could not verify.

---

# Provenance

Comes with Ritemark in new projects. Edit it freely.
