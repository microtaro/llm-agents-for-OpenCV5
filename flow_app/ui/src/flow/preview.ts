import { t } from "@/i18n";

export type Spatial =
  | "rect"
  | "points"
  | "path"
  | "polygon"
  | "circles"
  | "segments"
  | "rotated"
  | "ellipse";
export type ViewMode = Spatial | "graph" | "matrix" | "values" | "grid" | "spread";
export type NumberCell = number | null;
export interface DataPreview {
  components?: { axis: number; space: string };
  mode: Exclude<ViewMode, "grid" | "spread">;
  grid?: boolean;
  spread?: boolean;
  info?: string;
  shape: number[];
  count: number;
  data: NumberCell[][];
  indices?: number[];
  slice?: { index: number; total: number; indices: number[]; key?: string };
  plane_keys?: string[];
  plane_matrices?: NumberCell[][][];
  groups?: number[];
  sourceMode?: Spatial;
  sampled?: boolean;
  frame?: string;
  min?: number;
  max?: number;
}

export function spatial(mode: ViewMode): mode is Spatial {
  return (
    mode !== "grid" &&
    mode !== "spread" &&
    mode !== "matrix" &&
    mode !== "values" &&
    mode !== "graph"
  );
}
export function displayNumber(value?: NumberCell) {
  return value == null ? "—" : String(Number(value.toPrecision(6)));
}

export function displayPercent(ratio: number) {
  const percent = Number((ratio * 100).toFixed(2));
  return percent === 0 && ratio > 0
    ? "<0.01%"
    : percent === 100 && ratio < 1
      ? ">99.99%"
      : percent + "%";
}

export function fractionRange({ min, max }: { min?: number; max?: number }) {
  const bound = (n: number) => Number((n * 100).toPrecision(14)) + "%";
  if (min != null && max != null) return min === max ? bound(min) : bound(min) + " – " + bound(max);
  if (min != null) return "≥ " + bound(min);
  if (max != null) return "≤ " + bound(max);
}

export function compactNumber(n?: NumberCell) {
  if (n == null) return "—";
  if (Number.isSafeInteger(n)) return String(n);
  const full = displayNumber(n);
  return full.length <= 6 ? full : String(Number(n.toPrecision(3)));
}
export function previewLabel(p: DataPreview): string {
  if (!p.count) return spatial(p.mode) ? t("logic.items", { n: 0 }) : t("chart.empty");
  if (p.groups && !p.sampled) return t("logic.items", { n: p.groups.length });
  if (p.mode === "rect" && p.count === 1) return p.data[0].map(displayNumber).join(", ");
  if (p.mode === "points" && p.count === 1)
    return "(" + p.data[0].map(displayNumber).join(", ") + ")";
  if (spatial(p.mode)) return t("logic.items", { n: p.count });
  if (p.mode === "matrix") return p.shape.join(" × ");
  return t("chart.n", { n: p.count });
}

export function viewOptions(p: DataPreview): ViewMode[] {
  if (!p.count) return [];
  const modes = new Set<ViewMode>([p.mode]);
  const width = p.data[0]?.length;
  const rows = p.data.length;
  const valid = p.data.every((row) => row.every(Number.isFinite));
  const whole = !p.sampled;
  if (p.slice) {
    if (whole) modes.add("values");
    return [...modes];
  }
  if (p.mode === "matrix" && p.info && /(?:^|_)matrix(?:_|$)|kernel|jacobian/.test(p.info)) {
    if (whole) modes.add("values");
    return [...modes];
  }
  if (p.mode === "matrix" && whole && (!p.frame || p.frame === "camera") && rows <= 48)
    modes.add("grid");
  if (
    p.mode === "graph" &&
    p.min != null &&
    p.max != null &&
    p.min < p.max &&
    (p.min > 0 || p.max < 0) &&
    Math.max(Math.abs(p.min), Math.abs(p.max)) > 1.5 * (p.max - p.min)
  )
    modes.add("spread");
  if (valid && whole) {
    if (width === 2) {
      modes.add("points");
      if (rows > 1) modes.add("path");
      if (rows > 2) modes.add("polygon");
    }
    if (width === 3 && p.data.every((row) => row[2]! >= 0)) modes.add("circles");
    if (width === 5 && p.data.every((row) => row[2]! >= 0 && row[3]! >= 0)) {
      modes.add("rotated");
      modes.add("ellipse");
    }
    if (width === 4) {
      if (p.data.every((row) => row[2]! >= 0 && row[3]! >= 0)) modes.add("rect");
      modes.add("segments");
    }
    if (rows === 1) modes.add("graph");
    else if (rows <= 64) modes.add("matrix");
  }
  if (whole && !p.indices) modes.add("values");
  return [...modes];
}

export function asMode(p: DataPreview | undefined, mode?: ViewMode): DataPreview | undefined {
  if (!p || !mode || mode === p.mode || !viewOptions(p).includes(mode)) return p;
  if (mode === "grid" || mode === "spread") return { ...p, [mode]: true };
  const data = p.data.flat().filter((v): v is number => v !== null);
  return {
    ...p,
    mode,
    sourceMode: spatial(p.mode) ? p.mode : undefined,
    count: mode === "graph" ? data.length : p.data.length,
    ...(data.length ? { min: Math.min(...data), max: Math.max(...data) } : {}),
  };
}

export function dataRange(now: DataPreview, other?: DataPreview) {
  const prev = other?.mode === now.mode ? other : undefined;
  const xs = [now.min, now.max, prev?.min, prev?.max].filter((v): v is number => v !== undefined);
  const low = xs.length ? Math.min(...xs) : 0;
  const high = xs.length ? Math.max(...xs) : 1;
  const graph = now.mode === "graph" && !now.spread && !prev?.spread;
  const a = graph ? Math.min(0, low) : low;
  const b = graph ? Math.max(0, high) : high;
  return { min: a, max: b > a ? b : a + 1, length: Math.max(now.count, prev?.count ?? 0, 2) };
}

export function samePreviewAxes(now: DataPreview, old: DataPreview) {
  return (
    now.components?.space === old.components?.space &&
    now.components?.axis === old.components?.axis &&
    (now.frame ?? "camera") === (old.frame ?? "camera") &&
    !!now.slice === !!old.slice &&
    (!now.slice || now.shape.slice(0, -2).join() === old.shape.slice(0, -2).join())
  );
}

export function samePlaneIndices(now?: DataPreview, old?: DataPreview) {
  return !!(
    now?.slice &&
    old?.slice &&
    now.shape.join() === old.shape.join() &&
    now.slice.total === old.slice.total &&
    (now.frame ?? "camera") === (old.frame ?? "camera")
  );
}

export function changedPlanes(now?: DataPreview, old?: DataPreview) {
  const keys = now?.plane_keys,
    previous = old?.plane_keys;
  if (
    !now ||
    !samePlaneIndices(now, old) ||
    !keys ||
    !previous ||
    keys.length !== previous.length ||
    keys.length !== now.slice?.total
  )
    return [];
  return keys.flatMap((key, i) => (previous[i] === key ? [] : [i]));
}

export function previewDifference(now: DataPreview, old?: DataPreview) {
  if (
    !old ||
    !samePreviewAxes(now, old) ||
    now.sampled ||
    old.sampled ||
    now.mode !== old.mode ||
    JSON.stringify(now.slice?.indices) !== JSON.stringify(old.slice?.indices) ||
    now.data.length !== old.data.length
  )
    return;
  if (now.mode !== "matrix" && now.mode !== "graph") return;
  let total = 0,
    changed = 0;
  let peak: { at: string; before: number; after: number; difference: number } | undefined;
  for (const [row, values] of now.data.entries()) {
    if (values.length !== old.data[row].length) return;
    for (const [col, after] of values.entries()) {
      const before = old.data[row][col];
      if (before == null || after == null) return;
      total++;
      if (before === after) continue;
      changed++;
      const difference = Math.abs(after - before);
      if (!peak || difference > peak.difference) {
        peak = {
          at: now.mode === "graph" ? String(col) : row + ", " + col,
          before,
          after,
          difference,
        };
      }
    }
  }
  return { total, changed, peak };
}

export function comparePreviews(now?: DataPreview, old?: DataPreview) {
  if (
    !old ||
    !now ||
    now.mode !== old.mode ||
    !samePreviewAxes(now, old) ||
    now.mode === "values" ||
    !now.count ||
    !old.count
  )
    return false;
  if (spatial(now.mode)) return !now.frame || now.frame === "camera";
  return now.mode === "graph" || !!previewDifference(now, old);
}
