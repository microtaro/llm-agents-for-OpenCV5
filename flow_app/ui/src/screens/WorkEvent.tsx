import { useExampleText } from "@/i18n/exampleText";
import { LogicEvidence, type Assessment } from "@/flow/LogicEvidence";
import { PointedImage } from "./PointedImage";

import { skipToken, useQuery } from "@tanstack/react-query";
import { keyOf } from "@/lib/useApi";
import { compareColumns, sameOutput, type Outcome } from "@/flow/outcomes";
import { Bookmark } from "lucide-react";
import { AnswerText } from "./AnswerText";
import { formatRoute, visitFlowPage } from "@/lib/route";
import { useState, type ReactNode } from "react";
import type { AgentEvent, AgentKey, Proposal, QuestionOption, Shown } from "@/api/types";
import { Button } from "@/components/ui/button";
import { answerReferences, has, t, when } from "@/i18n";
import {
  changedPlace,
  lookingOf,
  optionWords,
  questionText,
  reportedPlace,
  rightWords,
  showLinkWords,
} from "@/lib/talk";
import { screenName } from "@/lib/stages";
import { noteText, rightText, turnDuration, turnTimeout } from "@/lib/work";
import { textOf } from "@/lib/values";

function Recount({ dataset, run, before }: { dataset: string; run: string; before: string }) {
  const base = "/v1/datasets/" + dataset + "/flow/outcomes/";
  const left = useQuery<Outcome>({ queryKey: keyOf(base + before), queryFn: skipToken }).data;
  const right = useQuery<Outcome>({ queryKey: keyOf(base + run), queryFn: skipToken }).data;
  if (
    !left ||
    !right ||
    left.failed ||
    right.failed ||
    left.results.length !== right.results.length
  )
    return null;
  const previous = new Map(left.results.map((r) => [r.image_id, r]));
  const { shared, added, removed } = compareColumns(left, right);
  if (!shared.length || !right.results.every((r) => previous.has(r.image_id))) return null;
  const n = right.results.filter((r) =>
    shared.some((k) => !sameOutput(r.outputs[k], previous.get(r.image_id)?.outputs[k])),
  ).length;
  return (
    <div className="font-medium text-action">
      {t(added.length || removed.length ? "out.sharedChanges" : "out.checkedChanges", { n })}
    </div>
  );
}

interface Evidence {
  outcome?: Shown["outcome"] | null;
  status: string;
  dataset: string;
  run?: string;
  before?: string;
  image?: string;
  images?: number;
  failed?: number;
  created?: boolean;
  logic_changed?: boolean;
  assessment?: Assessment;
  view_effect?: {
    output: string;
    against: string;
    status: "pixels" | "cells" | "missing" | "unavailable" | "axes";
    total?: number;
    changed?: number;
    regions?: { changed: number; total: number }[];
  };
  scope?: {
    relation: "direct" | "upstream" | "downstream" | "outside" | "historical" | "unknown";
    count?: number;
    edits?: {
      node: string;
      name: string;
      ref?: string;
      arg?: string;
      was?: number;
      now?: number;
    }[];
  };
}

function MarkedEffect({ effect }: { effect: NonNullable<Evidence["view_effect"]> }) {
  const word = useExampleText();
  const counts = effect.regions ?? (effect.status === "cells" ? [effect] : []);
  return (
    <div data-marked-effect={effect.status} className="mt-1 break-words font-medium">
      {word(effect.output)} ·{" "}
      {counts.length ? (
        counts.map((c, i) => (
          <span key={i} className="block text-action">
            {counts.length > 1 && t("out.effect.region", { n: i + 1 }) + " "}
            {t(`out.effect.${effect.status}`, { changed: c.changed ?? 0, total: c.total ?? 0 })}
          </span>
        ))
      ) : (
        <span className="text-processing-ink">{t(`out.effect.${effect.status}`)}</span>
      )}
    </div>
  );
}

function SelectedChanges({ change }: { change: Evidence }) {
  const scope = change.scope;
  if (!scope || !change.run) return null;
  const link = (ref: string) =>
    formatRoute({
      screen: "flow",
      datasetId: change.dataset,
      shown: null,
      imageId: change.image ?? null,
      result: change.run,
      against: change.before ?? "",
      stepRef: ref,
    });
  const entries = scope.edits ?? [];
  const items = entries.map((e) => {
    const words =
      (e.ref ? e.ref + " " : "") +
      e.name +
      (e.arg ? " · " + e.arg + " " + e.was + " → " + e.now : "");
    return e.ref ? (
      <a key={e.node} href={link(e.ref)} className="block text-action underline">
        {words}
      </a>
    ) : (
      <p className="m-0" key={e.node}>
        {words}
      </p>
    );
  });
  return (
    <div className="mt-1 border-t border-line pt-1 break-words" data-scope={scope.relation}>
      <span
        className={
          ["outside", "historical", "unknown"].includes(scope.relation)
            ? "text-processing-ink"
            : "font-medium"
        }
      >
        {t(`out.scope.${scope.relation}`)}
      </span>
      {items[0]}
      {items.length > 1 && (
        <details>
          <summary className="cursor-pointer text-action">
            {t("out.scope.more", { n: (scope.count ?? items.length) - 1 })}
          </summary>
          {items.slice(1)}
          {(scope.count ?? 0) > items.length && <span>{t("out.scope.inspect")}</span>}
        </details>
      )}
    </div>
  );
}

interface TurnWork {
  writes: number;
  runs: number;

  trials?: number;
  sweeps?: number;
  last_run: { images: number; failed: number; at: string } | null;
  record: string | null;
}

export function WorkEvent({
  event,
  onSee,
  boxOnRight,
  showOnRight = false,
  noteOnRight = null,
  onSeeNote,
  activeQuestion,
  blocked,
  onAnswer,
  onOther,
  onHand,
  onResume,
  resumeSeconds,
  onResend,
  onNotebook,
  onClose,
  boxOf,
  onShow,
  reply,
  nameOf,
  onOpen,
  onGo,
}: {
  event: AgentEvent;

  onSee?: (proposalId: string) => void;

  boxOnRight?: (proposalId: string) => boolean;

  showOnRight?: boolean;

  noteOnRight?: boolean | null;
  onSeeNote?: () => void;

  activeQuestion: boolean;
  blocked: boolean;
  onAnswer: (event: AgentEvent, option: number) => void;

  onOther?: () => void;
  onHand: (event: AgentEvent) => void;
  onResume?: () => Promise<void>;
  resumeSeconds?: number;
  onResend?: () => Promise<void>;
  onNotebook?: () => void;
  onClose: (event: AgentEvent) => void;

  boxOf?: (proposalId: string) => Proposal | undefined;

  onShow?: (shown: Shown) => void;

  reply?: (proposalId: string, lineId: number) => ReactNode;

  nameOf?: (datasetId: string) => string | null;

  onOpen?: (place: Record<string, unknown>) => void;

  onGo?: (datasetId: string) => void;
}) {
  const word = useExampleText();
  const [resuming, setResuming] = useState(false);

  const seeButton = (id: string) => {
    if (!onSee) return null;
    const box = boxOf?.(id);
    const state = box?.state;
    const waiting = !box || box.waiting;
    if (boxOnRight?.(id))
      return (
        <span key={id} className="text-xs text-muted-foreground">
          {t("side.box.on", { state: t(`work.box.state.${state ?? "open"}`) })}
        </span>
      );
    return (
      <Button
        key={id}
        size="small"
        variant={waiting ? "primary" : "link"}
        onClick={() => onSee(id)}
      >
        {t("side.box.see", { state: t(`work.box.state.${state ?? "open"}`) })}
      </Button>
    );
  };
  const data = event.data ?? {};
  const time = <span className="text-note text-muted-foreground">{when(event.created_at)}</span>;

  const named = textOf(data.dataset_id);
  const gone = Boolean(named && nameOf && nameOf(named) === null);
  const goneNote = <span className="text-xs text-muted-foreground">{t("lib.gone")}</span>;
  if (event.kind === "human") {

    const from = event.by.startsWith("agent:") ? (event.by.slice(6) as AgentKey) : null;
    const looked = lookingOf(event);
    return (
      <li data-line={event.id} className="flex flex-col items-end gap-0.5">
        {from && (
          <span className="text-note text-muted-foreground">
            {t("work.event.from", { agent: t(`agent.${from}`) })}
          </span>
        )}
        {looked && (
          <span className="text-note text-muted-foreground">
            {t("side.looking", { what: rightWords(looked, word) })}
            {looked.picked?.length
              ? ` ${t("side.looking.picked", { count: looked.picked.length })}`
              : ""}
            {looked.came_from
              ? ` ${t("side.cameLine", { agent: t(`agent.${looked.came_from}`) })}`
              : ""}
          </span>
        )}
        {data.resumed_from != null && (
          <span className="text-small font-medium text-action">{t("work.resuming")}</span>
        )}
        {looked && <PointedImage looking={looked} />}
        <p className="m-0 max-w-[85%] whitespace-pre-wrap rounded-md bg-selected px-3 py-1.5 text-body [overflow-wrap:anywhere]">
          {event.text}
        </p>
        <span className="flex items-center gap-2">
          {time}
          {onResend && (
            <Button
              variant="link"
              size="small"
              className="px-0 text-small"
              title={t("work.resendHint")}
              disabled={resuming}
              onClick={async (e) => {
                if (e.detail > 1 || resuming) return;
                setResuming(true);
                try {
                  await onResend();
                } finally {
                  setResuming(false);
                }
              }}
            >
              {t("work.resend")}
            </Button>
          )}
        </span>
      </li>
    );
  }
  if (event.kind === "note" && data.note === "right") {

    return (
      <li
        data-line={event.id}
        className="flex flex-wrap items-baseline gap-2 border-l-2 border-line pl-2 text-xs text-muted-foreground"
      >
        <b className="text-ink">{t("work.note.right")}</b>
        <span>{rightText(data.changes as Record<string, unknown> | null)}</span>
        {time}
      </li>
    );
  }
  const progress = data.flow_progress as
    | { phase: string; write: number; run?: string; report?: { number?: number; status: string } }
    | undefined;
  const submitted = reportedPlace(event);
  const deliveredRun = (data.show as Shown | undefined)?.outcome?.run;
  const stageOfFlow =
    submitted && progress?.report && onSeeNote ? (
      <button
        type="button"
        className="cursor-pointer text-left text-small font-semibold text-action hover:underline"
        onClick={onSeeNote}
      >
        {t("report.openOverview")}{" "}
        {progress.report.number != null &&
          " · " + t("report.record", { n: progress.report.number })}
      </button>
    ) : (
      progress &&
      (!deliveredRun || !progress.run || deliveredRun === progress.run) && (
        <span className="text-small font-semibold text-action">
          {t("out.write", { n: progress.write })} · {t(`study.phase.${progress.phase}`)}
        </span>
      )
    );
  if (event.kind === "note") {
    const proposal = textOf(data.proposal_id);

    const handedTo = data.note === "handed" ? named : "";
    const name = handedTo && nameOf ? nameOf(handedTo) : null;
    return (
      <li
        data-line={event.id}
        className="flex flex-wrap items-center gap-2 border-l-2 border-line pl-2 text-xs text-muted-foreground"
      >
        <span>
          {name
            ? t("lib.handed", { name, agent: t(`agent.${textOf(data.to_agent)}`) })
            : noteText(event)}
        </span>
        {stageOfFlow}
        {proposal && seeButton(proposal)}
        {noteOnRight === true && <span>{t("reply.onRight")}</span>}
        {noteOnRight === false && onSeeNote && (
          <Button variant="link" size="small" onClick={onSeeNote}>
            {t("reply.seeRight")}
          </Button>
        )}
        {handedTo && gone && goneNote}
        {handedTo && !gone && onGo && (
          <Button variant="link" size="small" onClick={() => onGo(handedTo)}>
            {t("lib.talkThere")}
          </Button>
        )}
        {time}
      </li>
    );
  }
  const done = data.done && typeof data.done === "object" ? (data.done as TurnWork) : null;
  const saved = Boolean(done || progress);
  const resumeStep = event.kind === "ai" ? textOf(data.resume_step) : "";
  const resumeActions = (
    <>
      {onResume && (
        <div className="mt-1 border-t border-line pt-2">
          {saved && <span>{t("work.resume.saved")} </span>}
          <span className="font-medium">
            {resumeSeconds
              ? t("work.resume.time", { limit: turnDuration(resumeSeconds) })
              : t("work.resume.fresh")}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {onResume && (
          <Button
            size="small"
            variant="primary"
            disabled={resuming}
            onClick={async () => {
              setResuming(true);
              try {
                await onResume();
              } finally {
                setResuming(false);
              }
            }}
          >
            {t("work.resume")}
          </Button>
        )}
        {event.kind === "failed" && !event.closed_at && (
          <Button size="small" disabled={blocked} onClick={() => onClose(event)}>
            {t("work.seen")}
          </Button>
        )}
      </div>
    </>
  );
  if (event.kind === "failed") {

    const interruption =
      data.code === "app_stopped" ? t("error.app_stopped") : turnTimeout(event.text, data.code);
    const stalled = /^The CLI wrote nothing for (\d+) s/.exec(event.text);
    const lastShown = data.show && typeof data.show === "object" ? (data.show as Shown) : null;
    return (
      <li
        data-line={event.id}
        className={`flex flex-col gap-1 rounded-md border px-3 py-2 text-body ${interruption ? (onResume ? "border-processing bg-draft" : "border-line bg-surface") : "border-failed bg-surface"}`}
      >
        {interruption ? (
          <b>{interruption}</b>
        ) : (
          <>
            <span className="font-semibold text-failed">{t("work.event.failed")}</span>
            {has(`error.${textOf(data.code)}`) && <span>{t(`error.${textOf(data.code)}`)}</span>}
            {stalled ? (
              <span title={event.text}>{t("work.stalled", { n: stalled[1] })}</span>
            ) : (
              <span className="whitespace-pre-wrap text-xs text-muted-foreground">
                {event.text}
              </span>
            )}
          </>
        )}
        {saved && <span>{t("work.failed.saved")}</span>}
        {stageOfFlow}
        {done && (
          <span className="text-small text-muted-foreground">
            {t("work.failed.done", {
              writes: done.writes,
              runs: done.runs,
              trials: done.trials ?? done.sweeps ?? 0,
            })}
          </span>
        )}
        {done?.last_run && (
          <span className="flex flex-wrap items-baseline gap-x-2 text-small">
            {t("work.failed.lastRun", {
              images: done.last_run.images,
              failed: done.last_run.failed,
              when: when(done.last_run.at),
            })}
            {lastShown && onShow && (
              <Button size="small" variant="link" onClick={() => onShow(lastShown)}>
                {t("work.failed.seeRun")}
              </Button>
            )}
          </span>
        )}
        {resumeActions}
      </li>
    );
  }
  const change = data.flow_change as Evidence | undefined;
  const changeLink = change?.run
    ? {
        screen: "flow" as const,
        datasetId: change.dataset,
        ...changedPlace({ ...change, run: change.run }),
      }
    : null;
  const options = Array.isArray(data.options) ? (data.options as QuestionOption[]) : [];
  const answered = (data.answered as { option?: number } | undefined)?.option;
  const proposals = Array.isArray(data.proposal_ids) ? data.proposal_ids.map(textOf) : [];
  const offer = event.kind === "handoff_offer" ? textOf(data.agent) : "";

  const shown =
    data.show && typeof data.show === "object" && (data.show as Shown).type !== "change"
      ? (data.show as Shown)
      : null;
  return (
    <li
      data-line={event.id}
      className={`flex max-w-[92%] flex-col gap-1.5 rounded-md border px-3 py-2 text-body ${activeQuestion ? "border-processing bg-draft" : "border-line bg-surface"}`}
    >
      {activeQuestion && <span className="text-xs font-semibold">{t("work.event.question")}</span>}
      {resumeStep && <b className="text-processing-ink">{t("work.partial")}</b>}
      {stageOfFlow}
      {event.kind === "ai" ? (
        <div className="group/answer">
          {onNotebook && (
            <button
              type="button"
              title={t("bookmarks.save")}
              aria-label={t("bookmarks.save")}
              onClick={onNotebook}
              className="float-right ml-2 cursor-pointer rounded p-1 text-muted-foreground hover:bg-selected hover:text-action"
            >
              <Bookmark size={14} />
            </button>
          )}
          <AnswerText text={answerReferences(event.text)} />
        </div>
      ) : (
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {event.kind === "question" ? questionText(event) : event.text}
        </p>
      )}
      {change && (
        <div
          className={`rounded border border-line bg-sheet p-2 text-small ${change.status !== "ran" ? "text-processing-ink" : ""}`}
        >
          <b>
            {change.status === "ran" && change.created
              ? t("out.newFlow", { n: change.images ?? 0 })
              : t(`out.evidence.${change.status}`, {
                  n: change.images ?? 0,
                  failed: change.failed ?? 0,
                })}
          </b>
          {!change.created &&
            change.status === "ran" &&
            (change.assessment ? (
              <LogicEvidence compact assessment={change.assessment} />
            ) : (
              <div>{t(change.logic_changed ? "out.logicChanged" : "out.logicSame")}</div>
            ))}
          <SelectedChanges change={change} />
          {change.view_effect && <MarkedEffect effect={change.view_effect} />}
          {change.status === "ran" &&
            change.run &&
            change.before &&
            (!change.view_effect || change.before === change.view_effect.against) && (
              <Recount run={change.run} before={change.before} dataset={change.dataset} />
            )}
          {changeLink && (
            <a
              className="mt-1 block text-action underline"
              href={formatRoute(changeLink)}
              onClick={(event) => {
                if (
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.button !== 0
                )
                  return;
                event.preventDefault();
                visitFlowPage(changeLink);
              }}
            >
              {t(change.before ? "out.inspectChange" : "out.results")}
            </a>
          )}
        </div>
      )}
      { }
      {event.kind === "question" && options.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {options.map((option, index) => (
            <li key={index}>
              <Button
                size="small"
                variant={answered === index ? "primary" : undefined}
                disabled={!activeQuestion || blocked}
                aria-pressed={answered === index}
                className="h-auto w-full justify-start whitespace-normal py-1 text-left"
                onClick={() => onAnswer(event, index)}
              >
                {activeQuestion && index + 1 + ". "}
                {optionWords(option)}
                {option.recommend && ` ${t("work.option.recommend")}`}
              </Button>
            </li>
          ))}
          {activeQuestion && onOther && (
            <li>
              <Button
                size="small"
                className="h-auto w-full justify-start whitespace-normal py-1 text-left"
                disabled={blocked}
                onClick={onOther}
              >
                {options.length + 1}. {t("work.option.other")}
              </Button>
            </li>
          )}
        </ol>
      )}
      {event.kind === "question" && data.stale === true && (
        <span className="text-xs text-muted-foreground">{t("work.question.stale")}</span>
      )}
      { }
      {activeQuestion && (
        <span>
          <Button size="small" variant="link" disabled={blocked} onClick={() => onClose(event)}>
            {t("work.question.unanswer")}
          </Button>
        </span>
      )}
      {event.kind === "question" && Boolean(data.unanswered) && (
        <span className="text-xs text-muted-foreground">{t("work.question.unanswered")}</span>
      )}
      {proposals.length > 0 &&
        (reply ? (
          <div className="flex flex-col gap-1.5">
            {proposals.map((id) => reply(id, event.id) ?? seeButton(id))}
          </div>
        ) : (
          <span className="flex flex-wrap gap-1.5">{proposals.map(seeButton)}</span>
        ))}
      {shown && onShow && showOnRight && (
        <span className="text-xs text-muted-foreground">
          {t("side.show.on", { title: shown.title || t(`object.${shown.type}`) })}
        </span>
      )}
      {shown && onShow && !showOnRight && (
        <span>
          <Button
            size="small"
            variant="link"
            className="h-auto max-w-full whitespace-normal text-left"
            onClick={() => onShow(shown)}
          >
            {showLinkWords(shown)}
          </Button>
        </span>
      )}
      { }
      {event.kind === "open" && gone && goneNote}
      {event.kind === "open" && !gone && onOpen && (
        <span>
          <Button
            size="small"
            variant="primary"
            className="h-auto min-h-7 whitespace-normal py-1 text-left"
            onClick={() => onOpen(data)}
          >
            {placeWords(data, nameOf?.(named) ?? "")}
          </Button>
        </span>
      )}
      { }
      {offer && !event.closed_at && gone && goneNote}
      {offer && !event.closed_at && !gone && (
        <span>
          <Button
            size="small"
            variant="primary"
            className="h-auto min-h-7 whitespace-normal py-1 text-left"
            disabled={blocked}
            onClick={() => onHand(event)}
          >
            {named && nameOf
              ? t("lib.handoff", { name: nameOf(named) ?? "", agent: t(`agent.${offer}`) })
              : t("work.handoff.do", { agent: t(`agent.${offer}`) })}
          </Button>
        </span>
      )}
      {resumeStep && (
        <div className="flex flex-col gap-1 [overflow-wrap:anywhere]">
          <b>{t("work.nextStep")}</b>
          <span>{resumeStep}</span>
          {onResume && resumeActions}
        </div>
      )}
      {time}
    </li>
  );
}

function placeWords(place: Record<string, unknown>, name: string): string {
  if (typeof place.image_name === "string") return t("lib.openImage", { image: place.image_name });
  if (place.stage === "instruction" || place.stage === "production")
    return t("lib.openStage", { name, stage: screenName(place.stage) });
  return t("lib.open", { name });
}
