#!/usr/bin/env node
// Runs only the tests a change touches: a test file it changed, and a test file that imports a
// module it changed. For builders while they work (run only the touched tests, not the whole
// chain). The proof is CI: every PR runs the full set, split across 4 machines (Jarmo,
// 28 November 2026: "tee 1+5"; extension-tests.yml).
//
//   node scripts/run-touched-tests.mjs <base-ref> [--dry-run]      e.g. origin/main
//
// A configured `npm run test:x` group runs whole when any of its files is touched. Every
// selected command runs, even after a failure, so one red run names every failing file.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';
import { getTestUnits } from './test-commands.mjs';

const [base, flag] = process.argv.slice(2);
const dryRun = flag === '--dry-run';
if (!base || (flag && !dryRun)) {
	console.error('usage: run-touched-tests.mjs <base-ref> [--dry-run]');
	process.exit(2);
}

const isTestFile = (file) => /\.test\.[cm]?[jt]sx?$/.test(file);
const units = getTestUnits().map(({ command, files }) => ({ command, files: files.map((f) => normalize(f)) }));

// What the PR changed, relative to extensions/ritemark/.
const diff = spawnSync('git', ['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`, '--', '.'], { encoding: 'utf8' });
if (diff.status !== 0) {
	console.error(diff.stderr || `git diff against ${base} failed`);
	process.exit(2);
}
const prefix = spawnSync('git', ['rev-parse', '--show-prefix'], { encoding: 'utf8' }).stdout.trim();
const changed = diff.stdout.split('\n').filter(Boolean).map((f) => normalize(f.startsWith(prefix) ? f.slice(prefix.length) : f));
const changedSet = new Set(changed);
const stripExt = (p) => p.replace(/\.(d\.)?[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
const changedModules = new Set(changed.filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !isTestFile(f)).map(stripExt));

// Does this test file import a changed module directly (relative imports only; deeper chains wait for the daily set)?
function importsChanged(testFile) {
	if (!changedModules.size || !existsSync(testFile)) return false;
	const source = readFileSync(testFile, 'utf8');
	for (const match of source.matchAll(/(?:from\s+|import\s+|import\s*\(\s*|require\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
		if (changedModules.has(stripExt(normalize(join(dirname(testFile), match[1]))))) return true;
	}
	return false;
}

const selected = units.filter((u) => u.files.some((f) => changedSet.has(f) || importsChanged(f)));
const inSuite = new Set(units.flatMap((u) => u.files));
const outside = changed.filter((f) => isTestFile(f) && !inSuite.has(f));

console.log(`${changed.length} changed files; ${selected.length} of ${units.length} test commands touched`);
const untested = changed.filter((f) => !/\.[cm]?[jt]sx?$/.test(f) && f !== 'package.json' && f !== 'package-lock.json');
for (const f of untested) console.log(`! ${f} is not code; tests that read it run in the daily set, not here`);
for (const f of outside) console.log(`! ${f} is outside the default test suite`);

if (dryRun) {
	for (const { command } of selected) console.log(`would run: ${command}`);
	process.exit(0);
}

const failed = [];
for (const { command } of selected) {
	console.log(`\n▶ ${command}`);
	const result = spawnSync(command, { shell: true, stdio: 'inherit' });
	if (result.status !== 0) {
		failed.push(command);
		console.log(`✖ FAILED: ${command}`);
	}
}

console.log(`\n${selected.length - failed.length} passed, ${failed.length} failed`);
for (const command of failed) console.log(`✖ FAILED: ${command}`);
process.exit(failed.length ? 1 : 0);
