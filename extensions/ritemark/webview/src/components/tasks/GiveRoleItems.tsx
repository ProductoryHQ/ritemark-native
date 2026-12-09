/**
 * Sprint 186 R8: Give to's team rows, shared by the split button and the card's ⋯ menu (review of #1260): the
 * Roles heading, one row per role with its face and AI (greyed with that AI's reason when it isn't ready), then
 * the "An AI, no role" heading above the AI rows the caller draws.
 */
import { FaceAvatar } from '../ai-sidebar/team/FaceAvatar'
import { cn } from '../../lib/utils'
import { DropdownMenuItem, DropdownMenuSeparator } from '../ui/dropdown-menu'
import type { GiveRoleRow } from './giveRoles'

const MENU_HEAD = 'px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--r-ink-muted)]'

export function GiveRoleItems({ roles, onPick, indent = false }: { roles: GiveRoleRow[]; onPick: (role: GiveRoleRow) => void; indent?: boolean }) {
  if (roles.length === 0) return null
  return (
    <>
      <div className={cn(MENU_HEAD, indent && 'pl-[30px]')}>Roles</div>
      {roles.map((role) => (
        <DropdownMenuItem key={`role-${role.id}`} disabled={!role.usable} onSelect={() => onPick(role)} className={cn('gap-2', indent && 'pl-[30px]')}>
          <FaceAvatar faceId={role.face} size={20} />
          <span className="flex min-w-0 flex-col">
            <span>{role.name}</span>
            <span className="text-[11px] text-[var(--r-ink-muted)]">{role.note}</span>
          </span>
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <div className={cn(MENU_HEAD, indent && 'pl-[30px]')}>An AI, no role</div>
    </>
  )
}
