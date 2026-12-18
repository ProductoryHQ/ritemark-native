export class UnsafeWindowsShellArgError extends Error {
  readonly code = 'UNSAFE_WINDOWS_SHELL_ARG';

  constructor() {
    super('The Windows script command or argument contains a character that cannot be passed safely to cmd.exe.');
    this.name = 'UnsafeWindowsShellArgError';
  }
}

/**
 * Windows requires a shell to launch batch scripts. For discovered runtime
 * paths and fixed or generated arguments, quote cmd.exe's word separators and
 * metacharacters, and refuse characters cmd.exe can interpret inside quotes.
 */
export function windowsShellLaunch(
  command: string,
  args: string[],
  platform = process.platform,
): { command: string; args: string[]; shell: boolean } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) {
    return { command, args, shell: false };
  }

  if ([command, ...args].some(value => /["%!\r\n\0]/.test(value))) {
    throw new UnsafeWindowsShellArgError();
  }

  return {
    command: `"${command}"`,
    args: args.map(arg => !arg || /[ \t&|<>^()]/.test(arg) ? `"${arg}"` : arg),
    shell: true,
  };
}
