/**
 * Sprint 186 R3: what a turn run as a role adds. The role's file and notes are
 * read again every turn, so a hand edit applies at once; the text reaches the
 * AI once per runtime session (through the same channel as Ritemark's
 * capability context), and a new session starts when the text changed.
 */
import { createHash } from 'crypto';
import { buildRoleContext, readNotes, readRole } from './roleFiles';

export type RoleTurn =
  | {
    ok: true;
    roleId: string;
    name: string;
    /** Put after the capability context in the runtime's system text. */
    context: string;
    /** Short hash of `context`: part of the continuation fingerprint and the warm-session check. */
    contextHash: string;
    notesCount: number;
    notesTruncated: boolean;
    startsWithSkills: string[];
  }
  | { ok: false; roleId: string; reason: string };

export function roleTurnFor(workspacePath: string, roleId: string, signedDraftContext = ''): RoleTurn {
  const entry = readRole(workspacePath, roleId);
  if (!entry.ok) return { ok: false, roleId, reason: entry.reason };
  const notes = readNotes(workspacePath, roleId);
  const context = [buildRoleContext(entry.role, notes), signedDraftContext].filter(Boolean).join('\n\n');
  return {
    ok: true,
    roleId,
    name: entry.role.name,
    context,
    contextHash: createHash('sha256').update(context).digest('hex').slice(0, 16),
    notesCount: notes.count,
    notesTruncated: notes.truncated,
    startsWithSkills: entry.role.startsWithSkills,
  };
}

/** The system text for a turn: the capability context, then the role's. */
export function withRoleContext(capabilityContext: string, turn: RoleTurn | null): string {
  return turn?.ok ? `${capabilityContext}\n\n${turn.context}` : capabilityContext;
}

/**
 * Whether the warm runtime session must be released before this turn: it
 * started with another role text (or none). The first turn seen in this
 * window keeps the session.
 */
export function roleSessionIsStale(previousHash: string | undefined, turn: RoleTurn | null): boolean {
  const next = turn?.ok ? turn.contextHash : '';
  return previousHash !== undefined && previousHash !== next;
}
