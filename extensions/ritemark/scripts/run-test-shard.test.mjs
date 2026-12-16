import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shardCommands } from './run-test-shard.mjs';
import { getTestCommands, getTestUnits } from './test-commands.mjs';

test('shards commands in list order', () => {
	const commands = ['a', 'b', 'c', 'd', 'e'];
	const shards = [0, 1].map((index) => shardCommands(commands, index, 2));

	assert.deepEqual(shards, [['a', 'c', 'e'], ['b', 'd']]);
	assert.deepEqual(shards.flat().sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('every configured command lands in exactly one of four shards', () => {
	const commands = getTestCommands();
	const shards = [0, 1, 2, 3].map((index) => shardCommands(commands, index, 4));
	assert.deepEqual(shards.flat().sort(), [...new Set(commands)].sort());
	assert.ok(shards.every((shard) => shard.length > 0));
});

test('discovery preserves pretest order, runner overrides, and exclusions', () => {
	const commands = getTestCommands();
	assert.deepEqual(commands.slice(0, 2), ['npm run test:sprint149', 'npm run test:conversations']);
	assert.ok(commands.includes('npx tsx src/conversations/sentTo.test.ts'));
	assert.ok(commands.includes('npx tsx --test src/utils/safeMatter.test.ts'));
	assert.ok(commands.includes('node --test ../../scripts/qa/open-source-links.test.mjs'));
	assert.ok(commands.includes('npx tsx --tsconfig webview/tsconfig.json webview/src/components/ai-sidebar/team/roleMention.test.ts'));
	assert.ok(!getTestUnits().some(({ files }) => files.includes('src/flows/nodes/LLMNodeExecutor.integration.test.ts')));
});

test('group coverage includes nested tests and preserves legacy standalone commands', () => {
	const units = getTestUnits();
	const covering = (file) => units.filter(({ files }) => files.includes(file)).map(({ command }) => command);
	assert.deepEqual(covering('src/roles/roleFiles.test.ts'), [
		'npx tsx src/roles/roleFiles.test.ts',
		'npm run test:cloud-files',
	]);
	assert.deepEqual(covering('webview/src/utils/taskListRoundTrip.test.ts'), [
		'npm run test:editor-sync',
	]);
});

test('--list prints the deterministic command list without running it', () => {
	const runner = fileURLToPath(new URL('./run-test-shard.mjs', import.meta.url));
	const output = execFileSync(process.execPath, [runner, '--list'], { encoding: 'utf8' });
	assert.equal(output, getTestCommands().join('\n') + '\n');
});
