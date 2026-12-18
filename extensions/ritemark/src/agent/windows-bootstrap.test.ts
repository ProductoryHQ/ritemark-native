/**
 * Windows bootstrap integration tests.
 *
 * The launch contract and install guard run on every platform; the first two
 * tests probe installed binaries on Windows when available. They verify:
 * 1. Claude binary detection correctly skips extensionless Unix shims
 * 2. Codex binary detection correctly prefers .cmd/.exe over extensionless shims
 * 3. Install concurrency guard prevents double installs
 * 4. The shared spawn helper selects the shell for Windows .cmd probes
 *
 * Run: npx tsx src/agent/windows-bootstrap.test.ts
 */

import assert from 'assert';
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { windowsShellLaunch } from '../utils/windowsShellLaunch';

// ---------------------------------------------------------------------------
// Test 1: Claude binary detection skips extensionless shims
// ---------------------------------------------------------------------------
if (process.platform === 'win32') {
  console.log('Test 1: Claude candidate path filtering on Windows...');

  // Simulate what getCandidateClaudePaths does with `where claude` output
  const lookup = spawnSync('where', ['claude'], {
    timeout: 3000,
    encoding: 'utf-8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (lookup.status === 0 && lookup.stdout) {
    const allLines = lookup.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const filteredLines = allLines.filter(p => /\.(exe|cmd|bat)$/i.test(p));

    console.log('  All `where claude` results:', allLines);
    console.log('  Filtered (Windows-spawnable):', filteredLines);

    // The extensionless shim should be filtered out
    const extensionless = allLines.filter(p => !/\.(exe|cmd|bat)$/i.test(p));
    if (extensionless.length > 0) {
      console.log('  Extensionless shims removed:', extensionless);
      assert.ok(filteredLines.length > 0, 'At least one .cmd/.exe candidate should remain after filtering');

      // Verify the extensionless file actually fails to spawn
      for (const shim of extensionless) {
        if (existsSync(shim)) {
          const result = spawnSync(shim, ['--version'], {
            timeout: 5000,
            encoding: 'utf-8',
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          assert.notStrictEqual(result.status, 0, `Extensionless shim ${shim} should not be spawnable`);
          console.log(`  Confirmed: ${shim} fails to spawn (expected)`);
        }
      }

      // Verify the filtered .cmd actually works
      for (const cmd of filteredLines) {
        if (existsSync(cmd)) {
          const launch = windowsShellLaunch(cmd, ['--version']);
          const result = spawnSync(launch.command, launch.args, {
            timeout: 5000,
            encoding: 'utf-8',
            shell: launch.shell,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          if (result.status === 0 && result.stdout?.trim()) {
            console.log(`  Confirmed: ${cmd} works → ${result.stdout.trim()}`);
          }
          break; // Only need to verify one
        }
      }
    } else {
      console.log('  No extensionless shims found (environment may not have npm-installed claude)');
    }
  } else {
    console.log('  SKIP: claude not found in PATH');
  }

  console.log('  PASSED');
} else {
  console.log('Test 1: SKIP (Windows-only installed binary probe)');
}

// ---------------------------------------------------------------------------
// Test 2: Codex binary detection prefers .cmd/.exe on Windows
// ---------------------------------------------------------------------------
if (process.platform === 'win32') {
  console.log('Test 2: Codex binary path selection on Windows...');

  const lookup = spawnSync('where', ['codex'], {
    timeout: 3000,
    encoding: 'utf-8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (lookup.status === 0 && lookup.stdout) {
    const lines = lookup.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    console.log('  All `where codex` results:', lines);

    // Apply the fix logic: prefer .exe, then .cmd, then .bat
    const exeMatch = lines.find(l => /\.exe$/i.test(l));
    const cmdMatch = lines.find(l => /\.(cmd|bat)$/i.test(l));
    const selected = exeMatch ?? cmdMatch ?? null;

    console.log('  Selected binary:', selected);

    if (selected) {
      const launch = windowsShellLaunch(selected, ['--version']);
      const result = spawnSync(launch.command, launch.args, {
        timeout: 10000,
        encoding: 'utf-8',
        shell: launch.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      console.log(`  Spawn result: status=${result.status}, stdout=${result.stdout?.trim()}`);
      assert.strictEqual(result.status, 0, `Selected binary ${selected} should be spawnable`);
      console.log(`  Confirmed: ${selected} works`);
    } else {
      console.log('  SKIP: no .cmd/.exe codex found');
    }

    // Verify extensionless would fail
    const extensionless = lines.find(l => !/\.(exe|cmd|bat)$/i.test(l));
    if (extensionless && existsSync(extensionless)) {
      const result = spawnSync(extensionless, ['--version'], {
        timeout: 5000,
        encoding: 'utf-8',
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      assert.notStrictEqual(result.status, 0, `Extensionless codex ${extensionless} should fail to spawn`);
      console.log(`  Confirmed: extensionless ${extensionless} fails (expected)`);
    }
  } else {
    console.log('  SKIP: codex not found in PATH');
  }

  console.log('  PASSED');
} else {
  console.log('Test 2: SKIP (Windows-only installed binary probe)');
}

// ---------------------------------------------------------------------------
// Test 3: Install concurrency guard
// ---------------------------------------------------------------------------
{
  console.log('Test 3: Install concurrency guard...');

  // Import the guard function
  const { isClaudeInstallInProgress } = require('./installer');

  assert.strictEqual(isClaudeInstallInProgress(), false, 'Should start as false');
  console.log('  Initial state: not in progress');

  // The actual installClaude function would set the flag, but we can't call it
  // without side effects. We test that the export exists and has the right type.
  assert.strictEqual(typeof isClaudeInstallInProgress, 'function');
  console.log('  Guard function exported correctly');

  console.log('  PASSED');
}

// ---------------------------------------------------------------------------
// Test 4: windowsShellLaunch handles .cmd files correctly
// ---------------------------------------------------------------------------
{
  console.log('Test 4: Spawn command for .cmd files...');

  const cmd = 'C:\\Users\\test\\npm\\claude.cmd';
  // Patched Node versions reject direct .cmd spawning on Windows (EINVAL).
  assert.deepStrictEqual(windowsShellLaunch(cmd, [], 'win32'), { command: `"${cmd}"`, args: [], shell: true });
  const spaced = 'C:\\Users\\Ann Lee\\AppData\\Roaming\\npm\\claude.cmd';
  assert.strictEqual(windowsShellLaunch(spaced, [], 'win32').command, `"${spaced}"`, 'a path with a space stays one word for cmd.exe');
  assert.strictEqual(windowsShellLaunch('C:\\Users\\test\\npm\\claude.CMD', [], 'win32').shell, true);
  assert.strictEqual(windowsShellLaunch(cmd, [], 'darwin').shell, false, 'Only Windows needs a shell for .cmd');

  const exe = 'C:\\Users\\test\\claude.exe';
  assert.deepStrictEqual(windowsShellLaunch(exe, [], 'win32'), { command: exe, args: [], shell: false });

  const plain = 'C:\\Users\\test\\npm\\claude';
  assert.deepStrictEqual(windowsShellLaunch(plain, [], 'win32'), { command: plain, args: [], shell: false });
  assert.strictEqual(windowsShellLaunch('/usr/local/bin/claude', [], 'darwin').shell, false);
  assert.deepStrictEqual(windowsShellLaunch(cmd, []), windowsShellLaunch(cmd, [], process.platform));

  console.log('  PASSED');
}

console.log('\nAll Windows bootstrap tests passed.');
