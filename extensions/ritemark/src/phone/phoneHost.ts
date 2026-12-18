/**
 * The phone's heavy pieces, built as their own bundle (`out/phone/phoneHost.js`)
 * and loaded on demand through `loadPhoneHost`, never from `extension.ts` directly.
 */
export { createTelegramSession, startQrLogin, endSession } from './telegramSession';
export { resolveTelegramApp } from './telegramApp';
export { oggOpusToWav16k, VoiceNoteDecodeError, VoiceNoteTooLongError, MAX_VOICE_NOTE_SECONDS } from './voiceNote';
