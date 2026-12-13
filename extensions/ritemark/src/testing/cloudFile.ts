import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { TestContext } from 'node:test';

/** Keep real directory entries and bytes, but make selected stat results look like evicted Mac files. */
export function mockCloudFiles(t: TestContext, platform: 'darwin' | 'win32', files: readonly string[], options: { allowReads?: boolean } = {}): string[] {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...descriptor, value: platform });
  t.after(() => Object.defineProperty(process, 'platform', descriptor));

  if (platform === 'darwin') {
    const statSync = fs.statSync;
    const lstatSync = fs.lstatSync;
    const stat = fs.promises.stat;
    const lstat = fs.promises.lstat;
    const evict = (file: unknown, info: unknown) => {
      if (files.includes(String(file)) && info && typeof info === 'object') Object.assign(info, { blocks: 0 });
      return info;
    };
    t.mock.method(fs, 'statSync', (...args: Parameters<typeof statSync>) => evict(args[0], statSync(...args)));
    t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstatSync>) => evict(args[0], lstatSync(...args)));
    t.mock.method(fs.promises, 'stat', async (...args: Parameters<typeof stat>) => evict(args[0], await stat(...args)));
    t.mock.method(fs.promises, 'lstat', async (...args: Parameters<typeof lstat>) => evict(args[0], await lstat(...args)));
  }

  const reads: string[] = [];
  const track = (file: unknown) => {
    if (files.includes(String(file))) {
      reads.push(String(file));
      if (!options.allowReads) throw new Error('Opened a simulated cloud file');
    }
  };
  const readFile = fs.promises.readFile;
  const readFileSync = fs.readFileSync;
  const openSync = fs.openSync;
  const open = fs.promises.open;
  t.mock.method(fs.promises, 'readFile', (...args: Parameters<typeof readFile>) => {
    track(args[0]);
    return readFile(...args);
  });
  t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof readFileSync>) => {
    track(args[0]);
    return readFileSync(...args);
  });
  const mayRead = (flags: string | number | undefined): boolean =>
    typeof flags === 'number' ? (flags & fs.constants.O_WRONLY) === 0 : !flags || flags.startsWith('r') || flags.includes('+');
  t.mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
    if (mayRead(args[1])) track(args[0]);
    return openSync(...args);
  });
  t.mock.method(fs.promises, 'open', (...args: Parameters<typeof open>) => {
    if (mayRead(args[1])) track(args[0]);
    return open(...args);
  });
  if (!options.allowReads) t.after(() => assert.deepEqual(reads, [], 'no placeholder was opened or read'));
  return reads;
}
