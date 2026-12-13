/**
 * Sprint 186 (R7): the role's card. A new role conversation opens with it,
 * and the head's face or name opens it later. What the role serves, how much
 * it remembers, the skills it starts with; its AI and face are changed here,
 * since the model menu leaves a role's conversation.
 */
import type { AgentId } from '../../../../../src/agent/types';
import { RUNTIME_ORDER } from '../../../../../src/runtime/registry';
import type { TeamRoleV1 } from '../../../../../src/roles/teamTypes';
import { Alert, AlertDescription } from '../../ui/alert';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/Icon';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { Tooltip } from '../../ui/tooltip';
import { RUNTIME_LABELS } from '../runtimeAvailability';
import { useAISidebarStore } from '../store';
import { FaceAvatar } from './FaceAvatar';
import { FACES } from './faces';
import { roleIdOfConversation, roleMemoryLine } from './teamModel';

/** Radix Select has no empty value: this stands for "the chat's AI". */
const CHAT_AI = 'chat';

/** Sprint 186 (R6): a team action that failed, said where the person is looking (PR 1251 review). */
export function TeamNotice() {
  const notice = useAISidebarStore((s) => s.teamNotice);
  const dismiss = useAISidebarStore((s) => s.dismissTeamNotice);
  if (!notice) return null;
  return (
    <div className="mx-3 mb-2 mt-1">
      <Alert variant="destructive" className="flex items-start justify-between gap-2">
        <AlertDescription>{notice}</AlertDescription>
        <Tooltip label="Close" side="left">
          <Button type="button" variant="ghost" size="icon-2xs" aria-label="Close" onClick={dismiss}><Icon name="x" size={12} tone="inherit" /></Button>
        </Tooltip>
      </Alert>
    </div>
  );
}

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
  const selectRoleRuntime = useAISidebarStore((s) => s.selectRoleRuntime);
  // A save from the card (AI, face) shows its failure here, not in the closed sheet (PR 1251 review).
  const save = useAISidebarStore((s) => s.roleSave);
  const sheetOpen = useAISidebarStore((s) => s.roleSheet !== null);
  // The AI an empty Runs on resolves to: the chat's own (the Experience lead: name it, the chat has no model menu).
  const chatAI = useAISidebarStore((s) => (s.activeConversationId ? s.conversations[s.activeConversationId]?.pendingRuntime.runtimeId : undefined) ?? 'claude-code');
  const fields = { name: role.name, serves: role.serves, face: role.face, startsWithSkills: role.startsWithSkills, never: role.never, body: role.body, ...(role.runsOn ? { runsOn: role.runsOn } : {}) };

  const changeAI = (value: string) => {
    const runsOn = value ? { runtime: value as AgentId } : undefined;
    saveRole(role.id, { ...fields, runsOn });
    if (runsOn) selectRoleRuntime(runsOn.runtime);
  };
  const nextFace = () => {
    const at = FACES.findIndex((f) => f.id === role.face);
    saveRole(role.id, { ...fields, face: FACES[(at + 1) % FACES.length].id });
  };

  return (
    <section aria-label={`${role.name}'s card`} className="relative mx-3 mb-2 mt-1 flex flex-col items-center gap-1.5 rounded-[10px] border border-[var(--r-hairline)] bg-[var(--r-surface)] px-4 pb-3.5 pt-4 text-center">
      {closable && (
        <span className="absolute right-1.5 top-1.5">
          <Tooltip label="Close the card" side="left">
            <Button type="button" variant="ghost" size="icon-2xs" aria-label="Close the card" onClick={() => setOpen(false)}>
              <Icon name="x" size={12} tone="inherit" />
            </Button>
          </Tooltip>
        </span>
      )}
      {role.cloudOnly ? <FaceAvatar faceId={role.face} size={52} /> : <Tooltip label="Change face" side="top">
        <Button type="button" variant="ghost" aria-label={`Change ${role.name}'s face`} onClick={nextFace} className="h-auto rounded-full p-0">
          <FaceAvatar faceId={role.face} size={52} />
        </Button>
      </Tooltip>}
      <h3 className="m-0 text-[14px] font-semibold text-[var(--r-ink-strong)]">{role.name}</h3>
      <p className="m-0 max-w-[36ch] text-[12px] leading-[1.45] text-[var(--r-ink-body)]">
        {role.serves ? `Serves ${role.serves}. ` : ''}{role.cloudOnly ? 'Kept online only.' : roleMemoryLine(role)}
      </p>
      {role.startsWithSkills.length > 0 && (
        <ul aria-label="Starts with skills" className="m-0 flex list-none flex-wrap justify-center gap-1 p-0">
          {role.startsWithSkills.map((skill) => (
            <li key={skill} className="rounded-full border border-[var(--r-hairline-strong)] px-2 py-0.5 text-[11px] text-[var(--r-ink-body)]">{skill}</li>
          ))}
        </ul>
      )}
      {!role.cloudOnly && <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--r-ink-muted)]">
        <label htmlFor={`runs-on-${role.id}`}>Runs on</label>
        <Tooltip label="The AI this role works on" side="top">
          <Select value={role.runsOn?.runtime ?? CHAT_AI} onValueChange={(v) => changeAI(v === CHAT_AI ? '' : v)}>
            <SelectTrigger id={`runs-on-${role.id}`} className="h-7 w-auto gap-1.5 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={CHAT_AI}>{`The chat's AI (${RUNTIME_LABELS[chatAI]})`}</SelectItem>
              {RUNTIME_ORDER.map((id) => <SelectItem key={id} value={id}>{RUNTIME_LABELS[id]}</SelectItem>)}
            </SelectContent>
          </Select>
        </Tooltip>
      </div>}
      {save?.error && !sheetOpen && <p role="alert" className="m-0 text-[12px] text-[var(--r-error)]">{save.error}</p>}
      <div className="mt-1 flex flex-wrap justify-center gap-1">
        <Tooltip label={`Start a new conversation with ${role.name}`} side="top">
          <Button type="button" variant="link" size="compact" onClick={() => openRoleChat(role.id, { fresh: true })}>New conversation with {role.name}</Button>
        </Tooltip>
        <Tooltip label="Open the role's sheet" side="top">
          <Button type="button" variant="ghost" size="compact" onClick={() => openRoleSheet({ mode: 'edit', roleId: role.id })}>Edit role</Button>
        </Tooltip>
      </div>
    </section>
  );
}