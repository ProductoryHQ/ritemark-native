import type { TextDocument } from 'vscode';

/** The save listener runs in a different callback from the AI's edit. Only the affected document shares its origin. */
const aiWrites = new WeakMap<TextDocument, number>();
const aiDraftVersions = new WeakMap<TextDocument, number>();

export function isAiDocumentWrite(document: TextDocument, automaticSave = false): boolean {
  return aiWrites.has(document) || (automaticSave && aiDraftVersions.get(document) === document.version);
}

export async function duringAiDocumentWrite<T>(document: TextDocument, text: string, write: () => Promise<T>): Promise<T> {
  const previousVersion = document.version;
  aiWrites.set(document, (aiWrites.get(document) ?? 0) + 1);
  try {
    return await write();
  } finally {
    // Auto Save may follow the edit after the AI call returns. A subsequent human edit has another version.
    if (document.isDirty && document.version !== previousVersion && document.getText() === text) {
      aiDraftVersions.set(document, document.version);
    }
    const remaining = aiWrites.get(document)! - 1;
    if (remaining) aiWrites.set(document, remaining);
    else aiWrites.delete(document);
  }
}
