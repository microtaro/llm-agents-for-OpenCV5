import { operationText, useExampleText } from "@/i18n/exampleText";
import { RunChecks, type CheckSource } from "./RunChecks";
import { displayNumber, fractionRange } from "./preview";
import { componentName } from "./ChannelChoice";
import { matrixColor } from "./DataView";
import { TrialMenu } from "./TrialMenu";
import { said } from "./flowChanges";

import { useState, type ReactNode } from "react";
import { ChevronRight, ChevronDown, CircleCheck, TriangleAlert } from "lucide-react";
import { LookValue, lookValue, resultRefs } from "./LookValue";
import type { DatasetImage } from "@/api/types";
import { t } from "@/i18n";
import type { FlowLook, SectionTally } from "./flowData";
import { sectionImplementations, type FlowGraph, type Section } from "./flowGraph";
import { SourceLabel } from "./Implementation";
import { stageNumber } from "./inspection";

function Preview({
  section,
  look,
  image,
  onEnter,
  tall,
}: {
  section: Section;
  look: FlowLook | null;
  image: DatasetImage;
  onEnter: (ref: string, plane?: number) => void;
  tall: boolean;
}) {
  const word = useExampleText();
  const [selected, setSelected] = useState<string>();
  const list = Object.entries(section.gives ?? {}).map(([ref, spec]) => lookValue(look, ref, spec));
  const item =
    list.find((i) => i.ref === selected) ??
    list.find((i) => !i.empty && (i.file || i.preview || i.isBox)) ??
    [...list].reverse().find((i) => i.file || i.preview || i.isBox || i.text) ??
    list.at(-1);
  if (!item) return null;
  const names = new Map(resultRefs(look).map((r) => [r.ref, word(r.name)]));
  const size = tall ? "h-[clamp(138px,25vh,300px)]" : "h-32";
  const mini = item.preview?.plane_matrices;
  if (list.length === 1 && mini && item.preview) {
    const axes = item.preview.components;
    return (
      <div className={`flex divide-x divide-slate-600 bg-[#192233] text-white ${size}`}>
        {mini.map((matrix, index) => {
          const values = matrix.flat().filter((v): v is number => v !== null);
          const low = Math.min(...values);
          const high = Math.max(...values);
          const name =
            axes?.axis === 0 && item.preview?.shape.length === 3
              ? componentName(axes.space, index)
              : t("planes.number", { n: index + 1 });
          const constant = low === high && values.length === matrix.length * matrix[0].length;
          return (
            <button
              key={index}
              type="button"
              data-plane-overview={index}
              onClick={() => onEnter(item.ref, index)}
              className="flex min-w-0 flex-1 cursor-zoom-in flex-col items-center justify-center gap-2 px-2 py-3 text-small hover:bg-white/10"
            >
              <b className="max-w-full truncate">{name}</b>
              {constant ? (
                <span className="grid min-h-0 flex-1 place-items-center text-heading tabular-nums">
                  {displayNumber(low)}
                </span>
              ) : (
                <span
                  className="grid w-full min-h-0 flex-1 gap-px"
                  style={{ gridTemplateColumns: `repeat(${matrix[0].length},minmax(0,1fr))` }}
                >
                  {matrix.flat().map((v, i) => (
                    <span
                      key={i}
                      title={displayNumber(v)}
                      style={{ backgroundColor: matrixColor(v, low, high).fill }}
                    />
                  ))}
                </span>
              )}
              <span className="max-w-full truncate text-tiny text-slate-300 tabular-nums">
                {constant
                  ? t("planes.constant")
                  : values.length
                    ? displayNumber(low) + " … " + displayNumber(high)
                    : "—"}
              </span>
            </button>
          );
        })}
      </div>
    );
  }
  if (
    list.length > 1 &&
    list.every((i) => !i.preview && !i.file && !i.isBox && i.text && names.has(i.ref))
  )
    return (
      <div className={`flex items-stretch divide-x divide-slate-600 bg-[#192233] ${size}`}>
        {list.map((i) => (
          <button
            type="button"
            key={i.ref}
            title={word(i.label)}
            onClick={() => onEnter(i.ref)}
            className="flex min-w-0 flex-1 cursor-zoom-in flex-col items-center justify-center gap-2 px-2 text-white hover:bg-white/10"
          >
            <span className="max-w-full truncate text-body text-slate-300">{names.get(i.ref)}</span>
            <b className="max-w-full truncate text-3xl font-semibold tabular-nums">{i.text}</b>
            <span className="text-small text-slate-400">{i.ref}</span>
          </button>
        ))}
      </div>
    );
  return (
    <div className="relative">
      <button
        type="button"
        title={word(item.label)}
        onClick={() => onEnter(item.ref)}
        className={`block w-full cursor-zoom-in ${size}`}
      >
        <LookValue zoomable item={item} image={image} missing={look ? "—" : "…"} />
      </button>
      {list.length > 1 && (
        <span className="absolute top-2 left-2 flex max-w-[94%] flex-wrap gap-1">
          {list.map((i) => (
            <button
              key={i.ref}
              type="button"
              onClick={() => setSelected(i.ref)}
              aria-pressed={i.ref === item.ref}
              className={`rounded px-1.5 py-0.5 text-small tabular-nums ${i === item ? "bg-white text-slate-900" : "bg-slate-950/80 text-slate-200 hover:bg-slate-800"}`}
              title={word(i.label)}
              aria-label={i.ref + " " + word(i.label)}
            >
              {i.ref}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

function Checks({
  tally,
  onImage,
  source,
}: {
  source?: CheckSource;
  tally?: SectionTally;
  onImage: (id: string) => void;
}) {
  if (!tally) return null;
  const { counts, images } = tally;
  const problem = (["stopped", "assumption", "unmet", "no_input"] as const).find((k) => counts[k]);
  if (problem) {
    if (source) return <RunChecks source={source} section={tally.id} />;
    const first = images[problem]?.[0];
    return (
      <button
        type="button"
        disabled={!first}
        onClick={() => first && onImage(first)}
        title={t("logic.failure")}
        className="inline-flex items-center gap-1 text-failed underline"
      >
        <TriangleAlert size={14} />
        {t(`flow.status.${problem}`)} {counts[problem]}
      </button>
    );
  }
  return counts.passed ? (
    <span className="inline-flex items-center gap-1 text-annotated-ink">
      <CircleCheck size={14} />
      {t("logic.passed", { n: counts.passed })}
      {counts.unchecked ? (
        <span className="text-muted-foreground">
          {t("logic.unchecked", { n: counts.unchecked })}
        </span>
      ) : null}
    </span>
  ) : null;
}

export function FlowOutline({
  graph,
  problemBar,
  functions,
  look,
  image,
  tallies,
  checkSource,
  linked,
  onEnter,
  onPart,
  onImage,
  selected,
}: {
  problemBar?: ReactNode;
  checkSource?: CheckSource;
  graph: FlowGraph;
  functions?: FlowGraph;
  look: FlowLook | null;
  image?: DatasetImage;
  tallies?: SectionTally[];
  linked?: Record<string, string[]>;
  onEnter: (part: string, ref: string, plane?: number) => void;
  onPart: (id: string) => void;
  onImage: (id: string) => void;
  selected: string | null;
}) {
  const word = useExampleText();
  const kinds = sectionImplementations(functions ?? graph);
  const sections = graph.sections ?? [];
  const parts = new Map(sections.map((s) => ["section:" + s.id, s]));
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const values = resultRefs(look).flatMap(({ ref, name }) => {
    const val = look?.final?.[name]?.value;
    if (val == null || typeof val === "object") return [];
    const part = sections.find((s) => s.gives?.[ref]);
    return [
      {
        ref,
        name,
        part,
        value: typeof val === "number" ? displayNumber(val) : said(val),
        raw: said(val),
      },
    ];
  });
  return (
    <div className="absolute inset-0 overflow-y-auto bg-surface px-4 pb-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 py-3 text-small text-muted-foreground">
        <b className="text-body text-foreground">{t("logic.count", { n: sections.length })}</b>
        {image && <span className="truncate">{image.name}</span>}
        {image && functions && <TrialMenu graph={functions} look={look} onEnter={onEnter} />}
        {image &&
          values.map(({ ref, name, part, value, raw }) => (
            <button
              key={name}
              type="button"
              disabled={!part}
              onClick={() => part && onEnter(part.id, ref)}
              className="inline-flex max-w-full items-baseline gap-2 rounded border border-line bg-sheet px-2 py-1 tabular-nums enabled:hover:border-action"
              title={word(name) + " " + raw}
            >
              <span className="max-w-48 truncate">{word(name)}</span>
              <b className="max-w-44 truncate text-body text-foreground">{value}</b>
            </button>
          ))}
        {problemBar}
      </div>
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 292px), 1fr))" }}
      >
        {sections.map((s) => {
          const id = "section:" + s.id;
          const node = nodes.get(id);
          const inputs = graph.edges.filter((e) => e.target === id).map((e) => nodes.get(e.source));
          const fixed = inputs.filter((n) => n && n.kind === "input" && n.constant);
          const from = inputs.flatMap((n) => {
            if (!n) return [];
            const source = parts.get(n.id);
            if (source) return [stageNumber(source)];
            if (n.kind === "step" || n.constant) return [];
            return [n.kind === "input" ? t("logic.input") : word(n.name)];
          });
          if (fixed.length) from.push(t("logic.fixed", { n: fixed.length }));
          const outputs = graph.edges
            .filter((e) => e.source === id)
            .flatMap((e) => {
              const n = nodes.get(e.target);
              return n?.kind === "result" ? [word(n.name)] : [];
            });
          const tally = tallies?.find((t) => t.id === s.id);
          const unfilled = s.filled === false;
          return (
            <article
              key={id}
              data-pick-node={id}
              className={`flex min-w-0 flex-col overflow-hidden rounded-xl border bg-sheet shadow-sm hover:border-action ${selected === id ? "border-action" : "border-line"}`}
            >
              <button
                type="button"
                className="group flex min-h-14 w-full items-center gap-2.5 px-3 py-3 text-left"
                onClick={() => onPart(s.id)}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-selected text-body font-bold text-action tabular-nums">
                  {stageNumber(s)}
                </span>
                <b className="min-w-0 flex-1 text-heading leading-snug break-words group-hover:text-action">
                  {word(s.name)}
                </b>
                {kinds.get(s.id)?.custom && <SourceLabel kind="custom" />}
                <ChevronRight size={18} className="shrink-0 text-action" />
              </button>
              {image && !unfilled && (
                <Preview
                  section={s}
                  look={look}
                  image={image}
                  onEnter={(ref, index) => onEnter(s.id, ref, index)}
                  tall={sections.length <= 3}
                />
              )}
              <button
                type="button"
                className="flex flex-1 flex-col gap-2.5 px-3 py-3 text-left text-body"
                onClick={() => onPart(s.id)}
              >
                <span
                  className={`leading-relaxed break-words ${sections.length > 3 ? "line-clamp-3" : ""}`}
                  title={word(s.does)}
                >
                  {word(s.does)}
                </span>
                <span className="mt-auto flex w-full flex-wrap items-baseline gap-1 text-small text-muted-foreground">
                  {from.length > 0 && <span>{t("logic.from", { s: from.join(" · ") })}</span>}
                  {outputs.length > 0 && (
                    <b className="break-all text-action">→ {outputs.join(" / ")}</b>
                  )}
                  <span className="ml-auto text-action">
                    {unfilled
                      ? t("flow.section.empty")
                      : t("flow.detail.count", {
                          count: node?.kind === "step" ? (node.count ?? 0) : 0,
                        })}{" "}
                    ›
                  </span>
                </span>
              </button>
              <div className="relative border-t border-line px-3 text-small">
                <div className="float-right mt-2 mb-1 ml-2">
                  <Checks source={checkSource} tally={tally} onImage={onImage} />
                </div>
                <details open={(unfilled && selected === id) || undefined} className="group">
                  <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-2 text-muted-foreground hover:text-action">
                    <ChevronDown size={14} className="group-open:rotate-180" />
                    {t("logic.rules")}
                  </summary>
                  <SectionInfo section={s} goals={linked?.[s.id]} />
                </details>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function SectionInfo({ section: s, goals }: { section: Section; goals?: string[] }) {
  const word = useExampleText();
  return (
    <div className="flex flex-col gap-2 pb-3 leading-relaxed break-words">
      {!!goals?.length && (
        <div className="rounded-md bg-selected p-2">
          <b>{t("logic.goalHint")}</b>
          <ul className="mt-1 mb-0 list-disc pl-4">
            {goals.map((v, i) => (
              <li key={i}>{word(v)}</li>
            ))}
          </ul>
        </div>
      )}
      <b>{t("logic.method")}</b>
      <p className="m-0">{word(s.does)}</p>
      {s.rules?.length > 0 && (
        <ul className="my-0 list-disc pl-4">
          {s.rules.map((r, i) => (
            <li key={i}>{word(r)}</li>
          ))}
        </ul>
      )}
      {!!s.takes?.length && (
        <div>
          <b>{t("logic.inputs")}</b>　{s.takes.join(", ")}
        </div>
      )}
      {s.gives && <b>{t("logic.gives")}</b>}
      {Object.entries(s.gives ?? {}).map(([k, v]) => (
        <div key={k}>
          <b>{k}</b> {v.does && word(v.does)}{" "}
          <span className="text-muted-foreground">
            {[v.info, v.unit].filter(Boolean).join(" / ")}
          </span>
        </div>
      ))}
      {s.assumes?.map((a, i) => (
        <div key={i}>
          {a.on} {operationText(word(a.meaning || a.is))} {a.why && operationText(word(a.why))}
        </div>
      ))}
      {s.expects?.map((e, i) => (
        <div key={i}>
          {e.on} {operationText(word(e.meaning || e.measure))}{" "}
          {e.measure === "fraction"
            ? fractionRange(e)
            : (e.min != null ? " ≥ " + e.min : "") + (e.max != null ? " ≤ " + e.max : "")}{" "}
          {e.why && operationText(word(e.why))}
        </div>
      ))}
    </div>
  );
}
