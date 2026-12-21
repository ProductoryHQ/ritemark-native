/**
 * TurnFailureCard — Sprint 139 (#376, R3–R5): a failed turn, for Claude,
 * ChatGPT and OpenCode alike. One sentence, once, with one way on.
 *
 * The host's one classifier names the failure's kind and data
 * (`errorKind`, `errorDetail`); this draws the card from them, live and after
 * a restart, and never reads the provider's raw text. A failure with no card (no
 * kind: a chat saved by 2.0) shows its one sentence as a line. Claude's
 * sign-in cards stay in AgentResponse.
 */

import { Icon, type PhosphorIconName } from '../ui/Icon';
import { FailureFeedbackLink } from './FailureFeedbackLink';
import { RuntimeNotice } from './RuntimeNotice';
import { useActiveConversation, useAISidebarStore } from './store';
import { limitSignInAlternative } from './composerSignIn';
import { defaultCodexModelId } from './modelPresentation';
import { anotherOpenCodeModel, deriveRuntimeAvailabilities, listReadyAlternatives, openCodeLabel, resolveAvailableRuntimeModel, stillLimitedOpenCodeModels } from './runtimeAvailability';
import { vscode } from '../../lib/vscode';
import { aiName, turnFailureCard, type ModelNames } from '../../../../src/runtime/turnFailureCopy';
import type { AgentId, ModelOption, RuntimeErrorDetail, RuntimeErrorKind } from './types';

function findModel(models: ModelOption[], id: string): ModelOption | undefined {
  return models.find((model) => model.id === id || model.resolvedModel === id || model.aliases?.includes(id));
}

const ACTION_ICONS: Record<string, PhosphorIconName> = {
  'sign-in': 'sign-in',
  'open-key-settings': 'key',
  'use-model': 'arrows-clockwise',
  'use-runtime': 'chat-circle',
  'open-billing': 'arrow-square-out',
  'open-link': 'arrow-square-out',
};

/**
 * Another AI that is ready now, with the model this chat would use with it, or
 * null. The signed-out card's Use ChatGPT and the plan limit's Continue with
 * both take it, so the two offer the same AI the same way. Claude's newest
 * plan-limit card can also ask for a composer-sign-in alternative if none is ready.
 */
export function useReadyAlternative(runtimeId: AgentId, allowSignIn = false): { runtimeId: AgentId; modelId: string; signIn?: true } | null {
  // Sprint 180 PR 6: Gemini's readiness, as the host sends it
  const geminiAvailability = useAISidebarStore((s) => s.geminiAvailability);
  const runtimeHydration = useAISidebarStore((s) => s.runtimeHydration);
  const setupStatus = useAISidebarStore((s) => s.setupStatus);
  const codexStatus = useAISidebarStore((s) => s.codexStatus);
  const opencodeEnabled = useAISidebarStore((s) => s.opencodeEnabled);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  const byokProviderModels = useAISidebarStore((s) => s.byokProviderModels);
  const geminiModels = useAISidebarStore((s) => s.geminiModels);
  const models = useAISidebarStore((s) => s.models);
  const codexModels = useAISidebarStore((s) => s.codexModels);
  const conversation = useActiveConversation();

  const availabilities = deriveRuntimeAvailabilities({
    runtimeHydration,
    geminiAvailability: geminiAvailability ?? undefined,
    setupStatus,
    codexStatus,
    opencodeEnabled,
    acpProviders,
    byokProviderModels,
  });
  const ready = listReadyAlternatives(availabilities, runtimeId)[0];
  const signIn = !ready && allowSignIn ? limitSignInAlternative(availabilities) : undefined;
  const candidate = ready ?? signIn;
  if (!candidate) return null;
  const modelId = resolveAvailableRuntimeModel(candidate, {
    claude: conversation.selectedModel,
    codex: conversation.codexSelectedModel,
    opencode: conversation.opencodeSelectedModel,
    gemini: conversation.geminiSelectedModel,
  }, {
    claude: models,
    codex: codexModels,
    opencode: byokProviderModels,
    acpProviders,
    gemini: geminiModels,
  });
  return signIn ? { runtimeId: signIn, modelId: modelId ?? '', signIn: true } : modelId ? { runtimeId: candidate, modelId } : null;
}

export function TurnFailureCard({
  runtimeId,
  error,
  errorKind,
  errorDetail,
  isLatest,
  userPrompt,
  turnId,
}: {
  runtimeId: AgentId;
  error: string;
  errorKind?: RuntimeErrorKind;
  errorDetail?: RuntimeErrorDetail;
  /** Only the newest turn offers a way on; an older one says what happened. */
  isLatest: boolean;
  /** Sprint 143 (#544): the turn's message, which the busy card's Continue with puts back in the box. */
  userPrompt?: string;
  turnId?: string;
}) {
  const models = useAISidebarStore((s) => s.models);
  const codexModels = useAISidebarStore((s) => s.codexModels);
  const byokProviderModels = useAISidebarStore((s) => s.byokProviderModels);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  const defaultClaudeModel = useAISidebarStore((s) => s.defaultClaudeModel);
  const selectRuntimeModel = useAISidebarStore((s) => s.selectRuntimeModel);
  const continueWithAlternative = useAISidebarStore((s) => s.continueWithAlternative);
  const startCodexLogin = useAISidebarStore((s) => s.startCodexLogin);
  const startLogin = useAISidebarStore((s) => s.startLogin);
  const openApiKeySettings = useAISidebarStore((s) => s.openApiKeySettings);
  const conversation = useActiveConversation();
  const allowSignIn = isLatest && runtimeId === 'claude-code' && errorKind === 'limit'
    && errorDetail?.limit === 'plan' && Boolean(turnId && userPrompt?.trim());
  const readyAlternative = useReadyAlternative(runtimeId, allowSignIn);
  const pending = useAISidebarStore((s) => s.composerSignIn);
  const failure = useAISidebarStore((s) => s.limitSignInFailures[conversation.id]);
  const startLimitSignIn = useAISidebarStore((s) => s.startLimitSignIn);
  const cancelSignIn = useAISidebarStore((s) => s.cancelComposerSignIn);
  const isOnline = useAISidebarStore((s) => s.isOnline);
  const waiting = allowSignIn && pending?.conversationId === conversation.id
    && pending.limitRecovery?.turnId === turnId ? pending : undefined;
  const failedSignIn = allowSignIn && failure?.turnId === turnId ? failure : undefined;
  const feedbackContext = errorKind === 'limit' && (errorDetail?.limit === 'plan' || errorDetail?.limit === 'busy')
    ? { runtimeId, limit: errorDetail.limit } : undefined;

  const names: ModelNames = {
    label: (id) => runtimeId === 'claude-code'
      ? findModel(models, id)?.label
      : runtimeId === 'codex'
        ? findModel(codexModels, id)?.label
        : openCodeLabel(byokProviderModels, id),
  };
  // "Switched" follows the chat's own model: the switch was taken (now or before a restart), or the
  // restore fell back to the default. A switch the person declines (Claude's background-work
  // question) leaves the card offering it.
  const currentModel = runtimeId === 'claude-code'
    ? conversation.selectedModel
    : runtimeId === 'codex'
      ? conversation.codexSelectedModel
      : conversation.opencodeSelectedModel.replace(/^opencode:/, '');
  // OpenCode has no default to fall back on: only its usage-limit card offers another model (Sprint 160,
  // #686), never one the chat found at its limit and still is. Its model card still asks the person to choose.
  const openCodeLimit = runtimeId === 'opencode' && errorKind === 'limit' && errorDetail?.limit === 'plan';
  const fallbackModel = runtimeId === 'claude-code'
    ? (defaultClaudeModel || models[0]?.id)
    : runtimeId === 'codex'
      ? defaultCodexModelId(codexModels)
      : openCodeLimit && errorDetail?.model
        ? anotherOpenCodeModel(errorDetail.model, { opencode: byokProviderModels, acpProviders }, stillLimitedOpenCodeModels(conversation.codexConversation)) ?? undefined
        : undefined;
  // A failure that names no model (the model unknown) offers no switch, so it can never read as taken.
  const offersModel = errorKind === 'model' || openCodeLimit;
  const alreadySwitched = isLatest && offersModel && fallbackModel && currentModel === fallbackModel
    && errorDetail?.model !== fallbackModel
    ? fallbackModel
    : undefined;

  const card = turnFailureCard({
    runtimeId,
    kind: errorKind,
    detail: errorDetail,
    sentence: error,
    names,
    fallbackModel,
    switchedTo: alreadySwitched,
    readyAlternative: waiting || readyAlternative?.signIn ? undefined : readyAlternative?.runtimeId,
    signInAlternative: waiting?.runtimeId ?? (readyAlternative?.signIn ? readyAlternative.runtimeId : undefined),
  });

  if (!card) {
    const title = `${aiName(runtimeId)} couldn’t answer.`;
    return (
      <div className="flex items-start gap-2 text-[var(--r-error)]" data-turn-failure={errorKind ?? 'unclassified'}>
        <Icon name="warning-circle" size={14} className="mt-0.5 shrink-0" />
        <span>
          {error}{' '}
          <FailureFeedbackLink title={title} line={error} />
        </span>
      </div>
    );
  }

  const action = isLatest ? card.action : undefined;
  return (
    <div data-turn-failure={errorKind}>
      <RuntimeNotice
        feedback={!card.done}
        feedbackContext={feedbackContext}
        // Experience lead, 21 Dec: ChatGPT's sign-in already shows in the message box ("Open the page again",
        // "Signing in…"), so the card keeps only its Waiting button. Gemini signs in from Settings, so its row stays.
        actionDetail={waiting && waiting.runtimeId !== 'codex' ? {
          line: `Finish signing in to ${aiName(waiting.runtimeId)} in Settings.`,
          action: {
            label: 'Cancel',
            tooltip: `Stop signing in to ${aiName(waiting.runtimeId)}.`,
            variant: 'ghost',
            onAction: cancelSignIn,
          },
        } : failedSignIn ? { line: `${aiName(failedSignIn.runtimeId)} sign-in didn't finish.` } : undefined}
        title={card.title}
        message={card.message}
        tone={card.done ? 'success' : 'warning'}
        primaryAction={action ? {
          label: waiting ? `Waiting for ${aiName(waiting.runtimeId)}…` : action.label,
          icon: waiting ? 'circle-notch' : ACTION_ICONS[action.kind] ?? 'arrow-square-out',
          spinning: Boolean(waiting),
          disabled: Boolean(waiting || (action.kind === 'use-runtime' && action.signIn && (pending || !isOnline))),
          tooltip: action.tooltip,
          onAction: () => {
            if (action.kind === 'use-model') {
              selectRuntimeModel(runtimeId, action.modelId);
            } else if (action.kind === 'use-runtime' && action.signIn && turnId) {
              startLimitSignIn(turnId);
            } else if (action.kind === 'use-runtime' && readyAlternative && action.carryMessage) {
              // Sprint 143 (#544, R3a): the busy card's Continue with, as the waiting line's.
              continueWithAlternative(readyAlternative.runtimeId, readyAlternative.modelId, userPrompt ?? '');
            } else if (action.kind === 'use-runtime' && readyAlternative) {
              selectRuntimeModel(readyAlternative.runtimeId, readyAlternative.modelId);
            } else if (action.kind === 'sign-in') {
              // Each AI's own sign-in; OpenCode signs in with a key.
              if (runtimeId === 'codex') startCodexLogin();
              else if (runtimeId === 'claude-code') startLogin();
              // Sprint 180 PR 5: Gemini signs in from Settings' Gemini row (the notice first when due)
              else if (runtimeId === 'gemini') vscode.postMessage({ type: 'turn-failure/gemini-sign-in' });
              else openApiKeySettings();
            } else if (action.kind === 'open-key-settings') {
              openApiKeySettings();
            } else if (action.kind === 'open-billing' && errorDetail?.billing) {
              vscode.postMessage({ type: 'turn-failure/open-billing', provider: errorDetail.billing });
            } else if (action.kind === 'open-link') {
              // Sprint 180 PR 5: Google's own page; the host opens only google.com
              vscode.postMessage({ type: 'turn-failure/open-link', url: action.url });
            }
          },
        } : undefined}
      />
    </div>
  );
}
