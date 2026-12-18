/**
 * Finding Google's agent and checking it is one Ritemark can work with (Sprint 180 R2).
 *
 * Resolution order (spec R2): a path the person set in Settings; `agy` or `antigravity` on the PATH; Google's usual
 * install location (its installers put `agy` in `~/.local/bin` and `%LOCALAPPDATA%\agy\bin`); the copy Ritemark
 * downloaded into its user data. A person's own agy is never updated, replaced or configured by Ritemark.
 *
 * `checkAgy` is the one way to accept a copy, whichever source it came from: Google's code signature first (an
 * unsigned binary is never started), then a probe that starts the agent, runs ACP `initialize` and stops it. The agent
 * is accepted only if it names itself as Google's ACP server, speaks protocol 1, can load sessions and offers the
 * personal Google sign-in. Ritemark starts no copy that `checkAgy` has not accepted.
 *
 * vscode-free, so it runs under `npx tsx`.
 */

import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { InitializeResponse } from '@agentclientprotocol/sdk';
import { AcpClient } from '../acp/acpClient';
import { findDownloadedAgy, type AgyCheckOutcome } from './agyRelease';
import { verifyGoogleSignature, type SignatureResult } from './agySignature';

/** The name Google's agent gives itself at `initialize` (agy 1.5.22, 2 December 2026). */
export const AGY_AGENT_NAME = 'Antigravity ACP Server';

/** The sign-in method Ritemark uses first (spec R3). */
export const AGY_PERSONAL_SIGN_IN = 'oauth-personal';

/**
 * How Ritemark starts Google's agent. `--disable-telemetry` by default: the Development manager's decision of
 * 2 December 2026 (privacy first; the notice says so). One constant, one place.
 */
export const AGY_ACP_ARGS: readonly string[] = ['acp', '--disable-telemetry'];

export type AgySource = 'setting' | 'path' | 'known-location' | 'downloaded';

export interface AgyLocation {
  path: string;
  source: AgySource;
  /** Resolved from Homebrew's cask wrapper; Homebrew owns updates. */
  homebrew?: true;
}

/**
 * The environment for starting the agent. Ritemark's downloaded copy and Homebrew's cask get Google's documented
 * switch that turns self-update off, so their installers own updates; other copies keep the person's environment.
 */
export function agyEnv(location: AgyLocation, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return location.source === 'downloaded' || location.homebrew ? { ...base, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } : { ...base };
}

/** Executable names to look for on the PATH and in known locations. */
export function agyExecutableNames(platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? ['agy.exe', 'antigravity.exe'] : ['agy', 'antigravity'];
}

/** Where Google's own installers put agy (antigravity.google/cli/install.sh and install.ps1, read 3 December 2026). */
export function knownAgyLocations(platform: NodeJS.Platform, homeDir: string, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');
    return [path.win32.join(localAppData, 'agy', 'bin', 'agy.exe')];
  }
  return [path.posix.join(homeDir, '.local', 'bin', 'agy')];
}

export interface ResolveAgyOptions {
  /** `ritemark.gemini.agentPath`, if the person set one. */
  settingPath?: string;
  /** Ritemark's user-data folder for downloaded copies. */
  downloadRoot: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  /** Injected for tests; defaults to "is a regular file" (and executable outside Windows). */
  isExecutable?: (candidate: string) => Promise<boolean>;
  /** Injected for tests of the Homebrew wrapper. */
  wrapperFs?: HomebrewWrapperFs;
  verifySignature?: (binaryPath: string) => Promise<SignatureResult>;
}

/**
 * What resolving found. When the person set a path in Settings that cannot be used, Ritemark does not quietly use
 * another copy: `settingProblem` says why, so Settings can show it.
 */
export type AgyResolution =
  | { location: AgyLocation; settingProblem?: undefined }
  | { location: null; settingProblem?: 'not-absolute' | 'not-found'; refused?: { path: string; reason: 'unrecognized-wrapper' | 'signature' } };

const MAX_WRAPPER_BYTES = 4096;
// Exactly two lines, with an optional final newline. The quoted path contains only literal path characters.
// The cask's own wrapper, as Homebrew writes it (antigravity-cli 1.5.27, 18 December 2026):
//   #!/bin/bash
//   AGY_CLI_DISABLE_AUTO_UPDATE="true" exec "/opt/homebrew/Caskroom/antigravity-cli/1.5.27,6126849739325440/antigravity"  "$@"
// Only that shape (the setting before or after exec, quoted or not, one or more spaces before "$@") is followed.
const AUTO_UPDATE_OFF = '(?:AGY_CLI_DISABLE_AUTO_UPDATE=(?:"true"|true) +)';
const HOMEBREW_WRAPPER = new RegExp(`^#!(?:\\/bin\\/bash|\\/usr\\/bin\\/env bash)\\n${AUTO_UPDATE_OFF}?exec +(?:(?:\\/usr\\/bin\\/)?env +)?${AUTO_UPDATE_OFF}?"(\\/[A-Za-z0-9._/@+, -]+)" +"\\$@"\\n?(?![\\s\\S])`);

interface HomebrewWrapperFs {
  realpath(candidate: string): string;
  readPrefix(candidate: string): Buffer;
}

const wrapperFs: HomebrewWrapperFs = {
  realpath: (candidate) => fsSync.realpathSync(candidate),
  readPrefix(candidate) {
    const fd = fsSync.openSync(candidate, fsSync.constants.O_RDONLY | fsSync.constants.O_NONBLOCK);
    try {
      if (!fsSync.fstatSync(fd).isFile()) throw new Error('Not a regular file');
      const buffer = Buffer.alloc(MAX_WRAPPER_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = fsSync.readSync(fd, buffer, length, buffer.length - length, length);
        if (read === 0) break;
        length += read;
      }
      return buffer.subarray(0, length);
    } finally {
      fsSync.closeSync(fd);
    }
  },
};

function isMachO(bytes: Buffer): boolean {
  return bytes.length >= 4 && [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(bytes.readUInt32BE(0));
}

/** Treat the wrapper as data. Only the canonical, signed Mach-O inside the cask can be used. */
async function resolvePathAgy(candidate: string, options: ResolveAgyOptions, platform: NodeJS.Platform): Promise<AgyResolution> {
  const direct: AgyResolution = { location: { path: candidate, source: 'path' } };
  if (platform !== 'darwin') return direct;
  const files = options.wrapperFs ?? wrapperFs;
  let realPath: string;
  try { realPath = files.realpath(candidate); } catch { return direct; }
  const prefix = ['/opt/homebrew/', '/usr/local/'].find((p) => realPath.startsWith(p));
  if (!prefix) return direct;

  const refused: AgyResolution = { location: null, refused: { path: candidate, reason: 'unrecognized-wrapper' } };
  let target: string;
  try {
    const bytes = files.readPrefix(realPath);
    if (isMachO(bytes)) return direct;
    if (bytes.length > MAX_WRAPPER_BYTES) return refused;
    const match = HOMEBREW_WRAPPER.exec(bytes.toString('utf8'));
    if (!match) return refused;
    target = files.realpath(match[1]);
    if (!target.startsWith(`${prefix}Caskroom/antigravity-cli/`) || !isMachO(files.readPrefix(target))) return refused;
  } catch {
    return refused;
  }
  const verify = options.verifySignature ?? ((binary: string) => verifyGoogleSignature(binary, platform));
  const signature = await verify(target);
  if (!signature.ok) return { location: null, refused: { path: target, reason: 'signature' } };
  return { location: { path: target, source: 'path', homebrew: true } };
}

/** Find Google's agent in R2's order. */
export async function resolveAgy(options: ResolveAgyOptions): Promise<AgyResolution> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const isExecutable = options.isExecutable ?? ((candidate: string) => defaultIsExecutable(candidate, platform));
  const p = platform === 'win32' ? path.win32 : path.posix;

  const setting = options.settingPath?.trim();
  if (setting) {
    if (!p.isAbsolute(setting)) return { location: null, settingProblem: 'not-absolute' };
    if (!(await isExecutable(setting))) return { location: null, settingProblem: 'not-found' };
    return { location: { path: setting, source: 'setting' } };
  }

  const pathValue = pathFromEnv(env, platform);
  for (const dir of pathValue.split(p.delimiter).filter((entry) => entry && p.isAbsolute(entry))) {
    for (const name of agyExecutableNames(platform)) {
      const candidate = p.join(dir, name);
      if (await isExecutable(candidate)) {
        const resolution = await resolvePathAgy(candidate, options, platform);
        if (resolution.location) return resolution;
        // Get Google's agent installs a checked copy into Ritemark's own folder. Let that copy be used when
        // the Homebrew installation cannot be used, while preserving the original refusal if there is none.
        const downloaded = await findDownloadedAgy(options.downloadRoot, platform);
        return downloaded ? { location: { path: downloaded.path, source: 'downloaded' } } : resolution;
      }
    }
  }

  for (const candidate of knownAgyLocations(platform, homeDir, env)) {
    if (await isExecutable(candidate)) return { location: { path: candidate, source: 'known-location' } };
  }

  const downloaded = await findDownloadedAgy(options.downloadRoot, platform);
  return { location: downloaded ? { path: downloaded.path, source: 'downloaded' } : null };
}

/** PATH is `Path` on Windows; environment names there are case-insensitive. */
function pathFromEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return env.PATH ?? '';
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  return key ? env[key] ?? '' : '';
}

async function defaultIsExecutable(candidate: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const stat = await fs.stat(candidate);
    if (!stat.isFile()) return false;
    if (platform === 'win32') return true;
    await fs.access(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export type AgyRejectReason =
  | 'unrecognized-wrapper'
  | 'signature'
  | 'not-runnable'
  | 'no-answer'
  | 'wrong-agent'
  | 'protocol'
  | 'no-load-session'
  | 'no-personal-sign-in';

export type AgyHandshakeCheck = { ok: true; version: string } | { ok: false; reason: AgyRejectReason; version?: string; detail?: string };

/** Spec R2's gate on the `initialize` answer. */
export function checkAgyHandshake(init: InitializeResponse): AgyHandshakeCheck {
  const version = init.agentInfo?.version ?? undefined;
  if (init.agentInfo?.name !== AGY_AGENT_NAME) return { ok: false, reason: 'wrong-agent', version };
  if (init.protocolVersion !== 1) return { ok: false, reason: 'protocol', version };
  if (init.agentCapabilities?.loadSession !== true) return { ok: false, reason: 'no-load-session', version };
  if (!(init.authMethods ?? []).some((method) => method.id === AGY_PERSONAL_SIGN_IN)) {
    return { ok: false, reason: 'no-personal-sign-in', version };
  }
  return { ok: true, version: version ?? 'unknown' };
}

/** The plain sentence a rejected agent gets (spec R2). */
export function agyIncompatibleMessage(check: Exclude<AgyHandshakeCheck, { ok: true }>): string {
  // The Experience lead's words (18 December 2026). The sentences name no action: where Get Google's agent applies (a
  // Homebrew copy the search refused), its button is the action; elsewhere Check again is.
  if (check.reason === 'unrecognized-wrapper') return "Ritemark can't check the Gemini that Homebrew installed, so it will not start it.";
  if (check.reason === 'signature') return "This copy of Google's agent does not carry Google's signature, so Ritemark will not start it.";
  if (check.reason === 'not-runnable') return "Google's agent could not be started.";
  if (check.reason === 'no-answer') return "Google's agent did not answer when Ritemark started it.";
  const version = check.version ? ` (version ${check.version})` : '';
  return `This version of Google's agent is not one Ritemark can work with${version}.`;
}

/** The one sentence for a found copy that failed its check: a Homebrew copy names Homebrew (Sprint 198, #1288). */
export function agyCheckMessage(location: AgyLocation, check: Exclude<AgyHandshakeCheck, { ok: true }>): string {
  return location.homebrew && check.reason === 'signature' ? agyHomebrewRefusalMessage('signature') : agyIncompatibleMessage(check);
}

/** A refused Homebrew copy can be replaced by a separate checked download. */
export function agyHomebrewRefusalMessage(reason: AgyRejectReason): string {
  if (reason === 'signature') return "The Gemini that Homebrew installed does not carry Google's signature, so Ritemark will not start it.";
  return agyIncompatibleMessage({ ok: false, reason });
}

const PROBE_TIMEOUT_MS = 30_000;

export interface CheckAgyOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  /** Injected for tests; defaults to Google's real signature check. */
  verifySignature?: (binaryPath: string) => Promise<SignatureResult>;
}

/**
 * Accept a copy of Google's agent, or say why not: Google's signature first, and only then a start with `initialize`.
 * The only way in for every source (Settings, PATH, Google's install folder, Ritemark's download).
 */
export async function checkAgy(location: AgyLocation, options: CheckAgyOptions = {}): Promise<AgyHandshakeCheck> {
  const verify = options.verifySignature ?? ((binary: string) => verifyGoogleSignature(binary, options.platform ?? process.platform));
  const signature = await verify(location.path);
  if (!signature.ok) return { ok: false, reason: 'signature', detail: signature.detail };
  return probeAgy(location, options);
}

/** Start the agent, run `initialize`, stop it, and check the answer. Only `checkAgy` calls it, after the signature. */
async function probeAgy(location: AgyLocation, options: CheckAgyOptions): Promise<AgyHandshakeCheck> {
  let spawnError: string | undefined;
  const client = new AcpClient({
    command: location.path,
    args: [...AGY_ACP_ARGS],
    cwd: options.cwd ?? os.tmpdir(),
    env: agyEnv(location, options.env),
    advertiseFs: { readTextFile: false, writeTextFile: false },
    handlers: {
      requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
      sessionUpdate: () => {},
      readTextFile: async () => ({ content: '' }),
      writeTextFile: async () => ({}),
    },
    onProcessError: (error) => {
      spawnError = error.message;
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const init = await Promise.race([
      client.initialize(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), options.timeoutMs ?? PROBE_TIMEOUT_MS);
      }),
    ]);
    return checkAgyHandshake(init);
  } catch {
    return spawnError ? { ok: false, reason: 'not-runnable', detail: spawnError } : { ok: false, reason: 'no-answer' };
  } finally {
    if (timer) clearTimeout(timer);
    client.dispose();
  }
}

/** `checkAgy` for a copy `downloadAgy` has staged, in the shape `downloadAgy` takes. */
export async function checkStagedAgy(executable: string, options: CheckAgyOptions = {}): Promise<AgyCheckOutcome> {
  const result = await checkAgy({ path: executable, source: 'downloaded' }, options);
  if (result.ok) return { ok: true, version: result.version };
  return {
    ok: false,
    signature: result.reason === 'signature',
    version: result.version,
    message: result.reason === 'signature' ? result.detail : agyIncompatibleMessage(result),
  };
}
