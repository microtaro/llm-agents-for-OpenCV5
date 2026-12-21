import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AgentKey, Proposal, StageName } from "@/api/types";
import { AgentMark } from "@/components/AgentMark";
import { PERSON } from "@/lib/actors";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t, when } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { seenBox } from "@/lib/propose";
import { stepOfBox } from "@/lib/stageSteps";
import { afterOf, boxesOn, targetsOf, withdrawnWhy } from "@/lib/talk";
import { invalidate } from "@/lib/useApi";
import {
  setAskDraft,
  toLineOfBox,
  useBandAt,
  useLater,
  useShownOnRight,
  useViewedBox,
} from "@/lib/viewState";
import { WorkDecision } from "./WorkDecision";

export function boxPlace(proposal: Proposal): string | null {
  return proposal.stage
    ? `${proposal.stage}:${stepOfBox(proposal.stage, proposal.step) ?? ""}`
    : null;
}

export function useShowBox(datasetId: string) {
  const [later, setLater] = useLater(datasetId);
  const [at, setAt] = useBandAt(datasetId);
  const [shown, setShown] = useShownOnRight(datasetId);
  return (proposal: Proposal, place: string | null = boxPlace(proposal)) => {
    if (place) setAt({ ...at, [place]: proposal.id });
    setLater(later.filter((x) => x !== proposal.id));
    if (!shown.includes(proposal.id)) setShown([...shown, proposal.id]);
  };
}

const asked: { id: string | null } = { id: null };

export function askToSee(id: string) {
  asked.id = id;
}

function useBroughtIntoView(id: string | null | undefined) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (id && asked.id === id) {

      ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      asked.id = null;
    }
  }, [id]);
  return ref;
}

export function boxesAbout(proposals: Proposal[], imageId: string): Proposal[] {
  return (["instruction", "inspection", "production"] as StageName[])
    .flatMap((stage) => boxesOn(proposals, stage))
    .filter((p) => targetsOf(p).includes(imageId));
}

export function useBand(datasetId: string, place: string, boxes: Proposal[]) {
  const [later, setLater] = useLater(datasetId);
  const [at, setAt] = useBandAt(datasetId);
  const index = Math.max(
    0,
    boxes.findIndex((p) => p.id === at[place]),
  );
  const box = boxes[index] ?? null;
  return {
    box,
    index,
    count: boxes.length,
    folded: Boolean(box && later.includes(box.id)),
    step: (by: number) => {
      const next = boxes[(index + by + boxes.length) % boxes.length];
      if (next) setAt({ ...at, [place]: next.id });
    },
    fold: (on: boolean) =>
      box && setLater(on ? [...later, box.id] : later.filter((x) => x !== box.id)),
  };
}

export type Band = ReturnType<typeof useBand>;

export function DecisionBand({
  datasetId,
  band,
  talking,
  onTalk,
  className = "",

  sticky = "min-[1000px]:sticky min-[1000px]:top-(--stage-bar) min-[1000px]:z-10",
}: {
  datasetId: string;
  className?: string;

  sticky?: string;
  band: Band;

  talking: AgentKey;
  onTalk: (agent: AgentKey) => void;

  nameOf?: (imageId: string) => string | undefined;
}) {
  const box = band.box;
  const shownRef = useBroughtIntoView(box?.id);
  const [shown, setShown] = useShownOnRight(datasetId);
  if (!box) return null;
  const author = box.agent;
  const pager = band.count > 1 && (
    <span className="inline-flex items-center gap-1 text-xs">
      <button
        type="button"
        aria-label={t("band.prev")}
        onClick={() => band.step(-1)}
        className="cursor-pointer rounded border border-line bg-surface px-1.5"
      >
        ‹
      </button>
      <button
        type="button"
        aria-label={t("band.next")}
        onClick={() => band.step(1)}
        className="cursor-pointer rounded border border-line bg-surface px-1.5"
      >
        ›
      </button>
      <span>{t("band.position", { at: band.index + 1, count: band.count })}</span>
    </span>
  );

  return (
    <section
      ref={shownRef}
      aria-label={t("band.viewing")}
      className={`${sticky} flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border-2 bg-surface px-3.5 py-2 shadow-sm border-action ${className}`}
    >
      {pager}
      <span className="text-xs text-muted-foreground">{t("band.viewing")}</span>
      <b className="min-w-0 flex-1 text-balance">{box.title}</b>
      <span className="text-xs text-muted-foreground">
        <From madeBy={box.made_by} author={author} /> · {when(box.created_at)}
      </span>
      <Button
        variant="primary"
        size="small"
        onClick={() => {
          toLineOfBox(box);
          if (author !== talking) onTalk(author);
        }}
      >
        {t("band.answerLeft")}
      </Button>
      <Button size="small" onClick={() => setShown(shown.filter((id) => id !== box.id))}>
        {t("common.close")}
      </Button>
    </section>
  );
}

export function DecidedBand({
  datasetId,
  proposal,
  onTalk,
  className = "",
}: {
  datasetId: string;
  proposal: Proposal;

  talking: AgentKey;
  onTalk: (agent: AgentKey) => void;
  className?: string;
}) {
  const [, setViewed] = useViewedBox(datasetId);
  const [details, setDetails] = useState(false);
  const shownRef = useBroughtIntoView(proposal.id);
  const author = proposal.agent;
  return (
    <section
      ref={shownRef}
      aria-label={t("band.decidedLabel")}
      className={`flex flex-col gap-1 rounded-lg border border-line bg-sheet px-3.5 py-2.5 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
        <b className="text-ink">{t(`work.box.state.${proposal.state}`)}</b>
        <span>
          <From madeBy={proposal.made_by} author={author} /> ·{" "}
          {when(proposal.decided_at ?? proposal.created_at)}
        </span>
        <ConsultButton
          datasetId={datasetId}
          author={author}
          title={proposal.title}
          onTalk={onTalk}
        />
        <span className="flex-1" />
        <Button size="small" onClick={() => setViewed(null)}>
          {t("common.close")}
        </Button>
      </div>
      <div className="text-base font-semibold text-balance">{proposal.title}</div>
      {proposal.reason && (
        <div className="text-body text-muted-foreground">
          {t("band.why", { why: proposal.reason })}
        </div>
      )}
      {proposal.state === "withdrawn" && (
        <div className="text-body">
          {t("band.withdrawn.why", { why: t(...withdrawnWhy(proposal.outcome)) })}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-body">
        { }
        <span className="text-muted-foreground">
          {t(proposal.decided ? "band.contents" : "band.contents.made")}
        </span>
        {afterOf(proposal).map(([key, values]) => (
          <span key={key}>{t(key, values)}</span>
        ))}
        <Button variant="link" size="small" onClick={() => setDetails(true)}>
          {t("band.detailsOnly")}
        </Button>
      </div>
      <Dialog open={details} onOpenChange={setDetails} title={t("band.detailsOnly")} wide>
        <WorkDecision
          proposal={proposal}

          onSeen={() =>
            void seenBox(proposal.id)
              .then(() => {
                setDetails(false);
                invalidate(datasetId);
              })
              .catch((reason) => toast.error(errorText(reason)))
          }
          onRedo={() => onTalk(author)}
        />
      </Dialog>
    </section>
  );
}

function ConsultButton({
  datasetId,
  author,
  title,
  onTalk,
}: {
  datasetId: string;
  author: AgentKey;
  title: string;
  onTalk: (agent: AgentKey) => void;
}) {
  return (
    <Button
      variant="link"
      size="small"
      className="gap-1 no-underline"
      title={t("decision.consult.title", { agent: t(`agent.${author}`), title })}
      onClick={() => {
        setAskDraft(datasetId, author, t("decision.consult.text", { title }));
        onTalk(author);
      }}
    >
      <AgentMark agent={author} />
      <span className="underline underline-offset-2">{t("decision.consult")}</span>
    </Button>
  );
}

function From({ madeBy, author }: { madeBy: string; author: AgentKey }) {
  if (madeBy === PERSON) return <>{t("band.fromYou")}</>;
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <AgentMark agent={author} />
      {t("band.fromMark")}
    </span>
  );
}
