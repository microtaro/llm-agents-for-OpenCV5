import type { GalleryItem, StageName } from "@/api/types";

export function groupOf(item: GalleryItem, stage: StageName): string {
  const kind = item.badge.kind;
  if (stage === "production") {

    if (item.badge.other) return "other";

    if (item.badge.unfilled?.length) return "unfilled";
    if (item.badge.succeeded) return "succeeded";
    if (item.badge.waiting) return "unfinished";
    return kind;
  }
  return "all";
}

const ORDER = [
  "other",
  "unfilled",
  "succeeded",
  "failed",
  "interrupted",
  "unfinished",
  "stale",
  "none",
  "not_in_run",
  "no_result",
];

export function groupCounts(items: GalleryItem[], stage: StageName): [string, number][] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const group = groupOf(item, stage);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const at = (group: string) => (ORDER.includes(group) ? ORDER.indexOf(group) : ORDER.length);
  return [...counts.entries()].sort((a, b) => at(a[0]) - at(b[0]));
}
