import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dataset, GalleryPage, PlanState, Progress, Proposal, Run } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PlanScreen } from "./PlanScreen";
import { GalleryItems } from "./GalleryItems";
import { workerAt } from "@/lib/home";
import { t, when } from "@/i18n";
import { listShows, useDisplay } from "@/lib/display";
import { groupOf } from "@/lib/filters";
import { attributeColumns } from "@/lib/table";
import { spentText, wayText } from "@/lib/runChoice";
import { usePlanLabels, usePlanSeen } from "@/lib/planParts";
import {
  closeImageManagement,
  galleryQuery,
  go,
  openImageManagement,
  type PlanRef,
  planOf,
  planQuery,
  viewOf,
} from "@/lib/route";
import { ArrowLeft } from "lucide-react";
import { invalidate, useApi } from "@/lib/useApi";
import { GalleryHeader } from "./GalleryHeader";
import { GalleryTools } from "./GalleryTools";
import { AgentShell } from "./AgentShell";
import { useTalkTo } from "./AgentSide";
import { useBand } from "./DecisionBand";
import { GalleryBands } from "./GalleryDecision";
import { boxesOn, targetsOf } from "@/lib/talk";
import { ProductionDecisions } from "./ProductionDecisions";
import { RecordPlan } from "./RecordPlan";
import { newlyWithdrawn, type PlanTarget } from "@/lib/decisions";
import { runState } from "@/lib/work";
import {
  useFilter,
  usePurpose,
  useHighlight,
  useTableFind,
  useViewedBox,
  useRememberDataset,
  useShownOnRight,
} from "@/lib/viewState";

export function Gallery({
  datasetId,
  recordId,
  step: chosenStep = null,
  plan,
}: {
  datasetId: string;
  recordId: string | null;

  step?: string | null;

  plan: PlanRef | null;
}) {
  const base = `/v1/datasets/${datasetId}`;
  const dataset = useApi<Dataset>(base);
  const runs = useApi<{ runs: Run[] }>(`${base}/runs`);
  const progress = useApi<Progress>(`${base}/progress`);
  const talking = workerAt("dataset");
  const stage = "production" as const;
  const runList = runs.data?.runs ?? [];

  const shownRun = recordId ? (runList.find((r) => r.id === recordId) ?? null) : null;
  const view = shownRun ? "run" : viewOf(stage);

  const adopting = stage === "production" && !shownRun;
  const [purpose] = usePurpose(datasetId);

  const planNow = useApi<PlanState>(`${base}/plan/state`);
  const now = planNow.data ? planOf(planNow.data) : null;
  const judgedBy: PlanRef | null = plan;
  const lookingOnly = plan !== null && planQuery(plan) !== planQuery(now);
  const seen = usePlanSeen(datasetId, judgedBy);

  const labels = usePlanLabels(datasetId, seen);
  const versionRuns = runList.some((r) => r.of_version);
  const hasInstruction = Boolean(progress.data?.facts.revision);

  const page = useApi<GalleryPage>(
    progress.data
      ? `${base}/gallery?${galleryQuery(stage, shownRun?.id ?? null, true, hasInstruction, judgedBy)}`
      : null,
  );

  const drafting = Boolean(progress.data?.facts.instruction?.draft);

  const [filter, setFilter] = useFilter(datasetId, stage, shownRun?.id ?? null);
  const find = useTableFind(datasetId, stage);

  const [highlight, setHighlight] = useHighlight(datasetId);
  const highlightKey = highlight.join(",");
  useEffect(() => {
    if (!highlightKey) return;
    document
      .querySelector(`[data-image="${CSS.escape(highlightKey.split(",")[0])}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
    const timer = window.setTimeout(() => setHighlight([]), 5000);
    return () => window.clearTimeout(timer);
  }, [highlightKey, setHighlight]);
  const display = useDisplay();

  const reloadAll = useCallback(() => invalidate(datasetId), [datasetId]);

  const proposals = useApi<{ proposals: Proposal[] }>(`${base}/proposals`);
  const allProposals = proposals.data?.proposals ?? [];
  const [viewed, setViewed] = useViewedBox(datasetId);
  const viewedBox = useApi<Proposal>(viewed ? `/v1/proposals/${viewed}` : null);
  useRememberDataset(datasetId);
  const talkTo = useTalkTo(datasetId);
  const [othersFor, setOthersFor] = useState<string | null>(null);

  const firstStage = useRef(true);
  useEffect(() => {
    if (firstStage.current) {
      firstStage.current = false;
      return;
    }
    reloadAll();
  }, [stage, reloadAll]);
  useEffect(() => {
    window.addEventListener("focus", reloadAll);
    return () => window.removeEventListener("focus", reloadAll);
  }, [reloadAll]);

  const [shownRight] = useShownOnRight(datasetId);
  const bandBoxes = boxesOn(allProposals, stage).filter((p) => shownRight.includes(p.id));

  const seenIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    const found = proposals.data?.proposals ?? [];
    for (const box of newlyWithdrawn(seenIds.current, found)) {
      seenIds.current.delete(box.id);

      setViewed(box.id);
      setPlanShown((shown) => (shown?.from === box.id ? null : shown));
    }
  }, [proposals.data, setViewed]);

  const [planShown, setPlanShown] = useState<{ target: PlanTarget; from?: string } | null>(null);
  const seePlan = (target: PlanTarget, from?: string) => setPlanShown({ target, from });
  const band = useBand(datasetId, stage, bandBoxes);
  useEffect(() => {
    if (band.box && !band.folded && band.box.waiting) seenIds.current.add(band.box.id);
  }, [band.box, band.folded]);
  const targets = band.box && band.box.waiting && !band.folded ? targetsOf(band.box) : [];

  const boxed = Boolean(band.box && !band.folded);
  const allItems = useMemo(() => page.data?.items ?? [], [page.data]);
  const flowIds = new Set(allItems.map((i) => i.badge.flow_run).filter(Boolean));
  const resultRun = flowIds.size === 1 && !page.previous ? [...flowIds][0] : null;

  const pool = allItems;

  useEffect(() => {
    if (page.data && !page.previous && filter && !pool.some((i) => groupOf(i, stage) === filter))
      setFilter(null);
  }, [page.data, page.previous, filter, pool, stage, setFilter]);

  const deciding = band.box?.id ?? null;
  const shownTargets = allItems.filter((i) => targets.includes(i.image.id));
  const onlyTargets = shownTargets.length > 0 && othersFor !== deciding;

  const items = onlyTargets
    ? shownTargets
    : filter
      ? pool.filter((item) => groupOf(item, stage) === filter)
      : pool;
  const shows = listShows(display, !boxed, attributeColumns(items, labels).length > 0);

  const targetChips =
    shownTargets.length > 0 ? (
      <div className="flex flex-wrap items-center gap-1.5 text-body" role="group">
        {([true, false] as const).map((only) => (
          <button
            key={String(only)}
            type="button"
            aria-pressed={onlyTargets === only}
            onClick={() => setOthersFor(only ? null : deciding)}
            className={`cursor-pointer rounded-md border px-2.5 py-0.5 ${onlyTargets === only ? (only ? "border-processing bg-processing font-semibold text-ink" : "border-ink bg-selected font-semibold text-ink") : "border-line bg-surface"}`}
          >
            {only ? t("band.targets", { count: shownTargets.length }) : t("band.others")}
          </button>
        ))}
      </div>
    ) : undefined;

  const runPicker = versionRuns && (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-body text-muted-foreground">{t("run.choose")}</span>
      <select
        aria-label={t("run.choose")}

        className="max-w-[18rem] rounded-md border border-line bg-surface px-2 py-1 text-body"
        value={shownRun?.id ?? ""}
        onChange={(e) => openImageManagement(datasetId, e.target.value || null)}
      >
        <option value="">{t(adopting ? "production.newest" : "production.all")}</option>
        {runList.map((r) => (
          <option key={r.id} value={r.id}>
            { }
            {[
              t("run.number", { number: r.number ?? "" }) + (r.trial ? ` · ${t("run.trial")}` : ""),
              when(r.started_at),
              wayText(r),
              `${t(`run.status.${runState(r.status, r.error_code)}`)} ${r.succeeded}/${r.total}`,
              spentText(r.elapsed_ms, r.cost?.usd),
            ]
              .filter(Boolean)
              .join(" · ")}
          </option>
        ))}
      </select>
      { }
      {shownRun && (
        <RecordPlan
          recordId={shownRun.id}
          runNumber={shownRun.number}
          onOpen={(revision) => seePlan({ revision })}
        />
      )}
    </span>
  );
  return (
    <AgentShell
      exampleKey={dataset.data?.example_key}
      datasetId={datasetId}
      looking={{
        stage,
        screen: purpose,
        ...(shownRun ? { record_id: shownRun.id, record_number: shownRun.number } : {}),
        ...(resultRun ? { flow: { run: resultRun } } : {}),
        ...seen,
      }}
    >
      { }
      {dataset.error?.status === 404 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-draft px-5 py-3 text-body">
          {t("lib.gone")}
          <Button size="small" onClick={() => go({ screen: "library" })}>
            {t("side.toLibrary")}
          </Button>
        </div>
      )}
      <div className="flex min-h-screen flex-col">
        <GalleryHeader datasetId={datasetId} dataset={dataset.data} stage={stage} plan={plan} />
        <div className="flex flex-col gap-1.5 border-b border-line bg-sheet px-5 py-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1" data-collection>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-small text-action hover:underline"
              onClick={() => closeImageManagement(datasetId)}
            >
              <ArrowLeft size={15} />
              {t("inspect.backGallery")}
            </button>
            <h2 className="m-0 text-title font-semibold">{t("inspect.folder")}</h2>
          </div>
          <ProductionDecisions
            datasetId={datasetId}
            progress={progress.data}
            counts={page.data?.counts ?? null}
            unfilled={page.data?.unfilled ?? null}
            basis={plan ?? now}
            plan={plan}

            onPlan={(next) => openImageManagement(datasetId, recordId, next, chosenStep)}
            lookingOnly={lookingOnly}
            onBack={() => openImageManagement(datasetId, recordId, null, chosenStep)}
          />
        </div>
        <div className="flex flex-1 flex-wrap items-stretch">
          <main className="flex min-w-0 flex-[999_1_560px] flex-col">
            <GalleryBands
              datasetId={datasetId}
              band={band}
              decided={viewedBox.data && viewed === viewedBox.data.id ? viewedBox.data : null}
              talking={talking}
              onTalk={talkTo}
              items={allItems}
            />
            <Dialog
              open={planShown !== null}
              onOpenChange={(on) => !on && setPlanShown(null)}
              title={t("work.decision.instruction")}
              wide
            >
              {planShown && (
                <PlanScreen
                  datasetId={datasetId}
                  {...(planShown.target.revision !== undefined
                    ? { version: String(planShown.target.revision) }
                    : planShown.target.write !== undefined
                      ? { write: planShown.target.write }
                      : drafting
                        ? {}
                        : { version: "latest" })}
                  images={new Map(allItems.map((i) => [i.image.id, i.image]))}
                  colors={page.data?.label_colors ?? {}}
                />
              )}
            </Dialog>
            <div className="contents">
              {page.error && <p className="px-5 text-failed">{page.error.message}</p>}
              <GalleryTools
                stage={stage}
                items={pool}
                filter={filter}
                onFilter={setFilter}
                targets={
                  <>
                    { }
                    {stage === "production" && runPicker}
                    {stage === "production" && resultRun && (
                      <button
                        type="button"
                        className="rounded-md border border-action px-3 py-1 text-body font-medium text-action hover:bg-selected"
                        onClick={() =>
                          go({
                            screen: "flow",
                            datasetId,
                            shown: null,
                            imageId: null,
                            result: resultRun,
                            against: "",
                          })
                        }
                      >
                        {t("out.title")}
                      </button>
                    )}
                    {targetChips}
                    { }
                    {shows.cards && !shows.table && find.text && (
                      <span className="flex items-center gap-1.5 text-body text-muted-foreground">
                        {t("table.find.elsewhere", { text: find.text })}
                        <button
                          type="button"
                          className="cursor-pointer text-action underline"
                          onClick={() => find.set("", find.mode)}
                        >
                          {t("table.find.clear")}
                        </button>
                      </span>
                    )}
                  </>
                }
                targetsOnly={onlyTargets}
              />
              { }
              <div className="px-5 py-3">
                <GalleryItems
                  purpose={purpose}
                  datasetId={datasetId}
                  stage={stage}
                  view={view}
                  recordId={shownRun?.id ?? null}
                  plan={judgedBy}

                  eyePlan={
                    shownRun ? planOf({ revision: shownRun.instruction_revision }) : judgedBy
                  }
                  title={t("gallery.list", { count: items.length })}

                  table={!boxed}
                  items={items}
                  adopting={adopting}
                  colors={page.data?.label_colors ?? {}}
                  highlight={highlight}
                  targets={targets}
                  tagOf={(imageId) =>
                    band.box && targets.includes(imageId)
                      ? t(`band.tag.${band.box.tool}`)
                      : undefined
                  }

                  going={new Map()}
                  choosing={false}
                  picks={[]}
                  onPicks={() => {}}
                  touched={[]}
                />
              </div>
            </div>
          </main>
        </div>
      </div>
    </AgentShell>
  );
}
