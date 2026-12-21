import type { ProcessSelection } from "@/lib/route";
import type { FlowGraph } from "./flowGraph";
import type { FlowLook } from "./flowData";
import { inspections, selectInspection, type Port } from "./inspection";
import { pathTo } from "./logicPath";
import type { LogicGoal, LogicMap } from "./logicView";
import type { Outcome } from "./outcomes";

export const chartLimits = { min: 22, max: 85 };

export function chartPercent(preferred: number, space?: number, content = 0) {
  const limit = space && space > 0 ? Math.floor(((space - content) * 100) / space) : 100;
  return Math.max(chartLimits.min, Math.min(chartLimits.max, Math.round(preferred), limit));
}

export function readingGroup(map: LogicMap, goal: LogicGoal, selection: string | null) {
  if (!selection?.startsWith("logic:")) return;
  const id = map.owner.get(selection.slice(6));
  return goal.active.find((group) => group.id === id);
}

export function readingTarget(map: LogicMap, goal: LogicGoal, id: number) {
  const group = map.groups[id - 1];
  if (!group) return;
  const next = goal.active.includes(group) ? goal : map.goals.find((g) => g.active.includes(group));
  if (!next) return;
  const anchor = group.members.find((n) => next.used.has(n.id));
  if (anchor) return { goal: next, anchor: anchor.id };
}

export function illustratedPorts(
  path: FlowGraph,
  look: Pick<FlowLook, "pictures" | "boxes" | "frames">,
  preferred: Map<string, ProcessSelection>,
) {
  const choices = new Map(preferred);
  const image = (p: Port) => !!look.pictures[p.ref];
  const boxes = (p: Port) =>
    p.spec?.info === "bbox" && !!look.boxes?.[p.ref] && !look.frames?.[p.ref];
  for (const stage of inspections(path)) {
    const section = stage.part.id;
    if (choices.has(section) || !stage.part.members?.length) continue;
    const last = [...stage.outputs].reverse();
    const output =
      stage.outputs.find((p) => p.result && (image(p) || boxes(p))) ??
      last.find(image) ??
      last.find(boxes);
    if (!output) continue;
    const match = selectInspection([stage], { section, outlet: output.ref });
    if (!match) continue;
    const input = match.inputs.find((p) => p.original || image(p)) ?? match.input;
    choices.set(section, { section, inlet: input?.ref, outlet: output.ref });
  }
  return choices;
}

export function readingStage(
  graph: FlowGraph,
  goal: LogicGoal,
  part: string,
  picks?: Map<string, ProcessSelection>,
) {
  const path = goal.output ? pathTo(graph, goal.output) : graph;
  if (!path) return;
  const stage = inspections(path).find((s) => s.part.id === part);
  if (!stage) return;

  const pair = picks?.get(part) ?? stage.part.ports;
  const outlet = stage.outputs.find((p) => p.ref === goal.result?.label)?.ref ?? pair?.outlet;
  return selectInspection([stage], { section: part, inlet: pair?.inlet, outlet });
}

export function readingResult(
  outcome: Outcome | null,
  run: string | undefined,
  imageId: string,
  name: string,
) {

  if (!outcome || outcome.id !== run || outcome.trial || outcome.moved?.length || !name) return;
  const result = outcome.results.find((r) => r.image_id === imageId);
  const saved = result?.outputs[name];
  if (!result || result.refusal || !saved || saved.items) return;

  if (saved.marks || (saved.sha256 && (saved.ext === "png" || saved.ext === "npy"))) {
    return result;
  }
}
