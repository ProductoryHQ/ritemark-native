import * as fs from 'node:fs';
import * as path from 'node:path';
import { safeUnderRealRoot, writeNewFile } from '../roles/roleFiles';

function phoneExtension(leaf: string): string {
  return leaf.match(/\.tar\.(?:gz|bz2)$/i)?.[0] ?? path.extname(leaf);
}

export function phoneFilename(name: string): string {
  // Telegram file names are untrusted, including Windows paths on a Mac.
  let leaf = name.split(/[\\/]/).pop()!.replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, '').replace(/[<>:"|?*\x00-\x1f\x7f]/g, '_').trim().replace(/[. ]+$/, '');
  if (!leaf || leaf === '.') leaf = 'File';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(leaf)) leaf = '_' + leaf;
  // Reserve room for a clash suffix and keep the original extension, even
  // on filesystems whose name limit is measured in UTF-8 bytes.
  if (Buffer.byteLength(leaf) <= 220) return leaf;
  const extension = phoneExtension(leaf);
  const suffix = Buffer.byteLength(extension) <= 40 ? extension : '';
  let shortened = '';
  for (const char of leaf.slice(0, leaf.length - suffix.length)) {
    if (Buffer.byteLength(shortened + char + suffix) > 220) break;
    shortened += char;
  }
  return shortened.replace(/[. ]+$/, '') + suffix;
}

/** Reserve a new leaf with the existing exclusive, no-follow writer. */
export function savePhoneFile(workspace: string, folder: string, name: string, bytes: string | Buffer): string {
  const directory = safeUnderRealRoot(workspace, [folder]);
  if (!directory) throw new Error('Phone folder is unavailable.');
  fs.mkdirSync(directory, { recursive: true });
  if (!safeUnderRealRoot(workspace, [folder])) throw new Error('Phone folder is unavailable.');
  const leaf = phoneFilename(name);
  const ext = phoneExtension(leaf);
  const stem = leaf.slice(0, leaf.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? leaf : `${stem} ${n}${ext}`;
    try {
      writeNewFile(path.join(directory, candidate), bytes);
      return `${folder}/${candidate}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}
