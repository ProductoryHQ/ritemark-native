/**
 * One runtime's last readiness answer, and who hears when it changes (Sprint 181, PR 1, #747).
 *
 * Every adapter notes each answer it reads, wherever the read came from (a surface, a sign-in's poll, a refreshed
 * check). Listeners hear an answer only when it differs from the last one (`sameReadiness`), so a refreshed check
 * that changes the answer always tells every place, and one that doesn't tells none.
 */

import { sameReadiness, type Readiness } from './readiness';

export type ReadinessListener = (answer: Readiness) => void;

export class ReadinessTracker {
  private _last: Readiness | null = null;
  private readonly _listeners = new Set<ReadinessListener>();

  /** The last answer noted, or null before the first. */
  get last(): Readiness | null {
    return this._last;
  }

  /** Whether anything listens; an adapter re-reads after its own change signals only then. */
  get listened(): boolean {
    return this._listeners.size > 0;
  }

  /** Store an answer; tell the listeners when it differs from the last (the first answer counts as a change). */
  note(answer: Readiness): boolean {
    const changed = this._last === null || !sameReadiness(this._last, answer);
    this._last = answer;
    if (!changed) return false;
    for (const listener of [...this._listeners]) {
      try {
        listener(answer);
      } catch (error) {
        console.error('[ritemark] A readiness listener failed:', error);
      }
    }
    return true;
  }

  onDidChange(listener: ReadinessListener): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  dispose(): void {
    this._listeners.clear();
  }
}

/**
 * Read again once, a short while after a change signal, while anything listens. Signals that arrive close together
 * (a sign-in's end and its key save) share the one read.
 */
export class ReadinessRecheck {
  private _timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly _tracker: ReadinessTracker,
    private readonly _read: () => Promise<unknown>,
    private readonly _delayMs = 250,
  ) {}

  schedule(): void {
    if (!this._tracker.listened || this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      void this._read().catch(() => undefined);
    }, this._delayMs);
  }

  dispose(): void {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
  }
}
