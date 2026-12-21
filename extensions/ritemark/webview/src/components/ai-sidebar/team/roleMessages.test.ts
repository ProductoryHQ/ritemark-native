/**
 * Sprint 193 (PR 2): messages between roles in a role's chat. A message from another role sits on the left with the
 * sender's face and "Checker wrote about Northwind follow-up" ("Researcher wrote" with no card), quoted; a message the
 * role sent is a muted "Sent to Checker" line with the receiver's face. Each shows in one of the role's chats, at its
 * time between the turns.
 *
 * Run: npx tsx --tsconfig webview/tsconfig.json webview/src/components/ai-sidebar/team/roleMessages.test.ts
 */
import assert from 'node:assert/strict';
import type { RoleChatMessageV1 } from '../../../../../src/roles/teamTypes';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  setItem(key: string, value: string): void { this.data.set(key, value); }
  removeItem(key: string): void { this.data.delete(key); }
  clear(): void { this.data.clear(); }
  key(index: number): string | null { return Array.from(this.data.keys())[index] ?? null; }
  get length(): number { return this.data.size; }
}
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage();
const posted: unknown[] = [];
Object.assign(globalThis, {
  acquireVsCodeApi: () => ({ postMessage: (message: unknown) => posted.push(message), getState: () => undefined, setState: () => {} }),
});

const React = await import('react');
(globalThis as typeof globalThis & { React: typeof React }).React = React;
const { createElement } = React;
const { renderToStaticMarkup } = await import('react-dom/server');
const { parse } = await import('node-html-parser');
const { useAISidebarStore } = await import('../store');
const { createConversationState } = await import('../conversationState');
const { UnifiedConversationView } = await import('../UnifiedConversationView');
// A server render reads the store's initial state (as roleStep.test.ts does): set both.
const setStore = (patch: Record<string, unknown>) => {
  useAISidebarStore.setState(patch);
  Object.assign(useAISidebarStore.getInitialState(), useAISidebarStore.getState());
};
const { roleChatSpans, roleMessagesForChat, roleMessagesBetween, roleWroteWords } = await import('./roleMessagePlacement');

const writer = { id: 'writer', name: 'Writer', face: 'face-03' };
const checker = { id: 'checker', name: 'Checker', face: 'face-07' };
const researcher = { id: 'researcher', name: 'Researcher', face: 'face-01' };
const msg = (id: string, at: number, direction: 'in' | 'out', from: typeof writer, to: typeof writer, text: string, card?: RoleChatMessageV1['card']): RoleChatMessageV1 =>
  ({ id, thread: `t-${id}`, at, direction, from, to, text, ...(card ? { card } : {}) });

// ── Words ──
assert.deepEqual(roleWroteWords({ from: writer, card: { id: 'n12abc', title: 'Northwind follow-up' } }), { lead: 'Writer wrote about ', card: 'Northwind follow-up' });
assert.deepEqual(roleWroteWords({ from: writer }), { lead: 'Writer wrote' });
assert.deepEqual(roleWroteWords({ from: writer, card: { id: 'n12abc' } }), { lead: 'Writer wrote' }, 'a card the board cannot name: no link');

// ── Which chat ──
const summaries = [
  { conversationId: 'w-old', roleId: 'writer', createdAt: new Date(1_000).toISOString() },
  { conversationId: 'plain', createdAt: new Date(1_500).toISOString() },
  { conversationId: 'w-new', roleId: 'writer', createdAt: new Date(5_000).toISOString() },
];
const spans = roleChatSpans('writer', summaries, {
  'w-new': { id: 'w-new', createdAt: 5_200, firstTurnAt: 4_900 },
  local: { id: 'local', roleId: 'checker', createdAt: 2_000 },
});
assert.deepEqual(spans, [{ id: 'w-old', start: 1_000 }, { id: 'w-new', start: 4_900 }], 'the role\'s chats only, each from its earliest start');
const timeline = [
  msg('before', 500, 'in', checker, writer, 'Before any chat.'),
  msg('during-old', 2_000, 'in', checker, writer, 'During the old chat.'),
  msg('gap', 4_000, 'out', writer, checker, 'After the old chat\'s last turn.'),
  msg('newest', 9_000, 'in', checker, writer, 'After everything.'),
];
assert.deepEqual(roleMessagesForChat(timeline, 'w-old', spans).map((m) => m.id), ['before', 'during-old', 'gap']);
assert.deepEqual(roleMessagesForChat(timeline, 'w-new', spans).map((m) => m.id), ['newest']);
assert.deepEqual(roleMessagesForChat(timeline, 'plain', spans), [], 'a chat that is not the role\'s shows none');
assert.deepEqual(roleMessagesBetween(timeline, 2_000, 9_000).map((m) => m.id), ['during-old', 'gap']);

// ── Render: Writer's chat ──
const turn = (id: string, conversationId: string, timestamp: number, prompt: string, answer: string) => ({
  id, conversationId, userPrompt: prompt, activities: [], isRunning: false, isPlan: false, planHandled: false, timestamp,
  result: { text: answer, filesModified: [] },
});
setStore({
  conversations: {
    'writer-chat': createConversationState('writer-chat', {
      createdAt: 1_000,
      roleId: 'writer',
      agentConversation: [
        turn('turn-1', 'writer-chat', 2_000, 'Ask Checker to look at the draft.', 'I asked Checker to check the numbers.'),
        turn('turn-2', 'writer-chat', 6_000, 'What did Checker say?', 'Checker found two numbers.'),
      ],
    }),
  },
  activeConversationId: 'writer-chat',
  hostConversations: [],
  roleMessages: {
    type: 'roles/messages',
    roleId: 'writer',
    messages: [
      msg('m-sent', 2_500, 'out', writer, checker, 'Please check the numbers.', { id: 'n12abc', title: 'Northwind follow-up' }),
      msg('m-answer', 4_000, 'in', checker, writer, 'Two numbers are off.', { id: 'n12abc', title: 'Northwind follow-up' }),
      msg('m-plain', 4_500, 'in', researcher, writer, 'Sources are in.\nThree of them.'),
    ],
  },
});
const html = renderToStaticMarkup(createElement(UnifiedConversationView));
const root = parse(html);

// The answer from Checker: on the left, its face, "Checker wrote about <card>", the card a button, the text quoted.
const answer = root.querySelector('[data-role-message="m-answer"]')!;
assert.ok(answer, `the answer is drawn: ${html}`);
assert.equal(answer.tagName, 'ARTICLE');
assert.equal(answer.getAttribute('aria-label'), 'Checker wrote about Northwind follow-up');
assert.match(answer.text, /Checker wrote about Northwind follow-up/);
const face = answer.querySelector('img')!.parentNode;
assert.match(face.getAttribute('style') ?? '', /width:20px;height:20px/, 'the sender\'s 20px face');
const cardLink = answer.querySelector('[data-role-message-card="n12abc"]')!;
// Inline in the header's sentence, so it wraps word by word: a link-role span right after "Checker wrote about ",
// with no block or flex box around or on it.
assert.equal(cardLink.tagName, 'SPAN');
assert.equal(cardLink.getAttribute('role'), 'link');
assert.equal(cardLink.getAttribute('tabindex'), '0');
assert.match(cardLink.getAttribute('class') ?? '', /(^|\s)inline(\s|$)/);
const sentence = cardLink.parentNode;
assert.equal(sentence.tagName, 'SPAN');
assert.equal(sentence.parentNode.hasAttribute('data-role-message-head'), true, 'the title sits in the header\'s own sentence');
assert.match(sentence.innerHTML, /^Checker wrote about <span/, 'the title runs straight on from the words');
for (const node of [cardLink, sentence]) {
  assert.doesNotMatch(node.getAttribute('class') ?? '', /\b(block|inline-block|flex|inline-flex|grid)\b/, 'nothing makes the title its own block');
}
assert.equal(cardLink.text, 'Northwind follow-up');
assert.equal(cardLink.getAttribute('aria-label'), 'Open the card Northwind follow-up');
// In a narrow sidebar the header wraps instead of cutting the card name: no truncate or ellipsis anywhere in it, and
// the face stays top-aligned on the first line.
const head = answer.querySelector('[data-role-message-head]')!;
for (const node of [head, ...head.querySelectorAll('*')]) {
  const cls = node.getAttribute('class') ?? '';
  assert.doesNotMatch(cls, /\b(truncate|text-ellipsis|whitespace-nowrap|line-clamp-\d+)\b/, `the header wraps: ${cls}`);
  assert.doesNotMatch(node.getAttribute('style') ?? '', /text-overflow|white-space:\s*nowrap/);
}
assert.match(head.getAttribute('class') ?? '', /\bitems-start\b/, 'the face is top-aligned');
assert.equal(head.firstChild && (head.childNodes[0] as unknown as { querySelector(s: string): unknown }).querySelector('img') !== null, true, 'the face comes first');
const quote = answer.querySelector('[data-role-message-text]')!;
assert.equal(quote.tagName, 'BLOCKQUOTE');
assert.equal(quote.text, 'Two numbers are off.');
const quoteClass = quote.getAttribute('class') ?? '';
assert.match(quoteClass, /\bborder-l-2\b/, 'a 2px left rule');
assert.match(quoteClass, /border-l-\[var\(--r-hairline-strong\)\]/, 'in the hairline-strong token');
assert.match(quoteClass, /\bbg-transparent\b/, 'no fill');
// Nothing on the right, where the person's messages are.
for (const node of [answer, ...answer.querySelectorAll('*')]) {
  assert.doesNotMatch(node.getAttribute('class') ?? '', /\b(ml-auto|justify-end|items-end|self-end|text-right)\b/, 'never on the right');
}

// A message with no card: "Researcher wrote", no link; its line breaks kept.
const plain = root.querySelector('[data-role-message="m-plain"]')!;
assert.equal(plain.getAttribute('aria-label'), 'Researcher wrote');
assert.equal(plain.querySelector('[data-role-message-card]'), null);
assert.match(plain.querySelector('[data-role-message-text]')!.getAttribute('class') ?? '', /whitespace-pre-wrap/);

// The sent line: muted, the receiver's 16px face first, "Sent to Checker", a button with a name.
const sent = root.querySelector('[data-sent-to-role="m-sent"]')!;
assert.ok(sent);
const sentButton = sent.querySelector('button')!;
// The sent line's face and the received message's face share the role message's own left edge: no inset on either.
const inset = /(^|\s)(px|pl|ml|mx|ps|ms)-(?!0(\s|$))\S+/;
for (const node of [sent, sentButton, answer, head]) {
  assert.doesNotMatch(node.getAttribute('class') ?? '', inset, `no left inset: ${node.getAttribute('class')}`);
}
assert.equal(sentButton.text.trim(), 'Sent to Checker');
assert.equal(sentButton.getAttribute('aria-label'), 'Sent to Checker. Open the thread on Project home');
assert.match(sentButton.getAttribute('class') ?? '', /text-\[var\(--r-ink-muted\)\]/);
assert.match(sentButton.querySelector('img')!.parentNode.getAttribute('style') ?? '', /width:16px;height:16px/, 'the receiver\'s 16px face');
assert.ok(sentButton.innerHTML.indexOf('<img') < sentButton.innerHTML.indexOf('Sent to'), 'the face comes first');

// In the timeline by time: turn 1, the sent line under it, the answer and Researcher's message, then turn 2.
const order = (needle: string) => html.indexOf(needle);
assert.ok(order('Ask Checker to look at the draft.') < order('data-sent-to-role="m-sent"'));
assert.ok(order('data-sent-to-role="m-sent"') < order('data-role-message="m-answer"'));
assert.ok(order('data-role-message="m-answer"') < order('data-role-message="m-plain"'));
assert.ok(order('data-role-message="m-plain"') < order('What did Checker say?'));

// ── Render: Checker's chat, before its first turn: Writer's message with the card ──
setStore({
  conversations: { 'checker-chat': createConversationState('checker-chat', { createdAt: 1_000, roleId: 'checker' }) },
  activeConversationId: 'checker-chat',
  roleMessages: {
    type: 'roles/messages',
    roleId: 'checker',
    messages: [msg('m-in', 2_500, 'in', writer, checker, 'Please check the numbers.', { id: 'n12abc', title: 'Northwind follow-up' })],
  },
});
const checkerHtml = renderToStaticMarkup(createElement(UnifiedConversationView));
const received = parse(checkerHtml).querySelector('[data-role-message="m-in"]')!;
assert.equal(received.getAttribute('aria-label'), 'Writer wrote about Northwind follow-up');
assert.equal(received.querySelector('[data-role-message-text]')!.text, 'Please check the numbers.');

// Another role's messages never show here.
setStore({ roleMessages: { type: 'roles/messages', roleId: 'writer', messages: [msg('x', 2_500, 'in', checker, writer, 'Not for Checker.')] } });
assert.doesNotMatch(renderToStaticMarkup(createElement(UnifiedConversationView)), /Not for Checker/);

// The host's snapshot reaches the store.
useAISidebarStore.getState().handleExtensionMessage({ type: 'roles/messages', roleId: 'checker', messages: [msg('y', 3_000, 'in', writer, checker, 'From the host.')] });
setStore({});
assert.equal(useAISidebarStore.getState().roleMessages?.messages[0]?.text, 'From the host.');
assert.match(renderToStaticMarkup(createElement(UnifiedConversationView)), /From the host\./);
assert.equal(posted.length, 0, 'nothing posted while drawing');

console.log('team/roleMessages: all passed');
