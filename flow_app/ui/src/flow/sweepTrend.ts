import type { Result } from "./outcomes";

type Metric =
  | number
  | string
  | boolean
  | { count: number }
  | { pixels: number }
  | { size: string }
  | { dimensions: number[]; min?: number | null; max?: number | null }
  | null;

export interface SweepCell {
  answers?: Result["answers"];
  samples?: Result["samples"];
  changed?: string[] | null;
  values?: Record<string, Metric>;
  failed?: boolean;
}
export interface SweepColumn {
  value: number;
  run: string | null;
  cells: SweepCell[];
  adjacent?: (string[] | null)[];
}

function quantity(v: Metric | undefined) {
  if (typeof v === "boolean") return { unit: "yes", value: Number(v) };
  if (typeof v === "string" && (v === "OK" || v === "NG"))
    return { unit: "ok", value: Number(v === "OK") };
  if (typeof v === "number" && Number.isFinite(v)) return { unit: "mean", value: v };
  if (!v || typeof v !== "object") return;
  if ("count" in v) return { unit: "total", value: v.count };
  if ("pixels" in v) return { unit: "pixels", value: v.pixels };
  if ("dimensions" in v && v.min != null && v.max != null)
    return { unit: "peak", value: Math.max(Math.abs(v.min), Math.abs(v.max)) };
}

export function sweepTrend(rows: SweepColumn[], key: string) {
  if (rows.length < 2 || !rows.every((r) => r.run)) return;
  const totals = rows.map(() => 0);
  let unit: string | undefined;
  let count = 0;
  for (let i = 0; i < rows[0].cells.length; i++) {
    const entries = rows.map(({ cells }) =>
      cells[i]?.failed ? undefined : quantity(cells[i]?.values?.[key]),
    );
    if (entries.some((x) => !x)) continue;
    unit ??= entries[0]!.unit;
    if (entries.some((x) => x!.unit !== unit)) return;
    count++;
    entries.forEach((x, j) => {
      totals[j] = unit === "peak" ? Math.max(totals[j], x!.value) : totals[j] + x!.value;
    });
  }
  if (!unit || !count || totals.some((v) => !Number.isFinite(v))) return;
  const values = unit === "mean" ? totals.map((v) => v / count) : totals;
  const lo = Math.min(0, ...values),
    hi = unit === "yes" || unit === "ok" ? count : Math.max(0, ...values);
  const position = (v: number) => ((v - lo) * 100) / (hi - lo || 1);
  return { count, unit, values, zero: position(0), bars: values.map(position) };
}

export function largestTransition(rows: SweepColumn[], key: string, available: boolean[]) {
  let largest: { column: number; image: number; count: number; comparable: number } | undefined;
  for (let j = 1; j < rows.length; j++) {
    const col = rows[j];
    if (!col.run || !rows[j - 1].run || !col.adjacent) continue;
    let count = 0,
      image = -1,
      comparable = 0;
    col.adjacent.forEach((diff, i) => {
      if (!available[i] || !diff) return;
      comparable++;
      if (!diff.includes(key)) return;
      count++;
      if (image === -1) image = i;
    });
    if (count > (largest?.count ?? 0)) largest = { column: j, image, count, comparable };
  }
  return largest;
}
