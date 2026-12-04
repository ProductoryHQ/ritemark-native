/**
 * The one place that answers "signed in?" and "ready?" for every AI, and announces when an answer changes (Sprint 181,
 * PR 1).
 *
 * It reads each runtime's own `readiness()` and gathers their `onDidChangeReadiness` into one event that names the
 * AI. It branches on no runtime: a new runtime that implements the two methods is in it by being in the registry.
 */

import type { AgentId } from '../agent/types';
import type { AgentRuntime } from './AgentRuntime';
import { readinessOfFailedRead, type Readiness } from './readiness';
import { RUNTIME_ORDER } from './registry';

export interface ReadinessChange {
  ai: AgentId;
  readiness: Readiness;
}

export type ReadinessRuntimes = (id: AgentId) => AgentRuntime;

export class ReadinessHub {
  private readonly _last = new Map<AgentId, Readiness>();
  private readonly _listeners = new Set<(change: ReadinessChange) => void>();
  private _unhook: Array<() => void> | null = null;

  constructor(private readonly _runtime: ReadinessRuntimes) {}

  /** The AI's answer now; `refresh` checks again instead of using a cached one. Never rejects. */
  async read(ai: AgentId, options?: { refresh?: boolean }): Promise<Readiness> {
    let answer: Readiness;
    try {
      answer = await this._runtime(ai).readiness(options);
    } catch (error) {
      answer = readinessOfFailedRead(error);
    }
    this._last.set(ai, answer);
    return answer;
  }

  /** The last answer read or announced for this AI, without checking; undefined before the first. */
  last(ai: AgentId): Readiness | undefined {
    return this._last.get(ai);
  }

  /** One event for every AI: heard when an AI's answer changes, never for one that stayed the same. */
  onDidChange(listener: (change: ReadinessChange) => void): () => void {
    this._hook();
    this._listeners.add(listener);
    return () => { this._listeners.delete(listener); };
  }

  dispose(): void {
    for (const off of this._unhook ?? []) off();
    this._unhook = null;
    this._listeners.clear();
  }

  private _hook(): void {
    if (this._unhook) return;
    this._unhook = RUNTIME_ORDER.map((ai) => this._runtime(ai).onDidChangeReadiness((readiness) => {
      this._last.set(ai, readiness);
      for (const listener of [...this._listeners]) {
        try {
          listener({ ai, readiness });
        } catch (error) {
          console.error('[ritemark] A readiness listener failed:', error);
        }
      }
    }));
  }
}
