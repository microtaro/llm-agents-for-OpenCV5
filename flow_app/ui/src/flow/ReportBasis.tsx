import { useExampleText } from "@/i18n/exampleText";
import { useState } from "react";
import { t, when } from "@/i18n";
import { parameterLabel } from "./flowRanges";
import { useApi } from "@/lib/useApi";
import { useReportSections } from "@/lib/viewState";
import { recordLabel, type Evaluation, type Report } from "./report";
import {
  measuredCounts,
  textCounts,
  topics,
  type Activity,
  type MeasuredOutput,
  type Topic,
  type WorkFinding,
  type WorkRun,
} from "./development";

type Open = (run: string, edition?: number) => void;

export function Measured({
  facts,
  output,
}: {
  facts?: { outputs: Record<string, MeasuredOutput> } | null;
  output: string;
}) {
  const word = useExampleText();
  const item = facts?.outputs[output];
  if (!item) return null;
  const held = item.evaluation_lines;
  return (
    <div className="basis-measured" data-measured={output}>
      <b>
        {t("basis.saved")}　{word(output)}
      </b>
      <span>{measuredCounts(item)}</span>
      {item.viewed > 0 && <span>{t("basis.viewed", { n: item.viewed })}</span>}
      {!!held && (
        <span>
          {t("basis.held")}　{textCounts({ ...item, by_lines: held })}
        </span>
      )}
      {item.nonempty != null && <small>{t("basis.noTruth")}</small>}
    </div>
  );
}

function RunLinks({
  runs,
  select,
  reviewed,
}: {
  runs: WorkRun[];
  select: Open;
  reviewed?: string;
}) {
  if (!runs.length) return null;
  return (
    <div className="basis-links">
      {runs.map((r) => {
        const label =
          (r.number != null ? recordLabel(r.number) : when(r.at)) +
          "　" +
          (r.state === "done"
            ? t("runs.completed", { n: r.images - r.failed, total: r.images })
            : t(r.state === "running" ? "flow.running" : "flow.summary.aborted"));
        return r.state === "done" ? (
          <button type="button" key={r.id} className="review-link" onClick={() => select(r.id)}>
            {label}
            {reviewed === r.id && " · " + t("basis.reviewed")}
          </button>
        ) : (
          <span key={r.id}>{label}</span>
        );
      })}
    </div>
  );
}

function WorkObservations({ items }: { items?: WorkFinding[] }) {
  return items?.map((f) => (
    <p key={f.id} className="break-words" data-work-finding>
      <b className="mr-3 text-small text-muted-foreground">
        {[
          t(`work.observed.${f.author}`),
          f.number != null && recordLabel(f.number),
          f.name,
          f.step,
          f.value,
        ]
          .filter(Boolean)
          .join(" · ")}
      </b>
      {f.text}
    </p>
  ));
}

function Trial({
  row,
  pick,
  findings,
}: {
  row: Topic["trials"][number];
  pick?: (id: string) => void;
  findings?: WorkFinding[];
}) {
  const { facts: f, choice } = row;
  return (
    <div className="basis-trial" data-basis-trial={f.id}>
      <div className="basis-links">
        <b>{[f.at, f.function, parameterLabel(f)].filter(Boolean).join(" · ")}</b>
        {f.used != null && <span>{t("basis.used", { value: f.used })}</span>}
        {pick && (
          <button type="button" className="review-link" onClick={() => pick(f.id)}>
            {t("basis.compare")}
          </button>
        )}
      </div>
      {f.values.length > 0 && f.output && f.reference != null ? (
        <>
          <p>{t("basis.distance", { output: f.output, n: f.images, value: f.reference })}</p>
          <div className="basis-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("basis.value")}</th>
                  {f.values.map((v) => (
                    <th key={v.value} data-reference={v.value === f.reference} scope="col">
                      {v.value}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{t("basis.changed")}</th>
                  {f.values.map((v) => (
                    <td key={v.value} data-reference={v.value === f.reference}>
                      {!v.paired
                        ? "—"
                        : v.paired === f.images
                          ? v.changed
                          : t("basis.partial", { n: v.changed, total: v.paired })}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          {f.unchanged && <p className="basis-attention">{t("basis.noDifference")}</p>}
          {!!f.other_changes?.length && (
            <p>
              {t("basis.otherChanges")}　{f.other_changes.join(" · ")}
            </p>
          )}
          {f.values.some((v) => !v.paired || v.paired < f.images) && <p>{t("basis.incomplete")}</p>}
        </>
      ) : (
        <p>{t("basis.noPairs")}</p>
      )}
      <WorkObservations items={findings} />
      {choice && (
        <p>
          <b>{t("basis.reason")}　</b>
          {choice.reason}
        </p>
      )}
      {choice?.concern && <p className="basis-attention">{choice.concern}</p>}
      {!f.reviewed && <p className="basis-attention">{t("basis.unreviewed")}</p>}
    </div>
  );
}

function GoalDetails({ entry, select }: { entry: Activity; select: Open }) {
  const word = useExampleText();
  const describe = (value: string) => (value === "now" ? t("work.originalMethod") : value);
  return (
    <>
      {entry.reason && (
        <p>
          <b>{t(entry.kind === "judgment" ? "work.personReason" : "basis.reason")}　</b>
          {word(entry.reason)}
        </p>
      )}
      {entry.edits?.map((edit) => {
        const c = edit.changes;
        const edits = [
          c.added && t("work.added", { n: c.added }),
          c.removed && t("work.removed", { n: c.removed }),
          c.modified?.length &&
            t("work.modified", { steps: c.modified.flatMap((m) => m.refs).join(", ") }),
          c.files?.join(", "),
        ].filter(Boolean);
        return (
          <div key={edit.write} className="basis-edit">
            <b>{t("work.edit", { n: edit.write })}</b>　{edits.join(" · ")}
            {edit.reason && edit.reason !== entry.question && <p>{word(edit.reason)}</p>}
          </div>
        );
      })}
      {entry.comparisons?.map((trial) => (
        <div className="basis-edit" key={trial.id}>
          <b>
            {trial.kind === "way"
              ? t("work.way")
              : trial.label !== entry.question
                ? trial.label
                : t("work.conditions")}
          </b>
          {trial.values.length > 0 && <span>　{trial.values.map(describe).join(" · ")}</span>}
          {trial.grounds?.map((g, i) => (
            <p key={i}>
              <b className="mr-3">
                {t("work.ground", {
                  label: g.number != null ? recordLabel(g.number) : t("work.edit", { n: g.write }),
                })}
              </b>
              {describe(g.value)}
            </p>
          ))}
          {!!trial.incomplete.length && (
            <span className="basis-attention">
              {"　"}
              {t("work.incomplete")}　{trial.incomplete.map(describe).join(" · ")}
            </span>
          )}
          {!trial.values.length && !trial.incomplete.length && <span>　{t("work.noVariant")}</span>}
        </div>
      ))}
      {!entry.runs.length &&
        !entry.comparisons?.length &&
        !entry.edits?.length &&
        !entry.reason && <p>{t("work.noVariant")}</p>}
      <WorkObservations items={entry.findings} />
      <RunLinks runs={entry.runs} reviewed={entry.reviewed_run} select={select} />
    </>
  );
}

export function ReportBasis({
  review,
  pick,
  select,
  run,
}: {
  review: Evaluation;
  pick?: (id: string) => void;
  select: Open;
  run: string;
}) {
  const word = useExampleText();
  const section = useReportSections(run + "." + review.id);
  const facts = review.facts;
  if (!facts) return null;
  const groups = topics(review);
  const otherFindings = review.findings?.filter(
    (n) => n.run !== run && !facts.ranges.some((f) => f.id === n.trial),
  );
  const relates = (entry: Activity, n: WorkFinding) =>
    entry.runs.some((r) => r.id === n.run) || (!!n.trial && entry.trial_ids?.includes(n.trial));
  if (!groups.length && !review.goals?.length && !otherFindings?.length) return null;
  const count = facts.ranges.reduce((n, r) => n + r.values.length, 0);
  const flat = facts.ranges.filter((r) => r.unchanged).length;
  return (
    <details className="basis-group" data-report-investigations {...section("all")}>
      <summary>
        <b>{t("basis.title")}</b>
        {count > 0 && <span>{t("basis.tests", { n: facts.ranges.length, count })}</span>}
        {flat > 0 && <span className="basis-attention">{t("basis.flat", { n: flat })}</span>}
      </summary>
      <div className="basis-body">
        {groups.map((g, i) => {
          const q = g.question;
          const prior = (facts.earlier ?? []).filter((r) => q?.run_ids.includes(r.id));
          return (
            <details key={i} className="basis-row" {...section("question" + i)}>
              <summary>
                {word(g.title)}
                {q && <span>{t(`basis.${q.decision}`)}</span>}
                {g.trials.some((r) => r.facts.unchanged) && (
                  <span className="basis-attention">{t("basis.flatGroup")}</span>
                )}
                {!q && g.trials.length > 0 && (
                  <span>{g.trials.map((r) => parameterLabel(r.facts)).join(" · ")}</span>
                )}
              </summary>
              {q && (
                <>
                  <p>
                    {q.outputs.map(word).join(" · ")}　<b>{t("basis.reason")}　</b>
                    {q.reason}
                  </p>
                  {q.run_ids.includes(run) && (
                    <span className="report-meta">{t("basis.thisRun")}</span>
                  )}
                  <RunLinks runs={prior} select={select} />
                  {(facts.ways ?? [])
                    .filter((w) => q.trial_ids.includes(w.id))
                    .map((w) => (
                      <p key={w.run}>
                        {word(w.section)} · {[w.label, w.name].filter(Boolean).join(" ")}
                        {"　"}
                        {w.state === "done"
                          ? t("runs.completed", { n: w.images - w.failed, total: w.images })
                          : t("flow.summary.aborted")}
                      </p>
                    ))}
                </>
              )}
              {g.trials.map((r) => (
                <Trial
                  key={r.facts.id}
                  row={r}
                  pick={pick}
                  findings={review.findings?.filter((n) => n.trial === r.facts.id)}
                />
              ))}
            </details>
          );
        })}
        <WorkObservations
          items={otherFindings?.filter((n) => !review.goals?.some((g) => relates(g, n)))}
        />
        {!!review.goals?.length && (
          <h3 className="my-2 text-small font-medium text-muted-foreground">{t("basis.goals")}</h3>
        )}
        {review.goals?.map((entry) => (
          <details className="basis-row" key={entry.id} {...section("goal" + entry.id)}>
            <summary>
              {entry.question && word(entry.question)}
              <span>{t(`work.goal.${entry.decision ?? "open"}`)}</span>
            </summary>
            <GoalDetails
              entry={{ ...entry, findings: otherFindings?.filter((n) => relates(entry, n)) }}
              select={select}
            />
          </details>
        ))}
      </div>
    </details>
  );
}

function Edition({ dataset, entry, select }: { dataset: string; entry: Activity; select: Open }) {
  const run = entry.runs[0].id;
  const data = useApi<Report>(
    "/v1/datasets/" + dataset + "/flow/reports/" + encodeURIComponent(run),
  );
  const review = data.data?.reviews.find((r) => r.id === entry.id);
  const first =
    review?.report?.checks.find((c) => c.purpose === "target")?.output ??
    review?.checked_outputs[0];
  return (
    <>
      <button type="button" className="review-link" onClick={() => select(run, Number(entry.id))}>
        {t("report.openOverview")}　{recordLabel(entry.runs[0].number)} ·{" "}
        {t("work.edition", { n: entry.edition ?? 1 })}
      </button>
      {data.error && <p role="alert">{data.error.message}</p>}
      {data.loading && <p role="status">{t("flow.loading")}</p>}
      {review && first && <Measured facts={review.facts} output={first} />}
      {review && <ReportBasis review={review} run={run} select={select} />}
    </>
  );
}

function Entry({ dataset, entry, select }: { dataset: string; entry: Activity; select: Open }) {
  const word = useExampleText();
  const expand = useReportSections(dataset)(entry.kind + entry.id);
  const label =
    entry.kind === "goal"
      ? t(`work.goal.${entry.decision ?? "open"}`)
      : entry.kind === "judgment"
        ? t(`work.judgment.${entry.decision}`)
        : entry.kind === "report"
          ? t("work.edition", { n: entry.edition ?? 1 }) +
            " · " +
            t(`study.status.${entry.decision}`)
          : t(`work.${entry.kind}`);
  const runs = entry.runs.filter((r) => r.number != null).map((r) => r.number);
  return (
    <details className="work-item" data-work={entry.kind} {...expand}>
      <summary>
        <div className="report-meta">
          <span>{when(entry.at)}</span>
          <b>{label}</b>
          {entry.interrupted && <span className="basis-attention">{t("work.interrupted")}</span>}
          {!!runs.length && <span>{t("report.record", { n: runs.join(", ") })}</span>}
          {!!entry.variants && <span>{t("work.variants", { n: entry.variants })}</span>}
        </div>
        <div className="work-heading">
          {entry.question ? word(entry.question) : t("work.noQuestion")}
        </div>
      </summary>
      {expand.open && (
        <div className="work-detail">
          {entry.kind === "report" ? (
            <>
              {entry.reason && <p className="basis-attention">{word(entry.reason)}</p>}
              <Edition dataset={dataset} entry={entry} select={select} />
            </>
          ) : (
            <GoalDetails entry={entry} select={select} />
          )}
        </div>
      )}
    </details>
  );
}

export function Development({ dataset, select }: { dataset: string; select: Open }) {
  const data = useApi<{ entries: Activity[] }>("/v1/datasets/" + dataset + "/flow/development");
  const [more, setMore] = useState(false);
  if (data.error) return <p role="alert">{data.error.message}</p>;
  if (!data.data || data.previous) return <p role="status">{t("flow.loading")}</p>;
  const { entries } = data.data;
  if (!entries.length) return null;
  return (
    <section className="work-log" data-development>
      <h2>{t("work.title")}</h2>
      {entries.slice(0, more ? undefined : 12).map((entry) => (
        <Entry key={entry.kind + entry.id} dataset={dataset} entry={entry} select={select} />
      ))}
      {entries.length > 12 && (
        <button className="review-link my-2" onClick={() => setMore(!more)}>
          {t(more ? "runs.less" : "runs.more")}
        </button>
      )}
    </section>
  );
}
