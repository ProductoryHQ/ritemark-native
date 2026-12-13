import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useVoiceDictation } from '../../hooks/useVoiceDictation'
import { getLanguageName } from '../VoiceDictationButton'
import { joinDictatedText } from '../ai-sidebar/dictatedText'
import { boxTakesFocus, cancelledValue, finishAction, recordBarView, startSession, type DictationSession, type RecordBarFinish } from '../ai-sidebar/recordBar'

export function useCommentDictation({
  enabled, text, setText, setCaret, fieldRef, boxRef, save,
}: {
  enabled: boolean
  text: string
  setText: (text: string) => void
  setCaret: (caret: number) => void
  fieldRef: RefObject<HTMLTextAreaElement>
  boxRef: RefObject<HTMLDivElement>
  save: () => void
}) {
  const sessionRef = useRef<DictationSession | null>(null)
  const pendingInsertion = useRef<ReturnType<typeof joinDictatedText> | null>(null)
  const [sending, setSending] = useState(false)

  const insertText = useCallback((spoken: string) => {
    const field = fieldRef.current
    if (!field || !spoken.trim()) return
    const pending = pendingInsertion.current
    const start = pending?.cursor ?? field.selectionStart
    const end = pending?.cursor ?? field.selectionEnd
    const next = joinDictatedText(pending?.value ?? field.value, spoken, start, end)
    if (next.value === field.value) {
      field.setSelectionRange(next.cursor, next.cursor)
    }
    if (sessionRef.current) sessionRef.current.inserted.push(spoken.trim())
    pendingInsertion.current = next.value === field.value ? null : next
    setText(next.value)
    setCaret(next.cursor)
  }, [fieldRef, setText, setCaret])

  useLayoutEffect(() => {
    const next = pendingInsertion.current
    pendingInsertion.current = null
    if (next) fieldRef.current?.setSelectionRange(next.cursor, next.cursor)
  })

  const dictation = useVoiceDictation(getLanguageName, insertText, enabled, { cancelOnUnmount: true })
  const { state, cancelDictation, stopDictation } = dictation
  const active = state !== 'idle' && state !== 'error'
  const view = recordBarView(state)
  const previousState = useRef(state)

  const takeFocus = useCallback(() => {
    const field = fieldRef.current
    if (field && document.hasFocus() && boxTakesFocus(document.activeElement, document.body, boxRef.current)) {
      field.focus({ preventScroll: true })
    }
  }, [boxRef, fieldRef])

  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(takeFocus)
    window.addEventListener('focus', takeFocus, { once: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focus', takeFocus)
    }
  }, [active, view, takeFocus])

  useLayoutEffect(() => {
    if (state === 'preparing' && !sessionRef.current) sessionRef.current = startSession(text)
  }, [state, text])

  const focusEnd = useCallback(() => {
    const field = fieldRef.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
    setCaret(field.value.length)
  }, [fieldRef, setCaret])

  useEffect(() => {
    const previous = previousState.current
    previousState.current = state
    if (previous === state || (state !== 'idle' && state !== 'error')) return
    const finish = sessionRef.current?.finish ?? null
    sessionRef.current = null
    setSending(false)
    const action = finishAction(previous, state, finish)
    if (action === 'send') save()
    else if (action === 'cursor-end' || finish === 'cancel') focusEnd()
  }, [state, save, focusEnd])

  const finish = (action: Exclude<RecordBarFinish, null>) => {
    const session = sessionRef.current
    if (session) session.finish = action
    if (action === 'cancel') {
      if (session) setText(cancelledValue(session, text))
      cancelDictation()
    } else {
      setSending(action === 'send')
      stopDictation()
    }
  }

  const markTyped = () => {
    if (sessionRef.current) sessionRef.current.typed = true
  }

  return { active, dictation, finish, insertText, markTyped, sending, view }
}
