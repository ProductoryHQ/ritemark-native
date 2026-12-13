import React, { useState, useEffect, useRef } from 'react'
import { speakPromptTooltip, startsHoldToTalk } from './holdToTalk'
import { Icon } from './ui/Icon'
import { useVoiceDictation, type DictationState, type VoiceDictationHook } from '../hooks/useVoiceDictation'
import { LanguagePickerModal, WHISPER_LANGUAGES } from './LanguagePickerModal'
import { DictationSettingsModal } from './DictationSettingsModal'
import { DictationProblemDialog } from './DictationProblemDialog'
import { dictationProblemCopy, dictationStateCopy, type DictationAction } from './dictationProblems'
import { Tooltip } from './ui/tooltip'
import { Button } from './ui/button'
import { webviewPlatform } from '../hooks/usePlatform'
import { sendToExtension } from '../bridge'
import { defaultDictationLanguage, defaultRecentLanguages, dictationStartLanguage, hasLanguagePicker } from './dictationLanguage'

const KNOWN_LANGUAGES = WHISPER_LANGUAGES.map(l => l.code)

// Local storage keys
const RECENT_LANGUAGES_KEY = 'ritemark-dictation-recent-languages'
const LAST_LANGUAGE_KEY = 'ritemark-dictation-last-language'

// Get recent languages from local storage
function getRecentLanguages(): string[] {
  try {
    const stored = localStorage.getItem(RECENT_LANGUAGES_KEY)
    if (stored) {
      return JSON.parse(stored)
    }
  } catch {
    // Ignore errors
  }
  return defaultRecentLanguages(KNOWN_LANGUAGES) // The person's own language, then English (#486)
}

// Get last used language
function getLastLanguage(): string {
  try {
    const stored = localStorage.getItem(LAST_LANGUAGE_KEY)
    if (stored) {
      return stored
    }
  } catch {
    // Ignore errors
  }
  return defaultDictationLanguage(KNOWN_LANGUAGES)
}

// Get language name by code
export function getLanguageName(code: string): string {
  const lang = WHISPER_LANGUAGES.find(l => l.code === code)
  return lang?.name || code.toUpperCase()
}

// Save recent language to local storage
function saveRecentLanguage(code: string): void {
  try {
    // Save as last used
    localStorage.setItem(LAST_LANGUAGE_KEY, code)

    // Update recent list
    const recent = getRecentLanguages()
    const filtered = recent.filter(c => c !== code)
    const updated = [code, ...filtered].slice(0, 5) // Keep last 5
    localStorage.setItem(RECENT_LANGUAGES_KEY, JSON.stringify(updated))
  } catch {
    // Ignore errors
  }
}

/**
 * Voice dictation split button
 *
 * Design:
 * - Primary (left): Start/stop dictation with last used language
 * - Secondary (right dropdown): Select language
 */
interface VoiceDictationButtonProps {
  onText?: (text: string) => void
  focusRef?: React.RefObject<HTMLTextAreaElement>
  idleTooltip?: string
  /** #1232: while another control holds the dictation, this one is disabled and its tooltip says why. */
  busyTooltip?: string
  /** Sprint 182 PR 2b: tells the prompt box when dictation starts and stops, so Send waits (the Experience lead) */
  onActiveChange?: (active: boolean) => void
}

export function VoiceDictationButton(props: VoiceDictationButtonProps = {}) {
  const dictation = useVoiceDictation(getLanguageName, props.onText)
  return <VoiceDictationControl {...props} dictation={dictation} />
}

/**
 * #1217: the button itself, around a dictation its owner holds. The prompt box holds its own (its record bar stops,
 * cancels and sends it), so the button, its hold-to-talk keys and its problem dialog stay mounted while the bar shows.
 */
export function VoiceDictationControl({ onText, focusRef, idleTooltip, busyTooltip, onActiveChange, dictation }: VoiceDictationButtonProps & { dictation: VoiceDictationHook }) {
  const { state, mode, problem, dismissProblem, currentLanguage, startDictation, stopDictation, cancelStart } = dictation
  const [showDropdown, setShowDropdown] = useState(false)
  const [showFullPicker, setShowFullPicker] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [recentLanguages, setRecentLanguages] = useState<string[]>(getRecentLanguages)
  const [lastLanguage, setLastLanguage] = useState<string>(getLastLanguage)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const dropdownTriggerRef = useRef<HTMLButtonElement>(null)
  // Sprint 182 PR 2c (Jarmo, 4 December 2026: "auto-detect, as claude does"): the prompt box has no language picker;
  // Whisper hears the language. The editor keeps its picker and the language picked there.
  const startLanguage = dictationStartLanguage(Boolean(onText), lastLanguage)

  // Load settings on mount
  useEffect(() => {
    setRecentLanguages(getRecentLanguages())
    setLastLanguage(getLastLanguage())
  }, [])

  // Sprint 129 R5/R6: the problem dialog's buttons. Opening Settings keeps the
  // dialog open, so the user can come back and press Try again.
  const handleProblemAction = (action: DictationAction) => {
    if (action === 'open-mic-settings') {
      sendToExtension('system:openMicSettings', {})
    } else if (action === 'retry') {
      dismissProblem()
      startDictation(startLanguage)
    } else {
      dismissProblem()
    }
  }

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (dropdownRef.current && !dropdownRef.current.contains(target)) {
        setShowDropdown(false)
      }
    }
    // Escape closes it too and hands the keyboard back to the button that opened it, as Ritemark's other menus
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setShowDropdown(false)
      dropdownTriggerRef.current?.focus()
    }
    if (showDropdown) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown, true)
      return () => {
        document.removeEventListener('mousedown', handleClickOutside)
        document.removeEventListener('keydown', handleKeyDown, true)
      }
    }
  }, [showDropdown])

  // Handle primary button click - start/stop with last language
  const handlePrimaryClick = () => {
    if (state === 'listening' || state === 'processing') {
      stopDictation()
    } else if (state === 'preparing') {
      cancelStart()
    } else if (state === 'idle' || state === 'error') {
      // The editor starts with its last used language; the prompt box lets Whisper hear it
      startDictation(startLanguage)
      focusRef?.current?.focus()
    }
    // finishing: the button is disabled until the text is in
  }

  const stateRef = useRef(state)
  stateRef.current = state
  const heldRef = useRef(false)
  useEffect(() => {
    if (!focusRef) return
    const down = (event: KeyboardEvent) => {
      if (startsHoldToTalk(event) && document.activeElement === focusRef.current && !heldRef.current && (stateRef.current === 'idle' || stateRef.current === 'error')) {
        event.preventDefault()
        heldRef.current = true
        void startDictation(startLanguage)
      }
    }
    const up = (event: KeyboardEvent) => {
      if (heldRef.current && (!event.ctrlKey || !event.altKey)) {
        heldRef.current = false
        if ((stateRef.current === 'preparing' || stateRef.current === 'idle')) cancelStart()
        else stopDictation()
      }
    }
    const blur = () => {
      if (!heldRef.current) return
      heldRef.current = false
      if ((stateRef.current === 'preparing' || stateRef.current === 'idle')) cancelStart()
      else stopDictation()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur) }
  }, [focusRef, startDictation, stopDictation, cancelStart, startLanguage])

  const isActive = state !== 'idle' && state !== 'error'
  const onActiveChangeRef = useRef(onActiveChange)
  onActiveChangeRef.current = onActiveChange
  useEffect(() => { onActiveChangeRef.current?.(isActive) }, [isActive])
  // The language menu closes when the microphone becomes busy (its caret folds away then; review of #1191)
  useEffect(() => { if (isActive) setShowDropdown(false) }, [isActive])

  // Handle dropdown toggle
  // Sprint 142 (R5d; framework §3, ritemark-dev 76b3a50): while dictating, the caret still opens its menu; the
  // languages are unavailable there, with one line saying why
  const handleDropdownClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    setShowDropdown(!showDropdown)
  }

  // A pick only sets the language; dictation starts on the next press of the
  // microphone, so a menu choice never turns the microphone on (the Experience lead, #486).
  const handleLanguageSelect = (code: string) => {
    saveRecentLanguage(code)
    setLastLanguage(code)
    setRecentLanguages(getRecentLanguages())
    setShowDropdown(false)
  }

  // Get icon and styling based on state. Tooltips: dictationStateCopy (R12).
  const getStateStyles = (state: DictationState) => {
    // The prompt box names no language: Whisper hears it (Sprint 182 PR 2c)
    const language = onText ? '' : getLanguageName(state === 'idle' ? lastLanguage : (currentLanguage || lastLanguage))
    switch (state) {
      case 'idle':
        return {
          icon: <Icon name="microphone" size={16} />,
          color: 'var(--r-ink-strong)',
          title: dictationStateCopy('idle', mode, language).tooltip
        }
      case 'listening':
        return {
          // The icon takes the button's red: below about 390 px the prompt box shows it alone (Sprint 182 PR 2b)
          // Filled while recording, so the state shows by shape too, not colour alone (reduced motion; review of #1191)
          icon: <Icon name="microphone" size={16} tone="inherit" weight="fill" />,
          color: 'var(--r-error)',
          title: dictationStateCopy('listening', mode, language).tooltip
        }
      case 'preparing':
      case 'processing':
      case 'finishing':
        return {
          icon: <Icon name="circle-notch" size={16} className="dictation-spinner" />,
          color: 'var(--r-accent)',
          title: dictationStateCopy(state, mode, language).tooltip
        }
      case 'error':
        return {
          icon: <Icon name="warning" size={16} />,
          color: 'var(--r-warning)',
          title: problem
            ? `${dictationProblemCopy(problem.code, webviewPlatform, problem.detail, problem.stage).title}. Click to try again.`
            : 'Dictation stopped. Click to try again.'
        }
    }
  }

  const { icon, color, title: stateTitle } = getStateStyles(state)
  // The prompt box names its shortcut while it waits; once listening, it says what a click does, as the editor's button
  // does ("Recording in Estonian. Click to stop and get your text."; Sprint 182 PR 2's point 1)
  const waitsForOther = Boolean(busyTooltip) && dictation.busyElsewhere && (state === 'idle' || state === 'error')
  const title = waitsForOther && busyTooltip ? busyTooltip
    : onText && state === 'idle' ? idleTooltip ?? speakPromptTooltip(webviewPlatform) : stateTitle
  const stateLabel = isActive ? dictationStateCopy(state, mode, '').label : null
  const shownLanguage = isActive ? (currentLanguage || lastLanguage) : lastLanguage

  // Sprint 142 (R5d, #557): one button, in one tone (framework §3). While dictating, the whole button shows it, the
  // caret in the same ink; while the text is put in, the whole button waits. Never one half faded.
  const finishing = state === 'finishing'
  return (
    <div
      className={`dictation-split-btn${state === 'listening' ? ' dictation-listening' : ''}`}
      ref={dropdownRef}
      data-busy={finishing ? '' : undefined}
      // Sprint 182 PR 2b (the Experience lead): in the prompt box, while the microphone is busy, its label and icon sit
      // closer, so the row keeps every other item and Send
      data-compact-busy={onText && isActive ? '' : undefined}
      data-prompt={onText ? '' : undefined}
      aria-busy={finishing || undefined}
    >
      {/* Primary button - start/stop dictation */}
      <Tooltip label={title}>
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="dictation-primary rm-focus-ring"
          onClick={handlePrimaryClick}
          disabled={finishing || waitsForOther}
          aria-label={title}
          style={{ color }}
        >
          {icon}
          {stateLabel ? <span className="dictation-label">{stateLabel}</span> : null}
        </Button>
      </Tooltip>

      {/* The editor's language picker: its caret and menu. The prompt box has none (Sprint 182 PR 2c). */}
      {hasLanguagePicker(Boolean(onText)) && (
        <>
          <Tooltip suppressed={showDropdown} label={isActive ? 'Stop dictation to change the language' : 'Select language'}>
            <button
              ref={dropdownTriggerRef}
              className="dictation-dropdown-trigger rm-focus-ring"
              aria-label="Dictation language"
              aria-expanded={showDropdown}
              onClick={handleDropdownClick}
              disabled={finishing}
              style={{ color: isActive ? color : 'var(--r-ink-strong)' }}
            >
              <span className="dictation-label">{shownLanguage.toUpperCase()}</span>
              <Icon name="caret-down" size={12} />
            </button>
          </Tooltip>

          {/* While dictating nothing in the menu can change: the rows are unavailable and one line says why; the
              language in use keeps its check (framework §3, ritemark-dev 76b3a50). */}
          {showDropdown && (
            <div className="dictation-dropdown">
              <div className="dictation-dropdown-header">Language</div>
              {recentLanguages.map(code => (
                <button
                  key={code}
                  className={`dictation-dropdown-item ${code === shownLanguage ? 'active' : ''}`}
                  aria-current={code === shownLanguage ? 'true' : undefined}
                  disabled={isActive}
                  onClick={() => handleLanguageSelect(code)}
                >
                  <span className="dictation-dropdown-name">
                    <span className="dictation-dropdown-tick">
                      {code === shownLanguage ? <Icon name="check" size={14} /> : null}
                    </span>
                    {getLanguageName(code)}
                  </span>
                  <span className="dictation-dropdown-code">{code.toUpperCase()}</span>
                </button>
              ))}
              <div className="dictation-dropdown-divider" />
              <button
                className="dictation-dropdown-item dictation-dropdown-more"
                disabled={isActive}
                onClick={() => {
                  setShowDropdown(false)
                  setShowFullPicker(true)
                }}
              >
                More languages...
              </button>
              <button
                className="dictation-dropdown-item dictation-dropdown-settings"
                disabled={isActive}
                onClick={() => {
                  setShowDropdown(false)
                  setShowSettings(true)
                }}
              >
                Settings...
              </button>
              {isActive && <div className="dictation-dropdown-note" role="note">Stop dictation to change the language</div>}
            </div>
          )}
        </>
      )}

      <style>{`
        .dictation-split-btn {
          display: flex;
          align-items: center;
          position: relative;
          border-radius: 6px;
          background: transparent;
        }

        .dictation-split-btn:hover {
          background: var(--r-surface-soft);
        }

        .dictation-primary {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 6px 10px;
          background: transparent;
          border: none;
          border-radius: 6px 0 0 6px;
          font-size: 13px;
          font-family: var(--ritemark-ui-font-family);
          transition: background-color 0.15s ease;
        }

        .dictation-label {
          white-space: nowrap;
          font-weight: 400;
        }

        .dictation-dropdown-trigger {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          padding: 6px 8px;
          font-size: 13px;
          font-family: var(--ritemark-ui-font-family);
          background: transparent;
          border: none;
          border-left: 1px solid transparent;
          border-radius: 0 6px 6px 0;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }

        .dictation-split-btn:hover .dictation-dropdown-trigger {
          border-left-color: var(--r-hairline, rgba(128,128,128,0.3));
        }

        .dictation-dropdown-trigger:disabled,
        .dictation-primary:disabled {
          cursor: not-allowed;
        }

        /* One button, in one tone (Sprint 142): busy is the whole button's */
        .dictation-split-btn[data-compact-busy] .dictation-primary {
          gap: 2px;
        }
        /* Sprint 182 PR 2c (the Experience lead, 4 December 2026): in the prompt box the microphone stands alone, the
           row's 24 px icon button at every width (as Attach), with no language caret: Whisper hears the language */
        .dictation-split-btn[data-prompt] .dictation-primary {
          padding: 0 4px;
          min-width: 24px;
          height: 24px;
          justify-content: center;
          border-radius: 6px;
        }
        /* Below about 390 px, the busy microphone is its icon alone: red while recording, the turning mark while
           transcribing; its accessible name and tooltip say the state and what a click does */
        @media (max-width: 389px) {
          .dictation-split-btn[data-compact-busy] .dictation-primary .dictation-label {
            display: none;
          }
        }
        .dictation-split-btn[data-busy] {
          opacity: 0.5;
        }

        .dictation-split-btn[data-busy]:hover {
          background: transparent;
        }

        .dictation-split-btn:active {
          background: var(--r-surface-muted, var(--r-surface-soft));
        }

        .dictation-dropdown {
          position: absolute;
          top: 100%;
          right: 0;
          margin-top: 4px;
          min-width: 160px;
          background: var(--r-surface, var(--vscode-editor-background));
          border: 1px solid var(--r-hairline);
          border-radius: 6px;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
          z-index: 1000;
          overflow: hidden;
        }

        .dictation-dropdown-header {
          padding: 8px 12px 4px;
          font-size: 11px;
          font-weight: 600;
          color: var(--r-ink-muted);
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }

        .dictation-dropdown-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          padding: 8px 12px;
          background: transparent;
          border: none;
          cursor: pointer;
          font-size: 13px;
          font-family: inherit;
          color: var(--r-ink-strong);
          text-align: left;
          transition: background-color 0.1s ease;
        }

        .dictation-dropdown-item:hover {
          background: var(--r-surface-soft);
        }

        .dictation-dropdown-item.active {
          background: var(--r-accent-soft);
          color: var(--r-accent-deep);
        }

        .dictation-dropdown-name {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .dictation-dropdown-tick {
          display: inline-flex;
          width: 14px;
        }

        .dictation-dropdown-code {
          font-size: 11px;
          color: var(--r-ink-muted);
          font-weight: 500;
        }

        .dictation-dropdown-item.active .dictation-dropdown-code {
          color: inherit;
          opacity: 0.7;
        }

        .dictation-dropdown-divider {
          height: 1px;
          background: var(--r-hairline, rgba(128,128,128,0.3));
          margin: 4px 0;
        }

        .dictation-dropdown-more,
        .dictation-dropdown-settings {
          color: var(--r-accent);
          font-size: 12px;
        }

        /* While dictating nothing in the menu can change (Sprint 142; framework §3) */
        .dictation-dropdown-item:disabled {
          cursor: default;
          color: var(--r-ink-muted);
          background: transparent;
        }

        .dictation-dropdown-item.active:disabled {
          background: var(--r-accent-soft);
          color: var(--r-ink-body);
        }

        .dictation-dropdown-note {
          padding: 6px 12px 8px;
          font-size: 12px;
          line-height: 16px;
          color: var(--r-ink-muted);
        }

        /* Pulsing animation for listening state: the whole button's (Sprint 142, one tone) */
        .dictation-listening {
          animation: pulse-dictation 2s ease-in-out infinite;
        }

        @media (prefers-reduced-motion: reduce) {
          .dictation-listening { animation: none; }
        }

        @keyframes pulse-dictation {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.6; }
        }

        /* Spinning animation for processing state */
        .dictation-spinner {
          animation: spin-dictation 1s linear infinite;
        }

        @keyframes spin-dictation {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>

      {/* Full language picker modal */}
      <LanguagePickerModal
        isOpen={showFullPicker}
        onClose={() => setShowFullPicker(false)}
        onSelect={(code: string) => {
          saveRecentLanguage(code)
          setLastLanguage(code)
          setRecentLanguages(getRecentLanguages())
          setShowFullPicker(false)
        }}
        currentLanguage={recentLanguages[0] || null}
      />

      {/* Dictation settings modal */}
      <DictationSettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        mode={mode}
      />

      {/* Sprint 129: why dictation cannot start or stopped (microphone, engine, model) */}
      <DictationProblemDialog
        problem={problem?.code ?? null}
        detail={problem?.detail}
        stage={problem?.stage}
        platform={webviewPlatform}
        onAction={handleProblemAction}
      />
    </div>
  )
}
