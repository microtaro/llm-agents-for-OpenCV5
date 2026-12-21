import { useExampleText } from "@/i18n/exampleText";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { flowPictureUrl, imageUrl, thumbnailUrl } from "@/api/client";
import { PictureZoom } from "@/components/PictureZoom";
import { useMagnification, ZoomGroup } from "@/components/ZoomBox";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import type { useStudyPictures } from "@/lib/viewState";
import { OutputThumbnail, previewScale } from "./OutputThumbnail";
import {
  measurementLabel,
  outputValueLabel,
  resultFile,
  type Box,
  type Outcome,
  type Saved,
} from "./outcomes";
import { parameterLabel } from "./flowRanges";
import {
  differenceCaption,
  parameterPath,
  trialSetting,
  trialValue,
  type Decision,
  type Evidence,
  type Example,
  type PixelChanges,
} from "./review";

export type OpenRecord = (id: string, before?: string, image?: string, output?: string) => void;

function Frame({ box, guide = false }: { box: Box; guide?: boolean }) {
  const { scale } = useMagnification();
  const [x, y, w, h] = box;
  return (
    <g fill="none" data-review-guide={guide || undefined}>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        stroke="#111"
        vectorEffect="non-scaling-stroke"
        strokeWidth={3.5 / scale}
      />
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        stroke={guide ? "#ffe143" : "#6affcf"}
        vectorEffect="non-scaling-stroke"
        strokeWidth={1.8 / scale}
      />
    </g>
  );
}

function PixelOverlay({ changes }: { changes: PixelChanges }) {
  return (
    <g shapeRendering="crispEdges" data-review-delta="">
      {(["added", "lost"] as const).map((kind) => (
        <path
          key={kind}
          className={`review-${kind}`}
          d={changes[kind].map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}
        />
      ))}
    </g>
  );
}

function nativeUrl(
  dataset: string,
  s?: Saved | null,
  run?: string | null,
  image?: string,
  output?: string,
) {
  if (
    !s?.sha256 ||
    s.ext !== "png" ||
    s.preview ||
    s.signed ||
    (s.color_space && !["bgr", "bgra"].includes(s.color_space))
  )
    return;

  if (run && image && output) return resultFile(dataset, run, image, output, 0);
  return flowPictureUrl(dataset, { sha256: s.sha256, ext: s.ext });
}

type Location = { box: Box; focus?: Box; number?: number };

function LocationMarks({ regions, w, h }: { regions: Location[]; w: number; h: number }) {
  const { scale, large } = useMagnification();
  const size = Math.max(w, h) / 22;
  const radius = (large ? size / 3 : size) / scale;
  const boxes = regions.map((r) => r.focus ?? r.box);
  return boxes.map((box, i) => {
    const number = regions[i].number ?? i + 1;
    const [x, y, bw, bh] = box;
    const other = boxes[1 - i];
    const center = x + bw / 2;

    const left = other && center < other[0] + other[2] / 2;
    const edge = radius * 2.75;
    const onLeft = x > edge && (left || x + bw + edge > w);
    const cap = (n: number, max: number) => Math.min(max - radius, Math.max(radius, n));
    const cx = cap(onLeft ? x - radius * 1.7 : x + bw + radius * 1.7, w);
    const mid = y + bh / 2;
    const close =
      other &&
      Math.abs(other[1] + other[3] / 2 - mid) < radius * 2.5 &&
      Math.abs(other[0] + other[2] / 2 - center) < radius * 3;
    const cy = cap(mid + (close ? (i ? 1 : -1) * radius * 1.6 : 0), h);
    return (
      <g key={i} data-review-location={number}>
        <line
          x1={onLeft ? x : x + bw}
          y1={mid}
          x2={cx}
          y2={cy}
          stroke="#ffe143"
          strokeWidth={1.4 / scale}
          vectorEffect="non-scaling-stroke"
        />
        <Frame box={box} guide />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="white"
          stroke="#142628"
          strokeWidth={radius / 10}
        />
        <text
          x={cx}
          y={cy + radius * 0.47}
          fontSize={radius * (number < 10 ? 1.4 : 1.08)}
          textAnchor="middle"
          fontWeight={700}
          fill="#142628"
        >
          {number}
        </text>
      </g>
    );
  });
}

export function Locator({
  data,
  dataset,
  marked,
}: {
  data: Evidence;
  dataset: string;
  marked: boolean;
}) {
  const word = useExampleText();
  const { size, source, regions, image } = data;
  const ref = data.examples.find((c) => c.value === data.reference);
  const picture =
    source && image
      ? imageUrl(image)
      : nativeUrl(dataset, ref?.saved, ref?.run, image, data.output);
  if (!size || !picture || !regions?.length) return null;
  const [w, h] = size;
  const output = source ? t("review.input") : data.output && word(data.output);
  return (
    <div className="review-location">
      <div className="mb-1 flex justify-between gap-2 text-small">
        <b>{t("review.locations")}</b>
        <span className="text-muted-foreground">{output}</span>
      </div>
      <PictureZoom
        key={picture}
        title={[t("review.locations"), output, data.name].filter(Boolean).join(" · ")}
      >
        <svg
          role="img"
          aria-label={t("review.locations")}
          viewBox={`0 0 ${w} ${h}`}
          className="review-photo"
        >
          <image href={picture} width={w} height={h} />
          {marked && <LocationMarks regions={regions} w={w} h={h} />}
        </svg>
      </PictureZoom>
    </div>
  );
}

export function boxLabel(s: Saved) {
  const b = s.marks?.length === 1 && s.marks[0].xywh;
  return b ? t("review.rect", { x: b[0], y: b[1], w: b[2], h: b[3] }) : undefined;
}

function Crop({ box, children }: { box?: Box; children: ReactNode }) {
  const id = useId();
  if (!box) return children;
  return (
    <>
      <clipPath id={id}>
        <rect x={box[0]} y={box[1]} width={box[2]} height={box[3]} />
      </clipPath>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  );
}

function PhotoLayer({
  src,
  small,
  width,
  height,
  pixels,
}: {
  src: string;
  small?: string;
  width: number;
  height: number;
  pixels: boolean;
}) {
  const { scale, large } = useMagnification();
  return (
    <image
      href={!large && scale === 1 && small ? small : src}
      width={width}
      height={height}
      style={pixels ? { imageRendering: "pixelated" } : undefined}
    />
  );
}

export function ReviewPicture({
  saved,
  run,
  output,
  dataset,
  image,
  scale,
  box,
  hint,
  changes,
  alt,
  regions,
  record,
  tile,
}: {
  saved: Saved;
  run?: string | null;
  output?: string;
  dataset: string;
  image: { image_id: string; width: number; height: number };
  scale: ReturnType<typeof previewScale>;
  box?: Box;
  hint?: Box;
  changes?: PixelChanges;
  alt: string;
  regions?: Location[];
  record?: () => void;
  tile?: boolean;
}) {
  const marks = saved.marks;
  const camera = marks && (!saved.frame || saved.frame === "camera") && marks.every((m) => m.xywh);
  const src = camera
    ? imageUrl(image.image_id)
    : nativeUrl(dataset, saved, run, image.image_id, output);
  const width = camera ? image.width : saved.shape?.[1];
  const height = camera ? image.height : saved.shape?.[0];
  if (src && width && height) {
    const viewport = box ?? [0, 0, width, height];
    const small =
      tile && !box && Math.max(width, height) > 512
        ? camera
          ? thumbnailUrl(image.image_id, 512)
          : saved.sha256 && saved.ext
            ? flowPictureUrl(dataset, { sha256: saved.sha256, ext: saved.ext }, 512) +
              (saved.mask ? "&binary_thumbnail=true" : "")
            : undefined
        : undefined;
    return (
      <PictureZoom title={alt} record={record}>
        <svg className="review-photo" viewBox={viewport.join(" ")} role="img" aria-label={alt}>
          <Crop box={box}>
            <PhotoLayer {...{ src, small, width, height }} pixels={!camera && !!box} />
            {camera && marks.map((m, i) => m.xywh && <Frame key={i} box={m.xywh} />)}
            {changes && <PixelOverlay changes={changes} />}
            {hint && <Frame box={hint} guide />}
            {regions && <LocationMarks regions={regions} w={width} h={height} />}
          </Crop>
        </svg>
      </PictureZoom>
    );
  }
  if (saved.preview || saved.marks || saved.shape || saved.items?.length)
    return (
      <PictureZoom title={alt} record={record}>
        {(large) => (
          <span className="review-thumbnail" role="img" aria-label={alt}>
            <OutputThumbnail
              datasetId={dataset}
              image={image}
              scale={scale}
              saved={saved}
              large={large}
            />
          </span>
        )}
      </PictureZoom>
    );
  return (
    <div className="review-number">
      {outputValueLabel(saved)}
      {record && (
        <div className="text-small">
          <button type="button" className="review-link" onClick={record}>
            {t("review.record")} ›
          </button>
        </div>
      )}
    </div>
  );
}

function exampleLabel(example: Example, decision: Decision, data: Evidence) {
  const value = example.value;
  if (value === decision.ai) return t("study.ai");
  if (value === decision.param?.value) return t("study.saved");
  if (value === decision.series.now) return t("review.base");
  if (value === data.reference) return t("review.reference");
  return t(value < (data.reference ?? 0) ? "review.lower" : "review.higher");
}

export function ReviewExamples({
  dataset,
  data,
  decision,
  display,
  open,
}: {
  dataset: string;
  data: Evidence;
  decision: Decision;
  display: ReturnType<typeof useStudyPictures>;
  open: OpenRecord;
}) {
  const word = useExampleText();
  const { all, setAll, marked, setMarked, tint, setTint } = display;
  const controls = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const body = controls.current?.closest<HTMLElement>("[data-history-content]");
    if (!body) return;
    const release = () => body.style.removeProperty("min-height");
    let width = body.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== body.clientWidth) release();
      width = body.clientWidth;
    });
    observer.observe(body);
    window.addEventListener("resize", release);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", release);
      release();
    };
  }, [data.image, data.output]);
  const show = (whole: boolean) => {
    if (whole === all) return;

    const body = controls.current?.closest<HTMLElement>("[data-history-content]");
    if (body)
      body.style.minHeight =
        Math.ceil(window.innerHeight - body.getBoundingClientRect().top) + "px";
    setAll(whole);
  };
  const { examples, regions, reference } = data;
  const values = examples.map((c) => c.saved ?? undefined);
  const scale = previewScale(values);
  if (!data.image || !data.input_size || !examples.length)
    return <p className="px-3 py-4 text-muted-foreground">{t("review.noRuns")}</p>;
  const image = { image_id: data.image, width: data.input_size[0], height: data.input_size[1] };
  const rows = !all && regions?.length ? regions : [undefined];
  const cols = { gridTemplateColumns: `repeat(${examples.length},minmax(0,1fr))` };
  const path = parameterPath(decision.series);
  const anchorIndex = examples.findIndex((e) => e.value === reference);
  const anchor = examples[anchorIndex]?.run;
  const canTint =
    !all &&
    regions?.every((r) => r.changes || !r.pixels?.some(Boolean)) &&
    regions.some((r) => r.changes);
  const s = decision.series;
  const name = s.at.startsWith("input:") ? parameterLabel(s) : s.arg.replace(/\.(\d+)$/, "[$1]");
  return (
    <>
      <div className="review-controls" ref={controls}>
        {examples.length === 1 && !data.missing?.length && examples[0].same.length > 1 ? (
          <span>{t("review.one", { n: examples[0].same.length })}</span>
        ) : (
          <span>
            {t("review.representatives", {
              n: examples.length,
              total: decision.series.values.length,
            })}
          </span>
        )}
        {!!regions?.length && (
          <div className="review-display">
            {canTint && (
              <label>
                <input type="checkbox" checked={tint} onChange={(e) => setTint(e.target.checked)} />
                {t("review.tint")}
                {tint && (
                  <>
                    <span className="review-added">{t("review.moreWhite")}</span>
                    <span className="review-lost">{t("review.lessWhite")}</span>
                  </>
                )}
              </label>
            )}
            <label className={all || data.pixels != null ? "" : "invisible"}>
              <input
                type="checkbox"
                checked={marked}
                onChange={(e) => setMarked(e.target.checked)}
              />
              {t("review.guides")}
            </label>
            <div className="review-modes">
              <button type="button" aria-pressed={!all} onClick={() => show(false)}>
                {t("review.zoom")}
              </button>
              <button type="button" aria-pressed={all} onClick={() => show(true)}>
                {t("review.whole")}
              </button>
            </div>
          </div>
        )}
      </div>
      <div
        className="review-board"
        data-review-examples={examples.length}
        data-whole={all || !regions?.length}
      >
        <div className="review-columns" style={cols}>
          {examples.map((c) => (
            <div
              key={c.value}
              className="review-heading"
              data-center={reference === c.value}
              title={
                s.at +
                " · " +
                (s.step?.call ?? "") +
                " · " +
                s.arg.split(".")[0] +
                " = " +
                trialSetting(s, c.value)
              }
            >
              <span>{name} = </span>
              <b>{trialValue(s, c.value)}</b> <span>{exampleLabel(c, decision, data)}</span>
            </div>
          ))}
        </div>
        {rows.map((region, i) => (
          <ZoomGroup key={JSON.stringify([data.image, data.output, reference, region?.box])}>
            {region && (
              <div className="review-area">
                <b className="review-badge">{i + 1}</b>
                {region.goal ? (
                  <>
                    <strong>{region.label}</strong>
                    <span className="review-goal">
                      {t("review.goal")}　{region.goal}
                    </span>
                  </>
                ) : region.pixels ? (
                  t(region.inspected ? "review.observed" : "review.area", {
                    x: region.box[0],
                    y: region.box[1],
                  })
                ) : (
                  t("review.overlay")
                )}
                {region.pixels && (
                  <span className="ml-auto">
                    {t("review.difference", {
                      n: reference == null ? "" : trialValue(s, reference),
                    })}
                  </span>
                )}
              </div>
            )}
            <div className="review-columns" style={cols}>
              {examples.map((c, j) => {
                const s = c.saved;
                const finding = region?.captions?.[j];
                const alt = [
                  region && t("review.location", { n: i + 1 }),
                  region?.label,
                  finding,
                  data.output && word(data.output),
                  path + " = " + trialValue(decision.series, c.value),
                  data.name,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const run = c.run;
                const caption =
                  s &&
                  (region?.pixels
                    ? differenceCaption(region, j, anchorIndex)
                    : (boxLabel(s) ?? outputValueLabel(s)));
                return (
                  <div key={c.value} className="review-cell" data-center={c.value === reference}>
                    {s ? (
                      <ReviewPicture
                        {...{ saved: s, dataset, image, scale, alt }}
                        run={run}
                        output={data.output}
                        box={region?.box}
                        hint={marked ? region?.focus : undefined}
                        changes={canTint && tint ? region?.changes?.[j] : undefined}
                        regions={marked && all ? regions : undefined}
                        record={
                          run
                            ? () =>
                                open(
                                  run,
                                  run === anchor ? "" : (anchor ?? ""),
                                  data.image,
                                  data.output,
                                )
                            : undefined
                        }
                      />
                    ) : (
                      <p className="p-3 text-failed">
                        {t(c.failed ? "grid.failed" : "review.missing")}
                      </p>
                    )}
                    {caption && (region || s?.shape || s?.marks || s?.preview || s?.items) && (
                      <div className="review-caption">
                        {finding && <strong>{finding}</strong>}
                        <span>{caption}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </ZoomGroup>
        ))}
        {data.readings?.map((row) => (
          <div key={row.output} className="mt-2 text-small">
            <div className="text-muted-foreground">{word(row.output)}</div>
            <div className="review-columns" style={cols}>
              {row.values.map((value, i) => (
                <strong className="text-center" key={examples[i].value}>
                  {outputValueLabel({ value })}
                </strong>
              ))}
            </div>
          </div>
        ))}
      </div>
      {!!data.outside && !all && (
        <div className="mt-1 text-small text-muted-foreground">
          {t("review.outside", { n: data.outside.toLocaleString() })}
        </div>
      )}
      {!!data.missing?.length && (
        <div className="mt-1 text-small text-processing-ink">
          {t("review.missingValues", { values: data.missing.join(", ") })}
        </div>
      )}
      {data.reason && data.reason !== "not_raster" && (
        <div className="mt-1 text-small text-processing-ink">{t(`diff.reason.${data.reason}`)}</div>
      )}
    </>
  );
}

export function LatestOutput({
  dataset,
  run,
  images,
  open,
  initial,
  initialOutput,
  select,
}: {
  dataset: string;
  run: string;
  images: { image_id: string; name: string; width: number; height: number }[];
  open: OpenRecord;
  initial?: string | null;
  initialOutput?: string;
  select: (image: string, output: string) => void;
}) {
  const image = images.find((i) => i.image_id === initial) ?? images[0];
  const word = useExampleText();
  const read = useApi<Outcome>(
    image
      ? `/v1/datasets/${dataset}/flow/outcomes/${run}?image=${encodeURIComponent(image.image_id)}`
      : null,
  );
  if (!image) return null;
  const row = read.previous
    ? undefined
    : read.data?.results.find((r) => r.image_id === image.image_id);
  const outputs = Object.keys(row?.outputs ?? {});
  const output = initialOutput && outputs.includes(initialOutput) ? initialOutput : outputs[0];
  const saved = row?.outputs[output];
  return (
    <div className="rounded-lg border border-line bg-sheet p-3" data-review-latest>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {images.length > 1 ? (
          <select
            className="review-select"
            aria-label={t("diff.input")}
            value={image.image_id}
            onChange={(e) => select(e.target.value, output ?? "")}
          >
            {images.map((i) => (
              <option key={i.image_id} value={i.image_id}>
                {i.name}
              </option>
            ))}
          </select>
        ) : (
          <span>{image.name}</span>
        )}
        {outputs.map((o) => {
          const item = row?.outputs[o];
          const v = item?.value;
          const concise =
            typeof v === "boolean" ||
            typeof v === "number" ||
            (typeof v === "string" && v.length <= 32);
          return (
            <button
              type="button"
              key={o}
              aria-pressed={o === output}
              className="review-tag"
              onClick={() => select(image.image_id, o)}
            >
              {word(o)}
              {concise && <b className="ml-2">{outputValueLabel(item)}</b>}
            </button>
          );
        })}
        <button
          type="button"
          className="review-link ml-auto"
          onClick={() => open(run, "", image.image_id, output)}
        >
          {t("review.record")} ›
        </button>
      </div>
      {saved ? (
        <div key={image.image_id + output} className="review-latest text-center">
          <ReviewPicture
            saved={saved}
            dataset={dataset}
            image={image}
            scale={previewScale([saved])}
            alt={word(output) + " · " + image.name}
          />
          {(saved.shape || saved.marks || saved.items || saved.preview) && (
            <span className="review-caption">
              {measurementLabel(saved, read.data?.value_specs?.[output]?.info) ??
                boxLabel(saved) ??
                outputValueLabel(saved)}
            </span>
          )}
        </div>
      ) : (
        <p role="status">
          {read.error?.message ??
            row?.refusal ??
            t(read.loading || read.previous ? "flow.loading" : "review.missing")}
        </p>
      )}
    </div>
  );
}
