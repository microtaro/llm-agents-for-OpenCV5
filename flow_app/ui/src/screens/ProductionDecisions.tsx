import { useExampleText } from "@/i18n/exampleText";
import type { Progress, StateCounts } from "@/api/types";
import { StateBar } from "@/components/StateBar";
import { t } from "@/i18n";
import { basisWords, usePlanLabels } from "@/lib/planParts";
import type { PlanRef } from "@/lib/route";
import { labelsFull, labelsLine, unfilledLine } from "@/lib/stateCounts";
import { Button } from "@/components/ui/button";
import { PlanBasis } from "./PlanBasis";

export function ProductionDecisions({
  datasetId,
  progress,
  counts,
  unfilled,
  basis,
  lookingOnly,
  onBack,
  plan,
  onPlan,
}: {
  datasetId: string;
  progress: Progress | null;

  counts: StateCounts | null;

  unfilled: Record<string, number> | null;

  basis: PlanRef | null;

  lookingOnly: boolean;
  onBack: () => void;

  plan: PlanRef | null;
  onPlan: (plan: PlanRef | null) => void;
}) {
  const word = useExampleText();
  const labels = usePlanLabels(datasetId, basis);
  const going = progress?.facts.running ?? null;
  const chooser = <PlanBasis datasetId={datasetId} plan={plan} onPlan={onPlan} />;

  return (
    <section aria-label={t("apply.screen.annotate")} className="flex flex-col gap-2 text-body">
      {lookingOnly && basis ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {chooser}
          <b>{t("look.only", { plan: basisWords(basis) })}</b>
          <Button size="small" variant="link" onClick={onBack}>
            {t("look.back")}
          </Button>
        </div>
      ) : (

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {chooser}
          {labels && labels.length > 0 && (
            <span className="flex min-w-0 items-baseline gap-2" title={labelsFull(labels, word)}>
              <span className="min-w-0 truncate text-muted-foreground">
                {labelsLine(labels, word)}
              </span>
            </span>
          )}
          {counts && <StateBar counts={counts} kind="annotation" />}
          {unfilledLine(unfilled) && (
            <span className="text-muted-foreground tabular-nums">{unfilledLine(unfilled)}</span>
          )}
          {going && (
            <span className="text-muted-foreground tabular-nums">
              {t("card.run.going", { done: going.done, total: going.total })}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
