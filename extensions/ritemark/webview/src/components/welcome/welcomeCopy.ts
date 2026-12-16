/**
 * The welcome's words (Sprint 133; experience 2 and experience 32). People's
 * names for things: ChatGPT and Claude, never Codex; no "authenticated",
 * "runtime" or "workspace" in the main path.
 */

import type { MissingTool, ProviderView, WelcomeProviderId } from '../../../../src/welcome/protocol'

export const PROVIDER_NAMES: Record<WelcomeProviderId, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  opencode: 'OpenCode',
}

/**
 * Sprint 139 (R1, #496): which plans work, on the welcome's step-1 cards, Add
 * another, Ritemark Settings and the AI sheet's own sign-in cards. A fact that
 * doesn't change with sign-in, so a card keeps its line when signed in; the
 * button row says the state. One place, so the four can't drift.
 */
export const PLAN_LINES: Record<WelcomeProviderId, string> = {
  chatgpt: 'Any plan works, free included.',
  claude: 'Needs a paid plan, such as Pro or Max.',
  opencode: 'Open models, with an API key of your own.',
}

export const REOPEN_PROMPT = 'Did nothing open?'
export const REOPEN_ACTION = 'Open the page again'

export const COPY = {
  freshTitle: 'Welcome to Ritemark',
  freshLine: 'Ritemark turns a folder on your computer into a workspace where ChatGPT, Claude or open models work with you.',
  updateTitle: 'Welcome to Ritemark 2.0',
  updateLine: 'Everything you had is here: your projects, documents, task boards and chats. Ritemark now opens on a project, with your AI beside it.',
  startTitle: 'Where do you want to start?',
  stepOne: '1 · Your AI',
  stepTwo: '2 · Set up project',
  whichAi: 'Which AI do you use?',
  openCodeLine: PLAN_LINES.opencode,
  moreThanOne: 'You can use more than one.',
  apiKeys: 'API keys',
  skip: 'Skip for now',
  reopen: `${REOPEN_PROMPT} ${REOPEN_ACTION}`,
  privacyLine: 'Your documents stay on this computer. An AI reads only what you work on with it.',
  whereIsWork: 'Where is your work?',
  whereToStart: 'Where do you want to start?',
  yourAi: 'Your AI',
  addAnother: 'Add another',
  openFolder: 'Open a folder…',
  openFolderLine: 'Pick the folder that holds a project’s documents.',
  openAnotherFolder: 'Open another folder…',
  newProject: 'Start a new project',
  newProjectLine: 'Ritemark makes a folder for it in Documents.',
  sample: 'Try the sample project',
  sampleLine: 'A small leadership programme, with documents to work on.',
  projectName: 'Project name',
  create: 'Create',
  change: 'Change…',
  usageTitle: 'Share anonymous usage data to improve Ritemark',
  usageOff: 'Off. Never your documents, chats or names.',
  usageOn: 'On, as you chose in Ritemark 1. Never your documents, chats or names.',
  usageOnHere: 'On. Never your documents, chats or names. You can turn it off here or later in Settings.',
  privacyPolicy: 'Privacy Policy',
  termsOfUse: 'Terms of Use',
  offline: 'You are offline. Your sign-ins are checked when you are back online.',
  checking: 'Checking…',
  signedIn: 'Signed in',
  // Sprint 181 (#746): on an API key the AI isn't signed in. The card says only "Ready": its own line says what the AI
  // runs on, and step 2 and the status tooltip say "ready with your API key" (the Experience lead, 4 December)
  readyOnKey: 'Ready',
  setUpDone: 'Set up',
  notChecked: 'Not checked yet',
  signIn: 'Sign in',
  setUp: 'Set up',
  continue: 'Continue',
  cancel: 'Cancel',
  /** A sign-in's main button while it waits: Home's card (Sprint 156) and the AI sheet's cards (Sprint 160). */
  signingIn: 'Signing in…',
  finishThere: 'Finish there',
  tryAgain: 'Try again',
  openSettings: 'Open Settings',
  opening: 'Opening…',
} as const

/** "Your browser opened Claude's sign-in page." (experience 2, frame 2). */
export function browserOpened(id: WelcomeProviderId): string {
  return id === 'opencode' ? 'Checking your keys…' : `Your browser opened ${PROVIDER_NAMES[id]}’s sign-in page.`
}

/**
 * Frame 2's tooltips, shared with Home's card while it signs in (Sprint 156): Cancel's, and "Open the page again"'s.
 * The welcome adds the key to Cancel's, where Escape cancels.
 */
export function stopWaitingTip(id: WelcomeProviderId): string {
  return `Stop waiting for ${PROVIDER_NAMES[id]}’s sign-in`
}

export function reopenTip(id: WelcomeProviderId): string {
  return `Open ${PROVIDER_NAMES[id]}’s sign-in page again`
}

/** OpenCode's Set up, which opens the key sheet (step 1's card, the update sheet's row, Home's card). */
export const OPENCODE_SET_UP_TIP = 'Add an API key of your own for OpenCode'

/** A ready card's state, beside Continue: never "Signed in" on an API key (#746). */
export function readyState(view: ProviderView): string {
  if (view.id === 'opencode') return COPY.setUpDone
  return view.method === 'api_key' ? COPY.readyOnKey : COPY.signedIn
}

/**
 * The line above step 2's question. On an API key the AI isn't signed in, so the line never says it (#746, the
 * Experience lead, 4 December 2026): "Claude is ready with your API key"; an account sign-in keeps "Signed in to …".
 */
export function readyLine(id: WelcomeProviderId, method: 'account' | 'api_key' | null = null): string {
  if (id === 'opencode') return 'OpenCode is set up'
  return method === 'api_key' ? `${PROVIDER_NAMES[id]} is ready with your API key` : `Signed in to ${PROVIDER_NAMES[id]}`
}

/** The missing Git or Node.js line (R5; the Experience lead, 18 October). */
export function missingToolLine(tool: MissingTool): string {
  if (tool === 'restart') return 'Restart Ritemark to finish setting up Claude.'
  const name = tool === 'git' ? 'Git' : 'Node.js'
  return `Claude from this computer needs ${name}, and ${name} isn’t installed. Use Ritemark’s own Claude instead, or install ${name} and restart Ritemark.`
}

/** A provider's state for screen readers, in one sentence. */
export function spokenState(view: ProviderView): string {
  const name = PROVIDER_NAMES[view.id]
  switch (view.phase) {
    case 'checking': return `${name}: checking.`
    case 'ready': return view.id === 'opencode' ? `${name}: set up.` : view.method === 'api_key' ? `${name}: ready with your API key.` : `${name}: signed in.`
    case 'signing-in': return `${name}: ${browserOpened(view.id)}`
    case 'not-checked': return `${name}: not checked yet.`
    case 'unavailable':
    case 'sign-in': return `${name}: ${view.reason ?? (view.id === 'opencode' ? 'not set up.' : 'not signed in.')}`
  }
}
