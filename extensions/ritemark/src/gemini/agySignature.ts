/**
 * Google's own code signature on its agent (Sprint 180 R2, the Development manager's review).
 *
 * Before Ritemark first starts Google's agent, downloaded or the person's own, the binary must carry Google's
 * signature. The SHA-512 against Google's manifest proves the file is the one the manifest names; this proves Google
 * made it. Ritemark never signs, re-signs, patches or unquarantines the binary: it only asks the system.
 *
 * - macOS: `codesign --verify --strict` against a requirement that pins Apple's Developer ID chain and Google's team
 *   (`EQHXZ8M8AV`, "Developer ID Application: Google LLC", seen on agy 1.5.22 on 2 December 2026). The check is
 *   codesign's own, not a parse of its text output.
 * - Windows: `Get-AuthenticodeSignature` must say Valid and the signer's subject must name Google LLC as organization.
 *   The path reaches PowerShell through an environment variable, never inside the script text. Windows PowerShell
 *   gets no inherited `PSModulePath`: one set by PowerShell 7 (a terminal, CI) points it at modules it cannot load, and
 *   `Get-AuthenticodeSignature` then fails (seen on GitHub's Windows runner, 3 December 2026).
 *
 * vscode-free, so it runs under `npx tsx`.
 */

import * as path from 'path';
import { runProcess, type ProcessResult } from '../utils/runProcess';

/** Google LLC's Apple Developer Team ID. */
export const GOOGLE_APPLE_TEAM_ID = 'EQHXZ8M8AV';

/** The code requirement Google's agent must satisfy on macOS: Apple's Developer ID chain, leaf issued to Google's team. */
export const GOOGLE_CODE_REQUIREMENT =
  `anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists ` +
  `and certificate leaf[field.1.2.840.113635.100.6.1.13] exists ` +
  `and certificate leaf[subject.OU] = "${GOOGLE_APPLE_TEAM_ID}"`;

export type SignatureResult = { ok: true } | { ok: false; detail: string };

export type ProcessRunner = (command: string, args: string[], options?: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<ProcessResult>;

const SIGNATURE_TIMEOUT_MS = 30_000;

const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  // By full path under $PSHOME: by name, Windows PowerShell would look in the person's Documents first.
  "Import-Module (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1')",
  '$s = Get-AuthenticodeSignature -LiteralPath $env:RITEMARK_AGY_PATH',
  // One relative distinguished name per line, so a comma inside a quoted value can never pass as its own part.
  "$subject = if ($s.SignerCertificate) { $s.SignerCertificate.SubjectName.Format($true) } else { '' }",
  '[pscustomobject]@{ status = $s.Status.ToString(); subject = $subject } | ConvertTo-Json -Compress',
].join('; ');

/** The environment for Windows PowerShell 5.1: the agent's path, and no inherited `PSModulePath` (any casing). */
export function windowsPowerShellEnv(base: NodeJS.ProcessEnv, binaryPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (key.toUpperCase() !== 'PSMODULEPATH') env[key] = value;
  }
  env.RITEMARK_AGY_PATH = binaryPath;
  return env;
}

/**
 * True when a subject, written one relative distinguished name per line (`X500DistinguishedName.Format($true)`), has
 * the whole line `O=Google LLC`. A quoted value such as `CN="x, O=Google LLC"` stays on its own line and never matches.
 */
export function subjectIsGoogle(subject: string): boolean {
  return subject.split(/\r?\n/).some((line) => line.trim() === 'O=Google LLC');
}

/** Check that the binary at `binaryPath` carries Google's own valid code signature. */
export async function verifyGoogleSignature(
  binaryPath: string,
  platform: NodeJS.Platform = process.platform,
  run: ProcessRunner = runProcess,
): Promise<SignatureResult> {
  if (platform === 'darwin') {
    const result = await run('/usr/bin/codesign', ['--verify', '--strict', `-R=${GOOGLE_CODE_REQUIREMENT}`, binaryPath], {
      timeout: SIGNATURE_TIMEOUT_MS,
    });
    if (result.status === 0) return { ok: true };
    return { ok: false, detail: firstLine(result.stderr) || result.error?.message || `codesign exited ${result.status}` };
  }

  if (platform === 'win32') {
    const powershell = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const result = await run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT], {
      timeout: SIGNATURE_TIMEOUT_MS,
      env: windowsPowerShellEnv(process.env, binaryPath),
    });
    if (result.status !== 0) {
      return { ok: false, detail: firstLine(result.stderr) || result.error?.message || `PowerShell exited ${result.status}` };
    }
    let parsed: { status?: unknown; subject?: unknown };
    try {
      parsed = JSON.parse(result.stdout.trim());
    } catch {
      return { ok: false, detail: 'The signature check gave no readable answer' };
    }
    if (parsed.status !== 'Valid') return { ok: false, detail: `Signature status: ${String(parsed.status)}` };
    if (typeof parsed.subject !== 'string' || !subjectIsGoogle(parsed.subject)) {
      return { ok: false, detail: `Signed by someone other than Google LLC: ${String(parsed.subject)}` };
    }
    return { ok: true };
  }

  return { ok: false, detail: `No signature check on ${platform}` };
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
}
