import type { DatasetImage } from "@/api/types";
import type { ProcessSelection } from "@/lib/route";
import type { FlowLook, SectionTally } from "./flowData";
import { spatial } from "./preview";
import { SECTION_STATUSES, type FlowGraph, type GivenValue, type Section } from "./flowGraph";
import { mainOutputs, type OutputRole } from "./outputRoles";

export interface Port {
  ref: string;
  original?: boolean;
  from?: Section;
  spec?: GivenValue;
  result?: string;
  role?: OutputRole["role"];

  primary?: string[];

  uses?: string[];
  producer?: string;
}

export interface Inspection {
  part: Section;
  inputs: Port[];
  outputs: Port[];
}

export const stageNumber = (part: Section) => String(part.order + 1).padStart(2, "0");

function traceOutputs(graph: FlowGraph) {
  const producer = new Map<string, string>();
  const incoming = new Map<string, FlowGraph["edges"]>();
  const partOf = new Map<string, string>();
  for (const n of graph.nodes) {
    if (
      n.kind !== "step" ||
      n.role === "outline" ||
      n.role === "section" ||
      n.edit?.state === "removed"
    )
      continue;
    partOf.set(n.id, n.part);
    for (const out of n.outputs) producer.set(out.name, n.id);
  }
  for (const edge of graph.edges) {
    if (edge.gone) continue;
    const list = incoming.get(edge.target) ?? [];
    list.push(edge);
    incoming.set(edge.target, list);
  }
  return (part: Section, ref: string) => {
    const start = producer.get(ref);
    if (!start || partOf.get(start) !== part.id) return {};
    const boundary = new Set(part.takes);
    const steps = [start];
    const visited = new Set<string>();
    const used = new Set<string>();
    while (steps.length) {
      const at = steps.pop()!;
      if (visited.has(at)) continue;
      visited.add(at);
      for (const edge of incoming.get(at) ?? []) {
        if (boundary.has(edge.label)) used.add(edge.label);
        else if (partOf.get(edge.source) === part.id) steps.push(edge.source);
      }
    }
    return { uses: [...used], producer: start };
  };
}

export function inspections(graph: FlowGraph): Inspection[] {
  const sections = [...(graph.sections ?? [])].sort((a, b) => a.order - b.order);
  const trace = traceOutputs(graph);
  const names = new Map<string, string>();
  const ports = new Map<string, Port>();
  const roles = new Map(graph.outputRoles?.map((r) => [r.ref, r]));
  const primary =
    graph.logicGoals?.map((g) => g.output) ?? mainOutputs(graph.outputRoles).map((r) => r.name);
  for (const node of graph.nodes) {
    if (node.kind === "result") {
      const edge = graph.edges.find((e) => e.target === node.id);
      if (edge) names.set(edge.label, node.name);
    }
    if (node.kind === "input" && !node.constant)
      ports.set(node.name, { ref: node.name, original: true });
  }
  return sections.map((part) => {
    const outputs = Object.entries(part.gives ?? {}).map(([ref, spec]) => {
      const port = {
        ref,
        spec,
        from: part,
        result: names.get(ref) ?? roles.get(ref)?.name,
        primary,
        role: roles.get(ref)?.role,
        ...trace(part, ref),
      };
      ports.set(ref, port);
      return port;
    });
    const inputs = [...new Set(part.takes)].flatMap((ref) => ports.get(ref) ?? []);
    return { part, inputs, outputs };
  });
}

export function stageConnections(stages: Inspection[], current: Inspection & { output?: Port }) {
  const sources = new Map(
    current.inputs.flatMap((input) => (input.from ? [[input.from.id, input.from] as const] : [])),
  );
  return {
    original: current.inputs.some((input) => input.original),
    from: [...sources.values()].sort((a, b) => a.order - b.order),
    to: stages
      .filter((s) =>
        s.inputs.some(
          (p) =>
            p.from?.id === current.part.id && (!current.output || p.ref === current.output.ref),
        ),
      )
      .map((s) => s.part),
    results: (current.output ? [current.output] : current.outputs).flatMap((output) =>
      output.result ? [output.result] : [],
    ),
  };
}

export function choosePort(ports: Port[], ref?: string) {
  return (
    ports.find((p) => ref && p.ref === ref) ??
    ports.find((p) => p.result && (p.spec?.attrs?.frame || p.spec?.info === "bbox")) ??
    ports.find((p) => p.result) ??
    ports[0]
  );
}

export function selectInspection(list: Inspection[], choice?: ProcessSelection) {
  const stage =
    list.find((s) => s.part.id === choice?.section) ??
    list.find((s) => s.part.filled !== false && s.outputs.length) ??
    list[0];
  if (!stage) return undefined;
  const requested = stage.part.id === choice?.section ? choice : undefined;

  const inlet = requested?.inlet;
  const connected = inlet ? stage.outputs.filter((p) => p.uses?.includes(inlet)) : [];
  const choices = connected.length ? connected : stage.outputs;
  const preferred = choosePort(choices);
  const output =
    stage.outputs.find((p) => p.ref === requested?.outlet) ??
    (preferred?.spec?.info === "numeric_scalar"
      ? choices.find((p) => p.spec?.info === "bbox")
      : undefined) ??
    preferred;
  const inputs = stage.inputs.filter((p) => !output?.uses || output.uses.includes(p.ref));

  const input =
    inputs.find((p) => p.ref === requested?.inlet) ??
    inputs.find((p) => !p.role || p.role === "intermediate" || p.role === "final") ??
    inputs[0];
  return {
    ...stage,
    inputs,
    input,
    output,
    selection: {
      section: stage.part.id,
      inlet: input?.ref,
      outlet: output?.ref,
    },
  };
}

export function imageStatus(tally: SectionTally | undefined, imageId: string) {
  return SECTION_STATUSES.find((status) => tally?.images[status]?.includes(imageId));
}

export function imageProblem(tally: SectionTally | undefined, imageId: string) {
  const status = imageStatus(tally, imageId);
  return status === "passed" || status === "unchecked" ? undefined : status;
}

export function galleryInspection(stages: Inspection[], process?: ProcessSelection) {
  if (process) return selectInspection(stages, process);
  const named = [...stages].reverse().flatMap((s) => s.outputs.filter((p) => p.result));
  const port = choosePort(named);
  return selectInspection(stages, port?.from && { section: port.from.id, outlet: port.ref });
}

export function resultSelection(stages: Inspection[], name: string, prior?: ProcessSelection) {
  const port = stages.flatMap((s) => s.outputs).find((p) => p.result === name);
  if (!port?.from) return;
  const section = port.from.id;
  return selectInspection(stages, {
    section,
    inlet: prior?.section === section ? prior.inlet : undefined,
    outlet: port.ref,
  })?.selection;
}

export function followStage(
  next: Inspection,
  current: ProcessSelection,
  previous?: ProcessSelection,
) {
  const section = next.part.id;
  if (previous?.section === section) return previous;
  if (current.outlet && next.inputs.some((p) => p.ref === current.outlet))
    return { section, inlet: current.outlet };
  if (current.inlet && next.outputs.some((p) => p.ref === current.inlet))
    return { section, outlet: current.inlet };
  return { section };
}

export function wideImage(port: Port | undefined, look: FlowLook | null, image: DatasetImage) {
  if (!port) return 0;
  if (port.original || port.spec?.info === "bbox")
    return image.width >= 3 * image.height ? image.height / image.width : 0;
  if (!look?.pictures[port.ref] || look.previews?.[port.ref]) return 0;
  const shape = look.steps.find((s) => s.values?.[port.ref])?.values?.[port.ref]?.[0]?.shape;
  return shape && shape.length >= 2 && shape[1] >= 3 * shape[0] && shape[1]
    ? shape[0] / shape[1]
    : 0;
}

export function viewportKey(port: Port | undefined, look: FlowLook | null, image: DatasetImage) {
  if (!port) return;
  const camera = "camera:" + image.width + "x" + image.height;
  if (port.original) return camera;
  const { ref, spec } = port;
  if (!look || look.picture_groups?.[ref]) return;
  const preview = look.previews?.[ref];
  const frame = look.frames?.[ref] ?? preview?.frame ?? spec?.attrs?.frame;
  if (preview) return spatial(preview.mode) && (!frame || frame === "camera") ? camera : undefined;
  if (spec?.info === "bbox" && (!frame || frame === "camera") && look.boxes?.[ref]) return camera;
  if (!look.pictures[ref]) return;
  const shape = look.steps.find((s) => s.values?.[ref])?.values?.[ref]?.[0]?.shape;
  if (!shape || shape.length < 2 || shape.length > 3) return;
  const [h, w] = shape;
  if (!frame && w === image.width && h === image.height) return camera;
  if (typeof frame === "string") return frame + ":" + w + "x" + h;
}
