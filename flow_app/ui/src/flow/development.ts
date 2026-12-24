import type { PlanRef } from "@/lib/route";
import { t } from "@/i18n";
import type { Assessment } from "./flowStudy";
import type { Evaluation } from "./report";
import type { Box } from "./outcomes";

export interface MeasuredOutput {
  saved: number;
  paired?: number;
  changed?: number;
  viewed: number;
  blank?: number;
  nonempty?: number;
  foreground?: number;
  distribution?: { value: number | boolean; images: number }[];
  range?: [number, number];
  by_lines?: Record<string, number> | null;
  evaluation_lines?: Record<string, number>;
  repeated?: string;
}

export interface TrialFacts {
  id: string;
  at: string;
  arg: string;
  function: string | null;
  write: number;
  used: number | null;
  reference?: number;
  time: string;
  images: number;
  output: string | null;
  values: { value: number; paired: number; changed: number }[];
  reviewed: boolean;
  unchanged?: boolean;
  other_changes?: string[];
}

export interface Investigation {
  question: string;
  outputs: string[];
  run_ids: string[];
  trial_ids: string[];
  decision: "supported" | "unresolved" | "rejected";
  reason: string;
}

export interface WorkRun {
  id: string;
  number: number | null;
  at: string;
  state: "done" | "failed" | "running";
  images: number;
  failed: number;
  write_id: number | null;
}

export interface WorkFinding {
  id: string;
  run: string;
  number?: number | null;
  trial: string | null;
  author: "agent" | "person" | "external";
  name: string | null;
  image_id: string;
  box?: Box;
  step: string;
  value: string | null;
  text: string;
}

export interface Activity {
  id: number | string;
  kind: "goal" | "report" | "way" | "range" | "run" | "draft" | "judgment" | "declined";
  at: string;
  question: string | null;
  reason?: string | null;
  decision?: "adopt" | "hold" | "reject" | "verified" | "agree" | "disagree" | null;
  edition?: number;
  plan?: PlanRef | null;
  request?: string | null;
  edit_reason?: string | null;
  flow_revision?: number | null;
  parent_revision?: number | null;
  parent_write?: number | null;
  baseline?: { id: string; number: number | null } | null;
  questions?: string[];
  decided_at?: string | null;
  runs: WorkRun[];
  trial_ids?: string[];
  comparisons?: {
    id: string;
    kind: "way" | "range";
    label: string;
    values: string[];
    incomplete: string[];
    grounds?: { write: number; number: number | null; value: string }[];
  }[];
  findings?: WorkFinding[];
  reviewed_run?: string;
  variants?: number;
  interrupted?: boolean;
  edits?: {
    write: number;
    reason?: string | null;
    changes: {
      added?: number;
      removed?: number;
      files?: string[];
      modified?: { refs: string[]; what: string[] }[];
    };
  }[];
}

export interface ReportFacts {
  images: number;
  processed: number;
  outputs: Record<string, MeasuredOutput>;
  custom: string[];
  ranges: TrialFacts[];
  goal_ids: number[];
  earlier: WorkRun[];
  ways: {
    id: string;
    section: string;
    label: string;
    name?: string;
    run: string;
    images: number;
    failed: number;
    state: string;
  }[];
  fixed: Record<string, string>;
  dictionaries: { path: string; name: string; count: number; samples: number; letters: string }[];
  departures: number;
  reference_match?: {
    examples: number;
    paired: number;
    matches: number;
    different: string[];
  } | null;
}

export function textCounts(o: MeasuredOutput) {
  if (!o.by_lines)
    return o.nonempty == null ? "" : t("basis.textPresent", { n: o.nonempty, blank: o.blank ?? 0 });
  return Object.entries(o.by_lines)
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([lines, n]) =>
      lines === "0"
        ? t("basis.empty", { n })
        : lines === "1" && o.repeated != null
          ? t("basis.literal", { value: o.repeated, n })
          : t("basis.lines", { lines, n }),
    )
    .join("　");
}

export function measuredCounts(o: MeasuredOutput) {
  if (o.foreground != null)
    return t("basis.maskPresent", { n: o.foreground, empty: o.saved - o.foreground });
  if (o.distribution)
    return o.distribution
      .map(({ value, images }) => t("basis.frequency", { value: String(value), n: images }))
      .join("　");
  if (o.range) return t("basis.bounds", { n: o.saved, min: o.range[0], max: o.range[1] });
  return textCounts(o) || t("basis.outputs", { n: o.saved });
}

export type Topic = {
  title: string;
  question?: Investigation;
  trials: { facts: TrialFacts; choice?: Assessment["choices"][number] }[];
};

export function topics(review: Evaluation): Topic[] {
  const choices = new Map(review.choices?.map((c) => [c.trial_id, c]));
  const rows = (review.facts?.ranges ?? []).map((facts) => ({
    facts,
    choice: choices.get(facts.id),
  }));
  const claimed = new Set<string>();
  const named = (review.report?.investigations ?? []).map((question) => {
    for (const id of question.trial_ids) claimed.add(id);
    return {
      title: question.question,
      question,
      trials: rows.filter((r) => question.trial_ids.includes(r.facts.id)),
    };
  });
  const groups = new Map<string, Topic>();
  for (const row of rows) {
    if (claimed.has(row.facts.id)) continue;
    const { choice, facts } = row;
    const title =
      choice?.question?.trim() ||
      choice?.criterion ||
      [facts.function, facts.at, facts.arg].filter(Boolean).join(" · ");
    const key = choice?.question?.trim() ? "question:" + title : facts.id;
    let group = groups.get(key);
    if (!group) {
      group = { title, trials: [] };
      groups.set(key, group);
    }
    group.trials.push(row);
  }
  return [...named, ...groups.values()].sort((a, b) => rank(a) - rank(b));
}

function rank(group: Topic) {
  if (group.question?.decision === "unresolved" || group.trials.some((t) => t.choice?.concern))
    return 0;
  if (group.trials.some((t) => !t.facts.reviewed || t.facts.unchanged)) return 1;
  return group.question?.decision === "rejected" ? 3 : 2;
}
