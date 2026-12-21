import { t } from "@/i18n";
import type { Implementation, ImplementationCounts } from "./flowGraph";

export function sourceName(kind: Implementation) {
  if (kind === "custom") return t("flow.role.code");
  if (kind === "python") return t("flow.role.python");
  return kind === "numpy" ? "NumPy" : "OpenCV";
}

export function sources(counts?: ImplementationCounts) {
  if (!counts) return "";
  return (["opencv", "numpy", "python", "custom"] as const)
    .filter((k) => counts[k])
    .map((k) => sourceName(k) + " " + counts[k])
    .join(" · ");
}

export function SourceLabel({ kind }: { kind?: Implementation }) {
  if (!kind) return null;
  return (
    <span
      data-implementation={kind}
      title={kind === "custom" ? t("flow.role.codeHint") : undefined}
      className={
        kind === "custom"
          ? "shrink-0 rounded bg-selected px-1 text-tiny font-semibold text-action"
          : "shrink-0 text-tiny text-muted-foreground"
      }
    >
      {sourceName(kind)}
    </span>
  );
}
