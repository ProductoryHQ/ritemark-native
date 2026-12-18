/**
 * What Settings shows and does for Gemini (Sprint 180 PR 4b, the Experience lead's row of 4 December 2026). vscode-free;
 * the Settings provider supplies the pieces that need the extension (globalState, configuration).
 *
 * - **Status:** where Google's agent is (`resolveAgy`'s order: the setting, PATH, Google's install folder, Ritemark's
 *   copy), whether it passed `checkAgy`, its version, whether Ritemark's copy has an update (Google's release list,
 *   asked at most once an hour, or when the person presses Check again, and only for Ritemark's own copy), the
 *   sign-in (`GeminiAuth`), and the notice. A copy is checked once; the same path, size and time reuse the answer.
 * - **Get Google's agent / Update:** Google's release list, then `downloadAgy`, which checks hash, signature and
 *   handshake before anything is installed. Only into Ritemark's own folder; a person's own agy is never touched.
 * - **Sign in:** only after the notice. The page sends the notice version the person accepted; a version that isn't
 *   today's is refused, so an old dialog can't open the sign-in.
 */

import { GEMINI_NOTICE, GEMINI_NOTICE_VERSION, noticeAccepted } from './notice';
import type { GeminiInstall, GeminiSettingsStatus } from './geminiSettingsTypes';
import type { GeminiAuth, GeminiSignOutResult } from './geminiAuth';
import { agyCheckMessage, agyIncompatibleMessage, checkStagedAgy, resolveAgy, checkAgy, type AgyLocation, type AgyResolution } from './agyBinary';
import { AgyInstallError, compareVersions, downloadAgy, fetchAgyManifest, type AgyManifestEntry } from './agyRelease';
import { unresolvedAgyInstall } from './geminiProfile';
import { testChannelRequested } from '../analytics/consent';
import * as fs from 'fs/promises';

export type { GeminiInstall, GeminiSettingsStatus } from './geminiSettingsTypes';

/** Gemini's row shows once Gemini is placed (PR 6); before that, only in a test-channel launch asked for it (the review's shots). */
export function geminiRowShown(placed: boolean, env: Record<string, string | undefined> = {}): boolean {
  if (placed) return true;
  return testChannelRequested(env) && env.RITEMARK_QA_SHOW_GEMINI === '1';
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
  /** Size and time of a copy, so an unchanged copy is not checked again (review of #1189). */
  stat?: (file: string) => Promise<{ size: number; mtimeMs: number }>;
  now?: () => number;
}

const MANIFEST_EVERY_MS = 60 * 60_000;

export class GeminiSetup {
  private _getting: Extract<GeminiInstall, { state: 'getting' }> | null = null;
  private _lastFailure: { install: Extract<GeminiInstall, { state: 'check-failed' }>; resolutionKey: string } | null = null;
  /** Sprint 180 PR 6: the last Update of Ritemark's copy failed, and how; null once one succeeds or none is offered. */
  private _updateFailed: 'download' | 'check' | null = null;
  private _latest: { entry: AgyManifestEntry; at: number } | null = null;
  /** The last copy checked and its answer: `checkAgy` starts agy, so an unchanged copy is checked once (review of #1189). */
  private _checked: { path: string; size: number; mtimeMs: number; result: Awaited<ReturnType<NonNullable<GeminiSetupOptions['check']>>> } | null = null;
  private readonly _off: () => void;

  constructor(private readonly options: GeminiSetupOptions) {
    this._off = options.auth.onDidChange(() => { void this.publish(); });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Remember the setting and resolution that a failed Get was offered for. */
  private async resolveInstall() {
    const settingPath = this.options.settingPath()?.trim();
    const resolve = this.options.resolve ?? resolveAgy;
    const resolution = await resolve({ settingPath, downloadRoot: this.options.downloadRoot() ?? '' });
    const resolutionKey = JSON.stringify([settingPath ?? '', resolution.location
      ? [resolution.location.path, resolution.location.source, resolution.location.homebrew]
      : [resolution.settingProblem, resolution.refused?.path, resolution.refused?.reason]]);
    return { settingPath, resolution, resolutionKey };
  }

  /** Where agy is and whether it passed Ritemark's check, without asking Google anything. */
  async install(): Promise<GeminiInstall> {
    if (this._getting) return this._getting;
    const { settingPath, resolution, resolutionKey } = await this.resolveInstall();
    if (this._lastFailure?.resolutionKey !== resolutionKey) this._lastFailure = null;
    if (!resolution.location) {
      // A failed Get Google's agent says why before the refusal is offered again (Sprint 198 PR 5 review)
      if (this._lastFailure) return this._lastFailure.install;
      return unresolvedAgyInstall(resolution, settingPath);
    }
    const result = await this.checked(resolution.location);
    if (!result.ok) {
      // A copy found and failing its check keeps Check again: Get Google's agent is offered only where the search itself
      // refused a Homebrew copy, because only then does the search fall back to the download (Sprint 198 PR 5 review)
      const message = agyCheckMessage(resolution.location, result as Parameters<typeof agyIncompatibleMessage>[0]);
      return { state: 'refused', message, source: resolution.location.source, path: resolution.location.path };
    }
    const installed: GeminiInstall = { state: 'installed', source: resolution.location.source, path: resolution.location.path, version: result.version };
    if (resolution.location.source === 'downloaded') {
      const latest = await this.latest(false);
      if (latest && compareVersions(latest.version, result.version) > 0) {
        installed.update = latest.version;
        // Sprint 180 PR 6: a failed Update keeps the working copy and says so, while that update is still offered
        if (this._updateFailed) installed.updateFailed = this._updateFailed;
      } else {
        this._updateFailed = null;
      }
    }
    return installed;
  }

  /** `checkAgy` on a copy, once per copy: the same path, size and time reuse the last answer. */
  private async checked(location: AgyLocation): Promise<Awaited<ReturnType<NonNullable<GeminiSetupOptions['check']>>>> {
    const check = this.options.check ?? ((l: AgyLocation) => checkAgy(l));
    let identity: { size: number; mtimeMs: number } | null = null;
    try {
      identity = await (this.options.stat ?? (async (file: string) => { const info = await fs.stat(file); return { size: info.size, mtimeMs: info.mtimeMs }; }))(location.path);
    } catch {
      identity = null;
    }
    const known = this._checked;
    if (identity && known && known.path === location.path && known.size === identity.size && known.mtimeMs === identity.mtimeMs) return known.result;
    const result = await check(location);
    this._checked = identity ? { path: location.path, ...identity, result } : null;
    return result;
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

  /**
   * The copy, the update for Ritemark's copy, and the sign-in. Opening Settings uses the hour's release list
   * (`fresh` false); the person's Check again asks Google's list and checks the copy anew (`fresh` true).
   */
  async refresh(fresh = false): Promise<GeminiSettingsStatus> {
    if (fresh) {
      this._latest = null;
      this._checked = null;
      this._lastFailure = null;
    }
    const install = await this.install();
    if (fresh) await this.options.auth.recheck();
    else if (install.state === 'installed') await this.options.auth.check();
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
    this._updateFailed = null;
    await this.publish();
    let resolutionKey: string | undefined;
    try {
      ({ resolutionKey } = await this.resolveInstall());
      const entry = await this.latest(true);
      if (!entry) throw new Error("Google's release list could not be reached.");
      const download = this.options.download ?? ((e: AgyManifestEntry, r: string, onProgress: (received: number, total: number | null) => void) =>
        downloadAgy(e, { root: r, check: (file) => checkStagedAgy(file), onProgress }));
      await download(entry, root, (received, total) => { this._getting = { state: 'getting', received, total }; });
      this._getting = null;
      const install = await this.install();
      // A check of the old copy may still be running: start a new one on the new copy (review of #1400)
      if (install.state === 'installed') await this.options.auth.recheck();
    } catch (error) {
      this._getting = null;
      this._updateFailed = updateFailureOf(error);
      // #1389 (the Experience lead, 18 December 2026): beside a Try again button the download line stops at "Check
      // your connection."; a place with no button keeps the whole sentence. The check line stays as it was.
      if (resolutionKey !== undefined) {
        this._lastFailure = {
          resolutionKey,
          install: this._updateFailed === 'download'
            ? { state: 'check-failed', message: "Google's agent couldn't be downloaded. Check your connection and try again.", withTryAgain: "Google's agent couldn't be downloaded. Check your connection." }
            : { state: 'check-failed', message: "Google's agent didn't pass Ritemark's check, so it wasn't installed." },
        };
      }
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

/** Sprint 180 PR 6: whether a failed Get or Update didn't download (Google, the network) or didn't pass Ritemark's check. */
export function updateFailureOf(error: unknown): 'download' | 'check' {
  if (error instanceof AgyInstallError) {
    return error.reason === 'hash-mismatch' || error.reason === 'archive' || error.reason === 'signature' || error.reason === 'incompatible'
      ? 'check'
      : 'download';
  }
  return 'download';
}
