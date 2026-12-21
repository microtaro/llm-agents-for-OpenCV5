import type {
  Instruction,
  LabelDefinition,
  PlanState as PlanNow,
  PutLabel,
  Run,
} from "@/api/types";
import { t, when } from "@/i18n";
import { type PlanRef, planOf, planQuery } from "@/lib/route";
import { useApi } from "@/lib/useApi";

export function summaryLine(
  definitions: LabelDefinition[],
  word: (s: string) => string = (s) => s,
): string {
  return definitions
    .map(
      (d) =>
        `${word(d.name)}${t(`tree.shape.${d.shape}`)}` +
        (d.attributes.length
          ? t("book.summary.attrs", {
              attrs: d.attributes.map((a) => word(a.name)).join(t("tree.join")),
            })
          : "") +
        (d.parent ? ` ${t("tree.inside", { label: word(d.parent) })}` : ""),
    )
    .join(t("book.summary.join"));
}

export function usePlanLabels(datasetId: string, plan: PlanRef | null): PutLabel[] | null {
  const path =
    !plan || "blank" in plan
      ? null
      : "revision" in plan
        ? `/v1/datasets/${datasetId}/instructions/${plan.revision}`
        : `/v1/datasets/${datasetId}/drafts/instruction/writes/${plan.write}`;
  const found = useApi<{ label_definitions: LabelDefinition[] }>(path);
  return found.data
    ? found.data.label_definitions.map((d) => ({
        name: d.name,
        shape: d.shape,
        parent: d.parent,
        attributes: (d.attributes ?? []).map((a) => a.name),
      }))
    : null;
}

export function usePlanSeen(datasetId: string, plan: PlanRef | null): PlanRef | null {
  const now = useApi<PlanNow>(plan ? null : `/v1/datasets/${datasetId}/plan/state`);
  return plan ?? (now.data ? planOf(now.data) : null);
}

export interface PlanChoice {

  value: string;
  label: string;
}

export function planChoices(
  now: PlanRef | null,
  versions: Pick<Instruction, "revision" | "created_at">[],
  shown: PlanRef | null = null,
): PlanChoice[] {
  if (!now || "blank" in now) return [];
  const newest = versions[0]?.revision;
  const choices: PlanChoice[] = [];
  if ("write" in now)
    choices.push({
      value: "",
      label: newest ? t("basis.choice.draft", { revision: newest }) : t("basis.choice.draftNew"),
    });
  for (const v of versions)
    choices.push(
      "revision" in now && now.revision === v.revision
        ? { value: "", label: t("basis.choice.now", { revision: v.revision }) }
        : {
            value: planQuery({ revision: v.revision }),
            label: t("basis.choice.version", { revision: v.revision, time: when(v.created_at) }),
          },
    );
  const value = planChoice(now, shown);
  if (value && !choices.some((c) => c.value === value))
    choices.push({ value, label: shown ? basisWords(shown) : value });
  return choices;
}

export function planChoice(now: PlanRef | null, shown: PlanRef | null): string {
  if (!shown) return "";
  return planQuery(shown) === planQuery(now) ? "" : planQuery(shown);
}

export function planOfChoice(value: string): PlanRef | null {
  return value ? planOf(Object.fromEntries(new URLSearchParams(value))) : null;
}

export function basisWords(plan: PlanRef): string {
  if ("blank" in plan) return t("basis.blank");
  return "write" in plan ? t("basis.draft") : t("basis.version", { revision: plan.revision });
}

export function newestTrial(runs: Run[], going: string | null | undefined): Run | undefined {
  const trials = runs.filter((r) => r.trial);
  return trials.find((r) => r.id === going) ?? trials[0];
}
