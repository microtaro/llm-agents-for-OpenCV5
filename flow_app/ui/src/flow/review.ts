import { t } from "@/i18n";
import type { Assessment, Parameter, Study } from "./flowStudy";
import { heldText, indexedArgument, movedKey, parameterLabel, type Moved } from "./flowRanges";
import type { SweepStep } from "./flowSweep";
import type { Box, Saved } from "./outcomes";

export interface Series {
  at: string;
  arg: string;
  write_id: number;
  revision: number | null;
  now: number;
  held: Moved[];
  vector?: number[];
  target: string | null;
  primary: string | null;
  step?: SweepStep;
  images: number;
  changed: number;
  outputs: string[];
  changed_outputs: string[];
  trials: { id: string; time: string; manual: boolean }[];
  goals: { id: number; goal: string; decision: string | null }[];
  values: { value: number; group: number | null; failed: number; manual: boolean }[];
}

export interface Example {
  value: number;
  saved: Saved | null;
  same: number[];
  failed: boolean;
  run: string | null;
}
export type PixelChanges = { added: [number, number][]; lost: [number, number][] };
export interface ReviewArea {
  box: Box;
  inspected?: boolean;
  focus?: Box;
  pixels?: number[];
  white?: number[];
  changes?: PixelChanges[];
  label?: string;
  goal?: string;
  captions?: string[];
}
export interface Evidence {
  images: {
    id: string;
    changed: boolean;
    failures: number;
    below: number | null;
    above: number | null;
  }[];
  outputs: string[];
  output?: string;
  image?: string;
  name?: string;
  input_size?: [number, number];
  size?: [number, number];
  source?: boolean;
  regions?: ReviewArea[];
  explanation?: string;
  supplement?: boolean;
  pixels?: number;
  outside?: number;
  missing?: number[];
  latest?: {
    run: string;
    status: "same" | "different" | "missing";
    areas?: number[];
    pixels?: number;
  };
  reference?: number;
  examples: Example[];
  readings?: { output: string; values: (number | string | boolean)[] }[];
  reason?: string;
}

export function choiceCaptions(data: Evidence | undefined, ai?: number) {
  if (!data?.explanation || ai == null) return [];
  const index = data.examples.findIndex((c) => c.value === ai);
  const captions = data.regions?.map((r) => r.captions?.[index]) ?? [];
  return captions.every((c): c is string => !!c) ? captions : [];
}

export function differenceCaption(region: ReviewArea, column: number, anchor: number) {
  if (column === anchor) return t("review.reference");
  const n = region.pixels?.[column];
  if (n == null) return "";
  if (!n) return t("review.noDifference");
  if (region.white && anchor >= 0) {
    const delta = region.white[column] - region.white[anchor];
    if (Math.abs(delta) === n)
      return t(delta > 0 ? "review.added" : "review.lost", { n: n.toLocaleString() });
  }
  return t("review.pixels", { n: n.toLocaleString() });
}

type Choice = Assessment["choices"][number];
export function imageDifference(row: Evidence["images"][number]) {
  const values = [row.below, row.above].filter((n) => n != null);
  if (row.failures) return t("grid.failed") + " · ";
  if (values.length) return t("review.changedAt", { values: values.join(", ") }) + " · ";
  return row.changed ? t("review.changedTag") + " · " : "";
}
export type Order = "priority" | "goal" | "flow" | "time";
export const priorities = ["check", "sensitive", "changed", "same", "unknown"] as const;
export type Priority = (typeof priorities)[number];
export type Decision = {
  id: string;
  key: string;
  series: Series;
  param?: Parameter;
  choice?: Choice;
  ai?: number;
  center: number;
  title: string;
  order: number;
  priority: Priority;
  why: string;
};

function importance(
  s: Series,
  c: Choice | undefined,
  center: number,
  param?: Parameter,
): [Priority, string] {
  if (c?.concern?.trim()) return ["check", "concern"];
  if (s.values.some((v) => v.failed)) return ["check", "failed"];

  if (c?.chosen === null) return ["check", "noChoice"];
  const mixed = s.trials.some((t) => t.manual) || s.values.some((v) => v.manual);
  if (s.goals.some((g) => g.decision === "hold")) return ["check", mixed ? "held" : "goalHeld"];
  if (s.goals.some((g) => g.decision === "reject"))
    return ["check", mixed ? "rejected" : "goalRejected"];
  if (s.values.some((v) => v.group === null) || s.values.length < 2)
    return ["unknown", "incomplete"];
  if (
    param?.adjusted &&
    param.value !== param.adjusted.value &&
    s.trials.some((t) => t.id === param.adjusted?.trial)
  )
    return ["check", "manual"];
  if (!s.changed) return ["same", "same"];
  if (s.changed_outputs.length > 1) return ["sensitive", "side"];
  const pos = s.values.findIndex((v) => v.value === center);
  if (
    pos >= 0 &&
    [s.values[pos - 1], s.values[pos + 1]].some((v) => v && v.group !== s.values[pos].group)
  )
    return ["sensitive", "neighbor"];
  if (pos === 0 || pos === s.values.length - 1) return ["sensitive", "edge"];
  return ["changed", "changed"];
}

export function decisions(
  study: Study,
  series: Series[],
  word: (s: string) => string = (s) => s,
): Decision[] {
  const latest = new Map<string, Choice>();
  for (const assessment of study.history)
    for (const choice of assessment.choices)
      if (!latest.has(choice.trial_id)) latest.set(choice.trial_id, choice);
  return series.flatMap((s) => {
    const order = study.parameters.findIndex((p) => p.at === s.at && p.arg === s.arg);
    const param = study.parameters[order];
    const adjusted =
      param?.adjusted && s.trials.some((t) => t.id === param.adjusted?.trial)
        ? param.adjusted
        : undefined;
    const attached = s.trials.flatMap((t) => latest.get(t.id) ?? []);
    const first = (adjusted && latest.get(adjusted.trial)) ?? attached[0];

    const questions = new Set([first?.question?.trim()]);
    const choices = [first];
    for (const c of attached) {
      const question = c.question?.trim();
      if (question && !questions.has(question)) {
        questions.add(question);
        choices.push(c);
      }
    }
    return choices.map((choice) => {
      const selected = choice === first ? adjusted : undefined;
      const ai = selected?.value ?? choice?.chosen ?? undefined;
      const center =
        [ai, param?.value, s.now].find(
          (n) => n !== undefined && s.values.some((v) => v.value === n),
        ) ?? s.values[0].value;
      const [priority, why] = importance(s, choice, center, param);
      const title =
        choice?.question?.trim() ||
        choice?.criterion ||
        [word(s.primary ?? s.target ?? ""), parameterLabel(s)].filter(Boolean).join(" · ");
      return {
        id: selected?.trial ?? choice?.trial_id ?? s.trials[0].id,
        key: movedKey(s.at, s.arg),
        series: s,
        param,
        choice,
        ai,
        center,
        title,
        priority,
        why,
        order: order < 0 ? Number.MAX_SAFE_INTEGER : order,
      };
    });
  });
}

export type Issue = { id: string; main: Decision; items: Decision[] };
export function issues(list: Decision[]): Issue[] {

  const knobs = new Map<string, Decision[]>();
  for (const d of list) {
    const key = JSON.stringify([d.key, d.choice?.question?.trim() || null]);
    const items = knobs.get(key) ?? [];
    items.push(d);
    knobs.set(key, items);
  }
  const grouped = new Map<string, Issue>();
  for (const items of knobs.values()) {
    items.sort((a, b) => b.series.trials[0].time.localeCompare(a.series.trials[0].time));

    const main =
      items[0].series.trials.every((t) => t.manual) && items[0].priority !== "check"
        ? (items.find((d) => d.param?.adjusted?.trial === d.id) ?? items[0])
        : items[0];
    const q = main.choice?.question?.trim();
    const id = q ? "question:" + q : JSON.stringify([main.series.at, main.series.arg]);
    const previous = grouped.get(id);
    if (previous) {
      previous.items.push(...items);
      if (urgent(main, previous.main) < 0) previous.main = main;
    } else grouped.set(id, { id, main, items });
  }
  return [...grouped.values()];
}

function urgent(a: Decision, b: Decision) {
  return (
    priorities.indexOf(a.priority) - priorities.indexOf(b.priority) ||
    Number(b.ai != null && b.ai !== b.series.now) - Number(a.ai != null && a.ai !== a.series.now) ||
    b.series.changed / Math.max(1, b.series.images) -
      a.series.changed / Math.max(1, a.series.images) ||
    b.series.trials[0].time.localeCompare(a.series.trials[0].time) ||
    a.order - b.order
  );
}
export function byOrder(items: Issue[], order: Order) {
  const groups = new Map<string, Issue[]>();
  const sorted = [...items].sort(({ main: a }, { main: b }) => {
    if (order === "flow")
      return (
        a.order - b.order || a.series.at.localeCompare(b.series.at, undefined, { numeric: true })
      );
    if (order === "time") return b.series.trials[0].time.localeCompare(a.series.trials[0].time);
    if (order === "goal")
      return (b.series.goals[0]?.id ?? 0) - (a.series.goals[0]?.id ?? 0) || urgent(a, b);
    return urgent(a, b);
  });
  for (const item of sorted) {
    const { series: s, priority } = item.main;
    const goal = s.goals[0];
    const heading =
      order === "priority"
        ? t(`review.priority.${priority}`)
        : order === "flow"
          ? (s.step?.section?.name ?? t("review.other"))
          : order === "goal"
            ? goal
              ? "#" + goal.id + " " + goal.goal
              : t("review.noGoal")
            : t("review.recent");
    const members = groups.get(heading) ?? [];
    members.push(item);
    groups.set(heading, members);
  }
  return [...groups];
}

export function decisionFor(list: Decision[], id?: string) {
  if (!id) return;
  return (
    list.find((d) => d.id === id) ?? list.find((d) => d.series.trials.some((v) => v.id === id))
  );
}

export function requestStudy(d: Decision, study: Study, data?: Evidence, reference?: number) {
  const { series: s, ai } = d;
  return [
    t("review.requestTitle", { question: d.title }),
    t("review.requestStep", {
      write: study.write,
      source: s.write_id,
      step: parameterPath(s),
    }),
    t("review.requestValues", {
      base: s.now,
      ai: ai ?? "—",
      values: s.values.map((n) => n.value).join(", "),
    }),
    s.held.length ? t("review.held", { values: heldText(s.held) }) : "",
    t("review.requestTrials", { ids: s.trials.map((v) => v.id).join(", ") }),
    data?.image
      ? t("review.requestImage", {
          name: data.name ?? "",
          image: data.image,
          output: data.output ?? "",
          values: data.examples.map((e) => e.value).join(", "),
          center: reference ?? d.center,
        })
      : "",
    data?.regions?.length
      ? t("review.requestBoxes", {
          boxes: data.regions.map((r) => "[" + r.box.join(", ") + "]").join(" "),
        })
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function parameterPath(s: Series) {
  if (s.at.startsWith("input:")) return t("constant.name", { name: parameterLabel(s) });
  return [s.at, s.step?.call, indexedArgument(s.arg)].filter(Boolean).join(" · ");
}

export function trialValue(s: Series, value: number) {
  if (!s.vector) return String(value);
  const index = s.arg.split(".")[1];
  if (index !== undefined) return String(value);
  return s.vector.map(() => value).join(" × ");
}

export function trialSetting(s: Series, value: number) {
  if (!s.vector || !s.arg.includes(".")) return trialValue(s, value);
  const i = Number(s.arg.split(".")[1]);
  return "[" + s.vector.map((v, j) => (i === j ? value : v)).join(", ") + "]";
}

export function trialChange(d: Decision) {
  const from = trialValue(d.series, d.series.now);
  if (d.ai == null) return t("review.base") + " " + from;
  return d.ai === d.series.now
    ? t("review.kept", { n: from })
    : from + " → " + trialValue(d.series, d.ai);
}
