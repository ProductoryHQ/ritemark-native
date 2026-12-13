---
name: transcript-to-memo
description: Turns a meeting transcript in this folder into a short memo with decisions and next steps.
---

# Transcript to memo

## Process

1. Look in the folder the person chose, or the current project folder if they gave none. Find the transcript: a document saved from Transcribe (it has a `## Transcript` section), or a transcript file the person added, such as .vtt, .txt or .docx. Read a .docx with Ritemark's Word reader. Pass the file's path within the project as `path`, and use the name in your tool list:
   - Claude Code uses `mcp__ritemark_documents__read_document`.
   - Codex uses `read_document`.
   - OpenCode uses `ritemark_documents_read_document`, the `read_document` tool from `ritemark_documents`.
   - Gemini uses `mcp_ritemark_documents_read_document`.

   If several files fit and the meeting is unclear, ask which to use. If the transcript is still in Transcribe, ask the person to use **Save to document** first.
2. Read the transcript. If a matching file sits beside it, read that too. For `planning.md`, look for `planning-insights.md`. Check any suggested decisions and next steps against the transcript.
3. Summarize the meeting briefly. List decisions the group made and next steps they agreed to. Use timestamps when they help the person check a point. Leave the owner or due date cell empty when the transcript gives no clear answer.
4. Save the memo beside the transcript. Name it after the transcript with -memo, for example `planning-memo.md`, then `planning-memo-2.md` and so on. Create the file only if the name is free. If it is taken, try the next name. Tell the person where you saved it.

## Output format

- Title and a short summary.
- **Decisions** with one bullet per decision.
- **Next steps** with columns for Next step, Owner and Due date.

Write the memo in the transcript's language.

Use the transcript's filename if you cite the source. Leave the recording's full path out. Work from the saved text and keep the original files intact.

---

# Provenance

Comes with Ritemark in new projects. Edit it freely.
