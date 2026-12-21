import { useExampleText } from "@/i18n/exampleText";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { ChevronRight, MessageSquarePlus } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { t, when } from "@/i18n";
import { placeKey, useAskDrafts, useStudyList, useStudyPictures } from "@/lib/viewState";
import type { StudySelection } from "@/lib/route";
import { useApi } from "@/lib/useApi";
import { useChatPins } from "./FlowPins";
import { useOpenTalk } from "@/screens/AgentShell";
import { heldText, indexedArgument, movedKey, parameterLabel } from "./flowRanges";
import type { Study, StudyView } from "./flowStudy";
import {
  byOrder,
  choiceCaptions,
  decisionFor,
  imageDifference,
  decisions,
  issues,
  requestStudy,
  parameterPath,
  trialChange,
  trialValue,
  type Decision,
  type Evidence,
  type Issue,
  type Order,
  type Series,
} from "./review";
import { LatestOutput, Locator, ReviewExamples, type OpenRecord } from "./ReviewExamples";
import { TrialDetails } from "./StudyPanel";
import "./studyReview.css";

const from = (d: Decision) =>
  d.series.step?.call || d.series.step?.does || d.series.step?.section?.name;
const step = (d: Decision) => parameterPath(d.series);

function IssueList({
  dataset,
  write,
  activeEvidence,
  items,
  pick,
  chosen,
  decision,
  locator,
}: {
  dataset: string;
  write: number;
  activeEvidence?: Evidence;
  items: Issue[];
  pick: (id: string) => void;
  chosen: Issue;
  decision: Decision;
  locator: ReactNode;
}) {
  const word = useExampleText();
  const { order, setOrder, filter, setFilter } = useStudyList(dataset, write);
  const heading = (d: Decision) => {
    const picture = d.choice?.comparisons?.[0] ?? d.choice?.supplements?.[0];
    const regions = d === decision ? activeEvidence?.regions : picture?.regions;
    return (
      d.choice?.question?.trim() ||
      (regions?.every((r) => r.label) &&
        regions.map((r, i) => (i ? "② " : "① ") + r.label).join("　")) ||
      d.title
    );
  };
  const accepts = (d: Decision) =>
    [
      d.title,
      word(heading(d)),
      d.choice?.criterion,
      ...(d.choice?.comparisons ?? d.choice?.supplements ?? []).flatMap((p) =>
        p.regions.map((r) => r.goal),
      ),
      step(d),
      from(d),
      d.series.arg,
      d.series.step?.section?.name && word(d.series.step.section.name),
      d.series.target,
      d.choice?.concern,
      ...d.series.goals.map((g) => g.goal),
    ]
      .join(" ")
      .toLowerCase()
      .includes(filter.trim().toLowerCase());
  const shown = (i: Issue) => {
    const active = i === chosen ? decision : i.main;
    return accepts(active) ? active : i.items.find(accepts);
  };
  const matches = items.filter(shown);
  const selectedVisible = shown(chosen) === decision;
  const groups = byOrder(matches, order);
  const nav = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = nav.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!nav.current || !target) return;
    const a = target.getBoundingClientRect(),
      b = nav.current.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) nav.current.scrollTop += a.top - b.top - 36;
  }, [chosen.id, order]);
  return (
    <aside className="review-aside">
      {locator}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <b>{t("review.checks", { n: items.length })}</b>
        <select
          className="review-select"
          aria-label={t("review.order")}
          value={order}
          onChange={(e) => setOrder(e.target.value as Order)}
        >
          {["priority", "goal", "flow", "time"].map((x) => (
            <option value={x} key={x}>
              {t(`review.order.${x}`)}
            </option>
          ))}
        </select>
      </div>
      {items.length > 7 && (
        <input
          className="review-search"
          type="search"
          aria-label={t("review.search")}
          placeholder={t("review.search")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <select
        aria-label={t("review.select")}
        className="review-select review-narrow"
        value={selectedVisible ? chosen.id : ""}
        onChange={(e) => {
          const entry = items.find((v) => v.id === e.target.value);
          if (entry) pick((shown(entry) ?? entry.main).id);
        }}
      >
        {!selectedVisible && (
          <option disabled value="">
            {t(matches.length ? "review.select" : "review.noMatch")}
          </option>
        )}
        {groups.map(([label, members]) => (
          <optgroup label={label} key={label}>
            {members.map((i) => (
              <option key={i.id} value={i.id}>
                {heading(shown(i) ?? i.main)} · {step(shown(i) ?? i.main)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="review-options" ref={nav} aria-label={t("review.select")}>
        {groups.map(([label, members], n) => (
          <details
            key={order + label}
            open={n < 2 || members.includes(chosen) || !!filter || order !== "priority"}
          >
            <summary>
              <span>{word(label)}</span> <b>{members.length}</b>
            </summary>
            {members.map((i) => {
              const d = shown(i) ?? i.main;
              return (
                <button
                  key={i.id}
                  type="button"
                  aria-current={decision === d}
                  className="review-item"
                  onClick={() => pick(d.id)}
                >
                  <span className="review-reason" data-priority={d.priority} data-reason={d.why}>
                    {t(`review.why.${d.why}`)}
                  </span>
                  <strong>{word(heading(d))}</strong>
                  <span className="text-small text-muted-foreground">
                    {step(d)}　<b>{trialChange(d)}</b>
                  </span>
                </button>
              );
            })}
          </details>
        ))}
        {!matches.length && <p className="text-small">{t("review.noMatch")}</p>}
      </div>
    </aside>
  );
}

function useStudyDraft(dataset: string) {
  const [drafts, setDraft] = useAskDrafts(placeKey(dataset));
  const talk = useOpenTalk();
  return (text: string) => {
    const was = drafts.steward ?? "";
    if (!was.includes(text)) setDraft("steward", [was, text].filter(Boolean).join("\n\n") + "\n");
    talk();
  };
}

export type StudyNavigation = {
  comparison?: string;
  evidence?: StudySelection;
  latestOutput?: string;
  pick: (
    id: string,
    selection?: StudySelection,
    latest?: { image?: string; output: string },
  ) => void;
  locate: (at: string, arg: string, id?: string, selection?: StudySelection) => void;
};
type Props = StudyNavigation & {
  context: StudyView;
  current?: string;
  currentNumber?: number | null;
  assessment?: number | null;
  imageId?: string | null;
  images: DatasetImage[];
  open: OpenRecord;
};

function useComparison(props: Props, decision?: Decision, selected?: Decision) {
  const {
    context: { dataset },
    current,
  } = props;
  const active = selected ? props.evidence : undefined;
  const reference = active?.reference ?? decision?.center;
  const q = new URLSearchParams({ reference: String(reference) });
  if (props.context.study) q.set("write", String(props.context.study.write));
  if (active) {
    q.set("image_id", active.image);
    q.set("output", active.output);
  }
  if (current) q.set("latest", current);
  const read = useApi<Evidence>(
    decision ? `/v1/datasets/${dataset}/flow/study/review/${decision.id}?${q}` : null,
  );
  const data = read.previous ? undefined : (read.data ?? undefined);
  const selection =
    data?.image && data.output && reference != null
      ? { image: data.image, output: data.output, reference }
      : undefined;
  return { read, data, selection, active };
}

function runOutputLabel(number?: number | null) {
  return number == null
    ? t("review.final")
    : t("review.final") + " · " + t("report.record", { n: number });
}

export function StudyReview(props: Props) {
  const word = useExampleText();
  const { context, comparison, current, images, imageId, open } = props;
  const { study: source, dataset } = context;
  const { assessment } = props;
  const study = useMemo(() => {
    if (!source || assessment == null) return source;

    return { ...source, history: source.history.filter((h) => h.id <= assessment) };
  }, [source, assessment]);
  const draft = useStudyDraft(dataset);
  const index = useApi<{ series: Series[] }>(
    study ? `/v1/datasets/${dataset}/flow/study/review?write=${study.write}` : null,
  );
  const list = useMemo(
    () => (study && index.data && !index.previous ? decisions(study, index.data.series, word) : []),
    [study, index.data, index.previous, word],
  );
  const items = useMemo(() => issues(list), [list]);
  const selected = decisionFor(list, comparison);
  const chosen =
    items.find((i) => selected && i.items.includes(selected)) ??
    byOrder(items, "priority")[0]?.[1][0];
  const observed = useComparison(props, selected ?? chosen?.main, selected);
  const view = current && props.latestOutput != null ? "latest" : "checks";
  const point = observed.selection ?? props.evidence;
  const selectOutput = (image?: string, output = "") =>
    props.pick(comparison ?? chosen?.main.id ?? "", point, { image, output });
  const unmeasured =
    study?.parameters.filter((p) => !list.some((item) => item.key === movedKey(p.at, p.arg))) ?? [];
  const original = comparison ?? chosen?.main.id;
  const previous = study?.history.find((h) => h.write === study.write && h.remaining);
  const final = study?.history.find(
    (h) => h.run === current && (assessment == null || h.id === assessment),
  );
  const gaps = final ?? previous;
  if ((!study && !context.error) || index.loading || index.previous)
    return <p role="status">{t("flow.loading")}</p>;
  if (comparison && !selected && !index.error && study)
    return (
      <p role="status" className="text-processing-ink">
        {t("basis.unavailable")}{" "}
        <button type="button" className="review-link" onClick={() => props.pick("")}>
          {t("review.compare")}
        </button>
      </p>
    );
  return (
    <section className="review-workspace" data-study-review>
      {(gaps?.remaining || (current && chosen)) && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {current && chosen && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                className="review-tag"
                aria-pressed={view === "checks"}
                onClick={() => props.pick(comparison ?? chosen.main.id, point)}
              >
                {t("review.compare")}
              </button>
              <button
                type="button"
                className="review-tag"
                aria-pressed={view === "latest"}
                onClick={() => selectOutput(point?.image, point?.output)}
              >
                {runOutputLabel(props.currentNumber)}
              </button>
            </div>
          )}
          {gaps?.remaining && (
            <details className="review-gap min-w-0 flex-1 basis-56">
              <summary className="cursor-pointer text-small text-processing-ink">
                <b>{t(final ? "review.gaps" : "review.previousGaps")}</b>　
                <span>{gaps.remaining}</span>
              </summary>
              <p className="mt-1 text-body">{gaps.remaining}</p>
            </details>
          )}
        </div>
      )}
      {index.error && (
        <p role="alert" className="text-failed">
          {index.error.message}
        </p>
      )}
      {comparison && !selected && (
        <p role="status" className="text-processing-ink">
          {t("review.otherTrial")}
        </p>
      )}
      {chosen && study && (view === "checks" || !current) ? (
        <Comparison
          {...props}
          study={study}
          list={items}
          chosen={chosen}
          decision={selected ?? chosen.main}
          observed={observed}
        />
      ) : (
        <>
          {current && view === "latest" && (
            <LatestOutput
              key={current}
              dataset={dataset}
              run={current}
              images={images}
              initial={imageId}
              initialOutput={props.latestOutput}
              select={selectOutput}
              open={open}
            />
          )}
          {!chosen && study && !index.error && (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-body">
              <span>{final?.no_tuning || t("review.noTrials")}</span>
              {!final?.no_tuning && (
                <button
                  className="review-link"
                  type="button"
                  onClick={() => draft(t("study.prompt"))}
                >
                  {t("study.ask")}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {!!unmeasured.length && !index.error && (
        <details className="mt-3 text-small">
          <summary className="cursor-pointer text-muted-foreground">
            {t("review.unmeasured", { n: unmeasured.length })}
          </summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {unmeasured.map((p) => (
              <button
                key={movedKey(p.at, p.arg)}
                type="button"
                className="review-tag"
                onClick={() => props.locate(p.at, p.arg)}
              >
                {p.at} · {p.at.startsWith("input:") ? parameterLabel(p) : indexedArgument(p.arg)} ={" "}
                {p.value}
              </button>
            ))}
          </div>
        </details>
      )}
      {!!study && (context.sweeps.length > 0 || !!original) && (
        <TrialDetails
          key={original}
          context={context}
          id={original}
          request={() => draft(t("study.prompt"))}
        />
      )}
    </section>
  );
}

function Comparison({
  context,
  study,
  decision: d,
  currentNumber,
  observed,
  chosen,
  pick,
  images,
  list,
  open,
  locate,
}: Props & {
  observed: ReturnType<typeof useComparison>;
  study: Study;
  decision: Decision;
  chosen: Issue;
  list: Issue[];
}) {
  const s = d.series;
  const pins = useChatPins();
  const [drafts, setDraft] = useAskDrafts(placeKey(context.dataset));
  const openTalk = useOpenTalk();
  const { read, data, selection, active } = observed;
  const display = useStudyPictures(context.dataset, d.id);
  const reference = selection?.reference ?? active?.reference ?? d.center;
  const change = (update: Partial<StudySelection>) => {
    if (selection) pick(d.id, { ...selection, ...update });
  };
  const word = useExampleText();
  const names = new Map(images.map((i) => [i.image_id, i.name]));
  const reason = d.choice?.reason ?? (d.ai != null ? d.param?.adjusted?.reason : null);
  const latest = data?.latest;
  const captions = choiceCaptions(data, d.ai);
  const count = data?.images.filter((i) => i.changed).length ?? 0;
  const chosenName =
    d.ai != null
      ? t("study.ai")
      : d.param?.value === d.center
        ? t("study.saved")
        : t("review.base");
  const equivalent = data?.examples.find((e) => e.value === reference)?.same ?? [];
  const ask = () => {
    if (!pins || !data?.image || !data.output) return;
    pins.attachStudy({
      title: step(d) + " · " + word(data.output),
      detail: requestStudy(d, study, data, reference),
      point: { trial_id: d.id, output: data.output, image_id: data.image, reference },
    });
    if (!drafts.steward?.trim()) setDraft("steward", t("review.requestGoal"));
    openTalk();
  };
  return (
    <div className="review-layout">
      <IssueList
        dataset={context.dataset}
        write={study.write}
        activeEvidence={data}
        items={list}
        pick={pick}
        chosen={chosen}
        decision={d}
        locator={
          data && (
            <Locator
              dataset={context.dataset}
              data={data}
              marked={display.marked || data.pixels == null}
            />
          )
        }
      />
      <article className="review-main">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-small text-muted-foreground">
            <div className="w-full">{s.step?.section?.name && word(s.step.section.name)}</div>
            <button
              type="button"
              className="review-link flex-wrap text-left text-body"
              onClick={() => locate(s.at, s.arg, d.id, selection)}
              title={t("review.goToParameter")}
            >
              <span>
                {step(d)}　{trialChange(d)}
              </span>
              <span className="inline-flex items-center whitespace-nowrap text-small">
                {t("review.locate")}
                <ChevronRight className="shrink-0" size={15} />
              </span>
            </button>
            {chosen.items.length === 1 && (
              <span>
                {s.trials.every((v) => v.manual) ? t("study.person") + " · " : ""}
                {t("review.source", { n: s.write_id })}
              </span>
            )}
          </div>
          <button
            type="button"
            className="review-ask disabled:opacity-50"
            disabled={!data?.image || !data.output}
            onClick={ask}
          >
            <MessageSquarePlus size={15} />
            {t("review.ask")}
          </button>
        </div>
        <h2 className="review-title mt-2 mb-1 text-title leading-snug font-semibold">
          {captions.length ? (
            <>
              <span className="text-action">
                {chosenName} {trialValue(s, d.center)}
              </span>
              {captions.map((caption, i) => (
                <span key={i}>
                  <b className="review-badge">{i + 1}</b>
                  {caption}
                </span>
              ))}
            </>
          ) : (
            d.title
          )}
        </h2>
        {data?.explanation && <p className="mb-1 leading-snug">{data.explanation}</p>}
        {d.choice?.concern && <p className="text-processing-ink">{d.choice.concern}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
          {!captions.length && (
            <b className="text-action">
              {chosenName} {trialValue(s, d.ai ?? d.center)}
            </b>
          )}
          {d.param && d.param.value !== (d.ai ?? d.center) && (
            <span>
              {t("study.saved")} {trialValue(s, d.param.value)}
            </span>
          )}
          {s.vector && s.arg.includes(".") && (
            <span>
              {s.arg.split(".")[0]} = [
              {s.vector.map((n, i) => (
                <span key={i}>
                  {i ? ", " : ""}
                  {i === Number(s.arg.split(".")[1]) ? (
                    <b className="text-action underline">{d.ai ?? d.center}</b>
                  ) : (
                    n
                  )}
                </span>
              ))}
              ]
            </span>
          )}
          <span>
            {t("review.range", {
              low: s.values[0].value,
              high: s.values.at(-1)!.value,
              n: s.values.length,
            })}
          </span>
          {chosen.items.length > 1 && (
            <select
              className="review-select"
              aria-label={t("review.conditions")}
              value={d.id}
              onChange={(e) => pick(e.target.value)}
            >
              {chosen.items.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.series.trials.every((i) => i.manual) ? t("study.person") + " · " : ""}
                  {chosen.items.some((x) => x.key !== d.key) ? step(v) + " · " : ""}
                  {t("review.source", { n: v.series.write_id })} · {when(v.series.trials[0].time)}
                </option>
              ))}
            </select>
          )}
        </div>
        {data?.image && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {data.outputs.map((k) => (
              <button
                key={k}
                type="button"
                className="review-tag"
                aria-pressed={k === data.output}
                onClick={() => change({ output: k })}
              >
                {word(k)}
                {s.changed_outputs.includes(k) && k !== data.output && (
                  <span className="ml-1">{t("review.changedTag")}</span>
                )}
              </button>
            ))}
            {data.images.length > 1 ? (
              <>
                <span className="ml-auto text-small">
                  {t("review.changed", { n: count, total: data.images.length })}
                </span>
                <select
                  className="review-select"
                  aria-label={t("diff.input")}
                  title={t("review.imageOrder")}
                  value={data.image}
                  onChange={(e) => change({ image: e.target.value })}
                >
                  {data.images.map((i) => (
                    <option key={i.id} value={i.id}>
                      {imageDifference(i)}
                      {names.get(i.id) ?? i.id}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <span className="ml-auto max-w-full truncate text-small text-muted-foreground">
                {data.name}
              </span>
            )}
          </div>
        )}
        {read.error ? (
          <p role="alert" className="text-failed">
            {read.error.message}
            {active && (
              <button type="button" className="review-link ml-2" onClick={() => pick(d.id)}>
                {t("review.reset", { n: d.center })}
              </button>
            )}
          </p>
        ) : data ? (
          <ReviewExamples
            key={d.id}
            dataset={context.dataset}
            decision={d}
            data={data}
            display={display}
            open={open}
          />
        ) : (
          <p role="status" className="min-h-40">
            {t("flow.loading")}
          </p>
        )}
        <div className="review-note">
          {reason ? (
            <p>
              <b>{t("review.reason")}</b>　{reason}
            </p>
          ) : (
            <p>{t("review.noDecision")}</p>
          )}
          {data?.supplement && (
            <p className="text-small text-muted-foreground">{t("review.supplement")}</p>
          )}
          {equivalent.length > 1 && (
            <p className="text-small">
              {t("review.equivalent", { values: equivalent.join(", ") })}
            </p>
          )}
          {latest && (
            <div className="mt-1 flex flex-wrap items-center gap-1 text-small">
              <b>{runOutputLabel(currentNumber)}</b>
              <span>
                {t(
                  latest.areas?.length && !latest.areas.some(Boolean)
                    ? "review.latest.regions"
                    : `review.latest.${latest.status}`,
                  { n: reference },
                )}
              </span>
              {latest.areas?.some(Boolean) && (
                <span>{t("review.areaChanges", { counts: latest.areas.join(" / ") })}</span>
              )}
              {latest.status !== "missing" && (
                <button
                  type="button"
                  className="review-link ml-auto"
                  onClick={() =>
                    open(
                      latest.run,
                      data?.examples.find((e) => e.value === reference)?.run ?? "",
                      data?.image,
                      data?.output,
                    )
                  }
                >
                  {t("review.compareLatest")} ›
                </button>
              )}
            </div>
          )}
        </div>
        <details key={"values-" + d.id} className="review-more">
          <summary>{t("review.measured", { n: s.values.length, times: s.trials.length })}</summary>
          <p>{t("review.pickValue")}</p>
          {!!captions.length && <p>{d.choice?.criterion ?? d.title}</p>}
          <div className="flex flex-wrap gap-1.5">
            {s.values.map((v) => (
              <button
                type="button"
                key={v.value}
                className="review-tag"
                aria-pressed={v.value === reference}
                onClick={() => change({ reference: v.value })}
              >
                {v.value}
                {v.manual ? " · " + t("study.person") : ""}
                {v.failed ? " · " + t("grid.failed") : ""}
              </button>
            ))}
          </div>
          {reference !== d.center && (
            <button
              type="button"
              className="review-link"
              onClick={() => change({ reference: d.center })}
            >
              {t("review.reset", { n: d.center })}
            </button>
          )}
          {!!d.choice?.good.length && (
            <p>
              {t("study.good")}　{d.choice.good.join(", ")}
            </p>
          )}
          <p>
            {t("study.reference", { n: s.now })}　
            {t("review.changedAll", { n: s.changed, total: s.images })}
          </p>
          {s.held.length > 0 && <p>{t("review.held", { values: heldText(s.held) })}</p>}
          {s.target && s.target !== data?.output && (
            <p>{t("review.originalTarget", { name: word(s.target) })}</p>
          )}
          {d.choice?.question && <p>{d.choice.criterion}</p>}
          {s.goals.map((g) => (
            <p key={g.id}>
              {t("research.goals")} #{g.id}　{word(g.goal)}
            </p>
          ))}
          {s.trials.map((v) => (
            <button
              key={v.id}
              type="button"
              className="review-link mr-3"
              onClick={() => context.compare(v.id)}
            >
              {v.id === d.id && d.ai != null ? t("review.basis") : t("review.trial")} ·{" "}
              {when(v.time)} <ChevronRight size={13} />
            </button>
          ))}
        </details>
      </article>
    </div>
  );
}
