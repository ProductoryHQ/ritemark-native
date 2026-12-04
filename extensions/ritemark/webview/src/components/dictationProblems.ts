/**
 * Sprint 129 R5/R6: every reason dictation cannot start or had to stop, and what
 * the user is told about it, per platform. R12: also what the mic button and the
 * in-document placeholder say in each dictation state, live or "speak, then text".
 *
 * The extension host sends a problem code (`dictation:problem`); microphone
 * failures are classified here from getUserMedia with the classifier Transcribe
 * Record uses. Wording reviewed with ux-expert on 2026-10-12: plain words, the
 * Windows switches named rather than a menu path (the button opens the page),
 * and "Try again" wherever the user can fix it.
 */

import type { CaptureFailureCode } from './transcribe/recording/capture'
import type { WebviewPlatform } from '../hooks/usePlatform'

export type DictationProblem =
  | 'mic-silent'
  | 'mic-blocked'
  | 'mic-missing'
  | 'mic-busy'
  | 'mic-internal'
  | 'mic-unexpected'
  | 'engine-missing'
  | 'engine-blocked'
  | 'engine-cpu'
  | 'engine-failed'
  | 'engine-unavailable'
  | 'model-missing'
  | 'generic'

/** What a dialog button does. "retry" runs the normal mic-button start, which also offers the model download. */
export type DictationAction = 'open-mic-settings' | 'retry' | 'close'

export interface ProblemButton {
  label: string
  tooltip: string
  action: DictationAction
}

export interface ProblemCopy {
  title: string
  /** Body text; `strong` marks the names of settings the user has to find. */
  body: Array<{ text: string; strong?: boolean }>
  icon: 'microphone' | 'warning'
  primary: ProblemButton
  secondary?: ProblemButton
}

/** Problem codes the extension host may send; anything else is shown as "generic". */
export const HOST_PROBLEMS: readonly DictationProblem[] = [
  'mic-silent', 'engine-missing', 'engine-blocked', 'engine-cpu', 'engine-failed', 'engine-unavailable', 'model-missing',
]

export function problemFromCapture(code: CaptureFailureCode): DictationProblem {
  switch (code) {
    case 'os-denied': return 'mic-blocked'
    case 'no-device': return 'mic-missing'
    case 'device-busy': return 'mic-busy'
    case 'internal-config': return 'mic-internal'
    case 'unexpected': return 'mic-unexpected'
  }
}

function openSettings(platform: WebviewPlatform): ProblemButton {
  return {
    label: 'Open microphone settings',
    tooltip: platform === 'win32'
      ? 'Opens Windows Settings at the microphone page'
      : 'Opens System Settings at the microphone page',
    action: 'open-mic-settings',
  }
}

const close: ProblemButton = { label: 'Close', tooltip: 'Close this message', action: 'close' }

function retry(tooltip: string): ProblemButton {
  return { label: 'Try again', tooltip, action: 'retry' }
}

/**
 * When the problem came up. `transcribing`: speech was recorded and could not be
 * turned into text, so the dialog says "Dictation stopped" rather than "Can't
 * Start" (Windows test, bug D).
 */
export type ProblemStage = 'starting' | 'transcribing'

export function dictationProblemCopy(problem: DictationProblem, platform: WebviewPlatform, detail?: string, stage: ProblemStage = 'starting'): ProblemCopy {
  const copy = problemCopy(problem, platform, detail)
  if (stage === 'transcribing' && copy.title === "Dictation can't start") {
    return {
      ...copy,
      title: 'Dictation stopped',
      body: [{ text: "Your recording couldn't be turned into text. " }, ...copy.body],
    }
  }
  return copy
}

function problemCopy(problem: DictationProblem, platform: WebviewPlatform, detail?: string): ProblemCopy {
  const windows = platform === 'win32'
  switch (problem) {
    case 'mic-silent':
      // Windows test, bug C/B: a muted microphone (or one Windows blocks) sends
      // only zeros, and whisper invented words for them.
      return {
        title: 'Ritemark heard nothing',
        body: [{
          text: windows
            ? 'Your microphone sent only silence. Check that it isn\'t muted (many laptops have a mute key) and that Windows lets desktop apps use it.'
            : 'Your microphone sent only silence. Check that it isn\'t muted, and that Ritemark is allowed to use it in Microphone settings.',
        }],
        icon: 'microphone',
        primary: openSettings(platform),
        secondary: retry('Start dictation again'),
      }
    case 'mic-blocked':
      return windows
        ? {
            title: 'Microphone access is off',
            body: [
              { text: 'Windows is blocking your microphone. Open microphone settings and turn on ' },
              { text: 'Microphone access', strong: true },
              { text: ' and ' },
              { text: 'Let desktop apps access your microphone', strong: true },
              { text: '. Ritemark is a desktop app.' },
            ],
            icon: 'microphone',
            primary: openSettings(platform),
            secondary: retry('Check again after changing the setting'),
          }
        : {
            title: 'Microphone access is off',
            body: [
              { text: 'macOS is blocking your microphone. Open microphone settings and turn on ' },
              { text: 'Ritemark', strong: true },
              { text: ' in the list.' },
            ],
            icon: 'microphone',
            primary: openSettings(platform),
            secondary: retry('Check again after changing the setting'),
          }
    case 'mic-missing':
      return {
        title: 'No microphone found',
        body: [{ text: "Ritemark can't find a microphone. Connect one, then try again." }],
        icon: 'microphone',
        primary: retry('Look for a microphone again and start dictating'),
      }
    case 'mic-busy':
      return windows
        ? {
            title: "Microphone couldn't start",
            body: [{ text: 'Another app may be using your microphone, or Windows may be blocking it. Close other apps that use it, or check the settings.' }],
            icon: 'microphone',
            primary: openSettings(platform),
            secondary: retry('Try the microphone again'),
          }
        : {
            title: "Microphone couldn't start",
            body: [{ text: 'Another app may be using your microphone. Close other apps that use it, then try again.' }],
            icon: 'microphone',
            primary: retry('Try the microphone again'),
          }
    case 'mic-unexpected':
      return {
        title: "Microphone couldn't start",
        body: [{ text: "Ritemark couldn't start the microphone. Please try again." }],
        icon: 'microphone',
        primary: retry('Try the microphone again'),
        secondary: close,
      }
    case 'mic-internal':
      return {
        title: "Dictation isn't working",
        body: [{ text: 'This version of Ritemark has a setup problem that stops dictation. Please update Ritemark.' }],
        icon: 'warning',
        primary: close,
      }
    case 'engine-missing':
      return {
        title: "Dictation can't start",
        body: [{ text: 'A part of Ritemark that dictation needs is missing. Reinstalling Ritemark will restore it.' }],
        icon: 'warning',
        primary: close,
      }
    case 'engine-blocked':
      return {
        title: "Dictation can't start",
        body: [{
          text: windows
            ? 'Windows Security or your antivirus stopped dictation from starting. Allow Ritemark in it, then try again.'
            : "Your Mac's security settings stopped dictation from starting.",
        }],
        icon: 'warning',
        primary: retry('Try starting dictation again'),
        secondary: close,
      }
    case 'engine-cpu':
      return {
        title: "Dictation can't start",
        body: [{ text: 'Dictation needs a newer processor than this computer has.' }],
        icon: 'warning',
        primary: close,
      }
    case 'engine-unavailable':
      return {
        title: "Dictation can't start",
        body: [{ text: "Dictation isn't available on this computer." }],
        icon: 'warning',
        primary: close,
      }
    case 'engine-failed':
      return {
        title: 'Dictation stopped',
        body: [{ text: 'Dictation stopped unexpectedly. Please try again.' }],
        icon: 'warning',
        primary: retry('Start dictation again'),
        secondary: close,
      }
    case 'model-missing':
      return {
        title: 'Speech model needed',
        body: [{ text: `Dictation needs its speech model, a one-time download${detail ? ` of about ${detail}` : ''}. It isn't on this computer right now.` }],
        icon: 'warning',
        primary: { label: 'Download speech model', tooltip: 'Download once. Dictation works offline afterwards.', action: 'retry' },
        secondary: close,
      }
    case 'generic':
      return {
        title: 'Dictation stopped',
        body: [{ text: detail || 'Dictation stopped unexpectedly. Please try again.' }],
        icon: 'warning',
        primary: close,
      }
  }
}

/**
 * Sprint 129 R12: `live` inserts text while the user speaks (Apple silicon);
 * `deferred` ("speak, then text") inserts it all after Stop, on computers where
 * one transcription takes ~20 s. The extension host decides (`dictation:mode`).
 */
export type DictationMode = 'live' | 'deferred'

export type DictationStateName = 'idle' | 'preparing' | 'listening' | 'processing' | 'finishing'

export interface DictationStateCopy {
  tooltip: string
  /** Text shown at the cursor in the document, or null for none. */
  placeholder: string | null
  /** The mic button's label, or null to show the language. */
  label: string | null
}

/**
 * What the mic button's tooltip and the placeholder say. Wording from the
 * ux-expert review of 2026-10-12: deferred mode never suggests live text, and
 * after Stop it says how long the wait usually is on this computer.
 */
export function dictationStateCopy(
  state: DictationStateName,
  mode: DictationMode,
  language: string,
  wait: { seconds?: number | null; overdue?: boolean } = {}
): DictationStateCopy {
  const deferred = mode === 'deferred'
  // Sprint 182 PR 2c: with no language (the prompt box, where Whisper hears it), the sentences name none
  // ("Dictating. Click to stop."; the Experience lead, 4 December 2026)
  const inLanguage = language ? ` in ${language}` : ''
  switch (state) {
    case 'idle':
      return {
        // The Experience lead, 2026-10-20 (#486): "Dictate, in Estonian".
        tooltip: language
          ? (deferred ? `Dictate, in ${language}. Your text appears after you stop.` : `Dictate, in ${language}`)
          : (deferred ? 'Dictate. Your text appears after you stop.' : 'Dictate'),
        placeholder: null,
        label: null,
      }
    case 'preparing':
      return { tooltip: 'Getting the microphone ready... Click to cancel.', placeholder: null, label: null }
    case 'listening':
      // Jarmo, 2026-10-12: while recording the button says what a click does.
      return deferred
        ? { tooltip: `Recording${inLanguage}. Click to stop and get your text.`, placeholder: '🎤 Recording... your text appears after you stop', label: 'Transcribe now' }
        : { tooltip: `Dictating${inLanguage}. Click to stop.`, placeholder: '🎤 Listening...', label: 'Stop' }
    case 'processing':
      // Live only: a part of the speech is being turned into text while recording goes on.
      return { tooltip: `Dictating${inLanguage}. Click to stop.`, placeholder: '⏳ Processing...', label: 'Stop' }
    case 'finishing':
      if (!deferred) {
        return { tooltip: 'Adding your last words. Please wait.', placeholder: '⏳ Adding your last words...', label: 'Finishing…' }
      }
      return {
        tooltip: "Processing your recording. Your text will be added when it's done.",
        // seconds: undefined until the host answers (no "up to a minute" flash),
        // null when nothing has been measured on this computer yet.
        placeholder: wait.overdue
          ? '⏳ Still processing. This computer needs a little longer.'
          : wait.seconds === undefined
            ? '⏳ Processing your recording.'
            : wait.seconds
              ? `⏳ Processing your recording. This usually takes about ${wait.seconds} seconds.`
              : '⏳ Processing your recording. This can take up to a minute.',
        label: 'Transcribing…',
      }
  }
}
