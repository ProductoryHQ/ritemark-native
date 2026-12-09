/**
 * Sprint 186 (R7): the role's card. A new role conversation opens with it,
 * and the head's face or name opens it later. What the role serves, how much
 * it remembers, the skills it starts with; its AI and face are changed here,
 * since the model menu leaves a role's conversation.
 */
import type { AgentId } from '../../../../../src/agent/types';
import { RUNTIME_ORDER } from '../../../../../src/runtime/registry';
import type { TeamRoleV1 } from '../../../../../src/roles/teamTypes';
import { Icon } from '../../ui/Icon';
import { RUNTIME_LABELS } from '../runtimeAvailability';
import { useAISidebarStore } from '../store';
import { FaceAvatar } from './FaceAvatar';
import { FACES } from './faces';
import { roleIdOfConversation, roleMemoryLine } from './teamModel';

export function RoleCardSlot() {
  const activeId = useAISidebarStore((s) => s.activeConversationId);
  const conversations = useAISidebarStore((s) => s.conversations);
  const summaries = useAISidebarStore((s) => s.hostConversations);
  const roles = useAISidebarStore((s) => s.teamRoles);
  const open = useAISidebarStore((s) => s.roleCardOpen);
  const roleId = roleIdOfConversation(conversations, summaries, activeId);
  const role = roleId ? roles.find((r) => r.id === roleId) : undefined;
  if (!role || !activeId) return null;
  const conversation = conversations[activeId];
  const empty = !conversation || (conversation.agentConversation.length === 0 && conversation.codexConversation.length === 0);
  if (!empty && !open) return null;
  return <RoleCard role={role} closable={!empty} />;
}

function RoleCard({ role, closable }: { role: TeamRoleV1; closable: boolean }) {
  const setOpen = useAISidebarStore((s) => s.setRoleCardOpen);
  const saveRole = useAISidebarStore((s) => s.saveRole);
  const openRoleChat = useAISidebarStore((s) => s.openRoleChat);
  const openRoleSheet = useAISidebarStore((s) => s.openRoleSheet);
  const selectAgent = useAISidebarStore((s) => s.selectAgent);
  // The AI an empty Runs on resolves to: the chat's own (the Experience lead: name it, the chat has no model menu).
  const chatAI = useAISidebarStore((s) => (s.activeConversationId ? s.conversations[s.activeConversationId]?.pendingRuntime.runtimeId : undefined) ?? 'claude-code');
  const fields = { name: role.name, serves: role.serves, face: role.face, startsWithSkills: role.startsWithSkills, never: role.never, body: role.body, ...(role.runsOn ? { runsOn: role.runsOn } : {}) };

  const changeAI = (value: string) => {
    const runsOn = value ? { runtime: value as AgentId } : undefined;
    saveRole(role.id, { ...fields, runsOn });
    if (runsOn) selectAgent(runsOn.runtime);
  };
  const nextFace = () => {
    const at = FACES.findIndex((f) => f.id === role.face);
    saveRole(role.id, { ...fields, face: FACES[(at + 1) % FACES.length].id });
  };

  return (
    <section aria-label={`${role.name}'s card`} className="relative mx-3 mb-2 mt-1 flex flex-col items-center gap-1.5 rounded-[10px] border border-[var(--r-hairline)] bg-[var(--r-surface)] px-4 pb-3.5 pt-4 text-center">
      {closable && (
        <button type="button" aria-label="Close the card" onClick={() => setOpen(false)} className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-[var(--r-ink-muted)] outline-none hover:bg-[var(--r-surface-soft)] hover:text-[var(--r-ink-strong)] focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">
          <Icon name="x" size={12} tone="inherit" />
        </button>
      )}
      <button type="button" aria-label={`Change ${role.name}'s face`} title="Change face" onClick={nextFace} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">
        <FaceAvatar faceId={role.face} size={52} />
      </button>
      <h3 className="m-0 text-[14px] font-semibold text-[var(--r-ink-strong)]">{role.name}</h3>
      <p className="m-0 max-w-[36ch] text-[12px] leading-[1.45] text-[var(--r-ink-body)]">
        {role.serves ? `Serves ${role.serves}. ` : ''}{roleMemoryLine(role)}
      </p>
      {role.startsWithSkills.length > 0 && (
        <ul aria-label="Starts with skills" className="m-0 flex list-none flex-wrap justify-center gap-1 p-0">
          {role.startsWithSkills.map((skill) => (
            <li key={skill} className="rounded-full border border-[var(--r-hairline-strong)] px-2 py-0.5 text-[11px] text-[var(--r-ink-body)]">{skill}</li>
          ))}
        </ul>
      )}
      <label className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--r-ink-muted)]">
        Runs on
        <select value={role.runsOn?.runtime ?? ''} onChange={(e) => changeAI(e.target.value)} className="rounded-md border border-[var(--r-hairline-strong)] bg-[var(--r-surface)] px-1.5 py-0.5 text-[12px] text-[var(--r-ink-strong)] outline-none focus:border-[var(--r-accent)]">
          <option value="">{`The chat's AI (${RUNTIME_LABELS[chatAI]})`}</option>
          {RUNTIME_ORDER.map((id) => <option key={id} value={id}>{RUNTIME_LABELS[id]}</option>)}
        </select>
      </label>
      <div className="mt-1 flex flex-wrap justify-center gap-3 text-[12px]">
        <button type="button" onClick={() => openRoleChat(role.id, { fresh: true })} className="font-medium text-[var(--r-accent)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">New conversation with {role.name}</button>
        <button type="button" onClick={() => openRoleSheet({ mode: 'edit', roleId: role.id })} className="text-[var(--r-ink-muted)] outline-none hover:text-[var(--r-ink-strong)] focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">Edit role</button>
      </div>
    </section>
  );
}
