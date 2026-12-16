import type { AgentId } from './types';
import type { RuntimeAvailabilities } from './runtimeAvailability';

export function canSignInFromComposer(runtimeId: AgentId, availabilities: RuntimeAvailabilities): boolean {
  const state = availabilities[runtimeId].state;
  return state === 'needs-auth' || state === 'auth-in-progress'
    || (runtimeId === 'opencode' && state === 'needs-configuration');
}

export function firstSignInRuntime(availabilities: RuntimeAvailabilities): AgentId | undefined {
  if (Object.values(availabilities).some((availability) => availability.usable)) return;
  return (['codex', 'claude-code'] as const).find((id) => canSignInFromComposer(id, availabilities));
}

export function composerSendMode(
  runtimeId: AgentId,
  availabilities: RuntimeAvailabilities,
  waiting: boolean,
): 'send' | 'sign-in-and-send' | 'waiting' {
  if (waiting) return 'waiting';
  return !Object.values(availabilities).some((availability) => availability.usable)
    && canSignInFromComposer(runtimeId, availabilities) ? 'sign-in-and-send' : 'send';
}
