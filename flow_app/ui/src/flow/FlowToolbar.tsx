import type { ReactNode } from "react";
import { t } from "@/i18n";
import type { FlowRoute } from "@/lib/route";
import { FlowResearch } from "./FlowResearch";
import { PythonExport } from "./PythonExport";
import { RunChecks, type CheckSource } from "./RunChecks";
import {
  failuresBySteps,
  nodeOf,
  type FlowRun,
  type FlowOverview,
  type Shown,
  type ProgramAvailability,
} from "./flowData";
import type { FlowGraph, GraphNode } from "./flowGraph";
import type { FlowMode } from "./flowPage";

export function VersionPicker({
  overview,
  historical,
  shown,
  onPick,
}: {
  overview: FlowOverview;
  historical?: boolean;
  shown: Shown;
  onPick: (value: Shown) => void;
}) {
  const { draft, proposals, versions } = overview;
  const options: { value: Shown; label: string }[] = [];
  if (draft)
    options.push({
      value: "draft",
      label: draft.from_revision
        ? t("flow.draft.from", { revision: draft.from_revision })
        : t("flow.draft"),
    });
  for (const proposal of proposals)
    options.push({
      value: `worker:${proposal.draft}`,
      label: t("flow.draft.worker", { worker: t(`agent.${proposal.draft}`) }),
    });
  for (const v of [...versions].reverse())
    options.push({
      value: v.revision,
      label:
        t("flow.version", { revision: v.revision }) +
        (v.parent ? t("flow.version.from", { parent: v.parent }) : ""),
    });
  if (!options.length) return historical ? <span>{t("flow.draft.reply")}</span> : null;
  if (!historical && options.length === 1 && options[0].value === shown)
    return <span className="text-small text-muted-foreground">{options[0].label}</span>;
  return (
    <label className="flex items-center gap-1.5 text-body">
      <span className="text-muted-foreground">{t("flow.shown.label")}</span>
      <select
        className="max-w-[min(17rem,53vw)] rounded-md border border-line bg-sheet px-2 py-0.5 text-body"
        value={historical ? "reply" : shown}
        onChange={(e) => onPick(options[e.target.selectedIndex - (historical ? 1 : 0)].value)}
      >
        {historical && (
          <option value="reply" disabled>
            {t("flow.draft.reply")}
          </option>
        )}
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function FlowToolbar({
  route,
  mode,
  explain,
  onMode,
  version,
  inUse,
  run,
  checks,
  graph,
  availability,
  layout,
}: {
  route: FlowRoute;
  mode?: FlowMode;
  explain?: boolean;
  onMode: (mode: FlowMode) => void;
  version: ReactNode;
  inUse: boolean;
  run: FlowRun | null;
  checks?: CheckSource;
  graph: FlowGraph | null;
  availability?: ProgramAvailability;
  layout?: ReactNode;
}) {
  return (
    <div className="flow-toolbar flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-surface px-4 py-1.5">
      {mode && (
        <div
          role="group"
          aria-label={t("flow.screen")}
          className="inline-flex items-center rounded-md border border-line bg-sheet text-small"
        >
          {(["compare", "view", "links", "steps"] as const)
            .filter((k) => {
              if (k === "compare") return !!graph?.sections?.length;
              if (k === "view") return explain;

              return k !== "links" || !explain || mode === "links";
            })
            .map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={mode === k}
                title={t(`flow.view.${k}Title`)}
                onClick={() => {
                  if (mode !== k) onMode(k);
                }}
                className="cursor-pointer rounded px-2.5 py-1 text-muted-foreground hover:text-action aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-action"
              >
                {t(
                  k === "compare"
                    ? "logic.compare"
                    : k === "steps"
                      ? "flow.view.steps"
                      : k === "view"
                        ? "logic.view"
                        : "logic.links",
                )}
              </button>
            ))}
        </div>
      )}
      {version}
      {inUse && <b className="text-small text-action">{t("out.inUse")}</b>}
      {checks && <RunChecks source={checks} />}
      {run ? (
        <span className="flow-metrics min-h-[1lh] text-small text-muted-foreground">
          <RunSummary run={run} graph={graph} />
        </span>
      ) : (
        <FlowStage availability={availability} />
      )}
      <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
        {layout}
        <FlowResearch datasetId={route.datasetId} route={route} />
        {availability?.actions.python && (
          <PythonExport
            base={`/v1/datasets/${route.datasetId}/flow`}
            path={availability.actions.python.path}
            refs={graph?.nodes.filter((n) => n.kind === "input" && n.constant).length}
          />
        )}
      </div>
    </div>
  );
}

function FlowStage({ availability }: { availability?: ProgramAvailability }) {
  if (!availability) return null;
  const { state, filled, total } = availability.assembly;
  if (
    state === "missing" ||
    state === "invalid" ||
    (state === "ready" && !availability.actions.run)
  )
    return null;
  return (
    <span
      className="rounded-full border border-border px-2 py-0.5 text-small"
      data-assembly={state}
      title={t(`flow.stage.${state}.tip`)}
    >
      {t(`flow.stage.${state}`, { filled, total })}
    </span>
  );
}

function RunSummary({ run, graph }: { run: FlowRun; graph: FlowGraph | null }) {
  if (run.state === "running") return <span>{t("flow.running")}</span>;
  if (run.state === "failed")
    return <span className="text-failed">{t("flow.summary.aborted")}</span>;
  const results = run.results ?? [];
  const where = graph
    ? failuresBySteps(results)
        .map(({ refs, count }) =>
          t("flow.summary.step", {
            name: stepName(nodeOf(graph, refs), refs),
            count,
          }),
        )
        .join(" · ")
    : "";
  const average = results.length ? results.reduce((sum, r) => sum + r.ms, 0) / results.length : 0;
  return (
    <span className="text-body tabular-nums">
      {run.availability && run.availability.coverage !== "all" && (
        <span className="text-processing-ink" data-coverage={run.availability.coverage}>
          {t(`flow.summary.${run.availability.coverage}`, { total: run.availability.total })} ·{" "}
        </span>
      )}
      {t("flow.summary", {
        images: results.length,
        ok: results.length - run.failed,
        failed: run.failed,
      })}
      {where && <span className="text-failed"> · {t("flow.summary.where", { steps: where })}</span>}
      <span className="text-muted-foreground">
        {" "}
        · {t("flow.summary.time", { ms: Math.round(average) })}
      </span>
    </span>
  );
}

function stepName(node: GraphNode | null, refs: string[]): string {

  if (!refs.length) return t("flow.summary.unknown");
  if (!node) return refs.join(", ");
  return node.kind === "step" ? node.function : node.name;
}
