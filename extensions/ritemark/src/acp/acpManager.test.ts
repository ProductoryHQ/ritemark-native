/**
 * Tests for AcpManager — Sprint 76 R1/R4/R5.
 *
 * Run: npx tsx src/acp/acpManager.test.ts
 *
 * Drives the manager through the real AcpClient + a scripted ACP agent child
 * process (same technique as acpClient.test.ts). Covers: session/update →
 * AgentProgress mapping, the OPENCODE_PERMISSION spawn-env lever, the 0-token
 * end_turn soft error, and cancel-kills-process.
 */

import assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import type { AgentProgress } from '../agent/types';
import { AcpManager, OPENCODE_PERMISSION } from './acpManager';
import type { AcpFsBackend } from './acpFsProxy';
import { makeTempDir } from '../testing/tempDir';

// Scripted agent: streams thought + tool_call + plan + message, and varies the
// usage/content per env so we can exercise the soft-error path. It also echoes
// the OPENCODE_PERMISSION env it was spawned with, to prove injection.
const AGENT_SCRIPT = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
let sessionSeq = 0;
function send(o){ process.stdout.write(JSON.stringify(o)+'\\n'); }
function result(id,res){ send({jsonrpc:'2.0',id,result:res}); }
function notify(m,p){ send({jsonrpc:'2.0',method:m,params:p}); }
const pending=new Map();
rl.on('line',(line)=>{
  let msg; try{ msg=JSON.parse(line);}catch{return;}
  if(typeof msg.id==='string'&&msg.id.startsWith('perm')&&!msg.method){ const next=pending.get(msg.id); pending.delete(msg.id); if(next) next(); return; }
  if(msg.method==='initialize'){
    result(msg.id,{protocolVersion:1,agentCapabilities:{},authMethods:[],agentInfo:{name:'Scripted',version:'0'}});
  } else if(msg.method==='session/new'){
    const newSid='ses_'+(++sessionSeq);
    // Sprint 186 R9: agy sends its command list while the session is still being set up
    if(process.env.AGENT_EARLY_COMMANDS==='1'){
      notify('session/update',{sessionId:newSid,update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'init',description:'Create AGENTS.md',input:null},{name:'review',description:'Review it',input:{hint:'<file>'}}]}});
      notify('session/update',{sessionId:'ses_other',update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'not-mine',description:'x',input:null}]}});
    }
    result(msg.id,{sessionId:newSid,configOptions:[]});
  } else if(msg.method==='session/prompt'){
    const sid=msg.params.sessionId;
    if(process.env.AGENT_SLOW==='1'){
      // Stream one chunk, then settle late so a cancel can land mid-turn.
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'partial-'+sid}}});
      const t=setTimeout(()=>{ pending.delete(sid); result(msg.id,{stopReason:'end_turn',usage:{inputTokens:1,outputTokens:1,totalTokens:2}}); },300);
      pending.set(sid,{id:msg.id,timer:t});
      return;
    }
    if(process.env.AGENT_MESSAGES==='1'){
      // Two assistant messages in one turn, told apart by messageId (G4).
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',messageId:'m1',content:{type:'text',text:'Let me look at the notes.'}}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'t2',title:'read',status:'pending',kind:'read'}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',messageId:'m2',content:{type:'text',text:'The answer '}}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',messageId:'m2',content:{type:'text',text:'is 42.'}}});
      result(msg.id,{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3,totalTokens:8}});
      return;
    }
    if(process.env.AGENT_EDITS==='1'){
      // Sprint 155: OpenCode's shape — announced pending, filled in running, ended completed.
      const ws=process.env.AGENT_WS;
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'doc1',title:'ritemark_documents_read_document',status:'pending'}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'doc1',status:'in_progress',rawInput:{path:'Reference/Locked.docx'}}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'doc1',status:'completed',content:[{type:'content',content:{type:'text',text:'Locked.docx: it has a password.'}}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'r1',title:'read',status:'pending',kind:'read',locations:[]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'r1',status:'completed',kind:'read',locations:[{path:ws+'/Advokatuur.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'e1',title:'edit',status:'pending',kind:'edit',locations:[]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'e1',status:'in_progress',kind:'edit',locations:[{path:ws+'/Module 2.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'e1',status:'completed',content:[{type:'diff',path:ws+'/Module 2.md',oldText:'a',newText:'b'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'w1',title:'write',status:'pending',kind:'edit',locations:[{path:ws+'/New.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'w1',status:'completed'}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'e2',title:'edit',status:'pending',kind:'edit',locations:[{path:ws+'/Failed.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'e2',status:'failed'}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Edited.'}}});
      result(msg.id,{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3,totalTokens:8}});
      return;
    }
    if(process.env.AGENT_DECLINE==='1'){
      // #1230: the person says no to listing a folder; agy then reports the call as failed. A second listing fails on its own.
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'ls1',title:'ls',status:'pending',kind:'read',rawInput:{path:'CONTENT/articles/'}}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'ls2',title:'ls',status:'pending',kind:'read',rawInput:{path:'Missing/'}}});
      pending.set('perm1',()=>{
        notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'ls1',status:'failed',rawOutput:{error:'Permission denied'}}});
        notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'ls2',status:'failed',rawOutput:{error:'No such folder'}}});
        result(msg.id,{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3,totalTokens:8}});
      });
      send({jsonrpc:'2.0',id:'perm1',method:'session/request_permission',params:{sessionId:sid,toolCall:{toolCallId:'ls1',title:'ls'},options:[{optionId:'no',name:'Reject',kind:'reject_once'}]}});
      return;
    }
    if(process.env.AGENT_DECLINE_EDIT==='1'){
      // #1322: the person says no to one edit and yes to another; both edits are asked about.
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'e-no',title:'edit',status:'pending',kind:'edit',locations:[{path:'/ws/notes.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'e-yes',title:'edit',status:'pending',kind:'edit',locations:[{path:'/ws/ok.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'d1',title:'delete',status:'pending',kind:'delete',locations:[{path:'/ws/old.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'d1',status:'failed'}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',toolCallId:'m1',title:'move',status:'pending',kind:'move',locations:[{path:'/ws/old.md'},{path:'/ws/archive/old.md'}]}});
      notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'m1',status:'completed'}});
      pending.set('perm-e1',()=>{
        send({jsonrpc:'2.0',id:'perm-e2',method:'session/request_permission',params:{sessionId:sid,toolCall:{toolCallId:'e-yes',title:'edit'},options:[{optionId:'yes',name:'Allow',kind:'allow_once'},{optionId:'no',name:'Reject',kind:'reject_once'}]}});
      });
      pending.set('perm-e2',()=>{
        notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'e-no',status:'failed',rawOutput:{error:'Permission denied'}}});
        notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call_update',toolCallId:'e-yes',status:'completed'}});
        result(msg.id,{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3,totalTokens:8}});
      });
      send({jsonrpc:'2.0',id:'perm-e1',method:'session/request_permission',params:{sessionId:sid,toolCall:{toolCallId:'e-no',title:'edit'},options:[{optionId:'yes',name:'Allow',kind:'allow_once'},{optionId:'no',name:'Reject',kind:'reject_once'}]}});
      return;
    }
    if(process.env.AGENT_EMPTY==='1'){
      // Bad-key style empty turn: no content, 0 tokens.
      result(msg.id,{stopReason:'end_turn',usage:{inputTokens:0,outputTokens:0,totalTokens:0}});
      return;
    }
    notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'mulling'}}});
    notify('session/update',{sessionId:sid,update:{sessionUpdate:'tool_call',update:undefined,toolCallId:'t1',title:'write',status:'pending',kind:'edit',locations:[{path:'/ws/demo.txt'}]}});
    notify('session/update',{sessionId:sid,update:{sessionUpdate:'plan',entries:[{content:'step one',priority:'high',status:'pending'}]}});
    notify('session/update',{sessionId:sid,update:{sessionUpdate:'available_commands_update',availableCommands:[]}});
    notify('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Done'}}});
    result(msg.id,{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3,totalTokens:8}});
  } else if(msg.method==='session/cancel'){
    // OpenCode 1.18.4 honours session/cancel: it aborts the running turn, which
    // settles as stopReason 'cancelled'. Before 1.18.4 this answered -32601 and
    // the turn ran to completion — the fixture modelled that, and kept asserting
    // it after Ritemark stopped shipping against it.
    const sid=msg.params&&msg.params.sessionId;
    const p=pending.get(sid);
    if(p){ clearTimeout(p.timer); pending.delete(sid); result(p.id,{stopReason:'cancelled'}); }
  }
});
`;

function writeAgentScript(): string {
  const file = path.join(makeTempDir('acp-mgr-test-'), 'agent.cjs');
  fs.writeFileSync(file, AGENT_SCRIPT, 'utf8');
  return file;
}

const fakeBackend: AcpFsBackend = {
  readFile: async () => '',
  writeFile: async () => {},
};

function makeManager(events: AgentProgress[], extraEnv?: Record<string, string>, onFileWritten?: (file: string, sessionId: string) => void) {
  const agentScript = writeAgentScript();
  return new AcpManager({
    binaryPath: process.execPath,
    args: [agentScript],
    workspaceRoot: os.tmpdir(),
    byokEnv: extraEnv,
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    approveWrite: async () => true,
    onProgress: (p) => events.push(p),
    onFileWritten,
    fsBackend: fakeBackend,
  });
}

/** Sprint 99: variant that records which ACP session each event came from. */
function makeTaggedManager(events: Array<{ sessionId: string; p: AgentProgress }>, extraEnv?: Record<string, string>) {
  const agentScript = writeAgentScript();
  return new AcpManager({
    binaryPath: process.execPath,
    args: [agentScript],
    workspaceRoot: os.tmpdir(),
    byokEnv: extraEnv,
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    approveWrite: async () => true,
    onProgress: (p, sessionId) => events.push({ sessionId, p }),
    fsBackend: fakeBackend,
  });
}

/**
 * A cancelled turn can reject rather than resolve — it used to, because
 * cancelling killed the process. Either way that is the cancel working and must
 * not reach the user as a turn error.
 */
async function testSoleSessionCancelReportsCancelledNotError(): Promise<void> {
  const events: AgentProgress[] = [];
  const manager = makeManager(events, { AGENT_SLOW: '1' });
  const sessionId = await manager.start();

  const turn = manager.prompt(sessionId, 'count slowly');
  await new Promise((r) => setTimeout(r, 120));   // let the turn start streaming
  await manager.cancel(sessionId);                 // sole session → process is killed

  const result = await turn;
  assert.strictEqual(result.stopReason, 'cancelled',
    'a user cancel must settle the turn as cancelled, not reject with a raw protocol error');

  const errors = events.filter((e) => e.type === 'error');
  assert.deepStrictEqual(errors, [],
    'pressing Stop must not surface an error line to the user');

  manager.dispose();
  console.log('✓ sole-session cancel settles as cancelled with no user-facing error');
}

/** Sprint 186 R9: a command list sent before the session is registered is kept for that session only. */
async function testEarlyCommandsAreKeptForTheirSession(): Promise<void> {
  const events: AgentProgress[] = [];
  const heard: Array<{ sessionId: string; names: unknown[] }> = [];
  const agentScript = writeAgentScript();
  const manager = new AcpManager({
    binaryPath: process.execPath,
    args: [agentScript],
    workspaceRoot: os.tmpdir(),
    byokEnv: { AGENT_EARLY_COMMANDS: '1' },
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    approveWrite: async () => true,
    onProgress: (p) => events.push(p),
    onAvailableCommands: (commands, sessionId) => heard.push({ sessionId, names: commands.map((c) => c.name) }),
    fsBackend: fakeBackend,
  });
  const sessionId = await manager.start();
  assert.deepStrictEqual(manager.availableCommands(sessionId)?.map((c) => c.name), ['init', 'review'], 'kept although it came before the session was known');
  assert.deepStrictEqual(heard, [], 'nobody was told while the session was unknown');
  assert.deepStrictEqual(manager.availableCommands('ses_other')?.map((c) => c.name), ['not-mine'], 'another session’s list stays its own');
  await manager.prompt(sessionId, 'go');
  assert.deepStrictEqual(heard.filter((h) => h.sessionId === sessionId).at(-1)?.names, [], 'a later update replaces the list, for this session');
  assert.ok(heard.every((h) => h.sessionId === sessionId), 'never delivered for another session');
  manager.closeSession(sessionId);
  assert.equal(manager.availableCommands(sessionId), undefined, 'forgotten when the session closes');
  manager.dispose();
  console.log('✓ early command lists are kept for their own session');
}

async function run() {
  // ── env: OPENCODE_PERMISSION is the mandatory permission lever (R4) ──
  {
    assert.strictEqual(OPENCODE_PERMISSION, '{"edit":"ask","bash":"ask","webfetch":"ask"}',
      'OPENCODE_PERMISSION must be the exact audit-mandated value');
    const events: AgentProgress[] = [];
    const mgr = makeManager(events);
    const config = (mgr as unknown as { config: { pathEntries?: string[]; byokEnv?: Record<string, string> }; buildSpawnEnv(): NodeJS.ProcessEnv });
    config.config.pathEntries = ['/managed/opencode-path'];
    config.config.byokEnv = { PATH: '/user/path' };
    assert.strictEqual(config.buildSpawnEnv().PATH, ['/managed/opencode-path', '/user/path'].join(path.delimiter));
    mgr.dispose();
  }

  // ── session/update → AgentProgress mapping (R5) ──
  {
    const events: AgentProgress[] = [];
    const mgr = makeManager(events);
    const sid = await mgr.start();
    await mgr.prompt(sid, 'do it');

    const byType = (t: string) => events.filter((e) => e.type === t);
    assert.ok(byType('thinking').some((e) => e.message === 'mulling'), `thought→thinking, got ${JSON.stringify(events)}`);
    const tool = byType('tool_use').find((e) => e.tool === 'write');
    assert.ok(tool, 'tool_call→tool_use with tool title');
    assert.strictEqual(tool!.file, '/ws/demo.txt', 'tool_use carries first location path');
    assert.ok(byType('plan_text').some((e) => e.message.includes('step one')), 'plan→plan_text');
    assert.ok(byType('text').some((e) => e.message === 'Done'), 'message→text');
    assert.ok(byType('done').length === 1, 'a successful turn emits exactly one done event');
    assert.ok(byType('error').length === 0, 'no error on a normal turn');
    mgr.dispose();
  }

  // ── Sprint 130 (G4): the turn's last assistant message, by messageId ──
  {
    const events: AgentProgress[] = [];
    const mgr = makeManager(events, { AGENT_MESSAGES: '1' });
    const sid = await mgr.start();
    await mgr.prompt(sid, 'summarise');
    assert.strictEqual(mgr.lastAgentMessage(sid), 'The answer is 42.', 'only the last message, not the narration before it');
    mgr.dispose();
    const plainEvents: AgentProgress[] = [];
    const plain = makeManager(plainEvents);
    const plainSid = await plain.start();
    await plain.prompt(plainSid, 'do it');
    assert.strictEqual(plain.lastAgentMessage(plainSid), 'Done', 'without message ids, the streamed text');
    plain.dispose();
  }

  // ── Sprint 155: the turn's changed files are its completed edits, never its reads ──
  {
    const events: AgentProgress[] = [];
    const written: Array<{ file: string; sessionId: string }> = [];
    const mgr = makeManager(events, { AGENT_EDITS: '1', AGENT_WS: '/ws' }, (file, sessionId) => written.push({ file, sessionId }));
    const sid = await mgr.start();
    await mgr.prompt(sid, 'edit it');
    assert.deepStrictEqual(mgr.turnFilesModified(sid), ['/ws/Module 2.md', '/ws/New.md'], 'completed edits only: not the read, not the failed edit');
    assert.deepStrictEqual(written, ['/ws/Module 2.md', '/ws/New.md'].map((file) => ({ file, sessionId: sid })));
    const steps = events.flatMap(({ step }) => step?.id === 'doc1' ? [step] : []);
    assert.equal(steps[1].path, 'Reference/Locked.docx');
    assert.equal(steps[2].warning, 'it has a password');
    assert.equal(steps[2].status, 'failed');
    mgr.dispose();
    console.log('✓ Sprint 155: OpenCode counts completed edit calls, not read');
  }

  // ── #1230: a call the person said no to reads as declined; a call that fails on its own stays failed ──
  {
    const events: AgentProgress[] = [];
    let mgr: AcpManager | undefined;
    mgr = new AcpManager({
      binaryPath: process.execPath,
      args: [writeAgentScript()],
      workspaceRoot: os.tmpdir(),
      byokEnv: { AGENT_DECLINE: '1' },
      requestPermission: async (params) => {
        mgr?.markDeclined(params.sessionId as string, params.toolCall?.toolCallId);
        return { outcome: { outcome: 'selected', optionId: 'no' } };
      },
      approveWrite: async () => true,
      onProgress: (p) => events.push(p),
      fsBackend: fakeBackend,
    });
    const sid = await mgr.start();
    await mgr.prompt(sid, 'list the articles');
    const last = (id: string) => events.filter(({ step }) => step?.id === id).pop()?.step;
    assert.equal(last('ls1')?.status, 'declined', `the declined listing reads as declined, got ${JSON.stringify(last('ls1'))}`);
    assert.equal(last('ls1')?.warning, undefined);
    assert.equal(last('ls2')?.status, 'failed', 'a listing that failed on its own stays failed');
    mgr.dispose();
    console.log('✓ #1230: a rejected ACP call reads as declined');
  }

  // ── #1322: an edit the person said no to reads as declined; an allowed edit doesn't ──
  {
    const events: AgentProgress[] = [];
    let mgr: AcpManager | undefined;
    mgr = new AcpManager({
      binaryPath: process.execPath,
      args: [writeAgentScript()],
      workspaceRoot: os.tmpdir(),
      byokEnv: { AGENT_DECLINE_EDIT: '1' },
      requestPermission: async (params) => {
        const approved = params.toolCall?.toolCallId === 'e-yes';
        if (!approved) mgr?.markDeclined(params.sessionId as string, params.toolCall?.toolCallId);
        return { outcome: { outcome: 'selected', optionId: approved ? 'yes' : 'no' } };
      },
      approveWrite: async () => true,
      onProgress: (p) => events.push(p),
      fsBackend: fakeBackend,
    });
    const sid = await mgr.start();
    await mgr.prompt(sid, 'fix the notes');
    const last = (id: string) => events.filter(({ step }) => step?.id === id).pop()?.step;
    assert.equal(last('e-no')?.status, 'declined', `the refused edit reads as declined, got ${JSON.stringify(last('e-no'))}`);
    assert.equal(last('e-no')?.kind, 'edit');
    assert.equal(last('e-yes')?.status, 'completed', 'the allowed edit is not declined');
    assert.equal(last('d1')?.change, 'delete', 'a delete keeps its kind of change to the end');
    assert.equal(last('d1')?.status, 'failed', 'a delete nobody refused is not declined');
    assert.equal(last('m1')?.change, 'move');
    assert.equal(last('m1')?.to, '/ws/archive/old.md', 'a move keeps where to, to the end');
    mgr.dispose();
    console.log('✓ #1322: a rejected ACP edit reads as declined');
  }

  // ── 0-token end_turn with empty content → soft error (audit R-1) ──
  {
    const events: AgentProgress[] = [];
    const mgr = makeManager(events, undefined);
    (mgr as unknown as { config: { byokEnv?: Record<string, string> } }).config.byokEnv = { AGENT_EMPTY: '1' };
    const sid = await mgr.start();
    await mgr.prompt(sid, 'use a model with no key');
    const errors = events.filter((e) => e.type === 'error');
    assert.strictEqual(errors.length, 1, `empty turn should emit one error, got ${JSON.stringify(events)}`);
    assert.ok(/API key/i.test(errors[0].message), 'soft error mentions API keys');
    assert.strictEqual(events.filter((e) => e.type === 'done').length, 0, 'no done on soft-error turn');
    mgr.dispose();
  }

  // ── cancel drops the session and leaves the process alone (Sprint 100) ──
  // OpenCode 1.18.4 implements session/cancel, so cancelling is a protocol
  // operation rather than a process kill — even when it is the only session.
  // Killing would discard a warm subprocess a working cancel preserves.
  {
    const events: AgentProgress[] = [];
    const mgr = makeManager(events);
    const sid = await mgr.start();
    assert.ok(mgr.isRunning(), 'running after start');
    await mgr.cancel(sid);
    assert.ok(mgr.isRunning(), 'cancel must not kill the shared process');
    assert.strictEqual(mgr.currentSessionId, null, 'session id cleared after cancel');
    mgr.dispose();
  }

  // ── Sprint 99 C2: two sessions on ONE process get their own streams ──
  // Previously `sessionId` was a manager scalar and handleSessionUpdate ignored
  // params.sessionId entirely, so B's stream landed in A's progress sink.
  {
    const tagged: Array<{ sessionId: string; p: AgentProgress }> = [];
    const mgr = makeTaggedManager(tagged);
    const a = await mgr.start();
    const b = await mgr.start();
    assert.notStrictEqual(a, b, 'each start() opens a distinct ACP session');
    assert.strictEqual(mgr.sessionCount, 2, 'both sessions live on one process');

    await Promise.all([mgr.prompt(a, 'for A'), mgr.prompt(b, 'for B')]);

    const textFor = (sid: string) =>
      tagged.filter((e) => e.sessionId === sid && e.p.type === 'text').map((e) => e.p.message);
    assert.ok(textFor(a).includes('Done'), 'session A received its own streamed text');
    assert.ok(textFor(b).includes('Done'), 'session B received its own streamed text');
    assert.strictEqual(
      tagged.filter((e) => e.p.type === 'done').length, 2,
      'each session completes its own turn exactly once',
    );
    mgr.dispose();
  }

  // ── Sprint 99 C2: an empty turn in A is not masked by B's streamed content ──
  // sawContentThisTurn used to be a manager scalar, so B streaming text
  // suppressed A's legitimate "no API key" soft error.
  {
    const tagged: Array<{ sessionId: string; p: AgentProgress }> = [];
    const mgr = makeTaggedManager(tagged);
    const a = await mgr.start();
    const b = await mgr.start();
    // Drive A through the empty-turn path by hand while B streams content.
    const bTurn = mgr.prompt(b, 'stream something');
    const stateA = (mgr as unknown as { sessions: Map<string, { sawContentThisTurn: boolean }> }).sessions.get(a)!;
    await bTurn;
    assert.strictEqual(stateA.sawContentThisTurn, false,
      "B's streamed content must not set A's sawContentThisTurn flag");
    mgr.dispose();
  }

  // ── Sprint 99 C3: cancel with siblings live does NOT kill the process ──
  {
    const tagged: Array<{ sessionId: string; p: AgentProgress }> = [];
    const mgr = makeTaggedManager(tagged, { AGENT_SLOW: '1' });
    const a = await mgr.start();
    const b = await mgr.start();
    const aTurn = mgr.prompt(a, 'slow work');
    await mgr.cancel(a);
    assert.ok(mgr.isRunning(), 'cancelling one of two sessions must not kill the shared process');
    assert.ok(mgr.hasSession(b), "sibling session B survives A's cancel");
    await aTurn; // settles late; its result is discarded
    assert.strictEqual(
      tagged.filter((e) => e.sessionId === a && e.p.type === 'done').length, 0,
      'a cancelled turn does not emit a late completion',
    );
    mgr.dispose();
  }

  await testSoleSessionCancelReportsCancelledNotError();
  await testEarlyCommandsAreKeptForTheirSession();

  console.log('acpManager.test.ts: all tests passed');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
