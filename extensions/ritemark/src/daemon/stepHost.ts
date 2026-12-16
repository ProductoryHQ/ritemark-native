/**
 * Sprint 194: the host side of woken steps. It builds the StepScheduler with the real runtime factory, the role's
 * files, the model catalog, Ritemark's board and roles tools, and the board controller that records a draft.
 */
import type { AgentId } from '../agent/types';
import * as modelCatalog from '../ai/modelCatalog';
import { readRole } from '../roles/roleFiles';
import { roleTaskSelection } from '../roles/roleTaskSelection';
import { roleTurnFor } from '../roles/roleTurn';
import { createRuntime } from '../runtime/runtimeFactory';
import { RitemarkToolsInjector } from '../runtime/RitemarkToolsInjector';
import { BOARD_TOOL_GROUP, ROLES_TOOL_GROUP, boardToolsAvailable, currentBoardController } from '../runtime/ritemarkTools';
import { ACTOR_OF_RUNTIME } from '../taskBoard/cardTypes';
import type { DaemonResultStore } from './DaemonResultStore';
import { runStep, stepRuntime, type StepRunReport } from './handlers/StepRunHandler';
import { offerWritesFirst, roleMessagePoster, type WritesFirstItem } from '../roles/writesFirst';

/** workspaceState: the local day each role last wrote first (Sprint 194 R7). */
const WRITES_FIRST_KEY = 'ritemark.writesFirst.lastPosted';
import { StepScheduler } from './StepScheduler';

const CATALOG: Record<AgentId, 'anthropic' | 'codex' | 'opencode' | null> = {
  'claude-code': 'anthropic',
  codex: 'codex',
  opencode: 'opencode',
  gemini: null,
};

export function createStepScheduler(options: {
  workspace: string;
  store: DaemonResultStore;
  /** Where writes first remembers the day each role last wrote (workspace state). */
  memory: { get<T>(key: string): T | undefined; update(key: string, value: unknown): Thenable<void> | Promise<void> };
  consentGranted(): boolean;
  enabled(): boolean;
  onRunsChanged(): void;
}): StepScheduler {
  const injector = new RitemarkToolsInjector();
  const runsOn = (roleId: string) => {
    const entry = readRole(options.workspace, roleId);
    return entry.ok ? entry.role.runsOn : undefined;
  };
  return new StepScheduler({
    workspace: options.workspace,
    consentGranted: options.consentGranted,
    enabled: options.enabled,
    runsOn,
    runs: () => options.store.getAllRuns(1000),
    record: async (report) => {
      await options.store.append(report.result);
      options.onRunsChanged();
    },
    afterPass: async (reports) => {
      const post = roleMessagePoster();
      if (!post) return;
      const byRole = new Map<string, WritesFirstItem[]>();
      const stepOf = new Map<string, StepRunReport['step']>();
      for (const report of reports) {
        const item: WritesFirstItem | null = report.outcome.kind === 'drafted'
          ? { kind: 'drafted', what: report.step.what }
          : report.outcome.kind === 'dropped' ? { kind: 'dropped', what: report.step.what, why: report.outcome.why } : null;
        if (!item) continue;
        byRole.set(report.step.roleId, [...(byRole.get(report.step.roleId) ?? []), item]);
        stepOf.set(report.step.roleId, report.step);
      }
      const posted = options.memory.get<Record<string, string>>(WRITES_FIRST_KEY) ?? {};
      for (const [roleId, items] of byRole) {
        const entry = readRole(options.workspace, roleId);
        if (!entry.ok) continue;
        const runtimeId = stepRuntime(stepOf.get(roleId)!, entry.role.runsOn);
        if (!runtimeId) continue;
        await offerWritesFirst({ id: roleId, name: entry.role.name, runtimeId }, items, {
          lastPosted: (id) => posted[id],
          setLastPosted: async (id, day) => { posted[id] = day; await options.memory.update(WRITES_FIRST_KEY, { ...posted }); },
          writesFirstOn: () => entry.role.writesFirst !== false,
          post: (input) => post(input),
        });
      }
    },
    run: (step, runOptions) => runStep(options.workspace, step, runOptions, {
      createRuntime,
      role: (workspace, roleId) => {
        const turn = roleTurnFor(workspace, roleId);
        if (!turn.ok) return { ok: false, reason: turn.reason };
        return { ok: true, name: turn.name, context: turn.context, runsOn: runsOn(roleId) };
      },
      select: (runtime, roleRunsOn) => {
        const provider = CATALOG[runtime];
        const defaultModel = () => runtime === 'claude-code'
          ? modelCatalog.getDefault('anthropic', 'claude-code')
          : runtime === 'codex' ? modelCatalog.getDefault('codex', 'codex') : null;
        return roleTaskSelection(runtime, roleRunsOn, {
          findModel: (id) => (provider ? modelCatalog.getModel(provider, id)?.id : id),
          defaultModel,
          preferredModel: defaultModel,
        });
      },
      groups: () => [...(boardToolsAvailable() ? [BOARD_TOOL_GROUP] : []), ROLES_TOOL_GROUP],
      injector,
      recordDraft: async (cardId, draftRelPath, runtime, line) => {
        const board = currentBoardController();
        if (!board) return;
        const { cards } = await board.snapshot();
        const card = cards.find((c) => c.id === cardId);
        if (!card) return;
        const actor = ACTOR_OF_RUNTIME[runtime];
        const files = card.files.map((f) => f.path);
        if (!files.includes(draftRelPath)) await board.update(cardId, { files: [...files, draftRelPath] }, actor);
        await board.reportResult(cardId, actor, { summary: line });
      },
    }),
  });
}
