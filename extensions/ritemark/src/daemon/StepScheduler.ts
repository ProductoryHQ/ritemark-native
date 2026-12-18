/**
 * Sprint 194 R3, R5: wakes roles for the steps they booked.
 *
 * Every 30 s (and once at start) it reads the open steps of every role in the folder and runs the due ones, one at
 * a time, through `runStep`. A step that came due while Ritemark was closed runs once at start, marked late. A step
 * waits, and stays booked, when:
 *   - the folder's consent isn't granted, or the role's AI can't run on its own (spec R6: it runs on the person's
 *     next turn with that role instead);
 *   - today's caps are full (3 per role, 10 per project): it runs on a later day.
 * vscode-free (the host passes the pieces), so the tests drive it with a fake clock.
 */
import { listRoles } from '../roles/roleFiles';
import { listRoleSteps, type RoleStep } from '../roles/roleSteps';
import type { RoleRunsOn } from '../roles/teamTypes';
import { capabilitiesFor } from '../runtime/capabilities';
import type { TaskResult } from './ScheduledTask';
import { stepRuntime, type StepRunReport } from './handlers/StepRunHandler';
import { stepCapReached, stepTaskId } from './stepRun';

export const STEP_TICK_MS = 30_000;

export interface StepSchedulerDeps {
  workspace: string;
  consentGranted(): boolean;
  runsOn(roleId: string): RoleRunsOn | undefined;
  runs(): TaskResult[];
  run(step: RoleStep, options: { late: boolean }): Promise<StepRunReport>;
  record(report: StepRunReport): Promise<void>;
  /** After a pass that ran steps: the reports, for writes first (Sprint 194 R7). */
  afterPass?(reports: StepRunReport[]): Promise<void>;
  now?(): Date;
  enabled?(): boolean;
  /** After a pass whose waits differ from the last one's: the Toolbox redraws its Scheduled rows (PR 4). */
  onWaitsChanged?(): void;
}

export type StepWait = 'runs-with-person' | 'no-consent' | 'cap-role' | 'cap-project';

/** What Run now did (spec R9.2): it ran, the step waits and why, or nothing was there to run. */
export type RunNowResult =
  | { kind: 'ran'; report: StepRunReport }
  | { kind: 'waits'; wait: StepWait }
  | { kind: 'busy' }
  | { kind: 'off' }
  | { kind: 'gone' };

export class StepScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  private readonly startedAt: Date;
  /** Why each due step is waiting, for the Toolbox (PR 4). Keyed `<roleId>/<stepId>`. */
  readonly waits = new Map<string, StepWait>();

  constructor(private readonly deps: StepSchedulerDeps) {
    this.startedAt = this.now();
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  start(): void {
    void this.runDue();
    this.timer = setInterval(() => void this.runDue(), STEP_TICK_MS);
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  private allSteps(): RoleStep[] {
    const ids = listRoles(this.deps.workspace).flatMap((entry) => (entry.ok ? [entry.role.id] : []));
    return ids.flatMap((id) => listRoleSteps(this.deps.workspace, id));
  }

  /**
   * Runs that started but left no result (a crash or a reload) still count against today's caps: a stand-in
   * result for each step whose `ran` has no stored run.
   */
  private unrecordedRuns(runs: TaskResult[]): TaskResult[] {
    const recorded = new Set(runs.map((r) => r.taskId));
    return this.allSteps().flatMap((step) => {
      const ran = typeof step.extra.ran === 'string' ? step.extra.ran : '';
      const taskId = stepTaskId(step.roleId, step.id);
      if (!ran || recorded.has(taskId) || step.extra.withPerson) return [];
      return [{ taskId, runId: `unrecorded:${taskId}`, outcome: 'errored' as const, startedAt: new Date(ran).toISOString(), finishedAt: new Date(ran).toISOString(), durationMs: 0 }];
    });
  }

  /** Open steps of every role, oldest first. */
  openSteps(): RoleStep[] {
    // A step whose run started (`ran`) is never run again, even when a crash or a reload left it booked
    // (review of #1340, finding 4).
    return this.allSteps()
      .filter((step) => step.status === 'booked' && !step.extra.ran)
      .sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  }

  /** Run every due step that may run now, one at a time. Returns the reports, for the tests. */
  async runDue(): Promise<StepRunReport[]> {
    if (this.busy || this.deps.enabled?.() === false) return [];
    this.busy = true;
    const reports: StepRunReport[] = [];
    try {
      const now = this.now();
      const before = [...this.waits].join();
      this.waits.clear();
      for (const step of this.openSteps()) {
        if (Date.parse(step.when) > now.getTime()) continue;
        const wait = this.whyWaits(step, now);
        if (wait) { this.waits.set(`${step.roleId}/${step.id}`, wait); continue; }
        reports.push(await this.runOne(step));
      }
      // Every pass, even one that ran nothing: things that waited may be posted now (review of #1342).
      await this.deps.afterPass?.(reports);
      if ([...this.waits].join() !== before) this.deps.onWaitsChanged?.();
    } finally {
      this.busy = false;
    }
    return reports;
  }

  /**
   * The Toolbox's Run now (spec R9.2): one open step, due or not, under the same rules as a pass (R5's caps, R6).
   * A step that may not run now stays booked, and its wait is kept for its row.
   */
  async runNow(roleId: string, stepId: string): Promise<RunNowResult> {
    // The flag is the kill switch: off, Run now runs nothing either (review of #1370, nit 1).
    if (this.deps.enabled?.() === false) return { kind: 'off' };
    if (this.busy) return { kind: 'busy' };
    const step = this.openSteps().find((s) => s.roleId === roleId && s.id === stepId);
    if (!step) return { kind: 'gone' };
    this.busy = true;
    try {
      const wait = this.whyWaits(step, this.now());
      if (wait) {
        this.waits.set(`${roleId}/${stepId}`, wait);
        this.deps.onWaitsChanged?.();
        return { kind: 'waits', wait };
      }
      const report = await this.runOne(step);
      await this.deps.afterPass?.([report]);
      return { kind: 'ran', report };
    } finally {
      this.busy = false;
    }
  }

  /** Why a step may not run now (spec R5, R6), or null. */
  private whyWaits(step: RoleStep, now: Date): StepWait | null {
    const runtime = stepRuntime(step, this.deps.runsOn(step.roleId));
    if (!runtime || !capabilitiesFor(runtime).unattendedRun) return 'runs-with-person';
    if (!this.deps.consentGranted()) return 'no-consent';
    // `record` has stored each earlier run of this pass, so `runs()` already counts it.
    const runs = this.deps.runs();
    const cap = stepCapReached([...runs, ...this.unrecordedRuns(runs)], step.roleId, now);
    return cap ? (cap === 'role' ? 'cap-role' : 'cap-project') : null;
  }

  private async runOne(step: RoleStep): Promise<StepRunReport> {
    const report = await this.deps.run(step, { late: Date.parse(step.when) < this.startedAt.getTime() });
    await this.deps.record(report);
    return report;
  }
}
