import { said } from "./flowChanges";
import { displayNumber, previewLabel, samePreviewAxes, type DataPreview } from "./preview";
import type { FlowNotice, FlowOverview, Shown } from "./flowData";

import type { ArrayPart } from "./arrayPart";
import type { DatasetImage, OutcomePlace } from "@/api/types";
import { parameterLabel, type TuningSources, type Moved } from "./flowRanges";
import { t, when } from "@/i18n";

export type Box = [number, number, number, number];
export interface Saved {
  signed?: boolean;
  frame?: string;
  color_space?: string;
  planes?: [string, number][];
  preview?: DataPreview;
  sha256?: string;
  mask?: { foreground: number; bounds: Box };
  ext?: string;
  items?: Saved[];
  shape?: number[];
  dtype?: string;
  len?: number;
  min?: number;
  max?: number;
  value?: unknown;
  value_head?: string;
  objects?: number;
  geometry_key?: string;
  color?: string | null;
  notes?: string[];
  marks?: { xywh?: Box; points?: number[][] }[];
}
export interface SampleAnswer {
  label: string;
  attribute: string;
  expected: string | number | boolean;
  actual: string | number | boolean | null;
  match: boolean | null;
}
export interface Result {
  answers?: SampleAnswer[];
  unpaired?: number;
  image_id: string;
  refusal: string | null;
  outputs: Record<string, Saved>;
  samples?: { label: string; box: Box; found: boolean; iou: number }[];
}
export interface RunOption {
  id: string;
  started_at: string;
  write_id: number | null;
  revision: number | null;
  record_id: string | null;
  record_number?: number | null;
  assessment_id?: number | null;
  trial_id?: string | null;
  images: number;
  failed: number;
  reason?: string | null;
  moved?: (Moved & { was?: number })[];
  before?: string;
  way?: { section: string; label: string; name: string | null };
  suggested_before?: string | null;
}
export interface RunAvailability {
  execution: "running" | "done" | "failed";
  coverage: "all" | "partial" | "different";
  processed: number;
  total: number;
  current: boolean;
  draft: string | null;
  in_use: number | null;
  selected: boolean;
  pending_selection: string | null;
  trial: boolean;
  changed_values: boolean;
  actions: Partial<
    Record<
      | "keep"
      | "select"
      | "fork"
      | "python"
      | "results"
      | "repeat"
      | "read"
      | "inspect"
      | "replay"
      | "compare_all",
      { path: string; method: "GET" | "POST" }
    >
  >;
}
export type ReviewMark = OutcomePlace &
  ({ area: ArrayPart; boxes?: never } | { boxes: Box[]; area?: never });
export function requestMark(mark: ReviewMark | undefined, view: OutcomePlace) {
  if (!mark || !view.against || !view.output || view.step) return;
  if (
    mark.run === view.run &&
    mark.against === view.against &&
    mark.image === view.image &&
    mark.output === view.output &&
    mark.channel === view.channel &&
    mark.plane === view.plane &&
    (mark.item ?? 0) === (view.item ?? 0)
  )
    return mark;
}
export interface Outcome extends RunOption {
  parameter?: { at: string; arg: string; call?: string | null; value?: number | null };
  request_mark?: ReviewMark;
  availability?: RunAvailability;
  tuning?: TuningSources;
  notices?: FlowNotice[];
  results: Result[];
  type_source?: "recorded" | "inferred" | "unknown";
  value_specs?: Record<string, { ref: string; info?: string; meaning?: string; unit?: string }>;
  plan_fallback?: boolean;
  fixed_inputs?: number;
  mentions?: { at: string; arg: string; kind: "plan" | "logic"; text: string }[];
  trial: { id: string; variant: number } | null;
}
export interface Pair {
  image: DatasetImage;
  left?: Result;
  right?: Result;
  changed: boolean;
  representation?: boolean;
  failed: boolean;
  missing: boolean;
}

export function trialSummary(after?: Outcome | null, before?: Outcome | null) {
  if (!after) return;
  if (after.way) return wayName(after.way);
  const focus = after.parameter;
  const sameArgument =
    focus &&
    before?.parameter?.at === focus.at &&
    before.parameter.arg === focus.arg &&
    after.write_id != null &&
    after.write_id === before.write_id &&
    after.revision === before.revision;
  const comparable =
    before &&
    (sameArgument ||
      (after.trial && after.trial.id === before.trial?.id) ||
      after.before === before.id);
  const moved = after.moved ?? [];
  const previous = comparable ? (before.moved ?? []) : [];
  const keys = new Map([...previous, ...moved].map((m) => [JSON.stringify([m.at, m.arg]), m]));
  const address = (m: Pick<Moved, "at" | "arg">) =>
    [
      m.at,
      focus?.at === m.at ? focus.call : null,
      parameterLabel(m, after.tuning ?? before?.tuning),
    ]
      .filter(Boolean)
      .join(" ");
  if (!keys.size && focus && focus.value != null) return address(focus) + " = " + focus.value;
  if (!keys.size) return;
  return (
    [...keys.values()]
      .map((m) => {
        const same = (other: Moved) => other.at === m.at && other.arg === m.arg;
        const from = previous.find(same)?.value ?? m.was;
        const to = moved.find(same)?.value ?? m.was;
        if (comparable && from === to) return null;
        return (
          address(m) + " " + (from == null || (before && !comparable) ? "" : from + " → ") + to
        );
      })
      .filter(Boolean)
      .join(" · ") || undefined
  );
}

function wayName(way: NonNullable<RunOption["way"]>) {
  const label = way.label === "now" ? t("way.original") : way.label;
  return [t("way.name", { section: way.section, label }), way.name].filter(Boolean).join(" · ");
}

export function runName(r: RunOption) {
  const name = r.way
    ? wayName(r.way)
    : r.moved?.length
      ? r.moved.length === 1
        ? t("trend.editTitle", { value: r.moved[0].value })
        : t("out.tried")
      : r.revision
        ? t("out.version", { n: r.revision })
        : t("out.writeId", { n: r.write_id ?? "–" });
  const record = r.record_number == null ? "" : t("report.record", { n: r.record_number }) + " · ";
  return (
    record + name + " · " + when(r.started_at) + " · " + t("common.images", { count: r.images })
  );
}
export function previous(runs: RunOption[], run: RunOption) {
  if (run.way) return run.before ?? "";
  if (run.before) return run.before;
  if (run.suggested_before !== undefined) return run.suggested_before ?? "";
  const index = runs.findIndex((r) => r.id === run.id);
  return (
    runs
      .slice(index + 1)
      .find(
        (r) =>
          !r.moved &&
          !r.way &&
          r.images === run.images &&
          r.images > r.failed &&
          r.started_at <= run.started_at &&
          (run.write_id !== null && r.write_id !== null
            ? r.write_id !== run.write_id
            : r.revision !== run.revision),
      )?.id ?? ""
  );
}
export function sameAxes(a: Saved, b: Saved): boolean {
  return (
    (a.frame ?? "camera") === (b.frame ?? "camera") &&
    a.color_space === b.color_space &&
    JSON.stringify(a.planes) === JSON.stringify(b.planes) &&
    (a.preview && b.preview ? samePreviewAxes(a.preview, b.preview) : !!a.preview === !!b.preview)
  );
}

export function sameOutput(a?: Saved, b?: Saved): boolean {
  if (!a || !b) return !a && !b;
  if (a.geometry_key && b.geometry_key) return a.geometry_key === b.geometry_key;
  if (!sameAxes(a, b)) return false;
  if (a.items || b.items) {
    if ((a.len ?? 0) > (a.items?.length ?? 0) || (b.len ?? 0) > (b.items?.length ?? 0))
      return false;
    return (
      a.len === b.len &&
      a.items?.length === b.items?.length &&
      !!a.items?.every((item, i) => sameOutput(item, b.items?.[i]))
    );
  }
  if (a.sha256 || b.sha256)
    return a.sha256 === b.sha256 && a.ext === b.ext && String(a.shape) === String(b.shape);
  return JSON.stringify(a.value) === JSON.stringify(b.value);
}

export function compareColumns(before: Outcome | null, after: Outcome | null) {
  const keys = (run: Outcome | null) =>
    new Set(run?.results.flatMap((r) => Object.keys(r.outputs)));
  const a = keys(before),
    b = keys(after);
  const comparable = !!before && !!after && a.size > 0 && b.size > 0;
  const added = comparable ? [...b].filter((k) => !a.has(k)) : [];
  const removed = comparable ? [...a].filter((k) => !b.has(k)) : [];
  const shared = [...b].filter((k) => a.has(k));
  return { added, removed, shared };
}

export function pairImages(
  images: DatasetImage[],
  before: Outcome | null,
  after: Outcome | null,
): Pair[] {
  const { shared } = compareColumns(before, after);
  const left = new Map(before?.results.map((r) => [r.image_id, r]));
  const right = new Map(after?.results.map((r) => [r.image_id, r]));
  return images.map((image) => {
    const a = left.get(image.image_id),
      b = right.get(image.image_id);
    const representation = shared.some((k) => {
      const first = a?.outputs[k],
        second = b?.outputs[k];
      return (
        !!first?.geometry_key &&
        first.geometry_key === second?.geometry_key &&
        first.sha256 !== second.sha256
      );
    });
    return {
      image,
      left: a,
      right: b,
      representation,
      missing: !b || (!!before && !a),
      failed: !!(a?.refusal || b?.refusal),
      changed: !!(
        a &&
        b &&
        (a.refusal !== b.refusal || shared.some((k) => !sameOutput(a.outputs[k], b.outputs[k])))
      ),
    };
  });
}
export function count(out?: Saved) {
  if (out?.preview) {
    const p = out.preview;
    if (["rect", "rotated", "ellipse", "segments", "circles", "points"].includes(p.mode))
      return p.count;
    return;
  }
  return out?.objects ?? out?.len ?? (Array.isArray(out?.value) ? out.value.length : undefined);
}

export function readings(out?: Saved): Record<string, number | null> | undefined {
  const value = out?.value;
  if (!value || Array.isArray(value) || typeof value !== "object") return;
  const entries = Object.entries(value);
  if (
    !entries.length ||
    entries.length > 4 ||
    entries.some(([key, n]) => key.length > 16 || (n !== null && !Number.isFinite(n)))
  )
    return;
  return value as Record<string, number | null>;
}

export function measurementLabel(out?: Saved, info?: string): string | undefined {
  const fields = readings(out);
  if (!fields) return;
  const { count, dx, dy } = fields;
  if (
    info === "translation_estimate" &&
    typeof count === "number" &&
    "dx" in fields &&
    "dy" in fields
  ) {
    const matches = t("out.matches", { n: count });
    if (dx === null || dy === null) return matches + " · " + t("out.noShift");
    const x = t(dx < 0 ? "out.leftShift" : "out.rightShift", { n: displayNumber(Math.abs(dx)) });
    const y = t(dy < 0 ? "out.upShift" : "out.downShift", { n: displayNumber(Math.abs(dy)) });
    return (
      matches +
      " · " +
      (dx || dy ? [dx && x, dy && y].filter(Boolean).join(" ") : t("out.stationary"))
    );
  }
  return Object.entries(fields)
    .map(([key, n]) => key + " " + displayNumber(n))
    .join(" · ");
}

export function outputValueLabel(out?: Saved): string {
  if (!out) return "—";
  if (out.preview) return previewLabel(out.preview);
  if (out.signed) return displayNumber(out.min) + " … " + displayNumber(out.max);
  if (out.items) return t("out.pictures", { n: out.len ?? out.items.length });
  if (out.objects !== undefined) return t("out.count", { n: out.objects });
  if (out.mask) return t("logic.pixels", { n: out.mask.foreground.toLocaleString() });
  if (out.shape) return out.shape.slice(0, 2).reverse().join(" × ") + " " + (out.dtype ?? "");
  if (
    Array.isArray(out.value) &&
    out.value.length > 0 &&
    out.value.length <= 6 &&
    out.value.every((x) => typeof x === "string" && x.length <= 32)
  ) {
    return out.value.map((item) => item || "(" + t("out.emptyText") + ")").join(" · ");
  }
  const n = count(out);
  if (n !== undefined) return t("out.count", { n });
  if (typeof out.value === "number") return String(Number(out.value.toPrecision(7)));
  if (out.value === undefined) return out.value_head?.slice(0, 38) ?? "—";
  const compact = measurementLabel(out);
  if (compact) return compact;
  return typeof out.value === "object" && out.value !== null
    ? t("out.fields", { n: Object.keys(out.value).length })
    : said(out.value);
}
export function total(result?: Result, name?: string): number | undefined {
  if (!result || result.refusal) return;
  const outputs = name ? [result.outputs[name]] : Object.values(result.outputs);
  const values = outputs
    .filter((v) => !v?.items && (name || v?.objects !== undefined))
    .map(count)
    .filter((n) => n !== undefined);
  if (values.length) return values.reduce((a, b) => a + b, 0);
}
export function amount(result?: Result, name?: string): string {
  if (!result) return "—";
  if (result.refusal) return t("out.failed");
  if (name && result.outputs[name]?.preview) return outputValueLabel(result.outputs[name]);
  const sum = total(result, name);
  if (sum !== undefined) return t("out.count", { n: sum });
  return outputValueLabel(name ? result.outputs[name] : Object.values(result.outputs)[0]);
}
export function totals(run: Outcome | null, name?: string) {
  const rows = run?.results.filter((r) => !r.refusal) ?? [];
  if (name && rows.some((r) => r.outputs[name]?.items)) {
    return t("out.pictures", { n: rows.reduce((n, r) => n + (r.outputs[name]?.len ?? 0), 0) });
  }
  if (name && !rows.some((r) => r.outputs[name])) return "—";
  if (name && rows.length && rows.every((r) => r.outputs[name]?.mask)) {
    return t("logic.pixels", {
      n: rows.reduce((n, r) => n + r.outputs[name].mask!.foreground, 0).toLocaleString(),
    });
  }
  const numbers = rows.flatMap((r) => total(r, name) ?? []);
  if (numbers.length) return t("out.count", { n: numbers.reduce((a, b) => a + b, 0) });
  const scalars = rows
    .map((r) => (name ? r.outputs[name] : Object.values(r.outputs)[0])?.value)
    .filter((v) => typeof v === "number");
  if (scalars.length)
    return t("out.avg", {
      n: Number((scalars.reduce((a, b) => a + b, 0) / scalars.length).toPrecision(6)),
    });
  return t("out.pictures", { n: rows.filter((r) => !name || !!r.outputs[name]).length });
}
export interface Mark {
  name: string;
  index: number;
  points?: string;
  box?: Box;
}
function tuple(value: unknown, n: number): value is number[] {
  return Array.isArray(value) && value.length === n && value.every(Number.isFinite);
}
export function shapes(result?: Result, name?: string): Mark[] {
  return Object.entries(result?.outputs ?? {}).flatMap(([key, output], index) => {
    if (name && key !== name) return [];

    if (output.frame && output.frame !== "camera") return [];
    const vals = output.marks;
    return (Array.isArray(vals) ? vals : [vals]).flatMap((v): Mark[] => {
      const rect = v?.xywh;
      if (tuple(rect, 4) && rect[2] > 0 && rect[3] > 0)
        return [{ name: key, index, box: rect as Box }];
      const points = v?.points;
      if (Array.isArray(points) && points.length > 2 && points.every((p) => tuple(p, 2))) {
        return [{ name: key, index, points: points.map((p) => p.join(",")).join(" ") }];
      }
      return [];
    });
  });
}
export const colors = ["#00e5ff", "#ffae35", "#fa74d0", "#78f583", "#f9735c", "#a19bff"];

export function sampleStats(run: Outcome | null) {
  const examples = run?.results.flatMap((r) => r.samples ?? []) ?? [];
  return {
    found: examples.filter((o) => o.found).length,
    total: examples.length,
    iou: examples.length
      ? Number(((examples.reduce((n, o) => n + o.iou, 0) * 100) / examples.length).toFixed(3))
      : 0,
  };
}

export function outputChoice(results: Result[], keys: string[]) {
  const has = (k: string, predicate: (s: Saved) => boolean) =>
    results.some((r) => r.outputs[k] !== undefined && predicate(r.outputs[k]));
  const shapes = keys.filter((k) =>
    has(k, (s) => s.objects !== undefined && !s.preview && (!s.frame || s.frame === "camera")),
  );
  const pictures = keys.filter((k) =>
    has(
      k,
      (s) =>
        !!s.items ||
        (!!s.shape &&
          s.objects === undefined &&
          s.shape.length >= 2 &&
          Math.min(s.shape[0], s.shape[1]) >= 4),
    ),
  );
  const charts = keys.filter((k) => has(k, (s) => !!s.preview));
  const numbers = keys.filter((k) => has(k, (s) => typeof s.value === "number"));
  const scalar =
    keys.length > 0 &&
    keys.every((k) => has(k, (s) => ["number", "boolean", "string"].includes(typeof s.value)));
  return {
    scalar,
    overlay: shapes.length > 1,
    primary:
      shapes.length > 1
        ? undefined
        : (shapes[0] ?? pictures[0] ?? charts[0] ?? numbers[0] ?? keys[0]),
  };
}

export function sourceOf(run: RunOption, overview: FlowOverview | null): Shown | null {
  if (!overview || (run.way && run.way.label !== "now")) return null;
  if (run.revision) return run.revision;
  if (!run.write_id) return null;
  if (overview.draft?.write_id === run.write_id) return "draft";
  const worker = overview.proposals.find((d) => d.write_id === run.write_id);
  return worker ? `worker:${worker.draft}` : null;
}

export function defaultTable(pairs: Pair[], keys: string[], comparing: boolean) {
  const metric = keys.some((k) =>
    pairs.some((p) => ["number", "string", "boolean"].includes(typeof p.right?.outputs[k]?.value)),
  );
  if (!metric) return false;
  if (!comparing) return !keys.some((k) => pairs.some((p) => !!p.right?.outputs[k]?.preview));
  return !pairs.some((p) =>
    keys.some((k) => {
      const old = p.left?.outputs[k],
        current = p.right?.outputs[k];
      return (
        !!(
          old?.preview ||
          current?.preview ||
          old?.marks ||
          current?.marks ||
          old?.items ||
          current?.items ||
          old?.shape ||
          current?.shape
        ) && !sameOutput(old, current)
      );
    }),
  );
}

export function matchMarks(left: Mark[], right: Mark[]) {
  const key = (m: Mark) => JSON.stringify([m.name, m.box, m.points]);
  const remaining = new Map<string, Mark[]>();
  for (const mark of left) {
    const k = key(mark);
    const entries = remaining.get(k) ?? [];
    entries.push(mark);
    remaining.set(k, entries);
  }
  const added: Mark[] = [],
    same: Mark[] = [];
  for (const mark of right) {
    (remaining.get(key(mark))?.pop() ? same : added).push(mark);
  }
  return { same, removed: [...remaining.values()].flat(), added };
}

export function initialPair(pairs: Pair[]) {
  const highlight = pairs.find((p) => p.failed || p.changed);
  if (highlight) return highlight;
  return (
    pairs.find((p) => Object.values(p.right?.outputs ?? {}).some((v) => v.mask?.foreground)) ??
    pairs.find((p) => p.right) ??
    pairs[0]
  );
}

export function resultFile(
  dataset: string,
  run: string,
  image: string,
  output: string,
  item: number,
  view?: "overlay" | "binary" | "preview",
) {
  const params = new URLSearchParams({ image, output, item: String(item) });
  if (view) params.set("view", view);
  return (
    "/v1/datasets/" + dataset + "/flow/outcomes/" + encodeURIComponent(run) + "/file?" + params
  );
}

export function fitsMask(out: Saved | undefined, image?: DatasetImage) {
  return (
    !!image &&
    !!out?.mask &&
    (!out.frame || out.frame === "camera") &&
    out.shape?.[0] === image.height &&
    out.shape[1] === image.width
  );
}

export function zoomRegion(width: number, height: number, shape: number[], bounds: Box) {
  const [h, w] = shape,
    [x, y, bw, bh] = bounds;
  if (!width || !height || !w || !h || !bw || !bh) return { scale: 1, x: 0, y: 0 };
  const fit = Math.min(width / w, height / h);
  const scale = Math.min(16, Math.max(1, (0.77 * Math.min(width / bw, height / bh)) / fit));
  const cx = width / 2 + (x + bw / 2 - w / 2) * fit;
  const cy = height / 2 + (y + bh / 2 - h / 2) * fit;
  const place = (size: number, center: number) =>
    Math.max(size * (1 - scale), Math.min(0, size / 2 - center * scale));
  return { scale, x: place(width, cx), y: place(height, cy) };
}

export function checkedAnswers(pairs: Pair[], side: "left" | "right") {
  const all = pairs.filter((p) => p[side]?.answers?.length);
  const issues = all.filter((p) => p[side]?.answers?.some((a) => !a.match));
  const checks = all.flatMap((p) => p[side]!.answers!);
  const stats = { same: checks.filter((a) => a.match).length, total: checks.length };
  return { all, issues, stats };
}
