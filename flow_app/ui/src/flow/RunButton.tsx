import { createContext, useContext, useState, type ButtonHTMLAttributes } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { FlowRun, Shown } from "./flowData";
import { estimateRun, duration, runTarget, type RunAction } from "./runPlan";

export const RunContext = createContext<{
  shown: Shown | null;
  write?: number | null;
  runs: FlowRun[];
  images: { image_id: string }[];
}>({ shown: null, runs: [], images: [] });

export function RunButton({
  kind,
  images: subset,
  shown: version,
  write: source,
  candidates,
  onStart,
  target,
  children,
  disabled,
  ...button
}: {
  kind: RunAction;
  images?: { image_id: string }[] | number;
  candidates?: number;
  shown?: Shown | null;
  write?: number | null;
  onStart: () => void;
  target?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  const active = useContext(RunContext);
  const images = subset ?? active.images;
  const shown = version === undefined ? active.shown : version;
  const write = version === undefined ? active.write : source;
  const [pending, setPending] = useState<string>();
  const count = typeof images === "number" ? images : images.length;
  const identity = () =>
    JSON.stringify([
      kind,
      shown,
      write,
      target,
      candidates,
      typeof images === "number" ? images : images.map((i) => i.image_id),
    ]);
  const open = pending != null;
  const invalid = !!disabled || !count || (open && pending !== identity());
  const plan = estimateRun(active.runs, shown, write, count, kind, candidates);
  const close = () => setPending(undefined);
  return (
    <>
      <button
        {...button}
        type="button"
        disabled={!!disabled || !count}
        aria-haspopup="dialog"
        onClick={() => setPending(identity())}
      >
        {children}…
      </button>
      <Dialog
        open={open}
        title={t(`runs.confirm.${kind}`)}
        onOpenChange={(v) => {
          if (!v) close();
        }}
        footer={
          <>
            <Button
              variant="primary"
              disabled={invalid}
              onClick={() => {
                if (!invalid) {
                  close();
                  onStart();
                }
              }}
            >
              {t("runs.begin")}
            </Button>
            <Button autoFocus onClick={close}>
              {t("reply.cancel")}
            </Button>
          </>
        }
      >
        <div className="space-y-3 px-5 py-4 text-body">
          <b>{runTarget(shown, write)}</b>
          {target && <div className="break-words text-small">{target}</div>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 rounded-md bg-surface p-3 tabular-nums">
            <dt>{t("runs.load")}</dt>
            <dd className="m-0 font-semibold">
              {t("runs.passes", { images: count, passes: plan.passes, total: plan.total })}
            </dd>
            <dt>{t("runs.time")}</dt>
            <dd className="m-0">{duration(plan.seconds)}</dd>
          </dl>
          <p>{t(`runs.effect.${kind}`)}</p>
          {kind === "run" && shown === "draft" && <p>{t("runs.version")}</p>}
          {invalid && (
            <p className="text-failed" role="alert">
              {t("runs.stale")}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
