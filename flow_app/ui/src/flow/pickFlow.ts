import type { FlowGraph, GraphEdge, Section } from "./flowGraph";
import type { LookingAt } from "@/lib/talk";
import { t } from "@/i18n";

export interface PickedTarget {
  key: string;
  name: string;
}
export function focusNames(
  graph: FlowGraph | null | undefined,
  focus: LookingAt["flow"],
  picks: PickedTarget[],
  group?: Section,
): string[] {
  if (!focus || !graph) return [];
  const names = new Set<string>();
  const add = (name?: string) => {
    if (name) names.add(name.slice(0, 1024));
  };
  const nodeName = (id: string) => {
    const node = graph.nodes.find((item) => item.id === id);
    if (node?.kind === "step")
      return graph.sections?.find((section) => section.id === node.part)?.name || node.function;
    return node?.name;
  };
  if (
    focus.targets?.length &&
    group &&
    !picks.length &&
    focus.targets.every((key) => group.members?.includes(key))
  )
    return [group.name.slice(0, 1024)];
  if (focus.section) add(graph.sections?.find((section) => section.id === focus.section)?.name);
  if (focus.step) add(nodeName(focus.step));
  for (const id of focus.targets ?? []) {
    const edge = graph.edges.find((item) => "edge:" + item.id === id);
    if (edge) {
      add([nodeName(edge.source), nodeName(edge.target)].filter(Boolean).join(" → "));
    } else {
      add(nodeName(id) || picks.find((pick) => pick.key === id)?.name);
    }
  }
  return [...names];
}
export interface PickRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
type Point = { x: number; y: number };

export function toRegion(a: Point, b: Point): PickRect {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  };
}

export function overlapsItem(item: PickRect, frame: PickRect) {
  const dx = Math.min(item.right, frame.right) - Math.max(item.left, frame.left);
  const dy = Math.min(item.bottom, frame.bottom) - Math.max(item.top, frame.top);
  if (dx < 0 || dy < 0) return false;

  return (
    dx >= Math.min(8, (item.right - item.left) * 0.2, (frame.right - frame.left) * 0.5) &&
    dy >= Math.min(8, (item.bottom - item.top) * 0.2, (frame.bottom - frame.top) * 0.5)
  );
}

const wholeId = (id: string) =>
  id.replace(/^(?:from|to):/, "").replace(/^(?:outline|frame):/, "section:");
export function pickNode(graph: FlowGraph, id: string): PickedTarget[] {
  const key = wholeId(id);
  const section = graph.sections?.find((s) => "section:" + s.id === key);
  if (section?.members) return section.members.flatMap((ref) => pickNode(graph, ref));
  if (section) return [{ key, name: section.name }];
  const node = graph.nodes.find((n) => n.id === key);
  if (!node) return [];
  return [
    {
      key,
      name:
        node.kind === "step"
          ? [node.id, node.function].join(" ")
          : t(node.kind === "result" ? "pin.output" : "pin.input", { name: node.name }),
    },
  ];
}

export function pickEdge(graph: FlowGraph, shown: GraphEdge): PickedTarget[] {
  const exact = graph.edges.find((e) => e.id === shown.id);
  const parts = new Map(
    graph.nodes.flatMap((n) =>
      n.kind === "step" && n.part ? [[n.id, "section:" + n.part] as const] : [],
    ),
  );
  const matches = (id: string, shown: string) =>
    wholeId(shown) === id || parts.get(id) === wholeId(shown);
  const edges = exact
    ? [exact]
    : graph.edges.filter(
        (e) =>
          matches(e.source, shown.source) &&
          matches(e.target, shown.target) &&
          (wholeId(shown.target).startsWith("section:") || e.port === shown.port),
      );
  return edges.map((e) => ({
    key: "edge:" + e.id,
    name: e.label + " → " + e.target + "." + e.port,
  }));
}

type ElementTargets = Map<Element, PickedTarget[]>;
function elements(host: HTMLElement, graph: FlowGraph, shown: FlowGraph) {
  const nodes: ElementTargets = new Map(),
    edges: ElementTargets = new Map();
  for (const el of host.querySelectorAll<HTMLElement>(
    "[data-pick-node],.react-flow__node[data-id]",
  )) {
    const id = el.dataset.pickNode ?? el.dataset.id;
    if (!id || id.startsWith("frame:")) continue;
    const items = pickNode(graph, id);
    if (items.length) nodes.set(el, items);
  }

  for (const el of host.querySelectorAll<HTMLElement>("[data-pick-members]")) {
    const ids: string[] = JSON.parse(el.dataset.pickMembers!);
    const items = ids.flatMap((id) => pickNode(graph, id));
    if (items.length) nodes.set(el, items);
  }
  const byId = new Map(shown.edges.map((e) => [e.id, e]));
  for (const el of host.querySelectorAll("[data-line-words],.react-flow__edge[data-id]")) {
    const id = el.getAttribute("data-line-words") ?? el.getAttribute("data-id");
    const edge = id && byId.get(id);
    if (!edge) continue;
    const items = pickEdge(graph, edge);
    const path = el.querySelector(".react-flow__edge-path");
    if (items.length) edges.set(path ?? el, items);
  }
  return { nodes, edges };
}

function wireHit(path: SVGPathElement, frame: PickRect) {
  const pad = {
    left: frame.left - 5,
    top: frame.top - 5,
    right: frame.right + 5,
    bottom: frame.bottom + 5,
  };
  const box = path.getBoundingClientRect();
  if (box.right < pad.left || box.bottom < pad.top || box.left > pad.right || box.top > pad.bottom)
    return false;
  const m = path.getScreenCTM();
  if (!m) return false;
  const length = path.getTotalLength();
  const steps = Math.max(1, Math.min(1500, Math.ceil((length * Math.hypot(m.a, m.b)) / 4)));
  for (let i = 0; i <= steps; i++) {
    const p = path.getPointAtLength((i * length) / steps).matrixTransform(m);
    if (p.x >= pad.left && p.x <= pad.right && p.y >= pad.top && p.y <= pad.bottom) return true;
  }
  return false;
}

export function collectTargets(
  host: HTMLElement,
  graph: FlowGraph,
  shown: FlowGraph,
  frame: PickRect,
) {
  const { nodes, edges } = elements(host, graph, shown);
  const read = (items: ElementTargets) => {
    const hits = new Map<string, PickedTarget>();
    for (const [el, targets] of items) {
      if (!el.getClientRects().length) continue;
      if (
        el instanceof SVGPathElement
          ? !wireHit(el, frame)
          : !overlapsItem(el.getBoundingClientRect(), frame)
      )
        continue;
      for (const it of targets) hits.set(it.key, it);
    }
    return [...hits.values()];
  };
  const objects = read(nodes);
  return objects.length ? objects : read(edges);
}

export function flagTargets(
  host: HTMLElement,
  graph: FlowGraph,
  shown: FlowGraph,
  targets: PickedTarget[],
) {
  const ids = new Set(targets.map((t) => t.key));
  const { nodes, edges } = elements(host, graph, shown);
  for (const [el, items] of [...nodes, ...edges]) {
    el.toggleAttribute(
      "data-flow-chosen",
      items.some((item) => ids.has(item.key)),
    );
  }
}
