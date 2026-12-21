const KEY = "agent-app.loupe-among.";

export function keepAmong(datasetId: string, imageIds: string[]): void {
  try {
    sessionStorage.setItem(KEY + datasetId, JSON.stringify(imageIds));
  } catch {

  }
}

export function amongOf(datasetId: string): string[] | null {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY + datasetId) ?? "null");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}
