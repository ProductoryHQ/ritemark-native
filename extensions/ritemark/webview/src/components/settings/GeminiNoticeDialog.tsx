/**
 * The notice before Gemini's sign-in (Sprint 180 R9, PR 4b; the Experience lead's design of 4 December 2026). A gate,
 * so a dialog: nothing reaches Google until the person accepts it. Jarmo's words, from the host (`gemini/notice.ts`).
 *
 * - **Before signing in:** "Not now" (quiet) closes it and changes nothing; "Sign in with Google" (primary) accepts
 *   this version and starts Google's sign-in.
 * - **Read later** (the Details sheet's Read the notice): the same words, one "Close".
 */

import { Dialog, DialogBody, DialogButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import type { GeminiNotice } from '../../../../src/gemini/notice'

export function GeminiNoticeDialog({ notice, open, mode, onAccept, onClose }: {
  notice: GeminiNotice
  open: boolean
  /** `sign-in`: the gate before the browser; `read`: the words again, from the Details sheet. */
  mode: 'sign-in' | 'read'
  onAccept: (version: number) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="max-w-[460px]" data-gemini-notice={mode}>
        <DialogHeader onClose={onClose}>
          <DialogTitle>{notice.title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-3 text-[13px] leading-[19px] text-ink-strong">
          {/* The first paragraph is the dialog's description, so a screen reader reads it with the title */}
          {notice.paragraphs.map((paragraph, index) => index === 0
            ? <DialogDescription key={paragraph} className="text-[13px] leading-[19px] text-ink-strong">{paragraph}</DialogDescription>
            : <p key={paragraph}>{paragraph}</p>)}
        </DialogBody>
        <DialogFooter>
          {mode === 'sign-in' ? (
            <>
              <DialogButton variant="secondary" onClick={onClose}>{notice.decline}</DialogButton>
              <DialogButton onClick={() => onAccept(notice.version)}>{notice.accept}</DialogButton>
            </>
          ) : (
            <DialogButton onClick={onClose}>Close</DialogButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
