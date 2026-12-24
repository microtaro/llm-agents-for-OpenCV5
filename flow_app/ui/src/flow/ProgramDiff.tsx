import { useComparisonLabels } from "./comparisonLabels";
import { useExampleText } from "@/i18n/exampleText";
import { LogicEvidence, type Assessment } from "./LogicEvidence";
import { useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";

interface Delta<T = unknown> {
  name: string;
  was: T | null;
  now: T | null;
}
interface Part {
  name: string;
  does: string;
  rules?: string[];
  steps?: string[];
  takes?: string[];
  gives?: Record<string, { does?: string; info?: string }>;
  keeps?: string[];
  [key: string]: unknown;
}
interface Difference {
  assessment?: Assessment;
  sections: Delta<Part>[];
  steps: {
    refs: string[];
    parts?: string[];
    before?: string;
    after?: string;
    args: Delta[];
    inputs: Delta[];
    other: Delta[];
  }[];
  files: { path: string; patch: string; truncated: boolean }[];
  inputs: Delta[];
  results: Delta[];
  order: boolean;
  plan_missing?: boolean;
  departures?: Delta<{ instead?: string; why?: string }>[];
}

export function splitChanges(sections: Delta<Part>[]) {
  const logic: Delta<Part>[] = [];
  const groups = new Map<string, { parts: string[]; before: string[]; after: string[] }>();
  for (const { was, now, name } of sections) {
    const before = (was?.keeps ?? []).filter((v) => !now?.keeps?.includes(v));
    const after = (now?.keeps ?? []).filter((v) => !was?.keeps?.includes(v));
    if (before.length || after.length) {
      const key = JSON.stringify([before, after]);
      const group = groups.get(key) ?? { parts: [], before, after };
      group.parts.push(now?.name ?? was?.name ?? name);
      groups.set(key, group);
    }
    const without = (s: Part | null) => (s ? { ...s, keeps: undefined } : null);
    if (JSON.stringify(without(was)) !== JSON.stringify(without(now)))
      logic.push({ name, was: without(was), now: without(now) });
  }
  return { logic, links: [...groups.values()] };
}

function ChangedWords({ text: original, other: previous }: { text: string; other?: string }) {
  const word = useExampleText();
  const text = word(original);
  const other = previous && word(previous);
  if (!other || other === text) return text;
  const a = Array.from(text),
    b = Array.from(other);
  let begin = 0,
    end = 0;
  const n = Math.min(a.length, b.length);
  while (begin < n && a[begin] === b[begin]) begin++;
  while (end < n - begin && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (begin + end < 4 || begin + end === a.length || begin + end < a.length * 0.35) return text;
  return (
    <>
      {a.slice(0, begin).join("")}
      <mark className="rounded-sm bg-amber-200 font-semibold text-slate-950">
        {a.slice(begin, a.length - end).join("")}
      </mark>
      {a.slice(a.length - end).join("")}
    </>
  );
}

function specText(value: unknown, word: (s: string) => string, indent?: number) {
  return JSON.stringify(value, (_, v) => (typeof v === "string" ? word(v) : v), indent);
}

function entries(items: Delta[], word: (s: string) => string) {
  return items.map((d) => (
    <div
      key={d.name}
      className="mt-1 grid grid-cols-[1fr_auto_1fr] items-baseline gap-2 border-t border-line pt-1 font-mono text-small break-all"
    >
      <span className="text-muted-foreground">
        {word(d.name)}　{d.was == null ? "—" : specText(d.was, word)}
      </span>
      <span>→</span>
      <span>
        {word(d.name)}　{d.now == null ? "—" : specText(d.now, word)}
      </span>
    </div>
  ));
}

function SectionDiff({ was, now, name }: Delta<Part>) {
  const labels = useComparisonLabels();
  const word = useExampleText();
  const fields = new Set([...Object.keys(was ?? {}), ...Object.keys(now ?? {})]);
  const changed = [...fields].filter(
    (k) => JSON.stringify(was?.[k]) !== JSON.stringify(now?.[k]) && k !== "id",
  );
  const other = changed.filter(
    (k) => !["name", "does", "rules", "keeps", "steps", "takes", "gives"].includes(k),
  );
  const changedOutputs = [
    ...new Set([...Object.keys(was?.gives ?? {}), ...Object.keys(now?.gives ?? {})]),
  ].filter((k) => JSON.stringify(was?.gives?.[k]) !== JSON.stringify(now?.gives?.[k]));
  const links = (label: string, refs?: string[]) => (
    <div className="mt-1 text-small">
      <b>{label}</b>　{refs?.length ? refs.join(" · ") : "—"}
    </div>
  );
  const unique = (items?: string[], other?: string[]) => [
    ...new Set(items?.filter((x) => !other?.includes(x))),
  ];
  const sentences = (label: string, items?: string[]) => (
    <div className="mt-1 text-small">
      <b>{label}</b>
      {items?.length ? (
        <ul className="list-disc pl-4">
          {items.map((r, i) => (
            <li key={i}>{word(r)}</li>
          ))}
        </ul>
      ) : (
        " —"
      )}
    </div>
  );
  return (
    <section>
      <h3 className="mb-2 font-semibold">{word(now?.name ?? was?.name ?? name)}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {[was, now].map((s, i) => (
          <div
            className={`min-w-0 rounded-md p-3 leading-relaxed break-words ${i ? "bg-selected" : "bg-surface"}`}
            key={i}
          >
            <div className="mb-1 text-small font-medium text-muted-foreground">
              {i ? labels.after : labels.before}
              {changed.includes("name") && " · " + word(s?.name ?? "—")}
            </div>
            {s ? (
              <>
                {changed.includes("does") && s.does && (
                  <ChangedWords text={s.does} other={(i ? was : now)?.does} />
                )}
                {changed.includes("rules") &&
                  sentences(t("logic.method"), unique(s.rules, (i ? was : now)?.rules))}
                {changed.includes("takes") && links(t("logic.inputs"), s.takes)}
                {changed.includes("steps") && links(t("diff.steps"), s.steps)}
                {changedOutputs.length > 0 && (
                  <div className="mt-1 text-small">
                    <b>{t("logic.gives")}</b>
                    {changedOutputs.map((key) => {
                      const spec = s.gives?.[key];
                      return (
                        <div key={key}>
                          {key}　{word(spec?.does ?? spec?.info ?? "—")}
                          {spec && (
                            <details className="text-tiny">
                              <summary className="cursor-pointer text-action">
                                {t("diff.spec")}
                              </summary>
                              <pre className="break-all whitespace-pre-wrap">
                                {specText(spec, word, 1)}
                              </pre>
                            </details>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {other.map((k) => (
                  <div className="mt-2 text-small break-all" key={k}>
                    <b>{k}</b>　{specText(s[k], word) ?? "—"}
                  </div>
                ))}
              </>
            ) : (
              "—"
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Changes({ url, jump }: { url: string; jump: (ref: string) => void }) {
  const labels = useComparisonLabels();
  const word = useExampleText();
  const { data: d, error } = useApi<Difference>(url);
  if (!d) return <p className="m-4">{error?.message ?? t("flow.loading")}</p>;
  const { logic, links } = splitChanges(d.sections);
  const none =
    !d.order &&
    ![logic, links, d.steps, d.files, d.inputs, d.results, d.departures ?? []].some(
      (a) => a.length,
    );
  return (
    <div className="space-y-4 px-5 py-4 text-body">
      {!none && d.assessment && <LogicEvidence assessment={d.assessment} />}
      {none && <p>{t("diff.same")}</p>}
      {d.plan_missing && <p className="text-small text-processing-ink">{t("diff.legacy")}</p>}
      {d.departures?.map((change) => (
        <section className="rounded-md border border-line bg-draft p-3" key={change.name}>
          <b>{t("diff.departure")}</b>
          <p>{change.name}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {[change.was, change.now].map((rule, i) => (
              <div key={i}>
                <b>{i ? labels.after : labels.before}</b>
                <p>{rule?.instead ?? "—"}</p>
                {rule?.why && <p className="text-small">{rule.why}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}
      {d.order && <p>{t("diff.order")}</p>}
      {d.inputs.length > 0 && (
        <section>
          <details open={!d.assessment?.fixed?.length}>
            <summary className="cursor-pointer font-semibold text-action">
              {t("diff.input")}
            </summary>
            {entries(d.inputs, word)}
          </details>
        </section>
      )}
      {d.steps.map((s) => (
        <article key={s.refs.join(",")} className="rounded-md border border-line p-3">
          <div className="flex flex-wrap items-baseline gap-2">
            {!!s.parts?.length && <b>{s.parts.map(word).join(" · ")}</b>}
            <b>{s.refs.join(", ")}</b>
            {s.before !== s.after && (
              <>
                <code className="break-all text-muted-foreground">{s.before ?? "—"}</code> →
              </>
            )}
            <code className="break-all">{s.after ?? "—"}</code>
            {s.after &&
              s.refs.map((ref) =>
                ref.startsWith("@") ? (
                  <button
                    key={ref}
                    type="button"
                    className="ml-auto text-small text-action underline"
                    onClick={() => jump(ref)}
                  >
                    {t("diff.show", { ref })}
                  </button>
                ) : null,
              )}
          </div>
          {entries(s.args, word)}
          {s.inputs.length > 0 && (
            <div className="mt-2 text-small text-muted-foreground">
              {t("diff.links")}
              {entries(s.inputs, word)}
            </div>
          )}
          {s.other.length > 0 && (
            <details className="mt-2 text-small">
              <summary className="cursor-pointer text-action">{t("diff.spec")}</summary>
              {entries(s.other, word)}
            </details>
          )}
        </article>
      ))}
      {d.results.length > 0 && (
        <section>
          <b>{t("out.final")}</b>
          {entries(d.results, word)}
        </section>
      )}
      {d.files.map((f) => (
        <details key={f.path}>
          <summary className="cursor-pointer text-action">{f.path}</summary>
          <pre className="mt-2 overflow-auto rounded-md bg-[#192233] p-3 font-mono text-small text-white">
            {f.patch.split("\n").map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith("+")
                    ? "text-green-300"
                    : line.startsWith("-")
                      ? "text-rose-300"
                      : ""
                }
              >
                {line}
                {"\n"}
              </span>
            ))}
            {f.truncated && "…"}
          </pre>
        </details>
      ))}
      {logic.map((delta) => (
        <SectionDiff key={delta.name} {...delta} />
      ))}
      {!!links.length && (
        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer font-semibold text-action">
            {t("diff.conditions", { n: links.length })}
          </summary>
          {links.map(({ parts, before, after }, i) => (
            <section key={i} className="mt-3 text-small">
              <b>{parts.map(word).join(" · ")}</b>
              <div className="mt-1 grid gap-3 sm:grid-cols-2">
                {[before, after].map((lines, j) => (
                  <div className={`rounded-md p-3 ${j ? "bg-selected" : "bg-surface"}`} key={j}>
                    <span className="text-muted-foreground">
                      {j ? labels.after : labels.before}
                    </span>
                    {lines.length ? (
                      <ul className="list-disc pl-4">
                        {lines.map((line, i) => (
                          <li key={i}>
                            <ChangedWords text={line} other={(j ? before : after)[i]} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      " —"
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </details>
      )}
    </div>
  );
}

export function ProgramDiff({
  base,
  before,
  after,
  onPick,
}: {
  base: string;
  before: string;
  after: string;
  onPick: (ref: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md border border-line bg-sheet px-2.5 py-1.5 text-small text-action hover:border-action"
      >
        <GitCompareArrows size={15} />
        {t("diff.button")}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={t("diff.title")} wide>
        {open && (
          <Changes
            url={
              base +
              "/outcomes/" +
              encodeURIComponent(after) +
              "/difference?against=" +
              encodeURIComponent(before)
            }
            jump={(ref) => {
              setOpen(false);
              onPick(ref);
            }}
          />
        )}
      </Dialog>
    </>
  );
}
