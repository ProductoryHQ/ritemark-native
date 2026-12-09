# Sprint 186 Scenarios

These are the manual QA matrix. `tasks.md` refers back here. Run on macOS arm64; (all) means also macOS x64 and Windows x64. "On each AI" means Claude, ChatGPT, OpenCode and Gemini.

## Feature: A role is a file (R1, R2)

### Scenario: Make Writer from the starter (all)
Given a folder with no `.agents/roles`
When the person presses + and chooses Writer, then Make Writer
Then `.agents/roles/writer/role.md` and `notes.md` exist, and Writer appears in the Team section with its face

### Scenario: A name that is not a safe folder name (negative)
Given the person types the name `../../x` or `.hidden` or a name already used
When they press Make
Then nothing is written outside `.agents/roles/`, and the sheet says why in plain words

### Scenario: A hand-edited role file
Given the person added a field Ritemark does not know to `role.md`
When they change the role's AI in the card
Then the unknown field is still in the file

### Scenario: A broken role file
Given `role.md` has broken frontmatter
When the rail loads
Then the role shows with "can't read this role file", and the file is untouched

## Feature: A role turn (R3, R4)

### Scenario: Notes are read first (each AI)
Given Writer has a note "Anna dislikes passive voice (2026-12-01)"
When a card is given to Writer: "Draft a short intro"
Then the first steps show it read its notes, and the draft avoids the passive voice

### Scenario: Runs on another AI
Given Writer runs on Gemini and the chat's AI is Claude
When the person writes to Writer
Then the turn runs on Gemini, and the head says so

### Scenario: Never is an instruction
Given Writer's Never says "Do not edit files outside drafts/"
When the approval mode is Manual and the AI asks to edit another file
Then the approval card still appears; the person decides; the form never claimed a lock

### Scenario: The Runs on AI is not ready (negative)
Given Writer runs on Gemini and Gemini is not signed in
When a card is given to Writer
Then the existing sign-in next step shows, and no other AI answers instead

## Feature: Skills reach every AI (R5)

### Scenario: The probe skill (each AI)
Given a skill in `.agents/skills/probe/` that says "Answer with the word PROBE-OK"
When each AI is asked to use the probe skill
Then each answers PROBE-OK, and Claude's own `.claude/skills` still work

## Feature: The rail (R6)

### Scenario: Status in words
Given Writer has a turn running, and Researcher has an approval card open
When the person looks at the rail and hovers over each face
Then Writer has a green dot and "Writer · working", Researcher a red badge and "Researcher · waiting for your yes"

### Scenario: The current chat
Given the person is in the Writer conversation
Then Writer's face has a ring, and no other face does

### Scenario: No roles yet
Given no roles
Then the section shows only the +, and plain chats and history are as before

### Scenario: Add Writer from the empty state
Given no roles
Then the section shows the + and a faded Writer face, and hovering the face shows "Add Writer"
And `.agents/roles/` does not exist yet
When the person clicks the faded face
Then `.agents/roles/writer/role.md` is written from the starter, the face becomes a normal Writer face, and Writer's conversation opens
And the box holds "Draft … from this folder in my voice", and nothing has been sent
When the person presses Send
Then the first turn runs as Writer

### Scenario: A face opens the latest conversation
Given Writer has two past conversations
When the person clicks Writer's face
Then the later one opens, and both show in the history with Writer's face

### Scenario: Remove a role (asks first, to the trash)
Given the role Checker
When the person right-clicks Checker's face and picks Remove from team
Then Ritemark asks first; on yes, `.agents/roles/checker/` goes to the system trash, the face leaves the rail, and Checker's past conversations stay in the history
And on Cancel nothing changes

### Scenario: Edit a role from the rail
When the person right-clicks Writer's face and picks Edit role
Then the role sheet opens with Writer's fields, and saving changes `role.md`

### Scenario: Eight roles
Given eight roles
Then six faces show and the section scrolls inside itself, while the + and the plain chats stay in view

### Scenario: Dark and light themes
Given the rail with three roles
Then faces, dot, badge and ring are readable in both themes

## Feature: The head and the card (R7)

### Scenario: A new role conversation
When the person opens a conversation with Writer
Then the head reads face, "Writer", "Claude · Sonnet · serves Anna's consulting", and the card shows notes count, last date and starting skills

### Scenario: The head opens the card
Given a Writer conversation
When the person clicks the face or the name in the head
Then Writer's card opens

### Scenario: The model menu is gone
Given a role conversation
Then the chat's model menu is not shown; changing the AI is in the card, and a chat without a role still has its model menu

## Feature: Give to and @ (R8)

### Scenario: Give a card to a role
Given the task board with a card
When the person opens Give to
Then roles are listed first, then "An AI, no role"; choosing Writer runs it, and the card shows Writer's face and name

### Scenario: @Writer in chat
When the person types @ and picks Writer, then a question
Then the turn runs as Writer

## Feature: / list and Reach table (R9)

### Scenario: The / list
Given a chat on OpenCode
When the person types /
Then project skills show as "this project" and OpenCode's commands as "OpenCode's own"

### Scenario: The Reach table
Given Settings › AI
Then rows show Ritemark's tools, the project's skills for every AI, Claude's own, and OpenCode's and Gemini's commands; the Codex and agy columns say "Manage in ChatGPT ↗" and "Manage in Gemini ↗" with no list

## Feature: Faces and hidden folder (R10, R11)

### Scenario: Offline faces
Given no network
Then every face still shows, and no request goes to DiceBear

### Scenario: Documents hides `.agents`
Given a folder with `.agents/roles` and `.agents/skills`
Then Documents does not list `.agents/`
