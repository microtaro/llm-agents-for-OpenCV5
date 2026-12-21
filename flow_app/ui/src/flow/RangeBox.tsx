import { RunButton } from "./RunButton";
import { heldText, type Moved, type TuningSources } from "./flowRanges";
import type { ArgumentChoices } from "./argumentChoices";
import { useState } from "react";
import { type FlowSweep, sweepSuggestions, valuesFrom } from "@/flow/flowSweep";
import { t } from "@/i18n";

export const SWEEP_CELL = {
  steady: "bg-annotated",
  changed: "bg-processing",
  failed: "bg-failed",
} as const;

export function RangeBox({
  arg,
  caption,
  now,
  moved,
  byte,
  stride,
  choices,
  others,
  tuning,
  images,
  onSweep,
}: {
  arg: string;
  caption?: string;
  now: number;
  moved?: number;
  byte: boolean;
  stride?: number;
  choices?: ArgumentChoices;
  others: Moved[];
  tuning?: TuningSources;
  images?: number;
  onSweep: (arg: string, values: number[]) => Promise<FlowSweep>;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choicesOnly =
    choices && moved === undefined && (choices.closed || choices.values.includes(now));
  const suggested = choicesOnly
    ? choices.values
    : sweepSuggestions(now, moved, stride, byte).filter(
        (v) => v === now || !choices || choices.accepts(v),
      );
  const text = custom ?? suggested.join(", ");
  const values = valuesFrom(text);
  const tried = values && [...new Set([...values, now])].sort((a, b) => a - b);
  const invalid = choices && tried?.some((v) => v !== now && !choices.accepts(v));
  const valid = tried && tried.length > 1 && !invalid;
  if (!open)
    return (
      <button
        type="button"
        title={arg}
        onClick={() => setOpen(true)}
        className="self-start text-small text-action underline"
      >
        {t("flow.range.open", { arg: caption ?? arg })}
      </button>
    );
  const run = async () => {
    if (!values || !valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSweep(arg, values);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-2 border-t border-line py-1.5 text-small">
      <div className="flex items-baseline gap-2">
        <b className="flex-1">{t("flow.range.title", { arg: caption ?? arg, now })}</b>
        <button
          type="button"
          disabled={busy}
          onClick={() => setOpen(false)}
          className="text-tiny text-muted-foreground underline"
        >
          {t("flow.range.close")}
        </button>
      </div>
      {!!others.length && (
        <p role="status" className="m-0 break-words text-processing-ink" data-fixed-args>
          {t("flow.range.multi", { values: heldText(others, tuning) })}
        </p>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">{t("flow.range.values")}</span>
        <textarea
          rows={2}
          value={text}
          onChange={(e) => setCustom(e.target.value)}
          disabled={busy}
          className="w-full resize-y rounded border border-line bg-sheet px-2 py-1 tabular-nums"
        />
      </label>
      {custom !== null && (
        <button
          type="button"
          disabled={busy}
          className="self-start text-action underline"
          onClick={() => setCustom(null)}
        >
          {t(moved === undefined ? "flow.range.reset" : "flow.range.between", {
            from: now,
            to: moved ?? now,
          })}
        </button>
      )}
      {valid ? (
        <div className="flex flex-wrap gap-1 tabular-nums">
          {tried.map((v) => (
            <span
              key={v}
              className={
                "max-w-full break-all rounded px-1.5 py-0.5 " +
                (v === now
                  ? "bg-action text-white"
                  : v === moved
                    ? "bg-selected font-semibold text-action ring-1 ring-action"
                    : "bg-surface")
              }
            >
              {v}
            </span>
          ))}
        </div>
      ) : (
        <p role="alert" className="m-0 text-failed">
          {invalid ? choices.hint : t("flow.range.invalid")}
        </p>
      )}
      {custom !== null && moved !== undefined && valid && !tried.includes(moved) && (
        <p className="m-0 text-processing-ink">{t("flow.range.omitted", { moved })}</p>
      )}
      <RunButton
        kind="sweep"
        target={[(caption ?? arg) + " · " + tried?.join(", "), heldText(others, tuning)]
          .filter(Boolean)
          .join(" · ")}
        candidates={tried?.length}
        disabled={!valid || busy}
        onStart={() => void run()}
        className="self-start rounded-md bg-action px-2 py-1.5 font-medium text-white disabled:opacity-50"
      >
        {busy
          ? t("flow.range.running")
          : images && valid
            ? t("flow.range.size", { choices: tried.length, images })
            : t("flow.range.run")}
      </RunButton>
      {error && (
        <p role="alert" className="m-0 text-failed">
          {error}
        </p>
      )}
    </section>
  );
}
