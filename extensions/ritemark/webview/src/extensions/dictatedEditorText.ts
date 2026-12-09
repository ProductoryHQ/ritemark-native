/**
 * #1237: the words a dictation puts into the document, with the spacing they need.
 *
 * The editor used to insert `text + ' '`: a space after the words, never before
 * them, so dictating right after "…rows." gave "rows.Please". Now one space goes
 * in front when the character before the insert point is text that the words
 * should not touch. No space at the start of a block, after whitespace, an
 * opening bracket or an opening quote, after a line break, or when the words
 * begin with closing punctuation. Another inline node in front (an equation, a
 * picture) gets a space, as a word would.
 *
 * A quote mark opens a quotation only when the start of the block, whitespace or
 * an opening bracket comes before it: `„jah“` + "Järgmine" is `„jah“ Järgmine`,
 * while `„` + "jah" is `„jah`. The same holds for `"` and `'`.
 *
 * A space goes after the words only when text follows that they would touch, as
 * the prompt box's `joinDictatedText` does: not at the end of a block, not before
 * whitespace or closing punctuation (`rows|.` + "Please" is `rows Please.`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

const NO_SPACE_AFTER = /[\s([{/-]$/
const QUOTE = /[“‘«„"'‚‹»”’›]$/
const OPENS_QUOTE = /(^|[\s([{])$/
/** Punctuation that closes onto the word before it: no space in front of it. Shared with `joinDictatedText`. */
export const CLOSING_PUNCTUATION = /^[.,;:!?)\]}”’»…%]/
/** An inline node that is not text, read as one character: a line break as a newline, anything else (an equation, a picture) as U+FFFC. */
const leafText = (node: ProseMirrorNode) => (node.type.name === 'hardBreak' ? '\n' : '￼')

/** The text to insert at `at` in `doc` for a dictated `spoken`, or '' when there is nothing to insert. */
export function dictatedEditorText(doc: ProseMirrorNode, at: number, spoken: string): string {
  const words = spoken.trim()
  if (!words) return ''
  const $at = doc.resolve(at)
  const parent = $at.parent
  const offset = $at.parentOffset
  // Two characters before the cursor (enough to tell an opening quote from a closing one) and one after it.
  const previous = parent.textBetween(Math.max(0, offset - 2), offset, undefined, leafText)
  const next = parent.textBetween(offset, Math.min(parent.content.size, offset + 1), undefined, leafText)
  const prefix = previous && !touchesNothing(previous) && !CLOSING_PUNCTUATION.test(words) ? ' ' : ''
  const suffix = next && !/^\s/.test(next) && !CLOSING_PUNCTUATION.test(next) ? ' ' : ''
  return prefix + words + suffix
}

/** Whether the words may follow `previous` (the text just before the cursor) with no space. */
function touchesNothing(previous: string): boolean {
  if (NO_SPACE_AFTER.test(previous)) return true
  if (!QUOTE.test(previous)) return false
  return OPENS_QUOTE.test(previous.slice(0, -1))
}
