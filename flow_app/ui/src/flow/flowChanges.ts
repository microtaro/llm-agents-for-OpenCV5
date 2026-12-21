import type { FlowLook } from "@/flow/flowData";
import type { FlowGraph, GraphNode } from "@/flow/flowGraph";

export interface ChangeWrite {
  id: number;
  written_at: string;
  reason: string | null;
  operation: {
    op: string;
    at?: string | null;
    args?: Record<string, unknown>;
  } | null;

  changed: {
    added?: string[][];
    removed?: string[][];
    changed?: {
      refs: string[];
      what: string[];
      args?: [Record<string, unknown>, Record<string, unknown>];
      call?: [string, string];
    }[];
    flow?: string[];
    begun?: boolean;
  };
}

export interface ChangeReason {
  kind: "finding" | "plan";
  ref: string;
  words: string | null;
}

export interface ChangeGround {
  trial_id: string;
  variant: number | null;
  derived?: boolean;
  kind?: "range" | "way" | "before_after";
  at?: string | null;
  arg?: string | null;
  label?: string | null;
  labels?: string[];
  tried_at?: string;
}

export interface RunSummary {
  run_id: string;
  record_id: string | null;
  record_number: number | null;
  images: number;

  found: number;
  objects: number;
  failed: number;
}

export type Box = [number, number, number, number];

type OutputChange = {
  value?: unknown;
  foreground?: number;
  objects?: number;
  count?: number;
  missing?: boolean;
};
export interface ImageChange {
  outputs_changed?: Record<string, [OutputChange, OutputChange]>;
  image_id: string;
  name: string | null;
  before: Record<string, number>;
  after: Record<string, number>;
  boxes_before: Record<string, Box[]>;
  boxes_after: Record<string, Box[]>;
  refused_before: string | null;
  refused_after: string | null;
  sections: {
    section: string;
    name: string;
    before: string | null;
    after: string | null;
  }[];
}

export interface ChangeEffect {
  results_changed?: number | null;
  by_output?: Record<string, number>;
  before: RunSummary | null;
  after: RunSummary | null;
  images: ImageChange[];

  show: string | null;
}

export interface Judgment {
  id: string;
  judgment: "agree" | "disagree";
  words: string | null;
  judged_by: string;
  judged_at: string;
}

export interface TalkLine {
  id: number | string;
  text: string;
  by?: string;
  at: string;
}

export interface Finding {
  id: string;
  found_by: string;
  job_id: string | null;
  run_id: string;
  trial: { id: string; variant: number } | null;
  image_id: string;
  section_id: string;
  step: string | null;
  box: Box | null;
  text: string;
  found_at: string;
  changes: string[];
  state: "open" | "settled" | "worse";
  seen_status: string | null;
}

export interface FlowChange {
  id: string;

  old?: boolean;
  draft: string;

  flow: string;
  changed_by: string;
  job_id: string | null;
  from_write_id: number | null;
  from_revision: number | null;
  started_at: string;
  writes: ChangeWrite[];

  net?: ChangeWrite["changed"];
  reasons: ChangeReason[];
  grounds: ChangeGround[];
  run_id: string | null;
  trial_id: string | null;
  effect: ChangeEffect | null;

  asked: TalkLine | null;
  told: TalkLine | null;
  judgments: Judgment[];
  judgment: Judgment | null;
  findings: Finding[];
}

export interface ChangePath {
  changes: FlowChange[];
  findings: Finding[];
}

export function changesDraft(shown: string | number | null): string {
  return typeof shown === "string" && shown.startsWith("worker:") ? shown.slice(7) : "";
}

export function said(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

type StepChange = NonNullable<ChangeWrite["changed"]["changed"]>[number];

function argMoves(c: StepChange): string[] {
  if (!c.args) return [];
  const from = c.args[0] ?? {};
  const to = c.args[1] ?? {};
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((name) => said(from[name]) !== said(to[name]))
    .map((name) => `${name} ${said(from[name] ?? "—")} → ${said(to[name] ?? "—")}`);
}

export function movedArgs(write: ChangeWrite): string[] {
  return (write.changed.changed ?? []).flatMap((c) =>
    argMoves(c).map((m) => `${c.refs[0] ?? ""} ${m}`.trim()),
  );
}

export function withEdits(
  now: FlowGraph,
  before: FlowGraph | null,
  net: ChangeWrite["changed"] | undefined,
): FlowGraph {
  if (!net) return now;
  const added = new Set((net.added ?? []).flat());
  const removed = new Set((net.removed ?? []).flat());
  const changed = new Map(
    (net.changed ?? []).flatMap((c) => c.refs.map((ref) => [ref, c] as const)),
  );
  const nodes = now.nodes.map((node): GraphNode => {
    if (node.kind !== "step") return node;
    if (added.has(node.id)) return { ...node, edit: { state: "added" } };
    const c = changed.get(node.id);
    if (!c) return node;
    return {
      ...node,
      edit: {
        state: "changed",
        moved: [...argMoves(c), ...(c.call ? [`${c.call[0]} → ${c.call[1]}`] : [])],
        wired: c.what.includes("inputs") || c.what.includes("outputs"),
      },
    };
  });
  if (!before) return { ...now, nodes };
  const here = new Set(now.nodes.map((n) => n.id));
  const ghosts: GraphNode[] = before.nodes
    .filter((n) => n.kind === "step" && removed.has(n.id) && !here.has(n.id))
    .map((n) => ({ ...n, edit: { state: "removed" } }) as GraphNode);
  const gone = new Set(ghosts.map((n) => n.id));
  const drawn = new Set([...here, ...gone]);
  const lines = before.edges
    .filter(
      (e) =>
        (gone.has(e.source) || gone.has(e.target)) && drawn.has(e.source) && drawn.has(e.target),
    )
    .map((e) => ({ ...e, id: `gone:${e.id}`, gone: true }));
  const had = new Set((before.sections ?? []).map((s) => s.id));
  const has = new Set((now.sections ?? []).map((s) => s.id));
  const parts = new Set(ghosts.map((n) => (n.kind === "step" ? n.part : "")));
  return {
    nodes: [...nodes, ...ghosts],
    edges: [...now.edges, ...lines],
    sections: [
      ...(now.sections ?? []).map((s) =>
        had.has(s.id) || !before.sections?.length ? s : { ...s, edit: "added" as const },
      ),
      ...(before.sections ?? [])
        .filter((s) => !has.has(s.id) && parts.has(s.id))
        .map((s) => ({ ...s, edit: "removed" as const })),
    ],
  };
}

export function swappedCalls(write: ChangeWrite): string[] {
  return (write.changed.changed ?? [])
    .filter((c) => c.call)
    .map((c) => `${c.refs[0] ?? ""} ${c.call?.[0]} → ${c.call?.[1]}`.trim());
}

export function netOf(
  change: FlowChange,
): { moved: string[]; nothing: boolean; added: number; removed: number } | null {
  if (change.writes.length < 2 || !change.net) return null;
  const whole = { ...change.writes[0], changed: change.net };
  return {
    moved: [...movedArgs(whole), ...swappedCalls(whole)],
    nothing: Object.keys(change.net).length === 0,
    ...stepCounts(whole),
  };
}

export function stepCounts(write: ChangeWrite): {
  added: number;
  removed: number;
} {
  return {
    added: write.changed.added?.length ?? 0,
    removed: write.changed.removed?.length ?? 0,
  };
}

export function changeNumbers(changes: FlowChange[]): Map<string, number> {
  return new Map(changes.map((c, i) => [c.id, i + 1]));
}

export function differenceStarts(
  graph: FlowGraph | null,
  changed: ReadonlySet<string>,
): Set<string> {
  if (!graph || !changed.size) return new Set();
  const steps = new Set(graph.nodes.filter((n) => n.kind === "step").map((n) => n.id));
  const fed = new Map<string, string[]>();
  for (const edge of graph.edges)
    if (steps.has(edge.source))
      fed.set(edge.target, [...(fed.get(edge.target) ?? []), edge.source]);
  return new Set(
    [...changed].filter((id) => !(fed.get(id) ?? []).some((from) => changed.has(from))),
  );
}

export function outputShort(name: string): string {
  return name.match(/^[^[]+\[[^=\]]+=([^\]]+)\]$/)?.[1] ?? name;
}

export type ImageMoved =
  | {
      state: "moved";
      counts: { name: string; before: number; after: number }[];
      failed: { before: boolean; after: boolean };

      only: "places" | "checks" | "value" | null;
      scalars?: { name: string; before: string; after: string }[];
    }
  | { state: "same" };

export function imageMoved(effect: ChangeEffect | null, imageId: string): ImageMoved | null {
  if (!effect?.before || !effect.after) return null;
  const image = effect.images.find((i) => i.image_id === imageId);
  if (!image) return { state: "same" };
  const failed = { before: Boolean(image.refused_before), after: Boolean(image.refused_after) };
  const names = [...new Set([...Object.keys(image.before), ...Object.keys(image.after)])];
  const counts =
    failed.before || failed.after
      ? []
      : names
          .map((name) => ({
            name,
            before: image.before[name] ?? 0,
            after: image.after[name] ?? 0,
          }))
          .filter((c) => c.before !== c.after);
  const scalars = Object.entries(image.outputs_changed ?? {}).flatMap(([name, [left, right]]) => {
    const a = left.value,
      b = right.value;
    return a !== undefined && b !== undefined && typeof a !== "object" && typeof b !== "object"
      ? [{ name, before: said(a), after: said(b) }]
      : [];
  });
  const only =
    counts.length || scalars.length || failed.before !== failed.after
      ? null
      : JSON.stringify(image.boxes_before) !== JSON.stringify(image.boxes_after)
        ? "places"
        : Object.keys(image.outputs_changed ?? {}).length
          ? "value"
          : "checks";
  return { state: "moved", counts, failed, only, ...(scalars.length ? { scalars } : {}) };
}

export function lookCounts(look: FlowLook): Record<string, number> {
  const out: Record<string, number> = {};
  if (look.final) {
    for (const [name, value] of Object.entries(look.final))
      if (value.len !== undefined) out[name] = value.len;
    return out;
  }
  for (const node of look.graph.nodes) {
    if (node.kind !== "result") continue;
    const from = look.graph.edges.find((e) => e.target === node.id)?.source;
    const record = from ? look.steps.find((s) => s.refs.includes(from)) : undefined;
    const len = from ? record?.values?.[from]?.[0]?.len : undefined;
    if (typeof len === "number") out[node.name] = len;
  }
  return out;
}

export function lookMoved(before: FlowLook, after: FlowLook): ImageMoved {
  const failed = { before: Boolean(before.refusal), after: Boolean(after.refusal) };
  const was = lookCounts(before);
  const now = lookCounts(after);
  const counts =
    failed.before || failed.after
      ? []
      : [...new Set([...Object.keys(was), ...Object.keys(now)])]
          .map((name) => ({ name, before: was[name] ?? 0, after: now[name] ?? 0 }))
          .filter((c) => c.before !== c.after);
  if (counts.length || failed.before !== failed.after)
    return { state: "moved", counts, failed, only: null };
  if (before.final && after.final) {
    const left = before.final,
      right = after.final;
    const changed = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
      (k) => left[k]?.key !== right[k]?.key,
    );
    if (!changed.length && before.refusal === after.refusal) return { state: "same" };
    const scalars = changed.flatMap((name) => {
      const a = left[name]?.value,
        b = right[name]?.value;
      return a !== undefined && b !== undefined ? [{ name, before: said(a), after: said(b) }] : [];
    });
    return {
      state: "moved",
      counts,
      failed,
      scalars,
      only: scalars.length === changed.length ? null : "value",
    };
  }
  const stepSignature = (look: FlowLook) =>
    JSON.stringify(
      look.graph.nodes
        .filter((n) => n.kind === "result")
        .map((n) => {
          const from = look.graph.edges.find((e) => e.target === n.id)?.source;
          return from ? look.steps.find((s) => s.refs.includes(from))?.values?.[from] : null;
        }),
    );
  return stepSignature(before) === stepSignature(after)
    ? { state: "same" }
    : { state: "moved", counts: [], failed, only: "places" };
}
