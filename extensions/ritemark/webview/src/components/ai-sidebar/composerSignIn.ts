import type { AgentId } from './types';
import type { RuntimeAvailabilities } from './runtimeAvailability';

export function canSignInFromComposer(runtimeId: AgentId, availabilities: RuntimeAvailabilities): boolean {
  const state = availabilities[runtimeId].state;
  return state === 'needs-auth' || state === 'auth-in-progress'
    || (runtimeId === 'opencode' && state === 'needs-configuration');
}

export function hasUnknownReadiness(availabilities: RuntimeAvailabilities): boolean {
  return Object.values(availabilities).some(({ state }) => state === 'checking' || state === 'error');
}

function allKnownAndNoneReady(availabilities: RuntimeAvailabilities): boolean {
  return !hasUnknownReadiness(availabilities)
    && !Object.values(availabilities).some((availability) => availability.usable);
}

export function firstSignInRuntime(availabilities: RuntimeAvailabilities): AgentId | undefined {
  if (!allKnownAndNoneReady(availabilities)) return;
  return (['codex', 'claude-code'] as const).find((id) => canSignInFromComposer(id, availabilities));
}

export function composerSendMode(
  runtimeId: AgentId,
  availabilities: RuntimeAvailabilities,
  waiting: boolean,
): 'send' | 'sign-in-and-send' | 'waiting' {
  if (waiting) return 'waiting';
  return allKnownAndNoneReady(availabilities)
    && canSignInFromComposer(runtimeId, availabilities) ? 'sign-in-and-send' : 'send';
}

/** Claude is signed in, but cannot take this turn while its plan is at its limit. */
export function limitSignInAlternative(availabilities: RuntimeAvailabilities): 'codex' | 'gemini' | undefined {
  const alternatives: RuntimeAvailabilities = {
    ...availabilities,
    'claude-code': { state: 'disabled', usable: false, detail: null },
  };
  if (composerSendMode('codex', alternatives, false) === 'sign-in-and-send') return 'codex';
  if (['disabled', 'not-installed', 'broken'].includes(alternatives.codex.state)
    && !alternatives.gemini.getAgent
    && composerSendMode('gemini', alternatives, false) === 'sign-in-and-send') return 'gemini';
}
