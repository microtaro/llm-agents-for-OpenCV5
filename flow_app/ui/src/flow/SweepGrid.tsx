import { ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { RunButton } from "./RunButton";
import { useExampleText } from "@/i18n/exampleText";
import { useEffect, useState, useRef } from "react";
import { api, thumbnailUrl } from "@/api/client";
import type { DatasetImage } from "@/api/types";
import { outputShort } from "@/flow/flowChanges";
import { parameterLabel, heldText, type TuningSources } from "./flowRanges";
import type { KeptSweep } from "@/flow/flowSweep";
import {
  sweepTrend,
  largestTransition,
  type SweepColumn,
  type SweepCell as Cell,
} from "./sweepTrend";
import type { Saved } from "./outcomes";
import { OutputThumbnail, previewScale } from "./OutputThumbnail";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SignedScale } from "./SignedScale";
import { displayNumber } from "./preview";
import { t } from "@/i18n";
import { useApi, usePosted, invalidate } from "@/lib/useApi";

interface Matrix {
  tuning?: TuningSources;
  images: string[];
  before: string | null;
  rows: SweepColumn[];
}
export interface GridReturn {
  adjacent?: boolean;
  drawings: boolean;
  page: number;
  sweep: string;
  output: string;
  only: boolean;
  limit: number;
  run: string;
  image: string;
}
export type OpenVariant = (cell: GridReturn, before: string) => void;

function label(cell: Cell, key: string) {
  if (cell.failed) return t("grid.failed");
  const value = cell.values?.[key];
  if (value === undefined || value === null) return "—";
  if (typeof value === "number") return displayNumber(value);
  if (typeof value !== "object") return String(value);
  if ("dimensions" in value) {
    const { min, max, dimensions } = value;
    if (min != null && max != null)
      return min === max ? displayNumber(min) : displayNumber(min) + " … " + displayNumber(max);
    return dimensions.length === 1 ? t("chart.n", { n: dimensions[0] }) : dimensions.join(" × ");
  }
  if ("pixels" in value) return t("logic.pixels", { n: value.pixels.toLocaleString() });
  return "count" in value ? t("grid.count", { n: value.count }) : value.size;
}

interface GridProps {
  onRange: (id: string, output?: string) => void;
  output?: string;
  onOutput: (key: string) => void;
  back?: GridReturn;
  datasetId: string;
  sweep: KeptSweep;
  images: DatasetImage[];
  onOpen: OpenVariant;
}

interface Thumbnails {
  items: Saved[];
  cells: Record<string, Record<string, number>>;
}

export function SweepGrid(props: GridProps) {
  const base = "/v1/datasets/" + props.datasetId + "/flow/sweeps/" + props.sweep.id;
  const matrix = useApi<Matrix>(base + "/matrix");
  if (matrix.error)
    return (
      <p role="alert" className="p-4 text-failed">
        {matrix.error.message}
      </p>
    );
  if (!matrix.data || matrix.previous) return <p className="p-4">{t("flow.loading")}</p>;
  return <RecordedGrid {...props} path={base} matrix={matrix.data} />;
}

function RecordedGrid({
  datasetId,
  sweep,
  images,
  onOpen,
  back,
  path,
  matrix,
  output,
  onOutput,
  onRange,
}: GridProps & { path: string; matrix: Matrix }) {
  const word = useExampleText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picked = output ?? back?.output;
  const [adjacent, setAdjacent] = useState(back?.adjacent ?? false);
  const [only, setOnly] = useState(back?.only ?? false);
  const [limit, setLimit] = useState(back?.limit ?? 100);
  const returning = useRef<HTMLButtonElement>(null);
  const [draw, setDraw] = useState(back?.drawings ?? true);
  const [page, setPage] = useState(back?.page ?? 0);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (returning.current) {
      returning.current.scrollIntoView({ block: "center", inline: "center" });
      returning.current.focus({ preventScroll: true });
    }
  }, []);
  const section = sweep.step?.section?.name;
  const { rows, images: ids, before } = matrix;
  const keys = new Map<string, number>();
  for (const { cells } of rows)
    for (const cell of cells)
      for (const outputKey of Object.keys(cell.values ?? {})) {
        keys.set(
          outputKey,
          (keys.get(outputKey) ?? 0) + (cell.changed?.includes(outputKey) ? 1 : 0),
        );
      }
  const key =
    (picked && keys.has(picked) ? picked : undefined) ??
    [...keys].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    "";
  const labelKey = key.replace(/\[.*$/, "");
  const active = new Set<number>();
  const reference = (j: number) => (adjacent ? j === 0 : rows[j].run === before);
  const differences = (i: number, j: number) =>
    adjacent && j > 0
      ? rows[j].adjacent?.[i]
      : adjacent
        ? rows[j].cells[i].values
          ? []
          : null
        : rows[j].cells[i].changed;
  const stats = rows.map(({ cells }, j) => {
    let changed = 0,
      failed = 0,
      missing = 0;
    for (const [i, cell] of cells.entries()) {
      const changes = differences(i, j);
      const diff = changes?.includes(key);
      if (diff || cell.failed || !changes) active.add(i);
      if (diff) changed++;
      if (cell.failed) failed++;
      else if (!changes) missing++;
    }
    const answers = cells.flatMap((c) => c.answers ?? []).filter((a) => a.label === labelKey);
    const samples = cells.flatMap((c) => c.samples ?? []).filter((s) => s.label === labelKey);
    return {
      changed,
      failed,
      missing,
      same: answers.filter((a) => a.match).length,
      total: answers.length,
      found: samples.filter((s) => s.found).length,
      count: samples.length,
      iou: samples.length
        ? Number(((100 * samples.reduce((sum, s) => sum + s.iou, 0)) / samples.length).toFixed(2))
        : 0,
    };
  });
  const base = rows.find((r) => r.run === before);
  const secondary = [...keys.keys()].find(
    (k) =>
      k !== key && keys.get(k) === 0 && base?.cells.some((c) => typeof c.values?.[k] === "number"),
  );
  const names = new Map(images.map((i) => [i.image_id, i.name]));
  const list = ids
    .map((id, i) => ({ id, i }))
    .filter(({ i }) => !only || !active.size || active.has(i));
  const canDraw = rows.some((row) =>
    row.cells.some((c) => c.values?.[key] !== null && typeof c.values?.[key] === "object"),
  );
  const drawings = canDraw && draw;

  const n = Math.min(12, Math.max(1, Math.floor(144 / Math.max(1, rows.length))));
  const start = drawings ? Math.max(0, Math.min(page, Math.ceil(list.length / n) - 1)) * n : 0;
  const shown = list.slice(start, drawings ? start + n : limit);
  const changePage = (p: number) => {
    setPage(p);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  const tiles = usePosted<Thumbnails>(drawings && shown.length ? path + "/previews" : null, {
    output: key,
    images: shown.map((row) => row.id),
  });
  const thumbs = drawings && !tiles.previous ? tiles.data : null;
  const scale = previewScale(thumbs?.items ?? []);
  const indexed = new Map(images.map((i) => [i.image_id, i]));
  const trend = sweepTrend(rows, key);
  const largest = largestTransition(
    rows,
    key,
    ids.map((id) => indexed.has(id)),
  );
  const openComparison = (i: number, j: number, quick = false) => {
    const run = rows[j]?.run;
    if (!run) return;
    const pos = list.findIndex((r) => r.i === i);
    const comparing = quick || adjacent ? rows[j - 1]?.run : before;
    onOpen(
      {
        run,
        image: ids[i],
        output: key,
        sweep: sweep.id,
        only: pos >= 0 && only,
        limit: Math.max(limit, (pos < 0 ? i : pos) + 1),
        page: drawings ? Math.floor((pos < 0 ? i : pos) / n) : page,
        drawings: draw,
        adjacent,
      },
      run === comparing ? "" : (comparing ?? ""),
    );
  };
  const covered = new Set(ids.filter((i) => indexed.has(i))).size;
  const partial = covered < images.length;
  const expand = async () => {
    const here = location.hash;
    setBusy(true);
    setError("");
    try {
      const { kept } = await api<{ kept: string }>(path + "/all", { method: "POST" });
      invalidate(datasetId, "flow", "sweeps");
      invalidate(datasetId, "flow", "trials");
      if (here === location.hash) onRange(kept, key);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3 max-[649px]:p-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 max-[649px]:gap-x-2">
        <b
          className="min-w-0 max-w-full break-words"
          title={[section && word(section), sweep.at, sweep.arg].filter(Boolean).join(" · ")}
        >
          {matrix.tuning?.[sweep.at] ? sweep.step?.call?.split("/")[0] : section && word(section)} ·{" "}
          {sweep.at} {parameterLabel(sweep, matrix.tuning)}
        </b>
        {!!sweep.held?.length && (
          <span
            data-grid-held
            title={heldText(sweep.held)}
            className="max-h-16 overflow-auto rounded-md bg-selected px-2 py-1 text-small break-words"
          >
            {t("flow.range.multi", { values: heldText(sweep.held, matrix.tuning) })}
          </span>
        )}
        <span className="text-small text-muted-foreground">
          {sweep.revision
            ? t("out.version", { n: sweep.revision })
            : sweep.write_id
              ? t("out.writeId", { n: sweep.write_id })
              : t("out.version", { n: sweep.flow ?? "—" })}
        </span>
        {partial && (
          <div className="inline-flex items-center gap-2 rounded border border-processing/40 px-2 py-1 text-small">
            <b className="text-processing-ink">
              {t("grid.coverage", { n: covered, all: images.length })}
            </b>
            {rows.length > 1 && rows.length <= 16 && (
              <RunButton
                kind="sweep"
                images={images}
                candidates={rows.length}
                shown={sweep.revision ?? null}
                write={sweep.write_id}
                target={sweep.at + " · " + sweep.arg}
                disabled={busy}
                className="text-action underline disabled:opacity-60"
                onStart={() => void expand()}
              >
                {busy
                  ? t("flow.range.running")
                  : t("grid.repeat", { n: rows.length, all: images.length })}
              </RunButton>
            )}
          </div>
        )}
        {keys.size > 1 ? (
          <select
            className="max-w-full rounded-md border border-line bg-sheet px-2 py-1"
            aria-label={t("grid.output")}
            value={key}
            onChange={(e) => {
              onOutput(e.target.value);
              changePage(0);
            }}
          >
            {[...keys.keys()].map((k) => (
              <option key={k} value={k}>
                {word(outputShort(k))}
              </option>
            ))}
          </select>
        ) : (
          <span>{word(outputShort(key))}</span>
        )}
        {rows.length > 1 && rows[1].adjacent && (
          <label className="inline-flex items-center gap-1.5 text-small">
            <input
              data-compare-adjacent
              type="checkbox"
              checked={adjacent}
              onChange={(e) => {
                setAdjacent(e.target.checked);
                changePage(0);
              }}
            />
            {t("grid.adjacent")}
          </label>
        )}
        {canDraw && (
          <label className="flex items-center gap-1.5 text-small">
            <input
              type="checkbox"
              checked={draw}
              onChange={(e) => {
                setDraw(e.target.checked);
                changePage(0);
              }}
            />
            {t("grid.draw")}
          </label>
        )}
        {drawings && list.length > n && (
          <div className="inline-flex items-center gap-1 text-small tabular-nums">
            <button
              type="button"
              className="rounded border border-line p-0.5 disabled:opacity-40"
              aria-label={t("grid.prev")}
              disabled={!start}
              onClick={() => changePage(start / n - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span>
              {start + 1}–{start + shown.length} / {list.length}
            </span>
            <button
              type="button"
              className="rounded border border-line p-0.5 disabled:opacity-40"
              aria-label={t("grid.next")}
              disabled={start + n >= list.length}
              onClick={() => changePage(start / n + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-small">
          <input
            type="checkbox"
            checked={!!active.size && only}
            disabled={!active.size}
            onChange={(e) => {
              setOnly(e.target.checked);
              changePage(0);
            }}
          />
          {t("grid.only", { n: active.size, total: ids.length })}
        </label>
      </div>
      {error && (
        <p role="alert" className="text-failed">
          {error}
        </p>
      )}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted-foreground">
        {largest && (
          <button
            type="button"
            className="font-medium text-action underline underline-offset-2"
            data-grid-transition
            title={t("grid.between")}
            onClick={() => openComparison(largest.image, largest.column, true)}
          >
            {t("grid.largest", {
              a: rows[largest.column - 1].value,
              b: rows[largest.column].value,
              n: largest.count,
              all: largest.comparable,
            })}
          </button>
        )}
        {trend && trend.count < ids.length && (
          <span title={t("trend.count", { n: trend.count })}>
            {t("trend.missing", { n: trend.count, all: ids.length })}
          </span>
        )}
        {adjacent ? t("grid.leftHint") : t("grid.hint", { value: sweep.now })}
        {stats.some((s) => s.total > 0) && " " + t("grid.valueNote")}
        {drawings && scale.limit && <SignedScale limit={scale.limit} />}
        {drawings &&
          (tiles.error ? (
            <span role="alert" className="text-failed">
              {" "}
              {tiles.error.message}
            </span>
          ) : !thumbs && shown.length ? (
            " " + t("flow.loading")
          ) : thumbs?.items.some((item) => item.preview?.min != null) ? (
            " " + t("grid.scale", { min: displayNumber(scale.min), max: displayNumber(scale.max) })
          ) : thumbs?.items.some((item) => item.items) ? (
            " " + t("grid.first")
          ) : (
            ""
          ))}
      </p>
      <div
        ref={scroll}
        className="min-h-44 flex-1 overflow-auto rounded-lg border border-line bg-sheet"
      >
        <table
          data-sweep-grid
          className="w-full border-separate border-spacing-0 text-center text-small tabular-nums"
        >
          <thead className="sticky top-0 z-10 bg-surface">
            <tr>
              <th className="sticky left-0 z-10 border-r border-b border-line bg-surface px-3 text-left">
                {t("grid.image")}
              </th>
              {secondary && (
                <th className="min-w-20 bg-surface px-2" scope="col">
                  {word(outputShort(secondary))}
                </th>
              )}
              {rows.map(({ value }, j) => (
                <th
                  scope="col"
                  key={value}
                  className={
                    "min-w-20 border-b border-line px-2 py-2 " +
                    (reference(j) ? "bg-action text-white" : "bg-surface")
                  }
                >
                  <div className="text-body">{value}</div>
                  {trend && (
                    <div
                      className="my-0.5 text-tiny tabular-nums"
                      data-grid-metric={trend.unit}
                      title={t("trend.count", { n: trend.count })}
                    >
                      <div className="whitespace-nowrap">
                        {t(`trend.${trend.unit}`, {
                          count: trend.count,
                          value:
                            trend.unit === "mean" || trend.unit === "peak"
                              ? displayNumber(trend.values[j])
                              : trend.values[j].toLocaleString(),
                        })}
                      </div>
                      <div aria-hidden className="relative mt-0.5 h-1.5 rounded-sm bg-current/10">
                        <div
                          className={
                            "absolute inset-y-0 rounded-sm " +
                            (reference(j) ? "bg-white" : "bg-action")
                          }
                          style={{
                            left: Math.min(trend.zero, trend.bars[j]) + "%",
                            width: Math.abs(trend.zero - trend.bars[j]) + "%",
                          }}
                        />
                        {trend.zero > 0 && trend.zero < 100 && (
                          <span
                            style={{ left: trend.zero + "%" }}
                            className="absolute inset-y-0 w-px bg-current"
                          />
                        )}
                      </div>
                    </div>
                  )}
                  <div className="whitespace-nowrap text-tiny font-normal">
                    {reference(j)
                      ? t(adjacent ? "grid.start" : "grid.base")
                      : t("grid.changed", { n: stats[j].changed })}
                  </div>
                  {stats[j].total > 0 && (
                    <div className="whitespace-nowrap text-tiny">
                      {t("grid.verified", stats[j])}
                    </div>
                  )}
                  {stats[j].count > 0 && (
                    <div title={t("out.overlapHint")} className="whitespace-nowrap text-tiny">
                      {t("grid.boxes", { found: stats[j].found, total: stats[j].count })}
                      <br />
                      {t("grid.iou", stats[j])}
                    </div>
                  )}
                  {stats[j].failed > 0 && (
                    <div className="text-tiny">{t("grid.errors", { n: stats[j].failed })}</div>
                  )}
                  {stats[j].missing > 0 && (
                    <div className="text-tiny">{t("grid.missing", { n: stats[j].missing })}</div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ id, i }) => {
              const original = indexed.get(id);
              const image = names.get(id);
              return (
                <ZoomGroup key={JSON.stringify([id, key])}>
                  <tr className="group">
                    <th
                      scope="row"
                      className="sticky left-0 z-1 border-r border-b border-line bg-sheet px-2 text-left font-medium group-hover:bg-surface"
                    >
                      <div className="flex w-41 items-center gap-2 max-[649px]:w-23">
                        {image && (
                          <img
                            loading="lazy"
                            src={thumbnailUrl(id, 160)}
                            alt=""
                            className="size-8 rounded bg-surface object-contain max-[649px]:hidden"
                          />
                        )}
                        <span title={image} className="truncate">
                          {image ?? t("grid.removed")}
                        </span>
                      </div>
                    </th>
                    {secondary && base && (
                      <td className="border-b border-line px-2 font-medium">
                        {label(base.cells[i], secondary)}
                      </td>
                    )}
                    {rows.map(({ run, cells, value }, j) => {
                      const cell = cells[i];
                      const changes = differences(i, j);
                      const changed = changes?.includes(key);
                      const thumb = run ? thumbs?.items[thumbs.cells[run]?.[id]] : undefined;
                      const preview = thumb?.preview;
                      const words =
                        preview &&
                        (preview.mode === "matrix" || preview.mode === "graph") &&
                        preview.min != null &&
                        preview.max != null
                          ? preview.min === preview.max
                            ? displayNumber(preview.min)
                            : displayNumber(preview.min) + " … " + displayNumber(preview.max)
                          : label(cell, key);
                      const checks = cell.answers?.filter((a) => a.label === labelKey) ?? [];
                      const check =
                        checks.find((a) => a.match === false) ??
                        checks.find((a) => a.match === null) ??
                        checks[0];
                      const tip = [
                        image,
                        parameterLabel(sweep, matrix.tuning) + " = " + value,
                        words,
                        typeof cell.values?.[key] === "number" ? String(cell.values[key]) : null,
                        preview?.shape.join(" × "),
                        check && t("grid.expected", { name: key, value: String(check.expected) }),
                        adjacent && j > 0
                          ? t("grid.comparedTo", { value: rows[j - 1].value })
                          : null,
                        changes?.map((k) => word(outputShort(k))).join(", "),
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      const visited = !!back && back.image === id && back.run === run;
                      return (
                        <td key={value} className="border-b border-line p-0">
                          <button
                            type="button"
                            title={tip}
                            aria-label={tip}
                            disabled={!image || !run}
                            ref={visited ? returning : undefined}
                            aria-current={visited ? "true" : undefined}
                            onClick={() => openComparison(i, j)}
                            className={
                              (drawings ? "min-w-28 h-25 py-1 " : "h-10 ") +
                              "aria-[current=true]:ring-2 aria-[current=true]:ring-inset aria-[current=true]:ring-action w-full cursor-pointer px-2 hover:ring-2 hover:ring-action hover:ring-inset disabled:cursor-default " +
                              (cell.failed
                                ? "bg-failed/15 text-failed"
                                : !changes
                                  ? "bg-surface text-muted-foreground"
                                  : changed
                                    ? "bg-processing/20 font-semibold text-processing-ink"
                                    : reference(j)
                                      ? "bg-action/10 font-semibold"
                                      : "group-hover:bg-surface")
                            }
                          >
                            {drawings && (
                              <span
                                data-grid-thumb={thumb ? "ready" : "empty"}
                                className={
                                  "relative mx-auto block h-17 w-full max-w-40 overflow-hidden rounded-sm " +
                                  (thumb ? "bg-slate-900" : "")
                                }
                              >
                                {original && thumb && (
                                  <ZoomBox className="size-full">
                                    <OutputThumbnail
                                      image={original}
                                      saved={thumb}
                                      scale={scale}
                                      datasetId={datasetId}
                                    />
                                  </ZoomBox>
                                )}
                              </span>
                            )}
                            <span className="mx-auto block max-w-36 truncate">
                              {changed ? "• " : ""}
                              {words}
                              {check && !check.match && (
                                <strong className="ml-1 text-failed">
                                  {check.match === null ? "?" : "×"}
                                </strong>
                              )}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                </ZoomGroup>
              );
            })}
          </tbody>
        </table>
        {!drawings && list.length > limit && (
          <button
            type="button"
            className="p-3 text-action underline"
            onClick={() => setLimit(limit + 100)}
          >
            {t("grid.more")}
          </button>
        )}
      </div>
    </div>
  );
}
