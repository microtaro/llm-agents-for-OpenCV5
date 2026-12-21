import { reportTab } from "./report";
import { t } from "@/i18n";
import {
  flowOrigin,
  goReplacing,
  leaveFlowPage,
  returnToStudy,
  studyVisit,
  visitFlowPage,
  type FlowRoute,
} from "@/lib/route";
import type { FlowGraph } from "./flowGraph";
import {
  logic,
  moveFlow,
  parentPage,
  missingDetailParent,
  type FlowPage,
  type FlowMove,
} from "./flowPage";
import { movedKey } from "./flowRanges";
import { parameterFromTrial, type Study } from "./flowStudy";

export function returnLabel(origin: FlowRoute) {
  if (origin.gallery) return t("inspect.backGallery");
  if (origin.result) return t("inspect.backSaved");
  if (origin.results || origin.research === "study" || origin.research === "progress") {
    const tab = reportTab(origin);
    if (tab === "history") return t("report.back.history");
    if (tab === "parameters") return t("report.back.parameters");
    return t("report.back.overview");
  }
  if (origin.trial) return t("way.back");
  if (origin.range) return t("grid.back");
  return t("out.back");
}

function argumentPage(
  graph: FlowGraph,
  at: string,
  arg: string,
  withImage: boolean,
  final?: string,
) {
  const target = graph.nodes.find(
    (n) =>
      n.kind === "step" &&
      (n.id === at ||
        n.outputs.some((o) => o.name === at) ||
        n.fixed_inputs?.some((p) => p.at === at)),
  );
  if (target?.kind !== "step") return;
  const opened = target.part || undefined;
  const page: FlowPage = withImage
    ? { mode: "steps", opened, preview: { id: target.id, section: opened ?? null, final } }
    : { mode: "steps", opened, selected: target.id };
  return { page, key: movedKey(at.startsWith("input:") ? at : target.id, arg) };
}

export function flowNavigation(
  route: FlowRoute,
  state: unknown,
  graph: FlowGraph | null,
  study: Study | null | undefined,
  image: string | null,
  gone: boolean,
) {
  const origin = flowOrigin(route, state);
  const fromFlow =
    origin && !origin.gallery && !origin.results && !origin.result ? origin : undefined;
  const visit = studyVisit(route, state);
  const param =
    visit &&
    !gone &&
    (visit.at && visit.arg
      ? { at: visit.at, arg: visit.arg }
      : study && route.parameter && parameterFromTrial(study, route.parameter));
  const argument =
    param && graph ? argumentPage(graph, param.at, param.arg, !!image, route.output) : undefined;

  const direct: FlowPage =
    route.process || (route.reply && route.logicPath === undefined) ? { mode: "compare" } : logic;
  const page = route.page ?? argument?.page ?? direct;
  const fallback = graph && !visit ? missingDetailParent(page, graph) : undefined;
  const { mode, opened, preview, selected } = page;
  const backToResults = visit ? () => returnToStudy(visit) : undefined;
  const back =
    backToResults ?? (() => leaveFlowPage(route, { ...route, page: fallback ?? parentPage(page) }));
  const move = (action: FlowMove) => {
    const next = moveFlow(page, action);
    const reset = action.type === "mode" && action.mode === "view";
    (next.push ? visitFlowPage : goReplacing)({
      ...route,
      page: next.page,
      ...(reset
        ? { process: undefined, logicPath: route.logicPath ?? (route.reply ? "" : undefined) }
        : {}),
    });
  };
  const missingArgument = visit && !argument && (gone || (graph && (visit.at || study)));
  const unavailable = missingArgument
    ? t("review.otherTrial")
    : fallback
      ? t("flow.missingDetail")
      : undefined;

  return {
    origin,
    fromFlow,
    mode,
    unavailable,
    opened: opened ?? null,
    selected: preview?.id ?? selected ?? (opened ? "section:" + opened : null),
    bigNode: preview ?? null,
    focusArg: argument && {
      key: argument.key,
      trial: route.parameter,
      evidence: visit?.from.evidence,
    },
    visit,
    backToResults,
    back,
    move,
  };
}
