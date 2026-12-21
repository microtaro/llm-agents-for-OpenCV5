import { useState } from "react";
import type { SamplesFound } from "@/flow/flowRanges";
import { t } from "@/i18n";

export interface UnkeptNumber {
  at: string;
  arg: string;
  from: number | null;
  to: number;
}

export function Unkept({
  numbers,
  found,
  checking,
  error,
  looked,
  changed,
  onKeep,
  onBack,
}: {
  numbers: UnkeptNumber[];

  found: SamplesFound | null | undefined;
  checking: boolean;
  error: string | null;

  looked: boolean;

  changed: number | null;

  onKeep: (reason: string) => Promise<void>;
  onBack: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const said = samplesSaid(found, checking, error);
  const keep = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await onKeep(reason.trim());
      setReason("");
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      aria-label={t("flow.unkept.title", { count: numbers.length })}
      className="flex flex-col gap-1.5 rounded-md border-2 border-action bg-surface p-2 text-small"
    >
      <b className="text-action">{t("flow.unkept.title", { count: numbers.length })}</b>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 tabular-nums">
        {numbers.map((n) => (
          <li key={`${n.at}:${n.arg}`}>
            {t("flow.moved.item", { at: n.at, arg: n.arg, from: n.from ?? "—", value: n.to })}
          </li>
        ))}
      </ul>
      {changed !== null && (
        <p className="m-0 text-processing">
          {changed ? t("flow.changed", { count: changed }) : t("flow.changed.none")}
        </p>
      )}
      {said && (
        <p className={`m-0 ${said.className}`} aria-live="polite">
          {said.words}
        </p>
      )}
      <p className="m-0 text-tiny text-muted-foreground">
        {t(looked ? "flow.unkept.note" : "flow.unkept.noImage")}
      </p>
      <label className="flex flex-col gap-0.5">
        <span className="text-tiny text-muted-foreground">{t("flow.unkept.reason")}</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-md border border-line bg-sheet px-2 py-0.5"
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void keep()}
          className="cursor-pointer rounded-md bg-action px-3 py-0.5 text-fill-ink disabled:opacity-50"
        >
          {t("flow.unkept.keep")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onBack}
          className="cursor-pointer rounded-md border border-line px-3 py-0.5 disabled:opacity-50"
        >
          {t("flow.unkept.back")}
        </button>
      </div>
      {failed && <p className="m-0 text-failed">{t("flow.unkept.failed", { error: failed })}</p>}
    </section>
  );
}

function samplesSaid(
  found: SamplesFound | null | undefined,
  checking: boolean,
  error: string | null,
): { className: string; words: string } | null {
  if (checking) return { className: "text-muted-foreground", words: t("flow.moved.checking") };
  if (error)
    return { className: "text-failed", words: t("flow.moved.checkFailed", { why: error }) };
  if (found === null)
    return { className: "text-muted-foreground", words: t("flow.moved.noSamples") };
  if (!found) return null;
  if (found.holds)
    return {
      className: "text-annotated",
      words: t("flow.moved.found", { samples: found.samples.join(t("flow.edit.sep")) }),
    };
  return {
    className: "text-failed",
    words: [
      found.missing.length
        ? t("flow.moved.missing", { images: found.missing.join(t("flow.edit.sep")) })
        : "",
      found.failed.length
        ? t("flow.moved.failed", {
            images: found.failed.join(t("flow.edit.sep")),
            why: found.why ?? "",
          })
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
