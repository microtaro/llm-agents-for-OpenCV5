import { useExampleText } from "@/i18n/exampleText";
import { type ReactNode, useEffect, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { t, when } from "@/i18n";
import { actorName } from "@/lib/actors";
import { type FlowChange, movedArgs, netOf, swappedCalls } from "@/flow/flowChanges";

export function whyOf(
  change: FlowChange,
): { from: "wrong" | "asked" | "reason"; text: string } | null {
  const reason = change.reasons.find((r) => r.words)?.words;
  if (reason) return { from: "wrong", text: reason };
  if (change.asked?.text) return { from: "asked", text: change.asked.text };
  const written = change.writes.find((w) => w.reason)?.reason;
  return written ? { from: "reason", text: written } : null;
}

export function whatOf(change: FlowChange): string {
  const net = netOf(change);
  if (net?.nothing) return t("flow.changes.nothing", { count: change.writes.length });
  const moved = net
    ? net.moved
    : change.writes.flatMap((w) => [...movedArgs(w), ...swappedCalls(w)]);
  if (moved.length) return moved.slice(0, 2).join(", ") + (moved.length > 2 ? " …" : "");
  return t("flow.changes.writes", { count: change.writes.length });
}

export function ChangesSide({
  changes,
  open,
  onOpen,
  right,
  folded,
  onSide,
  onFold,
  parts,
  top,
}: {
  changes: FlowChange[];

  open: string | null;
  onOpen: (id: string | null) => void;

  right: boolean;

  folded: boolean;
  onSide: () => void;
  onFold: (folded: boolean) => void;

  parts?: ReactNode;

  top?: ReactNode;
}) {
  const word = useExampleText();
  const list = useRef<HTMLOListElement>(null);

  const last = changes.at(-1)?.id;
  const unkept = Boolean(top);
  useEffect(() => {
    const box = list.current?.parentElement;
    if (box && (last || unkept)) box.scrollTop = box.scrollHeight;
  }, [last, unkept, folded]);

  useEffect(() => {
    if (open)
      list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, folded]);
  if (folded)
    return (
      <aside
        aria-label={t("flow.changes.title")}
        className={`flex shrink-0 flex-col items-center border-line bg-sheet p-2 ${right ? "border-l" : "border-r"}`}
      >
        <button
          type="button"
          aria-label={t("flow.changes.unfold")}
          title={t("flow.changes.unfold")}
          onClick={() => onFold(false)}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-hover"
        >
          {right ? <PanelRightOpen className="size-4" /> : <PanelLeftOpen className="size-4" />}
        </button>
      </aside>
    );
  return (
    <aside
      aria-label={t("flow.changes.title")}
      className={`flex w-80 shrink-0 flex-col gap-2 overflow-y-auto border-line bg-sheet p-3 text-body ${right ? "border-l" : "border-r"}`}
    >
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 flex-1 text-body font-semibold">{t("flow.changes.title")}</h2>
        <button
          type="button"
          aria-label={t(right ? "side.toLeft" : "side.toRight")}
          title={t(right ? "side.toLeft" : "side.toRight")}
          onClick={onSide}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-hover"
        >
          {right ? <ArrowLeft className="size-4" /> : <ArrowRight className="size-4" />}
        </button>
        <button
          type="button"
          aria-label={t("side.fold")}
          title={t("side.fold")}
          onClick={() => onFold(true)}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-surface text-ink hover:bg-hover"
        >
          {right ? <PanelRightClose className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </div>
      <p className="m-0 text-small text-muted-foreground">{t("flow.changes.hint")}</p>
      <ol ref={list} className="m-0 flex list-none flex-col gap-1 p-0">
        {changes.map((c, index) => {
          const effect = c.effect;
          const why = whyOf(c);
          const pressed = open === c.id;
          return (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={pressed}
                onClick={() => onOpen(pressed ? null : c.id)}
                className={`flex w-full cursor-pointer flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left ${pressed ? "border-action bg-selected" : "border-transparent hover:bg-hover"}`}
              >
                <span className="flex items-baseline gap-2 text-small">
                  <b className="text-body">{t("flow.change.number", { n: index + 1 })}</b>
                  <span className="text-muted-foreground">{when(c.started_at)}</span>
                  <span className="text-muted-foreground">{actorName(c.changed_by)}</span>
                  {c.judgment && (
                    <span
                      className={`ml-auto rounded-full border px-1.5 ${c.judgment.judgment === "agree" ? "border-annotated text-annotated" : "border-failed text-failed"}`}
                    >
                      {t(`flow.judge.${c.judgment.judgment}`)}
                    </span>
                  )}
                </span>
                {why && (
                  <span className="line-clamp-2 text-small">
                    <span className="text-muted-foreground">
                      {t(`flow.changes.why.${why.from}`)}
                    </span>{" "}
                    {why.from === "asked" ? why.text : word(why.text)}
                  </span>
                )}
                <span className="text-small">
                  <span className="text-muted-foreground">{t("flow.changes.what")}</span>{" "}
                  {whatOf(c)}
                </span>
                {effect?.after ? (
                  <span className="text-small tabular-nums">
                    <span className="text-muted-foreground">{t("flow.changes.came")}</span>{" "}
                    {effect.before
                      ? t("flow.changes.cameTo", {
                          before: effect.before.objects,
                          after: effect.after.objects,
                          images: effect.images.length,
                        })
                      : t("flow.changes.cameFirst", {
                          after: effect.after.objects,
                        })}
                  </span>
                ) : (
                  <span className="text-small text-muted-foreground">
                    {t("flow.changes.notRun")}
                  </span>
                )}
              </button>
              {pressed && parts}
            </li>
          );
        })}
      </ol>
      {top}
    </aside>
  );
}
