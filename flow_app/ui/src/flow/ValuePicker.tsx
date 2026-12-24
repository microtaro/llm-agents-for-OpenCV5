import { useContext } from "react";
import { TrialComparison } from "./comparisonLabels";
import { useState, useRef, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useOpenTalk } from "@/screens/AgentShell";
import { matrixColor } from "./DataView";
import { MarkOutput, useChatPins } from "./FlowPins";
import { compactNumber, displayNumber, dataRange, type DataPreview } from "./preview";
import {
  indexAt,
  indexCaption,
  selectableArray,
  sliceCaption,
  spanBetween,
  type ArrayPart,
} from "./arrayPart";

export function ValuePicker({
  output,
  preview,
  old,
}: {
  output: string;
  preview?: DataPreview;
  old?: DataPreview;
}) {
  const pins = useChatPins();
  if (!pins || !selectableArray(preview)) return null;
  const kind = preview.mode === "graph" ? "signal" : "grid";
  return (
    <>
      <MarkOutput values={kind} />
      {pins.mode === "values" && pins.values === kind && (
        <ValueDialog key={pins.scope} output={output} preview={preview} old={old} />
      )}
    </>
  );
}

function ValueDialog({
  output,
  preview,
  old,
}: {
  output: string;
  preview: DataPreview;
  old?: DataPreview;
}) {
  const pins = useChatPins();
  const talk = useOpenTalk();

  const [part, setPart] = useState<ArrayPart | undefined>(pins?.array?.part);
  const trial = useContext(TrialComparison);
  const [hover, setHover] = useState<ArrayPart>();
  const anchor = useRef<number[] | null>(null);
  if (!pins) return null;
  const close = () => {
    pins.setMode(null);
    talk();
  };
  const p = preview;
  const signal = p.mode === "graph",
    w = p.data[0].length,
    h = p.data.length;
  const before =
    selectableArray(old) && old.mode === p.mode && old.data.length === h && old.data[0].length === w
      ? old
      : undefined;
  const extent = dataRange(p, before);
  const label = t(signal ? "cells.pickSignal" : "cells.pickGrid");
  const text = part ? indexCaption(part, signal) : "";
  const caption = (range: ArrayPart) =>
    (before ? sliceCaption(before, range) + " → " : "") + sliceCaption(p, range);
  function position(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return indexAt(p, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  }
  function bounds(range: ArrayPart) {
    if (!signal)
      return {
        left: (range.column / w) * 100 + "%",
        width: (range.columns / w) * 100 + "%",
        top: (range.row / h) * 100 + "%",
        height: (range.rows / h) * 100 + "%",
      };
    const low = Math.max(0, (range.column - 0.5) / (w - 1 || 1)),
      high = w === 1 ? 1 : Math.min(1, (range.column + range.columns - 0.5) / (w - 1));
    return { left: low * 100 + "%", width: (high - low) * 100 + "%", height: "100%", top: 0 };
  }
  const buttons = (
    <>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button
        variant="primary"
        disabled={!part}
        onClick={() => {
          if (!part) return;
          pins.setArray({ part, name: output, signal, caption: caption(part) });
          close();
        }}
      >
        {t("cells.attach")}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      wide
      title={output + " · " + label}
      onOpenChange={(next) => !next && close()}
      footer={buttons}
    >
      <div className="flex flex-col gap-3 px-5 py-4 text-body">
        <span>{t(signal ? "cells.drawSignal" : "cells.drawGrid")}</span>
        <div className="rounded-lg bg-[#151e2e] px-5 py-4 text-small text-white tabular-nums">
          <div className="mb-3 min-h-5 text-center">
            {hover
              ? indexCaption(hover, signal) + "　" + caption(hover)
              : before
                ? trial
                  ? t("flow.testBefore") + " → " + t("flow.testAfter")
                  : t("cells.both")
                : output}
          </div>
          <div
            data-array-picker
            className="relative h-[clamp(140px,34vh,340px)] touch-none cursor-crosshair select-none"
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              const point = position(e);
              anchor.current = point;
              setHover(spanBetween(point, point));
              setPart(spanBetween(point, point));
            }}
            onPointerMove={(e) => {
              if (!e.isPrimary) return;
              const point = position(e);
              setHover(spanBetween(point, point));
              if (anchor.current) setPart(spanBetween(anchor.current, point));
            }}
            onPointerUp={(e) => {
              if (anchor.current && e.isPrimary) {
                setPart(spanBetween(anchor.current, position(e)));
                anchor.current = null;
              }
            }}
            onPointerCancel={() => {
              anchor.current = null;
            }}
            onPointerLeave={() => setHover(undefined)}
          >
            {signal ? (
              <SelectorCurve preview={p} old={before} />
            ) : (
              <span
                className="absolute inset-0 grid gap-px"
                style={{
                  gridTemplateColumns: "repeat(" + w + ",minmax(0,1fr))",
                  gridTemplateRows: "repeat(" + h + ",minmax(0,1fr))",
                }}
              >
                {p.data.map((row, i) =>
                  row.map((v, j) => {
                    const prior = before?.data[i][j];
                    const changed = prior !== undefined && prior !== v;
                    const { fill, text } = matrixColor(changed ? prior : v, extent.min, extent.max);
                    return (
                      <span
                        key={i + "-" + j}
                        className="grid place-items-center overflow-hidden"
                        style={{ background: fill, color: text }}
                      >
                        {w <= 10 && h <= 10 && (
                          <span className="flex max-w-full flex-wrap items-center justify-center gap-x-1 overflow-hidden font-medium">
                            {changed && (
                              <span className="max-w-full truncate">{compactNumber(prior)} →</span>
                            )}
                            <span className="max-w-full truncate">
                              {changed ? compactNumber(v) : displayNumber(v)}
                            </span>
                          </span>
                        )}
                      </span>
                    );
                  }),
                )}
              </span>
            )}
            {part && (
              <span
                data-range-selection
                className="pointer-events-none absolute min-w-px bg-amber-300/15 outline-2 outline-amber-300"
                style={bounds(part)}
              />
            )}
          </div>
          <div className="mt-2 flex justify-between text-slate-300">
            <span>{signal ? 0 : t("cells.block", { rows: 1, columns: 1 })}</span>
            <span>{signal ? w - 1 : t("cells.block", { rows: h, columns: w })}</span>
          </div>
        </div>
        <div
          role="status"
          className="flex min-h-8 flex-wrap items-center gap-2 text-body tabular-nums"
        >
          {part ? (
            <>
              <b>{text}</b>
              <span className="break-words">{caption(part)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">
              {t(signal ? "cells.tip" : "cells.gridTip")}
            </span>
          )}
        </div>
        <details>
          <summary className="cursor-pointer text-small text-action">{t("cells.exact")}</summary>
          <div className="mt-2 flex flex-wrap gap-3">
            {(["row", "column", "rows", "columns"] as const).map((k) => {
              const vertical = k === "row" || k === "rows";
              if (signal && vertical) return null;
              const start = k === "row" || k === "column",
                cap = vertical ? h : w;
              const shift = start && !signal ? 1 : 0;
              const selected = part ?? { row: 0, column: 0, rows: 1, columns: 1 };
              return (
                <label key={k} className="flex flex-col gap-1">
                  {k === "column" && signal ? t("cells.position") : t(`cells.${k}`)}
                  <input
                    type="number"
                    step={1}
                    min={start ? shift : 1}
                    max={start ? cap - 1 + shift : cap}
                    className="w-28 rounded border border-line bg-surface px-2 py-1"
                    value={selected[k] + shift}
                    onChange={(e) => {
                      const v = e.currentTarget.valueAsNumber - shift;
                      if (!Number.isInteger(v)) return;
                      const next = {
                        ...selected,
                        [k]: Math.max(start ? 0 : 1, Math.min(start ? cap - 1 : cap, v)),
                      };
                      setPart({
                        ...next,
                        rows: Math.min(h - next.row, next.rows),
                        columns: Math.min(w - next.column, next.columns),
                      });
                    }}
                  />
                </label>
              );
            })}
          </div>
        </details>
      </div>
    </Dialog>
  );
}

function SelectorCurve({ preview, old }: { preview: DataPreview; old?: DataPreview }) {
  const { min, max, length } = dataRange(preview, old);
  const x = (i: number) => (1000 * i) / (length - 1),
    y = (v: number) => (300 * (max - v)) / (max - min);
  function plot(p: DataPreview, color: string) {
    let draw = false;
    const d = p.data[0]
      .map((v, i) => {
        if (v == null) {
          draw = false;
          return "";
        }
        const op = draw ? "L" : "M";
        draw = true;
        return op + x(i) + " " + y(v);
      })
      .join(" ");
    return (
      <g stroke={color}>
        <path d={d} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={2} />
        {length <= 30 &&
          p.data[0].map((v, i) =>
            v === null ? null : (
              <line
                key={i}
                x1={x(i)}
                x2={x(i)}
                y1={y(v)}
                y2={y(v)}
                strokeLinecap="round"
                strokeWidth={6}
                vectorEffect="non-scaling-stroke"
              />
            ),
          )}
      </g>
    );
  }
  return (
    <svg viewBox="0 0 1000 300" className="size-full overflow-visible" preserveAspectRatio="none">
      {[0, 75, 150, 225, 300].map((v) => (
        <line key={v} y1={v} y2={v} x2={1000} stroke="#415169" />
      ))}
      {old && plot(old, "#ffac52")}
      {plot(preview, "#55e8c1")}
    </svg>
  );
}
