import { pastedImage } from './composerPaste';
import { VoiceDictationControl, getLanguageName } from '../VoiceDictationButton';
import { useVoiceDictation, type DictationState } from '../../hooks/useVoiceDictation';
import { onMessage, sendToExtension } from '../../bridge';
import { dictationHoldsSend, joinDictatedText } from './dictatedText';
import { PromptRecordBar } from './PromptRecordBar';
import { boxTakesFocus, cancelledValue, finishAction, recordBarView, startSession, type DictationSession, type RecordBarFinish } from './recordBar';
/**
 * ChatInput — shared textarea + Send/Stop buttons for both agent modes.
 * Supports file attachments (images, PDFs, text files) when Claude Code agent is selected.
 * Supports @ agent mentions with autocomplete, slash commands, and drag-and-drop file paths.
 */

import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { Button } from '../ui/button';
import { Icon } from '../ui/Icon';
import { fileIconOf } from '../../lib/fileIcon';
import { Tooltip } from '../ui/tooltip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '../ui/select';
import { useAISidebarStore, useActiveConversation } from './store';
import { policyOf } from './conversationState';
import { SelectedContextTab } from './SelectedContextTab';
import {
  AIFirstUseDisclosure,
  AIInformationDialog,
  useAIInformationDisclosure,
} from './AIInformation';
import { includesBrowserContext, resolveAIIdentity, skipsBrowserContext } from './aiDisclosure';
import { defaultCodexModelId, modelDisplayName } from './modelPresentation';
import { composerEffortCapability, composerModelItems, composerOpenCodeModels, type ComposerModelCatalogs } from './composerModels';
import { shouldQueueInsteadOfSend } from './composerQueue';
import { sendButtonClass } from './sendButtonClass';
import { canSignInFromComposer, composerSendMode } from './composerSignIn';
import { queueFor } from './promptQueue';
import { QueuePanel } from './QueuePanel';
import { composerBounds, forgetComposerHeight, rememberComposerHeight, rememberedComposerHeight } from '../comment/ResizableComposer';
import { ComposerResizeHandle } from './ComposerResizeHandle';
import { dragCeiling } from './composerResize';
import { ModelMenu, type ModelMenuGroup } from './ModelMenu';
import { roleIdOfConversation } from './team/teamModel';
import { EFFORT_LABELS, MODE_WORDS, modeLine, planFirstPlaceholder, type ComposerModeValue } from './composerWords';
import { askPlaceholder } from '../../../../src/runtime/composerPlaceholder';
import { isAgentId } from '../../../../src/runtime/registry';
import { deriveRuntimeAvailabilities, RUNTIME_LABELS } from './runtimeAvailability';
import { AgentMentionPopup, type AgentMentionPopupHandle } from './AgentMentionPopup';
import { FaceAvatar } from './team/FaceAvatar';
import { unavailableWords } from '../tasks/giveRoles';
import { AGENTS } from '../../../../src/agent/types';
import type { TeamRoleV1 } from '../../../../src/roles/teamTypes';
import { SlashCommandPopup, type SlashCommandPopupHandle } from './SlashCommandPopup';
import { type AgentDefinition, parseMentions, findAgent } from './agentRegistry';
import { type SlashCommand, type CommandAction, parseCommand, chatCommands } from './slashCommands';
import type { AgentId, FileAttachment, PickChatFilesMessage } from './types';
import { currentSlideChipLabel, currentSlideChipTooltip, type SlideAtSend } from '../../../../src/decks/currentSlide';
import { signInProblem } from '../../../../src/welcome/words';
import { browserOpened, REOPEN_ACTION, REOPEN_PROMPT, reopenTip } from '../welcome/welcomeCopy';

import { vscode } from '../../lib/vscode';
import { classifyFile, rebuildPickedFile } from './chatAttachments';
import type { PickedChatFile } from '../../../../src/views/chatAttachmentProtocol';

let attachmentIdCounter = 0;
let pathChipIdCounter = 0;

/** Max text file size (500KB — larger files should be read by the agent from disk) */
const MAX_TEXT_SIZE = 512 * 1024;

/** Sprint 122: the chat composer's slot in the per-surface session height. */
const CHAT_COMPOSER_SURFACE = 'agent-chat';
/** Two lines when empty, as before. */
const CHAT_COMPOSER_BOUNDS_ROWS = 2;
/** Floor and ceiling from Sprint 117's composer bounds, measured for this field:
 *  `leading-relaxed` (1.625) text and `py-2.5` (2 × 10 px) padding, no border. */
const CHAT_COMPOSER_BOUNDS = composerBounds({ minRows: CHAT_COMPOSER_BOUNDS_ROWS, lineHeightEm: 1.625, chromePx: 20 });
/** A dragged-tall composer still leaves this much of the conversation in view. */
const CHAT_TRANSCRIPT_STRIP_PX = 72;

/** Dropped file path chip */
interface PathChip {
  id: string;
  path: string;
  isFolder: boolean;
}

function readFileAsBase64(file: File): Promise<{ data: string; mediaType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const [header, data] = result.split(',');
      const mediaType = header.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
      resolve({ data, mediaType });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

/** Extract file path from VS Code URI or plain path */
function extractPath(uri: string): string {
  // VS Code file URIs: file:///Users/foo/bar.md
  if (uri.startsWith('file://')) {
    try {
      const url = new URL(uri);
      return decodeURIComponent(url.pathname);
    } catch {
      return uri.replace('file://', '');
    }
  }
  return uri;
}

/** Get relative path from workspace if possible */
function getDisplayPath(fullPath: string): string {
  // Try to make path relative to common prefixes
  // This is a simple heuristic — works for most cases
  const parts = fullPath.split('/');
  const projectIdx = parts.findIndex((p) =>
    ['src', 'lib', 'components', 'extensions', 'webview', 'docs'].includes(p)
  );
  if (projectIdx > 0) {
    return parts.slice(projectIdx).join('/');
  }
  // Fall back to just filename + parent
  if (parts.length > 2) {
    return parts.slice(-2).join('/');
  }
  return fullPath;
}

// The model and permission menus open inside the conversation column — it is
// their collision boundary — and are no wider than the room it gives them, so
// the thread rail beside the column covers nothing. A menu is never narrower
// than 8rem, though: in a side bar under about 195 px it runs on over the rail,
// which is why it sits one layer above it (rail z-60, menus z-70).
const COMPOSER_MENU = 'z-[70] max-w-[var(--radix-select-content-available-width)]';

// The footer's icon buttons: 28 px, 24 px in the compact footer (the smallest
// target the composer allows).
const FOOTER_ICON_BUTTON = 'size-7 rounded p-0 focus-visible:ring-2 max-[531px]:size-6';
const STOP_BUTTON_STYLE = 'border border-[var(--r-hairline)] bg-[var(--r-surface-soft)] text-[var(--r-ink-body)] hover:bg-[var(--r-surface-muted)] hover:text-[var(--r-ink-body)]';
const STOP_ICON = <Icon name="stop" weight="fill" size={14} tone="inherit" className="size-3.5" />;
// The webview is one pixel narrower than the sidebar.
const ROLE_FOOTER_ONE_ROW = '(min-width: 239px)';

interface ChatInputProps {
  /**
   * Requests the host to open the report window (#317). Owned by AISidebar,
   * which mounts the one ReportDialog instance outside the view switch so it
   * survives onboarding/setup states where ChatInput itself isn't rendered.
   */
  onReport: () => void;
  /**
   * The conversation column this composer sits in. The model and permission
   * menus open inside it, so the thread rail beside it never covers them.
   */
  menuBoundary: HTMLElement | null;
  /**
   * Sprint 152 (the Experience lead's check of #632): a notice about the box itself, such as the AI's check still
   * running while Send is greyed. It sits directly above the box, under the AI disclosure, so it is the one nearest
   * the box; the conversation above gets shorter at its foot and the sheet doesn't move.
   */
  notice?: ReactNode;
}

export function ChatInput({ onReport, menuBoundary, notice }: ChatInputProps) {
  const [value, setValue] = useState(() => {
    const state = useAISidebarStore.getState();
    return state.activeConversationId ? state.composerDrafts[state.activeConversationId] ?? '' : '';
  });

  // ── Sprint 99 (E5 / R14): the composer belongs to the ACTIVE thread ──
  //
  // There is one ChatInput for N threads, so its two pieces of unsent user
  // content — the queued follow-up (Sprint 74 R2, #82) and the draft text — are
  // keyed by conversation id in the store rather than held as plain component
  // state. Queue SEMANTICS are unchanged (#95 owns redesigning them); what
  // changed is that a prompt queued in thread A can never fire in thread B.
  const activeConversationId = useAISidebarStore((s) => s.activeConversationId);
  const promptQueues = useAISidebarStore((s) => s.promptQueues);
  const composerDrafts = useAISidebarStore((s) => s.composerDrafts);
  const enqueuePrompt = useAISidebarStore((s) => s.enqueuePrompt);
  const setComposerDraft = useAISidebarStore((s) => s.setComposerDraft);
  const pendingSignIn = useAISidebarStore((s) => s.composerSignIn);
  const signInFailure = useAISidebarStore((s) => s.composerSignInFailure);
  const startSignIn = useAISidebarStore((s) => s.startComposerSignIn);
  const cancelSignIn = useAISidebarStore((s) => s.cancelComposerSignIn);
  const reopenSignIn = useAISidebarStore((s) => s.reopenComposerSignIn);
  const sendAfterSignIn = useAISidebarStore((s) => s.sendAfterComposerSignIn);

  // Sprint 104 (#162): the one-slot queuedPrompt is gone — the thread has a
  // bounded visible queue. The composer never locks while items are queued.
  const queuedItems = queueFor(promptQueues, activeConversationId);
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [pathChips, setPathChips] = useState<PathChip[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hideActiveFile, setHideActiveFile] = useState(false);
  const [hideBrowserContext, setHideBrowserContext] = useState(false);
  const [showMentionPopup, setShowMentionPopup] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionPosition, setMentionPosition] = useState({ top: 0, left: 0 });
  const [mentionStartIndex, setMentionStartIndex] = useState<number | null>(null);
  const [showCommandPopup, setShowCommandPopup] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [commandPosition, setCommandPosition] = useState({ top: 0, left: 0 });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  useEffect(() => {
    const unsubscribe = onMessage((message) => {
      if (message.type === 'voice:availability') setVoiceAvailable(message.available === true);
    });
    sendToExtension('voice:availability', {});
    return unsubscribe;
  }, []);
  /** #1217: the recording in progress: what the box held before it and the words it put in (✕ Cancel takes them out). */
  const dictationSessionRef = useRef<DictationSession | null>(null);

  const insertDictation = useCallback((text: string) => {
    const field = textareaRef.current;
    if (dictationSessionRef.current && text.trim()) dictationSessionRef.current.inserted.push(text.trim());
    setValue(current => {
      const start = field?.selectionStart ?? current.length;
      const end = field?.selectionEnd ?? start;
      const result = joinDictatedText(current, text, start, end);
      requestAnimationFrame(() => { if (field) { field.focus(); field.setSelectionRange(result.cursor, result.cursor); } });
      return result.value;
    });
  }, []);

  // #1217: the prompt box holds its own dictation, so its record bar can stop, cancel and send it. Sprint 182 PR 2b (the
  // Experience lead): while the microphone is busy, Send waits.
  const dictation = useVoiceDictation(getLanguageName, insertDictation, voiceAvailable && !pendingSignIn);
  const dictating = dictation.state !== 'idle' && dictation.state !== 'error';
  const recordBar = recordBarView(dictation.state);
  // How the recording ends: Send sends once the words are in, Stop puts the cursor after them, Cancel takes them out
  const [dictationFinish, setDictationFinish] = useState<RecordBarFinish>(null);
  const previousDictationStateRef = useRef<DictationState>(dictation.state);
  useEffect(() => {
    // A new recording starts from the box as it is now
    if (dictation.state === 'preparing' && !dictationSessionRef.current) {
      dictationSessionRef.current = startSession(value);
      setDictationFinish(null);
    }
  }, [dictation.state, value]);

  const mentionPopupRef = useRef<AgentMentionPopupHandle>(null);
  const commandPopupRef = useRef<SlashCommandPopupHandle>(null);

  const activeConversation = useActiveConversation();
  const {
    pendingRuntime,
    isStreaming,
    agentConversation,
    codexConversation,
    selectedModel,
    codexSelectedModel,
    opencodeSelectedModel,
    geminiSelectedModel,
  } = activeConversation;
  // Sprint 180 PR 6: Gemini's models as agy names them (the model menu's Gemini group)
  const geminiModels = useAISidebarStore((s) => s.geminiModels);
  const sendGeminiMessage = useAISidebarStore((s) => s.sendGeminiMessage);
  const isOnline = useAISidebarStore((s) => s.isOnline);
  const runtimeCapabilities = useAISidebarStore((s) => s.runtimeCapabilities);
  const browserShareQuestion = useAISidebarStore((s) => s.browserShareQuestion);
  const thinkingEffortCapabilities = useAISidebarStore((s) => s.thinkingEffortCapabilities);
  const thinkingEffortNotice = useAISidebarStore((s) => activeConversationId
    ? s.thinkingEffortNotices[activeConversationId] ?? null
    : null);
  const composerThinkingEffortEnabled = useAISidebarStore((s) => s.composerThinkingEffortEnabled);
  const agents = useAISidebarStore((s) => s.agents);
  const models = useAISidebarStore((s) => s.models);
  const codexModels = useAISidebarStore((s) => s.codexModels);
  const agenticEnabled = useAISidebarStore((s) => s.agenticEnabled);
  const selectRuntimeModel = useAISidebarStore((s) => s.selectRuntimeModel);
  const setPendingRuntime = useAISidebarStore((s) => s.setPendingRuntime);
  const setThinkingEffort = useAISidebarStore((s) => s.setThinkingEffort);
  const clearThinkingEffortNotice = useAISidebarStore((s) => s.clearThinkingEffortNotice);
  const sendAgentMessage = useAISidebarStore((s) => s.sendAgentMessage);
  const cancelRequest = useAISidebarStore((s) => s.cancelRequest);
  const discoveredAgents = useAISidebarStore((s) => s.discoveredAgents);
  const discoveredCommands = useAISidebarStore((s) => s.discoveredCommands);
  const requestPinAgent = useAISidebarStore((s) => s.requestPinAgent);
  const pinnedAgent = useAISidebarStore((s) => s.pinnedAgent);
  const pinnedAgentContent = useAISidebarStore((s) => s.pinnedAgentContent);
  const pinnedAgentDismissal = useAISidebarStore((s) => s.pinnedAgentDismissal);
  const setPinnedAgent = useAISidebarStore((s) => s.setPinnedAgent);
  // Sprint 186 R8: @Writer runs this message as that role; the chip shows it until it is sent.
  const mentionedRole = useAISidebarStore((s) => (s.mentionedRole && s.mentionedRole.conversationId === s.activeConversationId
    ? s.teamRoles.find((r) => r.id === s.mentionedRole!.roleId) ?? null
    : null));
  const setMentionedRole = useAISidebarStore((s) => s.setMentionedRole);
  const sendToRole = useAISidebarStore((s) => s.sendToRole);
  const clearPinnedAgentContent = useAISidebarStore((s) => s.clearPinnedAgentContent);
  const clearPinnedAgentDismissal = useAISidebarStore((s) => s.clearPinnedAgentDismissal);
  const activeFilePath = useAISidebarStore((s) => s.activeFilePath);
  const activeFileLabel = useAISidebarStore((s) => s.activeFileLabel);
  const activeSlide = useAISidebarStore((s) => s.activeSlide);
  // Determine if active file context chip should show
  // Don't show if: no active file, user dismissed it, or it's already in manual path chips
  const showActiveFileChip = activeFilePath && !hideActiveFile &&
    !pathChips.some((p) => p.path === activeFilePath || p.path.endsWith('/' + activeFilePath));
  // 17 November: a deck's slide, as the chip shows it. A message carries exactly that slide (`slideAtSend`), also when
  // it waits in the queue; none when the chip shows none (dismissed, or the deck attached whole as a path chip).
  const activeChipSlide = activeSlide && activeSlide.slides.length > 0 ? activeSlide : null;
  const slideAtSend = useMemo<SlideAtSend | null>(
    () => (showActiveFileChip && activeChipSlide && activeFilePath ? { path: activeFilePath, slide: activeChipSlide } : null),
    [showActiveFileChip, activeChipSlide, activeFilePath],
  );
  const currentBrowserContext = useAISidebarStore((s) => s.currentBrowserContext);
  // Selection state — needed to stack the queue notch under SelectedContextTab
  // without a visible seam (Sprint 74 R2 notch-stack rule).
  const selection = useAISidebarStore((s) => s.selection);

  // Merge built-in + discovered commands
  // Sprint 186 R9 (review of #1265): a typed command is read against THIS chat's list, the one the / popup shows
  const chatReach = useAISidebarStore((s) => (s.activeConversationId ? s.reachByConversation[s.activeConversationId]?.[pendingRuntime.runtimeId] : undefined));
  const allCommands = useMemo(() => chatCommands(discoveredCommands, chatReach, pendingRuntime.runtimeId), [discoveredCommands, chatReach, pendingRuntime.runtimeId]);

  const sendCodexMessage = useAISidebarStore((s) => s.sendCodexMessage);
  const sendOpenCodeMessage = useAISidebarStore((s) => s.sendOpenCodeMessage);
  const codexStatus = useAISidebarStore((s) => s.codexStatus);
  const setupStatus = useAISidebarStore((s) => s.setupStatus);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  const opencodeEnabled = useAISidebarStore((s) => s.opencodeEnabled);
  const byokProviderModels = useAISidebarStore((s) => s.byokProviderModels);
  const openAgentSettings = useAISidebarStore((s) => s.openAgentSettings);
  // Sprint 180 PR 6: Gemini's readiness, as the host sends it
  const geminiAvailability = useAISidebarStore((s) => s.geminiAvailability);
  const runtimeHydration = useAISidebarStore((s) => s.runtimeHydration);

  // Route by pendingRuntime so switching provider mid-session takes effect immediately
  const isClaudeCode = pendingRuntime.runtimeId === 'claude-code';
  const isCodex = pendingRuntime.runtimeId === 'codex';
  const isOpenCode = (pendingRuntime.runtimeId as string) === 'opencode';
  const isGemini = pendingRuntime.runtimeId === 'gemini';
  const isAgentMode = isAgentId(pendingRuntime.runtimeId);
  const runtimeAvailabilities = useMemo(() => deriveRuntimeAvailabilities({
    runtimeHydration,
    geminiAvailability: geminiAvailability ?? undefined,
    setupStatus,
    codexStatus,
    opencodeEnabled,
    acpProviders,
    byokProviderModels,
  }), [runtimeHydration, geminiAvailability, setupStatus, codexStatus, opencodeEnabled, acpProviders, byokProviderModels]);
  const operationalStatus = runtimeAvailabilities[pendingRuntime.runtimeId];
  const signedInBefore = useAISidebarStore((s) => s.signedInBefore.includes(pendingRuntime.runtimeId));
  const firstSignIn = operationalStatus.state === 'needs-auth' && !signedInBefore;
  const sendMode = composerSendMode(pendingRuntime.runtimeId, runtimeAvailabilities, Boolean(pendingSignIn));
  const signInSend = sendMode !== 'send';
  // Sprint 186 R8: a role runs on its own AI (or this chat's, when it names none); one not ready is greyed in @.
  const roleSendRuntime = useAISidebarStore((s) => s.roleSendRuntime);
  const roleReach = (role: TeamRoleV1): { usable: boolean; ai: string; note?: string } => {
    // Review of #1260 (E): the AI of the chat the message would land in, not this one's.
    const runtimeId = roleSendRuntime(role.id) ?? pendingRuntime.runtimeId;
    const availability = runtimeAvailabilities[runtimeId];
    const ai = AGENTS[runtimeId]?.label ?? runtimeId;
    return availability?.usable ? { usable: true, ai } : { usable: false, ai, note: `${ai} · ${unavailableWords(availability ?? { state: 'unavailable' })}` };
  };
  const isRuntimeChecking = operationalStatus.state === 'checking';
  const isRuntimeError = operationalStatus.state === 'error';
  const isRuntimeOperational = operationalStatus.usable;
  // Sprint 103 R8: two-axis composer policy (legacy 'plan' mode normalized).
  const composerPolicy = policyOf(pendingRuntime);
  const composerThinkingEffort = composerThinkingEffortEnabled
    ? activeConversation.thinkingEffortByRuntime[pendingRuntime.runtimeId] ?? 'auto'
    : 'auto';
  // R6: the Plan chip renders only for runtimes with an enforceable plan contract.
  const planCapable = runtimeCapabilities[pendingRuntime.runtimeId]?.planFirst === true;
  const modeValue: ComposerModeValue = composerPolicy.planFirst && planCapable ? 'plan' : composerPolicy.autonomy === 'ask' ? 'ask' : 'auto';
  // The chip — and the disclosure's browser row — show only when the host will
  // send the page: the runtime takes browser context (capability map) and the
  // person allowed "Share with Agent?" for this tab. A declined tab shows
  // nothing; the host polls every tab, shared or not, so this check is ours.
  // Sends and queued prompts skip browser context whenever the chip is not
  // shown: the host re-reads the tab at send time, and a consent answered
  // since the last 1.5 s poll must not send a page the composer did not show.
  const showBrowserContextChip = includesBrowserContext({
    context: currentBrowserContext,
    runtimeTakesBrowserContext: runtimeCapabilities[pendingRuntime.runtimeId]?.browserContext === true,
    removedForTurn: hideBrowserContext,
  });
  // Sprint 136: a send while the share question waits lets the host wait for the answer.
  const skipBrowserContext = skipsBrowserContext({
    chipShown: showBrowserContextChip,
    removedForTurn: hideBrowserContext,
    shareQuestionWaiting: browserShareQuestion !== null,
  });
  // OpenCode zero-key check: all four provider booleans are false
  const openCodeHasNoKeys = isOpenCode && acpProviders
    && !acpProviders.google && !acpProviders.openai && !acpProviders.anthropic && !acpProviders.openrouter;
  const lastTurn = agentConversation[agentConversation.length - 1];
  const lastCodexTurn = codexConversation[codexConversation.length - 1];
  // Check both arrays — cancel routes by active turn, not by selected agent.
  //
  // Sprint 99 (E3): `agentConversation` / `codexConversation` / `isStreaming` are
  // the store's projection of the ACTIVE conversation, so Send/Stop and the queue
  // already reflect that thread alone — a background thread running does not lock
  // this composer. Do NOT "fix" this by scanning every open conversation.
  const agentRunning = (lastTurn?.isRunning ?? false) || (lastCodexTurn?.isRunning ?? false);
  const isLoading = isAgentMode ? agentRunning : isStreaming;
  // Sprint 74 R2 (#82): while an agent runs, the composer stays unlocked and
  // Enter queues the next prompt instead of sending it.
  const runtimeLabel = RUNTIME_LABELS[pendingRuntime.runtimeId];
  // The AI the line under the box and the mode's menu name: the chat's AI
  const aiLineName = isAgentMode ? runtimeLabel : 'Claude';
  const landing = useAISidebarStore((s) => s.landingPlaceholder);
  const landingText = landing
    && landing.conversationId === activeConversationId
    && landing.runtimeId === pendingRuntime.runtimeId
    && agentConversation.length === 0
    && codexConversation.length === 0
    ? landing.text
    : null;
  const normalPlaceholder = askPlaceholder(pendingRuntime.runtimeId);
  const placeholder = signInSend || firstSignIn ? normalPlaceholder : isRuntimeChecking
    ? `Checking ${runtimeLabel}…`
    : isRuntimeError
      ? `${runtimeLabel} is unavailable — try again above`
    // The Experience lead (Sprint 198, #1288): Gemini that Ritemark refused can't start; the choice is the AI, not the model
    : !isRuntimeOperational && pendingRuntime.runtimeId === 'gemini' && operationalStatus.state === 'broken'
      ? 'Gemini can\'t start. Choose another AI or use the note above.'
    : !isRuntimeOperational
      ? `${runtimeLabel} needs attention — choose another model or use the action above`
    : isLoading && isAgentMode
    ? 'Add a follow-up… (Enter queues it for when the agent finishes)'
    // Sprint 103 R8: the placeholder is the cheapest honest signal that the
    // next message runs plan-first.
    : composerPolicy.planFirst && planCapable
      ? planFirstPlaceholder(aiLineName)
      // Sprint 133 (R6): the welcome's landing, until this new chat has its first message.
      : landingText ?? normalPlaceholder;
  const hasSelectedContext = !selection.isEmpty && !!selection.text;

  const [queueFullNotice, setQueueFullNotice] = useState(false);
  const enqueueComposerItem = useCallback((displayText: string, prompt: string, mentionedAgentPaths?: string[]) => {
    if (!activeConversationId) return 'queued' as const;
    const policy = policyOf(pendingRuntime);
    const outcome = enqueuePrompt({
      conversationId: activeConversationId,
      runtimeId: pendingRuntime.runtimeId,
      autonomy: policy.autonomy,
      planFirst: policy.planFirst,
      // Model drift fix (2026-08-05): EVERY runtime freezes its model at
      // enqueue — Claude included. An absent model let the CLI fall back to
      // the user's personal ~/.claude.json and silently run a different model
      // than the UI showed.
      modelId: pendingRuntime.runtimeId === 'codex'
        ? codexSelectedModel
        : pendingRuntime.runtimeId === 'opencode'
          ? opencodeSelectedModel
          : pendingRuntime.runtimeId === 'gemini'
            // Sprint 180 PR 6 (review of #1201): a fresh Gemini chat has no pick yet: agy's first model
            ? (geminiSelectedModel || pendingRuntime.modelId || geminiModels[0]?.value || '')
            : (pendingRuntime.modelId ?? selectedModel),
      thinkingEffort: composerThinkingEffort,
      prompt,
      displayText,
      source: 'composer',
      attachments: attachments.length > 0 ? attachments : undefined,
      skipActiveFile: hideActiveFile,
      skipBrowserContext,
      mentionedAgentPaths,
      slideAtSend: hideActiveFile ? null : slideAtSend,
    });
    if (outcome === 'full') {
      setQueueFullNotice(true);
      setTimeout(() => setQueueFullNotice(false), 4000);
    }
    return outcome;
  }, [activeConversationId, pendingRuntime, codexSelectedModel, opencodeSelectedModel, composerThinkingEffort, attachments, hideActiveFile, skipBrowserContext, enqueuePrompt, slideAtSend]);


  // Build final message with path chips and pinned agent prepended
  const buildFinalPrompt = useCallback((): string => {
    let prompt = value.trim();

    // Prepend file paths if any
    if (pathChips.length > 0) {
      const pathLines = pathChips.map(
        (p) => `[${p.isFolder ? 'Folder' : 'File'}: ${p.path}]`
      );
      prompt = pathLines.join('\n') + '\n\n' + prompt;
    }

    return prompt;
  }, [value, pathChips]);

  const handleSend = useCallback((overridePrompt?: string, afterSignIn = false) => {
    // Words still being spoken aren't in the box yet: nothing is sent until dictation stops (a send with its own prompt still goes)
    if (dictationHoldsSend(dictating, overridePrompt !== undefined)) return;
    const prompt = overridePrompt ?? buildFinalPrompt();
    if (!prompt) return;
    if (!afterSignIn && signInSend) {
      if (overridePrompt === undefined && !isLoading && startSignIn(value, dictating)) {
        setShowMentionPopup(false);
        setShowCommandPopup(false);
      }
      return;
    }
    // Sprint 186 R8 (the Experience lead): @Writer takes the message to Writer's own chat, on Writer's AI. This chat
    // changes nothing; the host notes "Sent to Writer" in it.
    if (!afterSignIn && mentionedRole && overridePrompt === undefined && mentionedRole.id !== activeConversation.roleId) {
      if (!roleReach(mentionedRole).usable) return;
      if (!sendToRole(mentionedRole.id, prompt, {
        attachments: attachments.length > 0 ? attachments : undefined,
        skipActiveFile: hideActiveFile,
        skipBrowserContext,
        slideAtSend,
      })) return;
      setValue('');
      setAttachments([]);
      setPathChips([]);
      setHideActiveFile(false);
      setHideBrowserContext(false);
      setShowMentionPopup(false);
      setShowCommandPopup(false);
      return;
    }
    // Block send when OpenCode has no keys (#76)
    if (isOpenCode && openCodeHasNoKeys) return;

    // Sprint 74 R2 (#82): while the agent runs, park the prompt in the queue
    // instead of dropping the send. Auto-sent when the run completes.
    if (shouldQueueInsteadOfSend({ isLoading, isAgentMode, hasOverridePrompt: overridePrompt !== undefined })) {
      const mentioned = parseMentions(discoveredAgents, value)
        .map((m) => discoveredAgents.find((a) => a.id === m.agentId)?.filePath)
        .filter((pth): pth is string => !!pth);
      const outcome = enqueueComposerItem(value.trim() || prompt, prompt, mentioned.length > 0 ? mentioned : undefined);
      if (outcome === 'full') return; // keep the composer text — nothing was queued
      setValue('');
      setPathChips([]);
      setAttachments([]);
      setShowMentionPopup(false);
      setShowCommandPopup(false);
      // The composer height follows `value` (layout effect below), so clearing
      // the text is what shrinks it back.
      return;
    }

    if (!isOnline || isLoading || !isRuntimeOperational) return;

    // Build hidden context (agent instructions — sent to AI but not shown in chat).
    // Dismissal + new pin can both be active when switching agents A → B.
    const hiddenParts: string[] = [];
    if (pinnedAgentDismissal) {
      hiddenParts.push(`[You are no longer acting as agent: '${pinnedAgentDismissal}'. Stop acting as that agent.]`);
    }
    if (pinnedAgent) {
      if (pinnedAgentContent) {
        hiddenParts.push(`[Agent instructions — respond as this agent for the rest of this conversation]\n\n${pinnedAgentContent}`);
      } else {
        hiddenParts.push(`[You are still acting as agent: '${pinnedAgent}']`);
      }
    } else if (pinnedAgentDismissal) {
      hiddenParts.push('[From here on, respond in your default role.]');
    }
    const hiddenContext = hiddenParts.length > 0 ? hiddenParts.join('\n\n') : undefined;

    // Collect file paths for @mentioned agents so the extension can load their instructions
    // Parsed inline to avoid referencing `mentions` which is defined later in this component.
    // Parse from the prompt actually being sent (#82): on the queued auto-send path
    // `value` has already been cleared, so an @agent mention in the queued prompt would
    // otherwise be dropped. `overridePrompt` carries the queued text in that case.
    const mentionedAgentPaths = parseMentions(discoveredAgents, overridePrompt ?? value)
      .map((m) => discoveredAgents.find((a) => a.id === m.agentId)?.filePath)
      .filter((p): p is string => !!p);

    // A card-started sign-in replays the failed turn's words, even if a different
    // draft had attachments in the composer when the card was pressed.
    const sendAttachments = afterSignIn && overridePrompt !== undefined
      ? undefined : attachments.length > 0 ? attachments : undefined;
    if (isOpenCode) {
      sendOpenCodeMessage(
        prompt,
        sendAttachments,
        { skipActiveFile: hideActiveFile, slideAtSend },
      );
    } else if (isGemini) {
      // Sprint 180 PR 6: Gemini's turn, on OpenCode's ACP path
      sendGeminiMessage(
        prompt,
        sendAttachments,
        { skipActiveFile: hideActiveFile, slideAtSend },
      );
    } else if (isCodex) {
      sendCodexMessage(
        prompt,
        sendAttachments,
        pendingRuntime.mode,
        skipBrowserContext,
        hideActiveFile,
        slideAtSend,
      );
    } else {
      sendAgentMessage(prompt, sendAttachments, { skipActiveFile: hideActiveFile, skipBrowserContext, hiddenContext, mentionedAgentPaths: mentionedAgentPaths.length > 0 ? mentionedAgentPaths : undefined, slideAtSend });
    }
    setValue('');
    setAttachments([]);
    setPathChips([]);
    setHideActiveFile(false);
    setHideBrowserContext(false);
    setShowMentionPopup(false);
    setShowCommandPopup(false);
    clearPinnedAgentContent();
    clearPinnedAgentDismissal();
    // The composer height follows `value` (layout effect below), so clearing
    // the text is what shrinks it back.
  }, [signInSend, startSignIn, mentionedRole, sendToRole, roleReach, activeConversation.roleId, setHideActiveFile, setHideBrowserContext, dictating, buildFinalPrompt, attachments, isOnline, isLoading, isRuntimeOperational, isAgentMode, isClaudeCode, isCodex, isOpenCode, isGemini, openCodeHasNoKeys, hideActiveFile, skipBrowserContext, slideAtSend, pendingRuntime.mode, sendAgentMessage, sendCodexMessage, sendOpenCodeMessage, sendGeminiMessage, clearPinnedAgentContent, clearPinnedAgentDismissal, pinnedAgent, pinnedAgentContent, pinnedAgentDismissal, discoveredAgents, value]);

  useEffect(() => {
    if (!pendingSignIn?.ready || isLoading || !isRuntimeOperational) return;
    sendAfterSignIn(value, dictating, () => handleSend(pendingSignIn.limitRecovery ? pendingSignIn.text.trim() : undefined, true));
  }, [pendingSignIn, isLoading, isRuntimeOperational, sendAfterSignIn, value, dictating, handleSend]);

  function stopSignIn() {
    if (!pendingSignIn) return;
    const { text } = pendingSignIn;
    cancelSignIn();
    setValue(text);
    requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (useAISidebarStore.getState().activeConversationId !== pendingSignIn.conversationId || !field) return;
      field.focus();
      field.setSelectionRange(text.length, text.length);
    });
  }

  // #1217: when the microphone settles, ↑ Send sends (once), ■ Stop leaves the cursor at the end of the words
  useEffect(() => {
    const previous = previousDictationStateRef.current;
    const next = dictation.state;
    previousDictationStateRef.current = next;
    if (previous === next) return;
    if (next !== 'idle' && next !== 'error') return;
    const finish = dictationSessionRef.current?.finish ?? null;
    dictationSessionRef.current = null;
    setDictationFinish(null);
    const action = finishAction(previous, next, finish);
    if (action === 'send') {
      handleSend();
    } else if (action === 'cursor-end') {
      requestAnimationFrame(() => {
        const field = textareaRef.current;
        if (!field) return;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      });
    }
  }, [dictation.state, handleSend]);

  // #1238: a recording started with a click (or stopped with ■ Stop) leaves the focus on a button that just hid, so the
  // box takes it back and Esc (Cancel) and Enter (Send) work however the recording started. Only while the side bar has
  // the keyboard, so a click into the editor meanwhile keeps it there; if something else holds it (the first recording's
  // microphone prompt), the box takes it when the side bar gets it back
  useEffect(() => {
    if (!recordBar) return;
    const takeBack = () => {
      const field = textareaRef.current;
      if (field && document.hasFocus() && boxTakesFocus(document.activeElement, document.body, containerRef.current)) field.focus();
    };
    const frame = requestAnimationFrame(takeBack);
    window.addEventListener('focus', takeBack, { once: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('focus', takeBack);
    };
  }, [recordBar]);

  const finishDictation = useCallback((finish: Exclude<RecordBarFinish, null>) => {
    const session = dictationSessionRef.current;
    if (session) session.finish = finish;
    setDictationFinish(finish);
    if (finish === 'cancel') {
      // ✕ Cancel: what this recording added comes out; what was in the box before stays
      if (session) setValue(current => cancelledValue(session, current));
      dictation.cancelDictation();
      // The cursor goes to the end of what stays, so the next recording adds there, not at the start (seen in the
      // dev window: the restored text put the cursor at 0)
      requestAnimationFrame(() => {
        const field = textareaRef.current;
        if (!field) return;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      });
    } else {
      dictation.stopDictation();
    }
  }, [dictation]);

  // Sprint 74 R2 (#82): auto-send the queued prompt on the running → idle
  // transition. The ref-based transition check prevents double-sends on
  // unrelated re-renders while idle.
  //
  // Sprint 99 (R14): the "was running" memory is now PER THREAD. Without that,
  // leaving thread A while it runs and arriving at idle thread B would read as
  // A's running → idle transition and fire A's queued prompt into B. Keying the
  // memory by conversation id makes that structurally impossible, and it also
  // gives the switch-back case for free: a thread that finished in the
  // background is remembered as "was running", so returning to it sends its
  // queued prompt into that thread — where it was typed.
  // Sprint 104 (#162): the render-level auto-send effect is gone — the store's
  // maybeDrainQueue dispatches on turn completion, so BACKGROUND threads drain
  // too (the old effect only ever served the visible composer).

  // R14: switching threads swaps the draft too — the text you were typing stays
  // with the thread you were typing it in.
  const valueRef = useRef(value);
  valueRef.current = value;
  const draftsRef = useRef(composerDrafts);
  draftsRef.current = composerDrafts;
  const prevConversationIdRef = useRef(activeConversationId);
  useEffect(() => {
    const previousId = prevConversationIdRef.current;
    if (previousId === activeConversationId) return;
    prevConversationIdRef.current = activeConversationId;
    if (previousId) setComposerDraft(previousId, valueRef.current);
    setValue(activeConversationId ? (draftsRef.current[activeConversationId] ?? '') : '');
  }, [activeConversationId, setComposerDraft]);

  // Sprint 140 (R5, R8): words put in the box from outside it (a starting point, Home's ready request): the box takes
  // them, gets the focus and the cursor waits where the fill says. After the thread-switch effect, so it wins.
  const composerFill = useAISidebarStore((s) => s.composerFill);
  const takeComposerFill = useAISidebarStore((s) => s.takeComposerFill);
  const setComposerEmpty = useAISidebarStore((s) => s.setComposerEmpty);
  useEffect(() => {
    if (!composerFill || composerFill.conversationId !== activeConversationId) return;
    const { text, cursor } = composerFill;
    setValue(text);
    takeComposerFill();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(cursor, cursor);
    }));
  }, [composerFill, activeConversationId, takeComposerFill]);
  // D4: the starting points step aside while the box holds words, and come back when it is empty.
  useEffect(() => {
    setComposerEmpty(value.trim() === '');
  }, [value, setComposerEmpty]);

  const clearChat = useAISidebarStore((s) => s.clearChat);
  // Sprint 99 (R11): '/new' goes through the same cap gate as the rail's '+'.
  const requestNewThread = useAISidebarStore((s) => s.requestNewThread);
  const toggleHistoryPanel = useAISidebarStore((s) => s.toggleHistoryPanel);
  const openApiKeySettings = useAISidebarStore((s) => s.openApiKeySettings);

  // Execute a slash command action
  const executeCommandAction = useCallback(
    (action: CommandAction) => {
      switch (action) {
        case 'clear':
          clearChat();
          break;
        case 'new':
          requestNewThread();
          break;
        case 'history':
          toggleHistoryPanel();
          break;
        case 'compact':
          // Send compact instruction to agent
          if (isClaudeCode) {
            sendAgentMessage('Please compact and summarize our conversation so far, preserving key context.');
          }
          break;
        case 'help': {
          // Show help as a system message in chat
          const helpText = 'Available commands:\n' +
            '  /clear — Clear conversation\n' +
            '  /new — Start new conversation\n' +
            '  /history — Show saved conversations\n' +
            '  /compact — Compact conversation context\n' +
            '  /settings — Open settings\n' +
            '  /cancel — Cancel current request\n' +
            '  /cost — Show cost of last turn\n' +
            '  /help — Show this help';
          sendAgentMessage(helpText);
          break;
        }
        case 'settings':
          openApiKeySettings();
          break;
        case 'cancel':
          cancelRequest();
          break;
        case 'cost': {
          // Find the last completed turn's metrics
          const lastCompleted = [...agentConversation].reverse().find((t) => t.result?.metrics);
          if (lastCompleted?.result?.metrics) {
            const m = lastCompleted.result.metrics;
            const cost = m.costUsd != null ? `$${m.costUsd.toFixed(4)}` : 'N/A';
            const duration = m.durationMs ? `${(m.durationMs / 1000).toFixed(1)}s` : 'N/A';
            const model = m.model || 'unknown';
            const msg = `Last turn: ${cost} | ${duration} | ${model}`;
            sendAgentMessage(msg);
          }
          break;
        }
      }
      setValue('');
      setShowCommandPopup(false);
    },
    [clearChat, requestNewThread, toggleHistoryPanel, openApiKeySettings, cancelRequest, agentConversation, isClaudeCode, sendAgentMessage]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Forward to popup if open — popup handles navigation keys
      if (showMentionPopup && mentionPopupRef.current?.handleKeyDown(e)) {
        return;
      }
      if (showCommandPopup && commandPopupRef.current?.handleKeyDown(e)) {
        return;
      }

      // #1217: while the record bar shows, Esc is its ✕ Cancel and Enter its ↑ Send
      if (recordBar && e.key === 'Escape' && !showMentionPopup && !showCommandPopup) {
        e.preventDefault();
        finishDictation('cancel');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (recordBar === 'recording') {
          finishDictation('send');
          return;
        }
        if (dictationHoldsSend(dictating, false)) return;
        if (signInSend) {
          handleSend();
          return;
        }

        // Check if this is a complete slash command
        const parsed = parseCommand(allCommands, value);
        if (parsed) {
          if (parsed.command.action === 'custom') {
            // Custom commands are sent as slash-command prompts to the agent
            const prompt = `/${parsed.command.id}${parsed.args ? ' ' + parsed.args : ''}`;
            // Respect the running-agent queue (#82): a slash command typed while
            // the agent is running must park in the queue like any other prompt,
            // not bypass straight to send (which drops it for Claude / misroutes
            // for Codex). Auto-send re-runs it through handleSend on completion.
            if (shouldQueueInsteadOfSend({ isLoading, isAgentMode, hasOverridePrompt: false })) {
              enqueueComposerItem(prompt, prompt);
              setValue('');
              setShowCommandPopup(false);
              return;
            }
            sendAgentMessage(prompt);
            setValue('');
            setShowCommandPopup(false);
          } else {
            executeCommandAction(parsed.command.action);
          }
          return;
        }

        handleSend();
      }

      if (e.key === 'Escape') {
        setShowMentionPopup(false);
        setShowCommandPopup(false);
      }
    },
    [dictating, recordBar, finishDictation, handleSend, showMentionPopup, showCommandPopup, value, executeCommandAction, isLoading, isAgentMode, signInSend]
  );

  // Handle text changes, @ mention detection, and / command detection
  const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    const cursorPos = e.target.selectionStart;
    setValue(newValue);
    // Typed while recording: Cancel then takes out only the dictated words (#1217)
    if (dictationSessionRef.current) dictationSessionRef.current.typed = true;

    const textBeforeCursor = newValue.slice(0, cursorPos);

    // Detect / command trigger (only at start of input)
    // Show popup while typing command name (before first space)
    if (newValue.startsWith('/')) {
      const firstSpace = newValue.indexOf(' ');
      const commandPart = firstSpace === -1 ? newValue.slice(1) : null;
      if (commandPart !== null) {
        // Still typing the command name (no space yet)
        setCommandQuery(commandPart);
        setShowCommandPopup(true);
        setShowMentionPopup(false);
        setCommandPosition({ top: 0, left: 0 });
        return;
      }
    }

    // Close command popup if we're past the command trigger
    setShowCommandPopup(false);

    // Detect @ mention trigger
    // Look backwards from cursor for @
    const atIndex = textBeforeCursor.lastIndexOf('@');

    if (atIndex !== -1) {
      // Check if there's a space or start before the @
      const charBefore = atIndex > 0 ? textBeforeCursor[atIndex - 1] : ' ';
      if (charBefore === ' ' || charBefore === '\n' || atIndex === 0) {
        // Extract the query after @
        const query = textBeforeCursor.slice(atIndex + 1);
        // Show popup while typing agent name — allow letters, digits, hyphens
        if (/^[a-zA-Z0-9-]*$/.test(query)) {
          setMentionQuery(query);
          setMentionStartIndex(atIndex);
          setShowMentionPopup(true);

          // Position the popup above the cursor
          if (textareaRef.current && containerRef.current) {
            setMentionPosition({
              top: 0,
              left: 0,
            });
          }
          return;
        }
      }
    }

    // Close popup if we're not in a valid @ context
    setShowMentionPopup(false);
  }, []);

  // Handle agent selection from mention popup — uses Pin Agent flow (same as Launch Chat)
  // Removes the partial '@' text from textarea and shows the indigo pinned-agent chip instead
  const handleAgentSelect = useCallback(
    (agent: AgentDefinition) => {
      if (mentionStartIndex === null) return;

      const before = value.slice(0, mentionStartIndex);
      const cursorPos = textareaRef.current?.selectionStart ?? value.length;
      const after = value.slice(cursorPos);

      // Strip the partial '@…' text the user was typing — pinned chip replaces it
      const newValue = before + after;
      setValue(newValue);
      setShowMentionPopup(false);
      setMentionStartIndex(null);

      // Trigger Pin Agent (loads .md as hidden context, shows indigo chip)
      const discovered = discoveredAgents.find((a) => a.id === agent.id);
      if (discovered?.filePath) {
        requestPinAgent(agent.id, discovered.filePath);
      }

      // Restore cursor at the '@' position
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(mentionStartIndex, mentionStartIndex);
        }
      }, 0);
    },
    [value, mentionStartIndex, discoveredAgents, requestPinAgent]
  );

  // Sprint 186 R8: a role picked from @ runs this message as that role (one message; the chat's own role stays).
  const handleRoleSelect = useCallback(
    (role: TeamRoleV1) => {
      if (mentionStartIndex === null) return;
      const cursorPos = textareaRef.current?.selectionStart ?? value.length;
      setValue(value.slice(0, mentionStartIndex) + value.slice(cursorPos));
      setShowMentionPopup(false);
      setMentionStartIndex(null);
      setMentionedRole(role.id);
      setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(mentionStartIndex, mentionStartIndex);
      }, 0);
    },
    [value, mentionStartIndex, setMentionedRole]
  );

  // Handle mention popup close
  const handleMentionClose = useCallback(() => {
    setShowMentionPopup(false);
  }, []);

  // Handle slash command selection from popup — execute immediately
  const handleCommandSelect = useCallback(
    (command: SlashCommand) => {
      if (command.action === 'custom') {
        // Custom commands are sent as slash-command prompts to the agent
        const prompt = `/${command.id}`;
        sendAgentMessage(prompt);
        setValue('');
        setShowCommandPopup(false);
      } else {
        executeCommandAction(command.action);
      }
    },
    [executeCommandAction, sendAgentMessage]
  );

  // Handle command popup close
  const handleCommandClose = useCallback(() => {
    setShowCommandPopup(false);
  }, []);

  /** Process a File object into a FileAttachment */
  const processFile = useCallback(async (file: File): Promise<FileAttachment | null> => {
    const kind = classifyFile(file);
    if (!kind) return null;

    const id = `att-${++attachmentIdCounter}`;

    if (kind === 'text') {
      if (file.size > MAX_TEXT_SIZE) {
        console.warn(`File ${file.name} too large (${file.size} bytes), skipping`);
        return null;
      }
      const text = await readFileAsText(file);
      return { id, kind, name: file.name, data: text, mediaType: file.type || 'text/plain' };
    }

    // Image or PDF — read as base64
    const { data, mediaType } = await readFileAsBase64(file);

    if (kind === 'image') {
      const thumbnail = `data:${mediaType};base64,${data}`;
      return { id, kind, name: file.name, data, mediaType, thumbnail };
    }

    // PDF
    return { id, kind, name: file.name, data, mediaType };
  }, []);

  // Sprint 192 (#1233): every AI takes a pasted picture, as the picker and drop already do. An agent that can't get
  // pictures gets the name, and its turn says so.
  const handlePaste = useCallback(async (e: React.ClipboardEvent) => {
    const file = pastedImage(e.clipboardData?.items);
    if (!file) return;
    e.preventDefault();
    try {
      const att = await processFile(file);
      if (att) setAttachments((prev) => [...prev, att]);
    } catch (err) {
      console.error('Failed to read pasted image:', err);
    }
  }, [processFile]);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const removePathChip = useCallback((id: string) => {
    setPathChips((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const pickFiles = () => vscode.postMessage({ type: 'chat:pick-files' } satisfies PickChatFilesMessage);

  useEffect(() => {
    const handler = async (event: Event) => {
      const files = (event as CustomEvent<PickedChatFile[]>).detail;
      for (const file of files) {
        try {
          const attachment = await processFile(rebuildPickedFile(file));
          if (attachment) setAttachments((prev) => [...prev, attachment]);
        } catch (err) {
          console.error('Failed to read file:', err);
        }
      }
    };
    window.addEventListener('ritemark:chat-files-picked', handler);
    return () => window.removeEventListener('ritemark:chat-files-picked', handler);
  }, [processFile]);

  // Drag and drop handlers
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    // Check for VS Code file URIs in the drop data
    // VS Code sends file:// URIs in text/uri-list
    const uriList = e.dataTransfer.getData('text/uri-list');
    const plainText = e.dataTransfer.getData('text/plain');

    // Try to extract paths from URI list first
    const paths: string[] = [];

    if (uriList) {
      const lines = uriList.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
      for (const line of lines) {
        const path = extractPath(line.trim());
        if (path) paths.push(path);
      }
    } else if (plainText) {
      // Fall back to plain text — Explorer sends newline-separated paths for multi-file drag
      const lines = plainText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (line.startsWith('/') || line.startsWith('file://')) {
          paths.push(extractPath(line));
        }
      }
    }

    // Also check for dropped files (actual file objects) — agent modes only
    if (e.dataTransfer.files.length > 0 && paths.length === 0 && isAgentMode) {
      for (const file of e.dataTransfer.files) {
        try {
          const att = await processFile(file);
          if (att) setAttachments((prev) => [...prev, att]);
        } catch (err) {
          console.error('Failed to read dropped file:', err);
        }
      }
      return;
    }

    // Add paths as chips
    for (const path of paths) {
      const hasExtension = /\.[a-zA-Z0-9]+$/.test(path);
      const chip: PathChip = {
        id: `path-${++pathChipIdCounter}`,
        path,
        isFolder: !hasExtension,
      };
      setPathChips((prev) => {
        if (prev.some((p) => p.path === path)) return prev;
        return [...prev, chip];
      });
    }
  }, [isAgentMode, processFile]);

  // Listen for file paths sent from extension (Explorer context menu → "Send to AI Chat")
  useEffect(() => {
    const handler = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (!paths?.length) return;
      for (const path of paths) {
        const hasExtension = /\.[a-zA-Z0-9]+$/.test(path);
        const chip: PathChip = {
          id: `path-${++pathChipIdCounter}`,
          path,
          isFolder: !hasExtension,
        };
        setPathChips((prev) => {
          if (prev.some((p) => p.path === path)) return prev;
          return [...prev, chip];
        });
      }
      textareaRef.current?.focus();
    };
    window.addEventListener('ritemark:files-dropped', handler);
    return () => window.removeEventListener('ritemark:files-dropped', handler);
  }, []);


  // Reset "hide active file" when the active file changes
  useEffect(() => {
    setHideActiveFile(false);
    setHideBrowserContext(false);
  }, [activeFilePath]);

  // Sprint 122 (#282): until the person sizes it, the composer fits its text —
  // up to 8 lines or 40% of the window, where it used to stop at 120 px. Its
  // top edge is a resize handle (ComposerResizeHandle): drag up for taller,
  // down for shorter (Jarmo, 2026-09-23: a box docked at the bottom is sized
  // from its top). A chosen height is exact — the text scrolls inside it — is
  // not limited by the 8-line ceiling, and is kept for the session.
  // Double-clicking the handle goes back to fitting the text.
  const [userHeight, setUserHeight] = useState<number | null>(() => rememberedComposerHeight(CHAT_COMPOSER_SURFACE));

  // The field may never push the Send row out of view. It gets only the room
  // the sidebar column has left once everything else in it is placed — the
  // header, banners, the AI disclosure, the chips and the controls row. The
  // transcript (the column's growing child) gives way first. At 200% zoom in
  // a short window this is what keeps Send on screen.
  const [roomPx, setRoomPx] = useState<number | null>(null);
  const [fieldMetrics, setFieldMetrics] = useState({ floorPx: 62, linePx: 21 });
  // The composer's width: when the side bar is resized the text wraps
  // differently, so the fitted height is measured again.
  const [composerWidth, setComposerWidth] = useState(0);
  useEffect(() => {
    const root = containerRef.current;
    const column = root?.parentElement;
    const el = textareaRef.current;
    if (!root || !column || !el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      let others = 0;
      for (const child of Array.from(column.children)) {
        if (child === root || getComputedStyle(child).flexGrow !== '0') continue;
        others += child.getBoundingClientRect().height;
      }
      const chrome = root.getBoundingClientRect().height - el.getBoundingClientRect().height;
      setRoomPx(Math.max(0, Math.floor(column.clientHeight - others - chrome)));
      setComposerWidth(Math.round(root.getBoundingClientRect().width));
      const style = getComputedStyle(el);
      const floorPx = Math.round(parseFloat(style.minHeight)) || 62;
      const linePx = Math.round(parseFloat(style.lineHeight)) || 21;
      setFieldMetrics((prev) => (prev.floorPx === floorPx && prev.linePx === linePx ? prev : { floorPx, linePx }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (userHeight !== null) {
      el.style.height = `${userHeight}px`;
      return;
    }
    el.style.height = 'auto';
    // An empty box keeps its two-row height: its scroll height would count the
    // placeholder, which wraps onto 6–8 lines in a narrow side bar.
    el.style.height = value ? `${el.scrollHeight}px` : '';
  }, [value, userHeight, composerWidth]);

  // The `/` and `@` popups open upward from the composer. With the first-use
  // AI notice showing in a narrow side bar the composer is tall, and at 170 px
  // a 280 px list ran 99 px past the top of the panel: it is never taller than
  // the room above the composer (4 px gap below it, 8 px clear of the top).
  const [popupRoomPx, setPopupRoomPx] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!showCommandPopup && !showMentionPopup) return;
    const top = containerRef.current?.getBoundingClientRect().top;
    if (top !== undefined) setPopupRoomPx(Math.max(0, Math.floor(top - 12)));
  }, [showCommandPopup, showMentionPopup, value]);

  const composerHeightBounds = {
    min: fieldMetrics.floorPx,
    max: dragCeiling(roomPx, fieldMetrics.floorPx, CHAT_TRANSCRIPT_STRIP_PX),
  };

  const attachmentCount = attachments.length;
  const imageCount = attachments.filter((a) => a.kind === 'image').length;
  const fileCount = attachmentCount - imageCount;

  const hasWords = Boolean(value.trim());
  const sendDisabledReason = !isOnline
    ? 'You are offline'
    : dictating
      ? 'Stop dictation to send'
      : !hasWords ? 'Type a message to send' : null;
  const signInDisabled = sendDisabledReason !== null;
  const sendDisabled = signInDisabled || !isRuntimeOperational;
  const signInTooltip = isCodex
    ? 'Sign in with ChatGPT. Any plan works, free included.'
    : isOpenCode ? 'Set up OpenCode in Settings.' : `Sign in with ${runtimeLabel}.`;
  const signInProblemLine = signInFailure && sendMode === 'sign-in-and-send'
    ? signInProblem(isClaudeCode ? 'claude' : isCodex ? 'chatgpt' : isOpenCode ? 'opencode' : 'gemini', signInFailure).split('. ')[0] + '.'
    : null;
  let sendTitle = 'Send';
  if (attachmentCount > 0 || pathChips.length > 0) {
    const parts: string[] = [];
    if (imageCount > 0) parts.push(`${imageCount} image(s)`);
    if (fileCount > 0) parts.push(`${fileCount} file(s)`);
    if (pathChips.length > 0) parts.push(`${pathChips.length} path(s)`);
    sendTitle = `Send with ${parts.join(' and ')}`;
  }

  // Parse @mentions in value for visual highlighting
  const mentions = parseMentions(discoveredAgents, value);

  const visibleAgents = agents.filter((a) => !a.experimental || agenticEnabled);
  const canUseClaude = visibleAgents.some((a) => a.id === 'claude-code');
  const canUseCodex = visibleAgents.some((a) => a.id === 'codex');
  const currentClaudeModel = models.find((m) => m.id === selectedModel || m.aliases?.includes(selectedModel)) || models[0];
  const currentCodexModel = codexModels.find((m) => m.id === codexSelectedModel || m.aliases?.includes(codexSelectedModel))
    || codexModels.find((m) => m.id === defaultCodexModelId(codexModels));
  const modelCatalogs = useMemo<ComposerModelCatalogs>(() => ({
    claude: models, codex: codexModels, opencode: byokProviderModels, acpProviders, gemini: geminiModels,
  }), [models, codexModels, byokProviderModels, acpProviders, geminiModels]);
  const openCodeModels = useMemo(() => opencodeEnabled ? composerOpenCodeModels(modelCatalogs) : [], [opencodeEnabled, modelCatalogs]);
  const currentOpenCodeEntry = openCodeModels.find((m) => `opencode:${m.id}` === opencodeSelectedModel);
  const currentCatalogEffort = pendingRuntime.runtimeId === 'codex'
    ? currentCodexModel?.thinkingEffort
    : pendingRuntime.runtimeId === 'claude-code'
      ? currentClaudeModel?.thinkingEffort
      : undefined;
  const usesLiveEffort = runtimeCapabilities[pendingRuntime.runtimeId]?.thinkingEffortSource === 'runtime-live';
  const liveEffort = activeConversationId ? thinkingEffortCapabilities[activeConversationId]?.[pendingRuntime.runtimeId] : undefined;
  const effortCapability = useMemo(
    () => composerEffortCapability(currentCatalogEffort, usesLiveEffort, liveEffort),
    [currentCatalogEffort, usesLiveEffort, liveEffort],
  );
  const [localEffortNotice, setLocalEffortNotice] = useState<string | null>(null);

  useEffect(() => setLocalEffortNotice(null), [activeConversationId]);

  useEffect(() => {
    if (!effortCapability || composerThinkingEffort === 'auto') return;
    if (effortCapability.selectable.includes(composerThinkingEffort)) return;
    setThinkingEffort('auto');
    setLocalEffortNotice(`${EFFORT_LABELS[composerThinkingEffort] ?? composerThinkingEffort} isn’t available for this model. Using Auto.`);
  }, [composerThinkingEffort, effortCapability, setThinkingEffort]);

  useEffect(() => {
    if (!thinkingEffortNotice && !localEffortNotice) return;
    const timer = window.setTimeout(() => {
      setLocalEffortNotice(null);
      clearThinkingEffortNotice();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [clearThinkingEffortNotice, localEffortNotice, thinkingEffortNotice]);
  const currentGeminiModel = geminiModels.find((m) => m.value === (geminiSelectedModel || pendingRuntime.modelId)) ?? geminiModels[0];
  const runtimeSelectValue = isOpenCode
    ? (opencodeSelectedModel || 'opencode:')
    : isGemini
      ? `gemini:${currentGeminiModel?.value ?? geminiSelectedModel}`
      : pendingRuntime.runtimeId === 'codex'
      ? `codex:${currentCodexModel?.id || codexSelectedModel}`
      : `claude-code:${currentClaudeModel?.id || selectedModel}`;
  const runtimeModelLabel = isOpenCode
    ? (currentOpenCodeEntry || openCodeModels[0])?.label || 'Select a model…'
    : isGemini
      ? currentGeminiModel?.name || geminiSelectedModel || 'Model'
      : pendingRuntime.runtimeId === 'codex'
      ? modelDisplayName(currentCodexModel) || codexSelectedModel || 'Model'
      : modelDisplayName(currentClaudeModel, true) || selectedModel || 'Model';
  const runtimeFooterLabel = signInSend ? runtimeLabel : `${isAgentMode ? runtimeLabel : 'Claude'} · ${runtimeModelLabel}`;
  const activeRoleId = useAISidebarStore((s) => roleIdOfConversation(s.conversations, s.hostConversations, s.activeConversationId));
  const fixedRoleId = useAISidebarStore((s) => s.teamRoles.find((role) => role.id === activeRoleId && role.runsOn)?.id);
  const openRoleSheet = useAISidebarStore((s) => s.openRoleSheet);
  const roleRuntime = activeRoleId ? pendingRuntime.runtimeId : undefined;
  const [roleFooterFitsOneRow, setRoleFooterFitsOneRow] = useState(false);
  useLayoutEffect(() => {
    if (!roleRuntime) return;
    const query = window.matchMedia(ROLE_FOOTER_ONE_ROW);
    const update = () => setRoleFooterFitsOneRow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [roleRuntime]);
  const singleRowRoleFooter = Boolean(roleRuntime) && roleFooterFitsOneRow && !recordBar;
  // The model menu's groups, in the order the picker has always had: Claude, ChatGPT, OpenCode (Sprint 76 R6/R7,
  // flag-gated), Gemini (Sprint 180 PR 6: its models by agy's names)
  const modelMenuGroups: ModelMenuGroup[] = useMemo(() => {
    const itemsFor = (runtime: AgentId) => composerModelItems(runtime, modelCatalogs).map((item) => ({
      ...item, value: `${runtime}:${item.value}`,
    }));
    if (signInSend && !roleRuntime) {
      const runtimes: AgentId[] = ['codex', 'claude-code', 'gemini'];
      if (opencodeEnabled) runtimes.push('opencode');
      return runtimes.map((runtime) => {
        const label = RUNTIME_LABELS[runtime];
        const status = runtimeAvailabilities[runtime];
        const items = itemsFor(runtime);
        if (status.usable) return { label, items };
        const model = items.find((item) => item.isDefault) ?? items[0];
        return {
          label,
          items: [{
            value: runtime === pendingRuntime.runtimeId ? runtimeSelectValue : model?.value ?? `${runtime}:`,
            primary: label,
            tagline: runtime !== 'opencode' && canSignInFromComposer(runtime, runtimeAvailabilities) ? 'Sign in' : 'Set up',
          }],
        };
      });
    }
    const openCodeEmpty = (
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <span className="text-[11px] text-[var(--r-ink-muted)]">Add API keys to use OpenCode</span>
        <Tooltip label="Open settings" side="top">
          <Button variant="link" className="h-auto p-0 text-[11px]" onClick={openAgentSettings}>Open settings</Button>
        </Tooltip>
      </div>
    );
    if (roleRuntime) {
      return [{
        label: RUNTIME_LABELS[roleRuntime],
        items: roleRuntime === 'opencode' && !opencodeEnabled ? [] : itemsFor(roleRuntime),
        empty: roleRuntime === 'opencode' && opencodeEnabled ? openCodeEmpty : undefined,
      }];
    }
    return [
      ...(canUseClaude && modelCatalogs.claude.length > 0 ? [{ label: 'Claude', items: itemsFor('claude-code') }] : []),
      ...(canUseCodex && modelCatalogs.codex.length > 0 ? [{ label: 'ChatGPT', items: itemsFor('codex') }] : []),
      ...(opencodeEnabled ? [{
        label: 'OpenCode',
        items: itemsFor('opencode'),
        empty: openCodeEmpty,
      }] : []),
      ...(modelCatalogs.gemini.length > 0 ? [{ label: 'Gemini', items: itemsFor('gemini') }] : []),
    ];
  }, [canUseClaude, canUseCodex, modelCatalogs, opencodeEnabled, openAgentSettings, roleRuntime, signInSend, runtimeAvailabilities, pendingRuntime.runtimeId, runtimeSelectValue]);
  // 2026-08-05 Jarmo: no "N context" here — the context chips above the
  // composer already show exactly what's included; counting them again is noise.
  const contextSummary = [
    attachmentCount > 0 ? `${attachmentCount} attached` : null,
    mentions.length > 0 ? `${mentions.length} agent${mentions.length === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');
  const aiIdentity = resolveAIIdentity({
    runtimeId: pendingRuntime.runtimeId,
    pendingModelId: pendingRuntime.modelId,
    claudeModelId: currentClaudeModel?.id || selectedModel,
    codexModelId: currentCodexModel?.id || codexSelectedModel,
    openCodeModelValue: opencodeSelectedModel,
    claudeModels: models,
    codexModels,
    byokProviderModels,
    geminiModels,
  });
  const aiInformation = useAIInformationDisclosure();
  const setComposerModelLabel = useAISidebarStore((s) => s.setComposerModelLabel);
  useEffect(() => { setComposerModelLabel(runtimeModelLabel); }, [runtimeModelLabel, setComposerModelLabel]);

  const applyRuntimeChange = useCallback((value: string) => {
    const separator = value.indexOf(':');
    if (separator < 0) return;
    const runtime = value.slice(0, separator);
    if (!isAgentId(runtime) || (roleRuntime && runtime !== roleRuntime)) return;
    selectRuntimeModel(runtime, value.slice(separator + 1), roleRuntime ? { forRole: true } : signInSend ? { forSignIn: true } : undefined);
  }, [roleRuntime, selectRuntimeModel, signInSend]);

  function handleRuntimeChange(selection: string) {
    // Sprint 110 R9: choosing another agent is already explicit intent. Stop
    // active prior work, preserve the composer draft, and wait for Send. The
    // host adds one quiet durable transcript boundary when fallback is used.
    if (signInSend && activeConversationId) setComposerDraft(activeConversationId, value);
    applyRuntimeChange(selection);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  return (
    <>
    <div
      ref={containerRef}
      data-composer=""
      className={`relative px-3 py-2.5 ${
        // Sprint 74 R2: no separator stripe above a notch — the notch visually
        // belongs to the input card, so the container border-top is dropped
        // whenever any notch (selected text / queued prompt) is showing.
        hasSelectedContext || queuedItems.length > 0 ? '' : 'border-t border-[var(--r-hairline)]'
      } ${isDragOver ? 'bg-[var(--r-surface-soft)]' : ''} ${singleRowRoleFooter ? 'max-[531px]:px-1' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {aiInformation.showFirstUse && (
        <AIFirstUseDisclosure
          identity={aiIdentity}
          onOpen={() => aiInformation.setOpen(true)}
          onDismiss={aiInformation.acknowledge}
        />
      )}

      {signInProblemLine ? (
        <div role="status" className="mb-2 flex min-w-0 items-baseline gap-1 whitespace-nowrap text-[11px] text-[var(--r-ink-muted)]">
          <span className="truncate">{signInProblemLine}</span>
          <Tooltip label={`${signInProblemLine} Try signing in again.`} side="top" className="shrink-0">
            <Button type="button" variant="link" className="h-auto p-0 text-[11px]" disabled={signInDisabled} onClick={() => handleSend()}>
              Try again
            </Button>
          </Tooltip>
        </div>
      ) : pendingSignIn?.browserOpened && !isLoading ? (
        <p className="mb-2 text-[11px] leading-snug text-[var(--r-ink-muted)]">
          {/* One sentence flow with ordinary spaces (Experience lead, 16 Dec: no wide gap between "page." and "Did"). */}
          <span role="status">{browserOpened('chatgpt').trim()}</span>{' '}
          {REOPEN_PROMPT.trim()}{' '}
          <Tooltip label={reopenTip('chatgpt')} side="top">
            <Button type="button" variant="link" className="h-auto p-0 text-[11px] align-baseline" onClick={reopenSignIn}>
              {REOPEN_ACTION}
            </Button>
          </Tooltip>
        </p>
      ) : notice && <div className="mb-2">{notice}</div>}

      {/* Sprint 64 bonus track (S5): docked selected-text context tab.
          Renders only when the editor has a non-empty selection. The tab's
          rounded-t-lg + border-b-0 makes it visually connect to the input
          card below; the negative -mb-px on the tab overlaps the card's
          top border by 1px so there's no seam. */}
      <SelectedContextTab />

      {/* Sprint 104 (#162): bounded queue panel replaces the one-slot notch. */}
      <QueuePanel stackedUnderSelection={hasSelectedContext} queueFullNotice={queueFullNotice} />

      {/* Drag overlay indicator */}
      {isDragOver && (
        <div className="absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-[var(--vscode-focusBorder)] bg-[color:color-mix(in_srgb,var(--vscode-editor-background)_90%,transparent)] pointer-events-none">
          <div className="flex items-center gap-2 text-sm text-[var(--r-ink-strong)]">
            <Icon name="file" size={20} />
            Drop files or folders here
          </div>
        </div>
      )}

      {/* @ Mention Popup */}
      {showMentionPopup && (
        <AgentMentionPopup
          ref={mentionPopupRef}
          query={mentionQuery}
          onSelect={handleAgentSelect}
          onSelectRole={handleRoleSelect}
          roleReach={roleReach}
          excludeRoleId={activeConversation.roleId}
          onClose={handleMentionClose}
          position={mentionPosition}
          maxHeight={popupRoomPx}
        />
      )}

      {/* Slash Command Popup */}
      {showCommandPopup && (
        <SlashCommandPopup
          ref={commandPopupRef}
          query={commandQuery}
          onSelect={handleCommandSelect}
          onClose={handleCommandClose}
          position={commandPosition}
          maxHeight={popupRoomPx}
        />
      )}

      {/* #1217: while the microphone listens, the box's edge takes the accent */}
      <div className={`relative overflow-hidden rounded-lg border bg-[var(--vscode-input-background)] shadow-[0_1px_2px_rgba(30,27,75,0.04)] focus-within:shadow-[0_0_0_1px_rgba(100,116,139,0.08)] ${recordBar === 'recording' ? 'border-[var(--r-accent)]' : 'border-[var(--r-hairline)] focus-within:border-[var(--r-hairline-strong)]'}`}>
        <ComposerResizeHandle
          currentHeight={() => textareaRef.current?.getBoundingClientRect().height ?? fieldMetrics.floorPx}
          valueNow={userHeight ?? textareaRef.current?.getBoundingClientRect().height ?? fieldMetrics.floorPx}
          bounds={composerHeightBounds}
          lineStep={fieldMetrics.linePx}
          onResize={setUserHeight}
          onCommit={(height) => rememberComposerHeight(CHAT_COMPOSER_SURFACE, height)}
          onReset={() => {
            setUserHeight(null);
            forgetComposerHeight(CHAT_COMPOSER_SURFACE);
          }}
        />
        {/* Context chips: active file + browser + manually added paths + @mentions + pinned agent */}
        {(showActiveFileChip || showBrowserContextChip || pathChips.length > 0 || mentions.length > 0 || pinnedAgent || mentionedRole) && (
          <div className="flex gap-1.5 px-2.5 pt-2 flex-wrap">
            {showActiveFileChip && (
              <div className="inline-flex min-w-0 max-w-full items-center gap-1 px-2 py-1 rounded-md text-[10px] border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--r-surface-muted)_70%,transparent)] text-[var(--r-ink-muted)]">
                {/* #477: a task card shows its task mark and title, as its tab does (the Experience lead). */}
                {/* 17 November: an open deck shows the slide the person is on, its name in the tooltip (the Experience lead). */}
                <Icon name={activeChipSlide ? 'presentation' : activeFileLabel ? 'check-square' : fileIconOf(activeFilePath, 'file-text')} size={12} className="shrink-0" />
                {activeChipSlide ? (
                  <Tooltip label={currentSlideChipTooltip(activeChipSlide, runtimeLabel)} side="top" className="min-w-0">
                    <span className="min-w-0 truncate max-w-[140px]">{currentSlideChipLabel(activeChipSlide)}</span>
                  </Tooltip>
                ) : (
                  <span className="min-w-0 truncate max-w-[140px]" title={activeFileLabel ?? activeFilePath!}>
                    {activeFileLabel ?? getDisplayPath(activeFilePath!)}
                  </span>
                )}
                <Tooltip label="Remove from this message">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-5 shrink-0 rounded p-0 hover:bg-transparent hover:text-[var(--r-error)]"
                    aria-label="Remove active file from this message"
                    onClick={() => setHideActiveFile(true)}
                  >
                    <Icon name="x" size={12} />
                  </Button>
                </Tooltip>
              </div>
            )}
            {showBrowserContextChip && (
              currentBrowserContext?.annotationMode && currentBrowserContext.screenshotPreview
                ? (
                  /* Sprint 78 (#73): annotation mode active — show screenshot preview chip
                     instead of the URL chip. Visual matches the image attachment strip. */
                  <div className="relative group overflow-hidden rounded-md border border-[color:color-mix(in_srgb,var(--r-accent)_35%,transparent)] bg-[var(--r-surface-muted)]">
                    <div className="w-14 h-14">
                      <img
                        src={currentBrowserContext.screenshotPreview.dataUrl}
                        alt={`Browser: ${currentBrowserContext.title || currentBrowserContext.url}`}
                        className="w-full h-full object-cover"
                        title={`Browser screenshot — ${currentBrowserContext.title || currentBrowserContext.url}`}
                      />
                    </div>
                    {/* The tooltip's trigger is the positioned box, so the tooltip points at the button. */}
                    <Tooltip label="Remove from this message" className="absolute top-0 right-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="size-4 rounded-[0_0_0_0.25rem] border border-[var(--r-hairline)] bg-[var(--r-surface)] p-0 text-[var(--r-ink-body)] shadow-sm opacity-95 hover:bg-[var(--r-surface)] group-hover:text-[var(--r-error)] group-hover:opacity-100 transition-colors"
                        aria-label="Remove browser screenshot from this message"
                        onClick={() => setHideBrowserContext(true)}
                      >
                        <Icon name="x" size={12} />
                      </Button>
                    </Tooltip>
                  </div>
                )
                : (
                  /* Normal mode or no screenshot yet — URL globe chip */
                  <div className={`inline-flex min-w-0 max-w-full items-center gap-1 px-2 py-1 rounded-md text-[10px] border ${currentBrowserContext?.annotationMode ? 'border-[color:color-mix(in_srgb,var(--r-accent)_35%,transparent)] bg-[var(--r-accent-soft)] text-[var(--r-accent)]' : 'border-[var(--r-hairline)] bg-[var(--r-surface-muted)] text-[var(--r-ink-muted)]'}`}>
                    <Icon name="globe" size={12} className="shrink-0" />
                    <span className="min-w-0 truncate max-w-[180px]" title={currentBrowserContext?.url}>
                      Browser: {currentBrowserContext?.title || currentBrowserContext?.url}
                      {currentBrowserContext?.annotationMode ? ' · Annotation' : ''}
                    </span>
                    <Tooltip label="Remove from this message">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="size-5 shrink-0 rounded p-0 hover:bg-transparent hover:text-[var(--r-error)]"
                        aria-label="Remove browser context from this message"
                        onClick={() => setHideBrowserContext(true)}
                      >
                        <Icon name="x" size={12} />
                      </Button>
                    </Tooltip>
                  </div>
                )
            )}
            {pathChips.map((chip) => (
              <div
                key={chip.id}
                className="inline-flex min-w-0 max-w-full items-center gap-1 px-2 py-1 rounded-md text-[10px] border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--r-surface-muted)_70%,transparent)] text-[var(--r-ink-muted)]"
              >
                <Icon name="file" size={12} className="shrink-0" />
                <span className="min-w-0 truncate max-w-[140px]" title={chip.path}>
                  {getDisplayPath(chip.path)}
                </span>
                <Tooltip label="Remove from this message">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-5 shrink-0 rounded p-0 hover:bg-transparent hover:text-[var(--r-error)]"
                    aria-label={`Remove ${getDisplayPath(chip.path)} from this message`}
                    onClick={() => removePathChip(chip.id)}
                  >
                    <Icon name="x" size={12} />
                  </Button>
                </Tooltip>
              </div>
            ))}
            {mentionedRole && (
              <div data-mentioned-role={mentionedRole.id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 px-2 py-1 rounded-md text-[10px] border border-[color:color-mix(in_srgb,var(--r-accent)_35%,transparent)] bg-[var(--r-accent-soft)] text-[var(--r-accent)]">
                {/* A 1px ring in the chip's border colour, so the face reads as a face on the lavender chip too */}
                <FaceAvatar faceId={mentionedRole.face} size={16} className="shrink-0 rounded-full ring-1 ring-[color:color-mix(in_srgb,var(--r-accent)_35%,transparent)]" />
                <span className="min-w-0 truncate">To {mentionedRole.name}</span>
                <Tooltip label={`Don't send to ${mentionedRole.name}`}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-4 shrink-0 rounded p-0 text-[var(--r-ink-muted)] hover:bg-transparent hover:text-[var(--r-accent)]"
                    aria-label={`Don't send to ${mentionedRole.name}`}
                    onClick={() => setMentionedRole(null)}
                  >
                    <Icon name="x" size={12} tone="inherit" />
                  </Button>
                </Tooltip>
              </div>
            )}
            {pinnedAgent && (() => {
              const agent = findAgent(discoveredAgents, pinnedAgent);
              const displayName = agent?.name ?? pinnedAgent;
              return (
                <div className="inline-flex min-w-0 max-w-full items-center gap-1 px-2 py-1 rounded-md text-[10px] border border-[color:color-mix(in_srgb,var(--r-accent)_35%,transparent)] bg-[var(--r-accent-soft)] text-[var(--r-accent)]">
                  <Icon name="robot" size={12} className="shrink-0" />
                  <span className="min-w-0 truncate">{displayName}</span>
                  <Tooltip label="Remove from this message">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-5 shrink-0 rounded p-0 hover:bg-transparent hover:opacity-70"
                      aria-label={`Remove ${displayName} from this message`}
                      onClick={() => setPinnedAgent(null)}
                    >
                      <Icon name="x" size={12} />
                    </Button>
                  </Tooltip>
                </div>
              );
            })()}
            {mentions.map((m) => {
              const agent = findAgent(discoveredAgents, m.agentId);
              if (!agent) return null;
              return (
                <div
                  key={m.start}
                  className="inline-flex min-w-0 max-w-full items-center gap-1 px-2 py-1 rounded-md text-[10px] border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--r-surface-muted)_70%,transparent)] text-[var(--r-ink-muted)]"
                >
                  <Icon name="robot" size={12} className="shrink-0" />
                  <span className="min-w-0 truncate">@{agent.name}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Sprint 74 R2 (#82): textarea stays unlocked during agent runs so the
            user can draft + queue the next prompt. It is disabled only while a
            prompt is already queued (one queued prompt at a time). An empty box
            holds only the placeholder, which never needs a scrollbar: one that
            appeared in a narrow side bar used to keep itself after widening and
            wrap the placeholder onto a line that was cut off. */}
        <textarea
          ref={textareaRef}
          aria-label="Message"
          value={value}
          readOnly={Boolean(pendingSignIn)}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          rows={CHAT_COMPOSER_BOUNDS_ROWS}
          className={`block w-full resize-none ${value ? 'overflow-y-auto' : 'overflow-y-hidden'} bg-transparent px-3 py-2.5 leading-relaxed text-[var(--vscode-input-foreground)] placeholder:text-[var(--r-ink-faint)] outline-none disabled:opacity-50 disabled:cursor-not-allowed`}
          style={{
            fontSize: 'var(--chat-font-size, 13px)',
            minHeight: CHAT_COMPOSER_BOUNDS.min,
            // A chosen height is only ever limited by the room; fitting the
            // text stops at the 8-line / 40% ceiling as well.
            maxHeight: userHeight !== null
              ? (roomPx === null ? 'none' : `${roomPx}px`)
              : (roomPx === null ? CHAT_COMPOSER_BOUNDS.max : `min(${CHAT_COMPOSER_BOUNDS.max}, ${roomPx}px)`),
          }}
        />

        {/* Attachment thumbnail strip */}
        {attachments.length > 0 && (
          <div className="flex gap-1.5 px-2.5 pb-2 flex-wrap">
            {attachments.map((att) => (
              <div key={att.id} className="relative group overflow-hidden rounded-md border border-[var(--r-hairline)] bg-[color:color-mix(in_srgb,var(--r-surface-muted)_70%,transparent)]">
                {att.kind === 'image' && att.thumbnail ? (
                  <div className="w-14 h-14">
                    <img
                      src={att.thumbnail}
                      alt={att.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  /* #103: non-image files get a card the same size as an image
                     thumbnail (w-14 h-14) so an attached .md/.txt/.json is
                     obvious, with the extension shown as a label. */
                  <div
                    className="w-14 h-14 flex flex-col items-center justify-center gap-1 px-1"
                    title={att.name}
                  >
                    <Icon name="file-text" size={20} className="shrink-0 text-[var(--r-ink-muted)]" />
                    <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-wide text-[var(--r-ink-muted)]">
                      {att.name.includes('.') ? att.name.split('.').pop() : 'file'}
                    </span>
                  </div>
                )}
                {/* The tooltip's span holds the corner place, so the tooltip opens from the button (Sprint 146, #576) */}
                <Tooltip label="Remove" className="absolute top-0 right-0">
                  <button
                    onClick={() => removeAttachment(att.id)}
                    className="w-4 h-4 flex items-center justify-center rounded-bl border border-[var(--r-hairline)] bg-[var(--r-surface)] text-[var(--r-ink-body)] shadow-sm opacity-95 group-hover:text-[var(--r-error)] group-hover:opacity-100 transition-colors"
                    aria-label={`Remove ${att.name}`}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </Tooltip>
              </div>
            ))}
          </div>
        )}

        {/* What the icons below cannot say themselves: "Plan off" while Plan only
            is on for a runtime without plans (R6: deactivate visibly, never
            pretend), and the 5-second note when the chosen effort is not
            available for the new model. They used to sit in the controls row,
            where at the default 300 px side bar "Plan off" (175 px, unbreakable)
            pushed Send off the card and the effort note was cut to "…". */}
        {(!planCapable && composerPolicy.planFirst) || thinkingEffortNotice || localEffortNotice ? (
          <div className="flex flex-col gap-0.5 px-3.5 pt-1 text-[10px] leading-snug max-[531px]:px-2">
            {!planCapable && composerPolicy.planFirst ? (
              <p className="text-[var(--r-ink-faint)]">Plan off — not supported by this runtime</p>
            ) : null}
            {thinkingEffortNotice || localEffortNotice ? (
              <p role="status" aria-live="polite" className="text-[var(--r-ink-muted)]">
                {thinkingEffortNotice || localEffortNotice}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Two layouts, by the webview's width, which is the side bar's width less 1 px. The composer is 82 px
            narrower than the webview (thread rail 56, padding 24, border 2). A `max-[Npx]` rule holds up to and
            including N px.
            - 532 px and wider: labelled, the model's button 144 px ("Claude · Sonnet 5.5").
            - Narrower: the model's name alone.
            Sprint 182 PR 2d (the Experience lead's decluttered composer, 4 December 2026): nothing folds into a menu.
            Attach is the + at the row's left, AI information is the line under the box, and the model's name shortens
            first, to "Son…" at the least. Sprint 182 words (5 December 2026): the mode is a word ("Plans first" is
            70 px) and a raised effort follows the name (" · Medium" is 52 px), so the row's least width depends on what
            it shows: from about 179 px ("Auto", no level) to about 256 px ("Plans first", "· Medium"). The row wraps by
            its contents, not at a fixed width: the model's button starts at its least width (--model-min, measured in
            ModelMenu) and grows to its whole name, so the name shortens before anything wraps, and a level is never
            cut in plain chats. When the row can't hold everything, the microphone and Send go to a second row at its
            right end, then the mode to its left. At a 240 px sidebar and wider, role chats keep the controls together
            and let the full model label truncate. Below that they use the plain chat layout. Sign in and send
            takes a full second row below 299 px, including in role chats. */}
        <div className={`flex items-center gap-1.5 px-2 py-1.5 border-t border-transparent gap-y-1 ${singleRowRoleFooter ? 'flex-nowrap max-[531px]:gap-0.5 max-[531px]:px-0' : 'flex-wrap max-[531px]:gap-[3px] max-[531px]:px-1'} ${signInSend ? 'max-[298px]:flex-wrap' : ''}`}>
          {/* #1217: while the microphone listens, the record bar takes the row; the model and the mode come back after
              it. The microphone's own button stays mounted (hidden), so holding Ctrl+Option and its problem dialog
              keep working. */}
          {recordBar ? (
            <PromptRecordBar
              view={recordBar}
              subscribeLevel={dictation.subscribeLevel}
              onCancel={() => finishDictation('cancel')}
              onStop={() => finishDictation('stop')}
              onSend={() => finishDictation('send')}
              sending={dictationFinish === 'send'}
              sendBlocked={isRuntimeChecking
                ? 'Checking runtime status…'
                : isRuntimeError
                  ? 'Runtime check failed — try again above'
                  : !isRuntimeOperational
                    ? `${runtimeLabel} is not ready — choose another model or use the action above`
                    : !isOnline
                      ? 'You are offline'
                      : null}
              buttonClassName={FOOTER_ICON_BUTTON}
            />
          ) : null}
          {!recordBar ? (<>
          {/* Attach, as the + at the row's left (borrowed: Claude and ChatGPT put it there). Without an agent there is
              nothing to attach. */}
          {isAgentMode && (
            <Tooltip label={isLoading ? 'Attach files when the current reply has finished' : 'Attach files'} side="top" className="shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={`${FOOTER_ICON_BUTTON} shrink-0 text-[var(--r-ink-muted)]`}
                aria-label="Attach files"
                disabled={isLoading}
                onClick={pickFiles}
              >
                <Icon name="plus" size={14} className="size-3.5" />
              </Button>
            </Tooltip>
          )}
          <ModelMenu
            value={runtimeSelectValue}
            onSelect={handleRuntimeChange}
            groups={modelMenuGroups}
            wideLabel={runtimeFooterLabel}
            narrowLabel={signInSend ? runtimeFooterLabel : runtimeModelLabel}
            effort={!signInSend && composerThinkingEffortEnabled
              ? { capability: effortCapability, value: composerThinkingEffort, onChange: setThinkingEffort, running: isLoading }
              : null}
            boundary={menuBoundary}
            allowFullLabelTruncation={singleRowRoleFooter}
            onEditRoleDefaults={fixedRoleId
              ? () => openRoleSheet({ mode: 'edit', roleId: fixedRoleId, focus: 'model' })
              : undefined}
            triggerClassName="flex h-6 w-36 max-w-[42vw] shrink min-w-[var(--model-min,2.5rem)] items-center gap-[3px] rounded-md border border-transparent bg-transparent px-1.5 py-0 text-[11px] font-medium text-[var(--r-ink-muted)] hover:bg-[var(--r-surface-soft)] hover:text-[var(--r-ink-strong)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--r-focus-ring)] data-[state=open]:bg-[var(--r-surface-soft)] data-[state=open]:text-[var(--r-ink-strong)] max-[531px]:w-auto max-[531px]:basis-[var(--model-min,2.5rem)] max-[531px]:grow max-[531px]:max-w-max max-[531px]:px-1"
          />

          {/* Sprint 103 R8 + 2026-08-05 Jarmo: ONE mode select. Sprint 182 (the Experience lead's "⚡ and ✦ in words",
              4 December 2026): the mode is its word, "Asks first" or "Auto", a dropdown like the model's; "Manual" never
              shows. "Plans first" (planFirst on top of the last autonomy) is its third item for an AI that can plan;
              approving a plan turns it off (D2), so the control falls back to the autonomy. The lines name the chat's AI. */}
          <Select
            value={modeValue}
            onValueChange={(v) => {
              if (v === 'plan') {
                setPendingRuntime({ mode: composerPolicy.autonomy, planFirst: true });
              } else {
                setPendingRuntime({ mode: v === 'ask' ? 'ask' : 'auto', planFirst: false });
              }
            }}
          >
            <SelectTrigger
              className={`h-6 w-auto gap-[3px] border-transparent bg-transparent px-1.5 py-0 text-[11px] font-medium text-[var(--r-ink-muted)] hover:bg-[var(--r-surface-soft)] hover:text-[var(--r-ink-strong)] focus-visible:ring-0 focus-visible:border-[var(--r-hairline)] data-[state=open]:bg-[var(--r-surface-soft)] data-[state=open]:text-[var(--r-ink-strong)] [&>svg]:ml-0 [&>svg]:h-2.5 [&>svg]:w-2.5 [&>svg]:shrink-0 [&>svg]:opacity-70 ${singleRowRoleFooter ? 'min-w-0 shrink max-[531px]:px-0.5' : 'shrink-0 max-[531px]:px-1'}`}
              aria-label={`Mode: ${MODE_WORDS[modeValue]}`}
            >
              {/* div, not span — the SelectTrigger base applies [&>span]:line-clamp-1 */}
              <div className="truncate leading-none">{MODE_WORDS[modeValue]}</div>
            </SelectTrigger>
            <SelectContent collisionBoundary={menuBoundary} className={COMPOSER_MENU}>
              {(['ask', 'auto', ...(planCapable ? ['plan'] as const : [])] as const).map((mode) => (
                <SelectItem key={mode} value={mode} className="items-start py-1.5">
                  <div className="flex flex-col">
                    <span className="text-[13px] font-medium leading-tight">{MODE_WORDS[mode]}</span>
                    <span className="mt-0.5 text-[11px] leading-snug text-[var(--r-ink-muted)]">{modeLine(mode, aiLineName)}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>


          {contextSummary && (
            <span className="min-w-0 truncate text-[10px] text-[var(--r-ink-faint)]">
              {contextSummary}
            </span>
          )}
          </>) : null}

          {/* While the record bar shows, this group is out of sight but stays mounted (the microphone's keys and dialog) */}
          <div className={recordBar ? 'hidden' : 'contents'}>
          <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 empty:hidden max-[531px]:gap-[3px]">
            {voiceAvailable && <div className={pendingSignIn ? 'hidden' : 'contents'}><VoiceDictationControl dictation={dictation} onText={insertDictation} focusRef={textareaRef} /></div>}
            {isLoading ? (
              <Tooltip label="Stop" side="top">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={`${FOOTER_ICON_BUTTON} ${STOP_BUTTON_STYLE}`}
                  aria-label="Stop"
                  onClick={cancelRequest}
                >
                  {STOP_ICON}
                </Button>
              </Tooltip>
            ) : !signInSend && (
              <Tooltip
                side="top"
                label={isRuntimeChecking
                  ? 'Checking runtime status…'
                  : isRuntimeError
                    ? 'Runtime check failed — try again above'
                    : !isRuntimeOperational
                      ? `${runtimeLabel} is not ready — choose another model or use the action above`
                      : sendDisabledReason ?? sendTitle}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={`${FOOTER_ICON_BUTTON} ${sendButtonClass(hasWords, sendDisabled)}`}
                  aria-label="Send"
                  disabled={sendDisabled}
                  onClick={() => handleSend()}
                >
                  <Icon name="paper-plane-right" size={14} className="size-3.5" />
                </Button>
              </Tooltip>
            )}
          </div>
          {signInSend && !isLoading && (
            <Tooltip
              label={pendingSignIn ? 'Stop signing in' : sendDisabledReason ?? signInTooltip}
              side="top"
              className="ml-auto shrink-0 max-[298px]:w-full"
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`h-6 gap-1 whitespace-nowrap px-2 text-[11px] max-[298px]:w-full ${pendingSignIn ? STOP_BUTTON_STYLE : sendButtonClass(hasWords, signInDisabled)}`}
                aria-label={pendingSignIn ? 'Signing in… Stop' : 'Sign in and send'}
                disabled={!pendingSignIn && signInDisabled}
                onClick={pendingSignIn ? stopSignIn : () => handleSend()}
              >
                {pendingSignIn ? STOP_ICON : <Icon name="paper-plane-right" size={14} className="size-3.5" />}
                <span className={pendingSignIn ? '' : '[@media(width:299px)]:sr-only'}>{pendingSignIn ? 'Signing in…' : 'Sign in and send'}</span>
              </Button>
            </Tooltip>
          )}
          </div>
        </div>
      </div>
      {/* AI information, as a quiet line under the box after the first-use notice is hidden. */}
      {!aiInformation.showFirstUse && (
        <p className="mt-1 flex flex-wrap items-baseline justify-center gap-x-1 px-2 text-center text-[10px] leading-snug text-[var(--r-ink-faint)]">
          <span className="max-[259px]:hidden">
            {aiLineName} can make mistakes.<span className="max-[359px]:hidden"> Check its work.</span>
          </span>
          <Tooltip asChild label="Open AI information" side="top">
            <Button
              type="button"
              variant="link"
              className="h-auto rounded-sm p-0 text-[10px] font-normal text-[var(--r-ink-muted)] underline decoration-[var(--r-hairline-strong)] underline-offset-2 hover:text-[var(--r-ink-strong)]"
              onClick={() => aiInformation.setOpen(true)}
            >
              AI info
            </Button>
          </Tooltip>
        </p>
      )}
      <AIInformationDialog
        identity={aiIdentity}
        context={{
          hasPrompt: Boolean(value.trim()),
          hasActiveFile: Boolean(activeFilePath && !hideActiveFile),
          hasSelection: hasSelectedContext,
          attachmentCount,
          hasBrowserContext: showBrowserContextChip,
          hasConversationContext: agentConversation.length > 0 || codexConversation.length > 0,
        }}
        open={aiInformation.open}
        showFirstUse={aiInformation.showFirstUse}
        onOpenChange={aiInformation.setOpen}
        onAcknowledge={aiInformation.acknowledge}
        onReport={onReport}
      />
    </div>
    </>
  );
}
