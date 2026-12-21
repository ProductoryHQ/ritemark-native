/**
 * Sprint 193 (PR 2): messages between roles in a role's chat. The Experience lead's design:
 * - a message from another role sits on the left, like the role's own messages: the sender's 20px face and
 *   "Writer wrote about Northwind follow-up" (the card's title opens the card; "Writer wrote" with no card), then the
 *   text quoted with a 2px hairline-strong rule and no fill;
 * - a message this role sent: a small muted "Sent to Checker" line with the receiver's 16px face in front, opening the
 *   thread on Project home, unfolded.
 */
import { vscode } from '../../../lib/vscode';
import type { RoleChatMessageV1 } from '../../../../../src/roles/teamTypes';
import { chatFontStyle } from '../ChatBubbles';
import { FaceAvatar } from './FaceAvatar';
import { Tooltip } from '../../ui/tooltip';
import { roleWroteWords } from './roleMessagePlacement';

const openCard = (cardId: string) => vscode.postMessage({ type: 'roles/openCard', cardId });

const LINK = 'inline rm-focus-ring rounded-sm font-medium text-[var(--r-ink-strong)] underline decoration-[var(--r-hairline-strong)] underline-offset-2 hover:text-[var(--r-accent)] hover:decoration-[var(--r-accent)]';

/** A message another role wrote to this one. */
export function RoleMessageBubble({ message }: { message: RoleChatMessageV1 }) {
  const words = roleWroteWords(message);
  const cardId = message.card?.id;
  return (
    <article
      data-role-message={message.id}
      aria-label={`${words.lead}${words.card ?? ''}`}
      className="flex flex-col items-start gap-1.5"
    >
      <div data-role-message-head className="flex min-w-0 max-w-full items-start gap-1.5 text-[12px] leading-[1.45] text-[var(--r-ink-muted)]">
        <FaceAvatar faceId={message.from.face} size={20} />
        {/* Wraps in a narrow sidebar, so the card name stays whole (the Experience lead); the face stays on the first line */}
        <span className="min-w-0 pt-px [overflow-wrap:anywhere]">
          {words.lead}
          {/* Inline, so the line wraps word by word and the whole title stays the link (the Experience lead). A span with
              the link role, not an <a href>: the webview host would treat a link's click as navigation. */}
          {words.card && cardId && (
            <Tooltip label={`Open the card ${words.card}`} asChild>
            <span
              role="link"
              tabIndex={0}
              data-role-message-card={cardId}
              aria-label={`Open the card ${words.card}`}
              className={LINK}
              onClick={() => openCard(cardId)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                openCard(cardId);
              }}
            >
              {words.card}
            </span>
            </Tooltip>
          )}
        </span>
      </div>
      <blockquote
        data-role-message-text
        className="m-0 border-0 border-l-2 border-solid border-l-[var(--r-hairline-strong)] bg-transparent py-0.5 pl-3 text-[var(--r-ink-body)] whitespace-pre-wrap [overflow-wrap:anywhere]"
        style={chatFontStyle}
      >
        {message.text}
      </blockquote>
    </article>
  );
}

/** A message this role sent to another role. */
export function SentToRoleLine({ message }: { message: RoleChatMessageV1 }) {
  const name = message.to.name;
  return (
    // Flush with the role's own messages and the received message's face (the Experience lead): no inset.
    <div data-sent-to-role={message.id} className="flex items-center">
      <Tooltip label="Open the thread on Project home" asChild>
      <button
        type="button"
        aria-label={`Sent to ${name}. Open the thread on Project home`}
        className="rm-focus-ring inline-flex items-center gap-1.5 rounded-sm border-0 bg-transparent px-0 py-0.5 text-[11px] leading-[1.4] text-[var(--r-ink-muted)] hover:text-[var(--r-accent)]"
        onClick={() => vscode.postMessage({ type: 'roles/openThread', thread: message.thread })}
      >
        <FaceAvatar faceId={message.to.face} size={16} />
        <span>Sent to {name}</span>
      </button>
      </Tooltip>
    </div>
  );
}

/** One message between roles, as the chat draws it. */
export function RoleChatMessage({ message }: { message: RoleChatMessageV1 }) {
  return message.direction === 'in' ? <RoleMessageBubble message={message} /> : <SentToRoleLine message={message} />;
}
