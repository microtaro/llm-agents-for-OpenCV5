import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { t } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { pressedLook } from "@/lib/pressed";

export interface DifferenceShown {
  url: string | null;

  max: number | null;
  gain: number | null;
  reference: { id: string; name: string } | null;
  error: string | null;
}

const NONE: DifferenceShown = { url: null, max: null, gain: null, reference: null, error: null };

export const GAINS = [8, 16, 32, 64];

export function useDifference(
  datasetId: string,
  imageId: string | null,
  on: boolean,
  reference: string | null,

  gain: number | null,
): DifferenceShown {
  const [shown, setShown] = useState<DifferenceShown>(NONE);
  useEffect(() => {
    if (!on || !imageId) {
      setShown(NONE);
      return;
    }
    const stop = new AbortController();
    let made: string | null = null;
    const query = new URLSearchParams();
    if (reference) query.set("reference", reference);
    if (gain) query.set("gain", String(gain));
    fetch(`/v1/datasets/${datasetId}/flow/differences/${imageId}?${query}`, {
      signal: stop.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          const error = body?.error ?? { code: `http_${response.status}`, message: "" };
          throw new ApiError(response.status, error.code, error.message, error.details);
        }
        made = URL.createObjectURL(await response.blob());
        const name = response.headers.get("X-Difference-Reference-Name");
        setShown({
          url: made,
          max: Number(response.headers.get("X-Difference-Max")),
          gain: Number(response.headers.get("X-Difference-Gain")),
          reference: {
            id: response.headers.get("X-Difference-Reference") ?? "",
            name: name ? decodeURIComponent(name) : "",
          },
          error: null,
        });
      })
      .catch((reason: unknown) => {
        if (stop.signal.aborted) return;
        setShown({ ...NONE, error: errorText(reason) });
      });
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [datasetId, imageId, on, reference, gain]);
  return shown;
}

export function DifferenceToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      title={t("difference.title")}
      className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${pressedLook(on)}`}
    >
      {t("difference.toggle")}
    </button>
  );
}

export function DifferenceNote({
  shown,
  images,
  reference,
  onReference,
  gain,
  onGain,
}: {
  shown: DifferenceShown;
  images: { id: string; name: string }[];

  reference: string | null;
  onReference: (id: string | null) => void;

  gain: number | null;
  onGain: (gain: number | null) => void;
}) {
  const times = (value: number) => (Math.round(value * 10) / 10).toString();
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 px-5 pt-2 text-small">
      <label className="flex items-center gap-1.5">
        <span className="text-muted-foreground">{t("difference.reference")}</span>
        <select
          value={reference ?? ""}
          onChange={(event) => onReference(event.target.value || null)}
          className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-body"
        >
          <option value="">
            {t("difference.flows", { name: (!reference && shown.reference?.name) || "—" })}
          </option>
          {images.map((image) => (
            <option key={image.id} value={image.id}>
              {image.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        <span className="text-muted-foreground">{t("difference.gain")}</span>
        <select
          value={gain ?? ""}
          onChange={(event) => onGain(event.target.value ? Number(event.target.value) : null)}
          className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-body"
        >
          <option value="">
            {t("difference.toMax", {
              gain: !gain && shown.gain ? times(shown.gain) : "—",
            })}
          </option>
          {GAINS.map((value) => (
            <option key={value} value={value}>
              {t("difference.times", { gain: value })}
            </option>
          ))}
        </select>
      </label>
      {shown.error ? (
        <span className="text-failed">{shown.error}</span>
      ) : shown.max === null ? (
        <span className="text-muted-foreground">…</span>
      ) : shown.max === 0 ? (
        <span>{t("difference.same")}</span>
      ) : gain ? (
        <span>{t("difference.multiplied", { max: shown.max, gain })}</span>
      ) : (
        <span>{t("difference.stretched", { max: shown.max })}</span>
      )}
      <span className="text-muted-foreground">{t("difference.only")}</span>
    </p>
  );
}
