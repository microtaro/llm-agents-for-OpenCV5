import { useDraftPart } from "@/lib/chatDraft";
import type { LookingAt } from "@/lib/talk";
import { useExampleText } from "@/i18n/exampleText";
import { LatestRegion } from "./RegionValues";
import { indexCaption, type ArrayPin } from "./arrayPart";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  Scan,
  BoxSelect,
  X,
  Paperclip,
  Image as ImageIcon,
  ChartNoAxesCombined,
  Grid2X2,
} from "lucide-react";
import { toast } from "sonner";
import type { DatasetImage } from "@/api/types";
import { thumbnailUrl } from "@/api/client";
import { t } from "@/i18n";
import { useOpenTalk, useCloseTalk } from "@/screens/AgentShell";
import { PointCanvas } from "@/screens/PointCanvas";
import { editRegions, emptyRegions, type Regions, type RegionEdit } from "@/lib/pointEdits";
import type { FlowGraph } from "./flowGraph";
import {
  collectTargets,
  flagTargets,
  toRegion,
  type PickedTarget,
  type PickRect,
} from "./pickFlow";

type Mode = "flow" | "image" | "output" | "values" | null;
type OutputImage = {
  signedLimit?: number;
  space?: string;
  channel?: number;
  name: string;
  src: string;
  width: number;
  height: number;
};
type PinImage = Pick<DatasetImage, "image_id" | "width" | "height" | "name">;
type OutputTool =
  | { frame: OutputImage; values?: never }
  | { values: "signal" | "grid"; frame?: never };
export function usePins(
  chat: number | null,
  key: string,
  image: PinImage | undefined,
  outputKey?: string,
  imageKey = image?.image_id,
) {
  const [studyNote, saveStudy] = useState<{
    key: string;
    point: NonNullable<NonNullable<LookingAt["flow"]>["study"]>;
    title: string;
    detail: string;
  }>();
  const study = studyNote?.key === key ? studyNote : undefined;
  const attachStudy = (note: Omit<NonNullable<typeof studyNote>, "key">) =>
    saveStudy({ key, ...note });
  useEffect(() => {
    if (studyNote && studyNote.key !== key) {
      saveStudy(undefined);
      toast.info(t("pin.clearNotice"));
    }
  }, [studyNote, key]);
  const [tool, offerOutput] = useState<OutputTool & { scope: string }>();
  const [mode, setMode] = useState<Mode>(null);
  const [drawn, setDrawn] = useState<{ key: string; items: PickedTarget[] }>({ key, items: [] });
  const [selectedImage, setSelectedImage] = useDraftPart<
    { id?: string; regions: Regions } | undefined
  >(chat, "image", undefined);
  const marked = selectedImage ?? { regions: emptyRegions };
  const setMarked = (change: typeof marked | ((old: typeof marked) => typeof marked)) =>
    setSelectedImage((old) => {
      const next = typeof change === "function" ? change(old ?? { regions: emptyRegions }) : change;
      return next.regions.items.length || next.id !== undefined ? next : undefined;
    });
  const [output, setOutput] = useDraftPart<
    { scope: string; frame: OutputImage; regions: Regions } | undefined
  >(chat, "output", undefined);
  const scope = JSON.stringify([key, image?.image_id, outputKey]);
  const offered = tool?.scope === scope ? tool : undefined;
  useEffect(() => {
    if (mode === "values" && !offered?.values) setMode(null);
  }, [mode, offered]);
  const [numbers, setNumbers] = useState<{ scope: string; pin: ArrayPin }>();
  const array = numbers?.scope === scope ? numbers.pin : undefined;
  const setArray = (pin?: ArrayPin) => setNumbers(pin ? { scope, pin } : undefined);
  useEffect(() => {
    if (numbers && numbers.scope !== scope) {
      setNumbers(undefined);
      toast.info(t("cells.reset"));
    }
  }, [numbers, scope]);
  const outputImage = output?.scope === scope ? output.frame : undefined;
  const outputRegions = output?.scope === scope ? output.regions : emptyRegions;
  const outputBoxes = outputRegions.items;
  const openOutput = (frame: OutputImage) => {
    setOutput({ scope, frame, regions: outputRegions });
    setMode("output");
  };
  const editOutput = (action: RegionEdit) =>
    setOutput((old) =>
      old?.scope === scope ? { ...old, regions: editRegions(old.regions, action) } : old,
    );
  useEffect(() => {
    if (output && output.scope !== scope)
      setMode((current) => (current === "output" ? null : current));
  }, [output, scope]);
  const targets = key === drawn.key ? drawn.items : [];
  const imageScope = imageKey == null ? undefined : JSON.stringify([key, imageKey]);
  const regions = image && marked.id === imageScope ? marked.regions : emptyRegions;
  const boxes = regions.items;
  const setTargets = (items: PickedTarget[]) => setDrawn({ key, items });
  const editImage = (action: RegionEdit) =>
    setMarked((old) => ({
      id: imageScope,
      regions: editRegions(old.id === imageScope ? old.regions : emptyRegions, action),
    }));
  useEffect(() => {
    if (drawn.key !== key) {
      if (drawn.items.length) toast.info(t("pin.clearNotice"));
      setDrawn({ key, items: [] });
      setMode(null);
    }
  }, [drawn, key]);
  useEffect(() => {
    if (marked.id != null && marked.id !== imageScope) setMode(null);
  }, [marked.id, imageScope]);

  const clear = () => {
    saveStudy((now) => (now === studyNote ? undefined : now));
    setDrawn((now) => (now === drawn ? { key, items: [] } : now));
    setMarked((now) =>
      now.regions.items === marked.regions.items ? { regions: emptyRegions } : now,
    );
    setOutput((now) => (now?.regions.items === output?.regions.items ? undefined : now));
    setNumbers((now) => (now === numbers ? undefined : now));
    setMode(null);
  };
  const on = Boolean(study || array || boxes.length || targets.length || outputBoxes.length);
  const detach = (kind: "image" | "output" | "values") => {
    if (kind === "image") setMarked({ regions: emptyRegions });
    if (kind === "output") setOutput(undefined);
    if (kind === "values") setNumbers(undefined);
    setMode((current) => (current === kind ? null : current));
  };
  return {
    chat,
    key,
    study,
    attachStudy,
    array,
    setArray,
    openOutput,
    offerOutput,
    scope,
    offered: offered?.frame,
    values: offered?.values,
    outputImage,
    outputBoxes,
    outputRegions,
    editOutput,
    targets,
    setTargets,
    mode,
    setMode,
    image,
    boxes,
    regions,
    editImage,
    detach,
    clear,
    on,
  };
}
type Pins = ReturnType<typeof usePins> & {
  canPick: boolean;
  allowImage: boolean;
  backdrop?: { name: string; src: string };
};
export const PinContext = createContext<Pins | null>(null);
export const useChatPins = () => useContext(PinContext);

export function MarkOutput(tool: OutputTool) {
  const pins = useChatPins();
  const offer = pins?.offerOutput;
  const scope = pins?.scope;
  const data = JSON.stringify(tool);
  useEffect(() => {
    if (!offer || !scope) return;
    offer({ scope, ...(JSON.parse(data) as OutputTool) });
    return () => offer(undefined);
  }, [data, scope, offer]);
  return null;
}

export function ChatAttachments() {
  const pins = useChatPins();
  const close = useCloseTalk();
  const [expanded, setExpanded] = useState(false);
  if (!pins) return null;
  const { canPick, image, allowImage, offered, values, mode } = pins;
  const photo = !!(image && allowImage);
  if (!photo && !canPick && !offered && !values) return null;
  const choose = (next: Mode) => {
    setExpanded(false);
    if (mode === next) {
      pins.setMode(null);
      return;
    }
    if (next === "output" && offered) pins.openOutput(offered);
    else pins.setMode(next);
    close();
  };
  const style =
    "inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-sheet px-1.5 py-0.5 text-small font-medium text-action hover:border-action aria-pressed:bg-selected";
  return (
    <div className="attach-row" data-chat-attachments>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("pin.attach")}>
        <button
          type="button"
          className={style + " attach-toggle"}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Paperclip size={14} />
          {t("pin.attach")}
        </button>
        <span className="attach-label inline-flex items-center gap-1 text-small font-medium text-muted-foreground">
          <Paperclip size={14} />
          {t("pin.attach")}
        </span>
        <div className="attach-items contents" data-expanded={expanded}>
          {canPick && (
            <button
              type="button"
              data-attach="flow"
              className={style}
              aria-pressed={mode === "flow"}
              onClick={() => choose("flow")}
              title={t("pin.draw")}
            >
              <BoxSelect size={14} />
              {t(mode === "flow" ? "pin.stop" : pins.targets.length ? "pin.more" : "pin.process")}
            </button>
          )}
          {photo && (
            <button
              type="button"
              data-attach="image"
              className={style}
              aria-pressed={mode === "image"}
              onClick={() => choose("image")}
              title={t("pin.photoHint")}
            >
              <Scan size={14} />
              {t(offered || values ? "pin.inputArea" : "pin.image")}
            </button>
          )}
          {offered && (
            <button
              type="button"
              data-attach="output"
              className={style}
              aria-pressed={mode === "output"}
              onClick={() => choose("output")}
              title={t("pin.onOutput", offered)}
            >
              <ImageIcon size={14} />
              {t("pin.outButton")}
            </button>
          )}
          {values && (
            <button
              type="button"
              data-attach="values"
              className={style}
              aria-haspopup="dialog"
              onClick={() => choose("values")}
            >
              {values === "signal" ? <ChartNoAxesCombined size={14} /> : <Grid2X2 size={14} />}
              {t(values === "signal" ? "cells.pickSignal" : "cells.pickGrid")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PointImage({ layer }: { layer?: React.ReactNode }) {
  const [showLayer, setShowLayer] = useState(true);
  const pins = useChatPins();
  useEffect(() => {
    if (pins?.mode !== "image" && pins?.mode !== "output") return;
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        (e.target instanceof Element &&
          e.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        pins.setMode(null);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [pins]);
  if (!pins?.image || (pins.mode !== "image" && pins.mode !== "output")) return null;
  const frame = pins.mode === "output" ? pins.outputImage : undefined;
  if (pins.mode === "output" && !frame) return null;
  const image = frame ?? pins.image;
  const key = frame?.src ?? pins.image.image_id;
  return (
    <div data-image-picker className="absolute inset-0 z-40 flex flex-col overflow-auto bg-sheet">
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-line bg-sheet px-4 py-2">
        <b className="text-body">{frame ? t("pin.onOutput", frame) : image.name}</b>
        {!frame && layer && (
          <label className="flex items-center gap-1.5 text-body" title={t("pin.outputHint")}>
            <input
              className="accent-action"
              type="checkbox"
              checked={showLayer}
              onChange={(e) => setShowLayer(e.target.checked)}
            />
            {t("pin.showOutput")}
          </label>
        )}
      </div>
      <PointCanvas
        key={key}
        src={frame?.src}
        item={{ image: { ...image, id: key }, annotations: [] }}
        layer={!frame && showLayer && layer}
        colors={{}}
        regions={frame ? pins.outputRegions : pins.regions}
        onEdit={frame ? pins.editOutput : pins.editImage}
        onFinish={() => pins.setMode(null)}
      />
    </div>
  );
}

export function PinSummary({ write }: { write: (text: string) => void }) {
  const word = useExampleText();
  const pins = useChatPins();
  const closeTalk = useCloseTalk();
  if (!pins?.on) return null;
  const { boxes, targets, image, outputBoxes, outputImage: frame } = pins;
  const multiple =
    targets.length + [pins.array, boxes.length, outputBoxes.length].filter(Boolean).length > 1;
  const remove = (kind: "image" | "output" | "values", name: string) =>
    multiple && (
      <button
        type="button"
        className="shrink-0 cursor-pointer self-start p-0.5 text-muted-foreground hover:text-failed"
        aria-label={t("pin.drop", { name })}
        title={t("pin.drop", { name })}
        onClick={() => pins.detach(kind)}
      >
        <X size={16} />
      </button>
    );
  const reopen = (mode: "output" | "image" | "values") => {
    pins.setMode(mode);
    closeTalk();
  };
  return (
    <div
      data-pins
      className="max-h-[28vh] overflow-y-auto rounded-md border border-action/40 bg-selected px-2 py-1.5 text-small"
    >
      <div className="flex items-center justify-between gap-2">
        <b>{t("pin.note")}</b>
        <button type="button" onClick={pins.clear} className="text-action underline">
          {t(multiple ? "pin.clearAll" : "pin.clear")}
        </button>
      </div>
      {pins.study && (
        <details data-study-pin className="mt-1 break-words">
          <summary className="cursor-pointer font-medium text-action">{pins.study.title}</summary>
          <p className="mt-1 whitespace-pre-wrap break-all">{pins.study.detail}</p>
        </details>
      )}
      {targets.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1" aria-live="polite">
          {targets.map((it) => (
            <button
              key={it.key}
              type="button"
              className="inline-flex max-w-full items-center gap-1 rounded border border-line bg-sheet px-1.5 py-1 hover:border-action"
              aria-label={t("pin.drop", { name: it.name })}
              title={word(it.name)}
              onClick={() => pins.setTargets(targets.filter((x) => x.key !== it.key))}
            >
              <span className="truncate">{word(it.name)}</span>
              <X size={13} className="shrink-0" />
            </button>
          ))}
        </div>
      )}
      {pins.array && (
        <div data-pinned-values className="mt-2 flex items-start gap-2">
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <button
              type="button"
              className="block text-left font-semibold text-action disabled:text-inherit"
              disabled={!pins.values}
              onClick={() => reopen("values")}
              aria-haspopup="dialog"
            >
              {word(pins.array.name)} · {indexCaption(pins.array.part, pins.array.signal)}
            </button>
            <div className="tabular-nums">{pins.array.caption}</div>
            <button
              type="button"
              className="text-action underline"
              onClick={() => write(t("cells.ask"))}
            >
              {t("cells.explain")}
            </button>
          </div>
          {remove("values", word(pins.array.name))}
        </div>
      )}
      {!!outputBoxes.length && frame && (
        <div className="mt-1.5 flex items-center gap-2" data-pinned-output>
          <button
            type="button"
            className="w-20 shrink-0"
            onClick={() => reopen("output")}
            title={word(frame.name)}
          >
            <svg
              viewBox={`0 0 ${frame.width} ${frame.height}`}
              className="max-h-16 w-full rounded-sm bg-backdrop"
            >
              <image href={frame.src} width={frame.width} height={frame.height} />
              {outputBoxes.map(([x, y, w, h], i) => (
                <rect
                  key={i}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  vectorEffect="non-scaling-stroke"
                  stroke="#ffca44"
                  strokeWidth={2}
                  fill="none"
                />
              ))}
            </svg>
          </button>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              className="block w-full truncate text-left font-semibold text-action"
              onClick={() => reopen("output")}
            >
              {word(frame.name)} · {t("pin.boxes", { n: outputBoxes.length })}
            </button>
            <LatestRegion {...frame} boxes={outputBoxes} selected={pins.outputRegions.selected} />
            <button
              type="button"
              className="text-action underline"
              onClick={() => write(t("pin.cropAsk", { name: frame.name }))}
            >
              {t("pin.crop")}
            </button>
          </div>
          {remove("output", word(frame.name))}
        </div>
      )}
      {boxes.length > 0 && image && (
        <div className="mt-1.5 flex items-center gap-2" data-pinned-image>
          <button
            type="button"
            className="w-20 shrink-0"
            onClick={() => reopen("image")}
            title={image.name}
          >
            <svg
              viewBox={`0 0 ${image.width} ${image.height}`}
              className="max-h-16 w-full rounded-sm bg-backdrop"
            >
              <image
                href={pins.backdrop?.src ?? thumbnailUrl(image.image_id, 240)}
                width={image.width}
                height={image.height}
              />
              {boxes.map(([x, y, w, h], i) => (
                <rect
                  key={i}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  vectorEffect="non-scaling-stroke"
                  stroke="#ffca44"
                  strokeWidth={2}
                  fill="none"
                />
              ))}
            </svg>
          </button>
          <div className="min-w-0 flex-1">
            <button
              className="flex w-full items-center gap-1 text-action"
              type="button"
              onClick={() => reopen("image")}
            >
              <span className="truncate">{pins.backdrop?.name ?? image.name}</span>
              <b className="shrink-0">{t("pin.boxes", { n: boxes.length })}</b>
            </button>
            <div className="mt-1 flex flex-wrap gap-x-2">
              <button
                className="text-action underline"
                type="button"
                onClick={() => write(t("pin.phrase"))}
              >
                {t("pin.detect")}
              </button>
              <button
                className="text-action underline"
                type="button"
                onClick={() => write(t("pin.edgePhrase"))}
              >
                {t("pin.edges")}
              </button>
              <button
                className="text-action underline"
                type="button"
                onClick={() => write(t("pin.skip"))}
              >
                {t("pin.exclude")}
              </button>
            </div>
          </div>
          {remove("image", pins.backdrop?.name ?? image.name)}
        </div>
      )}
    </div>
  );
}

type Drag = { x: number; y: number };
export function FlowPickLayer({
  pins,
  host,
  graph,
  shown,
}: {
  pins: ReturnType<typeof usePins>;
  host: HTMLElement;
  graph: FlowGraph;
  shown: FlowGraph;
}) {
  const openTalk = useOpenTalk();
  const from = useRef<Drag | null>(null);
  const [rect, setRect] = useState<PickRect | null>(null);
  const [hover, setHover] = useState<PickedTarget[]>([]);
  const active = pins.mode === "flow";
  const [miss, setMiss] = useState(false);
  const current = pins.targets;
  useEffect(() => {
    const refresh = () =>
      flagTargets(host, graph, shown, active ? [...current, ...hover] : current);
    refresh();
    if (!active && !current.length) return;
    const observer = new MutationObserver(refresh);
    observer.observe(host, { subtree: true, childList: true });
    return () => {
      observer.disconnect();
      host
        .querySelectorAll("[data-flow-chosen]")
        .forEach((e) => e.removeAttribute("data-flow-chosen"));
    };
  }, [host, graph, shown, hover, current, active]);
  useEffect(() => {
    if (!active) {
      from.current = null;
      setRect(null);
      setHover([]);
      setMiss(false);
      return;
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        pins.setMode(null);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [active, pins.setMode]);
  if (!active) return null;
  const area = host.getBoundingClientRect();
  const point = (e: React.PointerEvent) => ({
    x: Math.min(area.right, Math.max(area.left, e.clientX)),
    y: Math.min(area.bottom, Math.max(area.top, e.clientY)),
  });
  return (
    <div
      data-pick-layer
      role="application"
      aria-label={t("pin.frame")}
      className="absolute inset-0 z-30 cursor-crosshair touch-none overflow-hidden rounded-md ring-2 ring-action ring-inset select-none"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setMiss(false);
        from.current = point(e);
      }}
      onPointerMove={(e) => {
        if (!e.isPrimary || !from.current) return;
        const r = toRegion(from.current, point(e));
        setRect(r);
        setHover(collectTargets(host, graph, shown, r));
      }}
      onPointerCancel={() => {
        from.current = null;
        setRect(null);
        setHover([]);
      }}
      onPointerUp={(e) => {
        if (!from.current || !e.isPrimary) return;
        const hits = collectTargets(host, graph, shown, toRegion(from.current, point(e)));
        from.current = null;
        setRect(null);
        setHover([]);
        if (!hits.length) {
          setMiss(true);
          return;
        }
        const items = [...new Map([...current, ...hits].map((it) => [it.key, it])).values()];
        if (items.length > 200) {
          toast.error(t("pin.limit"));
          return;
        }
        pins.setTargets(items);
        pins.setMode(null);
        openTalk();
      }}
    >
      {rect && (
        <span
          className="pointer-events-none absolute rounded-sm border-2 border-action bg-action/10"
          style={{
            left: rect.left - area.left,
            top: rect.top - area.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 mx-auto w-fit rounded-md bg-slate-950/95 px-3 py-1.5 text-center text-small font-medium text-white shadow-lg">
        {hover.length ? t("pin.count", { n: hover.length }) : t(miss ? "pin.empty" : "pin.hint")}
      </div>
    </div>
  );
}
