#!/usr/bin/env node
// Runs every Nth command so CI can split the extension's test suite across machines.
//
//   node scripts/run-test-shard.mjs <index> <count>     e.g. 0 4, 1 4, 2 4, 3 4
//   node scripts/run-test-shard.mjs --list
//
// Every top-level command in the shard runs, even after a failure. Exits 1 if any failed.
import { realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getTestCommands } from './test-commands.mjs';

export function shardCommands(commands, index, count) {
	return commands.filter((_, i) => i % count === index);
}

// Run directly, not imported by the test. Compared by path rather than import.meta.main, so an older
// Node never skips the whole shard and exits green with nothing run.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
	const args = process.argv.slice(2);
	if (args.length === 1 && args[0] === '--list') {
		writeFileSync(1, getTestCommands().join('\n') + '\n');
		process.exit(0);
	}
	const [index, count] = args.map(Number);
	if (args.length !== 2 || !Number.isInteger(index) || !Number.isInteger(count) || count < 1 || index < 0 || index >= count) {
		console.error('usage: run-test-shard.mjs <index> <count> | --list');
		process.exit(2);
	}

	const commands = getTestCommands();
	const mine = shardCommands(commands, index, count);
	const failed = [];

	// The workflow checks this line is there, so a shard that ran nothing can never pass.
	console.log(`shard ${index + 1}/${count}: ${mine.length} of ${commands.length} commands`);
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
