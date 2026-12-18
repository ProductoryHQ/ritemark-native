/**
 * The welcome (Sprint 133): one calm sheet in a window with no folder that
 * asks which AI the person uses, signs them in with that provider's own
 * sign-in, asks where their work is and lands them on the project with the AI
 * ready beside it. Someone updating from Ritemark 1 sees a shorter sheet once;
 * a finished profile's window with no folder gets "Where do you want to start?".
 *
 * Composition only: the rules live in the pure modules beside this one
 * (`welcomeState`, `updateDetection`, `landing`, `newProject`,
 * `sampleProject`, `recentProjects`), each unit tested. Every provider check
 * and sign-in goes through the code that answers today (E2):
 * `UnifiedViewProvider.runtimeAvailability`, `beginClaudeLogin` and the AI
 * sheet's Codex runtime.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { RuntimeAvailability } from '../runtime/availability';
import { availabilityOf, readinessOfFailedRead, type Readiness } from '../runtime/readiness';
import type { ReadinessChange } from '../runtime/readinessHub';
import type { AgentId } from '../agent/types';
import type { CodexSidebarStatus } from '../codex/CodexRuntime';
import { beginClaudeLogin, cancelClaudeLogin } from '../agent/claudeLogin';
import { getAgentEnvironmentStatus, getSetupStatus } from '../agent/setup';
import { emitClaudeStatusInvalidated } from '../agent/claudeStatusEvents';
import { waitForCodexSignIn, type CodexSignInWait, type LoginPollEnd } from '../codex/codexStatusEvents';
import { connectivityChanged, isOnline } from '../ai/connectivity';
import { isEnabled } from '../features';
import { runProcess } from '../utils/runProcess';
import {
  ANSWER_KEY,
  LEGACY_NOTICE_KEY,
  dropHeldWelcomeEvents,
  setUsageData,
  trackEvent,
  trackWelcomeEvent,
  usageDataState,
} from '../analytics/posthog';
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL, readOneXAnswer, type RecordedAnswer } from '../analytics/consent';
import type { WelcomeSkipHow } from '../analytics/events';
import {
  WELCOME_FINISHED_KEY,
  WELCOME_KIND_KEY,
  UPDATED_FROM_1X_KEY,
  classifyProfile,
  opensAtStart,
  welcomeKind,
  type ProfileKind,
} from './updateDetection';
import { LANDING_KEY, decideLanding, isLandingRecord, landingPlaceholder, whyNoLanding, type LandingRecord, type ProjectSource } from './landing';
import { createProjectFolder, defaultProjectsParent, documentsFolder, parseRegQueryPersonal, placeLine } from './newProject';
import { SAMPLE_PROJECT_SOURCE, copySampleProject } from './sampleProject';
import { projectRows, type ProjectRow } from './recentProjects';
import {
  CHECK_TIMEOUT_MS,
  PROVIDER_ORDER,
  afterProviderReady,
  afterSkip,
  aiFoundReady,
  initialMemory,
  providerView,
  providerOfRuntime,
  runtimeOfProvider,
  selectedAgentOnLeave,
  type ProviderMemory,
  usageAnswerOnLeave,
  usageSwitchOn,
} from './welcomeState';
import { folderGone, FOLDER_OPEN_FAILED } from './words';
import { pickerFolder } from '../utils/dialogDefaults';
import {
  decodeWelcomeRequest,
  WELCOME_KEY_NAMES,
  type AccountProviderId,
  type MissingTool,
  type WelcomeKeyName,
  type WelcomeKind,
  type WelcomeMessage,
  type WelcomeProviderId,
  type WelcomeRequest,
  type WelcomeState,
} from './protocol';
import { WELCOME_VIEW_TYPE, welcomeHtml } from './welcomePanel';
import { noteLastReadyAi } from '../guidance/guidanceStore';
import { HOME_PLACE_ID } from '../frameIdentifiers';
import { isShellPageSignal } from '../shellPageSignals';

/** The workbench draws the welcome alone while this is true (patch 018, `ritemarkWelcomeAlone.ts`). */
export const WELCOME_ALONE_CONTEXT_KEY = 'ritemark.welcomeAlone';

/**
 * The AI new chats start with (`ritemark.ai.selectedAgent`), saved as the welcome's choice saves it (Sprint 143, #551,
 * R2), so the status bar names it. Sprint 156: a sign-in from Home's card saves it the same way (the Experience lead,
 * answer 8); a chat that is open keeps its AI.
 */
export async function saveAiForNewChats(agent: AgentId): Promise<void> {
  try {
    await vscode.workspace.getConfiguration('ritemark.ai').update('selectedAgent', agent, vscode.ConfigurationTarget.Global);
  } catch (error) {
    console.warn('[ritemark] Could not save the AI for new chats:', error);
  }
}

/** How a ready AI is connected, in the welcome's terms (Sprint 181, #746). OpenCode always runs on keys. */
export function methodOf(id: WelcomeProviderId, answer: Readiness): 'account' | 'api_key' {
  if (id === 'opencode' || answer.how === 'api-key') return 'api_key';
  return 'account';
}

/** The AI sheet's host, as far as the welcome needs it. */
export interface WelcomeAiSheet {
  /** Sprint 181: the AI's readiness answer, how it is connected included. Never rejects. */
  readiness(runtimeId: AgentId): Promise<Readiness>;
  /** Sprint 181: heard when any AI's answer changes, never for one that stayed the same. */
  onDidChangeReadiness(listener: (change: ReadinessChange) => void): vscode.Disposable;
  startCodexSignIn(onStatus: (state: CodexSidebarStatus['state']) => void, onEnd?: (end: LoginPollEnd) => void): Promise<string | null>;
  stopCodexSignIn(): Promise<void>;
  /** Whether ChatGPT's sign-in works as a turn will use it, beyond what auth.json says. */
  verifyCodexSignIn(): Promise<boolean>;
  openLandingChat(runtimeId: AgentId, placeholder: string): Promise<void>;
}

/**
 * Sprint 134: the project list the welcome's sheets read (R2, S54), once its
 * first fill has run, and Home, where the landing arrives (R10).
 */
export interface WelcomeProjects {
  ready: Promise<void>;
  entries(): Promise<{ folderUri: string; lastOpenedAt: string; missingSince?: string }[]>;
  revealHome(): Promise<void>;
}

// ── Before anything else in activate() ──────────────────────────────────────

/**
 * Decide, once per profile, whether this is someone new or someone updating
 * from Ritemark 1, and carry over Ritemark 1's usage-data answer (R7, R10).
 * Runs before the activation keys are confirmed and before analytics starts.
 */
export function prepareWelcome(context: vscode.ExtensionContext): ProfileKind {
  const state = context.globalState;
  const { kind, store } = classifyProfile({
    storedKind: state.get(WELCOME_KIND_KEY),
    lastConfirmedVersion: state.get<string>('ritemark.activation.lastConfirmedVersion', ''),
    hasAnonymousId: typeof state.get('ritemark.analytics.anonymousId') === 'string',
    hasSeenNotice: state.get(LEGACY_NOTICE_KEY) === true,
  });
  if (store) {
    void state.update(WELCOME_KIND_KEY, kind);
    if (kind === 'update') carryOverRitemark1Answer(context);
  }
  return kind;
}

function carryOverRitemark1Answer(context: vscode.ExtensionContext): void {
  const setting = vscode.workspace.getConfiguration('ritemark').inspect<boolean>('analytics.enabled')?.globalValue;
  const { answer, carryOver } = readOneXAnswer(
    typeof setting === 'boolean' ? setting : undefined,
    context.globalState.get<boolean>(LEGACY_NOTICE_KEY),
  );
  if (answer === 'unknown') return;
  const recorded: RecordedAnswer = { answer, from: '1.x', at: new Date().toISOString() };
  void context.globalState.update(ANSWER_KEY, recorded);
  if (carryOver) {
    // An OK on Ritemark 1's notice (or a notice closed without Opt Out) is the yes (Jarmo, 18 October).
    void vscode.workspace.getConfiguration('ritemark').update('analytics.enabled', true, vscode.ConfigurationTarget.Global);
  }
}

// ── The host ─────────────────────────────────────────────────────────────────

export function registerWelcome(context: vscode.ExtensionContext, profileKind: ProfileKind, aiSheet: WelcomeAiSheet, projects?: WelcomeProjects): void {
  const controller = new WelcomeController(context, profileKind, aiSheet, projects);
  context.subscriptions.push(
    controller,
    vscode.commands.registerCommand('ritemark.welcome.open', () => controller.open({ reason: 'command' })),
    // Sprint 134 (S25): the projects list's Start a new project runs the welcome's own flow, with its place and Change…
    vscode.commands.registerCommand('ritemark.welcome.newProject', () => controller.openNewProject()),
    vscode.window.registerWebviewPanelSerializer(WELCOME_VIEW_TYPE, {
      deserializeWebviewPanel: async (panel) => controller.adopt(panel),
    }),
  );
  void controller.start();
}

type OpenReason = 'start' | 'command' | 'folder-gone';

class WelcomeController implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private newProjectRequested = false;
  private tabBefore: { label: string; viewColumn: vscode.ViewColumn } | null = null;
  private readonly disposables: vscode.Disposable[] = [];
  private panelDisposables: vscode.Disposable[] = [];
  private kind: WelcomeKind;
  private step: 1 | 2 = 1;
  private readyProvider: WelcomeProviderId | null = null;
  private readonly memories: Record<WelcomeProviderId, ProviderMemory> = {
    claude: initialMemory(),
    chatgpt: initialMemory(),
    opencode: initialMemory(),
  };
  private readonly checkTokens: Record<WelcomeProviderId, number> = { claude: 0, chatgpt: 0, opencode: 0 };
  private readonly signInPages: Partial<Record<AccountProviderId, string>> = {};
  /** Sprint 156 (#694): the ChatGPT sign-in this welcome waits for, shared with Home's card (`waitForCodexSignIn`). */
  private codexWait: CodexSignInWait | null = null;
  private offline = !isOnline();
  private projects: ProjectRow[] = [];
  private projectsParent: string | null = null;
  private documents: string | null = null;
  private newProjectError: string | null = null;
  private notice: string | null = null;
  /** The usage-data switch as the person left it on this welcome; null while untouched (on by default). */
  private pendingUsage: boolean | null = null;
  private opening = false;
  private missingTool: MissingTool | null = null;
  private keysSet: Record<WelcomeKeyName, boolean> = {
    'anthropic-api-key': false,
    'openai-api-key': false,
    'google-ai-key': false,
    'openrouter-api-key': false,
  };
  private shownCounted = false;
  /**
   * Sprint 156 (PR B): a skip of the AI step waiting to be counted until every AI's check has answered (each does
   * within 20 s), so `welcome_ai_skipped.ai_ready` is the welcome's own answer, not a check still running.
   */
  private skipToCount: WelcomeSkipHow | null = null;
  /**
   * Sprint 156 (#697): each AI's check still running, by its token. A recheck keeps the last answer on the card while it
   * runs, so the skip waits for these, not only for a `pending` card.
   */
  private readonly checksRunning = new Map<WelcomeProviderId, number>();
  /** The sheet is alone on the ground with both columns closed (R1); false for Help ▸ Welcome in a project window. */
  private alone = false;
  /** Set while the welcome itself replaces or closes its panel, so that is not read as the person closing it. */
  private closingQuietly = false;
  /**
   * Sprint 136 (Windows round 5): on the first start after an update, until this time, a restored terminal tab that
   * takes the front is sent behind the welcome again, once. Ritemark 1's terminal comes back as a tab while the
   * window settles, and on Windows it came in front of the welcome. 0 once the person uses the welcome.
   */
  private keepInFrontUntil = 0;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly profileKind: ProfileKind,
    private readonly aiSheet: WelcomeAiSheet,
    private readonly projectSource?: WelcomeProjects,
  ) {
    this.kind = welcomeKind(profileKind, context.globalState.get(WELCOME_FINISHED_KEY));
    const dispose = (fn: () => void) => ({ dispose: fn });
    this.disposables.push(
      // Sprint 181: one event for every AI, heard only when its answer changes (a sign-in's end, a sign-out, a key, a
      // model list). A sign-in that has only started changes nothing the card shows yet, as before.
      aiSheet.onDidChangeReadiness(({ ai, readiness }) => {
        const provider = providerOfRuntime(ai);
        if (provider && readiness.state !== 'auth-in-progress') this.recheck(provider);
      }),
      connectivityChanged.event(({ isOnline: online }) => {
        const wasOffline = this.offline;
        this.offline = !online;
        if (wasOffline && online) this.checkAll();
        else if (!online) this.markOffline();
      }),
      vscode.window.tabGroups.onDidChangeTabs((event) => this.onTabsChanged(event)),
    );
  }

  dispose(): void {
    this.closePanel();
    for (const disposable of this.disposables) disposable.dispose();
  }

  // ── Start-up ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    const landed = await this.runLanding();
    if (landed) return;
    const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    if (!opensAtStart({ kind: this.kind, hasFolder, openingFiles: this.hasDocumentTabs() })) return;
    // A restored welcome tab is revived by the serializer; open only when there is none.
    if (this.restoredWelcomeTabs().length > 0) return;
    await this.open({ reason: 'start' });
  }

  /** After the reload (R6): land on the folder the welcome sent the person to, once. */
  private async runLanding(): Promise<boolean> {
    const stored = this.context.globalState.get(LANDING_KEY);
    const windowFolder = vscode.workspace.workspaceFolders?.[0]?.uri.toString();
    // Sprint 143 (#551, R2): a landing that doesn't happen says why in the log, never as a count.
    const finished = this.context.globalState.get<{ at?: string }>(WELCOME_FINISHED_KEY);
    const finishedAt = finished?.at ? Date.parse(finished.at) : NaN;
    const why = windowFolder ? whyNoLanding({ stored, windowFolder, now: Date.now(), welcomeFinishedAt: Number.isFinite(finishedAt) ? finishedAt : undefined }) : null;
    if (why) console.warn(`[welcome] No landing: ${why}.`);
    if (stored === undefined) return false;
    const folderExists = isLandingRecord(stored) ? fs.existsSync(vscode.Uri.parse(stored.folder).fsPath) : false;
    const decision = decideLanding({ stored, windowFolder, folderExists, now: Date.now() });
    if (decision.action === 'none') {
      if (decision.deleteRecord) await this.context.globalState.update(LANDING_KEY, undefined);
      return false;
    }
    await this.context.globalState.update(LANDING_KEY, undefined);
    if (decision.action === 'folder-gone') {
      // The person did not land: the welcome is not finished, and step 2 shows again with the reason (S23).
      await this.context.globalState.update(WELCOME_FINISHED_KEY, undefined);
      this.kind = welcomeKind(this.profileKind, undefined);
      if (this.kind === 'fresh') this.step = 2;
      this.readyProvider = decision.record.provider;
      this.notice = folderGone(path.basename(vscode.Uri.parse(decision.record.folder).fsPath));
      await this.open({ reason: 'folder-gone' });
      return true;
    }
    await this.land(decision.record);
    return true;
  }

  private async land(record: LandingRecord): Promise<void> {
    // Sprint 134 (R10): the project's Home first, its projects list in the left column.
    if (this.projectSource) {
      await vscode.commands.executeCommand(HOME_PLACE_ID);
      await this.projectSource.revealHome();
    } else {
      await vscode.commands.executeCommand('workbench.view.explorer');
    }
    const placeholder = landingPlaceholder(record.provider);
    if (record.provider && placeholder) {
      await this.aiSheet.openLandingChat(runtimeOfProvider(record.provider), placeholder);
    }
    if (record.counted) {
      void trackEvent('project_opened', { source: record.source, has_ai: record.provider !== null });
    }
  }

  // ── The panel ─────────────────────────────────────────────────────────────

  /** Sprint 134 (S25): the sheet with Start a new project's form open. */
  async openNewProject(): Promise<void> {
    const wasOpen = this.panel !== null && this.panel !== undefined;
    this.newProjectRequested = true;
    // A fresh welcome the person never finished opens on its project step, where the form is, as Skip for now
    // would take it: they asked to start a project, not to pick an AI (S25)
    if (this.kind === 'fresh' && this.step === 1) {
      // Sprint 156 (PR B): a skip only when the person saw step 1; a welcome that opens on the form skipped nothing
      if (wasOpen) this.countSkip('new_project');
      this.step = afterSkip({ kind: this.kind, step: this.step, readyProvider: this.readyProvider }).step;
      void this.refreshMissingTool();
    }
    await this.open({ reason: 'command' });
    // A sheet already showing takes it now; a new one when its page says it is ready ('welcome/ready')
    if (wasOpen) {
      this.push();
      this.newProjectRequested = false;
    }
  }

  async open(options: { reason: OpenReason }): Promise<void> {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One, false);
      return;
    }
    // Sprint 134 (R10): the tab the window had in front, for "Open when you left". On the first start after an update
    // never a terminal: Ritemark 1 had no terminal tabs, so one in front is the one 2.0 brought back (Windows round 5),
    // and Home stands in for it.
    const before = vscode.window.tabGroups.activeTabGroup.activeTab;
    const terminalAfterUpdate = options.reason === 'start' && this.kind === 'update' && before?.input instanceof vscode.TabInputTerminal;
    this.tabBefore = before && !terminalAfterUpdate ? { label: before.label, viewColumn: before.group.viewColumn } : null;
    const panel = vscode.window.createWebviewPanel(
      WELCOME_VIEW_TYPE,
      'Welcome',
      { viewColumn: vscode.ViewColumn.One, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] },
    );
    await this.attach(panel, options.reason);
  }

  /** A welcome tab kept from the last session (the serializer). */
  async adopt(panel: vscode.WebviewPanel): Promise<void> {
    const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    if (this.panel || !opensAtStart({ kind: this.kind, hasFolder, openingFiles: false })) {
      this.closingQuietly = true;
      panel.dispose();
      this.closingQuietly = false;
      return;
    }
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] };
    await this.attach(panel, 'start');
  }

  private async attach(panel: vscode.WebviewPanel, reason: OpenReason): Promise<void> {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.svg');
    panel.webview.html = welcomeHtml(panel.webview, this.context.extensionUri);
    this.panelDisposables.push(
      panel.webview.onDidReceiveMessage((raw) => void this.onRequest(raw)),
      panel.onDidDispose(() => this.onPanelDisposed()),
    );
    const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    this.alone = !hasFolder || (reason === 'start' && this.kind === 'update');
    if (reason === 'start' && this.kind === 'update') this.keepInFrontUntil = Date.now() + 60_000;
    if (this.alone) {
      await vscode.commands.executeCommand('setContext', WELCOME_ALONE_CONTEXT_KEY, true);
      // Alone on the ground (R1): both columns closed. They close in this window's
      // own layout; opening a folder loads that folder's (research/welcome-alone-audit.md).
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    }
    void this.refreshKeysSet();
    void this.refreshProjects();
    void this.refreshMissingTool();
    this.checkAll();
    this.push();
    if (reason === 'start' && !this.shownCounted && this.kind !== 'start') {
      this.shownCounted = true;
      void trackWelcomeEvent('welcome_shown', { kind: this.kind === 'update' ? 'update' : 'fresh' });
    }
  }

  private onPanelDisposed(): void {
    for (const disposable of this.panelDisposables) disposable.dispose();
    this.panelDisposables = [];
    this.panel = null;
    this.keepInFrontUntil = 0;
    const wasAlone = this.alone;
    this.alone = false;
    void vscode.commands.executeCommand('setContext', WELCOME_ALONE_CONTEXT_KEY, false);
    // Leaving the welcome without a yes is a no for its held events (R8), and for a skip not counted yet.
    this.skipToCount = null;
    dropHeldWelcomeEvents();
    if (wasAlone && !this.closingQuietly && !this.opening) {
      // Closed by the person, or stepped aside for a document: the columns come back, the AI's sheet with its own sign-ins.
      if ((vscode.workspace.workspaceFolders?.length ?? 0) > 0) void vscode.commands.executeCommand('workbench.view.explorer');
      void vscode.commands.executeCommand('ritemark.unifiedView.focus');
    }
  }

  /**
   * Sprint 134 (R10): "Open when you left" restores the window's own tabs, with Home and Tasks added first: the
   * tab that was in front comes back in front, not the Task board the permanent tabs opened last. Home when there
   * was none.
   */
  private async revealTabBefore(): Promise<void> {
    const before = this.tabBefore;
    this.tabBefore = null;
    const tab = before && vscode.window.tabGroups.all
      .filter((group) => group.viewColumn === before.viewColumn)
      .flatMap((group) => group.tabs)
      .find((candidate) => candidate.label === before.label);
    if (!tab) {
      await this.projectSource?.revealHome();
      return;
    }
    if (tab.group.viewColumn === vscode.ViewColumn.One) await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', tab.group.tabs.indexOf(tab));
  }

  private closePanel(): void {
    if (!this.panel) return;
    this.closingQuietly = true;
    this.panel.dispose();
    this.closingQuietly = false;
  }

  /** A document opened in a window with no folder (R11, File ▸ Open): the welcome steps aside for it. */
  private onTabsChanged(event: vscode.TabChangeEvent): void {
    if (!this.panel || this.opening) return;
    if (Date.now() < this.keepInFrontUntil) {
      const front = vscode.window.tabGroups.activeTabGroup.activeTab;
      // A terminal the person opens is named Terminal, Terminal 2, … (patch 019); one that came back keeps its shell's name.
      const restoredTerminal = front?.input instanceof vscode.TabInputTerminal && !/^Terminal( \d+)?$/.test(front.label);
      if (restoredTerminal && !this.panel.active) {
        this.keepInFrontUntil = 0;
        this.panel.reveal(vscode.ViewColumn.One, false);
        return;
      }
    }
    if ((vscode.workspace.workspaceFolders?.length ?? 0) > 0) return;
    if (event.opened.some((tab) => isDocumentTab(tab))) {
      this.panel.dispose();
    }
  }

  private hasDocumentTabs(): boolean {
    return vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => isDocumentTab(tab)));
  }

  private restoredWelcomeTabs(): vscode.Tab[] {
    return vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(WELCOME_VIEW_TYPE));
  }

  private push(): void {
    if (!this.panel) return;
    const views = PROVIDER_ORDER.map((id) => providerView(id, this.memories[id]));
    const usage = usageDataState();
    const state: WelcomeState = {
      kind: this.kind,
      step: this.step,
      platform: process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux',
      providers: views,
      readyProvider: this.readyProvider,
      offline: this.offline,
      projects: this.projects.map(({ uri: _uri, ...row }) => row),
      usageData: { on: usageSwitchOn(usage.answer, this.pendingUsage), fromRitemark1: usage.fromRitemark1 },
      missingTool: this.missingTool,
      newProject: { placePrefix: this.placePrefix(), error: this.newProjectError, ...(this.newProjectRequested ? { open: true } : {}) },
      keysSet: this.keysSet,
      notice: this.notice,
      opening: this.opening,
    };
    const message: WelcomeMessage = { type: 'welcome/state', state };
    void this.panel.webview.postMessage(message);
  }

  // ── Provider checks (R4) ──────────────────────────────────────────────────

  private checkAll(): void {
    if (this.offline) {
      this.markOffline();
      return;
    }
    for (const id of PROVIDER_ORDER) this.check(id);
  }

  private markOffline(): void {
    for (const id of PROVIDER_ORDER) {
      if (!this.memories[id].signingIn) {
        this.memories[id].check = { kind: 'offline' };
        this.checksRunning.delete(id);
      }
    }
    this.countPendingSkip();
    this.push();
  }

  private recheck(id: WelcomeProviderId): void {
    if (!this.panel) return;
    this.check(id);
  }

  private check(id: WelcomeProviderId): void {
    if (this.offline) {
      this.memories[id].check = { kind: 'offline' };
      this.checksRunning.delete(id);
      this.countPendingSkip();
      this.push();
      return;
    }
    const token = ++this.checkTokens[id];
    const memory = this.memories[id];
    if (memory.check.kind !== 'answered') memory.check = { kind: 'pending' };
    this.checksRunning.set(id, token);
    this.push();
    const timer = setTimeout(() => {
      if (this.checkTokens[id] !== token) return;
      // A skip waits no longer than the card does (20 s), a recheck of an answered card included
      this.checkEnded(id, token);
      if (memory.check.kind === 'pending') {
        memory.check = { kind: 'timed-out' };
        this.push();
      }
      this.countPendingSkip();
    }, CHECK_TIMEOUT_MS);
    void (async () => {
      let answer: Readiness;
      try {
        answer = await this.aiSheet.readiness(runtimeOfProvider(id));
      } catch (error) {
        answer = readinessOfFailedRead(error);
      }
      let availability: RuntimeAvailability = availabilityOf(answer);
      // ChatGPT: a sign-in auth.json still holds can have ended; an older Codex says ready until a request fails
      // (the Windows round, this computer's Codex). Check it as a turn will use it before the welcome promises it.
      if (id === 'chatgpt' && availability.state === 'ready' && !memory.signingIn) {
        const works = await this.aiSheet.verifyCodexSignIn().catch(() => true);
        if (!works) availability = { state: 'needs-auth', usable: false, detail: null };
      }
      clearTimeout(timer);
      // A later check owns the answer; an answer after the 20 s still shows the real state (S15).
      if (this.checkTokens[id] !== token) return;
      // How it is connected, from the same answer (Sprint 181, #746): ChatGPT on Codex's API key is `api_key` too
      const method = availability.state === 'ready' ? methodOf(id, answer) : null;
      const signInEnded = availability.state === 'needs-auth' && id === 'chatgpt' && codexSignInWasThere();
      memory.check = { kind: 'answered', availability, method, signInEnded };
      this.checkEnded(id, token);
      this.countPendingSkip();
      // Ready after a sign-in or a key saved from the welcome: step 2 (R3). A key for a provider that was
      // already ready (Claude signed in, then an Anthropic key) also goes on, as the key's method.
      if (availability.state === 'ready' && (memory.signingIn || memory.keySaved)) {
        const how = memory.keySaved ? 'api_key' : (method ?? 'account');
        memory.signingIn = false;
        memory.keySaved = false;
        this.providerReadyFromWelcome(id, how);
      }
      this.push();
    })();
  }

  /** A provider became ready from the welcome: the event (held until the answer), and step 2 (R3). */
  private providerReadyFromWelcome(id: WelcomeProviderId, method: 'account' | 'api_key'): void {
    this.memories[id].problem = null;
    // Sprint 156: the AI last seen ready, so Home's card can lead with it if its sign-in lapses
    void noteLastReadyAi(this.context.globalState, runtimeOfProvider(id));
    void trackWelcomeEvent('ai_signed_in', { provider: id, method });
    const next = afterProviderReady({ kind: this.kind, step: this.step, readyProvider: this.readyProvider }, id);
    this.step = next.step;
    this.readyProvider = next.readyProvider;
    if (this.step === 2) void this.refreshMissingTool();
    this.push();
  }

  /**
   * Sprint 156 (PR B): the AI step skipped, by Skip for now (`button`) or by Start a new project while the welcome shows
   * it (`new_project`, S25). `welcome_ai_skipped` is held like the welcome's other events: sent at the yes, dropped at
   * a no or when the welcome closes. Only step 1 calls it, and step 1 never comes back, so no other skip is waiting.
   */
  private countSkip(how: WelcomeSkipHow): void {
    this.skipToCount = how;
    this.countPendingSkip();
  }

  /** Sprint 156 (#697): that check is no longer running, unless a later check of the same AI has taken over. */
  private checkEnded(id: WelcomeProviderId, token: number): void {
    if (this.checksRunning.get(id) === token) this.checksRunning.delete(id);
  }

  /** Sends the skip waiting to be counted once no AI's check is still running, or at once with `now`. */
  private countPendingSkip(now = false): void {
    const how = this.skipToCount;
    if (!how) return;
    // A card still `pending` has had no check yet (the welcome's first moment); a running one may be a recheck
    if (!now && (this.checksRunning.size > 0 || PROVIDER_ORDER.some((id) => this.memories[id].check.kind === 'pending'))) return;
    this.skipToCount = null;
    void trackWelcomeEvent('welcome_ai_skipped', { how, ai_ready: aiFoundReady(PROVIDER_ORDER.map((id) => this.memories[id])) });
  }

  // ── Requests from the page ────────────────────────────────────────────────

  private async onRequest(raw: unknown): Promise<void> {
    if (isShellPageSignal(raw)) return; // the shell's, not the welcome's (Sprint 152, PR 3)
    const decoded = decodeWelcomeRequest(raw);
    if (!decoded.ok) {
      console.warn(`[welcome] refused: ${decoded.reason}`);
      return;
    }
    const request: WelcomeRequest = decoded.request;
    // The person is using the welcome: what comes to the front from now on is theirs.
    if (request.type !== 'welcome/ready') this.keepInFrontUntil = 0;
    switch (request.type) {
      case 'welcome/ready':
        this.push();
        this.newProjectRequested = false;
        return;
      case 'welcome/sign-in':
        return request.provider === 'claude' ? this.signInClaude() : this.signInChatGpt();
      case 'welcome/cancel-sign-in':
        return this.cancelSignIn(request.provider);
      case 'welcome/reopen-sign-in': {
        // Never silent (Sprint 156, #694): with no page to open, or a page that didn't open, the card says so in the
        // line Home's card uses ("…sign-in page didn't open…")
        const page = this.signInPages[request.provider];
        const opened = page ? await Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(page))).catch(() => false) : false;
        const memory = this.memories[request.provider];
        if (!memory.signingIn) return;
        memory.problem = opened ? null : 'not-opened';
        this.push();
        return;
      }
      case 'welcome/retry-check':
        if (!isOnline()) this.offline = false;
        this.check(request.provider);
        return;
      case 'welcome/continue': {
        // Already signed in (S7): straight to step 2, with nothing counted as a new sign-in.
        const next = afterProviderReady({ kind: this.kind, step: this.step, readyProvider: this.readyProvider }, request.provider);
        this.step = next.step;
        this.readyProvider = next.readyProvider;
        void this.refreshMissingTool();
        this.push();
        return;
      }
      case 'welcome/save-keys':
        return this.saveKeys(request.target, request.keys);
      case 'welcome/skip': {
        // Sprint 156 (PR B): the fresh welcome's step 1 → step 2 with no AI, once per skip
        if (this.kind === 'fresh' && this.step === 1) this.countSkip('button');
        const next = afterSkip({ kind: this.kind, step: this.step, readyProvider: this.readyProvider });
        this.step = next.step;
        this.readyProvider = next.readyProvider;
        void this.refreshMissingTool();
        this.push();
        return;
      }
      case 'welcome/open-folder':
        return this.openFolder();
      case 'welcome/change-place':
        return this.changePlace();
      case 'welcome/create-project':
        return this.createProject(request.name);
      case 'welcome/try-sample':
        return this.trySample();
      case 'welcome/open-recent':
        return this.openRecent(request.id);
      case 'welcome/usage-data':
        // On by default (Jarmo, 19 October): on is answered when the person leaves for a project (finish); off is
        // answered at once, and the welcome's held events are dropped unsent.
        this.pendingUsage = request.on;
        if (!request.on) await setUsageData(false, 'welcome');
        this.push();
        return;
      case 'welcome/open-link':
        await vscode.env.openExternal(vscode.Uri.parse(request.link === 'privacy' ? PRIVACY_POLICY_URL : TERMS_OF_USE_URL));
        return;
      case 'welcome/use-bundled-claude':
        await vscode.workspace.getConfiguration('ritemark').update('agentRuntime.preference', 'bundled', vscode.ConfigurationTarget.Global);
        emitClaudeStatusInvalidated('settings-updated');
        await this.refreshMissingTool();
        this.check('claude');
        return;
      case 'welcome/restart':
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
        return;
      case 'welcome/open-settings':
        await vscode.commands.executeCommand('ritemark.aiSettings');
        return;
    }
  }

  // ── Signing in (R3) ───────────────────────────────────────────────────────

  private async signInClaude(): Promise<void> {
    const memory = this.memories.claude;
    if (memory.signingIn) return;
    memory.problem = null;
    memory.signingIn = true;
    this.push();
    const status = await getSetupStatus({ refresh: true });
    if (!status.runnable || !status.authCheckPath) {
      memory.signingIn = false;
      memory.problem = 'not-ready';
      this.push();
      return;
    }
    if (status.authenticated) {
      memory.signingIn = false;
      this.check('claude');
      this.providerReadyFromWelcome('claude', status.authMethod === 'api-key' ? 'api_key' : 'account');
      return;
    }
    const started = beginClaudeLogin(status.authCheckPath, {
      // Claude's own CLI opens the browser; its link is kept for "Open the page again".
      onUrl: (url) => { this.signInPages.claude = url; },
      onComplete: () => {
        // Still signing in until the check says ready; then step 2.
        this.check('claude');
      },
      onError: () => {
        memory.signingIn = false;
        memory.problem = 'failed';
        this.check('claude');
      },
      onTimeout: () => {
        memory.signingIn = false;
        memory.problem = 'timed-out';
        this.check('claude');
      },
      onCancel: () => {
        memory.signingIn = false;
        memory.problem = null;
        this.check('claude');
      },
    });
    if (started === 'failed-to-start') {
      memory.signingIn = false;
      memory.problem = 'could-not-start';
      this.push();
    }
  }

  private async signInChatGpt(): Promise<void> {
    const memory = this.memories.chatgpt;
    // One sign-in at a time: a second click while it starts or runs would start Codex's login again.
    if (memory.starting || memory.signingIn) return;
    memory.problem = null;
    // Checking… until the page is open: VS Code can ask "Do you want Ritemark to open the external website?", and
    // the card must not say the browser opened before it has (the Windows round).
    memory.starting = true;
    this.push();
    // Sprint 156 (#694): the sign-in's end, however it comes, through the wait Home's card shares: ready; a failed
    // login ("didn't finish"); the poll's give-up or our own after 2 minutes ("wasn't finished in time"), for a poll the
    // AI's sheet restarted; or a stop (Cancel elsewhere, a sign-out), so the card never stays on "Signing in…".
    const wait = waitForCodexSignIn((outcome) => {
      if (this.codexWait !== wait) return;
      this.codexWait = null;
      // Ready: still signing in until the check says so; then step 2
      if (outcome === 'ready') return this.check('chatgpt');
      memory.starting = false;
      memory.signingIn = false;
      memory.problem = outcome === 'stopped' ? null : outcome;
      this.check('chatgpt');
    });
    this.codexWait = wait;
    const stopWaiting = () => {
      wait.cancel();
      if (this.codexWait === wait) this.codexWait = null;
    };
    try {
      const page = await this.aiSheet.startCodexSignIn(wait.onStatus, wait.onEnd);
      if (this.codexWait !== wait) return;
      if (!page) {
        stopWaiting();
        memory.starting = false;
        memory.problem = 'not-ready';
        this.push();
        return;
      }
      this.signInPages.chatgpt = page;
      wait.arm();
      const opened = await vscode.env.openExternal(vscode.Uri.parse(page));
      if (this.codexWait !== wait) return;
      memory.starting = false;
      if (!opened) {
        // The question was answered with Cancel (or Copy), or nothing could open the page: stop Codex's listener.
        stopWaiting();
        await this.aiSheet.stopCodexSignIn();
        memory.problem = 'not-opened';
        this.push();
        return;
      }
      memory.signingIn = true;
      this.push();
    } catch {
      stopWaiting();
      memory.starting = false;
      memory.signingIn = false;
      memory.problem = 'could-not-start';
      this.push();
    }
  }

  private async cancelSignIn(provider: AccountProviderId): Promise<void> {
    const memory = this.memories[provider];
    memory.signingIn = false;
    memory.problem = null;
    if (provider === 'claude') cancelClaudeLogin();
    else {
      this.codexWait?.cancel();
      this.codexWait = null;
      await this.aiSheet.stopCodexSignIn();
    }
    this.check(provider);
  }

  // ── Keys: API keys (Anthropic) and OpenCode's Set up (R2, R3) ─────────────

  private async saveKeys(target: 'claude' | 'opencode', keys: Partial<Record<WelcomeKeyName, string>>): Promise<void> {
    const reply = (ok: boolean, message: string | null) => {
      const out: WelcomeMessage = { type: 'welcome/keys-saved', target, ok, message };
      void this.panel?.webview.postMessage(out);
    };
    const entries = Object.entries(keys)
      .map(([name, value]) => [name as WelcomeKeyName, (value ?? '').trim()] as const)
      .filter(([, value]) => value)
      // As in Settings (Sprint 76): the OpenRouter key is inert while the opencode-integration kill switch is off.
      .filter(([name]) => name !== 'openrouter-api-key' || isEnabled('opencode-integration'));
    if (target === 'claude') {
      const key = entries.find(([name]) => name === 'anthropic-api-key')?.[1];
      if (!key) return reply(false, 'Paste your Anthropic API key first.');
      if (!key.startsWith('sk-ant-')) return reply(false, 'Anthropic API keys start with sk-ant-. Check the key and paste it again.');
    } else if (entries.length === 0 && !Object.values(this.keysSet).some(Boolean)) {
      return reply(false, 'Add at least one key to use OpenCode.');
    }
    for (const [name, value] of entries) {
      await this.context.secrets.store(name, value);
      if (name === 'anthropic-api-key') {
        emitClaudeStatusInvalidated('settings-updated');
      }
    }
    await this.refreshKeysSet();
    reply(true, null);
    const provider: WelcomeProviderId = target === 'claude' ? 'claude' : 'opencode';
    // Ready when its check says so; then step 2, as for a sign-in (S5, S12).
    this.memories[provider].keySaved = true;
    this.check(provider);
    setTimeout(() => {
      if (this.memories[provider].keySaved) {
        this.memories[provider].keySaved = false;
        this.push();
      }
    }, CHECK_TIMEOUT_MS);
  }

  private async refreshKeysSet(): Promise<void> {
    for (const name of WELCOME_KEY_NAMES) {
      this.keysSet[name] = Boolean(await this.context.secrets.get(name));
    }
    this.push();
  }

  // ── Git and Node.js (R5) ──────────────────────────────────────────────────

  private async refreshMissingTool(): Promise<void> {
    try {
      const environment = await getAgentEnvironmentStatus();
      this.missingTool = environment.recommendedAction === 'reload'
        ? 'restart'
        : environment.recommendedAction === 'install-git'
          ? 'git'
          : environment.recommendedAction === 'install-node'
            ? 'node'
            : null;
    } catch {
      this.missingTool = null;
    }
    this.push();
  }

  // ── Set up project (R5) ───────────────────────────────────────────────────

  private async documentsFolder(): Promise<string> {
    if (!this.documents) {
      this.documents = await documentsFolder({
        platform: process.platform,
        home: os.homedir(),
        env: process.env,
        readRegistryDocuments: async () => {
          const result = await runProcess('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'], { timeout: 3000 });
          return result.status === 0 ? parseRegQueryPersonal(result.stdout) : null;
        },
      });
    }
    return this.documents;
  }

  private placePrefix(): string {
    const documents = this.documents ?? path.join(os.homedir(), 'Documents');
    const parent = this.projectsParent ?? defaultProjectsParent(documents);
    const line = placeLine({ parent, name: '', home: os.homedir(), documentsFolder: documents, platform: process.platform });
    return line.endsWith('…') ? line.slice(0, -1) : line;
  }

  private async openFolder(): Promise<void> {
    const documents = await this.documentsFolder();
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Open',
      // Sprint 143 (#510): a folder that exists, never the operating system's guess.
      defaultUri: vscode.Uri.file(pickerFolder([documents])),
    });
    if (!picked?.[0]) return;
    await this.goTo(picked[0], 'existing_folder');
  }

  private async changePlace(): Promise<void> {
    const documents = await this.documentsFolder();
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Choose',
      defaultUri: vscode.Uri.file(pickerFolder([this.projectsParent, documents])),
    });
    if (!picked?.[0]) return;
    this.projectsParent = picked[0].fsPath;
    this.newProjectError = null;
    this.push();
  }

  private async createProject(name: string): Promise<void> {
    const documents = await this.documentsFolder();
    const parent = this.projectsParent ?? defaultProjectsParent(documents);
    const created = await createProjectFolder(fsp, parent, name, process.platform, this.context.extensionPath);
    if (!created.ok) {
      this.newProjectError = created.message;
      this.push();
      return;
    }
    this.newProjectError = null;
    await this.goTo(vscode.Uri.file(created.value), 'new_project');
  }

  private async trySample(): Promise<void> {
    const documents = await this.documentsFolder();
    this.notice = null;
    const copied = await copySampleProject({
      fs: {
        mkdir: (target, options) => fsp.mkdir(target, options),
        readdir: (target) => fsp.readdir(target, { withFileTypes: true }),
        copyFile: (from, to, mode) => fsp.copyFile(from, to, mode),
        readFile: (target) => fsp.readFile(target, 'utf8'),
        writeFile: (target, text) => fsp.writeFile(target, text, 'utf8'),
        exists: async (target) => fs.existsSync(target),
      },
      source: path.join(this.context.extensionPath, SAMPLE_PROJECT_SOURCE),
      extensionPath: this.context.extensionPath,
      parent: defaultProjectsParent(documents),
      now: new Date(),
    });
    if (!copied.ok) {
      this.notice = copied.message;
      this.push();
      return;
    }
    await this.goTo(vscode.Uri.file(copied.folder), 'sample');
  }

  private async openRecent(id: string): Promise<void> {
    const row = this.projects.find((project) => project.id === id);
    if (!row) return;
    if (row.current) {
      // Back to where they left (S34): the sheet closes, the window is as it was, no reload.
      await this.finish();
      if (this.kind !== 'start') {
        void trackEvent('project_opened', { source: 'recent', has_ai: this.landingProvider() !== null });
      }
      this.closePanel();
      await this.revealTabBefore();
      await vscode.commands.executeCommand('workbench.view.explorer');
      await vscode.commands.executeCommand('ritemark.unifiedView.focus');
      return;
    }
    await this.goTo(vscode.Uri.parse(row.uri), 'recent');
  }

  /** The AI the landing opens: the one signed in from the welcome, else the first that is ready. */
  private landingProvider(): WelcomeProviderId | null {
    if (this.kind === 'fresh') return this.readyProvider;
    if (this.readyProvider) return this.readyProvider;
    for (const id of ['claude', 'chatgpt', 'opencode'] as const) {
      const check = this.memories[id].check;
      if (check.kind === 'answered' && check.availability.state === 'ready') return id;
    }
    return null;
  }

  private async finish(): Promise<void> {
    // A skip still waiting for a check is counted with what the welcome knows now, so it goes with the answer below
    this.countPendingSkip(true);
    // Leaving for a project with the switch on answers yes: the session start and the held welcome events go now,
    // before the window reloads (a slow network waits 3 s at most)
    if (usageAnswerOnLeave(this.kind, usageDataState().answer, this.pendingUsage) === 'yes') {
      await Promise.race([setUsageData(true, 'welcome'), new Promise((resolve) => setTimeout(resolve, 3000))]);
    }
    await this.context.globalState.update(WELCOME_FINISHED_KEY, { kind: this.profileKind, at: new Date().toISOString() });
    if (this.profileKind === 'update') {
      await this.context.globalState.update(UPDATED_FROM_1X_KEY, { at: new Date().toISOString() });
    }
  }

  /** Write where the welcome is going, then open the folder in this window; it reloads (R6). */
  private async goTo(folder: vscode.Uri, source: ProjectSource): Promise<void> {
    const record: LandingRecord = {
      folder: folder.toString(),
      provider: this.landingProvider(),
      source,
      counted: this.kind !== 'start',
      at: Date.now(),
    };
    this.opening = true;
    this.notice = null;
    this.push();
    await this.context.globalState.update(LANDING_KEY, record);
    await this.finish();
    // Sprint 143 (#551, R2): the chosen AI is the one new chats start with, saved before the reload, so the
    // project's first chat is on it even if the landing never applies. The landing itself writes the same.
    const agent = selectedAgentOnLeave(this.readyProvider);
    if (agent) await saveAiForNewChats(agent);
    try {
      await vscode.commands.executeCommand('vscode.openFolder', folder, { forceNewWindow: false });
    } catch {
      this.opening = false;
      this.notice = FOLDER_OPEN_FAILED;
      await this.context.globalState.update(LANDING_KEY, undefined);
      await this.context.globalState.update(WELCOME_FINISHED_KEY, undefined);
      this.push();
    }
  }

  // ── Projects for the update and start sheets (R1, R10) ────────────────────

  private async refreshProjects(): Promise<void> {
    if (this.kind === 'fresh') return;
    try {
      // Sprint 134 (R2, S54): Ritemark's own project list, once its first fill has run; a project that is
      // not found is left off. Without it (tests), VS Code's recent folders as in Sprint 133.
      let folders: { fsPath: string; uri: string }[];
      let lastOpen: Map<string, number>;
      if (this.projectSource) {
        await this.projectSource.ready;
        const entries = (await this.projectSource.entries()).filter((entry) => !entry.missingSince);
        folders = entries.map((entry) => ({ fsPath: vscode.Uri.parse(entry.folderUri).fsPath, uri: entry.folderUri }));
        lastOpen = new Map(entries.map((entry) => [entry.folderUri, Date.parse(entry.lastOpenedAt)]));
      } else {
        const recents = await vscode.commands.executeCommand<{ workspaces?: Array<{ folderUri?: vscode.Uri }> }>('_workbench.getRecentlyOpened');
        folders = (recents?.workspaces ?? [])
          .map((workspace) => workspace.folderUri)
          .filter((uri): uri is vscode.Uri => !!uri && uri.scheme === 'file')
          .map((uri) => ({ fsPath: uri.fsPath, uri: uri.toString() }));
        lastOpen = await lastOpenTimes(this.context.globalStorageUri.fsPath);
      }
      this.projects = projectRows({
        recents: folders,
        currentFolder: vscode.workspace.workspaceFolders?.[0]?.uri.toString(),
        exists: (fsPath) => fs.existsSync(fsPath),
        lastOpen: (uri) => lastOpen.get(uri),
        home: os.homedir(),
        platform: process.platform,
        now: Date.now(),
      });
    } catch {
      this.projects = [];
    }
    this.push();
  }
}

/** A document the person opened: text, a custom editor (Ritemark's), a notebook or a diff. Terminals and webviews are not. */
function isDocumentTab(tab: vscode.Tab): boolean {
  return tab.input instanceof vscode.TabInputText
    || tab.input instanceof vscode.TabInputCustom
    || tab.input instanceof vscode.TabInputNotebook
    || tab.input instanceof vscode.TabInputTextDiff;
}

/** Codex keeps its sign-in in `~/.codex/auth.json`; one that is there but no longer works is a sign-in that ended. */
function codexSignInWasThere(): boolean {
  const home = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  return fs.existsSync(path.join(home, 'auth.json'));
}

/**
 * When each folder was last open: VS Code keeps one storage folder per
 * workspace (`User/workspaceStorage/<id>/workspace.json` names the folder), and
 * its state database is written while the window is open.
 */
async function lastOpenTimes(globalStoragePath: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const root = path.join(globalStoragePath, '..', '..', 'workspaceStorage');
  let entries: string[] = [];
  try {
    entries = await fsp.readdir(root);
  } catch {
    return out;
  }
  await Promise.all(entries.map(async (entry) => {
    try {
      const meta = JSON.parse(await fsp.readFile(path.join(root, entry, 'workspace.json'), 'utf8')) as { folder?: unknown };
      if (typeof meta.folder !== 'string') return;
      const stat = await fsp.stat(path.join(root, entry, 'state.vscdb'));
      const uri = vscode.Uri.parse(meta.folder).toString();
      out.set(uri, Math.max(out.get(uri) ?? 0, stat.mtimeMs));
    } catch {
      // Not a folder workspace, or no state yet.
    }
  }));
  return out;
}
