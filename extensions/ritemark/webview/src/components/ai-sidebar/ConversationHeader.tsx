/**
 * Sprint 122 (#282) — the conversation you are in, named, with its actions.
 *
 * Until now the active conversation was named only in the rail's hover
 * tooltip. This header names it above the transcript and offers the same three
 * actions as History — rename, pin or unpin, delete — through the same code:
 * `conversationPinState` for the five-pin limit and its wording, and
 * `useConversationDialogs` for the very dialogs History opens.
 *
 * The actions sit behind one ⋮ button (Jarmo, 2026-09-23), so the title keeps
 * the width. A conversation the host has not saved yet has no summary, so
 * there is nothing to rename, pin or delete: the header shows its provisional
 * title and no menu. A long title truncates on screen; the heading keeps the
 * whole string, so a screen reader reads it in full, and the tooltip shows it.
 *
 * Sprint 155 (PR 2, experience 45): the chat's document icon before the name —
 * the document the chat changed last that still exists. A click brings its tab
 * forward (the host's `chat-document:bring-forward`); nothing else does. A chat
 * that changed nothing has none, and its name starts where it always did.
 */
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, MoreActionsTrigger } from '../ui/dropdown-menu';
import { Icon } from '../ui/Icon';
import { Tooltip } from '../ui/tooltip';
import { ChatDocumentButton } from './ChatDocumentIcon';
import { useConversationDialogs } from './ConversationDialogs';
import { conversationPinState, headerStatusLabel } from './conversationActionsModel';
import { useAISidebarStore } from './store';
import { deriveThreadTitle, NEW_THREAD_TITLE } from './threadStatus';
import { RUNTIME_LABELS, openCodeLabel } from './runtimeAvailability';
import { resolveAIIdentity } from './aiDisclosure';
import { FaceAvatar } from './team/FaceAvatar';
import { roleHeadLine, roleIdOfConversation } from './team/teamModel';

export function ConversationHeader() {
  const activeId = useAISidebarStore((state) => state.activeConversationId);
  const summaries = useAISidebarStore((state) => state.hostConversations);
  const pinnedIds = useAISidebarStore((state) => state.pinnedConversationIds);
  const activeConversation = useAISidebarStore((state) =>
    state.activeConversationId ? state.conversations[state.activeConversationId] ?? null : null,
  );
  const pin = useAISidebarStore((state) => state.pinConversation);
  const unpin = useAISidebarStore((state) => state.unpinConversation);
  const document = useAISidebarStore((state) => (state.activeConversationId ? state.chatDocuments[state.activeConversationId] : undefined));
  const bringForward = useAISidebarStore((state) => state.bringChatDocumentForward);
  const { requestRename, requestDelete, dialogs } = useConversationDialogs();

  const summary = activeId ? summaries.find((item) => item.conversationId === activeId) ?? null : null;
  const title = summary?.title ?? (activeConversation ? deriveThreadTitle(activeConversation) : NEW_THREAD_TITLE);
  // Only a live state (working, needs you); a turn that ended leaves just the title (Sprint 139).
  const status = summary ? headerStatusLabel(summary) : null;
  const pinState = summary ? conversationPinState(summary.conversationId, title, pinnedIds) : null;
  const menuLabel = `More actions for ${title}`;
  // Sprint 186 (R7): a role's chat is headed by its face, its name and "AI · model · serves whom".
  const conversations = useAISidebarStore((state) => state.conversations);
  const roles = useAISidebarStore((state) => state.teamRoles);
  const setRoleCardOpen = useAISidebarStore((state) => state.setRoleCardOpen);
  const roleId = roleIdOfConversation(conversations, summaries, activeId);
  const role = roleId ? roles.find((r) => r.id === roleId) : undefined;
  const models = useAISidebarStore((state) => state.models);
  const codexModels = useAISidebarStore((state) => state.codexModels);
  const byokProviderModels = useAISidebarStore((state) => state.byokProviderModels);
  const geminiModels = useAISidebarStore((state) => state.geminiModels);
  // The same names the composer shows (aiDisclosure.ts), not raw model ids.
  const roleIdentity = role && activeConversation
    ? resolveAIIdentity({
        runtimeId: activeConversation.pendingRuntime.runtimeId,
        pendingModelId: activeConversation.pendingRuntime.modelId,
        claudeModelId: activeConversation.selectedModel,
        codexModelId: activeConversation.codexSelectedModel,
        openCodeModelValue: activeConversation.opencodeSelectedModel,
        claudeModels: models,
        codexModels,
        byokProviderModels,
        geminiModels,
      })
    : null;
  // OpenCode's models by their names, as the rail does (openCodeLabel); the others as the AI notice names them.
  const roleModelLabel = !roleIdentity || !activeConversation ? null
    : activeConversation.pendingRuntime.runtimeId === 'opencode'
      ? openCodeLabel(byokProviderModels, activeConversation.opencodeSelectedModel || activeConversation.pendingRuntime.modelId) ?? null
      : roleIdentity.modelLabel && roleIdentity.modelLabel !== 'Not selected' ? roleIdentity.modelLabel : null;

  return (
    <header
      aria-label="Current conversation"
      className="flex min-h-[40px] shrink-0 items-center gap-2 bg-transparent py-1 pl-3 pr-1.5"
    >
      {document && activeId && <ChatDocumentButton document={document} onBringForward={() => bringForward(activeId)} />}

      {role && activeConversation ? (
        <button
          type="button"
          onClick={() => setRoleCardOpen(true)}
          aria-label={`${role.name}: open the card`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]"
        >
          <FaceAvatar faceId={role.face} size={28} />
          <span className="flex min-w-0 flex-col">
            <h2 className="m-0 truncate font-ui text-[13px] font-semibold leading-[1.3] text-[var(--r-ink-strong)]">{role.name}</h2>
            <span className="truncate font-ui text-[11px] leading-[1.3] text-[var(--r-ink-muted)]" title={title}>
              {roleHeadLine(role, RUNTIME_LABELS[activeConversation.pendingRuntime.runtimeId], roleModelLabel)}
            </span>
          </span>
        </button>
      ) : (
      <Tooltip label={title} className="min-w-0 flex-1">
        <h2 className="m-0 min-w-0 flex-1 truncate font-ui text-[13px] font-semibold leading-[1.35] text-[var(--r-ink-strong)]">
          {title}
        </h2>
      </Tooltip>
      )}

      {status && (
        <span role="status" className="shrink-0 font-ui text-[11px] text-[var(--r-ink-muted)]">
          {status}
        </span>
      )}

      {summary && pinState && (
        <DropdownMenu modal={false}>
          <MoreActionsTrigger label={menuLabel} density="header" />
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => requestRename(summary)}>
              <Icon name="pencil-simple" size={14} />
              Rename…
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={pinState.atCapacity}
              onSelect={() => {
                if (pinState.pinned) unpin(summary.conversationId);
                else pin(summary.conversationId);
              }}
            >
              <Icon name={pinState.icon} size={14} />
              {pinState.atCapacity ? pinState.label : pinState.action}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem tone="danger" onSelect={() => requestDelete(summary)}>
              <Icon name="trash" size={14} />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {dialogs}
    </header>
  );
}
