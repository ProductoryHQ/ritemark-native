/**
 * Sprint 186 (R6): the team on top of the right rail (Jarmo's option B,
 * 9 December 2026). Each role's face, with a green dot while a turn runs, a
 * red badge while an approval waits and a ring on the chat in front; the small
 * + adds to the team or starts a chat without a role. With no roles, a faded
 * Writer offers itself.
 */
import { useMemo, useState } from 'react';
import { Icon } from '../../ui/Icon';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu';
import { ConversationTooltip } from '../ConversationTooltip';
import { useAISidebarStore } from '../store';
import { FaceAvatar } from './FaceAvatar';
import { RemoveRoleDialog } from './RemoveRoleDialog';
import { STARTER_LINES, TEAM_SCROLL_AFTER, roleIdOfConversation, roleStatus, roleTooltip } from './teamModel';
import type { StarterIdV1, TeamRoleV1 } from '../../../../../src/roles/teamTypes';

/** Words the empty state puts in Writer's box (the Experience lead, 9 December 2026). */
export const WRITER_FIRST_PROMPT = 'Draft … from this folder in my voice';

const FACE_SLOT = 44; // 40px face + 4px gap
const STARTERS: Array<{ id: StarterIdV1; name: string }> = [
  { id: 'writer', name: 'Writer' },
  { id: 'researcher', name: 'Researcher' },
  { id: 'checker', name: 'Checker' },
];

export function TeamSection() {
  const roles = useAISidebarStore((s) => s.teamRoles);
  const unreadable = useAISidebarStore((s) => s.teamUnreadable);
  const summaries = useAISidebarStore((s) => s.hostConversations);
  const conversations = useAISidebarStore((s) => s.conversations);
  const activeId = useAISidebarStore((s) => s.activeConversationId);
  const openRoleChat = useAISidebarStore((s) => s.openRoleChat);
  const makeRole = useAISidebarStore((s) => s.makeRole);
  const openRoleSheet = useAISidebarStore((s) => s.openRoleSheet);
  const requestNew = useAISidebarStore((s) => s.requestNewThread);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

  const activeRoleId = roleIdOfConversation(conversations, summaries, activeId);
  const statuses = useMemo(
    () => new Map(roles.map((role) => [role.id, roleStatus(role.id, summaries, conversations)])),
    [roles, summaries, conversations],
  );
  const empty = roles.length === 0 && unreadable.length === 0;

  // A starter opens the sheet filled in (Make Writer saves it); one already on the team opens its chat.
  const addStarter = (starter: StarterIdV1) => {
    const existing = roles.find((role) => role.id === starter);
    if (existing) openRoleChat(existing.id);
    else openRoleSheet({ mode: 'make', starter });
  };

  return (
    <section aria-label="Team" className="flex w-full flex-col items-center">
      <div aria-hidden="true" className="pb-1 text-[9px] font-semibold uppercase tracking-[0.08em] text-[var(--r-ink-muted)]">Team</div>
      <div
        className="flex w-full flex-col items-center gap-1 overflow-y-auto overflow-x-hidden py-0.5"
        style={{ maxHeight: TEAM_SCROLL_AFTER * FACE_SLOT }}
      >
        {roles.map((role) => (
          <RoleFace
            key={role.id}
            role={role}
            active={activeRoleId === role.id}
            tooltip={roleTooltip(role.name, statuses.get(role.id) ?? { working: false, waitingCount: 0 })}
            working={statuses.get(role.id)?.working ?? false}
            waitingCount={statuses.get(role.id)?.waitingCount ?? 0}
            onOpen={() => openRoleChat(role.id)}
            onNew={() => openRoleChat(role.id, { fresh: true })}
            onEdit={() => openRoleSheet({ mode: 'edit', roleId: role.id })}
            onRemove={() => setRemoving({ id: role.id, name: role.name })}
          />
        ))}
        {unreadable.map((entry) => (
          <ContextMenu key={entry.id}>
            <ContextMenuTrigger asChild>
              <span>
                <ConversationTooltip label={`${entry.id} · ${entry.unreadable}`}>
                  <span tabIndex={0} aria-label={`${entry.id}: ${entry.unreadable}`} className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-[var(--r-hairline-strong)] text-[var(--r-ink-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">
                    <Icon name="warning" size={14} tone="inherit" />
                  </span>
                </ConversationTooltip>
              </span>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={() => setRemoving({ id: entry.id, name: entry.id })}>Remove from team</ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ))}
        {empty && (
          <ConversationTooltip label="Add Writer">
            <button
              type="button"
              aria-label="Add Writer"
              onClick={() => makeRole({ starter: 'writer' }, { open: true, fill: WRITER_FIRST_PROMPT })}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full outline-none transition-opacity motion-reduce:transition-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--r-accent)] [&>span]:hover:opacity-100"
            >
              <FaceAvatar faceId="writer" size={36} faded className="transition-opacity motion-reduce:transition-none" />
            </button>
          </ConversationTooltip>
        )}
      </div>

      <DropdownMenu>
        <ConversationTooltip label="Add to team">
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Add to team"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--r-hairline-strong)] text-[var(--r-ink-muted)] outline-none transition-colors motion-reduce:transition-none hover:border-[var(--r-accent)] hover:text-[var(--r-accent)] focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]"
            >
              <Icon name="plus" size={14} tone="inherit" />
            </button>
          </DropdownMenuTrigger>
        </ConversationTooltip>
        <DropdownMenuContent side="left" align="start" className="w-[232px]">
          <div className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--r-ink-muted)]">Add to team</div>
          {STARTERS.map((starter) => (
            <DropdownMenuItem key={starter.id} onSelect={() => addStarter(starter.id)} className="gap-2.5">
              <FaceAvatar faceId={starter.id} size={26} />
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] text-[var(--r-ink-strong)]">{starter.name}</span>
                <span className="text-[11px] text-[var(--r-ink-muted)]">{roles.some((r) => r.id === starter.id) ? 'On your team' : STARTER_LINES[starter.id]}</span>
              </span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => openRoleSheet({ mode: 'make' })} className="gap-2.5">
            <span aria-hidden="true" className="flex h-[26px] w-[26px] items-center justify-center rounded-full border border-dashed border-[var(--r-hairline-strong)] text-[var(--r-ink-muted)]"><Icon name="user" size={12} tone="inherit" /></span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[13px] text-[var(--r-ink-strong)]">Blank role</span>
              <span className="text-[11px] text-[var(--r-ink-muted)]">You write who it is</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <div className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--r-ink-muted)]">Chat without a role</div>
          <DropdownMenuItem onSelect={requestNew} className="gap-2.5">
            <span aria-hidden="true" className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-[var(--r-accent-soft)] text-[var(--r-accent)]"><Icon name="chat" size={12} tone="inherit" /></span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[13px] text-[var(--r-ink-strong)]">New chat</span>
              <span className="text-[11px] text-[var(--r-ink-muted)]">On the AI you choose</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div aria-hidden="true" className="my-2 h-px w-6 shrink-0 bg-[var(--r-hairline-strong)]" />
      <RemoveRoleDialog target={removing} onClose={() => setRemoving(null)} />
    </section>
  );
}

function RoleFace({
  role, active, tooltip, working, waitingCount, onOpen, onNew, onEdit, onRemove,
}: {
  role: TeamRoleV1;
  active: boolean;
  tooltip: string;
  working: boolean;
  waitingCount: number;
  onOpen: () => void;
  onNew: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="relative h-10 w-10 shrink-0">
          <ConversationTooltip label={tooltip}>
            <button
              type="button"
              aria-label={tooltip}
              aria-current={active ? 'true' : undefined}
              onClick={onOpen}
              className={`flex h-10 w-10 items-center justify-center rounded-full outline-none transition-shadow motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)] ${active ? 'ring-2 ring-[var(--r-accent)] ring-offset-2 ring-offset-[var(--r-surface-muted)]' : ''}`}
            >
              <FaceAvatar faceId={role.face} size={36} />
            </button>
          </ConversationTooltip>
          {working && waitingCount === 0 && (
            <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[var(--r-success)] ring-2 ring-[var(--r-surface-muted)]" />
          )}
          {waitingCount > 0 && (
            <span aria-hidden="true" className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--r-error)] px-1 text-[9px] font-semibold leading-none text-white ring-2 ring-[var(--r-surface-muted)]">
              {waitingCount}
            </span>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={onEdit}>Edit role</ContextMenuItem>
        <ContextMenuItem onSelect={onNew}>New conversation with {role.name}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onRemove}>Remove from team</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
