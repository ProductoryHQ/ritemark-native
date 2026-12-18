import assert from 'node:assert/strict';
import { UnsafeWindowsShellArgError, windowsShellLaunch } from './windowsShellLaunch';

const command = 'C:\\Users\\Ann Lee\\AppData\\Roaming\\npm\\codex.CMD';
const outputDir = 'C:\\Users\\Ann Lee\\AppData\\Local\\Temp\\ritemark-codex-protocol-123';
const args = ['app-server', 'generate-ts', '--out', outputDir];

assert.deepEqual(windowsShellLaunch(command, args, 'win32'), {
  command: `"${command}"`,
  args: ['app-server', 'generate-ts', '--out', `"${outputDir}"`],
  shell: true,
});

for (const platform of ['darwin', 'linux'] as const) {
  assert.deepEqual(windowsShellLaunch(command, args, platform), { command, args, shell: false });
}

for (const executable of ['claude.exe', 'cli.js', 'claude']) {
  assert.deepEqual(windowsShellLaunch(executable, args, 'win32'), { command: executable, args, shell: false });
}

const plain = ['--version', 'auth', 'status', '--json'];
assert.deepEqual(windowsShellLaunch('claude.bat', plain, 'win32'), {
  command: '"claude.bat"', args: plain, shell: true,
});

for (const separator of [' ', '\t', '&', '|', '<', '>', '^', '(', ')']) {
  const arg = `x${separator}y`;
  assert.deepEqual(windowsShellLaunch('claude.cmd', [arg], 'win32').args, [`"${arg}"`]);
}
assert.deepEqual(windowsShellLaunch('claude.cmd', [''], 'win32').args, ['""']);

for (const unsafe of ['"', '%', '!', '\r', '\n', '\0']) {
  const unsafeCommand = `C:\\x${unsafe}y\\claude.cmd`;
  const unsafeArg = `x${unsafe}y`;
  assert.throws(() => windowsShellLaunch(unsafeCommand, plain, 'win32'), UnsafeWindowsShellArgError);
  assert.throws(() => windowsShellLaunch(command, [unsafeArg], 'win32'), UnsafeWindowsShellArgError);
  assert.deepEqual(windowsShellLaunch(unsafeCommand, [unsafeArg], 'darwin'), {
    command: unsafeCommand, args: [unsafeArg], shell: false,
  });
  assert.deepEqual(windowsShellLaunch('claude.exe', [unsafeArg], 'win32'), {
    command: 'claude.exe', args: [unsafeArg], shell: false,
  });
}

console.log('windowsShellLaunch.test.ts passed');
