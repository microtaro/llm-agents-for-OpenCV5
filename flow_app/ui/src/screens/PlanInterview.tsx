import { useEffect } from "react";
import { t } from "@/i18n";
import { api } from "@/api/client";
import type {
  AgentEvent,
  Dataset,
  GalleryPage,
  Instruction,
  PlanItemName,
  PlanState,
  Proposal,
  Run,
} from "@/api/types";
import type { FigureImage } from "@/components/PlanFigure";
import { workerAt } from "@/lib/home";
import { newestTrial } from "@/lib/planParts";
import { type PlanRef, planOf, planQuery, selectPlanVersion } from "@/lib/route";
import { invalidate, useApi } from "@/lib/useApi";
import { type About, planAbout } from "@/lib/talk";
import { useChatOf } from "@/lib/viewState";
import { AgentShell } from "./AgentShell";
import { GalleryHeader } from "./GalleryHeader";
import { PlanBasis } from "./PlanBasis";
import { PlanBook } from "./PlanBook";
import { planFocus } from "./PlanFocus";
import { PlanImages } from "./PlanImages";
import { PlanScreen } from "./PlanScreen";
import { TrialView } from "./TrialView";

export function PlanInterview({
  datasetId,
  plan,
  about,
  recordId,
}: {
  datasetId: string;

  plan: PlanRef | null;

  about: About | null;

  recordId: string | null;
}) {
  const base = `/v1/datasets/${datasetId}`;
  const dataset = useApi<Dataset>(base);
  const state = useApi<PlanState>(`${base}/plan/state`);
  const page = useApi<GalleryPage>(`${base}/gallery?view=images`);
  const runs = useApi<{ runs: Run[] }>(`${base}/runs`);
  const proposals = useApi<{ proposals: Proposal[] }>(`${base}/proposals`);
  const [chatOf] = useChatOf(datasetId);

  const worker = workerAt("dataset");
  const chosen = chatOf[worker];
  const events = useApi<{ events: AgentEvent[] }>(
    `${base}/agents/${worker}/events${chosen ? `?chat=${chosen}` : ""}`,
  );
  const draft = Boolean(state.data?.write_id);
  const latest = useApi<Instruction>(draft ? `${base}/instructions/latest` : null);

  useEffect(() => {
    void api(`${base}/plan/interview`, { method: "POST" })
      .then(() => invalidate(datasetId))
      .catch(() => undefined);
  }, [base, datasetId, chosen]);

  const images = new Map<string, FigureImage>(
    (page.data?.items ?? []).map((i) => [i.image.id, i.image]),
  );
  const colors = page.data?.label_colors ?? {};

  const planImages = new Map((page.data?.items ?? []).map((i) => [i.image.id, i.image]));
  const lines = events.data?.events ?? [];
  const question = lines.filter((e) => e.kind === "question" && !e.closed_at).at(-1);
  const asking = (question?.data?.item ?? null) as PlanItemName | null;
  const trialRun = newestTrial(runs.data?.runs ?? [], null);
  const boxOf = (id: string) => (proposals.data?.proposals ?? []).find((p) => p.id === id);
  const runOf = (runId: string) => {
    const run = (runs.data?.runs ?? []).find((r) => r.id === runId);
    return run ? { trial: Boolean(run.trial), revision: run.instruction_revision } : undefined;
  };

  const now = state.data ? planOf(state.data) : null;
  const earlier =
    plan && !("blank" in plan) && (!now || planQuery(plan) !== planQuery(now)) ? plan : null;
  const focus = planFocus({
    datasetId,
    lines,
    about: planAbout(lines, about, boxOf, runOf),
    images,
    trialRun,
  });

  return (
    <AgentShell
      focusFlow
      exampleKey={dataset.data?.example_key}
      datasetId={datasetId}
      looking={{ stage: "instruction" }}
    >
      <div className="flex h-dvh flex-col">
        <GalleryHeader
          datasetId={datasetId}
          dataset={dataset.data}
          stage="instruction"
          plan={plan}
        />
        { }
        <PlanBasis
          row
          datasetId={datasetId}
          plan={plan}
          onPlan={(next) => selectPlanVersion(datasetId, next)}
        />
        <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4 [&>*]:shrink-0">
          { }
          {recordId ? (
            <TrialView datasetId={datasetId} runId={recordId} imageIds={[]} />
          ) : (
            !earlier && focus
          )}
          {earlier ? (

            <PlanScreen
              datasetId={datasetId}
              {...("revision" in earlier
                ? { version: String(earlier.revision) }
                : { write: earlier.write })}
              images={planImages}
              colors={colors}
            />
          ) : (
            state.data && (
              <PlanBook
                datasetId={datasetId}
                state={state.data}
                purpose={dataset.data?.purpose ?? ""}
                base={draft ? (latest.data?.label_definitions ?? null) : null}
                colors={colors}
                images={images}

                folded={Boolean(recordId || (focus && (asking === null || asking === "trial")))}
                asking={asking}
                trial={trialRun}
              />
            )
          )}
          { }
          {state.data &&
            (recordId || (!earlier && trialRun && focus) ? (
              <details className="rounded-md border border-line bg-sheet p-3">
                <summary className="cursor-pointer text-body font-medium text-action">
                  {t("compare.dataset")} · {t("objects.count", { count: images.size })}
                </summary>
                <div className="pt-4">
                  <PlanImages datasetId={datasetId} plan={earlier ?? now} />
                </div>
              </details>
            ) : (
              <PlanImages datasetId={datasetId} plan={earlier ?? now} />
            ))}
        </main>
      </div>
    </AgentShell>
  );
}
