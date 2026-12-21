import { useLayoutEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { useChartHeight } from "@/lib/viewState";
import { chartLimits, chartPercent } from "./logicReading";
import "./logicDivider.css";

function readingHeight(sample: HTMLElement, withMethod: boolean) {
  const bounds = sample.getBoundingClientRect();
  const method = withMethod ? sample.nextElementSibling?.getBoundingClientRect() : undefined;
  const end = Math.max(bounds.bottom, method?.bottom ?? 0);
  const padding = getComputedStyle(sample.parentElement!);
  return end - bounds.top + parseFloat(padding.paddingTop) + parseFloat(padding.paddingBottom);
}

export function LogicDivider({ selected }: { selected?: number }) {
  const line = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; percent: number } | null>(null);
  const [preferred, save] = useChartHeight();
  const [manual, setManual] = useState<number>();
  const [percent, setPercent] = useState(60);

  useLayoutEffect(() => {
    const handle = line.current!;
    const grid = handle.parentElement!;
    const sample = grid.querySelector<HTMLElement>(".logic-sample")!;
    const resize = () => {
      const space = grid.clientHeight - handle.offsetHeight;
      if (!handle.offsetHeight || space <= 0) return;
      const initial = preferred ?? (grid.clientWidth < 630 ? 54 : 61);

      const fit = manual === undefined && (selected !== undefined || preferred === undefined);
      const preview = fit ? readingHeight(sample, selected !== undefined) : 0;
      const next = chartPercent(manual ?? initial, space, preview);
      grid.style.setProperty("--chart-height", Math.round((space * next) / 100) + "px");
      setPercent(next);
      if (selected) {
        grid.querySelector(`[data-logic-id="${selected}"]`)?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
        });
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(grid);
    observer.observe(handle);
    observer.observe(sample);
    if (sample.nextElementSibling) observer.observe(sample.nextElementSibling);
    return () => observer.disconnect();
  }, [preferred, manual, selected]);

  const adjust = (value?: number) => {
    const next = value === undefined ? undefined : chartPercent(value);
    setManual(next);
    save(next);
  };
  return (
    <div
      ref={line}
      className="logic-divider"
      role="separator"
      tabIndex={0}
      aria-label={t("logic.height")}
      title={t("logic.height")}
      aria-orientation="horizontal"
      aria-valuemin={chartLimits.min}
      aria-valuemax={chartLimits.max}
      aria-valuenow={percent}
      aria-valuetext={percent + "%"}
      onDoubleClick={() => adjust()}
      onKeyDown={(e) => {
        const by = e.key === "ArrowUp" ? -5 : e.key === "ArrowDown" ? 5 : 0;
        if (!by && e.key !== "Enter") return;
        e.preventDefault();
        adjust(by ? percent + by : undefined);
      }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { pointer: e.pointerId, start: e.clientY, percent };
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start || start.pointer !== e.pointerId) return;
        const space = e.currentTarget.parentElement!.clientHeight - e.currentTarget.offsetHeight;
        const dy = e.clientY - start.start;
        if (space > 0 && (manual !== undefined || Math.abs(dy) > 2)) {
          setManual(chartPercent(start.percent + (dy * 100) / space));
        }
      }}
      onPointerUp={(e) => {
        if (drag.current?.pointer !== e.pointerId) return;
        drag.current = null;
        if (manual !== undefined) save(manual);
      }}
      onLostPointerCapture={() => {
        if (drag.current) setManual(undefined);
        drag.current = null;
      }}
    />
  );
}
