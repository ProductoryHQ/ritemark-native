import { CLOSING_PUNCTUATION } from '../../extensions/dictatedEditorText';

export function joinDictatedText(value: string, text: string, start: number, end: number): { value: string; cursor: number } {
  const spoken = text.trim();
  if (!spoken) return { value, cursor: start };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const prefix = before && !/\s$/.test(before) ? ' ' : '';
  // #1237: no space before whitespace or closing punctuation, as in the editor (`dictatedEditorText`)
  const suffix = after && !/^\s/.test(after) && !CLOSING_PUNCTUATION.test(after) ? ' ' : '';
  const insertion = prefix + spoken;
  return { value: before + insertion + suffix + after, cursor: before.length + insertion.length };
}

/**
 * Sprint 182 PR 2b: while the microphone is busy, Send and Enter wait (the words aren't in the box yet). A send that
 * carries its own prompt rather than the box's still goes. Queued prompts never come this way: the store drains the
 * queue when a turn ends (Sprint 104), so dictation never holds them.
 */
export function dictationHoldsSend(dictating: boolean, queuedSend: boolean): boolean {
  return dictating && !queuedSend;
}
