import { measurementLabel } from "./outcomes";
import { useState, useMemo, useLayoutEffect, useRef } from "react";
import { imageGroups, galleryPage, wideOutput } from "./galleryView";
import { ChevronLeft, ChevronRight, FolderOpen, ArrowRight } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { imageUrl, thumbnailUrl } from "@/api/client";
import { PictureZoom } from "@/components/PictureZoom";
import { t } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import {
  visitFlowPage,
  goReplacing,
  openImageManagement,
  type ProcessSelection,
  type Route,
} from "@/lib/route";
import { useApi } from "@/lib/useApi";
import type { FlowGraph } from "./flowGraph";
import type { FlowRun } from "./flowData";
import type { Moved } from "./flowRanges";
import { FlowImage } from "./FlowImage";
import { FlowBack } from "./FlowBack";
import { galleryInspection, imageProblem, inspections, stageNumber, type Port } from "./inspection";
import { PortChoice, usePortName } from "./StageCompare";
import { LookValue, lookValue } from "./LookValue";
import { useGalleryLook } from "./previewQueue";
import { ReviewPicture } from "./ReviewExamples";
import { previewScale } from "./OutputThumbnail";
import { hasReportPicture } from "./report";
import { outputValueLabel, type Outcome } from "./outcomes";

type Source = { write?: number | null; revision?: number; moved?: Moved[] };
type Props = {
  route: Extract<Route, { screen: "flow" }>;
  images: DatasetImage[];
  graph: FlowGraph | null;
  source: Source;
  run?: FlowRun | null;
  loading: boolean;
  error?: string;
  onFlow: (imageId: string, process?: ProcessSelection) => void;
  onReturn: () => void;
};

function Intermediate({
  image,
  port,
  base,
  source,
}: {
  image: DatasetImage;
  port: Port;
  base: string;
  source: Source;
}) {
  const { data, error, isPending } = useGalleryLook(base + "/looks", {
    image_id: image.image_id,
    ...source,
  });
  const label = usePortName();
  if (isPending) return <span role="status">{t("flow.loading")}</span>;
  if (error)
    return (
      <span role="alert" className="p-3">
        {error.message}
      </span>
    );
  const value = lookValue(data, port.ref, port.spec);
  if (!value.available)
    return (
      <span title={data.refusal ?? undefined}>
        {t(data.refusal ? "inspect.failed" : "inspect.missing")}
      </span>
    );
  return (
    <PictureZoom title={image.name + " · " + label(port)}>
      {(large) => <LookValue inspect item={value} image={image} large={large} miniature={!large} />}
    </PictureZoom>
  );
}

export function StageGallery({
  route,
  images,
  graph,
  source,
  run,
  loading,
  error,
  onFlow,
  onReturn,
}: Props) {
  const word = useExampleText();
  const { datasetId, process, imageId } = route;
  const report = route.result ?? route.report;

  const reportView = route.result ? { output: route.output, image: imageId } : route.reportView;
  const base = "/v1/datasets/" + datasetId + "/flow";
  const stages = graph ? inspections(graph) : [];
  const active = galleryInspection(stages, process);
  const port = active?.output;
  const original =
    !!route.original ||
    (!report && (!active || (!run && !process) || active.part.filled === false));
  const storedRun =
    report ??
    (!original && port?.result && !source.moved?.length && run?.state === "done"
      ? run.id
      : undefined);
  const saved = useApi<Outcome>(
    storedRun ? base + "/outcomes/" + encodeURIComponent(storedRun) : null,
  );
  const data = saved.previous || saved.data?.id !== storedRun ? null : saved.data;
  const rows = new Map(data?.results.map((row) => [row.image_id, row]));
  const outputs = [
    ...new Set([
      ...Object.keys(data?.value_specs ?? {}),
      ...(data?.results.flatMap((row) => Object.keys(row.outputs)) ?? []),
    ]),
  ];
  const named = report
    ? (outputs.find((n) => n === reportView?.output) ??
      outputs.find((n) => data?.results.some((r) => r.outputs[n]?.mask)) ??
      outputs.find((n) => data?.results.some((r) => hasReportPicture(r.outputs[n]))) ??
      outputs[0])
    : port?.result;
  const values = data?.results.map((row) => (named ? row.outputs[named] : undefined)) ?? [];
  const scale = previewScale(values);
  const grouping = useMemo(() => imageGroups(data, images), [data, images]);
  const coverage = data?.availability?.coverage;
  const [group, setGroup] = useState("");
  const selectedGroup = !original && grouping?.choices.has(group) ? group : undefined;
  const tally =
    !report && !source.moved?.length
      ? run?.sections?.find((s) => s.id === active?.part.id)
      : undefined;
  const failed = new Set(
    (data?.results ?? run?.results ?? []).filter((r) => r.refusal).map((r) => r.image_id),
  );
  const concern = (id: string) =>
    !original && (imageProblem(tally, id) || (failed.has(id) && !source.moved?.length));
  const issues = images.filter((i) => concern(i.image_id));
  const [onlyIssues, setOnlyIssues] = useState(false);
  const filter = onlyIssues && issues.length > 0;
  const list = filter
    ? issues
    : selectedGroup
      ? images.filter((i) => grouping?.byImage.get(i.image_id) === selectedGroup)
      : images;
  const [pageStart, setPageStart] = useState<string | null>(null);
  const focus = pageStart ?? (report ? reportView?.image : null) ?? imageId;
  const { start, page, pageSize } = galleryPage(list, focus, !!storedRun || original);
  const preview = !original && !storedRun;

  const needsRecord = !!storedRun && !original;
  const unavailable = error ?? (needsRecord ? saved.error?.message : undefined);
  const busy = loading || (needsRecord && (saved.loading || saved.previous));
  const selected = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!busy) selected.current?.scrollIntoView({ block: "nearest" });
  }, [start, focus, busy, filter, selectedGroup]);
  const change = (selection: ProcessSelection) => {
    setOnlyIssues(false);
    setGroup("");

    goReplacing({ ...route, process: selection, original: undefined }, { keepOrigin: false });
  };
  return (
    <section
      className="stage-folder"
      data-stage-gallery-view={report ?? active?.part.id ?? "original"}
    >
      <header className="flex flex-col gap-3 border-b border-line bg-sheet px-4 py-3">
        <div className="folder-controls">
          {report && (
            <FlowBack
              onClose={onReturn}
              label={t(route.result ? "inspect.backSaved" : "inspect.report")}
            />
          )}
          {!report && active && (
            <select
              aria-label={t("inspect.stage")}
              value={active.part.id}
              className="min-w-0 max-w-full truncate rounded-md border border-line bg-sheet px-2 py-1 text-body font-semibold"
              onChange={(e) => change({ section: e.target.value })}
            >
              {stages.map(({ part: s }) => (
                <option key={s.id} value={s.id}>
                  {stageNumber(s)}　{word(s.name)}
                </option>
              ))}
            </select>
          )}
          {report && named && (
            <select
              aria-label={t("inspect.after")}
              className="min-w-0 max-w-full rounded-md border border-line bg-sheet px-2 py-1 text-body font-semibold"
              value={named}
              onChange={(e) =>
                goReplacing({
                  ...route,
                  original: undefined,
                  ...(route.result
                    ? {
                        output: e.target.value,
                        stepRef: undefined,
                        item: undefined,
                        plane: undefined,
                        channel: undefined,
                      }
                    : {
                        reportView: {
                          output: e.target.value,
                          image: reportView?.image ?? imageId ?? undefined,
                        },
                      }),
                })
              }
            >
              {outputs.map((n) => (
                <option key={n} value={n}>
                  {word(n)}
                </option>
              ))}
            </select>
          )}
          {!report && active && !original && (
            <PortChoice
              label={t("inspect.after")}
              ports={active.outputs}
              selected={port}
              onChoose={(ref) =>
                change(galleryInspection(stages, { ...active.selection, outlet: ref })!.selection)
              }
            />
          )}
          {(report || active?.output) && active?.part.filled !== false && (
            <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <input
                type="checkbox"
                checked={original}
                onChange={(e) =>
                  goReplacing({ ...route, original: e.target.checked ? true : undefined })
                }
              />
              {t("inspect.original")}
            </label>
          )}
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1.5 text-action hover:underline"
            onClick={() => openImageManagement(datasetId, data?.record_id ?? null)}
          >
            <FolderOpen size={15} />
            {t("inspect.folder")}
          </button>
        </div>
        <div className="folder-controls text-muted-foreground">
          {original ? (
            t("logic.input")
          ) : preview ? (
            <span className="text-processing-ink">
              {t("inspect.previewPage", { n: page.length })}
              {source.moved?.length ? " · " + t("out.unsaved") : ""}
            </span>
          ) : data?.record_number ? (
            t("inspect.saved", { n: data.record_number })
          ) : (
            t("inspect.savedRun")
          )}
          {!original && coverage && coverage !== "all" && (
            <span className="text-processing-ink" data-coverage={coverage}>
              {t(`report.status.${coverage}`)}
            </span>
          )}
          {!original && grouping && (
            <label className="inline-flex items-center gap-2">
              {word(grouping.name)}
              <select
                value={selectedGroup ?? ""}
                className="rounded-md border border-line bg-sheet px-2 py-1 text-foreground"
                onChange={(e) => {
                  setGroup(e.target.value);
                  setOnlyIssues(false);
                  setPageStart(null);
                }}
              >
                <option value="">{t("inspect.all")}</option>
                {[...grouping.choices].map(([name, count]) => (
                  <option key={name} value={name}>
                    {name} ({count})
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!issues.length && (
            <label className="inline-flex gap-1.5">
              <input
                type="checkbox"
                checked={filter}
                onChange={(e) => {
                  setOnlyIssues(e.target.checked);
                  setGroup("");
                  setPageStart(null);
                }}
              />
              {t("inspect.problem")} ({issues.length})
            </label>
          )}
          <span className="ml-auto tabular-nums">
            {list.length
              ? t("inspect.paging", {
                  start: start + 1,
                  end: start + page.length,
                  total: list.length,
                })
              : t("inspect.noImages")}
          </span>
          {list.length > pageSize && (
            <>
              <button
                type="button"
                className="inspect-arrow"
                disabled={!start}
                aria-label={t("inspect.previousPage")}
                onClick={() => setPageStart(list[start - pageSize].image_id)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                className="inspect-arrow"
                disabled={start + pageSize >= list.length}
                aria-label={t("inspect.nextPage")}
                onClick={() => setPageStart(list[start + pageSize].image_id)}
              >
                <ChevronRight size={17} />
              </button>
            </>
          )}
        </div>
      </header>
      {unavailable ? (
        <p role="alert" className="p-4 text-failed">
          {unavailable}
        </p>
      ) : busy ? (
        <div role="status" className="p-4">
          {t("flow.loading")}
        </div>
      ) : (
        <div
          className="folder-grid"
          key={start}
          data-preview={preview}
          data-wide={!original && wideOutput(values)}
        >
          {page.map((image) => {
            const id = image.image_id;
            const item = named ? rows.get(id)?.outputs[named] : undefined;
            const status = original ? undefined : imageProblem(tally, id);
            const broken = !original && !source.moved?.length && failed.has(id);
            const activeImage = id === (reportView?.image ?? imageId);
            const title = image.name + " · " + (original ? t("logic.input") : word(named ?? ""));
            return (
              <article
                className="folder-tile"
                key={id}
                ref={activeImage ? selected : undefined}
                data-gallery-image={id}
                aria-current={activeImage}
              >
                <div
                  className="folder-picture"
                  key={original ? "raw" : storedRun ? storedRun + named : port?.ref}
                >
                  {original ? (
                    <PictureZoom title={title}>
                      {(large) => (
                        <FlowImage
                          src={large ? imageUrl(id) : thumbnailUrl(id, 640)}
                          alt={image.name}
                          draggable={false}
                          className="size-full object-contain"
                        />
                      )}
                    </PictureZoom>
                  ) : storedRun ? (
                    item ? (
                      hasReportPicture(item) ? (
                        <ReviewPicture
                          tile={page.length > 1}
                          dataset={datasetId}
                          run={storedRun}
                          output={named}
                          scale={scale}
                          saved={item}
                          image={image}
                          alt={title}
                        />
                      ) : (
                        <strong className="max-w-full break-all px-2 text-3xl tabular-nums">
                          {measurementLabel(
                            item,
                            named ? data?.value_specs?.[named]?.info : undefined,
                          ) ?? outputValueLabel(item)}
                        </strong>
                      )
                    ) : (
                      <span>{t(broken ? "inspect.failed" : "inspect.noSaved")}</span>
                    )
                  ) : port && (source.write || source.revision) ? (
                    <Intermediate image={image} port={port} base={base} source={source} />
                  ) : (
                    <span>{t("inspect.unavailable")}</span>
                  )}
                </div>
                <div className="flex min-h-10 items-center gap-2 px-2.5 py-1.5 text-small">
                  <b className="min-w-0 flex-1 truncate" title={image.name}>
                    {image.name}
                  </b>
                  {!original && grouping && named !== grouping.name && (
                    <span
                      className="truncate rounded bg-table px-1.5 py-0.5 font-semibold"
                      title={word(grouping.name)}
                    >
                      {grouping.byImage.get(id)}
                    </span>
                  )}
                  {(broken || status) && (
                    <span className="font-medium text-processing-ink">
                      {t(status ? `flow.status.${status}` : "inspect.failed")}
                    </span>
                  )}
                  {report ? (
                    !original &&
                    named &&
                    item && (
                      <button
                        className="inline-flex shrink-0 items-center gap-1 text-action hover:underline"
                        type="button"
                        onClick={() =>
                          route.result
                            ? visitFlowPage({
                                ...route,
                                results: true,
                                gallery: undefined,
                                original: undefined,
                                output: named,
                                imageId: id,
                                stepRef: undefined,
                              })
                            : visitFlowPage({
                                screen: "flow",
                                datasetId,
                                shown: route.shown,
                                process,
                                results: true,
                                report,
                                assessment: route.assessment,
                                reportView: { output: named, image: id },
                                imageId: id,
                                tab: "overview",
                              })
                        }
                      >
                        {t(route.result ? "inspect.savedRun" : "runs.screen")}
                        <ArrowRight size={14} />
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="inline-flex shrink-0 items-center gap-1 text-action hover:underline"
                      onClick={() => onFlow(id, active?.selection)}
                    >
                      {t("inspect.active")}
                      <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
