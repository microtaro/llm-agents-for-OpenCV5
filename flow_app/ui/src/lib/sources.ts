import type { DatasetSummary } from "@/api/types";
import { t } from "@/i18n";

export function sourceLines(sources: DatasetSummary["sources"]): string[] {
  return sources.map(
    (s) =>
      `${t("dataset.source")} ${s.folder ?? t("dataset.source.unknown")} ${t("common.images", { count: s.count })}`,
  );
}
