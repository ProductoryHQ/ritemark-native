const quiet = 'border border-[var(--r-hairline)] bg-[var(--r-surface-soft)] text-[var(--r-ink-body)] hover:bg-[var(--r-surface-muted)] hover:text-[var(--r-ink-strong)] disabled:opacity-45';
const accent = 'border border-transparent bg-[var(--r-accent)] text-[var(--r-on-accent)] hover:bg-[var(--r-accent-deep)] hover:text-[var(--r-on-accent)]';

export function sendButtonClass(hasWords: boolean, disabled: boolean): string {
  return hasWords && !disabled ? accent : quiet;
}
