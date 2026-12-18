import assert from 'node:assert/strict';
import test from 'node:test';
import { DocumentProtocolError, parseDocumentHostMessage, parseDocumentViewMessage } from './protocol';

const identity = {
  uri: 'file:///tmp/example.md',
  documentSessionId: 'document-session',
  viewEpoch: 'view-epoch',
};
const sha = 'a'.repeat(64);

test('accepts an exact ready message', () => {
  assert.equal(parseDocumentViewMessage({ type: 'document:ready', ...identity }).type, 'document:ready');
});

test('rejects unknown fields and malformed hashes', () => {
  assert.throws(
    () => parseDocumentViewMessage({ type: 'document:ready', ...identity, extra: true }),
    DocumentProtocolError,
  );
  assert.throws(
    () => parseDocumentViewMessage({ type: 'document:applied', ...identity, revision: 1, payloadHash: 'weak' }),
    DocumentProtocolError,
  );
});

test('accepts an empty markdown edit body and structured properties', () => {
  const message = parseDocumentViewMessage({
    type: 'document:edit',
    ...identity,
    basedOnRevision: 2,
    clientSequence: 4,
    payload: { fileType: 'markdown', content: '', properties: { title: 'Draft' } },
  });
  assert.equal(message.type, 'document:edit');
});

test('retry apply does not pretend to resolve a conflict', () => {
  const message = parseDocumentViewMessage({
    type: 'document:conflict-action',
    ...identity,
    action: 'retry-apply',
  });
  assert.equal(message.action, 'retry-apply');
  assert.throws(() => parseDocumentViewMessage({
    type: 'document:conflict-action',
    ...identity,
    action: 'retry-apply',
    conflictRevision: 1,
    diskHash: sha,
  }), DocumentProtocolError);
});

test('validates host update payloads at runtime', () => {
  const message = parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'example.md',
      content: '# Example',
      properties: {},
      hasProperties: false,
      imageMappings: {},
      features: { voiceDictation: false, markdownExport: true },
    },
  });
  assert.equal(message.type, 'document:update');
});

test("a document carries Ritemark's own signature record, never just the file's front matter", () => {
  const update = (signature: Record<string, unknown>) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1, baseDiskHash: sha, modelHash: sha, payloadHash: sha, reason: 'open', attempt: 1,
    payload: {
      fileType: 'markdown', filename: 'Memo.md', content: '# Memo',
      properties: { signed: '2026-12-18 08:16', signedBy: 'you' }, hasProperties: true, imageMappings: {},
      features: { voiceDictation: false, markdownExport: true }, ...signature,
    },
  });
  for (const state of ['verified', 'changed'] as const) {
    const message = update({ signatureState: state, signatureFrom: 'phone' });
    assert.ok(message.type === 'document:update' && message.payload.fileType === 'markdown');
    assert.equal(message.payload.signatureState, state);
    assert.equal(message.payload.signatureFrom, 'phone');
  }
  const none = update({});
  assert.ok(none.type === 'document:update' && none.payload.fileType === 'markdown');
  assert.equal(none.payload.signatureState, undefined);
  assert.throws(() => update({ signatureState: true }), DocumentProtocolError);
  assert.throws(() => update({ signatureFrom: 'email' }), DocumentProtocolError);
  assert.throws(() => update({ signedBodyChanged: false }), DocumentProtocolError);
});

test('a document carries the operating system\'s language for dictation (#486)', () => {
  const update = (systemLanguage: unknown) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'example.md',
      content: '# Example',
      properties: {},
      hasProperties: false,
      imageMappings: {},
      features: { voiceDictation: true, markdownExport: true },
      systemLanguage,
    },
  });
  const message = update('et-ee');
  assert.ok(message.type === 'document:update' && message.payload.fileType === 'markdown');
  assert.equal(message.type === 'document:update' && message.payload.fileType === 'markdown' && message.payload.systemLanguage, 'et-ee');
  assert.throws(() => update(42), DocumentProtocolError);
});

test('a document carries the team for @writer in comments, read leniently (Sprint 186 R8)', () => {
  const update = (commentRoles: unknown) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'example.md',
      content: '# Example',
      properties: {},
      hasProperties: false,
      imageMappings: {},
      features: { voiceDictation: true, markdownExport: true },
      commentRoles,
    },
  });
  const message = update([
    { id: 'writer', name: 'Writer', face: 'writer', runtimeId: 'opencode' },
    { id: '../evil', name: 'X', face: 'x', runtimeId: 'codex' },
    'nonsense',
  ]);
  assert.ok(message.type === 'document:update' && message.payload.fileType === 'markdown');
  assert.deepEqual(message.type === 'document:update' && message.payload.fileType === 'markdown' && message.payload.commentRoles,
    [{ id: 'writer', name: 'Writer', face: 'writer', runtimeId: 'opencode' }]);
});

test('a task card page carries its card id, and nothing else', () => {
  const update = (cardMode: unknown) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'call-maria.md',
      content: 'Ask about the pilot.',
      properties: {},
      hasProperties: false,
      imageMappings: {},
      features: { voiceDictation: false, markdownExport: true },
      cardMode,
    },
  });
  const message = update({ cardId: 'k3f9x2' });
  assert.ok(message.type === 'document:update' && message.payload.fileType === 'markdown');
  assert.deepEqual(message.type === 'document:update' && message.payload.fileType === 'markdown' && message.payload.cardMode, { cardId: 'k3f9x2' });
  assert.throws(() => update({ cardId: 'K3F9X2' }), DocumentProtocolError);
  assert.throws(() => update({ cardId: 'k3f9x2', stage: 'doing' }), DocumentProtocolError);
  assert.throws(() => update('k3f9x2'), DocumentProtocolError);
});

test('a deck says so with deckMode: true, and nothing else is accepted there (Sprint 157)', () => {
  const update = (deckMode: unknown) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'Training.deck.md',
      content: '```slide title\nid: ab12\n```',
      properties: { deck: 1 },
      hasProperties: true,
      imageMappings: {},
      features: { voiceDictation: false, markdownExport: true },
      ...(deckMode === undefined ? {} : { deckMode }),
    },
  });
  const deck = update(true);
  assert.equal(deck.type === 'document:update' && deck.payload.fileType === 'markdown' && deck.payload.deckMode, true);
  const document = update(undefined);
  assert.equal(document.type === 'document:update' && document.payload.fileType === 'markdown' && document.payload.deckMode, undefined);
  assert.throws(() => update(false), DocumentProtocolError);
  assert.throws(() => update('yes'), DocumentProtocolError);
  assert.throws(() => update({}), DocumentProtocolError);
});

test('a theme says so with themeMode: true, and nothing else is accepted there (Sprint 162 PR 2)', () => {
  const update = (themeMode: unknown) => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'Evening.theme.md',
      content: '',
      properties: { name: 'Evening' },
      hasProperties: true,
      imageMappings: {},
      features: { voiceDictation: false, markdownExport: true },
      ...(themeMode === undefined ? {} : { themeMode }),
    },
  });
  const theme = update(true);
  assert.equal(theme.type === 'document:update' && theme.payload.fileType === 'markdown' && theme.payload.themeMode, true);
  const document = update(undefined);
  assert.equal(document.type === 'document:update' && document.payload.fileType === 'markdown' && document.payload.themeMode, undefined);
  assert.throws(() => update(false), DocumentProtocolError);
  assert.throws(() => update('yes'), DocumentProtocolError);
});

test('accepts exact CSV edit, applied receipt, and resolution messages', () => {
  assert.equal(parseDocumentViewMessage({
    type: 'document:edit',
    ...identity,
    basedOnRevision: 3,
    clientSequence: 5,
    payload: { fileType: 'csv', content: 'name,status\na,done' },
  }).type, 'document:edit');
  assert.equal(parseDocumentViewMessage({
    type: 'document:applied',
    ...identity,
    revision: 3,
    payloadHash: sha,
  }).type, 'document:applied');
  assert.equal(parseDocumentViewMessage({
    type: 'document:conflict-action',
    ...identity,
    conflictRevision: 2,
    diskHash: sha,
    action: 'keep-local',
  }).type, 'document:conflict-action');
});

test('validates every host message family', () => {
  assert.equal(parseDocumentHostMessage({
    type: 'document:sync-state',
    ...identity,
    state: 'conflict',
    revision: 4,
    acknowledgedRevision: 3,
    conflictRevision: 2,
    diskHash: sha,
  }).type, 'document:sync-state');
  assert.equal(parseDocumentHostMessage({
    type: 'document:edit-result',
    ...identity,
    clientSequence: 5,
    status: 'accepted',
    revision: 4,
    payloadHash: sha,
  }).type, 'document:edit-result');
  assert.equal(parseDocumentHostMessage({
    type: 'document:conflict',
    ...identity,
    conflictRevision: 2,
    revision: 4,
    diskHash: sha,
    filename: 'example.md',
  }).type, 'document:conflict');
  assert.equal(parseDocumentHostMessage({
    type: 'document:conflict',
    ...identity,
    conflictRevision: 2,
    revision: 4,
    diskHash: sha,
    filename: 'example.md',
    openReview: true,
  }).openReview, true, 'Review changes from the notification opens the review (#454)');
  assert.throws(() => parseDocumentHostMessage({
    type: 'document:conflict',
    ...identity,
    conflictRevision: 2,
    revision: 4,
    diskHash: sha,
    filename: 'example.md',
    openReview: 'yes',
  }), DocumentProtocolError);
  // Sprint 145 R1 (#588): a held import says why it asks.
  assert.equal(parseDocumentHostMessage({
    type: 'document:conflict',
    ...identity,
    conflictRevision: 2,
    revision: 4,
    diskHash: sha,
    filename: 'example.md',
    reason: 'held-import',
  }).reason, 'held-import');
  assert.throws(() => parseDocumentHostMessage({
    type: 'document:conflict',
    ...identity,
    conflictRevision: 2,
    revision: 4,
    diskHash: sha,
    filename: 'example.md',
    reason: 'something-else',
  }), DocumentProtocolError);
});

test('rejects malformed optional feature fields instead of silently dropping them', () => {
  assert.throws(() => parseDocumentHostMessage({
    type: 'document:update',
    ...identity,
    revision: 1,
    baseDiskHash: sha,
    modelHash: sha,
    payloadHash: sha,
    reason: 'open',
    attempt: 1,
    payload: {
      fileType: 'markdown',
      filename: 'example.md',
      content: '# Example',
      properties: {},
      hasProperties: false,
      imageMappings: {},
      features: { voiceDictation: false, markdownExport: true, commentCallouts: 'yes' },
    },
  }), DocumentProtocolError);
});

// Experience 48 (Codex on #772): the table handles' kill switch travels with the document's features, as a boolean only.
test('the table handles\' switch is a boolean feature of the document', () => {
  const message = (tableHandles: unknown) => ({
    type: 'document:update', ...identity, revision: 3, baseDiskHash: sha, modelHash: sha, payloadHash: sha,
    reason: 'open', attempt: 1,
    payload: { fileType: 'markdown', filename: 'example.md', content: '# Example', properties: {}, hasProperties: false, imageMappings: {}, features: { voiceDictation: false, markdownExport: true, tableHandles } },
  });
  const on = parseDocumentHostMessage(message(true));
  assert.equal(on.type === 'document:update' && on.payload.fileType === 'markdown' && on.payload.features.tableHandles, true);
  const off = parseDocumentHostMessage(message(false));
  assert.equal(off.type === 'document:update' && off.payload.fileType === 'markdown' && off.payload.features.tableHandles, false);
  assert.throws(() => parseDocumentHostMessage(message('yes')), DocumentProtocolError);
});

// Sprint 145 R1 (revised 1 November, #588): a merge, Review changes for the places both changed, and the person's answer.
test('a merge is an update reason, and Review changes\' paragraphs and answers are exact messages', () => {
  const update = parseDocumentHostMessage({
    type: 'document:update', ...identity, revision: 3, baseDiskHash: sha, modelHash: sha, payloadHash: sha,
    reason: 'merge', attempt: 1,
    payload: { fileType: 'markdown', filename: 'example.md', content: '# Example', properties: {}, hasProperties: false, imageMappings: {}, features: { voiceDictation: false, markdownExport: true } },
  });
  assert.equal(update.type === 'document:update' && update.reason, 'merge');

  const paragraphs = parseDocumentHostMessage({
    type: 'document:paragraphs', ...identity, revision: 3,
    items: [{ id: 1, mine: 'Mine.', theirs: '' }], writer: 'Claude', openReview: true,
  });
  assert.deepEqual(paragraphs.type === 'document:paragraphs' && paragraphs.items, [{ id: 1, mine: 'Mine.', theirs: '' }], 'a paragraph the writer deleted is empty');
  assert.equal(parseDocumentHostMessage({ type: 'document:paragraphs', ...identity, revision: 4, items: [] }).type, 'document:paragraphs', 'no places left');
  assert.throws(() => parseDocumentHostMessage({ type: 'document:paragraphs', ...identity, revision: 4, items: [{ id: 1, mine: 'a', theirs: 'b', extra: 1 }] }), DocumentProtocolError);
  assert.throws(() => parseDocumentHostMessage({ type: 'document:paragraphs', ...identity, revision: 4, items: [], openReview: false }), DocumentProtocolError);

  const action = parseDocumentViewMessage({ type: 'document:paragraph-action', ...identity, id: 1, action: 'use-theirs' });
  assert.equal(action.type === 'document:paragraph-action' && action.action, 'use-theirs');
  assert.throws(() => parseDocumentViewMessage({ type: 'document:paragraph-action', ...identity, id: 1, action: 'merge' }), DocumentProtocolError);
  assert.throws(() => parseDocumentViewMessage({ type: 'document:paragraph-action', ...identity, id: 1, action: 'keep-mine', extra: true }), DocumentProtocolError);
});

test('conflict comparison carries both snapshots and accepts only known paragraph choices', () => {
  const conflict = {
    type: 'document:conflict', ...identity, conflictRevision: 1, diskHash: sha, revision: 3, filename: 'example.md',
    comparison: [{ id: 1, mine: 'Mine', theirs: '' }],
  };
  assert.deepEqual(parseDocumentHostMessage(conflict), conflict);
  assert.throws(() => parseDocumentHostMessage({ ...conflict, comparison: [{ id: 1, mine: 'Mine' }] }), DocumentProtocolError);
  const apply = {
    type: 'document:conflict-action', ...identity, conflictRevision: 1, diskHash: sha,
    action: 'apply-comparison', choices: ['keep-mine', 'use-theirs'],
  };
  assert.deepEqual(parseDocumentViewMessage(apply), apply);
  assert.throws(() => parseDocumentViewMessage({ ...apply, choices: ['keep-both'] }), DocumentProtocolError);
});

test('#768: a moved paragraph names where it sits in each version; Show side by side is a conflict action', () => {
  const conflict = {
    type: 'document:conflict', ...identity, conflictRevision: 1, diskHash: sha, revision: 3, filename: 'example.md',
    comparison: [{ id: 1, mine: 'Goals.', theirs: 'Goals.', moved: { mineAfter: '# Plan', theirsAfter: '' } }],
  };
  assert.deepEqual(parseDocumentHostMessage(conflict), conflict);
  assert.throws(() => parseDocumentHostMessage({ ...conflict, comparison: [{ id: 1, mine: 'G', theirs: 'G', moved: { mineAfter: '' } }] }), DocumentProtocolError);
  assert.throws(() => parseDocumentHostMessage({ ...conflict, comparison: [{ id: 1, mine: 'G', theirs: 'G', moved: { mineAfter: '', theirsAfter: '', extra: 1 } }] }), DocumentProtocolError);
  const sideBySide = { type: 'document:conflict-action', ...identity, conflictRevision: 1, diskHash: sha, action: 'side-by-side' };
  assert.deepEqual(parseDocumentViewMessage(sideBySide), sideBySide);
});
