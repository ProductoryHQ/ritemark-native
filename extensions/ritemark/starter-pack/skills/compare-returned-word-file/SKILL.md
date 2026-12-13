---
name: compare-returned-word-file
description: Shows what the client changed in the Word file you sent, paragraph by paragraph.
---

# Compare a returned Word file

## Process

1. Find the exact sent and returned `.docx` files in this project. Ask which files to use if it is unclear.
2. Read each file with Ritemark's Word reader. Pass the file's path within the project as `path`. Use the name available in your tool list:
   - Claude Code uses `mcp__ritemark_documents__read_document`.
   - Codex uses `read_document`.
   - OpenCode uses `ritemark_documents_read_document`, the `read_document` tool from `ritemark_documents`.
   - Gemini uses `mcp_ritemark_documents_read_document`.
3. If only the original Markdown is available, read it as a local file and say that export differences can look like edits. If a Word file cannot be read, explain why. Check the reader's status for `cut after block` or `cut in block`. If either read was cut, say the comparison is incomplete. Compare only the part covered by both reads. Leave out any paragraph cut in the middle.
4. Compare the body text paragraph by paragraph. Use matching paragraphs to line up the two versions so an insertion does not shift the rest of the comparison. Show the old and new wording for changed paragraphs. Give a nearby heading or short quote so the person can find each change.

## Output format

Say plainly, before the results, that this comparison can't see tracked changes, comments or formatting. Then name the files you compared and group the results under **Added**, **Removed** and **Changed**.

Write the report in the person's language.

Show the report in chat. If the person asks for a Markdown file, save it in the project under a fresh name, such as `word-comparison.md` or `word-comparison-2.md`. Create the file only if the name is free. Keep both source files intact.

---

# Provenance

Comes with Ritemark in new projects. Edit it freely.
