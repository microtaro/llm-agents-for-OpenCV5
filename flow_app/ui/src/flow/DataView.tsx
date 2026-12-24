import { useContext } from "react";
import { TrialComparison } from "./comparisonLabels";
import { useMarkedPart } from "./ReviewMark";
import { useState, type PointerEvent } from "react";
import type { DatasetImage } from "@/api/types";
import { imageUrl, thumbnailUrl } from "@/api/client";
import { t } from "@/i18n";
import {
  dataRange,
  displayNumber,
  compactNumber,
  previewDifference,
  spatial,
  viewOptions,
  type DataPreview,
  type ViewMode,
} from "./preview";

export function ViewChoice({
  preview,
  mode,
  choose,
}: {
  preview?: DataPreview;
  mode?: ViewMode;
  choose: (mode?: ViewMode) => void;
}) {
  if (!preview) return null;
  const options = viewOptions(preview);
  if (options.length < 2) return null;
  return (
    <select
      className="max-w-52 truncate rounded-md border border-line bg-sheet px-2 py-1 text-small"
      aria-label={t("chart.mode")}
      title={t("chart.show")}
      value={mode && options.includes(mode) ? mode : ""}
      onChange={(e) => choose(e.target.value ? (e.target.value as ViewMode) : undefined)}
    >
      <option value="">{t("chart.default", { view: t(`chart.${preview.mode}`) })}</option>
      {options
        .filter((m) => m !== preview.mode)
        .map((m) => (
          <option value={m} key={m}>
            {t(`chart.${m}`)}
          </option>
        ))}
    </select>
  );
}

const note =
  "pointer-events-none absolute bottom-2 left-1/2 max-w-[96%] -translate-x-1/2 truncate rounded-md bg-slate-950/90 px-2.5 py-1 text-center text-small text-white tabular-nums";
const ink = "#55e8c1";
const warm = "#ffac52";
type FigureProps = {
  preview: DataPreview;
  other?: DataPreview;
  large?: boolean;
  compare?: boolean;
};

export function Coordinates({
  preview,
  image,
  large,
  other,
  compare,
}: FigureProps & { image: Pick<DatasetImage, "image_id" | "width" | "height"> }) {
  const { frame, mode, data } = preview;
  const local = !!frame && frame !== "camera";
  const w = image.width,
    h = image.height;
  const rect = mode === "rect" && data.length === 1 ? data[0] : undefined;
  const bounds = local ? localBounds(preview) : [0, 0, w, h];
  const radius = Math.max(...bounds.slice(2)) * (large ? 0.006 : 0.011);
  function marks(p: DataPreview, color: string) {

    const rows = p.data as number[][];
    const attrs = {
      stroke: color,
      strokeWidth: large ? 2.3 : 1.8,
      vectorEffect: "non-scaling-stroke",
      fill: "none",
    };
    if (["path", "polygon"].includes(p.mode) && rows.length > 1) {
      let cursor = 0;
      return (p.groups ?? [rows.length]).map((size, index) => {
        const path = rows.slice(cursor, cursor + size);
        cursor += size;
        if (size === 1)
          return <circle key={index} cx={path[0][0]} cy={path[0][1]} r={radius} fill={color} />;
        const points = path.map((pair) => pair.join(",")).join(" ");
        return p.mode === "polygon" && size > 2 ? (
          <polygon key={index} {...attrs} points={points} />
        ) : (
          <polyline key={index} {...attrs} points={points} />
        );
      });
    }
    return rows.map(([x, y, a, b, angle], i) => {
      if (p.mode === "rect") return <rect {...attrs} key={i} x={x} y={y} width={a} height={b} />;
      if (p.mode === "circles") return <circle {...attrs} key={i} cx={x} cy={y} r={a} />;
      if (p.mode === "segments") return <line {...attrs} key={i} x1={x} y1={y} x2={a} y2={b} />;
      if (p.mode === "rotated" || p.mode === "ellipse") {
        const rotation = "rotate(" + angle + " " + x + " " + y + ")";
        const font = Math.max(...bounds.slice(2)) * (large ? 0.024 : 0.033);
        return (
          <g key={i} data-orientation={angle}>
            {p.mode === "rotated" ? (
              <rect
                {...attrs}
                x={x - a / 2}
                y={y - b / 2}
                width={a}
                height={b}
                transform={rotation}
              />
            ) : (
              <ellipse {...attrs} cx={x} cy={y} rx={a / 2} ry={b / 2} transform={rotation} />
            )}
            {large && !compare && rows.length <= 12 && (
              <text
                x={x}
                y={y}
                dominantBaseline="central"
                textAnchor="middle"
                fill="white"
                fontWeight="bold"
                fontSize={font}
                stroke="#0b1831"
                strokeWidth={font * 0.22}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {Number(angle.toFixed(2))}°
              </text>
            )}
          </g>
        );
      }
      const numbered =
        p.mode === "points" && p.count > 1 && p.count <= 12 && !p.sampled && !compare;
      const font = Math.max(...bounds.slice(2)) * (large ? 0.024 : 0.039);
      const dx = x + font * 2 < bounds[0] + bounds[2] ? radius * 2.3 : -radius * 2.3;
      const dy = y - font > bounds[1] ? -radius * 2 : font;
      return (
        <g key={i}>
          <circle
            cx={x}
            cy={y}
            r={radius}
            stroke="#111a2b"
            strokeWidth={1.25}
            fill={color}
            vectorEffect="non-scaling-stroke"
          />
          {numbered && (
            <text
              data-point-index={i}
              x={x + dx}
              y={y + dy}
              textAnchor={dx > 0 ? "start" : "end"}
              fontSize={font}
              fill="white"
              fontWeight="bold"
              stroke="#0b1831"
              strokeWidth={font * 0.18}
              paintOrder="stroke"
            >
              {i + 1}
            </text>
          )}
        </g>
      );
    });
  }
  const label = !preview.count
    ? t("logic.items", { n: 0 })
    : rect
      ? t("chart.coord", { x: rect[0]!, y: rect[1]!, w: rect[2]!, h: rect[3]! })
      : t(`chart.${mode}`);
  return (
    <>
      <svg className="size-full" role="img" viewBox={bounds.join(" ")} aria-label={label}>
        {!local && (
          <image
            width={w}
            height={h}
            href={large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 640)}
          />
        )}
        <g style={{ filter: "drop-shadow(0 0 1.5px #0b152a)" }}>
          {compare && other && <g strokeDasharray="5 4">{marks(other, warm)}</g>}
          {marks(preview, ink)}
        </g>
      </svg>
      {(large || local) && (
        <span className={note}>
          {local ? t("chart.local", { frame }) : !frame ? t("chart.inferred") + " · " : ""}
          {!local && label}
        </span>
      )}
    </>
  );
}

function localBounds(p: DataPreview) {
  const xs: number[] = [0],
    ys: number[] = [0];
  for (const [x, y, w, h] of p.data as number[][]) {
    xs.push(x);
    ys.push(y);
    if (p.mode === "segments") {
      xs.push(w);
      ys.push(h);
    }
    if (p.mode === "rect") {
      xs.push(x + w);
      ys.push(y + h);
    }
    if (["circles", "rotated", "ellipse"].includes(p.mode)) {
      const r = p.mode === "circles" ? w : Math.hypot(w, h) / 2;
      xs.push(x - r, x + r);
      ys.push(y - r, y + r);
    }
  }
  const a = Math.min(...xs),
    b = Math.min(...ys),
    w = Math.max(1, Math.max(...xs) - a),
    h = Math.max(1, Math.max(...ys) - b);
  return [a - w * 0.08, b - h * 0.08, w * 1.16, h * 1.16];
}

function Curve({ preview: p, other, large, compare }: FigureProps) {
  const part = useMarkedPart();
  const [hover, setHover] = useState<number>();
  const { min, max, length } = dataRange(p, other);
  if (p.count === 1 && (!other || other.count === 1))
    return (
      <span className="absolute inset-0 grid place-content-center gap-2 text-center text-white tabular-nums">
        <b className="text-xl">
          {compare && other && displayNumber(other.data[0]?.[0]) + " → "}
          {displayNumber(p.data[0]?.[0])}
        </b>
        <small className="text-slate-300">{t("chart.n", { n: 1 })}</small>
      </span>
    );
  const x = (i: number) => (1000 * i) / (length - 1);
  const y = (v: number) => (400 * (max - v)) / (max - min);
  function plot(row: DataPreview, color: string) {
    let draw = false;
    const line = row.data[0]
      .map((v, i) => {
        if (v === null) {
          draw = false;
          return "";
        }
        const cmd = draw ? "L" : "M";
        draw = true;
        return cmd + x(row.indices?.[i] ?? i).toFixed(3) + " " + y(v).toFixed(3);
      })
      .join(" ");
    return (
      <g stroke={color}>
        <path
          d={line}
          fill="none"
          strokeWidth={large ? 2.5 : 1.8}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {row.data[0].map((v, i, values) =>
          v !== null &&
          (values.length <= 30 || (values[i - 1] == null && values[i + 1] == null)) ? (
            <line
              key={i}
              x1={x(row.indices?.[i] ?? i)}
              x2={x(row.indices?.[i] ?? i)}
              y1={y(v)}
              y2={y(v)}
              strokeWidth={large ? 7 : 4}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null,
        )}
      </g>
    );
  }
  function cursor(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const index = Math.min(
      length - 1,
      Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (length - 1))),
    );
    setHover(index < p.count ? index : undefined);
  }
  const read = (row: DataPreview, i: number) =>
    displayNumber(row.data[0][row.indices ? row.indices.indexOf(i) : i]);
  const value =
    hover !== undefined && (!p.indices || p.indices.includes(hover))
      ? t("chart.value", {
          index: hover,
          value: (compare && other ? read(other, hover) + " → " : "") + read(p, hover),
        })
      : undefined;
  const range =
    p.count <= 6 && !compare
      ? "[" + p.data[0].map(displayNumber).join(", ") + "]"
      : t("chart.minmax", { lo: displayNumber(p.min), hi: displayNumber(p.max) });
  return (
    <span
      className={`absolute inset-x-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-[5%] text-slate-300 tabular-nums ${large ? "top-[16%] bottom-[15%] text-body" : "top-9 bottom-8 text-small"}`}
    >
      <span className="flex flex-col items-end justify-between leading-none">
        <b>{displayNumber(max)}</b>
        <b>{displayNumber(min)}</b>
      </span>
      <span className="relative">
        <svg
          data-curve
          viewBox="0 0 1000 400"
          preserveAspectRatio="none"
          role="img"
          aria-label={range}
          className={`absolute inset-0 size-full overflow-visible ${large ? "pointer-events-auto cursor-crosshair" : ""}`}
          onPointerMove={cursor}
          onPointerLeave={() => setHover(undefined)}
        >
          {[0, 100, 200, 300, 400].map((v) => (
            <line
              key={v}
              y1={v}
              x2="1000"
              y2={v}
              stroke="#415169"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {min <= 0 && max >= 0 && (
            <line
              x2="1000"
              y1={y(0)}
              y2={y(0)}
              stroke="#a0b1c5"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {compare &&
            other &&
            !other.sampled &&
            !p.sampled &&
            p.count === other.count &&
            p.data[0].map((v, i) => {
              const was = other.data[0][i];
              if (v === null || was === null || was === v) return null;
              const gap = 1000 / (length - 1);
              return (
                <rect
                  key={i}
                  x={x(i) - gap / 2}
                  y={Math.min(y(was), y(v))}
                  width={gap + 0.35}
                  height={Math.abs(y(was) - y(v))}
                  fill={v > was ? ink : warm}
                  fillOpacity=".29"
                />
              );
            })}
          {part && large && (
            <rect
              y="0"
              x={x(Math.max(0, part.column - 0.5))}
              width={Math.max(3, x(part.columns))}
              height={400}
              data-highlighted-values
              fill="#ffc552"
              fillOpacity=".16"
              stroke="#ffc552"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {compare && other && plot(other, warm)}
          {plot(p, ink)}
          {value && hover !== undefined && (
            <line
              x1={x(hover)}
              x2={x(hover)}
              y2={400}
              stroke="white"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span className="absolute top-full flex w-full justify-between pt-1">
          <span>0</span>
          {large && length > 3 && <span>{Math.floor((length - 1) / 2)}</span>}
          <span>{length - 1}</span>
        </span>
      </span>
      {large && (
        <span className="pointer-events-none absolute bottom-full left-1/2 mb-2 max-w-full -translate-x-1/2 truncate text-center text-small font-semibold text-white">
          {value ?? (p.min == null ? t("chart.nan") : range)}
        </span>
      )}
    </span>
  );
}

export function matrixColor(v: number | null, min: number, max: number) {
  if (v === null) return { fill: "#28394d", text: "white" };
  if (min < 0 && max >= 0) {
    const f = Math.abs(v) / Math.max(Math.abs(min), Math.abs(max));
    return {
      fill: f ? `hsl(${v > 0 ? 165 : 30} ${24 + 48 * f}% ${24 + 42 * Math.sqrt(f)}%)` : "#29384a",
      text: f < 0.32 ? "white" : "#06131c",
    };
  }
  const f = (v - min) / (max - min || 1);
  return { fill: `hsl(${225 - f * 65} 64% ${18 + f * 54}%)`, text: f < 0.56 ? "white" : "#071a30" };
}

function Cells({
  preview: p,
  large,
  other,
  compare,
  image,
}: FigureProps & { image: Pick<DatasetImage, "image_id" | "width" | "height"> }) {
  const numeric = p.mode === "values";
  const part = useMarkedPart();
  const difference = compare ? previewDifference(p, other) : undefined;
  const [hover, setHover] = useState("");
  const range = dataRange(p, other);
  const rows =
    numeric && p.data.length === 1 && p.data[0].length > 8
      ? Array.from({ length: Math.ceil(p.data[0].length / 8) }, (_, i) =>
          p.data[0].slice(i * 8, i * 8 + 8),
        )
      : p.data;
  const w = rows[0].length,
    h = rows.length;
  const labels = numeric || (w <= (large ? 9 : 5) && h <= (large ? 9 : 4));
  function colorsAt(v: number | null, diff?: number) {
    if (numeric) return { fill: "#28394d", text: "white" };
    if (diff !== undefined) {
      const max = difference?.peak?.difference || 1;
      return matrixColor(diff, -max, max);
    }
    return matrixColor(v, range.min, range.max);
  }
  function cell(v: number | null, x: number, y: number) {
    const diff = difference && v !== null ? v - other!.data[y][x]! : undefined;
    const label =
      diff === undefined ? displayNumber(v) : (diff > 0 ? "+" : "") + displayNumber(diff);
    const value =
      diff === undefined ? label : displayNumber(other!.data[y][x]) + " → " + displayNumber(v);
    const { fill, text } = colorsAt(v, diff);
    const wrapped = numeric && p.data.length === 1;
    const col = wrapped ? y * w + x : x,
      row = wrapped ? 0 : y;
    const marked =
      part &&
      large &&
      row >= part.row &&
      row < part.row + part.rows &&
      col >= part.column &&
      col < part.column + part.columns;
    const hoverCell = () =>
      setHover(
        p.data.length === 1
          ? t("chart.value", { index: y * w + x, value })
          : t("cells.block", { rows: y + 1, columns: x + 1 }) + "　" + value,
      );
    if (p.grid) {
      const sw = image.width / w,
        sh = image.height / h;
      return (
        <g key={y + "-" + x} onPointerEnter={hoverCell} className="pointer-events-auto">
          <rect
            data-highlighted-values={marked || undefined}
            x={x * sw}
            y={y * sh}
            width={sw}
            height={sh}
            fill={fill}
            fillOpacity={0.48}
            vectorEffect="non-scaling-stroke"
            stroke={marked ? "#ffc552" : "#e2e8f0"}
            strokeWidth={marked ? 3 : 1}
          />
          {labels && (
            <text
              x={(x + 0.5) * sw}
              y={(y + 0.5) * sh}
              textAnchor="middle"
              dominantBaseline="middle"
              fontWeight="bold"
              fontSize={Math.min(sw / 6, sh / 3)}
              paintOrder="stroke"
              stroke="#0b1831"
              strokeWidth={Math.min(sw / 21, sh / 12)}
              fill="white"
            >
              {label}
            </text>
          )}
        </g>
      );
    }
    return (
      <span
        key={y + "-" + x}
        onPointerEnter={hoverCell}
        title={value}
        className={`matrix-cell grid min-w-0 place-items-center overflow-hidden tabular-nums ${large ? "pointer-events-auto text-body" : "text-small"}`}
        data-highlighted-values={marked || undefined}
        style={{
          backgroundColor: fill,
          color: text,
          boxShadow: marked ? "inset 0 0 0 2px #ffc552" : undefined,
        }}
      >
        {labels && (
          <>
            <span className="matrix-full max-w-full truncate">{label}</span>
            <span className="matrix-short max-w-full truncate">
              {diff !== undefined && diff > 0 ? "+" : ""}
              {compactNumber(diff ?? v)}
            </span>
          </>
        )}
      </span>
    );
  }
  const cells = rows.map((r, y) => r.map((v, x) => cell(v, x, y)));
  return (
    <>
      {p.grid ? (
        <svg
          data-image-grid
          viewBox={`0 0 ${image.width} ${image.height}`}
          className="size-full"
          onPointerLeave={() => setHover("")}
        >
          <image href={imageUrl(image.image_id)} width={image.width} height={image.height} />
          {cells}
        </svg>
      ) : (
        <span
          data-cells
          className={`absolute inset-x-[7%] grid ${large ? "top-12 bottom-11" : "top-7 bottom-4"} ${labels ? "gap-px" : "gap-0"} ${numeric ? "pointer-events-auto overflow-auto" : ""}`}
          style={{
            gridTemplateColumns: `repeat(${w}, minmax(${numeric ? "5em" : "0"},1fr))`,
            gridAutoRows: numeric ? "minmax(1.75rem,1fr)" : "minmax(0,1fr)",
          }}
          onPointerLeave={() => setHover("")}
        >
          {cells}
        </span>
      )}
      {large && (
        <span className={note}>
          {hover ||
            (difference
              ? t("chart.difference", { total: difference.total, changed: difference.changed })
              : p.grid
                ? t("chart.gridHint")
                : t("chart.minmax", { lo: displayNumber(p.min), hi: displayNumber(p.max) }))}
        </span>
      )}
    </>
  );
}

function GeometryTable({ preview: p }: FigureProps) {
  const headings =
    p.sourceMode === "rotated" || p.sourceMode === "ellipse"
      ? [t("chart.cx"), t("chart.cy"), t("chart.width"), t("chart.height"), t("chart.deg")]
      : p.sourceMode === "rect"
        ? ["x", "y", t("chart.width"), t("chart.height")]
        : p.sourceMode === "circles"
          ? ["x", "y", t("chart.radius")]
          : p.sourceMode === "segments"
            ? ["x1", "y1", "x2", "y2"]
            : ["x", "y"];
  return (
    <span className="pointer-events-auto absolute inset-x-[4%] top-12 bottom-6 overflow-auto">
      <table
        data-geometry
        className="mx-auto w-full max-w-[58rem] border-collapse text-right text-body tabular-nums"
      >
        <thead className="sticky top-0 bg-[#354963]">
          <tr>
            <th className="p-2">#</th>
            {headings.map((k) => (
              <th key={k} className="whitespace-nowrap p-2">
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.data.map((row, i) => (
            <tr key={i} className="odd:bg-[#24354c] hover:bg-[#384f66]">
              <th className="p-2 text-slate-300">{i + 1}</th>
              {row.map((v, col) => (
                <td key={col} className="p-2" title={v?.toString()}>
                  {displayNumber(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </span>
  );
}

export function DataView(
  props: FigureProps & { image: Pick<DatasetImage, "image_id" | "width" | "height"> },
) {
  const trial = useContext(TrialComparison);
  const { preview: p, compare, large } = props;
  const difference = compare && p.mode === "graph" ? previewDifference(p, props.other) : undefined;
  const peak = difference?.peak;
  const delta = p.mode === "matrix";
  return (
    <span
      className="relative block size-full min-h-0 min-w-0 overflow-hidden text-white"
      data-preview={p.mode}
    >
      {spatial(p.mode) ? (
        <Coordinates {...props} />
      ) : !p.count ? (
        <span className="grid h-full place-items-center text-body">{t("chart.empty")}</span>
      ) : p.mode === "graph" ? (
        <Curve {...props} />
      ) : p.mode === "values" && p.sourceMode ? (
        <GeometryTable preview={p} />
      ) : (
        <Cells {...props} />
      )}
      {!!p.slice && (
        <span
          className="pointer-events-none absolute right-1 bottom-1 max-w-full truncate rounded bg-slate-950/90 px-1 text-tiny text-white tabular-nums"
          data-slice-label
        >
          {t("planes.number", { n: p.slice.index + 1 })} / {p.slice.total}
        </span>
      )}
      {p.sampled && (
        <span className="absolute top-1/2 right-1 rounded bg-slate-950/90 p-1 text-small">
          {t("chart.sampled")}
        </span>
      )}
      {large && difference && (
        <span className={note}>
          {t("chart.difference", { total: difference.total, changed: difference.changed })}
          {peak &&
            "　" +
              t("chart.peak", {
                at: peak.at,
                before: displayNumber(peak.before),
                after: displayNumber(peak.after),
              })}
        </span>
      )}
      {large && compare && (
        <span className="absolute inset-x-0 top-1 flex justify-center gap-4 text-body font-bold">
          <span style={{ color: warm }}>
            {t(delta ? "chart.less" : trial ? "flow.testBefore" : "chart.prev")}
          </span>
          <span style={{ color: ink }}>
            {t(delta ? "chart.more" : trial ? "flow.testAfter" : "chart.next")}
          </span>
        </span>
      )}
    </span>
  );
}
