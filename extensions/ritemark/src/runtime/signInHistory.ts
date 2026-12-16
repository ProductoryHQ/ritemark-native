import type { AgentId } from '../agent/types';
import type { MementoLike } from '../guidance/guidanceStore';
import type { ReadinessChange } from './readinessHub';

/** Successful account sign-ins observed in this profile, including ones that have since ended. */
export class SignInHistory {
  private readonly observed = new Set<AgentId>();

  constructor(private readonly storage?: MementoLike) {}

  has(ai: AgentId): boolean {
    return this.observed.has(ai) || this.storage?.get(this.key(ai)) === true;
  }

  note({ ai, readiness }: ReadinessChange): boolean {
    if (!readiness.usable || readiness.how !== 'plan' || this.has(ai)) return false;
    this.observed.add(ai);
    // Independent keys let different windows record different AIs at the same time.
    void Promise.resolve(this.storage?.update(this.key(ai), true)).catch(() => {
      console.warn('[ritemark] Could not save AI sign-in history.');
    });
    return true;
  }

  private key(ai: AgentId): string {
    return `ritemark.signInHistory.${ai}`;
  }
}
