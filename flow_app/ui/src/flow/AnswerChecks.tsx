import { t } from "@/i18n";
import type { Result, SampleAnswer } from "./outcomes";

function sampleText(answer?: SampleAnswer) {
  const v = answer?.actual;
  return v == null ? t("out.notMeasured") : String(v);
}

export function AnswerChecks({
  before,
  after,
  compared,
}: {
  before?: Result;
  after?: Result;
  compared: boolean;
}) {
  if (!after?.answers?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-1.5 text-small">
      <span className="text-muted-foreground">{t("out.sampleCompare")}</span>
      {after.answers.map((check, i) => {
        const previous = before?.answers?.find(
          (a) => a.label === check.label && a.attribute === check.attribute,
        );
        const label =
          check.label === check.attribute ? check.label : check.label + " · " + check.attribute;
        return (
          <span
            key={i}
            className={
              "inline-flex flex-wrap items-baseline gap-1.5 rounded border px-2 py-1 tabular-nums " +
              (check.match
                ? "border-line bg-sheet"
                : check.match === null
                  ? "border-line text-muted-foreground"
                  : "border-failed bg-sheet text-failed")
            }
          >
            <b>{label}</b>
            {compared && previous?.actual !== check.actual && (
              <span className="text-muted-foreground">{sampleText(previous)} →</span>
            )}
            <b>{sampleText(check)}</b>
            <span>{check.match ? "✓" : t("out.expect", { v: String(check.expected) })}</span>
          </span>
        );
      })}
      <span className="text-muted-foreground">{t("out.valueCheck")}</span>
    </div>
  );
}
