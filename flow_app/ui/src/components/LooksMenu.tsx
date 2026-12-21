import { Eye } from "lucide-react";
import { type ReactNode, useId } from "react";
import { DisplayControls, Slider } from "@/components/DisplayControls";
import { LabelColors } from "@/components/LabelColors";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { LIBRARY_CARD, resetLibraryLook, setDisplay, useDisplay } from "@/lib/display";
import { usePlanSeen } from "@/lib/planParts";
import { type PlanRef, planQuery } from "@/lib/route";
import { invalidate, useApi } from "@/lib/useApi";

export function LooksMenu({ children }: { children: ReactNode }) {
  return (
    <details className="relative">
      <summary
        aria-label={t("looks.open")}
        title={t("looks.open")}
        className="inline-flex size-8 cursor-pointer list-none items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-hover [&::-webkit-details-marker]:hidden"
      >
        <Eye className="size-4" aria-hidden />
      </summary>
      <div className="absolute right-0 z-30 mt-1 flex w-max max-w-[min(90vw,640px)] flex-col gap-2 rounded-md border border-line bg-sheet p-3 shadow-md">
        {children}
      </div>
    </details>
  );
}

export function SetEye({
  datasetId,
  plan,
  counts,
  cardMax,
}: {
  datasetId: string;

  plan: PlanRef | null;
  counts?: Record<string, number>;
  cardMax?: number;
}) {
  const seen = usePlanSeen(datasetId, plan);
  const colors = useApi<{ colors: Record<string, string> }>(
    seen ? `/v1/datasets/${datasetId}/label-colors?${planQuery(seen)}` : null,
  );
  return (
    <LooksMenu>
      <LabelColors
        datasetId={datasetId}
        colors={colors.data?.colors ?? {}}
        onColors={() => invalidate(datasetId)}
        counts={counts}
      />
      <DisplayControls cardMax={cardMax} />
    </LooksMenu>
  );
}

export function LibraryEye() {
  const display = useDisplay();
  const own = useId();
  return (
    <LooksMenu>
      { }
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-body">
        <Slider
          id={`library-size-${own}`}
          label={t("display.cardSize")}
          range={LIBRARY_CARD}
          value={display.libraryCardSize}
          shown={t("display.px", { value: display.libraryCardSize })}
          onChange={(libraryCardSize) => setDisplay({ libraryCardSize })}
        />
        <Button size="small" onClick={resetLibraryLook}>
          {t("display.reset")}
        </Button>
      </div>
    </LooksMenu>
  );
}
