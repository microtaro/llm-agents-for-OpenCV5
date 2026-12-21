import { useExampleText } from "@/i18n/exampleText";
import { t } from "@/i18n";
type Fixed = {
  at: string;
  port: string;
  old_name: string;
  name: string;
  before: number | number[];
  after: number | number[];
};
export interface Assessment {
  fixed?: Fixed[];
  executable: boolean;
  sections: {
    id: string;
    name: string;
    description: "updated" | "unchanged" | "removed" | "added";
  }[];
  mentions: {
    at: string;
    arg: string;
    was: number;
    value: number;
    kind: "plan" | "logic";
    text: string;
  }[];
}

function Values({ value, other }: { value: Fixed["before"]; other: Fixed["after"] }) {
  if (!Array.isArray(value)) return <b>{String(value)}</b>;
  return (
    <>
      [
      {value.map((v, i) => (
        <span key={i}>
          {i > 0 ? ", " : ""}
          {Array.isArray(other) && value.length === other.length && v !== other[i] ? (
            <mark className="rounded bg-amber-200 px-1 font-bold text-slate-950">{v}</mark>
          ) : (
            String(v)
          )}
        </span>
      ))}
      ]
    </>
  );
}

export function LogicEvidence({
  assessment,
  compact = false,
}: {
  assessment: Assessment;
  compact?: boolean;
}) {
  const word = useExampleText();
  const { sections, mentions, fixed = [] } = assessment;
  const issues = mentions.length > 0;
  const same = !assessment.executable;
  if (compact && !issues && !sections.length && !fixed.length) return null;
  const rows = sections.map((s) => (
    <div key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-2">
      <span className="font-medium">{word(s.name)}</span>
      <span className="text-muted-foreground">{t(`diff.description.${s.description}`)}</span>
    </div>
  ));
  return (
    <div data-logic-evidence className="my-1 space-y-1 text-small break-words">
      {same && <p>{t("out.evidence.no_edit")}</p>}
      {sections.length > 0 &&
        (compact && sections.length > 1 ? (
          <details>
            <summary className="cursor-pointer text-action">
              {t("diff.owners", { n: sections.length })}
            </summary>
            {rows}
          </details>
        ) : (
          <>
            {!compact && <b>{t("diff.owners", { n: sections.length })}</b>}
            {rows}
          </>
        ))}
      {fixed.map((x, i) => (
        <div key={i} data-fixed-delta className="flex flex-wrap items-baseline gap-x-2 break-all">
          <b>
            {x.at} · {x.port}
          </b>
          <span className="text-muted-foreground">
            {x.old_name} <Values value={x.before} other={x.after} />
          </span>
          <span>
            → {x.name} <Values value={x.after} other={x.before} />
          </span>
        </div>
      ))}
      {issues && (
        <details open={!compact} className="rounded border border-line bg-draft px-2 py-1">
          <summary className="cursor-pointer text-processing-ink">
            {t("diff.earlierNumber", { n: mentions.length })}
          </summary>
          {mentions.map((m, i) => (
            <div className="mt-1" key={i}>
              <span className="font-mono">
                {m.at} {m.arg} {m.was} → {m.value}
              </span>
              <div>
                <b>{t(m.kind === "plan" ? "diff.planWords" : "diff.logicWords")}</b>　{word(m.text)}
              </div>
            </div>
          ))}
          <p className="mt-1 text-muted-foreground">{t("diff.sameNumber")}</p>
        </details>
      )}
    </div>
  );
}
