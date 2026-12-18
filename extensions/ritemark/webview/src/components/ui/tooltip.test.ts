/** #1345: a pointer jumping out of the webview must dismiss the shared tooltip. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./tooltip.tsx', import.meta.url), 'utf8');

// Every shared tooltip uses the same open state and close path, including a
// controlled tooltip whose owner needs to receive the dismissal.
assert.match(source, /const shown = !suppressed && \(open \?\? localOpen\)/);
assert.match(source, /if \(open === undefined\) setLocalOpen\(next\);\s*onOpenChange\?\.\(next\)/);
assert.match(source, /<TooltipPrimitive\.Root open=\{shown\} onOpenChange=\{change\}>/);
assert.match(source, /const close = \(\) => change\(false\)/);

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
