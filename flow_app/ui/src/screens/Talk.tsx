import { useChatPins } from "@/flow/FlowPins";

import { type ReactNode, useEffect, useRef, useState } from "react";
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
import { typedChoice } from "@/lib/cardView";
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
import { applyBox, declineBox } from "@/lib/propose";
import {
  focusAsk,
  hasNew,
  historyWords,
  type LookingAt,
  marksOf,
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
  useAskDrafts,
  useChatOf,
  useLineToShow,
  useSeenLines,
  useSideLayout,
} from "@/lib/viewState";
import { AskForm } from "./AskForm";
import { Notebook } from "./Notebook";
import { ChatList } from "./ChatList";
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
  const chat = events.data?.chat_id ?? null;
  const lines = events.data?.events ?? [];
  const answering = Boolean(events.data?.answering);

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
    if (writingId) writingFlow?.(writingId);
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

  const [drafts, setDraft] = useAskDrafts(key);
  const text = drafts[agent] ?? "";
  const setText = (next: string) => setDraft(agent, next);

  const firstLine = new Map<string, number>();
  for (const line of lines) {
    const ids = Array.isArray(line.data?.proposal_ids) ? (line.data.proposal_ids as string[]) : [];
    for (const id of ids) if (!firstLine.has(id)) firstLine.set(id, line.id);
  }
  const waitingHere = [...firstLine.keys()]
    .map((id) => boxOf(id))
    .filter((box): box is Proposal => Boolean(box && box.waiting));

  const [unreadFrom, setUnreadFrom] = useState<number | null>(null);
  useEffect(() => {
    setUnreadFrom(seen[agent] ?? null);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, key]);

  const movedFor = useRef<string | null>(null);
  useEffect(() => {
    if (unreadFrom === null || !info || !events.data) return;
    const opened = `${key}:${agent}:${unreadFrom}`;
    if (movedFor.current === opened) return;
    movedFor.current = opened;
    const other = info.last_event_chat;
    if (hasNew(info.last_event ?? undefined, unreadFrom) && other && other !== events.data.chat_id)
      setChat(agent, other);
  }, [unreadFrom, agent, info, events.data, key, setChat]);

  const shownLines = lines.filter((e) => !toldByCard(e, firstLine));
  const firstUnread =
    unreadFrom === null
      ? undefined
      : shownLines.find((e) => e.id > unreadFrom && e.kind !== "human");

  const last = info?.last_event ?? undefined;
  useEffect(() => {
    if (!layout.folded && last !== undefined && hasNew(last, seen[agent])) setSeen(agent, last);
  });

  const [lineToShow, setLineToShow] = useLineToShow(key);
  const shownHere = useRef<string | null>(null);
  useEffect(() => {
    if (!lineToShow || !events.data || shownHere.current === lineToShow) return;
    const line = document.querySelector<HTMLElement>(
      lineToShow.startsWith("box:")
        ? `[data-box="${CSS.escape(lineToShow.slice(4))}"]`
        : `[data-line="${CSS.escape(lineToShow)}"]`,
    );
    if (!line) return;
    shownHere.current = lineToShow;
    line.scrollIntoView({ block: "center" });
    line.classList.add("ring-4", "ring-processing");
    window.setTimeout(() => {
      line.classList.remove("ring-4", "ring-processing");
      shownHere.current = null;
      setLineToShow(null);
    }, 4000);
  }, [lineToShow, events.data, setLineToShow]);
  const end = useRef<HTMLLIElement>(null);
  const lastLine = lines.at(-1)?.id;

  const openedAt = useRef<string | null>(null);

  useEffect(() => {
    if (lineToShow || !events.data) return;
    const at = `${agent}:${events.data.chat_id}`;
    if (openedAt.current !== at && firstUnread) {
      openedAt.current = at;
      document.querySelector(`[data-line="${firstUnread.id}"]`)?.scrollIntoView({ block: "start" });
      return;
    }
    openedAt.current = at;
    end.current?.scrollIntoView({ block: "nearest" });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastLine, agent, events.data?.chat_id]);

  const followed = useRef<{ chat: number; line: number } | null>(null);
  const originByJob = useRef(new Map<string, string>());
  useEffect(() => {
    const data = events.data;
    if (!data) return;
    const newest = data.events.at(-1)?.id ?? 0;
    const before = followed.current;
    followed.current = { chat: data.chat_id, line: newest };
    if (!before || before.chat !== data.chat_id) return;
    const fresh = data.events.filter((e) => {
      if (e.id <= before.line || e.kind === "human") return false;
      const origin = e.job_id && originByJob.current.get(e.job_id);

      return !origin || origin === location.hash || !(e.data?.show as Shown | undefined)?.display;
    });
    for (const e of data.events) {
      if (e.job_id && e.kind !== "note") originByJob.current.delete(e.job_id);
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

  const answer = (event: AgentEvent, option: number) => {

    right.follow([event], true);
    const chosenOption = (event.data?.options as QuestionOption[] | undefined)?.[option];
    void act(() =>
      api(`${base}/agents/${agent}/events/${event.id}/answer`, {
        body: {
          option,
          ...(chosenOption ? { words: optionWords(chosenOption) } : {}),
        },
      }),
    );
  };

  const other = focusAsk;

  const answered = (words: string): boolean => {
    const newest = lines.filter((e) => e.kind !== "note").at(-1);
    const number = /^\s*([1-4])\s*$/.exec(words.normalize("NFKC"));
    const options = Array.isArray(newest?.data?.options) ? newest.data.options.length : 0;
    if (newest?.kind === "question" && !newest.closed_at && number && options) {
      if (Number(number[1]) === options + 1) {
        setText("");
        other();
        return true;
      }
      if (Number(number[1]) <= options) {
        setText("");
        answer(newest, Number(number[1]) - 1);
        return true;
      }
    }
    const choice = typedChoice(words);
    const box = waitingHere.at(-1);
    if (!choice || !box) return false;
    setText("");
    toBox(box.id);
    void act(
      () =>
        choice === 1
          ? applyBox(box.id, undefined, chat).then(() => right.decided?.(box))
          : declineBox(box.id, chat),
      t(choice === 1 ? "band.decided" : "band.declined"),
    );
    return true;
  };
  const pins = useChatPins();
  const sendMessage = async (body: unknown) => {
    const origin = location.hash;
    const sent = await api<{ job_id: string }>(`${base}/agents/${agent}/messages`, { body });
    originByJob.current.set(sent.job_id, origin);
  };
  const resend = (event: AgentEvent) => {
    if (events.previous) return;
    const body = resendMessage(event, chat);

    if (body) return () => act(() => sendMessage(body), t("work.resent"));
  };
  const send = (words: string, correct = false) => {
    if (!correct && !pins?.on && answered(words)) return;
    const context =
      looking?.flow && correct ? { ...looking, flow: { ...looking.flow, correct: true } } : looking;
    void act(async () => {
      await sendMessage({
        text: words,
        chat_id: chat,
        ...(context ? { looking_at: context } : {}),
      });
      pins?.clear();
      setText("");
    });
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
        aria-label={t("work.conversation")}
        className="m-0 flex min-h-[160px] flex-1 list-none flex-col gap-2 overflow-y-auto px-3 py-2.5"
      >
        { }
        <li className="rounded-md border border-dashed border-line px-2.5 py-1.5 text-body text-muted-foreground">
          {t(`agent.intro.${agent}`)}
        </li>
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
              event.kind === "note" && !runEndCarded(event, firstLine, boxOf)
                ? (right.noteOnRight?.(event) ?? null)
                : null
            }
            onSeeNote={right.seeNote ? () => right.seeNote?.(event) : undefined}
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
              if (!box || firstLine.get(id) !== lineId) return null;
              return (
                <ProposalReply
                  key={id}
                  datasetId={box.dataset_id}
                  box={box}
                  chat={chat}
                  onSeeOnRight={box.dataset_id ? right.seeBox : undefined}
                  onRight={right.boxOnRight(id)}
                  onDecided={right.decided}
                />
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
              resumable === event.id
                ? () =>
                    act(() =>
                      api(`${base}/agents/${agent}/events/${event.id}/resume`, { body: {} }),
                    )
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
        {answering && (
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
        )}
        { }
        {waitingHere.length > 1 && (
          <li className="flex flex-wrap items-center gap-x-2 text-xs">
            <b>{t("reply.others", { count: waitingHere.length })}</b>
            {waitingHere.map((box) => (
              <Button key={box.id} variant="link" size="small" onClick={() => toBox(box.id)}>
                {box.title}
              </Button>
            ))}
          </li>
        )}
        <li ref={end} aria-hidden />
      </ol>
      <AskForm
        name={name}
        right={scope}
        text={text}
        onText={setText}
        flow={!!looking?.flow}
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
