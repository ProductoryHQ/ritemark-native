import * as vscode from 'vscode';
import { PhoneBots, isPhoneBotSecret } from './phoneBots';
import { createPhoneBridge } from './phoneBridge';
import { createPhoneHandler } from './phoneHandler';
import { loadPhoneHost } from './loadPhoneHost';
import { roleMessagePoster } from '../roles/writesFirst';
import { readRole } from '../roles/roleFiles';
import { createPhoneRunDeps } from '../daemon/stepHost';
import { runPhoneTurn } from '../daemon/handlers/StepRunHandler';
import type { DaemonResultStore } from '../daemon/DaemonResultStore';
import { currentBoardController } from '../runtime/ritemarkTools';
import { buildPcmWav, parsePcmWav, MAX_CALL_SECONDS, isKnownLanguage } from '../voiceDictation/controller';
import { AUTO_LANGUAGE, getModelPath, getVadModelPath, getWhisperBinaryPath, transcribeWav } from '../voiceDictation/whisperCpp';

export interface PhoneService {
  stop(): Promise<void>;
}

/** Phone setup itself is the consent for these turns. The scheduler's consent
 * and feature flag are for booked steps. Secret changes refresh saved bots. */
export function startPhoneService(context: vscode.ExtensionContext, workspace: string, store: DaemonResultStore, onRunsChanged: () => void): PhoneService {
  const workspaceId = workspace;
  const bots = new PhoneBots(context.secrets);
  const handler = createPhoneHandler({
    workspace, memory: context.workspaceState,
    roleName: roleId => {
      const entry = readRole(workspace, roleId);
      return entry.ok ? entry.role.name : roleId;
    },
    runPhoneTurn: (roleId, message, onQueuedResult, signal) => runPhoneTurn({
      workspace, roleId, messages: [message], signal,
      deps: createPhoneRunDeps({ store, memory: context.workspaceState, onRunsChanged, secrets: context.secrets }, onQueuedResult),
    }),
    postConversation: async (roleId, text, answer) => {
      const role = readRole(workspace, roleId);
      if (!role.ok || !role.role.runsOn?.runtime) return;
      await roleMessagePoster()?.({ roleId, runtimeId: role.role.runsOn.runtime, title: role.role.name,
        header: text, text: answer, waitsForYes: false, userMessage: true, fromPhone: true }).catch(() => undefined);
    },
    hasBoardController: () => currentBoardController() !== null,
    decisionIsCurrent: async (cardId, askAt, choice) => (await currentBoardController()?.phoneDecisionIsCurrent(cardId, askAt, choice)) ?? false,
    answerDecision: async (cardId, askAt, choice, signal) => {
      const board = currentBoardController();
      return board ? (await board.answerFromPhone(cardId, askAt, choice, signal)).ok : undefined;
    },
    decoder: () => loadPhoneHost(context.extensionPath),
    transcribe: async (wav, signal) => {
      // Use the same short call size and local Whisper model as dictation:
      // a ten-minute note may take longer than one whisper-cli timeout.
      const pcm = parsePcmWav(wav);
      if (!pcm) return { success: false, text: '' };
      const options = {
        binaryPath: getWhisperBinaryPath(context),
        vadModelPath: getVadModelPath(context),
        modelPath: getModelPath(),
        language: AUTO_LANGUAGE,
      };
      const chunkBytes = MAX_CALL_SECONDS * 32_000;
      const text: string[] = [];
      for (let offset = 0; offset < pcm.length; offset += chunkBytes) {
        signal.throwIfAborted();
        const result = await transcribeWav(buildPcmWav(pcm.subarray(offset, offset + chunkBytes)), options);
        if (!result.success) return result;
        text.push(result.text);
        if (isKnownLanguage(result.language)) options.language = result.language;
      }
      return { success: true, text: text.join(' ').trim() };
    },
  });
  let bridge: ReturnType<typeof createPhoneBridge> | undefined;
  let stopped = false;
  let changes = Promise.resolve();
  const refresh = () => {
    changes = changes.catch(() => undefined).then(async () => {
      await bridge?.stop().catch(() => undefined);
      bridge = undefined;
      if (stopped) return;
      bridge = createPhoneBridge({
        workspaceId, bots, workspaceState: context.workspaceState,
        globalStoragePath: context.globalStorageUri.fsPath,
        onUpdate: handler.onUpdate, onStart: handler.hello,
      });
      await bridge.ready;
    });
    void changes.catch(() => console.warn('[Ritemark] Could not start phone contacts.'));
  };
  const secretChanges = context.secrets.onDidChange(event => {
    if (isPhoneBotSecret(workspaceId, event.key)) refresh();
  });
  const folderChanges = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    if (!vscode.workspace.workspaceFolders?.some(folder => folder.uri.fsPath === workspace)) void stop();
  });
  async function stop() {
    stopped = true;
    secretChanges.dispose();
    folderChanges.dispose();
    // Abort the active poll and turn immediately; then wait for a refresh
    // already in progress to observe the stopped state.
    await bridge?.stop().catch(() => undefined);
    await changes.catch(() => undefined);
  }
  refresh();
  return { stop };
}
