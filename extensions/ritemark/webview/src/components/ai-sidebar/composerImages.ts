/**
 * Sprint 192 (#1233): whether the composer takes a pasted picture for this AI. Claude and ChatGPT always do. Gemini
 * and OpenCode do once their agent said at start that it takes pictures, and also before it has said (unknown): the
 * picture is then kept, and if the agent turns out not to see pictures, the turn says it got the picture's name.
 * Only an agent that said no keeps paste closed.
 */
export function composerTakesPastedImages(runtimeId: string, takesImages: Readonly<Record<string, boolean>>): boolean {
  if (runtimeId === 'claude-code' || runtimeId === 'codex') return true;
  if (runtimeId === 'gemini' || runtimeId === 'opencode') return takesImages[runtimeId] !== false;
  return false;
}
