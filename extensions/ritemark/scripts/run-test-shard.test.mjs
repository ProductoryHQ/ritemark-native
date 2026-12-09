import assert from 'node:assert/strict';
import test from 'node:test';
import { shardCommands } from './run-test-shard.mjs';

test('shards the pretest commands followed by the test commands exactly once', () => {
	const packageJson = { scripts: { pretest: 'a && b', test: 'c && d && e' } };
	const shards = [0, 1].map((index) => shardCommands(packageJson.scripts, index, 2));

	assert.deepEqual(shards, [['a', 'c', 'e'], ['b', 'd']]);
	assert.deepEqual(shards.flat().sort(), ['a', 'b', 'c', 'd', 'e']);
});
