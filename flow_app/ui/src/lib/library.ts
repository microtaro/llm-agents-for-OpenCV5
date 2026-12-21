import { datasetName, exampleText } from "@/i18n/exampleText";
import type { AgentEvent, DatasetSummary } from "@/api/types";
import { currentLang, t } from "@/i18n";

export type Order = "new" | "old" | "name" | "worked";

export function calledName(d: {
  number?: number | null;
  name: string;
  example_key?: string;
}): string {
  return d.number == null
    ? t("dataset.called.unnumbered", { name: datasetName(d) })
    : t("dataset.called", { number: String(d.number), name: datasetName(d) });
}

export function arrange(datasets: DatasetSummary[], query: string, order: Order): DatasetSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = datasets.filter((d) =>
    words.every((w) =>
      `${datasetName(d)} ${exampleText(d.example_key)(d.purpose)} ${d.tasks?.map((task) => task.title).join(" ") ?? ""}`
        .toLowerCase()
        .includes(w),
    ),
  );
  return [...found].sort((a, b) =>
    order === "name"
      ? datasetName(a).localeCompare(datasetName(b), currentLang())
      : order === "old"
        ? a.created_at.localeCompare(b.created_at)
        : order === "worked"
          ?
            b.last_at.localeCompare(a.last_at)
          : b.created_at.localeCompare(a.created_at),
  );
}

export function importAction(chosen: number) {
  return chosen === 0 ? "new" : chosen === 1 ? "edit" : "combine";
}

export function madeDataset(line: AgentEvent): string | null {
  if (line.kind !== "note" || line.data?.note !== "box_applied") return null;
  const outcome = line.data.outcome as { id?: unknown; name?: unknown } | null | undefined;
  return typeof outcome?.id === "string" && typeof outcome.name === "string" ? outcome.id : null;
}
