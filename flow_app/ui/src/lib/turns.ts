import type { TurnPlace, Turns } from "@/api/types";

export function placesOf(turns: Turns | null, datasetId: string | null): TurnPlace[] {
  const places = turns?.places ?? [];
  return datasetId === null ? places : places.filter((p) => p.dataset_id === datasetId);
}

export function countOf(places: TurnPlace[]): number {
  return places.reduce((n, p) => n + p.count, 0);
}
