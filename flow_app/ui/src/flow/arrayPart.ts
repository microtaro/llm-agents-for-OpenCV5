import { t } from "@/i18n";
import { displayNumber, type DataPreview, type NumberCell } from "./preview";

export type ArrayPart = { row: number; column: number; rows: number; columns: number };
export type ArrayPin = { part: ArrayPart; name: string; signal: boolean; caption: string };
export type SavedPart = {
  mode: string;
  count: number;
  min: NumberCell;
  max: NumberCell;
  values?: NumberCell[][];
  truncated?: boolean;
};

export function selectableArray(preview?: DataPreview): preview is DataPreview {
  return (
    !!preview?.count && !preview.sampled && (preview.mode === "graph" || preview.mode === "matrix")
  );
}
const limits = (start: number, n: number) =>
  n > 1 ? start + "–" + (start + n - 1) : String(start);
export function indexCaption(a: ArrayPart, signal: boolean) {
  const columns = limits(a.column + (signal ? 0 : 1), a.columns);
  return signal
    ? t("cells.signal", { columns })
    : t("cells.block", { columns, rows: limits(a.row + 1, a.rows) });
}
export function valueCaption(p: SavedPart) {
  return p.count <= 8 && p.values
    ? p.values.map((row) => row.map(displayNumber).join(", ")).join(" / ")
    : t("chart.minmax", { lo: displayNumber(p.min), hi: displayNumber(p.max) });
}
export function sliceCaption(p: DataPreview, a: ArrayPart) {
  const values = p.data
    .slice(a.row, a.row + a.rows)
    .map((row) => row.slice(a.column, a.column + a.columns));
  const numbers = values.flat().filter((v): v is number => v != null);
  return valueCaption({
    mode: p.mode,
    count: a.rows * a.columns,
    values,
    min: numbers.length ? Math.min(...numbers) : null,
    max: numbers.length ? Math.max(...numbers) : null,
  });
}
export function spanBetween(start: number[], end: number[]): ArrayPart {
  const [r, c] = start,
    [i, j] = end;
  return {
    row: Math.min(i, r),
    column: Math.min(j, c),
    rows: 1 + Math.abs(i - r),
    columns: 1 + Math.abs(j - c),
  };
}
export function indexAt(p: DataPreview, xRatio: number, yRatio: number) {
  const w = p.data[0].length,
    h = p.data.length;

  const column = p.mode === "graph" ? Math.round(xRatio * (w - 1)) : Math.floor(xRatio * w);
  return [
    Math.min(h - 1, Math.max(0, Math.floor(yRatio * h))),
    Math.max(0, Math.min(w - 1, column)),
  ];
}
