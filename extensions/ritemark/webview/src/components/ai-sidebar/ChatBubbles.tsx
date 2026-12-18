/**
 * ChatBubbles — shared UI primitives for user prompts and AI responses.
 * Used by both AgentView (Claude Code) and CodexView (Codex) for consistent styling.
 */

import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { fileIconOf } from '../../lib/fileIcon';
import { RenderedMarkdown } from './RenderedMarkdown';
import type { FileAttachment } from './types';
import { Button } from '../ui/button';
import { Tooltip } from '../ui/tooltip';
import { useAISidebarStore } from './store';

/** Common font size style using CSS variable with fallback */
export const chatFontStyle = { fontSize: 'var(--chat-font-size, 13px)' };

/** Show only the filename from a full path */
function displayFileName(path: string): string {
  const segments = path.replace(/\\/g, '/').split('/');
  return segments[segments.length - 1] || path;
}

// ── A role wrote first (Sprint 194 R7) ──

/** The muted line above a message a role wrote unasked: no user bubble, because the person said nothing. */
export function RoleFirstHeader({ children }: { children: ReactNode }) {
  return (
    <div data-role-first className="flex items-center gap-1.5 select-none text-[11px] text-[var(--r-ink-muted)]">
      <Icon name="chat-circle" size={12} />
      <span>{children}</span>
    </div>
  );
}

// ── User Prompt ──

export function PhoneBubbleLabel() {
  return <div className="mb-1 text-[10px] text-[var(--r-ink-muted)]">from your phone</div>;
}

interface UserPromptBubbleProps {
  fromPhone?: true;
  children: ReactNode;
  attachments?: FileAttachment[];
  /** Active file path that was included as context */
  activeFilePath?: string;
  /** A task card's title: shown with the task mark instead of the file (#477) */
  activeFileLabel?: string;
  /** Sprint 186 R8: @Writer sent this message here from another chat; the chip opens it. */
  from?: { conversationId: string; title: string };
}

export function UserPromptBubble({ children, attachments, activeFilePath, activeFileLabel, from, fromPhone }: UserPromptBubbleProps) {
  const openChat = useAISidebarStore((s) => s.loadSavedConversation);
  return (
    <div
      className="px-2.5 py-2 rounded bg-[var(--vscode-input-background)]"
      style={chatFontStyle}
    >
      {fromPhone && <PhoneBubbleLabel />}
      {from && (
        <Tooltip label="Open the chat this came from">
          <Button
            type="button"
            variant="ghost"
            data-from-chat={from.conversationId}
            className="mb-1.5 h-auto max-w-full justify-start gap-1 rounded px-1 py-0.5 text-[10px] font-normal text-[var(--r-ink-muted)] hover:text-[var(--r-accent)]"
            onClick={() => openChat(from.conversationId)}
          >
            <Icon name="arrow-left" size={12} className="shrink-0" />
            <span className="truncate">From: {from.title}</span>
          </Button>
        </Tooltip>
      )}
      {/* Active file context indicator */}
      {activeFilePath && (
        <div className="flex items-center gap-1 mb-1.5 text-[10px] text-[var(--r-ink-muted)]">
          <Icon name={activeFileLabel ? 'check-square' : fileIconOf(activeFilePath, 'file-text')} size={12} className="shrink-0" />
          <span className="truncate" title={activeFileLabel ?? activeFilePath}>
            {activeFileLabel ?? `Context: ${displayFileName(activeFilePath)}`}
          </span>
        </div>
      )}
      {attachments && attachments.length > 0 && (
        <div className="flex gap-1.5 mb-1.5 flex-wrap">
          {attachments.map((att) =>
            att.kind === 'image' && att.thumbnail ? (
              <img
                key={att.id}
                src={att.thumbnail}
                alt={att.name}
                className="w-16 h-16 object-cover rounded border border-[var(--r-hairline)]"
              />
            ) : (
              <span
                key={att.id}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border border-[var(--r-hairline)] text-[var(--r-ink-muted)]"
              >
                {att.name}
              </span>
            )
          )}
        </div>
      )}
      {/* Sprint 143 (#511): the person's own line breaks, as written (a task card's title, Done when and Files);
          a long word or path wraps inside the bubble. */}
      <div className="whitespace-pre-wrap [overflow-wrap:anywhere]" data-user-prompt-text>
        {children}
      </div>
    </div>
  );
}

// ── AI Response ──

interface AIResponseBubbleProps {
  fromPhone?: true;
  content: string;
  className?: string;
}

export function AIResponseBubble({ content, className, fromPhone }: AIResponseBubbleProps) {
  if (!content) return null;
  return (
    <div style={chatFontStyle} data-ai-answer>
      {fromPhone && <PhoneBubbleLabel />}
      <RenderedMarkdown content={content} className={className} />
    </div>
  );
}
