import { operationText, useExampleText } from "@/i18n/exampleText";

import { ZoomBox } from "@/components/ZoomBox";
import { RunButton } from "./RunButton";
import { useState } from "react";
import type { DatasetImage } from "@/api/types";
import { Below } from "@/flow/Below";
import { BigPicture } from "@/flow/BigPicture";
import type { Finding } from "@/flow/flowChanges";
import {
  type Concern,
  concernsOf,
  type KeptSweep,
  largeTileUrl,
  latestSweeps,
  pictureOrder,
  rangeImages,
  type RangeRow,
  rangeRows,
  rangeRun,
  sweepCell,
  tileUrl,
} from "@/flow/flowSweep";
import { heldText } from "./flowRanges";
import { SWEEP_CELL } from "@/flow/RangeBox";
import { SweepGrid, type GridReturn, type OpenVariant } from "./SweepGrid";
import { RangePlace } from "@/flow/RangePlace";
import { t, when } from "@/i18n";
import { actorName } from "@/lib/actors";
import { pressedLook } from "@/lib/pressed";

export function RangeBelow({
  datasetId,
  sweeps,
  findings,
  images,
  open,
  onOpen,
  onAdd,
  onClose,
  imageId,
  onImage,
  onReview,
  pictures,
  setPictures,
  back,
  output,
  onOutput,
}: {
  pictures: boolean;
  setPictures: (v: boolean) => void;
  output?: string;
  onOutput: (key: string) => void;
  onReview: OpenVariant;
  back?: GridReturn;
  datasetId: string;
  sweeps: KeptSweep[];

  findings: Finding[];
  images: DatasetImage[];

  open: string;
  onOpen: (id: string, output?: string) => void;

  onAdd: (id: string, value: number) => Promise<void>;
  onClose: () => void;

  imageId: string | null;
  onImage: (imageId: string) => void;
}) {
  const word = useExampleText();
  const listed = latestSweeps(sweeps);
  const chosen = open === "all" ? listed[0]?.sweep : sweeps.find((s) => s.id === open);
  const labels = chosen?.image_labels;
  const columns = labels
    ? images.map((image) => ({ ...image, name: labels[image.image_id] ?? image.name }))
    : images;
  const times = listed.find((l) => l.sweep.id === chosen?.id)?.times ?? 1;
  const [big, setBig] = useState<Picked & { id: string }>();
  const grid = !!chosen?.variants?.length && !pictures;
  const opened = chosen && big?.id === chosen.id ? big : null;
  return (
    <Below
      covered={!!opened}
      color="var(--color-action)"
      onClose={onClose}
      header={
        <>
          <b className="text-body">{t("flow.ranges.title", { count: listed.length })}</b>
          {!!chosen?.variants?.length && (
            <div className="flex items-center gap-1">
              {[false, true].map((v) => (
                <button
                  type="button"
                  key={String(v)}
                  onClick={() => setPictures(v)}
                  aria-pressed={pictures === v}
                  className={`rounded-md border px-2 py-1 ${pressedLook(pictures === v)}`}
                >
                  {v ? t("grid.steps") : t("grid.results")}
                </button>
              ))}
            </div>
          )}
          {chosen && sweeps.length > 1 && (
            <select
              aria-label={t("grid.history")}
              className="max-w-64 rounded border border-line bg-sheet p-1"
              value={chosen.id}
              onChange={(e) => onOpen(e.target.value)}
            >
              {sweeps.map((s) => (
                <option key={s.id} value={s.id}>
                  {when(s.swept_at)} · {s.at} {s.arg} ·{" "}
                  {s.held?.length ? heldText(s.held) + " · " : ""}
                  {s.revision
                    ? t("out.version", { n: s.revision })
                    : s.write_id
                      ? t("out.write", { n: s.write_id })
                      : t("out.version", { n: s.flow ?? "—" })}
                </option>
              ))}
            </select>
          )}
          {!grid && (
            <span className="min-w-0 flex-1 text-muted-foreground">{t("flow.ranges.hint")}</span>
          )}
        </>
      }
    >
      <div className="absolute inset-0 flex flex-col overflow-auto">
        {listed.length > 1 && (
          <div className="flex shrink-0 gap-1 overflow-x-auto whitespace-nowrap border-b border-line px-3 py-1.5">
            {listed.map(({ sweep }) => (
              <button
                key={sweep.id}
                type="button"
                aria-pressed={chosen?.id === sweep.id}
                title={runWords(sweep)}
                onClick={() => onOpen(sweep.id)}
                className={`rounded-md border px-2 py-0.5 text-small ${pressedLook(
                  chosen?.id === sweep.id,
                )}`}
              >
                <span className="text-muted-foreground">{stepWords(sweep, word)}</span>{" "}
                <b>{t("flow.ranges.arg", { arg: sweep.arg, now: sweep.now })}</b>
              </button>
            ))}
          </div>
        )}
        {!grid && !!chosen?.held?.length && (
          <div
            data-grid-held
            className="max-h-20 shrink-0 overflow-auto border-b border-line bg-selected px-4 py-1 text-small break-words"
          >
            {t("flow.range.multi", { values: heldText(chosen.held) })}
          </div>
        )}
        {grid && chosen ? (
          <div className="min-h-0 min-w-0 flex-1">
            <SweepGrid
              key={chosen.id}
              onRange={onOpen}
              datasetId={datasetId}
              sweep={chosen}
              images={columns}
              onOpen={onReview}
              output={output}
              onOutput={onOutput}
              back={back?.sweep === chosen.id ? back : undefined}
            />
          </div>
        ) : (
          <div className="min-w-0 flex-1 overflow-auto p-3">
            {chosen ? (
              <RangeDetail
                key={chosen.id}
                datasetId={datasetId}
                sweep={chosen}
                places={concernsOf(chosen, findings, columns)}
                images={columns}
                times={times}
                onAdd={(value) => onAdd(chosen.id, value)}
                onPicture={(picked) => setBig({ ...picked, id: chosen.id })}
                imageId={imageId}
                onImage={onImage}
              />
            ) : (
              <p className="m-0 text-small text-muted-foreground">{t("flow.ranges.empty")}</p>
            )}
          </div>
        )}
        {chosen && opened && (
          <LargeTile
            datasetId={datasetId}
            sweep={chosen}
            picked={opened}
            onPick={(picked) => setBig({ ...picked, id: chosen.id })}
            onClose={() => setBig(undefined)}
          />
        )}
      </div>
    </Below>
  );
}

interface Picked {
  value: number;
  image: string;
}

function LargeTile({
  datasetId,
  sweep,
  picked,
  onPick,
  onClose,
}: {
  datasetId: string;
  sweep: KeptSweep;
  picked: Picked;
  onPick: (picked: Picked) => void;
  onClose: () => void;
}) {
  const { value, image } = picked;
  const values = sweep.tiles?.values ?? [];
  const images = pictureOrder(sweep);
  const i = values.indexOf(value);
  const j = images.indexOf(image);
  const row = sweep.values.find((r) => r.value === value);
  const mark = rangeRows(sweep, true).find((r) => r.value === value)?.mark;
  const failed = row?.failures.some((f) => f.image === image);
  const changed = row?.changed_images.includes(image);
  const label = t("flow.ranges.alt", { image, value });
  return (
    <BigPicture
      src={largeTileUrl(datasetId, sweep, value, image)}
      small={sweep.tiles ? tileUrl(sweep.tiles, value, image) : null}
      label={label}
      title={
        <>
          <b>{t("flow.big.range", { arg: sweep.arg, value, image })}</b>
          {[
            value === sweep.now && t("flow.ranges.now"),
            mark && t(`flow.ranges.mark.${mark}`),
            failed
              ? t("flow.big.failedHere")
              : changed
                ? t("flow.big.changedHere")
                : t("flow.big.sameHere"),
          ]
            .filter(Boolean)
            .map((words) => (
              <span
                key={String(words)}
                className={`ml-2 text-small ${failed || changed ? "text-failed" : "text-muted-foreground"}`}
              >
                {words}
              </span>
            ))}
        </>
      }
      upDown={{
        name: t("flow.big.value"),
        at: String(value),
        prev: i > 0 ? () => onPick({ value: values[i - 1], image }) : undefined,
        next:
          i >= 0 && i < values.length - 1
            ? () => onPick({ value: values[i + 1], image })
            : undefined,
      }}
      leftRight={{
        name: t("flow.big.image"),
        at: `${j + 1}/${images.length}`,
        prev: j > 0 ? () => onPick({ value, image: images[j - 1] }) : undefined,
        next:
          j >= 0 && j < images.length - 1
            ? () => onPick({ value, image: images[j + 1] })
            : undefined,
      }}
      onClose={onClose}
    />
  );
}

function questionWords(sweep: KeptSweep, word: (text: string) => string): string {
  return t("flow.ranges.question", {
    section: word(sweep.step?.section?.name ?? sweep.at),
    call: sweep.step?.call ?? sweep.at,
    arg: sweep.arg,
    now: sweep.now,
  });
}

function stepWords(sweep: KeptSweep, word: (text: string) => string): string {
  const step = sweep.step;
  const call = step?.call ?? sweep.at;
  return step?.section
    ? t("flow.ranges.step", { section: word(step.section.name), call })
    : t("flow.ranges.step", { section: sweep.at, call });
}

function runWords(sweep: KeptSweep): string {
  const run = rangeRun(sweep);
  if (!run) return t("flow.ranges.none", { now: sweep.now });
  const middle = Number(((run.low + run.high) / 2).toPrecision(6));
  return t(run.kind === "steady" ? "flow.ranges.steady" : "flow.ranges.allOk", {
    low: run.low,
    high: run.high,
    middle,
  });
}

function RangeSlider({
  sweep,
  chosen,
  onChoose,
  onAdd,
}: {
  sweep: KeptSweep;
  chosen: number | null;
  onChoose: (value: number) => void;
  onAdd: (value: number) => Promise<void>;
}) {
  const values = sweep.values.map((r) => r.value);
  const low = values[0];
  const high = values[values.length - 1];
  const step = sliderStep(values);
  const [at, setAt] = useState(chosen ?? sweep.now);

  const [followed, setFollowed] = useState(chosen);
  if (chosen !== followed) {
    setFollowed(chosen);
    if (chosen !== null) setAt(chosen);
  }
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const place = (v: number) => (high === low ? 50 : ((v - low) / (high - low)) * 100);
  const tried = (v: number) => values.find((x) => Math.abs(x - v) < step / 2);
  const move = (v: number) => {
    setAt(v);
    setError(null);
    const hit = tried(v);
    if (hit !== undefined) onChoose(hit);
  };
  const letGo = async () => {
    if (busy !== null || tried(at) !== undefined) return;
    setBusy(at);
    try {
      await onAdd(at);
      onChoose(at);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const near = tried(at);
  const row = sweep.values.find((r) => r.value === near);
  const labelled =
    values.length <= 9 ? values : [low, sweep.now, high, ...(chosen === null ? [] : [chosen])];
  return (
    <div className="flex max-w-[48rem] flex-col gap-1">
      <input
        type="range"
        min={low}
        max={high}
        step={step}
        value={at}
        disabled={busy !== null || low === high}
        aria-label={t("flow.ranges.slider", { arg: sweep.arg })}
        onChange={(e) => move(roundTo(Number(e.target.value), step))}
        className="w-full accent-action"
      />
      <div className="relative mx-2 h-8">
        <span className="absolute inset-x-0 top-1.5 h-px bg-line" />
        {sweep.values.map((r) => (
          <button
            key={r.value}
            type="button"
            title={t("flow.range.cell", {
              value: r.value,
              ok: r.ok,
              failed: r.failed,
              changed: r.changed,
            })}
            onClick={() => move(r.value)}
            style={{ left: `${place(r.value)}%` }}
            className={`absolute top-0 flex -translate-x-1/2 flex-col items-center text-tiny ${
              r.value === sweep.now ? "font-bold" : ""
            }`}
          >
            <span
              className={`h-3 w-3 rounded-sm ${SWEEP_CELL[sweepCell(r)]} ${
                r.value === chosen ? "outline-2 outline-offset-1 outline-action" : ""
              }`}
            />
            {labelled.includes(r.value) && (
              <span className="whitespace-nowrap">
                {r.value === sweep.now ? t("flow.ranges.nowAt", { value: r.value }) : r.value}
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="m-0 text-tiny" aria-live="polite">
        <b>{t("flow.ranges.at", { value: at })}</b>{" "}
        {busy !== null
          ? t("flow.ranges.adding", { value: busy, images: sweep.images })
          : row
            ? t("flow.range.cell", {
                value: row.value,
                ok: row.ok,
                failed: row.failed,
                changed: row.changed,
              })
            : t("flow.ranges.notTried", { images: sweep.images })}
        {error && (
          <span className="ml-2 text-failed">{t("flow.ranges.addFailed", { why: error })}</span>
        )}
      </p>
      {!row && (
        <RunButton
          kind="sweep"
          images={sweep.images}
          shown={sweep.revision ?? null}
          write={sweep.write_id}
          target={sweep.at + " · " + sweep.arg + " = " + at}
          disabled={busy !== null}
          onStart={() => void letGo()}
          className="self-start rounded-md border border-line px-2 py-1 text-small text-action"
        >
          {t("runs.add")}
        </RunButton>
      )}
      <p className="m-0 text-tiny text-muted-foreground">
        {t("flow.range.legend", {
          images: sweep.images,
          seconds: sweep.seconds,
        })}
      </p>
    </div>
  );
}

function sliderStep(values: number[]): number {
  if (values.every(Number.isInteger)) return 1;
  const span = values[values.length - 1] - values[0];
  return span > 0 ? 10 ** Math.floor(Math.log10(span / 100)) : 0.1;
}

function roundTo(value: number, step: number): number {
  const places = Math.max(0, -Math.floor(Math.log10(step)));
  return Number(value.toFixed(places));
}

function RangeDetail({
  datasetId,
  sweep,
  places,
  images: datasetImages,
  times,
  onAdd,
  onPicture,
  imageId,
  onImage,
}: {
  datasetId: string;
  sweep: KeptSweep;

  places: Concern[];
  images: DatasetImage[];

  times: number;
  onAdd: (value: number) => Promise<void>;
  onPicture: (picked: Picked) => void;
  imageId: string | null;
  onImage: (imageId: string) => void;
}) {
  const word = useExampleText();
  const [allValues, setAllValues] = useState(false);
  const [allImages, setAllImages] = useState(false);

  const [grid, setGrid] = useState(false);

  const [chosen, setChosen] = useState<number | null>(places[0]?.value ?? null);
  const shown = rangeRows(sweep, allValues);
  const rows =
    chosen === null ||
    shown.some((r) => r.value === chosen) ||
    !sweep.values.some((r) => r.value === chosen)
      ? shown
      : [...shown, { value: chosen, mark: null }].sort((a, b) => a.value - b.value);
  const images = rangeImages(sweep, chosen === null ? rangeRows(sweep) : rows, allImages);
  const tiles = sweep.tiles;
  const kept = tiles?.images.length ?? 0;
  const said = places.some((p) => p.text !== null);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-small">
      <div className="flex flex-col gap-0.5">
        <b className="text-body">{questionWords(sweep, word)}</b>
        {sweep.step?.does && (
          <span className="text-muted-foreground">{operationText(word(sweep.step.does))}</span>
        )}
        <span>{runWords(sweep)}</span>
        <span className="text-tiny text-muted-foreground">
          {t("flow.ranges.by", { who: actorName(sweep.swept_by), when: when(sweep.swept_at) })}
          {times > 1 && ` ${t("flow.ranges.times", { count: times })}`}
        </span>
      </div>
      <RangeSlider sweep={sweep} chosen={chosen} onChoose={setChosen} onAdd={onAdd} />
      <div className="flex flex-wrap items-baseline gap-1">
        {[false, true].map((g) => (
          <button
            key={String(g)}
            type="button"
            aria-pressed={grid === g}
            onClick={() => setGrid(g)}
            className={`rounded-md border px-2 py-0.5 ${pressedLook(grid === g)}`}
          >
            {g ? t("flow.ranges.grid") : t("flow.ranges.places", { count: places.length })}
          </button>
        ))}
        {!grid && !said && places.length > 0 && (
          <span className="ml-2 text-tiny text-muted-foreground">{t("flow.ranges.noWords")}</span>
        )}
      </div>
      {!grid ? (
        <RangePlace
          datasetId={datasetId}
          sweep={sweep}
          places={places}
          images={datasetImages}
          value={chosen ?? sweep.now}
          onPlace={(place) => {
            if (place.value !== null) setChosen(place.value);
          }}
          imageId={imageId}
          onImage={onImage}
        />
      ) : !tiles ? (
        <p className="m-0 text-muted-foreground">{t("flow.ranges.noTiles")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-muted-foreground">
              {t("flow.ranges.show", { show: tiles.show ?? "-" })}
            </span>
            <button
              type="button"
              aria-pressed={allValues}
              onClick={() => setAllValues(!allValues)}
              className="text-action underline"
            >
              {allValues
                ? t("flow.ranges.fewerValues")
                : t("flow.ranges.allValues", { count: sweep.values.length })}
            </button>
            {kept > 6 && (
              <button
                type="button"
                aria-pressed={allImages}
                onClick={() => setAllImages(!allImages)}
                className="text-action underline"
              >
                {allImages
                  ? t("flow.ranges.fewerImages")
                  : t("flow.ranges.allImages", { count: kept })}
              </button>
            )}
          </div>
          <table className="border-separate border-spacing-1">
            <thead>
              <tr>
                <th />
                {images.map((name) => (
                  <th key={name} className="text-left text-tiny font-normal text-muted-foreground">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <ValueRow
                  key={row.value}
                  sweep={sweep}
                  row={row}
                  chosen={row.value === chosen}
                  images={images}
                  onPicture={onPicture}
                />
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function ValueRow({
  sweep,
  row,
  chosen,
  images,
  onPicture,
}: {
  sweep: KeptSweep;
  row: RangeRow;

  chosen: boolean;
  images: string[];
  onPicture: (picked: Picked) => void;
}) {
  const done = sweep.values.find((r) => r.value === row.value);
  const outside = row.mark === "below" || row.mark === "above";
  const moved = new Set([
    ...(done?.changed_images ?? []),
    ...(done?.failures.map((f) => f.image) ?? []),
  ]);
  return (
    <tr>
      <th
        scope="row"
        className={`w-28 pr-1 text-left align-top text-tiny font-normal ${outside ? "text-failed" : ""} ${chosen ? "bg-sheet" : ""}`}
      >
        <b className="block text-small">{row.value}</b>
        {chosen && <span className="block">{t("flow.ranges.chosen")}</span>}
        {row.mark && <span className="block">{t(`flow.ranges.mark.${row.mark}`)}</span>}
        {row.value === sweep.now && <span className="block">{t("flow.ranges.now")}</span>}
        {done && (
          <span className="block text-muted-foreground">
            {t("flow.ranges.cell", {
              failed: done.failed,
              changed: done.changed,
            })}
          </span>
        )}
      </th>
      {images.map((name) => {
        const src = sweep.tiles ? tileUrl(sweep.tiles, row.value, name) : null;
        return (
          <td key={name} className="align-top">
            {src ? (
              <button
                type="button"
                title={t("flow.big.open")}
                onClick={() => onPicture({ value: row.value, image: name })}
                className="block cursor-zoom-in"
              >
                <ZoomBox>
                  <img
                    src={src}
                    alt={t("flow.ranges.alt", { image: name, value: row.value })}
                    loading="lazy"
                    className={`block w-40 rounded-sm border-2 ${
                      moved.has(name) ? "border-failed" : "border-transparent"
                    }`}
                  />
                </ZoomBox>
              </button>
            ) : (
              <span className="text-tiny text-muted-foreground">{t("flow.ranges.noPicture")}</span>
            )}
          </td>
        );
      })}
    </tr>
  );
}
