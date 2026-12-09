/**
 * Sprint 186 R8: the team, as a document's comments see it: `@writer` sends a comment to Writer. The host sends the
 * list with `load` and again as `comment/roles` when a role changes. Module state, so the comment model (pure, no
 * React) and the rail read the same list.
 */
import { useSyncExternalStore } from 'react'

export interface CommentRole {
  id: string
  name: string
  face: string
  /** The AI it runs on: its own, or the AI the person last chose. */
  runtimeId: string
}

let roles: readonly CommentRole[] = []
const listeners = new Set<() => void>()

/** Take the host's list; anything that isn't a role entry is dropped. */
export function setCommentRoles(value: unknown): void {
  roles = Array.isArray(value)
    ? value.filter((r): r is CommentRole => Boolean(r) && typeof r.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(r.id)
        && typeof r.name === 'string' && typeof r.face === 'string' && typeof r.runtimeId === 'string')
    : []
  for (const listener of listeners) listener()
}

export function getCommentRoles(): readonly CommentRole[] {
  return roles
}

export function useCommentRoles(): readonly CommentRole[] {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    () => roles,
  )
}
