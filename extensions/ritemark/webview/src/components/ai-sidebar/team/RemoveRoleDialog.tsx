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
import { Button } from '../../ui/button';
import { Tooltip } from '../../ui/tooltip';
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
          <Tooltip label="Keep the role" side="top"><Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button></Tooltip>
          <Tooltip label="Move its folder to the system trash" side="top"><DialogButton type="button" variant="danger" onClick={() => { if (target) removeRole(target.id); onClose(); }}>Move to trash</DialogButton></Tooltip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
