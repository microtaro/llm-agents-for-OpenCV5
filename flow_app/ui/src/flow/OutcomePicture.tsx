import { useExampleText } from "@/i18n/exampleText";
import {
  type Pixel,
  outputPixel,
  pixelShape,
  sameFrame,
  PixelMark,
  PixelValue,
} from "./PixelValue";
import { colorQuery } from "./ChannelChoice";
import { SignedScale, signedQuery, sharedLimit } from "./SignedScale";
import { Refusal, refusalParts } from "./Refusal";
import { FlowImage } from "./FlowImage";
import { MarkedBoxes } from "./ReviewMark";
import { DataView } from "./DataView";
import { asMode, type DataPreview, type ViewMode } from "./preview";
import { VisualDelta, type visualChange } from "./VisualDelta";
import { useEffect, useRef, useState } from "react";
import { flowPictureUrl, imageUrl } from "@/api/client";
import type { DatasetImage } from "@/api/types";
import { zoomAt, type ZoomPan } from "@/lib/useZoomPan";
import { t } from "@/i18n";
import type { FlowLook } from "./flowData";
import { LookValue, type lookValue } from "./LookValue";
import {
  colors,
  fitsMask,
  resultFile,
  shapes,
  zoomRegion,
  type Box,
  type Result,
  type Saved,
} from "./outcomes";

function picture(datasetId: string, saved?: Saved, channel?: number) {
  if (!saved?.sha256 || !saved.ext || !["png", "npy"].includes(saved.ext)) return;
  return (
    flowPictureUrl(datasetId, { sha256: saved.sha256, ext: saved.ext }, 2048) +
    colorQuery(saved.color_space, channel)
  );
}

export interface Layer {
  run?: string;
  result?: Result;
  source?: boolean;
  step?: { look: FlowLook | null; item: ReturnType<typeof lookValue>; op: string; value?: string };
}

export function OutcomeFrame({
  layer,
  image,
  datasetId,
  name,
  samples,
  item,
  palette,
  overlay,
  view,
  other,
  compact,
  limit,
  channel,
}: {
  channel?: number;
  limit?: number;
  compact?: boolean;
  view?: ViewMode;
  other?: DataPreview;
  overlay: boolean;
  palette: Record<string, string>;
  layer: Layer;
  image: DatasetImage;
  datasetId: string;
  name?: string;
  samples: boolean;
  item: number;
}) {
  const word = useExampleText();
  const { result, step, source } = layer;
  const output = name ? result?.outputs[name] : undefined;
  const saved = output?.items ? output.items[item] : output;
  const cover = overlay && fitsMask(saved, image);
  const maskTile =
    compact && saved?.mask && saved.sha256 && saved.ext
      ? flowPictureUrl(datasetId, { sha256: saved.sha256, ext: saved.ext }, 480) +
        "&binary_thumbnail=true"
      : undefined;
  const signed =
    saved?.signed && saved.sha256 && saved.ext
      ? flowPictureUrl(datasetId, { sha256: saved.sha256, ext: saved.ext }, compact ? 700 : 2048) +
        signedQuery(limit ?? sharedLimit([saved]))
      : undefined;
  const photo =
    signed ??
    maskTile ??
    (saved?.mask && layer.run && name
      ? resultFile(datasetId, layer.run, image.image_id, name, item, cover ? "overlay" : "binary")
      : output?.marks
        ? undefined
        : picture(datasetId, saved, channel));
  const src = photo ?? imageUrl(image.image_id);
  if (step)
    return (
      <LookValue
        channel={channel}
        limit={limit}
        mode={view}
        other={other}
        look={step.look}
        image={image}
        item={step.item}
        large
        missing={step.value ?? t("out.noStep")}
      />
    );
  const error = source
    ? null
    : !result
      ? t("out.noRun")
      : (result.refusal && refusalParts(result.refusal).reason) ||
        (output?.items && !saved ? t("out.emptyPicture") : null) ||
        (name && !output ? t("out.noOutput") : null);
  if (error) {
    return (
      <div className="grid h-full place-items-center overflow-auto px-3 text-center text-body break-all text-slate-200">
        {error}
      </div>
    );
  }
  const preview = asMode(saved?.preview, view);
  if (preview && !source)
    return <DataView image={image} large={!compact} preview={preview} other={other} />;
  if (photo && cover)
    return (
      <div className="relative size-full">
        <FlowImage
          src={imageUrl(image.image_id)}
          alt={image.name}
          className="absolute inset-0 size-full object-contain"
          draggable={false}
        />
        <FlowImage
          src={photo}
          alt={name && word(name)}
          draggable={false}
          style={{ imageRendering: "pixelated" }}
          className="absolute inset-0 size-full object-contain"
        />
      </div>
    );
  if (photo)
    return (
      <FlowImage
        key={src}
        title={maskTile ? t("out.maskThumb") : undefined}
        style={
          maskTile
            ? { filter: "brightness(2)" }
            : saved?.mask
              ? { imageRendering: "pixelated" }
              : undefined
        }
        draggable={false}
        src={src}
        alt={name ? word(name) : image.name}
        className="block size-full object-contain"
      />
    );
  const marks = source ? [] : shapes(result, name);
  return (
    <svg
      viewBox={`0 0 ${image.width} ${image.height}`}
      className="block size-full"
      role="img"
      aria-label={image.name}
    >
      <image href={src} width={image.width} height={image.height} />
      {marks.map((mark, i) => {
        const attrs = {
          fill: "none",
          stroke: palette[mark.name] ?? colors[mark.index % colors.length],
          strokeWidth: 2,
          vectorEffect: "non-scaling-stroke",
        };
        return (
          <g key={i} style={{ filter: "drop-shadow(0 0 1.25px #091326)" }}>
            <title>{word(mark.name)}</title>
            {mark.box ? (
              <rect
                {...attrs}
                x={mark.box[0]}
                y={mark.box[1]}
                width={mark.box[2]}
                height={mark.box[3]}
              />
            ) : (
              <polygon {...attrs} points={mark.points} />
            )}
          </g>
        );
      })}
      {samples &&
        result?.samples?.map(({ box, found }, i) => (
          <rect
            key={i}
            x={box[0]}
            y={box[1]}
            width={box[2]}
            height={box[3]}
            stroke={found ? "white" : "#ff3c57"}
            fill="none"
            vectorEffect="non-scaling-stroke"
            strokeDasharray="5 3"
            strokeWidth={2}
          />
        ))}
    </svg>
  );
}

const start = { scale: 1, x: 0, y: 0 };
export function OutcomePicture({
  left,
  right,
  image,
  datasetId,
  name,
  samples,
  item,
  mode,
  labels,
  palette,
  change,
  overlay,
  view: choice,
  old,
  now,
  fieldLimit,
  fieldInfo,
  channel,
}: {
  channel?: number;
  fieldLimit?: number;
  fieldInfo?: string;
  old?: DataPreview;
  now?: DataPreview;
  view?: ViewMode;
  left: Layer;
  right: Layer;
  image: DatasetImage;
  datasetId: string;
  name?: string;
  samples: boolean;
  item: number;
  overlay: boolean;
  change?: ReturnType<typeof visualChange>;
  mode: "pair" | "wipe" | "single" | "delta";
  labels: [string, string];
  palette: Record<string, string>;
}) {
  const [view, setView] = useState<ZoomPan>(start);
  const [divide, setDivide] = useState(50);
  const pane = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const [pin, setPin] = useState<{ image: string; pixel: Pixel }>();
  const p = pin?.image === image.image_id ? pin.pixel : undefined;
  const frames = [left, right].map((l, i) =>
    mode !== "delta" && name && l.run && (i || mode !== "single")
      ? pixelShape(l.result?.outputs[name], item)
      : undefined,
  );
  const canSample = frames.some(Boolean);
  const spaces = [left, right].map((l) => {
    const saved = name ? l.result?.outputs[name] : undefined;
    return (saved?.items ? saved.items[item] : saved)?.color_space;
  });
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const frame = e.target instanceof Element ? e.target.closest("[data-viewport]") : null;
      if (!frame || (e.target instanceof Element && e.target.closest('[data-preview="values"]')))
        return;
      e.preventDefault();
      const rect = frame.getBoundingClientRect();
      setView((v) =>
        zoomAt(v, e.deltaY < 0 ? 1.22 : 1 / 1.22, e.clientX - rect.left, e.clientY - rect.top),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const both = mode === "pair";
  const limit =
    left.step || right.step
      ? sharedLimit([left.step?.item.signed, right.step?.item.signed])
      : fieldLimit;

  const scalar = [left, right].some((layer) => layer.step?.item.scalar);
  const focus = name
    ? [right, ...(mode === "single" ? [] : [left])]
        .map((l) => l.result?.outputs[name])
        .find((o) => o?.mask?.foreground)
    : undefined;
  const onZoom = (shape: number[], bounds: Box) => {
    const frame = pane.current?.querySelector<HTMLElement>("[data-viewport]");
    if (frame) setView(zoomRegion(frame.clientWidth, frame.clientHeight, shape, bounds));
  };
  const focusRegion = () => {
    if (focus?.mask && focus.shape) onZoom(focus.shape, focus.mask.bounds);
  };
  const transform = `translate(${view.x}px,${view.y}px) scale(${view.scale})`;
  const part = (side: 0 | 1) => {
    const layer = side ? right : left;
    const refusal = !layer.source && !layer.step && layer.result?.refusal;
    const frameClass = both ? "relative min-w-0 flex-1" : "absolute inset-0";
    const clipPath = mode === "wipe" && side === 1 ? "inset(0 0 0 " + divide + "%)" : undefined;

    if (refusal) {
      return (
        <div
          key={side}
          className={`grid place-items-center overflow-auto bg-[#151e2e] px-4 pt-12 pb-4 text-center select-text ${frameClass}`}
          style={{ clipPath }}
        >
          <div className="min-w-0 max-w-full">
            <Refusal key={image.image_id} text={refusal} picture />
          </div>
        </div>
      );
    }
    return (
      <div
        data-viewport
        key={side}
        className={`overflow-hidden bg-[#151e2e] ${frameClass}`}
        style={{
          clipPath,
          cursor: view.scale > 1 ? "move" : "zoom-in",
        }}
        title={frames[side] ? t("pixel.hint") : undefined}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          origin.current = pointer.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!pointer.current || !e.buttons || view.scale === 1) return;
          const dx = e.clientX - pointer.current.x,
            dy = e.clientY - pointer.current.y;
          pointer.current = { x: e.clientX, y: e.clientY };
          setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
        }}
        onPointerUp={(e) => {
          const from = origin.current;
          pointer.current = origin.current = null;
          if (!from || e.button !== 0 || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 3)
            return;
          const frame = frames[side];
          const rect = e.currentTarget.querySelector("[data-zoom-frame]")?.getBoundingClientRect();
          const pixel = frame && rect ? outputPixel(rect, frame, e.clientX, e.clientY) : undefined;
          setPin(pixel ? { image: image.image_id, pixel } : undefined);
        }}
        onPointerCancel={() => {
          pointer.current = origin.current = null;
        }}
        onDoubleClick={() => {
          setView(start);
          setPin(undefined);
        }}
      >
        {mode === "delta" && change ? (
          <>
            <VisualDelta
              {...{ change, image, transform, overlay, onZoom }}
              zoomed={view.scale > 1}
            />
            {change.kind === "pixels" && name && (
              <div
                className="pointer-events-none absolute inset-0 origin-top-left"
                style={{ transform }}
              >
                <MarkedBoxes
                  shape={pixelShape(right.result?.outputs[name], item)}
                  scale={view.scale}
                />
              </div>
            )}
          </>
        ) : (
          <div
            data-zoom-frame
            className="pointer-events-none absolute inset-0 origin-top-left"
            style={{ transform }}
          >
            <OutcomeFrame
              limit={limit}
              channel={channel}
              view={choice}
              other={mode === "single" ? undefined : side ? old : now}
              layer={layer}
              {...{ image, datasetId, name, samples, item, palette, overlay }}
            />
            <MarkedBoxes shape={frames[side]} scale={view.scale} />
            {p && sameFrame(p, frames[side]) && <PixelMark pixel={p} scale={view.scale} />}
          </div>
        )}
      </div>
    );
  };
  return (
    <div
      ref={pane}
      className={`relative flex flex-1 touch-none gap-0.5 overflow-hidden rounded-lg bg-slate-600 select-none ${scalar ? "min-h-72 max-[760px]:min-h-96" : "min-h-48"}`}
    >
      {(both || mode === "wipe") && part(0)}
      {part(1)}
      {mode !== "delta" &&
        labels.map((label, i) =>
          mode === "single" && !i ? null : (
            <span
              key={i}
              className={`absolute top-2 ${i ? "right-2" : "left-2"} pointer-events-none max-w-[45%] truncate rounded bg-slate-950/85 px-2.5 py-1 text-small font-semibold text-white tabular-nums`}
            >
              {label}
            </span>
          ),
        )}
      {p && name && canSample && (
        <div
          className={
            "absolute inset-x-2 flex justify-center " + (mode === "wipe" ? "bottom-10" : "bottom-2")
          }
        >
          <PixelValue
            channel={channel}
            spaces={spaces}
            point={p}
            dataset={datasetId}
            image={image.image_id}
            output={name}
            item={item}
            first={sameFrame(p, frames[0]) ? left.run : undefined}
            last={sameFrame(p, frames[1]) ? right.run : undefined}
            onHide={() => setPin(undefined)}
          />
        </div>
      )}
      {!p && limit && mode !== "delta" && (
        <div
          className={
            "absolute left-1/2 -translate-x-1/2 rounded bg-slate-950/90 px-2 py-1 text-white " +
            (mode === "wipe" ? "bottom-10" : "bottom-2")
          }
        >
          <SignedScale limit={limit} info={fieldInfo} />
        </div>
      )}
      {mode === "wipe" && (
        <>
          <div
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
            style={{ left: divide + "%" }}
          />
          <input
            type="range"
            min={0}
            max={100}
            value={divide}
            onChange={(e) => setDivide(Number(e.target.value))}
            aria-label={t("out.divider")}
            className="absolute inset-x-0 bottom-3 mx-auto w-full cursor-ew-resize accent-white"
          />
        </>
      )}
      {focus && mode !== "delta" && view.scale === 1 && (
        <button
          className="absolute top-2 left-1/2 -translate-x-1/2 rounded bg-slate-950/90 px-2 py-1 text-small text-white max-[600px]:top-11"
          type="button"
          onClick={focusRegion}
        >
          {t("out.focusMask")}
        </button>
      )}
      {view.scale > 1 && (
        <button
          type="button"
          className="absolute top-2 left-1/2 -translate-x-1/2 rounded bg-slate-950/90 px-2 py-1 text-small text-white"
          onClick={() => setView(start)}
        >
          {view.scale.toFixed(1)}× · {t("out.reset")}
        </button>
      )}
    </div>
  );
}
