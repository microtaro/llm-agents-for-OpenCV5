import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { planChangeItems } from "@/lib/decisions";
import { useApi } from "@/lib/useApi";

interface PlanNow {
  revision: number;
  changes: Record<string, unknown> | null;
}

export function RecordPlan({
  recordId,
  runNumber,
  onOpen,
}: {
  recordId: string;

  runNumber?: number;

  onOpen: (revision: number) => void;
}) {
  const found = useApi<PlanNow>(`/v1/runs/${recordId}/plan-now`);
  if (!found.data || !found.data.revision) return null;
  const plan = found.data;
  const items = planChangeItems(plan.changes);
  return (
    <div className="flex w-full flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-body">
      <span>{t("record.plan.title", { run: runNumber ?? "?", revision: plan.revision })}</span>
      <span className="text-muted-foreground">
        {t(items.length ? "record.plan.changed" : "record.plan.same", { run: runNumber ?? "?" })}
      </span>
      {items.map(([key, values], index) => (
        <span key={`${key}-${index}`} className="break-words">
          {t(key, values)}
        </span>
      ))}
      <Button variant="link" size="small" onClick={() => onOpen(plan.revision)}>
        {t("record.plan.open")}
      </Button>
    </div>
  );
}
