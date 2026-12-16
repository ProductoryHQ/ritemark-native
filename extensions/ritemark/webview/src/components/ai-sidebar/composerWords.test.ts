/**
 * The composer's mode and effort in words (Sprint 182, the Experience lead's "⚡ and ✦ in words", 4 December 2026).
 *
 * Run: npx tsx webview/src/components/ai-sidebar/composerWords.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { approvalLine, effortStops, effortSuffix, MODE_WORDS, modeLine, planFirstPlaceholder } from './composerWords';
import { askPlaceholder } from '../../../../src/runtime/composerPlaceholder';
import type { ThinkingEffortCapability } from './types';

const capability = (selectable: ThinkingEffortCapability['selectable']): ThinkingEffortCapability => ({
  selectable,
  source: 'model-catalog',
  supportsAppliedValue: false,
});

assert.deepEqual((['claude-code', 'codex', 'opencode', 'gemini'] as const).map(askPlaceholder), [
  'Ask Claude… (@ for a role, / for commands)',
  'Ask ChatGPT… (@ for a role, / for commands)',
  'Ask OpenCode… (@ for a role, / for commands)',
  'Ask Gemini… (@ for a role, / for commands)',
]);

// ── The mode: "Asks first" or "Auto", and "Plans first" for an AI that can plan; "Manual" never shows ──
assert.deepEqual(MODE_WORDS, { ask: 'Asks first', auto: 'Auto', plan: 'Plans first' });
assert.equal(modeLine('ask', 'Claude'), 'Claude asks before each change to your files and each command.');
assert.equal(modeLine('auto', 'Claude'), 'Claude works without asking. You review what it did.');
assert.equal(modeLine('plan', 'ChatGPT'), 'ChatGPT writes a plan and waits for your approval. It turns off when you approve a plan.');
assert.equal(modeLine('auto', 'Gemini'), 'Gemini works without asking. You review what it did.', "The lines name the chat's AI");
assert.equal(planFirstPlaceholder('Claude'), 'Describe the task — Claude will plan first and wait for your approval…');
assert.equal(planFirstPlaceholder('ChatGPT'), 'Describe the task — ChatGPT will plan first and wait for your approval…', "Plans first's placeholder names the chat's AI, not \"the agent\" (#1206)");

// ── The approval card's line (#1225): the mode shows only when it is the reason for asking; "Manual" never shows ──
assert.equal(approvalLine(true, 'ask'), 'Command · Asks first');
assert.equal(approvalLine(false, 'ask'), 'File change · Asks first');
assert.equal(approvalLine(true, 'auto'), 'Command', 'Auto names no mode on a card that asks');
assert.equal(approvalLine(false, 'plan'), 'File change', 'Plans first neither');
{
  const card = readFileSync(fileURLToPath(new URL('./CodexView.tsx', import.meta.url)), 'utf-8');
  assert.doesNotMatch(card, /Manual mode|Shell command ·/, 'the card has no fixed mode');
  assert.match(card, /approvalLine\(isCommand, mode\)/, "the card's line comes from the chat's mode");
}

// ── Thinking: Auto first, then the levels the model really has ──
assert.deepEqual(effortStops(capability(['low', 'medium', 'high', 'max'])), ['auto', 'low', 'medium', 'high', 'max']);
assert.deepEqual(effortStops(capability([])), [], 'A model without levels shows no Thinking section');
assert.deepEqual(effortStops(null), [], 'OpenCode before its session advertises levels: no Thinking section');

// ── The label: the level after the name only when it isn't Auto ──
const claude = capability(['low', 'medium', 'high', 'xhigh', 'max']);
assert.equal(effortSuffix('auto', claude), '');
assert.equal(effortSuffix('high', claude), ' · High');
assert.equal(effortSuffix('xhigh', claude), ' · Extra');
assert.equal(effortSuffix('max', capability(['low', 'medium'])), '', 'A level the model lacks is never shown');
assert.equal(effortSuffix('high', null), '');

// ── The source: the words are what the row shows ──
const source = (file: string): string => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf-8');
const chatInput = source('./ChatInput.tsx');
assert.match(chatInput, /const placeholder = signInSend \|\| firstSignIn \? normalPlaceholder/,
  'Sign in and send and the first sign-in card both show the normal Ask placeholder');
const modelMenu = source('./ModelMenu.tsx');
assert.ok(!/['>]Manual['<]/.test(chatInput), 'The word "Manual" never shows');
assert.ok(!chatInput.includes('ThinkingEffortControl'), 'Effort is no longer its own ✦ control');
assert.ok(!chatInput.includes("name={composerPolicy.planFirst && planCapable ? 'clipboard-text'"), 'The mode has no icon');
assert.ok(chatInput.includes('{MODE_WORDS[modeValue]}'), 'The mode control shows its word');
assert.ok(chatInput.includes("['ask', 'auto', ...(planCapable ? ['plan'] as const : [])]"), 'Plans first is the third item, only for an AI that can plan');
assert.ok(chatInput.includes('{modeLine(mode, aiLineName)}'), "The mode's lines name the chat's AI");
assert.ok(modelMenu.includes('>Thinking</div>') && modelMenu.includes('role="radiogroup"'), 'The model menu has a Thinking section of stops');
assert.ok(modelMenu.includes('<span>Faster</span>') && modelMenu.includes('<span>More thorough</span>'), 'The scale runs Faster to More thorough');
assert.ok(
  modelMenu.includes("allowFullLabelTruncation ? 'min-w-0' : 'min-w-[1.75rem]'")
    && modelMenu.includes('!allowFullLabelTruncation && suffix && <span ref={suffixRef} className="shrink-0 whitespace-pre'),
  'Plain chats shorten the name before the level so the raised effort stays visible',
);
assert.ok(
  modelMenu.includes('<Tooltip label={`${wideLabel}${suffix}`} side="top" asChild suppressed={open}>') && !/\btitle=/.test(modelMenu),
  "The whole name shows in the shared tooltip, never a native title, and not while the menu is open",
);
assert.ok(modelMenu.includes("from '../ui/popover'"), 'The menu is the shared Popover');

console.log('composerWords: all assertions passed');
