/**
 * The welcome's state and its transitions (Sprint 133, R1–R5, E2). Pure: no
 * `vscode` import. The host feeds it what each provider's check answers and
 * what the person does; the page draws what it returns.
 */

import type { UsageAnswer } from '../analytics/consent';
import type { AgentId } from '../agent/types';
import type { RuntimeAvailability } from '../runtime/availability';
import { isAgentId } from '../runtime/registry';
import type { AccountProviderId, ProviderView, WelcomeKind, WelcomeProviderId } from './protocol';
import { CHECK_TIMED_OUT, signInEnded, signInProblem, type SignInProblem } from './words';

/** A check with no answer after this shows Try again (R4: a cold first start can take 15 s). */
export const CHECK_TIMEOUT_MS = 20_000;

export const PROVIDER_ORDER: readonly WelcomeProviderId[] = ['chatgpt', 'claude', 'opencode'];

/** What one provider's check said, or that it has not said anything yet. */
export type CheckResult =
  | { kind: 'pending' }
  | { kind: 'timed-out' }
  | { kind: 'offline' }
  | { kind: 'answered'; availability: RuntimeAvailability; method: 'account' | 'api_key' | null; signInEnded: boolean };

export interface ProviderMemory {
  check: CheckResult;
  /** A sign-in the welcome started and that is still open in the browser. */
  signingIn: boolean;
  /** A sign-in the welcome is starting: its page is not open yet (VS Code may still ask whether to open it). */
  starting: boolean;
  /** A key saved from the welcome's sheet, waiting for the provider's check to say ready (R2, R3). */
  keySaved: boolean;
  /** The last sign-in's problem, shown until the next attempt. */
  problem: SignInProblem | null;
}

export function initialMemory(): ProviderMemory {
  return { check: { kind: 'pending' }, signingIn: false, starting: false, keySaved: false, problem: null };
}

/** The card or row for one provider. */
export function providerView(id: WelcomeProviderId, memory: ProviderMemory): ProviderView {
  const base = { id, reason: null, retry: false, method: null } satisfies Partial<ProviderView>;
  // Sprint 156 (#694): "Open the page again" that opened nothing says so in the waiting card's line
  if (memory.signingIn) return { ...base, phase: 'signing-in', reason: memory.problem ? signInProblem(id, memory.problem) : null };
  if (memory.starting || memory.keySaved) return { ...base, phase: 'checking' };
  const problem = memory.problem ? signInProblem(id, memory.problem) : null;
  const check = memory.check;
  switch (check.kind) {
    case 'pending':
      return { ...base, phase: 'checking', reason: problem };
    case 'timed-out':
      return { ...base, phase: 'sign-in', reason: CHECK_TIMED_OUT, retry: true };
    case 'offline':
      return { ...base, phase: 'not-checked' };
    case 'answered': {
      const { state } = check.availability;
      if (state === 'ready') return { ...base, phase: 'ready', method: check.method ?? (id === 'opencode' ? 'api_key' : 'account') };
      if (state === 'checking') return { ...base, phase: 'checking', reason: problem };
      if (state === 'auth-in-progress') return { ...base, phase: 'checking' };
      if (state === 'needs-auth' || state === 'needs-configuration') {
        return { ...base, phase: 'sign-in', reason: problem ?? (check.signInEnded ? signInEnded(id) : null) };
      }
      if (state === 'error') return { ...base, phase: 'sign-in', reason: CHECK_TIMED_OUT, retry: true };
      // not-installed, broken, disabled
      return { ...base, phase: 'unavailable', reason: signInProblem(id, 'not-ready') };
    }
  }
}

/**
 * The update sheet's rows (R10, experience 32): Claude and ChatGPT, the two
 * AIs signed in with an account, each with its state; OpenCode too once it
 * is set up. Add another offers the rest.
 */
export function updateRows(views: readonly ProviderView[]): ProviderView[] {
  return views
    .filter((view) => view.id !== 'opencode' || view.phase === 'ready')
    .sort((a, b) => updateRowOrder(a.id) - updateRowOrder(b.id));
}

function updateRowOrder(id: WelcomeProviderId): number {
  return id === 'claude' ? 0 : id === 'chatgpt' ? 1 : 2;
}

/** The provider people know each runtime by on the welcome; null for a runtime the welcome doesn't offer. A table, so a new runtime must say. */
const PROVIDER_OF_RUNTIME: Record<AgentId, WelcomeProviderId | null> = { 'claude-code': 'claude', codex: 'chatgpt', opencode: 'opencode', gemini: null };

/** Map a runtime to the provider people know it by. */
export function providerOfRuntime(runtimeId: string): WelcomeProviderId | null {
  return isAgentId(runtimeId) ? PROVIDER_OF_RUNTIME[runtimeId] : null;
}

export function runtimeOfProvider(provider: WelcomeProviderId): AgentId {
  return provider === 'claude' ? 'claude-code' : provider === 'chatgpt' ? 'codex' : 'opencode';
}

/**
 * Sprint 143 (#551, R2): the AI new chats start with (`ritemark.ai.selectedAgent`), saved when the
 * welcome is left for a project, before the window reloads: the AI the person chose on this welcome,
 * or nothing. An AI the update welcome merely found ready (`landingProvider`'s fallback) changes nothing.
 */
export function selectedAgentOnLeave(chosenOnThisWelcome: WelcomeProviderId | null): AgentId | null {
  return chosenOnThisWelcome ? runtimeOfProvider(chosenOnThisWelcome) : null;
}

export interface StepInput {
  kind: WelcomeKind;
  step: 1 | 2;
  readyProvider: WelcomeProviderId | null;
}

/**
 * A provider became ready from the welcome (R3): the fresh welcome moves to
 * step 2 and says "Signed in to …"; the update sheet only updates its row.
 */
export function afterProviderReady(state: StepInput, provider: WelcomeProviderId): StepInput {
  if (state.kind !== 'fresh') return { ...state, readyProvider: state.readyProvider ?? provider };
  return { ...state, step: 2, readyProvider: provider };
}

/** Skip for now (R2): step 2 with no AI. Step 2 has no skip. */
export function afterSkip(state: StepInput): StepInput {
  return state.kind === 'fresh' ? { ...state, step: 2, readyProvider: null } : state;
}

/**
 * Sprint 156 (PR B): whether the welcome had found an AI ready, by its own checks, as its cards show it
 * (`welcome_ai_skipped.ai_ready`). A check still running, timed out or offline is not ready.
 */
export function aiFoundReady(memories: readonly ProviderMemory[]): boolean {
  return memories.some((memory) => memory.check.kind === 'answered' && memory.check.availability.state === 'ready');
}

/**
 * A Sign in the page sent that the host has not answered yet (R15, #401): on a busy first start the host can take
 * seconds, so the card shows Checking… at once instead of a button that seems to do nothing. The host's next word
 * about that AI (any change to its card) ends the page's guess.
 */
export interface StartingSignIn {
  id: AccountProviderId;
  /** The card as it was when the person clicked. */
  seen: string;
}

export function startSignIn(providers: readonly ProviderView[], id: AccountProviderId): StartingSignIn {
  return { id, seen: JSON.stringify(providers.find((view) => view.id === id) ?? null) };
}

export function signInAnswered(providers: readonly ProviderView[], starting: StartingSignIn): boolean {
  return JSON.stringify(providers.find((view) => view.id === starting.id) ?? null) !== starting.seen;
}

export function withStartingSignIn(providers: readonly ProviderView[], starting: StartingSignIn | null): ProviderView[] {
  if (!starting) return [...providers];
  return providers.map((view) => (view.id === starting.id ? { ...view, phase: 'checking', reason: null, retry: false } : view));
}

/** Whether a provider's sign-in is the welcome's own (Claude and ChatGPT), or a set-up sheet (OpenCode). */
export function isAccountProvider(id: WelcomeProviderId): id is AccountProviderId {
  return id === 'claude' || id === 'chatgpt';
}

/** The line under step 2's options: the AI's name follows the one signed in. */
export function projectLine(readyProvider: WelcomeProviderId | null): string {
  const who = readyProvider === 'claude' ? 'Claude' : readyProvider === 'chatgpt' ? 'ChatGPT' : readyProvider === 'opencode' ? 'OpenCode' : 'Your AI';
  return `A project is a folder on this computer. ${who} works only inside it.`;
}

/**
 * Usage data on the welcome: on by default (Jarmo, 19 October: "usage data on by default, as you suggested"). With no
 * answer yet the switch shows on, and the choice is taken only when the person leaves the welcome for a project, so
 * nothing leaves the computer before then. Turning the switch off answers no at once and sends nothing; `pending` is
 * the switch as the person left it on this welcome, null while they have not touched it.
 */
export function usageSwitchOn(answer: UsageAnswer, pending: boolean | null): boolean {
  return pending ?? answer !== 'no';
}

/**
 * What leaving the welcome for a project answers: yes while the switch is on and the answer is not yes already. Only
 * step 2 and the update welcome show the switch; leaving the start sheet answers nothing.
 */
export function usageAnswerOnLeave(kind: WelcomeKind, answer: UsageAnswer, pending: boolean | null): 'yes' | null {
  return kind !== 'start' && usageSwitchOn(answer, pending) && answer !== 'yes' ? 'yes' : null;
}
