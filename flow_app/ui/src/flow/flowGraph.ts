import { Graph, layout } from "@dagrejs/dagre";
import type { Edge, Node } from "@xyflow/react";
import type { RangeMark } from "@/flow/flowRanges";
import type { OutputRole } from "./outputRoles";

export type TrialStatus = "finished" | "running" | "stopped";

export interface TrialSummary {
  trial: string;
  set: string;
  task: string;
  kind: "oneshot" | "dialogue";
  status: TrialStatus;
  started: string | null;
  updated: string;
  turns: number;
}

export interface FileRef {
  visualRef?: string;
  name: string;
  file: string | null;
}

export type Implementation = "opencv" | "numpy" | "python" | "custom";
export type ImplementationCounts = Partial<Record<Implementation, number>>;
export type StepRole = "call" | "code" | "declare" | "section" | "outline";

export function implementationOf(n: GraphNode) {
  if (n.kind !== "step" || (n.role && n.role !== "call" && n.role !== "code")) return;
  return n.role === "code" ? "custom" : (n.implementation ?? undefined);
}

export function sectionImplementations(graph: FlowGraph) {
  const counts = new Map<string, ImplementationCounts>();
  for (const n of graph.nodes) {
    if (n.kind !== "step" || n.edit?.state === "removed") continue;
    const kind = implementationOf(n);
    if (!kind) continue;
    const group = counts.get(n.part) ?? {};
    group[kind] = (group[kind] ?? 0) + 1;
    counts.set(n.part, group);
  }
  return counts;
}

export interface FixedInput {
  at: string;
  name: string;
  value: number | number[];
  low: number | null;
  high: number | null;
  integer: boolean;
  dtype: string | null;
  info: string | null;
  uses: { step: string; port: string }[];
}

export type GraphNode =
  | {
      id: string;
      kind: "step";
      call: string;
      function: string;
      form: string;
      part: string;
      order: number;
      args: Record<string, unknown>;
      ports: string[];
      outputs: FileRef[];

      role?: StepRole;
      implementation?: Implementation | null;
      implementations?: ImplementationCounts;

      does?: string;

      table_does?: string;

      fixed_inputs?: FixedInput[];
      free_args?: string[];
      arg_meanings?: Record<string, string>;

      block?: string | null;

      as?: Record<string, unknown>;

      count?: number;

      how?: string;

      statuses?: Partial<Record<SectionStatus, number>>;

      edit?: EditMark;

      ranges?: RangeMark[];

      ranged?: { count: number; moved: number };
    }
  | {
      id: string;
      kind: "input" | "outside" | "result";
      name: string;
      files: FileRef[];

      constant?: boolean;

      boundary?: "from" | "to";
    };

export type EditState = "added" | "changed" | "removed";
export interface EditMark {
  state: EditState;

  moved?: string[];

  wired?: boolean;
  counts?: Record<EditState, number>;
}

export interface Section {

  members?: string[];
  original?: string;
  ports?: { inlet: string; outlet: string };
  id: string;
  name: string;
  does: string;
  rules: string[];
  order: number;

  takes?: string[];
  gives?: Record<string, GivenValue>;
  filled?: boolean;

  uses?: { word: string; meaning: string }[];
  assumes?: { on: string; is: string; why?: string; meaning: string }[];
  expects?: {
    on: string;
    measure: string;
    min?: number;
    max?: number;
    why?: string;
    meaning: string;
  }[];

  edit?: "added" | "removed";
}

export const SECTION_STATUSES = [
  "stopped",
  "no_input",
  "assumption",
  "unmet",
  "passed",
  "unchecked",
] as const;
export type SectionStatus = (typeof SECTION_STATUSES)[number];

export const STATUS_FILL: Record<SectionStatus, string> = {
  stopped: "bg-failed",
  no_input: "bg-unprocessed",
  assumption: "bg-failed",
  unmet: "bg-processing",
  passed: "bg-annotated",
  unchecked: "bg-line",
};

export interface GivenValue {
  info?: string;
  unit?: string;
  attrs?: Record<string, unknown>;
  does?: string;
  result_only?: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  port: string;
  label: string;

  says?: string;

  gone?: boolean;
}

export interface FlowGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  sections?: Section[];
  outputRoles?: OutputRole[];
  logicGoals?: { output: string; title: string }[];
}

export type Direction = "LR" | "TB";

export type ProblemLevel = "red" | "yellow";

export interface ToolCall {
  id: number;
  at: string;
  tool: string;
  ok: boolean;
  error: string | null;
  ms: number;
  summary: string;
  has_flow: boolean;
}

export interface TrialDetail extends TrialSummary {
  request: string | null;
  final: string | null;
  dialogue: string | null;
  parts: { folder: string; steps: number; at: string }[];
  graph: FlowGraph;
  timeline: ToolCall[];
}

export interface RunFlow {
  inputs?: Record<string, unknown>;
  steps?: {
    call?: string;
    inputs?: Record<string, unknown>;
    outputs?: Record<string, unknown>;
    args?: Record<string, unknown>;
  }[];
  result?: string;
  results?: Record<string, string>;
}

const IMAGE = /\.(png|npy|jpe?g)$/i;

export function visualRef(node: GraphNode) {
  const outputs = node.kind === "step" ? node.outputs : node.files;
  return outputs.find((o) => o.visualRef)?.visualRef;
}

export function pictureOf(node: GraphNode): string | null {
  const files = node.kind === "step" ? node.outputs : node.files;
  return files.find((f) => f.file && IMAGE.test(f.file))?.file ?? null;
}

export function shownPictures(graph: FlowGraph): { id: string; label: string; file: string }[] {
  const reached = fromInputs(graph);
  return graph.nodes.flatMap((node) => {
    const file = pictureOf(node);
    if (!file) return [];
    if (node.kind !== "step") return [{ id: node.id, label: node.name, file }];
    if (node.role === "section" || node.role === "outline") return [];
    if (!reached.has(node.id)) return [];
    return [{ id: node.id, label: `${node.id} ${node.call}`, file }];
  });
}

export function fromInputs(graph: FlowGraph): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of graph.edges)
    next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  const reached = new Set<string>();
  const todo = graph.nodes
    .filter((n) => n.kind === "input" || n.kind === "outside")
    .map((n) => n.id);
  while (todo.length) {
    for (const to of next.get(todo.pop()!) ?? [])
      if (!reached.has(to)) {
        reached.add(to);
        todo.push(to);
      }
  }
  return reached;
}

export const STEP_WIDTH = 200;
export const FILE_WIDTH = 180;
const PICTURE_HEIGHT = 96;

export const LINE_HEIGHT = 15;
const STEP_WORDS = 2;
const SECTION_WORDS = 3;

export function describes(node: GraphNode): string {
  return node.kind === "step" ? node.does || node.table_does || "" : "";
}

export function fileLines(node: GraphNode): FileRef[] {
  return node.kind === "step" ? [] : node.files.filter((f) => f.name !== node.name).slice(0, 4);
}

export function sizeOf(node: GraphNode, unmade = false): { width: number; height: number } {
  const picture = unmade
    ? LINE_HEIGHT + 4
    : pictureOf(node) || visualRef(node)
      ? PICTURE_HEIGHT + 6
      : 0;
  if (node.kind === "step") {
    const words = describes(node) ? 4 : 0;
    if (node.role === "section" || node.role === "outline")
      return {
        width: STEP_WIDTH,
        height:
          58 +
          (words && SECTION_WORDS * LINE_HEIGHT + words) +
          (node.how ? LINE_HEIGHT + 2 : 0) +
          (node.statuses ? LINE_HEIGHT + 4 : 0) +
          (node.edit ? LINE_HEIGHT + 2 : 0) +
          (node.ranged ? LINE_HEIGHT + 2 : 0),
      };
    return {
      width: STEP_WIDTH,
      height:
        44 +
        (words && STEP_WORDS * LINE_HEIGHT + words) +
        Math.max(1, node.ports.length) * 16 +
        picture +
        (node.edit ? LINE_HEIGHT + 2 : 0) +
        (node.ranges?.length ? node.ranges.length * LINE_HEIGHT + 4 : 0),
    };
  }
  return {
    width: FILE_WIDTH,
    height: 40 + fileLines(node).length * LINE_HEIGHT + picture,
  };
}

export const NODE_TYPE = {
  step: "flowStep",
  input: "flowInput",
  outside: "flowOutside",
  result: "flowResult",
} as const;

export type FlowNodeData = {
  node: GraphNode;
  outputRoles?: OutputRole[];
  logicGoals?: { output: string; title: string }[];
  picture: string | null;

  unmade: boolean;
  selected: boolean;

  stopped: boolean;

  changed: boolean;

  starts: boolean;

  mark: ProblemLevel | null;
  direction: Direction;
};
export type FlowNode = Node<FlowNodeData, (typeof NODE_TYPE)[GraphNode["kind"]]>;

export const EDGE_LINE = 9;
const EDGE_CHAR = 11;
const EDGE_LINE_HEIGHT = 14;

export function wordsSize(words: string): { width: number; height: number } {
  const count = Array.from(new Intl.Segmenter().segment(words)).length;
  return {
    width: Math.min(count, EDGE_LINE) * EDGE_CHAR + 10,
    height: Math.ceil(count / EDGE_LINE) * EDGE_LINE_HEIGHT + 6,
  };
}

export interface FlowEdgeData extends Record<string, unknown> {

  points: { x: number; y: number }[];

  labelAt: { x: number; y: number } | null;
  labelSize: { width: number; height: number } | null;
  direction: Direction;

  faded?: boolean;
  moved?: boolean;

  gone?: boolean;
}
export type FlowEdge = Edge<FlowEdgeData, "routed">;

export const FRAME_TYPE = "flowFrame";

const FRAME_ROOM = 14;
export const FRAME_NAME = 28;
const FRAME_HEAD = FRAME_ROOM + FRAME_NAME + 4;
export type FrameNode = Node<{ section: Section; chosen: boolean }, typeof FRAME_TYPE>;
export type DrawnNode = FlowNode | FrameNode;
export function isFrame(node: DrawnNode): node is FrameNode {
  return node.type === FRAME_TYPE;
}

export function laidOut(
  graph: FlowGraph,
  selected: string | null,
  direction: Direction = "LR",
  stopped: ReadonlySet<string> = new Set(),
  changed: ReadonlySet<string> = new Set(),
  marks: ReadonlyMap<string, ProblemLevel> = new Map(),
  framed = false,
  starts: ReadonlySet<string> = new Set(),
  word: (text: string) => string = (text) => text,
): { nodes: FlowNode[]; frames: FrameNode[]; edges: FlowEdge[] } {
  const g = new Graph({ multigraph: true, compound: framed });
  g.setGraph({
    rankdir: direction,
    nodesep: framed ? 48 : 24,
    ranksep: 70,
    marginx: 20,
    marginy: 20,
  });
  g.setDefaultEdgeLabel(() => ({}));
  const reached = fromInputs(graph);

  const unmade = (node: GraphNode) =>
    node.kind === "step" &&
    !reached.has(node.id) &&
    node.role !== "section" &&
    node.role !== "outline" &&
    (pictureOf(node) !== null || !!visualRef(node));
  const frameId = (part: string) => `frame:${part}`;
  const sections = framed
    ? (graph.sections ?? []).filter((section) =>
        graph.nodes.some((n) => n.kind === "step" && n.part === section.id),
      )
    : [];
  const inFrame = new Set(sections.map((section) => section.id));
  for (const section of sections) g.setNode(frameId(section.id), {});
  for (const node of graph.nodes) {
    g.setNode(node.id, sizeOf(node, unmade(node)));
    if (node.kind === "step" && inFrame.has(node.part)) g.setParent(node.id, frameId(node.part));
  }

  const wordsOf = (edge: GraphEdge) =>
    edgeWords(edge.says && word(edge.says)) ??
    (edge.label.startsWith("@") || edge.source === `input:${edge.label}`
      ? undefined
      : word(edge.label));
  for (const edge of graph.edges) {
    const words = wordsOf(edge);
    if (g.hasNode(edge.source) && g.hasNode(edge.target))
      g.setEdge(
        edge.source,
        edge.target,
        words ? { ...wordsSize(words), labelpos: "c" } : {},
        edge.id,
      );
  }
  layout(g);
  const nodes: FlowNode[] = graph.nodes.map((node) => {
    const { x, y, width, height } = g.node(node.id);
    return {
      id: node.id,
      type: NODE_TYPE[node.kind],
      position: { x: x - width / 2, y: y - height / 2 },
      data: {
        node,
        outputRoles: graph.outputRoles,
        picture: unmade(node) ? null : pictureOf(node),
        unmade: unmade(node),
        selected: node.id === selected,
        stopped: stopped.has(node.id),
        changed: changed.has(node.id),
        starts: starts.has(node.id),
        mark: marks.get(node.id) ?? null,
        direction,
      },
      width,
      height,
    };
  });
  const edges: FlowEdge[] = graph.edges.map((edge) => {
    const words = wordsOf(edge);
    const placed =
      g.hasNode(edge.source) && g.hasNode(edge.target)
        ? g.edge(edge.source, edge.target, edge.id)
        : undefined;
    return {
      id: edge.id,
      type: "routed" as const,
      source: edge.source,
      target: edge.target,
      targetHandle: edge.port,
      label: words,
      ariaLabel: [edge.source, edge.target]
        .map((id) => word(id.replace(/^(result|input):/, "")))
        .join(" → "),
      data: {
        points: (placed?.points ?? []).slice(1, -1),
        labelAt:
          words && placed && placed.x !== undefined && placed.y !== undefined
            ? { x: placed.x, y: placed.y }
            : null,
        labelSize: words ? wordsSize(words) : null,
        direction,
        ...(edge.gone ? { gone: true } : {}),
      },
      className:
        selected && (edge.source === selected || edge.target === selected)
          ? "flow-edge-near"
          : undefined,
    };
  });

  const frames: FrameNode[] = sections.map((section) => {
    const inside = nodes.filter(
      (n) => n.data.node.kind === "step" && n.data.node.part === section.id,
    );
    const left = Math.min(...inside.map((n) => n.position.x)) - FRAME_ROOM;
    const top = Math.min(...inside.map((n) => n.position.y)) - FRAME_HEAD;
    const right = Math.max(...inside.map((n) => n.position.x + (n.width ?? 0))) + FRAME_ROOM;
    const bottom = Math.max(...inside.map((n) => n.position.y + (n.height ?? 0))) + FRAME_ROOM;
    return {
      id: frameId(section.id),
      type: FRAME_TYPE,
      position: { x: left, y: top },
      data: { section, chosen: selected === `section:${section.id}` },
      width: right - left,
      height: bottom - top,

      zIndex: -1,
      draggable: false,
      selectable: false,
      focusable: false,
      ...(section.edit === "removed" ? { style: { pointerEvents: "none" as const } } : {}),
    };
  });
  return { nodes, frames, edges };
}

export function graphOfFlow(flow: RunFlow): FlowGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const outOf = new Map<string, string>();
  const steps = flow.steps ?? [];
  steps.forEach((step, i) => {
    if (!step.call) return;
    const id = `#${i}`;
    nodes.push({
      id,
      kind: "step",
      call: step.call,
      function: step.call.split("/")[0],
      form: step.call.split("/").slice(1).join("/"),
      part: "",
      order: 0,
      args: step.args ?? {},
      ports: Object.keys(step.inputs ?? {}),
      outputs: [],
    });
    for (const ref of Object.keys(step.outputs ?? {})) outOf.set(ref, id);
  });
  const named = new Set<string>();
  steps.forEach((step, i) => {
    if (!step.call) return;
    for (const [port, ref] of Object.entries(step.inputs ?? {})) {
      if (typeof ref !== "string") continue;
      let source = outOf.get(ref);
      if (!ref.startsWith("@")) {
        source = `input:${ref}`;
        if (!named.has(ref)) {
          named.add(ref);
          nodes.push({ id: source, kind: "input", name: ref, files: [] });
        }
      }
      if (source)
        edges.push({
          id: `${source}>#${i}:${port}`,
          source,
          target: `#${i}`,
          port,
          label: ref,
        });
    }
  });
  return { nodes, edges };
}

export function connected(graph: FlowGraph, id: string, way: "up" | "down"): Set<string> {
  const seen = new Set<string>([id]);
  const todo = [id];
  while (todo.length) {
    const at = todo.pop()!;
    for (const edge of graph.edges) {
      const next =
        way === "up"
          ? edge.target === at
            ? edge.source
            : null
          : edge.source === at
            ? edge.target
            : null;
      if (next && !seen.has(next)) {
        seen.add(next);
        todo.push(next);
      }
    }
  }
  return seen;
}

export function partHue(order: number): number {
  return (order * 47) % 360;
}

export const EDGE_WORDS = 40;
export function edgeWords(says: string | undefined): string | undefined {
  if (!says) return undefined;
  const chars = Array.from(new Intl.Segmenter().segment(says), (part) => part.segment);
  return chars.length > EDGE_WORDS ? `${chars.slice(0, EDGE_WORDS - 1).join("")}…` : says;
}

export function folded(graph: FlowGraph, fold: ReadonlySet<string>): FlowGraph {
  if (!fold.size) return graph;
  const sections = new Map((graph.sections ?? []).map((s) => [s.id, s]));
  const into = new Map<string, string>();
  const counts = new Map<string, number>();
  const edits = new Map<string, Record<EditState, number>>();
  const implementations = sectionImplementations(graph);
  const ranged = new Map<string, { count: number; moved: number }>();
  for (const node of graph.nodes) {
    if (node.kind === "step" && node.part && fold.has(node.part) && sections.has(node.part)) {
      into.set(node.id, `section:${node.part}`);

      if (node.role !== "outline" && node.edit?.state !== "removed")
        counts.set(node.part, (counts.get(node.part) ?? 0) + 1);
      if (node.edit) {
        const had = edits.get(node.part) ?? { added: 0, changed: 0, removed: 0 };
        edits.set(node.part, { ...had, [node.edit.state]: had[node.edit.state] + 1 });
      }
      if (node.ranges?.length) {
        const had = ranged.get(node.part) ?? { count: 0, moved: 0 };
        ranged.set(node.part, {
          count: had.count + node.ranges.length,
          moved: had.moved + node.ranges.filter((r) => r.moved !== undefined).length,
        });
      }
    }
  }
  const nodes: GraphNode[] = [];
  const placed = new Set<string>();
  for (const node of graph.nodes) {
    const stand = into.get(node.id);
    if (!stand) {
      nodes.push(node);
      continue;
    }
    if (placed.has(stand)) continue;
    placed.add(stand);
    const section = sections.get((node as { part: string }).part)!;
    nodes.push({
      id: stand,
      kind: "step",
      role: "section",
      call: section.name,
      function: section.name,
      form: "",
      part: section.id,
      order: section.order,
      args: {},
      ports: ["in"],
      outputs: [],
      does: section.does,
      count: counts.get(section.id) ?? 0,
      implementations: implementations.get(section.id),
      ...(section.uses?.length
        ? { how: section.uses.map((u) => u.meaning || u.word).join(" / ") }
        : {}),
      ...(section.edit || edits.has(section.id)
        ? {
            edit: {
              state: section.edit ?? "changed",
              counts: edits.get(section.id) ?? { added: 0, changed: 0, removed: 0 },
            },
          }
        : {}),
      ...(ranged.has(section.id) ? { ranged: ranged.get(section.id) } : {}),
    });
  }
  const edges = new Map<string, GraphEdge>();
  for (const edge of graph.edges) {
    const source = into.get(edge.source) ?? edge.source;
    const target = into.get(edge.target) ?? edge.target;
    if (source === target) continue;
    const port = into.has(edge.target) ? "in" : edge.port;
    const id = `${source}>${target}:${port}`;
    if (!edges.has(id)) edges.set(id, { ...edge, id, source, target, port });
  }
  return { ...graph, nodes, edges: [...edges.values()] };
}

export function sectionDetail(graph: FlowGraph, part: string): FlowGraph {
  const sections = new Map((graph.sections ?? []).map((s) => [s.id, s]));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const inside = new Set(
    graph.nodes.filter((n) => n.kind === "step" && n.part === part).map((n) => n.id),
  );
  const nodes: GraphNode[] = graph.nodes.filter((n) => inside.has(n.id));
  const added = new Set<string>();
  const standIn = (other: GraphNode, way: "from" | "to"): string => {
    if (other.kind !== "step") {
      if (!added.has(other.id)) {
        added.add(other.id);
        nodes.push(other);
      }
      return other.id;
    }
    const section = other.part ? sections.get(other.part) : undefined;
    const id = `${way}:${section ? `section:${section.id}` : other.id}`;
    if (!added.has(id)) {
      added.add(id);
      nodes.push({
        id,
        kind: "outside",
        name: section?.name ?? other.function,
        files: [],
        boundary: way,
      });
    }
    return id;
  };
  const edges = new Map<string, GraphEdge>();
  for (const edge of graph.edges) {
    const from = inside.has(edge.source);
    const to = inside.has(edge.target);
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (from && to) edges.set(edge.id, edge);
    else if (to && source) {
      const id = standIn(source, "from");
      const key = `${id}>${edge.target}:${edge.port}`;
      edges.set(key, { ...edge, id: key, source: id });
    } else if (from && target) {
      const id = standIn(target, "to");
      const port = target.kind === "result" ? edge.port : "in";
      const key = `${edge.source}>${id}:${port}`;
      edges.set(key, { ...edge, id: key, target: id, port });
    }
  }
  return { ...graph, nodes, edges: [...edges.values()] };
}
