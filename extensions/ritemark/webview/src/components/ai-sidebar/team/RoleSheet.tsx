/**
 * Sprint 186 (R2, R4, R7): make a role from a starter or blank, or edit one.
 * The fields are the role file's; Never says it is an instruction, not a
 * lock; Cancel is a text button on the left.
 */
import { useRef, useState } from 'react';
import { STARTERS } from '../../../../../src/roles/starters';
import type { RoleFieldsV1 } from '../../../../../src/roles/teamTypes';
import {
  Dialog,
  DialogBody,
  DialogButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DIALOG_TEXT_CANCEL,
} from '../../ui/dialog';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { Textarea } from '../../ui/textarea';
import { Tooltip } from '../../ui/tooltip';
import { useAISidebarStore } from '../store';
import { RoleRunsOnFields } from './RoleRunsOnFields';
import { FaceAvatar } from './FaceAvatar';
import { FACES } from './faces';

export const NEVER_LINE = 'Ritemark tells the AI this; your approval setting still decides what runs.';

const FIELD = 'mt-1';
const LABEL = 'block text-[12px] font-medium text-[var(--r-ink-body)]';

const blank: RoleFieldsV1 = { name: '', serves: '', face: 'aria', startsWithSkills: [], never: '', body: '' };

export function RoleSheet() {
  const sheet = useAISidebarStore((s) => s.roleSheet);
  const roles = useAISidebarStore((s) => s.teamRoles);
  const save = useAISidebarStore((s) => s.roleSave);
  const close = useAISidebarStore((s) => s.closeRoleSheet);
  const makeRole = useAISidebarStore((s) => s.makeRole);
  const saveRole = useAISidebarStore((s) => s.saveRole);
  const [fields, setFields] = useState<RoleFieldsV1>(blank);
  const [skillsText, setSkillsText] = useState('');

  const modelRef = useRef<HTMLButtonElement>(null);
  const [previousSheet, setPreviousSheet] = useState<typeof sheet>(null);
  // Load the draft before the dialog's autofocus runs. Later role-list updates leave the draft alone.
  if (sheet !== previousSheet) setPreviousSheet(sheet);
  if (sheet && sheet !== previousSheet) {
    let next: RoleFieldsV1 = blank;
    if (sheet.mode === 'edit') {
      const role = roles.find((r) => r.id === sheet.roleId);
      if (role) next = { name: role.name, serves: role.serves, face: role.face, ...(role.runsOn ? { runsOn: role.runsOn } : {}), startsWithSkills: role.startsWithSkills, never: role.never, body: role.body };
    } else if (sheet.starter) {
      const s = STARTERS[sheet.starter];
      next = { name: s.name, serves: s.serves, face: s.face, startsWithSkills: s.startsWithSkills, never: s.never, body: s.body };
    }
    setFields(next);
    setSkillsText(next.startsWithSkills.join(', '));
  }

  const set = <K extends keyof RoleFieldsV1>(key: K, value: RoleFieldsV1[K]) => setFields((f) => ({ ...f, [key]: value }));
  const submit = () => {
    const out: RoleFieldsV1 = { ...fields, startsWithSkills: skillsText.split(',').map((s) => s.trim()).filter(Boolean) };
    if (sheet?.mode === 'edit') saveRole(sheet.roleId, out);
    else makeRole({ fields: out }, { open: true });
  };
  const editing = sheet?.mode === 'edit';
  const focusModel = editing && sheet.focus === 'model' && Boolean(fields.runsOn);
  const title = editing ? `Edit ${fields.name || 'role'}` : sheet?.starter ? `Make ${STARTERS[sheet.starter].name}` : 'Make a role';
  const action = editing ? 'Save' : `Make ${fields.name.trim() || 'role'}`;

  return (
    <Dialog open={sheet !== null} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        className="max-w-[420px]"
        onOpenAutoFocus={focusModel ? (event) => {
          const model = modelRef.current;
          if (!model) return;
          event.preventDefault();
          // Show the destination even when the menu action was clicked.
          model.setAttribute('data-role-default-focus', '');
          model.addEventListener('blur', () => model.removeAttribute('data-role-default-focus'), { once: true });
          model.focus();
        } : undefined}
      >
        <form className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); if (fields.name.trim() && !save) submit(); }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <DialogBody className="flex flex-col gap-3.5">
            <DialogDescription className="sr-only">The role's file in this folder: who it is and how it works.</DialogDescription>
            <div>
              <span className={LABEL}>Face</span>
              <div role="radiogroup" aria-label="Face" className="mt-1.5 flex flex-wrap gap-1.5">
                {FACES.map((face) => (
                  <Tooltip key={face.id} label={face.label} side="top" asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      role="radio"
                      aria-checked={fields.face === face.id}
                      aria-label={face.label}
                      onClick={() => set('face', face.id)}
                      className={`rounded-full p-0 ${fields.face === face.id ? 'ring-2 ring-[var(--r-accent)] ring-offset-2 ring-offset-[var(--r-surface)]' : 'opacity-80 hover:opacity-100'}`}
                    >
                      <FaceAvatar faceId={face.id} size={32} />
                    </Button>
                  </Tooltip>
                ))}
              </div>
            </div>
            <div>
              <label className={LABEL} htmlFor="role-name">Name</label>
              <Input id="role-name" autoFocus={!focusModel} maxLength={80} value={fields.name} onChange={(e) => set('name', e.target.value)} className={FIELD} />
            </div>
            <div>
              <label className={LABEL} htmlFor="role-serves">Serves</label>
              <Input id="role-serves" placeholder="A client or a purpose, e.g. Northwind, the Q1 proposal" value={fields.serves} onChange={(e) => set('serves', e.target.value)} className={FIELD} />
            </div>
            <RoleRunsOnFields value={fields.runsOn} onChange={(value) => set('runsOn', value)} modelRef={modelRef} />
            <div>
              <label className={LABEL} htmlFor="role-skills">Starts with skills</label>
              <Input id="role-skills" placeholder="Skill names, with commas" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} className={FIELD} />
              <p className="mt-1 text-[11px] text-[var(--r-ink-muted)]">It looks at these first. Every AI can still use all of the folder's skills.</p>
            </div>
            <div>
              <label className={LABEL} htmlFor="role-never">Never</label>
              <Textarea id="role-never" rows={2} value={fields.never} onChange={(e) => set('never', e.target.value)} className={FIELD} />
              <p className="mt-1 text-[11px] text-[var(--r-ink-muted)]">{NEVER_LINE}</p>
            </div>
            <div>
              <label className={LABEL} htmlFor="role-body">Instructions</label>
              <Textarea id="role-body" rows={6} value={fields.body} onChange={(e) => set('body', e.target.value)} className={FIELD} />
            </div>
            <div className="flex items-baseline justify-between gap-3 text-[12px]">
              <span className="text-[var(--r-ink-body)]">Gives it work and signs it</span>
              <span className="font-medium text-[var(--r-ink-strong)]">You</span>
            </div>
            {save?.error && <p role="alert" className="text-[12px] text-[var(--r-error)]">{save.error}</p>}
          </DialogBody>
          <DialogFooter className="justify-between">
            <Tooltip label="Close without saving" side="top"><Button type="button" variant="ghost" size="sm" className={DIALOG_TEXT_CANCEL} onClick={close}>Cancel</Button></Tooltip>
            <DialogButton tip={editing ? 'Save the role file' : 'Write the role file to this folder'} type="submit" disabled={!fields.name.trim() || Boolean(save && !save.error)}>{action}</DialogButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
