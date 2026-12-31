import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { Scheduler } from './Scheduler';
import { DaemonResultStore } from './DaemonResultStore';
import { DaemonStatusEvents } from './DaemonStatusEvents';
import { isEnabled } from '../features/featureGate';
import { getConsentState, setConsentState, type ConsentState } from './workspaceConsent';
import { setRoleToolHost } from '../runtime/ritemarkTools';
import { createStepScheduler } from './stepHost';
import { setWritesFirstMemory } from '../roles/writesFirst';
import { setStepConsentDecider } from '../roles/stepConsent';
import { readRole } from '../roles/roleFiles';
import type { StepScheduler } from './StepScheduler';
import { startPhoneService, type PhoneService } from '../phone/phoneService';

export interface DaemonController {
  store: DaemonResultStore;
  /** Register a listener fired whenever run history changes (for UI refresh). */
  onRunsChanged(listener: () => void): void;
  scheduler?: Scheduler;
  /** Sprint 194: wakes roles for the steps they booked. */
  stepScheduler?: StepScheduler;
  /** Sprint 107 R2: per-workspace consent for schedule-triggered runs. */
  getConsent(): ConsentState;
  setConsent(state: ConsentState): Thenable<void>;
}

/**
 * Minimal surface the daemon needs to reveal a scheduled run in the UI, without
 * coupling the daemon to the Agent Library view. Implemented by
 * AgentLibraryViewProvider; supplied lazily because the provider is created
 * after initDaemon() runs.
 */
export interface ScheduledRunRevealer {
  revealScheduled(taskId?: string, runId?: string): void;
}

let scheduler: Scheduler | undefined;
let stepScheduler: StepScheduler | undefined;
let phoneService: PhoneService | undefined;

export async function stopPhoneService(): Promise<void> {
  const service = phoneService;
  phoneService = undefined;
  await service?.stop();
}

export function initDaemon(
  context: vscode.ExtensionContext,
  getRevealer?: () => ScheduledRunRevealer | null | undefined
): DaemonController {
  const store = new DaemonResultStore(context.workspaceState);
  const runsChanged = new vscode.EventEmitter<void>();
  context.subscriptions.push(runsChanged);

  const workspaceFolders = vscode.workspace.workspaceFolders;
  const workspacePath = workspaceFolders?.length ? workspaceFolders[0].uri.fsPath : undefined;

  // Gated on the 'scheduled-tasks-daemon' flag. When the flag is off the
  // scheduler is never created: no workspace scan, no cron timers, no runs.
  // The store + commands remain so the UI degrades cleanly.
  // Sprint 107 R2 (D1 Option A + D2 grandfather): schedule-triggered runs are
  // armed only with per-workspace consent; existing run history counts as
  // consent (grandfathered).
  const consentOf = () => getConsentState(context.workspaceState, store);
  // Sprint 194: the roles tools (book_step) book into this folder and tell the role whether its step can run alone.
  setRoleToolHost(() => (workspacePath ? {
    workspacePath: () => workspacePath,
    consent: consentOf,
    roleName: (roleId) => { const entry = readRole(workspacePath, roleId); return entry.ok ? entry.role.name : undefined; },
  } : null));
  // Sprint 194 R2: the answer to the booking reply's question is the folder's consent (Sprint 107).
  setStepConsentDecider(async (answer) => {
    await setConsentState(context.workspaceState, answer === 'allow' ? 'granted' : 'declined');
    scheduler?.rearmAll();
    runsChanged.fire();
  });
  context.subscriptions.push({ dispose: () => setStepConsentDecider(null) });
  context.subscriptions.push({ dispose: () => setRoleToolHost(() => null) });

  let status: DaemonStatusEvents | undefined;
  if (workspacePath && isEnabled('scheduled-tasks-daemon')) {
    status = new DaemonStatusEvents(context, store);
    scheduler = new Scheduler(
      context, store, status, workspacePath, () => runsChanged.fire(),
      () => consentOf() === 'granted'
    );
    scheduler.start();
    // Sprint 194: roles' booked steps, under the same consent and flag.
    setWritesFirstMemory(context.workspaceState);
    stepScheduler = createStepScheduler({
      workspace: workspacePath,
      secrets: context.secrets,
      store,
      memory: context.workspaceState,
      consentGranted: () => consentOf() === 'granted',
      enabled: () => isEnabled('scheduled-tasks-daemon'),
      onRunsChanged: () => runsChanged.fire(),
      onWaitsChanged: () => runsChanged.fire(),
    });
    stepScheduler.start();

    // One-shot, non-blocking opt-in toast: only when this workspace defines
    // schedule-eligible agents and no decision has been made yet.
    if (scheduler.entryCount > 0 && consentOf() === 'undecided') {
      const n = scheduler.entryCount;
      void vscode.window.showInformationMessage(
        n === 1
          ? 'This folder defines 1 scheduled AI agent. Allow it to run automatically on its schedule?'
          : `This folder defines ${n} scheduled AI agents. Allow them to run automatically on their schedules?`,
        'Allow', 'Not now'
      ).then((choice) => {
        if (choice === 'Allow') {
          void setConsentState(context.workspaceState, 'granted').then(() => scheduler?.rearmAll());
        } else if (choice === 'Not now') {
          // Declined — no re-prompt nagging; reversible any time from the
          // Agent Library's scheduled-agents section.
          void setConsentState(context.workspaceState, 'declined');
        }
      });
    }
  }

  if (workspacePath) {
    phoneService = startPhoneService(context, workspacePath, store, () => runsChanged.fire());
    context.subscriptions.push({ dispose: () => { void stopPhoneService(); } });
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('ritemark.daemon.showScheduledRuns', () => {
      const revealer = getRevealer?.();
      if (revealer) {
        revealer.revealScheduled();
      } else {
        void vscode.commands.executeCommand('ritemark.agentLibraryView.focus');
      }
    }),
    vscode.commands.registerCommand('ritemark.daemon.openResult', (taskId: string, runId: string) => {
      const revealer = getRevealer?.();
      if (revealer) {
        revealer.revealScheduled(taskId, runId);
      } else {
        void vscode.commands.executeCommand('ritemark.agentLibraryView.focus');
      }
    }),
    vscode.commands.registerCommand('ritemark.daemon.approveScheduledAction', async (taskId: string, runId: string) => {
      const blockedResult = await store.getBlockedResult(taskId, runId);
      if (!blockedResult?.blockedAction) {
        vscode.window.showWarningMessage('Blocked run not found — it may have already been superseded.');
        return;
      }

      const entry = scheduler?.getEntry(taskId);
      if (!entry) {
        vscode.window.showWarningMessage('Scheduled task not found — the agent file may have been removed or disabled.');
        return;
      }

      const { blockedAction } = blockedResult;
      const label = entry.config.label || taskId;
      const actionDesc = blockedAction.kind === 'file-write'
        ? `Write file:\n${blockedAction.target}`
        : `Run shell command:\n${blockedAction.target}`;

      // Modal confirmation so the user sees exactly what they are approving
      // before anything runs. Cancel is added automatically by VS Code.
      const choice = await vscode.window.showWarningMessage(
        `Approve blocked action for "${label}"?`,
        {
          modal: true,
          detail: `${actionDesc}\n\nApproving re-runs the agent from the start with this single action allowed. Future scheduled runs stay restricted.`,
        },
        'Approve & re-run'
      );
      if (choice !== 'Approve & re-run') {
        return;
      }

      const oneTimeAllowList = [{ kind: blockedAction.kind, target: blockedAction.target }];
      const ctx = {
        workspacePath: workspacePath ?? '',
        extensionContext: context,
      };

      // Same live feedback as a normal scheduled run: spinner while running,
      // completion/blocked/errored toast at the end.
      status?.emitRunStarted(label);
      let newResult;
      try {
        newResult = await entry.task.run(ctx, { oneTimeAllowList });
      } catch (err) {
        const now = new Date().toISOString();
        newResult = {
          taskId,
          runId: crypto.randomUUID(),
          outcome: 'errored' as const,
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
          errorMessage: err instanceof Error ? err.message : String(err),
        };
      }
      await store.append(newResult);
      await store.supersede(taskId, runId, newResult.runId);
      runsChanged.fire();

      switch (newResult.outcome) {
        case 'completed':
          status?.emitRunCompleted(taskId, newResult.runId, newResult);
          break;
        case 'blocked':
          status?.emitRunBlocked(taskId, newResult.runId, newResult);
          break;
        case 'errored':
          status?.emitRunErrored(taskId, newResult);
          break;
      }
    }),
    { dispose: () => { scheduler?.stop(); stepScheduler?.stop(); setWritesFirstMemory(null); } }
  );

  return {
    store,
    scheduler,
    stepScheduler,
    onRunsChanged: (listener) => {
      context.subscriptions.push(runsChanged.event(listener));
    },
    getConsent: consentOf,
    setConsent: (state) => {
      const done = setConsentState(context.workspaceState, state);
      return done.then(() => {
        // Re-register entries so armed/disarmed reflects the new decision.
        scheduler?.rearmAll();
        runsChanged.fire();
      });
    },
  };
}
