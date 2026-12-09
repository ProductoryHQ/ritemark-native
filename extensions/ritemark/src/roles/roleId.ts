/**
 * Sprint 186 R1: a role's folder name. Pure, with no imports, so the webview
 * (through `conversations/types.ts`) can use it without pulling in `fs`.
 */

/** True for lowercase letters and digits joined by single hyphens, at most 48 characters, not a Windows device name: never a path. */
export function isRoleId(id: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 48 && !WINDOWS_RESERVED.test(id);
}

/** Device names Windows won't give a folder (PR 1250 review). */
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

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
