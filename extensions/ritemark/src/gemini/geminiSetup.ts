/**
 * What Settings shows and does for Gemini (Sprint 180 PR 4b, the Experience lead's row of 4 December 2026). vscode-free;
 * the Settings provider supplies the pieces that need the extension (globalState, configuration).
 *
 * - **Status:** where Google's agent is (`resolveAgy`'s order: the setting, PATH, Google's install folder, Ritemark's
 *   copy), whether it passed `checkAgy`, its version, whether Ritemark's copy has an update (Google's release list,
 *   asked at most once an hour and only for Ritemark's own copy), the sign-in (`GeminiAuth`), and the notice.
 * - **Get Google's agent / Update:** Google's release list, then `downloadAgy`, which checks hash, signature and
 *   handshake before anything is installed. Only into Ritemark's own folder; a person's own agy is never touched.
 * - **Sign in:** only after the notice. The page sends the notice version the person accepted; a version that isn't
 *   today's is refused, so an old dialog can't open the sign-in.
 */

import { GEMINI_NOTICE, GEMINI_NOTICE_VERSION, noticeAccepted } from './notice';
import type { GeminiInstall, GeminiSettingsStatus } from './geminiSettingsTypes';
import type { GeminiAuth, GeminiSignOutResult } from './geminiAuth';
import { agyIncompatibleMessage, checkStagedAgy, resolveAgy, checkAgy, type AgyLocation, type AgyResolution } from './agyBinary';
import { compareVersions, downloadAgy, fetchAgyManifest, type AgyManifestEntry } from './agyRelease';
import { agyMissingMessage } from './geminiProfile';

export type { GeminiInstall, GeminiSettingsStatus } from './geminiSettingsTypes';

/** Gemini's row shows once Gemini is placed (PR 6); before that, only in a test-channel launch asked for it (the review's shots). */
export function geminiRowShown(placed: boolean, env: Record<string, string | undefined> = {}): boolean {
  if (placed) return true;
  return env.RITEMARK_BUILD_CHANNEL?.trim().toLowerCase() === 'test' && env.RITEMARK_QA_SHOW_GEMINI === '1';
}

export interface GeminiSetupOptions {
  auth: GeminiAuth;
  settingPath: () => string | undefined;
  downloadRoot: () => string | undefined;
  acceptedNotice: () => unknown;
  storeAcceptedNotice: (version: number) => Promise<void>;
  /** Every change goes to the page. */
  emit: (status: GeminiSettingsStatus) => void;
  /** Injected for tests. */
  resolve?: (options: Parameters<typeof resolveAgy>[0]) => Promise<AgyResolution>;
  check?: (location: AgyLocation) => Promise<{ ok: true; version: string } | { ok: false; reason: string; version?: string; detail?: string }>;
  fetchManifest?: () => Promise<AgyManifestEntry>;
  download?: (entry: AgyManifestEntry, root: string, onProgress: (received: number, total: number | null) => void) => Promise<string>;
  now?: () => number;
}

const MANIFEST_EVERY_MS = 60 * 60_000;

export class GeminiSetup {
  private _getting: Extract<GeminiInstall, { state: 'getting' }> | null = null;
  private _lastFailure: Extract<GeminiInstall, { state: 'check-failed' }> | null = null;
  private _latest: { entry: AgyManifestEntry; at: number } | null = null;
  private readonly _off: () => void;

  constructor(private readonly options: GeminiSetupOptions) {
    this._off = options.auth.onDidChange(() => { void this.publish(); });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Where agy is and whether it passed Ritemark's check, without asking Google anything. */
  async install(): Promise<GeminiInstall> {
    if (this._getting) return this._getting;
    const resolve = this.options.resolve ?? resolveAgy;
    const resolution = await resolve({ settingPath: this.options.settingPath(), downloadRoot: this.options.downloadRoot() ?? '' });
    if (!resolution.location) {
      if (this._lastFailure) return this._lastFailure;
      const settingPath = this.options.settingPath()?.trim();
      return { state: 'missing', message: agyMissingMessage(resolution), ...(settingPath ? { settingPath } : {}) };
    }
    const check = this.options.check ?? ((location: AgyLocation) => checkAgy(location));
    const result = await check(resolution.location);
    if (!result.ok) {
      const message = agyIncompatibleMessage(result as Parameters<typeof agyIncompatibleMessage>[0]);
      return { state: 'refused', message, source: resolution.location.source, path: resolution.location.path };
    }
    const installed: GeminiInstall = { state: 'installed', source: resolution.location.source, path: resolution.location.path, version: result.version };
    if (resolution.location.source === 'downloaded') {
      const latest = await this.latest(false);
      if (latest && compareVersions(latest.version, result.version) > 0) installed.update = latest.version;
    }
    return installed;
  }

  /** Google's newest release for this computer, asked at most once an hour (or now, when `fresh`); null if unreachable. */
  private async latest(fresh: boolean): Promise<AgyManifestEntry | null> {
    if (!fresh && this._latest && this.now() - this._latest.at < MANIFEST_EVERY_MS) return this._latest.entry;
    try {
      const entry = await (this.options.fetchManifest ?? (() => fetchAgyManifest()))();
      this._latest = { entry, at: this.now() };
      return entry;
    } catch {
      return this._latest?.entry ?? null;
    }
  }

  async status(): Promise<GeminiSettingsStatus> {
    return {
      install: await this.install(),
      sign: this.options.auth.state(),
      canSignOut: this.options.auth.canSignOut(),
      notice: GEMINI_NOTICE,
      noticeAccepted: noticeAccepted(this.options.acceptedNotice()),
    };
  }

  async publish(): Promise<GeminiSettingsStatus> {
    const status = await this.status();
    this.options.emit(status);
    return status;
  }

  /** Check again: the copy, Google's release list for Ritemark's copy, and the sign-in. */
  async refresh(): Promise<GeminiSettingsStatus> {
    this._latest = null;
    const install = await this.install();
    if (install.state === 'installed') await this.options.auth.check();
    return this.publish();
  }

  /**
   * Get Google's agent, or update Ritemark's copy: the newest release from Google's list, checked by hash, signature
   * and handshake before it is installed. A failure leaves what was there.
   */
  async getAgent(): Promise<GeminiSettingsStatus> {
    if (this._getting) return this.status();
    const root = this.options.downloadRoot();
    if (!root) return this.publish();
    this._getting = { state: 'getting' };
    this._lastFailure = null;
    await this.publish();
    try {
      const entry = await this.latest(true);
      if (!entry) throw new Error("Google's release list could not be reached.");
      const download = this.options.download ?? ((e: AgyManifestEntry, r: string, onProgress: (received: number, total: number | null) => void) =>
        downloadAgy(e, { root: r, check: (file) => checkStagedAgy(file), onProgress }));
      await download(entry, root, (received, total) => { this._getting = { state: 'getting', received, total }; });
      this._getting = null;
      const install = await this.install();
      if (install.state === 'installed') await this.options.auth.check();
    } catch {
      this._getting = null;
      this._lastFailure = { state: 'check-failed', message: "Google's agent didn't pass Ritemark's check, so it wasn't installed." };
    }
    return this.publish();
  }

  /** Sign in, after the notice: `noticeVersion` is the version the person accepted on the page. */
  async signIn(noticeVersion: unknown): Promise<GeminiSettingsStatus> {
    if (noticeVersion !== GEMINI_NOTICE_VERSION) return this.publish();
    if (!noticeAccepted(this.options.acceptedNotice())) await this.options.storeAcceptedNotice(GEMINI_NOTICE_VERSION);
    await this.options.auth.signIn();
    return this.publish();
  }

  cancelSignIn(): void {
    this.options.auth.cancelSignIn();
  }

  async signOut(): Promise<GeminiSignOutResult> {
    const result = await this.options.auth.signOut();
    await this.publish();
    return result;
  }

  dispose(): void {
    this._off();
  }
}
