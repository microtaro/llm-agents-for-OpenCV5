import type { FlowLook } from "./flowData";
import type { FlowGraph } from "./flowGraph";
import { resultRefs } from "./LookValue";

function information(look: FlowLook | null) {
  const keys = new Map(look?.steps.flatMap((s) => Object.entries(s.keys ?? {})));
  const results = new Map(resultRefs(look).map((r) => [r.name, r.ref]));
  const sections = new Map(look?.graph.sections?.map((s) => [s.id, s.name]));
  const ordered =
    look?.graph.nodes
      .flatMap((n) => {
        if (n.kind !== "step") return [];
        return n.outputs.map((o) => ({
          ref: o.name,
          fn: n.function,
          call: n.call,
          id: n.id,
          section: sections.get(n.part),
          order: n.order,
        }));
      })
      .sort((a, b) => a.order - b.order) ?? [];
  return { keys, results, ordered, byRef: new Map(ordered.map((v) => [v.ref, v])) };
}

export function tracePath(before: FlowLook | null, after: FlowLook | null) {
  const old = information(before),
    current = information(after);
  const steps = current.ordered.map(({ ref, id, fn, call, section }) => {
    const names = [...current.results].filter(([, output]) => ref === output).map(([name]) => name);
    const prev = new Set(names.flatMap((name) => old.results.get(name) ?? []));
    const other = prev.size === 1 ? [...prev][0] : ref;
    const left = old.keys.get(other),
      right = current.keys.get(ref);
    const state = !before
      ? "preview"
      : !right
        ? "unknown"
        : !old.byRef.has(other)
          ? "added"
          : !left
            ? "unknown"
            : left === right
              ? "same"
              : "changed";
    return {
      ref,
      id,
      fn,
      call,
      section,
      other,
      state,
      added: !!before && !old.byRef.has(ref),
      names,
      first: false,
    };
  });
  const differing = new Set(steps.filter((s) => s.state === "changed").map((s) => s.ref));
  const links = after?.graph.edges ?? [];
  for (const s of steps) {
    s.first =
      differing.has(s.ref) &&
      !links.some((edge) => edge.target === s.id && differing.has(edge.label));
  }
  return steps;
}

type StepComparison = ReturnType<typeof tracePath>[number];

export function addedInput(graph?: FlowGraph, step?: StepComparison) {
  if (!graph || step?.state !== "added") return;
  const inputs = graph.edges
    .filter((e) => e.target === step.id)
    .flatMap((e) => {
      const n = graph.nodes.find((n) => n.id === e.source);
      if (n?.kind === "input" && !n.constant) return [{ ref: e.label, original: true }];
      if (n?.kind === "step") return [{ ref: e.label, original: false }];
      return [];
    });
  if (inputs.length === 1) return inputs[0];
}

export function traceEntry(steps: StepComparison[], graph?: FlowGraph, output?: string) {
  const result = output ? steps.find((s) => s.names.includes(output)) : undefined;
  const refs = new Set<string>();
  const byRef = new Map(steps.map((s) => [s.ref, s]));
  function visit(s: StepComparison) {
    if (refs.has(s.ref)) return;
    refs.add(s.ref);
    for (const e of graph?.edges ?? []) {
      const source = byRef.get(e.label);
      if (source && e.target === s.id) visit(source);
    }
  }
  if (result) visit(result);

  const path = steps.filter((s) => refs.has(s.ref));
  return (
    path.find((s) => s.first && s.state === "changed") ??
    path.find((s) => s.state === "changed") ??
    steps.find((s) => s.first && s.state === "changed") ??
    steps.find((s) => s.state === "changed") ??
    result ??
    steps.find((s) => s.names.length > 0) ??
    steps.find((s) => s.state === "added") ??
    steps[0]
  )?.ref;
}
