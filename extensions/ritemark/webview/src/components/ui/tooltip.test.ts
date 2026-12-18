/** #1345: a pointer jumping out of the webview must dismiss the shared tooltip. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./tooltip.tsx', import.meta.url), 'utf8');

// Every shared tooltip uses the same open state and close path, including a
// controlled tooltip whose owner needs to receive the dismissal.
assert.match(source, /const shown = !suppressed && \(open \?\? localOpen\)/);
assert.match(source, /if \(open === undefined\) setLocalOpen\(next\);\s*onOpenChange\?\.\(next\)/);
assert.match(source, /<TooltipPrimitive\.Root open=\{shown\} onOpenChange=\{change\}>/);
assert.match(source, /useCloseWhenPointerLeavesPage\(shown, change\)/);
assert.match(source, /const close = \(\) => change\(false\)/);

// The AI column's other Radix root uses the same dismissal hook and feeds
// its callback to the state controlling the root.
const conversation = readFileSync(new URL('../ai-sidebar/ConversationTooltip.tsx', import.meta.url), 'utf8');
assert.match(conversation, /const \[shown, setShown\] = useState\(false\)/);
assert.match(conversation, /useCloseWhenPointerLeavesPage\(shown, setShown\)/);
assert.match(conversation, /<Tooltip\.Root open=\{shown\} onOpenChange=\{setShown\}>/);

// The icon grid owns the tooltip state, so it must honour the close request.
const iconGrid = readFileSync(new URL('../decks/slide/IconGrid.tsx', import.meta.url), 'utf8');
assert.match(iconGrid, /open=\{index === tip\} onOpenChange=\{next => \{\s*if \(!next\) setTip\(currentTip => currentTip === index \? -1 : currentTip\)\s*\}\}/);
assert.match(iconGrid, /onPointerLeave=\{event => \{ keepFocus\(event\); tipWanted\.current = false; setTip\(-1\) \}\}/);

// Suppression both closes the tooltip and prevents a hover request from
// leaving an open tooltip waiting to reappear once the drag or menu ends.
assert.match(source, /if \(suppressed && next\) return/);
assert.match(source, /if \(suppressed\) setLocalOpen\(false\)/);
assert.match(source, /if \(!shown\) return/);

// Internal pointer transitions and becoming visible again do not dismiss it.
assert.match(source, /if \(event\.relatedTarget === null\) close\(\)/);
assert.match(source, /if \(document\.hidden\) close\(\)/);
for (const [target, event, handler] of [
  ['document', 'mouseout', 'onLeave'],
  ['document', 'pointerout', 'onLeave'],
  ['window', 'blur', 'close'],
  ['document', 'visibilitychange', 'onVisibilityChange'],
]) {
  for (const action of ['add', 'remove']) {
    assert.ok(source.includes(`${target}.${action}EventListener('${event}', ${handler})`),
      `${event}: ${action} the dismissal listener`);
  }
}

console.log('tooltip: shared dismissal, controlled state and suppression checks passed');
