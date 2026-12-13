/**
 * The first day's guidance in one window (Sprint 140; experience 35, 29 and
 * 34): Home's guidance card (the ready request, Quick Look, What moved or open source),
 * the ready request's Ask with, its sign-ins and its press, the empty sheet's
 * starting place, and the day-one counts.
 *
 * Sprint 156 (experience 35, "With no AI ready"): with no AI ready the card's
 * press signs in, through the welcome's own flows, and the card waits while it
 * runs (the welcome's frame 2 in the card's parts). Home redraws when Claude's
 * or ChatGPT's status or a key changes, so a sign-in made on the AI's sheet or
 * in Settings shows here too.
 *
 * Everything it remembers is in this computer's global state
 * (`guidanceStore.ts`), never in the project's folder (E2). The rules are pure
 * modules beside it; this file wires them to VS Code, the AI's sheet and the
 * board.
 */

import { readLocalText } from '../utils/cloudFiles';
import { promises as fsp } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { AgentId, SetupStatus } from '../agent/types';
import { isAgentId } from '../runtime/registry';
import { beginClaudeLogin, cancelClaudeLogin } from '../agent/claudeLogin';
import { getSetupStatus } from '../agent/setup';
import { waitForCodexSignIn, type CodexSignInWait, type LoginPollEnd } from '../codex/codexStatusEvents';
import type { Readiness } from '../runtime/readiness';
import type { ReadinessChange } from '../runtime/readinessHub';
import { trackEvent } from '../analytics/posthog';
import type { SignInFrom, WelcomeProvider } from '../analytics/events';
import { normalizeProjectUri, resolveProjectScope } from '../conversations/projectScope';
import { HELP_DISCUSSIONS_COMMAND, HELP_GITHUB_COMMAND } from '../feedback/feedbackSheet';
import type { HomeAi, HomeGuidance, HomeKeyName, OpenSourceAction } from '../projects/protocol';
import type { ChatIndexEntry } from '../projects/waiting';
import type { RuntimeAvailability } from '../runtime/availability';
import type { CardHandoffRecordV1 } from '../taskBoard/CardTaskStore';
import { readAgentRuntimePreference } from '../utils/bundledAgentRuntime';
import type { AcceptedTurn, ChatOrigin, ChatStartRequest } from '../views/UnifiedViewProvider';
import { saveAiForNewChats } from '../welcome/welcomeHost';
import { homeReopenNotOpened, signInProblem, type SignInProblem } from '../welcome/words';
import { countsLine, listFileNames } from './folderCounts';
import { isEnabled } from '../features/featureGate';
import { guidanceCard, localDay, type GuidanceCard } from './guidanceState';
import { openSettingsLabel, settingsNote } from '../decks/quickLook/guidance';
import { type GuidanceStore, noteLastReadyAi, noteReadyCardCounted, readLastReadyAi, readyCardCounted, seedLastReadyAiForTest } from './guidanceStore';
import { madeSomething } from './madeSomething';
import { AI_NAMES, AI_ORDER, homeAiName, canSignInHere, cardAi, READY_REQUEST_CURSOR_EMPTY, READY_REQUEST_TEXT, readyGoneNow, readyKindOf, readyPressAction, readyRequestDue, readyRequestWords, SAMPLE_CARD_ID, startingReadyRequest, type AiState, type ReadyKind, type ReadyRecord } from './readyRequest';
import { startingPlacesForAgents, wordCount, type FrontEditor, type StartingPlacesByAgent, type StartingReadyRequest } from './startingPlace';

// Home's AIs and their usage-event names. Gemini is not on Home before its placement (Sprint 180 PR 6; AI_ORDER takes only
// placed runtimes) and has no usage-event name yet (High tier), so it has none here.
const PROVIDER_OF: Record<AgentId, WelcomeProvider | null> = { 'claude-code': 'claude', codex: 'chatgpt', opencode: 'opencode', gemini: null };
const PROVIDER = new Proxy({} as Record<AgentId, WelcomeProvider>, {
  get: (_target, ai: string) => {
    const provider = PROVIDER_OF[ai as AgentId];
    if (!provider) throw new Error(`${ai} is not one of Home's AIs`);
    return provider;
  },
});
/**
 * Sprint 180 PR 6: an AI's usage-event name, or null for Gemini, whose place in the events is Jarmo's analytics call
 * (High tier). Until then Home counts nothing for Gemini, as its turns aren't counted.
 */
function providerOf(ai: AgentId): WelcomeProvider | null {
  return PROVIDER_OF[ai] ?? null;
}
const KEY_NAMES: readonly HomeKeyName[] = ['google-ai-key', 'openai-api-key', 'anthropic-api-key', 'openrouter-api-key'];
const AI_CACHE_MS = 15_000;
/** #926: a ready card shown while an AI's check runs waits this long for the check's answer, then counts anyway. */
const SHOWN_CHECK_WAIT_MS = 4_000;
const SKIP_DIRS = /[\\/](\.git|node_modules|\.ritemark)[\\/]/;

/** How Home's sign-in ended: ready, stopped by the person (no line), or one of the welcome's reasons. */
type SignInOutcome = 'ready' | 'stopped' | SignInProblem;

/** Sprint 156 (PR B): a sign-in's two counts: its AI, where on Home it was pressed, and whether it has started. */
interface SignInCount {
  ai: AgentId;
  /** The card's main part (`home_card`) or Ask with (`home_menu`). */
  from: SignInFrom;
  /**
   * `ai_signin_started` was sent: Claude's login started, ChatGPT's page opened, or OpenCode's keys were saved. Only then
   * does the sign-in's ready send `ai_signin_finished`; an AI found ready before anything started sends neither.
   */
  started: boolean;
}

/** Sprint 156: a sign-in Home runs (one per AI), and how it settles. */
interface HomeSignIn extends SignInCount {
  /** `starting` until its page is open (ChatGPT: after VS Code's "open the website?" question), then `waiting`. */
  phase: 'starting' | 'waiting';
  settle(outcome: SignInOutcome): void;
  /** ChatGPT: the wait the welcome shares (`waitForCodexSignIn`), with Home's own give-up after 2 minutes. */
  wait?: CodexSignInWait;
}

/** The welcome's Claude sign-in, as Home uses it; a test passes its own. */
export interface ClaudeSignIn {
  setupStatus(): Promise<Pick<SetupStatus, 'runnable' | 'binaryPath' | 'authenticated'>>;
  begin: typeof beginClaudeLogin;
  cancel: typeof cancelClaudeLogin;
}

const CLAUDE_SIGN_IN: ClaudeSignIn = {
  setupStatus: () => getSetupStatus({ refresh: true }),
  begin: beginClaudeLogin,
  cancel: cancelClaudeLogin,
};

export interface GuidanceDependencies {
  context: vscode.ExtensionContext;
  store: GuidanceStore;
  appRun?: string;
  folder: vscode.WorkspaceFolder | undefined;
  runtimeAvailability(runtimeId: AgentId): Promise<RuntimeAvailability>;
  /** Sprint 181: heard when any AI's readiness answer changes, never for one that stayed the same. */
  onDidChangeReadiness(listener: (change: ReadinessChange) => void): vscode.Disposable;
  startChat(request: ChatStartRequest): Promise<void>;
  startCodexSignIn(onStatus: (state: string) => void, onEnd?: (end: LoginPollEnd) => void): Promise<string | null>;
  stopCodexSignIn(): Promise<void>;
  /** The board's Give, for the sample's card; null without a board. */
  give(cardId: string, runtimeId: AgentId): Promise<{ ok: boolean; message?: string } | null>;
  hasWorkingTurn(): boolean;
  setStartingPlace(places: StartingPlacesByAgent, hasAbout: boolean, readyRequest: StartingReadyRequest | null): void;
  onTurnAccepted(listener: (turn: AcceptedTurn) => void): vscode.Disposable;
  onChatOrigin(listener: (origin: ChatOrigin) => void): vscode.Disposable;
  /** Sprint 142 (R5b): open a chat on the AI's sheet by its id. */
  openConversation?(conversationId: string): Promise<void>;
  /** Sprint 156: Claude's sign-in, the welcome's own functions unless a test passes its own. */
  claudeSignIn?: ClaudeSignIn;
}

/** Sprint 183 PR 8: what the projects host reads for whether this project's ready request is due (Home's own reads). */
export type ReadySourceInput = Pick<HomeGuidanceInput, 'folderUri' | 'foundBy' | 'chatIndex' | 'handoffs'>;

/** What Home's host read for its own state, passed in so nothing is read twice. */
export interface HomeGuidanceInput {
  folderUri: string;
  folderPath: string;
  projectName: string;
  empty: boolean;
  whatMoved: boolean;
  foundBy: 'opened' | 'recent' | 'chats' | null;
  chatIndex: ChatIndexEntry[] | undefined;
  handoffs: readonly CardHandoffRecordV1[];
  /** Root-level files the counts leave out: Ritemark's pointer CLAUDE.md. */
  skipAtRoot: ReadonlySet<string>;
}

export class GuidanceHost implements vscode.Disposable {
  private readonly store: GuidanceStore;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires when Home's card may have changed: a sign-in, a press, a send. */
  readonly onDidChange = this.changed.event;
  private readonly origins = new Map<string, ChatOrigin>();
  /** Sprint 156: the sign-ins running from Home (the card's press or Ask with), by AI. */
  private readonly signings = new Map<AgentId, HomeSignIn>();
  /** Each AI's sign-in page, kept for "Open the page again", as the welcome keeps it. */
  private readonly signInPages: Partial<Record<AgentId, string>> = {};
  /** Sprint 156: "Open the page again" had no page to open, or it didn't open: the welcome's line, while it waits. */
  private reopenProblem: string | null = null;
  /** Sprint 156: the AI the card last named while it waited, so its Cancel and "Open the page again" act on that one. */
  private cardSigningAi: AgentId | null = null;
  private aiCache: { at: number; states: Partial<Record<AgentId, AiState>> } | null = null;
  private readyProblem: string | null = null;
  /**
   * Sprint 156: why Home's last sign-in to an AI ended (the welcome's reason). On the card's problem line while the card
   * names that AI and asks it to sign in; the next press, or a sign-in that makes it ready, takes it away (the Experience
   * lead, ritemark-dev f85e188).
   */
  private signInFailure: { ai: AgentId; line: string } | null = null;
  /** #926: the projects whose `ready_card_shown` is being sent or was sent from this window, so redraws send it once. */
  private readonly shownCounting = new Set<string>();
  /** #926: a card shown while an AI's check still ran, by project: its latest show, counted when the wait ends. */
  private readonly shownPending = new Map<string, HomeGuidance & { card: 'ready-request' }>();
  /** Sprint 142 (R5b): when the folder's request was last sent from Home. */
  private filesPressedAt: number | null = null;
  private openingSourceLink = false;
  private placeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Sprint 183 PR 8: the project's list entry, chats and hand-offs, for the empty sheet's ready request; set by the projects host. */
  private readySource: (() => Promise<ReadySourceInput | null>) | null = null;
  /** Sprint 183 PR 8: the latest place push; an older one that finishes later posts nothing. */
  private placeGeneration = 0;
  private disposed = false;
  /** The counts line per folder, listed once and listed again only after a file is created or deleted there (QA). */
  /** The folder's file names, listed once per folder and skip set (the line is made from them on each read). */
  private readonly counts = new Map<string, Promise<{ names: string[]; more: boolean }>>();

  constructor(private readonly deps: GuidanceDependencies) {
    this.store = deps.store;
    // Sprint 156: a test launch can stage a lapsed sign-in (test channel only; no effect anywhere else)
    void seedLastReadyAiForTest(deps.context.globalState);
    // Sprint 156: a sign-in or sign-out anywhere (the AI's sheet, Settings, a terminal) or an AI's key saved: Home's
    // card reads the AIs again, so it never offers a second sign-in. A sign-in Home runs settles here too when its AI
    // reads usable, as the welcome's recheck does: the login's poll can be restarted by the AI's sheet, and a finished
    // ChatGPT login stops it, so the poll alone can't be relied on (#694). Sprint 181: the news is the hub's one event,
    // which carries the AI's new answer, so a sign-in settles on it without reading again.
    this.disposables.push(deps.onDidChangeReadiness(({ ai, readiness }) => {
      this.aiCache = null;
      this.settleIfReady(ai, readiness);
      this.changed.fire();
    }), deps.context.secrets.onDidChange((event) => {
      if (!KEY_NAMES.includes(event.key as HomeKeyName)) return;
      this.aiCache = null;
      this.changed.fire();
    }));
    madeSomething.setSink((how, afterReadyRequest) => {
      void trackEvent('made_something', { how, after_ready_request: afterReadyRequest });
    });
    this.disposables.push(
      deps.onTurnAccepted((turn) => void this.turnAccepted(turn)),
      deps.onChatOrigin((origin) => {
        // Review nit (PR #1274): the chat's own point for the same request keeps a Home origin Home's, so its chat id is
        // still saved and Home's re-press still finds it.
        const before = this.origins.get(origin.conversationId);
        const keepHome = before?.fromHome && before.readyRequest === origin.readyRequest;
        this.origins.set(origin.conversationId, keepHome ? { ...origin, fromHome: true } : origin);
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.schedulePlace()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.schedulePlace()),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === this.frontDocument()) this.schedulePlace(600);
      }),
      // Sprint 159: the counts line names decks while the `decks` flag is on; Home redraws its card when it turns
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('ritemark.features.decks')) this.changed.fire();
      }),
    );
    if (deps.folder) {
      // R15: a file the AI wrote during a turn in this window is something made; a sync client's file is not.
      const files = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(deps.folder, '**/*'));
      this.disposables.push(files, files.onDidCreate((uri) => {
        if (SKIP_DIRS.test(uri.fsPath) || path.basename(uri.fsPath).startsWith('.')) return;
        this.counts.clear();
        if (deps.hasWorkingTurn()) madeSomething.note('new_document');
        this.schedulePlace();
      }), files.onDidDelete(() => {
        this.counts.clear();
        this.schedulePlace();
      }));
    }
    this.schedulePlace(0);
  }

  // ── Home's card (R2–R6, R14) ─────────────────────────────────────────────

  async homeGuidance(
    input: HomeGuidanceInput,
    { quickLook = false, selected }: { quickLook?: boolean; selected?: GuidanceCard } = {},
  ): Promise<HomeGuidance | null> {
    // Home redraws on board changes too: the sample's starting points follow its card (experience 35, The build checked)
    this.schedulePlace();
    const key = normalizeProjectUri(input.folderUri);
    let record = this.store.project(key);
    const sample = await isSample(input.folderPath);
    const kind = readyKindOf({ empty: input.empty, sample });
    const ownChats = ownChatsOf(input, record);
    if (input.foundBy === 'opened' && !record.gone) {
      const gone = readyGoneNow({
        kind,
        ownChats,
        requestAnswered: record.chatId ? await this.answered(record.chatId) : false,
        // The sample's card goes when its task shows in Doing (experience 35, The build checked): it left To do
        sampleLeftToDo: kind === 'sample' && !(await sampleCardWaits(input.folderPath)),
      });
      if (gone) record = await this.store.updateProject(key, (current) => ({ ...current, gone }));
    }
    let card = selected ?? guidanceCard({
      whatMoved: input.whatMoved,
      readyRequest: readyRequestDue({ foundBy: input.foundBy, record, ownChats }),
      openSource: true,
      quickLook,
    });
    if (card === 'open-source' && !selected) {
      const day = localDay(new Date());
      const appRun = this.deps.appRun ?? '';
      if (this.store.read().readyShownOn === day
        || (!await this.store.homeEligible({ day, appRun }) && !await this.store.openHomePresentation(appRun).catch(() => undefined))) {
        card = null;
      }
    }
    if (card === 'quick-look') return { card, body: settingsNote, button: openSettingsLabel };
    if (card === 'what-moved' || card === 'open-source') return { card };
    if (card !== 'ready-request') return null;
    const states = await this.aiStates();
    const chosen = this.cardAiOf(record, states);
    // The card waits only for a sign-in to the AI it names, with no AI ready (answer 1); with one ready it stays usable
    const signing = chosen.ready ? undefined : this.signings.get(chosen.ai);
    this.cardSigningAi = signing ? chosen.ai : null;
    // A failure line belongs to the card that asks an AI to sign in; a card naming a ready AI has no use for it, and it
    // doesn't come back if that AI stops being ready (round 2, N1)
    if (chosen.ready) this.signInFailure = null;
    const counts = kind === 'files' ? await this.countsOf(input.folderPath, input.skipAtRoot) : null;
    const words = readyRequestWords(kind, homeAiName(chosen.ai), input.projectName, counts, chosen.ready);
    // Ask with keeps every AI in today's order, the leading one too, each with its state (the Experience lead, answer 5)
    const ais: HomeAi[] = AI_ORDER.filter((id) => states[id] !== undefined).map((id) => ({ id, name: homeAiName(id), state: states[id]! }));
    return {
      card,
      kind,
      ...words,
      ai: chosen.ai,
      aiName: homeAiName(chosen.ai),
      aiReady: chosen.ready,
      signingIn: signing?.phase ?? null,
      ais,
      keysSet: await this.keysSet(),
      // The sample's hand-over line belongs to the ready request; a card that signs in shows only its sign-in's line
      problem: chosen.ready ? this.readyProblem
        : signing ? (signing.phase === 'waiting' ? this.reopenProblem : null)
        : this.signInFailure?.ai === chosen.ai ? this.signInFailure.line : null,
    };
  }

  /**
   * #926: Home put this ready-request card on screen (its panel visible). The first time for a project, `ready_card_shown`
   * with the card's kind, whether its AI is ready and the AI it names. "Once" is a list in this computer's global state
   * (`ritemark.guidance.readyCardCounted`, by the folder's normalized URI), written after the count was sent, so a later
   * show, a Reload Window or a relaunch sends nothing more. A show while nothing may be sent (before the welcome's yes,
   * usage data off, the kill switch) sends nothing and isn't remembered: the gate decides, as for every count.
   */
  async readyCardShown(folderUri: string, guidance: HomeGuidance | null): Promise<void> {
    if (guidance?.card !== 'ready-request') return;
    await this.store.noteReadyShown(localDay(new Date()));
    const key = normalizeProjectUri(folderUri);
    if (this.shownCounting.has(key) || readyCardCounted(this.deps.context.globalState, key)) return;
    // The show is the impression, so it is always counted. While an AI's check still runs, `ai_ready` and the AI named
    // could still change: Home reads the AIs again, a settled show in the wait counts at once, and when the wait ends
    // the latest show is counted even if Home was hidden or closed meanwhile (review; Codex P1)
    if (guidance.ais.some((ai) => ai.state === 'checking')) {
      const waiting = this.shownPending.has(key);
      this.shownPending.set(key, guidance);
      if (!waiting) {
        setTimeout(() => {
          this.aiCache = null;
          this.changed.fire();
          setTimeout(() => {
            const latest = this.shownPending.get(key);
            if (latest) void this.countReadyCard(key, latest);
          }, 1_000);
        }, SHOWN_CHECK_WAIT_MS);
      }
      return;
    }
    await this.countReadyCard(key, guidance);
  }

  /** #926: send `ready_card_shown` and, once sent, remember it in its own key (`noteReadyCardCounted`). */
  private async countReadyCard(key: string, guidance: HomeGuidance & { card: 'ready-request' }): Promise<void> {
    this.shownPending.delete(key);
    if (this.shownCounting.has(key) || readyCardCounted(this.deps.context.globalState, key)) return;
    this.shownCounting.add(key);
    let sent = false;
    try {
      const provider = providerOf(guidance.ai);
      if (provider) sent = await trackEvent('ready_card_shown', { kind: guidance.kind, ai_ready: guidance.aiReady, provider });
      if (sent) await noteReadyCardCounted(this.deps.context.globalState, key);
    } finally {
      // Sent: kept, so this window never reads the store for it again; refused: the next show asks the gate again
      if (!sent) this.shownCounting.delete(key);
    }
  }

  /**
   * The AI the card names (R4): `cardAi`, which with no AI ready is the AI the card signs in to (Sprint 156,
   * `leadAi`); with no AI ready and Home signing in to one (the card's press or Ask with), that one.
   */
  private cardAiOf(record: ReadyRecord, states: Partial<Record<AgentId, AiState>>): { ai: AgentId; ready: boolean } {
    const named = cardAi({
      chosen: record.ai,
      sheetAi: sheetAi(),
      states,
      lastReady: readLastReadyAi(this.deps.context.globalState),
      canSignIn: canSignInHere(states, readAgentRuntimePreference()),
    });
    if (named.ready) return named;
    const signing = this.signings.has(named.ai) ? named.ai : this.signings.keys().next().value;
    return signing ? { ai: signing, ready: false } : named;
  }

  /**
   * The card's main part (R5): a new chat in front, sent or filled; the sample's card through the board's Give.
   * Sprint 156: with no AI ready it signs in to the card's AI, through the welcome's own flows; when that finishes the
   * same card is the ready request, and nothing is sent until it is pressed again.
   */
  async pressReadyRequest(input: HomeGuidanceInput): Promise<void> {
    const key = normalizeProjectUri(input.folderUri);
    const record = this.store.project(key);
    const kind: ReadyKind = readyKindOf({ empty: input.empty, sample: await isSample(input.folderPath) });
    const states = await this.aiStates();
    const chosen = this.cardAiOf(record, states);
    // The press is the retry: the last failure's line goes with it, and comes back only if this try fails too
    this.signInFailure = null;
    if (!chosen.ready) {
      // OpenCode's Set up opens its key sheet on the page, as Ask with does; a press that reaches here goes to Settings
      await this.signIn(input.folderUri, chosen.ai, 'home_card');
      return;
    }
    this.readyProblem = null;
    const provider = providerOf(chosen.ai);
    // Sprint 142 (R5b): a second press opens the chat the first one started; the button is never disabled for it
    const press = readyPressAction({
      kind,
      sentChat: kind === 'files' && record.chatId ? { id: record.chatId, answered: await this.answered(record.chatId) } : null,
      sinceLastPressMs: this.filesPressedAt === null ? null : Date.now() - this.filesPressedAt,
      pendingChat: kind === 'files' ? this.newestOrigin('what_is_here') : null,
      filledChat: this.newestOrigin('what_for'),
    });
    if (press.action === 'open') {
      await this.deps.openConversation?.(press.conversationId);
      return;
    }
    if (press.action === 'reveal') {
      // QA N5: the chat the first press sent comes forward on the AI's sheet, its box focused; nothing is sent again.
      // The sheet reopens a chat by its own id and writes nothing into it without `fill`.
      if (press.conversationId) await this.deps.startChat({ runtimeId: chosen.ai, text: '', send: false, conversationId: press.conversationId });
      else await vscode.commands.executeCommand('ritemark.unifiedView.focus');
      return;
    }
    if (kind === 'sample') {
      const answer = await this.deps.give(SAMPLE_CARD_ID, chosen.ai);
      if (!answer?.ok) {
        this.readyProblem = answer?.message ?? 'The task board is not open in this window, so Ritemark could not hand the task over.';
        this.changed.fire();
        return;
      }
      madeSomething.noteReadyRequestUsed();
      if (provider) void trackEvent('ready_request_used', { kind: 'module_4', provider });
      this.changed.fire();
      return;
    }
    if (kind === 'files') {
      this.filesPressedAt = Date.now();
      madeSomething.noteReadyRequestUsed();
      if (provider) void trackEvent('ready_request_used', { kind: 'what_is_here', provider });
      await this.deps.startChat({ runtimeId: chosen.ai, text: READY_REQUEST_TEXT.files, send: true, origin: 'what_is_here' });
      return;
    }
    // The empty project's request waits for the person's words; it counts when they send it (R15). A second press
    // opens the same chat, putting the request back only into an empty box (Sprint 142, R5b).
    const reopen = press.action === 'fill' ? press.conversationId : null;
    await this.deps.startChat({
      runtimeId: chosen.ai,
      text: READY_REQUEST_TEXT.empty,
      cursor: READY_REQUEST_CURSOR_EMPTY,
      send: false,
      origin: 'what_for',
      ...(reopen ? { conversationId: reopen, fill: 'if-empty' as const } : {}),
    });
  }

  /** Sprint 142 (R5b): the sheet's own id of the newest chat Home opened for this request, before send. */
  private newestOrigin(readyRequest: 'what_is_here' | 'what_for'): string | null {
    let newest: string | null = null;
    for (const origin of this.origins.values()) if (origin.fromHome && origin.readyRequest === readyRequest) newest = origin.conversationId;
    return newest;
  }

  async chooseAi(folderUri: string, ai: AgentId): Promise<void> {
    const states = await this.aiStates();
    if (states[ai] !== 'ready') return;
    await this.store.updateProject(normalizeProjectUri(folderUri), (record) => ({ ...record, ai }));
    this.changed.fire();
  }

  async hide(folderUri: string): Promise<void> {
    await this.store.updateProject(normalizeProjectUri(folderUri), (record) => ({ ...record, gone: 'hidden' }));
    this.changed.fire();
  }

  /**
   * Sign in (Claude, ChatGPT) through the welcome's own entry points; the AI is chosen once it is ready (R4).
   * Sprint 156: one sign-in per AI, from the card's press or Ask with. With no AI ready the card waits while it runs;
   * Cancel, or a declined "open the website?", puts it back as it was; a failure or a timeout puts it back with the
   * welcome's reason on its problem line, and pressing again retries. It settles from the login's own callbacks, from
   * the AI's status events when the AI reads usable, or from Home's own give-up timer, whichever comes first.
   * Sprint 156 (PR B): `from` says where it was pressed (the card's main part, or Ask with) for its two counts.
   */
  async signIn(folderUri: string, ai: AgentId, from: SignInFrom): Promise<void> {
    if (ai === 'opencode') {
      // OpenCode's Set up is the welcome's small sheet, drawn on Home; a missing or broken install goes to Settings.
      await vscode.commands.executeCommand('ritemark.aiSettings');
      return;
    }
    if (ai === 'gemini') {
      // Sprint 180 PR 6: Gemini signs in from Settings' Gemini row, Jarmo's notice first when due (the landing PR 5 built)
      await vscode.commands.executeCommand('ritemark.aiSettings', 'gemini-sign-in');
      return;
    }
    if (this.signings.has(ai)) return;
    const signing: HomeSignIn = {
      ai,
      from,
      started: false,
      phase: 'starting',
      settle: (outcome) => {
        if (this.signings.get(ai) !== signing) return;
        this.signings.delete(ai);
        signing.wait?.cancel();
        this.reopenProblem = null;
        this.aiCache = null;
        if (outcome === 'ready') {
          // Sprint 156 (PR B): the sign-in settled ready, once (this settle runs once): its finish, if it started
          this.countFinished(signing);
          void this.readyFromHome(folderUri, ai);
          return;
        }
        if (outcome !== 'stopped') this.signInFailure = { ai, line: signInProblem(PROVIDER[ai], outcome) };
        this.changed.fire();
      },
    };
    this.signings.set(ai, signing);
    // A new try: the last failure's line goes with it (the Experience lead, f85e188), and the sample's, as before
    this.signInFailure = null;
    this.readyProblem = null;
    this.reopenProblem = null;
    delete this.signInPages[ai];
    this.changed.fire();
    const current = () => this.signings.get(ai) === signing;
    const toSettings = async () => {
      signing.settle('stopped');
      await vscode.commands.executeCommand('ritemark.aiSettings');
    };
    if (ai === 'claude-code') {
      const claude = this.deps.claudeSignIn ?? CLAUDE_SIGN_IN;
      const status = await claude.setupStatus().catch(() => null);
      if (!current()) return;
      if (!status?.runnable || !status.binaryPath) return toSettings();
      if (status.authenticated) return signing.settle('ready');
      // Claude's own CLI opens the browser: the card waits at once, as the welcome's does
      signing.phase = 'waiting';
      this.changed.fire();
      // A login that can't start reports its error before it returns: that is "couldn't start", not "didn't finish"
      let launching = true;
      const started = claude.begin(status.binaryPath, {
        // Joining a login already running (Settings', the sheet's), Home asks for the page it missed
        replayUrl: true,
        onUrl: (url) => { this.signInPages[ai] = url; },
        onComplete: () => signing.settle('ready'),
        onError: () => { if (!launching) signing.settle('failed'); },
        onTimeout: () => signing.settle('timed-out'),
        onCancel: () => signing.settle('stopped'),
      });
      launching = false;
      if (started === 'failed-to-start') return signing.settle('could-not-start');
      // Claude's login has started (or Home joined one already running): the sign-in counts as started
      this.countStarted(signing);
      return;
    }
    try {
      // Signed in already (on the AI's sheet, in Settings, in another window): nothing to start, the card just redraws
      const availability = await this.deps.runtimeAvailability('codex').catch(() => null);
      if (!current()) return;
      if (availability?.usable) return signing.settle('ready');
      // The welcome's wait, shared: the poll's ready, its end (a failed login says "didn't finish" at once, round 2 N6;
      // the give-up; a stop), or Home's own give-up after 2 minutes for a poll the sheet restarted
      const wait = waitForCodexSignIn((outcome) => signing.settle(outcome));
      signing.wait = wait;
      const page = await this.deps.startCodexSignIn(wait.onStatus, wait.onEnd);
      if (!current()) return;
      if (!page) return toSettings();
      this.signInPages[ai] = page;
      wait.arm();
      if (!(await vscode.env.openExternal(vscode.Uri.parse(page)))) {
        // The "open the website?" question was answered with Cancel, or nothing could open the page: stop Codex's
        // listener, and the card is back as it was, with no line (the Experience lead, answer 2). Not a start (#690)
        if (!current()) return;
        await this.deps.stopCodexSignIn().catch(() => undefined);
        return signing.settle('stopped');
      }
      // A sign-in that ended while the question was open (ready elsewhere, a sign-out) isn't Home's: neither count
      if (!current()) return;
      // ChatGPT's page opened: the sign-in counts as started
      this.countStarted(signing);
      signing.phase = 'waiting';
      this.changed.fire();
    } catch {
      signing.settle('could-not-start');
    }
  }

  /**
   * Sprint 156 (#694): a sign-in Home runs is ready once its AI reads usable, however the news came. Sprint 181: the
   * news is the AI's announced answer, read after the sign-in's end by the runtime itself, so there is nothing to read
   * again here.
   */
  private settleIfReady(ai: AgentId, answer: Readiness): void {
    const signing = this.signings.get(ai);
    if (signing && answer.usable) signing.settle('ready');
  }

  /** Sprint 156 (PR B): a sign-in from Home has really started: `ai_signin_started`, with where it was pressed. */
  private countStarted(count: SignInCount): void {
    count.started = true;
    void trackEvent('ai_signin_started', { provider: PROVIDER[count.ai], from: count.from });
  }

  /** Sprint 156 (PR B): a sign-in from Home ended ready: `ai_signin_finished`, only when it sent its start. */
  private countFinished(count: SignInCount): void {
    if (!count.started) return;
    void trackEvent('ai_signin_finished', { provider: PROVIDER[count.ai], from: count.from });
  }

  /** The sign-in the card shows: the one to the AI it names (round 2, N3). */
  private cardSigning(): HomeSignIn | undefined {
    return this.cardSigningAi ? this.signings.get(this.cardSigningAi) : undefined;
  }

  /** Sprint 156: the card's Cancel stops waiting, as the welcome's does; the card is back as it was, with no line. */
  async cancelSignIn(): Promise<void> {
    const signing = this.cardSigning();
    if (!signing) return;
    if (signing.ai === 'claude-code') {
      if (!(this.deps.claudeSignIn ?? CLAUDE_SIGN_IN).cancel()) signing.settle('stopped');
      return;
    }
    await this.deps.stopCodexSignIn().catch(() => undefined);
    signing.settle('stopped');
  }

  /**
   * Sprint 156: "Open the page again" opens the sign-in's page again, as the welcome's does. Never silent (#694): with
   * no page to open, or a page that didn't open, the welcome's line says so under the row.
   */
  async reopenSignIn(): Promise<void> {
    const signing = this.cardSigning();
    if (!signing) return;
    const page = this.signInPages[signing.ai];
    const opened = page ? await Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(page))).catch(() => false) : false;
    if (this.cardSigning() !== signing) return;
    this.reopenProblem = opened ? null : homeReopenNotOpened(PROVIDER[signing.ai]);
    this.changed.fire();
  }

  /**
   * Sprint 156: an AI made ready from Home is chosen on the card (R4), is the AI last seen ready, and becomes the AI
   * for new chats, as the welcome's choice does, so the status bar names it; a chat that is open keeps its AI (the
   * Experience lead, answer 8). Any failure line has done its job. Says whether the AI read ready (OpenCode's finish).
   */
  private async readyFromHome(folderUri: string, ai: AgentId): Promise<boolean> {
    this.signInFailure = null;
    this.aiCache = null;
    let states = await this.aiStates();
    if (states[ai] !== 'ready' && ai === 'codex') {
      // A ChatGPT login that just finished restarts its runtime; read once more before giving up on it
      await new Promise((resolve) => setTimeout(resolve, 1500));
      this.aiCache = null;
      states = await this.aiStates();
    }
    const ready = states[ai] === 'ready';
    if (ready) {
      await noteLastReadyAi(this.deps.context.globalState, ai);
      await saveAiForNewChats(ai);
      await this.chooseAi(folderUri, ai);
    }
    this.changed.fire();
    return ready;
  }

  /**
   * OpenCode's keys from the shared sheet: stored as the welcome and Settings store them (secrets only). Sprint 156
   * (PR B): `from` is where the sheet was opened, the card's main part (Set up OpenCode leading) or Ask with.
   */
  async saveKeys(folderUri: string, keys: Partial<Record<HomeKeyName, string>>, from: SignInFrom): Promise<{ ok: boolean; message: string | null }> {
    const entries = Object.entries(keys).map(([name, value]) => [name, (value ?? '').trim()] as const).filter(([, value]) => value);
    if (entries.length === 0 && !Object.values(await this.keysSet()).some(Boolean)) return { ok: false, message: 'Add at least one key to use OpenCode.' };
    for (const [name, value] of entries) await this.deps.context.secrets.store(name, value);
    // OpenCode is set up, not signed in: keys saved from Home are its sign-in's start (a Save that stored none isn't),
    // and OpenCode reading ready after the save is its finish (it has no login to settle)
    const count: SignInCount = { ai: 'opencode', from, started: false };
    if (entries.length > 0) this.countStarted(count);
    // OpenCode set up from Home is ready from Home, as a sign-in is (Sprint 156)
    if (await this.readyFromHome(folderUri, 'opencode')) this.countFinished(count);
    return { ok: true, message: null };
  }

  /** Claim or restore the release presentation immediately before posting to a visible Home. */
  async presentOpenSource(): Promise<boolean> {
    const day = localDay(new Date());
    if (this.store.read().readyShownOn === day) return false;
    const appRun = this.deps.appRun ?? '';
    // A failing read of the markers fails closed, as reserveHomePresentation does (review round 2): no card, Home still draws.
    return await this.store.reserveHomePresentation({ day, appRun }) || Boolean(await this.store.openHomePresentation(appRun).catch(() => undefined));
  }

  async actOnOpenSource(action: OpenSourceAction): Promise<boolean> {
    if (this.openingSourceLink) return false;
    this.openingSourceLink = true;
    try {
      if (action !== 'dismiss') {
        const command = action === 'star' ? HELP_GITHUB_COMMAND : HELP_DISCUSSIONS_COMMAND;
        if (!await vscode.commands.executeCommand<boolean>(command)) return false;
      }
      if (action !== 'discussions') await this.store.endHomePresentation(action);
      return true;
    } finally {
      this.openingSourceLink = false;
    }
  }

  // ── Turns and origins (R6, R15) ──────────────────────────────────────────

  private async turnAccepted(turn: AcceptedTurn): Promise<void> {
    // Sprint 183 PR 8: a sent message can end the ready request, on the empty sheet too: read it again once the chat is listed
    this.schedulePlace(1500);
    const origin = this.origins.get(turn.clientConversationId);
    if (!origin || turn.fromTask) {
      this.changed.fire();
      return;
    }
    this.origins.delete(turn.clientConversationId);
    const provider = providerOf(turn.runtimeId);
    if (origin.readyRequest && this.deps.folder) {
      // Only Home uses the saved chat id to reopen a request.
      if (origin.fromHome) {
        await this.store.updateProject(normalizeProjectUri(this.deps.folder.uri.toString()), (record) => ({ ...record, chatId: turn.conversationId }));
      }
      // Home's file request already counts at the press. The chat counts on send, as does Home's empty-project fill
      // (fix: ready request from the chat counts, 11 Dec 2026).
      if (!origin.fromHome || origin.readyRequest === 'what_for') {
        madeSomething.noteReadyRequestUsed();
        if (provider) void trackEvent('ready_request_used', { kind: origin.readyRequest, provider });
      }
    }
    if (origin.startingPoint && provider) {
      void trackEvent('starting_point_used', {
        place: origin.startingPoint.place,
        edited: turn.text.trim() !== origin.startingPoint.text.trim(),
        provider,
      });
    }
    this.changed.fire();
  }

  // ── The empty sheet's starting place (R8) ────────────────────────────────

  /** Sprint 183 PR 8: the projects host passes how to read the project's entry, chats and hand-offs. */
  setReadySource(source: () => Promise<ReadySourceInput | null>): void {
    if (this.disposed) return;
    this.readySource = source;
    this.schedulePlace(0);
  }

  /** Sprint 183 PR 8: read the empty sheet's place again (the chat index changed). */
  refreshPlace(): void {
    if (this.disposed) return;
    this.schedulePlace();
  }

  /**
   * Sprint 183 PR 8 (experience 35, "After 2.4", point 2): whether this project's ready request is due, by Home's own
   * rule, so the empty sheet offers it first wherever the person is. Read only: Home records why it went.
   */
  private async readyDueHere(folderUri: string, kind: ReadyKind, sampleProject: boolean): Promise<boolean> {
    // Gone for good (answered, a chat of the person's own, hidden): nothing more to read
    if (!this.readySource || this.store.project(normalizeProjectUri(folderUri)).gone) return false;
    const input = await this.readySource().catch(() => null);
    if (!input) return false;
    const record = this.store.project(normalizeProjectUri(input.folderUri));
    const ownChats = ownChatsOf(input, record);
    if (!readyRequestDue({ foundBy: input.foundBy, record, ownChats })) return false;
    // The sample's task left To do (handed over): its request is answered, as Home's card reads it
    if (sampleProject && kind !== 'sample') return false;
    return !readyGoneNow({
      kind,
      ownChats,
      requestAnswered: record.chatId ? await this.answered(record.chatId) : false,
      sampleLeftToDo: false,
    });
  }

  private schedulePlace(delay = 150): void {
    if (this.placeTimer) clearTimeout(this.placeTimer);
    this.placeTimer = setTimeout(() => {
      this.placeTimer = undefined;
      void this.pushPlace();
    }, delay);
  }

  private frontDocument(): vscode.TextDocument | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const uri = input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined;
    return uri ? vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString()) : undefined;
  }

  private frontEditor(): FrontEditor | null {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const input = tab?.input;
    if (!tab || !input) return null;
    // Home and the Task board are the project itself: nothing open (R8)
    if (input instanceof vscode.TabInputWebview && /ritemark\.(home|taskBoard)$/.test(input.viewType)) return null;
    if (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) {
      const document = this.frontDocument();
      return {
        viewType: input instanceof vscode.TabInputCustom ? input.viewType : undefined,
        fileName: path.basename(input.uri.fsPath),
        ...(document ? { words: wordCount(document.getText()) } : {}),
      };
    }
    return { viewType: 'other', fileName: tab.label };
  }

  private async pushPlace(): Promise<void> {
    const folder = this.deps.folder;
    if (!folder || this.disposed) return;
    const generation = ++this.placeGeneration;
    const root = folder.uri.fsPath;
    const [sample, sampleProject, listed, hasAbout] = await Promise.all([
      sampleCardWaits(root),
      isSample(root),
      listFileNames(root, { limit: 0 }),
      fsp.access(path.join(root, 'AGENTS.md')).then(() => true, () => false),
    ]);
    const kind = readyKindOf({ empty: listed.names.length === 0, sample });
    const due = await this.readyDueHere(folder.uri.toString(), kind, sampleProject);
    // Only the latest push posts: an older read that finished later would put back what is no longer true
    if (generation !== this.placeGeneration || this.disposed) return;
    this.deps.setStartingPlace(startingPlacesForAgents(this.frontEditor(), kind, process.platform), hasAbout, startingReadyRequest(kind, due));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async aiStates(): Promise<Partial<Record<AgentId, AiState>>> {
    if (this.aiCache && Date.now() - this.aiCache.at < AI_CACHE_MS && this.signings.size === 0) return this.aiCache.states;
    const states: Partial<Record<AgentId, AiState>> = {};
    await Promise.all(AI_ORDER.map(async (id) => {
      const availability = await this.deps.runtimeAvailability(id).catch(() => null);
      if (!availability || availability.state === 'disabled') return;
      states[id] = availability.usable ? 'ready'
        : this.signings.has(id) || availability.state === 'auth-in-progress' ? 'signing-in'
        : availability.state === 'checking' ? 'checking'
        : id === 'opencode' || availability.state !== 'needs-auth' ? 'set-up'
        : 'sign-in';
    }));
    this.aiCache = { at: Date.now(), states };
    return states;
  }

  private async keysSet(): Promise<Record<HomeKeyName, boolean>> {
    const entries = await Promise.all(KEY_NAMES.map(async (name) => [name, Boolean(await this.deps.context.secrets.get(name))] as const));
    return Object.fromEntries(entries) as Record<HomeKeyName, boolean>;
  }

  /** The request's chat has a completed answer: the AI's reply finished, neither refused nor failed (R6). */
  private async answered(conversationId: string): Promise<boolean> {
    const file = path.join(this.deps.context.globalStorageUri.fsPath, 'conversations', 'v1', 'records', `${conversationId}.json`);
    try {
      const record = JSON.parse(await fsp.readFile(file, 'utf8')) as { events?: Array<{ kind?: string; terminalStatus?: string }> };
      return (record.events ?? []).some((event) => event.kind === 'assistant-message' && event.terminalStatus === 'completed');
    } catch {
      return false;
    }
  }

  /**
   * The counts line, from names alone (never a file's contents, never a fetch of an online-only file), listed once
   * per folder and kept until the folder's watcher sees a file created or deleted, so a large synced folder is not
   * walked on every Home redraw.
   */
  private countsOf(root: string, skipAtRoot: ReadonlySet<string>): Promise<string> {
    const key = `${root}\n${[...skipAtRoot].sort().join('\n')}`;
    let listed = this.counts.get(key);
    if (!listed) {
      listed = listFileNames(root, { skipAtRoot });
      listed.catch(() => this.counts.delete(key));
      this.counts.set(key, listed);
    }
    // Sprint 159: with the `decks` flag on, a .rtms (or older .deck.md) counts as a deck. The flag is read at each draw from the
    // names already listed, so turning it over never walks the folder again.
    const decks = isEnabled('decks');
    return listed.then((names) => countsLine(names.names, names.more, { decks }));
  }

  dispose(): void {
    this.disposed = true;
    if (this.placeTimer) clearTimeout(this.placeTimer);
    for (const signing of this.signings.values()) signing.wait?.cancel();
    madeSomething.setSink(null);
    this.changed.dispose();
    this.disposables.forEach((disposable) => disposable.dispose());
  }
}

/** The project's chats that are neither the card's request nor a task's hand-off: one of them ends the ready request (R6). */
function ownChatsOf(input: Pick<HomeGuidanceInput, 'folderUri' | 'chatIndex' | 'handoffs'>, record: ReadyRecord): number {
  const scopeId = resolveProjectScope({ folderUris: [input.folderUri] }).scopeId;
  const taskChats = new Set(input.handoffs.flatMap((handoff) => (handoff.conversationId ? [handoff.conversationId] : [])));
  return (input.chatIndex ?? []).filter((entry) => entry.scopeId === scopeId && entry.conversationId !== record.chatId && !taskChats.has(entry.conversationId)).length;
}

/** The sample: the project holding the sample's card `m4d7r2` (R3); read by name, never opened. */
async function isSample(folderPath: string): Promise<boolean> {
  try {
    const names = await fsp.readdir(path.join(folderPath, '.ritemark', 'tasks'));
    return names.some((name) => name === `${SAMPLE_CARD_ID}.md` || name.startsWith(`${SAMPLE_CARD_ID}-`));
  } catch {
    return false;
  }
}

/**
 * The sample's starting points while its card `m4d7r2` still waits in To do; once it has run (Doing, Review, Done),
 * the sample is a project like any other (experience 35, The build checked, 26 October). Read from the card's
 * front matter only.
 */
async function sampleCardWaits(folderPath: string): Promise<boolean> {
  try {
    const dir = path.join(folderPath, '.ritemark', 'tasks');
    const name = (await fsp.readdir(dir)).find((entry) => entry === `${SAMPLE_CARD_ID}.md` || entry.startsWith(`${SAMPLE_CARD_ID}-`));
    if (!name) return false;
    const head = (await readLocalText(path.join(dir, name))).slice(0, 2048);
    return /^stage:\s*['"]?todo['"]?\s*$/m.test(head);
  } catch {
    return false;
  }
}

/** The AI the sheet uses for new chats (R4). */
export function sheetAi(): AgentId | undefined {
  const value = vscode.workspace.getConfiguration('ritemark.ai').get<string>('selectedAgent');
  return isAgentId(value) ? value : undefined;
}
