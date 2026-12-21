/** Sprint 193 (PR 2): the store side of the messages between roles in a role's chat. */
import { useEffect, useMemo } from 'react';
import { vscode } from '../../../lib/vscode';
import type { RoleChatMessageV1 } from '../../../../../src/roles/teamTypes';
import { useAISidebarStore } from '../store';
import { roleChatSpans, roleMessagesForChat } from './roleMessagePlacement';
import { roleIdOfConversation } from './teamModel';

const NONE: RoleChatMessageV1[] = [];

/** The role whose chat is in front, if it is a role's chat. */
export function useActiveRoleId(): string | undefined {
  return useAISidebarStore((s) => roleIdOfConversation(s.conversations, s.hostConversations, s.activeConversationId));
}

/** Ask the host for the messages of the role in front, whenever that role changes. Mounted once, by the sidebar. */
export function useRoleMessagesRequest(): void {
  const roleId = useActiveRoleId();
  useEffect(() => {
    vscode.postMessage({ type: 'roles/messages-request', roleId: roleId ?? null });
  }, [roleId]);
}

/** The messages between roles this chat shows, oldest first (`roleMessagesForChat`'s rule). */
export function useChatRoleMessages(conversationId: string): RoleChatMessageV1[] {
  const roleMessages = useAISidebarStore((s) => s.roleMessages);
  const summaries = useAISidebarStore((s) => s.hostConversations);
  const conversations = useAISidebarStore((s) => s.conversations);
  return useMemo(() => {
    const roleId = roleIdOfConversation(conversations, summaries, conversationId);
    if (!roleId || roleMessages?.roleId !== roleId || !roleMessages.messages.length) return NONE;
    const chats = Object.fromEntries(Object.values(conversations).map((chat) => {
      const turns = [...chat.agentConversation, ...chat.codexConversation].map((turn) => turn.timestamp);
      return [chat.id, { id: chat.id, roleId: chat.roleId, createdAt: chat.createdAt, firstTurnAt: turns.length ? Math.min(...turns) : undefined }];
    }));
    const shown = roleMessagesForChat(roleMessages.messages, conversationId, roleChatSpans(roleId, summaries, chats));
    return shown.length ? shown : NONE;
  }, [roleMessages, summaries, conversations, conversationId]);
}
