import { useExampleText } from "@/i18n/exampleText";
import { useContext, useEffect, useRef, useState } from "react";
import { t, when } from "@/i18n";
import { TrialDifferences } from "./TrialDifferences";
import { PictureZoom } from "@/components/PictureZoom";
import { useApi } from "@/lib/useApi";
import { movedKey, parameterLabel } from "./flowRanges";
import type { KeptSweep } from "./flowSweep";
import {
  StudyContext,
  type StudyView,
  type Parameter,
  type Inspection,
  aiValue,
  restorable,
  parameterTrials,
  scopedParameters,
} from "./flowStudy";
import { type SweepColumn, sweepTrend } from "./sweepTrend";
import { displayNumber } from "./preview";

const action =
  "cursor-pointer rounded-md border border-line bg-sheet px-2 py-1 text-small font-medium text-action hover:border-action";
const muted = "text-small text-muted-foreground";
const link = "cursor-pointer text-small font-medium text-action hover:underline";

export function AIReset({ at, arg }: { at?: string; arg?: string }) {
  const context = useContext(StudyContext);
  if (!context) return null;
  const params = restorable(scopedParameters(context.study, at, arg), context.moved);
  if (!params.length || (at && !arg && params.length === 1)) return null;
  return (
    <button type="button" className={link} onClick={() => context.restore(at, arg)}>
      {t(
        !at
          ? "study.resetAll"
          : !arg
            ? "study.resetStep"
            : params[0].adjusted
              ? "study.resetAI"
              : "study.resetInitial",
      )}
    </button>
  );
}

export function SavedReset({ at, arg, undo }: { at: string; arg: string; undo: () => void }) {
  const context = useContext(StudyContext);
  const p = scopedParameters(context?.study ?? null, at, arg)[0];
  if (p && p.value === aiValue(p)) return null;
  return (
    <button type="button" className={link} onClick={undo}>
      {t("flow.args.back")}
    </button>
  );
}

export function useArgumentFocus(at: string, arg: string) {
  const context = useContext(StudyContext);
  const ref = useRef<HTMLDivElement>(null);
  const target = context?.focus === movedKey(at, arg);
  useEffect(() => {
    if (!target || !ref.current) return;
    const el = ref.current;
    const frame = requestAnimationFrame(() => {
      el.scrollIntoView({ block: "center", inline: "nearest" });
      el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return {
    ref,
    "data-argument": at + "." + arg,
    "data-review-target": target || undefined,
    tabIndex: target ? -1 : undefined,
  };
}

export function ParameterSource({ at, arg }: { at: string; arg: string }) {
  const context = useContext(StudyContext);
  if (!context?.study) return null;
  const p = scopedParameters(context.study, at, arg)[0];
  if (!p)
    return context.focus === movedKey(at, arg) ? (
      <button type="button" className={link} onClick={() => context.inspect(at, arg)}>
        {t("review.compare")} ›
      </button>
    ) : null;
  const values = measuredSettings(p);
  const base = aiValue(p);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
      {base !== undefined && (
        <span className="text-ink">
          {t(p.adjusted ? "study.ai" : "study.initial")} <b>{base}</b>
        </span>
      )}
      {values.length ? (
        <button type="button" className={link} onClick={() => context.inspect(at, arg)}>
          {t("study.range", { low: values[0], high: values.at(-1)!, count: values.length })} ·{" "}
          {t("diff.history", { n: p.trials?.length ?? 0 })} ›
        </button>
      ) : (
        <span className={muted}>{t("study.untried")}</span>
      )}
      {!!p.adjusted?.good.length && (
        <span>
          {t("study.good")} {p.adjusted.good.join(", ")}
        </span>
      )}
      <AIReset at={at} arg={arg} />
    </div>
  );
}

function measuredSettings(param: Parameter) {
  return [...new Set(param.trials?.flatMap((s) => s.tested))].sort((a, b) => a - b);
}

function Inspected({ pictures }: { pictures?: Inspection[] }) {
  if (!pictures?.length) return null;
  return (
    <details>
      <summary className={link}>{t("study.inspections", { n: pictures.length })}</summary>
      <ul className="mt-2 list-none space-y-1 pl-0 text-small">
        {pictures.map((i) => (
          <li className="break-words" key={JSON.stringify(i)}>
            <b>{i.output}</b> · {i.name}
            {i.item > 0 && " · #" + (i.item + 1)}
            {i.channel != null && " · ch " + i.channel}
            {" · "}
            {i.box ? t("study.crop", { coords: i.box.join(", ") }) : t("study.full")}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function StudyProgress({ context, params }: { context: StudyView; params: () => void }) {
  const word = useExampleText();
  const { study: s } = context;
  if (!s) return <div role="status">{context.error ?? t("flow.loading")}</div>;
  const final = s.history.find((r) => r.id === s.current_assessment);
  const adjusted = s.parameters.filter((p) => p.adjusted).length;
  const tried = s.parameters.filter((p) => p.trials?.some((trial) => trial.tested.length));
  const skip = !!final?.no_tuning;
  const steps = [
    [t("study.target"), s.goal || s.outputs?.length ? "recorded" : "unknown"],
    [t("study.first"), s.run ? (s.complete ? "done" : "partial") : "none"],
    [t("research.study"), tried.length ? "measured" : skip ? "na" : "none"],
    [t("study.selected"), adjusted ? "chosen" : skip ? "na" : "none"],
    [
      t("study.recheck"),
      skip
        ? "na"
        : s.complete && s.same_plan && !s.new_trials && adjusted && s.phase !== "manual"
          ? "done"
          : !s.same_plan && s.run
            ? "outdated"
            : "none",
    ],
    [t("study.final"), s.phase === "outdated" ? "outdated" : (final?.status ?? "none")],
  ];
  return (
    <div className="space-y-4">
      <div>
        <h3 className="m-0 text-large font-semibold">{t(`study.phase.${s.phase}`)}</h3>
        {s.goal && <p className="mb-0 whitespace-pre-wrap">{word(s.goal)}</p>}
      </div>
      {!!s.outputs?.length && (
        <div className="space-y-1">
          {s.outputs.map((g) => (
            <div key={g.name} className="border-l-2 border-line pl-3">
              <b>{word(g.name)}</b>　{word(g.description)}
              <div className={muted}>
                {t("sample.check")}　{word(g.check)}
              </div>
            </div>
          ))}
        </div>
      )}
      <ol className="m-0 list-none p-0">
        {steps.map(([label, state], i) => (
          <li key={label} className="flex flex-wrap items-baseline gap-2 border-b border-line py-2">
            <span className={muted}>0{i + 1}</span>
            {label}
            {i === 2 && (
              <button type="button" className={link} onClick={params}>
                {t("study.show", { count: tried.length })} ›
              </button>
            )}
            <span
              className={
                "ml-auto " +
                (state === "none"
                  ? "text-muted-foreground"
                  : state === "hold" || state === "partial" || state === "outdated"
                    ? "text-processing-ink"
                    : "font-medium")
              }
            >
              {state === "chosen"
                ? t("study.parameters", { count: adjusted })
                : t(`study.status.${state}`)}
            </span>
          </li>
        ))}
      </ol>
      <Inspected pictures={s.inspections} />
      {s.review && (
        <div>
          <b>{t("study.observed", { n: s.findings ?? 0 })}</b>
          <p className="mb-0 mt-1">{s.review.reason}</p>
        </div>
      )}
      {final && (
        <div className="space-y-1">
          <b>{t("study.evidence")}</b>
          {!!final.checked_outputs.length && (
            <div className={muted}>
              {t("study.checked")} {final.checked_outputs.join(", ")}
            </div>
          )}
          <div>{final.evidence}</div>
          <div>{final.no_tuning}</div>
          {final.remaining && (
            <div className="text-processing-ink">
              {t("study.remaining")}　{final.remaining}
            </div>
          )}
        </div>
      )}
      {s.history.some((h) => h !== final) && (
        <details>
          <summary className={link}>{t("study.previous")}</summary>
          {s.history
            .filter((h) => h !== final)
            .map((h) => (
              <div className="mt-2 border-t border-line pt-2" key={h.id}>
                <b>
                  {h.at.slice(0, 10)} · {t("out.writeId", { n: h.write })} ·{" "}
                  {t(`study.status.${h.status}`)}
                </b>
                <div>{h.evidence}</div>
                <Inspected pictures={h.inspections} />
                {h.choices.map((c) => (
                  <div key={c.trial_id}>
                    <button
                      type="button"
                      className={link}
                      onClick={() => context.compare(c.trial_id)}
                    >
                      {c.chosen ?? t("study.status.hold")} ›
                    </button>{" "}
                    {c.reason}
                  </div>
                ))}
                {h.remaining}
              </div>
            ))}
        </details>
      )}
    </div>
  );
}

function Chart({ context, sweep }: { context: StudyView; sweep: KeptSweep }) {
  const { data, previous } = useApi<{ rows: SweepColumn[] }>(
    "/v1/datasets/" + context.dataset + "/flow/sweeps/" + sweep.id + "/matrix",
  );
  const [selected, setSelected] = useState("");
  const rows = previous ? [] : (data?.rows ?? []);
  const keys = [
    ...new Set(rows.flatMap((r) => r.cells.flatMap((c) => Object.keys(c.values ?? {})))),
  ];
  const plots = keys.flatMap((key) => {
    const trend = sweepTrend(rows, key);
    return trend ? [{ key, trend }] : [];
  });
  const target = sweep.sheet?.show ?? sweep.tiles?.show;
  const plot =
    plots.find((p) => p.key === selected) ??
    plots.find((p) => p.key === target) ??
    (!target ? plots[0] : undefined);
  const points = plot
    ? rows.map((r, i) => ({ x: r.value, y: plot.trend.values[i] }))
    : sweep.values.map((r) => ({ x: r.value, y: r.changed }));
  const min = Math.min(0, ...points.map((p) => p.y)),
    max = Math.max(0, ...points.map((p) => p.y));
  const pos = (v: number) => (100 * (v - min)) / (max - min || 1);
  return (
    <div className="space-y-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        {plot ? (
          <>
            <select
              className="max-w-full rounded border border-line bg-sheet p-1"
              aria-label={t("study.metric")}
              value={plot.key}
              onChange={(e) => setSelected(e.target.value)}
            >
              {plots.map((p) => (
                <option key={p.key}>{p.key}</option>
              ))}
            </select>
            <span className={muted}>
              {t(`study.unit.${plot.trend.unit}`)} · {t("study.images", { n: plot.trend.count })}
            </span>
          </>
        ) : (
          <span>{t("study.changed")}</span>
        )}
      </div>
      <div className="flex gap-1 overflow-x-auto py-1 tabular-nums">
        {points.map(({ x, y }) => (
          <div key={x} className="min-w-14 flex-1 text-center text-small">
            <span>{displayNumber(y)}</span>
            <div className="relative my-1 h-16 border-b border-line">
              <div
                className="absolute inset-x-0 border-t border-line"
                style={{ bottom: pos(0) + "%" }}
              />
              <div
                className="absolute inset-x-[25%] rounded-sm bg-action"
                style={{
                  bottom: pos(Math.min(y, 0)) + "%",
                  height: Math.abs(pos(y) - pos(0)) + "%",
                }}
              />
            </div>
            <b>{x}</b>
          </div>
        ))}
      </div>
      <div className={muted}>{t("study.axis", { arg: parameterLabel(sweep) })}</div>
    </div>
  );
}

function Decision({ param }: { param?: Parameter }) {
  if (!param) return null;
  const chosen = param.adjusted;
  const all = measuredSettings(param);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-3">
        {param.initial !== undefined && (
          <span>
            {t(param.baseline ? "study.baseline" : "study.initial")} <b>{param.initial}</b>
          </span>
        )}
        {chosen && (
          <span>
            {t("study.ai")} <b className="text-action">{chosen.value}</b>
          </span>
        )}
        <span>
          {t("study.saved")} <b>{param.value}</b>
        </span>
      </div>
      {!!all.length && (
        <div className={muted}>
          {t("study.tried")}　{all.join(", ")}
        </div>
      )}
      {!!chosen?.good.length && (
        <div>
          {t("study.good")}　{chosen.good.join(", ")}
        </div>
      )}
      {chosen?.reason && <p className="m-0 leading-relaxed">{chosen.reason}</p>}
    </div>
  );
}

export function TrialDetails({
  context,
  id,
  request,
}: {
  context: StudyView;
  id?: string;
  request: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [raw, choose] = useState(id);
  const missing = expanded && raw && !context.sweeps.some((s) => s.id === raw);
  const read = useApi<{ sweeps: KeptSweep[] }>(
    missing
      ? `/v1/datasets/${context.dataset}/flow/sweeps?trial_id=${encodeURIComponent(raw!)}`
      : null,
  );
  const older = missing && !read.previous ? (read.data?.sweeps ?? []) : [];
  return (
    <details
      className="mt-3 border-t border-line pt-2"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary className={link}>{t("review.raw")} ▾</summary>
      {expanded && (
        <div className="mt-2 rounded-lg border border-line bg-sheet p-3">
          <StudyPanel
            context={{
              ...context,
              focus: undefined,
              sweeps: [...context.sweeps, ...older],
              error: read.error?.message ?? context.error,
              loadingSweeps: context.loadingSweeps || read.loading || read.previous,
            }}
            request={request}
            comparison={raw}
            onChoose={choose}
          />
        </div>
      )}
    </details>
  );
}

function StudyPanel({
  context,
  request,
  comparison,
  onChoose: choose,
}: {
  context: StudyView;
  request: () => void;
  comparison?: string;
  onChoose: (id: string) => void;
}) {
  const { sweeps, study, focus } = context;
  const word = useExampleText();
  const [source, setScope] = useState<"ai" | "all">();
  if (!study) return <div role="status">{context.error ?? t("flow.loading")}</div>;
  const ai = sweeps.filter((s) => study.ranges.includes(s.id));
  const loaded = new Set(ai.map((s) => s.id));
  const earlier = study.parameters.flatMap((p) =>
    (p.trials ?? []).filter((a) => !loaded.has(a.trial_id)).map((a) => ({ p, a })),
  );
  const scope = source ?? (comparison && !study.ranges.includes(comparison) ? "all" : "ai");
  const shown = scope === "all" ? sweeps : ai;
  const groups = parameterTrials(shown);
  const sweep = comparison
    ? shown.find((s) => s.id === comparison)
    : (shown.find((s) => movedKey(s.at, s.arg) === focus) ?? shown[0]);
  const param = study?.parameters.find((p) => p.at === sweep?.at && p.arg === sweep?.arg);
  const review = study?.history.flatMap((h) => h.choices).find((c) => c.trial_id === sweep?.id);
  const sheet = sweep?.sheet;
  const series = groups.find((group) => sweep && group.includes(sweep)) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="rounded-md border border-line bg-sheet px-2 py-1"
          aria-label={t("study.source")}
          value={scope}
          onChange={(e) => {
            setScope(e.target.value === "all" ? "all" : "ai");
            choose("");
          }}
        >
          <option value="ai">
            {t("study.mine")} ({study.ranges.length})
          </option>
          <option value="all">
            {t("study.all")} ({sweeps.length})
          </option>
        </select>
        {!!shown.length && (
          <select
            className="min-w-0 max-w-full flex-1 rounded-md border border-line bg-sheet px-2 py-1"
            aria-label={t("study.focused")}
            value={series[0]?.id ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            {!sweep && (
              <option value="" disabled>
                {t("study.focused")}
              </option>
            )}
            {groups.map((group) => {
              const s = group[0];
              return (
                <option key={s.id} value={s.id}>
                  {s.step?.section?.name && word(s.step.section.name)} {s.at}{" "}
                  {s.step?.call?.split("/")[0]} {parameterLabel(s)} ·{" "}
                  {t("diff.history", { n: group.length })}
                </option>
              );
            })}
          </select>
        )}
      </div>
      {!!earlier.length && !context.loadingSweeps && scope === "ai" && (
        <select
          className="max-w-full rounded-md border border-line bg-sheet px-2 py-1 text-small"
          aria-label={t("diff.older")}
          value=""
          onChange={(e) => choose(e.target.value)}
        >
          <option value="" disabled>
            {t("diff.older")} ({earlier.length})
          </option>
          {earlier.map(({ p, a }) => (
            <option key={a.trial_id} value={a.trial_id}>
              {p.at} {parameterLabel(p)} · {when(a.tried_at)} · {a.tested.join(", ")}
            </option>
          ))}
        </select>
      )}
      {!!comparison && !sweep && (
        <p role="status" className={muted}>
          {context.error ?? t(context.loadingSweeps ? "flow.loading" : "diff.absent")}
        </p>
      )}
      {!study.ranges.length && scope !== "all" && (
        <div className="space-y-3 rounded-md bg-surface p-3">
          <p className="m-0">{t("study.empty")}</p>
          <button type="button" className={action} onClick={request}>
            {t("study.ask")}
          </button>
        </div>
      )}
      {sweep && (
        <>
          {ai.includes(sweep) && <Decision param={param} />}
          {series.length > 1 && (
            <details key={"history-" + series[0].id} open={series.length <= 3}>
              <summary className={link}>
                {t("diff.history", { n: series.length })} · {sweep.at} {parameterLabel(sweep)}
              </summary>
              <div className="mt-2 divide-y divide-line rounded border border-line">
                {series.map((s) => (
                  <button
                    type="button"
                    key={s.id}
                    onClick={() => choose(s.id)}
                    aria-pressed={s.id === sweep.id}
                    className="flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-2 text-left text-small hover:bg-surface aria-pressed:bg-selected"
                  >
                    <span className="font-semibold">
                      {s.write_id
                        ? t("out.writeId", { n: s.write_id })
                        : s.revision
                          ? t("out.version", { n: s.revision })
                          : "—"}
                    </span>
                    <span>
                      {when(s.swept_at)} ·{" "}
                      {s.swept_by.startsWith("agent:") ? "AI" : t("study.person")}
                    </span>
                    <span>{t("study.reference", { n: s.now })}</span>
                    <span className="text-action">{s.values.map((v) => v.value).join(", ")}</span>
                  </button>
                ))}
              </div>
            </details>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <b>{t("study.trial")}</b>
            <span className={muted}>
              {when(sweep.swept_at)} ·{" "}
              {sweep.swept_by.startsWith("agent:") ? "AI" : t("study.person")}
            </span>
            <span className={muted}>
              {t("study.reference", { n: sweep.now })} · {t("study.images", { n: sweep.images })}
            </span>
            <button
              type="button"
              className={action + " ml-auto"}
              onClick={() => context.compare(sweep.id)}
            >
              {t("study.compare")} ›
            </button>
          </div>
          {review && (
            <div>
              {review.criterion}
              {review.reason !== param?.adjusted?.reason && <p className="m-0">{review.reason}</p>}
            </div>
          )}
          {sweep.values.some((v) => v.failed || v.refused?.length) && (
            <div className="text-small text-processing-ink">
              {t("study.failures")}{" "}
              {sweep.values
                .filter((v) => v.failed || v.refused?.length)
                .map((v) => v.value)
                .join(", ")}
            </div>
          )}
          {sweep.holds && (
            <div>{t("flow.args.range", { low: sweep.holds[0], high: sweep.holds[1] })}</div>
          )}
          {!!sweep.probes?.length && (
            <details>
              <summary className={link}>{t("study.probes")}</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {sweep.probes.map((p) => (
                  <span key={p.value} className={p.holds ? "text-ink" : "text-failed"}>
                    {p.value} {p.holds ? "✓" : "×"}
                  </span>
                ))}
              </div>
            </details>
          )}
          <Chart context={context} sweep={sweep} key={"chart-" + sweep.id} />
          {!!sweep.identical_outputs?.length && (
            <p className={muted}>
              {t("diff.all")} {sweep.identical_outputs.map((g) => g.join(", ")).join(" / ")}
            </p>
          )}
          <TrialDifferences
            key={"differences-" + sweep.id}
            dataset={context.dataset}
            sweep={sweep}
          />
          {sheet && (
            <details className="space-y-2">
              <summary className={link}>{t("review.showSheet")}</summary>
              <p className={muted}>
                {t("study.sheet", { n: sheet.images.length, values: sheet.values.join(", ") })}
              </p>
              <PictureZoom
                title={[sweep.at, parameterLabel(sweep), t("review.showSheet")].join(" · ")}
              >
                <img
                  className="w-full rounded border border-line"
                  src={sheet.image}
                  alt={t("review.showSheet")}
                />
              </PictureZoom>
            </details>
          )}
        </>
      )}
    </div>
  );
}
