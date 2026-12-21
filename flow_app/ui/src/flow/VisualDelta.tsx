import { DataView } from "./DataView";
import type { DataPreview } from "./preview";
import { useEffect, useState } from "react";
import type { DatasetImage } from "@/api/types";
import { imageUrl } from "@/api/client";
import { t } from "@/i18n";
import { matchMarks, shapes, type Box, type Result, type Saved } from "./outcomes";

const added = "#26e1f0",
  removed = "#ff9b42";
export type Change =
  | { kind: "plot"; now: DataPreview; old: DataPreview }
  | { kind: "marks"; before: Result; after: Result; name?: string }
  | { kind: "pixels"; url: string; body: string };

function hasPixels(value: Saved | undefined, index: number) {
  const v = value?.items ? value.items[index] : value;
  return v?.sha256 && (v.ext === "png" || v.ext === "npy") && !v.marks && !v.preview;
}
export function visualChange(
  base: string,
  before: string | undefined,
  after: string,
  left: Result | undefined,
  right: Result | undefined,
  name: string | undefined,
  item: number,
  trace: boolean,
  step?: string,
  otherRef?: string,
  channel?: number,
  space?: string,
): Change | undefined {
  if (!before || !left || !right || left.refusal || right.refusal || (trace && !step)) return;
  const entries = (r: Result) => Object.entries(r.outputs).filter(([k]) => !name || name === k);
  const geometry = (r: Result) =>
    entries(r).some(([, v]) => v.marks !== undefined && (!v.frame || v.frame === "camera"));
  if (!trace && geometry(left) && geometry(right))
    return { kind: "marks", before: left, after: right, name };
  if (
    !step &&
    (!name || !hasPixels(left.outputs[name], item) || !hasPixels(right.outputs[name], item))
  )
    return;
  return {
    kind: "pixels",
    url: base + "/outcomes/" + after + "/pixels",
    body: JSON.stringify({
      against: before,
      channel,
      space,
      image: right.image_id,
      item,
      ...(step ? { step, against_step: otherRef } : { output: name }),
    }),
  };
}

const keyStyle =
  "pointer-events-none absolute inset-x-0 bottom-2 mx-auto flex w-fit max-w-full flex-wrap justify-center gap-x-3 gap-y-0.5 rounded-md bg-slate-950/90 px-3 py-1.5 text-small font-semibold text-white tabular-nums";
const waiting = "grid size-full place-items-center px-4 text-center text-body text-white";

type Regions = { shape: [number, number]; bounds: Box; spots: Box[] };
type PixelProps = {
  image: DatasetImage;
  transform: string;
  overlay: boolean;
  zoomed: boolean;
  onZoom: (shape: number[], box: Box) => void;
};
function PixelChange({
  url,
  body,
  transform,
  image,
  overlay,
  zoomed,
  onZoom,
}: PixelProps & { url: string; body: string }) {
  const [data, setData] = useState<{
    src: string;
    plus: number | null;
    minus: number;
    changed: number;
    total: number;
    regions: Regions;
  }>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let src: string | undefined;
    async function load() {
      const response = await fetch(url, {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json", "X-Actor": "ui" },
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error(response.status === 422 ? t("out.deltaSize") : t("out.deltaFailed"));
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const count = (key: string) => Number(response.headers.get("X-" + key));
      src = URL.createObjectURL(blob);
      setData({
        src,
        regions: JSON.parse(response.headers.get("X-Regions")!),
        plus: response.headers.has("X-Added") ? count("Added") : null,
        minus: count("Removed"),
        changed: count("Changed"),
        total: count("Pixels"),
      });
    }
    load().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [url, body]);
  if (!data) return <div className={waiting}>{error || t("flow.loading")}</div>;
  const percent = Number(((100 * data.changed) / data.total).toPrecision(3));
  const { shape, bounds, spots } = data.regions;
  const [h, w] = shape;
  const ring = Math.min(w, h) * 0.027;
  const marks = spots.filter((b) => Math.max(b[2], b[3]) < ring * 2);
  return (
    <>
      <div className="pointer-events-none absolute inset-0 origin-top-left" style={{ transform }}>
        {overlay && (
          <img
            className="absolute inset-0 size-full object-contain"
            src={imageUrl(image.image_id)}
            alt={image.name}
            draggable={false}
          />
        )}
        <img
          src={data.src}
          alt={t("out.delta")}
          className="absolute inset-0 size-full object-contain"
          style={{ imageRendering: "pixelated" }}
          draggable={false}
        />
        {!zoomed && !!marks.length && (
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="absolute inset-0 size-full"
            aria-label={t("out.sparseHint")}
          >
            {marks.map(([x, y, bw, bh], i) => (
              <circle
                key={i}
                cx={x + bw / 2}
                cy={y + bh / 2}
                r={ring + Math.max(bw, bh) / 2}
                stroke="#fff"
                fill="transparent"
                strokeDasharray="4 3"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
                style={{ filter: "drop-shadow(0 0 1px #001)" }}
                className="pointer-events-auto cursor-zoom-in"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onZoom(shape, marks[i])}
              >
                <title>{t("out.spot", { n: i + 1 })}</title>
              </circle>
            ))}
          </svg>
        )}
      </div>
      {!zoomed &&
        !!data.changed &&
        ((bounds[2] < w * 0.7 && bounds[3] < h * 0.7) || !!marks.length) && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() =>
              onZoom(
                shape,
                (bounds[2] >= w * 0.75 || bounds[3] >= h * 0.75) && marks.length
                  ? marks[0]
                  : bounds,
              )
            }
            className="absolute top-2 left-1/2 -translate-x-1/2 rounded bg-slate-950/90 px-2.5 py-1.5 text-small text-white"
          >
            {t("out.focusDelta")}
          </button>
        )}
      <div className={keyStyle}>
        <span style={{ color: data.plus === null ? added : undefined }}>
          {t("out.deltaPixels", { n: data.changed.toLocaleString(), percent })}
        </span>
        {data.plus !== null && (
          <>
            <span style={{ color: removed }}>
              {t("out.deltaMinus", { n: data.minus.toLocaleString() })}
            </span>
            <span style={{ color: added }}>
              {t("out.deltaPlus", { n: data.plus.toLocaleString() })}
            </span>
          </>
        )}
      </div>
    </>
  );
}

export function VisualDelta({
  change,
  image,
  transform,
  overlay,
  zoomed,
  onZoom,
}: PixelProps & { change: Change }) {
  if (change.kind === "plot")
    return (
      <div className="absolute inset-0 origin-top-left" style={{ transform }}>
        <DataView preview={change.now} other={change.old} image={image} large compare />
      </div>
    );
  if (change.kind === "pixels") {
    const body = overlay
      ? JSON.stringify({ ...JSON.parse(change.body), overlay: true })
      : change.body;
    return (
      <PixelChange
        key={change.url + body}
        url={change.url}
        {...{ body, image, overlay, transform, zoomed, onZoom }}
      />
    );
  }
  const { before, after, name } = change;
  const groups = matchMarks(shapes(before, name), shapes(after, name));
  const truncated = [before, after].some((row) =>
    Object.entries(row.outputs).some(
      ([k, v]) => (!name || k === name) && v.marks && (v.objects ?? 0) > v.marks.length,
    ),
  );
  return (
    <>
      <svg
        role="img"
        aria-label={t("out.delta")}
        className="pointer-events-none size-full origin-top-left"
        viewBox={`0 0 ${image.width} ${image.height}`}
        style={{ transform }}
      >
        <image href={imageUrl(image.image_id)} width={image.width} height={image.height} />
        <rect width="100%" height="100%" fill="#08152a" opacity=".4" />
        {(["same", "added", "removed"] as const).map((group) => (
          <g
            key={group}
            fill="none"
            stroke={group === "same" ? "white" : group === "added" ? added : removed}
            opacity={group === "same" ? 0.45 : 1}
            strokeWidth={group === "same" ? 1.3 : 2.5}
            style={{ filter: "drop-shadow(0 0 1px #091326)" }}
            strokeDasharray={group === "removed" ? "6 4" : undefined}
          >
            {groups[group].map(({ box, points }, i) =>
              box ? (
                <rect
                  key={i}
                  x={box[0]}
                  y={box[1]}
                  width={box[2]}
                  height={box[3]}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <polygon key={i} points={points} vectorEffect="non-scaling-stroke" />
              ),
            )}
          </g>
        ))}
      </svg>
      <div className={keyStyle}>
        <span style={{ color: removed }}>{t("out.deltaOld", { n: groups.removed.length })}</span>
        <span style={{ color: added }}>{t("out.deltaNew", { n: groups.added.length })}</span>
        <span>{t("out.deltaSame", { n: groups.same.length })}</span>
        {truncated && <span>{t("out.deltaPart")}</span>}
      </div>
    </>
  );
}
