import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Proposal } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useDraftPart } from "@/lib/chatDraft";
import { decideLabel } from "@/lib/decisions";
import { errorText } from "@/lib/errorText";
import { applyBox, declineBox } from "@/lib/propose";
import { choicesOf, type ProposalChoice } from "@/lib/talk";
import { queryClient } from "@/lib/useApi";
type Fields = { name: string; purpose: string };
type Confirmation = { chat: number; line: number; number: number; ids: string[] };
const applying = (choice: ProposalChoice) => choice.what === "do" || choice.what === "all";
export function useProposalDecisions(
  chat: number | null,
  line: number | undefined,
  boxes: Proposal[],
  blocked: boolean,
  onDecided?: (box: Proposal) => void,
) {
  const [drafts, setDrafts] = useDraftPart<Record<string, Fields>>(chat, "decisions", {});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const choices = choicesOf(boxes);
  function fields(box: Proposal) {
    if (box.tool !== "dataset_create" && box.tool !== "dataset_from") return undefined;
    return (
      drafts[box.id] ?? {
        name: typeof box.args.name === "string" ? box.args.name : "",
        purpose: typeof box.args.purpose === "string" ? box.args.purpose : "",
      }
    );
  }
  function edit(box: Proposal, updated: Fields) {
    if (!lock.current) setDrafts((prev) => ({ ...prev, [box.id]: updated }));
  }
  function problem(choice?: ProposalChoice) {
    if (blocked || busy || !choice?.boxes.length || choice.boxes.some((b) => !b.waiting))
      return "reply.changed";
    if (applying(choice)) {
      for (const box of choice.boxes) {
        const values = fields(box);
        if (values && (!values.name.trim() || Array.from(values.purpose.trim()).length > 200))
          return "reply.editFirst";
      }
    }
    return null;
  }
  async function execute(choice: ProposalChoice) {
    if (lock.current || problem(choice)) return;
    lock.current = true;
    setBusy(true);
    let count = 0;
    try {
      for (const box of choice.boxes) {
        if (applying(choice)) {
          const values = fields(box);
          const edits = Object.fromEntries(
            Object.entries(values ?? {}).filter(([key, value]) => value !== box.args[key]),
          );
          await applyBox(box.id, Object.keys(edits).length ? edits : undefined, chat);
        } else await declineBox(box.id, chat);
        count++;
      }
      toast.success(t(applying(choice) ? "band.decided" : "band.declined"));
      if (applying(choice) && choice.boxes.length === 1) onDecided?.(choice.boxes[0]);
    } catch (reason) {
      const why = errorText(reason);
      toast.error(count ? t("reply.partial", { count, why }) : why);
    } finally {
      try {
        await queryClient.invalidateQueries();
      } finally {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  function choose(number: number) {
    if (lock.current || chat === null || !line) return false;
    const choice = choices[number - 1];
    const error = problem(choice);
    if (error) {
      toast.info(t(error));
      return false;
    }
    if (
      applying(choice) &&
      choice.boxes.some((b) => b.tool === "dataset_delete" || b.tool === "dataset_remove_images")
    ) {
      setConfirm({ chat, line, number, ids: choice.boxes.map((b) => b.id) });
    } else void execute(choice);
    return true;
  }
  const target =
    confirm && confirm.chat === chat && confirm.line === line ? choices[confirm.number - 1] : null;
  const matching =
    target &&
    confirm &&
    confirm.ids.length === target.boxes.length &&
    target.boxes.every((box, i) => box.id === confirm.ids[i]) &&
    !problem(target);
  const dialog = confirm && confirm.chat === chat && (
    <Dialog
      open
      title={t("reply.confirmTitle")}
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
      footer={
        <>
          <Button
            variant="primary"
            disabled={!matching}
            onClick={() => {
              if (matching) {
                setConfirm(null);
                void execute(target);
              }
            }}
          >
            {t("reply.confirm")}
          </Button>
          <Button onClick={() => setConfirm(null)}>{t("reply.cancel")}</Button>
        </>
      }
    >
      {matching ? (
        <ul className="m-0 flex flex-col gap-2 pl-5">
          {target.boxes.map((b) => (
            <li key={b.id}>
              {b.title} · {t(...decideLabel(b))}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("reply.changed")}</p>
      )}
    </Dialog>
  );
  function button(number: number, label: string, primary = false) {
    return (
      <Button
        data-decision={number}
        size="small"
        variant={primary ? "primary" : "default"}
        className="h-auto min-h-7 whitespace-normal text-left"
        disabled={!!problem(choices[number - 1])}
        onClick={() => choose(number)}
      >
        {number}. {label}
      </Button>
    );
  }
  const remaining = boxes.some((b) => !b.waiting);
  const group = boxes.length > 1 && (
    <div className="flex flex-wrap gap-1.5">
      {button(
        boxes.length + 1,
        t(remaining ? "reply.all.rest" : boxes.length === 2 ? "steps.bulk.both" : "steps.bulk.all"),
        true,
      )}
      {button(
        boxes.length + 2,
        t(
          remaining
            ? "reply.none.rest"
            : boxes.length === 2
              ? "steps.bulk.neither"
              : "steps.bulk.none",
        ),
      )}
      <span className="basis-full text-xs text-muted-foreground">{t("reply.remaining")}</span>
    </div>
  );
  return { busy, choose, button, dialog, group, fields, edit, count: boxes.length };
}
export type ProposalDecisions = ReturnType<typeof useProposalDecisions>;
