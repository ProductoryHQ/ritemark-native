/**
 * What OpenCode's readiness reads (Sprint 181, PR 1): which provider keys are saved, as booleans only.
 *
 * `extension.ts` registers the one reader at activation, beside Claude's key reader, and says when a provider key
 * changes. `AcpRuntime.readiness()` asks it on every check. A key never leaves this module's reader: only true or false
 * comes back.
 */

import type { ByokProviderFlags } from './acpKeyEnv';

/** The four keys OpenCode reads (`providerKeys.readByokKeys`); a change to any of them can change its answer. */
export const BYOK_KEY_NAMES: readonly string[] = ['openai-api-key', 'google-ai-key', 'anthropic-api-key', 'openrouter-api-key'];

export type ByokFlagsReader = () => PromiseLike<ByokProviderFlags>;

const NO_KEYS: ByokProviderFlags = { google: false, openai: false, anthropic: false, openrouter: false };

let flagsReader: ByokFlagsReader | null = null;
const keysChangedListeners = new Set<() => void>();

function keysChanged(): void {
  for (const listener of [...keysChangedListeners]) listener();
}

export function registerByokFlagsReader(reader: ByokFlagsReader | null): void {
  flagsReader = reader;
  keysChanged();
}

/** Which provider keys are saved; none when no reader is registered (a scheduled run's own process, a test). */
export async function readByokFlags(): Promise<ByokProviderFlags> {
  return flagsReader ? await flagsReader() : NO_KEYS;
}

/** A provider key was saved or removed (SecretStorage's onDidChange, any window). */
export function byokKeyChanged(key: string): void {
  if (BYOK_KEY_NAMES.includes(key)) keysChanged();
}

export function onByokKeysChanged(listener: () => void): () => void {
  keysChangedListeners.add(listener);
  return () => { keysChangedListeners.delete(listener); };
}
