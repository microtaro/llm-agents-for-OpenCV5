import { useExampleText } from "@/i18n/exampleText";
import { type ReactNode, useEffect, useRef } from "react";
import type { GalleryItem, RecordKind, ResultBy, View } from "@/api/types";
import { LabelDot } from "@/components/LabelColors";
import { t, when } from "@/i18n";
import { showInSide } from "@/lib/panelScroll";
import { formatRoute, goReplacing, type Route } from "@/lib/route";
import { modelLabel, spentText, versionOf } from "@/lib/runChoice";
import { buildRows, noAnswer } from "@/lib/table";
import { useApi } from "@/lib/useApi";
import { Check } from "lucide-react";
import { shownPills } from "./GalleryCard";

export function LoupeSide({
  datasetId,
  item,
  view,
  selected = null,
  onSelect = () => {},
  actions,
  colors = {},
  recordId = null,
  objects = null,
}: {
  datasetId: string;

  colors?: Record<string, string>;
  item: GalleryItem;
  view: View;

  selected?: string | null;
  onSelect?: (id: string | null) => void;

  actions?: ReactNode;

  recordId?: string | null;

  objects?: ReactNode;
}) {
  const word = useExampleText();

  const side = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!selected) return;
    const show = () => {
      showInSide(side.current?.querySelector(`[data-object="${CSS.escape(selected)}"]`));
    };
    show();
    const timers = [300, 1000].map((ms) => window.setTimeout(show, ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [selected]);
  return (
    <aside
      ref={side}
      className="flex max-w-[360px] flex-[1_1_320px] flex-col border-l border-line bg-sheet sticky top-(--loupe-head) max-h-[calc(100vh-var(--loupe-head))] self-start overflow-auto"
    >
      {actions}
      <section className="flex flex-col gap-2 border-b border-line px-4.5 py-3">
        <h2 className="m-0 text-heading">{t(`loupe.side.${view}`)}</h2>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-body">
          { }
          <dt className="text-muted-foreground">{t("loupe.state")}</dt>
          <dd className="m-0">
            {view === "images" ? (
              t("loupe.state.images")
            ) : (
              <>
                { }
                {shownPills(item, view).length ? (
                  <span className="inline-flex flex-wrap gap-1">
                    {shownPills(item, view).map((pill) => (
                      <span key={pill.text} className={pill.look}>
                        {pill.text}
                      </span>
                    ))}
                  </span>
                ) : (
                  "—"
                )}
              </>
            )}
          </dd>
          {item.badge.elapsed_ms != null && (

            <FactRow
              name={t("loupe.spent")}
              value={spentText(item.badge.elapsed_ms, item.badge.cost_usd)}
            />
          )}
          {item.badge.flow_run && (

            <>
              <dt className="text-muted-foreground">{t("loupe.flow")}</dt>
              <dd className="m-0">
                <a
                  className="text-action underline"
                  href={formatRoute({
                    screen: "flow",
                    datasetId,
                    shown: item.badge.flow_revision ?? null,
                    imageId: item.image.id,
                  })}
                >
                  {item.badge.flow_revision
                    ? t("loupe.flow.version", { revision: item.badge.flow_revision })
                    : t("loupe.flow.now")}
                </a>
              </dd>
            </>
          )}
          {view === "production" && item.badge.succeeded && (
            <FactRow
              name={t("loupe.adopted.run")}
              value={`${when(item.badge.record_at)} · ${modelLabel(item.badge.record_kind, item.badge.trial)}`}
            />
          )}
          {(item.badge.checked || item.badge.other) && (

            <FactRow
              name={t("loupe.criteria")}
              value={
                item.badge.checked
                  ? t("loupe.criteria.checked")
                  : t("loupe.criteria.other", { revision: item.badge.record_revision ?? "" })
              }
            />
          )}
          <FactRow
            name={t("loupe.source")}
            value={item.image.source_path ?? t("dataset.source.unknown")}
          />
          <FactRow name={t("loupe.origin")} value={t(`image.origin.${item.image.origin}`)} />
          <FactRow
            name={t("loupe.size")}
            value={t("loupe.size.value", { width: item.image.width, height: item.image.height })}
          />
        </dl>
        <WorkerNote datasetId={datasetId} imageId={item.image.id} resultId={item.badge.result_id} />
      </section>
      {objects ?? (
        <>
          { }
          <section className="flex flex-col gap-1.5 border-b border-line px-4.5 py-3">
            <details open>
              <summary className="cursor-pointer font-semibold">
                {noAnswer(item, view)
                  ? t("loupe.objects.noResult")
                  : t("loupe.objects", { count: item.annotations.length })}
              </summary>
              <ol className="m-0 mt-1.5 flex flex-col gap-0.5 pl-5 text-body">
                { }
                {buildRows([item]).map((row) =>
                  row.annotationId ? (
                    <li key={row.key} style={{ marginLeft: `${row.depth * 1.25}rem` }}>
                      { }
                      <button
                        type="button"
                        data-object={row.annotationId}
                        onClick={() =>
                          onSelect(row.annotationId === selected ? null : row.annotationId)
                        }

                        className={`cursor-pointer rounded-sm px-0.5 text-left ${row.annotationId === selected ? "bg-selected font-semibold text-selected-ink" : ""}`}
                      >
                        <LabelDot color={colors[row.label]} />
                        {row.number ? `${word(row.label)} ${row.number}` : word(row.label)}
                        {Object.entries(row.values).map(
                          ([name, value]) => ` · ${word(name)} ${value}`,
                        )}
                      </button>
                    </li>
                  ) : null,
                )}
              </ol>
            </details>
          </section>
        </>
      )}
      <ResultList datasetId={datasetId} imageId={item.image.id} recordId={recordId} />
    </aside>
  );
}

function FactRow({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="m-0 break-all">{value}</dd>
    </>
  );
}

function WorkerNote({
  datasetId,
  imageId,
  resultId,
}: {
  datasetId: string;
  imageId: string;
  resultId?: string;
}) {

  const list = useApi<{ results: ResultRef[] }>(
    resultId ? `/v1/datasets/${datasetId}/images/${imageId}/results` : null,
  );
  const record = list.data?.results.find((r) => r.result_id === resultId);
  if (!record?.message || record.by === "human") return null;
  const failed = record.status === "failed";
  return (
    <details open={failed} className="text-body">
      <summary className="cursor-pointer text-muted-foreground">
        {t(failed ? "loupe.note.failed" : "loupe.note")}
      </summary>
      <p className="m-0 mt-1 whitespace-pre-wrap">{record.message}</p>
    </details>
  );
}

export interface ResultRef {
  result_id: string;

  record_id: string;
  record_number?: number;
  run_id: string | null;
  by: ResultBy;
  record_kind: RecordKind;
  trial?: boolean;
  record_at: string;
  model: string | null;
  instruction_revision: number;
  status: string;

  message?: string | null;
  annotation_count: number;
  elapsed_ms: number | null;
  cost_usd: string | null;

  now?: boolean;
}

function ResultList({
  datasetId,
  imageId,
  recordId,
}: {
  datasetId: string;
  imageId: string;

  recordId: string | null;
}) {
  const list = useApi<{ results: ResultRef[] }>(
    `/v1/datasets/${datasetId}/images/${imageId}/results`,
  );
  const results = list.data?.results ?? [];
  const shown = recordId ?? results.find((r) => r.now)?.record_id ?? null;
  return (
    <section
      aria-label={t("loupe.results", { count: results.length })}
      className="flex flex-col gap-1.5 border-b border-line px-4.5 py-3"
    >
      <b>{t("loupe.results", { count: results.length })}</b>
      {results.length === 0 && (
        <p className="m-0 text-body text-muted-foreground">{t("loupe.results.none")}</p>
      )}
      <ul className="m-0 flex flex-col gap-1 pl-0 text-body">
        {results.map((r) => {
          const recordRoute = (recordId: string): Route => ({
            screen: "loupe",
            datasetId,
            imageId,
            stage: "production",
            recordId,
          });
          const on = r.record_id === shown;
          return (
            <li
              key={r.result_id}

              className={`relative flex list-none flex-col gap-0.5 rounded-md py-1 pr-2 pl-2 ${on ? "border-2 border-action bg-surface" : "border border-line bg-surface hover:bg-hover"}`}
            >
              <a
                aria-current={on ? "true" : undefined}
                href={formatRoute(recordRoute(r.record_id))}

                onClick={(event) => {
                  event.preventDefault();
                  goReplacing(recordRoute(r.record_id));
                }}

                className={`no-underline after:absolute after:inset-0 ${on ? "font-semibold" : ""}`}
              >
                {t("run.number", { number: r.record_number ?? "" })}
                {r.trial ? t("run.trial.paren") : ""} · {when(r.record_at)} ·{" "}
                {modelLabel(r.record_kind, r.trial)} · {versionOf(r.instruction_revision)}
              </a>
              <span className="text-muted-foreground">
                {[
                  t(`badge.${r.status}`),
                  t("common.objects", { count: r.annotation_count }),
                  spentText(r.elapsed_ms, r.cost_usd),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {r.now && (
                <span className="flex items-center gap-1 font-semibold">
                  <Check className="size-4" aria-hidden />
                  {t("loupe.switch.current")}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
