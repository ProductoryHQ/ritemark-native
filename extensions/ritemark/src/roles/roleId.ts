/**
 * Sprint 186 R1: a role's folder name. Pure, with no imports, so the webview
 * (through `conversations/types.ts`) can use it without pulling in `fs`.
 */

/**
 * True for a safe folder name: a lowercase letter or digit, then up to 63 of
 * lowercase letters, digits, `_` and `-`. Never a path, never a dot, and never a
 * Windows device name (PR 1250 review and the Chief of Staff's follow-up).
 */
export function isRoleId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && !WINDOWS_RESERVED.test(id);
}

/** Device names Windows won't give a folder, case-insensitive. */
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$|clock\$)$/i;

/**
 * The folder name for a display name: lowercase letters, digits and hyphens.
 * Never a path: no separators, no dots, no leading hyphen. Null when nothing is left.
 */
export function roleIdFromName(name: string): string | null {
  const id = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return isRoleId(id) ? id : null;
}
