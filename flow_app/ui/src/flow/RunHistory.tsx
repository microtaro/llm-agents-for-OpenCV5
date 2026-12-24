import { useExampleText } from "@/i18n/exampleText";
import { useState, type ReactNode, type Ref } from "react";
import { ChevronRight } from "lucide-react";
import { useReportSections } from "@/lib/viewState";
import type { Loaded } from "@/lib/useApi";
import type { PlanRef, ReportTab, ReportSelection } from "@/lib/route";
import { ReportOverview } from "./ReportOverview";
import { DevelopmentHistory } from "./DevelopmentHistory";
import "./report.css";
import { t } from "@/i18n";
import { StudyProgress } from "./StudyPanel";
import { StudyReview, type StudyNavigation } from "./StudyReview";
import type { DatasetImage } from "@/api/types";
import type { OpenRecord } from "./ReviewExamples";
import type { StudyView } from "./flowStudy";
import type { FlowRun, Shown } from "./flowData";
import { matchesVersion } from "./runPlan";
import type { RunOption } from "./outcomes";
import { runName } from "./outcomes";

const link =
  "inline-flex cursor-pointer items-center gap-1 text-small font-medium text-action hover:underline";

export function RunHistory({
  context,
  onPlan,
  runs,
  toolbar,
  back,
  open,
  error,
  current,
  shown,
  write,
  loading,
  problem,
  alerts,
  comparison,
  evidence,
  latestOutput,
  pick,
  locate,
  images,
  imageId,
  tab,
  options,
  report,
  assessment,
  defaultReport,
  visibleReport,
  navigate,
}: StudyNavigation & {
  context: StudyView;
  onPlan: (ref: PlanRef) => void;
  runs: FlowRun[];
  toolbar: ReactNode;
  back: ReactNode;
  open: OpenRecord;
  images: DatasetImage[];
  imageId?: string | null;
  tab: ReportTab;
  options: Loaded<{ runs: RunOption[] }>;
  report?: string;
  assessment?: number;
  defaultReport?: string;
  visibleReport?: Ref<ReportSelection>;
  navigate: (tab: ReportTab, id?: string, assessment?: number, follow?: boolean) => void;
  error?: string;
  current: FlowRun | null;
  shown: Shown | null;
  write?: number | null;
  loading: boolean;
  problem?: string | null;
  alerts: ReactNode;
}) {
  const section = useReportSections(context.dataset + ".history");
  const [filter, setFilter] = useState("all");
  const [expand, setExpand] = useState(false);
  const word = useExampleText();
  const { study: s } = context;
  const history = new Map(runs.map((r) => [r.id, r]));
  const all = options.previous ? [] : (options.data?.runs ?? []);
  const latest = all.find((r) => r.id === current?.id);
  const active = all.find((r) => r.id === report);
  const defaultRun = all.find((r) => r.id === defaultReport);
  const historical = !!active && !matchesVersion(active, shown, write);

  const compared = active && !historical ? active : latest;
  const visible = all.filter(
    (r) =>
      filter === "all" ||
      (filter === "version" && matchesVersion(r, shown, write)) ||
      (filter === "ai" && history.get(r.id)?.started_by.startsWith("agent:")) ||
      (filter === "trials" && (r.way || r.moved?.length)),
  );
  const trail = tab === "history";
  const message =
    (trail ? undefined : error) ?? options.error?.message ?? (trail ? undefined : problem);
  return (
    <main
      key={tab}
      className="min-h-0 flex-1 overflow-y-auto bg-surface text-body min-[650px]:[scrollbar-gutter:stable]"
      data-run-history
    >
      <div className="report-shell space-y-3 px-3 py-3 sm:px-4" data-history-content>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {back}
          <h1 className="m-0 text-title font-semibold">
            {t(trail ? "report.tab.history" : "runs.screen")}
          </h1>
          {!trail && toolbar}
          {!trail && alerts}
        </div>
        {message && (
          <p role="alert" className="text-failed">
            {message}
          </p>
        )}
        {!trail && context.error && (
          <p role="alert" className="text-failed">
            {context.error}
          </p>
        )}
        {!trail && (
          <nav className="report-tabs" aria-label={t("report.tabs")}>
            {(["overview", "parameters"] as const).map((key) => (
              <button
                key={key}
                type="button"
                data-report-tab={key}
                aria-pressed={key === tab}
                onClick={() => {
                  if (key !== tab) navigate(key, report);
                }}
              >
                {t(`report.tab.${key}`)}
              </button>
            ))}
          </nav>
        )}
        {!trail && current && current.state !== "done" && (
          <div role="status" className="text-processing-ink">
            {t(current.state === "running" ? "flow.running" : "flow.summary.aborted")}
          </div>
        )}
        {!trail && historical && (
          <div className="text-small text-processing-ink">
            {t("report.past")}{" "}
            {(tab !== "overview" || !defaultRun) && (
              <button type="button" className={link} onClick={() => navigate("overview")}>
                {t("report.onlyCurrent")}
              </button>
            )}
          </div>
        )}
        {tab === "overview" &&
          (options.loading || options.previous || loading ? (
            <div role="status">{t("flow.loading")}</div>
          ) : report ? (
            <ReportOverview
              visibleReport={visibleReport}
              key={report + "/" + (assessment ?? "")}
              dataset={context.dataset}
              run={report}
              runs={all}
              images={images}
              open={open}
              latest={latest}
              defaultRun={defaultRun}
              assessment={assessment}
              pick={historical ? undefined : pick}
              select={(id, choice) => navigate("overview", id, choice, !!id && id !== report)}
            />
          ) : (
            <section className="rounded-lg border border-line bg-sheet p-5">
              <h2 className="mb-2 text-title font-semibold">
                {t(current ? "report.noFinal" : "runs.none")}
              </h2>
              <p>{t("report.pending")}</p>
              {s?.goal && (
                <p className="mt-3 whitespace-pre-line text-muted-foreground">{word(s.goal)}</p>
              )}
            </section>
          ))}
        {tab === "parameters" && shown === null && <p>{t("report.noTrials")}</p>}
        {tab === "parameters" && shown !== null && (
          <StudyReview
            key={String(shown) + "-" + s?.write}
            {...{
              context,
              comparison,
              evidence,
              latestOutput,
              pick,
              locate,
              images,
              imageId,
              open,
            }}
            current={compared?.id}
            currentNumber={compared?.record_number}
            assessment={compared?.id === report ? assessment : compared?.assessment_id}
          />
        )}
        {tab === "history" && (
          <DevelopmentHistory
            key={context.dataset}
            dataset={context.dataset}
            onPlan={onPlan}
            compare={open}
            select={(id, choice) => navigate("overview", id, choice, true)}
          />
        )}
        {tab === "history" && s && (
          <details {...section("progress")} className="border-t border-line pt-2 text-body">
            <summary className={link}>
              {t("report.latestHistory")}　
              {latest?.record_number != null && t("report.record", { n: latest.record_number })} ▾
            </summary>
            <div className="mt-2 rounded-lg border border-line bg-sheet p-3">
              <StudyProgress
                context={{ ...context, compare: pick }}
                params={() => navigate("parameters", report, assessment, true)}
              />
            </div>
          </details>
        )}
        {tab === "history" && (
          <details {...section("runs")} className="mt-3 space-y-3 border-t border-line pt-2">
            <summary className={link}>{t("work.allRuns", { n: all.length })} ▾</summary>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-title font-semibold">
                {t("runs.history")}{" "}
                <span className="text-small text-muted-foreground">{visible.length}</span>
              </h2>
              <select
                className="rounded-md border border-line bg-sheet px-2 py-1 text-body"
                aria-label={t("runs.filter")}
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setExpand(false);
                }}
              >
                {["all", "version", "ai", "trials"].map((key) => (
                  <option key={key} value={key}>
                    {t(`runs.filter.${key}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-sheet">
              {!visible.length && (
                <p className="p-4 text-muted-foreground">
                  {t(options.loading ? "flow.loading" : "runs.noHistory")}
                </p>
              )}
              {visible.slice(0, expand ? undefined : 12).map((r) => {
                const saved = history.get(r.id);
                const verdict = s?.history.find((h) => h.run === r.id);
                const author =
                  r.moved?.length || r.way
                    ? "trials"
                    : saved?.started_by.startsWith("agent:")
                      ? "ai"
                      : saved?.started_by === "person"
                        ? "person"
                        : "saved";
                return (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-selected"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 basis-72 cursor-pointer items-center gap-3 text-left"
                      onClick={() =>
                        r.trial_id
                          ? open(r.id, r.before)
                          : navigate("overview", r.id, undefined, true)
                      }
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <span className="font-medium text-ink">{runName(r)}</span>
                          <span className="text-small text-muted-foreground">
                            {t(`runs.author.${author}`)}
                          </span>
                          {verdict && (
                            <span
                              className={
                                "text-small " +
                                (verdict.status === "verified"
                                  ? "text-annotated-ink"
                                  : "basis-attention")
                              }
                            >
                              {t(`study.phase.${verdict.status}`)}
                            </span>
                          )}
                        </div>
                        {r.reason && author !== "trials" && (
                          <div
                            className="mt-1 truncate text-small text-muted-foreground"
                            title={word(r.reason)}
                          >
                            {word(r.reason)}
                          </div>
                        )}
                      </div>
                      <span className={r.failed ? "text-failed" : "text-muted-foreground"}>
                        {t("runs.completed", { n: r.images - r.failed, total: r.images })}
                      </span>
                      <ChevronRight size={16} className="shrink-0 text-action" />
                    </button>
                    {!r.trial_id && (
                      <button type="button" className={link} onClick={() => open(r.id, "")}>
                        {t("report.historyDetail")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {visible.length > 12 && (
              <button className={link} onClick={() => setExpand(!expand)}>
                {t(expand ? "runs.less" : "runs.more")}
              </button>
            )}
          </details>
        )}
      </div>
    </main>
  );
}
