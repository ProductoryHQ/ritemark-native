#!/usr/bin/env node
/**
 * Check the actual release bundle containing src/phone/telegramApp.ts.
 * The named object holds the two esbuild defines, even in a dev build where
 * they are empty. Never log the embedded or expected values.
 */
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: check-telegram-app-build.mjs <path/to/out/phone/phoneHost.js>');
  process.exit(2);
}

let text;
try {
  text = fs.readFileSync(file, 'utf8');
} catch {
  console.error('check-telegram-app-build: cannot read the phone host bundle.');
  process.exit(2);
}

// esbuild may retain the constant typeof guards or fold them away.
const identity = text.match(/\b(?:var|let|const) telegramAppBuild\d*\s*=\s*\{\s*apiId:\s*(?:true\s*\?\s*)?"([^"]*)"(?:\s*:\s*void 0)?,\s*apiHash:\s*(?:true\s*\?\s*)?"([^"]*)"(?:\s*:\s*void 0)?\s*\}/);
if (!identity) {
  console.error('FAIL: Telegram app identity not found in the bundle.');
  process.exit(1);
}
const [, apiId, apiHash] = identity;
if (!/^[0-9]+$/.test(apiId)) {
  console.error('FAIL: the embedded RITEMARK_TELEGRAM_API_ID must contain only digits.');
  process.exit(1);
}
if (!/^[0-9a-f]{32}$/.test(apiHash)) {
  console.error('FAIL: the embedded RITEMARK_TELEGRAM_API_HASH must contain 32 lowercase hexadecimal characters.');
  process.exit(1);
}
if (process.env.RITEMARK_TELEGRAM_API_ID && apiId !== process.env.RITEMARK_TELEGRAM_API_ID) {
  console.error('FAIL: the embedded RITEMARK_TELEGRAM_API_ID differs from the environment (stale compile?).');
  process.exit(1);
}
if (process.env.RITEMARK_TELEGRAM_API_HASH && apiHash !== process.env.RITEMARK_TELEGRAM_API_HASH) {
  console.error('FAIL: the embedded RITEMARK_TELEGRAM_API_HASH differs from the environment (stale compile?).');
  process.exit(1);
}
console.log('OK: Telegram app identity compiled into the bundle.');
