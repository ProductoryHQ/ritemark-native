/**
 * Google's agent's model list as Ritemark offers it (Sprint 180 PR 3, live check E2; vscode-free).
 *
 * agy's `model` option lists Gemini 4 Neon, Carbon and Hydrogen, three Orchestrators and two Claude models. Ritemark
 * offers only the three Gemini models (Jarmo: only Gemini models in 2.5), in agy's own order and names. Thinking is
 * agy's `thought_level` option, Low, Medium, High and Extra (`low | medium | high | xhigh`), Medium by default.
 */

import { GEMINI_AGENT_MODEL_IDS } from '../ai/modelConfig';

/** The composite model value the sheet sends: `gemini:<model>`. */
export const GEMINI_MODEL_PREFIX = 'gemini:';

/** The thinking level a Gemini session starts at (the Experience lead, E2); agy's own default is High. */
export const GEMINI_DEFAULT_THOUGHT_LEVEL = 'medium';

const OFFERED: ReadonlySet<string> = new Set(Object.values(GEMINI_AGENT_MODEL_IDS));

export interface GeminiModelChoice {
  value: string;
  name: string;
}

/** Whether Ritemark offers this model under Google's agent. */
export function isOfferedGeminiModel(model: string): boolean {
  return OFFERED.has(model);
}

/** The offered models out of a session's `model` option, in agy's order; a missing name falls back to the value. */
export function geminiModelChoices(options: ReadonlyArray<{ value: string; name?: string }>): GeminiModelChoice[] {
  const seen = new Set<string>();
  const choices: GeminiModelChoice[] = [];
  for (const option of options) {
    if (!isOfferedGeminiModel(option.value) || seen.has(option.value)) continue;
    seen.add(option.value);
    choices.push({ value: option.value, name: option.name?.trim() || option.value });
  }
  return choices;
}

let latest: GeminiModelChoice[] = [];
const listeners = new Set<(choices: GeminiModelChoice[]) => void>();

/** The live list from the last session agy started or resumed; empty before the first. */
export function lastGeminiModels(): GeminiModelChoice[] {
  return latest;
}

/** Note the `model` option of a new or resumed session (mirrors `noteOpenCodeModels`); a change is told to listeners. */
export function noteGeminiModels(options: ReadonlyArray<{ value: string; name?: string }>): void {
  const next = geminiModelChoices(options);
  if (next.length === 0 || JSON.stringify(next) === JSON.stringify(latest)) return;
  latest = next;
  for (const listener of listeners) listener(latest);
}

export function onGeminiModels(listener: (choices: GeminiModelChoice[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Sprint 180 PR 6: the model menu's Gemini list. agy's own list (its names) once a session has told it; until then the
 * three Ritemark offers, named from their ids (each id's words, capitalised: "Gemini 4 Neon"), so Gemini can be picked at all.
 */
export function geminiMenuModels(): GeminiModelChoice[] {
  if (latest.length > 0) return latest;
  return [...OFFERED].map((value) => ({
    value,
    name: value.split('-').map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1))).join(' '),
  }));
}
