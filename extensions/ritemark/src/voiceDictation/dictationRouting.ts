import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { DictationController, dictationProblemFor } from './controller';
import { dictationModeFor } from './whisperCpp';
import { isEnabled } from '../features';
import { dispatchDictation, type DictationMessage } from './dictationDispatch';
import { ControllerRegistry } from './dictationControllers';

/** One registry for every routing (the editor's and the AI sheet's), so each sees the other's dictation (#1183's review). */
const sharedControllers = new ControllerRegistry<vscode.Webview, DictationController>();

export class DictationRouting {
  private readonly dictationControllers = sharedControllers;
  constructor(private readonly context: Pick<vscode.ExtensionContext, 'extensionPath'> & Partial<Pick<vscode.ExtensionContext, 'globalState'>>) {}
  route(webview: vscode.Webview, message: DictationMessage, onCaptured?: () => void): boolean {
    return dispatchDictation(message, isEnabled('voice-dictation'), {
      post: value => { void webview.postMessage(value); },
      prepare: language => { void this.handlePrepareDictation(webview, language); },
      start: language => {
        let controller = this.dictationControllers.get(webview);
        if (!controller) {
          controller = new DictationController(webview, this.context, { onCaptured });
          this.dictationControllers.set(webview, controller);
        }
        controller.startDictation(language);
      },
      audio: audio => { void this.dictationControllers.get(webview)?.handleAudioChunk(audio); },
      stop: () => {
        const controller = this.dictationControllers.get(webview);
        if (controller) void controller.stopDictation();
        else void webview.postMessage({ type: 'dictation:status', status: 'idle' });
      },
      // #1217: Cancel drops the audio and the held words, then winds down as Stop does: a call already running ends and
      // "idle" follows. The webview ignores everything this recording still sends until that "idle".
      cancel: () => {
        const controller = this.dictationControllers.get(webview);
        if (!controller) { void webview.postMessage({ type: 'dictation:status', status: 'idle' }); return; }
        controller.cleanup();
        void controller.stopDictation();
      },
      mode: () => { void webview.postMessage({ type: 'dictation:mode', mode: dictationModeFor() }); },
      modelStatus: () => { void this.getModelStatus(webview); },
      removeModel: () => { void this.removeModel(webview); },
    });
  }
  dispose(webview: vscode.Webview): void {
    this.dictationControllers.dispose(webview);
  }
  private async handlePrepareDictation(webview: vscode.Webview, language: string): Promise<void> {
    try {
      // Sprint 129 R3: never offer the 1.5 GB model on a computer where the
      // engine cannot run; say why instead.
      const { getWhisperBinaryPath, probeWhisper } = await import('./whisperCpp');
      // fresh: every mic click asks again, so a restored engine works at once (bug E)
      const engine = await probeWhisper(getWhisperBinaryPath(this.context), { fresh: true });
      if (engine !== 'ready') {
        webview.postMessage({ type: 'dictation:problem', problem: dictationProblemFor(engine) });
        return;
      }

      const { isModelDownloaded, ensureModelDownloaded } = await import('./modelManager');

      // Check if model needs download
      const wasAlreadyDownloaded = isModelDownloaded();

      // This will show download dialog if needed
      const result = await ensureModelDownloaded();

      if (result.success) {
        if (wasAlreadyDownloaded) {
          // Model was already there, ready to go
          webview.postMessage({ type: 'dictation:ready' });
        } else {
          // Model was just downloaded - reset to idle, user should click again
          webview.postMessage({ type: 'dictation:cancelled' });
        }
      } else {
        // User cancelled or download failed
        webview.postMessage({ type: 'dictation:cancelled' });
      }
    } catch (error) {
      console.error('[Ritemark] Dictation prepare error:', error);
      webview.postMessage({
        type: 'dictation:error',
        error: 'Failed to prepare voice dictation'
      });
    }
  }

  private async getModelStatus(webview: vscode.Webview): Promise<void> {
    try {
      const { isModelDownloaded, getModelPath, AVAILABLE_MODELS } = await import('./modelManager');
      const modelPath = getModelPath();
      const downloaded = isModelDownloaded();

      // Get model filename from path
      const modelFilename = path.basename(modelPath);
      const modelInfo = AVAILABLE_MODELS[modelFilename];

      let sizeBytes = 0;
      if (downloaded) {
        try {
          const stats = fs.statSync(modelPath);
          sizeBytes = stats.size;
        } catch {
          // Ignore errors getting size
        }
      }

      // Check if dictation is currently active
      const isDictationActive = this.dictationControllers.anyActive();

      webview.postMessage({
        type: 'dictation:modelStatus',
        status: {
          downloaded,
          sizeBytes,
          path: modelPath,
          modelName: modelInfo?.name || modelFilename.replace('ggml-', '').replace('.bin', ''),
          modelSizeDisplay: modelInfo?.sizeDisplay || '',
          isDictationActive
        }
      });
    } catch (error) {
      console.error('[Ritemark] Failed to get model status:', error);
      webview.postMessage({
        type: 'dictation:modelStatus',
        status: {
          downloaded: false,
          sizeBytes: 0,
          path: '',
          modelName: 'unknown',
          modelSizeDisplay: '',
          isDictationActive: false
        }
      });
    }
  }

  /**
   * Remove downloaded model and notify webview
   */
  private async removeModel(webview: vscode.Webview): Promise<void> {
    // Never under a running transcription, wherever it was started (the editor or the prompt box)
    if (this.dictationControllers.anyActive()) {
      webview.postMessage({ type: 'dictation:modelRemoved', success: false, error: 'Dictation is running. Stop it, then remove the model.' });
      return;
    }
    try {
      const { AVAILABLE_MODELS, getModelPath, withFileRetry } = await import('./whisperCpp');

      // Every speech model Ritemark downloads, not only this computer's
      // default: an Intel Mac that downloaded the 1.5 GB model before R13
      // would otherwise keep it forever, out of sight (Sprint 129).
      let removed = false;
      for (const name of Object.keys(AVAILABLE_MODELS)) {
        const modelPath = getModelPath(name);
        for (const file of [modelPath, modelPath + '.partial']) {
          if (fs.existsSync(file)) {
            // Windows refuses to delete a file another process (antivirus) holds
            await withFileRetry(() => fs.unlinkSync(file));
            removed ||= file === modelPath;
          }
        }
      }
      if (removed) {
        vscode.window.showInformationMessage('Voice model removed successfully.');
      }

      webview.postMessage({
        type: 'dictation:modelRemoved',
        success: true
      });
    } catch (error) {
      console.error('[Ritemark] Failed to remove model:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      vscode.window.showErrorMessage(`Failed to remove model: ${errorMessage}`);
      webview.postMessage({
        type: 'dictation:modelRemoved',
        success: false,
        error: errorMessage
      });
    }
  }
}
