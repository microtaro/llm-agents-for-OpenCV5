export function textOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function objectsOf<T extends object>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((v): v is T => Boolean(v) && typeof v === "object")
    : [];
}
