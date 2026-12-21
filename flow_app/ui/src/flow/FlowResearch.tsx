import { FunctionLibrary } from "./FunctionLibrary";
import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { BookOpen, ChevronDown, ChevronRight, ExternalLink, MessageSquarePlus } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { thumbnailUrl } from "@/api/client";
import { t } from "@/i18n";
import { type FlowRoute, goReplacing, leaveFlowPage, visitFlowPage } from "@/lib/route";
import { useApi } from "@/lib/useApi";
import { placeKey, useAskDrafts } from "@/lib/viewState";
import { useOpenTalk } from "@/screens/AgentShell";
import { displayNumber } from "./preview";

type Trial = {
  id?: string;
  kind: "range" | "way" | "before_after";
  arg?: string;
  section?: string;
  section_name?: string | null;
  flow?: string;
  revision?: number;
  reason?: string;
  before?: string;
  after?: string;
  tested: number;
  failed: number;
  values?: { value: number; changed: number | null; failed: number | null }[];
};
type Example = {
  number: number;
  dataset_id: string;
  name: string;
  purpose: string;
  reason: string;
  run_id: string;
  at: string;
  image_id: string | null;
  version: string | null;
  revision: number | null;
  images: number;
  failed: number;
  stages: { name: string; does: string }[];
  steps: string[];
  findings: string[];
  trials: Trial[];
  goal?: string;
  review?: { decision: string; reason: string };
  outputs: { name: string; meaning?: string }[];
  shared: {
    number?: number;
    names?: string[];
    roles?: string[];
    calls?: string[];
    types?: unknown[];
  };
};
type Prediction = {
  idea: string;
  output: string;
  n: number;
  metric: string;
  relation: keyof typeof operators;
  other_n: number | null;
  constant: number | null;
  position: number | null;
  reject_if: string;
};
type Observation = {
  status: "matched" | "contradicted" | "unavailable";
  operands?: [number, number];
  cause?: string;
};
type Run = {
  run_id: string;
  images: number;
  state: string;
  complete: boolean;
  observations: Observation[];
  write_id: number | null;
  trial: string | null;
  variant: number | null;
};
type Contrast = {
  vector: number[];
  ok: { column: string; value: number }[];
  ng: { column: string; value: number }[];
  undecided: number;
};
type Search = {
  search_id: number;
  suggested_input?: Contrast;
  output: string;
  meaning: string;
  known: unknown[];
  ask_for_rule?: number | null;
  after_review?: boolean;
  order?: string | null;
  order_skipped?: string;
  sign_check?: {
    column: string;
    n: number;
    value: number;
    opposite: number;
    verdict: string;
  } | null;
  count_formulas?: number;
  next_test?: {
    kind: string;
    n?: number;
    unresolved: number[] | null;
    if_ok?: { patterns: number };
    if_ng?: { patterns: number };
  };
  challenge?: { n: number; other_n: number } | null;
  run_id: string;
  phases: {
    tested: number;
    kept: { id: string; meaning: string[]; steps: string[]; quantity?: string }[];
    evidence: {
      ask: number | null;
      choices: { n: number; rules: number; ok: number[]; ng: number[]; worst: number }[];
      consistent: { column: string; ok_edge: number; ng_edge: number }[];
    };
    rejected: { id: string; ok: number[][]; ng: number[][]; chain: string[] }[];
  }[];
};
type Goal = {
  id: number;
  goal: string;
  at: string;
  source_number: number | null;
  images: string[];
  predictions: Prediction[];
  runs: Run[];
  run_count: number;
  searches: Search[];
  review: { decision: string; reason: string; chosen: number | null; run_id: string } | null;
};
type Page = "goals" | "past" | "functions";
type Ask = (prompt: string) => void;
const operators = { gt: ">", ge: "≥", lt: "<", le: "≤", eq: "=", ne: "≠" };
const action =
  "inline-flex items-center gap-1 rounded-md border border-line bg-sheet px-2.5 py-1.5 text-small font-medium text-action hover:border-action";
const subtle = "text-small leading-relaxed text-muted-foreground";
const tag = "rounded-md bg-surface px-2 py-1 text-small";
const shortDate = (s: string) => new Date(s).toLocaleDateString();

export function researchLink(dataset: string, parameters: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [field, value] of Object.entries(parameters))
    if (value !== undefined) search.set(field, value);
  return `#/d/${encodeURIComponent(dataset)}/flow?${search}`;
}

function Visit({ href, label }: { href: string; label: string }) {
  return (
    <a className={action} target="_blank" rel="noopener" href={href}>
      {label}
      <ExternalLink size={13} />
    </a>
  );
}

function TrialRow({ example, trial }: { example: Example; trial: Trial }) {
  const kind = trial.kind;
  const href = researchLink(
    example.dataset_id,
    kind === "before_after"
      ? { result: trial.after, against: trial.before }
      : {
          version: trial.revision?.toString() ?? trial.flow,
          [kind === "range" ? "range" : "trial"]: trial.id,
        },
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2">
      <div className="min-w-0">
        <span className="font-medium">
          {t(`flow.trial.kind.${kind}`)} {trial.arg ?? trial.section_name ?? trial.section}
        </span>
        {trial.tested > 0 && (
          <span className={"ml-2 " + subtle}>
            {t("research.variants", { n: trial.tested, failed: trial.failed })}
          </span>
        )}
        {trial.reason && !example.reason.startsWith(trial.reason) && (
          <p className={"mt-1 " + subtle}>
            {t("research.trialReason")}　{trial.reason}
          </p>
        )}
        {trial.values && (
          <div className="mt-1 flex flex-wrap gap-1 tabular-nums">
            {trial.values.map(({ value, changed, failed }, i) => (
              <span className={tag} key={i}>
                <b>{displayNumber(value)}</b>{" "}
                {failed
                  ? t("research.failed", { n: failed })
                  : changed !== null
                    ? t("research.change", { n: changed })
                    : t("research.unknown")}
              </span>
            ))}
          </div>
        )}
      </div>
      {(trial.id || trial.after) && <Visit href={href} label={t("research.compare")} />}
    </div>
  );
}

function PastCard({ example: e, ask }: { example: Example; ask: Ask }) {
  const why = e.shared;
  const shared = why.number
    ? t("research.byNumber")
    : why.names?.length
      ? t("research.sharedNames", {
          names: why.names.slice(0, 2).join(" / ") + (why.names.length > 2 ? "…" : ""),
        })
      : why.types?.length
        ? t("research.sharedTypes", { n: why.types.length })
        : why.roles?.length
          ? t("research.sharedRole")
          : why.calls?.length
            ? t("research.sharedCalls", { n: why.calls.length })
            : t("research.sharedTopic");
  return (
    <article className="min-w-0 space-y-3 rounded-xl border border-line p-4 break-words">
      <div className="flex flex-wrap items-start gap-3">
        {e.image_id && (
          <img
            className="h-20 w-28 rounded-lg bg-surface object-contain"
            alt={e.name}
            loading="lazy"
            src={thumbnailUrl(e.image_id, 240)}
          />
        )}
        <div className="min-w-0 flex-1 basis-60">
          <div className={subtle}>
            #{e.number}　{shortDate(e.at)}　{shared}
          </div>
          <h3 className="my-1 text-body font-semibold">{e.name}</h3>
          <p className={"m-0 " + subtle}>{e.goal || e.purpose}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {e.stages.map((s, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            {i > 0 && <ChevronRight size={12} />}
            <span className={tag}>{s.name}</span>
          </span>
        ))}
      </div>
      <p className="m-0 leading-relaxed">{e.reason}</p>
      {e.review && (
        <p className="m-0 leading-relaxed">
          <b>{t(`research.${e.review.decision}`)}</b>　{e.review.reason}
        </p>
      )}
      {e.findings.length > 0 && (
        <details>
          <summary className="cursor-pointer text-small text-action">
            {t("research.finding")} ({e.findings.length})
          </summary>
          {e.findings.map((fact, i) => (
            <div key={i} className="border-l-2 border-line pl-3 leading-relaxed">
              {fact}
            </div>
          ))}
        </details>
      )}
      <div className={subtle}>
        {t("research.runs", { n: e.images, failed: e.failed })}　
        {e.outputs.map((o) => o.name).join(" / ")}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {e.version && (
          <Visit
            href={researchLink(e.dataset_id, { version: e.version })}
            label={t("research.openFlow")}
          />
        )}
        <Visit
          href={researchLink(e.dataset_id, { result: e.run_id, against: "" })}
          label={t("research.openResults")}
        />
        <button
          className={action + " ml-auto"}
          onClick={() => ask(t("research.pastPrompt", { n: e.number, name: e.name }))}
          type="button"
        >
          <MessageSquarePlus size={14} />
          {t("research.askPast")}
        </button>
      </div>
      {e.trials.map((trial, i) => (
        <TrialRow key={i} trial={trial} example={e} />
      ))}
      <details>
        <summary className="cursor-pointer text-small text-action">
          {t("research.procedure")}
        </summary>
        {e.stages.map((s, i) => (
          <p className={subtle} key={i}>
            <b>{s.name}</b>　{s.does}
          </p>
        ))}
        <div className="mt-1 break-all font-mono text-small">{e.steps.join(" → ")}</div>
      </details>
    </article>
  );
}

function Past({ base, ask, initial }: { base: string; ask: Ask; initial: string }) {
  const [q, setQ] = useState(initial);
  const [query, setQuery] = useState(initial);
  const response = useApi<{ examples: Example[]; total: number }>(
    base + "/similar" + (query ? "?q=" + encodeURIComponent(query) : ""),
  );
  const examples = response.previous ? undefined : response.data?.examples;
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(evt) => {
          evt.preventDefault();
          setQuery(q.trim());
        }}
      >
        <input
          maxLength={200}
          className="min-w-0 flex-1 rounded-md border border-line bg-sheet px-3 py-2 text-body"
          placeholder={t("research.searchHint")}
          aria-label={t("research.searchHint")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className={action} type="submit">
          {t("research.search")}
        </button>
        {query && (
          <button
            className={action}
            type="button"
            onClick={() => {
              setQuery("");
              setQ("");
            }}
          >
            {t("research.reset")}
          </button>
        )}
      </form>
      {response.error ? (
        <p role="alert">{response.error.message}</p>
      ) : !examples ? (
        <p role="status">{t("flow.loading")}</p>
      ) : !examples.length ? (
        <p>{t(query ? "research.noneFound" : "research.nonePast")}</p>
      ) : (
        <>
          <p className={subtle}>
            {t("research.pastIntro", { n: examples.length, total: response.data?.total ?? 0 })}
          </p>
          {examples.map((e) => (
            <PastCard key={e.run_id} example={e} ask={ask} />
          ))}
        </>
      )}
    </div>
  );
}

function SearchEvidence({
  value: s,
  dataset,
  images,
}: {
  value: Search;
  dataset: string;
  images: string[];
}) {
  const [expanded, showAll] = useState(false);
  const p = s.phases.at(-1);
  if (!p) return null;
  const first = p.evidence;
  const [wanted, request] = useState(false);
  const generated = useApi<{ suggested_input: Contrast | null }>(
    wanted ? `/v1/datasets/${dataset}/flow/goals/search/${s.search_id}/contrast` : null,
  );
  const contrast = s.suggested_input ?? (!generated.previous && generated.data?.suggested_input);
  const next = s.next_test;
  const undecided = next?.unresolved;
  const choice = first.choices.find((x) => x.n === s.ask_for_rule);
  return (
    <details className="rounded-md bg-surface px-3 py-2" open>
      <summary className="cursor-pointer font-medium">
        {t("research.searchResult", {
          output: s.output,
          tested: p.tested,
          n: s.known.length,
          k: p.kept.length,
        })}
      </summary>
      <p className={subtle}>{s.meaning}</p>
      {s.count_formulas != null && (
        <p className={subtle}>{t("research.addedCounts", { n: s.count_formulas })}</p>
      )}
      {s.after_review && <p className="text-small">{t("research.afterReview")}</p>}
      {s.order && (
        <p className={subtle}>
          {s.order_skipped
            ? t("research.orderSkipped")
            : t("research.orderTest", { order: s.order })}
        </p>
      )}
      {first.consistent.map((item) => {
        const formula = p.kept.find((row) => row.id === item.column);
        return (
          <div className="mb-1.5 border-t border-line pt-1.5" key={item.column}>
            <div className="flex flex-wrap gap-2 text-small">
              <b>
                {item.column}
                {formula?.quantity === "count" && t("research.countUnit")}
              </b>
              <span>
                {t("research.edges", {
                  ok: displayNumber(item.ok_edge),
                  ng: displayNumber(item.ng_edge),
                })}
              </span>
            </div>
            <div className={"mt-1 " + subtle}>{formula?.meaning.join(" → ")}</div>
          </div>
        );
      })}
      {!p.kept.length && <p className="text-failed">{t("research.noFormula")}</p>}
      {first.ask === null && first.consistent.length > 1 && (
        <p className="text-small">{t("research.agreed")}</p>
      )}
      {choice && (
        <p className="text-small">
          <b>{t("research.askRule", { n: choice.n })}</b>{" "}
          {t("research.caseOutcomes", {
            n: choice.n,
            ok: choice.ok[1] ?? 0,
            ng: choice.ng[1] ?? 0,
          })}
        </p>
      )}
      {s.challenge && (
        <p className="text-small">
          {t("research.challenge", { n: s.challenge.n, other: s.challenge.other_n })}
        </p>
      )}
      {first.ask !== null && first.ask !== choice?.n && (
        <p className="text-small">{t("research.askVerdict", { n: first.ask })}</p>
      )}
      {next && undecided && undecided.length > 0 && (
        <div className="my-2 rounded-lg border border-line bg-sheet p-3 text-small">
          <b>{t("research.split", { n: undecided.length })}</b>
          <p className="my-1">
            {t(next.kind === "locate_boundary" ? "research.locateBoundary" : "research.splitHint")}
          </p>
          {next.n && next.if_ok && next.if_ng && (
            <p className={subtle}>
              {t("research.afterCheck", {
                n: next.n,
                ok: next.if_ok.patterns,
                ng: next.if_ng.patterns,
              })}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {(expanded ? undecided : undecided.slice(0, 8)).map((n) => (
              <a
                key={n}
                className="inline-flex flex-col items-center gap-1 text-action underline"
                target="_blank"
                rel="noopener"
                href={researchLink(dataset, {
                  result: s.run_id,
                  against: "",
                  image: images[n - 1],
                  output: s.output,
                })}
              >
                {images[n - 1] && (
                  <img
                    src={thumbnailUrl(images[n - 1]!, 168)}
                    alt=""
                    loading="lazy"
                    className="h-12 w-16 rounded bg-surface object-contain"
                  />
                )}
                {t("research.image", { n })}
              </a>
            ))}
            {undecided.length > 8 && (
              <button type="button" className={action} onClick={() => showAll(!expanded)}>
                {t(expanded ? "research.fewer" : "research.allUnresolved")}
              </button>
            )}
          </div>
        </div>
      )}
      {!contrast &&
        s.order &&
        first.ask === null &&
        first.consistent.length > 1 &&
        (wanted ? (
          <p className={subtle} role="status">
            {generated.error
              ? generated.error.message
              : t(generated.data ? "research.noInputFound" : "flow.loading")}
          </p>
        ) : (
          <button className={action} type="button" onClick={() => request(true)}>
            {t("research.makeInput")}
          </button>
        ))}
      {contrast && (
        <div className="my-3 rounded-md border border-line bg-sheet p-3 text-small">
          <strong>{t("research.hypothetical")}</strong>
          <div className="my-2 flex flex-wrap gap-1">
            {contrast.vector.map((v, i) => (
              <span className={tag} key={i}>
                {displayNumber(v)}
              </span>
            ))}
          </div>
          {(["ok", "ng"] as const).map((key) => (
            <div className="flex flex-wrap gap-2" key={key}>
              <b>{key.toUpperCase()}</b>
              {contrast[key].map((x) => (
                <span key={x.column}>
                  {x.column} · {displayNumber(x.value)}
                </span>
              ))}
            </div>
          ))}
          {contrast.undecided > 0 && (
            <div>{t("research.stillOpen", { n: contrast.undecided })}</div>
          )}
          <p className={subtle}>{t("research.inputHint")}</p>
        </div>
      )}
      {s.sign_check && (
        <div className="my-2 rounded-lg border border-line bg-sheet p-3 text-small">
          <b>{t("research.signTitle")}</b>
          <p className="my-1">
            {t("research.signExample", {
              n: s.sign_check.n,
              value: displayNumber(s.sign_check.value),
              opposite: displayNumber(s.sign_check.opposite),
              verdict: s.sign_check.verdict,
            })}
          </p>
          <a
            className="inline-flex items-center gap-2 text-action underline"
            target="_blank"
            rel="noopener"
            href={researchLink(dataset, {
              result: s.run_id,
              against: "",
              image: images[s.sign_check.n - 1],
              output: s.output,
            })}
          >
            {images[s.sign_check.n - 1] && (
              <img
                src={thumbnailUrl(images[s.sign_check.n - 1]!, 188)}
                className="h-14 w-20 rounded bg-surface object-contain"
                alt=""
                loading="lazy"
              />
            )}
            {t("research.image", { n: s.sign_check.n })} <ExternalLink size={13} />
          </a>
        </div>
      )}
      {next?.kind === "test_transfer" && <p className={subtle}>{t("research.transfer")}</p>}
      {p.rejected.length > 0 && (
        <details>
          <summary className="cursor-pointer text-small text-action">
            {t("research.rejected")}
          </summary>
          {p.rejected.map((x) => (
            <div key={x.id} className="mt-2 border-t border-line pt-1.5 text-small">
              <b className="break-all">
                {x.id}　{x.chain.join(" → ")}
              </b>
              <div className="flex flex-wrap gap-x-4 tabular-nums">
                {(["ok", "ng"] as const).map((k) => (
                  <span key={k}>
                    {k.toUpperCase()}　
                    {x[k].map(([i, v]) => `#${i} (${displayNumber(v)})`).join(" – ")}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </details>
      )}
    </details>
  );
}

function GoalCard({
  dataset,
  goal,
  ask,
  showPast,
}: {
  dataset: string;
  goal: Goal;
  ask: Ask;
  showPast: (n: number) => void;
}) {
  const [selected, select] = useState("");
  const review = goal.review;
  const run = goal.runs.find((x) => x.run_id === (selected || review?.run_id)) ?? goal.runs[0];
  const searches = goal.searches.filter((s) => s.run_id === run?.run_id);
  const otherSearch = goal.searches.find((s) => s.run_id !== run?.run_id);
  return (
    <article className="space-y-3 rounded-xl border border-line p-4 break-words">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={subtle}>
          {t("research.goalNumber", { id: goal.id })}　{new Date(goal.at).toLocaleString()}
          {goal.source_number !== null && (
            <button
              type="button"
              className="ml-2 text-small text-action underline"
              onClick={() => {
                if (goal.source_number) showPast(goal.source_number);
              }}
            >
              {t("research.source", { n: goal.source_number })}
            </button>
          )}
        </div>
        {run && (
          <label className="flex min-w-0 flex-wrap items-center gap-1.5 text-small">
            {t("research.viewRun", { n: goal.runs.length, total: goal.run_count })}
            <select
              value={run.run_id}
              onChange={(e) => select(e.target.value)}
              className="max-w-full rounded-md border border-line bg-sheet px-2 py-1"
              aria-label={t("research.changeRun")}
            >
              {goal.runs.map((r, i) => (
                <option key={r.run_id} value={r.run_id}>
                  {i === 0 ? t("research.newest") + " · " : ""}
                  {t("research.runName", { write: r.write_id ?? "—", n: r.images })}
                  {r.trial ? " · " + t("research.variant", { n: (r.variant ?? 0) + 1 }) : ""}
                  {review?.run_id === r.run_id ? " · " + t("research.reviewed") : ""}
                  {goal.runs.length > 1 ? " · " + r.run_id.slice(5, 11) : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <h3 className="m-0 text-body font-semibold leading-relaxed">{goal.goal}</h3>
      {goal.predictions.map((p, i) => {
        const obs = run?.observations[i];
        const where = p.other_n !== null ? "#" + p.other_n : displayNumber(p.constant ?? undefined);
        const comparison = operators[p.relation];
        return (
          <div className="flex flex-wrap items-start gap-3 border-t border-line pt-3" key={i}>
            <div className="flex flex-wrap gap-2 text-center text-small">
              {(p.other_n === null ? [p.n] : [p.n, p.other_n]).map((n) => {
                const image = goal.images[n - 1];
                if (!image) return null;
                const pic = (
                  <img
                    className="w-24 rounded-md bg-surface object-contain"
                    src={thumbnailUrl(image, 240)}
                    alt={t("research.image", { n })}
                  />
                );
                return (
                  <div className="w-24 shrink-0" key={n}>
                    {run?.state === "done" && obs?.operands ? (
                      <a
                        target="_blank"
                        rel="noopener"
                        href={researchLink(dataset, {
                          result: run.run_id,
                          against: "",
                          image,
                          output: p.output,
                        })}
                      >
                        {pic}
                      </a>
                    ) : (
                      pic
                    )}
                    <span>{t("research.image", { n })}</span>
                  </div>
                );
              })}
            </div>
            <div className="min-w-0 flex-1 basis-60">
              <p className="m-0 leading-relaxed">
                <b>{i + 1}.</b> {p.idea}
              </p>
              <div className="my-2 flex flex-wrap items-center gap-2 tabular-nums">
                <span className={tag}>
                  {p.output} · {t(`research.metric.${p.metric}`, { n: p.position ?? 0 })}{" "}
                  {comparison} {where}
                </span>
                {obs?.operands && (
                  <span className="text-body">
                    {t("research.measured")} {p.other_n !== null ? "#" + p.n + " = " : ""}
                    <b>{displayNumber(obs.operands[0])}</b>
                    {p.other_n !== null && (
                      <>
                        {" · #" + p.other_n + " = "}
                        <b>{displayNumber(obs.operands[1])}</b>
                      </>
                    )}
                  </span>
                )}
                <strong
                  className={
                    obs?.status === "matched"
                      ? "text-action"
                      : obs?.status === "contradicted"
                        ? "text-failed"
                        : "text-muted-foreground"
                  }
                >
                  {t(
                    `research.${obs?.status ?? (run?.state === "failed" ? "stopped" : "pending")}`,
                  )}
                </strong>
                {review?.chosen === i + 1 && review.run_id === run?.run_id && (
                  <b className="text-small">{t(`research.${review.decision}`)}</b>
                )}
              </div>
              {obs?.cause && <div className="text-small">{t(`research.cause.${obs.cause}`)}</div>}
              <div className={subtle}>
                {t("research.rejectIf")}　{p.reject_if}
              </div>
            </div>
          </div>
        );
      })}
      {run?.state === "done" && !run.complete && (
        <p className="text-small text-processing-ink">{t("research.incomplete")}</p>
      )}
      {searches.map((s, i) => (
        <SearchEvidence
          key={s.search_id ?? s.run_id + i}
          value={s}
          dataset={dataset}
          images={goal.images}
        />
      ))}
      {otherSearch && !searches.length && (
        <button
          type="button"
          className="text-small text-action underline"
          onClick={() => select(otherSearch.run_id)}
        >
          {t("research.seeSearch")}
        </button>
      )}
      {review ? (
        <div className="border-l-2 border-action bg-surface p-3 text-body leading-relaxed">
          <b>{t(`research.${review.decision}`)}</b>　{review.reason}
          {run?.run_id !== review.run_id && (
            <button
              type="button"
              className="ml-2 text-small text-action underline"
              onClick={() => select(review.run_id)}
            >
              {t("research.seeReview")}
            </button>
          )}
        </div>
      ) : (
        <p className={subtle}>{t("research.noDecision")}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {run?.state === "done" && (
          <Visit
            href={researchLink(dataset, { result: run.run_id, against: "" })}
            label={t("research.openResults")}
          />
        )}
        <button
          type="button"
          className={action + " ml-auto"}
          onClick={() => ask(t("research.retryPrompt", { id: goal.id, goal: goal.goal }))}
        >
          <MessageSquarePlus size={14} />
          {t("research.retry")}
        </button>
      </div>
    </article>
  );
}

export function FlowResearch({ datasetId, route }: { datasetId: string; route?: FlowRoute }) {
  const [examples, setExamples] = useState<Page>();
  const choice =
    route?.research === "past" || route?.research === "functions" || route?.research === "goals"
      ? route.research
      : examples;
  const open = !!choice;
  function choose(page: Page) {
    if (!route) return setExamples(page);
    (choice ? goReplacing : visitFlowPage)({ ...route, research: page });
  }
  function close() {
    if (route) leaveFlowPage(route, { ...route, research: undefined });
    else setExamples(undefined);
  }
  const [source, setSource] = useState("");
  const [drafts, setDraft] = useAskDrafts(placeKey(datasetId));
  const talk = useOpenTalk();
  const base = `/v1/datasets/${datasetId}/flow`;
  const data = useApi<{ goals: Goal[] }>(open && choice === "goals" ? base + "/goals" : null);
  const goals = data.previous ? undefined : data.data?.goals;
  const page = choice ?? "past";
  function ask(prompt: string) {
    const original = drafts.steward ?? "";
    if (!original.includes(prompt))
      setDraft("steward", [original, prompt].filter(Boolean).join("\n"));
    close();
    talk();
  }
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-action hover:bg-selected data-[state=open]:bg-selected"
          title={t("research.goals") + " · " + t("research.past")}
        >
          <BookOpen size={15} />
          {t("research.references")}
          <ChevronDown size={14} />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-50 min-w-44 rounded-md border border-line bg-sheet p-1 text-body shadow-lg"
          >
            {(["goals", "past", "functions"] as const).map((page) => (
              <DropdownMenu.Item
                key={page}
                className="cursor-pointer rounded px-3 py-2 outline-none data-[highlighted]:bg-selected"
                onSelect={() => {
                  setSource("");
                  choose(page);
                }}
              >
                {t(`research.${page}`)}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={t(`research.${page}`)}
        wide
      >
        <div className="space-y-4 p-5 text-body">
          {page === "functions" ? (
            <FunctionLibrary
              key={datasetId}
              base={base}
              ask={ask}
              initial={route?.functionVersion}
            />
          ) : page === "past" ? (
            <Past base={base} ask={ask} initial={source} key={source} />
          ) : data.error ? (
            <p role="alert">{data.error.message}</p>
          ) : !goals ? (
            <p role="status">{t("flow.loading")}</p>
          ) : goals.length ? (
            <>
              <p className={subtle}>{t("research.intro")}</p>
              {goals.map((goal) => (
                <GoalCard
                  key={goal.id}
                  dataset={datasetId}
                  goal={goal}
                  ask={ask}
                  showPast={(n) => {
                    setSource("#" + n);
                    choose("past");
                  }}
                />
              ))}
            </>
          ) : (
            <div>
              <p>{t("research.empty")}</p>
              <button
                type="button"
                className={action}
                onClick={() => ask(t("research.firstPrompt"))}
              >
                <MessageSquarePlus size={14} />
                {t("research.new")}
              </button>
            </div>
          )}
        </div>
      </Dialog>
    </>
  );
}
