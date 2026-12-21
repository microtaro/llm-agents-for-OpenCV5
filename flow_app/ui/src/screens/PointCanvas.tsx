import { useState, type ReactNode } from "react";
import { MessageSquare, X } from "lucide-react";
import type { GalleryItem } from "@/api/types";
import { Shapes } from "@/components/Shapes";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { EditShape } from "@/lib/editing";
import { boxBetween, POINTED_MAX, type Regions, type RegionEdit } from "@/lib/pointEdits";
import { useOpenTalk } from "./AgentShell";
import { EditCanvas, type Tool } from "./EditCanvas";
import { EditTools, useEditKeys } from "./EditTools";

export function PointCanvas({
  item,
  src,
  colors,
  regions,
  onEdit,
  onFinish,
  layer,
}: {
  item: {
    image: Pick<GalleryItem["image"], "id" | "name" | "width" | "height">;
    annotations: GalleryItem["annotations"];
  };
  layer?: ReactNode;
  src?: string;
  colors: Record<string, string>;
  regions: Regions;
  onEdit: (edit: RegionEdit) => void;
  onFinish: () => void;
}) {
  const openTalk = useOpenTalk();
  const { width, height, name, id } = item.image;
  const { items, selected, history } = regions;
  const full = items.length >= POINTED_MAX;
  const [mode, setTool] = useState<Tool>(items.length ? "select" : "bbox");
  const tool = full ? "select" : mode;
  const shapes: EditShape[] = items.map((box, i) => ({
    id: String(i + 1),
    label: "region",
    attributes: {},
    parent: null,
    changed: true,
    geometry: { type: "bbox", xywh: box },
  }));
  const current = selected == null ? null : String(selected + 1);
  const select = (index: number | null) => {
    setTool("select");
    onEdit({ type: "select", index });
  };
  const remove = (index = selected) => {
    if (index == null) return;
    onEdit({ type: "remove", index });
    setTool(items.length === 1 ? "bbox" : "select");
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    onEdit({ type: "undo" });
    setTool(previous.items.length ? "select" : "bbox");
  };
  useEditKeys(current, tool, remove, undo);

  const place = (geometry: EditShape["geometry"], index?: number): void | false => {
    if (geometry.type !== "bbox") return false;
    const [x, y, w, h] = geometry.xywh;
    const box = boxBetween({ x, y }, { x: x + w, y: y + h }, width, height);
    if (box[2] < 3 || box[3] < 3) return false;
    onEdit(index == null ? { type: "add", box } : { type: "change", index, box });
  };
  return (
    <section data-point-editor className="flex min-w-0 flex-col">
      <EditTools
        regions={{ selected: current, full }}
        tool={tool}
        onTool={setTool}
        canDelete={selected != null}
        onDelete={() => remove()}
        canUndo={history.length > 0}
        onUndo={undo}
        after={
          <Button
            variant="primary"
            onClick={() => {
              onFinish();
              openTalk();
            }}
          >
            <MessageSquare aria-hidden className="size-4" />
            {t("pin.backToChat")}
          </Button>
        }
      />
      <EditCanvas
        imageId={id}
        width={width}
        height={height}
        pointing={{
          src,
          name,
          underlay: (shownHeight, zoom) => (
            <>
              {layer && (
                <div
                  data-mark-layer
                  className="pointer-events-none absolute inset-0 overflow-hidden [&_*]:pointer-events-none"
                >
                  {layer}
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 opacity-50">
                <Shapes
                  {...{ width, height, colors, shownHeight, zoom }}
                  annotations={item.annotations}
                  tags={false}
                />
              </div>
            </>
          ),
        }}
        shapes={shapes}
        colors={{ region: "#ffca44" }}
        names={Object.fromEntries(shapes.map((s) => [s.id, s.id]))}
        selected={current}
        tool={tool}
        onSelect={(id) => select(id == null ? null : Number(id) - 1)}
        onCommit={(id, shape) => place(shape.geometry, Number(id) - 1)}
        onAdd={(geometry) => place(geometry)}
        onToolDone={() => setTool("select")}
      />
      <div className="flex items-start gap-3 px-5 pb-2 text-small">
        {items.length > 0 ? (
          <>
            <ol className="m-0 flex min-w-0 flex-1 flex-wrap gap-2 p-0">
              {items.map(([x, y, w, h], index) => (
                <li
                  key={index}
                  data-point-box={index + 1}
                  className={`flex list-none items-center rounded-md border ${index === selected ? "border-action bg-selected text-selected-ink" : "border-line bg-sheet"}`}
                >
                  <button
                    type="button"
                    onClick={() => select(index)}
                    aria-pressed={selected === index}
                    className="flex cursor-pointer items-center gap-1.5 px-2 py-1 tabular-nums"
                  >
                    <b>{t("point.number", { n: index + 1 })}</b>
                    <span>{t("point.box", { x, y, width: w, height: h })}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={t("point.remove", { number: index + 1 })}
                    title={t("point.remove", { number: index + 1 })}
                    className="cursor-pointer px-1.5 py-1 text-muted-foreground hover:text-failed"
                    onClick={() => remove(index)}
                  >
                    <X size={15} aria-hidden />
                  </button>
                </li>
              ))}
            </ol>
            {items.length > 1 && (
              <Button
                size="small"
                variant="danger"
                className="shrink-0"
                onClick={() => {
                  onEdit({ type: "clear" });
                  setTool("bbox");
                }}
              >
                {t("point.clear")}
              </Button>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">{t("pin.attachHint")}</span>
        )}
      </div>
    </section>
  );
}
