/**
 * Sprint 194 R1: a step a role booked, one file per booking.
 *
 *   <project>/.agents/roles/<id>/steps/<yyyy-mm-dd>-<slug>.md
 *
 * Frontmatter: when (ISO with offset), card (optional), status, booked, by,
 * draftHash (optional, set by the woken run). The body is the sentence.
 * vscode-free, so the tests run without the host. Every path goes through
 * `roleSubDir`, and a step file is never read or written through a link.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { matterEngines, safeMatter } from '../utils/safeMatter';
import { isRoleId, listRoles, renameWithRetry, roleSubDir, writeNewFile } from './roleFiles';

export const STEP_STATUSES = ['booked', 'done', 'dropped', 'late'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

/** At most 7 days ahead in this sprint: the Mac must be on and Ritemark open (spec R1.4). */
export const STEP_MAX_DAYS_AHEAD = 7;
export const STEP_WHAT_LIMIT = 200;
/** A date alone means this hour, local time (spec R1.3). */
export const STEP_DEFAULT_HOUR = 9;

const DAY = 86_400_000;

export interface RoleStep {
  /** The file's name without `.md`. */
  id: string;
  roleId: string;
  /** ISO with the local offset. */
  when: string;
  what: string;
  card?: string;
  status: StepStatus;
  booked: string;
  /** The runtime that booked it. */
  by: string;
  /** sha256 of the draft the woken run last wrote (spec R4.2). */
  draftHash?: string;
  /** Fields Ritemark does not know, kept as written when it saves. */
  extra: Record<string, unknown>;
}

export class StepError extends Error {}

const yamlEngine = (matterEngines as {
  yaml: { stringify(data: unknown, options: Record<string, unknown>): string };
}).yaml;
const KNOWN = new Set(['when', 'card', 'status', 'booked', 'by', 'draftHash']);

/** `2026-12-18` or `2026-12-18T09:00` (local time) as a Date; null when it isn't one. */
export function parseWhen(input: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(input.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), h ? Number(h) : STEP_DEFAULT_HOUR, mi ? Number(mi) : 0, 0, 0);
  // new Date rolls 2026-02-31 over to March: refuse a date that isn't on the calendar.
  if (date.getFullYear() !== Number(y) || date.getMonth() !== Number(mo) - 1 || date.getDate() !== Number(d)) return null;
  if (h && (Number(h) > 23 || Number(mi) > 59)) return null;
  return date;
}

/** ISO 8601 with the local offset, to the minute (`2026-12-18T09:00:00+02:00`). */
export function localIso(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

/** "Friday 9:00", the words a reply and the Toolbox use. */
export function stepTimeWords(date: Date, now: Date): string {
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((startOfDay(date) - startOfDay(now)) / DAY);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${date.toLocaleDateString('en-GB', { weekday: 'long' })} ${time}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function slugOf(what: string): string {
  const slug = what.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return slug || 'step';
}

export function parseStep(roleId: string, id: string, text: string): RoleStep | null {
  let parsed: { data: Record<string, unknown>; content: string };
  try {
    parsed = safeMatter(text) as { data: Record<string, unknown>; content: string };
  } catch {
    return null;
  }
  const fm = parsed.data ?? {};
  const when = typeof fm.when === 'string' ? fm.when : fm.when instanceof Date ? localIso(fm.when) : '';
  if (!when || Number.isNaN(Date.parse(when))) return null;
  const status = STEP_STATUSES.includes(fm.status as StepStatus) ? (fm.status as StepStatus) : 'booked';
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fm)) if (!KNOWN.has(key)) extra[key] = value;
  const str = (v: unknown) => (typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : '');
  return {
    id,
    roleId,
    when,
    what: parsed.content.trim(),
    ...(typeof fm.card === 'string' && fm.card ? { card: fm.card } : {}),
    status,
    booked: str(fm.booked),
    by: str(fm.by),
    ...(typeof fm.draftHash === 'string' && fm.draftHash ? { draftHash: fm.draftHash } : {}),
    extra,
  };
}

export function serializeStep(step: RoleStep): string {
  const fm: Record<string, unknown> = {
    when: step.when,
    ...(step.card ? { card: step.card } : {}),
    status: step.status,
    booked: step.booked,
    by: step.by,
    ...(step.draftHash ? { draftHash: step.draftHash } : {}),
    ...step.extra,
  };
  const yaml = yamlEngine.stringify(fm, { lineWidth: -1 }).trimEnd();
  return `---\n${yaml}\n---\n\n${step.what.trim()}\n`;
}

function stepsDir(projectRoot: string, roleId: string): string {
  const dir = roleSubDir(projectRoot, roleId, 'steps');
  if (!dir) throw new StepError("This role's folder, or a folder inside it, is a link or a file, so Ritemark won't write steps there.");
  return dir;
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** A role's steps, every status, oldest `when` first. Links and unreadable files are skipped. */
export function listRoleSteps(projectRoot: string, roleId: string): RoleStep[] {
  if (!isRoleId(roleId)) return [];
  const dir = roleSubDir(projectRoot, roleId, 'steps');
  if (!dir || !lstatOrNull(dir)?.isDirectory()) return [];
  const steps: RoleStep[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue;
    const file = path.join(dir, name);
    if (!lstatOrNull(file)?.isFile()) continue;
    try {
      const step = parseStep(roleId, name.slice(0, -3), fs.readFileSync(file, 'utf8'));
      if (step) steps.push(step);
    } catch {
      /* unreadable: skipped */
    }
  }
  return steps.sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
}

/** Write a step (new or changed) atomically: a new temp file renamed into place, never through a link. */
export function saveStep(projectRoot: string, step: RoleStep): void {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(step.id)) throw new StepError('A step id is a date and a short name.');
  const dir = stepsDir(projectRoot, step.roleId);
  fs.mkdirSync(dir, { recursive: true });
  if (!roleSubDir(projectRoot, step.roleId, 'steps')) throw new StepError("This role's steps folder is a link, so Ritemark won't write there.");
  const file = path.join(dir, `${step.id}.md`);
  const current = lstatOrNull(file);
  if (current && !current.isFile()) throw new StepError("can't write this step file");
  const temp = path.join(dir, `.${step.id}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  try {
    writeNewFile(temp, serializeStep(step));
    renameWithRetry(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/**
 * The person's Drop in the Toolbox (spec R9.2): an open step is kept as a file, marked dropped, so it never runs.
 * False when there is no such open step.
 */
export function dropStep(projectRoot: string, roleId: string, stepId: string, now: Date = new Date()): boolean {
  const step = listRoleSteps(projectRoot, roleId).find((s) => s.id === stepId);
  if (!step || step.status !== 'booked' || step.extra.ran) return false;
  saveStep(projectRoot, { ...step, status: 'dropped', extra: { ...step.extra, dropped: localIso(now), note: 'dropped by you' } });
  return true;
}

export interface BookStepInput {
  roleId: string;
  when: string;
  what: string;
  card?: string;
  by: string;
}

/**
 * Book a step (spec R1). Throws a StepError whose message the AI can relay.
 * `cardExists` is the board's answer for `card`; absent means no board check.
 */
export function bookStep(
  projectRoot: string,
  input: BookStepInput,
  options: { now?: Date; cardExists?: (id: string) => boolean } = {},
): RoleStep {
  const now = options.now ?? new Date();
  const date = parseWhen(input.when);
  if (!date) throw new StepError('Give the time as a date (2026-12-18) or a date and time (2026-12-18T09:00).');
  if (date.getTime() <= now.getTime()) throw new StepError('That time has already passed. Book a time later than now.');
  if (date.getTime() - now.getTime() > STEP_MAX_DAYS_AHEAD * DAY) {
    throw new StepError(`A step can be booked at most ${STEP_MAX_DAYS_AHEAD} days ahead for now.`);
  }
  const what = input.what.replace(/\s+/g, ' ').trim();
  if (!what) throw new StepError('Say in one sentence what to do then.');
  if (what.length > STEP_WHAT_LIMIT) throw new StepError(`Keep it to one sentence, at most ${STEP_WHAT_LIMIT} characters.`);
  const card = input.card?.trim() || undefined;
  if (card && options.cardExists && !options.cardExists(card)) throw new StepError(`There is no card ${card} on the board.`);
  if (card) {
    const open = listRoleSteps(projectRoot, input.roleId).find((s) => s.card === card && s.status === 'booked');
    if (open) {
      throw new StepError(`This card already has a step booked for ${stepTimeWords(new Date(open.when), now)}; drop that one first.`);
    }
  }
  const day = localIso(date).slice(0, 10);
  const base = `${day}-${slugOf(what)}`;
  // Every name on disk is taken, parsable or not: a step the person hand-edited into a broken state is never overwritten.
  const dir = stepsDir(projectRoot, input.roleId);
  const taken = (name: string) => lstatOrNull(path.join(dir, `${name}.md`)) !== null;
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  const step: RoleStep = {
    id,
    roleId: input.roleId,
    when: localIso(date),
    what,
    ...(card ? { card } : {}),
    status: 'booked',
    booked: localIso(now),
    by: input.by,
    extra: {},
  };
  saveStep(projectRoot, step);
  return step;
}

/**
 * Spec R6: due steps that wait for the person, taken into the role's next turn with them. A step is taken when its
 * AI can't run on its own, or when it has been due for longer than `graceMs` without a woken run having started
 * (the folder runs steps only while the person is here, or the caps held it). Each is marked done here, so it is
 * taken once. Returns the lines the turn starts with.
 */
export function takeWaitingSteps(
  projectRoot: string,
  roleId: string,
  options: { now?: Date; canRunAlone: boolean; graceMs?: number },
): string[] {
  const now = options.now ?? new Date();
  const grace = options.graceMs ?? 120_000;
  const lines: string[] = [];
  for (const step of listRoleSteps(projectRoot, roleId)) {
    if (step.status !== 'booked' || step.extra.ran) continue;
    const dueFor = now.getTime() - Date.parse(step.when);
    if (dueFor < 0 || (options.canRunAlone && dueFor < grace)) continue;
    // Sprint 193: a wake another role's message booked is answered in this turn through the messages themselves.
    if (typeof step.extra.thread === 'string') {
      saveStep(projectRoot, { ...step, status: 'done', extra: { ...step.extra, ran: localIso(now), withPerson: true } });
      continue;
    }
    const day = new Date(step.when).toLocaleDateString('en-GB', { weekday: 'long' });
    lines.push(`This was due on ${day}: ${step.what.replace(/[.!?]+$/, '')}.`);
    saveStep(projectRoot, { ...step, status: 'done', extra: { ...step.extra, ran: localIso(now), withPerson: true } });
  }
  return lines;
}

/**
 * The sha256 of the draft Ritemark last wrote for a card: the newest `draftHash` on any role's step for it.
 * The draft belongs to the card, so a later step on the same card may update its own earlier draft.
 */
export function lastDraftHash(projectRoot: string, cardId: string): string | undefined {
  let best: { at: number; hash: string } | undefined;
  for (const entry of listRoles(projectRoot)) {
    if (!entry.ok) continue;
    for (const step of listRoleSteps(projectRoot, entry.role.id)) {
      if (step.card !== cardId || !step.draftHash) continue;
      const at = Date.parse(String(step.extra.ran ?? step.when));
      if (!best || at > best.at) best = { at, hash: step.draftHash };
    }
  }
  return best?.hash;
}
