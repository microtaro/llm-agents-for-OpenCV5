import { useExampleText } from "@/i18n/exampleText";
import { useEffect, useMemo, useRef } from "react";
import type { GalleryItem, PutLabel, View } from "@/api/types";
import { failuresOf, shownPills } from "./GalleryCard";
import { ChooseRing } from "@/components/ChooseRing";
import { LabelDot } from "@/components/LabelColors";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import {
  attributeColumns,
  buildRows,
  findRows,
  labelColumns,
  type Mode,
  noAnswer,
  sortRows,
} from "@/lib/table";

export function GalleryTable({
  items,
  labels,
  view,
  find,
  picking,
  onOpen,
  lastObject = null,
  colors = {},
}: {
  items: GalleryItem[];

  labels: PutLabel[] | null;

  colors?: Record<string, string>;

  view: View;

  find: {
    text: string;
    mode: string;
    column: string | null;
    up: boolean;
    set: (text: string, mode: string) => void;
    sort: (column: string | null, up: boolean) => void;
  };

  picking?: {

    use: boolean;

    ringOf: (
      imageId: string,
    ) => { on: boolean; done?: boolean; label: string; set: (on: boolean) => void } | null;
  };
  onOpen: (imageId: string, annotationId: string | null) => void;

  lastObject?: string | null;
}) {
  const word = useExampleText();
  const text = find.text;
  const mode = find.mode as Mode;
  const { column, up } = find;
  const columns = useMemo(() => attributeColumns(items, labels), [items, labels]);
  const rows = useMemo(() => buildRows(items), [items]);
  const own = useMemo(() => labelColumns(rows, labels), [rows, labels]);
  const shown = sortRows(findRows(rows, text, mode, columns, labels), column, up);

  const stateOf = useMemo(
    () => new Map(items.map((item) => [item.image.id, shownPills(item, view)])),
    [items, view],
  );
  const failed = useMemo(
    () => new Map(items.map((item) => [item.image.id, failuresOf(item)])),
    [items],
  );
  const body = useRef<HTMLTableSectionElement>(null);

  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!lastObject || scrolled.current === lastObject) return;
    const row = body.current?.querySelector(`[data-object="${CSS.escape(lastObject)}"]`);
    if (!row) return;
    scrolled.current = lastObject;
    row.scrollIntoView({ block: "center" });
  }, [lastObject, rows]);
  const unanswered = useMemo(
    () => new Set(items.filter((i) => noAnswer(i, view)).map((i) => i.image.id)),
    [items, view],
  );

  const opens = new Set(
    shown.filter((row, i) => i === 0 || shown[i - 1].imageId !== row.imageId).map((r) => r.key),
  );
  const ringCell = (imageId: string) => {
    const ring = picking?.ringOf(imageId);
    if (ring)
      return (
        <ChooseRing
          inline
          chosen={ring.on}
          label={ring.label}
          use={Boolean(picking?.use)}
          done={Boolean(ring.done)}
          onChoose={ring.set}
        />
      );

    return null;
  };
  const head = (key: string, label: string) => (
    <th key={key} className="sticky top-0 bg-sheet px-2 py-1 text-left font-semibold">
      <button
        type="button"
        className="cursor-pointer whitespace-nowrap"
        onClick={() => find.sort(key, column === key ? !up : true)}
      >
        {label}
        {column === key ? (up ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
  return (

    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-body">
        <input
          aria-label={t("table.find")}
          placeholder={t("table.find")}
          value={text}
          onChange={(e) => find.set(e.target.value, mode)}
          className="w-64 rounded-md border border-line bg-surface px-2 py-1"
        />
        { }
        <span className="text-muted-foreground">{t("table.mode")}</span>
        <select
          aria-label={t("table.mode")}
          value={mode}
          onChange={(e) => find.set(text, e.target.value)}
          className="rounded-md border border-line bg-surface px-2 py-1"
        >
          <option value="all">{t("table.mode.all")}</option>
          <option value="empty">{t("table.mode.empty")}</option>
          <option value="same">{t("table.mode.same")}</option>
        </select>
        <span className="text-muted-foreground">
          {t("table.count", { count: shown.length, total: rows.length })}
        </span>
        <span className="text-xs text-muted-foreground">{t("table.open")}</span>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-md border border-line bg-surface">
        <table className="w-full border-collapse text-body">
          <thead>
            <tr className="border-b border-line">
              {picking && (
                <th className="sticky top-0 w-8 bg-sheet px-2 py-1">
                  <span className="sr-only">{t("table.ring")}</span>
                </th>
              )}
              {head("image", t("table.image"))}
              {head("label", t("table.label"))}
              {head("number", t("table.number"))}
              {head("parent", t("table.parent"))}
              {columns.map((c) => head(c, word(c)))}
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.length > 0 && shown.length === 0 && (
              <tr>
                <td
                  colSpan={(picking ? 6 : 5) + columns.length}
                  className="px-2 py-3 text-muted-foreground"
                >
                  {t("common.noneFound")}{" "}
                  { }
                  <Button size="small" onClick={() => find.set("", "all")}>
                    {t("common.clearFind")}
                  </Button>
                </td>
              </tr>
            )}
            {shown.map((row) => (
              <tr
                key={row.key}
                onClick={() => onOpen(row.imageId, row.annotationId)}
                title={t("table.open")}
                data-object={row.annotationId ?? undefined}

                className="cursor-pointer border-b border-line last:border-0 hover:bg-hover"
              >
                {picking && (

                  <td className="w-8 px-2 py-1" onClick={(e) => e.stopPropagation()}>
                    {opens.has(row.key) && ringCell(row.imageId)}
                  </td>
                )}
                <td

                  className="relative max-w-64 min-w-40 px-2 py-1 text-body"
                >
                  { }
                  { }
                  <span
                    className={opens.has(row.key) ? "whitespace-nowrap font-semibold" : "sr-only"}
                  >
                    {row.imageName}
                  </span>
                  {opens.has(row.key) &&
                    stateOf.get(row.imageId)?.map((pill) => (
                      <span key={pill.text} className={`ml-2 ${pill.look}`}>
                        {pill.text}
                      </span>
                    ))}
                  { }
                  {opens.has(row.key) && failed.get(row.imageId) && (
                    <span
                      className="ml-2 text-xs text-failed"
                      title={failed.get(row.imageId)?.full}
                    >
                      {failed.get(row.imageId)?.short}
                    </span>
                  )}
                </td>
                <td className="px-2 py-1" style={{ paddingLeft: `${0.5 + row.depth * 1.25}rem` }}>
                  {row.annotationId ? (
                    <>
                      <LabelDot color={colors[row.label]} />
                      {word(row.label)}
                    </>
                  ) : unanswered.has(row.imageId) ? (

                    items.find((i) => i.image.id === row.imageId)?.badge.kind === "stale" ? (
                      t("filter.stale")
                    ) : (
                      t("table.noResult")
                    )
                  ) : (
                    t("table.none")
                  )}
                </td>
                <td className="px-2 py-1">{row.number ?? ""}</td>
                <td className="px-2 py-1 text-muted-foreground">{row.parent}</td>
                {columns.map((c) => (
                  <td key={c} className="px-2 py-1">
                    {row.values[c] ??
                      (row.annotationId && !own.get(row.label)?.has(c) ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        ""
                      ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
