import { Icon } from './ui/Icon'

/** Words only for a signature Ritemark itself recorded (`state`); front matter alone never shows a chip. */
export function signedChipWords(properties: Record<string, unknown>, state: 'verified' | 'changed' | undefined, from?: 'phone' | 'computer'): string | undefined {
  if (!state || !properties.signedBy || typeof properties.signed !== 'string') return
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})$/.exec(properties.signed)
  if (!match) return
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(match[2]) - 1]
  if (!month) return
  const stamp = `${Number(match[3])} ${month} ${match[4]}`
  if (state === 'changed') return `Signed ${stamp} · changed since`
  return `${from === 'phone' ? 'Signed from your phone' : 'Signed by you'} · ${stamp}`
}

export function SignedChip({ text, changed }: { text: string; changed?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-hairline-strong bg-[var(--r-done-chip)] px-2 py-1 align-middle font-ui text-[11px] font-normal leading-4"
      style={{ color: changed ? 'var(--r-ink-muted)' : 'var(--r-ink-body)' }}>
      {!changed && <Icon name="check-circle" size={14} tone="inherit" />}
      {text}
    </span>
  )
}
