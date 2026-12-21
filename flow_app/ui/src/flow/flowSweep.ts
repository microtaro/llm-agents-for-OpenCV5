import type { Moved } from "./flowRanges";
import type { Box, Finding } from "@/flow/flowChanges";

export interface SweepRow {
  value: number;
  ok: number;
  failed: number;

  changed: number;
  changed_images: string[];
  failures: { image: string; why: string }[];

  counts: Record<string, [number, number]>;

  refused?: string[];
}

export interface FlowSweep {
  held?: (Moved & { was: number })[];
  kept?: string;
  at: string;
  arg: string;
  now: number;
  images: number;
  seconds: number;
  values: SweepRow[];

  steady: [number, number] | null;

  all_ok: [number, number] | null;

  best?: { value: number; ok: number };
}

export type SweepCell = "steady" | "changed" | "failed";

export function sweepCell(row: SweepRow): SweepCell {
  if (row.failed > 0) return "failed";
  return row.changed > 0 ? "changed" : "steady";
}

export function valuesAround(now: number): number[] {
  const whole = Number.isInteger(now);
  const step = whole ? Math.max(1, Math.round(Math.abs(now) * 0.1)) : Math.abs(now) * 0.1 || 0.1;
  const out: number[] = [];
  for (let k = -4; k <= 4; k++) {
    const value = whole ? now + k * step : Number((now + k * step).toPrecision(6));
    if (now >= 0 && value < 0) continue;
    out.push(value);
  }
  return out;
}

export function valuesFrom(text: string): number[] | null {
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const parts = text
    .normalize("NFKC")
    .replaceAll("\u2212", "-")
    .split(/[\s,\u3001]+/)
    .filter(Boolean);
  if (!parts.length || parts.length > 15 || !parts.every((v) => number.test(v))) return null;
  const values = parts.map(Number);
  return values.every(Number.isFinite) ? [...new Set(values)].sort((a, b) => a - b) : null;
}

export function sweepSuggestions(
  now: number,
  tried?: number,
  stride?: number,
  byte = false,
): number[] {
  const spacing = stride && Number.isFinite(stride) && stride > 0 ? stride : undefined;
  const align = (v: number) => {
    if (v === now || v === tried) return v;
    const step = spacing ?? (Number.isInteger(now) && Number.isInteger(tried) ? 1 : undefined);
    return Number((step ? now + Math.round((v - now) / step) * step : v).toPrecision(12));
  };
  const values =
    tried !== undefined && tried !== now
      ? [
          now,
          ...[1, 2, 3]
            .map((i) => align(now + ((tried - now) * i) / 4))
            .filter((v) => v > Math.min(now, tried) && v < Math.max(now, tried)),
          tried,
        ]
      : valuesAround(now)
          .map(align)
          .filter((v) => (!byte || (v >= 0 && v <= 255)) && (now < 0 || v >= 0));
  return [...new Set([...values, now])].filter(Number.isFinite).sort((a, b) => a - b);
}

export interface SweepTiles {
  show: string | null;
  images: string[];
  values: number[];
  folder: string;
}

export interface SweepStep {
  call: string | null;
  does: string | null;
  section: { id: string; name: string } | null;
}

export interface SweepVariant {
  number: number;
  label: string;
  change?: { value: number };
  run: { id: string; started_by?: string } | null;
}

export interface KeptSweep extends FlowSweep {
  identical_outputs?: number[][];
  probes?: {
    value: number;
    holds: boolean;
    missing: string[];
    failed: string[];
    why?: string | null;
  }[];
  sheet?: { image: string; values: number[]; images: string[]; show: string };
  image_labels?: Record<string, string>;
  id: string;
  swept_by: string;

  flow: string | null;
  write_id: number | null;
  revision?: number | null;
  swept_at: string;
  step?: SweepStep;
  tiles?: SweepTiles;
  variants?: SweepVariant[];

  holds?: [number, number] | null;
  stride?: number;
  survey?: string;
}

export interface TrialImage {
  image_id: string;
  values: {
    value: number;
    variant: number;
    objects: Record<string, number>;
    boxes: Record<string, Box[]>;
    refusal: string | null;
  }[];
  colors: Record<string, string>;
}

export interface Concern {
  key: string;
  imageId: string;
  image: string;
  box: Box | null;
  text: string | null;

  value: number | null;

  changedAt: number[];
  by: string | null;
  at: string | null;
}

export function concernsOf(
  sweep: KeptSweep,
  findings: Finding[],
  images: { image_id: string; name: string }[],
): Concern[] {
  const valueOf = (variant: number) => {
    const v = sweep.variants?.find((x) => x.number === variant);
    const value = v?.change?.value ?? Number(v?.label);
    return Number.isFinite(value) ? value : null;
  };
  const nameOf = new Map(images.map((i) => [i.image_id, i.name]));
  const said = findings
    .filter((f) => f.trial?.id === sweep.id)
    .reverse()
    .map((f) => ({
      key: f.id,
      imageId: f.image_id,
      image: nameOf.get(f.image_id) ?? f.image_id,
      box: f.box,
      text: f.text,
      value: valueOf(f.trial!.variant),
      changedAt: [],
      by: f.found_by,
      at: f.found_at,
    }));
  if (said.length > 0) return said;
  const idOf = new Map(images.map((i) => [i.name, i.image_id]));
  const changedAt = new Map<string, number[]>();
  for (const row of sweep.values) {
    const moved = new Set([...row.changed_images, ...row.failures.map((f) => f.image)]);
    for (const name of moved) changedAt.set(name, [...(changedAt.get(name) ?? []), row.value]);
  }
  const order = images.map((i) => i.name);
  return [...changedAt]
    .filter(([name]) => idOf.has(name))
    .sort((a, b) => b[1].length - a[1].length || order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([name, values]) => ({
      key: `changed-${name}`,
      imageId: idOf.get(name)!,
      image: name,
      box: null,
      text: null,
      value: null,
      changedAt: values,
      by: null,
      at: null,
    }));
}

export function imageConcern(sweep: KeptSweep, image: { image_id: string; name: string }): Concern {
  return {
    key: `image-${image.image_id}`,
    imageId: image.image_id,
    image: image.name,
    box: null,
    text: null,
    value: null,
    changedAt: sweep.values
      .filter(
        (row) =>
          row.changed_images.includes(image.name) ||
          row.failures.some((f) => f.image === image.name),
      )
      .map((row) => row.value),
    by: null,
    at: null,
  };
}

export type BoxState = "both" | "new" | "gone";

export function boxesAgainst(at: Box[], base: Box[]): { box: Box; state: BoxState }[] {
  const matched = new Set<number>();
  const out: { box: Box; state: BoxState }[] = at.map((box) => {
    const i = base.findIndex((other, j) => !matched.has(j) && overlap(box, other) >= 0.5);
    if (i < 0) return { box, state: "new" };
    matched.add(i);
    return { box, state: "both" };
  });
  base.forEach((box, j) => {
    if (!matched.has(j)) out.push({ box, state: "gone" });
  });
  return out;
}

export function changedSpots(seen: TrialImage, now: number, gap = 24): Box[] {
  const base = seen.values.find((v) => v.value === now);
  if (!base) return [];
  const moved = new Map<string, Box>();
  for (const v of seen.values) {
    if (v.value === now) continue;
    for (const name of Object.keys(seen.colors)) {
      for (const { box, state } of boxesAgainst(v.boxes[name] ?? [], base.boxes[name] ?? []))
        if (state !== "both") moved.set(box.join(","), box);
    }
  }
  let spots = [...moved.values()];
  for (let joined = true; joined;) {
    joined = false;
    const out: Box[] = [];
    for (const box of spots) {
      const i = out.findIndex((o) => near(o, box, gap));
      if (i < 0) out.push(box);
      else {
        out[i] = around(out[i], box);
        joined = true;
      }
    }
    spots = out;
  }
  return spots.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function near(a: Box, b: Box, gap: number): boolean {
  return (
    a[0] - gap <= b[0] + b[2] &&
    b[0] - gap <= a[0] + a[2] &&
    a[1] - gap <= b[1] + b[3] &&
    b[1] - gap <= a[1] + a[3]
  );
}

export function around(a: Box, b: Box): Box {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
}

export function inside(box: Box, spot: Box): boolean {
  const x = box[0] + box[2] / 2;
  const y = box[1] + box[3] / 2;
  return x >= spot[0] && x <= spot[0] + spot[2] && y >= spot[1] && y <= spot[1] + spot[3];
}

function overlap(a: Box, b: Box): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const both = w * h;
  return both / (a[2] * a[3] + b[2] * b[3] - both);
}

export function nearPlace(box: Box, width: number, height: number): Box {
  const pad = Math.max(48, Math.max(box[2], box[3]));
  const x = Math.max(0, box[0] - pad);
  const y = Math.max(0, box[1] - pad);
  return [
    x,
    y,
    Math.min(width, box[0] + box[2] + pad) - x,
    Math.min(height, box[1] + box[3] + pad) - y,
  ];
}

export function rangeRun(
  sweep: FlowSweep,
): { kind: "steady" | "all_ok"; low: number; high: number } | null {
  if (sweep.steady) return { kind: "steady", low: sweep.steady[0], high: sweep.steady[1] };
  if (sweep.all_ok) return { kind: "all_ok", low: sweep.all_ok[0], high: sweep.all_ok[1] };
  return null;
}

export type RangeMark = "below" | "low" | "middle" | "high" | "above";

export interface RangeRow {
  value: number;
  mark: RangeMark | null;
}

export function rangeRows(sweep: FlowSweep, all = false): RangeRow[] {
  const values = sweep.values.map((r) => r.value);
  const run = rangeRun(sweep);
  const marks = new Map<number, RangeMark>();
  if (run) {
    const low = values.indexOf(run.low);
    const high = values.indexOf(run.high);
    const half = (run.low + run.high) / 2;
    let middle = low;
    for (let i = low; i <= high; i++)
      if (Math.abs(values[i] - half) < Math.abs(values[middle] - half)) middle = i;
    if (low > 0) marks.set(low - 1, "below");
    marks.set(low, "low");
    if (middle !== low && middle !== high) marks.set(middle, "middle");
    marks.set(high, "high");
    if (high < values.length - 1) marks.set(high + 1, "above");
  }
  const shown = all
    ? values.map((_, i) => i)
    : run
      ? [...marks.keys()].sort((a, b) => a - b)
      : [...new Set([0, values.indexOf(sweep.now), values.length - 1])].sort((a, b) => a - b);
  return shown.map((i) => ({ value: values[i], mark: marks.get(i) ?? null }));
}

export function rangeImages(sweep: KeptSweep, rows: RangeRow[], all = false): string[] {
  const kept = sweep.tiles?.images ?? [];
  if (all) return kept;
  const shown = new Set(rows.map((r) => r.value));
  const moved = new Set(
    sweep.values
      .filter((r) => shown.has(r.value))
      .flatMap((r) => [...r.changed_images, ...r.failures.map((f) => f.image)]),
  );
  return [...kept.filter((n) => moved.has(n)), ...kept.filter((n) => !moved.has(n))].slice(0, 6);
}

export function pictureOrder(sweep: KeptSweep): string[] {
  const kept = sweep.tiles?.images ?? [];
  const moved = new Set(
    sweep.values.flatMap((r) => [...r.changed_images, ...r.failures.map((f) => f.image)]),
  );
  return [...kept.filter((n) => moved.has(n)), ...kept.filter((n) => !moved.has(n))];
}

export function largeTileUrl(
  datasetId: string,
  sweep: KeptSweep,
  value: number,
  image: string,
): string {
  const query = new URLSearchParams({ value: String(value), image });
  return `/v1/datasets/${datasetId}/flow/trials/${encodeURIComponent(sweep.id)}/picture?${query}`;
}

export function latestSweeps(sweeps: KeptSweep[]): { sweep: KeptSweep; times: number }[] {
  const out = new Map<string, { sweep: KeptSweep; times: number }>();
  for (const sweep of sweeps) {
    const key = `${sweep.flow}\u0000${sweep.at}\u0000${sweep.arg}`;
    const had = out.get(key);
    if (had) had.times += 1;
    else out.set(key, { sweep, times: 1 });
  }
  return [...out.values()];
}

export function tileUrl(
  tiles: SweepTiles,
  value: number,
  image: string,
  size = 256,
): string | null {
  const i = tiles.values.indexOf(value);
  const j = tiles.images.indexOf(image);
  if (i < 0 || j < 0) return null;
  return `/v1/flow/files?path=${encodeURIComponent(`${tiles.folder}/${i}-${j}.jpg`)}&size=${size}&jpeg=1`;
}
