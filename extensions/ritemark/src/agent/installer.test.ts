/**
 * Run: npx tsx src/agent/installer.test.ts
 */

import assert from 'assert';
import { EventEmitter } from 'node:events';
import { classifyClaudeInstallResult, logoutClaude, startClaudeLoginSubprocess } from './installer';
import { UnsafeWindowsShellArgError } from '../utils/windowsShellLaunch';

{
  const result = classifyClaudeInstallResult({
    exitCode: 0,
    statusAfterInstall: {
      cliInstalled: true,
      runnable: true,
      cliVersion: '1.2.3',
      binaryPath: '/usr/local/bin/claude',
      authenticated: false,
      authMethod: null,
      state: 'needs-auth',
      diagnostics: [],
      repairAction: null,
      error: null,
    },
    stderrOutput: '',
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.outcome, 'installed');
}

{
  const result = classifyClaudeInstallResult({
    exitCode: 0,
    statusAfterInstall: {
      cliInstalled: false,
      runnable: false,
      cliVersion: undefined,
      binaryPath: undefined,
      authenticated: false,
      authMethod: null,
      state: 'not-installed',
      diagnostics: [],
      repairAction: 'install',
      error: null,
    },
    stderrOutput: '',
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.outcome, 'installed_needs_reload');
}

{
  const result = classifyClaudeInstallResult({
    exitCode: 0,
    statusAfterInstall: {
      cliInstalled: true,
      runnable: false,
      cliVersion: '1.2.3',
      binaryPath: '/usr/local/bin/claude',
      authenticated: false,
      authMethod: null,
      state: 'broken-install',
      diagnostics: ['Missing dependency'],
      repairAction: 'repair',
      error: 'Claude failed to start',
    },
    stderrOutput: '',
  });

  assert.strictEqual(result.success, false);
  assert.strictEqual(result.outcome, 'verification_failed');
  assert.strictEqual(result.error, 'Claude failed to start');
}

{
  const result = classifyClaudeInstallResult({
    exitCode: 1,
    statusAfterInstall: {
      cliInstalled: false,
      runnable: false,
      cliVersion: undefined,
      binaryPath: undefined,
      authenticated: false,
      authMethod: null,
      state: 'not-installed',
      diagnostics: [],
      repairAction: 'install',
      error: null,
    },
    stderrOutput: 'installer exploded',
  });

  assert.strictEqual(result.success, false);
  assert.strictEqual(result.outcome, 'install_failed');
  assert.strictEqual(result.error, 'installer exploded');
}

async function testWindowsAuthLaunches(): Promise<void> {
  const childProcess = require('child_process') as { spawn: (...args: unknown[]) => unknown };
  const realSpawn = childProcess.spawn;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const calls: unknown[][] = [];
  childProcess.spawn = (...args) => {
    calls.push(args);
    const proc = new EventEmitter();
    queueMicrotask(() => {
      proc.emit('exit', 0);
      proc.emit('close', 0);
    });
    return proc;
  };
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    const command = 'C:\\Users\\Ann Lee\\npm\\claude.cmd';
    await new Promise<void>((resolve, reject) => {
      startClaudeLoginSubprocess(command, { onComplete: resolve, onError: reject });
    });
    await logoutClaude(command);
    const exe = 'C:\\Users\\Ann Lee\\claude.exe';
    await logoutClaude(exe);

    assert.deepStrictEqual(calls.map(([cmd, args, options]) => [
      cmd, args, (options as { shell: boolean }).shell,
    ]), [
      [`"${command}"`, ['auth', 'login', '--claudeai'], true],
      [`"${command}"`, ['auth', 'logout'], true],
      [exe, ['auth', 'logout'], false],
    ]);

    const unsafe = 'C:\\Users\\Ann%Lee\\npm\\claude.cmd';
    assert.throws(() => startClaudeLoginSubprocess(unsafe), UnsafeWindowsShellArgError);
    await assert.rejects(logoutClaude(unsafe), UnsafeWindowsShellArgError);
    assert.strictEqual(calls.length, 3, 'unsafe commands never spawn');
  } finally {
    Object.defineProperty(process, 'platform', platform);
    childProcess.spawn = realSpawn;
  }
}

testWindowsAuthLaunches()
  .then(() => console.log('installer.test.ts passed'))
  .catch(error => { console.error(error); process.exitCode = 1; });
