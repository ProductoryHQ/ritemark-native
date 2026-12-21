import assert from 'node:assert/strict';
import { toolStepResult, type ToolStep } from '../../../../src/runtime/toolStep';
import { actionsSummary, declinedCount, readSummary, stepLabel, stepMark, thinkingText, updateStep, visibleStepActivities, withDeclined } from './stepLabel';
import type { AgentProgress } from './types';

function progress(step: ToolStep, tool = 'read_document'): AgentProgress {
  return { type: 'tool_use', message: '', tool, step, timestamp: 0 };
}

// S17: complete four reads, including parallel starts and reversed finishes.
const paths = ['branch manager, Riverside', 'customer service lead', 'head of operations', 'two tellers']
  .map((name) => `02 Interviews/Interview – ${name}.docx`);
let activities = paths.map((path, index) => progress({ id: String(index), kind: 'read', path }));
assert.equal(stepLabel(activities[2])?.label, 'Reading Interview – head of operations');
assert.equal(readSummary(activities, 18000), undefined);
for (const activity of [...activities].reverse()) {
  const step = activity.step!;
  const result = toolStepResult(step, [{ type: 'text', text: 'Interview.docx · Word · 12 blocks · whole text\n\nBody' }], false, true);
  activities = updateStep(activities, progress(result));
}
assert.equal(activities.length, 4);
assert.equal(stepLabel(activities[0])?.label, 'Read Interview – branch manager, Riverside');
assert.equal(stepLabel(activities[0])?.icon, 'file-doc');
assert.equal(readSummary(activities, 18000), 'Read 4 Word documents · 18s');
assert.equal(readSummary([...activities, activities[0]], 18000), 'Read 4 Word documents · 18s');

// S18: only the detail contains the command. Exercise native Claude reads too.
const command = 'textutil -convert txt "Reference/Annual report.docx" -stdout';
assert.deepEqual(stepLabel(progress({ id: 'shell', kind: 'shell', command }, 'Bash')), {
  label: 'Reading documents', detail: command, warning: false, icon: 'terminal',
});
assert.equal(stepLabel(progress({ id: 'shell', kind: 'shell', command: 'git status' }, 'Bash'))?.label, 'Running a command');
assert.deepEqual(stepLabel(progress({ id: 'native', kind: 'read', path: 'C:\\Reference\\Annual report.PDF', status: 'completed', units: '1 page' }, 'Read')), {
  label: 'Read Annual report · 1 page', detail: 'C:\\Reference\\Annual report.PDF', warning: false, icon: 'file-pdf',
});
assert.equal(stepLabel(progress({ id: 'deck', kind: 'read', path: 'Brief.pptx' }))?.icon, 'file-ppt');

// S19: a deliberate refusal stays a plain tool answer and becomes a warning step.
const request: ToolStep = { id: 'locked', kind: 'read', path: 'Reference/Contract 2025, signed.docx' };
const locked = toolStepResult(request, "Couldn't read Contract 2025, signed.docx: it has a password. Open it in Word.", false, true);
assert.equal(stepLabel(progress(locked))?.label, "Couldn't open Contract 2025, signed · it has a password");
assert.equal(stepLabel(progress(locked))?.warning, true);
assert.equal(readSummary([progress(locked)], 1000), undefined);

// S20: use the returned files, with folder paths and glob patterns kept in the detail.
for (const tool of ['Glob', 'LS']) {
  const folder = toolStepResult(
    { id: tool, kind: 'folder', path: '/project/Reference/', command: '**/*.docx' },
    '/project/Reference/One.docx\n/project/Reference/Two.docx\n/project/Reference/Three.docx\nimage.png',
    false,
  );
  const row = stepLabel(progress(folder, tool));
  assert.equal(row?.label, 'Looked in Reference: 3 Word documents');
  assert.equal(row?.detail, '/project/Reference/\n**/*.docx');
}

// A deck search can make an empty folder lookup before retrying with a wider glob.
const emptyLookup: ToolStep = { id: 'deck-search', kind: 'folder', command: '**/*.deck' };
const wideLookup: ToolStep = { id: 'wide-search', kind: 'folder', path: '.', command: '**/*' };
const empty = progress(toolStepResult(emptyLookup, 'No files found', false), 'Glob');
const counting = progress(wideLookup, 'Glob');
const counted = progress(toolStepResult(wideLookup, 'Brief.docx\nDecision briefing.pptx', false), 'Glob');
const lookups = updateStep(updateStep([empty], counting), counted);
assert.equal(lookups.length, 2);
assert.equal(updateStep(lookups, counting), lookups);
for (const rows of [lookups, [...lookups].reverse()]) {
  assert.deepEqual(visibleStepActivities(rows).map((row) => stepLabel(row)?.label),
    ['Looked in the project folder: 1 Word document, 1 PowerPoint deck']);
}
const elsewhere = progress(toolStepResult({ ...wideLookup, id: 'other', path: 'Reference' }, 'Report.pdf', false), 'Glob');
assert.equal(visibleStepActivities([...lookups, elsewhere]).length, 2);

const wordLookup: ToolStep = { id: 'words', kind: 'folder', command: '**/*.docx' };
const pdfLookup: ToolStep = { id: 'pdfs', kind: 'folder', command: '**/*.pdf' };
const words = progress(toolStepResult(wordLookup, 'Brief.docx\nMinutes.docx', false), 'Glob');
const pendingPdf = progress(pdfLookup, 'Glob');
const pdf = progress(toolStepResult(pdfLookup, 'Report.pdf', false), 'Glob');
const running = updateStep([words], pendingPdf);
assert.deepEqual(visibleStepActivities(running), [words, pendingPdf]);
assert.deepEqual(visibleStepActivities(updateStep(running, pdf)).map((row) => stepLabel(row)?.label),
  ['Looked in the project folder: 2 Word documents', 'Looked in the project folder: 1 PDF']);

for (const tool of ['ToolSearch', 'TodoWrite', 'Task', 'Agent', 'ExitPlanMode', 'EnterPlanMode', 'mcp__server__lookup']) {
  assert.equal(updateStep(activities, { type: 'tool_use', tool, message: `Using ${tool}`, timestamp: 0 }), activities);
}
assert.equal(stepLabel(progress(locked, 'mcp__ritemark_documents__read_document'))?.warning, true);

const proposal = '04 Drafts/Proposal phase 2 v3.docx';
const unnamedRead: ToolStep = { id: 'proposal', kind: 'read' };
const failedRead = progress(toolStepResult(unnamedRead, 'Tool input was rejected.', true, true));
assert.equal(stepLabel({ ...failedRead, file: proposal })?.label, "Couldn't open Proposal phase 2 v3 · check that the file exists and you can open it");
const started = { ...progress(unnamedRead), file: proposal };
assert.equal(stepLabel(updateStep([started], failedRead)[0])?.label, "Couldn't open Proposal phase 2 v3 · check that the file exists and you can open it");
const namedFailure = toolStepResult(unnamedRead, "Couldn't read Proposal phase 2 v3.docx. The file may be damaged.", true, true, 'damaged');
assert.equal(stepLabel(progress(namedFailure))?.label, "Couldn't open Proposal phase 2 v3 · the file may be damaged");

// Turn boundaries stay in the event stream, while completed tools stay in the steps.
const toolDone: AgentProgress = { type: 'done', tool: 'commandExecution', message: 'Done: commandExecution', timestamp: 1 };
for (const [starting, completed] of [
  ['Starting Claude (selected-model)', 'Completed in 18.0s'],
  ['Continuing (selected-model)', 'Completed in 18.0s'],
  ['Starting ChatGPT…', ''],
  ['Starting OpenCode…', ''],
]) {
  const init: AgentProgress = { type: 'init', message: starting, timestamp: 0 };
  const done: AgentProgress = { type: 'done', message: completed, timestamp: 2 };
  const recorded = updateStep([...updateStep([], init), ...activities, toolDone], done);
  const notice: AgentProgress = {
    type: 'notice', message: "Saved model isn't available right now — using default model.", timestamp: 0,
  };
  assert.deepEqual(visibleStepActivities([notice, ...recorded]), [notice, ...activities, toolDone]);
  assert.equal(recorded[0], init);
  assert.equal(recorded[recorded.length - 1], done);
  assert.equal(readSummary(visibleStepActivities(recorded), 18000), 'Read 4 Word documents · 18s');
}

const retryThought: AgentProgress = {
  type: 'thinking', message: "The tool needs a `path` parameter, so I'll load the schema and retry.", timestamp: 1,
};
const finalThought: AgentProgress = { type: 'thinking', message: 'The draft is readable.', timestamp: 2 };
for (const tool of ['mcp__ritemark_documents__read_document', 'ritemark_documents/read_document', 'read_document']) {
  const failure = { ...failedRead, tool };
  const retry = progress({ id: 'retry', kind: 'read', path: proposal, status: 'completed' }, tool);
  assert.deepEqual(visibleStepActivities([failure, retryThought, retry, finalThought]), [retry, finalThought]);
  assert.deepEqual(visibleStepActivities([{ ...failure, file: proposal }, retryThought, retry]), [retry]);
  assert.deepEqual(visibleStepActivities([{ ...failure, file: 'Elsewhere/Proposal phase 2 v3.docx' }, retry]), [
    { ...failure, file: 'Elsewhere/Proposal phase 2 v3.docx' }, retry,
  ]);
  assert.deepEqual(visibleStepActivities([progress(locked, tool), retry]), [progress(locked, tool), retry]);
  const stillFailed = progress(namedFailure, tool);
  assert.deepEqual(visibleStepActivities([failure, retryThought, stillFailed, finalThought]), [stillFailed, finalThought]);
  assert.deepEqual(updateStep([failure, retryThought], { ...retry, step: { ...retry.step!, id: unnamedRead.id } })
    .map((activity) => stepLabel(activity)?.label), ['Read Proposal phase 2 v3']);
  assert.equal(stepLabel(failure)?.label, "Couldn't open document · choose a file inside the project to try again");
}
assert.equal(thinkingText('**[Annual report 2025, branch section](Reference/Annual%20report.pdf#p=4)**'), 'Annual report 2025, branch section');
assert.equal(thinkingText('**[Annual report](Reference/Annual%20report%20…'), 'Annual report');
assert.equal(thinkingText('**[Branch visit form](Reference/form%20(scan).pdf)** is _unreadable_.'), 'Branch visit form is unreadable.');
assert.equal(thinkingText('The tool needs a `path` parameter.'), 'The tool needs a path parameter.');
assert.equal(thinkingText('[Reference/Annual%20report.pdf](Reference/Annual%20report.pdf)'), 'Annual report.pdf');
assert.equal(thinkingText('[Reference/%C3%9Clevaade%202025.pdf](x.pdf)'), 'Ülevaade 2025.pdf');
assert.equal(thinkingText('[Reference/%C3%20report.pdf](x.pdf)'), '%C3 report.pdf');
assert.equal(thinkingText('2025. aastal oli'), '2025. aastal oli');
assert.equal(thinkingText('[a [b] c](d.pdf)'), 'a [b] c');
// Live run of round 11: a preview cut inside an emphasis pair left a stray mark ("Summary:*…").
assert.equal(thinkingText('Findings draft v2.docx **Summary:*…'), 'Findings draft v2.docx Summary:…');
assert.equal(thinkingText('**Summary:** *the cost per visit is…'), 'Summary: the cost per visit is…');
assert.equal(thinkingText('Cost is 5*3 and a * b stays.'), 'Cost is 5*3 and a * b stays.');
// The host's cut ends with "..." (AgentRunner, 150 characters), wherever it falls.
assert.equal(thinkingText('Findings draft v2.docx **Summary:*...'), 'Findings draft v2.docx Summary:...');
assert.equal(thinkingText('Read [Annual report 2025, branch section](Reference/Annual%20re...'), 'Read Annual report 2025, branch section');
assert.equal(thinkingText('Read [Annual report 2025, bra...'), 'Read Annual report 2025, bra...');
assert.equal(thinkingText('Read [Annual report 2025]...'), 'Read Annual report 2025...');
assert.equal(thinkingText('The `path...'), 'The path...');
assert.equal(thinkingText('Keep [sic] in the middle of a sentence.'), 'Keep [sic] in the middle of a sentence.');

const draftsFolder = progress({ id: 'drafts', kind: 'folder', path: '04 Drafts', status: 'completed' }, 'Glob');
const liveRetryThought: AgentProgress = {
  type: 'thinking', message: "The parameter is path, so I'll retry with that.", timestamp: 1,
};
const findingsPath = '04 Drafts/Findings draft v2.docx';
const findings = progress({ id: 'findings', kind: 'read', path: findingsPath, status: 'completed' });
const absoluteFailure = progress({ id: 'native-failure', kind: 'read', path: `/project/${findingsPath}`, status: 'failed' }, 'Read');
// Replay the captured rows, with and without a separate failed-call event.
const proposalRead = progress({ id: 'proposal-read', kind: 'read', path: proposal, status: 'completed' });
const confidential = progress({ ...locked, path: '04 Drafts/Confidential appendix.docx' });
const briefing = progress({ id: 'briefing', kind: 'read', path: '04 Drafts/Decision briefing.pptx', status: 'completed', units: '6 slides' });
const closingThought: AgentProgress = {
  type: 'thinking', message: 'The 04 Drafts folder holds four documents. I could read three of them.', timestamp: 2,
};
const draftReads = [findings, proposalRead, confidential, briefing, closingThought];
assert.deepEqual(visibleStepActivities([draftsFolder, liveRetryThought, ...draftReads], '/project'), [
  draftsFolder, ...draftReads,
]);
assert.deepEqual(visibleStepActivities([draftsFolder, liveRetryThought, absoluteFailure, ...draftReads], '/project'), [
  draftsFolder, ...draftReads,
]);
assert.deepEqual(visibleStepActivities([absoluteFailure, draftsFolder, liveRetryThought, findings, finalThought], '/project'), [
  draftsFolder, findings, finalThought,
]);
assert.deepEqual(visibleStepActivities([absoluteFailure, findings], '/pro'), [absoluteFailure, findings]);
assert.deepEqual(visibleStepActivities([finalThought, absoluteFailure, findings], '/project'), [finalThought, findings]);
assert.equal(readSummary([findings], 7800), 'Read 1 Word document · 8s');
// ChatGPT's shell rows and its empty assistant-message placeholder.
for (const [command, label] of [
  ['rg --files', 'Looked in the project folder'],
  ["/bin/zsh -lc 'rg --files'", 'Looked in the project folder'],
  ['find Reference -maxdepth 2 -name "*.docx" -type f', 'Looked in Reference'],
  ['ls -R "01 Brief"', 'Looked in 01 Brief'],
  ['find Reference -type f', 'Looked in Reference'],
  ['cat "01 Brief/Engagement brief.docx"', 'Read Engagement brief'],
  ['rg --files > files.txt', 'Ran a command'],
  ['find Reference -type f -delete', 'Ran a command'],
  ['rg --pre converter pilot Reference', 'Ran a command'],
  ['rg --files && touch marker', 'Ran a command'],
  ['cat "./01 Brief/Engagement brief.docx"', 'Read Engagement brief'],
  ['cat ../Other.docx', 'Ran a command'],
  ['textutil -convert txt Reference/Annual.docx', 'Ran a command'],
]) {
  assert.equal(stepLabel({ type: 'done', tool: 'commandExecution', message: command, timestamp: 0 })?.label, label);
}
const emptyThought: AgentProgress = { type: 'thinking', message: 'Thinking...', timestamp: 0 };
const narration: AgentProgress = { ...emptyThought, message: 'I will check the appendix.' };
const assistantStart: AgentProgress = { ...emptyThought, type: 'tool_use', tool: 'agentMessage' };
assert.deepEqual(visibleStepActivities([emptyThought, narration, assistantStart], undefined, true), [narration]);

// #1322: a file change names only its file, as a read does; a no to it is one plain sentence; its start and end are one row.
{
  const edit = (status?: ToolStep['status'], change?: ToolStep['change'], path = '/ws/notes.md') =>
    progress({ id: 'p1', kind: 'edit', path, ...(status ? { status } : {}), ...(change ? { change } : {}) }, 'fileChange');
  assert.equal(stepLabel(edit())?.label, 'Changing notes.md');
  assert.equal(stepLabel(edit('completed'))?.label, 'Changed notes.md');
  assert.equal(stepLabel(edit('completed', 'create'))?.label, 'Created notes.md');
  assert.equal(stepLabel(edit('completed', 'delete'))?.label, 'Deleted notes.md');
  assert.equal(stepLabel(edit('completed', 'move'))?.label, 'Moved notes.md');
  assert.equal(stepLabel(edit('failed'))?.label, "Couldn't change notes.md");
  assert.equal(stepLabel(edit('declined'))?.label, 'You said no to changing notes.md');
  assert.equal(stepLabel(edit('declined'))?.warning, false);
  for (const [change, label] of [['create', 'You said no to creating notes.md'], ['delete', 'You said no to deleting notes.md'], ['move', 'You said no to moving notes.md']] as const) {
    assert.equal(stepLabel(edit('declined', change))?.label, label);
  }
  // The row never shows where the project sits on the computer (seen live: "private/tmp/…/chapter-2.md").
  const roots = ['/Users/jane/Projects/book', '/private/tmp/claude-501/edits1412', 'C:\\Users\\jane\\book', '/home/jane/book'];
  for (const root of roots) {
    const file = root.includes('\\') ? `${root}\\chapter-2.md` : `${root}/chapter-2.md`;
    for (const status of [undefined, 'completed', 'failed', 'declined'] as const) {
      for (const change of [undefined, 'create', 'delete', 'move'] as const) {
        const label = stepLabel(edit(status, change, file))?.label ?? '';
        assert.ok(label.endsWith('chapter-2.md'), label);
        assert.ok(!label.includes(root) && !/(?:^|\s)(?:[\\/]|Users[\\/]|private[\\/]|home[\\/]|[A-Z]:)/.test(label), `no path from the root: ${label}`);
      }
    }
  }
  // A move names its destination folder only; a failure names the file.
  const move = (status?: ToolStep['status']) => stepLabel(progress({ id: 'm1', kind: 'edit', change: 'move', path: '/Users/jane/book/old.md', to: '/Users/jane/book/archive/old.md', ...(status ? { status } : {}) }, 'fileChange'))?.label;
  assert.equal(move(), 'Moving old.md to archive');
  assert.equal(move('completed'), 'Moved old.md to archive');
  assert.equal(move('declined'), 'You said no to moving old.md to archive');
  assert.equal(move('failed'), "Couldn't move old.md");
  assert.equal(stepLabel(edit('failed', 'create'))?.label, "Couldn't create notes.md");
  assert.equal(stepLabel(edit('failed', 'delete'))?.label, "Couldn't delete notes.md");
  assert.equal(stepLabel(edit('completed', 'move'))?.label, 'Moved notes.md', 'a move without a known destination names the file only');
  // The details show the path from the project folder; outside it, the file name only. Never the root.
  const root = '/Users/jane/Projects/book';
  const detail = (path: string, workspace?: string) => stepLabel(edit('completed', undefined, path), workspace)?.detail;
  assert.equal(detail(`${root}/drafts/chapter-2.md`, root), 'drafts/chapter-2.md');
  assert.equal(detail(`${root}/drafts/chapter-2.md`, `${root}/`), 'drafts/chapter-2.md');
  assert.equal(detail(`${root}/chapter-2.md`, root), '', 'a file at the project top: the row already says its name');
  assert.equal(detail('/Users/jane/Elsewhere/chapter-2.md', root), '', 'outside the project: the name only, so no details');
  assert.equal(detail(`${root}/drafts/chapter-2.md`), '', 'no known project: the name only, so no details');
  assert.equal(detail(`${root}-old/chapter-2.md`, root), '', 'a sibling folder is not the project: the name only');
  assert.equal(detail('C:\\Users\\jane\\book\\drafts\\chapter-2.md', 'c:\\Users\\jane\\book'), 'drafts/chapter-2.md');
  assert.equal(detail('drafts/chapter-2.md', root), 'drafts/chapter-2.md', 'already from the project folder');
  assert.equal(detail('../secret/chapter-2.md', root), '');
  assert.equal(detail('Users/jane/Projects/book/drafts/chapter-2.md', root), 'drafts/chapter-2.md', 'the root without its leading slash, as seen live');
  const { projectPath } = await import('./stepLabel');
  assert.equal(projectPath(undefined, root), '');
  for (const workspace of [undefined, root, '/private/tmp/claude-501/edits1412']) {
    for (const file of ['/Users/jane/Projects/book/drafts/chapter-2.md', '/private/tmp/claude-501/edits1412/chapter-2.md', '/home/jane/chapter-2.md', 'C:\\Users\\jane\\chapter-2.md']) {
      for (const status of [undefined, 'completed', 'failed', 'declined'] as const) {
        const shown = stepLabel(edit(status, undefined, file), workspace)?.detail ?? '';
        assert.ok((shown === '' || shown.endsWith('chapter-2.md')) && shown !== 'chapter-2.md' && !(workspace && shown.includes(workspace)), shown);
        assert.ok(!/^(?:[\\/]|Users[\\/]|private[\\/]|home[\\/]|[A-Z]:)/i.test(shown), `no path from the root in the details: ${shown}`);
      }
    }
  }
  // A step without a path names the activity's file, and never more of it.
  assert.equal(stepLabel({ ...progress({ id: 'p1', kind: 'edit' }, 'edit'), file: '/Users/jane/book/chapter-2.md' })?.label, 'Changing chapter-2.md');
  const started = { ...edit(), type: 'tool_use' as const, message: '/private/tmp/edits1412/notes.md' };
  const merged = updateStep([started], { ...edit('declined'), type: 'done', message: 'Done: fileChange' });
  assert.equal(merged.length, 1, 'one row per change');
  assert.equal(merged[0].step?.status, 'declined');
  const failed = updateStep([started], { ...edit('failed'), message: '' });
  const again = updateStep(failed, { ...edit('completed'), step: { id: 'p2', kind: 'edit', path: '/ws/notes.md', status: 'completed' }, message: '' });
  assert.deepEqual(visibleStepActivities(again).map((a) => a.step?.id), ['p1', 'p2'], 'an edit is not hidden as a retried attempt');
}

// #1230: a call the person said no to reads as a no: no warning mark, no fix to try.
for (const [step, tool, label] of [
  [{ id: 'no-folder', kind: 'folder', path: 'CONTENT/articles', status: 'declined' }, 'Glob', 'You said no · look in articles'],
  [{ id: 'no-root', kind: 'folder', path: '.', status: 'declined' }, 'Glob', 'You said no · look in the project folder'],
  [{ id: 'no-shell', kind: 'shell', command: 'ls -la "CONTENT/articles"', status: 'declined' }, 'Bash', 'You said no · run a command'],
  [{ id: 'no-read', kind: 'read', path: 'Notes/notes.md', status: 'declined' }, 'Read', 'You said no · read notes.md'],
] as Array<[ToolStep, string, string]>) {
  const shown = stepLabel(progress(step, tool));
  assert.equal(shown?.label, label);
  assert.equal(shown?.warning, false, `${label} has no warning mark`);
}
assert.equal(stepMark('declined', false), 'minus', 'a declined row is finished: never the running mark');
assert.equal(stepMark('completed', false), 'check');
assert.equal(stepMark(undefined, false), 'circle-notch');
assert.equal(stepMark('failed', true), 'warning');
// The no stays on the record: a later run of the same listing shows next to it, the no isn't hidden as a retried failure.
{
  const no = progress({ id: 'ls-no', kind: 'folder', path: 'CONTENT/articles', status: 'declined' }, 'Glob');
  const again = progress({ id: 'ls-yes', kind: 'folder', path: 'CONTENT/articles', status: 'completed', listing: [] }, 'Glob');
  assert.deepEqual(visibleStepActivities([no, again]).map((a) => a.step?.id), ['ls-no', 'ls-yes']);
}
assert.equal(stepLabel(progress({ id: 'still-failed', kind: 'folder', path: 'Missing', status: 'failed' }, 'Glob'))?.label,
  "Couldn't look in Missing · check that the folder exists and you can open it");


// #1322: a step the person said no to is never counted as completed.
assert.equal(actionsSummary(1, 1), '1 action · you said no');
assert.equal(actionsSummary(2, 2), '2 actions · you said no');
assert.equal(actionsSummary(3, 1), '2 actions completed · you said no to 1');
assert.equal(actionsSummary(2, 0), '2 actions completed');
assert.equal(actionsSummary(1, 0), '1 action completed');
assert.equal(actionsSummary(0, 0), undefined);
assert.equal(declinedCount([
  progress({ id: 'n1', kind: 'folder', path: 'articles', status: 'declined' }, 'Glob'),
  progress({ id: 'y1', kind: 'shell', command: 'ls', status: 'completed' }, 'Bash'),
  progress({ id: 'f1', kind: 'read', path: 'a.md', status: 'failed' }, 'Read'),
]), 1);
assert.equal(withDeclined('Read 1 Word document · 8s', 1), 'Read 1 Word document · 8s · you said no to 1');
assert.equal(withDeclined('Read 1 Word document', 0), 'Read 1 Word document');
assert.equal(withDeclined(undefined, 1), undefined);

// #1322 follow-up: the working line never takes a refused step's words.
{
  const { workingHeadline } = await import('./stepLabel');
  const ran = progress({ id: 'w1', kind: 'edit', path: '/ws/chapter-2.md', status: 'completed' }, 'fileChange');
  const refused = progress({ id: 'w2', kind: 'edit', change: 'delete', path: '/ws/old.md', status: 'declined' }, 'fileChange');
  assert.equal(workingHeadline([ran, refused]), 'Changed chapter-2.md');
  assert.equal(workingHeadline([refused]), '', 'nothing ran yet: plain Working');
  assert.equal(workingHeadline([]), '');
  const shellNo = progress({ id: 'w3', kind: 'shell', command: 'ls', status: 'declined' }, 'Bash');
  assert.equal(workingHeadline([ran, refused, shellNo]), 'Changed chapter-2.md', 'every refused step is skipped');
}

// #1322 follow-up: a running turn's collapsed row names the newest step that ran and carries the no.
{
  const { runningLine } = await import('./stepLabel');
  const ran = progress({ id: 'r1', kind: 'edit', path: '/ws/chapter-2.md', status: 'completed' }, 'fileChange');
  const ran2 = progress({ id: 'r2', kind: 'edit', path: '/ws/notes.md', change: 'create', status: 'completed' }, 'fileChange');
  const refused = progress({ id: 'r3', kind: 'edit', change: 'delete', path: '/ws/old.md', status: 'declined' }, 'fileChange');
  const refused2 = progress({ id: 'r4', kind: 'edit', path: '/ws/a.md', status: 'declined' }, 'fileChange');
  assert.equal(runningLine([ran, refused]), 'Changed chapter-2.md (1 action · you said no to 1)', 'ran + refused');
  assert.equal(runningLine([refused]), 'You said no to deleting old.md', 'only refused');
  assert.equal(runningLine([refused2, refused]), 'You said no to 2 actions', 'only refused, two');
  assert.equal(runningLine([refused2, refused, { ...refused, step: { ...refused.step!, id: 'r5' } }]), 'You said no to 3 actions', 'only refused, three');
  assert.equal(runningLine([ran]), 'Changed chapter-2.md', 'only ran: unchanged');
  assert.equal(runningLine([ran, ran2]), 'Created notes.md (2 actions)', 'only ran: unchanged');
  assert.doesNotMatch(runningLine([ran, refused]), /\(2 actions\)/, 'a count never sits next to a step that did not happen');
}

console.log('stepLabel tests passed.');
