/**
 * Sprint 186 (R2, R4, R7): make a role from a starter or blank, or edit one.
 * The fields are the role file's; Never says it is an instruction, not a
 * lock; Cancel is a text button on the left.
 */
import { memo, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { STARTERS } from '../../../../../src/roles/starters';
import { RUNTIME_LABELS } from '../../../../../src/runtime/availability';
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
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/input';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../ui/popover';
import { SegmentedControl } from '../../ui/segmented-control';
import { Switch } from '../../ui/switch';
import { Textarea } from '../../ui/textarea';
import { Tooltip } from '../../ui/tooltip';
import { useAISidebarStore } from '../store';
import { RoleRunsOnFields } from './RoleRunsOnFields';
import { FaceAvatar } from './FaceAvatar';
import { FACES } from './faces';
import {
  TAKES_MESSAGES_CHOICES,
  TAKES_MESSAGES_LABEL,
  takesMessagesLine,
  takesMessagesShown,
  takesMessagesWakeTip,
  toggleRoleSkill,
} from './teamModel';
import type { AgentId } from '../types';

export const NEVER_LINE = 'Ritemark tells the AI this; your approval setting still decides what runs.';

const FIELD = 'mt-1';
const LABEL = 'block text-[12px] font-medium text-[var(--r-ink-body)]';

/** Sprint 194 R8: the Writes first switch's two states (on is the default). */
export const WRITES_FIRST_ON = 'On: it writes to you when it has something you can act on, at most once a day.';
export const WRITES_FIRST_OFF = 'Only when I ask: what it drafts still waits for you, and its face shows it.';

/**
 * Sprint 193 Track B: Messages from other roles, under Writes first. `runtime` is the role's own AI; a role on the
 * chat's AI (none named) can't be told ahead, so its choices are all open.
 */
export function RoleTakesMessages({ name, value, runtime, canRunUnattended, onChange }: {
  name: string;
  value: RoleFieldsV1['takesMessages'];
  runtime: AgentId | undefined;
  canRunUnattended: boolean;
  onChange: (value: NonNullable<RoleFieldsV1['takesMessages']>) => void;
}) {
  const shown = takesMessagesShown(value, canRunUnattended);
  const tip = runtime && !canRunUnattended ? takesMessagesWakeTip(RUNTIME_LABELS[runtime] ?? runtime) : undefined;
  return (
    <div role="group" aria-labelledby="role-takes-messages" aria-describedby="role-takes-messages-help">
      <span id="role-takes-messages" className={LABEL}>{TAKES_MESSAGES_LABEL}</span>
      <SegmentedControl
        aria-label={TAKES_MESSAGES_LABEL}
        className="mt-1.5"
        value={shown}
        onValueChange={(next) => onChange(next as NonNullable<RoleFieldsV1['takesMessages']>)}
        options={TAKES_MESSAGES_CHOICES.map(({ value: choice, label }) => (
          choice === 'wake' && tip ? { value: choice, label, disabled: true, tip } : { value: choice, label }
        ))}
      />
      <p id="role-takes-messages-help" className="mt-1 text-[11px] text-[var(--r-ink-muted)]">{takesMessagesLine(name, shown)}</p>
    </div>
  );
}

const blank: RoleFieldsV1 = { name: '', face: 'aria', startsWithSkills: [], never: '', body: '' };

const RoleSkills = memo(function RoleSkills({ selected, onToggle, dialogRef }: {
  selected: string[];
  onToggle: (name: string) => void;
  dialogRef: RefObject<HTMLDivElement>;
}) {
  const skills = useAISidebarStore((s) => s.roleSkills);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Radix puts the picker above the chips when there is no room below and says so in data-side; whatever the picker
  // covers on that side is hidden while it is open, so nothing shows under its rounded corners (the Experience lead, Sprint 198).
  const [side, setSide] = useState<string | null>(null);
  const sideWatch = useRef<MutationObserver | null>(null);
  const pickerRef = useCallback((node: HTMLDivElement | null) => {
    sideWatch.current?.disconnect();
    sideWatch.current = null;
    if (!node) { setSide(null); return; }
    const read = () => setSide(node.getAttribute('data-side'));
    read();
    sideWatch.current = new MutationObserver(read);
    sideWatch.current.observe(node, { attributes: true, attributeFilter: ['data-side'] });
  }, []);
  const above = open && side === 'top';
  const available = useMemo(() => new Set(skills.map((skill) => skill.name)), [skills]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const query = search.trim().toLowerCase();
  const matches = useMemo(() => query ? skills.filter(({ name, description }) =>
    name.toLowerCase().includes(query) || description.toLowerCase().includes(query)) : skills, [query, skills]);

  return (
    <div role="group" aria-labelledby="role-skills" aria-describedby="role-skills-help">
      {/* Opened upward, the picker's bottom edge meets this label, and the "S" showed under its rounded corner. */}
      <span id="role-skills" className={`${LABEL}${above ? ' invisible' : ''}`}>Skills</span>
      <Popover open={open} onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}>
      {/* The popover takes the field's width, so it lines up with the form at every side bar width (RC3 screen check). */}
      <PopoverAnchor asChild>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {selected.map((name, index) => {
          const missing = !available.has(name);
          const label = <span className="truncate">{name}</span>;
          return (
            <span key={`${index}:${name}`} className={`inline-flex max-w-full items-center gap-0.5 rounded-full border border-[var(--r-hairline)] pl-2 pr-0.5 text-[11px] ${missing ? 'text-[var(--r-ink-muted)]' : 'text-[var(--r-ink-body)]'}`}>
              {missing ? <Tooltip asChild label="Not in this folder">{label}</Tooltip> : label}
              <Tooltip asChild label={`Remove ${name}`}>
                <Button type="button" variant="ghost" size="icon-2xs" className="size-5 rounded-full" aria-label={`Remove ${name}`} onClick={() => onToggle(name)}>×</Button>
              </Tooltip>
            </span>
          );
        })}
          <Tooltip asChild label="Choose from this folder's skills" suppressed={open}>
            <PopoverTrigger asChild>
              {/* Its text lines up with the column when it wraps (the Experience lead, RC3). No left padding rather than a
                  negative margin, so after a chip its box never covers that chip's × (the Agents team's review). */}
              <Button type="button" variant="ghost" size="compact" className="pl-0 pr-2.5 hover:bg-transparent hover:text-[var(--r-accent)]">+ Add skill</Button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent
            ref={pickerRef}
            portalContainer={dialogRef.current}
            aria-label="Choose from this folder's skills"
            align="start"
            collisionPadding={8}
            className="flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] flex-col gap-1 p-1.5"
          >
            {skills.length > 7 && (
              <Input aria-label="Search skills" placeholder="Search skills" value={search} onChange={(event) => setSearch(event.target.value)}
                className="shrink-0 border-[var(--r-hairline-strong)] bg-[var(--r-surface)] text-[var(--r-ink-body)] placeholder:text-[var(--r-ink-muted)] focus:ring-[var(--r-accent)]" />
            )}
            {skills.length === 0 ? (
              <p className="px-2 py-1 text-[12px] text-[var(--r-ink-muted)]">This folder has no skills yet.</p>
            ) : matches.length === 0 ? (
              <p className="px-2 py-1 text-[12px] text-[var(--r-ink-muted)]">No skills match.</p>
            ) : (
              <div className="min-h-0 overflow-y-auto overscroll-contain p-1" role="group" aria-label="Folder skills">
                {matches.map(({ name, description }, index) => (
                  <Tooltip key={`${index}:${name}`} asChild label={description || name}>
                    <Button type="button" variant="ghost" size="compact" role="checkbox" aria-checked={chosen.has(name)}
                      aria-label={name} onClick={() => onToggle(name)} className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left">
                      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded border border-[var(--r-hairline-strong)] text-[var(--r-accent)]">
                        {chosen.has(name) && <Icon name="check" size={12} className="size-3" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate">{name}</span>
                        {description && <span className="block truncate text-[11px] font-normal text-[var(--r-ink-muted)]">{description}</span>}
                      </span>
                    </Button>
                  </Tooltip>
                ))}
              </div>
            )}
          </PopoverContent>
      </div>
      </PopoverAnchor>
      </Popover>
      {/* The open picker covers this line, all but under its rounded corners, where the line's first letter showed
          through (the Experience lead, Sprint 198): it is hidden while the picker is open below the chips. */}
      <p id="role-skills-help" className={`mt-1 text-[11px] text-[var(--r-ink-muted)]${open && !above ? ' invisible' : ''}`}>It looks at these first. Every AI can still use all of the folder's skills.</p>
    </div>
  );
});

export function RoleSheet() {
  const sheet = useAISidebarStore((s) => s.roleSheet);
  const roles = useAISidebarStore((s) => s.teamRoles);
  const save = useAISidebarStore((s) => s.roleSave);
  const close = useAISidebarStore((s) => s.closeRoleSheet);
  const makeRole = useAISidebarStore((s) => s.makeRole);
  const saveRole = useAISidebarStore((s) => s.saveRole);
  const capabilities = useAISidebarStore((s) => s.runtimeCapabilities);
  const [fields, setFields] = useState<RoleFieldsV1>(blank);

  const dialogRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [previousSheet, setPreviousSheet] = useState<typeof sheet>(null);
  // Load the draft before the dialog's autofocus runs. Later role-list updates leave the draft alone.
  if (sheet !== previousSheet) setPreviousSheet(sheet);
  if (sheet && sheet !== previousSheet) {
    let next: RoleFieldsV1 = blank;
    if (sheet.mode === 'edit') {
      const role = roles.find((r) => r.id === sheet.roleId);
      if (role) next = { name: role.name, serves: role.serves, face: role.face, ...(role.runsOn ? { runsOn: role.runsOn } : {}), startsWithSkills: role.startsWithSkills, never: role.never, body: role.body, writesFirst: role.writesFirst !== false, ...(role.takesMessages ? { takesMessages: role.takesMessages } : {}) };
    } else if (sheet.starter) {
      const s = STARTERS[sheet.starter];
      next = { name: s.name, face: s.face, startsWithSkills: s.startsWithSkills, never: s.never, body: s.body };
    }
    setFields(next);
  }

  const set = <K extends keyof RoleFieldsV1>(key: K, value: RoleFieldsV1[K]) => setFields((f) => ({ ...f, [key]: value }));
  const toggleSkill = useCallback((name: string) => {
    setFields((f) => ({ ...f, startsWithSkills: toggleRoleSkill(f.startsWithSkills, name) }));
  }, []);
  const submit = () => {
    if (sheet?.mode === 'edit') saveRole(sheet.roleId, fields);
    else makeRole({ fields }, { open: true });
  };
  const editing = sheet?.mode === 'edit';
  const focusModel = editing && sheet.focus === 'model' && Boolean(fields.runsOn);
  const title = editing ? `Edit ${fields.name || 'role'}` : sheet?.starter ? `Make ${STARTERS[sheet.starter].name}` : 'Make a role';
  const action = editing ? 'Save' : `Make ${fields.name.trim() || 'role'}`;

  return (
    <Dialog open={sheet !== null} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        ref={dialogRef}
        className="max-w-[420px]"
        onOpenAutoFocus={focusModel ? (event) => {
          const model = modelRef.current;
          if (!model) return;
          event.preventDefault();
          // Show the destination even when the menu action was clicked.
          model.setAttribute('data-role-default-focus', '');
          model.addEventListener('blur', () => model.removeAttribute('data-role-default-focus'), { once: true });
          model.focus();
        } : (event) => {
          event.preventDefault();
          nameRef.current?.focus();
        }}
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
              <Input id="role-name" ref={nameRef} maxLength={80} value={fields.name} onChange={(e) => set('name', e.target.value)} className={FIELD} />
            </div>
            <div className="flex items-baseline gap-1 text-[12px] text-[var(--r-ink-body)]">
              <span>Gives it work and signs it</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-[var(--r-ink-strong)]">You</span>
            </div>
            <div>
              <label className={LABEL} htmlFor="role-body">Instructions</label>
              <Textarea id="role-body" rows={6} placeholder="What this role does and how, e.g. Check every number in the draft against its source and list what doesn't match." value={fields.body} onChange={(e) => set('body', e.target.value)} className={FIELD} />
            </div>
            <RoleSkills selected={fields.startsWithSkills} dialogRef={dialogRef} onToggle={toggleSkill} />
            <RoleRunsOnFields value={fields.runsOn} onChange={(value) => set('runsOn', value)} modelRef={modelRef} />
            <div>
              <label className={LABEL} htmlFor="role-never">Never</label>
              <Textarea id="role-never" rows={3} value={fields.never} onChange={(e) => set('never', e.target.value)} className={FIELD} />
              <p className="mt-1 text-[11px] text-[var(--r-ink-muted)]">{NEVER_LINE}</p>
            </div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <label className={LABEL} htmlFor="role-writes-first">Writes first</label>
                <p className="text-[11px] text-[var(--r-ink-muted)]">{fields.writesFirst === false ? WRITES_FIRST_OFF : WRITES_FIRST_ON}</p>
              </div>
              <Switch id="role-writes-first" checked={fields.writesFirst !== false} onCheckedChange={(on) => set('writesFirst', on)} />
            </div>
            <RoleTakesMessages
              name={fields.name}
              value={fields.takesMessages}
              runtime={fields.runsOn?.runtime}
              canRunUnattended={!fields.runsOn || capabilities[fields.runsOn.runtime]?.unattendedRun !== false}
              onChange={(value) => set('takesMessages', value)}
            />
          </DialogBody>
          <DialogFooter className={save?.error ? 'flex-wrap justify-between' : 'justify-between'}>
            {save?.error && <p role="alert" className="basis-full text-[12px] text-[var(--r-error)]">{save.error}</p>}
            <Tooltip label="Close without saving" side="top"><Button type="button" variant="ghost" size="sm" className={DIALOG_TEXT_CANCEL} onClick={close}>Cancel</Button></Tooltip>
            <DialogButton tip={editing ? 'Save the role file' : 'Write the role file to this folder'} type="submit" disabled={!fields.name.trim() || Boolean(save && !save.error)}>{action}</DialogButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
