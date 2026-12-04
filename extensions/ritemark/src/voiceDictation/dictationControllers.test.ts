/**
 * Sprint 182 (#1183's review): one controller registry for every place that dictates, so a running dictation in the
 * prompt box is seen by the editor's settings, and the model is never removed under it.
 *
 * Run: npx tsx src/voiceDictation/dictationControllers.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ControllerRegistry } from './dictationControllers';

const controller = (active: boolean) => {
  const c = { active, cleaned: false, isActive: () => c.active, cleanup: () => { c.cleaned = true; } };
  return c;
};
const registry = new ControllerRegistry<string, ReturnType<typeof controller>>();
const editor = controller(false);
const promptBox = controller(true);
registry.set('editor', editor);
registry.set('prompt-box', promptBox);
assert.equal(registry.anyActive(), true, 'the prompt box\'s running dictation is seen');
promptBox.active = false;
assert.equal(registry.anyActive(), false);
registry.dispose('prompt-box');
assert.equal(promptBox.cleaned, true);
assert.equal(registry.get('prompt-box'), undefined);

// Every DictationRouting uses the one module-level registry, and removeModel refuses while any dictation runs.
const source = fs.readFileSync(path.join(__dirname, 'dictationRouting.ts'), 'utf-8');
assert.match(source, /^const sharedControllers = new ControllerRegistry</m);
assert.match(source, /private readonly dictationControllers = sharedControllers;/);
assert.doesNotMatch(source, /new Map<vscode\.Webview, DictationController>/);
assert.match(source, /private async removeModel[\s\S]{0,200}if \(this\.dictationControllers\.anyActive\(\)\)/);

console.log('dictationControllers: all assertions passed');
