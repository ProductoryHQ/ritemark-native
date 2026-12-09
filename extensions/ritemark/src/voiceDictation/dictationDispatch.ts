export interface DictationMessage { type: string; language?: string; audio?: string }
export interface DictationActions {
  post: (message: object) => void;
  prepare: (language: string) => void;
  start: (language: string) => void;
  audio: (audio: string) => void;
  stop: () => void;
  /** #1217: the prompt box's Cancel. Drop what this recording still holds; answer "idle" when nothing more will come. */
  cancel: () => void;
  mode: () => void;
  modelStatus: () => void;
  removeModel: () => void;
}
export function dispatchDictation(message: DictationMessage, enabled: boolean, actions: DictationActions): boolean {
  if (!message.type.startsWith('dictation:')) return false;
  if (!enabled) {
    if (message.type === 'dictation:cancel') actions.post({ type: 'dictation:status', status: 'idle' });
    else if (message.type !== 'dictation:stop') actions.post({ type: 'dictation:error', error: 'Voice dictation is not available' });
    return true;
  }
  switch (message.type) {
    case 'dictation:prepare': actions.prepare(message.language || 'en'); return true;
    case 'dictation:start': actions.start(message.language || 'en'); return true;
    case 'dictation:audioChunk': actions.audio(message.audio as string); return true;
    case 'dictation:stop': actions.stop(); return true;
    case 'dictation:cancel': actions.cancel(); return true;
    case 'dictation:getMode': actions.mode(); return true;
    case 'dictation:getModelStatus': actions.modelStatus(); return true;
    case 'dictation:removeModel': actions.removeModel(); return true;
    default: return false;
  }
}
