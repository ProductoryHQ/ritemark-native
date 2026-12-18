import * as path from 'node:path';

export type PhoneHost = typeof import('./phoneHost');

let loaded: PhoneHost | undefined;

/**
 * Load the phone's Telegram client and voice-note decoder from their own bundle.
 * The path comes from the extension's install folder, not from `__dirname`
 * (CLAUDE.md, bundle-safe extension code).
 */
export function loadPhoneHost(extensionPath: string): PhoneHost {
  if (!loaded) {
    // A computed path keeps esbuild from inlining the module into extension.js.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require(path.join(extensionPath, 'out', 'phone', 'phoneHost.js')) as PhoneHost;
  }
  return loaded;
}
