import { componentName } from "./ChannelChoice";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import type { Saved } from "./outcomes";
import { X } from "lucide-react";

export type Pixel = { x: number; y: number; width: number; height: number };
type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;

export function outputPixel(
  rect: Rect,
  shape: number[],
  clientX: number,
  clientY: number,
): Pixel | undefined {
  const [height, width] = shape;
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!(scale > 0)) return;
  const x = Math.floor((clientX - rect.left - (rect.width - width * scale) / 2) / scale);
  const y = Math.floor((clientY - rect.top - (rect.height - height * scale) / 2) / scale);
  return x >= 0 && x < width && y >= 0 && y < height ? { x, y, width, height } : undefined;
}
export function pixelShape(out?: Saved, item = 0) {
  const v = out?.items ? out.items[item] : out;
  if (!v?.sha256 || v.marks || v.preview || !v.shape || v.shape.length < 2) return;
  if (!["png", "npy"].includes(v.ext ?? "")) return;
  return v.shape;
}
export function sameFrame(p: Pixel, shape?: number[]) {
  return p.height === shape?.[0] && p.width === shape[1];
}

export function PixelMark({ pixel: p, scale }: { pixel: Pixel; scale: number }) {
  const x = p.x + 0.5,
    y = p.y + 0.5;
  const r = (Math.max(p.width, p.height) * 0.017) / scale;
  return (
    <svg aria-hidden className="absolute inset-0 size-full" viewBox={`0 0 ${p.width} ${p.height}`}>
      <g transform={`translate(${x} ${y})`} fill="none">
        <circle r={r} stroke="#0b152a" strokeWidth={4 / scale} vectorEffect="non-scaling-stroke" />
        <circle r={r} stroke="#ffdd66" strokeWidth={2 / scale} vectorEffect="non-scaling-stroke" />
        <rect
          x={-0.5}
          y={-0.5}
          width={1}
          height={1}
          stroke="white"
          strokeWidth={1 / scale}
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
}

function SampleValue({ path, space, channel }: { path: string; space?: string; channel?: number }) {
  const { data, previous, error } = useApi<{ dtype: string; values: string[] }>(path);
  if (error) return <span title={error.message}>{t("pixel.failed")}</span>;
  if (!data || previous) return <>…</>;
  if (channel !== undefined && data.values[channel] !== undefined)
    return (
      <b title={data.dtype}>
        {componentName(space, channel)} {data.values[channel]}
      </b>
    );
  const channels = space ? space.toUpperCase() + " " : "";
  return (
    <b title={data.dtype}>
      {channels}
      {data.values.join(", ")}
    </b>
  );
}

export function PixelValue({
  point,
  spaces,
  channel,
  first,
  last,
  dataset,
  image,
  output,
  item,
  onHide,
}: {
  spaces: (string | undefined)[];
  channel?: number;
  point: Pixel;
  first?: string;
  last?: string;
  dataset: string;
  image: string;
  output: string;
  item: number;
  onHide: () => void;
}) {
  const params = new URLSearchParams({
    x: String(point.x),
    y: String(point.y),
    image,
    output,
    item: String(item),
  });
  const path = (run: string) =>
    "/v1/datasets/" + dataset + "/flow/outcomes/" + encodeURIComponent(run) + "/pixel?" + params;
  return (
    <div
      role="status"
      data-pixel
      className="inline-flex max-w-full flex-wrap items-center gap-x-2 rounded-md bg-slate-950/95 px-2 py-1 text-small text-white tabular-nums shadow"
    >
      <span className="text-slate-300">{t("pixel.at", { x: point.x, y: point.y })}</span>
      {first && <SampleValue channel={channel} space={spaces[0]} path={path(first)} />}
      {first && last && <span>→</span>}
      {last && <SampleValue channel={channel} space={spaces[1]} path={path(last)} />}
      <button
        type="button"
        onClick={onHide}
        aria-label={t("pixel.close")}
        className="rounded p-1 hover:bg-white/20"
      >
        <X size={14} />
      </button>
    </div>
  );
}
