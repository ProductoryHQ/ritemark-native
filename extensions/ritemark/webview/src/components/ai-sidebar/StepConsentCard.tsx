/**
 * Sprint 194 R2: the booking reply's question, above the message box in the chat it was asked in. The same card
 * shape as the browser's share question (ShareQuestionCard), so the sheet has one way to ask.
 */

import { useId } from 'react'
import { Button } from '../ui/button'
import { Tooltip } from '../ui/tooltip'

export function StepConsentCard({ line, ask, allow, here, onAnswer }: {
  line: string
  ask: string
  allow: string
  here: string
  onAnswer: (answer: 'allow' | 'only-when-here') => void
}) {
  const titleId = useId()
  return (
    <section
      role="region"
      aria-labelledby={titleId}
      data-step-consent=""
      className="mx-3 mb-2 rounded-[10px] bg-[var(--r-surface)] px-3.5 py-3 font-ui text-[13px] leading-[19px] text-[var(--r-ink-body)] shadow-[0_0_0_1px_var(--r-hairline),0_4px_12px_-4px_rgba(30,27,75,0.12)]"
    >
      <p id={titleId} className="m-0 mb-0.5 text-[13px] font-semibold leading-[19px] text-[var(--r-ink-strong)]">{line}</p>
      <p className="m-0">{ask}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Tooltip label="Booked steps run on their own and draft; nothing is sent">
          <Button size="sm" className="h-7 whitespace-nowrap px-2.5" onClick={() => onAnswer('allow')}>{allow}</Button>
        </Tooltip>
        <Tooltip label="Booked steps wait until you open the role's chat">
          <Button size="sm" variant="ghost" className="h-7 whitespace-nowrap px-2" onClick={() => onAnswer('only-when-here')}>{here}</Button>
        </Tooltip>
      </div>
    </section>
  )
}
