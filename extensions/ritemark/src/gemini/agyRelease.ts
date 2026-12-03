/**
 * Getting Google's agent on request (Sprint 180 R2).
 *
 * Ritemark fetches Google's Antigravity CLI the way Google's own installer does (antigravity.google/cli/install.sh,
 * read 3 December 2026): the platform's updater manifest names one URL and its SHA-512. Ritemark adds four guards:
 *
 * 1. Only URLs under `https://storage.googleapis.com/antigravity-public/antigravity-cli/` are fetched.
 * 2. The SHA-512 is checked before anything is unpacked; a mismatch deletes the download.
 * 3. Google's code signature (agySignature.ts) and the ACP handshake (probe) are checked on the staged copy.
 * 4. Only then is the copy moved into place, in a folder named by its version under Ritemark's user data.
 *
 * Nothing here signs, patches, unquarantines or otherwise changes Google's binary, and nothing goes into the app
 * bundle or `extensions/ritemark/binaries/`. The archive is read entry by entry: an entry with an unsafe name refuses
 * the whole archive, and only the one executable is written, to a name Ritemark chooses.
 *
 * vscode-free, so it runs under `npx tsx`.
 */

import { createHash, randomBytes } from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { createGunzip } from 'zlib';
import type { SignatureResult } from './agySignature';

/** Google's updater, as its installer names it. */
export const AGY_MANIFEST_BASE = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/';

/** The only place Ritemark downloads Google's agent from. */
export const AGY_DOWNLOAD_PREFIX = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/';

export interface AgyManifestEntry {
  version: string;
  url: string;
  sha512: string;
}

export type AgyInstallFailure =
  | 'unsupported-platform'
  | 'manifest'
  | 'url-not-allowed'
  | 'download'
  | 'hash-mismatch'
  | 'archive'
  | 'signature'
  | 'incompatible';

export class AgyInstallError extends Error {
  constructor(readonly reason: AgyInstallFailure, message: string) {
    super(message);
    this.name = 'AgyInstallError';
  }
}

/** The manifest name Google's installer uses for this platform, or null where Ritemark does not offer Gemini. */
export function agyManifestName(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === 'darwin' && arch === 'arm64') return 'darwin_arm64';
  if (platform === 'darwin' && arch === 'x64') return 'darwin_amd64';
  if (platform === 'win32' && arch === 'x64') return 'windows_amd64';
  return null;
}

/** The file name of the executable in Ritemark's own copy. */
export function agyInstalledName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'antigravity.exe' : 'antigravity';
}

/** True only for an https URL under Google's public Antigravity CLI folder, with no path tricks. */
export function isAllowedAgyUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  if (url.hostname !== 'storage.googleapis.com') return false;
  // `new URL` already resolves `..`; refuse encoded tricks the server might decode differently.
  if (/%2e|%2f|%5c/i.test(url.pathname) || url.pathname.includes('\\')) return false;
  return `${url.origin}${url.pathname}`.startsWith(AGY_DOWNLOAD_PREFIX) && url.pathname.length > new URL(AGY_DOWNLOAD_PREFIX).pathname.length;
}

/** Parse and check one manifest. Throws AgyInstallError('manifest' | 'url-not-allowed'). */
export function parseAgyManifest(text: string): AgyManifestEntry {
  let raw: { version?: unknown; url?: unknown; sha512?: unknown };
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AgyInstallError('manifest', "Google's release list could not be read");
  }
  const { version, url, sha512 } = raw ?? {};
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new AgyInstallError('manifest', "Google's release list names no version");
  }
  if (typeof sha512 !== 'string' || !/^[0-9a-f]{128}$/i.test(sha512)) {
    throw new AgyInstallError('manifest', "Google's release list has no checksum");
  }
  if (typeof url !== 'string' || !isAllowedAgyUrl(url)) {
    throw new AgyInstallError('url-not-allowed', `Ritemark only downloads Google's agent from Google's own storage, not ${String(url)}`);
  }
  return { version, url, sha512: sha512.toLowerCase() };
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  body: ReadableStream<Uint8Array> | null;
}>;

/** Fetch this platform's manifest from Google's updater. */
export async function fetchAgyManifest(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  signal?: AbortSignal,
): Promise<AgyManifestEntry> {
  const name = agyManifestName(platform, arch);
  if (!name) throw new AgyInstallError('unsupported-platform', `Google's agent is not offered on ${platform} ${arch}`);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(`${AGY_MANIFEST_BASE}${name}.json`, { signal });
  } catch (error) {
    throw new AgyInstallError('manifest', `Google's release list could not be reached: ${(error as Error).message}`);
  }
  if (!response.ok) throw new AgyInstallError('manifest', `Google's release list answered ${response.status}`);
  return parseAgyManifest(await response.text());
}

export interface AgyProbeOutcome {
  ok: boolean;
  version?: string;
  message?: string;
}

export interface DownloadAgyOptions {
  /** The folder in Ritemark's user data that holds downloaded copies, one folder per version. */
  root: string;
  platform?: NodeJS.Platform;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (received: number, total: number | null) => void;
  /** Google's code signature on the staged executable (agySignature.verifyGoogleSignature). */
  verifySignature: (executable: string) => Promise<SignatureResult>;
  /** The ACP handshake on the staged executable (agyBinary.probeAgy). */
  probe: (executable: string) => Promise<AgyProbeOutcome>;
}

/**
 * Download, check and install one manifest entry. Returns the installed executable's path. On any failure the staged
 * files are deleted and an AgyInstallError says why; an earlier installed version is left as it was.
 */
export async function downloadAgy(entry: AgyManifestEntry, options: DownloadAgyOptions): Promise<string> {
  const platform = options.platform ?? process.platform;
  if (!isAllowedAgyUrl(entry.url)) {
    throw new AgyInstallError('url-not-allowed', `Ritemark only downloads Google's agent from Google's own storage, not ${entry.url}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(entry.version)) throw new AgyInstallError('manifest', 'The release names no version');

  await fs.mkdir(options.root, { recursive: true });
  const staging = path.join(options.root, `.staging-${entry.version}-${randomBytes(6).toString('hex')}`);
  await fs.mkdir(staging);
  try {
    const payload = path.join(staging, 'payload');
    await downloadVerified(entry, payload, options);

    const executable = path.join(staging, agyInstalledName(platform));
    if (entry.url.endsWith('.tar.gz')) {
      await extractAgyExecutable(payload, executable);
      await fs.rm(payload, { force: true });
    } else if (entry.url.endsWith('.exe')) {
      await fs.rename(payload, executable);
    } else {
      throw new AgyInstallError('archive', `Unexpected package type: ${path.posix.basename(new URL(entry.url).pathname)}`);
    }
    if (platform !== 'win32') await fs.chmod(executable, 0o755);

    const signature = await options.verifySignature(executable);
    if (!signature.ok) {
      throw new AgyInstallError('signature', `This download does not carry Google's signature, so Ritemark will not start it (${signature.detail})`);
    }
    const probe = await options.probe(executable);
    if (!probe.ok) throw new AgyInstallError('incompatible', probe.message ?? 'Google\'s agent did not answer as expected');

    const target = path.join(options.root, entry.version);
    await fs.rm(target, { recursive: true, force: true });
    await fs.mkdir(target);
    const installed = path.join(target, agyInstalledName(platform));
    await fs.rename(executable, installed);
    return installed;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function downloadVerified(entry: AgyManifestEntry, file: string, options: DownloadAgyOptions): Promise<void> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(entry.url, { signal: options.signal });
  } catch (error) {
    throw new AgyInstallError('download', `The download failed: ${(error as Error).message}`);
  }
  if (!response.ok || !response.body) throw new AgyInstallError('download', `The download failed: Google's storage answered ${response.status}`);

  const totalHeader = Number(response.headers.get('content-length'));
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
  const hash = createHash('sha512');
  const out = createWriteStream(file, { flags: 'wx' });
  let received = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.byteLength;
      if (!out.write(value)) await new Promise<void>((resolve) => out.once('drain', resolve));
      options.onProgress?.(received, total);
    }
  } catch (error) {
    out.destroy();
    throw error instanceof AgyInstallError ? error : new AgyInstallError('download', `The download failed: ${(error as Error).message}`);
  }
  await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));

  const actual = hash.digest('hex');
  if (actual !== entry.sha512.toLowerCase()) {
    await fs.rm(file, { force: true });
    throw new AgyInstallError('hash-mismatch', "The download does not match Google's checksum, so it was deleted");
  }
}

/** Names the executable may have inside Google's macOS archive. */
const ARCHIVE_EXECUTABLE_NAMES = new Set(['antigravity', 'agy']);

/** True for an archive entry name that stays inside the folder it is unpacked into. */
export function isSafeArchiveEntryName(name: string): boolean {
  if (!name || name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false;
  return !name.split('/').some((part) => part === '..');
}

/**
 * Read a .tar.gz entry by entry and write its one top-level executable (`antigravity` or `agy`) to `destination`.
 * Refuses the archive if any entry name is unsafe, if the executable is a link, or if there is no executable.
 * Nothing else in the archive is written anywhere.
 */
export async function extractAgyExecutable(archive: string, destination: string): Promise<void> {
  const fail = (message: string) => new AgyInstallError('archive', message);
  let pending: Buffer = Buffer.alloc(0);
  let remaining = 0; // data bytes left in the current entry
  let padding = 0; // zero bytes after the current entry's data
  // Kept on one object so TypeScript sees the closures' changes inside the loop.
  const st: { writing: ReturnType<typeof createWriteStream> | null; collecting: Buffer[] | null } = {
    writing: null, // the executable being written
    collecting: null, // a long-name or pax header's data
  };
  let collectingKind: 'longname' | 'pax' | null = null;
  let nextName: string | null = null;
  let found = false;
  let ended = false;

  const handleHeader = (header: Buffer) => {
    if (header.every((byte) => byte === 0)) {
      ended = true;
      return;
    }
    const field = (start: number, length: number) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw fail('The archive has a broken entry');
    const type = String.fromCharCode(header[156] || 48);
    // POSIX ustar ("ustar\0") has a name prefix at 345; old GNU headers ("ustar  ") keep times there instead.
    const posix = header.subarray(257, 263).equals(Buffer.from('ustar\0', 'binary'));
    const prefix = posix ? field(345, 155) : '';
    const plain = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const name = nextName ?? plain;
    nextName = null;

    remaining = size;
    padding = (512 - (size % 512)) % 512;

    if (type === 'L' || type === 'x') {
      st.collecting = [];
      collectingKind = type === 'L' ? 'longname' : 'pax';
      return;
    }
    if (type === 'g') {
      st.collecting = null; // global pax header: skipped
      return;
    }
    if (!isSafeArchiveEntryName(name) || (plain !== name && !isSafeArchiveEntryName(plain))) {
      throw fail(`The archive holds an unsafe entry (${name}), so nothing was unpacked`);
    }
    const base = name.replace(/^\.\//, '');
    if (ARCHIVE_EXECUTABLE_NAMES.has(base)) {
      if (type !== '0' && type !== '\0' && type !== '7') throw fail('The agent in the archive is a link, not a program');
      if (found) throw fail('The archive holds the agent twice');
      found = true;
      st.writing = createWriteStream(destination, { flags: 'wx', mode: 0o700 });
    }
  };

  const finishCollected = () => {
    if (!st.collecting) return;
    const data = Buffer.concat(st.collecting).toString('utf8');
    if (collectingKind === 'longname') {
      nextName = data.replace(/\0.*$/s, '');
    } else {
      const match = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data);
      if (match) nextName = match[1];
    }
    st.collecting = null;
    collectingKind = null;
  };

  const write = async (chunk: Buffer) => {
    if (st.writing && !st.writing.write(chunk)) await new Promise<void>((resolve) => st.writing!.once('drain', resolve));
  };

  const input = createReadStream(archive).pipe(createGunzip());
  try {
    for await (const raw of input as AsyncIterable<Buffer>) {
      pending = pending.length ? Buffer.concat([pending, raw]) : raw;
      while (!ended) {
        if (remaining > 0) {
          if (!pending.length) break;
          const take = pending.subarray(0, Math.min(remaining, pending.length));
          pending = pending.subarray(take.length);
          remaining -= take.length;
          if (st.collecting) st.collecting.push(Buffer.from(take));
          else await write(take);
          if (remaining === 0) {
            if (st.writing) {
              const done = st.writing;
              st.writing = null;
              await new Promise<void>((resolve, reject) => done.end((error?: Error | null) => (error ? reject(error) : resolve())));
            }
            finishCollected();
          }
          continue;
        }
        if (padding > 0) {
          if (!pending.length) break;
          const skip = Math.min(padding, pending.length);
          pending = pending.subarray(skip);
          padding -= skip;
          continue;
        }
        if (pending.length < 512) break;
        const header = pending.subarray(0, 512);
        pending = pending.subarray(512);
        handleHeader(header);
        if (remaining === 0) finishCollected();
        if (remaining === 0 && st.writing) {
          // An empty executable: close it; the probe rejects it later.
          const done = st.writing;
          st.writing = null;
          await new Promise<void>((resolve) => done.end(() => resolve()));
        }
      }
      if (ended) break;
    }
  } catch (error) {
    st.writing?.destroy();
    await fs.rm(destination, { force: true });
    if (error instanceof AgyInstallError) throw error;
    throw fail(`The archive could not be read: ${(error as Error).message}`);
  } finally {
    input.destroy();
  }
  if (remaining > 0 || !found) {
    await fs.rm(destination, { force: true });
    throw fail(found ? 'The archive ends early' : "The archive holds no agent program");
  }
}

/** Ritemark's newest installed copy under `root`, or null. Folders that are not a plain version are ignored. */
export async function findDownloadedAgy(root: string, platform: NodeJS.Platform = process.platform): Promise<{ path: string; version: string } | null> {
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return null;
  }
  const versions = names.filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort(compareVersions).reverse();
  for (const version of versions) {
    const candidate = path.join(root, version, agyInstalledName(platform));
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) return { path: candidate, version };
    } catch {
      // Not there; try the next older one.
    }
  }
  return null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}
