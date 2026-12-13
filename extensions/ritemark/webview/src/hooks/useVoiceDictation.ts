import { useState, useCallback, useRef, useEffect, useSyncExternalStore } from 'react'
import { sendToExtension, onMessage, emitInternalEvent } from '../bridge'
import { DICTATION_SETTINGS_KEY, DEFAULT_DICTATION_SETTINGS } from '../components/DictationSettingsModal'
import { classifyCaptureError } from '../components/transcribe/recording/capture'
import {
  dictationStateCopy,
  HOST_PROBLEMS,
  problemFromCapture,
  type DictationMode,
  type DictationProblem,
  type ProblemStage,
} from '../components/dictationProblems'
import { levelOf, MUTED_SECONDS, reachesLiveLevel } from './dictationLevel'
import { claimDictation, heldElsewhere, ownsDictation, releaseDictation, releaseDictationAfter, subscribeDictationOwner } from './dictationOwner'

/**
 * preparing: the host checks the engine and model, the microphone starts.
 * listening/processing: recording (processing = live text on its way).
 * finishing: Stop was pressed; the host is still turning speech into text.
 */
export type DictationState = 'idle' | 'preparing' | 'listening' | 'processing' | 'finishing' | 'error'

/** Deferred mode sends audio to the host at this pace; it transcribes 28 s pieces. */
const DEFERRED_SEND_MS = 5000
/** With no estimate yet, "This can take up to a minute" turns into "Still processing" after this. */
const UNMEASURED_WAIT_SECONDS = 60

/**
 * Get chunk duration from localStorage settings
 */
function getChunkDuration(): number {
  try {
    const stored = localStorage.getItem(DICTATION_SETTINGS_KEY)
    if (stored) {
      const settings = JSON.parse(stored)
      return settings.chunkDuration || DEFAULT_DICTATION_SETTINGS.chunkDuration
    }
  } catch {
    // Ignore errors
  }
  return DEFAULT_DICTATION_SETTINGS.chunkDuration
}

/** Sprint 129 R5/R6: why dictation stopped, shown by DictationProblemDialog. */
export interface DictationProblemState {
  code: DictationProblem
  /** The host's own text for "generic"; the model size for "model-missing". */
  detail?: string
  stage?: ProblemStage
}

export interface VoiceDictationHook {
  state: DictationState
  /** Sprint 129 R12: live text, or all of it after Stop. */
  mode: DictationMode
  problem: DictationProblemState | null
  /** Close the problem dialog and return to idle. */
  dismissProblem: () => void
  isListening: boolean
  currentLanguage: string | null
  startDictation: (language: string) => Promise<void>
  stopDictation: (options?: { keepProblem?: boolean }) => void
  /** Click while preparing: the microphone will not start. */
  cancelStart: () => void
  /**
   * #1217, the prompt box's record bar: ✕ Cancel. Stops at once and throws away what this recording would still add;
   * the host stops transcribing and no more words come in. The hook is idle again straight away.
   */
  cancelDictation: () => void
  /** #1217: the microphone's level, 0 to 1, about twelve times a second while it records (the record bar's waveform). */
  subscribeLevel: (listener: (level: number) => void) => () => void
  /** #1232: another control in this webview holds the one dictation, so this one cannot start now. */
  busyElsewhere: boolean
}

/**
 * Resample audio from source rate to target rate using linear interpolation
 */
function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) {
    return samples
  }

  const ratio = fromRate / toRate
  const newLength = Math.round(samples.length / ratio)
  const result = new Float32Array(newLength)

  for (let i = 0; i < newLength; i++) {
    const srcIndex = i * ratio
    const srcIndexFloor = Math.floor(srcIndex)
    const srcIndexCeil = Math.min(srcIndexFloor + 1, samples.length - 1)
    const t = srcIndex - srcIndexFloor

    // Linear interpolation
    result[i] = samples[srcIndexFloor] * (1 - t) + samples[srcIndexCeil] * t
  }

  return result
}

/**
 * Convert Float32Array PCM samples to WAV format
 * Whisper expects: 16kHz, mono, 16-bit PCM
 */
function float32ToWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1
  const bitsPerSample = 16
  const bytesPerSample = bitsPerSample / 8
  const dataLength = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)

  // WAV header
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true) // Subchunk1Size
  view.setUint16(20, 1, true) // AudioFormat (PCM)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true) // ByteRate
  view.setUint16(32, numChannels * bytesPerSample, true) // BlockAlign
  view.setUint16(34, bitsPerSample, true)
  writeString(36, 'data')
  view.setUint32(40, dataLength, true)

  // Convert float32 samples to int16
  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7FFF
    view.setInt16(offset, int16, true)
    offset += 2
  }

  return buffer
}

/**
 * Convert ArrayBuffer to base64 string without stack overflow
 * Uses chunked approach for large buffers
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 8192
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
    binary += String.fromCharCode.apply(null, Array.from(chunk))
  }
  return btoa(binary)
}

/**
 * Check whether the microphone feature is delegated to this webview iframe
 * via Permissions Policy. When the iframe's allow attribute lacks 'microphone',
 * getUserMedia fails with NotAllowedError before any OS permission is consulted
 * (GH #116) — a Ritemark packaging bug, not something the user can fix.
 */
function isMicrophoneDelegated(): boolean {
  try {
    const fp = (document as Document & {
      featurePolicy?: { allowsFeature(feature: string): boolean }
    }).featurePolicy
    return fp ? fp.allowsFeature('microphone') : true
  } catch {
    return true
  }
}

/**
 * Count audio input devices visible to this context.
 * Returns -1 if enumeration itself fails.
 */
async function countAudioInputs(): Promise<number> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter(d => d.kind === 'audioinput').length
  } catch {
    return -1
  }
}

/**
 * Hook for voice dictation using Web Audio API
 *
 * Captures microphone audio as raw PCM and converts to WAV format
 * for whisper.cpp transcription.
 *
 * Audio format: 16kHz, mono, 16-bit PCM (WAV)
 */
export function useVoiceDictation(languageName: (code: string) => string = code => code, onText?: (text: string) => void, enabled = true,
  /** #1232: the comment box drops its recording when it closes; the document and the composer keep their words. */
  { cancelOnUnmount = false }: { cancelOnUnmount?: boolean } = {},
): VoiceDictationHook {
  const onTextRef = useRef(onText)
  onTextRef.current = onText
  const [state, setState] = useState<DictationState>('idle')
  const [mode, setMode] = useState<DictationMode>('live')
  const [problem, setProblem] = useState<DictationProblemState | null>(null)
  const [currentLanguage, setCurrentLanguage] = useState<string | null>(null)
  // undefined until the host says; null when nothing is measured on this computer yet
  const [waitSeconds, setWaitSeconds] = useState<number | null | undefined>(undefined)
  const [overdue, setOverdue] = useState(false)

  const audioContextRef = useRef<AudioContext | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const audioBufferRef = useRef<Float32Array[]>([])
  const sendIntervalRef = useRef<number | null>(null)
  const actualSampleRateRef = useRef<number>(16000)
  const selectedLanguageRef = useRef<string>('en')
  /** True from microphone start to Stop, whatever the button shows meanwhile. */
  const recordingRef = useRef<boolean>(false)
  const startCancelledRef = useRef<boolean>(false)
  const owner = useRef({ document: !onText, discarding: false }).current
  const preparePendingRef = useRef(false)
  const hostCapturingRef = useRef(false)
  /** Samples seen so far, and whether any reached a live microphone's level (dictationLevel.ts). */
  const silenceRef = useRef({ samples: 0, heard: false })
  const stopRef = useRef<() => void>(() => undefined)
  const modeRef = useRef<DictationMode>('live')
  /** #1217: after Cancel, until the host says it is idle, nothing it sends for that recording counts. */
  const discardingRef = useRef<boolean>(false)
  /** #1217: a start asked for while the host still winds down a cancelled recording; it goes when the host is idle. */
  const pendingStartRef = useRef<string | null>(null)
  const levelListenersRef = useRef(new Set<(level: number) => void>())

  const isListening = state === 'listening'

  // Sprint 129 R12: the host says which way this computer dictates.
  useEffect(() => {
    const unsubscribe = onMessage((message: { type: string; [key: string]: unknown }) => {
      if (message.type === 'dictation:mode' && (message.mode === 'live' || message.mode === 'deferred')) {
        modeRef.current = message.mode
        setMode(message.mode)
      }
    })
    // The prompt box asks only once dictation is available there (#1217: the hook lives in the box itself)
    if (enabled) sendToExtension('dictation:getMode', {})
    return unsubscribe
  }, [enabled])

  // The placeholder at the cursor follows the state (App.tsx inserts it).
  useEffect(() => {
    if (onText) return
    const active = state !== 'idle' && state !== 'error'
    const copy = active ? dictationStateCopy(state, mode, languageName(currentLanguage || 'en'), { seconds: waitSeconds, overdue }) : null
    if (copy?.placeholder) {
      emitInternalEvent('dictation:placeholder', { text: copy.placeholder })
    } else {
      emitInternalEvent('dictation:placeholder-clear')
    }
  }, [state, mode, currentLanguage, waitSeconds, overdue, languageName, onText])

  // "Speak, then text": past 1.5x the estimate, say the computer needs longer.
  useEffect(() => {
    if (state !== 'finishing' || mode !== 'deferred') return
    const timer = window.setTimeout(() => setOverdue(true), (waitSeconds ? waitSeconds * 1.5 : UNMEASURED_WAIT_SECONDS) * 1000)
    return () => window.clearTimeout(timer)
  }, [state, mode, waitSeconds])

  /**
   * Start dictation - first checks model, then starts capture
   */
  const startDictation = useCallback(async (language: string) => {
    if (!enabled || (ownsDictation(owner) && !discardingRef.current) || !claimDictation(owner)) return
    try {
      startCancelledRef.current = false
      setState('preparing')
      setProblem(null)
      setCurrentLanguage(language)
      selectedLanguageRef.current = language

      // #1217: the host is still winding down a cancelled recording; start once it is idle
      if (discardingRef.current) {
        pendingStartRef.current = language
        return
      }

      // First, tell extension to prepare (check model, download if needed)
      owner.discarding = false
      preparePendingRef.current = true
      sendToExtension('dictation:prepare', { language })

      // Wait for 'dictation:ready' message before starting mic capture
    } catch (err) {
      preparePendingRef.current = false
      releaseDictation(owner)
      console.error('[Dictation] Failed to prepare dictation:', err)
      setProblem({ code: 'engine-failed' })
      setState('error')
    }
  }, [enabled, owner])

  /**
   * Actually start microphone capture (called after model is ready)
   * Uses Web Audio API to capture raw PCM samples
   */
  const startMicCapture = useCallback(async () => {
    try {
      // Request microphone access
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        }
      })
      if (startCancelledRef.current) {
        stream.getTracks().forEach(track => track.stop())
        releaseDictation(owner)
        return
      }
      streamRef.current = stream

      // Create AudioContext for raw PCM capture
      // Don't force 16kHz - browsers often ignore it and use native rate (48kHz on macOS)
      // We'll resample to 16kHz before sending to whisper
      const audioContext = new AudioContext()
      audioContextRef.current = audioContext
      actualSampleRateRef.current = audioContext.sampleRate

      // Resume AudioContext if suspended (required for user gesture policy)
      if (audioContext.state === 'suspended') {
        await audioContext.resume()
      }

      if (startCancelledRef.current) {
        stream.getTracks().forEach(track => track.stop())
        streamRef.current = null
        if (audioContext.state !== 'closed') void audioContext.close()
        audioContextRef.current = null
        releaseDictation(owner)
        return
      }

      // Create source from microphone stream
      const source = audioContext.createMediaStreamSource(stream)
      sourceRef.current = source

      // Create ScriptProcessor for raw PCM access
      // Buffer size of 4096 samples at 48kHz = ~85ms chunks (will be resampled to 16kHz)
      const processor = audioContext.createScriptProcessor(4096, 1, 1)
      processorRef.current = processor

      // Collect audio samples
      silenceRef.current = { samples: 0, heard: false }
      processor.onaudioprocess = (event) => {
        const inputData = event.inputBuffer.getChannelData(0)
        // Copy the samples (they're reused by the audio system)
        audioBufferRef.current.push(new Float32Array(inputData))
        if (levelListenersRef.current.size > 0) {
          const level = levelOf(inputData)
          levelListenersRef.current.forEach(listener => listener(level))
        }
        const silence = silenceRef.current
        if (!silence.heard) {
          silence.heard = reachesLiveLevel(inputData)
          silence.samples += inputData.length
          if (!silence.heard && silence.samples >= actualSampleRateRef.current * MUTED_SECONDS) {
            // Muted or blocked: stop now. The host finds only silence and says so.
            silence.heard = true
            window.setTimeout(() => stopRef.current(), 0)
          }
        }
      }
      // Connect: mic -> processor -> muted gain (prevents echo/feedback)
      // ScriptProcessor needs to be connected to output to process, but we mute it
      const muteNode = audioContext.createGain()
      muteNode.gain.value = 0 // Mute - prevents mic audio from playing through speakers
      source.connect(processor)
      processor.connect(muteNode)
      muteNode.connect(audioContext.destination)

      // Send accumulated audio at configured interval. In deferred mode the
      // setting means nothing to the user (R12); the host cuts 28 s pieces.
      const chunkDuration = modeRef.current === 'deferred' ? DEFERRED_SEND_MS : getChunkDuration()
      sendIntervalRef.current = window.setInterval(() => {
        if (audioBufferRef.current.length > 0) {
          // Concatenate all buffered samples
          const totalLength = audioBufferRef.current.reduce((sum, arr) => sum + arr.length, 0)
          const combined = new Float32Array(totalLength)
          let offset = 0
          for (const chunk of audioBufferRef.current) {
            combined.set(chunk, offset)
            offset += chunk.length
          }

          // Resample to 16kHz (whisper requirement) and convert to WAV
          const resampled = resample(combined, actualSampleRateRef.current, 16000)
          const wavBuffer = float32ToWav(resampled, 16000)
          const base64 = arrayBufferToBase64(wavBuffer)

          // Live: this part of the speech is now being turned into text.
          if (modeRef.current === 'live') {
            setState(current => current === 'listening' ? 'processing' : current)
          }
          sendToExtension('dictation:audioChunk', { audio: base64 })

          // Clear buffer
          audioBufferRef.current = []
        }
      }, chunkDuration)

      // Notify extension that dictation has started with selected language
      hostCapturingRef.current = true
      sendToExtension('dictation:start', { language: selectedLanguageRef.current })

      recordingRef.current = true
      setState('listening')

    } catch (err) {
      console.error('[Dictation] Failed to start mic capture:', err)
      // Sprint 129 R5: the same reading as Transcribe Record. A Permissions-Policy
      // block is a Ritemark packaging bug (GH #116), not the user's settings; a
      // NotFoundError while devices exist means the OS is refusing access.
      const name = err instanceof Error ? err.name : undefined
      const delegated = isMicrophoneDelegated()
      const audioInputs = name === 'NotFoundError' || name === 'DevicesNotFoundError' ? await countAudioInputs() : 1
      if (startCancelledRef.current) {
        releaseDictation(owner)
        return
      }
      streamRef.current?.getTracks().forEach(track => track.stop())
      streamRef.current = null
      void audioContextRef.current?.close()
      audioContextRef.current = null
      releaseDictation(owner)
      const code = classifyCaptureError(name, { delegated, audioInputs })
      if (code === 'internal-config') {
        console.error('[Dictation] Microphone is not delegated to the webview iframe (Permissions Policy). This is a Ritemark packaging bug — see GH #116.')
      }
      setProblem({ code: problemFromCapture(code) })
      setState('error')
    }
  }, [owner])

  /**
   * Stop microphone capture and cleanup
   */
  const stopDictation = useCallback((options?: { keepProblem?: boolean }) => {
    // Guard: only do work if we have active audio resources
    const hasActiveResources = streamRef.current || audioContextRef.current || sendIntervalRef.current

    // Stop send interval
    if (sendIntervalRef.current) {
      clearInterval(sendIntervalRef.current)
      sendIntervalRef.current = null
    }

    // Send any remaining audio
    if (audioBufferRef.current.length > 0) {
      const totalLength = audioBufferRef.current.reduce((sum, arr) => sum + arr.length, 0)
      const combined = new Float32Array(totalLength)
      let offset = 0
      for (const chunk of audioBufferRef.current) {
        combined.set(chunk, offset)
        offset += chunk.length
      }
      const resampled = resample(combined, actualSampleRateRef.current, 16000)
      const wavBuffer = float32ToWav(resampled, 16000)
      const base64 = arrayBufferToBase64(wavBuffer)
      sendToExtension('dictation:audioChunk', { audio: base64 })
      audioBufferRef.current = []
    }

    // Disconnect processor
    if (processorRef.current) {
      processorRef.current.disconnect()
      processorRef.current = null
    }

    // Disconnect source
    if (sourceRef.current) {
      sourceRef.current.disconnect()
      sourceRef.current = null
    }

    // Close audio context
    if (audioContextRef.current) {
      audioContextRef.current.close()
      audioContextRef.current = null
    }

    // Stop all audio tracks
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }

    recordingRef.current = false

    // Only notify extension and emit events if we had active resources
    if (hasActiveResources) {
      sendToExtension('dictation:stop', {})
    }

    // A host-reported problem stops the microphone but keeps its dialog open.
    if (options?.keepProblem) {
      setState('error')
    } else if (hasActiveResources) {
      // R8/R12: the host still turns the last speech into text; it answers
      // with "idle" when the text is in.
      setOverdue(false)
      setWaitSeconds(undefined)
      setState('finishing')
      setProblem(null)
    } else if (!hostCapturingRef.current) {
      setState('idle')
      setProblem(null)
    }
  }, [])

  const cancelStart = useCallback(() => {
    startCancelledRef.current = true
    pendingStartRef.current = null
    setState('idle')
  }, [])

  /** Stop the microphone and drop the audio not yet sent (#1217's Cancel). */
  const releaseCapture = useCallback(() => {
    if (sendIntervalRef.current) {
      clearInterval(sendIntervalRef.current)
      sendIntervalRef.current = null
    }
    audioBufferRef.current = []
    processorRef.current?.disconnect()
    processorRef.current = null
    sourceRef.current?.disconnect()
    sourceRef.current = null
    void audioContextRef.current?.close()
    audioContextRef.current = null
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    recordingRef.current = false
  }, [])

  const cancelDictation = useCallback(() => {
    if (state === 'preparing') {
      cancelStart()
      return
    }
    if (state !== 'listening' && state !== 'processing' && state !== 'finishing') return
    releaseCapture()
    // The host stops, drops what it still holds and answers "idle"; until then its words are not this box's
    discardingRef.current = true
    owner.discarding = true
    sendToExtension('dictation:cancel', {})
    setOverdue(false)
    setWaitSeconds(undefined)
    setProblem(null)
    setState('idle')
  }, [state, cancelStart, releaseCapture, owner])

  const subscribeLevel = useCallback((listener: (level: number) => void) => {
    levelListenersRef.current.add(listener)
    return () => { levelListenersRef.current.delete(listener) }
  }, [])

  stopRef.current = stopDictation

  const dismissProblem = useCallback(() => {
    setProblem(null)
    setState('idle')
  }, [])


  /**
   * Listen for messages from extension
   */
  useEffect(() => {
    if (!enabled) return
    const handleMessage = (message: { type: string; [key: string]: unknown }) => {
      if (!ownsDictation(owner)) return
      // #1217: a cancelled recording's last words, its "finishing" and any problem it would report are dropped; the
      // host's "idle" ends the cancel, and a start asked for meanwhile goes then
      if (discardingRef.current && message.type.startsWith('dictation:')) {
        if (message.type === 'dictation:status' && message.status === 'idle') {
          discardingRef.current = false
          hostCapturingRef.current = false
          const language = pendingStartRef.current
          pendingStartRef.current = null
          if (language === null) releaseDictation(owner)
          else {
            owner.discarding = false
            preparePendingRef.current = true
            sendToExtension('dictation:prepare', { language })
          }
        }
        if (message.type !== 'dictation:mode') return
      }
      switch (message.type) {
        case 'dictation:ready':
          preparePendingRef.current = false
          // A click while preparing cancelled the start: leave the microphone off.
          if (startCancelledRef.current) {
            releaseDictation(owner)
            break
          }
          startMicCapture()
          break

        case 'dictation:cancelled':
          preparePendingRef.current = false
          releaseDictation(owner)
          setState(current => current === 'preparing' ? 'idle' : current)
          break

        case 'dictation:status': {
          const status = message.status as string
          if (status === 'processing' || status === 'listening') {
            // Only while recording; after Stop the button keeps "finishing".
            if (recordingRef.current) setState(status)
          } else if (status === 'finishing') {
            setWaitSeconds(typeof message.waitSeconds === 'number' ? message.waitSeconds : message.waitSeconds === null ? null : undefined)
            setState(current => current === 'error' ? current : 'finishing')
          } else if (status === 'idle' && hostCapturingRef.current) {
            if (!recordingRef.current) {
              hostCapturingRef.current = false
              releaseDictation(owner)
            }
            setOverdue(false)
            setWaitSeconds(undefined)
            setState(current => current === 'error' || recordingRef.current ? current : 'idle')
          }
          break
        }

        case 'dictation:problem': {
          preparePendingRef.current = false
          if (!hostCapturingRef.current) releaseDictation(owner)
          if (startCancelledRef.current) break
          // Sprint 129 R6: the engine cannot run, or the model is missing.
          const code = message.problem as DictationProblem
          const detail = typeof message.detail === 'string' ? message.detail : undefined
          const stage: ProblemStage | undefined = message.stage === 'transcribing' ? 'transcribing' : undefined
          setProblem(HOST_PROBLEMS.includes(code) ? { code, detail, stage } : { code: 'generic' })
          stopDictation({ keepProblem: true })
          break
        }

        case 'dictation:error':
          preparePendingRef.current = false
          if (!hostCapturingRef.current) releaseDictation(owner)
          if (startCancelledRef.current) break
          setProblem({ code: 'generic', detail: (message.error as string) || undefined })
          stopDictation({ keepProblem: true })
          break

        case 'dictation:stop-capture':
          // Sprint 129 R8: the computer could not keep up. The host has already
          // said so in a toast and still inserts what was captured.
          stopDictation()
          break

        case 'dictation:transcription':
          if (typeof message.text === 'string') onTextRef.current?.(message.text)
          // App.tsx inserts the text where the placeholder is, then puts the
          // current placeholder back after it while dictation goes on.
          break
      }
    }

    const unsubscribe = onMessage(handleMessage)
    return unsubscribe
  }, [enabled, owner, stopDictation, startMicCapture])

  /**
   * Unmount. The document's button (header and card strip) and the composer stop and keep the words, as before #1232:
   * the host still turns the last speech into text and the document takes it. The comment box cancels: the box that
   * would take the words is gone. Either way the owner is held until the host settles (or a timeout).
   */
  useEffect(() => {
    return () => {
      if (!ownsDictation(owner)) return
      // A pending permission request must not start capture after the view goes.
      startCancelledRef.current = true
      const preparing = preparePendingRef.current
      const settledPrepare = (message: { type: string }) => [
        'dictation:ready', 'dictation:cancelled', 'dictation:problem', 'dictation:error',
      ].includes(message.type)
      const settledIdle = (message: { type: string; status?: unknown }) => message.type === 'dictation:status' && message.status === 'idle'
      if (!cancelOnUnmount) {
        if (recordingRef.current) stopDictation()
        if (preparing) releaseDictationAfter(owner, settledPrepare, { discard: false })
        else if (hostCapturingRef.current) releaseDictationAfter(owner, settledIdle, { discard: owner.discarding })
        else releaseDictation(owner)
        return
      }
      releaseCapture()
      if (preparing) {
        releaseDictationAfter(owner, settledPrepare)
      } else if (hostCapturingRef.current) {
        releaseDictationAfter(owner, settledIdle)
        if (!discardingRef.current) sendToExtension('dictation:cancel', {})
      } else {
        releaseDictation(owner)
      }
    }
  }, [enabled, owner, releaseCapture, stopDictation, cancelOnUnmount])

  const busyElsewhere = useSyncExternalStore(subscribeDictationOwner, () => heldElsewhere(owner), () => false)

  return {
    state,
    mode,
    problem,
    dismissProblem,
    isListening,
    currentLanguage,
    startDictation,
    stopDictation,
    cancelStart,
    cancelDictation,
    subscribeLevel,
    busyElsewhere,
  }
}
