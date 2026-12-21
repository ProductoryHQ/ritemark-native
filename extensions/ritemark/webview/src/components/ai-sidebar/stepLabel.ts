import { commandStep } from '../../../../src/runtime/commandStep';
import { splitFileName } from '../../../../src/decks/deckFileName';
import { documentStepKind, isDocumentReadTool, type ToolStep } from '../../../../src/runtime/toolStep';
import type { AgentProgress } from './types';
import { formatSeconds } from './activityState';

const names = {
  word: ['Word document', 'Word documents'],
  pdf: ['PDF', 'PDFs'],
  powerpoint: ['PowerPoint deck', 'PowerPoint decks'],
} as const;

type DocumentKind = keyof typeof names;
const icons = { word: 'file-doc', pdf: 'file-pdf', powerpoint: 'file-ppt' } as const;

function basename(path: string): string {
  return path.replace(/[/\\]+$/, '').split(/[/\\]/).pop()?.replace(/[\r\n\u2028\u2029]/g, ' ') ?? '';
}

function documentCounts(paths: Iterable<string>): string {
  const kinds = new Map<DocumentKind, number>();
  for (const path of paths) {
    const kind = documentStepKind(path);
    if (kind) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return [...kinds].map(([kind, count]) => `${count} ${names[kind][count === 1 ? 0 : 1]}`).join(', ');
}

/** Structured document steps and subagent/plan events have their own presentation. */
export function isHiddenToolActivity(activity: AgentProgress): boolean {
  return !activity.step && !isDocumentReadTool(activity.tool)
    && (activity.type === 'tool_use' || activity.type === 'subagent_progress')
    && /^(?:(?:ToolSearch|TodoWrite|Task|Agent|EnterPlanMode|ExitPlanMode)$|mcp__)/i.test(activity.tool ?? '');
}

function stepOf(activity: AgentProgress): Omit<ToolStep, 'id'> | undefined {
  if (activity.step) return activity.step;
  // Older transcripts did not persist the step payload.
  if (/^(?:Bash|shell|terminal|commandExecution)$/i.test(activity.tool ?? '')) {
    const shell: ToolStep = { id: '', kind: 'shell', command: activity.message, status: activity.type === 'done' ? 'completed' : undefined };
    return activity.tool === 'commandExecution' ? commandStep(shell) : shell;
  }
  if (activity.tool === 'Read' || isDocumentReadTool(activity.tool)) return { kind: 'read', path: activity.file };
  if (activity.tool === 'Glob' || activity.tool === 'LS') return { kind: 'folder', path: activity.file, command: activity.message };
}

/** The mark before a step's row. A declined step is finished, not running (#1230): a neutral dash, not the spinner. */
export function stepMark(status: ToolStep['status'], warning: boolean): 'warning' | 'check' | 'minus' | 'circle-notch' {
  if (warning) return 'warning';
  if (status === 'completed') return 'check';
  if (status === 'declined') return 'minus';
  return 'circle-notch';
}

/**
 * #1322: a file's path from the project folder ("drafts/chapter-2.md"), for a row's details. Outside the project, or
 * when the project folder isn't known, the file name only: never the path from the computer's root.
 */
export function projectPath(path: string | undefined, workspacePath?: string): string {
  const file = (path ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!file) return '';
  const absolute = /^(?:\/|[a-z]:\/)/i.test(file);
  const root = workspacePath?.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!absolute) {
    // Seen live: an agent's path with the root's leading slash dropped ("private/tmp/…/chapter-2.md").
    const bare = root?.replace(/^\//, '');
    if (bare && file.startsWith(bare + '/')) return file.slice(bare.length + 1);
    return file.split('/').includes('..') ? basename(file) : file;
  }
  if (root) {
    const windows = /^[a-z]:\//i.test(root);
    const inside = windows ? file.toLowerCase().startsWith(root.toLowerCase() + '/') : file.startsWith(root + '/');
    if (inside) return file.slice(root.length + 1);
  }
  return basename(file);
}

export function stepLabel(activity: AgentProgress, workspacePath?: string) {
  const step = stepOf(activity);
  if (!step) return;
  const { command, status } = step;
  const path = step.path?.trim() ? step.path : step.kind === 'read' || step.kind === 'edit' ? activity.file : undefined;
  const warning = status === 'failed';
  // #1230: the person said no at the approval card. A neutral row: no warning mark, no fix to try.
  const declined = status === 'declined';
  const reason = step.warning?.trim();
  const detail = [path, command].filter(Boolean).join('\n');
  if (step.kind === 'edit') {
    // #1322: a file change names only its file, as a read does ("Read chapter-2.md"): never the runtime's own words,
    // which can hold the whole path from the computer's root. A no is one plain sentence (the Experience lead):
    // "You said no to changing chapter-2.md".
    // The row's details show the path from the project folder ("drafts/chapter-2.md"), never the full disk path.
    // A move names only its destination folder (the Experience lead): "Moved old.md to archive".
    const destination = step.change === 'move' && step.to ? basename(step.to.replace(/[/\\]+[^/\\]*$/, '')) : '';
    const target = `${basename(path ?? '') || 'a file'}${destination ? ` to ${destination}` : ''}`;
    const verbs = { create: ['creating', 'Creating', 'Created', 'create'], delete: ['deleting', 'Deleting', 'Deleted', 'delete'],
      move: ['moving', 'Moving', 'Moved', 'move'], change: ['changing', 'Changing', 'Changed', 'change'] } as const;
    const [noun, running, done, verb] = verbs[step.change ?? 'change'];
    const label = declined ? `You said no to ${noun} ${target}`
      : warning ? `Couldn't ${verb} ${basename(path ?? '') || 'a file'}`
      : `${status === 'completed' ? done : running} ${target}`;
    // The details add only what the row doesn't say: a file in a subfolder ("drafts/chapter-2.md"), never its name again.
    const where = projectPath(path, workspacePath);
    return { label, detail: where && where !== basename(path ?? '') ? where : '', warning, icon: 'file-text' as const };
  }
  if (step.kind === 'shell') {
    const documents = activity.tool === 'Bash' && /\.(?:docx?|pdf|pptx?)(?=$|[\s"'\x60,;)\]])/i.test(command ?? '');
    if (declined) return { label: 'You said no · run a command', detail, warning, icon: 'terminal' as const };
    const label = warning ? "Couldn't run the command" : documents ? 'Reading documents' : status === 'completed' ? 'Ran a command' : 'Running a command';
    const note = reason || (command
      ? 'the command failed. Open step details to check the command'
      : 'the command failed. Try the request again');
    return {
      label: warning ? `${label} · ${note}` : label,
      detail, warning, icon: 'terminal' as const,
    };
  }
  if (step.kind === 'folder') {
    const folder = basename(path ?? '');
    const where = folder && folder !== '.' && folder !== '..' && !folder.includes(':') ? folder : 'the project folder';
    if (declined) return { label: `You said no · look in ${where}`, detail, warning, icon: 'folder-simple' as const };
    const counts = status === 'completed' && documentCounts(step.listing ?? []);
    const label = warning ? `Couldn't look in ${where}` : status === 'completed' ? `Looked in ${where}` : `Looking in ${where}`;
    const note = warning ? reason || 'check that the folder exists and you can open it' : undefined;
    return {
      label: note ? `${label} · ${note}` : counts ? `${label}: ${counts}` : label,
      detail, warning, icon: 'folder-simple' as const,
    };
  }
  const base = basename(path ?? '');
  const file = base === '.' || base === '..' || /^[a-z]:$/i.test(base) ? '' : base;
  const kind = documentStepKind(file);
  const name = (kind ? splitFileName(file).name : file) || 'document';
  if (declined) return { label: `You said no · read ${file || name}`, detail, warning, icon: kind ? icons[kind] : 'file-text' as const };
  const verb = warning ? "Couldn't open" : status === 'completed' ? 'Read' : 'Reading';
  const note = warning
    ? reason || (path ? 'check that the file exists and you can open it' : 'choose a file inside the project to try again')
    : step.units;
  return {
    label: `${verb} ${name}${note ? ` · ${note}` : ''}`,
    detail,
    warning,
    icon: kind ? icons[kind] : 'file-text' as const,
  };
}

export function updateStep(activities: AgentProgress[], incoming: AgentProgress): AgentProgress[] {
  if (isHiddenToolActivity(incoming)) return activities;
  const step = incoming.step;
  const index = step ? activities.findIndex((a) => a.step?.id === step.id) : -1;
  if (!step || index < 0) return [...activities, incoming];
  const previous = activities[index];
  if (previous.step?.status && !step.status) return activities;
  const next = [...activities];
  next[index] = {
    ...previous,
    step: {
      ...step,
      path: step.path ?? previous.step?.path ?? incoming.file,
      command: step.command ?? previous.step?.command,
    },
  };
  if (previous.step?.status === 'failed' && step.status === 'completed') {
    let end = index + 1;
    while (next[end]?.type === 'thinking') end++;
    next.splice(index + 1, end - index - 1);
  }
  return next;
}

export function isTurnLifecycleActivity(activity: AgentProgress): boolean {
  // Model notices have their own type. Codex also uses "done" for completed tool calls, which are still steps.
  return activity.type === 'init' || (activity.type === 'done' && !activity.tool && !activity.step);
}

function retryKey(activity: AgentProgress, workspacePath?: string): string | undefined {
  const { step } = activity;
  // #1322: file changes are not retried reads or listings; each one stays on the record.
  if (!step || step.kind === 'edit') return;
  if (step.kind === 'shell') return step.command ? JSON.stringify([step.kind, step.command]) : undefined;
  const target = step.path?.trim() || activity.file?.trim();
  if (target) {
    const path = target.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    const root = workspacePath?.replace(/\\/g, '/').replace(/\/+$/, '');
    const prefix = root === undefined ? undefined : root + '/';
    const inWorkspace = prefix && (/^[a-z]:\//i.test(prefix)
      ? path.toLowerCase().startsWith(prefix.toLowerCase())
      : path.startsWith(prefix));
    return JSON.stringify([step.kind, inWorkspace ? path.slice(prefix.length) : path]);
  }
}

function isRetryThought(activity?: AgentProgress): boolean {
  return activity?.type === 'thinking' && /\b(?:retry(?:ing)?|try again)\b/i.test(activity.message);
}

/** Remove superseded attempts from the turn's visible steps. */
export function visibleStepActivities(activities: AgentProgress[], workspacePath?: string, omitEmptyThinking = false): AgentProgress[] {
  const rows = activities.filter((activity) => {
    if (isTurnLifecycleActivity(activity) || isHiddenToolActivity(activity)) return false;
    if (!omitEmptyThinking || (activity.type !== 'thinking' && activity.tool !== 'agentMessage')) return true;
    return !/^(?:Thinking(?:\.{3}|…))?$/i.test(thinkingText(activity.message));
  });
  const superseded = new Set<number>();
  const outcomes = new Map<string, number>();
  let nextAction: AgentProgress | undefined;
  for (let index = rows.length - 1; index >= 0; index--) {
    const activity = rows[index];
    if (activity.type === 'thinking') {
      // Some runtimes omit a rejected tool call. Explicit parameter-retry
      // narration still belongs to the retry when the next document read ends.
      if (isRetryThought(activity) && /\bparameter\b/i.test(activity.message)
        && nextAction?.step?.kind === 'read' && nextAction.step.status) superseded.add(index);
      continue;
    }
    if (activity.type === 'notice') continue;
    const key = retryKey(activity, workspacePath);
    if (activity.step?.status === 'failed') {
      // A rejected read without a target can only be matched to the next
      // document call. Never use an unrelated success to hide a known refusal.
      const missingTargetRetry = !key && !activity.step.warning
        && isDocumentReadTool(activity.tool) && isDocumentReadTool(nextAction?.tool)
        && Boolean(nextAction?.step?.status);
      if ((key && outcomes.has(key)) || missingTargetRetry) {
        superseded.add(index);
        // Claude can announce a retry in the same message as an attempt that
        // is itself superseded. Preserve ordinary narration before a call.
        const previous = rows[index - 1];
        if (isRetryThought(previous)) superseded.add(index - 1);
        const retryIndex = key ? outcomes.get(key) : undefined;
        if (retryIndex !== undefined && isRetryThought(rows[retryIndex - 1])) {
          superseded.add(retryIndex - 1);
        }
        if (missingTargetRetry || (key && nextAction && retryKey(nextAction, workspacePath) === key)) {
          for (let next = index + 1; rows[next]?.type === 'thinking'; next++) superseded.add(next);
        }
      }
    }
    if (key && activity.step?.status) outcomes.set(key, index);
    nextAction = activity;
  }

  const visible: AgentProgress[] = [];
  const folders = new Map<string, number>();
  for (const [index, activity] of rows.entries()) {
    if (superseded.has(index)) continue;
    const { step } = activity;
    if (step?.kind !== 'folder' || step.status !== 'completed') {
      visible.push(activity);
      continue;
    }
    const folder = (step.path ?? '').replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\.\//, '');
    const key = folder === '.' ? '' : folder;
    const previous = folders.get(key);
    if (previous !== undefined && !visible[previous].step?.listing?.length) {
      visible[previous] = activity;
    } else if (previous === undefined || step.listing?.length) {
      folders.set(key, visible.length);
      visible.push(activity);
    }
  }
  return visible;
}

/** #1322: how many of these steps the person said no to at the approval card. */
export function declinedCount(activities: AgentProgress[]): number {
  return activities.filter((activity) => activity.step?.status === 'declined').length;
}

/**
 * #1322: the collapsed line of a turn's actions. A step the person said no to never counts as completed:
 * "1 action · you said no", or "2 actions completed · you said no to 1" when some ran.
 */
export function actionsSummary(actions: number, declined: number): string | undefined {
  const noun = (n: number) => `${n} action${n === 1 ? '' : 's'}`;
  const refused = Math.min(Math.max(declined, 0), actions);
  const done = actions - refused;
  if (!refused) return done > 0 ? `${noun(done)} completed` : undefined;
  return done > 0 ? `${noun(done)} completed · you said no to ${refused}` : `${noun(refused)} · you said no`;
}

/** #1322: a summary that names only what ran (a read count) still says the person said no to a step. */
export function withDeclined(summary: string | undefined, declined: number): string | undefined {
  return summary && declined > 0 ? `${summary} · you said no to ${declined}` : summary;
}

export function readSummary(activities: AgentProgress[], activeMs = 0): string | undefined {
  const paths = new Set<string>();
  for (const { step } of activities) {
    if (step?.kind === 'read' && step.status === 'completed' && step.path) {
      paths.add(step.path.replace(/\\/g, '/').replace(/^\.\//, ''));
    }
  }
  const counts = documentCounts(paths);
  if (counts) return `Read ${counts}${activeMs > 0 ? ` · ${formatSeconds(activeMs / 1000)}` : ''}`;
}

/** Strip formatting before shortening a Thinking preview, including a link cut by an older runtime. */
export function thinkingText(markdown: string): string {
  return markdown
    .replace(/!?\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]\((?:[^()\n]|\([^()\n]*\))*(?:\)|$)/g, (_link, label: string) => {
      let text: string;
      try {
        text = decodeURIComponent(label);
      } catch {
        text = label.replace(/%20/gi, ' ');
      }
      return documentStepKind(text) ? basename(text) : text;
    })
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(?<!\w)([*_])([^\n]+?)\1(?!\w)/g, '$2')
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, '')
    // Marks a preview's cut left without their pair (the host cuts Claude's at 150 characters and adds "..."):
    // a lone emphasis mark ("**Summary:** *cut..."), a link label cut before its "]" ("[Annual rep..."), and a
    // label whose target was cut off ("[Annual report]..."). The preview reads as plain words wherever the cut falls.
    .replace(/(^|\s)\*+(?=\S)/g, '$1')
    .replace(/(\S)\*+(?=\s|$|…|\.{3})/g, '$1')
    .replace(/\[([^\[\]\n]*)\](?=\s*(?:…|\.{3})?\s*$)/, '$1')
    .replace(/\[(?=[^\]\n]*$)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * #1322: the working line's words come from the last step that ran, never from one the person said no to:
 * "Working — Changed chapter-2.md", or plain "Working…" while nothing else has happened yet.
 */
export function workingHeadline(activities: AgentProgress[]): string {
  for (let index = activities.length - 1; index >= 0; index--) {
    if (activities[index].step?.status !== 'declined') return activityHeadline(activities[index]);
  }
  return '';
}

/**
 * #1322 follow-up (the Experience lead): a running turn's collapsed step row names the newest step that ran and
 * carries the no as the finished line does: "Changed chapter-2.md (1 action · you said no to 1)". If nothing ran yet,
 * the refused step's own sentence ("You said no to deleting old.md"), or "You said no to 2 actions" for more. A count never sits next to a step that didn't happen.
 */
export function runningLine(activities: AgentProgress[]): string {
  const count = activities.length;
  const newest = activityHeadline(activities[count - 1]);
  const declined = declinedCount(activities);
  if (!declined) return `${newest}${count > 1 ? ` (${count} actions)` : ''}`;
  const actions = activities.filter((activity) => activity.type !== 'error').length;
  const tally = actionsSummary(actions, declined)?.replace(' completed', '');
  const ran = workingHeadline(activities);
  if (ran) return `${ran}${tally ? ` (${tally})` : ''}`;
  // Nothing ran: one no reads as its own sentence; more read as one count (the Experience lead): "You said no to 2 actions".
  if (declined > 1) return `You said no to ${declined} actions`;
  return activityHeadline(activities.find((activity) => activity.step?.status === 'declined')) || newest;
}

export function activityHeadline(activity?: AgentProgress): string {
  if (!activity || isHiddenToolActivity(activity)) return '';
  return activity.type === 'thinking' ? thinkingText(activity.message) : stepLabel(activity)?.label ?? activity.message;
}
