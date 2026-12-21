import { createContext } from "react";
import type { KeptSweep } from "./flowSweep";
import { movedKey, type Moved } from "./flowRanges";

export interface Parameter extends Moved {
  trials?: {
    trial_id: string;
    tried_at: string;
    write: number;
    baseline: number;
    tested: number[];
  }[];
  initial?: number;
  baseline?: boolean;
  adjusted?: { value: number; trial: string; write: number; reason: string | null; good: number[] };
}
export interface Inspection {
  name: string;
  output: string;
  image_id: string;
  box: number[] | null;
  item: number;
  channel?: number | null;
}

export interface Assessment {
  inspections?: Inspection[];
  id: number;
  write: number;
  at: string;
  run: string;
  status: "hold" | "reject" | "verified";
  checked_outputs: string[];
  evidence: string;
  no_tuning: string;
  remaining: string;
  choices: {
    trial_id: string;
    criterion: string;
    question?: string;
    concern?: string;
    good: number[];
    chosen: number | null;
    reason: string;
    comparisons?: StudyPicture[];
    supplements?: StudyPicture[];
  }[];
}
interface StudyPicture {
  image_id: string;
  output: string;
  regions: { label: string; goal: string }[];
}
export interface Study {
  write: number;
  run?: string | null;
  phase:
    | "draft"
    | "manual"
    | "partial"
    | "initial"
    | "tuned"
    | "exploring"
    | "recheck"
    | "outdated"
    | Assessment["status"];
  goal?: string | null;
  outputs?: { name: string; kind: string; description: string; check: string }[];
  parameters: Parameter[];
  ranges: string[];
  history: Assessment[];
  complete?: boolean;
  same_plan?: boolean;
  new_trials?: boolean;
  current_assessment?: number | null;
  inspections?: Inspection[];
  review?: { decision: string; reason: string } | null;
  findings?: number;
}
export interface StudyView {
  dataset: string;
  study: Study | null;
  error?: string;
  sweeps: KeptSweep[];
  loadingSweeps?: boolean;
  moved: Record<string, number>;
  focus?: string;
  inspect: (at?: string, arg?: string) => void;
  compare: (id: string) => void;
  restore: (at?: string, arg?: string) => void;
}
export const StudyContext = createContext<StudyView | null>(null);

export function parameterTrials(sweeps: KeptSweep[]) {
  const series = new Map<string, KeptSweep[]>();
  for (const s of sweeps) {
    const key = JSON.stringify([s.at, s.arg, s.step?.call, s.step?.section?.id]);
    const list = series.get(key);
    if (list) list.push(s);
    else series.set(key, [s]);
  }
  return [...series.values()];
}

export function scopedParameters(study: Study | null, at?: string, arg?: string) {
  return (study?.parameters ?? []).filter((p) => (!at || p.at === at) && (!arg || p.arg === arg));
}

export function parameterFromTrial(study: Study, trial: string) {
  return study.parameters.find(
    (p) => p.adjusted?.trial === trial || p.trials?.some((t) => t.trial_id === trial),
  );
}

export function aiValue(p: Parameter) {
  return p.adjusted?.value ?? p.initial;
}

export function restorable(params: Parameter[], moved: Record<string, number>) {
  return params.filter(
    (p) => aiValue(p) !== undefined && aiValue(p) !== (moved[movedKey(p.at, p.arg)] ?? p.value),
  );
}

export function restoreValues(params: Parameter[], moved: Record<string, number>) {
  const values = { ...moved };
  for (const p of params) {
    const target = aiValue(p);
    if (target === undefined) continue;
    const key = movedKey(p.at, p.arg);
    if (p.value === target) delete values[key];
    else values[key] = target;
  }
  return values;
}
