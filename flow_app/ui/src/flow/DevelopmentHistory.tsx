import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRight, PencilLine } from "lucide-react";
import { t, when } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import { useApi } from "@/lib/useApi";
import { useHistoryList, useReportSections } from "@/lib/viewState";
import type { PlanRef } from "@/lib/route";
import { recordLabel } from "./report";
import { GoalDetails, WorkEntry } from "./ReportBasis";
import type { Activity } from "./development";
import {
  chapters,
  eventKey,
  readHeadings,
  saveHeadings,
  timeline,
  type Event,
  type Headings,
  type PlanEvent,
  type WorkHistory,
} from "./milestones";
import "./history.css";
type Links = {
  dataset: string;
  select: (run: string, edition?: number) => void;
  onPlan: (plan: PlanRef) => void;
  compare: (run: string, before: string) => void;
};
function planName(ref: PlanRef) {
  return "revision" in ref ? t("trail.revision", { n: ref.revision }) : t("trail.draft");
}
function changeName(name: string) {
  if (name === "outputs") return t("plan.item.requirement");
  if (name === "conditions" || name === "other") return t(`trail.${name}`);
  return t(`plan.item.${name}`);
}
function PlanChange({ row, onPlan }: { row: PlanEvent; onPlan: Links["onPlan"] }) {
  const word = useExampleText();
  return (
    <>
      {row.changes.map((c) => (
        <div key={c.field}>
          <b>{changeName(c.field)}</b>
          {c.before || c.after ? (
            <p>
              <span className="text-muted-foreground">
                {word(c.before || "") || t("trail.emptyField")}
              </span>
              {" → "}
              {word(c.after || "") || t("trail.emptyField")}
            </p>
          ) : null}
        </div>
      ))}
      {!row.initial && !row.changes.length && <p>{t("trail.unchanged")}</p>}
      <button type="button" className="review-link" onClick={() => onPlan(row.ref)}>
        {t("trail.openPlan", { name: planName(row.ref) })}
      </button>
    </>
  );
}
function EventRow({ row, marks, links }: { row: Event; marks: Headings; links: Links }) {
  const word = useExampleText();
  const section = useReportSections(links.dataset + ".history")(encodeURIComponent(eventKey(row)));
  const heading = marks[eventKey(row)]?.title;
  const run = row.kind === "report" ? row.runs[0] : undefined;
  const attempt = row.kind === "run" ? row.runs[0] : undefined;
  const title =
    row.kind === "report"
      ? heading || word(row.questions?.[0] || "") || word(row.question || "")
      : "";
  const work = row.kind === "plan" || row.kind === "use" || row.kind === "report" ? null : row;
  return (
    <details className="trail-event" data-kind={row.kind} {...section}>
      <summary>
        <ChevronRight size={16} aria-hidden="true" />
        <time dateTime={row.at}>{when(row.at)}</time>
        <div className="min-w-0 grow">
          {work ? (
            <>
              <div className="trail-meta">
                <b>
                  {work.kind === "judgment"
                    ? t(`work.judgment.${work.decision}`)
                    : work.kind === "goal"
                      ? t(`work.goal.${work.decision ?? "open"}`)
                      : t(`work.${work.kind}`)}
                </b>
                {work.interrupted && (
                  <span className="basis-attention">{t("work.interrupted")}</span>
                )}
                {attempt?.number != null && <span>{recordLabel(attempt.number)}</span>}
                {attempt && (
                  <span>
                    {attempt.state === "done"
                      ? t("runs.completed", {
                          n: attempt.images - attempt.failed,
                          total: attempt.images,
                        })
                      : t(attempt.state === "running" ? "flow.running" : "flow.summary.aborted")}
                  </span>
                )}
                {!!work.variants && <span>{t("work.variants", { n: work.variants })}</span>}
              </div>
              {(work.question || !attempt) && (
                <div className="trail-title">
                  {word(work.question || "") || t("work.noQuestion")}
                </div>
              )}
            </>
          ) : row.kind === "plan" ? (
            <PlanSummary row={row} />
          ) : row.kind === "use" ? (
            <>
              <div className="trail-meta">
                <b>{t(`trail.use.${row.actor}`)}</b>
              </div>
              <div className="trail-title">
                {word(row.note || "") || t("trail.flow", { n: row.revision })}
              </div>
            </>
          ) : (
            <>
              <div className="trail-meta">
                <b>
                  {recordLabel(run?.number)} · {t("work.edition", { n: row.edition ?? 1 })}
                </b>
                <span
                  className={row.decision === "verified" ? "text-annotated-ink" : "basis-attention"}
                >
                  {t(`study.status.${row.decision}`)}
                </span>
                {row.interrupted && (
                  <span className="basis-attention">{t("work.interrupted")}</span>
                )}
                {row.plan && <span>{planName(row.plan)}</span>}
              </div>
              <div className="trail-title">
                {heading && (
                  <PencilLine className="mr-1 inline" size={14} aria-label={t("trail.mine")} />
                )}
                {title}
              </div>
              {row.reason && <div className="trail-remains">{word(row.reason)}</div>}
            </>
          )}
        </div>
      </summary>
      {section.open && (
        <div className="trail-body">
          {work?.kind === "declined" ? (
            <p>{word(work.reason || work.question || "")}</p>
          ) : work ? (
            <GoalDetails entry={work} select={links.select} />
          ) : row.kind === "plan" ? (
            <PlanChange row={row} onPlan={links.onPlan} />
          ) : row.kind === "use" ? (
            <>
              <p>
                {t("trail.flow", { n: row.revision })}
                {row.parent && " · " + t("trail.parentFlow", { n: row.parent })}
              </p>
              {row.run && (
                <button
                  type="button"
                  className="review-link"
                  onClick={() => links.select(row.run!.id)}
                >
                  {recordLabel(row.run.number)}
                </button>
              )}
            </>
          ) : (
            <>
              {row.request && (
                <p>
                  <b>{t("trail.request")}</b>
                  {word(row.request)}
                </p>
              )}
              {row.question && title !== word(row.question || "") && (
                <p>
                  <b>{t("trail.finding")}</b>
                  {word(row.question || "")}
                </p>
              )}
              {row.edit_reason && (
                <p>
                  <b>{t("trail.edit")}</b>
                  {word(row.edit_reason)}
                </p>
              )}
              {row.questions && row.questions.length > (heading ? 0 : 1) && (
                <ul>
                  {row.questions.slice(heading ? 0 : 1).map((q, i) => (
                    <li key={i}>{word(q)}</li>
                  ))}
                </ul>
              )}
              <div className="trail-meta">
                {run && (
                  <span>
                    {t("runs.completed", { n: run.images - run.failed, total: run.images })}
                  </span>
                )}
                {row.flow_revision ? (
                  <span>{t("trail.flow", { n: row.flow_revision })}</span>
                ) : run?.write_id ? (
                  <span>{t("work.edit", { n: run.write_id })}</span>
                ) : null}
                {row.parent_write ? (
                  <span>{t("trail.parentWrite", { n: row.parent_write })}</span>
                ) : row.parent_revision ? (
                  <span>{t("trail.parentFlow", { n: row.parent_revision })}</span>
                ) : null}
              </div>
              <div className="basis-links">
                {run && (
                  <button
                    type="button"
                    className="review-link"
                    onClick={() => links.select(run.id, Number(row.id))}
                  >
                    {t("report.openOverview")}
                  </button>
                )}
                {row.plan && (
                  <button
                    type="button"
                    className="review-link"
                    onClick={() => links.onPlan(row.plan!)}
                  >
                    {t("trail.openPlan", { name: planName(row.plan) })}
                  </button>
                )}
                {run && row.baseline && (
                  <button
                    type="button"
                    className="review-link"
                    onClick={() => links.compare(run.id, row.baseline!.id)}
                  >
                    {t("trail.baseline", { name: recordLabel(row.baseline.number) })}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}
function PlanSummary({ row }: { row: PlanEvent }) {
  const word = useExampleText();
  const focus = row.changes.find((c) => c.after && ["goal", "outputs", "text"].includes(c.field));
  return (
    <>
      <div className="trail-meta">
        <b>{planName(row.ref)}</b>
        <span>
          {row.initial
            ? t("trail.first")
            : row.changes.map((c) => changeName(c.field)).join(" · ") || t("trail.unchanged")}
        </span>
      </div>
      <div className="trail-title">{word(focus?.after || row.goal)}</div>
    </>
  );
}
function Editor({
  reports,
  initial,
  cancel,
  save,
}: {
  reports: Activity[];
  initial: Headings;
  cancel: () => void;
  save: (marks: Headings) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const word = useExampleText();
  return (
    <section className="trail-editor">
      <p>{t("trail.local")}</p>
      {reports.map((r, i) => {
        const id = eventKey(r);
        const older = reports[i + 1] && eventKey(reports[i + 1]);
        const name =
          recordLabel(r.runs[0]?.number) + " · " + t("work.edition", { n: r.edition ?? 1 });
        const mark = draft[id] ?? {};
        return (
          <div key={id}>
            <label>
              {name}
              <span className="line-clamp-2 text-muted-foreground">{word(r.question || "")}</span>
              <input
                maxLength={140}
                type="text"
                aria-label={name}
                value={mark.title ?? ""}
                placeholder={word(r.questions?.[0] || r.question || "") || name}
                onChange={(e) => setDraft({ ...draft, [id]: { ...mark, title: e.target.value } })}
              />
            </label>
            {older && (
              <label className="flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  checked={mark.join === older}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      [id]: { ...mark, join: e.target.checked ? older : undefined },
                    })
                  }
                />
                {t("trail.join")}
              </label>
            )}
          </div>
        );
      })}
      <div className="flex gap-5">
        <button className="review-link" onClick={() => save(draft)}>
          {t("trail.save")}
        </button>
        <button className="review-link" onClick={cancel}>
          {t("trail.cancel")}
        </button>
      </div>
    </section>
  );
}
export function DevelopmentHistory(links: Links) {
  const { dataset, select } = links;
  const source = useApi<WorkHistory>("/v1/datasets/" + dataset + "/flow/development");
  const [marks, setMarks] = useState(() => readHeadings(dataset));
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  const { filter, setFilter, limit, setLimit, more, setMore } = useHistoryList(dataset);
  const container = useRef<HTMLElement>(null);
  const ready = !!source.data && !source.previous && !source.error;
  useLayoutEffect(() => {
    const pane = container.current?.closest<HTMLElement>("[data-run-history]");
    if (!ready || !pane) return;
    const key = "opencv5.history.scroll." + dataset;
    try {
      pane.scrollTop = Number(sessionStorage.getItem(key)) || 0;
    } catch {
      return;
    }
    return () => {
      try {
        sessionStorage.setItem(key, String(pane.scrollTop));
      } catch {
      }
    };
  }, [dataset, ready]);
  const section = useReportSections(dataset + ".history");
  const word = useExampleText();
  if (source.error) return <p role="alert">{source.error.message}</p>;
  if (!source.data || source.previous) return <p role="status">{t("flow.loading")}</p>;
  const data = source.data;
  const reports = timeline(data, "report").filter((e): e is Activity => e.kind === "report");
  const rows = timeline(data, filter);
  const list = chapters(rows, marks ?? {});
  const raw = data.entries.filter((e) => e.kind !== "report" && e.kind !== "judgment");
  return (
    <section ref={container} className="trail" data-development>
      {(failed || !marks) && (
        <p role="alert" className="text-failed">
          {t("trail.saveError")}
        </p>
      )}
      {editing && marks ? (
        <Editor
          reports={reports}
          initial={marks}
          cancel={() => {
            setEditing(false);
            setFailed(false);
          }}
          save={(draft) => {
            try {
              setMarks(saveHeadings(dataset, draft));
              setEditing(false);
              setFailed(false);
            } catch {
              setFailed(true);
            }
          }}
        />
      ) : (
        <>
          <nav className="report-tabs" aria-label={t("trail.filters")}>
            {(["all", "report", "plan", "decision"] as const).map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setLimit(12);
                }}
              >
                {t(`trail.filter.${f}`)}
              </button>
            ))}
            {marks && reports.length > 0 && (
              <button className="ml-auto text-small" onClick={() => setEditing(true)}>
                <PencilLine size={14} />
                {t("trail.editHeadings")}
              </button>
            )}
          </nav>
          {!list.length && <p className="p-3 text-muted-foreground">{t("trail.empty")}</p>}
          {list.slice(0, limit).map(({ rows: items, reports: count }) => {
            const first = items[0];
            const key = eventKey(first);
            if (count < 2)
              return <EventRow key={key} row={first} marks={marks ?? {}} links={links} />;
            const last = items[items.length - 1];
            return (
              <details
                key={key}
                className="trail-group"
                {...section("group" + encodeURIComponent(key))}
              >
                <summary>
                  <span className="mr-3 text-small text-muted-foreground">
                    {when(last.at)} – {when(first.at)}
                  </span>
                  <b>{t("trail.reports", { n: count })}</b>
                  {first.kind === "report" && (
                    <div className="trail-title">
                      {marks?.[key]?.title || word(first.questions?.[0] || first.question || "")}
                    </div>
                  )}
                </summary>
                {items.map((row) => (
                  <EventRow key={eventKey(row)} row={row} marks={marks ?? {}} links={links} />
                ))}
              </details>
            );
          })}
          {list.length > limit && (
            <button className="review-link my-3" onClick={() => setLimit(limit + 12)}>
              {t("runs.more")}
            </button>
          )}
          {filter === "all" && raw.length > 0 && (
            <details className="work-log mt-4" {...section("details")}>
              <summary className="cursor-pointer px-3 py-2 font-medium">
                {t("trail.details", { n: raw.length })}
              </summary>
              {raw.slice(0, more ? undefined : 12).map((entry) => (
                <WorkEntry
                  key={eventKey(entry)}
                  dataset={dataset + ".raw"}
                  entry={entry}
                  select={select}
                />
              ))}
              {raw.length > 12 && (
                <button className="review-link m-3" onClick={() => setMore(!more)}>
                  {t(more ? "runs.less" : "runs.more")}
                </button>
              )}
            </details>
          )}
        </>
      )}
    </section>
  );
}
