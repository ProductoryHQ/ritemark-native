/**
 * Sprint 182 (#1183's review): hold-to-talk starts on the bare Ctrl+Option/Alt, never on AltGr or a character.
 *
 * Run: npx tsx webview/src/components/holdToTalk.test.ts
 */
import assert from 'node:assert/strict'
import { dictateCommentTooltip, speakPromptTooltip, startsHoldToTalk } from './holdToTalk'

const altGr = (key: string) => ({ key, ctrlKey: true, altKey: true, getModifierState: (k: string) => k === 'AltGraph' })
const plain = (key: string, extra = {}) => ({ key, ctrlKey: true, altKey: true, getModifierState: () => false, ...extra })

assert.equal(startsHoldToTalk(plain('Alt')), true, 'Control held, then Option/Alt')
assert.equal(startsHoldToTalk(plain('Control')), true, 'Option/Alt held, then Control')
assert.equal(startsHoldToTalk(altGr('AltGraph')), false, 'the AltGr key itself (Windows: Ctrl+Alt)')
assert.equal(startsHoldToTalk(altGr('@')), false, 'AltGr+2 on an Estonian layout types @')
assert.equal(startsHoldToTalk(altGr('€')), false, 'AltGr+E types €')
assert.equal(startsHoldToTalk(plain('{')), false, 'a character typed with Ctrl+Alt is never taken')
assert.equal(startsHoldToTalk(plain('2')), false)
assert.equal(startsHoldToTalk(plain('Alt', { shiftKey: true })), false, 'not with Shift')
assert.equal(startsHoldToTalk(plain('Alt', { metaKey: true })), false, 'not with Command')
assert.equal(startsHoldToTalk({ key: 'Alt', ctrlKey: false, altKey: true }), false, 'Option/Alt alone')

// PR 2's point 4: the Windows tooltip names Alt, the Mac's Option
assert.equal(speakPromptTooltip('win32'), 'Speak your prompt (hold Ctrl+Alt)')
assert.equal(speakPromptTooltip('darwin'), 'Speak your prompt (hold Ctrl+Option)')
// #1232: the comment box names the composer's shortcut the same way
assert.equal(dictateCommentTooltip('darwin'), 'Dictate comment (hold Ctrl+Option)')
assert.equal(dictateCommentTooltip('win32'), 'Dictate comment (hold Ctrl+Alt)')

console.log('holdToTalk: all assertions passed')
