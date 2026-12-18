export type EditableDocumentFileType = 'markdown' | 'csv';

export interface DocumentFeaturePayload {
  voiceDictation: boolean;
  markdownExport: boolean;
  saveAsMarkdownFromPreview?: boolean;
  commentCallouts?: boolean;
  /** Experience 48: the table's own handles (the `table-handles` kill switch). */
  tableHandles?: boolean;
  /** Experience 49: the picture's own tools (the `picture-editor` kill switch). */
  pictureEditor?: boolean;
}

export type DocumentRenderPayload =
  | {
      fileType: 'markdown';
      filename: string;
      content: string;
      properties: Record<string, unknown>;
      hasProperties: boolean;
      /** Ritemark's own record of a signature on this path (never the file's front matter alone). */
      signatureState?: 'verified' | 'changed';
      /** Where Ritemark recorded the signature: only with `signatureState`. */
      signatureFrom?: 'phone' | 'computer';
      imageMappings: Record<string, string>;
      features: DocumentFeaturePayload;
      isAgentMode?: boolean;
      agentFrontmatter?: Record<string, unknown>;
      agentFlows?: string[];
      agentSkills?: unknown[];
      /** A task card shown as a page (Sprint 130): the view shows the card strip, not properties. */
      cardMode?: { cardId: string };
      /** A deck (`.rtms`, or an older `.deck.md`) shown as a deck (Sprint 157): the view draws the slides beside their handout. */
      deckMode?: true;
      /** A theme in the project's Slide library shown as the theme's own tab (Sprint 162 PR 2). */
      themeMode?: true;
      /** The operating system's language, such as "et-ee": dictation's first default (#486). */
      systemLanguage?: string;
      /** Sprint 185: "Send to Claude now" is ticked; remembered on this computer. */
      commentSendAtOnce?: boolean;
      /** Sprint 186 R8: the team, for `@writer` in a comment. */
      commentRoles?: Array<{ id: string; name: string; face: string; runtimeId?: string }>;
    }
  | {
      fileType: 'csv';
      filename: string;
      content: string;
      sizeBytes: number;
    };

interface DocumentIdentity {
  uri: string;
  documentSessionId: string;
  viewEpoch: string;
}

export type DocumentUpdateReason =
  | 'open'
  | 'external'
  | 'peer-edit'
  | 'undo-redo'
  | 'revert'
  | 'resolution'
  /** Sprint 145 R1 (#588): a writer's copy merged by block; the editor takes it as one undo step. */
  | 'merge';

export type DocumentSyncState =
  | 'synced'
  | 'local-only'
  | 'applying'
  | 'conflict'
  | 'apply-error'
  | 'failed';

export type DocumentHostMessage =
  | (DocumentIdentity & {
      type: 'document:update';
      revision: number;
      baseDiskHash: string;
      modelHash: string;
      payloadHash: string;
      reason: DocumentUpdateReason;
      attempt: number;
      payload: DocumentRenderPayload;
    })
  | (DocumentIdentity & {
      type: 'document:sync-state';
      state: DocumentSyncState;
      revision: number;
      acknowledgedRevision: number;
      attempt?: number;
      message?: string;
      conflictRevision?: number;
      diskHash?: string;
    })
  | (DocumentIdentity & {
      type: 'document:edit-result';
      clientSequence: number;
      status: 'accepted' | 'stale' | 'rejected';
      revision: number;
      payloadHash?: string;
      message?: string;
    })
  | (DocumentIdentity & {
      type: 'document:conflict';
      conflictRevision: number;
      revision: number;
      diskHash: string;
      filename: string;
      /**
       * Why the review is asked, when it isn't the usual two changes: `held-import` is a writer's copy that left
       * out words Ritemark had just saved, held instead of imported (Sprint 145 R1, #588).
       */
      reason?: DocumentConflictReason;
      /** Differences between the two preserved versions, sent on request. */
      comparison?: DocumentParagraphConflict[];
      /** Open the review at once: the person chose Review changes in Ritemark's notification (#454). */
      openReview?: boolean;
    })
  | (DocumentIdentity & {
      /** Sprint 145 R1 (#588): the places both changed, after a merge; an empty list when none wait. */
      type: 'document:paragraphs';
      revision: number;
      items: DocumentParagraphConflict[];
      /** The AI that wrote the copy, when Ritemark knows it; otherwise "another app". */
      writer?: string;
      openReview?: boolean;
    });

export type DocumentConflictReason = 'held-import';

/**
 * Sprint 145 R1 (#588): a place both the person and a writer changed. The person's blocks (`mine`) are in the
 * document; the writer's (`theirs`) wait for Review changes.
 */
export interface DocumentParagraphConflict {
  id: number;
  mine: string;
  theirs: string;
  /**
   * #768: Compare changes only. The same paragraph sits in a different place in each version (`mine` and `theirs`
   * are that paragraph); the choice is where it goes. Each side names the block it follows, or '' at the start.
   */
  moved?: { mineAfter: string; theirsAfter: string };
}

/** #768: above this many differences, Compare changes offers only the whole-document choices, not a walk-through. */
export const MAX_COMPARISON_ITEMS = 200;

export type DocumentParagraphAction = 'keep-mine' | 'use-theirs';

export type DocumentEditPayload =
  | { fileType: 'markdown'; content: string; properties: Record<string, unknown> }
  | { fileType: 'csv'; content: string };

export type DocumentViewMessage =
  | (DocumentIdentity & { type: 'document:ready' })
  | (DocumentIdentity & {
      type: 'document:applied';
      revision: number;
      payloadHash: string;
    })
  | (DocumentIdentity & {
      type: 'document:edit';
      basedOnRevision: number;
      clientSequence: number;
      payload: DocumentEditPayload;
    })
  | (DocumentIdentity & {
      type: 'document:conflict-action';
      action: 'retry-apply';
    })
  | (DocumentIdentity & {
      /** Sprint 145 R1 (#588): the person's answer for one place both changed. */
      type: 'document:paragraph-action';
      id: number;
      action: DocumentParagraphAction;
    })
  | (DocumentIdentity & {
      type: 'document:conflict-action';
      conflictRevision: number;
      diskHash: string;
      action: 'compare' | 'keep-local' | 'use-disk' | 'side-by-side';
    })
  | (DocumentIdentity & {
      type: 'document:conflict-action';
      conflictRevision: number;
      diskHash: string;
      action: 'apply-comparison';
      choices: DocumentParagraphAction[];
    });

export interface DocumentSyncBootstrap {
  uri: string;
  documentSessionId: string;
  viewEpoch: string;
}

export class DocumentProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentProtocolError';
  }
}

const VIEW_TYPES = new Set<DocumentViewMessage['type']>([
  'document:ready',
  'document:applied',
  'document:edit',
  'document:conflict-action',
  'document:paragraph-action',
]);

const HOST_TYPES = new Set<DocumentHostMessage['type']>([
  'document:update',
  'document:sync-state',
  'document:edit-result',
  'document:conflict',
  'document:paragraphs',
]);

const UPDATE_REASONS = new Set<DocumentUpdateReason>([
  'open', 'external', 'peer-edit', 'undo-redo', 'revert', 'resolution', 'merge',
]);

const SYNC_STATES = new Set<DocumentSyncState>([
  'synced', 'local-only', 'applying', 'conflict', 'apply-error', 'failed',
]);

const CONFLICT_ACTIONS = new Set(['compare', 'keep-local', 'use-disk', 'retry-apply', 'apply-comparison', 'side-by-side']);
const EDIT_RESULTS = new Set(['accepted', 'stale', 'rejected']);
const MAX_CONTENT_LENGTH = 25 * 1024 * 1024;

export function isDocumentViewMessage(value: unknown): boolean {
  return isObject(value) && VIEW_TYPES.has(value.type as DocumentViewMessage['type']);
}

export function isDocumentHostMessage(value: unknown): value is DocumentHostMessage {
  if (!isObject(value) || !HOST_TYPES.has(value.type as DocumentHostMessage['type'])) return false;
  try {
    parseDocumentHostMessage(value);
    return true;
  } catch {
    return false;
  }
}

export function parseDocumentViewMessage(value: unknown): DocumentViewMessage {
  const input = object(value);
  const type = requiredString(input, 'type', 64) as DocumentViewMessage['type'];
  if (!VIEW_TYPES.has(type)) throw new DocumentProtocolError(`Unknown document message type: ${type}`);
  const identity = parseIdentity(input);

  if (type === 'document:ready') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch']);
    return { type, ...identity };
  }
  if (type === 'document:applied') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'revision', 'payloadHash']);
    return { type, ...identity, revision: integer(input, 'revision'), payloadHash: hash(input, 'payloadHash') };
  }
  if (type === 'document:edit') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'basedOnRevision', 'clientSequence', 'payload']);
    return {
      type,
      ...identity,
      basedOnRevision: integer(input, 'basedOnRevision'),
      clientSequence: integer(input, 'clientSequence'),
      payload: parseEditPayload(input.payload),
    };
  }

  if (type === 'document:paragraph-action') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'id', 'action']);
    return { type, ...identity, id: integer(input, 'id'), action: parseParagraphChoice(input.action) };
  }

  const action = requiredString(input, 'action', 32);
  if (!CONFLICT_ACTIONS.has(action)) throw new DocumentProtocolError('Unknown conflict action');
  if (action === 'retry-apply') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'action']);
    return { type, ...identity, action };
  }
  const conflictIdentity = {
    conflictRevision: integer(input, 'conflictRevision'),
    diskHash: hash(input, 'diskHash'),
  };
  if (action === 'apply-comparison') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'conflictRevision', 'diskHash', 'action', 'choices']);
    const choices = array(input.choices, 'choices').map(parseParagraphChoice);
    return { type, ...identity, ...conflictIdentity, action, choices };
  }
  exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'conflictRevision', 'diskHash', 'action']);
  return {
    type,
    ...identity,
    ...conflictIdentity,
    action: action as 'compare' | 'keep-local' | 'use-disk' | 'side-by-side',
  };
}

export function parseDocumentHostMessage(value: unknown): DocumentHostMessage {
  const input = object(value);
  const type = requiredString(input, 'type', 64) as DocumentHostMessage['type'];
  if (!HOST_TYPES.has(type)) throw new DocumentProtocolError(`Unknown document host message type: ${type}`);
  const identity = parseIdentity(input);

  if (type === 'document:update') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'revision', 'baseDiskHash', 'modelHash', 'payloadHash', 'reason', 'attempt', 'payload']);
    const reason = requiredString(input, 'reason', 32) as DocumentUpdateReason;
    if (!UPDATE_REASONS.has(reason)) throw new DocumentProtocolError('Unknown update reason');
    return {
      type,
      ...identity,
      revision: integer(input, 'revision'),
      baseDiskHash: hash(input, 'baseDiskHash'),
      modelHash: hash(input, 'modelHash'),
      payloadHash: hash(input, 'payloadHash'),
      reason,
      attempt: positiveInteger(input, 'attempt'),
      payload: parseRenderPayload(input.payload),
    };
  }
  if (type === 'document:sync-state') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'state', 'revision', 'acknowledgedRevision', 'attempt', 'message', 'conflictRevision', 'diskHash']);
    const state = requiredString(input, 'state', 32) as DocumentSyncState;
    if (!SYNC_STATES.has(state)) throw new DocumentProtocolError('Unknown sync state');
    return {
      type,
      ...identity,
      state,
      revision: integer(input, 'revision'),
      acknowledgedRevision: integer(input, 'acknowledgedRevision'),
      ...(input.attempt === undefined ? {} : { attempt: positiveInteger(input, 'attempt') }),
      ...(input.message === undefined ? {} : { message: requiredString(input, 'message', 512) }),
      ...(input.conflictRevision === undefined ? {} : { conflictRevision: integer(input, 'conflictRevision') }),
      ...(input.diskHash === undefined ? {} : { diskHash: hash(input, 'diskHash') }),
    };
  }
  if (type === 'document:edit-result') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'clientSequence', 'status', 'revision', 'payloadHash', 'message']);
    const status = requiredString(input, 'status', 16);
    if (!EDIT_RESULTS.has(status)) throw new DocumentProtocolError('Unknown edit result');
    return {
      type,
      ...identity,
      clientSequence: integer(input, 'clientSequence'),
      status: status as 'accepted' | 'stale' | 'rejected',
      revision: integer(input, 'revision'),
      ...(input.payloadHash === undefined ? {} : { payloadHash: hash(input, 'payloadHash') }),
      ...(input.message === undefined ? {} : { message: requiredString(input, 'message', 512) }),
    };
  }

  if (type === 'document:paragraphs') {
    exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'revision', 'items', 'writer', 'openReview']);
    if (input.openReview !== undefined && input.openReview !== true) throw new DocumentProtocolError('openReview must be true when present');
    return {
      type,
      ...identity,
      revision: integer(input, 'revision'),
      items: parseParagraphs(input.items, 'items'),
      ...(input.writer === undefined ? {} : { writer: requiredString(input, 'writer', 64) }),
      ...(input.openReview === true ? { openReview: true } : {}),
    };
  }

  exactKeys(input, ['type', 'uri', 'documentSessionId', 'viewEpoch', 'conflictRevision', 'revision', 'diskHash', 'filename', 'reason', 'openReview', 'comparison']);
  if (input.openReview !== undefined && input.openReview !== true) throw new DocumentProtocolError('openReview must be true when present');
  if (input.reason !== undefined && input.reason !== 'held-import') throw new DocumentProtocolError('Unknown conflict reason');
  return {
    type,
    ...identity,
    conflictRevision: integer(input, 'conflictRevision'),
    revision: integer(input, 'revision'),
    diskHash: hash(input, 'diskHash'),
    filename: requiredString(input, 'filename', 512),
    ...(input.comparison === undefined ? {} : { comparison: parseParagraphs(input.comparison, 'comparison') }),
    ...(input.reason === 'held-import' ? { reason: 'held-import' as const } : {}),
    ...(input.openReview === true ? { openReview: true } : {}),
  };
}

function parseIdentity(input: Record<string, unknown>): DocumentIdentity {
  return {
    uri: requiredString(input, 'uri', 16_384),
    documentSessionId: requiredString(input, 'documentSessionId', 128),
    viewEpoch: requiredString(input, 'viewEpoch', 128),
  };
}

function parseEditPayload(value: unknown): DocumentEditPayload {
  const input = object(value);
  const fileType = requiredString(input, 'fileType', 16);
  const content = requiredString(input, 'content', MAX_CONTENT_LENGTH, true);
  if (fileType === 'csv') {
    exactKeys(input, ['fileType', 'content']);
    return { fileType, content };
  }
  if (fileType === 'markdown') {
    exactKeys(input, ['fileType', 'content', 'properties']);
    return { fileType, content, properties: record(input.properties, 'properties') };
  }
  throw new DocumentProtocolError('Unknown editable file type');
}

function parseRenderPayload(value: unknown): DocumentRenderPayload {
  const input = object(value);
  const fileType = requiredString(input, 'fileType', 16);
  const filename = requiredString(input, 'filename', 512);
  const content = requiredString(input, 'content', MAX_CONTENT_LENGTH, true);
  if (fileType === 'csv') {
    exactKeys(input, ['fileType', 'filename', 'content', 'sizeBytes']);
    return { fileType, filename, content, sizeBytes: integer(input, 'sizeBytes') };
  }
  if (fileType !== 'markdown') throw new DocumentProtocolError('Unknown render file type');
  exactKeys(input, ['fileType', 'filename', 'content', 'properties', 'hasProperties', 'imageMappings', 'features', 'isAgentMode', 'agentFrontmatter', 'agentFlows', 'agentSkills', 'cardMode', 'deckMode', 'themeMode', 'systemLanguage', 'commentSendAtOnce', 'commentRoles', 'signatureState', 'signatureFrom']);
  if (input.signatureState !== undefined && input.signatureState !== 'verified' && input.signatureState !== 'changed') throw new DocumentProtocolError('signatureState must be verified or changed');
  if (input.signatureFrom !== undefined && input.signatureFrom !== 'phone' && input.signatureFrom !== 'computer') throw new DocumentProtocolError('signatureFrom must be phone or computer');
  if (typeof input.hasProperties !== 'boolean') throw new DocumentProtocolError('hasProperties must be boolean');
  if (input.isAgentMode !== undefined && typeof input.isAgentMode !== 'boolean') throw new DocumentProtocolError('isAgentMode must be boolean');
  if (input.deckMode !== undefined && input.deckMode !== true) throw new DocumentProtocolError('deckMode must be true when present');
  if (input.themeMode !== undefined && input.themeMode !== true) throw new DocumentProtocolError('themeMode must be true when present');
  if (input.commentSendAtOnce !== undefined && typeof input.commentSendAtOnce !== 'boolean') throw new DocumentProtocolError('commentSendAtOnce must be boolean');
  const features = record(input.features, 'features');
  exactKeys(features, ['voiceDictation', 'markdownExport', 'saveAsMarkdownFromPreview', 'commentCallouts', 'tableHandles', 'pictureEditor']);
  if (typeof features.voiceDictation !== 'boolean' || typeof features.markdownExport !== 'boolean') {
    throw new DocumentProtocolError('Document features are malformed');
  }
  if (features.saveAsMarkdownFromPreview !== undefined && typeof features.saveAsMarkdownFromPreview !== 'boolean') {
    throw new DocumentProtocolError('saveAsMarkdownFromPreview must be boolean');
  }
  if (features.commentCallouts !== undefined && typeof features.commentCallouts !== 'boolean') {
    throw new DocumentProtocolError('commentCallouts must be boolean');
  }
  if (features.tableHandles !== undefined && typeof features.tableHandles !== 'boolean') {
    throw new DocumentProtocolError('tableHandles must be boolean');
  }
  if (features.pictureEditor !== undefined && typeof features.pictureEditor !== 'boolean') {
    throw new DocumentProtocolError('pictureEditor must be boolean');
  }
  return {
    fileType,
    filename,
    content,
    properties: record(input.properties, 'properties'),
    hasProperties: input.hasProperties,
    ...(input.signatureState === 'verified' || input.signatureState === 'changed' ? { signatureState: input.signatureState } : {}),
    ...(input.signatureFrom === 'phone' || input.signatureFrom === 'computer' ? { signatureFrom: input.signatureFrom } : {}),
    imageMappings: stringRecord(input.imageMappings, 'imageMappings'),
    features: {
      voiceDictation: features.voiceDictation,
      markdownExport: features.markdownExport,
      ...(typeof features.saveAsMarkdownFromPreview === 'boolean' ? { saveAsMarkdownFromPreview: features.saveAsMarkdownFromPreview } : {}),
      ...(typeof features.commentCallouts === 'boolean' ? { commentCallouts: features.commentCallouts } : {}),
      ...(typeof features.tableHandles === 'boolean' ? { tableHandles: features.tableHandles } : {}),
      ...(typeof features.pictureEditor === 'boolean' ? { pictureEditor: features.pictureEditor } : {}),
    },
    ...(input.isAgentMode === true ? { isAgentMode: true } : {}),
    ...(input.agentFrontmatter === undefined ? {} : { agentFrontmatter: record(input.agentFrontmatter, 'agentFrontmatter') }),
    ...(input.agentFlows === undefined ? {} : { agentFlows: stringArray(input.agentFlows, 'agentFlows') }),
    ...(input.agentSkills === undefined ? {} : { agentSkills: array(input.agentSkills, 'agentSkills') }),
    ...(input.cardMode === undefined ? {} : { cardMode: cardModeOf(input.cardMode) }),
    ...(input.deckMode === true ? { deckMode: true as const } : {}),
    ...(input.themeMode === true ? { themeMode: true as const } : {}),
    ...(input.systemLanguage === undefined ? {} : { systemLanguage: requiredString(input, 'systemLanguage', 64) }),
    ...(typeof input.commentSendAtOnce === 'boolean' ? { commentSendAtOnce: input.commentSendAtOnce } : {}),
    // Sprint 186 R8: read leniently; an entry that isn't a role is left out, never a reason to refuse the document.
    ...(Array.isArray(input.commentRoles) ? { commentRoles: commentRolesOf(input.commentRoles) } : {}),
  };
}

function cardModeOf(value: unknown): { cardId: string } {
  const mode = record(value, 'cardMode');
  exactKeys(mode, ['cardId']);
  if (typeof mode.cardId !== 'string' || !/^[a-z0-9]{6}$/.test(mode.cardId)) throw new DocumentProtocolError('cardMode.cardId must be a card id');
  return { cardId: mode.cardId };
}

function object(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw new DocumentProtocolError('Message must be an object');
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown, key: string): Record<string, unknown> {
  if (!isObject(value)) throw new DocumentProtocolError(`${key} must be an object`);
  return value;
}

function stringRecord(value: unknown, key: string): Record<string, string> {
  const input = record(value, key);
  if (Object.values(input).some(item => typeof item !== 'string')) throw new DocumentProtocolError(`${key} must contain strings`);
  return input as Record<string, string>;
}

function array(value: unknown, key: string): unknown[] {
  if (!Array.isArray(value)) throw new DocumentProtocolError(`${key} must be an array`);
  return value;
}

function parseParagraphChoice(action: unknown): DocumentParagraphAction {
  if (action !== 'keep-mine' && action !== 'use-theirs') throw new DocumentProtocolError('Unknown paragraph action');
  return action;
}

function parseParagraphs(value: unknown, key: string): DocumentParagraphConflict[] {
  return array(value, key).map(item => {
    const entry = object(item);
    exactKeys(entry, ['id', 'mine', 'theirs', 'moved']);
    const parsed: DocumentParagraphConflict = { id: integer(entry, 'id'), mine: requiredString(entry, 'mine', MAX_CONTENT_LENGTH, true), theirs: requiredString(entry, 'theirs', MAX_CONTENT_LENGTH, true) };
    if (entry.moved !== undefined) {
      const moved = object(entry.moved);
      exactKeys(moved, ['mineAfter', 'theirsAfter']);
      parsed.moved = { mineAfter: requiredString(moved, 'mineAfter', MAX_CONTENT_LENGTH, true), theirsAfter: requiredString(moved, 'theirsAfter', MAX_CONTENT_LENGTH, true) };
    }
    return parsed;
  });
}

function stringArray(value: unknown, key: string): string[] {
  const input = array(value, key);
  if (input.some(item => typeof item !== 'string')) throw new DocumentProtocolError(`${key} must contain strings`);
  return input as string[];
}

function requiredString(input: Record<string, unknown>, key: string, max: number, allowEmpty = false): string {
  const value = input[key];
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0) || value.length > max) {
    throw new DocumentProtocolError(`${key} must be a string of at most ${max} characters`);
  }
  return value;
}

function integer(input: Record<string, unknown>, key: string): number {
  const value = input[key];
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new DocumentProtocolError(`${key} must be a non-negative safe integer`);
  return value as number;
}

function positiveInteger(input: Record<string, unknown>, key: string): number {
  const value = integer(input, key);
  if (value < 1) throw new DocumentProtocolError(`${key} must be positive`);
  return value;
}

function hash(input: Record<string, unknown>, key: string): string {
  const value = requiredString(input, key, 128);
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new DocumentProtocolError(`${key} must be a SHA-256 hash`);
  return value.toLowerCase();
}

function exactKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowlist = new Set(allowed);
  const extra = Object.keys(input).find(key => !allowlist.has(key));
  if (extra) throw new DocumentProtocolError(`Unknown document message field: ${extra}`);
}

function commentRolesOf(value: unknown[]): Array<{ id: string; name: string; face: string; runtimeId?: string }> {
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const r = item as Record<string, unknown>;
    return typeof r.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(r.id) && typeof r.name === 'string'
      && typeof r.face === 'string' && (r.runtimeId === undefined || typeof r.runtimeId === 'string')
      ? [{ id: r.id, name: r.name.slice(0, 200), face: r.face, ...(typeof r.runtimeId === 'string' ? { runtimeId: r.runtimeId } : {}) }]
      : [];
  });
}
