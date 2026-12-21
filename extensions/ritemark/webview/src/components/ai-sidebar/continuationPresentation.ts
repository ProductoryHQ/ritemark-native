import type { ConversationContinuationNotice } from './conversationState';

const runtimeLabels: Record<ConversationContinuationNotice['runtimeId'], string> = {
  'claude-code': 'Claude',
  codex: 'ChatGPT',
  opencode: 'OpenCode',
  gemini: 'Gemini',
};

export interface ContinuationPresentation {
  title: string;
  details: string[];
}

/** One source for the truthful user-facing continuation copy frozen in Sprint 110. */
export function continuationPresentation(
  notice: ConversationContinuationNotice,
): ContinuationPresentation {
  if (notice.mode === 'context-unavailable') {
    // #1321: the history could not be carried over to the new session (Experience lead, 18 December 2026).
    return {
      title: `${runtimeLabels[notice.runtimeId]} started over and doesn't see the earlier messages in this chat.`,
      details: [],
    };
  }
  return {
    title: `${runtimeLabels[notice.runtimeId]} isn’t available.`,
    details: ['Sign in, choose another agent, or start a new conversation.'],
  };
}
