import type { Progress, StageName } from "@/api/types";
import { t } from "@/i18n";
import type { Purpose } from "./selection";

export const STAGES: StageName[] = ["instruction", "production"];

export function screenName(stage: StageName, _screen?: Purpose | null): string {
  return stage === "instruction" ? t("stage.instruction") : t("apply.screen.annotate");
}

export function stageText(stage: StageName, state: string, facts: Progress["facts"]): string {
  if (stage === "instruction") {

    const next = facts.instruction?.next;
    const parts = [
      facts.revision ? t("stage.instruction.done", { revision: facts.revision }) : "",
      next ? t("stage.instruction.next", { step: t(`plan.item.${next}`) }) : "",
    ].filter(Boolean);
    return parts.length ? parts.join(" · ") : t("stage.none");
  }
  if (!facts.revision) return t("stage.none");
  if (facts.running?.stage === stage)
    return t("stage.run.running", { done: facts.running.done, total: facts.running.total });

  if (state === "todo" && !facts.with_result) return t("stage.none");
  return t("stage.production.adopted", { count: facts.with_result ?? 0, total: facts.images });
}

export function stageOf(name: string | null | undefined): StageName | null {
  if (name === "instruction" || name === "production") return name;
  if (["inspection", "master", "check", "run", "adoption"].includes(name ?? ""))
    return "production";
  return null;
}

export function overallText(progress: Progress | null): { text: string; tone: string } {
  const overall = progress?.overall;
  if (!overall) return { text: "…", tone: "text-muted-foreground" };
  switch (overall.kind) {
    case "complete":
      return {
        text: t("overall.complete", { count: overall.count ?? 0 }),
        tone: "text-annotated-ink",
      };
    case "running":
      return {
        text: t("overall.running", { done: overall.done ?? 0, total: overall.total ?? 0 }),
        tone: "text-action",
      };
    case "missing":
      return {
        text: t("overall.missing", { count: overall.count ?? 0 }),
        tone: "text-processing-ink",
      };
    case "other":
      return {
        text: t("overall.other", { count: overall.count ?? 0 }),
        tone: "text-processing-ink",
      };
    default: {

      const step = progress?.facts.instruction?.next;
      if (overall.stage === "instruction" && step)
        return {
          text: t("overall.next.draft", { step: t(`plan.item.${step}`) }),
          tone: "text-processing-ink",
        };
      return { text: t(`overall.next.${overall.stage}`), tone: "text-processing-ink" };
    }
  }
}
