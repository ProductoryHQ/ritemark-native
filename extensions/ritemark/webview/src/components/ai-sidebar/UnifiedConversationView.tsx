/**
 * UnifiedConversationView — merged timeline for mixed-runtime conversations.
 *
 * Merges agentConversation (Claude) and codexConversation (Codex) by timestamp
 * into a single scrollable list. Each turn is rendered by its own runtime's
 * component. Replaces the AgentView / CodexView switcher in AISidebar when
 * either conversation array has turns.
 */

import { Fragment, useRef, useEffect, useCallback, useLayoutEffect, useState } from 'react';
import { useAISidebarStore, useActiveConversation } from './store';
import { AgentTurnBlock } from './AgentView';
import { CodexTurn, CompatibilityNotice, getCompatibilityNotice } from './CodexView';
import { ActivityStatusLine } from './ActivityStatusLine';
import { AnswerFeedbackControls, AnswerFeedbackForm } from './AnswerFeedback';
import { answerFeedbackStore, feedbackDraftIsOpen, isCompletedAnswer, type OpenFeedbackDraft } from './answerFeedbackState';
import { deriveActivityState } from './activityState';
import type { AgentConversationTurn, CodexConversationTurn } from './types';
import type {
  ConversationContinuationNotice,
  ConversationSentToNote,
  ConversationTranscriptBoundary,
} from './conversationState';
import { continuationPresentation } from './continuationPresentation';
import { takeTurnReveal, useTurnRevealVersion } from './turnReveal';
import { Icon } from '../ui/Icon';
import { roleStepLine } from './team/teamModel';
import { RoleChatMessage } from './team/RoleMessages';
import { roleMessagesBetween } from './team/roleMessagePlacement';
import { useChatRoleMessages } from './team/useRoleMessages';
import { Button } from '../ui/button';
import { Tooltip } from '../ui/tooltip';

type MergedTurn =
  | { runtime: 'claude'; turn: AgentConversationTurn }
  | { runtime: 'codex'; turn: CodexConversationTurn };

function ContinuationNotice({
  notice,
  onDismiss,
}: {
  notice: ConversationContinuationNotice;
  onDismiss: () => void;
}) {
  const presentation = continuationPresentation(notice);
  return (
    <div
      role="status"
      className="relative rounded-r-md border border-l-[3px] border-[var(--r-hairline)] border-l-[var(--r-accent)] bg-[var(--r-surface-soft)] px-3 py-2.5 pr-9"
    >
      <div className="text-[13px] font-medium leading-[1.45] text-[var(--r-ink-strong)]">
        {presentation.title}
      </div>
      {presentation.details.map((detail) => (
        <div key={detail} className="mt-1 text-[12px] leading-[1.5] text-[var(--r-ink-muted)]">
          {detail}
        </div>
      ))}
      <button
        type="button"
        aria-label="Dismiss continuation notice"
        onClick={onDismiss}
        className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent text-[var(--r-ink-muted)] hover:bg-[var(--r-surface)] hover:text-[var(--r-ink-strong)] rm-focus-ring"
      >
        <Icon name="x" size={14} tone="inherit" />
      </button>
    </div>
  );
}

/** Sprint 186 R3: what a role read before its turn, at the top of that turn. */
function RoleStep({ line }: { line: string }) {
  return (
    <div data-role-step className="flex items-start gap-2 px-1 py-1 text-[12px] leading-[1.5] text-[var(--r-ink-muted)]">
      <span className="mt-0.5 shrink-0"><Icon name="book-open-text" size={14} tone="inherit" /></span>
      <span>{line}</span>
    </div>
  );
}

/** Sprint 186 R8: where an @Writer message went instead of this chat; opens Writer's chat. */
function SentToNote({ note }: { note: ConversationSentToNote }) {
  const name = useAISidebarStore((s) => s.teamRoles.find((role) => role.id === note.roleId)?.name ?? note.roleId);
  const openChat = useAISidebarStore((s) => s.loadSavedConversation);
  return (
    <div className="flex items-center px-1 py-1" data-sent-to={note.conversationId}>
      <Tooltip label={`Open ${name}'s chat`}>
        <Button
          type="button"
          variant="ghost"
          className="h-auto gap-1.5 px-1 py-0.5 text-[12px] font-normal text-[var(--r-ink-muted)] hover:text-[var(--r-accent)]"
          onClick={() => openChat(note.conversationId)}
        >
          <Icon name="arrow-up-right" size={14} tone="inherit" />
          <span>Sent to {name}</span>
        </Button>
      </Tooltip>
    </div>
  );
}

/** The notes from `at` up to the next turn (pure). Before the first turn: `from` is -Infinity. */
export function sentToBetween(notes: ConversationSentToNote[] | undefined, from: number, to: number): ConversationSentToNote[] {
  return (notes ?? []).filter((note) => note.at >= from && note.at < to).sort((a, b) => a.at - b.at);
}

function TranscriptBoundary({ boundary }: { boundary: ConversationTranscriptBoundary }) {
  return (
    <div className="flex items-start gap-2 px-1 py-1.5 text-[12px] leading-[1.5] text-[var(--r-ink-muted)]">
      <span className="mt-0.5 shrink-0 text-[var(--r-accent)]">
        <Icon name="clock-counter-clockwise" size={14} tone="inherit" />
      </span>
      <span>{boundary.message}</span>
    </div>
  );
}

export function UnifiedConversationView() {
  const activeConversation = useActiveConversation();
  const {
    agentConversation,
    codexConversation,
    continuationNotice,
    transcriptBoundaries,
    sentTo,
  } = activeConversation;
  // Sprint 186 R3 (tasks.md L23): what the role read before its turn, drawn at the top of that turn. A role no
  // longer on the team shows no step (review of #1263).
  const roleStepTurnId = useAISidebarStore((s) => s.roleTurnContexts[activeConversation.id]?.turnId ?? null);
  const roleStepLineText = useAISidebarStore((s) => {
    const context = s.roleTurnContexts[activeConversation.id];
    const name = context ? s.teamRoles.find((r) => r.id === context.roleId)?.name : undefined;
    return context && name ? roleStepLine(name, context) : null;
  });
  const roleStep = roleStepTurnId && roleStepLineText ? { turnId: roleStepTurnId, line: roleStepLineText } : null;
  // Sprint 193 (PR 2): messages between this role and other roles, at their time between the turns
  const roleMessages = useChatRoleMessages(activeConversation.id);
  const codexStatus = useAISidebarStore((s) => s.codexStatus);
  const dismissedCodexNoticeKey = useAISidebarStore((s) => s.dismissedCodexNoticeKey);
  const dismissCodexNotice = useAISidebarStore((s) => s.dismissCodexNotice);
  const dismissContinuationNotice = useAISidebarStore((s) => s.dismissContinuationNotice);

  // Claude actions
  const answerAgentQuestion = useAISidebarStore((s) => s.answerAgentQuestion);
  const approvePlan = useAISidebarStore((s) => s.approvePlan);
  const rejectPlan = useAISidebarStore((s) => s.rejectPlan);
  const handleToolApproval = useAISidebarStore((s) => s.handleAgentToolApproval);

  // Codex actions
  const handleCodexApproval = useAISidebarStore((s) => s.handleCodexApproval);
  const answerCodexQuestion = useAISidebarStore((s) => s.answerCodexQuestion);
  const approveCodexPlan = useAISidebarStore((s) => s.approveCodexPlan);
  const discardCodexPlan = useAISidebarStore((s) => s.discardCodexPlan);

  const isMixedRuntime = agentConversation.length > 0 && codexConversation.length > 0;

  const merged: MergedTurn[] = [
    ...agentConversation.map((turn): MergedTurn => ({ runtime: 'claude', turn })),
    ...codexConversation.map((turn): MergedTurn => ({ runtime: 'codex', turn })),
  ].sort((a, b) => a.turn.timestamp - b.turn.timestamp);

  const endRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const userScrolledRef = useRef(false);

  const scrollToBottom = useCallback(() => {
    if (!userScrolledRef.current) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  const lastMerged = merged[merged.length - 1];
  const latestQueuedId = useAISidebarStore((s) => {
    const queue = s.promptQueues[activeConversation.id];
    return queue?.[queue.length - 1]?.id;
  });
  const feedbackScope = { conversationId: activeConversation.id, latestTurnId: lastMerged?.turn.id, latestQueuedId };
  const [openFeedbackDraft, setOpenFeedbackDraft] = useState<OpenFeedbackDraft | null>(null);
  const closeFeedbackDraft = useCallback(() => setOpenFeedbackDraft(null), []);
  useLayoutEffect(closeFeedbackDraft, [closeFeedbackDraft, feedbackScope.conversationId, feedbackScope.latestTurnId, latestQueuedId]);

  const eligibleTurns = answerFeedbackStore((state) => state.eligibleTurns[activeConversation.id]);
  const hasFeedback = (turn: AgentConversationTurn | CodexConversationTurn) =>
    eligibleTurns?.has(turn.id) && isCompletedAnswer(turn);
  const latestWithFeedback = lastMerged && hasFeedback(lastMerged.turn)
    && deriveActivityState(activeConversation) === 'done'
    ? lastMerged.turn.id : undefined;
  const feedbackControls = (turnId: string) => (
    <AnswerFeedbackControls
      draftOpen={feedbackDraftIsOpen(openFeedbackDraft, feedbackScope, turnId)}
      target={{ conversationId: activeConversation.id, turnId }}
      openForm={(trigger) => setOpenFeedbackDraft({ ...feedbackScope, turnId, trigger })}
      closeForm={closeFeedbackDraft}
    />
  );
  const feedbackForm = (turnId: string) => (
    <AnswerFeedbackForm
      key={`${activeConversation.id}:${turnId}`}
      target={{ conversationId: activeConversation.id, turnId }}
      close={closeFeedbackDraft}
      trigger={openFeedbackDraft?.trigger}
    />
  );
  const lastAgentTurn = lastMerged?.runtime === 'claude' ? lastMerged.turn : undefined;
  const questionContext = lastAgentTurn?.pendingQuestion ? lastAgentTurn.assistantText : undefined;
  const lastCodexTurn = lastMerged?.runtime === 'codex' ? lastMerged.turn : undefined;

  useEffect(() => {
    scrollToBottom();
  }, [
    merged.length,
    lastAgentTurn?.activities.length,
    questionContext,
    lastAgentTurn?.pendingQuestion,
    lastAgentTurn?.pendingPlanApproval,
    lastAgentTurn?.result,
    lastCodexTurn?.activities.length,
    lastCodexTurn?.pendingQuestion,
    lastCodexTurn?.result,
    scrollToBottom,
  ]);

  // Sprint 148 (R8): a chat opened from search shows the matching message's turn, once, after the scroll to the
  // end above; the person's scroll is then kept, as if they had scrolled there.
  const revealVersion = useTurnRevealVersion();
  const turnIds = merged.map((item) => item.turn.id).join('\n');
  const unmergedBoundaries = transcriptBoundaries.filter((boundary) => !merged.some((item) => item.turn.id === boundary.turnId)).length;
  useEffect(() => {
    const turnId = takeTurnReveal(activeConversation.id, turnIds ? turnIds.split('\n') : []);
    if (!turnId) return;
    // A frame later, so it lands after this render's scroll to the end. Only the transcript scrolls, not the page.
    requestAnimationFrame(() => {
      const container = containerRef.current;
      const anchor = container?.querySelector(`[data-turn-anchor="${CSS.escape(turnId)}"]`);
      const turn = anchor?.nextElementSibling;
      if (!container || !turn) return;
      userScrolledRef.current = true;
      container.scrollTo({ top: container.scrollTop + turn.getBoundingClientRect().top - container.getBoundingClientRect().top - 12 });
    });
  }, [revealVersion, activeConversation.id, turnIds]);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
    userScrolledRef.current = !atBottom;
  }, []);

  // Sprint 152 (the Experience lead's check of #632): when something appears above the box (a notice, the queue), the
  // conversation gets shorter at its foot. A conversation kept at its end keeps its last message in sight; one the
  // person scrolled up stays where they left it, and a short one doesn't move.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight < height && !userScrolledRef.current) el.scrollTop = el.scrollHeight;
      height = el.clientHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const compatibilityNotice = getCompatibilityNotice(codexStatus);
  const showCompatibilityNotice =
    codexConversation.length > 0 &&
    compatibilityNotice !== null &&
    dismissedCodexNoticeKey !== compatibilityNotice.key;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-4"
      >
        {showCompatibilityNotice && compatibilityNotice && (
          <CompatibilityNotice
            title={compatibilityNotice.title}
            message={compatibilityNotice.message}
            bullets={compatibilityNotice.bullets}
            onDismiss={() => dismissCodexNotice(compatibilityNotice.key)}
          />
        )}

        {sentToBetween(sentTo, -Infinity, merged[0]?.turn.timestamp ?? Infinity).map((note) => (
          <SentToNote key={`sent:${note.conversationId}:${note.at}`} note={note} />
        ))}
        {roleMessagesBetween(roleMessages, -Infinity, merged[0]?.turn.timestamp ?? Infinity).map((message) => (
          <RoleChatMessage key={`role-message:${message.id}`} message={message} />
        ))}
        {merged.map((item, index) => {
          const boundaries = transcriptBoundaries.filter((boundary) => boundary.turnId === item.turn.id);
          const olderAnswer = index !== merged.length - 1 && hasFeedback(item.turn);
          const draftOpen = feedbackDraftIsOpen(openFeedbackDraft, feedbackScope, item.turn.id);
          const showLiveNotice = continuationNotice
            && (continuationNotice.turnId === item.turn.id
              || (!continuationNotice.turnId && index === merged.length - 1));
          return (
            <Fragment key={`${item.runtime}:${item.turn.id}`}>
              {/* Sprint 148: where search's reveal finds this turn; hidden, so the list's spacing doesn't count it */}
              <span hidden data-turn-anchor={item.turn.id} />
              {boundaries.map((boundary) => (
                <TranscriptBoundary key={boundary.id} boundary={boundary} />
              ))}
              {roleStep?.turnId === item.turn.id && <RoleStep line={roleStep.line} />}
              {showLiveNotice && (
                <ContinuationNotice
                  notice={continuationNotice}
                  onDismiss={() => dismissContinuationNotice(activeConversation.id)}
                />
              )}
              <div data-older-answer={olderAnswer || undefined}>
                {item.runtime === 'claude' ? (
                  <AgentTurnBlock
                    turn={item.turn}
                    isMixedRuntime={isMixedRuntime}
                    answerAgentQuestion={answerAgentQuestion}
                    approvePlan={approvePlan}
                    rejectPlan={rejectPlan}
                    handleToolApproval={handleToolApproval}
                  />
                ) : (
                  <CodexTurn
                    turn={item.turn}
                    isMixedRuntime={isMixedRuntime}
                    isLatest={index === merged.length - 1}
                    onApprove={(requestId) => handleCodexApproval(requestId, true)}
                    onReject={(requestId) => handleCodexApproval(requestId, false)}
                    onAnswerQuestion={answerCodexQuestion}
                    onApprovePlan={approveCodexPlan}
                    onDiscardPlan={discardCodexPlan}
                  />
                )}
                {olderAnswer && (
                  <div className="flex px-1 pt-1" data-answer-actions data-draft-open={draftOpen || undefined}>
                    {feedbackControls(item.turn.id)}
                  </div>
                )}
                {olderAnswer && draftOpen && <div className="mt-1">{feedbackForm(item.turn.id)}</div>}
              </div>
              {sentToBetween(sentTo, item.turn.timestamp, merged[index + 1]?.turn.timestamp ?? Infinity).map((note) => (
                <SentToNote key={`sent:${note.conversationId}:${note.at}`} note={note} />
              ))}
              {roleMessagesBetween(roleMessages, item.turn.timestamp, merged[index + 1]?.turn.timestamp ?? Infinity).map((message) => (
                <RoleChatMessage key={`role-message:${message.id}`} message={message} />
              ))}
            </Fragment>
          );
        })}

        {transcriptBoundaries
          .filter((boundary) => !merged.some((item) => item.turn.id === boundary.turnId))
          .map((boundary) => <TranscriptBoundary key={boundary.id} boundary={boundary} />)}

        {/* Sprint 103 R7: single truthful status line under the transcript. */}
        {merged.length > 0 && (
          <ActivityStatusLine
            doneActions={latestWithFeedback && feedbackControls(latestWithFeedback)}
            // Sprint 175 PR 8 (the Experience lead): a last turn ending in Ritemark's live-page step and Done read as the
            // turn's closing pair, with the gap between the AI's own meta lines rather than the gap between turns.
            closesLiveStep={unmergedBoundaries === 0 && Boolean(merged[merged.length - 1]?.turn.result?.liveDeckSteps?.length)}
          />
        )}

        {latestWithFeedback && feedbackDraftIsOpen(openFeedbackDraft, feedbackScope, latestWithFeedback) && (
          <div style={{ marginTop: 4 }}>{feedbackForm(latestWithFeedback)}</div>
        )}

        <div ref={endRef} />
      </div>
    </div>
  );
}
