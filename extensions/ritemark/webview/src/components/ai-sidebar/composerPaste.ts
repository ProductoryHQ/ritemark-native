/**
 * Sprint 192 (#1233): the picture a paste carries, for every AI. Gemini and OpenCode take it as the picker and drop
 * already did; the runtime decides whether the model gets the picture or its name. Before this, paste returned at once
 * for every AI but Claude and ChatGPT.
 */
export interface PasteItem {
  type: string;
  getAsFile(): File | null;
}

/** The first picture in a paste, or null when the paste has none (text pastes stay the editor's). */
export function pastedImage(items: ArrayLike<PasteItem> | null | undefined): File | null {
  if (!items) return null;
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) return item.getAsFile();
  }
  return null;
}
