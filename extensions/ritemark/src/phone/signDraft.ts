import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { safeUnderRealRoot, writeNewFile, renameWithRetry } from '../roles/roleFiles';
import { matterEngines, safeMatter } from '../utils/safeMatter';
import { phoneDay, type PhoneRunMemory } from '../daemon/stepRun';
import { sha256OfFile } from '../daemon/stepWrite';

export function phoneTime(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export interface DraftToSign {
  workspace: string;
  path: string;
  hash: string;
  memory: PhoneRunMemory;
  now: Date;
}

/** Resolve every parent below the folder without following links. */
function draftTarget(file: Pick<DraftToSign, 'workspace' | 'path'>): string {
  const parts = file.path.split('/');
  const leaf = parts.pop()!;
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))
    || !leaf || /[\\:]/.test(leaf) || !/\.md$/i.test(leaf)) throw new Error('Invalid draft path.');
  const parent = parts.length ? safeUnderRealRoot(file.workspace, parts) : fs.realpathSync(file.workspace);
  if (!parent) throw new Error('Draft folder is unavailable.');
  return path.join(parent, leaf);
}

export function unchangedDraft(file: DraftToSign): boolean {
  try { return sha256OfFile(draftTarget(file)) === file.hash; }
  catch { return false; }
}

// Read the same verified bytes for delivery and signing.
export function readDraft(file: Pick<DraftToSign, 'workspace' | 'path' | 'hash'>): { original: Buffer; mode: number } {
  const target = draftTarget(file);
  if (!fs.lstatSync(target).isFile()) throw new Error('Invalid draft file.');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  let original: Buffer;
  let mode: number;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid draft file.');
    mode = stat.mode & 0o777;
    original = fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
  if (createHash('sha256').update(original).digest('hex') !== file.hash) throw new Error('The draft has changed.');
  return { original, mode };
}

/** Only an explicit owner decision calls this. Keep the Markdown body byte for byte. */
export async function signDraft(file: DraftToSign, from: 'phone'): Promise<void> {
  const target = draftTarget(file);
  const { original, mode } = readDraft(file);
  const source = original.toString('utf8');
  if (!Buffer.from(source).equals(original)) throw new Error('The draft is not UTF-8.');
  const { data, content } = safeMatter(source);
  const yaml = matterEngines.yaml as { stringify(data: unknown, options: Record<string, unknown>): string };
  const fields = { ...data, signed: `${phoneDay(file.now)} ${phoneTime(file.now)}`, signedBy: 'you', signedFrom: from };
  const text = `---\n${yaml.stringify(fields, { lineWidth: -1, noRefs: true }).trimEnd()}\n---\n${content}`;
  const hash = createHash('sha256').update(content).digest('hex');
  const temp = path.join(path.dirname(target), `.phone-sign-${randomUUID()}.tmp`);
  writeNewFile(temp, text, mode);
  try {
    renameWithRetry(temp, target, process.platform, (from, to) => {
      if (!unchangedDraft(file)) throw new Error('The draft has changed.');
      fs.renameSync(from, to);
    });
  } catch (error) {
    // Only our own temporary file is removed on a failed replacement.
    fs.rmSync(temp, { force: true });
    throw error;
  }
  await file.memory.update(`ritemark.signed.${file.path}`, hash);
}
