/**
 * #1237: the words a dictation puts into the document, with the spacing they need.
 *
 * The editor used to insert `text + ' '`: a space after the words, never before
 * them, so dictating right after "…rows." gave "rows.Please". Now one space goes
 * in front when the character before the insert point is text that the words
 * should not touch. No space at the start of a block, after whitespace or an
 * opening bracket or quote, after a non-text node (a line break, a picture), or
 * when the words begin with closing punctuation. The space after the words stays,
 * so the next dictated chunk follows with a single space.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

const NO_SPACE_AFTER = /[\s([{“‘«„"'/-]$/
const CLOSING_PUNCTUATION = /^[.,;:!?)\]}”’»…%]/

/** The text to insert at `at` in `doc` for a dictated `spoken`, or '' when there is nothing to insert. */
export function dictatedEditorText(doc: ProseMirrorNode, at: number, spoken: string): string {
  const words = spoken.trim()
  if (!words) return ''
  const before = doc.resolve(at).nodeBefore
  const previous = before?.isText ? before.text ?? '' : ''
  const prefix = previous && !NO_SPACE_AFTER.test(previous) && !CLOSING_PUNCTUATION.test(words) ? ' ' : ''
  return prefix + words + ' '
}
