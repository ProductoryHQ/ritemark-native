---
name: on-client-word-template
description: Puts this document into the client's own Word template, with its styles.
---

# On the client's Word template

## Process

1. Find the source Markdown document and the client's `.docx` or `.dotx` in the project. Ask which files to use if it is unclear.
2. Read the Markdown as a local file. Read the template's headings with Ritemark's Word reader. If its status says `cut after block` or `cut in block`, say that only part of the template was read. Pass the file's path within the project as `path`, and use the name in your tool list:
   - Claude Code uses `mcp__ritemark_documents__read_document`.
   - Codex uses `read_document`.
   - OpenCode uses `ritemark_documents_read_document`, the `read_document` tool from `ritemark_documents`.
   - Gemini uses `mcp_ritemark_documents_read_document`.

   For a `.dotx`, use a local tool that can create a `.docx` from it, or ask the person to open a new document from the template in Word and save a `.docx` copy in the project. Read that copy. If the read is cut short or the template has no sample headings, explain what the reader could see.
3. Use an installed local tool to inspect the client's template's style and numbering definitions. Map each Markdown heading level and each ordered or unordered list level to the client's paragraph styles and numbering. Check the template's body style too. Ask which style to use if the match is unclear and would change the result.
4. Create a new `.docx` based on the client's template. Use Pandoc with `--reference-doc` if its style mapping fits, or a tool such as Python with `python-docx` to apply the actual styles and numbering. If the required tool is missing, say what the person needs on this computer. Never install software without asking first. Use a fresh project filename, such as `proposal-client.docx` or `proposal-client-2.docx`. Create it only if the name is free. Keep the Markdown and template intact.
5. Reopen the result and check that its text, heading levels and list structure came through. Check the applied style names and numbering against the mapping. Note anything you could not verify.

## Output format

In the person's language, give the new file's path, what software or template copy is needed, and which styles or content did not map. Name any fallback styles you used.

---

# Provenance

Comes with Ritemark in new projects. Edit it freely.
