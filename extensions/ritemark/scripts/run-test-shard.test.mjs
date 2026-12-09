import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { shardCommands } from './run-test-shard.mjs';

test('shards the pretest commands followed by the test commands exactly once', () => {
	const packageJson = { scripts: { pretest: 'a && b', test: 'c && d && e' } };
	const shards = [0, 1].map((index) => shardCommands(packageJson.scripts, index, 2));

	assert.deepEqual(shards, [['a', 'c', 'e'], ['b', 'd']]);
	assert.deepEqual(shards.flat().sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('the real package.json: every pretest and test command lands in exactly one of 4 shards', () => {
	const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	const expected = [...new Set([scripts.pretest, scripts.test].flatMap((c) => c.split(' && ')).map((c) => c.trim()).filter(Boolean))];
	const shards = [0, 1, 2, 3].map((index) => shardCommands(scripts, index, 4));
	assert.deepEqual(shards.flat().sort(), [...expected].sort());
	assert.ok(shards.every((shard) => shard.length > 0));
	assert.ok(expected.some((c) => c.includes('test:loose-ends-ext')), 'the pretest chain is included');
});
