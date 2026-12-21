import { operationText } from "@/i18n/exampleText";
import type { Lang } from "@/i18n";
import { Graph, layout } from "@dagrejs/dagre";
import type { FlowGraph, GraphEdge, GraphNode, Section, GivenValue } from "./flowGraph";
import { pathTo } from "./logicPath";

export type LogicGroup = {
  title: string;
  method: string;
  members: string[];
  inlet?: string;
  outlet?: string;
};
export type Goal = {
  title: string;
  output: string;
  summary: string;
  steps: { groups: number[]; text: string }[];
};
export type LogicView = { groups: LogicGroup[]; goals: Goal[]; english?: Record<string, string> };
export type LogicCall = Extract<GraphNode, { kind: "step" }>;

export function localizedGraph(graph: FlowGraph, lang: Lang): FlowGraph {
  if (lang !== "en") return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((n) =>
      n.kind === "step" && n.table_does
        ? { ...n, table_does: operationText(n.table_does, lang) }
        : n,
    ),
    sections: graph.sections?.map((s) =>
      s.uses?.length
        ? { ...s, uses: s.uses.map((u) => ({ ...u, meaning: operationText(u.meaning, lang) })) }
        : s,
    ),
  };
}

function calls(graph: FlowGraph) {
  return graph.nodes.filter(
    (n): n is LogicCall => n.kind === "step" && n.edit?.state !== "removed",
  );
}

export function canExplain(graph: FlowGraph | null | undefined) {
  if (!graph) return false;
  const steps = calls(graph);
  return steps.length > 0 && steps.every((n) => n.role !== "outline");
}

export function savedLogic(graph: FlowGraph, wholeTitle: string): LogicView {
  const groups = new Map<string, LogicGroup>();
  const sections = new Map(graph.sections?.map((s) => [s.id, s]));
  for (const node of calls(graph)) {
    const section = sections.get(node.part);
    const key = section ? "s:" + node.part : "n:" + node.id;
    const group = groups.get(key) ?? {
      title: section?.name || node.function || node.call || node.id,
      method: section?.does || node.does || node.table_does || "",
      members: [],
    };
    group.members.push(node.id);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  const outputs = graph.outputRoles?.filter((r) => r.role === "final").map((r) => r.name);
  const goals = (outputs?.length ? outputs : [""]).map((output) => {
    const ids = new Set(calls(pathTo(graph, output) ?? graph).map((n) => n.id));
    return {
      output,
      title: output || wholeTitle,
      summary: "",
      steps: list.flatMap((g, i) =>
        g.members.some((id) => ids.has(id)) ? [{ groups: [i + 1], text: g.title }] : [],
      ),
    };
  });
  return { groups: list, goals };
}

export const ordinal = (id: number) => String(id).padStart(2, "0");

export function numbers(groupIds: number[]) {
  const result: string[] = [];
  for (let i = 0; i < groupIds.length; i++) {
    const start = groupIds[i];
    while (groupIds[i + 1] === groupIds[i] + 1) i++;
    result.push(ordinal(start) + (groupIds[i] === start ? "" : "–" + ordinal(groupIds[i])));
  }
  return result.join(", ");
}

export function logicMap(graph: FlowGraph, view: LogicView) {
  const functions = new Map(calls(graph).map((n) => [n.id, n]));
  const owner = new Map<string, number>();
  const groups = view.groups.map((group, i) => {
    const id = i + 1;
    const members = group.members.flatMap((ref) => {
      const node = functions.get(ref);
      if (!node || owner.has(ref)) return [];
      owner.set(ref, id);
      return [node];
    });
    return { ...group, id, members };
  });
  const goals = view.goals.map((goal, i) => {
    const path = (goal.output && pathTo(graph, goal.output)) || graph;
    const used = new Set(calls(path).map((n) => n.id));
    const wires = new Set(path.edges.map((e) => e.id));
    const active = groups.filter((g) => g.members.some((n) => used.has(n.id)));
    const end = path.nodes.find((n) => n.kind === "result" && n.name === goal.output);
    const result = end && path.edges.find((e) => e.target === end.id);
    const last = (result && owner.get(result.source)) ?? active.at(-1)?.id;
    return { ...goal, id: -(i + 1), used, wires, active, last, result };
  });
  const endpoints = new Map(
    goals.flatMap((g) => (g.result ? [[g.result.target, g.id] as const] : [])),
  );
  const links = new Map<string, { from: number; to: number; edges: GraphEdge[] }>();
  for (const edge of graph.edges) {
    if (edge.gone) continue;
    const from = owner.get(edge.source);
    const to = owner.get(edge.target) ?? endpoints.get(edge.target);
    if (!from || !to || from === to) continue;
    const key = from + ">" + to;
    const link = links.get(key) ?? { from, to, edges: [] };
    link.edges.push(edge);
    links.set(key, link);
  }
  return { groups, goals, links: [...links.values()], owner };
}
export type LogicMap = ReturnType<typeof logicMap>;
export type LogicGoal = LogicMap["goals"][number];

export function mainLinks(map: LogicMap) {
  const delivered = new Set(map.goals.map((goal) => goal.result?.label));
  const important = new Set(
    map.links.filter((l) => l.to < 0 || l.edges.some((e) => delivered.has(e.label))),
  );
  for (const goal of [...map.goals, null]) {
    const links = map.links.filter((l) => !goal || l.edges.some((e) => goal.wires.has(e.id)));
    const outgoing = new Map<number, number[]>();
    for (const l of links) outgoing.set(l.from, [...(outgoing.get(l.from) ?? []), l.to]);
    for (const l of links) {
      if (important.has(l)) continue;
      const seen = new Set([l.from]);
      const todo = (outgoing.get(l.from) ?? []).filter((i) => i !== l.to);
      while (todo.length) {
        const i = todo.pop()!;
        if (seen.has(i)) continue;
        seen.add(i);
        todo.push(...(outgoing.get(i) ?? []));
      }
      if (!seen.has(l.to)) important.add(l);
    }
  }

  const omitted = map.links.filter((l) => !important.has(l));
  const outgoing = new Map<number, Set<number>>();
  for (const { from, to } of important) {
    const dest = outgoing.get(from) ?? new Set<number>();
    dest.add(to);
    outgoing.set(from, dest);
  }
  for (const l of omitted) {
    const sibling = [...outgoing.values()].some(
      (dest) =>
        dest.has(l.from) &&
        [...dest].some((j) => outgoing.get(l.from)?.has(j) && outgoing.get(j)?.has(l.to)),
    );
    if (sibling || (omitted.length <= 4 && l.edges.some((e) => e.says))) important.add(l);
  }
  return map.links.filter((link) => important.has(link));
}

type Point = { x: number; y: number };
type Box = Point & { id: number; width: number; height: number };
type Drawing = {
  width: number;
  height: number;
  nodes: Box[];
  links: (LogicMap["links"][number] & { points: Point[]; note?: Point & { text: string } })[];
};
const units = (title: string) =>
  Array.from(title).reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 0.56 : 1), 0);

function columnLayout(
  map: LogicMap,
  links: LogicMap["links"],
  word: (text: string) => string,
): Drawing | undefined {
  if (links.some((l) => l.to > 0 && l.from >= l.to)) return;
  const chains = new Map<number, number[]>();
  let main: number[] = [];
  for (const g of map.groups) {
    let chain: number[] = [];
    for (const link of links)
      if (link.to === g.id) {
        const prior = chains.get(link.from)!;
        if (prior.length > chain.length) chain = prior;
      }
    chain = [...chain, g.id];
    chains.set(g.id, chain);
    if (chain.length > main.length) main = chain;
  }
  const side = map.groups.map((g) => g.id).filter((id) => !main.includes(id));
  const exits = links.filter((l) => l.to < 0);
  if (
    new Set(exits.map((e) => e.from)).size !== exits.length ||
    exits.some((e) => !main.includes(e.from))
  )
    return;
  const branch = links.filter((l) => side.includes(l.from) || side.includes(l.to));
  const fork = branch.find((l) => l.to === side[0]);
  const join = branch.find((l) => l.from === side.at(-1));
  if (
    side.length &&
    (!fork ||
      !join ||
      branch.length !== side.length + 1 ||
      side.some((id, i) => i > 0 && !branch.some((l) => l.from === side[i - 1] && l.to === id)) ||
      main.indexOf(join.to) - main.indexOf(fork.from) <= side.length)
  )
    return;

  const has = (from: number, to: number) => links.some((l) => l.from === from && l.to === to);
  const pair = main.findIndex(
    (id, i) =>
      i > 0 &&
      i + 2 < main.length &&
      has(main[i - 1], main[i + 1]) &&
      has(id, main[i + 2]) &&
      ![...branch, ...exits].some((l) => [l.from, l.to].some((n) => n === id || n === main[i + 1])),
  );
  const row = (id: number) => {
    const i = main.indexOf(id);
    return pair >= 0 && i > pair ? i - 1 : i;
  };
  if (fork && join && row(join.to) - row(fork.from) <= side.length) return;
  const shortcuts = links.filter((l) => row(l.from) >= 0 && row(l.to) > row(l.from) + 1);
  if (shortcuts.length > 5) return;
  const width = pair >= 0 ? 182 : side.length ? 202 : 246;
  const tall = [...map.groups, ...map.goals].some((n) => units(n.title) > (width - 44) / 13);
  const height = tall ? 55 : pair >= 0 ? 42 : 38;
  const pitch = height + 20;
  const offset = pair >= 0 ? width / 2 + 12 : 0;
  const center = (side.length ? width + 42 : 12) + width / 2 + offset;
  const right = center + width + offset + 46;
  const y = (index: number) => 12 + height / 2 + index * pitch;
  const boxes = new Map<number, Box>();
  const put = (id: number, x: number, y: number) => boxes.set(id, { id, x, y, width, height });
  main.forEach((id, i) =>
    put(id, center + (row(id) === pair ? (i === pair ? -offset : offset) : 0), y(row(id))),
  );
  if (fork && join) {
    const start = row(fork.from),
      end = row(join.to);
    side.forEach((id, i) =>
      put(id, 12 + width / 2, y(start + ((end - start) * (i + 1)) / (side.length + 1))),
    );
  }
  exits.forEach((e) => put(e.to, right, boxes.get(e.from)!.y));
  const notes: number[] = [];
  const wires = links.map((link) => {
    const a = boxes.get(link.from)!,
      b = boxes.get(link.to)!;
    const mid = (a.y + b.y) / 2;
    if (link.to < 0 || a.y === b.y)
      return {
        ...link,
        points: [
          { x: a.x + width / 2, y: a.y },
          { x: b.x - width / 2, y: b.y },
        ],
      };
    if (link === fork)
      return {
        ...link,
        points: [
          { x: a.x - width / 2, y: a.y },
          { x: b.x, y: a.y },
          { x: b.x, y: b.y - height / 2 },
        ],
      };
    if (link === join)
      return {
        ...link,
        points: [
          { x: a.x, y: a.y + height / 2 },
          { x: a.x, y: b.y },
          { x: b.x - width / 2, y: b.y },
        ],
      };
    if (a.x !== b.x && b.y - a.y === pitch) {
      const dx = a.x === center ? (b.x - a.x) / 2 : 0;
      const end = b.x === center ? b.x + (a.x - b.x) / 2 : b.x;
      return {
        ...link,
        points: [
          { x: a.x + dx, y: a.y + height / 2 },
          { x: a.x + dx, y: mid },
          { x: end, y: mid },
          { x: end, y: b.y - height / 2 },
        ],
      };
    }
    const i = shortcuts.indexOf(link);
    if (i >= 0) {
      const x = center + offset + width / 2 + 12 + i * 8;
      const reused = map.goals.find((g) => link.edges.some((e) => e.label === g.result?.label));
      const description = link.edges.find((e) => e.says)?.says;
      const label = reused
        ? word(reused.title)
        : description && word(description).split(/\p{Po}/u)[0];
      const note =
        label &&
        units(label) <= 15 &&
        exits.length &&
        b.y - a.y > 2 * pitch &&
        !notes.some((y) => Math.abs(y - mid) < pitch) &&
        !exits.some((e) => Math.abs(boxes.get(e.from)!.y - mid) < pitch / 2)
          ? { x: right - width / 2, y: mid, text: ordinal(link.from) + "  " + label }
          : undefined;
      if (note) notes.push(mid);
      return {
        ...link,
        note,
        points: [
          { x: a.x + width / 2, y: a.y + 10 },
          { x, y: a.y + 10 },
          { x, y: b.y - 9 },
          { x: b.x + width / 2, y: b.y - 9 },
        ],
      };
    }
    return {
      ...link,
      points: [
        { x: a.x, y: a.y + height / 2 },
        { x: b.x, y: b.y - height / 2 },
      ],
    };
  });
  return {
    nodes: [...boxes.values()],
    links: wires,
    width: (exits.length ? right : center + offset + 58) + width / 2 + 12,
    height: y(row(main.at(-1)!)) + height / 2 + 12,
  };
}

export function logicLayout(
  map: LogicMap,
  word: (text: string) => string = (text) => text,
): Drawing {
  const links = mainLinks(map);
  const columns = columnLayout(map, links, word);
  if (columns) return columns;
  const dag = new Graph();
  const roomy = map.goals.length <= 2;
  dag.setGraph({ rankdir: "TB", nodesep: 25, ranksep: 19, edgesep: 13, marginx: 12, marginy: 12 });
  dag.setDefaultEdgeLabel(() => ({}));
  for (const node of [...map.groups, ...map.goals.filter((g) => g.result)]) {
    const height = units(node.title) > (roomy ? 15 : node.id < 0 ? 11 : 9) ? 56 : 40;
    dag.setNode(String(node.id), { width: roomy ? 246 : 214, height });
  }
  for (const { from, to } of links) dag.setEdge(String(from), String(to));
  layout(dag);
  const width = dag.graph().width!;
  const nodes = dag.nodes().map((key) => ({ ...dag.node(key), id: Number(key) }));

  let order = 0;
  for (const a of nodes)
    for (const b of nodes)
      if (a.id * b.id > 0 && Math.abs(a.id) < Math.abs(b.id) && a.y === b.y)
        order += Math.sign(b.x - a.x);
  const orient = <T extends Point>(p: T) => (order < 0 ? { ...p, x: width - p.x } : p);
  return {
    width,
    height: dag.graph().height!,
    nodes: nodes.map(orient),
    links: links.map((link) => ({
      ...link,
      points: (dag.edge(String(link.from), String(link.to)).points as Point[]).map(orient),
    })),
  };
}

export function groupGraph(graph: FlowGraph, view: LogicView): FlowGraph {
  const all = calls(graph);
  const nodes = new Map(all.map((n) => [n.id, n]));
  const specs = new Map(graph.sections?.flatMap((s) => Object.entries(s.gives ?? {})));
  const owner = new Map<string, Section>();
  const sections: Section[] = [];
  for (const group of view.groups) {
    const first = nodes.get(group.members[0]);
    if (!first || group.members.some((id) => !nodes.has(id) || owner.has(id))) return graph;
    const same =
      group.members.every((id) => nodes.get(id)?.part === first.part) &&
      all.filter((n) => n.part === first.part).length === group.members.length;
    const original = same ? graph.sections?.find((s) => s.id === first.part) : undefined;
    const section: Section = {
      rules: [],
      ...original,
      original: original?.id,
      id: "logic:" + first.id,
      order: sections.length,
      name: group.title,
      does: group.method,
      members: group.members,
      ports: group.inlet && group.outlet ? { inlet: group.inlet, outlet: group.outlet } : undefined,
      takes: [],
      gives: {},
      filled: true,
    };
    sections.push(section);
    for (const id of group.members) owner.set(id, section);
  }
  if (owner.size !== all.length) return graph;
  const constants = new Set(
    graph.nodes.flatMap((n) => (n.kind === "input" && n.constant ? [n.id] : [])),
  );
  const exposed = new Set<string>();
  for (const edge of graph.edges) {
    const from = owner.get(edge.source),
      to = owner.get(edge.target);
    if (edge.gone || from === to || constants.has(edge.source)) continue;
    if (to && !to.takes!.includes(edge.label)) to.takes!.push(edge.label);
    if (from) exposed.add(edge.label);
  }
  const updated = graph.nodes.map((n) => {
    const group = owner.get(n.id);
    if (n.kind !== "step" || !group) return n;
    for (const out of n.outputs)
      if (exposed.has(out.name)) {
        const spec: GivenValue = specs.get(out.name) ?? {
          does: n.does || n.table_does || n.function,
        };
        group.gives![out.name] = spec;
      }
    return { ...n, part: group.id, order: group.order };
  });
  const logicGoals = view.goals
    .filter((g) => g.output)
    .map(({ output, title }) => ({ output, title }));
  const outputRoles = graph.outputRoles?.map((r) =>
    logicGoals.some((g) => g.output === r.name) ? { ...r, role: "final" as const } : r,
  );
  return { ...graph, nodes: updated, sections, logicGoals, outputRoles };
}

export function handoffs(graph: FlowGraph, map: LogicMap, goal: LogicGoal, id: number) {
  const inbound: string[] = [];
  const outbound: string[] = [];
  const label = (i: number) =>
    i < 0 ? map.goals[-i - 1].title : ordinal(i) + " " + map.groups[i - 1].title;
  const inputs = new Set(
    graph.nodes.flatMap((n) => (n.kind === "input" && !n.constant ? [n.id] : [])),
  );
  for (const edge of graph.edges) {
    if (
      inputs.has(edge.source) &&
      map.owner.get(edge.target) === id &&
      goal.wires.has(edge.id) &&
      !inbound.includes(edge.label)
    )
      inbound.push(edge.label);
  }
  for (const link of [...map.links].sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (link.from !== id && link.to !== id) continue;
    const refs = [
      ...new Set(link.edges.filter((e) => goal.wires.has(e.id)).map((e) => e.label)),
    ].join(", ");
    if (!refs) continue;
    if (link.from === id) outbound.push(refs + " → " + label(link.to));
    else inbound.push(label(link.from) + " → " + refs);
  }
  return { inbound, outbound };
}
