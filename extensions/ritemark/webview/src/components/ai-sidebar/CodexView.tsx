/**
 * CodexView — Codex agent conversation panel.
 *
 * Renders streaming responses from the Codex app-server,
 * shows tool use activities (collapsed by default), and handles
 * approval dialogs for shell commands and file changes.
 */

import { ActivityCard } from './ActivityCard';
import { ActivityDetails } from './ActivityDetails';
import { actionsSummary, activityHeadline, declinedCount, readSummary, stepLabel, visibleStepActivities, withDeclined } from './stepLabel';
import { LiveDeckSteps } from './LiveDeckSteps';
import { useRef, useEffect, useState } from 'react';
import { useAISidebarStore, useActiveConversation } from './store';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/button';
import { UserPromptBubble, RoleFirstHeader, AIResponseBubble } from './ChatBubbles';
import { AgentQuestion } from './AgentQuestion';
import { PlanReviewCard } from './PlanReviewCard';
import { RenderedMarkdown } from './RenderedMarkdown';
import { StartingPoints } from './StartingPoints';
import { codexPlanReplacesStreamingAnswer, extractPlanDisplayText } from './planText';
import { ThemeChangeActions } from './ThemeChangeActions';
import { TurnFailureCard } from './TurnFailureCard';
import type { CodexConversationTurn, AgentProgress, CodexSidebarStatus } from './types';
import { Tooltip } from '../ui/tooltip';
import { RUNTIME_LABELS } from './runtimeAvailability';
import { approvalLine, type ComposerModeValue } from './composerWords';
import { policyOf } from './conversationState';

export function CodexView() {
  const { agentConversation, codexConversation } = useActiveConversation();
  const isMixedRuntime = agentConversation.length > 0;
  const codexStatus = useAISidebarStore((s) => s.codexStatus);
  const dismissedCodexNoticeKey = useAISidebarStore((s) => s.dismissedCodexNoticeKey);
  const dismissCodexNotice = useAISidebarStore((s) => s.dismissCodexNotice);
  const handleCodexApproval = useAISidebarStore((s) => s.handleCodexApproval);
  const answerCodexQuestion = useAISidebarStore((s) => s.answerCodexQuestion);
  const approveCodexPlan = useAISidebarStore((s) => s.approveCodexPlan);
  const discardCodexPlan = useAISidebarStore((s) => s.discardCodexPlan);
  const refreshCodexStatus = useAISidebarStore((s) => s.refreshCodexStatus);
  const scrollRef = useRef<HTMLDivElement>(null);
  const compatibilityNotice = getCompatibilityNotice(codexStatus);
  const showCompatibilityNotice = compatibilityNotice && dismissedCodexNoticeKey !== compatibilityNotice.key;

  // Force a fresh server-side status check when this panel mounts.
  // CodexView only renders when the cached state is "ready"; if the user
  // actually signed out elsewhere, this round-trip surfaces the truthful
  // state and AISidebar.tsx can swap to CodexSetupView on the next render.
  useEffect(() => {
    refreshCodexStatus();
  }, [refreshCodexStatus]);

  // Auto-scroll to bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [codexConversation]);

  if (codexConversation.length === 0) {
    // Sprint 140 (R8): the shared starting-points component; the compatibility notice stays
    // above them. Named as people know it (Sprint 133): ChatGPT.
    return (
      <StartingPoints
        aiName="ChatGPT"
        notice={showCompatibilityNotice ? (
          <CompatibilityNotice
            title={compatibilityNotice.title}
            message={compatibilityNotice.message}
            bullets={compatibilityNotice.bullets}
            onDismiss={() => dismissCodexNotice(compatibilityNotice.key)}
          />
        ) : undefined}
      />
    );
  }

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
      {showCompatibilityNotice && (
        <CompatibilityNotice
          title={compatibilityNotice.title}
          message={compatibilityNotice.message}
          bullets={compatibilityNotice.bullets}
          onDismiss={() => dismissCodexNotice(compatibilityNotice.key)}
        />
      )}
      {codexConversation.map((turn) => (
        <CodexTurn
          key={turn.id}
          turn={turn}
          isMixedRuntime={isMixedRuntime}
          isLatest={turn.id === codexConversation[codexConversation.length - 1]?.id}
          onApprove={(requestId) => handleCodexApproval(requestId, true)}
          onReject={(requestId) => handleCodexApproval(requestId, false)}
          onAnswerQuestion={answerCodexQuestion}
          onApprovePlan={approveCodexPlan}
          onDiscardPlan={discardCodexPlan}
        />
      ))}
    </div>
  );
}

export function getCompatibilityNotice(status: CodexSidebarStatus): {
  key: string;
  title: string;
  message: string;
  bullets: string[];
} | null {
  const compatibility = status.compatibility;
  if (status.state !== 'ready' || !compatibility || compatibility.state === 'compatible') {
    return null;
  }

  const capabilities = compatibility.capabilities;
  const bullets = [
    `Approvals: ${capabilities.approvals ? 'available' : 'not detected'}`,
    `Ask questions: ${capabilities.requestUserInput ? 'available' : 'not detected'}`,
    `Plan updates: ${capabilities.planUpdates ? 'available' : 'not detected'}`,
    ...compatibility.limitations,
  ];

  return {
    key: [
      status.version ?? 'unknown',
      compatibility.state,
      capabilities.approvals ? 'approvals' : 'no-approvals',
      capabilities.requestUserInput ? 'question' : 'no-question',
      capabilities.planUpdates ? 'plan' : 'no-plan',
    ].join(':'),
    title: 'Some agent features are unavailable',
    message: compatibility.summary,
    bullets,
  };
}

/**
 * #1322 follow-up (the Chief of Staff): under a limit card, the provider's raw error ("Internal error: You exceeded
 * your current quota…") is not kept as a row under "What OpenCode said"; the card already says it. Real steps stay,
 * and any other failure keeps its error row.
 */
export function turnActivities(turn: Pick<CodexConversationTurn, 'activities' | 'result'>): CodexConversationTurn['activities'] {
  return turn.result?.error && turn.result.errorKind === 'limit'
    ? turn.activities.filter((activity) => activity.type !== 'error')
    : turn.activities;
}

export function CodexTurn({
  turn,
  isMixedRuntime,
  isLatest = true,
  onApprove,
  onReject,
  onAnswerQuestion,
  onApprovePlan,
  onDiscardPlan,
}: {
  turn: CodexConversationTurn;
  isMixedRuntime: boolean;
  /** Sprint 139: only the newest turn's failure card offers a way on. */
  isLatest?: boolean;
  onApprove: (requestId: string | number) => void;
  onReject: (requestId: string | number) => void;
  onAnswerQuestion: (turnId: string, question: NonNullable<CodexConversationTurn['pendingQuestion']>, answers: Record<string, string>) => void;
  onApprovePlan: (turnId: string) => void;
  onDiscardPlan: (turnId: string, feedback?: string) => void;
}) {
  const activities = turnActivities(turn);
  const hasActivities = activities.length > 0;
  const hasNamedSteps = activities.some((activity) => stepLabel(activity));
  const rawPlanText = turn.planText || ((turn.result && !turn.result.error) ? turn.streamingText : '');
  const displayPlanText = extractPlanDisplayText(rawPlanText);
  // Only show plan cards when the user explicitly requested plan mode.
  // Codex sends plan updates autonomously — these clutter the conversation.
  const showPlanCard = Boolean(
    turn.requestedPlanMode
    && ((turn.planSteps && turn.planSteps.length > 0) || displayPlanText)
  );
  const needsPlanReview = Boolean(showPlanCard && turn.result && !turn.result.error && turn.requiresPlanReview && !turn.planHandled);
  const shouldHideStreamingBubble = codexPlanReplacesStreamingAnswer(turn);

  // OpenCode reuses this Codex turn shape/rendering — label by provenance.
  const runtimeLabel = RUNTIME_LABELS[turn.runtime ?? 'codex'];

  return (
    <div className="space-y-2">
      {/* Runtime provenance — only in mixed-runtime conversations */}
      {isMixedRuntime && (
        <div className="flex items-center gap-1 text-[10px] text-[var(--r-ink-faint)] select-none">
          <Icon name="terminal" size={12} />
          <span>{runtimeLabel}</span>
        </div>
      )}

      {/* User message, or the line above a message the role wrote first (Sprint 194) */}
      {turn.origin === 'role-first' ? (
        <RoleFirstHeader>{turn.userPrompt}</RoleFirstHeader>
      ) : (
        <UserPromptBubble attachments={turn.attachments} activeFilePath={turn.activeFilePath} activeFileLabel={turn.activeFileLabel} from={turn.from} fromPhone={turn.fromPhone}>
          {turn.userPrompt}
        </UserPromptBubble>
      )}

      {/* Collapsible activities */}
      {hasNamedSteps && turn.isRunning && <ActivityDetails activities={activities} running />}
      {hasActivities && !hasNamedSteps && (
        <ActivitySection
          activities={activities}
          isRunning={turn.isRunning}
          runtimeLabel={runtimeLabel}
        />
      )}

      {showPlanCard && !needsPlanReview && (
        <PlanCard explanation={turn.planExplanation} planSteps={turn.planSteps} planText={displayPlanText} />
      )}

      {needsPlanReview && (
        <PlanReviewCard
          title="ChatGPT is waiting for you to review its plan"
          planText={rawPlanText}
          approveLabel="Approve & continue"
          rejectLabel="Keep planning"
          rejectPlaceholder="What should change? (leave empty to discard)"
          allowFeedback
          provenance="Requested by you · Plan"
          enforcementNote="No files changed yet."
          onApprove={() => onApprovePlan(turn.id)}
          onReject={(feedback) => onDiscardPlan(turn.id, feedback)}
        />
      )}

      {/* Streaming text */}
      {turn.streamingText && !shouldHideStreamingBubble && (
        <AIResponseBubble content={turn.streamingText} />
      )}

      {/* Approval dialog */}
      {turn.approval && (
        <ApprovalCard
          approval={turn.approval}
          onApprove={onApprove}
          onReject={onReject}
          agentLabel={runtimeLabel}
        />
      )}

      {turn.pendingQuestion && (
        <AgentQuestion
          turnId={turn.id}
          question={{
            toolUseId: String(turn.pendingQuestion.requestId),
            questions: turn.pendingQuestion.questions,
          }}
          providerLabel={runtimeLabel}
          onAnswer={(turnId, _question, answers) => onAnswerQuestion(turnId, turn.pendingQuestion!, answers)}
        />
      )}

      {/* The conversation-level ActivityStatusLine covers the starting state —
          no per-turn spinner box (one status point, Sprint 103 R7). */}

      {/* Phase F: slow-RPC progress notice (e.g. cold thread/start). Shown
          while still running and no other progress signal has arrived. */}
      {turn.isRunning && turn.rpcProgressMessage && !turn.streamingText && !hasActivities && (
        <div className="flex items-center gap-2 text-xs text-ink-muted pl-2">
          <Icon name="circle-notch" size={12} className="animate-spin shrink-0" />
          <span>{turn.rpcProgressMessage}</span>
        </div>
      )}

      {/* Sprint 162 PR 5: a theme change's See what changed, Undo and Open the theme (frame 13), as under Claude's */}
      {!turn.isRunning ? <ThemeChangeActions changes={turn.themeChanges} /> : null}

      {/* Sprint 139 (#376): the failure as one sentence, or its card, once — never the provider's JSON. */}
      {turn.result?.error && (
        <div className="text-xs">
          <TurnFailureCard
            // Sprint 180 PR 5: a Gemini turn's card is Gemini's (absent = Codex, for saved chats)
            runtimeId={turn.runtime ?? 'codex'}
            error={turn.result.error}
            errorKind={turn.result.errorKind}
            errorDetail={turn.result.errorDetail}
            isLatest={isLatest}
            userPrompt={turn.userPrompt}
          />
        </div>
      )}

      {hasNamedSteps && !turn.isRunning && (
        <ActivitySection
          activities={activities}
          isRunning={false}
          runtimeLabel={runtimeLabel}
          activeMs={turn.result?.activityDurationMs}
        />
      )}
      <LiveDeckSteps steps={turn.result?.liveDeckSteps} />

      {/* Sprint 103 R7: the per-turn "Waiting for plan review" line is gone —
          the conversation-level ActivityStatusLine is the single status point
          (a green check here contradicted the amber waiting state below it). */}
    </div>
  );
}

function PlanCard({
  explanation,
  planSteps,
  planText,
}: {
  explanation?: string;
  planSteps?: NonNullable<CodexConversationTurn['planSteps']>;
  planText?: string;
}) {
  return (
    <div data-ai-answer className="mx-1 rounded-lg border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--vscode-input-background)_80%,transparent)] p-3 shadow-[0_1px_2px_rgba(30,27,75,0.04)]">
      <div className="mb-2 text-[11px] font-medium text-[var(--r-ink-muted)]">ChatGPT's plan</div>
      {explanation && (
        <p className="text-[12px] opacity-85 mb-2 whitespace-pre-wrap">{explanation}</p>
      )}
      {planSteps && planSteps.length > 0 ? (
        <div className="space-y-1.5">
          {planSteps.map((step, index) => (
            <div key={`${step.step}-${index}`} className="flex items-start gap-2 text-[12px]">
              <span className="mt-[2px] shrink-0 opacity-60">
                {step.status === 'completed' ? '✓' : step.status === 'inProgress' ? '•' : '○'}
              </span>
              <div>
                <div>{step.step}</div>
                <div className="text-[10px] opacity-55">
                  {step.status === 'inProgress' ? 'In progress' : step.status === 'completed' ? 'Completed' : 'Pending'}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : planText ? (
        <div className="text-[12px]">
          <RenderedMarkdown content={planText} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Collapsible activity section.
 * When collapsed: shows action count + last activity as one-liner.
 * When expanded: shows all individual activity lines.
 */
function ActivitySection({
  activities: turnActivities,
  isRunning,
  runtimeLabel,
  activeMs,
}: {
  activities: AgentProgress[];
  isRunning: boolean;
  /** ChatGPT or OpenCode: the provider's own words are labelled as theirs. */
  runtimeLabel: string;
  activeMs?: number;
}) {
  const [expanded, setExpanded] = useState(false);

  const workspacePath = useAISidebarStore((state) => state.workspacePath);
  const visible = visibleStepActivities(turnActivities, workspacePath, !isRunning);
  const notices = visible.filter((activity) => activity.type === 'notice');
  const activities = visible.filter((activity) => activity.type !== 'notice');
  const count = activities.length;
  const noticeRows = notices.length > 0 ? <ActivityDetails activities={notices} running /> : null;
  if (!count) return noticeRows;
  const details = isRunning ? activities : visible;
  // Sprint 139: the provider's own words after a failure are kept here, but they aren't an action. A row
  // that opens them says whose words they are (the Experience lead): "What ChatGPT said".
  const actions = activities.filter((activity) => activity.type !== 'error').length;
  const theirWords = actions < count ? `What ${runtimeLabel} said` : undefined;
  // #1322: a step the person said no to is not counted as completed.
  const declined = declinedCount(activities);
  const completed = actionsSummary(actions, declined);
  const latestMessage = activityHeadline(activities[count - 1]);

  return (
    <div className="rounded-md border border-transparent bg-transparent px-1">
      {isRunning && noticeRows}
      {/* Summary row — always visible */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-1.5 rounded-md text-left transition-colors hover:bg-[var(--r-surface-soft)]"
      >
        <Icon
          name="caret-right"
          size={12}
          className={`shrink-0 opacity-40 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
        />
        {isRunning ? (
          <Icon name="circle-notch" size={12} className="shrink-0 animate-spin opacity-50" />
        ) : (
          <Icon name="wrench" size={12} className="shrink-0 opacity-40" />
        )}
        <span className="text-[11px] opacity-50 truncate">
          {isRunning
            ? `${latestMessage}${count > 1 ? ` (${count} actions)` : ''}`
            : theirWords ?? withDeclined(readSummary(activities, activeMs), declined) ?? completed
          }
        </span>
      </button>

      {/* Expanded details */}
      {expanded && (
        <div className="mt-1 ml-5 space-y-0.5 border-l border-[var(--r-hairline)] pl-2">
          {details.map((activity, i) => (
            activity.type === 'notice' || activity.type === 'thinking' || stepLabel(activity)
              ? <ActivityCard key={i} activity={activity} />
              : <ActivityLine key={i} activity={activity} />
          ))}
        </div>
      )}
    </div>
  );
}

function ActivityLine({ activity }: { activity: AgentProgress }) {
  const icon = activity.tool === 'shell' ? (
    <Icon name="terminal" size={12} className="shrink-0" />
  ) : activity.tool === 'apply_patch' ? (
    <Icon name="file-code" size={12} className="shrink-0" />
  ) : (
    <Icon name="wrench" size={12} className="shrink-0" />
  );

  return (
    <div className="flex items-center gap-1.5 rounded px-1 text-[10px] text-[var(--r-ink-muted)] opacity-70">
      {icon}
      <span className="truncate">{activity.message}</span>
    </div>
  );
}

export function ApprovalCard({
  approval,
  onApprove,
  onReject,
  agentLabel,
}: {
  approval: NonNullable<CodexConversationTurn['approval']>;
  onApprove: (requestId: string | number) => void;
  onReject: (requestId: string | number) => void;
  /** Sprint 103 design pass: who is asking ("Claude" / "Codex" / "OpenCode"). */
  agentLabel?: string;
}) {
  const isCommand = approval.approvalType === 'command';
  // #1225: the chat's real mode, never a fixed mode
  const { pendingRuntime } = useActiveConversation();
  const policy = policyOf(pendingRuntime);
  const mode: ComposerModeValue = policy.planFirst ? 'plan' : policy.autonomy;

  // Sprint 103 design pass: same card language as PlanReviewCard — calm indigo
  // header with the amber "blocked on you" pulse (an approval is routine, not a
  // warning), a provenance line naming the gate, and footer buttons that share
  // the row when wide and stack full-width when the sidebar is narrow.
  return (
    <div className="rounded-lg border border-[var(--r-accent-fainter)] overflow-hidden bg-[color:color-mix(in_srgb,var(--vscode-input-background)_80%,transparent)]">
      <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--r-accent)] border-b border-[var(--r-accent-fainter)] bg-[color:color-mix(in_srgb,var(--r-accent-soft)_60%,transparent)]">
        <Icon name="shield-check" size={12} className="shrink-0" />
        <span className="flex-1">{agentLabel ? `${agentLabel} is waiting for approval` : 'Waiting for your approval'}</span>
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--r-warning)] animate-pulse shrink-0" />
      </div>

      <div className="px-2.5 pt-1 pb-0.5 text-[11px] text-[var(--r-ink-muted)]">
        {approvalLine(isCommand, mode)}
      </div>

      {/* Command preview */}
      {isCommand && approval.command && (
        <div className="px-2.5 py-1.5">
          <code className="block rounded-md border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--r-surface-muted)_70%,transparent)] p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
            {approval.command}
          </code>
          {approval.workingDir && (
            <div className="mt-1 text-[10px] text-[var(--r-ink-faint)]">
              in {approval.workingDir}
            </div>
          )}
        </div>
      )}

      {/* File changes preview */}
      {!isCommand && approval.fileChanges && (
        <div className="px-2.5 py-1.5 space-y-1">
          {Object.entries(approval.fileChanges).map(([path, change]) => {
            const changeType = change != null && typeof change === 'object' && 'type' in change
              ? (change as { type: string }).type
              : null;
            // The user cares about the document, not the mount point: show the
            // last two path segments; the full path lives in the tooltip.
            const segments = path.split('/').filter(Boolean);
            const displayPath = segments.slice(-2).join('/');
            return (
              <div key={path} className="flex items-center gap-1.5 min-w-0">
                <Icon name="file-text" size={12} className="shrink-0 text-[var(--r-ink-muted)]" />
                <code className="min-w-0 truncate font-mono text-[11px] text-[var(--r-ink-strong)]" title={path}>{displayPath}</code>
                {changeType && (
                  <span className="shrink-0 rounded border border-[var(--r-hairline)] px-1 text-[10px] text-[var(--r-ink-muted)]">{changeType}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 px-2.5 py-2 border-t border-[var(--r-hairline)]">
        <Button variant="default" size="sm" className="flex-1 basis-[45%] whitespace-nowrap" onClick={() => onApprove(approval.requestId)}>
          <Icon name="check" size={12} /> Approve
        </Button>
        <Button variant="outline" size="sm" className="flex-1 basis-[45%] whitespace-nowrap" onClick={() => onReject(approval.requestId)}>
          <Icon name="x" size={12} /> Reject
        </Button>
      </div>
    </div>
  );
}

export function CompatibilityNotice({
  title,
  message,
  bullets,
  onDismiss,
}: {
  title: string;
  message: string;
  bullets: string[];
  onDismiss: () => void;
}) {
  return (
    <div className="rounded-lg border border-[var(--vscode-inputValidation-warningBorder)] bg-[color:color-mix(in_srgb,var(--vscode-input-background)_80%,transparent)] p-3 text-left shadow-[0_1px_2px_rgba(30,27,75,0.04)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <Icon name="warning" size={14} className="mt-0.5 shrink-0 text-[var(--r-ink-strong)]" />
          <div className="min-w-0">
            <div className="text-xs font-semibold">{title}</div>
            <p className="mt-1 text-xs leading-5 opacity-80">{message}</p>
            <div className="mt-2 space-y-1">
              {bullets.map((bullet) => (
                <div key={bullet} className="text-[11px] leading-4 opacity-75">
                  {bullet}
                </div>
              ))}
            </div>
          </div>
        </div>
        <Tooltip label="Dismiss">
          <button
            onClick={onDismiss}
            className="rounded-md p-1 text-[var(--r-ink-muted)] opacity-70 transition-colors hover:bg-[var(--r-surface-soft)] hover:text-[var(--r-ink-strong)] hover:opacity-100"
            aria-label="Dismiss this notice about ChatGPT"
          >
            <Icon name="x" size={12} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
