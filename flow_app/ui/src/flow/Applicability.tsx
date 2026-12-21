import type { Applicability } from "@/api/types";
import { t, when } from "@/i18n";
import type { Evaluation, Report } from "./report";

export function Method({ value, brief = false }: { value: Applicability; brief?: boolean }) {
  return (
    <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] break-words gap-x-4 gap-y-1 text-body">
      {(["method", "prior", "conditions", "limits", "validation"] as const)
        .filter((key) => !brief || (key !== "limits" && key !== "prior"))
        .map((key) => (
          <div key={key} className="contents">
            <dt className="text-muted-foreground">{t(`scope.${key}`)}</dt>
            <dd className="m-0 whitespace-pre-line">{value[key]}</dd>
          </div>
        ))}
    </dl>
  );
}

export function ReportScope({
  report,
  review,
  names,
}: {
  report: Report;
  review?: Evaluation;
  names: Map<string, string>;
}) {
  const actual = review?.report?.applicability;
  const planned = report.scope?.planned;
  const count = review?.coverage;
  const match = review?.facts?.reference_match;
  const custom = review?.facts?.custom ?? [];
  const dictionaries = review?.facts?.dictionaries ?? report.scope?.dictionaries ?? [];
  if (!report.scope && !actual) return null;
  const fixed = Object.entries(review?.facts?.fixed ?? report.scope?.fixed ?? {});
  const filenames = (ids: string[]) =>
    ids
      .map((id) => names.get(id) ?? id)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .join(" · ");
  const steps = review?.report?.registration_steps;
  const sources = report.scope?.references;
  const display = (n?: number | null) =>
    n == null ? t("scope.unknown") : t("scope.images", { n });
  return (
    <div className="mt-2 border-t border-line pt-2 text-body" data-report-scope>
      {(actual || review?.report?.maintenance) && (
        <dl className="mb-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 break-words">
          {actual && (
            <>
              <dt className="font-medium">{t("scope.prior")}</dt>
              <dd className="m-0">{actual.prior}</dd>
              <dt className="font-medium">{t("scope.limits")}</dt>
              <dd className="m-0">{actual.limits}</dd>
            </>
          )}
          <dt className="font-medium">{t("basis.maintenance")}</dt>
          <dd className="m-0">{review?.report?.maintenance || t("scope.unknown")}</dd>
        </dl>
      )}
      {fixed.length > 0 && (
        <div>
          <strong>{t("scope.fixed")}</strong>　
          {fixed.map(([port, name]) => port + " = " + (names.get(name) ?? name)).join(" · ")}
        </div>
      )}
      {dictionaries.map((d) => (
        <div key={d.path + d.name} className="font-medium">
          {t("scope.glyphs", { n: d.count, k: d.samples })}
          <span className="ml-3 text-small font-normal text-muted-foreground">
            {t("scope.dictionaryRisk")}
          </span>
        </div>
      ))}
      {!actual && custom.length > 0 && <p className="basis-attention">{t("basis.unknownScope")}</p>}
      {match && (
        <div>
          {t("basis.referenceMatch", {
            n: match.matches,
            total: match.paired,
            examples: match.examples,
          })}
          {match.paired > 0 && <span> ({Math.round((100 * match.matches) / match.paired)}%)</span>}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-small text-action">
          <span className="mr-4 font-medium">{t("scope.title")}</span>{" "}
          {count && (
            <span className="text-foreground">
              {t("scope.counts", {
                registration: display(count.registration),
                tuning: display(count.tuning),
                evaluation: display(count.evaluation),
              })}
            </span>
          )}
        </summary>
        <div className="mt-2 space-y-2">
          {custom.length > 0 && (
            <div>
              <b>{t("basis.custom")}</b>　{custom.join(" · ")}
            </div>
          )}
          {!!match?.different.length && (
            <div>
              {t("basis.mismatch")}　{filenames(match.different)}
            </div>
          )}
          {actual ? (
            <Method value={actual} brief />
          ) : (
            <div>
              {t(review?.evidence ? "scope.legacy" : "scope.unrecorded")}
              {review?.evidence && <p className="mt-1 whitespace-pre-wrap">{review.evidence}</p>}
            </div>
          )}
          {dictionaries.map((d) => (
            <div key={d.path + d.name} className="break-all font-mono text-small">
              {d.path} · {d.name}　{d.letters}
            </div>
          ))}
          {!!sources?.length && (
            <div>
              <strong>{t("scope.references")}</strong>　{filenames(sources)}
            </div>
          )}
          {steps?.map((step, i) => (
            <div key={i} className="rounded bg-sheet px-3 py-1">
              <strong>{i === 0 ? t("scope.initial") : t("scope.additional", { n: i })}</strong>{" "}
              {step.reason}
              <div className="max-h-20 overflow-auto text-small">{filenames(step.images)}</div>
            </div>
          ))}
          {planned && (
            <details>
              <summary className="cursor-pointer">{t("scope.proposal")}</summary>
              <Method value={planned} />
            </details>
          )}
          {count &&
            (["registration", "tuning", "evaluation"] as const).map((key) => {
              const ids = new Set([
                ...(review?.report?.[`${key}_images`] ?? []),
                ...(key === "tuning" ? count.observed : []),
              ]);
              return (
                ids.size > 0 &&
                !(key === "registration" && steps?.length) && (
                  <div key={key} className="max-h-24 overflow-auto text-small">
                    <b>{t(`scope.${key}`)}　</b>
                    {filenames([...ids])}
                  </div>
                )
              );
            })}
          <div className="text-small text-muted-foreground">{t("scope.caution")}</div>
          {!!report.scope?.notes?.length && (
            <div className="max-h-48 space-y-1 overflow-auto border-t border-line pt-2">
              {report.scope.notes.map((note, i) => (
                <div key={i}>
                  <div className="text-small text-muted-foreground">
                    {t("scope.notes")} · {when(note.created_at)}
                  </div>
                  <p className="m-0 whitespace-pre-wrap">{note.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
