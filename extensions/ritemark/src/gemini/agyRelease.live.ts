/**
 * Live smoke for Sprint 180 PR 2 (R2): the real manifest, the real download, Google's real signature and a real
 * `initialize`, on the machine it runs on. Not part of `npm test` (it downloads about 85 MB from Google). Run by hand
 * on macOS arm64, macOS x64 and Windows x64 and copy the printed lines into the sprint's research/live-checks.md.
 *
 * Run: npx tsx src/gemini/agyRelease.live.ts [download-folder]
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { probeAgy } from './agyBinary';
import { downloadAgy, fetchAgyManifest } from './agyRelease';
import { verifyGoogleSignature } from './agySignature';

async function main() {
  const root = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-agy-live-'));
  const tempBefore = fs.readdirSync(os.tmpdir()).length;
  const line = (label: string, value: unknown) => console.log(`${label.padEnd(22)} ${typeof value === 'string' ? value : JSON.stringify(value)}`);

  line('platform', `${process.platform} ${process.arch}`);
  let t = Date.now();
  const entry = await fetchAgyManifest();
  line('manifest', `${entry.version} in ${Date.now() - t} ms, ${entry.url}`);

  t = Date.now();
  let signatureMs = 0;
  let probeMs = 0;
  const installed = await downloadAgy(entry, {
    root,
    verifySignature: async (file) => {
      const s = Date.now();
      const result = await verifyGoogleSignature(file);
      signatureMs = Date.now() - s;
      return result;
    },
    probe: async (file) => {
      const s = Date.now();
      const result = await probeAgy({ path: file, source: 'downloaded' });
      probeMs = Date.now() - s;
      return result.ok ? { ok: true, version: result.version } : { ok: false, message: result.reason };
    },
  });
  line('download + checks', `${Date.now() - t} ms`);
  line('signature check', `${signatureMs} ms`);
  line('first start (probe)', `${probeMs} ms`);
  line('installed', installed);
  line('size on disk', `${(fs.statSync(installed).size / 1024 / 1024).toFixed(1)} MiB`);

  t = Date.now();
  const warm = await probeAgy({ path: installed, source: 'downloaded' });
  line('warm start (probe)', `${Date.now() - t} ms ${JSON.stringify(warm)}`);
  line('temp folder entries', `${tempBefore} before, ${fs.readdirSync(os.tmpdir()).length} after`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
