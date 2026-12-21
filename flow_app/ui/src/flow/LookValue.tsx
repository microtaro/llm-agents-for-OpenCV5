import { ZoomBox } from "@/components/ZoomBox";
import { useExampleText } from "@/i18n/exampleText";
import { colorQuery, componentName } from "./ChannelChoice";
import { signedQuery, sharedLimit } from "./SignedScale";
import { FlowImage } from "./FlowImage";
import { createContext, useContext } from "react";
import { said } from "./flowChanges";
import { measurementLabel } from "./outcomes";
import { DataView } from "./DataView";
import {
  displayNumber,
  displayPercent,
  fractionRange,
  previewLabel,
  asMode,
  type DataPreview,
  type ViewMode,
} from "./preview";
import { imageUrl, thumbnailUrl } from "@/api/client";
import type { DatasetImage } from "@/api/types";
import { t } from "@/i18n";
import type { FlowLook, Small } from "./flowData";
import { pictureOf, type FlowGraph, type GivenValue } from "./flowGraph";

export function flowFileUrl(file: string, size: number) {
  return `/v1/flow/files?path=${encodeURIComponent(file)}&size=${size}`;
}

function maskArea(one: Small | undefined, ref: string, look: FlowLook) {
  if (one?.nonzero == null || one.shape?.length !== 2) return;
  const [h, w] = one.shape;
  if (!(w > 0 && h > 0 && one.nonzero >= 0 && one.nonzero <= w * h)) return;
  const section = look.graph.sections?.find((s) => s.gives?.[ref]);
  const checks = section?.expects?.filter((e) => e.on === ref && e.measure === "fraction");
  const range = checks?.length === 1 ? fractionRange(checks[0]) : undefined;
  return { percent: displayPercent(one.nonzero / (w * h)), range, empty: one.nonzero === 0 };
}

export function lookValue(look: FlowLook | null, ref: string, spec?: GivenValue) {
  const meaning = spec ?? look?.graph.sections?.find((s) => s.gives?.[ref])?.gives?.[ref];
  const values = look?.steps.find((s) => s.values?.[ref])?.values?.[ref];
  const one = values?.length === 1 ? values[0] : undefined;

  const isBox =
    !look?.frames?.[ref] &&
    meaning?.info === "bbox" &&
    (!meaning.attrs?.frame || meaning.attrs.frame === "camera");
  const boxes = isBox ? look?.boxes?.[ref] : undefined;
  const count =
    isBox && one?.shape?.length === 2 && one.shape[1] === 4
      ? one.shape[0]
      : boxes && one?.first?.len === undefined && !one?.first?.shape
        ? boxes.length
        : one?.len;
  const preview = look?.previews?.[ref];
  const empty = preview ? preview.count === 0 : count === 0 || one?.nonzero === 0;
  const file = look?.pictures[ref];
  const signed = look?.signed?.[ref];
  const mask = look?.masks?.includes(ref);
  const text = signed
    ? displayNumber(signed.min) + " … " + displayNumber(signed.max)
    : preview
      ? previewLabel(preview)
      : typeof one?.value === "number"
        ? displayNumber(one.value)
        : one?.value !== undefined
          ? (measurementLabel({ value: one.value }, meaning?.info) ?? said(one.value))
          : count !== undefined
            ? t("logic.items", { n: count })
            : one?.nonzero != null && mask
              ? t("logic.pixels", { n: one.nonzero.toLocaleString() })
              : !file && one?.shape
                ? one.shape.join(" × ")
                : "";
  return {
    ref,
    frame: look?.frames?.[ref],
    group: look?.picture_groups?.[ref],
    count: one?.len,
    shape: one?.shape,
    color_space: look?.color_spaces?.[ref],
    planes: look?.plane_sources?.[ref],
    signed,
    preview,
    empty,
    mask,
    area: mask && look ? maskArea(one, ref, look) : undefined,
    scalar: one?.value !== undefined && typeof one.value !== "object",
    raw: one?.value !== undefined ? said(one.value) : undefined,
    label: meaning?.does || meaning?.info || ref,
    file,
    boxes,
    isBox,
    text,
    available: !!preview || !!one || !!boxes || !!file,
  };
}
export function resultRefs(look: FlowLook | null) {
  const g = look?.graph;
  if (!g) return [];
  return g.nodes.flatMap((n) => {
    if (n.kind !== "result") return [];
    const ref = g.edges.find((e) => e.target === n.id)?.label;
    return ref ? [{ name: n.name, ref }] : [];
  });
}

function ScalarView({
  look,
  item,
  image,
}: {
  look: FlowLook;
  item: ReturnType<typeof lookValue>;
  image: DatasetImage;
}) {
  const word = useExampleText();
  const graph = look.graph;
  const node = graph.nodes.find(
    (n) => n.kind === "step" && n.outputs.some((o) => o.name === item.ref),
  );
  const inputs = node ? graph.edges.filter((e) => e.target === node.id) : [];
  const labels = new Map(resultRefs(look).map((r) => [r.ref, word(r.name)]));
  return (
    <span className="flex size-full min-h-0 flex-col items-center justify-center gap-2 px-3 pt-11 pb-3 max-[600px]:gap-1 max-[600px]:px-1">
      <FlowImage
        src={imageUrl(image.image_id)}
        alt={image.name}
        draggable={false}
        className="min-h-0 max-w-full flex-1 object-contain"
      />
      <span className="flex max-h-[54%] max-w-full flex-wrap justify-center gap-2 overflow-auto text-small text-slate-200 max-[600px]:gap-1">
        {inputs.map((edge) => {
          const val = lookValue(look, edge.label);
          return (
            <span key={edge.id} className="max-w-full truncate rounded bg-slate-700 px-2 py-1">
              {labels.get(edge.label) ?? edge.port}　<b>{val.text || edge.label}</b>
            </span>
          );
        })}
        {node?.kind === "step" &&
          Object.entries(node.args ?? {}).map(([k, v]) => (
            <span key={k} className="max-w-full truncate rounded border border-slate-600 px-2 py-1">
              {k}　{String(v)}
            </span>
          ))}
      </span>
      <span className="inline-flex max-w-full flex-wrap items-baseline justify-center gap-3">
        <span className="truncate text-body text-slate-300">
          {labels.get(item.ref) ?? item.ref}
        </span>
        <b title={item.raw} className="max-w-full truncate text-3xl tabular-nums">
          {item.text}
        </b>
      </span>
    </span>
  );
}

export function LookValue({
  item,
  image,
  large = false,
  zoomable = false,
  miniature = false,
  previewSize = 640,
  inspect = false,
  onOpen,
  missing,
  tag,
  look,
  mode,
  other,
  limit,
  channel,
}: {
  channel?: number;
  limit?: number;
  item: ReturnType<typeof lookValue>;
  image: DatasetImage;
  mode?: ViewMode;
  other?: DataPreview;
  look?: FlowLook | null;
  large?: boolean;
  zoomable?: boolean;
  miniature?: boolean;
  previewSize?: number;
  inspect?: boolean;
  onOpen?: () => void;
  missing?: string;
  tag?: string;
}) {
  const word = useExampleText();
  const preview = asMode(item.preview, mode);
  const drawBoxes = item.isBox && item.available;
  const showText = item.text && (drawBoxes || item.file);
  const content = preview ? (
    <DataView preview={preview} other={other} large={large} image={image} />
  ) : large && item.scalar && look ? (
    <ScalarView item={item} image={image} look={look} />
  ) : item.group ? (
    <span
      data-step-images={item.group.length}
      className="grid size-full min-h-0 auto-rows-fr gap-1"
      style={{
        gridTemplateColumns: "repeat(" + (item.group.length > 4 ? 3 : 2) + ",minmax(0,1fr))",
      }}
    >
      {item.group.map((file, i) => {
        const label = componentName(undefined, i, item.planes);
        return (
          <span
            key={file}
            className={
              "relative min-h-0 overflow-hidden " +
              (channel === i ? "ring-2 ring-inset ring-action" : "")
            }
          >
            <FlowImage
              src={flowFileUrl(file, large ? 1024 : 360)}
              draggable={false}
              alt={item.planes ? label : word(item.label) + " " + (i + 1)}
              className="size-full object-contain"
            />
            <span className="absolute bottom-1 left-1 rounded bg-slate-950/80 px-1.5 py-0.5 text-small text-white">
              {item.planes ? label : i + 1}
            </span>
          </span>
        );
      })}
      {(item.count ?? 0) > item.group.length && (
        <span className="absolute top-1 left-2 rounded bg-slate-950/80 px-1.5 py-0.5 text-small">
          {t("look.firstImages", { n: item.group.length })}
        </span>
      )}
    </span>
  ) : item.file ? (
    <FlowImage
      key={item.file}
      data-inspect-mask={inspect && item.mask ? true : undefined}
      title={inspect && item.mask ? t("out.maskThumb") : undefined}
      src={
        flowFileUrl(item.file, large ? 2048 : previewSize) +
        (inspect && large
          ? "&native_size=true"
          : inspect && item.mask
            ? "&binary_thumbnail=true"
            : "") +
        colorQuery(item.color_space, item.shape?.length === 3 ? channel : undefined) +
        signedQuery(item.signed ? (limit ?? sharedLimit([item.signed])) : undefined)
      }
      className="size-full min-h-0 object-contain"
      draggable={false}
      alt={word(item.label)}
    />
  ) : drawBoxes ? (
    <svg
      viewBox={`0 0 ${image.width} ${image.height}`}
      className="size-full min-h-0"
      role="img"
      aria-label={word(item.label)}
    >
      <image
        href={large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 640)}
        width={image.width}
        height={image.height}
      />
      {item.boxes?.map(([x, y, w, h], i) => (
        <rect
          key={i}
          x={x}
          y={y}
          width={w}
          height={h}
          fill="none"
          stroke="#50f5b3"
          strokeWidth={large ? 2 : 1.8}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  ) : (
    <span
      className={`m-auto line-clamp-4 max-w-full p-2 text-center break-all tabular-nums ${item.text ? (large ? "text-4xl" : "text-2xl") : "text-body"}`}
    >
      {item.text || missing || "—"}
    </span>
  );
  return (
    <span className="relative grid size-full min-h-0 min-w-0 place-items-center overflow-hidden bg-[#192233] text-white">
      {(zoomable || onOpen) && (onOpen || item.file || item.group || drawBoxes || preview) ? (
        <ZoomBox
          key={image.image_id + item.ref}
          className="size-full"
          onOpen={onOpen}
          label={onOpen ? word(item.label) : undefined}
        >
          {content}
        </ZoomBox>
      ) : (
        content
      )}
      {miniature && inspect && !preview && showText && item.area?.empty && (
        <span className="pointer-events-none absolute rounded bg-slate-950/80 px-2 py-0.5 text-small text-white">
          {item.text}
        </span>
      )}
      {!miniature && !preview && showText && (
        <span className="pointer-events-none absolute right-2 bottom-2 flex max-w-[95%] flex-wrap justify-end gap-x-3 rounded bg-slate-950/80 px-2 py-0.5 text-body font-semibold tabular-nums">
          {large && item.area?.range ? (
            <>
              <span>
                {item.text} ({item.area.percent})
              </span>
              <span className="font-normal text-slate-200">
                {t("logic.areaRange", { range: item.area.range })}
              </span>
            </>
          ) : (
            item.text
          )}
        </span>
      )}
      {tag && (
        <span className="absolute top-2 left-2 rounded bg-slate-950/80 px-2 py-0.5 text-body font-semibold">
          {tag}
        </span>
      )}
    </span>
  );
}

export const DiagramContext = createContext<{ look: FlowLook | null; image?: DatasetImage }>({
  look: null,
});
export function withDataViews(graph: FlowGraph, look: FlowLook | null): FlowGraph {
  if (!look) return graph;
  const values = new Set(Object.keys(look.previews ?? {}));
  for (const entry of look.steps) {
    for (const [ref, items] of Object.entries(entry.values ?? {})) {
      if (items.length === 1 && items[0].value != null) values.add(ref);
    }
  }
  if (!values.size) return graph;
  const results = new Map(resultRefs(look).map((item) => [item.name, item.ref]));
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (pictureOf(n)) return n;
      if (n.kind === "step") {
        const chosen =
          n.outputs.find((f) => look.previews?.[f.name]) ??
          n.outputs.find((f) => values.has(f.name));
        return chosen
          ? {
              ...n,
              outputs: n.outputs.map((f) => (f === chosen ? { ...f, visualRef: f.name } : f)),
            }
          : n;
      }
      const ref = n.kind === "result" ? results.get(n.name) : undefined;
      return ref && values.has(ref)
        ? { ...n, files: n.files.map((f) => ({ ...f, visualRef: ref })) }
        : n;
    }),
  };
}

export function DiagramValue({ name }: { name?: string }) {
  const { look, image } = useContext(DiagramContext);
  if (!name || !look || !image) return null;
  const item = lookValue(look, name);
  return (
    <div
      data-diagram-value={name}
      className="pointer-events-none mt-1.5 h-24 w-full overflow-hidden rounded-sm bg-[#192233] [&_*]:pointer-events-none"
    >
      <LookValue item={item} image={image} />
    </div>
  );
}
