/**
 * Sprint 180 PR 3a: THE list of agent runtimes, in the order people see them.
 *
 * Every list of runtimes in the extension host derives from this one: an
 * array becomes `RUNTIME_ORDER`, a membership check `isAgentId`, a hand-written
 * union `AgentId`, and a runtime-to-something mapping a `Record<AgentId, …>`
 * table (labels, capabilities, probe cost, catalog provider, welcome provider).
 * A new runtime is one row here and one in `AgentId`; the compiler then asks
 * for its row in each table. `registry.test.ts` refuses any other copy, with
 * one deliberate exception: the usage events' allow-list in `src/analytics/`,
 * which a new runtime enters only when its sprint says so. Whether a runtime may run without a person watching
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
