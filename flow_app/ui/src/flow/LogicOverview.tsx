import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { api } from "@/api/client";
import { t, useLang } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import { keyOf } from "@/lib/useApi";
import type { FlowGraph } from "./flowGraph";
import type { DatasetImage } from "@/api/types";
import type { ProcessSelection } from "@/lib/route";
import type { FlowLook } from "./flowData";
import type { Outcome } from "./outcomes";
import { LogicPictures } from "./LogicPictures";
import { LogicDivider } from "./LogicDivider";
import { readingGroup, readingResult, readingStage, readingTarget } from "./logicReading";
import {
  logicLayout,
  logicMap,
  numbers,
  ordinal,
  savedLogic,
  type LogicGoal,
  type LogicMap,
  type LogicView,
} from "./logicView";
import "./logicOverview.css";

type Response = ({ state: "ready" } & LogicView) | { state: "writing" | "fallback" };

export function useLogicView(
  base: string,
  enabled: boolean,
  source: { write?: number | null; revision?: number },
  run?: string,
) {
  const path = base + "/logic-view";
  const body = { ...source, run, language: useLang() };
  const query = useQuery<Response>({
    queryKey: [...keyOf(path), body],
    enabled: enabled && !!(source.write || source.revision),
    staleTime: 120_000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.state === "writing" ? 5000 : false),
    queryFn: async ({ signal }) => {
      await Promise.resolve();
      signal.throwIfAborted();
      return api<Response>(path, {
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      });
    },
  });
  return {
    view: query.data?.state === "ready" ? query.data : undefined,
    pending: query.isFetching || query.data?.state === "writing",
  };
}

function LogicDiagram({
  map,
  goal,
  selected,
  highlighted,
  choose,
}: {
  map: LogicMap;
  goal: LogicGoal;
  selected?: number;
  highlighted: number[];
  choose: (g: LogicGoal, anchor?: string) => void;
}) {
  const word = useExampleText();
  const drawing = useMemo(() => logicLayout(map, word), [map, word]);
  const marker = useId().replaceAll(":", "");
  const { width, height } = drawing;
  return (
    <section aria-label={word(goal.title)} className="logic-diagram">
      <div className="logic-paper">
        <div
          className="logic-sheet"
          style={{
            width,
            minWidth: Math.round(width * 0.65),
            height: `clamp(${Math.round(height * 0.86)}px, 100cqh, ${Math.round(height * 1.3)}px)`,
          }}
        >
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              {["active", "quiet", "focused"].map((level) => (
                <marker
                  key={level}
                  id={marker + level}
                  markerWidth="6"
                  markerHeight="6"
                  refX="5.5"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0 0L6 3L0 6Z" className={level} />
                </marker>
              ))}
            </defs>
            {drawing.links.map(({ from, to, edges, points, note }) => {
              const live = edges.some((e) => goal.wires.has(e.id));
              const level = !live
                ? "quiet"
                : from === selected || to === (selected ?? goal.id)
                  ? "focused"
                  : "active";
              return (
                <g key={from + ":" + to}>
                  <polyline
                    className={level}
                    points={points.map(({ x, y }) => x + "," + y).join(" ")}
                    markerEnd={`url(#${marker + level})`}
                  />
                  {note && live && (
                    <>
                      <line
                        x1={points[1].x}
                        y1={note.y}
                        x2={note.x - 6}
                        y2={note.y}
                        stroke="var(--logic-link)"
                        strokeDasharray="2 3"
                      />
                      <text x={note.x} y={note.y + 4}>
                        {note.text}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
          {drawing.nodes.map((box) => {
            const { id } = box;
            const end = id < 0 ? map.goals[-id - 1] : undefined;
            const group = id > 0 ? map.groups[id - 1] : undefined;
            const target = end ? { goal: end, anchor: undefined } : readingTarget(map, goal, id);
            const current = end ? end === goal : id === selected;
            const live = target?.goal === goal;
            const title = word((end ?? group)!.title);
            const switching =
              !end && !live && target
                ? t("logic.switchGoal", {
                    name: word(target.goal.title),
                    group: ordinal(id) + " " + title,
                  })
                : undefined;
            return (
              <button
                key={id}
                type="button"
                className={end ? "logic-end" : "logic-block"}
                data-logic-id={id}
                data-pick-node={end?.result?.target}
                data-pick-members={group && JSON.stringify(group.members.map((n) => n.id))}
                aria-pressed={current}
                data-live={live}
                data-lit={highlighted.includes(id)}
                style={{
                  left: ((box.x - box.width / 2) * 100) / width + "%",
                  top: ((box.y - box.height / 2) * 100) / height + "%",
                  width: (box.width * 100) / width + "%",
                  height: (box.height * 100) / height + "%",
                }}
                disabled={!target}
                aria-label={switching}
                title={switching ?? (target ? title : t("logic.offPath"))}
                onClick={() => {
                  if (target) choose(target.goal, current ? undefined : target.anchor);
                }}
              >
                {!end && <b>{ordinal(id)}</b>}
                <span>{title}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function LogicOverview({
  graph,
  view,
  pending,
  output,
  selection,
  onChange,
  image,
  datasetId,
  look,
  run,
  saved,
  picks,
}: {
  graph: FlowGraph;
  view?: LogicView;
  pending: boolean;
  output?: string;
  selection: string | null;
  onChange: (output: string, anchor?: string) => void;
  image?: DatasetImage;
  datasetId: string;
  look: FlowLook | null;
  run?: string;
  saved: Outcome | null;
  picks: Map<string, ProcessSelection>;
}) {
  const word = useExampleText();
  const map = useMemo(
    () => logicMap(graph, view ?? savedLogic(graph, t("logic.whole"))),
    [graph, view],
  );
  const [mark, setMark] = useState<LogicGoal["steps"][number]>();
  const [hover, setHover] = useState<LogicGoal["steps"][number]>();
  const goal = map.goals.find((g) => g.output === output) ?? map.goals[0];
  const group = readingGroup(map, goal, selection);
  const part = group?.members[0]?.part;
  const stage = useMemo(
    () => (part ? readingStage(graph, goal, part, picks) : undefined),
    [graph, goal, part, picks],
  );
  const choose = (next: LogicGoal, anchor?: string) => {
    setMark(undefined);
    setHover(undefined);
    onChange(next.output, anchor);
  };
  const passage = group && goal.steps.find((step) => step.groups.includes(group.id));
  const highlighted = !group && goal.steps.find((s) => s === (hover ?? mark));
  const title = group ? ordinal(group.id) + " " + word(group.title) : word(goal.title);
  const result =
    image && !group ? readingResult(saved, run, image.image_id, goal.output) : undefined;
  const readingKey = JSON.stringify([goal.output, group?.id]);
  return (
    <div className="logic-overview" data-logic-path={goal.output}>
      {map.goals.length > 1 && (
        <div role="group" aria-label={t("logic.goals")} className="logic-goals">
          <span>{t("logic.goals")}</span>
          {map.goals.map((g) => (
            <button
              key={g.output}
              type="button"
              aria-pressed={g === goal}
              onClick={() => choose(g)}
            >
              {word(g.title)}
            </button>
          ))}
        </div>
      )}
      <div className="logic-grid">
        <LogicDiagram
          map={map}
          goal={goal}
          selected={group?.id}
          highlighted={highlighted ? highlighted.groups : []}
          choose={choose}
        />
        <LogicDivider key={"height:" + readingKey} selected={group?.id} />
        <aside key={readingKey} className="logic-reading">
          <div className="logic-sample">
            <div className="logic-intent" aria-live="polite">
              {group && (
                <button className="logic-crumb" type="button" onClick={() => choose(goal)}>
                  <ChevronLeft size={15} aria-hidden />
                  {t("logic.backToGoal", { name: word(goal.title) })}
                </button>
              )}
              <h2>
                {group && <b>{ordinal(group.id)}</b>}
                {word(group?.title ?? goal.title)}
              </h2>
              {!group && goal.summary && <p>{word(goal.summary)}</p>}
              {passage && passage.text !== group?.title && passage.text !== group?.method && (
                <p>
                  {passage.groups.length > 1 && <b>{numbers(passage.groups)} </b>}
                  {word(passage.text)}
                </p>
              )}
              {!view && (
                <p role="status" className="logic-wait">
                  {t(pending ? "logic.preparing" : "logic.savedSections")}
                </p>
              )}
            </div>
            {image && (
              <LogicPictures
                datasetId={datasetId}
                image={image}
                run={run}
                look={look}
                saved={result}
                overview={!group}
                output={goal.output}
                title={title}
                inputPort={stage?.input}
                outputPort={stage?.output}
              />
            )}
          </div>
          {group ? (
            <div className="logic-method">{group.method && <p>{word(group.method)}</p>}</div>
          ) : (
            <div className="logic-story">
              {goal.steps.map((step) => (
                <button
                  key={step.groups.join("-")}
                  type="button"
                  aria-pressed={mark === step}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setHover(step);
                  }}
                  onPointerLeave={() => setHover(undefined)}
                  onFocus={() => setHover(step)}
                  onBlur={() => setHover(undefined)}
                  onClick={() => {
                    setHover(undefined);
                    setMark(mark === step ? undefined : step);
                  }}
                >
                  <b>{numbers(step.groups)}</b>
                  <span>{word(step.text)}</span>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
