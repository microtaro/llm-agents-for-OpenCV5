import { PictureZoom } from "@/components/PictureZoom";
import { operationText, useExampleText } from "@/i18n/exampleText";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { imageUrl, thumbnailUrl } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { has, t } from "@/i18n";
import { placeKey, useAskDrafts } from "@/lib/viewState";
import { useOpenTalk } from "@/screens/AgentShell";
import { said } from "./flowChanges";
import type { FlowNotice, SectionCheck } from "./flowData";
import { displayNumber } from "./preview";

export type CheckSource = {
  dataset: string;
  images: DatasetImage[];
  notices?: FlowNotice[];
  onResult: (id: string) => void;
};

function Condition({ check: c }: { check: SectionCheck }) {
  const word = useExampleText();
  const bounds = [
    c.min != null ? "≥ " + displayNumber(c.min) : "",
    c.max != null ? "≤ " + displayNumber(c.max) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-2 text-body">
      <div className="flex flex-wrap items-center gap-x-2">
        <code className="rounded bg-surface px-1.5">{c.on}</code>
        <span className="text-muted-foreground">
          {t(
            c.holds == null
              ? "checks.unknown"
              : c.kind === "assumes"
                ? "checks.input"
                : "checks.expected",
          )}
        </span>
      </div>
      {c.kind === "assumes" ? (
        <b>{c.meaning ? operationText(word(c.meaning)) : c.is}</b>
      ) : (
        <b>
          {t(`checks.${c.measure}`)}　{bounds}
        </b>
      )}
      {c.measured && (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(c.measured).map(([key, v]) => {
            const label = "checks." + key;
            return (
              <span
                key={key}
                className="rounded bg-selected px-2 py-1 text-small tabular-nums"
                title={key}
              >
                {key === "why" ? "" : (has(label) ? t(label) : key) + " "}
                <b>{typeof v === "number" ? displayNumber(v) : operationText(word(said(v)))}</b>
              </span>
            );
          })}
        </div>
      )}
      {c.value != null && (
        <span className="font-semibold text-processing-ink">
          {t("checks.actual", { v: displayNumber(c.value) })}
        </span>
      )}
      {c.why && (
        <span className="text-small text-muted-foreground">{operationText(word(c.why))}</span>
      )}
    </div>
  );
}

export function RunChecks({ source, section }: { source: CheckSource; section?: string }) {
  const word = useExampleText();
  const [choice, setChoice] = useState<string>();
  const [drafts, write] = useAskDrafts(placeKey(source.dataset));
  const talk = useOpenTalk();
  const relevant = source.notices?.filter((n) => !section || n.section === section) ?? [];
  const ids = new Set(relevant.map((n) => n.image_id));
  const list = source.images.filter((im) => ids.has(im.image_id));
  const image = list.find((im) => im.image_id === choice) ?? list[0];
  if (!image) return null;
  const here = relevant.filter((n) => n.image_id === image.image_id);
  const label = t("checks.review", { n: list.length });
  function act(ask = false) {
    if (ask) {
      const prompt = t("checks.prompt", {
        name: image.name,
        parts: here.map((n) => word(n.name)).join(" / "),
      });
      write("steward", [drafts.steward, prompt].filter(Boolean).join("\n"));
    }
    setChoice(undefined);
    source.onResult(image.image_id);
    if (ask) talk();
  }
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-small font-semibold text-processing-ink underline underline-offset-2"
        title={t("checks.open")}
        onClick={() => setChoice(list[0].image_id)}
      >
        <TriangleAlert size={14} />
        {label}
      </button>
      <Dialog
        open={!!choice}
        onOpenChange={(open) => {
          if (!open) setChoice(undefined);
        }}
        wide
        title={t("checks.title")}
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button onClick={() => act(true)}>{t("checks.ask")}</Button>
            <Button variant="primary" onClick={() => act()}>
              {t("checks.see")}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 p-4 text-body" data-run-checks>
          <p className="m-0 text-muted-foreground">{t("checks.hint")}</p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {list.map((im) => (
              <button
                key={im.image_id}
                type="button"
                aria-pressed={im.image_id === image.image_id}
                className="flex w-28 shrink-0 flex-col gap-1 rounded-md border-2 border-transparent p-1 text-small hover:bg-hover aria-pressed:border-action aria-pressed:bg-selected"
                title={im.name}
                onClick={() => setChoice(im.image_id)}
              >
                <img
                  src={thumbnailUrl(im.image_id, 160)}
                  className="h-12 w-full rounded-sm bg-[#192233] object-contain"
                  loading="lazy"
                  alt=""
                />
                <span className="w-full truncate">{im.name}</span>
              </button>
            ))}
          </div>
          <div className="grid gap-4 min-[720px]:grid-cols-[2fr_3fr]">
            <div className="flex min-w-0 flex-col gap-2">
              <b className="truncate">{image.name}</b>
              <PictureZoom key={image.image_id} title={image.name}>
                {(large) => (
                  <img
                    src={large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 800)}
                    alt={image.name}
                    className="max-h-[30vh] w-full rounded-md bg-[#192233] object-contain"
                  />
                )}
              </PictureZoom>
            </div>
            <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
              {here.map((n) => (
                <div
                  key={n.section}
                  className="flex flex-col gap-2 rounded-md border border-line p-3"
                >
                  <b>{word(n.name)}</b>
                  <span className={n.status === "stopped" ? "text-failed" : "text-processing-ink"}>
                    {t(`flow.status.${n.status}`)}
                  </span>
                  {n.missing?.length ? (
                    <span>{t("checks.missing", { refs: n.missing.join(", ") })}</span>
                  ) : null}
                  {n.checks?.map((c, i) => (
                    <Condition key={i} check={c} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </Dialog>
    </>
  );
}
