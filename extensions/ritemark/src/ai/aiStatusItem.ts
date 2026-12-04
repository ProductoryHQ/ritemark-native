/**
 * The status bar's AI item (Sprint 144, P3): names the AI the next message goes to and what Ritemark knows about it,
 * live for Claude, ChatGPT and OpenCode. The words come from `aiStatusPolicy.ts`; this file only gathers the inputs
 * and draws them.
 *
 * Where the inputs come from, all on the host, so the item is right before the AI's sheet has ever been opened:
 * - the internet: `connectivity.ts` (`isOnline`, `connectivityChanged`, `hasInternetAnswered`); Offline is decided
 *   before any probe, and "ready" waits for the internet's first answer;
 * - which AI: the open chat's, as the sheet reports it (`conversation/active`), else `ritemark.ai.selectedAgent`;
 * - its state: the AI's readiness answer (`UnifiedViewProvider.readiness`, Sprint 181), taken as announced when it
 *   changes (the hub's one event: a sign-in's end, a sign-out, a key, a model list), and re-read when the open chat or
 *   the default AI changes;
 * - a sign-in that ended: the open chat's last turn on that AI failed on sign-in, as the sheet reports it, and whether
 *   it was the AI's API key refused (Sprint 181, #746).
 *
 * Sprint 156: the AI in question, when it is usable, is remembered as the AI last seen ready on this profile
 * (`guidanceStore.ts`, `ritemark.guidance.lastReadyAi`), so Home's card can lead with it when its sign-in lapses.
 *
 * Probing costs something (ChatGPT's probe starts its app server), so only the AI in question is probed, and results
 * are reused for 15 s. Only when that AI can't take a turn are the others probed, because "No AI yet" and
 * "Claude: sign in" differ by whether another AI can; the cheapest first (OpenCode reads its keys, Claude its CLI's
 * status, ChatGPT asks its app server), stopping at the first that can. The AI's sheet reads Claude's and ChatGPT's
 * status itself when it starts (`UnifiedViewProvider`'s hydration), and in a project window it starts with the window
 * (P5), so ChatGPT's app server runs either way.
 *
 * In 2.1 the item is its words only, in body ink, with one name, one hover and one click (the Experience lead,
 * experience 13, 3c0a2ae). A separate dot item sat 16 px from the words (VS Code's item padding), so it was dropped;
 * a dot may return in 2.2 only when one item can draw it 6 px from its words with one hover.
 */

import * as vscode from 'vscode';
import type { AgentId } from '../agent/types';
import { RUNTIME_ORDER, isAgentId } from '../runtime/registry';
import { RUNTIME_LABELS } from '../runtime/availability';
import type { Readiness } from '../runtime/readiness';
import type { ReadinessChange } from '../runtime/readinessHub';
import { noteLastReadyAi } from '../guidance/guidanceStore';
import { connectivityChanged, hasInternetAnswered, internetAnswered, isOnline, whenFirstConnectivityRound } from './connectivity';
import { describeAiStatus, type AiStatusView } from './aiStatusPolicy';

/** How dear each AI's readiness probe is (ChatGPT's starts its app server); a table, so a new runtime must be costed. */
const PROBE_COST: Record<AgentId, number> = { opencode: 0, 'claude-code': 1, codex: 2, gemini: 3 };
/** The order the other AIs are probed in, cheapest first. */
const BY_PROBE_COST: readonly AgentId[] = [...RUNTIME_ORDER].sort((a, b) => PROBE_COST[a] - PROBE_COST[b]);
const REUSE_MS = 15_000;
const DEBOUNCE_MS = 300;

export interface OpenChatReport {
  agentId: AgentId;
  /** The chat's last turn on that AI failed on sign-in. */
  signInEnded: boolean;
  /** Sprint 181 (#746): that failure was the AI's API key refused. */
  keyRefused?: boolean;
}

/**
 * Sprint 181 (#746): whose API key it is when an AI refuses one, and who holds it. Claude's key is in Ritemark's AI
 * Settings; ChatGPT's is Codex's own login. OpenCode's refusals name their provider on the chat's card and aren't
 * reported here (null). A table, so a new runtime must say.
 */
const KEY_OWNER: Record<AgentId, { company: string; heldBy: 'ritemark' | 'codex' } | null> = {
  'claude-code': { company: 'Anthropic', heldBy: 'ritemark' },
  codex: { company: 'OpenAI', heldBy: 'codex' },
  opencode: null,
  // Gemini signs in with Google; no key of its own
  gemini: null,
};

export interface AiStatusSources {
  /** Sprint 181: the AI's readiness answer, how it is connected included. */
  readiness(runtimeId: AgentId): Promise<Readiness>;
  /** Sprint 181: heard when any AI's answer changes, never for one that stayed the same. */
  onDidChangeReadiness(listener: (change: ReadinessChange) => void): vscode.Disposable;
  /** The chat open on the AI's sheet, as the sheet last reported it; null when it reported none. */
  openChat(): OpenChatReport | null;
  onDidChangeOpenChat(listener: () => void): vscode.Disposable;
  /** The internet, `connectivity.ts` by default; a test passes its own. */
  internet?: InternetSource;
}

export interface InternetSource {
  isOnline(): boolean;
  /** A probe round has succeeded at least once; before that, `isOnline()` is the starting guess. */
  hasAnswered(): boolean;
  /** The online verdict changed, or the internet answered for the first time. */
  onDidChange(listener: () => void): vscode.Disposable;
  /** The first probe round has ended, whatever it found. */
  whenFirstRound(): Promise<void>;
}

const CONNECTIVITY: InternetSource = {
  isOnline,
  hasAnswered: hasInternetAnswered,
  onDidChange: (listener) => {
    const changed = connectivityChanged.event(() => listener());
    const answered = internetAnswered.event(() => listener());
    return { dispose: () => { changed.dispose(); answered.dispose(); } };
  },
  whenFirstRound: whenFirstConnectivityRound,
};

function asAgentId(value: unknown): AgentId {
  return isAgentId(value) ? value : 'claude-code';
}

function defaultAgent(): AgentId {
  return asAgentId(vscode.workspace.getConfiguration('ritemark.ai').get<string>('selectedAgent'));
}

export function initAiStatusItem(context: vscode.ExtensionContext, sources: AiStatusSources): void {
  const internet = sources.internet ?? CONNECTIVITY;
  const words = vscode.window.createStatusBarItem('ritemark.aiStatus', vscode.StatusBarAlignment.Right, 100);
  words.name = 'Ritemark AI status';
  context.subscriptions.push(words);

  const cache = new Map<AgentId, { at: number; value: Readiness }>();
  // One probe at a time per AI, and a probe that an announced change overtook is not kept (its epoch moved on)
  const inFlight = new Map<AgentId, Promise<Readiness>>();
  const epoch = new Map<AgentId, number>();
  let generation = 0;
  let timer: NodeJS.Timeout | undefined;
  let started = false;

  async function availability(runtimeId: AgentId): Promise<Readiness> {
    const hit = cache.get(runtimeId);
    if (hit && Date.now() - hit.at < REUSE_MS) return hit.value;
    const running = inFlight.get(runtimeId);
    if (running) return running;
    const startedEpoch = epoch.get(runtimeId) ?? 0;
    const probe = sources.readiness(runtimeId)
      .then((value) => {
        if ((epoch.get(runtimeId) ?? 0) === startedEpoch) cache.set(runtimeId, { at: Date.now(), value });
        return value;
      })
      .finally(() => { if (inFlight.get(runtimeId) === probe) inFlight.delete(runtimeId); });
    inFlight.set(runtimeId, probe);
    return probe;
  }

  function draw(view: AiStatusView, target: AgentId): void {
    if (view.state === 'waiting') {
      words.hide(); // a signed-in AI before the internet has answered: claim nothing yet
      return;
    }
    words.text = view.text;
    const ready = view.state === 'ready';
    const signIn = view.state === 'no-ai' || view.state === 'sign-in' || view.state === 'sign-in-again';
    // A key Ritemark holds is fixed in AI Settings, the chat card's "Open AI Settings" place (#746); ChatGPT's key is
    // Codex's, so its item opens the AI column, where it can sign in with its account instead.
    const toKey = view.state === 'check-key' && KEY_OWNER[target]?.heldBy === 'ritemark';
    const action = ready ? `Start a new chat with ${RUNTIME_LABELS[target]}`
      : toKey ? 'Open AI Settings'
      : signIn || view.state === 'check-key' ? 'Open the AI column to sign in' : 'Open the AI column';
    words.tooltip = `${view.tooltip}\n${action}`;
    words.command = toKey
      ? { command: 'ritemark.aiSettings', title: action }
      : { command: 'ritemark.aiStatus.open', title: action, arguments: ready ? [target] : [] };
    words.accessibilityInformation = { label: view.text };
    words.show();
  }

  async function derive(): Promise<void> {
    const mine = ++generation;
    const chat = sources.openChat();
    const target = chat?.agentId ?? defaultAgent();
    const label = RUNTIME_LABELS[target];
    const base = {
      label,
      signInEnded: chat?.signInEnded === true,
      keyRefused: chat?.signInEnded === true && chat.keyRefused === true ? KEY_OWNER[target] : null,
      planRefused: false,
    };
    let view: AiStatusView;
    if (!internet.isOnline()) {
      view = describeAiStatus({ ...base, online: false, internetAnswered: internet.hasAnswered(), usable: false, anyUsable: false });
    } else {
      let usable = false;
      let onApiKey = false;
      try {
        const answer = await availability(target);
        usable = answer.usable;
        onApiKey = answer.how === 'api-key';
      } catch {
        usable = false;
      }
      // Only the AI in question, and only when it can take a turn: the others' probes say nothing about it. And
      // only while this is still the newest request (Codex P2 on #694): an older, slower answer for an AI that is no
      // longer the one in question must not overwrite what a newer request recorded.
      if (usable && mine === generation) void noteLastReadyAi(context.globalState, target);
      let anyUsable = usable;
      if (!usable) {
        for (const other of BY_PROBE_COST.filter((id) => id !== target)) {
          try {
            if ((await availability(other)).usable) { anyUsable = true; break; }
          } catch {
            // an AI that can't be probed doesn't count as ready
          }
        }
      }
      view = describeAiStatus({ ...base, online: true, internetAnswered: internet.hasAnswered(), usable, anyUsable, onApiKey });
    }
    if (mine !== generation) return; // a newer request has started; its answer wins
    draw(view, target);
  }

  function schedule(forget?: AgentId[]): void {
    for (const runtimeId of forget ?? []) {
      cache.delete(runtimeId);
      inFlight.delete(runtimeId);
      epoch.set(runtimeId, (epoch.get(runtimeId) ?? 0) + 1);
    }
    if (!started) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void derive();
    }, DEBOUNCE_MS);
  }

  context.subscriptions.push(
    // Sprint 181: an AI's answer changed (a sign-in's end, a sign-out, a key, a model list): it is the answer, so it is
    // kept as is, and any read still running from before it is not
    sources.onDidChangeReadiness(({ ai, readiness }) => {
      schedule([ai]);
      cache.set(ai, { at: Date.now(), value: readiness });
    }),
    internet.onDidChange(() => schedule()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('ritemark.ai.selectedAgent')) schedule();
    }),
    sources.onDidChangeOpenChat(() => schedule()),
    vscode.commands.registerCommand('ritemark.aiStatus.open', (agentId?: AgentId) =>
      vscode.commands.executeCommand('ritemark.showAIPanel', ...(agentId ? [agentId] : []))),
    { dispose: () => { if (timer) clearTimeout(timer); } },
  );

  // The first answer waits for the first connectivity round, so the item never starts on a guess.
  void internet.whenFirstRound().then(() => {
    started = true;
    void derive();
  });
}
