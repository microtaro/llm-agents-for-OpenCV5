import type { GalleryItem, PutLabel, StageName } from "@/api/types";
import { groupOf } from "./filters";
import { annotated } from "./selection";
import { attributeColumns, buildRows, findRows, type Mode, sortRows } from "./table";

export type ImageOrder = "old" | "new" | "name" | "annotated";
export const IMAGE_ORDERS: ImageOrder[] = ["old", "new", "name", "annotated"];

export function orderImages(items: GalleryItem[], order: ImageOrder): GalleryItem[] {
  if (order === "new") return [...items].reverse();
  if (order === "name")
    return [...items].sort((a, b) =>
      a.image.name.localeCompare(b.image.name, "ja", { numeric: true }),
    );
  if (order === "annotated") {
    const at = (item: GalleryItem) => (annotated(item) ? (item.badge.record_at ?? "") : "");
    return [...items].sort((a, b) => at(b).localeCompare(at(a)));
  }
  return items;
}

export function shownImages(
  items: GalleryItem[],
  stage: StageName,
  filter: string | null,
  find: { text: string; mode: string; column?: string | null; up?: boolean } | null,
  order: ImageOrder,
  labels: PutLabel[] | null,
): string[] {
  const kept = orderImages(
    filter ? items.filter((item) => groupOf(item, stage) === filter) : items,
    order,
  );
  if (!find) return kept.map((item) => item.image.id);

  const rows = sortRows(
    findRows(buildRows(kept), find.text, find.mode as Mode, attributeColumns(kept, labels), labels),
    find.column ?? null,
    find.up ?? true,
  );
  return [...new Set(rows.map((row) => row.imageId))];
}
