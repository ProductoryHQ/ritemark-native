/** Sprint 186 (R6, R7): the Team section's states and words. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
import { roleHeadLine, roleHeadParts, roleIdOfConversation, roleMemoryLine, roleStatus, roleTooltip, TEAM_SCROLL_AFTER, toggleRoleSkill } from './teamModel';
import { FACES, faceFor } from './faces';
import { roleStartingHeading, roleStartingSentence } from '../startingPointWords';

const summary = (id: string, roleId: string | undefined, lifecycle: any) => ({ conversationId: id, ...(roleId ? { roleId } : {}), lifecycle });
const local = (id: string, roleId?: string, running = false) => ({ id, ...(roleId ? { roleId } : {}), agentConversation: [], codexConversation: running ? [{ isRunning: true }] : [] });

// Which role a chat runs as: the local mark first, then the host's index.
assert.equal(roleIdOfConversation({ a: local('a', 'writer') }, [], 'a'), 'writer');
assert.equal(roleIdOfConversation({}, [summary('b', 'checker', { state: 'idle' })] as any, 'b'), 'checker');
assert.equal(roleIdOfConversation({ c: local('c') }, [], 'c'), undefined);
assert.equal(roleIdOfConversation({}, [], null), undefined);

// Status: green while a turn runs, red only for an approval (not a question).
const hosts = [
  summary('1', 'writer', { state: 'working', activeTurnId: 't' }),
  summary('2', 'checker', { state: 'needs-user', activeTurnId: 't', attentionKind: 'approval' }),
  summary('3', 'checker', { state: 'needs-user', activeTurnId: 't', attentionKind: 'approval' }),
  summary('4', 'researcher', { state: 'needs-user', activeTurnId: 't', attentionKind: 'question' }),
  summary('5', undefined, { state: 'working', activeTurnId: 't' }),
] as any;
assert.deepEqual(roleStatus('writer', hosts, {}), { working: true, waitingCount: 0 });
assert.deepEqual(roleStatus('checker', hosts, {}), { working: false, waitingCount: 2 });
assert.deepEqual(roleStatus('researcher', hosts, {}), { working: false, waitingCount: 0 }, 'a question is 2.7');
assert.deepEqual(roleStatus('blank', hosts, { x: local('x', 'blank', true) }), { working: true, waitingCount: 0 }, 'a chat not yet on the host');

// Colour is never the only signal.
assert.equal(roleTooltip('Writer', { working: false, waitingCount: 1 }), 'Writer · waiting for your yes');
assert.equal(roleTooltip('Writer', { working: true, waitingCount: 0 }), 'Writer · working');
assert.equal(roleTooltip('Writer', { working: false, waitingCount: 0 }), 'Writer');

// The head and the card.
assert.deepEqual(roleHeadParts('Claude', 'Sonnet 5.5'), { ai: 'Claude', model: 'Sonnet 5.5' });
assert.equal(roleHeadLine('Claude', 'Sonnet 5.5'), 'Claude · Sonnet 5.5');
assert.equal(roleHeadLine('ChatGPT', null), 'ChatGPT');
assert.equal(roleMemoryLine({ notesCount: 0, notesTruncated: false }), 'No notes yet.');
assert.match(roleMemoryLine({ notesCount: 1, lastNoteDate: '2026-12-01', notesTruncated: false }), /^Remembers 1 note, the last on 1 Dec/);
assert.match(roleMemoryLine({ notesCount: 9, notesTruncated: true }), /Older notes not read\.$/);
assert.equal(TEAM_SCROLL_AFTER, 6);

const existingSkills = ['budget', 'missing-skill', 'tone'];
const withPick = toggleRoleSkill(existingSkills, 'cite-sources');
assert.deepEqual(withPick, ['budget', 'missing-skill', 'tone', 'cite-sources']);
assert.deepEqual(toggleRoleSkill(withPick, 'budget'), ['missing-skill', 'tone', 'cite-sources']);
assert.deepEqual(toggleRoleSkill(withPick, 'missing-skill'), ['budget', 'tone', 'cite-sources']);
assert.deepEqual(existingSkills, ['budget', 'missing-skill', 'tone']);

// Faces are bundled: data URIs only, no request at run time; an unknown id still shows a face.
assert.ok(FACES.length >= 3 && FACES.every((f) => f.src.startsWith('data:image/svg+xml;base64,')));
for (const id of ['writer', 'researcher', 'checker']) assert.equal(faceFor(id).id, id);
assert.equal(faceFor('nope').id, 'writer');
const src = fs.readFileSync(path.join(here, 'faces.ts'), 'utf8');
for (const face of FACES) {
  const svg = Buffer.from(face.src.split('base64,')[1], 'base64').toString('utf8');
  assert.ok(svg.startsWith('<svg') && !/<script|foreignObject|<image|href="http/i.test(svg), `${face.id}: a plain drawing`);
}
assert.ok(!src.includes('api.dicebear.com/'), 'no fetch');
assert.ok(src.includes('Notionists by Zoish, CC0 1.0'), 'the licence line');

// The rail's chat buttons are the plain chats; role chats sit behind faces.
const rail = fs.readFileSync(path.join(here, '..', 'ThreadRail.tsx'), 'utf8');
assert.ok(rail.includes('summaries.filter((summary) => !summary.roleId)'));
assert.ok(rail.indexOf('<TeamSection />') < rail.indexOf('label="New chat"'), 'the team on top (option B)');

// A role's empty chat speaks as the role.
assert.equal(roleStartingHeading('Writer'), 'What shall Writer work on?');
assert.equal(roleStartingSentence('Writer', 'OpenCode'), 'Writer works across your open documents and the whole project, on OpenCode.');
const sidebar = fs.readFileSync(path.join(here, '..', 'AISidebar.tsx'), 'utf8');
assert.match(sidebar, /hasAnyRuntimeConversation \? 'overflow-hidden' : 'overflow-y-auto'\}\x60\}>\s*<RoleCardSlot \/>/,
  'The card sits in the empty conversation scroll area ahead of the heading');
const startingPoints = fs.readFileSync(path.join(here, '..', 'StartingPoints.tsx'), 'utf8');
assert.ok(startingPoints.includes("roleName ? 'flex-auto shrink-0'"), 'The role heading keeps its full height in that scroll area');
const card = fs.readFileSync(path.join(here, 'RoleCard.tsx'), 'utf8');
assert.match(card, /<section[^\n]+\bshrink-0\b/, 'The role card keeps its full height too');
assert.ok(!card.includes('Serves '), 'The card keeps the memory line without the legacy field');
const runsOnFields = fs.readFileSync(path.join(here, 'RoleRunsOnFields.tsx'), 'utf8');
assert.ok(runsOnFields.includes("<SelectItem value={DEFAULT}>The chat's AI</SelectItem>"), 'The shared Runs on select names the chat default without an AI suffix');
const sheet = fs.readFileSync(path.join(here, 'RoleSheet.tsx'), 'utf8');
assert.match(sheet, /onOpenAutoFocus=\{focusModel \?[\s\S]+?const model = modelRef.current;[\s\S]+?model.setAttribute\('data-role-default-focus', ''\);[\s\S]+?model.focus\(\)/,
  'The Model focus hint hands focus to the dropdown and marks it for a visible ring');
assert.match(sheet, /model.addEventListener\('blur', \(\) => model.removeAttribute\('data-role-default-focus'\), \{ once: true \}\)/,
  'The Model trigger returns to normal focus behavior after blur');
assert.ok(runsOnFields.includes('data-[role-default-focus]:focus:ring-2'), 'The hinted Model ring shows even in pointer mode');
assert.ok(sheet.includes('id="role-name" ref={nameRef}') && sheet.includes('nameRef.current?.focus()'), 'Name autofocus yields to Model only on the hinted path');
assert.match(sheet, /aria-label="Face"[\s\S]+id="role-name"[\s\S]+Gives it work and signs it[\s\S]+id="role-body" rows=\{6\}[\s\S]+<RoleSkills[\s\S]+<RoleRunsOnFields[\s\S]+id="role-never"[\s\S]+<\/DialogBody>\s+<DialogFooter/);
assert.ok(sheet.includes('serves: role.serves') && !sheet.includes('role-serves'), 'The sheet carries the legacy value without drawing a field');
assert.equal(roleHeadLine('OpenCode', 'Gemini 3.8 Flash'), 'OpenCode · Gemini 3.8 Flash');
const head = fs.readFileSync(path.join(here, '..', 'ConversationHeader.tsx'), 'utf8');
assert.ok(head.includes('state.composerModelLabel'), 'the head names the model as the composer does');
assert.ok(head.includes('<RoleHeadLine ai={roleParts.ai} model={roleParts.model} />'));
// PR 1260: the head line's column takes the head's room, so a model once left out comes back when it fits.
assert.ok(head.includes('<span className="flex min-w-0 flex-1 flex-col">'), 'the head line measures against the room, not its own text');
const line = fs.readFileSync(path.join(here, 'RoleHeadLine.tsx'), 'utf8');
assert.ok(line.includes('fits ? full : ai'), 'the model drops first when the full line does not fit');
assert.doesNotMatch(line, /serves/i);
assert.ok(head.includes('<Tooltip label={roleParts ? roleHeadLine(roleParts.ai, roleParts.model) : role.name}'), 'the whole line in the head\'s tooltip');

// PR 1251 review: ui/ controls only, every button with a tooltip, no native title.
for (const file of ['TeamSection.tsx', 'RoleCard.tsx', 'RoleSheet.tsx', 'RemoveRoleDialog.tsx', 'RoleHeadLine.tsx', '../ConversationHeader.tsx']) {
  const src = fs.readFileSync(path.join(here, file), 'utf8');
  assert.ok(!/<(button|select|input|textarea)[\s>]/.test(src), `${file}: no hand-rolled control`);
  assert.ok(!/\stitle=\{|\stitle="/.test(src), `${file}: no native title`);
}
const store = fs.readFileSync(path.join(here, '..', 'store.ts'), 'utf8');
assert.ok(store.includes("case 'roles/remove-failed':"), 'a failed remove says so');

// Sprint 198 (the Experience lead): what sits under the open skill picker's rounded corners is hidden, on its side only.
assert.ok(sheet.includes("attributeFilter: ['data-side']") && sheet.includes('ref={pickerRef}'), 'the sheet follows which side Radix opened the picker on');
assert.ok(sheet.includes("const above = open && side === 'top';"), 'upward means open with data-side top');
assert.match(sheet, /id="role-skills" className=\{`\$\{LABEL\}\$\{above \? ' invisible' : ''\}`\}/, 'the Skills label hides only while the picker opens upward');
assert.ok(sheet.includes("${open && !above ? ' invisible' : ''}"), 'the help line hides only while the picker opens downward, as before');
console.log('teamModel: ok');
