import { useDraftPart } from "@/lib/chatDraft";
import { useChatPins } from "@/flow/FlowPins";

import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/api/client";
import type {
  AgentChat,
  AgentEvent,
  AgentInfo,
  AgentKey,
  DatasetSummary,
  Job,
  JobList,
  Proposal,
  QuestionOption,
  Shown,
} from "@/api/types";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { calledName } from "@/lib/library";
import { typedNumber } from "@/lib/cardView";
import {
  answeringJobs,
  answeringSince,
  doingWords,
  secondsSince,
  turnTimer,
  useNow,
} from "@/lib/elapsed";
import { errorText } from "@/lib/errorText";
import { waitText } from "@/lib/work";
import {
  focusAsk,
  hasNew,
  historyWords,
  type LookingAt,
  marksOf,
  answeredIn,
  decisionIds,
  numbered,
  optionWords,
  resendMessage,
  runEndCarded,
  toldByCard,
  turnBoxOf,
} from "@/lib/talk";
import { queryClient, useApi } from "@/lib/useApi";
import {
  placeKey,
  toLineOfBox,
  useAskDraft,
  useChatOf,
  useLineToShow,
  useSeenLines,
  useSideLayout,
} from "@/lib/viewState";
import { AskForm } from "./AskForm";
import { Notebook } from "./Notebook";
import { ChatList } from "./ChatList";
import { useProposalDecisions } from "./ProposalDecisions";
import { ProposalReply } from "./ProposalReply";
import { WorkEvent } from "./WorkEvent";

export interface TalkRight {

  follow: (lines: AgentEvent[], asked: boolean) => void;

  seeBox?: (id: string) => void;

  seeShown?: (shown: Shown, line: AgentEvent) => void;

  boxOnRight: (id: string) => boolean;
  shownOnRight: (line: AgentEvent) => boolean;

  noteOnRight?: (line: AgentEvent) => boolean | null;
  seeNote?: (line: AgentEvent) => void;

  decided?: (box: Proposal) => void;

  open?: (place: Record<string, unknown>) => void;

  writingFlow?: (jobId: string) => void;

  go?: (datasetId: string) => void;
}
const originByJob = new Map<string, string>();
const shownJobs = new Set<string>();
const scrollByChat = new Map<number, { top: number; following: boolean }>();
function mayFollow(job: string) {
  return !originByJob.has(job) || originByJob.get(job) === location.hash;
}

export function Talk({
  place,
  agent,
  looking,
  scope,
  right,
}: {

  place: string | null;
  agent: AgentKey;

  looking?: LookingAt;

  scope: string;
  right: TalkRight;
}) {
  const key = placeKey(place);
  const base = place ? `/v1/datasets/${place}` : "/v1/library";
  const [layout] = useSideLayout();
  const [seen, setSeen] = useSeenLines(key);
  const agents = useApi<{ agents: AgentInfo[] }>(`${base}/agents`);
  const info = agents.data?.agents.find((a) => a.agent === agent);

  const [chatOf, setChat] = useChatOf(key);
  const chosen = chatOf[agent];
  const events = useApi<{
    events: AgentEvent[];
    resumable?: number;
    answering: boolean;
    chat_id: number;
  }>(`${base}/agents/${agent}/events${chosen ? `?chat=${chosen}` : ""}`);
  const resumable = events.previous ? undefined : events.data?.resumable;
  const resumeSettings = useApi<{ turn_timeout_seconds: number }>(
    resumable != null ? "/v1/settings" : null,
  );
  const chats = useApi<{ chats: AgentChat[] }>(`${base}/agents/${agent}/chats`);
  const chat = events.previous ? null : (events.data?.chat_id ?? null);
  const lines = chat === null ? [] : (events.data?.events ?? []);
  const answering = chat !== null && Boolean(events.data?.answering);

  const jobs = useApi<JobList>(answering ? "/v1/jobs" : null);
  const lineIds = new Set(lines.map((e) => e.id));
  const going = answeringJobs(jobs.data?.jobs ?? [], agent, lineIds);
  const current = going.find((j) => j.state === "running");

  const asked = answeringSince(jobs.data?.jobs ?? [], agent, lineIds);

  const writing = going.find(
    (j) => j.state === "running" && (j.doing?.done ?? []).includes("flow_edit"),
  );
  const writingId = writing?.id ?? null;
  const { writingFlow } = right;
  useEffect(() => {
    if (!writingId || !writingFlow || shownJobs.has(writingId)) return;
    shownJobs.add(writingId);
    if (shownJobs.size > 100) shownJobs.delete(shownJobs.values().next().value!);
    if (!mayFollow(writingId)) return;
    writingFlow(writingId);
    originByJob.set(writingId, location.hash);
  }, [writingId, writingFlow]);
  const nowMs = useNow(answering && !current?.turn_time);
  const [history, setHistory] = useState(false);
  const [notebook, setNotebook] = useState<string | null>(null);

  const datasets = useApi<{ datasets: DatasetSummary[] }>(place ? null : "/v1/datasets");
  const nameOf = place
    ? undefined
    : (id: string) => {
        const found = datasets.data?.datasets.find((d) => d.id === id);
        return found ? calledName(found) : datasets.data ? null : id;
      };
  const proposals = useApi<{ proposals: Proposal[] }>(`${base}/proposals`);
  const boxOf = (id: string) => proposals.data?.proposals.find((p) => p.id === id);

  const [text, setText] = useAskDraft(key, agent, chat);
  const [sending, setSending] = useState(false);
  const blocked =
    chat === null || sending || proposals.previous || !!proposals.error || !proposals.data;
  const lineOf = answeredIn(lines);
  const waitingHere = [...lineOf.keys()]
    .map(boxOf)
    .filter((box): box is Proposal => !!box?.waiting);
  const asks = numbered(lines, waitingHere, lineOf);
  const activeLine = lines.find((line) => line.id === asks.line);
  const activeIds = activeLine ? decisionIds(activeLine) : [];
  const activeBoxes = activeIds.map(boxOf);
  const decisions = useProposalDecisions(
    chat,
    asks.line,
    activeBoxes.every((box): box is Proposal => !!box) ? activeBoxes : [],
    blocked,
    right.decided,
  );

  const [lineToShow, setLineToShow] = useLineToShow(key);
  const [unreadFrom, setUnreadFrom] = useState<number | null>(null);
  useEffect(() => {
    setUnreadFrom(seen[agent] ?? null);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, key]);

  const movedFor = useRef<string | null>(null);
  useEffect(() => {
    if (events.previous || unreadFrom === null || !info || !events.data) return;
    const opened = `${key}:${agent}:${unreadFrom}`;
    if (movedFor.current === opened) return;
    movedFor.current = opened;
    if (lineToShow) return;
    const other = info.last_event_chat;
    if (hasNew(info.last_event ?? undefined, unreadFrom) && other && other !== events.data.chat_id)
      setChat(agent, other);
  }, [unreadFrom, agent, info, events.data, key, setChat, lineToShow]);

  const shownLines = lines.filter((e) => !toldByCard(e, lineOf));
  const firstUnread =
    unreadFrom === null
      ? undefined
      : shownLines.find((e) => e.id > unreadFrom && e.kind !== "human");

  const last = info?.last_event ?? undefined;
  useEffect(() => {
    if (!layout.folded && last !== undefined && hasNew(last, seen[agent])) setSeen(agent, last);
  });

  const shownHere = useRef<{ id: string; element: HTMLElement; timer: number } | null>(null);
  useEffect(
    () => () => {
      if (shownHere.current) window.clearTimeout(shownHere.current.timer);
    },
    [],
  );
  useEffect(() => {
    if (events.previous || !lineToShow || !events.data || shownHere.current?.id === lineToShow)
      return;
    const line = document.querySelector<HTMLElement>(
      lineToShow.startsWith("box:")
        ? `[data-box="${CSS.escape(lineToShow.slice(4))}"]`
        : `[data-line="${CSS.escape(lineToShow)}"]`,
    );
    if (!line) return;
    if (shownHere.current) {
      window.clearTimeout(shownHere.current.timer);
      shownHere.current.element.classList.remove("ring-4", "ring-processing");
    }
    line.scrollIntoView({ block: "center" });
    line.classList.add("ring-4", "ring-processing");
    const timer = window.setTimeout(() => {
      line.classList.remove("ring-4", "ring-processing");
      shownHere.current = null;
      setLineToShow(null);
    }, 4000);
    shownHere.current = { id: lineToShow, element: line, timer };
  }, [lineToShow, events.data, proposals.data, setLineToShow]);
  const log = useRef<HTMLOListElement>(null);
  const lastLine = lines.at(-1)?.id;

  const openedAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = log.current;
    if (!node || chat === null || lineToShow) return;
    const opening = openedAt.current !== chat;
    openedAt.current = chat;
    const saved = scrollByChat.get(chat);
    if (opening && firstUnread) {
      node.querySelector(`[data-line="${firstUnread.id}"]`)?.scrollIntoView({ block: "start" });
    } else if (opening && saved && !saved.following) {
      node.scrollTop = saved.top;
    } else if (!saved || saved.following || lines.at(-1)?.kind === "human") {
      node.scrollTop = node.scrollHeight;
    }
  }, [lastLine, chat]);

  const followed = useRef<{ chat: number; line: number } | null>(null);
  useEffect(() => {
    const data = events.data;
    if (!data || events.previous) return;
    const newest = data.events.at(-1)?.id ?? 0;
    const before = followed.current;
    followed.current = { chat: data.chat_id, line: newest };
    if (!before || before.chat !== data.chat_id) return;
    const fresh = data.events.filter((e) => {
      if (e.id <= before.line || e.kind === "human") return false;
      return !e.job_id || mayFollow(e.job_id);
    });
    for (const e of data.events) {
      if (e.job_id && e.kind !== "note") originByJob.delete(e.job_id);
    }
    if (fresh.length) right.follow(fresh, false);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.data]);

  async function act(task: () => Promise<unknown>, done?: string) {
    try {
      await task();
      if (done) toast.success(done);
    } catch (reason) {
      toast.error(errorText(reason));
    } finally {
      void queryClient.invalidateQueries();
    }
  }
  const toBox = (id: string) =>
    document.querySelector(`[data-box="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });

  const canRespond = !blocked && !decisions.busy;
  const startJob = async (path: string, body: unknown) => {
    const origin = location.hash;
    const sent = await api<{ job_id?: string }>(path, { body });
    if (!sent.job_id) return;
    originByJob.set(sent.job_id, origin);
    if (originByJob.size > 100) originByJob.delete(originByJob.keys().next().value!);
  };
  const answer = (event: AgentEvent, option: number) => {

    if (!canRespond || event.id !== asks.question?.id) return;
    right.follow([event], true);
    const chosenOption = (event.data?.options as QuestionOption[] | undefined)?.[option];
    setSending(true);
    void act(() =>
      startJob(`${base}/agents/${agent}/events/${event.id}/answer`, {
        option,
        ...(chosenOption ? { words: optionWords(chosenOption) } : {}),
      }),
    ).finally(() => setSending(false));
  };

  const other = focusAsk;

  const answered = (words: string): boolean => {
    const choice = typedNumber(words);
    if (!choice) return false;
    if (asks.question) {
      const options = Array.isArray(asks.question.data?.options)
        ? asks.question.data.options.length
        : 0;
      if (!options || choice > options + 1) return false;
      setText("");
      if (choice === options + 1) other();
      else answer(asks.question, choice - 1);
      return true;
    }
    if (!asks.line) return false;
    if (decisions.choose(choice)) {
      setText("");
      const id = activeIds[choice - 1];
      if (id) toBox(id);
    }
    return true;
  };
  const pins = useChatPins();
  const [correctFor, setCorrectFor] = useDraftPart<string | undefined>(chat, "correct", undefined);
  const [attached, setAttached] = useDraftPart<{ regions: { items: unknown[] } } | undefined>(
    chat,
    "image",
    undefined,
  );
  const [out, setOut] = useDraftPart<{ regions: { items: unknown[] } } | undefined>(
    chat,
    "output",
    undefined,
  );
  const blockedAttachment = !!(
    (attached?.regions.items.length && !pins?.boxes.length) ||
    (out?.regions.items.length && !pins?.outputBoxes.length) ||
    (correctFor && (correctFor !== pins?.key || !looking?.flow || pins?.study))
  );
  const sendMessage = (body: unknown) => startJob(`${base}/agents/${agent}/messages`, body);
  const resend = (event: AgentEvent) => {
    if (!canRespond) return;
    const body = resendMessage(event, chat);

    if (body) return () => act(() => sendMessage(body), t("work.resent"));
  };
  const send = (words: string, correct = false) => {
    if (
      blocked ||
      decisions.busy ||
      blockedAttachment ||
      (!correct && !pins?.on && answered(words))
    )
      return;
    setSending(true);
    const context =
      looking?.flow && correct ? { ...looking, flow: { ...looking.flow, correct: true } } : looking;
    void act(async () => {
      await sendMessage({
        text: words,
        chat_id: chat,
        ...(context ? { looking_at: context } : {}),
      });
      pins?.clear();
      setCorrectFor(undefined);
      setText("");
    }).finally(() => setSending(false));
  };
  const name = t(`agent.${agent}`);
  const marks = marksOf(info);

  const mine = turnBoxOf(proposals.data?.proposals ?? [], agent);

  return (
    <section aria-label={name} className="flex min-h-0 flex-1 flex-col bg-surface">
      { }
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-2">
        <span className="flex min-w-0 basis-full flex-col">
          <b className="text-heading">{name}</b>
          <span className="text-xs text-muted-foreground">{t(`agent.does.${agent}`)}</span>
          {(mine || marks.working) && (
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              { }
              {marks.working ? t("side.state.working") : ""}
              { }
              {mine && (
                <Button variant="link" size="small" onClick={() => toLineOfBox(mine)}>
                  {t("side.state.see")}
                </Button>
              )}
            </span>
          )}
        </span>
        { }
        <Button
          size="small"
          onClick={() =>
            void act(async () => {
              const made = await api<{ id: number }>(`${base}/agents/${agent}/chats`, {
                body: {},
              });
              setChat(agent, made.id);
              setHistory(false);
            })
          }
        >
          {t("side.chat.new")}
        </Button>
        <Button size="small" aria-expanded={history} onClick={() => setHistory(!history)}>
          {historyWords(chats.data?.chats ?? [], chat)}
        </Button>
        {place && (
          <Button size="small" onClick={() => setNotebook("")}>
            {t("bookmarks.title")}
          </Button>
        )}
      </header>
      {place && notebook !== null && (
        <Notebook key={place} dataset={place} source={notebook} close={() => setNotebook(null)} />
      )}
      {history && (
        <ChatList
          chats={chats.data?.chats ?? []}
          current={chat}
          onOpen={(id) => {
            setChat(agent, id);
            setHistory(false);
          }}
          onDelete={(id) =>
            void act(async () => {
              await api(`${base}/agents/${agent}/chats/${id}`, {
                method: "DELETE",
              });
              if (id === chat) setChat(agent, null);
            }, t("side.chat.deleted"))
          }
        />
      )}
      <ol
        ref={log}
        onScroll={(event) => {
          if (chat === null) return;
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          scrollByChat.set(chat, {
            top: scrollTop,
            following: scrollHeight - scrollTop - clientHeight < 24,
          });
        }}
        aria-label={t("work.conversation")}
        className="m-0 flex min-h-[160px] flex-1 list-none flex-col gap-2 overflow-y-auto px-3 py-2.5"
      >
        { }
        <li className="rounded-md border border-dashed border-line px-2.5 py-1.5 text-body text-muted-foreground">
          {t(`agent.intro.${agent}`)}
        </li>
        {(events.error || proposals.error) && (
          <li role="alert" className="flex flex-wrap items-center gap-2 text-body text-failed">
            <span>
              {t("side.chat.unread", { why: errorText(events.error ?? proposals.error) })}
            </span>
            <Button
              size="small"
              onClick={() => {
                events.reload();
                proposals.reload();
              }}
            >
              {t("side.chat.reload")}
            </Button>
          </li>
        )}
        {shownLines.map((event) => [
          event.id === firstUnread?.id && (
            <li
              key={`unread-${event.id}`}
              role="separator"
              className="flex items-center gap-2 text-xs font-semibold text-action"
            >
              <span className="h-px flex-1 bg-action" />
              {t("side.unreadFrom")}
              <span className="h-px flex-1 bg-action" />
            </li>
          ),
          <WorkEvent
            key={event.id}
            event={event}
            onSee={right.seeBox}
            boxOnRight={right.boxOnRight}
            showOnRight={right.shownOnRight(event)}
            noteOnRight={
              event.kind === "note" && !runEndCarded(event, lineOf, boxOf)
                ? (right.noteOnRight?.(event) ?? null)
                : null
            }
            onSeeNote={right.seeNote ? () => right.seeNote?.(event) : undefined}
            activeQuestion={event.id === asks.question?.id}
            blocked={!canRespond}
            onAnswer={answer}
            onOther={other}
            onNotebook={
              place && event.kind === "ai" && event.job_id
                ? () => setNotebook("reply:" + event.id)
                : undefined
            }
            onResend={resend(event)}
            boxOf={boxOf}
            nameOf={nameOf}
            onOpen={right.open}
            onGo={right.go}
            reply={(id, lineId) => {
              const box = boxOf(id);
              if (!box) return null;
              if (lineOf.has(id) && lineOf.get(id) !== lineId)
                return (
                  <Button
                    key={id}
                    variant="link"
                    size="small"
                    className="h-auto max-w-full self-start whitespace-normal text-left"
                    onClick={() => setLineToShow("box:" + id)}
                  >
                    {box.title}
                  </Button>
                );
              if (!lineOf.has(id)) return null;
              const number = asks.line === lineId ? activeIds.indexOf(id) + 1 : 0;
              return (
                <Fragment key={id}>
                  <ProposalReply
                    box={box}
                    number={number || undefined}
                    decisions={decisions}
                    onSeeOnRight={box.dataset_id ? right.seeBox : undefined}
                    onRight={right.boxOnRight(id)}
                  />
                  {number > 0 && number === activeIds.length && decisions.group}
                </Fragment>
              );
            }}
            onShow={right.seeShown ? (shown) => right.seeShown?.(shown, event) : undefined}
            onHand={(e) =>
              void act(async () => {
                const handed = await api<{ dataset_id: string | null }>(
                  `${base}/agents/${agent}/handoffs`,
                  { body: { event_id: e.id } },
                );
                if (handed.dataset_id) right.go?.(handed.dataset_id);
              }, t("work.handoff.sent"))
            }
            resumeSeconds={resumeSettings.data?.turn_timeout_seconds}
            onResume={
              canRespond && resumable === event.id
                ? () => act(() => startJob(`${base}/agents/${agent}/events/${event.id}/resume`, {}))
                : undefined
            }
            onClose={(e) =>
              void act(() =>
                api(`${base}/agents/${agent}/events/${e.id}/close`, {
                  body: {},
                }),
              )
            }
          />,
        ])}
      </ol>
      {decisions.dialog}
      {answering && (
        <ul className="m-0 max-h-32 shrink-0 list-none overflow-auto border-t border-line px-3 py-1">
          <Answering
            since={asked}
            nowMs={nowMs}
            doing={doingWords(current)}
            clock={current?.turn_time}
            waiting={going[0] && !current ? waitText(going[0]) : ""}
            onStop={
              going.length
                ? () =>
                    void act(
                      () =>
                        Promise.all(going.map((j) => api(`/v1/jobs/${j.id}/cancel`, { body: {} }))),
                      t("side.stopped"),
                    )
                : undefined
            }
          />
        </ul>
      )}
      <AskForm
        name={name}
        right={scope}
        text={text}
        onText={setText}
        flow={!!looking?.flow}
        correct={!!correctFor && correctFor === pins?.key}
        setCorrect={(on) => setCorrectFor(on ? pins?.key : undefined)}
        blockedAttachment={blockedAttachment}
        removeAttachment={() => {
          if (!pins?.boxes.length) setAttached(undefined);
          if (!pins?.outputBoxes.length) setOut(undefined);
          if (!looking?.flow || pins?.study || correctFor !== pins?.key) setCorrectFor(undefined);
        }}
        disabled={blocked || decisions.busy}
        onSend={send}
      />
    </section>
  );
}

function Answering({
  since,
  nowMs,
  clock,
  doing,
  waiting,
  onStop,
}: {
  since: string | null;
  nowMs: number;
  clock?: Job["turn_time"];
  doing: { now: string | null; done: string | null; last: string | null };

  waiting: string;
  onStop?: () => void;
}): ReactNode {
  return (
    <li className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="size-3 animate-spin rounded-full border-2 border-processing border-t-transparent motion-reduce:animate-none" />
        {waiting || t(clock && clock.phase !== "work" ? `side.${clock.phase}` : "side.thinking")}
        {clock ? (
          <span className="tabular-nums">{turnTimer(clock)}</span>
        ) : (
          since && (
            <span className="tabular-nums">
              {t("side.thinking.seconds", {
                seconds: secondsSince(since, nowMs),
              })}
            </span>
          )
        )}
        {onStop && (
          <Button variant="link" size="small" onClick={onStop}>
            {t("side.stop")}
          </Button>
        )}
      </span>
      {doing.now && <span className="pl-[18px]">{doing.now}</span>}
      {doing.done && (
        <details className="pl-[18px]">
          <summary className="cursor-pointer text-action">
            {t("doing.last", { what: doing.last ?? "—" })}
          </summary>
          <span className="mt-1 block leading-relaxed">{doing.done}</span>
        </details>
      )}
    </li>
  );
}
