import type { DatasetImage } from "@/api/types";
import { outputValueLabel, type Outcome, type Saved } from "./outcomes";
import { hasReportPicture } from "./report";

export function imageGroups(
  run?: Pick<Outcome, "results"> | null,
  images?: Pick<DatasetImage, "image_id">[],
) {
  if (!run || run.results.length < 2) return;

  const current = images && new Set(images.map((i) => i.image_id));
  const rows = run.results.filter((r) => !r.refusal && (!current || current.has(r.image_id)));
  const names = [...new Set(rows.flatMap((row) => Object.keys(row.outputs)))];
  for (const name of names) {
    const choices = new Map<string, number>();
    const byImage = new Map<string, string>();
    for (const row of rows) {
      const item: Saved | undefined = row.outputs[name];
      if (!item) continue;
      if (
        hasReportPicture(item) ||
        !(
          (typeof item.value === "string" &&
            item.value.trim().length > 0 &&
            item.value.length <= 20) ||
          typeof item.value === "boolean"
        )
      ) {
        choices.clear();
        break;
      }
      const value = outputValueLabel(item);
      byImage.set(row.image_id, value);
      choices.set(value, (choices.get(value) ?? 0) + 1);
      if (choices.size > 6) break;
    }
    if (choices.size > 1 && choices.size <= 6 && choices.size < byImage.size)
      return { name, choices, byImage };
  }
}

export function galleryPage(images: DatasetImage[], focus: string | null, savedOrRaw: boolean) {
  const pageSize = savedOrRaw ? 12 : 6;
  const index = Math.max(
    0,
    images.findIndex((i) => i.image_id === focus),
  );
  const start = Math.floor(index / pageSize) * pageSize;
  return { pageSize, start, page: images.slice(start, start + pageSize) };
}

export function wideOutput(values: (Saved | undefined)[]) {
  const present = values.filter((v) => v != null);
  return (
    present.length > 0 &&
    present.every((v) => !v.preview && v.shape && v.shape[1] >= 3 * v.shape[0])
  );
}
