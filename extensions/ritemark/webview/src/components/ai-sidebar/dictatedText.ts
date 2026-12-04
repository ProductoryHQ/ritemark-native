export function joinDictatedText(value: string, text: string, start: number, end: number): { value: string; cursor: number } {
  const spoken = text.trim();
  if (!spoken) return { value, cursor: start };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const prefix = before && !/\s$/.test(before) ? ' ' : '';
  const suffix = after && !/^\s/.test(after) ? ' ' : '';
  const insertion = prefix + spoken;
  return { value: before + insertion + suffix + after, cursor: before.length + insertion.length };
}
