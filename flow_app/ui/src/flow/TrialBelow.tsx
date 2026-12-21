import { ZoomBox } from "@/components/ZoomBox";
import { useState } from "react";
import { t, when } from "@/i18n";
import { actorName } from "@/lib/actors";
import { Below } from "@/flow/Below";
import { BigPicture } from "@/flow/BigPicture";
import type { Section } from "@/flow/flowGraph";

export interface FlowTrial {
  id: string;
  kind: "range" | "way" | "before_after";
  flow: string | null;
  section: string | null;
  view?: { source: "saved" | "step" | "legacy"; image?: string; name?: string };
  image_ids: string[] | null;
  variants: {
    label: string;
    number: number;
    run: { id: string; state: string } | null;
  }[];
  tried_by: string;
  tried_at: string;
  answer: {
    images?: string[];
    total?: number;
    rows?: {
      row: string;
      name: string;
      ok: number;
      failed: number;
      refused?: string[];
      section: Record<string, string>;
    }[];
    sheet?: { image: string; rows: string[]; show: string };
  } | null;
}

export function TrialBelow({
  trials,
  open,
  sections,
  onClose,
  onResults,
}: {
  trials: FlowTrial[];
  open: string;
  sections: Section[];
  onClose: () => void;
  onResults: (review: { id: string; before: string; image?: string; step?: string }) => void;
}) {
  const trial = trials.find((x) => x.id === open);
  const [big, setBig] = useState(false);
  const ready = (label: string) =>
    trial?.variants.find((v) => v.label === label && v.run?.state === "done")?.run?.id;
  const baseline = ready("now");
  const inspect = (label: string, id: string, step?: string) =>
    onResults({
      id,
      before: label === "now" ? "" : (baseline ?? ""),
      image: trial?.image_ids?.[0],
      step,
    });
  const answer = trial?.answer ?? {};
  const picture = trial?.view?.image ?? answer.sheet?.image;
  const name =
    trial?.view?.name ??
    sections.find((s) => s.id === trial?.section)?.name ??
    trial?.section ??
    "";
  return (
    <Below
      covered={!!(big && picture)}
      color="var(--color-action)"
      onClose={onClose}
      header={
        trial ? (
          <>
            <b className="text-body">{t("flow.trial.way", { section: name })}</b>
            <span className="text-muted-foreground">{when(trial.tried_at)}</span>
            <span className="text-muted-foreground">{actorName(trial.tried_by)}</span>
          </>
        ) : (
          <b className="text-body">{t("flow.trial.gone")}</b>
        )
      }
    >
      {trial && (
        <div className="absolute inset-0 overflow-y-auto p-3">
          <div className="mb-2 flex flex-wrap items-center gap-x-2 text-small text-muted-foreground">
            {answer.sheet && (
              <span data-way-source={trial.view?.source ?? "legacy"}>
                {t(`way.source.${trial.view?.source ?? "legacy"}`, { ref: answer.sheet.show })}
              </span>
            )}
            {answer.total && answer.total > (answer.images?.length ?? 0) && (
              <span>
                {t("way.sample", { total: answer.total, shown: answer.images?.length ?? 0 })}
              </span>
            )}
          </div>
          {answer.rows?.some((row) => Object.values(row.section).includes("no_input")) && (
            <p className="text-small text-muted-foreground">{t("way.missingStage")}</p>
          )}
          <div className="flex flex-wrap items-start gap-4">
            {answer.sheet && (
              <button
                type="button"
                title={t("flow.big.open")}
                onClick={() => setBig(true)}
                className="min-w-0 cursor-zoom-in border-0 bg-transparent p-0 w-full min-[1540px]:max-w-[48%]"
              >
                <ZoomBox className="max-w-full w-fit">
                  <img
                    src={picture}
                    alt={t("flow.trial.way", { section: name })}
                    className="block max-h-[37vh] max-w-full rounded-md border border-line object-contain"
                  />
                </ZoomBox>
              </button>
            )}
            <div className="min-w-0 flex-1 overflow-x-auto">
              <table className="w-full border-collapse text-small">
                <thead>
                  <tr className="border-b border-line text-left text-muted-foreground">
                    <th className="py-1 pr-2 font-normal">{t("flow.trial.row")}</th>
                    <th className="py-1 pr-2 font-normal whitespace-nowrap">
                      {t("flow.trial.ran")}
                    </th>
                    {(answer.images ?? []).map((image, i) => (
                      <th key={trial.image_ids?.[i] ?? i} className="py-1 pr-2 font-normal">
                        {trial.view?.source !== "legacy" && i + 1 + " · "}
                        {image}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(answer.rows ?? []).map((row) => {
                    const id = ready(row.row);
                    return (
                      <tr key={row.row} className="border-b border-line align-top">
                        <td className="py-1 pr-2">
                          <b>{row.row === "now" ? t("way.original") : row.row}</b>{" "}
                          {row.row !== "now" && row.name}
                          {id && (
                            <div className="mt-1 flex flex-wrap gap-x-3 text-small text-action">
                              <button
                                type="button"
                                data-way={row.row}
                                className="underline"
                                onClick={() => inspect(row.row, id)}
                              >
                                {t(row.row === "now" || !baseline ? "way.open" : "way.compare")}
                              </button>
                              {answer.sheet?.show && (
                                <button
                                  type="button"
                                  data-way-step={row.row}
                                  className="underline"
                                  onClick={() => inspect(row.row, id, answer.sheet?.show)}
                                >
                                  {t("way.step")}
                                </button>
                              )}
                            </div>
                          )}
                          {row.refused?.map((why) => (
                            <span key={why} className="block text-failed">
                              {why}
                            </span>
                          ))}
                        </td>
                        <td className="py-1 pr-2 whitespace-nowrap tabular-nums">
                          {t("flow.trial.okFailed", { ok: row.ok, failed: row.failed })}
                        </td>
                        {(answer.images ?? []).map((image, i) => {
                          const status = row.section[image];
                          const imageId = trial.image_ids?.[i];
                          const text =
                            status && status !== "unchecked"
                              ? t(`flow.status.${status}`)
                              : t("way.inspect");
                          return (
                            <td
                              key={imageId ?? i}
                              className={`py-1 pr-2 ${status && status !== "passed" && status !== "unchecked" ? "text-failed" : ""}`}
                            >
                              {id && imageId ? (
                                <button
                                  type="button"
                                  data-way-image={i}
                                  data-option={row.row}
                                  aria-label={row.row + " · " + image + " · " + text}
                                  className="text-left underline underline-offset-2 hover:text-action"
                                  onClick={() =>
                                    onResults({
                                      id,
                                      before: row.row === "now" ? "" : (baseline ?? ""),
                                      image: imageId,
                                    })
                                  }
                                >
                                  {text}
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="m-0 mt-2 text-small text-muted-foreground">{t("flow.trial.hint")}</p>
        </div>
      )}
      {big && picture && (
        <BigPicture
          src={picture}
          label={t("flow.trial.way", { section: name })}
          title={t("flow.trial.way", { section: name })}
          onClose={() => setBig(false)}
        />
      )}
    </Below>
  );
}
