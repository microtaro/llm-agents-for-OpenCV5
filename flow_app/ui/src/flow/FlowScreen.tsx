import { useCallback } from "react";
import { useFlowDraft, useFlowChat } from "@/lib/chatDraft";
import { flowWords, type FlowWords, useExampleText } from "@/i18n/exampleText";
import { Refusal } from "./Refusal";
import { withDataViews, DiagramContext } from "./LookValue";
import { PinContext, usePins, PointImage, FlowPickLayer } from "@/flow/FlowPins";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { thumbnailUrl } from "@/api/client";
import type { Dataset } from "@/api/types";
import { t, useLang } from "@/i18n";
import {
  datasetPage,
  go,
  goReplacing,
  imageLoupe,
  leaveFlowPage,
  visitFlowPage,
  outsideFlowOrigin,
  visitPlan,
  visitArgument,
  type FlowRoute,
  type ProcessSelection,
  type ReportSelection,
} from "@/lib/route";
import { useTaskInput, useFlowPanel, useRememberDataset } from "@/lib/viewState";
import { RunHistory } from "./RunHistory";
import { RunButton, RunContext } from "./RunButton";
import { Play } from "lucide-react";
import { FlowBack } from "./FlowBack";
import { FlowToolbar, VersionPicker } from "./FlowToolbar";
import { FlowStart } from "./FlowStart";
import type { CheckSource } from "./RunChecks";
import { flowNavigation, returnLabel } from "./flowNavigation";
import { implementationOf } from "./flowGraph";
import { SourceLabel } from "./Implementation";
import { changeLogicPath, logicPaths } from "./logicPath";
import { displayOpening, portsFor, useDisplayChoices, type DisplayChoices } from "./displayChoices";
import { LogicPicker } from "./LogicPicker";
import { LogicOverview, useLogicView } from "./LogicOverview";
import { canExplain, groupGraph, localizedGraph } from "./logicView";
import { illustratedPorts } from "./logicReading";
import type { OutputRole } from "./outputRoles";
import { StageCompare } from "./StageCompare";
import { StageGallery } from "./StageGallery";
import { LOOK_FRESH_MS } from "./previewQueue";
import { galleryInspection, inspections, resultSelection, stageNumber } from "./inspection";
import { focusNames } from "./pickFlow";
import type { LookingAt } from "@/lib/talk";
import { FlowResults, type Review } from "./FlowResults";
import { fitsMask, shapes, type Outcome, type RunOption } from "./outcomes";
import { OutcomeFrame } from "./OutcomePicture";
import { reportRun, reportTab } from "./report";
import { Below } from "@/flow/Below";
import { StepPreview, views, type PreviewFocus } from "./StepPreview";
import { flowFileUrl } from "./LookValue";
import { PictureHost } from "@/flow/BigPicture";
import {
  type ChangeEffect,
  type ChangePath,
  changesDraft,
  differenceStarts,
  type Finding,
  type FlowChange,
  type ImageMoved,
  lookMoved,
  outputShort,
} from "@/flow/flowChanges";
import { byteInput, sourceSpace } from "./ColorBounds";
import { type ArgGroup, ArgRows } from "@/flow/ArgRows";
import type { GridReturn } from "./SweepGrid";
import { RangeBelow } from "@/flow/RangeBelow";
import { type FlowTrial, TrialBelow } from "@/flow/TrialBelow";
import {
  StudyContext,
  type Study,
  type StudyView,
  restoreValues,
  scopedParameters,
} from "./flowStudy";
import { type KeptSweep } from "@/flow/flowSweep";
import { invalidate, useApi, usePosted } from "@/lib/useApi";
import type { FlowSweep } from "@/flow/flowSweep";
import {
  heldText,
  heldValues,
  movedKey,
  movedList,
  surveyedRanges,
  withMoved,
  withRanges,
} from "@/flow/flowRanges";
import { AgentShell, useOpenTalk } from "@/screens/AgentShell";
import { GalleryHeader } from "@/screens/GalleryHeader";
import {
  changedSteps,
  failuresBySteps,
  type FlowLook,
  type FlowOverview,
  type FlowProblem,
  type FlowRun,
  type ProgramAvailability,
  runOf,
  type SectionTally,
  type Shown,
  type FlowDeparture,
  workerOf,
  type Small,
  stoppedAt,
} from "@/flow/flowData";
import { FlowCanvas } from "@/flow/FlowCanvas";
import {
  type Direction,
  type FlowGraph,
  folded,
  type GraphNode,
  partHue,
  type ProblemLevel,
  type Section,
  sectionDetail,
} from "@/flow/flowGraph";
import { SwapMenu, type Step } from "@/flow/FlowSwap";

function sidesOf(effect: ChangeEffect | null): { before: string; after: string } | null {
  const before = effect?.before?.record_id;
  const after = effect?.after?.record_id;
  return before && after ? { before, after } : null;
}

export function FlowScreen({ route }: { route: FlowRoute }) {

  const {
    datasetId,
    shown: chosen,
    result,
    against,
    stepRef,
    channel,
    plane,
    output,
    item,
    imageId,
    range = null,
    finding = null,
    trial = null,
    process,
    comparison,
    reportView,
    evidence,
    latestOutput,
  } = route;
  useRememberDataset(datasetId);
  const base = `/v1/datasets/${datasetId}/flow`;
  const dataset = useApi<Dataset>(`/v1/datasets/${datasetId}`);
  const overview = useApi<FlowOverview>(base);
  const versions = overview.data?.versions ?? [];
  const draft = overview.data?.draft ?? null;
  const latest = versions.at(-1)?.revision ?? null;
  const proposals = overview.data?.proposals ?? [];
  const openingWorker = overview.data?.opening_worker;
  const pinned = route.reply?.write;
  const gone =
    !pinned &&
    overview.data &&
    (chosen === "draft"
      ? !draft
      : workerOf(chosen)
        ? !proposals.some((p) => p.draft === workerOf(chosen))
        : false);
  const shown: Shown | null =
    (gone ? null : chosen) ??
    (draft
      ? "draft"
      : (overview.data?.in_use ?? (openingWorker ? `worker:${openingWorker}` : latest)));
  const worker = workerOf(shown);
  const workerDraft = worker ? (proposals.find((p) => p.draft === worker) ?? null) : null;
  const query =
    shown === null
      ? null
      : shown === "draft"
        ? ""
        : worker
          ? `?draft=${encodeURIComponent(worker)}`
          : `?revision=${shown}`;

  const which =
    shown === "draft" || shown === null ? {} : worker ? { draft: worker } : { revision: shown };
  const galleryPage = !!route.gallery;
  const tab = reportTab(route);
  const resultsPage =
    !!route.results || route.research === "study" || route.research === "progress";
  const historyView = resultsPage && !result;
  const overviewTab = historyView && tab === "overview";
  const visibleReport = useRef<ReportSelection>(null);
  const [viewedReport, setViewedReport] = useState<ReportSelection | null>(null);
  const trackReport = useCallback((next: ReportSelection | null) => {
    visibleReport.current = next;
    setViewedReport((old) =>
      old?.image === next?.image && old?.output === next?.output ? old : next,
    );
  }, []);
  const galleryRun = galleryPage ? (result ?? route.report) : undefined;
  const runs = useApi<{ runs: FlowRun[] }>(base + "/runs");
  const sweeps = useApi<{ sweeps: KeptSweep[] }>(
    (historyView && tab !== "parameters") || galleryPage ? null : base + "/sweeps",
  );

  const recent = sweeps.previous ? [] : (sweeps.data?.sweeps ?? []);
  const requested = range && range !== "all" ? range : comparison;
  const missing =
    requested && sweeps.data && !sweeps.previous && !recent.some((s) => s.id === requested);
  const older = useApi<{ sweeps: KeptSweep[] }>(
    missing ? base + "/sweeps?trial_id=" + encodeURIComponent(requested) : null,
  );
  const sweepList = older.data && !older.previous ? [...recent, ...older.data.sweeps] : recent;
  const activeRange = range === "all" ? sweepList[0] : sweepList.find((s) => s.id === range);
  const [gridReturn, setGridReturn] = useState<GridReturn>();
  const [rangePictures, setRangePictures] = useState(false);
  const gridOpen = range !== null && !rangePictures && !!activeRange?.variants?.length;

  const path = useApi<ChangePath>(
    finding === null || shown === null
      ? null
      : `${base}/changes?draft=${encodeURIComponent(changesDraft(shown))}`,
  );
  const changeList = path.data?.changes ?? [];
  const trials = useApi<{ trials: FlowTrial[] }>(
    trial !== null ? `${base}/trials?trial_id=${encodeURIComponent(trial)}` : null,
  );

  const findings = useApi<{ findings: Finding[] }>(
    range !== null || finding !== null ? `${base}/findings` : null,
  );
  const pickedFinding =
    finding === null
      ? undefined
      : ((path.data?.findings ?? []).find((f) => f.id === finding) ??
        findings.data?.findings.find((f) => f.id === finding));
  const latestWrite = (worker ? workerDraft : draft)?.write_id;
  const write = typeof shown === "number" ? null : (pinned ?? latestWrite);
  const historical = !!pinned && pinned !== latestWrite;
  const run =
    shown === null
      ? null
      : runOf(runs.previous ? [] : (runs.data?.runs ?? []), shown, write ?? null);
  const source = typeof shown === "number" ? { revision: shown } : { write };

  const options = useApi<{ runs: RunOption[] }>(historyView ? base + "/outcomes" : null);
  const records = options.previous ? [] : (options.data?.runs ?? []);
  const defaultReport = reportRun(records, run, shown, write);
  const report = route.report ?? (historyView ? defaultReport : undefined);
  const assessment =
    route.assessment ?? records.find((r) => r.id === report)?.assessment_id ?? undefined;
  const followReport = (next: FlowRoute) =>
    visitFlowPage(next, {
      ...route,
      report,
      assessment,
      tab,
      reportView: overviewTab ? (visibleReport.current ?? reportView) : reportView,
    });
  const viewingFlow = !galleryPage && !historyView && !result && range === null;
  const currentReport = !result && report && report === run?.id && run.state === "done";
  const graphSource = pinned ? `?write=${pinned}` : query;
  const graphQuery =
    route.reply && graphSource !== null
      ? graphSource + (graphSource ? "&" : "?") + "answer=" + route.reply.line
      : graphSource;
  const studyRead = useApi<Study>(
    historical ||
      query === null ||
      (!viewingFlow && !historyView) ||
      (overviewTab && (options.loading || options.previous || !!report))
      ? null
      : base + "/study" + query,
  );
  const study =
    studyRead.previous || (write != null && write !== studyRead.data?.write)
      ? null
      : studyRead.data;
  const lang = useLang();
  const graphParams = new URLSearchParams(graphQuery ?? "");
  if (run) graphParams.set("run", run.id);
  graphParams.set("lang", lang);
  const graph = useApi<{
    english?: FlowWords;
    display?: DisplayChoices;
    output_roles?: OutputRole[];
    function_versions?: Record<string, string>;
    availability: ProgramAvailability;
    graph: FlowGraph;
    problems: FlowProblem[];
    departs?: FlowDeparture[];
    linked?: Record<string, string[]>;
    write_id?: number | null;
    earlier_conditions?: boolean;
  }>(
    query === null ||
      (!viewingFlow && !historyView && !(galleryPage && (!galleryRun || currentReport)))
      ? null
      : `${base}/graph?${graphParams}`,
  );
  const viewGraph = graph.previous || (write && graph.data?.write_id !== write) ? null : graph.data;
  const unreviewed =
    shown !== null && shown === overview.data?.in_use && run?.state === "done"
      ? runs.data?.runs.find(
          (r) =>
            r.state === "done" &&
            r.write_id &&
            r.revision === null &&
            proposals.some((p) => p.write_id === r.write_id && p.from_revision === shown),
        )
      : undefined;

  const [lastInput, rememberInput] = useTaskInput(datasetId);
  const inputs = dataset.data?.images;
  const initialInput =
    shown === null
      ? (inputs?.find((i) => i.image_id === (imageId ?? lastInput))?.image_id ??
        inputs?.[0]?.image_id)
      : null;
  useEffect(() => {
    if (initialInput && lastInput !== initialInput) rememberInput(initialInput);
  }, [initialInput, lastInput, rememberInput]);
  const looked =
    initialInput ??
    imageId ??
    pickedFinding?.image_id ??
    (!result && !finding && run?.state === "done" ? dataset.data?.images[0]?.image_id : null) ??
    null;
  const detail = useApi<FlowRun>(
    run && (viewingFlow || (galleryPage && !galleryRun))
      ? `${base}/runs/${run.id}?summary=true`
      : null,
  );

  const flowKey = `${String(shown)}\u0000${write ?? ""}`;
  const [movedState, setMovedState] = useState<{
    of: string;
    values: Record<string, number>;
  }>({ of: "", values: {} });
  const moved = movedState.of === flowKey ? movedState.values : NOTHING_MOVED;
  const movedNumbers = useMemo(() => movedList(moved), [moved]);
  const tried = movedNumbers.length ? { moved: movedNumbers } : {};

  const reading =
    (!route.page ||
      (route.page.mode === "view" &&
        !route.page.expanded &&
        !route.page.selected?.startsWith("logic:") &&
        !route.page.preview &&
        !route.page.opened)) &&
    !process &&
    (!route.reply || route.logicPath !== undefined) &&
    !route.parameter &&
    !trial &&
    !range &&
    !movedNumbers.length &&
    (!viewGraph || canExplain(viewGraph.graph));
  const look = usePosted<FlowLook>(
    viewingFlow && !reading && looked && (write || typeof shown === "number")
      ? `${base}/looks`
      : null,
    looked ? { image_id: looked, ...source, ...tried } : null,
    LOOK_FRESH_MS,
  );

  const writtenLook = usePosted<FlowLook>(
    viewingFlow && looked && movedNumbers.length && (write || typeof shown === "number")
      ? `${base}/looks`
      : null,
    looked && movedNumbers.length ? { image_id: looked, ...source } : null,
    LOOK_FRESH_MS,
  );
  const [direction, setDirection] = useState<Direction>("LR");
  const [flowPanel] = useFlowPanel();
  const panelRight = flowPanel.right;
  const [contextMenu, setMenu] = useState<{
    id: string;
    at: { x: number; y: number };
    route: typeof route;
  } | null>(null);

  const menu = contextMenu?.route === route ? contextMenu : null;
  const [running, setRunning] = useState(false);

  const [before, setBefore] = useState<FlowLook | null>(null);
  const [center, setCenter] = useState<{ id: string; seq: number } | null>(null);
  const [problemAt, setProblemAt] = useState(-1);
  const [problemList, setProblemList] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const writtenGraph =
    viewGraph?.graph ??
    (movedNumbers.length
      ? (!writtenLook.previous && writtenLook.data?.graph) || null
      : (!look.previous && look.data?.graph) || null) ??
    null;

  const sameRead = Boolean(
    look.data &&
    look.data.image_id === looked &&
    (typeof shown === "number"
      ? look.data.revision === shown
      : look.data.write_id === (write ?? null)),
  );
  const plain = look.data && sameRead ? look.data.graph : (viewGraph?.graph ?? null);
  const ranges = useMemo(
    () => surveyedRanges(sweeps.data?.sweeps ?? [], String(shown), write),
    [sweeps.data, shown, write],
  );

  const diagramLook = sameRead ? look.data : null;
  const original = useMemo(() => {
    if (!plain) return plain;
    const graph = withDataViews(
      withMoved(withRanges(plain, ranges, moved, writtenGraph), movedNumbers, writtenGraph),
      diagramLook,
    );
    return { ...localizedGraph(graph, lang), outputRoles: viewGraph?.output_roles };
  }, [
    plain,
    ranges,
    moved,
    movedNumbers,
    writtenGraph,
    diagramLook,
    viewGraph?.output_roles,
    lang,
  ]);
  const explain = canExplain(original);
  const scoped = route.page?.opened ?? route.page?.preview?.section ?? process?.section;

  const regroup =
    explain &&
    !range &&
    !trial &&
    !route.parameter &&
    (scoped ? scoped.startsWith("logic:") : !(route.reply && route.logicPath === undefined));
  const fields = lang === "en" ? viewGraph?.english : undefined;
  const needsWords = fields && Object.keys(fields.pending).length > 0;
  const story = useLogicView(
    base,
    !!viewGraph &&
      (regroup || (explain && !!needsWords)) &&
      (viewingFlow || (galleryPage && !!scoped)) &&
      !runs.loading &&
      !runs.previous,
    source,
    run?.id,
  );
  const english = useMemo(
    () => flowWords(fields, story.view?.english),
    [fields, story.view?.english],
  );
  const offered = regroup && viewGraph ? story.view : undefined;
  const whole = useMemo(
    () => (original && offered ? groupGraph(original, offered) : original),
    [original, offered],
  );
  const projection = whole?.logicGoals ? offered : undefined;
  const navigation = flowNavigation(route, window.history.state, whole, study, looked, !!gone);
  const {
    origin,
    fromFlow,
    mode,
    opened,
    selected,
    bigNode,
    focusArg,
    visit,
    backToResults,
    back,
    move: navigate,
  } = navigation;
  const allOpen = mode === "steps";
  const sections = whole?.sections ?? [];
  const rawTallies = detail.previous || movedNumbers.length ? undefined : detail.data?.sections;
  const tallies = useMemo(
    () =>
      !whole?.logicGoals
        ? rawTallies
        : whole.sections?.flatMap((s) => {
            const match = rawTallies?.find((t) => t.id === s.original);
            return match ? [{ ...match, id: s.id }] : [];
          }),
    [whole, rawTallies],
  );
  const showLogic =
    explain &&
    mode === "view" &&
    !route.page?.expanded &&
    !opened &&
    !bigNode &&
    !backToResults &&
    !range &&
    !trial;
  const savedExample = useApi<Outcome>(
    viewingFlow && looked && run?.state === "done" && !movedNumbers.length
      ? `${base}/outcomes/${run.id}?image=${encodeURIComponent(looked)}`
      : null,
  );
  const pinResult =
    !savedExample.previous && savedExample.data?.id === run?.id
      ? savedExample.data?.results.find((r) => r.image_id === looked && !r.refusal)
      : undefined;
  const pinSource = inputs?.find((i) => i.image_id === looked);
  const layerName =
    pinResult &&
    pinSource &&
    Object.keys(pinResult.outputs).find(
      (name) => fitsMask(pinResult.outputs[name], pinSource) || shapes(pinResult, name).length > 0,
    );
  const cards = !showLogic && (mode === "view" || mode === "compare") && sections.length > 0;
  const savedDisplay = viewGraph?.display;
  const generated = useDisplayChoices(
    base,
    !!viewGraph &&
      !regroup &&
      savedDisplay?.state !== "ready" &&
      viewingFlow &&
      cards &&
      !backToResults,
    source,
    route.reply?.line,
  );
  const display =
    savedDisplay?.state === "ready"
      ? savedDisplay
      : generated?.state === "ready"
        ? generated
        : savedDisplay;

  const entry =
    route.reply && !process && route.logicPath === undefined
      ? (display?.choices[0] ?? savedDisplay?.focus)
      : undefined;
  const targetPath = route.logicPath ?? entry?.path;
  const targetProcess = process ?? entry;
  const logicGoal =
    projection?.goals.find((g) => g.output === route.logicPath) ?? projection?.goals[0];

  const paths = useMemo(
    () =>
      whole && viewingFlow && sections.length && !backToResults
        ? logicPaths(whole, targetPath, targetProcess)
        : undefined,
    [whole, viewingFlow, sections.length, backToResults, targetPath, targetProcess],
  );
  const branch = paths?.path;
  const pathOutline = useMemo(
    () => branch && folded(branch, new Set(branch.sections?.map((s) => s.id))),
    [branch],
  );
  const activeGraph = branch ?? whole;
  const picks = useMemo(() => {
    const defaults = portsFor(activeGraph, paths?.selected ?? "", display);
    return activeGraph?.logicGoals && diagramLook && !look.previous
      ? illustratedPorts(activeGraph, diagramLook, defaults)
      : defaults;
  }, [activeGraph, paths?.selected, display, diagramLook, look.previous]);
  const inspecting =
    activeGraph && cards
      ? displayOpening(activeGraph, paths?.selected ?? "", targetProcess, picks)
      : undefined;

  const outline = useMemo(
    () =>
      whole
        ? withStatuses(folded(whole, new Set((whole.sections ?? []).map((s) => s.id))), tallies)
        : null,
    [whole, tallies],
  );
  const drawn = allOpen ? whole : outline;

  const openedSection = sections.find((s) => s.id === opened) ?? null;
  const [pictureHost, setPictureHost] = useState<HTMLDivElement | null>(null);
  const lookedName = dataset.data?.images.find((i) => i.image_id === looked)?.name;
  const sectionId = bigNode?.section ?? openedSection?.id;
  const inside = useMemo(
    () => (whole && sectionId ? sectionDetail(whole, sectionId) : null),
    [whole, sectionId],
  );
  const previewGraph = bigNode?.section ? inside : drawn;

  const belowShown =
    (trial !== null && Boolean(trials.data)) ||
    range !== null ||
    Boolean(inside && openedSection && openedSection.filled !== false);
  const pressSection = (part: string) => {
    if (sections.find((s) => s.id === part)?.filled === false) {
      const id = "section:" + part;
      navigate({ type: "select", id: selected === id ? null : id });
    } else {
      navigate({ type: "section", section: part });
    }
  };

  const changed = useMemo(() => {
    const now = look.data && !look.previous ? look.data : null;
    if (movedNumbers.length)
      return now &&
        writtenLook.data &&
        !writtenLook.previous &&
        writtenLook.data.image_id === now.image_id
        ? changedSteps(writtenLook.data.steps, now.steps)
        : new Set<string>();
    return before && now && now.image_id === before.image_id
      ? changedSteps(before.steps, now.steps)
      : new Set<string>();
  }, [
    movedNumbers.length,
    writtenLook.data,
    writtenLook.previous,
    before,
    look.data,
    look.previous,
  ]);
  const starts = useMemo(() => differenceStarts(whole, changed), [whole, changed]);
  const stopped = useMemo(
    () => new Set(look.data && !look.previous ? (look.data.stopped_at?.slice(0, 1) ?? []) : []),
    [look.data, look.previous],
  );
  const show = (
    next: {
      shown?: Shown | null;
      imageId?: string | null;
      range?: string | null;
      finding?: string | null;
      trial?: string | null;
      review?: Review;
      results?: boolean;
      rangeOutput?: string;
    },
    replace = false,
  ) =>
    (replace ? goReplacing : next.review || next.range || next.trial ? visitFlowPage : go)({
      screen: "flow",
      results: (next.results ?? (resultsPage && !!next.review)) ? true : undefined,
      ...(resultsPage && (next.results || next.review) && next.shown === undefined
        ? { comparison, evidence, latestOutput, tab, report, assessment, reportView }
        : {}),
      datasetId,
      shown: next.shown === undefined ? chosen : next.shown,
      reply: next.shown === undefined && !next.review && !next.results ? route.reply : undefined,
      logicPath: next.shown === undefined || next.shown === shown ? route.logicPath : undefined,
      priorLogicPath:
        next.shown === undefined || next.shown === shown ? route.priorLogicPath : undefined,
      process: next.shown === undefined || next.shown === shown ? process : undefined,
      imageId: next.review?.image ?? (next.imageId === undefined ? imageId : next.imageId),
      range: next.range === undefined ? range : next.range,
      finding: next.finding === undefined ? finding : next.finding,
      trial: next.trial === undefined ? trial : next.trial,
      result: next.review?.id,
      against: next.review?.before,
      stepRef: next.review?.step,
      output: next.review
        ? next.review.output
        : (next.rangeOutput ??
          (range && next.range === undefined
            ? gridReturn?.sweep === activeRange?.id && gridReturn
              ? gridReturn.output
              : output
            : undefined)),
      item: next.review?.item,
      channel: next.review?.channel,
      plane: next.review?.plane,
    });
  const openRange = (range: string) => {
    setRangePictures(false);
    show({ range, trial: null });
  };
  const closeComparison = () =>
    leaveFlowPage(route, { ...route, range: undefined, trial: undefined, output: undefined });

  const openLoupe = (image: string, seen?: Finding) => {
    const of: FlowChange | undefined = seen
      ? changeList.find((c) => seen.changes.includes(c.id))
      : undefined;
    const sides = sidesOf(of?.effect ?? null);
    const record = seen ? (sides?.before ?? null) : (of?.effect?.after?.record_id ?? null);
    go({
      screen: "loupe",
      datasetId,
      ...imageLoupe(image, null, record),
      ...(sides ? { sides } : {}),
      ...(seen ? { finding: seen.id } : {}),
    });
  };
  const review: Review | null = result
    ? {
        id: result,
        output,
        item,
        channel,
        plane,
        before: against ?? undefined,
        step: stepRef ?? undefined,
        image: looked ?? undefined,
      }
    : null;
  const setReview = (next: Review) => show({ review: next });
  const outside = outsideFlowOrigin(route, window.history.state);
  const reviewParent =
    origin ?? (resultsPage || range || trial ? { ...route, result: undefined } : undefined);
  const checkSource: CheckSource | undefined =
    run && !detail.previous && !movedNumbers.length && detail.data?.notices?.length
      ? {
          dataset: datasetId,
          images: dataset.data?.images ?? [],
          notices: detail.data.notices,
          onResult: (image) => setReview({ id: run.id, image, before: "" }),
        }
      : undefined;
  const access = historical ? undefined : viewGraph?.availability;
  const action = movedNumbers.length ? "compare" : "run";
  const execute = access?.actions[action];
  const canSweep = access?.actions.sweep;
  const blocked = access?.blocked[action];
  const previewFocus = useRef<PreviewFocus>(null);
  const runAll = async () => {
    if (!execute) return;
    const origin = location.hash;
    const focus = previewFocus.current;
    setRunning(true);
    setProblem(null);
    try {
      if (movedNumbers.length) {
        const compared = await api<{ before: string; after: string }>(base + execute.path, {
          body: { ...source, moved: movedNumbers },
        });
        invalidate(datasetId, "flow", "outcomes");
        if (location.hash !== origin) return;
        setReview({
          ...focus,
          id: compared.after,
          before: compared.before,
          image: looked ?? undefined,
        });
        return;
      }
      const done = await api<FlowRun>(base + execute.path, {
        body: { ...which, expected_write: write },
      });
      invalidate(datasetId);
      if (location.hash !== origin) return;
      if (historyView) {
        go({
          screen: "flow",
          datasetId,
          shown: done.revision ?? shown,
          imageId,
          results: true,
          tab: "overview",
          report: done.id,
        });
        return;
      }
      show({
        shown: done.revision ?? shown,
        review: { ...focus, id: done.id, image: looked ?? undefined },
      });
    } catch (error) {
      setProblem(t("flow.run.failed", { error: (error as Error).message }));
    } finally {
      setRunning(false);
    }
  };
  const keep = async (outcome: Outcome, target: Shown) => {
    const origin = location.hash;
    const draftId = workerOf(target);
    if (!outcome.moved?.length || !outcome.availability?.actions.keep) return;
    const moved = outcome.moved.map(({ at, arg, value }) => ({ at, arg, value }));
    const kept = await api<{ write_id: number; availability: ProgramAvailability }>(
      base + outcome.availability.actions.keep.path,
      {
        body: {
          draft: draftId ?? undefined,
          revision: typeof target === "number" ? target : undefined,
          experiment: outcome.id,
          moved,
          reason: t("out.experimentReason"),
        },
      },
    );
    try {
      const next = kept.availability.actions.run;
      if (!next) throw new Error(t(`flow.block.${kept.availability.blocked.run ?? "check"}`));
      const done = await api<FlowRun>(base + next.path, {
        body: { draft: draftId ?? undefined, expected_write: kept.write_id },
      });
      if (location.hash !== origin) return;
      setMovedState({ of: "", values: {} });
      show({
        shown: done.revision ?? (draftId ? `worker:${draftId}` : "draft"),
        imageId: review?.image,
        review: { ...review, id: done.id, before: outcome.before, image: review?.image },
      });
    } finally {
      invalidate(datasetId);
    }
  };

  const move = (at: string, arg: string, value: number | null) => {

    setBefore(null);
    setMovedState((had) => {
      const values = { ...(had.of === flowKey ? had.values : {}) };
      if (value === null) delete values[movedKey(at, arg)];
      else values[movedKey(at, arg)] = value;
      return { of: flowKey, values };
    });
  };
  const swap = async (at: string, call: string) => {
    setMenu(null);
    setProblem(null);
    setBefore(look.data && !look.previous ? look.data : null);
    try {
      if (!write && typeof shown !== "number") return;
      await api(`${base}/edits`, {
        body: { op: "swap", at, call, ...which, expected_write: write },
      });
      invalidate(datasetId, "flow");
      show({ shown: worker ? shown : "draft", finding: null });
    } catch (error) {
      setProblem(t("flow.swap.failed", { error: (error as Error).message }));
    }
  };

  const problems = useMemo<FlowProblem[]>(
    () => [
      ...failuresBySteps(detail.previous ? [] : (detail.data?.results ?? [])).map(
        ({ refs, count }) => ({
          node: refs[0] ?? null,
          level: "red" as const,
          text: t("flow.problem.failedImages", { count }),
        }),
      ),
      ...(viewGraph?.problems ?? []),
    ],
    [detail.data, detail.previous, viewGraph],
  );

  const shownNode = (id: string | null): string | null => {
    if (!id || !drawn) return null;
    if (drawn.nodes.some((n) => n.id === id)) return id;
    const inner = whole?.nodes.find((n) => n.id === id);
    const part = inner?.kind === "step" ? inner.part : null;
    return part && drawn.nodes.some((n) => n.id === `section:${part}`) ? `section:${part}` : null;
  };

  const onDrawn = (ids: ReadonlySet<string>) =>
    new Set([...ids].map(shownNode).filter((id): id is string => id !== null));

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const changedShown = useMemo(() => onDrawn(changed), [changed, drawn, whole]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const startsShown = useMemo(() => onDrawn(starts), [starts, drawn, whole]);
  const marks = useMemo(() => {
    const out = new Map<string, ProblemLevel>();
    for (const problem of problems) {
      const at = shownNode(problem.node);
      if (at && out.get(at) !== "red") out.set(at, problem.level);
    }
    return out;

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems, drawn, whole]);

  const detailMarks = useMemo(() => {
    const out = new Map<string, ProblemLevel>();
    for (const problem of problems) {
      const at = problem.node;
      if (at && inside?.nodes.some((n) => n.id === at) && out.get(at) !== "red")
        out.set(at, problem.level);
    }
    return out;
  }, [problems, inside]);
  const goTo = (index: number) => {
    const problem = problems[index];
    const at = problem ? shownNode(problem.node) : null;
    setProblemAt(index);
    if (!at || !problem) return;

    const inner = at.startsWith("section:") && problem.node ? problem.node : null;
    navigate({
      type: "select",
      id: inner ?? at,
      section: inner ? at.slice("section:".length) : undefined,
    });
    setCenter({ id: inner ?? at, seq: (center?.seq ?? 0) + 1 });
  };
  const next = () => {
    const placed = problems.map((p, i) => (shownNode(p.node) ? i : -1)).filter((i) => i >= 0);
    if (!placed.length) return;
    goTo(placed.find((i) => i > problemAt) ?? placed[0]);
  };
  const problemBar = drawn && problems.length > 0 && (
    <ProblemBar
      inline={cards}
      problems={problems}
      at={problemAt}
      open={problemList}
      onOpen={setProblemList}
      onNext={next}
      onGo={goTo}
      placed={(p) => shownNode(p.node) !== null}
    />
  );
  const findNode = (id: string | null | undefined): GraphNode | null =>
    (id &&
      (drawn?.nodes.find((n) => n.id === id) ??
        inside?.nodes.find((n) => n.id === id) ??
        outline?.nodes.find((n) => n.id === id) ??
        whole?.nodes.find((n) => n.id === id))) ||
    null;
  const node = findNode(selected);
  const menuNode = findNode(menu?.id);
  const menuStep = (menuNode?.kind === "step" ? menuNode : null) as Step | null;

  const takenAway = (id: string | null) => {
    const target = id ? findNode(id) : undefined;
    return target?.kind === "step" && target.edit?.state === "removed";
  };

  const pressNode = (
    section: string | null,
    graph: FlowGraph,
    id: string | null,
    refName?: string,
    initialPlane?: number,
  ) => {
    if (takenAway(id)) return;
    if (id && views(graph, sameRead ? look.data : null).some((p) => p.id === id)) {
      navigate({ type: "preview", target: { section, id, refName, initialPlane } });
    } else {
      navigate({ type: "select", id, section: section ?? undefined });
    }
  };

  const [sideClosed, setSideClosed] = useState(false);
  useEffect(() => {
    if (!bigNode) setSideClosed(false);
  }, [bigNode]);
  const sideOpener = sideClosed ? (
    <button
      type="button"
      onClick={() => setSideClosed(false)}
      className="cursor-pointer rounded-md border border-line px-2 py-0.5"
    >
      {movedNumbers.length
        ? t("flow.big.sideTried", { count: movedNumbers.length })
        : t("flow.big.side")}
    </button>
  ) : null;
  const stepMenu = (id: string, at: { x: number; y: number }) => {
    if (historical) return;
    const target = findNode(id);
    if (target?.kind === "step" && (target.role ?? "call") === "call" && !takenAway(id))
      setMenu({ id, at, route });
  };

  const writtenStep = (id: string) => {
    const found = writtenGraph?.nodes.find((n) => n.id === id);
    return found?.kind === "step" ? found : null;
  };

  const groupOf = (step: GraphNode): ArgGroup[] => {
    if (step.kind !== "step" || !["call", "code"].includes(step.role ?? "call")) return [];
    const written = writtenStep(step.id) ?? step;
    const inputs: ArgGroup[] = (written.fixed_inputs ?? []).map((input) => ({
      at: input.at,
      name: input.name,
      input,
      args: { value: input.value },
      marks: [],
    }));
    if (!Object.keys(written.args).length) return inputs;
    return [
      ...inputs,
      {
        at: step.id,
        name: step.function,
        call: written.call,
        ...sourceSpace(whole, look.data, step.id),
        args: written.args,
        meanings: written.arg_meanings,
        marks: step.ranges ?? [],
        byteThreshold:
          (step.function === "threshold" || step.function === "inRange") &&
          byteInput(whole, look.data, step.id),
      },
    ];
  };

  const partChosen = node
    ? node.kind === "step" && (node.role === "section" || node.role === "outline")
    : Boolean(openedSection);
  const stepShown = Boolean(node && !partChosen);
  const args = node && stepShown ? groupOf(node) : [];
  const stoppedHere = look.data && !look.previous && stoppedAt(look.data.steps)?.[0] === node?.id;
  const hasSide = args.length > 0 || stoppedHere;

  const inspectingPreview = !!review || (!galleryRun && (galleryPage || (viewingFlow && !whole)));
  useEffect(() => {
    if (!stepShown && !inspectingPreview) {
      setMovedState((had) => (Object.keys(had.values).length ? { ...had, values: {} } : had));
    }
  }, [stepShown, inspectingPreview]);
  const panel = (
    <>
      {!range && node && hasSide && !(sideClosed && bigNode?.id === node.id) && (
        <StepSide
          key={flowKey}
          images={dataset.data?.images.length}
          right={panelRight}
          node={node}
          refusal={stoppedHere ? (look.data?.refusal ?? "") : undefined}
          groups={args}
          moved={moved}

          onClose={() =>
            bigNode?.id === node.id ? setSideClosed(true) : navigate({ type: "select", id: null })
          }
          onSweep={
            canSweep
              ? async (at, arg, values) => {
                  const origin = location.hash;
                  const swept = await api<FlowSweep>(base + canSweep.path, {
                    body: {
                      at,
                      arg,
                      values,
                      held: heldValues(movedNumbers, at, arg),
                      ...which,
                      expected_write: write,
                    },
                  });

                  invalidate(datasetId, "flow", "sweeps");
                  invalidate(datasetId, "flow", "study");
                  if (swept.kept && location.hash === origin) openRange(swept.kept);
                  return swept;
                }
              : undefined
          }
          onMove={move}
        />
      )}
    </>
  );
  const field = node?.kind === "step" ? node : null;
  const selectedPart =
    sectionId ?? (field?.part || (viewingFlow ? inspecting?.section : undefined));
  const pinImage =
    dataset.data?.images.find((i) => i.image_id === looked) ?? dataset.data?.images[0];
  const pins = usePins(
    useFlowChat(datasetId),
    datasetId +
      "|" +
      (historyView
        ? "history:" + flowKey
        : review
          ? "run:" + review.id
          : range
            ? "range:" + range
            : flowKey),
    historyView || galleryPage ? undefined : pinImage,
    review
      ? JSON.stringify([
          review.output,
          review.item ?? 0,
          review.step,
          review.before,
          review.channel,
          review.plane,
        ])
      : undefined,
  );
  const talkImage = overviewTab
    ? (viewedReport?.image ?? reportView?.image)
    : galleryPage
      ? (reportView?.image ?? looked)
      : historyView
        ? null
        : pins.boxes.length
          ? pinImage?.image_id
          : looked;
  const canPick = !!(
    !galleryPage &&
    !historyView &&
    !navigation.unavailable &&
    whole &&
    drawn &&
    !range &&
    !trial &&
    !bigNode &&
    !review
  );
  const { mode: pinMode, setMode: setPinMode } = pins;
  useEffect(() => {
    if (!canPick && pinMode === "flow") setPinMode(null);
  }, [canPick, pinMode, setPinMode]);
  const visiblePort = bigNode?.final
    ? "result:" + bigNode.final
    : node?.kind === "input" || node?.kind === "result"
      ? node.id
      : undefined;

  const focusedGroup = sections.find(
    (s) =>
      s.members &&
      (s.id === (selectedPart ?? process?.section) ||
        s.id === selected ||
        (showLogic && selected?.startsWith("logic:") && s.members.includes(selected.slice(6)))),
  );
  const focusTargets = pins.targets.length
    ? pins.targets.map((t) => t.key)
    : visiblePort && whole?.nodes.some((n) => n.id === visiblePort)
      ? [visiblePort]
      : !stepShown && focusedGroup?.members
        ? focusedGroup.members.filter((id) => !branch || branch.nodes.some((n) => n.id === id))
        : [];
  const flowFocus: LookingAt["flow"] = navigation.unavailable
    ? undefined
    : galleryRun
      ? { run: galleryRun }
      : galleryPage && (write || typeof shown === "number")
        ? {
            ...source,
            ...tried,
            ...(!route.original && process?.section.startsWith("logic:")
              ? { targets: focusedGroup?.members }
              : { section: !route.original ? process?.section : undefined }),
          }
        : historyView
          ? tab === "overview" && report
            ? { run: report, output: viewedReport?.output ?? reportView?.output ?? undefined }
            : write || typeof shown === "number"
              ? { ...source, ...(pins.study ? { study: pins.study.point } : {}) }
              : undefined
          : review
            ? {
                run: review.id,
                array_part: pins.array?.part,
                plane: review.step ? undefined : review.plane,
                channel: review.step ? undefined : review.channel,
                signed_limit: pins.outputBoxes.length ? pins.outputImage?.signedLimit : undefined,
                output_boxes: pins.outputBoxes.length ? pins.outputBoxes : undefined,
                output: review.output || undefined,
                item: review.item,
                step: review.step === "_" ? undefined : review.step,
                before: review.before || undefined,
              }
            : range
              ? activeRange
                ? { range: activeRange.id }
                : undefined
              : write || typeof shown === "number"
                ? {
                    ...source,
                    goal_output: (showLogic && logicGoal?.output) || paths?.selected || undefined,
                    ...(focusTargets.length
                      ? { targets: focusTargets }
                      : {
                          section: focusedGroup ? undefined : selectedPart,
                          ...(!focusedGroup &&
                          inspecting &&
                          inspecting.outlet &&
                          !bigNode &&
                          !openedSection &&
                          !field &&
                          inspecting.section === selectedPart &&
                          sections.find((s) => s.id === selectedPart)?.filled
                            ? { inlet: inspecting.inlet, outlet: inspecting.outlet }
                            : {}),
                          step: field && !partChosen ? (bigNode?.refName ?? field.id) : undefined,
                        }),
                    ...tried,
                  }
                : undefined;
  const flowNames = focusNames(whole, flowFocus, pins.targets, focusedGroup);
  const studyView: StudyView = {
    dataset: datasetId,
    study,
    error: studyRead.error?.message ?? sweeps.error?.message ?? older.error?.message,
    sweeps: sweepList,
    loadingSweeps: sweeps.loading || older.loading || older.previous,
    moved,
    focus: focusArg?.key,
    inspect: (at, arg) => {
      const param = at && arg ? scopedParameters(study, at, arg)[0] : undefined;
      const focused = at && arg && focusArg?.key === movedKey(at, arg) ? focusArg : undefined;
      const id = focused?.trial ?? param?.adjusted?.trial ?? param?.trials?.[0]?.trial_id;
      if (focused && backToResults && id === visit?.from.comparison) return backToResults();
      visitFlowPage({
        screen: "flow",
        datasetId,
        shown,
        imageId,
        results: true,
        tab: "parameters",
        comparison: id,
        evidence: focused?.evidence,
      });
    },
    compare: openRange,
    restore: (at, arg) => {
      if (!study) return;
      setBefore(null);
      setMovedState({
        of: flowKey,
        values: restoreValues(scopedParameters(study, at, arg), moved),
      });
      if (route.research) goReplacing({ ...route, research: undefined });
    },
  };
  const layout = (
    <button
      type="button"
      title={t(`flow.layout.${direction}`)}
      onClick={() => setDirection(direction === "TB" ? "LR" : "TB")}
      className="cursor-pointer text-action hover:underline"
    >
      {t(`flow.layout.to${direction === "TB" ? "LR" : "TB"}`)}
    </button>
  );
  const versionPicker = shown !== null && overview.data && (
    <VersionPicker
      overview={overview.data}
      historical={historical}
      shown={shown}
      onPick={(shown) => {
        setBefore(null);
        if (historyView || !viewingFlow) show({ results: historyView, shown });
        else
          go({
            screen: "flow",
            datasetId,
            shown,
            imageId: looked,
            page: { mode },
            process: inspecting ?? process,
          });
      }}
    />
  );
  const execution = !historical && shown !== null && (
    <>
      <RunButton
        kind={action}
        target={movedNumbers.length ? heldText(movedNumbers) : undefined}
        type="button"
        disabled={!execute || running}
        data-flow-action={action}
        onStart={() => void runAll()}
        className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-body disabled:opacity-50 ${movedNumbers.length || !run ? "border-action bg-action text-white" : "border-line bg-sheet"}`}
      >
        <Play size={13} />
        {running ? t("flow.running") : movedNumbers.length ? t("out.compare") : t("out.run")}
      </RunButton>
      {blocked && (
        <span className="text-small text-processing-ink" data-flow-blocked={blocked}>
          {t(`flow.block.${blocked}`)}
          {(blocked === "check" || blocked === "input") && <ContinueFlow datasetId={datasetId} />}
        </span>
      )}
    </>
  );
  const openGallery = (choice?: ProcessSelection) => {
    const focused =
      selectedPart && viewingFlow && (bigNode || openedSection || field)
        ? sections.find((s) => s.id === selectedPart)
        : undefined;
    const port = bigNode?.refName ?? field?.id;
    const selectedValue = focused && port && focused.gives?.[port] ? port : undefined;
    const view = historyView ? (visibleReport.current ?? reportView) : undefined;
    const reportContext =
      historyView || review
        ? {
            tab,
            comparison,
            evidence,
            latestOutput,
            report,
            assessment,
            reportView: view,
            result: review?.id,
            output: review?.output,
            against: review?.before,
            stepRef: review?.step,
            item: review?.item,
            channel: review?.channel,
            plane: review?.plane,
          }
        : {};
    visitFlowPage(
      {
        screen: "flow",
        datasetId,
        shown,
        gallery: true,
        reply: route.reply,
        logicPath: paths?.choices.length ? paths.selected : route.logicPath,
        priorLogicPath: route.priorLogicPath,
        process: focused
          ? {
              section: focused.id,
              inlet: choice?.section === focused.id ? choice.inlet : undefined,
              outlet: selectedValue ?? (choice?.section === focused.id ? choice.outlet : undefined),
            }
          : choice,
        imageId: review?.image ?? view?.image ?? looked,
        ...reportContext,
      },
      overviewTab && report ? { ...route, report, assessment, reportView: view } : undefined,
    );
  };
  const returnToReport = () => {
    const target = { ...route, results: true as const, gallery: undefined, original: undefined };
    if (origin?.results || origin?.result) leaveFlowPage(route, target);
    else goReplacing(target);
  };
  const inspectImage = (imageId: string | null, selection?: ProcessSelection) => {
    const sameStage =
      fromFlow &&
      (fromFlow.page?.preview?.section ?? fromFlow.process?.section) === selection?.section;
    const page = movedNumbers.length && sameStage ? fromFlow.page : undefined;
    go({
      screen: "flow",
      datasetId,
      shown,
      imageId,
      process: selection,
      reply: route.reply ?? fromFlow?.reply,
      page,
      logicPath: route.logicPath ?? fromFlow?.logicPath,
      priorLogicPath: route.priorLogicPath ?? fromFlow?.priorLogicPath,
    });
  };
  const inspectVisible = () => {
    const stages = whole ? inspections(whole) : [];
    if (galleryPage && !galleryRun) {
      inspectImage(looked, galleryInspection(stages, process)?.selection ?? process);
      return;
    }

    const view = tab === "overview" && !result ? (visibleReport.current ?? reportView) : undefined;
    const port = currentReport && view && resultSelection(stages, view.output, process);
    inspectImage(view?.image ?? looked, port || process);
  };
  const returnToFlow =
    historyView && !overviewTab && fromFlow ? () => leaveFlowPage(route, fromFlow) : undefined;
  const openReport = () => {
    if (origin && datasetPage(origin) === "results" && tab === "history")
      return leaveFlowPage(route, origin);
    visitFlowPage({
      screen: "flow",
      results: true,
      datasetId,
      shown,
      imageId: looked,
      process,
      ...(tab === "history"
        ? {
            report,
            assessment,
            reportView,
            comparison,
            evidence,
            latestOutput,
            tab: comparison ? "parameters" : "overview",
          }
        : {}),
    });
  };
  const openHistory = () => {
    if (origin && datasetPage(origin) === "history") return leaveFlowPage(route, origin);
    const target: FlowRoute = {
      screen: "flow",
      results: true,
      tab: "history",
      datasetId,
      shown,
      imageId: looked,
      process,
      report,
      assessment,
      reportView: overviewTab ? (visibleReport.current ?? reportView) : reportView,
      comparison,
      evidence,
      latestOutput,
    };
    if (historyView) followReport(target);
    else visitFlowPage(target);
  };
  const inDetail = belowShown || !!(bigNode && previewGraph);
  const rootTools = !range && !trial && !inDetail && !movedNumbers.length && shown !== null;
  const content = (
    <PinContext.Provider value={{ ...pins, canPick, allowImage: !historyView && !galleryPage }}>
      <AgentShell
        exampleKey={dataset.data?.example_key}
        displayWords={english?.words}
        focusFlow
        datasetId={datasetId}
        looking={{
          view: galleryPage
            ? "gallery"
            : historyView
              ? tab === "history"
                ? "history"
                : "report"
              : review
                ? "output"
                : "flow",
          ...(flowFocus ? { flow: flowFocus } : {}),
          ...(flowNames.length ? { flow_labels: flowNames } : {}),
          ...(talkImage
            ? {
                image_id: talkImage,
                image_name: inputs?.find((item) => item.image_id === talkImage)?.name,
              }
            : {}),
          ...(pins.boxes.length && talkImage
            ? { pointed: pins.boxes.map((xywh) => ({ xywh })) }
            : {}),
        }}
      >
        <div className="@container/flow-work relative flex min-h-dvh flex-col min-[650px]:h-dvh">
          {!review && !galleryPage && (
            <PointImage
              layer={
                layerName && pinSource && pinResult ? (
                  <OutcomeFrame
                    layer={{ run: run?.id, result: pinResult }}
                    image={pinSource}
                    name={layerName}
                    datasetId={datasetId}
                    palette={{}}
                    item={0}
                    samples={false}
                    overlay
                  />
                ) : undefined
              }
            />
          )}
          <GalleryHeader
            datasetId={datasetId}
            dataset={dataset.data}
            stage="production"
            plan={null}
            screen={datasetPage(route)}
            flowLocation={{ shown, imageId: looked, process }}
            onPlan={() =>
              visitPlan(
                overviewTab && report
                  ? {
                      ...route,
                      report,
                      assessment,
                      reportView: visibleReport.current ?? reportView,
                    }
                  : route,
              )
            }
            onHistory={openHistory}
            onResults={
              galleryPage && tab !== "history" && (galleryRun || comparison || tab !== "overview")
                ? returnToReport
                : (backToResults ?? openReport)
            }
            onFlow={returnToFlow ?? (galleryPage || overviewTab ? inspectVisible : undefined)}
            onGallery={() => openGallery(viewingFlow && looked ? (inspecting ?? process) : process)}
          />
          {galleryPage ? (
            <StageGallery
              key={galleryRun ?? flowKey}
              route={route}
              images={dataset.data?.images ?? []}
              graph={galleryRun ? null : (whole ?? null)}
              source={{ ...source, ...tried }}
              run={detail.previous ? run : (detail.data ?? run)}
              loading={
                dataset.loading ||
                (!galleryRun &&
                  (runs.loading || overview.loading || graph.loading || graph.previous))
              }
              error={dataset.error?.message ?? (!galleryRun ? graph.error?.message : undefined)}
              onFlow={inspectImage}
              onReturn={returnToReport}
            />
          ) : review ? (
            <FlowResults
              key={review.id}
              dataset={dataset.data ?? null}
              review={review}
              fromHistory={resultsPage}
              backLabel={
                outside
                  ? t(outside.screen === "library" ? "inspect.backLibrary" : "inspect.backPlan")
                  : reviewParent && returnLabel(reviewParent)
              }
              onHistory={(id) =>
                visitFlowPage({
                  screen: "flow",
                  datasetId,
                  shown,
                  imageId: looked,
                  results: true,
                  tab: id ? "overview" : "history",
                  report: id,
                })
              }
              datasetId={datasetId}
              images={dataset.data?.images ?? []}
              overview={overview.previous ? null : overview.data}
              initialStep={field && !partChosen ? (bigNode?.refName ?? field.id) : undefined}
              onVisit={(review) => show({ review }, true)}
              onClose={(image, source) =>
                outside
                  ? window.history.back()
                  : origin
                    ? leaveFlowPage(route, origin)
                    : show(
                        {
                          shown: resultsPage
                            ? undefined
                            : range || trial
                              ? chosen
                              : (source ?? chosen),
                          results: resultsPage,
                          imageId: image ?? looked,
                          finding: null,
                        },
                        true,
                      )
              }
              onCopy={(id) => {
                invalidate(datasetId);
                show({ shown: "draft", imageId: id, range: null, finding: null, trial: null });
              }}
              onAdopt={(revision) => {
                invalidate(datasetId);
                show({ shown: revision });
              }}
              onKeep={keep}
            />
          ) : historyView ? (
            <RunHistory
              context={studyView}
              onPlan={(ref) => visitPlan(route, ref)}
              current={run}
              loading={runs.loading || overview.loading}
              shown={shown}
              write={write}
              runs={runs.data?.runs ?? []}
              problem={problem}
              error={runs.error?.message ?? graph.error?.message ?? overview.error?.message}
              toolbar={
                <>
                  {versionPicker}
                  {shown === null && !overview.loading && <span>{t("runs.noFlow")}</span>}
                  {execution}
                  {!!movedNumbers.length && (
                    <span className="text-processing-ink">{t("out.unsaved")}</span>
                  )}
                </>
              }
              alerts={
                <>
                  {unreviewed && run && (
                    <button
                      type="button"
                      className="rounded-md border border-action bg-sheet px-2 py-1 text-small font-semibold text-action"
                      onClick={() =>
                        setReview({
                          id: unreviewed.id,
                          before: run.id,
                          image: imageId ?? undefined,
                        })
                      }
                    >
                      {t("out.reviewChange")}
                    </button>
                  )}
                </>
              }
              images={dataset.data?.images ?? []}
              imageId={imageId}
              comparison={comparison}
              evidence={evidence}
              latestOutput={latestOutput}
              tab={tab}
              options={options}
              report={report}
              assessment={assessment}
              defaultReport={defaultReport}
              visibleReport={trackReport}
              navigate={(next, id, selected, follow) =>
                (follow ? followReport : goReplacing)({
                  screen: "flow",
                  datasetId,
                  shown,
                  imageId,
                  results: true,
                  process,
                  tab: next,
                  report: id,
                  assessment: selected ?? (report === id ? assessment : undefined),
                  ...(report === id && (selected == null || selected === assessment)
                    ? { reportView, comparison, evidence, latestOutput }
                    : {}),
                })
              }
              pick={(id, selection, latest) =>
                (tab === "parameters" ? goReplacing : followReport)({
                  screen: "flow",
                  datasetId,
                  shown,
                  imageId: latest?.image ?? imageId,
                  latestOutput: latest?.output,
                  process,
                  results: true,
                  tab: "parameters",
                  report,
                  reportView,
                  assessment,
                  comparison: id || undefined,
                  evidence: selection,
                })
              }
              locate={(at, arg, id, selection) => {
                visitArgument(
                  {
                    screen: "flow",
                    datasetId,
                    shown,
                    imageId,
                    results: true,
                    tab: "parameters",
                    process,
                    report,
                    reportView,
                    assessment,
                    comparison: id ?? comparison,
                    evidence: selection ?? evidence,
                  },
                  at,
                  arg,
                  id,
                );
              }}
              open={(id, before, image, key) =>
                setReview({ id, before, image: image ?? looked ?? undefined, output: key })
              }
              back={
                origin && (
                  <FlowBack
                    label={returnLabel(origin)}
                    onClose={() => leaveFlowPage(route, origin)}
                  />
                )
              }
            />
          ) : navigation.unavailable ? (
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2">
              <FlowBack onClose={back} label={backToResults && t("report.back.parameters")} />
              <span role="alert" className="text-body">
                {navigation.unavailable}
              </span>
            </div>
          ) : (
            <>
              {rootTools && !backToResults && (
                <FlowToolbar
                  route={route}
                  mode={explain || sections.length ? (cards ? "compare" : mode) : undefined}
                  explain={explain}
                  onMode={(mode) => {
                    if (!focusedGroup) return navigate({ type: "mode", mode });
                    const point = inspecting ?? process;
                    visitFlowPage({
                      ...route,
                      page: mode === "view" ? { mode, selected: focusedGroup.id } : { mode },
                      process:
                        mode === "view"
                          ? undefined
                          : point?.section === focusedGroup.id
                            ? point
                            : { section: focusedGroup.id },
                      logicPath: showLogic ? logicGoal?.output : paths?.selected,
                    });
                  }}
                  version={
                    <>
                      {versionPicker}
                      {sections.length > 0 && (
                        <span className="text-small text-muted-foreground">
                          {t(projection ? "flow.byExplanation" : "flow.byAuthor")}
                        </span>
                      )}
                    </>
                  }
                  inUse={shown === overview.data?.in_use}
                  run={detail.previous ? null : detail.data}
                  checks={checkSource}
                  graph={whole}
                  availability={access}
                  layout={!cards && !showLogic && layout}
                />
              )}
              {rootTools && paths && !showLogic && (
                <LogicPicker
                  {...paths}
                  goals={whole?.logicGoals}
                  onChange={(value) => {
                    if (!whole) return;
                    const next = changeLogicPath(whole, paths, value, {
                      process: inspecting ?? process,
                      priorLogicPath: route.priorLogicPath,
                    });

                    if (value && next.process && next.process.section !== process?.section) {
                      next.process = { section: next.process.section, outlet: next.process.outlet };
                    }
                    goReplacing({ ...route, ...next, page: { mode } });
                  }}
                />
              )}
              {!inDetail && backToResults && (
                <div className="px-3 py-1.5">
                  <FlowBack onClose={backToResults} label={t("report.back.parameters")} />
                </div>
              )}
              {!historical && draft?.check && !draft.check.ok && shown === "draft" && (
                <p className="m-0 border-b border-line bg-surface px-5 py-1 text-small text-failed">
                  {t("flow.problems", { count: draft.check.problems.length })}:{" "}
                  {draft.check.problems.slice(0, 3).join(" / ")}
                </p>
              )}
              {pickedFinding && (
                <p className="m-0 flex flex-wrap items-baseline gap-x-2 border-b border-line bg-surface px-5 py-1 text-small">
                  <b>{t("flow.finding.title")}</b>
                  <span className="min-w-0">{pickedFinding.text}</span>
                  <span className="text-muted-foreground">
                    {t("flow.finding.where", {
                      image: lookedName ?? pickedFinding.image_id,
                      section:
                        sections.find((x) => x.id === pickedFinding.section_id)?.name ??
                        pickedFinding.section_id,
                      step: pickedFinding.step ?? "—",
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => openLoupe(pickedFinding.image_id, pickedFinding)}
                    className="text-action underline"
                  >
                    {t("flow.finding.loupe")}
                  </button>
                  <button
                    type="button"
                    onClick={() => show({ finding: null })}
                    className="text-action underline"
                  >
                    {t("flow.finding.clear")}
                  </button>
                </p>
              )}
              {!movedNumbers.length && before && look.data && !look.previous && (
                <p className="m-0 flex items-baseline gap-2 border-b border-line bg-surface px-5 py-1 text-small">
                  <span className="text-processing">
                    {changed.size
                      ? t("flow.changed", { count: changed.size })
                      : t("flow.changed.none")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBefore(null)}
                    className="text-action underline"
                  >
                    {t("flow.changed.clear")}
                  </button>
                </p>
              )}
              {problem && (
                <p
                  role="alert"
                  className="m-0 border-b border-line px-5 py-1 text-small text-failed"
                >
                  {problem}
                </p>
              )}
              {viewGraph?.earlier_conditions && !range && (
                <p className="m-0 border-b border-line bg-draft px-4 py-1 text-small">
                  {t("logic.earlier")}
                </p>
              )}
              {viewingFlow && !!english?.waiting && (
                <p
                  role="status"
                  className="m-0 border-b border-line px-4 py-1 text-small text-muted-foreground"
                >
                  {t(story.pending ? "logic.translating" : "logic.originalDescriptions", {
                    n: english.waiting,
                  })}
                </p>
              )}
              <Departures departs={viewGraph?.departs ?? []} />
              <div className="flex min-h-[250px] flex-1 @max-[650px]/flow-work:min-h-[400px] @max-[650px]/flow-work:flex-col">
                {!panelRight && panel}
                <div
                  ref={setPictureHost}
                  className="relative flex min-w-0 flex-1 flex-col @max-[650px]/flow-work:min-h-[365px]"
                >
                  {canPick && pictureHost && whole && drawn && (
                    <FlowPickLayer
                      pins={pins}
                      host={pictureHost}
                      graph={whole}
                      shown={belowShown && inside ? inside : drawn}
                    />
                  )}
                  <DiagramContext.Provider value={{ look: diagramLook, image: pinImage }}>
                    <PictureHost.Provider value={pictureHost}>
                      <div
                        inert={inDetail}
                        className={`relative min-h-0 flex-1 ${belowShown ? "hidden" : ""}`}
                      >
                        {overview.data && dataset.data && shown === null ? (
                          <FlowStart dataset={dataset.data} picked={looked} />
                        ) : showLogic && whole ? (
                          <LogicOverview
                            key={flowKey}
                            graph={whole}
                            view={projection}
                            pending={story.pending}
                            output={route.logicPath}
                            selection={selected}
                            datasetId={datasetId}
                            image={pinImage?.image_id === looked ? pinImage : undefined}
                            run={run?.id}
                            saved={savedExample.previous ? null : savedExample.data}
                            look={look.previous ? null : diagramLook}
                            picks={picks}
                            onChange={(logicPath, anchor) =>
                              goReplacing({
                                ...route,
                                process: undefined,
                                logicPath,
                                priorLogicPath: undefined,
                                page: {
                                  mode: "view",
                                  selected: anchor ? "logic:" + anchor : undefined,
                                },
                              })
                            }
                          />
                        ) : cards && outline ? (
                          <StageCompare
                            key={JSON.stringify([flowKey, route.reply?.line, paths?.selected])}
                            picks={picks}
                            pending={look.loading || look.previous}
                            current={inspecting}
                            versions={viewGraph?.function_versions}
                            onFunction={(version) =>
                              visitFlowPage({
                                ...route,
                                research: "functions",
                                functionVersion: version,
                              })
                            }
                            expanded={!!route.page?.expanded}
                            onExpand={() => navigate({ type: "expand" })}
                            onCollapse={back}
                            onChoose={(p) => {
                              goReplacing({
                                ...route,
                                logicPath: paths?.choices.length ? paths.selected : undefined,
                                process: p,
                              });
                            }}
                            onGallery={
                              (dataset.data?.images.length ?? 0) > 1 ? openGallery : undefined
                            }
                            graph={pathOutline ?? outline}
                            problemBar={problemBar}
                            checkSource={checkSource}
                            functions={activeGraph ?? undefined}
                            tallies={tallies}
                            linked={viewGraph?.linked}
                            onEnter={(part, ref, index) => {
                              if (!whole) return;
                              const g = sectionDetail(whole, part);
                              const producer = g.nodes.find(
                                (n) => n.kind === "step" && n.outputs.some((o) => o.name === ref),
                              );
                              if (producer) pressNode(part, g, producer.id, ref, index);
                              else pressSection(part);
                            }}
                            look={sameRead ? look.data : null}
                            selected={selected}
                            image={dataset.data?.images.find((i) => i.image_id === looked)}
                            onPart={pressSection}
                            onImage={(id) =>
                              goReplacing({
                                ...route,
                                imageId: id,
                                finding: undefined,
                                process: inspecting,
                                logicPath: paths?.selected,
                              })
                            }
                          />
                        ) : drawn ? (
                          <FlowCanvas
                            graph={drawn}
                            illuminated={allOpen ? branch : pathOutline}
                            selected={

                              selected && drawn.nodes.some((n) => n.id === selected)
                                ? selected
                                : openedSection
                                  ? `section:${openedSection.id}`
                                  : null
                            }
                            focus="all"
                            onSelect={(id) =>
                              id?.startsWith("section:")
                                ? pressSection(id.slice("section:".length))
                                : pressNode(null, drawn, id)
                            }
                            onStepMenu={stepMenu}
                            picture={flowFileUrl}
                            direction={direction}
                            stopped={stopped}
                            changed={changedShown}
                            starts={startsShown}
                            marks={marks}
                            center={center}

                            fitKey={mode}
                            framed={allOpen}
                            miniMap={!openedSection}
                          />
                        ) : (
                          <p className="p-8 text-body text-muted-foreground">
                            {graph.error?.message ??
                              overview.error?.message ??
                              dataset.error?.message ??
                              t("flow.loading")}
                          </p>
                        )}
                        {!cards && !showLogic && problemBar}
                        {looked && look.error && !showLogic && (
                          <p
                            role="alert"
                            className="absolute left-3 bottom-2 rounded bg-sheet px-3 py-1 text-small text-failed"
                            title={look.error.message}
                          >
                            {t("logic.previewError")}
                          </p>
                        )}
                        {looked && look.loading && !cards && !showLogic && (
                          <p className="absolute top-2 left-2 m-0 rounded-md bg-sheet px-2 py-1 text-small shadow-sm">
                            {t("flow.look.loading")}
                          </p>
                        )}
                      </div>
                      {trial !== null && trials.data ? (
                        <TrialBelow
                          trials={trials.data.trials}
                          onResults={(review) => show({ review })}
                          open={trial}
                          sections={sections}
                          onClose={closeComparison}
                        />
                      ) : range !== null ? (
                        <RangeBelow
                          datasetId={datasetId}
                          sweeps={sweepList}
                          pictures={rangePictures}
                          setPictures={setRangePictures}
                          back={gridReturn}
                          output={output}
                          onOutput={(k) => show({ rangeOutput: k }, true)}
                          onReview={(cell, before) => {
                            setGridReturn(cell);
                            setReview({
                              id: cell.run,
                              before,
                              image: cell.image,
                              output: cell.output,
                            });
                          }}
                          findings={findings.data?.findings ?? []}
                          images={dataset.data?.images ?? []}
                          open={range}
                          onOpen={(id, rangeOutput) => show({ range: id, rangeOutput }, true)}
                          onAdd={async (id, value) => {
                            await api<KeptSweep>(
                              `${base}/trials/${encodeURIComponent(id)}/values`,
                              {
                                body: { value },
                              },
                            );
                            invalidate(datasetId, "flow", "sweeps");
                            invalidate(datasetId, "flow", "study");
                            invalidate(datasetId, "flow", "trials");
                          }}
                          onClose={closeComparison}
                          imageId={looked}
                          onImage={(id) =>
                            goReplacing({ ...route, imageId: id, finding: undefined })
                          }
                        />
                      ) : (
                        inside &&
                        openedSection &&
                        openedSection.filled !== false && (
                          <SectionBelow
                            section={openedSection}
                            layout={layout}
                            covered={!!bigNode}
                            backLabel={backToResults && t("report.back.parameters")}
                            count={
                              inside.nodes.filter(
                                (n) => n.kind === "step" && n.edit?.state !== "removed",
                              ).length
                            }
                            onClose={back}
                          >
                            <FlowCanvas
                              key={openedSection.id}
                              graph={inside}
                              illuminated={
                                branch?.sections?.some((s) => s.id === openedSection.id)
                                  ? sectionDetail(branch, openedSection.id)
                                  : undefined
                              }
                              selected={selected}
                              focus="all"
                              onSelect={(id) => {

                                const other = id?.match(/^(?:from|to):section:(.+)$/)?.[1];
                                if (other) pressSection(other);
                                else if (id) pressNode(openedSection.id, inside, id);
                                else navigate({ type: "select", id: null });
                              }}
                              onStepMenu={stepMenu}
                              picture={flowFileUrl}
                              direction={direction}
                              stopped={stopped}
                              changed={changed}
                              starts={starts}
                              marks={detailMarks}
                              center={center}
                              miniMap={false}
                            />
                          </SectionBelow>
                        )
                      )}
                      {!trial && !range && bigNode && previewGraph && (
                        <StepPreview
                          focus={previewFocus}
                          initialPlane={bigNode.initialPlane}
                          base={base}
                          graph={previewGraph}
                          id={bigNode.id}
                          image={dataset.data?.images.find((i) => i.image_id === looked)}
                          final={bigNode.final}
                          setFinal={(final) => navigate({ type: "output", output: final })}
                          refName={bigNode.refName}
                          look={sameRead ? look.data : null}
                          before={writtenLook.previous ? null : writtenLook.data}
                          pending={look.previous || look.loading}
                          error={look.error?.message}
                          moved={movedNumbers.length > 0}
                          more={hasSide ? sideOpener : null}
                          onPick={(id, ref) => pressNode(bigNode.section, previewGraph, id, ref)}
                          backLabel={backToResults && t("report.back.parameters")}
                          onClose={back}
                        />
                      )}
                      { }
                      {menu && menuStep && (
                        <SwapMenu
                          step={menuStep}
                          at={menu.at}
                          onPick={(call) => void swap(menu.id, call)}
                          onClose={() => setMenu(null)}
                        />
                      )}
                    </PictureHost.Provider>
                  </DiagramContext.Provider>
                </div>
                {panelRight && panel}
              </div>
              {!showLogic &&
                !gridOpen &&
                (shown !== null || (dataset.data?.images.length ?? 0) > 1) && (
                  <ImageStrip
                    output={paths?.selected}
                    dataset={dataset.data}
                    run={detail.previous ? null : detail.data}
                    imageId={looked}
                    actions={
                      !range &&
                      !trial &&
                      !!movedNumbers.length && (
                        <div
                          className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-small"
                          data-preview-actions
                        >
                          <span className="text-processing-ink">{t("out.unsaved")}</span>
                          <button
                            type="button"
                            className="cursor-pointer text-action underline"
                            onClick={() => setMovedState({ of: "", values: {} })}
                          >
                            {t("out.undo")}
                          </button>
                          {execution}
                        </div>
                      )
                    }

                    onPick={(id) => {
                      const next = id === looked && run?.state !== "done" ? null : id;
                      goReplacing({ ...route, imageId: next, finding: undefined });
                    }}
                    trying={
                      movedNumbers.length &&
                      writtenLook.data &&
                      !writtenLook.previous &&
                      look.data &&
                      !look.previous &&
                      writtenLook.data.image_id === look.data.image_id
                        ? lookMoved(writtenLook.data, look.data)
                        : null
                    }
                  />
                )}
            </>
          )}
        </div>
      </AgentShell>
    </PinContext.Provider>
  );
  return (
    <StudyContext.Provider value={studyView}>
      <RunContext.Provider
        value={{ shown, write, images: dataset.data?.images ?? [], runs: runs.data?.runs ?? [] }}
      >
        {content}
      </RunContext.Provider>
    </StudyContext.Provider>
  );
}

function Departures({ departs }: { departs: FlowDeparture[] }) {
  const word = useExampleText();
  if (!departs.length) return null;
  return (
    <section
      aria-label={t("flow.departs.title", { count: departs.length })}
      className="border-b border-line bg-surface px-5 py-2 text-body"
    >
      <h2 className="m-0 text-body font-semibold text-processing-ink">
        {t("flow.departs.title", { count: departs.length })}
      </h2>
      <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
        {departs.map((d) => (
          <li key={d.from}>
            <span className="font-semibold">
              {d.words ? t("flow.departs.words", { words: word(d.words) }) : t("flow.departs.gone")}
            </span>{" "}
            {t("flow.departs.instead", { instead: word(d.instead) })}{" "}
            <span className="text-muted-foreground">
              {t("flow.departs.why", { why: word(d.why) })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function smallWords(value: Small | undefined): string {
  if (!value) return "";
  const parts: string[] = [];
  if (value.shape) parts.push(`${value.shape.join("×")} ${value.dtype ?? ""}`.trim());
  if (value.min !== undefined && value.min !== null && value.max !== undefined)
    parts.push(t("flow.value.range", { min: value.min, max: value.max ?? "" }));
  if (value.nonzero !== undefined) parts.push(t("flow.value.nonzero", { count: value.nonzero }));
  if (value.len !== undefined) parts.push(t("flow.value.len", { count: value.len }));
  if (value.value !== undefined) parts.push(JSON.stringify(value.value).slice(0, 80));
  if (value.type) parts.push(value.type);
  return parts.join(" · ");
}

function SectionBelow({
  section,
  layout,
  covered,
  backLabel,
  count,
  onClose,
  children,
}: {
  section: Section;
  layout: ReactNode;
  covered: boolean;
  backLabel?: string;
  count: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const word = useExampleText();
  return (
    <Below
      color={`hsl(${partHue(section.order)} 55% 50%)`}
      backLabel={backLabel}
      covered={covered}
      onClose={onClose}

      header={
        <>
          <b className="text-body">
            {stageNumber(section)}　{word(section.name)}
          </b>
          <span className="text-muted-foreground">{t("flow.detail.count", { count })}</span>
          <span className="ml-auto">{layout}</span>
        </>
      }
    >
      {children}
    </Below>
  );
}

export function givenWords(sections: Section[]): Record<string, string> {
  return Object.fromEntries(
    sections.flatMap((section) =>
      Object.entries(section.gives ?? {})
        .filter(([, value]) => value.does)
        .map(([ref, value]) => [ref, value.does!]),
    ),
  );
}

function withStatuses(graph: FlowGraph, tallies: SectionTally[] | undefined): FlowGraph {
  if (!tallies?.length) return graph;
  const by = new Map(tallies.map((s) => [s.id, s.counts]));
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.kind === "step" && node.role === "section" && by.has(node.part)
        ? { ...node, statuses: by.get(node.part) }
        : node,
    ),
  };
}

function StepSide({
  images,
  right,
  node,
  refusal,
  groups,
  moved,
  onClose,
  onSweep,
  onMove,
}: {

  right: boolean;
  images?: number;
  node: GraphNode;
  refusal?: string;
  groups: ArgGroup[];
  moved: Record<string, number>;
  onClose: () => void;

  onSweep?: (at: string, arg: string, values: number[]) => Promise<FlowSweep>;
  onMove: (at: string, arg: string, value: number | null) => void;
}) {
  const word = useExampleText();
  return (
    <aside
      className={`flex w-[clamp(208px,26cqw,320px)] shrink-0 flex-col gap-2 overflow-y-auto @max-[650px]/flow-work:order-last @max-[650px]/flow-work:max-h-56 @max-[650px]/flow-work:w-full @max-[650px]/flow-work:border-t border-line bg-sheet p-3 text-body ${right ? "@min-[650px]/flow-work:border-l" : "@min-[650px]/flow-work:border-r"}`}
    >
      <div className="flex items-baseline gap-2">
        <b className="min-w-0 flex-1 truncate text-heading">
          {node.id} {word(node.kind === "step" ? node.function : node.name)}
        </b>
        <button type="button" onClick={onClose} className="text-small text-action underline">
          {t("flow.side.close")}
        </button>
      </div>
      {node.kind === "step" && implementationOf(node) && (
        <div className="flex flex-wrap items-center gap-1 text-small">
          <SourceLabel kind={implementationOf(node)} />
          <code className="break-all">{node.call}</code>
        </div>
      )}
      {groups.length > 0 && (
        <ArgRows groups={groups} images={images} moved={moved} onMove={onMove} onSweep={onSweep} />
      )}
      {refusal != null && <Refusal text={refusal} />}
    </aside>
  );
}

function stripResult(outputs: Record<string, Record<string, unknown>> | null, output?: string) {
  if (output && !outputs?.[output]) return t("inspect.noSaved");
  const values = output && outputs ? [outputs[output]] : Object.values(outputs ?? {});
  const brief = values.flatMap(({ value }) =>
    typeof value === "number"
      ? [String(Number(value.toPrecision(5)))]
      : typeof value === "string" || typeof value === "boolean"
        ? [String(value)]
        : [],
  );
  if (brief.length) return brief.join(" · ");
  if (values.length === 1) {
    const row = values[0];
    if (
      row.mask &&
      typeof row.mask === "object" &&
      "foreground" in row.mask &&
      typeof row.mask.foreground === "number"
    )
      return t("logic.pixels", { n: row.mask.foreground.toLocaleString() });
    if (Array.isArray(row.shape) && row.shape.length) return row.shape.join(" × ");
    if (Array.isArray(row.value) && row.value.every((v) => typeof v === "number"))
      return t("chart.n", { n: row.value.length });
    const n = Array.isArray(row.value) ? row.value.length : row.len;
    if (typeof n === "number") return t("out.count", { n });
  }
  return "";
}

function ImageStrip({
  output,
  dataset,
  run,
  imageId,
  onPick,
  trying,
  actions,
}: {
  output?: string;
  dataset: Dataset | null;
  run: FlowRun | null;
  imageId: string | null;
  onPick: (id: string) => void;

  trying: ImageMoved | null;

  actions: ReactNode;
}) {
  const images = dataset?.images ?? [];
  const results = new Map((run?.results ?? []).map((r) => [r.image_id, r]));

  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [imageId]);
  const single = images.length === 1;

  if (single && run?.state === "done" && images[0].image_id === imageId) {
    const result = results.get(imageId);
    return (
      <div
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-surface px-4 py-1 text-small text-muted-foreground"
        data-single-image
      >
        <span className="truncate" title={images[0].name}>
          {images[0].name}
        </span>
        {trying ? (
          <Came came={trying} />
        ) : (
          !actions && (
            <span
              className={result?.refusal ? "truncate text-failed" : "truncate"}
              title={result?.refusal ?? undefined}
            >
              {!result
                ? t("flow.image.notRun")
                : result.refusal
                  ? t("flow.image.failed")
                  : stripResult(result.outputs, output) || t("flow.image.ok")}
            </span>
          )
        )}
        {actions}
      </div>
    );
  }
  return (
    <section
      className={
        "border-t border-line bg-surface px-5 py-2 max-[999px]:pr-16" +
        (single && !actions ? " flex items-center gap-3" : "")
      }
    >
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="m-0 text-small font-semibold">
          {t("flow.images", { count: images.length })}
        </h2>
        {actions}
      </div>
      <ul
        ref={list}
        className={"m-0 flex min-w-0 list-none gap-2 overflow-x-auto p-0" + (single ? "" : " pb-1")}
      >
        {images.map((image) => {
          const result = results.get(image.image_id);
          const state = !result ? "notRun" : result.refusal ? "failed" : "ok";
          const came = trying && image.image_id === imageId ? trying : null;
          return (
            <li key={image.image_id} className="flex shrink-0 flex-col gap-0.5">
              <button
                type="button"
                onClick={() => onPick(image.image_id)}
                aria-pressed={image.image_id === imageId}
                title={result?.refusal ?? image.name}
                className={`flex rounded-md border-2 bg-sheet p-1 text-left ${single ? "items-center gap-3 pr-3" : "w-28 flex-col items-stretch"} ${
                  image.image_id === imageId
                    ? "border-action"
                    : came?.state === "moved"
                      ? "border-processing"
                      : state === "failed"
                        ? "border-failed"
                        : "border-line"
                }`}
              >
                <img
                  src={thumbnailUrl(image.image_id, 160)}
                  alt=""
                  className={
                    single
                      ? "h-8 w-12 rounded-sm bg-table object-contain"
                      : "h-16 w-full rounded-sm bg-table object-contain"
                  }
                />
                <span className={single ? "max-w-60 truncate text-small" : "truncate text-tiny"}>
                  {image.name}
                </span>
                {came ? (
                  <Came came={came} />
                ) : (
                  <span
                    className={`truncate text-tiny tabular-nums ${state === "failed" ? "text-failed" : "text-muted-foreground"}`}
                  >
                    {state === "ok" && result
                      ? stripResult(result.outputs, output) || t("flow.image.ok")
                      : t(`flow.image.${state}`)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Came({ came }: { came: ImageMoved }) {
  const word = useExampleText();
  if (came.state === "same")
    return <span className="text-tiny text-muted-foreground">{t("flow.strip.same")}</span>;
  const lines = [
    ...(came.scalars ?? []).map((c) =>
      t("flow.strip.count", { name: word(outputShort(c.name)), before: c.before, after: c.after }),
    ),
    ...came.counts.map((c) =>
      t("flow.strip.count", { name: word(outputShort(c.name)), before: c.before, after: c.after }),
    ),
    ...(came.failed.before !== came.failed.after
      ? [t(came.failed.after ? "flow.strip.failedAfter" : "flow.strip.failedBefore")]
      : []),
    ...(came.only ? [t(`flow.strip.only.${came.only}`)] : []),
  ];
  return (
    <span
      title={lines.join("\n")}
      className="line-clamp-3 text-tiny font-semibold text-processing-ink tabular-nums"
    >
      {lines.map((line) => (
        <span key={line} className="block truncate">
          {line}
        </span>
      ))}
    </span>
  );
}

const NOTHING_MOVED: Record<string, number> = {};

function ProblemBar({
  inline,
  problems,
  at,
  open,
  onOpen,
  onNext,
  onGo,
  placed,
}: {
  inline: boolean;
  problems: FlowProblem[];
  at: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  onNext: () => void;
  onGo: (index: number) => void;
  placed: (problem: FlowProblem) => boolean;
}) {
  const red = problems.filter((p) => p.level === "red").length;
  return (
    <div
      className={`flex max-w-full flex-col gap-1 rounded-md border border-line bg-sheet text-small text-foreground ${inline ? "ml-auto max-h-[36dvh] px-2 py-1" : "absolute top-2 right-2 z-10 max-h-[60%] w-80 p-2 shadow-sm"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={red ? "text-failed" : problems.length ? "text-processing" : ""}>
          {problems.length
            ? t("flow.problems.count", {
                count: problems.length,
                red,
                yellow: problems.length - red,
              })
            : t("flow.problems.none")}
        </span>
        {problems.length > 0 && (
          <>
            <button type="button" onClick={onNext} className="text-action underline">
              {t("flow.problems.next")}
            </button>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => onOpen(!open)}
              className="ml-auto text-action underline"
            >
              {open ? t("flow.problems.hide") : t("flow.problems.show")}
            </button>
          </>
        )}
      </div>
      {open && (
        <ol className="m-0 flex list-none flex-col gap-1 overflow-y-auto p-0">
          {problems.map((problem, index) => (
            <li key={`${index}:${problem.text}`}>
              <button
                type="button"
                disabled={!placed(problem)}
                onClick={() => onGo(index)}
                className={`w-full rounded-sm px-1 py-0.5 text-left break-all ${index === at ? "bg-selected" : ""}`}
              >
                <span className={problem.level === "red" ? "text-failed" : "text-processing"}>
                  {problem.level === "red" ? "●" : "▲"}
                </span>{" "}
                {problem.node ?? t("flow.problems.general")}: {problem.text}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ContinueFlow({ datasetId }: { datasetId: string }) {
  const openTalk = useOpenTalk();
  const [draftText, setDraft] = useFlowDraft(datasetId);
  return (
    <button
      type="button"
      className="ml-2 text-action underline"
      onClick={() => {
        if (!draftText?.trim()) setDraft(t("flow.resumeDraft"));
        openTalk();
      }}
    >
      {t("flow.resume")}
    </button>
  );
}
