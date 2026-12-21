import type { RecordKind, Run } from "@/api/types";
import { t } from "@/i18n";

export function modelLabel(kind: RecordKind | null | undefined, trial?: boolean): string {
  if (kind === "fix") return t("run.human");
  if (kind === "import") return t("run.imported");
  return trial ? t("run.steward") : t("run.flow");
}

export function versionOf(revision: number): string {
  return revision === 0 ? t("instruction.version.trial") : t("instruction.version.n", { revision });
}

export function wayText(run: Pick<Run, "instruction_revision" | "kind" | "trial">): string {
  return [versionOf(run.instruction_revision), modelLabel(run.kind, run.trial)]
    .filter(Boolean)
    .join(" · ");
}

export function spentText(
  elapsedMs: number | null | undefined,
  costUsd: string | null | undefined,
): string {
  return [
    elapsedMs != null ? `${Math.round(elapsedMs / 1000)}s` : null,
    costUsd ? `$${Number(costUsd).toFixed(3)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
