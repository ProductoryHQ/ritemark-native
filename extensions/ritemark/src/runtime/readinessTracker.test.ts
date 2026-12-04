/**
 * Sprint 181, PR 1 (#747): a runtime's answer is heard when it changes and never twice for the same answer; the
 * re-read after a change signal runs once, and only while something listens. And the hub gathers every runtime's
 * change into one event that names the AI.
 */
import assert from 'node:assert/strict';
import type { AgentId } from '../agent/types';
import type { AgentRuntime } from './AgentRuntime';
import type { Readiness } from './readiness';
import { ReadinessHub, type ReadinessChange } from './readinessHub';
import { ReadinessRecheck, ReadinessTracker } from './readinessTracker';
import { RUNTIME_ORDER } from './registry';

const ready: Readiness = { state: 'ready', usable: true, detail: null, how: 'plan' };
const signedOut: Readiness = { state: 'needs-auth', usable: false, detail: null, how: null };

async function main(): Promise<void> {
  // ── The tracker ──
  {
    const tracker = new ReadinessTracker();
    const heard: Readiness[] = [];
    assert.equal(tracker.last, null);
    assert.equal(tracker.listened, false);
    const off = tracker.onDidChange((answer) => heard.push(answer));
    assert.equal(tracker.listened, true);

    assert.equal(tracker.note(ready), true, 'the first answer counts as a change');
    assert.equal(tracker.note({ ...ready }), false, 'the same answer again is not');
    assert.equal(tracker.note(signedOut), true);
    assert.equal(tracker.note(ready), true);
    assert.deepEqual(heard, [ready, signedOut, ready]);
    assert.deepEqual(tracker.last, ready);

    // A listener that throws doesn't stop the others.
    const others: Readiness[] = [];
    const offThrow = tracker.onDidChange(() => { throw new Error('listener broke'); });
    const offOther = tracker.onDidChange((answer) => others.push(answer));
    const error = console.error;
    console.error = () => undefined;
    try {
      tracker.note(signedOut);
    } finally {
      console.error = error;
    }
    assert.deepEqual(others, [signedOut]);
    off(); offThrow(); offOther();
    assert.equal(tracker.listened, false);
    tracker.dispose();
  }

  // ── The re-read after a change signal ──
  {
    const tracker = new ReadinessTracker();
    let reads = 0;
    const recheck = new ReadinessRecheck(tracker, async () => { reads += 1; }, 20);
    recheck.schedule();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(reads, 0, 'nothing listens: no re-read');

    const off = tracker.onDidChange(() => undefined);
    recheck.schedule();
    recheck.schedule();
    recheck.schedule();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(reads, 1, 'signals close together share one re-read');

    recheck.schedule();
    recheck.dispose();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(reads, 1, 'a disposed re-read never runs');
    off();
  }

  // ── The hub ──
  {
    const trackers = new Map<AgentId, ReadinessTracker>();
    const answers = new Map<AgentId, Readiness | Error>();
    const fake = (id: AgentId): AgentRuntime => {
      if (!trackers.has(id)) trackers.set(id, new ReadinessTracker());
      const tracker = trackers.get(id)!;
      return {
        id,
        readiness: async () => {
          const answer = answers.get(id);
          if (answer instanceof Error) throw answer;
          return answer ?? signedOut;
        },
        onDidChangeReadiness: (listener: (answer: Readiness) => void) => tracker.onDidChange(listener),
        lastReadiness: () => tracker.last,
      } as unknown as AgentRuntime;
    };
    const runtimes = new Map(RUNTIME_ORDER.map((id) => [id, fake(id)] as const));
    const hub = new ReadinessHub((id) => runtimes.get(id)!);

    answers.set('codex', ready);
    assert.deepEqual(await hub.read('codex'), ready);
    assert.equal(hub.last('codex'), undefined, 'the hub keeps no copy: last is the runtime\'s own record');
    trackers.get('codex')!.note(ready);
    assert.deepEqual(hub.last('codex'), ready);
    assert.equal(hub.last('opencode'), undefined);

    answers.set('opencode', new Error('no answer'));
    assert.deepEqual(await hub.read('opencode'), { state: 'error', usable: false, detail: 'no answer', how: null }, 'a read that throws is an error, never usable');

    const heard: ReadinessChange[] = [];
    const off = hub.onDidChange((change) => heard.push(change));
    for (const id of RUNTIME_ORDER) assert.equal(trackers.get(id)!.listened, true, `${id} is heard through the hub`);
    trackers.get('claude-code')!.note(ready);
    trackers.get('claude-code')!.note(ready);
    trackers.get('codex')!.note(signedOut);
    assert.deepEqual(heard, [{ ai: 'claude-code', readiness: ready }, { ai: 'codex', readiness: signedOut }]);
    assert.deepEqual(hub.last('codex'), signedOut, 'the runtime\'s last answer');

    off();
    hub.dispose();
    for (const id of RUNTIME_ORDER) assert.equal(trackers.get(id)!.listened, false, `${id} is let go when the hub goes`);
  }

  console.log('runtime/readinessTracker and readinessHub: all assertions passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
