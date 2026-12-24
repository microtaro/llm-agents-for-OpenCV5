import { comparisonLabels, TrialComparison } from "./comparisonLabels";
import { useFlowDraft, useFlowChat } from "@/lib/chatDraft";
import { ZoomBox } from "@/components/ZoomBox";
import { useExampleText } from "@/i18n/exampleText";
import { ValuePicker } from "./ValuePicker";
import { OutputBoard, visualNames, smallReadings } from "./OutputBoard";
import { signedQuery } from "./SignedScale";
import { ChannelChoice, channelModel, colorQuery, componentName } from "./ChannelChoice";
import { OutputThumbnail, thumbnailScale } from "./OutputThumbnail";
import { ViewChoice } from "./DataView";
import {
  asMode,
  changedPlanes,
  comparePreviews,
  samePreviewAxes,
  samePlaneIndices,
  spatial,
  type ViewMode,
} from "./preview";
import type { Change } from "./VisualDelta";
import { ReviewMarkContext } from "./ReviewMark";
import { RunButton } from "./RunButton";
import { FlowBack, ownsFlowKeys } from "./FlowBack";
import { heldText } from "./flowRanges";
import { PointImage, MarkOutput, useChatPins } from "@/flow/FlowPins";
import { addedInput, tracePath, traceEntry } from "./trace";
import { TracePath } from "./TracePath";
import { visualChange } from "./VisualDelta";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  FileArchive,
  ArrowRight,
  ChevronDown,
  Check,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { api, flowPictureUrl } from "@/api/client";
import { StartFromFiles } from "@/screens/QuickStart";
import type { DatasetImage, DatasetSummary } from "@/api/types";
import { currentLang, t } from "@/i18n";
import { ReplayStatus, RunFlowView, useTrace } from "./RunFlowView";
import { ArrayPlane, useArrayPlane, useLivePlane, PlaneThumbnail } from "./ArrayPlane";
import { useApi, queryClient, invalidate } from "@/lib/useApi";
import { toast } from "sonner";
import { applyBox } from "@/lib/propose";
import { pressedLook } from "@/lib/pressed";
import type { FlowOverview, Shown } from "./flowData";
import { PythonExport } from "./PythonExport";
import { outputShort } from "./flowChanges";
import { useOpenTalk } from "@/screens/AgentShell";
import { ProgramDiff } from "./ProgramDiff";
import { lookValue } from "./LookValue";
import { Categories, ResultTable, sortPairs, type TableSort } from "./ResultTable";
import { ChangeProfile, comparisonUnit } from "./ChangeProfile";
import { OutcomeChart } from "./OutcomeChart";
import { RunChecks } from "./RunChecks";
import { AnswerChecks } from "./AnswerChecks";
import { OutcomeFrame, OutcomePicture, type Layer } from "./OutcomePicture";
import {
  checkedAnswers,
  requestMark,
  compareColumns,
  fitsMask,
  initialPair,
  resultFile,
  defaultTable,
  sourceOf,
  amount,
  colors,
  outputChoice,
  outputValueLabel,
  measurementLabel,
  pairImages,
  previous,
  runName,
  trialSummary,
  sameAxes,
  sameOutput,
  sampleStats,
  totals,
  type Outcome,
  type RunOption,
  type Saved,
  type Pair,
} from "./outcomes";

const button =
  "inline-flex cursor-pointer items-center justify-center gap-1 rounded-md border border-line bg-sheet px-2.5 py-1.5 text-small font-medium hover:border-action disabled:cursor-default disabled:opacity-50";
const choose = "min-w-0 max-w-full rounded-md border border-line bg-sheet px-2 py-1.5 text-body";
type Mode = "delta" | "pair" | "single" | "wipe";
type Filter = "all" | "changed" | "failed" | "samples" | "answers";

function traced(trace: ReturnType<typeof useTrace>, ref: string): Layer {
  const node = trace.data?.graph.nodes.find(
    (n) => n.kind === "step" && n.outputs.some((o) => o.name === ref),
  );
  const op = node?.kind === "step" ? node.call : "";
  const item = lookValue(trace.data, ref);
  return {
    step: {
      item,
      op,
      look: trace.data,
      value:
        trace.error?.message ??
        (trace.loading || trace.previous ? t("flow.loading") : (trace.data?.refusal ?? undefined)),
    },
  };
}

export interface Review {
  id: string;
  image?: string;
  output?: string;
  item?: number;
  channel?: number;
  plane?: number;
  step?: string;
  before?: string;
}

export function FlowResults({
  datasetId,
  dataset,
  images,
  review,
  fromHistory,
  backLabel,
  onHistory,
  overview,
  onClose,
  onCopy,
  onAdopt,
  onKeep,
  onVisit,
  initialStep,
}: {
  datasetId: string;
  dataset: DatasetSummary | null;
  images: DatasetImage[];
  review: Review;
  fromHistory?: boolean;
  backLabel?: string;
  onHistory?: (run?: string) => void;
  overview: FlowOverview | null;
  onClose: (image?: string, source?: Shown | null) => void;
  onCopy: (image: string) => void;
  onAdopt: (revision: number) => void;
  onKeep: (run: Outcome, source: Shown) => Promise<void>;
  onVisit: (value: Review) => void;
  initialStep?: string;
}) {
  const word = useExampleText();
  const [plane, setPlane] = useState<{ key: string; channel?: number }>();
  const [display, setDisplay] = useState<{ key?: string; mode?: ViewMode }>({});
  const base = "/v1/datasets/" + datasetId + "/flow";
  const openTalk = useOpenTalk();
  const chatId = useFlowChat(datasetId);
  const [draftText, setDraft] = useFlowDraft(datasetId);
  const options = useApi<{ runs: RunOption[] }>(base + "/outcomes");
  const runs = options.data?.runs ?? [];
  const id = review.id;
  const compare = review.before;
  const right = useApi<Outcome>(base + "/outcomes/" + id);
  const after = right.previous ? null : right.data;
  const actions = after?.availability?.actions;
  const source = after ? sourceOf(after, overview) : null;
  const beforeId = compare ?? (!fromHistory && after ? previous(runs, after) : "");
  const left = useApi<Outcome>(beforeId ? base + "/outcomes/" + beforeId : null);
  const before = left.previous ? null : left.data;
  const pairs = useMemo(() => pairImages(images, before, after), [images, before, after]);
  const [filter, setFilter] = useState<Filter>("all");
  const picked = review.image;
  const [openTools, setOpenTools] = useState<"runs" | "flow" | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const name = review.output;
  const [overlay, setOverlay] = useState(true);
  const [showSamples, setShowSamples] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trace = !!review.step;
  const [details, setDetails] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [table, setTable] = useState<boolean>();
  const list = useRef<HTMLDivElement>(null);
  const changed = pairs.filter((p) => p.changed),
    failed = pairs.filter((p) => p.failed),
    sampled = pairs.filter((p) => p.right?.samples?.length);
  const formats = pairs.filter((p) => p.representation && !p.changed).length;
  const [narrow, setNarrow] = useState<string>();
  const changesFor = (key: string) =>
    changed.filter((p) => !p.failed && !sameOutput(p.left?.outputs[key], p.right?.outputs[key]));
  const narrowed = narrow ? changesFor(narrow) : [];
  const checks = checkedAnswers(pairs, "right"),
    prior = checkedAnswers(pairs, "left");
  const [allExamples, setExamples] = useState(false);
  const checked = checks.issues.length && !allExamples ? checks.issues : checks.all;
  const groups = {
    all: pairs,
    answers: checked,
    changed: narrowed.length ? narrowed : changed,
    failed,
    samples: sampled,
  };
  const [sort, setSort] = useState<TableSort>();
  const keys = [
    ...new Set(
      [...(after?.results ?? []), ...(before?.results ?? [])].flatMap((r) =>
        Object.keys(r.outputs),
      ),
    ),
  ];
  const columns = compareColumns(before, after);
  const different = !!(columns.added.length || columns.removed.length);
  const compact = defaultTable(pairs, keys, !!before);
  const values = [...(after?.results ?? []), ...(before?.results ?? [])];
  const choice = outputChoice(values, keys);
  const visuals = visualNames(values, keys);
  const canBoard = !choice.overlay && keys.length > 1 && !!visuals.length;
  const overviewSelected = canBoard && (name === "" || (name === undefined && visuals.length > 1));
  const board = overviewSelected && !trace;
  const showTable = !board && !trace && (table ?? compact);
  const filtered = groups[filter].length ? groups[filter] : pairs;
  const visible = showTable && sort ? sortPairs(filtered, sort.key, sort.reverse) : filtered;
  const current = visible.find((p) => p.image.image_id === picked) ?? initialPair(visible);
  const index = visible.indexOf(current);
  const imageId = current?.image.image_id;
  const oldTrace = useTrace(base, imageId, before, trace);
  const newTrace = useTrace(base, imageId, after, trace);
  const selected =
    overviewSelected || (name === "" && choice.overlay)
      ? ""
      : name && keys.includes(name)
        ? name
        : choice.primary;
  const output = selected || undefined;
  const scale = useMemo(() => thumbnailScale(pairs, output), [pairs, output]);
  const nItems = output
    ? Math.max(
        current?.left?.outputs[output]?.items?.length ?? 0,
        current?.right?.outputs[output]?.items?.length ?? 0,
      )
    : 0;
  const item = (review.item ?? 0) < nItems ? (review.item ?? 0) : 0;
  const storedItem = nItems ? item : undefined;

  const nodes = useMemo(
    () => tracePath(oldTrace.data, newTrace.data),
    [oldTrace.data, newTrace.data],
  );
  const ready = !!newTrace.data && (!beforeId || !!oldTrace.data || oldTrace.error);
  const stepRef =
    review.step === "_"
      ? ready
        ? traceEntry(nodes, newTrace.data?.graph, output)
        : undefined
      : review.step;
  const step = nodes.find((n) => n.ref === stepRef);
  const input = addedInput(newTrace.data?.graph, step);
  const otherRef = step?.other ?? stepRef;

  const visit = (change: Partial<Review>) =>
    onVisit({
      ...review,
      before: beforeId,
      image: imageId,
      ...("output" in change || "step" in change || "before" in change || change.item !== undefined
        ? { channel: undefined, plane: undefined }
        : {}),
      ...change,
    });
  const setName = (key: string) => {
    visit({ output: key, item: undefined });
    setMode(null);
  };
  const visibleOutput = output ? current?.right?.outputs[output] : undefined;
  const currentFile = visibleOutput?.items ? visibleOutput.items[item] : visibleOutput;
  const priorOutput = output ? current?.left?.outputs[output] : undefined;
  const earlier = priorOutput?.items ? priorOutput.items[item] : priorOutput;
  const leftStep = trace
    ? input
      ? input.original
        ? ({ source: true } as Layer)
        : traced(newTrace, input.ref)
      : traced(oldTrace, otherRef ?? "")
    : undefined;
  const rightStep = trace ? traced(newTrace, stepRef ?? "") : undefined;

  const firstPreview = trace ? leftStep?.step?.item.preview : earlier?.preview;
  const lastPreview = trace ? rightStep?.step?.item.preview : currentFile?.preview;
  const stacked = lastPreview?.slice ? lastPreview : undefined;
  const mismatch = trace
    ? !!(
        firstPreview &&
        lastPreview &&
        (firstPreview.slice || lastPreview.slice) &&
        !samePreviewAxes(firstPreview, lastPreview)
      )
    : !!(earlier && currentFile && !sameAxes(earlier, currentFile));
  const byIndex = mismatch && samePlaneIndices(stacked, firstPreview);
  const changedSlices = changedPlanes(stacked, firstPreview);
  const selectedPlane =
    stacked?.slice &&
    (trace || output === review.output) &&
    review.plane !== undefined &&
    review.plane < stacked.slice.total
      ? review.plane
      : stacked
        ? (changedSlices[0] ?? 0)
        : undefined;
  const firstIndex = mismatch && !byIndex ? undefined : selectedPlane;
  const resultChannels = !trace && !currentFile?.preview && channelModel(earlier, currentFile);
  const storedChannel = resultChannels
    ? review.output === output &&
      review.channel !== undefined &&
      review.channel < resultChannels.count
      ? review.channel
      : resultChannels.count === 2
        ? 0
        : undefined
    : undefined;
  useEffect(() => {
    if (
      !after ||
      !imageId ||
      (trace && (!stepRef || (!ready && !newTrace.error))) ||
      options.loading ||
      (beforeId && !before)
    )
      return;
    if (
      imageId !== picked ||
      beforeId !== compare ||
      review.step !== stepRef ||
      selected !== review.output ||
      storedItem !== review.item ||
      storedChannel !== review.channel ||
      selectedPlane !== review.plane
    ) {
      onVisit({
        id,
        image: imageId,
        before: beforeId,
        step: stepRef,
        output: selected,
        item: storedItem,
        channel: storedChannel,
        plane: selectedPlane,
      });
    }
  }, [
    after,
    imageId,
    picked,
    id,
    beforeId,
    compare,
    trace,
    ready,
    newTrace.error,
    stepRef,
    review.step,
    selected,
    review.output,
    storedItem,
    storedChannel,
    selectedPlane,
    review.plane,
    review.channel,
    review.item,
    onVisit,
    before,
    options.loading,
  ]);
  useEffect(() => {
    list.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [imageId, filter]);
  const pick = (i: number) => {
    if (visible[i]) {
      visit({ image: visible[i].image.image_id, item: undefined });
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (
        !pins?.boxes.length &&
        !pins?.outputBoxes.length &&
        ownsFlowKeys(e) &&
        ["ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        pick(index + (e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });
  const issue = options.error ?? right.error ?? left.error;
  const pending = !after || (!!beforeId && !before) || options.loading;
  const compareAll = async () => {
    if (!actions?.compare_all || busy) return;
    const origin = location.hash;
    setBusy(true);
    setError("");
    try {
      const both = await api<{ before: string; after: string }>(base + actions.compare_all.path, {
        body: {},
      });
      invalidate(datasetId, "flow", "outcomes");
      invalidate(datasetId, "flow", "trials");
      if (location.hash === origin) onVisit({ ...review, id: both.after, before: both.before });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const select = async () => {
    if (!after || !source) return;
    setBusy(true);
    setError("");
    try {
      if (actions?.keep) await onKeep(after, source);
      else if (actions?.select && after.availability?.pending_selection) {
        try {
          await applyBox(after.availability.pending_selection, undefined, chatId);
          toast.success(
            after.revision ? t("out.selectedVersion", { n: after.revision }) : t("band.decided"),
          );
        } finally {
          await queryClient.invalidateQueries();
        }
      } else if (actions?.select) {
        const selected = await api<{ in_use: number }>(
          base + actions.select.path + (chatId ? "?chat=" + chatId : ""),
          {
            body: { in_use: after.availability!.in_use },
          },
        );
        toast.success(t("out.selectedVersion", { n: selected.in_use }));
        onAdopt(selected.in_use);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const canAdopt = after && !pending && source && (actions?.keep || actions?.select);
  const oldPlane = useArrayPlane(
    base,
    beforeId,
    current?.left,
    output,
    trace ? undefined : firstIndex,
  );
  const nextPlane = useArrayPlane(
    base,
    id,
    current?.right,
    output,
    trace ? undefined : selectedPlane,
  );
  const a = oldPlane.result,
    b = nextPlane.result;
  const priorPlane = useLivePlane(
    base,
    leftStep?.step?.look ?? null,
    leftStep?.step?.item ?? null,
    firstIndex,
  );
  const later = useLivePlane(
    base,
    rightStep?.step?.look ?? null,
    rightStep?.step?.item ?? null,
    selectedPlane,
  );
  const oldStep =
    leftStep?.step && priorPlane.item
      ? { ...leftStep, step: { ...leftStep.step, item: priorPlane.item } }
      : leftStep;
  const newStep =
    rightStep?.step && later.item
      ? { ...rightStep, step: { ...rightStep.step, item: later.item } }
      : rightStep;
  const planeError = oldPlane.error ?? nextPlane.error ?? priorPlane.error ?? later.error;
  const planeLoading = oldPlane.pending || nextPlane.pending || priorPlane.pending || later.pending;
  const scalarLine = (r?: typeof a) =>
    keys.map((k) => word(outputShort(k)) + " " + amount(r, k)).join("　");
  const scalarDiff =
    before && !board
      ? keys.filter((k) => {
          const first = a?.outputs[k],
            second = b?.outputs[k];
          return (
            !!first &&
            !!second &&
            !sameOutput(first, second) &&
            [first, second].every((v) => ["string", "number", "boolean"].includes(typeof v.value))
          );
        })
      : [];
  const palette = Object.fromEntries(
    keys.map((k, i) => [
      k,
      b?.outputs[k]?.color ?? a?.outputs[k]?.color ?? colors[i % colors.length],
    ]),
  );
  const showItem = (id: string) => {
    visit({ image: id, item: undefined });
  };
  const viewKey = [id, stepRef, output].join("|");
  const view = display.key === viewKey ? display.mode : undefined;
  const preview = trace
    ? newStep?.step?.item.preview
    : output
      ? b?.outputs[output]?.preview
      : undefined;
  const old = asMode(
    trace ? oldStep?.step?.item.preview : output ? a?.outputs[output]?.preview : undefined,
    view,
  );
  const now = asMode(preview, view);
  const file = currentFile;
  const model =
    (board && !trace) || preview
      ? undefined
      : channelModel(trace ? oldStep?.step?.item : earlier, trace ? newStep?.step?.item : file);
  const planeKey = [viewKey, before?.id, model?.space, model?.count].join("|");
  const channel = model
    ? trace
      ? plane?.key === planeKey
        ? plane.channel
        : model.count === 2
          ? 0
          : undefined
      : storedChannel
    : undefined;
  const [hiddenMark, setHiddenMark] = useState<string>();
  const pins = useChatPins();
  const priorMark =
    current &&
    !pins?.on &&
    !pins?.mode &&
    !trace &&
    !board &&
    !mismatch &&
    !(now && spatial(now.mode))
      ? requestMark(after?.request_mark, {
          run: id,
          against: before?.id,
          image: current.image.image_id,
          output,
          item,
          channel,
          plane: selectedPlane,
        })
      : undefined;
  const showMark = hiddenMark !== id;
  const change: Change | undefined = mismatch
    ? undefined
    : old && now && comparePreviews(now, old)
      ? { kind: "plot", old, now }
      : visualChange(
          base,
          before?.id,
          id,
          a,
          b,
          output,
          item,
          trace,
          !input &&
            oldStep?.step?.item.file &&
            newStep?.step?.item.file &&
            !oldStep.step.item.group &&
            !newStep.step.item.group
            ? stepRef
            : undefined,
          otherRef,
          channel,
          model?.space,
        );
  const canOverlay =
    !trace &&
    fitsMask(file, current?.image) &&
    (!before || !output || !a?.outputs[output] || fitsMask(a?.outputs[output], current?.image));
  const introduced = !trace && output && columns.added.includes(output);

  const aligned =
    !trace &&
    current &&
    b &&
    !b.refusal &&
    current.image.image_id === review.image &&
    (fitsMask(file, current.image) ||
      (file?.marks && (!file.frame || file.frame === "camera")) ||
      now?.grid ||
      (now && spatial(now.mode) && (!now.frame || now.frame === "camera")) ||
      (!output && choice.overlay));
  const shownMode =
    (mode === "delta" && !change ? null : mode) ??
    (introduced ? "single" : trace || (before && !compact) ? "pair" : "single");
  const rateUnit = before && !trace && !board ? comparisonUnit(pairs, output) : undefined;
  const compared = pairs.filter((p) => !p.failed && !p.missing);
  const subset = (run: Outcome | null, side: "left" | "right") =>
    run ? { ...run, results: compared.map((p) => p[side]!) } : null;
  const oldSet = subset(before, "left"),
    newSet = subset(after, "right");
  const sampleLabels = [
    ...new Set(checks.all.flatMap((p) => p.right?.answers?.map((a) => word(a.attribute)) ?? [])),
  ];
  const quantity = (set: Outcome | null) => {
    const used = set?.results.filter((r) => !r.refusal) ?? [];
    const label = totals(set, output);
    return output && used.length && used.every((r) => !!r.outputs[output]?.mask)
      ? t("out.totalPixels", { n: used.length, label })
      : label;
  };
  const samples = sampleStats(newSet);
  const oldSamples = sampleStats(oldSet);
  const mention = after?.mentions?.find((m) => m.kind === "plan") ?? after?.mentions?.[0];
  const adoptLabel = busy
    ? t("flow.running")
    : after?.moved?.length
      ? t(mention ? "out.justValues" : "out.keep")
      : after?.revision
        ? t("out.useVersion", { n: after.revision })
        : t(after?.availability?.pending_selection ? "out.approveVersion" : "out.adopt");
  const headline = runs.find((r) => r.id === id);
  const trial = trialSummary(after, before);
  const written = trialSummary(after);
  const summary = trial ?? word(headline?.reason ?? "");
  const trialComparison = !!after?.moved?.length && (!after.before || after.before === beforeId);
  const runLabel = (r: Outcome, role?: "report.reference" | "report.target") => {
    if (r.record_number == null) return runName(r);
    const label = [
      t("report.record", { n: r.record_number }),
      r.revision
        ? t("report.version", { n: r.revision })
        : r.write_id
          ? t("out.writeId", { n: r.write_id })
          : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (role && trialComparison)
      return t(role === "report.reference" ? "out.beforeTest" : "out.afterTest", { label });
    return role ? t(role, { label }) : label;
  };
  const labels = comparisonLabels(trialComparison);
  const title = t(beforeId ? "report.comparison" : "report.open");
  const resultView = (
    <section
      className="flex min-h-[560px] min-w-0 flex-1 flex-col overflow-y-auto bg-surface text-body"
      aria-label={title}
      data-outcomes
    >
      <PointImage
        layer={
          aligned && (
            <OutcomeFrame
              channel={channel}
              limit={scale.limit}
              layer={{ run: id, result: b }}
              image={current.image}
              name={output}
              samples={false}
              overlay
              {...{ datasetId, item, palette, view }}
            />
          )
        }
      />
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-sheet px-4 py-2">
        <FlowBack
          onClose={() => onClose(imageId, source)}
          onEscape={
            openTools ? () => setOpenTools(null) : details ? () => setDetails(false) : undefined
          }
          label={backLabel ?? t(after && !source ? "frozen.back" : "out.back")}
        />
        {!fromHistory && onHistory && (
          <button
            type="button"
            className={button}
            disabled={!after}
            onClick={() => onHistory(after?.trial ? undefined : after?.id)}
          >
            {t(after?.trial ? "report.tab.history" : "runs.screen")}
          </button>
        )}
        <h2 className="mr-2 text-heading font-semibold">{title}</h2>
        {after && (
          <span
            className="min-w-0 max-w-full truncate text-small text-muted-foreground"
            title={[before && runName(before), runName(after)].filter(Boolean).join(" → ")}
          >
            {before && <>{runLabel(before, "report.reference")} → </>}
            {runLabel(after, before ? "report.target" : undefined)}
            {after.availability?.selected && (
              <span className="ml-2 text-action">{t("out.inUse")}</span>
            )}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {after && !pending && current && overview && (
            <RunFlowView
              base={base}
              before={before}
              after={after}
              image={current.image}
              onCopy={() => onCopy(current.image.image_id)}
              onImage={(id) => {
                setFilter("all");
                visit({ image: id, item: undefined });
              }}
              onInspect={(run, ref) => {
                if (run === before) onVisit({ id: run.id, before: "", image: imageId, step: ref });
                else {
                  visit({ step: ref });
                  setMode("pair");
                }
              }}
            />
          )}
          {canAdopt &&
            (actions?.keep ? (
              <RunButton
                kind="keep"
                images={images}
                shown={source}
                write={after?.write_id}
                target={
                  after?.moved?.length ? heldText(after.moved) : after ? runName(after) : undefined
                }
                type="button"
                className={button + " ml-auto text-action"}
                disabled={busy}
                onStart={() => void select()}
              >
                <Check size={14} />
                {adoptLabel}
              </RunButton>
            ) : (
              <button
                type="button"
                className={button + " ml-auto text-action"}
                disabled={busy}
                onClick={() => void select()}
              >
                <Check size={14} />
                {adoptLabel}
              </button>
            ))}
          {(["runs", "flow"] as const).map((key) => (
            <button
              type="button"
              key={key}
              className={button}
              data-outcome-tools={key}
              aria-expanded={openTools === key}
              onClick={() => setOpenTools(openTools === key ? null : key)}
            >
              {t(key === "runs" ? "out.chooseRuns" : "out.runTools")}
              <ChevronDown size={14} className={openTools === key ? "rotate-180" : ""} />
            </button>
          ))}
        </div>
        <div
          className={
            openTools === "runs"
              ? "flex w-full flex-wrap items-center gap-2 border-t border-line pt-2"
              : "hidden"
          }
        >
          <select
            aria-label={trialComparison ? labels.before : t("out.baseline")}
            title={before ? runName(before) : t("out.original")}
            className={choose + " min-[720px]:max-w-60"}
            value={beforeId}
            onChange={(e) => {
              visit({ before: e.target.value, output: selected, item: undefined });
              setFilter("all");
              setNarrow(undefined);
              setMode(null);
            }}
          >
            <option value="">{t("out.original")}</option>
            {beforeId && !runs.some((r) => r.id === beforeId) && (
              <option value={beforeId}>
                {before?.moved?.length || before?.way ? runName(before) : t("out.before")}
              </option>
            )}
            {runs
              .filter((r) => r.id !== id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {runName(r)}
                </option>
              ))}
          </select>
          <ArrowRight size={16} className="text-muted-foreground" />
          <select
            aria-label={trialComparison ? labels.after : t("out.subject")}
            title={after ? runName(after) : undefined}
            className={choose + " min-[720px]:max-w-72"}
            value={id}
            onChange={(e) =>
              onVisit({
                id: e.target.value,
                image: imageId,
                output: selected,
                before: beforeId !== e.target.value ? beforeId : "",
              })
            }
          >
            {after && !headline && <option value={id}>{runName(after)}</option>}
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {runName(r)}
              </option>
            ))}
          </select>
        </div>
        <div
          className={
            openTools === "flow"
              ? "flex w-full flex-wrap items-center gap-2 border-t border-line pt-2"
              : "hidden"
          }
        >
          {after &&
            !pending &&
            actions?.compare_all &&
            (!beforeId || beforeId === after.before) && (
              <RunButton
                kind="compare"
                images={images}
                shown={source}
                write={after?.write_id}
                target={
                  after?.moved?.length ? heldText(after.moved) : after ? runName(after) : undefined
                }
                type="button"
                data-compare-all
                className={button + " text-action"}
                disabled={busy}
                onStart={() => void compareAll()}
              >
                {busy ? t("flow.running") : t("way.all", { n: after.availability!.total })}
              </RunButton>
            )}
          {!trace && current && !pending && (
            <button
              type="button"
              className={button}
              onClick={() => {
                visit({ step: initialStep ?? "_" });
                setMode("pair");
                setOpenTools(null);
              }}
            >
              {t("out.trace")}
            </button>
          )}
          {after && before && (
            <ProgramDiff
              base={base}
              before={before.id}
              after={after.id}
              onPick={(ref) => {
                visit({ step: ref });
                setMode("pair");
              }}
            />
          )}
          {after && dataset && !pending && actions?.repeat && (
            <>
              <button type="button" className={button} onClick={() => setRepeat(true)}>
                {t("repeat.title")}
              </button>
              {repeat && (
                <StartFromFiles
                  initial={[]}
                  source={{
                    dataset,
                    path: base + actions.repeat.path,
                    caption: [runName(after), after.moved?.length ? written : ""]
                      .filter(Boolean)
                      .join(" · "),
                    fixed: after.fixed_inputs,
                    planFallback: after.plan_fallback,
                  }}
                  onClose={() => setRepeat(false)}
                />
              )}
            </>
          )}
          {after && !pending && actions?.python && (
            <PythonExport
              base={base}
              fromRun
              path={actions.python.path}
              refs={after.fixed_inputs}
              trial={!!after.moved?.length}
            />
          )}
        </div>
      </header>
      {(issue || error) && (
        <p role="alert" className="p-3 text-failed">
          {error || issue?.message}
        </p>
      )}
      {pending && !issue && <p className="p-4">{t("flow.loading")}</p>}
      {!issue && !pending && current && (
        <>
          {mention && (
            <div className="flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-line bg-draft px-4 py-1.5 text-small">
              <b>{t(mention.kind === "plan" ? "out.linkedPlan" : "out.linkedLogic")}</b>
              <span className={openTools ? "" : "max-[719px]:hidden"}>{t("out.updateNote")}</span>
              <button
                className="text-action underline"
                type="button"
                onClick={() => {
                  if (!draftText?.trim()) setDraft(t("out.askAlignment") + "\n" + written);
                  openTalk();
                }}
              >
                {t("out.discuss")}
              </button>
              <span className="w-full break-words text-muted-foreground min-[720px]:block max-[719px]:hidden">
                {word(mention.text)}
              </span>
              <details className="w-full text-muted-foreground min-[720px]:hidden">
                <summary className="cursor-pointer">{t("out.condDetail")}</summary>
                <span>{word(mention.text)}</span>
              </details>
            </div>
          )}
          {summary && (trial || openTools === "flow") && (
            <div
              data-trial-summary={trial}
              className="shrink-0 border-b border-line px-4 py-1.5 text-small text-muted-foreground"
            >
              {canAdopt && written && written !== summary && (
                <span
                  className="float-right ml-3 text-small text-processing-ink"
                  data-trial-written
                >
                  {t("trend.fromWritten", { values: written })}
                </span>
              )}
              {summary.length > 82 ? (
                <details>
                  <summary className="cursor-pointer truncate text-action">
                    {t("out.reason")}　{summary}
                  </summary>
                  <p className="mt-1 leading-relaxed">{summary}</p>
                </details>
              ) : (
                <>
                  {!trial && <b>{t("out.reason")}　</b>}
                  {summary}
                </>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 pb-1 max-[719px]:gap-x-1.5 max-[719px]:pt-1">
            <div className="mr-auto flex max-w-full flex-wrap items-center gap-x-3">
              {trace ? (
                <span className="min-w-0 truncate font-medium" data-trace-title>
                  {t("out.step")}　{stepRef} {word(step?.names[0] ?? step?.fn ?? "")}
                  {step?.section && (
                    <span className="ml-2 text-small text-muted-foreground">
                      {word(step.section)}
                    </span>
                  )}
                </span>
              ) : (
                <>
                  <span className="font-medium">
                    {board
                      ? t("board.title", { n: keys.length })
                      : output
                        ? word(outputShort(output))
                        : t("out.detected")}
                  </span>
                  {!board && file?.frame && file.frame !== "camera" && !file.preview && (
                    <span
                      className="text-small text-muted-foreground"
                      title={t("out.localHint") + " · " + file.frame}
                      data-output-frame={file.frame}
                    >
                      {t("out.localImage")}
                    </span>
                  )}
                  {compared.length !== pairs.length && (
                    <span className="text-small text-processing-ink">
                      {t(compared.length ? "out.partial" : "out.noData", { n: compared.length })}
                    </span>
                  )}
                  {rateUnit && output && before && (
                    <ChangeProfile
                      channel={channel}
                      plane={selectedPlane}
                      key={JSON.stringify([before.id, id, output, channel, selectedPlane])}
                      base={base}
                      run={id}
                      before={before.id}
                      output={output}
                      pairs={pairs}
                      unit={rateUnit}
                      current={current.image.image_id}
                      onPick={(image) => {
                        setFilter("all");
                        visit({ image, item: undefined });
                      }}
                    />
                  )}
                  {!board &&
                    (!rateUnit ||
                      (output &&
                        compared.every(
                          (p) => p.right?.outputs[output]?.mask && p.left?.outputs[output]?.mask,
                        ))) &&
                    !!compared.length && (
                      <strong className="text-lg tabular-nums max-[719px]:text-body">
                        {before && (
                          <span className="font-normal text-muted-foreground">
                            {quantity(oldSet)} →{" "}
                          </span>
                        )}
                        {quantity(newSet)}
                      </strong>
                    )}
                  {!!newSet && (
                    <Categories
                      results={newSet.results}
                      baseline={oldSet?.results}
                      keys={keys}
                      onSelect={setName}
                    />
                  )}
                  {!!formats && (
                    <span className="text-small text-muted-foreground">
                      {t("out.representation", { n: formats })}
                    </span>
                  )}
                  {!board && !rateUnit && (
                    <OutcomeChart
                      pairs={pairs}
                      output={output}
                      current={current.image.image_id}
                      onPick={(id) => {
                        setFilter("all");
                        visit({ image: id, item: undefined });
                      }}
                      comparing={!!before}
                    />
                  )}
                </>
              )}
            </div>
            {after?.notices?.length ? (
              <RunChecks
                source={{
                  dataset: datasetId,
                  images,
                  notices: after.notices,
                  onResult: (image) => {
                    setFilter("all");
                    visit({ image, item: undefined });
                  },
                }}
              />
            ) : null}
            {columns.added.map((name) => (
              <span
                key={name}
                title={t("out.explainShared")}
                className="rounded bg-selected px-2 py-1 text-small text-action"
              >
                {t("out.newColumn", { name: word(outputShort(name)) })}
              </span>
            ))}
            {columns.removed.map((name) => (
              <span
                key={name}
                title={t("out.explainShared")}
                className="rounded bg-draft px-2 py-1 text-small"
              >
                {t("out.removedColumn", { name: word(outputShort(name)) })}
              </span>
            ))}
            {(["all", "changed", "failed", "samples"] as const).map((key) => {
              const n = key === "changed" ? changed.length : groups[key].length;
              if (
                (pairs.length <= 1 && (key === "all" || key === "changed") && filter === "all") ||
                (key === "all" &&
                  !before &&
                  !failed.length &&
                  !sampled.length &&
                  !checks.stats.total) ||
                (key === "changed" && !before) ||
                (key === "samples" && !n) ||
                (key === "failed" && !n)
              )
                return null;
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={filter === key}
                  disabled={!n}
                  onClick={() => {
                    setFilter(filter === key ? "all" : key);
                    setShowSamples(key === "samples" && filter !== "samples");
                  }}
                  className={`rounded-md border px-3 py-1.5 text-small tabular-nums ${pressedLook(filter === key)}`}
                  title={key === "samples" ? t("out.overlapHint") : undefined}
                >
                  {trace && key === "changed" && !different ? (
                    t("trace.changedResults", { n })
                  ) : key === "changed" && different ? (
                    t(columns.shared.length ? "out.sharedChanges" : "out.noShared", { n })
                  ) : key === "failed" && failed.every((p) => p.right && !p.right.refusal) ? (
                    t("out.nonComparable", { n })
                  ) : key === "samples" && oldSamples.total > 0 ? (
                    <>
                      {t("out.samples", oldSamples)} → {t("out.samples", samples)}
                    </>
                  ) : (
                    t(`out.${key === "failed" ? "failures" : key}`, { n, ...samples })
                  )}
                </button>
              );
            })}
            {checks.stats.total > 0 && (
              <button
                type="button"
                aria-pressed={filter === "answers"}
                title={t("out.valueCheck")}
                onClick={() => {
                  setFilter(filter === "answers" ? "all" : "answers");
                  setExamples(false);
                  setShowSamples(false);
                }}
                className={`rounded-md border px-2.5 py-1.5 text-small tabular-nums ${pressedLook(filter === "answers")} ${checks.issues.length ? "text-failed" : ""}`}
              >
                {!!prior.stats.total && (
                  <span className="text-muted-foreground">
                    {prior.stats.same}/{prior.stats.total} →{" "}
                  </span>
                )}
                {sampleLabels.length === 1 ? sampleLabels[0] + " · " : ""}
                {t("out.answers", checks.stats)}
              </button>
            )}
            {filter === "changed" && keys.length > 1 && !!changed.length && (
              <select
                aria-label={t("out.byValues")}
                className={choose}
                value={narrowed.length ? narrow : ""}
                onChange={(e) => setNarrow(e.target.value || undefined)}
              >
                <option value="">{t("out.allChanges")}</option>
                {columns.shared.map((key) => {
                  const n = changesFor(key).length;
                  return (
                    <option key={key} value={key} disabled={!n}>
                      {t("out.outputChanges", { name: word(outputShort(key)), n })}
                    </option>
                  );
                })}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1 px-4 py-2">
            {stacked && selectedPlane != null && (
              <ArrayPlane
                preview={stacked}
                index={selectedPlane}
                onSelect={(plane) => visit({ plane })}
              />
            )}
            {changedSlices.length > 0 &&
              selectedPlane != null &&
              !changedSlices.includes(selectedPlane) && (
                <button
                  type="button"
                  className="text-action underline"
                  onClick={() => visit({ plane: changedSlices[0] })}
                >
                  {t("planes.changed", { n: changedSlices[0] + 1 })}
                </button>
              )}
            {mismatch && (
              <span className="text-processing-ink">
                {t(
                  byIndex
                    ? "planes.byIndex"
                    : stacked && firstPreview?.slice
                      ? "planes.mismatch"
                      : "out.axesDiffer",
                )}
              </span>
            )}
            {!trace &&
              !planeLoading &&
              !planeError &&
              output &&
              !board &&
              review.output === output &&
              current.image.image_id === review.image && (
                <ValuePicker
                  preview={preview}
                  output={output}
                  old={mismatch ? undefined : a?.outputs[output]?.preview}
                />
              )}
            {!trace &&
              output &&
              file?.sha256 &&
              file.shape &&
              file.shape.length >= 2 &&
              Math.min(...file.shape.slice(0, 2)) >= 4 &&
              !file.marks &&
              !file.preview &&
              !fitsMask(file, current.image) &&
              current.image.image_id === review.image && (
                <MarkOutput
                  frame={{
                    name:
                      word(output) +
                      (nItems ? " #" + (item + 1) : "") +
                      (channel == null
                        ? ""
                        : " · " + componentName(file.color_space, channel, file.planes)),
                    signedLimit: file.signed ? scale.limit : undefined,
                    space: file.color_space,
                    channel,
                    height: file.shape[0],
                    width: file.shape[1],
                    src:
                      resultFile(datasetId, id, current.image.image_id, output, item, "preview") +
                      colorQuery(file.color_space, channel) +
                      signedQuery(file.signed ? scale.limit : undefined),
                  }}
                />
              )}
            {visible.length > 1 && (
              <>
                <button
                  className={button}
                  type="button"
                  aria-label={t("out.prev")}
                  disabled={!index}
                  onClick={() => pick(index - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className={button}
                  type="button"
                  aria-label={t("out.next")}
                  disabled={index >= visible.length - 1}
                  onClick={() => pick(index + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            <b className="mx-1 max-w-56 truncate" title={current.image.name}>
              {current.image.name}
            </b>
            <span className="mr-auto text-small text-muted-foreground tabular-nums">
              {visible.length > 1 && (
                <>
                  {index + 1} / {visible.length}
                </>
              )}
            </span>
            {filter === "answers" &&
              checks.issues.length > 0 &&
              checks.issues.length !== checks.all.length && (
                <button className={button} type="button" onClick={() => setExamples(!allExamples)}>
                  {allExamples
                    ? t("out.diffOnly", { n: checks.issues.length })
                    : t("out.allChecked", { n: checks.all.length })}
                </button>
              )}
            {!trace &&
              scalarDiff.map((k) => (
                <span
                  key={k}
                  className="mx-1 inline-flex items-baseline gap-2 rounded-md bg-selected px-2.5 py-1 text-body tabular-nums"
                >
                  <span>{word(outputShort(k))}</span>
                  <span className="max-w-26 truncate text-muted-foreground">{amount(a, k)}</span>→
                  <b className="max-w-26 truncate text-action">{amount(b, k)}</b>
                </span>
              ))}
            {!trace && canBoard && (
              <button
                type="button"
                className={button + " " + pressedLook(board)}
                aria-pressed={board}
                onClick={() => {
                  setTable(false);
                  setName(board ? (choice.primary ?? keys[0]) : "");
                }}
              >
                {t("board.all")}
              </button>
            )}
            {!trace && keys.length > 0 && (
              <button
                type="button"
                className={button + " " + pressedLook(showTable)}
                aria-pressed={showTable}
                onClick={() => {
                  if (board) setName(choice.primary ?? keys[0]);
                  setTable(!showTable);
                }}
              >
                {showTable ? t("out.fullScreen") : t("out.table")}
              </button>
            )}
            {trace && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  visit({ step: undefined });
                  setMode(null);
                }}
              >
                {t("out.final")}
              </button>
            )}
            {trace && (
              <select
                className={choose + " max-w-60"}
                value={stepRef ?? ""}
                aria-label={t("out.trace")}
                onChange={(e) => visit({ step: e.target.value })}
              >
                {stepRef && !nodes.some((n) => n.ref === stepRef) && (
                  <option value={stepRef}>
                    {stepRef} · {t("out.noStep")}
                  </option>
                )}
                {nodes.map((s) => (
                  <option key={s.ref} value={s.ref}>
                    {s.ref} {s.fn}
                  </option>
                ))}
              </select>
            )}
            {!trace && nItems > 1 && (
              <select
                className={choose}
                value={item}
                aria-label={t("out.picture")}
                onChange={(e) => visit({ item: Number(e.target.value) })}
              >
                {Array.from({ length: nItems }, (_, i) => (
                  <option key={i} value={i}>
                    {i + 1}/{nItems}
                  </option>
                ))}
              </select>
            )}
            {model && (
              <ChannelChoice
                model={model}
                value={channel}
                onSelect={(channel) =>
                  trace ? setPlane({ key: planeKey, channel }) : visit({ channel })
                }
              />
            )}
            {priorMark && (
              <button
                type="button"
                data-review-toggle
                aria-pressed={showMark}
                className={button + " " + pressedLook(showMark)}
                onClick={() => setHiddenMark(showMark ? id : undefined)}
              >
                {t("mark.previous")}
              </button>
            )}
            <ViewChoice
              preview={preview}
              mode={view}
              choose={(mode) => setDisplay({ key: viewKey, mode })}
            />
            {!board && (
              <select
                className={choose}
                aria-label={t("out.display")}
                value={shownMode}
                onChange={(e) => setMode(e.target.value as Mode)}
              >
                {(["pair", "wipe", "delta", "single"] as const).map((m) =>
                  m === "delta" && !change ? null : (
                    <option key={m} value={m}>
                      {t(`out.${m}`)}
                    </option>
                  ),
                )}
              </select>
            )}
          </div>
          {filter === "answers" && !trace && (
            <AnswerChecks before={a} after={b} compared={!!before} />
          )}
          {trace && before && ready && (
            <TracePath rows={nodes} step={stepRef} onVisit={(ref) => visit({ step: ref })} />
          )}
          {board ? (
            <OutputBoard
              small={smallReadings(values, keys)}
              datasetId={datasetId}
              pair={current}
              run={id}
              previous={before?.id}
              keys={keys}
              palette={palette}
              onOpen={(key) => {
                setTable(false);
                setName(key);
              }}
            />
          ) : (
            <div
              className={
                showTable
                  ? "grid min-h-60 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(18rem,1fr)] gap-3 px-4 max-[740px]:min-h-[490px] max-[740px]:grid-cols-1 max-[740px]:grid-rows-[minmax(210px,32vh)_minmax(270px,38vh)]"
                  : "flex min-h-52 flex-1 flex-col px-4"
              }
            >
              {planeError ? (
                <div role="alert" className="p-4 text-failed">
                  {planeError}
                </div>
              ) : planeLoading ? (
                <div className="p-4">{t("flow.loading")}</div>
              ) : (
                <ReviewMarkContext.Provider value={showMark ? priorMark : undefined}>
                  <OutcomePicture
                    channel={channel}
                    fieldLimit={scale.limit}
                    fieldInfo={!trace && output ? after?.value_specs?.[output]?.info : undefined}
                    key={[shownMode, stepRef, output, item, view, selectedPlane].join("|")}
                    {...{ datasetId, item, palette, change, view, old, now }}
                    overlay={canOverlay && overlay}
                    image={current.image}
                    mode={shownMode}
                    samples={showSamples && !trace}
                    name={trace ? undefined : output}
                    left={!before ? { source: true } : (oldStep ?? { result: a, run: before.id })}
                    right={newStep ?? { result: b, run: id }}
                    labels={
                      input
                        ? [
                            t("trace.enter") +
                              "  " +
                              (input.original ? t("out.original") : input.ref),
                            t("trace.exit") + "  " + stepRef + " " + newStep?.step?.op,
                          ]
                        : choice.scalar && !trace
                          ? [before ? scalarLine(a) : t("out.original"), scalarLine(b)]
                          : [
                              !before
                                ? t("out.original")
                                : labels.before +
                                  "  " +
                                  (trace
                                    ? (otherRef ?? "") + " " + oldStep?.step?.op
                                    : amount(a, output)),
                              (introduced
                                ? t("chart.added", { name: word(outputShort(output)) })
                                : before
                                  ? labels.after
                                  : t(trace ? "out.step" : "out.final")) +
                                "  " +
                                (trace
                                  ? (stepRef ?? "") + " " + newStep?.step?.op
                                  : amount(b, output)),
                            ]
                    }
                  />
                </ReviewMarkContext.Provider>
              )}
              {showTable && (
                <ResultTable
                  sort={sort}
                  setSort={setSort}
                  rows={visible}
                  keys={keys}
                  added={columns.added}
                  current={current.image.image_id}
                  comparing={!!before}
                  onPick={showItem}
                />
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2">
            {filter === "samples" && !!samples.total && (
              <div className="w-full text-small text-muted-foreground">
                {!!oldSamples.total && (
                  <b>
                    {t("out.samples", oldSamples)} → {t("out.samples", samples)}　
                  </b>
                )}
                {!!b?.unpaired && <b>{t("out.unpaired", { n: b.unpaired })}　</b>}
                {t("out.overlapHint")}
              </div>
            )}
            {trace ? (
              <>
                {before && <ReplayStatus look={oldTrace.data} side={labels.before} />}
                <ReplayStatus look={newTrace.data} side={before ? labels.after : undefined} />
                <span className="text-small text-muted-foreground">
                  {t(input ? "trace.inputHint" : before ? "out.traceHint" : "trace.singleHint")}
                </span>
              </>
            ) : (
              <>
                {keys.length > 1 && choice.overlay && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => setName("")}
                    aria-pressed={!output}
                  >
                    {t("out.allOutputs")}
                  </button>
                )}
                {!board &&
                  keys.map((key) => {
                    const old = a?.outputs[key],
                      now = b?.outputs[key];
                    const ci = Object.keys(b?.outputs ?? {}).indexOf(key);
                    const leftReading = measurementLabel(old, before?.value_specs?.[key]?.info);
                    const rightReading = measurementLabel(now, after?.value_specs?.[key]?.info);
                    return (
                      <button
                        type="button"
                        title={word(key)}
                        key={key}
                        className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-small tabular-nums ${pressedLook(output === key)}`}
                        aria-pressed={output === key}
                        onClick={() => {
                          setName(key === output && choice.overlay && keys.length > 1 ? "" : key);
                        }}
                      >
                        {ci >= 0 && now?.objects !== undefined && (
                          <span
                            className="size-2.5 shrink-0 rounded-sm border border-black/20"
                            style={{ background: palette[key] }}
                          />
                        )}
                        <span className="max-w-48 truncate">{word(outputShort(key))}</span>
                        <b
                          className={
                            rightReading || leftReading ? "text-left break-words" : "truncate"
                          }
                        >
                          {before && !columns.added.includes(key) && (
                            <>{leftReading ?? outputValueLabel(old)} → </>
                          )}
                          {rightReading ?? outputValueLabel(now)}
                        </b>
                        {before &&
                          !sameOutput(old, now) &&
                          outputValueLabel(old) === outputValueLabel(now) && (
                            <span>{t("out.diff")}</span>
                          )}
                      </button>
                    );
                  })}
                {canOverlay && (
                  <label className="inline-flex items-center gap-1 text-small">
                    <input
                      type="checkbox"
                      checked={overlay}
                      onChange={(e) => setOverlay(e.target.checked)}
                    />
                    <span className="size-2 rounded-full bg-[#ff504d]" />
                    {t("out.onOriginal")}
                  </label>
                )}
                {output && file?.ext && file.sha256 && (
                  <a
                    className="text-small text-action underline"
                    download={
                      current.image.name.replace(/\.[^.]+$/, "") +
                      "_" +
                      word(output) +
                      (nItems ? "_" + (item + 1) : "") +
                      "." +
                      file.ext
                    }
                    href={resultFile(datasetId, id, current.image.image_id, output, item)}
                  >
                    {t("out.downloadOne", { ext: file.ext.toUpperCase() })}
                  </a>
                )}
                {!!b?.samples?.length && (
                  <label className="flex items-center gap-1 text-small">
                    <input
                      type="checkbox"
                      checked={showSamples}
                      onChange={(e) => setShowSamples(e.target.checked)}
                    />
                    {t("out.showSamples")}
                  </label>
                )}
                {actions?.results && (
                  <a
                    className="ml-auto inline-flex items-center gap-1 text-small text-action underline"
                    title={t("out.saveInfo")}
                    download
                    href={
                      base +
                      actions.results.path +
                      "?lang=" +
                      currentLang() +
                      (before ? "&against=" + encodeURIComponent(before.id) : "")
                    }
                  >
                    <FileArchive size={14} />
                    {t("out.saveAll")}
                  </a>
                )}
                <button
                  type="button"
                  className="ml-2 text-small text-action underline"
                  aria-expanded={details}
                  onClick={() => setDetails(!details)}
                >
                  {t(details ? "out.closeDetails" : "out.details")}
                </button>
              </>
            )}
          </div>
          {details && !trace && (after?.plan_fallback || before?.plan_fallback) && (
            <p className="mx-4 mb-1 text-small text-muted-foreground">{t("out.planFallback")}</p>
          )}
          {details && !trace && (
            <div
              className="mx-4 mb-2 grid max-h-40 shrink-0 gap-2 overflow-auto rounded-md border border-line bg-sheet p-2 text-small"
              style={{ gridTemplateColumns: before ? "1fr 1fr" : "1fr" }}
            >
              {(before ? [a, b] : [b]).map((r, i) => (
                <div className="min-w-0" key={i}>
                  {keys
                    .filter((k) => !output || output === k)
                    .map((k) => (
                      <Raw
                        key={k}
                        name={k}
                        value={r?.outputs[k]}
                        datasetId={datasetId}
                        source={before && i === 0 ? before : after}
                      />
                    ))}
                </div>
              ))}
            </div>
          )}
          {!showTable && visible.length > 1 && (
            <div
              ref={list}
              className="flex shrink-0 gap-2 overflow-x-auto border-t border-line bg-sheet px-4 pt-2 pb-1"
            >
              {visible.map((row, i) => (
                <Tile
                  key={row.image.image_id}
                  pair={row}
                  output={trace ? undefined : output}
                  channel={trace ? undefined : channel}
                  plane={selectedPlane}
                  run={id}
                  base={base}
                  {...{ scale, datasetId }}
                  selected={i === index}
                  board={board || trace}
                  comparing={!!before}
                  onClick={() => pick(i)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
  return <TrialComparison value={trialComparison}>{resultView}</TrialComparison>;
}
function Raw({
  name,
  value,
  datasetId,
  source,
}: {
  name: string;
  value?: Saved;
  datasetId: string;
  source?: Outcome | null;
}) {
  const word = useExampleText();
  const spec = source?.value_specs?.[name];
  return (
    <div>
      <strong>{word(name)}</strong>{" "}
      {value?.sha256 && value.ext === "json" && (
        <a
          className="text-action underline"
          href={flowPictureUrl(datasetId, { sha256: value.sha256, ext: value.ext })}
          download={word(name) + ".json"}
        >
          JSON
        </a>
      )}
      {value && source?.type_source && (
        <div className="break-words text-muted-foreground" data-type-source={source.type_source}>
          {t(`out.type.${spec ? source.type_source : "unknown"}`)}
          {spec && (
            <>
              {" "}
              · {spec.ref} · {currentLang() === "ja" && spec.meaning ? spec.meaning : spec.info}
            </>
          )}
        </div>
      )}
      {value?.notes?.map((note) => (
        <div key={note} className="text-processing-ink">
          {note}
        </div>
      ))}
      <pre className="m-0 font-mono text-tiny break-all whitespace-pre-wrap">
        {!value
          ? "—"
          : JSON.stringify(
              value.value ?? value.value_head ?? value,
              (k, v) => {
                if (k === "geometry_key") return undefined;
                if (k !== "attributes" || !v || typeof v !== "object" || Array.isArray(v)) return v;
                const entries = Object.entries(v);
                const labels = Object.fromEntries(
                  entries.map(([name, value]) => [word(name), value]),
                );
                return Object.keys(labels).length === entries.length ? labels : v;
              },
              1,
            )}
      </pre>
    </div>
  );
}
function Tile({
  pair,
  channel,
  base,
  run,
  plane,
  output,
  selected,
  comparing,
  onClick,
  scale,
  datasetId,
  board,
}: {
  board: boolean;
  base: string;
  run: string;
  plane?: number;
  channel?: number;
  scale: ReturnType<typeof thumbnailScale>;
  datasetId: string;
  pair: Pair;
  output?: string;
  selected: boolean;
  comparing: boolean;
  onClick: () => void;
}) {
  const { image, left, right, changed, failed, missing } = pair;
  const otherOnly =
    changed && !!output && sameOutput(left?.outputs[output], right?.outputs[output]);
  const first = amount(left, output),
    second = amount(right, output);
  const label = board ? "" : comparing && first !== second ? first + " → " + second : second;
  return (
    <button
      type="button"
      title={label ? image.name + " · " + label : image.name}
      onClick={onClick}
      aria-pressed={selected}
      className={`flex w-28 shrink-0 flex-col gap-0.5 rounded-lg border-2 p-1 text-left text-tiny ${selected ? "border-action bg-selected" : "border-line bg-sheet"}`}
    >
      <div className="relative h-14 w-full overflow-hidden rounded bg-[#192233]">
        <ZoomBox
          key={JSON.stringify([image.image_id, output, channel, plane])}
          className="size-full"
        >
          {plane && output && right?.outputs[output]?.preview?.slice ? (
            <PlaneThumbnail {...{ base, run, output, pair, plane, scale }} />
          ) : (
            <OutputThumbnail
              {...{ image, scale, datasetId, channel }}
              saved={output ? right?.outputs[output] : undefined}
            />
          )}
        </ZoomBox>
        {(changed || failed || missing) && (
          <span
            className={`absolute top-0 right-0 rounded px-1.5 font-semibold text-white ${failed ? "bg-failed" : missing || otherOnly ? "bg-slate-600" : "bg-action"}`}
          >
            {t(
              failed
                ? right && !right.refusal
                  ? "out.failedBefore"
                  : "out.failed"
                : missing
                  ? "out.missing"
                  : otherOnly
                    ? "out.otherChanged"
                    : channel !== undefined || plane !== undefined
                      ? "out.channelGroup"
                      : "out.diff",
            )}
          </span>
        )}
      </div>
      <span className="w-full truncate">{image.name}</span>
      {!board && <span className="w-full truncate font-semibold tabular-nums">{label}</span>}
    </button>
  );
}
