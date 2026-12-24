import { useEffect, useState } from "react";
import type { ObjectType, Shown, StageName, View } from "@/api/types";
import type { Shown as FlowShown } from "@/flow/flowData";
import { readFlowPage, writeFlowPage, type FlowPage } from "@/flow/flowPage";
import { stageOf } from "@/lib/stages";
import type { About } from "@/lib/talk";

export type StudySelection = { image: string; output: string; reference: number };
export type ReportSelection = { output: string; image?: string };
export type ReportTab = "overview" | "parameters" | "history";

export type ProcessSelection = { section: string; inlet?: string; outlet?: string };

export type Route =
  | { screen: "library" }
  | { screen: "settings" }


  | {
      screen: "flow";

      results?: true;
      gallery?: true;
      process?: ProcessSelection;
      reply?: { line: number; write?: number };
      logicPath?: string;

      priorLogicPath?: string;
      page?: FlowPage;
      original?: true;
      report?: string;
      assessment?: number;
      reportView?: ReportSelection;
      tab?: ReportTab;
      comparison?: string;

      parameter?: string;
      evidence?: StudySelection;
      latestOutput?: string;
      datasetId: string;
      shown: FlowShown | null;
      research?: "goals" | "past" | "progress" | "study" | "functions";
      functionVersion?: string;
      imageId: string | null;

      range?: string | null;

      change?: string | null;

      finding?: string | null;

      trial?: string | null;
      result?: string | null;
      against?: string | null;
      stepRef?: string | null;
      output?: string;
      item?: number;
      plane?: number;
      channel?: number;
    }

  | {
      screen: "objects";
      datasetId: string;
      type: ObjectType;
      where: Shown["where"];
      id: string | null;
      title: string;
    }
  | {
      screen: "gallery";
      datasetId: string;
      stage: StageName | null;
      recordId: string | null;

      step?: string | null;

      plan?: PlanRef | null;

      about?: About | null;
    }
  | {
      screen: "loupe";
      datasetId: string;
      imageId: string;
      stage: StageName | null;
      recordId: string | null;

      objectId?: string | null;

      plan?: PlanRef | null;

      among?: boolean;

      sides?: { before: string; after: string } | null;

      finding?: string | null;
      xywh?: [number, number, number, number];
    };

export type PlanRef = { write: number } | { revision: number } | { blank: true };

export type LoupeAt = Omit<Extract<Route, { screen: "loupe" }>, "screen" | "datasetId">;

export function imageLoupe(
  imageId: string,
  plan: PlanRef | null,
  recordId: string | null = null,
  stage: StageName | null = "production",
): LoupeAt {
  return { imageId, stage, recordId, ...(plan ? { plan } : {}) };
}

export function resultLoupe(result: {
  image_id: string;
  record_id: string;
  trial: boolean;
  revision: number;
}): LoupeAt {
  return {
    imageId: result.image_id,
    stage: result.trial ? "instruction" : "production",
    recordId: result.record_id,
    ...(result.revision > 0 ? { plan: { revision: result.revision } } : {}),
  };
}

export function planQuery(plan: PlanRef | null | undefined): string {
  if (!plan) return "";
  if ("blank" in plan) return "blank=true";
  return "write" in plan ? `write=${plan.write}` : `revision=${plan.revision}`;
}

export const PLAN_FIELDS = ["write", "write_id", "revision", "blank"];

export function planOf(where: {
  write?: unknown;
  write_id?: unknown;
  revision?: unknown;
  blank?: unknown;
}): PlanRef | null {
  if (where.blank === true || where.blank === "true") return { blank: true };
  const write = Number(where.write ?? where.write_id);
  if (Number.isInteger(write) && write > 0) return { write };
  const revision = Number(where.revision);
  if (Number.isInteger(revision) && revision > 0) return { revision };
  return null;
}

export function viewOf(stage: StageName): View {
  return stage === "instruction" ? "images" : "run";
}

export function galleryQuery(
  stage: StageName,
  recordId: string | null,
  annotating: boolean,
  hasVersion: boolean,
  plan: PlanRef | null,
): string {
  const by = planQuery(plan);
  const view = recordId
    ? `view=run&record_id=${recordId}`
    : (stage === "instruction" || annotating) && hasVersion
      ? "view=run"
      : stage === "instruction" || !hasVersion
        ? "view=images"
        : "view=production";
  return by ? `${view}&${by}` : view;
}

function aboutOf(value: string | null): About | null {
  const [kind, rest] = value
    ? [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)]
    : [];
  if (kind === "line" && Number.isInteger(Number(rest)) && rest) return { line: Number(rest) };
  if (kind === "box" && rest) return { box: rest };
  return null;
}

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(query);

  const stage = stageOf(params.get("stage"));

  const recordId = params.get("record");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "settings") return { screen: "settings" };
  if ((parts[0] === "work" || parts[0] === "room") && parts[1])
    return {
      screen: "gallery",
      datasetId: parts[1],
      stage: null,
      recordId: null,
    };
  if (parts[0] === "d" && parts[1]) {
    if (
      parts[2] === "flow" ||
      parts[2] === "results" ||
      parts[2] === "history" ||
      parts[2] === "gallery"
    ) {
      const version = params.get("version");
      const research = params.get("research");
      const tab = parts[2] === "history" ? "history" : params.get("tab");
      const page = parts[2] === "flow" ? readFlowPage(params) : undefined;
      const assessment = Number(params.get("assessment"));
      const revision = Number(version);
      const line = Number(params.get("reply"));
      const write = Number(params.get("write"));
      const sample = params.get("sample"),
        measured = params.get("measured"),
        reference = params.get("reference");
      return {
        screen: "flow",
        ...(parts[2] === "results" || parts[2] === "history" ? { results: true as const } : {}),
        ...(page ? { page } : {}),
        ...(parts[2] !== "results" &&
        parts[2] !== "history" &&
        Number.isSafeInteger(line) &&
        line > 0
          ? {
              reply: {
                line,
                ...(Number.isSafeInteger(write) && write > 0 && !revision ? { write } : {}),
              },
            }
          : {}),
        ...(parts[2] === "gallery"
          ? {
              gallery: true as const,
              ...(params.get("original") === "1" ? { original: true as const } : {}),
            }
          : {}),
        ...(params.has("path") ? { logicPath: params.get("path")! } : {}),
        ...(params.get("path") === "" && params.get("fromPath")
          ? { priorLogicPath: params.get("fromPath")! }
          : {}),
        ...(params.get("section")
          ? {
              process: {
                section: params.get("section")!,
                ...(params.get("inlet") ? { inlet: params.get("inlet")! } : {}),
                ...(params.get("outlet") ? { outlet: params.get("outlet")! } : {}),
              },
            }
          : {}),
        ...(parts[2] !== "flow" && params.get("report")
          ? {
              report: params.get("report")!,
              ...(params.has("reportOutput")
                ? {
                    reportView: {
                      output: params.get("reportOutput")!,
                      image: params.get("reportImage") ?? undefined,
                    },
                  }
                : {}),
              ...(Number.isSafeInteger(assessment) && assessment > 0 ? { assessment } : {}),
            }
          : {}),
        ...(parts[2] !== "flow" && (tab === "overview" || tab === "parameters" || tab === "history")
          ? { tab }
          : {}),
        ...(parts[2] !== "flow" && params.has("latestOutput")
          ? { latestOutput: params.get("latestOutput")! }
          : {}),
        datasetId: parts[1],
        shown:
          version === "draft"
            ? "draft"
            : version?.startsWith("worker:") && version.length > 7
              ? (version as `worker:${string}`)
              : Number.isInteger(revision) && revision > 0
                ? revision
                : null,
        imageId: params.get("image"),
        ...(parts[2] === "flow" && params.get("parameter")
          ? { parameter: params.get("parameter")! }
          : {}),
        ...(research === "functions" && params.get("function")
          ? { functionVersion: params.get("function")! }
          : {}),
        ...(research === "goals" ||
        research === "functions" ||
        research === "past" ||
        research === "study" ||
        research === "progress"
          ? { research }
          : {}),
        ...((research === "study" || parts[2] !== "flow") && params.get("comparison")
          ? {
              comparison: params.get("comparison")!,
              ...(sample && measured && reference?.trim() && Number.isFinite(Number(reference))
                ? { evidence: { image: sample, output: measured, reference: Number(reference) } }
                : {}),
            }
          : {}),
        ...(params.get("range") ? { range: params.get("range") } : {}),
        ...(params.get("change") ? { change: params.get("change") } : {}),
        ...(params.get("finding") ? { finding: params.get("finding") } : {}),
        ...(params.get("result") ? { result: params.get("result") } : {}),
        ...(params.has("against") ? { against: params.get("against") } : {}),
        ...(params.has("output") ? { output: params.get("output")! } : {}),
        ...(/^[0-9]{1,12}$/.test(params.get("plane") ?? "")
          ? { plane: Number(params.get("plane")) }
          : {}),
        ...(/^[0-3]$/.test(params.get("channel") ?? "")
          ? { channel: Number(params.get("channel")) }
          : {}),
        ...(params.has("item") &&
        Number.isSafeInteger(Number(params.get("item"))) &&
        Number(params.get("item")) >= 0
          ? { item: Number(params.get("item")) }
          : {}),
        ...(params.get("stepRef") ? { stepRef: params.get("stepRef") } : {}),
        ...(params.get("trial") ? { trial: params.get("trial") } : {}),
      };
    }
    if (parts[2] === "o" && parts[3]) {

      const where: Shown["where"] = {};
      for (const [key, value] of params) if (!["id", "title"].includes(key)) where[key] = value;
      return {
        screen: "objects",
        datasetId: parts[1],
        type: parts[3] as ObjectType,
        where,
        id: params.get("id"),
        title: params.get("title") ?? "",
      };
    }
    const plan = planOf({
      write: params.get("write"),
      revision: params.get("revision"),
      blank: params.get("blank"),
    });
    if (parts[2] === "i" && parts[3]) {
      const box = params.get("xywh")?.split(",") ?? [];
      const xywh =
        box.length === 4 &&
        box.every((v) => /^\d{1,9}$/.test(v)) &&
        Number(box[2]) > 0 &&
        Number(box[3]) > 0
          ? (box.map(Number) as [number, number, number, number])
          : null;
      return {
        ...(xywh ? { xywh } : {}),
        screen: "loupe",
        datasetId: parts[1],
        imageId: parts[3],
        stage,
        recordId,
        ...(params.get("obj") ? { objectId: params.get("obj") } : {}),
        ...(plan ? { plan } : {}),
        ...(params.get("among") === "1" ? { among: true } : {}),
        ...(params.get("before") && params.get("after")
          ? { sides: { before: params.get("before")!, after: params.get("after")! } }
          : {}),
        ...(params.get("finding") ? { finding: params.get("finding") } : {}),
      };
    }
    const step = stage ? params.get("step") : null;
    const about = aboutOf(params.get("about"));
    return {
      screen: "gallery",
      datasetId: parts[1],
      stage,
      recordId,
      ...(step ? { step } : {}),
      ...(plan ? { plan } : {}),
      ...(about ? { about } : {}),
    };
  }
  return { screen: "library" };
}

export function formatRoute(route: Route): string {
  if (route.screen === "library") return "#/";
  if (route.screen === "settings") return "#/settings";
  if (route.screen === "flow") {
    const query = new URLSearchParams();
    if (route.shown !== null) query.set("version", String(route.shown));
    if (route.imageId) query.set("image", route.imageId);
    if (route.reply && !route.results) {
      query.set("reply", String(route.reply.line));
      if (route.reply.write) query.set("write", String(route.reply.write));
    }
    if (!route.results && !route.gallery && route.page) writeFlowPage(query, route.page);
    if (route.logicPath !== undefined) query.set("path", route.logicPath);
    if (route.logicPath === "" && route.priorLogicPath) query.set("fromPath", route.priorLogicPath);
    if (route.process) {
      query.set("section", route.process.section);
      if (route.process.inlet) query.set("inlet", route.process.inlet);
      if (route.process.outlet) query.set("outlet", route.process.outlet);
    }
    if (route.gallery && route.original) query.set("original", "1");
    if (!route.results && route.parameter) query.set("parameter", route.parameter);
    if (route.research) query.set("research", route.research);
    if (route.research === "functions" && route.functionVersion)
      query.set("function", route.functionVersion);
    if ((route.results || route.gallery) && route.report) query.set("report", route.report);
    if ((route.results || route.gallery) && route.report && route.reportView) {
      query.set("reportOutput", route.reportView.output);
      if (route.reportView.image) query.set("reportImage", route.reportView.image);
    }
    if ((route.results || route.gallery) && route.report && route.assessment)
      query.set("assessment", String(route.assessment));
    const historyPage = route.results && route.tab === "history" && !route.result;
    if (!historyPage && (route.results || route.gallery) && route.tab) query.set("tab", route.tab);
    if ((route.results || route.gallery) && route.latestOutput != null)
      query.set("latestOutput", route.latestOutput);
    if ((route.research === "study" || route.results || route.gallery) && route.comparison) {
      query.set("comparison", route.comparison);
      if (route.evidence) {
        query.set("sample", route.evidence.image);
        query.set("measured", route.evidence.output);
        query.set("reference", String(route.evidence.reference));
      }
    }
    if (route.range) query.set("range", route.range);
    if (route.change) query.set("change", route.change);
    if (route.finding) query.set("finding", route.finding);
    if (route.trial) query.set("trial", route.trial);
    if (route.result) query.set("result", route.result);
    if (route.against != null) query.set("against", route.against);
    if (route.output != null) query.set("output", route.output);
    if (route.plane != null) query.set("plane", String(route.plane));
    if (route.channel != null) query.set("channel", String(route.channel));
    if (route.item != null) query.set("item", String(route.item));
    if (route.stepRef) query.set("stepRef", route.stepRef);
    const text = query.toString();
    return `#/d/${encodeURIComponent(route.datasetId)}/${historyPage ? "history" : route.results ? "results" : route.gallery ? "gallery" : "flow"}${text ? `?${text}` : ""}`;
  }
  if (route.screen === "objects") {
    const query = new URLSearchParams(whereQuery(route.where));
    if (route.id) query.set("id", route.id);
    if (route.title) query.set("title", route.title);
    const text = query.toString();
    return `#/d/${encodeURIComponent(route.datasetId)}/o/${route.type}${text ? `?${text}` : ""}`;
  }
  const query = new URLSearchParams();
  if (route.stage) query.set("stage", route.stage);
  if (route.recordId && route.stage) query.set("record", route.recordId);
  if (route.screen === "gallery" && route.step && route.stage) query.set("step", route.step);
  if (route.screen === "gallery" && route.about)
    query.set(
      "about",
      "line" in route.about ? `line:${route.about.line}` : `box:${route.about.box}`,
    );
  if (route.screen === "loupe" && route.objectId) query.set("obj", route.objectId);
  if (route.screen === "loupe" && route.among) query.set("among", "1");
  if (route.screen === "loupe" && route.sides) {
    query.set("before", route.sides.before);
    query.set("after", route.sides.after);
  }
  if (route.screen === "loupe" && route.xywh) query.set("xywh", route.xywh.join(","));
  if (route.screen === "loupe" && route.finding) query.set("finding", route.finding);
  for (const [key, value] of new URLSearchParams(planQuery(route.plan))) query.set(key, value);
  const base = `#/d/${encodeURIComponent(route.datasetId)}`;
  const tail = route.screen === "loupe" ? `/i/${encodeURIComponent(route.imageId)}` : "";
  const text = query.toString();
  return `${base}${tail}${text ? `?${text}` : ""}`;
}

const LOUPE_FROM = "agent-app.loupe-from";
const isLoupe = (url: string) => /#\/d\/[^/?]+\/i\//.test(url);

let enteredLoupe = false;
if (typeof window !== "undefined")
  window.addEventListener("hashchange", (event) => {
    if (isLoupe(event.newURL) && !isLoupe(event.oldURL)) {
      enteredLoupe = true;
      try {
        sessionStorage.setItem(LOUPE_FROM, new URL(event.oldURL).hash || "#/");
      } catch {

      }
    } else if (!isLoupe(event.newURL)) enteredLoupe = false;
  });

export function loupeFrom(): string | null {
  try {
    return sessionStorage.getItem(LOUPE_FROM);
  } catch {
    return null;
  }
}

export function go(route: Route) {
  window.location.hash = formatRoute(route);
}

export function goReplacing(route: Route, { keepOrigin = true } = {}) {
  const target = formatRoute(route);
  if (target === window.location.hash) return;
  if (route.screen === "flow")
    changeHash("replaceState", target, keepOrigin ? visitState(target) : null);
  else window.location.replace(target);
}

export type FlowRoute = Extract<Route, { screen: "flow" }>;

function visitState(target: string) {
  const state = window.history.state;
  const tag = state?.studyVisit ? "studyVisit" : "flowVisit";
  const visit = state?.[tag];
  return visit && visit.target === window.location.hash
    ? { ...state, [tag]: { ...visit, target } }
    : null;
}

function changeHash(method: "pushState" | "replaceState", target: string, state: unknown) {
  const oldURL = window.location.href;
  window.history[method](state, "", target);

  window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
}

function pinOrigin(from: FlowRoute) {
  const origin = formatRoute(from);
  if (origin !== window.location.hash) window.history.replaceState(visitState(origin), "", origin);
  return origin;
}

export function visitFlowPage(next: FlowRoute, from?: FlowRoute) {
  const origin = from ? pinOrigin(from) : window.location.hash;
  const target = formatRoute(next);
  if (origin !== target) changeHash("pushState", target, { flowVisit: { origin, target } });
}

export function outsideFlowOrigin(route: FlowRoute, state: unknown) {
  const visit = (state as { flowVisit?: { origin?: unknown; target?: unknown } } | null)?.flowVisit;
  if (typeof visit?.origin !== "string" || visit.target !== formatRoute(route)) return;
  const from = parseRoute(visit.origin);
  if (
    from.screen === "library" ||
    (from.screen === "gallery" && from.datasetId === route.datasetId)
  )
    return from;
}
export function flowOrigin(route: FlowRoute, state: unknown) {
  const saved = (state as { flowVisit?: { origin?: unknown; target?: unknown } } | null)?.flowVisit;
  if (typeof saved?.origin !== "string" || saved.target !== formatRoute(route)) return;
  const from = parseRoute(saved.origin);
  if (from.screen === "flow" && from.datasetId === route.datasetId) return from;
}

export function leaveFlowPage(route: FlowRoute, fallback: FlowRoute) {
  if (flowOrigin(route, window.history.state) && window.history.length > 1) window.history.back();
  else goReplacing(fallback);
}

export function visitPlan(from: FlowRoute, plan?: PlanRef) {
  const origin = pinOrigin(from);
  const state = window.history.state;
  const parent = flowOrigin(from, state) ?? studyVisit(from, state)?.from;
  const target = formatRoute({
    screen: "gallery",
    datasetId: from.datasetId,
    plan,
    stage: "instruction",
    recordId: null,
  });
  changeHash("pushState", target, {
    planVisit: { origin, target, parent: parent && formatRoute(parent) },
  });
}

export function selectPlanVersion(datasetId: string, plan: PlanRef | null) {
  const route = {
    screen: "gallery",
    datasetId,
    stage: "instruction",
    recordId: null,
    plan,
  } as const;
  const visit = window.history.state?.planVisit;
  if (visit?.target !== window.location.hash) return go(route);
  const target = formatRoute(route);
  changeHash("replaceState", target, { planVisit: { ...visit, target } });
}

export function datasetPage(route: FlowRoute) {
  if (route.gallery) return "annotate";
  if ((route.results && route.tab === "history") || route.research === "progress") return "history";
  if (route.results || route.result || route.research === "study") return "results";
  return "flow";
}

export function openFromPlan(datasetId: string, page: ReturnType<typeof datasetPage>) {
  const visit = window.history.state?.planVisit;
  if (visit?.target !== window.location.hash || typeof visit.origin !== "string") return false;
  const from = parseRoute(visit.origin);
  if (from.screen !== "flow" || from.datasetId !== datasetId) return false;
  if (datasetPage(from) === page) {
    if (window.history.length > 1) window.history.back();
    else goReplacing(from);
    return true;
  }
  const parent = typeof visit.parent === "string" ? parseRoute(visit.parent) : null;
  if (parent?.screen === "flow" && parent.datasetId === datasetId && datasetPage(parent) === page) {
    go(parent);
    return true;
  }

  const { shown, imageId, process, logicPath, priorLogicPath, reply } = from;
  go({
    screen: "flow",
    datasetId,
    shown,
    imageId,
    process,
    logicPath,
    priorLogicPath,
    reply,
    results: page === "results" || page === "history" || undefined,
    tab: page === "history" ? "history" : undefined,
    gallery: page === "annotate" || undefined,
  });
  return true;
}

export function datasetGallery(datasetId: string): FlowRoute {
  return { screen: "flow", gallery: true, datasetId, shown: null, imageId: null };
}

export function openImageManagement(
  datasetId: string,
  recordId: string | null,
  plan?: PlanRef | null,
  step?: string | null,
) {
  const target = formatRoute({
    screen: "gallery",
    datasetId,
    stage: "production",
    recordId,
    plan,
    step,
  });
  const from = parseRoute(window.location.hash);
  if (from.screen === "flow" && from.gallery && from.datasetId === datasetId) {
    changeHash("pushState", target, { galleryOwner: datasetId });
  } else {
    changeHash("replaceState", target, window.history.state);
  }
}

export function closeImageManagement(datasetId: string) {
  if (window.history.state?.galleryOwner === datasetId && window.history.length > 1)
    window.history.back();
  else goReplacing(datasetGallery(datasetId));
}

export function visitArgument(from: FlowRoute, at: string, arg: string, trial?: string) {
  const origin = pinOrigin(from);
  const target = formatRoute({
    screen: "flow",
    datasetId: from.datasetId,
    shown: from.shown,
    imageId: from.evidence?.image ?? from.imageId,
    parameter: trial,
    output: from.evidence?.output,
  });
  changeHash("pushState", target, { studyVisit: { origin, target, at, arg } });
}

export function studyVisit(route: Route, state: unknown) {
  if (route.screen !== "flow" || route.results || route.result || route.range || route.trial)
    return;
  const saved = (state as { studyVisit?: Record<string, unknown> } | null)?.studyVisit;
  if (
    saved?.target === formatRoute(route) &&
    typeof saved.origin === "string" &&
    typeof saved.at === "string" &&
    typeof saved.arg === "string"
  ) {
    const from = parseRoute(saved.origin);
    if (
      from.screen === "flow" &&
      from.results &&
      from.datasetId === route.datasetId &&
      from.shown === route.shown
    )
      return { from, at: saved.at, arg: saved.arg, linked: true };
  }

  if (route.parameter) {
    const from: FlowRoute = {
      screen: "flow",
      datasetId: route.datasetId,
      shown: route.shown,
      imageId: route.imageId,
      results: true,
      comparison: route.parameter,
    };
    return { from, at: undefined, arg: undefined, linked: false };
  }
}

export function returnToStudy(visit: NonNullable<ReturnType<typeof studyVisit>>) {
  if (visit.linked && window.history.length > 1) window.history.back();
  else goReplacing(visit.from);
}

export function closeLoupe(datasetId: string, fallback: () => void) {
  if (enteredLoupe && window.history.length > 1) return window.history.back();
  const from = loupeFrom();
  if (from && from.startsWith(`#/d/${encodeURIComponent(datasetId)}`)) window.location.hash = from;
  else fallback();
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const changed = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return route;
}

export function whereQuery(where: Shown["where"]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(where).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(",") : String(value),
    ]),
  );
}
