/**
 * What opens from the composer has to fit beside the thread rail.
 *
 * The composer sits in the conversation column, 56 px narrower than the side
 * bar, and the rail paints over anything on a lower layer. In v1.12.0 the model
 * and permission menus collided against the whole webview at z-50, so at the
 * default 300 px side bar the rail covered their right ends (descriptions cut
 * mid-word, the check mark gone); the `/` and `@` popups were wider than the
 * column and were cut off at its edge; and the footer switched to its labelled
 * layout at a width where the model name had 8 px left ("Cod…").
 *
 * The geometry needs a layout engine: `composer-menus-check.mjs` in the
 * ritemark-visual-regression skill measures it in a running app at a 300 px
 * side bar. These assertions hold the wiring that produces it.
 *
 * Run: npx tsx webview/src/components/ai-sidebar/composerMenus.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

const { useAISidebarStore } = await import('./store');
const React = await import('react');
(globalThis as typeof globalThis & { React: typeof React }).React = React;
const { createElement } = React;
const { renderToStaticMarkup } = await import('react-dom/server');
const { ThreadRail } = await import('./ThreadRail');
const { SlashCommandPopup } = await import('./SlashCommandPopup');
const { AgentMentionPopup } = await import('./AgentMentionPopup');

const source = (file: string): string => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf-8');
const chatInput = source('./ChatInput.tsx');
const modelMenu = source('./ModelMenu.tsx');
const sidebar = source('./AISidebar.tsx');

// ── The rail the composer shares the side bar with ──

const railClasses = renderToStaticMarkup(createElement(ThreadRail)).match(/^<aside class="([^"]*)"/)?.[1].split(' ') ?? [];
const railWidth = Number(railClasses.join(' ').match(/(?:^| )w-\[(\d+)px\]/)?.[1]);
const railLayer = Number(railClasses.join(' ').match(/(?:^| )z-\[(\d+)\]/)?.[1]);
assert.equal(railWidth, 56, 'The thread rail is 56 px wide');
assert.equal(railLayer, 60, 'The thread rail paints on layer 60');

// ── Model and permission menus ──

const composerMenu = chatInput.match(/const COMPOSER_MENU = '([^']*)';/)?.[1].split(' ') ?? [];
assert.ok(
  composerMenu.includes('max-w-[var(--radix-select-content-available-width)]'),
  'A composer menu is no wider than the room its collision boundary gives it',
);
const menuLayer = Number(composerMenu.join(' ').match(/(?:^| )z-\[(\d+)\]/)?.[1]);
assert.ok(
  menuLayer > railLayer,
  'A composer menu paints above the thread rail, so the part that cannot fit the column in a very narrow side bar stays visible',
);

const menus = chatInput.split('<SelectContent').slice(1).map((rest) => rest.slice(0, rest.search(/<Select(?:Group|Item|Label|Separator)|\{\(/)));
assert.equal(menus.length, 1, 'The mode is the composer\'s one Select; the model and its Thinking are the ModelMenu popover');
assert.ok(menus[0].includes('collisionBoundary={menuBoundary}'), 'The mode menu collides against the conversation column, not the whole webview');
assert.ok(menus[0].includes('COMPOSER_MENU'), 'The mode menu takes the composer menu width and layer');
const modelMenuAt = chatInput.indexOf('<ModelMenu');
assert.ok(chatInput.slice(modelMenuAt, modelMenuAt + 700).includes('boundary={menuBoundary}'), 'The model menu is handed the conversation column');
const popover = modelMenu.slice(modelMenu.indexOf('<PopoverContent'), modelMenu.indexOf('<div\n          ref={listRef}'));
assert.ok(popover.includes('collisionBoundary={boundary ?? undefined}'), 'The model menu collides against the conversation column');
assert.ok(popover.includes('w-[min(18rem,var(--radix-popover-content-available-width))]'), 'The model menu is no wider than the room its boundary gives it');
assert.ok(Number(popover.match(/(?:^| |")z-\[(\d+)\]/)?.[1]) > railLayer, 'The model menu paints above the thread rail');
assert.ok(
  sidebar.includes('ref={setConversationColumn}') && sidebar.includes('menuBoundary={conversationColumn}'),
  'The side bar hands the composer the conversation column as its menu boundary',
);

// A role uses its current AI's model rows and normal chat preference actions.
assert.match(chatInput, /if \(roleRuntime\) \{[\s\S]*?itemsFor\(roleRuntime\)/);
assert.match(chatInput, /selectRuntimeModel\(runtime, value\.slice\(separator \+ 1\), roleRuntime \? \{ forRole: true \}/);
assert.match(chatInput, /groups=\{modelMenuGroups\}/);
assert.match(chatInput, /onChange: setThinkingEffort/);
assert.match(chatInput, /const fixedRoleId = .*role\.id === activeRoleId && role\.runsOn/);
assert.match(chatInput, /onEditRoleDefaults=\{fixedRoleId\s*\? \(\) => openRoleSheet\(\{ mode: 'edit', roleId: fixedRoleId, focus: 'model' \}\)/);
const { ModelMenu } = await import('./ModelMenu');
const modelAt = chatInput.indexOf('<ModelMenu');
const triggerClassName = chatInput.slice(modelAt).match(/triggerClassName="([^"]*)"/)?.[1];
assert.ok(triggerClassName, 'The composer supplies the model trigger styles');
let editRoleClick: (() => void) | undefined;
const recordMenuAction = {
  ...React,
  createElement: (type: Parameters<typeof createElement>[0], props: { onClick?: () => void } | null, ...children: React.ReactNode[]) => {
    if (React.isValidElement<{ children: React.ReactNode }>(children[0])
      && children[0].props.children === "Change the role's default…") {
      editRoleClick = props?.onClick ?? editRoleClick;
    }
    return (createElement as (...args: unknown[]) => unknown)(type, props, ...children);
  },
};
(globalThis as typeof globalThis & { React: typeof React }).React = recordMenuAction as typeof React;
try {
  for (const allowFullLabelTruncation of [false, true]) {
    const markup = renderToStaticMarkup(createElement(ModelMenu, {
      value: 'claude-code:writer-model',
      groups: [],
      wideLabel: 'Claude · Writer model',
      narrowLabel: 'Writer model',
      triggerClassName,
      allowFullLabelTruncation,
      effort: null,
      onSelect: () => { assert.fail('Editing the role must not pick a model'); },
      onEditRoleDefaults: () => useAISidebarStore.getState().openRoleSheet({ mode: 'edit', roleId: 'writer', focus: 'model' }),
    }));
    const trigger = markup.match(/<button[^>]*data-model-value="claude-code:writer-model"[^>]*>/)?.[0];
    assert.ok(trigger, 'Model renders a button');
    const classes = trigger.match(/ class="([^"]*)"/)?.[1].split(' ') ?? [];
    assert.ok(classes.includes('w-36') && classes.includes('max-[531px]:w-auto'), 'Model keeps its labelled and compact widths');
    assert.deepEqual(classes.filter((name) => name.includes('ring')), [
      'focus-visible:ring-1', 'focus-visible:ring-[var(--r-focus-ring)]',
    ], 'Model uses a single keyboard focus ring');
    assert.doesNotMatch(trigger, /transition|active:scale|size-6/, 'Model keeps its own sizing and does not animate on press');
  }
  assert.ok(editRoleClick, 'The last row opens the role defaults');
  editRoleClick();
  assert.deepEqual(useAISidebarStore.getState().roleSheet, { mode: 'edit', roleId: 'writer', focus: 'model' });
  useAISidebarStore.getState().closeRoleSheet();
} finally {
  (globalThis as typeof globalThis & { React: typeof React }).React = React;
}

// At the default 300 px side bar the webview is 299 px and the column 243 px:
// with Radix's 10 px margin on each side a menu has 223 px, which is more than
// the 8rem a menu is never narrower than — so it is placed inside the column.
const DEFAULT_SIDE_BAR = 300;
const columnAtDefault = DEFAULT_SIDE_BAR - 1 - railWidth;
assert.ok(columnAtDefault - 2 * 10 >= 128, 'At the default 300 px side bar a composer menu fits inside the conversation column');

// ── Footer row: labelled, compact and wrapping ──
//
// A `max-[N px]` rule holds up to and including an N px webview, and the
// webview is the side bar's width less 1 px.

const breakpoints = [
  ...new Set([...chatInput.matchAll(/max-\[(\d+)px\]:/g)].map((match) => Number(match[1]))),
].sort((a, b) => b - a);
assert.deepEqual(
  breakpoints,
  [531, 359, 298, 259],
  'The usual controls wrap by their contents; Sign in and send takes the whole row below 299 px',
);
assert.match(chatInput, /max-\[298px\]:w-full[\s\S]*?\[@media\(width:299px\)\]:sr-only/, 'The narrow row keeps the words and the 299 px button uses the icon');
assert.match(chatInput, /const runtimeFooterLabel = signInSend \? runtimeLabel :/, 'Sign-in shows only the AI name in the picker');
assert.match(chatInput, /wideLabel=\{runtimeFooterLabel\}\s+narrowLabel=\{signInSend \? runtimeFooterLabel : runtimeModelLabel\}\s+effort=\{!signInSend/, 'The picker keeps the same name at every width, with no thinking label during sign-in');
assert.match(chatInput, /const STOP_ICON = <Icon name="stop" weight="fill"/);
assert.match(chatInput, /label=\{pendingSignIn \? 'Stop signing in'[\s\S]*?\{pendingSignIn \? STOP_ICON :/, 'The waiting button uses the filled Stop and its tooltip');
assert.deepEqual(
  [...new Set([...modelMenu.matchAll(/max-\[(\d+)px\]:/g)].map((match) => Number(match[1])))],
  [531],
  'The model\'s label drops the AI\'s name at the same width as the rest of the footer',
);

const classesNear = (marker: string, what: string): string[] => {
  const at = chatInput.indexOf(marker);
  assert.ok(at >= 0, `ChatInput has ${what}`);
  return chatInput.slice(at, at + marker.length + 400).match(/className="([^"]*)"/)?.[1].split(' ') ?? [];
};

// Plain and narrow role chats wrap by contents. The compact role row is available from a 240 px sidebar.
const rowStart = chatInput.indexOf('<div className={`flex items-center gap-1.5 px-2 py-1.5 border-t');
assert.match(chatInput, /ROLE_FOOTER_ONE_ROW = '\(min-width: 239px\)'/);
assert.match(chatInput, /const query = window.matchMedia\(ROLE_FOOTER_ONE_ROW\);[\s\S]*?setRoleFooterFitsOneRow\(query.matches\)/);
assert.match(chatInput, /const singleRowRoleFooter = Boolean\(roleRuntime\) && roleFooterFitsOneRow && !recordBar;/);
assert.match(chatInput.slice(rowStart, rowStart + 270), /singleRowRoleFooter \? 'flex-nowrap [^']+' : 'flex-wrap [^']+'/,
  'Narrow role chats, plain chats and dictation share the wrapping layout');
assert.ok(!chatInput.includes('<DropdownMenu'), 'There is no "…" fold menu');
assert.ok(!chatInput.includes('AIInformationButton'), 'AI information is not a button in the row');
const attachAt = chatInput.indexOf("label={isLoading ? 'Attach files when the current reply has finished' : 'Attach files'}");
assert.ok(rowStart < attachAt && attachAt < modelAt, 'Attach is the first item of the row, before the model');
assert.ok(chatInput.slice(attachAt, attachAt + 700).includes('<Icon name="plus"'), 'Attach is a +, not a paperclip');
assert.equal((chatInput.match(/onClick=\{pickFiles\}/g) ?? []).length, 1, 'One attach button');
const actionGroup = classesNear('<div className="ml-auto flex', 'the footer action group');
assert.ok(actionGroup.includes('shrink-0'), 'The microphone and Send never give up their room: the model shortens first');
assert.ok(actionGroup.includes('ml-auto'), 'On two rows, the microphone and Send fill the second row from its right end, where Send always is');
assert.ok(['max-w-full', 'flex-wrap', 'justify-end'].every((name) => actionGroup.includes(name)),
  'When the footer is narrower than both action buttons together, the buttons wrap inside its right edge');
const modelButton = chatInput.slice(modelAt).match(/triggerClassName="([^"]*)"/)?.[1].split(' ') ?? [];
assert.ok(modelButton.includes('min-w-[var(--model-min,2.5rem)]'), 'The model trigger uses the minimum width measured from its contents');
assert.ok(chatInput.includes('allowFullLabelTruncation={singleRowRoleFooter}'), 'The narrow role layout keeps the plain chat label and effort sizing');
assert.match(modelMenu, /labelMin = allowFullLabelTruncation \? 16 : 28 \+ /, 'Even the one-row role trigger budgets room to show part of the name beside the chevron');
assert.match(chatInput, /singleRowRoleFooter \? 'min-w-0 shrink [^']+' : 'shrink-0 [^']+'/,
  'The compact role mode can yield room before the microphone and Send overflow');
assert.ok(
  ['max-[531px]:basis-[var(--model-min,2.5rem)]', 'max-[531px]:grow', 'max-[531px]:max-w-max'].every((name) => modelButton.includes(name)),
  'The model starts at its least width and takes the row\'s free room up to the length of its name, so the name shortens before the row wraps',
);
assert.ok(modelMenu.includes("button.style.setProperty('--model-min'"), 'ModelMenu measures the least width: "Son…", the level, the chevron, padding and border');
assert.ok(modelButton.includes('max-[531px]:w-auto'), 'The compact model button is as wide as the model name');
assert.ok(
  !modelButton.some((name) => name.endsWith(':flex-1')),
  'The compact model button does not stretch over the free part of the row, which would push the mode against Send',
);

// AI information: a quiet line under the box, naming the chat's AI, with the link that opens the panel.
const lineAt = chatInput.indexOf('{aiLineName} can make mistakes.');
const lineStart = chatInput.indexOf('{/* AI information, as a quiet line under the box');
assert.ok(lineStart >= 0 && lineAt > lineStart, 'The line sits under the box');
const line = chatInput.slice(lineStart, chatInput.indexOf('<AIInformationDialog', lineAt));
assert.match(line, /\{!aiInformation\.showFirstUse && \(\s*<p\b[\s\S]*<\/p>\s*\)\}/, 'The line only shows once the notice is hidden');
assert.ok(line.includes('<span className="max-[259px]:hidden">'), 'Below 260 px the line is its link alone');
assert.ok(line.includes('<span className="max-[359px]:hidden"> Check its work.</span>'), 'Below 360 px the line drops "Check its work."');
assert.ok(line.includes('onClick={() => aiInformation.setOpen(true)}') && line.includes('AI info'), 'AI info opens the AI information panel');
assert.ok(line.includes('<Button') && line.includes('variant="link"'), 'AI info is the shared Button, as a link (no hand-rolled button)');
const modelLabel = modelMenu.slice(modelMenu.indexOf('<PopoverTrigger'), modelMenu.indexOf('{wideLabel}</span>'));
assert.ok(modelLabel.includes('leading-none'), "The model's name sits on the row's centre line (its line box is its own height)");
assert.ok(chatInput.includes("const aiLineName = isAgentMode ? runtimeLabel : 'Claude';"), "The line names the chat's AI");

// The document chip reads by name, not "Active: …" (experience 4: documents by name).
assert.ok(!chatInput.includes('`Active: '), 'The document chip has no "Active:" prefix');

// "Plan off" (175 px, unbreakable) pushed Send off the card at the default
// width, and the 5-second effort note was cut to "…": both sit on their own
// line above the controls row, where they wrap.
const planOff = chatInput.lastIndexOf('Plan off — not supported by this runtime');
const effortNote = chatInput.indexOf('{thinkingEffortNotice || localEffortNotice}');
assert.ok(planOff >= 0 && planOff < rowStart, '"Plan off" is not an item of the controls row');
assert.ok(effortNote >= 0 && effortNote < rowStart, 'The effort note is not an item of the controls row');
assert.ok(
  !chatInput.slice(planOff - 120, planOff).includes('whitespace-nowrap'),
  '"Plan off" wraps instead of holding the row open',
);

// ── Context chips: a narrow side bar shortens the name, never the × ──

const chipClasses = [...chatInput.matchAll(/className=[{"`]+(inline-flex[^"`]*rounded-md text-\[10px\][^"`]*)/g)].map((match) => match[1].split(' '));
assert.equal(chipClasses.length, 6, 'The composer has six kinds of context chip: active file, browser, path, @ role (Sprint 186), pinned agent, @ mention');
for (const classes of chipClasses) {
  assert.ok(
    classes.includes('min-w-0') && classes.includes('max-w-full'),
    'A context chip is never wider than the card, so its name is shortened before its remove button is cut off',
  );
}

// ── Message box ──

assert.ok(
  chatInput.includes("${value ? 'overflow-y-auto' : 'overflow-y-hidden'}"),
  'An empty message box shows no scrollbar: one that appeared in a narrow side bar used to keep itself after widening',
);
assert.ok(
  chatInput.includes("el.style.height = value ? `${el.scrollHeight}px` : '';") && chatInput.includes('}, [value, userHeight, composerWidth]);'),
  'The message box fits its text again when the side bar is resized, and an empty box keeps its two-row height instead of fitting the wrapped placeholder',
);

// ── `/` and `@` popups ──

const longDescription = 'Reads every document in this project and writes a short summary of what each one says, with the open questions listed at the end.';
// A server render reads the store's initial state, not what setState wrote.
Object.assign(useAISidebarStore.getInitialState(), {
  discoveredCommands: [{
    id: 'a-command-with-a-rather-long-name',
    name: 'A command with a rather long name',
    description: longDescription,
    source: 'skills',
    filePath: '/project/.claude/skills/a-command-with-a-rather-long-name/SKILL.md',
  }],
  discoveredAgents: [{
    id: 'research-helper',
    name: 'Research Helper With A Rather Long Name',
    description: longDescription,
    filePath: '/project/.claude/agents/research-helper.md',
  }],
});

const noop = () => {};
const position = { top: 0, left: 0 };
const popups: Array<[string, string]> = [
  ['The slash command popup', renderToStaticMarkup(createElement(SlashCommandPopup, { query: '', onSelect: noop, onClose: noop, position }))],
  ['The empty slash command popup', renderToStaticMarkup(createElement(SlashCommandPopup, { query: 'no-such-command', onSelect: noop, onClose: noop, position }))],
  ['The @ mention popup', renderToStaticMarkup(createElement(AgentMentionPopup, { query: '', onSelect: noop, onClose: noop, position }))],
  ['The empty @ mention popup', renderToStaticMarkup(createElement(AgentMentionPopup, { query: 'no-such-agent', onSelect: noop, onClose: noop, position }))],
];
for (const [popup, markup] of popups) {
  const root = markup.match(/^<div class="([^"]*)" style="([^"]*)"/);
  assert.ok(root, `${popup} renders`);
  const classes = root[1].split(' ');
  const style = root[2];
  assert.ok(/(?:^|;)left:0/.test(style) && /(?:^|;)right:0/.test(style), `${popup} is held between the composer's left and right edges`);
  assert.ok(classes.includes('mx-3'), `${popup} lines up with the composer's card, 12 px in from each edge`);
  assert.ok(!classes.some((name) => name.startsWith('min-w-')), `${popup} has no minimum width that could push it past the conversation column`);
}
// With the first-use AI notice in a 170 px side bar a 280 px list ran 99 px past
// the top of the panel: a popup is never taller than the room above the composer.
for (const [popup, render, ceiling] of [
  ['The slash command popup', (maxHeight: number) => renderToStaticMarkup(createElement(SlashCommandPopup, { query: '', onSelect: noop, onClose: noop, position, maxHeight })), 280],
  ['The @ mention popup', (maxHeight: number) => renderToStaticMarkup(createElement(AgentMentionPopup, { query: '', onSelect: noop, onClose: noop, position, maxHeight })), 240],
] as const) {
  assert.ok(/max-height:143px/.test(render(143)), `${popup} is no taller than the room above the composer`);
  assert.ok(new RegExp(`max-height:${ceiling}px`).test(render(900)), `${popup} keeps its ${ceiling} px ceiling where there is more room`);
}
const [, commandsMarkup] = popups[0];
const [, agentsMarkup] = popups[2];
const classesOf = (markup: string, element: RegExp, what: string): string[] => {
  const match = markup.match(element);
  assert.ok(match, `The popup renders ${what}`);
  return match[1].split(' ');
};
const longText = longDescription.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
assert.ok(
  classesOf(commandsMarkup, /<span class="([^"]*)">\/(?:<!-- -->)?a-command-with-a-rather-long-name<\/span>/, 'a command name').includes('truncate'),
  'A long command name is shortened with an ellipsis',
);
assert.ok(
  classesOf(commandsMarkup, new RegExp(`<div class="([^"]*)">${longText}</div>`), 'a command description').includes('truncate'),
  'A long command description is shortened with an ellipsis instead of widening the popup',
);
assert.ok(
  classesOf(agentsMarkup, /<div class="([^"]*)">Research Helper With A Rather Long Name<\/div>/, 'an agent name').includes('truncate'),
  'A long agent name is shortened with an ellipsis',
);
assert.ok(
  classesOf(agentsMarkup, new RegExp(`<div class="([^"]*)">${longText}</div>`), 'an agent description').includes('truncate'),
  'A long agent description is shortened with an ellipsis instead of widening the popup',
);

console.log('composerMenus.test.ts: all assertions passed');
