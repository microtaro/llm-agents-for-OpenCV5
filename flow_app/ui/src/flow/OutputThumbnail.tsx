import { colorQuery } from "./ChannelChoice";
import { signedQuery, sharedLimit } from "./SignedScale";
import { FlowImage } from "./FlowImage";
import { flowPictureUrl, imageUrl, thumbnailUrl } from "@/api/client";
import { t } from "@/i18n";
import type { DatasetImage } from "@/api/types";
import type { Pair, Saved } from "./outcomes";
import { Coordinates, DataView, matrixColor } from "./DataView";
import { spatial, type DataPreview } from "./preview";

export function thumbnailScale(pairs: Pair[], key?: string) {
  return previewScale(
    key ? pairs.flatMap((pair) => [pair.left?.outputs[key], pair.right?.outputs[key]]) : [],
  );
}
export function previewScale(values: (Saved | undefined)[]) {
  let low = Infinity,
    high = -Infinity;
  for (const item of values) {
    const p = item?.preview;
    if (p?.min != null && p?.max != null) {
      low = Math.min(low, p.slice ? (item?.min ?? p.min) : p.min);
      high = Math.max(high, p.slice ? (item?.max ?? p.max) : p.max);
    }
  }
  return {
    limit: sharedLimit(values.filter((v) => v?.signed)),
    ...(Number.isFinite(low) ? { min: low, max: high } : { min: 0, max: 1 }),
  };
}
type Scale = ReturnType<typeof thumbnailScale>;

function MiniCurve({ p, scale }: { p: DataPreview; scale: Scale }) {
  const y = (v: number) => 46 - ((v - scale.min) / (scale.max - scale.min || 1)) * 42;
  let draw = false;
  const path = p.data[0]
    .map((n, i) => {
      if (n == null) {
        draw = false;
        return "";
      }
      const command = draw ? "L" : "M";
      draw = true;
      return (
        command +
        (2 + ((p.indices?.[i] ?? i) * 96) / Math.max(1, p.count - 1)).toFixed(2) +
        " " +
        y(n).toFixed(2)
      );
    })
    .join(" ");
  return (
    <svg className="size-full" viewBox="0 0 100 50" aria-hidden>
      <path d={path} stroke="#61edc8" fill="none" strokeWidth={1.6} strokeLinejoin="round" />
      {p.count === 1 && p.data[0][0] != null && (
        <circle r={2} cx={2} cy={y(p.data[0][0])} fill="#61edc8" />
      )}
    </svg>
  );
}

export function OutputThumbnail({
  image,
  saved,
  datasetId,
  scale,
  channel,
  large,
}: {
  large?: boolean;
  channel?: number;
  image: Pick<DatasetImage, "image_id" | "width" | "height">;
  saved?: Saved;
  datasetId?: string;
  scale: Scale;
}) {
  const p = saved?.preview;
  const picture = saved?.items?.[0] ?? saved;
  const src = large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 160);
  if (p && large) return <DataView preview={p} image={image} large />;
  if (p && spatial(p.mode)) return <Coordinates preview={p} image={image} />;
  if (p && p.count) {
    if (p.mode === "graph") return <MiniCurve p={p} scale={scale} />;
    if (p.mode === "matrix" && p.data.length * p.data[0].length <= 300)
      return (
        <svg
          viewBox={`0 0 ${p.data[0].length} ${p.data.length}`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          className="size-full"
          aria-hidden
        >
          {p.data.map((row, y) =>
            row.map((v, x) => (
              <rect
                x={x}
                y={y}
                key={y + "-" + x}
                width="1"
                height="1"
                fill={matrixColor(v, scale.min, scale.max).fill}
              />
            )),
          )}
        </svg>
      );
  }

  if (p) return <DataView preview={p} image={image} />;
  if (saved?.marks && (!saved.frame || saved.frame === "camera"))
    return (
      <svg className="size-full" viewBox={`0 0 ${image.width} ${image.height}`} aria-hidden>
        <image href={src} width={image.width} height={image.height} />
        <g fill="none" stroke="#6afbd4" style={{ filter: "drop-shadow(0 0 1px #061727)" }}>
          {saved.marks
            .slice(0, 100)
            .map(({ xywh: b, points }, i) =>
              b ? (
                <rect
                  key={i}
                  x={b[0]}
                  y={b[1]}
                  width={b[2]}
                  height={b[3]}
                  vectorEffect="non-scaling-stroke"
                />
              ) : points ? (
                <polygon
                  key={i}
                  points={points.map((pt) => pt.join(",")).join(" ")}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null,
            )}
        </g>
      </svg>
    );
  if (datasetId && picture?.shape && picture.sha256 && picture.ext && picture.shape.length >= 2) {
    const url =
      flowPictureUrl(datasetId, { sha256: picture.sha256, ext: picture.ext }, large ? 2048 : 180) +
      (picture.signed
        ? signedQuery(scale.limit)
        : picture.mask && !large
          ? "&binary_thumbnail=true"
          : colorQuery(
              picture.color_space,
              channel !== undefined && (picture.shape?.[2] ?? 0) > channel ? channel : undefined,
            ));
    return (
      <FlowImage
        src={url}
        loading="lazy"
        alt=""
        className="size-full object-contain"
        title={picture.mask && !large ? t("out.maskThumb") : undefined}
      />
    );
  }
  return <FlowImage src={src} loading="lazy" alt="" className="size-full object-contain" />;
}
