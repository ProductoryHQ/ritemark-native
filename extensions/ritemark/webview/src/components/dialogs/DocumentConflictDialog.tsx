import { useEffect, useState } from 'react'
import { MAX_COMPARISON_ITEMS, type DocumentConflictReason, type DocumentParagraphAction, type DocumentParagraphConflict } from '../../../../src/editorSync/protocol'
import {
  Dialog,
  DialogBody,
  DialogButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Button } from '../ui/button'
import { popupWithTooltipEscape, Tooltip } from '../ui/tooltip'
import { paragraphReviewWords } from './paragraphReviewWords'

const ConflictDialog = popupWithTooltipEscape(Dialog)

interface DocumentConflictDialogProps {
  isOpen: boolean
  filename: string
  /** Sprint 145 R1 (#588): `held-import`, a writer's copy that left out words Ritemark had just saved. */
  reason?: DocumentConflictReason
  /** The question's revision: choices sent for one revision are not applied to another (#768). */
  conflictRevision?: number
  onClose: () => void
  comparison?: DocumentParagraphConflict[]
  onCompare: () => void
  onApplyComparison: (choices: DocumentParagraphAction[]) => void
  /** The two versions as text, side by side, in VS Code's diff editor: what Compare changes opened before #768. */
  onSideBySide: () => void
  onKeepLocal: () => void
  onUseDisk: () => void
}

/**
 * Explicit three-way conflict resolution for the whole document. Both versions stay preserved until a choice is
 * made. Since Sprint 145 (#588) it is only the fallback, for a writer's copy whose base can't be found; the
 * Experience lead's three changes (#605, 1 November): the words match the buttons, Use disk version is a quiet
 * secondary button standing apart at the left, Keep my version is primary and the default, Tab follows the screen.
 */
export function DocumentConflictDialog({
  isOpen,
  filename,
  reason,
  conflictRevision,
  onClose,
  comparison,
  onCompare,
  onApplyComparison,
  onSideBySide,
  onKeepLocal,
  onUseDisk,
}: DocumentConflictDialogProps) {
  // #768: Compare changes asks the host for the differences (`requested`), then waits for its answer to the
  // choices (`applying`): the question clears when they are applied, or comes back when they could not be.
  const [phase, setPhase] = useState<{ step: 'requested' | 'applying'; previous?: DocumentParagraphConflict[]; revision?: number }>()
  useEffect(() => { if (!isOpen) setPhase(undefined) }, [isOpen])
  const answered = !!phase && (comparison !== phase.previous || conflictRevision !== phase.revision)
  const tooMany = !!comparison && comparison.length > MAX_COMPARISON_ITEMS
  const reviewing = !!comparison && !tooMany && (phase?.step === 'requested' ? answered : phase?.step === 'applying' && !answered)
  if (isOpen && reviewing && comparison) {
    const back = () => setPhase(undefined)
    return <ParagraphConflictDialog
      isOpen
      items={comparison}
      total={comparison.length}
      position={1}
      onClose={() => {
        back()
        onClose()
      }}
      comparison={{
        applying: phase?.step === 'applying',
        onBack: back,
        onSideBySide,
        onApply: (choices) => {
          setPhase({ step: 'applying', previous: comparison, revision: conflictRevision })
          onApplyComparison(choices)
        },
      }}
    />
  }
  const notApplied = phase?.step === 'applying' && answered
  const tooManyToReview = phase?.step === 'requested' && answered && tooMany
  return (
    <ConflictDialog open={isOpen} onOpenChange={(open) => {
      if (!open) {
        setPhase(undefined)
        onClose()
      }
    }}>
      <DialogContent className="max-w-[520px]">
        <DocumentConflictHeader onClose={onClose} />

        <DialogBody>
          <DialogDescription asChild>
            <div className="space-y-3 text-sm leading-relaxed text-ink-muted">
              {reason === 'held-import' ? (
                // The Experience lead's words for this case (issue #588, 31 October; second sentence, #605, 1 November).
                <>
                  <p className="m-0">
                    Something else saved <strong className="text-ink-strong">{filename}</strong> just after you did, and its copy leaves out words you had just written.
                  </p>
                  <p className="m-0">
                    Ritemark kept your words on the page. Compare the changes, keep your version, or use the disk version.
                  </p>
                </>
              ) : (
                <>
                  <p className="m-0">
                    Your edits and the disk version of <strong className="text-ink-strong">{filename}</strong> both changed.
                  </p>
                  <p className="m-0">
                    Ritemark has preserved both versions. Compare the changes, keep your version, or use the disk version.
                  </p>
                </>
              )}
              {notApplied ? (
                <p className="m-0 text-ink-strong">The file changed while you compared, so your choices were not applied. Compare again, or choose a version.</p>
              ) : null}
              {tooManyToReview ? (
                <p className="m-0 text-ink-strong">There are too many differences to go through one by one. Choose a version for the whole document, or show both versions side by side.</p>
              ) : null}
            </div>
          </DialogDescription>
          {tooManyToReview ? <SideBySideLink onClick={onSideBySide} /> : null}
        </DialogBody>

        <DialogFooter>
          <DialogButton variant="secondary" start tip="Drops your edits and loads the file as it is now" onClick={onUseDisk}>
            Use disk version
          </DialogButton>
          <DialogButton variant="secondary" tip="Goes through each change so you pick yours or theirs" onClick={() => {
            setPhase({ step: 'requested', previous: comparison, revision: conflictRevision })
            onCompare()
          }}>
            Compare changes
          </DialogButton>
          <DialogButton variant="primary" autoFocus tip="Saves your version over the file as it is now" onClick={onKeepLocal}>
            Keep my version
          </DialogButton>
        </DialogFooter>
      </DialogContent>
    </ConflictDialog>
  )
}

/** #768: the old Compare, kept: both versions as text in VS Code's diff editor. */
function SideBySideLink({ onClick }: { onClick: () => void }) {
  return (
    <div className="mt-3">
      <Tooltip label="Open both versions as text, side by side">
        <Button variant="link" className="h-auto p-0" onClick={onClick}>Show both versions side by side</Button>
      </Tooltip>
    </div>
  )
}

/** Inline Markdown as the editor shows it: no emphasis marks, code ticks, or link and picture syntax. */
function plainInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/([*_])(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
    .trim()
}

/**
 * #768 (the Experience lead): where a moved paragraph sits, as the person sees it in the editor: "After the heading
 * “Plan”", never "After “# Plan”". A plain paragraph is "After “…”".
 */
export function placeAfter(block: string): string {
  if (!block.trim()) return 'At the start'
  const lines = block.split('\n')
  const first = lines[0]
  const quoted = (kind: string, text: string) => {
    const plain = plainInline(text)
    const short = plain.length > 80 ? `${plain.slice(0, 79)}…` : plain
    return short ? `After ${kind}“${short}”` : `After ${kind.trim()}`
  }
  if (/^ {0,3}(`{3,}|~{3,})/.test(first)) return 'After the code block'
  const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(first)
  if (heading) return quoted('the heading ', heading[1])
  if (lines.length > 1 && /^ {0,3}(=+|-+)\s*$/.test(lines[1])) return quoted('the heading ', first)
  const item = /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(first)
  if (item) return quoted('the list item ', item[1])
  if (/^ {0,3}>/.test(first)) return quoted('the quote ', first.replace(/^ {0,3}>\s?/, ''))
  if (/^\s*\|/.test(first) || (lines.length > 1 && /^\s*\|?\s*:?-{3,}/.test(lines[1]))) {
    const cells = first.split('|').map(cell => plainInline(cell)).filter(Boolean)
    return quoted('the table ', cells.join(', '))
  }
  return quoted('', lines.join(' '))
}

/** #768 (the Experience lead): the Apply step says what was chosen. */
export function applyChoicesLine(choices: readonly DocumentParagraphAction[]): string {
  const yours = choices.filter(choice => choice === 'keep-mine').length
  const theirs = choices.length - yours
  const places = (count: number) => `${count} ${count === 1 ? 'place' : 'places'}`
  if (yours && theirs) return `Apply your choices: yours in ${places(yours)}, theirs in ${theirs}.`
  return yours ? `Apply your choices: yours in ${places(yours)}.` : `Apply your choices: theirs in ${places(theirs)}.`
}

/**
 * The fallback question's header (the Experience lead, ritemark-dev `8408035`): the title alone, with no warning
 * icon, as the paragraph dialog's. A conflict is a question, not an alarm.
 */
export function DocumentConflictHeader({ onClose }: { onClose: () => void }) {
  return (
    <DialogHeader onClose={onClose}>
      <DialogTitle>Document changed in two places</DialogTitle>
    </DialogHeader>
  )
}

interface ParagraphConflictDialogProps {
  isOpen: boolean
  /** The places both changed; the dialog shows the first, "1 of N". */
  items: readonly DocumentParagraphConflict[]
  /** Which of `items` this is, counting from 1, for "1 of 2". */
  position: number
  total: number
  writer?: string
  onClose: () => void
}

type ParagraphConflictReviewProps = ParagraphConflictDialogProps & (
  | {
      comparison?: undefined
      onKeepMine: (id: number) => void
      onUseTheirs: (id: number) => void
    }
  | {
      comparison: {
        /** The choices went to the host; the dialog waits for its answer. */
        applying?: boolean
        onBack: () => void
        onSideBySide: () => void
        onApply: (choices: DocumentParagraphAction[]) => void
      }
    }
)

/**
 * Sprint 145 R1 (#588, experience 44's frame 3 as redrawn, ritemark-dev `5336968`): one of the two paragraphs, a plain
 * quoted block, not a field: a soft fill, no border, its label inside at the top, the paragraph in the editor's own
 * font at its full length. It can be selected and copied, never edited.
 */
export function ParagraphQuote({ label, text }: { label: string; text: string }) {
  return (
    <figure className="m-0 select-text rounded-[8px] bg-[var(--r-surface-soft)] px-3 py-[10px]">
      <figcaption className="m-0 mb-1 font-ui text-[11px] font-semibold uppercase leading-[14px] tracking-[0.5px] text-[var(--r-ink-muted)]">
        {label}
      </figcaption>
      {/* A plain paragraph, not a <blockquote>: VS Code's webview stylesheet gives blockquotes a fill of their own. */}
      <p className="m-0 select-text whitespace-pre-wrap break-words font-editor text-[14px] leading-[22px] text-[var(--r-ink-strong)]">
        {text}
      </p>
    </figure>
  )
}

/**
 * Sprint 145 R1 (revised 1 November, #588): Review changes for one paragraph both the person and a writer changed,
 * experience 44's frame 3. The person's paragraph is in the document; the writer's waits here. No warning icon:
 * it is a question, not an alarm.
 */
export function ParagraphConflictDialog(props: ParagraphConflictReviewProps) {
  const { isOpen, items, position, total, writer, onClose, comparison } = props
  const [choices, setChoices] = useState<DocumentParagraphAction[]>([])
  const item = items[comparison ? choices.length : 0]
  const moved = comparison ? item?.moved : undefined
  const words = comparison ? {
    title: 'Compare changes',
    line: moved ? 'This paragraph moved. Choose where it goes.'
      : item?.mine === item?.theirs ? 'The spacing differs here.' : 'Choose which version to use here.',
    mineLabel: 'Your version',
    theirsLabel: 'The other version',
    keepMine: 'Keep mine',
    useTheirs: 'Use theirs',
  } : paragraphReviewWords(total, writer)

  const choose = (action: DocumentParagraphAction) => {
    if (!item) return
    if (comparison) {
      setChoices(previous => previous.length === choices.length ? [...previous, action] : previous)
    } else if (action === 'keep-mine') {
      props.onKeepMine(item.id)
    } else {
      props.onUseTheirs(item.id)
    }
  }

  return (
    <ConflictDialog open={isOpen && (!!item || !!comparison)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader onClose={onClose}>
          <DialogTitle>
            {words.title}
            {item && total > 1 ? <span aria-live="polite" className="ml-2 font-normal text-ink-muted">{comparison ? choices.length + 1 : position} of {total}</span> : null}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription asChild>
            <div className="space-y-3 text-sm leading-relaxed text-ink-muted">
              {item ? (
                <>
                  <p className="m-0">{words.line}</p>
                  {moved ? (
                    <>
                      <ParagraphQuote label="The paragraph" text={item.mine} />
                      <ParagraphQuote label="Where you had it" text={placeAfter(moved.mineAfter)} />
                      <ParagraphQuote label="Where the other version has it" text={placeAfter(moved.theirsAfter)} />
                    </>
                  ) : (
                    <>
                      <ParagraphQuote label={words.mineLabel} text={comparison && !item.mine ? 'No text' : item.mine} />
                      <ParagraphQuote label={words.theirsLabel} text={comparison && !item.theirs ? 'No text' : item.theirs} />
                    </>
                  )}
                </>
              ) : (
                <p className="m-0">
                  {comparison?.applying ? 'Applying your choices…' : total ? applyChoicesLine(choices) : 'Both versions have the same text.'}
                </p>
              )}
            </div>
          </DialogDescription>
          {comparison ? <SideBySideLink onClick={comparison.onSideBySide} /> : null}
        </DialogBody>
        <DialogFooter className={comparison ? undefined : 'justify-between'}>
          {comparison && (
            <DialogButton variant="ghost" start tip="Return to the document choices" onClick={comparison.onBack}>
              Back
            </DialogButton>
          )}
          {item ? (
            <>
              <DialogButton
                variant="secondary"
                tip={moved ? 'Put it where the other version has it' : comparison ? 'Use the other version here' : 'Puts the other version of this paragraph in place of yours'}
                onClick={() => choose('use-theirs')}
              >
                {words.useTheirs}
              </DialogButton>
              <DialogButton
                variant="primary"
                autoFocus={!comparison}
                tip={moved ? 'Keep it where you had it' : comparison ? 'Keep your version here' : undefined}
                onClick={() => choose('keep-mine')}
              >
                {words.keepMine}
              </DialogButton>
            </>
          ) : comparison && total > 0 && (
            <DialogButton
              variant="primary"
              autoFocus
              disabled={comparison.applying}
              tip={comparison.applying ? 'Applying your choices' : 'Use your selected versions'}
              onClick={() => comparison.onApply(choices)}
            >
              Apply choices
            </DialogButton>
          )}
        </DialogFooter>
      </DialogContent>
    </ConflictDialog>
  )
}
