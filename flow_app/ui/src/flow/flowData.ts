import type { DataPreview } from "./preview";

import type { FlowGraph, GraphNode, SectionStatus } from "@/flow/flowGraph";

type ProgramAction = "run" | "compare" | "sweep" | "survey" | "python";
export type ProgramAvailability = {
  assembly: {
    state: "missing" | "outline" | "building" | "invalid" | "ready";
    filled: number;
    total: number;
  };
  actions: Partial<Record<ProgramAction, { path: string; method: "POST" | "GET" }>>;
  blocked: Partial<Record<ProgramAction, string>>;
};

export interface FlowVersion {
  revision: number;
  parent: number | null;
  created_by: string;
  note: string | null;
  write_id: number | null;
  created_at: string;
}

export interface FlowCheck {
  ok: boolean;
  problems: string[];
  sections: string[];
}

export interface FlowDraft {
  draft: string;
  written_by: string;
  updated_at: string;
  write_id: number;
  from_revision: number | null;
  note: string | null;
  check?: FlowCheck;
}

export interface FlowOverview {
  opening_worker?: string;
  draft: FlowDraft | null;
  versions: FlowVersion[];
  in_use: number | null;
  proposals: FlowDraft[];
}

export interface Small {
  shape?: number[];
  dtype?: string;
  min?: number | null;
  max?: number | null;
  nonzero?: number;
  len?: number;
  first?: Small;
  value?: unknown;
  type?: string;
}

export interface StepRecord {
  keys?: Record<string, string>;
  refs: string[];
  step?: string;
  ms?: number;
  times?: number;
  values?: Record<string, Small[]>;

  stopped?: boolean;
}

export interface RunResult {
  image_id: string;
  outputs: Record<string, Record<string, unknown>> | null;
  steps: StepRecord[];
  refusal: string | null;
  ms: number;

  sections?: Record<string, SectionVerdict>;
}

export interface SectionCheck {
  kind: "assumes" | "expects";
  on: string;
  is?: string;
  meaning?: string;
  why?: string;
  measure?: string;
  min?: number;
  max?: number;
  value?: number | null;
  holds: boolean | null;
  measured?: Record<string, unknown>;
}

export interface SectionVerdict {
  status: SectionStatus;
  checks: SectionCheck[];

  missing?: string[];
}

export interface SectionTally {
  id: string;
  name: string;
  counts: Partial<Record<SectionStatus, number>>;
  images: Partial<Record<SectionStatus, string[]>>;
}

export interface FlowNotice extends SectionVerdict {
  image_id: string;
  section: string;
  name: string;
}

export interface FlowRun {
  availability?: import("./outcomes").RunAvailability;
  notices?: FlowNotice[];
  id: string;
  revision: number | null;
  write_id: number | null;
  started_by: string;
  started_at: string;
  finished_at: string | null;
  state: "running" | "done" | "failed";
  images: number;
  failed: number;
  ms: number | null;
  results?: RunResult[];
  sections?: SectionTally[];
}

export interface FlowLook {
  replay?: {
    run_id: string;
    status: "matched" | "different" | "unavailable";
    matched: string[];
    different: string[];
    unavailable: string[];
    current_opencv: string;
    saved_opencv?: string | null;
  };
  moved?: { at: string; arg: string; value: number }[];
  input_types?: Record<string, { dtype: string; shape: number[] }>;
  picture_groups?: Record<string, string[]>;
  color_spaces?: Record<string, string>;
  frames?: Record<string, string>;
  plane_sources?: Record<string, [string, number][]>;
  signed?: Record<string, { min: number | null; max: number | null }>;
  previews?: Record<string, DataPreview>;
  final?: Record<string, Small & { key: string }>;
  image_id: string;
  refusal: string | null;
  stopped_at: string[] | null;
  pictures: Record<string, string>;
  masks?: string[];
  boxes?: Record<string, [number, number, number, number][]>;
  steps: StepRecord[];
  ms: number;
  revision: number | null;
  write_id: number | null;
  graph: FlowGraph;
}

export type Shown = "draft" | number | `worker:${string}`;

export interface FlowDeparture {
  from: string;
  where: string | null;
  words: string | null;
  instead: string;
  why: string;
}

export function workerOf(shown: Shown | null): string | null {
  return typeof shown === "string" && shown.startsWith("worker:") ? shown.slice(7) : null;
}

export function stoppedAt(steps: StepRecord[]): string[] | null {
  const last = steps.at(-1);
  return last?.stopped ? last.refs : null;
}

export function nodeOf(graph: FlowGraph, refs: string[]): GraphNode | null {
  return graph.nodes.find((n) => n.id === refs[0]) ?? null;
}

export function failuresBySteps(results: RunResult[]): { refs: string[]; count: number }[] {
  const counts = new Map<string, { refs: string[]; count: number }>();
  for (const result of results) {
    if (!result.refusal) continue;
    const refs = stoppedAt(result.steps) ?? [];
    const key = refs.join(",");
    const entry = counts.get(key) ?? { refs, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

export function runOf(runs: FlowRun[], shown: Shown, draftWrite: number | null): FlowRun | null {
  return (
    runs.find((run) =>
      typeof shown === "number"
        ? run.revision === shown
        : draftWrite !== null && run.write_id === draftWrite,
    ) ?? null
  );
}

export function changedSteps(before: StepRecord[], after: StepRecord[]): Set<string> {
  const seen = new Map(
    before.filter((s) => !s.stopped).map((s) => [s.refs[0], JSON.stringify(s.values ?? {})]),
  );
  return new Set(
    after
      .filter((s) => !s.stopped && seen.get(s.refs[0]) !== JSON.stringify(s.values ?? {}))
      .map((s) => s.refs[0]),
  );
}

export interface FlowProblem {
  node: string | null;
  level: "red" | "yellow";
  text: string;
  detail?: Record<string, unknown>;
}
