import { useSignInAttention } from './signInAttention';
import { useMemo } from 'react';
import { useActiveConversation, useAISidebarStore } from './store';
import {
  RUNTIME_LABELS,
  resolveAvailableRuntimeModel,
  type RuntimeAvailability,
} from './runtimeAvailability';
import { RuntimeNotice, type RuntimeNoticeAction } from './RuntimeNotice';
import { signInRecoveryWords } from './composerWords';
import { geminiAgentSettingsWords } from './geminiSheetCard';
import type { AgentId } from './types';
import { vscode } from '../../lib/vscode';

interface RuntimeAvailabilityNoticeProps {
  runtimeId: AgentId;
  availability: RuntimeAvailability;
  alternativeRuntime: AgentId | null;
}

function stateTitle(runtimeId: AgentId, availability: RuntimeAvailability): string {
  const label = RUNTIME_LABELS[runtimeId];
  switch (availability.state) {
    case 'auth-in-progress': return `Finish signing in to ${label}`;
    case 'needs-configuration': return `${label} needs setup`;
    case 'not-installed': return `${label} is not installed`;
    // The Experience lead (Sprint 198, #1288): a refused Gemini can't start; "needs repair" promises a fix the person can't make here
    case 'broken': return runtimeId === 'gemini' ? "Gemini can't start" : `${label} needs repair`;
    case 'disabled': return `${label} is turned off`;
    case 'error': return `Could not check ${label}`;
    default: return `${label} is unavailable`;
  }
}

function stateMessage(
  runtimeId: AgentId,
  availability: RuntimeAvailability,
  alternativeRuntime: AgentId | null,
): string {
  const label = RUNTIME_LABELS[runtimeId];
  const alternative = alternativeRuntime ? RUNTIME_LABELS[alternativeRuntime] : null;
  const base = availability.state === 'auth-in-progress'
    ? `Complete the account flow in your browser. Ritemark will update ${label} automatically.`
    : availability.state === 'needs-configuration'
      ? `${label} does not have the account or provider setup required to answer.`
      : availability.state === 'not-installed'
        ? (runtimeId === 'gemini' && availability.detail) || `${label} must be installed before it can answer.`
        : availability.state === 'broken'
          ? (runtimeId === 'gemini' && availability.detail) || `${label} is present but Ritemark could not start it correctly.`
          : availability.state === 'error'
            ? `Ritemark could not confirm whether ${label} is ready.`
            : `${label} cannot accept a message right now.`;
  return alternative
    ? `${base} Or continue this conversation with ${alternative}.`
    : base;
}

export function RuntimeAvailabilityNotice({
  runtimeId,
  availability,
  alternativeRuntime,
}: RuntimeAvailabilityNoticeProps) {
  const conversation = useActiveConversation();
  const models = useAISidebarStore((s) => s.models);
  const codexModels = useAISidebarStore((s) => s.codexModels);
  const byokProviderModels = useAISidebarStore((s) => s.byokProviderModels);
  const geminiModels = useAISidebarStore((s) => s.geminiModels);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  const setupStatus = useAISidebarStore((s) => s.setupStatus);
  const signedInBefore = useAISidebarStore((s) => s.signedInBefore.includes(runtimeId));
  const selectRuntimeModel = useAISidebarStore((s) => s.selectRuntimeModel);
  const startInstall = useAISidebarStore((s) => s.startInstall);
  const startLogin = useAISidebarStore((s) => s.startLogin);
  const reloadWindow = useAISidebarStore((s) => s.reloadWindow);
  const startCodexLogin = useAISidebarStore((s) => s.startCodexLogin);
  const repairCodex = useAISidebarStore((s) => s.repairCodex);
  const openAgentSettings = useAISidebarStore((s) => s.openAgentSettings);
  // Pictures with ChatGPT (#800): ChatGPT's notice is the card a ChatGPT item asked to be found.
  const ring = useSignInAttention('chatgpt');

  const alternativeModel = useMemo(() => {
    if (!alternativeRuntime) return '';
    return resolveAvailableRuntimeModel(alternativeRuntime, {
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
    }) ?? '';
  }, [acpProviders, alternativeRuntime, byokProviderModels, codexModels, conversation.codexSelectedModel, conversation.opencodeSelectedModel, conversation.geminiSelectedModel, conversation.selectedModel, geminiModels, models]);

  const alternativeAction: RuntimeNoticeAction | undefined = alternativeRuntime && alternativeModel
    ? {
        label: `Use ${RUNTIME_LABELS[alternativeRuntime]}`,
        icon: 'chat-circle',
        tooltip: `Continue this chat with ${RUNTIME_LABELS[alternativeRuntime]}.`,
        onAction: () => selectRuntimeModel(alternativeRuntime, alternativeModel),
      }
    : undefined;

  let recoveryAction: RuntimeNoticeAction | undefined;
  if (availability.state === 'error') {
    recoveryAction = {
      label: 'Try again',
      icon: 'arrows-clockwise',
      tooltip: `Check ${RUNTIME_LABELS[runtimeId]} again.`,
      onAction: () => vscode.postMessage({ type: 'agent:status/recheck', runtimeId }),
    };
  } else if (runtimeId === 'claude-code') {
    if (availability.state === 'needs-auth') {
      recoveryAction = {
        label: alternativeAction ? 'Sign in' : 'Sign in to Claude',
        icon: 'sign-in',
        tooltip: "Opens Claude's sign-in page in your browser.",
        onAction: () => startLogin(),
      };
    } else if (availability.state === 'not-installed') {
      recoveryAction = { label: 'Install Claude', icon: 'wrench', tooltip: 'Set up Claude in Ritemark.', onAction: startInstall };
    } else if (availability.state === 'broken') {
      recoveryAction = setupStatus?.repairAction === 'reload'
        ? { label: 'Reload Window', icon: 'arrows-clockwise', tooltip: 'Reload this window to finish setting up Claude.', onAction: reloadWindow }
        : { label: 'Repair Claude', icon: 'wrench', tooltip: "Set up Claude's files again.", onAction: startInstall };
    } else if (availability.state === 'disabled' || availability.state === 'needs-configuration') {
      recoveryAction = { label: 'Open AI Settings', icon: 'gear', tooltip: 'Opens Ritemark Settings for this AI.', onAction: openAgentSettings };
    }
  } else if (runtimeId === 'codex') {
    if (availability.state === 'needs-auth') {
      recoveryAction = {
        label: alternativeAction ? 'Sign in' : 'Sign in with ChatGPT',
        icon: 'sign-in',
        tooltip: "Opens ChatGPT's sign-in page in your browser.",
        onAction: startCodexLogin,
      };
    } else if (availability.state === 'broken') {
      recoveryAction = { label: 'Repair ChatGPT', icon: 'wrench', tooltip: "Set up ChatGPT's files again.", onAction: repairCodex };
    } else if (availability.state === 'disabled' || availability.state === 'needs-configuration') {
      recoveryAction = { label: 'Open AI Settings', icon: 'gear', tooltip: 'Opens Ritemark Settings for this AI.', onAction: openAgentSettings };
    }
  } else if (runtimeId === 'gemini' && (availability.state === 'broken' || availability.state === 'not-installed')) {
    const words = geminiAgentSettingsWords(availability.getAgent);
    recoveryAction = { label: words.label, icon: words.icon, tooltip: words.tip, onAction: () => vscode.postMessage({ type: 'turn-failure/gemini-sign-in' }) };
  } else if (availability.state !== 'auth-in-progress') {
    recoveryAction = { label: 'Open AI Settings', icon: 'gear', tooltip: 'Opens Ritemark Settings for this AI.', onAction: openAgentSettings };
  }

  if (availability.state === 'ready' || availability.state === 'checking') {
    return null;
  }

  const progress = availability.state === 'auth-in-progress';
  const firstSignIn = availability.state === 'needs-auth' && !signedInBefore;
  const words = availability.state === 'needs-auth'
    ? signInRecoveryWords(RUNTIME_LABELS[runtimeId], alternativeRuntime ? RUNTIME_LABELS[alternativeRuntime] : null, signedInBefore)
    : { title: stateTitle(runtimeId, availability), message: stateMessage(runtimeId, availability, alternativeRuntime) };
  return (
    <div className="px-3 pb-2">
      <div className={runtimeId === 'codex' && ring ? `${ring} rounded-xl` : undefined}>
      <RuntimeNotice
        tone={firstSignIn ? 'info' : progress ? 'progress' : 'warning'}
        feedback={!firstSignIn && ['needs-auth', 'error', 'broken'].includes(availability.state)}
        title={words.title}
        message={words.message}
        statusLabel={progress ? 'Waiting for sign-in…' : undefined}
        secondaryAction={firstSignIn ? alternativeAction : alternativeAction ? recoveryAction : undefined}
        primaryAction={firstSignIn ? recoveryAction : alternativeAction ?? recoveryAction}
      />
      </div>
    </div>
  );
}
