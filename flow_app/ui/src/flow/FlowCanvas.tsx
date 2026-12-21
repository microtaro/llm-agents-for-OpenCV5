import { implementationOf } from "./flowGraph";
import { SourceLabel, sources } from "./Implementation";
import { operationText, useExampleText } from "@/i18n/exampleText";
import { FlowImage } from "./FlowImage";

import { DiagramValue } from "./LookValue";
import { outputLabel } from "./outputRoles";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  type EdgeProps,
  type EdgeTypes,
  getBezierPath,
  Handle,
  type HandleProps,
  MiniMap,
  type NodeProps,
  type NodeTypes,
  Panel,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  type XYPosition,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Map as MapIcon, Minimize2 } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { t } from "@/i18n";
import { useTheme } from "@/lib/theme";
import {
  connected,
  describes,
  type Direction,
  type DrawnNode,
  FILE_WIDTH,
  fileLines,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  FRAME_NAME,
  FRAME_TYPE,
  type FrameNode,
  type GraphNode,
  visualRef,
  isFrame,
  laidOut,
  LINE_HEIGHT,
  NODE_TYPE,
  partHue,
  type ProblemLevel,
  SECTION_STATUSES,
  type SectionStatus,
  STATUS_FILL,
  STEP_WIDTH,
} from "@/flow/flowGraph";
import { useFlowZoomMax } from "@/lib/flowZoom";
import { useFlowMiniMapFolded } from "@/lib/viewState";

export type Focus = "all" | "up" | "down";

export type PictureUrl = (file: string, size: number) => string;

const PictureOf = createContext<PictureUrl>(() => "");

const InCard = createContext(false);

function End(props: HandleProps) {
  return useContext(InCard) ? null : <Handle {...props} />;
}

function Picture({ file }: { file: string }) {
  const pictureUrl = useContext(PictureOf);
  return (
    <FlowImage
      optional
      src={pictureUrl(file, 240)}
      alt=""
      loading="lazy"
      className="mt-1.5 block h-24 w-full rounded-sm bg-table object-contain"
    />
  );
}

const MAP_WIDTH = 200;
const MAP_HEIGHT = 150;

const ends = (direction: Direction) =>
  direction === "TB"
    ? { into: Position.Top, out: Position.Bottom }
    : { into: Position.Left, out: Position.Right };

function ring(data: FlowNode["data"]): string {
  if (data.selected) return "ring-2 ring-action";
  if (data.stopped || data.mark === "red") return "ring-2 ring-failed";
  if (data.mark === "yellow") return "ring-2 ring-processing";
  return data.changed ? "ring-2 ring-here" : "";
}

function edited(node: GraphNode): string {
  const state = node.kind === "step" ? node.edit?.state : undefined;
  if (state === "added") return "outline outline-4 outline-offset-2 outline-annotated";
  if (state === "changed") return "outline outline-4 outline-offset-2 outline-processing";
  if (state === "removed")
    return "opacity-50 outline outline-2 outline-dashed outline-offset-2 outline-muted-foreground";
  return "";
}

function EditLine({ node }: { node: GraphNode }) {
  if (node.kind !== "step" || !node.edit) return null;
  const { state, moved, wired, counts } = node.edit;
  const section = node.role === "section" || node.role === "outline";
  const words =
    state !== "changed"
      ? t(`flow.edit.${state}${section ? "Section" : ""}`)
      : counts
        ? t("flow.edit.counts", counts)
        : [...(moved ?? []), ...(wired ? [t("flow.edit.wired")] : [])].join(t("flow.edit.sep")) ||
          t("flow.edit.changed");
  return (
    <div className="mt-0.5 truncate text-tiny font-semibold" title={words}>
      {words}
    </div>
  );
}

function RangeLines({ node }: { node: GraphNode }) {
  if (node.kind !== "step" || !node.ranges?.length) return null;
  return (
    <div className="mt-1 text-tiny tabular-nums">
      {node.ranges.map((r) => {
        const words =
          r.moved === undefined
            ? t("flow.rangeLine", { arg: r.arg, value: r.written, low: r.low, high: r.high })
            : t("flow.rangeLine.moved", {
                arg: r.arg,
                from: r.written,
                value: r.moved,
                low: r.low,
                high: r.high,
              });
        return (
          <div
            key={r.arg}
            className={`truncate ${r.moved === undefined ? "text-muted-foreground" : "font-semibold text-action"}`}
            style={{ lineHeight: `${LINE_HEIGHT}px` }}
            title={words}
          >
            {words}
          </div>
        );
      })}
    </div>
  );
}

function StartsTag({ data }: { data: FlowNode["data"] }) {
  const inCard = useContext(InCard);
  if (!data.starts || inCard) return null;
  return (
    <span className="pointer-events-none absolute -top-5 left-0 rounded-sm bg-here px-1 text-tiny font-semibold whitespace-nowrap text-here-ink">
      {t("flow.starts")}
    </span>
  );
}

function Words({ text, lines: cut }: { text: string; lines: number }) {
  const lines = useContext(InCard) ? CARD_LINES : cut;
  if (!text) return null;
  return (
    <div
      className="mt-1 overflow-hidden text-tiny text-ink"
      style={{
        lineHeight: `${LINE_HEIGHT}px`,
        maxHeight: lines * LINE_HEIGHT,
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: lines,
      }}
    >
      {text}
    </div>
  );
}

function SectionNode({ data }: NodeProps<FlowNode>) {
  const word = useExampleText();
  const inCard = useContext(InCard);
  const node = data.node;
  if (node.kind !== "step") return null;

  const how = node.how
    ?.split(" / ")
    .map((text) => operationText(word(text)))
    .join(" / ");
  const empty = node.role === "outline" || (node.role === "section" && !node.count);
  const { into, out } = ends(data.direction);
  return (
    <div
      className={`relative cursor-pointer rounded-md border-2 bg-surface px-2 py-1.5 text-ink shadow-sm ${empty ? "border-dashed" : ""} ${ring(data)} ${edited(node)}`}
      style={{
        width: inCard ? CARD_WIDTH : STEP_WIDTH,
        borderColor: `hsl(${partHue(node.order)} 55% 50%)`,
      }}
      title={node.does && operationText(word(node.does))}
    >
      <StartsTag data={data} />
      <div className="truncate text-tiny text-muted-foreground">
        {empty
          ? t("flow.section.empty")
          : sources(node.implementations) || t("flow.section.folded", { count: node.count ?? 0 })}
      </div>
      <div className="truncate text-body font-semibold">
        {node.part?.startsWith("logic:") && String(node.order + 1).padStart(2, "0") + "  "}
        {word(node.function)}
      </div>
      <EditLine node={node} />
      <Words text={operationText(word(describes(node)))} lines={3} />
      {how && (
        <div className="mt-0.5 truncate text-tiny text-muted-foreground" title={how}>
          {t("flow.section.how", { how })}
        </div>
      )}
      {node.statuses && <StatusLine statuses={node.statuses} />}
      {node.ranged && (
        <div
          className={`mt-0.5 truncate text-tiny ${node.ranged.moved ? "font-semibold text-action" : "text-muted-foreground"}`}
        >
          {node.ranged.moved
            ? t("flow.section.rangedMoved", node.ranged)
            : t("flow.section.ranged", node.ranged)}
        </div>
      )}
      <End type="target" position={into} id="in" />
      <End type="source" position={out} />
    </div>
  );
}

function StatusLine({ statuses }: { statuses: Partial<Record<SectionStatus, number>> }) {
  const shown = SECTION_STATUSES.filter((s) => statuses[s]);
  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-x-1.5 text-tiny tabular-nums"
      title={shown.map((s) => t(`flow.status.${s}`) + " " + statuses[s]).join(", ")}
    >
      {shown.map((s) => (
        <span key={s} className="flex items-center gap-0.5">
          <i className={`inline-block h-2 w-2 rounded-full ${STATUS_FILL[s]}`} />
          {statuses[s]}
        </span>
      ))}
    </div>
  );
}

function StepNode(props: NodeProps<FlowNode>) {
  const word = useExampleText();
  const inCard = useContext(InCard);
  const { data } = props;
  const node = data.node;
  if (node.kind !== "step") return null;
  if (node.role === "section" || node.role === "outline") return <SectionNode {...props} />;
  const { into, out } = ends(data.direction);
  const top = data.direction === "TB";
  const ports = node.ports.length ? node.ports : [""];
  const mark = node.role === "declare" ? t("flow.role.declare") : node.block;
  return (
    <div
      className={`relative rounded-md border bg-sheet px-2 py-1.5 text-ink shadow-sm ${
        node.role === "declare" ? "border-dashed border-muted-foreground" : "border-line"
      } ${ring(data)} ${edited(node)}`}
      style={{
        width: inCard ? CARD_WIDTH : STEP_WIDTH,
        borderLeft: `5px solid hsl(${partHue(node.order)} 55% 50%)`,
      }}
      title={describes(node) ? `${operationText(word(describes(node)))}\n${node.call}` : node.call}
    >
      <StartsTag data={data} />
      <div className="flex items-baseline gap-1.5">
        <span className="truncate text-body font-semibold">{node.function}</span>
        <SourceLabel kind={implementationOf(node)} />
        {mark && <span className="truncate text-tiny text-muted-foreground">{mark}</span>}
      </div>
      <div className="truncate text-tiny text-muted-foreground">
        {node.role === "code" ? node.call : node.form}
      </div>
      <EditLine node={node} />
      <RangeLines node={node} />
      <Words text={operationText(word(describes(node)))} lines={2} />
      <div className="mt-1">
        {ports.map((port) => (
          <div
            key={port}
            className="relative -mx-2 h-4 px-2 text-tiny leading-4 text-muted-foreground"
          >
            {port}
            {port && !top && <End type="target" position={into} id={port} />}
          </div>
        ))}
      </div>
      { }
      {top &&
        ports.map(
          (port, index) =>
            port && (
              <End
                key={port}
                type="target"
                position={into}
                id={port}
                style={{ left: `${((index + 1) / (ports.length + 1)) * 100}%` }}
              />
            ),
        )}
      {data.picture ? (
        <Picture file={data.picture} />
      ) : (
        !data.unmade && <DiagramValue name={visualRef(node)} />
      )}
      {data.unmade && (
        <div
          className="mt-1 truncate text-tiny text-muted-foreground"
          style={{ lineHeight: `${LINE_HEIGHT}px` }}
          title={t("flow.step.unmade.tip")}
        >
          {t("flow.step.unmade")}
        </div>
      )}
      <End type="source" position={out} />
    </div>
  );
}

function FileNode({ data }: NodeProps<FlowNode>) {
  const word = useExampleText();
  const inCard = useContext(InCard);
  const node = data.node;
  if (node.kind === "step") return null;
  const outside = node.kind === "outside";
  const output =
    node.kind === "result" ? outputLabel(data.outputRoles, node.name, word(node.name)) : undefined;
  const { into, out } = ends(data.direction);
  const label =
    node.kind === "result"
      ? "flow.node.result"
      : node.boundary === "from"
        ? "flow.node.from"
        : node.boundary === "to"
          ? "flow.node.to"
          : outside
            ? "flow.node.outside"
            : node.constant
              ? "flow.node.constant"
              : "flow.node.input";
  return (
    <div
      className={`rounded-md border bg-surface px-2 py-1.5 text-ink ${
        outside ? "border-dashed border-muted-foreground" : "border-line"
      } ${ring(data)}`}
      style={{ width: inCard ? CARD_WIDTH : FILE_WIDTH }}
    >
      {node.kind === "result" && <End type="target" position={into} id={node.name} />}
      {node.boundary === "to" && <End type="target" position={into} id="in" />}
      <div className="truncate text-tiny text-muted-foreground">
        {output?.role ? t(`logic.role.${output.role}`) : t(label)}
      </div>
      <div className="truncate text-small font-semibold" title={word(node.name)}>
        {output?.name ?? word(node.name)}
      </div>
      {fileLines(node).map((file) => (
        <div key={file.name} className="truncate text-tiny leading-[15px]" title={word(file.name)}>
          {word(file.name)}
        </div>
      ))}
      {data.picture ? (
        <Picture file={data.picture} />
      ) : (
        !data.unmade && <DiagramValue name={visualRef(node)} />
      )}
      {node.kind !== "result" && node.boundary !== "to" && <End type="source" position={out} />}
    </div>
  );
}

function SectionFrame({ data }: NodeProps<FrameNode>) {
  const word = useExampleText();
  const { section, chosen } = data;
  const hue = partHue(section.order);
  const mark =
    section.edit === "added"
      ? "outline outline-4 outline-offset-2 outline-annotated"
      : section.edit === "removed"
        ? "opacity-50 border-dashed"
        : "";
  return (
    <div
      className={`relative h-full w-full cursor-pointer rounded-lg border-2 ${mark} ${
        chosen ? "ring-2 ring-action" : ""
      }`}
      style={{ borderColor: `hsl(${hue} 55% 50%)`, background: `hsl(${hue} 55% 50% / 0.06)` }}
      title={word(section.does)}
    >
      <span
        data-pick-node={"section:" + section.id}
        className="absolute top-1 left-3 max-w-[calc(100%-1.5rem)] truncate text-[24px] font-semibold text-ink"
        style={{ lineHeight: `${FRAME_NAME}px` }}
      >
        {section.members && String(section.order + 1).padStart(2, "0") + "  "}
        {word(section.name)}
      </span>
    </div>
  );
}

const NODE_TYPES: NodeTypes = {
  [FRAME_TYPE]: SectionFrame,
  [NODE_TYPE.step]: StepNode,
  [NODE_TYPE.input]: FileNode,
  [NODE_TYPE.outside]: FileNode,
  [NODE_TYPE.result]: FileNode,
};

export function pathThrough(points: XYPosition[], direction: Direction): string {
  let path = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    path +=
      direction === "LR"
        ? ` C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`
        : ` C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`;
  }
  return path;
}

function RoutedEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  data,
  markerEnd,
  style,
}: EdgeProps<FlowEdge>) {
  const laid = data && !data.moved;
  const [bezier, midX, midY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const path =
    laid && data.points.length
      ? pathThrough(
          [{ x: sourceX, y: sourceY }, ...data.points, { x: targetX, y: targetY }],
          data.direction,
        )
      : bezier;
  const at = laid && data.labelAt ? data.labelAt : { x: midX, y: midY };
  const words = useContext(LineWords);
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={data?.gone ? { ...style, strokeDasharray: "6 4", opacity: 0.5 } : style}
      />
      {label && (
        <EdgeLabelRenderer>
          <div

            data-line-words={id}
            onMouseEnter={() => words?.enter({ kind: "line", id })}
            onMouseLeave={() => words?.leave()}
            className={`pointer-events-auto absolute rounded-sm border border-line bg-sheet px-1 text-center text-[11px] leading-[14px] text-muted-foreground ${data?.faded ? "opacity-20" : ""}`}
            style={{
              width: data?.labelSize?.width,
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const EDGE_TYPES: EdgeTypes = { routed: RoutedEdge };
const NO_MOVES: ReadonlyMap<string, XYPosition> = new Map();

const CARD_WIDTH = 300;
const CARD_SCALE = 1.2;
const CARD_LINES = 12;
const CARD_BELOW_ZOOM = 1;

const CARD_WAIT = 250;
const CARD_LINGER = 150;
const CARD_GAP = 12;
const CARD_MARGIN = 8;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function placeCard(
  box: Box,
  card: { width: number; height: number },
  room: { width: number; height: number },
  direction: Direction,
): { left: number; top: number } {
  const midX = box.left + box.width / 2 - card.width / 2;
  const midY = box.top + box.height / 2 - card.height / 2;
  const sides = {
    left: {
      spare: box.left - CARD_GAP - CARD_MARGIN - card.width,
      at: { left: box.left - CARD_GAP - card.width, top: midY },
    },
    right: {
      spare: room.width - box.left - box.width - CARD_GAP - CARD_MARGIN - card.width,
      at: { left: box.left + box.width + CARD_GAP, top: midY },
    },
    above: {
      spare: box.top - CARD_GAP - CARD_MARGIN - card.height,
      at: { left: midX, top: box.top - CARD_GAP - card.height },
    },
    below: {
      spare: room.height - box.top - box.height - CARD_GAP - CARD_MARGIN - card.height,
      at: { left: midX, top: box.top + box.height + CARD_GAP },
    },
  };
  const order: (keyof typeof sides)[] =
    direction === "LR" ? ["left", "right", "below", "above"] : ["above", "below", "right", "left"];
  const side =
    order.find((s) => sides[s].spare >= 0) ??
    order.reduce((best, s) => (sides[s].spare > sides[best].spare ? s : best));
  const inside = (at: number, size: number, of: number) =>
    Math.max(CARD_MARGIN, Math.min(at, of - size - CARD_MARGIN));
  return {
    left: inside(sides[side].at.left, card.width, room.width),
    top: inside(sides[side].at.top, card.height, room.height),
  };
}

const pointer = { x: 0, y: 0, seen: false };
let following = 0;
function notePointer(event: PointerEvent) {
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  pointer.seen = true;
}
function followPointer(): () => void {
  if (following++ === 0) {
    window.addEventListener("pointermove", notePointer, { passive: true });
    window.addEventListener("pointerdown", notePointer, { passive: true });
  }
  return () => {
    if (--following === 0) {
      window.removeEventListener("pointermove", notePointer);
      window.removeEventListener("pointerdown", notePointer);
    }
  };
}

interface CardOf {
  kind: "box" | "line";
  id: string;
}

const LineWords = createContext<{ enter: (of: CardOf) => void; leave: () => void } | null>(null);

function underPointer(
  room: HTMLElement | null,
  drawn: { nodes: { id: string }[]; edges: { id: string }[] },
): CardOf | null {
  if (!room || !pointer.seen) return null;
  const hit = document.elementFromPoint(pointer.x, pointer.y);
  const box = hit?.closest(".react-flow__node");
  if (box instanceof HTMLElement && room.contains(box)) {
    const id = box.dataset.id;
    return id && drawn.nodes.some((n) => n.id === id) ? { kind: "box", id } : null;
  }
  const words = hit?.closest("[data-line-words]");
  if (words instanceof HTMLElement && room.contains(words)) {
    const id = words.dataset.lineWords;
    return id && drawn.edges.some((e) => e.id === id) ? { kind: "line", id } : null;
  }
  return null;
}

function placeOver(shown: HTMLElement, of: Element, room: HTMLElement, direction: Direction) {
  const scaled = shown.firstElementChild;
  if (!(scaled instanceof HTMLElement)) return;

  scaled.style.zoom = String(CARD_SCALE);
  const at = room.getBoundingClientRect();
  const box = of.getBoundingClientRect();
  let size = shown.getBoundingClientRect();

  const fit = Math.min(
    1,
    (at.width - 2 * CARD_MARGIN) / size.width,
    (at.height - 2 * CARD_MARGIN) / size.height,
  );
  if (fit < 1) {
    scaled.style.zoom = String(CARD_SCALE * fit);
    size = shown.getBoundingClientRect();
  }
  const place = placeCard(
    { left: box.left - at.left, top: box.top - at.top, width: box.width, height: box.height },
    size,
    at,
    direction,
  );
  shown.style.left = `${place.left}px`;
  shown.style.top = `${place.top}px`;
  shown.style.visibility = "visible";
}

function boxName(graph: FlowGraph, id: string): string {
  const node = graph.nodes.find((n) => n.id === id);
  if (!node) return id;
  if (node.kind !== "step") return node.name;
  return node.role === "section" || node.role === "outline"
    ? node.function
    : `${node.id} ${node.function}`;
}

function BoxCard({
  node,
  graph,
  edges,
  room,
  direction,
}: {
  node: FlowNode;
  graph: FlowGraph;
  edges: FlowEdge[];
  room: HTMLDivElement;
  direction: Direction;
}) {
  const word = useExampleText();
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const drawnBox = room.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
    if (drawnBox && card.current) placeOver(card.current, drawnBox, room, direction);
  }, [node, room, direction]);
  const said = (edge: FlowEdge, other: string) =>
    typeof edge.label === "string" && edge.label
      ? t("flow.card.said", { said: edge.label, from: word(boxName(graph, other)) })
      : word(boxName(graph, other));
  const takes = edges.filter((e) => e.target === node.id);
  const gives = edges.filter((e) => e.source === node.id);
  const props = { id: node.id, data: node.data } as NodeProps<FlowNode>;
  return (
    <div
      ref={card}
      className="flow-card pointer-events-none absolute z-20"
      style={{ left: 0, top: 0, visibility: "hidden" }}
    >
      <div style={{ zoom: CARD_SCALE }} className="rounded-md shadow-lg">
        <InCard.Provider value={true}>
          {node.type === NODE_TYPE.step ? <StepNode {...props} /> : <FileNode {...props} />}
        </InCard.Provider>
        {(takes.length > 0 || gives.length > 0) && (
          <div
            className="mt-1 rounded-md border border-line bg-sheet px-2 py-1 text-tiny text-ink"
            style={{ width: CARD_WIDTH }}
          >
            {takes.length > 0 && (
              <>
                <div className="text-muted-foreground">{t("flow.side.takes")}</div>
                {takes.map((e) => (
                  <div key={e.id} className="truncate">
                    {e.targetHandle && e.targetHandle !== "in" ? `${e.targetHandle} ← ` : "← "}
                    {said(e, e.source)}
                  </div>
                ))}
              </>
            )}
            {gives.length > 0 && (
              <>
                <div className="mt-0.5 text-muted-foreground">{t("flow.side.gives")}</div>
                {gives.map((e) => (
                  <div key={e.id} className="truncate">
                    {"→ "}
                    {said(e, e.target)}
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function LineCard({
  edge,
  graph,
  room,
  direction,
}: {
  edge: FlowEdge;
  graph: FlowGraph;
  room: HTMLDivElement;
  direction: Direction;
}) {
  const word = useExampleText();
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const words = room.querySelector(`[data-line-words="${CSS.escape(edge.id)}"]`);
    if (words && card.current) {
      placeOver(card.current, words, room, direction === "LR" ? "TB" : "LR");
    }
  }, [edge, room, direction]);
  const to = word(boxName(graph, edge.target));
  return (
    <div
      ref={card}
      className="flow-card pointer-events-none absolute z-20"
      style={{ left: 0, top: 0, visibility: "hidden" }}
    >
      <div
        style={{ zoom: CARD_SCALE, maxWidth: CARD_WIDTH }}
        className="w-max rounded-md border border-line bg-sheet px-2 py-1.5 text-ink shadow-lg"
      >
        <div className="text-small [overflow-wrap:anywhere]">{edge.label}</div>
        <div className="mt-1 text-tiny text-muted-foreground [overflow-wrap:anywhere]">
          {word(boxName(graph, edge.source))}
          {" → "}
          {edge.targetHandle && edge.targetHandle !== "in"
            ? t("flow.card.into", { to, handle: edge.targetHandle })
            : to}
        </div>
      </div>
    </div>
  );
}

export function FlowCanvas({
  graph,
  illuminated,
  selected,
  focus,
  onSelect,
  onStepMenu,
  picture,
  direction = "LR",
  stopped,
  changed,
  starts,
  marks,
  center,
  fitKey = "",
  miniMap = true,
  framed = false,
}: {
  graph: FlowGraph;
  illuminated?: FlowGraph;
  selected: string | null;
  focus: Focus;
  onSelect: (id: string | null) => void;

  onStepMenu?: (id: string, at: { x: number; y: number }) => void;
  picture: PictureUrl;
  direction?: Direction;

  stopped?: ReadonlySet<string>;

  changed?: ReadonlySet<string>;

  starts?: ReadonlySet<string>;

  marks?: ReadonlyMap<string, ProblemLevel>;

  center?: { id: string; seq: number } | null;

  fitKey?: string;

  miniMap?: boolean;

  framed?: boolean;
}) {
  const word = useExampleText();
  const theme = useTheme();
  const drawn = useMemo(
    () => laidOut(graph, selected, direction, stopped, changed, marks, framed, starts, word),
    [graph, selected, direction, stopped, changed, marks, framed, starts, word],
  );
  const view = useRef<ReactFlowInstance<DrawnNode, FlowEdge> | null>(null);
  const zoomMax = useFlowZoomMax();
  const [mapFolded, setMapFolded] = useFlowMiniMapFolded();

  const room = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<(CardOf & { of: typeof drawn }) | null>(null);
  const over = useRef<CardOf | null>(null);
  const wait = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(wait.current), []);
  useEffect(followPointer, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const under = underPointer(room.current, drawn);
      over.current = under;
      if (under && (view.current?.getZoom() ?? 1) < CARD_BELOW_ZOOM) {
        setCard({ ...under, of: drawn });
      }
    }, CARD_WAIT);
    return () => window.clearTimeout(timer);
  }, [drawn, fitKey]);
  const cardOf = card && card.of === drawn ? card : null;
  const small = () => (view.current?.getZoom() ?? 1) < CARD_BELOW_ZOOM;
  const hideCard = () => {
    window.clearTimeout(wait.current);
    setCard(null);
  };

  const enterCard = (of: CardOf) => {
    over.current = of;
    window.clearTimeout(wait.current);
    if (!small()) setCard(null);
    else if (cardOf) setCard({ ...of, of: drawn });
    else
      wait.current = window.setTimeout(() => {
        if (over.current) setCard({ ...over.current, of: drawn });
      }, CARD_WAIT);
  };
  const leaveCard = () => {
    over.current = null;
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => setCard(null), CARD_LINGER);
  };
  useEffect(() => {
    const instance = view.current;
    const node = center ? instance?.getNode(center.id) : null;
    if (!instance || !node) return;
    const width = node.width ?? STEP_WIDTH;
    const height = node.height ?? 60;
    void instance.setCenter(node.position.x + width / 2, node.position.y + height / 2, {
      zoom: Math.max(instance.getZoom(), 0.9),
      duration: 300,
    });
  }, [center]);
  const shown = useMemo(() => {
    if (illuminated)
      return new Set([
        ...illuminated.nodes.filter((n) => n.kind !== "outside").map((n) => n.id),
        ...(illuminated.sections ?? []).map((s) => "frame:" + s.id),
      ]);
    if (!selected || focus === "all") return null;
    return connected(graph, selected, focus);
  }, [graph, selected, focus, illuminated]);
  const litEdges = useMemo(
    () => illuminated && new Set(illuminated.edges.map((e) => e.id)),
    [illuminated],
  );

  const [moves, setMoves] = useState<{
    of: FlowGraph;
    direction: Direction;
    at: ReadonlyMap<string, XYPosition>;
  } | null>(null);
  const moved = moves && moves.of === graph && moves.direction === direction ? moves.at : NO_MOVES;
  const nodes: DrawnNode[] = [
    ...drawn.frames.map((n) =>
      illuminated && !shown?.has(n.id) ? { ...n, className: "opacity-20" } : n,
    ),
    ...drawn.nodes.map((n) => {
      const at = moved.get(n.id);
      const placed = at ? { ...n, position: at } : n;
      return shown && !shown.has(n.id) ? { ...placed, className: "opacity-20" } : placed;
    }),
  ];
  const edges = drawn.edges.map((e) => {
    const faded = litEdges
      ? !litEdges.has(e.id)
      : Boolean(shown && !(shown.has(e.source) && shown.has(e.target)));
    const away = moved.has(e.source) || moved.has(e.target);
    return faded || away
      ? {
          ...e,
          ...(faded ? { className: "opacity-10" } : {}),
          data: { ...e.data!, faded, moved: away },
        }
      : e;
  });
  const cardNode = cardOf?.kind === "box" ? drawn.nodes.find((n) => n.id === cardOf.id) : undefined;
  const cardLine =
    cardOf?.kind === "line" ? drawn.edges.find((e) => e.id === cardOf.id) : undefined;
  return (
    <div
      ref={room}
      className={`relative h-full w-full overflow-hidden ${theme === "dark" ? "dark" : ""}`}
    >
      <PictureOf.Provider value={picture}>
        <LineWords.Provider value={{ enter: enterCard, leave: leaveCard }}>
          <ReactFlow

            key={`${direction}:${drawn.nodes.length}:${drawn.edges.length}:${fitKey}`}
            nodes={nodes}
            edges={edges}
            onInit={(instance) => {
              view.current = instance;
            }}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}

            fitView
            fitViewOptions={{ maxZoom: 2 }}
            minZoom={0.05}
            maxZoom={zoomMax}

            nodesDraggable
            nodeDragThreshold={4}
            onNodeDrag={(_, node) =>
              setMoves((before) => ({
                of: graph,
                direction,
                at: new Map(
                  before && before.of === graph && before.direction === direction ? before.at : [],
                ).set(node.id, node.position),
              }))
            }
            nodesConnectable={false}
            onlyRenderVisibleElements
            onNodeMouseEnter={(_, node) => {
              if (!isFrame(node)) enterCard({ kind: "box", id: node.id });
            }}
            onNodeMouseLeave={leaveCard}
            onMoveStart={hideCard}
            onMoveEnd={() => {

              over.current = underPointer(room.current, drawn);
              if (over.current && small()) setCard({ ...over.current, of: drawn });
            }}
            onNodeDragStart={hideCard}

            onNodeClick={(_, node) =>
              onSelect(isFrame(node) ? `section:${node.data.section.id}` : node.id)
            }
            onPaneClick={() => {
              hideCard();
              onSelect(null);
            }}
            onNodeContextMenu={(event, node) => {
              if (!onStepMenu || isFrame(node) || node.data.node.kind !== "step") return;
              event.preventDefault();
              onStepMenu(node.id, { x: event.clientX, y: event.clientY });
            }}
          >
            <Background />
            <Controls showInteractive={false} />
            {miniMap && !mapFolded && (
              <MiniMap
                pannable
                zoomable
                style={{ width: MAP_WIDTH, height: MAP_HEIGHT }}
                nodeColor={(node: DrawnNode) =>
                  isFrame(node)
                    ? `hsl(${partHue(node.data.section.order)} 55% 50% / 0.12)`
                    : node.data.mark === "red" || node.data.stopped
                      ? "var(--failed)"
                      : node.data.mark === "yellow"
                        ? "var(--processing)"
                        : node.data.node.kind === "step"
                          ? `hsl(${partHue(node.data.node.order)} 30% 75%)`
                          : "var(--muted)"
                }
              />
            )}
            {miniMap && (

              <Panel
                position="bottom-right"
                style={mapFolded ? undefined : { marginBottom: 15 + MAP_HEIGHT + 4 }}
              >
                <button
                  type="button"
                  onClick={() => setMapFolded(!mapFolded)}
                  title={t(mapFolded ? "flow.minimap.open" : "flow.minimap.fold")}
                  aria-label={t(mapFolded ? "flow.minimap.open" : "flow.minimap.fold")}
                  className="flex items-center rounded-md border border-line bg-sheet p-1 text-muted-foreground shadow-sm hover:text-ink"
                >
                  {mapFolded ? (
                    <MapIcon className="h-4 w-4" />
                  ) : (
                    <Minimize2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </Panel>
            )}
          </ReactFlow>
          {cardNode && room.current && (
            <BoxCard
              key={cardNode.id}
              node={cardNode}
              graph={graph}
              edges={drawn.edges}
              room={room.current}
              direction={direction}
            />
          )}
          {cardLine && room.current && (
            <LineCard
              key={cardLine.id}
              edge={cardLine}
              graph={graph}
              room={room.current}
              direction={direction}
            />
          )}
        </LineWords.Provider>
      </PictureOf.Provider>
    </div>
  );
}
