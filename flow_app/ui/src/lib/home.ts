import type { AgentKey, Progress, StageName, WorkerPlace } from "@/api/types";
import type { Route } from "@/lib/route";

const PLACES: Record<AgentKey, WorkerPlace> = { reception: "library", steward: "dataset" };

export const WORKERS = Object.keys(PLACES) as AgentKey[];

export function placeOfWorker(agent: AgentKey): WorkerPlace | undefined {
  return PLACES[agent];
}

export function workerAt(place: WorkerPlace): AgentKey {
  return WORKERS.find((key) => PLACES[key] === place) as AgentKey;
}

export function stageNow(progress: Progress | null | undefined): StageName {
  return progress?.stages.find((s) => s.state === "now")?.stage ?? "production";
}

export function homeOf(agent: AgentKey, datasetId: string): Route {
  if (placeOfWorker(agent) === "library") return { screen: "library" };
  return { screen: "gallery", datasetId, stage: null, recordId: null };
}
