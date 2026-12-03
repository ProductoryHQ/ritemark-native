/**
 * Getting Google's agent on request (Sprint 180 R2).
 *
 * Ritemark fetches Google's Antigravity CLI the way Google's own installer does (antigravity.google/cli/install.sh,
 * read 3 December 2026): the platform's updater manifest names one URL and its SHA-512. Ritemark adds four guards:
 *
 * 1. Only URLs under `https://storage.googleapis.com/antigravity-public/antigravity-cli/` are fetched, and redirects
 *    are refused, so the allow-list holds for the address actually read.
 * 2. The SHA-512 is checked before anything is unpacked; a mismatch deletes the download.
 * 3. Google's code signature and the ACP handshake (agyBinary.checkAgy) are checked on the staged copy.
 * 4. Only then is the copy moved into place, in a folder named by its version under Ritemark's user data. One install
 *    runs at a time; an installed copy is never removed or replaced, and staging left by a quit is swept.
 *
 * Nothing here signs, patches, unquarantines or otherwise changes Google's binary, and nothing goes into the app
 * bundle or `extensions/ritemark/binaries/`. The archive is read entry by entry: an entry with an unsafe name refuses
 * the whole archive, and only the one executable is written, to a name Ritemark chooses.
 *
 * vscode-free, so it runs under `npx tsx`.
 */

import { createHash, randomBytes } from 'crypto';
import { once } from 'events';
import { createReadStream, createWriteStream, type WriteStream } from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Readable, Transform, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import { createGunzip } from 'zlib';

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

export type FetchLike = (url: string, init?: { signal?: AbortSignal; redirect?: 'error' }) => Promise<{
  ok: boolean;
  status: number;
  /** The final URL; checked against the allow-list again in case a fetch implementation followed a redirect. */
  url?: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  body: ReadableStream<Uint8Array> | null;
}>;

/** Fetch this platform's manifest from Google's updater. Redirects are refused. */
export async function fetchAgyManifest(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  signal?: AbortSignal,
): Promise<AgyManifestEntry> {
  const name = agyManifestName(platform, arch);
  if (!name) throw new AgyInstallError('unsupported-platform', `Google's agent is not offered on ${platform} ${arch}`);
  const url = `${AGY_MANIFEST_BASE}${name}.json`;
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url, { signal, redirect: 'error' });
  } catch (error) {
    throw new AgyInstallError('manifest', `Google's release list could not be reached: ${(error as Error).message}`);
  }
  if (response.url && response.url !== url) throw new AgyInstallError('manifest', "Google's release list was redirected, so it was not read");
  if (!response.ok) throw new AgyInstallError('manifest', `Google's release list answered ${response.status}`);
  return parseAgyManifest(await response.text());
}

/** What the check of a staged copy says: agyBinary.checkAgy (Google's signature first, then the handshake). */
export interface AgyCheckOutcome {
  ok: boolean;
  /** Set when the copy was refused because it does not carry Google's signature. */
  signature?: boolean;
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
  /** Google's signature and the ACP handshake on the staged executable: agyBinary.checkAgy. */
  check: (executable: string) => Promise<AgyCheckOutcome>;
  /** Test seam: how the download is written to disk. */
  openWrite?: (file: string) => Writable;
}

/** Staging folders older than this are left over from a quit or a crash, and are removed before a new install. */
const STALE_STAGING_MS = 60 * 60 * 1000;

/** One install at a time per folder, so two requests never delete or overwrite each other's result. */
const installs = new Map<string, Promise<unknown>>();

/**
 * Download, check and install one manifest entry. Returns the installed executable's path. If that version is already
 * installed it is returned as it is, with nothing downloaded. On any failure the staged files are deleted and an
 * AgyInstallError says why; installed copies are never removed or replaced.
 */
export function downloadAgy(entry: AgyManifestEntry, options: DownloadAgyOptions): Promise<string> {
  const key = path.resolve(options.root);
  const previous = installs.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => installOnce(entry, options));
  installs.set(key, next);
  return next.finally(() => {
    if (installs.get(key) === next) installs.delete(key);
  });
}

async function installOnce(entry: AgyManifestEntry, options: DownloadAgyOptions): Promise<string> {
  const platform = options.platform ?? process.platform;
  if (!isAllowedAgyUrl(entry.url)) {
    throw new AgyInstallError('url-not-allowed', `Ritemark only downloads Google's agent from Google's own storage, not ${entry.url}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(entry.version)) throw new AgyInstallError('manifest', 'The release names no version');
  const packageName = path.posix.basename(new URL(entry.url).pathname);

  await fs.mkdir(options.root, { recursive: true });
  await sweepStaleStaging(options.root);

  const target = path.join(options.root, entry.version);
  const installed = path.join(target, agyInstalledName(platform));
  if (await isFile(installed)) return installed;

  const staging = path.join(options.root, `.staging-${entry.version}-${randomBytes(6).toString('hex')}`);
  await fs.mkdir(staging);
  try {
    const payload = path.join(staging, 'payload');
    await downloadVerified(entry, payload, options);

    const executable = path.join(staging, agyInstalledName(platform));
    if (packageName.endsWith('.tar.gz')) {
      await extractAgyExecutable(payload, executable);
      await fs.rm(payload, { force: true });
    } else if (packageName.endsWith('.exe')) {
      await fs.rename(payload, executable);
    } else {
      throw new AgyInstallError('archive', `Unexpected package type: ${packageName}`);
    }
    if (platform !== 'win32') await fs.chmod(executable, 0o755);

    const check = await options.check(executable);
    if (!check.ok && check.signature) {
      throw new AgyInstallError('signature', `This download does not carry Google's signature, so Ritemark will not start it (${check.message ?? 'no detail'})`);
    }
    if (!check.ok) throw new AgyInstallError('incompatible', check.message ?? "Google's agent did not answer as expected");

    // The staging folder, now holding only the checked program, becomes the version folder in one rename. If another
    // Ritemark window installed the same version meanwhile, its copy is kept and used.
    try {
      await fs.rename(staging, target);
    } catch (error) {
      if (await isFile(installed)) return installed;
      throw new AgyInstallError('download', `The checked copy could not be put in place: ${(error as Error).message}`);
    }
    return installed;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Remove `.staging-*` folders nothing has written to for an hour (a quit or crash mid-download). */
async function sweepStaleStaging(root: string, now = Date.now()): Promise<void> {
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith('.staging-'))) {
    const dir = path.join(root, name);
    try {
      let newest = (await fs.stat(dir)).mtimeMs;
      for (const child of await fs.readdir(dir)) {
        newest = Math.max(newest, (await fs.stat(path.join(dir, child))).mtimeMs);
      }
      if (now - newest > STALE_STAGING_MS) await fs.rm(dir, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to read: leave it.
    }
  }
}

async function downloadVerified(entry: AgyManifestEntry, file: string, options: DownloadAgyOptions): Promise<void> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(entry.url, { signal: options.signal, redirect: 'error' });
  } catch (error) {
    throw new AgyInstallError('download', `The download failed: ${(error as Error).message}`);
  }
  if (response.url && !isAllowedAgyUrl(response.url)) {
    throw new AgyInstallError('url-not-allowed', "The download was redirected away from Google's storage, so it was stopped");
  }
  if (!response.ok || !response.body) throw new AgyInstallError('download', `The download failed: Google's storage answered ${response.status}`);

  const totalHeader = Number(response.headers.get('content-length'));
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
  const hash = createHash('sha512');
  let received = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      received += chunk.length;
      options.onProgress?.(received, total);
      callback(null, chunk);
    },
  });
  try {
    // pipeline carries an error from any stage (the network, the disk) to this await, and closes every stream.
    await pipeline(
      Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>),
      tap,
      options.openWrite ? options.openWrite(file) : createWriteStream(file, { flags: 'wx' }),
    );
  } catch (error) {
    await fs.rm(file, { force: true });
    throw new AgyInstallError('download', `The download failed: ${(error as Error).message}`);
  }

  const actual = hash.digest('hex');
  if (actual !== entry.sha512.toLowerCase()) {
    await fs.rm(file, { force: true });
    throw new AgyInstallError('hash-mismatch', "The download does not match Google's checksum, so it was deleted");
  }
}

/** Names the executable may have inside Google's macOS archive. */
const ARCHIVE_EXECUTABLE_NAMES = new Set(['antigravity', 'agy']);

/** Largest long-name or pax header Ritemark reads; real ones are a few hundred bytes. */
export const MAX_ARCHIVE_HEADER_DATA = 64 * 1024;
/** Largest agent program Ritemark writes (1.5.23 is about 223 MiB). */
export const MAX_AGENT_BYTES = 1024 * 1024 * 1024;
/** Largest unpacked archive Ritemark reads through. */
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

/** True for an archive entry name that stays inside the folder it is unpacked into. */
export function isSafeArchiveEntryName(name: string): boolean {
  if (!name || name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false;
  return !name.split('/').some((part) => part === '..');
}

/**
 * Read a .tar.gz entry by entry and write its one top-level executable (`antigravity` or `agy`) to `destination`.
 * Refuses the archive if any entry name is unsafe, if the executable is a link, if there is no executable, or if a
 * size cap is passed. Nothing else in the archive is written anywhere. An error anywhere (the file, gunzip, the disk)
 * ends the read and removes `destination`.
 */
export async function extractAgyExecutable(archive: string, destination: string): Promise<void> {
  const reader = new TarExecutableReader(destination);
  try {
    await pipeline(
      createReadStream(archive),
      createGunzip(),
      new Writable({
        write(chunk: Buffer, _encoding, callback) {
          reader.feed(chunk).then(() => callback(), callback);
        },
        final(callback) {
          reader.finish().then(() => callback(), callback);
        },
      }),
    );
  } catch (error) {
    reader.abort();
    await fs.rm(destination, { force: true });
    if (error instanceof AgyInstallError) throw error;
    throw new AgyInstallError('archive', `The archive could not be read: ${(error as Error).message}`);
  }
}

/** The tar state machine behind extractAgyExecutable. */
class TarExecutableReader {
  private pending: Buffer = Buffer.alloc(0);
  private remaining = 0; // data bytes left in the current entry
  private padding = 0; // zero bytes after the current entry's data
  private writing: WriteStream | null = null;
  private writeError: Error | null = null;
  private collecting: Buffer[] | null = null; // a long-name or pax header's data
  private collectingKind: 'longname' | 'pax' | null = null;
  private nextName: string | null = null;
  private found = false;
  private ended = false;
  private total = 0;

  constructor(private readonly destination: string) {}

  private fail(message: string): AgyInstallError {
    return new AgyInstallError('archive', message);
  }

  async feed(raw: Buffer): Promise<void> {
    this.total += raw.length;
    if (this.total > MAX_ARCHIVE_BYTES) throw this.fail('The archive is larger than any agent Ritemark expects');
    if (this.ended) return;
    this.pending = this.pending.length ? Buffer.concat([this.pending, raw]) : raw;
    while (!this.ended) {
      if (this.remaining > 0) {
        if (!this.pending.length) return;
        const take = this.pending.subarray(0, Math.min(this.remaining, this.pending.length));
        this.pending = this.pending.subarray(take.length);
        this.remaining -= take.length;
        if (this.collecting) this.collecting.push(Buffer.from(take));
        else await this.write(take);
        if (this.remaining === 0) await this.entryDone();
        continue;
      }
      if (this.padding > 0) {
        if (!this.pending.length) return;
        const skip = Math.min(this.padding, this.pending.length);
        this.pending = this.pending.subarray(skip);
        this.padding -= skip;
        continue;
      }
      if (this.pending.length < 512) return;
      const header = this.pending.subarray(0, 512);
      this.pending = this.pending.subarray(512);
      this.header(header);
      if (this.remaining === 0) await this.entryDone();
    }
  }

  async finish(): Promise<void> {
    if (this.remaining > 0 || !this.found) {
      throw this.fail(this.found ? 'The archive ends early' : 'The archive holds no agent program');
    }
  }

  abort(): void {
    this.writing?.destroy();
    this.writing = null;
  }

  private header(header: Buffer): void {
    if (header.every((byte) => byte === 0)) {
      this.ended = true;
      return;
    }
    const field = (start: number, length: number) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw this.fail('The archive has a broken entry');
    const type = String.fromCharCode(header[156] || 48);
    // POSIX ustar ("ustar\0") has a name prefix at 345; old GNU headers ("ustar  ") keep times there instead.
    const posix = header.subarray(257, 263).equals(Buffer.from('ustar\0', 'binary'));
    const prefix = posix ? field(345, 155) : '';
    const plain = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const name = this.nextName ?? plain;
    this.nextName = null;

    this.remaining = size;
    this.padding = (512 - (size % 512)) % 512;

    if (type === 'L' || type === 'x' || type === 'g') {
      if (size > MAX_ARCHIVE_HEADER_DATA) throw this.fail('The archive has an oversized header');
      this.collecting = [];
      this.collectingKind = type === 'L' ? 'longname' : type === 'x' ? 'pax' : null; // 'g' (global) is read and dropped
      return;
    }
    if (!isSafeArchiveEntryName(name) || (plain !== name && !isSafeArchiveEntryName(plain))) {
      throw this.fail(`The archive holds an unsafe entry (${name}), so nothing was unpacked`);
    }
    const base = name.replace(/^\.\//, '');
    if (ARCHIVE_EXECUTABLE_NAMES.has(base)) {
      if (type !== '0' && type !== '\0' && type !== '7') throw this.fail('The agent in the archive is a link, not a program');
      if (this.found) throw this.fail('The archive holds the agent twice');
      if (size > MAX_AGENT_BYTES) throw this.fail('The agent in the archive is larger than any Ritemark expects');
      this.found = true;
      const out = createWriteStream(this.destination, { flags: 'wx', mode: 0o700 });
      // Recorded here and thrown at the next write or close, so a disk error never goes unhandled.
      out.on('error', (error) => {
        this.writeError = error;
      });
      this.writing = out;
    }
  }

  private async write(chunk: Buffer): Promise<void> {
    const out = this.writing;
    if (!out) return;
    if (this.writeError) throw this.writeError;
    if (!out.write(chunk)) await once(out, 'drain');
    if (this.writeError) throw this.writeError;
  }

  private async entryDone(): Promise<void> {
    if (this.writing) {
      const out = this.writing;
      this.writing = null;
      if (this.writeError) throw this.writeError;
      await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
      if (this.writeError) throw this.writeError;
    }
    if (this.collecting) {
      const data = Buffer.concat(this.collecting).toString('utf8');
      if (this.collectingKind === 'longname') {
        this.nextName = data.replace(/\0.*$/s, '');
      } else if (this.collectingKind === 'pax') {
        const match = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data);
        if (match) this.nextName = match[1];
      }
      this.collecting = null;
      this.collectingKind = null;
    }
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
