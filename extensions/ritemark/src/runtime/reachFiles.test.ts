/**
 * Sprint 198 PR 7 (#1241): what ChatGPT and Gemini can use, read from their own files, read only.
 * Run: npx tsx src/runtime/reachFiles.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { aiHomes, claudeFolderSkills, codexReachFromFiles, geminiReachFromFiles, geminiConfigFile, mcpConfigServers, opencodeConfigFile, parseCodexConfig, pluginLabel, reachConfigFile } from './reachFiles';
import { reachSettings } from '../settings/reachSettings';
import { listProjectClaudeNames, listProjectSkillNames, listProjectSkills } from '../agent/discovery';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-reach-files-'));
const write = (rel: string, text: string) => {
  const file = path.join(home, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const skill = (dir: string, name: string, description: string) => write(path.join(dir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nBody\n`);

write('.codex/config.toml', [
  'model = "x"',
  '[mcp_servers.figma]',
  'url = "https://mcp.figma.com/mcp"',
  '[mcp_servers.figma.env]',
  'FIGMA_TOKEN = "secret-value"',
  '[mcp_servers."cloudflare-docs"]',
  'command = "npx"',
  '[mcp_servers.off]',
  'enabled = false',
  '[mcp_servers.ritemark_browser]',
  'command = "node"',
  '[plugins."gmail@openai-curated"]',
  'enabled = true',
  '[plugins."superpowers@openai-curated"]',
  'enabled = false',
  '[plugins."outlook-email@openai-curated"]',
  '[projects."/Users/x/Project"]',
  'trust_level = "trusted"',
].join('\n'));
skill('.codex', 'koosoleku-memo', 'Writes a memo');
skill('.agents', 'cite-sources', 'Cites');
write('.gemini/config/mcp_config.json', JSON.stringify({ mcpServers: { notion: { command: 'npx' }, old: { command: 'x', disabled: true } } }));
skill('.gemini/config', 'eesti-keeletoimetus', 'Edits Estonian');
skill('.gemini/config/plugins/docs-kit', 'outline', 'Outlines');
write('.gemini/config/plugins/docs-kit/mcp_config.json', JSON.stringify({ mcpServers: { drive: { command: 'npx' } } }));
skill('.claude', 'pakkumise-tegija', 'Makes an offer');
// Not offered as a /command, but still a skill the AI uses (review of #1394)
write('.claude/skills/house-rules/SKILL.md', '---\nname: house-rules\ndescription: Applies the house rules\nuser-invocable: false\n---\nBody\n');
write('.codex/skills/background/SKILL.md', '---\nname: background\ndescription: Background\nuser-invocable: false\n---\nBody\n');
write('.config/opencode/opencode.json', '{}');

// Everything under the home, with its bytes and time, to prove nothing was written
const snapshot = (): string[] => {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { out.push(`${full}/`); walk(full); } else out.push(`${full}:${fs.statSync(full).mtimeMs}:${fs.readFileSync(full, 'utf8')}`);
    }
  };
  walk(home);
  return out.sort();
};
const before = snapshot();

// Codex's config: top-level tables only; sub-tables and values are never read; turned-off ones left out
const parsed = parseCodexConfig(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8'));
assert.deepEqual(parsed, { mcpServers: ['figma', 'cloudflare-docs'], plugins: ['gmail', 'outlook-email'] });
assert.ok(!JSON.stringify(parsed).includes('secret'), 'a value is never read');
assert.equal(pluginLabel('outlook-email'), 'Outlook Email');
for (const bad of ['["mcp_servers.x]', '[mcp_servers"."x"]', '[mcp_servers."x]', '["mcp_servers"."x]']) assert.deepEqual(parseCodexConfig(bad), { mcpServers: [], plugins: [] }, `unmatched quote: ${bad}`);
// A header with a comment, and the quoted dotted form; still headers only (review of #1394)
assert.deepEqual(parseCodexConfig('[mcp_servers.notion] # my notes\ncommand = "x" # value\n["mcp_servers"."docs.site"]\n[ plugins . "slack@openai-curated" ]  # on\n[mcp_servers.notion.env] # sub-table\nKEY = "secret"'), { mcpServers: ['notion', 'docs.site'], plugins: ['slack'] });

const homes = aiHomes({}, home);
assert.equal(homes.codexHome, path.join(home, '.codex'));
assert.equal(aiHomes({ CODEX_HOME: '/iso/codex', CLAUDE_CONFIG_DIR: '/iso/claude', XDG_CONFIG_HOME: '/iso/xdg' }, home).codexHome, '/iso/codex', 'an isolated home is the one read');

const codex = codexReachFromFiles(homes);
assert.deepEqual(codex.map((item) => [item.kind, item.name, item.place, item.plugin]), [
  ['connector', 'figma', 'settings', undefined],
  ['connector', 'cloudflare-docs', 'settings', undefined],
  ['connector', 'Gmail', 'account', 'gmail'],
  ['connector', 'Outlook Email', 'account', 'outlook-email'],
  ['skill', 'background', 'folder', undefined],
  ['skill', 'koosoleku-memo', 'folder', undefined],
  ['skill', 'cite-sources', 'folder', undefined],
]);
assert.ok(codex.every((item) => item.origin === 'ai-own'));

const gemini = geminiReachFromFiles(homes);
assert.deepEqual(gemini.map((item) => [item.kind, item.name, item.place, item.plugin]), [
  ['connector', 'notion', 'settings', undefined],
  ['skill', 'eesti-keeletoimetus', 'folder', undefined],
  ['skill', 'outline', 'plugin', 'docs-kit'],
  ['connector', 'drive', 'plugin', 'docs-kit'],
]);
assert.deepEqual(claudeFolderSkills(homes).sort(), ['house-rules', 'pakkumise-tegija'], 'a skill that is no /command is still its own');
// Other callers keep skipping it: the project's skill list (discovery's own behaviour) is unchanged
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-reach-proj-'));
fs.mkdirSync(path.join(proj, '.agents/skills/quiet'), { recursive: true });
fs.writeFileSync(path.join(proj, '.agents/skills/quiet/SKILL.md'), '---\nname: quiet\ndescription: Quiet\nuser-invocable: false\n---\nBody\n');
assert.deepEqual(listProjectSkills(proj), [], 'other callers keep skipping it');
// The reach's calls keep it: .agents/skills and .claude/skills (review of #1394, round 2)
assert.deepEqual(listProjectSkills(proj, { allSkills: true }).map((s) => s.name), ['quiet']);
assert.deepEqual(listProjectSkillNames(proj, { allSkills: true }), ['quiet']);
fs.mkdirSync(path.join(proj, '.claude/skills/house-rules'), { recursive: true });
fs.writeFileSync(path.join(proj, '.claude/skills/house-rules/SKILL.md'), '---\nname: house-rules\ndescription: House\nuser-invocable: false\n---\nBody\n');
assert.deepEqual(listProjectClaudeNames(proj), [], 'other callers keep skipping it');
assert.deepEqual(listProjectClaudeNames(proj, { allSkills: true }), ['house-rules']);
assert.deepEqual(reachSettings(proj, { ritemarkTools: [], revealLabel: 'x', aiHomes: homes }).projectSkills.map((s) => s.name), ['quiet'], 'Settings’ project skills include it');
fs.rmSync(proj, { recursive: true, force: true });
assert.equal(opencodeConfigFile(homes, undefined), path.join(home, '.config/opencode/opencode.json'));
assert.equal(geminiConfigFile(homes), path.join(home, '.gemini/config/mcp_config.json'));
// "Open its file": the host picks the file by the AI's name; anything else the page sends opens nothing
assert.equal(reachConfigFile('gemini', homes, undefined), path.join(home, '.gemini/config/mcp_config.json'));
assert.equal(reachConfigFile('opencode', homes, undefined), path.join(home, '.config/opencode/opencode.json'));
for (const bad of ['claude-code', 'codex', '/etc/passwd', path.join(home, '.codex/config.toml'), undefined, { ai: 'gemini' }]) assert.equal(reachConfigFile(bad, homes, undefined), undefined);

// Bad input reads as nothing
assert.deepEqual(mcpConfigServers('not json'), []);
assert.deepEqual(mcpConfigServers('{"mcpServers": []}'), []);
assert.deepEqual(mcpConfigServers(JSON.stringify({ mcpServers: { ['x'.repeat(80)]: {}, 'a\u0007b': {} } })), ['ab'], 'bounded and cleaned names');

// Settings' message carries it, and reading it all wrote nothing
const data = reachSettings(undefined, { ritemarkTools: [], revealLabel: 'Reveal in Finder', aiHomes: homes });
assert.equal(data.fromFiles?.codex?.length, 7);
assert.equal(data.fromFiles?.gemini?.length, 4);
assert.deepEqual(data.claudeFolderSkills?.sort(), ['house-rules', 'pakkumise-tegija']);
assert.equal(data.opencodeFileFound, true);
assert.equal(data.geminiFileFound, true);
assert.deepEqual(snapshot(), before, 'read only: no file written, made or touched');

// An AI that isn't there: nothing, no error, nothing made
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-reach-empty-'));
const none = aiHomes({}, empty);
assert.deepEqual(codexReachFromFiles(none), []);
assert.deepEqual(geminiReachFromFiles(none), []);
assert.deepEqual(claudeFolderSkills(none), []);
assert.equal(opencodeConfigFile(none, undefined), undefined);
assert.equal(geminiConfigFile(none), undefined);
assert.equal(reachSettings(undefined, { ritemarkTools: [], revealLabel: 'x', aiHomes: none }).geminiFileFound, false);
assert.deepEqual(fs.readdirSync(empty), [], 'no folder made for a missing AI');

fs.rmSync(home, { recursive: true, force: true });
fs.rmSync(empty, { recursive: true, force: true });
console.log('reachFiles: ok');
