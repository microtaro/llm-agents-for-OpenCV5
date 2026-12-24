import type { PlanRef } from "@/lib/route";
import type { Activity, WorkRun } from "./development";
export interface PlanEvent {
  kind: "plan";
  ref: PlanRef;
  at: string;
  initial: boolean;
  goal: string;
  changes: { field: string; before?: string; after?: string }[];
}
export interface UseEvent {
  kind: "use";
  id: number;
  at: string;
  revision: number;
  parent: number | null;
  note: string | null;
  actor: "person" | "agent" | "external";
  run: WorkRun | null;
}
export type WorkHistory = { entries: Activity[]; plans?: PlanEvent[]; uses?: UseEvent[] };
export type Event = PlanEvent | UseEvent | Activity;
export type Heading = { title?: string; join?: string };
export type Headings = Record<string, Heading>;
export type Chapter = { rows: Event[]; reports: number };
export type Filter = "all" | "report" | "plan" | "decision";
export function eventKey(row: Event) {
  if (row.kind === "plan") return JSON.stringify([row.kind, row.ref, row.at]);
  return JSON.stringify([row.kind, row.id, row.at, row.kind === "report" ? row.runs[0]?.id : null]);
}
export function timeline(data: WorkHistory, filter: Filter) {
  const latest = data.entries.find((e) => e.kind === "report")?.at;
  const newestRun = data.entries.find((e) => e.kind === "run");
  const important = data.entries.filter((e) => {
    if (filter === "report") return e.kind === "report";
    if (filter === "plan") return false;
    if (e.kind === "judgment" || e.kind === "declined") return true;
    if (filter === "decision") return e.kind === "goal" && !!e.decision;
    return (
      e.kind === "report" ||
      e.interrupted ||
      ((!latest || e.at > latest) &&
        (e.kind === "goal" ||
          (e.kind === "run" &&
            (e === newestRun ||
              !!e.question ||
              e.runs.some((r) => r.failed || r.state !== "done")))))
    );
  });
  const rows: Event[] = [
    ...important.map((e) =>
      filter === "decision" && e.kind === "goal" && e.decided_at ? { ...e, at: e.decided_at } : e,
    ),
    ...(filter === "all" || filter === "plan" ? (data.plans ?? []) : []),
    ...(filter === "all" || filter === "decision" ? (data.uses ?? []) : []),
  ];
  return rows.sort(
    (a, b) =>
      Date.parse(b.at) - Date.parse(a.at) ||
      (a.kind === "report" && b.kind === "report" ? Number(b.id) - Number(a.id) : 0),
  );
}
export function chapters(rows: Event[], marks: Headings): Chapter[] {
  const result: Chapter[] = [];
  let start = -1;
  let join: string | undefined;
  for (const row of rows) {
    if (row.kind !== "report") {
      result.push({ rows: [row], reports: 0 });
      continue;
    }
    if (start >= 0 && join === eventKey(row)) {
      const section = result[start];
      for (const between of result.splice(start + 1)) section.rows.push(...between.rows);
      section.rows.push(row);
      section.reports++;
    } else {
      start = result.length;
      result.push({ rows: [row], reports: 1 });
    }
    join = marks[eventKey(row)]?.join;
  }
  return result;
}
const storage = (dataset: string) => "opencv5.history.headings." + dataset;
export function readHeadings(dataset: string): Headings | null {
  try {
    const marks = JSON.parse(localStorage.getItem(storage(dataset)) ?? "{}");
    if (!marks || typeof marks !== "object" || Array.isArray(marks)) return null;
    for (const mark of Object.values(marks) as Heading[]) {
      if (
        !mark ||
        typeof mark !== "object" ||
        Array.isArray(mark) ||
        (mark.title != null && typeof mark.title !== "string") ||
        (mark.join != null && typeof mark.join !== "string")
      )
        return null;
    }
    return marks;
  } catch {
    return null;
  }
}
export function saveHeadings(dataset: string, draft: Headings) {
  const saved: Headings = {};
  for (const [key, { title, join }] of Object.entries(draft)) {
    const clean = title?.trim();
    if (clean || join) saved[key] = { title: clean || undefined, join };
  }
  if (Object.keys(saved).length) localStorage.setItem(storage(dataset), JSON.stringify(saved));
  else localStorage.removeItem(storage(dataset));
  return saved;
}
