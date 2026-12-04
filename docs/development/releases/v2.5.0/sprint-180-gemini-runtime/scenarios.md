# Sprint 180 Scenarios

These are the manual QA matrix. `tasks.md` refers back here. Every scenario runs on macOS arm64; those marked (all) also run on macOS x64 and Windows x64.

## Feature: Gemini beside the others (R1)

### Scenario: Pick Gemini and get an answer (all)
Given a folder is open and the person is signed in to Google through Gemini
When they choose Gemini in the runtime choice, type a question about a file and send
Then Gemini answers in the conversation
And the conversation stays on Gemini after Ritemark restarts

### Scenario: Two conversations stay apart
Given two conversations, one on Gemini and one on Claude
When both run at once
Then neither receives the other's text, approvals or errors

### Scenario: A saved model that is gone
Given a chat saved with a Gemini model the account no longer lists
When the person sends a message
Then the usual substitution notice names the model used instead

## Feature: Finding or getting Google's agent (R2)

### Scenario: Use the person's own agy
Given `agy` is installed and signed in from the person's terminal
When they pick Gemini
Then Ritemark uses that binary, shows "signed in", and changes nothing in it

### Scenario: Download on request (all)
Given no agent is on the machine
When the person chooses "Get Google's agent"
Then Ritemark downloads Google's release into its user-data folder, checks the SHA-512 against Google's manifest, unpacks it and shows its version
And nothing is written inside the Ritemark app folder

### Scenario: Tampered download (negative)
Given the downloaded file's hash does not match the manifest
When Ritemark checks it
Then the file is deleted, nothing is unpacked or started, and the message says the download did not match Google's list

### Scenario: A URL outside Google's channel (negative)
Given a manifest entry that points outside `storage.googleapis.com/antigravity-public/antigravity-cli/`
When Ritemark reads it
Then it refuses to download and says why

### Scenario: A version Ritemark cannot work with (negative)
Given a person's own agent answers `initialize` with a different name or no `oauth-personal`
When they pick Gemini
Then Ritemark names the version and does not start a session

### Scenario: Update on request only
Given a downloaded copy
When a newer release exists
Then Ritemark offers "Update" and changes nothing until the person says so

### Scenario: Google's signature does not match
Given a downloaded or PATH `agy` whose code signature is missing or not Google LLC's (Team ID `EQHXZ8M8AV` on macOS, Authenticode publisher Google LLC on Windows)
When Ritemark is about to launch it for the first time
Then it refuses to launch, deletes a staged download, and says plainly that the agent isn't Google's own

## Feature: Sign-in and sign-out (R3)

### Scenario: First sign-in
Given the agent is found and the person is not signed in
When they choose "Sign in with Google" and accept the notice
Then the agent opens the default browser
And Ritemark shows "Waiting for your browser" and never shows the link
And after Google's page finishes, Ritemark shows "Signed in"

### Scenario: Closing the browser tab (negative)
Given sign-in is waiting
When the person closes the tab and cancels
Then Ritemark shows "Sign-in was cancelled" with a button to try again

### Scenario: Ritemark never touches the token (negative, audit)
Given a full sign-in, a prompt and a sign-out
When the extension host's code and its traces are searched
Then no read of the keychain, of `~/.gemini` credentials or of a token file occurs, and no request goes to Google's quota endpoints

### Scenario: Sign out
Given the person is signed in
When they choose "Sign out"
Then the agent's own logout runs, the Keychain item is gone (E1) and the next message asks for sign-in

## Feature: Approvals and edits (R4)

### Scenario: Manual mode asks first
Given Manual mode and a file open in the folder
When the person asks Gemini to change a heading
Then an approval card names the file and the change
And nothing changes on disk until they press Approve
And after Approve the file changes in the project and the turn lists it as changed

### Scenario: Reject
Given the same card
When the person presses Reject
Then the file is unchanged and the agent is told the change was refused

### Scenario: Diffs, not whole files
Given the runtime started with no `writeTextFile`
When Gemini edits one paragraph of a long document
Then the edit arrives as a diff and the rest of the file is untouched

### Scenario: Auto mode
Given Auto mode
When Gemini edits a file
Then it is allowed without a card, as for OpenCode, and the changed file is listed

### Scenario: Edit outside the folder (negative)
Given Gemini is asked to write to a path outside the project folder
When the request arrives
Then the outcome matches what E3 recorded: it is refused or asked about in Manual mode, and the sprint does not ship if it can happen silently

### Scenario: Open document
Given the document is open in the editor with unsaved edits
When Gemini changes the file on disk
Then the editor shows the change without losing the person's unsaved text

### Scenario: Plan-first is not offered
Given Gemini is chosen
Then the Plan chip is not shown

## Feature: Ritemark's tools (R5)

### Scenario: Board card
Given a window with a task board
When the person asks Gemini to add a card
Then the card appears, without an approval prompt, recorded as made by Gemini

### Scenario: Browser tool on macOS
Given the browser flag is on and macOS
When Gemini opens a page
Then the page loads through the one browser tool, with no approval prompt

### Scenario: Browser tool where not allowed (negative)
Given Windows, or the flag off
Then the browser tools are not offered to Gemini and it says so if asked

## Feature: Models and thinking (R6)

### Scenario: Plan decides the list
Given a paid Pro account
Then the model list includes Neon and its thinking levels
Given a free account and a Workspace account
Then each sees only what the agent lists

### Scenario: Thinking level applied
Given Neon is chosen
When the person picks High
Then the agent's `thought_level` is set to High before the prompt
And if the agent refuses the value, the turn runs on Auto and the person is told

## Feature: Failures (R7)

### Scenario: Quota used up
Given the plan's quota is spent
When the person sends a message
Then Ritemark says the plan's limit is reached, when Google's agent says it resets if known, and what the overage setting may cost

### Scenario: No subscription for the model
Given a free account picks a paid model
Then the message says the model needs a paid Google plan

### Scenario: Region not supported
Then the message says Antigravity is not available where the account is

### Scenario: Access suspended
Given Google answers with the suspension page
Then Ritemark says Google suspended Antigravity access for this account, points to Google's appeal page and offers another AI

### Scenario: Agent missing or crashed
Given the binary is deleted, or the process exits during a turn
Then the message says what happened and offers to find or get the agent, or to continue with another AI, and the next turn starts a fresh process

### Scenario: Failure delivered as chat text (negative)
Given the agent ends a turn with an error written as a chat message
Then Ritemark shows a failure, not an answer

## Feature: Interactive only (R8)

### Scenario: Flows
Given a Flow with an AI step
Then Gemini is not in the step's engine choices

### Scenario: Scheduled agent
Given a scheduled agent
Then Gemini is not offered, and a saved schedule naming Gemini does not run and says why

### Scenario: OpenCode unchanged
Given OpenCode with a Gemini API key
Then it starts with the same command, arguments, environment and `initialize` payload as before this sprint, and still advertises its file capabilities

### Scenario: On by default, no flag (Jarmo, 4 December)
Given a fresh install with no settings changed
Then Gemini appears in every interactive runtime split button
And no Google agent is started and nothing reaches Google before the person signs in and has accepted the notice

## Feature: The notice (R9)

### Scenario: Before the first sign-in
Given the person has not seen the notice
When they choose Sign in
Then the notice shows first, and Sign in continues only after they accept
And it can be read later in Settings

### Scenario: Notice text changes
Given an accepted older notice
Then the new text shows before the next sign-in

## Feature: Ready for roles (R10)

### Scenario: No sheet
Given a test with no webview
When `createRuntime('gemini')` is created and `getStatus()` called
Then it reports binary, version and sign-in state, and a session can be created and prompted with callbacks only
