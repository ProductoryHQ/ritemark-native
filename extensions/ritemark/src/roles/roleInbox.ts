/** Sprint 193/195: inbox records, with sender identity treated as file data. */
import * as fs from 'fs';
import * as path from 'path';
import { matterEngines, safeMatter } from '../utils/safeMatter';
import { roleSubDir, writeNewFile } from './roleFiles';
import { isRoleId } from './roleId';

export interface InboxMessage {
  from: string;
  to: string;
  card?: string;
  thread: string;
  reply_to?: string;
  hop: number;
  status: 'new' | 'read' | 'held' | 'dropped';
  via?: string;
  update?: number;
  forwarded?: boolean;
  text: string;
}

const yamlEngine = matterEngines.yaml as { stringify(data: unknown, options: Record<string, unknown>): string };

function valid(msg: InboxMessage): boolean {
  return typeof msg.from === 'string' && (msg.from === '@phone' || isRoleId(msg.from))
    && typeof msg.to === 'string' && isRoleId(msg.to)
    && typeof msg.thread === 'string' && !!msg.thread
    && Number.isSafeInteger(msg.hop) && msg.hop >= 0
    && ['new', 'read', 'held', 'dropped'].includes(msg.status)
    && typeof msg.text === 'string' && Array.from(msg.text).length <= (msg.from === '@phone' ? 4096 : 2000)
    && (msg.card === undefined || typeof msg.card === 'string')
    && (msg.reply_to === undefined || typeof msg.reply_to === 'string')
    && (msg.via === undefined || typeof msg.via === 'string')
    && (msg.update === undefined || Number.isSafeInteger(msg.update))
    && (msg.forwarded === undefined || typeof msg.forwarded === 'boolean');
}

export function parseInboxMessage(text: string): InboxMessage | null {
  try {
    const { data, content } = safeMatter(text);
    const msg = {
      from: data.from, to: data.to, card: data.card, thread: data.thread,
      reply_to: data.reply_to, hop: data.hop, status: data.status,
      via: data.via, update: data.update, forwarded: data.forwarded, text: content,
    } as InboxMessage;
    if (!valid(msg)) return null;
    // Omit absent fields, including optional phone metadata.
    return Object.fromEntries(Object.entries(msg).filter(([, value]) => value !== undefined)) as unknown as InboxMessage;
  } catch {
    return null;
  }
}

let lastTime = '';
let lastSequence = -1;

export function writeInboxMessage(projectRoot: string, msg: InboxMessage): string {
  if (!valid(msg)) throw new Error('Invalid inbox message');
  const dir = roleSubDir(projectRoot, msg.to, 'inbox');
  if (!dir) throw new Error('Inbox folder is unavailable');
  fs.mkdirSync(dir, { recursive: true });
  const { from: sender, to, card, thread, reply_to, hop, status, via, update, forwarded, text } = msg;
  const fields = { from: sender, to, card, thread, reply_to, hop, status, via, update, forwarded };
  const yaml = yamlEngine.stringify(Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)), { lineWidth: -1, noRefs: true }).trimEnd();
  const body = `---\n${yaml}\n---\n${text}`;
  const time = new Date().toISOString().replace(/:/g, '-');
  const from = msg.from === '@phone' ? 'phone' : msg.from;
  for (let attempt = lastTime === time ? lastSequence + 1 : 0; ; attempt++) {
    const file = path.join(dir, `${time}-${String(attempt).padStart(6, '0')}-${from}.md`);
    try {
      writeNewFile(file, body);
      lastTime = time;
      lastSequence = attempt;
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/** Newest last. Linked, invalid and misaddressed records are ignored. */
export function readInbox(projectRoot: string, roleId: string): Array<InboxMessage & { path: string }> {
  const dir = roleSubDir(projectRoot, roleId, 'inbox');
  if (!dir) return [];
  let names: string[];
  try { names = fs.readdirSync(dir).sort(); } catch { return []; }
  const messages: Array<InboxMessage & { path: string }> = [];
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    const file = path.join(dir, name);
    try {
      if (!fs.lstatSync(file).isFile()) continue;
      const msg = parseInboxMessage(fs.readFileSync(file, 'utf8'));
      if (msg?.to === roleId) messages.push({ ...msg, path: file });
    } catch { /* a file may disappear while reading the inbox */ }
  }
  return messages;
}
