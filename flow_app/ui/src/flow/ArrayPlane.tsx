import { useState, useRef, useEffect } from "react";
import { componentName } from "./ChannelChoice";
import { OutputThumbnail, type thumbnailScale } from "./OutputThumbnail";
import type { Pair } from "./outcomes";
import { t } from "@/i18n";
import { usePosted, useApi } from "@/lib/useApi";
import type { Result } from "./outcomes";
import type { DataPreview } from "./preview";

import type { FlowLook } from "./flowData";
import type { lookValue } from "./LookValue";

export function useLivePlane(
  base: string,
  look: FlowLook | null,
  item: ReturnType<typeof lookValue> | null,
  index?: number,
) {
  const key = item?.preview?.slice?.key;
  const read = !!(look && key && index);
  const page = usePosted<DataPreview>(
    !read
      ? null
      : look?.replay
        ? base + "/outcomes/" + encodeURIComponent(look.replay.run_id) + "/replay"
        : base + "/looks/plane",
    !read
      ? null
      : look?.replay
        ? { image_id: look.image_id, plane: { ref: item!.ref, key, index } }
        : {
            image_id: look!.image_id,
            ...(look!.revision != null ? { revision: look!.revision } : { write: look!.write_id }),
            moved: look!.moved,
            ref: item!.ref,
            key,
            index,
          },
  );
  if (!read || !item) return { item };
  if (page.error) return { item: null, error: page.error.message };
  if (page.previous || !page.data || page.data.slice?.index !== index)
    return { item: null, pending: true };
  return { item: { ...item, preview: page.data } };
}

export function useArrayPlane(
  base: string,
  run: string | undefined,
  result: Result | undefined,
  output: string | undefined,
  index: number | undefined,
) {
  const preview = output ? result?.outputs[output]?.preview : undefined;
  const read = !!(
    result &&
    output &&
    run &&
    index &&
    preview?.slice &&
    index < preview.slice.total
  );
  const page = useApi<DataPreview>(
    read
      ? base +
          "/outcomes/" +
          encodeURIComponent(run) +
          "/plane?" +
          new URLSearchParams({ image: result.image_id, output, plane: String(index) })
      : null,
  );
  if (!read) return { result };
  const updated = page.previous ? null : page.data;
  if (!updated) return { pending: !page.error, error: page.error?.message };
  return {
    result: {
      ...result,
      outputs: { ...result.outputs, [output]: { ...result.outputs[output], preview: updated } },
    },
  };
}

export function PlaneThumbnail({
  base,
  run,
  output,
  pair,
  plane,
  scale,
}: {
  base: string;
  run: string;
  output: string;
  pair: Pair;
  plane: number;
  scale: ReturnType<typeof thumbnailScale>;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((e) => e.isIntersecting)),
      { rootMargin: "120px" },
    );
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  const requested = visible ? plane : undefined;
  const { result, error } = useArrayPlane(base, run, pair.right, output, requested);
  const saved = result?.outputs[output];
  const ready = visible && saved?.preview?.slice?.index === plane;
  return (
    <span
      ref={host}
      className="block size-full text-white"
      data-plane-thumb={ready ? plane : "pending"}
    >
      {ready ? (
        <OutputThumbnail image={pair.image} scale={scale} saved={saved} />
      ) : error ? (
        "—"
      ) : null}
    </span>
  );
}

export function arrayIndices(shape: number[], index: number) {
  const prefix = shape.slice(0, -2);
  const indices = [];
  for (let i = prefix.length - 1; i >= 0; i--) {
    indices.unshift(index % prefix[i]);
    index = Math.floor(index / prefix[i]);
  }
  return indices;
}

export function ArrayPlane({
  preview,
  index,
  onSelect,
}: {
  preview: DataPreview;
  index: number;
  onSelect: (index: number) => void;
}) {
  const count = preview.slice?.total;
  if (!count) return null;
  const shape = preview.shape;
  const indices = arrayIndices(shape, index);
  return (
    <div
      data-plane-picker
      className="flex max-w-full flex-wrap items-center gap-1 rounded-md border border-line bg-sheet px-2 py-1 text-small tabular-nums"
    >
      <span className="text-muted-foreground">{shape.join(" × ")}</span>
      {count <= 6 ? (
        Array.from({ length: count }, (_, n) => (
          <button
            type="button"
            key={n}
            onClick={() => onSelect(n)}
            aria-pressed={n === index}
            data-plane={n}
            className="rounded border border-line px-2 py-1 hover:border-action aria-pressed:border-action aria-pressed:bg-selected aria-pressed:text-action"
          >
            {t("planes.number", { n: n + 1 })}
            {preview.components &&
              preview.components.axis < shape.length - 2 &&
              " · " +
                componentName(
                  preview.components.space,
                  arrayIndices(shape, n)[preview.components.axis],
                )}
          </button>
        ))
      ) : (
        <>
          <button
            type="button"
            className="px-1 text-action disabled:opacity-30"
            disabled={!index}
            onClick={() => onSelect(index - 1)}
            aria-label={t("planes.prev")}
          >
            ←
          </button>
          <label>
            {t("planes.choose")}{" "}
            <input
              type="number"
              min={1}
              max={count}
              value={index + 1}
              className="w-20 rounded border border-line px-1 py-0.5"
              onChange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                if (Number.isSafeInteger(n) && n >= 1 && n <= count) onSelect(n - 1);
              }}
            />{" "}
            / {count}
          </label>
          <button
            type="button"
            className="px-1 text-action disabled:opacity-30"
            disabled={index === count - 1}
            onClick={() => onSelect(index + 1)}
            aria-label={t("planes.next")}
          >
            →
          </button>
        </>
      )}
      <code className="break-all" title={t("planes.hint")}>
        [{indices.join(", ")}, :, :]
      </code>
    </div>
  );
}
