import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { ProcessSelection } from "@/lib/route";
import { keyOf } from "@/lib/useApi";
import type { FlowGraph } from "./flowGraph";
import { inspections, selectInspection, type Inspection } from "./inspection";
import { initialInspection } from "./logicPath";

type Picked = ProcessSelection & { path: string };
export interface DisplayChoices {
  state: "new" | "ready" | "writing" | "fallback";
  focus?: ProcessSelection & { path?: string };
  choices: Picked[];
  defaults?: Picked[];
}

export function useDisplayChoices(
  base: string,
  enabled: boolean,
  source: { write?: number | null; revision?: number },
  answer?: number,
) {
  const path = base + "/display-choices";
  const body = { ...source, answer };
  const query = useQuery<DisplayChoices>({
    queryKey: [...keyOf(path), body],
    enabled: enabled && !!(source.write || source.revision),
    staleTime: 120_000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.state === "writing" ? 5000 : false),
    queryFn: async ({ signal }) => {
      await Promise.resolve();
      signal.throwIfAborted();
      return api<DisplayChoices>(path, {
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
      });
    },
  });
  return query.data;
}

export function displayPorts(stages: Inspection[], path: string, data?: DisplayChoices) {
  const choices = new Map<string, ProcessSelection>();
  const take = (stage: Inspection, choice: ProcessSelection) => {
    const section = stage.part.id;
    if (choices.has(section)) return;
    const resolved = selectInspection([stage], { ...choice, section })?.selection;
    if (resolved && resolved.inlet === choice.inlet && resolved.outlet === choice.outlet)
      choices.set(section, resolved);
  };
  for (const choice of [...(data?.choices ?? []), ...(data?.defaults ?? [])]) {
    if (path && choice.path !== path) continue;

    const stage = stages.find(
      (s) =>
        s.part.id === choice.section ||
        (s.part.members && s.outputs.some((o) => o.ref === choice.outlet)),
    );
    if (stage) take(stage, choice);
  }
  for (const stage of stages) {
    if (stage.part.ports) take(stage, { section: stage.part.id, ...stage.part.ports });
  }
  return choices;
}

export function displayOpening(
  graph: FlowGraph,
  path: string,
  current: ProcessSelection | undefined,
  picks: Map<string, ProcessSelection>,
) {
  const initial = initialInspection(graph, path, current);
  if (!initial) return;
  const pick = picks.get(initial.section);
  if (!pick) return initial;

  if (current?.section === initial.section) {
    if (
      (current.inlet && current.inlet !== pick.inlet) ||
      (current.outlet && current.outlet !== pick.outlet)
    )
      return initial;
  } else if (path && initial.outlet && initial.outlet !== pick.outlet) {

    return initial;
  }
  return pick;
}

export function portsFor(graph: FlowGraph | null | undefined, path: string, data?: DisplayChoices) {
  return displayPorts(graph ? inspections(graph) : [], path, data);
}
