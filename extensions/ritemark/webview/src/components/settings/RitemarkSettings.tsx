/**
 * Ritemark Settings (Sprint 147, experience 15): a tab of plain sections, AI accounts, Appearance, Sharing, Usage data,
 * Updates and Advanced (`settingsSections.ts`), drawn by `SettingsPage.tsx`. This component holds the page's data and
 * sends today's messages; each section draws its rows. AI accounts draws Claude, ChatGPT and OpenCode as rows, with
 * their Details sheets and the API keys sheet (PR 2, W4). `settingsInventory.test.ts` holds the page to every message, setting and key.
 *
 * PR 3 (R10, R11, decision 2): the page draws from `settings` at once and fills in from each `settings:part`
 * (`settingsParts.ts`); a row whose part is still coming reads Checking…. It holds no saved key: a key's eye asks
 * the host for that one key (`apiKeyReveal.ts`).
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { Icon } from '../ui/Icon';
import { vscode } from '../../lib/vscode';
import { settingsTimingMark } from '../../lib/settingsTiming';
import { GoogleDocsSettingsCard, type GoogleDocsSettingsProjection } from './GoogleDocsSettingsCard';
import { WebPagesSettingsCard, type WebPagesSettingsProjection } from './WebPagesSettingsCard';
import { AiAccountsSection, type AiId, type ClaudeAction, type CodexAction } from './AiAccountsSection';
import { ReachSection } from './ReachSection';
import { reachColumnStates } from './ReachTable';
import type { ReachSettingsV1 } from '../../../../src/settings/reachSettings';
import { AiDetailsSheet } from './AiDetailsSheet';
import { GeminiNoticeDialog } from './GeminiNoticeDialog';
import { geminiSignInDue } from './geminiRow';
import type { GeminiAction, GeminiSettingsStatus } from '../../../../src/gemini/geminiSettingsTypes';
import { API_KEY_ROWS, ApiKeysSheet, type ApiKeyRow } from './ApiKeysSheet';
import { SettingsPage } from './SettingsPage';
import { FIRST_SECTION, SETTINGS_SECTIONS, isKnownLanding, landingFor, type SettingsSectionId } from './settingsSections';
import { SettingsNote } from './SettingsRow';
import { AppearanceSection } from './AppearanceSection';
import { UsageDataSection } from './UsageDataSection';
import { UpdatesSection, updatesLede } from './UpdatesSection';
import { AdvancedSection } from './AdvancedSection';
import { afterBase, composeSettings, isSettingsPartName, splitSettings, withPart, type SettingsBase, type SettingsParts, type SettingsPending } from './settingsParts';
import { requestSavedKey, type RevealPort } from './apiKeyReveal';

export interface SettingsData {
  codexIntegration: boolean;
  codexApprovalPolicy: 'untrusted' | 'on-request' | 'on-failure' | 'never';
  codexSandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  agentRuntimePreference: 'bundled' | 'system';
  /** Sprint 133 (R12): Git and Node.js for this computer's runtime (null with Ritemark's own). */
  environment?: { gitInstalled: boolean; nodeInstalled: boolean; gitRequired: boolean; nodeRequired: boolean; restartRequired: boolean } | null;
  /** Sprint 133 (R7): usage data; on by default from the welcome (Jarmo, 19 October). */
  usageData?: { on: boolean; fromRitemark1: boolean };
  updatesEnabled: boolean;
  agentTimeout: number;
  debugTrace: boolean;
  // Whether each key is saved; never its value (decision 2: the eye asks the host for one key)
  openaiKeyConfigured: boolean;
  googleKeyConfigured: boolean;
  anthropicKeyConfigured: boolean;
  opencodeEnabled: boolean;
  /** Sprint 180 PR 4b: Gemini's row is shown (Gemini placed, or a test-channel launch asked for it). */
  geminiShown?: boolean;
  opencodeAutoApprove: boolean;
  openrouterEnabled: boolean;
  openrouterKeyConfigured: boolean;
  // Sprint 108 R4/R12: transcription key + stored-transcript footprint.
  transcriptionEnabled: boolean;
  elevenlabsKeyConfigured: boolean;
  /** Sprint 155: a test launch only — keys not saved that come from the test environment. Never a value. */
  testEnvironmentKeys?: Partial<Record<'openai-api-key' | 'google-ai-key' | 'anthropic-api-key' | 'openrouter-api-key' | 'elevenlabs-api-key', boolean>>;
  transcriptionStorageBytes: number;
  chatFontSize: number;
  // Sprint 119: Google Docs publishing account (null when the feature is off).
  googleDocs?: GoogleDocsSettingsProjection | null;
  // Sprint 149, PR 4: Web pages (no token, no account ID; null before the host has one).
  webPages?: WebPagesSettingsProjection | null;
  currentTheme: string;
  availableThemes: ThemeInfo[];
  updateCenter: {
    state: 'idle' | 'checking' | 'up-to-date' | 'update-available' | 'paused' | 'restart-required' | 'blocked' | 'error';
    currentAppVersion: string;
    currentExtensionVersion: string;
    updatesEnabled: boolean;
    lastCheckedAt: number;
    lastSuccessfulCheckAt: number;
    lastFailedCheckAt: number;
    skippedVersion: string;
    snoozeUntil: number;
    pendingRestartVersion: string;
    availableUpdate?: {
      action: 'full' | 'extension';
      version: string;
      summary: string;
      releaseDate?: string;
      downloadSize?: number;
    };
    feedSource: 'feed' | 'legacy' | 'none';
    error?: string;
    blockedReason?: string;
  };
  /** PR 3 (R10): the parts still coming; their rows read Checking…. Absent: every part is in. */
  pending?: SettingsPending;
  componentStatus: {
    voiceModel: {
      installed: boolean;
      modelName: string;
      filename: string;
      managedBy: 'ritemark';
      sizeBytes: number;
      sizeDisplay: string;
    };
    claudeCode: {
      installed: boolean;
      runnable: boolean;
      authenticated: boolean;
      version: string | null;
      sdkVersion: string | null;
      binaryPath: string | null;
      authMethod: 'claude-oauth' | 'api-key' | null;
      managedBy: 'user';
      state: 'ready' | 'needs-auth' | 'auth-in-progress' | 'not-installed' | 'broken';
      error: string | null;
      diagnostics: string[];
      repairAction: 'install' | 'repair' | 'reload' | null;
      runtimeStatus: RuntimeStatusModel;
    };
    codex: {
      installed: boolean;
      version: string | null;
      managedBy: 'user';
      state: 'ready' | 'broken' | 'not-installed';
      error: string | null;
      diagnostics: string[];
      repairCommand: string | null;
      compatibility: {
        state: 'compatible' | 'limited';
        summary: string;
        capabilities: {
          approvals: boolean;
          requestUserInput: boolean;
          planUpdates: boolean;
        };
        limitations: string[];
      } | null;
      runtimeStatus: RuntimeStatusModel;
    };
  };
}

interface RuntimeStatusModel {
  runtime: 'missing' | 'installed' | 'architecture_mismatch' | 'launch_failed';
  source: 'bundled' | 'system' | 'unknown';
  auth: 'ready' | 'sign_in_required' | 'unknown' | 'error';
}

interface ThemeInfo {
  id: string;
  label: string;
  description: string;
  kind: 'light' | 'dark';
}

export interface CodexAuthStatus {
  enabled: boolean;
  authenticated?: boolean;
  binaryMissing?: boolean;
  binaryBroken?: boolean;
  diagnostics?: string[];
  repairCommand?: string | null;
  email?: string;
  plan?: 'free' | 'plus' | 'pro' | 'team' | 'business';
  credits?: {
    used: number;
    limit: number;
    resetAt?: string;
  };
  error?: string;
}

export interface TestResult {
  key: 'openai' | 'google' | 'anthropic' | 'openrouter' | 'elevenlabs';
  success: boolean;
  error?: string;
  message?: string;
}

/** A first state, for render tests from a recorded payload (the page itself starts empty and asks the host). */
export interface RitemarkSettingsInitial {
  settings?: SettingsData;
  section?: SettingsSectionId;
  codexAuth?: CodexAuthStatus;
}

/** The eye's way to the host: one `apiKey:reveal`, and its one answer. */
const revealPort: RevealPort = {
  post: (message) => vscode.postMessage(message),
  listen: (handler) => {
    const listener = (event: MessageEvent) => handler(event.data);
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  },
};

export function RitemarkSettings({ initial }: { initial?: RitemarkSettingsInitial } = {}) {
  // PR 3 (R10): `settings` (no probe) and the parts in so far; the page draws as soon as `settings` comes
  const initialSplit = useMemo(() => (initial?.settings ? splitSettings(initial.settings) : null), []);
  const [base, setBase] = useState<SettingsBase | null>(initialSplit?.base ?? null);
  const [parts, setParts] = useState<SettingsParts>(initialSplit?.parts ?? {});
  const settings = useMemo(() => composeSettings(base, parts), [base, parts]);
  // Sprint 147 (R3): the Details sheet's AI, and the API keys sheet with the row a way in or Set up brings into view
  const [detailsFor, setDetailsFor] = useState<AiId | null>(null);
  // The sheet keeps its AI while it closes, so it doesn't flash Claude's content (#645's review)
  const lastDetails = useRef<AiId>('claude');
  if (detailsFor) lastDetails.current = detailsFor;
  const [keys, setKeys] = useState<{ open: boolean; focus: ApiKeyRow['name'] | null; forOpenCode: boolean }>({ open: false, focus: null, forOpenCode: false });
  const [testing, setTesting] = useState<Partial<Record<TestResult['key'], boolean>>>({});
  // Track last manual update-check click. Used to show the spinner during the
  // brief gap between click and the backend's first 'checking' state push,
  // and to time-out the spinner if the backend never reports back (defensive
  // — prevents a "stuck updating" UI like Jarmo hit on 2026-05-07).
  const [updateCheckClickedAt, setUpdateCheckClickedAt] = useState<number | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [codexAuth, setCodexAuth] = useState<CodexAuthStatus>(initial?.codexAuth ?? { enabled: false });
  const [codexLoading, setCodexLoading] = useState(false);
  // Sprint 180 PR 4b: Gemini's status from the host, and the notice dialog (before signing in, or read again)
  const [gemini, setGemini] = useState<GeminiSettingsStatus | null>(null);
  const [reach, setReach] = useState<ReachSettingsV1 | null>(null);
  const [reachHighlight, setReachHighlight] = useState<{ filePath: string; at: number } | null>(null);
  // Sprint 180 PR 5: a way in asked for Gemini's sign-in (its signed-out card); it starts once the status is known
  const [geminiSignInAsked, setGeminiSignInAsked] = useState(false);
  const [geminiNotice, setGeminiNotice] = useState<'sign-in' | 'read' | null>(null);
  const [googleDocs, setGoogleDocs] = useState<GoogleDocsSettingsProjection | null>(initial?.settings?.googleDocs ?? null);
  const [webPages, setWebPages] = useState<WebPagesSettingsProjection | null>(initial?.settings?.webPages ?? null);
  // Sprint 147 (R2): one section at a time; AI accounts first (I62, I63)
  const [section, setSection] = useState<SettingsSectionId>(initial?.section ?? FIRST_SECTION);
  // Another feature opened Settings at one of today's five names (Sprint 119; I61): the row to bring into view there
  const [focusAnchor, setFocusAnchor] = useState<string | null>(null);
  // PR 3 (the review of #657): goes up when the tab is hidden, so a shown saved key goes
  const [hideEyes, setHideEyes] = useState(0);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const message = event.data;

      switch (message.type) {
        case 'settings':
          setBase(message.data);
          setParts(afterBase);
          setGoogleDocs(message.data.googleDocs ?? null);
          setWebPages(message.data.webPages ?? null);
          break;

        case 'settings:hidden':
          setHideEyes((count) => count + 1);
          break;

        case 'settings:part':
          // One probe's answer: its rows stop saying Checking…
          if (isSettingsPartName(message.part)) {
            const { part, value } = message;
            setParts((prev) => withPart(prev, part, value));
          }
          break;

        case 'testResult':
          setTestResults((prev) => ({ ...prev, [message.key]: message }));
          setTesting((prev) => ({ ...prev, [message.key]: false }));
          break;

        case 'codex:authStatus':
          setCodexAuth(message.data);
          setCodexLoading(false);
          break;

        case 'codex:loginStarting':
          setCodexLoading(true);
          break;

        case 'gemini:status':
          setGemini(message.data ?? null);
          break;

        case 'settings:reach':
          setReach(message as ReachSettingsV1);
          break;

        case 'settings:reach-highlight':
          // Sprint 186 (PR 6): an agent or command made in the Toolbox: AI accounts, its row flashing
          if (typeof message.filePath !== 'string') break;
          setSection('ai-accounts');
          setDetailsFor(null);
          setKeys((prev) => ({ ...prev, open: false }));
          setReachHighlight({ filePath: message.filePath, at: Date.now() });
          break;

        case 'google-docs/settings':
          setGoogleDocs(message.projection ?? null);
          break;

        case 'publish:settings':
          setWebPages(message.projection ?? null);
          break;

        case 'settings:focus-section': {
          // As before: a name the page doesn't know moves nothing
          if (!isKnownLanding(message.section)) break;
          const landing = landingFor(message.section);
          setSection(landing.section);
          if (landing.signIn === 'gemini') setGeminiSignInAsked(true);
          if (landing.keyRow) {
            // A key's way in lands on the API keys sheet at that key (I61; the Experience lead, experience 15)
            setDetailsFor(null);
            setKeys({ open: true, focus: landing.keyRow, forOpenCode: false });
            setFocusAnchor(null);
          } else {
            // Another place: no sheet left open to come back later (#645's review)
            setDetailsFor(null);
            setKeys((prev) => ({ ...prev, open: false }));
            setFocusAnchor(landing.anchor ?? null);
          }
          break;
        }
      }
    };

    // The page's own view of being hidden, as well as the host's
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') setHideEyes((count) => count + 1);
    };

    window.addEventListener('message', handleMessage);
    document.addEventListener('visibilitychange', handleVisibility);
    vscode.postMessage({ type: 'ready' });

    return () => {
      window.removeEventListener('message', handleMessage);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Sprint 147, A1: measurement only; each mark once, and nothing unless the host turned timing on
  useEffect(() => {
    settingsTimingMark('first-render');
  }, []);
  useEffect(() => {
    if (settings) settingsTimingMark('first-render-with-settings');
  }, [settings]);

  // Bring a way in's row into view once its section has drawn it.
  useEffect(() => {
    if (!focusAnchor || !settings) return;
    const target = document.getElementById(focusAnchor);
    if (!target) return;
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setFocusAnchor(null);
  }, [focusAnchor, settings, googleDocs, section]);

  // Reset the manual update-check click marker as soon as the backend reports
  // a non-checking state, OR after 15s as a safety net (prevents a stuck
  // spinner if the backend never pushes a state transition back).
  useEffect(() => {
    if (updateCheckClickedAt === null) return;
    const backendState = settings?.updateCenter.state;
    if (backendState && backendState !== 'checking') {
      setUpdateCheckClickedAt(null);
      return;
    }
    const timer = setTimeout(() => setUpdateCheckClickedAt(null), 15_000);
    return () => clearTimeout(timer);
  }, [updateCheckClickedAt, settings?.updateCenter.state]);

  const handleToggle = (key: string, value: boolean) => {
    vscode.postMessage({ type: 'setSetting', key, value });
  };

  const handleSettingChange = (key: string, value: string | boolean | number) => {
    vscode.postMessage({ type: 'setSetting', key, value });
  };

  const handleThemeChange = (themeId: string) => {
    setBase((prev) => prev ? { ...prev, currentTheme: themeId } : prev);
    vscode.postMessage({ type: 'theme:set', value: themeId });
  };

  const handleUpdateAction = (
    type: 'updates:checkNow' | 'updates:install' | 'updates:skipVersion' | 'updates:pause' | 'updates:resume' | 'updates:reload'
  ) => {
    if (type === 'updates:checkNow') {
      setUpdateCheckClickedAt(Date.now());
    }
    vscode.postMessage({ type });
  };

  const handleClaudeAction = (
    type: ClaudeAction
  ) => {
    vscode.postMessage({ type });
  };

  const handleCodexAction = (
    type: CodexAction
  ) => {
    // ChatGPT's sign-in shows at once, as before; the host's status ends it
    if (type === 'codex:startLogin') setCodexLoading(true);
    if (type === 'codex:cancelLogin') setCodexLoading(false);
    vscode.postMessage({ type });
  };

  // Gemini's Sign in opens the notice first unless today's version was accepted; nothing reaches Google before it
  const handleGeminiAction = (type: GeminiAction) => {
    if (type === 'gemini:signIn') {
      if (!gemini?.noticeAccepted) {
        setGeminiNotice('sign-in');
        return;
      }
      vscode.postMessage({ type, noticeVersion: gemini.notice.version });
      return;
    }
    vscode.postMessage({ type });
  };

  // The asked-for sign-in, as the row's own Sign in (the notice first when due), once; nothing when not signed out
  useEffect(() => {
    if (!geminiSignInAsked) return;
    const due = geminiSignInDue(gemini);
    if (due === 'wait') return;
    setGeminiSignInAsked(false);
    if (due === 'start') handleGeminiAction('gemini:signIn');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geminiSignInAsked, gemini]);

  const openKeys = (focus: ApiKeyRow['name'] | null, forOpenCode: boolean) => setKeys({ open: true, focus, forOpenCode });

  /** Save, and Remove key with an empty value: today's `setApiKey`; the host stores or deletes the secret (I32–I37). */
  const handleSaveApiKey = (keyName: ApiKeyRow['name'], value: string) => {
    vscode.postMessage({ type: 'setApiKey', key: keyName, value });
    // A changed key's last test no longer holds
    const resultKey = API_KEY_ROWS.find((row) => row.name === keyName)?.short;
    setTestResults((prev) => {
      const next = { ...prev };
      if (resultKey) delete next[resultKey];
      return next;
    });
  };

  const handleTestApiKey = (keyName: ApiKeyRow['name']) => {
    const resultKey = API_KEY_ROWS.find((row) => row.name === keyName)?.short;
    if (resultKey) setTesting((prev) => ({ ...prev, [resultKey]: true }));
    vscode.postMessage({ type: 'testApiKey', key: keyName });
  };

  if (!settings) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-muted">
        <Icon name="circle-notch" size={20} className="animate-spin text-ink-muted" />
      </div>
    );
  }

  const checkingUpdates = settings.updateCenter.state === 'checking' || updateCheckClickedAt !== null;

  return (
    <SettingsPage
      sections={SETTINGS_SECTIONS}
      section={section}
      onSectionChange={setSection}
      lede={{ updates: updatesLede(settings.updateCenter, checkingUpdates) }}
    >
      {{
        'ai-accounts': (
          <>
            <AiAccountsSection
              settings={settings}
              codexAuth={codexAuth}
              codexSigningIn={codexLoading}
              gemini={gemini}
              testResults={testResults}
              onClaude={handleClaudeAction}
              onCodex={handleCodexAction}
              onGemini={handleGeminiAction}
              onDetails={setDetailsFor}
              onKeys={(opts) => openKeys(opts?.forOpenCode ? 'openrouter-api-key' : null, Boolean(opts?.forOpenCode))}
            />
            {/* Sprint 186 R9 (PR 5b): the table, then the rows you act on (the Experience lead) */}
            <ReachSection data={reach} states={reachColumnStates(settings, codexAuth, codexLoading, gemini, testResults)} onOpenOpenCodeFile={() => vscode.postMessage({ type: 'reach:openOpenCodeFile' })} highlight={reachHighlight} onHighlightDone={() => setReachHighlight(null)} shown={{ gemini: Boolean(settings.geminiShown), opencode: Boolean(settings.opencodeEnabled) }} onAction={(action, row) => vscode.postMessage({ type: 'eachAiOwn:action', action, filePath: row.filePath, ...(row.kind === 'agent' ? { agentId: row.id } : {}) })} />
            <AiDetailsSheet
              open={detailsFor !== null}
              ai={detailsFor ?? lastDetails.current}
              settings={settings}
              codexAuth={codexAuth}
              codexSigningIn={codexLoading}
              gemini={gemini}
              testResults={testResults}
              onClaude={handleClaudeAction}
              onCodex={handleCodexAction}
              onGemini={handleGeminiAction}
              onReadNotice={() => setGeminiNotice('read')}
              onKeys={() => { setDetailsFor(null); openKeys(null, detailsFor === 'opencode') }}
              onDone={() => setDetailsFor(null)}
            />
            {gemini ? (
              <GeminiNoticeDialog
                notice={gemini.notice}
                open={geminiNotice !== null}
                mode={geminiNotice ?? 'read'}
                onAccept={(version) => {
                  setGeminiNotice(null);
                  vscode.postMessage({ type: 'gemini:signIn', noticeVersion: version });
                }}
                onClose={() => setGeminiNotice(null)}
              />
            ) : null}
            <ApiKeysSheet
              open={keys.open}
              focus={keys.focus}
              forOpenCode={keys.forOpenCode}
              settings={settings}
              testing={testing}
              results={testResults}
              onSave={handleSaveApiKey}
              onTest={handleTestApiKey}
              onReveal={(name) => requestSavedKey(name, revealPort)}
              hideEyes={hideEyes}
              onDone={() => setKeys((prev) => ({ ...prev, open: false }))}
              returnFocus={keys.forOpenCode ? () => document.querySelector<HTMLElement>('[data-settings-row="I30"] button') : undefined}
            />
          </>
        ),
        appearance: (
          <AppearanceSection
            themes={settings.availableThemes || []}
            currentTheme={settings.currentTheme}
            onTheme={handleThemeChange}
            chatFontSize={settings.chatFontSize || 13}
            onChatFontSize={(size) => {
              setBase((prev) => prev ? { ...prev, chatFontSize: size } : prev);
              handleSettingChange('chat.fontSize', size);
            }}
          />
        ),
        sharing: (
          <>
            <GoogleDocsSettingsCard projection={googleDocs} />
            <WebPagesSettingsCard projection={webPages} />
            <SettingsNote icon="file-pdf">PDF and Word copies need nothing set: Share makes them on this computer.</SettingsNote>
          </>
        ),
        'usage-data': (
          <UsageDataSection
            usageData={settings.usageData}
            onChange={(value) => {
              // Answer the click at once, as the theme choice does; the host's resend confirms it.
              setBase((prev) => prev ? { ...prev, usageData: { on: value, fromRitemark1: false } } : prev);
              vscode.postMessage({ type: 'usageData:set', on: value });
            }}
          />
        ),
        updates: (
          <UpdatesSection
            center={settings.updateCenter}
            updatesEnabled={settings.updatesEnabled}
            checking={checkingUpdates}
            onToggle={(value) => handleToggle('updates.enabled', value)}
            onAction={handleUpdateAction}
          />
        ),
        advanced: (
          <AdvancedSection
            settings={settings}
            onSetting={(key, value) => {
              setBase((prev) => prev ? { ...prev, ...localSetting(key, value) } : prev);
              handleSettingChange(key, value);
            }}
            onClaude={handleClaudeAction}
            onCodex={handleCodexAction}
            onClearTranscripts={() => vscode.postMessage({ type: 'transcription:clearStorage' })}
            onOpenAllSettings={(type) => vscode.postMessage({ type })}
          />
        ),
      }}
    </SettingsPage>
  );
}

/** A setting's place in the page's data, so a choice shows at once; the host's resend confirms it. */
function localSetting(key: string, value: string | number | boolean): Partial<SettingsData> {
  switch (key) {
    case 'agentRuntime.preference': return { agentRuntimePreference: value as SettingsData['agentRuntimePreference'] };
    case 'ai.agentTimeout': return { agentTimeout: Number(value) };
    case 'ai.debugTrace': return { debugTrace: Boolean(value) };
    case 'codex.approvalPolicy': return { codexApprovalPolicy: value as SettingsData['codexApprovalPolicy'] };
    case 'codex.sandboxMode': return { codexSandboxMode: value as SettingsData['codexSandboxMode'] };
    case 'opencode.autoApprove': return { opencodeAutoApprove: Boolean(value) };
    default: return {};
  }
}
