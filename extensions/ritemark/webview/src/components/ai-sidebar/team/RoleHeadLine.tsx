/**
 * The head's "AI · model". When the full line doesn't fit, show the AI.
 * The tooltip in ConversationHeader always shows the full line.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { roleHeadLine } from './teamModel';

export function RoleHeadLine({ ai, model }: { ai: string; model: string | null }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const fullRef = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  const full = roleHeadLine(ai, model);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const measure = fullRef.current;
    if (!box || !measure) return;
    const check = () => setFits(measure.scrollWidth <= box.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(box);
    return () => observer.disconnect();
  }, [full]);

  const shown = fits ? full : ai;
  return (
    <span ref={boxRef} className="relative block min-w-0 truncate font-ui text-[11px] leading-[1.3] text-[var(--r-ink-muted)]">
      {shown}
      {/* The full line, unseen, to measure against the room there is */}
      <span ref={fullRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap">{full}</span>
    </span>
  );
}
