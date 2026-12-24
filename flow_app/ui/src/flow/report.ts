import { t } from "@/i18n";
import type { Applicability, DatasetImage, PlanRequest } from "@/api/types";
import type { Activity, Investigation, ReportFacts, WorkFinding } from "./development";
import type { ReportTab, Route } from "@/lib/route";
import type { FlowRun, Shown } from "./flowData";
import type { Assessment } from "./flowStudy";
import {
  compareColumns,
  measurementLabel,
  outputValueLabel,
  sameAxes,
  sameOutput,
  fitsMask,
  type Box,
  type Outcome,
  type Result,
  type RunOption,
  type Saved,
} from "./outcomes";
import { matchesVersion } from "./runPlan";
import { mainOutputs, type OutputRole } from "./outputRoles";

export type Baseline = {
  id: string;
  number: number | null;
  source: "report" | "parent";
  before_tuning?: boolean;
};
type Purpose = "target" | "observe" | "preserve";
export type ReportRegion = { box: Box; label?: string; observation?: string; purpose?: Purpose };
export interface OutputCheck {
  output: string;
  purpose?: Purpose;
  state: "met" | "issue" | "unchecked";
  image_id?: string | null;
  observation: string;
  regions?: ReportRegion[];
}
export interface Evaluation extends Omit<Assessment, "choices" | "run" | "write" | "inspections"> {
  choices?: Assessment["choices"];
  facts?: ReportFacts;
  goals?: Activity[];
  findings?: WorkFinding[];
  interrupted?: boolean;
  request?: string | null;
  edition?: number;
  baseline?: Baseline | null;
  answer?: string | null;
  crops?: { image_id: string; output: string; box: Box }[];
  coverage?: {
    registration: number | null;
    tuning: number | null;
    evaluation: number | null;
    observed: string[];
  };
  report?: {
    investigations?: Investigation[];
    maintenance?: string;
    applicability?: Applicability;
    registration_images?: string[];
    registration_steps?: { images: string[]; reason: string }[];
    tuning_images?: string[];
    evaluation_images?: string[];
    summary: string;
    checks: OutputCheck[];
    next_check: string;
  };
}
export interface Report {
  output_roles?: OutputRole[];
  unassessed?: Pick<ReportFacts, "outputs" | "processed" | "images"> | null;
  requests?: PlanRequest[];
  scope?: {
    planned?: Applicability | null;
    departures?: { words: string | null; instead: string; why: string }[];
    notes?: { text: string; created_at: string }[];
    references?: string[];
    fixed?: Record<string, string>;
    dictionaries: { path: string; name: string; count: number; samples: number; letters: string }[];
  };
  run: string;
  number: number | null;
  plan_revision: number | null;
  same_plan: boolean | null;
  goal: string | null;
  request?: string | null;
  interrupted?: boolean;
  descriptions?: Record<string, string>;
  outputs: { name: string; description: string; check: string }[];
  labels: string[];
  answer: string | null;
  baseline: Baseline | null;
  image?: string | null;
  output?: string | null;
  findings: {
    image_id: string;
    step?: string;
    text: string;
    box?: Box;
    author?: WorkFinding["author"];
  }[];
  reviews: Evaluation[];
}

export function reportTab(route: Route): ReportTab {
  if (route.screen !== "flow") return "overview";
  return (
    route.tab ??
    (route.research === "progress"
      ? "history"
      : route.research === "study" || !!route.comparison || route.latestOutput != null
        ? "parameters"
        : "overview")
  );
}

export function reportRun(
  runs: RunOption[],
  current: FlowRun | null,
  shown: Shown | null,
  write?: number | null,
) {
  const version = runs.filter(
    (r) => !r.trial_id && !r.way && !r.moved && matchesVersion(r, shown, write),
  );
  const reviewed = version.reduce<RunOption | undefined>(
    (last, r) => ((r.assessment_id ?? 0) > (last?.assessment_id ?? 0) ? r : last),
    undefined,
  );
  return reviewed?.id ?? (current?.state === "done" ? current.id : version[0]?.id);
}

export function reportExample(data: Report, review?: Evaluation): Report {
  if (!review) return data;
  const edition =
    !review.findings && review.interrupted == null
      ? data
      : {
          ...data,
          interrupted: review.interrupted ?? data.interrupted,
          findings: review.findings?.filter((n) => n.run === data.run) ?? data.findings,
        };
  if (!review.report && review.answer) return edition;
  const checks = review.report?.checks.filter((c) => c.image_id) ?? [];
  const example =
    checks.find((c) => c.purpose === "target") ??
    checks.find((c) => c.state === "issue") ??
    checks.find((c) => c.state === "unchecked") ??
    checks[0];
  return { ...edition, image: example?.image_id, output: example?.output };
}

export function recordLabel(number?: number | null) {
  return number == null ? t("report.execution") : t("report.record", { n: number });
}

export function reportLabels(data: Report, review: Evaluation | undefined, runs: RunOption[]) {
  const baseline = review ? review.baseline : data.baseline;
  const ordinary = runs.filter((r) => !r.trial_id && !r.way && !r.moved);
  const latestAssessment = Math.max(0, ...ordinary.map((r) => r.assessment_id ?? 0));
  const current =
    review?.id === latestAssessment
      ? "report.latestReport"
      : !review && ordinary[0]?.id === data.run
        ? "report.latestRun"
        : baseline?.before_tuning
          ? "report.afterTuning"
          : "report.thisResult";
  const previous = baseline?.before_tuning
    ? "report.beforeTuning"
    : baseline?.source === "parent"
      ? "report.parent"
      : "report.reference";
  return {
    current: t(current, { label: recordLabel(data.number) }),
    previous: t(previous, { label: recordLabel(baseline?.number) }),
  };
}
export function assessmentColor(status?: string | null) {
  if (status === "verified") return "text-annotated-ink";
  if (status === "reject" || status === "failed") return "text-failed";
  return "text-processing-ink";
}

export function resultStatus(after: Outcome, data: Report, review?: Evaluation) {
  if (
    after.failed ||
    after.results.some((r) => r.refusal) ||
    after.availability?.execution === "failed"
  )
    return "failed";
  if (data.interrupted) return "interrupted";
  if (
    !after.images ||
    !after.results.length ||
    !after.results.some((row) => Object.keys(row.outputs).length)
  )
    return "empty";
  if (after.availability && after.availability.coverage !== "all")
    return after.availability.coverage;
  if (after.results.length !== after.images) return "partial";
  if (data.same_plan === false) return "old";
  if (data.outputs.some((o) => after.results.some((r) => !r.outputs[o.name]))) return "missing";
  if (review) return review.status;
  return data.answer ? "message" : "unassessed";
}

function outputRank(report: Report, review: Evaluation | undefined, name: string, value?: Saved) {
  const check = review?.report?.checks.find((c) => c.output === name);
  if (check?.purpose === "target") return -2;
  if (check?.state === "issue") return -1;
  if (check?.state === "unchecked") return 0;
  if (
    report.outputs.some((o) => o.name === name) ||
    report.labels.some((l) => l === name || name.startsWith(l + "[")) ||
    review?.checked_outputs.includes(name)
  )
    return 1;
  if (typeof value?.value === "boolean" || typeof value?.value === "string") return 2;
  if (name === report.output || typeof value?.value === "number" || value?.objects != null)
    return 3;
  return 4;
}

export function summarize(run: Outcome, before: Outcome | null, data: Report, review?: Evaluation) {
  const earlier = new Map(before?.results.map((r) => [r.image_id, r]));
  const { added, removed, shared } = compareColumns(before, run);
  const keys = new Set([
    ...data.outputs.map((o) => o.name),
    ...(review?.report?.checks.map((c) => c.output) ?? []),
    ...run.results.flatMap((r) => Object.keys(r.outputs)),
  ]);
  const good = run.results.filter((r) => !r.refusal);
  const paired = good.filter((r) => {
    const old = earlier.get(r.image_id);
    return old && !old.refusal;
  });
  const columns = [...keys]
    .map((name) => {
      const rows = good.filter((r) => r.outputs[name] != null);
      const values = rows.map((r) => r.outputs[name]);
      const deltas = shared.includes(name)
        ? paired.filter((r) => !sameOutput(earlier.get(r.image_id)?.outputs[name], r.outputs[name]))
        : [];

      const check = review?.report?.checks.find((c) => c.output === name);
      const example =
        rows.find((r) => r.image_id === check?.image_id) ??
        rows.find((r) => r.image_id === data.image && (!data.output || name === data.output)) ??
        deltas.find((r) => r.outputs[name] != null) ??
        rows.find((r) => (r.outputs[name].objects ?? 0) > 0) ??
        rows[0];
      return {
        name,
        check,
        values,
        example,
        deltas,
        rank: outputRank(data, review, name, values[0]),
        added: added.includes(name),
        shared:
          shared.includes(name) &&
          paired.some((r) => r.outputs[name] || earlier.get(r.image_id)?.outputs[name]),
        total: good.length,
      };
    })
    .sort((a, b) => a.rank - b.rank);

  const primary = columns.filter((c) => c.rank <= 1);
  const focus = primary.length ? primary : columns;
  const compared = focus.filter((c) => c.shared);
  const changed = new Set(compared.flatMap((c) => c.deltas.map((row) => row.image_id)));

  const complete =
    focus.length > 0 &&
    focus.length === compared.length &&
    paired.every((r) =>
      focus.every((c) => r.outputs[c.name] && earlier.get(r.image_id)?.outputs[c.name]),
    );
  return {
    columns,
    earlier,
    changed,
    removed,
    paired: paired.length,
    good,
    compared,
    focus,
    complete,
  };
}
export type Column = ReturnType<typeof summarize>["columns"][number];

export function reportChoices(columns: Column[], data: Report, selected?: string) {
  const names = mainOutputs(data.output_roles).map((o) => o.name);
  const main = names.flatMap((name) => columns.find((c) => c.name === name) ?? []);
  const choices = data.output_roles?.length ? main : columns;
  const active =
    columns.find((c) => c.name === selected) ??
    choices.find((c) => c.check?.purpose === "target") ??
    choices.find((c) => c.check?.state === "issue") ??
    choices.find((c) => c.check?.state === "unchecked") ??
    choices.find((c) => c.name === data.output) ??
    choices.find((c) => data.output_roles?.some((r) => r.name === c.name && r.role === "final")) ??
    choices[0] ??
    columns[0];
  const visible = choices.slice(0, 4);
  if (active && choices.includes(active) && !visible.includes(active))
    visible[visible.length - 1] = active;
  return { names, active, visible };
}

export function outputRows(
  col: Column,
  { good, earlier }: ReturnType<typeof summarize>,
  images: DatasetImage[],
) {
  const inputs = new Map(images.map((image) => [image.image_id, image]));
  const changed = new Set(col.deltas.map((row) => row.image_id));
  return good.map((row) => {
    const id = row.image_id;
    const old = earlier.get(id);
    const image = inputs.get(id);
    return {
      id,
      image,
      row,
      name: image?.name ?? id,
      value: row.outputs[col.name] as Saved | undefined,
      previous: old && !old.refusal ? old.outputs[col.name] : undefined,
      changed: changed.has(id),
    };
  });
}
export type OutputRow = ReturnType<typeof outputRows>[number];

export function nativePicture(value?: Saved): value is Saved & { shape: number[] } {
  return !!(
    value?.sha256 &&
    value.ext === "png" &&
    value.shape?.[0] &&
    value.shape[1] &&
    !value.signed &&
    !value.preview &&
    !value.marks &&
    (!value.color_space || ["bgr", "bgra"].includes(value.color_space))
  );
}

export function samePictureFrame(a?: Saved, b?: Saved) {
  return !!(
    nativePicture(a) &&
    nativePicture(b) &&
    sameAxes(a, b) &&
    a.shape[0] === b.shape[0] &&
    a.shape[1] === b.shape[1]
  );
}

export function orderRegions(areas: ReportRegion[]) {
  const rank = { target: 0, observe: 1, preserve: 2 };

  const explicit = areas.some((area) => area.purpose);
  return [...areas].sort((a, b) =>
    explicit
      ? (a.purpose ? rank[a.purpose] : 3) - (b.purpose ? rank[b.purpose] : 3)
      : a.box[1] - b.box[1] || a.box[0] - b.box[0],
  );
}

export function reportRegions(col: Column, row: OutputRow, review?: Evaluation): ReportRegion[] {
  if (!nativePicture(row.value)) return [];
  const [height, width] = row.value.shape;

  const named = col.check?.image_id === row.id && col.check.regions;
  const regions =
    named && named.length
      ? named
      : (review?.crops ?? [])
          .filter((c) => c.output === col.name && c.image_id === row.id)
          .map(({ box }) => ({ box }));
  return orderRegions(
    regions.filter(({ box }) => {
      const [x, y, w, h] = box;
      return (
        box.length === 4 &&
        box.every(Number.isSafeInteger) &&
        x >= 0 &&
        y >= 0 &&
        w > 0 &&
        h > 0 &&
        x + w <= width &&
        y + h <= height
      );
    }),
  );
}

export function outputSummary(values: Saved[], info?: string): string {
  if (!values.length) return t("report.missing");
  const first = measurementLabel(values[0], info) ?? outputValueLabel(values[0]);
  if (values.length === 1) return first;
  if (values.every((v) => v.mask)) {
    const counts = values.map((v) => v.mask!.foreground);
    const low = counts.reduce((a, b) => Math.min(a, b));
    const high = counts.reduce((a, b) => Math.max(a, b));
    return low === high
      ? t("report.each", { value: first })
      : t("logic.pixels", { n: low.toLocaleString() + " – " + high.toLocaleString() });
  }
  const mode = values[0].preview?.mode;
  if (mode && values.every((v) => v.preview?.mode === mode && outputValueLabel(v) === first))
    return t("report.each", { value: first });
  if (
    values.every((v) => sameOutput(values[0], v)) &&
    values[0].value != null &&
    !["string", "boolean"].includes(typeof values[0].value) &&
    !values[0].marks &&
    !Array.isArray(values[0].value)
  )
    return first;
  if (values.every((v) => v.objects != null)) {
    const n = values.reduce((sum, v) => sum + v.objects!, 0);
    if (!n) return t("report.each", { value: first });
    return t("report.objects", {
      n,
      images: values.filter((v) => v.objects).length,
    });
  }
  if (values.every((v) => typeof v.value === "number")) {
    const numbers = values.map((v) => Number(v.value));
    const low = numbers.reduce((a, b) => Math.min(a, b)),
      high = numbers.reduce((a, b) => Math.max(a, b));
    return low === high
      ? outputValueLabel(values[0])
      : [low, high].map((value) => outputValueLabel({ value })).join(" – ");
  }
  if (
    values.every(
      (v) => (typeof v.value === "string" && v.value.length <= 22) || typeof v.value === "boolean",
    )
  ) {
    const groups = new Map<string, number>();
    for (const v of values) {
      const key = outputValueLabel(v);
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    if (groups.size <= 5) return [...groups].map(([k, n]) => k + " × " + n).join("　");
  }
  return t("report.saved", { n: values.length });
}

export function simpleReadings(columns: Column[]) {
  return columns.filter(
    (c) =>
      c.values.length &&
      c.values.every(
        (v) => !hasReportPicture(v) && ["number", "boolean", "string"].includes(typeof v.value),
      ),
  );
}
export function relatedReadings(columns: Column[], selected: Column) {
  const simple = simpleReadings(columns);
  if (!simple.includes(selected)) return [selected];
  return simple.length <= 4 ? simple : [selected];
}

export function changeSummary(col: Column, earlier: Map<string, Result>) {
  if (col.added) return t("report.added");
  if (!col.shared) return "";
  if (!col.deltas.length) return t("report.identical");
  const pairs = col.deltas.map((row) => [
    earlier.get(row.image_id)?.outputs[col.name],
    row.outputs[col.name],
  ]);
  if (
    pairs.every((pair) =>
      pair.every(
        (v) =>
          v &&
          (typeof v.value === "boolean" ||
            (typeof v.value === "string" && v.value.length <= 20) ||
            typeof v.value === "number" ||
            v.mask ||
            v.objects != null),
      ),
    )
  ) {
    const changes = new Set(
      pairs.map(([a, b]) => outputValueLabel(a) + " → " + outputValueLabel(b)),
    );
    if (
      changes.size === 1 &&
      pairs.every(([a, b]) => outputValueLabel(a) !== outputValueLabel(b))
    ) {
      const label = [...changes][0];
      return col.total === 1 ? label : t("report.transition", { n: pairs.length, change: label });
    }
  }
  return t("report.changed", { n: col.deltas.length });
}

export function hasReportPicture(v?: Saved) {
  return !!(v && (v.marks || v.shape || v.items?.length || v.preview));
}

export function sharedRegion(image: DatasetImage, output: string, row: Result, old?: Result) {
  if (
    !old ||
    row.image_id !== image.image_id ||
    old.image_id !== image.image_id ||
    old.refusal ||
    row.refusal ||
    !fitsMask(row.outputs[output], image) ||
    !fitsMask(old.outputs[output], image)
  )
    return;
  const marks = Object.entries(row.outputs).filter(
    ([, s]) => s.objects && (!s.frame || s.frame === "camera"),
  );
  if (marks.length !== 1) return;
  const [name, saved] = marks[0];
  const previous = old.outputs[name];
  const box = saved.marks?.length === 1 && saved.marks[0].xywh;
  const prior = previous?.marks?.length === 1 && previous.marks[0].xywh;
  if (
    saved.objects !== 1 ||
    previous?.objects !== 1 ||
    (previous.frame && previous.frame !== "camera") ||
    !box ||
    !prior ||
    !box.every((n, i) => n === prior[i]) ||
    !sameOutput(saved, previous) ||
    !box.every(Number.isSafeInteger)
  )
    return;
  const [x, y, w, h] = box;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > image.width || y + h > image.height) return;
  return { name, box };
}

export function vicinity(box: Box, width: number, height: number): Box {
  const [x, y, w, h] = box;
  const wide = Math.min(width, Math.max(140, w * 1.45, h * 3));
  const tall = Math.min(height, Math.max(84, h * 1.65, wide / 3.4));
  const anchor = (a: number, size: number, limit: number) =>
    Math.max(0, Math.min(limit - size, Math.round(a - size / 2)));
  return [anchor(x + w / 2, wide, width), anchor(y + h / 2, tall, height), wide, tall];
}
