/**
 * Review of #1262: the host saves "the AI last chosen" (ritemark.ai.selectedAgent) only for a person's own pick; a
 * role's AI comes with remember:false and is not saved. Source order, as the provider needs VS Code to run.
 * Run with: npx tsx src/roles/rememberChoice.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const host = fs.readFileSync(path.join(__dirname, '..', 'views', 'UnifiedViewProvider.ts'), 'utf8');
const at = host.indexOf("case 'ai-select-agent':");
const end = host.indexOf('break;', at);
const handler = host.slice(at, end);
assert.ok(at > 0, 'the handler is there');
const guard = handler.indexOf('if (message.remember !== false)');
const save = handler.indexOf("'selectedAgent',");
assert.ok(guard > 0 && save > guard, 'selectedAgent is saved only inside the remember guard');
console.log('rememberChoice: ok');
