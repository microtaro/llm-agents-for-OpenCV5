import { type ReactNode, useEffect } from "react";
import type { LabelDefinition } from "@/api/types";
import { MousePointer2, Pentagon, Square, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { Tool } from "./EditCanvas";

export function EditTools({
  regions,
  definitions = [],
  label = "",
  onLabel,
  tool,
  onTool,
  anyShape = false,
  canDelete,
  onDelete,
  canUndo,
  onUndo,
  onAddWhole,
  after = null,
  eye = null,
}: {
  regions?: { selected: string | null; full: boolean };
  definitions?: LabelDefinition[];
  label?: string;
  onLabel?: (label: string) => void;
  tool: Tool;
  onTool: (tool: Tool) => void;

  anyShape?: boolean;
  canDelete: boolean;
  onDelete: () => void;
  canUndo: boolean;
  onUndo: () => void;

  onAddWhole?: () => void;

  after?: ReactNode;

  eye?: ReactNode;
}) {
  const shape = definitions.find((d) => d.name === label)?.shape;
  const toggle = (next: Tool) => (
    <Button
      aria-pressed={tool === next}
      disabled={regions ? regions.full : !label || (!anyShape && shape !== next)}
      onClick={() => onTool(tool === next ? "select" : next)}
      className={tool === next ? "border-action outline-2 outline-action" : ""}
    >
      {next === "bbox" ? (
        <Square className="size-4" aria-hidden />
      ) : (
        <Pentagon className="size-4" aria-hidden />
      )}
      {t(next === "bbox" ? "edit.addBox" : "edit.addPolygon")}
    </Button>
  );

  const group =
    "flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1";
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sheet px-5 py-2">
      { }
      <div role="group" aria-label={t("edit.group.add")} className={group}>
        <Button
          aria-pressed={tool === "select"}
          className={tool === "select" ? "border-action outline-2 outline-action" : ""}
          onClick={() => onTool("select")}
        >
          <MousePointer2 className="size-4" aria-hidden />
          {t("edit.select")}
        </Button>
        {!regions && (
          <label className="flex items-center gap-1.5 text-body">
            {t("edit.group.add.label")}
            <select
              className="rounded-md border border-line bg-surface px-2 py-1"
              value={label}
              onChange={(e) => onLabel?.(e.target.value)}
            >
              {definitions.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {shape === "image" && onAddWhole ? (
          <Button onClick={onAddWhole}>{t("edit.addAnswer")}</Button>
        ) : (
          <>
            {toggle("bbox")}
            {!regions && toggle("polygon")}
          </>
        )}
      </div>
      <div role="group" aria-label={t("edit.group.chosen")} className={group}>
        <span className="text-small text-muted-foreground">
          {regions
            ? regions.selected
              ? t("point.number", { n: regions.selected })
              : t("point.chosen")
            : t("edit.group.chosen")}
        </span>
        { }
        <Button
          title={t("edit.deleteKey")}
          className="text-failed"
          disabled={!canDelete}
          onClick={onDelete}
        >
          <Trash2 className="size-4" aria-hidden />
          {t("common.delete")}
        </Button>
      </div>
      { }
      <Button title={t("edit.undoKey")} disabled={!canUndo} onClick={onUndo}>
        <Undo2 className="size-4" aria-hidden />
        {t("edit.undo")}
      </Button>
      {after && <span className="ml-auto">{after}</span>}
      {eye && (
        <>
          <span className="flex-1" />
          {eye}
        </>
      )}
      { }
      <span className="@container line-clamp-2 min-h-[3.2em] basis-full text-xs leading-[1.6] text-muted-foreground">
        {regions ? (
          <>
            <b className="text-ink">{t("point.forChat")}　</b>
            {regions.full && <b className="text-processing-ink"> {t("point.full")}</b>}
            {t(tool === "bbox" ? "point.hint" : "point.editHint")}
            <span className="hidden @min-[510px]:inline"> {t("pin.zoom")}</span>
          </>
        ) : (
          t(`edit.hint.${tool}`)
        )}
      </span>
    </div>
  );
}

export function useEditKeys(
  selected: string | null,
  tool: Tool,
  remove: () => void,
  undo: () => void,
) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable=true], [role=dialog]"))
      )
        return;
      if (
        (event.key === "Delete" || (event.key === "Backspace" && tool === "select")) &&
        selected
      ) {
        event.preventDefault();
        remove();
      }
      if (event.key.toLowerCase() === "z" && !event.shiftKey && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected, tool, remove, undo]);
}
