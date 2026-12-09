/**
 * Sprint 186 (R6): Remove from team asks first; the role's folder goes to the
 * system trash, never a hard delete. Its chats stay in the history.
 */
import {
  Dialog,
  DialogBody,
  DialogButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/dialog';
import { useAISidebarStore } from '../store';

export function RemoveRoleDialog({ target, onClose }: { target: { id: string; name: string } | null; onClose: () => void }) {
  const removeRole = useAISidebarStore((s) => s.removeRole);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-[320px]">
        <DialogHeader><DialogTitle>Remove {target?.name} from the team?</DialogTitle></DialogHeader>
        <DialogBody className="min-w-0">
          <DialogDescription className="break-words">
            Its folder, <code className="text-[12px]">.agents/roles/{target?.id}</code>, with its instructions and notes, moves to the trash. Its conversations stay in your history.
          </DialogDescription>
        </DialogBody>
        <DialogFooter className="justify-between">
          <button type="button" onClick={onClose} className="rounded-md px-2 py-2 text-[13px] font-medium text-[var(--r-ink-muted)] outline-none hover:text-[var(--r-ink-strong)] focus-visible:ring-2 focus-visible:ring-[var(--r-accent)]">Cancel</button>
          <DialogButton type="button" variant="danger" onClick={() => { if (target) removeRole(target.id); onClose(); }}>Move to trash</DialogButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
