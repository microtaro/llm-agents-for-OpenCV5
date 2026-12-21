import { useEffect, useMemo, useState } from "react";
import { api } from "@/api/client";
import { t } from "@/i18n";
import { sameAxes, type Pair, type Saved } from "./outcomes";
import { displayPercent as changePercent } from "./preview";

type Unit = "pixels" | "elements";
type ChangeCount = { changed: number; total: number };
type Readings = Record<string, ChangeCount | null>;

function unitFor(value?: Saved): Unit | undefined {
  if (
    !value?.sha256 ||
    !value.shape?.length ||
    value.marks ||
    value.items ||
    (value.ext !== "npy" && value.ext !== "png")
  )
    return;
  if (value.preview)
    return value.preview.mode === "matrix" || value.preview.mode === "graph"
      ? "elements"
      : undefined;
  if (value.shape.length >= 2) return "pixels";
}

export function comparisonUnit(pairs: Pair[], key?: string) {
  if (!key) return;
  let unit: Unit | undefined;
  for (const row of pairs) {
    if (row.failed || row.missing) continue;
    const a = row.left?.outputs[key],
      b = row.right?.outputs[key];
    if (!a || !b) continue;
    const u = unitFor(a);
    if (!sameAxes(a, b) || !u || u !== unitFor(b) || (unit && unit !== u)) return;
    unit = u;
  }
  return unit;
}

export function rateSummary(images: string[], data: Readings) {
  let total = 0,
    changed = 0,
    read = 0;
  let highest: string | undefined,
    peak = 0;
  for (const id of images) {
    const item = data[id];
    if (!item?.total) continue;
    read++;
    total += item.total;
    changed += item.changed;
    const rate = item.changed / item.total;
    if (rate > peak) {
      highest = id;
      peak = rate;
    }
  }
  return { read, total, changed, highest, peak };
}

const recent = new Map<string, Readings>();
function rememberReadings(key: string, values: Readings) {
  if (recent.size >= 32) recent.delete(recent.keys().next().value!);
  recent.set(key, values);
}

export function ChangeProfile({
  pairs,
  base,
  run,
  before,
  output,
  unit,
  current,
  onPick,
  channel,
  plane,
}: {
  channel?: number;
  plane?: number;
  pairs: Pair[];
  base: string;
  run: string;
  before: string;
  output: string;
  unit: Unit;
  current: string;
  onPick: (id: string) => void;
}) {
  const { ids, names, heavy } = useMemo(() => {
    const names = new Map<string, string>();
    let elements = 0;
    for (const p of pairs) {
      if (p.failed || p.missing) continue;
      names.set(p.image.image_id, p.image.name);
      const shape = p.right?.outputs[output]?.shape;
      if (shape) elements += (plane == null ? shape : shape.slice(-2)).reduce((n, d) => n * d, 1);
    }
    return { ids: [...names.keys()], names, heavy: elements > 96_000_000 || names.size > 160 };
  }, [pairs, output, plane]);
  const path = base + "/outcomes/" + encodeURIComponent(run) + "/changes";
  const cacheKey = JSON.stringify([path, before, output, unit, ids, channel, plane]);
  const [state, setState] = useState<{ key: string; counts?: Readings; failed?: boolean }>();
  const [request, ask] = useState(0);
  const pending = heavy && !request && !recent.has(cacheKey);
  useEffect(() => {
    if (pending || recent.has(cacheKey)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      async function measure() {
        const counts: Readings = {};
        try {
          for (let i = 0; i < ids.length; i += 12) {
            const batch = ids.slice(i, i + 12);
            const data = await api<Readings>(path, {
              body: { against: before, images: batch, output, unit, channel, plane },
              signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            Object.assign(counts, data);
          }
          rememberReadings(cacheKey, counts);
          setState({ key: cacheKey, counts });
        } catch {
          if (!controller.signal.aborted) setState({ key: cacheKey, failed: true });
        }
      }
      void measure();
    }, 175);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [before, path, output, unit, channel, plane, ids, cacheKey, pending, request]);
  const status = state?.key === cacheKey ? state : undefined;
  const readings = status?.counts ?? recent.get(cacheKey);
  if (!readings) {
    if (pending || status?.failed)
      return (
        <button
          type="button"
          className="text-small text-action underline"
          onClick={() => {
            setState(undefined);
            ask((n) => n + 1);
          }}
        >
          {t(status?.failed ? "changes.retry" : "changes.measure")}
        </button>
      );
    return (
      <span role="status" className="text-small text-muted-foreground">
        {t("changes.busy")}
      </span>
    );
  }
  const { read, changed, total, highest, peak } = rateSummary(ids, readings);
  if (!total) return <span className="text-small text-muted-foreground">{t("changes.none")}</span>;
  const unitLabel = t(unit === "pixels" ? "changes.pixels" : "changes.elements");
  const info = (id: string) => {
    const v = readings[id];
    return (
      (names.get(id) ?? "") +
      " · " +
      (v
        ? t("changes.detail", {
            part: v.changed.toLocaleString(),
            total: v.total.toLocaleString(),
            unit: unitLabel,
            percent: changePercent(v.changed / v.total),
          })
        : t("changes.unavailable"))
    );
  };
  return (
    <div
      className="flex max-w-full flex-wrap items-center gap-2 text-small tabular-nums"
      data-change-profile={unit}
    >
      <span
        title={t("changes.detail", {
          part: changed.toLocaleString(),
          total: total.toLocaleString(),
          unit: unitLabel,
          percent: changePercent(changed / total),
        })}
      >
        {t("changes.share", { unit: unitLabel })}{" "}
        <b className="text-body">{changePercent(changed / total)}</b>
      </span>
      {read < ids.length && (
        <span className="text-processing-ink">
          {t("changes.skipped", { n: ids.length - read })}
        </span>
      )}
      {ids.length > 1 && ids.length <= 120 && (
        <div
          role="group"
          aria-label={t("changes.byImage")}
          className="flex h-8 w-[clamp(8rem,15vw,18rem)] gap-px border-b border-line"
        >
          {ids.map((id) => {
            const stat = readings[id];
            return (
              <button
                key={id}
                type="button"
                title={info(id)}
                aria-label={info(id)}
                aria-pressed={id === current}
                onClick={() => onPick(id)}
                className="relative min-w-0 flex-1 rounded-sm bg-hover hover:bg-selected aria-pressed:outline aria-pressed:outline-action"
              >
                {stat ? (
                  <span
                    className="absolute inset-x-[16%] bottom-0 rounded-t-sm bg-action/80"
                    style={{
                      height: (peak ? (100 * stat.changed) / stat.total / peak : 0) + "%",
                      minHeight: stat.changed ? 1 : 0,
                    }}
                  />
                ) : (
                  <span className="text-muted-foreground">–</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {highest && ids.length > 1 && (
        <button
          type="button"
          className="max-w-56 truncate text-action underline"
          data-change-highest={highest}
          title={info(highest)}
          onClick={() => onPick(highest)}
        >
          {t("changes.largest", { name: names.get(highest)!, percent: changePercent(peak) })}
        </button>
      )}
    </div>
  );
}
