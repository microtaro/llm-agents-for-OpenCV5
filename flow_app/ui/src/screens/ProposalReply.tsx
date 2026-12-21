import { useState } from "react";
import { toast } from "sonner";
import type { Proposal } from "@/api/types";
import { Button } from "@/components/ui/button";
import { t, when } from "@/i18n";
import { decideLabel } from "@/lib/decisions";
import { errorText } from "@/lib/errorText";
import { applyBox, declineBox } from "@/lib/propose";
import { afterOf, targetsOf, withdrawnWhy } from "@/lib/talk";
import { queryClient } from "@/lib/useApi";
import { changedText } from "@/lib/work";
import { NewDatasetFields } from "./NewDatasetFields";

const MAKING = ["dataset_create", "dataset_from"];

export function ProposalReply({
  box,
  chat,
  onSeeOnRight,
  onRight = false,
  onDecided,
}: {

  datasetId: string | null;
  box: Proposal;

  chat: number | null;

  onSeeOnRight?: (proposalId: string) => void;

  onRight?: boolean;

  onDecided?: (box: Proposal) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const targets = targetsOf(box);

  const trial = box.stage === "instruction";

  const decideWords = t(...decideLabel(box));
  const author = box.agent;

  const making = MAKING.includes(box.tool) && box.waiting;
  const [named, setNamed] = useState({
    name: typeof box.args.name === "string" ? box.args.name : "",
    purpose: typeof box.args.purpose === "string" ? box.args.purpose : "",
  });
  const edits = making
    ? Object.fromEntries(Object.entries(named).filter(([key, value]) => value !== box.args[key]))
    : {};
  const unnamed = making && !(named.name.trim() && Array.from(named.purpose.trim()).length <= 200);

  async function act(task: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await task();
      if (done) toast.success(done);
    } catch (reason) {
      toast.error(errorText(reason));
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries();
    }
  }
  const decide = () =>
    void act(async () => {
      await applyBox(box.id, Object.keys(edits).length ? edits : undefined, chat);
      onDecided?.(box);
    }, t("band.decided"));
  const decline = () => void act(() => declineBox(box.id, chat), t("band.declined"));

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
          <b className="text-ink">{t(`work.box.state.${box.state}`)}</b>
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
      {making && (
        <NewDatasetFields
          name={named.name}
          purpose={named.purpose}
          onName={(name) => setNamed({ ...named, name })}
          onPurpose={(purpose) => setNamed({ ...named, purpose })}
        />
      )}
      {links}
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        <>
          <li className="flex flex-wrap items-center gap-1.5">
            <span className="w-4 text-right">1.</span>
            <Button
              variant="primary"
              size="small"
              className="h-auto min-h-7 whitespace-normal py-1 text-left"
              disabled={busy || unnamed}
              onClick={decide}
            >
              {decideWords}
            </Button>
          </li>
          <li className="flex items-center gap-1.5">
            <span className="w-4 text-right">2.</span>
            <Button size="small" disabled={busy} onClick={decline}>
              {t("band.decline")}
            </Button>
          </li>
          <li className="text-xs text-muted-foreground">
            {t("reply.change", { agent: t(`agent.${author}`) })}
          </li>
        </>
      </ol>
    </section>
  );
}
