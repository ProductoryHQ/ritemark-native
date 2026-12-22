/**
 * Sprint 194: the host side of woken steps. It builds the StepScheduler with the real runtime factory, the role's
 * files, the model catalog, Ritemark's board and roles tools, and the board controller that records a draft.
 */
import type { AgentId } from '../agent/types';
import * as modelCatalog from '../ai/modelCatalog';
import * as fs from 'fs';
import * as path from 'path';
import { readRole, roleDir } from '../roles/roleFiles';
import { roleTaskSelection } from '../roles/roleTaskSelection';
import { roleTurnFor } from '../roles/roleTurn';
import { createRuntime } from '../runtime/runtimeFactory';
import { RitemarkToolsInjector } from '../runtime/RitemarkToolsInjector';
import { BOARD_TOOL_GROUP, ROLES_TOOL_GROUP, boardToolsAvailable, currentBoardController } from '../runtime/ritemarkTools';
import { ACTOR_OF_RUNTIME } from '../taskBoard/cardTypes';
import type { DaemonResultStore } from './DaemonResultStore';
import { runStep, stepRuntime, type StepRunReport, type StepRunDeps, type PhoneRunDeps } from './handlers/StepRunHandler';
import { pendingItems, rolesWithPending, roleMessagePoster, setPendingItems, settleWritesFirst, writesFirstRuntime, type WritesFirstItem } from '../roles/writesFirst';
import { StepScheduler } from './StepScheduler';
import { recordPhoneRun } from './stepRun';
import { buildByokEnv } from '../acp/acpKeyEnv';
import { claudeApiKey, readByokKeys, type SecretReader } from '../ai/providerKeys';
import { getSetupStatus } from '../agent/setup';

/** workspaceState: the local day each role last wrote first (Sprint 194 R7). */
const WRITES_FIRST_KEY = 'ritemark.writesFirst.lastPosted';

const CATALOG: Record<AgentId, 'anthropic' | 'codex' | 'opencode' | null> = {
  'claude-code': 'anthropic',
  codex: 'codex',
  opencode: 'opencode',
  gemini: null,
};

interface StepHostOptions {
  workspace: string;
  /** Where the person's provider keys are kept (the extension's SecretStorage). */
  secrets?: SecretReader;
  store: DaemonResultStore;
  /** Where writes first remembers the day each role last wrote (workspace state). */
  memory: { get<T>(key: string): T | undefined; update(key: string, value: unknown): Thenable<void> | Promise<void> };
  consentGranted(): boolean;
  enabled(): boolean;
  onRunsChanged(): void;
  /** The Toolbox redraws its Scheduled rows when a due step's wait changes (PR 4). */
  onWaitsChanged?(): void;
}

export function createStepScheduler(options: StepHostOptions): StepScheduler {
  const runsOn = (roleId: string) => {
    const entry = readRole(options.workspace, roleId);
    return entry.ok ? entry.role.runsOn : undefined;
  };
  const deps = createStepRunDeps(options.secrets);
  return new StepScheduler({
    workspace: options.workspace,
    consentGranted: options.consentGranted,
    enabled: options.enabled,
    ...(options.onWaitsChanged ? { onWaitsChanged: options.onWaitsChanged } : {}),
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
      const runtimeOf = new Map<string, StepRunReport['step']>();
      for (const report of reports) {
        const runtimeId = stepRuntime(report.step, runsOn(report.step.roleId)) ?? undefined;
        const rt = runtimeId ? { runtimeId } : {};
        const what = report.step.what;
        const outcome = report.outcome;
        // A step that drafted and then asked says both (review of #1362, Important 1).
        const found: WritesFirstItem[] = outcome.kind === 'drafted' ? [{ kind: 'drafted', what, ...rt }]
          : outcome.kind === 'dropped' ? [{ kind: 'dropped', what, why: outcome.why, ...rt }]
          : outcome.kind === 'asked' ? [...(outcome.draft ? [{ kind: 'drafted' as const, what, ...rt }] : []), { kind: 'asked', what, question: outcome.question, ...rt }]
          : [];
        runtimeOf.set(report.step.roleId, report.step);
        if (found.length) byRole.set(report.step.roleId, [...(byRole.get(report.step.roleId) ?? []), ...found]);
      }
      // Roles with things still waiting from an earlier pass get another try too (review of #1342).
      for (const roleId of rolesWithPending()) if (!byRole.has(roleId)) byRole.set(roleId, []);
      const posted = options.memory.get<Record<string, string>>(WRITES_FIRST_KEY) ?? {};
      for (const [roleId, items] of byRole) {
        // One role's failure never stops the others (review of #1342, round 2).
        try {
          const entry = readRole(options.workspace, roleId, true);
          if (!entry.ok) {
            // A role that is gone takes its waiting items with it; one that can't be read now keeps them.
            if (!('cloudOnly' in entry) && roleIsGone(options.workspace, roleId)) await setPendingItems(roleId, []);
            continue;
          }
          const step = runtimeOf.get(roleId);
          const runtimeId = writesFirstRuntime(step ? stepRuntime(step, entry.role.runsOn) : null, entry.role.runsOn?.runtime, [...items, ...pendingItems(roleId)]);
          if (!runtimeId) continue;
          await settleWritesFirst({ id: roleId, name: entry.role.name, runtimeId }, items, {
            lastPosted: (id) => posted[id],
            setLastPosted: async (id, day) => { posted[id] = day; await options.memory.update(WRITES_FIRST_KEY, { ...posted }); },
            writesFirstOn: () => entry.role.writesFirst !== false,
            post: (input) => post(input),
          });
        } catch (error) {
          console.warn(`[Ritemark] ${roleId} could not write first:`, error);
        }
      }
    },
    run: (step, runOptions) => runStep(options.workspace, step, runOptions, deps),
  });
}

/** The runtime, role context and tools shared with phone turns. */
export function createStepRunDeps(secrets?: SecretReader): StepRunDeps {
  const injector = new RitemarkToolsInjector();
  return {
    createRuntime,
    ...(secrets ? {
      keys: async () => {
        const byok = await readByokKeys(secrets);
        const anthropicApiKey = claudeApiKey((await getSetupStatus()).authMethod, byok.anthropic);
        return { byokEnv: buildByokEnv(byok), ...(anthropicApiKey ? { anthropicApiKey } : {}) };
      },
    } : {}),
    role: (workspace, roleId) => {
      const turn = roleTurnFor(workspace, roleId);
      if (!turn.ok) return { ok: false, reason: turn.reason };
      const entry = readRole(workspace, roleId);
      return { ok: true, name: turn.name, context: turn.context, runsOn: entry.ok ? entry.role.runsOn : undefined };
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
  };
}

/** PR 3b supplies the owner's delivery callback. Phone runs stay outside scheduled history and afterPass. */
export function createPhoneRunDeps(
  options: Pick<StepHostOptions, 'store' | 'memory' | 'onRunsChanged' | 'secrets'>,
  onQueuedResult: PhoneRunDeps['onQueuedResult'],
): PhoneRunDeps {
  return {
    ...createStepRunDeps(options.secrets),
    memory: options.memory,
    onQueuedResult,
    recordRun: (result) => recordPhoneRun(options.memory, result),
    markPhoneDraft: async (cardId, askAt, roleId, draft) => {
      await currentBoardController()?.markPhoneDraft(cardId, askAt, roleId, draft);
    },
  };
}

/** No role.md where the role was: it was removed from the team (a linked folder counts as gone too). */
function roleIsGone(workspace: string, roleId: string): boolean {
  const dir = roleDir(workspace, roleId);
  return !dir || !fs.existsSync(path.join(dir, 'role.md'));
}
