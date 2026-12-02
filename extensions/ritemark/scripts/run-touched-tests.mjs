#!/usr/bin/env node
// Runs only the tests a pull request touches: a test file the PR changed, and a test file that
// imports a module the PR changed. This is the per-PR proof (with tsc and the pre-commit hook);
// the full set runs once a day on main and before every release candidate (Jarmo, 28 November
// 2026: "tee 1+5"; decision log, Chief of Staff row of that day).
//
//   node scripts/run-touched-tests.mjs <base-ref> [--dry-run]      e.g. origin/main
//
// The tests come from package.json's "test" chain, so a test outside the chain never runs here.
// A `npm run test:x` group in the chain runs whole when any of its files is touched. Every
// selected command runs, even after a failure, so one red run names every failing file.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';

const [base, flag] = process.argv.slice(2);
const dryRun = flag === '--dry-run';
if (!base || (flag && !dryRun)) {
	console.error('usage: run-touched-tests.mjs <base-ref> [--dry-run]');
	process.exit(2);
}

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const split = (chain) => chain.split(' && ').map((c) => c.trim()).filter(Boolean);
const fileOf = (command) => command.match(/(\S+\.test\.[cm]?[jt]sx?)\b/)?.[1];

// The test files one command covers; an `npm run test:x` line covers its group's files, nested groups included.
function filesOf(command, seen = new Set()) {
	const group = command.match(/^npm run (test:\S+)$/)?.[1];
	if (!group) return [...command.matchAll(/(\S+\.test\.[cm]?[jt]sx?)\b/g)].map((m) => m[1]);
	if (seen.has(group)) return [];
	seen.add(group);
	return split(scripts[group] ?? '').flatMap((c) => filesOf(c, seen));
}

// Each runnable command in the chain, with the test files it covers.
const units = split(scripts.test).map((command) => ({ command, files: filesOf(command).map((f) => normalize(f)) }));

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
const changedModules = new Set(changed.filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !fileOf(f)).map(stripExt));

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
const inChain = new Set(units.flatMap((u) => u.files));
const outside = changed.filter((f) => fileOf(f) && !inChain.has(f));

console.log(`${changed.length} changed files; ${selected.length} of ${units.length} test commands touched`);
const untested = changed.filter((f) => !/\.[cm]?[jt]sx?$/.test(f) && f !== 'package.json' && f !== 'package-lock.json');
for (const f of untested) console.log(`! ${f} is not code; tests that read it run in the daily set, not here`);
for (const f of outside) console.log(`! ${f} is not in package.json's test chain, so it does not run here or in the daily set`);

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
