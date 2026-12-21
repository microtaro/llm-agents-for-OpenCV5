import { t } from "@/i18n";
import { componentName, type Planes } from "./ChannelChoice";
import type { FlowGraph, GraphNode, FixedInput } from "@/flow/flowGraph";
import { type KeptSweep, latestSweeps } from "@/flow/flowSweep";

export function heldValues(moved: Moved[], at: string, arg: string) {
  return moved.filter((m) => m.at !== at || m.arg !== arg);
}
export type TuningSources = Record<string, { space?: string; planes?: Planes }>;
export function parameterLabel({ at, arg }: Pick<Moved, "at" | "arg">, tuning?: TuningSources) {
  if (at.startsWith("input:"))
    return arg === "value" ? at.slice(6) : at.slice(6) + "[" + arg.slice(6) + "]";
  const input = tuning?.[at];
  const match = /^(lowerb|upperb)\.(\d+)$/.exec(arg);
  if (match && input) {
    return (
      componentName(input.space, Number(match[2]), input.planes) +
      " " +
      t(match[1] === "lowerb" ? "bounds.low" : "bounds.high")
    );
  }
  return indexedArgument(arg);
}

export function indexedArgument(arg: string) {
  const match = /^(.+)\.(\d+)$/.exec(arg);
  if (!match) return arg;
  const [, name, k] = match;
  return (
    name +
    "[" +
    k +
    "]" +
    (["ksize", "dsize"].includes(name) && (+k === 0 || +k === 1)
      ? " (" + t(+k ? "review.height" : "review.width") + ")"
      : "")
  );
}

export function heldText(held: Moved[], tuning?: TuningSources) {
  return held.map((m) => m.at + " " + parameterLabel(m, tuning) + " = " + m.value).join(" · ");
}

export interface RangeMark {
  arg: string;
  low: number;
  high: number;

  stride: number;

  written: number;

  moved?: number;

  when: string;
}

export interface Moved {
  at: string;
  arg: string;
  value: number;
}

export interface SamplesFound {
  holds: boolean;
  missing: string[];
  failed: string[];
  why: string | null;
  samples: string[];
}

export const movedKey = (at: string, arg: string): string => `${at}\u0000${arg}`;

export function movedList(moved: Record<string, number>): Moved[] {
  return Object.entries(moved).map(([key, value]) => {
    const [at, arg] = key.split("\u0000");
    return { at, arg, value };
  });
}

export function argNumber(args: Record<string, unknown>, arg: string): number | null {
  const [name, index] = arg.split(".");
  const given = args[name];
  const picked = Array.isArray(given)
    ? given[index === undefined ? 0 : Number(index)]
    : index === undefined
      ? given
      : undefined;
  return typeof picked === "number" ? picked : null;
}

export interface ArgRow {
  arg: string;

  written: number | null;
  text: string;
}

export function fixedRows(input: FixedInput): ArgRow[] {
  const nums = Array.isArray(input.value) ? input.value : [input.value];
  return nums.map((written, i) => ({
    arg: Array.isArray(input.value) ? "value." + i : "value",
    written,
    text: String(written),
  }));
}
export function argRows(args: Record<string, unknown>, focus?: string): ArgRow[] {
  return Object.entries(args).flatMap(([name, value]): ArgRow[] => {
    if (typeof value === "number") return [{ arg: name, written: value, text: String(value) }];
    if (Array.isArray(value) && value.length && value.every((v) => typeof v === "number")) {
      const numbers = value as number[];

      return new Set(numbers).size === 1 && !focus?.startsWith(name + ".")
        ? [{ arg: name, written: numbers[0], text: JSON.stringify(numbers) }]
        : numbers.map((v, i) => ({ arg: `${name}.${i}`, written: v, text: String(v) }));
    }
    return [
      { arg: name, written: null, text: typeof value === "string" ? value : JSON.stringify(value) },
    ];
  });
}

export function surveyedRanges(
  sweeps: KeptSweep[],
  shown: string,
  write?: number | null,
): Map<string, KeptSweep[]> {
  const out = new Map<string, KeptSweep[]>();

  const verified = sweeps.filter((s) => s.holds && (write == null || s.write_id === write));
  for (const { sweep } of latestSweeps(verified)) {
    if (String(sweep.flow) !== shown || !sweep.holds) continue;
    out.set(sweep.at, [...(out.get(sweep.at) ?? []), sweep]);
  }
  return out;
}

export function withRanges(
  graph: FlowGraph,
  ranges: Map<string, KeptSweep[]>,
  moved: Record<string, number>,
  written: FlowGraph | null,
): FlowGraph {
  if (!ranges.size) return graph;
  const writtenArgs = new Map(
    (written?.nodes ?? []).flatMap((n) => (n.kind === "step" ? [[n.id, n.args] as const] : [])),
  );
  const nodes = graph.nodes.map((node): GraphNode => {
    const swept = ranges.get(node.id);
    if (node.kind !== "step" || !swept) return node;
    const args = writtenArgs.get(node.id) ?? node.args;
    const marks = swept.flatMap((s): RangeMark[] => {
      const value = argNumber(args, s.arg);
      if (value === null || !s.holds) return [];
      const tried = moved[movedKey(node.id, s.arg)];
      return [
        {
          arg: s.arg,
          low: s.holds[0],
          high: s.holds[1],
          stride: s.stride ?? (Number.isInteger(value) ? 1 : (s.holds[1] - s.holds[0]) / 100),
          written: value,
          ...(tried === undefined ? {} : { moved: tried }),
          when: s.swept_at,
        },
      ];
    });
    return marks.length ? { ...node, ranges: marks } : node;
  });
  return { ...graph, nodes };
}

export function withMoved(graph: FlowGraph, moved: Moved[], written: FlowGraph | null): FlowGraph {
  if (!moved.length) return graph;
  const writtenArgs = new Map(
    (written?.nodes ?? []).flatMap((n) => (n.kind === "step" ? [[n.id, n.args] as const] : [])),
  );
  const nodes = graph.nodes.map((node): GraphNode => {
    const mine = moved.filter((m) => m.at === node.id);
    if (node.kind !== "step" || !mine.length) return node;
    const args = writtenArgs.get(node.id) ?? node.args;
    const ranged = new Set((node.ranges ?? []).map((r) => r.arg));
    return {
      ...node,
      edit: {
        state: "changed",
        moved: mine
          .filter((m) => !ranged.has(m.arg))
          .map((m) => `${m.arg} ${argNumber(args, m.arg) ?? "—"} → ${m.value}`),
      },
    };
  });
  return { ...graph, nodes };
}

export function sectionRanges(
  graph: FlowGraph | null,
  part: string,
): { node: GraphNode & { kind: "step" }; marks: RangeMark[] }[] {
  return (graph?.nodes ?? []).flatMap((node) =>
    node.kind === "step" && node.part === part && node.ranges?.length
      ? [{ node, marks: node.ranges }]
      : [],
  );
}
