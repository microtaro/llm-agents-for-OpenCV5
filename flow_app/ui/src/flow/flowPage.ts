import type { FlowGraph } from "./flowGraph";

export type FlowMode = "view" | "compare" | "links" | "steps";
export type FunctionView = {
  id: string;
  section: string | null;
  refName?: string;
  initialPlane?: number;
  final?: string;
};

type Canvas = { mode: FlowMode; opened?: string; expanded?: never };
export type FlowPage =
  | (Canvas & { preview?: never; selected?: string })
  | (Canvas & { preview: FunctionView; selected?: never })
  | { mode: "view"; expanded: true; opened?: never; preview?: never; selected?: never };

export const logic: FlowPage = { mode: "view" };

export type FlowMove =
  | { type: "mode"; mode: FlowMode }
  | { type: "expand" }
  | { type: "section"; section: string }
  | { type: "select"; id: string | null; section?: string }
  | { type: "preview"; target: FunctionView }
  | { type: "output"; output: string };

export function moveFlow(page: FlowPage, move: FlowMove): { page: FlowPage; push: boolean } {
  const { mode, opened, preview } = page;
  switch (move.type) {
    case "mode":
      return { page: { mode: move.mode }, push: mode !== move.mode };
    case "expand":
      return { page: { mode: "view", expanded: true }, push: !page.expanded };
    case "section":
      return { page: { mode, opened: move.section }, push: opened !== move.section };
    case "select":
      return {
        page: { mode, opened: move.section ?? opened, selected: move.id ?? undefined },
        push: !!move.section && move.section !== opened,
      };
    case "preview":
      return { page: { mode, opened, preview: move.target }, push: !preview };
    case "output":
      return {
        page: preview ? { mode, opened, preview: { ...preview, final: move.output } } : page,
        push: false,
      };
  }
}

export function parentPage(page: FlowPage): FlowPage {
  return page.preview ? { mode: page.mode, opened: page.opened } : { mode: page.mode };
}

export function missingDetailParent(page: FlowPage, graph: FlowGraph): FlowPage | undefined {
  const { opened, preview, mode } = page;
  const scope = opened ?? preview?.section;
  if (scope && !graph.sections?.some((s) => s.id === scope && s.filled !== false)) return { mode };
  if (!preview) return;
  const node = graph.nodes.find((n) => n.id === preview.id);
  if (
    !node ||
    (node.kind === "step" &&
      ((scope && node.part !== scope) ||
        (preview.refName && !node.outputs.some((o) => o.name === preview.refName))))
  )
    return parentPage(page);
}

export function readFlowPage(q: URLSearchParams): FlowPage | undefined {
  const value = q.get("view");
  const mode = value === "links" || value === "steps" || value === "compare" ? value : "view";
  const opened = q.get("inside") || undefined;
  const id = q.get("node");
  if (value === "expanded") return { mode: "view", expanded: true };
  if (id) {
    const plane = q.get("nodePlane");
    return {
      mode,
      opened,
      preview: {
        id,
        section: opened ?? (q.get("scope") || null),
        refName: q.get("ref") || undefined,
        initialPlane: plane && /^\d{1,9}$/.test(plane) ? Number(plane) : undefined,
        final: q.get("final") || undefined,
      },
    };
  }
  const selected = q.get("pick") || undefined;
  if (mode !== "view" || opened || selected) return { mode, opened, selected };
}

export function writeFlowPage(q: URLSearchParams, page: FlowPage) {
  if (page.expanded) {
    q.set("view", "expanded");
    return;
  }
  const { mode, opened, preview, selected } = page;
  if (mode !== "view") q.set("view", mode);
  if (opened) q.set("inside", opened);
  if (selected) q.set("pick", selected);
  if (!preview) return;
  q.set("node", preview.id);
  if (!opened && preview.section) q.set("scope", preview.section);
  if (preview.refName) q.set("ref", preview.refName);
  if (preview.initialPlane != null) q.set("nodePlane", String(preview.initialPlane));
  if (preview.final) q.set("final", preview.final);
}
