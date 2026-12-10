/**
 * Sprint 186 R8: the roles Give to lists before the AIs. Pure, so it is tested without React.
 *
 * A role runs on the AI it names, or on the board's AI when it names none. A role whose AI is not ready is listed,
 * switched off, with that AI's own short reason: Give to never moves it to another AI.
 */
import type { AgentId } from '../../../../src/agent/types'
import type { BoardRoleView, BoardRuntimeView, BoardSnapshot } from '../../../../src/taskBoard/protocol'

export interface GiveRoleRow {
  id: string
  name: string
  face: string
  /** The AI it runs on: its own, or the board's. */
  runtimeId: AgentId
  usable: boolean
  /** "on OpenCode", or the AI's reason it is not ready ("OpenCode · Sign in required"). */
  note: string
}

/** The short reason an AI cannot take work, for a menu row. */
export function unavailableWords(runtime: Pick<BoardRuntimeView, 'state'>): string {
  switch (runtime.state) {
    case 'needs-auth': return 'Sign in required'
    case 'auth-in-progress': return 'Signing in…'
    case 'needs-configuration': return 'Not set up'
    case 'not-installed': return 'Not installed'
    case 'checking': return 'Checking…'
    case 'disabled': return 'Turned off'
    default: return 'Unavailable'
  }
}

export function giveRoleRows(snapshot: Pick<BoardSnapshot, 'roles' | 'runtimes' | 'defaultRuntime'>): GiveRoleRow[] {
  return (snapshot.roles ?? []).map((role: BoardRoleView) => {
    const runtimeId = role.runtimeId ?? snapshot.defaultRuntime
    const runtime = snapshot.runtimes.find((r) => r.id === runtimeId)
    const label = runtime?.label ?? runtimeId
    const usable = Boolean(runtime?.usable)
    return {
      id: role.id,
      name: role.name,
      face: role.face,
      runtimeId,
      usable,
      note: usable ? `on ${label}` : runtime ? `${label} · ${unavailableWords(runtime)}` : `${label} · Unavailable`,
    }
  })
}

/** The role a card was given to, for its face and name; null when it has none or the role is gone. */
export function cardRole(card: { handoff?: { roleId?: string } | null }, snapshot: Pick<BoardSnapshot, 'roles'>): BoardRoleView | null {
  const id = card.handoff?.roleId
  if (!id) return null
  return snapshot.roles?.find((role) => role.id === id) ?? null
}
