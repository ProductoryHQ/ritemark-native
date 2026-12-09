/**
 * Sprint 186 (R7): the head's "AI · model · serves whom". The model shows
 * whole or not at all: when the full line doesn't fit, it is left out and only
 * "serves …" is cut, at its end (the Experience lead, 9 December 2026). The
 * whole line is the head's tooltip (ConversationHeader).
 */
import { useLayoutEffect, useRef, useState } from 'react';

export function RoleHeadLine({ ai, model, serves }: { ai: string; model: string | null; serves: string }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const fullRef = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  const full = [ai, model, serves].filter(Boolean).join(' · ');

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

  const shown = [ai, fits ? model : null, serves].filter(Boolean).join(' · ');
  return (
    <span ref={boxRef} className="relative block min-w-0 truncate font-ui text-[11px] leading-[1.3] text-[var(--r-ink-muted)]">
      {shown}
      {/* The full line, unseen, to measure against the room there is */}
      <span ref={fullRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap">{full}</span>
    </span>
  );
}
