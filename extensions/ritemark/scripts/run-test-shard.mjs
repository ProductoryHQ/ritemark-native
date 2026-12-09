#!/usr/bin/env node
// Runs one shard of the extension's `npm test` chain, so CI can split the full set across
// several machines. It splits package.json's "pretest" (if present) and "test" scripts
// at " && ", puts the pretest commands first, and runs every Nth command.
//
//   node scripts/run-test-shard.mjs <index> <count>     e.g. 0 4, 1 4, 2 4, 3 4
//
// Every command in the shard runs, even after a failure, so one red run names every failing
// test file. Exits 1 if any failed.
import { readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A command named twice at the top level runs once. A nested `npm run test:*` runs whole, so it stops at its
// own first failure: "every command runs" holds for the top-level commands only.
function testCommands({ pretest = '', test }) {
	return [...new Set([pretest, test].flatMap((chain) => chain.split(' && ')).map((c) => c.trim()).filter(Boolean))];
}

export function shardCommands(scripts, index, count) {
	return testCommands(scripts).filter((_, i) => i % count === index);
}

// Run directly, not imported by the test. Compared by path rather than import.meta.main, so an older
// Node never skips the whole shard and exits green with nothing run.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
	const [index, count] = process.argv.slice(2).map(Number);
	if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || index < 0 || index >= count) {
		console.error('usage: run-test-shard.mjs <index> <count>');
		process.exit(2);
	}

	const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	const mine = shardCommands(scripts, index, count);
	const failed = [];

	// The workflow checks this line is there, so a shard that ran nothing can never pass.
	console.log(`shard ${index + 1}/${count}: ${mine.length} of ${testCommands(scripts).length} commands`);
	for (const command of mine) {
		console.log(`\n▶ ${command}`);
		const started = Date.now();
		const result = spawnSync(command, { shell: true, stdio: 'inherit' });
		const seconds = ((Date.now() - started) / 1000).toFixed(1);
		if (result.status !== 0) {
			failed.push(command);
			console.log(`✖ FAILED (${seconds}s): ${command}`);
		} else {
			console.log(`✓ ${seconds}s`);
		}
	}

	console.log(`\nshard ${index + 1}/${count}: ${mine.length - failed.length} passed, ${failed.length} failed`);
	for (const command of failed) console.log(`✖ FAILED: ${command}`);
	process.exit(failed.length ? 1 : 0);
}
