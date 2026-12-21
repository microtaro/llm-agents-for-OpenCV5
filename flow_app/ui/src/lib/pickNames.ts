export function leftOutBy(
  files: { path: string; name: string }[],
  text: string,
): Set<string> | null {
  const names = text
    .split(/[\s,\u3001\uff0c]+/)
    .map((n) => n.trim())
    .filter(Boolean);
  if (!names.length) return null;
  return new Set(files.filter((f) => !names.some((n) => f.name.startsWith(n))).map((f) => f.path));
}
