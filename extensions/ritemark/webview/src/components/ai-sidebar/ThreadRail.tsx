import { useMemo } from 'react';
import { Icon } from '../ui/Icon';
import { ConversationBubbleIcon } from './ConversationBubbleIcon';
import { ConversationTooltip } from './ConversationTooltip';
import { conversationPinState, railEntryLabels } from './conversationActionsModel';
import { historyDotOf, railMarkOf, selectRailConversationIds } from './conversationSelectors';
import { openCodeLabel } from './runtimeAvailability';
import { useAISidebarStore } from './store';
import { TeamSection } from './team/TeamSection';

export function ThreadRail() {
  const summaries = useAISidebarStore((state) => state.hostConversations);
  const pinnedIds = useAISidebarStore((state) => state.pinnedConversationIds);
  const activeId = useAISidebarStore((state) => state.activeConversationId);
  const requestNew = useAISidebarStore((state) => state.requestNewThread);
  const switchConversation = useAISidebarStore((state) => state.switchConversation);
  const loadSavedConversation = useAISidebarStore((state) => state.loadSavedConversation);
  const openConversations = useAISidebarStore((state) => state.conversations);
  const togglePanel = useAISidebarStore((state) => state.toggleHistoryPanel);
  const showPanel = useAISidebarStore((state) => state.showHistoryPanel);
  const pin = useAISidebarStore((state) => state.pinConversation);
  const unpin = useAISidebarStore((state) => state.unpinConversation);
  const byokProviderModels = useAISidebarStore((state) => state.byokProviderModels);

  // Sprint 186 (R6): a role's chats sit behind its face, so the rail's chat buttons are the plain chats only.
  const plainSummaries = useMemo(() => summaries.filter((summary) => !summary.roleId), [summaries]);
  const activeIsPlain = !activeId || !summaries.some((summary) => summary.conversationId === activeId && summary.roleId);
  const ids = useMemo(
    () => selectRailConversationIds(plainSummaries, pinnedIds, activeIsPlain ? activeId : null),
    [plainSummaries, pinnedIds, activeId, activeIsPlain],
  );
  const byId = useMemo(() => new Map(summaries.map((summary) => [summary.conversationId, summary])), [summaries]);
  const pinnedRailIds = ids.filter((id) => pinnedIds.includes(id));
  const automaticRailIds = ids.filter((id) => !pinnedIds.includes(id));
  // Sprint 134 (R3): a reply not yet read waits for the person too
  const needsYouCount = summaries.filter((summary) => { const mark = railMarkOf(summary); return mark === 'needs-you' || mark === 'unread'; }).length;
  const workingCount = summaries.filter((summary) => summary.lifecycle.state === 'working').length;
  // Sprint 194: a role's chat marks the history icon in the role's colours (the Experience lead, 16 December 2026)
  const historyDot = historyDotOf(summaries);
  const allConversationsLabel = needsYouCount > 0
    ? `All conversations — ${needsYouCount} need${needsYouCount === 1 ? 's' : ''} you`
    : workingCount > 0
      ? `All conversations — ${workingCount} working`
      : 'All conversations';

  const renderEntry = (id: string) => {
    const summary = byId.get(id);
    if (!summary) return null;
    const { pinned: isPinned, atCapacity: pinAtCapacity, label: pinLabel, icon: pinIcon } = conversationPinState(id, summary.title, pinnedIds);
    const isActive = activeId === id;
    const mark = railMarkOf(summary);
    const { label, tooltip } = railEntryLabels(summary, { pinned: isPinned, unread: mark === 'unread', modelLabel: (modelId) => openCodeLabel(byokProviderModels, modelId) });
    return (
      <div key={id} className="group relative h-10 w-10 shrink-0">
        <ConversationTooltip label={tooltip}>
          <button type="button" aria-label={label} aria-current={isActive ? 'true' : undefined} onClick={() => openConversations[id] ? switchConversation(id) : loadSavedConversation(id)} className={`flex h-10 w-10 items-center justify-center rounded-[11px] outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)] ${isActive ? 'bg-[var(--r-accent-soft)]' : 'hover:bg-[var(--r-hairline)]'}`}>
            <ConversationBubbleIcon identityColorSlot={summary.identityColorSlot} />
            {(mark === 'needs-you' || mark === 'unread') && <span className="absolute bottom-[3px] right-[3px] h-2 w-2 rounded-full bg-[var(--r-warning)] ring-2 ring-[var(--r-surface-muted)]" aria-hidden="true" />}
            {mark === 'working' && <span className="absolute bottom-[3px] right-[3px] h-2 w-2 animate-pulse rounded-full bg-[var(--r-accent)] ring-2 ring-[var(--r-surface-muted)] motion-reduce:animate-none" aria-hidden="true" />}
          </button>
        </ConversationTooltip>
        {isPinned && (
          <span aria-hidden="true" className="pointer-events-none absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center opacity-100 transition-opacity motion-reduce:transition-none group-hover:opacity-0 group-focus-within:opacity-0">
            <Icon name="push-pin" size={12} tone="active" className="scale-[0.667]" />
          </span>
        )}
        <ConversationTooltip label={pinLabel}>
          <button
            type="button"
            aria-label={pinLabel}
            aria-disabled={pinAtCapacity || undefined}
            onClick={(event) => {
              event.stopPropagation();
              if (pinAtCapacity) return;
              isPinned ? unpin(id) : pin(id);
            }}
            className={`group/pin pointer-events-none absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full text-[var(--r-accent)] opacity-0 transition-opacity motion-reduce:transition-none focus:pointer-events-auto focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 ${pinAtCapacity ? 'cursor-not-allowed group-hover:opacity-60 group-focus-within:opacity-60 focus:opacity-60' : 'hover:text-[var(--r-accent-deep)]'}`}
          >
            <Icon name={pinIcon} size={12} tone="inherit" className="scale-[0.667] transition-transform motion-reduce:transition-none group-hover/pin:scale-100 group-focus-visible/pin:scale-100" />
          </button>
        </ConversationTooltip>
      </div>
    );
  };

  return (
    <aside className="relative z-[60] w-[56px] shrink-0 bg-transparent px-2 pb-3 pt-0" aria-label="Conversations">
      <div className="flex h-full min-h-0 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden pb-2">
        {/* Sprint 186 (R6): the team on top, then plain chats and the history as before (option B). */}
        <TeamSection />
        <ConversationTooltip label="New chat">
          <button type="button" aria-label="New chat" onClick={requestNew} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-[var(--r-accent)] text-[var(--r-on-accent)] shadow-md transition-colors motion-reduce:transition-none hover:bg-[var(--r-accent-deep)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80">
            <Icon name="plus" size={16} tone="inherit" />
          </button>
        </ConversationTooltip>

        {ids.length > 0 && (
          <div className="flex w-full flex-col items-center">
            <div className="flex w-full flex-col items-center gap-1">
              {pinnedRailIds.map(renderEntry)}
            </div>
            {pinnedRailIds.length > 0 && automaticRailIds.length > 0 && (
              <div aria-hidden="true" className="my-1 h-px w-6 shrink-0 bg-[var(--r-hairline-strong)]" />
            )}
            <div className="flex w-full flex-col items-center gap-1">
              {automaticRailIds.map(renderEntry)}
            </div>
          </div>
        )}

        <ConversationTooltip label={allConversationsLabel}>
          <button type="button" aria-label={allConversationsLabel} aria-pressed={showPanel} onClick={togglePanel} className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] text-[var(--r-ink-muted)] outline-none transition-colors motion-reduce:transition-none hover:text-[var(--r-ink-strong)] focus-visible:ring-2 focus-visible:ring-[var(--r-accent)] ${showPanel ? 'bg-[var(--r-accent-soft)] text-[var(--r-accent)]' : 'hover:bg-[var(--r-hairline)]'}`}>
            <Icon name="clock-counter-clockwise" size={16} tone="inherit" />
            {historyDot && historyDot !== 'working' && <span data-history-dot={historyDot} className={`absolute bottom-[3px] right-[3px] h-2 w-2 rounded-full ${historyDot === 'role-yes' ? 'bg-[var(--r-error)]' : historyDot === 'role-unread' ? 'bg-[var(--r-accent)]' : 'bg-[var(--r-warning)]'} ring-2 ring-[var(--r-surface-muted)]`} aria-hidden="true" />}
            {historyDot === 'working' && <span className="absolute bottom-[3px] right-[3px] h-2 w-2 animate-pulse rounded-full bg-[var(--r-accent)] ring-2 ring-[var(--r-surface-muted)] motion-reduce:animate-none" aria-hidden="true" />}
          </button>
        </ConversationTooltip>
      </div>
    </aside>
  );
}
