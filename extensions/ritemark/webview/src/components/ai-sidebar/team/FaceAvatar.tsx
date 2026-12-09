/**
 * Sprint 186 (R10): a role's face, a bundled line drawing on its tinted disc.
 * The SVG is an <img>, so it never joins the page DOM.
 */
import { cn } from '../../../lib/utils';
import { faceFor } from './faces';

export function FaceAvatar({ faceId, size = 32, className, faded = false }: { faceId?: string; size?: number; className?: string; faded?: boolean }) {
  const face = faceFor(faceId);
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full', faded && 'opacity-45', className)}
      style={{ width: size, height: size, backgroundColor: face.tint }}
    >
      <img src={face.src} alt="" width={size} height={size} draggable={false} className="h-full w-full select-none" />
    </span>
  );
}
