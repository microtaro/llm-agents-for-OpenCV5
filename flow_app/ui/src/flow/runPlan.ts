import type { FlowRun, Shown } from "./flowData";
import { t } from "@/i18n";

export type RunAction = "run" | "compare" | "keep" | "sweep";

export function matchesVersion(
  run: Pick<FlowRun, "write_id" | "revision">,
  shown: Shown | null,
  write: number | null | undefined,
) {
  return typeof shown === "number"
    ? run.revision === shown
    : write != null && run.write_id === write;
}

export function estimateRun(
  runs: FlowRun[],
  shown: Shown | null,
  write: number | null | undefined,
  count: number,
  action: RunAction,
  candidates = 1,
) {
  const passes = action === "compare" ? 2 : action === "sweep" ? candidates : 1;
  const total = count * passes;
  const reference = runs.find(
    (r) =>
      r.state === "done" &&
      !r.failed &&
      r.images > 0 &&
      r.ms &&
      r.ms > 0 &&
      matchesVersion(r, shown, write),
  );
  return {
    passes,
    total,
    seconds:
      reference?.ms && total > 0
        ? Math.ceil(((reference.ms / reference.images) * total) / 1000)
        : null,
  };
}

export function runTarget(shown: Shown | null, write?: number | null) {
  if (typeof shown === "number") return t("out.version", { n: shown });
  if (!shown) return write != null ? t("out.write", { n: write }) : "";
  const name =
    shown === "draft"
      ? t("flow.draft")
      : t("flow.draft.worker", { worker: t(`agent.${shown.slice(7)}`) });
  return write ? name + " #" + write : name;
}

export function duration(seconds: number | null) {
  if (seconds == null) return t("runs.unknown");
  return seconds < 60
    ? t("runs.seconds", { n: seconds })
    : t("runs.minutes", { n: Math.ceil(seconds / 60) });
}
