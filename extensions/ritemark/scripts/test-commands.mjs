import { globSync, readFileSync } from 'node:fs';
import { sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const extensionRoot = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(readFileSync(new URL('./test-config.json', import.meta.url), 'utf8'));
const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const testGlobs = ['src/**/*.test.{ts,tsx}', 'webview/src/**/*.test.{ts,tsx}', 'scripts/*.test.mjs'];

// The existing npm groups still use shell chains. Expand those groups for file
// coverage, but keep each group intact when running or sharding commands.
function groupFiles(group, seen = new Set()) {
	if (seen.has(group)) return [];
	seen.add(group);
	if (!scripts[group]) throw new Error(`Unknown test group: ${group}`);
	return scripts[group].split(' && ').flatMap((step) => {
		const nested = step.trim().match(/^npm run (test:\S+)$/)?.[1];
		if (nested) return groupFiles(nested, seen);
		return [...step.matchAll(/(\S+\.test\.[cm]?[jt]sx?)\b/g)].map((match) => match[1]);
	});
}

function testUnit(entry) {
	if (entry.startsWith('test:')) {
		return { command: `npm run ${entry}`, files: groupFiles(entry) };
	}
	const runner = config.runners[entry] ?? 'npx tsx';
	return { command: `${runner} ${entry}`, files: [entry] };
}

export function getTestUnits() {
	const pretest = config.pretest.map(testUnit);
	const groups = config.groups.map(testUnit);
	const covered = new Set([...pretest, ...groups].flatMap(({ files }) => files));
	// Keep the standalone commands that already ran alongside groups in the old
	// suite. New group members are picked up through their group alone.
	const alsoRunStandalone = new Set(config.alsoRunStandalone);
	const discovered = globSync(testGlobs, { cwd: extensionRoot })
		.map((file) => file.split(sep).join('/'))
		.filter((file) => !Object.hasOwn(config.exclude, file))
		.filter((file) => !covered.has(file) || alsoRunStandalone.has(file));
	const standalone = [...new Set([...discovered, ...config.externalTests])].sort();
	return [...pretest, ...standalone.map(testUnit), ...groups];
}

export function getTestCommands() {
	return getTestUnits().map(({ command }) => command);
}
