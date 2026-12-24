import { useExampleText } from "@/i18n/exampleText";
import { useMemo, useState, type Ref } from "react";
import type { ReportSelection } from "@/lib/route";
import { ArrowRight, CheckCircle2, CircleAlert, CircleDashed, XCircle } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { AnswerText } from "@/screens/AnswerText";
import { PlanRequests } from "@/screens/PlanRequests";
import { t, when } from "@/i18n";
import { useApi } from "@/lib/useApi";
import type { OpenRecord } from "./ReviewExamples";
import type { Outcome, RunOption } from "./outcomes";
import { RunChecks } from "./RunChecks";
import { ReportScope } from "./Applicability";
import { ReportEvidence } from "./ReportEvidence";
import { Measured, ReportBasis } from "./ReportBasis";
import {
  recordLabel,
  reportExample,
  reportLabels,
  assessmentColor,
  resultStatus,
  summarize,
  type Report,
} from "./report";

function Brief({ text, limit = 200 }: { text: string; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const first = text.split("\n")[0];
  const excerpt = first.slice(0, limit);
  const stop = Math.max(excerpt.lastIndexOf("。"), excerpt.lastIndexOf(". "));
  const short =
    first.length <= limit ? first : stop >= limit / 3 ? excerpt.slice(0, stop + 1) : excerpt + "…";
  return (
    <div className="report-words">
      <AnswerText text={expanded ? text : short} />
      {text !== short && (
        <button
          type="button"
          className="review-link ml-1 text-small"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {t(expanded ? "report.collapse" : "report.more")}
        </button>
      )}
    </div>
  );
}

interface Props {
  visibleReport?: Ref<ReportSelection>;
  dataset: string;
  run: string;
  runs: RunOption[];
  images: DatasetImage[];
  open: OpenRecord;
  latest?: RunOption;
  defaultRun?: RunOption;
  assessment?: number;
  pick?: (id: string) => void;
  select: (id?: string, choice?: number) => void;
}

export function ReportOverview({
  visibleReport,
  dataset,
  run,
  runs,
  images,
  open,
  latest,
  defaultRun,
  assessment,
  pick,
  select,
}: Props) {
  const word = useExampleText();
  const base = "/v1/datasets/" + dataset + "/flow";
  const meta = useApi<Report>(base + "/reports/" + encodeURIComponent(run));
  const saved = useApi<Outcome>(base + "/outcomes/" + encodeURIComponent(run));
  const source = meta.previous ? null : meta.data;
  const after = saved.previous ? null : saved.data;
  const review =
    assessment == null ? source?.reviews[0] : source?.reviews.find((r) => r.id === assessment);
  const data = useMemo(() => (source ? reportExample(source, review) : null), [source, review]);
  const baseline = review ? review.baseline : data?.baseline;
  const prior = useApi<Outcome>(
    baseline ? base + "/outcomes/" + encodeURIComponent(baseline.id) : null,
  );
  const before = prior.previous ? null : prior.data;
  const stats = useMemo(
    () => (after && data ? summarize(after, before, data, review) : null),
    [after, before, data, review],
  );
  const error = meta.error ?? saved.error;
  if (error)
    return (
      <div role="alert" className="text-failed">
        {error.message}{" "}
        <button type="button" className="review-link" onClick={() => select()}>
          {t("runs.return")}
        </button>
      </div>
    );
  if (!data || !after || !stats) return <div role="status">{t("flow.loading")}</div>;
  const status = resultStatus(after, data, review);
  const Icon =
    status === "verified"
      ? CheckCircle2
      : status === "failed" || status === "reject"
        ? XCircle
        : status === "message" || status === "unassessed"
          ? CircleDashed
          : CircleAlert;
  if (assessment != null && !review)
    return (
      <p role="alert">
        {t("report.unknownAssessment")}{" "}
        <button type="button" className="review-link" onClick={() => select()}>
          {t("runs.return")}
        </button>
      </p>
    );
  const summary = review ? review.report?.summary || review.answer : data.answer;
  const requests = data.requests ?? [];
  const primary = requests[0]?.text || data.request;
  const follow = data.request && data.request !== primary ? data.request : null;
  const labels = reportLabels(data, review, runs);
  const missing = stats.columns.filter((c) => c.values.length < c.total);
  const failed = after.results.filter((r) => r.refusal);
  const later = latest && latest.id !== run && latest.started_at >= after.started_at;
  const other = defaultRun && defaultRun.id !== run;
  const hasNotes = review || data.outputs.length > 0 || data.goal;
  const version = after.revision
    ? t("report.version", { n: after.revision })
    : after.write_id
      ? t("out.write", { n: after.write_id })
      : null;
  return (
    <article className="report-overview" data-report-run={run}>
      {primary && (
        <section className="report-requests">
          <div className="report-request">
            <b>{t("report.requestShort")}</b>
            <Brief key={primary} text={word(primary)} limit={110} />
            {!!requests.length && (requests.length > 1 || requests[0].looking_at) && (
              <details className="report-original">
                <summary>{t("basis.original")}</summary>
                <PlanRequests requests={requests} />
              </details>
            )}
          </div>
          {follow && (
            <div className="report-request">
              <b>{t("basis.follow")}</b>
              <Brief text={word(follow)} limit={110} />
            </div>
          )}
        </section>
      )}
      {review?.request && (
        <div className="report-request">
          <b>{t("basis.revision")}</b>
          <Brief text={review.request} limit={110} />
        </div>
      )}
      <section className="report-conclusion" data-state={status}>
        <div>
          <div className="report-topline">
            <h2>
              <Icon size={20} />
              <span className={review?.status === status ? assessmentColor(status) : undefined}>
                {t(`report.status.${status}`)}
              </span>
            </h2>
            <div className="report-meta">
              <b>{labels.current}</b>
              <span>{t("report.processed", { n: stats.good.length, total: after.images })}</span>
              {after.availability?.selected && <span>{t("report.selected")}</span>}
              {data.reviews.length > 1 && (
                <select
                  className="review-select"
                  aria-label={t("report.evaluation")}
                  value={review?.id}
                  onChange={(e) => select(run, Number(e.target.value))}
                >
                  {data.reviews.map((r) => (
                    <option value={r.id} key={r.id}>
                      {t("work.edition", { n: r.edition ?? r.id })} · {when(r.at)} ·{" "}
                      {t(`study.status.${r.status}`)}
                    </option>
                  ))}
                </select>
              )}
              {other ? (
                <button type="button" className="review-link" onClick={() => select()}>
                  {t(defaultRun.assessment_id ? "report.default" : "report.defaultRun", {
                    label: recordLabel(defaultRun.record_number),
                  })}
                  <ArrowRight size={14} />
                </button>
              ) : (
                later && (
                  <button
                    type="button"
                    data-report-latest
                    className="review-link"
                    onClick={() => select(latest.id)}
                  >
                    {t(latest.assessment_id ? "report.later" : "report.rerun", {
                      label: recordLabel(latest.record_number),
                    })}
                    <ArrowRight size={14} />
                  </button>
                )
              )}
            </div>
          </div>
          {stats.focus[0] && (
            <Measured facts={review?.facts ?? data.unassessed} output={stats.focus[0].name} />
          )}
          <div className="report-source">
            {review && <b>{t("basis.ai")}</b>}
            {summary ? (
              <Brief key={summary} text={summary} />
            ) : review ? (
              <Brief key={review.id} text={review.evidence} />
            ) : (
              <p>{t("report.noAssessment")}</p>
            )}
          </div>
          <ReportScope
            report={data}
            review={review}
            names={new Map(images.map((i) => [i.image_id, i.name]))}
          />
          {data.scope?.departures?.map((d, i) => (
            <p key={i} className="basis-attention">
              <b>{t("basis.departure")}　</b>
              {d.words} → {d.instead}　{d.why}
            </p>
          ))}
          {status !== "interrupted" && data.interrupted && (
            <p className="text-processing-ink">{t("report.interrupted")}</p>
          )}
          {status !== "old" && data.same_plan === false && (
            <p className="text-processing-ink">{t("report.status.old")}</p>
          )}
        </div>
      </section>
      {(!!missing.length || !!failed.length || !!after.notices?.length) && (
        <div className="report-warnings">
          {missing.map((c) => (
            <p key={c.name}>
              {word(c.name)}　{t("report.missingCount", { n: c.total - c.values.length })}
            </p>
          ))}
          {!!failed.length && (
            <details>
              <summary className="cursor-pointer">
                {t("report.failedCount", { n: failed.length })}
              </summary>
              {failed.map((row) => (
                <p key={row.image_id}>
                  {images.find((im) => im.image_id === row.image_id)?.name ?? row.image_id}　
                  {row.refusal}
                </p>
              ))}
            </details>
          )}
          {!!after.notices?.length && (
            <RunChecks
              source={{
                dataset,
                images,
                notices: after.notices,
                onResult: (image) => open(run, "", image),
              }}
            />
          )}
        </div>
      )}
      {prior.error && (
        <p role="alert" className="text-failed">
          {prior.error.message}
        </p>
      )}
      {(review?.remaining || review?.report?.next_check) && (
        <section className="report-followup">
          {review.remaining && (
            <div>
              <h3>{t("report.remaining")}</h3>
              <Brief key={review.id} text={review.remaining} />
            </div>
          )}
          {review.report?.next_check && (
            <div>
              <h3>{t("report.next")}</h3>
              <p>{review.report.next_check}</p>
            </div>
          )}
        </section>
      )}
      {review && <ReportBasis review={review} run={run} select={select} pick={pick} />}
      <ReportEvidence
        {...{ after, before, labels, images, review, data, stats, dataset, visibleReport }}
      />
      <details className="report-basis">
        <summary>{t(hasNotes ? "report.basis" : "report.runDetails")}</summary>
        <div className="report-meta mt-3">
          {data.plan_revision && <span>{t("report.plan", { n: data.plan_revision })}</span>}
          <span>{version}</span>
          <span>{when(after.started_at)}</span>
        </div>
        {data.goal && (
          <>
            <h3>{t("report.objective")}</h3>
            <p>{word(data.goal)}</p>
          </>
        )}
        {data.outputs.map((o) => (
          <p key={o.name}>
            <b>{word(o.name)}</b>　{word(o.description)}　{word(o.check)}
          </p>
        ))}
        {review && (
          <>
            <h3>
              {t("report.evaluation")} · {when(review.at)}
            </h3>
            <p>
              {t(`report.status.${review.status}`)}　{review.checked_outputs.map(word).join(" · ")}
            </p>
            <p>{review.evidence}</p>
            {review.no_tuning && <p>{review.no_tuning}</p>}
          </>
        )}
      </details>
    </article>
  );
}
