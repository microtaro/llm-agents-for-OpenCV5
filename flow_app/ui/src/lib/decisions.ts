import type { Proposal } from "@/api/types";
import { t } from "@/i18n";
import { calledName } from "./library";
import { objectsOf, textOf } from "./values";

export type Said = [string, Record<string, string | number>];

export function decideLabel(proposal: Pick<Proposal, "tool" | "args" | "preview">): Said {
  return dataLabel(proposal.tool, proposal.preview ?? {}) ?? ["band.decide", {}];
}

function dataLabel(tool: string, preview: Record<string, unknown>): Said | null {
  switch (tool) {
    case "flow_select":
      return preview.revision
        ? ["decision.do.flow", { revision: textOf(preview.revision) }]
        : ["decision.do.flowWrite", { write: textOf(preview.write) }];
    case "confirm":
      return [
        "decision.do.confirm",
        { count: textOf(preview.images), revision: textOf(preview.revision) },
      ];
    case "dataset_add_images":
      return ["decision.do.add", { count: textOf(preview.found) }];
    case "dataset_remove_images":
      return ["decision.do.remove", { count: objectsOf(preview.images).length }];
    case "dataset_rename":
      return ["decision.do.rename", { to: textOf(preview.to) }];
    case "task_create":
      return ["decision.do.task", {}];
    case "dataset_create":
    case "dataset_from":
      return ["decision.do.create", { name: textOf(preview.name) }];
    case "dataset_import":
      return ["decision.do.import", { count: objectsOf(preview.datasets).length }];
    case "dataset_delete":
      return [
        "decision.do.delete",
        { name: calledName(preview.dataset as { number?: number; name: string }) },
      ];
    default:
      return null;
  }
}

type Changes = Record<string, unknown>;
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((v) => textOf(v)) : [];
const pair = (value: unknown): [string, string] | null =>
  Array.isArray(value) && value.length === 2 ? [textOf(value[0]), textOf(value[1])] : null;

export function planChangeText(changes: Changes | null): string {
  return planChangeItems(changes)
    .map(([key, values]) => t(key, values))
    .join(t("plan.diff.separator"));
}

export function planChangeItems(changes: Changes | null): Said[] {
  if (!changes) return [];
  const lines: Said[] = [];
  for (const sentence of list(changes.text_added))
    lines.push(["plan.diff.textAdded", { text: sentence }]);
  for (const sentence of list(changes.text_removed))
    lines.push(["plan.diff.textRemoved", { text: sentence }]);
  if (Number(changes.text_more) > 0)
    lines.push(["plan.diff.textMore", { count: Number(changes.text_more) }]);
  lines.push(...planPartItems(changes));
  return lines;
}

export function planPartItems(difference: object): Said[] {
  const changes = difference as Changes;
  const lines: Said[] = [];
  if (list(changes.outputs_changed).length)
    lines.push(["plan.diff.outputs", { names: list(changes.outputs_changed).join(", ") }]);
  const labels: [string, string][] = [
    ["added", "plan.diff.labelsAdded"],
    ["removed", "plan.diff.labelsRemoved"],
    ["changed", "plan.diff.labelsChanged"],
    ["described", "plan.diff.labelsDescribed"],
  ];
  for (const [key, said] of labels)
    if (list(changes[key]).length) lines.push([said, { labels: list(changes[key]).join(", ") }]);

  for (const renamed of Array.isArray(changes.renamed) ? changes.renamed : []) {
    const [from, to] = list(renamed);
    lines.push(["plan.diff.labelsRenamed", { from, to }]);
  }
  const leave = (changes.leave_out ?? {}) as Changes;
  if (list(leave.added).length)
    lines.push(["plan.diff.leaveAdded", { rules: list(leave.added).join(t("book.summary.join")) }]);
  if (list(leave.removed).length)
    lines.push([
      "plan.diff.leaveRemoved",
      { rules: list(leave.removed).join(t("book.summary.join")) },
    ]);
  const references = pair(changes.references);
  if (references && references[0] !== references[1])
    lines.push(["plan.diff.references", { from: references[0], to: references[1] }]);

  const redrawn = list(changes.references_redrawn);
  if (redrawn.length) lines.push(["plan.diff.referencesRedrawn", { count: redrawn.length }]);
  const rules = (changes.acceptance ?? {}) as Changes;
  if (list(rules.added).length)
    lines.push([
      "plan.diff.acceptanceAdded",
      { rules: list(rules.added).join(t("book.summary.join")) },
    ]);
  if (list(rules.removed).length)
    lines.push([
      "plan.diff.acceptanceRemoved",
      { rules: list(rules.removed).join(t("book.summary.join")) },
    ]);
  return lines;
}

export function newlyWithdrawn(waiting: Set<string>, proposals: Proposal[]): Proposal[] {
  return proposals.filter((p) => p.state === "withdrawn" && waiting.has(p.id));
}

export interface PlanTarget {
  revision?: number;
  write?: number;
}
