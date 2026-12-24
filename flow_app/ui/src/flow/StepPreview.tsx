import { TrialComparison } from "./comparisonLabels";
import { SignedScale, sharedLimit } from "./SignedScale";
import { trialImpact } from "./trialImpact";
import { ViewChoice } from "./DataView";
import { ArrayPlane, useLivePlane } from "./ArrayPlane";
import { ChannelChoice, channelModel } from "./ChannelChoice";
import { asMode, changedPlanes, samePlaneIndices, samePreviewAxes, type ViewMode } from "./preview";
import { useImperativeHandle, useState, type ReactNode, type Ref } from "react";
import type { DatasetImage } from "@/api/types";
import { t } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import { stageNumber } from "./inspection";
import { outputLabel } from "./outputRoles";
import { BigPicture } from "./BigPicture";
import { ZoomBox } from "@/components/ZoomBox";
import { shownPictures, visualRef, type FlowGraph } from "./flowGraph";
import { LookValue, flowFileUrl, lookValue, resultRefs } from "./LookValue";
import type { FlowLook } from "./flowData";

export function views(graph: FlowGraph, look: FlowLook | null) {
  const visible = new Map(shownPictures(graph).map((p) => [p.id, p]));
  return graph.nodes.flatMap((n) => {
    const file = visible.get(n.id);
    if (n.kind !== "step") {
      const ref =
        visualRef(n) ??
        (n.kind === "result" ? resultRefs(look).find((r) => r.name === n.name)?.ref : "");
      return file
        ? [{ ...file, ref: ref ?? "" }]
        : ref
          ? [{ id: n.id, ref, label: n.name, file: "" }]
          : [];
    }
    if (n.role === "section" || n.role === "outline") return [];
    return n.outputs.flatMap((o) => {
      const value = lookValue(look, o.name);
      if (!(file && o.file) && (!value.available || value.file)) return [];
      return [{ id: n.id, ref: o.name, label: o.name + " " + n.call, file: o.file ?? "" }];
    });
  });
}

export type PreviewFocus = { output?: string; plane?: number; channel?: number };

export function StepPreview({
  focus,
  initialPlane,
  base,
  graph,
  id,
  refName,
  image,
  more,
  backLabel,
  onPick,
  onClose,
  look,
  before,
  pending,
  error,
  moved,
  final,
  setFinal,
}: {
  focus?: Ref<PreviewFocus>;
  initialPlane?: number;
  base: string;
  graph: FlowGraph;
  id: string;
  refName?: string;
  image?: DatasetImage;
  more?: ReactNode;
  backLabel?: string;
  final?: string;
  setFinal: (name: string) => void;
  onPick: (id: string, ref: string) => void;
  onClose: () => void;
  look: FlowLook | null;
  before: FlowLook | null;
  pending: boolean;
  error?: string;
  moved: boolean;
}) {
  const [view, setView] = useState<{ ref?: string; mode?: ViewMode }>({});
  const [split, setSplit] = useState(true);
  const list = views(graph, look);
  const word = useExampleText();
  const i = list.findIndex((p) => p.id === id && (!refName || p.ref === refName));
  const step = list[i];
  const node = graph.nodes.find((n) => n.id === id);
  const section = node?.kind === "step" && graph.sections?.find((s) => s.id === node.part);
  const ref = step?.ref || refName || (node?.kind === "step" ? node.outputs[0]?.name : "");
  const label = word(step?.label ?? (node?.kind === "step" ? ref + " " + node.call : id));
  const available = resultRefs(look ?? before);
  const target = available.find((o) => o.name === final);
  const display = target?.ref || ref;
  const raw = display ? lookValue(look, display) : null;
  const prior = before && display ? lookValue(before, display) : null;
  const mode = view.ref === display ? view.mode : undefined;
  const pair = split && moved && !!prior;
  const stack = raw?.preview?.slice?.key ? raw.preview : undefined;
  const changed = moved ? changedPlanes(stack, prior?.preview) : [];
  const model =
    raw?.file && !raw.preview && !raw.group
      ? channelModel(pair ? (prior ?? undefined) : undefined, raw)
      : undefined;
  const key = JSON.stringify([display, stack?.shape, stack?.components, model]);
  const [selected, setSelected] = useState<{ key: string; index?: number } | undefined>(() =>
    initialPlane != null ? { key, index: initialPlane } : undefined,
  );
  const custom = selected?.key === key ? selected.index : undefined;
  const plane = stack?.slice
    ? custom != null && custom < stack.slice.total
      ? custom
      : (changed[0] ?? 0)
    : undefined;
  const channel = model ? (custom ?? (model.count === 2 ? 0 : undefined)) : undefined;

  const output = target?.name ?? available.find((o) => o.ref === display)?.name;
  useImperativeHandle(focus, () => (output ? { output, plane, channel } : {}), [
    output,
    plane,
    channel,
  ]);
  const mismatch = !!(
    pair &&
    (stack || prior?.preview?.slice) &&
    (!stack || !prior?.preview || !samePreviewAxes(stack, prior.preview))
  );
  const byIndex = mismatch && samePlaneIndices(stack, prior?.preview);
  const shown = useLivePlane(base, look, raw, plane);
  const previous = useLivePlane(
    base,
    before,
    prior,
    pair && (!mismatch || byIndex) ? plane : undefined,
  );
  const current = shown.item;
  const written = previous.item;
  const planeError = shown.error ?? previous.error;
  const loading = shown.pending || previous.pending;
  const choose = (idx: number) => {
    const p = list[idx];
    onPick(p.id, p.ref);
  };
  const impact = moved && !pending && !error ? trialImpact(before, look) : undefined;
  const limit = sharedLimit([current?.signed, written?.signed]);
  const controls = (
    <>
      {limit && <SignedScale compact limit={limit} />}
      {available.length > 0 && (
        <select
          value={target?.name ?? ""}
          aria-label={t("logic.show")}
          onChange={(e) => setFinal(e.target.value)}
          className="min-w-0 max-w-56 rounded-md border border-line bg-sheet px-2 py-1"
        >
          <option value="">{t("logic.here")}</option>
          {available.map((o) => {
            const output = outputLabel(graph.outputRoles, o.name, word(o.name));
            return (
              <option key={o.name} value={o.name}>
                {output.role ? t(`logic.role.${output.role}`) : t("report.output")} · {output.name}
              </option>
            );
          })}
        </select>
      )}
      {model && (
        <ChannelChoice
          model={model}
          value={channel}
          onSelect={(index) => setSelected({ key, index })}
        />
      )}
      {stack && plane !== undefined && (
        <ArrayPlane
          preview={stack}
          index={plane}
          onSelect={(index) => setSelected({ key, index })}
        />
      )}
      {changed.length > 0 && !changed.includes(plane ?? 0) && (
        <button
          type="button"
          className="text-action underline"
          onClick={() => setSelected(undefined)}
        >
          {t("planes.changed", { n: changed[0] + 1 })}
        </button>
      )}
      {mismatch && (
        <span className="text-processing-ink">
          {t(byIndex ? "planes.byIndex" : "planes.mismatch")}
        </span>
      )}
      <ViewChoice
        preview={raw?.preview}
        mode={mode}
        choose={(mode) => setView({ ref: display, mode })}
      />
      {moved && (
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={split}
            onChange={(e) => setSplit(e.target.checked)}
            className="accent-action"
          />
          {t("logic.split")}
        </label>
      )}
      {more}
      {impact && (
        <span className="flex w-full min-w-0 items-center gap-1.5 overflow-x-auto whitespace-nowrap text-small tabular-nums">
          <span className="font-medium">{impact.length ? t("tune.impact") : t("tune.same")}</span>
          {impact.map(({ key, value }) => (
            <button
              key={key}
              type="button"
              data-impact={key}
              aria-pressed={key === target?.name}
              onClick={() => setFinal(target?.name === key ? "" : key)}
              className="inline-flex max-w-72 shrink-0 items-center gap-2 rounded-md border border-action/40 px-2 py-0.5 text-action hover:border-action aria-pressed:bg-selected"
            >
              <span className="truncate">{word(key)}</span>
              {value && <b className="truncate">{value}</b>}
            </button>
          ))}
        </span>
      )}
    </>
  );
  const stepView = (
    <BigPicture
      src={step?.file ? flowFileUrl(step.file, 2048) : undefined}
      label={label}
      title={
        <>
          {section && (
            <span className="mr-2 text-muted-foreground" title={word(section.name)}>
              {t("inspect.stage")} {stageNumber(section)}
            </span>
          )}
          <b title={label}>{label}</b>
        </>
      }
      leftRight={
        i < 0 || list.length < 2
          ? undefined
          : {
              name: t("flow.big.step"),
              at: `${i + 1}/${list.length}`,
              prev: i > 0 ? () => choose(i - 1) : undefined,
              next: i < list.length - 1 ? () => choose(i + 1) : undefined,
            }
      }
      more={controls}
      backLabel={backLabel}
      onClose={onClose}
    >
      {planeError || loading ? (
        <div role="status" className="grid size-full place-content-center bg-slate-900 text-white">
          {planeError ?? t("flow.loading")}
        </div>
      ) : image && current ? (
        <div className="relative flex size-full gap-0.5 bg-slate-600">
          {pair && written && (!mismatch || byIndex) && (
            <ZoomBox
              label={t("flow.testBefore") + " · " + label}
              onOpen={onClose}
              className="min-w-0 flex-1"
            >
              <LookValue
                channel={channel}
                limit={limit}
                mode={mode}
                other={mismatch ? undefined : asMode(current.preview, mode)}
                look={before}
                item={written}
                image={image}
                large
                tag={t("flow.testBefore")}
              />
            </ZoomBox>
          )}
          <ZoomBox label={label} onOpen={onClose} className="min-w-0 flex-1">
            <LookValue
              channel={channel}
              limit={limit}
              mode={mode}
              other={pair && !mismatch ? asMode(written?.preview, mode) : undefined}
              look={look}
              item={current}
              image={image}
              large
              tag={pair ? t("flow.testAfter") : target && word(target.name)}
              missing={error || look?.refusal || (pending ? "…" : t("out.noStep"))}
            />
          </ZoomBox>
          {pending && (
            <span className="absolute right-2 top-2 rounded bg-slate-950/80 px-3 py-1 text-small text-white">
              {t("flow.look.loading")}
            </span>
          )}
        </div>
      ) : undefined}
    </BigPicture>
  );
  return <TrialComparison value={!!pair}>{stepView}</TrialComparison>;
}
