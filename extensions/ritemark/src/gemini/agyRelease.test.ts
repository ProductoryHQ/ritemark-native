/**
 * Tests for agyRelease — Sprint 180 R2: the URL allow-list, the manifest, the SHA-512 before unpacking, the archive
 * reader's refusals, the signature and probe gates, and where the copy lands.
 *
 * Run: npx tsx src/gemini/agyRelease.test.ts
 */

import assert from 'assert';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Writable } from 'stream';
import { gzipSync } from 'zlib';
import {
  AgyInstallError,
  agyManifestName,
  compareVersions,
  downloadAgy,
  extractAgyExecutable,
  fetchAgyManifest,
  findDownloadedAgy,
  isAllowedAgyUrl,
  isSafeArchiveEntryName,
  MAX_ARCHIVE_HEADER_DATA,
  parseAgyManifest,
  type FetchLike,
} from './agyRelease';
import { makeTempDir } from '../testing/tempDir';

// ── A tiny tar writer, enough to build the archives the reader must accept or refuse ──
type TarEntry = { name: string; data?: Buffer; type?: string; linkname?: string; prefix?: string };

function tarHeader(entry: TarEntry, size: number): Buffer {
  const header = Buffer.alloc(512, 0);
  const put = (text: string, offset: number, length: number) => header.write(text, offset, Math.min(Buffer.byteLength(text), length), 'utf8');
  put(entry.name, 0, 100);
  put('0000755\0', 100, 8);
  put('0000000\0', 108, 8);
  put('0000000\0', 116, 8);
  put(size.toString(8).padStart(11, '0') + '\0', 124, 12);
  put('00000000000\0', 136, 12);
  header.fill(0x20, 148, 156);
  put(entry.type ?? '0', 156, 1);
  if (entry.linkname) put(entry.linkname, 157, 100);
  header.write('ustar\0', 257, 'binary');
  put('00', 263, 2);
  if (entry.prefix) put(entry.prefix, 345, 155);
  let sum = 0;
  for (const byte of header) sum += byte;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return header;
}

function tarGz(entries: TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = entry.data ?? Buffer.alloc(0);
    parts.push(tarHeader(entry, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(parts));
}

function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length = String(length).length + body.length;
  return Buffer.from(`${length}${body}`, 'utf8');
}

const AGENT_BYTES = Buffer.from('#!/bin/sh\necho agy\n'.repeat(100), 'utf8'); // > 512 bytes, so data spans blocks
const sha512 = (data: Buffer) => createHash('sha512').update(data).digest('hex');
const URL_OK = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-4790387785728000/darwin-arm/cli_mac_arm64.tar.gz';

type Route = Buffer | string | number | { redirectedTo: string; body: Buffer | string } | { failAfter: Buffer };

function fakeFetch(routes: Record<string, Route>, seen: string[] = [], inits: unknown[] = []): FetchLike {
  return async (url: string, init?: unknown) => {
    seen.push(url);
    inits.push(init);
    const route = routes[url];
    if (route && typeof route === 'object' && 'failAfter' in route) {
      return {
        ok: true, status: 200, url, headers: { get: () => null }, text: async () => '',
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(route.failAfter));
            controller.error(new Error('connection reset'));
          },
        }),
      };
    }
    const finalUrl = route && typeof route === 'object' && 'redirectedTo' in route ? route.redirectedTo : url;
    const body = route && typeof route === 'object' && 'redirectedTo' in route ? route.body : route;
    if (body === undefined || typeof body === 'number') {
      return { ok: false, status: typeof body === 'number' ? body : 404, url: finalUrl, headers: { get: () => null }, text: async () => '', body: null };
    }
    const bytes = typeof body === 'string' ? Buffer.from(body) : body;
    return {
      ok: true,
      status: 200,
      url: finalUrl,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-length' ? String(bytes.length) : null) },
      text: async () => bytes.toString('utf8'),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          // Two chunks, so the hash and the file both see a split stream.
          const half = Math.floor(bytes.length / 2);
          controller.enqueue(new Uint8Array(bytes.subarray(0, half)));
          controller.enqueue(new Uint8Array(bytes.subarray(half)));
          controller.close();
        },
      }),
    };
  };
}

async function rejectsWith(promise: Promise<unknown>, reason: string): Promise<AgyInstallError> {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  assert.ok(error instanceof AgyInstallError, `expected AgyInstallError(${reason}), got ${String(error)}`);
  assert.strictEqual(error.reason, reason, error.message);
  return error;
}

async function run() {
  // ── platforms: the manifest names Google's installers use ──
  assert.strictEqual(agyManifestName('darwin', 'arm64'), 'darwin_arm64');
  assert.strictEqual(agyManifestName('darwin', 'x64'), 'darwin_amd64');
  assert.strictEqual(agyManifestName('win32', 'x64'), 'windows_amd64');
  assert.strictEqual(agyManifestName('linux', 'x64'), null, 'Linux is not a Ritemark platform');
  assert.strictEqual(agyManifestName('win32', 'arm64'), null);

  // ── the URL allow-list ──
  assert.ok(isAllowedAgyUrl(URL_OK));
  assert.ok(isAllowedAgyUrl('https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-1/windows-x64/cli_windows_x64.exe'));
  for (const bad of [
    'http://storage.googleapis.com/antigravity-public/antigravity-cli/x.tar.gz',
    'https://storage.googleapis.com.evil.com/antigravity-public/antigravity-cli/x.tar.gz',
    'https://evil.com/antigravity-public/antigravity-cli/x.tar.gz',
    'https://storage.googleapis.com/antigravity-public/antigravity-cli-evil/x.tar.gz',
    'https://storage.googleapis.com/antigravity-public/other/x.tar.gz',
    'https://storage.googleapis.com/antigravity-public/antigravity-cli/',
    'https://storage.googleapis.com/antigravity-public/antigravity-cli/%2e%2e/%2e%2e/evil/x.tar.gz',
    'https://user:pw@storage.googleapis.com/antigravity-public/antigravity-cli/x.tar.gz',
    'https://storage.googleapis.com:8443/antigravity-public/antigravity-cli/x.tar.gz',
    'not a url',
  ]) {
    assert.strictEqual(isAllowedAgyUrl(bad), false, `must refuse ${bad}`);
  }
  // `..` that resolves outside the prefix is refused after URL normalisation.
  assert.strictEqual(isAllowedAgyUrl('https://storage.googleapis.com/antigravity-public/antigravity-cli/../evil/x.tar.gz'), false);

  // ── the manifest ──
  const goodManifest = JSON.stringify({ version: '1.5.23', url: URL_OK, sha512: 'A'.repeat(128) });
  assert.deepStrictEqual(parseAgyManifest(goodManifest), { version: '1.5.23', url: URL_OK, sha512: 'a'.repeat(128) });
  assert.throws(() => parseAgyManifest('{'), (e: unknown) => (e as AgyInstallError).reason === 'manifest');
  assert.throws(() => parseAgyManifest(JSON.stringify({ version: '../1', url: URL_OK, sha512: 'a'.repeat(128) })), (e: unknown) => (e as AgyInstallError).reason === 'manifest');
  assert.throws(() => parseAgyManifest(JSON.stringify({ version: '1.5.23', url: URL_OK, sha512: 'abc' })), (e: unknown) => (e as AgyInstallError).reason === 'manifest');
  assert.throws(() => parseAgyManifest(JSON.stringify({ version: '1.5.23', url: 'https://evil.com/x.tar.gz', sha512: 'a'.repeat(128) })), (e: unknown) => (e as AgyInstallError).reason === 'url-not-allowed');

  {
    const seen: string[] = [];
    const entry = await fetchAgyManifest('darwin', 'arm64', fakeFetch({ 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json': goodManifest }, seen));
    assert.strictEqual(entry.version, '1.5.23');
    assert.deepStrictEqual(seen, ['https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json']);
    const inits: unknown[] = [];
    await fetchAgyManifest('darwin', 'arm64', fakeFetch({ 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json': goodManifest }, [], inits));
    assert.deepStrictEqual((inits[0] as { redirect?: string }).redirect, 'error', 'redirects are refused, not followed');
    await rejectsWith(fetchAgyManifest('darwin', 'arm64', fakeFetch({
      'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json': { redirectedTo: 'http://evil.example/m.json', body: goodManifest },
    })), 'manifest');
    await rejectsWith(fetchAgyManifest('linux', 'x64', fakeFetch({})), 'unsupported-platform');
    await rejectsWith(fetchAgyManifest('darwin', 'arm64', fakeFetch({})), 'manifest');
  }

  // ── archive entry names ──
  for (const ok of ['antigravity', './antigravity', 'bin/antigravity', 'a..b']) assert.ok(isSafeArchiveEntryName(ok), ok);
  for (const bad of ['', '/etc/passwd', '../antigravity', 'bin/../../x', 'C:/x', 'a\\b', 'a\0b']) assert.strictEqual(isSafeArchiveEntryName(bad), false, JSON.stringify(bad));

  // ── the archive reader ──
  const dir = makeTempDir('agy-release-');
  const archive = (name: string, entries: TarEntry[]) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, tarGz(entries));
    return file;
  };
  {
    const out = path.join(dir, 'ok-agent');
    await extractAgyExecutable(archive('ok.tar.gz', [{ name: 'README', data: Buffer.from('x') }, { name: 'antigravity', data: AGENT_BYTES }]), out);
    assert.ok(fs.readFileSync(out).equals(AGENT_BYTES), 'the executable is written byte for byte');
    assert.ok(!fs.existsSync(path.join(dir, 'README')), 'nothing else in the archive is written');

    const dotted = path.join(dir, 'dotted-agent');
    await extractAgyExecutable(archive('dotted.tar.gz', [{ name: './antigravity', data: AGENT_BYTES }]), dotted);
    assert.ok(fs.readFileSync(dotted).equals(AGENT_BYTES));
  }
  for (const [label, entries, pattern] of [
    ['traversal', [{ name: '../evil', data: Buffer.from('x') }, { name: 'antigravity', data: AGENT_BYTES }], /unsafe entry/],
    ['absolute', [{ name: '/tmp/evil', data: Buffer.from('x') }, { name: 'antigravity', data: AGENT_BYTES }], /unsafe entry/],
    ['prefix traversal', [{ name: 'evil', prefix: '..', data: Buffer.from('x') }, { name: 'antigravity', data: AGENT_BYTES }], /unsafe entry/],
    ['pax traversal', [{ name: 'PaxHeader', type: 'x', data: paxRecord('path', '../../evil') }, { name: 'harmless', data: Buffer.from('x') }, { name: 'antigravity', data: AGENT_BYTES }], /unsafe entry/],
    ['gnu long name traversal', [{ name: '././@LongLink', type: 'L', data: Buffer.from('../../evil\0') }, { name: 'harmless', data: Buffer.from('x') }], /unsafe entry/],
    ['symlink agent', [{ name: 'antigravity', type: '2', linkname: '/bin/sh' }], /link, not a program/],
    ['hardlink agent', [{ name: 'antigravity', type: '1', linkname: 'other' }], /link, not a program/],
    ['no agent', [{ name: 'README', data: Buffer.from('x') }], /no agent program/],
    ['agent twice', [{ name: 'antigravity', data: AGENT_BYTES }, { name: 'agy', data: AGENT_BYTES }], /twice/],
  ] as const) {
    const out = path.join(dir, `out-${label.replace(/\s/g, '-')}`);
    const error = await rejectsWith(extractAgyExecutable(archive(`${label}.tar.gz`, entries as unknown as TarEntry[]), out), 'archive');
    assert.match(error.message, pattern, label);
    assert.ok(!fs.existsSync(out), `${label}: nothing is left behind`);
    assert.ok(!fs.existsSync(path.join(dir, '..', 'evil')) && !fs.existsSync('/tmp/evil'), `${label}: nothing written outside`);
  }
  {
    const huge = Buffer.alloc(MAX_ARCHIVE_HEADER_DATA + 1, 0x41);
    const error = await rejectsWith(extractAgyExecutable(archive('huge-pax.tar.gz', [{ name: 'PaxHeader', type: 'x', data: huge }, { name: 'antigravity', data: AGENT_BYTES }]), path.join(dir, 'huge-out')), 'archive');
    assert.match(error.message, /oversized header/);
  }
  {
    // Truncated mid-stream: gunzip's error ends the read (it used to hang a for-await).
    const whole = tarGz([{ name: 'antigravity', data: Buffer.alloc(200_000, 7) }]);
    const truncated = path.join(dir, 'truncated.tar.gz');
    fs.writeFileSync(truncated, whole.subarray(0, Math.floor(whole.length / 2)));
    await rejectsWith(extractAgyExecutable(truncated, path.join(dir, 'truncated-out')), 'archive');
    assert.ok(!fs.existsSync(path.join(dir, 'truncated-out')), 'a half-written program is removed');
  }
  {
    const broken = path.join(dir, 'broken.tar.gz');
    fs.writeFileSync(broken, Buffer.from('not gzip'));
    await rejectsWith(extractAgyExecutable(broken, path.join(dir, 'broken-out')), 'archive');
  }

  // ── download: hash before unpack, signature and probe on the staged copy, then into place ──
  const tarball = tarGz([{ name: 'antigravity', data: AGENT_BYTES }]);
  const entry = { version: '1.5.23', url: URL_OK, sha512: sha512(tarball) };
  const pass = async () => ({ ok: true, version: '1.5.23' });
  const stagingLeft = (root: string) => fs.readdirSync(root).filter((name) => name.startsWith('.staging-'));

  {
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const checked: string[] = [];
    const progress: number[] = [];
    const inits: unknown[] = [];
    const installed = await downloadAgy(entry, {
      root,
      platform: 'darwin',
      fetchImpl: fakeFetch({ [URL_OK]: tarball }, [], inits),
      onProgress: (received) => progress.push(received),
      check: async (file) => { checked.push(`staged:${path.basename(path.dirname(file)).startsWith('.staging-')}`); return { ok: true, version: '1.5.23' }; },
    });
    assert.strictEqual((inits[0] as { redirect?: string }).redirect, 'error');
    assert.strictEqual(installed, path.join(root, '1.5.23', 'antigravity'));
    assert.ok(fs.readFileSync(installed).equals(AGENT_BYTES));
    assert.strictEqual(fs.statSync(installed).mode & 0o777, 0o755, 'the copy can run');
    assert.deepStrictEqual(checked, ['staged:true'], 'the check runs on the staged copy');
    assert.strictEqual(progress[progress.length - 1], tarball.length, 'progress reaches the full size');
    assert.deepStrictEqual(stagingLeft(root), [], 'staging is cleaned up');
    assert.deepStrictEqual(await findDownloadedAgy(root, 'darwin'), { path: installed, version: '1.5.23' });

    // The same version again: nothing is downloaded, and the installed copy is never removed.
    const seen: string[] = [];
    const again = await downloadAgy(entry, { root, platform: 'darwin', fetchImpl: fakeFetch({ [URL_OK]: tarball }, seen), check: pass });
    assert.strictEqual(again, installed);
    assert.deepStrictEqual(seen, [], 'an installed version is not fetched again');
  }

  {
    // Two installs at once run one after the other: one download, both get the same copy.
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const seen: string[] = [];
    const options = { root, platform: 'darwin' as const, fetchImpl: fakeFetch({ [URL_OK]: tarball }, seen), check: pass };
    const [a, b] = await Promise.all([downloadAgy(entry, options), downloadAgy(entry, options)]);
    assert.strictEqual(a, b);
    assert.deepStrictEqual(seen, [URL_OK], 'the second waits for the first, then finds it installed');
  }

  {
    // Staging left by a quit is swept; a fresh one (another window's download in progress) is left alone.
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const stale = path.join(root, '.staging-1.5.20-aaaa');
    const fresh = path.join(root, '.staging-1.5.21-bbbb');
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, 'payload'), 'x');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(path.join(stale, 'payload'), old, old);
    fs.utimesSync(stale, old, old);
    fs.mkdirSync(fresh);
    await downloadAgy(entry, { root, platform: 'darwin', fetchImpl: fakeFetch({ [URL_OK]: tarball }), check: pass });
    assert.deepStrictEqual(fs.readdirSync(root).sort(), ['.staging-1.5.21-bbbb', '1.5.23']);
  }

  {
    // A disk error while the download is written: the install rejects (it used to wait for a 'drain' forever).
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    let written = 0;
    const error = await rejectsWith(downloadAgy(entry, {
      root,
      platform: 'darwin',
      fetchImpl: fakeFetch({ [URL_OK]: tarball }),
      check: pass,
      openWrite: () => new Writable({
        highWaterMark: 1,
        write(chunk: Buffer, _encoding, callback) {
          written += chunk.length;
          callback(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }));
        },
      }),
    }), 'download');
    assert.match(error.message, /ENOSPC/);
    assert.ok(written > 0);
    assert.deepStrictEqual(fs.readdirSync(root), [], 'staging is removed');
  }

  {
    // The connection breaks mid-download.
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const error = await rejectsWith(downloadAgy(entry, {
      root, platform: 'darwin', fetchImpl: fakeFetch({ [URL_OK]: { failAfter: tarball.subarray(0, 100) } }), check: pass,
    }), 'download');
    assert.match(error.message, /connection reset/);
    assert.deepStrictEqual(fs.readdirSync(root), []);
  }

  {
    // A download that ends up somewhere else is stopped, even if a fetch implementation followed a redirect.
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    await rejectsWith(downloadAgy(entry, {
      root, platform: 'darwin', fetchImpl: fakeFetch({ [URL_OK]: { redirectedTo: 'https://evil.example/agy.tar.gz', body: tarball } }), check: pass,
    }), 'url-not-allowed');
    // The package type comes from the path, not the raw URL: a query cannot make an .exe look like an archive.
    const exeWithQuery = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-1/windows-x64/cli_windows_x64.exe?x=.tar.gz';
    const exe = Buffer.from('MZ fake');
    const installed = await downloadAgy({ version: '1.5.23', url: exeWithQuery, sha512: sha512(exe) }, {
      root, platform: 'win32', fetchImpl: fakeFetch({ [exeWithQuery]: exe }), check: pass,
    });
    assert.ok(fs.readFileSync(installed).equals(exe), 'treated as the .exe its path says');
  }

  {
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    let unpackedOrChecked = false;
    await rejectsWith(downloadAgy({ ...entry, sha512: 'b'.repeat(128) }, {
      root,
      platform: 'darwin',
      fetchImpl: fakeFetch({ [URL_OK]: tarball }),
      check: async () => { unpackedOrChecked = true; return { ok: true }; },
    }), 'hash-mismatch');
    assert.strictEqual(unpackedOrChecked, false, 'a mismatch stops before anything is unpacked or run');
    assert.deepStrictEqual(fs.readdirSync(root), [], 'the mismatched download is deleted');
  }

  {
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    // An earlier good copy stays when a newer download fails its signature.
    fs.mkdirSync(path.join(root, '1.5.22'), { recursive: true });
    fs.writeFileSync(path.join(root, '1.5.22', 'antigravity'), 'old');
    const error = await rejectsWith(downloadAgy(entry, {
      root,
      platform: 'darwin',
      fetchImpl: fakeFetch({ [URL_OK]: tarball }),
      check: async () => ({ ok: false, signature: true, message: 'code failed to satisfy specified code requirement(s)' }),
    }), 'signature');
    assert.match(error.message, /does not carry Google's signature/);
    assert.deepStrictEqual(fs.readdirSync(root), ['1.5.22'], 'nothing new is installed; staging is gone');
    assert.strictEqual((await findDownloadedAgy(root, 'darwin'))?.version, '1.5.22');
  }

  {
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const error = await rejectsWith(downloadAgy(entry, {
      root,
      platform: 'darwin',
      fetchImpl: fakeFetch({ [URL_OK]: tarball }),
      check: async () => ({ ok: false, message: "This version of Google's agent is not one Ritemark can work with (version 9.9.9)." }),
    }), 'incompatible');
    assert.match(error.message, /version 9\.9\.9/);
    assert.deepStrictEqual(fs.readdirSync(root), []);
  }

  {
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const seen: string[] = [];
    await rejectsWith(downloadAgy({ ...entry, url: 'https://evil.com/antigravity-public/antigravity-cli/x.tar.gz' }, {
      root, platform: 'darwin', fetchImpl: fakeFetch({}, seen), check: pass,
    }), 'url-not-allowed');
    assert.deepStrictEqual(seen, [], 'a refused URL is never fetched');
    await rejectsWith(downloadAgy(entry, {
      root, platform: 'darwin', fetchImpl: fakeFetch({ [URL_OK]: 500 }), check: pass,
    }), 'download');
    assert.deepStrictEqual(stagingLeft(root), []);
  }

  {
    // Windows: Google ships one signed .exe, no archive.
    const exeUrl = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-4790387785728000/windows-x64/cli_windows_x64.exe';
    const exe = Buffer.from('MZ fake windows agent');
    const root = path.join(makeTempDir('agy-root-'), 'gemini-agent');
    const installed = await downloadAgy({ version: '1.5.23', url: exeUrl, sha512: sha512(exe) }, {
      root, platform: 'win32', fetchImpl: fakeFetch({ [exeUrl]: exe }), check: pass,
    });
    assert.strictEqual(installed, path.join(root, '1.5.23', 'antigravity.exe'));
    assert.ok(fs.readFileSync(installed).equals(exe));
  }

  // ── which downloaded copy is used ──
  {
    const root = makeTempDir('agy-find-');
    for (const version of ['1.5.9', '1.5.22', '1.10.0', 'junk', '.staging-1.9.9-abc']) {
      fs.mkdirSync(path.join(root, version));
      fs.writeFileSync(path.join(root, version, 'antigravity'), version);
    }
    fs.mkdirSync(path.join(root, '2.0.0')); // a version folder without the program is skipped
    assert.deepStrictEqual(await findDownloadedAgy(root, 'darwin'), { path: path.join(root, '1.10.0', 'antigravity'), version: '1.10.0' });
    assert.strictEqual(await findDownloadedAgy(path.join(root, 'missing'), 'darwin'), null);
    assert.ok(compareVersions('1.10.0', '1.9.99') > 0);
  }

  console.log('agyRelease.test.ts: all tests passed');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
