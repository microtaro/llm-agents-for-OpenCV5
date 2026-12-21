import { useExampleText } from "@/i18n/exampleText";
import { useLayoutEffect, useRef, useState, useImperativeHandle, type Ref } from "react";
import { ChevronUp, Images } from "lucide-react";
import { t } from "@/i18n";
import { visitFlowPage, goReplacing, useRoute, type ReportSelection } from "@/lib/route";
import type { DatasetImage } from "@/api/types";
import { outputShort } from "./flowChanges";
import { previewScale } from "./OutputThumbnail";
import {
  measurementLabel,
  outputValueLabel,
  sameOutput,
  total,
  type Outcome,
  type Result,
  type Saved,
} from "./outcomes";
import { ReviewPicture } from "./ReviewExamples";
import { ReportPictures } from "./ReportPictures";
import { Measured } from "./ReportBasis";
import {
  changeSummary,
  outputSummary,
  outputRows,
  reportChoices,
  hasReportPicture,
  reportRegions,
  relatedReadings,
  simpleReadings,
  vicinity,
  sharedRegion,
  type reportLabels,
  type Column,
  type Evaluation,
  type Report,
  type summarize,
} from "./report";
import { numberedOutput } from "./outputRoles";

type EvidenceProps = {
  visibleReport?: Ref<ReportSelection>;
  dataset: string;
  after: Outcome;
  before: Outcome | null;
  labels: ReturnType<typeof reportLabels>;
  images: DatasetImage[];
  review?: Evaluation;
  data: Report;
  stats: ReturnType<typeof summarize>;
};

function findingValue(word: (label: string) => string, row: Result, old?: Result) {
  const count = total(row);
  const previous = total(old);
  if (count == null) return "";
  const labels = Object.entries(row.outputs)
    .filter(([, v]) => v.objects)
    .map(([k]) => outputShort(word(k)))
    .join(" · ");
  const n = t("out.count", { n: count });
  return [
    (previous != null && previous !== count ? t("out.count", { n: previous }) + " → " : "") + n,
    labels,
  ]
    .filter(Boolean)
    .join("　");
}

function Findings({ dataset, data, images, after, stats }: EvidenceProps) {
  const word = useExampleText();
  const [more, expand] = useState(false);
  const show = data.findings.slice(0, more ? undefined : 2);
  return (
    <section className="report-findings" data-report-findings>
      <h3>{t("report.findings")}</h3>
      <div className="report-figures">
        {show.map((finding, i) => {
          const image = images.find((im) => im.image_id === finding.image_id);
          const row = stats.good.find((r) => r.image_id === finding.image_id);
          const marks = Object.values(row?.outputs ?? {}).flatMap((v) =>
            !v.frame || v.frame === "camera" ? (v.marks?.filter((m) => m.xywh) ?? []) : [],
          );
          const old = stats.earlier.get(finding.image_id);
          const name = image?.name;
          const box = finding.box;
          const region = image && box && vicinity(box, image.width, image.height);
          const sameFrame = image && row && data.output && row.outputs[data.output];
          const aligned =
            sameFrame &&
            sameFrame.shape?.[0] === image?.height &&
            sameFrame.shape?.[1] === image?.width &&
            (!sameFrame.frame || sameFrame.frame === "camera") &&
            sameFrame.ext === "png" &&
            !sameFrame.signed &&
            !sameFrame.preview &&
            !sameFrame.color_space;
          const picture = aligned ? sameFrame : { marks };
          const title = aligned
            ? word(data.output!)
            : marks.length
              ? t("report.marked")
              : t("review.input");
          return (
            <figure key={i} className="report-figure">
              <figcaption>
                <b>{name}</b>
                <span>{!aligned && row && findingValue(word, row, old)}</span>
              </figcaption>
              {image && row && box && region && (
                <div className={aligned ? "report-crops" : undefined}>
                  {aligned && (
                    <div>
                      <b>{t("review.input")}</b>
                      <ReviewPicture
                        dataset={dataset}
                        image={image}
                        saved={{ marks: [] }}
                        scale={previewScale([])}
                        box={region}
                        hint={box}
                        alt={name + " · " + t("review.input")}
                      />
                    </div>
                  )}
                  <div>
                    {aligned && <b>{title}</b>}
                    <ReviewPicture
                      dataset={dataset}
                      run={after.id}
                      image={image}
                      output={aligned ? data.output! : undefined}
                      saved={picture}
                      scale={previewScale([picture])}
                      alt={name + " · " + title}
                      box={region}
                      hint={marks.length && !aligned ? undefined : box}
                    />
                  </div>
                </div>
              )}
              <div className="report-observation">
                {image && box && !aligned && (
                  <span className="text-small text-muted-foreground">{title}　</span>
                )}
                {finding.author && <b>{t(`work.observed.${finding.author}`)}　</b>}
                {finding.text}
              </div>
            </figure>
          );
        })}
      </div>
      {data.findings.length > 2 && (
        <button
          type="button"
          className="review-link text-small"
          onClick={() => expand(!more)}
          aria-expanded={more}
        >
          {more ? t("report.collapse") : t("report.moreFindings", { n: data.findings.length - 2 })}
        </button>
      )}
    </section>
  );
}

function reading(value?: Saved, info?: string) {
  if (!value) return t("report.missing");
  const measured = measurementLabel(value, info);
  if (measured) return measured;
  if (value.value != null && typeof value.value === "object" && !hasReportPicture(value))
    return JSON.stringify(value.value);
  return outputValueLabel(value);
}

function OutputDetail({
  visibleReport,
  column,
  selected,
  select,
  stats,
  images,
  after,
  before,
  labels,
  dataset,
  review,
  data,
}: EvidenceProps & { column: Column; selected?: string; select: (image: string) => void }) {
  const route = useRoute();
  const rows = outputRows(column, stats, images);
  const list = useRef<HTMLDivElement>(null);
  const [changedOnly, filter] = useState(false);
  const subset = changedOnly ? rows.filter((r) => r.changed) : rows;
  const active =
    subset.find((r) => r.id === selected) ??
    subset.find((r) => r.id === column.example?.image_id) ??
    subset[0];

  useLayoutEffect(() => {
    const node = list.current;
    const item = node?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!node || !item) return;
    const viewport = node.getBoundingClientRect();
    const bounds = item.getBoundingClientRect();
    if (bounds.top < viewport.top) node.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) node.scrollTop += bounds.bottom - viewport.bottom;
    if (bounds.left < viewport.left) node.scrollLeft += bounds.left - viewport.left;
    else if (bounds.right > viewport.right) node.scrollLeft += bounds.right - viewport.right;
  }, [active?.id, changedOnly]);
  const word = useExampleText();
  const output = column.name;

  const visibleImage = active?.id;
  useImperativeHandle(visibleReport, () => ({ output, image: visibleImage }), [
    output,
    visibleImage,
  ]);
  const check = column.check;
  const observation = check?.observation ?? data.descriptions?.[output];
  const { previous: earlier, current: now } = labels;
  const visual = rows.some((r) => hasReportPicture(r.value) || hasReportPicture(r.previous));
  const perImage = rows.length > 1;
  const readings = visual ? [] : relatedReadings(stats.columns, column);
  const measures = visual ? simpleReadings(stats.focus).slice(0, 3) : [];
  const valuesAt = (row: (typeof rows)[number]) => {
    const old = stats.earlier.get(row.id);
    return measures.map((m) => {
      const value = row.row.outputs[m.name];
      const prev = old?.outputs[m.name];
      const info = after.value_specs?.[m.name]?.info;
      const left =
        old && !old.refusal && m.shared && !sameOutput(prev, value)
          ? reading(prev, before?.value_specs?.[m.name]?.info) + " → "
          : "";
      return { name: m.name, label: left + reading(value, info) };
    });
  };
  const allChanged = column.deltas.length === rows.length;
  const compare = column.shared && column.deltas.length > 0;
  const showList =
    perImage ||
    (!visual &&
      active &&
      (!observation || compare || reading(active.value) !== outputSummary(column.values)));
  const regions = active && visual ? reportRegions(column, active, review) : [];
  if (!observation && !visual && !showList && !active) return null;
  const image = active?.image;
  const cited = check?.image_id && rows.find((row) => row.id === check.image_id);
  return (
    <section className="report-detail" data-report-output={output} aria-label={word(output)}>
      <div className="report-section-title">
        <h3 className="sr-only">{word(output)}</h3>
        {check?.purpose && (
          <b className="text-small text-muted-foreground">{t(`report.purpose.${check.purpose}`)}</b>
        )}
        {!visual && active && !showList && (
          <strong className="text-title">
            {reading(active.value, after.value_specs?.[output]?.info)}
          </strong>
        )}
        {visual && active && perImage && (
          <span className="text-small text-muted-foreground">{active.name}</span>
        )}
        {active &&
          valuesAt(active).map((v) => (
            <span key={v.name} className="text-small text-muted-foreground">
              {word(v.name)}　<b className="text-body text-foreground tabular-nums">{v.label}</b>
            </span>
          ))}
        {perImage && route.screen === "flow" && (
          <button
            type="button"
            className="review-link text-small"
            data-report-gallery
            onClick={() =>
              visitFlowPage(
                {
                  screen: "flow",
                  datasetId: dataset,
                  shown: route.shown,
                  imageId: active?.id ?? route.imageId,
                  gallery: true,
                  report: after.id,
                  tab: "overview",
                  assessment: review?.id,
                  reportView: { output, image: active?.id },
                  process: route.process,
                },
                {
                  ...route,
                  report: after.id,
                  assessment: review?.id,
                  reportView: { output, image: active?.id },
                },
              )
            }
          >
            <Images size={15} />
            {t("report.tiles", { n: rows.length })}
          </button>
        )}
        {perImage && compare && column.deltas.length < rows.length && (
          <label className="ml-auto flex items-center gap-2 text-small">
            <input
              type="checkbox"
              checked={changedOnly}
              onChange={(e) => filter(e.target.checked)}
            />
            {t("report.onlyChanged", { n: column.deltas.length })}
          </label>
        )}
      </div>
      {stats.focus[0]?.name !== output && (
        <Measured facts={review?.facts ?? data.unassessed} output={output} />
      )}
      {observation && !regions.length && (
        <p className="report-observation">
          <b>{t(check ? "basis.observation" : "report.objective")}　</b>
          {cited && perImage && <b>{cited.name}　</b>}
          {word(observation)}
        </p>
      )}
      <div className="report-inspect">
        {showList && (
          <div className="report-inputs" ref={list} data-report-inputs key={String(changedOnly)}>
            {visual ? (
              subset.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => select(r.id)}
                  aria-pressed={r.id === active?.id}
                >
                  <span>{r.name}</span>
                  <small>
                    {r.changed && !allChanged && <b>{t("report.changedImage")} · </b>}
                    {measures.length
                      ? valuesAt(r)
                          .map((v) => v.label)
                          .join(" · ")
                      : r.value?.shape && !r.value.mask && !r.value.preview
                        ? ""
                        : reading(r.value, after.value_specs?.[output]?.info)}
                  </small>
                </button>
              ))
            ) : (
              <table>
                {readings.some((c) => c.deltas.length) && (
                  <caption>
                    {earlier} → {now}
                  </caption>
                )}
                <thead>
                  <tr>
                    <th>{t("report.inputName")}</th>
                    {readings.map((c) => (
                      <th key={c.name} data-active={c === column}>
                        {word(c.name)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {subset.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      {readings.map((c) => {
                        const old = stats.earlier.get(r.id);
                        const earlierValue = old?.outputs[c.name];
                        const value = r.row.outputs[c.name];
                        const different =
                          c.shared && old && !old.refusal && !sameOutput(earlierValue, value);
                        return (
                          <td key={c.name} data-active={c === column}>
                            {different && (
                              <span className="text-muted-foreground">
                                {reading(earlierValue, before?.value_specs?.[c.name]?.info)} →{" "}
                              </span>
                            )}
                            {reading(value, after.value_specs?.[c.name]?.info)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        {visual &&
          active &&
          (image ? (
            <ReportPictures
              key={active.id}
              {...{ dataset, image, output }}
              current={{ run: after.id, title: now, value: active.value }}
              previous={
                before && active.previous
                  ? { run: before.id, title: earlier, value: active.previous }
                  : undefined
              }
              changed={active.changed}
              region={sharedRegion(image, output, active.row, stats.earlier.get(active.id))}
              regions={regions}
            />
          ) : (
            <p>{t("report.imageGone")}</p>
          ))}
      </div>
      {observation && !!regions.length && (
        <details className="report-area px-0">
          <summary>{t("report.outputFacts")}</summary>
          <p className="report-observation">
            <b>{t("basis.observation")}　</b>
            {cited && perImage && <b>{cited.name}　</b>}
            {word(observation)}
          </p>
        </details>
      )}
    </section>
  );
}

export function ReportEvidence(props: EvidenceProps) {
  const word = useExampleText();
  const { after, before, labels, data, stats } = props;
  const { columns, earlier, changed, paired, focus } = stats;
  const route = useRoute();
  const view = route.screen === "flow" && route.report === after.id ? route.reportView : undefined;
  const selected = view?.output;
  const select = (output: string, image?: string) => {
    if (route.screen === "flow")
      goReplacing({
        ...route,
        results: true,
        tab: "overview",
        report: after.id,
        assessment: props.review?.id,
        reportView: { output, image },
      });
  };
  const { names, active, visible } = reportChoices(columns, data, selected);
  const others = columns.filter((c) => !visible.includes(c));
  const warning = others.some((c) => c.check?.state === "issue")
    ? t("report.check.issue")
    : others.some((c) => c.check?.state === "unchecked")
      ? t("report.check.unchecked")
      : null;
  const role = (column: Column) => data.output_roles?.find((r) => r.name === column.name)?.role;
  const pick = (column: Column) => {
    if (column !== active) select(column.name, view?.image ?? column.check?.image_id ?? undefined);
  };
  if (!columns.length && !stats.removed.length && !data.findings.length) return null;
  return (
    <section className="report-evidence" data-report-evidence>
      {!!active && (
        <nav className="report-choices" aria-label={t("report.selectOutput")}>
          {visible.map((column) => (
            <button
              type="button"
              key={column.name}
              data-report-select={column.name}
              aria-pressed={column === active}
              onClick={() => pick(column)}
            >
              <b>{numberedOutput(names, column.name, word(column.name))}</b>
              {column.check && (
                <span data-state={column.check.state}>
                  {t(`report.check.${column.check.state}`)}
                </span>
              )}
            </button>
          ))}
          {!!others.length && (
            <select
              className="review-select"
              value={others.includes(active) ? active.name : ""}
              aria-label={t("report.outputs")}
              onChange={(e) => {
                const item = columns.find((c) => c.name === e.target.value);
                if (item) pick(item);
              }}
            >
              <option value="" disabled>
                {t("report.moreOutputs", { n: others.length })}
                {warning && " · " + warning}
              </option>
              {others.map((c) => (
                <option key={c.name} value={c.name}>
                  {numberedOutput(names, c.name, word(c.name))}
                  {c.check ? " · " + t(`report.check.${c.check.state}`) : ""}
                </option>
              ))}
            </select>
          )}
        </nav>
      )}
      {before && (paired > 1 || paired < after.images || !columns.length) && (
        <span className="text-small text-muted-foreground">
          {labels.previous}
          {paired > 1 &&
            stats.complete &&
            (focus.length === columns.length
              ? t("report.matching", { changed: changed.size, same: paired - changed.size })
              : focus.length <= 3 &&
                t("report.primaryMatching", {
                  outputs: focus.map((c) => word(c.name)).join(" · "),
                  changed: changed.size,
                }))}
          {paired < after.images && t("report.paired", { paired, total: after.images })}
        </span>
      )}
      {!!stats.removed.length && (
        <p className="text-processing-ink">
          {t("report.removed", { list: stats.removed.map(word).join(" · ") })}
        </p>
      )}
      {active && (
        <OutputDetail
          {...props}
          column={active}
          key={active.name}
          selected={view?.output === active.name ? view.image : undefined}
          select={(image) => select(active.name, image)}
        />
      )}
      {!!columns.length && (
        <details className="report-basis report-values">
          <summary>{t("report.outputsTable")}</summary>
          <div className="report-outputs" data-compare={!!before}>
            <div className="report-output-head">
              <span>{t("report.output")}</span>
              <span>{labels.current}</span>
              {before && <span>{t("report.changeSince", { label: labels.previous })}</span>}
            </div>
            {columns.map((column) => {
              const check = column.check;
              return (
                <button
                  type="button"
                  key={column.name}
                  data-report-value={column.name}
                  aria-pressed={column === active}
                  onClick={() => pick(column)}
                >
                  <span>
                    <b>{numberedOutput(names, column.name, word(column.name))}</b>
                    {role(column) && (
                      <span className="text-small text-muted-foreground">
                        {t(`logic.role.${role(column)}`)}
                      </span>
                    )}
                    {check && (
                      <strong data-state={check.state}>{t(`report.check.${check.state}`)}</strong>
                    )}
                  </span>
                  <span>
                    {outputSummary(column.values, after.value_specs?.[column.name]?.info)}
                  </span>
                  {before && <span>{changeSummary(column, earlier) || "—"}</span>}
                  <ChevronUp size={15} aria-hidden />
                </button>
              );
            })}
          </div>
        </details>
      )}
      {!!data.findings.length && <Findings {...props} />}
    </section>
  );
}
