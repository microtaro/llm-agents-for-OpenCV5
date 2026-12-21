import type { FlowGraph } from "./flowGraph";
import { inspections, resultSelection, selectInspection } from "./inspection";
import { mainOutputs } from "./outputRoles";
import type { FlowRoute, ProcessSelection } from "@/lib/route";

export function pathTo(graph: FlowGraph, result: string): FlowGraph | undefined {
  const end = graph.nodes.find((n) => n.kind === "result" && n.name === result);
  if (!end) return;
  const owner = new Map(
    graph.nodes.flatMap((n) => (n.kind === "step" ? [[n.id, n.part] as const] : [])),
  );
  const inputs = new Map<string, FlowGraph["edges"]>();
  const removed = new Set(
    graph.nodes.filter((n) => n.kind === "step" && n.edit?.state === "removed").map((n) => n.id),
  );
  for (const e of graph.edges) {
    if (e.gone || removed.has(e.source)) continue;
    const edges = inputs.get(e.target) ?? [];
    edges.push(e);
    inputs.set(e.target, edges);
  }
  if (!inputs.has(end.id)) return;
  const todo = [end.id],
    used = new Set<string>();
  while (todo.length) {
    const id = todo.pop()!;
    if (used.has(id)) continue;
    used.add(id);
    for (const edge of inputs.get(id) ?? []) todo.push(edge.source);
  }
  const nodes = graph.nodes.filter((n) => used.has(n.id));
  const parts = new Set(nodes.flatMap((n) => (n.kind === "step" ? [n.part] : [])));
  const edges = graph.edges.filter((e) => !e.gone && used.has(e.source) && used.has(e.target));

  const inbound = new Map<string, Set<string>>();
  const outbound = new Map<string, Set<string>>();
  for (const { source, target, label } of edges) {
    const from = owner.get(source),
      to = owner.get(target);
    if (from === to) continue;
    if (from) {
      const refs = outbound.get(from) ?? new Set<string>();
      refs.add(label);
      outbound.set(from, refs);
    }
    if (to) {
      const refs = inbound.get(to) ?? new Set<string>();
      refs.add(label);
      inbound.set(to, refs);
    }
  }

  const related = new Set(
    graph.outputRoles
      ?.filter((r) => r.role === "condition" || r.role === "check")
      .map((r) => r.ref),
  );
  for (const node of nodes) {
    if (node.kind !== "step") continue;
    const refs = outbound.get(node.part) ?? new Set<string>();
    for (const port of node.outputs) if (related.has(port.name)) refs.add(port.name);
    outbound.set(node.part, refs);
  }
  return {
    ...graph,
    nodes,
    edges,
    sections: graph.sections
      ?.filter((s) => parts.has(s.id))
      .map((s) => ({
        ...s,
        takes: s.takes?.filter((ref) => inbound.get(s.id)?.has(ref)),
        gives:
          s.gives &&
          Object.fromEntries(
            Object.entries(s.gives).filter(([ref]) => outbound.get(s.id)?.has(ref)),
          ),
      })),
  };
}

export function logicPaths(
  graph: FlowGraph,
  requested: string | undefined,
  current?: ProcessSelection,
): { choices: string[]; selected: string; path?: FlowGraph } {
  const outputs = new Set(graph.nodes.flatMap((n) => (n.kind === "result" ? [n.name] : [])));
  const choices = (
    graph.logicGoals?.map((g) => g.output) ?? mainOutputs(graph.outputRoles).map((r) => r.name)
  ).filter((name) => outputs.has(name));
  if (outputs.size < 2 && !graph.logicGoals?.length) return { choices: [], selected: "" };

  const candidates =
    requested === undefined
      ? choices
      : !requested || !choices.includes(requested)
        ? []
        : [requested, ...choices.filter((name) => name !== requested)];
  for (const name of candidates) {
    const path = pathTo(graph, name);
    if (!path) continue;
    if (
      current &&
      !path.sections?.some(
        (s) =>
          s.id === current.section &&
          (!current.outlet || s.gives?.[current.outlet]) &&
          (!current.inlet || s.takes?.includes(current.inlet)),
      )
    )
      continue;
    return { choices, selected: name, path };
  }
  return { choices, selected: "", path: undefined };
}

export function changeLogicPath(
  graph: FlowGraph,
  paths: ReturnType<typeof logicPaths>,
  value: string | undefined,
  { process, priorLogicPath }: Pick<FlowRoute, "process" | "priorLogicPath">,
) {
  if (value === "") return { logicPath: "", priorLogicPath: paths.selected, process };
  if (value === undefined) {
    const prior = paths.choices.find((name) => name === priorLogicPath);
    const restored = logicPaths(graph, prior, process).selected;
    if (restored) return { logicPath: restored, priorLogicPath: undefined, process };
  }
  const logicPath = value ?? paths.choices[0];
  const path = pathTo(graph, logicPath);
  return {
    logicPath,
    priorLogicPath: undefined,
    process: path ? resultSelection(inspections(path), logicPath, process) : process,
  };
}

export function initialInspection(graph: FlowGraph, output?: string, current?: ProcessSelection) {
  const stages = inspections(graph);
  if (output && !current) {
    const end = resultSelection(stages, output);
    if (end) return end;
  }
  return selectInspection(stages, current)?.selection;
}
