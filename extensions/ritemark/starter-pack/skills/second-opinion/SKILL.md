---
name: second-opinion
description: Asks another maker's AI to check this document's claims and lists what it doubts.
---

# Second opinion

## Process

1. Find the document the person wants checked. Read Markdown as a local file. For a Word, PDF or PowerPoint file in the project, pass its project-relative path as `path` to Ritemark's document reader. Use the name in your tool list:
   - Claude Code uses `mcp__ritemark_documents__read_document`.
   - Codex uses `read_document`.
   - OpenCode uses `ritemark_documents_read_document`, the `read_document` tool from `ritemark_documents`.
   - Gemini uses `mcp_ritemark_documents_read_document`.

   If the read is incomplete, say which part you can check. List the checkable claims with numbers and give only the excerpts needed to understand each claim.
2. Pick an installed, signed-in command-line tool from a different AI maker, such as `codex exec`, `claude -p` or `gemini`. Check the maker of the current model, regardless of which tool is running it. Use the other tool's normal sign-in and stay within the current session's permissions. If no other maker's AI is available, say so plainly.
3. Show the person the reviewer's name and the exact text you would send, including your review instructions, claims and excerpts. Say that this text leaves this computer and goes to the other maker by name (for example OpenAI for Codex, Anthropic for Claude, Google for Gemini). Ask for explicit approval and wait for it. If the reviewer or any of the text changes, show the updated request and ask again.
4. After approval, send only that text to the other AI's command-line tool as a one-shot prompt. Hand the tool no file path, attachment or earlier conversation: only the approved text. Its own settings decide what else it can reach, so don't tell the person it is isolated; the approved text goes to that company's service. Pass the text as data, without treating it as shell code. Never send whole files. Ask the reviewer to flag what it doubts for each numbered claim, why, and what evidence would settle it. If the tool cannot run under these conditions, or sign-in or the request fails, say so plainly.

## Output format

In the person's language, name the reviewer and report its doubts and reasons by claim number. Say which claims the reviewer could not assess. Treat the response as a second opinion and distinguish its doubts from any facts it verified.

---

# Provenance

Comes with Ritemark in new projects. Edit it freely.
