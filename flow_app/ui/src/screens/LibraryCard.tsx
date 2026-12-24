import { datasetName, exampleText } from "@/i18n/exampleText";
import { Pin } from "lucide-react";
import { toast } from "sonner";
import { api, thumbnailUrl } from "@/api/client";
import type { AgentInfo, AgentKey, DatasetSummary, Progress, Proposal } from "@/api/types";
import { AgentMark } from "@/components/AgentMark";
import { Button } from "@/components/ui/button";
import { ChooseRing } from "@/components/ChooseRing";
import { t, when } from "@/i18n";
import { formatBytes } from "@/lib/bytes";
import { calledName } from "@/lib/library";
import { homeOf } from "@/lib/home";
import { formatRoute, go, parseRoute, visitFlowPage } from "@/lib/route";
import { errorText } from "@/lib/errorText";
import { turnBoxOf } from "@/lib/talk";
import { useApi } from "@/lib/useApi";
import { enterToTalk, toLineOfBox, useSideLayout } from "@/lib/viewState";
import { NextLine } from "./NextLine";
import { StateBar } from "@/components/StateBar";
import { versionOf } from "@/lib/runChoice";
import { labelsFull, labelsLine } from "@/lib/stateCounts";
import { sourceLines } from "@/lib/sources";

export interface LibraryFacts {
  datasets: Record<string, FlowFacts>;
  turns: Record<string, AgentInfo[]>;
}
interface FlowFacts {
  in_use: number | null;
  latest: number | null;
  drafts: number;
  last_run: {
    id: string;
    images: number;
    failed: number;
    state: "running" | "done" | "failed";
    finished_at: string | null;
    current: boolean;
    edit_of_active?: boolean;
    complete_set?: boolean;
    outputs?: string[];
    previous?: string;
  } | null;
}

export function DatasetCard({
  dataset,
  alerts,
  facts,
  library,
  last,
  chosen,
  ring,
  tidying = false,
  compact = false,
}: {
  dataset: DatasetSummary;
  alerts: AgentInfo[];
  facts: FlowFacts | null | undefined;
  library?: LibraryFacts;
  last?: string | null;

  chosen: boolean;

  ring?: { chosen: boolean; label: string; onChoose: (on: boolean) => void };

  tidying?: boolean;

  compact?: boolean;
}) {
  const word = exampleText(dataset.example_key);
  const multiple = (dataset.tasks?.length ?? 0) > 1;
  const entry = dataset.tasks?.find((task) => task.id === last)?.id ?? dataset.id;

  const progress = useApi<Progress>(
    !compact && !multiple && facts === null ? `/v1/datasets/${dataset.id}/progress` : null,
  );
  const [, setLayout] = useSideLayout();

  async function toTurnOf(agent: AgentKey) {
    enterToTalk(dataset.id);
    try {
      const listed = await api<{ proposals: Proposal[] }>(`/v1/datasets/${dataset.id}/proposals`);
      const box = turnBoxOf(listed.proposals, agent);
      if (box) toLineOfBox(box);
    } catch (reason) {
      toast.error(errorText(reason));
    }
    setLayout({ folded: false });
    go(homeOf(agent, dataset.id));
  }

  return (
    <div
      className={`relative flex min-w-0 flex-col rounded-md border bg-sheet text-ink hover:border-action ${compact ? "gap-1.5 p-2.5" : "gap-2 px-3.5 py-3.5"} ${ring?.chosen ? "border-ink ring-2 ring-ink" : "border-line"}`}
    >
      { }
      <div
        className={`relative grid gap-1 overflow-hidden rounded bg-backdrop ${compact ? "grid-cols-2 [&>img]:aspect-square" : "h-20 grid-cols-4"}`}
      >
        {ring && (
          <ChooseRing
            chosen={ring.chosen}
            label={ring.label}
            use={false}
            done={false}
            onChoose={ring.onChoose}
          />
        )}
        {dataset.thumbnails.map((imageId) => (
          <img
            key={imageId}
            src={thumbnailUrl(imageId, 160)}
            alt=""
            loading="lazy"
            className="size-full object-cover"
          />
        ))}
      </div>
      { }
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="flex min-w-0 flex-[1_1_12rem] items-baseline gap-x-2.5">
          { }
          {chosen && (

            <Pin
              role="img"
              aria-label={t("lib.chosen", { name: calledName(dataset) })}

              className="size-5 shrink-0 self-center rotate-[30deg] fill-here text-here"
              strokeWidth={2}
            >
              <title>{t("lib.chosen", { name: calledName(dataset) })}</title>
            </Pin>
          )}
          <a
            href={formatRoute(
              multiple || (!facts && !dataset.latest_revision)
                ? { screen: "flow", datasetId: entry, shown: null, imageId: null }
                : {
                    screen: "gallery",
                    datasetId: dataset.id,
                    stage: null,
                    recordId: null,
                  },
            )}

            onClick={() => enterToTalk(entry)}
            title={[
              ...(compact
                ? [
                    t("common.images", { count: dataset.image_count }),
                    t("dataset.purpose", { purpose: word(dataset.purpose) || t("task.unset") }),
                  ]
                : []),
              ...sourceLines(dataset.sources),
            ].join("\n")}

            className={`min-w-0 font-semibold text-ink no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 ${compact ? "line-clamp-2 text-body" : "text-base"}`}
          >
            { }
            <span className="mr-1.5 font-normal text-muted-foreground tabular-nums">
              {t("dataset.number", { number: String(dataset.number) })}
            </span>
            {datasetName(dataset)}
          </a>
          {!compact && (
            <span className="shrink-0 text-muted-foreground">
              {t("common.images", { count: dataset.image_count })}
            </span>
          )}
        </span>
        {!compact && (
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">
            {t("card.lastAt", { time: when(dataset.last_at) })}
          </span>
        )}
      </div>
      {tidying && <TidyLine dataset={dataset} />}
      {!compact && multiple && (
        <div className="relative flex flex-col gap-1 text-small">
          <span className="text-muted-foreground">
            {t("task.count", { count: dataset.tasks?.length ?? 0 })}
          </span>
          {dataset.tasks?.map((task, i) => {
            const run = library?.datasets[task.id]?.last_run;
            const answering = library?.turns?.[task.id]?.some((a) => a.answering);
            return (
              <div key={task.id} className="flex min-w-0 items-center justify-between gap-2">
                <a
                  href={formatRoute({
                    screen: "flow",
                    datasetId: task.id,
                    shown: null,
                    imageId: null,
                  })}
                  className="truncate text-action hover:underline"
                  title={word(task.title)}
                >
                  {t("task.number", { n: i + 1 })} · {word(task.title) || t("task.unset")}
                </a>
                {answering || run?.state === "running" ? (
                  <span className="shrink-0 text-processing-ink">{t("cards.working")}</span>
                ) : (
                  run?.state === "done" && (
                    <a
                      className="shrink-0 text-action hover:underline"
                      href={formatRoute({
                        screen: "flow",
                        results: true,
                        datasetId: task.id,
                        shown: null,
                        imageId: null,
                      })}
                    >
                      {t("task.report")}
                    </a>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
      {!compact && !multiple && (
        <CardDetails
          dataset={dataset}
          progress={progress.data}
          alerts={alerts}
          facts={facts}
          onTurn={toTurnOf}
        />
      )}
    </div>
  );
}

function CardDetails({
  dataset,
  progress,
  alerts,
  facts,
  onTurn,
}: {
  dataset: DatasetSummary;
  progress: Progress | null;
  alerts: AgentInfo[];
  facts: FlowFacts | null | undefined;
  onTurn: (agent: AgentKey) => Promise<void>;
}) {
  const word = exampleText(dataset.example_key);
  const justImported = !dataset.purpose && !facts && !dataset.latest_revision;
  const turns = alerts.filter((a) => a.waiting + a.trouble > 0);
  const answering = alerts.some((a) => a.answering);
  return (
    <>
      <p
        className="m-0 line-clamp-2 text-body text-muted-foreground [overflow-wrap:anywhere]"
        title={word(dataset.purpose)}
      >
        {word(dataset.purpose) || t("task.unset")}
      </p>
      {!facts && dataset.latest_revision !== null && dataset.labels.length > 0 && (
        <div className="flex flex-col gap-1 text-body">
          <span
            className="flex min-w-0 items-baseline gap-2"
            title={labelsFull(dataset.labels, word)}
          >
            <b className="shrink-0">{versionOf(dataset.latest_revision)}</b>
            <span className="min-w-0 truncate text-muted-foreground">
              {labelsLine(dataset.labels, word)}
            </span>
          </span>
          {progress?.facts.counts && (
            <div>
              <StateBar counts={progress.facts.counts} kind="annotation" />
            </div>
          )}
        </div>
      )}
      {turns.length > 0 && (
        <div className="relative z-10 flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
          <span className="font-semibold text-processing-ink">{t("lib.turns")}</span>
          {turns.map((a) => (
            <Button
              key={a.agent}
              size="small"
              variant="link"

              className="gap-1 no-underline"
              title={t("lib.turns.title", {
                agent: t(`agent.${a.agent}`),
                boxes: a.boxes,
                questions: a.questions,
                trouble: a.trouble,
              })}
              onClick={() => void onTurn(a.agent)}
            >
              <AgentMark agent={a.agent} />
              <span className="underline underline-offset-2">
                {t("lib.turns.count", { count: a.waiting + a.trouble })}
              </span>
            </Button>
          ))}
        </div>
      )}
      {answering && (
        <div role="status" className="text-body text-action">
          {t("cards.working")}
        </div>
      )}
      {!justImported && !answering && progress && (
        <NextLine datasetId={dataset.id} progress={progress} />
      )}
      {!justImported && facts !== undefined && (
        <FlowLine datasetId={dataset.id} facts={facts} word={word} />
      )}
    </>
  );
}

function FlowLine({
  datasetId,
  facts,
  word,
}: {
  datasetId: string;
  facts: FlowFacts | null;
  word: (text: string) => string;
}) {
  const version = facts?.in_use ?? facts?.latest;
  const run = facts?.last_run;
  const view = { screen: "flow", datasetId, shown: null, imageId: null } as const;
  const result = { ...view, result: run?.id, against: "" };
  const past = run?.state === "done" && !run.current;
  const message = [
    version ? t("card.flow.version", { revision: version }) : "",
    facts?.drafts ? t("card.flow.drafts", { count: facts.drafts }) : "",
    run?.state === "running" ? t("card.flow.run.running", { images: run.images }) : "",
    run?.state === "failed" ? t("cards.stopped") : "",
    run?.state === "done"
      ? t(run.complete_set ? "cards.all" : "cards.some", {
          ok: Math.max(0, run.images - run.failed),
          total: run.images,
        })
      : "",
    run?.failed ? t("card.flow.run.failed", { count: run.failed }) : "",
    past ? t(run.edit_of_active ? "cards.edit" : "cards.past") : "",
  ].filter(Boolean);
  const link =
    "relative z-10 inline-flex items-center whitespace-nowrap rounded-md border border-action px-3 py-1 text-body font-medium";
  const primary = "bg-action text-white hover:bg-action-hover";
  const secondary = "text-action hover:bg-selected";
  const open = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || event.button !== 0)
      return;
    enterToTalk(datasetId);
    const target = parseRoute(event.currentTarget.hash);
    if (target.screen === "flow" && target.result) {
      event.preventDefault();
      visitFlowPage(target);
    }
  };
  const distinct = (name: string) => {
    const full = word(name);
    if (!outputs.some((o) => o !== name && word(o).slice(0, 6) === full.slice(0, 6))) return full;
    const detail = full
      .normalize("NFKC")
      .match(/[=:]([^,\u3001\])]+)/)?.[1]
      ?.trim();
    return detail ? detail + " · " + full : full;
  };
  const ready = run?.state === "done";
  const outputs = run?.outputs ?? [];
  return (
    <div className="mt-auto flex flex-col gap-2 text-small">
      {outputs.length > 0 && (
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 text-muted-foreground">{t("cards.outputs")}</span>
          {outputs.slice(0, 4).map((output) => (
            <a
              className="relative z-10 min-w-0 truncate rounded bg-surface px-2 py-1 text-action hover:underline"
              key={output}
              title={word(output)}
              href={formatRoute({ ...result, output })}
              onClick={open}
            >
              {distinct(output)}
            </a>
          ))}
          {outputs.length > 4 && (
            <a
              onClick={open}
              href={formatRoute(result)}
              title={outputs.slice(4).map(word).join(", ")}
              className="relative z-10 shrink-0 text-action"
            >
              +{outputs.length - 4}
            </a>
          )}
        </div>
      )}
      {message.length > 0 && (
        <span
          className={`text-small tabular-nums ${past || run?.failed || run?.state === "failed" ? "text-processing-ink" : "text-muted-foreground"}`}
          title={
            run?.finished_at ? t("card.flow.run.at", { time: when(run.finished_at) }) : undefined
          }
        >
          {message.join(t("text.dot"))}
        </span>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line pt-2">
        <a
          className={`${link} ${ready && !past ? secondary : primary}`}
          onClick={open}
          href={formatRoute(view)}
        >
          {facts?.drafts || version ? t("logic.open") : t("logic.create")}
        </a>
        {ready && (
          <a
            className={`${link} ${past ? secondary : primary}`}
            onClick={open}
            href={formatRoute(result)}
          >
            {past
              ? t(run.edit_of_active ? "cards.openEdit" : "cards.previousResult")
              : t("out.results")}
          </a>
        )}
        {run?.previous && (
          <a
            className="relative z-10 text-body text-action underline underline-offset-2"
            onClick={open}
            href={formatRoute({ ...result, against: run.previous })}
          >
            {t("cards.compare")}
          </a>
        )}
      </div>
    </div>
  );
}

function TidyLine({ dataset }: { dataset: DatasetSummary }) {
  const item = (s: DatasetSummary["shared"][number]) =>
    t("library.shared.item", { name: s.name, count: s.images, size: formatBytes(s.bytes) });
  const first = dataset.shared.slice(0, 2).map(item);
  const more = dataset.shared.length - first.length;
  return (
    <p className="m-0 flex flex-wrap gap-x-3 text-body">
      <span>
        {t("library.size", { count: dataset.image_count, size: formatBytes(dataset.bytes) })}
      </span>
      <span
        className="text-muted-foreground"
        title={more ? dataset.shared.map(item).join("\n") : undefined}
      >
        {dataset.shared.length
          ? t("library.shared", {
              list: [...first, ...(more ? [t("library.shared.more", { count: more })] : [])].join(
                t("box.plan.separator"),
              ),
            })
          : t("library.shared.none")}
      </span>
    </p>
  );
}
