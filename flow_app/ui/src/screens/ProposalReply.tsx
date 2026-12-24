import { useState } from "react";
import type { ProposalDecisions } from "./ProposalDecisions";
import type { Proposal } from "@/api/types";
import { Button } from "@/components/ui/button";
import { t, when } from "@/i18n";
import { decideLabel } from "@/lib/decisions";
import { afterOf, targetsOf, withdrawnWhy } from "@/lib/talk";
import { changedText } from "@/lib/work";
import { NewDatasetFields } from "./NewDatasetFields";


export function ProposalReply({
  box,
  number,
  decisions,
  onSeeOnRight,
  onRight = false,
}: {

  box: Proposal;

  number?: number;
  decisions: ProposalDecisions;

  onSeeOnRight?: (proposalId: string) => void;

  onRight?: boolean;

}) {
  const [opened, setOpened] = useState(false);
  const targets = targetsOf(box);

  const trial = box.stage === "instruction";

  const author = box.agent;
  const named = decisions.fields(box);
  const decideWords = t(...decideLabel(box));

  const body = (
    <div className="flex flex-col gap-1.5">
      <p className="m-0">
        {afterOf(box)
          .map(([key, values]) => t("text.sentence", { text: t(key, values) }))
          .join("")}
      </p>
      {box.reason && (
        <p className="m-0 text-xs text-muted-foreground">{t("reply.why", { why: box.reason })}</p>
      )}
    </div>
  );
  const links = (
    <span className="flex flex-wrap items-center gap-x-2">
      { }
      {box.tool === "flow_select" && onSeeOnRight && !onRight && (
        <Button variant="link" size="small" onClick={() => onSeeOnRight(box.id)}>
          {t("out.results")}
        </Button>
      )}
      {targets.length > 0 && onSeeOnRight && onRight && (
        <span className="text-xs text-muted-foreground">
          {t(trial ? "reply.onRight.trial" : "reply.onRight.targets", { count: targets.length })}
        </span>
      )}
      {targets.length > 0 && onSeeOnRight && !onRight && (
        <Button variant="link" size="small" onClick={() => onSeeOnRight(box.id)}>
          {t(trial ? "reply.seeRight.trial" : "reply.seeRight.targets", {
            count: targets.length,
          })}
        </Button>
      )}
    </span>
  );

  if (!box.waiting) {

    const decided = box.decided;
    const changed = changedText(box.changed);
    return (
      <section
        data-box={box.id}
        aria-label={t("reply.record")}
        className="flex flex-col gap-1 border-l-2 border-line pl-2 text-xs text-muted-foreground"
      >
        <span className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-ink">
            {number && number + ". "}
            {t(`work.box.state.${box.state}`)}
          </b>
          <span className="text-ink">{box.title}</span>
          {changed && <span>{t("work.decision.changedBy", { changes: changed })}</span>}
          {box.state === "withdrawn" && (
            <span>{t("band.withdrawn.why", { why: t(...withdrawnWhy(box.outcome)) })}</span>
          )}
          <Button variant="link" size="small" onClick={() => setOpened(!opened)}>
            {t(
              opened ? "reply.contents.close" : decided ? "reply.contents" : "reply.contents.made",
            )}
          </Button>
          {onSeeOnRight &&
            (onRight ? (
              <span>{t("reply.onRight")}</span>
            ) : (
              <Button variant="link" size="small" onClick={() => onSeeOnRight(box.id)}>
                {t("reply.seeRight")}
              </Button>
            ))}
          <span className="text-note">{when(box.decided_at ?? box.created_at)}</span>
        </span>
        {opened && (
          <div className="flex flex-col gap-1 border-t border-line pt-1 text-body text-ink">
            <span className="text-note text-muted-foreground">
              {t(decided ? "reply.contents.when" : "reply.contents.when.made")}
            </span>
            {body}
          </div>
        )}
      </section>
    );
  }

  return (
    <section
      data-box={box.id}
      aria-label={t("reply.label")}
      className="flex flex-col gap-1.5 rounded-md border-2 border-action bg-surface px-2.5 py-2 text-body"
    >
      <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <b className="text-ink">{t("reply.head")}</b>
        <span>{when(box.created_at)}</span>
      </span>
      <b className="text-lead text-balance">{box.title}</b>
      {body}
      {named && number && (
        <NewDatasetFields
          name={named.name}
          purpose={named.purpose}
          onName={(name) => decisions.edit(box, { ...named, name })}
          onPurpose={(purpose) => decisions.edit(box, { ...named, purpose })}
        />
      )}
      {links}
      {number && (
        <div className="flex flex-wrap items-center gap-1.5">
          {decisions.button(number, decideWords, true)}
          {decisions.count === 1 && decisions.button(2, t("band.decline"))}
          <span className="basis-full text-xs text-muted-foreground">{t("reply.number")}</span>
        </div>
      )}
      <span className="text-xs text-muted-foreground">
        {t("reply.change", { agent: t(`agent.${author}`) })}
      </span>
    </section>
  );
}
