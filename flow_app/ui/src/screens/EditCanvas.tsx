import { type ReactNode, useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { imageUrl } from "@/api/client";
import { fitInside, svgPoints } from "@/lib/boxes";
import { Tags } from "@/components/Shapes";
import { useDisplay } from "@/lib/display";
import {
  boxFrom,
  closes,
  type Corner,
  crossesItself,
  dragged,
  type EditShape,
  handleAt,
  hit,
  moveGeometry,
  moveVertex,
  type Point,
  resizeBox,
  toImage,
} from "@/lib/editing";
import { useViewArea, useZoomPan } from "@/lib/useZoomPan";

export type Tool = "select" | "bbox" | "polygon";

type Held = { at: [number, number]; moved: boolean };
type Drag =
  | ({ kind: "move"; id: string; from: Point } & Held)
  | ({ kind: "corner"; id: string; corner: Corner } & Held)
  | ({ kind: "vertex"; id: string; index: number } & Held)
  | { kind: "draw"; from: Point; to: Point }
  | { kind: "pan"; x: number; y: number };

const HANDLE = 8;

export function EditCanvas({
  imageId,
  width,
  height,
  shapes,
  colors,
  selected,
  tool,
  onSelect,
  onCommit,
  onAdd,
  onToolDone,
  names,
  overlay = null,
  pointing,
}: {
  imageId: string;
  width: number;
  height: number;
  shapes: EditShape[];
  colors: Record<string, string>;
  selected: string | null;
  tool: Tool;
  onSelect: (id: string | null) => void;
  onCommit: (id: string, shape: EditShape) => void;
  onAdd: (geometry: EditShape["geometry"]) => void | false;
  onToolDone: () => void;

  names?: Record<string, string>;

  overlay?: ReactNode;

  pointing?: {
    src?: string;
    name: string;
    underlay: (shownHeight: number, zoom: number) => ReactNode;
  };
}) {
  const zoom = useZoomPan<HTMLDivElement>();
  const picture = useRef<HTMLImageElement | null>(null);

  const area = useViewArea(zoom.ref, pointing ? 64 : 16);
  const fitted = fitInside(area.width, area.height, width, height);
  const shownWidth = fitted.width;
  const [drag, setDrag] = useState<Drag | null>(null);
  const active = useRef<{ pointer: number; drag: Drag } | null>(null);
  const over = useRef(false);
  const [space, setSpace] = useState(false);
  const [preview, setPreview] = useState<EditShape | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [pointer, setPointer] = useState<Point | null>(null);
  const display = useDisplay();
  const { setView, reset } = zoom;
  const scale = (shownWidth * zoom.view.scale) / width;
  const tolerance = HANDLE / scale;

  function cancel() {
    active.current = null;
    setDrag(null);
    setPreview(null);
  }
  useEffect(() => {

    const down = (e: KeyboardEvent) => {
      if (
        e.code !== "Space" ||
        !over.current ||
        (e.target instanceof Element &&
          e.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      e.preventDefault();
      setSpace(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpace(false);
    };
    const blur = () => {
      setSpace(false);
      cancel();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const { epoch } = display;
  useEffect(() => reset(), [imageId, epoch, reset]);

  const pointEditor = !!pointing;
  const canvas = zoom.ref;
  useEffect(() => {
    if (pointEditor) canvas.current?.focus({ preventScroll: true });
  }, [canvas, pointEditor, imageId]);

  useEffect(() => {
    if (tool !== "polygon") setPoints([]);
    const key = (event: KeyboardEvent) => {
      if (tool !== "polygon" || points.length === 0) return;
      if (event.key === "Escape") setPoints([]);
      if (event.key === "Backspace") {
        event.preventDefault();
        setPoints((now) => now.slice(0, -1));
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tool, points.length]);

  const at = (event: React.PointerEvent): Point =>
    toImage(event.clientX, event.clientY, picture.current!.getBoundingClientRect(), width, height);
  const chosenShape = shapes.find((s) => s.id === selected);
  const nearHandle = (point: Point) =>
    chosenShape && handleAt(chosenShape.geometry, point, tolerance);
  const hover = pointer && nearHandle(pointer);
  const corner = drag?.kind === "corner" ? drag.corner : hover;
  const cursor =
    drag?.kind === "pan"
      ? "grabbing"
      : space
        ? "grab"
        : tool !== "select"
          ? "crosshair"
          : typeof corner === "string"
            ? corner === "nw" || corner === "se"
              ? "nwse-resize"
              : "nesw-resize"
            : drag || (pointer && hit(shapes, pointer, tolerance))
              ? "move"
              : zoom.view.scale > 1
                ? "grab"
                : "default";

  function down(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || active.current || !picture.current) return;
    const pan = event.button === 1 || event.button === 2 || (event.button === 0 && space);
    if (!pan && event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    const begin = (next: Drag) => {
      if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
      active.current = { pointer: event.pointerId, drag: { ...next } };
      setDrag(next);
    };
    const moveView = () => begin({ kind: "pan", x: event.clientX, y: event.clientY });
    if (pan) return moveView();
    const point = at(event);
    if (tool === "bbox") return begin({ kind: "draw", from: point, to: point });
    if (tool === "polygon") {
      if (closes(points, point, tolerance)) {
        if (!crossesItself(points)) {
          onAdd({ type: "polygon", points });
          setPoints([]);
          onToolDone();
        }
        return;
      }
      return setPoints([...points, point]);
    }
    const handle = nearHandle(point);
    const held: Held = { at: [event.clientX, event.clientY], moved: false };
    if (chosenShape && typeof handle === "number")
      return begin({ kind: "vertex", id: chosenShape.id, index: handle, ...held });
    if (chosenShape && typeof handle === "string")
      return begin({ kind: "corner", id: chosenShape.id, corner: handle, ...held });

    const candidates = chosenShape
      ? [chosenShape, ...shapes.filter((s) => s !== chosenShape)]
      : shapes;
    const id = hit(candidates, point, tolerance);
    onSelect(id);
    if (id) return begin({ kind: "move", id, from: point, ...held });
    moveView();
  }

  function adjusted(held: Extract<Drag, Held>, point: Point, event: React.PointerEvent) {
    if (!held.moved && !dragged(held.at, [event.clientX, event.clientY])) return null;
    held.moved = true;
    const base = shapes.find((s) => s.id === held.id);
    if (!base) return null;
    const geometry =
      held.kind === "move"
        ? moveGeometry(
            base.geometry,
            point[0] - held.from[0],
            point[1] - held.from[1],
            width,
            height,
          )
        : held.kind === "corner"
          ? resizeBox(base.geometry, held.corner, point)
          : moveVertex(base.geometry, held.index, point);
    return { ...base, geometry, changed: true };
  }

  function move(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || !picture.current) return;
    const point = at(event);
    setPointer(point);
    const current = active.current;
    if (!current || current.pointer !== event.pointerId) return;
    const held = current.drag;
    if (held.kind === "pan") {
      const dx = event.clientX - held.x;
      const dy = event.clientY - held.y;
      if (zoom.view.scale > 1) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      current.drag = { ...held, x: event.clientX, y: event.clientY };
      return;
    }
    if (held.kind === "draw") return setDrag({ ...held, to: point });
    setPreview(adjusted(held, point, event));
  }

  function up(event: React.PointerEvent<HTMLDivElement>) {
    const current = active.current;
    if (!current || current.pointer !== event.pointerId) return;
    const held = current.drag;
    cancel();
    if (held.kind === "pan") return;

    const point = at(event);
    if (held.kind === "draw") {
      const geometry = boxFrom(held.from, point, pointing ? 0 : 4);
      if (geometry && onAdd(geometry) !== false) onToolDone();
    } else {
      const next = adjusted(held, point, event);
      if (next) onCommit(next.id, next);
    }
  }

  const drawn = shapes.map((s) => (preview && s.id === preview.id ? preview : s));
  const stroke = display.lineWidth / zoom.view.scale;
  const chosen = drawn.find((s) => s.id === selected);
  const handleSize =
    chosen?.geometry.type === "bbox"
      ? Math.min(tolerance, chosen.geometry.xywh[2] / 2, chosen.geometry.xywh[3] / 2)
      : tolerance;
  const corners = (shape: EditShape): Point[] =>
    shape.geometry.type === "bbox"
      ? (() => {
          const [x, y, w, h] = shape.geometry.xywh;
          return [
            [x, y],
            [x + w, y],
            [x, y + h],
            [x + w, y + h],
          ] as Point[];
        })()
      : shape.geometry.type === "polygon"
        ? shape.geometry.points
        : [];
  const drawing = drag?.kind === "draw" ? boxFrom(drag.from, drag.to, 0) : null;

  return (
    <div className="flex flex-1 px-5 pb-4 pt-4">
      <div
        ref={zoom.ref}
        data-edit-canvas={pointing ? "regions" : "sample"}
        role={pointing ? "application" : undefined}
        aria-label={pointing && t("point.area", { name: pointing.name })}
        tabIndex={0}
        onPointerEnter={() => {
          over.current = true;
        }}
        onPointerLeave={() => {
          over.current = false;
          setPointer(null);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (active.current && e.key === "Escape") {
            e.stopPropagation();
            e.preventDefault();
            cancel();
          } else if (
            active.current &&
            (e.key === "Delete" || e.key === "Backspace" || e.key.toLowerCase() === "z")
          )
            cancel();
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onDoubleClick={() => (pointing || tool === "select") && reset()}
        className="relative w-full touch-none overflow-hidden bg-backdrop select-none focus-visible:outline-action"
        style={{ height: area.height, cursor }}
      >
        {zoom.view.scale > 1 && (
          <div
            className="absolute top-2 right-2 z-10 flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-0.5 text-small cursor-default"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <span className="tabular-nums">
              {t("point.zoom", { scale: zoom.view.scale.toFixed(1) })}
            </span>
            <button type="button" onClick={reset} className="cursor-pointer text-action underline">
              {t("point.fit")}
            </button>
          </div>
        )}
        {overlay && (

          <div className="pointer-events-none absolute inset-0 z-10">
            <div className="pointer-events-auto w-fit">{overlay}</div>
          </div>
        )}
        <div
          className="absolute inset-0 origin-top-left"
          style={{
            transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.scale})`,
          }}
        >
          <div
            className="absolute"
            style={{
              left: fitted.left,
              top: fitted.top,
              width: fitted.width,
              height: fitted.height,
            }}
          >
            <img
              ref={picture}
              data-point-image={pointing ? "" : undefined}
              src={pointing?.src ?? imageUrl(imageId)}
              alt={pointing?.name ?? ""}
              draggable={false}
              className="block size-full select-none"
            />
            {pointing?.underlay(fitted.height, zoom.view.scale)}
            { }
            <svg
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 z-1 size-full overflow-visible"
            >
              {(pointing || display.overlay) &&
                drawn.map((shape) => (
                  <polygon
                    key={shape.id}
                    data-edit-shape={shape.id}
                    data-selected={selected === shape.id}
                    points={svgPoints(shape.geometry)}
                    fill={shape.id === selected ? "rgba(31,87,195,0.08)" : "none"}
                    stroke={colors[shape.label] ?? "#4363D8"}
                    style={pointing ? { filter: "drop-shadow(0 0 1px #111827)" } : undefined}
                    strokeWidth={(shape.id === selected ? 1.6 : 1) * stroke}
                    strokeDasharray={
                      shape.changed ? `${4 / zoom.view.scale} ${3 / zoom.view.scale}` : undefined
                    }
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              {chosen &&
                corners(chosen).map(([x, y], i) => (
                  <rect
                    key={i}
                    data-handle={i}
                    className="pointer-events-auto"
                    x={x - handleSize / 2}
                    y={y - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    fill="#ffffff"
                    style={{ stroke: "var(--action)" }}
                    strokeWidth={1.5 / zoom.view.scale}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              {drawing && (
                <polygon
                  points={svgPoints(drawing)}
                  fill="none"
                  style={{ stroke: "var(--action)" }}
                  strokeWidth={stroke}
                  strokeDasharray={`${4 / zoom.view.scale} ${3 / zoom.view.scale}`}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {points.length > 0 && (
                <polyline
                  points={[...points, ...(pointer ? [pointer] : [])]
                    .map(([x, y]) => `${x},${y}`)
                    .join(" ")}
                  fill="none"
                  style={{ stroke: "var(--action)" }}
                  strokeWidth={stroke}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {points.map(([x, y], i) => (
                <rect
                  key={`p${i}`}
                  x={x - handleSize / 2}
                  y={y - handleSize / 2}
                  width={handleSize}
                  height={handleSize}

                  style={{ stroke: "var(--action)", fill: i === 0 ? "var(--action)" : "#ffffff" }}
                />
              ))}
            </svg>
            {(pointing || (display.overlay && display.tags)) && (
              <Tags
                objects={names ? drawn.map((d) => ({ ...d, text: names[d.id] })) : drawn}
                width={width}
                height={height}
                shownHeight={(shownWidth * height) / width}
                zoom={zoom.view.scale}
                colors={colors}
                onPick={tool === "select" ? onSelect : undefined}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
