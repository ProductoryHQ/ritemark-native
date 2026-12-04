/**
 * Sprint 180 PR 3a: THE list of agent runtimes, in the order people see them.
 *
 * Every list of runtimes in the extension host derives from this one (task
 * board, guidance, Home, conversations, availability, the AI status item, the
 * sidebar's runtime map). A new runtime is one row here, one in `AgentId`, and
 * one in each `Record<AgentId, …>` table (labels, capabilities), which the
 * compiler then demands. Whether a runtime may run without a person watching
 * (Flows, scheduled agents) is `unattendedRun` in `capabilities.ts`, never a
 * list of its own.
 *
 * The webview keeps its own copies of the list until Sprint 180 PR 6.
 */
import type { AgentId } from '../agent/types';

export const RUNTIME_ORDER = ['claude-code', 'codex', 'opencode'] as const satisfies readonly AgentId[];

/** Fails to compile when an `AgentId` is missing from `RUNTIME_ORDER`. */
type Unlisted = Exclude<AgentId, (typeof RUNTIME_ORDER)[number]>;
const everyRuntimeListed: [Unlisted] extends [never] ? true : Unlisted = true;
void everyRuntimeListed;

export function isAgentId(value: unknown): value is AgentId {
  return (RUNTIME_ORDER as readonly unknown[]).includes(value);
}
