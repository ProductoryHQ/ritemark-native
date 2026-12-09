/**
 * AgentMentionPopup — Autocomplete popup for @agent mentions.
 *
 * Shows when user types `@` in the chat input, with keyboard navigation
 * and fuzzy filtering.
 *
 * Keyboard handling is driven by the parent (ChatInput) via imperative ref,
 * not by window-level listeners — this avoids event ordering races.
 *
 * Like SlashCommandPopup, the popup is as wide as the composer (left and right
 * are both set), so the conversation column never cuts it off at the thread
 * rail; a long name or description is shortened with an ellipsis.
 */

import { Fragment, useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import { Icon } from '../ui/Icon';
import { type AgentDefinition, filterAgents } from './agentRegistry';
import { useAISidebarStore } from './store';
import { FaceAvatar } from './team/FaceAvatar';
import { roleLine } from './team/teamModel';
import { useDismissOnOutside } from '../../lib/dismissOnOutside';
import type { TeamRoleV1 } from '../../../../src/roles/teamTypes';

/** Sprint 186 R8: the team first, then the agent files. */
type MentionRow = { kind: 'role'; role: TeamRoleV1 } | { kind: 'agent'; agent: AgentDefinition };

/** Roles whose name starts a word with the query, then the agent files that match it (pure, tested). */
export function mentionRows(roles: TeamRoleV1[], agents: AgentDefinition[], query: string): MentionRow[] {
  const q = query.trim().toLowerCase();
  const roleRows = roles
    .filter((role) => !q || role.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)) || role.id.startsWith(q))
    .map((role) => ({ kind: 'role' as const, role }));
  const agentRows = (q ? filterAgents(agents, q) : agents).map((agent) => ({ kind: 'agent' as const, agent }));
  return [...roleRows, ...agentRows];
}

export interface AgentMentionPopupHandle {
  /** Returns true if the key was handled by the popup */
  handleKeyDown(e: React.KeyboardEvent): boolean;
}

interface AgentMentionPopupProps {
  query: string;
  onSelect: (agent: AgentDefinition) => void;
  onSelectRole?: (role: TeamRoleV1) => void;
  /** Sprint 186 R8: whether the role's AI is ready; a role whose AI isn't is greyed with that AI's words. */
  roleReach?: (role: TeamRoleV1) => { usable: boolean; ai?: string; note?: string };
  /** Review of #1260 (C): the chat's own role is not listed (a message isn't sent to the chat it is in). */
  excludeRoleId?: string;
  onClose: () => void;
  position: { top: number; left: number };
  /** Room above the composer, in px: the list is never taller, so it cannot run past the top of the panel. */
  maxHeight?: number;
}

export const AgentMentionPopup = forwardRef<AgentMentionPopupHandle, AgentMentionPopupProps>(
  function AgentMentionPopup({ query, onSelect, onSelectRole, roleReach, excludeRoleId, onClose, position, maxHeight }, ref) {
    const [selectedIndex, setSelectedIndex] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);
    const discoveredAgents = useAISidebarStore((s) => s.discoveredAgents);
    const teamRoles = useAISidebarStore((s) => s.teamRoles);
    const agents = mentionRows(teamRoles.filter((role) => role.id !== excludeRoleId), discoveredAgents, query);
    // Review of #1260 (I): a click outside closes the list, as every popup does.
    useDismissOnOutside(listRef, onClose);
    const reach = (row: MentionRow) => (row.kind === 'role' ? roleReach?.(row.role) ?? { usable: true } : { usable: true });
    const pick = (row: MentionRow) => {
      if (!reach(row).usable) return;
      if (row.kind === 'role') onSelectRole?.(row.role);
      else onSelect(row.agent);
    };

    // Reset selection when agents list changes: the first row that can be picked.
    useEffect(() => {
      setSelectedIndex(Math.max(0, agents.findIndex((row) => reach(row).usable)));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [agents.length]);
    /** The next row that can be picked, from `from` in `step` direction; greyed rows are passed over. */
    const nextUsable = (from: number, step: 1 | -1): number => {
      for (let i = 1; i <= agents.length; i++) {
        const at = (from + step * i + agents.length * 2) % agents.length;
        if (reach(agents[at]).usable) return at;
      }
      return from;
    };

    // Scroll selected item into view
    useEffect(() => {
      if (listRef.current) {
        const selectedEl = listRef.current.querySelector(`[data-row-index="${selectedIndex}"]`) as HTMLElement | null;
        selectedEl?.scrollIntoView({ block: 'nearest' });
      }
    }, [selectedIndex]);

    // Expose keyboard handler to parent via ref
    useImperativeHandle(ref, () => ({
      handleKeyDown(e: React.KeyboardEvent): boolean {
        switch (e.key) {
          case 'ArrowDown':
            e.preventDefault();
            setSelectedIndex((i) => nextUsable(i, 1));
            return true;
          case 'ArrowUp':
            e.preventDefault();
            setSelectedIndex((i) => nextUsable(i, -1));
            return true;
          case 'Enter':
          case 'Tab':
            e.preventDefault();
            // A greyed row is never picked; with nothing to pick, Enter closes the list instead of doing nothing.
            if (agents[selectedIndex] && reach(agents[selectedIndex]).usable) pick(agents[selectedIndex]);
            else onClose();
            return true;
          case 'Escape':
            e.preventDefault();
            onClose();
            return true;
          default:
            return false;
        }
      },
    }), [agents, selectedIndex, onSelect, onSelectRole, onClose]);

    if (agents.length === 0) {
      return (
        <div
          className="absolute z-50 bg-[var(--vscode-editorWidget-background)] border border-[var(--vscode-editorWidget-border)] rounded-md shadow-lg py-1 mx-3"
          style={{ bottom: '100%', left: position.left, right: 0, marginBottom: 4 }}
          ref={listRef}
        >
          <div className="px-3 py-2 text-xs text-[var(--r-ink-muted)]">
            No roles or agents found
          </div>
        </div>
      );
    }

    return (
      <div
        className="absolute z-50 bg-[var(--vscode-editorWidget-background)] border border-[var(--vscode-editorWidget-border)] rounded-md shadow-lg py-1 mx-3 max-h-[240px] overflow-y-auto"
        style={{ bottom: '100%', left: position.left, right: 0, marginBottom: 4, ...(maxHeight === undefined ? {} : { maxHeight: Math.min(240, maxHeight) }) }}
        ref={listRef}
      >
        {agents.map((row, index) => (
          <Fragment key={row.kind === 'role' ? `role:${row.role.id}` : row.agent.id}>
          {/* Sprint 186 R8 (the Experience lead): the team first, then Claude's own agents, each under its label */}
          {(index === 0 || agents[index - 1].kind !== row.kind) && (
            <div className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--r-ink-muted)]">
              {row.kind === 'role' ? 'Your team' : "Claude's own"}
            </div>
          )}
          <button
            data-row-index={index}
            disabled={!reach(row).usable}
            aria-disabled={!reach(row).usable}
            className={`w-full px-3 py-2 flex items-start gap-2 text-left hover:bg-[var(--r-surface-soft)] disabled:opacity-50 ${
              index === selectedIndex
                ? 'bg-[var(--r-accent-soft)] text-[var(--r-accent-deep)]'
                : ''
            }`}
            onClick={() => pick(row)}
            onMouseEnter={() => reach(row).usable && setSelectedIndex(index)}
          >
            {row.kind === 'role' ? (
              <FaceAvatar faceId={row.role.face} size={20} className="shrink-0" />
            ) : (
              <Icon name="robot" size={16} className="mt-0.5 shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{row.kind === 'role' ? row.role.name : row.agent.name}</div>
              <div className="text-xs text-[var(--r-ink-muted)] truncate">
                {row.kind === 'role'
                  ? reach(row).note ?? [roleLine(row.role), reach(row).ai].filter(Boolean).join(' · ')
                  : row.agent.description}
              </div>
            </div>
          </button>
          </Fragment>
        ))}
      </div>
    );
  }
);
